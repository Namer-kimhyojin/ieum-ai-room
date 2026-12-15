import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Frozen before changing the classifier. Five independent examples each of
// single, compound, constrained and paraphrased requests. No real app calls.
// Columns are title, source, required roles, forbidden roles.
const heldOut = [
  ['지역 간담회 진행 계획', '진행 순서를 정리해 주세요.', ['duet'], []],
  ['마을 영화제 초대장', '관객에게 보낼 문구를 써 주세요.', ['muse'], []],
  ['결산 검증', '대관료와 장비비 총액을 확인해 주세요.', ['dots'], []],
  ['연수 체크리스트', '현장 인력의 할 일을 나눠 줘.', ['duet'], []],
  ['채용 공고 교정', '오탈자를 찾아 주세요.', ['dots'], []],
  ['독서 캠프 기획', '초대 글도 작성해 줘.', ['duet', 'muse'], []],
  ['포스터 초안', '개최일과 비용을 검토해 줘.', ['muse', 'dots'], []],
  ['예산 점검', '운영계획서와 모집 안내문도 필요해.', ['duet', 'muse', 'dots'], []],
  ['보도자료와 일정표', '행사 개요를 함께 담아 줘.', ['duet', 'muse'], []],
  ['마을축제 실행계획', '합계 오류도 찾아 봐.', ['duet', 'dots'], []],
  ['지원사업 계획과 정산', '정산은 하지 말고 일정만 정리해 줘.', ['duet'], ['dots']],
  ['공방 행사', 'SNS 문구는 생략하고 비용만 확인해 줘.', ['dots'], ['muse']],
  ['프로그램 일정과 홍보', '일정은 제외해. 소개글을 부탁해.', ['muse'], ['duet']],
  ['검토 없이 초대장 제작', '주민 초대 문안을 작성해 줘.', ['muse'], ['dots']],
  ['운영안과 캠페인 문구', '홍보는 필요 없고 검산도 빼 줘.', ['duet'], ['muse', 'dots']],
  ['도서관 첫 방문', '방문객에게 전할 환영 메시지를 만들어 줘.', ['muse'], []],
  ['교실 배치', '어떤 순서로 진행할지 짜 줘.', ['duet'], []],
  ['청구서', '품목별 금액을 모두 더해 이상이 있는지 찾아 줘.', ['dots'], []],
  ['공모전 알림', '참여를 독려하는 짧은 글을 써 줘.', ['muse'], []],
  ['일하는 방식', '누가 무엇을 언제 할지 정해 줘.', ['duet'], []],
];
const heldOutDigest = '55732ad5ed1622fb4c9b570e8f7d55b851984b5652de6e06ae477a70c9549dae';

// Baseline copied from shared/classify.js in 1.2.0, with a different function name.
function baseline(title, source = '') {
  const label = String(title || '')
    .normalize('NFKC')
    .toLowerCase();
  const body = String(source || '')
    .normalize('NFKC')
    .toLowerCase();
  const rules = [
    [
      'duet',
      /기획|계획|준비|분석|일정|절차|할 일|체크리스트|실행|운영|프로젝트|회의|정리|요약|비교|전략|plan|agenda|checklist|summar/,
    ],
    [
      'muse',
      /홍보|문안|안내문|뉴스레터|게시물|캡션|카피|글쓰기|초대장|포스터|보도자료|초안|콘텐츠|소셜|sns|블로그|광고|카드뉴스|초대 문구|초대글|소개글|copywriting|draft|promotion|caption|invitation/,
    ],
    [
      'dots',
      /검토|점검|검증|확인|팩트|사실|대조|검수|교정|오탈자|오류|불일치|정확|수치|숫자|계산|예산|감사|review|audit|check|verify|validat/,
    ],
  ];
  const matches = (text) => rules.filter(([, re]) => re.test(text)).map(([key]) => key);
  const byTitle = matches(label);
  const found = byTitle.length ? byTitle : matches(body);
  // Tasks with no recognizable purpose get a single planning role.
  return found.length ? found : ['duet'];
}

