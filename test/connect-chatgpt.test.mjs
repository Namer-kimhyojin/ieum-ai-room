// ChatGPT detection on the general MCP connection: classify by verifiable
// addresses, preselect 닷츠 on approval, default an omitted role, keep owner choice.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid';
const chatgpt = 'https://chatgpt.com/connector_platform_oauth_redirect';
const claude = { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', back: 'https://claude.ai/api/mcp/auth_callback' };
const codex = 'https://chatgpt.com/oauth/codex/client.json';
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('hex');

// The pure classifier, straight from the worker source.
const { connectClientKind } = runInNewContext(
  fs.readFileSync(new URL('../worker/connect.js', import.meta.url), 'utf8') + '\n;({connectClientKind})',
  { oauthIssuer: site, roles: [], roleNames: {}, URL },
);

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
  const token = randomBytes(40).toString('hex');
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run('pk:owner');
  // Signed in and confirmed with a passkey just now (approving an app needs a check within 5 minutes).
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)').run(sha(token), 1, 253402300799, Math.floor(Date.now() / 1000), Math.floor(Date.now() / 1000));
  const cookie = '__Host-ieum-owner=' + token;
  const send = (path, { method, form, data, headers = {}, owner = false } = {}) => {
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
    return worker.fetch(new Request(site + path, { method: method || (body ? 'POST' : 'GET'), headers: h, body, redirect: 'manual' }), env);
  };
  const register = async (meta) => (await send('/connect/register', { data: meta })).json();
  // authorize → (page) → consent → token. `role: undefined` omits the field.
  async function connect({ client_id, redirect_uri, role }) {
    const verifier = b64(randomBytes(32));
    const page = await send(
      '/connect/authorize?' +
        new URLSearchParams({
          response_type: 'code', client_id, redirect_uri, state: 's1', resource: site + '/mcp', scope: 'ieum.role offline_access',
          code_challenge_method: 'S256', code_challenge: b64(createHash('sha256').update(verifier).digest()),
        }),
      { owner: true },
    );
    assert.equal(page.status, 200);
    const html = await page.text();
    const request = html.match(/name="request" value="([a-f0-9]{80})"/)[1];
    const form = { request, decision: 'approve', ...(role === undefined ? {} : { role }) };
    const done = await send('/connect/consent', { form, headers: { Origin: site }, owner: true });
    if (done.status !== 303) return { html, consent: done.status };
    const back = new URL(done.headers.get('location'));
    const r = await send('/connect/token', {
      form: { grant_type: 'authorization_code', client_id, code: back.searchParams.get('code'), code_verifier: verifier, redirect_uri, resource: site + '/mcp' },
    });
    return { html, consent: 303, token: (await r.json()).access_token };
  }
  const rpc = async (bearer, method, params = {}) => {
    const r = await send('/mcp', { data: { jsonrpc: '2.0', id: 1, method, params }, headers: { Authorization: 'Bearer ' + bearer } });
    return { status: r.status, body: r.status === 200 ? await r.json() : null };
  };
  return { sql, send, register, connect, rpc };
}
const checked = (html) => [...html.matchAll(/<input type="radio" name="role" value="(\w+)"[^>]*\bchecked\b/g)].map((m) => m[1]);

