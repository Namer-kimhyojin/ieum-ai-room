// 늦은 일 챙기기(worker/manager.js)의 겹치는 순간과 드문 흐름: 밤을 넘긴 업무, 합친 일, 되돌린 뒤의 글, 앞 버전에 다녀온 업무, 알림 묶기.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { everyStep, origin, owner, worker } from './project-fixture.mjs';
import { asked, DOTS, hands, jobOf, made, NINE, off, ONE, order, rolesOf, room, steps } from './manage-fixture.mjs';

const TASKS = { dots: '날짜 맞춰 보기', muse: '안내문 쓰기' };
const PAIR = { workflow: 'parallel', tasks: TASKS };
const HOUR = 3600;
const managed = async (f, kind) => (await f.api('/api/state')).managed.filter((m) => m.kind === kind);
const failed = (work) => work.then((r) => { throw Error('거절돼야 하는데 됨: ' + JSON.stringify(r)); }, (e) => e.message);
const hours = (f, list, start) => list.map((r) => Number(((r.at - start) / HOUR).toFixed(2)));

test('6시간이 지난 업무 · 비서가 방금 열었으면 한 시간 기다리고, 그 여유는 한 단계에 한 번뿐이다', async (t) => {
  // 5분 점검이 없는 설치본(ChatGPT Sites)처럼 요청 뒤 점검만 돈다
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), dots = await f.tool('dots');
  for (const m of [120, 151]) { f.at(m); await f.api('/api/state'); await f.cron(); }
  assert.equal(f.log().length, 2);
  f.at(361);
  assert.equal((await dots('ieum_next', {})).job.id, id);
  await f.cron();
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [0, 'dots']);
  await steps(f, 400);
  await dots('ieum_files', { op: 'write', id, name: '초안.md', kind: 'result', roles: ['pickle'], text: '# 초안' });
  await steps(f, 420);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 421);
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [1, 'duet'], '계속 미뤄지지 않는다');
  // 기다리는 동안 내면 그대로 받는다
  const g = room(t, { start: NINE });
  await g.ready;
  await hands(g, ['dots', 'muse', 'duet']);
  const next = await made(g, ['dots', 'muse'], DOTS), late = await g.tool('dots');
  await steps(g, 120, 151);
  g.at(361);
  await late('ieum_next', {});
  await steps(g, 400);
  const out = await late('ieum_submit', { id: next, version: 1, text: '검증 결과', handoff: '맞음' });
  assert.deepEqual([out.kept, g.row(next).dots], [undefined, '검증 결과']);
});

test('밤을 넘긴 업무 · 아침에 앱을 연 비서에게서 바로 빼앗지 않는다', async (t) => {
  const f = room(t, { start: ONE + 5 * HOUR }); // 18:00
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), dots = await f.tool('dots');
  await steps(f, 120, 150, 210, 400, 15 * 60); // 다음 날 09:00
  f.at(15 * 60 + 3);
  await dots('ieum_next', {});
  await steps(f, 15 * 60 + 30, 15 * 60 + 60);
  assert.equal(f.log('hand').length, 0);
  assert.equal((await dots('ieum_submit', { id, version: 1, text: '검증 결과', handoff: '맞음' })).kept, undefined);
  assert.equal(f.row(id).dots, '검증 결과');
});

test('휴대폰으로 부르는 비서 · 밤에는 부르지 않고 밤 시간을 빼고 센다. 아침에 울린 뒤 90분은 준다', async (t) => {
  // 22:01에 맡김 → 밤 시간은 세지 않아 11:00·11:30에 부르고 12:30에 넘긴다
  const f = room(t, { start: ONE + 9 * HOUR + 60 });
  await f.ready;
  await hands(f, ['muse', 'duet']);
  const id = await made(f, ['muse'], { workflow: 'parallel' }), nine = ONE + 20 * HOUR;
  for (let m = 5; m <= 15 * 60; m += 5) { f.at(m); await f.cron(); }
  assert.deepEqual([hours(f, f.log(), nine), hours(f, f.log('hand'), nine)].map((l) => l.map((h) => Math.floor(h * 2) / 2)), [[2, 2.5], [3.5]]);
  assert.deepEqual(rolesOf(f.row(id)), ['duet']);
  // 18:55에 맡김 → 20:55에 부름, 다음은 아침 9시 25분. 그날 처음 울린 때부터 90분은 기다린다
  const g = room(t, { start: ONE + 5 * HOUR + 55 * 60 });
  await g.ready;
  await hands(g, ['muse', 'duet']);
  await made(g, ['muse'], { workflow: 'parallel' });
  for (let m = 5; m <= 17 * 60; m += 5) { g.at(m); await g.cron(); }
  const [one, two] = g.log(), [hand] = g.log('hand');
  assert.deepEqual([one.at, two.at], [g.log()[0].at, nine + 25 * 60]);
  assert.equal(hand.at, two.at + 90 * 60);
  // 이음이 바로 부를 수 있는 비서는 밤에도 그대로 챙긴다
  const h = room(t, { start: ONE + 9 * HOUR });
  await h.ready;
  await h.dots();
  await made(h, ['dots'], { workflow: 'parallel' });
  await steps(h, 120, 150);
  assert.equal(h.log().length, 2);
});

