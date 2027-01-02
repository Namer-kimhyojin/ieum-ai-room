// A poll credential cannot be used for login, an MCP call, a file download or
// any write. Never pass its holder to a workflow handler as an agent.
const restRoles = ['pickle', 'muse', 'dots'];
// Every role can hold a read-only poll key for the unified PC connector (ieum-connect).
const pollRoles = [...restRoles, 'duet', 'gemini', 'grok'];
const restRoot = (role) => oauthIssuer + '/api/v1/' + role;
// 저장소가 쉬는 중(무료 저장소의 하루 한도)일 때 비서와 PC 도구에 주는 답. 까닭과 함께 다시 올 때를 알린다.
// 한도는 UTC 0시(한국 오전 9시)에 풀린다. 그때까지 남은 초를 Retry-After와 retry_after_seconds에 싣는다.
// 예) 한국 시각 오후 3시 → 503 { code: 'storage_limit', error: '저장소가 … 쉬는 중입니다. 오전 9시…', retry_after_seconds: 64800 } · Retry-After: 64800
function storageRestSeconds(now = stamp()) {
  return 86400 - (now % 86400);
}
function storageRest(extra = {}) {
  const wait = storageRestSeconds();
  return json({ ...extra, code: 'storage_limit', error: storageLimitText, retry_after_seconds: wait }, 503, { 'Retry-After': String(wait) });
}
// 비서가 쓰는 길을 감싼다. 저장소 한도로 실패했을 때만 위의 답으로 바꾸고, 다른 오류는 그대로 올려 보낸다.
// 예) storageGuard(() => restReadNow(db, req, 'duet', true))
function storageGuard(work, answer = storageRest) {
  return Promise.resolve().then(work).catch((e) => {
    if (!storageLimited(e)) throw e;
    return answer();
  });
}
async function restOverview(db, owner) {
  const keys = 'p.role,p.revision,p.issued_at,p.last_test,p.last_poll,p.previous_poll,p.polls,p.last_ready,p.grace';
  const [polls, apps, stale] = await Promise.all([
    all(db, `SELECT ${keys},${keyUsed}+${linkIdle} AS expires_at,${pcPoll('p')} AS pc FROM ieum_rest_poll p WHERE owner=?`, owner),
    all(db, `SELECT ${keys},${keyUsed}+${linkIdle} AS expires_at FROM ieum_role_key p WHERE owner=? AND kind='rest' AND retired_at IS NULL`, owner),
    staleKeys(db, owner),
  ]);
  const native = await all(
    db,
    'SELECT role,last_test,last_poll,previous_poll,polls,last_ready FROM ieum_rest_native WHERE owner=?',
    owner,
  );
  return pollRoles.map((role) => {
    const { pc, ...held } = polls.find((r) => r.role === role) ?? {};
    // app: 앱에 넣는 키. 앞 버전이 만든 앱 키는 아직 PC 자리에 있을 수 있다.
    const app = apps.find((r) => r.role === role) ?? (held.revision && !pc ? held : null);
    const both = [held.revision ? held : null, apps.find((r) => r.role === role)].filter(Boolean);
    const latest = [...both].sort((a, b) => (b.last_poll || 0) - (a.last_poll || 0))[0];
    // 위쪽 값: PC 키가 있으면 그 키, 없으면 앱 키. 조회 기록은 둘을 합친다.
    const row = both[0] && { ...both[0], polls: both.reduce((n, r) => n + r.polls, 0), last_poll: latest.last_poll, previous_poll: latest.previous_poll,
      last_ready: latest.last_ready, last_test: Math.max(...both.map((r) => r.last_test || 0)) || null };
    return {
      role,
      url: restRoot(role) + '/poll',
      prompt: prompts[role].recommended,
      native: native.find((r) => r.role === role) ?? {
        last_poll: null,
        previous_poll: null,
        last_test: null,
        polls: 0,
        last_ready: null,
      },
      app,
      stale: stale.filter((s) => s.role === role).map(({ role: _, ...s }) => s),
      revision: row?.revision ?? null,
      issued_at: row?.issued_at ?? null,
      // An unused key stops 60 days after its last use (or issue).
      expires_at: row?.expires_at ?? null,
      last_test: row?.last_test ?? null,
      polls: row?.polls ?? 0,
      last_poll: row?.last_poll ?? null,
      previous_poll: row?.previous_poll ?? null,
      last_scheduled: row?.last_poll ?? null,
      last_ready: row?.last_ready ?? null,
      // The room shows the one-line installer only when this site really serves the PC tool.
      connect_ready: connectReady(),
      // ChatGPT Sites: the command that installs from the public guide site instead.
      connect_guide: connectReady() ? null : connectCommand(oauthIssuer),
    };
  });
}
// 60일 동안 쓰지 않아 저절로 끊긴 피클이 마지막으로 들어온 때. 살아 있거나, 스스로 끊었거나, 연결한 적이 없으면 null.
// 스스로 끊으면 session이 비고 잠금은 줄을 지우므로, session이 남아 있는데 60일이 지난 것만 저절로 끊긴 것이다. 소유자 화면(connections)에만 준다
async function pickleIdle(db, owner) {
  if ((await mainRole(db, owner)) !== 'pickle') return null; // 다른 비서가 메인을 맡은 동안 피클은 쉬는 것이다
  const last = (await first(db, `SELECT max(used) AS used FROM (
    SELECT max(coalesce(seen,0),coalesce(grace,0)) AS used FROM ieum_link
      WHERE owner=? AND role='pickle' AND session IS NOT NULL AND (expires IS NULL OR expires>?)
    UNION ALL SELECT used FROM ${restKeys} WHERE owner=? AND role='pickle')`, owner, policyChange, owner))?.used;
  return last && last <= stamp() - linkIdle ? last : null;
}
async function restManage(db, owner, input) {
  const { role, action, revision } = input;
  ensure(Object.keys(input).length === 3 && pollRoles.includes(role) && ['issue', 'revoke'].includes(action));
  ensure(
    (action === 'issue' && revision === null) ||
      (typeof revision === 'string' && /^[a-f0-9]{40}$/.test(revision)),
  );
  const conflict = '조회 키가 이미 변경되었습니다. 새로고침한 뒤 상태를 확인하세요.';
  const at = stamp(), mine = 'owner=? AND role=? AND revision=?', key = [owner, role, revision];
  if (action === 'revoke') {
    const [, poll, app] = await db.batch([
      retireRest(db, 'off', at, mine, ...key),
      q(db, `DELETE FROM ieum_rest_poll WHERE ${mine} RETURNING role`, ...key),
      retireSlot(db, 'rest', 'off', at, mine, ...key),
    ]);
    ensure(poll.results.length || app.results.length, 409, conflict);
    return { ok: true };
  }
  // 앱 키만 만들거나 바꾼다. PC 연결 도구의 키는 건드리지 않는다.
  // A stale replacement must not recreate a credential after the owner revoked it.
  const token = 'irp_' + random(), fresh = random(), digest = await hash(token);
  const appPoll = `owner=? AND role=? AND NOT ${pcPoll('p')}`;
  const insert = (where, ...args) => q(db, `INSERT INTO ieum_role_key(digest,owner,role,kind,revision,issued_at) SELECT ?,?,?,'rest',?,? WHERE ${where}
    AND NOT EXISTS(SELECT 1 FROM ieum_role_key WHERE owner=? AND role=? AND kind='rest' AND retired_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM ieum_rest_poll p WHERE ${appPoll}) RETURNING revision`,
  digest, owner, role, fresh, at, ...args, owner, role, owner, role);
  const done = revision === null
    ? await db.batch([insert('1')])
    : await db.batch([
        retireSlot(db, 'rest', 'issue', at, mine, ...key),
        retireRest(db, 'issue', at, `${mine} AND NOT ${pcPoll('p')}`, ...key),
        q(db, `DELETE FROM ieum_rest_poll WHERE ${mine} AND EXISTS(SELECT 1 FROM ieum_role_key k WHERE k.digest=ieum_rest_poll.digest AND k.retired_at IS NOT NULL)`, ...key),
        insert("EXISTS(SELECT 1 FROM ieum_role_key WHERE owner=? AND role=? AND revision=? AND kind='rest' AND retired_by='issue' AND retired_at=?)", ...key, at),
      ]);
  ensure(done.at(-1).results.length, 409, conflict);
  return { ok: true, token, revision: fresh };
}
function restRead(db, req, role, scheduled) {
  return storageGuard(() => restReadNow(db, req, role, scheduled));
}
async function restReadNow(db, req, role, scheduled) {
  if (req.method !== 'GET') return json({ error: 'GET only' }, 405, { Allow: 'GET' });
  ensure(!new URL(req.url).search, 400, '조회 주소에는 매개변수를 넣지 마세요.');
  const rejected = () => keyRefused(db, req, 'rest', role);
  const auth = req.headers.get('authorization'),
    key = req.headers.get('x-ieum-key');
  if ((auth === null) === (key === null)) return rejected();
  const token = auth === null ? key : /^Bearer (irp_[a-f0-9]{40})$/i.exec(auth)?.[1];
  if (!token || !/^irp_[a-f0-9]{40}$/.test(token)) return rejected();
  const digest = await hash(token);
  // A key unused for 60 days (linkIdle) stops working; '조회 키 교체' issues a fresh one.
  const actor = await first(
    db,
    `SELECT owner,slot,revision,issued_at,${pcMade('p')} AS known,${pcPoll('p')} AS pc FROM ${restKeys} p WHERE digest=? AND role=? AND used>?`,
    digest,
    role,
    stamp() - linkIdle,
  );
  if (!actor) return rejected();
  const owner = actor.owner;
  // 두 표의 칸 이름이 같아 기록 문장을 함께 쓴다. 멈춘 키에는 기록하지 않는다.
  const table = actor.slot === 'app' ? 'ieum_role_key' : 'ieum_rest_poll', live = actor.slot === 'app' ? ' AND retired_at IS NULL' : '';
  const keep = () => first(db, `UPDATE ${table} SET grace=? WHERE owner=? AND role=? AND digest=?${live} RETURNING role`, stamp(), owner, role, digest);
  // 일시정지: PC 도구·정기 조회가 AI를 실행하지 않게 '할 일 없음'으로 답하고, 키는 사용한 것으로 남긴다.
  // PC 도구에는 정해 둔 실행 방식·간격도 함께 준다. 빼면 PC가 '바뀜'으로 알고 1분마다 다시 확인한다.
  const via = runnerOf(req), lane = await runnerRow(db, owner, role);
  // 잠자는 연결을 걸어 둔 PC의 조회인가 (worker/line.js)
  const lined = via === 'pc' && req.headers.get('x-ieum-line') === '1';
  // 앞 버전이 만든 앱 키는 아직 PC 자리에 있을 수 있다. 앱이 그 키로 조회하면 맡은 PC는 없는 것이다.
  if (lane && via === 'app' && actor.slot === 'pc' && !actor.pc) lane.pc_live = 0;
  // PC는 키 하나로만 보고한다. 보고에 쓰지 않은 키(직접 넣은 키·앞 버전의 키)도 PC가 조회하면 그 비서를 맡은 PC의 것으로 적어 둔다.
  // 맡은 PC가 여럿이면 어느 PC인지 몰라 적지 않는다.
  if (via === 'pc' && !actor.known) await run(db, `UPDATE ieum_connect_device SET keys=json_set(keys,?,?)
    WHERE owner=? AND device=(SELECT CASE WHEN count(*)=1 THEN min(d.device) END FROM ieum_connect_device d, json_each(d.roles) r WHERE d.owner=? AND r.value=?)`,
  '$.' + role, actor.revision, owner, owner, role);
  // 업무가 없어 조회만 하는 PC도 첫 업무에서 막히지 않게, 함께 준 연결 키를 살려 둔다.
  if (via === 'pc' && actor.slot === 'pc') {
    const now = stamp();
    const due = await all(db, `SELECT * FROM ${pcSlotKeys} WHERE owner=? AND role=? AND kind!='poll' AND ${pcKeysDue}`, owner, role, ...pcKeysDueArgs(now));
    await keepPcKeys(db, owner, due.filter((k) => samePc(k, actor)), now);
  }
  const extra = via === 'pc'
    ? { runner: lane?.runner ?? null, interval_set: !!lane?.pc_interval, ...(lane?.pc_interval ? { poll_after_seconds: lane.pc_interval } : {}),
      ...(lined && lane?.runner === 'pc' ? { line_seconds: lineFallback } : {}) } : {};
  // 쉬는 동안에도 선이 붙은 PC는 30분에 한 번만 확인한다. 다시 일하게 되면 선으로 부른다(lineWake).
  const pause = await roomPause(db, owner);
  if (pause) {
    const kept = await keep();
    return kept ? json({ ...restPaused(role, pause), ...extra, ...(lined ? { line_seconds: lineRest(pause.until) } : {}), scheduled }) : rejected();
  }
  if (await roleIsOff(db, owner, role)) return (await keep()) ? restOff(role) : rejected();
  // 이 비서를 맡은 방식만 일을 받는다. 다른 방식의 정기 조회에는 '할 일 없음'으로 답하고 정기 조회로 세지 않는다.
  if (scheduled && runnerRests(lane, via)) {
    const kept = await keep();
    return kept ? json({ ...restResting(role, lane.runner), ...extra, ...(lined ? { line_seconds: lineRest() } : {}), scheduled }) : rejected();
  }
  // PC에는 겹치지 않는 할 일 목록(queue)과 동시에 할 사람 수(crew)도 준다. 대표 한 명이 조회해 나눠 주므로 조회 횟수는 그대로다.
  const crew = via === 'pc' ? (['pickle', 'muse'].includes(role) ? 1 : (await autoSettings(db, owner)).policy.crew) : 0;
  const signal = { ...(await restSignals(db, owner, role, scheduled, false, crew)), ...extra };
  const { checked_at: now, ready } = signal;
  await usageCheck(db, owner, role, ready);
  // Use the live credential in the final conditional update to catch a key
  // replacement/revocation while projecting the events.
  const recorded = scheduled
    ? await first(
        db,
        `UPDATE ${table} SET polls=polls+1,
        previous_poll=CASE WHEN last_poll IS NULL OR last_poll<? THEN last_poll ELSE previous_poll END,
        last_ready=CASE WHEN last_poll IS NULL OR last_poll<=? THEN ? ELSE last_ready END,
        last_poll=max(coalesce(last_poll,0),?),line=? WHERE owner=? AND role=? AND digest=?${live} RETURNING role`,
        now,
        now,
        ready,
        now,
        lined ? now : null,
        owner,
        role,
        digest,
      )
    : await first(
        db,
        `UPDATE ${table} SET last_test=max(coalesce(last_test,0),?) WHERE owner=? AND role=? AND digest=?${live} RETURNING role`,
        now,
        owner,
        role,
        digest,
      );
  if (!recorded) return rejected();
  if (scheduled) await testArrived(db, owner, role, 'tracking', via, now);
  return json({ ...signal, scheduled });
}
// 쉬는 방식에 주는 답. 예: 듀엣을 서버가 맡으면 PC에는 {needs_attention:false, runner:'server'}
const restResting = (role, runner) => ({
  role, checked_at: stamp(), poll_after_seconds: 300, needs_attention: false, ready: 0, mentions: 0, signals: 0,
  truncated: false, next: null, revision: roleSkills[role].revision, resting: true, runner,
  note: '이음 설정에서 ' + runnerBy[runner] + ' 실행하도록 정했습니다. 지금은 처리하지 마세요.',
});
const restOff = (role) => json({ error: roleOffMessage(role), role_off: true }, 403);
// 협업실이 일시정지 중일 때의 답(worker/pause.js).
const restPaused = (role, pause) => ({ ...restResting(role, null), runner: undefined, ...roomPauseView(pause), note: roomPauseText(pause) });
// 켠 까닭으로 적는 낱말의 차례. 배정(assign)은 맨 앞, 결과물(deliverable)과 지침(guidance)은 맨 뒤에 붙는다.
const restWhy = ['report', 'job', 'turn', 'vote', 'returned_out', 'late', 'mention', 'file'];
const restMentionGap = 3000; // 한 시간에 한 번. 한 시간마다 오는 비서가 조회한 몇 분 뒤에 열어 봐도 다음 조회에서 켜지게 10분 덜 센다
// 신호나 업무 상태가 마지막으로 바뀐 때. 업무는 최근 50건의 등록·제출·되돌림·닫기를 본다. 시간만 흘러 늦어진 것은 바뀐 것이 아니다.
const restChanged = async (db, owner, role) => {
  const jobs = `(SELECT owner,id,created_at,closed_at,flow FROM ieum_job WHERE owner=?1 AND test_until IS NULL AND (?2='pickle' OR instr(roles,'"'||?2||'"')>0) ORDER BY id DESC LIMIT 50)`;
  const row = await first(db, `SELECT (SELECT max(at) FROM ieum_attention WHERE owner=?1 AND role=?2 AND scope!='guidance') AS came,
    (SELECT max(done) FROM ieum_attention WHERE owner=?1 AND role=?2 AND scope!='guidance') AS gone,
    (SELECT max(max(j.created_at,coalesce(j.closed_at,0),coalesce(json_extract(j.flow,'$.updated_at'),0))) FROM ${jobs} j) AS job,
    (SELECT max(p.at) FROM ${jobs} j JOIN ieum_progress p ON p.owner=j.owner AND p.scope='job' AND p.item_id=j.id AND p.stage IN ('submitted','returned')) AS moved`, owner, role);
  return Math.max(...Object.values(row).map((at) => at || 0));
};
// cloud: 닷츠 클라우드 실행(worker/dots-cloud.js)이 묻는 것. 거기에는 파일 도구가 없어, 업무 파일을 만들거나 읽는 일은 빼고
// 그런 일이 남은 업무 번호만 file_jobs로 준다.
async function restSignals(db, owner, role, scheduled, cloud = false, crew = 0) {
  // 메인 자리: 다른 비서가 맡았으면 피클은 쉬고, 맡은 비서는 그 자리(pickle)의 신호와 나눠 맡기기도 함께 듣는다(worker/role-switch.js).
  const main = cloud ? 'pickle' : await mainRole(db, owner), seat = main !== 'pickle' && main === role;
  if (role === 'pickle' && main !== 'pickle') return { ...restResting(role, null), runner: undefined, note: mainRestMessage(main) };
  // Reconstruct today's requests without marking events as seen, performing
  // a full check-in, restarting work or triggering a downstream delivery.
  const [own, open, previous] = await Promise.all([
    liveSources(db, owner, role),
    all(
      db,
      "SELECT event_id,seen,urgent FROM ieum_attention WHERE owner=? AND (role=? OR (?=1 AND role='pickle')) AND done IS NULL",
      owner,
      role,
      seat ? 1 : 0,
    ),
    scheduled ? first(db,`SELECT coalesce(
      (SELECT revision FROM ieum_checkin WHERE owner=? AND role=? AND kind='integrated' AND via<>'webmcp' ORDER BY id DESC LIMIT 1),
      (SELECT revision FROM ieum_guidance WHERE owner=? AND role=? AND via<>'webmcp' ORDER BY sent_at DESC LIMIT 1)
    ) AS revision WHERE coalesce((SELECT json_extract(settings,'$.enabled')
      FROM ieum_policy WHERE owner=?),1)=1`,owner,role,owner,role,owner) : null,
  ]);
  const found = seat ? [...own, ...(await liveSources(db, owner, 'pickle')).map((e) => ({ ...e, role, main: true }))] : own;
  const byFile = (e) => cloud && e.scope === 'job' && (e.kind === 'file' || (e.kind === 'job' && !!e.ref));
  const events = found.filter((e) => !byFile(e));
  const refresh = !!previous?.revision && previous.revision !== roleSkills[role].revision;
  const priorities = new Set(open.filter((row) => row.urgent).map((row) => row.event_id));
  const seen = new Map(open.map((row) => [row.event_id, row.seen]));
  const now = stamp(), seenAt = (e) => e.seen ?? seen.get(e.event_id) ?? null;
  // 답하지 않은 지목 질문은 마지막으로 본 뒤 한 시간이 지나면 다시 켠다. 본 때는 처음 한 번만 적히므로 마지막 통합 조회도 함께 본다.
  const looked = events.some((e) => e.kind === 'mention' && seenAt(e)) ? (await first(db,
    "SELECT at FROM ieum_checkin WHERE owner=? AND role=? AND kind='integrated' AND via<>'webmcp' ORDER BY id DESC LIMIT 1", owner, role))?.at || 0 : 0;
  // 쉬는 신호: 한 번 본 자료와 알림, 한 시간 안에 본 지목 질문. 세는 칸(signals·mentions)과 목록에는 그대로 남고, 비서를 깨우지만 않는다.
  // 업무·보고·토론 차례·투표는 끝날 때까지 쉬지 않는다.
  const rests = (e) => liveSeenOnce({ ...e, seen: seenAt(e) }) || (e.kind === 'mention' && !!seenAt(e) && now - Math.max(seenAt(e), looked) < restMentionGap);
  const lit = events.filter((e) => !rests(e));
  const isTask = (e) => ['job', 'report', 'turn'].includes(e.kind);
  const report = e => (role==='pickle' || e?.main) && e?.scope==='job' && e.kind==='report';
  const rank = (e) => (rests(e) ? 8 : 0) + (priorities.has(e.event_id) ? 0 : 4) + (report(e) ? 0 : e.kind === 'mention' ? 1 : isTask(e) ? 2 : 3);
  const firstEvent = events.sort((a, b) => rank(a) - rank(b) || a.at - b.at || a.id - b.id)[0];
  const ready = events.filter(isTask).length;
  const one = (e) => ({ scope: e.scope, id: e.id, ...(report(e) ? { action: 'finalize' } : {}) });
  const plans = role === 'pickle' || seat ? await pendingPlans(db, owner) : [];
  // 결과물: 새 요청·수정 요청만 알립니다(접수한 건은 진행 중이라 다시 깨우지 않음). 처리는 통합 조회·ieum_files로.
  const made = (await deliverableQueue(db, owner, role)).filter((d) => d.status !== 'accepted');
  // 켠 까닭(앞에 적은 것부터 처리)과 마지막으로 바뀐 때, 늦은 업무 수. 늦은 단계가 새로 생기면 피클만 한 번 켠다(why의 late, worker/live.js).
  const why = [...(plans.length ? ['assign'] : []), ...restWhy.filter((k) => lit.some((e) => e.kind === k)), ...(!cloud && made.length ? ['deliverable'] : []), ...(refresh ? ['guidance'] : [])];
  const [changed, late] = cloud ? [] : await Promise.all([restChanged(db, owner, role), manageLateRows(db, owner)]);
  // 같은 업무의 신호가 여럿이어도 한 줄이다. 예) 업무 41의 새 일과 지목 질문 → {scope:'job', id:41} 하나
  // turn은 같은 번호가 새 차례로 다시 왔는지 알리는 값이다. 예) 일을 나눈 비서에게 합치기로 돌아온 업무. PC 도구는 차례가 같으면 잠시 쉬고, 다르면 바로 한다
  const queue = !crew ? null : [...new Map([...plans.map((p) => ({ scope: 'plan', id: p.id, action: 'assign' })), ...lit.sort((a, b) => rank(a) - rank(b) || a.at - b.at || a.id - b.id).map((e) => ({ ...one(e), turn: e.event_id.slice(0, 12) }))]
    .map((x) => [x.scope + x.id, x]).reverse()).values()].reverse().slice(0, 12);
  return {
    role,
    checked_at: now,
    poll_after_seconds: role === 'dots' ? 3600 : 300,
    needs_attention: why.length > 0,
    why,
    ...(seat ? { main: true } : {}),
    ...(cloud ? {} : { changed_at: Math.max(changed || 0, ...plans.map((p) => p.created_at || 0), ...made.map((d) => d.updated_at || 0)) || null,
      late: new Set(late.filter((r) => role === 'pickle' || r.role === role).map((r) => r.id)).size }),
    ...(plans.length ? { plans: plans.length } : {}),
    ...(made.length ? { deliverables: made.length, deliverable_next: { id: made[0].id, job_id: made[0].job_id, status: made[0].status } } : {}),
    ...(refresh ? {guidance_update:true} : {}),
    ready,
    mentions: events.filter((e) => e.kind === 'mention').length,
    signals: events.length,
    truncated: false,
    ...(plans.length ? { action: 'assign' } : report(firstEvent) ? {action:'finalize'} : {}),
    next: plans.length ? { scope: 'plan', id: plans[0].id } : firstEvent ? { scope: firstEvent.scope, id: firstEvent.id } : null,
    revision: roleSkills[role].revision,
    ...(crew ? { crew, queue } : {}),
    ...(cloud ? { file_jobs: [...new Set([...found.filter(byFile), ...made].map((x) => x.job_id ?? x.id))], newest: Math.max(0, ...lit.map((e) => e.at)) } : {}),
  };
}

