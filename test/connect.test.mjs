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
    batch: async (list) => list.map((st) => st.all()),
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
  assert.match(out.html, /끊으려면 협업 운영 → 보안 → 연결된 비서/, '보안 화면에 있는 이름 그대로');
  assert.match(out.html, /승인하면 이음으로 돌아가 다음 단계를 하세요/);
  assert.doesNotMatch(out.html, /본인이 직접 시작한 연결 요청만/, '조심할 말은 한 번만');
  assert.match(out.html, /비밀번호나 연결 키를 묻지 않습니다/);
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
  const { register, connect, send, sql } = setup(t);
  const reg = (await register({ client_name: 'App', redirect_uris: [chatgpt] })).body; // default: client_secret_basic
  // Wrong secret.
  await assert.rejects(connect({ client_id: reg.client_id, redirect_uri: chatgpt, secret: 'f'.repeat(80), role: 'muse', auth: 'basic' }).then((r) => assert.equal(r.status, 200)));
  const ok = await connect({ client_id: reg.client_id, redirect_uri: chatgpt, secret: reg.client_secret, role: 'muse', auth: 'basic' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
  // Refresh rotates; replaying the old refresh token more than 60 seconds later ends the connection.
  const form = { grant_type: 'refresh_token', refresh_token: ok.body.refresh_token };
  const basic = { Authorization: 'Basic ' + btoa(reg.client_id + ':' + reg.client_secret) };
  const next = await send('/connect/token', { form, headers: basic });
  assert.equal(next.status, 200);
  const rotated = await next.json();
  assert.notEqual(rotated.refresh_token, ok.body.refresh_token);
  sql.prepare('UPDATE ieum_connect_grant SET refreshed=refreshed-61').run();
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
  assert.match(second.html, /oauth-tag[^>]*>연결됨 · /);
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
  // 안내에 적힌 이름(ieum_checkin·ieum_files)도 /mcp처럼 REST에서 된다.
  assert.equal((await send('/api/v2/tools/ieum_checkin', { data: {}, headers: bearer })).status, 200);
  const made = await (await send('/api/jobs', { data: { request_id: 'guide-1', title: '포스터', source: '원문', roles: ['dots'], dispatch: true, deliverables: [{ kind: 'image', role: 'dots' }] }, headers: { Origin: site }, owner: true })).json();
  const guide = (await (await send('/api/v2/tools/ieum_next_dots', { data: { id: made.id }, headers: bearer })).json()).result.job.brief.deliverable_guide;
  assert.match(guide.rest, /\/api\/v2\/tools\/ieum_files/);
  const accept = await send('/api/v2/tools/ieum_files', { data: JSON.parse(guide.accept.slice(guide.accept.indexOf('{'))), headers: bearer });
  assert.equal(accept.status, 200, await accept.text());
  assert.equal((await send('/api/v2/tools/ieum_setup', { data: { role: 'duet' }, headers: bearer })).status, 403);
  // 꺼 두면 앱 연결 전용 이름으로 불러도 역할 도구와 똑같이 꺼 둔 것으로 답한다.
  const turn = (enabled) => send('/api/roleswitch', { data: { action: 'set', role: 'dots', enabled }, headers: { Origin: site }, owner: true });
  assert.equal((await turn(false)).status, 200);
  for (const [name, data] of [['ieum_checkin', {}], ['ieum_checkin_dots', {}], ['ieum_next_dots', {}], ['ieum_setup', { role: 'dots' }]]) {
    const off = await send('/api/v2/tools/' + name, { data, headers: bearer });
    assert.deepEqual([off.status, (await off.json()).role_off], [403, true], name);
  }
  assert.match((await rpc('/mcp', dots, 'tools/call', { name: 'ieum_next_dots', arguments: {} })).body.result.content[0].text, /닷츠는 사용자가 꺼 두었습니다/);
  await turn(true);
  assert.equal((await send('/api/v2/tools/ieum_next_dots', { data: {}, headers: bearer })).status, 200);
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
  assert.match(html, /<b>Codex<\/b>[\s\S]*<span>chatgpt\.com이 게시한 앱 정보입니다<\/span>/);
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
// 접힌 자리를 뺀 화면과, 승인 단추의 이름
const unfolded = (html) => html.replace(/<details[^]*?<\/details>/g, '');
const approveName = (html) => html.match(/<button name="decision" value="approve"[^>]*>([^<]+)<\/button>/)?.[1];
const consent = (f, form, cf) => f.send('/connect/consent', { form, headers: { Origin: site }, owner: true, cf });

test('앱 연결 · 승인은 5분 안에 지문/PIN 재확인이 있어야 하고(없으면 403), 거절은 바로 된다', async (t) => {
  const f = setup(t);
  const reg = (await f.register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' })).body;
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now() - 301);
  const stale = await ask(f, reg.client_id, chatgpt);
  assert.equal(approveName(stale.html), '본인 확인하고 승인');
  assert.match(stale.html, /data-left="0"/);
  assert.match(stale.html, /<script src="\/connect\/consent\.js" defer><\/script>/);
  const denied = await consent(f, { request: stale.request, decision: 'approve', role: 'dots' });
  assert.equal(denied.status, 403);
  assert.match(await denied.text(), /본인 확인이 필요합니다/);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_connect_grant WHERE code_hash IS NOT NULL').get().n, 0);
  assert.equal((await consent(f, { request: stale.request, decision: 'deny' })).status, 303);
  // 재확인 후에는 같은 화면에서 승인된다. 방금 로그인한 세션도 재확인으로 본다.
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  const fresh = await ask(f, reg.client_id, chatgpt);
  assert.equal(approveName(fresh.html), '승인');
  assert.equal((await consent(f, { request: fresh.request, decision: 'approve', role: 'dots' })).status, 303);
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL, created=?').run(now() - 10);
  assert.equal(approveName((await ask(f, reg.client_id, chatgpt)).html), '승인');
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
  assert.ok(html.includes('<li><b>피클</b> 모든 업무 원문·담당 결과·최종 보고 열람, 업무 등록·최종 보고 저장 (반려·재시도 포함), 댓글 작성, 파일 올리기, 문서 파일 만들기 단계 처리, 콘텐츠 업무의 올릴 글 확인</li>'));
  assert.ok(html.includes('<li><b>듀엣</b> 배정 업무 원문·내 결과 열람, 결과·파일 제출, 댓글 작성, 문서 파일 만들기 단계 제출, 순차 업무 반려, 참여 토론 발언·투표</li>'));
  assert.ok(html.includes('<li><b>뮤즈</b> 배정 업무 원문·내 결과 열람, 문안별 승인 없이 결과·파일 게시, 콘텐츠 업무의 올릴 글 올리기, 댓글 작성'));
  assert.ok(html.includes('<b>닷츠</b><em class="oauth-tag good">이 앱에 추천</em></span>'));
  assert.ok(html.includes('<li><b>닷츠</b> 배정 자료의 사실·수치 검토 결과·파일 제출, 댓글 작성'));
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
  assert.doesNotMatch(a.html, /placeholder="evil\.example"/, '적을 답을 칸 안에 미리 보이지 않는다');
  assert.doesNotMatch(a.html, /피클 선택 시 필수/);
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
  assert.equal(approveName(d.html), '본인 확인하고 승인');
  assert.equal((await approve('/oauth/consent', d.request)).status, 403);
  const muse = await f.send('/muse-work/authorize?' + new URLSearchParams({ response_type: 'code', client_id: 'ieum-muse-work',
    redirect_uri: 'https://agent.meta.ai/api/hatch/oauth/callback', state: 'st', resource: site + '/muse-work/bridge',
    scope: 'ieum.muse.work', code_challenge_method: 'S256', code_challenge: challenge }), { owner: true });
  const museHtml = await muse.text();
  assert.equal(approveName(museHtml), '본인 확인하고 승인');
  const museRequest = museHtml.match(/name="request" value="([a-f0-9]{80})"/)[1];
  assert.equal((await approve('/muse-work/consent', museRequest)).status, 403);
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  assert.equal((await approve('/muse-work/consent', museRequest)).status, 303);
  const tokens = [];
  for (let i = 0; i < 2; i++) {
    d = await duet();
    assert.equal(approveName(d.html), '승인');
    // 끊길 연결이 있을 때만 끊긴다고 한다
    if (i) assert.match(unfolded(d.html), /지금 듀엣 연결은 끊깁니다 · Claude/);
    else assert.doesNotMatch(d.html, /지금 듀엣 연결은 끊깁니다/);
    const done = await approve('/oauth/consent', d.request);
    assert.equal(done.status, 303);
    const r = await f.send('/oauth/token', { form: { grant_type: 'authorization_code', client_id: claude.id, redirect_uri: claude.back,
      resource: site + '/bridge', code: new URL(done.headers.get('location')).searchParams.get('code'), code_verifier: verifier } });
    tokens.push((await r.json()).access_token);
  }
  assert.equal((await f.rpc('/bridge', tokens[0], 'tools/list')).status, 401);
  assert.equal((await f.rpc('/bridge', tokens[1], 'tools/list')).status, 200);
  // 이미 끝난 연결을 다시 잇는 때에는 끊긴다고 하지 않는다
  f.sql.prepare('UPDATE ieum_duet_oauth SET issued=issued-?,refreshed=NULL,access_until=1,refresh_floor=NULL WHERE issued IS NOT NULL').run(91 * 86400);
  assert.doesNotMatch(unfolded((await duet()).html), /지금 듀엣 연결은 끊깁니다/);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_duet_oauth WHERE issued IS NOT NULL').get().n, 1);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_security_log WHERE event='oauth_consent'").get().n, 3);
});

// --- 연결이 오래 이어지는지: 만료 안내, 다시 승인, 갱신 답을 놓쳤을 때, 끝난 연결, 연결 시험 ---
const DAY = 86400;
// 시계를 앞으로 돌린다. 소유자는 그동안에도 로그인해 있고 방금 본인 확인을 한 것으로 둔다.
function clock(t, f) {
  let at = Math.floor(Date.now() / 1000);
  t.mock.method(Date, 'now', () => at * 1000);
  const go = (sec) => {
    at += sec;
    f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?,seen=?').run(at, at);
  };
  go(0);
  return go;
}
const own = async (f, path, data = {}, status = 200) => {
  const r = await f.send('/api/' + path, { data, headers: { Origin: site }, owner: true });
  const body = await r.json();
  assert.equal(r.status, status, path + ' ' + JSON.stringify(body));
  return body;
};
const app = async (f, name = 'App', back = chatgpt) =>
  (await f.register({ client_name: name, redirect_uris: [back], token_endpoint_auth_method: 'none' })).body.client_id;
const link = async (f, client_id, role, redirect_uri = chatgpt) => {
  const r = await f.connect({ client_id, redirect_uri, role });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return r.body;
};
const renew = async (f, client_id, refresh_token) => {
  const r = await f.send('/connect/token', { form: { grant_type: 'refresh_token', client_id, refresh_token } });
  return { status: r.status, body: await r.json() };
};
const ask401 = async (f, path, headers) => {
  const r = await f.send(path, { data: { jsonrpc: '2.0', id: 1, method: 'tools/list' }, headers });
  assert.equal(r.status, 401);
  return { www: r.headers.get('www-authenticate'), body: await r.json() };
};
const bearer = (token) => ({ Authorization: 'Bearer ' + token });

test('앱 연결 · 만료되거나 끊긴 앱 토큰의 401도 /mcp의 승인 안내를 가리켜 앱이 스스로 갱신할 수 있다', async (t) => {
  const f = setup(t), go = clock(t, f), id = await app(f);
  const mine = `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource/mcp", scope="ieum.role", error="invalid_token"`;
  const pair = await link(f, id, 'pickle');
  go(3601);
  assert.equal((await ask401(f, '/mcp', bearer(pair.access_token))).www, mine);
  const next = await renew(f, id, pair.refresh_token);
  assert.equal(next.status, 200);
  assert.equal((await f.rpc('/mcp', next.body.access_token, 'tools/list')).status, 200);
  await own(f, 'connectoff', { role: 'pickle' });
  assert.equal((await ask401(f, '/mcp', bearer(next.body.access_token))).www, mine);
  // /bridge는 지금처럼 듀엣 승인을 가리킨다. 앱 토큰을 잘못 넣은 때도 같다.
  const duet = `Bearer resource_metadata="${site}/.well-known/oauth-protected-resource/bridge", scope="ieum.duet"`;
  assert.equal((await ask401(f, '/bridge', {})).www, duet);
  for (const token of ['ia_' + '0'.repeat(80), next.body.access_token])
    assert.equal((await ask401(f, '/bridge', bearer(token))).www, duet + ', error="invalid_token"');
});

test('앱 연결 · 등록한 지 오래된 앱도 끊긴 뒤 같은 등록으로 다시 승인하면 바로 붙는다', async (t) => {
  const f = setup(t), go = clock(t, f);
  const id = await app(f);
  await link(f, id, 'dots');
  // 소유자가 끊은 뒤
  go(2 * DAY);
  await own(f, 'connectoff', { role: 'dots' });
  await link(f, id, 'dots');
  // 다른 앱이 같은 역할을 가져가고, 그 사이 또 다른 앱이 등록·승인해 정리가 돌아도
  await link(f, await app(f, 'Other', 'https://claude.ai/api/mcp/auth_callback'), 'dots', 'https://claude.ai/api/mcp/auth_callback');
  go(2 * DAY);
  await link(f, await app(f, 'Third', 'https://grok.com/cb'), 'grok', 'https://grok.com/cb');
  await link(f, id, 'dots');
  // 연결의 끝(90일)이 지나 다시 승인할 때
  go(91 * DAY);
  await link(f, id, 'dots');
  // 이 규칙이 생기기 전에 연결한 앱도 한 번 갱신하면 같다.
  const pair = await link(f, id, 'dots');
  f.sql.prepare('UPDATE ieum_connect_client SET created=1 WHERE client_id=?').run(id);
  assert.equal((await renew(f, id, pair.refresh_token)).status, 200);
  await own(f, 'connectoff', { role: 'dots' });
  await app(f, 'Again');
  await link(f, id, 'dots');
  // 연결한 적 없이 하루가 지난 등록은, 승인 화면을 열면 살아남고 그냥 두면 정리된다.
  const late = await app(f, 'Late'), never = await app(f, 'Never');
  go(2 * DAY);
  await link(f, late, 'muse');
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_connect_client WHERE client_id=?').get(never).n, 0);
});

test('앱 연결 · 같은 갱신 토큰을 60초 안에 다시 보내면 같은 새 토큰을 주고, 지나서 쓰면 연결을 끊는다', async (t) => {
  const f = setup(t), go = clock(t, f), id = await app(f);
  const first = await link(f, id, 'grok');
  go(3601);
  // 도구 두 개가 나란히 갱신한 때
  const [a, b] = await Promise.all([renew(f, id, first.refresh_token), renew(f, id, first.refresh_token)]);
  assert.deepEqual([a.status, b.status], [200, 200]);
  assert.deepEqual(a.body, b.body);
  assert.match(a.body.access_token, /^iga_[a-f0-9]{80}$/);
  assert.match(a.body.refresh_token, /^igr_[a-f0-9]{80}\.[a-f0-9]{80}$/);
  // 답을 놓치고 조금 뒤 다시 보낸 때: 남은 시간만큼만 알려 준다.
  go(59);
  const again = await renew(f, id, first.refresh_token);
  assert.deepEqual(again.body, { ...a.body, expires_in: 3541 });
  assert.equal((await f.rpc('/mcp', again.body.access_token, 'tools/list')).status, 200);
  // 이어서 갱신해도 되고, 두 번 전의 토큰은 새 토큰을 받지 못한다.
  const next = await renew(f, id, again.body.refresh_token);
  assert.equal(next.status, 200);
  assert.notEqual(next.body.refresh_token, again.body.refresh_token);
  go(61);
  const late = await renew(f, id, again.body.refresh_token);
  assert.deepEqual([late.status, late.body.error, late.body.access_token], [400, 'invalid_grant', undefined]);
  assert.equal((await f.rpc('/mcp', next.body.access_token, 'tools/list')).status, 401);
  assert.equal((await renew(f, id, next.body.refresh_token)).status, 400);
});

test('앱 연결 · 60초 안이라도 다른 앱이나 끊은 연결에는 새 토큰을 주지 않고, 새 토큰은 서버만 아는 값 없이는 만들 수 없다', async (t) => {
  const f = setup(t), go = clock(t, f), id = await app(f), other = await app(f, 'Other');
  const first = await link(f, id, 'grok');
  await link(f, other, 'gemini');
  go(3601);
  // 같은 옛 토큰이라도 다른 설치본에서는 다른 토큰이 나온다(ieum_security_salt가 다르다).
  const g = setup(t);
  for (const table of ['ieum_connect_client', 'ieum_connect_grant'])
    for (const row of f.sql.prepare('SELECT * FROM ' + table).all())
      g.sql.prepare(`INSERT INTO ${table}(${Object.keys(row)}) VALUES(${Object.keys(row).map(() => '?')})`).run(...Object.values(row));
  const elsewhere = await renew(g, id, first.refresh_token);
  assert.equal(elsewhere.status, 200);
  const next = (await renew(f, id, first.refresh_token)).body;
  assert.notEqual(next.access_token, elsewhere.body.access_token);
  assert.notEqual(next.refresh_token, elsewhere.body.refresh_token);
  // DB에는 해시만 남고, 옛 토큰이나 DB의 해시로 셈해서 나오는 값도 아니다.
  const row = f.sql.prepare("SELECT * FROM ieum_connect_grant WHERE role='grok'").get();
  for (const secret of [next.access_token, next.refresh_token, first.refresh_token]) assert.ok(!JSON.stringify(row).includes(secret));
  const guesses = [first.refresh_token, row.request_hash, row.request_hash + first.refresh_token].flatMap((s) =>
    ['sha256', 'sha512'].map((h) => createHash(h).update(s).digest('hex')));
  for (const g of guesses) assert.ok(!next.access_token.includes(g.slice(0, 40)) && !next.refresh_token.includes(g.slice(0, 40)));
  const stolen = await renew(f, other, first.refresh_token);
  assert.deepEqual([stolen.status, stolen.body.access_token], [400, undefined]);
  // 소유자가 끊은 직후의 재시도도 살아나지 않는다.
  const again = await link(f, id, 'grok');
  assert.equal((await renew(f, id, again.refresh_token)).status, 200);
  await own(f, 'connectoff', { role: 'grok' });
  assert.equal((await renew(f, id, again.refresh_token)).status, 400);
});

test('앱 연결 · state를 보내지 않는 앱도 PKCE가 맞으면 승인되고, 돌려줄 때 state를 붙이지 않는다', async (t) => {
  const f = setup(t), id = await app(f), verifier = 'v'.repeat(43);
  const query = { response_type: 'code', client_id: id, redirect_uri: chatgpt, code_challenge_method: 'S256',
    code_challenge: b64(createHash('sha256').update(verifier).digest()) };
  const open = (over = {}) => f.send('/connect/authorize?' + new URLSearchParams({ ...query, ...over }), { owner: true });
  const { code_challenge, ...plain } = query;
  assert.equal((await f.send('/connect/authorize?' + new URLSearchParams(plain), { owner: true })).status, 400, 'PKCE는 꼭 있어야 한다');
  assert.equal((await open({ state: 'x'.repeat(2049) })).status, 400);
  const request = async () => (await (await open()).text()).match(/name="request" value="([a-f0-9]{80})"/)[1];
  const no = new URL((await consent(f, { request: await request(), decision: 'deny' })).headers.get('location'));
  assert.deepEqual([no.searchParams.get('error'), no.searchParams.has('state')], ['access_denied', false]);
  const back = new URL((await consent(f, { request: await request(), decision: 'approve', role: 'grok' })).headers.get('location'));
  assert.equal(back.searchParams.has('state'), false);
  const form = { grant_type: 'authorization_code', client_id: id, code: back.searchParams.get('code'), redirect_uri: chatgpt };
  assert.equal((await f.send('/connect/token', { form: { ...form, code_verifier: 'w'.repeat(43) } })).status, 400);
  assert.equal((await f.send('/connect/token', { form: { ...form, code_verifier: verifier } })).status, 200);
});

test('끝난 연결 · 30일 쉬었거나 90일이 지난 앱 연결은 재승인으로 보이고, 새 일은 살아 있는 비서에게 간다', async (t) => {
  const f = setup(t), go = clock(t, f), id = await app(f);
  const agent = async (role) => (await own(f, 'connections')).agents.find((a) => a.role === role);
  const doc = async () => (await own(f, 'jobs', { request_id: randomBytes(8).toString('hex'), title: '자료 만들기', source: '시험 원문',
    roles: ['muse', 'duet'], deliverables: [{ kind: 'doc' }] })).deliverables.find((d) => d.kind === 'doc').role;
  const probe = (role) => own(f, 'automation', { action: 'route_probe', role, route: 'access' });
  const duet = await link(f, id, 'duet');
  go(2 * 3600);
  assert.deepEqual([!!(await agent('duet')).app.access_expired, !!(await agent('duet')).app.refresh_available], [true, true]);
  assert.equal((await probe('duet')).ready, true, '한 시간이 지난 것은 앱이 갱신한다');
  assert.equal(await doc(), 'duet');
  go(31 * DAY);
  assert.equal((await renew(f, id, duet.refresh_token)).status, 400);
  assert.deepEqual([!!(await agent('duet')).app.access_expired, !!(await agent('duet')).app.refresh_available], [true, false]);
  assert.equal((await probe('duet')).ready, false);
  await link(f, id, 'muse');
  assert.equal(await doc(), 'muse');
  // 갱신을 계속해도 승인한 지 90일이 지나면 끝난다.
  let muse = await link(f, id, 'muse');
  for (let i = 0; i < 4; i++) {
    go(20 * DAY);
    muse = (await renew(f, id, muse.refresh_token)).body;
  }
  assert.equal(!!(await agent('muse')).app.refresh_available, true);
  go(11 * DAY);
  assert.equal((await renew(f, id, muse.refresh_token)).status, 400);
  assert.equal(!!(await agent('muse')).app.refresh_available, false);
});

test('연결 시험 · 피클·듀엣·뮤즈도 앱 연결(/mcp)이나 연결 키로 부른 것을 접속으로 본다', async (t) => {
  const f = setup(t), go = clock(t, f), id = await app(f);
  const probe = (role) => own(f, 'automation', { action: 'route_probe', role, route: 'access' });
  const status = { name: 'ieum_status', arguments: {} };
  for (const role of ['pickle', 'duet', 'muse', 'gemini']) {
    assert.deepEqual([(await probe(role)).ready, (await probe(role)).at], [false, null], role);
    const { access_token } = await link(f, id, role);
    assert.deepEqual([(await probe(role)).ready, (await probe(role)).at], [true, null], role + ' 승인만 한 때');
    go(5);
    await f.rpc('/mcp', access_token, 'tools/call', status);
    const now = Math.floor(Date.now() / 1000);
    assert.deepEqual(await probe(role), { now, ready: true, at: now, renew: false }, role);
    go(3601);
    assert.deepEqual([(await probe(role)).ready, (await probe(role)).renew], [true, true], role + ' 갱신 전');
    await own(f, 'connectoff', { role });
    assert.equal((await probe(role)).ready, false, role + ' 끊은 뒤');
    const { key } = await own(f, 'key', { role });
    go(5);
    await f.rpc('/bridge', key, 'tools/call', status);
    assert.deepEqual([(await probe(role)).ready, (await probe(role)).at], [true, Math.floor(Date.now() / 1000)], role + ' 연결 키');
    go(61 * DAY);
    assert.equal((await probe(role)).ready, false, role + ' 60일 쉰 키');
  }
});

test('듀엣 자동 실행 · 앱 연결(/mcp)로 붙인 듀엣도 루틴을 등록하고, 연결이 끝나면 등록을 세지 않는다', async (t) => {
  const f = setup(t), go = clock(t, f), id = await app(f);
  f.env.IEUM_EVENTS_KEY = 'ab'.repeat(32);
  const wake = (status = 200) => own(f, 'autonomy', { action: 'claude', op: 'connect', confirm: true,
    url: 'https://api.anthropic.com/v1/claude_code/routines/trig_abcdefgh12345678/fire',
    token: ['sk', 'ant', 'oat01', 'fixture0fixture0fixture0'].join('-') }, status);
  const valid = async () => (await own(f, 'connectioncheck')).duet.trigger.valid;
  assert.match((await wake(409)).error, /듀엣/);
  await link(f, id, 'gemini');
  await wake(409); // 다른 비서의 앱 연결로는 등록하지 못한다.
  let pair = await link(f, id, 'duet');
  assert.equal((await wake()).connected, true);
  go(3601);
  pair = (await renew(f, id, pair.refresh_token)).body;
  assert.equal(await valid(), true, '토큰을 갱신해도 등록은 그대로');
  await own(f, 'connectoff', { role: 'duet' });
  assert.equal(await valid(), false);
  await wake(409);
  // 30일 동안 쉬어 끝난 연결도 세지 않는다.
  await link(f, id, 'duet');
  await wake();
  go(31 * DAY);
  assert.equal(await valid(), false);
  await wake(409);
});

test('401 · 연결 키로 온 /bridge·/mcp에는 앱 승인 안내 대신 왜 안 되는지와 할 일을 말한다', async (t) => {
  const f = setup(t);
  const { key: old } = await own(f, 'key', { role: 'pickle' });
  const { key } = await own(f, 'key', { role: 'pickle' });
  const realm = 'Bearer realm="ieum"';
  for (const path of ['/bridge', '/mcp'])
    for (const headers of [bearer(old), { 'X-Ieum-Key': old }]) {
      const { www, body } = await ask401(f, path, headers);
      assert.equal(www, realm + (headers.Authorization ? ', error="invalid_token"' : ''));
      assert.equal(body.code, 'key_replaced');
      assert.match(body.error, /협업실에서 새 키를 만들 때/);
      assert.match(body.next, /앱에 저장된 피클 키/);
      // /mcp에 넣은 사람은 키만 바꾸면 또 막힌다. 주소도 함께 고치라고 한다.
      assert.equal(/\/mcp에서 \/bridge로/.test(body.next), path === '/mcp');
      assert.equal(JSON.stringify(body).includes(old), false);
    }
  assert.equal((await f.rpc('/bridge', key, 'tools/list')).status, 200);
  // 살아 있는 키를 주소만 잘못 넣은 때
  const wrong = (await ask401(f, '/mcp', bearer(key))).body;
  assert.equal(wrong.code, 'key_address');
  assert.match(wrong.next, /키는 그대로.*\/mcp에서 \/bridge로/);
  const read = (await ask401(f, '/mcp', bearer('irp_' + '0'.repeat(40)))).body;
  assert.equal(read.code, 'key_kind');
  assert.match(read.error, /연결 키\(ieum_…\)가 필요/);
  assert.match(read.next, /\/mcp에서 \/bridge로/);
  assert.equal((await ask401(f, '/bridge', bearer('irp_' + '0'.repeat(40)))).body.code, 'key_kind');
  assert.equal((await ask401(f, '/bridge', { ...bearer(key), 'X-Ieum-Key': key })).body.code, 'key_twice');
  // 키 없이 온 요청에는 지금처럼 앱 승인 안내를 준다.
  assert.match((await ask401(f, '/bridge', {})).www, /oauth-protected-resource\/bridge", scope="ieum\.duet"$/);
  assert.match((await ask401(f, '/mcp', {})).www, /oauth-protected-resource\/mcp", scope="ieum\.role"$/);
});

// ---- 승인 화면: 단추 하나, 접지 않는 말 ----
test('승인 화면 · 방금 본인 확인을 했으면 단추가 ‘승인’이고, 아니면 ‘본인 확인하고 승인’이다', async (t) => {
  const f = setup(t);
  const reg = (await f.register({ client_name: 'Gemini', redirect_uris: ['https://gemini.google.com/cb'], token_endpoint_auth_method: 'none' })).body;
  const at = async (stepup, created = 1) => {
    f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?,created=?').run(stepup, created);
    const { html } = await ask(f, reg.client_id, 'https://gemini.google.com/cb');
    return [approveName(html), Number(html.match(/data-left="(-?\d+)"/)[1])];
  };
  const [name, left] = await at(now() - 100);
  assert.equal(name, '승인');
  assert.ok(left > 190 && left <= 200, String(left));
  assert.deepEqual(await at(now() - 301), ['본인 확인하고 승인', 0]);
  assert.deepEqual(await at(null), ['본인 확인하고 승인', 0]);
  // 방금 로그인한 것도 본인 확인이다
  assert.equal((await at(null, now() - 5))[0], '승인');
  // 단추는 거절과 승인 둘뿐이고 나란히 있다. 따로 누르던 본인 확인 단추는 없다
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL,created=1').run();
  const { html } = await ask(f, reg.client_id, 'https://gemini.google.com/cb');
  assert.match(html, /<div class="actions"><button name="decision" value="deny" class="light" formnovalidate>거절<\/button><button name="decision" value="approve" class="primary">본인 확인하고 승인<\/button><\/div>/);
  assert.doesNotMatch(html, /id="stepup"|지문\/PIN으로 확인/);
});

test('승인 화면 · 돌아갈 곳과 조심할 말은 접히지 않는다', async (t) => {
  const f = setup(t);
  const back = 'https://gemini.google.com/cb';
  const reg = (await f.register({ client_name: 'Gemini', redirect_uris: [back], token_endpoint_auth_method: 'none' })).body;
  const seen = unfolded((await ask(f, reg.client_id, back)).html);
  assert.match(seen, /<h1><span id="consent-title">Gemini를 제미나이로 연결할까요\?<\/span><\/h1>/);
  assert.match(seen, /<b>Gemini<\/b>/);
  assert.match(seen, /돌아갈 곳 &nbsp; <b>gemini\.google\.com<\/b>/);
  assert.match(seen, /내가 방금 시작한 연결만 승인하세요\.<\/b> 메시지로 받은 링크라면 거절하세요/);
  assert.match(seen, /거절<\/button>/);
  // 고른 비서 하나만 보이고 나머지는 접힌다
  assert.deepEqual([...seen.matchAll(/name="role" value="(\w+)"/g)].map((m) => m[1]), ['gemini']);
  assert.doesNotMatch(seen, /지금 제미나이 연결은 끊깁니다/);
  // 이미 연결된 앱이 있으면 끊긴다는 말이 접히지 않은 자리에 앱 이름과 함께 나온다
  assert.equal((await f.connect({ client_id: reg.client_id, redirect_uri: back, role: 'gemini' })).status, 200);
  const again = unfolded((await ask(f, reg.client_id, back)).html);
  assert.match(again, /id="consent-cut"[^>]*>지금 제미나이 연결은 끊깁니다 · Gemini</);
  // 쓰지 않아 이미 끝난 연결은 끊긴다고 하지 않는다
  f.sql.prepare('UPDATE ieum_connect_grant SET issued=issued-?,refreshed=NULL,access_until=1,refresh_floor=NULL').run(91 * 86400);
  assert.doesNotMatch(unfolded((await ask(f, reg.client_id, back)).html), /지금 제미나이 연결은 끊깁니다|연결됨/);
  f.sql.prepare('UPDATE ieum_connect_grant SET issued=?,access_until=? WHERE issued IS NOT NULL').run(now(), now() + 3600);
  // Claude는 듀엣도 피클도 될 수 있어 미리 고르지 않고 여섯을 다 보인다
  const open = unfolded((await ask(f, claude.id, claude.back)).html);
  assert.match(open, /Claude를 어느 비서로 연결할까요\?/);
  assert.equal([...open.matchAll(/name="role" value=/g)].length, 6);
  assert.match(open, /돌아갈 곳 &nbsp; <b>claude\.ai<\/b>/);
  assert.match(open, /연결된 비서를 고르면 지금 연결은 끊깁니다/);
  // 뮤즈는 따로 승인받지 않고 올린다는 말을 접지 않는다
  assert.match(open, /승인 없이 결과를 올립니다/);
});

test('승인 화면 · 피클의 진짜 주소는 처음 보는 곳이라고 겁주지 않되, 이름 적기와 확인란은 그대로 받는다', async (t) => {
  const f = setup(t), back = 'https://pickle.com/cb';
  const reg = (await f.register({ client_name: 'Pickle', redirect_uris: [back], token_endpoint_auth_method: 'none' })).body;
  const a = await ask(f, reg.client_id, back), seen = unfolded(a.html);
  assert.match(seen, /<b>pickle\.com<\/b> · 확인한 주소/);
  assert.doesNotMatch(a.html, /처음 보는 곳/);
  assert.match(seen, /name="confirm_host" required/);
  assert.match(seen, /피클은 모든 업무를 봅니다/);
  assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'pickle' })).status, 400);
  assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'pickle', confirm_host: 'pickle.com' })).status, 400);
  assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'pickle', confirm_host: 'pickle.com', pickle_ok: '1' })).status, 303);
});

