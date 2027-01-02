// 늦은 일 챙기기(drizzle/0053). 맡은 비서가 제때 답하지 않으면 이음이 그 비서를 다시 부른다(독려). 업무의 단계 번호는 바꾸지 않아,
// 일하던 비서가 그대로 제출할 수 있다. 다시 부른 횟수를 요청 번호에 붙이므로(worker/live.js) 닷츠·듀엣·휴대폰에 새 요청으로 간다.
// 그래도 답이 없으면 다른 비서에게 넘긴다. 내가 직접 고른 담당이면 바꾸지 않고 나에게 묻는다.
// 예) #41을 13:00에 닷츠가 맡음 → 15:00 독려 → 15:30 독려(마지막) → 16:30 듀엣에게 넘김
// 피클이 한 시간 안에 나눠 맡기지 않은 배정 요청은 이음이 대신 맡긴다. 피클은 최종 보고 도구로 독려(nudge)와 넘기기(hand)를 지시한다.
// 담당 결과가 모두 모였는데 피클이 2시간 안에 최종 보고를 하지 않으면 정리 담당의 결과 문서로 이음이 대신 마감한다(아래 ‘피클 대신 마감’).
// 이 버전을 올리기 전에 있던 업무(기준 번호 이하)와 콘텐츠 업무(v 없음)는 건드리지 않는다. 표가 아직 없는 협업실은 지금처럼 돈다.
// 기다리는 시간은 업무마다 정할 수 있고(manageTerm), 넘길지 물었는데 낮 2시간 동안 답이 없으면 권한 비서에게 넘긴다(아래 ‘답 없는 물음’).
const manageNudgeMax = 2;
const manageGap = 1800; // 독려 사이, 그리고 다시 시작한 뒤 쉬는 30분
const manageGuard = 3600; // 이 안에 움직였으면 일하는 중으로 본다
const manageKeep = 90 * 86400;
const manageCalls = "('nudge','hand','undo')";
async function manageSafe(work, none) {
  try {
    return await work();
  } catch (e) {
    if (/no such table/i.test(String(e?.message))) return none;
    throw e;
  }
}
// 기록 표가 아직 없으면(0053을 넣기 전에 새 코드가 먼저 돎) 빈 표로 보고 읽는다. 다시 부르고 넘기는 일만 쉬고, 콘텐츠의 부르기와 예약은 그대로 간다.
const manageNone = `(SELECT NULL AS id,NULL AS owner,NULL AS scope,NULL AS item_id,NULL AS kind,NULL AS role,NULL AS target,NULL AS actor,NULL AS body,NULL AS event_key,NULL AS at,NULL AS undone_at WHERE 0)`;
const manageOrNone = async (db, sql, ...args) => (await manageSafe(() => all(db, sql, ...args), null)) ?? manageSafe(() => all(db, sql.replaceAll('ieum_manage', manageNone), ...args), []);
// 휴대폰을 울려도 되는 때: 한국 시간 오전 9시~오후 9시
const manageDay = (now = stamp()) => {
  const hour = Math.floor(((now + 32400) % 86400) / 3600);
  return hour >= 9 && hour < 21;
};
// 오늘 아침 9시(한국 시간). 9시 전이면 어제 아침 9시
const manageMorning = (now) => Math.floor(now / 86400) * 86400;
const manageOn = (policy) => policy.enabled && policy.manage !== false;

// ── 기다리는 시간 ───────────────────────────────────────────────
// 순차 업무는 flow.delay_minutes에 있고, 병렬 업무는 기록 표에 한 줄로 둔다(kind term, 열쇠 term:job:번호). 적지 않았으면 120분이다.
// 업무를 넣은 뒤에 따로 적는다. 표가 아직 없거나 적지 못해도 업무는 그대로이고 120분으로 센다.
// 예) #41을 30분으로 맡김 → term:job:41 { minutes: 30 } → 30분에 다시 부르고 120분에 넘김
const manageTerm = (db, owner, id, minutes) => manageSafe(() => run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,actor,body,event_key,at) VALUES(?,'job',?,'term','owner',?,?,?) ON CONFLICT DO NOTHING`,
  owner, id, JSON.stringify({ minutes }), 'term:job:' + id, stamp()), null);
const manageMinutes = (j) => `coalesce(json_extract(${j}.flow,'$.delay_minutes'),(SELECT json_extract(t.body,'$.minutes') FROM ieum_manage t WHERE t.owner=${j}.owner AND t.event_key='term:job:'||${j}.id))`;

// ── 조회 조각 ─────────────────────────────────────────────────
// 이 단계를 맡은 때. 순차 업무는 flow.since. 앞 버전에 다녀와 단계 번호만 올랐으면(since_version이 다름) 그때부터 센다.
// since가 지금 차례와 다르면 마지막 제출·되돌림 기록으로, 그것도 없으면 updated_at으로 센다.
// 병렬 업무는 맡긴 때이고, 닫았다 다시 열었으면(worker/care.js) 다시 연 때, 넘겨받은 비서(role)면 넘겨받은 때,
// 앞 담당의 결과를 기다리던 비서(tasks의 after)면 그 결과가 온 때다.
const manageSince = (j, role) => `CASE WHEN ${j}.flow IS NULL THEN max(coalesce(${j}.auto_started,${j}.created_at),
    coalesce((SELECT max(w.at) FROM ieum_manage w WHERE w.owner=${j}.owner AND w.scope='job' AND w.item_id=${j}.id
      AND (w.kind='wait' OR (w.kind IN ('hand','undo') AND w.target=${role}))),0),
    coalesce((SELECT max(p.at) FROM ieum_progress p WHERE p.owner=${j}.owner AND p.scope='job' AND p.item_id=${j}.id AND p.stage='submitted'
      AND p.role IN (SELECT value FROM json_each(${j}.tasks,'$.'||${role}||'.after'))),0))
  WHEN json_extract(${j}.flow,'$.since_version')<>json_extract(${j}.flow,'$.version') THEN json_extract(${j}.flow,'$.updated_at')
  WHEN json_extract(${j}.flow,'$.since.role')=json_extract(${j}.flow,'$.active') THEN json_extract(${j}.flow,'$.since.at')
  ELSE coalesce((SELECT max(json_extract(h.value,'$.at')) FROM json_each(${j}.flow,'$.history') h
    WHERE json_extract(h.value,'$.action') IN ('submit','return')),json_extract(${j}.flow,'$.updated_at')) END`;
// 이음이 챙기는 업무: 기준 번호보다 크고, 콘텐츠면 새 방식(v=2)으로 만든 것
const manageMine = (j) => `EXISTS (SELECT 1 FROM ieum_manage b WHERE b.owner=${j}.owner AND b.scope='job' AND b.kind='start' AND b.item_id<${j}.id)
  AND NOT EXISTS (SELECT 1 FROM ieum_content c WHERE c.owner=${j}.owner AND c.job_id=${j}.id AND coalesce(json_extract(c.body,'$.v'),0)<>2)`;
const manageBlank = (j, role) => `CASE ${role} ${workers.map((r) => `WHEN '${r}' THEN ${j}.${r} IS NULL`).join(' ')} ELSE 0 END`;
// 그 비서의 결과를 기다리는 중인가. role은 비서 이름이 든 칸이나 물음표. 예) manageWaits('j', 'w.value')
// 병렬 업무에서 앞 담당의 결과를 기다리는 비서(tasks의 after)는 늦은 것이 아니므로 부르지도 넘기지도 않는다.
const manageWaits = (j, role) => `${j}.automatic=1 AND ${j}.test_until IS NULL AND ${j}.closed_at IS NULL AND ${j}.final IS NULL
  AND NOT EXISTS (SELECT 1 FROM ieum_job f WHERE f.owner=${j}.owner AND f.parent_id=${j}.id)
  AND ${manageBlank(j, role)}
  AND CASE WHEN ${j}.flow IS NULL THEN EXISTS (SELECT 1 FROM json_each(${j}.roles) r WHERE r.value=${role})
      AND NOT EXISTS (SELECT 1 FROM json_each(${j}.tasks,'$.'||${role}||'.after') a JOIN json_each(${j}.roles) r ON r.value=a.value WHERE ${manageBlank(j, 'a.value')})
    ELSE json_extract(${j}.flow,'$.active')=${role} AND NOT coalesce(json_extract(${j}.flow,'$.blocked'),0) END`;
// 기다리는 비서마다 한 줄: { owner, id, title, role, since, delay } — 순차 업무는 지금 차례, 병렬 업무는 아직 내지 않은 비서
// 콘텐츠(staged)는 게시 시각에서 거꾸로 나눈 시간으로 센다(worker/content-stages.js contentSpan). left는 이 단계를 포함해 남은 비서 단계 수
// delay 이 단계의 시간 · call 처음 다시 부르는 때 · hand 넘기는 때(모두 맡은 뒤 몇 초) · most 다시 부르는 횟수
// 세 단계의 콘텐츠(brisk): 15분 안에 열지 않으면 요즘 오는 다른 비서에게 넘긴다. 열고 일하는 비서는 45분까지 기다린다. 이을 비서가 없으면 여느 콘텐츠처럼 기다린다.
const manageBrisk = { wait: 900, busy: 2700, most: 7200 };
const manageSpare = (role, view) => workers.some((r) => r !== role && !view.off.includes(r) && !view.silent.includes(r) && manageDirect(r, view) && (view.seen[r] || 0) > stamp() - 86400 && manageServes(r, 'write', view));
const manageOpen = (only) => `SELECT t.*,CASE WHEN t.staged IS NULL THEN t.delay WHEN t.brisk THEN ${manageBrisk.wait / 2} WHEN t.delay>=10800 THEN t.delay-5400 ELSE t.delay/2 END AS call,
    CASE WHEN t.staged IS NULL THEN t.delay+5400 WHEN t.brisk THEN ${manageBrisk.wait} ELSE t.delay END AS hand,CASE WHEN t.staged IS NULL OR (t.delay>=10800 AND NOT t.brisk) THEN ${manageNudgeMax} ELSE 1 END AS most
  FROM (SELECT o.*,CASE WHEN o.staged IS NULL THEN 60*coalesce(o.minutes,120) ELSE ${contentSpanSql('o.since', 'o.deadline', 'o.left')} END AS delay FROM (
    SELECT j.owner,j.id,j.title,w.value AS role,${manageSince('j', 'w.value')} AS since,${manageMinutes('j')} AS minutes,
      json_extract(j.flow,'$.team.write') AS staged,coalesce(json_extract(j.flow,'$.std.ed'),0)=3 AS brisk,json_extract(j.flow,'$.deadline') AS deadline,
      json_array_length(j.flow,'$.sequence')-1-coalesce((SELECT s.key FROM json_each(j.flow,'$.sequence') s WHERE s.value=w.value),0)+coalesce(json_extract(j.flow,'$.tail'),0) AS left
    FROM ieum_job j, json_each(CASE WHEN j.flow IS NULL THEN j.roles ELSE json_array(json_extract(j.flow,'$.active')) END) w
    WHERE ${only} AND ${manageWaits('j', 'w.value')} AND ${manageMine('j')}) o) t`;
const manageNudges = (x, what) => `(SELECT ${what} FROM ieum_manage n WHERE n.owner=${x}.owner AND n.scope='job' AND n.item_id=${x}.id
  AND n.kind='nudge' AND n.role=${x}.role AND n.at>=${x}.since)`;
// 살펴볼 때가 된 것만. 두 번 부른 것은 넘길 때까지, 이음이 나에게 물은 것은 끝까지 뺀다. 피클이 일찍 물은 것은 독려가 이어지게 남긴다(manageAsk).
// 꺼진 비서의 차례와 오늘 무료 사용량을 다 쓴 서버 닷츠는 기다리지 않는다. 닷츠는 서버가 돌릴 수 있어 90분부터 본다.
const manageLead = (x, now) => `CASE WHEN EXISTS (SELECT 1 FROM ieum_role_switch s WHERE s.owner=${x}.owner AND s.role=${x}.role AND s.enabled=0) THEN 0
  WHEN ${x}.role<>'dots' THEN ${x}.call
  WHEN EXISTS (SELECT 1 FROM ieum_dots_cloud c WHERE c.owner=${x}.owner AND c.enabled=1 AND c.last_ok=0 AND instr(c.last_result,'${dotsCloudQuotaMark}')>0 AND (c.last_run/86400+1)*86400>${now}) THEN 0
  ELSE min(${x}.call,${manageCloudWait}) END`;
const manageOverdue = (x, now) => `${x}.since+${manageLead(x, now)}<=${now} AND (${manageNudges(x, 'count(*)')}<${x}.most OR ${x}.since+${x}.hand<=${now})
  AND NOT EXISTS (SELECT 1 FROM ieum_manage k WHERE k.owner=${x}.owner AND k.scope='job' AND k.item_id=${x}.id AND k.kind='ask' AND k.actor='system' AND k.role=${x}.role AND k.at>=${x}.since)`;
// 마지막 움직임을 재는 칸들. 늦은 줄에서만 읽는다.
const manageTraces = (x) => `${manageNudges(x, 'count(*)')} AS nudges,${manageNudges(x, 'max(n.at)')} AS nudged_at,
  ${manageNudges(x, `min(CASE WHEN n.at>=${manageMorning(stamp())} THEN n.at END)`)} AS rang,
  (SELECT max(p.at) FROM ieum_progress p WHERE p.owner=${x}.owner AND p.scope='job' AND p.item_id=${x}.id AND p.role=${x}.role AND p.stage IN ('accepted','working')) AS opened,
  (SELECT max(a.seen) FROM ieum_attention a WHERE a.owner=${x}.owner AND a.scope='job' AND a.item_id=${x}.id AND a.role=${x}.role) AS seen,
  (SELECT max(f.created_at) FROM ieum_file f WHERE f.owner=${x}.owner AND f.job_id=${x}.id AND f.author=${x}.role) AS filed,
  (SELECT max(d.updated_at) FROM ieum_deliverable d WHERE d.owner=${x}.owner AND d.job_id=${x}.id AND d.role=${x}.role) AS made,
  (SELECT max(d.eta) FROM ieum_deliverable d WHERE d.owner=${x}.owner AND d.job_id=${x}.id AND d.role=${x}.role AND d.status='accepted') AS eta`;
// 다시 부르거나 넘긴 요청: '업무:비서' → { n 부른 횟수, at 마지막으로 부른 때, kind 그때 한 일(nudge·hand·undo) }. 요청 번호와 시각을 새로 매길 때 쓴다(worker/live.js).
// 순차 업무는 단계 번호가 바뀌므로 이 단계의 것만, 병렬 업무는 단계 번호가 없으므로 모두 센다. 되돌아온 비서도 앞에서 부른 번호와 겹치지 않는다.
const manageCalled = (db, owner) => manageSafe(async () => new Map((await all(db, `SELECT m.item_id AS id,coalesce(m.target,m.role) AS role,count(*) AS n,m.kind,max(m.at) AS at
  FROM ieum_manage m JOIN ieum_job j ON j.owner=m.owner AND j.id=m.item_id
  WHERE m.owner=? AND m.scope='job' AND m.kind IN ${manageCalls} AND ${threadActiveJob} AND (j.flow IS NULL OR m.at>=${manageSince('j', "''")}) GROUP BY 1,2`, owner))
  .map((r) => [r.id + ':' + r.role, r])), new Map());

// ── 기준 번호와 점검 한 번에 읽는 값 ────────────────────────────
// 처음 부를 때의 가장 큰 업무·배정 번호를 적어 둔다. 이 번호까지는 옛 방식 그대로 둔다.
async function manageStart(db, owner) {
  const now = stamp();
  const line = (scope, table) => q(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,actor,event_key,at)
    SELECT ?,?,coalesce(max(id),0),'start','system',?,? FROM ${table} WHERE owner=? ON CONFLICT DO NOTHING`, owner, scope, 'start:' + scope, now, owner);
  await db.batch([line('job', 'ieum_job'), line('plan', 'ieum_plan_request')]);
  const rows = await all(db, "SELECT scope,item_id FROM ieum_manage WHERE owner=? AND kind='start'", owner);
  return Object.fromEntries(rows.map((r) => [r.scope, r.item_id]));
}
const manageOwns = (db, owner, job) => manageSafe(async () =>
  !!(await first(db, `SELECT 1 AS y FROM ieum_job j WHERE j.owner=? AND j.id=? AND ${manageMine('j')}`, owner, job)), false);
