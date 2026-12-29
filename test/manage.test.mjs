// 늦은 일 챙기기(worker/manager.js): 맡은 지 2시간이 지나도 결과가 없으면 이음이 그 비서를 다시 부른다(독려).
// 실제 앱·외부 주소는 쓰지 않는다. 빌드한 Worker와 메모리 DB, 가짜 시계와 가짜 fetch만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { account, everyStep, origin, overlap, owner, worker } from './project-fixture.mjs';
import { asked, DOTS, hands, hex, jobOf, LINE, made, NINE, off, ONE, order, rolesOf, room, steps } from './manage-fixture.mjs';

test('독려 · 120분에 다시 부르고, 일하던 비서의 제출은 그대로 받으며 단계 번호를 바꾸지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const duet = await f.tool('duet');
  const id = await f.job(['duet', 'muse'], order);
  const { version } = (await duet('ieum_get', { id })).flow;
  f.at(119);
  await f.cron();
  assert.equal(f.log().length, 0);
  f.at(120);
  await f.cron();
  const [mark, ...rest] = f.log();
  assert.equal(rest.length, 0);
  assert.deepEqual([mark.scope, mark.item_id, mark.role, mark.actor, mark.at, mark.event_key],
    ['job', id, 'duet', 'system', f.now(), ['nudge', 'job', id, 'duet', ONE, 1].join(':')]);
  assert.equal(f.flow(id).version, version);
  assert.deepEqual(f.flow(id).since, { role: 'duet', at: ONE });
  const done = await duet('ieum_submit', { id, version, text: '검토 결과', handoff: '14시 시작' });
  assert.equal(done.ok, true);
  // 다음 차례는 맡은 때부터 새로 센다
  assert.deepEqual(f.flow(id).since, { role: 'muse', at: f.now() });
  f.go(119);
  await f.cron();
  assert.equal(f.log().length, 1);
  f.go(1);
  await f.cron();
  assert.deepEqual(f.log().map((r) => r.role), ['duet', 'muse']);
});

test('독려 · 한 단계에 두 번까지, 두 번째는 첫 번째보다 30분 넘게 뒤에', async (t) => {
  const f = room(t);
  await f.ready;
  await f.job(['muse']);
  for (const minutes of [120, 125, 149, 150, 155, 300, 2000]) { f.at(minutes); await f.cron(); }
  assert.deepEqual(f.log().map((r) => (r.at - ONE) / 60), [120, 150]);
  // 이틀 만에 처음 살펴본 업무도 한꺼번에 두 번 부르지 않는다. 기다리는 시간을 정한 업무는 그 시간을 따른다.
  const late = room(t);
  await late.ready;
  await late.job(['muse']);
  await late.job(['duet', 'muse'], { ...order, delay_minutes: 600 });
  late.at(2880);
  await late.cron();
  assert.equal(late.log().length, 2);
  late.go(29);
  await late.cron();
  assert.equal(late.log().length, 2);
  late.go(1);
  await late.cron();
  assert.equal(late.log().length, 4);
  const own = room(t);
  await own.ready;
  await own.job(['duet', 'muse'], { ...order, delay_minutes: 300 });
  own.at(299);
  await own.cron();
  assert.equal(own.log().length, 0);
  own.at(300);
  await own.cron();
  assert.equal(own.log().length, 1);
});

test('올리는 순간 · 독려가 없는 업무의 요청 번호는 앞 버전과 한 글자도 다르지 않다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = (parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  const flow = await f.job(['duet', 'muse'], order), both = await f.job(['dots', 'muse']);
  assert.equal(f.open('duet')[0].event_id, id([owner, 'duet', 'job', flow, 'job', null, 1]));
  assert.equal(f.open('dots')[0].event_id, id([owner, 'dots', 'job', both, 'job', null, ONE]));
  assert.equal(f.open('muse')[0].event_id, id([owner, 'muse', 'job', both, 'job', null, ONE]));
  const before = f.asks('duet');
  f.at(60);
  await f.cron();
  await f.api('/api/state');
  assert.deepEqual(f.asks('duet'), before);
  f.at(120);
  await f.cron();
  assert.equal(f.open('duet')[0].event_id, id([owner, 'duet', 'job', flow, 'job', null, '1#1']));
});

test('독려 · 요청 번호가 바뀌고, 5분 점검만으로 닷츠와 듀엣이 한 번씩만 더 불린다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.dots();
  await f.duet();
  f.go(1);
  const start = f.now();
  await f.job(['duet', 'dots']);
  assert.deepEqual([f.sent.dots, f.sent.duet], [1, 1]);
  const old = { dots: f.open('dots')[0], duet: f.open('duet')[0] };
  f.go(15); // 닷츠에게 한 번 가는 10분 재알림까지 보낸 뒤
  await f.cron();
  const first = { ...f.sent };
  f.at(121);
  await f.cron();
  assert.equal(f.now() - start, 7200);
  assert.deepEqual([f.sent.dots - first.dots, f.sent.duet - first.duet], [1, 1]);
  for (const role of ['dots', 'duet']) {
    const [now, ...more] = f.asks(role);
    assert.equal(more.length, 0, '옛 요청 줄은 지운다. 남기면 완료한 일로 세어진다');
    assert.notEqual(now.event_id, old[role].event_id);
    assert.deepEqual([now.at, now.done, now.seen], [f.now(), null, null]);
  }
  // 독려한 요청에는 10분 재알림을 더하지 않는다
  for (const step of [5, 5, 5, 5, 5]) { f.go(step); await f.cron(); }
  await f.api('/api/live', { action: 'recover' });
  assert.deepEqual([f.sent.dots - first.dots, f.sent.duet - first.duet], [1, 1]);
});

test('독려 · 맡긴 뒤에 다시 연결한 닷츠에게도 간다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.dots();
  f.go(1);
  await f.job(['dots', 'muse'], { ...order, order: ['dots', 'muse'] });
  assert.equal(f.sent.dots, 1);
  f.at(60); // 14:00
  await f.api('/api/live', { action: 'unsubscribe', confirm: true });
  f.go(1);
  await f.dots();
  assert.equal(f.sent.dots, 1, '이미 있던 요청은 새 연결에 다시 보내지 않는다');
  f.at(121);
  await f.cron();
  assert.equal(f.log().length, 1);
  assert.equal(f.sent.dots, 2);
});

test('겹침 · 두 점검이 동시에 돌아도 독려 기록은 한 줄이고 한 번만 부른다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.dots();
  f.go(1);
  await f.job(['dots']);
  f.at(121);
  const before = f.sent.dots;
  await Promise.all([f.cron(), f.cron()]);
  assert.equal(f.log().length, 1);
  assert.equal(f.sent.dots, before + 1);
  // 저장하기 바로 앞에 다른 점검이 끝까지 끼어든다
  await f.job(['dots']);
  f.go(120);
  overlap(f.env.DB, /^INSERT INTO ieum_manage[\s\S]*'nudge'/, () => f.cron());
  await f.cron();
  assert.equal(f.log().filter((r) => r.item_id === 2).length, 1);
});

test('겹침 · 독려를 적기 직전에 제출했거나 업무를 닫았으면 적지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = await f.job(['muse']);
  f.at(120);
  overlap(f.env.DB, /^INSERT INTO ieum_manage[\s\S]*'nudge'/, () => f.api('/api/result', { id, role: 'muse', text: '문안' }));
  await f.cron();
  assert.equal(f.log().length, 0);
  assert.equal(f.row(id).muse, '문안');
});

test('일하는 중 · 59분 전에 파일을 올린 비서는 부르지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = await f.job(['muse']);
  const upload = (at) => f.sql.prepare(`INSERT INTO ieum_file(owner,job_id,author,name,mime,size,sha256,kind,version,created_at,roles,object_key,upload_id)
    VALUES(?,?,'muse','초안.md','text/markdown',3,?,'source',1,?,'["duet"]','k',?)`).run(owner, id, hex(32), at, hex(20));
  f.at(120);
  upload(f.now() - 59 * 60);
  await f.cron();
  assert.equal(f.log().length, 0);
  f.go(1);
  await f.cron();
  assert.equal(f.log().length, 1);
  // 두 번째 독려도 일하는 중이면 기다린다: 독려한 요청을 열어 본 비서
  const muse = await f.tool('muse');
  f.go(10);
  assert.equal((await muse('ieum_next', {})).job.id, id);
  assert.equal(f.open('muse')[0].seen, f.now(), '업무를 열면 그 요청을 본 것으로 적는다');
  f.go(59);
  await f.cron();
  assert.equal(f.log().length, 1);
  f.go(1);
  await f.cron();
  assert.equal(f.log().length, 2);
});

test('업무 열기 · 번호로 열어도(ieum_get) 본 시각을 적고, 남의 차례는 적지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const duet = await f.tool('duet');
  const id = await f.job(['duet', 'muse']);
  f.go(3);
  await duet('ieum_get', { id });
  assert.equal(f.open('duet')[0].seen, f.now());
  assert.equal(f.open('muse')[0].seen, null);
});

test('기준 번호 · 이 버전을 올릴 때 이미 있던 업무는 그대로 두고 그 뒤 업무만 챙긴다', async (t) => {
  const f = room(t, { open: false });
  f.sql.prepare("UPDATE sqlite_sequence SET seq=39 WHERE name='ieum_job'").run();
  if (!f.sql.prepare("SELECT 1 FROM sqlite_sequence WHERE name='ieum_job'").get()) f.sql.exec("INSERT INTO sqlite_sequence(name,seq) VALUES('ieum_job',39)");
  assert.equal(await f.job(['muse']), 40);
  assert.deepEqual(f.log('start').map((r) => [r.scope, r.item_id, r.event_key]), [['job', 40, 'start:job'], ['plan', 0, 'start:plan']]);
  assert.equal(await f.job(['muse']), 41);
  const before = f.asks('muse');
  f.at(120);
  await f.cron();
  assert.deepEqual(f.log().map((r) => r.item_id), [41]);
  assert.deepEqual(f.asks('muse').filter((r) => r.item_id === 40), before.filter((r) => r.item_id === 40));
  // 기준은 처음 한 번만 적는다
  await f.api('/api/state');
  assert.equal(f.log('start').length, 2);
  // 화면에서도 옛 업무는 옛 단추, 새 업무는 다시 부르기
  f.at(1500);
  const { care } = await f.api('/api/state');
  assert.deepEqual(care.map((c) => [c.id, c.kind, !!c.managed]), [[40, 'waiting', false], [41, 'waiting', true]]);
  assert.match(await f.denied('/api/manage', { action: 'nudge', id: 40 }, undefined, 409), /새로고침/);
});

test('콘텐츠 · 지금 있는 콘텐츠 업무는 건드리지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = await f.job(['duet', 'muse'], order);
  f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at,job_id) VALUES(?,'c1','콘텐츠','{\"channels\":[\"threads\"]}',?,?)").run(owner, ONE, id);
  f.at(600);
  await f.cron();
  assert.equal(f.log().length, 0);
});

test('표가 없는 협업실 · 요청과 5분 점검이 오류 없이 지금처럼 돈다', async (t) => {
  const f = room(t, { open: false });
  f.sql.exec('DROP TABLE ieum_manage');
  const warned = t.mock.method(console, 'warn', () => {});
  await f.api('/api/state');
  const id = await f.job(['muse', 'duet'], order);
  assert.equal(f.open('duet').length + f.open('muse').length, 1);
  f.at(200);
  await f.cron();
  await f.pause();
  f.go(10);
  await f.resume();
  await f.api('/api/review', { id, action: 'close' });
  await f.api('/api/review', { id, action: 'reopen' });
  const both = await f.job(['muse']);
  await f.api('/api/review', { id: both, action: 'close' });
  await f.api('/api/review', { id: both, action: 'reopen' });
  f.go(300);
  await f.cron();
  const out = await f.api('/api/state');
  assert.deepEqual(out.managed, []);
  assert.equal(out.care.find((c) => c.id === id).managed, undefined);
  await f.denied('/api/manage', { action: 'nudge', id }, undefined, 409);
  assert.equal(warned.mock.callCount(), 0);
});

test('쉬었다 다시 시작 · 밤새 쉰 뒤 바로 부르지 않는다. 29분에는 안 부르고 31분에는 부른다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.job(['duet', 'muse'], order);
  f.at(100);
  await f.pause();
  f.at(20 * 60); // 다음 날 09:00
  await f.resume();
  const [gap] = f.log('wait');
  assert.deepEqual([gap.scope, JSON.parse(gap.body)], ['room', { from: ONE + 6000, to: f.now() }]);
  assert.equal(f.log().length, 0);
  f.go(29);
  await f.cron();
  assert.equal(f.log().length, 0);
  f.go(2);
  await f.cron();
  assert.equal(f.log().length, 1);
});

test('쉬었다 다시 시작 · 병렬 업무도 쉰 시간을 빼고 센다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await f.job(['muse']);
  f.at(10);
  await f.pause();
  f.at(420);
  await f.resume();
  f.go(109); // 일한 시간 119분
  await f.cron();
  assert.equal(f.log().length, 0);
  f.go(1);
  await f.cron();
  assert.equal(f.log().length, 1);
});

