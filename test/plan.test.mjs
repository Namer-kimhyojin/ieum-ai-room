// 피클 배정: 사용자 요청 우선, 소유자 고정 항목 보호, 역할별 지시 전달.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, everyStep, fixture, owner } from './project-fixture.mjs';

const plan = (changes = {}) => ({
  action: 'create',
  request_id: crypto.randomUUID(),
  title: '강연 안내문 준비',
  source: '12월 20일 14시 시민회관 2층, 정원 40명, 참가비 무료',
  directive: '닷츠는 날짜와 정원만 확인하고, 뮤즈는 3문장 이내로 써 주세요.',
  roles: ['duet', 'muse', 'dots'],
  ...changes,
});

test('피클 배정 · 사용자 요청과 고정 항목을 지키며 담당별 지시로 등록한다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const asPickle = (path, data) => f.api(path, data, pickle);
  const denyPickle = (path, data, code) => f.denied(path, data, pickle, code);

  // 1) 담당·진행 방식을 피클에게 맡긴 요청
  const free = (await f.api('/api/pickleplan', plan())).plan;
  assert.deepEqual([free.status, free.roles_locked, free.workflow], ['pending', false, null]);
  // 다른 역할은 배정 요청을 만들 수 없다.
  await denyPickle('/role-api/pickleplan', plan(), 403);

  const listed = (await asPickle('/role-api/pickleplan', { action: 'list' })).plans;
  assert.equal(listed.length, 1);
  assert.match(listed[0].rules.join(' '), /사용자 요청 사항/);
  // 통합 조회는 배정 요청을 대기 건수와 다음 작업으로 알려야 한다.
  const check = await asPickle('/role-api/automation', { action: 'check' });
  assert.equal(check.ready, 1);
  assert.deepEqual([check.suggested_next.scope, check.suggested_next.id], ['plan', free.id]);
  assert.match(check.suggested_next.next, /자동 실행에서도 처리/);
  const state = await asPickle('/role-api/state');
  assert.equal(state.plans.length, 1);

  // 후보 밖 담당은 고를 수 없다.
  await denyPickle('/role-api/jobs', { plan_id: free.id, request_id: free.request_id, title: free.title, source: free.source, roles: ['duet', 'dots', 'muse'].slice(0, 2).concat(['pickle']) }, 409);
  const created = await asPickle('/role-api/jobs', {
    plan_id: free.id, request_id: free.request_id, title: free.title, source: free.source,
    roles: ['muse', 'dots'], workflow: 'parallel',
    tasks: { dots: '12월 20일 14시와 정원 40명을 원문과 대조하세요.', muse: '3문장 이내 안내문을 쓰세요.' },
  });
  assert.equal(created.plan_id, free.id);
  assert.deepEqual(created.roles, ['muse', 'dots']);
  // 같은 요청을 다시 배정할 수 없다(재시도는 같은 업무로 수렴).
  assert.equal((await asPickle('/role-api/pickleplan', { action: 'list' })).plans.length, 0);

  const dots = await f.browser('dots');
  const job = (await f.api('/role-api/state', undefined, dots)).jobs.find((j) => j.id === created.id);
  assert.equal(job.brief.task, '12월 20일 14시와 정원 40명을 원문과 대조하세요.');
  assert.equal(job.brief.request, plan().directive);
  assert.equal(job.brief.assignments[0].by, 'pickle');
  assert.equal(job.automatic, true);

  // 2) 소유자가 담당과 진행 방식을 고정한 요청
  const locked = (await f.api('/api/pickleplan', plan({ roles: ['duet', 'dots'], roles_locked: true, workflow: 'sequential', delay_minutes: 60 }))).plan;
  const base = { plan_id: locked.id, request_id: locked.request_id, title: locked.title, source: locked.source };
  await denyPickle('/role-api/jobs', { ...base, roles: ['dots'] }, 409);
  await denyPickle('/role-api/jobs', { ...base, roles: ['duet', 'dots'], workflow: 'parallel' }, 409);
  const fixed = await asPickle('/role-api/jobs', { ...base, roles: ['duet', 'dots'], tasks: { duet: '진행 순서표를 만드세요.' } });
  assert.deepEqual(fixed.roles, ['duet', 'dots']);
  const ownerView = (await f.api('/api/state')).jobs.find((j) => j.id === fixed.id);
  assert.ok(ownerView.flow, '사용자가 정한 순차 진행');

  // 3) 취소한 요청은 등록할 수 없다.
  const cancelled = (await f.api('/api/pickleplan', plan())).plan;
  await f.api('/api/pickleplan', { action: 'cancel', id: cancelled.id });
  await denyPickle('/role-api/jobs', { plan_id: cancelled.id, request_id: cancelled.request_id, title: cancelled.title, source: cancelled.source }, 409);
  const ownerPlans = (await f.api('/api/pickleplan', { action: 'list' })).plans;
  assert.deepEqual(ownerPlans.map((p) => p.status).sort(), ['assigned', 'assigned', 'cancelled']);
});

