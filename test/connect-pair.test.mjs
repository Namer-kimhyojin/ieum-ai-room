// PC 연결 도구 코드 연결: 클립보드 없이 소유자가 확인 코드를 입력하면 조회 키가 PC로 한 번만 전달된다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, origin, owner, worker } from './project-fixture.mjs';

const post = (f, url, body) => worker.fetch(new Request(origin + url, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), f.env);
const start = async (f, body) => {
  const r = await post(f, '/api/v1/pair/start', body);
  assert.equal(r.status, 200);
  return r.json();
};
const pick = async (f, device) => (await post(f, '/api/v1/pair/poll', { device })).json();
const poll = (f, role, token) =>
  worker.fetch(new Request(origin + '/api/v1/' + role + '/check', { headers: { Authorization: 'Bearer ' + token } }), f.env);
const bridge = (f, key) => f.request('/bridge',
  { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_status', arguments: {} } },
  { Authorization: 'Bearer ' + key });
async function bridgeRole(f, key) {
  const r = await bridge(f, key);
  if (r.status !== 200) return r.status;
  const { result } = await r.json();
  assert.ok(!result.isError);
  return (result.structuredContent ?? JSON.parse(result.content[0].text)).role;
}
const rows = (f) => f.sql.prepare('SELECT count(*) AS n FROM ieum_connect_pair').get().n;

test('코드 연결 · 소유자가 코드를 입력하면 PC가 새 조회 키를 한 번만 받고, 그 키로 조회한다', async (t) => {
  const f = fixture(t);
  assert.equal((await post(f, '/api/v1/pair/start', { role: 'owner' })).status, 400);
  const start = await (await post(f, '/api/v1/pair/start', { role: 'dots' })).json();
  assert.match(start.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.match(start.device, /^[a-f0-9]{80}$/);
  assert.deepEqual(start.roles, ['dots']);
  assert.equal(start.mcp, false);
  assert.deepEqual(await (await post(f, '/api/v1/pair/poll', { device: start.device })).json(), { status: 'pending' });
  // 틀린 코드는 거절하고, 소유자만 승인할 수 있다.
  await f.denied('/api/pairconnect', { code: 'ZZZZ-ZZZZ' }, account(owner), 404);
  const ok = await f.api('/api/pairconnect', { code: start.code.toLowerCase().replace('-', ' ') });
  assert.deepEqual(ok, { ok: true, role: 'dots', roles: ['dots'], mcp: false });
  await f.denied('/api/pairconnect', { code: start.code }, account(owner), 404);
  const got = await (await post(f, '/api/v1/pair/poll', { device: start.device })).json();
  assert.equal(got.status, 'approved');
  assert.match(got.token, /^irp_[a-f0-9]{40}$/);
  assert.deepEqual(got.keys, [{ role: 'dots', token: got.token }]);
  // 두 번째 수령은 불가.
  assert.equal((await post(f, '/api/v1/pair/poll', { device: start.device })).status, 404);
  const poll = await worker.fetch(new Request(origin + '/api/v1/dots/check', { headers: { Authorization: 'Bearer ' + got.token } }), f.env);
  assert.equal(poll.status, 200);
  assert.equal((await poll.json()).role, 'dots');
  // 다시 연결하면 이전 키는 무효가 된다.
  const again = await (await post(f, '/api/v1/pair/start', { role: 'dots' })).json();
  await f.api('/api/pairconnect', { code: again.code });
  const token2 = (await (await post(f, '/api/v1/pair/poll', { device: again.device })).json()).token;
  const old = await worker.fetch(new Request(origin + '/api/v1/dots/check', { headers: { Authorization: 'Bearer ' + got.token } }), f.env);
  assert.equal(old.status, 401);
  assert.notEqual(token2, got.token);
});

test('마법사 연결 · 코드 하나로 여러 역할의 조회 키와 MCP 키를 한 번에 받는다', async (t) => {
  const f = fixture(t);
  // 앱에서 쓰던 닷츠·피클 MCP 키는 PC를 연결해도 그대로다.
  const { key: oldDots } = await f.api('/api/key', { role: 'dots' });
  const { key: pickleKey } = await f.api('/api/key', { role: 'pickle' });
  assert.equal(await bridgeRole(f, oldDots), 'dots');
  const s = await start(f, { roles: ['dots', 'duet', 'dots'], mcp: true, host: 'DESKTOP-ABC' });
  assert.deepEqual(s.roles, ['duet', 'dots']);
  assert.equal(s.mcp, true);
  assert.equal(s.expires_in, 600);
  assert.equal(new URL(s.approve).hash, '#operations-pc-' + s.code.replace('-', ''));
  // 승인 전 미리보기: 무엇을 연결하는지 보여 주고 아무것도 발급하지 않는다.
  const peek = await f.api('/api/pairpeek', { code: s.code });
  assert.deepEqual([peek.roles, peek.mcp, peek.host], [['duet', 'dots'], true, 'DESKTOP-ABC']);
  assert.ok(Number.isInteger(peek.created));
  assert.deepEqual(await pick(f, s.device), { status: 'pending' });
  await f.denied('/api/pairpeek', { code: 'ZZZZ-ZZZZ' }, account(owner), 404);
  await f.denied('/api/pairpeek', { code: s.code, mcp: true }, account(owner), 400);
  await f.denied('/api/pairconnect', { code: s.code, mcp: 'yes' }, account(owner), 400);
  const ok = await f.api('/api/pairconnect', { code: s.code, mcp: true });
  assert.deepEqual(ok, { ok: true, role: 'duet', roles: ['duet', 'dots'], mcp: true });
  await f.denied('/api/pairpeek', { code: s.code }, account(owner), 404);
  const got = await pick(f, s.device);
  assert.equal(got.status, 'approved');
  assert.deepEqual(got.keys.map((k) => k.role), ['duet', 'dots']);
  for (const k of got.keys) {
    assert.match(k.token, /^irp_[a-f0-9]{40}$/);
    assert.match(k.mcp_key, /^ieum_[a-f0-9]{80}$/);
    // 조회 키는 자기 역할에만, MCP 키는 자기 역할로만 통한다.
    assert.equal((await poll(f, k.role, k.token)).status, 200);
    assert.equal((await poll(f, k.role === 'dots' ? 'duet' : 'dots', k.token)).status, 401);
    assert.equal(await bridgeRole(f, k.mcp_key), k.role);
  }
  assert.equal([got.role, got.token].join(), [got.keys[0].role, got.keys[0].token].join());
  assert.equal(await bridgeRole(f, oldDots), 'dots', '앱에서 쓰던 키는 끊지 않는다');
  assert.equal(await bridgeRole(f, pickleKey), 'pickle');
  // 평문 키는 수령과 함께 사라지고, 재수령은 불가.
  assert.equal(rows(f), 0);
  assert.equal((await post(f, '/api/v1/pair/poll', { device: s.device })).status, 404);
  assert.equal(JSON.stringify(got).includes(oldDots), false);
});

test('마법사 연결 · MCP 키는 PC가 요청하고 소유자도 허용할 때만 발급한다', async (t) => {
  const f = fixture(t);
  const { key: dotsKey } = await f.api('/api/key', { role: 'dots' });
  // PC가 요청했지만 소유자가 체크를 해제: 조회 키만, 기존 MCP 키 유지.
  const a = await start(f, { roles: ['dots'], mcp: true });
  assert.equal((await f.api('/api/pairconnect', { code: a.code, mcp: false })).mcp, false);
  const ga = await pick(f, a.device);
  assert.deepEqual(Object.keys(ga.keys[0]).sort(), ['role', 'token']);
  assert.equal(await bridgeRole(f, dotsKey), 'dots');
  // PC가 요청하지 않음: 소유자가 true를 보내도 MCP 키 없음.
  const b = await start(f, { roles: ['pickle', 'muse'], host: '' });
  assert.equal((await f.api('/api/pairpeek', { code: b.code })).host, '');
  assert.equal((await f.api('/api/pairconnect', { code: b.code, mcp: true })).mcp, false);
  const gb = await pick(f, b.device);
  assert.deepEqual(gb.keys.map((k) => [k.role, 'mcp_key' in k]), [['pickle', false], ['muse', false]]);
  assert.equal(await bridgeRole(f, dotsKey), 'dots');
});

test('마법사 연결 · 잘못된 요청, 만료, 대기 한도', async (t) => {
  const f = fixture(t);
  const bad = [
    {}, { roles: [] }, { roles: ['owner'] }, { roles: 'dots' }, { roles: ['dots'], mcp: 'yes' },
    { roles: ['dots'], host: 'x'.repeat(65) }, { roles: ['dots'], extra: 1 }, { role: 'dots', roles: ['dots'] },
    { roles: ['dots', 'dots', 'dots', 'dots', 'dots', 'dots', 'dots'] }, { role: 'dots', mcp: true },
    { roles: ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok', 'owner'] },
  ];
  for (const body of bad) assert.equal((await post(f, '/api/v1/pair/start', body)).status, 400, JSON.stringify(body));
  // 제어 문자는 지우고 표시만 한다.
  const named = await start(f, { roles: ['muse'], host: ' PC\u0007-01\n ' });
  assert.equal((await f.api('/api/pairpeek', { code: named.code })).host, 'PC-01');
  // 승인했어도 PC가 10분 안에 받아 가지 않으면 평문 키와 함께 삭제.
  const s = await start(f, { roles: ['dots'], mcp: true });
  await f.api('/api/pairconnect', { code: s.code, mcp: true });
  f.sql.prepare('UPDATE ieum_connect_pair SET created=created-601').run();
  assert.equal((await post(f, '/api/v1/pair/poll', { device: s.device })).status, 404);
  assert.equal(rows(f), 0);
  const late = await start(f, { roles: ['pickle'] });
  f.sql.prepare('UPDATE ieum_connect_pair SET created=created-601').run();
  await f.denied('/api/pairpeek', { code: late.code }, account(owner), 404);
  await f.denied('/api/pairconnect', { code: late.code }, account(owner), 404);
  assert.deepEqual(await (await post(f, '/api/v1/pair/poll', { device: late.device })).json(), { status: 'expired' });
  // 대기 요청은 20건까지.
  for (let i = 0; i < 20; i++) await start(f, { roles: ['dots'] });
  assert.equal((await post(f, '/api/v1/pair/start', { roles: ['dots'] })).status, 429);
  assert.equal((await post(f, '/api/v1/pair/start', { role: 'dots' })).status, 429);
});

test('마법사 연결 · 승인해도 D1에 평문 키가 없고, 아무도 받아 가지 않으면 5분 cron이 요청을 지운다', async (t) => {
  const f = fixture(t);
  const old = await start(f, { roles: ['dots', 'duet'], mcp: true });
  await f.api('/api/pairconnect', { code: old.code, mcp: true });
  const fresh = await start(f, { roles: ['muse'] });
  // 승인은 표시만: 키는 PC가 받아 갈 때 만들어지고, D1에는 해시만 남는다.
  const plain = () => JSON.stringify(f.sql.prepare('SELECT * FROM ieum_connect_pair').all());
  assert.doesNotMatch(plain(), /irp_|ieum_[a-f0-9]/);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_rest_poll').get().n, 0);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_connect_pair WHERE approved IS NOT NULL AND token IS NULL AND issued IS NULL').get().n, 1);
  f.sql.prepare("UPDATE ieum_connect_pair SET created=created-601 WHERE code=?").run(old.code);
  await worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  // 만료된 승인 요청만 사라지고, 아직 유효한 요청은 남는다.
  assert.deepEqual(f.sql.prepare('SELECT code,token,issued FROM ieum_connect_pair').all().map((r) => ({ ...r })),
    [{ code: fresh.code, token: null, issued: null }]);
  assert.equal((await post(f, '/api/v1/pair/poll', { device: old.device })).status, 404);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_rest_poll').get().n, 0);
});

test('마법사 연결 · PC가 받아 가는 순간에만 키를 만들고, D1에는 해시만 남긴다', async (t) => {
  const f = fixture(t);
  const s = await start(f, { roles: ['pickle', 'dots'], mcp: true });
  await f.api('/api/pairconnect', { code: s.code, roles: ['pickle', 'dots'], mcp: true });
  const got = await pick(f, s.device);
  assert.equal(got.keys.length, 2);
  const dump = JSON.stringify([
    f.sql.prepare('SELECT * FROM ieum_rest_poll').all(),
    f.sql.prepare('SELECT * FROM ieum_link').all(),
    f.sql.prepare('SELECT * FROM ieum_connect_pair').all(),
    f.sql.prepare('SELECT * FROM ieum_security_log').all(),
  ]);
  for (const k of got.keys) {
    assert.equal(dump.includes(k.token), false);
    assert.equal(dump.includes(k.mcp_key), false);
    assert.equal((await poll(f, k.role, k.token)).status, 200);
  }
  assert.equal(rows(f), 0);
});

test('마법사 연결 · 키를 받아 가는 도중 실패하면 어느 역할의 키도 바뀌지 않고 PC가 다시 받아 갈 수 있다', async (t) => {
  const f = fixture(t);
  const { key: pickleKey } = await f.api('/api/key', { role: 'pickle' });
  const { key: duetKey } = await f.api('/api/key', { role: 'duet' });
  const s = await start(f, { roles: ['pickle', 'duet', 'muse', 'dots'], mcp: true });
  assert.deepEqual((await f.api('/api/pairconnect', { code: s.code, roles: ['pickle', 'duet', 'muse', 'dots'], mcp: true })).roles,
    ['pickle', 'duet', 'muse', 'dots']);
  // 세 번째 역할(뮤즈)에서 D1 쓰기가 실패하는 상황.
  f.sql.exec(`CREATE TRIGGER pair_fail BEFORE INSERT ON ieum_rest_poll WHEN NEW.role='muse'
    BEGIN SELECT RAISE(ABORT, 'simulated D1 failure'); END`);
  const failed = await post(f, '/api/v1/pair/poll', { device: s.device });
  assert.ok(failed.status >= 500, String(failed.status));
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_rest_poll').get().n, 0);
  assert.equal(await bridgeRole(f, pickleKey), 'pickle');
  assert.equal(await bridgeRole(f, duetKey), 'duet');
  assert.deepEqual({ ...f.sql.prepare('SELECT token,issued FROM ieum_connect_pair').get() }, { token: null, issued: null });
  // 원인이 사라지면 PC가 다시 받아 가고, 앱에서 쓰던 키는 그대로다.
  f.sql.exec('DROP TRIGGER pair_fail');
  const got = await pick(f, s.device);
  assert.equal(got.keys.length, 4);
  for (const k of got.keys) assert.equal(await bridgeRole(f, k.mcp_key), k.role);
  assert.equal(await bridgeRole(f, pickleKey), 'pickle');
});

test('마법사 연결 · 같은 코드를 동시에 두 번 승인해도 키는 한 번만 교체된다', async (t) => {
  const f = fixture(t);
  const s = await start(f, { roles: ['dots'], mcp: true });
  const results = await Promise.all([1, 2].map(() => f.request('/api/pairconnect', { code: s.code, mcp: true })));
  const codes = results.map((r) => r.status).sort();
  assert.equal(codes[0], 200);
  assert.ok([404, 409].includes(codes[1]), String(codes[1]));
  const got = await pick(f, s.device);
  assert.equal((await poll(f, 'dots', got.token)).status, 200);
  assert.equal(await bridgeRole(f, got.keys[0].mcp_key), 'dots');
});

// --- 승인 화면 강화: 요청 위치, 부분 승인, 요청 수 제한 ---
const sendAs = (f, url, body, { ip, country, owner: who } = {}) => {
  const req = new Request(origin + url, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', ...(ip ? { 'cf-connecting-ip': ip } : {}), ...(who ? account(who) : {}) },
    body: JSON.stringify(body),
  });
  if (country) Object.defineProperty(req, 'cf', { value: { country, asn: 7922, asOrganization: 'Example Cable' } });
  return worker.fetch(req, f.env);
};