function measure(classify) {
  const metrics = { exact: 0, missing: 0, forbidden: 0, total: heldOut.length };
  for (const [title, source, required, forbidden] of heldOut) {
    const roles = classify(title, source);
    const missing = required.some((role) => !roles.includes(role));
    if (!missing && roles.length === required.length) metrics.exact++;
    if (missing) metrics.missing++;
    if (forbidden.some((role) => roles.includes(role))) metrics.forbidden++;
  }
  return metrics;
}

test('frozen local comparison and regression after the first evaluation', (t) => {
  assert.equal(createHash('sha256').update(JSON.stringify(heldOut)).digest('hex'), heldOutDigest);
  const before = measure(baseline);
  const after = measure(suggestRoles);
  assert.deepEqual(before, { exact: 10, missing: 7, forbidden: 3, total: 20 });
  // H15 exposed a missed Korean exclusion with a space. The first score
  // remains the independent evaluation. Replays are regression checks only.
  const firstEvaluation = { exact: 19, missing: 0, forbidden: 1, total: 20 };
  assert.equal(after.forbidden, 0);
  assert.equal(after.missing, 0);
  assert.ok(after.exact >= 18);
  t.diagnostic(JSON.stringify({ baseline: before, firstEvaluation, regression: after, pickle: '미측정' }));
});

const sourceText = (path) => readFileSync(new URL('../shared/' + path + '.js', import.meta.url), 'utf8');
// The deployed browser and Worker concatenate these declarations.
const { suggestRoles, ieumRoleAnalysis, composePlan, validateGraph, dependentIds } = Function(
  sourceText('classify') +
    '\n' +
    sourceText('plan') +
    '\nreturn {suggestRoles,ieumRoleAnalysis,composePlan,validateGraph,dependentIds};',
)();

const formatSet = ['docx', 'xlsx', 'pdf'];
const planInput = {
  title: '시민 교육',
  request:
    '운영계획서와 예산표, 참가 안내문을 만들고 금액과 정원을 검증해 주세요. 외부 게시와 발송은 하지 마세요.',
  formats: formatSet,
  registration: '',
};

test('the supplied development examples cover single, combined, excluded and paraphrased tasks', () => {
  const rows = [
    ['운영계획', '강사와 진행 순서를 정리해 줘.', 'duet'],
    ['행사 예산 검토', '항목별 합계를 대조해 줘.', 'dots'],
    ['SNS 홍보 문안', '모집 글을 써 줘.', 'muse'],
    ['회의 일정', '세 부서의 일정을 정리해 줘.', 'duet'],
    ['오탈자 점검', '행사 이름을 원문과 대조해 줘.', 'dots'],
    ['교육 운영계획', '참여자 안내문을 쓰고 예산도 검증해 줘.', 'duet muse dots'],
    ['행사 홍보', '세부 일정표도 만들어 줘.', 'duet muse'],
    ['예산 검토와 실행계획', '추진 절차와 금액을 함께 봐 줘.', 'duet dots'],
    ['모집 행사', '안내문을 작성하고 정원 수치를 검증해 줘.', 'muse dots'],
    ['정산 검증', '내부 보고용 회의 안건도 정리해 줘.', 'duet dots'],
    ['홍보 제외 예산만 검토', '총액이 맞는지 대조해 줘.', 'dots'],
    ['포스터는 빼고 운영계획만', '위치와 강사 배치를 정해 줘.', 'duet'],
    ['모집 행사', '기획 없이 안내문만 작성해 줘.', 'muse'],
    ['예산 검토 생략', '초대 문구만 써 줘.', 'muse'],
    ['강연 준비', '준비 목록은 필요 없어. 수치만 확인해 줘.', 'dots'],
    ['숫자가 맞나', '항목을 다시 더해 줘.', 'dots'],
    ['사람을 모으는 한 줄', '눈길을 끄는 모집 글을 써 줘.', 'muse'],
    ['차례 짜기', '어떤 일을 먼저 할지 순서를 잡아 줘.', 'duet'],
    ['장부 맞추기', '영수증과 총액이 같은지 봐 줘.', 'dots'],
    ['첫 수업 알리기', '새 수강생에게 보낼 환영 글을 써 줘.', 'muse'],
  ];
  for (const [title, body, names] of rows)
    assert.deepEqual(suggestRoles(title, body), names.split(' '), title);
});