// Secure reuse is opt-in at the transport. The same origin browser and
// the work OAuth resource each authenticate their own request. No credential
// or delegated grant ever crosses between the two or into setup instructions.
async function restNative(db, owner, role, scheduled, condition, bindings) {
  const pause = await roomPause(db, owner);
  if (pause) return json({ ...restPaused(role, pause), scheduled });
  if (await roleIsOff(db, owner, role)) return restOff(role);
  const lane = scheduled ? await runnerRow(db, owner, role) : null;
  if (runnerRests(lane, 'app')) return json({ ...restResting(role, lane.runner), scheduled });
  const signal = await restSignals(db, owner, role, scheduled);
  const { checked_at: at, ready } = signal;
  await usageCheck(db, owner, role, ready);
  const recorded = await first(
    db,
    `INSERT INTO ieum_rest_native(owner,role,last_test,last_poll,polls,last_ready)
    SELECT ?,?,?,?,?,? WHERE EXISTS (${condition})
    ON CONFLICT(owner,role) DO UPDATE SET
     polls=polls+excluded.polls,
     last_test=CASE WHEN excluded.last_test IS NOT NULL THEN max(coalesce(last_test,0),excluded.last_test) ELSE last_test END,
     previous_poll=CASE WHEN last_poll<excluded.last_poll THEN last_poll ELSE previous_poll END,
     last_ready=CASE WHEN excluded.last_poll>=coalesce(last_poll,0) THEN excluded.last_ready ELSE last_ready END,
     last_poll=CASE WHEN excluded.last_poll IS NOT NULL THEN max(coalesce(last_poll,0),excluded.last_poll) ELSE last_poll END
    RETURNING role`,
    owner,
    role,
    scheduled ? null : at,
    scheduled ? at : null,
    Number(scheduled),
    scheduled ? ready : null,
    ...bindings(stamp()),
  );
  ensure(recorded, 401, '기존 업무 연결을 확인하세요.');
  if (scheduled) await testArrived(db, owner, role, 'tracking', 'app', at);
  return json({ ...signal, scheduled });
}
function restPickle(db, req, scheduled) {
  return storageGuard(() => restPickleNow(db, req, scheduled));
}
async function restPickleNow(db, req, scheduled) {
  const url = new URL(req.url);
  ensure(req.method === 'GET', 405);
  ensure(!url.search, 400);
  ensure(!req.headers.has('origin') || req.headers.get('origin') === url.origin, 403);
  ensure(!req.headers.has('sec-fetch-site') || req.headers.get('sec-fetch-site') === 'same-origin', 403,
    `주소를 직접 열 수 없습니다. 피클 전용 브라우저의 /agent#automation 화면에서 ‘${scheduled ? '예약 조회' : '연결 시험'}’ 링크를 누르세요.`);
  const session = deviceCookie(req);
  ensure(!req.headers.has('authorization') && !req.headers.has('x-ieum-key'), 401,
    `이 주소는 피클 전용 브라우저로만 열립니다. 키로 조회하려면 /api/v1/pickle/${scheduled ? 'poll' : 'check'} 로 보내세요.`);
  ensure(session, 401, '연결된 피클 전용 브라우저에서만 열립니다. 피클 브라우저로 /agent 를 열어 먼저 연결하세요.');
  const digest = await hash(session);
  const condition = `SELECT owner FROM ieum_link WHERE session=? AND role='pickle' AND ${activeSession}`;
  const actor = await first(db, condition, digest, policyChange);
  ensure(actor, 401, '승인된 피클 전용 브라우저에서만 조회하세요.');
  // Polling counts as use, so an open Pickle browser does not reach the 60-day limit.
  await run(db, "UPDATE ieum_link SET seen=? WHERE session=? AND role='pickle'", stamp(), digest);
  await testArrived(db, actor.owner, 'pickle', 'access');
  return restNative(db, actor.owner, 'pickle', scheduled, condition + ' AND owner=?', () => [
    digest,
    policyChange,
    actor.owner,
  ]);
}

