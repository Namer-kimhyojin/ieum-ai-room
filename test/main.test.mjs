// 메인 바꾸기(worker/role-switch.js ‘메인 자리’). 일 나누기·모아서 보고·늦은 비서 챙기기를 하는 ‘메인 자리’를 피클 대신 연결된 다른 비서가 맡는다.
// 자료 안의 자리 이름은 그대로 pickle이다. 메인을 맡은 비서는 ieum_main으로 그 자리의 도구를 부르고, 피클은 그동안 쉰다.
// 실제 앱·외부 주소는 쓰지 않는다. 빌드한 Worker와 메모리 DB, 가짜 시계와 가짜 fetch만 쓴다.
// 예) 듀엣을 메인으로 → 뮤즈가 결과를 냄 → 듀엣이 불려 옴 → 듀엣이 ieum_main으로 최종 보고 → 피클이 들어와도 ‘쉬는 중’
import test from 'node:test';
import assert from 'node:assert/strict';
import { asked, jobOf, off, room } from './manage-fixture.mjs';
import { owner } from './project-fixture.mjs';

const keys = new WeakMap();
// 비서의 연결 키로 도구를 부른다. 거절되면 { error }를 준다(까닭 글을 보려고 f.tool을 쓰지 않는다).
const call = async (f, role, name, args = {}) => {
  const mine = keys.get(f) ?? keys.set(f, {}).get(f);
  mine[role] ||= (await f.api('/api/key', { role })).key;
  const { result } = await f.api('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { Authorization: 'Bearer ' + mine[role] });
  return result.isError ? { error: result.content[0].text } : (result.structuredContent ?? JSON.parse(result.content[0].text));
};
// 메인 자리의 도구를 부른다. 예) seat(f, 'duet', 'ieum_finalize', { id, text })
const seat = (f, role, name, args = {}) => call(f, role, 'ieum_main', { name, arguments: args });
// 연결: 키로 한 번 들어오면 연결된 비서로 센다
const link = async (f, ...roles) => { for (const role of roles) assert.equal((await call(f, role, 'ieum_status')).role, role); };
const main = (f, role) => f.api('/api/main', { role });
// 결과 문서를 따로 맡기지 않게 한다(메인이 바로 보고할 차례가 되게). 기본값은 다른 비서가 문서를 먼저 정리한다.
const plain = async (f) => {
  const { policy } = await f.api('/api/autonomy', { action: 'overview' });
  await f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, job_maker: 'pickle' } });
};
const now = async (f) => (await f.api('/api/state')).main;
const poll = async (f, role) => {
  const { token } = await f.api('/api/rest', { action: 'issue', role, revision: null });
  return (await f.request('/api/v1/' + role + '/poll', undefined, { Authorization: 'Bearer ' + token })).json();
};

test('메인 자리 · 처음에는 피클이고, 메인이 아닌 비서는 ieum_main을 쓸 수 없다', async (t) => {
  const f = room(t);
  await f.ready;
  await link(f, 'duet');
  assert.equal(await now(f), 'pickle');
  assert.match((await seat(f, 'duet', 'ieum_checkin')).error, /메인 비서가 아닙니다/);
  assert.match((await call(f, 'pickle', 'ieum_main', { name: 'ieum_checkin' })).error, /.+/, '피클에게는 이 도구가 없다');
});

test('메인 바꾸기 · 연결되어 있고 켜 둔 비서만 메인이 되고, 관리자만 바꾼다', async (t) => {
  const f = room(t);
  await f.ready;
  await link(f, 'duet', 'muse');
  for (const role of ['owner', 'nobody', '', 7, null]) await f.denied('/api/main', { role }, undefined, 400);
  assert.match(await f.denied('/api/main', { role: 'dots' }, undefined, 409), /닷츠.*연결/);
  await off(f, 'muse');
  assert.match(await f.denied('/api/main', { role: 'muse' }, undefined, 409), /뮤즈.*꺼/);
  const out = await main(f, 'duet');
  assert.equal(out.main, 'duet');
  assert.match(out.message, /듀엣.*메인/);
  assert.equal(await now(f), 'duet');
  assert.equal((await main(f, 'duet')).main, 'duet', '같은 비서를 다시 골라도 그대로다');
  // 비서의 키로는 바꾸지 못한다
  const { key } = await f.api('/api/key', { role: 'grok' });
  await f.denied('/api/main', { role: 'grok' }, { Authorization: 'Bearer ' + key });
  assert.equal(await now(f), 'duet');
});

