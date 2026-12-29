// 기한과 답 없는 물음(worker/manager.js). 업무마다 기다리는 시간을 정하고, 내가 고른 담당이 늦어 넘길지 물었는데 낮 2시간 동안 답이 없으면 이음이 넘긴다.
// 실제 앱·외부 주소는 쓰지 않는다. 빌드한 Worker와 메모리 DB, 가짜 시계와 가짜 fetch만 쓴다.
// 예) 13:00 맡김(내가 고른 닷츠) → 15:00·15:30 다시 부름 → 16:30 ‘듀엣에게 넘길까요?’ → 18:30까지 답이 없음 → 듀엣에게 넘김
import test from 'node:test';
import assert from 'node:assert/strict';
import { asked, DOTS, hands, jobOf, made, NINE, off, ONE, room, steps } from './manage-fixture.mjs';

const HOUR = 3600, WAIT = 2 * HOUR;
// 낮(9~21시)에 물은 때부터 낮 시간으로 2시간 뒤. 밤 12시간은 세지 않는다. 예) 20:00에 물음 → 다음 날 10:00
const answerBy = (at) => {
  const night = Math.floor((at + 9 * HOUR) / 86400) * 86400 + 12 * HOUR; // 그날 21시
  return at + WAIT > night ? at + WAIT + 12 * HOUR : at + WAIT;
};
const policy = async (f, more) => {
  const { policy: now } = await f.api('/api/autonomy', { action: 'overview' });
  return f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...now, ...more } });
};
const asks = async (f) => (await f.api('/api/state')).managed.filter((m) => m.kind === 'ask');

test('기다리는 시간 · 병렬 업무도 정한 시간에 다시 부르고, 적지 않으면 120분이다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const fast = await f.job(['dots'], { delay_minutes: 30 }), usual = await f.job(['muse']);
  const byPickle = await made(f, ['duet'], { workflow: 'parallel', delay_minutes: 45 });
  const called = (id) => f.log().filter((r) => r.item_id === id).length;
  await steps(f, 29);
  assert.equal(f.log().length, 0);
  await steps(f, 30);
  assert.deepEqual([called(fast), called(byPickle), called(usual)], [1, 0, 0]);
  await steps(f, 44, 45);
  assert.deepEqual([called(byPickle), called(usual)], [1, 0]);
  await steps(f, 119);
  assert.equal(called(usual), 0);
  await steps(f, 120);
  assert.equal(called(usual), 1);
  // 시간을 적은 병렬 업무 둘만 기록 표에 한 줄씩 남는다(적지 않은 업무는 줄이 없다)
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_manage WHERE kind='term'").get().n, 2);
});

test('기다리는 시간 · 5분보다 짧거나 7일보다 길거나 숫자가 아니면 병렬 업무도 400이다', async (t) => {
  const f = room(t);
  await f.ready;
  const job = (delay_minutes) => ({ request_id: crypto.randomUUID(), title: '안내문', source: '1월 20일 14시', roles: ['dots'], dispatch: true, delay_minutes });
  for (const bad of [4, 10081, 30.5, '30']) await f.denied('/api/jobs', job(bad), undefined, 400);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 0);
  assert.ok((await f.api('/api/jobs', job(5))).id);
});

test('기다리는 시간 · 배정 요청에 적은 시간은 이음이 대신 맡긴 병렬 업무에도 이어진다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots']);
  const plan = await asked(f, { workflow: 'parallel', delay_minutes: 30 });
  await steps(f, 61);
  const job = jobOf(f, plan);
  assert.ok(job && job.flow === null, '이음이 병렬 업무로 맡겼다');
  await steps(f, 61 + 29);
  assert.equal(f.log().length, 0);
  await steps(f, 61 + 30);
  assert.ok(f.log().length > 0 && f.log().every((r) => r.item_id === job.id));
});

test('기한 알림 · 기다리는 비서마다 언제까지 기다리고 언제 넘기는지 알려 준다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const mine = await f.job(['dots', 'muse'], DOTS), auto = await made(f, ['muse'], { workflow: 'parallel', delay_minutes: 30 });
  const read = async () => (await f.api('/api/manage', { action: 'terms' })).terms;
  assert.deepEqual(await read(), [
    { id: mine, role: 'dots', since: ONE, due: ONE + 120 * 60, hand: ONE + 210 * 60, ask: true },
    { id: auto, role: 'muse', since: ONE, due: ONE + 30 * 60, hand: ONE + 120 * 60, ask: false },
  ]);
  // 결과가 오면 그 줄은 사라지고, 다음 차례는 맡은 때부터 센다
  f.at(10);
  await (await f.tool('muse'))('ieum_submit', { id: auto, text: '문안' });
  const dots = await f.tool('dots'), { version } = (await dots('ieum_get', { id: mine })).flow;
  await dots('ieum_submit', { id: mine, version, text: '확인', handoff: '14시' });
  assert.deepEqual(await read(), [{ id: mine, role: 'muse', since: ONE + 600, due: ONE + 600 + 120 * 60, hand: ONE + 600 + 210 * 60, ask: true }]);
  // 챙기기를 끄면 알릴 기한이 없다. 피클은 이 값을 읽지 못한다
  await policy(f, { manage: false });
  assert.deepEqual(await read(), []);
  await f.denied('/role-api/final', { id: mine, action: 'terms' }, await f.browser('pickle'), 400);
});

