// 연결·자동 실행 테스트: 창이나 브라우저를 닫아도 이음 서버가 기다리고, 시작 뒤 처음 온 때로 한 번만 판정한다.
// 실제 앱·외부 주소는 쓰지 않는다. 빌드한 Worker와 메모리 DB, 가짜 fetch만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { account, fixture, origin, owner, other, worker } from './project-fixture.mjs';

const PC = { 'User-Agent': 'ieum-connect/0.7.0' };
const MIN = 60, DAY = 86400;
function setup(t) {
  const f = fixture(t);
  let now = 1_800_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  f.now = () => now;
  f.go = (seconds) => (now += seconds);
  f.cron = () => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  f.op = (op, role, more = {}, who = owner) => f.api('/api/automation', { action: 'route_probe', role, route: 'tracking', op, ...more }, account(who));
  f.key = async (role) => (await f.api('/api/rest', { action: 'issue', role, revision: null })).token;
  f.poll = async (role, key, headers = {}, step = 'poll') => {
    const r = await worker.fetch(new Request(origin + '/api/v1/' + role + '/' + step, { headers: { Authorization: 'Bearer ' + key, ...headers } }), f.env);
    assert.equal(r.status, 200);
    return r.json();
  };
  f.shown = async (who = owner) => (await f.api('/api/state', undefined, account(who))).tests;
  f.row = (role = 'pickle', route = 'tracking') => ({ ...f.sql.prepare('SELECT * FROM ieum_route_test WHERE owner=? AND role=? AND route=?').get(owner, role, route) });
  // 휴대폰 알림을 켠 상태. 알림 회사로 나가는 신호는 세기만 한다.
  f.phone = async () => {
    await f.api('/api/push', { action: 'key' });
    f.sql.prepare("INSERT INTO ieum_push_sub(owner,endpoint_hash,endpoint,roles,label,created,fails) VALUES(?,'h','https://fcm.googleapis.com/x','[\"pickle\"]','',1,0)").run(owner);
    const sent = [];
    t.mock.method(globalThis, 'fetch', async (url) => { sent.push(String(url)); return new Response(null, { status: 201 }); });
    return sent;
  };
  // PC 연결 도구의 상태 보고. 예) f.report('muse', key, 'busy') → 업무를 처리하는 중
  f.report = async (role, key, state = 'ok') => {
    const r = await worker.fetch(new Request(origin + '/api/v1/device/report', { method: 'POST',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json', ...PC },
      body: JSON.stringify({ device: 'd'.repeat(32), host: 'PC', version: '0.12.1', roles: [role], cli: {}, paused: false, runs: [], acked: [], status: { [role]: { state, text: '' } } }) }), f.env);
    assert.equal(r.status, 200);
  };
  f.routine = async (call) => {
    f.env.GOOGLE_DRIVE_TOKEN_KEY = randomBytes(32).toString('hex');
    await f.api('/api/autonomy', { action: 'claude', op: 'connect', confirm: true,
      url: 'https://api.anthropic.com/v1/claude_code/routines/trig_' + randomBytes(12).toString('hex') + '/fire', token: ['sk', 'ant', 'oat01', randomBytes(32).toString('hex')].join('-') });
    t.mock.method(globalThis, 'fetch', async () => {
      call();
      return Response.json({ type: 'routine_fire', claude_code_session_id: 'session_synthetic', claude_code_session_url: 'https://claude.ai/code/session_synthetic' });
    });
  };
  // 닷츠 클라우드가 처리할 업무 한 건
  f.dotsJob = async () => {
    const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 자료', roles: ['dots'] });
    await f.api('/api/dispatch', { id: job.id, confirm: true });
  };
  f.note = () => ({ ...f.sql.prepare('SELECT title,body FROM ieum_push_note').get() });
  return f;
}

