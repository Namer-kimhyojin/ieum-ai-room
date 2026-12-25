// 앱에 넣는 키와 PC 연결 도구의 키는 자리가 다르다. 한쪽을 새로 만들어도 다른 쪽은 계속 된다.
// 멈춘 키에는 왜 멈췄는지와 다음에 할 일을 말해 준다. 예: "12월 24일 00:05에 …바뀐 키입니다."
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { account, fixture, origin, owner, sha, worker } from './project-fixture.mjs';

const T0 = 2_000_000_000, DAY = 86400;
function setup(t) {
  const f = fixture(t);
  let now = T0;
  t.mock.method(Date, 'now', () => now * 1000);
  f.tick = (s) => (now += s);
  f.now = () => now;
  return f;
}
const get = (f, path, headers) => worker.fetch(new Request(origin + path, { headers }), f.env);
const bearer = (key) => ({ Authorization: 'Bearer ' + key });
const check = (f, role, key, action = 'check') => get(f, `/api/v1/${role}/${action}`, bearer(key));
const post = async (f, path, data, headers = {}) => worker.fetch(new Request(origin + path, {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) }), f.env);
const rest = async (f, role) => (await f.api('/api/automation', { action: 'overview' })).rest.find((r) => r.role === role);
const issue = (f, role, revision = null) => f.api('/api/rest', { action: 'issue', role, revision });
// PC 연결 도구로 코드 연결을 끝까지 한다.
async function pair(f, roles, mcp = true, host = 'PC') {
  const s = await (await post(f, '/api/v1/pair/start', { roles, mcp, host })).json();
  await f.api('/api/pairconnect', { code: s.code, mcp });
  const got = await (await post(f, '/api/v1/pair/poll', { device: s.device })).json();
  assert.equal(got.status, 'approved');
  return Object.fromEntries(got.keys.map((k) => [k.role, k]));
}
const report = (f, key, role, device = 'a'.repeat(32)) => post(f, '/api/v1/device/report',
  { device, host: 'PC', version: '0.12.1', roles: [role], cli: {}, paused: false, runs: [], acked: [] }, bearer(key));
// 비서를 여럿 맡은 PC의 보고. PC 도구는 쓸 수 있는 첫 비서의 키 하나로만 보고한다.
const A = 'a'.repeat(32), B = 'b'.repeat(32);
const online = async (f, key, device, host, roles, extra = {}) => {
  const r = await post(f, '/api/v1/device/report', { device, host, version: '0.12.1', roles, cli: {}, paused: false, runs: [], acked: [], ...extra }, bearer(key));
  return [r.status, await r.json()];
};
// 연결 해제를 누르고 10분 넘게 답이 없어 서버가 키를 멈출 때까지
const cut = async (f, device, roles) => {
  await f.api('/api/devicecommand', { device, type: 'disconnect', ...(roles ? { roles } : {}) });
  f.tick(700);
  await worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
};
const PC = { 'User-Agent': 'ieum-connect/0.12.1' };
const pcPoll = (f, role, key) => get(f, `/api/v1/${role}/poll`, { ...bearer(key), ...PC });
// v1.33까지의 PC 연결: 조회 키의 개정 번호에 표시가 없고 연결 키는 앱과 같은 자리에 있다.
const legacyPair = (f, roles) => Object.fromEntries(roles.map((role) => {
  const token = 'irp_' + randomBytes(20).toString('hex'), mcp_key = 'ieum_' + randomBytes(40).toString('hex');
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)')
    .run(owner, role, sha(token), 'f' + randomBytes(20).toString('hex').slice(1), f.now());
  f.sql.prepare('INSERT INTO ieum_link(owner,role,mcp_hash,mcp_issued) VALUES(?,?,?,?)').run(owner, role, sha(mcp_key), f.now());
  return [role, { token, mcp_key }];
}));
const tool = (f, key) => post(f, '/api/v2/tools/ieum_status', {}, bearer(key));

test('조회 키 · 앱에 넣은 피클 키는 PC를 연결해도 계속 되고, PC 키도 앱 키를 바꿔도 계속 된다', async (t) => {
  const f = setup(t);
  const app = await issue(f, 'pickle');
  assert.equal((await check(f, 'pickle', app.token)).status, 200);
  const pc = (await pair(f, ['pickle'])).pickle;
  assert.equal((await check(f, 'pickle', app.token)).status, 200, '앱 키가 PC 연결로 끊기지 않는다');
  assert.equal((await check(f, 'pickle', pc.token)).status, 200);
  const row = await rest(f, 'pickle');
  assert.equal(row.app.revision, app.revision);
  assert.notEqual(row.revision, app.revision, '위쪽 값은 PC 키');
  const next = await issue(f, 'pickle', row.app.revision);
  assert.equal((await check(f, 'pickle', app.token)).status, 401);
  assert.equal((await check(f, 'pickle', next.token)).status, 200);
  assert.equal((await check(f, 'pickle', pc.token)).status, 200, 'PC 키는 그대로');
  await f.api('/api/rest', { action: 'revoke', role: 'pickle', revision: next.revision });
  assert.equal((await check(f, 'pickle', next.token)).status, 401);
  assert.equal((await check(f, 'pickle', pc.token)).status, 200, '앱 키를 없애도 PC 키는 그대로');
});

test('조회 키 · PC 키만 있을 때 앱 키를 처음 만들면 PC 키를 건드리지 않는다', async (t) => {
  const f = setup(t);
  const pc = (await pair(f, ['dots'], false)).dots;
  assert.equal((await report(f, pc.token, 'dots')).status, 200);
  assert.equal((await rest(f, 'dots')).app, null);
  const app = await issue(f, 'dots');
  for (const k of [pc.token, app.token]) assert.equal((await check(f, 'dots', k, 'poll')).status, 200);
});

