// 비서별 실행 방식(앱·서버·PC 중 하나): 고른 방식만 일을 받고, 간격은 협업실과 PC 창이 같은 값을 쓴다.
// 외부 호출은 가짜 fetch·가짜 AI만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { account, fixture, origin, owner, sha, worker } from './project-fixture.mjs';

const hex = (n) => randomBytes(n).toString('hex');
const PC = { 'User-Agent': 'ieum-connect/0.7.0' };
function setup(t) {
  const f = fixture(t);
  const send = (path, { key, body, headers = {} } = {}) => worker.fetch(new Request(origin + path, {
    method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + key, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body && JSON.stringify(body),
  }), f.env);
  const issue = async (role) => (await f.api('/api/rest', { action: 'issue', role, revision: null })).token;
  const poll = async (role, key, headers) => (await send('/api/v1/' + role + '/poll', { key, headers })).json();
  const job = (roles) => f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 자료', roles });
  const polls = (role) => f.sql.prepare("SELECT polls FROM ieum_role_key WHERE kind='rest' AND retired_at IS NULL AND owner=? AND role=?").get(owner, role).polls;
  const report = async (key, roles, extra = {}) => {
    const r = await send('/api/v1/device/report', { key, body: { device: 'a'.repeat(32), host: 'PC', version: '0.7.0', roles, cli: {}, paused: false, runs: [], acked: [], ...extra } });
    assert.equal(r.status, 200);
    return r.json();
  };
  return { ...f, send, issue, poll, job, polls, report };
}

test('실행 방식 · 고르기 전에는 모두 허용하고, 고른 뒤에는 그 방식의 조회만 일을 받는다', async (t) => {
  const f = setup(t);
  const key = await f.issue('muse');
  await f.job(['muse']);
  await f.report(key, ['muse']);
  assert.equal((await f.poll('muse', key)).needs_attention, true);
  assert.equal((await f.poll('muse', key, PC)).needs_attention, true);

  // PC가 맡으면 앱 예약의 같은 키 조회는 '할 일 없음'이고 정기 조회로 세지 않는다.
  await f.api('/api/runnerset', { role: 'muse', runner: 'pc' });
  const before = f.polls('muse');
  const app = await f.poll('muse', key);
  assert.deepEqual([app.needs_attention, app.resting, app.runner, app.next], [false, true, 'pc', null]);
  assert.match(app.note, /PC 연결 도구로 실행하도록 정했습니다/);
  assert.equal(f.polls('muse'), before);
  const pc = await f.poll('muse', key, PC);
  assert.deepEqual([pc.needs_attention, pc.resting, pc.runner], [true, undefined, 'pc']);
  assert.equal(f.polls('muse'), before + 1);

  // 앱으로 바꾸면 반대가 된다. 연결 시험(check)은 어느 방식에서든 된다.
  await f.api('/api/runnerset', { role: 'muse', runner: 'app' });
  assert.equal((await f.poll('muse', key, PC)).resting, true);
  assert.equal((await f.poll('muse', key)).needs_attention, true);
  assert.equal((await (await f.send('/api/v1/muse/check', { key, headers: PC })).json()).resting, undefined);
});

