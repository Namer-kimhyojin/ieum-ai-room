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
