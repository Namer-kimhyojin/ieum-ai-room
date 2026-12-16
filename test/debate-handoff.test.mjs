import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise the real app's action routing and editor. Only the DOM and API are local doubles.
const read = (path) => readFileSync(path, 'utf8');
const script = [
  ...['classify', 'plan', 'compose', 'documents', 'notice', 'hangul', 'presentation', 'poster'].map((name) =>
    read('shared/' + name + '.js'),
  ),
  read('shared/debate.js'),
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS={};',
  'const discussion={show(){},reset(){}};',
  ...['debate-handoff', 'app', 'compose', 'files'].map((name) => read('ui/' + name + '.js')),
  "mode='debate';role='owner';state={role,compose_workspace:'workspace1',agents:[],jobs:[]};",
  "({handoff:debateHandoff,debateRules,click,composer,state,example:composeExample,setRole(value){role=value;},back(){mode='debate';},edit(){mode='compose';return composer.page();},login})",
].join('\n;\n');
const room = {
  id: 12,
  version: 8,
  status: 'final',
  participants: ['pickle', 'muse', 'dots'],
  title: '예시 <강연>',
  goal: '내부 논의',
  messages: [
    { text: '비공개 발언' },
    {
      id: 1,
      round: 1,
      kind: 'speech',
      role: 'muse',
      text: '청소년과 가족을 위한 행사입니다. 내부 메모는 제외합니다.',
    },
    { id: 2, round: 1, kind: 'question', role: 'dots', text: '접근 경로를 확인했나요?' },
    { id: 3, round: 1, kind: 'answer', role: 'muse', text: '행사장 앞 버스 정류장을 이용하세요.' },
    { id: 4, round: 2, kind: 'note', role: 'owner', text: '관리자 의견 <확인> & 검토' },
    { id: 5, round: 2, kind: 'system', role: 'owner', text: '시스템 기록' },
    { id: 6, round: 2, kind: 'vote', role: 'muse', text: '투표 이유' },
  ],
  files: [{ name: '예산.xlsx' }],
  report: {
    summary: '시간 조정',
    agreement: '오후 선호',
    pending: '장소 재확인',
    recommendation: '대관 일정 확인',
    dissent: '오전도 검토',
  },
};
const decode = (s) =>
  s
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&');
function setup(backend = () => ({ job_id: 19 })) {
  const calls = [],
    history = [],
    nodes = {},
    content = {},
    buttons = {};
  const modal = {
    open: false,
    addEventListener() {},
    showModal() {
      this.open = true;
    },
    close() {
      this.open = false;
    },
    contains(btn) {
      return Object.values(buttons).includes(btn);
    },
    set innerHTML(value) {
      this.html = value;
      for (const k in content) delete content[k];
      for (const k in buttons) delete buttons[k];
      for (const m of value.matchAll(
        /<(input|textarea|select|section|small|p|details)\b[^>]*\bid="([^"]+)"[^>]*>/g,
      )) {
        const tag = m[1],
          key = m[2];
        const rest = value.slice(m.index + m[0].length);
        const v =
          tag === 'textarea'
            ? rest.split('</textarea>')[0]
            : tag === 'select'
              ? rest.match(/option value="([^"]+)" selected/)?.[1]
              : m[0].match(/value="([^"]*)"/)?.[1];
        content['#' + key] = {
          value: decode(v || ''),
          checked: m[0].includes(' checked'),
          focus() {
            this.focused = true;
          },
          setAttribute(name, val) {
            this[name] = val;
          },
          addEventListener(name, fn) {
            this[name] = fn;
          },
        };
      }
      for (const [, a] of value.matchAll(/data-action="([^"]+)"/g)) buttons[a] = { dataset: { action: a } };
    },
  };
  nodes['#root'] = { removeAttribute() {} };
  nodes['#notice'] = {};
  nodes['#modal'] = modal;
  const app = runInNewContext(script, {
    crypto,
    Response,
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    location: new URL('https://local.example/room#debate'),
    window: { addEventListener() {}, scrollTo() {} },
    history: {
      replaceState(a, b, url) {
        history.push(url);
      },
    },
    document: {
      querySelector: (id) => content[id] || nodes[id] || null,
      querySelectorAll: () => [],
      addEventListener() {},
    },
    setInterval() {},
    clearTimeout() {},
    setTimeout() {},
    async fetch(path, options) {
      if (path === '/api/state') return new Promise(() => {});
      const body = JSON.parse(options.body);
      calls.push({ path, body, headers: options.headers });
      return Response.json(await backend(body));
    },
  });
  return {
    ...app,
    nodes,
    calls,
    modal,
    history,
    buttons,
    field: (key) => content['#dh-' + key],
    choose(key, value) {
      const node = content['#dh-' + key];
      node.value = value;
      node.onchange();
    },
    compose(op, id) {
      return app.click({ dataset: { action: 'compose-op', value: op, id } });
    },
    hit: (op) => app.click(buttons['debate-' + op]),
  };
}

