// 챙길 업무: 결과가 오지 않는 업무와 확인만 남은 업무를 소유자에게 모아 보여 주고, 다시 맡기거나 닫는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker } from './project-fixture.mjs';

const day = 86400;
const now = () => Math.floor(Date.now() / 1000);
const job = (changes = {}) => ({ request_id: crypto.randomUUID(), title: '안내문', source: '12월 20일 14시', roles: ['duet'], ...changes });
const care = async (f) => (await f.api('/api/state')).care;
// 등록·요청한 때를 며칠 앞으로 옮긴다.
const age = (f, id, days) =>
  f.sql.prepare('UPDATE ieum_job SET created_at=created_at-?,auto_started=auto_started-? WHERE id=?').run(days * day, days * day, id);
const pending = (f, id) =>
  f.sql.prepare("SELECT role FROM ieum_attention WHERE item_id=? AND scope='job' AND done IS NULL ORDER BY role").all(id).map((r) => r.role);
const row = (f, id) => ({ ...f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id) });

test('챙길 업무 · 하루 넘게 결과가 없는 업무를 며칠째인지와 함께 알려 준다', async (t) => {
  const f = fixture(t);
  const manual = await f.api('/api/jobs', job({ title: '직접 요청' }));
  const auto = await f.api('/api/jobs', job({ title: '자동 요청', roles: ['duet', 'muse'], dispatch: true }));
  assert.deepEqual(await care(f), [], '갓 맡긴 업무는 알리지 않는다');
  age(f, manual.id, 5);
  age(f, auto.id, 2);
  await f.api('/api/result', { id: auto.id, role: 'muse', text: '문안' });
  const list = await care(f);
  assert.deepEqual(list.map((c) => [c.id, c.kind, c.roles, c.days]), [
    [manual.id, 'waiting', ['duet'], 5],
    [auto.id, 'waiting', ['duet'], 2],
  ]);
  assert.equal(list[0].asked, false, '아직 자동으로 맡기지 않은 업무');
  assert.equal(list[1].asked, true);
  assert.equal(list[0].title, '직접 요청');
  // 비서에게는 보이지 않는다.
  const pickle = await f.browser('pickle');
  assert.equal((await f.api('/role-api/state', undefined, pickle)).care, undefined);
});

test('챙길 업무 · 순차 협업은 지연 기준과 문제 발생을 따르고, 스스로 다시 할 단계는 기다린다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', job({ roles: ['duet', 'dots'], workflow: 'sequential' }));
  assert.deepEqual(await care(f), []);
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.due_at',?,'$.updated_at',?) WHERE id=?").run(now() - 60, now() - 7260, id);
  const [late] = await care(f);
  assert.deepEqual([late.kind, late.roles, late.version, late.days], ['late', ['duet'], 1, 0]);
  await f.api('/api/flow', { id, action: 'issue', version: 1, reason: '로그인 만료' });
  assert.deepEqual(await care(f), [], '몇 분 뒤 저절로 다시 할 단계');
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.retry_at',NULL) WHERE id=?").run(id);
  assert.equal((await care(f))[0].kind, 'blocked');
});

test('챙길 업무 · 모인 결과의 취합 요청, 늦은 최종 보고, 확인만 남은 보고를 구분한다', async (t) => {
  const f = fixture(t);
  const collect = await f.api('/api/jobs', job());
  await f.api('/api/result', { id: collect.id, role: 'duet', text: '결과' });
  assert.deepEqual((await care(f)).map((c) => [c.id, c.kind]), [[collect.id, 'collect']]);
  await f.api('/api/reportrequest', { id: collect.id, requested: true });
  assert.deepEqual(await care(f), []);
  age(f, collect.id, 3);
  f.sql.prepare('UPDATE ieum_progress SET at=at-? WHERE item_id=?').run(3 * day, collect.id);
  const [slow] = await care(f);
  assert.deepEqual([slow.kind, slow.roles, slow.days], ['report', ['pickle'], 3]);
  await f.api('/api/final', { id: collect.id, text: '최종 보고' });
  assert.deepEqual((await care(f)).map((c) => [c.id, c.kind, c.roles]), [[collect.id, 'review', ['owner']]]);
  await f.api('/api/review', { id: collect.id, action: 'confirm' });
  assert.deepEqual(await care(f), []);
});

test('다시 맡기기 · 피클이 등록한 업무와 수정 요청 업무도 하루 뒤 다시 요청할 수 있다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const { id } = await f.api('/role-api/jobs', job(), pickle);
  assert.equal(row(f, id).auto_started, null);
  await f.denied('/api/dispatch', { id, previous: null, confirm: true }, undefined, 409);
  age(f, id, 2);
  await f.api('/api/state');
  await f.api('/api/dispatch', { id, previous: null, confirm: true });
  assert.ok(row(f, id).auto_started > now() - 5);
  assert.deepEqual(pending(f, id), ['duet']);
  assert.deepEqual(await care(f), []);

  await f.api('/api/result', { id, role: 'duet', text: '결과' });
  await f.api('/api/final', { id, text: '최종' });
  const child = await f.api('/api/review', { id, action: 'followup', roles: ['duet'], feedback: '표를 넣어 주세요' });
  age(f, child.followup_id, 2);
  assert.deepEqual((await care(f)).map((c) => c.id), [child.followup_id]);
  await f.api('/api/dispatch', { id: child.followup_id, previous: null, confirm: true });
  assert.deepEqual(await care(f), []);
});