test('합친 일 · 합치기 전에 받은 지시로 쓴 글은 완성으로 받지 않고, 더해진 일을 알려 다시 받는다', async (t) => {
  const ways = {
    late: (f) => steps(f, 210),
    button: (f, id) => { f.at(125); return f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'muse' }); },
    off: (f) => { f.at(125); return off(f, 'dots'); },
  };
  for (const [way, merge] of Object.entries(ways)) {
    const f = room(t, { start: NINE });
    await f.ready;
    await hands(f, ['dots', 'muse']);
    const id = await made(f, ['dots', 'muse'], PAIR), muse = await f.tool('muse'), send = (text) => muse('ieum_submit', { id, text });
    await steps(f, 120);
    if (way === 'late') await steps(f, 150);
    await muse('ieum_next', {});
    await merge(f, id);
    assert.deepEqual([rolesOf(f.row(id)), JSON.parse(f.log('hand')[0].body).mode], [['muse'], 'merge'], way);
    const why = await failed(send('안내문만 쓴 글'));
    assert.match(why, /닷츠의 일도 맡았습니다/);
    assert.match(why, /날짜 맞춰 보기/);
    assert.deepEqual([f.row(id).muse, JSON.parse(f.log('late')[0].body).text, f.open('muse').length], [null, '안내문만 쓴 글', 1], way);
    // 연결이 끊겨 같은 글이 곧바로 한 번 더 와도 같다
    await failed(send('안내문만 쓴 글'));
    assert.deepEqual([f.row(id).muse, f.log('late').length], [null, 1]);
    // 새 지시를 열었으면 받는다. 열지 않았어도 알림을 받고 고쳐 쓴 글이면 받는다
    if (way === 'late') {
      f.go(1);
      assert.match((await muse('ieum_get', { id })).brief.task, /안내문 쓰기[\s\S]*날짜 맞춰 보기/);
    }
    await send('안내문과 날짜 확인');
    assert.equal(f.row(id).muse, '안내문과 날짜 확인');
  }
  // 합친 뒤에 처음 연 비서는 한 번에 받는다
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse']);
  const id = await made(f, ['dots', 'muse'], PAIR), muse = await f.tool('muse');
  await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'muse' });
  await muse('ieum_next', {});
  await muse('ieum_submit', { id, text: '모두 쓴 글' });
  assert.equal(f.row(id).muse, '모두 쓴 글');
  // 알림을 보고도 같은 글을 다시 내면(2분 뒤) 막아 두지 않고 받는다
  const next = await made(f, ['dots', 'muse'], PAIR);
  await f.api('/api/manage', { action: 'hand', id: next, target: 'dots', to: 'muse' });
  await failed(muse('ieum_submit', { id: next, text: '두 일을 이미 함께 쓴 글' }));
  f.go(3);
  await muse('ieum_submit', { id: next, text: '두 일을 이미 함께 쓴 글' });
  assert.equal(f.row(next).muse, '두 일을 이미 함께 쓴 글');
});

test('겹침 · 합치는 순간 내도 넘겨받은 일이 빠진 채 끝나지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse']);
  const id = await made(f, ['dots', 'muse'], PAIR), muse = await f.tool('muse');
  await muse('ieum_next', {});
  f.go(5);
  const merge = () => f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'muse' }), send = () => muse('ieum_submit', { id, text: '안내문만 쓴 글' });
  const seen = new Set();
  const check = () => {
    const row = f.row(id), alone = rolesOf(row).length === 1;
    seen.add(alone);
    assert.equal(row.muse, alone ? null : '안내문만 쓴 글');
    if (alone) assert.equal(f.log('late').length, 1);
  };
  await everyStep(f, merge, send, check, /ieum_(job|manage)/);
  await everyStep(f, send, merge, check, /ieum_(job|manage)/);
  assert.equal(seen.size, 2);
});

