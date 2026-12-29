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
  // 다른 비서가 메인 자리를 맡은 동안 피클은 쉰다. 메인 자리로 들어온 요청(user.seat)은 그대로 받는다.
  if (user && user.role === 'pickle' && !user.seat && !call.events) {
    const main = await mainRole(db, user.owner);
    if (main !== 'pickle') throw Object.assign(new Issue(403, mainRestMessage(main)), { role_off: true });
  }
}
// 배정할 담당 목록에 꺼진 비서가 있으면 이름을 들어 거절한다.
async function ensureRolesOn(db, owner, roles) {
  const off = await roleOffList(db, owner);
  const hit = (roles || []).filter((r) => off.includes(r));
  ensure(!hit.length, 409, hit.map((r) => roleNames[r]).join('·') + '는 꺼져 있습니다. 협업 운영에서 켜거나 다른 담당을 고르세요.');
  return off;
}
// 업무를 넣는 문장에 붙이는 조건: 담당이 모두 켜져 있을 때만 넣는다. 위에서 확인한 뒤 넣기 전에 끈 비서도 여기서 걸린다.
// 넣은 뒤에 끄면 아래 roleDropFromWork가 그 업무에서 뺀다. 값은 owner, 담당 목록(JSON)
const rolesOnSql = 'NOT EXISTS (SELECT 1 FROM ieum_role_switch WHERE owner=? AND enabled=0 AND role IN (SELECT value FROM json_each(?)))';
// 끈 비서를 진행 중인 업무·토론에서 뺍니다. 이미 제출한 업무와 끝난 토론은 그대로 둡니다.
// 예) 닷츠를 끔 → 결과 대기 중인 업무 #12의 담당에서 닷츠 제외 → 남은 결과가 모두 있으면 피클 최종 보고 차례.
//     순차 업무에서 닷츠 차례였다면 다음 담당(또는 피클)으로 넘어갑니다. 토론은 다음 차례로 진행합니다.
// 이음이 챙기는 업무(worker/manager.js)는 빼기 전에 다른 비서에게 넘깁니다. 예) 닷츠를 끔 → 비어 있던 듀엣이 이어받음. 맡을 비서가 없으면 위와 같습니다.
async function roleDropFromWork(db, owner, role) {
  ensure(roleSwitchable().includes(role), 400);
  const now = stamp();
  const mine = `SELECT id,roles,flow,deliverables FROM ieum_job WHERE owner=? AND final IS NULL AND closed_at IS NULL
    AND ${role} IS NULL AND EXISTS (SELECT 1 FROM json_each(roles) a WHERE a.value=?)`;
  let jobCount = 0;
  // 읽은 뒤 바뀐 업무(예: 그사이 듀엣이 제출)에는 저장하지 않고, 다시 읽어 3번까지 해 본다.
  const drop = async (j, tries) => {
    if (!j) return;
    const list = JSON.parse(j.roles).filter((r) => r !== role);
    let flow = j.flow, back = [];
    const same = `owner=? AND id=? AND final IS NULL AND ${role} IS NULL AND roles=? AND flow IS ?`, seen = [owner, j.id, j.roles, j.flow];
    if (flow) {
      const f = JSON.parse(flow);
      const at = f.sequence.indexOf(role);
      if (at >= 0) {
        const next = f.sequence[at + 1] || 'pickle', turn = f.active === role;
        f.sequence = f.sequence.filter((r) => r !== role);
        if (turn) {
          turnTo(f, next, now);
          f.attempts = 0;
          f.feedback = null;
          clearFlowProblem(f);
        }
        delete f.packets?.[role];
        if (contentStaged(f)) {
          const wrote = f.team.write;
          contentSeatDrop(f, role, view, contentPhoto(j));
          if (f.team.write !== wrote) back = contentRewrite(db, owner, j.id, `EXISTS (SELECT 1 FROM ieum_job WHERE ${same})`, seen);
        }
        f.history = [...(f.history || []), { action: 'skip', role, at: now, reason: '비서 꺼짐' }].slice(-100);
        // 차례인 비서가 그대로면 단계 번호도 그대로다. 그 비서가 이미 받아 간 번호로 제출할 수 있다(겹치면 commitStep이 담당 목록으로 가른다).
        nextDue(f, now, turn ? 1 : 0);
        flow = JSON.stringify(f);
      }
    }
    const saved = (await db.batch([...back, q(db, `UPDATE ieum_job SET roles=?,flow=? WHERE ${same} RETURNING id`, JSON.stringify(list), flow, ...seen)])).at(-1).results[0];
    if (saved) jobCount++;
    else if (tries > 1) await drop(await first(db, mine + ' AND id=?', owner, role, j.id), tries - 1);
  };
  const waiting = await all(db, mine, owner, role), view = waiting.length ? await manageView(db, null, owner) : null;
  let handed = 0;
  for (const j of waiting) {
    if (await manageAway(db, owner, j.id, role, view)) handed++;
    // 넘기지 않은 업무만 지금처럼 뺀다. 그사이 낸 업무는 아래에서도 건드리지 않는다.
    else await drop(await first(db, mine + ' AND id=?', owner, role, j.id), 3);
  }
  await reportHandBack(db, owner, role);
  await run(db, "UPDATE ieum_attention SET done=? WHERE owner=? AND role=? AND done IS NULL", now, owner, role);
  const seated = `SELECT id,body,version FROM ieum_debate WHERE owner=? AND status IN ('open','paused','report')
    AND EXISTS (SELECT 1 FROM json_each(participants) a WHERE a.value=?)`;
  let debateCount = 0;
  // 토론도 같다. 그사이 다른 비서가 발언했으면 다시 읽어 3번까지 뺀다.
  const leave = async (row, tries) => {
    const state = row && JSON.parse(row.body);
    if (!state?.room?.participants?.includes(role)) return;
    state.room = debateRules.drop(state.room, role, now);
    const saved = await first(db, `UPDATE ieum_debate SET body=?,participants=?,status=?,turn=?,version=version+1,updated=?
      WHERE owner=? AND id=? AND version=? RETURNING id`,
      JSON.stringify(state), JSON.stringify(state.room.participants), state.room.status, state.room.turn ?? null, now, owner, row.id, row.version);
    if (saved) debateCount++;
    else if (tries > 1) await leave(await first(db, seated + ' AND id=?', owner, role, row.id), tries - 1);
  };
  for (const row of await all(db, seated, owner, role)) await leave(row, 3);
  return { jobs: jobCount, debates: debateCount, ...(handed ? { handed } : {}) };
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
  // 메인을 맡은 비서를 끄면 메인 자리는 피클에게 돌아간다. 다시 켜도 저절로 메인이 되지는 않는다.
  if (!data.enabled && (await mainRole(db, owner)) === data.role) await mainClear(db, owner);
  await securityLog(db, owner, data.enabled ? 'role_on' : 'role_off', req, { role: data.role, ...(dropped || {}) });
  return { off: await roleOffList(db, owner), switchable: roleSwitchable(), ...(dropped ? { dropped } : {}) };
}