test('legacy classification defaults, explicit requests and conflicting instructions', () => {
  assert.deepEqual(suggestRoles('행사 준비 계획과 사실 검증', '가상 강연'), ['duet', 'dots']);
  assert.deepEqual(suggestRoles('간단한 부탁'), ['duet']);
  assert.deepEqual(suggestRoles('안내문', '닷츠에게만 맡겨 줘'), ['dots']);
  assert.deepEqual(suggestRoles('홍보', '담당은 듀엣과 뮤즈'), ['duet', 'muse']);
  assert.deepEqual(suggestRoles('준비 계획', '듀엣 제외, 닷츠 제외, 뮤즈 제외'), []);
  assert.deepEqual(suggestRoles('기획', '뮤즈에게 맡겨 줘. 뮤즈는 제외해.'), []);
  assert.deepEqual(suggestRoles('포스터', '외부 공유 금지'), []);
  assert.deepEqual(suggestRoles('CHECKLIST', '소개글도 작성'), ['duet', 'muse']);
  for (const denial of ['빼 줘', '빼주세요', '빼 줄래', '빼세요', '빼']) {
    assert.deepEqual(suggestRoles('운영 계획과 검수', '검수는 ' + denial + '.'), ['duet']);
  }
  assert.deepEqual(suggestRoles('운영 계획', '제목만 공유하세요.'), []);
  assert.deepEqual(suggestRoles('안내문', '연락처는 공유하지 마세요.'), []);
  assert.ok(ieumRoleAnalysis('무제').uncertain);
  assert.ok(
    ieumRoleAnalysis('홍보 제외 예산만 검토').reasons.some((r) => r.includes('홍보') && r.includes('제외')),
  );
  assert.ok(ieumRoleAnalysis('제안', '홍보를 할까?').conflicts.length);
});

test('proposal is inert, output-specific and has no raw or unverified fields in its explanation', () => {
  const d = { ...planInput, title: '시민 교육 <private>', sources: { title: 'secret' } };
  const original = structuredClone(d);
  const plan = composePlan(d);
  assert.deepEqual(d, original);
  assert.deepEqual(plan.roles, ['duet', 'muse', 'dots']);
  assert.equal(plan.requiresConfirmation, true);
  assert.equal(plan.steps.length, 4);
  assert.deepEqual(plan.conflicts, []);
  assert.ok(plan.missing.includes('registration'));
  assert.ok(plan.reasons.some((r) => r.includes('발송')));
  assert.ok(plan.reasons.some((r) => r.includes('신청 방법')));
  assert.doesNotMatch(JSON.stringify(plan), /<private>|secret/);
  assert.deepEqual(
    plan.steps.map((s) => s.id),
    ['docx', 'xlsx', 'pdf', 'review'],
  );
  for (const step of plan.steps) {
    assert.ok(step.label && step.check && step.output && step.fields.length);
    assert.ok(!step.fields.includes('request'));
    assert.ok(!Object.hasOwn(step, 'status'));
  }
  assert.deepEqual(plan.steps.at(-1).needs, formatSet);
  assert.deepEqual(dependentIds(plan.steps, 'xlsx'), ['review']);
  assert.deepEqual(dependentIds(plan.steps, 'docx'), ['pdf', 'review']);
});