test('실행 방식 · 잘못된 값과 쓸 수 없는 서버 방식은 저장하지 않고 이유를 알려 준다', async (t) => {
  const f = setup(t);
  for (const bad of [{ role: 'muse' }, { role: 'owner', runner: 'pc' }, { role: 'muse', runner: 'x' }, { role: 'muse', pc_interval: 7 }, { role: 'muse', server_interval: 900 }, { role: 'muse', runner: 'pc', extra: 1 }])
    await f.denied('/api/runnerset', bad, account(owner), 400);
  for (const role of ['pickle', 'muse', 'gemini', 'grok', 'duet', 'dots']) await f.denied('/api/runnerset', { role, runner: 'server' }, account(owner), 409);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_role_runner').get().n, 0);
  const { runners } = await f.api('/api/autorun', {});
  assert.deepEqual(Object.keys(runners), ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']);
  assert.match(runners.duet.server.why, /루틴을 먼저 등록/);
  assert.match(runners.muse.server.why, /대신 실행할 수 없습니다/);
});

test('확인 간격 · 협업실에서 바꾸면 PC 조회 응답에, PC에서 바꾸면 협업실에 같은 값이 보인다', async (t) => {
  const f = setup(t);
  const key = await f.issue('duet');
  assert.equal((await f.poll('duet', key, PC)).interval_set, false);
  await f.api('/api/runnerset', { role: 'duet', pc_interval: 600 });
  const got = await f.poll('duet', key, PC);
  assert.deepEqual([got.interval_set, got.poll_after_seconds], [true, 600]);
  assert.deepEqual((await f.report(key, ['duet'])).runners.duet, { runner: null, interval: 600 });
  const set = (body, k = key) => f.send('/api/v1/device/interval', { key: k, body });
  assert.equal((await set({ role: 'duet', seconds: 1800 })).status, 200);
  assert.equal((await f.api('/api/autorun', {})).runners.duet.pc_interval, 1800);
  // 다른 역할·없는 간격·잘못된 키는 거절하고, 실행 방식은 PC에서 바꿀 수 없다.
  assert.equal((await set({ role: 'dots', seconds: 1800 })).status, 400);
  assert.equal((await set({ role: 'duet', seconds: 5 })).status, 400);
  assert.equal((await set({ role: 'duet', seconds: 300, runner: 'pc' })).status, 400);
  assert.equal((await set({ role: 'duet', seconds: 300 }, 'irp_' + hex(20))).status, 401);
  assert.equal((await f.api('/api/autorun', {})).runners.duet.runner, null);
});

test('일시정지 중에도 PC 조회 답의 실행 방식·간격은 상태 보고 답과 같다 (다르면 PC가 1분마다 다시 확인한다)', async (t) => {
  const f = setup(t);
  const key = await f.issue('duet');
  await f.api('/api/runnerset', { role: 'duet', runner: 'pc', pc_interval: 600 });
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  const got = await f.poll('duet', key, PC);
  assert.deepEqual([got.paused, got.resting, got.needs_attention, got.runner, got.interval_set, got.poll_after_seconds], [true, true, false, 'pc', true, 600]);
  assert.deepEqual((await f.report(key, ['duet'])).runners.duet, { runner: 'pc', interval: 600 });
});

test('PC 상태 · PC가 보고한 비서별 상태만 받아 그대로 돌려주고, 상태를 보내지 않는 옛 도구는 null', async (t) => {
  const f = setup(t);
  const key = await f.issue('dots');
  const status = { dots: { state: 'ok', text: '조회 중' }, duet: { state: 'error', text: '키 없음' } };
  await f.report(key, ['dots', 'duet'], { status });
  assert.deepEqual((await f.api('/api/devices', {})).devices[0].status, status);
  await f.report(key, ['dots', 'duet']);
  assert.equal((await f.api('/api/devices', {})).devices[0].status, null);
});

test('닷츠 · 서버를 고르면 클라우드가 켜지고, PC로 바꾸면 꺼져 5분 점검이 돌지 않는다', async (t) => {
  const f = setup(t);
  const calls = [];
  f.env.AI = { async run() { calls.push(1); return { response: '처리할 것 없음' }; } };
  await f.api('/role-api/jobs', { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 자료', roles: ['dots'] }, await f.browser('pickle'));
  await f.report(await f.issue('dots'), ['dots']);
  await f.api('/api/runnerset', { role: 'dots', runner: 'server' });
  assert.equal((await f.api('/api/dotscloud', { action: 'status' })).enabled, true);
  await f.api('/api/runnerset', { role: 'dots', runner: 'pc' });
  assert.equal((await f.api('/api/dotscloud', { action: 'status' })).enabled, false);
  // 어긋난 값이 남아 있어도 서버를 고르지 않았으면 부르지 않는다.
  f.sql.prepare('UPDATE ieum_dots_cloud SET enabled=1').run();
  await worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  assert.equal(calls.length, 0);
  // 세부 설정의 클라우드 스위치와 실행 방식은 늘 같은 값이다.
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  assert.equal((await f.api('/api/autorun', {})).runners.dots.runner, 'server');
  await worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  assert.ok(calls.length > 0);
});

test('PC 연결 승인 · 자동 실행도 PC가 맡기를 고르면 승인한 비서만 PC로 바뀐다', async (t) => {
  const f = setup(t);
  const start = async (roles) => (await worker.fetch(new Request(origin + '/api/v1/pair/start', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ roles }) }), f.env)).json();
  await f.api('/api/pairconnect', { code: (await start(['muse'])).code, roles: ['muse'], run_on_pc: false });
  assert.equal((await f.api('/api/autorun', {})).runners.muse.runner, null);
  await f.api('/api/pairconnect', { code: (await start(['duet', 'dots'])).code, roles: ['duet'], run_on_pc: true });
  const { runners } = await f.api('/api/autorun', {});
  assert.deepEqual([runners.duet.runner, runners.dots.runner, runners.muse.runner], ['pc', null, null]);
});