test('되돌린 뒤 · 새 담당이 쓰던 글은 보관하고, 원래 담당은 처음 받은 번호로 낼 수 있다', async (t) => {
  for (const more of [{ ...DOTS, tasks: TASKS }, PAIR]) {
    const f = room(t, { start: NINE });
    await f.ready;
    await hands(f, ['dots', 'muse', 'duet']);
    const id = await made(f, ['dots', 'muse'], more), seq = more !== PAIR, dots = await f.tool('dots'), duet = await f.tool('duet');
    if (!seq) await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
    await dots('ieum_next', {});
    await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
    await duet('ieum_next', {});
    f.go(10);
    await f.api('/api/manage', { action: 'undo', id: f.log('hand')[0].id });
    const out = await duet('ieum_submit', { id, text: '듀엣 글', ...(seq ? { version: 2, handoff: '듀엣' } : {}) });
    assert.equal(out.kept, true);
    assert.match(out.message, /^닷츠에게 되돌렸습니다\. 보낸 글은 보관했습니다/);
    assert.deepEqual(f.log('late').map((r) => [r.role, JSON.parse(r.body).text]), [['duet', '듀엣 글']]);
    const back = await dots('ieum_submit', { id, text: '검증 결과', ...(seq ? { version: 1, handoff: '맞음' } : {}) });
    assert.deepEqual([back.kept, f.row(id).dots, f.row(id).duet], [undefined, '검증 결과', null]);
    if (seq) assert.deepEqual([f.flow(id).active, f.flow(id).packets], ['muse', { dots: '맞음' }]);
  }
  // 두 번 넘기고 두 번 되돌려도 같다. 다음 차례로 간 뒤에는 옛 번호를 받지 않는다
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await made(f, ['dots', 'muse'], DOTS), dots = await f.tool('dots'), muse = await f.tool('muse');
  for (const to of ['duet', 'gemini']) {
    await f.api('/api/manage', { action: 'hand', id, target: 'dots', to });
    await f.api('/api/manage', { action: 'undo', id: f.log('hand').at(-1).id });
  }
  await dots('ieum_submit', { id, version: 1, text: '검증 결과', handoff: '맞음' });
  assert.equal(f.row(id).dots, '검증 결과');
  assert.match(await failed(muse('ieum_submit', { id, version: 1, text: '문안' })), /바뀌었습니다/);
});

test('되돌리기 · 합쳤던 다음 담당이 쓰던 글도 보관한다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse']);
  const id = await made(f, ['dots', 'muse'], { ...DOTS, tasks: TASKS }), muse = await f.tool('muse');
  await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'muse' });
  await muse('ieum_next', {});
  await f.api('/api/manage', { action: 'undo', id: f.log('hand')[0].id });
  const out = await muse('ieum_submit', { id, version: 2, text: '두 일을 함께 쓴 글' });
  assert.match(out.message, /^닷츠에게 되돌렸습니다/);
  assert.equal(JSON.parse(f.log('late')[0].body).text, '두 일을 함께 쓴 글');
});

test('되돌리기 · 뒤 차례만 되돌리면 단계 번호가 그대로라 지금 비서의 제출을 받는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['muse', 'dots'], { ...order, order: ['muse', 'dots'] }), muse = await f.tool('muse');
  await muse('ieum_next', {});
  const called = f.open('muse')[0].event_id;
  await off(f, 'dots');
  assert.deepEqual([f.flow(id).sequence, f.flow(id).version], [['muse', 'duet', 'pickle'], 1]);
  await off(f, 'dots', true);
  await f.api('/api/manage', { action: 'undo', id: f.log('hand')[0].id });
  assert.deepEqual([f.flow(id).sequence, f.flow(id).version, f.open('muse')[0].event_id], [['muse', 'dots', 'pickle'], 1, called]);
  await muse('ieum_submit', { id, version: 1, text: '뮤즈 글', handoff: '뮤즈 글' });
  assert.deepEqual([f.row(id).muse, f.flow(id).active], ['뮤즈 글', 'dots']);
});

test('앞 버전에 다녀온 업무 · 같은 비서에게 돌아왔거나 다시 열었으면 그때부터 센다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const back = await made(f, ['dots', 'muse'], DOTS), again = await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 120, 150);
  assert.equal(f.log().length, 4);
  // 앞 버전(커밋 1de0130)은 since를 모르므로 그대로 두고 번호·시각·기록만 바꾼다
  const older = (id, version, minutes, ...events) => {
    const flow = f.flow(id);
    f.sql.prepare('UPDATE ieum_job SET flow=? WHERE id=?').run(JSON.stringify({ ...flow, version, updated_at: NINE + minutes * 60, history: [...flow.history, ...events.map(([action, at, role, target]) => ({ action, role, target, at: NINE + at * 60 }))] }), id);
  };
  older(back, 3, 200, ['submit', 170, 'dots'], ['return', 200, 'muse', 'dots']);
  older(again, 2, 203);
  await steps(f, 210, 215);
  assert.deepEqual([f.log('hand').length, f.flow(back).active, f.flow(again).active], [0, 'dots', 'dots']);
  await steps(f, 319);
  assert.equal(f.log().length, 4);
  await steps(f, 325);
  assert.equal(f.log().length, 6, '돌아온 때부터 두 시간 뒤에 다시 부른다');
});