test('피싱 방지 · 요청 위치와 지금 브라우저 국가가 다르면 알려 주고, 원본 IP는 남기지 않는다', async (t) => {
  const f = fixture(t);
  const s = await (await sendAs(f, '/api/v1/pair/start', { roles: ['pickle', 'dots'], host: 'SUPPORT-PC' }, { ip: '203.0.113.7', country: 'US' })).json();
  const peek = await (await sendAs(f, '/api/pairpeek', { code: s.code }, { owner, country: 'KR' })).json();
  assert.deepEqual(peek.from, { country: 'US', org: 'Example Cable', asn: 7922, at: peek.created });
  assert.deepEqual(peek.here, { country: 'KR' });
  assert.equal(peek.country_mismatch, true);
  assert.equal(peek.host, 'SUPPORT-PC');
  // 같은 나라면 경고 없음, 국가를 모르면 비교하지 않음.
  assert.equal((await (await sendAs(f, '/api/pairpeek', { code: s.code }, { owner, country: 'US' })).json()).country_mismatch, false);
  assert.equal((await f.api('/api/pairpeek', { code: s.code })).country_mismatch, false);
  const row = f.sql.prepare('SELECT * FROM ieum_connect_pair').get();
  assert.match(row.ip_hash, /^[a-f0-9]{16}$/);
  assert.equal(JSON.stringify(row).includes('203.0.113.7'), false);
  // 승인 기록에는 역할과 요청 국가만 남는다.
  await f.api('/api/pairconnect', { code: s.code, roles: ['dots'] });
  const log = f.sql.prepare("SELECT detail FROM ieum_security_log WHERE event='pair_approve'").get();
  assert.deepEqual(JSON.parse(log.detail), { roles: ['dots'], mcp: false, request_country: 'US' });
});

