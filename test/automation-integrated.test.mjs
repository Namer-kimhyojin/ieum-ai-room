// End-to-end checks against the built worker, in-memory migrations and a simulated
// clock. The shared fixture disables outbound requests and asserts none were tried.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, owner, other, pickleMakes } from './project-fixture.mjs';

const overview = (f, who = owner) => f.api('/api/automation', { action: 'overview' }, account(who));
const intervals = (f, minutes) => f.api('/api/automation', { action: 'intervals', minutes });
const agent = (view, role) => view.agents.find((a) => a.role === role);
const accountTool = (f, name, who = owner) => f.client('dots', '/mcp', name, account(who));
async function bridge(f, role) {
  const { key } = await f.api('/api/key', { role });
  return (name) => f.client(role, '/bridge', name, { Authorization: 'Bearer ' + key });
}
function clock(t) {
  const start = 2_000_000_000;
  let at = start;
  t.mock.method(Date, 'now', () => at * 1000);
  return {
    start,
    move(offset) {
      at = start + offset;
    },
  };
}
const readHistory = (f) => f.sql.prepare('SELECT * FROM ieum_checkin ORDER BY id').all();
const readMonitors = (f) => f.sql.prepare('SELECT * FROM ieum_monitor ORDER BY owner,role').all();

test('통합 점검 · 대시보드와 상태 열람은 실행 기록이나 예약을 만들지 않는다', async (t) => {
  const f = fixture(t),
    browser = await f.browser('pickle'),
    duet = await bridge(f, 'duet');
  const { automation } = await accountTool(f, 'ieum_setup')({ role: 'dots' });
  assert.equal(automation.account_tool, 'ieum_checkin_dots');
  assert.equal(automation.role_tool, 'ieum_checkin');
  assert.equal(automation.automatic_wakeup, false);
  assert.equal(automation.scheduled_label, 'self_reported');
  assert.equal(automation.history_per_kind, 24);
  await f.api('/role-api/state', undefined, browser);
  await f.api('/role-api/debate', { action: 'list' }, browser);
  await duet('ieum_status')({});
  await duet('ieum_list')({});
  await duet('ieum_debate')({ action: 'list' });
  await f.api('/api/debate', { action: 'next' });
  await f.api('/api/state');
  await f.api('/api/connections', {});
  f.sql
    .prepare(
      "UPDATE ieum_link SET pair_ticket='sensitive-ticket',pair_mark='private-mark',pair_until=? WHERE owner=? AND role='duet'",
    )
    .run(Math.floor(Date.now() / 1000) + 500, owner);
  for (let i = 0; i < 2; i++) {
    const view = await overview(f);
    assert.equal(view.agents.length, 6);
    assert.equal(view.items.length, 0);
    assert.doesNotMatch(JSON.stringify(view), /sensitive-ticket|private-mark|pair_ticket|pair_hash|mcp_hash/);
    for (const a of view.agents) {
      assert.equal(a.monitor.external_confirmed, false);
      assert.equal(a.monitor.last_check, null);
      assert.equal(a.activity.last_integrated, null);
      assert.deepEqual(a.activity.history, []);
    }
  }
  assert.deepEqual(readHistory(f), []);
  assert.deepEqual(readMonitors(f), []);
});