test('쉬었다 다시 시작 · 정한 시각에 저절로 풀려도 쉰 구간을 그 시각까지로 적는다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.pause('hour');
  f.at(75);
  await f.cron();
  assert.deepEqual(f.log('wait').map((r) => JSON.parse(r.body)), [{ from: ONE, to: ONE + 3600 }]);
});

test('다시 연 업무 · 처음부터 다시 센다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  const pickle = await f.tool('pickle');
  const jobs = [await f.job(['duet', 'muse'], order), await f.job(['muse']),
    // 피클이 등록한 병렬 업무에는 맡긴 시각(auto_started)이 없다
    (await pickle('ieum_create', { request_id: 'made-by-pickle', title: '안내문', source: '1월 20일', roles: ['muse'] })).id];
  assert.equal(f.row(jobs[2]).auto_started, null);
  f.at(120);
  await f.cron();
  assert.equal(f.log().length, 3);
  for (const id of jobs) await f.api('/api/review', { id, action: 'close' });
  f.at(400);
  for (const id of jobs) await f.api('/api/review', { id, action: 'reopen' });
  assert.deepEqual(f.flow(jobs[0]).since, { role: 'duet', at: f.now() });
  f.go(119);
  await f.cron();
  assert.equal(f.log().length, 3);
  f.go(1);
  await f.cron();
  assert.deepEqual(f.log().slice(3).map((r) => r.item_id).sort(), jobs);
});

test('되돌린 단계 · 되돌린 때부터 세고, 다시 시도(retry)로는 처음으로 돌아가지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = await f.job(['duet', 'muse'], order), act = (action, more = {}) => f.api('/api/flow', { id, action, version: f.flow(id).version, ...more });
  f.at(50);
  await f.api('/api/result', { id, role: 'duet', version: 1, text: '검토', handoff: '검토', action: 'submit' });
  f.at(90);
  await act('return', { target: 'duet', reason: '시각을 다시' });
  assert.deepEqual(f.flow(id).since, { role: 'duet', at: f.now() });
  const since = f.flow(id).since;
  f.go(130);
  await act('retry');
  assert.deepEqual(f.flow(id).since, since);
  await f.cron();
  assert.equal(f.log().length, 1);
  // 앞 버전에 다녀와 since가 지금 차례와 다르면 마지막 제출·되돌림 기록으로 센다
  const old = await f.job(['duet', 'muse'], order), start = f.now();
  f.go(60);
  await f.api('/api/result', { id: old, role: 'duet', version: 1, text: '검토', handoff: '검토', action: 'submit' });
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.since',json(?),'$.updated_at',?) WHERE id=?").run(JSON.stringify({ role: 'duet', at: start }), f.now() + 3000, old);
  f.go(119);
  await f.cron();
  assert.equal(f.log().filter((r) => r.item_id === old).length, 0);
  f.go(1);
  await f.cron();
  assert.equal(f.log().filter((r) => r.item_id === old).length, 1);
});

test('비서를 끄면 · 차례를 이어받은 비서는 그때부터 센다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = await f.job(['duet', 'muse'], order);
  f.at(100);
  await f.api('/api/roleswitch', { action: 'set', role: 'duet', enabled: false });
  assert.deepEqual(f.flow(id).since, { role: 'muse', at: f.now() });
});

test('문제로 멈춘 단계와 피클의 최종 보고 차례는 이 부품이 부르지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  const id = await f.job(['duet', 'muse'], order);
  await f.api('/api/flow', { id, action: 'issue', version: 1, reason: '자료가 없음' });
  const done = await f.job(['muse']);
  await f.api('/api/result', { id: done, role: 'muse', text: '문안' });
  f.at(600);
  await f.cron();
  assert.equal(f.log().length, 0);
  assert.equal((await f.api('/api/state')).care.find((c) => c.id === id).kind, 'blocked');
});

test('휴대폰 · 밤에는 부르지도 울리지도 않고, 밤을 뺀 두 시간 뒤 묶어서 한 번 알린다', async (t) => {
  const f = room(t, { start: ONE + 8 * 3600 }); // 21:00
  await f.ready;
  await f.phone(['muse', 'duet']);
  await f.job(['muse']);
  await f.job(['duet']);
  const before = f.sent.phone;
  for (const m of [120, 151, 11 * 60 + 55, 12 * 60, 13 * 60 + 59]) { // 23:00 · 23:31 · 08:55 · 09:00 · 10:59
    f.at(m);
    await f.cron();
    await f.api('/api/state');
  }
  assert.deepEqual([f.log().length, f.sent.phone], [0, before]);
  f.at(14 * 60); // 11:00
  await f.cron();
  assert.deepEqual([f.log().length, f.sent.phone], [2, before + 1]);
  assert.deepEqual(f.note(), { title: '이음 · 뮤즈·듀엣이 늦습니다', body: '#1 안내문, #2 안내문 · 뮤즈·듀엣 앱에서 “이음 업무 확인해줘”라고 보내세요.' });
  for (let i = 0; i < 3; i++) { f.go(5); await f.cron(); }
  assert.equal(f.sent.phone, before + 1, '늦음·기다림 알림도 따로 보내지 않는다');
});

test('휴대폰 · 부를 길이 없는 비서는 낮에 한 번만 나에게 알린다', async (t) => {
  const f = room(t, { start: ONE + 8 * 3600 }); // 21:00
  await f.ready;
  await f.phone(['pickle']);
  await f.job(['muse'], { title: '토요일 글' });
  f.at(120);
  await f.cron();
  assert.equal(f.sent.phone, 0);
  f.at(12 * 60);
  await f.cron();
  assert.equal(f.sent.phone, 1);
  assert.equal(f.note().title, '이음 · 뮤즈 앱을 열어 주세요');
  assert.match(f.note().body, /#1 토요일 글/);
  f.go(30);
  await f.cron();
  assert.equal(f.log().length, 2);
  assert.equal(f.sent.phone, 1);
});

test('휴대폰 · 챙기기를 끄면 늦음·기다림 알림이 지금처럼 온다', async (t) => {
  const f = room(t, { start: ONE - 4 * 3600 }); // 09:00
  await f.ready;
  await f.phone(['pickle']);
  const { policy } = await f.api('/api/autonomy', { action: 'overview' });
  await f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, manage: false } });
  await f.job(['muse']);
  f.at(24 * 60 + 30);
  await f.cron();
  assert.equal(f.log().length, 0);
  assert.equal(f.sent.phone, 1);
  assert.equal(f.note().title, '이음 · 멈춘 업무 1건');
  assert.equal((await f.api('/api/state')).care[0].managed, undefined);
});

test('설정 · 처음에는 켜져 있고, manage 칸을 모르는 옛 화면이 저장해도 값이 남는다', async (t) => {
  const f = room(t);
  await f.ready;
  const read = async () => (await f.api('/api/autonomy', { action: 'overview' })).policy;
  const save = (policy) => f.api('/api/autonomy', { action: 'policy', confirm: true, policy });
  const { manage, ...old } = await read();
  assert.equal(manage, true);
  await save({ ...old, manage: false });
  await save({ ...old, delay: 60 });
  assert.deepEqual([(await read()).manage, (await read()).delay], [false, 60]);
  await f.denied('/api/autonomy', { action: 'policy', confirm: true, policy: { ...old, manage: 'yes' } }, undefined, 400);
});

test('조회 수 · 할 일이 없으면 5분 점검도 요청 뒤 점검도 4번 넘게 묻지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.job(['muse']);
  f.at(30);
  const { DB } = f.env, asked = [];
  f.env.DB = { ...DB, prepare: (sql) => (asked.push(sql), DB.prepare(sql)) };
  await f.cron();
  // 챙기기는 다른 점검이 모두 끝난 뒤 시작하므로 그 뒤가 모두 챙기기의 조회다
  const from = asked.findIndex((sql) => /kind='start'/.test(sql));
  assert.ok(from >= 0);
  assert.ok(asked.length - from <= 4, (asked.length - from) + '번');
  const cost = async () => { asked.length = 0; await f.api('/api/live', { action: 'recover' }); return asked.length; };
  // 요청 뒤에는 60초에 한 번만 본다. 콘텐츠 점검(30초에 한 번)과 섞이지 않게 45초와 61초에 견준다.
  f.go(2);
  await cost();
  f.go(0.75);
  await cost();
  const rest = await cost();
  f.go(16 / 60);
  const checked = (await cost()) - rest;
  assert.ok(checked >= 1 && checked <= 4, checked + '번');
  assert.equal(await cost(), rest);
});

test('5분 점검 · 서버 닷츠의 AI가 오래 걸려도 기다리지 않고 챙긴다', async (t) => {
  const f = room(t);
  await f.ready;
  let answer;
  const slow = new Promise((ok) => { answer = ok; });
  f.env.AI = { run: () => slow };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await f.job(['dots']);
  const id = await f.job(['muse']);
  f.at(120);
  let over = false;
  const work = f.cron().then(() => { over = true; });
  for (let i = 0; i < 200 && !f.log().length; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(over, false);
  // 서버가 돌리는 닷츠는 5분마다 스스로 보므로 부르지 않는다
  assert.deepEqual(f.log().map((r) => r.item_id), [id]);
  answer({ response: '- 시간 14시: 일치' });
  await work;
});

test('조회 응답 · 다시 부른 뒤에도 칸과 action에 새 값이 없다', async (t) => {
  const f = room(t);
  await f.ready;
  const token = (await f.api('/api/rest', { action: 'issue', role: 'muse', revision: null })).token;
  const poll = async () => (await worker.fetch(new Request(origin + '/api/v1/muse/poll', { headers: { Authorization: 'Bearer ' + token } }), f.env)).json();
  await f.job(['muse']);
  const before = await poll();
  f.at(120);
  await f.cron();
  assert.equal(f.log().length, 1);
  const after = await poll();
  assert.deepEqual(Object.keys(after).sort(), Object.keys(before).sort());
  assert.deepEqual([after.action, after.needs_attention, after.ready, after.next], [undefined, true, 1, { scope: 'job', id: 1 }]);
  const muse = await f.tool('muse');
  const { live } = await muse('ieum_checkin', {});
  assert.doesNotMatch(JSON.stringify(live), /nudged/, '안에서 쓰는 표시는 비서에게 보내지 않는다');
});

test('다시 부르기 · 내가 누르면 바로 부르고, 10분 안에는 다시 부르지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.dots();
  f.go(1);
  const id = await f.job(['dots', 'muse'], { ...order, order: ['dots', 'muse'] }), { version } = f.flow(id);
  f.go(30);
  const before = f.sent.dots;
  const out = await f.api('/api/manage', { action: 'nudge', id });
  assert.deepEqual([out.ok, out.roles], [true, ['dots']]);
  assert.equal(f.sent.dots, before + 1);
  assert.equal(f.flow(id).version, version);
  assert.deepEqual(f.log().map((r) => [r.role, r.actor]), [['dots', 'owner']]);
  assert.match(await f.denied('/api/manage', { action: 'nudge', id }, undefined, 409), /조금 전/);
  const { managed } = await f.api('/api/state');
  assert.deepEqual(managed.map((m) => [m.id, m.title, m.kind, m.role, m.actor, m.count, m.waiting]), [[id, '안내문', 'nudge', 'dots', 'owner', 1, true]]);
  // 병렬 업무는 아직 내지 않은 비서만 부른다. 이음이 부를 수 없는 비서는 앱을 열라고 알려 준다.
  const both = await f.job(['muse', 'duet']);
  await f.api('/api/result', { id: both, role: 'duet', text: '검토' });
  assert.deepEqual((await f.api('/api/manage', { action: 'nudge', id: both })).roles, ['muse']);
  await f.pause();
  f.go(20);
  assert.match(await f.denied('/api/manage', { action: 'nudge', id }, undefined, 409), /일시정지/);
  for (const bad of [{ action: 'give', id }, { action: 'nudge' }, { action: 'nudge', id, target: 'pickle' }, { action: 'nudge', id, more: 1 }])
    await f.denied('/api/manage', bad, undefined, 400);
  await f.denied('/role-api/manage', { action: 'nudge', id }, await f.browser('muse'), 403);
});

test('기록 정리 · 90일 지난 기록은 지우고 기준 번호는 남긴다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.job(['muse']);
  f.at(120);
  await f.cron();
  await f.api('/api/result', { id: 1, role: 'muse', text: '문안' });
  f.at(91 * 24 * 60);
  await f.job(['muse']);
  f.go(120);
  await f.cron();
  assert.deepEqual(f.log().map((r) => r.item_id), [2]);
  assert.equal(f.log('start').length, 2);
});

// ── 넘기기(부품 4) ──
// 피클이 등록한 업무. 내가 직접 고른 담당이 아니라서 이음이 저절로 넘길 수 있다.