test('테스트 기다리기 · 브라우저 없이 5분 점검이 판정하고, 정해진 결과는 다시 바뀌지 않는다', async (t) => {
  const f = setup(t), key = await f.key('pickle');
  const start = f.now();
  const { run } = await f.op('start', 'pickle');
  assert.deepEqual([run.state, run.way, run.minutes, run.started_at, run.until_at], ['wait', 'app', 1440, start, start + 26 * 3600]);
  f.go(5 * MIN);
  await f.cron();
  assert.equal(f.row().state, 'wait');
  // 앱 예약이 다음 날 00:06에 온다
  const came = f.go(16 * 3600);
  await f.poll('pickle', key);
  f.go(3 * MIN);
  await f.cron();
  assert.deepEqual([f.row().state, f.row().arrived_at, f.row().result], ['ok', came, '됐습니다']);
  // 볼 때까지 남고, 뒤에 더 와도 그대로
  f.go(2 * DAY);
  await f.poll('pickle', key);
  await f.cron();
  const [seen] = await f.shown();
  assert.deepEqual([seen.role, seen.route, seen.state, seen.arrived_at, seen.started_at], ['pickle', 'tracking', 'ok', came, start]);
  assert.equal(seen.owner, undefined);
  assert.deepEqual((await f.op('seen', 'pickle', { started: start })).tests, []);
  assert.deepEqual(await f.shown(), []);
});

test('테스트 기다리기 · 늦게 온 것은 실패로, 제때 온 것은 늦게 살펴봐도 성공으로 본다', async (t) => {
  const f = setup(t), muse = await f.key('muse');
  // 5분 점검이 없는 설치본(ChatGPT Sites)처럼 며칠 뒤 화면을 열 때 처음 판정한다
  await f.op('start', 'muse');
  const late = f.go(2 * DAY);
  await f.poll('muse', muse);
  f.go(DAY);
  const [a] = await f.shown();
  assert.deepEqual([a.state, a.result, a.arrived_at], ['bad', '시간 안에 오지 않았습니다', late]);

  await f.op('start', 'muse');
  const first = f.go(4 * MIN);
  for (let i = 0; i < 5; i++) {
    await f.poll('muse', muse);
    f.go(5 * MIN);
  }
  const [b] = await f.shown();
  assert.deepEqual([b.state, b.arrived_at], ['ok', first]);
  assert.equal((await f.op('view', 'muse')).run.arrived_at, first);
});

test('테스트 기다리기 · 아무도 오지 않으면 한 번만 실패로 정하고, 연결 확인(check)은 세지 않는다', async (t) => {
  const f = setup(t), key = await f.key('muse');
  await f.op('start', 'muse');
  f.go(2 * MIN);
  await f.poll('muse', key, {}, 'check');
  f.go(19 * MIN);
  await f.cron();
  assert.deepEqual([f.row('muse').state, f.row('muse').arrived_at], ['bad', null]);
  await f.poll('muse', key);
  await f.cron();
  assert.equal((await f.op('view', 'muse')).run.state, 'bad');
});

test('테스트 기다리기 · 두 번 눌러도 시작한 때를 지키고, 끝난 뒤에 누르면 새로 시작한다', async (t) => {
  const f = setup(t);
  const start = f.now();
  await f.op('start', 'muse');
  f.go(3 * MIN);
  assert.equal((await f.op('start', 'muse')).run.started_at, start);
  f.go(20 * MIN);
  await f.cron();
  assert.equal(f.row('muse').state, 'bad');
  const again = await f.op('start', 'muse');
  assert.deepEqual([again.run.state, again.run.started_at, again.run.result], ['wait', f.now(), null]);
  // 다른 탭이 들고 있던 옛 결과의 ‘봤음’과 ‘그만두기’는 새 테스트를 건드리지 않는다
  await f.op('seen', 'muse', { started: start });
  assert.equal((await f.op('stop', 'muse', { started: start })).tests.length, 1);
});