test('피클 배정 · 맡긴 요청은 번호(plan_id)와 담당·지시만 적어 등록한다(번호·제목·원문을 다시 적지 않는다)', async (t) => {
  const f = fixture(t), { key } = await f.api('/api/key', { role: 'pickle' }), headers = { Authorization: 'Bearer ' + key };
  const create = f.client('pickle', '/bridge', 'ieum_create', headers);
  const asked = plan(), p = (await f.api('/api/pickleplan', asked)).plan;
  const made = await create({ plan_id: p.id, roles: ['duet', 'dots'], tasks: { duet: '초안 쓰기', dots: '날짜와 정원 확인' } });
  const job = (await f.api('/api/state')).jobs.find((j) => j.id === made.id);
  assert.deepEqual([job.title, job.source, Object.keys(job.results).sort()], [asked.title, asked.source, ['dots', 'duet']]);
  // 도구 정의도 번호·제목·원문을 꼭 적으라고 하지 않는다(피클이 긴 원문을 되받아 쓰지 않는다)
  const list = await f.api('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, headers);
  const tool = list.result.tools.find((x) => x.name === 'ieum_create');
  assert.deepEqual(tool.inputSchema.required ?? [], []);
  assert.match(tool.description, /plan_id를 넣으면 title·source·request_id는 적지 않습니다/);
  // 맡긴 요청이 아닌 등록은 전처럼 셋 다 있어야 한다
  await create({ roles: ['duet'] }, true);
  await create({ request_id: 'p-direct', title: '직접 등록', roles: ['duet'] }, true);
});

test('피클 배정 · 직접 등록에도 요청 사항과 담당별 지시를 남기고 선택한 담당에게만 준다', async (t) => {
  const f = fixture(t);
  const body = { request_id: crypto.randomUUID(), title: '가상 업무', source: '가상 원문', roles: ['duet'], directive: '표로 정리해 주세요.' };
  await f.denied('/api/jobs', { ...body, tasks: { dots: '검증' } }, account(owner), 400);
  const { id } = await f.api('/api/jobs', { ...body, tasks: { duet: '일정표를 표로 만드세요.' } });
  const job = (await f.api('/api/state')).jobs.find((j) => j.id === id);
  assert.equal(job.brief.request, '표로 정리해 주세요.');
  assert.equal(job.brief.assignments[0].task, '일정표를 표로 만드세요.');
  assert.equal(job.brief.assignments[0].by, 'owner');
});

test('피클 배정 · 맡긴 토론은 개회 진행에서 사용자 지정 역할을 빼고 역할·방식을 정한다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const base = {
    action: 'create', request_id: crypto.randomUUID(), consent: true,
    title: '강연 시간대', goal: '평일 저녁과 토요일 오후를 비교합니다.',
    participants: ['pickle', 'duet', 'dots'], mode: 'free', rounds: 2,
    directive: '결론은 3줄로, 닷츠는 비용만 확인',
    roles: { dots: '비용 수치만 검증' },
  };
  // 피클 진행 없이 맡길 수 없다.
  await f.denied('/api/debate', { ...base, delegate: true, moderated: false }, account(owner), 400);
  let d = await f.api('/api/debate', { ...base, request_id: crypto.randomUUID(), delegate: true, moderated: true });
  const room = d.room || d;
  assert.equal(room.delegate, true);
  assert.deepEqual(room.role_locks, ['dots']);
  const view = await f.api('/role-api/debate', { action: 'get', id: room.id }, pickle);
  assert.match(view.guide, /사용자 요청 사항\(가장 우선\): 결론은 3줄로/);
  assert.match(view.guide, /참여자·역할·진행 방식은 기본으로 피클이 정합니다/);
  const version = (view.room || view).version ?? view.version;
  // 사용자가 정한 닷츠 역할은 바꿀 수 없다.
  await f.denied('/role-api/debate', { action: 'moderate', id: room.id, version, request_id: crypto.randomUUID(), text: '시작', roles: { dots: '전체 검토' } }, pickle, 400);
  const opened = await f.api('/role-api/debate', { action: 'moderate', id: room.id, version, request_id: crypto.randomUUID(), text: '시작합니다.', roles: { duet: '시간대별 준비 절차 비교' }, mode: 'pros' }, pickle);
  const after = opened.room || opened;
  assert.equal(after.roles.duet, '시간대별 준비 절차 비교');
  assert.equal(after.roles.dots, '비용 수치만 검증');
  assert.equal(after.mode, 'pros');
});

