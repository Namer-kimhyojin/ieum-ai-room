import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { account, fixture, other, owner, sha, worker } from './project-fixture.mjs';

const options = ['아침 수업', '오후 수업'];
const ballot = { choice: 1, score: 4, text: '이동 시간을 고려했습니다.' };
const sample = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);
async function setup(t, config = {}) {
  const f = fixture(t);
  const create = (changes = {}, owner) =>
    f.api(
      '/api/debate',
      {
        action: 'create',
        consent: true,
        mode: 'pros',
        rounds: 1,
        title: '교육 시간',
        goal: '시간대 결정',
        participants: ['pickle', 'duet', 'dots'],
        options,
        request_id: crypto.randomUUID(),
        ...changes,
      },
      owner,
    );
  const { id } = await create(config);
  const admin = (args) => f.api('/api/debate', { id, ...args });
  const read = () => admin({ action: 'get' });
  const control = async (action) =>
    admin({ action, version: (await read()).version, request_id: crypto.randomUUID() });
  const { key } = await f.api('/api/key', { role: 'duet' });
  const headers = { Authorization: 'Bearer ' + key };
  const act = (name) => f.client('duet', '/bridge', name, headers);
  const debate = act('ieum_debate');
  const check = act('ieum_checkin');
  const queue = async () => (await check({})).duet_reviews;
  const brief = act('ieum_debate_brief');
  const speak = act('ieum_debate_speak');
  const put = async (name, bytes) => {
    const { upload_id } = await admin({
      action: 'file_begin',
      name,
      size: bytes.length,
      sha256: sha(bytes),
      consent: true,
    });
    await admin({ action: 'file_chunk', upload_id, index: 0, data: bytes.toString('base64') });
    return (await admin({ action: 'file_finish', upload_id })).file.file_id;
  };
  const vote = (args, ids = []) => ({ action: 'vote', ...args, ...ballot, reviewed_file_ids: ids });
  return { f, id, create, admin, read, control, headers, act, debate, queue, brief, speak, put, vote };
}

test('듀엣 · 발언 순서와 별개로 이미지와 본문을 확인한 뒤 원래 차례를 유지하고 한 번만 투표한다', async (t) => {
  const { f, id, read, put, headers, queue, debate, brief, vote } = await setup(t, { moderated: true });
  const img = await put('좌석.png', sample);
  const txt = await put('비공개 안내.txt', Buffer.from('비공개 본문'));
  const passive = await brief({ id });
  assert.equal(passive.speak_args, null);
  assert.deepEqual(passive.attachments, []);
  assert.equal(passive.vote_args, undefined);
  const initial = await queue();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].needs_vote, true);
  assert.deepEqual(initial[0].needs_review, [txt, img]);
  assert.doesNotMatch(JSON.stringify(initial), /비공개|좌석|아침 수업|vote-|object_key/);
  const status = await debate(initial[0].get_args);
  assert.match(status.vote_args.request_id, /^vote-/);
  assert.equal(status.speak_args, null);
  assert.equal((await read()).files[0].deliveries, undefined);
  await debate(vote(status.vote_args, [img, txt]), true);
  await debate({ action: 'file_text', id, file_id: txt });
  await debate({ action: 'file_read', id, file_id: img });
  assert.deepEqual((await queue())[0].needs_review, [img]);
  await debate(vote(status.vote_args, [img, txt]), true);
  const { result } = await f.api(
    '/bridge',
    {
      jsonrpc: '2.0',
      method: 'tools/call',
      id: 1,
      params: { name: 'ieum_debate_brief', arguments: initial[0].brief_args },
    },
    headers,
  );
  assert.deepEqual(result.content[1], {
    type: 'image',
    mimeType: 'image/png',
    data: sample.toString('base64'),
  });
  const r = JSON.parse(result.content[0].text);
  assert.equal(r.speak_args, null);
  assert.deepEqual(r.vote_args, status.vote_args);
  assert.deepEqual((await queue())[0].needs_review, []);
  for (const ids of [[txt], [txt, img, 123], [img, img], ['x', img], null])
    await debate(vote(r.vote_args, ids), true);
  const action = vote(r.vote_args, [img, txt]);
  const saved = await debate(action);
  assert.equal(saved.saved, true);
  assert.equal(saved.voted, true);
  assert.equal(saved.messages.length, 1);
  assert.equal(saved.turn, 'pickle');
  assert.equal(saved.spoken, 0);
  assert.equal(saved.votes.duet.text, ballot.text);
  assert.equal((await debate(action)).version, saved.version);
  await debate({ ...action, choice: 0 }, true);
  const second = await brief({ id, review: true });
  assert.equal(second.vote_args, null);
  assert.deepEqual(await queue(), []);
  await debate({ ...action, version: saved.version }, true);
  assert.equal((await read()).messages.length, 1);
});

