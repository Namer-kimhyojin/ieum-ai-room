// 옵시디언으로 보내기(서버): 화면에 없는 것(정리한 문서의 원문, 파일 이름, 올린 글)만 소유자에게 준다. 규칙은 worker/vault.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, origin, other, owner, worker } from './project-fixture.mjs';

const text = '# 강연 정리\n\n| 항목 | 값 |\n| --- | --- |\n| 정원 | **40명** |\n\n- 접수 링크 확인 필요';
async function setup(t) {
  const f = fixture(t), keys = {};
  for (const role of ['duet', 'muse', 'pickle']) keys[role] = (await f.api('/api/key', { role })).key;
  const tool = (role, name, args) => f.client(role, '/bridge', name, { Authorization: 'Bearer ' + keys[role] })(args);
  const make = (changes = {}) => f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '시민 강연 정리', source: '12월 20일', roles: ['duet'], ...changes });
  const vault = async (...ids) => (await f.api('/api/vault', { ids })).items;
  return { f, tool, make, vault };
}
// 뮤즈가 결과 문서를 정리한 업무
async function written(s, format = 'docx') {
  const job = await s.make({ report: { role: 'muse', format } });
  await s.tool('duet', 'ieum_submit', { id: job.id, text: '듀엣 결과' });
  const { deliverable } = await s.tool('muse', 'ieum_files', { op: 'submit', id: job.id, deliverable_id: s.f.sql.prepare('SELECT id FROM ieum_deliverable WHERE job_id=?').get(job.id).id, text });
  return { ...job, file_id: deliverable.file_id };
}

for (const format of ['docx', 'html', 'txt'])
  test('결과 문서 · ' + format + '로 만들어도 비서가 쓴 원문을 글자 그대로 남긴다', async (t) => {
    const s = await setup(t), job = await written(s, format);
    const [item] = await s.vault(job.id);
    assert.deepEqual(item.doc, { from: 'written', role: 'muse', file_id: job.file_id, text });
    // 비서가 자료실에서 읽는 글(파일에서 뽑은 글)은 예전과 같다.
    const read = await s.tool('pickle', 'ieum_files', { op: 'text', file_id: job.file_id });
    assert.match(read.text, /40명/);
    assert.equal('source' in read, false);
  });

test('지난 업무 · 원문을 남기기 전의 문서는 파일에서 뽑은 글을 주고, 뽑은 글도 없으면 파일 번호만 준다', async (t) => {
  const s = await setup(t), job = await written(s);
  const { object_key } = s.f.sql.prepare('SELECT object_key FROM ieum_file WHERE file_id=?').get(job.file_id);
  const kept = JSON.parse(s.f.objects.get(object_key + '.text').toString());
  delete kept.source;
  s.f.objects.set(object_key + '.text', Buffer.from(JSON.stringify(kept)));
  const [old] = await s.vault(job.id);
  assert.equal(old.doc.from, 'file');
  assert.match(old.doc.text, /40명/);
  s.f.objects.delete(object_key + '.text');
  assert.deepEqual((await s.vault(job.id))[0].doc, { from: 'none', role: 'muse', file_id: job.file_id });
});

test('피클이 쓴 문서는 최종 보고와 같은 글이라 따로 주지 않는다', async (t) => {
  const s = await setup(t), job = await s.make({ report: { role: 'pickle', format: 'docx' } });
  await s.tool('duet', 'ieum_submit', { id: job.id, text: '듀엣 결과' });
  await s.f.api('/api/final', { id: job.id, text: '최종 보고' });
  assert.ok(s.f.sql.prepare('SELECT final_file FROM ieum_job WHERE id=?').get(job.id).final_file, '파일은 만들어졌다');
  assert.equal((await s.vault(job.id))[0].doc, undefined);
});

test('피클이 쓴 문서에는 끝의 분야·꼬리표 줄이 들어가지 않고, 최종 보고에는 그대로 남는다', async (t) => {
  const s = await setup(t), job = await s.make({ report: { role: 'pickle', format: 'txt' } }), final = '### 결론\n좌석 40석\n분야: 행사·강연\n꼬리표: 강연, 좌석';
  await s.tool('duet', 'ieum_submit', { id: job.id, text: '듀엣 결과' });
  await s.tool('pickle', 'ieum_finalize', { id: job.id, text: final });
  const row = s.f.sql.prepare('SELECT final,final_file FROM ieum_job WHERE id=?').get(job.id);
  assert.equal(row.final, final);
  const read = await s.tool('pickle', 'ieum_files', { op: 'text', file_id: row.final_file });
  assert.match(read.text, /좌석 40석/);
  assert.doesNotMatch(read.text, /분야:|꼬리표:/);
});