// ── 메인 자리 ──
// 일 나누기·모아서 보고·늦은 비서 챙기기를 하는 자리. 처음에는 피클이고, 사용자가 연결된 다른 비서에게 맡길 수 있다.
// 자료 안의 자리 이름은 그대로 pickle이다(순서의 마지막 칸, 최종 보고, 신호의 role). 맡은 비서는 ieum_main으로 그 자리의 도구를 부르고(worker/bridge.js),
// 그 자리의 신호는 맡은 비서에게 간다(worker/live.js liveSync). 피클은 그동안 쉰다(위 ensureRoleOn).
// 기록은 ieum_manage에 한 줄(event_key 'main')로 둔다. role은 맡은 비서, undone_at이 있으면 피클에게 돌려준 것이다. 새 표는 만들지 않는다.
// 지금 누가 맡았는지는 mainRole(worker/live.js)이 읽는다.
// 예) 듀엣을 메인으로 → 뮤즈가 결과를 냄 → 듀엣에게 ‘보고할 차례’ 신호 → 듀엣이 ieum_main { name:'ieum_finalize' } → 최종 보고 저장
const mainRestMessage = (main) =>
  '지금 메인 비서는 ' + roleNames[main] + '입니다. 피클은 쉬는 중이니 업무·토론을 처리하지 마세요. 사용자가 이음 작업실에서 피클을 다시 메인으로 삼으면 이어서 합니다.';
