// 앞 버전(1.33.0)으로 되돌렸다 다시 올린 협업실의 비서 키. 1.33.0은 새 표(ieum_role_key)를 모르므로, 앞 코드가 쓰던 문장을 새 코드와 같은 DB에 번갈아 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { account, fixture, origin, owner, sha, worker } from './project-fixture.mjs';
import { KEYS_BACK, undo } from '../scripts/pc-update.mjs';

const T0 = 2_000_000_000, DAY = 86400, A = 'a'.repeat(32);
function setup(t) {
  const f = fixture(t);
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  f.tick = (s) => (now += s);
  f.now = () => now;
  return f;
}
const bearer = (key) => ({ Authorization: 'Bearer ' + key });
const get = (f, path, headers) => worker.fetch(new Request(origin + path, { headers }), f.env);
const post = (f, path, data, headers = {}) => worker.fetch(new Request(origin + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) }), f.env);
const check = (f, role, key) => get(f, `/api/v1/${role}/check`, bearer(key));
const pcPoll = (f, role, key) => get(f, `/api/v1/${role}/poll`, { ...bearer(key), 'User-Agent': 'ieum-connect/0.12.1' });
const tool = (f, key) => post(f, '/api/v2/tools/ieum_status', {}, bearer(key));
const issue = (f, role) => f.api('/api/rest', { action: 'issue', role, revision: null });
const tick5 = (f) => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
async function pair(f, roles) {
  const s = await (await post(f, '/api/v1/pair/start', { roles, mcp: true, host: 'OFFICE' })).json();
  await f.api('/api/pairconnect', { code: s.code, mcp: true });
  const got = await (await post(f, '/api/v1/pair/poll', { device: s.device })).json();
  return Object.fromEntries(got.keys.map((k) => [k.role, k]));
}
const report = async (f, key, roles) => assert.equal((await post(f, '/api/v1/device/report',
  { device: A, host: 'OFFICE', version: '0.12.1', roles, cli: {}, paused: false, runs: [], acked: [] }, bearer(key))).status, 200);

// 1.33.0이 키를 보고, 끊고, 새로 주던 문장 그대로다. 새 표(ieum_role_key)를 모른다.
const v133 = (f) => {
  const row = (text, ...args) => !!f.sql.prepare(text).get(...args), run = (text, ...args) => f.sql.prepare(text).run(...args);
  return {
    mcp: (key) => row('SELECT owner,role FROM ieum_link WHERE mcp_hash=? AND max(coalesce(mcp_seen,0),coalesce(mcp_issued,0),coalesce(mcp_grace,0))>?', sha(key), f.now() - 60 * DAY),
    poll: (role, key) => row('SELECT owner FROM ieum_rest_poll WHERE digest=? AND role=? AND max(issued_at,coalesce(last_poll,0),coalesce(last_test,0),coalesce(grace,0))>?', sha(key), role, f.now() - 60 * DAY),
    off: (role) => {
      run('UPDATE ieum_link SET mcp_hash=NULL,mcp_issued=NULL,mcp_seen=NULL,mcp_grace=NULL WHERE owner=? AND role=?', owner, role);
      run("INSERT INTO ieum_security_log(owner,at,event,detail) VALUES(?,?,'connection_off',?)", owner, f.now(), JSON.stringify({ role, kind: 'mcp' }));
    },
    lockdown: () => {
      run('DELETE FROM ieum_link WHERE owner=?', owner);
      run('DELETE FROM ieum_rest_poll WHERE owner=?', owner);
      run("INSERT INTO ieum_security_log(owner,at,event) VALUES(?,?,'lockdown')", owner, f.now());
    },
    pair: (role) => {
      const token = 'irp_' + randomBytes(20).toString('hex'), mcp_key = 'ieum_' + randomBytes(40).toString('hex');
      run(`INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?) ON CONFLICT(owner,role) DO UPDATE SET digest=excluded.digest,revision=excluded.revision,issued_at=excluded.issued_at,
        polls=0,last_test=NULL,last_poll=NULL,previous_poll=NULL,last_ready=NULL`, owner, role, sha(token), 'f' + randomBytes(20).toString('hex').slice(1), f.now());
      run('INSERT INTO ieum_link(owner,role,mcp_hash,mcp_issued) VALUES(?,?,?,?) ON CONFLICT(owner,role) DO UPDATE SET mcp_hash=excluded.mcp_hash,mcp_issued=excluded.mcp_issued,mcp_seen=NULL,mcp_grace=NULL', owner, role, sha(mcp_key), f.now());
      return { token, mcp_key };
    },
  };
};
// 설치 파일의 ‘앞 버전으로 되돌리기’. 코드만 1.33.0으로 바뀌고 DB는 그대로다.
const goBack = (f) => undo({ state: () => ({ previous: { id: 'v', from: '1.33.0', to: '1.34.0' } }), keep: () => {}, roomVersion: async () => '1.34.0', rollback: async () => {},
  keysBack: async () => { f.sql.exec(KEYS_BACK); } });

test('앞 버전으로 되돌리기 · 새 버전에서 연결한 PC와 앱의 키가 앞 버전에서도, 다시 올린 뒤에도 계속 된다', async (t) => {
  const f = setup(t), old = v133(f);
  const { key: app } = await f.api('/api/key', { role: 'pickle' });
  const muse = await issue(f, 'muse');
  f.tick(60);
  const pc = await pair(f, ['duet', 'pickle']);
  f.tick(600); await goBack(f);
  assert.deepEqual([old.poll('duet', pc.duet.token), old.mcp(pc.duet.mcp_key), old.poll('muse', muse.token)], [true, true, true]);
  assert.deepEqual([old.mcp(app), old.mcp(pc.pickle.mcp_key)], [true, false], '한 비서를 PC와 앱에 함께 연결했으면 앱의 연결 키가 남는다');
  f.tick(DAY); await tick5(f);
  assert.deepEqual([(await check(f, 'duet', pc.duet.token)).status, (await tool(f, pc.duet.mcp_key)).status, (await check(f, 'muse', muse.token)).status], [200, 200, 200]);
});