// PC 연결 도구의 코드 연결. 받아 가지 않으면 키가 생기지 않는다.
async function connect(f, roles, { run_on_pc = true, pickup = true } = {}) {
  const post = async (path, body) => (await worker.fetch(new Request(origin + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), f.env)).json();
  const s = await post('/api/v1/pair/start', { roles, host: 'PC' });
  await f.api('/api/pairconnect', { code: s.code, roles, run_on_pc });
  return pickup ? Object.fromEntries((await post('/api/v1/pair/poll', { device: s.device })).keys.map((k) => [k.role, k.token])) : null;
}
test('PC가 맡기로 했어도 PC의 조회 키가 없으면 앱 조회가 쉬지 않고, PC가 연결되면 쉰다', async (t) => {
  const f = setup(t);
  const app = await f.issue('muse'), browser = await f.browser('pickle');
  await f.job(['muse']);
  await f.api('/api/pickleplan', { action: 'create', request_id: 'p-1', title: '새 업무', source: '내용', roles: ['duet'], roles_locked: false, workflow: null });
  const pickle = async () => (await worker.fetch(new Request(origin + '/role-api/pickle/poll', { headers: browser }), f.env)).json();
  const seen = async () => [await f.poll('muse', app), await pickle()].map((r) => [r.needs_attention, !!r.resting]);
  // 승인했지만 PC가 키를 받아 가지 않음
  await connect(f, ['muse', 'pickle'], { pickup: false });
  assert.deepEqual(await seen(), [[true, false], [true, false]]);
  assert.deepEqual([(await f.api('/api/autorun', {})).runners.muse.runner, (await f.api('/api/autorun', {})).runners.muse.pc_ready], ['pc', false]);
  // PC가 키를 받아 가면(아직 보고 전이어도) 앱은 쉰다. 둘이 함께 처리하지 않게
  const k = await connect(f, ['muse', 'pickle']);
  assert.deepEqual(await seen(), [[false, true], [false, true]]);
  assert.equal((await f.api('/api/autorun', {})).runners.muse.pc_ready, true);
  // PC 창에서 뮤즈만 끊음
  await f.report(k.muse, ['muse', 'pickle']);
  assert.equal((await f.send('/api/v1/device/disconnect', { key: k.muse, body: { device: 'a'.repeat(32), role: 'muse' }, headers: PC })).status, 200);
  assert.deepEqual(await seen(), [[true, false], [false, true]]);
  // 60일 동안 꺼진 PC의 만료된 키도 없는 것과 같다
  f.sql.prepare('UPDATE ieum_rest_poll SET issued_at=issued_at-61*86400,last_poll=NULL,last_test=NULL,grace=NULL').run();
  assert.deepEqual(await seen(), [[true, false], [true, false]]);
});

