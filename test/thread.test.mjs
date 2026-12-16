// Real Worker transport with an in-memory board; no real OAuth accounts or webhooks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, other, owner } from './project-fixture.mjs';
const list = (scope, id) => ({ scope, id, action: 'list' });
const post = (ref, text, changes = {}) => ({
  ...ref,
  action: 'post',
  text,
  request_id: crypto.randomUUID(),
  ...changes,
});
const resolve = (ref, comment_id) => ({ ...ref, action: 'resolve', comment_id });
async function staff(t) {
  const f = fixture(t);
  const admin = (a) => f.api('/api/thread', a);
  const agent = async (role) => {
    const { key } = await f.api('/api/key', { role });
    return f.client(role, '/bridge', 'ieum_thread', { Authorization: 'Bearer ' + key });
  };
  const job = async (roles, workflow = 'parallel') =>
    list(
      'job',
      (
        await f.api('/api/jobs', {
          request_id: crypto.randomUUID(),
          title: '교육 자료 검토',
          source: '비공개 업무 원문',
          roles,
          workflow,
        })
      ).id,
    );
  const debate = async (participants) =>
    f.api('/api/debate', {
      action: 'create',
      request_id: crypto.randomUUID(),
      consent: true,
      title: '가상 토론',
      goal: '열람 대상 검증',
      participants,
    });
  const dots = f.client('dots', '/mcp', 'ieum_thread_dots', account(owner));
  return { f, admin, agent, job, debate, dots };
}

test('댓글 · 역할별 공개 범위, 지목과 답글, 처리 권한, 재전송, 중복 제출 방지', async (t) => {
  const { f, admin, agent, job, dots } = await staff(t);
  const duet = await agent('duet'),
    pickle = await agent('pickle'),
    muse = await agent('muse');
  const ref = await job(['duet', 'dots']);
  const request = post(ref, '교육 자료를 비교해 주세요.', { target: 'duet' });
  const [first, again] = await Promise.all([admin(request), admin(request)]);
  assert.equal(first.saved, true);
  assert.equal(first.comment_id, again.comment_id);
  assert.deepEqual(first.targets, ['pickle', 'duet', 'dots']);
  assert.equal(first.comments.length, 1);
  assert.doesNotMatch(JSON.stringify(first), /비공개 업무 원문|request_id|test-owner|audience/);
  const read = await duet(ref);
  assert.equal(read.comments[0].text, request.text);
  assert.equal(read.comments[0].can_resolve, true);
  assert.equal((await dots(ref)).comments[0].can_resolve, false);
  assert.equal((await pickle(ref)).comments.length, 1);
  await muse(ref, true);
  await f.denied('/api/thread', { ...request, text: '다른 댓글' }, account(owner), 409);
  await f.denied('/api/thread', { ...request, target: 'dots' }, account(owner), 409);
  await f.denied('/api/thread', ref, account(other));
  await f.denied('/api/thread', post(ref, '부적절한 지목', { target: 'muse' }));
  const reply = post(ref, '자료를 비교했습니다.', { target: 'owner', reply_to: first.comment_id });
  const receipt = await duet(reply);
  assert.equal(receipt.comments[1].author, 'duet');
  assert.equal(receipt.comments[1].reply_to, first.comment_id);
  assert.equal((await duet(reply)).comment_id, receipt.comment_id);
  assert.equal(receipt.comments[0].resolved_at, null);
  const done = resolve(ref, first.comment_id);
  await dots(done, true);
  await pickle(done, true);
  const closed = await duet(done);
  assert.equal(closed.comments[0].resolved_by, 'duet');
  assert.ok(closed.comments[0].resolved_at);
  assert.equal(closed.comments[0].can_resolve, false);
  assert.deepEqual((await admin(done)).comments, (await admin(ref)).comments);
  assert.equal((await admin(ref)).comments[0].resolved_by, 'duet');
  assert.equal((await admin(resolve(ref, receipt.comment_id))).comments[1].resolved_by, 'owner');
  assert.deepEqual((await f.api('/api/state')).jobs[0].results, { duet: null, dots: null });
});

