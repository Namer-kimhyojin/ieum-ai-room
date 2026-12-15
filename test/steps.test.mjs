// Pure collaboration service. All accounts, source texts and clock values are local.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileFunction } from 'node:vm';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(f, 'utf8');
const service = compileFunction(
  [
    read('worker/index.js').split('const cookie =')[0],
    read('shared/plan.js'),
    read('worker/steps.js'),
    'return {projectTransition,projectRoleSteps,Issue};',
  ].join('\n'),
  ['Date'],
);
const roles = ['duet', 'muse', 'dots', 'pickle'];
const definition = (id, role, needs = [], fields = ['title']) => ({
  id,
  role,
  needs,
  fields,
  label: id + ' 검토',
  output: '안내',
  check: '대조',
});
const draft = definition('draft', 'muse');
const review = definition('review', 'dots', ['draft'], ['capacity']);
const plan = definition('plan', 'duet');
const budget = definition('budget', 'duet', [], ['budget']);

async function fixture() {
  let now = Date.parse('2027-01-01T00:00:00Z');
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  const { projectTransition, projectRoleSteps, Issue } = service(Clock);
  const p = {
    id: 8,
    version: 1,
    status: 'draft',
    input_version: 1,
    steps: [],
    plan: { forbiddenRoles: [], forbiddenFields: [] },
    input: {
      title: '교육',
      budget: 30000,
      capacity: 50,
      request: '비공개 요청',
      items: [{ name: '교재', quantity: 1, unit: '부', price: 10, private: '비공개' }],
    },
    connected: Object.fromEntries(roles.map((r) => [r, true])),
    connection_versions: Object.fromEntries(roles.map((r) => [r, r + '-connection'])),
    capabilities: {},
  };
  const cap = {
    allowed: true,
    cost: 'free',
    remaining: 10,
    method: '사용자 확인',
    expires: '2027-02-01T00:00:00Z',
    read: true,
    submit: true,
    files: false,
    schedule: false,
  };
  const run = async (role, action, a) => {
    await projectTransition(p, role, action, a);
    p.version++; // mirrors the caller's CAS, which is deliberately outside this service
  };
  const settings = (role, overrides = {}) =>
    run('owner', 'capability', { role, capability: { ...cap, ...overrides } });
  for (const r of roles) await settings(r);
  const assign = (steps, consent = true) => run('owner', 'assign', { steps, consent });
  const step = (id) => p.steps.find((s) => s.id === id);
  const act = (role, action, id, data = {}) =>
    run(role, action, { step_id: id, generation: step(id)?.generation, ...data });
  const submit = (id, text, extra = {}) => act(step(id).role, 'submit', id, { text, ...extra });
  const accept = (id, share = '', receivers = []) => act('owner', 'accept', id, { share, receivers });
  const view = (role) => projectRoleSteps(p, role);
  const deny = async (fn, code) => {
    const before = structuredClone(p);
    await assert.rejects(fn, (e) => e instanceof Issue && e.code === code);
    assert.deepEqual(p, before, 'rejected mutation must not advance any state');
  };
  return { p, view, assign, step, act, submit, accept, settings, deny, run, tick: (ms) => (now += ms) };
}

