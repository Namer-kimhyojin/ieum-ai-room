import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, other, owner, pickleMakes } from './project-fixture.mjs';

// In-memory Worker requests only. Live synchronization must never execute a task.
const uuid = () => crypto.randomUUID();
const active = (view) => view.events.filter((e) => e.done == null);
const agent = (view, role) => view.agents.find((a) => a.role === role);
const priority = (event_id, urgent = true) => ({ action: 'priority', event_id, urgent });
const job = (roles, extra = {}) => ({
  title: '숨긴 제목',
  source: '공개하지 않을 원문',
  request_id: uuid(),
  roles,
  ...extra,
});
const room = (participants, extra = {}) => ({
  action: 'create',
  title: '숨긴 주제',
  goal: '비공개 목표',
  consent: true,
  request_id: uuid(),
  rounds: 1,
  participants,
  ...extra,
});
function board(t) {
  let now = 2_000_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  const f = fixture(t);
  const manage = (a, who = owner) => f.api('/api/live', a, account(who));
  const overview = (who) => manage({ action: 'overview' }, who);
  const pulse = () => manage({ action: 'pulse' });
  const dots = (name) => f.client('dots', '/mcp', name, account(owner));
  const history = () => f.sql.prepare('SELECT * FROM ieum_attention WHERE owner=? ORDER BY rowid').all(owner);
  const checks = () => f.sql.prepare('SELECT * FROM ieum_checkin WHERE owner=?').all(owner);
  return { f, manage, overview, pulse, dots, history, checks, tick: (n) => (now += n) };
}

test('실시간 · 모드 만료와 소유자 권한을 확인하고 짧은 갱신은 조회 기록과 상태를 바꾸지 않는다', async (t) => {
  const { f, manage, pulse, overview, tick, checks, history } = board(t);
  const browser = await f.browser('dots');
  const roleLive = (a) => f.api('/role-api/live', a, browser);
  const { id } = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }));
  await f.api('/api/jobs', job(['duet'], { workflow: 'sequential' }));
  const initial = await overview();
  assert.equal(initial.mode, 'normal');
  assert.equal(initial.agents.length, 6);
  assert.equal(initial.dots.ready, true, '알림은 비밀값 없이 켜져 있다');
  assert.equal(agent(initial, 'dots').pending, 1);
  assert.equal(agent(initial, 'duet').pending, 1);
  assert.ok(initial.agents.every((a) => a.checked === null));
  assert.doesNotMatch(JSON.stringify(initial), /숨긴 제목|공개하지 않을 원문|test-owner/);
  const own = await roleLive({ action: 'overview' });
  assert.deepEqual(
    own.agents.map((a) => a.role),
    ['dots'],
  );
  assert.deepEqual(
    own.events.map((e) => e.id),
    [id],
  );
  assert.equal(own.dots, null);
  const key = own.events[0].event_id;
  for (const a of [
    { action: 'mode', mode: 'eco' },
    priority(key),
    { action: 'recover' },
    { action: 'subscription_status' },
    { action: 'unsubscribe', confirm: true },
  ])
    await f.denied('/role-api/live', a, browser, 403);
  await f.denied('/api/live', priority(key), account(other), 409);
  assert.deepEqual((await overview(other)).events, []);
  for (const a of [
    { action: 'mode', mode: 'realtime', minutes: 5 },
    { action: 'mode', mode: 'unknown' },
    { action: 'pulse', role: 'owner' },
    { action: 'unsubscribe', confirm: false },
    priority(key, 'true'),
  ])
    await f.denied('/api/live', a);
  for (const [mode, minutes] of [
    ['focus', 15],
    ['urgent', 30],
    ['realtime', 60],
  ]) {
    await manage({ action: 'mode', mode, minutes });
    const current = await pulse();
    assert.equal(current.mode, mode);
    assert.equal(current.until, current.now + minutes * 60);
    assert.equal((await overview(other)).mode, 'normal');
    tick(minutes * 60 - 1);
    assert.equal((await pulse()).mode, mode);
    tick(1);
    const expired = await pulse();
    assert.equal(expired.mode, 'normal');
    assert.equal(expired.until, null);
  }
  await manage({ action: 'mode', mode: 'eco' });
  tick(99999);
  const prior = history();
  const state = await pulse();
  assert.equal(state.mode, 'eco');
  assert.equal(state.active, 2);
  assert.equal(state.until, null);
  assert.equal(state.events, undefined);
  assert.equal((await pulse()).marker, state.marker);
  const mini = await roleLive({ action: 'pulse', revision: agent(initial, 'dots').instructions.revision });
  assert.equal(mini.active, 1);
  assert.equal(mini.skill, undefined);
  assert.deepEqual(history(), prior);
  assert.deepEqual(checks(), []);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_monitor').get().n, 0);
  await manage(priority(key));
  assert.notEqual((await pulse()).marker, state.marker);
});

