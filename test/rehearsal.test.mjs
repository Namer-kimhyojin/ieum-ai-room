// In-process Worker with synthetic participants. Calls go through the local
// HTTP and MCP handlers. No real app schedules, models, tokens or pilot records.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, account, owner, other, education, checkPackage, sha } from './project-fixture.mjs';

const roles = ['duet', 'muse', 'dots', 'pickle'];
const formats = ['docx', 'xlsx', 'pdf', 'hwpx', 'pptx', 'png'];
const scenarios = [
  ['시민 AI 교육', '시민회관', '현장 접수', 100, 'sequential'],
  ['동네 독서 모임', '마을도서관', '온라인 신청', 24, 'parallel'],
  ['사진 기록 교실', '문화센터', '전화 접수', 32, 'mixed'],
  ['어린이 생태 탐방', '수목원', '방문 신청', 20, 'sequential'],
  ['우리말 글쓰기', '평생학습관', '온라인 접수', 45, 'parallel'],
  ['가족 과학 체험', '과학관', '선착순 접수', 60, 'mixed'],
  ['초보 회계 교육', '창업센터', '방문 신청', 18, 'sequential'],
  ['다문화 요리 수업', '나눔센터', '전화 신청', 30, 'parallel'],
  ['작은 음악회', '예술회관', '사전 예약', 80, 'mixed'],
  ['주민 토론 학교', '청년센터', '온라인 신청', 42, 'mixed'],
];

function example([title, place, registration, capacity], index) {
  const d = education({
    title,
    place,
    registration,
    capacity,
    date: '2027-03-' + (10 + index),
    purpose: title + '의 내용을 함께 배우고 체험합니다.',
    audience: '지역 주민',
    request:
      '운영계획서와 예산표, 참가 안내문과 결재문서, 발표자료, 홍보 이미지를 만들고 검수한 뒤 종합 보고해 주세요.',
    formats: formats.slice(),
    requestedRoles: roles.slice(),
  });
  d.items[2].quantity = capacity;
  d.budget = cost(d.items);
  return d;
}

function cost(items) {
  return items.reduce((sum, { quantity, price }) => sum + quantity * price, 0);
}

async function connect(f) {
  const browser = await f.browser('pickle');
  const asDots = (tool) => f.client('dots', '/mcp', tool, account(owner));
  await asDots('ieum_next_dots')({});
  return {
    pickle: (args) => f.api('/role-api/step', args, browser),
    duet: await f.role('duet'),
    muse: await f.role('muse'),
    dots: asDots('ieum_project_dots'),
  };
}

// Each stand-in receives the projection from its own authenticated request.
// Everything after the first line must stay out of subsequent handoffs.
const privateLines = {
  docx: '프로그램 진행과 질문 접수',
  xlsx: '항목별 수량과 단가를 기준으로 계산했습니다.',
  pdf: '시작 10분 전에 도착해 주세요.',
  review: '접수 방법과 장소를 함께 대조했습니다.',
};
function respond(role, { fields, handoffs, step_id }) {
  if (role === 'pickle') {
    assert.ok(handoffs.length);
    return [fields.title + ' 검토 보고', ...handoffs].join('\n');
  }
  if (step_id === 'docx') return fields.time + ' ' + fields.title + ' 시작\n14:15 ' + privateLines.docx;
  if (step_id === 'pdf')
    return (
      fields.place +
      '에서 만나요. 정원 ' +
      fields.capacity +
      '명, ' +
      fields.registration +
      '입니다.\n' +
      privateLines.pdf
    );
  const total = cost(fields.items);
  assert.equal(total, fields.budget);
  const amount = total.toLocaleString('ko-KR') + '원';
  if (step_id === 'xlsx') return '운영 예산은 ' + amount + '입니다.\n' + privateLines.xlsx;
  assert.equal(role, 'dots');
  return '정원 ' + fields.capacity + '명과 예산 ' + amount + '을 확인했습니다.\n' + privateLines.review;
}

function assertExcerptsOnly(value) {
  for (const line of Object.values(privateLines)) assert.ok(!JSON.stringify(value).includes(line));
}

