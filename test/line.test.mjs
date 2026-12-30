// 잠자는 연결: PC 연결 도구가 걸어 둔 선으로 "일 왔어요"만 알리고, 선이 붙어 있는 동안은 30분마다만 확인한다.
// 선 자리(Cloudflare Durable Object)는 가짜로 바꿔 끼운다. 실제 웹소켓은 wrangler dev로 따로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fixture, origin, owner, worker } from './project-fixture.mjs';
// 개인용 ChatGPT Sites 묶음은 선 자리(IeumLine)를 내보내지 않는다. 그때는 선 자리 시험만 건너뛴다.
const { IeumLine } = await import('../dist/server/index.js');
const noPlace = IeumLine ? false : '이 묶음에는 선 자리가 없습니다';

const hex = (n) => randomBytes(n).toString('hex');
const PC = { 'User-Agent': 'ieum-connect/0.13.1' };
const LINE = { ...PC, 'X-Ieum-Line': '1' };
function setup(t, { line = true } = {}) {
  const f = fixture(t);
  const rings = [], opens = [];
  if (line) f.env.LINE = {
    idFromName: (name) => 'id:' + name,
    get: (id) => ({
      async fetch(input, init) {
        const req = input instanceof Request ? input : new Request(input, init);
        if (new URL(req.url).pathname === '/ring') { rings.push({ id, body: await req.json() }); return Response.json({ sent: 1 }); }
        opens.push({ id, path: new URL(req.url).pathname, headers: Object.fromEntries(req.headers) });
        return new Response('선', { status: 200 });
      },
    }),
  };
  const send = (path, { key, body, headers = {}, method } = {}) => worker.fetch(new Request(origin + path, {
    method: method || (body ? 'POST' : 'GET'), headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body && JSON.stringify(body),
  }), f.env);
  const issue = async (role) => (await f.api('/api/rest', { action: 'issue', role, revision: null })).token;
  const poll = async (role, key, headers) => (await send('/api/v1/' + role + '/poll', { key, headers })).json();
  const job = (roles) => f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 자료', roles, dispatch: true });
  const report = (key, roles) => send('/api/v1/device/report', { key, body: { device: 'a'.repeat(32), host: 'PC', version: '0.13.1', roles, cli: {}, paused: false, runs: [], acked: [] } });
  return { ...f, send, issue, poll, job, report, rings, opens };
}

test('잠자는 연결 · 새 일이 생기면 맡은 비서 이름과 시각만 선으로 알린다', async (t) => {
  const f = setup(t);
  await f.job(['duet']);
  assert.ok(f.rings.length >= 1, '선 자리에 알림');
  const { id, body } = f.rings.at(-1);
  assert.equal(id, 'id:' + owner, '소유자마다 선 자리 하나');
  assert.deepEqual(Object.keys(body).sort(), ['roles', 't']);
  assert.equal(body.t, 'work');
  assert.ok(Number.isSafeInteger(body.roles.duet), '비서 이름 → 가장 새 요청의 시각');
  assert.doesNotMatch(JSON.stringify(body), /가상 업무|가상 자료/, '업무 내용은 선으로 보내지 않는다');
});

test('잠자는 연결 · 일시정지 중에는 알리지 않고, 선 자리가 없는 협업실도 그대로 일한다', async (t) => {
  const f = setup(t);
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  await f.job(['duet']);
  assert.equal(f.rings.length, 0);
  const plain = setup(t, { line: false });
  assert.ok((await plain.job(['duet'])).id > 0);
});

test('잠자는 연결 · 선 자리가 고장 나도 업무 등록은 된다', async (t) => {
  const f = setup(t);
  f.env.LINE = { idFromName: () => 'x', get: () => ({ fetch: async () => { throw new Error('선 자리 고장'); } }) };
  assert.ok((await f.job(['duet'])).id > 0);
});