test('승인 화면 · 이름만 비슷한 주소는 통과하지 못한다', async (t) => {
  const f = setup(t);
  for (const [name, back] of [['Grok', 'https://grok.com.evil.example/cb'], ['Gemini', 'https://evil-gemini.google.com.example/cb'], ['Meta AI', 'https://agent.meta.ai.evil.example/cb']]) {
    const reg = (await f.register({ client_name: name, redirect_uris: [back], token_endpoint_auth_method: 'none' })).body;
    const a = await ask(f, reg.client_id, back);
    const host = new URL(back).host, seen = unfolded(a.html);
    assert.match(seen, /이 앱을 어느 비서로 연결할까요\?/, '확인되지 않은 이름은 제목에 쓰지 않는다');
    assert.match(seen, /앱이 밝힌 이름이며 확인되지 않았습니다/);
    assert.doesNotMatch(a.html, /name="role"[^>]* checked/);
    // 이름 칸과 피클 확인란은 승인할 때 함께 보내지도록 양식 안에 있고, 접히지 않는다
    const form = seen.slice(seen.indexOf('<form '), seen.indexOf('</form>'));
    assert.ok(form.includes('name="confirm_host"') && form.includes('name="pickle_ok"') && form.includes('처음 보는 곳으로 돌아가는 연결입니다'), name);
    assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'grok' })).status, 400);
    assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'grok', confirm_host: 'grok.com' })).status, 400);
    assert.equal((await consent(f, { request: a.request, decision: 'approve', role: 'grok', confirm_host: host })).status, 303);
  }
  // 뮤즈가 실제로 돌아가는 주소는 확인하지 못했으므로 진짜처럼 보여도 미리 고르지 않는다
  const back = 'https://agent.meta.ai/api/hatch/oauth/callback';
  const reg = (await f.register({ client_name: 'Meta AI', redirect_uris: [back], token_endpoint_auth_method: 'none' })).body;
  const muse = await ask(f, reg.client_id, back);
  assert.doesNotMatch(muse.html, /name="role"[^>]* checked/);
  assert.match(unfolded(muse.html), /name="confirm_host"/);
});

