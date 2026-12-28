// 지식 창고(서버): 끝난 업무의 최종 보고와 내가 고른 옵시디언 글을 쌓고, 새 업무에 가까운 글을 붙인다. 규칙은 worker/knowledge.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, origin, other, owner, worker } from './project-fixture.mjs';

const festival = '# 봄 축제 홍보 정리\n\n## 일정\n\n봄 축제는 4월 12일 토요일 영일대 해수욕장에서 엽니다.\n\n## 홍보 문구\n\n- 바다와 함께 걷는 봄 축제\n- 가족과 함께하는 불꽃 공연 안내\n\n## 접수 방법\n\n참가 접수는 시청 누리집에서 받습니다.';
const battery = '# 이차전지 특화단지 현황\n\n## 기업\n\n양극재 생산 기업이 블루밸리 산업단지에 모여 있습니다.\n\n## 투자\n\n2030년까지 투자 계획이 발표되었습니다.';
async function setup(t) {
  const f = fixture(t), keys = {};
  for (const role of ['duet', 'muse', 'pickle']) keys[role] = (await f.api('/api/key', { role })).key;
  const tool = (role, name, args, fail) => f.client(role, '/bridge', name, { Authorization: 'Bearer ' + keys[role] })(args, fail);
  const make = (changes = {}) => f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '시민 강연 정리', source: '12월 20일', roles: ['duet'], report: { role: 'pickle' }, ...changes });
  const know = (data, headers) => f.api('/api/knowledge', data, headers);
  // 듀엣이 결과를 내고 피클이 최종 보고를 한 업무
  const done = async (title, final) => {
    const job = await make({ title });
    await tool('duet', 'ieum_submit', { id: job.id, text: '듀엣 결과' });
    await tool('pickle', 'ieum_finalize', { id: job.id, text: final });
    return job;
  };
  const state = async (headers = account(owner)) => (await worker.fetch(new Request(origin + '/api/state', { headers }), f.env)).json();
  return { f, tool, make, know, done, state };
}

test('쌓기 · 끝난 업무의 최종 보고가 저절로 지식이 되고, 점수는 글 1건에 10점이다', async (t) => {
  const s = await setup(t);
  assert.deepEqual((await s.know({ action: 'list' })).summary, { count: 0, used: 0, points: 0 });
  const job = await s.done('봄 축제 홍보 문구', festival);
  await s.make({ title: '아직 안 끝난 업무' });
  // 작업실의 점수 칸(summary)만 불러도 끝난 업무가 쌓인다.
  assert.deepEqual(await s.know({ action: 'summary' }), { summary: { count: 1, used: 0, points: 10 } });
  const got = await s.know({ action: 'list' });
  assert.deepEqual(got.summary, { count: 1, used: 0, points: 10 });
  assert.equal(got.notes.length, 1);
  const [note] = got.notes;
  assert.deepEqual({ source: note.source, ref: note.ref, title: note.title, off: note.off, used: note.used }, { source: 'job', ref: String(job.id), title: '봄 축제 홍보 문구', off: false, used: 0 });
  assert.equal('body' in note, false, '목록에는 본문을 싣지 않는다');
  // 다시 불러도 두 번 쌓이지 않는다.
  assert.equal((await s.know({ action: 'list' })).notes.length, 1);
  assert.equal((await s.know({ action: 'get', id: note.id })).text, festival);
  assert.deepEqual(await s.know({ action: 'summary' }), { summary: { count: 1, used: 0, points: 10 } });
  // 자주 읽는 화면 상태(state)에는 싣지 않는다.
  assert.equal('knowledge' in (await s.state()), false);
});

test('옵시디언 읽어 오기 · 동의하고 고른 글만 쌓고, 같은 글을 다시 올리면 고쳐 쓴다', async (t) => {
  const s = await setup(t);
  const notes = [{ path: '포항/이차전지 현황.md', text: '---\ntags: [산업]\n---\n' + battery }, { path: '빈 글.md', text: '   ' }];
  await s.f.denied('/api/knowledge', { action: 'import', notes }, undefined, 400);
  const first = await s.know({ action: 'import', consent: true, notes });
  assert.deepEqual({ added: first.added, updated: first.updated, skipped: first.skipped }, { added: 1, updated: 0, skipped: 1 });
  assert.deepEqual(first.summary, { count: 1, used: 0, points: 10 });
  const [note] = (await s.know({ action: 'list' })).notes;
  assert.deepEqual({ source: note.source, ref: note.ref, title: note.title }, { source: 'vault', ref: '포항/이차전지 현황.md', title: '이차전지 특화단지 현황' });
  assert.equal((await s.know({ action: 'get', id: note.id })).text, battery, '맨 위 속성 묶음은 뺀다');
  const again = await s.know({ action: 'import', consent: true, notes: [{ path: '포항/이차전지 현황.md', text: battery + '\n\n## 추가\n\n새 공장 준공' }, { path: '제목 없는 글.md', text: '첫 줄부터 본문입니다. 제목 줄이 없습니다.' }] });
  assert.deepEqual({ added: again.added, updated: again.updated, skipped: again.skipped }, { added: 1, updated: 1, skipped: 0 });
  const list = (await s.know({ action: 'list' })).notes;
  assert.deepEqual(list.map((n) => n.title).sort(), ['이차전지 특화단지 현황', '제목 없는 글']);
  assert.match((await s.know({ action: 'get', id: note.id })).text, /새 공장 준공/);
  // 잘못된 요청
  for (const bad of [{ notes: [] }, { notes: [{ path: '../a.md', text: 'x' }] }, { notes: [{ path: 'a.md', text: 'x'.repeat(60001) }] }, { notes: [{ path: 'a.exe', text: 'x' }] },
    { notes: Array.from({ length: 51 }, (_, i) => ({ path: i + '.md', text: 'x' })) }, { notes: [{ path: 'a.md', text: 'x' }, { path: 'a.md', text: 'y' }] }])
    await s.f.denied('/api/knowledge', { action: 'import', consent: true, ...bad }, undefined, 400);
});