// Code pairing for the PC connector: the PC asks for a code, the owner types that
// code in the room, and the PC picks up fresh keys once. No clipboard.
// One code can connect several roles; the PC may also ask for each role's MCP key.
// Phishing guard: the room shows where the request came from (country, network, time) next to
// this browser's country, and the owner picks which of the requested roles to connect.
// No plaintext key is ever stored: approval only marks the request, and the keys are created,
// hashed and handed over in the PC's pickup (one D1 batch).
const pairTtl = 600;
const pairAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const pairOrder = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
// Requests without sign-in: at most 5 per network (ip_hash) in 10 minutes, 20 waiting overall.
const pairPerIp = 5;
function pairCode() {
  const b = crypto.getRandomValues(new Uint8Array(8));
  const c = [...b].map((x) => pairAlphabet[x % pairAlphabet.length]).join('');
  return c.slice(0, 4) + '-' + c.slice(4);
}
function pairRequest(input) {
  // Legacy PC tools send {"role":"dots"}: one role, no MCP key.
  if (Object.hasOwn(input, 'role')) {
    ensure(Object.keys(input).length === 1 && pollRoles.includes(input.role), 400, '역할을 확인하세요.');
    return { roles: [input.role], mcp: false, host: null };
  }
  ensure(Object.keys(input).every((k) => ['roles', 'mcp', 'host'].includes(k)), 400, '요청 형식을 확인하세요.');
  const list = input.roles;
  ensure(Array.isArray(list) && list.length >= 1 && list.length <= pairOrder.length && list.every((r) => pollRoles.includes(r)),
    400, '역할을 확인하세요. 예: ["dots","duet"]');
  ensure(input.mcp === undefined || typeof input.mcp === 'boolean', 400, 'mcp 값은 true 또는 false입니다.');
  ensure(input.host === undefined || input.host === null || (typeof input.host === 'string' && input.host.length <= 64),
    400, 'PC 이름은 64자 이내입니다.');
  // Display only: drop control characters so the room shows exactly one short line.
  const host = typeof input.host === 'string' ? input.host.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim() : '';
  return { roles: pairOrder.filter((r) => list.includes(r)), mcp: input.mcp === true, host: host || null };
}
const pairRoles = (row) => {
  try {
    const list = row.roles ? JSON.parse(row.roles) : [row.role];
    return Array.isArray(list) ? pairOrder.filter((r) => list.includes(r)) : [row.role];
  } catch {
    return [row.role];
  }
};
// Expired requests go, approved or not (nothing secret is stored in them).
const pairSweep = (db, now) => run(db, 'DELETE FROM ieum_connect_pair WHERE created<?', now - pairTtl);
async function pairDevice(db, req, step) {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST' });
  const input = await req.json().catch(() => null);
  ensure(input && typeof input === 'object' && !Array.isArray(input), 400, '요청 형식을 확인하세요.');
  const now = stamp();
  await pairSweep(db, now);
  if (step === 'start') {
    const { roles, mcp, host } = pairRequest(input);
    const meta = await reqMeta(req, db);
    // One network cannot flood the owner's room with codes; the overall cap stays as a backstop.
    if (meta.ip_hash) {
      const mine = await first(db, 'SELECT count(*) AS n FROM ieum_connect_pair WHERE ip_hash=? AND created>=?', meta.ip_hash, now - pairTtl);
      ensure((mine?.n || 0) < pairPerIp, 429, '이 네트워크의 연결 요청이 많습니다. 10분 뒤 다시 시도하세요.');
    }
    const waiting = await first(db, 'SELECT count(*) AS n FROM ieum_connect_pair WHERE approved IS NULL');
    ensure((waiting?.n || 0) < 20, 429, '대기 중인 연결 요청이 많습니다. 10분 뒤 다시 시도하세요.');
    const device = random() + random(), code = pairCode();
    await run(db, `INSERT INTO ieum_connect_pair(device,code,role,roles,mcp,host,created,ip_hash,country,asn,org,ua)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    await hash(device), code, roles[0], JSON.stringify(roles), Number(mcp), host, now,
    meta.ip_hash, meta.country, meta.asn, meta.org, meta.ua);
    return json({ device, code, role: roles[0], roles, mcp, expires_in: pairTtl, interval: 3,
      // 코드는 # 뒤에 있어 서버 기록에 남지 않는다. 화면은 읽은 뒤 주소에서 지우고, 승인은 소유자가 직접 누른다.
      approve: oauthIssuer + '/room#operations-pc-' + code.replace('-', '') });
  }
  ensure(Object.keys(input).length === 1 && typeof input.device === 'string' && /^[a-f0-9]{80}$/.test(input.device), 400, '요청 형식을 확인하세요.');
  const key = await hash(input.device);
  const row = await first(db, 'SELECT owner,role,roles,mcp,host,approved FROM ieum_connect_pair WHERE device=? AND created>=?', key, now - pairTtl);
  if (!row) return json({ status: 'expired' }, 404);
  if (!row.approved || !row.owner) return json({ status: 'pending' });
  // Pickup: create the keys now and store only their hashes. One D1 batch (a single transaction):
  // claim the approved request, rotate each chosen role and delete the request, or nothing at all.
  const roles = pairRoles(row), withMcp = row.mcp === 1, owner = row.owner;
  const keys = [], writes = [], claim = random();
  const claimed = 'EXISTS(SELECT 1 FROM ieum_connect_pair WHERE device=? AND owner=? AND token=?)';
  const mine = [key, owner, claim];
  writes.push(q(db, `UPDATE ieum_connect_pair SET token=? WHERE device=? AND owner=? AND approved IS NOT NULL
    AND token IS NULL AND created>=? RETURNING device`, claim, key, owner, now - pairTtl));
  for (const role of roles) {
    const token = 'irp_' + random(), issued = { role, token }, revision = await pcRevision(row.host);
    if (withMcp) issued.mcp_key = 'ieum_' + random() + random();
    keys.push(issued);
    // PC 자리의 앞 키만 바꾼다. 앞 버전이 만든 앱 키가 이 자리에 있으면 앱 자리로 옮겨 계속 쓰게 한다.
    const same = `owner=? AND role=? AND ${claimed}`, at = [owner, role, ...mine];
    writes.push(keepAppRest(db, same, ...at), retireRest(db, 'pc', now, same, ...at));
    if (withMcp) writes.push(retireMcp(db, 'pc', now, `${same} AND ${pcMcpInLink}`, ...at),
      q(db, `UPDATE ieum_link SET mcp_hash=NULL,mcp_issued=NULL,mcp_seen=NULL,mcp_grace=NULL WHERE ${same}
        AND EXISTS(SELECT 1 FROM ieum_role_key k WHERE k.digest=mcp_hash AND k.retired_at IS NOT NULL)`, ...at),
      retireSlot(db, 'mcp', 'pc', now, same, ...at));
    writes.push(q(db, `INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) SELECT ?,?,?,?,? WHERE ${claimed}
      ON CONFLICT(owner,role) DO UPDATE SET digest=excluded.digest,revision=excluded.revision,issued_at=excluded.issued_at,
      polls=0,last_test=NULL,last_poll=NULL,previous_poll=NULL,last_ready=NULL`, owner, role, await hash(token), revision, now, ...mine));
    if (withMcp) writes.push(q(db, `INSERT INTO ieum_role_key(digest,owner,role,kind,revision,issued_at) SELECT ?,?,?,'mcp',?,? WHERE ${claimed}`,
      await hash(issued.mcp_key), owner, role, revision, now, ...mine));
  }
  // 이 PC는 이제 새 키를 쓴다. 전에 쓰던 키의 기록을 지워, 앱에도 넣어 둔 그 키를 PC의 것으로 보지 않게 한다.
  writes.push(q(db, `UPDATE ieum_connect_device SET keys=json_remove(keys,${roles.map(() => '?').join()}) WHERE owner=? AND host=? AND ${claimed}`,
    ...roles.map((r) => '$.' + r), owner, row.host, ...mine));
  writes.push(q(db, 'DELETE FROM ieum_connect_pair WHERE device=? AND token=?', key, claim));
  const [taken] = await db.batch(writes);
  // A second pickup (or a race with the first) finds nothing to claim.
  if (!taken?.results?.length) return json({ status: 'expired' }, 404);
  return json({ status: 'approved', role: keys[0].role, token: keys[0].token, keys });
}
async function pairFind(db, code) {
  ensure(typeof code === 'string', 400, '확인 코드를 입력하세요.');
  const plain = code.toUpperCase().replace(/[^A-Z0-9]/g, '');
  ensure(plain.length === 8, 400, 'PC에 표시된 8자리 확인 코드를 입력하세요.');
  const now = stamp();
  await pairSweep(db, now);
  const row = await first(db, `SELECT device,role,roles,mcp,host,created,country,asn,org FROM ieum_connect_pair
    WHERE code=? AND approved IS NULL AND created>=?`,
  plain.slice(0, 4) + '-' + plain.slice(4), now - pairTtl);
  ensure(row, 404, '확인 코드가 없거나 만료됐습니다. PC에서 다시 연결을 시작하세요.');
  return { ...row, roles: pairRoles(row), mcp: row.mcp === 1 };
}
// Owner preview: what this code would connect and where the request came from, before anything is issued.
// host is what the PC says about itself (unverified). from: Cloudflare's view of the requester.
// here: the country of the browser the owner is using now, to spot a code relayed from abroad.
async function pairPeek(db, owner, input, req) {
  ensure(Object.keys(input).length === 1, 400, '확인 코드를 입력하세요.');
  const row = await pairFind(db, input.code);
  const here = req ? (await reqMeta(req)).country : null;
  // 앱 키일 수 있어 연결할 때 앱 자리로 옮기는 앞 버전의 키(keepAppRest)는 끊기지 않으므로 뺀다.
  const held = await deviceKeys(db, owner, `kind='poll' AND used>? AND role IN (SELECT role FROM ieum_rest_poll p WHERE owner=? AND ${pcPoll('p')})`,
    stamp() - linkIdle, owner);
  return {
    roles: row.roles,
    mcp: row.mcp,
    host: row.host || '',
    // 승인하면 연결이 끊기는 다른 PC. 이름이 같으면 그 PC를 다시 연결하는 것으로 본다.
    replaces: held.filter((k) => row.roles.includes(k.role) && k.pcs[0]?.host && k.pcs.every((d) => d.host !== row.host))
      .map((k) => ({ role: k.role, host: k.pcs[0].host })).sort((a, b) => pairOrder.indexOf(a.role) - pairOrder.indexOf(b.role)),
    created: row.created,
    expires_in: Math.max(0, row.created + pairTtl - stamp()),
    from: { country: row.country ?? null, org: row.org ?? null, asn: row.asn ?? null, at: row.created },
    here: { country: here },
    // Countries are compared only when both are known.
    country_mismatch: !!(row.country && here && row.country !== here),
  };
}
// The owner approves only the roles ticked in the room (a subset of the request). roles omitted:
// every requested role (older rooms). mcp: also issue each chosen role's MCP key, if the PC asked.
async function pairApprove(db, owner, input) {
  ensure(Object.keys(input).every((k) => ['code', 'mcp', 'roles', 'run_on_pc'].includes(k)), 400, '요청 형식을 확인하세요.');
  ensure(input.mcp === undefined || typeof input.mcp === 'boolean', 400, 'mcp 값은 true 또는 false입니다.');
  ensure(input.run_on_pc === undefined || typeof input.run_on_pc === 'boolean', 400, '요청 형식을 확인하세요.');
  const row = await pairFind(db, input.code);
  let roles = row.roles;
  if (input.roles !== undefined) {
    ensure(Array.isArray(input.roles) && input.roles.length >= 1 && input.roles.length <= pairOrder.length && new Set(input.roles).size === input.roles.length &&
      input.roles.every((r) => typeof r === 'string' && row.roles.includes(r)),
    400, '연결할 역할을 PC가 요청한 역할 중에서 하나 이상 고르세요.');
    roles = pairOrder.filter((r) => input.roles.includes(r));
  }
  const now = stamp();
  const withMcp = row.mcp && input.mcp === true;
  // Only a mark: no key exists until the PC picks it up.
  const claimed = await first(db, `UPDATE ieum_connect_pair SET owner=?,approved=?,roles=?,role=?,mcp=?,token=NULL,issued=NULL
    WHERE device=? AND approved IS NULL AND created>=? RETURNING device`,
  owner, now, JSON.stringify(roles), roles[0], Number(withMcp), row.device, now - pairTtl);
  ensure(claimed, 409, '이미 처리됐거나 만료된 요청입니다. PC에서 다시 연결을 시작하세요.');
  // 승인하면서 이 비서들의 자동 실행을 PC가 맡게 한다(PC가 키를 받아 가면 서버·앱은 쉼).
  if (input.run_on_pc) for (const role of roles) await runnerSave(db, owner, role, { runner: 'pc' });
  return { ok: true, role: roles[0], roles, mcp: withMcp, from: row.country ?? null };
}

// GET /connect.ps1 (public): `irm <origin>/connect.ps1 | iex` downloads the PC tool from this
// Worker's static assets, checks SHA-256 and starts the setup wizard. Nothing else runs.
// files: { 'ieum-connect.exe': sha256, 'ieum-connect-tray.exe'?: sha256 } from scripts/build.mjs, or null.
// update=true (/connect.ps1?update=1, PC 도구의 '업데이트' 버튼): 같은 내려받기·검증·교체 뒤 설치 창 없이 트레이만 다시 켠다.
// pick {role, cli} (/connect.ps1?role=dots&cli=codex, 홈페이지의 배치 파일): 이 비서만 콘솔에서 끝까지 설정한다.
//   ① CLI 설치(없을 때만) ② 로그인(안 돼 있을 때만) → PC 연결 도구 설치(없거나 옛 버전일 때만)
//   → `ieum-connect setup --roles X --cli X=Y` (설정 저장·코드 연결·MCP 등록·연결 확인·자동 실행)
const pcScriptRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const connectClis = ['claude', 'codex', 'agy', 'gemini', 'grok', 'muse'];
// PC 도구의 기본 실행 도구와 같음 (daemon/src/clis.rs preferred_cli)
const connectDefaultCli = { pickle: 'agy', duet: 'claude', muse: 'agy', dots: 'codex', gemini: 'agy', grok: 'claude' };
// 연결 창이 열리자마자 이 비서를 연결한다. 예: /connect.cmd?for=grok · all이면 그 PC에서 바로 되는 비서를 모두 연결한다.
const connectFor = (u) => [...pcScriptRoles, 'all'].find((r) => r === u.searchParams.get('for')) || null;
function connectPick(u) {
  const role = u.searchParams.get('role');
  if (!pcScriptRoles.includes(role)) return null;
  const cli = u.searchParams.get('cli');
  return { role, cli: connectClis.includes(cli) ? cli : connectDefaultCli[role] };
}
// 고른 CLI 설치·로그인 (PowerShell 5.1: .ps1 대신 .cmd/.exe를 직접 부름 · 실패해도 마법사로 이어감)
function connectCliSteps(cli) {
  const pkg = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', gemini: '@google/gemini-cli' }[cli];
  const product = { claude: 'Claude Code', codex: 'Codex CLI', agy: 'Antigravity CLI', gemini: 'Gemini CLI', grok: 'Grok Build', muse: 'Muse Code' }[cli];
  // npm이 아니라 만든 회사의 공식 설치 스크립트 (daemon/src/clis.rs install_script와 같음)
  const script = { agy: ['구글', 'https://antigravity.google/cli/install.ps1'], grok: ['xAI', 'https://x.ai/cli/unified/install.ps1'], muse: ['Meta', 'https://dev.meta.ai/install.ps1'] }[cli];
  const status = { claude: "@('auth', 'status')", codex: "@('login', 'status')", agy: "@('login', '--status')" }[cli];
  const login = { claude: "@('auth', 'login')", codex: "@('login')", agy: "@('login')", grok: "@('login')", muse: '@()' }[cli];
  // grok·muse는 상태 명령이 없어 로그인 파일에 내용이 있는지만 본다 (값은 읽어 내지 않음)
  const guess = {
    grok: "[bool]$env:XAI_API_KEY -or (Test-Saved (Join-Path $(if ($env:GROK_HOME) { $env:GROK_HOME } else { Join-Path $env:USERPROFILE '.grok' }) 'auth.json'))",
    muse: "[bool]$env:META_API_KEY -or (Test-Saved (Join-Path $(if ($env:XDG_CONFIG_HOME) { $env:XDG_CONFIG_HOME } else { Join-Path $env:USERPROFILE '.config' }) 'muse\\auth.json'))",
  }[cli];
  const how = { grok: 'SuperGrok·X Premium+ 구독 계정으로 로그인하세요 (유료)', muse: 'Muse Code를 구독한 메타 계정으로 로그인한 뒤 /exit로 나오면 이어집니다 (유료)' }[cli] || '열린 브라우저에서 로그인을 마치세요';
  return [
    "  function Find-Tool([string]$n) { Get-Command ($n + '.cmd'), ($n + '.exe') -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1 }",
    // 방금 설치한 프로그램은 새 창부터 PATH에 잡히므로 이 창에도 더한다
    "  function Update-ToolPath { $env:Path = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), (Join-Path $env:APPDATA 'npm'), (Join-Path $env:LOCALAPPDATA 'Programs\\ieum-node'), (Join-Path $env:LOCALAPPDATA 'agy\\bin'), (Join-Path $env:LOCALAPPDATA 'Programs\\muse'), (Join-Path $env:USERPROFILE '.grok\\bin'), (Join-Path $env:USERPROFILE '.local\\bin')) -join ';' }",
    '  Update-ToolPath',
    "  Write-Host ''",
    "  Write-Host '① " + product + " 설치 확인' -ForegroundColor Cyan",
    "  $tool = Find-Tool '" + cli + "'",
    '  if ($tool) { Write-Host (\'  있음 · \' + $tool.Source) }',
    '  else {',
    ...(script
      ? [
          "    Write-Host '  설치 중 · " + script[0] + " 공식 설치 스크립트'",
          "    powershell -NoProfile -ExecutionPolicy Bypass -Command 'irm " + script[1] + " | iex'",
        ]
      : [
          "    if (-not (Find-Tool 'npm')) {",
          "      Write-Host '  Node.js 설치 중 · nodejs.org 공식 파일 (관리자 확인 없음)'",
          ...NODE_INSTALL.split('\n').filter((l) => l && !l.startsWith('#')).map((l) => '      ' + l),
          "      $node = Join-Path $env:LOCALAPPDATA 'Programs\\ieum-node'",
          "      try { & { Install-IeumNode 'https://nodejs.org/dist' $node; Add-IeumUserPath @($node, (Join-Path $env:APPDATA 'npm')) } | ForEach-Object { Write-Host ('  ' + $_) } }",
          "      catch { Write-Host ('  ' + $_.Exception.Message) -ForegroundColor Yellow }",
          '      Update-ToolPath',
          "      if (-not (Find-Tool 'npm') -and (Find-Tool 'winget')) {",
          "        Write-Host '  다른 방법으로 다시 설치합니다 · Windows 확인 창이 뜨면 허용하세요'",
          '        winget install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements',
          '        Update-ToolPath',
          '      }',
          "      if (-not (Find-Tool 'npm')) { Write-Host '  Node.js가 필요합니다 · https://nodejs.org 에서 LTS를 설치한 뒤 다시 실행하세요' -ForegroundColor Yellow }",
          '    }',
          "    $npm = Find-Tool 'npm'",
          "    if ($npm) { Write-Host '  설치 중 · npm install -g " + pkg + "'; & $npm.Source install -g '" + pkg + "' }",
        ]),
    '    Update-ToolPath',
    "    $tool = Find-Tool '" + cli + "'",
    "    if ($tool) { Write-Host '  설치됨' -ForegroundColor Green } else { Write-Host '  설치하지 못했습니다 · 연결 도구가 한 번 더 시도합니다' -ForegroundColor Yellow }",
    '  }',
    "  Write-Host ''",
    "  Write-Host '② 로그인 확인' -ForegroundColor Cyan",
    ...(cli === 'gemini'
      ? ["  Write-Host '  Gemini CLI는 API 키를 씁니다 · 이어지는 연결 도구 창에서 안내합니다'"]
      : [
          ...(guess ? ['  function Test-Saved([string]$p) { (Test-Path -LiteralPath $p) -and ((Get-Item -LiteralPath $p).Length -gt 10) }'] : []),
          '  if ($tool) {',
          ...(guess
            ? ['    if (' + guess + ") { Write-Host '  로그인됨' }"]
            : ['    $null = & $tool.Source ' + status + ' 2>&1', "    if ($LASTEXITCODE -eq 0) { Write-Host '  로그인됨' }"]),
          '    else {',
          "      Write-Host '  로그인합니다 · " + how + "'",
          '      & $tool.Source ' + login,
          '    }',
          '  }',
        ]),
    "  Write-Host ''",
    "  Write-Host '③ PC 연결 도구 · 코드 연결 · 이음 등록 · 시험' -ForegroundColor Cyan",
  ];
}

// guide: 설명서 사이트용(connect.txt). 실행 파일을 받을 폴더 주소이며, 협업실 주소는 명령에 적힌 $env:IEUM_ORIGIN에서 읽는다.
// base: 협업실이 실행 파일을 갖고 있지 않을 때 받을 폴더 주소(GitHub 배포본). role: 연결 창을 이 비서에서 시작한다.
function connectScript(origin, files, update = false, pick = null, version = null, guide = null, base = null, role = null) {
  const sha = /^[a-f0-9]{64}$/;
  const names = ['ieum-connect.exe', 'ieum-connect-tray.exe'].filter((n) => sha.test(files?.[n] || ''));
  const valid = !!guide || /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin);
  const title = update ? '업데이트' : pick ? '설정 · ' + pick.role + ' · ' + pick.cli : '설치';
  const head = ['# 이음 PC 연결 도구 ' + title,
    '# 사용법: ' + (guide ? 'ChatGPT Sites 협업실 > 협업 운영 > PC 연결·관리의 설치 명령' : 'irm ' + (valid ? origin : '<협업실 주소>') + '/connect.ps1 | iex'), ''];
  if (!valid || !names.includes('ieum-connect.exe'))
    return [...head,
      '& {',
      "  Write-Host '이음 PC 연결 도구: 실행 파일이 아직 배포되지 않았습니다.' -ForegroundColor Yellow",
      "  Write-Host '이 협업실에서는 PC 연결 도구를 내려받을 수 없습니다. (Cloudflare 설치본에서 관리자가 배포)'",
      "  Write-Host '대신 협업 운영 > 역할별 세부 설정 > 자동 실행의 [앱 자체 방식]을 쓰세요.'",
      '}', ''].join('\r\n');
  const q = (s) => "'" + s.replaceAll("'", "''") + "'";
  const hasTray = names.includes('ieum-connect-tray.exe');
  // 더 새 버전이 있으면 그대로 둔다 (다른 협업실이나 예전 설치 파일로 되돌아가지 않게).
  // 비서 설정은 같은 버전이고 내용까지 같을 때도 내려받지 않는다 (트레이를 멈추지 않음)
  const fresh = /^\d+\.\d+\.\d+$/.test(version || '');
  const ifOld = (lines) => (fresh ? ['  if ($need) {', ...lines.map((l) => '  ' + l), '  }'] : lines);
  return [...head,
    '& {',
    // 회사·학교 PC는 스크립트를 제한해 두기도 한다. 영어 오류 대신 까닭과 다른 방법을 알린다.
    "  if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {",
    "    Write-Host '프로그램 설치를 막아 둔 PC입니다 (회사·학교 PC에서 흔합니다).' -ForegroundColor Yellow",
    "    Write-Host '다른 PC에서 하거나, 협업실의 비서 연결하기에서 PC 없이 쓰는 방법을 고르세요.'",
    '    return',
    '  }',
    "  if ([Environment]::OSVersion.Version.Major -lt 10 -or -not [Environment]::Is64BitOperatingSystem) {",
    "    Write-Host 'Windows 10·11(64비트)에서만 설치할 수 있습니다. 협업실의 비서 연결하기에서 PC 없이 쓰는 방법을 고르세요.' -ForegroundColor Yellow",
    '    return',
    '  }',
    // PowerShell 7에서 이어 켜진 Windows PowerShell은 7판 부품 목록을 물려받아 Get-FileHash를 찾지 못한다
    "  if ($PSVersionTable.PSVersion.Major -lt 6) { $env:PSModulePath = @($env:PSModulePath -split ';' | Where-Object { $_ -and $_ -notmatch '\\\\PowerShell\\\\|\\\\Microsoft\\.PowerShell_' }) -join ';' }",
    ...(pick ? [...connectCliSteps(pick.cli)] : []),
    "  $ErrorActionPreference = 'Stop'",
    "  $ProgressPreference = 'SilentlyContinue'",
    '  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
    ...(guide
      ? [
          "  $origin = ([string]$env:IEUM_ORIGIN).Trim().TrimEnd('/')",
          "  $update = $env:IEUM_UPDATE -eq '1'",
          "  $role = if ($env:IEUM_ROLE -match '^(all|" + pcScriptRoles.join('|') + ")$') { $env:IEUM_ROLE } else { '' }",
          '  $env:IEUM_ORIGIN = $null; $env:IEUM_UPDATE = $null; $env:IEUM_ROLE = $null',
          "  if ($origin -notmatch '^https://[a-zA-Z0-9][a-zA-Z0-9-]*(\\.[a-zA-Z0-9-]+)+$') {",
          "    Write-Host '협업실 주소가 없습니다 · 협업실 > 협업 운영 > 비서 연결하기에서 설치 파일을 받아 여세요' -ForegroundColor Yellow",
          '    return',
          '  }',
        ]
      : ['  $origin = ' + q(origin)]),
    "  $dir = Join-Path $env:LOCALAPPDATA 'Programs\\ieum-connect'",
    '  $files = @(',
    names.map((n) => '    @{ Name = ' + q(n) + '; Sha256 = ' + q(files[n]) + ' }').join(',\r\n'),
    '  )',
    "  Write-Host ('이음 PC 연결 도구 " + (update ? '업데이트' : '설치') + " · ' + $origin)",
    ...(hasTray ? ["  $tray = Join-Path $dir 'ieum-connect-tray.exe'"] : []),
    ...(fresh
      ? [
          // 하나라도 없거나 예전 것이면 모두 받는다. 0.11.2 앞의 실행 파일에는 버전 정보가 없어 0.0.0으로 읽힌다
          "  $want = [version]'" + version + "'",
          '  $need = $false',
          '  foreach ($f in $files) {',
          '    $at = Join-Path $dir $f.Name',
          '    $info = (Get-Item -LiteralPath $at -ErrorAction SilentlyContinue).VersionInfo',
          '    $have = [version]::new([int]$info.FileMajorPart, [int]$info.FileMinorPart, [int]$info.FileBuildPart)',
          '    if ($have -lt $want -or ($have -eq $want' +
            (pick ? ' -and (Get-FileHash -Algorithm SHA256 -LiteralPath $at).Hash.ToLowerInvariant() -ne $f.Sha256' : '') + ')) { $need = $true }',
          '  }',
          "  if (-not $need) { Write-Host ('  이미 최신 · v' + $have) }",
        ]
      : []),
    ...ifOld(['  New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    '  foreach ($f in $files) {',
    '    $target = Join-Path $dir $f.Name',
    "    $temp = $target + '.download'",
    "    Write-Host ('내려받는 중 · ' + $f.Name)",
    // 인터넷이 잠깐 끊겨도 세 번까지 다시 받는다
    '    $got = $false',
    '    foreach ($wait in 0, 2, 5) {',
    '      if ($wait) { Start-Sleep -Seconds $wait }',
    '      try {',
    "        Invoke-WebRequest -UseBasicParsing -Uri (" + (guide || base ? q(guide || base) : "$origin + '/downloads/'") + ' + $f.Name) -OutFile $temp',
    '        $got = $true',
    '        break',
    '      } catch { }',
    '    }',
    '    if (-not $got) {',
    '      Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $temp',
    "      Write-Host ('내려받기 실패 · ' + $f.Name + ' · 인터넷 연결을 확인한 뒤 다시 실행하세요.') -ForegroundColor Red",
    '      return',
    '    }',
    '    $actual = (Get-FileHash -Algorithm SHA256 -LiteralPath $temp).Hash.ToLowerInvariant()',
    '    if ($actual -ne $f.Sha256) {',
    '      Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $temp',
    "      Write-Host ('파일 검증 실패(SHA256 불일치) · ' + $f.Name + ' · 설치를 중단했습니다.') -ForegroundColor Red",
    '      return',
    '    }',
    '    Unblock-File -LiteralPath $temp',
    '  }',
    // Every file is downloaded and verified before a running copy is touched. Then stop only this tool's own copies
    // (any process whose file is in the install folder, including a renamed *.old one) so the files can
    // be replaced; the setup wizard below starts the new tray again.
    '  $mine = @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path.StartsWith($dir + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase) })',
    // 처음 연결하는 동안에는 연결 창도 같은 프로그램이다. 설정이 없는데 켜면 '오류' 표시만 남으므로 세지 않는다
    "  $hadTray = @($mine | Where-Object { $_.ProcessName -like 'ieum-connect-tray*' }).Count -gt 0 -and (Test-Path -LiteralPath (Join-Path $env:APPDATA 'ieum-connect\\config.toml'))",
    '  if ($mine.Count) {',
    "    Write-Host ('실행 중인 PC 연결 도구를 멈추고 교체합니다 · ' + $mine.Count + '개')",
    '    $mine | Stop-Process -Force -ErrorAction SilentlyContinue',
    '    $mine | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue',
    '  }',
    // 백신이 새 파일을 살피는 동안에는 이름을 바꿀 수 없다. 2초까지 다시 해 본다
    '  $move = {',
    '    param($from, $to)',
    '    foreach ($n in 1..10) {',
    '      try { Move-Item -Force -LiteralPath $from -Destination $to; return }',
    '      catch { if ($n -eq 10) { throw }; Start-Sleep -Milliseconds 200 }',
    '    }',
    '  }',
    // 앞 버전은 모두 바꾸고 새 도구가 켜질 때까지 옆에 둔다. 어디서 실패하든 두 파일을 함께 되돌린다
    "  $had = Test-Path -LiteralPath (Join-Path $dir 'ieum-connect.exe')",
    '  $done = @()',
    '  try {',
    '    foreach ($f in $files) {',
    "      $why = $f.Name + ' · 작업 관리자에서 ieum-connect를 모두 끝낸 뒤 다시 실행하세요.'",
    '      $target = Join-Path $dir $f.Name',
    '      $old = $null',
    '      if (Test-Path -LiteralPath $target) {',
    "        $old = $target + '.' + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.old'",
    '        & $move $target $old',
    '      }',
    '      $done += @{ Target = $target; Old = $old }',
    "      & $move ($target + '.download') $target",
    '    }',
    // 앞 버전을 지우기 전에 새 프로그램이 정말 켜지는지 본다
    "    $why = '이 PC가 새 프로그램 실행을 막았습니다 (백신이나 회사·학교 PC 설정).'",
    "    $ran = Start-Process -FilePath (Join-Path $dir 'ieum-connect.exe') -ArgumentList '--version' -WindowStyle Hidden -Wait -PassThru",
    '    if ($ran.ExitCode) { throw $why }',
    // 켜져 있던 트레이는 바로 다시 켠다. 승인을 기다리다 창을 닫아도 이미 연결한 비서는 계속 일한다
    ...(!hasTray ? []
      : update || guide ? ['    if ($hadTray' + (update ? ' -or $true' : ' -or $update') + ') { Start-Process -FilePath $tray; $hadTray = $true }']
      : ['    if ($hadTray) { Start-Process -FilePath $tray }']),
    '  } catch {',
    '    $back = $true',
    '    foreach ($d in $done) {',
    '      Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $d.Target',
    '      if ($d.Old) { try { & $move $d.Old $d.Target } catch { $back = $false } }',
    '    }',
    "    foreach ($g in $files) { Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath ((Join-Path $dir $g.Name) + '.download') }",
    "    Write-Host ('설치 실패 · ' + $why) -ForegroundColor Red",
    "    if (-not $back) { Write-Host '쓰던 버전으로 되돌리지 못했습니다. 컴퓨터를 껐다 켠 뒤 다시 실행하세요.' -ForegroundColor Red }",
    "    elseif ($had) { Write-Host '쓰던 버전은 그대로 두었습니다.' }",
    "    else { Write-Host '계속 막히면 다른 PC에서 하거나, 협업실의 비서 연결하기에서 PC 없이 쓰는 방법을 고르세요.' }",
    ...(hasTray ? ['    if ($hadTray) { try { Start-Process -FilePath $tray } catch { } }'] : []),
    '    return',
    '  }',
    "  Get-ChildItem -LiteralPath $dir -ErrorAction SilentlyContinue | Where-Object { $_.Extension -in '.old', '.keep' } | Remove-Item -Force -ErrorAction SilentlyContinue",
    "  Write-Host ('설치 완료 · ' + $dir) -ForegroundColor Green"]),
    ...(pick
      ? [
          // 이 창에서 그대로 마법사를 실행해 모든 진행이 보인다 (설정·코드 연결·MCP 등록·확인·자동 실행·트레이)
          "  $ErrorActionPreference = 'Continue'",
          "  & (Join-Path $dir 'ieum-connect.exe') setup --origin $origin --roles '" + pick.role + "' --cli '" + pick.role + '=' + pick.cli + "'",
          "  if ($LASTEXITCODE -eq 0) { Write-Host '모두 마쳤습니다 · 트레이 아이콘에서 상태를 볼 수 있습니다' -ForegroundColor Green }",
          "  else { Write-Host '일부 단계가 끝나지 않았습니다 · 위의 안내를 확인하고 이 파일을 다시 실행하세요' -ForegroundColor Yellow }",
        ]
      : update && hasTray
      ? [
          // 설정은 그대로 두고 트레이만 다시 켭니다(승인 다시 받지 않음).
          "  Write-Host '업데이트 완료 · 트레이를 다시 켭니다'",
          '  if (-not $hadTray) { Start-Process -FilePath $tray }',
        ]
      : hasTray
      ? [
          ...(guide
            ? [
                '  if ($update) {',
                "    Write-Host '업데이트 완료 · 트레이를 다시 켭니다'",
                '    if (-not $hadTray) { Start-Process -FilePath $tray }',
                '    return',
                '  }',
              ]
            : []),
          "  if (Test-Path -LiteralPath $tray) { $run = $tray; $runArgs = @('--setup', '--origin', $origin) }",
          "  else { $run = Join-Path $dir 'ieum-connect.exe'; $runArgs = @('setup', '--origin', $origin) }",
          ...(guide ? ["  if ($role -and $run -eq $tray) { $runArgs += '--auto'; if ($role -ne 'all') { $runArgs += @('--role', $role) } }"]
            : role === 'all' ? ["  if ($run -eq $tray) { $runArgs += '--auto' }"]
            : pcScriptRoles.includes(role) ? ["  if ($run -eq $tray) { $runArgs += @('--auto', '--role', '" + role + "') }"] : []),
          "  Write-Host '연결 창을 엽니다 · 이제 이 창은 닫아도 됩니다'",
          '  try { Start-Process -FilePath $run -ArgumentList $runArgs }',
          '  catch {',
          "    Write-Host '이 PC가 프로그램 실행을 막았습니다 (백신이나 회사·학교 PC 설정).' -ForegroundColor Red",
          "    Write-Host '다른 PC에서 하거나, 협업실의 비서 연결하기에서 PC 없이 쓰는 방법을 고르세요.'",
          '  }',
        ]
      : [
          "  Write-Host '새 창에서 설정 마법사를 시작합니다.'",
          "  Start-Process -FilePath (Join-Path $dir 'ieum-connect.exe') -ArgumentList @('setup', '--origin', $origin)",
        ]),
    '}', ''].join('\r\n');
}
// Only Cloudflare serves dist/public (wrangler.toml [assets]); ChatGPT Sites has no static downloads.
// scripts/build.mjs sets connectFiles only for an exe that has the setup wizard. The source has no exe, so a room
// built without Rust (most rooms, and every GitHub Actions update) points at the signed-off GitHub release instead.
const connectOwn = () => (typeof connectFiles === 'undefined' ? null : connectFiles);
const connectBase = () => 'https://github.com/Namer-kimhyojin/ieum-ai-room/releases/download/' + connectRelease.tag + '/';
const connectOfficial = () => !connectOwn() && typeof connectRelease === 'object' && !!connectRelease;
const connectServed = () => (authMode === 'sites' ? null : connectOfficial() ? connectRelease.files : connectOwn());
const connectServedVersion = () => (connectOfficial() ? connectRelease.version : typeof connectVersion === 'string' ? connectVersion : null);
const connectReady = () => !!connectServed()?.['ieum-connect.exe'];
// ChatGPT Sites 협업실은 공개 설명서 사이트에서 받는다. 주소는 PC 안의 명령에만 있고 설명서 사이트로 보내지 않는다.
const connectGuide = 'https://namer-kimhyojin.github.io/ieum-ai-room';
const connectCommand = (origin) =>
  connectReady()
    ? 'irm ' + origin + '/connect.ps1 | iex'
    : authMode === 'sites' && /^https:\/\/[a-z0-9][a-z0-9.-]*\.(chatgpt|chatgpt-team)\.site$/i.test(origin)
      ? "$env:IEUM_ORIGIN='" + origin + "'; irm '" + connectGuide + "/connect.txt' | iex"
      : null;
function connectInstaller(u) {
  const files = connectServed();
  const update = u.searchParams.get('update') === '1';
  return new Response(connectScript(u.origin, files, update, update ? null : connectPick(u), connectServedVersion(), null,
    connectOfficial() ? connectBase() : null, connectFor(u)), {
    headers: { ...head, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'inline; filename="connect.ps1"' },
  });
}

// GET /connect.cmd (public, 홈페이지의 '배치 파일 받기'): 더블클릭하면 PowerShell로 /connect.ps1을 실행한다.
// cmd 파일은 코드 페이지에 따라 한글이 깨지므로 ASCII만 쓰고, 안내 문구는 PowerShell 스크립트가 보여 준다.
function connectBatch(origin, pick, role = null, guide = false) {
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin)) return null;
  const shell = '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command ';
  // 사이트 문 앞에서 막히는 ChatGPT Sites는 설명서 사이트의 설치 문구를 쓴다. 협업실 주소는 PC 안에만 둔다.
  if (guide)
    return ['@echo off', 'title IEUM PC connector', 'echo IEUM - please wait...', 'set "IEUM_ORIGIN=' + origin + '"', ...(role ? ['set "IEUM_ROLE=' + role + '"'] : []),
      shell + '"irm \'' + connectGuide + '/connect.txt\' | iex"',
      'if errorlevel 1 echo Failed. Check the internet connection and run this file again.', 'echo.', 'pause', ''].join('\r\n');
  const url = origin + '/connect.ps1' + (pick ? '?role=' + pick.role + '&cli=' + pick.cli : role ? '?for=' + role : '');
  return ['@echo off', 'title IEUM PC connector' + (pick ? ' - ' + pick.role : ''), 'echo IEUM PC connector: ' + url.replace('&', '^&'), 'echo.',
    shell + '"irm \'' + url + '\' | iex"',
    'if errorlevel 1 echo PowerShell failed. Open PowerShell and run: irm ' + url.replace('&', '^&') + ' ^| iex',
    'echo.', 'pause', ''].join('\r\n');
}
function connectBatchFile(u) {
  const body = connectReady() ? connectBatch(u.origin, connectPick(u), connectFor(u))
    : connectCommand(u.origin) ? connectBatch(u.origin, null, connectFor(u), true) : null;
  if (!body) return new Response('PC connector is not served here.', { status: 404, headers: { ...head, 'Content-Type': 'text/plain; charset=utf-8' } });
  const pick = connectPick(u) || (connectFor(u) && { role: connectFor(u) });
  return new Response(body, {
    headers: { ...head, 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store',
      'Content-Disposition': 'attachment; filename="ieum-connect' + (pick ? '-' + pick.role : '') + '.cmd"' },
  });
}

// GET /connect/version (public): PC 도구가 새 버전을 알아채도록 배포본 버전과 해시만 돌려줍니다. DB를 읽지 않습니다.
// room은 협업실 버전이다. 업데이트 도구가 앞뒤 버전을 확인할 때 쓴다.
function connectVersionInfo() {
  const files = connectServed();
  const version = files?.['ieum-connect.exe'] ? connectServedVersion() : null;
  return new Response(JSON.stringify({ version, files: version ? files : null, room: typeof releaseVersion === 'string' ? releaseVersion : null }), {
    headers: { ...head, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}
