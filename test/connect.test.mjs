// General MCP connection (/mcp): dynamic registration, role choice on approval, role-bound tokens.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid';
const chatgpt = 'https://chatgpt.com/connector_platform_oauth_redirect';
const claude = { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', back: 'https://claude.ai/api/mcp/auth_callback' };
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('hex');

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort())
    sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return { bind: (...a) => ({ first: () => st.get(...a) ?? null, all: () => ({ results: st.all(...a) }), run: () => st.run(...a) }) };
    },
  };
  const env = { DB, IEUM_AUTH: 'passkey' };
  // An owner session, as the passkey login would leave it.
  const token = randomBytes(40).toString('hex');
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run('pk:owner');
  // Signed in and confirmed with a passkey just now (approving an app needs a check within 5 minutes).
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)').run(sha(token), 1, 253402300799, Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000));
  const cookie = '__Host-ieum-owner=' + token;
  const send = (path, { method, form, data, headers = {}, owner = false, cf } = {}) => {
    const h = { ...headers };
    if (owner) h.Cookie = cookie;
    let body;
    if (form) {
      h['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    } else if (data !== undefined) {
      h['Content-Type'] = 'application/json';
      body = JSON.stringify(data);
    }
    const req = new Request(site + path, { method: method || (body ? 'POST' : 'GET'), headers: h, body, redirect: 'manual' });
    if (cf) Object.defineProperty(req, 'cf', { value: cf });
    return worker.fetch(req, env);
  };
  const register = async (meta) => {
    const r = await send('/connect/register', { data: meta });
    return { status: r.status, body: await r.json() };
  };
  // Run authorize → consent → token for a client; returns the token response.
  async function connect({ client_id, redirect_uri, secret, role, auth = 'post' }) {
    const verifier = b64(randomBytes(32));
    const query =
      '/connect/authorize?' +
      new URLSearchParams({
        response_type: 'code',
        client_id,
        redirect_uri,
        state: 's1',
        resource: site + '/mcp',
        scope: 'ieum.role offline_access',
        code_challenge_method: 'S256',
        code_challenge: b64(createHash('sha256').update(verifier).digest()),
      });
    const page = await send(query, { owner: true });
    assert.equal(page.status, 200);
    const html = await page.text();
    const request = html.match(/name="request" value="([a-f0-9]{80})"/)[1];
    const done = await send('/connect/consent', { form: { request, decision: 'approve', role }, headers: { Origin: site }, owner: true });
    assert.equal(done.status, 303);
    const back = new URL(done.headers.get('location'));
    assert.equal(back.origin + back.pathname, redirect_uri);
    assert.equal(back.searchParams.get('iss'), site + '/connect');
    assert.equal(back.searchParams.get('state'), 's1');
    const form = { grant_type: 'authorization_code', code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri, resource: site + '/mcp' };
    const headers = {};
    if (secret && auth === 'basic') headers.Authorization = 'Basic ' + btoa(client_id + ':' + secret);
    else Object.assign(form, { client_id }, secret ? { client_secret: secret } : {});
    const r = await send('/connect/token', { form, headers });
    return { status: r.status, body: await r.json(), html };
  }
  const rpc = async (path, bearer, method, params = {}) => {
    const r = await send(path, { data: { jsonrpc: '2.0', id: 1, method, params }, headers: { Authorization: 'Bearer ' + bearer } });
    return { status: r.status, body: r.status === 200 ? await r.json() : await r.text() };
  };
  return { sql, env, send, register, connect, rpc };
}