test('앞 버전으로 되돌리기 · 거기서 끊거나 다시 연결해 버린 키는 새 버전으로 올라와도 살아나지 않는다', async (t) => {
  const begin = async () => {
    const f = setup(t), pc = (await pair(f, ['duet'])).duet, app = await issue(f, 'muse');
    f.tick(600); await goBack(f); f.tick(600);
    return { f, pc, app, old: v133(f) };
  };
  const a = await begin();
  a.old.lockdown(); a.f.tick(DAY);
  // 5분 점검이 돌기 전에도 막혀 있어야 한다
  assert.deepEqual([(await tool(a.f, a.pc.mcp_key)).status, (await check(a.f, 'duet', a.pc.token)).status, (await check(a.f, 'muse', a.app.token)).status], [401, 401, 401]);
  const b = await begin();
  b.old.off('duet'); b.f.tick(DAY);
  assert.equal((await tool(b.f, b.pc.mcp_key)).status, 401, '비서 하나만 해제한 경우');
  const c = await begin();
  const now = c.old.pair('duet'); c.f.tick(DAY);
  const { key } = await c.f.api('/api/key', { role: 'duet' });
  assert.deepEqual([(await tool(c.f, now.mcp_key)).status, (await tool(c.f, key)).status, (await tool(c.f, c.pc.mcp_key)).status], [200, 200, 401], '지금 PC와 새 앱 키만 된다');
});

test('앞 버전으로 되돌리기 · Cloudflare 화면에서 되돌린 협업실도 5분 점검에서 끊은 키와 버린 키를 지운다', async (t) => {
  const f = setup(t), pc = (await pair(f, ['duet'])).duet, app = await issue(f, 'muse');
  f.tick(600); v133(f).lockdown();
  f.tick(DAY); await tick5(f);
  assert.deepEqual([(await tool(f, pc.mcp_key)).status, (await check(f, 'muse', app.token)).status], [401, 401]);
  // 그 뒤 새로 만든 키는 지우지 않는다
  const next = (await pair(f, ['duet'])).duet; await tick5(f);
  assert.equal((await tool(f, next.mcp_key)).status, 200);
  // 앞 버전에서 비서 하나만 해제했으면 그 비서의 PC 연결 키만 지운다. 앱 연결만 끊은 기록에는 지우지 않는다
  const h = setup(t), two = await pair(h, ['duet', 'dots']);
  h.tick(600); v133(h).off('duet');
  h.sql.prepare("INSERT INTO ieum_security_log(owner,at,event,detail) VALUES(?,?,'connection_off',?)").run(owner, h.now(), JSON.stringify({ role: 'dots', kind: 'app', app: 'ChatGPT' }));
  h.tick(DAY); await tick5(h);
  assert.deepEqual([(await tool(h, two.duet.mcp_key)).status, (await tool(h, two.dots.mcp_key)).status], [401, 200]);
  // 새 버전에서 해제한 키는 언제 왜 멈췄는지를 그대로 알려 준다
  await h.api('/api/keyoff', { role: 'dots' }); h.tick(60); await tick5(h);
  assert.equal((await (await tool(h, two.dots.mcp_key)).json()).code, 'key_off');
  // 앞 버전에서 PC를 다시 연결했으면 그 앞의 PC 연결 키는 버린 것이다. 앱 키는 그대로 둔다
  const g = setup(t), first = await pair(g, ['duet', 'dots']), muse = await issue(g, 'muse');
  g.tick(600); const again = v133(g).pair('duet');
  g.tick(DAY); await tick5(g);
  const { key } = await g.api('/api/key', { role: 'duet' });
  assert.deepEqual([(await tool(g, again.mcp_key)).status, (await tool(g, key)).status, (await tool(g, first.duet.mcp_key)).status], [200, 200, 401]);
  assert.deepEqual([(await tool(g, first.dots.mcp_key)).status, (await check(g, 'muse', muse.token)).status], [200, 200], '다시 연결하지 않은 비서와 앱 키');
});

test('앞 버전으로 되돌렸다 다시 올린 PC · 연결을 해제하면 연결 키까지 멈추고, 조회만 해도 연결 키가 살아 있다', async (t) => {
  const f = setup(t), k = await pair(f, ['duet', 'dots']);
  f.tick(60); await report(f, k.duet.token, ['duet', 'dots']);
  f.tick(600); await goBack(f);
  for (let day = 0; day < 70; day++) { f.tick(DAY); for (const r of ['duet', 'dots']) assert.equal((await pcPoll(f, r, k[r].token)).status, 200); }
  assert.deepEqual([(await tool(f, k.duet.mcp_key)).status, (await tool(f, k.dots.mcp_key)).status], [200, 200]);
  await report(f, k.duet.token, ['duet', 'dots']);
  // 연결 해제를 누르고 10분 넘게 답이 없으면 서버가 키를 멈춘다
  await f.api('/api/devicecommand', { device: A, type: 'disconnect' });
  f.tick(700); await tick5(f);
  for (const r of ['duet', 'dots']) assert.deepEqual([r, (await check(f, r, k[r].token)).status, (await tool(f, k[r].mcp_key)).status], [r, 401, 401]);
});