test('댓글 · 순차 협업의 이후 단계와 반려로 권한이 사라진 역할에 이전 댓글을 노출하지 않는다', async (t) => {
  const { f, admin, agent, job, dots } = await staff(t);
  const duet = await agent('duet');
  const ref = await job(['duet', 'dots'], 'sequential');
  const early = await admin(post(ref, '1단계 공유 내용', { target: 'duet' }));
  assert.deepEqual(early.targets, ['pickle', 'duet']);
  await dots(ref, true);
  await duet(post(ref, '다음 단계 지목', { target: 'dots' }), true);
  await f.api('/api/result', {
    role: 'duet',
    id: ref.id,
    text: '내부 검토',
    handoff: '전달 사항',
    version: 1,
  });
  assert.deepEqual((await dots(ref)).comments, []);
  await dots(post(ref, '이전 댓글 참조', { reply_to: early.comment_id }), true);
  await duet(post(ref, '이전 답글 공개', { reply_to: early.comment_id, target: 'dots' }), true);
  await duet(post(ref, '같은 참여자에게만 보이는 답글', { reply_to: early.comment_id }));
  const second = await admin(post(ref, '2단계 검토', { target: 'dots' }));
  assert.equal(second.comments[0].reply_targets.includes('dots'), false);
  assert.deepEqual(
    (await dots(ref)).comments.map((c) => c.text),
    ['2단계 검토'],
  );
  await f.api('/api/flow', { action: 'return', id: ref.id, text: '1단계 보완', target: 'duet', version: 2 });
  await dots(ref, true);
  await dots(resolve(ref, second.comment_id), true);
  assert.equal((await duet(ref)).comments.length, 3);
  assert.deepEqual((await admin(ref)).targets, ['pickle', 'duet']);
});

test('댓글 · 토론과 동일한 번호의 업무를 분리하고 일시정지 및 중단 시 등록을 막는다', async (t) => {
  const { f, admin, agent, job, debate, dots } = await staff(t);
  const duet = await agent('duet');
  const ref = await job(['duet', 'dots']);
  const d = await debate(['pickle', 'duet']);
  assert.equal(d.id, ref.id);
  const thread = list('debate', d.id);
  const privateMessage = await admin(post(ref, '업무 내부 댓글'));
  await duet(post(thread, '교차 참조', { reply_to: privateMessage.comment_id }), true);
  await dots(thread, true);
  await duet(post(thread, '다른 역할 지목', { target: 'dots' }), true);
  const comment = await duet(post(thread, '참고용 의견', { target: 'pickle' }));
  const room = await f.api('/api/debate', { action: 'get', id: d.id });
  assert.equal(room.version, d.version);
  assert.deepEqual(room.messages, []);
  assert.equal(room.turn, 'duet');
  assert.deepEqual(room.votes, {});
  const control = (state, action) =>
    f.api('/api/debate', { action, id: d.id, version: state.version, request_id: crypto.randomUUID() });
  const paused = await control(d, 'pause');
  assert.equal((await admin(thread)).writable, false);
  await f.denied('/api/thread', post(thread, '일시정지 중'));
  await duet(resolve(thread, comment.comment_id), true);
  await duet(post(thread, '일시정지 중'), true);
  const resumed = await control(paused, 'resume');
  assert.equal((await admin(thread)).writable, true);
  await control(resumed, 'stop');
  assert.equal((await admin(thread)).writable, false);
  await f.denied('/api/thread', post(thread, '종료 후'));
  assert.deepEqual(
    (await admin(ref)).comments.map((c) => c.text),
    ['업무 내부 댓글'],
  );
});

