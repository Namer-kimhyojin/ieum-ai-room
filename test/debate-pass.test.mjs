// 토론 · 라운드별 답변 패스(관리자 넘기기·비서 패스 허용)와 비서의 토론 자료 등록.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './project-fixture.mjs';

const base = { action: 'create', consent: true, title: '주제', goal: '목표', participants: ['pickle', 'duet', 'dots'], mode: 'free', rounds: 2 };
const call = (id, version, extra) => ({ id, version, request_id: crypto.randomUUID(), ...extra });

test('토론 패스 · 관리자는 현재 차례를 넘기고, 허용된 비서만 스스로 넘긴다', async (t) => {
  const f = fixture(t);
  const duet = await f.browser('duet'), dots = await f.browser('dots');
  let d = await f.api('/api/debate', { ...base, request_id: crypto.randomUUID(), pass_allowed: ['dots'] });
  d = d.room || d;
  assert.deepEqual(d.pass_allowed, ['dots']);
  assert.equal(d.turn, 'duet');
  // 관리자가 듀엣 차례를 넘긴다 → 닷츠 차례.
  d = await f.api('/api/debate', call(d.id, d.version, { action: 'pass', target: 'duet' }));
  assert.equal(d.turn, 'dots');
  assert.match(d.messages.at(-1).text, /^\(패스\) 사용자가 이번 차례를 넘겼습니다/);
  assert.equal(d.messages.at(-1).role, 'duet');
  // 차례가 아닌 비서는 넘길 수 없다.
  await f.denied('/api/debate', call(d.id, d.version, { action: 'pass', target: 'duet' }), undefined, 400);
  // 허용된 닷츠는 스스로 넘긴다 → 2회차 듀엣.
  const g = await f.api('/role-api/debate', { action: 'get', id: d.id }, dots);
  assert.match(g.guide, /action=pass/);
  d = await f.api('/role-api/debate', call(d.id, d.version, { action: 'pass', text: '수치 검증할 자료가 아직 없습니다.' }), dots);
  d = d.room || d;
  assert.equal(d.round, 2);
  assert.equal(d.turn, 'duet');
  // 허용되지 않은 듀엣은 거절, 관리자가 허용하면 넘길 수 있다.
  assert.match(await f.denied('/role-api/debate', call(d.id, d.version, { action: 'pass' }), duet, 400), /허용하지 않았습니다/);
  d = await f.api('/api/debate', call(d.id, d.version, { action: 'pass_set', target: 'duet', allowed: true }));
  assert.deepEqual(d.pass_allowed, ['duet', 'dots']);
  d = await f.api('/role-api/debate', call(d.id, d.version, { action: 'pass' }), duet);
  d = d.room || d;
  assert.equal(d.turn, 'dots');
  assert.equal(d.messages.filter((m) => m.pass).length, 3);
});

test('토론 자료 · 참여 비서는 본문·작은 파일을 등록하고 모두가 확인한다(비서당 5건)', async (t) => {
  const f = fixture(t);
  const dots = await f.browser('dots'), duet = await f.browser('duet'), muse = await f.browser('muse');
  let d = await f.api('/api/debate', { ...base, request_id: crypto.randomUUID() });
  d = d.room || d;
  const added = await f.api('/role-api/debate', { action: 'file_add', id: d.id, name: '비용 비교.md', content: '| 안 | 비용 |\n|---|---|\n| 평일 | 30만 원 |' }, dots);
  assert.equal(added.file.added_by, 'dots');
  assert.equal(added.file.read_args.action, 'file_text');
  // 다른 참여자와 관리자가 목록과 본문을 본다.
  const list = await f.api('/role-api/debate', { action: 'file_list', id: d.id }, duet);
  assert.equal(list.files[0].added_by, 'dots');
  const text = await f.api('/role-api/debate', { action: 'file_text', id: d.id, file_id: added.file.file_id }, duet);
  assert.match(text.text, /30만 원/);
  assert.equal((await f.api('/api/debate', { action: 'file_list', id: d.id })).files[0].added_by, 'dots');
  // 작은 파일(base64)도 된다.
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082', 'hex');
  const image = await f.api('/role-api/debate', { action: 'file_add', id: d.id, name: '표.png', data: png.toString('base64') }, duet);
  assert.equal(image.file.read_args.action, 'file_image');
  // 잘못된 요청과 참여하지 않은 비서는 거절.
  await f.denied('/role-api/debate', { action: 'file_add', id: d.id, name: '빈.md', content: '내용', data: 'AA==' }, dots, 400);
  await f.denied('/role-api/debate', { action: 'file_add', id: d.id, name: '확장자없음', content: '내용' }, dots, 400);
  await f.denied('/role-api/debate', { action: 'file_add', id: d.id, name: '남.md', content: '내용' }, muse, 404);
  for (let i = 1; i < 5; i++) await f.api('/role-api/debate', { action: 'file_add', id: d.id, name: '자료' + i + '.md', content: '내용 ' + i }, dots);
  assert.match(await f.denied('/role-api/debate', { action: 'file_add', id: d.id, name: '자료6.md', content: '내용' }, dots, 409), /5건까지/);
});