test('ChatGPT 감지 · 주소로만 판단하고 닮은 주소·http·섞인 주소는 거른다', () => {
  const dcr = (...uris) => connectClientKind({ client_id: 'icc_' + 'a'.repeat(40), redirect_uris: uris });
  assert.equal(dcr(chatgpt), 'chatgpt');
  assert.equal(dcr('https://chat.openai.com/aip/g-1/oauth/callback'), 'chatgpt');
  assert.equal(dcr('https://platform.openai.com/cb', chatgpt), 'chatgpt');
  assert.equal(connectClientKind({ client_id: codex, redirect_uris: ['http://127.0.0.1/callback'] }), 'codex');
  assert.equal(connectClientKind({ client_id: 'https://chatgpt.com/oauth/apps/client.json', redirect_uris: [chatgpt] }), 'chatgpt');
  // An OpenAI-hosted document with loopback callbacks is a PC/native app, not ChatGPT web.
  assert.equal(connectClientKind({ client_id: 'https://auth.openai.com/x/client.json', redirect_uris: ['http://127.0.0.1/cb'] }), 'codex');
  assert.equal(connectClientKind({ client_id: 'https://auth.openai.com/oauth/codex/client.json', redirect_uris: ['http://127.0.0.1/callback'] }), 'codex');
  assert.equal(connectClientKind({ client_id: 'https://auth.openai.com/x/client.json', redirect_uris: ['http://localhost/cb', chatgpt] }), 'codex');
  // OpenAI-hosted document whose callbacks leave OpenAI and loopback is neither.
  assert.equal(connectClientKind({ client_id: 'https://auth.openai.com/x/client.json', redirect_uris: ['https://evil.example/cb'] }), null);
  assert.equal(connectClientKind({ client_id: 'https://auth.openai.com/x/client.json', redirect_uris: [chatgpt, 'https://evil.example/cb'] }), null);
  assert.equal(connectClientKind({ client_id: 'https://auth.openai.com/x/client.json', redirect_uris: [] }), null);
  // Lookalikes, plain http, ports, mixed hosts and names alone are not ChatGPT.
  for (const uris of [
    ['https://chatgpt.com.evil.example/cb'],
    ['https://evilchatgpt.com/cb'],
    ['https://openai.com.evil.example/cb'],
    ['https://evilopenai.com/cb'],
    ['http://chatgpt.com/cb'],
    ['https://chatgpt.com:8443/cb'],
    [chatgpt, 'https://evil.example/cb'],
    ['http://127.0.0.1/callback'],
    [],
  ])
    assert.equal(dcr(...uris), null, JSON.stringify(uris));
  assert.equal(connectClientKind({ client_id: 'icc_x', name: 'ChatGPT', redirect_uris: ['https://evil.example/cb'] }), null);
  assert.equal(connectClientKind({ client_id: 'https://chatgpt.com.evil.example/client.json', redirect_uris: ['https://evil.example/cb'] }), null);
  assert.equal(connectClientKind({ client_id: 'http://chatgpt.com/oauth/codex/client.json', redirect_uris: ['http://127.0.0.1/cb'] }), null);
  assert.equal(connectClientKind({ client_id: claude.id, redirect_uris: [claude.back] }), null);
  assert.equal(connectClientKind(null), null);
});

test('ChatGPT 감지 · ChatGPT 앱은 닷츠가 미리 선택되고 안내가 붙으며, Claude는 그대로다', async (t) => {
  const { register, send } = setup(t);
  const reg = await register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' });
  const ask = (client_id, redirect_uri) =>
    send(
      '/connect/authorize?' +
        new URLSearchParams({ response_type: 'code', client_id, redirect_uri, state: 's', code_challenge_method: 'S256', code_challenge: 'z'.repeat(43) }),
      { owner: true },
    ).then((r) => r.text());
  const gpt = await ask(reg.client_id, chatgpt);
  assert.deepEqual(checked(gpt), ['dots']);
  assert.match(gpt, /ChatGPT를 닷츠로 연결할까요\?/);
  assert.match(gpt, /돌아갈 곳 &nbsp; <b>chatgpt\.com<\/b> · 확인한 주소/);
  assert.match(gpt, /value="muse"/); // other roles stay available
  const cl = await ask(claude.id, claude.back);
  assert.deepEqual(checked(cl), []);
  assert.doesNotMatch(cl, /ChatGPT/);
  // Name alone does not count.
  const fake = await register({ client_name: 'ChatGPT', redirect_uris: ['https://evil.example/cb'], token_endpoint_auth_method: 'none' });
  const page = await ask(fake.client_id, 'https://evil.example/cb');
  assert.deepEqual(checked(page), []);
  assert.doesNotMatch(page, /ChatGPT를|확인한 주소/);
});

test('ChatGPT 감지 · Codex는 닷츠를 미리 고르되 다른 역할 안내를 보이고, 역할 생략은 받지 않는다', async (t) => {
  const { connect } = setup(t);
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) =>
    String(url) === codex
      ? new Response(JSON.stringify({ client_id: codex, client_name: 'Codex', redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' }), {
          headers: { 'Content-Type': 'application/json' },
        })
      : real(url, init);
  t.after(() => (globalThis.fetch = real));
  const out = await connect({ client_id: codex, redirect_uri: 'http://127.0.0.1:4100/callback' });
  assert.deepEqual(checked(out.html), ['dots']);
  assert.match(out.html, /Codex 등 PC 앱을 닷츠로 연결할까요\?/);
  assert.match(out.html, /다른 비서로 바꾸기/);
  assert.equal(out.consent, 400); // Codex must choose explicitly
});

test('ChatGPT 감지 · OpenAI 주소의 앱 정보라도 돌아갈 곳이 127.0.0.1이면 ChatGPT 웹으로 보지 않는다', async (t) => {
  const { connect } = setup(t);
  const doc = 'https://auth.openai.com/oauth/desktop/client.json';
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) =>
    String(url) === doc
      ? new Response(JSON.stringify({ client_id: doc, client_name: 'OpenAI Desktop', redirect_uris: ['http://127.0.0.1/callback'], token_endpoint_auth_method: 'none' }), {
          headers: { 'Content-Type': 'application/json' },
        })
      : real(url, init);
  t.after(() => (globalThis.fetch = real));
  const out = await connect({ client_id: doc, redirect_uri: 'http://127.0.0.1:4100/callback' });
  assert.doesNotMatch(out.html, /ChatGPT를 닷츠로|ChatGPT 주소가 맞습니다/);
  assert.match(out.html, /Codex 등 PC 앱을 닷츠로 연결할까요\?/);
  assert.equal(out.consent, 400); // no silent 닷츠 default for a PC/native app
});

