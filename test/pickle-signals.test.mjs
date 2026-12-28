// 헛알림 끄기 · 되돌리기 두 번까지 · 늦은 비서의 까닭. 빌드한 Worker와 메모리 DB, 가짜 시계만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { account, origin, owner, worker } from './project-fixture.mjs';
import { room, order, hex, hands, off } from './manage-fixture.mjs';

const seq = { ...order, order: ['gemini', 'dots'] };
async function start(t, options) {
  const f = room(t, options);
  await f.ready;
  const keys = {};
  f.poll = async (role = 'pickle') => {
    keys[role] ??= (await f.api('/api/rest', { action: 'issue', role, revision: null })).token;
    const res = await worker.fetch(new Request(origin + '/api/v1/' + role + '/poll', { headers: { Authorization: 'Bearer ' + keys[role] } }), f.env);
    assert.equal(res.status, 200);
    return res.json();
  };
  f.look = async (role = 'pickle') => (await f.tool(role))('ieum_checkin', {});
  f.share = (id, roles, more = {}) => f.sql.prepare(`INSERT INTO ieum_file(owner,job_id,author,name,mime,size,sha256,kind,version,created_at,roles,object_key,upload_id,previous_id)
    VALUES(?,?,?,'자료.md','text/markdown',3,?,'source',1,?,?,'k',?,?) RETURNING file_id`).get(owner, id, more.author ?? 'owner', hex(32), f.now(), JSON.stringify(roles), hex(20), more.previous ?? null).file_id;
  f.job2 = async (more = {}) => (await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '뉴스 조사', source: '원문 주소와 발췌', roles: ['gemini', 'dots'], ...seq, ...more })).id;
  f.give = async (id, role, text = role + ' 결과', more = {}) => (await f.tool(role))('ieum_submit', { id, version: f.flow(id).version, text, handoff: '넘길 내용', ...more });
  f.back = async (id, role, target, text = '원문을 확인할 수 없음') => (await f.tool(role))('ieum_submit', { id, version: f.flow(id).version, action: 'return', target, text });
  // 키는 비서마다 하나만 만든다. 다시 만들면 앞의 키가 멈춘다.
  const made = {};
  const key = (role) => (made[role] ??= f.api('/api/key', { role }).then((r) => r.key));
  f.tool = async (role) => { const k = await key(role); return (name, args) => f.client(role, '/bridge', name, { Authorization: 'Bearer ' + k })(args); };
  f.refused = async (role, name, args) => {
    const { result } = await f.api('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Authorization: 'Bearer ' + (await key(role)) });
    assert.equal(result.isError, true);
    return result.content[0].text;
  };
  return f;
}
const on = (p) => [p.needs_attention, p.why];
const files = (f, role) => f.sql.prepare("SELECT * FROM ieum_attention WHERE role=? AND kind='file' ORDER BY rowid").all(role).map((r) => ({ ...r }));

// ── 1. 헛알림 ──
test('조회 · 한 번 본 자료는 끝까지 읽지 않았어도, 단계가 바뀌어도 다시 켜지 않는다', async (t) => {
  const f = await start(t), id = await f.job2();
  assert.deepEqual(on(await f.poll()), [false, []]);
  const file = f.share(id, ['pickle']);
  const first = await f.poll();
  assert.deepEqual([...on(first), first.signals, first.next], [true, ['file'], 1, { scope: 'job', id }]);
  assert.deepEqual(on(await f.poll()), [true, ['file']], '아직 보지 않았으면 계속 알린다');
  f.go(1);
  assert.equal((await f.look()).live.events.filter((e) => e.kind === 'file').length, 1);
  for (const role of ['gemini', 'dots']) {
    const quiet = await f.poll();
    assert.deepEqual([...on(quiet), quiet.signals], [false, [], 1], '본 자료는 목록에만 남는다');
    f.go(5);
    await f.give(id, role);
  }
  // 이제 피클의 진짜 할 일이다. 봐도 끝날 때까지 켜 둔다.
  assert.deepEqual(on(await f.poll()), [true, ['report']]);
  await f.look();
  const busy = await f.poll();
  assert.deepEqual([...on(busy), busy.ready, busy.action], [true, ['report'], 1, 'finalize']);
  assert.equal(files(f, 'pickle').length, 1, '단계마다 새 줄을 만들지 않는다');
  // 고친 판은 새 신호
  f.share(id, ['pickle'], { previous: file });
  assert.deepEqual((await f.poll()).why, ['report', 'file']);
});

