import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const rules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
const plain = (value) => JSON.parse(JSON.stringify(value));
const people = ['pickle', 'duet', 'muse', 'dots'];
const base = { title: '모임 시간', goal: '참여하기 좋은 시간을 정해 주세요.', participants: people };
const room = (overrides = {}) => rules.create('owner', { ...base, ...overrides }, 10);
const send = (d, role, action, values = {}) =>
  rules.apply(d, role, { action, ...values }, 11 + d.messages.length);
const speak = (d, values = {}) => send(d, d.turn, 'speak', { text: '오전이 좋습니다.', ...values });
const report = {
  summary: '오후 참여율을 확인합니다.',
  agreement: '미확인',
  dissent: '오전 선호가 있습니다.',
  pending: '참여율',
  recommendation: '추가 조사',
};
const vote = { choice: 0, score: 4, text: '진행 시간을 넉넉히 잡을 수 있습니다.' };
const options = ['오전', '오후', '저녁'];

test('토론 개설은 피클과 소유자만 가능하며 입력 순서와 무관하게 담당을 고정한다', () => {
  const d = rules.create(
    'pickle',
    {
      ...base,
      participants: ['dots', 'pickle', 'duet'],
      roles: { duet: '  회계 검토  ', dots: '' },
      turn: 'pickle',
      status: 'final',
      messages: [{}],
    },
    10,
  );
  assert.deepEqual(plain(d.participants), ['pickle', 'duet', 'dots']);
  assert.equal(d.turn, 'duet');
  assert.equal(d.status, 'open');
  assert.equal(d.rounds, 3);
  assert.equal(d.mode, 'free');
  assert.equal(d.created, 10);
  assert.equal(d.messages.length, 0);
  assert.equal(d.roles.duet, '회계 검토');
  assert.equal(d.roles.dots, rules.defaults.dots);
  assert.equal(d.roles.muse, undefined);
  assert.throws(() => rules.create('duet', base, 10), /소유자/);
  assert.throws(() => rules.create('owner', base, NaN), /시각/);
  assert.throws(() => rules.create('owner', null, 10), /요청/);
});

test('찬반 토론은 참여자 순서대로 찬성, 반대, 비교를 맡고 다섯 명이어도 빈 안내가 없다', () => {
  const all = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  let d = room({ participants: all, mode: 'pros' });
  const seen = [];
  for (const who of all.slice(1)) {
    assert.equal(d.turn, who);
    seen.push(rules.guide(d, who).match(/찬성 측의|반대 측의|양측의 주장을/)?.[0]);
    assert.doesNotMatch(rules.guide(d, who), /undefined/);
    d = speak(d);
  }
  assert.deepEqual(seen, ['찬성 측의', '반대 측의', '양측의 주장을', '양측의 주장을', '양측의 주장을']);
});

test('찬반 토론에서 역할로 편을 정하면 그 편을 따르고 다른 편을 함께 지시하지 않는다', () => {
  let d = room({ mode: 'pros', roles: { duet: '반대 측 대표', muse: '찬성 측 대표' } });
  assert.match(rules.guide(d, 'duet'), /반대 측 대표.*맡은 역할의 편에서/);
  assert.doesNotMatch(rules.guide(d, 'duet'), /찬성 측의 근거/);
});

