import assert from 'node:assert/strict';
import { test } from 'node:test';
import { account, fixture, other, owner } from './project-fixture.mjs';

// Local Worker only. Use separate credentials even when two actors have adjacent turns.
const roles = ['pickle', 'duet', 'muse', 'dots'];
const create = (extra = {}) => ({
  action: 'create',
  request_id: crypto.randomUUID(),
  consent: true,
  participants: roles,
  title: '교육 운영 시간 검토',
  goal: '미공개 토론 목표 271',
  mode: 'consensus',
  rounds: 2,
  ...extra,
});
const write = ({ id, version }, action, data = {}) => ({
  action,
  id,
  version,
  request_id: crypto.randomUUID(),
  ...data,
});
const moderate = (d, text, args) => write(d, 'moderate', { text, ...args });
const speak = (d, text, args) => write(d, 'speak', { text, ...args });
const conclusion = (d) =>
  write(d, 'conclude', {
    summary: '오전과 오후를 비교했습니다.',
    agreement: '수업은 한 번 진행합니다.',
    dissent: '오후를 선호하는 의견이 있습니다.',
    pending: '강의실 예약을 확인해야 합니다.',
    recommendation: '오전 대관이 가능한지 먼저 확인합니다.',
  });

async function setup(t) {
  const f = fixture(t);
  const admin = (data) => f.api('/api/debate', data);
  const deny = (data) => f.denied('/api/debate', data);
  const client = (role, path, auth, suffix = '') => ({
    debate: f.client(role, path, 'ieum_debate' + suffix, auth),
    poll: f.client(role, path, 'ieum_checkin' + suffix, auth),
    async schema() {
      const { result } = await f.api(path, { jsonrpc: '2.0', method: 'tools/list', id: 1 }, auth);
      return result.tools.find((tool) => tool.name === 'ieum_debate' + suffix).inputSchema.properties;
    },
  });
  const actors = {};
  for (const role of roles) {
    const { key } = await f.api('/api/key', { role });
    actors[role] = client(role, '/bridge', { Authorization: 'Bearer ' + key });
  }
  const dots = client('dots', '/mcp', account(owner), '_dots');
  const waiting = async (actor, d, role, chair = false) => {
    const queue = await actor.poll({});
    assert.equal(queue.role, role);
    assert.equal(queue.ready, 1);
    assert.doesNotMatch(JSON.stringify(queue), /미공개 토론 목표 271|가상 사회자 발언 817/);
    const item = queue.items.find((i) => i.type === 'debate' && i.id === d.id);
    assert.deepEqual(item.actors, [role]);
    assert.equal(item.status, d.status === 'report' ? 'finalize' : 'ready');
    const { room } = await actor.debate({ action: 'next' });
    assert.equal(room.id, d.id);
    assert.equal(room.version, d.version);
    assert.equal(room.turn, role);
    assert.equal(room.chair_pending, chair);
    assert.ok(room.guide);
    return room;
  };
  return { f, admin, deny, actors, dots, waiting };
}