test('댓글 · 뮤즈 승인 및 비서 브라우저 권한과 역할을 검증하고 최종 보고 후 쓰기를 막는다', async (t) => {
  const { f, admin, agent, job } = await staff(t);
  const ref = await job(['muse']);
  const muse = await agent('muse');
  const browser = await f.browser('muse');
  const draft = post(ref, '승인받은 문안', { target: 'owner' });
  await muse(draft, true);
  await muse({ ...draft, reviewed: false }, true);
  await muse({ ...draft, reviewed: 'true' }, true);
  await f.denied('/role-api/thread', draft, browser);
  assert.equal((await admin(ref)).comments.length, 0);
  const approved = { ...draft, reviewed: true };
  const saved = await f.api('/role-api/thread', approved, browser);
  assert.equal(saved.comment_id, (await muse(approved)).comment_id);
  assert.equal(saved.comments[0].author, 'muse');
  f.sql.prepare('UPDATE ieum_link SET browser_write=0 WHERE owner=? AND role=?').run(owner, 'muse');
  await f.denied('/role-api/thread', ref, browser);
  await f.denied('/role-api/thread', approved, browser);
  await f.api('/api/result', { role: 'muse', id: ref.id, text: '결과', reviewed: true });
  await f.api('/api/final', { id: ref.id, text: '최종 보고' });
  assert.equal((await admin(ref)).writable, false);
  await muse(post(ref, '새 댓글', { reviewed: true }), true);
  await f.denied('/api/thread', resolve(ref, saved.comment_id));
  assert.equal((await muse(approved)).comment_id, saved.comment_id);
});

test('댓글 · 잘못된 필드와 역할 위조, 잘못된 대상 번호, 100건 초과를 거부한다', async (t) => {
  const { f, admin, agent, job, dots } = await staff(t);
  const ref = await job(['dots', 'duet']);
  const duet = await agent('duet');
  const base = post(ref, '확인 요청');
  for (const a of [
    { ...ref, actor: 'owner' },
    { ...ref, author: 'pickle' },
    { ...ref, owner: 'x' },
    { ...ref, role: 'duet' },
    { ...ref, scope: 'other' },
    { ...ref, id: -1 },
    { ...ref, id: '1' },
    { ...ref, action: 'share' },
    { ...base, reviewed: true },
    { ...base, text: ' ' },
    { ...base, text: '가'.repeat(1001) },
    { ...base, reply_to: 0 },
    { ...base, request_id: '' },
    { ...base, target: 'dots' },
    { ...base, target: null },
    { ...base, target: 'ghost' },
    { ...base, comment_id: 3 },
    { ...ref, action: 'resolve', comment_id: 1, role: 'owner' },
  ])
    await dots(a, true);
  const first = await admin(base);
  await f.denied('/api/thread', resolve(ref, first.comment_id));
  const insert = f.sql.prepare(
    "INSERT INTO ieum_comment(owner,scope,item_id,author,audience,text,at,request_id) VALUES(?,'job',?,'owner',?,'가상 댓글',1,?)",
  );
  for (let i = 0; i < 98; i++)
    insert.run(owner, ref.id, JSON.stringify(['owner', 'pickle', 'dots', 'duet']), 'sample-' + i);
  const writes = await Promise.all([1, 2].map((i) => f.request('/api/thread', post(ref, '마지막 ' + i))));
  assert.deepEqual(writes.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await admin(base)).comment_id, first.comment_id);
  await duet(post(ref, '한도 초과'), true);
  assert.equal((await admin(ref)).comments.length, 100);
});