test('피클 배정 · 순차 처리 순서는 사용자 지정이 우선이고, 없으면 피클이 정한다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const free = (await f.api('/api/pickleplan', plan({ workflow: 'sequential' }))).plan;
  assert.equal(free.order, null);
  const a = await f.api('/role-api/jobs', { plan_id: free.id, request_id: free.request_id, title: free.title, source: free.source,
    roles: ['muse', 'dots'], order: ['dots', 'muse'] }, pickle);
  let view = (await f.api('/api/state')).jobs.find((j) => j.id === a.id);
  assert.deepEqual(view.flow.sequence, ['dots', 'muse', 'pickle']);
  const fixed = (await f.api('/api/pickleplan', plan({ workflow: 'sequential', order: ['muse', 'duet', 'dots'] }))).plan;
  const base = { plan_id: fixed.id, request_id: fixed.request_id, title: fixed.title, source: fixed.source, roles: ['duet', 'muse'] };
  await f.denied('/role-api/jobs', { ...base, order: ['duet', 'muse'] }, pickle, 409);
  const b = await f.api('/role-api/jobs', base, pickle);
  view = (await f.api('/api/state')).jobs.find((j) => j.id === b.id);
  assert.deepEqual(view.flow.sequence, ['muse', 'duet', 'pickle']);
  // 병렬 업무에는 순서를 줄 수 없다.
  await f.denied('/api/jobs', { request_id: 'p1', title: 'x', source: 'y', roles: ['duet', 'dots'], workflow: 'parallel', order: ['dots', 'duet'] }, account(owner), 400);
});

test('피클 배정 · 맡긴 토론에서 피클은 맡긴 항목(동시 발언·라운드)만 개회 때 정하고, 발언 순서는 정하지 않는다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const base = { action: 'create', consent: true, title: '시간대', goal: '비교', participants: ['pickle', 'duet', 'muse', 'dots'], mode: 'free', rounds: 2, moderated: true, delegate: true };
  const room = await f.api('/api/debate', { ...base, request_id: crypto.randomUUID(), delegate_items: ['order', 'parallel'] });
  const r = room.room || room;
  // 예전 지침을 쓰는 앱이 order를 보내도 막히지 않고, 순서만 무시한다.
  assert.deepEqual(r.delegated, ['parallel']);
  const view = await f.api('/role-api/debate', { action: 'get', id: r.id }, pickle);
  const version = (view.room || view).version ?? view.version;
  assert.match(view.guide, /parallel\(true 동시 발언/);
  assert.doesNotMatch(view.guide, /order|발언 순서/);
  const say = (extra) => ({ action: 'moderate', id: r.id, version, request_id: crypto.randomUUID(), text: '시작', ...extra });
  // 사용자가 정한 라운드 수·토론 방식은 바꿀 수 없다.
  await f.denied('/role-api/debate', say({ rounds: 4 }), pickle, 400);
  await f.denied('/role-api/debate', say({ mode: 'pros' }), pickle, 400);
  const opened = await f.api('/role-api/debate', say({ order: ['dots', 'duet', 'muse'], parallel: false }), pickle);
  const after = opened.room || opened;
  assert.deepEqual(after.participants, ['pickle', 'duet', 'muse', 'dots']);
  assert.equal(after.turn, 'duet');
  assert.equal(after.rounds, 2);
});