test('잘못된 설정과 중복 선택지, 참여하지 않는 비서의 역할은 거부한다', () => {
  for (const participants of [
    [],
    ['pickle'],
    ['duet', 'muse'],
    ['pickle', 'duet', 'duet'],
    ['pickle', 'constructor'],
    ['pickle', 'owner'],
  ]) {
    assert.throws(() => room({ participants }), /참여/);
  }
  for (const fields of [
    { title: ' \n' },
    { goal: 'a\u0000' },
    { title: '가'.repeat(101) },
    { goal: '가'.repeat(4001) },
    { mode: 'constructor' },
    { mode: ['free'] },
    { rounds: 0 },
    { rounds: 6 },
    { rounds: 1.5 },
    { rounds: '1' },
    { roles: { owner: '검토' } },
    { roles: { duet: 4 } },
    { roles: { duet: '가'.repeat(201) } },
    { roles: null },
    { participants: ['pickle', 'duet'], roles: { muse: '문안' } },
    { options: ['1'] },
    { options: ['a', ' Ａ '] },
    { options: ['가', '가'] },
    { options: ['1', ''] },
    { options: ['1', '2', '3', '4', '5', '6', '7'] },
    { options: ['1', '가'.repeat(101)] },
  ])
    assert.throws(() => room(fields), /[가-힣]/);
  assert.deepEqual(plain(room({ title: '🙂', options: [' 첫째 ', '둘째'] }).options), ['첫째', '둘째']);
});

test('일곱 토론 방식에서 모든 참여 조합과 회차가 차례대로 진행된다', () => {
  assert.deepEqual(Object.keys(rules.modes), [
    'free',
    'pros',
    'ideas',
    'review',
    'expert',
    'consensus',
    'jury',
  ]);
  for (const mode of Object.keys(rules.modes)) {
    for (let mask = 1; mask < 8; mask++) {
      const workers = people.slice(1).filter((_, i) => mask & (1 << i));
      for (let rounds = 1; rounds <= 5; rounds++) {
        let d = room({ mode, rounds, participants: ['pickle', ...workers] });
        for (let i = 1; i <= rounds; i++) {
          for (const role of workers) {
            assert.equal(d.round, i);
            assert.equal(d.turn, role);
            assert.ok(rules.guide(d, role).includes(i + '회차'));
            assert.doesNotMatch(rules.guide(d, role), /undefined/);
            d = speak(d);
          }
        }
        assert.equal(d.status, 'report');
        assert.equal(d.turn, 'pickle');
        assert.equal(d.messages.length, rounds * workers.length);
        assert.match(rules.guide(d, 'pickle'), /소수 의견/);
        const final = send(d, 'pickle', 'conclude', report);
        assert.equal(final.status, 'final');
        assert.equal(final.turn, null);
        assert.deepEqual(plain(final.report), report);
      }
    }
  }
});

test('차례와 답글 대상을 검증하고 서버가 부여한 메타데이터를 유지한다', () => {
  const d = {
    ...room({ participants: ['duet', 'pickle', 'muse'] }),
    bindings: { duet: 44 },
    files: [{ name: '표.csv' }],
  };
  const before = plain(d);
  for (const role of ['muse', 'pickle', 'owner', 'dots']) {
    assert.throws(() => send(d, role, 'speak', { text: '선점' }), /권한|차례/);
  }
  for (const bad of [
    { reply_to: 1 },
    { target: 'owner' },
    { target: 'dots' },
    { target: 'duet' },
    { text: 'x'.repeat(3001) },
    { text: '  ' },
  ]) {
    assert.throws(() => speak(d, bad), /[가-힣]/);
  }
  const a = speak(d, { role: 'muse', id: 55, round: 5, at: 999, kind: 'vote', bindings: null });
  assert.deepEqual(plain(a.messages[0]), {
    role: 'duet',
    id: 1,
    kind: 'speech',
    at: 11,
    round: 1,
    text: '오전이 좋습니다.',
    reply_to: null,
    target: null,
  });
  assert.deepEqual(plain(d), before);
  assert.deepEqual(a.files, d.files);
  assert.deepEqual(a.bindings, d.bindings);
  assert.throws(() => speak(a, { reply_to: '1' }), /번호/);
  const b = speak(a, { reply_to: 1 });
  assert.equal(b.messages[1].reply_to, 1);
  assert.equal(b.round, 2);
  assert.equal(b.turn, 'duet');
  assert.throws(() => send(b, 'duet', 'note', { text: '소유자' }), /소유자/);
  assert.throws(() => send(b, 'owner', 'unknown'), /지원/);
});