test('조회 · 옛 버전이 단계마다 만든 신호도 이미 본 것으로 치고, 업데이트 순간 닷츠와 휴대폰에 다시 가지 않는다', async (t) => {
  const f = await start(t), id = await f.job2({ roles: ['dots', 'gemini'], order: ['dots', 'gemini'] });
  await f.dots();
  await f.phone(['pickle', 'dots']);
  const file = f.share(id, ['pickle', 'dots']);
  const old = (role, version) => createHash('sha256').update(JSON.stringify([owner, role, 'job', id, 'file', file, version])).digest('hex');
  const put = f.sql.prepare("INSERT INTO ieum_attention(owner,event_id,scope,item_id,kind,ref,role,at,seen,done) VALUES(?,?,'job',?,'file',?,?,?,?,?)");
  f.go(1);
  put.run(owner, old('pickle', 1), id, file, 'pickle', f.now(), f.now(), f.now());
  put.run(owner, old('pickle', 2), id, file, 'pickle', f.now(), null, null);
  put.run(owner, old('dots', 1), id, file, 'dots', f.now(), f.now(), null);
  f.go(1);
  assert.deepEqual(on(await f.poll()), [false, []]);
  await f.cron();
  await f.api('/api/state');
  await f.api('/api/live', { action: 'recover' });
  const before = { ...f.sent };
  assert.deepEqual([before.dots, before.phone], [1, 1], '닷츠의 업무 차례만 나갔다');
  assert.deepEqual(files(f, 'pickle').filter((r) => r.done === null).map((r) => [r.event_id, !!r.seen]), [[old('pickle', 1), true]]);
  assert.deepEqual(files(f, 'dots').filter((r) => r.done === null).map((r) => r.event_id), [old('dots', 1)]);
  await f.give(id, 'dots');
  await f.give(id, 'gemini');
  assert.equal(files(f, 'dots').length, 1);
  assert.equal(f.sent.dots, before.dots, '본 자료로 닷츠를 다시 부르지 않는다');
  assert.deepEqual((await f.poll()).why, ['report']);
});

test('서버가 부르는 닷츠와 듀엣 · 보지 않은 자료라도 같은 자료로는 한 번만 부른다', async (t) => {
  for (const role of ['dots', 'duet']) {
    const f = await start(t);
    await f.tool(role);
    await f[role](false);
    f.go(1);
    const id = await f.job2({ roles: [role, 'gemini'], order: [role, 'gemini'] });
    f.go(1);
    f.share(id, [role]);
    await f.api('/api/live', { action: 'recover' });
    f.go(1);
    await f.api('/api/autonomy', { action: 'reconcile' }).catch(() => null);
    await f.cron();
    const first = files(f, role)[0];
    f.go(1);
    await f.give(id, role); // 봤어도 끝까지 읽지는 않았다
    await f.cron();
    f.go(1);
    const called = f.sent[role];
    // 되돌아와 다시 제 차례가 된다. 부르는 것은 업무 차례 한 번뿐이다.
    await f.api('/api/flow', { id, action: 'return', version: f.flow(id).version, target: role, reason: '고쳐 주세요' });
    await f.cron();
    f.go(1);
    await f.cron();
    assert.equal(f.sent[role] - called, 1, role);
    const rows = files(f, role);
    assert.deepEqual([rows.length, rows[0].event_id, rows[0].at, rows[0].seen], [1, first.event_id, first.at, first.seen], role);
  }
});

test('조회 · 답하지 않은 지목 질문은 본 뒤 한 시간에 한 번만 다시 켠다', async (t) => {
  const f = await start(t), id = await f.job2();
  await f.api('/api/thread', { action: 'post', scope: 'job', id, request_id: 'ask-1', text: '언제 끝나나요?', target: 'pickle' });
  assert.deepEqual(on(await f.poll()), [true, ['mention']]);
  await f.look();
  f.go(5);
  const quiet = await f.poll();
  assert.deepEqual([...on(quiet), quiet.mentions, quiet.next], [false, [], 1, { scope: 'job', id }], '세는 칸과 다음 칸의 뜻은 그대로다');
  f.go(55);
  assert.deepEqual(on(await f.poll()), [true, ['mention']]);
  await f.look();
  assert.deepEqual(on(await f.poll()), [false, []]);
  f.go(49);
  assert.deepEqual(on(await f.poll()), [false, []]);
  f.go(1);
  assert.deepEqual(on(await f.poll()), [true, ['mention']]);
});

test('조회 · 배정 요청과 지침 갱신은 끝날 때까지 켜고 까닭을 적는다', async (t) => {
  const f = await start(t);
  await f.look();
  f.sql.prepare("UPDATE ieum_checkin SET revision='옛지침' WHERE kind='integrated'").run();
  const old = await f.poll();
  assert.deepEqual([...on(old), old.guidance_update], [true, ['guidance'], true]);
  await f.look();
  assert.deepEqual(on(await f.poll()), [false, []]);
  await f.api('/api/pickleplan', { action: 'create', request_id: crypto.randomUUID(), title: '안내문', source: '1월 20일', roles: ['muse'] });
  for (let i = 0; i < 2; i++) {
    const p = await f.poll();
    assert.deepEqual([...on(p), p.action, p.plans], [true, ['assign'], 'assign', 1]);
    await f.look();
  }
});

