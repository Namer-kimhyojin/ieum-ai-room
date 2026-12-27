// A target is a monitoring preference. No server timer can attest to an
// external app's execution. Only a successful, expressly marked integrated
// check-in is schedule evidence. Role and workspace come from authentication.
const recoveryEvidence = ['missing', 'partial', 'unmarked', 'scheduled'];
function windowWrites(db, owner, role, at, evidence) {
  return [
    q(
      db,
      `INSERT INTO ieum_automation_window(owner,role,configured_at,interval_minutes,slot,evidence,at)
      SELECT owner,role,configured_at,interval_minutes,
        max(0,CAST((?-configured_at-min(120,interval_minutes*6))/(interval_minutes*60) AS INTEGER)),?,?
      FROM ieum_monitor WHERE owner=? AND role=? AND interval_minutes>0 AND configured_at<=?
      ON CONFLICT(owner,role,configured_at,interval_minutes,slot) DO UPDATE
      SET evidence=excluded.evidence,at=excluded.at
      WHERE excluded.evidence>ieum_automation_window.evidence OR
        (excluded.evidence=ieum_automation_window.evidence AND excluded.at>ieum_automation_window.at)`,
      at,
      evidence,
      at,
      owner,
      role,
      at,
    ),
    q(
      db,
      `DELETE FROM ieum_automation_window WHERE owner=? AND role=? AND rowid IN
      (SELECT rowid FROM ieum_automation_window WHERE owner=? AND role=? ORDER BY at DESC,rowid DESC LIMIT -1 OFFSET 5)`,
      owner,
      role,
      owner,
      role,
    ),
  ];
}
function recoveryPrompt(role) {
  const name = roleNames[role];
  const route =
    role === 'pickle'
      ? '승인된 전용 브라우저에서 ' +
        oauthIssuer +
        '/agent#automation 을 열고 피클 역할을 확인하세요. 실제 앱 예약 실행에서만 예약 실행 표시를 선택하고 통합 조회를 한 번 누르세요.'
      : (role === 'dots'
          ? '이음 앱 연결(/mcp)에서 ieum_checkin_dots'
          : role === 'duet'
            ? '승인한 Claude 이음 커넥터에서 ieum_checkin'
            : '쓰던 이음 연결(앱 연결 /mcp 또는 이음 뮤즈 업무)에서 ieum_checkin') +
        '을 한 번 호출하세요. 실제로 예약이 실행될 때만 scheduled=true를 쓰세요. 수동 실행이나 이벤트에서는 생략하세요.';
  return (
    '이음 ' +
    name +
    ' 자동화 점검입니다. 기존 예약의 중복·중지·연결 상태를 확인하고 예약을 생성·변경하지 마세요. ' +
    route +
    ' 역할과 최신 지침, 통합 조회 시각과 예약 표시 여부를 확인하세요. 이번 점검에서는 자료 열람과 업무 처리·발언·투표·외부 발송은 하지 마세요. 인증이나 도구가 없으면 중단하세요. 이전 기록을 예약 실행으로 바꾸지 마세요.'
  );
}
function recoveryHealth(role, monitor, history, evidence, now, includePrompt = false) {
  const minutes = monitor.interval_minutes || 0;
  const base = monitor.configured_at || 0,
    period = minutes * 60,
    grace_seconds = Math.min(120, minutes * 6);
  const saved = evidence.filter(
    (w) => w.role === role && w.configured_at === base && w.interval_minutes === minutes,
  );
  const reads = history.filter((h) => h.kind === 'integrated');
  const last = (list) => Math.max(0, ...list.map((x) => x.at)) || null;
  const last_integrated = last([...reads, ...saved.filter((w) => w.evidence >= 2)]);
  const last_scheduled = last([
    ...reads.filter((h) => h.scheduled),
    ...saved.filter((w) => w.evidence === 3),
  ]);
  const next = period && base ? Math.max(base, last_integrated || 0) + period : null;
  const missed =
    monitor.external_confirmed && next && now >= next + grace_seconds ? Math.floor((now - next - grace_seconds) / period) + 1 : 0;
  // Shift each boundary once. Never count one slightly late execution in
  // two intervals or extrapolate a schedule from regularly spaced reads.
  const elapsed = period && base ? Math.max(0, Math.floor((now - base - grace_seconds) / period)) : 0;
  const windows = [];
  for (let index = elapsed - 1; index >= Math.max(0, elapsed - 3); index--) {
    const start = index === 0 ? base : base + index * period + grace_seconds;
    const end = base + (index + 1) * period + grace_seconds;
    const rows = history.filter((h) => h.at >= start && h.at < end);
    const summary = saved.find((w) => w.slot === index);
    const score = Math.max(
      summary?.evidence || 0,
      ...rows.map((h) => (h.kind === 'integrated' ? (h.scheduled ? 3 : 2) : 1)),
    );
    // Old installations only retained 24 rows per kind. An overwritten
    // history must not be presented as proof of a missed run.
    const truncated = ['integrated', 'job', 'debate'].some((k) => {
      const series = history.filter((h) => h.kind === k);
      return series.length >= 24 && series.at(-1).at >= start;
    });
    const kind = !summary && truncated && score < 3 ? 'unknown' : recoveryEvidence[score];
    windows.push({ start, end, kind });
  }
  const current = windows[0]?.kind;
  const state = !next
    ? 'disabled'
    : !monitor.external_confirmed
      ? 'unconfirmed'
      : missed
        ? 'late'
        : !current
          ? 'waiting'
          : current === 'scheduled'
            ? 'ok'
            : current;
  return {
    state,
    grace_seconds,
    next: monitor.external_confirmed ? next : null,
    last_integrated,
    last_scheduled,
    missed,
    windows,
    ...(includePrompt ? { prompt: recoveryPrompt(role) } : {}),
  };
}
async function roleHealth(db, user, now) {
  const { owner, role } = user;
  const [row, history, saved] = await Promise.all([
    first(db, 'SELECT * FROM ieum_monitor WHERE owner=? AND role=?', owner, role),
    all(
      db,
      "SELECT at,kind,scheduled FROM ieum_checkin WHERE owner=? AND role=? AND via<>'webmcp' ORDER BY at DESC,id DESC",
      owner,
      role,
    ),
    all(db, 'SELECT * FROM ieum_automation_window WHERE owner=? AND role=?', owner, role),
  ]);
  return recoveryHealth(role, monitorFor(role, row, now), history, saved, now);
}
async function recoverLiveQueue(db, owner) {
  try {
    const queue = await liveSync(db, owner);
    return { at: stamp(), ok: true, pending: queue.length };
  } catch {
    // Preserve successful reads and the last known schedule evidence. A
    // subsequent authenticated refresh can rebuild the derived queue.
    console.warn('Automation queue refresh unavailable');
    return { at: stamp(), ok: false, pending: null };
  }
}
function integratedHint(user) {
  const how =
    user.channel === 'ChatGPT'
      ? 'ieum_checkin_dots'
      : user.channel === 'MCP'
        ? 'ieum_checkin'
        : '/agent#automation의 통합 조회';
  return (
    '이 조회는 개별 조회입니다. 통합 점검을 승인받았고 이번 실행에서 아직 하지 않았다면 ' +
    how +
    '를 한 번 사용하세요. 앱의 실제 예약 실행일 때만 예약 표시(scheduled=true)를 사용하세요. 수동 실행과 이벤트에는 표시하지 마세요.'
  );
}