test('피클 배정 · 맡긴 토론에서 피클은 후보 중 참여자를 고르고, 역할을 정한 비서는 뺄 수 없다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const base = { action: 'create', consent: true, title: '시간대', goal: '비교', participants: ['pickle', 'duet', 'muse', 'dots'], mode: 'free', rounds: 2,
    moderated: true, delegate: true, roles: { dots: '비용만 검증' } };
  const made = await f.api('/api/debate', { ...base, request_id: crypto.randomUUID(), delegate_items: ['participants', 'mode'] });
  const r = made.room || made;
  assert.deepEqual(r.delegated, ['participants', 'mode']);
  const view = await f.api('/role-api/debate', { action: 'get', id: r.id }, pickle);
  assert.match(view.guide, /participants\(피클 포함, 후보 중 실제 참여자/);
  const version = (view.room || view).version ?? view.version;
  const send = (extra) => ({ action: 'moderate', id: r.id, version, request_id: crypto.randomUUID(), text: '시작합니다.', ...extra });
  // 사용자가 역할을 정한 닷츠는 뺄 수 없고, 후보 밖 비서는 넣을 수 없다.
  await f.denied('/role-api/debate', send({ participants: ['pickle', 'duet'] }), pickle, 400);
  await f.denied('/role-api/debate', send({ participants: ['pickle'] }), pickle, 400);
  const opened = await f.api('/role-api/debate', send({ participants: ['pickle', 'dots', 'duet'] }), pickle);
  const after = opened.room || opened;
  assert.deepEqual(after.participants, ['pickle', 'duet', 'dots']);
  assert.equal(after.roles.muse, undefined);
  // 빠진 뮤즈는 토론을 볼 수 없다.
  const muse = await f.browser('muse');
  await f.denied('/role-api/debate', { action: 'get', id: r.id }, muse, 404);
});

test('피클 배정 · 사용자가 정한 참여자는 피클이 바꿀 수 없다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const made = await f.api('/api/debate', { action: 'create', consent: true, title: '주제', goal: '목표', participants: ['pickle', 'duet', 'muse'],
    mode: 'free', rounds: 2, moderated: true, delegate: true, delegate_items: ['mode'], request_id: crypto.randomUUID() });
  const r = made.room || made;
  const view = await f.api('/role-api/debate', { action: 'get', id: r.id }, pickle);
  const version = (view.room || view).version ?? view.version;
  await f.denied('/role-api/debate', { action: 'moderate', id: r.id, version, request_id: crypto.randomUUID(), text: '시작', participants: ['pickle', 'duet'] }, pickle, 400);
});

test('피클 배정 · 배정하는 순간 요청을 취소하면 업무가 생기지 않거나 취소되지 않은 것으로 남는다', async (t) => {
  const f = fixture(t), pickle = await f.browser('pickle');
  const { plan: p } = await f.api('/api/pickleplan', plan());
  const make = () => f.api('/role-api/jobs', { plan_id: p.id, request_id: p.request_id, title: p.title, source: p.source, roles: ['dots'] }, pickle);
  const cancel = () => f.api('/api/pickleplan', { action: 'cancel', id: p.id });
  const check = ({ act, other }) => {
    const row = f.sql.prepare('SELECT job_id,cancelled_at FROM ieum_plan_request').get(), jobs = f.sql.prepare('SELECT id FROM ieum_job').all();
    const made = [act, other].find((x) => x.id), refused = [act, other].find((x) => x instanceof Error);
    if (refused) assert.match(refused.message, /취소한 배정 요청/);
    assert.deepEqual([jobs.map((j) => j.id), row.job_id, !!row.cancelled_at], refused ? [[], null, true] : [[made.id], made.id, false]);
  };
  assert.ok(await everyStep(f, make, cancel, check) > 3);
  assert.ok(await everyStep(f, cancel, make, check) > 0);
});