test('닫기 · 결과가 없어도 닫고 다시 열 수 있으며, 닫은 업무는 비서에게 가지 않는다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', job({ roles: ['duet', 'dots'], dispatch: true }));
  assert.deepEqual(pending(f, id), ['dots', 'duet']);
  const closed = await f.api('/api/review', { id, action: 'close' });
  assert.ok(closed.closed_at);
  assert.deepEqual(pending(f, id), []);
  const view = (await f.api('/api/state')).jobs[0];
  assert.deepEqual([view.lifecycle, view.final], ['closed', null]);
  assert.match(JSON.stringify(view), /끝내지 않고 닫은 업무/);
  assert.doesNotMatch(JSON.stringify(view), /완료를 확정/);
  await f.denied('/api/review', { id, action: 'close' }, undefined, 409);
  await f.denied('/api/dispatch', { id, previous: view.dispatch_at, confirm: true }, undefined, 409);
  // 비서가 보는 목록에서도 진행 중이 아니다.
  const tool = async (role, name, args = {}) => {
    const { key } = await f.api('/api/key', { role });
    const { result } = await f.api('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Authorization: 'Bearer ' + key });
    return result.structuredContent ?? JSON.parse(result.content[0].text);
  };
  for (const role of ['pickle', 'duet']) {
    assert.equal((await tool(role, 'ieum_list')).jobs[0].status, '닫음', role);
    const got = await tool(role, 'ieum_get', { id });
    assert.match(JSON.stringify(got), /끝내지 않고 닫은 업무/, role);
  }
  // 이미 하던 일의 결과는 받아 두되 업무는 닫힌 채로 둔다.
  await f.api('/api/result', { id, role: 'duet', text: '늦은 결과' });
  assert.equal(row(f, id).duet, '늦은 결과');
  assert.deepEqual(pending(f, id), []);
  await f.api('/api/review', { id, action: 'reopen' });
  assert.equal(row(f, id).closed_at, null);
  assert.deepEqual(pending(f, id), ['dots']);
  await f.denied('/api/review', { id, action: 'reopen' }, undefined, 409);
  // 소유자만, 최종 보고가 없을 때만.
  const pickle = await f.browser('pickle');
  await f.denied('/role-api/review', { id, action: 'close' }, pickle, 403);
  await f.api('/api/result', { id, role: 'dots', text: '결과' });
  await f.api('/api/final', { id, text: '최종' });
  await f.denied('/api/review', { id, action: 'close' }, undefined, 409);
  await f.api('/api/review', { id, action: 'confirm' });
  await f.denied('/api/review', { id, action: 'reopen' }, undefined, 409);
});

test('닫기 · 순차 협업도 닫고, 다시 열면 지연 기준을 새로 센다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', job({ roles: ['duet', 'dots'], workflow: 'sequential' }));
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.due_at',?) WHERE id=?").run(now() - 60, id);
  await f.api('/api/review', { id, action: 'close' });
  assert.deepEqual(await care(f), []);
  await f.api('/api/review', { id, action: 'reopen' });
  assert.deepEqual(await care(f), []);
  const flow = JSON.parse(row(f, id).flow);
  assert.ok(flow.due_at > now() + 7000);
  assert.deepEqual([flow.active, flow.version], ['duet', 2]);
});

test('휴대폰 알림 · 멈춘 업무는 낮에 한 번만 알리고, 일시정지 중에는 알리지 않는다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', job({ title: '행사 안내' }));
  age(f, id, 2);
  f.sql.prepare(`INSERT INTO ieum_push_sub(owner,endpoint_hash,endpoint,roles,label,created,fails)
    SELECT owner,'h','https://fcm.googleapis.com/x','["pickle"]','',1,0 FROM ieum_job WHERE id=?`).run(id);
  const real = Date.now;
  t.after(() => { Date.now = real; });
  const at = (hour) => {
    const base = Math.floor((real() + 9 * 3600e3) / 86400e3) * 86400e3 - 9 * 3600e3 + 86400e3;
    Date.now = () => base + hour * 3600e3;
  };
  const sent = [];
  const old = globalThis.fetch;
  globalThis.fetch = async (url) => { sent.push(String(url)); return new Response(null, { status: 201 }); };
  t.after(() => { globalThis.fetch = old; });
  const tick = () => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  const note = () => f.sql.prepare('SELECT title,body FROM ieum_push_note').get();
  await f.api('/api/push', { action: 'key' });
  at(3);
  await tick();
  assert.equal(sent.length, 0, '밤에는 보내지 않는다');
  at(10);
  await f.api('/api/roompause', { action: 'pause', until: 'manual' });
  await tick();
  assert.equal(sent.length, 0);
  await f.api('/api/roompause', { action: 'resume' });
  await tick();
  assert.equal(sent.length, 1);
  assert.equal(note().title, '이음 · 멈춘 업무 1건');
  assert.match(note().body, /#1 행사 안내 · 듀엣/);
  await tick();
  at(12);
  await tick();
  assert.equal(sent.length, 1, '같은 업무는 한 번만');
});

