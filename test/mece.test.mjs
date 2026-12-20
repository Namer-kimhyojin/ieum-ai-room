// MECE 배정: 한 담당 = 한 질문 · 겹침·빠짐·인원 경고 · 질문표 항목 전달 · 근거 없는 동의 발언 거절
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture } from './project-fixture.mjs';

const m = runInNewContext(readFileSync('shared/mece.js', 'utf8') + '\n;({meceCheck, meceTaskError, meceCycle, meceTaskText, meceCharters, meceSimilar})');
const plain = (x) => JSON.parse(JSON.stringify(x));
const codes = (w) => plain(w).map((x) => x.code);

test('MECE 점검 · 인원 상한, 겹침, 빠진 질문, 역할 밖 지시를 경고한다', () => {
  // 담당 4명 > 권장 3명
  assert.deepEqual(codes(m.meceCheck(['duet', 'muse', 'dots', 'gemini'], null)), ['over_cap']);
  // 피클은 인원에 세지 않는다
  assert.deepEqual(plain(m.meceCheck(['pickle', 'duet', 'muse', 'dots'], null)), []);
  // 같은 내용을 묻는 두 지시
  const same = m.meceCheck(['duet', 'gemini'], { duet: '경쟁사 가격과 출시 일정 조사', gemini: '경쟁사 가격과 출시 일정을 조사' });
  assert.ok(codes(same).includes('overlap'));
  assert.match(same.find((w) => w.code === 'overlap').message, /듀엣·제미나이/);
  // 서로 다른 질문은 겹치지 않는다
  assert.deepEqual(plain(m.meceCheck(['duet', 'dots'], { duet: '행사 운영 일정표와 준비 단계', dots: '원문의 날짜와 정원 숫자가 맞는지' })), []);
  // 일부만 질문을 받으면 빠진 담당을 알려 준다
  const missing = m.meceCheck(['duet', 'dots'], { duet: '행사 운영 일정표' });
  assert.deepEqual(codes(missing), ['no_question']);
  assert.match(missing[0].message, /닷츠/);
  // 그록에게 사실 판정을 맡기면 역할 밖
  const outside = m.meceCheck(['grok'], { grok: '가격이 맞는지 검증' });
  assert.deepEqual(codes(outside), ['outside']);
  assert.match(outside[0].message, /닷츠/);
  // 질문표 항목도 같은 규칙
  assert.deepEqual(codes(m.meceCheck(['dots'], { dots: { question: '수치가 맞나?', deliverable: '판정표' } })), []);
});