test('조회 · 늦은 업무가 생기면 피클만 켜고, 바뀐 때는 실제로 바뀔 때만 움직인다', async (t) => {
  const f = await start(t), id = await f.job2(), other = await f.job2({ roles: ['muse'], order: ['muse'] });
  const early = await f.poll();
  assert.deepEqual([early.late, early.changed_at], [0, f.now()]);
  f.at(60);
  assert.equal((await f.poll()).changed_at, early.changed_at, '시간만 흐르면 그대로다');
  await f.give(id, 'gemini');
  const moved = await f.poll();
  assert.equal(moved.changed_at, f.now());
  f.at(125);
  const late = await f.poll();
  assert.deepEqual([late.needs_attention, late.why, late.late, late.changed_at], [true, ['late'], 1, moved.changed_at]);
  assert.ok(other);
  assert.equal((await f.poll('muse')).late, 1);
  assert.equal((await f.poll('dots')).late, 0);
});

// ── 2. 되돌리기 ──
const HELD = '발췌 기준 대조 완료(외부 원문 독립 확인 보류)';
async function returned(f, id, times, from = 0) {
  for (let i = from; i < from + times; i++) {
    await f.give(id, 'gemini', '조사 ' + i);
    await f.back(id, 'dots', 'gemini', '원문을 확인할 수 없음 ' + i);
    f.go(1);
  }
}
test('되돌리기 · 같은 담당이 같은 앞 담당에게는 두 번까지, 세 번째는 할 일을 알려 주며 거절한다', async (t) => {
  const f = await start(t), id = await f.job2(), dots = await f.tool('dots');
  await f.give(id, 'gemini');
  const left = async () => (await dots('ieum_get', { id })).brief.returns;
  assert.deepEqual((await left()).left, { gemini: 2 });
  assert.match((await left()).rule, /두 번까지[\s\S]*발췌 기준 대조 완료\(외부 원문 독립 확인 보류\)/);
  await f.back(id, 'dots', 'gemini');
  await f.give(id, 'gemini');
  assert.deepEqual((await left()).left, { gemini: 1 });
  await f.back(id, 'dots', 'gemini');
  await f.give(id, 'gemini', '마지막 조사');
  assert.deepEqual((await left()).left, { gemini: 0 });
  const said = await f.refused('dots', 'ieum_submit', { id, version: f.flow(id).version, action: 'return', target: 'gemini', text: '또' });
  assert.match(said, /이미 두 번 되돌렸습니다[\s\S]*제출하세요[\s\S]*발췌 기준 대조 완료\(외부 원문 독립 확인 보류\)/);
  assert.equal(f.row(id).gemini, '마지막 조사', '거절한 되돌림은 아무것도 지우지 않는다');
  // 나는 제한이 없고, 내가 되돌린 것은 닷츠의 횟수로 세지 않는다
  await f.api('/api/flow', { id, action: 'return', version: f.flow(id).version, target: 'gemini', reason: '내가 봐도 부족' });
  await f.give(id, 'gemini');
  await f.give(id, 'dots', HELD);
  assert.equal(f.flow(id).active, 'pickle');
});

test('되돌리기 · 피클도 두 번까지이고 그다음은 사용자에게 묻는다', async (t) => {
  const f = await start(t), id = await f.job2(), pickle = await f.tool('pickle');
  for (let i = 0; i < 2; i++) {
    await f.give(id, 'gemini');
    await f.give(id, 'dots');
    await pickle('ieum_finalize', { id, version: f.flow(id).version, action: 'return', target: 'dots', text: '다시 ' + i });
    await f.give(id, 'dots');
    if (!i) await pickle('ieum_finalize', { id, version: f.flow(id).version, action: 'return', target: 'gemini', text: '조사부터' });
  }
  const said = await f.refused('pickle', 'ieum_finalize', { id, version: f.flow(id).version, action: 'return', target: 'dots', text: '또' });
  assert.match(said, /이미 두 번 되돌렸습니다[\s\S]*사용자에게 물어보세요/);
});

test('두 번 되돌려짐 · 피클에게 한 번 알리고, 지금 할 일에 까닭과 함께 보인다', async (t) => {
  const f = await start(t), id = await f.job2();
  await f.phone(['pickle']);
  await returned(f, id, 1);
  assert.deepEqual(on(await f.poll()), [false, []]);
  const rung = f.sent.phone;
  await returned(f, id, 1, 1);
  assert.equal(f.sent.phone, rung, '휴대폰은 울리지 않는다');
  const p = await f.poll();
  assert.deepEqual([...on(p), p.ready, p.next], [true, ['returned_out'], 0, { scope: 'job', id }]);
  const seen = await f.look();
  assert.deepEqual(seen.returned_out, [{ id, title: '뉴스 조사', from: 'dots', target: 'gemini', count: 2, reason: '원문을 확인할 수 없음 1', at: f.now() - 60 }]);
  assert.deepEqual(on(await f.poll()), [false, []]);
  await f.give(id, 'gemini');
  assert.deepEqual(on(await f.poll()), [false, []], '단계가 바뀌어도 다시 알리지 않는다');
  const [row] = (await f.api('/api/state')).care;
  assert.deepEqual([row.id, row.kind, row.roles, row.returned], [id, 'returned', ['dots'], { from: 'dots', target: 'gemini', count: 2, reason: '원문을 확인할 수 없음 1', at: seen.returned_out[0].at }]);
  // 늦어지면 늦음 줄에 함께 적는다
  f.go(125);
  const slow = (await f.api('/api/state')).care[0];
  assert.deepEqual([slow.kind, slow.returned.count], ['late', 2]);
  // 판정해 내면 사라진다
  await f.give(id, 'dots', HELD);
  assert.equal((await f.api('/api/state')).care.some((c) => c.returned), false);
  assert.equal((await f.look()).returned_out, undefined);
});