test('테스트 그만두기 · 되돌리면 처음 시작한 때 그대로 이어지고, 그사이 온 것도 센다', async (t) => {
  const f = setup(t), key = await f.key('pickle');
  const start = f.now();
  await f.op('start', 'pickle');
  f.go(22 * 3600);
  assert.deepEqual((await f.op('stop', 'pickle', { started: start })).tests, []);
  await f.cron();
  const came = f.go(20);
  await f.poll('pickle', key);
  const back = await f.op('undo', 'pickle', { started: start });
  assert.deepEqual([back.run.started_at, back.run.state, back.run.arrived_at], [start, 'ok', came]);
  assert.equal(back.tests.length, 1);
});

test('테스트 · 소유자만 시작하고 보며, 협업실끼리 섞이지 않고, 잘못된 요청은 거절한다', async (t) => {
  const f = setup(t);
  const browser = await f.browser('pickle');
  await f.denied('/role-api/automation', { action: 'route_probe', role: 'pickle', route: 'tracking', op: 'start' }, browser, 403);
  await f.op('start', 'pickle');
  assert.deepEqual(await f.shown(other), []);
  assert.equal((await f.api('/role-api/state', undefined, browser)).tests, undefined);
  for (const bad of [{ op: 'x' }, { op: 'stop', started: 'a' }, { op: 'start', route: 'x' }])
    await f.denied('/api/automation', { action: 'route_probe', role: 'pickle', route: 'tracking', ...bad }, account(owner), 400);
});

test('테스트 도중 방식이 바뀌면 옛 방식 이름으로 합격시키지 않는다', async (t) => {
  const f = setup(t), key = await f.key('pickle');
  await f.op('start', 'pickle');
  f.go(MIN);
  await f.poll('pickle', key, PC); // PC가 온 것은 앱 예약이 온 것이 아니다
  await f.cron();
  assert.equal(f.row().state, 'wait');
  await f.api('/api/runnerset', { role: 'pickle', runner: 'pc' });
  f.go(5 * MIN);
  await f.poll('pickle', key, PC);
  await f.cron();
  assert.deepEqual([f.row().state, f.row().result], ['bad', '방식이 바뀌어 다시 테스트해야 합니다']);
  // 이제 PC 방식으로 5분을 기다린다. 앱이 온 것은 세지 않는다
  const again = await f.op('start', 'pickle');
  assert.deepEqual([again.run.way, again.run.minutes], ['pc', 5]);
  f.go(MIN);
  await f.poll('pickle', key);
  await f.cron();
  assert.equal(f.row().state, 'wait');
  const came = f.go(MIN);
  await f.poll('pickle', key, PC);
  await f.cron();
  assert.deepEqual([f.row().state, f.row().arrived_at], ['ok', came]);
  // 간격을 늘리면 기다리던 5분 안에 올 수 없다
  await f.op('start', 'pickle');
  await f.api('/api/runnerset', { role: 'pickle', pc_interval: 3600 });
  await f.cron();
  assert.equal(f.row().result, '방식이 바뀌어 다시 테스트해야 합니다');
});

test('듀엣 테스트 · 옛 조회 기록이 있어도 보낸 신호를 따라가고, 다시 보내면 시작한 때도 새로 잡는다', async (t) => {
  const f = setup(t);
  const key = await f.key('duet');
  await f.poll('duet', key, PC); // 예전에 PC 도구로 썼다
  f.go(9 * DAY);
  const { key: mcp } = await f.api('/api/key', { role: 'duet' });
  let calls = 0;
  await f.routine(() => {
    calls++;
    // 전달 응답이 늦어 창을 닫아도 보낸 테스트는 이미 적혀 있다
    assert.equal(f.row('duet').state, 'wait');
  });
  // 신호는 사용자가 따로 누를 때만 보낸다
  const ready = await f.op('start', 'duet');
  assert.deepEqual([ready.ready, ready.run, calls], [true, null, 0]);
  const start = f.now();
  const sent = await f.op('start', 'duet', { send: true });
  assert.deepEqual([sent.run.state, sent.run.way, sent.run.started_at, sent.run.until_at, calls], ['wait', 'routine', start, start + 300, 1]);
  f.go(15);
  const mid = await f.op('view', 'duet');
  assert.deepEqual([mid.run.state, mid.test.status, mid.test.started], ['wait', 'accepted', start]);
  // 옛 요청 모양에서도 방금 보낸 신호가 빠지지 않는다
  assert.equal((await f.api('/api/automation', { action: 'route_probe', role: 'duet', route: 'tracking', send: false })).test.started, start);
  assert.equal((await f.op('start', 'duet', { send: true })).run.started_at, start, '진행 중이면 다시 보내지 않고 이어 간다');
  assert.equal(calls, 1);
  f.go(6 * MIN);
  await f.cron();
  assert.deepEqual([f.row('duet').state, f.row('duet').result], ['bad', '시간 안에 확인되지 않았습니다']);

  const next = f.go(22 * 3600);
  const again = await f.op('start', 'duet', { send: true });
  assert.deepEqual([again.run.started_at, again.run.state], [next, 'wait']);
  const came = f.go(30);
  await f.client('duet', '/bridge', 'ieum_checkin', { Authorization: 'Bearer ' + mcp })({});
  f.go(4 * 3600);
  await f.cron();
  assert.deepEqual([f.row('duet').state, f.row('duet').arrived_at], ['ok', came]);
});

