// A poll credential cannot be used for login, an MCP call, a file download or
// any write. Never pass its holder to a workflow handler as an agent.
const restRoles = ['pickle', 'muse', 'dots'];
// Every role can hold a read-only poll key for the unified PC connector (ieum-connect).
const pollRoles = [...restRoles, 'duet', 'gemini', 'grok'];
const restRoot = (role) => oauthIssuer + '/api/v1/' + role;
async function restOverview(db, owner) {
  const rows = await all(
    db,
    `SELECT role,revision,issued_at,last_test,last_poll,previous_poll,polls,last_ready,
    max(issued_at,coalesce(last_poll,0),coalesce(last_test,0),coalesce(grace,0))+${linkIdle} AS expires_at
    FROM ieum_rest_poll WHERE owner=?`,
    owner,
  );
  const native = await all(
    db,
    'SELECT role,last_test,last_poll,previous_poll,polls,last_ready FROM ieum_rest_native WHERE owner=?',
    owner,
  );
  return pollRoles.map((role) => {
    const row = rows.find((r) => r.role === role);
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
    };
  });
}
async function restManage(db, owner, input) {
  const { role, action, revision } = input;
  ensure(Object.keys(input).length === 3 && pollRoles.includes(role) && ['issue', 'revoke'].includes(action));
  ensure(
    (action === 'issue' && revision === null) ||
      (typeof revision === 'string' && /^[a-f0-9]{40}$/.test(revision)),
  );
  const conflict = '조회 키가 이미 변경되었습니다. 새로고침한 뒤 상태를 확인하세요.';
  if (action === 'revoke') {
    const gone = await first(
      db,
      'DELETE FROM ieum_rest_poll WHERE owner=? AND role=? AND revision=? RETURNING role',
      owner,
      role,
      revision,
    );
    ensure(gone, 409, conflict);
    return { ok: true };
  }
  const token = 'irp_' + random(),
    fresh = random(),
    digest = await hash(token),
    at = stamp();
  // First issuance and replacement have separate preconditions. A stale
  // replacement must not recreate a credential after the owner revoked it.
  const saved =
    revision === null
      ? await first(
          db,
          `INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)
       ON CONFLICT(owner,role) DO NOTHING RETURNING revision`,
          owner,
          role,
          digest,
          fresh,
          at,
        )
      : await first(
          db,
          `UPDATE ieum_rest_poll SET digest=?,revision=?,issued_at=?,polls=0,
       last_test=NULL,last_poll=NULL,previous_poll=NULL,last_ready=NULL
       WHERE owner=? AND role=? AND revision=? RETURNING revision`,
          digest,
          fresh,
          at,
          owner,
          role,
          revision,
        );
  ensure(saved, 409, conflict);
  return { ok: true, token, revision: fresh };
}
async function restRead(db, req, role, scheduled) {
  if (req.method !== 'GET') return json({ error: 'GET only' }, 405, { Allow: 'GET' });
  ensure(!new URL(req.url).search, 400, '조회 주소에는 매개변수를 넣지 마세요.');
  const rejected = () =>
    json({ error: '이 역할의 REST 조회 키를 확인하세요.' }, 401, {
      'WWW-Authenticate': 'Bearer realm="ieum-rest"',
    });
  const auth = req.headers.get('authorization'),
    key = req.headers.get('x-ieum-key');
  if ((auth === null) === (key === null)) return rejected();
  const token = auth === null ? key : /^Bearer (irp_[a-f0-9]{40})$/i.exec(auth)?.[1];
  if (!token || !/^irp_[a-f0-9]{40}$/.test(token)) return rejected();
  const digest = await hash(token);
  // A key unused for 60 days (linkIdle) stops working; '조회 키 교체' issues a fresh one.
  const actor = await first(
    db,
    'SELECT owner FROM ieum_rest_poll WHERE digest=? AND role=? AND max(issued_at,coalesce(last_poll,0),coalesce(last_test,0),coalesce(grace,0))>?',
    digest,
    role,
    stamp() - linkIdle,
  );
  if (!actor) return rejected();
  const owner = actor.owner;
  if (await roleIsOff(db, owner, role)) return json({ error: roleOffMessage(role), role_off: true }, 403);
  const signal = await restSignals(db, owner, role, scheduled);
  const { checked_at: now, ready } = signal;
  await usageCheck(db, owner, role, ready);
  // Use the live credential in the final conditional update to catch a key
  // replacement/revocation while projecting the events.
  const recorded = scheduled
    ? await first(
        db,
        `UPDATE ieum_rest_poll SET polls=polls+1,
        previous_poll=CASE WHEN last_poll IS NULL OR last_poll<? THEN last_poll ELSE previous_poll END,
        last_ready=CASE WHEN last_poll IS NULL OR last_poll<=? THEN ? ELSE last_ready END,
        last_poll=max(coalesce(last_poll,0),?) WHERE owner=? AND role=? AND digest=? RETURNING role`,
        now,
        now,
        ready,
        now,
        owner,
        role,
        digest,
      )
    : await first(
        db,
        'UPDATE ieum_rest_poll SET last_test=max(coalesce(last_test,0),?) WHERE owner=? AND role=? AND digest=? RETURNING role',
        now,
        owner,
        role,
        digest,
      );
  if (!recorded) return rejected();
  return json({ ...signal, scheduled });
}
async function restSignals(db, owner, role, scheduled) {
  // Reconstruct today's requests without marking events as seen, performing
  // a full check-in, restarting work or triggering a downstream delivery.
  const [events, urgent, previous] = await Promise.all([
    liveSources(db, owner, role),
    all(
      db,
      'SELECT event_id FROM ieum_attention WHERE owner=? AND role=? AND done IS NULL AND urgent=1',
      owner,
      role,
    ),
    scheduled ? first(db,`SELECT coalesce(
      (SELECT revision FROM ieum_checkin WHERE owner=? AND role=? AND kind='integrated' ORDER BY id DESC LIMIT 1),
      (SELECT revision FROM ieum_guidance WHERE owner=? AND role=? ORDER BY sent_at DESC LIMIT 1)
    ) AS revision WHERE coalesce((SELECT json_extract(settings,'$.enabled')
      FROM ieum_policy WHERE owner=?),1)=1`,owner,role,owner,role,owner) : null,
  ]);
  const refresh = !!previous?.revision && previous.revision !== roleSkills[role].revision;
  const priorities = new Set(urgent.map((row) => row.event_id));
  const isTask = (e) => ['job', 'report', 'turn'].includes(e.kind);
  const report = e => role==='pickle' && e?.scope==='job' && e.kind==='report';
  const rank = (e) => (priorities.has(e.event_id) ? 0 : 4) + (report(e) ? 0 : e.kind === 'mention' ? 1 : isTask(e) ? 2 : 3);
  const firstEvent = events.sort((a, b) => rank(a) - rank(b) || a.at - b.at || a.id - b.id)[0];
  const ready = events.filter(isTask).length;
  const plans = role === 'pickle' ? await pendingPlans(db, owner) : [];
  // 결과물: 새 요청·수정 요청만 알립니다(접수한 건은 진행 중이라 다시 깨우지 않음). 처리는 통합 조회·ieum_files로.
  const made = (await deliverableQueue(db, owner, role)).filter((d) => d.status !== 'accepted');
  const now = stamp();
  return {
    role,
    checked_at: now,
    poll_after_seconds: role === 'dots' ? 3600 : 300,
    needs_attention: !!firstEvent || refresh || plans.length > 0 || made.length > 0,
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
  };
}