test('통합 점검 · 역할별 자동 차례와 수동 업무를 구분하고 원문·승인·토론 순서를 보존한다', async (t) => {
  const f = fixture(t),
    pickle = await f.browser('pickle'),
    duet = await bridge(f, 'duet'),
    muse = await bridge(f, 'muse');
  const dots = accountTool(f, 'ieum_checkin_dots');
  const secret = '비공개 검토 자료 732';
  const manual = await f.api('/api/jobs', {
    request_id: 'manual',
    title: '수동 업무',
    source: secret,
    roles: ['dots'],
  });
  const parallel = await f.api(
    '/role-api/jobs',
    { request_id: 'parallel', title: '병렬 업무', source: secret, roles: ['muse', 'dots'] },
    pickle,
  );
  const chain = await f.api('/api/jobs', {
    request_id: 'sequence',
    title: '가상 순차 업무 418',
    source: secret,
    roles: ['duet', 'muse', 'dots'],
    workflow: 'sequential',
  });
  const room = await f.api('/api/debate', {
    action: 'create',
    request_id: 'room',
    consent: true,
    title: '토론 주제',
    goal: secret,
    participants: ['pickle', 'dots'],
  });
  const records = () => [
    ...f.sql.prepare('SELECT * FROM ieum_job ORDER BY id').all(),
    ...f.sql.prepare('SELECT * FROM ieum_debate ORDER BY id').all(),
  ];
  const before = records();
  const d = await dots({ scheduled: true });
  assert.equal(d.role, 'dots');
  assert.equal(d.ready, 2);
  assert.equal(d.scheduled, true);
  assert.ok(d.skill.revision);
  assert.equal(d.truncated, false);
  assert.equal(d.items.length, 3);
  assert.ok(
    d.items.some((i) => i.type === 'job' && i.id === manual.id && i.explicit_instruction && !i.automatic),
  );
  assert.ok(d.items.some((i) => i.type === 'job' && i.id === parallel.id && i.automatic));
  assert.ok(d.items.some((i) => i.type === 'debate' && i.id === room.id && i.status === 'ready'));
  assert.doesNotMatch(JSON.stringify(d), /가상 순차 업무 418|비공개 검토 자료 732/);
  const checkDuet = await duet('ieum_checkin')({});
  assert.equal(checkDuet.ready, 1);
  assert.deepEqual(
    checkDuet.items.map((i) => [i.type, i.id]),
    [['job', chain.id]],
  );
  assert.equal(checkDuet.scheduled, false);
  const checkMuse = await muse('ieum_checkin')({});
  assert.equal(checkMuse.ready, 1);
  assert.equal(checkMuse.items[0].requires_approval, false);
  assert.match(checkMuse.guide, /승인/);
  await muse('ieum_submit')({ id: parallel.id, role: 'duet', text: '역할 사칭' }, true);
  const lead = await f.api('/role-api/automation', { action: 'check' }, pickle);
  assert.equal(lead.role, 'pickle');
  assert.equal(lead.ready, 0);
  assert.equal(lead.items.length, 4);
  assert.ok(lead.items.every((i) => i.status === 'waiting'));
  for (const result of [lead, d, checkDuet, checkMuse, await overview(f)]) {
    assert.ok(!JSON.stringify(result).includes(secret));
  }
  const view = await overview(f);
  for (const [role, via, ready] of [
    ['duet', 'mcp', 1],
    ['muse', 'mcp', 1],
    ['dots', 'account', 2],
    ['pickle', 'browser', 0],
  ]) {
    const { monitor, activity } = agent(view, role);
    assert.equal(activity.history.length, 1);
    const event = activity.history[0];
    assert.equal(event.kind, 'integrated');
    assert.equal(event.via, via);
    assert.equal(event.scheduled, role === 'dots');
    assert.equal(event.ready, ready);
    assert.equal(event.at, monitor.last_check);
    assert.equal(event.revision, monitor.skill_revision);
    assert.equal(monitor.external_confirmed, false);
  }
  assert.deepEqual(records(), before);
  assert.equal((await accountTool(f, 'ieum_checkin_dots', other)({})).items.length, 0);
  assert.equal((await overview(f, other)).items.length, 0);
  assert.equal(agent(await overview(f), 'dots').activity.history.length, 1);
});

test('통합 점검 · 다른 역할 지정, 잘못된 도구·경로와 승인 해제 후 조회를 기록하지 않는다', async (t) => {
  const f = fixture(t),
    browser = await f.browser('duet'),
    duet = await bridge(f, 'duet');
  const check = { action: 'check' },
    rolePath = '/role-api/automation';
  await f.denied('/api/automation', check, account(owner), 403);
  await f.denied('/api/automation', { action: 'overview' }, browser, 401);
  await f.denied(rolePath, check, account(owner), 401);
  await f.denied(rolePath, { action: 'overview' }, browser, 403);
  await f.denied(rolePath, { action: 'intervals', minutes: 30 }, browser, 403);
  await f.denied('/api/automation', { action: 'overview', role: 'dots' }, account(owner), 400);
  await f.denied('/api/automation', undefined, account(owner), 405);
  for (const extra of [
    { scheduled: 1 },
    { scheduled: 'true' },
    { scheduled: null },
    { role: 'dots' },
    { owner: other },
    { actor: 'owner' },
  ]) {
    await f.denied(rolePath, { ...check, ...extra }, browser, 400);
    await duet('ieum_checkin')(extra, true);
    await accountTool(f, 'ieum_checkin_dots')(extra, true);
  }
  await duet('ieum_checkin_dots')({}, true);
  await accountTool(f, 'ieum_checkin')({}, true);
  await f.api('/api/browseroff', { role: 'duet' });
  await f.denied(rolePath, check, browser, 401);
  assert.deepEqual(readHistory(f), []);
  assert.deepEqual(readMonitors(f), []);
});