test('듀엣 테스트 · PC가 맡으면 신호를 보내지 않고 PC 조회를 기다린다', async (t) => {
  const f = setup(t), key = await f.key('duet');
  await f.poll('duet', key, PC);
  await f.api('/api/runnerset', { role: 'duet', runner: 'pc' });
  const { run } = await f.op('start', 'duet');
  assert.deepEqual([run.state, run.way, run.minutes], ['wait', 'pc', 5]);
  f.go(2 * MIN);
  await f.poll('duet', key, PC);
  await f.cron();
  assert.equal(f.row('duet').state, 'ok');
});

test('듀엣 테스트 · 도중에 PC로 바꾼 뒤 옛 결과 창에서 신호 보내기를 눌러도, 신호 없이 PC 조회를 기다린다', async (t) => {
  const f = setup(t), key = await f.key('duet');
  let calls = 0;
  await f.api('/api/key', { role: 'duet' });
  await f.routine(() => calls++);
  await f.op('start', 'duet', { send: true });
  f.go(MIN);
  await f.poll('duet', key, PC);
  await f.api('/api/runnerset', { role: 'duet', runner: 'pc' });
  assert.equal((await f.op('view', 'duet')).run.result, '방식이 바뀌어 다시 테스트해야 합니다');
  const { run } = await f.op('start', 'duet', { send: true });
  assert.deepEqual([run.state, run.way, run.minutes, calls], ['wait', 'pc', 5, 1]);
  f.go(2 * MIN);
  await f.poll('duet', key, PC);
  await f.cron();
  assert.equal(f.row('duet').state, 'ok');
});

test('닷츠 테스트 · 클라우드 실행은 서버 점검으로, 실패는 까닭과 함께 판정한다', async (t) => {
  const f = setup(t);
  f.env.AI = { run: async () => { throw Error('3040: capacity'); } };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  assert.deepEqual([(await f.op('start', 'dots')).run.way], ['cloud']);
  f.go(5 * MIN);
  await f.cron();
  assert.equal(f.row('dots').state, 'ok');
  const job = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 자료', roles: ['dots'] });
  await f.api('/api/dispatch', { id: job.id, confirm: true });
  await f.op('start', 'dots');
  f.go(5 * MIN);
  await f.cron();
  assert.deepEqual([f.row('dots').state, f.row('dots').result], ['bad', '클라우드 실행이 실패했습니다']);
});

test('닷츠 테스트 · 누르기 전에 시작된 클라우드 실행은 세지 않는다', async (t) => {
  const f = setup(t);
  let answer;
  f.env.AI = { run: () => new Promise((done) => (answer = done)) };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await f.dotsJob();
  const running = f.cron();
  while (!answer) await new Promise((r) => setTimeout(r, 5));
  f.go(40);
  await f.op('start', 'dots');
  f.go(20);
  answer({ response: '검증 결과' });
  await running;
  assert.deepEqual([f.row('dots').state, f.row('dots').arrived_at], ['wait', null]);
  const came = f.go(4 * MIN);
  await f.cron();
  assert.deepEqual([f.row('dots').state, f.row('dots').arrived_at], ['ok', came]);
});