test('잠자는 연결 · 선은 PC 조회 키로만 걸리고, 선 자리가 없으면 404로 알려 PC가 예전처럼 묻게 한다', async (t) => {
  const f = setup(t);
  const key = await f.issue('duet');
  const up = { ...PC, Upgrade: 'websocket', 'X-Ieum-Device': 'a'.repeat(32) };
  assert.equal((await f.send('/api/v1/device/line', { headers: up })).status, 401);
  assert.equal((await f.send('/api/v1/device/line', { key: 'irp_' + hex(20), headers: up })).status, 401);
  assert.equal((await f.send('/api/v1/device/line', { key, headers: up, method: 'POST' })).status, 405);
  assert.equal((await f.send('/api/v1/device/line', { key, headers: PC })).status, 426, '웹소켓이 아니면 받지 않는다');
  assert.equal(f.opens.length, 0);
  assert.equal((await f.send('/api/v1/device/line', { key, headers: up })).status, 200);
  assert.equal(f.opens.length, 1);
  const got = f.opens[0];
  assert.deepEqual([got.id, got.path, got.headers.upgrade, got.headers['x-ieum-device']], ['id:' + owner, '/open', 'websocket', 'a'.repeat(32)]);
  assert.equal(got.headers.authorization, undefined, '조회 키는 선 자리로 넘기지 않는다');
  // 기기 번호가 이상하면 빼고 건다
  await f.send('/api/v1/device/line', { key, headers: { ...up, 'X-Ieum-Device': '<b>' } });
  assert.equal(f.opens[1].headers['x-ieum-device'], undefined);
  const plain = setup(t, { line: false });
  assert.equal((await plain.send('/api/v1/device/line', { key: await plain.issue('duet'), headers: up })).status, 404);
});

test('잠자는 연결 · 선이 붙은 PC는 30분마다만 확인하고, 선이 끊기면 정한 간격으로 돌아간다', async (t) => {
  const f = setup(t);
  const key = await f.issue('muse');
  await f.report(key, ['muse']);
  // 실행 방식을 PC로 정하지 않은 비서는 늘리지 않는다(늦음 판정이 앱 예약 기준이라서)
  assert.equal((await f.poll('muse', key, LINE)).line_seconds, undefined);
  await f.api('/api/runnerset', { role: 'muse', runner: 'pc', pc_interval: 600 });
  const on = await f.poll('muse', key, LINE);
  assert.deepEqual([on.line_seconds, on.poll_after_seconds, on.interval_set], [1800, 600, true], '정한 간격은 그대로 알려 주고, 선이 있을 때의 간격을 따로 준다');
  const view = async () => { const a = await f.api('/api/autorun', {}); return [a.runners.muse.pc_line, a.roles.muse.interval_seconds, a.roles.muse.late]; };
  assert.deepEqual(await view(), [true, 1800, false]);
  // 25분 동안 조회가 없어도 늦은 것이 아니다. 선 없이는 11분(정한 간격 + 1분)이 지나면 늦음
  const back = (seconds) => f.sql.prepare("UPDATE ieum_role_key SET last_poll=last_poll-?,line=line-? WHERE owner=? AND role='muse' AND kind='rest'").run(seconds, seconds, owner);
  back(1500);
  assert.deepEqual(await view(), [true, 1800, false]);
  // 선이 끊긴 PC는 표시 없이 조회한다 → 바로 정한 간격으로 돌아간다
  const off = await f.poll('muse', key, PC);
  assert.equal(off.line_seconds, undefined);
  assert.deepEqual((await view()).slice(0, 2), [false, 600]);
  // PC가 꺼져 조회도 표시도 끊기면(32분) 선이 있던 것으로 보지 않는다
  await f.poll('muse', key, LINE);
  back(1930);
  assert.deepEqual(await view(), [false, 600, true]);
  // 화면에 적는 말: 선이 붙어 있으면 ‘바로 알림’, 듀엣도 PC가 맡았으면 앱 안내 대신 PC 안내를 적는다
  await f.poll('muse', key, LINE);
  assert.match((await f.api('/api/autorun', {})).roles.muse.note, /일이 생기면 PC 연결 도구에 바로 알립니다\. 놓친 것이 없는지 30분마다 다시 확인합니다\./);
  const duet = await f.issue('duet');
  await f.report(duet, ['duet']);
  await f.api('/api/runnerset', { role: 'duet', runner: 'pc', pc_interval: 600 });
  await f.poll('duet', duet, LINE);
  assert.match((await f.api('/api/autorun', {})).roles.duet.note, /일이 생기면 PC 연결 도구에 바로 알립니다/);
  await f.poll('duet', duet, PC);
  assert.match((await f.api('/api/autorun', {})).roles.duet.note, /PC 연결 도구가 10분마다 조회합니다/);
  // PC 연결 도구가 아닌 조회가 표시를 달아도 받지 않는다
  await f.api('/api/runnerset', { role: 'muse', runner: 'app' });
  assert.equal((await f.poll('muse', key, { 'X-Ieum-Line': '1' })).line_seconds, undefined);
});