test('최종 보고를 연 관리자만 후속 업무와 문서 초안을 시작할 수 있다', () => {
  const t = setup();
  for (const f of [t.handoff.job, t.handoff.document]) {
    for (const fields of [
      { status: 'open' },
      { status: 'report' },
      { report: null },
      { id: 0 },
      { version: undefined },
    ]) {
      assert.throws(() => f({ ...room, ...fields }), /최종 보고/);
    }
    t.setRole('pickle');
    assert.throws(() => f(room), /관리자/);
    t.setRole('owner');
  }
  assert.throws(() => t.handoff.job({ ...room, job_id: 99 }), /이미/);
  assert.equal(t.modal.open, false);
  assert.equal(t.calls.length, 0);
});

test('선택한 담당과 편집한 원문만 승인 후 전달하고 목록을 갱신한다', async () => {
  let refreshed = 0;
  const t = setup();
  t.handoff.job(room, () => refreshed++);
  assert.equal(t.calls.length, 0);
  assert.equal(t.field('title').value, room.title);
  assert.equal(t.field('workflow').value, 'sequential');
  assert.equal(t.field('muse').checked, false);
  assert.equal(t.field('dots').checked, false);
  assert.equal(t.field('pickle'), undefined);
  assert.equal(t.field('duet'), undefined);
  assert.doesNotMatch(t.modal.html, /비공개 발언|예산.xlsx|<강연>|내부 논의/);
  for (const k of ['agreement', 'dissent', 'pending', 'recommendation'])
    assert.ok(t.field('source').value.includes(room.report[k]));
  await assert.rejects(t.hit('job-save'), /담당/);
  t.field('muse').checked = true;
  t.field('workflow').value = 'parallel';
  t.field('title').value = '가'.repeat(161);
  await assert.rejects(t.hit('job-save'), /제목/);
  t.field('title').value = '  새 제목  ';
  t.field('source').value = '가'.repeat(20001);
  await assert.rejects(t.hit('job-save'), /원문/);
  t.field('source').value = '확인한 자료';
  await t.hit('job-save');
  assert.equal(t.calls.length, 1);
  const { path, headers, body } = t.calls[0];
  assert.equal(path, '/api/debate');
  assert.equal(headers['X-Ieum-Workspace'], 'workspace1');
  assert.match(body.request_id, /^[a-f0-9-]{36}$/);
  assert.deepEqual(body, {
    action: 'followup',
    id: 12,
    version: 8,
    request_id: body.request_id,
    title: '새 제목',
    source: '확인한 자료',
    roles: ['muse'],
    workflow: 'parallel',
    consent: true,
  });
  assert.equal(refreshed, 1);
  assert.match(t.nodes['#notice'].textContent, /#19/);
  assert.equal(t.modal.open, false);
});

test('응답 유실 시 같은 요청 번호로 재시도하고 이중 제출을 막는다', async () => {
  let attempt = 0,
    finish;
  const t = setup(() => {
    if (!attempt++) throw Error('응답 유실');
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  t.handoff.job(room, () => {
    throw Error('갱신 실패');
  });
  t.field('dots').checked = true;
  await assert.rejects(t.hit('job-save'), /유실/);
  const inFlight = t.hit('job-save');
  await t.hit('job-save');
  assert.equal(t.calls.length, 2);
  assert.deepEqual(t.calls[0].body, t.calls[1].body);
  finish({ job_id: 44 });
  await inFlight;
  assert.match(t.nodes['#notice'].textContent, /#44.*새로고침/);
});

test('독립된 새 초안을 열고 출처만 표시하며 저장과 담당 지정은 하지 않는다', async () => {
  const t = setup();
  t.handoff.document(room);
  assert.equal(t.field('discard'), undefined);
  assert.equal(t.field('purpose').value, room.report.summary);
  assert.equal(t.field('preparation').value, room.report.pending);
  assert.equal(t.field('request').value, room.report.recommendation);
  t.field('purpose').value = '참석률 높이기';
  await t.hit('doc-save');
  assert.equal(t.modal.open, false);
  assert.equal(t.calls.length, 0);
  assert.deepEqual(t.history, ['/room#compose']);
  assert.equal(t.composer.hasLocalDraft(), true);
  const page = t.nodes['#root'].innerHTML;
  assert.match(page, /저장 전/);
  assert.match(page, /토론 #12 최종 보고/);
  assert.match(page, /예시 &lt;강연&gt;/);
  assert.match(page, /참석률 높이기/);
  assert.match(page, /장소 재확인/);
  assert.match(page, /대관 일정 확인/);
  assert.doesNotMatch(page, /비공개 발언|예산\.xlsx|data-cp="(confirmed|requestedRoles)\.\w+" checked/);
});

test('이전 토론도 일곱 방식별 결론 서식으로 후속 업무와 문서 출처를 표시한다', async () => {
  const titles = new Set();
  for (const mode of Object.keys(setup().debateRules.modes)) {
    const t = setup();
    const d = { ...room, mode, options: [], votes: {} };
    const { title, labels } = t.debateRules.conclusion(d);
    titles.add(title);
    t.handoff.job(d);
    assert.ok(t.field('source').value.includes('[' + labels.dissent + ']\n' + d.report.dissent));
    await t.hit('handoff-cancel');
    t.handoff.document(d);
    for (const label of Object.values(labels)) assert.ok(t.modal.html.includes(label));
    assert.ok(t.modal.html.includes(title));
    await t.hit('doc-save');
    assert.ok(t.composer.page().includes([labels.summary, labels.pending, labels.recommendation].join('·')));
    assert.equal(t.calls.length, 0);
  }
  assert.equal(titles.size, 7);
});

test('결론 형식에 맞춘 보고 제목과 이견을 보존하고 판단 참고는 선택한 경우에만 복사한다', async () => {
  const conclusion = {
    title: '심사 의견',
    labels: {
      summary: '심사 요지',
      agreement: '공통 평가',
      dissent: '소수 의견',
      pending: '재검토 항목',
      recommendation: '심사 권고',
    },
    signal: '두 안이 동점입니다.',
    caution: '집계는 참고 자료입니다. <확인>',
  };
  const d = { ...room, mode: 'jury', conclusion };
  const t = setup();
  t.handoff.job(d);
  const source = t.field('source').value;
  assert.match(source, /\[소수 의견\]\n오전도 검토/);
  assert.match(source, /\[심사 권고\]\n대관 일정 확인/);
  assert.doesNotMatch(source, /참고 자료|동점|내부 메모/);
  await t.hit('handoff-cancel');
  t.handoff.document(d);
  assert.match(t.modal.html, /심사 의견/);
  assert.match(t.modal.html, /목적 · 심사 요지/);
  assert.match(t.modal.html, /준비 사항 · 재검토 항목/);
  assert.match(t.modal.html, /&lt;확인&gt;/);
  await t.hit('doc-save');
  assert.match(t.composer.page(), /토론 #12 최종 보고 · 심사 요지·재검토 항목·심사 권고/);
  assert.doesNotMatch(t.composer.page(), /두 안이 동점|집계는 참고 자료/);
  t.back();
  t.handoff.document(d);
  for (const key of ['dissent', 'signal', 'caution']) {
    t.choose('origin', key);
    assert.equal(t.field('text').value, key === 'dissent' ? d.report.dissent : conclusion[key]);
    await t.hit('doc-insert');
  }
  await t.hit('doc-save');
  assert.match(t.composer.page(), /소수 의견·투표 집계·유의 사항/);
  assert.match(t.composer.page(), /두 안이 동점입니다\.\n집계는 참고 자료입니다\. &lt;확인&gt;/);
  assert.equal(t.calls.length, 0);
});

test('제작 서식보다 긴 본문을 자르지 않고 기존 미저장 초안의 폐기 여부도 확인한다', async () => {
  const t = setup();
  t.handoff.document(room);
  await t.hit('doc-save');
  t.back();
  const long = '전'.repeat(801) + '</textarea><script>1</script>';
  const second = {
    ...room,
    id: 22,
    title: '나'.repeat(91),
    report: { ...room.report, summary: long, pending: '가'.repeat(801) },
  };
  t.handoff.document(second);
  assert.equal(t.field('mode').value, 'excerpt');
  t.choose('mode', 'report');
  assert.doesNotMatch(t.modal.html, /<script>/);
  assert.equal(t.field('purpose').value, long);
  assert.match(t.field('purpose-count').textContent, /줄여/);
  assert.equal(t.field('discard').checked, false);
  await assert.rejects(t.hit('doc-save'), /행사명/);
  t.field('title').value = '짧은 행사명';
  await assert.rejects(t.hit('doc-save'), /목적/);
  t.field('purpose').value = '목적 수정';
  t.field('purpose').input();
  assert.equal(t.field('purpose')['aria-invalid'], 'false');
  await assert.rejects(t.hit('doc-save'), /준비 사항/);
  t.field('preparation').value = '';
  await assert.rejects(t.hit('doc-save'), /버릴지/);
  await t.hit('handoff-cancel');
  assert.match(t.composer.page(), /토론 #12 최종 보고/);
  t.handoff.document({ ...room, id: 22 });
  t.choose('mode', 'report');
  t.field('discard').checked = true;
  await t.hit('doc-save');
  assert.match(t.composer.page(), /토론 #22 최종 보고/);
  assert.equal(t.calls.length, 0);
});

test('세션 변경, 취소, 로그아웃 뒤에는 이전 대화상자의 요청을 반영하지 않는다', async () => {
  let refreshed = 0,
    finish;
  const t = setup(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  t.handoff.job(room, () => refreshed++);
  t.field('dots').checked = true;
  t.state.compose_workspace = 'workspace2';
  await t.hit('job-save');
  assert.equal(t.calls.length, 0);
  await t.hit('handoff-cancel');
  assert.equal(t.modal.open, false);
  t.handoff.job(room, () => refreshed++);
  t.field('dots').checked = true;
  const inFlight = t.hit('job-save');
  t.login();
  finish({ job_id: 42 });
  await inFlight;
  assert.equal(refreshed, 0);
  assert.equal(t.modal.html, '');
  assert.equal(t.nodes['#notice'].textContent, undefined);
});

test('발언과 보고에서 선택한 부분만 편집해 여러 항목에 추가하고 마지막 선택을 취소한다', async () => {
  const t = setup();
  t.handoff.document(room);
  t.choose('mode', 'excerpt');
  assert.match(t.modal.html, /1회차 · 뮤즈 · 발언 #1/);
  assert.match(t.modal.html, /1회차 · 닷츠 · 질문 #2/);
  assert.match(t.modal.html, /1회차 · 뮤즈 · 답변 #3/);
  assert.match(t.modal.html, /2회차 · 관리자 · 의견 #4/);
  assert.doesNotMatch(t.modal.html, /시스템 기록|투표 이유|내부 메모|예산\.xlsx/);
  for (const key of Object.keys(room.report)) {
    t.choose('origin', key);
    assert.equal(t.field('text').value, room.report[key]);
  }
  t.choose('origin', 'm1');
  assert.equal(t.field('text').value, room.messages[1].text);
  t.choose('target', 'audience');
  t.field('text').value = '청소년과 가족';
  t.field('text').oninput();
  t.choose('origin', 'm2');
  t.choose('origin', 'm1');
  assert.equal(t.field('target').value, 'audience');
  assert.equal(t.field('text').value, '청소년과 가족');
  assert.equal(t.field('original').textContent, room.messages[1].text);
  await assert.rejects(t.hit('doc-save'), /이 부분 추가/);
  await t.hit('doc-insert');
  assert.equal(t.field('queue').hidden, false);
  t.choose('origin', 'm4');
  t.choose('target', 'manager');
  await t.hit('doc-insert');
  assert.match(t.field('selected').innerHTML, /관리자 의견 &lt;확인&gt; &amp; 검토/);
  await t.hit('doc-revert');
  assert.equal(t.field('origin').value, 'm4');
  assert.equal(t.field('target').value, 'manager');
  t.choose('origin', 'agreement');
  t.choose('target', 'schedule');
  await t.hit('doc-insert');
  t.choose('origin', 'dissent');
  await t.hit('doc-insert');
  assert.equal(t.composer.hasLocalDraft(), false);
  await t.hit('doc-save');
  const page = t.composer.page();
  assert.match(page, /토론 #12 발언 #1·합의·이견/);
  assert.match(page, /data-cp="d.audience"[^>]*>청소년과 가족<\/textarea>/);
  assert.match(page, /data-cp="d.schedule"[^>]*>오후 선호<\/textarea>/);
  assert.match(page, /data-cp="d.preparation"[^>]*>오전도 검토<\/textarea>/);
  assert.doesNotMatch(page, /시간 조정|장소 재확인|대관 일정 확인|내부 메모|관리자 의견|예산\.xlsx/);
  assert.match(page, /개인정보/);
  assert.equal(t.calls.length, 0);
});

test('문서 탭에서 완료 토론 제목만 조회하고 선택한 토론의 발언을 편집 중인 초안에 반영한다', async () => {
  const t = setup((args) => (args.action === 'list' ? { rooms: [{ id: 12, title: room.title }] } : room));
  t.edit();
  t.composer.input({ dataset: { cp: 'd.title' }, value: '시민 공개 강연' });
  await t.compose('from-debate');
  assert.match(t.modal.html, /예시 &lt;강연&gt;/);
  assert.doesNotMatch(t.modal.html, /시간 조정|내부 메모/);
  assert.deepEqual(
    t.calls.map((c) => c.body),
    [{ action: 'list', final_only: true }],
  );
  await t.click({ dataset: { action: 'debate-pick', value: 'open', id: '12' } });
  assert.equal(t.field('mode').value, 'excerpt');
  t.choose('origin', 'm2');
  t.choose('target', 'request');
  await t.hit('doc-insert');
  await t.hit('doc-save');
  assert.match(t.composer.page(), /시민 공개 강연/);
  assert.match(t.composer.page(), /접근 경로를 확인했나요/);
  assert.deepEqual(t.history, ['/room#debate', '/room#compose']);
  assert.deepEqual(
    t.calls.map((c) => c.body),
    [
      { action: 'list', final_only: true },
      { action: 'get', id: 12 },
    ],
  );
});

test('저장한 제작 번호와 입력값은 유지하고 편집 중인 내용 및 출처 뒤에 덧붙인다', async () => {
  const t = setup(() => ({
    id: 77,
    version: 8,
    title: '시민 교육',
    status: 'draft',
    steps: [],
    input: t.example(),
  }));
  assert.match(t.edit(), /토론에서 가져오기/);
  await t.compose('open', '77');
  assert.equal(t.composer.hasLocalDraft(), false);
  t.composer.input({ dataset: { cp: 'd.notice' }, value: '기존 안내 유지' });
  t.back();
  t.handoff.document(room);
  assert.equal(t.field('mode').value, 'excerpt');
  assert.match(t.modal.html, /제작 #77/);
  t.choose('origin', 'm3');
  t.choose('target', 'notice');
  assert.equal(t.field('existing').textContent, '기존 안내 유지');
  await t.hit('doc-insert');
  await t.hit('doc-save');
  assert.equal(t.composer.hasLocalDraft(), true);
  const page = t.composer.page();
  assert.match(page, /#77 · 시민 교육 · 버전 8/);
  assert.match(page, /기존 안내 유지\n행사장 앞 버스 정류장을 이용하세요./);
  assert.match(page, /가상 교육 예시 · 토론 #12 답변 #3/);
  assert.doesNotMatch(page, /data-cp="confirmed.title" checked/);
  assert.match(page, /data-cp="confirmed.date" checked/);
  assert.match(page, /시민교육팀/);
  t.composer.input({ dataset: { cp: 'd.title' }, value: '바꾼 행사명' });
  assert.match(t.composer.page(), /가상 교육 예시 · 토론 #12 답변 #3/);
  await t.compose('save');
  assert.match(t.modal.html, /다시 사용할 수 없습니다/);
  assert.equal(t.calls.length, 1);
  assert.deepEqual(t.calls[0].body, { op: 'get', id: 77 });
});

test('길이 초과와 출처 초과를 알리고 취소한 발췌나 계정 변경 전 자료를 반영하지 않는다', async () => {
  const t = setup();
  t.edit();
  const change = (cp, value) => t.composer.input({ dataset: { cp }, value });
  change('d.title', '유지할 제목');
  change('d.purpose', '기'.repeat(797));
  t.back();
  t.handoff.document(room);
  t.choose('origin', 'summary');
  assert.match(t.field('count').textContent, /줄여/);
  await assert.rejects(t.hit('doc-insert'), /목적.*줄여/);
  assert.equal(t.field('text').value, room.report.summary);
  t.field('text').value = '수정';
  t.field('text').oninput();
  assert.match(t.field('count').textContent, /800 \/ 800/);
  await t.hit('doc-insert');
  await t.hit('handoff-cancel');
  assert.match(t.composer.page(), /유지할 제목/);
  assert.doesNotMatch(t.composer.page(), /토론 #12/);
  change('sources.title', '유'.repeat(160));
  t.handoff.document(room);
  t.choose('origin', 'pending');
  await assert.rejects(t.hit('doc-insert'), /출처.*160/);
  await t.hit('handoff-cancel');
  change('sources.title', '직접 입력');
  t.handoff.document(room);
  t.choose('origin', 'pending');
  await t.hit('doc-insert');
  change('d.title', '다른 문서');
  await assert.rejects(t.hit('doc-save'), /문서가 바뀌었습니다/);
  t.state.compose_workspace = 'workspace2';
  await t.hit('doc-save');
  assert.throws(() => t.handoff.document(room), /계정/);
  t.state.compose_workspace = 'workspace1';
  assert.match(t.composer.page(), /다른 문서/);
  assert.doesNotMatch(t.composer.page(), /토론 #12/);
  assert.equal(t.calls.length, 0);
});

test('진행 단계가 표시된 피클 발언을 문서 초안으로 발췌한다', async () => {
  const t = setup();
  const chair = { kind: 'moderation', role: 'pickle', round: 1 };
  t.handoff.document({
    ...room,
    messages: [
      { ...chair, id: 1, stage: 'opening', text: '시작 발언' },
      { ...chair, id: 2, stage: 'round', target: 'muse', reply_to: 1, text: '검토 부탁' },
      { ...chair, id: 3, stage: 'closing', text: '마치는 발언' },
      { ...chair, id: 4, stage: 'opening', role: 'dots', text: '잘못된 진행자' },
    ],
  });
  t.choose('mode', 'excerpt');
  assert.match(t.modal.html, /피클 · 개회 #1/);
  assert.match(t.modal.html, /피클 · 라운드 정리 #2 → 뮤즈 · #1에 대한 답글/);
  assert.match(t.modal.html, /피클 · 폐회 #3/);
  assert.doesNotMatch(t.modal.html, /개회 #4/);
  t.choose('origin', 'm2');
  assert.equal(t.field('text').value, '검토 부탁');
  await t.hit('doc-insert');
  await t.hit('doc-save');
  const page = t.composer.page();
  assert.match(page, /토론 #12 라운드 정리 #2/);
  assert.match(page, /검토 부탁/);
  assert.doesNotMatch(page, /시작 발언|마치는 발언/);
});