test('답 없는 물음 · 낮 2시간 동안 답이 없으면 권한 비서에게 넘기고, 되돌릴 수 있다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await f.job(['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  const [ask] = f.log('ask');
  assert.deepEqual([ask.role, ask.target, ask.at], ['dots', 'duet', ONE + 210 * 60]);
  assert.equal((await asks(f))[0].auto_at, ask.at + WAIT);
  assert.match(f.note().body, /2시간 안에 답이 없으면 이음이 넘깁니다/);
  await steps(f, 300, 329);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 330);
  const [hand, ...more] = f.log('hand');
  assert.equal(more.length, 0);
  assert.deepEqual([hand.role, hand.target, hand.actor, JSON.parse(hand.body).cause], ['dots', 'duet', 'system', 'quiet']);
  assert.equal(f.flow(id).active, 'duet');
  const { managed } = await f.api('/api/state'), line = managed.find((m) => m.kind === 'hand');
  assert.equal(managed.some((m) => m.kind === 'ask'), false);
  assert.deepEqual([line.id, line.role, line.target, line.why, line.undo], [id, 'dots', 'duet', 'quiet', true]);
  // 되돌리면 원래 담당이 다시 맡는다
  await f.api('/api/manage', { action: 'undo', id: line.record });
  assert.equal(f.flow(id).active, 'dots');
});

test('답 없는 물음 · 이음이 넘긴 것을 내가 되돌렸으면 그 비서를 다시 넘기지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await f.job(['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210, 330);
  const [hand] = f.log('hand');
  await f.api('/api/manage', { action: 'undo', id: hand.id });
  // 되돌린 뒤로는 닷츠를 기다린다. 다시 묻지도 넘기지도 않는다
  for (let m = 340; m <= 800; m += 10) await steps(f, m);
  assert.deepEqual([f.log('hand').length, f.log('ask').length, f.flow(id).active], [1, 1, 'dots']);
});

test('답 없는 물음 · 계속 기다리기를 누르거나 설정을 끄면 넘기지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const held = await f.job(['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  const [ask] = await asks(f);
  await f.api('/api/manage', { action: 'wait', id: ask.record });
  await steps(f, 330, 400, 460);
  assert.deepEqual([f.log('hand').length, f.flow(held).active], [0, 'dots']);
  // 설정을 끈 협업실은 예전처럼 묻고 기다린다. 물음에도 저절로 넘긴다는 말이 없다
  const g = room(t);
  await g.ready;
  await hands(g, ['dots', 'muse', 'duet']);
  await policy(g, { ask_hand: false });
  const kept = await g.job(['dots', 'muse'], DOTS);
  await steps(g, 120, 150, 210, 330, 400, 460);
  assert.deepEqual([g.log('ask').length, g.log('hand').length, g.flow(kept).active], [1, 0, 'dots']);
  assert.equal((await asks(g))[0].auto_at, undefined);
  assert.doesNotMatch(g.note().body, /2시간 안에/);
});

test('답 없는 물음 · 밤은 세지 않는다. 20시에 물었으면 다음 날 10시에 넘긴다', async (t) => {
  const f = room(t, { start: ONE + 3.5 * HOUR }); // 16:30
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await f.job(['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  const [ask] = f.log('ask'), due = answerBy(ask.at), minute = (at) => (at - (ONE + 3.5 * HOUR)) / 60;
  assert.equal(due, ONE + 3.5 * HOUR + 17.5 * HOUR);
  assert.equal((await asks(f))[0].auto_at, due);
  await steps(f, 330, 600, minute(due) - 1);
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [0, 'dots']);
  await steps(f, minute(due));
  assert.deepEqual(f.log('hand').map((r) => [r.role, r.target]), [['dots', 'duet']]);
});

test('답 없는 물음 · 맡을 비서가 없으면 넘기지 않고, 두 번 넘긴 뒤의 물음은 같은 규칙으로 넘긴다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['muse']);
  const alone = await f.job(['muse']);
  await steps(f, 120, 150, 210, 330, 400);
  assert.deepEqual(f.log('ask').map((r) => [r.item_id, r.target]), [[alone, null]]);
  assert.equal(f.log('hand').length, 0);
  assert.equal((await asks(f))[0].auto_at, undefined);
  // 두 번 넘긴 뒤 물은 것(twice)
  const g = room(t, { start: NINE });
  await g.ready;
  await hands(g, ['dots', 'muse', 'duet', 'gemini', 'grok']);
  const id = await made(g, ['dots', 'muse'], DOTS);
  await steps(g, 120, 150, 210, 330, 360, 420, 540, 570, 630, 700);
  const ask = g.log('ask').at(-1), due = answerBy(ask.at), minute = (at) => Math.ceil((at - NINE) / 60);
  assert.deepEqual([ask.role, ask.target, JSON.parse(ask.body).why, g.log('hand').length], ['gemini', 'grok', 'twice', 2]);
  await steps(g, minute(due) - 1);
  assert.equal(g.log('hand').length, 2);
  await steps(g, minute(due));
  assert.deepEqual(g.log('hand').map((r) => [r.role, r.target]).at(-1), ['gemini', 'grok']);
  assert.equal(g.flow(id).active, 'grok');
});