test('respect structured choices, report exclusions, prevent private fields and avoid permission expansion', () => {
  const make = (request, options = {}) => composePlan({ ...planInput, request, ...options });
  const noRemote = make('외부 공유는 하지 마세요.');
  assert.deepEqual(noRemote.steps, []);
  assert.equal(noRemote.forbiddenRoles.length, 4);
  const scope = make('듀엣에게만 공유');
  assert.deepEqual(scope.roles, ['duet']);
  assert.ok(scope.forbiddenRoles.includes('pickle'));
  assert.deepEqual(make('홍보 제외 예산만 검토').roles, ['dots']);
  assert.deepEqual(make('예산 검토만 요청하고 외부 발송은 하지 마세요.').roles, ['dots']);
  assert.deepEqual(make('예산 검토', { requestedRoles: ['muse'] }).roles, ['muse']);
  const noMuse = make('뮤즈를 지정합니다.', { excludedRoles: ['muse'] });
  assert.ok(noMuse.conflicts.length);
  assert.ok(!noMuse.roles.includes('muse'));
  const restricted = make('예산, 연락처는 공유하지 마세요.');
  for (const field of ['budget', 'items', 'registration', 'manager']) {
    assert.ok(restricted.forbiddenFields.includes(field), field);
    assert.ok(restricted.steps.every((s) => !s.fields.includes(field)));
  }
  const whitelist = make('제목과 정원만 공유하세요.');
  for (const step of whitelist.steps) assert.ok(step.fields.every((f) => ['title', 'capacity'].includes(f)));
  assert.deepEqual(make('공유 대상은 뮤즈만').roles, ['muse']);
  const narrow = make('듀엣에게 제목만 공유해 주세요.');
  assert.deepEqual(narrow.roles, ['duet']);
  assert.ok(narrow.steps.every((s) => s.fields.length === 1 && s.fields[0] === 'title'));
  assert.ok(restricted.forbiddenFields.includes('request'));
  const incomplete = make('', {
    registration: '미정',
    confirmed: { registration: true },
    sources: { registration: '담당자' },
  });
  assert.ok(incomplete.missing.includes('registration'));
  assert.ok(make('참가 안내문을 작성해 주세요.', { formats: ['docx'] }).conflicts.length);
  assert.ok(make('참가 안내문 제외').conflicts.length);
  assert.deepEqual(make('닷츠 제외', { excludedRoles: ['muse', 'duet'] }).steps, []);
  const blocked = make('뮤즈는 제외', { requestedRoles: ['muse'] });
  assert.ok(blocked.conflicts.length);
  assert.deepEqual(blocked.steps, []);
});

test('cycles, malformed edges and cross-project dependencies are rejected before traversal', () => {
  const step = (id, ...needs) => ({ id, needs });
  for (const bad of [
    null,
    [null],
    [step('')],
    [{ id: 'a' }],
    [step('a'), step('a')],
    [step('a', 'unknown')],
    [step('a', 'a')],
    [step('a', 'b'), step('b', 'a')],
    [step('a'), step('b', 'a', 'c'), step('c', 'b')],
    [step('a'), step('b', 'a', 'a')],
    [
      { ...step('a'), project_id: 1 },
      { ...step('b', 'a'), project_id: 2 },
    ],
  ])
    assert.throws(() => validateGraph(bad));
  assert.equal(validateGraph([]), true);
  const graph = [
    step('last', 'left', 'right'),
    step('right', 'top'),
    step('top'),
    step('left', 'top'),
    step('other'),
  ];
  assert.equal(validateGraph(graph), true);
  assert.deepEqual(dependentIds(graph, 'right'), ['last']);
  assert.deepEqual(new Set(dependentIds(graph, 'top')), new Set(['left', 'right', 'last']));
  assert.deepEqual(dependentIds(graph, 'other'), []);
  assert.throws(() => dependentIds(graph, 'unknown'));
});