test('조회 기록 · 앱 키로 조회해도 마지막 조회·횟수·다음 만료가 남는다', async (t) => {
  const f = setup(t);
  const app = await issue(f, 'pickle');
  f.tick(300); await check(f, 'pickle', app.token, 'poll');
  f.tick(300); await check(f, 'pickle', app.token, 'poll');
  const row = await rest(f, 'pickle');
  assert.deepEqual([row.app.polls, row.app.last_poll, row.app.previous_poll], [2, T0 + 600, T0 + 300]);
  assert.deepEqual([row.polls, row.last_poll, row.expires_at], [2, T0 + 600, T0 + 600 + 60 * DAY]);
  const auto = await f.api('/api/autorun', { action: 'status' }).catch(() => null);
  if (auto?.roles) assert.equal(auto.roles.find?.((r) => r.role === 'pickle')?.last_poll ?? T0 + 600, T0 + 600);
});

test('옛 자리의 앱 키 · 올리기 전에 만든 키도 PC를 연결할 때 앱 자리로 옮겨 계속 쓴다', async (t) => {
  const f = setup(t);
  const token = 'irp_' + randomBytes(20).toString('hex'), revision = randomBytes(20).toString('hex');
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at,polls) VALUES(?,?,?,?,?,3)')
    .run(owner, 'pickle', sha(token), revision, T0 - DAY);
  assert.equal((await rest(f, 'pickle')).app.revision, revision, 'PC가 쓴 적 없는 키는 앱 키로 본다');
  const pc = (await pair(f, ['pickle'])).pickle;
  assert.equal((await check(f, 'pickle', token)).status, 200);
  assert.equal((await check(f, 'pickle', pc.token)).status, 200);
  assert.equal((await rest(f, 'pickle')).app.revision, revision);
  // 옛 자리 키를 화면에서 바꾸면 그 키는 멈춘다.
  const g = setup(t);
  g.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)').run(owner, 'pickle', sha(token), revision, T0 - DAY);
  const fresh = await issue(g, 'pickle', revision);
  assert.equal((await check(g, 'pickle', token)).status, 401);
  assert.equal((await check(g, 'pickle', fresh.token)).status, 200);
});

test('연결 키 · Claude 앱에 넣은 듀엣 키는 PC를 연결해도 계속 되고, 새로 발급해도 PC 키는 그대로다', async (t) => {
  const f = setup(t);
  const { key: app } = await f.api('/api/key', { role: 'duet' });
  assert.equal((await tool(f, app)).status, 200);
  f.tick(60);
  const pc = (await pair(f, ['duet'])).duet.mcp_key;
  assert.equal((await tool(f, app)).status, 200, '앱의 연결 키가 PC 연결로 끊기지 않는다');
  assert.equal((await tool(f, pc)).status, 200);
  const agent = (await f.api('/api/connections', {})).agents.find((a) => a.role === 'duet');
  assert.equal(agent.mcp_issued, T0);
  assert.equal(agent.mcp_pc.issued, T0 + 60);
  const { key: next } = await f.api('/api/key', { role: 'duet' });
  assert.equal((await tool(f, app)).status, 401);
  for (const k of [next, pc]) assert.equal((await tool(f, k)).status, 200);
  await f.api('/api/keyoff', { role: 'duet' });
  for (const k of [next, pc]) assert.equal((await tool(f, k)).status, 401, '‘해제’는 둘 다 끊는다');
});

test('연결 키 · 옛 자리에 있던 PC 키는 앱 키를 발급할 때 PC 자리로 옮기고, PC를 다시 연결하면 멈춘다', async (t) => {
  const legacy = (f) => {
    const mcp = 'ieum_' + randomBytes(40).toString('hex'), token = 'irp_' + randomBytes(20).toString('hex');
    f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)')
      .run(owner, 'muse', sha(token), randomBytes(20).toString('hex'), T0 - 60);
    f.sql.prepare('INSERT INTO ieum_link(owner,role,mcp_hash,mcp_issued) VALUES(?,?,?,?)').run(owner, 'muse', sha(mcp), T0 - 60);
    return { mcp, token };
  };
  const f = setup(t), old = legacy(f);
  await report(f, old.token, 'muse');
  const { key } = await f.api('/api/key', { role: 'muse' });
  for (const k of [key, old.mcp]) assert.equal((await tool(f, k)).status, 200);
  const g = setup(t), before = legacy(g);
  await report(g, before.token, 'muse');
  const pc = (await pair(g, ['muse'])).muse;
  assert.equal((await tool(g, pc.mcp_key)).status, 200);
  assert.equal((await tool(g, before.mcp)).status, 401);
  assert.equal((await check(g, 'muse', before.token)).status, 401);
});