test('피싱 방지 · 소유자가 고른 역할만 연결하고, 요청에 없던 역할은 받지 않는다', async (t) => {
  const f = fixture(t);
  const s = await start(f, { roles: ['pickle', 'muse', 'dots'], mcp: true });
  for (const roles of [[], ['duet'], ['pickle', 'owner'], 'dots', ['dots', 'dots', 'dots', 'dots', 'dots', 'dots']])
    await f.denied('/api/pairconnect', { code: s.code, roles }, account(owner), 400);
  const ok = await f.api('/api/pairconnect', { code: s.code, roles: ['dots', 'muse'], mcp: false });
  assert.deepEqual(ok, { ok: true, role: 'muse', roles: ['muse', 'dots'], mcp: false });
  const got = await pick(f, s.device);
  assert.deepEqual(got.keys.map((k) => [k.role, 'mcp_key' in k]), [['muse', false], ['dots', false]]);
  // 피클은 체크하지 않았으므로 키가 없다.
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_rest_poll WHERE role='pickle'").get().n, 0);
  assert.deepEqual(f.sql.prepare('SELECT role FROM ieum_rest_poll ORDER BY role').all().map((r) => r.role), ['dots', 'muse']);
});

test('요청 수 제한 · 같은 네트워크는 10분에 5건까지, 다른 네트워크는 영향 없음', async (t) => {
  const f = fixture(t);
  const ask = (ip) => sendAs(f, '/api/v1/pair/start', { roles: ['dots'] }, { ip });
  for (let i = 0; i < 5; i++) assert.equal((await ask('198.51.100.1')).status, 200);
  const blocked = await ask('198.51.100.1');
  assert.equal(blocked.status, 429);
  assert.match((await blocked.json()).error, /네트워크/);
  assert.equal((await ask('198.51.100.2')).status, 200);
  // 10분이 지나면 다시 가능.
  f.sql.prepare('UPDATE ieum_connect_pair SET created=created-601').run();
  assert.equal((await ask('198.51.100.1')).status, 200);
});

