// PC 연결 도구(ieum-connect) 원격 관리. 계약: daemon/src/remote.rs
// - POST /api/v1/device/report (Bearer: 그 소유자의 REST 조회 키 irp_…, 아무 역할)
//   본문 {device,host,version,roles,cli,status?,paused,runs[≤20],acked[]} → {commands:[{id,type,roles?}],runners:{역할:{runner,interval}}}
//   status: {역할:{state,text}} · PC 창에 보이는 상태 그대로(state는 deviceStates)
// - POST /api/v1/device/disconnect (Bearer: 끊을 역할 자신의 조회 키) {device,role} → 그 키만 폐기 (PC 창의 '연결 끊기')
// - 소유자 API: devices · devicecommand {device,type,roles?} · devicedelete {device}
// PC는 404/405를 '원격 관리 미지원'으로, 401을 '이 역할 키 거부'로 본다. 그 밖의 오류에 두 코드를 쓰지 않는다.
// 명령은 멈춤·재개·지금 확인·연결 해제뿐이고 PC에서 임의 명령을 실행하는 통로는 없다.
// host·version·cli는 PC가 스스로 밝힌 표시용 값: 길이·문자를 제한해 저장하고 신뢰하지 않는다.
const deviceRoleList = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const deviceCommandTypes = ['pause', 'resume', 'check_now', 'disconnect'];
// PC 창과 같은 낱말 (daemon/src/gui/model.rs role_state): 조회 중·작업 중·대기·오류·꺼짐·일시 중지·쉼
const deviceStates = ['ok', 'busy', 'hold', 'error', 'off', 'paused', 'rest'];
const deviceOutcomes = ['ok', 'error', 'timeout', 'skipped'];
// 실패 이유(PC 도구 0.10.0부터): 정한 낱말만 받는다. 오류 문장은 받지 않는다. 표를 바꾸지 않도록 'error:login'처럼 결과 칸에 붙여 저장한다.
// login 로그인 필요 · quota 사용 한도 · unsupported 로그인 방식 지원 종료 · start 실행 도구를 켜지 못함 · stopped PC 도구 종료로 중단 · unknown 그 밖
const deviceReasons = ['login', 'quota', 'unsupported', 'start', 'stopped', 'unknown'];
function deviceRunView({ outcome, ...run }) {
  const [kind, reason] = String(outcome).split(':');
  return { ...run, outcome: kind, ...(deviceReasons.includes(reason) ? { reason } : {}) };
}
// 소유자당 기기 수, 기기당 대기 명령 수, 기기당 실행 기록(최근 200건·30일)
const deviceLimit = 20;
const devicePendingLimit = 20;
const deviceRunKeep = 200;
const deviceRunDays = 30 * 86400;
// 연결 해제: PC가 처리(ack)하면 바로, 10분 안에 ack가 없으면 다음 cron에서 그 역할 조회 키를 폐기
const deviceDisconnectWait = 600;
// 처리됐거나 오래 대기한 명령은 7일 뒤 정리
const deviceCommandKeep = 7 * 86400;
const devicePaths = ['devices', 'devicecommand', 'devicedelete'];
const deviceIdPattern = /^[a-f0-9]{32,64}$/;
const deviceCommandId = /^[a-f0-9]{40}$/;
// A command the PC still has to see. A disconnect whose keys the server already revoked is not
// sent again: after the PC is set up anew (same device ID, new keys) it would remove the new keys.
const deviceOpen = "acked IS NULL AND NOT (type='disconnect' AND revoked IS NOT NULL)";
const deviceRevision = /^[a-f0-9]{40}$/;
// Role → key revision this PC authenticated a report with (ieum_connect_device.keys).
function deviceKeysOf(text) {
  const v = deviceJson(text, {});
  const out = {};
  if (v && typeof v === 'object' && !Array.isArray(v))
    for (const role of deviceRoleList) if (typeof v[role] === 'string' && deviceRevision.test(v[role])) out[role] = v[role];
  return out;
}

// Display text from the PC: no control characters, trimmed, at most n characters.
function deviceText(v, n) {
  if (typeof v !== 'string') return null;
  const clean = v.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim();
  return clean ? [...clean].slice(0, n).join('') : null;
}
const deviceRolesOf = (list) =>
  Array.isArray(list) ? deviceRoleList.filter((r) => list.includes(r)) : [];