test('T10 T11 T12 disabled, unknown, paid, stale or withdrawn permissions block both sides', async () => {
  const { p, settings, assign, view, submit, deny, tick } = await fixture();
  for (const cap of [
    { allowed: false },
    { cost: 'paid' },
    { cost: 'unknown' },
    { method: '' },
    { read: false },
    { submit: false },
    { remaining: 0 },
    { remaining: null },
    { expires: 'invalid' },
    { expires: '2027-01-01T00:00:00Z' },
  ]) {
    await settings('duet', cap);
    await deny(() => assign([plan]), 409);
  }
  await settings('duet');
  p.connected.duet = false;
  await deny(() => assign([plan]), 409);
  p.connected.duet = true;
  await assign([plan]);
  const old = p.steps[0].generation;
  await settings('duet', { allowed: false });
  assert.deepEqual(await view('duet'), []);
  await deny(() => submit('plan', '무효'), 403);
  await settings('duet');
  assert.deepEqual(await view('duet'), []);
  await assign([plan]);
  assert.ok(p.steps[0].generation > old);
  tick(32 * 86400000);
  assert.deepEqual(await view('duet'), []);
  await deny(() => submit('plan', '기한 경과'), 403);
});
test('A04 connection rotation requires renewed permission and a new assignment', async () => {
  const { p, settings, assign, view, submit, deny } = await fixture();
  await assign([draft]);
  const old = p.steps[0].generation;
  p.connection_versions.muse = 'other-connection';
  assert.deepEqual(await view('muse'), []);
  await deny(() => assign([draft]), 409);
  await settings('muse', { connection_version: 'forged' });
  assert.deepEqual(await view('muse'), []);
  await deny(() => submit('draft', '이전 배정'), 409);
  await assign([draft]);
  await deny(() => submit('draft', '늦은 응답', { generation: old }), 409);
  assert.equal((await view('muse')).length, 1);
});
test('T07 T14 only owner selected fields and roles may be exposed, including to Pickle', async () => {
  const { p, run, view, assign, deny } = await fixture();
  await deny(() => assign([draft], false), 403);
  await deny(() => run('pickle', 'assign', { consent: true, steps: [draft] }), 403);
  await deny(() => run('duet', 'capability', { role: 'duet', capability: {} }), 403);
  p.plan.forbiddenRoles = ['muse'];
  p.plan.forbiddenFields = ['budget'];
  await deny(() => assign([draft]), 403);
  await deny(() => assign([budget]), 403);
  await deny(() => assign([{ ...plan, fields: ['__proto__'] }]), 403);
  await deny(() => assign([{ ...plan, role: 'owner' }]), 403);
  await assign([{ ...plan, fields: ['title', 'items'], status: 'done', generation: 99, result: '가짜' }]);
  assert.deepEqual(await view('pickle'), []);
  const [s] = await view('duet');
  assert.equal(s.status, 'ready');
  assert.deepEqual(s.fields, {
    title: '교육',
    items: [{ name: '교재', quantity: 1, unit: '부', price: 10 }],
  });
  assert.ok(!JSON.stringify(s).includes('비공개'));
  s.fields.items[0].quantity = 100;
  assert.equal(p.input.items[0].quantity, 1);
  p.plan.forbiddenFields.push('title');
  assert.deepEqual(await view('duet'), []);
  await assign([]);
  assert.deepEqual(p.steps, []);
});
test('T13 T15 T16 owner adoption binds exact text, recipients, project and scope', async () => {
  const { assign, view, submit, accept, act, step, deny, p } = await fixture();
  await assign([draft, review, plan]);
  await submit('draft', '공개 문구와 비공개 메모', { reviewed: true, receivers: ['review'] });
  await deny(() => submit('draft', '두 번째'), 409);
  assert.deepEqual(await view('dots'), []);
  assert.deepEqual(await view('muse'), []);
  await deny(() => act('muse', 'accept', 'draft'), 403);
  await deny(() => act('owner', 'accept', 'draft', { text: '다른 글' }), 409);
  await deny(() => accept('draft', '다른 글', ['review']), 400);
  await deny(() => accept('draft', '공개 문구', ['plan']), 403);
  await deny(() => accept('draft', '공개 문구', ['review', 'review']), 400);
  await accept('draft', '공개 문구', ['review']);
  assert.match(step('draft').approval.digest, /^[a-f0-9]{64}$/);
  const [s] = await view('dots');
  assert.deepEqual(s.handoffs, ['공개 문구']);
  assert.deepEqual(s.fields, { capacity: 50 });
  assert.ok(!JSON.stringify(s).includes('비공개'));
  const snapshot = structuredClone(p);
  for (const change of [
    () => (step('draft').result += '!'),
    () => (step('draft').approval.share = '비공개 메모'),
    () => (step('draft').approval.targets[0].role = 'pickle'),
    () => (p.input.title = '바뀐 입력'),
    () => p.input_version++,
    () => p.id++,
  ]) {
    change();
    assert.deepEqual(await view('dots'), []);
    await deny(() => submit('review', '무효'), 409);
    Object.assign(p, structuredClone(snapshot));
  }
});
test('T15 T17 substitution never inherits a previous transfer or admits a stale submit', async () => {
  const { assign, view, step, submit, accept, act, deny } = await fixture();
  await assign([draft, review]);
  await submit('draft', '비공개와 전달할 글');
  await accept('draft', '전달할 글', ['review']);
  const old = step('review').generation;
  await assign([draft, { ...review, role: 'pickle' }]);
  assert.equal(step('draft').status, 'done');
  assert.deepEqual((await view('pickle'))[0].handoffs, []);
  await deny(() => act('dots', 'submit', 'review', { generation: old, text: '늦은 답' }), 403);
  await assign([draft, review]);
  assert.deepEqual((await view('dots'))[0].handoffs, []);
  await deny(() => submit('review', '늦은 답', { generation: old }), 409);
});
test('T28 T30 retries only run on next, after 5 and 15 minutes, then hold without further attempts', async () => {
  const { assign, step, act, view, deny, tick } = await fixture();
  await assign([draft]);
  for (const minutes of [5, 15]) {
    await act('muse', 'issue', 'draft', { code: 'temporary' });
    tick(minutes * 60000 - 1);
    await deny(() => act('muse', 'next', 'draft'), 409);
    tick(1);
    const [s] = await view('muse');
    assert.equal(s.status, 'retry');
    assert.ok(!s.fields && !s.handoffs);
    assert.equal(step('draft').status, 'retry');
    await act('muse', 'next', 'draft');
    assert.equal(step('draft').status, 'ready');
  }
  await act('muse', 'issue', 'draft', { code: 'temporary' });
  assert.equal(step('draft').status, 'hold');
  tick(86400000);
  assert.deepEqual(await view('muse'), []);
  await deny(() => act('muse', 'next', 'draft'), 409);
});
test('T10 T30 auth and quota failures stop other open work without changing adopted results', async () => {
  for (const code of ['auth', 'quota']) {
    const { assign, submit, accept, step, act, view, deny } = await fixture();
    await assign([plan, budget, definition('third', 'duet')]);
    await submit('plan', '확정');
    await accept('plan');
    await act('duet', 'issue', 'budget', { code });
    assert.equal(step('plan').status, 'done');
    assert.equal(step('third').status, 'hold');
    assert.deepEqual(await view('duet'), []);
    await deny(() => act('duet', 'next', 'budget'), 403);
  }
});
test('T37 T39 an unresolved dependency, cycle or duplicate never grants a partial handoff', async () => {
  const { assign, deny, submit, accept, view } = await fixture();
  await deny(() => assign([review]), 400);
  await deny(() => assign([draft, draft]), 400);
  await deny(() => assign([review, { ...draft, needs: ['review'] }]), 400);
  await assign([{ ...review, needs: ['draft', 'plan'] }, plan, draft]);
  await submit('draft', '일부');
  await accept('draft', '일부', ['review']);
  assert.deepEqual(await view('dots'), []);
  await deny(() => submit('review', '조기 제출'), 409);
  await submit('plan', '계획');
  assert.deepEqual(await view('dots'), []);
  await accept('plan');
  assert.deepEqual((await view('dots'))[0].handoffs, ['일부']);
});
test('T40 T42 return invalidates only the chosen branch and dependent work, never a parallel sibling', async () => {
  const { p, assign, submit, accept, act, view, step, deny } = await fixture();
  await assign([plan, budget, { ...draft, needs: ['plan'] }, review]);
  for (const s of [plan, budget, draft, review]) {
    await submit(s.id, '원문 ' + s.id);
    await accept(s.id);
  }
  const sibling = structuredClone(step('budget'));
  await act('owner', 'return', 'plan', { reason: '정원 확인' });
  assert.deepEqual(step('budget'), sibling);
  for (const id of ['plan', 'draft', 'review']) {
    assert.equal(step(id).approval, undefined);
    assert.equal(step(id).result, undefined);
    assert.equal(step(id).previous.result, '원문 ' + id);
  }
  assert.deepEqual(await view('muse'), []);
  assert.deepEqual(await view('dots'), []);
  assert.equal((await view('duet'))[0].reason, '정원 확인');
  p.status = 'final';
  await deny(() => assign([]), 409);
  assert.deepEqual(await view('duet'), []);
});
test('T10 last submission consumes exactly one slot but remains available for owner adoption', async () => {
  const { p, assign, submit, accept, settings, step, view } = await fixture();
  await settings('duet', { remaining: 1 });
  await assign([plan, budget]);
  await submit('plan', '승인할 결과');
  assert.equal(p.capabilities.duet.remaining, 0);
  assert.deepEqual(await view('duet'), []);
  await accept('plan');
  assert.equal(step('plan').status, 'done');
  assert.equal(step('budget').status, 'hold');
});
test('T07 unresolved instructions prevent a new assignment but direct work remains possible', async () => {
  const { p, assign, view, deny } = await fixture();
  await assign([plan]);
  p.plan.conflicts = ['제외 요청과 담당이 충돌합니다.'];
  await deny(() => assign([plan]), 409);
  assert.deepEqual(await view('duet'), []);
  await assign([]);
  assert.deepEqual(p.steps, []);
});
test('T12 T17 losing consent before owner acceptance prevents handoff even after re-enabling a role', async () => {
  const { p, assign, settings, submit, accept, step, view, deny } = await fixture();
  await assign([draft, review]);
  await submit('draft', '전달 가능한 글');
  await settings('dots', { allowed: false });
  await deny(() => accept('draft', '전달 가능한 글', ['review']), 409);
  await settings('dots');
  await deny(() => accept('draft', '전달 가능한 글', ['review']), 409);
  await assign([draft, review]);
  await accept('draft', '전달 가능한 글', ['review']);
  assert.deepEqual((await view('dots'))[0].handoffs, ['전달 가능한 글']);
  const old = step('review').generation;
  p.connection_versions.dots = 'new';
  await settings('dots');
  await assign([draft, review]);
  assert.deepEqual((await view('dots'))[0].handoffs, []);
  await deny(() => submit('review', '예전 결과', { generation: old }), 409);
});