test('MECE 점검 · 질문표 항목 형식과 선행 순환을 검사한다', () => {
  const sel = ['duet', 'dots'];
  assert.equal(m.meceTaskError({ question: '수치가 맞나?', after: ['duet'] }, 'dots', sel), null);
  assert.match(m.meceTaskError({ deliverable: '판정표' }, 'dots', sel), /질문/);
  assert.match(m.meceTaskError({ question: 'q', after: ['dots'] }, 'dots', sel), /선행/);
  assert.match(m.meceTaskError({ question: 'q', after: ['muse'] }, 'dots', sel), /선행/);
  assert.match(m.meceTaskError({ question: 'q', extra: 1 }, 'dots', sel), /쓸 수 없는/);
  assert.equal(m.meceCycle({ duet: { question: 'a', after: ['dots'] }, dots: { question: 'b', after: ['duet'] } }), true);
  assert.equal(m.meceCycle({ duet: { question: 'a' }, dots: { question: 'b', after: ['duet'] } }), false);
  assert.equal(m.meceTaskText({ question: '맞나?', deliverable: '판정표', must_not: '새 제안' }), '질문: 맞나? · 산출물: 판정표 · 하지 말 것: 새 제안');
  // 여섯 역할 모두 헌장(질문·관점·산출물·하지 않을 일)이 있다
  for (const r of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'])
    for (const k of ['question', 'perspective', 'deliverable', 'must_not']) assert.ok(m.meceCharters[r][k], r + ' ' + k);
});

test('MECE 배정 · 질문표로 등록하면 담당은 자기 질문·헌장과 선행 결과만 받는다', async (t) => {
  const f = fixture(t);
  const duet = await f.browser('duet');
  const dots = await f.browser('dots');
  const base = { request_id: crypto.randomUUID(), title: '캠페인 기획', source: '다음 달 신제품 출시 · 예산 300만 원', roles: ['duet', 'dots'] };
  // 잘못된 항목과 순환은 거절
  await f.denied('/api/jobs', { ...base, tasks: { dots: { deliverable: '판정표' } } }, undefined, 400);
  await f.denied('/api/jobs', { ...base, tasks: { duet: { question: 'a', after: ['dots'] }, dots: { question: 'b', after: ['duet'] } } }, undefined, 400);
  const made = await f.api('/api/jobs', {
    ...base,
    tasks: {
      duet: { question: '목표·일정·예산은?', deliverable: '일정표·예산표' },
      dots: { question: '듀엣 일정표의 날짜와 예산 수치가 맞나?', deliverable: '판정표', must_not: '새 제안', after: ['duet'] },
    },
  });
  assert.equal(made.mece, undefined, '서로 다른 질문 두 개는 경고 없음');
  const brief = async (who) => (await f.api('/role-api/state', undefined, who)).jobs.find((j) => j.id === made.id).brief;
  let b = await brief(dots);
  assert.equal(b.charter.question, '맞는가?');
  assert.equal(b.assignment.question, '듀엣 일정표의 날짜와 예산 수치가 맞나?');
  assert.deepEqual(b.assignment.waiting, ['duet']);
  assert.deepEqual(b.assignment.prior, {});
  assert.match(b.task, /^질문: 듀엣 일정표의 날짜와 예산 수치가 맞나\? · 산출물: 판정표 · 하지 말 것: 새 제안$/);
  // 듀엣이 제출하면 닷츠는 선행 결과를 받는다
  await f.api('/role-api/result', { id: made.id, text: '일정표: 3주 · 예산 280만 원' }, duet);
  b = await brief(dots);
  assert.deepEqual(b.assignment.waiting, []);
  assert.deepEqual(b.assignment.prior, { duet: '일정표: 3주 · 예산 280만 원' });
  // 소유자 화면의 배정 목록에는 한 줄 지시로 보인다
  const own = (await f.api('/api/state')).jobs.find((j) => j.id === made.id).brief;
  assert.equal(own.assignments.find((a) => a.role === 'duet').task, '질문: 목표·일정·예산은? · 산출물: 일정표·예산표');
  // 소유자가 직접 쓴 지시는 피클 지시가 아니라 사용자 지시로 표시한다
  assert.equal(b.assignments[0].by, 'owner');
  // 겹치는 지시와 인원 초과는 등록하되 경고를 돌려준다
  const warned = await f.api('/api/jobs', {
    request_id: crypto.randomUUID(), title: '조사', source: '원문', roles: ['duet', 'muse', 'dots', 'gemini'],
    tasks: { duet: '경쟁사 가격과 출시 일정 조사', gemini: '경쟁사 가격과 출시 일정을 조사' },
  });
  assert.ok(warned.id);
  assert.deepEqual(warned.mece.map((w) => w.code).sort(), ['no_question', 'over_cap', 'overlap']);
});

test('토론 · 새 근거 없이 동의만 하는 발언은 저장하지 않는다', () => {
  const rules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;({debateRules, debateBareAgree})');
  for (const s of ['동의합니다.', '저도 찬성해요!', '위 의견에 전적으로 동의합니다', '공감'])
    assert.equal(rules.debateBareAgree(s), true, s);
  for (const s of ['동의합니다. 지난해 자료에서 평일 저녁 참석률이 12% 높았습니다.', '반대합니다.', '일정 위험이 큽니다.'])
    assert.equal(rules.debateBareAgree(s), false, s);
  let d = rules.debateRules.create('owner', { title: '시간', goal: '비교', rounds: 1, participants: ['pickle', 'duet', 'dots'] }, 1);
  assert.throws(() => rules.debateRules.apply(d, d.turn, { action: 'speak', text: '동의합니다.' }, 2), /근거/);
  d = rules.debateRules.apply(d, d.turn, { action: 'speak', text: '동의합니다. 평일 저녁 자료가 더 많습니다.' }, 2);
  assert.ok(d.messages.some((x) => x.kind === 'speech' || x.text?.includes('평일 저녁')));
});