test('지목 · 통합 점검에서는 내 미해결 요청의 식별값만 받고 중지·처리·반려 뒤에는 제외한다', async (t) => {
  const { f, admin, job, debate } = await staff(t);
  const check = f.client('dots', '/mcp', 'ieum_checkin_dots', account(owner));
  const d = await debate(['pickle', 'duet', 'dots']);
  const debateRef = list('debate', d.id);
  const ordinary = await job(['dots']);
  const sequential = await job(['duet', 'dots'], 'sequential');
  const text = '이 문구는 알림 본문에 들어가면 안 됩니다.';
  const first = await admin(post(debateRef, text, { target: 'dots' }));
  await admin(post(debateRef, text, { target: 'duet' }));
  await admin(post(ordinary, text));
  const otherJob = await f.api(
    '/api/jobs',
    { roles: ['dots'], title: '별도 계정', request_id: crypto.randomUUID(), source: '다른 내용' },
    account(other),
  );
  await f.api('/api/thread', post(list('job', otherJob.id), text, { target: 'dots' }), account(other));
  const result = await check({});
  assert.deepEqual(result.mentions, [
    { scope: 'debate', id: d.id, ref: first.comment_id, target: 'dots', at: first.comments[0].at },
  ]);
  assert.ok(!JSON.stringify(result.mentions).includes(text));
  assert.ok(!result.items.some((i) => i.type === 'debate' && i.id === d.id));
  await f.api('/api/debate', {
    action: 'pause',
    id: d.id,
    version: d.version,
    request_id: crypto.randomUUID(),
  });
  assert.deepEqual((await check({})).mentions, []);
  const second = await admin(post(ordinary, text, { target: 'dots' }));
  assert.equal((await check({})).mentions[0].ref, second.comment_id);
  await admin(resolve(ordinary, second.comment_id));
  assert.deepEqual((await check({})).mentions, []);
  await f.api('/api/result', {
    role: 'duet',
    id: sequential.id,
    text: '내부 검토',
    handoff: '전달 사항',
    version: 1,
  });
  const third = await admin(post(sequential, text, { target: 'dots' }));
  assert.equal((await check({})).mentions[0].ref, third.comment_id);
  await f.api('/api/flow', {
    action: 'return',
    id: sequential.id,
    text: '1단계 보완',
    target: 'duet',
    version: 2,
  });
  assert.deepEqual((await check({})).mentions, []);
});

async function filesFor(t, workflow = 'parallel') {
  const { f, job } = await staff(t);
  const { id } = await job(['duet', 'dots'], workflow);
  const admin = (request) => f.api('/api/files', request);
  const dots = f.client('dots', '/mcp', 'ieum_read_dots', account(owner));
  const read = (file_id, offset = 0, limit = 196608) =>
    dots({ scope: 'job_files', action: 'file_read', file_id, offset, limit });
  const pending = async () =>
    (await f.api('/api/live', { action: 'overview' })).events
      .filter((e) => e.kind === 'file' && e.scope === 'job' && e.id === id && !e.done)
      .map(({ role, ref }) => [role, ref])
      .sort();
  const progress = (file_id, role = 'dots') =>
    f.sql
      .prepare('SELECT contiguous FROM ieum_file_read WHERE owner=? AND file_id=? AND role=?')
      .get(owner, file_id, role)?.contiguous;
  const upload = async (name, bytes, roles = ['dots']) => {
    const { upload_id, chunk_size } = await admin({
      id,
      name,
      size: bytes.length,
      roles,
      kind: 'source',
      op: 'begin',
    });
    for (let i = 0; i < bytes.length; i += chunk_size)
      await admin({
        op: 'chunk',
        upload_id,
        index: i / chunk_size,
        data: bytes.subarray(i, i + chunk_size).toString('base64'),
      });
    return (await admin({ op: 'finish', upload_id })).file.file_id;
  };
  return { f, id, admin, dots, read, pending, progress, upload };
}

