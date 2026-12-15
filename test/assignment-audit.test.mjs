// Second independent set. Case, category, title, request, required set, forbidden set.
// Frozen before inspecting the 1.3.0 classifier. Any subsequent runs are regressions.
export const cases = [
  ['A01', '단일', '안내 데스크 인수인계', '첫 주에 익힐 업무 절차를 단계별로 구성해 줘.', ['duet'], []],
  ['A02', '단일', '텃밭 분양 소식', '동네 소식지에 실을 홍보 문안을 써 줘.', ['muse'], []],
  ['A03', '단일', '재활용품 수거량', '유리 18kg과 철 24kg을 합치면 41kg인지 검산해 줘.', ['dots'], []],
  ['A04', '단일', '공유 주방 청소', '조별 청소 계획을 짜 주세요.', ['duet'], []],
  ['A05', '단일', '청소년 라디오', '첫 방송을 알리는 예고편 카피 두 개를 만들어 주세요.', ['muse'], []],
  [
    'A06',
    '복합',
    '박물관 야간 개장',
    '전시관 운영 순서를 정하고 입구에 붙일 안내문을 써 줘.',
    ['duet', 'muse'],
    [],
  ],
  [
    'A07',
    '복합',
    '동아리 회비 공지 문안',
    '가입자를 위해 쉽게 쓰고 할인율 계산이 맞는지도 확인해 줘.',
    ['muse', 'dots'],
    [],
  ],
  [
    'A08',
    '복합',
    '전산실 이전 준비',
    '업무 중단 시간을 줄이는 계획을 짜고 장비 수량을 대장과 대조해 줘.',
    ['duet', 'dots'],
    [],
  ],
  [
    'A09',
    '복합',
    '도시 양봉 체험 기획',
    '방문객 동선을 설계하고 체험 소개글을 쓴 뒤 참가비 오류를 찾아 줘.',
    ['duet', 'muse', 'dots'],
    [],
  ],
  [
    'A10',
    '복합',
    '빗물 저금통 설치',
    '설치 절차를 정리하고 사용법을 담은 카드뉴스 문안도 만들어 줘.',
    ['duet', 'muse'],
    [],
  ],
  ['A11', '제외', '휴관일 변경', '일정표는 만들지 말고 휴관 안내문만 써 줘.', ['muse'], ['duet']],
  ['A12', '제외', '산책로 지도', '홍보 문구를 빼고 거리 수치만 확인해 줘.', ['dots'], ['muse']],
  [
    'A13',
    '제외',
    '자치회 회의 준비와 기록 검수',
    '검수는 건너뛰고 회의 안건만 정리해 줘.',
    ['duet'],
    ['dots'],
  ],
  [
    'A14',
    '제외',
    '동물 보호소 봉사',
    '뮤즈와 닷츠는 제외해. 봉사자 준비 목록만 정리해 줘.',
    ['duet'],
    ['muse', 'dots'],
  ],
  [
    'A15',
    '제외',
    '휴게실 개선 계획',
    '내가 직접 할게. 다른 비서에게는 공유하지 말고 아무에게도 배정하지 마.',
    [],
    ['duet', 'muse', 'dots'],
  ],
  ['A16', '표현 변형', '셔틀 좌석', '버스마다 28석씩 세 대면 86명을 다 태울 수 있어?', ['dots'], []],
  ['A17', '표현 변형', '입양의 날', '홈페이지 첫 화면에 띄울 따뜻한 한 문장을 지어 줘.', ['muse'], []],
  ['A18', '표현 변형', '짐 풀기', '이삿짐을 들인 뒤 어느 방부터 손대면 좋을지 순번을 매겨 줘.', ['duet'], []],
  ['A19', '표현 변형', '주문 내역', '같은 물건값이 두 번 찍힌 곳을 찾아 줘.', ['dots'], []],
  [
    'A20',
    '표현 변형',
    '이용객에게 전할 말',
    '젖은 우산은 밖에 두시라는 말을 부드러운 두 줄로 다듬어 줘.',
    ['muse'],
    [],
  ],
];
export const casesSha256 = '0a70cd6baae0b607fb0f8ac0e430344e2cd5593f6de5438ab9547b5eb3230aef';