test('찾기 · 낱말이 겹치는 글을 가까운 순서로 주고, 가장 가까운 대목을 보여 준다', async (t) => {
  const s = await setup(t);
  await s.done('봄 축제 홍보 문구', festival);
  await s.know({ action: 'import', consent: true, notes: [{ path: '이차전지.md', text: battery }] });
  const hit = await s.know({ action: 'search', query: '축제 접수는 어디서 하나요' });
  assert.equal(hit.results.length, 1);
  assert.equal(hit.results[0].title, '봄 축제 홍보 문구');
  assert.equal(hit.results[0].part, '접수 방법');
  assert.match(hit.results[0].text, /시청 누리집/);
  assert.equal((await s.know({ action: 'search', query: '양극재 기업' })).results[0].title, '이차전지 특화단지 현황');
  assert.deepEqual((await s.know({ action: 'search', query: '우주 망원경 발사' })).results, []);
  // 조사만 다른 낱말도 찾는다.
  assert.equal((await s.know({ action: 'search', query: '축제를 알리는 글' })).results[0].title, '봄 축제 홍보 문구');
  for (const query of [undefined, '', ' ', 'a'.repeat(201), 7]) await s.f.denied('/api/knowledge', { action: 'search', query }, undefined, 400);
});

test('새 업무 · 가까운 글을 업무에 붙여 주고, 붙인 횟수만큼 점수가 오른다', async (t) => {
  const s = await setup(t);
  await s.done('봄 축제 홍보 문구', festival);
  await s.know({ action: 'import', consent: true, notes: [{ path: '이차전지.md', text: battery }] });
  const job = await s.make({ title: '가을 축제 홍보 문구 만들기', source: '가을 축제를 알리는 홍보 문구 세 가지' });
  // 사람이 맡긴 업무는 번호로 연다.
  const seen = await s.tool('duet', 'ieum_get', { id: job.id });
  assert.equal(seen.id, job.id);
  assert.equal(seen.knowledge.items.length, 1);
  const [item] = seen.knowledge.items;
  assert.equal(item.title, '봄 축제 홍보 문구');
  assert.match(item.from, /^업무 #\d+$/);
  assert.equal(item.part, '홍보 문구');
  assert.match(item.text, /바다와 함께 걷는 봄 축제/);
  assert.match(seen.knowledge.note, /먼저 읽고/);
  assert.match(seen.knowledge.more, /"scope":"knowledge"/);
  // 다른 비서가 열어도 같은 글이고 점수는 한 번만 오른다.
  assert.deepEqual((await s.tool('pickle', 'ieum_get', { id: job.id })).knowledge, seen.knowledge);
  assert.deepEqual((await s.tool('duet', 'ieum_get', { id: job.id })).knowledge, seen.knowledge);
  assert.deepEqual((await s.know({ action: 'list' })).summary, { count: 2, used: 1, points: 22 });
  // 가까운 글이 없으면 붙이지 않는다.
  const plain = await s.make({ title: '회의실 예약 확인', source: '내일 오후 세 시' });
  assert.equal('knowledge' in (await s.tool('duet', 'ieum_get', { id: plain.id })), false);
  // 저절로 도는 업무(다음 업무 받기)에도 붙는다.
  const auto = await s.make({ title: '여름 축제 홍보 문구', source: '홍보 문구 두 가지', dispatch: true });
  const next = (await s.tool('duet', 'ieum_next', {})).job;
  assert.equal(next.id, auto.id);
  assert.equal(next.knowledge.items[0].title, '봄 축제 홍보 문구');
  // 끝난 업무에는 붙이지 않는다.
  await s.tool('duet', 'ieum_submit', { id: job.id, text: '결과' });
  await s.tool('pickle', 'ieum_finalize', { id: job.id, text: '가을 축제 홍보 문구를 세 가지로 정리했습니다. 바다, 단풍, 가족을 주제로 삼았습니다.' });
  assert.equal('knowledge' in (await s.tool('duet', 'ieum_get', { id: job.id })), false);
});

test('끄기 · 쓰지 않기로 한 글은 찾기와 새 업무에서 빠지고, 옵시디언 글만 지울 수 있다', async (t) => {
  const s = await setup(t);
  await s.done('봄 축제 홍보 문구', festival);
  await s.know({ action: 'import', consent: true, notes: [{ path: '이차전지.md', text: battery }] });
  const list = (await s.know({ action: 'list' })).notes, job = list.find((n) => n.source === 'job'), vault = list.find((n) => n.source === 'vault');
  assert.deepEqual((await s.know({ action: 'set', id: job.id, off: true })).summary, { count: 1, used: 0, points: 10 });
  assert.deepEqual((await s.know({ action: 'search', query: '축제 홍보' })).results, []);
  const made = await s.make({ title: '가을 축제 홍보 문구 만들기', source: '홍보 문구 세 가지' });
  assert.equal('knowledge' in (await s.tool('duet', 'ieum_get', { id: made.id })), false);
  // 끈 글은 목록에 남아 다시 켤 수 있다. 업무에서 온 글은 지우지 못한다(다시 쌓이므로 끄기만 한다).
  assert.equal((await s.know({ action: 'list' })).notes.find((n) => n.id === job.id).off, true);
  await s.f.denied('/api/knowledge', { action: 'remove', id: job.id }, undefined, 400);
  assert.deepEqual((await s.know({ action: 'remove', id: vault.id })).summary, { count: 0, used: 0, points: 0 });
  assert.equal((await s.know({ action: 'set', id: job.id, off: false })).summary.count, 1);
  await s.f.denied('/api/knowledge', { action: 'set', id: 999, off: true }, undefined, 404);
});

test('비서 · 조회 도구로 지식을 찾고 읽는다. 바꾸지는 못하고, 다른 사람의 지식은 보이지 않는다', async (t) => {
  const s = await setup(t);
  await s.done('봄 축제 홍보 문구', festival);
  const found = await s.tool('duet', 'ieum_read', { scope: 'knowledge', action: 'search', query: '축제 일정' });
  assert.equal(found.results[0].title, '봄 축제 홍보 문구');
  assert.equal(found.results[0].part, '일정');
  const id = found.results[0].id;
  const read = await s.tool('muse', 'ieum_read', { scope: 'knowledge', action: 'get', id });
  assert.equal(read.text, festival);
  assert.equal(read.title, '봄 축제 홍보 문구');
  const part = await s.tool('muse', 'ieum_read', { scope: 'knowledge', action: 'get', id, offset: 2, limit: 5 });
  assert.equal(part.text, festival.slice(2, 7));
  assert.equal(part.more, true);
  const listed = await s.tool('pickle', 'ieum_read', { scope: 'knowledge', action: 'list' });
  assert.deepEqual(listed.notes.map((n) => n.title), ['봄 축제 홍보 문구']);
  for (const bad of [{ action: 'search' }, { action: 'get' }, { action: 'get', id: 999 }, { action: 'next' }, { action: 'search', query: '축제', id: 1 }])
    await s.tool('duet', 'ieum_read', { scope: 'knowledge', ...bad }, true);
  // 다른 계정
  assert.deepEqual((await s.know({ action: 'list' }, account(other))).notes, []);
  await s.f.denied('/api/knowledge', { action: 'get', id }, account(other), 404);
  // 비서의 브라우저 화면에서는 지식 창고를 열지 못한다.
  const pickle = await worker.fetch(new Request(origin + '/role-api/knowledge', { method: 'POST', headers: { ...(await s.f.browser('pickle')), Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'list' }) }), s.f.env);
  assert.ok([403, 404].includes(pickle.status), String(pickle.status));
  assert.equal('knowledge' in (await (await worker.fetch(new Request(origin + '/role-api/state', { headers: await s.f.browser('pickle') }), s.f.env)).json()), false);
});

test('표가 아직 없는 협업실 · 지식 창고가 비어 보일 뿐 업무는 그대로 돌아간다', async (t) => {
  const s = await setup(t);
  s.f.sql.exec('DROP TABLE ieum_knowledge_use');
  s.f.sql.exec('DROP TABLE ieum_knowledge');
  const job = await s.make({ title: '가을 축제 홍보 문구 만들기' });
  const seen = await s.tool('duet', 'ieum_get', { id: job.id });
  assert.equal(seen.id, job.id);
  assert.equal('knowledge' in seen, false);
  assert.deepEqual(await s.know({ action: 'summary' }), { summary: { count: 0, used: 0, points: 0 } });
  assert.deepEqual(await s.know({ action: 'list' }), { summary: { count: 0, used: 0, points: 0 }, notes: [] });
});
