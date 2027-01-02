// 지시 다듬기: 내가 적은 짧은 지시를 비서 하나가 상세한 작업 지시서로 바꾸고, 만드는 비서는 그 지시서로 일한다.
//   맡김 → 지금 바로 부를 수 있는 비서 한 명이 지시서를 씀 → 같은 업무가 그 지시서로 본 작업을 시작
// 업무는 처음부터 하나다. 다듬는 동안은 그 비서 한 명짜리 차례 업무이고, 시작하면 바뀔 모습을 flow.refine에 적어 둔다. 따로 둔 표는 없다.
//   refine: { by 쓰는 비서, until 기다리는 끝, next 바뀔 모습 { roles, flow, tasks, made, automatic, dispatch } 또는 plan 담당을 정하지 않은 일 { roles 후보, locked, report, delay, dispatch } }
// 지시서는 내가 한 말 뒤에 붙인다(shared/brief.js). 내 말은 지우거나 바꾸지 않는다.
// 멈추지 않는다: 15분 안에 오지 않거나, 못 한다고 하거나, 내가 기다리지 않겠다고 하면 적은 말 그대로 시작한다.
const refineWait = 900;
const refineMin = 200; // 이보다 짧으면 지시서가 아니다
const refineMax = 6000;
const refineOrder = ['duet', 'gemini', 'dots', 'grok']; // 뮤즈는 게재만, 피클은 사용량을 아끼려고 부르지 않는다
const refineHelp = ' source 끝의 [작업 지시서]를 그대로 따르고, 내기 전에 [잘됐는지]를 하나씩 확인해 아닌 것은 고치세요. 지시서가 사용자가 한 말과 다르면 사용자가 한 말이 먼저입니다. [짐작한 것]은 사실로 적지 마세요.';

// 지금 바로 부를 수 있는 비서 하나. 메인이 피클이 아니면 메인부터, 혼자 만들 비서는 뒤로. 없으면 null(다듬지 않고 맡긴다)
async function refineSeat(db, owner, makers, source) {
  if ([...source].length > 20000 - refineMax - 100) return null;
  const now = stamp(), [view, main] = await Promise.all([manageView(db, null, owner), mainRole(db, owner)]);
  if (await roomPause(db, owner)) return null;
  const near = (r) => ['pc', 'server'].includes(view.reach[r]) || (view.reach[r] === 'app' && (view.seen[r] || 0) > now - 600);
  const alone = (r) => Number(makers.length === 1 && makers[0] === r);
  return refineOrder.filter((r) => !view.off.includes(r) && !view.silent.includes(r) && near(r))
    .sort((a, b) => alone(a) - alone(b) || Number(b === main) - Number(a === main) || Number(view.reach[a] === 'app') - Number(view.reach[b] === 'app') || refineOrder.indexOf(a) - refineOrder.indexOf(b))[0] ?? null;
}
const refineFlow = (seat, next, by, now) => ({ ...newFlow([seat], {}, by, now), refine: { by: seat, until: now + refineWait, ...next } });
// 담당을 정하지 않은 일: 배정 요청 대신 업무를 바로 만들고, 지시서를 쓰는 비서가 담당까지 정한다(worker/plan.js planAction).
async function refinePlan(db, user, { request_id, title, source, directive, roles, locked, report, delay, dispatch }) {
  // 같은 요청을 다시 보냈으면 앞서 간 길로 답한다
  if (await first(db, 'SELECT 1 AS y FROM ieum_plan_request WHERE owner=? AND request_id=?', user.owner, request_id)) return null;
  const had = await first(db, 'SELECT id,title,source FROM ieum_job WHERE owner=? AND request_id=?', user.owner, request_id);
  if (had) {
    ensure(had.title === title && briefSplit(had.source).said === source, 409, '같은 요청 번호에 다른 자료가 있습니다.');
    return { ok: true, id: had.id };
  }
  const seat = await refineSeat(db, user.owner, locked ? roles : [], source);
  return seat && create(db, user, { request_id, title, source, directive, roles: [seat], workflow: 'sequential' }, null, null, { seat, plan: { roles, locked, report, delay, dispatch } });
}

