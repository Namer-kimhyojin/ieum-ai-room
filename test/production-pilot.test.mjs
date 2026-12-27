import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { assessPilot } from '../shared/pilot.mjs';
import { fixture, account, other, checkPackage, education } from './project-fixture.mjs';
const roles = ['pickle', 'duet', 'muse', 'dots'],
  formats = ['docx', 'xlsx', 'pdf', 'hwpx', 'pptx', 'png'];
function records() {
  const time = (i, h) => new Date(Date.UTC(2027, 0, i + 1, h)).toISOString();
  return {
    evidence_version: 2,
    build: 'v1.4.0',
    apps: 'test-config',
    reviewer: 'tester',
    refresh: { before: 'a1', after: 'a2' },
    runs: Array.from({ length: 10 }, (_, i) => ({
      job: 'case' + i,
      request: 'request' + i,
      event: 'evt' + i,
      formats,
      execution: Object.fromEntries(roles.map((k) => [k, k + i])),
      readers: 4,
      submitters: 4,
      adopted: true,
      checked: true,
      reported: true,
      incident: false,
      actions: ['approve', 'confirm'],
      start: time(i, 0),
      read: time(i, 1),
      submit: time(i, 5),
      end: time(i, 9),
      hashes: Object.fromEntries([...formats, 'zip'].map((f, n) => [f, String(n).repeat(64)])),
    })),
  };
}
test('six-file evidence requires separate executions, all hashes, four readers, adoption and distinct refresh evidence', () => {
  const p = records();
  assert.equal(assessPilot(p).successes, 10);
  for (const fn of [
    (x) => delete x.runs[2].execution.duet,
    (x) => (x.runs[0].execution = x.runs[2].execution),
    (x) => delete x.runs[6].hashes.png,
    (x) => (x.runs[8].formats = ['pptx']),
    (x) => (x.refresh.after = 'a1'),
    (x) => (x.runs[3].submitters = 9),
  ]) {
    const b = records();
    fn(b);
    assert.equal(assessPilot(b).status, 'unverified');
  }
  p.runs[0].readers = 3;
  assert.equal(assessPilot(p).successes, 9);
  p.runs[1].adopted = false;
  assert.equal(assessPilot(p).status, 'below_threshold');
  p.runs[2].incident = true;
  assert.equal(assessPilot(p).status, 'stop');
});
test('owner panel assesses locally without sending or displaying arbitrary content', async () => {
  const area = {};
  const ctx = {
    assessPilot,
    state: { agents: [] },
    names: {},
    expandedPanels: new Set(),
    action: () => '',
    h: (s) => s,
    $: () => area,
  };
  const app = vm.runInNewContext(readFileSync('ui/pilot.js', 'utf8') + '\nproductionPilot', ctx);
  assert.match(app.panel(), /자동 협업 검증/);
  const p = records();
  assert.equal(assessPilot(app.blank(p.runs)).status, 'unverified');
  const send = async (text, size = 1) => app.check({ files: [{ size, text: async () => text }] });
  await send(JSON.stringify(p));
  assert.match(area.textContent, /10\/10/);
  await send(JSON.stringify({ ...p, extra: 'SENSITIVE' }));
  assert.match(area.textContent, /미검증/);
  assert.doesNotMatch(area.textContent, /SENSITIVE/);
  await send('SENSITIVE', 1100000);
  assert.match(area.textContent, /1 MiB/);
});
test('successful reads update only the matching account and never set scheduler confirmation', async (t) => {
  const f = fixture(t),
    agent = await f.role('duet');
  const list = await agent({ action: 'list' });
  assert.equal(list.skill.role, 'duet');
  assert.match(list.skill.version, /^\d+\.\d+\.\d+$/);
  await agent({ action: 'get', id: 999, step_id: 'unknown' }, true);
  const s = await f.api('/api/state', undefined);
  const r = s.agents.find((x) => x.role === 'duet');
  assert.equal(r.production.lists, 1);
  assert.equal(r.production.gets, 0);
  assert.equal(r.monitor.external_confirmed, false);
  const a = await f.api('/api/state', undefined, account(other));
  assert.ok(a.agents.every((x) => x.production.lists === 0));
  const p = await f.save();
  const data = await f.api('/api/projects', { op: 'evidence', ids: [p.id] });
  assert.doesNotMatch(JSON.stringify(data), /시민|project-request|test-owner|title|source|body/);
  assert.equal(data.records[0].reported, null);
  const auth = await f.browser('muse');
  await f.denied('/role-api/projects', { op: 'evidence', ids: [p.id] }, auth, 403);
});
test('downloadable six-file example contains the same artifacts as the saved all-format project', async (t) => {
  const f = fixture(t);
  const response = await f.request('/examples/education-all.zip', undefined, {});
  assert.equal(response.status, 200);
  const bytes = Buffer.from(await response.arrayBuffer());
  const example = vm.runInNewContext(readFileSync('shared/compose.js', 'utf8') + '\ncomposeExample()');
  let p = await f.save({ ...example, formats });
  p = await f.update('render', p, {});
  assert.equal(p.artifacts.length, 7);
  checkPackage(bytes, p.artifacts);
  f.env.IEUM_EXTENSIONS_DISABLED = '1';
  assert.equal((await f.request('/examples/education-all.zip', undefined, {})).status, 503);
  assert.equal((await f.request('/examples/education.zip', undefined, {})).status, 200);
});
test('a Hangul plan, slides and poster can each be requested without extra files', async (t) => {
  const f = fixture(t);
  for (const [format, request] of [
    ['hwpx', '한글 문서로 운영계획서를 작성해 주세요.'],
    ['pptx', '예산표가 포함된 발표자료'],
    ['png', '안내문을 담은 홍보 이미지'],
  ]) {
    let p = await f.save(education({ formats: [format], request }));
    assert.deepEqual(p.plan.conflicts, []);
    p = await f.update('render', p, {});
    assert.deepEqual(
      p.artifacts.map((a) => a.format),
      [format, 'zip'],
    );
  }
});