test('피클 사회 · 개회와 매 회차 정리, 지정 답변, 폐회, 최종 보고를 각각 자기 역할로 진행한다', async (t) => {
  const { admin, actors, dots, waiting } = await setup(t);
  const { pickle, muse, duet } = actors;
  let d = await pickle.debate(create({ moderated: true }));
  assert.equal(d.moderated, true);
  assert.equal(d.spoken, 0);
  assert.equal(d.chair_pending, true);
  assert.equal((await duet.poll({})).ready, 0);
  assert.equal((await duet.debate({ action: 'next' })).room, null);
  await waiting(pickle, d, 'pickle', true);
  const opening = moderate(d, '가상 사회자 발언 817 · 수업 시간대를 비교합니다. 참여 기준이 무엇인가요?', {
    target: 'muse',
  });
  d = await pickle.debate(opening);
  assert.equal((await pickle.debate(opening)).version, d.version);
  assert.equal(d.messages.at(-1).stage, 'opening');
  assert.equal(d.messages.at(-1).kind, 'moderation');
  assert.equal(d.messages.at(-1).role, 'pickle');
  assert.equal(d.question, d.messages.at(-1).id);
  assert.equal(d.focus, 'muse');
  const openingId = d.question;
  await waiting(muse, d, 'muse');
  await pickle.debate(moderate(d, '답변을 건너뛰겠습니다.'), true);
  d = await muse.debate(speak(d, '참여자의 이동 시간이 중요합니다.'));
  assert.equal(d.messages.at(-1).reply_to, openingId);
  assert.equal(d.messages.at(-1).kind, 'answer');
  assert.equal(d.spoken, 0);

  for (let round = 1; round <= 2; round++) {
    for (const role of ['duet', 'muse', 'dots']) {
      const actor = role === 'dots' && round === 2 ? dots : actors[role];
      const current = await waiting(actor, d, role);
      assert.equal(current.round, round);
      assert.equal((await pickle.poll({})).ready, 0);
      d = await actor.debate(speak(current, role + ' ' + round + '차 의견'));
      assert.equal(d.messages.at(-1).role, role);
      assert.equal(d.messages.at(-1).kind, 'speech');
    }
    const last = d.messages.at(-1).id;
    assert.equal(d.spoken, round * 3);
    assert.equal(d.status, 'open');
    await waiting(pickle, d, 'pickle', true);
    await pickle.debate(conclusion(d), true);
    const target = round === 1 ? 'dots' : 'duet';
    d = await pickle.debate(
      moderate(d, round + '차 정리입니다. 빠진 근거가 있나요?', { reply_to: last, target }),
    );
    const question = d.messages.at(-1);
    assert.equal(question.stage, round === 1 ? 'round' : 'closing');
    assert.equal(question.reply_to, last);
    assert.equal(question.target, target);
    assert.equal(d.question, question.id);
    assert.equal(d.focus, target);
    assert.equal(d.chair_pending, false);
    await pickle.debate(conclusion(d), true);
    const actor = target === 'dots' ? dots : duet;
    await waiting(actor, d, target);
    await actor.debate(speak(d, '잘못된 답글 번호', { reply_to: openingId }), true);
    d = await actor.debate(speak(d, '대관 일정은 아직 미확정입니다.', { reply_to: question.id }));
    assert.equal(d.messages.at(-1).kind, 'answer');
    assert.equal(d.messages.at(-1).role, target);
    assert.equal(d.spoken, round * 3);
  }
  assert.equal(d.status, 'report');
  assert.equal(d.report, null);
  await waiting(pickle, d, 'pickle');
  await pickle.debate(moderate(d, '중복 폐회'), true);
  await dots.debate(conclusion(d), true);
  const report = conclusion(d);
  d = await pickle.debate(report);
  assert.equal(d.status, 'final');
  assert.equal(d.chair_pending, false);
  assert.equal(d.report.dissent, report.dissent);
  assert.equal((await pickle.debate(report)).version, d.version);
  assert.equal((await pickle.poll({})).ready, 0);
  assert.equal((await pickle.debate({ action: 'next' })).room, null);
  const stored = await admin({ action: 'get', id: d.id });
  assert.deepEqual(
    stored.messages.filter((m) => m.kind === 'moderation').map((m) => [m.role, m.stage]),
    [
      ['pickle', 'opening'],
      ['pickle', 'round'],
      ['pickle', 'closing'],
    ],
  );
  assert.equal(stored.messages.filter((m) => m.kind === 'speech').length, 6);
  assert.equal(stored.messages.filter((m) => m.kind === 'answer').length, 3);
});

test('피클 사회 · 도구 권한과 본인 차례만 허용하고 중복·오래된 발언과 일시 정지 중 진행을 거절한다', async (t) => {
  const { admin, deny, actors, dots, waiting } = await setup(t);
  const { pickle, duet } = actors;
  for (const actor of [...Object.values(actors), dots]) {
    const fields = await actor.schema();
    assert.equal(fields.action.enum.includes('moderate'), actor === pickle);
    assert.equal(fields.action.enum.includes('enable_chair'), false);
    if (actor === pickle) assert.equal(fields.moderated.type, 'boolean');
  }
  await deny(create({ moderated: 'true' }));
  let d = await admin(create({ participants: ['pickle', 'duet'], rounds: 1, moderated: true }));
  const opening = moderate(d, '개회합니다.');
  await deny(opening);
  await duet.debate(opening, true);
  await dots.debate({ ...opening, role: 'pickle' }, true);
  await pickle.debate(speak(d, '사회자 대신 일반 발언'), true);
  for (const data of [
    { text: ' ' },
    { text: '가'.repeat(3001) },
    { target: 'muse' },
    { target: 'pickle' },
    { reply_to: 87 },
  ]) {
    await pickle.debate({ ...opening, ...data, request_id: crypto.randomUUID() }, true);
  }
  d = await admin(write(d, 'pause'));
  assert.equal(d.chair_pending, false);
  assert.equal((await pickle.poll({})).ready, 0);
  await pickle.debate(moderate(d, '중단 중 개회'), true);
  d = await admin(write(d, 'resume'));
  await waiting(pickle, d, 'pickle', true);
  await pickle.debate(opening, true);
  const valid = moderate(d, '가'.repeat(3000));
  d = await pickle.debate(valid);
  await pickle.debate({ ...valid, text: '이미 사용한 번호' }, true);
  await pickle.debate(moderate(d, '다른 역할 차례'), true);
  assert.equal(d.turn, 'duet');
  d = await duet.debate(speak(d, '사회자에게 질문합니다.', { target: 'pickle' }));
  assert.equal(d.focus, 'pickle');
  await waiting(pickle, d, 'pickle');
  await pickle.debate(moderate(d, '지정된 답변을 대신할 수 없습니다.'), true);
  d = await pickle.debate(speak(d, '질문에 대한 답변입니다.'));
  assert.equal(d.messages.at(-1).kind, 'answer');
  await waiting(pickle, d, 'pickle', true);
  d = await pickle.debate(moderate(d, '전체 의견을 정리했습니다.'));
  assert.equal(d.status, 'report');
  assert.equal(d.chair_pending, false);
});