async function verifyFiles(f, p) {
  const expected = [...formats, 'zip'].sort();
  assert.deepEqual(p.artifacts.map((a) => a.format).sort(), expected);
  const hashes = {};
  for (const file of p.artifacts) {
    const data = { id: p.id, artifact_id: file.artifact_id };
    const response = await f.request('/api/artifact', data);
    assert.equal(response.status, 200);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, file.size);
    assert.equal(sha(bytes), file.sha256);
    assert.ok(bytes.length > 0 && bytes.length <= 8 * 1024 * 1024);
    hashes[file.format] = file.sha256;
    if (file.format === 'png') assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    else if (file.format === 'pdf') assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
    else assert.equal(bytes.subarray(0, 4).toString('hex'), '504b0304');
    if (p.rendered_fields && ['docx', 'hwpx', 'pptx'].includes(file.format)) {
      assert.ok(bytes.includes(privateLines.docx), file.format + ' must contain the adopted schedule');
    }
    if (p.rendered_fields && file.format === 'pptx') assert.ok(bytes.includes(privateLines.pdf));
    if (file.format === 'zip') {
      checkPackage(bytes, p.artifacts);
      await f.denied('/api/artifact', data, account(other));
    }
  }
  return hashes;
}

function proposedSteps(p, mode) {
  assert.deepEqual(p.plan.conflicts, []);
  assert.deepEqual(new Set(p.plan.roles), new Set(roles));
  const jobs = p.plan.steps;
  assert.equal(jobs.at(-1).role, 'pickle');
  return jobs.map((job, i) => {
    if (mode === 'sequential') return { ...job, needs: i ? [jobs[i - 1].id] : [] };
    if (mode === 'parallel')
      return { ...job, needs: job.role === 'pickle' ? jobs.slice(0, i).map((j) => j.id) : [] };
    return job;
  });
}

// A poll is one periodic wake-up of all simulated apps. Only the server can
// make a step runnable. Independent readers can see the same project version;
// before writing, each fetches its latest public projection.
async function poll(clients) {
  const lists = await Promise.all(roles.map((role) => clients[role]({ action: 'list' })));
  return lists.flatMap(({ steps }, i) => steps.map((step) => ({ ...step, role: roles[i] })));
}

async function dispatch(f, clients, p, tick, stats) {
  const done = new Set();
  const handoffs = new Map();
  const submissions = new Map();
  for (let cycle = 0; done.size < p.steps.length; cycle++) {
    assert.ok(cycle < p.steps.length, 'The queue must make progress without manual recovery');
    tick(15);
    const due = await poll(clients);
    const ready = p.steps.filter((s) => !done.has(s.id) && s.needs.every((n) => done.has(n)));
    assert.ok(due.length, 'No simulated actor can progress');
    assert.deepEqual(due.map((s) => s.step_id).sort(), ready.map((s) => s.id).sort());
    stats.queue_width.push(due.length);
    for (const job of due) {
      assert.equal(job.id, p.id);
      assert.equal(job.status, 'ready');
      const expected = ready.find((s) => s.id === job.step_id);
      assert.equal(job.role, expected.role);
      const agent = clients[job.role];
      const task = await agent({ action: 'get', id: job.id, step_id: job.step_id });
      assert.deepEqual(task.fields, Object.fromEntries(expected.fields.map((k) => [k, p.input[k]])));
      assert.deepEqual(
        task.handoffs,
        expected.needs.map((n) => handoffs.get(n)),
      );
      assertExcerptsOnly(task);
      const text = respond(job.role, task);
      const submit = f.mutation(task, {
        action: 'submit',
        step_id: task.step_id,
        generation: task.generation,
        text,
      });
      const result = await agent(submit);
      assert.equal(result.ok, true);
      assert.equal(result.id, p.id);
      assert.equal((await agent(submit)).version, result.version, 'Replay must not submit twice');
      submissions.set(job.step_id, text);
      stats.submissions[job.role]++;
    }
    assert.deepEqual(await poll(clients), [], 'Unapproved results must not release the next stage');
    p = await f.get(p);
    tick(2);
    for (const id of ready.map((s) => s.id)) {
      const awaiting = p.steps.find((s) => s.id === id);
      assert.equal(awaiting.status, 'submitted');
      assert.equal(awaiting.result, submissions.get(id));
      const receivers = p.steps.filter((s) => s.needs.includes(id)).map((s) => s.id);
      const share = receivers.length ? awaiting.result.split('\n')[0] : '';
      if (receivers.length) {
        assert.ok(share.length && share.length < awaiting.result.length);
        handoffs.set(id, share);
        stats.excerpts++;
      }
      p = await f.api('/api/step', f.act(p, id, 'accept', { text: awaiting.result, receivers, share }));
      assert.equal(p.steps.find((s) => s.id === id).status, 'done');
      done.add(id);
    }
  }
  assert.deepEqual(await poll(clients), []);
  const report = p.steps.find((s) => s.role === 'pickle');
  assert.equal(report.result, submissions.get(report.id));
  assertExcerptsOnly(report.result);
  return p;
}