test('넘기기 · 210분에 듀엣에게 넘기고, 담당 한 명·단계 번호 +1·기록 한 줄만 남는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), { version } = f.flow(id), old = f.open('dots')[0];
  await steps(f, 120, 150, 209);
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [0, 'dots']);
  const phone = f.sent.phone;
  await steps(f, 210, 215);
  assert.ok(f.sent.phone > phone, '새 담당을 휴대폰으로 바로 부른다');
  const flow = f.flow(id), [hand, ...more] = f.log('hand');
  assert.equal(more.length, 0);
  assert.deepEqual([hand.scope, hand.item_id, hand.role, hand.target, hand.actor, hand.at], ['job', id, 'dots', 'duet', 'system', ONE + 210 * 60]);
  assert.deepEqual([flow.active, flow.sequence, flow.version, flow.since], ['duet', ['duet', 'muse', 'pickle'], version + 1, { role: 'duet', at: ONE + 210 * 60 }]);
  assert.deepEqual(JSON.parse(f.row(id).roles), ['duet', 'muse']);
  // 새 담당은 새 요청으로 불리고, 옛 담당의 요청은 완료한 일로 세지 않고 지운다
  assert.equal(f.open('duet').length, 1);
  assert.notEqual(f.open('duet')[0].event_id, old.event_id);
  assert.equal(f.asks('dots').length, 0);
  // 넘겨받은 비서는 옛 담당의 할 일을 받고, 자기 관점만 다루라는 말은 보지 않는다
  const duet = await f.tool('duet'), job = (await duet('ieum_next', {})).job;
  assert.equal(job.id, id);
  assert.match(job.brief.task, /^앞 담당 대신 맡았습니다\. 할 일: /);
  assert.ok(job.brief.task.includes(JSON.parse(readFileSync('shared/capabilities.json', 'utf8')).roles.dots.task));
  assert.equal(job.brief.assignments[0].by, 'default');
  assert.equal(job.brief.charter?.rule, undefined);
  // 그 비서가 낸 뒤에는 이미 냈다고만 알린다
  await duet('ieum_submit', { id, version: flow.version, text: '검증 결과', handoff: '14시 맞음' });
  assert.match((await duet('ieum_get', { id })).brief.task, /이미 제출했습니다/);
  assert.equal(f.flow(id).active, 'muse');
  // 넘기지 않은 비서의 안내는 그대로다
  const muse = await f.tool('muse');
  assert.match((await muse('ieum_get', { id })).brief.charter.rule, /이 관점과 산출물만/);
});

test('넘기기 · 병렬 업무도 늦은 비서만 바꾸고, 새 담당은 맡은 때부터 센다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await made(f, ['dots', 'muse'], { workflow: 'parallel' });
  await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
  await steps(f, 120, 150, 210);
  assert.deepEqual([JSON.parse(f.row(id).roles), f.row(id).muse], [['duet', 'muse'], '문안']);
  assert.equal(f.open('duet').length, 1);
  // 듀엣도 늦으면 맡은 때부터 120분에 독려한다
  await steps(f, 329);
  assert.equal(f.log().filter((r) => r.role === 'duet').length, 0);
  await steps(f, 330);
  assert.equal(f.log().filter((r) => r.role === 'duet').length, 1);
});

test('넘기기 · 비어 있는 비서가 없으면 다음 담당이 두 지시를 함께 받고, 같은 비서가 순서에 두 번 들어가지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse']);
  const id = await made(f, ['dots', 'muse'], { ...DOTS, tasks: { dots: '날짜를 맞춰 보기', muse: '안내문 쓰기' } });
  await steps(f, 120, 150, 210);
  const flow = f.flow(id);
  assert.deepEqual([flow.sequence, flow.active, JSON.parse(f.row(id).roles)], [['muse', 'pickle'], 'muse', ['muse']]);
  const { task } = (await (await f.tool('muse'))('ieum_next', {})).job.brief;
  assert.match(task, /안내문 쓰기/);
  assert.match(task, /날짜를 맞춰 보기/);
  assert.deepEqual(f.log('hand').map((r) => [r.role, r.target, JSON.parse(r.body).mode]), [['dots', 'muse', 'merge']]);
});

test('넘기기 · 새 이름이 다른 담당의 기다림(after)에도 들어가, 떠난 비서를 기다리지 않는다', async (t) => {
  const tasks = { dots: { question: '수치가 맞나?', deliverable: '판정표' }, muse: { question: '문안은?', deliverable: '문안', after: ['dots'] } };
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], { workflow: 'parallel', tasks });
  await steps(f, 120, 150, 210);
  const muse = await f.tool('muse'), duet = await f.tool('duet');
  const wait = async () => (await muse('ieum_get', { id })).brief.assignment;
  assert.deepEqual([(await wait()).after, (await wait()).waiting], [['duet'], ['duet']]);
  // 앞 담당을 기다리는 뮤즈는 늦은 것이 아니다. 부르지도 넘기지도 않는다
  assert.deepEqual([f.log().map((r) => r.role), f.log('hand').map((r) => r.role)], [['dots', 'dots'], ['dots']]);
  assert.equal((await duet('ieum_get', { id })).brief.assignment.question, '수치가 맞나?');
  assert.doesNotMatch(JSON.stringify(JSON.parse(f.row(id).tasks)), /dots/);
  await duet('ieum_submit', { id, text: '모두 맞음' });
  assert.deepEqual([(await wait()).waiting, (await wait()).prior], [[], { duet: '모두 맞음' }]);
  // 뮤즈의 두 시간은 듀엣의 결과가 온 때부터 센다
  await steps(f, 329);
  assert.equal(f.log().length, 2);
  await steps(f, 330);
  assert.deepEqual(f.log().map((r) => r.role), ['dots', 'dots', 'muse']);
  // 합칠 때는 기다리던 이름을 지운다
  const g = room(t);
  await g.ready;
  await hands(g, ['dots', 'muse']);
  const both = await made(g, ['dots', 'muse'], { ...DOTS, tasks });
  await steps(g, 120, 150, 210);
  const { brief } = await (await g.tool('muse'))('ieum_get', { id: both });
  assert.deepEqual(brief.assignment?.waiting ?? [], []);
  assert.match(brief.task, /문안은\?[\s\S]*수치가 맞나\?/);
});

test('넘기기 · 넘기는 순간 옛 담당이 내면 낸 것이 이기고 기록이 없다. 넘긴 것이 먼저면 글을 보관한다', async (t) => {
  for (const more of [DOTS, { workflow: 'parallel' }]) {
    const f = room(t);
    await f.ready;
    await hands(f, ['dots', 'muse', 'duet']);
    const dots = await f.tool('dots'), id = await made(f, ['dots', 'muse'], more);
    if (more !== DOTS) await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
    const send = () => dots('ieum_submit', { id, text: '검증 결과', ...(more === DOTS ? { version: 1, handoff: '맞음' } : {}) });
    await steps(f, 120, 150);
    f.at(210);
    let won = 0, lost = 0;
    const check = (r, sent) => {
      if (sent instanceof Error) throw sent;
      const row = f.row(id), hand = f.log('hand').length;
      if (sent.kept) {
        lost++;
        assert.deepEqual([hand, f.log('late').length, row.dots, row.duet, JSON.parse(row.roles)], [1, 1, null, null, ['duet', 'muse']]);
      } else {
        won++;
        assert.deepEqual([hand, f.log('late').length, row.dots, JSON.parse(row.roles)], [0, 0, '검증 결과', ['muse', 'dots']]);
      }
    };
    assert.ok(await everyStep(f, () => f.cron(), send, (r) => { if (r.act instanceof Error) throw r.act; check(r, r.other); }, /ieum_(job|manage)/) > 3);
    assert.ok(await everyStep(f, send, () => f.cron(), (r) => { if (r.other instanceof Error) throw r.other; check(r, r.act); }, /ieum_(job|manage)/) > 1);
    assert.ok(won > 0 && lost > 0, won + '/' + lost);
  }
});

test('겹침 · 두 점검이 함께 넘겨도 한 번만 넘기고, 고른 비서를 그 순간 끄면 넘기지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 120, 150);
  f.at(210);
  overlap(f.env.DB, /^INSERT INTO ieum_manage[\s\S]*'hand'/, () => f.sql.prepare("INSERT INTO ieum_role_switch(owner,role,enabled,updated) VALUES(?,'duet',0,1)").run(owner));
  await f.cron();
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [0, 'dots']);
  f.sql.exec('DELETE FROM ieum_role_switch');
  overlap(f.env.DB, /^INSERT INTO ieum_manage[\s\S]*'hand'/, () => f.cron());
  await f.cron();
  assert.deepEqual([f.log('hand').length, f.flow(id).active, f.flow(id).version], [1, 'duet', 2]);
});

test('넘기기 · 한 단계에서 두 번 넘긴 뒤에는 나에게 묻고, 빠진 비서는 다시 고르지 않는다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini', 'grok']);
  const id = await made(f, ['dots', 'muse'], DOTS), before = f.sent.phone;
  await steps(f, 120, 150, 210, 330, 360, 420, 540, 570, 630, 700);
  assert.deepEqual(f.log('hand').map((r) => [r.role, r.target]), [['dots', 'duet'], ['duet', 'gemini']]);
  assert.deepEqual(f.log('ask').map((r) => [r.role, r.target]), [['gemini', 'grok']]);
  assert.equal(f.flow(id).active, 'gemini');
  assert.ok(f.sent.phone > before);
  assert.match(f.note().title, /넘길지 정해 주세요/);
  const { managed } = await f.api('/api/state'), ask = managed.find((m) => m.kind === 'ask');
  assert.deepEqual([ask.id, ask.role, ask.target, ask.why], [id, 'gemini', 'grok', 'twice']);
  // 내가 넘기면 그대로 된다
  const out = await f.api('/api/manage', { action: 'hand', id, target: 'gemini', to: 'grok' });
  assert.match(out.message, /그록에게 넘겼습니다/);
  assert.deepEqual([f.flow(id).active, f.log('hand').at(-1).actor], ['grok', 'owner']);
  assert.equal((await f.api('/api/state')).managed.some((m) => m.kind === 'ask'), false);
});

test('되돌리기 · 원래 비서를 새 요청으로 다시 부르고 단계 번호를 올린다. 새 담당이 냈거나 뒤가 바뀌었으면 409', async (t) => {
  const tasks = { dots: '날짜를 맞춰 보기', muse: '안내문 쓰기' };
  for (const more of [{ ...DOTS, tasks }, { workflow: 'parallel', tasks }]) {
    const f = room(t);
    await f.ready;
    await hands(f, ['dots', 'muse', 'duet']);
    const id = await made(f, ['dots', 'muse'], more), seq = more.workflow === 'sequential';
    if (!seq) await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
    await steps(f, 120, 150);
    const asked = f.asks('dots').map((r) => r.event_id), was = f.row(id);
    await steps(f, 210);
    const line = (await f.api('/api/state')).managed.find((m) => m.kind === 'hand');
    assert.deepEqual([line.id, line.role, line.target, line.undo], [id, 'dots', 'duet', true]);
    f.go(3);
    const out = await f.api('/api/manage', { action: 'undo', id: line.record });
    assert.match(out.message, /닷츠에게 되돌렸습니다/);
    assert.deepEqual([f.row(id).roles, f.row(id).tasks], [was.roles, was.tasks]);
    if (seq) assert.deepEqual([f.flow(id).version, f.flow(id).sequence, f.flow(id).since], [3, ['dots', 'muse', 'pickle'], { role: 'dots', at: f.now() }]);
    const [again] = f.open('dots');
    assert.ok(again && !asked.includes(again.event_id), '앞에서 부른 요청과 번호가 달라야 알림이 간다');
    assert.equal(f.open('duet').length, 0);
    assert.deepEqual([f.log('undo').length, f.log('hand')[0].undone_at], [1, f.now()]);
    assert.match(await f.denied('/api/manage', { action: 'undo', id: line.record }, undefined, 409), /되돌릴 수 없습니다/);
    // 내가 되돌린 비서는 다시 늦어도 저절로 넘기지 않고 묻는다
    for (const m of [120, 30, 60]) { f.go(m); await f.cron(); }
    assert.deepEqual([f.log('hand').length, f.log('ask').length], [1, 1]);
    // 새 담당이 이미 냈으면 되돌리지 못한다
    const next = await made(f, ['dots', 'muse'], more);
    f.sql.prepare('UPDATE ieum_job SET closed_at=1 WHERE id=?').run(id);
    await f.api('/api/manage', { action: 'hand', id: next, target: 'dots', to: 'duet' });
    const record = f.log('hand').at(-1).id;
    await (await f.tool('duet'))('ieum_submit', { id: next, text: '맞음', ...(seq ? { version: 2, handoff: '맞음' } : {}) });
    await f.denied('/api/manage', { action: 'undo', id: record }, undefined, 409);
    assert.equal(f.row(next).duet, '맞음');
    assert.equal((await f.api('/api/state')).managed.find((m) => m.record === record).undo, false);
  }
});