test('답 없는 물음 · 권한 비서를 그사이 껐으면 넘기지 않고 물음을 다음 비서로 고쳐 다시 2시간을 센다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await f.job(['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  assert.equal(f.log('ask')[0].target, 'duet');
  f.at(250);
  await off(f, 'duet');
  await steps(f, 330, 335);
  const [ask, ...more] = f.log('ask');
  assert.deepEqual([more.length, f.log('hand').length, ask.target, ask.at, JSON.parse(ask.body).why], [0, 0, 'gemini', ONE + 330 * 60, 'mine']);
  assert.deepEqual((await asks(f)).map((m) => [m.target, m.auto_at]), [['gemini', ONE + 450 * 60]]);
  await steps(f, 449);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 450);
  assert.deepEqual([f.log('hand').map((r) => r.target), f.flow(id).active], [['gemini'], 'gemini']);
  // 더 권할 비서가 없으면 물음만 남고 저절로 넘긴다는 말이 사라진다
  const g = room(t);
  await g.ready;
  await hands(g, ['dots', 'muse', 'duet']);
  const last = await g.job(['dots'], { delay_minutes: 120 });
  await steps(g, 120, 150, 210);
  g.at(250);
  await off(g, 'duet');
  await off(g, 'muse');
  await steps(g, 330, 335, 500);
  assert.deepEqual([g.log('hand').length, JSON.parse(g.row(last).roles)], [0, ['dots']]);
  assert.deepEqual((await asks(g)).map((m) => [m.target, m.why, m.auto_at]), [[null, 'none', undefined]]);
});

test('답 없는 물음 · 권한 비서를 이음이 부를 수 없으면 넘긴다고 말하지 않고, 물음도 그대로 둔다', async (t) => {
  const f = room(t);
  await f.ready;
  // 뮤즈와 듀엣은 연결만 되어 있고 이음이 부를 길(휴대폰 알림)이 없다. 내가 누르면 넘길 수 있지만 이음은 넘기지 않는다
  await hands(f, ['dots']);
  for (const role of ['muse', 'duet']) await (await f.tool(role))('ieum_checkin', {});
  const id = await f.job(['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  const [ask] = f.log('ask');
  assert.deepEqual([ask.target, ask.reason, JSON.parse(ask.body).why], ['duet', '맡을 비서가 없음', 'mine']);
  assert.deepEqual((await asks(f)).map((m) => [m.target, m.why, m.auto_at]), [['duet', 'mine', undefined]]);
  assert.doesNotMatch(f.note().body, /2시간 안에/);
  await steps(f, 330, 335, 460, 600);
  assert.deepEqual([f.log('hand').length, f.flow(id).active, f.log('ask').map((r) => r.at)], [0, 'dots', [ask.at]]);
  // 내가 누르면 넘어간다
  await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
  assert.equal(f.flow(id).active, 'duet');
});

test('답 없는 물음 · 피클이 먼저 물은 것은 이음이 물은 때부터 2시간을 센다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'pickle']);
  const id = await f.job(['dots', 'muse'], DOTS), pickle = await f.tool('pickle');
  f.go(20);
  assert.equal((await pickle('ieum_finalize', { id, action: 'hand', text: '급합니다' })).asked, true);
  assert.equal((await asks(f))[0].auto_at, undefined);
  // 피클이 물은 지 2시간이 지나도(140분) 이음은 넘기지 않는다
  await steps(f, 120, 150, 180);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 210);
  const [ask] = f.log('ask');
  assert.deepEqual([ask.actor, ask.at], ['system', ONE + 210 * 60]);
  await steps(f, 329);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 330);
  assert.equal(f.flow(id).active, 'duet');
});

test('설정 · 물음 넘기기는 처음에 켜져 있고, 이 칸을 모르는 옛 화면이 저장해도 값이 남는다', async (t) => {
  const f = room(t);
  await f.ready;
  const read = async () => (await f.api('/api/autonomy', { action: 'overview' })).policy;
  const save = (p) => f.api('/api/autonomy', { action: 'policy', confirm: true, policy: p });
  const { ask_hand, ...old } = await read();
  assert.equal(ask_hand, true);
  await save({ ...old, ask_hand: false });
  await save({ ...old, delay: 60 });
  assert.deepEqual([(await read()).ask_hand, (await read()).delay], [false, 60]);
  await f.denied('/api/autonomy', { action: 'policy', confirm: true, policy: { ...old, ask_hand: 'yes' } }, undefined, 400);
});
