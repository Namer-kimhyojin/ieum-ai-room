// 긴 답은 방에 요약만 보인다(ui/rich.js answerBrief·answerBox). 전체는 공동 자료실의 ‘비서 답변.md’에 있다(worker/files.js answerKeep).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ctx = { h: (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;') };
runInNewContext(readFileSync('ui/rich.js', 'utf8') + '\nthis.ui={answerBrief,answerBox,answerLong};', ctx);
const { answerBrief, answerBox, answerLong } = ctx.ui;
const body = '자세한 근거와 계산 과정을 적습니다. '.repeat(60).trim();
const plain = (o) => ({ ...o });

test('요약 · 600자까지는 그대로 보이고, 넘으면 긴 답이다', () => {
  assert.equal(answerLong, 600);
  assert.deepEqual(plain(answerBrief('가'.repeat(600))), { long: false, summary: '가'.repeat(600), given: false });
  assert.equal(answerBrief('가'.repeat(601)).long, true);
  assert.deepEqual(plain(answerBrief(null)), { long: false, summary: '', given: false });
});

test('요약 · ‘요약’ 제목 아래의 글만 고른다. 다음 제목에서 멈춘다', () => {
  for (const head of ['### 요약', '## 요약', '**요약**', '요약', '# 요약:', '### 핵심 요약']) {
    const out = answerBrief(head + '\n비용은 32,000원입니다.\n- 일정은 20일\n\n### 본문\n' + body);
    assert.deepEqual(plain(out), { long: true, summary: '비용은 32,000원입니다.\n- 일정은 20일', given: true }, head);
  }
  // 한 줄로 적은 요약
  assert.deepEqual(plain(answerBrief('요약: 비용은 32,000원입니다.\n\n' + body)), { long: true, summary: '비용은 32,000원입니다.', given: true });
  assert.deepEqual(plain(answerBrief('**요약:** 비용은 32,000원입니다.\n일정은 20일\n\n' + body)), { long: true, summary: '비용은 32,000원입니다.\n일정은 20일', given: true });
  // 반응 조사 형식은 [요약] 한 줄만
  assert.deepEqual(plain(answerBrief('[요약] 기대가 우세, 주차 문의가 반복됨\n[수집] 12월 19일 09:00 기준\n[반응] 긍정 12\n' + body)), { long: true, summary: '기대가 우세, 주차 문의가 반복됨', given: true });
  // 맨 앞이 아니어도 찾는다
  assert.equal(answerBrief('# 조사 결과\n\n### 요약\n핵심 한 줄\n\n### 근거\n' + body).summary, '핵심 한 줄');
});

test('요약 · 요약이 없으면 앞부분 300자만, 요약이 너무 길면 600자까지만 보인다', () => {
  const none = answerBrief(body);
  assert.equal(none.given, false);
  assert.ok([...none.summary].length <= 301 && none.summary.endsWith('…'), none.summary);
  assert.ok(body.startsWith(none.summary.slice(0, -1)));
  const big = answerBrief('### 요약\n' + '나'.repeat(900) + '\n\n### 본문\n' + body);
  assert.deepEqual([big.given, [...big.summary].length, big.summary.endsWith('…')], [true, 601, true]);
  // 제목만 있고 글이 없으면 없는 것으로 본다
  assert.equal(answerBrief('### 요약\n\n### 본문\n' + body).given, false);
});

test('화면 · 긴 답은 요약과 자료실 단추만 보이고, 파일이 없으면 펼쳐 볼 수 있다', () => {
  const text = '### 요약\n핵심 한 줄\n\n### 본문\n' + body, link = '<button data-id="12">전체 답변 · 파일 #12</button>';
  const filed = answerBox(text, link);
  assert.match(filed, /핵심 한 줄/);
  assert.doesNotMatch(filed, /자세한 근거|<details/);
  assert.match(filed, /요약입니다\. 전체 글은 공동 자료실에 있습니다\./);
  assert.ok(filed.endsWith(link));
  const open = answerBox(text);
  assert.match(open, /<details class="jb-more"><summary>전체 글 펼치기<\/summary>.*자세한 근거/s);
  assert.match(answerBox(body, link), /앞부분입니다\. 전체 글은 공동 자료실에 있습니다\./);
  // 짧은 답은 지금처럼 그대로
  assert.equal(answerBox('짧은 답', link), '<div class="prose rich"><p>짧은 답</p></div>');
  assert.doesNotMatch(answerBox('### 요약\n<script>\n\n' + body), /<script>/);
});

// ── 공동 자료실 화면(ui/files.js) ──
function library({ demo = false } = {}) {
  const c = { ...ctx, DEMO: demo, names: { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠' },
    action: (label, kind, symbol, cls, args) => `<button class="${cls}" data-action="${kind}" ${args}>${label}</button>`, icon: () => '' };
  runInNewContext(readFileSync('ui/files.js', 'utf8') + '\nthis.ui={answerLink,accessLabel,resultFileLink};', c);
  return c.ui;
}
test('자료실 · 긴 답의 단추는 이음이 남긴 답변 파일을 연다. 파일로 낸 결과에는 붙이지 않는다', () => {
  const { answerLink } = library(), job = { answers: { duet: 12 }, result_files: { dots: 7 } };
  assert.equal(answerLink(job, 'duet'), '<div class="result-file"><button class="light" data-action="files" data-value="locate-file" data-id="12">전체 답변 · 파일 #12</button></div>');
  assert.equal(answerLink(job, 'muse'), '');
  assert.equal(answerLink({ answers: { dots: 9 }, result_files: { dots: 7 } }, 'dots'), '');
  assert.equal(answerLink({}, 'duet'), '');
  assert.equal(library({ demo: true }).answerLink(job, 'duet'), '');
});
test('자료실 · 비서가 올린 자료는 ‘이 업무의 비서 모두’, 내가 올린 자료는 고른 비서만 적는다', () => {
  const { accessLabel } = library();
  assert.equal(accessLabel('duet', []), '이 업무의 비서 모두');
  assert.equal(accessLabel('pickle', ['duet']), '이 업무의 비서 모두');
  assert.equal(accessLabel('owner', []), '관리자만');
  assert.equal(accessLabel('owner', ['duet', 'pickle']), '관리자 · 듀엣 · 피클');
});
