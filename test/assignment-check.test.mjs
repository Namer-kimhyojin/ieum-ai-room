import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { cases, casesSha256 } from './assignment-audit.test.mjs';
import {
  assessReply,
  blindInput,
  replyTemplate,
  initialAssessment,
  localAssessment,
} from '../scripts/assess-assignments.mjs';

const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = [
  read('shared/classify.js'),
  read('shared/assignment.mjs').replace('export const assignmentScore', 'const assignmentScore'),
  read('ui/assignment-check.js'),
  'assignmentCheck',
].join('\n;\n');
function answers() {
  const data = replyTemplate();
  for (const row of data.answers)
    row.roles = cases
      .find((x) => x[0] === row.id)[4]
      .slice()
      .reverse();
  return data;
}
function setup() {
  const nodes = { '#assignment-text': { value: '' }, '#assignment-results': {} };
  const downloads = [],
    transfers = [];
  const ctx = {
    names: { duet: '듀엣', muse: '뮤즈', dots: '닷츠' },
    expandedPanels: new Set(['assignment-check']),
    h: (s) => String(s).replaceAll('<', '&lt;'),
    action: (text, action, icon, cls, more) => `<button data-action="${action}" ${more}>${text}</button>`,
    $: (id) => nodes[id],
    TextEncoder,
    Blob,
    assignmentSamples: {
      cases,
      question: blindInput(),
      template: replyTemplate(),
      baseline: initialAssessment(),
    },
    document: {
      createElement(tag) {
        assert.equal(tag, 'a');
        return {
          click() {
            downloads.push(this.download);
          },
        };
      },
    },
    URL: {
      createObjectURL(blob) {
        transfers.push(blob);
        return 'blob:test';
      },
      revokeObjectURL() {},
    },
    setTimeout: (fn) => fn(),
    // No fetch, clipboard or persistent storage. Those are not panel responsibilities.
  };
  const app = runInNewContext(source, ctx);
  const click = (value) => app.click({ dataset: { value } });
  const paste = (text) => {
    nodes['#assignment-text'].value = text;
    click('score');
  };
  const load = (text, size = 0) => app.load({ files: [{ size, text: async () => text }] });
  return {
    app,
    click,
    paste,
    load,
    downloads,
    transfers,
    html: () => nodes['#assignment-results'].innerHTML,
  };
}

test('copy and download include exactly the synthetic request and empty template, never the key or scores', async () => {
  const { app, click, downloads, transfers } = setup();
  const panel = app.panel();
  const copy = panel.match(/id="assignment-request" hidden>([^<]+)<\/span>/)[1];
  assert.ok(copy.includes(JSON.stringify(blindInput())));
  assert.ok(copy.includes(JSON.stringify(replyTemplate())));
  assert.doesNotMatch(copy, /baseline|predictions|forbidden|key_sha256|required|classifier_sha256/);
  assert.ok(!copy.includes(casesSha256));
  click('question');
  click('template');
  assert.deepEqual(downloads, ['ieum-assignment-input.json', 'ieum-assignment-answers.json']);
  assert.deepEqual(JSON.parse(await transfers[0].text()), blindInput());
  assert.deepEqual(JSON.parse(await transfers[1].text()), replyTemplate());
});
test('fixed-set regression is separate from external score and its first valid reply survives retries', async () => {
  const { app, click, paste, load, html } = setup();
  assert.match(app.panel(), /피클 회신 미측정/);
  click('local');
  assert.ok(html().includes('이음 현재 규칙 재시험 · ' + localAssessment().exact + '/20'));
  assert.match(html(), /피클 회신 미측정/);
  const rows = answers();
  rows.answers.find((x) => x.id === 'A15').roles = ['muse'];
  rows.answers.find((x) => x.id === 'A01').roles = ['dots'];
  const cli = assessReply(rows);
  assert.deepEqual(
    [cli.exact, cli.forbidden, cli.missing, cli.extra, cli.threshold_met],
    [18, 1, 1, 2, false],
  );
  paste(JSON.stringify(rows));
  assert.match(html(), /피클 회신 첫 채점 · 18\/20건 일치<\/strong> · 기준 미달/);
  assert.match(html(), /필수 누락 1건 · 금지 위반 1건 · 기타 추가 1건/);
  assert.match(html(), /A15 · 금지 위반 뮤즈/);
  await load(JSON.stringify(answers()));
  assert.match(html(), /피클 회신 첫 채점 · 18\/20/);
  assert.match(app.panel(), /피클 회신 재채점 1회 · 20\/20건 일치<\/strong> · 기준 충족/);
  click('clear');
  assert.match(html(), /미측정/);
  assert.doesNotMatch(html(), /18\/20|20\/20/);
});
test('malformed, too large, mismatched, duplicate and partial responses are rejected without reflecting user data', async () => {
  const { paste, load, html } = setup();
  for (const change of [
    (d) => d.answers.pop(),
    (d) => (d.answers[1].id = d.answers[0].id),
    (d) => (d.answers[4].roles = ['duet', 'duet']),
    (d) => (d.answers[0].roles = ['pickle']),
    (d) => (d.answers[8].roles = null),
    (d) => (d.input_sha256 = 'mismatch'),
    (d) => (d.set = 'other'),
    (d) => (d.answers[6].id = '<img src=secret>'),
    (d) => (d.more = 'secret'),
  ]) {
    const data = answers();
    change(data);
    paste(JSON.stringify(data));
    assert.match(html(), /채점하지 못했습니다/);
    assert.match(html(), /미측정/);
    assert.doesNotMatch(html(), /secret/);
  }
  await load(JSON.stringify(answers()), 1024 * 1024 + 1);
  assert.match(html(), /채점하지 못했습니다/);
  paste(JSON.stringify(answers()));
  assert.match(html(), /첫 채점 · 20\/20/);
  assert.doesNotMatch(html(), /재채점/);
});
test('a late file read cannot replace a cleared comparison', async () => {
  const { app, html, click } = setup();
  let finish;
  const promise = app.load({
    files: [{ size: 512, text: () => new Promise((resolve) => (finish = resolve)) }],
  });
  click('clear');
  finish(JSON.stringify(answers()));
  await promise;
  assert.match(html(), /미측정/);
});