test('겹침 · 두 비서를 거의 동시에 꺼도, 맡을 비서가 남아 있으면 단계가 사라지지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await made(f, ['muse', 'dots'], { ...order, order: ['muse', 'dots'] });
  const check = (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    assert.deepEqual([f.flow(id).sequence, rolesOf(f.row(id))], [['muse', 'gemini', 'pickle'], ['muse', 'gemini']]);
  };
  assert.ok(await everyStep(f, () => off(f, 'dots'), () => off(f, 'duet'), check, /ieum_(job|manage|role_switch)/) > 5);
});

test('겹침 · 자료를 올리는 순간 담당이 넘어가면 새 담당이 그 자료를 연다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], PAIR), duet = await f.tool('duet');
  const up = () => f.api('/api/files', { op: 'write', id, name: '원문.md', kind: 'source', roles: ['dots', 'muse'], text: '# 원문' });
  const give = () => f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
  const check = async (made) => {
    if (made instanceof Error) throw made;
    assert.deepEqual(JSON.parse(f.sql.prepare('SELECT roles FROM ieum_file').get().roles).sort(), ['duet', 'muse']);
    assert.equal((await duet('ieum_files', { op: 'text', file_id: made.file.file_id })).text, '# 원문');
  };
  assert.ok(await everyStep(f, up, give, (r) => check(r.act), /ieum_(job|file|manage)/) > 2);
  await everyStep(f, give, up, (r) => check(r.other), /ieum_(job|file|manage)/);
});

test('겹침 · 결과물 파일을 보내는 순간 넘어가면 파일을 지우지 않고 보관했다고 알린다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], { ...PAIR, deliverables: [{ kind: 'research', role: 'dots' }] }), { key } = await f.api('/api/key', { role: 'dots' });
  const item = f.sql.prepare('SELECT id FROM ieum_deliverable WHERE job_id=? ORDER BY position').get(id).id;
  const up = async () => {
    const body = '# 조사 결과', r = await worker.fetch(new Request(origin + '/api/v1/files/upload?deliverable=' + item + '&name=' + encodeURIComponent('조사.md'),
      { method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Length': String(Buffer.byteLength(body)) }, body }), f.env);
    return { status: r.status, ...(await r.json()) };
  };
  let kept = 0;
  await everyStep(f, up, () => f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' }), ({ act }) => {
    if (act instanceof Error) throw act;
    const row = f.sql.prepare('SELECT role,status FROM ieum_deliverable WHERE id=?').get(item), files = f.sql.prepare('SELECT file_id FROM ieum_file').all();
    assert.equal(act.status, 200, act.error);
    if (!act.kept && act.deliverable) return assert.deepEqual([{ ...row }, files.length], [{ role: 'dots', status: 'submitted' }, 1]);
    assert.match(act.message, /^이미 듀엣에게 넘겼습니다/);
    assert.equal(row.role, 'duet');
    if (!act.kept) return assert.equal(files.length, 0);
    kept++;
    assert.match(act.message, /보낸 파일은 보관했습니다/);
    assert.equal(files.length, 1);
    assert.equal(JSON.parse(f.log('late')[0].body).file_id, files[0].file_id);
  }, /ieum_(job|file|manage|deliverable)/);
  assert.ok(kept > 0);
});

test('늦게 온 것 · 다른 글이면 따로 남기고, 한 번 넘긴 일에 열 줄까지만 남긴다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), dots = await f.tool('dots'), send = (more) => dots('ieum_submit', { id, version: 1, handoff: '맞음', ...more });
  await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
  await send({ text: '검증 결과 전문' });
  await send({ text: '검증 결과 전문' });
  await dots('ieum_submit', { id, version: 1, action: 'issue', text: '버전이 맞지 않습니다' });
  assert.deepEqual(f.log('late').map((r) => JSON.parse(r.body)).map((b) => [b.what, b.text]), [['submit', '검증 결과 전문'], ['issue', '버전이 맞지 않습니다']]);
  for (let i = 0; i < 8; i++) assert.equal((await send({ text: '고친 글 ' + i })).kept, true);
  const last = await send({ text: '열한 번째 글' });
  assert.deepEqual([last.ok, last.kept, f.log('late').length], [true, false, 10]);
  assert.doesNotMatch(last.message, /보관했습니다/);
});

test('겹침 · 뒤 차례 비서를 끄는 순간 지금 비서가 내도 한 번에 받는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['muse', 'dots'], { ...order, order: ['muse', 'dots'] }), muse = await f.tool('muse');
  await everyStep(f, () => muse('ieum_submit', { id, version: 1, text: '뮤즈 글', handoff: '뮤즈 글' }), () => off(f, 'dots'), (r) => {
    if (r.act instanceof Error) throw r.act;
    assert.deepEqual([f.row(id).muse, f.flow(id).active, f.flow(id).sequence], ['뮤즈 글', 'duet', ['muse', 'duet', 'pickle']]);
  });
});

