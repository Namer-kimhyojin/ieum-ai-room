// Security baseline: one-hour app access tokens with working refresh (connect apps, Duet, Muse),
// refresh limits (90 days, 30 days unused), 60-day expiry of unused keys and browsers,
// the Dots setup view and the Cloudflare IEUM_AUTH guard.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid';
const chatgpt = 'https://chatgpt.com/connector_platform_oauth_redirect';
const claude = { id: 'https://claude.ai/oauth/mcp-oauth-client-metadata', back: 'https://claude.ai/api/mcp/auth_callback' };
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hex = (n) => randomBytes(n).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
const day = 86400;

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
  // A signed-in owner who confirmed with a passkey just now (step-up).
  const token = hex(40);
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run('pk:owner');
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)')
    .run(sha(token), now(), now() + 90 * day, now(), now());
  const cookie = '__Host-ieum-owner=' + token;
  const send = (p, { method, form, data, headers = {}, owner = false } = {}) => {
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
    return worker.fetch(new Request(site + p, { method: method || (body ? 'POST' : 'GET'), headers: h, body, redirect: 'manual' }), env);
  };
  const api = async (p, data) => {
    const r = await send('/api/' + p, { data, headers: { Origin: site }, owner: true });
    const body = await r.json();
    assert.equal(r.status, 200, JSON.stringify(body));
    return body;
  };
  const rpc = async (p, bearer, method, params = {}) => {
    const r = await send(p, { data: { jsonrpc: '2.0', id: 1, method, params }, headers: { Authorization: 'Bearer ' + bearer } });
    return { status: r.status, body: r.status === 200 ? await r.json() : await r.text() };
  };
  return { sql, env, send, api, rpc };
}
// /connect app (ChatGPT, Codex …): register, approve as a role, exchange the code.
async function connectApp(f, role) {
  const reg = await f.send('/connect/register', {
    data: { client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'client_secret_post' },
  });
  const client = await reg.json();
  const verifier = b64(randomBytes(32));
  const query =
    '/connect/authorize?' +
    new URLSearchParams({
      response_type: 'code', client_id: client.client_id, redirect_uri: chatgpt, state: 's1', resource: site + '/mcp',
      scope: 'ieum.role offline_access', code_challenge_method: 'S256',
      code_challenge: b64(createHash('sha256').update(verifier).digest()),
    });
  const html = await (await f.send(query, { owner: true })).text();
  const request = html.match(/name="request" value="([a-f0-9]{80})"/)[1];
  const done = await f.send('/connect/consent', { form: { request, decision: 'approve', role }, headers: { Origin: site }, owner: true });
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const auth = { client_id: client.client_id, client_secret: client.client_secret };
  const tokens = await (
    await f.send('/connect/token', {
      form: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: chatgpt, resource: site + '/mcp', ...auth },
    })
  ).json();
  const refresh = (refresh_token) => f.send('/connect/token', { form: { grant_type: 'refresh_token', refresh_token, ...auth } });
  return { tokens, refresh };
}

test('앱 연결 · 접근 토큰은 1시간, 만료 후 refresh로 바로 이어지고 예전 10년 토큰도 1시간 뒤 막힌다', async (t) => {
  const f = setup(t);
  const { tokens, refresh } = await connectApp(f, 'dots');
  assert.equal(tokens.expires_in, 3600);
  assert.equal((await f.rpc('/mcp', tokens.access_token, 'tools/list')).status, 200);
  // An hour later the access token stops; the app refreshes and goes on.
  f.sql.prepare('UPDATE ieum_connect_grant SET issued=issued-7200, access_until=access_until-7200').run();
  assert.equal((await f.rpc('/mcp', tokens.access_token, 'tools/list')).status, 401);
  const renewed = await (await refresh(tokens.refresh_token)).json();
  assert.match(renewed.access_token, /^iga_/);
  assert.equal((await f.rpc('/mcp', renewed.access_token, 'tools/list')).status, 200);
  // A token from the old 10-year build: valid for 10 years on paper, cut an hour after issue.
  f.sql.prepare('UPDATE ieum_connect_grant SET access_until=?, refreshed=?').run(now() + 3650 * day, now() - 7200);
  assert.equal((await f.rpc('/mcp', renewed.access_token, 'tools/list')).status, 401);
  const again = await (await refresh(renewed.refresh_token)).json();
  assert.equal((await f.rpc('/mcp', again.access_token, 'tools/list')).status, 200);
  // Connection status shows the effective expiry.
  const apps = (await f.api('connectioncheck', {})).apps;
  assert.equal(apps.find((a) => a.role === 'dots').access_expired, 0);
});

