// The hosted Worker runs against isolated SQLite and bucket stand-ins, with fetch disabled.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { account, fixture, other, owner, worker } from './project-fixture.mjs';

const participants = ['pickle', 'duet', 'muse', 'dots'];
const proposals = ['오전 수업', '오후 수업'];
const report = {
  summary: '교육 시간 검토 결과입니다.',
  agreement: '교육은 한 차례 진행합니다.',
  dissent: '오후 수업을 선호하는 의견도 있습니다.',
  pending: '대관 가능 시간을 확인해야 합니다.',
  recommendation: '오전 수업을 우선 검토합니다.',
};
const followup = {
  consent: true,
  title: '대관 시간 확인',
  source: '오전 대관 가능 시간만 확인해 주세요.',
  roles: ['duet'],
  workflow: 'parallel',
};
const create = (changes = {}) => ({
  action: 'create',
  request_id: crypto.randomUUID(),
  consent: true,
  title: '시민 교육 시간대 선택',
  goal: '두 시간대의 장단점을 비교합니다.',
  participants,
  mode: 'review',
  rounds: 3,
  options: proposals,
  ...changes,
});
const get = ({ id }) => ({ action: 'get', id });
const write = ({ id, version }, action, changes = {}) => ({
  action,
  id,
  version,
  request_id: crypto.randomUUID(),
  ...changes,
});
const say = (room, text, changes) => write(room, 'speak', { text, ...changes });
const vote = (room, choice, score) => write(room, 'vote', { choice, score, text: '교육 대상의 편의' });
const list = { action: 'list' };
const next = { action: 'next' };

async function setup(t) {
  const f = fixture(t);
  const admin = (data) => f.api('/api/debate', data);
  const deny = (data) => f.denied('/api/debate', data);
  async function bridge(role) {
    const { key } = await f.api('/api/key', { role });
    return { Authorization: 'Bearer ' + key };
  }
  const pickleAuth = await bridge('pickle');
  const pickle = f.client('pickle', '/bridge', 'ieum_debate', pickleAuth);
  const duetAuth = await f.browser('duet');
  const duet = (data) => f.api('/role-api/debate', data, duetAuth);
  const muse = f.client('muse', '/bridge', 'ieum_debate', await bridge('muse'));
  await f.client('dots', '/mcp', 'ieum_next_dots', account(owner))({});
  const dots = f.client('dots', '/mcp', 'ieum_debate_dots', account(owner));
  return { f, admin, deny, pickleAuth, duetAuth, agents: { pickle, duet, muse, dots } };
}

test('debate · four participants share three rounds, votes and a Pickle report across transports', async (t) => {
  const { f, admin, deny, agents } = await setup(t);
  const { pickle, duet, muse, dots } = agents;
  const request = create();
  let d = await pickle(request);
  assert.equal((await pickle(request)).id, d.id);
  assert.deepEqual(
    (await admin(list)).rooms.map((r) => r.id),
    [d.id],
  );
  assert.deepEqual(d.options, proposals);
  assert.equal(d.status, 'open');
  assert.equal(d.turn, 'duet');
  assert.equal((await dots(next)).room, null);
  await dots(say(d, '순서가 오기 전 발언', { role: 'duet' }), true);
  await pickle(write(d, 'conclude', report), true);
  await deny(write(d, 'followup', followup));
  const transcript = [];
  for (let round = 1; round <= 3; round++) {
    for (const role of ['duet', 'muse', 'dots']) {
      const { room } = await agents[role](next);
      assert.equal(room.id, d.id);
      assert.equal(room.version, d.version);
      assert.equal(room.turn, role);
      assert.ok(room.guide);
      const text = role + '의 ' + round + '차 검토 의견';
      const previous = d.messages.at(-1);
      d = await agents[role](say(room, text, previous && { reply_to: previous.id }));
      const posted = d.messages.find((m) => m.text === text);
      assert.equal(posted.round, round);
      assert.equal(posted.role, role);
      if (previous) assert.equal(posted.reply_to, previous.id);
      transcript.push(text);
    }
  }
  assert.equal(d.status, 'report');
  assert.equal(d.turn, 'pickle');
  assert.equal((await pickle(next)).room.id, d.id);
  await muse(say(d, '발언 종료 후 의견'), true);
  d = await admin(write(d, 'note', { text: '대관 가능 시간이 확인됐나요?', target: 'muse' }));
  assert.equal((await pickle(next)).room, null);
  assert.equal((await muse(next)).room.turn, 'muse');
  await pickle(write(d, 'conclude', report), true);
  d = await muse(say(d, '대관 시간은 미확정입니다.'));
  assert.equal(d.status, 'report');
  assert.equal(d.turn, 'pickle');
  await dots(vote(d, -1, 3), true);
  await dots(vote(d, 2, 3), true);
  await muse(vote(d, 0, 6), true);
  d = await duet(vote(d, 0, 5));
  d = await muse(vote(d, 1, 5));
  assert.equal(d.tally.tie, true);
  d = await dots(vote(d, 0, 4));
  assert.equal(d.tally.voters, 3);
  assert.deepEqual(d.tally.leaders, [0]);
  assert.equal(d.tally.items[0].count, 2);
  assert.equal(d.tally.items[0].total, 9);
  assert.equal(d.tally.items[0].average, 4.5);
  assert.equal(d.tally.tie, false);
  await dots(write(d, 'conclude', { ...report, role: 'pickle' }), true);
  await pickle(write(d, 'conclude', { ...report, dissent: ' ' }), true);
  const conclude = write(d, 'conclude', report);
  d = await pickle(conclude);
  assert.equal(d.status, 'final');
  assert.equal((await pickle(conclude)).version, d.version);
  for (const read of [admin, ...Object.values(agents)]) {
    const closed = await read(get(d));
    assert.deepEqual(
      closed.messages.filter((m) => m.kind === 'speech').map((m) => m.text),
      transcript,
    );
    for (const [key, value] of Object.entries(report)) assert.equal(closed.report[key], value);
  }
  assert.equal((await pickle(next)).room, null);
  await dots(vote(d, 1, 4), true);
  await pickle(write(d, 'followup', followup), true);
  await deny(write(d, 'followup', { ...followup, consent: false }));
  const jobs = () => f.sql.prepare('SELECT * FROM ieum_job WHERE owner=?').all(owner);
  assert.equal(jobs().length, 0);
  const convert = write(d, 'followup', followup);
  const linked = await admin(convert);
  assert.ok(linked.job_id);
  assert.equal((await admin(convert)).job_id, linked.job_id);
  assert.equal((await admin(get(d))).job_id, linked.job_id);
  assert.equal(jobs().length, 1);
  const [job] = jobs();
  assert.equal(job.id, linked.job_id);
  assert.deepEqual(JSON.parse(job.roles), followup.roles);
  assert.equal(job.title, followup.title);
  assert.equal(job.source, followup.source);
});