test('ChatGPT 감지 · 역할을 빼고 승인하면 닷츠, 소유자가 뮤즈를 고르면 뮤즈 토큰이다', async (t) => {
  const { register, connect, rpc, sql } = setup(t);
  const reg = await register({ client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'none' });
  // Omitted role → 닷츠, with the Dots account toolset on /mcp.
  const dots = await connect({ client_id: reg.client_id, redirect_uri: chatgpt });
  assert.equal(dots.consent, 303);
  assert.equal(sql.prepare('SELECT role FROM ieum_connect_grant WHERE issued IS NOT NULL').get().role, 'dots');
  assert.equal((await rpc(dots.token, 'initialize', { protocolVersion: '2025-06-18' })).body.result.serverInfo.name, 'ieum-dots');
  const names = (await rpc(dots.token, 'tools/list')).body.result.tools.map((x) => x.name);
  for (const n of ['ieum_checkin_dots', 'ieum_next_dots', 'ieum_submit_dots', 'ieum_read_dots']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('ieum_create'));
  // ChatGPT 대화 파일 바로 올리기와 표시 문구는 Cloudflare의 닷츠 연결에서도 쓴다. 소유자용 현황판·자료 올리기는 주지 않는다.
  const upload = (await rpc(dots.token, 'tools/list')).body.result.tools.find((x) => x.name === 'ieum_upload_dots');
  assert.deepEqual(upload._meta['openai/fileParams'], ['file']);
  assert.match(upload.title, /[가-힣]/);
  assert.ok(!names.includes('ieum_board') && !names.includes('ieum_upload'));
  const call = await rpc(dots.token, 'tools/call', { name: 'ieum_next_dots', arguments: {} });
  assert.equal(call.body.result.isError, undefined, JSON.stringify(call.body));
  // 콘텐츠의 글과 사진을 앱에서도 다룬다. 이 연결의 닷츠로 실행되어, 맡지 않은 업무는 열리지 않는다.
  assert.ok(names.includes('ieum_post'));
  const none = await rpc(dots.token, 'tools/call', { name: 'ieum_post', arguments: { op: 'get', id: 999 } });
  assert.match(JSON.stringify(none.body), /업무를 찾을 수 없습니다/);
  // Explicit owner choice wins over the preset.
  const muse = await connect({ client_id: reg.client_id, redirect_uri: chatgpt, role: 'muse' });
  assert.equal(muse.consent, 303);
  assert.equal((await rpc(muse.token, 'initialize', { protocolVersion: '2025-06-18' })).body.result.serverInfo.name, 'ieum-muse');
  const museTools = (await rpc(muse.token, 'tools/list')).body.result.tools.map((x) => x.name);
  assert.ok(!museTools.some((n) => n.endsWith('_dots')), museTools.join());
  assert.deepEqual(
    sql.prepare('SELECT role FROM ieum_connect_grant WHERE issued IS NOT NULL ORDER BY role').all().map((r) => r.role),
    ['dots', 'muse'],
  );
  // An explicit but invalid role is never replaced.
  assert.equal((await connect({ client_id: reg.client_id, redirect_uri: chatgpt, role: '' })).consent, 400);
  assert.equal((await connect({ client_id: reg.client_id, redirect_uri: chatgpt, role: 'owner' })).consent, 400);
});

test('ChatGPT 감지 · ChatGPT가 아닌 앱은 역할을 빼면 여전히 거절한다', async (t) => {
  const { register, connect } = setup(t);
  assert.equal((await connect({ client_id: claude.id, redirect_uri: claude.back })).consent, 400);
  const other = await register({ client_name: 'ChatGPT', redirect_uris: ['https://evil.example/cb'], token_endpoint_auth_method: 'none' });
  assert.equal((await connect({ client_id: other.client_id, redirect_uri: 'https://evil.example/cb' })).consent, 400);
});