test('앱 연결 · /mcp는 OAuth 안내를 주고, 발급자 정보에 동적 등록 주소가 있다', async (t) => {
  const { send } = setup(t);
  const probe = await send('/mcp', { data: { jsonrpc: '2.0', id: 1, method: 'initialize' } });
  assert.equal(probe.status, 401);
  assert.equal(
    probe.headers.get('www-authenticate'),
    `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource/mcp", scope="ieum.role"`,
  );
  const resource = await (await send('/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(resource.resource, site + '/mcp');
  assert.deepEqual(resource.authorization_servers, [site + '/connect']);
  for (const path of ['/.well-known/oauth-authorization-server/connect', '/connect/.well-known/oauth-authorization-server']) {
    const meta = await (await send(path)).json();
    assert.equal(meta.issuer, site + '/connect');
    assert.equal(meta.registration_endpoint, site + '/connect/register');
    assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);
  }
  // Pinned Claude profile on /bridge is unchanged.
  assert.equal((await (await send('/.well-known/oauth-authorization-server')).json()).issuer, site);
});

test('앱 연결 · ChatGPT처럼 등록한 앱을 닷츠로 승인하면 /mcp에서 닷츠 도구를 쓴다', async (t) => {
  const { register, connect, rpc, send, sql } = setup(t);
  const reg = await register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'client_secret_post' });
  assert.equal(reg.status, 201);
  assert.match(reg.body.client_id, /^icc_[a-f0-9]{40}$/);
  assert.match(reg.body.client_secret, /^[a-f0-9]{80}$/);
  const out = await connect({ client_id: reg.body.client_id, redirect_uri: chatgpt, secret: reg.body.client_secret, role: 'dots' });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.match(out.html, /돌아갈 곳 &nbsp; <b>chatgpt\.com<\/b>/);
  assert.match(out.html, /value="dots"/);
  assert.doesNotMatch(out.html, /value="owner"/);
  assert.match(out.body.access_token, /^iga_[a-f0-9]{80}$/);
  assert.match(out.body.refresh_token, /^igr_/);
  const init = await rpc('/mcp', out.body.access_token, 'initialize', { protocolVersion: '2025-06-18' });
  assert.equal(init.body.result.serverInfo.name, 'ieum-dots');
  const list = await rpc('/mcp', out.body.access_token, 'tools/list');
  // Dots gets the Dots account toolset, never the owner tools.
  const names = list.body.result.tools.map((x) => x.name);
  for (const n of ['ieum_checkin_dots', 'ieum_next_dots', 'ieum_submit_dots', 'ieum_read_dots', 'ieum_files_dots', 'ieum_setup', 'ieum_status'])
    assert.ok(names.includes(n), n);
  for (const n of ['ieum_create', 'ieum_cycle', 'ieum_finalize', 'ieum_review']) assert.ok(!names.includes(n), n);
  const owner = await rpc('/mcp', out.body.access_token, 'tools/call', { name: 'ieum_create', arguments: { title: 'x' } });
  assert.equal(owner.body.result.isError, true);
  const call = await rpc('/mcp', out.body.access_token, 'tools/call', { name: 'ieum_checkin_dots', arguments: {} });
  assert.equal(call.body.result.isError, undefined, JSON.stringify(call.body));
  assert.ok(sql.prepare('SELECT seen FROM ieum_connect_grant WHERE role=?').get('dots').seen > 0);
  // The token is for /mcp only.
  assert.equal((await rpc('/bridge', out.body.access_token, 'tools/list')).status, 401);
  // Owner view lists the app.
  const check = await send('/api/connectioncheck', { data: {}, headers: { Origin: site }, owner: true });
  const apps = (await check.json()).apps;
  assert.deepEqual(apps.map((a) => [a.role, a.app]), [['dots', 'ChatGPT']]);
});