test('지정 질문은 답변 1회만 허용하고 중간 의견과 투표, 일시 정지에도 원래 순서를 지킨다', () => {
  let d = speak(room({ options }), { target: 'dots' });
  assert.equal(d.turn, 'dots');
  assert.equal(d.focus, 'dots');
  assert.equal(d.question, 1);
  assert.equal(d.messages[0].kind, 'question');
  assert.match(rules.guide(d, 'dots'), /1번/);
  d = send(d, 'owner', 'note', { text: '시간대도 확인해 주세요.' });
  d = send(d, 'muse', 'vote', vote);
  assert.throws(() => send(d, 'owner', 'note', { text: '의견', target: 'pickle' }), /지정/);
  assert.throws(() => speak(d, { target: 'duet' }), /지정/);
  assert.throws(() => speak(d, { reply_to: 2 }), /지정/);
  d = send(d, 'owner', 'pause');
  assert.equal(d.turn, null);
  assert.equal(d.focus, 'dots');
  for (const action of ['speak', 'note', 'vote', 'conclude', 'pause']) {
    assert.throws(() => send(d, 'owner', action), /정지/);
  }
  assert.throws(() => send(d, 'pickle', 'resume'), /소유자/);
  d = send(d, 'owner', 'resume');
  assert.equal(d.turn, 'dots');
  assert.throws(() => send(d, 'owner', 'resume'), /정지/);
  d = speak(d);
  assert.equal(d.messages.at(-1).kind, 'answer');
  assert.equal(d.messages.at(-1).reply_to, 1);
  assert.equal(d.turn, 'muse');
  assert.equal(d.focus, null);
  assert.equal(d.question, null);
  assert.throws(() => speak(d, { reply_to: 4 }), /번호/);
  d = speak(d, { target: 'dots' });
  d = speak(d);
  assert.equal(d.turn, 'dots');
  d = speak(d, { target: 'pickle' });
  assert.equal(d.round, 1);
  d = speak(d);
  assert.equal(d.turn, 'duet');
  assert.equal(d.round, 2);
});

test('소유자 질문은 정규 차례를 소진하지 않으며 마지막 질문과 보고 전 추가 질문까지 답한다', () => {
  let d = room({ participants: ['pickle', 'dots'], rounds: 1 });
  d = send(d, 'owner', 'note', { text: '선호하는 시간은?', target: 'dots' });
  assert.equal(d.messages[0].kind, 'note');
  d = speak(d);
  assert.equal(d.turn, 'dots');
  assert.equal(d.spoken, 0);
  d = speak(d, { target: 'pickle' });
  assert.throws(() => send(d, 'pickle', 'conclude', report), /모든 발언/);
  d = speak(d);
  assert.equal(d.status, 'report');
  assert.throws(() => speak(d), /차례/);
  d = send(d, 'owner', 'note', { text: '근거도 알려 주세요.', target: 'dots', reply_to: 3 });
  assert.equal(d.status, 'open');
  d = speak(d);
  assert.equal(d.status, 'report');
  d = send(send(d, 'owner', 'pause'), 'owner', 'resume');
  assert.equal(d.status, 'report');
  assert.throws(() => send(d, 'owner', 'conclude', report), /피클/);
  for (const k of Object.keys(report))
    assert.throws(() => send(d, 'pickle', 'conclude', { ...report, [k]: ' ' }), /[가-힣]/);
  assert.throws(() => send(d, 'pickle', 'conclude', { ...report, dissent: '가'.repeat(2001) }), /이견/);
});