test('넘기기 · 내가 단추를 누르는 순간 옛 담당이 다음 단계로 넘겼으면 409이고 아무것도 바뀌지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), dots = await f.tool('dots');
  overlap(f.env.DB, /^INSERT INTO ieum_manage[\s\S]*'hand'/, () => dots('ieum_submit', { id, version: 1, text: '검증 결과', handoff: '맞음' }));
  assert.match(await f.denied('/api/manage', { action: 'hand', id, target: 'dots', to: 'duet' }, undefined, 409), /그사이 담당이나 차례가 바뀌었습니다/);
  assert.deepEqual([f.row(id).dots, f.flow(id).active, f.flow(id).sequence, f.log('hand').length], ['검증 결과', 'muse', ['dots', 'muse', 'pickle'], 0]);
  // 앞서 이 업무에서 빠질 때 남은 옛 지시는 새 담당의 할 일로 쓰지 않는다
  f.sql.prepare("UPDATE ieum_job SET tasks=json_object('duet','예전에 받은 지시') WHERE id=?").run(id);
  await f.api('/api/manage', { action: 'hand', id, to: 'duet' });
  const { brief } = await (await f.tool('duet'))('ieum_get', { id });
  assert.doesNotMatch(brief.task, /예전에 받은 지시/);
  assert.ok(brief.task.includes(JSON.parse(readFileSync('shared/capabilities.json', 'utf8')).roles.muse.task));
});

test('되돌리기 · 되돌리는 순간 새 담당이 내면 둘 중 하나만 된다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), duet = await f.tool('duet');
  await f.api('/api/manage', { action: 'hand', id });
  const record = f.log('hand')[0].id;
  const undo = () => f.api('/api/manage', { action: 'undo', id: record }), send = () => duet('ieum_submit', { id, version: 2, text: '맞음', handoff: '맞음' });
  const check = (undone, sent) => {
    const row = f.row(id), flow = f.flow(id);
    if (undone instanceof Error) assert.deepEqual([row.duet, flow.active, flow.version, f.log('undo').length], ['맞음', 'muse', 3, 0]);
    else assert.deepEqual([row.duet, flow.active, flow.version, f.log('undo').length, sent.kept, f.log('late').length], [null, 'dots', 3, 1, true, 1]);
  };
  assert.ok(await everyStep(f, undo, send, (r) => check(r.act, r.other), /ieum_(job|manage)/) > 2);
  assert.ok(await everyStep(f, send, undo, (r) => check(r.other, r.act), /ieum_(job|manage)/) > 1);
});

test('늦게 온 것 · 옛 담당의 글·결과물·닷츠 봉투는 보관하고 정상으로 답하며, 새 담당 칸은 그대로다', async (t) => {
  const kept = /^이미 듀엣에게 넘겼습니다\. 보낸 글은 보관했습니다/;
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const dots = await f.tool('dots');
  const id = await made(f, ['dots', 'muse'], { ...DOTS, deliverables: [{ kind: 'research', role: 'dots' }] });
  const [item] = f.sql.prepare('SELECT id,role FROM ieum_deliverable WHERE job_id=? ORDER BY position').all(id);
  assert.equal(item.role, 'dots');
  await steps(f, 120, 150, 210);
  const out = await dots('ieum_submit', { id, version: 1, text: '검증 결과', handoff: '맞음' });
  assert.deepEqual([out.ok, out.kept], [true, true]);
  assert.match(out.message, kept);
  await dots('ieum_submit', { id, version: 1, text: '검증 결과', handoff: '맞음' });
  const [late, ...more] = f.log('late');
  assert.equal(more.length, 0, '같은 글을 또 보내도 한 줄');
  assert.deepEqual([late.role, late.target, JSON.parse(late.body).text], ['dots', 'duet', '검증 결과']);
  const row = f.row(id);
  assert.deepEqual([row.duet, row.dots, f.flow(id).active, f.flow(id).version], [null, null, 'duet', 2]);
  // 닷츠 계정(version 칸이 없는 앱)은 글을 JSON 봉투로 보낸다
  const chat = f.client('dots', '/mcp', 'ieum_submit_dots', account(owner));
  assert.match((await chat({ id, text: JSON.stringify({ version: 1, text: '봉투 속 글' }) })).message, kept);
  assert.deepEqual(f.log('late').map((r) => JSON.parse(r.body).text), ['검증 결과', '봉투 속 글'], '다른 글이면 따로 남긴다');
  // 결과물의 대체 글
  assert.match((await dots('ieum_files', { op: 'submit', id, deliverable_id: item.id, fallback_text: '조사 요약', reason: '파일을 못 만듦' })).message, kept);
  assert.equal(f.log('late').length, 3);
  // 파일은 올리기를 시작할 때 안내만 한다
  const begin = await dots('ieum_files', { op: 'begin', id, name: '조사.md', size: 10, kind: 'result', roles: ['pickle'] });
  assert.deepEqual([begin.ok, begin.kept, begin.upload_id], [true, false, undefined]);
  assert.match(begin.message, /^이미 듀엣에게 넘겼습니다\. 파일은 올리지 마세요/);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_upload').get().n, 0);
  assert.equal(f.log('late').length, 3);
  // 처음부터 담당이 아닌 비서에게는 지금처럼 없는 업무다
  const gemini = f.client('gemini', '/bridge', 'ieum_submit', { Authorization: 'Bearer ' + (await f.api('/api/key', { role: 'gemini' })).key });
  await gemini({ id, version: 1, text: '남의 업무' }, true);
  assert.equal(f.log('late').length, 3);
});

test('늦게 온 것 · 콘텐츠 글 올리기(ieum_post)도 보관하고 발행안은 만들지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const muse = await f.tool('muse'), id = await made(f, ['muse', 'dots'], { ...order, order: ['muse', 'dots'] });
  f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at,job_id) VALUES(?,'c1','콘텐츠','{\"channels\":[\"threads\"],\"v\":2}',?,?)").run(owner, ONE, id);
  await steps(f, 120, 150, 210);
  assert.deepEqual(f.log('hand').map((r) => [r.role, r.target]), [['muse', 'duet']]);
  const out = await muse('ieum_post', { op: 'upload', id, text: '오늘 구운 소금빵' });
  assert.match(out.message, /^이미 듀엣에게 넘겼습니다\. 보낸 글은 보관했습니다/);
  assert.equal(JSON.parse(f.log('late')[0].body).text, '오늘 구운 소금빵');
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_post').get().n, 0);
});

test('직접 고른 담당 · 넘기기 전에 한 번만 묻고, 답을 기다리는 동안은 바꾸지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const mine = [await f.job(['dots', 'muse'], DOTS), await f.job(['dots', 'muse'])];
  // 배정 요청에서 담당을 고정한 업무도 같다
  const { plan } = await f.api('/api/pickleplan', { action: 'create', request_id: 'locked', title: '안내문', source: '1월 20일', roles: ['dots', 'muse'], roles_locked: true, workflow: 'sequential' });
  f.pickle = await f.tool('pickle');
  mine.push((await f.pickle('ieum_create', { plan_id: plan.id, request_id: 'locked', title: '안내문', source: '1월 20일', roles: ['dots', 'muse'], workflow: 'sequential' })).id);
  // 자동 추천으로 고른 순차 업무는 내가 고른 것이 아니다
  const auto = (await f.api('/api/jobs', { request_id: 'auto', title: '문안 작성', source: '홍보 문안을 써 주세요', auto_assign: true, ...order })).id;
  const roles = mine.map((id) => f.row(id).roles), phone = f.sent.phone;
  // 210분에 묻는다. 답 없는 물음은 2시간 뒤(330분)에 이음이 넘기므로(test/term.test.mjs) 그 전까지만 본다
  for (let m = 120; m <= 320; m += 10) await steps(f, m);
  assert.deepEqual(mine.map((id) => f.row(id).roles), roles);
  assert.deepEqual(f.log('hand').map((r) => r.item_id).filter((id) => mine.includes(id)), []);
  assert.ok(f.log('hand').some((r) => r.item_id === auto));
  for (const id of [mine[0], mine[2]]) assert.equal(f.log('ask').filter((r) => r.item_id === id).length, 1);
  assert.deepEqual(f.log('ask').filter((r) => r.item_id === mine[1]).map((r) => r.role).sort(), ['dots', 'muse']);
  assert.ok(f.sent.phone > phone);
  const { managed } = await f.api('/api/state'), ask = managed.find((m) => m.kind === 'ask' && m.id === mine[0]);
  assert.deepEqual([ask.role, ask.target, ask.why], ['dots', 'duet', 'mine']);
  // [계속 기다리기]: 묻는 줄이 사라지고 담당은 그대로, 다시 묻지도 않는다
  await f.api('/api/manage', { action: 'wait', id: ask.record });
  assert.equal((await f.api('/api/state')).managed.some((m) => m.kind === 'ask' && m.id === mine[0]), false);
  f.go(60);
  await f.cron();
  assert.equal(f.log('ask').filter((r) => r.item_id === mine[0]).length, 1);
  assert.equal(f.flow(mine[0]).active, 'dots');
});

test('물음 · 밤에는 묻지 않고 아침에 한 번 알린다. 대신 맡을 비서가 없으면 그렇다고 알린다', async (t) => {
  const f = room(t, { start: ONE + 6 * 3600 }); // 19:00
  await f.ready;
  await f.phone(['pickle']);
  await f.tool('muse');
  const id = await made(f, ['muse'], { workflow: 'parallel', title: '토요일 글' });
  for (let m = 120; m < 14 * 60; m += 30) await steps(f, m);
  assert.deepEqual([f.log('ask').length, f.log('hand').length], [0, 0]);
  for (let m = 14 * 60; m <= 17 * 60; m += 15) await steps(f, m);
  assert.deepEqual(f.log('ask').map((r) => [r.item_id, r.role, r.target]), [[id, 'muse', null]]);
  assert.equal((await f.api('/api/state')).managed.find((m) => m.kind === 'ask').why, 'none');
  assert.match(f.note().body, /#1 토요일 글/);
});

test('점검량 · 밤에 묻기를 미룬 업무가 쌓여도 지난 기록은 한 번에 읽고, 아침에 모두 한 번에 묻는다', async (t) => {
  const f = room(t, { start: ONE + 6 * 3600 }); // 19:00
  await f.ready;
  await f.dots();
  await f.phone(['pickle']);
  // 닷츠는 이음이 바로 부를 수 있어 밤에도 때가 되면 새 담당을 찾는다. 대신 맡을 비서가 없어 묻는 일만 쌓인다
  for (let i = 0; i < 7; i++) await made(f, ['dots'], { workflow: 'parallel' });
  for (let m = 120; m < 210; m += 5) await steps(f, m);
  const db = f.env.DB, prepare = db.prepare.bind(db);
  let looked = 0;
  f.env.DB = new Proxy(db, { get: (o, k) => (k === 'prepare' ? (sql) => { if (/^SELECT id,item_id,kind,role,target,actor,body/.test(sql)) looked++; return prepare(sql); } : typeof o[k] === 'function' ? o[k].bind(o) : o[k]) });
  for (let m = 400; m < 420; m += 5) {
    looked = 0;
    await steps(f, m);
    assert.ok(looked > 0 && looked <= 2, String(looked)); // 요청 뒤 점검과 5분 점검이 함께 볼 수 있다
  }
  assert.equal(f.log('ask').length, 0);
  const rang = f.sent.phone;
  for (let m = 14 * 60; m <= 15 * 60; m += 5) await steps(f, m);
  assert.deepEqual([f.log('ask').length, f.sent.phone], [7, rang + 1]);
});

test('한 번도 부르지 않은 비서 · 이틀 만에 열어도 먼저 부르고, 휴대폰이 울린 뒤 90분에 넘긴다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 2880);
  assert.deepEqual([f.log().length, f.log('hand').length], [1, 0]);
  await steps(f, 2910, 2969);
  assert.deepEqual([f.log().length, f.log('hand').length], [2, 0]);
  await steps(f, 2970);
  assert.deepEqual([f.log().length, f.log('hand').length, f.flow(id).active], [2, 1, 'duet']);
});

test('일하는 중 · 2시간 안에 움직였으면 넘기지 않고, 6시간이 지나면 넘긴다. 예상 시각을 적었으면 그때까지 기다린다', async (t) => {
  const f = room(t, { start: NINE });
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), dots = await f.tool('dots');
  await steps(f, 120, 150);
  await steps(f, 200);
  await dots('ieum_next', {});
  for (const m of [290, 350]) { await steps(f, m); await dots('ieum_files', { op: 'write', id, name: '초안' + m + '.md', kind: 'result', roles: ['pickle'], text: '# 초안' }); }
  await steps(f, 359);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 360);
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [1, 'duet']);
  const g = room(t, { start: NINE });
  await g.ready;
  await hands(g, ['dots', 'muse', 'duet']);
  const slow = await made(g, ['dots', 'muse'], { ...DOTS, deliverables: [{ kind: 'research', role: 'dots' }] });
  const item = g.sql.prepare('SELECT id FROM ieum_deliverable WHERE job_id=? ORDER BY position').get(slow).id;
  await (await g.tool('dots'))('ieum_files', { op: 'accept', id: slow, deliverable_id: item, eta_minutes: 400 });
  await steps(g, 210, 390);
  assert.deepEqual([g.log().length, g.log('hand').length], [0, 0]);
  await steps(g, 400, 430, 490);
  assert.deepEqual([g.log().length, g.log('hand').length], [2, 1]);
  // 안 낸 결과물도 함께 넘어가고, 새 담당이 다시 접수한다
  assert.deepEqual({ ...g.sql.prepare('SELECT role,status,eta FROM ieum_deliverable WHERE id=?').get(item) }, { role: 'duet', status: 'requested', eta: null });
  assert.equal(JSON.parse(g.row(slow).deliverables)[0].role, 'duet');
});