test('통합 점검 · 공통 주기 변경은 달라진 설정만 초기화하고 확인 기록과 다른 계정을 보존한다', async (t) => {
  const time = clock(t),
    f = fixture(t);
  for (const role of ['duet', 'muse'])
    await f.api('/api/monitor', {
      role,
      interval_minutes: role === 'duet' ? 30 : 15,
      external_confirmed: true,
    });
  await f.api(
    '/api/monitor',
    { role: 'muse', interval_minutes: 60, external_confirmed: true },
    account(other),
  );
  const duet = await bridge(f, 'duet');
  const poll = await duet('ieum_checkin')({ scheduled: true });
  const before = readMonitors(f);
  for (const v of [5, '30', null, {}, -1, 20])
    await f.denied('/api/automation', { action: 'intervals', minutes: v }, account(owner), 400);
  await f.denied(
    '/api/automation',
    { action: 'intervals', minutes: 30, external_confirmed: true },
    account(owner),
    400,
  );
  assert.deepEqual(readMonitors(f), before);
  time.move(10);
  await intervals(f, 30);
  const view = await overview(f);
  assert.ok(view.agents.every((a) => a.monitor.interval_minutes === 30));
  for (const { role, monitor } of view.agents) {
    assert.equal(monitor.external_confirmed, role === 'duet');
    assert.equal(monitor.configured_at, time.start + (role === 'duet' ? 0 : 10));
    assert.match(monitor.prompt, /30분마다/);
    assert.match(monitor.prompt, role === 'pickle' ? /통합 조회/ : /scheduled=true/);
  }
  const peer = agent(await overview(f, other), 'muse');
  assert.equal(peer.monitor.interval_minutes, 60);
  assert.equal(peer.monitor.external_confirmed, true);
  const once = readMonitors(f);
  time.move(20);
  await intervals(f, 30);
  assert.deepEqual(readMonitors(f), once);
  await intervals(f, 0);
  const disabled = agent(await overview(f), 'duet');
  assert.equal(disabled.monitor.last_check, poll.now);
  assert.equal(disabled.monitor.next_check, null);
  assert.equal(disabled.monitor.external_confirmed, false);
  assert.equal(disabled.monitor.prompt, '');
  assert.equal(disabled.activity.history.length, 1);
});

test('통합 점검 · 완료된 최근 세 구간만 집계하고 같은 구간의 중복·수동 조회를 제외한다', async (t) => {
  const time = clock(t),
    f = fixture(t),
    dots = accountTool(f, 'ieum_checkin_dots');
  const cadence = async () => agent(await overview(f), 'dots').activity.cadence;
  const period = 900;
  await intervals(f, 15);
  await dots({ scheduled: true });
  time.move(period - 1);
  await dots({ scheduled: true });
  assert.deepEqual(await cadence(), { matched: 0, total: 0, started_at: null });
  time.move(period);
  await dots({});
  await accountTool(f, 'ieum_next_dots')({});
  await accountTool(f, 'ieum_debate_dots')({ action: 'next' });
  assert.deepEqual(await cadence(), { matched: 1, total: 1, started_at: time.start });
  time.move(2 * period);
  await dots({ scheduled: true });
  assert.deepEqual(await cadence(), { matched: 1, total: 2, started_at: time.start });
  time.move(3 * period);
  await dots({ scheduled: true });
  assert.deepEqual(await cadence(), { matched: 2, total: 3, started_at: time.start });
  time.move(4 * period);
  await dots({ scheduled: true });
  assert.deepEqual(await cadence(), { matched: 2, total: 3, started_at: time.start + period });
  time.move(5 * period);
  assert.deepEqual(await cadence(), { matched: 3, total: 3, started_at: time.start + 2 * period });
  const snapshot = await overview(f);
  assert.equal(agent(snapshot, 'dots').monitor.external_confirmed, false);
  assert.equal(agent(snapshot, 'dots').monitor.overdue, false);
  assert.equal(agent(snapshot, 'dots').monitor.next_check, null);
  assert.equal(agent(snapshot, 'dots').activity.health.missed, 0);
  const pickle = await f.browser('pickle');
  const lead = await f.api('/role-api/automation', { action: 'check' }, pickle);
  assert.deepEqual(lead.overdue, []);
  await intervals(f, 60);
  assert.deepEqual(await cadence(), { matched: 0, total: 0, started_at: null });
});

