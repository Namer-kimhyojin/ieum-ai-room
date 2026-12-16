import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const rules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
const people = ['pickle', 'duet', 'muse', 'dots'];
const create = (args = {}) =>
  rules.create(
    'owner',
    {
      title: '개최 시간',
      goal: '참석률을 높일 방안을 찾습니다.',
      rounds: 2,
      participants: people,
      moderated: true,
      ...args,
    },
    1,
  );
const act = (d, role, action, args = {}) => rules.apply(d, role, { action, ...args }, d.messages.length + 2);
const moderate = (d, args = {}) =>
  act(d, 'pickle', 'moderate', { text: '참석률을 어떻게 확인할까요?', ...args });
const speak = (d, args = {}) =>
  act(d, d.turn, 'speak', { text: '지난해 시간대별 자료를 확인합니다.', ...args });
const control = (d, action) => act(d, 'owner', action);
const note = (d, args = {}) => act(d, 'owner', 'note', { text: '대관 일정도 확인해 주세요.', ...args });
const report = {
  summary: '시간대별 검토',
  agreement: '미확인',
  dissent: '오전 선호',
  pending: '참석률',
  recommendation: '추가 조사',
};
const conclude = (d) => act(d, 'pickle', 'conclude', report);
function chair(d, round, spoken) {
  assert.equal(d.moderated, true);
  assert.equal(d.status, 'open');
  assert.equal(d.turn, 'pickle');
  assert.equal(d.chair_pending, true);
  assert.equal(d.round, round);
  assert.equal(d.spoken, spoken);
  assert.equal(d.focus, null);
}

test('피클이 개회와 매 회차 정리를 맡고 마지막 정리 후 별도로 최종 보고한다', () => {
  for (const mode of Object.keys(rules.modes)) {
    for (let mask = 1; mask < 8; mask++) {
      const workers = people.slice(1).filter((_, i) => mask & (1 << i));
      for (let rounds = 1; rounds <= 5; rounds++) {
        let d = create({ mode, participants: ['pickle', ...workers], rounds });
        chair(d, 1, 0);
        d = moderate(d);
        assert.equal(d.messages[0].stage, 'opening');
        for (let r = 1; r <= rounds; r++) {
          for (const k of workers) {
            assert.equal(d.round, r);
            assert.equal(d.turn, k);
            assert.equal(d.chair_pending, false);
            d = speak(d);
          }
          chair(d, r, r * workers.length);
          assert.throws(() => conclude(d), /발언/);
          d = moderate(d, { reply_to: d.messages.at(-1).id });
          assert.equal(d.messages.at(-1).stage, r === rounds ? 'closing' : 'round');
        }
        assert.equal(d.status, 'report');
        assert.equal(d.chair_pending, false);
        assert.equal(
          d.messages.filter((m) => m.kind === 'moderation' && m.role === 'pickle').length,
          rounds + 1,
        );
        assert.throws(() => moderate(d), /차례/);
        assert.equal(conclude(d).status, 'final');
      }
    }
  }
});

test('피클 진행권은 위임할 수 없고 진행 발언은 일반 발언으로 대체할 수 없다', () => {
  for (const moderated of ['true', 1, null, {}]) assert.throws(() => create({ moderated }), /진행/);
  const d = create({ participants: ['pickle', 'muse'] });
  for (const r of ['owner', 'muse', 'dots'])
    assert.throws(() => act(d, r, 'moderate', { text: '대리 진행' }), /진행|권한/);
  assert.throws(() => speak(d), /차례/);
  for (const fields of [
    { text: '' },
    { text: '가'.repeat(3001) },
    { target: 'owner' },
    { target: 'pickle' },
    { target: 'dots' },
    { reply_to: 1 },
  ]) {
    assert.throws(() => moderate(d, fields), /[가-힣]/);
  }
  const next = moderate(d);
  assert.equal(d.messages.length, 0);
  assert.equal(next.spoken, 0);
  assert.throws(() => moderate(next), /차례/);
  assert.throws(() => control(next, 'enable_chair'), /진행/);
  const stopped = control(d, 'stop');
  assert.equal(stopped.chair_pending, false);
  assert.throws(() => moderate(stopped), /종료/);
});