test('넘기기 · 파일 권한도 새 담당에게 가고 되돌리면 돌아온다. 결과보고 문서 담당은 넘기지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], { workflow: 'parallel', report: { role: 'dots', format: 'docx' }, deliverables: [{ kind: 'research', role: 'dots' }] });
  await (await f.tool('muse'))('ieum_submit', { id, text: '문안' });
  const share = await f.api('/api/files', { op: 'write', id, name: '원문.md', kind: 'source', roles: ['dots', 'muse'], text: '# 원문' });
  const reads = () => JSON.parse(f.sql.prepare('SELECT roles FROM ieum_file WHERE file_id=?').get(share.file.file_id).roles).sort();
  const items = () => f.sql.prepare('SELECT kind,role FROM ieum_deliverable WHERE job_id=? ORDER BY position').all(id).map((r) => [r.kind, r.role]);
  const spec = () => JSON.parse(f.row(id).deliverables).map((d) => [d.kind, d.role]);
  await steps(f, 120, 150, 210);
  assert.deepEqual(reads(), ['duet', 'muse']);
  assert.deepEqual(items(), [['research', 'duet'], ['doc', 'dots']]);
  assert.deepEqual(spec(), items());
  assert.equal((await (await f.tool('duet'))('ieum_files', { op: 'text', file_id: share.file.file_id })).text, '# 원문');
  await f.api('/api/manage', { action: 'undo', id: f.log('hand')[0].id });
  assert.deepEqual([reads(), items(), spec()], [['dots', 'muse'], [['research', 'dots'], ['doc', 'dots']], [['research', 'dots'], ['doc', 'dots']]]);
});

test('되돌림 · 꺼진 비서에게 되돌렸는데 부를 수 있는 비서가 없으면, 되돌림은 남고 나에게 묻는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse']);
  const id = await made(f, ['muse', 'dots'], { ...order, order: ['muse', 'dots'] }), dots = await f.tool('dots');
  await (await f.tool('muse'))('ieum_submit', { id, version: 1, text: '문안', handoff: '문안' });
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  f.sql.exec("UPDATE ieum_push_sub SET roles='[\"pickle\"]'");
  const out = await dots('ieum_submit', { id, version: 2, action: 'return', target: 'muse', text: '시간을 고치세요' });
  assert.deepEqual([out.ok, out.active, out.message], [true, 'muse', undefined]);
  await steps(f, 5, 10);
  assert.deepEqual([f.log().length, f.log('hand').length, f.log('ask').map((r) => [r.role, r.target])], [0, 0, [['muse', 'dots']]]);
  // 내가 넘기면 닷츠가 고치기까지 함께 맡는다
  await f.api('/api/manage', { action: 'hand', id, to: 'dots' });
  assert.deepEqual([f.flow(id).active, f.flow(id).sequence, f.flow(id).feedback], ['dots', ['dots', 'pickle'], '시간을 고치세요']);
});

test('쉬었다 다시 시작 · 밤새 쉰 뒤 바로 넘기지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 180);
  await f.pause();
  f.at(20 * 60); // 다음 날 09:00
  await f.resume();
  await f.cron();
  f.go(29);
  await f.cron();
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [0, 'dots']);
  f.go(1); // 일한 시간으로 210분이고 다시 시작한 지 30분
  await f.cron();
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [1, 'duet']);
});

test('밤 · 앱을 내가 열어야 하는 비서는 밤에 넘기지 않고, 아침에 처음 울린 뒤 90분을 준다', async (t) => {
  const f = room(t, { start: ONE + 7 * 3600 }); // 20:00
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  await made(f, ['dots', 'muse'], DOTS);
  for (let m = 120; m <= 15 * 60 + 25; m += 5) await steps(f, m); // 다음 날 11:25까지. 10:00과 10:30에 부른다
  assert.deepEqual([f.log().map((r) => (r.at - f.now()) / 60 + 15 * 60 + 25), f.log('hand').length], [[14 * 60, 14 * 60 + 30], 0]);
  await steps(f, 15 * 60 + 30);
  assert.equal(f.log('hand').length, 1);
});

test('넘기지 않는 업무 · 닫은 업무, 이미 있던 업무, v가 없는 콘텐츠, 챙기기를 끈 협업실', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const shut = await made(f, ['dots', 'muse'], DOTS), content = await made(f, ['dots', 'muse'], DOTS);
  f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at,job_id) VALUES(?,'c1','콘텐츠','{\"channels\":[\"threads\"]}',?,?)").run(owner, ONE, content);
  await steps(f, 120, 150);
  await f.api('/api/review', { id: shut, action: 'close' });
  await steps(f, 210, 600);
  assert.equal(f.log('hand').length, 0);
  for (const id of [shut, content]) await f.denied('/api/manage', { action: 'hand', id }, undefined, 409);
  const g = room(t);
  await g.ready;
  await hands(g, ['dots', 'muse', 'duet']);
  await made(g, ['dots', 'muse'], DOTS);
  const { policy } = await g.api('/api/autonomy', { action: 'overview' });
  await g.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, manage: false } });
  await steps(g, 120, 150, 210);
  assert.equal(g.log('hand').length, 0);
});

test('서버가 돌리는 닷츠 · 부르지 않고 90분 뒤 넘기고, 무료 사용량을 다 썼으면 바로 넘긴다. 검증이 아닌 자리는 주지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['muse', 'duet']);
  f.env.AI = { run: async () => { throw Error('3040: capacity temporarily exceeded'); } };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const id = await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 5, 60, 89);
  assert.equal(f.log('hand').length, 0);
  await steps(f, 90);
  assert.deepEqual([f.log().length, f.log('hand').map((r) => r.target)], [0, ['duet']]);
  assert.equal(f.flow(id).active, 'duet');
  const g = room(t);
  await g.ready;
  await hands(g, ['muse', 'duet']);
  g.env.AI = { run: async () => { throw Error('4006: you have used up your daily free allocation of 10,000 neurons'); } };
  await g.api('/api/dotscloud', { action: 'set', enabled: true });
  const quick = await made(g, ['dots', 'muse'], DOTS);
  await steps(g, 5);
  // 5분 점검은 닷츠 실행과 챙기기를 나란히 돌리므로 다음 점검에 넘길 수도 있다
  await steps(g, 10);
  assert.deepEqual([g.log('hand').map((r) => r.target), g.flow(quick).active], [['duet'], 'duet']);
  // 글을 쓰던 뮤즈가 늦어도 서버 닷츠에게는 주지 않는다
  const h = room(t);
  await h.ready;
  await hands(h, ['muse']);
  h.env.AI = { run: async () => ({ response: '맞음' }) };
  await h.api('/api/dotscloud', { action: 'set', enabled: true });
  const text = await made(h, ['muse'], { workflow: 'parallel' });
  await steps(h, 120, 150, 210);
  assert.deepEqual([h.log('hand').length, h.log('ask').map((r) => r.target)], [0, [null]]);
  assert.match(await h.denied('/api/manage', { action: 'hand', id: text, target: 'muse', to: 'dots' }, undefined, 409), /검증만/);
});

test('담당 고르기 · 24시간 안에 다녀간 비서를 먼저 고른다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'grok']);
  await (await f.tool('grok'))('ieum_checkin', {});
  await made(f, ['dots', 'muse'], DOTS);
  await steps(f, 120, 150, 210);
  assert.deepEqual(f.log('hand').map((r) => r.target), ['grok']);
});

test('콘텐츠 새 방식 · 글을 이어 쓸 비서가 기획뿐이면 기획 글을 보관하고 이어 쓰며, 검수는 맡을 비서가 없으면 건너뛴다', async (t) => {
  const team = { plan: 'gemini', write: 'muse', check: 'dots' };
  const f = room(t);
  await f.ready;
  await hands(f, ['gemini', 'muse', 'dots']);
  const start = async () => {
    const id = await made(f, ['gemini', 'muse', 'dots'], { ...order, order: ['gemini', 'muse', 'dots'] });
    f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at,job_id) VALUES(?,?,'콘텐츠','{\"channels\":[\"threads\"],\"v\":2}',?,?)").run(owner, 'c' + id, ONE, id);
    f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.team',json(?)) WHERE id=?").run(JSON.stringify(team), id);
    await (await f.tool('gemini'))('ieum_submit', { id, version: 1, text: '기획 글', handoff: '기획 요약' });
    return id;
  };
  const id = await start();
  await steps(f, 120, 150, 210);
  let row = f.row(id), flow = f.flow(id);
  assert.deepEqual([row.gemini, flow.active, flow.sequence, flow.team], [null, 'gemini', ['gemini', 'dots', 'pickle'], { plan: 'gemini', write: 'gemini', check: 'dots' }]);
  assert.deepEqual(flow.archive.map((a) => [a.role, a.text]), [['gemini', '기획 글']]);
  assert.equal(JSON.parse(f.log('hand')[0].body).mode, 'again');
  await (await f.tool('gemini'))('ieum_submit', { id, version: flow.version, text: '올릴 글', handoff: '올릴 글' });
  // 검수 차례인 닷츠가 늦는데 남은 비서가 없으면(뮤즈는 한 번 빠짐) 피클 확인으로 간다
  for (const m of [120, 30, 60]) { f.go(m); await f.cron(); }
  row = f.row(id); flow = f.flow(id);
  assert.deepEqual([flow.active, flow.sequence, JSON.parse(row.roles), row.gemini], ['pickle', ['gemini', 'pickle'], ['gemini'], '올릴 글']);
  assert.deepEqual([f.log('hand').at(-1).target, JSON.parse(f.log('hand').at(-1).body).mode], [null, 'skip']);
});

test('넘기기 단추 · 누구 일인지 모르거나 줄 수 없는 비서면 까닭을 알린다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const both = await made(f, ['dots', 'muse'], { workflow: 'parallel' }), id = await made(f, ['dots', 'muse'], DOTS);
  const no = (data, status = 409) => f.denied('/api/manage', { action: 'hand', ...data }, undefined, status);
  assert.match(await no({ id: both }, 400), /누구/);
  await no({ id, to: 'pickle' }, 400);
  await no({ id, to: 'dots' }, 400);
  await no({ id, more: 1 }, 400);
  await no({ id, target: 'muse' }); // 아직 차례가 아님
  await f.api('/api/roleswitch', { action: 'set', role: 'gemini', enabled: false });
  assert.match(await no({ id, to: 'gemini' }), /꺼져 있습니다/);
  const out = await f.api('/api/manage', { action: 'hand', id });
  assert.deepEqual([out.ok, out.to, f.flow(id).active], [true, 'duet', 'duet']);
  await f.pause();
  assert.match(await no({ id }), /일시정지/);
  await f.denied('/role-api/manage', { action: 'hand', id }, await f.browser('muse'), 403);
});

// ── 대신 배정과 피클의 지시(부품 5) ──
// 내가 피클에게 맡긴 배정 요청. 보통은 뮤즈(글)·닷츠(확인)·듀엣(준비)이 추천되는 글이다.

test('대신 배정 · 59분에는 피클을 기다리고 61분에 이음이 나눠 맡겨 바로 부른다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots']);
  const plan = await asked(f);
  await steps(f, 30, 59);
  assert.equal(jobOf(f, plan), null);
  const phone = f.sent.phone;
  await steps(f, 61);
  const row = jobOf(f, plan);
  assert.deepEqual([rolesOf(row), row.automatic, row.created_via, row.title, row.source, row.request_id],
    [['duet', 'muse', 'dots'], 1, LINE, plan.title, plan.source, plan.request_id]);
  assert.ok(f.sent.phone > phone, '맡은 비서를 바로 부른다');
  for (const role of ['duet', 'muse', 'dots']) assert.equal(f.open(role).length, 1);
  // 내가 준 지시로 보이지 않는다
  const { brief } = await (await f.tool('dots'))('ieum_get', { id: row.id });
  assert.equal(brief.assignments[0].by, 'default');
  const [mark, ...rest] = f.log('assign');
  assert.equal(rest.length, 0);
  assert.deepEqual([mark.scope, mark.item_id, mark.actor, mark.at, JSON.parse(mark.body).roles], ['plan', plan.id, 'system', f.now(), ['duet', 'muse', 'dots']]);
  await steps(f, 66, 71);
  assert.deepEqual([f.log('assign').length, f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n], [1, 1]);
  // 업무함에 이음이 나눠 맡긴 일로 보인다
  const { managed, plans } = await f.api('/api/state'), line = managed.find((m) => m.kind === 'assign');
  assert.deepEqual([line.id, line.title, line.roles, plans[0].status], [row.id, plan.title, ['duet', 'muse', 'dots'], 'assigned']);
  // 이음이 고른 담당이므로 늦으면 다른 비서처럼 챙긴다
  await steps(f, 61 + 120);
  assert.deepEqual(f.log().map((r) => r.role).sort(), ['dots', 'duet', 'muse']);
});

