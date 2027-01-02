// 여럿이 나눠 하기(worker/share.js): 이끄는 비서가 일을 몫으로 나누고, 비서들이 겹치지 않게 하나씩 맡아 내고, 다시 모아 하나로 만든다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { room } from './manage-fixture.mjs';

const PC = { 'User-Agent': 'ieum-connect/0.15.0' };
// 비서를 PC로 맡긴다. 조회한 적이 있어야 ‘지금 오는 비서’로 본다
async function pc(f, ...list) {
  f.poll = {};
  for (const role of list) {
    const { token } = await f.api('/api/rest', { role, action: 'issue', revision: null });
    f.poll[role] = async () => (await f.raw('/api/v1/' + role + '/poll', token)).json();
    await f.poll[role]();
    await f.api('/api/runnerset', { role, runner: 'pc' });
  }
}
const parts = [
  { title: '신청 자격 조사', do: '누가 신청할 수 있는지 공고에서 찾아 적기', skip: '지원 금액' },
  { title: '지원 금액 정리', do: '항목마다 얼마까지 받는지 표로 적기', skip: '신청 자격' },
  { title: '제출 서류와 마감', do: '낼 서류 이름과 마감 날짜 모으기' },
];
async function begin(t, roles = ['duet', 'gemini'], more = {}) {
  const f = room(t);
  await f.ready;
  f.raw = (path, token) => import('./project-fixture.mjs').then(({ worker, origin }) => worker.fetch(new Request(origin + path, { headers: { ...PC, Authorization: 'Bearer ' + token } }), f.env));
  await pc(f, ...roles);
  for (const r of roles) await f.tool(r);
  const id = (await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '지원 사업 정리', source: '올해 지원 사업을 정리해 줘', roles: ['duet'], workflow: 'sequential', share: true, ...more })).id;
  const call = async (role, name, args) => (await f.tool(role))(name, args);
  const split = (pieces = parts) => call('duet', 'ieum_share', { op: 'split', id, pieces });
  return { f, id, call, split, share: () => f.flow(id).share, take: (role, n) => call(role, 'ieum_share', { op: 'take', piece: id * 100 + n }) };
}
const no = async (p, re) => assert.match(JSON.stringify(await p.catch((e) => e.message ?? String(e))), re);