test('파일 이름 · 마지막 판만 주고, 관리자만 보는 파일은 이름도 주지 않는다', async (t) => {
  const s = await setup(t), job = await s.make();
  const put = (name, roles, more = {}) => s.f.api('/api/files', { op: 'write', id: job.id, name, kind: 'source', roles, text: '# 자료 ' + name, ...more });
  const one = await put('일정.md', ['duet']);
  const two = await put('일정.md', ['duet'], { previous_id: one.file.file_id });
  await put('급여 협의.md', []);
  const [item] = await s.vault(job.id);
  assert.deepEqual(item.files, [{ file_id: two.file.file_id, name: '일정.md' }]);
  assert.doesNotMatch(JSON.stringify(item), /급여/);
});

test('소유자만 · 비서와 다른 사람은 받지 못하고, 없는 번호는 빼며, 한 번에 열 건까지다', async (t) => {
  const s = await setup(t), job = await s.make();
  assert.deepEqual((await s.vault(job.id, 999)).map((x) => x.id), [job.id]);
  assert.deepEqual((await s.f.api('/api/vault', { ids: [job.id] }, account(other))).items, []);
  for (const ids of [undefined, [], ['1'], [1, 1], [0], Array.from({ length: 11 }, (_, i) => i + 1)]) await s.f.denied('/api/vault', { ids }, undefined, 400);
  const pickle = await worker.fetch(new Request(origin + '/role-api/vault', { method: 'POST', headers: { ...(await s.f.browser('pickle')), Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [job.id] }) }), s.f.env);
  assert.ok([403, 404].includes(pickle.status), String(pickle.status));
});

test('분야 · 내가 고른 분야를 남기고, 비우면 지우며, 다른 사람과 비서는 바꾸지 못한다', async (t) => {
  const s = await setup(t), job = await s.make(), set = (id, name, headers) => s.f.api('/api/vault', { field: { id, name } }, headers);
  assert.deepEqual(await set(job.id, ' 지역·정책 '), { note_fields: { [job.id]: '지역·정책' } });
  assert.deepEqual((await set(job.id, '행사·강연')).note_fields, { [job.id]: '행사·강연' });
  const state = async (headers) => (await (await worker.fetch(new Request(origin + '/api/state', { headers }), s.f.env)).json());
  assert.deepEqual((await state(account(owner))).note_fields, { [job.id]: '행사·강연' });
  const seen = await (await worker.fetch(new Request(origin + '/role-api/state', { headers: await s.f.browser('pickle') }), s.f.env)).json();
  assert.ok(seen.jobs);
  assert.equal('note_fields' in seen, false, '비서에게는 주지 않는다');
  for (const name of ['가/나', '[[가]]', '가'.repeat(21), 'a.b', "a'b", '가\n나', 3]) await s.f.denied('/api/vault', { field: { id: job.id, name } }, undefined, 400);
  await s.f.denied('/api/vault', { field: { id: 999, name: '가' } }, undefined, 404);
  await s.f.denied('/api/vault', { field: { id: job.id, name: '가' } }, account(other), 404);
  assert.deepEqual((await set(job.id, '')).note_fields, {});
  // 표를 만들기 전의 협업실에서도 화면은 열린다
  s.f.sql.exec('DROP TABLE ieum_note_field');
  assert.deepEqual((await state(account(owner))).note_fields, {});
});

test('콘텐츠 · 올릴 글을 채널마다 주고, 올라간 채널을 표시한다', async (t) => {
  const s = await setup(t), job = await s.make();
  const { sql } = s.f, owner = 'test-owner';
  sql.prepare("INSERT INTO ieum_content(id,owner,request_id,job_id,title,body,created_at) VALUES(1,?,'c1',?,'식빵','{}',1)").run(owner, job.id);
  sql.prepare(`INSERT INTO ieum_post(id,owner,content_id,author,status,texts,channels,created_at,updated_at) VALUES(1,?,1,'muse','review',?,?,1,1)`)
    .run(owner, JSON.stringify({ all: '식빵은 냉동', threads: '식빵 한 줄' }), JSON.stringify(['instagram', 'threads']));
  assert.deepEqual((await s.vault(job.id))[0].posts, [{ name: '인스타그램', text: '식빵은 냉동', done: false }, { name: '쓰레드', text: '식빵 한 줄', done: false }]);
  sql.prepare("INSERT INTO ieum_post_target(post_id,channel,owner,status) VALUES(1,'threads',?,'done')").run(owner);
  assert.deepEqual((await s.vault(job.id))[0].posts.map((p) => p.done), [false, true]);
  sql.exec("UPDATE ieum_post SET status='cancelled'; DELETE FROM ieum_post_target");
  assert.equal((await s.vault(job.id))[0].posts, undefined, '버린 글은 보내지 않는다');
});