test('대신 배정 · 이 버전을 올릴 때 이미 기다리던 배정 요청은 그대로 피클을 기다린다', async (t) => {
  const f = room(t, { open: false });
  const key = 'old-plan';
  f.sql.prepare(`INSERT INTO ieum_plan_request(owner,request_id,title,source,roles,created_at) VALUES(?,?,'강연 안내문','12월 20일','["duet","muse"]',?)`).run(owner, key, ONE - 7200);
  await f.api('/api/state');
  await hands(f, ['duet', 'muse']);
  await steps(f, 5, 61, 200);
  assert.equal(f.sql.prepare('SELECT job_id FROM ieum_plan_request WHERE request_id=?').get(key).job_id, null);
  const plan = await asked(f);
  f.go(61);
  await f.cron();
  assert.ok(jobOf(f, plan));
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 1);
});

test('대신 배정 · 꺼졌거나 연결이 없는 비서는 뽑지 않고, 후보에 없던 비서가 그 일을 이어 맡는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse']);
  await f.tool('dots');
  // 닷츠만 후보였는데 꺼짐 → 후보에 없던 듀엣이 확인을 맡음
  const only = await asked(f, { title: '정원 수치 검토', source: '정원 40명과 신청 42명이 맞는지 확인', roles: ['dots'] });
  // 닷츠 → 뮤즈 순서에서 닷츠가 꺼짐 → 듀엣 → 뮤즈
  const line = await asked(f, { title: '강연 안내문', source: '안내문을 쓰고 날짜가 맞는지 확인해 주세요. 12월 20일', roles: ['dots', 'muse'], workflow: 'sequential', order: ['dots', 'muse'] });
  await off(f, 'dots');
  await steps(f, 61, 62, 66);
  const one = jobOf(f, only), two = jobOf(f, line);
  assert.deepEqual(rolesOf(one), ['duet']);
  const { task } = (await (await f.tool('duet'))('ieum_get', { id: one.id })).brief;
  assert.match(task, /닷츠 대신/);
  assert.ok(task.includes(JSON.parse(readFileSync('shared/capabilities.json', 'utf8')).roles.dots.task));
  assert.deepEqual([rolesOf(two), JSON.parse(two.flow).sequence], [['duet', 'muse'], ['duet', 'muse', 'pickle']]);
  // 연결하지 않은 비서(그록)도 뽑지 않는다
  const none = await asked(f, { title: '정원 수치 검토', source: '정원이 맞는지 확인', roles: ['grok'] });
  f.go(61);
  await f.cron();
  assert.deepEqual(rolesOf(jobOf(f, none)), ['duet']);
  // 내가 후보에서 뺀 비서는, 고른 비서가 할 수 있으면 넣지 않는다
  const mine = await asked(f, { title: '강연 안내문', source: '안내문을 쓰고 날짜가 맞는지 확인해 주세요. 12월 20일', roles: ['duet'] });
  f.go(61);
  await f.cron();
  assert.deepEqual(rolesOf(jobOf(f, mine)), ['duet']);
  // 글에서 빼라고 한 비서도 넣지 않는다
  await off(f, 'dots', true);
  const barred = await asked(f, { title: '정원 수치 검토', source: '듀엣은 제외하고 정원이 맞는지 확인', roles: ['dots'] });
  await off(f, 'dots');
  f.go(61);
  await f.cron();
  assert.deepEqual(rolesOf(jobOf(f, barred)), ['muse']);
});

test('대신 배정 · 담당은 셋까지, 정해 둔 결과물 담당은 꼭 넣고, 담당 목록과 순서가 같다', async (t) => {
  const f = room(t);
  await f.ready;
  const all = ['duet', 'muse', 'dots', 'gemini', 'grok'];
  await hands(f, all);
  const wide = await asked(f, { roles: all, workflow: 'sequential', order: ['grok', 'gemini', 'dots', 'muse', 'duet'], delay_minutes: 60 });
  const made = await asked(f, { roles: all, workflow: 'sequential', deliverables: [{ kind: 'research', role: 'gemini' }] });
  const free = await asked(f, { roles: all });
  await steps(f, 61, 62, 66, 71);
  for (const plan of [wide, made, free]) {
    const row = jobOf(f, plan), flow = row.flow && JSON.parse(row.flow);
    assert.ok(rolesOf(row).length <= 3, row.roles);
    if (flow) assert.deepEqual(flow.sequence.slice(0, -1).sort(), rolesOf(row).slice().sort());
  }
  // 내가 정한 순서와 기다리는 시간을 지킨다
  const flow = JSON.parse(jobOf(f, wide).flow);
  assert.deepEqual([flow.sequence, flow.delay_minutes], [['dots', 'muse', 'duet', 'pickle'], 60]);
  assert.ok(rolesOf(jobOf(f, made)).includes('gemini'));
  assert.deepEqual(JSON.parse(jobOf(f, made).deliverables).map((d) => [d.kind, d.role])[0], ['research', 'gemini']);
  assert.equal(jobOf(f, free).flow, null);
  // 순서를 정하지 않은 순차 업무는 준비 → 글 → 확인
  const line = await asked(f, { workflow: 'sequential' });
  f.go(61);
  await f.cron();
  assert.deepEqual(JSON.parse(jobOf(f, line).flow).sequence, ['duet', 'muse', 'dots', 'pickle']);
});

test('대신 배정 · 맡을 비서가 없으면 등록하지 않고 한 번만 알리며, 비서를 연결하면 이어서 맡긴다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.phone(['pickle']);
  const plan = await asked(f);
  await steps(f, 59);
  assert.equal(f.sent.phone, 0);
  for (let m = 61; m < 300; m += 5) await steps(f, m);
  assert.deepEqual([jobOf(f, plan), f.sent.phone, f.log('ask').length, f.log('assign').length], [null, 1, 1, 0]);
  assert.match(f.note().title, /맡길 비서가 없습니다/);
  assert.match(f.note().body, /강연 안내문 준비/);
  const [ask] = (await f.api('/api/state')).managed;
  assert.deepEqual([ask.kind, ask.plan, ask.title, ask.why, ask.roles], ['ask', plan.id, plan.title, 'none', []]);
  // 나눠 맡긴 줄이 많아도 묻는 줄은 밀리지 않는다
  for (let i = 0; i < 25; i++) {
    const { id } = f.sql.prepare("INSERT INTO ieum_plan_request(owner,request_id,title,source,roles,created_at,cancelled_at) VALUES(?,?,'앞선 일','','[]',1,1) RETURNING id").get(owner, 'past-' + i);
    f.sql.prepare("INSERT INTO ieum_manage(owner,scope,item_id,kind,actor,body,event_key,at) VALUES(?,'plan',?,'assign','system','{\"roles\":[\"duet\"]}',?,?)").run(owner, id, 'assign:plan:' + id, f.now() + 60);
  }
  assert.deepEqual((await f.api('/api/state')).managed.map((m) => m.kind), ['ask', 'assign', 'assign', 'assign']);
  f.sql.prepare("DELETE FROM ieum_manage WHERE kind='assign'").run();
  await f.tool('duet');
  for (let m = 300; m <= 335; m += 5) await steps(f, m);
  assert.deepEqual([rolesOf(jobOf(f, plan)), f.sent.phone], [['duet'], 1]);
  assert.equal((await f.api('/api/state')).managed.some((m) => m.kind === 'ask'), false);
});

test('대신 배정 · 고정한 담당이나 결과물 담당이 꺼져 있으면 다른 비서를 고르지 않고 나에게 묻는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots', 'pickle']);
  const plan = await asked(f, { roles: ['dots', 'muse'], roles_locked: true }), file = await asked(f, { roles: ['dots', 'muse'], deliverables: [{ kind: 'research', role: 'dots' }] });
  await off(f, 'dots');
  const phone = f.sent.phone;
  for (let m = 61; m < 180; m += 5) await steps(f, m);
  assert.deepEqual([jobOf(f, plan), jobOf(f, file), f.log('ask').length], [null, null, 2]);
  assert.ok(f.sent.phone - phone <= 2 && f.sent.phone > phone);
  assert.match(f.note().body, /닷츠/);
  const asks = (await f.api('/api/state')).managed.filter((m) => m.kind === 'ask');
  assert.deepEqual(asks.map((m) => [m.plan, m.why, m.roles]).sort((a, b) => a[0] - b[0]), [[plan.id, 'off', ['dots']], [file.id, 'off', ['dots']]]);
  await off(f, 'dots', true);
  for (let m = 180; m <= 240; m += 5) await steps(f, m);
  assert.deepEqual(rolesOf(jobOf(f, plan)), ['muse', 'dots']);
  assert.ok(rolesOf(jobOf(f, file)).includes('dots'));
  // 고정한 담당은 이음이 등록해도 내가 고른 담당이다. 늦어도 저절로 바꾸지 않는다
  f.go(120); await f.cron();
  f.go(30); await f.cron();
  f.go(60); await f.cron();
  assert.equal(f.log('hand').some((r) => r.item_id === jobOf(f, plan).id), false);
});

test('대신 배정 · 피클이 뒤늦게 배정하면 업무는 하나이고 이미 맡긴 번호를 정상으로 답한다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots']);
  const plan = await asked(f), pickle = await f.tool('pickle');
  const late = () => pickle('ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['muse'], workflow: 'sequential', tasks: { muse: '세 문장으로' } });
  await steps(f, 61);
  const row = jobOf(f, plan), out = await late();
  assert.deepEqual([out.ok, out.id, out.plan_id], [true, row.id, plan.id]);
  assert.match(out.message, new RegExp('이미 나눠 맡겼습니다\\(#' + row.id + '\\)'));
  assert.deepEqual([f.row(row.id), f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n], [row, 1]);
  // 피클이 먼저 등록한 업무의 재시도는 지금 그대로다
  const own = await asked(f), args = { plan_id: own.id, request_id: own.request_id, title: own.title, source: own.source, roles: ['duet'] };
  const first = await pickle('ieum_create', args), again = await pickle('ieum_create', args);
  assert.deepEqual([again.id, again.message], [first.id, undefined]);
  f.go(61);
  await f.cron();
  assert.deepEqual([f.log('assign').length, rolesOf(jobOf(f, own))], [1, ['duet']]);
});

test('겹침 · 이음과 피클이 같은 순간 배정해도 업무는 하나이고 둘 다 오류가 없다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots']);
  const plan = await asked(f), pickle = await f.tool('pickle');
  const late = () => pickle('ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['muse'] });
  f.at(61);
  let ours = 0, his = 0;
  const check = (sent) => {
    if (sent instanceof Error) throw sent;
    const rows = f.sql.prepare('SELECT id,created_via FROM ieum_job').all(), mine = rows[0].created_via === LINE;
    assert.equal(rows.length, 1);
    assert.deepEqual([sent.id, f.log('assign').length, f.log('ask').length, jobOf(f, plan).id], [rows[0].id, Number(mine), 0, rows[0].id]);
    if (mine) ours++;
    else his++;
  };
  const sql = /ieum_(job|manage|plan_request)/;
  assert.ok(await everyStep(f, () => f.cron(), late, (r) => { if (r.act instanceof Error) throw r.act; check(r.other); }, sql) > 3);
  assert.ok(await everyStep(f, late, () => f.cron(), (r) => { if (r.other instanceof Error) throw r.other; check(r.act); }, sql) > 1);
  assert.ok(ours > 0 && his > 0, ours + '/' + his);
  // 두 점검이 겹쳐도, 그 순간 맡기기를 취소하거나 담당을 꺼도 어긋나지 않는다
  assert.ok(await everyStep(f, () => f.cron(), () => f.cron(), () => assert.deepEqual([f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, f.log('assign').length], [1, 1]), sql) > 3);
  await everyStep(f, () => f.cron(), () => f.api('/api/pickleplan', { action: 'cancel', id: plan.id }), () => {
    const { job_id, cancelled_at } = f.sql.prepare('SELECT job_id,cancelled_at FROM ieum_plan_request').get();
    assert.deepEqual([f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, f.log('ask').length], [job_id === null ? 0 : 1, 0]);
    assert.notEqual(job_id === null, cancelled_at === null);
  }, sql);
});

test('대신 배정 · 옛 방식의 콘텐츠, 쉬는 중, 챙기기를 끈 협업실, 취소한 요청은 건드리지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'dots']);
  const content = await asked(f), gone = await asked(f);
  f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at) VALUES(?,?,'콘텐츠','{\"channels\":[\"threads\"]}',?)").run(owner, content.request_id, ONE);
  await f.api('/api/pickleplan', { action: 'cancel', id: gone.id });
  await steps(f, 61, 130);
  assert.deepEqual([jobOf(f, content), jobOf(f, gone), f.log('ask').length], [null, null, 0]);
  // 쉰 시간은 빼고 세고, 다시 시작한 뒤 30분은 쉰다
  const g = room(t);
  await g.ready;
  await hands(g, ['duet', 'muse', 'dots']);
  const plan = await asked(g);
  g.at(10);
  await g.pause();
  await steps(g, 61, 100);
  g.at(110);
  await g.resume();
  await steps(g, 120, 139, 159);
  assert.equal(jobOf(g, plan), null);
  await steps(g, 161);
  assert.ok(jobOf(g, plan));
  const h = room(t);
  await h.ready;
  await hands(h, ['duet', 'muse', 'dots']);
  const quiet = await asked(h), { policy } = await h.api('/api/autonomy', { action: 'overview' });
  await h.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, manage: false } });
  await steps(h, 61, 130);
  assert.equal(jobOf(h, quiet), null);
});