test('잠자는 연결 · 협업실에서 PC에 명령을 보내면 선으로 알려 곧 받아 가게 한다', async (t) => {
  const f = setup(t);
  const key = await f.issue('duet');
  await f.report(key, ['duet']);
  f.rings.length = 0;
  await f.api('/api/devicecommand', { device: 'a'.repeat(32), type: 'check_now' });
  assert.deepEqual(f.rings.map((r) => r.body), [{ t: 'report' }]);
});

test('잠자는 연결 · 연결 시험을 시작하면 PC를 선으로 바로 불러, 30분을 기다리지 않게 한다', async (t) => {
  const f = setup(t);
  const key = await f.issue('muse');
  await f.report(key, ['muse']);
  await f.api('/api/runnerset', { role: 'muse', runner: 'pc', pc_interval: 600 });
  await f.poll('muse', key, LINE);
  f.rings.length = 0;
  const started = await f.api('/api/automation', { action: 'route_probe', role: 'muse', route: 'tracking', op: 'start' });
  assert.equal(started.way, 'pc');
  assert.equal(started.run.state, 'wait');
  assert.deepEqual(f.rings.map((r) => Object.keys(r.body.roles)), [['muse']]);
  assert.equal(f.rings[0].body.t, 'work');
  // PC가 불려 와 조회하면 시험이 곧 끝난다
  await f.poll('muse', key, LINE);
  assert.equal((await f.api('/api/automation', { action: 'route_probe', role: 'muse', route: 'tracking', op: 'view' })).run.state, 'ok');
});

// 선 자리 자체. 가짜 소켓으로 알림 돌리기만 본다.
const socket = (broken) => ({ sent: [], closed: null, send(m) { if (broken) throw new Error('끊긴 선'); this.sent.push(m); }, close(code) { this.closed = code; } });
const place = (sockets) => new IeumLine({ getWebSockets: () => sockets, acceptWebSocket() {}, getTags: () => [] }, {});
const ring = (line, body) => line.fetch(new Request('https://line/ring', { method: 'POST', body: JSON.stringify(body) }));

test('잠자는 연결 · 쉬는 비서와 일시정지 중인 협업실도 선이 붙어 있으면 30분에 한 번만 확인한다', async (t) => {
  const f = setup(t);
  const key = await f.issue('muse');
  await f.report(key, ['muse']);
  await f.api('/api/runnerset', { role: 'muse', runner: 'app' });
  const rest = await f.poll('muse', key, LINE);
  assert.deepEqual([rest.resting, rest.line_seconds, rest.poll_after_seconds], [true, 1800, 300]);
  assert.equal((await f.poll('muse', key, PC)).line_seconds, undefined, '선이 없으면 예전처럼 5분');
  // 손으로 풀 때까지 멈춤 → 30분. 1시간 뒤로 멈춤 → 남은 시간이 30분보다 짧아지면 그때에 맞춘다
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  assert.equal((await f.poll('muse', key, LINE)).line_seconds, 1800);
  await f.api('/api/roompause', { action: 'pause', until: 'hour' });
  f.sql.prepare('UPDATE ieum_room_pause SET until=? WHERE owner=?').run(Math.floor(Date.now() / 1000) + 600, owner);
  const near = (await f.poll('muse', key, LINE)).line_seconds;
  assert.ok(near > 590 && near <= 605, '풀리는 때에 맞춰 확인: ' + near);
});

