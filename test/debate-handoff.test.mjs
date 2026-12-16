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
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS={};',
  ...['debate-handoff', 'app', 'compose', 'files'].map((name) => read('ui/' + name + '.js')),
  "mode='debate';role='owner';state={role,compose_workspace:'workspace1',agents:[],jobs:[]};",
  "({handoff:debateHandoff,click,composer,state,setRole(value){role=value;},back(){mode='debate';},login})",
].join('\n;\n');
const room = {
  id: 12,
  version: 8,
  status: 'final',
  participants: ['pickle', 'muse', 'dots'],
  title: '예시 <강연>',
  goal: '내부 논의',
  messages: [{ text: '비공개 발언' }],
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
      for (const m of value.matchAll(/<(input|textarea|select|section|small)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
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
  for (const k of ['agreement', 'pending', 'recommendation'])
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