test('휴대폰 · 밤에 이음이 나눠 맡긴 업무는 울리지 않고 아침 9시 뒤 한 번 알린다', async (t) => {
  const f = room(t, { start: ONE + 9 * 3600 }); // 22:00
  await f.ready;
  await hands(f, ['duet', 'muse']);
  const plan = await asked(f);
  await steps(f, 61, 66);
  assert.ok(jobOf(f, plan));
  assert.equal(f.sent.phone, 0);
  await steps(f, 10 * 60 + 50);
  assert.equal(f.sent.phone, 0);
  await steps(f, 11 * 60 + 1);
  const rang = f.sent.phone;
  assert.ok(rang >= 1);
});

test('피클의 지시 · 독려와 넘기기는 피클과 나만 하고, 까닭을 남긴다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'gemini']);
  const id = await made(f, ['dots', 'muse'], DOTS), pickle = f.pickle, web = await f.browser('pickle');
  const no = (data, status) => f.denied('/role-api/final', { id, ...data }, web, status);
  f.go(20);
  const { version } = f.flow(id), called = f.open('dots')[0].event_id;
  const nudged = await pickle('ieum_finalize', { id, action: 'nudge', text: '오늘 안에 필요합니다' });
  assert.deepEqual([nudged.ok, nudged.roles, f.flow(id).version], [true, ['dots'], version]);
  assert.notEqual(f.open('dots')[0].event_id, called, '새 요청으로 다시 불린다');
  assert.deepEqual(f.log().map((r) => [r.role, r.actor, r.reason]), [['dots', 'pickle', '오늘 안에 필요합니다']]);
  assert.match(await no({ action: 'nudge' }, 409), /조금 전/);
  // 받을 비서를 비우면 이음이 고른다
  const out = await pickle('ieum_finalize', { id, action: 'hand', version, text: '닷츠가 답이 없습니다' });
  assert.deepEqual([out.ok, out.from, out.to, f.flow(id).sequence], [true, 'dots', 'duet', ['duet', 'muse', 'pickle']]);
  assert.deepEqual(f.log('hand').map((r) => [r.role, r.target, r.actor, r.reason, JSON.parse(r.body).cause]), [['dots', 'duet', 'pickle', '닷츠가 답이 없습니다', 'pickle']]);
  assert.equal(f.flow(id).history.at(-1).by, 'pickle');
  assert.equal(f.row(id).final, null);
  // 전용 브라우저에서도 되고, 받을 비서를 고를 수 있다
  const next = await f.api('/role-api/final', { id, action: 'hand', target: 'duet', to: 'gemini' }, web);
  assert.deepEqual([next.to, f.flow(id).active], ['gemini', 'gemini']);
  // 옛 단계 번호로 보내면 바꾸지 않는다
  await no({ action: 'hand', version }, 409);
  for (const bad of [{ action: 'hand', to: 'pickle' }, { action: 'hand', more: 1 }, { action: 'nudge', to: 'duet' }, { action: 'hand', text: 3 }, { action: 'undo' }]) await no(bad, 400);
  assert.match(await f.denied('/role-api/final', { id: 99, action: 'nudge' }, web, 409), /다시 부를 비서가 없습니다/);
  // 다른 비서는 어느 길로도 못 한다
  for (const role of ['muse', 'gemini']) await f.denied('/role-api/final', { id, action: 'nudge' }, await f.browser(role), 403);
  const rows = [f.log().length, f.log('hand').length];
  for (const action of ['nudge', 'hand']) {
    const { result } = await f.api('/role-api/rpc', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_finalize', arguments: { id, action } } }, await f.browser('gemini'));
    assert.equal(result.isError, true);
  }
  assert.deepEqual([f.log().length, f.log('hand').length], rows);
  // 업무함에 피클이 한 일로 보인다
  const { managed } = await f.api('/api/state');
  assert.deepEqual(managed.filter((m) => m.kind === 'hand').map((m) => [m.role, m.target, m.actor, m.why]).sort(), [['dots', 'duet', 'pickle', 'pickle'], ['duet', 'gemini', 'pickle', 'pickle']]);
  // 나도 같은 길로 할 수 있다
  assert.equal((await f.api('/api/final', { id, action: 'nudge' })).ok, true);
});

test('피클의 지시 · 병렬 업무에서 누구 일인지 빼면 400이고, 기다리는 비서를 알려 준다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], { workflow: 'parallel' }), web = await f.browser('pickle');
  const why = await f.denied('/role-api/final', { id, action: 'hand' }, web, 400);
  assert.match(why, /누구/);
  assert.match(why, /닷츠/);
  assert.match(why, /뮤즈/);
  assert.equal(f.log('hand').length, 0);
  // 독려는 비우면 기다리는 비서 모두를 부른다
  assert.deepEqual((await f.api('/role-api/final', { id, action: 'nudge' }, web)).roles.sort(), ['dots', 'muse']);
  const out = await f.api('/role-api/final', { id, action: 'hand', target: 'dots' }, web);
  assert.deepEqual([out.to, rolesOf(f.row(id))], ['duet', ['duet', 'muse']]);
});

test('피클의 지시 · 내가 직접 고른 담당은 바꾸지 않고 나에게 묻는다. 계속 기다리기로 하면 피클도 바꾸지 못한다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet', 'pickle']);
  const id = await f.job(['dots', 'muse'], DOTS), pickle = await f.tool('pickle'), before = f.row(id);
  f.go(20);
  const phone = f.sent.phone, out = await pickle('ieum_finalize', { id, action: 'hand', text: '급합니다' });
  assert.deepEqual([out.ok, out.asked, f.row(id), f.log('hand').length], [true, true, before, 0]);
  assert.match(out.message, /직접 고른 담당/);
  assert.ok(f.sent.phone > phone);
  const again = f.sent.phone;
  assert.equal((await pickle('ieum_finalize', { id, action: 'hand' })).asked, true);
  assert.deepEqual([f.log('ask').length, f.sent.phone], [1, again]);
  const ask = (await f.api('/api/state')).managed.find((m) => m.kind === 'ask');
  assert.deepEqual([ask.id, ask.role, ask.target, ask.why], [id, 'dots', 'duet', 'mine']);
  // 피클이 일찍 물어도 이음의 독려는 그대로 간다. 때가 되어도 같은 일로 두 번 알리지 않는다
  await steps(f, 120, 150);
  assert.equal(f.log().length, 2);
  const rang = f.sent.phone;
  await steps(f, 210, 215, 300);
  assert.deepEqual([f.log('ask').length, f.log('hand').length, f.sent.phone], [1, 0, rang]);
  await f.api('/api/manage', { action: 'wait', id: ask.record });
  const web = await f.browser('pickle');
  assert.match(await f.denied('/role-api/final', { id, action: 'hand' }, web, 409), /계속 기다리기/);
  await steps(f, 330, 360);
  assert.equal((await f.api('/api/state')).managed.some((m) => m.kind === 'ask'), false);
  assert.equal(f.flow(id).active, 'dots');
  // 내가 누르면 늘 된다
  const gave = await f.api('/api/manage', { action: 'hand', id });
  assert.equal(gave.to, 'duet');
  // 내가 되돌린 담당도 내가 고른 담당이다. 받을 비서를 적어 보내도 바로 바꾸지 않는다
  await f.api('/api/manage', { action: 'undo', id: gave.record });
  const forced = await pickle('ieum_finalize', { id, action: 'hand', to: 'duet' });
  assert.deepEqual([forced.asked, f.flow(id).active], [true, 'dots']);
});

test('통합 조회 · 늦은 일을 다섯 건까지 함께 보여 주되 할 일 수와 action에는 새 값이 없다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const pickle = await f.tool('pickle'), web = await f.browser('pickle');
  for (let i = 0; i < 6; i++) await made(f, ['muse'], { workflow: 'parallel', title: '글 ' + i });
  const early = await pickle('ieum_checkin', {});
  assert.deepEqual([early.late, early.ready], [undefined, 0]);
  f.at(121);
  const now = await pickle('ieum_checkin', {}), board = await f.api('/role-api/state', undefined, web);
  assert.deepEqual([now.ready, now.suggested_next, now.late.length], [0, null, 5]);
  assert.deepEqual([now.late[0].id, now.late[0].title, now.late[0].role, now.late[0].since], [1, '글 0', 'muse', ONE]);
  assert.match(now.guide, /nudge[\s\S]*hand/);
  assert.deepEqual(board.late.map((m) => m.id), now.late.map((m) => m.id));
  const actions = (o) => (o && typeof o === 'object' ? [...(typeof o.action === 'string' ? [o.action] : []), ...Object.values(o).flatMap(actions)] : []);
  f.go(11); // 그사이 이음도 스스로 불렀을 수 있다
  await pickle('ieum_finalize', { id: 1, action: 'nudge' });
  await pickle('ieum_finalize', { id: 2, action: 'hand' });
  for (const view of [await pickle('ieum_checkin', {}), await pickle('ieum_next', {}), await f.api('/role-api/state', undefined, web), await (await f.tool('duet'))('ieum_next', {}), await (await f.tool('muse'))('ieum_checkin', {})])
    for (const action of actions(view)) assert.doesNotMatch(action, /^(nudge|assign|wait_owner)$/);
  // 다른 비서의 조회에는 없다
  assert.equal((await (await f.tool('duet'))('ieum_checkin', {})).late, undefined);
  // 조회용 주소(REST)는 늦은 업무 수만 알려 주고, 그것만으로 켜지지는 않는다
  const token = (await f.api('/api/rest', { action: 'issue', role: 'pickle', revision: null })).token;
  const poll = await (await worker.fetch(new Request(origin + '/api/v1/pickle/poll', { headers: { Authorization: 'Bearer ' + token } }), f.env)).json();
  assert.deepEqual([poll.needs_attention, poll.why, poll.ready, poll.late], [false, [], 0, 5]);
});

test('옛 피클 브라우저 · 읽기 전용이면 독려와 넘기기를 막고 다시 연결하라고 알린다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['dots', 'muse', 'duet']);
  const id = await made(f, ['dots', 'muse'], DOTS), web = await f.browser('pickle');
  assert.equal((await f.api('/role-api/state', undefined, web)).legacy_browser, undefined);
  f.sql.prepare("UPDATE ieum_link SET browser_write=0 WHERE role='pickle'").run();
  assert.equal((await f.api('/role-api/state', undefined, web)).legacy_browser, true);
  for (const action of ['nudge', 'hand']) assert.match(await f.denied('/role-api/final', { id, action }, web, 403), /다시 연결/);
  assert.deepEqual([f.log().length, f.log('hand').length], [0, 0]);
});

test('피클 도구 · 최종 보고 도구가 독려·넘기기와 받을 비서를 받고, 배정 번호는 통합 조회의 plans로 안내한다', async (t) => {
  const f = room(t);
  const web = await f.browser('pickle');
  const { result } = await f.api('/role-api/rpc', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, web);
  const tool = (name) => result.tools.find((x) => x.name === name);
  const { properties } = tool('ieum_finalize').inputSchema;
  assert.deepEqual(properties.action.enum, ['final', 'return', 'retry', 'issue', 'nudge', 'hand']);
  assert.deepEqual(properties.to.enum, ['duet', 'muse', 'dots', 'gemini', 'grok']);
  assert.match(tool('ieum_finalize').description, /nudge[\s\S]*hand/);
  assert.match(tool('ieum_create').inputSchema.properties.plan_id.description, /통합 조회의 plans/);
  assert.doesNotMatch(JSON.stringify(result.tools), /ieum_plan\b/);
  const { key } = await f.api('/api/key', { role: 'pickle' });
  const spec = await (await worker.fetch(new Request(origin + '/api/v2/openapi.json?role=pickle', { headers: { Authorization: 'Bearer ' + key } }), f.env)).json();
  const { description } = spec.paths['/api/v2/tools/ieum_finalize'].post;
  assert.ok(description.length <= 300, String(description.length));
  assert.match(description, /nudge[\s\S]*hand/);
});