test('본인 확인 · 승인·새 키·끊기는 여전히 본인 확인을 거친다', async (t) => {
  const f = setup(t);
  const reg = (await f.register({ client_name: 'Gemini', redirect_uris: ['https://gemini.google.com/cb'], token_endpoint_auth_method: 'none' })).body;
  const a = await ask(f, reg.client_id, 'https://gemini.google.com/cb');
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL,created=1').run();
  const refused = await consent(f, { request: a.request, decision: 'approve', role: 'gemini' });
  assert.equal(refused.status, 403);
  assert.match(await refused.text(), /‘본인 확인하고 승인’/);
  for (const [path, data] of [['key', { role: 'gemini' }], ['rest', { action: 'issue', role: 'muse', revision: null }], ['approve', { role: 'pickle', ticket: 'x', mark: '123456' }], ['pairconnect', { code: 'ABCD-2345' }],
    ['lockdown', {}], ['sessionrevoke', { id: 'x' }], ['logoutall', {}], ['passkeydelete', { id: 'x' }], ['devicecommand', { device: 'x', type: 'disconnect' }]]) {
    const r = await f.send('/api/' + path, { data, headers: { Origin: site }, owner: true });
    assert.deepEqual([r.status, (await r.json()).error], [403, 'stepup_required'], path);
  }
});