test('겹침 · 이음이 나눠 맡기는 순간 고른 비서를 꺼도, 남은 비서에게 맡기고 알림을 보내지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots', 'gemini']);
  const plan = await asked(f);
  f.at(61);
  await everyStep(f, () => f.cron(), () => off(f, 'dots'), (r) => {
    if (r.act instanceof Error) throw r.act;
    assert.deepEqual([!!jobOf(f, plan), f.log('ask').length], [true, 0]);
    assert.ok(!rolesOf(jobOf(f, plan)).includes('dots'));
  }, /ieum_(job|manage|plan_request|role_switch|deliverable)/);
});

test('겹침 · 업무를 등록하는 순간 결과물 담당을 꺼도 결과물이 꺼진 비서에게 남지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const pickle = await f.tool('pickle'), args = { request_id: 'one', title: '안내문', source: '1월 20일 14시', roles: ['dots', 'muse'], workflow: 'parallel', deliverables: [{ kind: 'research', role: 'dots' }], report: { role: 'dots', format: 'docx' } };
  await everyStep(f, () => pickle('ieum_create', args), () => off(f, 'dots'), (r) => {
    const job = f.sql.prepare('SELECT * FROM ieum_job').get();
    if (!job) return assert.ok(r.act instanceof Error);
    if (r.act instanceof Error) throw r.act;
    const rows = f.sql.prepare('SELECT kind,role FROM ieum_deliverable ORDER BY position').all().map((d) => [d.kind, d.role]);
    assert.deepEqual([rolesOf(job).includes('dots'), rows], [false, [['research', 'duet'], ['doc', 'pickle']]]);
    assert.deepEqual(JSON.parse(job.deliverables).map((d) => [d.kind, d.role]), rows);
  }, /ieum_(job|manage|role_switch|deliverable)/);
});

test('되돌리기 단추 · 새 담당이 결과물만 먼저 냈으면 보이지 않는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], { ...PAIR, deliverables: [{ kind: 'research', role: 'dots' }] }), duet = await f.tool('duet');
  const out = await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
  assert.equal((await managed(f, 'hand'))[0].undo, true);
  const item = f.sql.prepare('SELECT id FROM ieum_deliverable WHERE job_id=? ORDER BY position').get(id).id;
  await duet('ieum_files', { op: 'submit', id, deliverable_id: item, fallback_text: '조사 요약', reason: '파일을 못 만듦' });
  assert.equal((await managed(f, 'hand'))[0].undo, false);
  await f.denied('/api/manage', { action: 'undo', id: out.record }, undefined, 409);
});

test('겹침 · [계속 기다리기]와 피클의 넘기기는 하나만 된다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini', 'grok']);
  const id = await made(f, ['dots', 'muse'], DOTS), pickle = await f.tool('pickle');
  for (const to of ['duet', 'gemini']) await pickle('ieum_finalize', { id, action: 'hand', to });
  await steps(f, 120, 150, 210);
  const [ask] = await managed(f, 'ask');
  assert.deepEqual([ask.role, ask.why], ['gemini', 'twice']);
  const give = () => pickle('ieum_finalize', { id, action: 'hand' }), wait = () => f.api('/api/manage', { action: 'wait', id: ask.record });
  const seen = new Set();
  const check = (gave, waited) => {
    const went = f.flow(id).active !== 'gemini';
    seen.add(went);
    assert.deepEqual([gave instanceof Error, waited instanceof Error], [!went, went]);
    if (went) assert.match(waited.message, /이미 넘어갔/);
  };
  assert.ok(await everyStep(f, give, wait, (r) => check(r.act, r.other), /ieum_(job|manage)/) > 3);
  await everyStep(f, wait, give, (r) => check(r.other, r.act), /ieum_(job|manage)/);
  assert.equal(seen.size, 2);
});

test('내가 정한 결과물 담당 · 바꾸지 않고 묻는다. 이음이 바꾼 담당에는 ‘지정’이라고 적지 않는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini', 'grok']);
  const plan = await asked(f, { roles: ['gemini', 'muse'], workflow: 'parallel', deliverables: [{ kind: 'image', role: 'gemini' }] }), pickle = await f.tool('pickle');
  const { id } = await pickle('ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['gemini', 'muse'] });
  await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
  await steps(f, 120, 150, 210);
  assert.deepEqual([rolesOf(f.row(id)), (await managed(f, 'ask')).map((m) => [m.role, m.target, m.why])], [['muse', 'gemini'], [['gemini', 'dots', 'mine']]], '그림을 만들 수 있는 비서를 권한다');
  // 피클이 정한 담당은 넘기되, 만들 수 있는 비서에게 준다
  const own = await made(f, ['gemini'], { workflow: 'parallel', deliverables: [{ kind: 'image', role: 'gemini' }] });
  const from = f.now();
  for (const m of [120, 150, 210]) { f.at((from - NINE) / 60 + m); await f.cron(); }
  const [item] = JSON.parse(f.row(own).deliverables);
  assert.equal(item.role, 'dots');
  assert.equal(item.fallback, false);
  assert.doesNotMatch(item.reason, /지정/);
});