async function assigned(f, index, mode) {
  let p = await f.save(example(scenarios[index], index));
  for (const role of roles) p = await f.authorize(p, role);
  return f.assign(p, proposedSteps(p, mode));
}

// The operational read log is separate from write events. A project number
// of zero holds aggregate list calls, including idle and pending checks.
function readEvidence(f, id) {
  return f.sql
    .prepare(
      'SELECT role,first_read,last_read,calls FROM ieum_project_check WHERE owner=? AND project_id=? ORDER BY role',
    )
    .all(owner, id);
}

async function runScenario(f, clients, index, tick) {
  const start = Date.now();
  const mode = scenarios[index][4];
  const stats = {
    run: index + 1,
    mode,
    queue_width: [],
    excerpts: 0,
    submissions: Object.fromEntries(roles.map((role) => [role, 0])),
  };
  const plan = await assigned(f, index, mode);
  const p = await dispatch(f, clients, plan, tick, stats);
  assert.ok(p.steps.every((s) => s.status === 'done'));
  const accepted = (id) => p.steps.find((s) => s.id === id).result;
  // Explicit owner consent to use the accepted work. Never send a schedule,
  // notice, file, or report from the owner to substitute for a missing result.
  const review = await f.update('render', p, { use_accepted: true });
  assert.deepEqual(review.input, plan.input);
  assert.equal(review.rendered_fields.schedule, accepted('docx'));
  assert.equal(review.rendered_fields.notice, accepted('pdf'));
  assert.equal(review.report, accepted('report'));
  assert.equal(review.status, 'review');
  const hashes = await verifyFiles(f, review);
  tick(5);
  const approved = await f.approve(review);
  assert.equal(approved.approval.digest, review.digest);
  tick(2);
  const confirm = f.mutation(approved, { digest: approved.digest, verified: Object.values(hashes) });
  const final = await f.api('/api/finalize-set', confirm);
  assert.equal(final.status, 'final');
  assert.equal(final.report, accepted('report'));
  assert.equal((await f.api('/api/finalize-set', confirm)).version, final.version);
  const stored = await f.get(final);
  assert.equal(stored.report, accepted('report'));
  assert.deepEqual(stored.artifacts, review.artifacts);
  assert.deepEqual(await poll(clients), []);
  const ownerActions = stored.events.filter((e) => e.role === 'owner').map((e) => e.action);
  const agentActions = stored.events.filter((e) => e.role !== 'owner');
  assert.equal(agentActions.length, p.steps.length);
  assert.ok(agentActions.every((e) => e.action === 'submit'));
  const setup = ['save', ...roles.map(() => 'capability'), 'assign'];
  const approvals = [...p.steps.map(() => 'accept'), 'render', 'approve', 'finalize-set'];
  const unexpected = ownerActions.filter((a) => ![...setup, ...approvals].includes(a));
  assert.deepEqual(ownerActions.reverse(), [...setup, ...approvals]);
  const reads = readEvidence(f, stored.id);
  assert.deepEqual(
    reads.map((r) => r.role),
    [...roles].sort(),
  );
  for (const { role, first_read, last_read, calls } of reads) {
    assert.equal(calls, stats.submissions[role]);
    assert.ok(start <= Date.parse(first_read) && Date.parse(first_read) <= Date.parse(last_read));
    assert.ok(Date.parse(last_read) <= Date.now());
  }
  const elapsed = (Date.now() - start) / 60000;
  assert.ok(elapsed > 0 && elapsed <= 1440);
  return {
    ...stats,
    project: stored.id,
    version: stored.version,
    simulated_minutes: elapsed,
    simulated_start: new Date(start).toISOString(),
    simulated_end: new Date().toISOString(),
    reads,
    list_calls_per_role: 2 * stats.queue_width.length + 2,
    setup,
    approvals,
    additional_owner_writes: unexpected,
    hashes,
    report_sha256: sha(stored.report),
    status: stored.status,
  };
}