test('잠자는 연결 · 쉬던 비서가 다시 일하게 되면 선으로 바로 부른다', async (t) => {
  const f = setup(t);
  const last = () => f.rings.at(-1)?.body.roles;
  await f.api('/api/runnerset', { role: 'muse', runner: 'app' });
  assert.equal(f.rings.length, 0, 'PC가 할 일이 아니면 부르지 않는다');
  await f.api('/api/runnerset', { role: 'muse', runner: 'pc' });
  assert.deepEqual(Object.keys(last()), ['muse']);
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: false });
  assert.equal(f.rings.length, 1);
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: true });
  assert.deepEqual(Object.keys(last()), ['dots']);
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  assert.equal(f.rings.length, 2);
  await f.api('/api/roompause', { action: 'resume' });
  assert.deepEqual(Object.keys(f.rings[2].body.roles).sort(), ['dots', 'duet', 'gemini', 'grok', 'muse', 'pickle'], '다시 시작하면 모두');
  await f.api('/api/roompause', { action: 'resume' });
  assert.equal(f.rings.length, 3, '멈춘 적이 없으면 부르지 않는다');
});

test('선 자리 · 걸려 있는 모든 선에 같은 한 줄을 보내고, 끊긴 선은 닫는다', { skip: noPlace }, async () => {
  const a = socket(), b = socket(), dead = socket(true);
  const res = await ring(place([a, dead, b]), { t: 'work', roles: { duet: 1798500000 } });
  assert.deepEqual(await res.json(), { sent: 2 });
  assert.deepEqual(a.sent, ['{"t":"work","roles":{"duet":1798500000}}']);
  assert.deepEqual(b.sent, a.sent);
  assert.equal(dead.closed, 1011);
});

test('선 자리 · 정한 모양이 아닌 알림과 모르는 길은 받지 않는다', { skip: noPlace }, async () => {
  const a = socket(), line = place([a]);
  for (const bad of [{ t: 'run', cmd: 'x' }, { t: 'work', roles: { owner: 1 } }, { t: 'work', roles: { duet: '지금' } }, { t: 'work', roles: {} }, [], { t: 'work', roles: { duet: 1 }, text: '내용' }])
    assert.equal((await ring(line, bad)).status, 400, JSON.stringify(bad));
  assert.equal(a.sent.length, 0);
  assert.equal((await line.fetch(new Request('https://line/other'))).status, 404);
  assert.equal((await line.fetch(new Request('https://line/open'))).status, 426);
  // 선이 한도(20)만큼 걸려 있으면 새 선을 받지 않는다. 있던 선은 끊지 않는다(끊으면 서로 밀어내며 붙었다 끊겼다 한다)
  const many = Array.from({ length: 20 }, () => socket());
  const full = await place(many).fetch(new Request('https://line/open', { headers: { Upgrade: 'websocket', 'X-Ieum-Device': 'a'.repeat(32) } }));
  assert.equal(full.status, 503);
  assert.ok(many.every((ws) => ws.closed === null));
  // PC가 보낸 글은 읽지 않는다. 너무 긴 글을 보내는 선은 닫는다
  line.webSocketMessage(a, 'x'.repeat(10));
  assert.equal(a.closed, null);
  line.webSocketMessage(a, 'x'.repeat(5000));
  assert.equal(a.closed, 1009);
});