test('담당 고르기 · 지금 늦은 비서에게는 합치지 않고, 하루 안에 답이 없던 비서는 맨 뒤로 보낸다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse']);
  const id = await made(f, ['dots', 'muse'], PAIR);
  await steps(f, 120, 150, 210);
  assert.deepEqual([f.log('hand').length, f.log('ask').map((r) => [r.role, r.target]).sort()], [0, [['dots', null], ['muse', null]]]);
  assert.equal(rolesOf(f.row(id)).length, 2);
  // 두 번 불러도 안 온 듀엣은 새 담당으로 뽑지 않고, 남은 비서가 그뿐이면 나에게 묻는다
  const g = room(t, { start: NINE });
  await g.ready;
  await hands(g, ['duet', 'gemini', 'muse']);
  const slow = await made(g, ['duet'], { workflow: 'parallel' });
  await steps(g, 120, 150);
  await made(g, ['muse'], { workflow: 'parallel' });
  await steps(g, 270, 300, 360);
  assert.deepEqual(g.log('hand').filter((r) => r.item_id !== slow).map((r) => [r.role, r.target]), [['muse', 'gemini']]);
  const h = room(t, { start: NINE });
  await h.ready;
  await hands(h, ['duet', 'muse']);
  await made(h, ['duet'], { workflow: 'parallel' });
  await steps(h, 120, 150);
  const only = await made(h, ['muse'], { workflow: 'parallel' });
  await steps(h, 270, 300, 360);
  assert.equal(h.log('hand').filter((r) => r.item_id === only).length, 0);
  assert.deepEqual((await managed(h, 'ask')).filter((m) => m.id === only).map((m) => [m.target, m.why]), [['duet', 'slow']]);
  // 다시 다녀갔으면 뒤로 보내지 않는다
  await (await h.tool('duet'))('ieum_checkin', {});
  const next = await made(h, ['muse'], { workflow: 'parallel' });
  for (const m of [120, 30, 60]) { h.go(m); await h.cron(); }
  assert.deepEqual(h.log('hand').filter((r) => r.item_id === next).map((r) => r.target), ['duet']);
});

test('대신 배정 · 두 번 불러도 답이 없던 비서는 다른 비서가 있으면 새 업무에 넣지 않는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  await made(f, ['dots'], { workflow: 'parallel' });
  await steps(f, 120, 150);
  const plan = await asked(f, { title: '정원 수치 검토', source: '정원 40명과 신청 42명이 맞는지 확인', roles: ['dots'] });
  f.go(61);
  await f.cron();
  assert.deepEqual(rolesOf(jobOf(f, plan)), ['duet']);
});

test('알림 묶기 · 같은 때 늦은 일은 한 번에 부르고, 넘기고, 묻는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await f.phone(['pickle', 'muse']);
  await f.tool('muse');
  for (let i = 0; i < 6; i++) await made(f, ['muse'], { workflow: 'parallel', title: '글 ' + i });
  const rang = () => { const n = f.sent.phone; f.sent.phone = 0; return n; };
  rang();
  await steps(f, 120, 125, 130);
  assert.deepEqual([f.log().length, rang()], [6, 1]);
  await steps(f, 150, 155, 160);
  assert.deepEqual([f.log().length, rang()], [12, 1]);
  await steps(f, 210, 215, 220);
  assert.deepEqual([f.log('ask').length, rang()], [6, 1]);
  // 업무 하나에 늦은 비서가 셋이면 한 번에 넘기고, 새 담당은 한 번만 부른다
  const g = room(t, { start: NINE });
  await g.ready;
  await hands(g, ['duet', 'muse', 'dots', 'gemini']);
  const id = await made(g, ['muse', 'dots', 'gemini'], { workflow: 'parallel' });
  await steps(g, 120, 150);
  g.sent.phone = 0;
  await steps(g, 210, 215, 220);
  assert.deepEqual([g.log('hand').map((r) => r.target), new Set(g.log('hand').map((r) => r.at)).size, rolesOf(g.row(id)), g.sent.phone], [['duet', 'duet', 'duet'], 1, ['duet'], 1]);
  // 세 가지 일의 번호가 이어진다
  const { task } = (await (await g.tool('duet'))('ieum_get', { id })).brief;
  assert.match(task, /① [^①]*\n② [^①②]*\n③ [^①②③]*$/);
});