test('앱 연결 · 등록과 승인 요청의 잘못된 값은 거절한다', async (t) => {
  const { register, send } = setup(t);
  for (const uris of [['http://evil.example/cb'], ['https://a.example/cb#x'], ['https://u:p@a.example/cb'], [], ['ftp://a.example']])
    assert.equal((await register({ redirect_uris: uris })).status, 400, JSON.stringify(uris));
  assert.equal((await register({ redirect_uris: ['http://127.0.0.1:3333/cb'], token_endpoint_auth_method: 'none' })).status, 201);
  assert.equal((await register({ redirect_uris: [chatgpt], token_endpoint_auth_method: 'private_key_jwt' })).status, 400);
  const reg = (await register({ redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  const base = {
    response_type: 'code',
    client_id: reg.client_id,
    redirect_uri: chatgpt,
    state: 's',
    code_challenge_method: 'S256',
    code_challenge: 'x'.repeat(43),
  };
  const ask = (over) => send('/connect/authorize?' + new URLSearchParams({ ...base, ...over }), { owner: true });
  assert.equal((await ask({})).status, 200);
  assert.equal((await ask({ redirect_uri: 'https://evil.example/cb' })).status, 400);
  assert.equal((await ask({ client_id: 'icc_' + '0'.repeat(40) })).status, 400);
  assert.equal((await ask({ client_id: 'https://evil.example/client.json' })).status, 400);
  assert.equal((await ask({ code_challenge_method: 'plain' })).status, 400);
  assert.equal((await ask({ resource: site + '/bridge' })).status, 400);
  assert.equal((await ask({ scope: 'ieum.duet' })).status, 400);
  // Signed out: the built-in login comes first.
  const out = await send('/connect/authorize?' + new URLSearchParams(base));
  assert.equal(out.status, 302);
  assert.match(out.headers.get('location'), /^\/login\?next=%2Fconnect%2Fauthorize%3F/);
});

test('앱 연결 · 승인은 한 번만, 역할은 반드시 고르고, 소유자 세션과 출처가 맞아야 한다', async (t) => {
  const { register, send } = setup(t);
  const reg = (await register({ redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  const page = await send(
    '/connect/authorize?' +
      new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: chatgpt, state: 's', code_challenge_method: 'S256', code_challenge: 'y'.repeat(43) }),
    { owner: true },
  );
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' https:\/\/chatgpt\.com https:;/);
  const request = (await page.text()).match(/name="request" value="([a-f0-9]{80})"/)[1];
  const consent = (form, opts = {}) => send('/connect/consent', { form: { request, ...form }, headers: { Origin: site }, owner: true, ...opts });
  assert.equal((await consent({ decision: 'approve', role: '' })).status, 400); // empty role (an omitted role means 닷츠 only for ChatGPT: connect-chatgpt.test.mjs)
  assert.equal((await consent({ decision: 'approve', role: 'owner' })).status, 400);
  assert.equal((await consent({ decision: 'approve', role: 'duet' }, { headers: { Origin: 'https://evil.example' } })).status, 403);
  assert.equal((await consent({ decision: 'approve', role: 'duet' }, { owner: false })).status, 403);
  assert.equal((await consent({ decision: 'approve', role: 'duet' })).status, 303);
  // A repeated approval (e.g. a browser pre-submitting the form) re-issues a fresh code and redirects again.
  const again = await consent({ decision: 'approve', role: 'duet' });
  assert.equal(again.status, 303);
  assert.ok(new URL(again.headers.get('location')).searchParams.get('code'));
  assert.equal((await consent({ decision: 'deny' })).status, 303); // still pending: deny cancels it
  assert.equal((await consent({ decision: 'approve', role: 'duet' })).status, 400); // gone after deny
});

test('앱 연결 · 토큰 교환은 클라이언트 인증·검증 코드·한 번 사용을 지킨다', async (t) => {
  const { register, connect, send } = setup(t);
  const reg = (await register({ client_name: 'App', redirect_uris: [chatgpt] })).body; // default: client_secret_basic
  // Wrong secret.
  await assert.rejects(connect({ client_id: reg.client_id, redirect_uri: chatgpt, secret: 'f'.repeat(80), role: 'muse', auth: 'basic' }).then((r) => assert.equal(r.status, 200)));
  const ok = await connect({ client_id: reg.client_id, redirect_uri: chatgpt, secret: reg.client_secret, role: 'muse', auth: 'basic' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  // Refresh rotates; replaying the old refresh token ends the connection.
  const form = { grant_type: 'refresh_token', refresh_token: ok.body.refresh_token };
  const basic = { Authorization: 'Basic ' + btoa(reg.client_id + ':' + reg.client_secret) };
  const next = await send('/connect/token', { form, headers: basic });
  assert.equal(next.status, 200);
  const rotated = await next.json();
  assert.notEqual(rotated.refresh_token, ok.body.refresh_token);
  const replay = await send('/connect/token', { form, headers: basic });
  assert.equal(replay.status, 400);
  assert.equal((await replay.json()).reauthorization_required, true);
  const after = await send('/connect/token', { form: { grant_type: 'refresh_token', refresh_token: rotated.refresh_token }, headers: basic });
  assert.equal(after.status, 400);
});

test('앱 연결 · 같은 역할을 새로 승인하면 이전 연결이 끊기고, 소유자가 해제할 수 있다', async (t) => {
  const { register, connect, rpc, send } = setup(t);
  const a = (await register({ client_name: 'A', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  const first = await connect({ client_id: a.client_id, redirect_uri: chatgpt, role: 'dots' });
  // Claude's pinned client, no registration needed.
  const second = await connect({ client_id: claude.id, redirect_uri: claude.back, role: 'dots' });
  assert.equal(second.status, 200, JSON.stringify(second.body));
  assert.match(second.html, /기존 연결을 대체/);
  assert.equal((await rpc('/mcp', first.body.access_token, 'tools/list')).status, 401);
  assert.equal((await rpc('/mcp', second.body.access_token, 'tools/list')).status, 200);
  // Different roles coexist.
  const duet = await connect({ client_id: claude.id, redirect_uri: claude.back, role: 'duet' });
  assert.equal((await rpc('/mcp', duet.body.access_token, 'initialize')).body.result.serverInfo.name, 'ieum-duet');
  const off = await send('/api/connectoff', { data: { role: 'dots' }, headers: { Origin: site }, owner: true });
  assert.equal(off.status, 200);
  assert.equal((await rpc('/mcp', second.body.access_token, 'tools/list')).status, 401);
  assert.equal((await rpc('/mcp', duet.body.access_token, 'tools/list')).status, 200);
  // Revocation by the app.
  await send('/connect/revoke', { form: { client_id: claude.id, token: duet.body.access_token } });
  assert.equal((await rpc('/mcp', duet.body.access_token, 'tools/list')).status, 401);
});

test('REST v2 · 앱 연결 토큰과 역할 키로 MCP와 같은 도구를 REST로 실행한다', async (t) => {
  const { register, connect, send, rpc, sql } = setup(t);
  const spec = await (await send('/api/v2/openapi.json?role=dots')).json();
  assert.equal(spec.openapi, '3.1.0');
  assert.equal(spec.servers[0].url, site);
  assert.ok(spec.paths['/api/v2/tools/ieum_checkin']);
  assert.match(spec.paths['/api/v2/tools/ieum_next_dots'].post.description, /^\[앱 연결\(OAuth\) 전용\]/);
  assert.equal((await send('/api/v2/openapi.json?role=owner')).status, 400);
  assert.equal((await send('/api/v2/tools')).status, 401);
  // Dots via an app connection (OAuth): Dots account tools.
  const reg = (await register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  const dots = (await connect({ client_id: reg.client_id, redirect_uri: chatgpt, role: 'dots' })).body.access_token;
  const bearer = { Authorization: 'Bearer ' + dots };
  const list = await (await send('/api/v2/tools', { headers: bearer })).json();
  assert.equal(list.role, 'dots');
  assert.ok(list.tools.some((x) => x.name === 'ieum_next_dots'));
  assert.ok(!list.tools.some((x) => x.name === 'ieum_create'));
  const next = await send('/api/v2/tools/ieum_next_dots', { data: {}, headers: bearer });
  assert.equal(next.status, 200);
  const body = await next.json();
  assert.equal(body.ok, true);
  assert.equal(body.role, 'dots');
  const mcp = await rpc('/mcp', dots, 'tools/call', { name: 'ieum_next_dots', arguments: {} });
  assert.deepEqual(Object.keys(JSON.parse(mcp.body.result.content[0].text)).sort(), Object.keys(body.result).sort());
  assert.equal((await send('/api/v2/tools/ieum_create', { data: {}, headers: bearer })).status, 404);
  assert.equal((await send('/api/v2/tools/ieum_setup', { data: { role: 'duet' }, headers: bearer })).status, 403);
  assert.equal((await send('/api/v2/tools/ieum_next_dots?token=x', { data: {}, headers: bearer })).status, 400);
  assert.equal((await send('/api/v2/tools/ieum_next_dots', { data: [], headers: bearer })).status, 400);
  // A role key from ‘MCP 설정’ works too. Issuing one needs a fresh passkey check (step-up).
  sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL').run();
  const stale = await send('/api/key', { data: { role: 'duet' }, headers: { Origin: site }, owner: true });
  assert.equal(stale.status, 403);
  assert.equal((await stale.json()).error, 'stepup_required');
  sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(Math.floor(Date.now() / 1000));
  const issued = await send('/api/key', { data: { role: 'duet' }, headers: { Origin: site }, owner: true });
  const key = (await issued.json()).key;
  const checkin = await send('/api/v2/tools/ieum_checkin', { data: {}, headers: { Authorization: 'Bearer ' + key } });
  assert.equal(checkin.status, 200);
  assert.equal((await checkin.json()).role, 'duet');
});

test('앱 연결 · Codex처럼 공개 클라이언트 문서(CIMD)와 PC 루프백 주소로 연결한다', async (t) => {
  const { send, rpc, sql } = setup(t);
  const id = 'https://chatgpt.com/oauth/codex/client.json';
  const docs = {
    [id]: { client_id: id, client_name: 'Codex', application_type: 'native', redirect_uris: ['http://127.0.0.1/callback', 'http://localhost/callback'], token_endpoint_auth_method: 'none' },
    'https://evil.example/c.json': { client_id: 'https://other.example/c.json', redirect_uris: ['https://evil.example/cb'] },
  };
  const real = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = async (url, init) => {
    const doc = docs[String(url)];
    if (!doc) return real(url, init);
    fetched++;
    return new Response(JSON.stringify(doc), { headers: { 'Content-Type': 'application/json' } });
  };
  t.after(() => (globalThis.fetch = real));
  const verifier = b64(randomBytes(32));
  const ask = (over = {}) =>
    send(
      '/connect/authorize?' +
        new URLSearchParams({
          response_type: 'code', client_id: id, redirect_uri: 'http://127.0.0.1:4008/callback', state: 'st',
          scope: 'ieum.role offline_access', resource: site + '/mcp', code_challenge_method: 'S256',
          code_challenge: b64(createHash('sha256').update(verifier).digest()), ...over,
        }),
      { owner: true },
    );
  const page = await ask();
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /<b>Codex<\/b><span>chatgpt\.com이 게시한 앱 정보입니다<\/span>/);
  assert.match(html, /돌아갈 곳 &nbsp; <b>127\.0\.0\.1:4008<\/b>/);
  assert.equal(fetched, 1);
  assert.equal((await ask({ redirect_uri: 'http://127.0.0.1:5000/other' })).status, 400); // path must match
  assert.equal((await ask({ redirect_uri: 'https://evil.example/callback' })).status, 400);
  assert.equal((await ask({ client_id: 'https://evil.example/c.json', redirect_uri: 'https://evil.example/cb' })).status, 400); // id mismatch
  const request = html.match(/name="request" value="([a-f0-9]{80})"/)[1];
  const done = await send('/connect/consent', { form: { request, decision: 'approve', role: 'dots' }, headers: { Origin: site }, owner: true });
  const back = new URL(done.headers.get('location'));
  assert.equal(back.origin + back.pathname, 'http://127.0.0.1:4008/callback');
  const tok = await send('/connect/token', {
    form: { grant_type: 'authorization_code', client_id: id, code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri: 'http://127.0.0.1:4008/callback', resource: site + '/mcp' },
  });
  assert.equal(tok.status, 200);
  const { access_token } = await tok.json();
  const list = await rpc('/mcp', access_token, 'tools/list');
  assert.ok(list.body.result.tools.some((x) => x.name === 'ieum_next_dots'));
  assert.equal(fetched, 2); // Codex once (cached after) + the mismatched document once
  assert.equal(sql.prepare('SELECT name FROM ieum_connect_client WHERE client_id=?').get(id).name, 'Codex');
});

// --- 승인 화면 강화: 재확인, 권한 문구, 처음 보는 돌아갈 곳, 등록 수 제한 ---
const now = () => Math.floor(Date.now() / 1000);
// authorize 화면을 열고 동의 양식의 request 값을 돌려준다.
async function ask(f, client_id, redirect_uri) {
  const page = await f.send(
    '/connect/authorize?' +
      new URLSearchParams({
        response_type: 'code', client_id, redirect_uri, state: 's1', resource: site + '/mcp', scope: 'ieum.role offline_access',
        code_challenge_method: 'S256', code_challenge: b64(createHash('sha256').update('v'.repeat(43)).digest()),
      }),
    { owner: true },
  );
  const html = await page.text();
  return { status: page.status, html, request: html.match(/name="request" value="([a-f0-9]{80})"/)?.[1] };
}
const consent = (f, form, cf) => f.send('/connect/consent', { form, headers: { Origin: site }, owner: true, cf });

test('앱 연결 · 승인은 5분 안에 지문/PIN 재확인이 있어야 하고(없으면 403), 거절은 바로 된다', async (t) => {
  const f = setup(t);
  const reg = (await f.register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now() - 301);
  const stale = await ask(f, reg.client_id, chatgpt);
  assert.match(stale.html, /id="stepup"[\s\S]*본인 확인이 필요합니다[\s\S]*지문\/PIN으로 확인/);
  assert.match(stale.html, /<script src="\/connect\/consent\.js" defer><\/script>/);
  const denied = await consent(f, { request: stale.request, decision: 'approve', role: 'dots' });
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /본인 확인이 필요합니다/);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_connect_grant WHERE code_hash IS NOT NULL').get().n, 0);
  assert.equal((await consent(f, { request: stale.request, decision: 'deny' })).status, 303);
  // 재확인 후에는 같은 화면에서 승인된다. 방금 로그인한 세션도 재확인으로 본다.
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  const fresh = await ask(f, reg.client_id, chatgpt);
  assert.doesNotMatch(fresh.html, /id="stepup"/);
  assert.equal((await consent(f, { request: fresh.request, decision: 'approve', role: 'dots' })).status, 303);
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL, created=?').run(now() - 10);
  assert.doesNotMatch((await ask(f, reg.client_id, chatgpt)).html, /id="stepup"/);
  // 화면 스크립트: 인라인 없이 같은 출처에서 받는다.
  const js = await f.send('/connect/consent.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  const code = await js.text();
  assert.ok(code.includes('/auth/stepup/options') && code.includes('confirm_host'));
  assert.match(stale.html, /^<!doctype html>/);
});

test('앱 연결 · 동의 화면은 역할별 실제 권한을 보여 준다 (피클 = 전체 열람·업무 등록)', async (t) => {
  const f = setup(t);
  const reg = (await f.register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  const { html } = await ask(f, reg.client_id, chatgpt);
  assert.ok(html.includes('<b>피클</b></span><small>모든 업무 원문·담당 결과·최종 보고 열람, 업무 등록·최종 보고 저장 (반려·재시도 포함), 댓글 작성, 파일 올리기, 문서 제작 단계 처리, 콘텐츠 업무의 올릴 글 확인</small>'));
  assert.ok(html.includes('<b>듀엣</b></span><small>배정 업무 원문·내 결과 열람, 결과·파일 제출, 댓글 작성, 문서 제작 단계 제출, 순차 업무 반려, 참여 토론 발언·투표</small>'));
  assert.ok(html.includes('<b>뮤즈</b></span><small>배정 업무 원문·내 결과 열람, 문안별 승인 없이 결과·파일 게시, 콘텐츠 업무의 올릴 글 올리기, 댓글 작성'));
  assert.ok(html.includes('<b>닷츠</b><em class="oauth-tag good">이 앱에 추천</em></span><small>배정 자료의 사실·수치 검토 결과·파일 제출, 댓글 작성'));
  assert.ok(html.includes('어느 역할도 연결 관리·키 발급은 할 수 없습니다.'));
  // 예전의 잘못된 안내(피클도 업무 등록 권한 없음)는 없다.
  assert.doesNotMatch(html, /업무 등록과 연결 관리 권한은 없습니다/);
  // ChatGPT로 돌아가는 연결은 처음이어도 경고 상자 없이 닷츠가 미리 선택된다.
  assert.doesNotMatch(html, /oauth-warn/);
});

test('앱 연결 · 처음 보는 돌아갈 곳은 이름을 직접 입력해야 승인되고, 피클은 한 번 더 확인한다', async (t) => {
  const f = setup(t);
  const evil = 'https://evil.example/cb';
  const reg = (await f.register({ client_name: 'ChatGPT', redirect_uris: [evil], token_endpoint_auth_method: 'none' })).body;
  let a = await ask(f, reg.client_id, evil);
  assert.match(a.html, /class="oauth-warn" role="alert"><p><b>처음 보는 곳으로 돌아가는 연결입니다<\/b>/);
  assert.match(a.html, /name="confirm_host" required[^>]*data-host="evil\.example"/);
  assert.match(a.html, /name="pickle_ok" value="1"/);
  const typed = (await consent(f, { request: a.request, decision: 'approve', role: 'dots' }));
  assert.equal(typed.status, 400);
  assert.match(await typed.text(), /돌아갈 곳 이름이 다릅니다/);
  assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'dots', confirm_host: 'chatgpt.com' })).status, 400);
  // 피클은 이름을 맞게 써도 권한 확인란이 필요하다.
  const pickle = await consent(f, { request: a.request, decision: 'approve', role: 'pickle', confirm_host: 'evil.example' });
  assert.equal(pickle.status, 400);
  assert.match(await pickle.text(), /피클 권한 확인이 필요합니다/);
  const ok = await consent(f, { request: a.request, decision: 'approve', role: 'pickle', confirm_host: ' EVIL.example ', pickle_ok: '1' },
    { country: 'KR' });
  assert.equal(ok.status, 303);
  // 토큰까지 받으면 그 곳은 더 이상 처음 보는 곳이 아니다.
  const tok = await f.send('/connect/token', { form: { grant_type: 'authorization_code', client_id: reg.client_id,
    code: new URL(ok.headers.get('location')).searchParams.get('code'), code_verifier: 'v'.repeat(43), redirect_uri: evil } });
  assert.equal(tok.status, 200);
  a = await ask(f, reg.client_id, evil);
  assert.doesNotMatch(a.html, /oauth-warn/);
  assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'muse' })).status, 303);
  // 보안 기록과 연결 요약: 돌아갈 곳·클라이언트 종류·승인 국가.
  const log = f.sql.prepare("SELECT detail,country FROM ieum_security_log WHERE event='oauth_consent' ORDER BY id").all();
  assert.deepEqual(JSON.parse(log[0].detail), { via: 'connect', role: 'pickle', app: 'ChatGPT', host: 'evil.example', kind: 'dcr' });
  assert.equal(log[0].country, 'KR');
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  const apps = await (await f.send('/api/connectioncheck', { data: {}, headers: { Origin: site }, owner: true })).json();
  assert.deepEqual(apps.apps.map((x) => [x.role, x.host, x.client_kind, x.approved_country]), [['pickle', 'evil.example', 'dcr', 'KR']]);
});

test('앱 연결 · 동적 등록은 같은 네트워크에서 10분에 5건까지, 허용 목록이 있으면 그 호스트만', async (t) => {
  const f = setup(t);
  const reg = (ip, uri = chatgpt) => f.send('/connect/register', { data: { redirect_uris: [uri], token_endpoint_auth_method: 'none' },
    headers: { 'cf-connecting-ip': ip } });
  for (let i = 0; i < 5; i++) assert.equal((await reg('198.51.100.9')).status, 201);
  const blocked = await reg('198.51.100.9');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.headers.get('retry-after'), '600');
  assert.equal((await reg('198.51.100.10')).status, 201);
  // 소유자 보안 기록에는 섞이지 않는다.
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  const log = await (await f.send('/api/securitylog', { data: {}, headers: { Origin: site }, owner: true })).json();
  assert.equal(log.items.some((x) => x.event === 'app_register'), false);
  // IEUM_CONNECT_ALLOWED_HOSTS: 목록 밖 호스트는 등록·승인 화면 모두 거절.
  const before = (await reg('198.51.100.11', 'https://evil.example/cb')).status === 201;
  assert.ok(before);
  const old = f.sql.prepare("SELECT client_id FROM ieum_connect_client WHERE redirect_uris LIKE '%evil%'").get().client_id;
  f.env.IEUM_CONNECT_ALLOWED_HOSTS = ' chatgpt.com , claude.ai ';
  assert.equal((await reg('198.51.100.12', 'https://evil.example/cb')).status, 400);
  assert.equal((await reg('198.51.100.12')).status, 201);
  assert.equal((await ask(f, old, 'https://evil.example/cb')).status, 400);
  // 고정 클라이언트(Claude)는 그대로.
  assert.equal((await ask(f, claude.id, claude.back)).status, 200);
  // HTTPS 앱 정보 문서(CIMD)도 목록 밖 호스트로는 승인 화면이 열리지 않는다.
  const docId = 'https://evil.example/c.json';
  const docs = {
    [docId]: { client_id: docId, client_name: 'Evil', redirect_uris: ['https://evil.example/cb'] },
    'https://chatgpt.com/app/c.json': { client_id: 'https://chatgpt.com/app/c.json', client_name: 'ChatGPT', redirect_uris: [chatgpt] },
  };
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) =>
    docs[String(url)] ? new Response(JSON.stringify(docs[String(url)]), { headers: { 'Content-Type': 'application/json' } }) : real(url, init);
  t.after(() => (globalThis.fetch = real));
  assert.equal((await ask(f, docId, 'https://evil.example/cb')).status, 400);
  assert.equal((await ask(f, 'https://chatgpt.com/app/c.json', chatgpt)).status, 200);
});