// Exchange a synthetic PKCE grant entirely inside the fixture. Never follow the redirect.
async function debateOAuth(f, profile) {
  const origin = 'https://ieum.example.invalid';
  const duet = profile === 'duet';
  const base = { duet: '', work: '/muse-work', trial: '/muse' }[profile];
  const oauth = duet ? '/oauth' : '';
  const verifier = randomBytes(32).toString('base64url');
  const client = {
    client_id: {
      duet: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
      work: 'ieum-muse-work',
      trial: 'ieum-muse-status',
    }[profile],
    redirect_uri: duet
      ? 'https://claude.ai/api/mcp/auth_callback'
      : 'https://agent.meta.ai/api/hatch/oauth/callback',
    resource: origin + base + '/bridge',
  };
  const query = new URLSearchParams({
    ...client,
    response_type: 'code',
    scope: { duet: 'ieum.duet', work: 'ieum.muse.work', trial: 'ieum.muse.status' }[profile],
    state: randomBytes(32).toString('base64url'),
    code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  });
  async function send(path, headers, body) {
    if (body) headers['Content-Length'] = String(Buffer.byteLength(body));
    const req = new Request(origin + base + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'manual',
    });
    return worker.fetch(req, f.env);
  }
  const form = (path, args, headers) =>
    send(
      oauth + path,
      { 'Content-Type': 'application/x-www-form-urlencoded', ...headers },
      new URLSearchParams(args).toString(),
    );
  const page = await send(oauth + '/authorize?' + query, account(owner));
  assert.equal(page.status, 200);
  const request = (await page.text()).match(/name=["']request["'][^>]*value=["']([^"']+)["']/i)?.[1];
  assert.ok(request);
  const consent = await form(
    '/consent',
    { request, decision: 'approve' },
    { ...account(owner), Origin: origin },
  );
  assert.ok([302, 303].includes(consent.status));
  const callback = new URL(consent.headers.get('location'));
  assert.equal(callback.searchParams.get('state'), query.get('state'));
  const token = await form('/token', {
    ...client,
    grant_type: 'authorization_code',
    code: callback.searchParams.get('code'),
    code_verifier: verifier,
  });
  assert.equal(token.status, 200);
  const { access_token } = await token.json();
  return async (args, status = 200, name = 'ieum_debate') => {
    const body = JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: args ? 'tools/call' : 'tools/list',
      params: args ? { name, arguments: args } : {},
    });
    const response = await send(
      '/bridge',
      { Authorization: 'Bearer ' + access_token, 'Content-Type': 'application/json' },
      body,
    );
    assert.equal(response.status, status);
    return (await response.json()).result;
  };
}

test('debate · Duet and Muse work OAuth can speak, while trial and revoked grants cannot read', async (t) => {
  const f = fixture(t);
  const duet = await debateOAuth(f, 'duet');
  const work = await debateOAuth(f, 'work');
  const trial = await debateOAuth(f, 'trial');
  assert.ok((await duet()).tools.some((tool) => tool.name === 'ieum_debate'));
  assert.ok((await work()).tools.some((tool) => tool.name === 'ieum_debate'));
  assert.deepEqual(
    (await trial()).tools.map((tool) => tool.name),
    ['ieum_status'],
  );
  const pickle = await f.browser('pickle');
  const room = await f.api('/api/debate', create({ participants: ['pickle', 'duet', 'muse'], rounds: 1 }));
  for (const [client, role] of [
    [duet, 'duet'],
    [work, 'muse'],
  ]) {
    const check = await client({ scheduled: true }, 200, 'ieum_checkin');
    assert.ok(!check.isError);
    const checkData = JSON.parse(check.content[0].text);
    assert.equal(checkData.role, role);
    if (role === 'duet') {
      assert.equal(checkData.suggested_next.id, room.id);
      assert.equal(checkData.suggested_next.scope, 'debate');
    } else assert.equal(checkData.suggested_next, null);
    assert.equal(checkData.scheduled, true);
    assert.equal(
      checkData.items.some((i) => i.type === 'debate' && i.id === room.id),
      role === 'duet',
    );
    assert.equal(JSON.parse((await client(get(room))).content[0].text).id, room.id);
  }
  assert.equal((await trial({}, 200, 'ieum_checkin')).isError, true);
  const posted = await duet(say(room, '교통 여건은 어떤가요?'));
  assert.ok(!posted.isError);
  const d = JSON.parse(posted.content[0].text);
  assert.equal(d.messages.at(-1).role, 'duet');
  await f.api('/api/oauthoff', { role: 'duet' });
  await duet(get(d), 401);
  await duet({}, 401, 'ieum_checkin');
  const input = say(d, '교통 여건을 고려해 오전을 제안합니다.');
  for (const action of [list, next, get(d), input]) {
    const denied = await trial(action);
    assert.equal(denied.isError, true);
    assert.ok(!JSON.stringify(denied).includes(d.title));
  }
  assert.equal((await work(next)).structuredContent.room.id, d.id);
  const after = (await work(input)).structuredContent;
  assert.equal(after.messages.at(-1).role, 'muse');
  assert.equal(after.status, 'report');
  assert.equal((await f.api('/role-api/debate', next, pickle)).room.id, d.id);
  await f.api('/api/museworkoff', { role: 'muse' });
  await work(get(d), 401);
  assert.equal((await trial(get(d))).isError, true);
});