test('PC가 맡은 상태에서 앞 버전의 키 · 목록에 없는 옛 PC의 키면 앱이 쉬고, 앱이 그 자리의 키로 직접 조회하면 쉬지 않는다', async (t) => {
  const f = setup(t);
  const token = 'irp_' + hex(20);
  f.sql.prepare('INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)')
    .run(owner, 'pickle', sha(token), 'f' + hex(20).slice(1), Math.floor(Date.now() / 1000) - 60);
  await f.api('/api/runnerset', { role: 'pickle', runner: 'pc' });
  const browser = await f.browser('pickle');
  const native = await (await worker.fetch(new Request(origin + '/role-api/pickle/poll', { headers: browser }), f.env)).json();
  assert.equal(native.resting, true, '기기 목록에 없는 옛 PC가 쓰고 있을 수 있다');
  assert.equal((await f.poll('pickle', token, PC)).resting, undefined);
  assert.equal((await f.poll('pickle', token)).resting, undefined, '앱에 넣은 키다');
});

test('닷츠 · 서버로 쓰다 PC에 맡긴 뒤 PC를 끊으면 서버가 다시 이어받는다', async (t) => {
  const f = setup(t);
  const calls = [];
  f.env.AI = { async run() { calls.push(1); return { response: '처리할 것 없음' }; } };
  const tick = () => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  const enabled = async () => [(await f.api('/api/dotscloud', { action: 'status' })).enabled, (await f.api('/api/autorun', {})).roles.dots.enabled,
    (await f.api('/api/automation', { action: 'overview' })).dots_cloud.enabled];
  await f.api('/role-api/jobs', { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 자료', roles: ['dots'] }, await f.browser('pickle'));
  await f.api('/api/runnerset', { role: 'dots', runner: 'server' });
  // 승인만 하고 PC가 키를 받아 가지 않은 동안에는 서버가 계속한다
  await connect(f, ['dots'], { pickup: false });
  assert.deepEqual(await enabled(), [true, true, true]);
  const { dots } = await connect(f, ['dots']);
  assert.deepEqual(await enabled(), [false, false, false]);
  await tick();
  assert.equal(calls.length, 0, 'PC가 맡는 동안 서버는 부르지 않는다');
  await f.report(dots, ['dots']);
  await f.send('/api/v1/device/disconnect', { key: dots, body: { device: 'a'.repeat(32), role: 'dots' }, headers: PC });
  assert.deepEqual(await enabled(), [true, true, true]);
  await tick();
  assert.ok(calls.length > 0);
  // 서버 실행을 켠 적이 없거나 앱으로 바꿨으면 켜지지 않는다
  await f.api('/api/runnerset', { role: 'dots', runner: 'app' });
  await connect(f, ['dots'], { pickup: false });
  assert.deepEqual(await enabled(), [false, false, false]);
});

test('배치 파일 · 글자 깨짐 없는 ASCII이고 비서·CLI는 정해진 값만, 주소의 &는 명령으로 풀리지 않는다', async (t) => {
  const f = setup(t);
  const get = (q) => worker.fetch(new Request(origin + '/connect.cmd' + q), { ...f.env, IEUM_AUTH: 'passkey' });
  const r = await get('?role=dots&cli=codex');
  if (r.status === 404) return t.skip('PC 도구를 함께 배포하지 않는 빌드');
  const text = await r.text();
  assert.match(r.headers.get('content-disposition'), /ieum-connect-dots\.cmd/);
  assert.match(text, /^[\x09\x0a\x0d\x20-\x7e]+$/);
  for (const line of text.split('\r\n').filter((l) => /^(if errorlevel 1 )?echo /.test(l))) assert.doesNotMatch(line, /[^^]&/);
  // 바꾸느라 끈 트레이는 확인 코드를 기다리기 전에 다시 켠다. 도중에 창을 닫아도 쓰던 비서가 멈추지 않는다
  const script = await (await worker.fetch(new Request(origin + '/connect.ps1?role=dots&cli=codex'), { ...f.env, IEUM_AUTH: 'passkey' })).text();
  assert.ok(script.indexOf('if ($hadTray) { Start-Process') > 0 && script.indexOf('if ($hadTray) { Start-Process') < script.indexOf("ieum-connect.exe') setup"));
  const bad = await (await get('?role=dots&cli=codex%22%26calc')).text();
  assert.doesNotMatch(bad, /calc/);
});