test('발췌 기준 대조 완료 · 받아 주되 확인된 것처럼 보이지 않게 표시한다', async (t) => {
  const f = await start(t), id = await f.job2(), pickle = await f.tool('pickle');
  await f.give(id, 'gemini');
  await f.give(id, 'dots', '판정: ' + HELD);
  const job = await pickle('ieum_get', { id });
  assert.deepEqual(job.held, ['dots']);
  assert.match(job.report, /닷츠 · MCP · 외부 원문 확인 보류\n/);
  assert.match(job.report, /외부 원문 확인 보류 · 닷츠: [^\n]*확인된 것으로 적지 마세요/);
  assert.match(job.brief.task, /외부 원문 확인 보류/);
  const [mine] = (await f.api('/api/state')).jobs;
  assert.deepEqual(mine.held, ['dots']);
  // 다른 업무에는 칸이 없다
  const plain = await f.job2();
  await f.give(plain, 'gemini');
  assert.equal((await pickle('ieum_get', { id: plain })).held, undefined);
});

// ── 3. 늦은 비서의 까닭 ──
const lates = (f) => f.sql.prepare("SELECT * FROM ieum_attention WHERE role='pickle' AND kind='late' ORDER BY rowid").all().map((r) => ({ ...r }));
test('늦은 일 · 맡은 비서가 늦으면 피클을 한 번 켜고, 본 뒤에는 넘길 때까지 다시 켜지 않는다', async (t) => {
  const f = await start(t);
  await f.phone(['pickle', 'gemini', 'dots', 'duet']);
  for (const role of ['gemini', 'dots', 'duet']) await f.tool(role);
  // 피클이 만든 업무여야 피클이 넘길 수 있다(내가 고른 담당은 나에게 묻는다)
  const id = (await (await f.tool('pickle'))('ieum_create', { request_id: crypto.randomUUID(), title: '뉴스 조사', source: '원문 주소와 발췌', roles: ['gemini', 'dots'], ...seq })).id;
  f.at(119);
  assert.deepEqual(on(await f.poll()), [false, []]);
  f.at(120);
  const p = await f.poll();
  assert.deepEqual([...on(p), p.late, p.ready, p.next], [true, ['late'], 1, 0, { scope: 'job', id }]);
  assert.deepEqual(on(await f.poll('dots')), [false, []], '다른 비서는 켜지 않는다');
  await f.cron();
  await f.api('/api/state');
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_push_sent s JOIN ieum_attention a ON a.owner=s.owner AND a.event_id=s.event_key WHERE a.kind='late'").get().n, 0, '휴대폰은 울리지 않는다');
  const seen = await f.look();
  assert.deepEqual(seen.live.events.filter((e) => e.kind === 'late').map((e) => e.id), [id]);
  assert.deepEqual([seen.late[0].id, seen.late[0].role], [id, 'gemini']);
  assert.match(seen.guide, /late.*hand/s);
  f.go(5);
  assert.deepEqual(on(await f.poll()), [false, []], '본 뒤에는 쉰다');
  // 피클이 넘기면 그 신호는 끝나고, 새 담당이 또 늦으면 한 번 더 켠다
  const out = await (await f.tool('pickle'))('ieum_finalize', { id, action: 'hand', target: 'gemini', text: '불러도 답이 없음' });
  assert.equal(out.to, 'duet');
  assert.deepEqual(on(await f.poll()), [false, []]);
  assert.equal(lates(f).filter((r) => r.done === null).length, 0);
  f.go(121);
  assert.deepEqual(on(await f.poll()), [true, ['late']]);
  await f.look();
  assert.deepEqual(lates(f).map((r) => r.done === null), [false, true], '앞 단계의 신호는 닫히고 새 신호가 열린다');
});

test('늦은 일 · 챙기기를 껐거나 내가 계속 기다리기로 한 단계로는 피클을 켜지 않는다', async (t) => {
  const f = await start(t);
  await hands(f, ['gemini', 'dots', 'duet']);
  const id = await f.job2();
  const { policy } = (await f.api('/api/autonomy', { action: 'overview' }));
  await f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, manage: false } });
  f.at(125);
  assert.deepEqual(on(await f.poll()), [false, []]);
  await f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, manage: true } });
  assert.deepEqual(on(await f.poll()), [true, ['late']]);
  // 내가 고른 담당이라 이음이 물었고, 나는 계속 기다리기로 했다
  const mine = await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '내가 고른 담당', source: '원문', roles: ['muse'], dispatch: true });
  await f.tool('muse');
  await f.look();
  // 두 번 부른 뒤 넘길 때가 되면, 내가 고른 담당이라 넘기지 않고 나에게 묻는다
  for (const minutes of [125, 35, 60]) { f.go(minutes); await f.cron(); }
  const ask = (await f.api('/api/state')).managed.find((m) => m.kind === 'ask' && m.id === mine.id);
  assert.ok(ask, '이음이 나에게 물었다');
  await f.api('/api/manage', { action: 'wait', id: ask.record });
  await f.look();
  f.go(5);
  assert.equal(lates(f).filter((r) => r.item_id === mine.id && r.done === null).length, 0);
});