test('늦게 온 글 쓰기 · 새 담당이 아직 안 냈으면 업무함에서 그 글을 쓰고, 옛 담당을 다시 부르지 않는다', async (t) => {
  for (const more of [{ ...DOTS, tasks: TASKS }, PAIR]) {
    const f = room(t, { start: NINE });
    await f.ready;
    await hands(f, ['dots', 'muse', 'duet']);
    // 정리 문서를 닷츠가 맡으면 그 일로 다시 불리므로 피클에게 맡긴다
    const id = await made(f, ['dots', 'muse'], { ...more, report: { role: 'pickle', format: 'docx' } }), seq = more !== PAIR, dots = await f.tool('dots');
    if (!seq) await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
    await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
    assert.equal((await managed(f, 'hand'))[0].late, undefined);
    f.go(5);
    await dots('ieum_submit', { id, text: '검증 결과', ...(seq ? { version: 1, handoff: '맞음' } : {}) });
    await dots('ieum_submit', { id, text: '문제가 있습니다', action: 'issue', ...(seq ? { version: 1 } : {}) });
    const [line] = await managed(f, 'hand');
    assert.deepEqual([line.late, line.undo, line.at], [true, true, f.now()]);
    const out = await f.api('/api/manage', { action: 'undo', id: line.record });
    assert.match(out.message, /닷츠가 늦게 보낸 글을 썼습니다/);
    const row = f.row(id);
    assert.deepEqual([row.dots, row.duet, rolesOf(row).sort(), f.open('dots').length, f.open('duet').length], ['검증 결과', null, ['dots', 'muse'], 0, 0]);
    assert.ok(row.dots_via);
    if (seq) assert.deepEqual([f.flow(id).active, f.flow(id).packets, f.open('muse').length], ['muse', { dots: '맞음' }, 1]);
    assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_progress WHERE item_id=? AND role='dots' AND stage='submitted'").get(id).n, 1);
  }
});

test('늦게 온 글 쓰기 · 새 담당도 오지 않으면 다른 비서를 또 부르지 않고 그 글을 쓴다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  assert.equal(f.flow(id).active, 'duet');
  f.go(5);
  await (await f.tool('dots'))('ieum_submit', { id, version: 1, text: '검증 결과', handoff: '맞음' });
  await steps(f, 330, 360, 420);
  assert.deepEqual([f.log('hand').length, f.log('ask').length, f.row(id).dots, f.flow(id).active, f.open('gemini').length], [1, 0, '검증 결과', 'muse', 0]);
  const [line] = await managed(f, 'hand');
  assert.deepEqual([line.undone, line.used, line.undo], [true, true, false]);
});

test('내가 받을 비서를 골라 넘겼으면 · 그 비서가 늦어도 바꾸지 않고 묻는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await made(f, ['dots', 'muse'], DOTS);
  await f.api('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' });
  await steps(f, 120, 150, 210);
  assert.deepEqual([f.log('hand').length, f.flow(id).active, (await managed(f, 'ask')).map((m) => [m.role, m.target, m.why])], [1, 'duet', [['duet', 'gemini', 'mine']]]);
});

test('휴대폰 글 · 다시 부른 것과 넘긴 것은 어느 업무인지 알리고, 새 요청과 구분한다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['muse', 'gemini']);
  await made(f, ['muse'], { workflow: 'parallel' });
  assert.equal(f.note().title, '이음 · 새 요청 1건');
  await steps(f, 120);
  assert.deepEqual(f.note(), { title: '이음 · 뮤즈가 늦습니다', body: '#1 안내문 · 뮤즈 앱에서 “이음 업무 확인해줘”라고 보내세요.' });
  await steps(f, 150, 210);
  assert.deepEqual(f.note(), { title: '이음 · 제미나이가 대신 맡았습니다', body: '#1 안내문 · 제미나이 앱에서 “이음 업무 확인해줘”라고 보내세요.' });
  // 새 요청과 함께 가면 따로 센다
  const g = room(t, { start: NINE });
  await g.ready;
  await hands(g, ['muse', 'gemini']);
  await made(g, ['muse'], { workflow: 'parallel' });
  await g.pause();
  await g.resume();
  g.go(125);
  g.env.quiet = true;
  g.sql.prepare("INSERT INTO ieum_job(owner,request_id,title,source,created_at,roles,automatic,created_via) VALUES(?,'x','새 일','글',?,'[\"gemini\"]',1,'피클')").run(owner, g.now());
  await g.cron();
  assert.match(g.note().title, /새 요청 1건/);
  assert.match(g.note().title + g.note().body, /늦|다시/);
});

test('대신 배정 · 고르지 않은 비서가 들어가면 까닭을 함께 남긴다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet']);
  const plan = await asked(f, { title: '토요일 글', source: '소금빵 소개 글을 써 주세요', roles: ['muse'] });
  await steps(f, 61);
  assert.deepEqual(rolesOf(jobOf(f, plan)), ['duet']);
  const [line] = await managed(f, 'assign');
  assert.deepEqual([line.roles, line.out], [['duet'], [{ role: 'muse', why: 'link' }]]);
  await hands(f, ['duet', 'muse']);
  const next = await asked(f);
  f.go(61);
  await f.cron();
  assert.ok(jobOf(f, next));
  assert.equal((await managed(f, 'assign'))[0].out, undefined);
});