test('메인을 맡은 듀엣 · 뮤즈의 결과가 모이면 듀엣이 ieum_main으로 최종 보고한다', async (t) => {
  const f = room(t);
  await f.ready;
  await plain(f);
  await link(f, 'duet', 'muse');
  await main(f, 'duet');
  const id = await f.job(['muse']);
  await call(f, 'muse', 'ieum_submit', { id, text: '문안' });
  // 듀엣의 여느 조회에 메인 자리 일이 있다고 적힌다
  const mine = await call(f, 'duet', 'ieum_checkin');
  assert.equal(mine.main.role, 'duet');
  assert.match(mine.main.how, /ieum_main/);
  assert.ok(mine.main.waiting >= 1, JSON.stringify(mine.main));
  // 메인 자리로 조회하면 피클이 받던 그대로 받는다
  const board = await seat(f, 'duet', 'ieum_checkin');
  assert.ok(!board.error, board.error);
  assert.ok(board.live.events.some((e) => e.scope === 'job' && e.id === id && e.kind === 'report'), JSON.stringify(board.events));
  const job = await seat(f, 'duet', 'ieum_get', { id });
  assert.equal(job.results.muse, '문안');
  const done = await seat(f, 'duet', 'ieum_finalize', { id, text: '최종 보고: 문안 확인' });
  assert.ok(!done.error, done.error);
  assert.equal(f.row(id).final, '최종 보고: 문안 확인');
  // 보고가 끝나면 더 부르지 않는다
  assert.equal((await call(f, 'duet', 'ieum_checkin')).main.waiting, 0);
});

test('메인을 맡은 듀엣 · 자기 일은 자기 도구로 내고, 메인 자리로는 자기 결과를 대신 내지 못한다', async (t) => {
  const f = room(t);
  await f.ready;
  await plain(f);
  await link(f, 'duet');
  await main(f, 'duet');
  const id = await f.job(['duet']);
  assert.ok((await seat(f, 'duet', 'ieum_submit', { id, text: '검토' })).error, '메인 자리에는 결과 내기 도구가 없다');
  assert.ok((await seat(f, 'duet', 'ieum_main', { name: 'ieum_checkin' })).error, '메인 자리 안에서 다시 부르지 못한다');
  assert.ok(!(await call(f, 'duet', 'ieum_submit', { id, text: '검토' })).error);
  const done = await seat(f, 'duet', 'ieum_finalize', { id, text: '보고' });
  assert.ok(!done.error, done.error);
  assert.equal(f.row(id).duet, '검토');
  assert.equal(f.row(id).final, '보고');
});

test('메인을 맡은 듀엣 · 내가 맡긴 ‘나눠 맡기기’도 듀엣이 처리한다', async (t) => {
  const f = room(t);
  await f.ready;
  await link(f, 'duet', 'muse', 'dots');
  await main(f, 'duet');
  const plan = await asked(f);
  const board = await seat(f, 'duet', 'ieum_checkin');
  assert.equal(board.suggested_next.scope, 'plan');
  assert.equal(board.suggested_next.id, plan.id);
  const made = await seat(f, 'duet', 'ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['muse', 'dots'], workflow: 'parallel',
    tasks: { muse: '문안 쓰기', dots: '날짜와 정원 확인' } });
  assert.ok(!made.error, made.error);
  assert.deepEqual(JSON.parse(jobOf(f, plan).roles).sort(), ['dots', 'muse']);
});

test('쉬는 피클 · 다른 비서가 메인인 동안에는 일을 받지 않고, 까닭을 듣는다', async (t) => {
  const f = room(t);
  await f.ready;
  await plain(f);
  await link(f, 'pickle', 'muse');
  await main(f, 'muse');
  const id = await f.job(['muse']);
  await call(f, 'muse', 'ieum_submit', { id, text: '문안' });
  for (const [name, args] of [['ieum_checkin', {}], ['ieum_finalize', { id, text: '보고' }], ['ieum_create', { request_id: crypto.randomUUID(), title: '새 일', source: '내용', roles: ['muse'] }]])
    assert.match((await call(f, 'pickle', name, args)).error, /메인 비서는 뮤즈/, name);
  assert.equal(f.row(id).final, null);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 1);
  const rest = await poll(f, 'pickle');
  assert.equal(rest.needs_attention, false);
  assert.equal(rest.resting, true);
  assert.match(rest.note, /뮤즈/);
  // 메인을 맡은 뮤즈의 조회는 켜진다
  const lit = await poll(f, 'muse');
  assert.equal(lit.needs_attention, true);
  assert.equal(lit.main, true);
  assert.ok(lit.why.includes('report'), JSON.stringify(lit.why));
});

