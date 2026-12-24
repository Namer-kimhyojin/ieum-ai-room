// 비서별 사용 켜기·끄기(drizzle/0042). 끈 비서는 업무·토론 후보에서 빠지고, 자동 실행이 멈추며,
// 이음에 들어와도 '사용 중지' 응답만 받는다. 연결 정보는 지우지 않으므로 다시 켜면 바로 쓴다.
// 피클은 협업 중심(배정·진행·최종 보고)이라 끌 수 없다.
const roleSwitchable = () => workers.slice();
// 받침이 있으면 '은'. 예) 그록은 · 제미나이는
const topicMark = (w) => { const c = w.charCodeAt(w.length - 1) - 0xac00; return c >= 0 && c < 11172 && c % 28 ? '은' : '는'; };
const roleOffMessage = (role) =>
  (roleNames[role] || role) + topicMark(roleNames[role] || role) + ' 사용자가 꺼 두었습니다. 이음의 협업 운영에서 다시 켜면 이어서 쓸 수 있습니다. 지금은 업무·토론을 처리하지 마세요.';
async function roleOffList(db, owner) {
  if (!db || !owner) return [];
  const rows = await all(db, 'SELECT role FROM ieum_role_switch WHERE owner=? AND enabled=0', owner);
  return rows.map((r) => r.role).filter((r) => roleSwitchable().includes(r));
}
async function roleIsOff(db, owner, role) {
  if (!roleSwitchable().includes(role)) return false;
  return !!(await first(db, 'SELECT 1 AS off FROM ieum_role_switch WHERE owner=? AND role=? AND enabled=0', owner, role));
}
// 비서 요청 입구에서 부른다. 소유자는 그대로 통과. 피클은 끌 수 없지만 협업실 일시정지(worker/pause.js)에는 함께 멈춘다.
// call: { name, args } = 어떤 요청인지(하던 일의 제출은 멈춘 동안에도 받음) · { events: true } = 이벤트 구독 유지(AI가 일하지 않음)
async function ensureRoleOn(db, user, call = {}) {
  if (user && user.role !== 'owner' && !call.events) await ensureRoomOpen(db, user.owner, call.name, call.args);
  if (user && user.role !== 'owner' && (await roleIsOff(db, user.owner, user.role)))
    throw Object.assign(new Issue(403, roleOffMessage(user.role)), { role_off: true });
}
// 배정할 담당 목록에 꺼진 비서가 있으면 이름을 들어 거절한다.
async function ensureRolesOn(db, owner, roles) {
  const off = await roleOffList(db, owner);
  const hit = (roles || []).filter((r) => off.includes(r));
  ensure(!hit.length, 409, hit.map((r) => roleNames[r]).join('·') + '는 꺼져 있습니다. 협업 운영에서 켜거나 다른 담당을 고르세요.');
  return off;
}
// 끈 비서를 진행 중인 업무·토론에서 뺍니다. 이미 제출한 업무와 끝난 토론은 그대로 둡니다.
// 예) 닷츠를 끔 → 결과 대기 중인 업무 #12의 담당에서 닷츠 제외 → 남은 결과가 모두 있으면 피클 최종 보고 차례.
//     순차 업무에서 닷츠 차례였다면 다음 담당(또는 피클)으로 넘어갑니다. 토론은 다음 차례로 진행합니다.
async function roleDropFromWork(db, owner, role) {
  ensure(roleSwitchable().includes(role), 400);
  const now = stamp();
  const jobs = await all(db, `SELECT id,roles,flow FROM ieum_job WHERE owner=? AND final IS NULL AND closed_at IS NULL
    AND ${role} IS NULL AND EXISTS (SELECT 1 FROM json_each(roles) a WHERE a.value=?)`, owner, role);
  let jobCount = 0;
  for (const j of jobs) {
    const list = JSON.parse(j.roles).filter((r) => r !== role);
    let flow = j.flow;
    if (flow) {
      const f = JSON.parse(flow);
      const at = f.sequence.indexOf(role);
      if (at >= 0) {
        const next = f.sequence[at + 1] || 'pickle';
        f.sequence = f.sequence.filter((r) => r !== role);
        if (f.active === role) {
          f.active = next;
          f.attempts = 0;
          f.feedback = null;
          clearFlowProblem(f);
        }
        delete f.packets?.[role];
        f.history = [...(f.history || []), { action: 'skip', role, at: now, reason: '비서 꺼짐' }].slice(-100);
        nextDue(f, now);
        flow = JSON.stringify(f);
      }
    }
    const saved = await first(db, `UPDATE ieum_job SET roles=?,flow=? WHERE owner=? AND id=? AND final IS NULL AND ${role} IS NULL RETURNING id`,
      JSON.stringify(list), flow, owner, j.id);
    if (saved) jobCount++;
  }
  await reportHandBack(db, owner, role);
  await run(db, "UPDATE ieum_attention SET done=? WHERE owner=? AND role=? AND done IS NULL", now, owner, role);
  const debates = await all(db, `SELECT id,body,version FROM ieum_debate WHERE owner=? AND status IN ('open','paused','report')
    AND EXISTS (SELECT 1 FROM json_each(participants) a WHERE a.value=?)`, owner, role);
  let debateCount = 0;
  for (const row of debates) {
    const state = JSON.parse(row.body);
    if (!state.room?.participants?.includes(role)) continue;
    state.room = debateRules.drop(state.room, role, now);
    const saved = await first(db, `UPDATE ieum_debate SET body=?,participants=?,status=?,turn=?,version=version+1,updated=?
      WHERE owner=? AND id=? AND version=? RETURNING id`,
      JSON.stringify(state), JSON.stringify(state.room.participants), state.room.status, state.room.turn ?? null, now, owner, row.id, row.version);
    if (saved) debateCount++;
  }
  return { jobs: jobCount, debates: debateCount };
}
async function roleSwitchAction(db, req, owner, data) {
  ensure(data && typeof data === 'object', 400);
  if (data.action === undefined || data.action === 'list')
    return { off: await roleOffList(db, owner), switchable: roleSwitchable() };
  ensure(data.action === 'set', 400);
  ensure(roleSwitchable().includes(data.role), 400, '켜고 끌 수 있는 비서를 고르세요. 피클은 끌 수 없습니다.');
  ensure(typeof data.enabled === 'boolean', 400);
  if (!data.enabled) {
    const on = roleSwitchable().filter((r) => r !== data.role);
    const off = await roleOffList(db, owner);
    ensure(on.some((r) => !off.includes(r)), 409, '비서를 모두 끌 수는 없습니다. 한 명 이상은 켜 두세요.');
  }
  await run(db, `INSERT INTO ieum_role_switch(owner,role,enabled,updated) VALUES(?,?,?,?)
    ON CONFLICT(owner,role) DO UPDATE SET enabled=excluded.enabled, updated=excluded.updated`, owner, data.role, data.enabled ? 1 : 0, stamp());
  const dropped = data.enabled ? null : await roleDropFromWork(db, owner, data.role);
  await securityLog(db, owner, data.enabled ? 'role_on' : 'role_off', req, { role: data.role, ...(dropped || {}) });
  return { off: await roleOffList(db, owner), switchable: roleSwitchable(), ...(dropped ? { dropped } : {}) };
}