test('앱 연결 · refresh 토큰은 30일 미사용 또는 승인 후 90일이 지나면 다시 승인해야 한다', async (t) => {
  const f = setup(t);
  const { tokens, refresh } = await connectApp(f, 'muse');
  // 31 days without a refresh.
  f.sql.prepare('UPDATE ieum_connect_grant SET issued=?, refreshed=NULL, refresh_floor=NULL').run(now() - 31 * day);
  assert.equal((await refresh(tokens.refresh_token)).status, 400);
  // Refreshed yesterday, but approved 91 days ago.
  f.sql.prepare('UPDATE ieum_connect_grant SET issued=?, refreshed=?').run(now() - 91 * day, now() - day);
  assert.equal((await refresh(tokens.refresh_token)).status, 400);
  // Approvals from before migration 0037 count from the day it ran (refresh_floor).
  f.sql.prepare('UPDATE ieum_connect_grant SET refresh_floor=?').run(now() - 3600);
  const ok = await refresh(tokens.refresh_token);
  assert.equal(ok.status, 200);
});

test('앱 연결 · 0037 이전 장기 접근 토큰은 14일 유예 뒤 막히고 refresh로 이어지며, refresh 없는 연결은 90일에 끝난다', async (t) => {
  const f = setup(t);
  const { tokens, refresh } = await connectApp(f, 'dots');
  const legacy = (issued, floor) =>
    f.sql.prepare('UPDATE ieum_connect_grant SET issued=?, refreshed=NULL, refresh_floor=?, access_until=?').run(issued, floor, now() + 3650 * day);
  // Codex connected months ago with a 10-year token: still works right after the deploy.
  legacy(now() - 100 * day, now() - 3600);
  assert.equal((await f.rpc('/mcp', tokens.access_token, 'tools/list')).status, 200);
  let apps = (await f.api('connectioncheck', {})).apps;
  assert.equal(apps.find((a) => a.role === 'dots').access_expired, 0);
  // 15 days after the deploy the old token stops, and a refresh on that 401 still works.
  legacy(now() - 100 * day, now() - 15 * day);
  assert.equal((await f.rpc('/mcp', tokens.access_token, 'tools/list')).status, 401);
  apps = (await f.api('connectioncheck', {})).apps;
  assert.equal(apps.find((a) => a.role === 'dots').access_expired, 1);
  const renewed = await (await refresh(tokens.refresh_token)).json();
  assert.equal(renewed.expires_in, 3600);
  assert.equal((await f.rpc('/mcp', renewed.access_token, 'tools/list')).status, 200);
  // A connection without refresh: the old long token ends 90 days after approval (or after 0037).
  f.sql.prepare('UPDATE ieum_connect_grant SET refresh_hash=NULL, refreshed=NULL, issued=?, refresh_floor=?, access_until=?')
    .run(now() - 400 * day, now() - 20 * day, now() + 3650 * day);
  assert.equal((await f.rpc('/mcp', renewed.access_token, 'tools/list')).status, 200);
  f.sql.prepare('UPDATE ieum_connect_grant SET refresh_floor=?').run(now() - 91 * day);
  assert.equal((await f.rpc('/mcp', renewed.access_token, 'tools/list')).status, 401);
});