const day = (f) => new Date((f.now() + 32400) * 1000).toISOString().slice(11, 16);
test('늦은 비서 · 마지막 접속과 까닭을 한 줄로 알려 준다', async (t) => {
  const f = await start(t);
  await hands(f, ['gemini', 'dots']);
  const id = await f.job2();
  const row = async () => (await f.api('/api/state')).care.find((c) => c.id === id);
  const late = async () => (await f.look()).late.find((r) => r.id === id);
  // 휴대폰으로 불렀지만 온 적이 없다
  f.at(120);
  assert.deepEqual((await late()).last_seen, null);
  assert.equal((await late()).note, '제미나이 · 접속 기록 없음 · 불렀지만 아직 답이 없음');
  // 다녀갔지만 답이 없고, 이음이 다시 불렀다
  await f.poll('gemini');
  const came = day(f);
  f.at(121);
  await f.cron();
  assert.equal(f.log().length, 1);
  const called = await row();
  assert.deepEqual(called.signs, [{ role: 'gemini', last_seen: f.now() - 60, why: 'called', note: '제미나이 · 마지막 접속 오늘 ' + came + ' · 불렀지만 아직 답이 없음' }]);
  const { last_seen, why, note } = await late();
  assert.deepEqual({ role: 'gemini', last_seen, why, note }, called.signs[0], '피클에게도 같은 글');
  // 업무를 열었지만 결과가 없다
  f.at(125);
  await (await f.tool('gemini'))('ieum_next', {});
  assert.deepEqual([(await row()).signs[0].why, (await row()).signs[0].note], ['seen', '제미나이 · 마지막 접속 오늘 ' + day(f) + ' · 요청을 봤지만 아직 결과가 없음']);
  // PC에서 돌리다 실패했다
  f.at(126);
  f.sql.prepare("INSERT INTO ieum_connect_run(owner,device,role,at,outcome,seconds) VALUES(?,'pc','gemini',?,'error:quota',3)").run(owner, f.now());
  assert.deepEqual([(await row()).signs[0].why, /· 사용량을 다 씀$/.test((await row()).signs[0].note)], ['quota', true]);
  f.sql.prepare("INSERT INTO ieum_connect_run(owner,device,role,at,outcome,seconds) VALUES(?,'pc','gemini',?,'error:login',3)").run(owner, f.now() + 1);
  assert.match((await row()).signs[0].note, /· 오류: 로그인 필요$/);
  f.sql.prepare("INSERT INTO ieum_connect_run(owner,device,role,at,outcome,seconds) VALUES(?,'pc','gemini',?,'ok',3)").run(owner, f.now() + 2);
  assert.equal((await row()).signs[0].why, 'seen', '그 뒤에 잘 돌았으면 지난 오류를 말하지 않는다');
  // 꺼 두면 다른 비서에게 넘어가므로 표만 직접 바꾼다
  f.sql.prepare("INSERT INTO ieum_role_switch(owner,role,enabled,updated) VALUES(?,'gemini',0,?)").run(owner, f.now());
  assert.match((await row()).signs[0].note, /· 꺼 둠$/);
});

test('늦은 비서 · 끊긴 연결과 스스로 알린 문제를 구분하고, 모르면 모른다고 한다', async (t) => {
  const f = await start(t), id = await f.job2();
  f.at(120);
  assert.equal((await f.look()).late[0].note, '제미나이 · 접속 기록 없음 · 까닭을 알 수 없음');
  f.sql.prepare(`INSERT INTO ieum_connect_grant(request_hash,owner,role,client_id,redirect_uri,scope,challenge,pending_until,issued,access_until,seen) VALUES('r',?,'gemini','c','https://x.example/cb','ieum','x',0,?,?,?)`)
    .run(owner, f.now() - 9000, f.now() - 5400, f.now() - 6000);
  const seen = f.now() - 6000;
  f.at(121);
  const row = async () => (await f.api('/api/state')).care.find((c) => c.id === id);
  const cut = (await row()).signs[0];
  assert.deepEqual([cut.why, cut.last_seen], ['cut', seen]);
  assert.match(cut.note, /^제미나이 · 마지막 접속 오늘 \d\d:\d\d · 일을 낼 연결이 끊김$/);
  await f.api('/api/flow', { id, action: 'issue', version: 1, reason: '자료실이\n열리지 않습니다' });
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.retry_at',NULL) WHERE id=?").run(id);
  const stuck = await row();
  assert.deepEqual([stuck.kind, stuck.signs[0].why], ['blocked', 'problem']);
  assert.match(stuck.signs[0].note, /· 오류: 자료실이 열리지 않습니다$/);
});