async function verifyAudit(f, runs, expectedLists) {
  const setup = await f.client('owner', '/mcp', 'ieum_setup', account(owner))({});
  assert.equal(setup.production.automated, false);
  const { agents, jobs } = await f.api('/api/state');
  assert.deepEqual(jobs, []);
  // 리허설은 기존 네 비서로 진행합니다(제미나이·그록은 참여하지 않음).
  for (const { role, production, monitor } of agents.filter((a) => !['gemini', 'grok'].includes(a.role))) {
    assert.equal(monitor.external_confirmed, false);
    assert.deepEqual(production, setup.project_activity[role]);
    assert.equal(production.lists, expectedLists);
    assert.equal(
      production.gets,
      runs.reduce((sum, r) => sum + r.submissions[role], 0),
    );
  }
  const evidence = { op: 'evidence', ids: runs.map((r) => r.project) };
  const { records } = await f.api('/api/projects', evidence);
  assert.equal(records.length, 10);
  for (const [i, record] of records.entries()) {
    const run = runs[i];
    assert.equal(record.start, run.simulated_start);
    assert.equal(record.end, run.simulated_end);
    assert.equal(record.read, run.reads.map((row) => row.first_read).sort()[0]);
    assert.ok(record.read <= record.submit && record.submit <= record.end);
    assert.equal(record.readers, 4);
    assert.equal(record.submitters, 4);
    assert.equal(record.adopted, true);
    assert.equal(record.checked, true);
    assert.equal(record.build, 'v1.6.0');
    assert.equal(record.step_count, 5);
    assert.equal(record.matched_steps, 5);
    assert.equal(record.matched_roles, 4);
    assert.equal(record.same_report, true);
    assert.deepEqual(record.hashes, run.hashes);
    assert.equal(record.execution, '');
    for (const field of ['reported', 'incident', 'actions']) assert.equal(record[field], null);
    assert.ok(!JSON.stringify(record).includes(scenarios[i][0]));
  }
  await f.denied('/api/projects', evidence, account(other));
  await f.denied('/api/projects', { op: 'evidence', ids: [runs[0].project, runs[0].project] });
}

test('T32 rehearsal · ten synthetic projects reach a private six-format set and Pickle report in the local Worker', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 1) });
  const tick = (minutes) => t.mock.timers.tick(minutes * 60000);
  const f = fixture(t);
  const clients = await connect(f);
  const runs = [];
  for (const i of scenarios.keys()) {
    const result = await runScenario(f, clients, i, tick);
    runs.push(result);
    if (process.env.IEUM_REHEARSAL_REPORT === '1') t.diagnostic('SYNTHETIC_RUN ' + JSON.stringify(result));
  }
  assert.equal(runs.length, 10);
  const lists = readEvidence(f, 0);
  assert.deepEqual(
    lists.map((r) => r.role),
    [...roles].sort(),
  );
  const expectedLists = runs.reduce((total, run) => total + run.list_calls_per_role, 0);
  assert.ok(lists.every((row) => row.calls === expectedLists));
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_project_check WHERE owner=?').get(other).n, 0);
  assert.equal(new Set(runs.map((r) => r.project)).size, 10);
  assert.equal(new Set(runs.map((r) => r.hashes.zip)).size, 10);
  assert.equal((await f.api('/api/projects', { op: 'list' })).projects.length, 10);
  await verifyAudit(f, runs, expectedLists);
  assert.deepEqual((await f.api('/api/projects', { op: 'list' }, account(other))).projects, []);
  for (const run of runs) {
    assert.equal(run.excerpts, 4);
    assert.deepEqual(run.submissions, { duet: 2, muse: 1, dots: 1, pickle: 1 });
    if (run.mode === 'sequential') assert.deepEqual(run.queue_width, [1, 1, 1, 1, 1]);
    else if (run.mode === 'parallel') assert.deepEqual(run.queue_width, [4, 1]);
    else assert.ok(run.queue_width.length > 2 && run.queue_width.some((n) => n > 1));
  }
});

test('T43 · no final set when one required extension is missing from verification or stored bytes change', async (t) => {
  const f = fixture(t);
  const p = await f.approve(await f.update('render', await f.save(example(scenarios[0], 0))));
  const extra = p.artifacts.find((a) => a.format === 'pptx');
  const args = { digest: p.digest, verified: p.artifacts.map((a) => a.sha256), report: '파일 대조' };
  await f.denied(
    '/api/finalize-set',
    f.mutation(p, { ...args, verified: args.verified.filter((hash) => hash !== extra.sha256) }),
    undefined,
    409,
  );
  const bytes = [...f.objects.values()].find((v) => sha(v) === extra.sha256);
  bytes[0] ^= 1;
  await f.denied('/api/finalize-set', f.mutation(p, args), undefined, 409);
  assert.equal((await f.get(p)).status, 'approved');
});