for (const tool of ['ieum_debate', 'ieum_debate_speak']) {
  test(
    '듀엣 · ' + tool + '의 발언과 최초 투표를 같은 변경으로 저장하고 유실 응답을 확인한다',
    async (t) => {
      const { id, read, act, debate, brief, queue, put } = await setup(t);
      const file_id = await put('자료.txt', Buffer.from('시간표'));
      const r = await brief({ id, review: true });
      const send = act(tool);
      const args = {
        ...(tool === 'ieum_debate' ? { action: 'speak' } : {}),
        ...r.speak_args,
        text: '수업은 오후가 좋습니다.',
        ballot,
        reviewed_file_ids: [file_id],
      };
      for (const bad of [
        null,
        {},
        { ...ballot, score: 6 },
        { ...ballot, text: ' ' },
        { ...ballot, choice: 2 },
        { ...ballot, actor: 'owner' },
      ])
        await send({ ...args, ballot: bad }, true);
      await send({ ...args, text: '' }, true);
      await send({ ...args, reviewed_file_ids: [] }, true);
      assert.deepEqual((await read()).messages, []);
      const receipt = await send(args);
      assert.ok(receipt.saved && receipt.voted);
      assert.equal(receipt.version, r.room.version + 1);
      const current = await read();
      assert.deepEqual(
        current.messages.map((m) => m.kind),
        ['vote', 'speech'],
      );
      assert.equal(current.messages[1].id, receipt.message_id);
      assert.equal(current.turn, 'dots');
      const legacy = await debate({ ...args, action: 'speak' });
      assert.equal(legacy.voted, true);
      assert.equal(legacy.message_id, receipt.message_id);
      await send({ ...args, ballot: { ...ballot, score: 1 } }, true);
      const extra = await put('변경.txt', Buffer.from('변경 공지'));
      const [pending] = await queue();
      assert.deepEqual(pending.needs_review, [extra]);
      assert.equal(pending.needs_vote, false);
      const followup = await brief(pending.brief_args);
      assert.equal(followup.vote_args, null);
      assert.equal(followup.speak_args, null);
      assert.deepEqual(await queue(), []);
      assert.deepEqual((await read()).messages, current.messages);
    },
  );
}

test('듀엣 · 본문 일부와 마지막 부분만 읽고 중간을 생략한 요청은 거부한다', async (t) => {
  const { id, put, queue, debate, brief, vote } = await setup(t);
  const file_id = await put('긴 문서.txt', Buffer.from('소'.repeat(11999) + '💡' + '가'.repeat(12002)));
  const r = await brief({ id, review: true });
  assert.equal(r.attachments[0].next_offset, 12000);
  const tail = { ...r.attachments[0].continue_with, offset: 24000 };
  const send = vote(r.vote_args, [file_id]);
  await debate(tail);
  assert.deepEqual((await queue())[0].needs_review, [file_id]);
  await debate(send, true);
  await debate(r.attachments[0].continue_with);
  await debate(send, true);
  await debate(tail);
  assert.deepEqual((await queue())[0].needs_review, []);
  await debate({ ...tail, offset: 0, limit: 1 });
  assert.ok((await debate(send)).voted);
});

