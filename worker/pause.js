// 협업실 일시정지(drizzle/0048). 멈춘 동안 서버는 AI를 부르지 않고(닷츠 클라우드·듀엣 루틴·닷츠 이벤트),
// 비서는 피클까지 모두 짧은 안내만 받는다. 업무·토론·파일·연결 키는 그대로 두고, 다시 시작하면 멈춘 자리부터 잇는다.
// 예) 1시간 뒤로 멈춤 → 그사이 온 비서는 '일시정지 중' → 1시간 뒤 첫 점검(또는 첫 요청)에서 저절로 풀림.
const roomPauseUntil = {
  manual: () => null,
  hour: (now) => now + 3600,
  // 다음 한국 시간 오전 9시(UTC 0시).
  morning: (now) => (Math.floor(now / 86400) + 1) * 86400,
};
const roomPauseTime = (t) => new Date(t * 1000).toLocaleString('ko-KR',
  { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const roomPauseText = (p) => '이음 협업실은 사용자가 일시정지 중입니다. 아무것도 처리하지 말고 다시 조회하지도 말고 바로 끝내세요. ' +
  (p.until ? roomPauseTime(p.until) + '(한국 시간)에 다시 시작합니다.' : '사용자가 협업 운영에서 다시 시작하면 이어서 합니다.');
// 멈춘 상태면 { since, until }, 아니면 null. 정한 시각이 지났으면 여기서 푼다(5분 점검이 없는 설치본도 풀리도록).
async function roomPause(db, owner) {
  if (!db || !owner) return null;
  let row;
  try {
    row = await first(db, 'SELECT since,until FROM ieum_room_pause WHERE owner=?', owner);
  } catch (e) {
    // 0048을 아직 적용하지 않은 협업실은 멈춘 적이 없다.
    if (/no such table/i.test(String(e?.message))) return null;
    throw e;
  }
  if (!row) return null;
  if (row.until && row.until <= stamp()) {
    await roomResume(db, owner, null, row.until);
    return null;
  }
  return row;
}
const roomPauseView = (p) => (p ? { paused: true, since: p.since, until: p.until ?? null } : { paused: false });
// 이미 하던 일의 저장. 멈춘 뒤에도 받아야 쓴 토큰을 버리지 않는다.
function roomPauseSaves(name, a) {
  const op = String(name || '').replace(/^ieum_/, '').replace(/_dots$/, '');
  // 독려와 넘기기는 비서를 새로 부르는 일이라 쉬는 동안에는 받지 않는다(worker/manager.js).
  if (['finalize', 'final'].includes(op)) return !['nudge', 'hand'].includes(a?.action);
  if (['submit', 'debate_speak', 'result'].includes(op)) return true;
  if (op === 'share') return a?.op === 'submit';
  if (op === 'debate') return ['speak', 'vote', 'conclude'].includes(a?.action);
  // 맡은 결과 파일은 올리기를 시작하는 것부터 받는다. 담당·차례는 파일 도구가 확인하고, 멈춘 동안에는 업무를 새로 읽을 수 없어
  // 여기까지 온 것은 멈추기 전에 만든 것뿐이다. 다른 비서와 나누는 자료(source)는 새 일이라 받지 않는다.
  if (op === 'files') return ['submit', 'chunk', 'finish'].includes(a?.op) || (['begin', 'write'].includes(a?.op) && ['result', 'final'].includes(a?.kind));
  if (name === 'ieum_upload_dots') return true; // 닷츠가 대화에서 만든 결과 파일
  if (op === 'post') return ['upload', 'look'].includes(a?.op);
  return ['deliverable', 'deliverables'].includes(op) && a?.action === 'submit';
}
async function ensureRoomOpen(db, owner, name = null, args = null) {
  if (name && roomPauseSaves(name, args)) return;
  const p = await roomPause(db, owner);
  if (p) throw Object.assign(new Issue(403, roomPauseText(p)), { paused: true });
}
// 소유자가 서버의 AI 호출을 직접 누를 때(지금 실행·전달 시험·지금 취합).
async function ensureRoomRuns(db, owner) {
  ensure(!(await roomPause(db, owner)), 409, '협업실이 일시정지 중입니다. 협업 운영에서 다시 시작한 뒤 누르세요.');
}
// 다시 시작. 멈춘 시간만큼 아직 남아 있던 기한을 미뤄, 멈춘 사이 담당이 바뀌거나 자동으로 확정되지 않게 한다.
async function roomResume(db, owner, req, at = null) {
  const end = at ?? stamp();
  // 쉰 구간을 먼저 적는다. 풀린 것을 본 점검은 언제나 이 구간도 본다(worker/manager.js).
  const was = await first(db, 'SELECT since FROM ieum_room_pause WHERE owner=?', owner);
  if (was) await manageWait(db, owner, was.since, Math.max(was.since, end));
  const row = await first(db, 'DELETE FROM ieum_room_pause WHERE owner=? RETURNING since', owner);
  if (!row) return false;
  const gap = Math.max(0, end - row.since);
  await db.batch([
    // 순차 업무의 지연 기준, 결과보고 문서 기한, 자동 확정 대기 시간, 비서 정기 확인의 지연 기준
    q(db, `UPDATE ieum_job SET flow=json_set(flow,'$.due_at',json_extract(flow,'$.due_at')+?)
      WHERE owner=? AND final IS NULL AND closed_at IS NULL AND flow IS NOT NULL AND json_extract(flow,'$.due_at')>=?`, gap, owner, row.since),
    q(db, 'UPDATE ieum_deliverable SET eta=eta+? WHERE owner=? AND eta>=?', gap, owner, row.since),
    q(db, "UPDATE ieum_auto_output SET at=at+? WHERE owner=? AND kind='draft' AND at<=?", gap, owner, row.since),
    q(db, `UPDATE ieum_monitor SET configured_at=? WHERE owner=? AND interval_minutes>0 AND external_confirmed=1
      AND max(coalesce(configured_at,0),coalesce(last_check,0))+60*interval_minutes+min(120,6*interval_minutes)>=?`, end, owner, row.since),
    // 자동 실행 테스트의 시험 신호. 아래 테스트의 기한과 함께 미뤄야 다시 시작한 뒤 온 것을 센다.
    q(db, 'UPDATE ieum_job SET test_until=test_until+? WHERE owner=? AND test_until>=?', gap, owner, row.since),
  ]);
  // 기다리던 테스트도 멈춘 만큼 미룬다. 표(0052)가 아직 없는 협업실도 다시 시작되도록 따로 적는다.
  try {
    await run(db, "UPDATE ieum_route_test SET until_at=until_at+?-max(?,started_at) WHERE owner=? AND state='wait' AND until_at>=?", end, row.since, owner, row.since);
  } catch {}
  await securityLog(db, owner, 'room_resume', req, { minutes: Math.round(gap / 60), ...(at ? { auto: true } : {}) });
  return true;
}
async function roomPauseAction(env, req, owner, data) {
  const db = env.DB;
  const fields = data.action === 'pause' ? 'action,until' : 'action';
  ensure(Object.keys(data).sort().join() === fields && ['status', 'pause', 'resume'].includes(data.action), 400, '요청 형식을 확인하세요.');
  if (data.action === 'pause') {
    ensure(typeof data.until === 'string' && Object.hasOwn(roomPauseUntil, data.until), 400, '다시 시작할 때를 고르세요. 예: 1시간 뒤');
    await roomPause(db, owner); // 이미 끝난 일시정지가 남아 있으면 먼저 정리한다.
    const now = stamp(), until = roomPauseUntil[data.until](now);
    await run(db, `INSERT INTO ieum_room_pause(owner,since,until) VALUES(?,?,?)
      ON CONFLICT(owner) DO UPDATE SET until=excluded.until`, owner, now, until);
    await securityLog(db, owner, 'room_pause', req, { until });
  } else if (data.action === 'resume') {
    // 밀린 요청은 이 응답 뒤에 바로 이어서 보낸다.
    if (await roomResume(db, owner, req)) {
      env.liveOwner = owner;
      await lineWake(env, owner);
    }
  }
  return roomPauseView(await roomPause(db, owner));
}
// 5분 점검: 정한 시각이 지난 협업실을 풀고 밀린 요청을 보낸다.
async function roomPauseTick(env) {
  let rows = [];
  try {
    rows = await all(env.DB, 'SELECT owner FROM ieum_room_pause WHERE until<=?', stamp());
  } catch {
    return;
  }
  for (const { owner } of rows) {
    await roomPause(env.DB, owner);
    await pumpLive(env, owner, true);
  }
}