test('듀엣 OAuth · 예전 장기 접근 토큰은 막히고 refresh로 복구되며, 오래된 refresh는 거절한다', async (t) => {
  const f = setup(t);
  const family = hex(40),
    access = 'ia_' + hex(40),
    refreshToken = 'ir_' + family + '.' + hex(40);
  f.sql
    .prepare(
      `INSERT INTO ieum_duet_oauth(request_hash,owner,client_id,resource,scope,challenge,pending_until,access_hash,access_until,family_hash,refresh_hash,issued,refresh_floor)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(hex(20), 'pk:owner', claude.id, site + '/bridge', 'ieum.duet offline_access', 'c', 0, sha(access),
      now() + 3650 * day, sha(family), sha(refreshToken), now() - 7200, now() - 7200);
  assert.equal((await f.rpc('/bridge', access, 'tools/list')).status, 401);
  const refresh = (refresh_token) =>
    f.send('/oauth/token', { form: { grant_type: 'refresh_token', client_id: claude.id, refresh_token } });
  const renewed = await (await refresh(refreshToken)).json();
  assert.equal(renewed.expires_in, 3600);
  assert.equal((await f.rpc('/bridge', renewed.access_token, 'tools/list')).status, 200);
  f.sql.prepare('UPDATE ieum_duet_oauth SET issued=?, refreshed=?, refresh_floor=NULL').run(now() - 40 * day, now() - 31 * day);
  assert.equal((await refresh(renewed.refresh_token)).status, 400);
});

test('뮤즈 업무 OAuth · 예전 장기 접근 토큰은 막히고 refresh로 복구된다', async (t) => {
  const f = setup(t);
  const family = hex(40),
    access = 'imwa_' + hex(40),
    refreshToken = 'imwr_' + family + '.' + hex(40);
  f.sql
    .prepare(
      `INSERT INTO ieum_muse_work(request_hash,owner,client_id,redirect_uri,scope,challenge,pending_until,access_hash,access_until,family_hash,refresh_hash,issued)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
    )
    .run(hex(20), 'pk:owner', 'ieum-muse-work', 'https://agent.meta.ai/api/hatch/oauth/callback', 'ieum.muse.work offline_access',
      'c', 0, sha(access), now() + 3650 * day, sha(family), sha(refreshToken), now() - 7200);
  assert.equal((await f.rpc('/muse-work/bridge', access, 'tools/list')).status, 401);
  const renewed = await (
    await f.send('/muse-work/token', { form: { grant_type: 'refresh_token', client_id: 'ieum-muse-work', refresh_token: refreshToken } })
  ).json();
  assert.match(renewed.access_token, /^imwa_/);
  assert.equal((await f.rpc('/muse-work/bridge', renewed.access_token, 'tools/list')).status, 200);
});

test('MCP 키·REST 조회 키·비서 브라우저는 60일 동안 안 쓰면 만료되고 만료 예정 시각을 보여 준다', async (t) => {
  const f = setup(t);
  const { key } = await f.api('key', { role: 'duet' });
  assert.equal((await f.rpc('/bridge', key, 'tools/list')).status, 200);
  const duet = (await f.api('connections', {})).agents.find((a) => a.role === 'duet');
  assert.ok(duet.mcp_expires > now() + 59 * day && duet.mcp_expires <= now() + 60 * day + 5);
  f.sql.prepare("UPDATE ieum_link SET mcp_issued=?, mcp_seen=?, grace=NULL WHERE role='duet'").run(now() - 61 * day, now() - 61 * day);
  assert.equal((await f.rpc('/bridge', key, 'tools/list')).status, 401);
  // Approving the role's browser (grace = now) does not revive the expired key.
  f.sql.prepare("UPDATE ieum_link SET grace=? WHERE role='duet'").run(now());
  assert.equal((await f.rpc('/bridge', key, 'tools/list')).status, 401);
  assert.ok((await f.api('connections', {})).agents.find((a) => a.role === 'duet').mcp_expires < now());
  // The key's own migration grace (0039 mcp_grace) still counts.
  f.sql.prepare("UPDATE ieum_link SET grace=NULL, mcp_grace=? WHERE role='duet'").run(now());
  assert.equal((await f.rpc('/bridge', key, 'tools/list')).status, 200);

  const { token } = await f.api('rest', { action: 'issue', role: 'dots', revision: null });
  const poll = () => f.send('/api/v1/dots/check', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal((await poll()).status, 200);
  f.sql.prepare("UPDATE ieum_role_key SET issued_at=?, last_test=NULL, last_poll=NULL, grace=NULL WHERE role='dots'").run(now() - 61 * day);
  assert.equal((await poll()).status, 401);

  const { code } = await f.api('invite', { role: 'pickle' });
  const login = await f.send('/role-api/login', { data: { code }, headers: { Origin: site } });
  assert.equal(login.status, 200);
  const browser = login.headers.get('set-cookie').split(';')[0];
  const state = () => f.send('/role-api/state', { headers: { Cookie: browser } });
  assert.equal((await state()).status, 200);
  const pickle = (await f.api('connections', {})).agents.find((a) => a.role === 'pickle');
  assert.ok(pickle.browser_expires > now() + 59 * day);
  f.sql.prepare("UPDATE ieum_link SET seen=?, grace=NULL WHERE role='pickle'").run(now() - 61 * day);
  assert.equal((await state()).status, 401);
});

test('0037 마이그레이션은 기존 키·브라우저·앱 연결을 오늘부터 계산해 바로 끊지 않는다', () => {
  const sql = new DatabaseSync(':memory:');
  const files = fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort();
  for (const f of files.filter((f) => f < '0037')) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const old = now() - 400 * day;
  sql.prepare('INSERT INTO ieum_link(owner,role,session,seen,mcp_hash,mcp_issued) VALUES(?,?,?,?,?,?)').run('o', 'dots', 's', old, 'm', old);
  sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)').run('o', 'dots', 'd', 'r', old);
  sql.prepare(`INSERT INTO ieum_connect_grant(request_hash,owner,role,client_id,redirect_uri,scope,challenge,pending_until,issued)
    VALUES('g','o','dots','c','u','s','x',0,?)`).run(old);
  for (const f of files.filter((f) => f >= '0037')) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const near = (v) => Math.abs(v - now()) < 60;
  assert.ok(near(sql.prepare('SELECT grace FROM ieum_link').get().grace));
  assert.ok(near(sql.prepare('SELECT mcp_grace FROM ieum_link').get().mcp_grace));
  assert.ok(near(sql.prepare('SELECT grace FROM ieum_rest_poll').get().grace));
  assert.ok(near(sql.prepare('SELECT refresh_floor FROM ieum_connect_grant').get().refresh_floor));
  assert.match(sql.prepare('SELECT salt FROM ieum_security_salt').get().salt, /^[a-f0-9]{64}$/);
  sql.close();
});