test('파일 지목 · 소유자·역할별로 연속된 조각만 합치고 건너뛴 범위·재시도·링크는 완료로 오인하지 않는다', async (t) => {
  const { f, id, admin, read, pending, progress, upload } = await filesFor(t);
  const roles = ['duet', 'dots'];
  await admin({
    id,
    op: 'link',
    roles,
    drive_url: 'https://drive.google.com/file/d/example/view',
    name: '링크만',
  });
  assert.deepEqual(await pending(), []);
  const file_id = await upload('자료.zip', Buffer.alloc(40), roles);
  assert.deepEqual(await pending(), [
    ['dots', file_id],
    ['duet', file_id],
  ]);
  const wrongAccount = f.client('dots', '/mcp', 'ieum_files_dots', account(other));
  await wrongAccount({ op: 'read', file_id }, true);
  await admin({ op: 'read', file_id });
  assert.equal(progress(file_id), undefined);
  await read(file_id, 30, 10);
  assert.equal(progress(file_id), undefined);
  await read(file_id, 0, 10);
  await read(file_id, 11, 29);
  assert.equal(progress(file_id), 10);
  await read(file_id, 7, 15);
  assert.equal(progress(file_id), 22);
  await read(file_id, 0, 5);
  assert.equal(progress(file_id), 22);
  assert.deepEqual(await pending(), [
    ['dots', file_id],
    ['duet', file_id],
  ]);
  await read(file_id, 22);
  await read(file_id, 0, 5);
  assert.equal(progress(file_id), 40);
  assert.equal(progress(file_id, 'duet'), undefined);
  assert.deepEqual(await pending(), [['duet', file_id]]);
  await admin({ op: 'share', file_id, roles: ['dots'] });
  assert.deepEqual(await pending(), []);
  const duet = await f.browser('duet');
  await f.denied('/role-api/files', { op: 'read', file_id }, duet, 404);
  assert.equal(progress(file_id, 'duet'), undefined);
});

test('파일 지목 · 1 MiB 이하 이미지는 이미지 응답으로, 큰 이미지는 마지막 연속 조각까지 받아야 완료된다', async (t) => {
  const { dots, read, pending, progress, upload } = await filesFor(t);
  const small = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const first = await upload('작은.png', small);
  await read(first);
  assert.equal(progress(first), undefined);
  assert.deepEqual(await pending(), [['dots', first]]);
  await dots({ scope: 'job_files', action: 'file_image', file_id: first });
  assert.equal(progress(first), small.length);
  assert.deepEqual(await pending(), []);
  const large = Buffer.alloc(1024 * 1024 + 1);
  small.copy(large);
  const file_id = await upload('큰.png', large);
  await dots({ scope: 'job_files', action: 'file_image', file_id }, true);
  let offset = 0;
  while (offset !== null) {
    assert.deepEqual(await pending(), [['dots', file_id]]);
    const out = await read(file_id, offset);
    const previous = offset;
    offset = out.next_offset;
    assert.equal(progress(file_id), offset ?? large.length);
    assert.ok(offset === null || offset > previous);
  }
  assert.deepEqual(await pending(), []);
});

test('파일 지목 · 순차 단계 접근 시에만 표시하고 반려 즉시 진행 중인 조각 읽기를 차단한다', async (t) => {
  const { f, id, admin, dots, pending, progress } = await filesFor(t, 'sequential');
  const { file } = await admin({
    op: 'write',
    kind: 'source',
    roles: ['dots'],
    id,
    name: '자료.txt',
    text: '교육 자료 확인',
  });
  const params = { scope: 'job_files', file_id: file.file_id };
  assert.deepEqual(await pending(), []);
  await dots({ ...params, action: 'file_text' }, true);
  await f.api('/api/result', { role: 'duet', id, text: '이전 결과', handoff: '확인 사항', version: 1 });
  assert.deepEqual(await pending(), [['dots', file.file_id]]);
  await dots({ ...params, action: 'file_read', limit: 3 });
  await f.api('/api/flow', { action: 'return', id, text: '다시 확인', target: 'duet', version: 2 });
  assert.deepEqual(await pending(), []);
  await dots({ ...params, action: 'file_read', offset: 3 }, true);
  assert.equal(progress(file.file_id), 3);
  await f.api('/api/result', {
    role: 'duet',
    id,
    text: '다시 확인한 결과',
    handoff: '자료 확인',
    version: 3,
  });
  assert.deepEqual(await pending(), [['dots', file.file_id]]);
  await dots({ ...params, action: 'file_text' });
  assert.equal(progress(file.file_id), file.size);
  assert.deepEqual(await pending(), []);
});
