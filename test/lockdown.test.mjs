// '모두 끊기'(lockdown): 한 번에 이 소유자의 모든 에이전트 연결을 끊고, 업무·파일·지침은 남긴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid';
const chatgpt = 'https://chatgpt.com/connector_platform_oauth_redirect';
const claude = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const b64 = (b) => Buffer.from(b).toString('base64url');
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hex = (n) => randomBytes(n).toString('hex');
const now = () => Math.floor(Date.now() / 1000);
const owner = 'pk:owner';

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort())
    sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      const bind = (...a) => ({
        first: () => st.get(...a) ?? null,
        all: () => ({ results: st.all(...a) }),
        run: () => st.run(...a),
      });
      return { bind };
    },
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
  const env = { DB, IEUM_AUTH: 'passkey' };
  const token = hex(40);
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run(owner);
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)')
    .run(sha(token), now(), now() + 86400, now(), now());
  const cookie = '__Host-ieum-owner=' + token;
  const send = (p, { method, form, data, headers = {}, signedIn = false } = {}) => {
    const h = { ...headers };
    if (signedIn) h.Cookie = cookie;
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
  const call = (p, data) => send('/api/' + p, { data, headers: { Origin: site }, signedIn: true });
  const api = async (p, data) => {
    const r = await call(p, data);
    const body = await r.json();
    assert.equal(r.status, 200, p + ' ' + JSON.stringify(body));
    return body;
  };
  const rpc = async (p, bearer) =>
    (await send(p, { data: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, headers: { Authorization: 'Bearer ' + bearer } })).status;
  const count = (table, where = '1') => sql.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${where}`).get().n;
  return { sql, env, send, call, api, rpc, count, session: sha(token) };
}

async function connectApp(f, role) {
  const client = await (
    await f.send('/connect/register', {
      data: { client_name: 'ChatGPT', redirect_uris: [chatgpt], token_endpoint_auth_method: 'client_secret_post' },
    })
  ).json();
  const verifier = b64(randomBytes(32));
  const query = '/connect/authorize?' + new URLSearchParams({
    response_type: 'code', client_id: client.client_id, redirect_uri: chatgpt, state: 's1', resource: site + '/mcp',
    scope: 'ieum.role offline_access', code_challenge_method: 'S256',
    code_challenge: b64(createHash('sha256').update(verifier).digest()),
  });
  const html = await (await f.send(query, { signedIn: true })).text();
  const request = html.match(/name="request" value="([a-f0-9]{80})"/)[1];
  const done = await f.send('/connect/consent', { form: { request, decision: 'approve', role }, headers: { Origin: site }, signedIn: true });
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const auth = { client_id: client.client_id, client_secret: client.client_secret };
  const tokens = await (
    await f.send('/connect/token', {
      form: { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: chatgpt, resource: site + '/mcp', ...auth },
    })
  ).json();
  const refresh = () => f.send('/connect/token', { form: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, ...auth } });
  return { tokens, refresh };
}
// OAuth rows written the way the token endpoints store them (hashes only).
function oauthRow(f, table, access, refresh, extra) {
  const family = refresh.split('_')[1].split('.')[0];
  const row = {
    request_hash: hex(20), owner, challenge: 'c', pending_until: 0,
    access_hash: sha(access), access_until: now() + 3600, family_hash: sha(family), refresh_hash: sha(refresh), issued: now(),
    ...extra,
  };
  const cols = Object.keys(row);
  f.sql.prepare(`INSERT INTO ${table}(${cols.join(',')}) VALUES(${cols.map(() => '?').join(',')})`).run(...Object.values(row));
}
const pair = async (f, body) => (await f.send('/api/v1/pair/start', { data: body })).json();
const pairPoll = (f, device) => f.send('/api/v1/pair/poll', { data: { device } });

test('모두 끊기 · 모든 연결 자격이 401/404가 되고 업무·파일·지침은 남는다', async (t) => {
  const f = setup(t);
  // MCP 키(듀엣), REST 조회 키(닷츠)
  const { key } = await f.api('key', { role: 'duet' });
  assert.equal(await f.rpc('/bridge', key), 200);
  const { token: rest } = await f.api('rest', { action: 'issue', role: 'dots', revision: null });
  const poll = () => f.send('/api/v1/dots/check', { headers: { Authorization: 'Bearer ' + rest } });
  assert.equal((await poll()).status, 200);
  // 앱 연결 OAuth(닷츠 Codex 등): 접근·refresh 토큰
  const app = await connectApp(f, 'dots');
  assert.equal(await f.rpc('/mcp', app.tokens.access_token), 200);
  // 듀엣 Claude OAuth, 뮤즈 업무·상태 OAuth
  const duet = { access: 'ia_' + hex(40), refresh: 'ir_' + hex(40) + '.' + hex(40) };
  oauthRow(f, 'ieum_duet_oauth', duet.access, duet.refresh, { client_id: claude, resource: site + '/bridge', scope: 'ieum.duet offline_access' });
  assert.equal(await f.rpc('/bridge', duet.access), 200);
  const work = { access: 'imwa_' + hex(40), refresh: 'imwr_' + hex(40) + '.' + hex(40) };
  oauthRow(f, 'ieum_muse_work', work.access, work.refresh,
    { client_id: 'ieum-muse-work', redirect_uri: 'https://agent.meta.ai/api/hatch/oauth/callback', scope: 'ieum.muse.work offline_access' });
  assert.equal(await f.rpc('/muse-work/bridge', work.access), 200);
  const trial = { access: 'ima_' + hex(40), refresh: 'imr_' + hex(40) + '.' + hex(40) };
  oauthRow(f, 'ieum_muse_trial', trial.access, trial.refresh,
    { client_id: 'ieum-muse-status', redirect_uri: 'https://agent.meta.ai/api/hatch/oauth/callback', scope: 'ieum.muse.status offline_access' });
  assert.equal(await f.rpc('/muse/bridge', trial.access), 200);
  // 피클 비서 브라우저
  const { code } = await f.api('invite', { role: 'pickle' });
  const login = await f.send('/role-api/login', { data: { code }, headers: { Origin: site } });
  const browser = login.headers.get('set-cookie').split(';')[0];
  const roleState = () => f.send('/role-api/state', { headers: { Cookie: browser } });
  assert.equal((await roleState()).status, 200);
  // PC 연결: 승인됐지만 아직 안 가져간 키, 승인 전 대기 코드
  const approved = await pair(f, { roles: ['muse'], mcp: true, host: 'PC-A' });
  await f.api('pairconnect', { code: approved.code, mcp: true });
  const waiting = await pair(f, { roles: ['dots'] });
  // 듀엣 루틴 트리거(암호문), 닷츠 이벤트 구독, 닷츠 클라우드 실행
  f.sql.prepare('INSERT INTO ieum_claude_wake(owner,binding,box,created) VALUES(?,?,?,?)').run(owner, 'mcp:x', 'secret-box', now());
  f.sql.prepare('INSERT INTO ieum_dots_subscription(id,owner,binding,box,verified,expires,created,updated) VALUES(?,?,?,?,?,?,?,?)')
    .run('sub1', owner, 'b', 'secret-box', now(), null, now(), now());
  f.sql.prepare("INSERT INTO ieum_dots_delivery(subscription,event_id,attempts,status,updated) VALUES('sub1','e1',0,'retry',?)").run(now());
  f.sql.prepare('INSERT INTO ieum_dots_cloud(owner,enabled,model) VALUES(?,1,?)').run(owner, '@cf/openai/gpt-oss-20b');
  // 다른 소유자의 연결과 이 소유자의 업무·파일·지침
  f.sql.prepare("INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES('other','dots','d','r',?)").run(now());
  f.sql.prepare("INSERT INTO ieum_job(owner,title,source,request_id,created_at,roles) VALUES(?,'제목','원문','r1',?,'[\"duet\"]')").run(owner, now());
  f.sql.prepare(`INSERT INTO ieum_file(owner,job_id,author,name,mime,size,kind,version,roles,created_at,upload_id)
    VALUES(?,1,'owner','a.txt','text/plain',1,'source',1,'[]',?,'u1')`).run(owner, now());
  f.sql.prepare("INSERT INTO ieum_policy(owner,settings,revision,changed) VALUES(?,'{}','p1',?)").run(owner, now());
  // 다른 기기 로그인 세션
  f.sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen) VALUES(?,?,?,?)').run(sha('other-device'), now(), now() + 86400, now());

  const out = await f.api('lockdown', {});
  assert.deepEqual(out.counts, { pickle: 1, duet: 3, muse: 2, dots: 4, gemini: 0, grok: 0 });
  assert.equal(out.roles.duet.mcp, 1);
  assert.equal(out.roles.duet.oauth, 1);
  assert.equal(out.roles.duet.trigger, 1);
  assert.deepEqual([out.roles.muse.muse_work, out.roles.muse.muse_trial], [1, 1]);
  assert.equal(out.roles.pickle.browser, 1);
  assert.deepEqual([out.roles.dots.rest, out.roles.dots.app, out.roles.dots.events, out.roles.dots.cloud], [1, 1, 1, 1]);
  assert.deepEqual(out.pc, { approved: 1, waiting: 1 });
  assert.equal(out.total, 12);
  assert.equal(out.sessions, null);
  assert.match(out.pc_notice, /‘다시 연결’/);

  // 자격 하나씩 확인
  assert.equal(await f.rpc('/bridge', key), 401, 'MCP 키');
  assert.equal((await poll()).status, 401, 'REST 조회 키');
  assert.equal(await f.rpc('/mcp', app.tokens.access_token), 401, '앱 접근 토큰');
  assert.equal((await app.refresh()).status, 400, '앱 refresh 토큰');
  assert.equal(await f.rpc('/bridge', duet.access), 401, '듀엣 OAuth');
  assert.equal((await f.send('/oauth/token', { form: { grant_type: 'refresh_token', client_id: claude, refresh_token: duet.refresh } })).status, 400);
  assert.equal(await f.rpc('/muse-work/bridge', work.access), 401, '뮤즈 업무 OAuth');
  assert.equal(await f.rpc('/muse/bridge', trial.access), 401, '뮤즈 상태 OAuth');
  assert.equal((await roleState()).status, 401, '비서 브라우저 쿠키');
  assert.equal((await pairPoll(f, approved.device)).status, 404, 'PC 페어링(승인 후 미수령)');
  assert.equal((await pairPoll(f, waiting.device)).status, 404, 'PC 페어링(대기)');
  assert.equal((await f.call('pairpeek', { code: waiting.code })).status, 404);
  for (const table of ['ieum_link', 'ieum_connect_grant', 'ieum_duet_oauth', 'ieum_muse_work', 'ieum_muse_trial',
    'ieum_claude_wake', 'ieum_dots_subscription', 'ieum_dots_delivery', 'ieum_connect_pair'])
    assert.equal(f.count(table), 0, table);
  assert.equal(f.count('ieum_rest_poll', "owner='pk:owner'"), 0);
  assert.equal(f.count('ieum_rest_poll', "owner='other'"), 1, '다른 소유자 연결은 그대로');
  assert.equal(f.sql.prepare('SELECT enabled FROM ieum_dots_cloud').get().enabled, 0);
  // 업무·파일·지침, 다른 기기 로그인은 그대로
  assert.equal(f.count('ieum_job'), 1);
  assert.equal(f.count('ieum_file'), 1);
  assert.equal(f.count('ieum_policy'), 1);
  assert.equal(f.count('ieum_owner_session'), 2);
  // 보안 기록
  const log = await f.api('securitylog', {});
  const entry = log.items.find((i) => i.event === 'lockdown');
  assert.equal(entry.detail.total, 12);
  // 다시 누르면 끊을 것이 없다.
  const again = await f.api('lockdown', { sessions: false });
  assert.equal(again.total, 0);
});

test('모두 끊기 · sessions=true면 이 기기만 남기고 다른 소유자 로그인도 끝낸다', async (t) => {
  const f = setup(t);
  for (const s of ['phone', 'office'])
    f.sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen) VALUES(?,?,?,?)').run(sha(s), now(), now() + 86400, now());
  const out = await f.api('lockdown', { sessions: true });
  assert.equal(out.sessions, 2);
  assert.deepEqual(f.sql.prepare('SELECT hash FROM ieum_owner_session').all().map((r) => r.hash), [f.session]);
  // 이 기기는 계속 쓸 수 있다.
  assert.equal((await f.call('sessions', {})).status, 200);
});

test('모두 끊기 · 본인 재확인 없이는 403, 잘못된 요청은 400', async (t) => {
  const f = setup(t);
  await f.api('key', { role: 'dots' });
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=NULL').run();
  const r = await f.call('lockdown', {});
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, 'stepup_required');
  assert.equal(f.count('ieum_link'), 1, '아무것도 끊지 않음');
  f.sql.prepare('UPDATE ieum_owner_session SET stepup_at=?').run(now());
  assert.equal((await f.call('lockdown', { sessions: 'yes' })).status, 400);
  assert.equal((await f.call('lockdown', { all: true })).status, 400);
  // 로그인하지 않은 요청
  const anon = await f.send('/api/lockdown', { data: {}, headers: { Origin: site } });
  assert.equal(anon.status, 401);
  assert.equal(f.count('ieum_link'), 1);
});

test('연결 하나 끊기 · 앱 연결만 끊고 보안 기록에 역할·앱·돌아갈 곳을 남긴다', async (t) => {
  const f = setup(t);
  const { tokens } = await connectApp(f, 'dots');
  assert.equal(await f.rpc('/mcp', tokens.access_token), 200);
  await f.api('connectoff', { role: 'dots' });
  assert.equal(await f.rpc('/mcp', tokens.access_token), 401);
  const row = f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='connection_off'").get();
  assert.deepEqual(JSON.parse(row.detail), { role: 'dots', kind: 'app', app: 'ChatGPT', target: 'chatgpt.com' });
  await f.api('keyoff', { role: 'muse' });
  assert.equal(f.count('ieum_security_log', "event='connection_off'"), 2);
});

test('데이터베이스 업데이트 감지 · 적용 기록에 없는 마이그레이션을 소유자에게만 알린다', async (t) => {
  const f = setup(t);
  // 시험용 DB에는 적용 기록 표가 없다: 판단하지 않는다.
  const state = async (x) => (await x.send('/api/state', { signedIn: true })).json();
  assert.deepEqual((await state(f)).db_pending, []);
  const f2 = setup(t);
  const names = fs.readdirSync('drizzle').filter((n) => /^\d{4}_.*\.sql$/.test(n)).sort();
  f2.sql.exec('CREATE TABLE d1_migrations(id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TEXT)');
  for (const n of names.slice(0, -1)) f2.sql.prepare('INSERT INTO d1_migrations(name) VALUES(?)').run(n);
  assert.deepEqual((await state(f2)).db_pending, [names.at(-1)]);
  // 화면을 여는 데 꼭 필요한 표가 빠졌으면 화면이 열리지 않는다. 그때는 오류 글로 할 일을 말한다. 예: 손으로 코드만 올린 협업실
  f2.sql.exec('DROP TABLE ieum_role_key');
  const r = await f2.send('/api/state', { signedIn: true });
  assert.equal(r.status, 503, 'PC 연결 도구가 잠깐의 오류로 보고 스스로 이어 가게 503을 지킨다');
  assert.match((await r.json()).error, /데이터베이스 업데이트가 필요합니다.*설치 파일을 다시 열고 y/);
  // ChatGPT Sites에 만든 협업실은 설치 파일로 바꾸지 않는다
  const sites = await worker.fetch(new Request(site + '/api/state', { headers: { 'oai-authenticated-user-id': 'me' } }), { DB: f2.env.DB });
  assert.equal(sites.status, 503);
  const said = (await sites.json()).error;
  assert.match(said, /데이터베이스 업데이트가 필요합니다.*설치한 ChatGPT/);
  assert.doesNotMatch(said, /설치 파일/);
});