test('듀엣 · 링크, 누락된 원본, 공유 회수, 토론 중단과 다른 계정은 투표 자동화에서 보호한다', async (t) => {
  const { id, create, control, admin, queue, debate, brief, vote, read, put } = await setup(t, {
    moderated: true,
  });
  const otherAccount = await create({}, account(other));
  const notInvited = await create({ participants: ['pickle', 'dots'] });
  await create({ options: [] });
  for (const room of [otherAccount, notInvited]) await brief({ id: room.id, review: true }, true);
  await brief({ id, review: 'true' }, true);
  const old = await brief({ id, review: true });
  const file_id = await put('교체.txt', Buffer.from('바뀐 사본'));
  const step = await brief({ id, review: true });
  await debate(vote(old.vote_args, [file_id]), true);
  await admin({ action: 'file_remove', file_id, consent: true });
  await debate(vote(step.vote_args), true);
  const { file } = await admin({
    action: 'file_link',
    consent: true,
    name: '별도 링크',
    drive_url: 'https://docs.google.com/document/d/sample/edit',
  });
  const link = await brief({ id, review: true });
  assert.equal(link.attachments[0].kind, 'omitted');
  await debate(vote(link.vote_args, [file.file_id]), true);
  assert.deepEqual(
    (await queue()).map((r) => r.id),
    [id],
  );
  await control('pause');
  assert.deepEqual((await brief({ id, review: true })).attachments, []);
  assert.deepEqual(await queue(), []);
  await control('resume');
  assert.equal((await queue()).length, 1);
  await control('stop');
  assert.deepEqual(await queue(), []);
  assert.deepEqual((await read()).votes, {});
});

test('듀엣 · 최종 보고 전 미투표 확인 및 승인 철회 이후 차단', async (t) => {
  const { f, id, headers, read, queue, brief, speak, debate, vote } = await setup(t, {
    participants: ['pickle', 'duet'],
  });
  const existing = await brief({ id });
  await speak({ ...existing.speak_args, text: '공간도 고려해 주세요.' });
  const [todo] = await queue();
  assert.equal(todo.needs_vote, true);
  const ready = await brief(todo.brief_args);
  assert.equal(ready.room.status, 'report');
  assert.equal(ready.speak_args, null);
  const action = vote(ready.vote_args);
  assert.equal((await debate(action)).voted, true);
  assert.equal((await read()).status, 'report');
  await f.api('/api/keyoff', { role: 'duet' });
  const response = await f.request(
    '/bridge',
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_debate', arguments: action } },
    headers,
  );
  assert.equal(response.status, 401);
});

test('듀엣 · 잘린 추출문은 원본 전체를 받은 뒤에야 검토할 수 있다', async (t) => {
  const { id, put, queue, brief, debate, vote } = await setup(t);
  const bytes = Buffer.from('가'.repeat(60005));
  const file_id = await put('전체 자료.txt', bytes);
  const packet = await brief({ id, review: true });
  assert.ok(packet.room.files[0].notice);
  let args = packet.attachments[0].continue_with;
  while (args) {
    const part = await debate(args);
    args = part.next_offset == null ? null : { ...args, offset: part.next_offset };
  }
  const write = vote(packet.vote_args, [file_id]);
  await debate(write, true);
  const first = await debate({ id, file_id, action: 'file_read', limit: 60000 });
  await debate(write, true);
  const last = await debate({ id, file_id, action: 'file_read', offset: first.next_offset });
  assert.equal(last.next_offset, null);
  assert.equal(sha(Buffer.concat([first, last].map((c) => Buffer.from(c.data, 'base64')))), sha(bytes));
  assert.deepEqual((await queue())[0].needs_review, []);
  assert.equal((await debate(write)).voted, true);
});