test('5분 점검 · 닷츠 클라우드가 AI의 답을 기다리는 동안에도 다른 비서의 결과는 바로 정한다', async (t) => {
  const f = setup(t), key = await f.key('muse');
  let answer;
  f.env.AI = { run: () => new Promise((done) => (answer = done)) };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await f.dotsJob();
  await f.op('start', 'muse');
  f.go(MIN);
  await f.poll('muse', key);
  const running = f.cron();
  for (let i = 0; i < 200 && f.row('muse').state === 'wait'; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(f.row('muse').state, 'ok');
  while (!answer) await new Promise((r) => setTimeout(r, 5));
  answer({ response: '검증 결과' });
  await running;
});

test('테스트 기한 · 앱 예약이 몇 분 밀리거나 뮤즈가 15분마다 와도 성공으로 본다', async (t) => {
  const f = setup(t), pickle = await f.key('pickle'), muse = await f.key('muse');
  const dots = f.client('dots', '/mcp', 'ieum_checkin_dots', account(owner));
  for (const [role, come, after] of [
    ['muse', () => f.poll('muse', muse), 15 * MIN + 20],
    ['dots', () => dots({ scheduled: true }), 63 * MIN],
    ['pickle', () => f.poll('pickle', pickle), DAY + 3 * MIN],
  ]) {
    await f.op('start', role);
    f.go(after - 30);
    await f.cron();
    assert.equal(f.row(role).state, 'wait', role);
    const came = f.go(30);
    await come();
    await f.cron();
    assert.deepEqual([f.row(role).state, f.row(role).arrived_at], ['ok', came], role);
  }
});

test('테스트 기한 · PC가 업무를 처리하는 동안은 조회하지 못하므로, 끝난 뒤의 첫 조회까지 기다린다', async (t) => {
  const f = setup(t), key = await f.key('muse');
  await f.api('/api/runnerset', { role: 'muse', runner: 'pc' });
  await f.poll('muse', key, PC);
  const { run } = await f.op('start', 'muse');
  assert.equal(run.until_at, f.now() + 6 * MIN);
  // 12분짜리 업무. PC는 처리하는 동안에도 5분마다 상태를 보고한다
  for (const wait of [1, 5, 5]) {
    f.go(wait * MIN);
    await f.report('muse', key, 'busy');
    await f.cron();
    assert.equal(f.row('muse').state, 'wait');
  }
  f.go(2 * MIN);
  await f.report('muse', key);
  await f.cron();
  assert.equal(f.row('muse').state, 'wait');
  const came = f.go(MIN);
  await f.poll('muse', key, PC);
  await f.cron();
  assert.deepEqual([f.row('muse').state, f.row('muse').arrived_at], ['ok', came]);
  // PC가 꺼지면 보고도 끊겨 끝없이 미뤄지지 않는다
  await f.op('start', 'muse');
  f.go(MIN);
  await f.report('muse', key, 'busy');
  f.go(12 * MIN);
  await f.cron();
  assert.equal(f.row('muse').state, 'bad');
});

test('테스트 · 방식을 고르지 않은 비서를 PC가 맡기 시작하면 하루를 기다리지 않고 다시 테스트하라고 한다', async (t) => {
  const f = setup(t), key = await f.key('pickle');
  await f.report('pickle', key);
  f.go(3600); // PC가 잠들었다
  assert.equal((await f.op('start', 'pickle')).run.way, 'app');
  f.go(3600);
  await f.report('pickle', key);
  await f.poll('pickle', key, PC);
  await f.cron();
  assert.deepEqual([f.row().state, f.row().result], ['bad', '방식이 바뀌어 다시 테스트해야 합니다']);
  const again = await f.op('start', 'pickle');
  assert.deepEqual([again.run.way, again.run.minutes], ['pc', 5]);
  f.go(4 * MIN);
  await f.poll('pickle', key, PC);
  await f.cron();
  assert.equal(f.row().state, 'ok');
  // 반대로 PC로 기다리던 중 PC가 꺼진 것은 방식이 바뀐 것이 아니라 오지 않은 것이다
  await f.report('pickle', key);
  assert.equal((await f.op('start', 'pickle')).run.way, 'pc');
  f.go(16 * MIN);
  await f.cron();
  assert.equal(f.row().result, '시간 안에 오지 않았습니다');
});

test('이음 연결 테스트 · 시작 뒤 처음 접근한 때로 판정한다', async (t) => {
  const f = setup(t);
  const { key } = await f.api('/api/key', { role: 'gemini' });
  const status = f.client('gemini', '/bridge', 'ieum_status', { Authorization: 'Bearer ' + key });
  await status({});
  f.go(MIN);
  const { run } = await f.op('start', 'gemini', { route: 'access' });
  assert.deepEqual([run.state, run.until_at], ['wait', f.now() + 6 * MIN]);
  const came = f.go(MIN);
  await status({});
  f.go(DAY);
  await status({}); // 나중 접근 때문에 제때 온 것이 늦은 것으로 바뀌지 않는다
  assert.deepEqual((await f.shown()).map((r) => [r.role, r.route, r.state, r.arrived_at]), [['gemini', 'access', 'ok', came]]);
  await f.op('start', 'dots', { route: 'access' });
  f.go(MIN);
  await f.client('dots', '/mcp', 'ieum_setup', account(owner))({ role: 'dots' });
  assert.equal((await f.op('view', 'dots', { route: 'access' })).run.state, 'ok');
  const browser = await f.browser('pickle');
  await f.op('start', 'pickle', { route: 'access' });
  const seen = f.go(MIN);
  await f.api('/role-api/state', undefined, browser);
  f.go(DAY);
  await f.api('/role-api/state', undefined, browser);
  assert.deepEqual([(await f.op('view', 'pickle', { route: 'access' })).run.state, f.row('pickle', 'access').arrived_at], ['ok', seen]);
});

test('테스트 결과 알림 · 한 번만 보내고 여러 건은 묶으며, 켜지 않았거나 이미 봤으면 보내지 않는다', async (t) => {
  const f = setup(t), pickle = await f.key('pickle');
  await f.op('start', 'pickle');
  await f.op('start', 'muse');
  f.go(21 * MIN);
  await f.poll('pickle', pickle);
  await f.cron(); // 알림을 켜기 전: 외부 요청 없음
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_push_note').get().n, 0);
  const sent = await f.phone();
  await f.cron();
  assert.equal(sent.length, 1);
  assert.match(f.note().title, /테스트 2건/);
  assert.match(f.note().body, /피클 자동 실행 테스트 · 됐습니다/);
  assert.match(f.note().body, /뮤즈 자동 실행 테스트 · 시간 안에 오지 않았습니다/);
  f.go(5 * MIN);
  await f.cron();
  assert.equal(sent.length, 1);
  const { run } = await f.op('start', 'pickle');
  f.go(MIN);
  await f.poll('pickle', pickle);
  assert.equal((await f.op('view', 'pickle')).run.state, 'ok');
  await f.op('seen', 'pickle', { started: run.started_at });
  await f.cron();
  assert.equal(sent.length, 1);
});

test('테스트 결과 알림 · 멈춘 업무 알림과 같은 점검에서 나가도 두 내용이 모두 남는다', async (t) => {
  const f = setup(t); // 한국 시간 17시. 멈춘 업무는 9~21시에만 알린다
  await f.dotsJob();
  const sent = await f.phone();
  f.go(26 * 3600 - 21 * MIN);
  await f.op('start', 'muse');
  f.go(21 * MIN);
  await f.cron();
  assert.equal(sent.length, 2);
  assert.match(f.note().title, /멈춘 업무 1건/);
  assert.match(f.note().title, /테스트 결과/);
  assert.match(f.note().body, /#1 가상 업무 · 닷츠/);
  assert.match(f.note().body, /뮤즈 자동 실행 테스트 · 시간 안에 오지 않았습니다/);
  // 알림을 누르면 협업 운영이 열리므로 다른 화면 이름을 적지 않는다
  assert.match(f.note().body, /눌러서 결과를 보세요/);
});

for (const [who, look] of [
  ['열린 테스트 창', (f) => f.op('view', 'muse')],
  ['협업 운영', (f) => f.api('/api/automation', { action: 'overview' })],
  ['업무함', (f) => f.shown()],
  ['5분 점검', (f) => f.cron()],
]) test('일시정지 · 정한 시각에 저절로 풀린 뒤 ' + who + '이 먼저 봐도, 남은 시간을 마저 기다린다', async (t) => {
  const f = setup(t), key = await f.key('muse');
  const { run } = await f.op('start', 'muse');
  f.go(2 * MIN);
  await f.api('/api/roompause', { action: 'pause', until: 'hour' });
  f.go(3600 + 5);
  await look(f);
  assert.deepEqual([f.row('muse').state, f.row('muse').until_at], ['wait', run.until_at + 3600]);
  const came = f.go(MIN);
  await f.poll('muse', key);
  await f.cron();
  assert.deepEqual([f.row('muse').state, f.row('muse').arrived_at], ['ok', came]);
});

test('일시정지 · 듀엣의 시험 신호도 멈춘 만큼 기한이 늘어, 다시 시작한 뒤 온 것을 센다', async (t) => {
  const f = setup(t);
  const { key: mcp } = await f.api('/api/key', { role: 'duet' });
  await f.routine(() => {});
  const { run } = await f.op('start', 'duet', { send: true });
  f.go(MIN);
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  f.go(3600);
  await f.cron();
  await f.api('/api/roompause', { action: 'resume' });
  const mid = await f.op('view', 'duet');
  assert.deepEqual([mid.run.state, mid.run.until_at, mid.test.until_at], ['wait', run.until_at + 3600, run.until_at + 3600]);
  const came = f.go(30);
  await f.client('duet', '/bridge', 'ieum_checkin', { Authorization: 'Bearer ' + mcp })({});
  await f.cron();
  assert.deepEqual([f.row('duet').state, f.row('duet').arrived_at], ['ok', came]);
});

test('일시정지 · 멈춘 동안 시간이 다 됐다고 판정하지 않고, 다시 시작하면 멈춘 만큼 더 기다린다', async (t) => {
  const f = setup(t), key = await f.key('muse');
  const { run } = await f.op('start', 'muse');
  f.go(2 * MIN);
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  f.go(3600);
  await f.poll('muse', key);
  await f.cron();
  assert.equal(f.row('muse').state, 'wait');
  await f.api('/api/roompause', { action: 'resume' });
  assert.equal(f.row('muse').until_at, run.until_at + 3600);
  f.go(2 * MIN);
  await f.poll('muse', key);
  await f.cron();
  assert.equal(f.row('muse').state, 'ok');
});

test('표를 아직 만들지 않은 서버 · 화면, 정기 조회, 5분 점검, 일시정지가 그대로 된다', async (t) => {
  const f = setup(t), key = await f.key('muse');
  await f.phone();
  f.sql.exec('DROP TABLE ieum_route_test');
  assert.deepEqual(await f.shown(), []);
  const started = await f.op('start', 'muse');
  assert.deepEqual([started.ready, started.run, started.tests], [true, null, []]);
  assert.equal(started.way, 'app');
  assert.equal(started.minutes, 5);
  f.go(MIN);
  await f.poll('muse', key);
  assert.equal((await f.op('view', 'muse')).at, f.now());
  for (const op of ['stop', 'undo', 'seen']) assert.deepEqual((await f.op(op, 'muse', { started: 1 })).tests, []);
  await f.api('/api/roompause', { action: 'pause', until: 'hour' });
  f.go(2 * 3600);
  await f.cron();
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_room_pause').get().n, 0);
});
