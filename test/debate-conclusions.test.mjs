import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const rules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
const keys = ['summary', 'agreement', 'dissent', 'pending', 'recommendation'];
const kinds = ['free', 'pros', 'ideas', 'review', 'expert', 'consensus', 'jury'];
const people = ['pickle', 'duet', 'muse', 'dots'];
const start = (mode = 'free', options = []) =>
  rules.create(
    'owner',
    {
      title: '개최 시간',
      goal: '적합한 시간대를 비교하세요.',
      participants: people,
      rounds: 1,
      mode,
      options,
    },
    1,
  );
const apply = (d, role, action, values = {}) =>
  rules.apply(d, role, { action, ...values }, 2 + d.messages.length);
const ballot = (d, role, choice, score = 3) =>
  apply(d, role, 'vote', { choice, score, text: '비공개 투표 근거' });
const signal = (d) => rules.conclusion(d).signal;
const speak = (d) => apply(d, d.turn, 'speak', { text: '참여율을 확인하세요.' });

test('방식마다 고유한 결론과 다섯 질문을 제시하고 투표가 없어도 보고를 저장할 수 있다', () => {
  const evidence = [
    /행동|첫 단계/,
    /찬성.*반대/,
    /시험.*결과/,
    /재검증|대조/,
    /분야.*근거/,
    /명시적으로 동의/,
    /재심/,
  ];
  const titles = new Set(),
    goals = new Set(),
    warnings = new Set();
  for (const [i, mode] of kinds.entries()) {
    let d = start(mode);
    const plan = rules.conclusion(d);
    for (const k of ['title', 'goal', 'signal', 'caution'])
      assert.ok(typeof plan[k] === 'string' && plan[k].trim());
    titles.add(plan.title);
    goals.add(plan.goal);
    warnings.add(plan.caution);
    assert.deepEqual(Object.keys(plan.labels), keys);
    assert.deepEqual(Object.keys(plan.questions), keys);
    assert.match(Object.values(plan.questions).join(' '), evidence[i]);
    assert.match(plan.signal, /투표 없이/);
    assert.ok(rules.guide(d, 'pickle').includes(plan.goal));
    for (const role of people.slice(1)) {
      assert.ok(rules.guide(d, role).includes(plan.goal));
      d = speak(d);
    }
    const chair = rules.guide(d, 'pickle');
    for (const k of keys) {
      assert.ok(chair.includes(plan.labels[k]));
      assert.ok(chair.includes(plan.questions[k]));
    }
    assert.ok(chair.includes(plan.caution));
    assert.match(chair, /소수 의견/);
    const report = Object.fromEntries(keys.map((k) => [k, '미확인']));
    const final = apply(d, 'pickle', 'conclude', report);
    assert.deepEqual({ ...final.report }, report);
    assert.equal(final.status, 'final');
    assert.equal(rules.conclusion(final).title, plan.title);
  }
  assert.deepEqual([titles.size, goals.size, warnings.size], [7, 7, 7]);
});

test('기존 자유 토론의 보고 항목을 유지하고 미리보기와 지정 답변에도 같은 방식의 지침을 쓴다', () => {
  const expected = {
    summary: '토론 요약',
    agreement: '합의한 내용',
    dissent: '반대·소수 의견',
    pending: '남은 쟁점',
    recommendation: '추천안과 다음 조치',
  };
  assert.deepEqual({ ...rules.conclusion({ mode: 'free' }).labels }, expected);
  assert.deepEqual({ ...rules.conclusion({}).labels }, expected);
  const d = apply(start('review'), 'owner', 'note', { target: 'pickle', text: '검증을 부탁합니다.' });
  const before = JSON.stringify(d);
  const plan = rules.conclusion(d);
  assert.ok(rules.guide(d, 'pickle').includes(plan.goal));
  plan.labels.summary = '수정';
  assert.notEqual(rules.conclusion(d).labels.summary, '수정');
  assert.equal(JSON.stringify(d), before);
});

test('미투표와 일부 참여를 구분하고 전체 과반을 계산하며 대체한 최신 표만 반영한다', () => {
  let d = start('consensus', ['외부 지시문', '오후']);
  assert.match(signal(d), /투표한 비서가 없습니다/);
  d = ballot(d, 'duet', 0, 1);
  d = ballot(d, 'muse', 0, 2);
  assert.match(signal(d), /1번 선택지 2표.*과반에 미달/);
  assert.match(signal(d), /미투표 2명/);
  d = ballot(d, 'dots', 0, 1);
  assert.match(signal(d), /3표로 전체 과반/);
  assert.match(signal(d), /미투표 1명/);
  d = ballot(d, 'pickle', 1, 5);
  assert.match(signal(d), /1번 선택지 3표로 전체 과반/);
  assert.doesNotMatch(signal(d), /미투표|외부 지시문|비공개 투표 근거/);
  d = ballot(d, 'duet', 1, 5);
  assert.match(signal(d), /1번·2번 선택지가 각 2표로 동률/);
  assert.match(signal(d), /합의로 단정하지/);
  assert.match(signal(d), /평균 점수만으로 결론을 확정하지/);
  assert.equal(d.report, null);
  assert.equal(d.status, 'open');
  const chair = rules.guide(speak(speak(speak(d))), 'pickle');
  assert.ok(chair.includes(signal(d)));
  assert.doesNotMatch(chair, /외부 지시문|비공개 투표 근거/);
});

test('세 후보 동률, 최다 득표와 과반을 구분하고 전원 같은 표여도 합의를 자동으로 선언하지 않는다', () => {
  let d = start('jury', ['오전', '오후', '저녁']);
  for (let i = 0; i < 3; i++) d = ballot(d, people[i], i, i + 1);
  assert.match(signal(d), /1번·2번·3번 선택지가 각 1표로 동률/);
  d = ballot(d, 'dots', 1, 1);
  assert.match(signal(d), /2번 선택지 2표로 전체 과반에 미달/);
  d = ballot(ballot(d, 'pickle', 1), 'muse', 1);
  assert.match(signal(d), /4표로 전체 과반/);
  assert.match(signal(d), /합의를 뜻하지 않습니다/);
  assert.equal(d.report, null);
});