test('T44 · poster overflow and a conflicting capacity block publication before any object is stored', async (t) => {
  const f = fixture(t);
  const d = example(scenarios[0], 0);
  for (const [override, reason] of [
    [{ title: '가'.repeat(41) }, /행사명|제목/],
    [{ notice: '정원은 120명입니다.' }, /정원/],
  ]) {
    const p = await f.save({ ...d, ...override });
    assert.match(await f.denied('/api/render', f.mutation(p)), reason);
    assert.equal(f.objects.size, 0);
    assert.deepEqual((await f.get(p)).artifacts, []);
  }
});

test('T45 · changing scope invalidates the approved poster and does not release a copy or download', async (t) => {
  const f = fixture(t);
  const muse = await f.role('muse');
  const input = example(scenarios[0], 0);
  const job = await f.api('/api/jobs', {
    request_id: 'rehearsal-poster',
    title: '포스터 검토',
    source: '문안 확인',
    roles: ['muse'],
  });
  const p = await f.approve(await f.update('render', await f.authorize(await f.save(input), 'muse')));
  const poster = p.artifacts.find((a) => a.format === 'png');
  const proposal = p.plan.steps.find((s) => s.id === 'pdf');
  const changed = await f.assign(p, [{ ...proposal, fields: ['place'], needs: [] }]);
  assert.equal(changed.approval, null);
  assert.deepEqual(changed.artifacts, []);
  assert.deepEqual((await muse({ action: 'get', id: p.id, step_id: 'pdf' })).fields, { place: input.place });
  await f.denied('/api/artifact', { id: p.id, artifact_id: poster.artifact_id });
  await f.denied(
    '/api/projectcopy',
    f.mutation(changed, {
      digest: p.digest,
      job_id: job.id,
      artifact_id: poster.artifact_id,
      sha256: poster.sha256,
      consent: true,
    }),
  );
  assert.deepEqual((await f.api('/api/files', { op: 'list', id: job.id })).files, []);
});

test('T46 · disabling extensions preserves downloads and the three original formats, and blocks all new extension work', async (t) => {
  const f = fixture(t);
  await f.role('duet');
  const input = example(scenarios[0], 0);
  const draft = await f.authorize(await f.save(input), 'duet');
  const review = await f.update('render', await f.save(input));
  const approved = await f.approve(await f.update('render', await f.save(input)));
  const assignment = { ...draft.plan.steps.find((s) => s.id === 'docx'), needs: [] };
  f.env.IEUM_EXTENSIONS_DISABLED = '1';
  for (const [path, body] of [
    ['projects', f.mutation(null, { op: 'save', input })],
    ['assign', f.mutation(draft, { steps: [assignment], consent: true })],
    ['render', f.mutation(draft)],
    ['approve', f.mutation(review, { decision: 'approve', digest: review.digest })],
    [
      'finalize-set',
      f.mutation(approved, {
        digest: approved.digest,
        verified: approved.artifacts.map((a) => a.sha256),
        report: '확정 요청',
      }),
    ],
  ]) {
    const response = await f.request('/api/' + path, body);
    assert.equal(response.status, 503, path);
    assert.match((await response.json()).error, /확장|중지|제한|비활성/);
  }
  for (const p of [draft, review, approved]) assert.equal((await f.get(p)).version, p.version);
  await verifyFiles(f, review);
  const basic = await f.approve(await f.update('render', await f.save()));
  assert.deepEqual(basic.artifacts.map((a) => a.format).sort(), ['docx', 'pdf', 'xlsx', 'zip']);
  const done = await f.update('finalize-set', basic, {
    digest: basic.digest,
    verified: basic.artifacts.map((a) => a.sha256),
    report: '기본 파일 검수',
  });
  assert.equal(done.status, 'final');
});

test('adopting an incorrectly assigned proposal cannot inject a notice through use_accepted', async (t) => {
  const f = fixture(t);
  const duet = await f.role('duet');
  let p = await f.authorize(await f.save(example(scenarios[0], 0)), 'duet');
  const proposal = p.plan.steps.find((s) => s.id === 'pdf');
  p = await f.assign(p, [{ ...proposal, role: 'duet', needs: [] }]);
  const text = '다른 담당의 문안';
  await duet(f.act(p, 'pdf', 'submit', { text }));
  p = await f.api('/api/step', f.act(await f.get(p), 'pdf', 'accept', { text }));
  await f.denied('/api/render', f.mutation(p, { use_accepted: true }));
  assert.equal(f.objects.size, 0);
});