// ── 비서에게 주는 안내 ──────────────────────────────────────────
function refineTask(flow) {
  const { next, plan } = flow.refine, names = (rs) => rs.map((r) => r + '(' + roleNames[r] + ' · ' + CAPABILITIES.roles[r].focus + ')').join(', ');
  const crew = plan ? plan.locked ? '[담당] 사용자가 고른 비서마다 한 줄씩 ‘비서 | 할 일’. 비서: ' + names(plan.roles) + '. 서로 겹치지 않게 나누세요.'
    : '[담당] 이 일에 꼭 필요한 비서만 1~3명 골라 한 줄씩 ‘비서 | 할 일’. 작은 일은 한 명이면 됩니다. 서로 겹치지 않게 나누세요. 고를 수 있는 비서: ' + names(plan.roles) + '.'
    : next.flow?.share ? null : next.keep ? null : '[담당] 비서마다 한 줄씩 ‘비서 | 할 일’. ' + (next.flow ? '이 차례로 합니다: ' : '동시에 합니다. 서로 겹치지 않게 나누세요: ') + names(next.flow ? next.flow.sequence.slice(0, -1) : next.roles) + '.';
  return ['지시 다듬기를 맡았습니다. 일을 직접 하지 말고, 사용자가 한 말(source)을 다른 비서가 그것만 보고 높은 수준으로 해낼 수 있는 작업 지시서로 바꿔 ieum_submit으로 한 번 내세요. 5분 안에 끝낼 만큼만 살펴보세요.',
    '아래 제목을 그대로 쓰고 칸마다 채우세요(모두 ' + (refineMax / 1000) + ',000자까지).',
    '[목적] 누가 어떤 상황에서 읽고, 읽은 뒤 무엇을 정하거나 할 수 있어야 하는지',
    '[꼭 담을 것] 결과가 답해야 할 질문 4~8개를 번호로. 하나에 하나씩, 개수·기간·이름이 들어가게',
    '[자료] 어디서 무엇을 찾을지(기관·문서·기간), 몇 곳을 견줄지, 출처를 어떻게 적을지. 함께 온 지식 창고의 글(knowledge)에서 이어 쓸 것',
    '[결과 모양] 첫 줄에 올 것, 차례, 분량, 표나 예시, 말투',
    '[하지 말 것] 이런 일에서 흔히 얕아지는 점과 범위 밖의 것',
    '[잘됐는지] 내기 전에 스스로 볼 것 3~5개. 예·아니오로 답할 수 있게',
    '[짐작한 것] 사용자가 말하지 않아 내가 정한 것. 없으면 ‘없음’',
    ...(crew ? [crew + ' 할 일은 비서마다 ' + planTaskLimit + '자까지, 낼 것과 기준까지 적으세요.'] : []),
    '지킬 것: 사용자가 한 말의 뜻·범위·숫자를 바꾸거나 넓히지 마세요. 모르는 사실은 지어내지 말고 ‘찾아서 확인’이라고 적으세요. ‘자세히, 잘, 충분히’ 대신 셀 수 있는 말로 쓰세요. 예) 자세히 조사 → 최근 3개월 공고 5건 이상, 금액·마감·대상을 표로'].join('\n');
}