// 서버가 돌리는 닷츠(worker/dots-cloud.js)는 5분마다 스스로 본다. 다시 부르면 무료 한도만 더 쓰므로 독려하지 않는다.
const manageCloud = (row, lane) => !!row?.enabled && !runnerRests(lane, 'server');
// 부를 길(reach)과 마지막으로 다녀간 때(seen), 꺼진 비서(off), 쉰 구간(waits)을 한 번에 읽는다.
// env가 없으면(비서 끄기·되돌리기) 서버가 부르는 길은 등록돼 있는지만 본다.
async function manageView(db, env, owner, policy = null) {
  policy ??= (await autoSettings(db, owner)).policy;
  const now = stamp();
  const [off, waits, polls, natives, monitors, subs, devices, lanes, cloud, wake, hook, signs, slow] = await Promise.all([
    roleOffList(db, owner),
    manageSafe(async () => (await all(db, "SELECT body FROM ieum_manage WHERE owner=? AND scope='room' AND kind='wait' ORDER BY at", owner)).map((r) => JSON.parse(r.body)), []),
    all(db, `SELECT role,max(last_poll) AS at FROM ${restKeys} WHERE owner=? GROUP BY role`, owner),
    all(db, 'SELECT role,last_poll AS at FROM ieum_rest_native WHERE owner=?', owner),
    all(db, 'SELECT role,last_check AS at,configured_at AS set_at,interval_minutes AS every,external_confirmed AS confirmed FROM ieum_monitor WHERE owner=?', owner),
    all(db, 'SELECT roles FROM ieum_push_sub WHERE owner=? AND fails<5', owner),
    pcDevices(db, owner),
    runnerRows(db, owner),
    dotsCloudRow(db, owner),
    !env || claudeWakeKey(env) ? claudeWakeRow(db, owner) : null,
    !env || dotsEventsReady(env) ? first(db, `SELECT 1 AS y FROM ieum_dots_subscription s WHERE s.owner=? AND ${dotsEventActive}
      AND (s.scope IS NULL OR s.scope='job') AND s.target IS NULL LIMIT 1`, owner, now) : null,
    // 비서가 이음에서 움직인 마지막 때: 요청을 봄 · 접수·작업·제출
    all(db, `SELECT role,max(at) AS at FROM (SELECT role,seen AS at FROM ieum_attention WHERE owner=?1 AND seen IS NOT NULL
      UNION ALL SELECT role,at FROM ieum_progress WHERE owner=?1 AND stage IN ('accepted','working','submitted')) GROUP BY role`, owner),
    // 하루 안에 한 업무에서 두 번 부른 비서와, 늦어서 일을 넘긴 비서
    manageSafe(() => all(db, `SELECT role,max(at) AS at FROM (SELECT role,max(at) AS at FROM ieum_manage WHERE owner=?1 AND scope='job' AND kind='nudge' AND at>?2 GROUP BY item_id,role HAVING count(*)>1
      UNION ALL SELECT role,at FROM ieum_manage WHERE owner=?1 AND scope='job' AND kind='hand' AND at>?2 AND json_extract(body,'$.cause') IN ('late','quiet')) GROUP BY role`, owner, now - 86400), []),
  ]);
  const lane = (role) => lanes.find((r) => r.role === role), last = (rows, role) => rows.find((r) => r.role === role)?.at || 0;
  const reach = {}, seen = {}, life = {};
  for (const role of workers) {
    const poll = Math.max(last(polls, role), last(natives, role)), plan = monitors.find((r) => r.role === role);
    seen[role] = Math.max(poll, plan?.at || 0, (role === 'dots' && cloud?.enabled && cloud.last_check) || 0) || null;
    life[role] = Math.max(seen[role] || 0, last(signs, role));
    // 스스로 오는 앱: 정한 간격 안에 다녀갔다. 예) 5분마다 조회하는 뮤즈가 10분 안에 옴
    const comes = poll > now - (autorunPace(role, lane(role)).late || 7200) ||
      (plan?.confirmed && plan.every > 0 && Math.max(plan.at || 0, plan.set_at || 0) > now - 60 * (plan.every + Math.min(120, 6 * plan.every)));
    reach[role] = role === 'dots' && (hook || manageCloud(cloud, lane(role))) || role === 'duet' && wake && !runnerRests(lane(role), 'server') ? 'server'
      : lane(role)?.runner ? (lane(role).runner === 'pc' && lane(role).pc_live ? 'pc' : comes ? 'app' : null)
      : pcHeld(devices, role) ? 'pc' : comes ? 'app' : null;
    if (!reach[role] && subs.some((s) => JSON.parse(s.roles || '[]').includes(role))) reach[role] = 'phone';
  }
  // silent: 불러도 답이 없었고 그 뒤로 다녀가지도 않은 비서. 새 일을 맡길 때 맨 뒤로 미룬다.
  const silent = slow.filter((r) => r.at > (life[r.role] ?? 0)).map((r) => r.role);
  // cloud_rests: 오늘 무료 사용량을 다 쓴 서버 닷츠가 다시 도는 때(다음 오전 9시)
  return { on: manageOn(policy), off, reach, seen, life, silent, policy, waits, cloud: manageCloud(cloud, lane('dots')), cloud_rests: (cloud?.last_ok === 0 && dotsCloudView(cloud, {}).paused_until) || 0 };
}
// 이음이 그 비서를 부를 길. phone은 내 휴대폰에 '새 요청'이 와서 내가 앱을 여는 것이고, null은 그것도 없는 것이다.
const manageReach = (role, view) => ({ way: view.reach[role] ?? null, ok: !!view.reach[role] });

// ── 시간 계산(저장하지 않음) ─────────────────────────────────────
// from부터 일한 시간으로 seconds가 지나는 때. 협업실을 쉰 구간은 뺀다. 예) 13:00 + 2시간, 14:00~20:00 쉼 → 21:00
function manageAfter(from, seconds, waits) {
  let at = from + seconds;
  for (const w of waits) if (w.to > from && w.from < at) at += w.to - Math.max(w.from, from);
  return at;
}
// 다시 시작한 지 30분이 안 됐으면 아무도 부르지 않는다.
const manageRests = (view, now) => view.waits.some((w) => w.to <= now && w.to + manageGap > now);
// 그 비서의 마지막 움직임: 맡은 때 · 업무를 연 때 · 파일 · 결과물. 되돌림은 맡은 때에 들어 있다.
const manageMoved = (job) => Math.max(job.since, job.opened || 0, job.seen || 0, job.filed || 0, job.made || 0);
// 이음이 바로 부를 수 있는 비서인가. 아니면 내가 앱을 열어야 한다.
const manageDirect = (role, view) => ['server', 'pc', 'app'].includes(manageReach(role, view).way);
// 늦은 시간에서 빼는 구간. 휴대폰으로 부르는 비서는 밤(21~9시)에 울리지 않으므로 밤도 뺀다. 겹친 구간은 하나로 합친다.
// 예) 22:01에 맡음 → 아침 9시부터 세어 11:00에 다시 부름
// quiet를 주면 부를 길과 상관없이 밤을 뺀다(피클의 최종 보고. 피클 앱은 휴대폰에서 열 때 온다).
function manageGaps(job, now, view, quiet = manageReach(job.role, view).way === 'phone') {
  if (!quiet) return view.waits;
  const list = [...view.waits];
  for (let to = manageMorning(job.since); to - 43200 <= now; to += 86400) list.push({ from: to - 43200, to });
  const out = [];
  for (const w of list.sort((a, b) => a.from - b.from)) {
    const last = out.at(-1);
    if (last && w.from <= last.to) last.to = Math.max(last.to, w.to);
    else out.push({ ...w });
  }
  return out;
}
// 업무에 정한 기다리는 시간(기본 120분)에 첫 독려, 30분 뒤 한 번 더, 90분 뒤 넘김. 비서가 예상 시각을 적었으면 그 시각부터 센다(최대 24시간).
function manageClock(job, now, view) {
  // 콘텐츠는 밤에도 센다. 게시 시각이 정해져 있기 때문이다. 결과물의 예상 시각으로 미루지 않고, 한 단계는 정한 시간의 1.5배까지만 기다린다.
  if (job.staged) {
    const after = (from, seconds) => manageAfter(from, seconds, view.waits), T = job.delay;
    if (job.brisk && manageSpare(job.role, view)) return { nudges: [after(job.since, manageBrisk.wait / 2)], hand: after(job.since, manageBrisk.wait), cap: after(job.since, manageBrisk.most), after, gap: manageBrisk.wait / 4, guard: manageBrisk.wait / 4, busy: manageBrisk.busy };
    return { nudges: contentNudges(T).map((s) => after(job.since, s)), hand: after(job.since, T), cap: after(job.since, T * 1.5), after, gap: Math.min(manageGap, T / 4), guard: T / 4, busy: T / 2 };
  }
  const waits = manageGaps(job, now, view), after = (from, seconds) => manageAfter(from, seconds, waits);
  const until = job.eta ? Math.min(job.eta, after(job.since, 86400)) : 0;
  const due = Math.max(after(job.since, job.delay), until), hand = after(due, 5400);
  return { nudges: [due, after(due, manageGap)], hand, cap: Math.max(after(job.since, 21600), until, hand), after, gap: manageGap, guard: manageGuard, busy: manageBusy };
}
// 지금 부를 때인가
function manageDue(job, now, view) {
  if (job.nudges >= (job.most ?? manageNudgeMax) || (manageReach(job.role, view).way === 'phone' && !manageDay(now))) return false;
  const { nudges, after, gap, guard } = manageClock(job, now, view), moved = manageMoved(job);
  const at = Math.max(nudges[job.nudges], job.nudged_at ? after(job.nudged_at, gap) : 0);
  return now >= at && (moved <= job.since || now >= after(moved, guard));
}
// 넘길 때인가. 한 번도 안 부른 비서는 먼저 부르고 30분을 준다. 2시간 안에 움직였으면 기다리되, 한 단계에 6시간(예상 시각을 적었으면 그때)을 넘기지 않는다.
// 6시간이 지났어도 다시 부른 뒤 처음 열었으면 그때부터 한 시간은 기다린다. 본 때(seen)는 부를 때마다 한 번만 적히므로 계속 미뤄지지 않는다.
function manageRipe(job, now, view) {
  const { hand, cap, after, gap, busy } = manageClock(job, now, view), moved = manageMoved(job);
  if (job.staged) {
    // 밤이라 휴대폰을 울리지 못한 비서는, 이음이 바로 부를 수 있는 다른 비서가 있을 때만 넘긴다.
    const night = !manageDirect(job.role, view) && !manageDay(now), spare = workers.some((r) => r !== job.role && !view.off.includes(r) && manageDirect(r, view));
    if (night ? !spare : !job.nudges || now < after(job.nudged_at, gap)) return false;
    return now >= hand && (now >= cap || moved <= job.since || now >= after(moved, busy));
  }
  if (!job.nudges || now < Math.max(hand, after(job.nudged_at, manageGap))) return false;
  // 내가 앱을 열어야 하는 비서는 낮에만 넘기고, 그날 처음 울린 때(rang)부터 90분을 준다.
  if (!manageDirect(job.role, view) && (!manageDay(now) || !manageDay(now - manageGap) || now < (job.rang || 0) + 5400)) return false;
  if (now >= cap) return !(job.seen > job.nudged_at && now < after(job.seen, manageGuard));
  return moved <= job.since || now >= after(moved, manageBusy);
}