// ---- 제미나이: Gemini 맞춤 앱 ----
// Gemini는 구글의 중계 주소로 돌아온다. 예: https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-123-example_com
const relay = (host, path, id = 'user_bound_custom-mcp-123-example_com') => `https://${host}.googleusercontent.com/${path}/${id}`;
const geminiBack = relay('oauth-redirect', 'r');
const geminiSix = ['oauth-redirect-sandbox', 'oauth-redirect-test', 'oauth-redirect'].flatMap((h) => [relay(h, 'r'), relay(h, 'a')]);

test('제미나이 맞춤 앱 · 돌아갈 주소 여섯 개와 모르는 방식이 섞인 등록도 받고, 이음이 쓰는 방식만 돌려준다', async (t) => {
  const { register } = setup(t);
  const reg = await register({
    client_name: 'Gemini', redirect_uris: geminiSix, token_endpoint_auth_method: 'client_secret_post',
    grant_types: ['authorization_code', 'refresh_token', 'implicit'], response_types: ['code', 'token'],
  });
  assert.equal(reg.status, 201, JSON.stringify(reg.body));
  assert.deepEqual(reg.body.redirect_uris, geminiSix);
  assert.deepEqual(reg.body.grant_types, ['authorization_code', 'refresh_token']);
  assert.deepEqual(reg.body.response_types, ['code']);
  // 끝없이 받지는 않는다. 쓸 수 있는 방식이 하나도 없으면 거절한다
  assert.equal((await register({ redirect_uris: Array.from({ length: 11 }, (_, i) => geminiBack + i) })).status, 400);
  assert.equal((await register({ redirect_uris: [geminiBack], grant_types: ['implicit'] })).status, 400);
  assert.equal((await register({ redirect_uris: [geminiBack], response_types: ['token'] })).status, 400);
});