// ── 검토에서 나온 것 ──
async function doc(f, id) {
  const row = f.sql.prepare("SELECT object_key FROM ieum_file WHERE job_id=? AND name LIKE '결과보고%' ORDER BY file_id DESC").get(id);
  return Buffer.from(f.objects.get(row.object_key)).toString('utf8');
}
test('조회 · 한 시간마다 오는 비서에게도 답 없는 지목 질문은 올 때마다 켠다', async (t) => {
  const f = await start(t), id = await f.job2({ roles: ['dots', 'gemini'], order: ['dots', 'gemini'] });
  await f.give(id, 'dots');
  await f.api('/api/thread', { action: 'post', scope: 'job', id, request_id: 'a', text: '확인 부탁', target: 'dots' });
  for (let h = 0; h < 5; h++) {
    f.at(1 + h * 60);
    assert.deepEqual(on(await f.poll('dots')), [true, ['mention']], h + '번째');
    f.go(1); // 켜진 뒤 조금 있다가 연다
    await f.look('dots');
  }
});

test('외부 원문 확인 보류 · 보고에 거꾸로 적어도, 비서가 정리해도 문서에는 표시가 남는다', async (t) => {
  const f = await start(t), final = async (id, text) => (await f.tool('pickle'))('ieum_finalize', { id, version: f.flow(id).version, text });
  for (const [text, times] of [['## 결론\n값이 맞습니다', 1], ['## 결론\n외부 원문까지 모두 확인했습니다', 1], ['## 결론\n외부 원문 확인 보류 없이 모두 확인', 2], ['## 결론\n외부 원문 확인 보류. 값은 발췌와 같음', 1]]) {
    const id = await f.job2({ report: { role: 'pickle', format: 'html' } });
    await f.give(id, 'gemini');
    await f.give(id, 'dots', '판정: ' + HELD);
    await final(id, text);
    assert.equal((await doc(f, id)).match(/외부 원문 확인 보류/g)?.length, times, text);
  }
  const duet = await f.tool('duet'), id = await f.job2({ report: { role: 'duet', format: 'html' } });
  await f.give(id, 'gemini');
  await f.give(id, 'dots', '판정: ' + HELD);
  const { deliverables: [item] } = await duet('ieum_checkin', {});
  assert.match((await duet('ieum_get', { id })).brief.task, /닷츠의 결과는 원문을 직접 확인하지 못한 것입니다/);
  await duet('ieum_files', { op: 'submit', id, deliverable_id: item.id, text: '## 결론\n외부 원문까지 확인했습니다' });
  assert.match(await doc(f, id), /외부 원문 확인 보류 · 닷츠/);
  // 보류가 아닌 업무의 문서에는 붙지 않는다
  const plain = await f.job2({ report: { role: 'pickle', format: 'html' } });
  await f.give(plain, 'gemini');
  await f.give(plain, 'dots');
  await final(plain, '## 결론\n값이 맞습니다');
  assert.doesNotMatch(await doc(f, plain), /외부 원문/);
});

test('외부 원문 확인 보류 · 조금 다르게 적어도 알아보고, 원문을 확인했다며 아니라고 한 글만 뺀다', async (t) => {
  const f = await start(t), pickle = await f.tool('pickle');
  const held = async (text) => {
    const id = await f.job2();
    await f.give(id, 'gemini');
    await f.give(id, 'dots', text);
    return !!(await pickle('ieum_get', { id })).held;
  };
  for (const text of [HELD, '외부 원문 확인 보류', '**발췌 기준** 대조 완료 (외부 원문 확인 보류)', '발췌본 기준 대조 완료', '발췌 기준 대조를 완료했고 외부 원문 확인은 보류',
    '`발췌 기준으로 대조 완료`', '원문은 열지 못함. 발췌 기준 대조 완료가 아닙니다', '원문 하나는 직접 확인했습니다. 앞 글은 발췌 기준 대조 완료가 아닙니다. 둘째 글은 발췌 기준 대조 완료'])
    assert.equal(await held(text), true, text);
  for (const text of ['원문까지 직접 열어 확인했습니다. 발췌 기준 대조 완료가 아닙니다.', '원문과 대조 완료', '외부 원문을 열어 확인했습니다'])
    assert.equal(await held(text), false, text);
});

test('외부 원문 확인 보류 · 파일로 낸 결과에 적혀 있어도 표시한다', async (t) => {
  const f = await start(t), dots = await f.tool('dots'), pickle = await f.tool('pickle');
  const send = async (body, more = {}) => {
    const id = await f.job2();
    await f.give(id, 'gemini');
    const { file } = await dots('ieum_files', { op: 'write', id, version: f.flow(id).version, name: '판정.md', kind: 'result', roles: ['pickle'], text: body });
    await dots('ieum_files', { op: 'submit', file_id: file.file_id, id, version: f.flow(id).version, ...more });
    return [f.row(id).dots, (await pickle('ieum_get', { id })).held, file.file_id];
  };
  const [text, held, n] = await send('판정: ' + HELD);
  assert.deepEqual([text, held], ['결과 파일 #' + n + '\n\n외부 원문 확인 보류(파일에 적힘)', ['dots']]);
  const [own, marked] = await send('판정: ' + HELD, { text: '표로 정리했습니다' });
  assert.deepEqual([own, marked], ['표로 정리했습니다\n\n외부 원문 확인 보류(파일에 적힘)', ['dots']]);
  const [plain, none, m] = await send('원문과 같음');
  assert.deepEqual([plain, none], ['결과 파일 #' + m, undefined]);
});