test('듀엣·뮤즈 OAuth · 승인에도 재확인이 필요하고, 듀엣을 새로 승인하면 이전 연결이 끊긴다', async (t) => {
  const f = setup(t);
  const verifier = 'w'.repeat(43);
  const challenge = b64(createHash('sha256').update(verifier).digest());
  const duet = async () => {
    const page = await f.send('/oauth/authorize?' + new URLSearchParams({ response_type: 'code', client_id: claude.id,
      redirect_uri: claude.back, state: 'st', resource: site + '/bridge', scope: 'ieum.duet offline_access',
      code_challenge_method: 'S256', code_challenge: challenge }), { owner: true });
    const html = await page.text();
    return { html, request: html.match(/name="request" value="([a-f0-9]{80})"/)[1] };
  };
  const approve = (path, request) => f.send(path, { form: { request, decision: 'approve' }, headers: { Origin: site }, owner: true });
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL').run();
  let d = await duet();
  assert.match(d.html, /id="stepup"/);
  assert.equal((await approve('/oauth/consent', d.request)).status, 403);
  const muse = await f.send('/muse-work/authorize?' + new URLSearchParams({ response_type: 'code', client_id: 'ieum-muse-work',
    redirect_uri: 'https://agent.meta.ai/api/hatch/oauth/callback', state: 'st', resource: site + '/muse-work/bridge',
    scope: 'ieum.muse.work', code_challenge_method: 'S256', code_challenge: challenge }), { owner: true });
  const museHtml = await muse.text();
  assert.match(museHtml, /id="stepup"/);
  const museRequest = museHtml.match(/name="request" value="([a-f0-9]{80})"/)[1];
  assert.equal((await approve('/muse-work/consent', museRequest)).status, 403);
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  assert.equal((await approve('/muse-work/consent', museRequest)).status, 303);
  const tokens = [];
  for (let i = 0; i < 2; i++) {
    d = await duet();
    assert.doesNotMatch(d.html, /id="stepup"/);
    assert.match(d.html, /새로 승인하면 이전 듀엣 OAuth 연결은 끊깁니다/);
    const done = await approve('/oauth/consent', d.request);
    assert.equal(done.status, 303);
    const r = await f.send('/oauth/token', { form: { grant_type: 'authorization_code', client_id: claude.id, redirect_uri: claude.back,
      resource: site + '/bridge', code: new URL(done.headers.get('location')).searchParams.get('code'), code_verifier: verifier } });
    tokens.push((await r.json()).access_token);
  }
  assert.equal((await f.rpc('/bridge', tokens[0], 'tools/list')).status, 401);
  assert.equal((await f.rpc('/bridge', tokens[1], 'tools/list')).status, 200);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_duet_oauth WHERE issued IS NOT NULL').get().n, 1);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_security_log WHERE event='oauth_consent'").get().n, 3);
});