test('debate · owners, omitted roles and account Dots stay within their own permissions', async (t) => {
  const { f, admin, deny, agents, duetAuth, pickleAuth } = await setup(t);
  const { pickle, muse, dots } = agents;
  const tools = async (path, auth) =>
    (await f.api(path, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, auth)).result.tools
      .map((tool) => tool.name)
      .filter((name) => name.includes('debate'));
  assert.deepEqual(await tools('/mcp', account(owner)), ['ieum_debate_dots']);
  assert.deepEqual(await tools('/bridge', pickleAuth), ['ieum_debate']);
  await f.client('account', '/mcp', 'ieum_debate', account(owner))(list, true);
  await f.client('pickle', '/bridge', 'ieum_debate_dots', pickleAuth)(list, true);
  await deny(create({ consent: false }));
  await deny(create({ participants: ['pickle', 'duet', 'unknown'] }));
  await dots(create({ role: 'pickle' }), true);
  await f.denied('/role-api/debate', create(), duetAuth);
  assert.deepEqual((await admin(list)).rooms, []);
  const d = await admin(create({ participants: ['pickle', 'duet', 'muse'] }));
  const otherDots = f.client('dots', '/mcp', 'ieum_debate_dots', account(other));
  for (const caller of [dots, otherDots]) {
    assert.deepEqual((await caller(list)).rooms, []);
    assert.equal((await caller(next)).room, null);
    await caller(get(d), true);
    await caller({ ...get(d), role: 'pickle', owner }, true);
    await caller(vote(d, 0, 1), true);
  }
  assert.deepEqual((await f.api('/api/debate', list, account(other))).rooms, []);
  await f.denied('/api/debate', { ...get(d), owner }, account(other));
  await f.denied('/api/debate', write(d, 'stop'), account(other));
  await f.denied('/api/debate', get(d), duetAuth);
  await f.denied('/role-api/debate', get(d), {});
  await deny(say(d, '소유자의 대리 발언', { role: 'duet' }));
  await deny(write(d, 'note', { text: '미참여자 호출', target: 'dots' }));
  await muse(write(d, 'pause', { role: 'owner' }), true);
  await pickle(write(d, 'note', { text: '대신 지시', role: 'owner' }), true);
  await pickle(write(d, 'stop'), true);
  const visible = await agents.duet(get(d));
  for (const key of ['owner', 'receipts', 'link', 'request_id']) assert.ok(!Object.hasOwn(visible, key));
  f.sql.prepare('UPDATE ieum_link SET browser_write=0 WHERE owner=? AND role=?').run(owner, 'duet');
  for (const data of [list, get(d), say(d, '기존 읽기 전용 세션')]) {
    await f.denied('/role-api/debate', data, duetAuth);
  }
  assert.equal((await admin(get(d))).version, d.version);
});

test('debate · directed questions, pause, resume and stop preserve the current speaker', async (t) => {
  const { f, admin, deny, agents, duetAuth } = await setup(t);
  const { duet, muse, dots } = agents;
  let d = await admin(create());
  const room2 = await admin(create({ title: '별도 토론' }));
  const otherMessage = (await duet(say(room2, '다른 방의 발언'))).messages.at(-1);
  await f.denied('/role-api/debate', say(d, '다른 방 참조', { reply_to: otherMessage.id }), duetAuth);
  d = await admin(write(d, 'note', { text: '이동 시간도 고려해 주세요.' }));
  assert.equal(d.turn, 'duet');
  d = await duet(say(d, '접근성은 어떤가요?', { target: 'dots' }));
  const question = d.messages.at(-1);
  assert.equal(question.kind, 'question');
  assert.equal(d.question, question.id);
  assert.equal(d.focus, 'dots');
  assert.equal(d.turn, 'dots');
  await muse(say(d, '지정된 답변자가 아닙니다.'), true);
  d = await admin(write(d, 'pause'));
  assert.equal(d.status, 'paused');
  await dots(say(d, '중단 중 답변'), true);
  await dots(vote(d, 1, 3), true);
  await dots(write(d, 'resume'), true);
  assert.notEqual((await dots(next)).room?.id, d.id);
  d = await admin(write(d, 'resume'));
  assert.equal(d.status, 'open');
  assert.equal(d.turn, 'dots');
  d = await dots(say(d, '오전 교통이 편리합니다.'));
  const answer = d.messages.at(-1);
  assert.equal(answer.kind, 'answer');
  assert.equal(answer.reply_to, question.id);
  assert.equal(answer.role, 'dots');
  assert.equal(d.turn, 'muse');
  d = await admin(write(d, 'stop'));
  assert.equal(d.status, 'stopped');
  await deny(write(d, 'resume'));
  await deny(write(d, 'followup', followup));
  await muse(say(d, '종료 후 발언'), true);
  assert.equal((await admin(get(d))).version, d.version);
});