test('통합 점검 · 같은 계정과 역할 안에서 조회 종류별 최근 24건을 독립적으로 보관한다', async (t) => {
  const time = clock(t),
    f = fixture(t),
    duet = await bridge(f, 'duet');
  const browser = await f.browser('duet');
  const integrated = duet('ieum_checkin'),
    job = duet('ieum_next'),
    debate = duet('ieum_debate');
  await accountTool(f, 'ieum_checkin_dots')({});
  await accountTool(f, 'ieum_checkin_dots', other)({ scheduled: true });
  for (let i = 0; i < 26; i++) {
    time.move(i);
    if (i % 2) await f.api('/role-api/automation', { action: 'check' }, browser);
    else await integrated({ scheduled: true });
    await job({});
    await debate({ action: 'next' });
  }
  const snapshot = await overview(f);
  const { history, last_integrated, last_job, last_debate } = agent(snapshot, 'duet').activity;
  assert.equal(history.length, 72);
  for (const kind of ['integrated', 'job', 'debate']) {
    const series = history.filter((h) => h.kind === kind);
    assert.equal(series.length, 24);
    assert.equal(series.at(-1).at, time.start + 2);
    assert.equal(series[0].at, time.start + 25);
    if (kind === 'integrated') {
      assert.equal(series.filter((h) => h.scheduled && h.via === 'mcp').length, 12);
      assert.equal(series.filter((h) => !h.scheduled && h.via === 'browser').length, 12);
    } else assert.ok(series.every((h) => !h.scheduled && h.via === 'mcp'));
  }
  assert.deepEqual([last_integrated, last_job, last_debate], Array(3).fill(time.start + 25));
  assert.equal(agent(snapshot, 'dots').activity.history.length, 1);
  assert.equal(agent(await overview(f, other), 'dots').activity.history.length, 1);
  assert.equal(readHistory(f).length, 74);
});

test('통합 점검 · 점검 시각 저장에 실패하면 이력도 함께 되돌린다', async (t) => {
  const f = fixture(t),
    browser = await f.browser('pickle');
  f.sql.exec(
    "CREATE TRIGGER fail_check BEFORE INSERT ON ieum_monitor BEGIN SELECT RAISE(ABORT,'test failure'); END;",
  );
  await f.denied('/role-api/automation', { action: 'check', scheduled: true }, browser, 503);
  assert.deepEqual(readHistory(f), []);
  assert.deepEqual(readMonitors(f), []);
});

test('REST handoff to an active legacy Pickle browser checks in without changing the browser grant', async (t) => {
  const f = fixture(t);
  pickleMakes(f.sql, owner);
  const pickle = await f.browser('pickle');
  const worker = await bridge(f, 'duet');
  const job = await f.api('/role-api/jobs', {
    request_id: 'legacy-pickle',
    title: '가상 보고 업무',
    source: '공유 원문',
    roles: ['duet'],
  }, pickle);
  await worker('ieum_submit')({ id: job.id, text: '검토 완료' });
  await f.api('/api/jobs', {
    request_id: 'unrelated-job',
    title: '다른 계정 업무',
    source: '다른 계정 원문',
    roles: ['duet'],
  }, account(other));

  f.sql.prepare("UPDATE ieum_link SET browser_write=0 WHERE owner=? AND role='pickle'").run(owner);
  const { token } = await f.api('/api/rest', { action: 'issue', role: 'pickle', revision: null });
  const signal = await f.request('/api/v1/pickle/poll', undefined, { Authorization: 'Bearer ' + token });
  assert.equal(signal.status, 200);
  assert.deepEqual((await signal.json()).next, { scope: 'job', id: job.id });

  const jobs = () => f.sql.prepare('SELECT * FROM ieum_job ORDER BY id').all();
  const before = jobs();
  const result = await f.api('/role-api/automation', { action: 'check', scheduled: true }, pickle);
  assert.equal(result.role, 'pickle');
  assert.equal(result.legacy_browser, true);
  assert.equal(result.suggested_next.id, job.id);
  assert.equal(result.scheduled, true);
  assert.deepEqual(result.items.map(i => i.id), [job.id]);
  assert.equal(result.skill.role, 'pickle');
  assert.deepEqual(jobs(), before);
  assert.equal(f.sql.prepare("SELECT browser_write FROM ieum_link WHERE owner=? AND role='pickle'").get(owner).browser_write, 0);
  assert.equal(readHistory(f).filter(r => r.role === 'pickle' && r.kind === 'integrated').length, 1);
  await f.denied('/role-api/automation', { action: 'intervals', minutes: 30 }, pickle, 403);
  assert.deepEqual((await f.api('/role-api/debate', { action: 'list' }, pickle)).rooms, []);
  await f.denied('/role-api/thread', { action: 'list', scope: 'job', id: job.id }, pickle, 403);
  await f.denied('/role-api/automation', { action: 'check' }, { Authorization: 'Bearer ' + token }, 401);
  await f.api('/api/browseroff', { role: 'pickle' });
  await f.denied('/role-api/automation', { action: 'check' }, pickle, 401);
});