test('투표는 최신 1표씩만 집계하고 동률과 미투표를 구분하며 소수 의견을 보존한다', () => {
  let d = room({ options, rounds: 1 });
  assert.deepEqual(plain(rules.tally(d).leaders), []);
  assert.equal(rules.tally(d).tie, false);
  assert.throws(() => send(room(), 'duet', 'vote', vote), /투표/);
  assert.throws(() => send(d, 'owner', 'vote', vote), /투표/);
  for (const bad of [
    { score: 0 },
    { score: 6 },
    { score: 1.2 },
    { score: '4' },
    { choice: -1 },
    { choice: 3 },
    { choice: 0.5 },
    { text: '' },
    { text: '가'.repeat(1001) },
  ]) {
    assert.throws(() => send(d, 'duet', 'vote', { ...vote, ...bad }), /[가-힣]/);
  }
  const original = d;
  d = send(d, 'muse', 'vote', vote);
  assert.deepEqual(plain(original.votes), {});
  d = send(d, 'dots', 'vote', { ...vote, choice: 1, score: 1 });
  assert.equal(d.turn, 'duet');
  assert.deepEqual(plain(rules.tally(d).leaders), [0, 1]);
  assert.equal(rules.tally(d).tie, true);
  d = send(d, 'muse', 'vote', { ...vote, choice: 1 });
  assert.deepEqual(plain(rules.tally(d)), {
    voters: 2,
    tie: false,
    leaders: [1],
    items: [
      { choice: 0, label: '오전', count: 0, total: 0, average: null },
      { choice: 1, label: '오후', count: 2, total: 5, average: 2.5 },
      { choice: 2, label: '저녁', count: 0, total: 0, average: null },
    ],
  });
  d = speak(speak(speak(d)));
  d = send(d, 'pickle', 'vote', { ...vote, text: '오전 선호' });
  const final = send(d, 'pickle', 'conclude', report);
  assert.equal(final.votes.pickle.text, '오전 선호');
  assert.equal(final.messages.filter((m) => m.kind === 'vote').length, 4);
  assert.equal(rules.tally(final).voters, 3);
});

test('제한에 도달해도 필수 답변과 최종 보고 공간을 확보한다', () => {
  let d = room({ rounds: 5, options });
  for (let i = 0; i < 10; i++) d = send(send(d, 'owner', 'pause'), 'owner', 'resume');
  assert.throws(() => send(d, 'owner', 'pause'), /10회/);
  const text = '가'.repeat(3000);
  for (let i = 0; i < 10; i++) d = speak(send(d, 'owner', 'note', { text, target: 'pickle' }), { text });
  assert.throws(() => send(d, 'owner', 'note', { text }), /10회/);
  for (const role of people) {
    for (let i = 0; i < 4; i++) d = send(d, role, 'vote', { ...vote, text: '가'.repeat(1000) });
    assert.throws(() => send(d, role, 'vote', vote), /3회/);
  }
  for (let i = 0; i < 15; i++) d = speak(speak(d, { target: 'pickle', text }), { text });
  assert.equal(d.messages.length, 86);
  assert.equal(d.status, 'report');
  const full = Object.fromEntries(
    Object.keys(report).map((k) => [k, '가'.repeat(k === 'summary' ? 4000 : 2000)]),
  );
  const final = send(d, 'pickle', 'conclude', full);
  assert.deepEqual(plain(final.report), full);
  assert.ok(Buffer.byteLength(JSON.stringify(final)) < 600000);
  assert.equal(send(d, 'owner', 'stop').messages.length, 87);
});

test('종료와 중단은 되돌릴 수 없으며 소유자만 진행을 제어한다', () => {
  const d = room({ rounds: 1, participants: ['pickle', 'muse'] });
  for (const action of ['pause', 'stop']) assert.throws(() => send(d, 'pickle', action), /소유자/);
  const paused = send(speak(d, { target: 'pickle' }), 'owner', 'pause');
  const stopped = send(paused, 'owner', 'stop');
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.focus, null);
  assert.equal(stopped.question, null);
  assert.equal(stopped.report, null);
  const final = send(speak(d), 'pickle', 'conclude', report);
  for (const state of [stopped, final]) {
    for (const action of ['note', 'pause', 'resume', 'stop', 'vote', 'speak', 'conclude']) {
      assert.throws(() => send(state, action === 'conclude' ? 'pickle' : 'owner', action, report), /종료/);
    }
  }
});