test('제미나이 맞춤 앱 · 승인 화면이 Gemini로 알아보고, 주소를 적게 하지 않고, 승인하면 제미나이로 연결된다', async (t) => {
  const f = setup(t);
  for (const auth of ['post', 'basic']) {
    // 인증 방식을 적지 않고 등록한 앱이 비밀값을 본문으로 보내도 받는다
    const reg = (await f.register({ client_name: 'Gemini', redirect_uris: geminiSix })).body;
    const { html } = await ask(f, reg.client_id, geminiBack);
    assert.match(html, /Gemini를 제미나이로 연결할까요\?/);
    assert.match(html, /돌아갈 곳 &nbsp; <b>oauth-redirect\.googleusercontent\.com<\/b> · 확인한 주소/);
    assert.doesNotMatch(html, /oauth-warn|confirm_host/);
    assert.deepEqual([...html.matchAll(/value="(\w+)"[^>]* checked/g)].map((m) => m[1]), ['gemini']);
    const out = await f.connect({ client_id: reg.client_id, redirect_uri: geminiBack, secret: reg.client_secret, role: 'gemini', auth });
    assert.equal(out.status, 200, JSON.stringify(out.body));
    const list = await f.rpc('/mcp', out.body.access_token, 'tools/list');
    assert.ok(list.body.result.tools.some((x) => x.name === 'ieum_checkin'));
  }
  // 중계 주소는 다시 다른 구글 주소로 넘긴다. 화면이 그 길을 막지 않는다
  const reg = (await f.register({ client_name: 'Gemini', redirect_uris: [geminiBack], token_endpoint_auth_method: 'none' })).body;
  const page = await f.send('/connect/authorize?' + new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri: geminiBack, code_challenge_method: 'S256', code_challenge: 'z'.repeat(43) }), { owner: true });
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' https:\/\/oauth-redirect\.googleusercontent\.com https:;/);
});