const mainClear = (db, owner) => run(db, "UPDATE ieum_manage SET undone_at=? WHERE owner=? AND event_key='main' AND undone_at IS NULL", stamp(), owner);
// 메인을 맡은 비서가 조회할 때 듣는 말. waiting은 메인 자리에서 기다리는 일(보고·나눠 맡기기 등)의 수다.
const mainHow = '메인 비서를 맡고 있습니다. 메인 자리의 일(일 나누기, 모아서 보고, 늦은 비서 챙기기)은 ieum_main으로 합니다. 먼저 ieum_main { "name": "ieum_checkin" }으로 할 일을 받고, ' +
  '그 답이 가리키는 도구도 ieum_main의 name에 적어 부르세요. 예) { "name": "ieum_finalize", "arguments": { "id": 12, "text": "최종 보고" } }. 내가 맡은 업무의 결과는 전처럼 ieum_submit으로 냅니다.';
// 이름 뒤의 조사. 예) 듀엣 → 을·이, 뮤즈 → 를·가
const mainMarks = (name) => (topicMark(name) === '은' ? ['을', '이'] : ['를', '가']);
// 닷츠를 챗GPT 앱으로만 연결했으면 그 앱에는 ieum_main이 없다(worker/index.js dotsAccountTools). 키로 연결한 닷츠만 메인이 된다.
const mainKeyed = async (db, owner, role) => (await Promise.all([
  first(db, `SELECT 1 AS ok FROM ieum_link WHERE owner=? AND (${activeSession}) AND role=?`, owner, policyChange, role),
  first(db, `SELECT 1 AS ok FROM ${mcpKeys} WHERE owner=? AND used>? AND role=?`, owner, stamp() - linkIdle, role),
  first(db, `SELECT 1 AS ok FROM ${restKeys} WHERE owner=? AND used>? AND role=?`, owner, stamp() - linkIdle, role),
])).some(Boolean);
// 관리자가 메인 비서를 바꾼다. 예) { role: 'duet' } → 듀엣 · { role: 'pickle' } → 피클에게 돌려줌
async function mainAction(db, req, owner, data) {
  ensure(data && typeof data === 'object' && !Array.isArray(data) && Object.keys(data).length === 1 && roles.includes(data.role), 400, '메인으로 삼을 비서를 고르세요.');
  const to = data.role, was = await mainRole(db, owner), name = roleNames[to], [ul, ga] = mainMarks(name);
  if (to === 'pickle') await mainClear(db, owner);
  else {
    ensure(!(await roleIsOff(db, owner, to)), 409, name + topicMark(name) + ' 꺼 두었습니다. 먼저 켠 뒤 메인으로 삼으세요.');
    ensure((await deliverableReach(db, owner)).includes(to), 409, name + topicMark(name) + ' 아직 연결되지 않았습니다. 먼저 연결한 뒤 메인으로 삼으세요.');
    ensure(to !== 'dots' || (await mainKeyed(db, owner, to)), 409, '닷츠는 챗GPT 앱 연결만으로는 메인 일을 할 수 없습니다. 다른 비서를 메인으로 삼으세요.');
    await run(db, `INSERT INTO ieum_manage(owner,scope,item_id,kind,role,target,actor,event_key,at) VALUES(?,'room',0,'main',?,?,'owner','main',?)
      ON CONFLICT(owner,event_key) DO UPDATE SET role=excluded.role,target=excluded.target,at=excluded.at,undone_at=NULL`, owner, to, was, stamp());
  }
  if (to !== was) await securityLog(db, owner, 'main_role', req, { role: to, from: was });
  return { ok: true, main: to, message: to === 'pickle'
    ? '피클을 다시 메인 비서로 삼았습니다. 일 나누기와 모아서 보고를 피클이 합니다.'
    : name + ul + ' 메인 비서로 삼았습니다. 일 나누기와 모아서 보고를 ' + name + ga + ' 하고, 피클은 쉽니다.' };
}