test('앱 감지 · Grok·Gemini·Pickle 웹 주소로 돌아가면 그 역할이 미리 선택되고, 이름·비슷한 주소는 감지하지 않는다', async (t) => {
  const kind = (...uris) => connectClientKind({ client_id: 'icc_x', redirect_uris: uris });
  assert.equal(kind('https://grok.com/connectors/oauth/callback'), 'grok');
  assert.equal(kind('https://accounts.x.ai/cb'), 'grok');
  assert.equal(kind('https://gemini.google.com/mcp/cb'), 'gemini');
  assert.equal(kind('https://app.pickle.com/oauth'), 'pickle');
  for (const uris of [['https://grok.com.evil.example/cb'], ['https://evilgrok.com/cb'], ['http://grok.com/cb'], ['https://grok.com:8443/cb'], ['https://grok.com/cb', 'https://evil.example/cb'], ['https://google.com/cb']])
    assert.equal(kind(...uris), null, JSON.stringify(uris));
  assert.equal(connectClientKind({ client_id: 'icc_x', name: 'Grok', redirect_uris: ['https://evil.example/cb'] }), null);

  const { register, send } = setup(t);
  const ask = async (name, redirect_uri) => {
    const reg = await register({ client_name: name, redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' });
    return send(
      '/connect/authorize?' +
        new URLSearchParams({ response_type: 'code', client_id: reg.client_id, redirect_uri, state: 's', code_challenge_method: 'S256', code_challenge: 'z'.repeat(43) }),
      { owner: true },
    ).then((r) => r.text());
  };
  const grok = await ask('Grok', 'https://grok.com/connectors/oauth/callback');
  assert.deepEqual(checked(grok), ['grok']);
  assert.match(grok, /Grok을 그록으로 연결할까요\?/);
  assert.match(grok, /돌아갈 곳 &nbsp; <b>grok\.com<\/b> · 확인한 주소/);
  assert.match(grok, /이 앱에 추천/);
  assert.match(grok, /안전한 앱 연결/);
  assert.match(grok, /승인하면 이음으로 돌아가 다음 단계를 하세요/);
  assert.match(grok, /class="oauth-role-icon grok"/);
  assert.doesNotMatch(grok, /oauth-warn/); // Grok 웹 주소는 ChatGPT·Claude처럼 알려진 곳
  assert.match(grok, /value="pickle"/); // 다른 역할도 고를 수 있다
  assert.deepEqual(checked(await ask('Gemini', 'https://gemini.google.com/mcp/cb')), ['gemini']);
  // 이름만 Grok인 낯선 앱: 미리 고르지 않고, 돌아갈 곳 이름 입력을 요구한다.
  const fake = await ask('Grok', 'https://evil.example/cb');
  assert.deepEqual(checked(fake), []);
  assert.doesNotMatch(fake, /Grok을|확인한 주소/);
  assert.match(fake, /처음 보는 곳으로 돌아가는 연결입니다/);
});

test('그록 연결 전 과정 · Grok 주소로 등록 → 역할 없이 승인해도 고른 역할만 · 그록으로 승인 → 토큰 → 이음 도구 호출', async (t) => {
  const { register, connect, rpc, sql } = setup(t);
  const back = 'https://grok.com/connectors/oauth/callback';
  const reg = await register({ client_name: 'Grok', redirect_uris: [back], token_endpoint_auth_method: 'none' });
  // 역할 필드가 없으면 ChatGPT와 달리 자동 승인되지 않는다(화면에서 고른 역할만 인정).
  assert.notEqual((await connect({ client_id: reg.client_id, redirect_uri: back, role: undefined })).consent, 303);
  const { html, consent, token } = await connect({ client_id: reg.client_id, redirect_uri: back, role: 'grok' });
  assert.deepEqual(checked(html), ['grok']);
  assert.equal(consent, 303);
  assert.ok(token);
  const list = await rpc(token, 'tools/list');
  assert.equal(list.status, 200);
  const names = list.body.result.tools.map((x) => x.name);
  for (const n of ['ieum_status', 'ieum_next', 'ieum_submit']) assert.ok(names.includes(n), n);
  assert.ok(!names.some((n) => n.endsWith('_dots')));
  const status = await rpc(token, 'tools/call', { name: 'ieum_status', arguments: {} });
  assert.equal(status.status, 200);
  assert.ok(!status.body.result.isError, JSON.stringify(status.body.result).slice(0, 300));
  assert.match(JSON.stringify(status.body.result), /grok|그록/);
  assert.equal(sql.prepare("SELECT role FROM ieum_connect_grant WHERE issued IS NOT NULL").get().role, 'grok');
  // 비서별 사용량: 5분 안의 연속 확인(ieum_status → ieum_next)은 한 번으로 센다.
  await rpc(token, 'tools/call', { name: 'ieum_next', arguments: {} });
  assert.deepEqual(sql.prepare("SELECT role,checks,ready,done FROM ieum_role_usage").all().map((r) => ({ ...r })), [{ role: 'grok', checks: 1, ready: 0, done: 0 }]);
});