test('combined actions preserve each verb and keep drafting separate from checking a supplied source', () => {
  const cases = [
    ['부품 내역을 비교하고 입고 동선을 설계해 줘.', ['duet', 'dots']],
    ['이벤트 경로를 구상하고 알림 이메일을 쓰고 남은 수량을 계산해 줘.', ['duet', 'muse', 'dots']],
    ['기존 안내문에 적힌 가격과 말미 날짜가 맞는지 확인해 줘.', ['dots']],
    ['장비 목록 중 빠진 항목을 찾아 줘.', ['dots']],
    ['지난번 기획안의 비용 산출 근거를 검토해 줘.', ['dots']],
    ['발송 일정은 이미 확정됐어. 사과문을 작성해 줘.', ['muse']],
    ['회의 참가자에게 보낼 우천 시 변경 안내 메일을 부탁해.', ['muse']],
    ['전시장 운영시간을 적은 입구 안내문을 써 주세요.', ['muse']],
    ['좌석 92개 중 86개가 찼어. 몇 명이 더 앉을 수 있어?', ['dots']],
    ['모임 역할을 나눠 주고, 참여자에게 보낼 문자도 작성해 줘.', ['duet', 'muse']],
    ['산출물 목차를 작성해 줘.', ['duet']],
    ['지출 내역 비교는 생략하고 강좌 시간표를 짜 줘.', ['duet']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(ieumRoleAnalysis('', text).roles, expected, text);
});

test('owner reservations, named exclusions and exclusive lists have distinct scopes', () => {
  for (const [text, expected] of [
    ['내가 직접 할게.', []],
    ['이건 직접 처리', []],
    ['아무에게도 배정하지 마.', []],
    ['누구한테도 넘기지 말아 줘.', []],
    ['닷츠와 듀엣 중 누가 맡을지 고민이야.', []],
    ['검증은 제가 직접 할게요. 운영 계획을 짜 주세요.', ['duet']],
    ['홍보와 문구는 내가 할 테니 인원 배정과 예산 검산을 부탁해.', ['duet', 'dots']],
    ['기획은 이번에 안 해. 초청장 써 줘.', ['muse']],
    ['듀엣, 뮤즈는 빼야 해. 청구 내역을 검토해 줘.', ['dots']],
    ['예산은 제외하고 안내문과 일정만 만들자.', ['duet', 'muse']],
    ['자료 공유 없이 출장 계획을 써 줘.', []],
  ])
    assert.deepEqual(suggestRoles('', text), expected, text);
  const result = ieumRoleAnalysis('외부 발표', '검산은 내가 직접 할게요.', ['dots']);
  assert.equal(result.uncertain, true);
  assert.ok(result.conflicts.length);
  assert.deepEqual(result.roles, []);
});

test('workflow labels and lesson topics do not request an audit on their own', () => {
  const cases = [
    ['입장권 확인부터 좌석 안내까지 역할을 나눠 주세요.', ['duet']],
    ['본인 확인 절차와 명찰 배부 순서를 잡아 주세요.', ['duet']],
    ['예약 확인 여부를 출입 기록과 대조해 주세요.', ['dots']],
    ['예약을 확인해 주세요.', ['dots']],
    ['차표 확인 후 승객 인원과 빈자리 합계를 검산해 줘.', ['dots']],
    ['가정 예산 편성 강좌의 홍보 문구를 작성해 주세요.', ['muse']],
    ['과일 가격을 계산해 보는 실습의 소개글을 써 줘.', ['muse']],
    ['참가비와 교육비 총액을 검토하고 초대장을 써 주세요.', ['muse', 'dots']],
    ['숫자 교실의 포스터를 만들고 장소 대관료를 검산해 줘.', ['muse', 'dots']],
  ];
  for (const [text, expected] of cases) assert.deepEqual(ieumRoleAnalysis('', text).roles, expected, text);
});

test('spoken drafts, past speech and tone edits are scoped to the requested action', () => {
  const cases = [
    ['개회사 대신 뭐라고 말하면 좋을까요?', ['muse']],
    ['회장님에게 뭐라고 답장하면 좋을지 알려 줘.', ['muse']],
    ['어르신들께 어떤 말로 인사드려야 할지 알려 줘.', ['muse']],
    ['입구에서 뭐라고 안내할까?', ['muse']],
    ['뭐라고 쓰면 좋을까요?', ['muse']],
    ['안내원이 뭐라고 말했는지 녹음과 대조해 줘.', ['dots']],
    ['메신저에 보낼 말을 덜 사무적으로 손봐 줘.', ['muse']],
    ['학습 순서를 짜고 마칠 때 어떤 말로 인사드리면 좋을지 적어 줘.', ['duet', 'muse']],
    ['손잡이가 딱딱해. 좀 덜 딱딱하게 바꿔 줘.', []],
    ['말할 내용을 간결하게 고쳐 주세요.', ['muse']],
  ];
  for (const [text, expected] of cases) {
    const result = ieumRoleAnalysis('', text);
    assert.deepEqual(result.roles, expected, text);
    assert.deepEqual(result.conflicts, [], text);
  }
  assert.ok(ieumRoleAnalysis('', '누가 맡을지 고민 중이야. 첫마디는 뭐라고 쓰면 좋을까?').conflicts.length);
});

test('form design is independent of checking filled-in figures and repetition counts', () => {
  for (const [text, roles, excluded] of [
    ['정산서 서식을 새로 만들지 마세요. 세 차례 지급한 수당의 합계를 검산해 주세요.', ['dots'], ['duet']],
    ['정산서 서식을 설계하고 영수증을 검토해 줘.', ['duet', 'dots'], []],
    ['예산 서식은 설계하지 말고 이번 달 비용을 계산해 줘.', ['dots'], ['duet']],
    ['신청서 입력란을 정해 주고 안내 메일을 작성해 줘.', ['duet', 'muse'], []],
    ['신청서 항목과 영수증 기재 내용을 대조해 주세요.', ['dots'], []],
    ['두 차례 발송할 초대장을 써 줘.', ['muse'], []],
    ['두 차례 수업의 진행 순서를 짜 줘.', ['duet'], []],
  ]) {
    const result = ieumRoleAnalysis('', text);
    assert.deepEqual(result.roles, roles, text);
    assert.deepEqual(result.forbiddenRoles, excluded, text);
  }
});

test('distinguish an editing sample, a notice, and an instruction to locate an error', () => {
  for (const [text, roles] of [
    ['청소와 정리 정돈 순서를 짜 주세요.', ['duet']],
    ['“재료비를 계산해 주세요”를 자연스럽게 다듬어 주세요.', ['muse']],
    ['“준비물은 각자”라는 표현을 다정하게 고쳐 주세요. 시간표도 짜 줘.', ['duet', 'muse']],
    ['마감일을 알릴 두세 문장도 부탁해요.', ['muse']],
    ['아이들이 설 두 줄을 배치해 줘.', ['duet']],
    ['안내판에서 잘못 적힌 부분을 알려 주세요.', ['dots']],
    ['잘못된 습관에 대한 문자 초안을 써 주세요.', ['muse']],
    ['초대장에 잘못된 부분을 짚어 줘.', ['dots']],
    ['잘못 적힌 연락처를 찾아 줘. 정정 메일을 써 줘.', ['muse', 'dots']],
  ])
    assert.deepEqual(ieumRoleAnalysis('', text).roles, roles, text);
});

test('time allocation and a separate writing request retain both roles', () => {
  for (const [text, roles] of [
    ['45분을 어떻게 나눠 쓸지 짜 줘. 끝인사 문구도 써 줘.', ['duet', 'muse']],
    ['한 시간을 어떻게 나눠 쓸지 알려 줘.', ['duet']],
    ['45분 강연의 환영 인사말을 써 줘.', ['muse']],
  ])
    assert.deepEqual(ieumRoleAnalysis('', text).roles, roles, text);
});
