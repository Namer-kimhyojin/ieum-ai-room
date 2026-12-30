// Built-in owner sign-in: setup code + passkeys, verified against a simulated authenticator.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid'; // the build's placeholder origin, which is also the OAuth issuer
const rpId = new URL(site).hostname;
const sha = (b) => new Uint8Array(createHash('sha256').update(b).digest());
const hex = (s) => createHash('sha256').update(s).digest('hex');
const b64u = (b) => Buffer.from(b).toString('base64url');
const enc = new TextEncoder();

// --- minimal CBOR encoder for the simulated authenticator
function cborHead(major, n) {
  if (n < 24) return [(major << 5) | n];
  if (n < 256) return [(major << 5) | 24, n];
  if (n < 65536) return [(major << 5) | 25, n >> 8, n & 255];
  return [(major << 5) | 26, (n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function cbor(v) {
  if (typeof v === 'number') return Uint8Array.from(v >= 0 ? cborHead(0, v) : cborHead(1, -1 - v));
  if (typeof v === 'string') {
    const b = enc.encode(v);
    return Uint8Array.from([...cborHead(3, b.length), ...b]);
  }
  if (v instanceof Uint8Array) return Uint8Array.from([...cborHead(2, v.length), ...v]);
  if (v instanceof Map) {
    const parts = [Uint8Array.from(cborHead(5, v.size))];
    for (const [k, x] of v) parts.push(cbor(k), cbor(x));
    return Uint8Array.from(parts.flatMap((p) => [...p]));
  }
  throw Error('cbor');
}
const concat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const u32 = (n) => Uint8Array.from([(n >>> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]);
function der(raw) {
  const int = (b) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    b = b.slice(i);
    if (b[0] & 0x80) b = concat([0], b);
    return concat([2, b.length], b);
  };
  const body = concat(int(raw.slice(0, 32)), int(raw.slice(32)));
  return concat([0x30, body.length], body);
}
async function authenticator(kind = 'ec') {
  const keys =
    kind === 'ec'
      ? await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
      : await crypto.subtle.generateKey(
          { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
          true,
          ['sign', 'verify'],
        );
  const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
  const cose =
    kind === 'ec'
      ? new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]].map(([k, v]) => [k, v instanceof Buffer ? new Uint8Array(v) : v]))
      : new Map([[1, 3], [3, -257], [-1, new Uint8Array(Buffer.from(jwk.n, 'base64url'))], [-2, new Uint8Array(Buffer.from(jwk.e, 'base64url'))]]);
  const credId = crypto.getRandomValues(new Uint8Array(16));
  let counter = 0;
  return {
    id: b64u(credId),
    create(options, { origin = site, flags = 0x45, rp = rpId } = {}) {
      const client = enc.encode(JSON.stringify({ type: 'webauthn.create', challenge: options.publicKey.challenge, origin }));
      const authData = concat(sha(rp), [flags], u32(0), new Uint8Array(16), [0, credId.length], credId, cbor(cose));
      const attestationObject = cbor(new Map([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
      return { id: b64u(credId), clientDataJSON: b64u(client), attestationObject: b64u(attestationObject) };
    },
    async get(options, { origin = site, flags = 0x05, count = ++counter, tamper = false, type = 'webauthn.get' } = {}) {
      const client = enc.encode(JSON.stringify({ type, challenge: options.publicKey.challenge, origin }));
      const authData = concat(sha(rpId), [flags], u32(count));
      const signed = concat(authData, sha(client));
      let sig = new Uint8Array(
        await crypto.subtle.sign(kind === 'ec' ? { name: 'ECDSA', hash: 'SHA-256' } : 'RSASSA-PKCS1-v1_5', keys.privateKey, signed),
      );
      if (kind === 'ec') sig = der(sig);
      if (tamper) sig[sig.length - 1] ^= 1;
      return { id: b64u(credId), clientDataJSON: b64u(client), authenticatorData: b64u(authData), signature: b64u(sig) };
    },
  };
}

function setup(t, code = 'ABCD-EFGH-JKLM-NPQR-STUV') {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort())
    sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return { bind: (...a) => ({ first: () => st.get(...a), all: () => ({ results: st.all(...a) }), run: () => st.run(...a) }) };
    },
    // D1 batch: one transaction ('모두 끊기')
    batch(list) {
      sql.exec('BEGIN');
      try {
        const out = list.map((s) => s.all());
        sql.exec('COMMIT');
        return out;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  setup.lastDB = DB;
  const env = { DB, IEUM_AUTH: 'passkey', IEUM_SETUP_HASH: hex(code.replaceAll('-', '')) };
  async function call(path, body, { cookie, origin = site, method, headers = {}, cf } = {}) {
    const h = { ...headers };
    if (body !== undefined) Object.assign(h, { 'Content-Type': 'application/json', Origin: origin });
    if (cookie) h.Cookie = cookie;
    const req = new Request(site + path, { method: method || (body !== undefined ? 'POST' : 'GET'), headers: h, body: body !== undefined ? JSON.stringify(body) : undefined });
    // Cloudflare attaches request facts as req.cf.
    if (cf) Object.defineProperty(req, 'cf', { value: cf });
    const r = await worker.fetch(req, env);
    const type = r.headers.get('content-type') || '';
    const data = type.includes('json') ? await r.json() : await r.text();
    const set = r.headers.get('set-cookie');
    return { status: r.status, data, cookie: set ? set.split(';')[0] : null, set, location: r.headers.get('location') };
  }
  async function register(device, c = code, opts) {
    const o = await call('/auth/register/options', { code: c });
    assert.equal(o.status, 200, JSON.stringify(o.data));
    return call('/auth/register/verify', { id: o.data.id, code: c, next: '/room', credential: device.create(o.data, opts) });
  }
  async function login(device, opts, extra = {}) {
    const o = await call('/auth/login/options', {}, extra);
    assert.equal(o.status, 200, JSON.stringify(o.data));
    return call('/auth/login/verify', { id: o.data.id, next: '/room#operations', credential: await device.get(o.data, opts) }, extra);
  }
  // Step-up: the signed-in owner confirms with a passkey again.
  async function stepup(device, cookie, opts) {
    const o = await call('/auth/stepup/options', {}, { cookie });
    assert.equal(o.status, 200, JSON.stringify(o.data));
    return call('/auth/stepup/verify', { id: o.data.id, credential: await device.get(o.data, opts) }, { cookie });
  }
  return { sql, env, call, register, login, stepup, code };
}

test('패스키 · 로그인 전에는 /room이 로그인 화면으로 보내고 API는 401', async (t) => {
  const { call } = setup(t);
  const room = await call('/room');
  assert.equal(room.status, 302);
  assert.equal(room.location, '/login?next=%2Froom');
  const page = await call('/login');
  assert.equal(page.status, 200);
  assert.match(page.data, /<script src="\/login.js" defer><\/script>/);
  assert.equal((await call('/login.js')).status, 200);
  assert.equal((await call('/login.css')).status, 200);
  assert.deepEqual((await call('/auth/status', {})).data, { registered: false, signed_in: false });
  const api = await call('/api/state');
  assert.equal(api.status, 401);
  assert.equal(api.data.error, '소유자 계정으로 로그인하세요.');
  assert.equal((await call('/api/state', undefined, { headers: { 'oai-authenticated-user-id': 'attacker' } })).status, 401);
  // Public pages stay public.
  assert.equal((await call('/guide')).status, 200);
});

test('패스키 · 설정 코드로 등록하면 로그인되고 코드는 한 번만 쓸 수 있다', async (t) => {
  const { call, register, code, sql } = setup(t);
  assert.equal((await call('/auth/register/options', { code: 'WRONG-CODE-0000-0000-0000' })).status, 403);
  assert.equal((await call('/auth/register/options', { code: code.toLowerCase().replaceAll('-', ' ') })).status, 200);
  const device = await authenticator();
  const r = await register(device);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.next, '/room');
  assert.match(r.set, /^__Host-ieum-owner=[a-f0-9]{80}; Path=\/; Max-Age=7776000; HttpOnly; Secure; SameSite=Lax$/);
  const state = await call('/api/state', undefined, { cookie: r.cookie });
  assert.equal(state.status, 200, JSON.stringify(state.data));
  assert.equal((await call('/room', undefined, { cookie: r.cookie })).status, 200);
  assert.deepEqual((await call('/auth/status', {}, { cookie: r.cookie })).data, { registered: true, signed_in: true });
  const again = await call('/auth/register/options', { code });
  assert.equal(again.status, 403);
  assert.equal(again.data.error, '이미 사용한 설정 코드입니다. 새 코드를 발급하세요.');
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_passkey').get().n, 1);
});

test('패스키 · 등록 응답의 주소·사용자 확인·요청 번호가 틀리면 거절한다', async (t) => {
  const { call, register } = setup(t);
  const device = await authenticator();
  assert.equal((await register(device, undefined, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await register(device, undefined, { rp: 'evil.example' })).status, 403);
  assert.equal((await register(device, undefined, { flags: 0x41 })).status, 403); // no user verification
  const o = await call('/auth/register/options', { code: 'ABCD-EFGH-JKLM-NPQR-STUV' });
  const body = { id: o.data.id, code: 'ABCD-EFGH-JKLM-NPQR-STUV', credential: device.create(o.data) };
  assert.equal((await call('/auth/register/verify', body, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/auth/register/verify', body)).status, 200);
  assert.equal((await call('/auth/register/verify', body)).status, 400); // one-time request
});

test('패스키 · 로그인 서명·카운터·출처를 검증하고, 로그아웃하면 세션이 끝난다', async (t) => {
  const { call, register, login } = setup(t);
  const device = await authenticator();
  const first = await register(device);
  const job = { title: '가상 예시', source: '확정 시각 14시', request_id: 'pk', roles: ['duet'] };
  assert.equal((await call('/api/jobs', job, { cookie: first.cookie })).status, 200);
  const ok = await login(device);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.equal(ok.data.next, '/room#operations');
  assert.equal((await call('/api/state', undefined, { cookie: ok.cookie })).data.jobs.length, 1);
  assert.equal((await login(device, { tamper: true })).status, 403);
  assert.equal((await login(device, { count: 1 })).status, 403); // counter did not increase
  assert.equal((await login(device, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await login(device, { flags: 0x01 })).status, 403);
  assert.equal((await login(device, { type: 'webauthn.create' })).status, 400);
  const stranger = await authenticator();
  assert.equal((await login(stranger)).status, 403);
  const out = await call('/auth/logout', {}, { cookie: ok.cookie });
  assert.match(out.set, /Max-Age=0/);
  assert.equal((await call('/api/state', undefined, { cookie: ok.cookie })).status, 401);
  assert.equal((await call('/api/state', undefined, { cookie: first.cookie })).status, 200); // other sessions remain
});

test('패스키 · 새 설정 코드로 다른 기기(RSA)를 추가해도 같은 업무함을 쓴다', async (t) => {
  const f = setup(t);
  const phone = await authenticator('ec');
  const a = await f.register(phone);
  assert.equal((await f.call('/api/jobs', { title: '가상', source: '원문', request_id: 'k', roles: ['duet'] }, { cookie: a.cookie })).status, 200);
  const next = 'WXYZ-2345-6789-ABCD-EFGH';
  f.env.IEUM_SETUP_HASH = hex(next.replaceAll('-', ''));
  const laptop = await authenticator('rsa');
  const b = await f.register(laptop, next);
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.equal((await f.call('/api/state', undefined, { cookie: b.cookie })).data.jobs.length, 1);
  assert.equal((await f.login(laptop)).status, 200);
  assert.equal((await f.login(phone)).status, 200);
});

test('패스키 · 로그인 뒤 이동 주소는 이 사이트 안의 경로만 허용한다', async (t) => {
  const { call, register } = setup(t);
  const device = await authenticator();
  const o = await call('/auth/register/options', { code: 'ABCD-EFGH-JKLM-NPQR-STUV' });
  const r = await call('/auth/register/verify', { id: o.data.id, code: 'ABCD-EFGH-JKLM-NPQR-STUV', next: '//evil.example/x', credential: device.create(o.data) });
  assert.equal(r.data.next, '/room');
  // 브라우저는 주소 속 탭·줄바꿈을 지우고 읽는다. '/<탭>/evil.example'은 다른 사이트가 된다.
  for (const [next, to] of [['/\t/evil.example', '/room'], ['/\n/evil.example', '/room'], ['/connect/authorize?code=1', '/connect/authorize?code=1']]) {
    const q = await call('/auth/login/options', {});
    assert.equal((await call('/auth/login/verify', { id: q.data.id, next, credential: await device.get(q.data) })).data.next, to);
  }
  assert.equal((await call('/oauth/authorize?client_id=x')).location, '/login?next=%2Foauth%2Fauthorize%3Fclient_id%3Dx');
});

test('패스키 · 설정 코드가 준비되지 않았으면 등록을 멈춘다', async (t) => {
  const f = setup(t);
  f.env.IEUM_SETUP_HASH = '';
  assert.equal((await f.call('/auth/register/options', { code: f.code })).status, 503);
  assert.equal((await f.call('/auth/login/options', {})).status, 409);
});

test('패스키 · 세션은 14일 미사용·90일 최대로 끝나고, 쿠키 연장도 서버 만료를 넘지 않는다', async (t) => {
  const { call, register, sql } = setup(t);
  const r = await register(await authenticator());
  const row = sql.prepare('SELECT expires,seen,created FROM ieum_owner_session').get();
  assert.equal(row.expires - row.created, 90 * 86400);
  // Within a day: no new cookie.
  const same = await call('/api/state', undefined, { cookie: r.cookie });
  assert.equal(same.status, 200);
  assert.equal(same.set, null);
  // Used again after 10 days: still signed in; the cookie is re-issued only up to the server expiry.
  sql.prepare('UPDATE ieum_owner_session SET seen=seen-864000, created=created-864000, expires=expires-864000').run();
  const later = await call('/api/state', undefined, { cookie: r.cookie });
  assert.equal(later.status, 200);
  assert.equal(later.cookie, r.cookie);
  const age = Number(/Max-Age=(\d+)/.exec(later.set)[1]);
  assert.ok(age <= 80 * 86400 && age > 79 * 86400, String(age));
  const room = await call('/room', undefined, { cookie: r.cookie });
  assert.equal(room.status, 200);
  assert.equal(room.set, null); // refreshed once, not on every request
  // 15 days without use: signed out, /room goes back to the sign-in page.
  sql.prepare('UPDATE ieum_owner_session SET seen=seen-15*86400').run();
  assert.equal((await call('/api/state', undefined, { cookie: r.cookie })).status, 401);
  assert.equal((await call('/room', undefined, { cookie: r.cookie })).status, 302);
  // Used every day, a session still ends 90 days after sign-in.
  sql.prepare('DELETE FROM ieum_owner_session').run();
  const t0 = Math.floor(Date.now() / 1000);
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen) VALUES(?,?,?,?)')
    .run(hex(r.cookie.split('=')[1]), t0 - 90 * 86400, t0 - 1, t0 - 60);
  assert.equal((await call('/api/state', undefined, { cookie: r.cookie })).status, 401);
  // Logout ends a live session at once.
  sql.prepare('UPDATE ieum_owner_session SET expires=?').run(t0 + 3600);
  assert.equal((await call('/api/state', undefined, { cookie: r.cookie })).status, 200);
  await call('/auth/logout', {}, { cookie: r.cookie });
  assert.equal((await call('/api/state', undefined, { cookie: r.cookie })).status, 401);
});

test('패스키 · 0037 마이그레이션은 기존 무기한 세션을 오늘부터 14일로 바꾸고 바로 끊지 않는다', async () => {
  const sql = new DatabaseSync(':memory:');
  const files = fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort();
  for (const f of files.filter((f) => f < '0030')) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires) VALUES(?,?,?)').run('h', 100, 100 + 30 * 86400);
  for (const f of files.filter((f) => f >= '0030' && f < '0037')) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  assert.deepEqual({ ...sql.prepare('SELECT expires,seen FROM ieum_owner_session').get() }, { expires: 253402300799, seen: 100 });
  for (const f of files.filter((f) => f >= '0037')) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const row = sql.prepare('SELECT expires,seen FROM ieum_owner_session').get();
  assert.ok(Math.abs(row.seen - now) < 60 && Math.abs(row.expires - (now + 14 * 86400)) < 60, JSON.stringify(row));
  sql.close();
});

test('패스키 · 로그인한 소유자가 Claude 듀엣 커넥터를 승인하면 /bridge에서 체크인할 수 있다', async (t) => {
  const { call, register } = setup(t);
  const owner = await register(await authenticator());
  const verifier = createHash('sha256').update('v' + Math.random()).digest('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const authorize =
    '/oauth/authorize?' +
    new URLSearchParams({
      response_type: 'code',
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      state: 'st',
      resource: site + '/bridge',
      scope: 'ieum.duet offline_access',
      code_challenge_method: 'S256',
      code_challenge: challenge,
    });
  // Claude discovers the issuer from the 401 challenge.
  const probe = await worker.fetch(
    new Request(site + '/bridge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }),
    { DB: setup.lastDB },
  );
  assert.equal(probe.status, 401);
  assert.match(probe.headers.get('www-authenticate'), /resource_metadata="https:\/\/ieum\.example\.invalid\/\.well-known\/oauth-protected-resource\/bridge"/);
  // Signed out: the approval page sends the owner to the built-in login and back.
  const out = await call(authorize);
  assert.equal(out.status, 302);
  assert.equal(out.location, '/login?next=' + encodeURIComponent(authorize));
  // Signed in: consent page, then approve.
  const page = await call(authorize, undefined, { cookie: owner.cookie });
  assert.equal(page.status, 200);
  const request = page.data.match(/name="request" value="([a-f0-9]{80})"/)[1];
  const send = (path, form, headers = {}) =>
    worker.fetch(
      new Request(site + path, {
        method: 'POST',
        redirect: 'manual',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
        body: new URLSearchParams(form).toString(),
      }),
      { DB: setup.lastDB, IEUM_AUTH: 'passkey' },
    );
  const denied = await send('/oauth/consent', { request, decision: 'approve' }, { Origin: site });
  assert.equal(denied.status, 403); // no owner session
  const ok = await send('/oauth/consent', { request, decision: 'approve' }, { Origin: site, Cookie: owner.cookie });
  assert.equal(ok.status, 303);
  const back = new URL(ok.headers.get('location'));
  assert.equal(back.origin + back.pathname, 'https://claude.ai/api/mcp/auth_callback');
  const tokens = await (
    await send('/oauth/token', {
      grant_type: 'authorization_code',
      client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
      resource: site + '/bridge',
      code: back.searchParams.get('code'),
      code_verifier: verifier,
    })
  ).json();
  assert.match(tokens.access_token, /^ia_/);
  const checkin = await worker.fetch(
    new Request(site + '/bridge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tokens.access_token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_checkin', arguments: {} } }),
    }),
    { DB: setup.lastDB, IEUM_AUTH: 'passkey' },
  );
  const { result } = await checkin.json();
  assert.equal(result.isError, undefined, JSON.stringify(result));
  assert.ok(result.content[0].text.length > 0);
});

test('패스키 · 중요 작업은 5분 안에 지문/PIN으로 다시 확인해야 한다(재확인)', async (t) => {
  const { call, register, login, stepup, sql } = setup(t);
  const device = await authenticator();
  const owner = await register(device);
  const cookie = owner.cookie;
  const post = (path, body) => call('/api/' + path, body, { cookie });
  const sensitive = [
    ['key', { role: 'duet' }],
    ['invite', { role: 'pickle' }],
    // Agent-browser approval grants the same access as an invite (managePair).
    ['approve', { role: 'pickle', ticket: 'x', mark: '123456' }],
    ['rest', { action: 'issue', role: 'dots', revision: null }],
    ['pairconnect', { code: 'ABCD-2345' }],
    ['lockdown', {}],
    ['logoutall', {}],
    ['sessionrevoke', { id: '0'.repeat(16) }],
    ['passkeydelete', { id: 'x' }],
  ];
  for (const [path, body] of sensitive) {
    const r = await post(path, body);
    assert.equal(r.status, 403, path);
    assert.equal(r.data.error, 'stepup_required', path);
  }
  // A project approval (with 'decision') shares the path name but is not an agent-browser approval.
  assert.notEqual((await post('approve', { decision: 'approve', id: 1 })).data.error, 'stepup_required');
  // Reading, revoking and turning off need no step-up.
  assert.equal((await post('keyoff', { role: 'duet' })).status, 200);
  assert.equal((await post('sessions', {})).status, 200);
  assert.equal((await post('securitylog', {})).status, 200);
  // Step-up needs a signed-in session and a valid signature.
  assert.equal((await call('/auth/stepup/options', {})).status, 401);
  assert.equal((await stepup(device, cookie, { tamper: true })).status, 403);
  const ok = await stepup(device, cookie);
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const issued = await post('key', { role: 'duet' });
  assert.equal(issued.status, 200);
  assert.match(issued.data.key, /^ieum_[a-f0-9]{80}$/);
  assert.equal((await post('invite', { role: 'pickle' })).status, 200);
  const cut = await post('lockdown', { sessions: true });
  assert.equal(cut.status, 200, JSON.stringify(cut.data));
  assert.equal(cut.data.counts.duet, 1); // the MCP key issued just above
  // Five minutes later it asks again.
  sql.prepare('UPDATE ieum_owner_session SET stepup_at=stepup_at-301').run();
  assert.equal((await post('key', { role: 'duet' })).data.error, 'stepup_required');
  // A step-up challenge belongs to the session that asked for it.
  const second = (await login(device)).cookie;
  const o = await call('/auth/stepup/options', {}, { cookie });
  const cross = await call('/auth/stepup/verify', { id: o.data.id, credential: await device.get(o.data) }, { cookie: second });
  assert.equal(cross.status, 403);
  assert.equal((await call('/api/key', { role: 'duet' }, { cookie: second })).data.error, 'stepup_required');
  const events = sql.prepare('SELECT event FROM ieum_security_log ORDER BY id').all().map((r) => r.event);
  for (const e of ['passkey_add', 'login', 'stepup', 'key_issue', 'invite_create']) assert.ok(events.includes(e), e);
});

test('패스키 · 내 로그인 세션 목록, 다른 기기 끊기, 모든 기기에서 로그아웃', async (t) => {
  const { call, register, login, stepup } = setup(t);
  const device = await authenticator();
  const win = { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36' };
  const a = (await register(device)).cookie;
  const b = (await login(device, undefined, { headers: win, cf: { country: 'KR' } })).cookie;
  const c = (await login(device)).cookie;
  const list = (await call('/api/sessions', {}, { cookie: a })).data;
  assert.equal(list.sessions.length, 3);
  assert.equal(list.sessions.filter((s) => s.current).length, 1);
  const bRow = list.sessions.find((s) => s.browser === 'Windows · Chrome');
  assert.equal(bRow.country, 'KR');
  assert.ok(!JSON.stringify(list).includes(a.split('=')[1]));
  assert.equal((await stepup(device, a)).status, 200);
  const mine = list.sessions.find((s) => s.current).id;
  assert.equal((await call('/api/sessionrevoke', { id: mine }, { cookie: a })).status, 400);
  assert.equal((await call('/api/sessionrevoke', { id: bRow.id }, { cookie: a })).status, 200);
  assert.equal((await call('/api/state', undefined, { cookie: b })).status, 401);
  // Other devices only: this one stays signed in.
  const others = await call('/api/logoutall', { all: false }, { cookie: a });
  assert.equal(others.status, 200);
  assert.equal(others.data.count, 1);
  assert.equal((await call('/api/state', undefined, { cookie: c })).status, 401);
  assert.equal((await call('/api/state', undefined, { cookie: a })).status, 200);
  // Everything, including this device.
  const all = await call('/api/logoutall', { all: true }, { cookie: a });
  assert.equal(all.status, 200);
  assert.match(all.set, /__Host-ieum-owner=; .*Max-Age=0/);
  assert.equal((await call('/api/state', undefined, { cookie: a })).status, 401);
});

test('패스키 · 패스키 목록과 삭제(마지막 패스키는 지울 수 없음)', async (t) => {
  const f = setup(t);
  const phone = await authenticator();
  const a = (await f.register(phone)).cookie;
  assert.equal((await f.stepup(phone, a)).status, 200);
  let keys = (await f.call('/api/passkeys', {}, { cookie: a })).data.passkeys;
  assert.equal(keys.length, 1);
  assert.equal((await f.call('/api/passkeydelete', { id: keys[0].id }, { cookie: a })).status, 409);
  const next = 'WXYZ-2345-6789-ABCD-EFGH';
  f.env.IEUM_SETUP_HASH = hex(next.replaceAll('-', ''));
  const laptop = await authenticator('rsa');
  const onLaptop = await f.register(laptop, next);
  assert.equal(onLaptop.status, 200);
  keys = (await f.call('/api/passkeys', {}, { cookie: a })).data.passkeys;
  assert.equal(keys.length, 2);
  // Another sign-in with the phone passkey (e.g. a stranger's browser).
  const b = (await f.login(phone)).cookie;
  assert.equal((await f.call('/api/state', undefined, { cookie: b })).status, 200);
  // A session from before migration 0038 has no passkey recorded: it is left for the session list.
  f.sql.prepare("INSERT INTO ieum_owner_session(hash,created,expires,seen) VALUES('old',?,?,?)").run(...[0, 1, 0].map((d) => Math.floor(Date.now() / 1000) + d * 86400));
  const del = await f.call('/api/passkeydelete', { id: phone.id }, { cookie: a });
  assert.equal(del.status, 200, JSON.stringify(del.data));
  // Sign-ins made with the deleted passkey end, except the device doing the delete.
  assert.equal(del.data.sessions, 1);
  assert.equal((await f.call('/api/state', undefined, { cookie: b })).status, 401);
  assert.equal((await f.call('/api/state', undefined, { cookie: a })).status, 200);
  assert.equal((await f.call('/api/state', undefined, { cookie: onLaptop.cookie })).status, 200);
  assert.ok(f.sql.prepare("SELECT 1 FROM ieum_owner_session WHERE hash='old'").get());
  assert.equal((await f.login(phone)).status, 403);
  assert.equal((await f.login(laptop)).status, 200);
  const log = f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='passkey_delete'").get();
  assert.equal(JSON.parse(log.detail).sessions, 1);
  // The laptop is now the last passkey: it cannot go, and its sessions stay.
  assert.equal((await f.call('/api/passkeydelete', { id: laptop.id }, { cookie: a })).status, 409);
  assert.equal((await f.call('/api/state', undefined, { cookie: onLaptop.cookie })).status, 200);
});

test('패스키 · 분실 복구를 고르면 새 패스키만 남기고 기존 로그인을 모두 끝낸다', async (t) => {
  const f = setup(t);
  const phone = await authenticator();
  const old = (await f.register(phone)).cookie;
  const next = 'WXYZ-2345-6789-ABCD-EFGH';
  f.env.IEUM_SETUP_HASH = hex(next.replaceAll('-', ''));
  const laptop = await authenticator('rsa');
  const o = await f.call('/auth/register/options', { code: next });
  assert.equal(o.data.registered, true);
  assert.equal((await f.call('/auth/register/verify', { id: o.data.id, code: next, reset: 'yes', credential: laptop.create(o.data) })).status, 400);
  const o2 = await f.call('/auth/register/options', { code: next });
  const r = await f.call('/auth/register/verify', { id: o2.data.id, code: next, reset: true, credential: laptop.create(o2.data) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await f.call('/api/state', undefined, { cookie: old })).status, 401);
  assert.equal((await f.call('/api/state', undefined, { cookie: r.cookie })).status, 200);
  assert.equal((await f.login(phone)).status, 403);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_passkey').get().n, 1);
  const log = JSON.parse(f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='passkey_add' ORDER BY id DESC").get().detail);
  assert.deepEqual([log.reset, log.removed], [true, 1]);
});

test('패스키 · 설정 코드는 발급 후 24시간만 쓸 수 있다', async (t) => {
  const f = setup(t);
  const digest = hex(f.code.replaceAll('-', ''));
  const t0 = Math.floor(Date.now() / 1000);
  f.env.IEUM_SETUP_HASH = digest + ':' + (t0 - 86401);
  const late = await f.call('/auth/register/options', { code: f.code });
  assert.equal(late.status, 403);
  assert.match(late.data.error, /만료/);
  f.env.IEUM_SETUP_HASH = digest + ':' + (t0 - 3600);
  assert.equal((await f.call('/auth/register/options', { code: f.code })).status, 200);
  // An older value without the issue time counts from its first use.
  f.env.IEUM_SETUP_HASH = digest;
  assert.equal((await f.call('/auth/register/options', { code: f.code })).status, 200);
  f.sql.prepare('UPDATE ieum_owner SET code_seen=code_seen-86401').run();
  assert.equal((await f.call('/auth/register/options', { code: f.code })).status, 403);
  f.env.IEUM_SETUP_HASH = 'not-a-hash';
  assert.equal((await f.call('/auth/register/options', { code: f.code })).status, 503);
});

test('보안 기록 · IP 원문과 비밀값 없이 남기고, 최근 7일 새 연결·새 국가 로그인을 알려 준다', async (t) => {
  const f = setup(t);
  const device = await authenticator();
  const net = { headers: { 'cf-connecting-ip': '203.0.113.7' }, cf: { country: 'KR', asn: 4766, asOrganization: 'Example Telecom' } };
  const a = (await f.register(device)).cookie;
  assert.equal((await f.stepup(device, a)).status, 200);
  const { data } = await f.call('/api/key', { role: 'dots' }, { cookie: a });
  // An earlier sign-in from Korea, then a new one from another country.
  assert.equal((await f.login(device, undefined, net)).status, 200);
  f.sql.prepare("UPDATE ieum_security_log SET at=at-30*86400 WHERE event='login'").run();
  assert.equal((await f.login(device, undefined, { ...net, cf: { country: 'US' } })).status, 200);
  const dump = JSON.stringify(f.sql.prepare('SELECT * FROM ieum_security_log').all());
  assert.ok(!dump.includes('203.0.113.7'));
  assert.ok(!dump.includes(data.key));
  assert.ok(!dump.includes(a.split('=')[1]));
  const log = (await f.call('/api/securitylog', {}, { cookie: a })).data;
  const login = log.items.find((x) => x.event === 'login' && x.country === 'KR');
  assert.match(login.ip, /^[a-f0-9]{16}$/);
  assert.equal(login.org, 'Example Telecom');
  assert.deepEqual(log.items.find((x) => x.event === 'key_issue').detail, { role: 'dots' });
  const alerts = (await f.call('/api/securityalerts', {}, { cookie: a })).data;
  assert.deepEqual(alerts.new_countries, ['US']);
  assert.ok(alerts.connections.some((x) => x.event === 'key_issue'));
  assert.equal(alerts.count, alerts.connections.length + 1);
  // Logout is recorded too.
  await f.call('/auth/logout', {}, { cookie: a });
  assert.ok(f.sql.prepare("SELECT 1 FROM ieum_security_log WHERE event='logout'").get());
});

test('패스키 · PC 화면의 QR로 등록한 휴대폰은 보안 화면에 휴대폰으로 적힌다', async (t) => {
  const { call, code, sql } = setup(t);
  const device = await authenticator();
  const o = await call('/auth/register/options', { code });
  const body = { id: o.data.id, code, credential: device.create(o.data) };
  assert.equal((await call('/auth/register/verify', { ...body, phone: 'yes' })).status, 400);
  const r = await call('/auth/register/verify', { ...body, phone: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(sql.prepare('SELECT label FROM ieum_passkey').get().label, '휴대폰 (QR로 등록)');
});

test('로그인 화면 · 설정 코드가 없으면 설치 파일을 다시 여는 방법을 먼저, AI로 설치한 사람의 방법을 그다음에 알려 준다', async (t) => {
  const html = (await setup(t).call('/login')).data;
  assert.match(html, /코드가 없으면[\s\S]*?설치 파일을 다시 열고 <b>1<\/b>[\s\S]*?downloads\/ieum-install\.cmd"[\s\S]*?AI로 설치했다면[\s\S]*?이음 설정 코드를 새로 만들어 줘[\s\S]*?ieum-setup-code\.txt/);
  assert.match(html, /24시간/);
  assert.doesNotMatch(html, /설치할 때 받은/);
});

test('패스키 · 이름 바꾸기와 지금 이 기기 표시', async (t) => {
  const f = setup(t);
  const pc = await authenticator();
  const a = (await f.register(pc)).cookie;
  const list = async () => (await f.call('/api/passkeys', {}, { cookie: a })).data.passkeys;
  // 지금 로그인에 쓴 패스키에 '이 기기' 표시.
  const [mine] = await list();
  assert.equal(mine.current, true);
  // 본인 확인 없이 바꾼다(지우기·추가와 달리 위험이 없다). 앞뒤 공백은 지우고 저장한다.
  const r = await f.call('/api/passkeyrename', { id: mine.id, label: '  회사 노트북  ' }, { cookie: a });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data, { ok: true, label: '회사 노트북' });
  assert.equal((await list())[0].label, '회사 노트북');
  const log = JSON.parse(f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='passkey_rename' ORDER BY id DESC").get().detail);
  assert.deepEqual([log.from, log.to], [mine.label, '회사 노트북']);
  // 빈 이름, 31자 이상, 줄바꿈·제어 문자, 다른 키, 없는 패스키는 거절.
  for (const [body, code] of [
    [{ id: mine.id, label: '   ' }, 400],
    [{ id: mine.id, label: '가'.repeat(31) }, 400],
    [{ id: mine.id, label: '줄\n바꿈' }, 400],
    [{ id: mine.id, label: 7 }, 400],
    [{ id: mine.id, label: '이름', extra: 1 }, 400],
    [{ id: 'nope', label: '이름' }, 404],
  ]) assert.equal((await f.call('/api/passkeyrename', body, { cookie: a })).status, code, JSON.stringify(body));
  assert.equal((await f.call('/api/passkeyrename', { id: mine.id, label: '가'.repeat(30) }, { cookie: a })).status, 200);
  // 로그인하지 않았으면 401.
  assert.equal((await f.call('/api/passkeyrename', { id: mine.id, label: '남' })).status, 401);
});

test('패스키 · 로그인한 소유자는 설정 코드 없이 보안 화면에서 새 기기를 추가한다', async (t) => {
  const f = setup(t);
  const pc = await authenticator();
  const a = (await f.register(pc)).cookie;
  // 본인 확인(지문/PIN) 전에는 막는다.
  assert.equal((await f.call('/api/passkeyadd', {}, { cookie: a })).data.error, 'stepup_required');
  assert.equal((await f.stepup(pc, a)).status, 200);
  const o = await f.call('/api/passkeyadd', {}, { cookie: a });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.deepEqual(o.data.publicKey.excludeCredentials.map((c) => c.id), [pc.id]);
  assert.equal(o.data.publicKey.rp.id, rpId);
  const phone = await authenticator('rsa');
  const cred = phone.create(o.data);
  // 다른 로그인 세션(다른 사람 브라우저)은 이 요청 번호를 쓸 수 없다.
  const b = (await f.login(pc)).cookie;
  assert.equal((await f.stepup(pc, b)).status, 200);
  assert.equal((await f.call('/api/passkeyadd', { id: o.data.id, credential: cred }, { cookie: b })).status, 403);
  // 형식이 틀리면 거절하고, 분실 복구(reset)는 받지 않는다.
  const o2 = await f.call('/api/passkeyadd', {}, { cookie: a });
  assert.equal((await f.call('/api/passkeyadd', { id: o2.data.id, credential: phone.create(o2.data), reset: true }, { cookie: a })).status, 400);
  const o3 = await f.call('/api/passkeyadd', {}, { cookie: a });
  const r = await f.call('/api/passkeyadd', { id: o3.data.id, credential: phone.create(o3.data), phone: true }, { cookie: a });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.label, '휴대폰 (QR로 등록)');
  assert.equal(r.set, null); // 이 기기의 로그인은 그대로다.
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_passkey').get().n, 2);
  assert.equal((await f.login(phone)).status, 200);
  assert.equal((await f.call('/api/state', undefined, { cookie: a })).status, 200);
  // 같은 요청 번호는 다시 쓸 수 없다.
  assert.equal((await f.call('/api/passkeyadd', { id: o3.data.id, credential: phone.create(o3.data) }, { cookie: a })).status, 400);
  const log = JSON.parse(f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='passkey_add' ORDER BY id DESC").get().detail);
  assert.deepEqual([log.device, log.via], ['휴대폰 (QR로 등록)', 'signed_in']);
  // 로그인하지 않았으면 401.
  assert.equal((await f.call('/api/passkeyadd', {})).status, 401);
  // 업데이트 탭이 지금 버전을 보여 줄 수 있게 상태에 버전이 있다.
  assert.match((await f.call('/api/state', undefined, { cookie: a })).data.version, /^\d+\.\d+\.\d+$/);
});

// ── 저장소가 쉬는 중(무료 저장소의 하루 한도) ──
test('패스키 · 저장소가 쉬는 중이면 쪽을 열 때 날것의 오류 글 대신 로그인 화면으로 보내고, API는 까닭을 그대로 알린다', async (t) => {
  const { call, register, env } = setup(t);
  const r = await register(await authenticator());
  const real = env.DB.prepare;
  let down = true;
  env.DB.prepare = (s) => {
    if (down) throw Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");
    return real(s);
  };
  // 로그인 여부를 읽지 못했으므로 로그인하지 않은 것으로 다룬다(더 엄격한 쪽). 쪽은 로그인 화면으로 간다.
  const room = await call('/room', undefined, { cookie: r.cookie });
  assert.equal(room.status, 302, JSON.stringify(room.data));
  assert.equal(room.location, '/login?next=%2Froom');
  for (const path of ['/login', '/login.js', '/login.css']) assert.equal((await call(path, undefined, { cookie: r.cookie })).status, 200, path);
  // 로그인 화면이 묻는 길과 API는 503과 까닭을 준다. 401(로그인하세요)로 바꾸지 않는다.
  for (const [path, body] of [['/auth/status', {}], ['/api/state', undefined]]) {
    const out = await call(path, body, { cookie: r.cookie });
    assert.equal(out.status, 503, path);
    assert.equal(out.data.code, 'storage_limit', path);
    assert.match(out.data.error, /저장소가.*쉬는 중/, path);
  }
  // 저장소가 열리면 같은 로그인으로 그대로 들어간다.
  down = false;
  assert.equal((await call('/room', undefined, { cookie: r.cookie })).status, 200);
  assert.equal((await call('/api/state', undefined, { cookie: r.cookie })).status, 200);
});
