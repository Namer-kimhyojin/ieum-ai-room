// Built-in owner sign-in (IEUM_AUTH=passkey): a one-time setup code, then passkeys.
// The installer stores only the SHA-256 of the setup code (secret IEUM_SETUP_HASH, "<sha256>:<issued>")
// and gives the code to the owner locally. A code works for 24 hours after it was issued and only once;
// issuing a new code (new hash) allows adding a passkey again, e.g. after losing a device.
// WebAuthn is verified here without libraries: ES256 and RS256, user verification required.
const ownerCookie = '__Host-ieum-owner';
// Owner sessions end after 14 days without use, 90 days after sign-in at the latest, or on logout.
// The cookie never outlives the server-side session; it is re-issued at most once a day while used.
const ownerIdle = 14 * 86400;
const ownerMaxAge = 90 * 86400;
const ownerRefreshAfter = 86400;
const setupCodeAge = 86400;
const ownerChallengeAge = 300;
const pkText = new TextEncoder();
const b64u = (bytes) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
};
const unb64u = (s) => {
  ensure(typeof s === 'string' && /^[A-Za-z0-9_-]*$/.test(s) && s.length < 20000, 400, '패스키 응답을 확인하세요.');
  const b64 = s.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
};
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const normalizeCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

// Minimal CBOR (RFC 8949) for attestation objects and COSE keys.
function cbor(bytes, at = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const head = bytes[at++];
  ensure(head !== undefined, 400, '패스키 응답을 확인하세요.');
  const major = head >> 5,
    info = head & 31;
  let n;
  if (info < 24) n = info;
  else if (info === 24) (n = bytes[at]), (at += 1);
  else if (info === 25) (n = view.getUint16(at)), (at += 2);
  else if (info === 26) (n = view.getUint32(at)), (at += 4);
  else if (info === 27) (n = Number(view.getBigUint64(at))), (at += 8);
  else throw new Issue(400, '패스키 응답을 확인하세요.');
  if (major === 0) return { value: n, at };
  if (major === 1) return { value: -1 - n, at };
  if (major === 2) {
    ensure(at + n <= bytes.length, 400, '패스키 응답을 확인하세요.');
    return { value: bytes.slice(at, at + n), at: at + n };
  }
  if (major === 3) return { value: new TextDecoder().decode(bytes.slice(at, at + n)), at: at + n };
  if (major === 4) {
    const list = [];
    for (let i = 0; i < n; i++) {
      const item = cbor(bytes, at);
      list.push(item.value);
      at = item.at;
    }
    return { value: list, at };
  }
  if (major === 5) {
    const map = new Map();
    for (let i = 0; i < n; i++) {
      const k = cbor(bytes, at);
      const v = cbor(bytes, k.at);
      map.set(k.value, v.value);
      at = v.at;
    }
    return { value: map, at };
  }
  throw new Issue(400, '패스키 응답을 확인하세요.');
}
function authData(bytes) {
  ensure(bytes instanceof Uint8Array && bytes.length >= 37, 400, '패스키 응답을 확인하세요.');
  const flags = bytes[32];
  const out = {
    rpIdHash: bytes.slice(0, 32),
    up: !!(flags & 1),
    uv: !!(flags & 4),
    signCount: new DataView(bytes.buffer, bytes.byteOffset).getUint32(33),
  };
  if (flags & 0x40) {
    ensure(bytes.length >= 55, 400, '패스키 응답을 확인하세요.');
    const len = (bytes[53] << 8) | bytes[54];
    out.credentialId = bytes.slice(55, 55 + len);
    out.coseKey = cbor(bytes, 55 + len).value;
  }
  return out;
}
function coseToJwk(key) {
  ensure(key instanceof Map, 400, '지원하지 않는 패스키입니다.');
  const kty = key.get(1),
    alg = key.get(3);
  if (kty === 2 && alg === -7 && key.get(-1) === 1)
    return { alg, jwk: { kty: 'EC', crv: 'P-256', x: b64u(key.get(-2)), y: b64u(key.get(-3)) } };
  if (kty === 3 && alg === -257) return { alg, jwk: { kty: 'RSA', n: b64u(key.get(-1)), e: b64u(key.get(-2)) } };
  throw new Issue(400, '지원하지 않는 패스키 방식입니다. 다른 기기나 브라우저로 시도하세요.');
}
// ES256 signatures arrive DER-encoded; WebCrypto expects raw r||s.
function derToRaw(der) {
  ensure(der[0] === 0x30, 400, '패스키 서명을 확인하세요.');
  let at = 2;
  const part = () => {
    ensure(der[at] === 0x02, 400, '패스키 서명을 확인하세요.');
    const len = der[at + 1];
    let v = der.slice(at + 2, at + 2 + len);
    at += 2 + len;
    while (v.length > 32 && v[0] === 0) v = v.slice(1);
    ensure(v.length <= 32, 400, '패스키 서명을 확인하세요.');
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  const r = part(),
    s = part();
  const raw = new Uint8Array(64);
  raw.set(r);
  raw.set(s, 32);
  return raw;
}
async function verifySignature(alg, jwk, signature, data) {
  if (alg === -7) {
    const key = await crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, derToRaw(signature), data);
  }
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, data);
}
function clientData(raw, type, challenge, origin) {
  let data;
  try {
    data = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    throw new Issue(400, '패스키 응답을 확인하세요.');
  }
  ensure(data?.type === type && data.challenge === challenge, 400, '요청이 만료됐습니다. 다시 시도하세요.');
  ensure(data.origin === origin && data.crossOrigin !== true, 403, '이음 주소에서 다시 시도하세요.');
}
async function takeChallenge(db, id, kind) {
  ensure(typeof id === 'string' && /^[a-f0-9]{40}$/.test(id), 400, '요청이 만료됐습니다. 다시 시도하세요.');
  const row = await first(
    db,
    'DELETE FROM ieum_owner_challenge WHERE id=? AND kind=? RETURNING challenge,code,expires',
    id,
    kind,
  );
  ensure(row && row.expires > stamp(), 400, '요청이 만료됐습니다. 다시 시도하세요.');
  return row;
}
async function newChallenge(db, kind, code = null) {
  const t = stamp();
  await run(db, 'DELETE FROM ieum_owner_challenge WHERE expires<=?', t);
  const id = random(),
    challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
  await run(
    db,
    'INSERT INTO ieum_owner_challenge(id,kind,challenge,code,expires) VALUES(?,?,?,?,?)',
    id,
    kind,
    challenge,
    code,
    t + ownerChallengeAge,
  );
  return { id, challenge };
}
async function ownerRow(db) {
  const pick = 'SELECT owner,used_code,code_hash,code_seen FROM ieum_owner WHERE id=1';
  let row = await first(db, pick);
  if (!row) {
    await run(db, 'INSERT INTO ieum_owner(id,owner) VALUES(1,?) ON CONFLICT(id) DO NOTHING', 'pk:' + random().slice(0, 24));
    row = await first(db, pick);
  }
  return row;
}
// IEUM_SETUP_HASH is "<sha256 of the code>:<issued, unix seconds>" (scripts/setup-code.mjs).
// An older value without the time counts 24 hours from the first time the code is used.
async function checkSetupCode(env, code) {
  const stored = /^([a-f0-9]{64})(?::(\d{9,11}))?$/.exec(String(env.IEUM_SETUP_HASH || '').trim().toLowerCase());
  ensure(stored, 503, '설정 코드가 준비되지 않았습니다. 설치를 다시 확인하세요.');
  const expected = stored[1];
  const given = normalizeCode(code);
  ensure(given.length >= 16, 403, '설정 코드를 확인하세요.');
  const digest = [...(await sha256(pkText.encode(given)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  ensure(digest === expected, 403, '설정 코드를 확인하세요.');
  const owner = await ownerRow(env.DB);
  ensure(owner.used_code !== expected, 403, '이미 사용한 설정 코드입니다. 새 코드를 발급하세요.');
  const t = stamp();
  let since = stored[2] ? Number(stored[2]) : null;
  if (since === null) {
    if (owner.code_hash === expected && Number.isFinite(owner.code_seen)) since = owner.code_seen;
    else {
      await run(env.DB, 'UPDATE ieum_owner SET code_hash=?,code_seen=? WHERE id=1', expected, t);
      since = t;
    }
  }
  ensure(
    since <= t + 3600 && t < since + setupCodeAge,
    403,
    '설정 코드가 만료됐습니다(발급 후 24시간). 새 코드를 발급하세요. 예: node scripts/setup-code.mjs',
  );
  return expected;
}
const sessionCookie = (value, age) =>
  ownerCookie + '=' + value + '; Path=/; Max-Age=' + Math.max(0, Math.floor(age)) + '; HttpOnly; Secure; SameSite=Lax';
// passkey: the credential id this sign-in used, so deleting that passkey also ends its sessions.
async function startSession(db, req, passkey = null) {
  const token = random() + random(),
    t = stamp(),
    meta = await reqMeta(req, db);
  await run(db, 'DELETE FROM ieum_owner_session WHERE expires<=? OR coalesce(seen,created)<=?', t, t - ownerIdle);
  await run(
    db,
    'INSERT INTO ieum_owner_session(hash,created,expires,seen,ua,country,ip_hash,passkey) VALUES(?,?,?,?,?,?,?,?)',
    await hash(token),
    t,
    t + ownerMaxAge,
    t,
    meta.ua,
    meta.country,
    meta.ip_hash,
    typeof passkey === 'string' ? passkey : null,
  );
  return sessionCookie(token, ownerMaxAge);
}
const ownerToken = (req) =>
  req.headers.get('cookie')?.match(new RegExp('(?:^|;\\s*)' + ownerCookie + '=([a-f0-9]{80})(?:;|$)'))?.[1];
// The owner id of a valid session, or null. Sets env.ownerSession (hash, step-up time) for the
// router. A session used again after a day gets its cookie re-issued (env.ownerRefresh), never
// for longer than the server keeps the session.
async function passkeyOwner(req, env) {
  const token = ownerToken(req);
  if (!token) return null;
  const digest = await hash(token),
    t = stamp();
  const live = await first(
    env.DB,
    'SELECT seen,created,expires,stepup_at FROM ieum_owner_session WHERE hash=? AND expires>? AND coalesce(seen,created)>?',
    digest,
    t,
    t - ownerIdle,
  );
  if (!live) return null;
  env.ownerSession = { hash: digest, stepup_at: live.stepup_at ?? null, expires: live.expires };
  if (!(live.seen > t - ownerRefreshAfter)) {
    await run(env.DB, 'UPDATE ieum_owner_session SET seen=? WHERE hash=?', t, digest);
    env.ownerRefresh = sessionCookie(token, live.expires - t);
  }
  return (await first(env.DB, 'SELECT owner FROM ieum_owner WHERE id=1'))?.owner || null;
}
const passkeyPages = ['/room', '/oauth/authorize', '/connect/authorize', '/muse/authorize', '/muse-work/authorize'];
// 제어 문자도 막는다: 브라우저는 주소 속 탭·줄바꿈을 지우므로 '/<탭>/다른사이트'가 '//다른사이트'가 된다.
const safeNext = (next) =>
  typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') && !/[\\\x00-\x1f]/.test(next) && next.length < 2000
    ? next
    : '/room';
async function assertionOptions(db, kind, rpId, code = null) {
  const keys = await all(db, 'SELECT id FROM ieum_passkey');
  ensure(keys.length, 409, '등록된 패스키가 없습니다. 설정 코드로 먼저 등록하세요.');
  const { id, challenge } = await newChallenge(db, kind, code);
  return {
    id,
    publicKey: {
      challenge,
      rpId,
      timeout: ownerChallengeAge * 1000,
      userVerification: 'required',
      allowCredentials: keys.map((k) => ({ type: 'public-key', id: k.id })),
    },
  };
}
// Verifies a passkey assertion (sign-in or step-up) and returns the challenge row.
async function verifyAssertion(db, data, url, kind) {
  const rpId = url.hostname;
  const ch = await takeChallenge(db, data.id, kind);
  const cred = data.credential || {};
  ensure(typeof cred.id === 'string', 400, '패스키 응답을 확인하세요.');
  const key = await first(db, 'SELECT id,jwk,alg,sign_count FROM ieum_passkey WHERE id=?', cred.id);
  ensure(key, 403, '등록되지 않은 패스키입니다.');
  const cdata = unb64u(cred.clientDataJSON),
    adata = unb64u(cred.authenticatorData);
  clientData(cdata, 'webauthn.get', ch.challenge, url.origin);
  const auth = authData(adata);
  ensure(sameBytes(auth.rpIdHash, await sha256(pkText.encode(rpId))), 403, '이음 주소에서 다시 시도하세요.');
  ensure(auth.up && auth.uv, 403, '기기 잠금 해제(지문·PIN)로 확인하세요.');
  const signed = new Uint8Array(adata.length + 32);
  signed.set(adata);
  signed.set(await sha256(cdata), adata.length);
  let ok = false;
  try {
    ok = await verifySignature(key.alg, JSON.parse(key.jwk), unb64u(cred.signature), signed);
  } catch (e) {
    if (e instanceof Issue) throw e;
  }
  ensure(ok, 403, '패스키 서명을 확인할 수 없습니다.');
  // A counter that does not increase indicates a cloned authenticator (0 means the device has none).
  ensure(!(auth.signCount || key.sign_count) || auth.signCount > key.sign_count, 403, '패스키를 확인할 수 없습니다.');
  await run(db, 'UPDATE ieum_passkey SET sign_count=?,last_used=? WHERE id=?', auth.signCount, stamp(), key.id);
  return { ...ch, passkey: key.id };
}
// 새 패스키를 만들 때 브라우저에 넘길 값. 이미 있는 패스키는 다시 만들지 않게 알려 준다.
async function creationOptions(db, rpId, kind, code) {
  const owner = await ownerRow(db);
  const { id, challenge } = await newChallenge(db, kind, code);
  const existing = await all(db, 'SELECT id FROM ieum_passkey');
  return {
    id,
    registered: existing.length > 0,
    publicKey: {
      challenge,
      rp: { id: rpId, name: '이음 AI 협업실' },
      user: { id: b64u(pkText.encode(owner.owner)), name: '이음 소유자', displayName: '이음 소유자' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      timeout: ownerChallengeAge * 1000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
      excludeCredentials: existing.map((k) => ({ type: 'public-key', id: k.id })),
    },
  };
}
// 브라우저가 만든 새 패스키 응답을 검증한다. ch: takeChallenge로 꺼낸 요청.
async function readCreation(cred, ch, url) {
  cred = cred || {};
  const cdata = unb64u(cred.clientDataJSON);
  clientData(cdata, 'webauthn.create', ch.challenge, url.origin);
  const attestation = cbor(unb64u(cred.attestationObject)).value;
  ensure(attestation instanceof Map, 400, '패스키 응답을 확인하세요.');
  const auth = authData(attestation.get('authData'));
  ensure(sameBytes(auth.rpIdHash, await sha256(pkText.encode(url.hostname))), 403, '이음 주소에서 다시 시도하세요.');
  ensure(auth.up && auth.uv, 403, '기기 잠금 해제(지문·PIN)로 확인하세요.');
  ensure(auth.credentialId?.length, 400, '패스키 응답을 확인하세요.');
  return { ...coseToJwk(auth.coseKey), credId: b64u(auth.credentialId), signCount: auth.signCount };
}
// PC 화면의 QR로 등록했으면 패스키는 휴대폰에 있다.
async function savePasskey(db, made, req, phone) {
  const label = phone ? '휴대폰 (QR로 등록)' : uaLabel(req.headers.get('user-agent'));
  await run(
    db,
    'INSERT INTO ieum_passkey(id,jwk,alg,sign_count,created,label) VALUES(?,?,?,?,?,?)',
    made.credId,
    JSON.stringify(made.jwk),
    made.alg,
    made.signCount,
    stamp(),
    label,
  );
  return { credId: made.credId, label };
}
async function passkeyEndpoint(req, env, url) {
  const path = url.pathname;
  if (req.method === 'GET' && path === '/login')
    return new Response(loginPage, { headers: { ...head, 'Content-Type': 'text/html; charset=utf-8' } });
  if (req.method === 'GET' && path === '/login.js')
    return new Response(loginScript, { headers: { ...head, 'Content-Type': 'text/javascript; charset=utf-8' } });
  if (req.method === 'GET' && path === '/login.css')
    return new Response(loginStyle, { headers: { ...head, 'Content-Type': 'text/css; charset=utf-8' } });
  ensure(req.method === 'POST', 405);
  ensure(req.headers.get('origin') === url.origin, 403, '요청 출처를 확인하세요.');
  ensure(req.headers.get('content-type')?.includes('application/json'), 415);
  const raw = await req.text();
  ensure(raw.length < 60000, 413);
  let data;
  try {
    data = JSON.parse(raw || '{}');
  } catch {
    throw new Issue(400, '형식을 확인하세요.');
  }
  ensure(data && typeof data === 'object' && !Array.isArray(data), 400, '형식을 확인하세요.');
  const db = env.DB,
    rpId = url.hostname;
  if (path === '/auth/status') {
    const keys = (await first(db, 'SELECT count(*) AS n FROM ieum_passkey'))?.n || 0;
    return json({ registered: keys > 0, signed_in: !!(await passkeyOwner(req, env)) });
  }
  if (path === '/auth/logout') {
    const owner = await passkeyOwner(req, env);
    const token = ownerToken(req);
    if (token) await run(db, 'DELETE FROM ieum_owner_session WHERE hash=?', await hash(token));
    if (owner) await securityLog(db, owner, 'logout', req);
    return json({ ok: true }, 200, { 'Set-Cookie': sessionCookie('', 0) });
  }
  if (path === '/auth/register/options') {
    const code = await checkSetupCode(env, data.code);
    return json(await creationOptions(db, rpId, 'register', code));
  }
  if (path === '/auth/register/verify') {
    for (const k of ['reset', 'phone']) ensure(data[k] === undefined || typeof data[k] === 'boolean', 400, '형식을 확인하세요.');
    const ch = await takeChallenge(db, data.id, 'register');
    const code = await checkSetupCode(env, data.code);
    ensure(ch.code === code, 403, '설정 코드를 확인하세요.');
    const made = await readCreation(data.credential, ch, url);
    // Consume the code exactly once, even if two registrations race.
    const used = await first(
      db,
      'UPDATE ieum_owner SET used_code=? WHERE id=1 AND (used_code IS NULL OR used_code<>?) RETURNING owner',
      code,
      code,
    );
    ensure(used, 403, '이미 사용한 설정 코드입니다. 새 코드를 발급하세요.');
    const { credId, label } = await savePasskey(db, made, req, data.phone);
    // Lost-device recovery: only the new passkey stays, and every earlier sign-in ends.
    let removed = 0;
    if (data.reset === true) {
      removed = (await all(db, 'DELETE FROM ieum_passkey WHERE id<>? RETURNING id', credId)).length;
      await run(db, 'DELETE FROM ieum_owner_session');
    }
    await securityLog(db, used.owner, 'passkey_add', req, { device: label, reset: data.reset === true, removed });
    const cookie = await startSession(db, req, credId);
    await securityLog(db, used.owner, 'login', req, { via: 'setup_code' });
    return json({ ok: true, next: safeNext(data.next) }, 200, { 'Set-Cookie': cookie });
  }
  if (path === '/auth/login/options') {
    return json(await assertionOptions(db, 'login', rpId));
  }
  if (path === '/auth/login/verify') {
    const signed = await verifyAssertion(db, data, url, 'login');
    const owner = (await ownerRow(db)).owner;
    const cookie = await startSession(db, req, signed.passkey);
    await securityLog(db, owner, 'login', req, { via: 'passkey' });
    return json({ ok: true, next: safeNext(data.next) }, 200, { 'Set-Cookie': cookie });
  }
  // Step-up: the signed-in owner confirms with a passkey again before sensitive work.
  // The challenge is bound to this session, so it cannot raise another session.
  if (path === '/auth/stepup/options' || path === '/auth/stepup/verify') {
    const owner = await passkeyOwner(req, env);
    ensure(owner && env.ownerSession, 401, '로그인이 끝났습니다. 다시 로그인하세요.');
    if (path === '/auth/stepup/options') {
      return json(await assertionOptions(db, 'stepup', rpId, env.ownerSession.hash));
    }
    const ch = await verifyAssertion(db, data, url, 'stepup');
    ensure(ch.code === env.ownerSession.hash, 403, '요청이 만료됐습니다. 다시 시도하세요.');
    const t = stamp();
    await run(db, 'UPDATE ieum_owner_session SET stepup_at=? WHERE hash=?', t, env.ownerSession.hash);
    await securityLog(db, owner, 'stepup', req);
    return json({ ok: true, until: t + stepUpSeconds });
  }
  throw new Issue(404, '경로를 확인하세요.');
}
// Owner API (POST /api/<path>): sign-in sessions and passkeys of this room.
// sessionrevoke, passkeydelete and logoutall pass the router's step-up check first.
async function ownerAccountAction(env, req, owner, path, data) {
  const db = env.DB,
    t = stamp();
  ensure(data && typeof data === 'object' && !Array.isArray(data), 400, '요청 형식을 확인하세요.');
  if (authMode !== 'passkey') {
    ensure(['sessions', 'passkeys'].includes(path), 409, '내장 패스키 로그인(IEUM_AUTH=passkey)에서만 쓸 수 있습니다.');
    return json({ auth: authMode, [path]: [] });
  }
  const current = env.ownerSession?.hash || null;
  if (path === 'sessions') {
    ensure(!Object.keys(data).length, 400, '요청 형식을 확인하세요.');
    const rows = await all(
      db,
      'SELECT hash,created,seen,expires,ua,country FROM ieum_owner_session WHERE expires>? AND coalesce(seen,created)>? ORDER BY coalesce(seen,created) DESC LIMIT 50',
      t,
      t - ownerIdle,
    );
    return json({
      auth: authMode,
      idle_days: ownerIdle / 86400,
      max_days: ownerMaxAge / 86400,
      sessions: rows.map((r) => {
        const used = r.seen ?? r.created;
        return {
          id: r.hash.slice(0, 16),
          created: r.created,
          last_used: used,
          expires: Math.min(r.expires, used + ownerIdle),
          browser: uaLabel(r.ua),
          country: r.country ?? null,
          current: r.hash === current,
        };
      }),
    });
  }
  if (path === 'passkeys') {
    ensure(!Object.keys(data).length, 400, '요청 형식을 확인하세요.');
    const rows = await all(db, 'SELECT id,label,created,last_used FROM ieum_passkey ORDER BY created');
    // 지금 로그인에 쓴 패스키는 '이 기기'로 표시한다(0038 이전 세션은 기록이 없어 표시하지 않는다).
    const mine = current ? (await first(db, 'SELECT passkey FROM ieum_owner_session WHERE hash=?', current))?.passkey : null;
    return json({
      auth: authMode,
      passkeys: rows.map((r) => ({
        id: r.id, label: r.label || '이름 없는 패스키', created: r.created, last_used: r.last_used ?? null, current: !!mine && r.id === mine,
      })),
    });
  }
  // 이름 바꾸기: 1~30자, 줄바꿈·제어 문자 없이. 로그인만 확인하고 본인 확인은 묻지 않는다.
  if (path === 'passkeyrename') {
    const keys = Object.keys(data).sort().join();
    ensure(keys === 'id,label' && typeof data.id === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(data.id), 400, '패스키를 다시 선택하세요.');
    const label = typeof data.label === 'string' ? data.label.trim() : '';
    ensure(label && [...label].length <= 30 && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/.test(label), 400, '이름은 1~30자로 쓰세요. 예: 내 휴대폰');
    const before = await first(db, 'SELECT label FROM ieum_passkey WHERE id=?', data.id);
    ensure(before, 404, '이미 지운 패스키입니다. 새로고침하세요.');
    await run(db, 'UPDATE ieum_passkey SET label=? WHERE id=?', label, data.id);
    await securityLog(db, owner, 'passkey_rename', req, { from: before.label || '이름 없는 패스키', to: label });
    return json({ ok: true, label });
  }
  if (path === 'sessionrevoke') {
    ensure(Object.keys(data).length === 1 && typeof data.id === 'string' && /^[a-f0-9]{16}$/.test(data.id), 400, '세션을 다시 선택하세요.');
    ensure(!current || current.slice(0, 16) !== data.id, 400, '지금 쓰는 기기는 ‘로그아웃’으로 끝내세요.');
    const gone = await all(db, 'DELETE FROM ieum_owner_session WHERE substr(hash,1,16)=? AND hash<>? RETURNING created', data.id, current || '');
    ensure(gone.length, 404, '이미 끝난 세션입니다. 새로고침하세요.');
    await securityLog(db, owner, 'session_revoke', req, { count: gone.length });
    return json({ ok: true });
  }
  if (path === 'passkeydelete') {
    ensure(Object.keys(data).length === 1 && typeof data.id === 'string' && /^[A-Za-z0-9_-]{1,1400}$/.test(data.id), 400, '패스키를 다시 선택하세요.');
    const count = (await first(db, 'SELECT count(*) AS n FROM ieum_passkey'))?.n || 0;
    ensure(count > 1, 409, '마지막 패스키는 지울 수 없습니다. 다른 기기를 먼저 추가하세요.');
    // The count check and the delete run as one statement, so two deletes cannot remove the last key.
    // The same batch (one transaction) ends the sign-ins made with that passkey, only once it is gone.
    // This device stays signed in. Sessions from before migration 0038 have no passkey recorded.
    const [deleted, ended] = await db.batch([
      q(db, 'DELETE FROM ieum_passkey WHERE id=? AND (SELECT count(*) FROM ieum_passkey)>1 RETURNING label', data.id),
      q(
        db,
        'DELETE FROM ieum_owner_session WHERE passkey=? AND hash<>? AND NOT EXISTS (SELECT 1 FROM ieum_passkey WHERE id=?) RETURNING created',
        data.id,
        current || '',
        data.id,
      ),
    ]);
    const gone = deleted?.results?.[0];
    ensure(gone, 404, '이미 지운 패스키입니다. 새로고침하세요.');
    const sessions = ended?.results?.length || 0;
    await securityLog(db, owner, 'passkey_delete', req, { device: gone.label || null, sessions });
    return json({ ok: true, sessions });
  }
  // 로그인한 기기에서 새 기기 추가(설정 코드 없이). 요청 번호는 이 로그인 세션에만 묶인다.
  // {} → 브라우저에 넘길 값, { id, credential, phone } → 저장. 이 기기의 로그인은 그대로 둔다.
  if (path === 'passkeyadd') {
    ensure(current, 401, '로그인이 끝났습니다. 다시 로그인하세요.');
    if (!Object.keys(data).length) return json(await creationOptions(db, new URL(req.url).hostname, 'add', current));
    ensure(
      Object.keys(data).every((k) => ['id', 'credential', 'phone'].includes(k)) &&
        typeof data.id === 'string' && data.credential && typeof data.credential === 'object' &&
        (data.phone === undefined || typeof data.phone === 'boolean'),
      400,
      '요청 형식을 확인하세요.',
    );
    const ch = await takeChallenge(db, data.id, 'add');
    ensure(ch.code === current, 403, '요청이 만료됐습니다. 다시 시도하세요.');
    const made = await readCreation(data.credential, ch, new URL(req.url));
    const { label } = await savePasskey(db, made, req, data.phone);
    await securityLog(db, owner, 'passkey_add', req, { device: label, via: 'signed_in' });
    return json({ ok: true, label });
  }
  if (path === 'logoutall') {
    ensure(Object.keys(data).every((k) => k === 'all') && (data.all === undefined || typeof data.all === 'boolean'), 400, '요청 형식을 확인하세요.');
    const everything = data.all === true;
    const gone = await all(
      db,
      'DELETE FROM ieum_owner_session WHERE ? OR hash<>? RETURNING created',
      everything ? 1 : 0,
      current || '',
    );
    await securityLog(db, owner, 'logout_all', req, { all: everything, count: gone.length });
    return json({ ok: true, count: gone.length }, 200, everything ? { 'Set-Cookie': sessionCookie('', 0) } : {});
  }
  throw new Issue(404, '경로를 확인하세요.');
}