// ── 화면(ui/care.js) ──
function screen(care, { role = 'owner', replies = {} } = {}) {
  const calls = [], toasts = [];
  const ctx = {
    DEMO: false, state: { care }, pick: null, term: 'x', filter: '진행 중', mobileDetail: false,
    names: { pickle: '피클', duet: '듀엣', muse: '뮤즈', owner: '관리자' },
    isOwner: () => role === 'owner', canPost: () => ['owner', 'pickle'].includes(role),
    careShut: (j) => j.lifecycle === 'closed' && !j.final, time: () => '12월 23일',
    h: (s) => String(s).replaceAll('<', '&lt;'),
    api: async (path, body) => { calls.push([path, JSON.parse(JSON.stringify(body))]); return replies[path] ?? { ok: true }; },
    load: async () => { ctx.state.care = []; }, toast: (s) => toasts.push(s), render() {},
    document: { getElementById: () => null },
  };
  runInNewContext(readFileSync('ui/care.js', 'utf8') + '\nthis.ui={careBand,careDetail,careClick};', ctx);
  return { ctx, calls, toasts, ...ctx.ui };
}
const item = (id, kind, extra = {}) => ({ id, title: '업무 <' + id + '>', kind, roles: ['duet'], since: 1, days: 5, ...extra });

test('챙길 업무 화면 · 무엇이 며칠째 멈췄는지 쓰고, 세 건을 넘으면 접는다', () => {
  const s = screen([item(4, 'waiting', { asked: false }), item(7, 'waiting', { asked: true, days: 2 }), item(9, 'late', { days: 0 }), item(6, 'review', { roles: ['owner'], days: null })]);
  const html = s.careBand();
  assert.match(html, /챙길 업무 <small>4건/);
  assert.match(html, /#004<\/small> <b>업무 &lt;4><\/b>\s*<span>듀엣 결과 없음 · 5일째/);
  assert.match(html, /듀엣 단계가 늦어짐<\/span>/, '하루가 안 됐으면 날짜를 쓰지 않는다');
  assert.match(html, /aria-label="#4 자동으로 맡기기"/);
  assert.match(html, /aria-label="#7 다시 맡기기"/);
  const [shown, more] = html.split('<details>');
  assert.doesNotMatch(shown, /#006/);
  assert.match(more, /1건 더 보기[\s\S]*#006[\s\S]*최종 보고 도착[\s\S]*보고 확인/);
  assert.equal(screen([]).careBand(), '');
  assert.equal(screen([item(1, 'waiting')], { role: 'pickle' }).careBand(), '');
  assert.doesNotThrow(() => screen([item(1, 'later-kind')]).careBand());
});

test('챙길 업무 화면 · 단추마다 맞는 요청을 보내고, 거절되면 성공이라고 하지 않는다', async () => {
  const list = () => [item(4, 'waiting', { previous: 77 }), item(9, 'late', { version: 3 }), item(5, 'collect')];
  for (const [what, id, call] of [
    ['ask', 4, ['dispatch', { id: 4, previous: 77, confirm: true }]],
    ['retry', 9, ['flow', { id: 9, action: 'retry', version: 3 }]],
    ['collect', 5, ['reportrequest', { id: 5, requested: true }]],
    ['close', 4, ['review', { id: 4, action: 'close' }]],
    ['reopen', 30, ['review', { id: 30, action: 'reopen' }]],
  ]) {
    const s = screen(list());
    await s.careClick(what, id);
    assert.deepEqual(s.calls, [call]);
    assert.equal(s.toasts.length, 1);
  }
  const refused = screen(list(), { replies: { dispatch: false } });
  await refused.careClick('ask', 4);
  assert.equal(refused.toasts.length, 0);
  await assert.rejects(screen(list()).careClick('ask', 999), /새로고침/);
  const open = screen(list());
  await open.careClick('open', 4);
  assert.deepEqual([open.ctx.pick, open.ctx.term, open.ctx.filter, open.calls.length], [4, '', '전체', 0]);
});

test('업무 상세 · 진행 중이면 닫기, 닫은 업무면 다시 열기를 보여 준다', () => {
  const s = screen([]);
  assert.match(s.careDetail({ id: 4, lifecycle: 'active' }), /data-care="close" data-id="4">끝내지 않고 닫기/);
  assert.match(s.careDetail({ id: 4, lifecycle: 'closed', closed_at: 1 }), /끝내지 않고 닫음 · 12월 23일[\s\S]*data-care="reopen"/);
  assert.equal(s.careDetail({ id: 4, lifecycle: 'closed', final: '보고' }), '');
  assert.equal(screen([], { role: 'pickle' }).careDetail({ id: 4, lifecycle: 'active' }), '');
});