// Synthetic Claude OAuth authorization. All traffic stays inside the fixture.
test('듀엣 OAuth · 동시 라운드에서 다른 발언 이후에도 같은 차례의 검토와 투표를 중복 없이 저장한다', async (t) => {
  const { f, id, put, read } = await setup(t, { parallel: true });
  const origin = 'https://ieum.example.invalid';
  const client = {
    client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    redirect_uri: 'https://claude.ai/api/mcp/auth_callback',
    resource: origin + '/bridge',
  };
  const code_verifier = randomBytes(32).toString('base64url');
  const state = randomBytes(32).toString('base64url');
  const query = new URLSearchParams({
    ...client,
    response_type: 'code',
    scope: 'ieum.duet',
    state,
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(code_verifier).digest('base64url'),
  });
  const send = (path, headers, data) =>
    worker.fetch(
      new Request(origin + path, {
        headers,
        method: data ? 'POST' : 'GET',
        body: data ? new URLSearchParams(data) : undefined,
        redirect: 'manual',
      }),
      f.env,
    );
  const page = await send('/oauth/authorize?' + query, account(owner));
  assert.equal(page.status, 200);
  const request = (await page.text()).match(/name=["']request["'][^>]*value=["']([^"']+)["']/i)?.[1];
  assert.ok(request);
  const consent = await send(
    '/oauth/consent',
    { ...account(owner), Origin: origin },
    { request, decision: 'approve' },
  );
  assert.ok([302, 303].includes(consent.status));
  const callback = new URL(consent.headers.get('location'));
  assert.equal(callback.searchParams.get('state'), state);
  const response = await send(
    '/oauth/token',
    {},
    { ...client, grant_type: 'authorization_code', code_verifier, code: callback.searchParams.get('code') },
  );
  assert.equal(response.status, 200);
  const { access_token } = await response.json();
  const act = (name) => async (args) => {
    const body = JSON.stringify({
      method: 'tools/call',
      jsonrpc: '2.0',
      id: 1,
      params: { name, arguments: args },
    });
    const res = await worker.fetch(
      new Request(origin + '/bridge', {
        method: 'POST',
        body,
        headers: {
          Authorization: 'Bearer ' + access_token,
          'Content-Type': 'application/json',
          'Content-Length': String(Buffer.byteLength(body)),
        },
      }),
      f.env,
    );
    assert.equal(res.status, 200);
    const { result } = await res.json();
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const img = await put('수업.png', sample);
  const check = await act('ieum_checkin')({ scheduled: true });
  assert.equal(check.duet_reviews[0].id, id);
  const packet = await act('ieum_debate_brief')(check.duet_reviews[0].brief_args);
  assert.equal(packet.attachments[0].kind, 'image');
  const dots = f.client('dots', '/mcp', 'ieum_debate_dots', account(owner));
  const d = await dots({
    id,
    action: 'speak',
    version: packet.room.version,
    request_id: crypto.randomUUID(),
    text: '교통을 확인했습니다.',
  });
  assert.deepEqual(d.pending, ['duet']);
  const args = { ...packet.speak_args, text: '공간을 검토했습니다.', ballot, reviewed_file_ids: [img] };
  const sendSpeech = act('ieum_debate_speak');
  const [first, second] = await Promise.all([sendSpeech(args), sendSpeech(args)]);
  assert.deepEqual(first, second);
  assert.ok(first.saved && first.voted);
  const after = await read();
  assert.equal(after.status, 'report');
  assert.equal(after.files[0].deliveries.duet.via, 'oauth');
  assert.equal(after.messages.filter((m) => m.role === 'duet' && m.kind === 'vote').length, 1);
  assert.equal(after.messages.filter((m) => m.role === 'duet' && m.kind === 'speech').length, 1);
});