function deviceJson(text, fallback) {
  try {
    const v = JSON.parse(text);
    return v ?? fallback;
  } catch {
    return fallback;
  }
}
// Report body → clean values. Unknown fields are ignored (newer PC tools may send more).
function deviceInput(input) {
  ensure(input && typeof input === 'object' && !Array.isArray(input), 400, '보고 형식을 확인하세요.');
  ensure(typeof input.device === 'string' && deviceIdPattern.test(input.device), 400,
    '기기 ID 형식을 확인하세요. 예: 32자리 소문자 16진수');
  const roles = deviceRolesOf(input.roles);
  const cli = {};
  if (input.cli && typeof input.cli === 'object' && !Array.isArray(input.cli))
    for (const role of deviceRoleList) {
      const v = input.cli[role];
      if (typeof v === 'string' && /^[A-Za-z0-9_.+-]{1,24}$/.test(v)) cli[role] = v.toLowerCase();
    }
  // 옛 PC 도구(0.6.0 이하)는 status를 보내지 않는다 → null
  let status = null;
  if (input.status && typeof input.status === 'object' && !Array.isArray(input.status)) {
    status = {};
    for (const role of roles) {
      const v = input.status[role];
      if (v && typeof v === 'object' && deviceStates.includes(v.state)) status[role] = { state: v.state, text: deviceText(v.text, 80) || '' };
    }
  }
  const version = typeof input.version === 'string' && /^[0-9A-Za-z.+_-]{1,32}$/.test(input.version) ? input.version : null;
  const now = stamp();
  const runs = [];
  // At most 20 per report (the PC sends at most 20). Bad entries are dropped, not rejected:
  // a 400 would make the PC resend the same runs forever.
  for (const r of Array.isArray(input.runs) ? input.runs.slice(0, 20) : []) {
    if (!r || typeof r !== 'object' || !deviceRoleList.includes(r.role) || !deviceOutcomes.includes(r.outcome)) continue;
    const at = typeof r.at === 'string' && r.at.length <= 40 ? Math.floor(Date.parse(r.at) / 1000) : NaN;
    if (!Number.isFinite(at) || at < now - deviceRunDays || at > now + 300) continue;
    const seconds = Number.isFinite(r.seconds) ? Math.min(86400, Math.max(0, Math.floor(r.seconds))) : 0;
    const reason = r.outcome === 'error' && deviceReasons.includes(r.reason) ? ':' + r.reason : '';
    runs.push({ role: r.role, at, outcome: r.outcome + reason, seconds });
  }
  const acked = Array.isArray(input.acked)
    ? [...new Set(input.acked.filter((id) => typeof id === 'string' && deviceCommandId.test(id)))].slice(0, 200)
    : [];
  return {
    device: input.device,
    host: deviceText(input.host, 64),
    version,
    roles,
    cli,
    status,
    paused: input.paused === true,
    runs,
    acked,
  };
}
// Revoke the REST keys of disconnect commands that the PC acknowledged, or that waited 10 minutes.
// Only the key revision recorded with the command goes: a key the owner issued again later stays.
// owner null: every owner (cron).
async function deviceRevokeDue(db, owner = null, now = stamp()) {
  const mine = owner === null ? '' : ' AND c.owner=?';
  const args = owner === null ? [] : [owner];
  const [gone] = await db.batch([
    q(db, `DELETE FROM ieum_rest_poll WHERE EXISTS (SELECT 1 FROM ieum_connect_command c, json_each(c.keys) k
      WHERE c.owner=ieum_rest_poll.owner AND c.type='disconnect' AND c.revoked IS NULL
      AND (c.acked IS NOT NULL OR c.created<=?) AND k.key=ieum_rest_poll.role AND k.value=ieum_rest_poll.revision${mine})
      RETURNING owner,role`, now - deviceDisconnectWait, ...args),
    q(db, `UPDATE ieum_connect_command SET revoked=? WHERE type='disconnect' AND revoked IS NULL
      AND (acked IS NOT NULL OR created<=?)${owner === null ? '' : ' AND owner=?'}`, now, now - deviceDisconnectWait, ...args),
  ]);
  const byOwner = {};
  for (const r of gone?.results || []) (byOwner[r.owner] ||= []).push(r.role);
  for (const [who, list] of Object.entries(byOwner))
    await securityLog(db, who, 'device_revoke', null, { roles: deviceRoleList.filter((r) => list.includes(r)) });
  return gone?.results?.length || 0;
}
async function deviceReport(db, req) {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST' });
  const rejected = () =>
    json({ error: '이 PC의 REST 조회 키를 확인하세요. 협업실에서 다시 연결하세요.' }, 401, {
      'WWW-Authenticate': 'Bearer realm="ieum-rest"',
    });
  const token = /^Bearer (irp_[a-f0-9]{40})$/.exec(req.headers.get('authorization') || '')?.[1];
  if (!token) return rejected();
  // Same rule as the role poll (restRead): any role's live key, unused for less than 60 days.
  const actor = await first(
    db,
    `SELECT owner,role,revision FROM ieum_rest_poll WHERE digest=?
     AND max(issued_at,coalesce(last_poll,0),coalesce(last_test,0),coalesce(grace,0))>?`,
    await hash(token),
    stamp() - linkIdle,
  );
  if (!actor) return rejected();
  const owner = actor.owner;
  ensure(Number(req.headers.get('content-length') || 0) <= 32768, 413, '보고가 너무 깁니다.');
  const raw = await req.text();
  ensure(raw.length <= 32768, 413, '보고가 너무 깁니다.');
  const input = deviceInput(deviceJson(raw, null));
  const now = stamp();
  const known = await first(db, 'SELECT device,keys FROM ieum_connect_device WHERE owner=? AND device=?', owner, input.device);
  if (!known) {
    const n = await first(db, 'SELECT count(*) AS n FROM ieum_connect_device WHERE owner=?', owner);
    ensure((n?.n || 0) < deviceLimit, 409,
      'PC가 ' + deviceLimit + '대를 넘었습니다. 협업실 보안 화면에서 안 쓰는 PC를 삭제하세요.');
  }
  const meta = await reqMeta(req, db);
  // The key this report came with belongs to this PC (the server never sees the PC's other keys).
  const keys = { ...deviceKeysOf(known?.keys), [actor.role]: actor.revision };
  const writes = [
    q(db, `INSERT INTO ieum_connect_device(owner,device,host,version,roles,cli,paused,first_seen,last_seen,ip_hash,country,keys,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,device) DO UPDATE SET host=excluded.host,version=excluded.version,
      roles=excluded.roles,cli=excluded.cli,paused=excluded.paused,last_seen=excluded.last_seen,
      ip_hash=excluded.ip_hash,country=excluded.country,keys=excluded.keys,status=excluded.status`,
    owner, input.device, input.host, input.version, JSON.stringify(input.roles), JSON.stringify(input.cli),
    Number(input.paused), now, now, meta.ip_hash, meta.country, JSON.stringify(keys),
    input.status && JSON.stringify(input.status)),
  ];
  for (const r of input.runs)
    writes.push(q(db, `INSERT OR IGNORE INTO ieum_connect_run(owner,device,role,at,outcome,seconds) VALUES(?,?,?,?,?,?)`,
      owner, input.device, r.role, r.at, r.outcome, r.seconds));
  if (input.runs.length)
    writes.push(q(db, `DELETE FROM ieum_connect_run WHERE owner=? AND device=? AND (at<? OR id NOT IN
      (SELECT id FROM ieum_connect_run WHERE owner=? AND device=? ORDER BY at DESC,id DESC LIMIT ${deviceRunKeep}))`,
    owner, input.device, now - deviceRunDays, owner, input.device));
  // Only this owner's commands for this device can be acknowledged.
  if (input.acked.length)
    writes.push(q(db, `UPDATE ieum_connect_command SET acked=? WHERE owner=? AND device=? AND acked IS NULL
      AND id IN (SELECT value FROM json_each(?))`, now, owner, input.device, JSON.stringify(input.acked)));
  await db.batch(writes);
  if (!known)
    await securityLog(db, owner, 'device_new', req, { host: input.host, roles: input.roles, version: input.version });
  if (input.acked.length) await deviceRevokeDue(db, owner, now);
  // Commands not yet acknowledged, oldest first. An acknowledged command is never sent again.
  const pending = await all(db, `SELECT id,type,roles FROM ieum_connect_command WHERE owner=? AND device=? AND ${deviceOpen}
    ORDER BY created,rowid LIMIT ${devicePendingLimit}`, owner, input.device);
  return json({
    runners: runnerForPc(await runnerRows(db, owner)),
    commands: pending.map((c) => {
      const roles = c.roles ? deviceRolesOf(deviceJson(c.roles, [])) : null;
      return roles ? { id: c.id, type: c.type, roles } : { id: c.id, type: c.type };
    }),
  });
}
// PC 창에서 연결 끊기. 보낸 조회 키 하나만 폐기한다: 같은 역할의 다른 키, MCP 키, 앱 연결, 실행 방식은 그대로.
async function deviceLeave(db, req) {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST' });
  const token = /^Bearer (irp_[a-f0-9]{40})$/.exec(req.headers.get('authorization') || '')?.[1];
  const digest = token && (await hash(token));
  const actor = digest && (await first(db, 'SELECT owner,role,revision FROM ieum_rest_poll WHERE digest=?', digest));
  if (!actor) return json({ error: '이미 끊긴 연결입니다.' }, 401, { 'WWW-Authenticate': 'Bearer realm="ieum-rest"' });
  ensure(Number(req.headers.get('content-length') || 0) <= 1024, 413);
  const input = await req.json().catch(() => null);
  ensure(input && typeof input === 'object' && Object.keys(input).length === 2 && input.role === actor.role &&
    typeof input.device === 'string' && deviceIdPattern.test(input.device), 400, '요청 형식을 확인하세요.');
  const { owner, role } = actor;
  const row = await first(db, 'SELECT host,roles,cli,status,keys FROM ieum_connect_device WHERE owner=? AND device=?', owner, input.device);
  const writes = [q(db, 'DELETE FROM ieum_rest_poll WHERE digest=? AND owner=?', digest, owner)];
  if (row) {
    // 다음 보고를 기다리지 않고 협업실 PC 목록에서도 바로 뺀다 (마지막 비서면 더 보고하지 않는다)
    const without = (text) => {
      const v = deviceJson(text, null);
      if (v && typeof v === 'object') delete v[role];
      return v && JSON.stringify(v);
    };
    writes.push(q(db, 'UPDATE ieum_connect_device SET roles=?,cli=?,status=?,keys=?,last_seen=? WHERE owner=? AND device=?',
      JSON.stringify(deviceRolesOf(deviceJson(row.roles, [])).filter((r) => r !== role)),
      without(row.cli) || '{}', without(row.status), without(row.keys) || '{}', stamp(), owner, input.device));
  }
  await db.batch(writes);
  await securityLog(db, owner, 'device_revoke', req, { roles: [role], host: row?.host });
  return json({ ok: true, role });
}
function deviceView(row, runs, pending) {
  return {
    device: row.device,
    host: row.host || '',
    version: row.version || '',
    roles: deviceRolesOf(deviceJson(row.roles, [])),
    cli: deviceJson(row.cli, {}),
    status: row.status ? deviceJson(row.status, null) : null,
    paused: !!row.paused,
    first_seen: row.first_seen,
    last_seen: row.last_seen,
    country: row.country || null,
    runs,
    pending,
  };
}
async function deviceAction(db, owner, path, data, req) {
  ensure(data && typeof data === 'object' && !Array.isArray(data), 400, '요청 형식을 확인하세요.');
  if (path === 'devices') {
    ensure(!Object.keys(data).length, 400, '요청 형식을 확인하세요.');
    const [rows, runs, pending] = await Promise.all([
      all(db, 'SELECT * FROM ieum_connect_device WHERE owner=? ORDER BY last_seen DESC', owner),
      memoAll(db, `SELECT device,role,at,outcome,seconds FROM (SELECT device,role,at,outcome,seconds,
        row_number() OVER (PARTITION BY device ORDER BY at DESC,id DESC) AS n FROM ieum_connect_run WHERE owner=?)
        WHERE n<=10 ORDER BY at DESC`, owner),
      all(db, `SELECT id,device,type,roles,created FROM ieum_connect_command WHERE owner=? AND ${deviceOpen}
        ORDER BY created,rowid`, owner),
    ]);
    return {
      limit: deviceLimit,
      devices: rows.map((row) =>
        deviceView(
          row,
          runs.filter((r) => r.device === row.device).map(({ device, ...r }) => deviceRunView(r)),
          pending
            .filter((c) => c.device === row.device)
            .map((c) => ({ id: c.id, type: c.type, roles: c.roles ? deviceRolesOf(deviceJson(c.roles, [])) : null, created: c.created })),
        ),
      ),
    };
  }
  ensure(typeof data.device === 'string' && deviceIdPattern.test(data.device), 400, 'PC를 다시 고르세요.');
  const device = await first(db, 'SELECT * FROM ieum_connect_device WHERE owner=? AND device=?', owner, data.device);
  ensure(device, 409, '이 PC가 목록에 없습니다. 새로고침하세요.');
  if (path === 'devicedelete') {
    ensure(Object.keys(data).length === 1, 400, '요청 형식을 확인하세요.');
    // A pending disconnect still revokes its keys on time; everything else of this PC goes.
    await db.batch([
      q(db, `DELETE FROM ieum_connect_command WHERE owner=? AND device=? AND NOT (type='disconnect' AND revoked IS NULL)`,
        owner, data.device),
      q(db, 'DELETE FROM ieum_connect_run WHERE owner=? AND device=?', owner, data.device),
      q(db, 'DELETE FROM ieum_connect_device WHERE owner=? AND device=?', owner, data.device),
    ]);
    await securityLog(db, owner, 'device_delete', req, { host: device.host });
    return { ok: true };
  }
  ensure(path === 'devicecommand', 404, '경로를 확인하세요.');
  ensure(Object.keys(data).every((k) => ['device', 'type', 'roles'].includes(k)), 400, '요청 형식을 확인하세요.');
  ensure(deviceCommandTypes.includes(data.type), 400, '명령을 확인하세요. 예: pause, resume, check_now, disconnect');
  let roles = null;
  if (data.roles !== undefined && data.roles !== null) {
    ensure(Array.isArray(data.roles) && data.roles.length >= 1 && data.roles.length <= 5 &&
      data.roles.every((r) => deviceRoleList.includes(r)), 400, '역할을 확인하세요. 예: ["dots"]');
    roles = deviceRolesOf(data.roles);
  }
  const running = deviceRolesOf(deviceJson(device.roles, []));
  let keys = null;
  if (data.type === 'disconnect') {
    // Only roles this PC runs: another PC's connection for the same role must stay.
    const targets = roles ? roles.filter((r) => running.includes(r)) : running;
    ensure(targets.length, 409, '이 PC에서 실행 중인 역할이 아닙니다. 예: 이 PC가 닷츠만 쓰면 ["dots"]');
    // roles is what the PC set at start and may be stale: the role's key may since have gone to another PC.
    // Revoke a key only when it is this PC's:
    // - the PC reported with this revision, or
    // - the PC never reported with this role, the key is older than the PC's first report,
    //   and no other PC reported with it.
    // A key that fails the test stays on the server; the PC still removes its own copy when it acts on the command.
    const [live, others] = await Promise.all([
      all(db, `SELECT role,revision,issued_at FROM ieum_rest_poll WHERE owner=?
        AND role IN (SELECT value FROM json_each(?))`, owner, JSON.stringify(targets)),
      all(db, 'SELECT keys FROM ieum_connect_device WHERE owner=? AND device!=?', owner, data.device),
    ]);
    const mine = deviceKeysOf(device.keys);
    const taken = new Set(others.flatMap((o) => Object.entries(deviceKeysOf(o.keys)).map(([r, v]) => r + ':' + v)));
    const own = (k) => mine[k.role]
      ? mine[k.role] === k.revision
      : k.issued_at <= device.first_seen && !taken.has(k.role + ':' + k.revision);
    keys = JSON.stringify(Object.fromEntries(live.filter(own).map((r) => [r.role, r.revision])));
  }
  const rolesText = roles ? JSON.stringify(roles) : null;
  // The same command still waiting is not queued twice.
  const same = await first(db, `SELECT id FROM ieum_connect_command WHERE owner=? AND device=? AND ${deviceOpen}
    AND type=? AND coalesce(roles,'')=coalesce(?,'')`, owner, data.device, data.type, rolesText);
  if (same) return { id: same.id, queued: false };
  const waiting = await first(db, `SELECT count(*) AS n FROM ieum_connect_command WHERE owner=? AND device=? AND ${deviceOpen}`,
    owner, data.device);
  ensure((waiting?.n || 0) < devicePendingLimit, 429, 'PC가 아직 처리하지 않은 명령이 많습니다. PC가 켜져 있는지 확인하세요.');
  const id = random();
  await run(db, `INSERT INTO ieum_connect_command(id,owner,device,type,roles,keys,created) VALUES(?,?,?,?,?,?,?)`,
    id, owner, data.device, data.type, rolesText, keys, stamp());
  await securityLog(db, owner, 'device_command', req, { type: data.type, roles: roles || running, host: device.host });
  return { id, queued: true };
}
// Cron: overdue disconnects, old runs and settled commands.
async function deviceSweep(db) {
  if (!db) return;
  const now = stamp();
  await deviceRevokeDue(db, null, now);
  await db.batch([
    q(db, 'DELETE FROM ieum_connect_run WHERE at<?', now - deviceRunDays),
    q(db, `DELETE FROM ieum_connect_command WHERE created<? AND NOT (type='disconnect' AND revoked IS NULL)`,
      now - deviceCommandKeep),
  ]);
}