test('요청 수 제한 · IPv6는 /64 대역 단위로 센다(주소만 바꿔서 우회 불가)', async (t) => {
  const f = fixture(t);
  const ask = (ip) => sendAs(f, '/api/v1/pair/start', { roles: ['dots'] }, { ip });
  // 같은 /64 안에서 주소를 바꿔도(표기 방식이 달라도) 같은 네트워크다.
  const same = ['2001:db8:1:2::1', '2001:db8:1:2::2', '2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', '2001:DB8:1:2:ffff::9', '2001:db8:1:2:1:2:3:4'];
  for (const ip of same) assert.equal((await ask(ip)).status, 200, ip);
  assert.equal((await ask('2001:db8:1:2::abcd')).status, 429);
  // 다른 /64는 영향 없음.
  assert.equal((await ask('2001:db8:1:3::1')).status, 200);
  // IPv4-mapped 주소는 IPv4 주소와 같은 네트워크다.
  for (let i = 0; i < 5; i++) assert.equal((await ask('198.51.100.7')).status, 200);
  assert.equal((await ask('::ffff:198.51.100.7')).status, 429);
  const hashes = new Set(f.sql.prepare('SELECT ip_hash FROM ieum_connect_pair').all().map((r) => r.ip_hash));
  assert.equal(hashes.size, 3);
  assert.equal(JSON.stringify(f.sql.prepare('SELECT * FROM ieum_connect_pair').all()).includes('2001:db8'), false);
});