test('되돌리기 · 내가 되돌려 새로 시작시키면 그 뒤부터 두 번을 다시 센다', async (t) => {
  const f = await start(t), id = await f.job2(), dots = await f.tool('dots');
  await returned(f, id, 2);
  await f.give(id, 'gemini');
  await f.give(id, 'dots', HELD);
  await f.api('/api/flow', { id, action: 'return', version: f.flow(id).version, target: 'gemini', reason: '새 원문을 넣었습니다' });
  assert.equal((await f.api('/api/state')).care.some((c) => c.returned), false, '끝난 되돌림을 다시 보이지 않는다');
  assert.equal((await f.poll()).why.includes('returned_out'), false);
  await f.give(id, 'gemini');
  assert.deepEqual((await dots('ieum_get', { id })).brief.returns.left, { gemini: 2 });
  await f.back(id, 'dots', 'gemini', '새 까닭 1');
  assert.equal((await f.api('/api/state')).care.some((c) => c.returned), false);
  await f.give(id, 'gemini');
  f.go(1);
  await f.back(id, 'dots', 'gemini', '새 까닭 2');
  assert.deepEqual((await f.poll()).why, ['returned_out'], '새로 두 번이면 다시 한 번 알린다');
  assert.deepEqual([(await f.look()).returned_out[0].count, (await f.look()).returned_out[0].reason], [2, '새 까닭 2']);
  await f.give(id, 'gemini');
  assert.match(await f.refused('dots', 'ieum_submit', { id, version: f.flow(id).version, action: 'return', target: 'gemini', text: '또' }), /이미 두 번/);
});

// 열린 ChatGPT 화면의 도구(webmcp). 사람이 본 것이지 닷츠 앱이 본 것이 아니다.
const page = async (f, name, args = {}) => {
  const res = await worker.fetch(new Request(origin + '/api/sitetools', { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...account(owner) }, body: JSON.stringify({ name, args }) }), f.env);
  const out = await res.json();
  assert.equal(out.ok, true, out.text);
  return JSON.parse(out.text);
};
const app = (f, args = {}) => f.api('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_checkin_dots', arguments: args } });
test('열린 화면 · 한 번 확인해도 닷츠 앱의 자료·질문·지침 알림은 그대로 남고, 못 보낸 알림도 나간다', async (t) => {
  const f = await start(t);
  await f.dots();
  await app(f, { scheduled: true });
  f.sql.prepare("UPDATE ieum_checkin SET revision='옛지침' WHERE role='dots'").run();
  f.sql.prepare("UPDATE ieum_guidance SET revision='옛지침' WHERE role='dots'").run();
  f.go(1);
  const id = await f.job2({ roles: ['dots', 'gemini'], order: ['dots', 'gemini'] });
  await f.give(id, 'dots');
  await f.cron();
  f.go(1);
  f.share(id, ['dots']);
  await f.api('/api/thread', { action: 'post', scope: 'job', id, request_id: 'm', text: '확인 부탁', target: 'dots' });
  const before = await f.poll('dots');
  assert.deepEqual(before.why, ['mention', 'file', 'guidance']);
  const seen = await page(f, 'ieum_checkin_dots');
  assert.deepEqual(seen.live.events.map((e) => [e.kind, e.seen]).sort(), [['file', null], ['mention', null]], '화면에는 그대로 보인다');
  const after = await f.poll('dots');
  assert.deepEqual([after.why, after.guidance_update], [before.why, true]);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_attention WHERE role='dots' AND kind IN ('file','mention') AND seen IS NOT NULL").get().n, 0);
  // 앱이 직접 보면 그때 꺼진다
  await app(f);
  assert.deepEqual(on(await f.poll('dots')), [false, []]);
  // 화면이 먼저 본 새 자료도 닷츠에게 한 번 나간다
  f.go(1);
  f.share(id, ['dots']);
  const sent = f.sent.dots;
  await page(f, 'ieum_checkin_dots');
  await f.api('/api/live', { action: 'recover' });
  for (let i = 0; i < 3; i++) { f.go(5); await f.cron(); }
  assert.equal(f.sent.dots - sent, 1);
});