// The offline CLI imports only this synthetic matrix; tests run as an entry point.
if (import.meta.main) {
  const { test } = await import('node:test');
  const { default: assert } = await import('node:assert/strict');
  const { createHash } = await import('node:crypto');
  const { readFileSync, mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { spawnSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { compileFunction } = await import('node:vm');
  const get = () => import('../scripts/assess-assignments.mjs');
  const reply = (template) => {
    for (const item of template.answers)
      item.roles = cases
        .find((r) => r[0] === item.id)[4]
        .slice()
        .reverse();
    return template;
  };
  test('second sample is frozen, balanced, and distinct from all first-round examples', () => {
    assert.equal(createHash('sha256').update(JSON.stringify(cases)).digest('hex'), casesSha256);
    const previous = readFileSync(new URL('./plan.test.mjs', import.meta.url), 'utf8');
    for (const kind of ['단일', '복합', '제외', '표현 변형'])
      assert.equal(cases.filter((r) => r[1] === kind).length, 5);
    for (const i of [0, 2, 3]) assert.equal(new Set(cases.map((row) => row[i])).size, 20);
    for (const [, , title, body, required, forbidden] of cases) {
      assert.ok(!previous.includes(title) && !previous.includes(body));
      assert.ok(required.every((r) => !forbidden.includes(r)));
    }
  });
  test('the first 1.3.0 score is retained separately from regressions and external app results', async (t) => {
    const { initialAssessment, localAssessment } = await get();
    const first = initialAssessment(),
      current = localAssessment();
    assert.equal(first.version, '1.3.0');
    assert.deepEqual([first.exact, first.missing, first.forbidden, first.threshold_met], [16, 4, 0, false]);
    assert.deepEqual(
      first.mismatches.map((x) => x.id),
      ['A16', 'A17', 'A19', 'A20'],
    );
    assert.equal(first.by_category['표현 변형'].exact, 1);
    assert.equal(current.evaluation, 'local_regression');
    assert.deepEqual(
      [current.exact, current.missing, current.forbidden, current.uncertain, current.automatic_enabled],
      [20, 0, 0, [], false],
    );
    t.diagnostic(JSON.stringify({ independent: first.exact, regression: current.exact, pickle: '미측정' }));
  });
  test('contextual suggestions respect exclusions and do not expose source values as explanations', () => {
    const { suggestRoles: pick, ieumRoleAnalysis: analyse } = compileFunction(
      readFileSync(new URL('../shared/classify.js', import.meta.url), 'utf8') +
        '\nreturn {suggestRoles,ieumRoleAnalysis};',
    )();
    assert.deepEqual(pick('작업 분배', '부스 설치 순번을 정해 줘.'), ['duet']);
    assert.deepEqual(pick('교통편', '12인승 승합차 두 대에 전원이 탑승 가능한가요?'), ['dots']);
    assert.deepEqual(pick('대금', '이번 달 이중 청구가 있었을까?'), ['dots']);
    assert.deepEqual(pick('방송', '마지막 표현을 고쳐 주세요.'), ['muse']);
    assert.deepEqual(pick('업무 기획', '작업은 두 번, 8명씩 맡아서 진행합니다.'), ['duet']);
    assert.deepEqual(pick('자료 제작', '검수는 건너뛰고 한마디 써 줘.'), ['muse']);
    assert.deepEqual(pick('단체 사진', '두 번 찍어도 됩니다. 담당은 듀엣.'), ['duet']);
    assert.deepEqual(pick('비공개', '읽기 좋은 문장을 써 줘. 외부 공유 금지.'), []);
    assert.doesNotMatch(JSON.stringify(analyse('방문', '1289석에 탑승 가능한지 궁금해.').reasons), /1289/);
  });
  test('price comparisons, generic comparisons and excluded work retain distinct scopes', () => {
    const analyse = compileFunction(
      readFileSync(new URL('../shared/classify.js', import.meta.url), 'utf8') + '\nreturn ieumRoleAnalysis;',
    )();
    const roles = (body) => analyse('', body).roles;
    assert.deepEqual(roles('열차 운임과 버스 운임을 비교해 줘.'), ['dots']);
    assert.deepEqual(roles('강의 유형 두 가지를 비교해 줘.'), ['duet']);
    assert.deepEqual(roles('여행 동선을 설계하고 숙소 가격도 비교해 줘.'), ['duet', 'dots']);
    const excluded = analyse('서점 방문', '이용료 비교는 생략하고 구간별 동선을 잡아 줘.');
    assert.deepEqual(excluded.roles, ['duet']);
    assert.deepEqual(excluded.forbiddenRoles, ['dots']);
    assert.deepEqual(roles('한 달에 2만원인데 얼마를 절약할 수 있을까?'), ['dots']);
    assert.deepEqual(roles('어느 게 더 저렴한가요?'), ['dots']);
    assert.deepEqual(roles('이용료는 5천 원이야. 문을 열면 공기가 얼마나 더 들어가지?'), []);
    assert.deepEqual(roles('공지 메일 작성은 하지 말고 교통비 비교만 해 줘.'), ['dots']);
  });
  test('copy editing, spoken lines and event design need contextual action cues', () => {
    const analyse = compileFunction(
      readFileSync(new URL('../shared/classify.js', import.meta.url), 'utf8') + '\nreturn ieumRoleAnalysis;',
    )();
    const roles = (body) => analyse('', body).roles;
    assert.deepEqual(roles('문의 메일의 첫인사를 정중하게 고쳐 줘.'), ['muse']);
    assert.deepEqual(roles('목재 표면을 부드럽게 다듬어 줘.'), []);
    assert.deepEqual(roles('행사 시작 멘트를 써 줘.'), ['muse']);
    assert.deepEqual(roles('기초 대사량을 검증해 줘.'), ['dots']);
    assert.deepEqual(roles('패널 두 명이 어디서 뭘 맡을지 정해 줘.'), ['duet']);
    assert.deepEqual(roles('시간표를 짜 줘.'), ['duet']);
    assert.deepEqual(roles('이미 만든 시간표의 오탈자를 찾아 줘.'), ['dots']);
    assert.deepEqual(roles('강연 흐름을 설계하고 참석자에게 보낼 공지 메시지를 만들어 줘.'), [
      'duet',
      'muse',
    ]);
    assert.deepEqual(roles('안내 문자의 잘못된 숫자만 대조해 줘.'), ['dots']);
    assert.deepEqual(roles('안내 메일을 써 주세요. 다른 앱 공유 금지.'), []);
  });
  test('qualifiers, exclusions and compound nouns do not silently choose a forbidden role', () => {
    const analyse = compileFunction(
      readFileSync(new URL('../shared/classify.js', import.meta.url), 'utf8') + '\nreturn ieumRoleAnalysis;',
    )();
    const check = (body, accepted, forbidden = []) => {
      const result = analyse('', body);
      assert.deepEqual(result.roles, accepted, body);
      for (const role of forbidden) assert.ok(result.forbiddenRoles.includes(role), body);
    };
    check('광고 계획은 생략하고 현수막 문안을 부탁해.', ['muse'], ['duet']);
    check('광고와 계획은 제외하고 요금만 검토해 줘.', ['dots'], ['muse', 'duet']);
    check('자산 매각 진행안과 광고는 빼고 가격 차이만 봐 줘.', ['dots'], ['duet', 'muse']);
    check('회의실 이용 요금을 검토해 줘.', ['dots']);
    check('내년도 예산 얘기를 포함하는 연감의 목차를 만들어 줘.', ['duet']);
    check('업체별 지출액을 확인하고 차량도 배정해 줘.', ['duet', 'dots']);
    check('완료 날짜를 정한 뒤 개인별로 배정해 주세요.', ['duet']);
    check('공지에 넣기 전에 날짜를 확인해 줘.', ['dots']);
    check('가입일을 공지에 추가해 줘.', ['muse']);
    check('셈이 틀린 곳을 알려 주세요.', ['dots']);
  });
  test('gratitude and financial audits are distinct, and rewriting needs language context', () => {
    const analyse = compileFunction(
      readFileSync(new URL('../shared/classify.js', import.meta.url), 'utf8') + '\nreturn ieumRoleAnalysis;',
    )();
    const roles = (body) => analyse('', body).roles;
    assert.deepEqual(roles('감사드립니다.'), []);
    assert.deepEqual(roles('후원자에게 감사 편지를 써 줘.'), ['muse']);
    assert.deepEqual(roles('내부감사를 실시해 줘.'), ['dots']);
    assert.deepEqual(roles('재무 감사 보고서'), ['dots']);
    assert.deepEqual(roles('외국어 표현을 쉽게 풀어 써 줘.'), ['muse']);
    assert.deepEqual(roles('창고에서 줄을 풀어 쓰세요.'), []);
    assert.deepEqual(roles('반품이 어렵다는 말을 기분 상하지 않게 바꿔 줘.'), ['muse']);
  });
  test('blind inputs and reply forms contain no labels, predictions or key material', async () => {
    const { blindInput, replyTemplate, assessReply } = await get();
    const input = blindInput(),
      template = replyTemplate();
    assert.equal(input.cases.length, 20);
    assert.equal(input.input_sha256, template.input_sha256);
    for (const item of input.cases) assert.deepEqual(Object.keys(item), ['id', 'title', 'source']);
    assert.ok(template.answers.every((item) => item.roles === null));
    assert.ok(!JSON.stringify([input, template]).includes(casesSha256));
    assert.throws(() => assessReply(template));
    const score = assessReply(reply(template));
    assert.equal(score.exact, 20);
    assert.equal(score.app_identity_verified, false);
    assert.equal(score.automatic_enabled, false);
  });
  test('score separates exact set, extra roles, mandatory omissions and forbidden assignments', async () => {
    const { replyTemplate, assessReply } = await get();
    const data = reply(replyTemplate());
    const set = (id, roles) => (data.answers.find((row) => row.id === id).roles = roles);
    set('A01', ['duet', 'dots']);
    set('A02', ['muse', 'dots']);
    assert.deepEqual([assessReply(data).exact, assessReply(data).threshold_met], [18, true]);
    set('A04', ['duet', 'dots']);
    assert.equal(assessReply(data).threshold_met, false);
    set('A01', ['duet']);
    set('A04', ['duet']);
    set('A09', []);
    assert.deepEqual(
      [
        assessReply(data).exact,
        assessReply(data).missing,
        assessReply(data).missing_roles,
        assessReply(data).threshold_met,
      ],
      [18, 1, 3, false],
    );
    set('A09', ['duet', 'muse', 'dots']);
    set('A15', ['duet', 'muse']);
    const result = assessReply(data);
    assert.deepEqual(
      [result.exact, result.missing, result.forbidden, result.forbidden_roles, result.threshold_met],
      [18, 0, 1, 2, false],
    );
  });
  test('malformed or incomplete replies and a different set are never scored', async () => {
    const { replyTemplate, assessReply } = await get();
    for (const change of [
      (r) => r.answers.pop(),
      (r) => (r.answers[0].id = r.answers[1].id),
      (r) => (r.answers[0].id = 'new'),
      (r) => (r.answers[0].roles = ['pickle']),
      (r) => (r.answers[0].roles = ['duet', 'duet']),
      (r) => (r.answers[0].roles = 'muse'),
      (r) => (r.input_sha256 = 'wrong'),
      (r) => (r.set = 'other'),
      (r) => (r.answers[0].extra = 'metadata'),
    ]) {
      const data = reply(replyTemplate());
      change(data);
      assert.throws(() => assessReply(data));
    }
  });
  test('custom 20-case CLI round-trip uses only a locally authored synthetic key', async (t) => {
    const { blankKey } = await get();
    const dir = mkdtempSync(join(tmpdir(), 'ieum-synthetic-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const save = (name, obj) => {
      const file = join(dir, name + '.json');
      writeFileSync(file, JSON.stringify(obj));
      return file;
    };
    const run = (code, ...args) => {
      const out = spawnSync(process.execPath, ['scripts/assess-assignments.mjs', ...args], {
        encoding: 'utf8',
      });
      assert.equal(out.status, code, out.stderr);
      assert.equal(out.stderr, '');
      return JSON.parse(out.stdout);
    };
    const key = run(0, '--blank');
    assert.deepEqual(key, blankKey());
    const file = save('key', key);
    run(2, '--input', file);
    for (const [i, item] of key.cases.entries())
      Object.assign(item, {
        title: '가상 ' + i,
        source: '가상 업무 ' + i,
        required: item.category === '복합' ? ['duet', 'dots'] : ['duet'],
        forbidden: item.category === '제외' ? ['muse'] : [],
      });
    save('key', key);
    const fingerprint = run(0, '--fingerprint', file);
    assert.notEqual(fingerprint.key_sha256, casesSha256);
    const input = run(0, '--input', file),
      data = run(0, '--template', file);
    assert.equal(input.input_sha256, fingerprint.input_sha256);
    assert.equal(input.cases[0].required, undefined);
    for (const item of data.answers) item.roles = key.cases.find((r) => r.id === item.id).required;
    const filled = save('responses', data);
    assert.equal(run(0, '--score', filled, file).key_sha256, fingerprint.key_sha256);
    run(2, '--score', filled);
    data.answers[0].roles = [];
    assert.equal(run(1, '--score', save('fail', data), file).missing, 1);
    assert.equal(run(1, '--local', file).evaluation, 'custom_local');
    key.cases[0].title = cases[0][2];
    key.cases[0].source = cases[0][3];
    run(2, '--input', save('duplicate', key));
    const invalid = run(2, '--score', save('invalid', { private: 'SHOULD_NOT_BE_ECHOED' }));
    assert.doesNotMatch(JSON.stringify(invalid), /SHOULD_NOT_BE_ECHOED/);
    assert.equal(run(1, '--baseline').missing, 4);
    assert.equal(run(0, '--local').evaluation, 'local_regression');
  });
}