test('제미나이 · PC 연결 코드 하나로 여러 비서 키를 받고, 꺼 두면 조회가 role_off로 거절된다', async (t) => {
  const f = fixture(t);
  const s = await start(f, { roles: ['gemini', 'pickle', 'duet', 'muse', 'dots'], mcp: true, host: 'PC-5' });
  assert.deepEqual(s.roles, ['pickle', 'duet', 'muse', 'dots', 'gemini']);
  const ok = await f.api('/api/pairconnect', { code: s.code, roles: ['duet', 'gemini'], mcp: true });
  assert.deepEqual(ok.roles, ['duet', 'gemini']);
  const got = await pick(f, s.device);
  assert.deepEqual(got.keys.map((k) => k.role), ['duet', 'gemini']);
  const g = got.keys.find((k) => k.role === 'gemini');
  const r = await poll(f, 'gemini', g.token);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).role, 'gemini');
  assert.equal(await bridgeRole(f, g.mcp_key), 'gemini');
  await f.api('/api/roleswitch', { action: 'set', role: 'gemini', enabled: false });
  const off = await poll(f, 'gemini', g.token);
  assert.equal(off.status, 403);
  assert.equal((await off.json()).role_off, true);
});

test('그록 · PC 연결 코드 하나로 여섯 비서 키를 받고 그록 조회·MCP가 그록 역할로 동작한다', async (t) => {
  const f = fixture(t);
  const all = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  const s = await start(f, { roles: [...all].reverse(), mcp: true, host: 'PC-6' });
  assert.deepEqual(s.roles, all);
  const ok = await f.api('/api/pairconnect', { code: s.code, roles: ['duet', 'grok'], mcp: true });
  assert.deepEqual(ok.roles, ['duet', 'grok']);
  const got = await pick(f, s.device);
  const g = got.keys.find((k) => k.role === 'grok');
  assert.ok(g?.token && g?.mcp_key);
  const r = await poll(f, 'grok', g.token);
  assert.equal(r.status, 200);
  assert.equal((await r.json()).role, 'grok');
  assert.equal(await bridgeRole(f, g.mcp_key), 'grok');
  // 여섯을 모두 체크해도 승인된다
  const six = await start(f, { roles: all, mcp: true, host: 'PC-6' });
  assert.deepEqual((await f.api('/api/pairconnect', { code: six.code, roles: all, mcp: true })).roles, all);
});