// ── 독려 ──────────────────────────────────────────────────────
// jobs는 위에서 읽은 줄들이고, 한 번에 저장해 휴대폰이 한 번만 울리게 한다. 적은 줄만 돌려준다. 두 점검이 겹쳐도 같은 줄을 보고 같은 열쇠로 적으므로 한 번만 남는다. 그사이 제출했거나 차례가 바뀌었으면 적지 않는다.
// 옛 요청 줄은 지운다. 그냥 두면 완료한 일로 세어진다.
const manageLines = `(SELECT json_extract(value,'$.id') AS id,json_extract(value,'$.role') AS role,json_extract(value,'$.since') AS since,json_extract(value,'$.key') AS key,value FROM json_each(?1))`;
async function manageNudge(db, { owner, jobs, actor = 'system', reason = null }) {
  if (!jobs.length) return [];
  const now = stamp(), lines = jobs.map(({ id, role, since, nudges }) => ({ id, role, since, key: ['nudge', 'job', id, role, since, nudges + 1].join(':') }));
  const [saved] = await db.batch([
    q(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,actor,reason,event_key,at)
      SELECT j.owner,'job',j.id,'nudge',x.role,?2,?3,x.key,?4 FROM ${manageLines} x JOIN ieum_job j ON j.owner=?5 AND j.id=x.id
      WHERE ${manageWaits('j', 'x.role')} AND ${manageSince('j', 'x.role')}=x.since ON CONFLICT DO NOTHING RETURNING item_id AS id,role`, JSON.stringify(lines), actor, reason, now, owner),
    q(db, `DELETE FROM ieum_attention WHERE owner=? AND scope='job' AND kind='job' AND ref IS NULL AND done IS NULL AND EXISTS (SELECT 1 FROM ieum_manage m
      WHERE m.owner=ieum_attention.owner AND m.event_key IN (SELECT value FROM json_each(?)) AND m.item_id=ieum_attention.item_id AND m.role=ieum_attention.role AND ieum_attention.at<m.at)`,
    owner, JSON.stringify(lines.map((x) => x.key))),
    q(db, "DELETE FROM ieum_manage WHERE owner=? AND at<? AND kind NOT IN ('start','main')", owner, now - manageKeep),
  ]);
  return jobs.filter((j) => saved.results.some((r) => r.id === j.id && r.role === j.role));
}
// 부를 길이 없는 비서: 단계마다 한 번, 낮에 나에게 알린다. 예) '뮤즈 앱을 열어 주세요 · #41 토요일 글'
async function manageAskOpen(db, owner, jobs) {
  if (!jobs.length || !(await first(db, 'SELECT 1 AS y FROM ieum_push_sub WHERE owner=? AND fails<5', owner))) return;
  await pushOnce(db, owner, jobs, (j) => ['manage', 'open', j.id, j.role, j.since].join(':'), async (news) => {
    const who = workers.filter((r) => news.some((j) => j.role === r)).map((r) => roleNames[r]).join('·');
    const list = news.map((j) => '#' + j.id + ' ' + [...j.title].slice(0, 24).join('')).join(', ');
    return (await ownerPush(db, owner, '이음 · ' + who + ' 앱을 열어 주세요', list + ' 업무가 기다립니다. 앱에서 “이음 업무 확인해줘”라고 보내세요.')) ? [] : news;
  });
}
// ── 넘기기 ────────────────────────────────────────────────────
// 담당을 바꾸는 길은 manageHand 하나, 새 담당을 고르는 길은 managePick 하나다. 늦었을 때, 비서를 껐을 때, 내가 단추를 누를 때 모두 이 둘을 쓴다.
// 예) 닷츠 → 뮤즈에서 닷츠가 늦음: 듀엣이 비어 있으면 듀엣 → 뮤즈(swap), 없으면 뮤즈가 두 일을 함께 맡음(merge)
const manageHands = 2; // 한 단계에서 저절로 넘기는 횟수. 그다음은 나에게 묻는다
const manageBusy = 7200; // 이 안에 움직였으면 넘기지 않는다
const manageCloudWait = 5400; // 서버가 돌리는 닷츠는 90분
const manageJobs = 4; // 한 번 점검할 때 넘기는 업무 수. 무료 DB의 조회 한도를 지킨다. 부르고 묻는 것은 한 번에 저장하므로 세지 않는다
const manageOrders = {
  plan: ['gemini', 'duet', 'grok', 'dots', 'muse'],
  write: ['muse', 'duet', 'gemini', 'grok', 'dots'],
  check: ['dots', 'duet', 'gemini', 'grok', 'muse'],
};
// 맡은 단계. 콘텐츠는 담당표(flow.team)로, 담당표가 없는 일반 업무는 그 비서가 늘 하는 일로 본다. 예) 뮤즈 → 글, 닷츠 → 검수
const manageStage = (flow, role) => (contentStaged(flow) ? contentStageOf(flow, role) : ['write', 'check', 'plan'].find((s) => flow?.team?.[s] === role)) || { muse: 'write', dots: 'check' }[role] || 'plan';
// 부를 수 있는 비서인가. 휴대폰으로 부르는 비서는 연결까지 돼 있어야 한다(알림은 연결하지 않은 비서로도 켤 수 있다).
const manageReady = (role, view) => manageReach(role, view).ok && (view.reach[role] !== 'phone' || view.linked.includes(role));
// 서버가 돌리는 닷츠는 지시가 사실 검증으로 고정돼 있어(worker/dots-cloud.js) 검수 자리만 맡고, 오늘 무료 사용량을 다 썼으면 쉰다.
const manageServes = (role, stage, view, now = stamp()) => role !== 'dots' || !view.cloud || (stage === 'check' && !(view.cloud_rests > now));
// 새 담당 고르기. 저장하지 않는다. { to, mode, why } 또는 { ask: 까닭, to: 권하는 비서 }
// kinds 함께 넘어갈 결과물 종류(만들 수 있는 비서가 먼저) · late 같은 업무에서 지금 늦은 비서(일을 더 주지 않음)
// 불러도 답이 없던 비서(view.silent)는 고르지 않는다. 그 비서만 남았으면 물음에 이름을 적고, slow에 넘기는 방법을 담는다.
// swap 업무 밖 비서로 바꿈 · merge 아직 안 낸 다음 담당에게 합침 · again 기획한 비서가 글이나 검수까지 이어 맡음(콘텐츠) · skip 검수를 건너뜀(콘텐츠)
function managePick(view, { job, from, stage, order, tried = [], kinds = [], late = [] }) {
  const roles = JSON.parse(job.roles), flow = job.flow ? JSON.parse(job.flow) : null, team = flow?.team;
  stage ??= manageStage(flow, from);
  const day = (r) => Number((view.seen[r] || 0) > stamp() - 86400);
  // 소식을 다루는 글의 검수는 원문을 열어야 한다. 웹을 열지 못하는 서버 닷츠는 맨 뒤에 둔다(담당을 처음 짤 때와 같다, contentCheckers).
  const shut = (r) => Number(!!flow?.std?.news && stage === 'check' && r === 'dots' && !!view.cloud);
  // 만들기 좋은 순서: 역량표 순위에 든 비서 → 만들 수 있는 비서 → 대체 결과만 낼 수 있는 비서
  const hard = (r) => Math.max(0, ...kinds.map((k) => (!capabilityCan(r, k) ? 2 : Number(!CAPABILITIES.kinds[k].rank.includes(r)))));
  const fit = (order ?? (flow?.std?.ed === 3 && stage === 'write' ? contentMakeOrder : manageOrders[stage])).filter((r) => r !== from && !view.off.includes(r) && !tried.includes(r) && !late.includes(r) && manageServes(r, stage, view))
    .sort((a, b) => shut(a) - shut(b) || hard(a) - hard(b) || day(b) - day(a));
  // 순차 업무는 바로 다음 담당에게만 합친다. 콘텐츠의 글은 검수할 비서에게 합치지 않는다(글쓴이가 자기 글을 검수하게 된다).
  const next = flow ? flow.sequence[flow.sequence.indexOf(from) + 1] : null;
  const seat = (list) => {
    const spare = list.filter((r) => !roles.includes(r)), later = team && stage !== 'plan' ? [] : list.filter((r) => roles.includes(r) && !job[r] && (!flow || r === next));
    const swap = spare.find((r) => manageReady(r, view)), merge = later.find((r) => manageReady(r, view));
    return { linked: [...spare, ...later].find((r) => view.linked.includes(r)) ?? null,
      ...(swap ? { pick: { to: swap, mode: 'swap', why: roleNames[swap] + '에게 맡김' } } : merge ? { pick: { to: merge, mode: 'merge', why: roleNames[merge] + '에게 함께 맡김' } } : {}) };
  };
  const good = seat(fit.filter((r) => !view.silent.includes(r)));
  // 검수할 다른 비서가 없으면 기획만 한 비서가 검수한다. 글을 쓴 비서는 하지 않는다. 예) 듀엣(기획)·뮤즈(글)·닷츠(검수)에서 닷츠가 오지 않음 → 듀엣이 검수
  const plan = team && stage === 'check' && team.check === from && team.plan !== team.write && job[team.plan] ? team.plan : null;
  if (plan && (!good.pick || shut(good.pick.to)) && (!order || order.includes(plan)) && ![from, ...tried, ...late, ...view.off, ...view.silent].includes(plan) && manageServes(plan, stage, view) && (view.linked.includes(plan) || manageReady(plan, view)))
    return { to: plan, mode: 'again', why: '기획한 비서가 검수함' };
  if (good.pick) return good.pick;
  if (team && stage === 'write' && job[team.plan] && !view.off.includes(team.plan) && manageServes(team.plan, stage, view) && manageReady(team.plan, view))
    return { to: team.plan, mode: 'again', why: '기획한 비서가 이어 씀' };
  if (team && stage === 'check') return { to: null, mode: 'skip', why: '검수할 비서가 없어 건너뜀' };
  const { pick: slow } = seat(fit.filter((r) => view.silent.includes(r)));
  return { ask: slow ? '최근에 답이 없던 비서만 남음' : '맡을 비서가 없음', to: good.linked ?? slow?.to ?? null, ...(slow ? { slow } : {}) };
}
// 내가 직접 고른 담당인가: 담당을 고정한 배정 요청 · 내가 등록한 순차 업무(자동 추천 제외) · 내가 등록한 병렬 업무. 콘텐츠는 늘 이음이 고른 것으로 본다.
// 결과물 담당을 내가 정한 것도 같다(from이 그 결과물을 아직 안 냈을 때).
function managePinned(job, from, { content, locked, wanted, items }) {
  if (content) return false;
  const flow = job.flow ? JSON.parse(job.flow) : null, made = flow?.history?.find((h) => h.action === 'created');
  const mine = String(job.created_via || '').startsWith(roleNames.owner);
  return !!locked || items.some((d) => wanted?.[d.position]?.role === from || (mine && d.fixed)) || (made ? made.role === 'owner' && !flow.auto_assign : mine);
}
// 고르는 데 쓰는 기록을 업무마다 모아 한 번에 읽는다. 업무가 많아도 조회 수가 같다. 업무 번호 → { job 업무 행, past 넘긴·되돌린·부른 기록, open 안 낸 결과물, … }
async function manageFacts(db, owner, ids) {
  const list = JSON.stringify([...new Set(ids)]);
  const [jobs, past, open] = await Promise.all([
    all(db, `SELECT j.*,EXISTS (SELECT 1 FROM ieum_content c WHERE c.owner=j.owner AND c.job_id=j.id) AS is_content,
      (SELECT json_object('locked',p.roles_locked,'wanted',json(p.deliverables)) FROM ieum_plan_request p WHERE p.owner=j.owner AND p.job_id=j.id LIMIT 1) AS asked
      FROM ieum_job j WHERE j.owner=? AND j.id IN (SELECT value FROM json_each(?))`, owner, list),
    all(db, "SELECT id,item_id,kind,role,target,actor,body,undone_at,at FROM ieum_manage WHERE owner=? AND scope='job' AND item_id IN (SELECT value FROM json_each(?)) AND kind IN ('hand','undo','nudge') ORDER BY id", owner, list),
    all(db, `SELECT job_id,position,role FROM ieum_deliverable WHERE owner=? AND job_id IN (SELECT value FROM json_each(?)) AND status IN ${reportOpen}`, owner, list),
  ]);
  return new Map(jobs.map(({ is_content, asked, ...job }) => {
    const spec = job.deliverables ? JSON.parse(job.deliverables) : [];
    return [job.id, { job, content: !!is_content, ...JSON.parse(asked || '{}'), past: past.filter((r) => r.item_id === job.id),
      open: open.filter((d) => d.job_id === job.id).map((d) => ({ ...spec[d.position], ...d })).filter((d) => !d.report && !d.photo) }];
  }));
}
// 그 비서가 이 단계를 맡게 된 넘김이나 되돌림. 처음부터 담당이면 없다.
const manageCame = (past, role) => past.filter((r) => r.kind !== 'nudge' && r.target === role && r.undone_at === null).at(-1);
// 저절로 넘기면 안 될 때는 ask에 까닭을 담는다.
// n 이 단계에서 몇 번째 넘김인가 · cause 묻는 까닭: mine 내가 고른 담당 · twice 두 번 넘김 · slow 최근에 답이 없던 비서만 남음 · reach 이음이 부를 수 있는 비서가 없음 · none 맡을 비서가 없음
function manageChoose(view, facts, role) {
  const { job, past, open } = facts, items = open.filter((d) => d.role === role), away = view.off.includes(role);
  // 한 번 빠진 비서는 이 업무에서 다시 고르지 않는다. 되돌리기로 빠진 비서도 같다.
  const tried = past.filter((r) => r.kind === 'undo' || (r.kind === 'hand' && r.undone_at === null)).map((r) => r.role);
  const late = JSON.parse(job.roles).filter((r) => job[r] === null && past.some((p) => p.kind === 'nudge' && p.role === r && p.at > (view.life[r] ?? 0)));
  const came = manageCame(past, role), hand = came?.kind === 'hand' ? JSON.parse(came.body) : null, n = hand?.n ?? 0;
  const found = managePick(view, { job, from: role, tried, late, kinds: items.map((d) => d.kind) });
  // 꺼진 비서는 기다려도 오지 않는다. 답이 없던 비서라도 있으면 맡긴다.
  let pick = away && found.slow ? found.slow : found;
  // 콘텐츠 글을 쓸 비서가 없으면 검수할 비서가 대신 쓰고, 검수 자리는 비운다(피클이나 내가 확인).
  const flow = job.flow ? JSON.parse(job.flow) : null, check = contentStaged(flow) && manageStage(flow, role) === 'write' ? flow.team.check : null;
  if (pick.ask && check && job[check] === null && !tried.includes(check) && !view.off.includes(check) && !view.silent.includes(check) && manageServes(check, 'write', view) && manageReady(check, view))
    pick = { to: check, mode: 'merge', why: '검수할 비서가 대신 씀' };
  // 내가 되돌린 비서와 내가 골라 넘긴 비서도 내가 고른 담당이다. 검수를 건너뛰는 것은 새 담당이 없으므로 횟수를 따지지 않는다.
  const stop = away || pick.mode === 'skip' ? null
    : (came?.actor === 'owner' && (!hand || hand.chosen)) || managePinned(job, role, { ...facts, items }) ? 'mine' : n >= manageHands ? 'twice' : null;
  const cause = pick.ask && !pick.to ? 'none' : stop ?? (pick.ask ? (pick.to === pick.slow?.to ? 'slow' : 'reach') : null);
  return { ...pick, n: n + 1, mine: stop === 'mine', ...(cause ? { ask: pick.ask ?? '나에게 물음', cause } : {}) };
}
// 담당별 지시를 새 담당에게 옮기고, 다른 담당이 기다리던 이름(after)도 바꾼다. 떠난 이름이 남으면 '닷츠 대기'로 멈춘다(worker/coordination.js).
// 합칠 때 이미 ①②로 묶인 지시는 풀어서 번호를 잇는다. 예) ① 글 ② 확인 + 조사 → ① 글 ② 확인 ③ 조사
const manageParts = (text) => (/^① /.test(text) ? text.split(/\n(?=[①-⑳] )/).map((x) => x.slice(2)) : [text]);
// covers: 앞 담당 대신 맡은 비서 { 비서: 'given' 받은 지시가 있음 | 'default' 그 비서의 기본 지시 }. 담당 이름이 아닌 칸이라 앞 버전은 그냥 지나친다.
function manageTasks(job, from, to, mode, items) {
  const { covers, ...tasks } = job.tasks ? JSON.parse(job.tasks) : {}, swap = ['swap', 'again'].includes(mode);
  const own = (k) => (k === from ? items : deliverableItems(job).filter((d) => d.role === k && !d.report));
  const staged = !!job.flow && contentStaged(JSON.parse(job.flow)); // 콘텐츠의 할 일은 업무를 열 때 만드므로 기본 지시를 옮기지 않는다
  const text = (k) => (tasks[k] && meceTaskText(tasks[k])) || (staged ? '' : own(k).length ? deliverableTask(own(k)) : taskByRole[k]);
  const waits = (list, self) => [...new Set(list.flatMap((r) => (r !== from ? [r] : swap ? [to] : [])))].filter((r) => r !== self);
  const given = !!tasks[from] || (mode === 'merge' && !!tasks[to]);
  if (swap) delete tasks[to]; // 앞서 이 업무에서 빠질 때 남은 옛 지시
  if (swap && tasks[from]) tasks[to] = tasks[from];
  // 결과물이 있는 담당은 지시가 없어도 결과물로 기본 지시를 만든다. 결과물이 함께 넘어가므로 따로 적지 않는다.
  else if (swap && !items.length && !staged) tasks[to] = taskByRole[from];
  else if (mode === 'merge' && (!staged || given)) {
    const after = waits([to, from].flatMap((k) => tasks[k]?.after ?? []), to), both = [to, from].flatMap((k) => (text(k) ? manageParts(text(k)) : [])).map((x, i) => String.fromCharCode(0x2460 + i) + ' ' + x).join('\n');
    tasks[to] = after.length ? { question: both, after } : both;
  }
  delete tasks[from];
  for (const [k, t] of Object.entries(tasks)) if (t?.after) {
    const { after, ...rest } = t, left = waits(after, k);
    tasks[k] = left.length ? { ...rest, after: left } : rest;
  }
  if (tasks[to]?.after && meceCycle(tasks)) delete tasks[to].after;
  const stand = Object.fromEntries(Object.entries({ ...covers, ...(to ? { [to]: given ? 'given' : 'default' } : {}) }).filter(([k]) => k !== from));
  return Object.keys(tasks).length || Object.keys(stand).length ? JSON.stringify({ ...tasks, ...(Object.keys(stand).length ? { covers: stand } : {}) }) : null;
}
// 읽은 값 그대로이고, 닫지 않았고, 최종 보고가 없을 때만. empty는 비어 있어야 하는 결과 칸이다. 저장하는 문장마다 붙인다.
const manageStill = (job, empty) => [`EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=? AND j.id=? AND j.closed_at IS NULL AND j.final IS NULL AND j.test_until IS NULL
    AND j.roles=? AND j.flow IS ? AND j.tasks IS ? AND j.deliverables IS ?${empty.map((r) => ` AND j.${r} IS NULL`).join('')})`,
  [job.owner, job.id, job.roles, job.flow, job.tasks, job.deliverables]];
const manageNoted = ['EXISTS (SELECT 1 FROM ieum_manage WHERE owner=? AND event_key=?)', (owner, key) => [owner, key]];
// 함께 따라가는 것들: 안 낸 결과물 · 파일 권한 · 옛 요청 줄. 기록이 남았을 때만 바뀐다.
// 옛 요청 줄은 지운다. 그냥 두면 완료한 일로 세어진다.
function manageCarry(db, job, key, from, to, places, now) {
  const [noted, args] = [manageNoted[0], manageNoted[1](job.owner, key)];
  return [
    ...(to && places.length ? [q(db, `UPDATE ieum_deliverable SET role=?,status=CASE status WHEN 'accepted' THEN 'requested' ELSE status END,eta=NULL,updated_at=?
      WHERE owner=? AND job_id=? AND role=? AND status IN ${reportOpen} AND position IN (SELECT value FROM json_each(?)) AND ${noted}`,
    to, now, job.owner, job.id, from, JSON.stringify(places), ...args)] : []),
    q(db, `DELETE FROM ieum_attention WHERE owner=? AND scope='job' AND item_id=? AND role=? AND kind='job' AND ref IS NULL AND done IS NULL AND ${noted}`, job.owner, job.id, from, ...args),
  ];
}
// 그 비서가 맡은 결과물 가운데 아직 안 낸 것. 결과보고 문서는 넘기지 않는다(기한이 지나면 이음이 최종 보고로 만든다, worker/deliverables.js).
async function manageItems(db, job, role) {
  if (!job.deliverables) return [];
  const spec = JSON.parse(job.deliverables);
  return (await all(db, `SELECT * FROM ieum_deliverable WHERE owner=? AND job_id=? AND role=? AND status IN ${reportOpen}`, job.owner, job.id, role))
    .map((d) => ({ ...spec[d.position], ...d })).filter((d) => !d.report && !d.photo); // 콘텐츠 사진은 따로 넘긴다(contentPass)
}
const manageItemsStill = (job, role, items) => [`(SELECT count(*) FROM ieum_deliverable d WHERE d.owner=? AND d.job_id=? AND d.role=? AND d.status IN ${reportOpen}
    AND d.position IN (SELECT value FROM json_each(?)))=?`, [job.owner, job.id, role, JSON.stringify(items), items.length]];
// 내가 이 단계의 비서를 계속 기다리기로 했는가. 값은 owner, 업무 번호, 비서
const manageHeld = `EXISTS (SELECT 1 FROM ieum_manage k JOIN ieum_job j ON j.owner=k.owner AND j.id=k.item_id WHERE k.owner=? AND k.scope='job' AND k.item_id=? AND k.kind='ask' AND k.role=?
  AND k.undone_at IS NOT NULL AND k.at>=${manageSince('j', 'k.role')})`;
// 담당을 바꿔 한 번에 저장한다: 기록 → 안 낸 결과물 → 파일 권한 → 업무 행. 어느 하나라도 그사이 바뀌었으면 아무것도 바꾸지 않고 { ok:false }.
// job은 방금 읽은 업무 행 전체다. 지금 차례를 넘기면 단계 번호를 1 올린다. 뒤 차례만 바뀌면 그대로 두어, 일하던 비서가 받아 간 번호로 낼 수 있다.
// chosen은 내가 새 담당을 골랐다는 표시다. 내가 계속 기다리기로 한 단계는 나와 비서 끄기만 넘길 수 있다.
async function manageHand(db, { owner, job, from, to = null, mode, actor = 'system', reason = null, cause = 'late', n = 1, chosen = false }) {
  const now = stamp(), key = ['hand', 'job', job.id, from, random()].join(':');
  const roles = JSON.parse(job.roles), flow = job.flow ? JSON.parse(job.flow) : null;
  const can = { swap: () => !roles.includes(to), merge: () => roles.includes(to) && job[to] === null, again: () => flow && roles.includes(to) && job[to] !== null, skip: () => to === null }[mode];
  // 읽는 사이에 차례가 바뀐 업무는 넘기지 않는다. 뒤 차례를 넘기는 것은 비서를 껐을 때뿐이다.
  if (!roles.includes(from) || to === from || !can?.() || (flow && flow.active !== from && cause !== 'off')) return { ok: false };
  const items = to ? await manageItems(db, job, from) : [], places = items.map((d) => d.position);
  const list = JSON.stringify(workers.filter((r) => r === to || (r !== from && roles.includes(r)))), tasks = manageTasks(job, from, to, mode, items);
  const spec = job.deliverables ? JSON.parse(job.deliverables) : null;
  for (const at of places) {
    const { role, fallback, reason: note } = capabilityPick(spec[at].kind, { allowed: [to] });
    spec[at] = { ...spec[at], role, fixed: false, fallback, reason: note };
  }
  const before = { roles: job.roles, tasks: job.tasks, items: places.map((at) => [at, JSON.parse(job.deliverables)[at]]) };
  let turn = false;
  if (flow) {
    const at = flow.sequence.indexOf(from), { sequence, active, team } = flow;
    turn = active === from;
    Object.assign(before, { sequence, active, version: flow.version, ...(team ? { team } : {}) });
    flow.sequence = sequence.filter((r) => mode !== 'again' || r !== to).flatMap((r) => (r !== from ? [r] : mode === 'swap' || mode === 'again' ? [to] : []));
    if (contentStaged(flow)) {
      flow.team = { ...team, ...Object.fromEntries(['plan', 'write', 'check'].filter((s) => team[s] === from).map((s) => [s, to])) };
      // 검수할 비서가 글까지 맡으면 자기 글을 검수하지 않게 그 자리를 비운다.
      if (flow.team.check === flow.team.write) flow.team.check = null;
      if (contentTrio(flow) && team.write === from) delete flow.tries; // 새로 맡은 비서도 한 번은 고쳐 낼 수 있다
      if (flow.team.plan === null) flow.team.plan = flow.team.write;
      if (mode === 'again') flow.plan = [...((flow.std && flow.packets?.[to]) || job[to])].slice(0, flow.std ? 8000 : 4000).join('');
      else if (!flow.std && flow.team.plan === flow.team.write && !job[flow.team.plan] && contentPhoto(job)) flow.photo_at ??= now;
    } else if (team) flow.team = Object.fromEntries(Object.entries(team).flatMap(([s, r]) => (r !== from ? [[s, r]] : to ? [[s, to]] : [])));
    if (mode === 'again') {
      // 기획 글은 보관해 두고 그 비서의 칸을 비워, 같은 칸에 올릴 글이나 검수 답을 받는다.
      flow.archive = [...(flow.archive || []), { role: to, text: job[to], at: now, version: flow.version, via: job[to + '_via'] }].slice(-12);
      delete flow.packets?.[to];
    }
    delete flow.packets?.[from];
    flow.history = [...(flow.history || []), { action: mode === 'skip' ? 'skip' : 'hand', at: now, role: from, ...(to ? { target: to } : {}), by: actor, ...(reason ? { reason } : {}) }].slice(-100);
    if (turn) {
      turnTo(flow, mode === 'merge' || mode === 'skip' ? sequence[at + 1] : to, now);
      if (mode === 'skip') flow.feedback = null;
      flow.attempts = 0;
      clearFlowProblem(flow);
      nextDue(flow, now);
    }
  }
  const body = JSON.stringify({ n, mode, cause, ...(chosen ? { chosen } : {}), before, after: { roles: list, tasks, version: flow?.version ?? null } });
  const [still, seen] = manageStill(job, mode === 'merge' ? [from, to] : [from]), [open, counted] = manageItemsStill(job, from, places);
  const [noted, mark] = [manageNoted[0], manageNoted[1](owner, key)], free = actor !== 'owner' && cause !== 'off';
  const saved = await db.batch([
    // 그사이 끈 비서에게는 넘기지 않는다.
    q(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,reason,body,event_key,at)
      SELECT ?,'job',?,'hand',?,?,?,?,json_set(?,'$.files',(SELECT json_group_array(json_array(f.file_id,json(f.roles))) FROM ieum_file f
        WHERE f.owner=? AND f.job_id=? AND EXISTS (SELECT 1 FROM json_each(f.roles) r WHERE r.value=?))),?,?
      WHERE ${still} AND ${open} AND NOT EXISTS (SELECT 1 FROM ieum_role_switch WHERE owner=? AND role=? AND enabled=0)
      ${free ? `AND NOT ${manageHeld}` : ''} RETURNING id`,
    owner, job.id, from, to, actor, reason, body, owner, job.id, from, key, now, ...seen, ...counted, owner, to, ...(free ? [owner, job.id, from] : [])),
    ...manageCarry(db, job, key, from, to, places, now),
    ...(contentStaged(flow) && flow.team.write !== before.team.write ? contentRewrite(db, owner, job.id, noted, mark) : []),
    ...(to ? [q(db, `UPDATE ieum_file SET roles=(SELECT json_group_array(DISTINCT CASE r.value WHEN ? THEN ? ELSE r.value END) FROM json_each(ieum_file.roles) r)
      WHERE owner=? AND job_id=? AND EXISTS (SELECT 1 FROM json_each(ieum_file.roles) r WHERE r.value=?) AND ${noted}`, from, to, owner, job.id, from, ...mark)] : []),
    q(db, `UPDATE ieum_job SET roles=?,flow=?,tasks=?,deliverables=?${mode === 'again' ? `,${to}=NULL,${to}_via=NULL,${to}_file=NULL` : ''}
      WHERE owner=? AND id=? AND ${still} AND ${noted} RETURNING id`,
    list, flow ? JSON.stringify(flow) : null, tasks, spec ? JSON.stringify(spec) : null, owner, job.id, ...seen, ...mark),
  ]);
  if (!saved.at(-1).results.length) return { ok: false };
  return { ok: true, id: saved[0].results[0].id, to, version: flow?.version ?? null, active: flow?.active ?? null };
}
// 되돌릴 수 있는 넘김인가: 새 담당이 글도 결과물도 아직 안 냈고, 그 뒤로 담당·지시·단계가 하나도 안 바뀌었다. job에는 결과물 상태(deliverable_state)도 읽어 둔다.
function manageBack(job, hand) {
  if (!job || hand.undone_at !== null || job.closed_at || job.final) return false;
  const { mode, before, after } = JSON.parse(hand.body), made = JSON.parse(job.deliverable_state || '[]');
  return before.items.every(([at]) => made.some((d) => d.position === at && d.role === hand.target && deliverableOpen.includes(d.status))) && mode !== 'again' && job.roles === after.roles && job.tasks === after.tasks && (!job.flow || JSON.parse(job.flow).version === after.version) &&
    (!hand.target || job[hand.target] === null);
}
// 넘긴 뒤 옛 담당이 늦게 보낸 글 가운데 마지막 것. 그 비서의 차례에서 넘긴 것만 쓸 수 있다. 열쇠는 manageLateKeep이 적는다. 번호는 5.0이 아니라 5로 적히게 정수로 바꾼다.
const manageLateOf = (id) => `k.event_key>='late:'||cast(${id} AS INTEGER)||':' AND k.event_key<'late:'||cast(${id} AS INTEGER)||';' AND json_extract(k.body,'$.what')='submit'`;
async function manageKept(db, owner, hand) {
  const { before } = JSON.parse(hand.body);
  if (before.active && before.active !== hand.role) return null;
  const row = await first(db, `SELECT k.body FROM ieum_manage k WHERE k.owner=?1 AND ${manageLateOf('?2')} ORDER BY k.at DESC,k.id DESC LIMIT 1`, owner, hand.id);
  const kept = row && JSON.parse(row.body);
  return kept && kept.text.length <= 20000 ? kept : null;
}
// 되돌리기: 담당·지시·순서를 되살린다. 지금 차례를 되돌리면 단계 번호를 1 올린다(원래 비서를 새 요청으로 다시 부르고, 새 담당이 받아 간 번호는 막는다).
// 원래 비서가 넘어가기 전에 받아 간 번호는 flow.again에 적어 두어 그대로 낼 수 있다(worker/workflow.js flowSame). 뒤 차례를 되돌리면 번호는 그대로다.
// 원래 비서가 늦게 보낸 글이 있으면 그 글을 결과로 넣고 다음 차례로 간다. 다시 부르지 않는다.
async function manageUndo(db, owner, id, actor = 'owner') {
  const hand = await first(db, "SELECT * FROM ieum_manage WHERE owner=? AND id=? AND scope='job' AND kind='hand'", owner, id);
  const job = hand && await first(db, `SELECT j.*,${deliverableStateSql('j')} FROM ieum_job j WHERE j.owner=? AND j.id=?`, owner, hand.item_id);
  if (!hand || !manageBack(job, hand)) return { ok: false };
  const now = stamp(), key = ['undo', 'job', job.id, hand.id].join(':'), { role: from, target: to } = hand, { mode, before, files } = JSON.parse(hand.body);
  const places = before.items.map(([at]) => at), spec = job.deliverables ? JSON.parse(job.deliverables) : null, flow = job.flow ? JSON.parse(job.flow) : null;
  const kept = await manageKept(db, owner, hand), wrote = flow?.team?.write;
  for (const [at, item] of before.items) spec[at] = item;
  if (flow) {
    Object.assign(flow, { sequence: before.sequence, ...(before.team ? { team: before.team } : {}) });
    flow.history = [...flow.history, { action: 'undo', at: now, role: to ?? 'owner', target: from, by: actor }, ...(kept ? [{ action: 'submit', at: now, role: from }] : [])].slice(-100);
    if (before.active === from) {
      const next = before.sequence[before.sequence.indexOf(from) + 1], was = flow.again?.role === from && flow.again.now === before.version ? flow.again.was : [];
      // 콘텐츠의 글 담당이 낸 글은 올릴 글이다. 자르지 않고 모두 검수에게 준다.
      if (kept && next !== 'pickle') flow.packets = { ...flow.packets, [from]: contentStaged(flow) && flow.team.write === from ? kept.text : [...(kept.handoff ?? kept.text)].slice(0, 4000).join('') };
      if (kept || flow.active !== from) turnTo(flow, kept ? next : from, now);
      if (kept) flow.feedback = null;
      flow.attempts = 0;
      clearFlowProblem(flow);
      nextDue(flow, now);
      flow.again = { role: from, was: [...was, before.version].slice(-10), now: flow.version };
    }
  }
  const [still, seen] = manageStill(job, to ? [to] : []), [open, counted] = manageItemsStill(job, to, places), [noted, mark] = [manageNoted[0], manageNoted[1](owner, key)];
  const saved = await db.batch([
    q(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,body,event_key,at) SELECT ?,'job',?,'undo',?,?,?,?,?,? WHERE ${still} AND ${open}
      AND EXISTS (SELECT 1 FROM ieum_manage WHERE owner=? AND id=? AND undone_at IS NULL) ON CONFLICT DO NOTHING RETURNING id`,
    owner, job.id, to, from, actor, JSON.stringify({ hand: hand.id }), key, now, ...seen, ...counted, owner, hand.id),
    q(db, `UPDATE ieum_manage SET undone_at=?${kept ? ",body=json_set(body,'$.used',1)" : ''} WHERE owner=? AND id=? AND undone_at IS NULL AND ${noted}`, now, owner, hand.id, ...mark),
    ...(to ? manageCarry(db, job, key, to, from, places, now) : []),
    ...(contentStaged(flow) && wrote !== flow.team.write ? contentRewrite(db, owner, job.id, noted, mark) : []),
    // 바꿨던 비서면 그 뒤에 받은 파일까지 원래 비서에게, 함께 맡았던 비서면 넘길 때의 권한으로
    ...(mode === 'swap' ? [q(db, `UPDATE ieum_file SET roles=(SELECT json_group_array(DISTINCT CASE r.value WHEN ? THEN ? ELSE r.value END) FROM json_each(ieum_file.roles) r)
      WHERE owner=? AND job_id=? AND EXISTS (SELECT 1 FROM json_each(ieum_file.roles) r WHERE r.value=?) AND ${noted}`, to, from, owner, job.id, to, ...mark)]
      : [q(db, `UPDATE ieum_file SET roles=(SELECT json(json_extract(x.value,'$[1]')) FROM json_each(?) x WHERE json_extract(x.value,'$[0]')=file_id)
      WHERE owner=? AND job_id=? AND file_id IN (SELECT json_extract(value,'$[0]') FROM json_each(?)) AND ${noted}`, JSON.stringify(files), owner, job.id, JSON.stringify(files), ...mark)]),
    q(db, `UPDATE ieum_job SET roles=?,flow=?,tasks=?,deliverables=?${kept ? `,${from}=?,${from}_via=?,${from}_file=?` : ''} WHERE owner=? AND id=? AND ${still} AND ${noted} RETURNING id`,
      before.roles, flow ? JSON.stringify(flow) : null, before.tasks, spec ? JSON.stringify(spec) : null, ...(kept ? [kept.text, kept.via, kept.file_id ?? null] : []), owner, job.id, ...seen, ...mark),
  ]);
  if (!saved.at(-1).results.length) return { ok: false };
  if (kept) {
    if (spec) await reportStart(db, owner, job.id);
    await trackProgress(db, owner, 'job', job.id, from, 'submitted', kept.route);
  }
  return { ok: true, version: flow?.version ?? null, used: !!kept };
}
// 꺼진 비서의 일을 바로 넘긴다. 이음이 챙기지 않는 업무이거나 맡을 비서가 없으면 null(부른 쪽이 정한다).
// 꺼진 비서는 기다려도 오지 않으므로 내가 고른 담당이어도 묻지 않고, 넘긴 횟수도 따지지 않는다.
async function manageAway(db, owner, id, role, view = null, reason = '비서가 꺼져 있음') {
  if (!(await manageOwns(db, owner, id))) return null;
  view ??= await manageView(db, null, owner);
  for (let tries = view.on ? 3 : 0; tries; tries--) {
    // 그사이 다른 비서도 껐을 수 있다. 처음 읽은 것만 보면 꺼진 비서를 거듭 골라 일이 사라진다.
    view.off = await roleOffList(db, owner);
    const job = await first(db, `SELECT j.id FROM ieum_job j WHERE j.owner=? AND j.id=? AND j.automatic=1 AND j.test_until IS NULL AND j.closed_at IS NULL AND j.final IS NULL
      AND j.${role} IS NULL AND EXISTS (SELECT 1 FROM json_each(j.roles) r WHERE r.value=?)`, owner, id, role);
    view.linked ??= await deliverableReach(db, owner);
    const facts = job && (await manageFacts(db, owner, [id])).get(id), pick = facts && manageChoose(view, facts, role);
    if (!pick || pick.ask) return null;
    const done = await manageHand(db, { owner, job: facts.job, from: role, to: pick.to, mode: pick.mode, n: pick.n, reason, cause: 'off' });
    if (done.ok) return done;
  }
  return null;
}
// 되돌린 단계의 담당이 꺼져 있으면 기다리지 않고 넘긴다(worker/workflow.js). 넘기지 못해도 되돌림은 그대로 남고, 다음 점검이 나에게 묻는다.
async function manageReturned(db, owner, id, role) {
  try {
    if (!(await roleIsOff(db, owner, role))) return null;
    const done = await manageAway(db, owner, id, role);
    return done && { ...done, message: roleNames[role] + topicMark(roleNames[role]) + ' 꺼져 있어 ' + (done.to ? roleNames[done.to] + '에게 넘겼습니다.' : '다음 단계로 넘어갔습니다.') };
  } catch {
    console.warn('Returned step will be handed over later');
    return null;
  }
}

// ── 나에게 묻기 ─────────────────────────────────────────────────
// 단계마다 한 줄. 묻는 때는 낮(9~21시)이고 휴대폰에도 그때 한 번 알린다. 답이 없으면 아래 ‘답 없는 물음’이 이어받는다.
// 피클이 먼저 물은 단계(actor가 pickle)는 이음이 물을 때가 되면 같은 줄을 이음의 물음으로 바꾸고, 물은 때도 그때로 고친다(2시간을 그때부터 센다).
// body의 auto는 권한 비서에게 이음이 바로 넘길 수 있다는 표시다(pick.mode가 있음). 부를 길이 없는 비서를 권한 물음에는 없고, 그런 물음은 내가 눌러야 넘어간다.
const manageAskBody = (pick) => JSON.stringify({ why: pick.cause, ...(pick.mode ? { auto: 1 } : {}) });
// asks: [{ job 늦은 줄, pick 고른 것 }]. 한 번에 저장하고, 새로 물은 것만 돌려준다.
async function manageAsk(db, owner, asks, actor = 'system') {
  if (!asks.length) return [];
  const now = stamp(), lines = asks.map(({ job: { id, role, since }, pick }) => ({ id, role, since, to: pick.to ?? null, ask: pick.ask, body: manageAskBody(pick), key: ['ask', 'job', id, role, since].join(':') }));
  const { results } = await run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,reason,body,event_key,at)
    SELECT j.owner,'job',j.id,'ask',x.role,json_extract(x.value,'$.to'),?2,json_extract(x.value,'$.ask'),json_extract(x.value,'$.body'),x.key,?3 FROM ${manageLines} x JOIN ieum_job j ON j.owner=?4 AND j.id=x.id
    WHERE ${manageWaits('j', 'x.role')} AND ${manageSince('j', 'x.role')}=x.since
    ON CONFLICT(owner,event_key) DO UPDATE SET actor='system',at=excluded.at,target=excluded.target,body=excluded.body WHERE ieum_manage.actor='pickle' AND excluded.actor='system' RETURNING item_id AS id,role,undone_at`,
  JSON.stringify(lines), actor, now, owner);
  return asks.filter(({ job }) => results.some((r) => r.id === job.id && r.role === job.role && r.undone_at === null)).map(({ job, pick }) => ({ ...job, to: pick.to ?? null, auto: !!pick.mode && manageAskAuto.includes(pick.cause) }));
}
// 휴대폰에는 업무마다 한 번만 적는다. 예) '#1 안내문 · 뮤즈·닷츠의 결과가 오지 않습니다.'
// auto: 답이 없으면 이음이 넘기는 물음이 섞여 있으면 그렇게 알린다(이음이 물었고 설정이 켜져 있을 때).
async function manageAskHand(db, owner, jobs, auto = false) {
  if (!jobs.length || !(await first(db, 'SELECT 1 AS y FROM ieum_push_sub WHERE owner=? AND fails<5', owner))) return;
  await pushOnce(db, owner, jobs, (j) => ['manage', 'ask', j.id, j.role, j.since].join(':'), async (news) => {
    const ids = [...new Set(news.map((j) => j.id))], who = (id) => news.filter((j) => j.id === id).map((j) => roleNames[j.role]).join('·');
    const list = ids.slice(0, 5).map((id) => '#' + id + ' ' + [...news.find((j) => j.id === id).title].slice(0, 24).join('') + ' · ' + who(id)).join(', ') + (ids.length > 5 ? ' 외 ' + (ids.length - 5) + '건' : '');
    const soon = auto && news.some((j) => j.to && j.auto) ? ' 2시간 안에 답이 없으면 이음이 넘깁니다.' : '';
    const [title, note] = news.some((j) => j.to) ? ['이음 · 넘길지 정해 주세요', '업무함에서 다른 비서에게 넘기거나 계속 기다리세요.' + soon] : ['이음 · 결과가 오지 않습니다', '대신 맡을 비서가 없습니다. 업무함에서 확인하세요.'];
    return (await ownerPush(db, owner, title, list + '의 결과가 오지 않습니다. ' + note)) ? [] : news;
  });
}

// ── 답 없는 물음 ────────────────────────────────────────────────
// 넘길지 물었는데 낮 2시간 동안 답이 없으면 물을 때 권한 비서에게 넘긴다(설정 ask_hand, 처음엔 켬). 밤(21~9시)과 협업실을 쉰 시간은 세지 않는다.
// 내가 고른 담당(mine)과 이미 두 번 넘긴 단계(twice)의 물음 가운데 이음이 바로 넘길 수 있는 것(auto)만이다. 맡을 비서가 없거나 부를 길이 없는 비서·답이 없던 비서만 남은 물음, 피클이 먼저 물은 것, 내가 계속 기다리기로 한 것은 그대로 둔다.
// 그사이 그 비서가 일하기 시작했거나 권할 비서가 바뀌었으면 넘기지 않는다. 넘긴 것은 cause가 quiet이고, 다른 넘김처럼 되돌릴 수 있다.
// 예) 16:30 ‘듀엣에게 넘길까요?’ → 18:30까지 답이 없음 → 듀엣에게 넘김 · 20:00에 물음 → 다음 날 10:00
const manageAskWait = 7200;
const manageAskAuto = ['mine', 'twice'];
const manageAskOn = (policy) => manageOn(policy) && policy.ask_hand !== false;
// 답을 기다리는 마지막 때. 물은 뒤의 밤을 모두 빼도록 이틀 뒤까지의 밤을 넣어 센다.
const manageAskAt = (at, waits) => manageAfter(at, manageAskWait, manageGaps({ since: at }, at + manageAskWait + 2 * 86400, { waits }, true));
// 그 단계에 답을 기다리는 이음의 물음: { at 물은 때, to 권한 비서 }. 없으면 NULL
const manageAsked = (x) => `(SELECT json_object('at',k.at,'to',k.target) FROM ieum_manage k WHERE k.owner=${x}.owner AND k.scope='job' AND k.item_id=${x}.id AND k.kind='ask' AND k.actor='system' AND k.role=${x}.role
  AND k.undone_at IS NULL AND k.target IS NOT NULL AND k.at>=${x}.since AND json_extract(k.body,'$.auto')=1 AND json_extract(k.body,'$.why') IN (${manageAskAuto.map((w) => `'${w}'`).join(',')}) ORDER BY k.at DESC LIMIT 1)`;
// 권할 비서나 까닭이 바뀐 물음을 지금 것으로 고치고, 그때부터 다시 2시간을 센다. 휴대폰은 다시 울리지 않는다.
// 더 권할 비서가 없거나 부를 길이 없는 비서만 남았으면 그렇게 적혀(why none, auto 없음) 저절로 넘기는 물음에서 빠진다.
// 예) ‘듀엣에게 넘길까요?’ 뒤에 듀엣을 끔 → ‘제미나이에게 넘길까요?’로 바뀌고 2시간을 새로 셈
const manageAskFresh = (db, owner, stale) => (stale.length ? db.batch(stale.map(({ job, pick }) => q(db, `UPDATE ieum_manage SET target=?,reason=?,body=?,at=?
  WHERE owner=? AND event_key=? AND kind='ask' AND actor='system' AND undone_at IS NULL`, pick.to ?? null, pick.ask, manageAskBody(pick), stamp(), owner, ['ask', 'job', job.id, job.role, job.since].join(':')))) : null);
// 물은 지 2시간이 지난 단계인가(밤과 쉰 시간은 읽은 뒤에 뺀다)
const manageAskRipe = (x, now) => `coalesce(json_extract(${manageAsked(x)},'$.at'),${now})+${manageAskWait}<=${now}`;

// ── 넘어간 뒤에 온 것 ─────────────────────────────────────────────
// 그 업무에서 빠진 비서인가. 넘겨서 빠졌거나(hand), 대신 맡았다가 되돌려져 빠졌거나 차례가 아니게 된 비서(undo)다. 처음부터 담당이 아니면 null이다.
const manageGone = async (db, user, id) => (!workers.includes(user.role) || !Number.isSafeInteger(id) ? null : manageSafe(() => first(db, `SELECT m.id,m.kind,m.target,m.item_id AS job,
    EXISTS (SELECT 1 FROM json_each(j.roles) r WHERE r.value=m.role) AS stays
  FROM ieum_manage m JOIN ieum_job j ON j.owner=m.owner AND j.id=m.item_id WHERE m.owner=? AND m.scope='job' AND m.item_id=? AND m.role=? AND ((m.kind='hand' AND m.undone_at IS NULL) OR m.kind='undo')
    AND (NOT EXISTS (SELECT 1 FROM json_each(j.roles) r WHERE r.value=m.role) OR (m.kind='undo' AND j.flow IS NOT NULL AND json_extract(j.flow,'$.active')<>m.role AND ${manageBlank('j', 'm.role')}))
  ORDER BY m.id DESC LIMIT 1`, user.owner, id, user.role), null));
const manageWent = (gone) => (gone.kind === 'undo' ? roleNames[gone.target] + '에게 되돌렸습니다. ' : gone.target ? '이미 ' + roleNames[gone.target] + '에게 넘겼습니다. ' : '이미 다음 단계로 넘어갔습니다. ');
const manageLateMax = 10; // 한 번 넘긴 일에 보관하는 줄 수
// 늦게 온 것 한 줄. 같은 것을 또 보내면 한 줄이고, 다른 글이면 따로 남긴다. 남겼으면(또는 이미 있으면) true
async function manageLateKeep(db, user, job, { id, target }, text, what, more = {}) {
  const body = { what, via: originLabel(user), route: checkVia(user), text: [...text.trim()].slice(0, 60000).join(''), ...more };
  const head = ['late', id, ''].join(':'), key = head + what + ':' + (await hash(JSON.stringify([body.text, more]))).slice(0, 16);
  return (await run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,body,event_key,at) SELECT ?1,'job',?2,'late',?3,?4,'system',?5,?6,?7
    WHERE EXISTS (SELECT 1 FROM ieum_manage WHERE owner=?1 AND event_key=?6)
      OR (SELECT count(*) FROM ieum_manage WHERE owner=?1 AND event_key>=?8 AND event_key<substr(?8,1,length(?8)-1)||';')<${manageLateMax}
    ON CONFLICT(owner,event_key) DO UPDATE SET at=excluded.at RETURNING id`, user.owner, job, user.role, target, JSON.stringify(body), key, stamp(), head)).results.length > 0;
}
// 옛 담당이 늦게 보낸 글을 보관하고 정상으로 답한다. 새 담당의 칸은 건드리지 않는다. what은 무엇을 하려던 글인가(submit 제출 · issue 문제 알림 · item:3 결과물 …),
// more는 함께 온 것(handoff 다음 담당에게 넘길 글, file_id 이미 올린 파일). 되돌리면 제출한 글을 그대로 쓴다(manageUndo).
// 넘긴 업무가 아니면 null이라 부른 쪽이 처음 오류를 그대로 낸다.
async function manageLate(db, user, job, text, what = 'text', more = {}) {
  if (typeof text !== 'string' || !text.trim() || user.trial || (user.role === 'muse' && !canSubmitMuseDraft(user))) return null;
  const gone = await manageGone(db, user, job);
  if (!gone) return null;
  const kept = await manageLateKeep(db, user, job, gone, text, what, more), it = more.file_id ? '파일' : '글';
  const told = what === 'submit' && await contentLateCheck(db, user, job, text); // 예전 검수의 ‘고칠 것’은 버리지 않는다
  return { ok: true, kept, id: job, message: manageWent(gone) + (kept ? '보낸 ' + it + '은 보관했습니다. 다시 보내지 마세요.' : '이미 ' + manageLateMax + '건을 보관해 이번 것은 남기지 않았습니다. 다시 보내지 마세요.') +
    (told ? ' 고칠 점은 사용자에게 알렸습니다.' : '') +
    (gone.stays ? ' 차례가 되면 이음이 다시 부릅니다.' : '') };
}
// 결과물과 파일. 글이 있으면 보관하고, 파일은 안내만 한다. 이미 올린 파일(file_id)은 그대로 둔다. 예) begin → '이미 듀엣에게 넘겼습니다. 파일은 올리지 마세요.'
async function manageLateItem(db, user, data, held = '') {
  if (!workers.includes(user.role)) return null;
  const item = data.deliverable_id ? await first(db, 'SELECT job_id FROM ieum_deliverable WHERE owner=? AND id=?', user.owner, data.deliverable_id) : null;
  const sent = !data.id && !item && data.upload_id ? await first(db, "SELECT json_extract(details,'$.id') AS job_id FROM ieum_upload WHERE owner=? AND author=? AND upload_id=?", user.owner, user.role, data.upload_id) : null;
  const job = item?.job_id ?? sent?.job_id ?? data.id;
  const file_id = (data.op ?? data.action) === 'submit' && data.file_id ? data.file_id : null;
  const said = data.fallback_text ?? data.text ?? (file_id ? '결과 파일 #' + file_id : null), text = said && said + held; // held: 파일에 적힌 ‘외부 원문 확인 보류’(worker/files.js libraryHeld)
  const kept = await manageLate(db, user, job, text, item ? 'item:' + data.deliverable_id : data.op === 'write' ? 'file:' + data.name : 'text', file_id ? { file_id } : {});
  if (kept) return kept;
  const gone = await manageGone(db, user, job);
  return gone && { ok: true, kept: false, id: job, message: manageWent(gone) + '파일은 올리지 마세요.' };
}
// 병렬 업무에서 일하는 사이 앞 비서의 일까지 맡게 된 비서(merge). 그 뒤로 업무를 열지 않았으면 낸 글에 더해진 일이 빠져 있다.
// 그 글은 보관하고, 더해진 일을 알려 다시 받는다. 알림을 받고 고쳐 쓴 글이면 열지 않았어도 받는다. 예) '닷츠의 일도 맡았습니다: 날짜 맞춰 보기. …'
async function manageJoined(db, user, row, text) {
  if (!row.tasks || !JSON.parse(row.tasks).covers?.[user.role]) return;
  const added = await manageSafe(() => all(db, `SELECT m.id,m.role,m.target,m.body FROM ieum_manage m WHERE m.owner=?1 AND m.scope='job' AND m.item_id=?2 AND m.kind='hand' AND m.target=?3 AND m.undone_at IS NULL
    AND json_extract(m.body,'$.mode')='merge' AND m.at>coalesce((SELECT max(a.seen) FROM ieum_attention a WHERE a.owner=?1 AND a.scope='job' AND a.item_id=?2 AND a.role=?3),0) ORDER BY m.id`, user.owner, row.id, user.role), []);
  if (!added.length) return;
  // 같은 글이 곧바로 또 오면 연결이 끊겨 다시 보낸 것으로 보고 거절한다. 2분이 지나 또 보냈으면 알고 보낸 것이라 받는다.
  const last = added.at(-1), told = await all(db, "SELECT json_extract(body,'$.text') AS text,at FROM ieum_manage WHERE owner=? AND event_key>=? AND event_key<?", user.owner, 'late:' + last.id + ':', 'late:' + last.id + ';');
  const again = told.find((r) => r.text === text.trim());
  if (again ? again.at <= stamp() - 120 : told.length) return;
  if (!again) await manageLateKeep(db, user, row.id, last, text, 'part');
  const spec = row.deliverables ? JSON.parse(row.deliverables) : [];
  const work = added.map(({ role, body }) => {
    const { before } = JSON.parse(body), task = before.tasks && JSON.parse(before.tasks)[role], items = before.items.map(([at]) => spec[at]);
    return roleNames[role] + '의 일도 맡았습니다: ' + ((task && meceTaskText(task)) || (items.length ? deliverableTask(items) : taskByRole[role])).replace(/[.\s]+$/, '');
  });
  throw new Issue(409, work.join('. ') + '. 아직 완료되지 않았습니다. 업무를 다시 열어 새 지시를 확인하고, 두 일을 한 글에 함께 써서 다시 내세요. 방금 보낸 글은 보관했습니다.');
}
// 파일을 받을 비서 가운데 그사이 빠진 비서를 지금 담당으로 바꾼다. 넘긴 일이 없는 이름은 그대로 두어 부른 쪽이 거절한다. 예) ['dots','muse'] → 닷츠를 듀엣이 이어받음 → ['duet','muse']
async function manageHeirs(db, job, list) {
  const inside = JSON.parse(job.roles);
  if (!Array.isArray(list) || !list.some((r) => workers.includes(r) && !inside.includes(r))) return list;
  const past = await manageSafe(() => all(db, `SELECT role,target FROM ieum_manage WHERE owner=? AND scope='job' AND item_id=? AND ((kind='hand' AND undone_at IS NULL) OR kind='undo') ORDER BY id DESC`, job.owner, job.id), []);
  const heir = (role, left = past) => {
    const at = inside.includes(role) ? -1 : left.findIndex((r) => r.role === role);
    return at < 0 ? role : left[at].target && heir(left[at].target, left.filter((_, i) => i !== at));
  };
  return [...new Set(list.map((r) => (workers.includes(r) ? heir(r) : r)).filter(Boolean))];
}
// 담당이 아니어서 거절된 요청(403·404·409)만 다시 본다. 그 밖의 오류는 그대로 낸다.
async function manageOrLate(work, late) {
  try {
    return await work();
  } catch (e) {
    const kept = e instanceof Issue && [403, 404, 409].includes(e.code) ? await late() : null;
    if (kept) return kept;
    throw e;
  }
}

// ── 대신 배정 ──────────────────────────────────────────────────
// 내가 피클에게 맡긴 배정 요청을 피클이 한 시간 안에 나누지 않으면 이음이 나눠 맡긴다. 콘텐츠는 게시가 급하면 더 일찍 나눈다(contentPlanWait).
// 예) 13:00에 맡김 → 14:00까지 피클이 안 옴 → 듀엣(준비)·뮤즈(글)·닷츠(확인)에게 맡기고 바로 부름
const manageBy = '이음 자동 배정'; // 등록한 곳(created_via). '관리자'로 시작하면 내 지시로 읽힌다(worker/coordination.js taskBy)
const manageTeamMax = 3;
const managePlans = (p, now) => `${p}.job_id IS NULL AND ${p}.cancelled_at IS NULL AND ${p}.created_at+${contentPlanWaitSql(p)}<=${now}
  AND EXISTS (SELECT 1 FROM ieum_manage b WHERE b.owner=${p}.owner AND b.scope='plan' AND b.kind='start' AND b.item_id<${p}.id)
  AND NOT EXISTS (SELECT 1 FROM ieum_content c WHERE c.owner=${p}.owner AND c.request_id=${p}.request_id AND coalesce(json_extract(c.body,'$.v'),0)<>2)
  AND NOT EXISTS (SELECT 1 FROM ieum_manage k WHERE k.owner=${p}.owner AND k.scope='plan' AND k.item_id=${p}.id AND k.kind='ask' AND k.at>${now}-${manageGap})`;
// 맡을 비서 고르기. 저장하지 않는다. { roles, order, tasks } 또는 { ask: 까닭, gone: 없는 비서들 }
// 추천한 비서를 내가 고른 후보에서 먼저 앉힌다. 후보가 꺼졌거나 연결이 없으면 같은 일을 하는 다음 비서가 그 자리를 맡는다.
// 내가 고정한 담당과 결과물 담당은 다른 비서로 바꾸지 않고 묻는다. 예) 닷츠로 고정했는데 닷츠가 꺼짐
// 불러도 답이 없던 비서는 빼고 먼저 골라 보고, 맡을 비서가 없을 때만 넣는다. out은 내가 고른 후보 가운데 자리를 내준 비서와 까닭이다(off 꺼짐 · link 연결 없음 · slow 답이 없음).
function manageTeam(view, p) {
  const team = manageSeats(view, p, view.silent);
  return team.ask && view.silent.length ? manageSeats(view, p, []) : team;
}
function manageSeats(view, p, silent) {
  const chosen = JSON.parse(p.roles), fixed = p.deliverables ? JSON.parse(p.deliverables) : [], line = p.flow_order ? JSON.parse(p.flow_order) : [];
  const text = [p.directive || '', p.source].join(' '), barred = ieumRoleAnalysis(p.title, text).forbiddenRoles, stage = (r) => manageStage(null, r);
  const comes = (r) => !view.off.includes(r) && (view.linked.includes(r) || manageReady(r, view));
  const able = (r, s) => comes(r) && !silent.includes(r) && !barred.includes(r) && manageServes(r, s, view);
  const must = p.roles_locked ? chosen : [...new Set(fixed.map((d) => d.role).filter((r) => workers.includes(r)))], gone = must.filter((r) => !comes(r));
  if (gone.length) return { ask: 'off', gone };
  const team = new Map(must.map((r) => [r, r])); // 비서 → 누구의 일을 맡는가
  const sit = (role, list) => {
    const r = list.find((k) => !team.has(k) && able(k, stage(role)));
    if (r && ![...team.values()].includes(role)) team.set(r, role);
  };
  if (!p.roles_locked) {
    // 담당을 정하지 않은 결과물은 만들 수 있는 후보부터 넣는다. 예) 그림 → 앱으로 연결한 닷츠
    const near = chosen.filter((r) => able(r, 'plan'));
    for (const d of fixed) {
      const pick = !d.role && near.length ? capabilityPick(d.kind, { allowed: near, connected: near }) : null;
      if (pick && !pick.fallback) sit(pick.role, [pick.role]);
    }
    // 원문에 일부만 알리라는 말이 있으면 추천이 비어 있다(shared/classify.js). 그때는 내가 고른 후보에게만 맡긴다.
    const want = suggestRoles(p.title, text), inside = (r) => manageOrders[stage(r)].filter((k) => chosen.includes(k));
    for (const r of want.length ? want.filter((k) => chosen.includes(k)) : chosen) sit(r, [r]);
    for (const r of want) sit(r, [...inside(r), ...(chosen.includes(r) ? manageOrders[stage(r)] : [])]);
    if (!team.size) for (const r of want) sit(r, manageOrders[stage(r)]);
  }
  if (!team.size) return { ask: 'none', gone: [] };
  // 내가 정한 순서를 지키고, 정하지 않았으면 준비 → 글 → 확인
  const place = (r) => {
    const at = line.indexOf(line.includes(r) ? r : team.get(r));
    return at < 0 ? line.length + ['plan', 'write', 'check'].indexOf(stage(team.get(r))) : at;
  };
  const order = [...team.keys()].slice(0, Math.max(manageTeamMax, must.length)).sort((a, b) => place(a) - place(b));
  const tasks = Object.fromEntries(order.filter((r) => team.get(r) !== r).map((r) => [r, roleNames[team.get(r)] + ' 대신 맡습니다. 할 일: ' + taskByRole[team.get(r)]]));
  const out = chosen.filter((r) => !team.has(r) && order.some((k) => team.get(k) === r))
    .map((role) => ({ role, why: view.off.includes(role) ? 'off' : !comes(role) ? 'link' : silent.includes(role) ? 'slow' : null })).filter((x) => x.why);
  return { roles: workers.filter((r) => order.includes(r)), order, tasks, out };
}
// 대신 맡기지 못한 까닭을 업무함에 남기고 낮에 한 번 알린다. 30분마다 다시 보고, 풀리면 이어서 맡긴다.
// off 정한 담당이 꺼졌거나 연결이 없음 · none 맡을 비서가 없음 · stuck 등록이 거절됨
const managePlanNote = {
  off: ({ gone }) => ['정한 담당을 쓸 수 없습니다', gone.map((r) => roleNames[r]).join('·') + '의 연결이 없거나 꺼져 있습니다. 협업 운영에서 켜거나, 맡기기를 취소하고 다시 맡기세요.'],
  none: () => ['맡길 비서가 없습니다', '협업 운영에서 비서를 연결하거나 켜면 이음이 나눠 맡깁니다.'],
  stuck: () => ['업무를 나눠 맡기지 못했습니다', '피클에게 “이음 확인해줘”라고 보내세요.'],
};
async function manageAskPlan(db, owner, p, team) {
  const now = stamp();
  const saved = await run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,actor,reason,body,event_key,at)
    SELECT p.owner,'plan',p.id,'ask','system',?,?,?,? FROM ieum_plan_request p WHERE p.owner=? AND p.id=? AND p.job_id IS NULL AND p.cancelled_at IS NULL
    ON CONFLICT(owner,event_key) DO UPDATE SET reason=excluded.reason,body=excluded.body,at=excluded.at RETURNING id`,
  managePlanNote[team.ask](team)[0], JSON.stringify({ why: team.ask, roles: team.gone }), ['ask', 'plan', p.id].join(':'), now, owner, p.id);
  if (!saved.results.length || !manageDay(now) || !(await first(db, 'SELECT 1 AS y FROM ieum_push_sub WHERE owner=? AND fails<5', owner))) return;
  const [title, note] = managePlanNote[team.ask](team);
  await pushOnce(db, owner, [p], (x) => 'manage:plan:' + x.id, async (news) =>
    ((await ownerPush(db, owner, '이음 · ' + title, [...p.title].slice(0, 24).join('') + ' · ' + note)) ? [] : news));
}
// 기다린 지 한 시간이 지난 배정 요청 하나를 등록하고 업무 번호를 돌려준다. 등록한 것이 없으면 null.
// 등록은 피클이 하던 길(create)과 같고 기록도 함께 저장한다. 그 순간 피클이 먼저 등록했으면 피클의 것이 남는다.
async function manageAssign(env, owner, view = null) {
  const db = env.DB, now = stamp();
  const rows = await all(db, `SELECT p.*,${contentPlanWaitSql('p')} AS wait,(SELECT json_extract(c.body,'$.v') FROM ieum_content c WHERE c.owner=p.owner AND c.request_id=p.request_id) AS v,(SELECT json_extract(c.body,'$.std.news') FROM ieum_content c WHERE c.owner=p.owner AND c.request_id=p.request_id) AS news,(SELECT json_extract(c.body,'$.std.ed') FROM ieum_content c WHERE c.owner=p.owner AND c.request_id=p.request_id) AS ed FROM ieum_plan_request p WHERE p.owner=?1 AND ${managePlans('p', '?2')} ORDER BY p.id LIMIT ${manageJobs}`, owner, now);
  if (!rows.length) return null;
  view ??= await manageView(db, env, owner);
  view.linked ??= await deliverableReach(db, owner);
  for (const { wait, v, news, ed, ...p } of rows) {
    if (ed === 3) await contentView(db, env, owner, view);
    if (manageAfter(p.created_at, wait, view.waits) > now) continue;
    for (let tries = 2; tries; tries--) {
      const seats = ed === 3 ? contentTrioTeam(view) : v === 2 ? contentTeam({ ...view, web: !!news }) : null, team = !seats ? manageTeam(view, p) : seats.write ? { roles: workers.filter((r) => seats.order.includes(r)), order: seats.order, tasks: {}, out: [] } : { ask: 'none', gone: [] };
      if (team.ask) {
        await manageAskPlan(db, owner, p, team);
        break;
      }
      // 처음 후보에 없던 비서도 등록되도록, 고른 비서를 후보와 순서로 둔 요청으로 등록한다. 저장된 배정 요청은 바꾸지 않는다.
      const { roles, order, tasks } = team, workflow = p.workflow || (p.flow_order && order.length > 1 ? 'sequential' : 'parallel');
      const plan = { ...p, roles: JSON.stringify(roles), flow_order: p.flow_order && JSON.stringify(order) };
      const log = q(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,actor,reason,body,event_key,at)
        SELECT ?1,'plan',?2,'assign','system',${wait === 0 ? "'콘텐츠라 이음이 바로 나눔'" : "'피클이 한 시간 안에 배정하지 않음'"},?3,?4,?5 FROM ieum_job WHERE owner=?1 AND request_id=?6 AND created_via=?7 ON CONFLICT DO NOTHING`,
      owner, p.id, JSON.stringify({ roles, ...(team.out.length ? { out: team.out } : {}) }), ['assign', 'plan', p.id].join(':'), now, p.request_id, manageBy);
      try {
        return (await create(db, { owner, role: 'pickle' }, { plan_id: p.id, roles, workflow, tasks, ...(workflow === 'sequential' ? { order } : {}) }, null, { plan, log })).id;
      } catch (e) {
        // 그사이 피클이 등록했거나 내가 취소했으면 물을 것이 없다. 고른 비서를 그 순간 껐으면 한 번 더 고른다. 그 밖의 거절은 나에게 알리고 다음 요청으로 간다.
        if (!(e instanceof Issue)) throw e;
        const off = await roleOffList(db, owner), changed = off.join() !== view.off.join();
        view.off = off;
        if (tries > 1 && changed) continue;
        await manageAskPlan(db, owner, p, { ask: 'stuck', gone: [] });
        break;
      }
    }
  }
  return null;
}
// 피클이 뒤늦게 배정한 요청에 하는 답. 오류로 답하면 피클이 다시 등록하려 하므로 이미 맡긴 번호를 정상으로 알린다.
async function manageAssigned(db, user, plan, job = null) {
  job ??= await first(db, 'SELECT * FROM ieum_job WHERE owner=? AND id=?', user.owner, plan.job_id);
  if (job?.created_via !== manageBy) return null;
  await deliverableEnsure(db, user.owner, job);
  return { ok: true, id: job.id, plan_id: plan.id, automatic: true, roles: JSON.parse(job.roles), receipt: receiptFor(job, user.role),
    message: '이미 나눠 맡겼습니다(#' + job.id + '). ' + (contentNew(job.flow ? JSON.parse(job.flow) : null) ? '콘텐츠는 이음이 바로 나눕니다.' : '피클이 한 시간 안에 오지 않아 이음이 맡겼으니') + ' 다시 등록하지 마세요.' };
}
// 밤에 이음이 맡긴 업무의 첫 요청. 휴대폰은 아침에 울린다(worker/push.js). 업무 번호 → 맡긴 때
const manageQuiet = (db, owner) => manageSafe(async () => new Map((await all(db, `SELECT p.job_id AS id,m.at FROM ieum_manage m JOIN ieum_plan_request p ON p.owner=m.owner AND p.id=m.item_id
  WHERE m.owner=? AND m.scope='plan' AND m.kind='assign' AND m.at>?`, owner, stamp() - 86400)).map((r) => [r.id, r.at])), new Map());

// ── 피클 대신 마감 ──────────────────────────────────────────────
// 담당 결과가 모두 모였는데(순차 업무는 피클 차례) 피클이 2시간 안에 최종 보고를 하지 않으면, 정리 담당이 낸 결과 문서로 이음이 마감한다.
// 결과보고 문서가 없거나 피클 몫이거나 맡은 비서가 기한을 넘겼으면 연결된 비서에게 정리를 맡긴다(한 업무에 두 번까지). 낮(9~21시)에만 하고, 밤과 협업실을 쉰 시간은 뺀다.
// 예) 13:00 결과가 모두 모임 → 13:10 듀엣이 문서를 냄 → 15:10까지 피클이 안 옴 → 듀엣의 문서로 마감
const manageFinalWait = 7200;
const manageFinalMax = 20000; // 최종 보고 글의 한도(worker/index.js saveResult)
const manageStands = 2; // 한 업무에 정리 담당을 세우는 횟수
const manageCloses = 2; // 한 번 점검할 때 마감하는 업무 수. 마감은 조회가 많아 넘기는 업무 수(manageJobs)의 절반만 한다
const manageClosedBy = '이음 대신 마감'; // 최종 보고를 낸 곳(final_via)의 앞머리. 뒤에 ' · 듀엣 정리'가 붙는다
const manageFinalWhy = '피클이 2시간 안에 최종 보고하지 않음';
// 피클이 최종 보고할 차례가 된 때. 병렬 업무는 마지막 담당 결과가 온 때(닫았다 다시 열었으면 다시 연 때), 순차 업무는 피클 차례가 된 때
const manageFinalSince = (j) => `CASE WHEN ${j}.flow IS NULL THEN max(coalesce(${j}.auto_started,${j}.created_at),
    coalesce((SELECT max(w.at) FROM ieum_manage w WHERE w.owner=${j}.owner AND w.scope='job' AND w.item_id=${j}.id AND w.kind='wait'),0),
    coalesce((SELECT max(p.at) FROM ieum_progress p WHERE p.owner=${j}.owner AND p.scope='job' AND p.item_id=${j}.id AND p.stage='submitted'
      AND p.role IN (SELECT value FROM json_each(${j}.roles))),0))
  ELSE ${manageSince(j, "'pickle'")} END`;
// 피클의 최종 보고만 남은 업무인가. 콘텐츠와 기준 번호 이전 업무, 문제를 알려 멈춘 단계는 뺀다.
const manageFinalTurn = (j) => `${j}.automatic=1 AND ${j}.test_until IS NULL AND ${j}.closed_at IS NULL AND ${j}.final IS NULL AND json_array_length(${j}.roles)>0
  AND NOT EXISTS (SELECT 1 FROM ieum_job f WHERE f.owner=${j}.owner AND f.parent_id=${j}.id)
  AND json_extract(${j}.flow,'$.team.write') IS NULL AND NOT EXISTS (SELECT 1 FROM ieum_content c WHERE c.owner=${j}.owner AND c.job_id=${j}.id)
  AND CASE WHEN ${j}.flow IS NULL THEN NOT EXISTS (SELECT 1 FROM json_each(${j}.roles) r WHERE ${manageBlank(j, 'r.value')})
    ELSE json_extract(${j}.flow,'$.active')='pickle' AND NOT coalesce(json_extract(${j}.flow,'$.blocked'),0) END
  AND ${manageMine(j)}`;
// 다른 비서가 맡은 결과보고 문서가 그 상태(more)인가
const manageFinalDoc = (j, more) => `EXISTS (SELECT 1 FROM ieum_deliverable rd WHERE rd.owner=${j}.owner AND rd.job_id=${j}.id AND rd.role<>'pickle' AND ${reportFlag(j, 'rd')} AND ${more})`;
const manageFinalNote = (j, more) => `(SELECT count(*) FROM ieum_manage k WHERE k.owner=${j}.owner AND k.scope='job' AND k.item_id=${j}.id AND ${more})`;
// 지금 이음이 움직일 업무인가(쉰 시간과 밤은 읽은 뒤에 뺀다). 할 일이 없는 업무는 여기서 빠져 점검이 조회 한 번으로 끝난다.
// 문서가 와 있으면 → 온 지 2시간 뒤 마감(거절된 마감은 30분 뒤 다시) · 기한 안의 문서를 기다리면 → 그대로 둠 · 그 밖 → 정리 담당 세우기(두 번까지, 맡길 비서가 없었으면 그만둠)
const manageFinalDue = (j, now) => `${manageFinalTurn(j)} AND ${manageFinalSince(j)}+${manageFinalWait}<=${now}
  AND CASE WHEN ${manageFinalDoc(j, "rd.status IN ('submitted','confirmed')")}
      THEN ${manageFinalDoc(j, `rd.status IN ('submitted','confirmed') AND rd.updated_at+${manageFinalWait}<=${now}`)}
        AND ${manageFinalNote(j, `k.kind='stop' AND k.target IS NOT NULL AND k.at>${now}-${manageGap}`)}=0
    WHEN ${manageFinalDoc(j, `rd.status IN ${reportOpen} AND rd.eta>${now}`)} THEN 0
    ELSE ${manageFinalNote(j, "k.kind='stand'")}<${manageStands} AND ${manageFinalNote(j, "k.kind='stop' AND k.target IS NULL")}=0 END`;
// 그만두는 까닭을 남긴다. target이 없으면 정리를 맡길 비서가 없어 더 세우지 않는 것이고, 있으면 그 비서의 문서로 마감하려다 거절된 것이다.
const manageFinalStop = (db, job, target, reason, now) => run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,reason,event_key,at)
  SELECT j.owner,'job',j.id,'stop','pickle',?,'system',?,?,? FROM ieum_job j WHERE j.owner=? AND j.id=? AND j.final IS NULL AND j.closed_at IS NULL
  ON CONFLICT(owner,event_key) DO UPDATE SET reason=excluded.reason,at=excluded.at`,
target, reason, ['stop', 'job', job.id, target ? 'close' : 'stand'].join(':'), now, job.owner, job.id);
// 정리 담당 세우기. 켜져 있고 연결된 비서 가운데 불러도 답이 없던 비서, 앞서 세웠거나 기한을 넘긴 비서를 빼고 고른다. 업무에 참여한 비서가 먼저다.
// 결과보고 문서 칸의 담당을 바꾸고, 칸이 없으면 새로 더한다. 기록·업무의 목록·상태 줄을 한 번에 저장하고, 그사이 업무나 칸이 바뀌었으면 아무것도 바꾸지 않는다.
// 예) 듀엣이 기한을 넘김 → 뮤즈에게 맡김(기한은 지금부터 2시간) → 뮤즈도 넘김 → 제미나이에게 맡김 → 그 뒤에는 더 세우지 않음
async function manageStand(db, job, d, view, now) {
  const { owner } = job, past = JSON.parse(job.stands), out = [...past.flatMap((s) => [s.to, s.from]), d?.role].filter(Boolean);
  const able = workers.filter((r) => view.linked.includes(r) && !view.off.includes(r) && !view.silent.includes(r) && !out.includes(r) && manageServes(r, 'plan', view, now));
  const inside = able.filter((r) => JSON.parse(job.roles).includes(r)), allowed = inside.length ? inside : able;
  const spec = job.deliverables ? JSON.parse(job.deliverables) : [];
  // 보고서를 따로 맡긴 업무와 결과물 자리가 찬 업무에는 문서 칸을 더하지 않는다(worker/deliverables.js reportAdd). 내가 피클 대신 올려 둔 문서 칸도 바꾸지 않는다.
  const room = d ? deliverableOpen.includes(d.status) : spec.length < capabilityMax && !spec.some((x) => x.kind === 'doc');
  const pick = room && allowed.length ? capabilityPick('doc', { allowed, connected: allowed }) : null;
  if (!pick) {
    await manageFinalStop(db, job, null, room ? '정리를 맡길 비서가 없음' : '결과 문서를 맡길 자리가 없음', now);
    return false;
  }
  const at = d ? d.position : spec.length, key = ['stand', 'job', job.id, random()].join(':'), [noted, mark] = [manageNoted[0], manageNoted[1](owner, key)];
  spec[at] = d ? { ...spec[at], role: pick.role, fixed: false, fallback: pick.fallback, reason: pick.reason } : reportSpec(pick, false);
  const saved = await db.batch([
    // 그사이 끈 비서에게는 맡기지 않는다. 두 점검이 겹쳐도 목록이 읽은 그대로일 때만 적으므로 한 번만 남는다.
    q(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,reason,body,event_key,at)
      SELECT j.owner,'job',j.id,'stand','pickle',?,'system',?,?,?,? FROM ieum_job j WHERE j.owner=? AND j.id=? AND j.deliverables IS ? AND ${manageFinalTurn('j')}
        AND NOT EXISTS (SELECT 1 FROM ieum_role_switch s WHERE s.owner=j.owner AND s.role=? AND s.enabled=0)
        ${d?.id ? 'AND EXISTS (SELECT 1 FROM ieum_deliverable x WHERE x.owner=j.owner AND x.id=? AND x.role=? AND x.status=?)' : ''}`,
    pick.role, manageFinalWhy, JSON.stringify({ from: d && d.role !== 'pickle' ? d.role : null }), key, now, owner, job.id, job.deliverables, pick.role, ...(d?.id ? [d.id, d.role, d.status] : [])),
    q(db, `UPDATE ieum_job SET deliverables=? WHERE owner=? AND id=? AND ${noted} RETURNING id`, JSON.stringify(spec), owner, job.id, ...mark),
    deliverableRows(db, owner, 'id', job.id, now),
    q(db, `UPDATE ieum_deliverable SET role=?,status='requested',eta=?,updated_at=? WHERE owner=? AND job_id=? AND position=? AND ${noted}`, pick.role, now + reportWindow, now, owner, job.id, at, ...mark),
    // 기한을 넘긴 비서의 옛 요청 줄은 지운다. 그냥 두면 완료한 일로 세어진다.
    ...(d?.id && d.role !== 'pickle' ? [q(db, `DELETE FROM ieum_attention WHERE owner=? AND scope='job' AND item_id=? AND role=? AND kind='job' AND ref=? AND done IS NULL AND ${noted}`, owner, job.id, d.role, d.id, ...mark)] : []),
  ]);
  return saved[1].results.length > 0;
}
// 대신 마감. 피클이 쓰는 저장 길(save)을 그대로 써서 순차 업무의 단계도 함께 끝난다. 그사이 피클이 먼저 보고했으면 피클의 것이 남는다.
// 최종 보고 글은 알리는 한 줄과 그 비서가 쓴 원문이고(worker/vault.js vaultDoc), 길면 자르고 읽지 못하면 붙임 문서를 보라고만 적는다.
async function manageClose(env, job, d, now) {
  const db = env.DB, { owner } = job, who = roleNames[d.role], head = '피클이 2시간 안에 최종 보고를 하지 않아 이음이 ' + who + '의 결과 문서로 마감했습니다.\n\n';
  const said = ((d.file_id ? (await vaultDoc(env, owner, d))?.text : d.fallback_text) || '').trim(), room = manageFinalMax - head.length, more = '\n\n(뒤는 붙임 문서에 있습니다)';
  const text = head + (!said ? '내용은 붙임 문서를 보세요.' : said.length > room ? said.slice(0, room - more.length).replace(/[\ud800-\udbff]$/, '').trimEnd() + more : said);
  try {
    await save(db, { owner, role: 'pickle', system: manageClosedBy + ' · ' + who + ' 정리' }, { id: job.id, text, ...(job.version ? { version: job.version } : {}) }, true);
  } catch (e) {
    if (!(e instanceof Issue)) throw e;
    // 차례가 바뀌었거나 받을 수 없는 글이다. 30분 뒤에 다시 본다.
    await manageFinalStop(db, job, d.role, [...e.message].slice(0, 200).join(''), now);
    return false;
  }
  await run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,reason,event_key,at) VALUES(?,'job',?,'close','pickle',?,'system',?,?,?) ON CONFLICT DO NOTHING`,
    owner, job.id, d.role, manageFinalWhy, ['close', 'job', job.id].join(':'), now);
  return true;
}
// 때가 된 업무를 마감하거나 정리 담당을 세운다. used는 이번 점검에서 이미 넘긴 업무 수이고, 합쳐서 manageJobs건까지만 한다. 한 일의 수를 돌려준다.
async function manageFinals(env, owner, view, now, used = 0) {
  const db = env.DB;
  const rows = await all(db, `SELECT j.owner,j.id,j.roles,j.deliverables,json_extract(j.flow,'$.version') AS version,${deliverableStateSql('j')},${manageFinalSince('j')} AS since,
      (SELECT json_group_array(json_object('to',k.target,'from',json_extract(k.body,'$.from'))) FROM ieum_manage k WHERE k.owner=j.owner AND k.scope='job' AND k.item_id=j.id AND k.kind='stand') AS stands
    FROM ieum_job j WHERE j.owner=?1 AND ${manageFinalDue('j', '?2')} ORDER BY j.id LIMIT 20`, owner, now);
  let done = 0, closes = 0;
  for (const job of rows) {
    if (used + done >= manageJobs) break;
    const d = reportItem(job), theirs = !!d && d.role !== 'pickle';
    const waits = manageGaps(job, now, view, true), due = (from) => manageAfter(from, manageFinalWait, waits) <= now;
    if (theirs && ['submitted', 'confirmed'].includes(d.status)) {
      // 문서가 온 때와 피클 차례가 된 때 가운데 늦은 쪽부터 센다.
      if (closes < manageCloses && due(Math.max(job.since, d.updated_at)) && (await manageClose(env, job, d, now))) {
        closes++;
        done++;
      }
    } else if (theirs && reportWaiting(job)) {
      // 기한이 아직 적히지 않은 문서는 지금부터 기한을 센다(worker/deliverables.js reportStart).
      await reportStart(db, owner, job.id, true);
    } else if (due(job.since) && (await manageStand(db, job, d, view, now))) done++;
  }
  return done;
}
// 이음이 마감한 업무에 피클이 뒤늦게 보낸 최종 보고에 하는 답. 오류로 답하면 피클이 되풀이하므로 정상으로 알린다. 이음이 마감한 업무가 아니면 null
async function manageClosed(db, user, id) {
  if (user.role !== 'pickle' || !Number.isSafeInteger(id)) return null;
  const job = await first(db, 'SELECT id FROM ieum_job WHERE owner=? AND id=? AND final IS NOT NULL AND substr(final_via,1,?)=?', user.owner, id, manageClosedBy.length, manageClosedBy);
  return job && { ok: true, id: job.id, closed: true, message: '이미 이음이 마감했습니다(#' + job.id + '). 다시 보고하지 마세요.' };
}

// ── 점검 ──────────────────────────────────────────────────────
// 마지막으로 살펴본 때. 서버의 기억에만 두고, 겹쳐도 위의 열쇠가 막는다.
const manageLast = new WeakMap();
const manageMark = (db) => manageLast.get(db) || manageLast.set(db, new Map()).get(db);
// 한 협업실의 늦은 일을 챙긴다. 늦은 것도, 대신 마감할 업무도 없으면 조회 한 번으로 끝난다.
// 다시 부르는 일과 묻는 일은 때가 된 것을 모두 모아 한 번에 저장해, 휴대폰이 5분마다 나뉘어 울리지 않게 한다. 넘기는 일은 업무 manageJobs건까지, 한 업무에서 늦은 비서는 함께 넘긴다.
// 낮에는 물은 지 2시간이 지난 답 없는 물음도 같은 조회로 읽어(asked) 권한 비서에게 넘긴다.
async function manageStep(env, owner) {
  const db = env.DB, now = stamp(), day = manageDay(now);
  manageMark(db).set(owner, now);
  return manageSafe(async () => {
    const rows = await all(db, `SELECT (SELECT count(*) FROM ieum_manage WHERE owner=?1 AND kind='start') AS starts,
        EXISTS (SELECT 1 FROM ieum_plan_request p WHERE p.owner=?1 AND ${managePlans('p', '?2')}) AS plans,
        EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=?1 AND ${manageFinalDue('j', '?2')}) AS finals,x.* FROM (SELECT 1) LEFT JOIN
      (SELECT x.*,${manageTraces('x')},${day ? manageAsked('x') : 'NULL'} AS asked FROM (${manageOpen('j.owner=?1')}) x
        WHERE (${manageOverdue('x', '?2')})${day ? ` OR ${manageAskRipe('x', '?2')}` : ''} ORDER BY x.since LIMIT 50) x`, owner, now);
    if (rows[0].starts < 2) {
      await manageStart(db, owner);
      return 0;
    }
    // 피클 대신 마감하는 일은 낮에만 한다.
    const finals = !!rows[0].finals && day;
    if ((!rows[0].id && !rows[0].plans && !finals) || (await roomPause(db, owner))) return 0;
    const { policy } = await autoSettings(db, owner);
    if (!manageOn(policy)) return 0;
    // 물음 넘기기를 껐으면 답 없는 물음은 그대로 둔다. 그것뿐이면 더 읽지 않는다.
    const askOn = manageAskOn(policy), due = (rows[0].id ? rows : []).filter((r) => r.asked === null || askOn);
    if (!due.length && !rows[0].plans && !finals) return 0;
    const view = await manageView(db, env, owner, policy);
    if (manageRests(view, now)) return 0;
    view.linked = await deliverableReach(db, owner);
    let done = rows[0].plans && (await manageAssign(env, owner, view)) ? 1 : 0;
    const late = due.map((job) => {
      const away = view.off.includes(job.role), cloud = job.role === 'dots' && view.cloud;
      return { job, away, cloud, ripe: away || (cloud ? view.cloud_rests > now || now >= manageAfter(job.since, job.staged ? Math.min(manageCloudWait, job.delay) : manageCloudWait, view.waits) : manageRipe(job, now, view)) };
    });
    const ripe = late.filter((x) => x.ripe), facts = ripe.length ? await manageFacts(db, owner, ripe.map((x) => x.job.id)) : new Map();
    const calls = [], asks = [], stale = [], handed = new Set();
    for (const { job, away, cloud, ripe } of late) {
      // 글을 올려 두고 제출만 안 했으면 부르거나 넘기지 않고 그 글로 이어 간다.
      if (job.staged === job.role && !away && (await contentHandIn(db, owner, job))) {
        done++;
        continue;
      }
      const known = ripe && facts.get(job.id), pick = known && manageChoose(view, known, job.role);
      // 답 없는 물음: 낮 2시간이 지났고 권할 비서가 물을 때와 같을 때만 넘긴다. 아니면 그대로 둔다.
      const asked = job.asked ? JSON.parse(job.asked) : null;
      const over = !!asked && manageAskAt(asked.at, view.waits) <= now;
      const quiet = over && !!pick?.mode && manageAskAuto.includes(pick.cause) && pick.to === asked.to;
      if (asked && !quiet && (!pick || pick.ask)) {
        // 2시간이 지났는데 권할 비서나 까닭이 그사이 바뀌었으면 물음을 지금 것으로 고친다. 그 비서가 다시 일하는 중이면(pick 없음) 그대로 둔다.
        if (over && pick) stale.push({ job, pick });
        continue;
      }
      if (pick && !pick.mine) {
        // 앞 담당의 글이 늦게라도 와 있으면 또 다른 비서를 부르지 않고 그 글을 쓴다.
        const came = manageCame(known.past, job.role), kept = came?.kind === 'hand' && (await manageKept(db, owner, came));
        if (kept && (await manageUndo(db, owner, came.id, 'system')).ok) {
          done++;
          continue;
        }
      }
      if (pick && (!pick.ask || quiet)) {
        if (!handed.has(job.id) && handed.size >= manageJobs) continue;
        const [cause, reason] = quiet ? ['quiet', '낮 2시간 동안 답이 없음'] : away ? ['off', '비서가 꺼져 있음'] : cloud && view.cloud_rests > now ? ['quota', '오늘 무료 사용량을 다 씀'] : ['late', '제때 결과가 오지 않음'];
        if (!(await manageHand(db, { owner, job: known.job, from: job.role, to: pick.to, mode: pick.mode, n: pick.n, reason, cause })).ok) continue;
        done++;
        handed.add(job.id);
        // 같은 업무에 늦은 비서가 더 있으면 바뀐 담당으로 다시 읽어 이어서 넘긴다.
        if (ripe && late.some((x) => x.ripe && x.job.id === job.id && x.job !== job)) facts.set(job.id, (await manageFacts(db, owner, [job.id])).get(job.id));
        continue;
      }
      // 부를 길이 없으면 나를 불러야 하므로 낮까지 기다린다.
      if (!away && !cloud && manageDue(job, now, view)) {
        if (manageReach(job.role, view).ok || manageDay(now)) calls.push(job);
      } else if (pick && manageDay(now)) asks.push({ job, pick });
    }
    const called = await manageNudge(db, { owner, jobs: calls, reason: '제때 결과가 오지 않음' }), asked = await manageAsk(db, owner, asks);
    await manageAskHand(db, owner, asked, askOn);
    await manageAskFresh(db, owner, stale);
    await manageAskOpen(db, owner, called.filter((j) => !manageReach(j.role, view).ok));
    if (finals) done += await manageFinals(env, owner, view, now, handed.size);
    return done + called.length + asked.length;
  }, 0);
}
// 요청 뒤: 한 협업실을 60초에 한 번만 본다. 5분 점검이 없는 설치본(ChatGPT Sites)은 이 길로만 챙긴다.
async function manageTick(env, owner) {
  if (!env.DB || stamp() - (manageMark(env.DB).get(owner) ?? 0) < 60) return;
  await shareSweep(env, owner).catch(() => console.warn('Shared pieces will be checked again'));
  await refineSweep(env, owner).catch(() => console.warn('Briefs will be checked again'));
  await manageStep(env, owner).catch(() => console.warn('Late work will be checked again'));
}
// 5분 점검: 늦은 일이나 나누지 않은 배정 요청, 낮에는 대신 마감할 업무나 답 없는 물음이 있거나 기준 번호가 아직 없는 협업실 가운데 한 곳. 여러 곳이면 돌아가며 본다. 다시 부른 때만 요청을 새로 보낸다.
async function manageCron(env) {
  const now = stamp();
  await manageSafe(() => shareCron(env), null);
  await manageSafe(() => refineCron(env), null);
  const rooms = await manageSafe(() => all(env.DB, `SELECT x.owner FROM (${manageOpen('1')}) x WHERE (${manageOverdue('x', '?1')})${manageDay(now) ? ` OR ${manageAskRipe('x', '?1')}` : ''}
    UNION SELECT p.owner FROM ieum_plan_request p WHERE ${managePlans('p', '?1')}
    ${manageDay(now) ? `UNION SELECT j.owner FROM ieum_job j WHERE ${manageFinalDue('j', '?1')}` : ''}
    UNION SELECT j.owner FROM ieum_job j WHERE NOT EXISTS (SELECT 1 FROM ieum_manage b WHERE b.owner=j.owner AND b.scope='job' AND b.kind='start') ORDER BY 1`, now), []);
  if (!rooms.length) return;
  const { owner } = rooms[Math.floor(now / 300) % rooms.length];
  if (await manageStep(env, owner)) await pumpLive(env, owner, true);
}

// ── 쉰 구간 ────────────────────────────────────────────────────
// 협업실을 쉰 구간(worker/pause.js)과 업무를 닫아 둔 구간(worker/care.js). 늦은 시간에서 뺀다.
const manageWait = (db, owner, from, to, job = 0) => manageSafe(() => run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,actor,body,event_key,at) VALUES(?,?,?,'wait','owner',?,?,?)
  ON CONFLICT(owner,event_key) DO UPDATE SET body=excluded.body,at=excluded.at`,
owner, job ? 'job' : 'room', job, JSON.stringify({ from, to }), ['wait', job || 'room', from].join(':'), to), null);

// ── 화면 ──────────────────────────────────────────────────────
// 챙기는 업무의 번호들. 업무함의 단추와 휴대폰 알림이 옛 업무와 갈린다(worker/care.js).
async function manageCare(db, owner, ids) {
  if (!ids.length || !manageOn((await autoSettings(db, owner)).policy)) return new Set();
  const [rows, cloud, lane] = await Promise.all([
    manageSafe(() => all(db, `SELECT j.id,w.value AS role,EXISTS (SELECT 1 FROM ieum_manage k WHERE k.owner=j.owner AND k.scope='job' AND k.item_id=j.id AND k.kind='ask' AND k.role=w.value AND k.undone_at IS NULL) AS asked FROM ieum_job j, json_each(j.roles) w WHERE j.owner=? AND j.id IN (SELECT value FROM json_each(?))
      AND ${manageWaits('j', 'w.value')} AND ${manageMine('j')}`, owner, JSON.stringify(ids)), []),
    dotsCloudRow(db, owner), runnerRow(db, owner, 'dots'),
  ]);
  // 서버가 돌리는 닷츠만 남은 업무는 다시 부를 비서가 없다. 넘길지 묻고 있으면 늦음 알림이 겹치지 않게 챙기는 업무로 본다.
  return new Set(rows.filter((r) => r.role !== 'dots' || r.asked || !manageCloud(cloud, lane)).map((r) => r.id));
}
// 업무함의 '이음이 챙긴 일'(worker/manager.js → ui/care.js)
// 나에게 묻는 것(ask)은 모두, 다시 부른 것과 넘긴 것은 지난 7일에서 최근 세 줄. record는 기록 번호로, 되돌리기와 계속 기다리기에 쓴다.
// 넘긴 비서를 부른 줄은 접는다. waiting 아직 그 비서를 기다림 · undo 지금 되돌릴 수 있음 · undone 되돌린 것
// late 넘긴 뒤 옛 담당의 글이 늦게 옴(said 앞부분, at은 온 때). 되돌리면 그 글을 쓴다 · used 그렇게 쓴 것
// 이음이 대신 나눠 맡긴 것(assign)도 함께 섞고, 맡기지 못한 배정 요청은 묻는 줄(ask)로 plan에 배정 번호를 담는다.
// 피클이 오지 않아 정리를 맡긴 것(stand)과 대신 마감한 것(close)도 최근 세 줄에 섞는다. role은 pickle, target은 정리한 비서다.
async function manageRecent(db, owner) {
  const line = `SELECT m.id AS record,m.item_id AS id,j.title,m.kind,m.role,m.target,m.actor,m.reason,m.body,m.undone_at`, since = stamp() - 7 * 86400;
  const from = `FROM ieum_manage m JOIN ieum_job j ON j.owner=m.owner AND j.id=m.item_id WHERE m.owner=? AND m.scope='job'`;
  return manageSafe(async () => {
    const late = (what) => `(SELECT ${what} FROM ieum_manage k WHERE k.owner=m.owner AND ${manageLateOf('m.id')})`;
    const [asks, lines, plans] = await Promise.all([
      all(db, `${line},m.at,1 AS count,1 AS waiting ${from} AND m.kind='ask' AND m.undone_at IS NULL AND ${manageWaits('j', 'm.role')} AND m.at>=${manageSince('j', 'm.role')} ORDER BY m.at LIMIT 20`, owner),
      all(db, `${line},max(max(m.at),coalesce(${late('max(k.at)')},0)) AS at,count(*) AS count,${manageWaits('j', 'm.role')} AS waiting,
        CASE m.kind WHEN 'hand' THEN ${late("json_object('text',substr(json_extract(k.body,'$.text'),1,200),'at',max(k.at))")} END AS late ${from} AND m.kind IN ('nudge','hand','stand','close') AND m.at>?
        AND (m.kind<>'nudge' OR NOT EXISTS (SELECT 1 FROM ieum_manage h WHERE h.owner=m.owner AND h.scope='job' AND h.item_id=m.item_id AND h.kind='hand' AND h.role=m.role AND h.id>m.id))
        GROUP BY m.kind,m.item_id,m.role,CASE WHEN m.kind<>'nudge' THEN m.id END ORDER BY 11 DESC,1 DESC LIMIT 3`, owner, since),
      all(db, `SELECT m.id AS record,m.kind,p.id AS plan,p.job_id AS id,p.title,m.actor,m.body,m.at FROM ieum_manage m JOIN ieum_plan_request p ON p.owner=m.owner AND p.id=m.item_id
        WHERE m.owner=? AND m.scope='plan' AND ((m.kind='assign' AND m.at>?) OR (m.kind='ask' AND p.job_id IS NULL AND p.cancelled_at IS NULL)) ORDER BY m.kind='ask' DESC,m.at DESC,m.id DESC LIMIT 20`, owner, since),
    ]);
    const given = plans.map(({ body, id, plan, ...r }) => ({ ...r, ...(r.kind === 'ask' ? { plan } : { id }), ...JSON.parse(body) }));
    // 답이 없으면 이음이 넘기는 때(auto_at). 이음이 물었고 권한 비서가 있는 물음에만 적는다. 설정을 껐으면 적지 않는다.
    const soon = (r) => { const b = JSON.parse(r.body || '{}'); return r.actor === 'system' && !!r.target && b.auto === 1 && manageAskAuto.includes(b.why); };
    const waits = asks.some(soon) && manageAskOn((await autoSettings(db, owner)).policy)
      ? (await all(db, "SELECT body FROM ieum_manage WHERE owner=? AND scope='room' AND kind='wait'", owner)).map((w) => JSON.parse(w.body)) : null;
    const handed = lines.filter((r) => r.kind === 'hand' && r.undone_at === null);
    const jobs = handed.length ? await all(db, `SELECT j.*,${deliverableStateSql('j')} FROM ieum_job j WHERE j.owner=? AND j.id IN (SELECT value FROM json_each(?))`, owner, JSON.stringify(handed.map((r) => r.id))) : [];
    const shown = [...asks, ...lines].map(({ body, undone_at, target, waiting, reason, late, ...r }) => {
      const why = JSON.parse(body || '{}'), came = undone_at === null && late ? JSON.parse(late) : null;
      return { ...r, waiting: !!waiting, ...(r.actor === 'pickle' && reason && r.kind !== 'ask' ? { reason: [...reason].slice(0, 60).join('') } : {}), ...(r.kind === 'nudge' ? {} : { target }),
        ...(r.kind === 'ask' ? { why: why.why, ...(waits && soon({ ...r, target, body }) ? { auto_at: manageAskAt(r.at, waits) } : {}) } : {}),
        ...(r.kind === 'hand' ? { why: why.cause, undo: handed.some((h) => h.record === r.record) && manageBack(jobs.find((j) => j.id === r.id), { target, undone_at, body }), ...(undone_at === null ? {} : { undone: true, ...(why.used ? { used: true } : {}) }),
          ...(came?.at ? { late: true, said: [...came.text.replace(/\s+/g, ' ')].slice(0, 40).join('') } : {}) } : {}) };
    });
    const recent = [...shown.slice(asks.length), ...given.filter((r) => r.kind === 'assign')].sort((a, b) => b.at - a.at || b.record - a.record).slice(0, 3);
    return [...given.filter((r) => r.kind === 'ask'), ...shown.slice(0, asks.length), ...recent];
  }, []);
}
// 피클에게 보여 줄 늦은 일, 오래된 것부터 최대 다섯 건(worker/automation.js, ui/care.js). 할 일 수에는 넣지 않는다. 이음도 때가 되면 스스로 챙긴다.
// 예) { id: 41, title: '안내문', role: 'muse', since: 맡은 때, minutes: 120, nudges: 1, last_seen, why: 'called', note: '뮤즈 · 마지막 접속 오늘 09:14 · 불렀지만 아직 답이 없음' }
async function manageList(db, owner) {
  const rows = (await manageLateRows(db, owner)).slice(0, 5), signs = rows.length ? await careSigns(db, owner, rows) : [];
  return rows.map(({ id, title, role, since, delay, nudges }, i) => {
    const { last_seen = null, why = 'unknown', note = null } = signs[i] ?? {};
    return { id, title, role, since, minutes: delay / 60, nudges, last_seen, why, note };
  });
}
// 피클을 깨울 늦은 단계, 업무마다 하나(worker/live.js): { id, since 그 단계를 맡은 때, at 늦어진 때 }
// 챙기기를 껐으면 없다. 이음이 이미 나에게 물은 단계(내가 고른 담당 등)도 뺀다. 그때부터는 내가 정할 일이다.
async function manageLateSignals(db, owner) {
  const rows = (await manageLateRows(db, owner)).filter((r) => !r.asked);
  if (!rows.length || !manageOn((await autoSettings(db, owner)).policy)) return [];
  return [...new Map(rows.map((r) => [r.id, { id: r.id, since: r.since, at: r.since + r.call }])).values()];
}
// 지금 늦은 단계(최대 20건). REST 조회의 늦은 업무 수(worker/rest-poll.js)도 이것으로 센다.
async function manageLateRows(db, owner) {
  return manageSafe(async () => {
    const now = stamp(), rows = await all(db, `SELECT x.*,${manageNudges('x', 'count(*)')} AS nudges,
      EXISTS (SELECT 1 FROM ieum_manage k WHERE k.owner=x.owner AND k.scope='job' AND k.item_id=x.id AND k.kind='ask' AND k.actor='system' AND k.role=x.role AND k.at>=x.since) AS asked
      FROM (${manageOpen('j.owner=?1')}) x WHERE x.since+x.call<=?2 ORDER BY x.since,x.id LIMIT 20`, owner, now);
    if (!rows.length) return [];
    const waits = (await all(db, "SELECT body FROM ieum_manage WHERE owner=? AND scope='room' AND kind='wait'", owner)).map((r) => JSON.parse(r.body));
    return rows.filter((r) => manageAfter(r.since, r.call, waits) <= now);
  }, []);
}
// ── 기한 알림 ──────────────────────────────────────────────────
// 기다리는 비서마다 한 줄(업무 번호 순, 50줄까지): { id, role, since 맡은 때, due 이때까지 기다림(처음 다시 부르는 때), hand 넘기는 때, ask 넘기기 전에 나에게 먼저 묻는가 }
// 화면이 업무와 작업실에 ‘15:00까지’를 적는 데 쓴다(ui/app.js). 저장하지 않고 그때그때 센다. 챙기기를 껐거나 이음이 챙기지 않는 업무는 줄이 없다.
// 서버가 돌리는 닷츠는 다시 부르지 않으므로 기다리는 때와 넘기는 때가 같다(90분).
// 예) 13:00에 내가 고른 닷츠가 맡음(120분) → { due: 15:00, hand: 16:30, ask: true }
async function manageTerms(env, { owner }) {
  const db = env.DB, { policy } = await autoSettings(db, owner);
  const rows = manageOn(policy) ? await manageSafe(() => all(db, `SELECT x.*,${manageTraces('x')},(SELECT json_extract(r.flow,'$.refine.until') FROM ieum_job r WHERE r.id=x.id) AS refining FROM (${manageOpen('j.owner=?')}) x ORDER BY x.id,x.role LIMIT 50`, owner), []) : [];
  if (!rows.length) return { ok: true, terms: [] };
  const now = stamp(), [view, facts] = await Promise.all([manageView(db, env, owner, policy), manageFacts(db, owner, rows.map((r) => r.id))]);
  view.linked = await deliverableReach(db, owner);
  return { ok: true, terms: rows.map((job) => {
    // 지시를 다듬는 중이면 넘기지 않고, 그때까지 안 오면 적은 말 그대로 시작한다(worker/refine.js)
    if (job.refining) return { id: job.id, role: job.role, since: job.since, due: job.refining, hand: 0, ask: false };
    const clock = manageClock(job, now, view), cloud = job.role === 'dots' && view.cloud;
    const alone = cloud ? manageAfter(job.since, job.staged ? Math.min(manageCloudWait, job.delay) : manageCloudWait, view.waits) : null;
    const known = facts.get(job.id), pick = known ? manageChoose(view, known, job.role) : null;
    // 세 단계의 콘텐츠에만 적는다: open 맡은 비서가 업무를 열었음 · to 아직 안 열었고 이을 비서가 있으면 넘겨받을 비서
    const open = job.brisk && manageMoved(job) > job.since, to = job.brisk && !open && !pick?.ask && manageSpare(job.role, view) ? pick?.to : null;
    return { id: job.id, role: job.role, since: job.since, due: alone ?? clock.nudges[0], hand: alone ?? clock.hand, ask: !!pick?.ask, ...(to ? { to } : {}), ...(open ? { open } : {}) };
  }) };
}
// 목적격 조사. 예) 듀엣을 · 뮤즈를
const manageWhom = (role) => roleNames[role] + (topicMark(roleNames[role]) === '은' ? '을' : '를');
// 내가 앱을 열어야 하는 비서면 그렇게 알린다.
const manageOpenApp = (list, view) => {
  const alone = list.filter((r) => !['server', 'pc', 'app'].includes(manageReach(r, view).way));
  return alone.length ? ' ' + alone.map((r) => roleNames[r]).join('·') + ' 앱은 직접 열어 “이음 업무 확인해줘”라고 보내세요.' : '';
};
const manageRows = (db, owner, id) => manageSafe(() => all(db, `SELECT x.*,${manageTraces('x')} FROM (${manageOpen('j.owner=? AND j.id=?')}) x`, owner, id), []);
// 내 단추와 피클의 지시. id는 업무 번호이고, 되돌리기와 계속 기다리기만 기록 번호다.
// { action:'nudge', id, target? } 다시 부르기(target을 비우면 기다리는 비서 모두) · { action:'hand', id, target?, to? } 넘기기(target 늦은 비서, to 새 담당. 비우면 이음이 고름)
// { action:'undo', id } 되돌리기 · { action:'wait', id } 계속 기다리기. 피클은 앞의 둘만 최종 보고 도구(worker/deliverables.js saveFinal)로 보낸다.
// text는 까닭이고 기록에 남는다. version을 적으면 그 단계일 때만 한다.
const manageOrdersGiven = { nudge: [manageRecall, 'target', 'text', 'version'], hand: [manageGive, 'target', 'to', 'text', 'version'] };
const manageActions = { ...manageOrdersGiven, undo: [manageTakeBack], wait: [manageKeepOn] };
async function manageAction(env, user, data) {
  ensure(['owner', 'pickle'].includes(user.role), 403, '늦은 비서를 부르고 넘기는 것은 피클과 사용자만 할 수 있습니다.');
  ensure(!isLegacyPickleBrowser(user), 403, '이 피클 브라우저는 읽기만 할 수 있습니다. 협업 운영의 비서 연결에서 피클을 다시 연결하세요.');
  // { action:'terms' } 기한 알림. 나만 읽고, 바꾸는 것이 없다.
  if (user.role === 'owner' && data?.action === 'terms' && Object.keys(data).length === 1) return manageTerms(env, user);
  const known = user.role === 'owner' ? manageActions : manageOrdersGiven;
  const [act, ...more] = (typeof data?.action === 'string' && Object.hasOwn(known, data.action) && known[data.action]) || [];
  ensure(act && Object.keys(data).every((k) => ['id', 'action', ...more].includes(k)) && Number.isSafeInteger(data.id) && data.id > 0 &&
    [data.target, data.to].every((r) => r === undefined || workers.includes(r)) && (data.version === undefined || Number.isSafeInteger(data.version)), 400, '요청 형식을 확인하세요.');
  const text = data.text === undefined ? null : valid(data.text, 1000, '까닭(text)');
  if (data.action !== 'wait') await ensureRoomRuns(env.DB, user.owner);
  if (data.version !== undefined) {
    const now = await first(env.DB, "SELECT json_extract(flow,'$.version') AS version FROM ieum_job WHERE owner=? AND id=?", user.owner, data.id);
    ensure(!now?.version || now.version === data.version, 409, sorryStale);
  }
  const out = await act(env, user, { ...data, text });
  if (data.action !== 'wait') env.liveOwner = user.owner;
  return out;
}
async function manageRecall(env, { owner, role: actor }, { id, target, text }) {
  const db = env.DB, late = (await manageRows(db, owner, id)).filter((r) => !target || r.role === target), view = late.length ? await manageView(db, env, owner) : null;
  const mine = late.filter((r) => !view.off.includes(r.role) && !(r.role === 'dots' && view.cloud));
  ensure(mine.length, 409, '지금 다시 부를 비서가 없습니다. 새로고침하세요.');
  const ready = mine.filter((r) => !(r.nudged_at > stamp() - 600));
  ensure(ready.length, 409, '조금 전에 불렀습니다. 10분 뒤에 다시 부르세요.');
  const done = (await manageNudge(db, { owner, jobs: ready, actor, reason: text })).map((j) => j.role);
  ensure(done.length, 409, sorryStale);
  return { ok: true, roles: done, message: done.map(manageWhom).join(', ') + ' 다시 불렀습니다.' + manageOpenApp(done, view) };
}
async function manageGive(env, { owner, role: actor }, { id, target, to, text }) {
  const db = env.DB, late = (await manageRows(db, owner, id)).filter((r) => !target || r.role === target);
  ensure(late.length, 409, '지금 넘길 일이 없습니다. 새로고침하세요.');
  ensure(late.length === 1, 400, '누구의 일을 넘길지 고르세요(target). 기다리는 비서: ' + late.map((r) => roleNames[r.role] + '(' + r.role + ')').join('·'));
  const from = late[0].role;
  ensure(to !== from, 400, '지금 담당과 다른 비서를 고르세요.');
  const [view, facts] = await Promise.all([manageView(db, env, owner), manageFacts(db, owner, [id])]), found = facts.get(id), { job } = found;
  view.linked = await deliverableReach(db, owner);
  const pick = manageChoose(view, found, from), want = to ?? (pick.mode ? null : pick.to);
  ensure(want || pick.mode, 409, '대신 맡을 비서가 없습니다. 다른 비서를 연결하거나 켠 뒤 다시 누르세요.');
  let { mode } = pick;
  if (want) {
    await ensureRolesOn(db, owner, [want]);
    ensure(manageReady(want, view) || view.linked.includes(want), 409, roleNames[want] + topicMark(roleNames[want]) + ' 아직 연결되지 않았습니다. 협업 운영에서 먼저 연결하세요.');
    ensure(manageServes(want, manageStage(job.flow && JSON.parse(job.flow), from), view), 409, '이음 서버가 돌리는 닷츠는 검증만 맡습니다. 다른 비서를 고르세요.');
    // 고른 비서 한 명만 놓고 같은 규칙으로 방법을 정한다. 이미 낸 비서이거나 글쓴이가 자기 글을 검수하게 되면 막힌다.
    const only = managePick({ ...view, silent: [], reach: { ...view.reach, [want]: 'app' } }, { job, from, order: [want] });
    ensure(only.mode && only.to === want, 409, roleNames[want] + '에게는 넘길 수 없습니다. 이미 이 업무의 다른 단계를 맡고 있습니다. 다른 비서를 고르세요.');
    mode = only.mode;
  }
  if (actor === 'pickle' && !view.off.includes(from)) {
    // 내가 정한 것은 피클도 바꾸지 못한다. 직접 고른 담당이면 나에게 묻고, 계속 기다리기로 했으면 그대로 둔다.
    ensure(!(await first(db, `SELECT 1 AS y WHERE ${manageHeld}`, owner, id, from)), 409, '사용자가 ' + manageWhom(from) + ' 계속 기다리기로 정했습니다. 바꿔야 하면 사용자에게 물어보세요.');
    if (pick.mine) {
      const to = want ?? pick.to, day = manageDay();
      const asked = await manageAsk(db, owner, [{ job: late[0], pick: { to, ask: text ?? '피클이 넘기자고 함', cause: 'mine' } }], 'pickle');
      if (day) await manageAskHand(db, owner, asked);
      return { ok: true, asked: true, from, to, message: '사용자가 직접 고른 담당이라 바꾸지 않고 ' + roleNames[to] + '에게 넘길지 업무함에 물었습니다. 답이 올 때까지 다시 보내지 마세요.' };
    }
  }
  const done = await manageHand(db, { owner, job, from, to: want ?? pick.to, mode, actor, reason: text, cause: actor, n: pick.n, chosen: actor === 'owner' && !!to });
  ensure(done.ok, 409, sorryStale);
  return { ok: true, record: done.id, from, to: done.to, version: done.version, active: done.active,
    message: done.to ? roleNames[done.to] + '에게 넘겼습니다.' + manageOpenApp([done.to], view) : roleNames[from] + topicMark(roleNames[from]) + ' 빼고 다음 단계로 넘겼습니다.' };
}
async function manageTakeBack(env, { owner }, { id }) {
  const db = env.DB, hand = await manageSafe(() => first(db, "SELECT id,role,body FROM ieum_manage WHERE owner=? AND id=? AND kind='hand'", owner, id), null);
  // 늦게 온 글을 쓰면 다시 부르지 않으므로 꺼진 비서의 글이어도 된다.
  if (hand && !(await manageKept(db, owner, hand))) await ensureRolesOn(db, owner, [hand.role]);
  const done = hand && await manageUndo(db, owner, id);
  ensure(done?.ok, 409, '되돌릴 수 없습니다. 새 담당이 이미 냈거나 그 뒤로 업무가 바뀌었습니다.');
  if (done.used) return { ok: true, version: done.version, used: true, message: roleNames[hand.role] + (topicMark(roleNames[hand.role]) === '은' ? '이' : '가') + ' 늦게 보낸 글을 썼습니다. 다시 부르지 않습니다.' };
  return { ok: true, version: done.version, message: roleNames[hand.role] + '에게 되돌렸습니다.' + manageOpenApp([hand.role], await manageView(db, env, owner)) };
}
async function manageKeepOn(env, { owner }, { id }) {
  // 그 비서가 아직 그 단계를 맡고 있을 때만 적는다. 그사이 넘어갔으면 기다린다고 답하지 않는다.
  const saved = await manageSafe(() => first(env.DB, `UPDATE ieum_manage SET undone_at=?1 WHERE owner=?2 AND id=?3 AND undone_at IS NULL AND id IN (SELECT k.id FROM ieum_manage k
    JOIN ieum_job j ON j.owner=k.owner AND j.id=k.item_id WHERE k.owner=?2 AND k.id=?3 AND k.scope='job' AND k.kind='ask' AND ${manageWaits('j', 'k.role')} AND k.at>=${manageSince('j', 'k.role')}) RETURNING role`,
  stamp(), owner, id), null);
  if (!saved) {
    const ask = await manageSafe(() => first(env.DB, "SELECT undone_at FROM ieum_manage WHERE owner=? AND id=? AND kind='ask'", owner, id), null);
    throw new Issue(409, ask && ask.undone_at === null ? '이미 넘어갔거나 결과가 온 단계입니다. 새로고침하세요.' : '이미 정한 물음입니다. 새로고침하세요.');
  }
  return { ok: true, message: manageWhom(saved.role) + ' 계속 기다립니다.' };
}
