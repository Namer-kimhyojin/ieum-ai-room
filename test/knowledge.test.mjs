// 지식 창고(서버): 끝난 업무의 최종 보고와 내가 고른 옵시디언 글을 쌓고, 새 업무에 가까운 글을 붙인다. 규칙은 worker/knowledge.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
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
  // 끝낸 뒤 결과물 선반에서 지식 창고로 넘긴 업무
  const kept = async (title, final) => {
    const job = await done(title, final);
    await know({ action: 'keep', jobs: [job.id] });
    return job;
  };
  const state = async (headers = account(owner)) => (await worker.fetch(new Request(origin + '/api/state', { headers }), f.env)).json();
  return { f, tool, make, know, done, kept, state };
}

test('넘기기 · 끝난 업무는 저절로 쌓이지 않고, 결과물 선반에서 넘긴 것만 지식이 된다', async (t) => {
  const s = await setup(t);
  assert.deepEqual((await s.know({ action: 'list' })).summary, { count: 0, used: 0, points: 0 });
  const job = await s.done('봄 축제 홍보 문구', festival), other = await s.done('이차전지 현황', battery);
  const open = await s.make({ title: '아직 안 끝난 업무' });
  assert.deepEqual(await s.know({ action: 'summary' }), { summary: { count: 0, used: 0, points: 0 } }, '끝났다고 저절로 들어가지 않는다');
  assert.deepEqual((await s.know({ action: 'list' })).notes, []);
  // 넘기기: 고른 업무의 최종 보고가 지식 창고에 들어간다.
  assert.deepEqual(await s.know({ action: 'keep', jobs: [job.id] }), { kept: 1, closed: [job.id], summary: { count: 1, used: 0, points: 10 } });
  const got = await s.know({ action: 'list' });
  assert.equal(got.notes.length, 1);
  assert.deepEqual(got.gone, []);
  const [note] = got.notes;
  assert.deepEqual({ source: note.source, ref: note.ref, title: note.title, off: note.off, used: note.used }, { source: 'job', ref: String(job.id), title: '봄 축제 홍보 문구', off: false, used: 0 });
  assert.equal('body' in note, false, '목록에는 본문을 싣지 않는다');
  assert.equal((await s.know({ action: 'get', id: note.id })).text, festival);
  // 다시 넘겨도 두 번 쌓이지 않고, 끝나지 않은 업무나 없는 업무는 넘어가지 않는다.
  assert.equal((await s.know({ action: 'keep', jobs: [job.id, open.id, 999] })).kept, 1);
  assert.equal((await s.know({ action: 'list' })).notes.length, 1);
  await s.f.denied('/api/knowledge', { action: 'keep', jobs: [] }, undefined, 400);
  await s.f.denied('/api/knowledge', { action: 'keep', jobs: Array.from({ length: 51 }, (_, i) => i + 1) }, undefined, 400);
  // 여럿을 한 번에 넘긴다.
  assert.equal((await s.know({ action: 'keep', jobs: [job.id, other.id] })).summary.count, 2);
  // 자주 읽는 화면 상태(state)에는 싣지 않는다.
  assert.equal('knowledge' in (await s.state()), false);
});