test('401 · 바뀐 키에는 언제 왜 멈췄는지와 할 일을 말하고, 협업실에도 알린다', async (t) => {
  const f = setup(t);
  const first = (await pair(f, ['pickle'])).pickle;
  await report(f, first.token, 'pickle');
  f.tick(3600);
  const second = (await pair(f, ['pickle'])).pickle;
  f.tick(60);
  const res = await check(f, 'pickle', first.token), body = await res.json();
  assert.equal(res.status, 401);
  assert.match(res.headers.get('www-authenticate'), /^Bearer realm="ieum-rest"/);
  assert.equal(body.code, 'key_replaced');
  assert.match(body.error, /PC 연결 도구를 다시 연결/);
  assert.match(body.error, /\d+월 \d+일/);
  assert.doesNotMatch(body.next, /전용 조회 키/);
  const at = (t) => { const i = body.next.indexOf(t); assert.ok(i >= 0, t + ' · ' + body.next); return i; };
  assert.ok(at('/agent#automation') < at('/room#connect-pickle-fix') && at('/room#connect-pickle-fix') < at('/room#operations-pickle-key'), '시험 → 고치기 → 키가 꼭 필요할 때만');
  assert.match(body.next, /키가 꼭 필요할 때만/);
  assert.ok(body.next.includes(origin + '/agent#automation'), body.next);
  assert.equal(JSON.stringify(body).includes(first.token), false);
  const mcp = await (await tool(f, first.mcp_key)).json();
  assert.equal(mcp.code, 'key_replaced');
  // PC 자리의 연결 키: 앱 키를 새로 만들라고 하지 않고 PC에서 할 일을 먼저 말한다. /bridge도 같다.
  const bridge = await post(f, '/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, bearer(first.mcp_key));
  assert.equal(bridge.status, 401);
  assert.equal(bridge.headers.get('www-authenticate'), 'Bearer realm="ieum", error="invalid_token"');
  assert.deepEqual(await bridge.json(), mcp);
  assert.match(mcp.next, /^PC 연결 도구에 넣어 준 피클 키입니다\. 그 PC의 연결 도구에서 ‘다시 연결’/);
  const stale = (await rest(f, 'pickle')).stale;
  assert.deepEqual([stale.length, stale.map((s) => s.kind).sort(), stale[0].seen], [2, ['mcp', 'rest'], f.now()]);
  // 새 앱 키를 만들면 조회 키 알림은 사라진다.
  f.tick(5);
  await issue(f, 'pickle');
  assert.deepEqual((await rest(f, 'pickle')).stale.map((s) => s.kind), ['mcp']);
  assert.equal((await check(f, 'pickle', second.token)).status, 200);
  // 사흘이 지나면 더 알리지 않는다.
  f.tick(3 * DAY + 1);
  assert.deepEqual((await rest(f, 'pickle')).stale, []);
});

test('401 · 이음에 없는 키로 비서 주소를 계속 부르면 협업실에 한 줄로 알리고, 새 키를 만들면 사라진다', async (t) => {
  // 1.33.0까지는 바뀐 키의 기록이 없었다. 예: 12월 24일 PC를 다시 연결해 바뀐 피클 키를 앱이 5분마다 보내도 협업실에는 아무 말이 없었다.
  const f = setup(t), lost = 'irp_' + '1'.repeat(40);
  const stale = async (role = 'pickle') => (await rest(f, role)).stale;
  // 연결한 적 없는 비서의 주소로 온 것은 남기지 않는다.
  assert.equal((await check(f, 'pickle', lost)).status, 401);
  assert.deepEqual(await stale(), []);
  await pair(f, ['pickle']);
  f.tick(300);
  const body = await (await check(f, 'pickle', lost, 'poll')).json();
  assert.equal(body.code, 'key_unknown');
  assert.match(body.error, /다시 연결하면서 바뀐 옛 키/);
  assert.match(body.next, /키가 꼭 필요할 때만[^·]*새 키/);
  assert.ok(body.next.includes(origin + '/room#operations-pickle-key'), body.next);
  assert.equal(JSON.stringify(body).includes(lost), false);
  // 한 번 온 것만으로는 알리지 않는다. 누구나 부를 수 있는 주소라, 모르는 사람의 한 번에 멀쩡한 키를 바꾸게 하면 안 된다.
  const met = f.now();
  assert.deepEqual(await stale(), []);
  // 같은 키로 또 오면 ‘계속 들어오는 곳’이다. 다른 엉뚱한 키가 쏟아져도 알림은 한 줄뿐이고 대답은 그대로다.
  f.tick(300);
  assert.equal((await (await check(f, 'pickle', lost, 'poll')).json()).code, 'key_unknown');
  for (const c of 'abcdef') assert.equal((await (await check(f, 'pickle', 'irp_' + c.repeat(40))).json()).code, 'key_unknown');
  assert.deepEqual(await stale(), [{ kind: 'rest', retired_at: met, retired_by: 'lost', seen: f.now() }]);
  assert.deepEqual(await stale('dots'), []);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM ieum_role_key WHERE retired_by='lost'").get().n, 2, '쏟아져도 1분에 하나만 적는다');
  // 새 키를 만들면 사라진다. 앱에 아직 옛 키가 들어 있으면 다시 알린다.
  f.tick(5);
  const app = await issue(f, 'pickle');
  assert.equal((await check(f, 'pickle', app.token)).status, 200);
  assert.deepEqual(await stale(), []);
  f.tick(300);
  await check(f, 'pickle', lost, 'poll');
  assert.equal((await stale()).length, 1);
});

test('멈춘 키 알림 · 새 키로 잘 들어오면 사라진다. 키를 만들고 붙여 넣는 사이에 옛 키가 한 번 더 와도 남지 않는다', async (t) => {
  // 예) 08:40 새 키 → 08:42 옛 키로 한 번 → 08:45 새 키를 붙여 넣음 → 그 뒤로 정상.
  // 전에는 알림이 사흘 남았고, 알림의 ‘새 키 만들기’를 누르면 방금 고친 키가 멈췄다.
  const f = setup(t), lost = 'irp_' + '2'.repeat(40);
  const stale = async () => (await rest(f, 'pickle')).stale;
  await pair(f, ['pickle']);
  await check(f, 'pickle', lost, 'poll');
  f.tick(300);
  await check(f, 'pickle', lost, 'poll');
  assert.equal((await stale()).length, 1);
  const app = await issue(f, 'pickle');
  f.tick(120);
  await check(f, 'pickle', lost, 'poll');
  assert.equal((await stale()).length, 1, '옛 키가 만든 뒤에도 왔다');
  f.tick(180);
  assert.equal((await check(f, 'pickle', app.token, 'poll')).status, 200);
  assert.equal((await stale()).length, 1, '방금 전까지 옛 키가 왔으니 조금 더 본다');
  f.tick(480);
  assert.equal((await check(f, 'pickle', app.token, 'poll')).status, 200);
  assert.deepEqual(await stale(), []);
  // 협업실에서 바꾼 키(issue)도 같다.
  const next = await issue(f, 'pickle', (await rest(f, 'pickle')).app.revision);
  f.tick(60);
  await check(f, 'pickle', app.token, 'poll');
  assert.deepEqual((await stale()).map((s) => s.retired_by), ['issue']);
  f.tick(900);
  await check(f, 'pickle', next.token, 'poll');
  assert.deepEqual(await stale(), []);
});

test('멈춘 키 알림 · 새 키로 5분마다 잘 들어와도, 옛 키를 하루 한 번 쓰는 예약은 계속 보인다', async (t) => {
  // 예) 피클의 5분 예약에는 새 키를, 하루 한 번 예약에는 옛 키를 넣어 둠
  const f = setup(t);
  const old = await issue(f, 'pickle'), app = await issue(f, 'pickle', (await rest(f, 'pickle')).app.revision);
  const seen = [];
  for (let day = 0; day < 4; day++) {
    f.tick(DAY - 7200);
    await check(f, 'pickle', old.token, 'poll');
    for (let i = 0; i < 4; i++) { f.tick(1800); await check(f, 'pickle', app.token, 'poll'); }
    seen.push((await rest(f, 'pickle')).stale.length);
  }
  assert.deepEqual(seen, [0, 1, 1, 1], '첫날은 붙여 넣는 사이에 온 것으로 본다');
});

test('멈춘 키 알림 · 일시정지했거나 PC가 맡아 앱이 쉬는 동안에도, 새 키로 들어오면 고친 것으로 본다', async (t) => {
  // 이때 앱의 조회는 200 ‘할 일 없음’이고 조회 횟수로는 세지 않는다. 전에는 안 들어온 키로 보고 새 키를 또 만들라고 했다.
  for (const rest_ of ['pause', 'pc']) {
    const f = setup(t);
    await pair(f, ['pickle']);
    if (rest_ === 'pc') await f.api('/api/runnerset', { role: 'pickle', runner: 'pc' });
    else await f.api('/api/roompause', { action: 'pause', until: 'manual' });
    const old = await issue(f, 'pickle'), app = await issue(f, 'pickle', (await rest(f, 'pickle')).app.revision);
    f.tick(120);
    await check(f, 'pickle', old.token, 'poll');
    assert.equal((await rest(f, 'pickle')).stale.length, 1, rest_);
    for (let i = 0; i < 3; i++) { f.tick(300); assert.equal((await check(f, 'pickle', app.token, 'poll')).status, 200); }
    const now = await rest(f, 'pickle');
    assert.deepEqual([now.stale, now.app.last_poll, now.app.grace], [[], null, f.now()], rest_);
  }
});

test('멈춘 키 알림 · 없는 키가 여럿 번갈아 와도 한 줄로 알리고, 모르는 사람의 한 번이 알림을 지우지 못한다', async (t) => {
  const f = setup(t), a = 'irp_' + 'a'.repeat(40), b = 'irp_' + 'b'.repeat(40);
  const stale = async () => (await rest(f, 'pickle')).stale, lines = () => f.sql.prepare("SELECT count(*) n FROM ieum_role_key WHERE retired_by='lost'").get().n;
  await pair(f, ['pickle']);
  for (let i = 0; i < 4; i++) for (const key of [a, b]) { f.tick(150); await check(f, 'pickle', key, 'poll'); }
  assert.deepEqual((await stale()).map((s) => [s.retired_by, s.seen]), [['lost', f.now()]]);
  // 엉뚱한 키가 1분 넘게 간격을 두고 쏟아져도 줄은 셋까지고 진짜 알림은 남는다.
  for (let i = 0; i < 12; i++) { f.tick(90); await check(f, 'pickle', 'irp_' + String(i).padStart(40, '7')); }
  assert.equal(lines(), 3);
  assert.equal((await stale()).length, 1);
  f.tick(300);
  await check(f, 'pickle', b, 'poll');
  assert.equal((await stale())[0].seen, f.now());
});

test('멈춘 키 알림 · PC 연결 도구가 낸 없는 키는 앱의 키를 바꾸라고 하지 않고, 앱 키만 쓰는 비서도 알리고, 쏟아져도 기록은 1분에 한 번이다', async (t) => {
  const f = setup(t), lost = 'irp_' + '3'.repeat(40);
  const stale = async (role) => (await rest(f, role)).stale;
  await pair(f, ['duet']);
  // PC 도구는 스스로 멈추고 PC 상자에서 알린다.
  for (const _ of [1, 2]) {
    assert.equal((await get(f, '/api/v1/duet/poll', { ...bearer(lost), 'User-Agent': 'ieum-connect/0.12.1' })).status, 401);
    f.tick(300);
  }
  assert.deepEqual(await stale('duet'), []);
  // PC를 다시 연결해 멈춘 조회 키를 PC 도구가 한 번 더 써도 같다. 앱에서 같은 키가 오면 알린다.
  const held = (await pair(f, ['muse'])).muse;
  f.tick(60);
  await pair(f, ['muse']);
  f.tick(300);
  const again = await get(f, '/api/v1/muse/poll', { ...bearer(held.token), 'User-Agent': 'ieum-connect/0.12.1' });
  assert.equal((await again.json()).code, 'key_replaced');
  assert.deepEqual(await stale('muse'), []);
  await check(f, 'muse', held.token, 'poll');
  assert.deepEqual((await stale('muse')).map((s) => s.retired_by), ['pc']);
  // 앱 키만 만든 비서. 브라우저도 PC도 연결한 적이 없다.
  await issue(f, 'gemini');
  for (const _ of [1, 2]) { f.tick(300); await check(f, 'gemini', lost, 'poll'); }
  assert.deepEqual((await stale('gemini')).map((s) => s.retired_by), ['lost']);
  // 같은 1분에 서로 다른 키가 쏟아져도 더 적지 않는다.
  f.tick(300);
  await check(f, 'duet', 'irp_' + '4'.repeat(40));
  const changes = () => f.sql.prepare('SELECT total_changes() n').get().n, before = changes();
  for (let i = 0; i < 20; i++) await check(f, 'duet', 'irp_' + String(i).padStart(40, '5'));
  assert.equal(changes(), before);
});

test('401 · 키가 없을 때, 모르는 키, 다른 비서 키, 다른 종류 키, 오래 안 쓴 키를 서로 다르게 말한다', async (t) => {
  const f = setup(t);
  const app = await issue(f, 'pickle');
  const { key: work } = await f.api('/api/key', { role: 'pickle' });
  const say = async (path, headers) => {
    const r = await get(f, path, headers), b = await r.json();
    assert.equal(r.status, 401);
    assert.ok(b.error && b.next, JSON.stringify(b));
    return b.code;
  };
  const url = '/api/v1/pickle/check';
  assert.equal(await say(url, {}), 'key_missing');
  assert.equal(await say(url, { ...bearer(app.token), 'X-Ieum-Key': app.token }), 'key_twice');
  assert.equal(await say(url, bearer('irp_' + '0'.repeat(40))), 'key_unknown');
  assert.equal(await say(url, bearer('key-from-notes')), 'key_format');
  assert.equal(await say('/api/v1/dots/check', bearer(app.token)), 'key_role');
  assert.equal(await say(url, bearer(work)), 'key_kind');
  assert.equal(await say('/api/v2/tools', bearer(app.token)), 'key_kind');
  assert.equal(await say('/api/v2/tools', {}), 'key_missing');
  assert.equal(await say('/api/v2/tools', bearer('ieum_' + '0'.repeat(80))), 'key_unknown');
  f.tick(61 * DAY);
  assert.equal(await say(url, bearer(app.token)), 'key_idle');
  assert.equal(await say('/api/v2/tools', bearer(work)), 'key_idle');
});

test('멈춘 키 알림 · 피클이 키 없이 들어온 뒤에는 옛 키 줄이 빠지고, 옛 키가 다시 오면 돌아온다', async (t) => {
  const f = setup(t), lost = { pickle: 'irp_' + '6'.repeat(40), muse: 'irp_' + '8'.repeat(40) };
  const stale = async (role = 'pickle') => (await rest(f, role)).stale.map((s) => s.retired_by);
  await pair(f, ['pickle', 'muse']);
  const old = await issue(f, 'pickle');
  await issue(f, 'pickle', (await rest(f, 'pickle')).app.revision);
  for (const _ of [1, 2]) for (const role of ['pickle', 'muse']) { f.tick(90); await check(f, role, lost[role], 'poll'); }
  f.tick(60); await check(f, 'pickle', old.token, 'poll');
  assert.deepEqual((await stale()).sort(), ['issue', 'lost']);
  // 전용 브라우저로 들어온다. 화면의 ‘연결 시험’ 한 번이면 된다
  const { ticket } = await f.api('/api/start', { role: 'pickle' });
  const asked = await post(f, '/role-api/request', { ticket }, { Origin: origin });
  const cookie = asked.headers.get('set-cookie').split(';')[0], { mark } = await asked.json();
  await f.api('/api/approve', { role: 'pickle', ticket, mark });
  assert.equal((await stale()).length, 2, '승인만으로는 들어온 것이 아니다');
  f.tick(30);
  assert.equal((await get(f, '/role-api/pickle/check', { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  assert.deepEqual(await stale(), []);
  assert.deepEqual(await stale('muse'), ['lost'], '다른 비서의 줄은 그대로');
  f.tick(90); await check(f, 'pickle', old.token, 'poll');
  assert.deepEqual(await stale(), ['issue']);
});

test('401 · 피클에게 직접 열면 막히는 주소를 권하지 않고, 비서마다 할 수 있는 일을 말한다', async (t) => {
  const f = setup(t), next = async (role) => (await (await check(f, role, 'irp_' + '7'.repeat(40))).json()).next;
  await pair(f, ['pickle']);
  const pickle = await next('pickle');
  assert.doesNotMatch(pickle, /role-api/);
  assert.ok(pickle.includes(origin + '/agent#automation'), pickle);
  assert.match(pickle, /‘연결 시험’을 누르세요[\s\S]*‘피클 고치기’/);
  assert.ok(pickle.includes(origin + '/room#connect-pickle-fix'), pickle);
  // 앱으로 쓰는 비서에게는 키보다 다시 연결이 쉽다
  for (const role of ['duet', 'gemini', 'grok']) {
    const text = await next(role);
    assert.match(text, /다시 연결/, role);
    assert.ok(text.includes(origin + '/room#connect-' + role + ' '), text);
  }
  assert.match(await next('dots'), /ChatGPT로만 쓰면 키는 필요 없습니다/);
  assert.ok((await next('muse')).includes(origin + '/room#operations-muse-key'));
});

test('401 · 피클 전용 브라우저 주소는 무엇이 빠졌는지 말한다', async (t) => {
  const f = setup(t);
  const app = await issue(f, 'pickle');
  for (const step of ['check', 'poll']) {
    const none = await get(f, '/role-api/pickle/' + step, {});
    assert.equal(none.status, 401);
    assert.match((await none.json()).error, /피클 전용 브라우저/);
    const keyed = await get(f, '/role-api/pickle/' + step, bearer(app.token));
    assert.equal(keyed.status, 401);
    assert.match((await keyed.json()).error, new RegExp('/api/v1/pickle/' + step));
  }
});

test('PC 연결 끊기 · 보고에 쓴 키가 어느 자리에 있든 멈추고, 모두 끊기는 두 자리와 기록을 모두 비운다', async (t) => {
  const f = setup(t);
  // 'ieum-connect key set'으로 앱 키를 PC에 직접 넣은 경우
  const manual = await issue(f, 'gemini');
  assert.equal((await report(f, manual.token, 'gemini')).status, 200);
  const off = await post(f, '/api/v1/device/disconnect', { device: 'a'.repeat(32), role: 'gemini' }, bearer(manual.token));
  assert.equal(off.status, 200);
  assert.equal((await (await check(f, 'gemini', manual.token)).json()).code, 'key_off');
  const app = await issue(f, 'dots');
  const pc = (await pair(f, ['dots'])).dots;
  await f.api('/api/lockdown', {});
  for (const k of [app.token, pc.token]) assert.equal((await check(f, 'dots', k)).status, 401);
  assert.equal((await tool(f, pc.mcp_key)).status, 401);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_role_key').get().n, 0);
});

const six = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
test('PC 연결 해제 · 다시 연결했거나 비서를 하나씩 연결한 PC도 그 PC의 조회 키와 연결 키가 모두 멈춘다', async (t) => {
  const f = setup(t);
  // 앱에 넣은 키는 PC를 끊어도 그대로다
  const app = await issue(f, 'pickle'), { key: work } = await f.api('/api/key', { role: 'pickle' });
  f.tick(60);
  let k = await pair(f, six, true, 'OFFICE');
  f.tick(60); await online(f, k.pickle.token, A, 'OFFICE', six);
  f.tick(DAY); k = await pair(f, six, true, 'OFFICE');
  f.tick(60); await online(f, k.pickle.token, A, 'OFFICE', six);
  await cut(f, A);
  for (const role of six) {
    const r = await check(f, role, k[role].token);
    assert.deepEqual([role, r.status, (await r.json()).code], [role, 401, 'key_off']);
    assert.equal((await tool(f, k[role].mcp_key)).status, 401, role + ' 연결 키');
  }
  assert.deepEqual([(await check(f, 'pickle', app.token)).status, (await tool(f, work)).status], [200, 200]);

  const g = setup(t);
  const dots = (await pair(g, ['dots'], true, 'OFFICE')).dots;
  g.tick(60); await online(g, dots.token, A, 'OFFICE', ['dots']);
  g.tick(600); const duet = (await pair(g, ['duet'], true, 'OFFICE')).duet;
  g.tick(60); await online(g, dots.token, A, 'OFFICE', ['dots', 'duet']);
  await cut(g, A, ['duet']);
  assert.deepEqual([(await check(g, 'dots', dots.token)).status, (await check(g, 'duet', duet.token)).status], [200, 401], '고른 비서만');
  assert.deepEqual([(await tool(g, dots.mcp_key)).status, (await tool(g, duet.mcp_key)).status], [200, 401]);
});

test('PC 연결 해제 · 다른 PC가 새로 받은 키와 해제를 누른 뒤 새로 받은 키는 그대로다', async (t) => {
  const f = setup(t);
  const a = await pair(f, ['dots', 'duet'], true, 'OFFICE');
  f.tick(60); await online(f, a.duet.token, A, 'OFFICE', ['dots', 'duet']);
  f.tick(600); const b = await pair(f, ['dots'], true, 'HOME');
  // 집 PC는 아직 보고 전이고, 회사 PC는 바뀐 줄 모르고 보고했다
  f.tick(30); await online(f, a.duet.token, A, 'OFFICE', ['dots', 'duet']);
  await f.api('/api/devicecommand', { device: A, type: 'disconnect' });
  f.tick(60); const fresh = (await pair(f, ['duet'], true, 'OFFICE')).duet;
  f.tick(700); await worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  for (const [role, k] of [['dots', b.dots], ['duet', fresh]])
    assert.deepEqual([role, (await check(f, role, k.token)).status, (await tool(f, k.mcp_key)).status], [role, 200, 200]);
  assert.equal((await check(f, 'duet', a.duet.token)).status, 401);
});

test('PC 연결 해제 · 앞 버전에서 연결한 PC도 보고에 쓰지 않은 비서의 키까지 멈추고, 앱에 넣은 옛 키는 남긴다', async (t) => {
  const f = setup(t);
  const k = legacyPair(f, ['pickle', 'duet', 'dots']);
  // 뮤즈: PC에서 쓰던 키를 앱 키로 새로 만든 상태. PC는 뮤즈가 끊겼다고 보고한다
  const museApp = legacyPair(f, ['muse']).muse;
  f.tick(60);
  const status = { pickle: { state: 'ok', text: '조회 중' }, duet: { state: 'ok', text: '조회 중' }, dots: { state: 'rest', text: '쉼' },
    muse: { state: 'error', text: "연결이 해제되었습니다 · '다시 연결'을 누르세요" } };
  await online(f, k.pickle.token, A, 'OFFICE', ['pickle', 'duet', 'muse', 'dots'], { status });
  await cut(f, A);
  for (const role of ['pickle', 'duet', 'dots'])
    assert.deepEqual([role, (await check(f, role, k[role].token)).status, (await tool(f, k[role].mcp_key)).status], [role, 401, 401]);
  assert.deepEqual([(await check(f, 'muse', museApp.token)).status, (await tool(f, museApp.mcp_key)).status], [200, 200]);
});

test('앞 버전에서 여러 비서를 연결한 PC · 다른 PC로 옮기면 보고에 쓰지 않은 비서의 옛 키도 멈추고, 앱 키를 만들어도 PC 키는 그대로다', async (t) => {
  const f = setup(t);
  const old = legacyPair(f, ['pickle', 'dots']);
  f.tick(60); await online(f, old.pickle.token, A, 'OFFICE', ['pickle', 'dots']);
  // PC 도구는 피클 키로만 보고하지만, 같은 순간에 만든 닷츠 키도 PC 것이다
  assert.equal((await rest(f, 'dots')).app, null);
  const app = await issue(f, 'dots'), { key: work } = await f.api('/api/key', { role: 'dots' });
  assert.deepEqual([(await check(f, 'dots', old.dots.token)).status, (await tool(f, old.dots.mcp_key)).status], [200, 200]);
  f.tick(60); const home = await pair(f, ['pickle', 'dots'], true, 'HOME');
  for (const role of ['pickle', 'dots']) {
    assert.deepEqual([role, (await check(f, role, old[role].token)).status, (await tool(f, old[role].mcp_key)).status], [role, 401, 401]);
    assert.deepEqual([role, (await check(f, role, home[role].token)).status, (await tool(f, home[role].mcp_key)).status], [role, 200, 200]);
  }
  assert.deepEqual([(await check(f, 'dots', app.token)).status, (await tool(f, work)).status], [200, 200]);
});

test('PC 연결 해제 · PC에서 꺼 둔 비서의 키도 함께 멈추고, 비서를 골라 끊으면 고른 비서만 멈춘다', async (t) => {
  const f = setup(t);
  let k = await pair(f, ['pickle', 'duet', 'dots'], true, 'OFFICE');
  f.tick(60); await online(f, k.pickle.token, A, 'OFFICE', ['pickle', 'duet', 'dots']);
  // PC 창에서 닷츠를 껐다. 키는 PC에 남아 있다
  f.tick(60); await online(f, k.pickle.token, A, 'OFFICE', ['pickle', 'duet']);
  await cut(f, A, ['duet']);
  const alive = async () => Object.fromEntries(await Promise.all(Object.entries(k).map(async ([role, v]) =>
    [role, [(await check(f, role, v.token)).status, (await tool(f, v.mcp_key)).status]])));
  assert.deepEqual(await alive(), { pickle: [200, 200], duet: [401, 401], dots: [200, 200] });
  // PC 도구를 새로 깔아 기기 번호가 바뀌었다(이름은 같다). 새 PC를 끊으면 꺼 둔 닷츠의 키까지 멈춘다
  f.tick(60); k = await pair(f, ['pickle', 'duet', 'dots'], true, 'OFFICE');
  f.tick(60); await online(f, k.pickle.token, B, 'OFFICE', ['pickle', 'duet']);
  await cut(f, A);
  assert.deepEqual(await alive(), { pickle: [200, 200], duet: [200, 200], dots: [200, 200] }, '옛 줄을 끊어도 새로 받은 키는 그대로');
  await cut(f, B);
  assert.deepEqual(await alive(), { pickle: [401, 401], duet: [401, 401], dots: [401, 401] });
});

test('PC에 직접 넣은 키 · 보고에 쓰지 않은 비서도 PC가 조회하면 그 PC의 키로 알아, 앱은 쉬고 끊으면 함께 멈춘다', async (t) => {
  const f = setup(t);
  // 'ieum-connect key set'으로 두 비서의 키를 PC에 직접 넣었다. 보고는 피클 키로만 온다
  const pickle = await issue(f, 'pickle'), muse = await issue(f, 'muse'), dots = await issue(f, 'dots');
  await f.api('/api/runnerset', { role: 'muse', runner: 'pc' });
  const ready = async () => (await f.api('/api/autorun', {})).runners.muse.pc_ready;
  await online(f, pickle.token, A, 'OFFICE', ['pickle', 'muse']);
  assert.equal((await check(f, 'muse', muse.token, 'poll')).status, 200);
  assert.equal(await ready(), false, '앱이 조회한 키는 PC의 것이 아니다');
  f.tick(300); assert.equal((await pcPoll(f, 'muse', muse.token)).status, 200);
  assert.equal(await ready(), true);
  assert.equal((await (await check(f, 'muse', muse.token, 'poll')).json()).resting, true);
  await cut(f, A);
  assert.deepEqual([(await check(f, 'pickle', pickle.token)).status, (await check(f, 'muse', muse.token)).status, (await check(f, 'dots', dots.token)).status], [401, 401, 200]);
  assert.equal(await ready(), false);
  // 앱과 PC에 같은 키를 넣어 쓰다 PC를 코드로 다시 연결하면 PC는 새 키를 쓴다. 그 뒤 PC를 끊어도 앱 키는 그대로다
  const h = setup(t), both = await issue(h, 'pickle'), shared = await issue(h, 'muse');
  await h.api('/api/runnerset', { role: 'muse', runner: 'pc' });
  await online(h, both.token, A, 'OFFICE', ['pickle', 'muse']);
  await pcPoll(h, 'muse', shared.token);
  h.tick(60); const again = await pair(h, ['pickle', 'muse'], true, 'OFFICE');
  h.tick(60); await online(h, again.pickle.token, A, 'OFFICE', ['pickle', 'muse']);
  assert.equal((await pcPoll(h, 'muse', again.muse.token)).status, 200);
  await cut(h, A);
  assert.equal((await check(h, 'muse', again.muse.token)).status, 401);
  const app = await check(h, 'muse', shared.token, 'poll');
  assert.deepEqual([app.status, (await app.json()).resting], [200, undefined], '앱 키는 살아 있고, 맡은 PC가 없으니 쉬지 않는다');
  // 앞 버전에서 연결 키 없이 하나만 따로 연결한 비서도 같다. 다른 PC로 옮기면 멈춘다
  const g = setup(t), old = legacyPair(g, ['pickle']).pickle, alone = 'irp_' + randomBytes(20).toString('hex');
  g.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)').run(owner, 'dots', sha(alone), 'f'.repeat(40), T0 - 90);
  g.tick(60); await online(g, old.token, A, 'OFFICE', ['pickle', 'dots']);
  await pcPoll(g, 'dots', alone);
  const home = (await pair(g, ['dots'], true, 'HOME')).dots;
  assert.deepEqual([(await pcPoll(g, 'dots', alone)).status, (await pcPoll(g, 'dots', home.token)).status], [401, 200]);
});

test('PC 창에서 연결 끊기 · 그 비서의 PC 연결 키도 함께 멈추고 앱 키는 그대로다', async (t) => {
  const f = setup(t);
  const { key: app } = await f.api('/api/key', { role: 'duet' });
  f.tick(60);
  const k = await pair(f, ['duet', 'dots'], true, 'OFFICE');
  await online(f, k.duet.token, A, 'OFFICE', ['duet', 'dots']);
  assert.equal((await post(f, '/api/v1/device/disconnect', { device: A, role: 'duet' }, bearer(k.duet.token))).status, 200);
  assert.deepEqual([(await tool(f, k.duet.mcp_key)).status, (await tool(f, k.dots.mcp_key)).status, (await tool(f, app)).status], [401, 200, 200]);
  // 조회 키만 다시 받은 PC: 앞서 받은 연결 키도 그 PC의 것이다
  f.tick(60);
  const again = (await pair(f, ['dots'], false, 'OFFICE')).dots;
  assert.equal((await post(f, '/api/v1/device/disconnect', { device: A, role: 'dots' }, bearer(again.token))).status, 200);
  assert.equal((await tool(f, k.dots.mcp_key)).status, 401);
  // 앞 버전에서 연결한 PC
  const old = legacyPair(f, ['muse']).muse;
  await online(f, old.token, B, 'HOME', ['muse']);
  assert.equal((await post(f, '/api/v1/device/disconnect', { device: B, role: 'muse' }, bearer(old.token))).status, 200);
  assert.equal((await tool(f, old.mcp_key)).status, 401);
});

test('PC 연결 승인 전 · 같은 비서를 맡고 있어 연결이 끊길 다른 PC를 알려 주고, 같은 PC의 다시 연결에는 알리지 않는다', async (t) => {
  const f = setup(t);
  const replaces = async (roles, host) => {
    const s = await (await post(f, '/api/v1/pair/start', { roles, mcp: true, host })).json();
    const out = await f.api('/api/pairpeek', { code: s.code });
    f.tick(601);
    return out.replaces;
  };
  assert.deepEqual(await replaces(['pickle'], 'OFFICE'), [], '맡은 PC가 없음');
  const a = await pair(f, ['pickle', 'dots'], true, 'OFFICE');
  await online(f, a.pickle.token, A, 'OFFICE', ['pickle', 'dots']);
  await issue(f, 'muse'); // 앱에 넣은 키는 PC를 연결해도 끊기지 않는다
  assert.deepEqual(await replaces(['pickle', 'duet', 'muse', 'dots'], 'HOME'), [{ role: 'pickle', host: 'OFFICE' }, { role: 'dots', host: 'OFFICE' }]);
  assert.deepEqual(await replaces(['pickle', 'dots'], 'OFFICE'), []);
  await cut(f, A);
  assert.deepEqual(await replaces(['pickle'], 'HOME'), [], '이미 끊은 PC');
  // 앞 버전의 키: PC 것이면 알리고, 앱 키일 수 있어 끊지 않고 남겨 두는 키는 끊긴다고 하지 않는다
  const g = setup(t), old = legacyPair(g, ['pickle', 'dots']), alone = 'irp_' + randomBytes(20).toString('hex');
  g.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)').run(owner, 'grok', sha(alone), 'f'.repeat(40), T0 - 90);
  g.tick(60); await online(g, old.pickle.token, A, 'OFFICE', ['pickle', 'dots', 'grok']);
  const s = await (await post(g, '/api/v1/pair/start', { roles: ['pickle', 'dots', 'grok'], mcp: true, host: 'HOME' })).json();
  assert.deepEqual((await g.api('/api/pairpeek', { code: s.code })).replaces, [{ role: 'pickle', host: 'OFFICE' }, { role: 'dots', host: 'OFFICE' }]);
  await pair(g, ['pickle', 'dots', 'grok'], true, 'HOME');
  assert.deepEqual([(await check(g, 'dots', old.dots.token)).status, (await check(g, 'grok', alone)).status], [401, 200]);
});

test('키 수명 · PC를 일시 중지해 두어도 보고하는 동안에는 그 PC의 키가 살아 있고, 다른 키는 늘리지 않는다', async (t) => {
  const f = setup(t);
  const { key: app } = await f.api('/api/key', { role: 'dots' });
  const other = await pair(f, ['muse'], true, 'HOME');
  await online(f, other.muse.token, B, 'HOME', ['muse']);
  const k = await pair(f, ['pickle', 'dots', 'gemini'], true, 'OFFICE');
  await online(f, k.pickle.token, A, 'OFFICE', ['pickle', 'dots']);
  for (let day = 0; day < 61; day++) {
    f.tick(DAY);
    assert.equal((await online(f, k.pickle.token, A, 'OFFICE', ['pickle', 'dots'], { paused: true }))[0], 200, day + '일째');
  }
  await f.api('/api/devicecommand', { device: A, type: 'resume' });
  assert.deepEqual((await online(f, k.pickle.token, A, 'OFFICE', ['pickle', 'dots'], { paused: true }))[1].commands.map((c) => c.type), ['resume']);
  for (const role of ['pickle', 'dots'])
    assert.deepEqual([(await check(f, role, k[role].token)).status, (await tool(f, k[role].mcp_key)).status], [200, 200], role);
  assert.equal((await tool(f, app)).status, 401, '쓰지 않은 앱 키는 만료');
  assert.deepEqual([(await check(f, 'gemini', k.gemini.token)).status, (await tool(f, k.gemini.mcp_key)).status], [401, 401], 'PC에서 꺼 둔 비서의 키는 만료');
  assert.deepEqual([(await check(f, 'muse', other.muse.token)).status, (await tool(f, other.muse.mcp_key)).status], [401, 401], '보고가 없던 PC의 키는 만료');
  // 만료된 뒤의 보고로는 되살아나지 않는다
  assert.equal((await online(f, other.muse.token, B, 'HOME', ['muse']))[0], 401);
});

test('키 수명 · PC가 조회만 해도 그 PC의 연결 키가 함께 살아 있고, 앱 키와 앱 조회는 늘리지 않는다', async (t) => {
  const f = setup(t);
  const { key: app } = await f.api('/api/key', { role: 'gemini' });
  const old = legacyPair(f, ['grok']).grok;
  const muse = await issue(f, 'muse'), { key: museWork } = await f.api('/api/key', { role: 'muse' });
  const k = (await pair(f, ['gemini'], true, 'OFFICE')).gemini;
  for (let day = 0; day < 61; day++) {
    f.tick(DAY);
    for (const r of [await pcPoll(f, 'gemini', k.token), await pcPoll(f, 'grok', old.token), await check(f, 'muse', muse.token, 'poll')]) assert.equal(r.status, 200);
  }
  const { mcp_expires } = (await f.api('/api/connections', {})).agents.find((a) => a.role === 'gemini');
  assert.ok(mcp_expires > f.now() + 50 * DAY, '화면의 만료 시각도 같은 기준');
  assert.deepEqual([(await tool(f, k.mcp_key)).status, (await tool(f, old.mcp_key)).status], [200, 200]);
  assert.deepEqual([(await tool(f, app)).status, (await tool(f, museWork)).status], [401, 401]);
});

test('비서 전용 브라우저의 로그인 코드는 PC를 연결해도 그대로 쓸 수 있다', async (t) => {
  const f = setup(t);
  const { code } = await f.api('/api/invite', { role: 'pickle' });
  await pair(f, ['pickle'], true, 'OFFICE');
  const login = await post(f, '/role-api/login', { code }, { Origin: origin });
  assert.equal(login.status, 200);
});

test('API 목록 · 비서를 고르지 않아도 닷츠의 앱 연결 도구까지 모두 나온다', async (t) => {
  const f = setup(t);
  const names = async (qs) => Object.keys((await (await get(f, '/api/v2/openapi.json' + qs, {})).json()).paths);
  const all = await names(''), dots = await names('?role=dots');
  assert.deepEqual(dots.filter((p) => !all.includes(p)), []);
  const keyed = await names('?auth=key'), dotsKeyed = await names('?role=dots&auth=key');
  assert.ok(keyed.length < all.length);
  assert.deepEqual(dotsKeyed.filter((p) => !keyed.includes(p)), []);
});

test('앞 버전에서 연결한 PC · 오래 조회만 한 뒤 앱의 연결 키를 만들어도 PC 연결 키는 계속 된다', async (t) => {
  const f = setup(t), old = legacyPair(f, ['duet']).duet;
  const poll = async (days) => { for (let day = 0; day < days; day++) { f.tick(DAY); assert.equal((await pcPoll(f, 'duet', old.token)).status, 200); } };
  await poll(70);
  assert.equal((await tool(f, old.mcp_key)).status, 200);
  await poll(70);
  const { key } = await f.api('/api/key', { role: 'duet' });
  assert.deepEqual([(await tool(f, old.mcp_key)).status, (await tool(f, key)).status], [200, 200]);
});