test('실시간 · 통합 점검, 다음 업무, 브라우저에서 같은 긴급 업무를 우선하며 일반 업무는 직접 지시가 필요하다', async (t) => {
  const { f, manage, overview, tick, dots } = board(t);
  pickleMakes(f.sql, owner);
  const browser = await f.browser('dots');
  const check = dots('ieum_checkin_dots');
  const next = dots('ieum_next_dots');
  async function expect(id) {
    const result = await check({});
    assert.equal(result.suggested_next.scope, 'job');
    assert.equal(result.suggested_next.id, id);
    assert.equal((await next({})).job.id, id);
    assert.equal((await f.api('/role-api/state', undefined, browser)).next_id, id);
  }
  const manual = await f.api('/api/jobs', job(['dots']));
  const a = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }));
  tick(5);
  const b = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }));
  await expect(a.id);
  const current = await overview();
  assert.ok(!active(current).some((e) => e.id === manual.id));
  assert.ok(active(current).every((e) => e.seen));
  const key = active(current).find((e) => e.id === b.id).event_id;
  await manage(priority(key));
  await expect(b.id);
  const requested = (await check({})).live.events;
  assert.equal(requested[0].event_id, key);
  assert.equal(requested[0].urgent, true);
  await manage(priority(key, false));
  await expect(a.id);
  await manage(priority(key));
  const { comment_id } = await f.api('/api/thread', {
    scope: 'job',
    id: manual.id,
    action: 'post',
    target: 'dots',
    text: '읽기만',
    request_id: uuid(),
  });
  const note = active(await overview()).find((e) => e.kind === 'mention' && e.ref === comment_id);
  await manage(priority(note.event_id));
  await expect(b.id);
  await dots('ieum_submit_dots')({ id: b.id, version: 1, text: '확인 결과' });
  await expect(a.id);
  await f.denied('/api/live', priority(key), account(owner), 409);
  assert.equal(active(await overview()).find((e) => e.id === b.id).role, 'pickle');
});

test('실시간 · 동시 동기화와 복구는 업무를 중복 생성하지 않고 역할별 접수와 피클 보고로 이어진다', async (t) => {
  const { f, manage, overview, pulse, history, checks, dots, tick } = board(t);
  const pickle = await f.browser('pickle');
  const { id } = await f.api('/role-api/jobs', job(['duet', 'dots']), pickle);
  assert.equal(history().length, 2);
  f.sql.prepare('DELETE FROM ieum_attention WHERE owner=?').run(owner);
  assert.equal((await pulse()).active, 0);
  await Promise.all([manage({ action: 'recover' }), manage({ action: 'recover' }), overview()]);
  assert.equal(history().length, 2);
  assert.deepEqual(checks(), []);
  assert.ok(history().every((e) => !e.seen));
  tick(10);
  const read = await dots('ieum_checkin_dots')({});
  assert.equal(read.live.events.length, 1);
  assert.equal(read.live.events[0].role, 'dots');
  assert.ok(read.live.events[0].seen);
  assert.equal(history().find((e) => e.role === 'duet').seen, null);
  tick(15);
  await dots('ieum_submit_dots')({ id, text: '닷츠 결과' });
  const partial = await overview();
  assert.deepEqual(
    active(partial).map((e) => e.role),
    ['duet'],
  );
  assert.equal(agent(partial, 'dots').done, 1);
  assert.equal(agent(partial, 'dots').average_seconds, 25);
  assert.equal(agent(partial, 'dots').checked, read.now);
  await f.api('/api/result', { id, role: 'duet', text: '듀엣 결과' });
  const finalTask = active(await overview());
  assert.deepEqual(
    finalTask.map((e) => [e.role, e.kind]),
    [['pickle', 'report']],
  );
  tick(17);
  await f.api('/api/final', { id, text: '취합 결과' });
  const closed = await overview();
  assert.deepEqual(active(closed), []);
  assert.equal(agent(closed, 'pickle').average_seconds, 17);
  assert.equal(history().length, 3);
  assert.ok(history().every((e) => e.done));
  assert.doesNotMatch(JSON.stringify(closed), /취합 결과|닷츠 결과|듀엣 결과/);
  const manual = await f.api('/api/jobs', job(['duet']));
  await f.api('/api/result', { id: manual.id, role: 'duet', text: '일반 업무' });
  assert.deepEqual(active(await overview()), []);
  await f.api('/api/reportrequest', { id: manual.id, requested: true });
  assert.deepEqual(
    active(await overview()).map((e) => [e.id, e.kind]),
    [[manual.id, 'report']],
  );
  await f.api('/api/reportrequest', { id: manual.id, requested: false });
  assert.deepEqual(active(await overview()), []);
});