test('debate · retries are idempotent and concurrent writes have a single winner', async (t) => {
  const { f, admin, deny, agents, duetAuth } = await setup(t);
  const input = create();
  const d = await admin(input);
  assert.equal((await admin(input)).id, d.id);
  await deny({ ...input, title: '바뀐 제목' });
  assert.equal((await admin(list)).rooms.length, 1);
  const submissions = [say(d, '첫 번째 발언'), say(d, '두 번째 발언')];
  const responses = await Promise.all(submissions.map((s) => f.request('/role-api/debate', s, duetAuth)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const winner = submissions[responses.findIndex((r) => r.status === 200)];
  const saved = await admin(get(d));
  assert.equal(saved.version, d.version + 1);
  assert.deepEqual(
    saved.messages.filter((m) => m.kind === 'speech').map((m) => m.text),
    [winner.text],
  );
  assert.equal((await agents.duet(winner)).version, saved.version);
  await f.denied('/role-api/debate', { ...winner, text: '번호를 재사용한 다른 내용' }, duetAuth);
  await deny(write(d, 'stop'));
  await agents.muse(say(d, '이전 버전을 사용한 발언'), true);
  await agents.muse(say(saved, '버전 없음', { version: undefined }), true);
  await agents.muse(say(saved, '요청 번호 없음', { request_id: undefined }), true);
  assert.equal((await admin(get(d))).version, saved.version);
});

test('debate · a lost follow-up link can be retried without creating a second job', async (t) => {
  const { f, admin, deny, agents } = await setup(t);
  let d = await admin(create({ participants: ['pickle', 'duet'], rounds: 1, options: [] }));
  d = await agents.duet(say(d, '대관 시간을 확인해 주세요.'));
  d = await agents.pickle(write(d, 'conclude', report));
  await deny(write(d, 'followup', { ...followup, roles: ['muse'] }));
  const convert = write(d, 'followup', followup);
  // Simulate interruption after the job insert and before the room saves its link.
  const prepare = f.env.DB.prepare;
  f.env.DB.prepare = (query) => {
    if (/UPDATE ieum_debate SET/i.test(query)) throw Error('link unavailable');
    return prepare(query);
  };
  const response = await f.request('/api/debate', convert);
  f.env.DB.prepare = prepare;
  assert.equal(response.status, 503);
  assert.equal((await admin(get(d))).job_id, null);
  const before = f.sql.prepare('SELECT id FROM ieum_job').all();
  assert.equal(before.length, 1);
  const linked = await admin(convert);
  assert.equal(linked.job_id, before[0].id);
  await deny(write(linked, 'followup', followup));
  assert.deepEqual(f.sql.prepare('SELECT id FROM ieum_job').all(), before);
});

test('토론 자료 · 피클 MCP, 듀엣·뮤즈 업무 OAuth, 닷츠 계정 모두 도구를 찾고 PNG를 이미지 응답으로 받는다', async (t) => {
  const { f, pickleAuth, admin } = await setup(t);
  const duet = await debateOAuth(f, 'duet'),
    muse = await debateOAuth(f, 'work'),
    trial = await debateOAuth(f, 'trial');
  const { id } = await admin(create({ rounds: 1, mode: 'consensus' }));
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const data = Buffer.from(png, 'base64');
  const { upload_id } = await admin({
    action: 'file_begin',
    id,
    name: '가상자료.png',
    size: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
    consent: true,
  });
  await admin({ action: 'file_chunk', id, upload_id, index: 0, data: png });
  const { file } = await admin({ action: 'file_finish', id, upload_id });
  const read = { action: 'file_image', id, file_id: file.file_id };
  const bridge =
    (path, headers, tool) =>
    async (args, status = 200, name = tool) =>
      (
        await f.api(
          path,
          {
            jsonrpc: '2.0',
            id: 1,
            method: args ? 'tools/call' : 'tools/list',
            params: args ? { name, arguments: args } : {},
          },
          headers,
        )
      ).result;
  const dots = bridge('/mcp', account(owner), 'ieum_debate_dots');
  const pickle = bridge('/bridge', pickleAuth, 'ieum_debate');
  const clients = { pickle, duet, muse, dots };
  const parsed = (result) => JSON.parse(result.content[0].text);
  const room = await admin({ action: 'get', id });
  assert.equal(room.files[0].deliveries, undefined);
  assert.ok((await trial(read)).isError);
  for (const [role, client] of Object.entries(clients)) {
    const tool = role === 'dots' ? 'ieum_debate_dots' : 'ieum_debate';
    const definition = (await client()).tools.find((t) => t.name === tool);
    const actions = definition.inputSchema.properties.action.enum;
    const helper = role === 'dots' ? 'ieum_read_dots' : 'ieum_read';
    const readDefinition = (await client()).tools.find((t) => t.name === helper);
    assert.ok(readDefinition.annotations.readOnlyHint);
    assert.ok(!definition.annotations.readOnlyHint);
    assert.equal(actions.includes('moderate'), role === 'pickle');
    for (const action of [
      'file_remove',
      'speak',
      'moderate',
      'vote',
      'conclude',
      'enable_chair',
      'create',
      'submit',
    ]) {
      assert.ok((await client({ action, id }, 200, helper)).isError);
    }
    assert.ok(
      (await client({ action: 'file_list', scope: 'job_files', id, op: 'write' }, 200, helper)).isError,
    );
    assert.ok((await client({ action: 'file_read', scope: 'unknown', id }, 200, helper)).isError);
    for (const op of ['get', 'next', 'speak', 'vote', 'file_image', 'file_text', 'file_read', 'file_list'])
      assert.ok(actions.includes(op));
    assert.equal(actions.includes('conclude'), role === 'pickle');
    const state =
      role === 'dots'
        ? parsed(await client({ role }, 200, 'ieum_setup')).debate
        : parsed(await client({}, 200, 'ieum_status')).debate;
    assert.equal(state.tool ?? state.account_tool, tool);
    assert.deepEqual(state.actions ?? state.account_actions, actions);
    const details = parsed(await client({ action: 'get', id }));
    assert.deepEqual(details.files[0].read_args, read);
    assert.equal(details.files[0].deliveries, undefined);
    assert.equal(details.conclusion.title, room.conclusion.title);
    assert.ok(details.conclusion.questions.pending);
    const empty = parsed(await client({ ...read, action: 'file_text' }));
    assert.equal(empty.text, '');
    assert.equal((await admin({ action: 'get', id })).files[0].deliveries?.[role], undefined);
    const plainRead = await client(read, 200, helper);
    assert.deepEqual(plainRead.content[1], { type: 'image', mimeType: 'image/png', data: png });
    const res = await client(read);
    assert.deepEqual(res.content[1], { type: 'image', mimeType: 'image/png', data: png });
    assert.equal(parsed(res).file.file_id, file.file_id);
    const response = (await admin({ action: 'file_list', id })).files[0].deliveries[role];
    assert.equal(response.kind, 'image');
    assert.equal(response.partial, false);
    assert.equal(response.via, { pickle: 'mcp', duet: 'oauth', muse: 'oauth', dots: 'account' }[role]);
    assert.ok(response.at);
  }
  const latest = await admin({ action: 'get', id });
  assert.equal(latest.version, room.version);
  assert.deepEqual(latest.messages, room.messages);
  assert.deepEqual(Object.keys(latest.files[0].deliveries).sort(), participants.slice().sort());
  await dots({ ...read, action: 'file_read', limit: 1 });
  assert.equal((await admin({ action: 'get', id })).files[0].deliveries.dots.partial, true);
  await admin({ ...read, action: 'file_remove', consent: true });
  assert.equal((await dots(read)).isError, true);
  assert.deepEqual((await admin({ action: 'get', id })).files, []);
});

const duetBrief = 'ieum_debate_brief';
const duetSpeak = 'ieum_debate_speak';
const duetTools = [duetBrief, duetSpeak];
function duetPayload(result) {
  assert.ok(!result.isError, result.isError ? result.content[0].text : '');
  assert.equal(result.content[0].type, 'text');
  return JSON.parse(result.content[0].text);
}
async function attachDebateSample(admin, id, name, bytes) {
  const { upload_id } = await admin({
    action: 'file_begin',
    id,
    name,
    size: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    consent: true,
  });
  await admin({ action: 'file_chunk', id, upload_id, index: 0, data: bytes.toString('base64') });
  return (await admin({ action: 'file_finish', id, upload_id })).file.file_id;
}

test('듀엣 OAuth · 한 번에 본문과 이미지를 받고 도구 재조회와 응답 유실 후에도 한 번만 발언한다', async (t) => {
  const f = fixture(t);
  const duet = await debateOAuth(f, 'duet');
  const admin = (data) => f.api('/api/debate', data);
  const room = await admin(create({ participants: ['pickle', 'duet', 'dots'], rounds: 1, moderated: false }));
  const { id } = room;
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const source = '가상 교육은 오후 2시 시작입니다.';
  const textId = await attachDebateSample(admin, id, '운영안.txt', Buffer.from(source));
  const imageId = await attachDebateSample(admin, id, '교육.png', Buffer.from(png, 'base64'));
  const { file: link } = await admin({
    action: 'file_link',
    id,
    consent: true,
    name: '외부 참고 문서',
    drive_url: 'https://docs.google.com/document/d/example-7/edit?usp=sharing',
  });
  const discovery = (await duet()).tools;
  const briefTool = discovery.find((tool) => tool.name === duetBrief);
  const speakTool = discovery.find((tool) => tool.name === duetSpeak);
  assert.equal(briefTool.annotations.readOnlyHint, true);
  assert.equal(speakTool.annotations.readOnlyHint, false);
  assert.deepEqual(briefTool.inputSchema.required, ['id']);
  assert.deepEqual([...speakTool.inputSchema.required].sort(), ['id', 'request_id', 'text', 'version']);
  for (const tool of [briefTool, speakTool]) {
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(!Object.hasOwn(tool.inputSchema.properties, 'role'));
  }
  assert.ok(discovery.some((tool) => tool.name === 'ieum_read'));
  assert.ok(discovery.some((tool) => tool.name === 'ieum_debate'));
  const result = await duet({ id }, 200, duetBrief);
  const brief = duetPayload(result);
  assert.equal(brief.role, 'duet');
  assert.equal(brief.room.id, id);
  assert.equal(brief.room.version, room.version);
  assert.equal(brief.speak_args.id, id);
  assert.equal(brief.speak_args.version, room.version);
  assert.ok(brief.speak_args.request_id);
  const files = new Map(brief.attachments.map((a) => [a.file_id, a]));
  assert.equal(files.get(textId).kind, 'text');
  assert.equal(files.get(textId).text, source);
  assert.equal(files.get(imageId).kind, 'image');
  assert.equal(files.get(link.file_id).kind, 'omitted');
  assert.ok(!result.content[0].text.includes(png));
  assert.deepEqual(result.content.slice(1), [{ type: 'image', mimeType: 'image/png', data: png }]);
  assert.deepEqual((await duet()).tools, discovery);
  const before = await admin(get(room));
  assert.equal(before.version, room.version);
  assert.deepEqual(before.messages, []);
  assert.equal(before.files.find((file) => file.file_id === textId).deliveries.duet.kind, 'text');
  assert.equal(before.files.find((file) => file.file_id === imageId).deliveries.duet.kind, 'image');
  assert.ok(!before.files.find((file) => file.file_id === link.file_id).deliveries?.duet);

  const payload = { ...brief.speak_args, text: '운영안에 맞춰 오후 2시를 제안합니다.' };
  // Simulate losing the first response after commit. Its receipt must work even
  // after the turn has changed and a fresh discovery call has completed.
  await duet(payload, 200, duetSpeak);
  const after = await admin(get(room));
  assert.equal(after.messages.length, 1);
  assert.equal(after.messages[0].role, 'duet');
  assert.equal(after.messages[0].text, payload.text);
  assert.equal(after.turn, 'dots');
  assert.deepEqual((await duet()).tools, discovery);
  const replay = duetPayload(await duet(payload, 200, duetSpeak));
  assert.equal(replay.saved, true);
  assert.equal(replay.message_id, after.messages[0].id);
  assert.equal(replay.version, after.version);
  assert.equal(replay.turn, after.turn);
  assert.ok((await duet({ ...payload, text: '다른 발언' }, 200, duetSpeak)).isError);
  const waiting = duetPayload(await duet({ id }, 200, duetBrief));
  assert.equal(waiting.speak_args, null);
  assert.deepEqual(waiting.attachments, []);
  const outOfTurn = { ...payload, version: after.version, request_id: crypto.randomUUID() };
  assert.ok((await duet(outOfTurn, 200, duetSpeak)).isError);
  assert.deepEqual((await admin(get(room))).messages, after.messages);

  await f.api('/api/oauthoff', { role: 'duet' });
  await duet(undefined, 401);
  await duet({ id }, 401, duetBrief);
  await duet(payload, 401, duetSpeak);
});

test('듀엣 역할 키 · 발언 차례와 지정 답변, 최신 버전, 권한 회수를 확인한다', async (t) => {
  const f = fixture(t);
  const { key } = await f.api('/api/key', { role: 'duet' });
  const auth = { Authorization: 'Bearer ' + key };
  const brief = f.client('duet', '/bridge', duetBrief, auth);
  const speak = f.client('duet', '/bridge', duetSpeak, auth);
  const admin = (data) => f.api('/api/debate', data);
  const room = await admin(create({ moderated: true }));
  const { id } = room;
  assert.equal((await brief({ id })).speak_args, null);
  await speak({ id, version: room.version, request_id: crypto.randomUUID(), text: '대신 진행' }, true);
  const question = await admin(
    write(room, 'note', { text: '오전 개최의 문제는 무엇인가요?', target: 'duet' }),
  );
  const previous = (await brief({ id })).speak_args;
  assert.equal(previous.reply_to, question.question);
  const revised = await admin(write(question, 'note', { text: '교통 혼잡도 고려해 주세요.' }));
  await speak({ ...previous, text: '이전 상태에서 작성한 답변' }, true);
  const current = (await brief({ id })).speak_args;
  assert.equal(current.version, revised.version);
  assert.equal(current.reply_to, question.question);
  const payload = { ...current, text: '오전에는 출근 시간 혼잡을 고려해야 합니다.' };
  await speak({ ...payload, target: 'dots' }, true);
  await speak({ ...payload, reply_to: revised.messages.at(-1).id }, true);
  await speak({ ...payload, action: 'moderate' }, true);
  await speak({ ...payload, role: 'pickle' }, true);
  await brief({ id, text: payload.text }, true);
  const receipt = await speak(payload);
  assert.equal(receipt.saved, true);
  const latest = await admin(get(room));
  assert.equal(latest.turn, 'pickle');
  assert.equal(latest.chair_pending, true);
  assert.equal(latest.messages.at(-1).kind, 'answer');
  assert.equal(latest.messages.at(-1).reply_to, question.question);
  assert.equal(latest.messages.at(-1).id, receipt.message_id);
  await f.api('/api/keyoff', { role: 'duet' });
  for (const [name, args] of [
    [duetBrief, { id }],
    [duetSpeak, payload],
  ]) {
    const response = await f.request(
      '/bridge',
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      },
      auth,
    );
    assert.equal(response.status, 401);
  }
});

test('듀엣 전용 도구는 타 계정·미초대 방·피클·뮤즈 업무와 시험·닷츠에 권한을 주지 않는다', async (t) => {
  const { f, admin, pickleAuth } = await setup(t);
  const duet = await debateOAuth(f, 'duet');
  const trial = await debateOAuth(f, 'trial');
  const work = await debateOAuth(f, 'work');
  const room = await admin(create({ title: '참여자에게만 보여 줄 제목' }));
  const omitted = await admin(create({ participants: ['pickle', 'muse'] }));
  const elsewhere = await f.api('/api/debate', create(), account(other));
  const args = (d, name) =>
    name === duetBrief
      ? { id: d.id }
      : { id: d.id, version: d.version, request_id: crypto.randomUUID(), text: '권한이 없는 발언' };
  for (const name of duetTools) {
    for (const denied of [trial, work]) {
      assert.ok(!(await denied()).tools.some((tool) => tool.name === name));
      const result = await denied(args(room, name), 200, name);
      assert.equal(result.isError, true);
      assert.ok(!JSON.stringify(result).includes(room.title));
    }
    for (const d of [omitted, elsewhere]) {
      const result = await duet(args(d, name), 200, name);
      assert.equal(result.isError, true);
      assert.ok(!JSON.stringify(result).includes(d.title));
    }
    await f.client('pickle', '/bridge', name, pickleAuth)(args(room, name), true);
    await f.client('dots', '/mcp', name, account(owner))(args(room, name), true);
  }
  assert.deepEqual((await admin(get(room))).messages, []);
});

test('듀엣 브라우저 MCP · 같은 토론 버전이라도 첨부가 바뀌면 새 자료 확인 후에만 발언할 수 있다', async (t) => {
  const f = fixture(t);
  const admin = (data) => f.api('/api/debate', data);
  const browser = await f.browser('duet');
  const brief = f.client('duet', '/role-api/rpc', duetBrief, browser);
  const speak = f.client('duet', '/role-api/rpc', duetSpeak, browser);
  const room = await admin(create({ moderated: false }));
  const { id } = room;
  const text = '수정된 일정을 반영합니다.';
  const first = (await brief({ id })).speak_args;
  await speak({ ...first, text, request_id: crypto.randomUUID() }, true);
  const file_id = await attachDebateSample(admin, id, '수정안.txt', Buffer.from('변경된 일정'));
  assert.equal((await admin(get(room))).version, first.version);
  await speak({ ...first, text }, true);
  const second = await brief({ id });
  assert.notEqual(second.speak_args.request_id, first.request_id);
  assert.equal(second.attachments[0].file_id, file_id);
  await admin({ action: 'file_remove', id, file_id, consent: true });
  await speak({ ...second.speak_args, text }, true);
  assert.deepEqual((await admin(get(room))).messages, []);
  const latest = await brief({ id });
  assert.deepEqual(latest.attachments, []);
  const args = { ...latest.speak_args, text, target: 'muse' };
  const receipt = await speak(args);
  assert.equal(receipt.saved, true);
  const saved = await admin(get(room));
  assert.equal(saved.messages.length, 1);
  assert.equal(saved.focus, 'muse');
  f.sql.prepare('UPDATE ieum_link SET browser_write=0 WHERE owner=? AND role=?').run(owner, 'duet');
  await brief({ id }, true);
  await speak(args, true);
});

test('듀엣 · 작은 응답에서 전달 기록을 만들지 않고 전체 조회 시에는 잘린 본문을 이어 읽는다', async (t) => {
  const f = fixture(t);
  const { key } = await f.api('/api/key', { role: 'duet' });
  const act = (name) => f.client('duet', '/bridge', name, { Authorization: 'Bearer ' + key });
  const read = act('ieum_read'),
    brief = act(duetBrief),
    admin = (a) => f.api('/api/debate', a);
  const { id } = await admin(create({ participants: ['pickle', 'duet'], rounds: 1 }));
  const text = '가'.repeat(11999) + '🍀뒷부분';
  const file_id = await attachDebateSample(admin, id, '긴글.txt', Buffer.from(text));
  await brief({ id, compact: 'false' }, true);
  const quick = await brief({ id, compact: true });
  assert.ok(quick.speak_args);
  assert.equal(quick.attachments[0].kind, 'omitted');
  assert.equal((await admin({ action: 'get', id })).files[0].deliveries, undefined);
  const ordinary = await read({ action: 'get', id });
  const detail = await brief({ id });
  assert.deepEqual(quick.speak_args, ordinary.speak_args);
  assert.deepEqual(quick.speak_args, detail.speak_args);
  assert.equal(detail.attachments[0].file_id, file_id);
  assert.equal(detail.attachments[0].next_offset, 12000);
  assert.equal((await admin({ action: 'get', id })).files[0].deliveries.duet.partial, true);
  const tail = await read(detail.attachments[0].continue_with);
  assert.equal(detail.attachments[0].text + tail.text, text);
});

// Each call is a new request. Simulate a client that loaded only the old
// catalogue, including the case where just the last file response survives.
function assertDuetResume(payload, room, fileIds) {
  const { resume, speak_args: args } = payload;
  assert.ok(resume);
  assert.equal(resume.role, 'duet');
  for (const k of ['id', 'round', 'turn', 'version', 'focus', 'question']) assert.equal(resume[k], room[k]);
  assert.deepEqual([...resume.file_ids].sort(), [...fileIds].sort());
  assert.equal(args.id, room.id);
  assert.equal(args.version, room.version);
  assert.equal(args.reply_to ?? null, room.question);
  assert.match(args.request_id, /^turn-/);
}
function noDuetResume(payload) {
  assert.equal(payload.resume ?? null, null);
  assert.equal(payload.speak_args ?? null, null);
  assert.equal(payload.resume_hint ?? null, null);
}
for (const name of ['ieum_read', 'ieum_debate']) {
  test(
    '듀엣 기존 도구 · ' + name + '의 마지막 첨부 응답만으로 발언을 복구하고 한 번만 저장한다',
    async (t) => {
      const f = fixture(t);
      const duet = await debateOAuth(f, 'duet');
      const admin = (a) => f.api('/api/debate', a);
      const room = await admin(
        create({ participants: ['pickle', 'duet', 'muse'], moderated: false, rounds: 1 }),
      );
      const { id } = room;
      const text = '가상 수업은 오전 10시에 시작합니다.';
      const png =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      const txt = await attachDebateSample(admin, id, '시간표.txt', Buffer.from(text));
      const img = await attachDebateSample(admin, id, '교실.png', Buffer.from(png, 'base64'));
      const fileIds = [txt, img];
      const read = (args) => duet(args, 200, name);
      const first = duetPayload(await read(get(room)));
      assertDuetResume(first, room, fileIds);
      const textResult = duetPayload(await read({ action: 'file_text', id, file_id: txt }));
      assertDuetResume(textResult, room, fileIds);
      assert.equal(textResult.text, text);
      const imageResult = await read({ action: 'file_image', id, file_id: img });
      assert.deepEqual(imageResult.content.slice(1), [{ type: 'image', mimeType: 'image/png', data: png }]);
      const last = duetPayload(imageResult);
      assertDuetResume(last, room, fileIds);
      assert.deepEqual(last.speak_args, first.speak_args);
      assert.deepEqual(last.speak_args, textResult.speak_args);
      assert.ok(!imageResult.content[0].text.includes(png));
      const args = { ...last.speak_args, text: '오전 10시 시작을 제안합니다.' };
      const legacy = { action: 'speak', ...args };
      assert.ok((await duet(legacy, 200, 'ieum_read')).isError);
      const saved = duetPayload(await duet(legacy));
      assert.equal(saved.saved, true);
      assert.equal(saved.id, id);
      assert.equal(saved.version, room.version + 1);
      assert.equal(saved.turn, 'muse');
      assert.equal(saved.messages.length, 1);
      assert.equal(saved.message_id, saved.messages[0].id);
      assert.equal(saved.messages[0].text, args.text);
      assert.equal(saved.messages[0].role, 'duet');
      for (const replay of [duetPayload(await duet(legacy)), duetPayload(await duet(args, 200, duetSpeak))]) {
        assert.equal(replay.saved, true);
        assert.equal(replay.message_id, saved.message_id);
      }
      assert.ok((await duet({ ...legacy, text: '다른 문안' })).isError);
      assert.deepEqual((await admin(get(room))).messages, saved.messages);
      for (const query of [
        get(room),
        { action: 'file_text', id, file_id: txt },
        { action: 'file_image', id, file_id: img },
      ]) {
        noDuetResume(duetPayload(await read(query)));
      }
      await f.api('/api/oauthoff', { role: 'duet' });
      await duet(legacy, 401);
      await duet({ action: 'file_image', id, file_id: img }, 401, name);
    },
  );
}

test('듀엣 기존 도구 · 같은 버전에서 첨부 변경과 뒤늦은 발언을 막고 지정 답변을 복구한다', async (t) => {
  const f = fixture(t);
  const duet = await debateOAuth(f, 'duet');
  const admin = (a) => f.api('/api/debate', a);
  const room = await admin(create({ moderated: true }));
  const { id } = room;
  const initial = await admin(write(room, 'note', { text: '대관료는 얼마인가요?', target: 'duet' }));
  const before = duetPayload(await duet(get(room)));
  assertDuetResume(before, initial, []);
  const file_id = await attachDebateSample(admin, id, '요금표.txt', Buffer.from('무료 대관'));
  const text = '무료 대관입니다.';
  const send = (packet) => duet({ action: 'speak', ...packet.speak_args, text });
  assert.equal((await admin(get(room))).version, initial.version);
  assert.ok((await send(before)).isError);
  const during = duetPayload(await duet({ action: 'file_text', id, file_id }, 200, 'ieum_read'));
  assertDuetResume(during, initial, [file_id]);
  await admin({ action: 'file_remove', id, file_id, consent: true });
  assert.ok((await send(during)).isError);
  const after = duetPayload(await duet(get(room)));
  const revised = await admin(write(initial, 'note', { text: '조건도 알려 주세요.' }));
  assert.ok((await send(after)).isError);
  const latest = duetPayload(await duet(get(room), 200, 'ieum_read'));
  assertDuetResume(latest, revised, []);
  const dedicated = duetPayload(await duet({ ...latest.speak_args, text }, 200, duetSpeak));
  const replay = duetPayload(await send(latest));
  assert.equal(replay.saved, true);
  assert.equal(replay.message_id, dedicated.message_id);
  assert.equal(replay.messages.length, revised.messages.length + 1);
  assert.equal(replay.messages.at(-1).reply_to, initial.question);
  assert.equal(replay.messages.at(-1).kind, 'answer');
  assert.equal(replay.chair_pending, true);
});

test('듀엣 기존 도구 · 타 역할과 업무 자료는 발언 인수를 받지 않으며 기존 UUID 발언은 호환된다', async (t) => {
  const f = fixture(t);
  const duet = await debateOAuth(f, 'duet');
  const muse = await debateOAuth(f, 'work');
  const admin = (a) => f.api('/api/debate', a);
  const room = await admin(create({ participants: ['pickle', 'duet', 'muse'], moderated: false }));
  const { id } = room;
  const file_id = await attachDebateSample(admin, id, '토론.txt', Buffer.from('토론 본문'));
  const job = await f.api('/api/jobs', {
    request_id: crypto.randomUUID(),
    title: '별도 업무',
    source: '업무 원문',
    roles: ['duet'],
  });
  const { file } = await f.api('/api/files', {
    op: 'write',
    id: job.id,
    name: '업무.txt',
    text: '업무 본문',
    kind: 'source',
    roles: ['duet'],
  });
  const jobRead = duetPayload(
    await duet({ scope: 'job_files', action: 'file_text', file_id: file.file_id }, 200, 'ieum_read'),
  );
  assert.equal(jobRead.text, '업무 본문');
  noDuetResume(jobRead);
  const old = say(room, '기존 입력 형식의 발언');
  const normal = duetPayload(await duet(old));
  assert.equal(normal.turn, 'muse');
  assert.equal(normal.saved, undefined);
  assert.equal(normal.messages.length, 1);
  assert.equal(normal.messages[0].text, old.text);
  assert.deepEqual(duetPayload(await duet(old)).messages, normal.messages);
  for (const tool of ['ieum_debate', 'ieum_read']) {
    noDuetResume(duetPayload(await muse(get(room), 200, tool)));
    const content = duetPayload(await muse({ action: 'file_text', id, file_id }, 200, tool));
    assert.equal(content.text, '토론 본문');
    noDuetResume(content);
  }
  const elsewhere = await f.api('/api/debate', create(), account(other));
  const omitted = await admin(create({ participants: ['pickle', 'dots'] }));
  for (const hidden of [elsewhere, omitted]) {
    for (const tool of ['ieum_debate', 'ieum_read']) {
      const result = await duet(get(hidden), 200, tool);
      assert.equal(result.isError, true);
      assert.ok(!JSON.stringify(result).includes('speak_args'));
    }
  }
});

test('듀엣 기존 도구 · 첨부를 읽는 동안 일시정지하거나 자료를 회수하면 이미지와 발언 인수를 반환하지 않는다', async (t) => {
  const f = fixture(t);
  const duet = await debateOAuth(f, 'duet');
  const admin = (a) => f.api('/api/debate', a);
  const bucket = f.env.BUCKET;
  const originalGet = bucket.get;
  for (const action of ['pause', 'file_remove']) {
    const room = await admin(create({ moderated: false }));
    const { id } = room;
    const png =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    const file_id = await attachDebateSample(admin, id, '일정.png', Buffer.from(png, 'base64'));
    // Resolve the in-flight read with the original bytes only *after* the owner acts.
    let changed = false;
    bucket.get = async (...args) => {
      bucket.get = originalGet;
      const object = await originalGet(...args);
      await admin(action === 'pause' ? write(room, action) : { action, id, file_id, consent: true });
      changed = true;
      return object;
    };
    const response = await duet({ action: 'file_image', id, file_id }, 200, 'ieum_read');
    assert.ok(changed);
    assert.equal(response.isError, true);
    assert.ok(!JSON.stringify(response).includes(png));
    assert.ok(!JSON.stringify(response).includes('speak_args'));
    const current = await admin(get(room));
    if (action === 'pause') {
      assert.equal(current.status, 'paused');
      assert.equal(current.files[0].deliveries?.duet, undefined);
    } else {
      assert.equal(current.files.length, 0);
      assert.equal(current.version, room.version);
    }
  }
});

test('debate · the legacy Pickle browser opens its REST-assigned room and completes the chair turn', async (t) => {
  const { f, admin, agents } = await setup(t);
  const pickleBrowser = await f.browser('pickle');
  const debate = (input) => f.api('/role-api/debate', input, pickleBrowser);
  const discussion = create({ participants: ['pickle', 'duet'], moderated: true, rounds: 1 });
  let room = await admin(discussion);
  const otherRoom = await f.api('/api/debate', create(), account(other));
  const fileId = await attachDebateSample(admin, room.id, '공유.txt', Buffer.from('자료 확인'));
  await f.api('/api/thread', {
    scope: 'debate', id: room.id, action: 'post', target: 'pickle',
    request_id: crypto.randomUUID(), text: '공유 자료를 먼저 확인해 주세요.',
  });
  f.sql.prepare("UPDATE ieum_link SET browser_write=0 WHERE owner=? AND role='pickle'").run(owner);
  const { token } = await f.api('/api/rest', { action: 'issue', role: 'pickle', revision: null });
  const poll = await f.request('/api/v1/pickle/poll', undefined, { Authorization: 'Bearer ' + token });
  assert.equal(poll.status, 200);
  assert.deepEqual((await poll.json()).next, { scope: 'debate', id: room.id });
  const check = await f.api('/role-api/automation', { action: 'check', scheduled: true }, pickleBrowser);
  assert.equal(check.suggested_next.id, room.id);
  assert.ok(check.mentions.some((m) => m.scope === 'debate' && m.id === room.id));
  assert.ok(check.live.events.some((event) => event.kind === 'file' && event.id === room.id));

  assert.deepEqual((await debate(list)).rooms.map((r) => r.id), [room.id]);
  assert.equal((await debate(next)).room.id, room.id);
  room = await debate(get(room));
  assert.equal(room.files[0].file_id, fileId);
  const preview = await debate({ action: 'file_text', id: room.id, file_id: fileId });
  assert.equal(preview.text.trim(), '자료 확인');
  const comments = await f.api('/role-api/thread', { scope: 'debate', id: room.id, action: 'list' }, pickleBrowser);
  assert.equal(comments.comments.length, 1);

  for (const action of ['create', 'pause', 'file_remove', 'followup']) {
    await f.denied('/role-api/debate', { action, id: room.id, consent: true }, pickleBrowser, 403);
  }
  // Room numbers are global; changing the ID cannot access another account.
  await f.denied('/role-api/debate', get(otherRoom), pickleBrowser, 404);
  const opening = write(room, 'moderate', { text: '공유 자료를 기준으로 논의하겠습니다.' });
  room = await debate(opening);
  assert.equal((await debate(opening)).version, room.version);
  room = await agents.duet(say(room, '두 시간대의 장단점을 검토했습니다.'));
  assert.equal(room.turn, 'pickle');
  assert.equal(room.chair_pending, true);
  room = await debate(write(room, 'moderate', { text: '장단점과 미결 사항을 정리합니다.' }));
  assert.equal(room.status, 'report');
  room = await debate(write(room, 'conclude', report));
  assert.equal(room.status, 'final');
  assert.equal(room.report.summary, report.summary);
  assert.equal(f.sql.prepare("SELECT browser_write FROM ieum_link WHERE owner=? AND role='pickle'").get(owner).browser_write, 0);
  await f.api('/api/browseroff', { role: 'pickle' });
  await f.denied('/role-api/debate', list, pickleBrowser, 401);
});
