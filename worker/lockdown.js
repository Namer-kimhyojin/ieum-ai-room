// '모두 끊기' (lockdown): ends every agent connection of this owner at once.
// The router (worker/index.js, POST /api/lockdown) already requires a fresh passkey check (step-up)
// and passes { sessions: boolean }: also sign out every other owner session (this device stays).
// One D1 batch (a single transaction): every credential goes, or none does.
// Kept: jobs, debates, files, guidance, policies, delivery history and the security log.
const lockdownRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
// What each count means, in the order the room lists them.
const lockdownKinds = ['browser', 'mcp', 'rest', 'app', 'oauth', 'muse_work', 'muse_trial', 'trigger', 'events', 'cloud', 'pending'];
async function lockdown(db, owner, env, req, options = {}) {
  const t = stamp();
  // Owner sessions exist only with the built-in passkey sign-in (no owner column: one owner per install).
  const passkey = authMode === 'passkey';
  const signOut = options.sessions === true && passkey;
  const current = env?.ownerSession?.hash || '';
  const statements = [
    // Agent browsers (session cookie), browser invites and pairing requests, MCP keys.
    q(
      db,
      `DELETE FROM ieum_link WHERE owner=? RETURNING role, session IS NOT NULL AS browser,
       mcp_hash IS NOT NULL AS mcp, (invite IS NOT NULL OR pair_ticket IS NOT NULL) AND session IS NULL AS pending`,
      owner,
    ),
    // REST poll keys (PC connector). The app's keys are in ieum_role_key, deleted last.
    q(db, 'DELETE FROM ieum_rest_poll WHERE owner=? RETURNING role', owner),
    // App connections (/connect OAuth: ChatGPT, Codex, Claude …), pending consents included.
    q(db, 'DELETE FROM ieum_connect_grant WHERE owner=? RETURNING role, issued IS NOT NULL AS live', owner),
    // Duet OAuth (Claude), Muse work and Muse status OAuth.
    q(db, 'DELETE FROM ieum_duet_oauth WHERE owner=? RETURNING issued IS NOT NULL AS live', owner),
    q(db, 'DELETE FROM ieum_muse_work WHERE owner=? RETURNING issued IS NOT NULL AS live', owner),
    q(db, 'DELETE FROM ieum_muse_trial WHERE owner=? RETURNING issued IS NOT NULL AS live', owner),
    // Duet routine trigger: the encrypted Fire URL and token go with the row.
    q(db, 'DELETE FROM ieum_claude_wake WHERE owner=? RETURNING owner', owner),
    // Dots MCP event subscriptions and their pending deliveries (same as revokeDotsSubscriptions).
    q(db, 'DELETE FROM ieum_dots_delivery WHERE subscription IN (SELECT id FROM ieum_dots_subscription WHERE owner=?)', owner),
    q(db, 'DELETE FROM ieum_dots_subscription WHERE owner=? RETURNING id', owner),
    // Dots cloud run: off, the chosen model stays.
    q(db, 'UPDATE ieum_dots_cloud SET enabled=0, updated=? WHERE owner=? AND enabled<>0 RETURNING owner', t, owner),
    // PC connector pairing: approved keys not yet picked up, and (single-owner passkey install)
    // every code still waiting, so a code someone else started cannot be approved later.
    q(
      db,
      'DELETE FROM ieum_connect_pair WHERE owner=? OR (owner IS NULL AND ?=1) RETURNING owner IS NOT NULL AS approved',
      owner,
      passkey ? 1 : 0,
    ),
    // PC remote management (worker/devices.js): the device list and every command still waiting.
    // The REST keys these PCs used are already gone above. Run history stays.
    q(db, 'DELETE FROM ieum_connect_command WHERE owner=? RETURNING acked IS NULL AS waiting', owner),
    q(db, 'DELETE FROM ieum_connect_device WHERE owner=? RETURNING device', owner),
  ];
  // 앱의 조회 키와 PC 연결 도구의 연결 키. 멈춘 키의 기록도 남기지 않는다.
  statements.push(q(db, 'DELETE FROM ieum_role_key WHERE owner=? RETURNING role,kind,retired_at IS NULL AS live', owner));
  if (signOut) statements.push(q(db, 'DELETE FROM ieum_owner_session WHERE hash<>? RETURNING created', current));
  const results = await db.batch(statements);
  const rows = (i) => results[i]?.results || [];
  const roles = Object.fromEntries(lockdownRoles.map((r) => [r, Object.fromEntries(lockdownKinds.map((k) => [k, 0]))]));
  const add = (role, kind, n = 1) => {
    if (roles[role] && n) roles[role][kind] += n;
  };
  for (const r of rows(0)) {
    add(r.role, 'browser', Number(!!r.browser));
    add(r.role, 'mcp', Number(!!r.mcp));
    add(r.role, 'pending', Number(!!r.pending));
  }
  for (const r of rows(1)) add(r.role, 'rest');
  for (const r of rows(13)) if (r.live) add(r.role, r.kind);
  for (const r of rows(2)) if (r.live) add(r.role, 'app');
  add('duet', 'oauth', rows(3).filter((r) => r.live).length);
  add('muse', 'muse_work', rows(4).filter((r) => r.live).length);
  add('muse', 'muse_trial', rows(5).filter((r) => r.live).length);
  add('duet', 'trigger', rows(6).length);
  add('dots', 'events', rows(8).length);
  add('dots', 'cloud', rows(9).length);
  const pairs = rows(10);
  // PCs listed in remote management, and commands they had not picked up yet.
  const devices = rows(12).length,
    commands = rows(11).filter((r) => r.waiting).length;
  const counts = Object.fromEntries(lockdownRoles.map((r) => [r, lockdownKinds.reduce((n, k) => n + roles[r][k], 0)]));
  const out = {
    ok: true,
    at: t,
    counts,
    roles,
    pc: { approved: pairs.filter((r) => r.approved).length, waiting: pairs.filter((r) => !r.approved).length },
    // Remote management: PCs removed from the list (counted in total) and their waiting commands.
    devices,
    device_commands: commands,
    total: Object.values(counts).reduce((a, b) => a + b, 0) + pairs.length + devices,
    sessions: signOut ? rows(14).length : null,
    kept: '업무·토론·파일·지침은 그대로입니다.',
    // The PC connector gets 401 on its next poll; the room shows this line and the one-line installer.
    pc_notice: 'PC 연결 도구에서 ‘다시 연결’을 누르세요.',
    // PC 연결 도구를 내려받을 수 없는 설치본(ChatGPT Sites 등)에는 실행 명령을 보여 주지 않는다.
    ...(connectCommand(oauthIssuer) ? { pc_command: connectCommand(oauthIssuer) } : {}),
  };
  await securityLog(db, owner, 'lockdown', req, {
    total: out.total,
    pickle: counts.pickle,
    duet: counts.duet,
    muse: counts.muse,
    dots: counts.dots,
    pc: pairs.length,
    devices,
    sessions: out.sessions,
  });
  return out;
}