test('나누기 · 이끄는 비서가 나누면 그 비서는 쉬고, 몫마다 한 비서만 부른다', async (t) => {
  const { f, id, split, share, call } = await begin(t);
  assert.match((await call('duet', 'ieum_get', { id })).brief.task, /ieum_share/);
  const r = await split();
  assert.equal(r.pieces.length, 3);
  assert.deepEqual(share().pieces.map((p) => p.state), ['open', 'open', 'open']);
  const open = f.sql.prepare("SELECT role,item_id FROM ieum_attention WHERE scope='piece' AND done IS NULL ORDER BY item_id").all().map((x) => ({ ...x }));
  assert.deepEqual(open.map((x) => x.item_id), [1, 2, 3].map((n) => id * 100 + n), '몫마다 부름은 하나뿐');
  assert.ok(new Set(open.map((x) => x.role)).size === 2, '두 비서에게 고루 나눈다');
  assert.equal(f.open('duet').length, 0, '이끄는 비서는 몫이 모일 때까지 부르지 않는다');
  await no(split(), /이미 나눴/);
});
test('나누기 · 같은 내용을 두 몫에 넣으면 받지 않고 어디가 겹치는지 알린다', async (t) => {
  const { split, share } = await begin(t);
  await no(split([parts[0], { title: '신청 자격을 조사', do: '누가 신청할 수 있는지 공고에서 찾기' }]), /1번.*2번.*겹/);
  await no(split([parts[0]]), /2.*8/);
  assert.equal(share().at, null);
});
test('맡기 · 먼저 집은 비서 한 명만 하고, 같은 비서의 다른 사람도 두 번 집지 못한다', async (t) => {
  const { id, split, take, share } = await begin(t);
  await split();
  const a = await take('duet', 1);
  assert.ok(a.ticket && a.mine.title === parts[0].title && a.source.includes('지원 사업'));
  assert.deepEqual(a.others.map((x) => x.title), [parts[1].title, parts[2].title], '다른 몫의 제목을 보여 겹치지 않게 한다');
  await no(take('gemini', 1), /이미 듀엣/);
  await no(take('duet', 1), /이미 듀엣/);
  assert.equal(share().pieces[0].by, 'duet');
  assert.equal((await take('gemini', 2)).piece, id * 100 + 2);
});
test('동시에 집어도 한 명에게만 간다', async (t) => {
  const { split, take } = await begin(t);
  await split();
  const all = await Promise.allSettled([take('duet', 1), take('gemini', 1), take('duet', 1), take('gemini', 1)]);
  assert.equal(all.filter((x) => x.status === 'fulfilled' && x.value?.ticket).length, 1);
});
test('모으기 · 모두 내면 이끄는 비서를 다시 부르고, 합친 글을 내면 마지막 보고로 넘어간다', async (t) => {
  const { f, id, split, take, call } = await begin(t);
  await split();
  for (const [role, n] of [['duet', 1], ['gemini', 2], ['gemini', 3]]) {
    const { ticket } = await take(role, n);
    const r = await call(role, 'ieum_share', { op: 'submit', piece: id * 100 + n, ticket, text: n + '번 결과' });
    assert.equal(r.left, 3 - n);
    assert.ok((await call(role, 'ieum_share', { op: 'submit', piece: id * 100 + n, ticket, text: n + '번 결과' })).ok, '같은 글을 다시 보내도 괜찮다');
  }
  assert.equal(f.flow(id).blocked, false);
  assert.equal(f.open('duet').length, 1, '이끄는 비서를 다시 부른다');
  const job = await call('duet', 'ieum_get', { id });
  assert.deepEqual(job.brief.pieces.map((p) => p.text), ['1번 결과', '2번 결과', '3번 결과']);
  assert.match(job.brief.task, /합/);
  await call('duet', 'ieum_submit', { id, version: job.flow.version, text: '합친 글' });
  assert.equal(f.flow(id).active, 'pickle');
});
test('답이 없는 몫은 다른 비서에게 다시 내놓고, 늦게 온 결과도 아직 비어 있으면 받는다', async (t) => {
  const { f, id, split, take, call, share } = await begin(t);
  await split();
  const { ticket } = await take('duet', 1);
  f.go(41); await f.cron();
  const p = share().pieces[0];
  assert.deepEqual([p.state, p.role, p.tries], ['open', 'gemini', 1]);
  assert.ok((await call('duet', 'ieum_share', { op: 'submit', piece: id * 100 + 1, ticket, text: '늦은 결과' })).ok);
  assert.deepEqual([share().pieces[0].state, share().pieces[0].text], ['done', '늦은 결과']);
});
test('다시 맡긴 몫을 다른 비서가 집었으면 먼저 비서의 결과는 받지 않는다', async (t) => {
  const { f, id, split, take, call, share } = await begin(t);
  await split();
  const { ticket } = await take('duet', 1);
  f.go(41); await f.cron();
  await take('gemini', 1);
  await no(call('duet', 'ieum_share', { op: 'submit', piece: id * 100 + 1, ticket, text: '늦은 결과' }), /다른 비서/);
  assert.equal(share().pieces[0].state, 'held');
});
test('못 한다고 하면 바로 다른 비서에게 넘기고, 아무도 못 하면 빼고 모은다', async (t) => {
  const { f, id, split, take, call, share } = await begin(t);
  await split(parts.slice(0, 2));
  const give = async (role, n) => call(role, 'ieum_share', { op: 'pass', piece: id * 100 + n, ticket: (await take(role, n)).ticket, text: '자료를 열 수 없음' });
  await give('duet', 1);
  assert.equal(share().pieces[0].role, 'gemini');
  await give('gemini', 1);
  assert.equal(share().pieces[0].state, 'drop');
  const { ticket } = await take('gemini', 2);
  await call('gemini', 'ieum_share', { op: 'submit', piece: id * 100 + 2, ticket, text: '둘째' });
  const job = await call('duet', 'ieum_get', { id });
  assert.equal(f.flow(id).blocked, false);
  assert.match(job.brief.task, /못 한 몫/);
});
test('나눌 비서가 없으면 나누지 않고 혼자 하라고 한다 · 작은 일은 나누지 않고 바로 낼 수 있다', async (t) => {
  const { f, id, call } = await begin(t, ['duet']);
  const job = await call('duet', 'ieum_get', { id });
  await call('duet', 'ieum_submit', { id, version: job.flow.version, text: '바로 낸 글' });
  assert.equal(f.flow(id).active, 'pickle');
});
test('내가 ‘지금까지로 마무리’를 누르면 남은 몫을 빼고 이끄는 비서가 합친다', async (t) => {
  const { f, id, split, take, call, share } = await begin(t);
  await split();
  const { ticket } = await take('duet', 1);
  await call('duet', 'ieum_share', { op: 'submit', piece: id * 100 + 1, ticket, text: '하나' });
  await f.api('/api/flow', { id, action: 'retry', version: f.flow(id).version });
  assert.deepEqual(share().pieces.map((p) => p.state), ['done', 'drop', 'drop']);
  assert.equal(f.open('duet').length, 1);
});
test('이끄는 비서가 아니면 나눌 수 없고, 나눠 하기가 아닌 업무에는 쓸 수 없다', async (t) => {
  const { f, id, call } = await begin(t);
  await no(call('gemini', 'ieum_share', { op: 'split', id, pieces: parts }), /찾을 수 없|이끄는/);
  const plain = await f.job(['duet']);
  await no(call('duet', 'ieum_share', { op: 'split', id: plain, pieces: parts }), /나눠 하기/);
  await no(f.api('/api/jobs', { request_id: 'x'.repeat(20), title: '가', source: '나', roles: ['duet', 'dots'], workflow: 'sequential', share: true }), /한 명/);
});
test('조회 · PC에는 할 일 목록과 동시에 할 사람 수를 함께 준다', async (t) => {
  const { f, id, split } = await begin(t, ['duet']);
  await split();
  const r = await f.poll.duet();
  assert.equal(r.crew, 3);
  assert.deepEqual(r.queue.map((q) => q.scope + q.id), [1, 2, 3].map((n) => 'piece' + (id * 100 + n)));
  assert.deepEqual([r.next.scope, r.next.id], ['piece', id * 100 + 1]);
  const { policy } = await f.api('/api/autonomy', { action: 'overview' });
  await f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, crew: 1 } });
  assert.equal((await f.poll.duet()).crew, 1);
});
test('챙기기 · 몫이 도는 동안 이끄는 비서를 늦었다고 부르거나 넘기지 않는다', async (t) => {
  const { f, id, split } = await begin(t);
  await split();
  f.go(15); await f.cron();
  assert.equal(f.log('nudge').length, 0);
  assert.equal((await f.api('/api/state')).care.filter((c) => c.id === id).length, 0, '멈춘 업무로 세지 않는다');
  const seen = (await f.api('/api/state')).jobs.find((j) => j.id === id).flow;
  assert.deepEqual(seen.share.pieces.map((p) => p.state), ['open', 'open', 'open']);
  assert.deepEqual([seen.blocked, seen.sharing, seen.problem], [false, true, null]);
  const item = (await f.api('/api/automation', { action: 'overview' })).items.find((i) => i.id === id);
  assert.deepEqual([item.status, item.stalled], ['waiting', false]);
});
test('지식 노트를 나눠 하면 합친 글 하나가 지식 창고에 들어간다', async (t) => {
  const { readFileSync } = await import('node:fs');
  const directive = new Function(readFileSync('shared/vault-note.js', 'utf8') + ';return knowledgeDirective();')();
  const { f, id, split, take, call } = await begin(t, ['duet', 'gemini'], { title: '지식 노트 · 지원 사업', directive });
  await split(parts.slice(0, 2));
  for (const [role, n] of [['duet', 1], ['gemini', 2]]) await call(role, 'ieum_share', { op: 'submit', piece: id * 100 + n, ticket: (await take(role, n)).ticket, text: n + '번 조사' });
  const note = '# 지원 사업 한눈에\n\n올해 지원 사업은 세 가지다. 신청은 3월까지다.\n\n## 출처\n- https://example.com/notice';
  await call('duet', 'ieum_submit', { id, version: f.flow(id).version, text: note });
  await call('pickle', 'ieum_finalize', { id, version: f.flow(id).version, text: '지식 노트를 확인했습니다' });
  await f.api('/api/knowledge', { action: 'list' });
  const pages = f.sql.prepare("SELECT title,ref FROM ieum_knowledge").all().map((x) => ({ ...x }));
  assert.equal(pages.filter((p) => Number(p.ref) === id).length, 1, JSON.stringify(pages));
});
test('합치기로 돌아온 업무는 차례 값이 달라 PC 도구가 바로 이어서 한다', async (t) => {
  const { f, id, split, take, call } = await begin(t);
  const turn = async () => (await f.poll.duet()).queue.find((q) => q.scope === 'job' && q.id === id)?.turn;
  const before = await turn();
  await split(parts.slice(0, 2));
  assert.equal(await turn(), undefined, '몫이 도는 동안에는 부르지 않는다');
  for (const n of [1, 2]) { const role = n === 1 ? 'duet' : 'gemini'; await call(role, 'ieum_share', { op: 'submit', piece: id * 100 + n, ticket: (await take(role, n)).ticket, text: n + '번 조사' }); }
  const after = await turn();
  assert.ok(before && after && before !== after, before + ' → ' + after);
});
test('PC에서 도는 닷츠도 몫을 받고, 정한 인원만큼 더 많이 받는다', async (t) => {
  const { f, id, split, share } = await begin(t, ['duet', 'gemini', 'dots']);
  // PC 연결 도구가 만든 열쇠의 모양
  for (const table of ['ieum_rest_poll', 'ieum_role_key']) f.sql.prepare(`UPDATE ${table} SET revision='00000000'||substr(revision,9) WHERE role='dots'`).run();
  await split([...parts, { title: '자주 묻는 질문', do: '신청자가 많이 묻는 것과 답 모으기' }, { title: '지난해와 달라진 점', do: '바뀐 조건을 작년 공고와 견주기' }]);
  assert.deepEqual({ ...share().team }, { duet: 1, dots: 3, gemini: 1 });
  assert.equal(share().pieces.filter((p) => p.role === 'dots').length, 3);
});