// ── 화면(ui/care.js) ──
function screen(state, { role = 'owner' } = {}) {
  const calls = [], toasts = [];
  const ctx = {
    canPost: () => ['owner', 'pickle'].includes(role),
    DEMO: false, state, names: { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록', owner: '관리자' },
    isOwner: () => role === 'owner', careShut: () => false, time: () => '14:05', h: (s) => String(s).replaceAll('<', '&lt;'),
    api: async (path, body) => { calls.push([path, JSON.parse(JSON.stringify(body))]); return { ok: true, message: '뮤즈를 다시 불렀습니다.' }; },
    load: async () => {}, toast: (s) => toasts.push(s), render() {}, document: { getElementById: () => null },
  };
  runInNewContext(readFileSync('ui/care.js', 'utf8') + '\nthis.ui={careBand,careClick,manageBand,careNudge};', ctx);
  return { ctx, calls, toasts, ...ctx.ui };
}
const line = (id, more = {}) => ({ id, title: '업무 <' + id + '>', kind: 'nudge', role: 'muse', actor: 'system', at: 1, count: 1, waiting: true, ...more });

test('챙긴 일 화면 · 최근 세 줄과 다시 부르기를 보이고, 끝난 일에는 단추가 없다', async () => {
  const s = screen({ care: [], managed: [line(41), line(40, { role: 'duet', count: 2, waiting: false }), line(39, { actor: 'owner' })] });
  const html = s.manageBand();
  assert.match(html, /이음이 챙긴 일/);
  assert.equal([...html.matchAll(/<li /g)].length, 3);
  assert.match(html, /#041<\/small> <b>업무 &lt;41><\/b>[\s\S]*뮤즈를 다시 불렀습니다 · 14:05/);
  assert.match(html, /듀엣을 2번 다시 불렀습니다/);
  assert.match(html, /내가 뮤즈를 다시 불렀습니다/);
  assert.equal([...html.matchAll(/data-care="nudge"/g)].length, 2);
  assert.doesNotMatch(html, /undefined|null/);
  assert.equal(screen({ care: [], managed: [] }).manageBand(), '');
  assert.equal(screen({ care: [] }).manageBand(), '');
  assert.equal(screen({ managed: [line(1)] }, { role: 'pickle' }).manageBand(), '');
  assert.doesNotThrow(() => screen({ managed: [line(1, { kind: 'later' })] }).manageBand());
});

test('챙긴 일 화면 · 챙기는 업무는 다시 부르기, 옛 업무와 멈춘 업무는 지금 단추 그대로', async () => {
  const care = (id, kind, more = {}) => ({ id, title: '업무', kind, roles: ['muse'], since: 1, days: 1, version: 3, asked: true, previous: 7, ...more });
  const s = screen({ care: [care(1, 'late', { managed: true }), care(2, 'waiting', { managed: true }), care(3, 'late')] });
  const html = s.careBand();
  for (const id of [1, 2]) assert.match(html, new RegExp('data-care="nudge" data-id="' + id + '"[^>]*>다시 부르기'));
  assert.match(html, /data-care="retry" data-id="3"[^>]*>다시 맡기기/);
  assert.match(screen({ care: [care(4, 'blocked', { managed: true })] }).careBand(), /data-care="retry"/);
  // 업무 자세히의 [다시 시도]도 늦은 업무에서는 [다시 부르기]로 바뀐다. 단계 번호가 올라 일하던 비서의 제출이 막히지 않게.
  assert.match(s.careNudge({ id: 1 }), /class="primary" data-care="nudge" data-id="1"[^>]*>다시 부르기/);
  assert.deepEqual([s.careNudge({ id: 3 }), s.careNudge({ id: 9 })], ['', '']);
  assert.equal(screen({ care: [care(4, 'blocked', { managed: true })] }).careNudge({ id: 4 }), '');
  assert.match(readFileSync('ui/app.js', 'utf8'), /const call = typeof careNudge === 'function' \? careNudge\(j\) : '';/);
  await s.careClick('nudge', 1);
  assert.deepEqual(s.calls, [['manage', { action: 'nudge', id: 1 }]]);
  assert.deepEqual(s.toasts, ['뮤즈를 다시 불렀습니다.']);
  await s.careClick('nudge', 41, 'duet');
  assert.deepEqual(s.calls.at(-1), ['manage', { action: 'nudge', id: 41, target: 'duet' }]);
});

test('챙긴 일 화면 · 넘긴 일은 까닭과 되돌리기를 보이고, 되돌릴 수 없으면 단추가 없다', async () => {
  const hand = (id, more) => line(id, { kind: 'hand', role: 'dots', target: 'duet', record: id + 100, why: 'late', undo: false, ...more });
  const text = (more) => /<span>([^<]*) · 14:05<\/span>/.exec(screen({ managed: [hand(1, more)] }).manageBand())[1];
  assert.equal(text(), '닷츠가 늦어 듀엣에게 넘겼습니다');
  assert.equal(text({ role: 'grok', target: 'gemini', why: 'off' }), '그록이 꺼져 있어 제미나이에게 넘겼습니다');
  assert.equal(text({ why: 'quota' }), '닷츠의 오늘 무료 사용량이 끝나 듀엣에게 넘겼습니다');
  assert.equal(text({ why: 'owner' }), '내가 닷츠의 일을 듀엣에게 넘겼습니다');
  assert.equal(text({ target: null }), '닷츠가 늦어 다음 단계로 넘겼습니다');
  assert.equal(text({ undone: true }), '듀엣에게 넘겼다가 닷츠에게 되돌렸습니다');
  assert.equal(text({ why: 'later' }), '닷츠가 늦어 듀엣에게 넘겼습니다', '모르는 까닭이 와도 깨지지 않는다');
  const s = screen({ managed: [hand(41, { undo: true }), hand(40), line(39)] }), html = s.manageBand();
  assert.deepEqual([...html.matchAll(/data-care="(undo|nudge)" data-id="(\d+)"/g)].map((m) => m.slice(1)), [['undo', '141'], ['nudge', '39']]);
  await s.careClick('undo', 141, 'dots');
  assert.deepEqual(s.calls, [['manage', { action: 'undo', id: 141 }]]);
});

test('묻는 화면 · 지금 할 일 맨 위에 [듀엣에게 넘기기] [계속 기다리기]를 놓고, 같은 업무의 늦음 줄은 접는다', async () => {
  const ask = (id, more) => line(id, { kind: 'ask', role: 'dots', target: 'duet', record: id + 100, why: 'mine', ...more });
  const care = (id, kind) => ({ id, title: '업무', kind, roles: ['dots'], since: 1, days: 0, version: 3, managed: true });
  const s = screen({ managed: [ask(7), line(6)], care: [care(7, 'late'), care(8, 'late'), care(7, 'review')] }), html = s.careBand();
  assert.deepEqual([...html.matchAll(/<li class="todo care-(\w+)"/g)].map((m) => m[1]), ['ask', 'late', 'review']);
  assert.match(html, /닷츠의 결과가 오지 않음\(내가 고른 담당\)\. 듀엣에게 넘길까요\?/);
  assert.match(html, /data-care="hand" data-id="7"[^>]*>듀엣에게 넘기기<\/button><button[^>]*data-care="wait" data-id="7"[^>]*>계속 기다리기/);
  assert.equal([...s.manageBand().matchAll(/<li /g)].length, 1, '묻는 줄은 챙긴 일에 겹쳐 나오지 않는다');
  const none = screen({ managed: [ask(7, { target: null, why: 'none' })] }).careBand();
  assert.match(none, /닷츠의 결과가 오지 않음 · 대신 맡을 비서가 없음/);
  assert.doesNotMatch(none, /data-care="hand"|undefined|null/);
  assert.match(screen({ managed: [ask(7, { why: 'twice', role: 'gemini', target: 'grok' })] }).careBand(), /제미나이의 결과가 오지 않음\(이미 두 번 넘김\)\. 그록에게 넘길까요\?/);
  await s.careClick('hand', 7);
  await s.careClick('wait', 7);
  assert.deepEqual(s.calls, [['manage', { action: 'hand', id: 7, target: 'dots', to: 'duet' }], ['manage', { action: 'wait', id: 107 }]]);
  assert.equal(screen({ managed: [ask(7)] }, { role: 'pickle' }).careBand(), '');
  // 더 많으면 세 줄만 보이고 접는다
  assert.match(screen({ managed: [1, 2, 3, 4].map((id) => ask(id)) }).careBand(), /1건 더 보기/);
});

test('나눠 맡긴 줄 · 이음이 대신 배정한 업무와, 맡길 비서가 없어 기다리는 요청을 보인다', async () => {
  const s = screen({ managed: [
    { record: 9, kind: 'ask', plan: 3, title: '강연 <안내문>', roles: ['dots'], why: 'off', actor: 'system', at: 1 },
    { record: 8, kind: 'ask', plan: 4, title: '모집 글', roles: [], why: 'none', actor: 'system', at: 1 },
    { record: 7, kind: 'assign', id: 41, title: '안내문', roles: ['duet', 'muse'], actor: 'system', at: 1 }, line(40)], care: [] });
  const top = s.careBand(), done = s.manageBand();
  assert.match(top, /강연 &lt;안내문>[\s\S]*정한 담당 닷츠가 꺼져 있거나 연결되지 않아/);
  assert.match(top, /모집 글[\s\S]*맡을 비서가 없어/);
  assert.equal([...top.matchAll(/href="#operations"/g)].length, 2);
  assert.doesNotMatch(top, /data-care="(hand|wait|open)"/);
  // 끊긴 비서는 그 비서를 다시 잇는 화면으로, 이음이 못 맡겼으면 피클을 부르는 화면으로 바로 간다. 꺼 둔 비서는 켜는 곳(비서 연결)으로 간다
  const plan = (why, roles, more = {}) => { const x = screen({ agents: [{ role: 'dots' }], managed: [{ record: 9, kind: 'ask', plan: 3, title: '강연', roles, why, actor: 'system', at: 1 }], care: [], ...more });
    x.ctx.automationCenter = { ended: (a) => a.role === 'dots' }; return /class="todo-go" href="([^"]+)"[^>]*>([^<]+)</.exec(x.careBand()).slice(1); };
  assert.deepEqual(plan('off', ['dots']), ['#connect-dots', '닷츠 다시 연결']);
  assert.deepEqual(plan('off', ['dots'], { role_off: ['dots'] }), ['#operations', '비서 연결 보기']);
  assert.deepEqual(plan('none', []), ['#operations', '비서 연결 보기']);
  assert.deepEqual(plan('stuck', []), ['#connect-pickle-wake', '피클 부르기']);
  assert.match(done, /#041<\/small> <b>안내문[\s\S]*피클이 오지 않아 듀엣·뮤즈에게 나눠 맡겼습니다/);
  assert.equal([...done.matchAll(/data-care="nudge"/g)].length, 1, '나눠 맡긴 줄에는 단추가 없다');
  assert.doesNotMatch(top + done, /undefined|null|NaN/);
  const by = (more) => /<span>([^<]*) · 14:05<\/span>/.exec(screen({ managed: [line(1, { role: 'dots', actor: 'pickle', ...more })] }).manageBand())[1];
  assert.equal(by({}), '피클이 닷츠를 다시 불렀습니다');
  assert.equal(by({ kind: 'hand', target: 'duet', why: 'pickle' }), '피클이 닷츠의 일을 듀엣에게 넘겼습니다');
});

test('피클 화면 · 맨 위에 늦은 일과 [독려] [넘기기]를 두고, 최종 보고와 같은 길로 보낸다', async () => {
  const late = (id, more = {}) => ({ id, title: '업무 <' + id + '>', role: 'muse', since: 1, minutes: 120, nudges: 0, ...more });
  const s = screen({ late: [late(41), late(40, { role: 'duet', nudges: 2 })] }, { role: 'pickle' }), html = s.careBand();
  assert.equal([...html.matchAll(/<li class="todo/g)].length, 2);
  assert.match(html, /#041<\/small> <b>업무 &lt;41>/);
  assert.match(html, /뮤즈의 결과가 늦음/);
  assert.match(html, /두 번 부름|2번 부름/);
  assert.match(html, /data-care="nudge" data-id="41" data-role="muse"[^>]*>독려</);
  assert.match(html, /data-care="hand" data-id="41" data-role="muse"[^>]*>넘기기</);
  assert.doesNotMatch(html, /undefined|null|NaN/);
  await s.careClick('nudge', 41, 'muse');
  await s.careClick('hand', 40, 'duet');
  assert.deepEqual(s.calls, [['final', { id: 41, action: 'nudge', target: 'muse' }], ['final', { id: 40, action: 'hand', target: 'duet' }]]);
  // 읽기 전용으로 승인된 옛 브라우저
  const old = screen({ late: [late(41)], legacy_browser: true }, { role: 'pickle' }).careBand();
  assert.match(old, /다시 연결하세요/);
  assert.doesNotMatch(old, /data-care="(nudge|hand)"/);
  assert.equal(screen({ late: [] }, { role: 'pickle' }).careBand(), '');
  assert.equal(screen({}, { role: 'pickle' }).careBand(), '');
  assert.equal(screen({ late: [late(41)] }, { role: 'duet' }).careBand(), '');
  // 화면이 보내는 네 가지 길과 업무함 맨 위 자리는 그대로다
  const app = readFileSync('ui/app.js', 'utf8');
  assert.match(app, /if \(path === 'final'\) return agentCall\('ieum_finalize', body\);/);
  assert.match(app, /\$\{canPost\(\) \? todoBand\(\)/);
});
