// 비서별 사용량: 하루(한국 시간) 단위로 '확인 실행' · '할 일이 있던 실행' · '처리(제출·발언)'를 센다.
// 5분 안에 이어진 확인 호출(checkin → next 등)은 한 번의 실행으로 본다.
// 예: 그록 · 하루 확인 24회 · 할 일 있음 1회(빈 확인 96%) → '간격을 1시간 이상으로 늘리고 휴대폰 알림을 켜세요'
// 사용량은 참고용이다. 기록이 실패해도 업무 처리는 그대로 진행한다.
const usageCheckTools = /^ieum_(checkin|next|status)(_dots)?$/;
const usageRunGap = 300;
const usageDays = 7;
const usageDay = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 10);
async function usageCheck(db, owner, role, readyCount = null) {
  if (!owner || !roles.includes(role)) return;
  try {
    const t = stamp(), day = usageDay(t);
    const last = await first(db, 'SELECT max(last_check) AS at FROM ieum_role_usage WHERE owner=? AND role=?', owner, role);
    if (last?.at && t - last.at < usageRunGap) return;
    const busy = readyCount ?? (await first(db,
      "SELECT count(*) AS n FROM ieum_attention WHERE owner=? AND role=? AND done IS NULL AND kind IN ('job','report','turn','mention')", owner, role)).n;
    await run(db, `INSERT INTO ieum_role_usage(owner,role,day,checks,ready,done,last_check) VALUES(?,?,?,1,?,0,?)
      ON CONFLICT(owner,role,day) DO UPDATE SET checks=checks+1,ready=ready+excluded.ready,last_check=excluded.last_check`,
      owner, role, day, busy > 0 ? 1 : 0, t);
    if (day.endsWith('1') && Math.random() < 0.05) await run(db, 'DELETE FROM ieum_role_usage WHERE owner=? AND day<?', owner, usageDay(t - 35 * 86400));
  } catch {
    console.warn('Usage note skipped');
  }
}
async function usageNote(db, owner, role, name, args) {
  if (typeof name !== 'string') return;
  if (usageCheckTools.test(name)) return usageCheck(db, owner, role);
  if (!liveMutation(name, args) || /next|checkin/.test(name) || !owner || !roles.includes(role)) return;
  try {
    await run(db, `INSERT INTO ieum_role_usage(owner,role,day,checks,ready,done) VALUES(?,?,?,0,0,1)
      ON CONFLICT(owner,role,day) DO UPDATE SET done=done+1`, owner, role, usageDay(stamp()));
  } catch {
    console.warn('Usage note skipped');
  }
}
// 최근 7일 요약과 권장 조치. idle = 할 일 없이 끝난 확인의 비율.
function usageAdvice(r) {
  if (!r.checks && r.waiting) return { level: 'warn', text: '할 일이 ' + r.waiting + '건 있는데 최근 7일 확인이 없습니다. 앱 예약이 멈췄는지 보세요.' };
  if (!r.checks) return { level: 'quiet', text: '최근 7일 확인 없음' };
  // PC 도구와 서버는 할 일이 있을 때만 AI를 부른다. 빈 확인이 많아도 사용량이 들지 않는다.
  if (['pc', 'server'].includes(r.runner))
    return { level: 'ok', text: (r.runner === 'pc' ? 'PC 도구' : '서버') + '가 확인하고 할 일이 있을 때만 AI를 부릅니다. 빈 확인에는 사용량이 들지 않습니다.' };
  const perDay = r.checks / usageDays;
  if (r.idle >= 0.9 && perDay >= 12)
    return { level: 'tip', text: '확인 ' + Math.round(perDay) + '회/일 중 대부분 할 일이 없습니다. 예약 간격을 1시간 이상으로 늘리고 휴대폰 알림을 켜면 사용량을 줄일 수 있습니다.',
      ask: '이음 업무를 확인하는 예약을 1시간에 한 번으로 바꿔 줘. 같은 예약이 여러 개면 하나만 남기고, 바꾼 뒤 다음 실행 시각을 알려 줘.' };
  if (r.idle <= 0.4 && r.checks >= 7)
    // 피클 앱 예약은 하루 한 번이 가장 짧아 간격을 줄일 수 없다.
    return { level: 'tip', text: '확인할 때마다 할 일이 자주 있습니다. ' + (r.role === 'pickle' ? '급한 업무는 피클에게 ‘이음 확인’이라고 보내' : '간격을 줄이') + '거나 휴대폰 알림으로 바로 처리하세요.' };
  return { level: 'ok', text: '간격이 적당합니다.' };
}
async function usageReport(db, owner) {
  const since = usageDay(stamp() - (usageDays - 1) * 86400);
  const [rows, waiting, last, lanes, stopped] = await Promise.all([
    all(db, 'SELECT role,day,checks,ready,done FROM ieum_role_usage WHERE owner=? AND day>=? ORDER BY day', owner, since),
    all(db, "SELECT role,count(*) AS n FROM ieum_attention WHERE owner=? AND done IS NULL AND kind IN ('job','report','turn','mention') GROUP BY role", owner),
    all(db, 'SELECT role,max(last_check) AS at FROM ieum_role_usage WHERE owner=? GROUP BY role', owner),
    runnerRows(db, owner),
    pushStopped(db, owner),
  ]);
  const days = Array.from({ length: usageDays }, (_, i) => usageDay(stamp() - (usageDays - 1 - i) * 86400));
  return {
    days,
    // 알림이 멈춘 기기 수(worker/push.js). 작업실이 이 값으로 ‘휴대폰 알림이 꺼져 있습니다 · 다시 켜기’를 보인다
    push_stopped: stopped,
    roles: roles.map((role) => {
      const mine = rows.filter((r) => r.role === role);
      const sum = (k) => mine.reduce((n, r) => n + r[k], 0);
      const r = {
        role,
        runner: lanes.find((x) => x.role === role)?.runner ?? null,
        checks: sum('checks'),
        ready: sum('ready'),
        done: sum('done'),
        waiting: waiting.find((w) => w.role === role)?.n || 0,
        last_check: last.find((w) => w.role === role)?.at || null,
        daily: days.map((d) => mine.find((x) => x.day === d)?.checks || 0),
        // 날마다 처리한 수(낸 결과와 의논에서 한 말). 작업실의 ‘오늘 한 일’이 마지막 칸을 쓴다
        work: days.map((d) => mine.find((x) => x.day === d)?.done || 0),
      };
      r.idle = r.checks ? Math.round((1 - r.ready / r.checks) * 100) / 100 : null;
      return { ...r, advice: usageAdvice(r) };
    }),
  };
}