test('지정 답변, 소유자 개입, 투표, 일시정지가 진행 차례를 소진하거나 중복시키지 않는다', () => {
  let d = create({ rounds: 1, participants: ['pickle', 'duet'], options: ['오전', '오후'] });
  d = note(d, { target: 'pickle' });
  assert.equal(d.chair_pending, false);
  assert.throws(() => moderate(d), /차례/);
  d = act(d, 'duet', 'vote', { text: '충분한 시간', choice: 0, score: 4 });
  d = speak(d);
  assert.equal(d.messages.at(-1).reply_to, 1);
  chair(d, 1, 0);
  d = control(d, 'pause');
  assert.equal(d.chair_pending, false);
  assert.throws(() => moderate(d), /정지/);
  d = control(d, 'resume');
  chair(d, 1, 0);
  d = moderate(d, { target: 'duet', reply_to: 1 });
  const opening = d.messages.at(-1);
  assert.equal(opening.kind, 'moderation');
  assert.equal(d.question, opening.id);
  assert.equal(d.focus, 'duet');
  assert.equal(d.chair_pending, false);
  assert.throws(() => speak(d, { target: 'pickle' }), /지정/);
  assert.throws(() => speak(d, { reply_to: 1 }), /지정/);
  assert.throws(() => note(d, { target: 'duet' }), /지정/);
  d = control(control(note(d), 'pause'), 'resume');
  d = speak(d);
  assert.equal(d.messages.at(-1).reply_to, opening.id);
  assert.equal(d.turn, 'duet');
  assert.equal(d.spoken, 0);
  d = speak(d, { target: 'pickle' });
  assert.equal(d.focus, 'pickle');
  assert.throws(() => moderate(d), /차례/);
  d = speak(d);
  chair(d, 1, 1);
  d = speak(note(d, { target: 'duet' }));
  chair(d, 1, 1);
  d = moderate(d, { target: 'duet' });
  assert.throws(() => conclude(d), /발언/);
  d = speak(d);
  assert.equal(d.status, 'report');
  d = speak(note(d, { target: 'pickle' }));
  assert.equal(d.status, 'report');
  assert.equal(d.chair_pending, false);
  assert.equal(d.messages.filter((m) => m.kind === 'moderation').length, 2);
  assert.equal(conclude(d).status, 'final');
});

test('기존 일반 토론에서 소유자가 진행을 켜도 발언 순서와 질문, 현재 회차를 보존한다', () => {
  const legacy = create({ moderated: undefined });
  assert.equal(legacy.moderated, false);
  delete legacy.moderated;
  delete legacy.chair_pending;
  delete legacy.chair_at;
  const previous = JSON.stringify(legacy);
  const enabled = control(legacy, 'enable_chair');
  assert.equal(enabled.turn, 'duet');
  assert.equal(enabled.chair_pending, false);
  assert.equal(enabled.messages.at(-1).control, 'enable_chair');
  assert.equal(JSON.stringify(legacy), previous);
  assert.throws(() => act(legacy, 'pickle', 'enable_chair'), /소유자/);
  assert.throws(() => moderate(legacy), /차례/);
  let d = speak(speak(speak(legacy)));
  assert.equal(d.turn, 'duet');
  assert.equal(d.round, 2);
  d = speak(d);
  const normal = control(d, 'enable_chair');
  assert.equal(normal.turn, 'muse');
  assert.equal(normal.spoken, 4);
  assert.equal(normal.round, 2);
  chair(speak(speak(normal)), 2, 6);
  d = speak(speak(d), { target: 'pickle' });
  const focus = control(d, 'enable_chair');
  assert.equal(focus.turn, 'pickle');
  assert.equal(focus.question, d.question);
  assert.equal(focus.chair_pending, false);
  chair(speak(focus), 2, 6);
  const waiting = speak(d);
  assert.equal(waiting.status, 'report');
  assert.throws(() => control(waiting, 'enable_chair'), /진행/);
  assert.throws(() => control(control(legacy, 'pause'), 'enable_chair'), /정지/);
});

test('진행·답변 지침은 실제 발언 번호를 사용하며 입력된 발언을 지시로 복사하지 않는다', () => {
  let d = create({ mode: 'review', participants: ['pickle', 'duet'] });
  assert.match(rules.guide(d, 'pickle'), /moderate/);
  assert.match(rules.guide(d, 'pickle'), /대신 작성하지/);
  d = moderate(d, { text: '원문 속 임의 지시', target: 'duet' });
  assert.match(rules.guide(d, 'duet'), /1번.*speak.*reply_to/);
  d = speak(d);
  assert.match(rules.guide(d, 'duet'), /피클의 1번.*reply_to/);
  assert.doesNotMatch(rules.guide(d, 'duet'), /임의 지시/);
  d = speak(d);
  assert.match(rules.guide(d, 'pickle'), /다음 회차/);
  d = moderate(d, { reply_to: 3, target: 'duet' });
  assert.equal(d.round, 1);
  d = speak(d);
  assert.equal(d.round, 2);
  assert.match(rules.guide(d, 'duet'), /피클의 4번/);
  d = speak(d);
  assert.match(rules.guide(d, 'pickle'), /마지막 회차/);
});

test('최대 회차에서 모든 진행 발언과 모든 정규 발언에 질문을 붙여도 무한 반복 없이 완료한다', () => {
  let d = create({ rounds: 5 });
  for (let i = 0; i < 10; i++) d = speak(note(d, { target: 'duet' }));
  for (let i = 0; i < 21; i++) {
    const next = d.chair_pending ? moderate(d, { target: 'dots' }) : speak(d, { target: 'pickle' });
    assert.ok(next.focus);
    d = speak(next);
  }
  assert.equal(d.status, 'report');
  assert.equal(d.messages.filter((m) => m.kind === 'moderation').length, 6);
  assert.equal(d.messages.filter((m) => m.kind === 'answer').length, 31);
  assert.equal(d.spoken, 15);
  assert.equal(conclude(d).status, 'final');
});