test('피클 사회 · 진행 중 전환은 소유자만 할 수 있고 기존 차례와 지정 질문을 보존한다', async (t) => {
  const { f, admin, deny, actors, dots, waiting } = await setup(t);
  const { pickle, duet, muse } = actors;
  let d = await admin(create({ rounds: 1 }));
  assert.equal(d.moderated, false);
  assert.equal(d.chair_pending, false);
  assert.equal(d.turn, 'duet');
  await pickle.debate(moderate(d, '사회 기능을 활성화하지 않은 토론'), true);
  d = await duet.debate(speak(d, '접근성을 확인할 수 있나요?', { target: 'dots' }));
  const asked = d.messages.at(-1);
  const enable = write(d, 'enable_chair');
  await pickle.debate(enable, true);
  await dots.debate(enable, true);
  await f.denied('/api/debate', enable, account(other));
  d = await admin(enable);
  assert.equal((await admin(enable)).version, d.version);
  assert.equal(d.moderated, true);
  assert.equal(d.chair_pending, false);
  assert.equal(d.messages.at(-1).kind, 'system');
  assert.equal(d.messages.at(-1).role, 'owner');
  assert.equal(d.focus, 'dots');
  assert.equal(d.question, asked.id);
  assert.equal(d.spoken, 1);
  await deny(write(d, 'enable_chair'));
  await waiting(dots, d, 'dots');
  d = await dots.debate(speak(d, '오전 접근이 수월합니다.'));
  assert.equal(d.messages.at(-1).reply_to, asked.id);
  assert.equal(d.turn, 'muse');
  d = await muse.debate(speak(d, '두 접근 경로를 안내하겠습니다.'));
  d = await actors.dots.debate(speak(d, '검토를 마쳤습니다.'));
  await waiting(pickle, d, 'pickle', true);
  d = await pickle.debate(moderate(d, '정규 발언을 마칩니다.'));
  assert.equal(d.messages.at(-1).stage, 'closing');
  assert.equal(d.status, 'report');
});

test('피클 사회 · 일반 토론의 기존 발언 순서를 유지하고 보고 대기, 중단 또는 종료 후에는 전환하지 않는다', async (t) => {
  const { admin, deny, actors } = await setup(t);
  const { pickle, duet } = actors;
  const standard = () => admin(create({ moderated: false, participants: ['pickle', 'duet'], rounds: 1 }));
  let d = await standard();
  d = await admin(write(d, 'pause'));
  await deny(write(d, 'enable_chair'));
  d = await admin(write(d, 'resume'));
  d = await admin(write(d, 'enable_chair'));
  assert.equal(d.turn, 'duet');
  assert.equal(d.chair_pending, false);
  d = await admin(write(d, 'stop'));
  await pickle.debate(moderate(d, '종료 후 사회'), true);
  let plain = await standard();
  plain = await duet.debate(speak(plain, '별도 사회 없이 진행했습니다.'));
  assert.equal(plain.status, 'report');
  assert.equal(plain.chair_pending, false);
  await deny(write(plain, 'enable_chair'));
  plain = await pickle.debate(conclusion(plain));
  await deny(write(plain, 'enable_chair'));
  assert.equal(plain.status, 'final');
});