// 지식 노트: 요청 사항이 ‘지식 노트 규칙’으로 시작하는 업무(shared/vault-note.js). 쌓으려고 쓴 글이라 넘기지 않아도 들어간다
const noteRule = '지식 노트 규칙 (ieum_knowledge)\n- 담당 비서: 맡은 영역만 조사해 글 하나를 씁니다.';
test('지식 노트 · 다 쓰면 저절로 지식 창고에 들어가고, 비서가 쓴 글까지 담긴다. 지우면 다시 들어오지 않는다', async (t) => {
  const s = await setup(t);
  const job = await s.make({ title: '지식 노트 · 지역 축제 지원 제도', directive: noteRule });
  assert.deepEqual((await s.know({ action: 'list' })).notes, [], '쓰는 중에는 들어가지 않는다');
  await s.tool('duet', 'ieum_submit', { id: job.id, text: '### 요약\n국비 공모는 3월에 열립니다.\n\n# 국비 지원 제도\n\n## 핵심 내용\n\n문화관광축제 공모는 해마다 3월에 접수합니다.' });
  await s.tool('pickle', 'ieum_finalize', { id: job.id, text: '국비 지원 제도 한 영역을 정리했습니다.\n분야: 지원사업' });
  const { notes, summary } = await s.know({ action: 'list' });
  assert.deepEqual(notes.map((n) => [n.title, n.from, n.off]), [['지식 노트 · 지역 축제 지원 제도', '업무 #' + job.id, false]]);
  assert.equal(summary.count, 1);
  const note = { body: (await s.know({ action: 'get', id: notes[0].id })).text };
  assert.match(note.body, /^국비 지원 제도 한 영역을 정리했습니다\./, '메인의 정리가 먼저 온다');
  assert.match(note.body, /## 듀엣의 글\n\n### 요약\n국비 공모는 3월에 열립니다\./, '비서가 쓴 글이 이어진다');
  assert.match(note.body, /문화관광축제 공모는 해마다 3월에 접수합니다/);
  // 비서가 찾을 때도 조사한 본문이 걸린다
  const found = await s.know({ action: 'search', query: '문화관광축제 공모 접수' });
  assert.equal(found.results[0]?.id, notes[0].id);
  // 보통 업무는 여전히 넘겨야 들어가고, 넘기면 최종 보고만 담긴다
  const plain = await s.done('봄 축제 홍보 문구', festival);
  assert.equal((await s.know({ action: 'list' })).notes.length, 1);
  await s.know({ action: 'keep', jobs: [plain.id] });
  const kept = (await s.know({ action: 'list' })).notes.find((n) => n.from === '업무 #' + plain.id);
  assert.equal((await s.know({ action: 'get', id: kept.id })).text, festival);
  // 지식 창고에서 지운 지식 노트는 저절로 되돌아오지 않는다. 되돌리면 선반을 거치지 않고 다시 들어온다
  await s.know({ action: 'remove', id: notes[0].id });
  assert.deepEqual((await s.know({ action: 'list' })).notes.map((n) => n.from), ['업무 #' + plain.id]);
  await s.know({ action: 'restore', job: job.id });
  assert.deepEqual((await s.know({ action: 'list' })).notes.map((n) => n.from).sort(), ['업무 #' + job.id, '업무 #' + plain.id].sort());
});

test('지우기 · 선반에서 지운 결과물은 지식이 되지 않고, 지식 창고에서 지운 글은 본문까지 사라지며, 되돌리면 선반으로 돌아온다', async (t) => {
  const s = await setup(t);
  const a = await s.done('봄 축제 홍보 문구', festival), b = await s.kept('이차전지 현황', battery);
  // 넘기지 않고 지우기
  assert.deepEqual(await s.know({ action: 'drop', job: a.id }), { closed: [a.id], summary: { count: 1, used: 0, points: 10 } });
  let got = await s.know({ action: 'list' });
  assert.deepEqual(got.notes.map((n) => n.ref), [String(b.id)]);
  assert.deepEqual(got.gone.map((g) => [g.job, g.title]), [[a.id, '봄 축제 홍보 문구']]);
  assert.equal((await s.know({ action: 'keep', jobs: [a.id] })).kept, 0, '지운 것은 되돌리기 전에는 넘어가지 않는다');
  assert.deepEqual((await s.know({ action: 'search', query: '축제 홍보' })).results, []);
  // 지식 창고에서 지우기: 업무에서 온 글도 지운다. 본문은 남기지 않는다.
  const note = got.notes[0];
  assert.deepEqual(await s.know({ action: 'remove', id: note.id }), { summary: { count: 0, used: 0, points: 0 } });
  got = await s.know({ action: 'list' });
  assert.deepEqual(got.notes, []);
  assert.deepEqual(got.gone.map((g) => g.job).sort(), [a.id, b.id].sort());
  await s.f.denied('/api/knowledge', { action: 'get', id: note.id }, undefined, 404);
  await s.f.denied('/api/knowledge', { action: 'set', id: note.id, off: false }, undefined, 404);
  assert.deepEqual((await s.know({ action: 'search', query: '이차전지 양극재' })).results, []);
  const made = await s.make({ title: '이차전지 양극재 기업 조사', source: '양극재 생산 기업' });
  assert.equal('knowledge' in (await s.tool('duet', 'ieum_get', { id: made.id })), false, '지운 글은 새 업무에 붙지 않는다');
  // 되돌리기: 선반으로 돌아와 다시 넘길 수 있다.
  assert.deepEqual(await s.know({ action: 'restore', job: b.id }), { summary: { count: 0, used: 0, points: 0 } });
  got = await s.know({ action: 'list' });
  assert.deepEqual(got.gone.map((g) => g.job), [a.id]);
  assert.equal((await s.know({ action: 'keep', jobs: [b.id] })).kept, 1);
  assert.equal((await s.know({ action: 'get', id: (await s.know({ action: 'list' })).notes[0].id })).text, battery);
  await s.f.denied('/api/knowledge', { action: 'drop', job: 999 }, undefined, 404);
  await s.f.denied('/api/knowledge', { action: 'restore', job: 999 }, undefined, 404);
});

test('정리 · 여러 건을 한꺼번에 지울 수 있다. 선반에서는 끝난 업무만, 지식 창고에서는 있는 글만 센다', async (t) => {
  const s = await setup(t);
  const a = await s.done('봄 축제 안내문', '4월 5일 시청 광장에서 봄 축제를 엽니다. 무대는 오후 2시에 시작합니다.');
  const b = await s.done('여름 캠프 모집 글', '7월 20일부터 사흘 동안 여름 캠프를 엽니다. 모집은 6월 말까지입니다.');
  const open = await s.make({ title: '아직 하는 일' });
  assert.deepEqual(await s.know({ action: 'drop', jobs: [a.id, b.id, open.id, 999] }), { dropped: 2, closed: [a.id, b.id], summary: { count: 0, used: 0, points: 0 } }, '끝난 업무 두 건만 지운다');
  assert.deepEqual((await s.know({ action: 'list' })).gone.map((g) => g.job).sort(), [a.id, b.id].sort());
  for (const bad of [{ jobs: [] }, { jobs: Array.from({ length: 51 }, (_, i) => i + 1) }, { jobs: [a.id], job: a.id }, { jobs: ['1'] }])
    await s.f.denied('/api/knowledge', { action: 'drop', ...bad }, undefined, 400);
  await s.know({ action: 'restore', job: a.id });
  await s.know({ action: 'restore', job: b.id });
  await s.know({ action: 'keep', jobs: [a.id, b.id] });
  await s.know({ action: 'import', consent: true, notes: [{ path: '메모/행사 장소.md', text: '시청 광장은 오후 1시부터 쓸 수 있습니다. 전기는 무대 뒤에서 끌어 옵니다.' }] });
  const ids = (await s.know({ action: 'list' })).notes.map((n) => n.id);
  assert.equal(ids.length, 3);
  assert.deepEqual(await s.know({ action: 'remove', ids: [...ids, 9999] }), { removed: 3, summary: { count: 0, used: 0, points: 0 } });
  const after = await s.know({ action: 'list' });
  assert.deepEqual(after.notes, []);
  assert.deepEqual(after.gone.map((g) => g.job).sort(), [a.id, b.id].sort(), '업무에서 온 글은 선반으로 돌아가지 않고 지운 결과물에 남는다');
  for (const bad of [{ ids: [] }, { ids: Array.from({ length: 51 }, (_, i) => i + 1) }, { ids: [1], id: 1 }, { ids: [0] }])
    await s.f.denied('/api/knowledge', { action: 'remove', ...bad }, undefined, 400);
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
  await s.kept('봄 축제 홍보 문구', festival);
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
  await s.kept('봄 축제 홍보 문구', festival);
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

test('끄기 · 쓰지 않기로 한 글은 찾기와 새 업무에서 빠지고, 다시 켤 수 있다', async (t) => {
  const s = await setup(t);
  await s.kept('봄 축제 홍보 문구', festival);
  await s.know({ action: 'import', consent: true, notes: [{ path: '이차전지.md', text: battery }] });
  const list = (await s.know({ action: 'list' })).notes, job = list.find((n) => n.source === 'job'), vault = list.find((n) => n.source === 'vault');
  assert.deepEqual((await s.know({ action: 'set', id: job.id, off: true })).summary, { count: 1, used: 0, points: 10 });
  assert.deepEqual((await s.know({ action: 'search', query: '축제 홍보' })).results, []);
  const made = await s.make({ title: '가을 축제 홍보 문구 만들기', source: '홍보 문구 세 가지' });
  assert.equal('knowledge' in (await s.tool('duet', 'ieum_get', { id: made.id })), false);
  // 끈 글은 목록에 남아 다시 켤 수 있다.
  assert.equal((await s.know({ action: 'list' })).notes.find((n) => n.id === job.id).off, true);
  assert.deepEqual((await s.know({ action: 'remove', id: vault.id })).summary, { count: 0, used: 0, points: 0 });
  assert.equal((await s.know({ action: 'set', id: job.id, off: false })).summary.count, 1);
  await s.f.denied('/api/knowledge', { action: 'set', id: 999, off: true }, undefined, 404);
});

test('비서 · 조회 도구로 지식을 찾고 읽는다. 바꾸지는 못하고, 다른 사람의 지식은 보이지 않는다', async (t) => {
  const s = await setup(t);
  await s.kept('봄 축제 홍보 문구', festival);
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
  assert.deepEqual(await s.know({ action: 'list' }), { summary: { count: 0, used: 0, points: 0 }, notes: [], gone: [] });
  assert.deepEqual((await s.state()).shelf, { kept: [], gone: [] }, '선반 표시도 비어 있을 뿐이다');
});

// ── 한 흐름으로: 끝난 의논, 선반 표시, 완료 확정과 넘기기 ──
// 끝난 의논: 피클의 최종 보고가 저장된 의논(status 'final'). 실제 규칙(shared/debate.js)으로 끝까지 진행한 방을 표에 넣는다.
const talkRules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
const talkReport = { summary: '평일 저녁과 토요일 오후를 견줬습니다.', agreement: '직장인이 오기 쉬워야 합니다.', dissent: '학생은 평일이 낫다는 의견이 있었습니다.', pending: '대관 가능한 날짜 확인', recommendation: '토요일 오후 2시에 열고, 먼저 대관을 확인합니다.' };
function talk(sql, title, { final = true, who = owner } = {}) {
  let d = talkRules.create('owner', { title, goal: '알맞은 때를 정하세요.', participants: ['pickle', 'duet', 'dots'], rounds: 1, mode: 'free', options: [] }, 1);
  if (final) {
    for (const role of ['duet', 'dots']) d = talkRules.apply(d, d.turn, { action: 'speak', text: role + '의 의견입니다.' }, 2 + d.messages.length);
    d = talkRules.apply(d, 'pickle', { action: 'conclude', ...talkReport }, 2 + d.messages.length);
  }
  return Number(sql.prepare('INSERT INTO ieum_debate(owner,participants,turn,status,version,body,request_id,updated) VALUES(?,?,?,?,1,?,?,?)')
    .run(who, JSON.stringify(d.participants), d.turn ?? null, d.status, JSON.stringify({ room: d }), 'talk-' + title, 1798000000).lastInsertRowid);
}

test('의논 · 끝난 의논의 결론도 지식 창고로 넘기고, 지우고, 되돌린다. 끝나지 않은 의논과 남의 의논은 넘어가지 않는다', async (t) => {
  const s = await setup(t);
  const done = talk(s.f.sql, '봄 행사 날짜'), open = talk(s.f.sql, '아직 의논 중', { final: false }), theirs = talk(s.f.sql, '남의 의논', { who: other });
  // 목록: 끝난 의논에는 결론 한 줄이 실린다(결과물 선반에 보일 글)
  const rooms = (await s.f.api('/api/debate', { action: 'list' })).rooms;
  assert.equal(rooms.find((r) => r.id === done).result, talkReport.recommendation);
  assert.equal('result' in rooms.find((r) => r.id === open), false, '끝나지 않은 의논에는 없다');
  // 넘기기
  assert.deepEqual(await s.know({ action: 'keep', rooms: [done, open, theirs, 999] }), { kept: 1, summary: { count: 1, used: 0, points: 10 } });
  let got = await s.know({ action: 'list' });
  assert.deepEqual(got.notes.map((n) => [n.source, n.ref, n.title, n.from]), [['debate', String(done), '봄 행사 날짜', '의논 #' + done]]);
  const text = (await s.know({ action: 'get', id: got.notes[0].id })).text;
  assert.match(text, /^## 추천안과 다음 조치\n\n토요일 오후 2시에 열고, 먼저 대관을 확인합니다\.\n\n## 토론 요약\n\n평일 저녁과 토요일 오후를 견줬습니다\./, '추천안이 먼저 오고 다섯 칸이 제목과 함께 담긴다');
  assert.match(text, /## 반대·소수 의견\n\n학생은 평일이 낫다는 의견이 있었습니다\./);
  assert.equal((await s.know({ action: 'keep', rooms: [done] })).summary.count, 1, '다시 넘겨도 두 번 쌓이지 않는다');
  // 비서가 찾을 때도 걸린다
  assert.equal((await s.know({ action: 'search', query: '토요일 오후 대관' })).results[0]?.from, '의논 #' + done);
  // 업무와 함께 넘긴다
  const job = await s.done('봄 축제 홍보 문구', festival);
  assert.equal((await s.know({ action: 'keep', jobs: [job.id], rooms: [done] })).kept, 2);
  // 지식 창고에서 지우면 본문 없이 자리만 남아 선반으로 돌아가지 않는다
  assert.deepEqual(await s.know({ action: 'remove', id: got.notes[0].id }), { summary: { count: 1, used: 0, points: 10 } });
  got = await s.know({ action: 'list' });
  assert.deepEqual(got.gone.map((g) => [g.room, g.title]), [[done, '봄 행사 날짜']]);
  assert.equal((await s.know({ action: 'keep', rooms: [done] })).kept, 0, '지운 것은 되돌리기 전에는 넘어가지 않는다');
  // 되돌리고, 넘기지 않고 지우기(하나씩·여럿)
  assert.deepEqual(await s.know({ action: 'restore', room: done }), { summary: { count: 1, used: 0, points: 10 } });
  assert.deepEqual((await s.know({ action: 'list' })).gone, []);
  await s.know({ action: 'drop', room: done });
  assert.deepEqual((await s.know({ action: 'list' })).gone.map((g) => g.room), [done]);
  await s.know({ action: 'restore', room: done });
  const two = await s.done('이차전지 현황', battery);
  assert.deepEqual(await s.know({ action: 'drop', jobs: [two.id], rooms: [done, open] }), { dropped: 2, closed: [two.id], summary: { count: 1, used: 0, points: 10 } }, '끝난 업무와 끝난 의논만 지운다');
  for (const [bad, status] of [[{ action: 'keep' }, 400], [{ action: 'keep', rooms: [] }, 400], [{ action: 'keep', rooms: ['1'] }, 400], [{ action: 'drop', room: open }, 404], [{ action: 'drop', room: theirs }, 404],
    [{ action: 'drop', job: two.id, room: done }, 400], [{ action: 'restore', room: 999 }, 404], [{ action: 'restore' }, 400]])
    await s.f.denied('/api/knowledge', bad, undefined, status);
  // 다른 계정에는 보이지 않는다
  assert.deepEqual((await s.know({ action: 'list' }, account(other))).notes, []);
});

test('선반 표시 · 화면 상태(state)에는 넘긴 것과 지운 것의 번호만 싣고, 본문과 점수는 싣지 않는다', async (t) => {
  const s = await setup(t);
  const a = await s.done('봄 축제 홍보 문구', festival), b = await s.done('이차전지 현황', battery), c = await s.done('아직 선반에 있는 일', '보고');
  const room = talk(s.f.sql, '봄 행사 날짜'), left = talk(s.f.sql, '넘기지 않은 의논');
  assert.deepEqual((await s.state()).shelf, { kept: [], gone: [] });
  await s.know({ action: 'keep', jobs: [a.id], rooms: [room] });
  await s.know({ action: 'drop', job: b.id });
  await s.know({ action: 'import', consent: true, notes: [{ path: '메모/행사 장소.md', text: '시청 광장' }] });
  const { shelf } = await s.state();
  assert.deepEqual({ kept: [...shelf.kept].sort(), gone: shelf.gone }, { kept: ['job-' + a.id, 'room-' + room], gone: ['job-' + b.id] }, '옵시디언에서 읽어 온 글은 선반과 상관없다');
  assert.equal(JSON.stringify(shelf).includes(String(c.id)) || JSON.stringify(shelf).includes('room-' + left), false);
  // 다른 계정과 비서에게는 싣지 않는다
  assert.deepEqual((await s.state(account(other))).shelf, { kept: [], gone: [] });
  assert.equal('shelf' in (await (await worker.fetch(new Request(origin + '/role-api/state', { headers: await s.f.browser('pickle') }), s.f.env)).json()), false);
});

test('완료 확정 · 넘기기를 함께 고르면 한 번에 지식 창고에 들어가고, 고르지 않으면 결과물 선반에 남는다', async (t) => {
  const s = await setup(t);
  const a = await s.done('봄 축제 홍보 문구', festival), b = await s.done('이차전지 현황', battery);
  const kept = await s.f.api('/api/review', { id: a.id, action: 'confirm', keep: true });
  assert.deepEqual([kept.ok, kept.id, kept.kept, typeof kept.closed_at], [true, a.id, 1, 'number']);
  const plain = await s.f.api('/api/review', { id: b.id, action: 'confirm' });
  assert.deepEqual(Object.keys(plain).sort(), ['closed_at', 'id', 'ok'], '고르지 않으면 답이 예전과 같다');
  assert.deepEqual((await s.know({ action: 'list' })).notes.map((n) => n.ref), [String(a.id)]);
  assert.deepEqual((await s.state()).shelf, { kept: ['job-' + a.id], gone: [] });
  await s.f.denied('/api/review', { id: b.id, action: 'confirm', keep: 'yes' }, undefined, 400);
  await s.f.denied('/api/review', { id: b.id, action: 'followup', keep: true, roles: ['duet'], feedback: '고쳐 주세요' }, undefined, 400);
  // 선반에서 지운 것을 완료 확정하며 넘기려 하면 되돌리기 전에는 넘어가지 않는다
  const c = await s.done('지운 일', '보고');
  await s.know({ action: 'drop', job: c.id });
  assert.equal((await s.f.api('/api/review', { id: c.id, action: 'confirm', keep: true })).kept, 0);
});
