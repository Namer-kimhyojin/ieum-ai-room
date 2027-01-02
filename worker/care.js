// 챙길 업무: 저절로 끝나지 않을 업무를 소유자 업무함 맨 위와 휴대폰 알림으로 알려 준다. 저장하는 값은 없다.
// kind  waiting 하루 넘게 결과 없음(병렬) · late·blocked 순차 협업의 지연·문제 · collect 결과는 모였고 보고 요청 전
//       returned 같은 담당이 같은 앞 담당에게 두 번 되돌림(worker/workflow.js flowReturned)
//       report 피클의 정기 조회가 지났는데 최종 보고 없음(앱 예약은 매일이라 26시간) · review 최종 보고가 왔고 사용자 확인만 남음(콘텐츠 업무는 콘텐츠 화면에서 승인하므로 뺀다)
// 예) #4 · 듀엣 결과 없음 · 5일째 → [다시 맡기기](dispatch) · [닫기](review close)
const careAfter = 86400;
// 두 번 되돌려진 업무(returned)는 늦음·멈춤 줄이 있으면 그 줄에 함께 적고, 없으면 따로 한 줄을 만든다. 휴대폰으로는 알리지 않는다.
function careOf(row, now, lastSubmit, reportAfter) {
  const c = careState(row, now, lastSubmit, reportAfter), flow = row.flow && !row.closed_at && !row.followup_id && !row.test_until && JSON.parse(row.flow);
  const p = flow && !contentStaged(flow) && flowReturned(row, flow.history), returned = p && flowReturnedView(p);
  if (!returned) return c;
  return c ? { ...c, returned } : { id: row.id, title: row.title, kind: 'returned', roles: [p.from], since: p.at, days: Math.floor(Math.max(0, now - p.at) / 86400), returned };
}
function careState(row, now, lastSubmit, reportAfter) {
  if (row.closed_at || row.followup_id || row.test_until) return null;
  const item = (kind, roles, since, extra = {}) =>
    ({ id: row.id, title: row.title, kind, roles, since, days: since ? Math.floor(Math.max(0, now - since) / 86400) : null, ...extra });
  if (row.final) return item('review', ['owner'], null);
  const flow = row.flow ? JSON.parse(row.flow) : null;
  if (shareGoing(flow)) return null; // 몫을 나눠 하는 중은 멈춘 것이 아니다(worker/share.js)
  if (flow?.blocked) return flow.retry_at && flow.retry_at > now - 3600 ? null : item('blocked', [flow.active], flow.updated_at, { version: flow.version, problem: flow.problem });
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
  return now - since >= reportAfter ? item('report', ['pickle'], since) : null;
}
const careOrder = { waiting: 0, blocked: 0, late: 0, report: 0, collect: 1, returned: 1, review: 2 };
async function careList(db, owner, rows, now = stamp(), signed = true) {
  const sent = await all(db, "SELECT item_id AS id,max(at) AS at FROM ieum_progress WHERE owner=? AND scope='job' AND stage='submitted' GROUP BY item_id", owner);
  const last = new Map(sent.map((r) => [r.id, r.at]));
  const content = await contentJobs(db, owner);
  const main = await mainRole(db, owner);
  const reportAfter = Math.max(careAfter, autorunPace(main, await runnerRow(db, owner, main)).late);
  const list = rows.map((row) => careOf(row, now, last.get(row.id), reportAfter));
  // 이음이 챙기는 업무(worker/manager.js)는 '다시 맡기기' 대신 '다시 부르기'를 보인다. 단계 번호가 그대로라 일하던 비서가 그대로 낼 수 있다.
  const mine = await manageCare(db, owner, list.filter((c) => c && (c.kind === 'late' || (c.kind === 'waiting' && c.asked))).map((c) => c.id));
  const out = list.map((c) => (c && mine.has(c.id) ? { ...c, managed: true } : c))
    .filter((c) => c && !(c.kind === 'review' && content.has(c.id)))
    .sort((a, b) => careOrder[a.kind] - careOrder[b.kind] || (a.since ?? 0) - (b.since ?? 0) || a.id - b.id);
  // 늦음·결과 없음·멈춤에는 비서마다 마지막 접속과 까닭을 한 줄씩 붙인다.
  const asks = signed ? out.filter((c) => careOrder[c.kind] === 0).flatMap((c) => c.roles.map((role) => ({ id: c.id, role, since: c.since, problem: c.problem }))) : [];
  const signs = asks.length ? await careSigns(db, owner, asks, now) : [];
  return out.map(({ problem: _, ...c }) => {
    const mine = signs.filter((s, i) => s && asks[i].id === c.id);
    return mine.length ? { ...c, signs: mine } : c;
  });
}
// ── 늦은 비서의 마지막 접속과 까닭 ──
// 이미 있는 기록만 읽는다. 모르면 지어내지 않고 ‘까닭을 알 수 없음’이라고 한다.
// 예) { role: 'gemini', last_seen, why: 'called', note: '제미나이 · 마지막 접속 오늘 09:14 · 불렀지만 아직 답이 없음' }
// why  problem 스스로 알린 문제 · off 꺼 둠 · paused 일시정지 · cut 연결이 끊김 · quota 사용량 · error 실행 오류 · seen 요청은 봄 · called 불렀음 · came 다녀감 · unknown 모름
const careRunWhy = { login: '로그인 필요', unsupported: '로그인 방식 지원 종료', start: '실행 도구를 켜지 못함', stopped: 'PC 도구가 꺼져 중단' };
function careWhen(at, now) {
  const day = (t) => Math.floor((t + 32400) / 86400), d = new Date((at + 32400) * 1000), ago = day(now) - day(at);
  return (ago <= 0 ? '오늘' : ago === 1 ? '어제' : (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일') + ' ' + d.toISOString().slice(11, 16);
}
// asks: [{ id 업무, role, since 맡은 때, problem? 멈춘 까닭 }]. 같은 차례로 한 줄씩 돌려준다.
async function careSigns(db, owner, asks, now = stamp()) {
  return manageSafe(async () => {
    const who = JSON.stringify([...new Set(asks.map((a) => a.role))]), mine = 'owner=?1 AND role=r.value';
    const last = (table, ...cols) => `(SELECT max(${cols.length > 1 ? 'max(' + cols.map((c) => `coalesce(${c},0)`).join(',') + ')' : cols[0]}) FROM ${table} WHERE ${mine})`;
    const [people, jobs, pause, cut] = await Promise.all([
      // D1은 UNION으로 묶을 수 있는 수가 작아 칸으로 나눠 읽는다. seen_*: 그 비서가 이음에 온 때
      all(db, `SELECT r.value AS role,${last('ieum_rest_poll', 'last_poll', 'last_test')} AS seen_pc,${last('ieum_role_key', 'last_poll', 'last_test', 'seen')} AS seen_key,
        ${last('ieum_rest_native', 'last_poll', 'last_test')} AS seen_native,${last('ieum_monitor', 'last_check')} AS seen_check,(SELECT max(at) FROM ieum_checkin WHERE ${mine} AND via<>'webmcp') AS seen_in,
        ${last('ieum_attention', 'seen')} AS seen_event,${last('ieum_link', 'seen', 'mcp_seen')} AS seen_link,${last('ieum_connect_grant', 'seen')} AS seen_app,
        CASE r.value WHEN 'duet' THEN (SELECT max(seen) FROM ieum_duet_oauth WHERE owner=?1) WHEN 'muse' THEN (SELECT max(seen) FROM ieum_muse_work WHERE owner=?1)
          WHEN 'dots' THEN (SELECT max(coalesce(last_read,0),coalesce(last_submit,0)) FROM ieum_dots_activity WHERE owner=?1) END AS seen_own,
        EXISTS (SELECT 1 FROM ieum_role_switch WHERE ${mine} AND enabled=0) AS off,
        (SELECT outcome||'@'||at FROM ieum_connect_run WHERE ${mine} AND outcome<>'skipped' ORDER BY at DESC,id DESC LIMIT 1) AS ran,
        CASE r.value WHEN 'duet' THEN (SELECT coalesce(outcome,'')||'@'||updated FROM ieum_claude_delivery WHERE owner=?1 AND status='meter' ORDER BY updated DESC,rowid DESC LIMIT 1) END AS fired,
        CASE r.value WHEN 'dots' THEN (SELECT json_object('last_run',last_run,'last_ok',last_ok,'last_result',last_result,'last_check',last_check) FROM ieum_dots_cloud WHERE owner=?1 AND enabled=1) END AS cloud
        FROM json_each(?2) r`, owner, who),
      // 이 업무를 본 때와 부른 때(다시 부르기 · 닷츠 알림 · 듀엣 루틴 · 휴대폰)
      all(db, `SELECT x.key AS n,(SELECT max(a.seen) FROM ieum_attention a WHERE a.owner=?1 AND a.scope='job' AND a.item_id=json_extract(x.value,'$.id') AND a.role=json_extract(x.value,'$.role') AND a.kind IN ('job','report')) AS seen,
        (SELECT max(p.at) FROM ieum_progress p WHERE p.owner=?1 AND p.scope='job' AND p.item_id=json_extract(x.value,'$.id') AND p.role=json_extract(x.value,'$.role') AND p.stage IN ('accepted','working')) AS opened,
        (SELECT max(m.at) FROM ieum_manage m WHERE m.owner=?1 AND m.scope='job' AND m.item_id=json_extract(x.value,'$.id') AND m.role=json_extract(x.value,'$.role') AND m.kind='nudge') AS nudged,
        (SELECT max(d.updated) FROM ieum_attention a JOIN ieum_dots_delivery d ON d.event_id=a.event_id WHERE a.owner=?1 AND a.scope='job' AND a.item_id=json_extract(x.value,'$.id') AND a.role='dots' AND json_extract(x.value,'$.role')='dots' AND a.kind='job' AND d.status='accepted') AS told,
        (SELECT max(d.updated) FROM ieum_attention a JOIN ieum_claude_delivery d ON d.owner=a.owner AND d.event_id=a.event_id||':'||a.at WHERE a.owner=?1 AND a.scope='job' AND a.item_id=json_extract(x.value,'$.id') AND a.role='duet' AND json_extract(x.value,'$.role')='duet' AND a.kind='job' AND d.status='accepted') AS fired,
        (SELECT max(s.at) FROM ieum_attention a JOIN ieum_push_sent s ON s.owner=a.owner AND s.event_key=a.event_id WHERE a.owner=?1 AND a.scope='job' AND a.item_id=json_extract(x.value,'$.id') AND a.role=json_extract(x.value,'$.role') AND a.kind IN ('job','report')) AS rang
        FROM json_each(?2) x ORDER BY x.key`, owner, JSON.stringify(asks.map(({ id, role }) => ({ id, role })))),
      roomPause(db, owner),
      careCut(db, owner, now),
    ]);
    return asks.map((a, n) => {
      const p = people.find((x) => x.role === a.role), j = jobs[n], cloud = p.cloud ? JSON.parse(p.cloud) : null;
      const at = Math.max(...Object.entries(p).filter(([k]) => k.startsWith('seen_')).map(([, v]) => v || 0), j.opened || 0, cloud?.last_check || 0) || null;
      const [why, text] = careReason(a, p, j, cloud, { at, pause, cut, now });
      return { role: a.role, last_seen: at, why, note: [roleNames[a.role], at ? '마지막 접속 ' + careWhen(at, now) : '접속 기록 없음', text].join(' · ') };
    });
  }, []);
}
// 분명한 것부터 가린다. 오류는 이 일을 맡은 뒤의 마지막 실행이 실패했을 때만 말한다.
function careReason(a, p, j, cloud, { at, pause, cut, now }) {
  const since = a.since || 0, after = (mark) => { const m = /^(.*)@(\d+)$/s.exec(mark || ''); return m && Number(m[2]) >= since ? m[1] : null; };
  if (a.problem) return ['problem', '오류: ' + [...a.problem.replace(/\s+/g, ' ').trim()].slice(0, 60).join('')];
  if (p.off && a.role !== 'pickle') return ['off', '꺼 둠'];
  if (pause) return ['paused', '협업실 일시정지 중'];
  if (cut.has(a.role)) return ['cut', '일을 낼 연결이 끊김']; // 조회 키는 살아 있어 방금 다녀갔을 수 있다
  const [ran, reason] = (after(p.ran) ?? '').split(':');
  if (ran === 'error' && reason === 'quota') return ['quota', '사용량을 다 씀'];
  if (ran === 'error' || ran === 'timeout') return ['error', '오류: ' + (ran === 'timeout' ? '시간 초과' : careRunWhy[reason] ?? '알 수 없는 오류')];
  if (cloud?.last_ok === 0) {
    if (dotsCloudView(cloud, {}).paused_until > now) return ['quota', '오늘 무료 사용량을 다 씀'];
    if (cloud.last_run >= since && !dotsCloudQuotaHit(cloud.last_result) && !String(cloud.last_result).includes(dotsCloudQuotaMark))
      return ['error', '오류: ' + dotsCloudReason(cloud.last_result).replace(/^실패 · /, '').split(' · ')[0]];
  }
  const fired = after(p.fired);
  if (fired && !['accepted', 'invalid_response', 'http_200'].includes(fired)) return ['error', '오류: ' + (fired === 'timeout' ? 'Claude 응답 없음' : autorunDuetFailure(fired).split(' · ')[0])];
  const seen = Math.max(j.seen || 0, j.opened || 0), called = Math.max(j.nudged || 0, j.told || 0, j.fired || 0, j.rang || 0);
  if (seen >= since && seen >= called && seen) return ['seen', '요청을 봤지만 아직 결과가 없음'];
  if (called >= since && called) return ['called', '불렀지만 아직 답이 없음'];
  if (at && at >= since) return ['came', '다녀갔지만 이 요청은 아직 보지 않음'];
  return ['unknown', '까닭을 알 수 없음'];
}
// 앱 승인이 끝나 다시 연결해야 하는 비서. 화면의 ‘끊겼습니다’(ui/automation.js accessPath)와 같은 기준: 승인한 적이 있고, 살아 있는 승인도 쓰던 연결 키도 없다.
async function careCut(db, owner, now) {
  const grant = (role, table) => all(db, `SELECT ${role} AS role,max(${grantAlive}) AS alive FROM ${table} WHERE owner=? AND issued IS NOT NULL GROUP BY 1`, ...grantAliveArgs(now), owner);
  const [apps, duet, muse, keys, dots, idle] = await Promise.all([grant('role', 'ieum_connect_grant'), grant("'duet'", 'ieum_duet_oauth'), grant("'muse'", 'ieum_muse_work'),
    all(db, `SELECT role FROM ${mcpKeys} WHERE owner=? AND used>?`, owner, now - linkIdle),
    first(db, 'SELECT 1 AS y FROM ieum_dots_activity WHERE owner=? AND coalesce(last_read,last_submit,last_setup) IS NOT NULL', owner), pickleIdle(db, owner)]);
  const rows = [...apps, ...duet, ...muse], fine = new Set([...rows.filter((r) => r.alive).map((r) => r.role), ...keys.map((r) => r.role), ...(dots ? ['dots'] : [])]);
  return new Set([...rows.map((r) => r.role).filter((r) => r !== 'pickle' && !fine.has(r)), ...(idle ? ['pickle'] : [])]);
}
// 휴대폰 알림(5분 점검): 멈춘 업무만, 한국 시간 오전 9시~오후 9시에, 같은 멈춤은 한 번만. 이음이 챙기는 업무의 늦음·기다림은 다시 부를 때 알리므로 뺀다.
async function carePush(env) {
  const db = env.DB, now = stamp(), hour = Math.floor(((now + 32400) % 86400) / 3600);
  if (hour < 9 || hour >= 21) return;
  for (const { owner } of await all(db, 'SELECT DISTINCT owner FROM ieum_push_sub WHERE fails<5')) {
    if (await roomPause(db, owner)) continue;
    const rows = await all(db, jobSelect + ' AND j.closed_at IS NULL AND j.final IS NULL AND j.test_until IS NULL', owner);
    const stuck = (await careList(db, owner, rows, now, false)).filter((c) => careOrder[c.kind] === 0 && !c.managed);
    if (!stuck.length) continue;
    await pushOnce(db, owner, stuck, (c) => 'care:' + [c.id, c.kind, c.since].join(':'), async (news) => {
      const lines = news.slice(0, 3).map((c) => '#' + c.id + ' ' + [...c.title].slice(0, 24).join('') + ' · ' + c.roles.map((k) => roleNames[k]).join('·'));
      return (await ownerPush(db, owner, '이음 · 멈춘 업무 ' + news.length + '건',
        lines.join(', ') + (news.length > 3 ? ' 외 ' + (news.length - 3) + '건' : '') + '. 업무함에서 다시 맡기거나 닫으세요.')) ? [] : news;
    });
  }
}
// 휴대폰 알림 한 건. 내용은 이음에 두고, 알림 회사에는 '새 알림이 있다'는 신호만 보낸다. 잠깐의 오류로 어느 기기에도 닿지 못했으면 false.
// 문구 자리는 소유자마다 하나이고 휴대폰도 뒤의 알림이 앞의 것을 덮는다. 한 번만 알리는 테스트 결과가 같은 점검의 다른 알림과 겹치면 이어 적는다.
// 예) '이음 · 멈춘 업무 1건' 뒤에 '이음 · 테스트 결과' → '이음 · 멈춘 업무 1건 · 테스트 결과'
async function ownerPush(db, owner, title, body) {
  const now = stamp(), before = now - 120, alone = "at<? OR instr(title||excluded.title,' · 테스트')=0";
  await run(db, `INSERT INTO ieum_push_note(owner,title,body,at) VALUES(?,?,?,?) ON CONFLICT(owner) DO UPDATE SET at=excluded.at,
    title=CASE WHEN ${alone} THEN excluded.title WHEN instr(body,excluded.body)>0 THEN title ELSE title||substr(excluded.title,3) END,
    body=CASE WHEN ${alone} THEN excluded.body WHEN instr(body,excluded.body)>0 THEN body ELSE body||' '||excluded.body END`,
  owner, title, body, now, before, before);
  const key = await pushKey(db);
  if (!key) return true;
  const subs = await all(db, 'SELECT * FROM ieum_push_sub WHERE owner=? AND fails<5', owner);
  return !pushMissed(await Promise.all(subs.map((s) => pushSend(db, key, s).catch(() => 'no'))));
}
// 끝내지 않고 닫기·다시 열기. 받은 결과는 그대로 두고 비서에게 더 맡기지 않는다. 최종 보고가 있으면 완료 확정을 쓴다.
// 콘텐츠는 최종 보고 뒤에도 닫을 수 있다. 피클의 보고로 예약된 글을 멈추는 길이기 때문이다.
async function careClose(db, owner, id, close) {
  const now = stamp(), shut = close ? null : await first(db, 'SELECT closed_at,flow IS NULL AS both FROM ieum_job WHERE owner=? AND id=?', owner, id);
  const post = close && await contentOfJob(db, owner, id), open = (post ? '' : 'final IS NULL AND ') + 'closed_at IS NULL AND test_until IS NULL';
  const [sql, ...args] = [close
    ? `UPDATE ieum_job SET closed_at=? WHERE owner=? AND id=? AND ${open} RETURNING closed_at`
    : `UPDATE ieum_job SET closed_at=NULL,
       auto_started=CASE WHEN auto_started IS NULL THEN NULL ELSE ? END,
       flow=CASE WHEN flow IS NULL THEN NULL ELSE json_set(flow,'$.version',json_extract(flow,'$.version')+1,'$.updated_at',?,
         '$.due_at',?+60*json_extract(flow,'$.delay_minutes'),'$.since',json_object('role',json_extract(flow,'$.active'),'at',?),'$.since_version',json_extract(flow,'$.version')+1) END
       WHERE owner=? AND id=? AND final IS NULL AND closed_at IS NOT NULL RETURNING id`,
  ...(close ? [now, owner, id] : [now, now, now, now, owner, id])];
  // 콘텐츠의 업무를 닫으면 저절로 한 게시 예약도 같은 순간에 푼다. 내가 승인한 예약은 그대로 둔다(worker/content-stages.js).
  const why = '저절로 올리지 않았습니다. 업무를 닫아 멈췄습니다. 올리려면 승인하세요.';
  // 최종 보고가 이미 있으면 예약하기 전이라도 까닭(stop)을 적는다. 닫은 업무라도 보고가 있으면 이음이 예약하기 때문이다. 보고가 겹쳐 와도 저장하는 순간의 것으로 가린다.
  const free = !post ? [] : [['NOT NULL', false], ['NULL', true]].flatMap(([final, only]) => contentToMeSql(db, owner, id, why,
    { stop: why, only, when: `EXISTS (SELECT 1 FROM ieum_job WHERE owner=? AND id=? AND ${open} AND final IS ${final})`, args: [owner, id] }));
  const saved = (await db.batch([...free, q(db, sql, ...args)])).at(-1).results[0];
  ensure(saved, 409, close ? '이미 닫았거나 최종 보고가 도착한 업무입니다. 새로고침하세요.' : '다시 열 수 없는 업무입니다. 새로고침하세요.');
  // 병렬 업무는 다시 연 때를 따로 적는다. 늦은 시간을 그때부터 센다.
  if (shut?.both) await manageWait(db, owner, shut.closed_at, now, id);
  return { ok: true, id, closed_at: saved.closed_at ?? null };
}