// ── 지시서를 받거나, 받지 않고 시작하기 ─────────────────────────
// 담당을 정하지 않은 일의 담당: 지시서에 적힌 비서 → 없으면 이음이 고름(worker/manager.js manageTeam) → 그래도 없으면 지시서를 쓴 비서
async function refineTeam(db, row, plan, crew, off, by) {
  const live = plan.roles.filter((r) => !off.includes(r));
  let roles = plan.locked ? live : crew.map((c) => c.role).filter((r) => live.includes(r)).slice(0, manageTeamMax), tasks = {};
  if (!roles.length) {
    const view = await manageView(db, null, row.owner);
    view.linked ??= await deliverableReach(db, row.owner);
    const team = manageTeam(view, { roles: JSON.stringify(live.length ? live : plan.roles), roles_locked: 0, title: row.title, source: row.source, directive: row.directive });
    ({ roles, tasks } = team.ask ? { roles: [by], tasks: {} } : team);
  }
  roles = workers.filter((r) => roles.includes(r));
  const made = await reportAdd(db, row.owner, [], roles, null, plan.report ?? null);
  return { roles, flow: null, tasks, made, automatic: 1, dispatch: true };
}
// text가 null이면 적은 말 그대로 시작한다. 다듬는 단계 그대로일 때만 바뀌므로, 늦게 온 지시서가 시작한 일을 덮어쓰지 못한다.
async function refineDone(db, row, f, actor, text, receipt = null) {
  const r = f.refine, now = stamp(), by = workers.includes(f.active) ? f.active : r.by, read = text === null ? null : briefRead(text);
  if (read) {
    ensure(!read.missing.length, 400, '지시서에 빠진 칸이 있습니다: ' + read.missing.join(', ') + '. [제목]을 그대로 적고 채워서 다시 내세요.');
    ensure([...read.body].length >= refineMin, 400, '지시서가 너무 짧습니다. 다른 비서가 이것만 보고 일할 수 있게 개수·기간·기준을 적어 다시 내세요.');
    ensure([...read.body].length <= refineMax, 400, '지시서는 ' + refineMax.toLocaleString('ko-KR') + '자까지 낼 수 있습니다. 줄여서 다시 내세요.');
  }
  const off = await roleOffList(db, row.owner), crew = read?.crew ?? [], next = r.plan ? await refineTeam(db, row, r.plan, crew, off, by) : { ...r.next };
  // 그사이 끈 비서는 뺀다. 아무도 남지 않으면 지시서를 쓴 비서가 맡는다
  const left = next.roles.filter((k) => !off.includes(k)), roles = left.length ? left : [by];
  const tasks = Object.fromEntries(Object.entries(next.tasks ?? {}).filter(([k]) => roles.includes(k)));
  if (!next.keep) for (const c of crew) if (roles.includes(c.role)) tasks[c.role] = [...c.task].slice(0, planTaskLimit).join('');
  if (read) tasks.refined = { by, at: now };
  const event = { at: now, action: read ? 'refined' : 'unrefined', role: actor };
  let flow = null;
  if (next.flow) {
    const kept = next.flow.sequence.filter((k) => k !== 'pickle' && roles.includes(k)), sequence = [...(kept.length ? kept : roles), 'pickle'], version = f.version + 1;
    flow = { ...next.flow, sequence, active: sequence[0], version, since_version: version, updated_at: now, since: { role: sequence[0], at: now }, due_at: now + next.flow.delay_minutes * 60, last_receipt: receipt, history: [...f.history, event] };
  }
  const saved = (await db.batch([
    q(db, `UPDATE ieum_job SET source=?,roles=?,flow=?,tasks=?,deliverables=?,automatic=?,auto_started=? WHERE owner=? AND id=? AND final IS NULL AND closed_at IS NULL AND json_extract(flow,'$.version')=? AND json_extract(flow,'$.refine') IS NOT NULL RETURNING id`,
      read ? briefJoin(row.source, roleNames[by], read.body) : row.source, JSON.stringify(workers.filter((k) => roles.includes(k))), flow && JSON.stringify(flow), Object.keys(tasks).length ? JSON.stringify(tasks) : null,
      next.made?.length ? JSON.stringify(next.made) : null, next.automatic ? 1 : 0, next.dispatch ? now : null, row.owner, row.id, f.version),
    ...(next.made?.length ? [deliverableRows(db, row.owner, 'id', row.id)] : []),
  ]))[0].results[0];
  ensure(saved, 409, sorryStale);
  const who = (flow ? flow.sequence.slice(0, -1) : roles).map((k) => roleNames[k]).join('·');
  return { ok: true, id: row.id, version: flow?.version ?? f.version, active: flow?.active ?? null, action: 'submit', refined: true,
    message: (read ? '지시서를 받았습니다. ' : '적은 말 그대로 시작합니다. ') + who + '에게 맡깁니다.' + (read && roles.includes(by) ? ' 내 몫은 새로 부르면 하세요. 지금은 끝내세요.' : ' 지금은 끝내세요.') };
}
// 다듬는 단계에서 온 것(worker/workflow.js takeStep). 제출은 지시서로, 못 함과 나의 ‘다듬지 않고 시작’은 그대로 시작으로 읽는다.
async function refineStep(db, user, row, f, data, action, receipt) {
  const lead = isLeadRole(user.role);
  ensure(f.version === data.version, 409, sorryStale);
  if (action === 'retry' || action === 'issue') {
    ensure(user.role === 'owner' || f.active === user.role || (lead && action === 'retry'), 403);
    return refineDone(db, row, f, user.role, null, receipt);
  }
  ensure(action === 'submit' && (f.active === user.role || user.role === 'owner'), 409, '지금은 지시를 다듬는 중입니다. 지시서가 나오면 이어 갑니다.');
  return refineDone(db, row, f, user.role, valid(data.text, 20000, '지시서(text)'), receipt);
}
// 기다리는 시간이 지났거나 쓰던 비서를 꺼서 쓸 사람이 없는 일을 적은 말 그대로 시작한다. 시작한 수를 돌려준다.
const refineDue = `j.flow IS NOT NULL AND json_extract(j.flow,'$.refine') IS NOT NULL AND j.final IS NULL AND j.closed_at IS NULL AND (json_extract(j.flow,'$.refine.until')<=? OR json_extract(j.flow,'$.active')='pickle')`;
async function refineSweep(env, owner) {
  const db = env.DB, rows = await all(db, `SELECT * FROM ieum_job j WHERE j.owner=? AND ${refineDue} LIMIT 5`, owner, stamp());
  if (!rows.length || (await roomPause(db, owner))) return 0;
  let n = 0;
  for (const row of rows) n += await refineDone(db, row, JSON.parse(row.flow), 'system', null).then(() => 1, (e) => { if (!(e instanceof Issue)) throw e; return 0; });
  return n;
}
async function refineCron(env) {
  for (const { owner } of await all(env.DB, `SELECT DISTINCT j.owner FROM ieum_job j WHERE ${refineDue} LIMIT 5`, stamp()))
    if (await refineSweep(env, owner)) await pumpLive(env, owner, true);
}