test('실시간 · 듀엣 미투표, 발언, 댓글 지목을 분리하고 일시 정지와 재개 후에도 상태를 대조한다', async (t) => {
  const { f, manage, overview, dots } = board(t);
  const { key } = await f.api('/api/key', { role: 'duet' });
  const duet = (name) => f.client('duet', '/bridge', name, { Authorization: 'Bearer ' + key });
  const { id } = await f.api('/api/debate', room(['pickle', 'duet', 'dots'], { options: ['아침', '오후'] }));
  const state = () => f.api('/api/debate', { action: 'get', id });
  const control = async (action) =>
    f.api('/api/debate', { action, id, version: (await state()).version, request_id: uuid() });
  const kinds = async () =>
    active(await overview())
      .map((e) => e.role + '/' + e.kind)
      .sort();
  assert.deepEqual(await kinds(), ['duet/turn', 'duet/vote']);
  const note = await f.api('/api/thread', {
    scope: 'debate',
    id,
    action: 'post',
    text: '비공개 댓글',
    target: 'dots',
    request_id: uuid(),
  });
  const attention = active(await overview()).find((e) => e.kind === 'mention');
  assert.equal(attention.ref, note.comment_id);
  await manage(priority(attention.event_id));
  const inbox = await dots('ieum_checkin_dots')({});
  assert.equal(inbox.ready, 0);
  assert.equal(inbox.live.events.length, 1);
  assert.equal(inbox.live.events[0].urgent, true);
  assert.equal(inbox.live.events[0].ref, inbox.mentions[0].ref);
  assert.doesNotMatch(JSON.stringify(inbox.live), /비공개 댓글|숨긴 주제|비공개 목표/);
  await control('pause');
  assert.deepEqual(await kinds(), []);
  assert.deepEqual((await duet('ieum_checkin')({})).duet_reviews, []);
  await control('resume');
  assert.deepEqual(await kinds(), ['dots/mention', 'duet/turn', 'duet/vote']);
  const reopened = active(await overview()).find((e) => e.kind === 'mention');
  assert.equal(reopened.seen, null);
  assert.equal(reopened.urgent, false);
  await dots('ieum_thread_dots')({ scope: 'debate', id, action: 'resolve', comment_id: note.comment_id });
  assert.deepEqual(await kinds(), ['duet/turn', 'duet/vote']);
  const review = (await duet('ieum_checkin')({})).duet_reviews[0];
  assert.equal(review.needs_vote, true);
  const packet = await duet('ieum_debate_brief')(review.brief_args);
  const vote = {
    ...packet.vote_args,
    action: 'vote',
    choice: 0,
    score: 4,
    text: '이동 여유',
    reviewed_file_ids: [],
  };
  const cast = await duet('ieum_debate')(vote);
  assert.equal(cast.voted, true);
  assert.deepEqual(await kinds(), ['duet/turn']);
  assert.equal((await state()).turn, 'duet');
  const update = await duet('ieum_debate_brief')({ id });
  await duet('ieum_debate_speak')({ ...update.speak_args, text: '아침에 진행을 제안합니다.' });
  assert.deepEqual(await kinds(), ['dots/turn']);
  await dots('ieum_debate_dots')({
    action: 'speak',
    id,
    version: (await state()).version,
    request_id: uuid(),
    text: '시간을 확인했습니다.',
  });
  assert.deepEqual(await kinds(), ['pickle/report']);
  await control('stop');
  assert.deepEqual(await kinds(), []);
});

test('실시간 · 토론 집중과 업무 긴급 모드는 직접 지정한 우선 요청을 덮어쓰지 않는다', async (t) => {
  const { f, manage, dots, overview, tick } = board(t);
  const work = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }));
  tick(2);
  const discussion = await f.api('/api/debate', room(['pickle', 'dots']));
  assert.equal(work.id, discussion.id);
  const next = async () => (await dots('ieum_checkin_dots')({})).suggested_next.scope;
  assert.equal(await next(), 'job');
  await manage({ action: 'mode', mode: 'realtime', minutes: 15 });
  assert.equal(await next(), 'debate');
  const key = active(await overview()).find((e) => e.scope === 'debate').event_id;
  await manage({ action: 'mode', mode: 'urgent', minutes: 15 });
  assert.equal(await next(), 'job');
  await manage(priority(key));
  assert.equal(await next(), 'debate');
  assert.equal((await dots('ieum_next_dots')({})).job.id, work.id);
  await manage(priority(key, false));
  assert.equal(await next(), 'job');
});

test('닷츠 업무 이벤트 · 지정 업무만 조회하고 대기열의 다른 업무로 대체하지 않는다', async (t) => {
  const { f, dots } = board(t);
  const next = dots('ieum_next_dots');
  const older = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }));
  const target = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }));
  const manual = await f.api('/api/jobs', job(['dots']));
  const otherRole = await f.api('/api/jobs', job(['duet'], { workflow: 'sequential' }));
  const otherOwner = await f.api('/api/jobs', job(['dots'], { workflow: 'sequential' }), account(other));
  assert.equal((await next({ id: target.id })).job.id, target.id);
  for (const id of [manual.id, otherRole.id, otherOwner.id, 99999]) {
    assert.equal((await next({ id })).job, null);
  }
  await dots('ieum_submit_dots')({ id: target.id, version: 1, text: '지정 업무 결과' });
  assert.equal((await next({ id: target.id })).job, null);
  assert.equal((await next({})).job.id, older.id);
});