// Secure reuse is opt-in at the transport. The same origin browser and
// the work OAuth resource each authenticate their own request. No credential
// or delegated grant ever crosses between the two or into setup instructions.
async function restNative(db, owner, role, scheduled, condition, bindings) {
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
  return json({ ...signal, scheduled });
}
async function restPickle(db, req, scheduled) {
  const url = new URL(req.url);
  ensure(req.method === 'GET', 405);
  ensure(!url.search, 400);
  ensure(!req.headers.has('origin') || req.headers.get('origin') === url.origin, 403);
  ensure(!req.headers.has('sec-fetch-site') || req.headers.get('sec-fetch-site') === 'same-origin', 403);
  const session = deviceCookie(req);
  ensure(session && !req.headers.has('authorization') && !req.headers.has('x-ieum-key'), 401);
  const digest = await hash(session);
  const condition = `SELECT owner FROM ieum_link WHERE session=? AND role='pickle' AND ${activeSession}`;
  const actor = await first(db, condition, digest, policyChange);
  ensure(actor, 401, '승인된 피클 전용 브라우저에서만 조회하세요.');
  // Polling counts as use, so an open Pickle browser does not reach the 60-day limit.
  await run(db, "UPDATE ieum_link SET seen=? WHERE session=? AND role='pickle'", stamp(), digest);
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
      approve: oauthIssuer + '/room#operations' });
  }
  ensure(Object.keys(input).length === 1 && typeof input.device === 'string' && /^[a-f0-9]{80}$/.test(input.device), 400, '요청 형식을 확인하세요.');
  const key = await hash(input.device);
  const row = await first(db, 'SELECT owner,role,roles,mcp,approved FROM ieum_connect_pair WHERE device=? AND created>=?', key, now - pairTtl);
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
    const token = 'irp_' + random(), issued = { role, token };
    if (withMcp) issued.mcp_key = 'ieum_' + random() + random();
    keys.push(issued);
    // Replaces any existing key for this role, the same as '조회 키 교체'.
    writes.push(q(db, `INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) SELECT ?,?,?,?,? WHERE ${claimed}
      ON CONFLICT(owner,role) DO UPDATE SET digest=excluded.digest,revision=excluded.revision,issued_at=excluded.issued_at,
      polls=0,last_test=NULL,last_poll=NULL,previous_poll=NULL,last_ready=NULL`, owner, role, await hash(token), random(), now, ...mine));
    // Same as 'MCP 키 발급' (manageKey): the role's previous MCP key stops working.
    if (withMcp) writes.push(q(db, `INSERT INTO ieum_link(owner,role,mcp_hash,mcp_issued) SELECT ?,?,?,? WHERE ${claimed}
      ON CONFLICT(owner,role) DO UPDATE SET mcp_hash=excluded.mcp_hash,mcp_issued=excluded.mcp_issued,mcp_seen=NULL,mcp_grace=NULL`,
    owner, role, await hash(issued.mcp_key), now, ...mine));
  }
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
  return {
    roles: row.roles,
    mcp: row.mcp,
    host: row.host || '',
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
  ensure(Object.keys(input).every((k) => ['code', 'mcp', 'roles'].includes(k)), 400, '요청 형식을 확인하세요.');
  ensure(input.mcp === undefined || typeof input.mcp === 'boolean', 400, 'mcp 값은 true 또는 false입니다.');
  const row = await pairFind(db, input.code);
  let roles = row.roles;
  if (input.roles !== undefined) {
    ensure(Array.isArray(input.roles) && input.roles.length >= 1 && input.roles.length <= 5 && new Set(input.roles).size === input.roles.length &&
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
  return { ok: true, role: roles[0], roles, mcp: withMcp, from: row.country ?? null };
}

// GET /connect.ps1 (public): `irm <origin>/connect.ps1 | iex` downloads the PC tool from this
// Worker's static assets, checks SHA-256 and starts the setup wizard. Nothing else runs.
// files: { 'ieum-connect.exe': sha256, 'ieum-connect-tray.exe'?: sha256 } from scripts/build.mjs, or null.
// update=true (/connect.ps1?update=1, PC 도구의 '업데이트' 버튼): 같은 내려받기·검증·교체 뒤 설치 창 없이 트레이만 다시 켠다.
function connectScript(origin, files, update = false) {
  const sha = /^[a-f0-9]{64}$/;
  const names = ['ieum-connect.exe', 'ieum-connect-tray.exe'].filter((n) => sha.test(files?.[n] || ''));
  const valid = /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(origin);
  const head = ['# 이음 PC 연결 도구 ' + (update ? '업데이트' : '설치'), '# 사용법: irm ' + (valid ? origin : '<협업실 주소>') + '/connect.ps1 | iex', ''];
  if (!valid || !names.includes('ieum-connect.exe'))
    return [...head,
      '& {',
      "  Write-Host '이음 PC 연결 도구: 실행 파일이 아직 배포되지 않았습니다.' -ForegroundColor Yellow",
      "  Write-Host '이 협업실에서는 PC 연결 도구를 내려받을 수 없습니다. (Cloudflare 설치본에서 관리자가 배포)'",
      "  Write-Host '대신 협업 운영 > 역할별 세부 설정 > 자동 실행의 [앱 자체 방식]을 쓰세요.'",
      '}', ''].join('\r\n');
  const q = (s) => "'" + s.replaceAll("'", "''") + "'";
  return [...head,
    '& {',
    "  $ErrorActionPreference = 'Stop'",
    "  $ProgressPreference = 'SilentlyContinue'",
    '  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12',
    '  $origin = ' + q(origin),
    "  $dir = Join-Path $env:LOCALAPPDATA 'Programs\\ieum-connect'",
    '  $files = @(',
    names.map((n) => '    @{ Name = ' + q(n) + '; Sha256 = ' + q(files[n]) + ' }').join(',\r\n'),
    '  )',
    "  Write-Host ('이음 PC 연결 도구 " + (update ? '업데이트' : '설치') + " · ' + $origin)",
    '  New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    '  foreach ($f in $files) {',
    '    $target = Join-Path $dir $f.Name',
    "    $temp = $target + '.download'",
    "    Write-Host ('내려받는 중 · ' + $f.Name)",
    '    try {',
    "      Invoke-WebRequest -UseBasicParsing -Uri ($origin + '/downloads/' + $f.Name) -OutFile $temp",
    '    } catch {',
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
    '  if ($mine.Count) {',
    "    Write-Host ('실행 중인 PC 연결 도구를 멈추고 교체합니다 · ' + $mine.Count + '개')",
    '    $mine | Stop-Process -Force -ErrorAction SilentlyContinue',
    '    $mine | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue',
    '  }',
    '  foreach ($f in $files) {',
    '    $target = Join-Path $dir $f.Name',
    "    $temp = $target + '.download'",
    '    try {',
    // A running copy cannot be overwritten, but it can be renamed out of the way.
    "      $old = $target + '.old'",
    '      Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $old',
    "      if (Test-Path -LiteralPath $old) { $old = $target + '.' + [Guid]::NewGuid().ToString('N').Substring(0, 8) + '.old' }",
    '      if (Test-Path -LiteralPath $target) { Move-Item -Force -LiteralPath $target -Destination $old }',
    '      Move-Item -Force -LiteralPath $temp -Destination $target',
    '      Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath $old',
    '    } catch {',
    '      foreach ($g in $files) { Remove-Item -Force -ErrorAction SilentlyContinue -LiteralPath ((Join-Path $dir $g.Name) + \'.download\') }',
    '      if (-not (Test-Path -LiteralPath $target) -and (Test-Path -LiteralPath $old)) { Move-Item -Force -LiteralPath $old -Destination $target -ErrorAction SilentlyContinue }',
    "      Write-Host ('설치 실패 · ' + $f.Name + ' · 작업 관리자에서 ieum-connect를 모두 끝낸 뒤 다시 실행하세요.') -ForegroundColor Red",
    '      return',
    '    }',
    '  }',
    "  Get-ChildItem -LiteralPath $dir -Filter '*.old' -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue",
    "  Write-Host ('설치 완료 · ' + $dir) -ForegroundColor Green",
    ...(update && names.includes('ieum-connect-tray.exe')
      ? [
          // 설정은 그대로 두고 트레이만 다시 켭니다(승인 다시 받지 않음).
          "  $run = Join-Path $dir 'ieum-connect-tray.exe'",
          "  Write-Host '업데이트 완료 · 트레이를 다시 켭니다'",
          '  Start-Process -FilePath $run',
        ]
      : names.includes('ieum-connect-tray.exe')
      ? [
          "  $tray = Join-Path $dir 'ieum-connect-tray.exe'",
          "  if (Test-Path -LiteralPath $tray) { $run = $tray; $runArgs = @('--setup', '--origin', $origin) }",
          "  else { $run = Join-Path $dir 'ieum-connect.exe'; $runArgs = @('setup', '--origin', $origin) }",
          "  Write-Host '연결 창을 엽니다 · ① 비서 고르기 ② 협업실에서 확인 코드 승인 ③ 완료'",
          '  Start-Process -FilePath $run -ArgumentList $runArgs',
        ]
      : [
          "  Write-Host '새 창에서 설정 마법사를 시작합니다.'",
          "  Start-Process -FilePath (Join-Path $dir 'ieum-connect.exe') -ArgumentList @('setup', '--origin', $origin)",
        ]),
    '}', ''].join('\r\n');
}
// Only Cloudflare serves dist/public (wrangler.toml [assets]); ChatGPT Sites has no static downloads.
// scripts/build.mjs sets connectFiles only for an exe that has the setup wizard.
const connectServed = () => (authMode === 'sites' || typeof connectFiles === 'undefined' ? null : connectFiles);
const connectReady = () => !!connectServed()?.['ieum-connect.exe'];
function connectInstaller(u) {
  const files = connectServed();
  return new Response(connectScript(u.origin, files, u.searchParams.get('update') === '1'), {
    headers: { ...head, 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
      'Content-Disposition': 'inline; filename="connect.ps1"' },
  });
}

// GET /connect/version (public): PC 도구가 새 버전을 알아채도록 배포본 버전과 해시만 돌려줍니다. DB를 읽지 않습니다.
function connectVersionInfo() {
  const files = connectServed();
  const version = files?.['ieum-connect.exe'] && typeof connectVersion === 'string' ? connectVersion : null;
  return new Response(JSON.stringify({ version, files: version ? files : null }), {
    headers: { ...head, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
  });
}
