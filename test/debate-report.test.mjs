import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { execFileSync } from 'node:child_process';

const read = (p) => readFileSync(p, 'utf8');
const src =
  ['shared/documents.js', 'shared/debate.js', 'ui/debate-report.js'].map(read).join('\n;\n') +
  '\n;debateReport';
const room = {
  id: 12,
  version: 27,
  status: 'final',
  title: '강연 일정',
  goal: '선택하지 않은 목표',
  participants: ['pickle', 'duet', 'muse', 'dots'],
  report: {
    summary: '최초 요약',
    agreement: '장소 확정',
    dissent: '숨길 이견',
    pending: '시간 확인',
    recommendation: '조사 진행',
  },
  messages: [
    { id: 1, kind: 'question', text: '<검토> A & B', role: 'duet', target: 'muse', round: 1 },
    { id: 2, kind: 'answer', text: '평일\n퇴근 후', role: 'muse', reply_to: 1, round: 1 },
    { id: 3, kind: 'note', text: '비공개 의견', role: 'owner', round: 1 },
    { id: 4, kind: 'system', text: '진행 안내', role: 'owner', round: 1 },
    { id: 5, kind: 'vote', text: '투표 사유', role: 'muse', round: 1 },
  ],
  options: ['토요일', '평일'],
  votes: {
    muse: { score: 4, choice: 1, text: '투표 사유' },
    duet: { score: 5, choice: 0, text: '기타 사유' },
  },
  files: [{ name: '내부자료.xlsx' }],
};
function setup() {
  const nodes = new Map();
  const $ = (k) => nodes.get(k);
  const state = { compose_workspace: 'self' };
  const modal = {
    open: false,
    addEventListener() {},
    close() {
      this.open = false;
    },
  };
  const h = (v) =>
    String(v ?? '')
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;');
  const dialog = (_, html) => {
    modal.open = true;
    modal.innerHTML = html;
    nodes.clear();
    for (const [tag, id] of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
      const val = tag.startsWith('<textarea') ? html.split(tag)[1].split('</textarea>')[0] : '';
      nodes.set('#' + id, {
        value: val,
        checked: tag.includes(' checked'),
        contains: (el) => el?.belongs === true,
        belongs: true,
        dataset: { section: tag.match(/data-section="([^"]+)"/)?.[1] },
        closest: () => null,
        focus() {},
      });
    }
  };
  const downloads = [];
  let blob;
  const context = {
    $,
    state,
    modal,
    h,
    dialog,
    TextEncoder,
    Blob,
    DEMO: false,
    mode: 'debate',
    agentView: false,
    names: { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠' },
    isOwner: () => !context.agentView,
    action: (s) => s,
    toast() {},
    setTimeout() {},
    URL: {
      createObjectURL(file) {
        blob = file;
        return 'blob:mock';
      },
    },
    document: {
      body: { append() {} },
      createElement: () => ({
        click() {
          downloads.push({ blob, name: this.download });
        },
        remove() {},
      }),
    },
  };
  const report = runInNewContext(src, context);
  const click = (op) => report.click({ dataset: { value: op }, belongs: true });
  return { report, click, context, $, downloads };
}
async function inspect(file) {
  assert.equal(file.blob.type, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  const script = `
from io import BytesIO
import sys,zipfile,xml.etree.ElementTree as ET
with zipfile.ZipFile(BytesIO(sys.stdin.buffer.read())) as z:
 assert z.testzip() is None
 assert len(z.namelist())==6
 for n in z.namelist():
  root=ET.fromstring(z.read(n))
  assert not any(r.attrib.get('TargetMode')=='External' for r in root)
  print(z.read(n).decode('utf8'))
`;
  return execFileSync('python3', ['-X', 'utf8', '-I', '-B', '-c', script], {
    input: Buffer.from(await file.blob.arrayBuffer()),
    encoding: 'utf8',
  });
}
test('토론 보고서는 편집한 항목과 선택한 발언만 담아 새 DOCX로 만든다', async () => {
  const { report, click, $, downloads, context } = setup();
  report.open(room);
  assert.doesNotMatch(context.modal.innerHTML, /<검토>/);
  assert.match(context.modal.innerHTML, /&lt;검토&gt;/);
  $('#dr-title').value = '시간 검토';
  $('#dr-field-summary').value = '정리한 내용';
  $('#dr-include-dissent').checked = false;
  $('#dr-msg-1').checked = $('#dr-msg-2').checked = true;
  report.input($('#dr-msg-2'));
  assert.equal($('#dr-count').textContent, '2 / 3');
  click('download');
  assert.equal(downloads[0].name, '이음_토론_12_v27_보고서.docx');
  const xml = await inspect(downloads[0]);
  for (const s of [
    '시간 검토',
    '정리한 내용',
    '장소 확정',
    '듀엣',
    '1바퀴',
    '질문 #1',
    '뮤즈',
    '답변 #2',
    '#1에 대한 답글',
    '&lt;검토&gt; A &amp; B',
    '<w:br/>',
    'w:val="Title"',
  ])
    assert.ok(xml.includes(s), s);
  assert.doesNotMatch(
    xml,
    /비공개 의견|내부자료|최초 요약|숨길 이견|선택하지 않은 목표|토요일|투표 집계|투표 사유|진행 안내/,
  );
  assert.equal(room.report.summary, '최초 요약');
  assert.equal(room.title, '강연 일정');
});
test('최종 보고 전에는 초안으로 명시하고 투표 사유는 집계에 넣지 않는다', async () => {
  const { report, click, $, downloads } = setup();
  for (const status of ['open', 'paused', 'report', 'stopped']) {
    report.open({ ...room, status, report: null });
    assert.throws(() => click('download'), /선택/);
    click('select');
    assert.equal($('#dr-count').textContent, '3 / 3');
    click('clear');
    assert.equal($('#dr-count').textContent, '0 / 3');
    $('#dr-votes').checked = true;
    click('download');
    assert.match(downloads.at(-1).name, /_초안\.docx$/);
  }
  const xml = await inspect(downloads[0]);
  assert.match(xml, /토론 보고서 초안/);
  assert.match(xml, /최다 득표 동률/);
  assert.match(xml, /토요일  ·  1표  ·  평균 5.0점/);
  assert.doesNotMatch(xml, /투표 사유|기타 사유|선택한 발언|최초 요약/);
});
test('긴 본문과 원문을 자르지 않고 XML 삽입과 잘못된 문자를 방지한다', async () => {
  const { report, click, $, downloads } = setup();
  report.open({ ...room, messages: [{ ...room.messages[0], text: '한'.repeat(2990) + '마지막' }] });
  const body = $('#dr-field-summary');
  body.value = '나'.repeat(6001);
  assert.throws(() => click('download'), /6000/);
  body.value = '특수문자\u0000';
  assert.throws(() => click('download'), /문자/);
  body.value = '가'.repeat(5900) + '</w:t><w:instrText>FIELD</w:instrText>\t🙂';
  $('#dr-msg-1').checked = true;
  click('download');
  const xml = await inspect(downloads[0]);
  assert.ok(xml.includes('가'.repeat(5900)));
  assert.ok(xml.includes('한'.repeat(2990) + '마지막'));
  assert.match(xml, /&lt;w:instrText&gt;FIELD/);
  assert.match(xml, /🙂/);
  assert.doesNotMatch(xml, /<w:instrText>/);
});
test('자료를 넘길 때 역할, 계정, 열려 있는 토론 화면을 다시 확인한다', () => {
  const { report, click, context, downloads } = setup();
  for (const [key, value] of [
    ['DEMO', true],
    ['agentView', true],
    ['mode', 'jobs'],
  ]) {
    report.open(room);
    const initial = context[key];
    context[key] = value;
    assert.throws(() => report.open(room), /토론을 확인하지 못했습니다/);
    click('download');
    context[key] = initial;
  }
  report.open(room);
  context.state.compose_workspace = 'another';
  click('download');
  report.open(room);
  click('cancel');
  click('download');
  report.open(room);
  report.reset();
  click('download');
  assert.equal(downloads.length, 0);
});

test('토론 방식별 결론 기준을 검토 화면과 DOCX에 반영하고 투표 해석은 선택한 경우에만 싣는다', async () => {
  const rules = runInNewContext(read('shared/debate.js') + ';debateRules');
  const { report, click, $, context, downloads } = setup();
  const titles = new Set();
  for (const mode of Object.keys(rules.modes)) {
    const d = { ...room, mode };
    const decision = rules.conclusion(d);
    titles.add(decision.title);
    // Cover both previously saved rooms and responses populated by the worker.
    if (mode === 'jury') d.conclusion = decision;
    report.open(d);
    const html = context.modal.innerHTML;
    for (const value of [
      decision.title,
      decision.goal,
      ...Object.values(decision.questions),
      decision.signal,
      decision.caution,
    ]) {
      if (value) assert.ok(html.includes(context.h(value)), mode + ' screen ' + value);
    }
    for (const [field, label] of Object.entries(decision.labels)) {
      assert.ok(html.includes(context.h(label)), mode + ' label ' + field);
      assert.equal($('#dr-field-' + field).value, d.report[field]);
    }
    click('download');
    // The shared Office packager stores XML without compression. The preceding
    // tests verify ZIP integrity and independently parse all parts.
    const plain = await downloads.at(-1).blob.text();
    assert.ok(plain.includes(decision.title), mode);
    for (const label of Object.values(decision.labels)) assert.ok(plain.includes(label), mode + ' ' + label);
    assert.doesNotMatch(plain, /토요일|최다 득표 동률|투표 집계/);
    if (decision.signal) assert.ok(!plain.includes(decision.signal));
    $('#dr-votes').checked = true;
    click('download');
    const xml = await downloads.at(-1).blob.text();
    assert.match(xml, /1번  ·  토요일/);
    for (const value of [decision.signal, decision.caution])
      if (value) assert.ok(xml.includes(value), mode + ' docx ' + value);
    assert.doesNotMatch(xml, /투표 사유|기타 사유/);
  }
  assert.equal(titles.size, 7);
});

test('피클의 개회·라운드 정리·폐회 중 선택한 진행 발언만 DOCX에 담는다', async () => {
  const { report, click, $, downloads, context } = setup();
  const chair = { kind: 'moderation', role: 'pickle', round: 1 };
  report.open({
    ...room,
    messages: [
      { ...chair, id: 1, stage: 'opening', text: '시작 발언' },
      { ...chair, id: 2, stage: 'round', target: 'dots', reply_to: 1, text: '검토 부탁' },
      { ...chair, id: 3, stage: 'closing', text: '마치는 발언' },
      { ...chair, id: 4, stage: 'opening', role: 'duet', text: '잘못된 진행자' },
    ],
  });
  assert.match(context.modal.innerHTML, /폐회 #3/);
  assert.doesNotMatch(context.modal.innerHTML, /잘못된 진행자/);
  $('#dr-msg-1').checked = $('#dr-msg-2').checked = true;
  click('download');
  const xml = await inspect(downloads[0]);
  for (const s of [
    '피클',
    '개회 #1',
    '시작 발언',
    '바퀴 정리 #2',
    '검토 부탁',
    '→  닷츠',
    '#1에 대한 답글',
  ])
    assert.ok(xml.includes(s), s);
  assert.doesNotMatch(xml, /마치는 발언|폐회 #3/);
});