function currentEvidence() {
  const p = records();
  p.evidence_version = 3;
  p.build = 'v1.6.0';
  for (const r of p.runs)
    Object.assign(r, {
      step_count: 5,
      matched_steps: 5,
      matched_roles: 4,
      build: p.build,
      same_report: true,
    });
  return p;
}
test('T32 · no stale read, missing current step or manually changed report counts as unattended', () => {
  const p = currentEvidence();
  assert.equal(assessPilot(p).successes, 10);
  p.runs[0].matched_steps = 4;
  assert.equal(assessPilot(p).successes, 9);
  p.runs[1].same_report = false;
  assert.equal(assessPilot(p).status, 'below_threshold');
  p.runs[2].build = 'legacy';
  assert.equal(assessPilot(p).status, 'unverified');
  p.runs[4].incident = true;
  assert.equal(assessPilot(p).status, 'stop');
});

test('T32 · an earlier read by the same agent cannot confirm a reassignment or later generation', async (t) => {
  const f = fixture(t),
    duet = await f.role('duet');
  let p = await f.authorize(await f.save(), 'duet');
  const step = p.plan.steps.find((s) => s.id === 'docx');
  p = await f.assign(p, [step]);
  await duet({ action: 'get', id: p.id, step_id: 'docx' });
  const submit = async (p) => {
    await duet(f.act(p, 'docx', 'submit', { text: '진행 순서' }));
    return f.api('/api/step', f.act(await f.get(p), 'docx', 'accept', { text: '진행 순서' }));
  };
  const proof = async () => (await f.api('/api/projects', { op: 'evidence', ids: [p.id] })).records[0];
  p = await submit(p);
  assert.equal((await proof()).matched_steps, 1);
  p = await f.api('/api/step', f.act(p, 'docx', 'return', { reason: '새 일정 검토' }));
  p = await submit(p);
  const stale = await proof();
  assert.equal(stale.readers, 1);
  assert.equal(stale.matched_steps, 0);
  assert.equal(stale.matched_roles, 0);
  p = await f.assign(p, [{ ...step, fields: ['title'] }]);
  p = await submit(p);
  assert.equal((await proof()).matched_steps, 0);
});

test('T32 · owner compares local evidence against freshly fetched records, never uploads the file', async () => {
  const p = currentEvidence(),
    area = {},
    ids = p.runs.map((_, i) => i + 1),
    input = { value: ids.join(',') };
  const fresh = structuredClone(p.runs);
  const ctx = {
    assessPilot,
    $: (s) => (s === '#pilot-ids' ? input : area),
    api: async (route, data) => {
      assert.equal(route, 'projects');
      assert.deepEqual(JSON.parse(JSON.stringify(data)), { op: 'evidence', ids });
      return { records: fresh };
    },
  };
  const app = vm.runInNewContext(readFileSync('ui/pilot.js', 'utf8') + '\nproductionPilot', ctx);
  const file = () => app.check({ files: [{ size: 100, text: async () => JSON.stringify(p) }] });
  await file();
  await app.match();
  assert.match(area.textContent, /10건 일치/);
  p.runs[3].hashes.png = 'a'.repeat(64);
  await file();
  await app.match();
  assert.match(area.textContent, /4번째 이음 기록이 다릅니다/);
  p.runs[3].incident = true;
  await file();
  assert.match(area.textContent, /중대 사고/);
});

test('T19 · Worker rejects an actual generated file above its configured ceiling before storage, and a retry after recovery works', async (t) => {
  const f = fixture(t),
    p = await f.save(education({ formats }));
  const args = f.mutation(p, {});
  f.env.IEUM_RENDER_MAX_BYTES = '90000';
  const msg = await f.denied('/api/render', args, undefined, 413);
  assert.match(msg, /서버 제작 한도/);
  assert.match(msg, /수동 작업/);
  assert.equal(f.objects.size, 0);
  assert.equal((await f.get(p)).version, p.version);
  assert.equal((await f.get(p)).status, 'draft');
  f.env.IEUM_RENDER_MAX_BYTES = '99999999';
  const reviewed = await f.api('/api/render', args);
  assert.equal(reviewed.artifacts.length, 7);
  assert.equal((await f.api('/api/render', args)).version, reviewed.version);
  assert.equal(f.objects.size, 7);
});