// ── 화면(ui/care.js) ──
function screen(state) {
  const calls = [], toasts = [];
  const ctx = {
    canPost: () => true, DEMO: false, state, names: { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록', owner: '관리자' },
    isOwner: () => true, careShut: () => false, time: () => '14:05', h: (s) => String(s).replaceAll('<', '&lt;'),
    api: async (path, body) => { calls.push([path, JSON.parse(JSON.stringify(body))]); return { ok: true, message: '됐습니다.' }; },
    load: async () => {}, toast: (s) => toasts.push(s), render() {}, document: { getElementById: () => null },
  };
  runInNewContext(readFileSync('ui/care.js', 'utf8') + '\nthis.ui={careBand,careClick,manageBand};', ctx);
  return { calls, toasts, ...ctx.ui };
}
const ask = (id, role, more) => ({ record: id * 100 + role.length, id, title: '안내문', kind: 'ask', role, target: 'duet', actor: 'system', at: 1, count: 1, waiting: true, why: 'mine', ...more });

test('묻는 화면 · 한 업무에 늦은 비서가 둘이어도 한 줄로 묻고, 단추 하나로 모두 처리한다', async () => {
  const both = [ask(1, 'muse'), ask(1, 'dots', { record: 7 })], s = screen({ managed: [...both, ask(2, 'gemini')], care: [] }), html = s.careBand();
  assert.equal([...html.matchAll(/<li class="todo care-ask"/g)].length, 2);
  assert.match(html, /뮤즈·닷츠의 결과가 오지 않음\(내가 고른 담당\)\. 듀엣에게 넘길까요\?/);
  assert.doesNotMatch(html, /undefined|null/);
  await s.careClick('hand', 1);
  assert.deepEqual(s.calls, [['manage', { action: 'hand', id: 1, target: 'muse', to: 'duet' }], ['manage', { action: 'hand', id: 1, target: 'dots', to: 'duet' }]]);
  s.calls.length = 0;
  await s.careClick('wait', 1);
  assert.deepEqual(s.calls, [['manage', { action: 'wait', id: both[0].record }], ['manage', { action: 'wait', id: 7 }]]);
  // 권하는 비서가 다르거나 한쪽만 있어도 한 줄이다
  assert.match(screen({ managed: [ask(1, 'muse'), ask(1, 'dots', { target: 'gemini' })] }).careBand(), /뮤즈·닷츠의 결과가 오지 않음\(내가 고른 담당\)\. 듀엣·제미나이에게 넘길까요\?/);
  assert.match(screen({ managed: [ask(1, 'dots', { why: 'slow' })] }).careBand(), /듀엣에게 넘길까요\? 듀엣도 최근에 답이 없었습니다/);
});

test('이음이 챙긴 일 화면 · 이름과 늦게 온 글, 대신 맡긴 까닭', async () => {
  const hand = { record: 5, id: 41, title: '안내문', kind: 'hand', role: 'dots', target: 'duet', actor: 'system', at: 1, count: 1, waiting: false, why: 'late', undo: true };
  const text = (m) => /<span>([^<]*) · 14:05<\/span>/.exec(screen({ managed: [m] }).manageBand())[1];
  const html = screen({ managed: [{ ...hand, late: true }] }).manageBand();
  assert.match(html, /aria-label="이음이 챙긴 일"><h2>이음이 챙긴 일/);
  assert.doesNotMatch(html, /피클이 챙긴 일/);
  assert.equal(text({ ...hand, late: true }), '듀엣에게 넘긴 뒤 닷츠의 글이 늦게 왔습니다');
  assert.match(html, /data-care="undo" data-id="5"[^>]*>이 글 쓰기</);
  assert.equal(text({ ...hand, undo: false, undone: true, used: true }), '듀엣에게 넘겼다가 닷츠가 늦게 보낸 글을 썼습니다');
  const given = { record: 6, id: 42, title: '글', kind: 'assign', actor: 'system', at: 1, roles: ['duet'] };
  assert.equal(text(given), '피클이 오지 않아 듀엣에게 나눠 맡겼습니다');
  assert.equal(text({ ...given, out: [{ role: 'muse', why: 'link' }] }), '피클이 오지 않고 뮤즈가 연결되지 않아 듀엣에게 맡겼습니다');
  assert.equal(text({ ...given, out: [{ role: 'dots', why: 'off' }, { role: 'grok', why: 'slow' }] }), '피클이 오지 않고 닷츠가 꺼져 있고 그록이 답이 없어 듀엣에게 맡겼습니다');
});