test('돌려주기 · 피클을 다시 메인으로 삼으면 피클이 이어서 하고, 듀엣은 메인 도구를 잃는다', async (t) => {
  const f = room(t);
  await f.ready;
  await plain(f);
  await link(f, 'pickle', 'duet', 'muse');
  await main(f, 'duet');
  const id = await f.job(['muse']);
  await call(f, 'muse', 'ieum_submit', { id, text: '문안' });
  const back = await main(f, 'pickle');
  assert.equal(back.main, 'pickle');
  assert.match(back.message, /피클/);
  assert.match((await seat(f, 'duet', 'ieum_checkin')).error, /메인 비서가 아닙니다/);
  assert.equal((await call(f, 'duet', 'ieum_checkin')).main, undefined);
  const board = await call(f, 'pickle', 'ieum_checkin');
  assert.ok(board.live.events.some((e) => e.id === id && e.kind === 'report'), JSON.stringify(board.events));
  assert.ok(!(await call(f, 'pickle', 'ieum_finalize', { id, text: '피클 보고' })).error);
  assert.equal(f.row(id).final, '피클 보고');
});

test('메인을 끄면 · 메인 자리는 피클에게 돌아간다', async (t) => {
  const f = room(t);
  await f.ready;
  await link(f, 'pickle', 'duet', 'muse');
  await main(f, 'duet');
  await off(f, 'duet');
  assert.equal(await now(f), 'pickle');
  assert.ok(!(await call(f, 'pickle', 'ieum_checkin')).error);
  // 다시 켜도 저절로 메인이 되지는 않는다
  await off(f, 'duet', true);
  assert.equal(await now(f), 'pickle');
});

test('깨우기 · 메인 자리에 일이 생기면 메인을 맡은 듀엣의 루틴과 휴대폰이 울린다', async (t) => {
  const f = room(t);
  await f.ready;
  await plain(f);
  await f.phone(['duet']);
  await link(f, 'duet', 'muse');
  await f.duet(false); // 위에서 받은 듀엣의 키에 루틴을 묶는다(키를 새로 받으면 루틴이 풀린다)
  await main(f, 'duet');
  const id = await f.job(['muse']);
  const before = { ...f.sent };
  await call(f, 'muse', 'ieum_submit', { id, text: '문안' });
  await f.cron();
  assert.ok(f.sent.duet > before.duet, '듀엣 루틴');
  assert.ok(f.sent.phone > before.phone, '휴대폰');
});

test('늦은 일 · 메인을 맡은 듀엣이 늦은 비서를 다시 부를 수 있다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.phone(['muse', 'dots']);
  await link(f, 'duet', 'muse', 'dots');
  await main(f, 'duet');
  const id = await f.job(['muse']);
  f.at(125);
  await f.cron();
  const board = await seat(f, 'duet', 'ieum_checkin');
  assert.ok(board.late?.some((r) => r.id === id), JSON.stringify(board.late));
});

test('오래 두어도 · 메인 기록은 90일 뒤 기록 정리에 지워지지 않는다', async (t) => {
  const f = room(t);
  await f.ready;
  await f.phone(['muse']);
  await link(f, 'duet', 'muse');
  await main(f, 'duet');
  const day = 24 * 60;
  // 키는 60일 동안 쓰지 않으면 멈추므로 사이사이 다녀간다
  for (const d of [45, 90, 91]) { f.at(d * day); await link(f, 'duet', 'muse'); }
  const id = await f.job(['muse']);
  // 늦은 뮤즈를 다시 부를 때 90일 지난 기록을 함께 지운다(worker/manager.js)
  f.at(91 * day + 125);
  await f.cron();
  assert.ok(f.log('nudge').some((r) => r.item_id === id), '다시 부른 기록');
  assert.equal(await now(f), 'duet');
});

test('닷츠 · 챗GPT 앱으로만 연결했으면 메인 도구가 없어 메인이 되지 못하고, 키로 연결하면 된다', async (t) => {
  const f = room(t);
  await f.ready;
  // 챗GPT 앱 연결로 다녀간 닷츠(키 없이)
  f.sql.prepare('INSERT INTO ieum_dots_activity(owner,last_read) VALUES(?,?)').run(owner, 4102444800);
  assert.match(await f.denied('/api/main', { role: 'dots' }, undefined, 409), /닷츠.*챗GPT/);
  assert.equal(await now(f), 'pickle');
  await link(f, 'dots');
  assert.equal((await main(f, 'dots')).main, 'dots');
});

test('알림 글 · 이름에 맞는 조사를 쓴다', async (t) => {
  const f = room(t);
  await f.ready;
  await link(f, 'duet', 'muse');
  assert.match((await main(f, 'duet')).message, /^듀엣을 메인 비서로 삼았습니다\..*듀엣이 하고/);
  assert.match((await main(f, 'muse')).message, /^뮤즈를 메인 비서로 삼았습니다\..*뮤즈가 하고/);
});