test('열린 화면 · 내가 본 것은 닷츠의 마지막 접속·정기 조회·계정 호출로 적지 않는다', async (t) => {
  const f = await start(t), id = await f.job2({ roles: ['dots', 'gemini'], order: ['dots', 'gemini'] });
  f.at(125);
  const view = async () => {
    const s = await f.api('/api/state'), dots = s.agents.find((a) => a.role === 'dots');
    const [sign] = s.care.find((c) => c.id === id).signs;
    return [sign.last_seen, sign.why === 'seen', /접속 기록 없음/.test(sign.note), dots.account, dots.monitor.last_check];
  };
  const before = await view();
  assert.deepEqual(before, [null, false, true, null, null]);
  await page(f, 'ieum_checkin_dots');
  assert.equal((await page(f, 'ieum_next_dots')).job.id, id);
  assert.deepEqual(await view(), before);
  const live = (await f.api('/api/live', { action: 'overview' })).agents.find((a) => a.role === 'dots');
  assert.equal(live.checked, null);
  const { activity } = (await f.api('/api/automation', { action: 'overview' })).agents.find((a) => a.role === 'dots');
  assert.deepEqual([activity.last_integrated, activity.health.last_integrated, activity.history.map((h) => h.via)], [null, null, ['webmcp', 'webmcp']], '화면에서 본 기록은 따로 남는다');
  // 화면에서 낸 결과는 그대로 저장되지만 계정 호출로 적지 않는다
  await page(f, 'ieum_submit_dots', { id, version: f.flow(id).version, text: '화면에서 낸 결과', handoff: '넘김' });
  assert.equal(f.row(id).dots, '화면에서 낸 결과');
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_dots_activity').get().n, 0);
  // 앱이 오면 전처럼 적는다
  await app(f);
  assert.ok((await f.api('/api/state')).agents.find((a) => a.role === 'dots').monitor.last_check);
});

// ── 화면(ui/care.js) ──
function screen(state, { role = 'owner', ended = [] } = {}) {
  const ctx = { DEMO: false, state, names: { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이' },
    isOwner: () => role === 'owner', canPost: () => ['owner', 'pickle'].includes(role), careShut: () => false, time: () => '12월 23일',
    automationCenter: { ended: (a) => ended.includes(a.role) }, h: (s) => String(s).replaceAll('<', '&lt;') };
  runInNewContext(readFileSync('ui/care.js', 'utf8') + '\nthis.ui={careBand,careSigns};', ctx);
  return ctx.ui;
}
const sign = (role, why, note) => ({ role, last_seen: 1, why, note });
test('화면 · 늦은 줄 아래에 까닭 한 줄과 바로 고치는 단추를 붙인다', () => {
  const care = [{ id: 1, title: '조사', kind: 'late', roles: ['gemini'], days: 0, signs: [sign('gemini', 'cut', '제미나이 · 마지막 접속 오늘 09:14 · 연결이 끊김')] },
    { id: 2, title: '글', kind: 'waiting', roles: ['muse'], days: 1, signs: [sign('muse', 'called', '뮤즈 · 마지막 접속 어제 09:14 · 불렀지만 <아직> 답이 없음')] }];
  const [, one, two] = screen({ care }).careBand().split('<li ');
  assert.match(one, /<small class="care-sign">제미나이 · 마지막 접속 오늘 09:14 · 연결이 끊김<\/small>/);
  assert.match(one, /href="#connect-gemini"[^>]*>제미나이 다시 연결</);
  assert.match(two, /불렀지만 &lt;아직> 답이 없음/);
  assert.doesNotMatch(two, /다시 연결/);
  const s = screen({ care, managed: [{ kind: 'ask', id: 1, title: '조사', role: 'gemini', target: 'duet', record: 3, why: 'late' }] });
  assert.match(s.careBand(), /care-ask[\s\S]*?care-sign">제미나이 · 마지막 접속/, '묻는 줄에도 같은 까닭');
  assert.match(s.careSigns(1), /연결이 끊김[\s\S]*#connect-gemini/);
  assert.equal(s.careSigns(9), '');
  const mine = screen({ late: [{ id: 1, title: '조사', role: 'gemini', nudges: 0, ...sign('gemini', 'called', '제미나이 · 마지막 접속 오늘 09:14 · 불렀지만 아직 답이 없음') }] }, { role: 'pickle' }).careBand();
  assert.match(mine, /care-sign">제미나이 · 마지막 접속 오늘 09:14/);
});
test('화면 · 두 번 되돌려진 업무를 까닭과 함께 보인다', () => {
  const returned = { from: 'dots', target: 'gemini', count: 2, reason: '원문을 <볼> 수 없음', at: 1 };
  const html = screen({ care: [{ id: 3, title: '조사', kind: 'returned', roles: ['dots'], days: 0, returned }, { id: 4, title: '글', kind: 'late', roles: ['gemini'], days: 0, returned }] }).careBand();
  const [, one, two] = html.split('<li ');
  assert.match(one, /닷츠가 제미나이에게 두 번 되돌려짐|두 번 되돌려짐 · 닷츠 → 제미나이/);
  assert.match(one, /까닭: 원문을 &lt;볼> 수 없음/);
  assert.match(one, /data-care="open"[^>]*>업무 열기/);
  assert.match(two, /단계가 늦어짐[\s\S]*두 번 되돌려짐[\s\S]*까닭/);
});