test('닷츠 앱 연결의 ieum_setup은 닷츠에 필요한 항목만 돌려준다', async (t) => {
  const f = setup(t);
  const { tokens } = await connectApp(f, 'dots');
  const out = await f.rpc('/mcp', tokens.access_token, 'tools/call', { name: 'ieum_setup', arguments: { role: 'dots' } });
  assert.equal(out.body.result.isError, undefined, JSON.stringify(out.body));
  const setupView = JSON.parse(out.body.result.content[0].text);
  for (const k of ['autonomy', 'production', 'project_activity', 'library', 'skills', 'duet_oauth', 'muse_oauth_work'])
    assert.ok(!Object.hasOwn(setupView, k), k);
  assert.equal(setupView.role, 'dots');
  assert.equal(setupView.skill.role, 'dots');
  assert.deepEqual(Object.keys(setupView.recommended_methods), ['dots']);
  assert.ok(setupView.access_status && setupView.execution_status && setupView.guide);
  assert.ok(!Object.hasOwn(setupView.live, 'guidance'));
});

test('Cloudflare 빌드는 IEUM_AUTH가 비어 있으면 Sites 로그인으로 넘어가지 않고 멈춘다', async (t) => {
  const source = fs.readFileSync('dist/server/index.js', 'utf8');
  const marker = 'const cloudflareBuild = false; // cloudflare-build';
  assert.equal(source.split(marker).length, 2);
  const file = path.join(os.tmpdir(), 'ieum-cf-build-' + hex(6) + '.mjs');
  fs.writeFileSync(file, source.replace(marker, 'const cloudflareBuild = true; // cloudflare-build'));
  t.after(() => fs.rmSync(file, { force: true }));
  const cf = (await import(pathToFileURL(file).href)).default;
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
  const spoof = { 'oai-authenticated-user-id': 'attacker' };
  for (const IEUM_AUTH of [undefined, '', ' ']) {
    const r = await cf.fetch(new Request(site + '/api/state', { headers: spoof }), { DB, IEUM_AUTH });
    assert.equal(r.status, 503);
    assert.match((await r.json()).error, /IEUM_AUTH/);
  }
  assert.equal((await cf.fetch(new Request(site + '/api/state', { headers: spoof }), { DB, IEUM_AUTH: 'passkey' })).status, 401);
  // The repository (Sites) build keeps the Sites login when IEUM_AUTH is unset.
  assert.equal((await worker.fetch(new Request(site + '/api/state', { headers: spoof }), { DB })).status, 200);
});

test('Sites 로그인에서는 본인 재확인 없이 키를 발급한다(패스키 로그인 전용 규칙)', async (t) => {
  const f = setup(t);
  f.env.IEUM_AUTH = 'sites';
  const r = await f.send('/api/key', { data: { role: 'muse' }, headers: { Origin: site, 'oai-authenticated-user-id': 'sites-owner' } });
  assert.equal(r.status, 200);
  assert.match((await r.json()).key, /^ieum_/);
});