test('제미나이 맞춤 앱 · 구글 중계 주소라도 Gemini 맞춤 앱의 자리가 아니면 처음 보는 곳으로 다룬다', async (t) => {
  const f = setup(t);
  for (const back of [
    relay('oauth-redirect', 'r', 'someone-project'), // 남의 구글 프로젝트로 가는 자리
    relay('oauth-redirect', 'x'),
    relay('oauth-redirect', 'r', 'user_bound_custom-mcp-'),
    relay('oauth-redirect', 'r', 'user_bound_custom-mcp-1%2F..%2Fsomeone'),
    relay('oauth-redirect', 'r') + '?next=1',
    relay('evil', 'r'),
    'https://oauth-redirect.googleusercontent.com.evil.example/r/user_bound_custom-mcp-1',
  ]) {
    const reg = (await f.register({ client_name: 'Gemini', redirect_uris: [back], token_endpoint_auth_method: 'none' })).body;
    const { html } = await ask(f, reg.client_id, back);
    assert.match(html, /confirm_host/, back);
    assert.doesNotMatch(html, /Gemini를 제미나이로/, back);
  }
  // Gemini를 이미 연결해 두었어도, 같은 중계 주소의 다른 자리는 여전히 처음 보는 곳이다
  const mine = (await f.register({ client_name: 'Gemini', redirect_uris: [geminiBack], token_endpoint_auth_method: 'none' })).body;
  assert.equal((await f.connect({ client_id: mine.client_id, redirect_uri: geminiBack, role: 'gemini' })).status, 200);
  const other = relay('oauth-redirect', 'r', 'someone-project');
  const reg = (await f.register({ client_name: 'Gemini', redirect_uris: [other], token_endpoint_auth_method: 'none' })).body;
  assert.match((await ask(f, reg.client_id, other)).html, /confirm_host/);
});

test('제미나이 맞춤 앱 · 처음 살펴보는 HEAD 요청에도 승인이 필요하다고 답한다', async (t) => {
  const { send } = setup(t);
  const r = await send('/mcp', { method: 'HEAD' });
  assert.equal(r.status, 401);
  assert.ok(r.headers.get('www-authenticate').includes(`resource_metadata="${site}/.well-known/oauth-protected-resource/mcp"`));
  assert.equal(await r.text(), '');
  assert.equal((await send('/mcp')).status, 405);
});
