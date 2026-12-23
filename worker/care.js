// 챙길 업무: 저절로 끝나지 않을 업무를 소유자 업무함 맨 위와 휴대폰 알림으로 알려 준다. 저장하는 값은 없다.
// kind  waiting 하루 넘게 결과 없음(병렬) · late·blocked 순차 협업의 지연·문제 · collect 결과는 모였고 취합 요청 전
//       report 하루 넘게 피클 최종 보고 없음 · review 최종 보고가 왔고 사용자 확인만 남음(콘텐츠 업무는 콘텐츠 화면에서 승인하므로 뺀다)
// 예) #4 · 듀엣 결과 없음 · 5일째 → [다시 맡기기](dispatch) · [닫기](review close)
const careAfter = 86400;
function careOf(row, now, lastSubmit) {
  if (row.closed_at || row.followup_id || row.test_until) return null;
  const item = (kind, roles, since, extra = {}) =>
    ({ id: row.id, title: row.title, kind, roles, since, days: since ? Math.floor(Math.max(0, now - since) / 86400) : null, ...extra });
  if (row.final) return item('review', ['owner'], null);
  const flow = row.flow ? JSON.parse(row.flow) : null;
  if (flow?.blocked) return flow.retry_at && flow.retry_at > now - 3600 ? null : item('blocked', [flow.active], flow.updated_at, { version: flow.version });
  if (flow && flow.active !== 'pickle')
    return flow.due_at <= now ? item('late', [flow.active], flow.updated_at, { version: flow.version }) : null;
  const missing = JSON.parse(row.roles).filter((k) => !row[k]);
  if (missing.length) {
    const since = row.auto_started || row.created_at;
    return now - since >= careAfter ? item('waiting', missing, since, { asked: !!row.automatic, previous: row.auto_started ?? null }) : null;
  }
  if (reportWaiting(row)) return null; // 결과보고 문서는 자기 기한이 있다(worker/deliverables.js).
  if (!row.automatic && !row.report_requested) return item('collect', ['owner'], null);
  const since = Math.max(lastSubmit || 0, row.created_at);
  return now - since >= careAfter ? item('report', ['pickle'], since) : null;
}
const careOrder = { waiting: 0, blocked: 0, late: 0, report: 0, collect: 1, review: 2 };
async function careList(db, owner, rows, now = stamp()) {
  const sent = await all(db, "SELECT item_id AS id,max(at) AS at FROM ieum_progress WHERE owner=? AND scope='job' AND stage='submitted' GROUP BY item_id", owner);
  const last = new Map(sent.map((r) => [r.id, r.at]));
  const content = await contentJobs(db, owner);
  return rows.map((row) => careOf(row, now, last.get(row.id)))
    .filter((c) => c && !(c.kind === 'review' && content.has(c.id)))
    .sort((a, b) => careOrder[a.kind] - careOrder[b.kind] || (a.since ?? 0) - (b.since ?? 0) || a.id - b.id);
}
// 휴대폰 알림(5분 점검): 멈춘 업무만, 한국 시간 오전 9시~오후 9시에, 같은 멈춤은 한 번만.
async function carePush(env) {
  const db = env.DB, now = stamp(), hour = Math.floor(((now + 32400) % 86400) / 3600);
  if (hour < 9 || hour >= 21) return;
  for (const { owner } of await all(db, 'SELECT DISTINCT owner FROM ieum_push_sub WHERE fails<5')) {
    if (await roomPause(db, owner)) continue;
    const rows = await all(db, jobSelect + ' AND j.closed_at IS NULL AND j.final IS NULL AND j.test_until IS NULL', owner);
    const stuck = (await careList(db, owner, rows, now)).filter((c) => careOrder[c.kind] === 0);
    if (!stuck.length) continue;
    const keyOf = (c) => 'care:' + [c.id, c.kind, c.since].join(':');
    const sent = new Set((await all(db, 'SELECT event_key FROM ieum_push_sent WHERE owner=? AND event_key IN (SELECT value FROM json_each(?))',
      owner, JSON.stringify(stuck.map(keyOf)))).map((r) => r.event_key));
    const news = stuck.filter((c) => !sent.has(keyOf(c)));
    if (!news.length) continue;
    for (const c of news) await run(db, 'INSERT OR IGNORE INTO ieum_push_sent(owner,event_key,at) VALUES(?,?,?)', owner, keyOf(c), now);
    const lines = news.slice(0, 3).map((c) => '#' + c.id + ' ' + [...c.title].slice(0, 24).join('') + ' · ' + c.roles.map((k) => roleNames[k]).join('·'));
    await ownerPush(db, owner, '이음 · 멈춘 업무 ' + news.length + '건',
      lines.join(', ') + (news.length > 3 ? ' 외 ' + (news.length - 3) + '건' : '') + '. 업무함에서 다시 맡기거나 닫으세요.');
  }
}
// 휴대폰 알림 한 건. 내용은 이음에 두고, 알림 회사에는 '새 알림이 있다'는 신호만 보낸다.
async function ownerPush(db, owner, title, body) {
  await run(db, `INSERT INTO ieum_push_note(owner,title,body,at) VALUES(?,?,?,?)
    ON CONFLICT(owner) DO UPDATE SET title=excluded.title,body=excluded.body,at=excluded.at`, owner, title, body, stamp());
  const key = await pushKey(db);
  if (!key) return;
  const subs = await all(db, 'SELECT * FROM ieum_push_sub WHERE owner=? AND fails<5', owner);
  await Promise.allSettled(subs.map((s) => pushSend(db, key, s)));
}
// 끝내지 않고 닫기·다시 열기. 받은 결과는 그대로 두고 비서에게 더 맡기지 않는다. 최종 보고가 있으면 완료 확정을 쓴다.
async function careClose(db, owner, id, close) {
  const now = stamp();
  const saved = await first(db, close
    ? `UPDATE ieum_job SET closed_at=? WHERE owner=? AND id=? AND final IS NULL AND closed_at IS NULL AND test_until IS NULL RETURNING closed_at`
    : `UPDATE ieum_job SET closed_at=NULL,
       auto_started=CASE WHEN auto_started IS NULL THEN NULL ELSE ? END,
       flow=CASE WHEN flow IS NULL THEN NULL ELSE json_set(flow,'$.version',json_extract(flow,'$.version')+1,'$.updated_at',?,
         '$.due_at',?+60*json_extract(flow,'$.delay_minutes')) END
       WHERE owner=? AND id=? AND final IS NULL AND closed_at IS NOT NULL RETURNING id`,
  ...(close ? [now, owner, id] : [now, now, now, owner, id]));
  ensure(saved, 409, close ? '이미 닫았거나 최종 보고가 도착한 업무입니다. 새로고침하세요.' : '다시 열 수 없는 업무입니다. 새로고침하세요.');
  return { ok: true, id, closed_at: saved.closed_at ?? null };
}
