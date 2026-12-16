import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture, account, owner, other } from './project-fixture.mjs';

async function room(t) {
  const base = 2_000_000_000;
  let at = base;
  t.mock.method(Date, 'now', () => at * 1000);
  const f = fixture(t);
  const overview = (who = owner) => f.api('/api/automation', { action: 'overview' }, account(who));
  const health = async (role = 'dots', who = owner) =>
    (await overview(who)).agents.find((a) => a.role === role).activity.health;
  const settings = (minutes = 15, confirm = true, role = 'dots') =>
    f.api('/api/monitor', { role, interval_minutes: minutes, external_confirmed: confirm });
  await settings();
  const dots = (tool) => f.client('dots', '/mcp', 'ieum_' + tool + '_dots', account(owner));
  return {
    f,
    base,
    go: (offset) => {
      at = base + offset;
    },
    settings,
    overview,
    health,
    check: dots('checkin'),
    job: dots('next'),
  };
}

test('점검 복구 · 유예 시간, 실제 예약 표시, 같은 구간 중복 실행과 계정 분리', async (t) => {
  const { go, base, overview, health, check, f } = await room(t);
  go(901);
  assert.equal((await health()).state, 'waiting');
  go(961);
  const s = await check({ scheduled: true });
  assert.equal(s.health.last_scheduled, base + 961);
  assert.equal(s.health.prompt, undefined);
  go(963);
  await check({ scheduled: true });
  go(990);
  const h = await health();
  assert.deepEqual(h.windows, [{ start: base, end: base + 990, kind: 'scheduled' }]);
  assert.equal(h.state, 'ok');
  assert.equal(h.grace_seconds, 90);
  assert.equal(h.last_integrated, base + 963);
  assert.match(h.prompt, /ieum_checkin_dots/);
  assert.equal((await health('dots', other)).state, 'disabled');
  assert.equal((await health('duet')).state, 'disabled');
  go(1890);
  assert.deepEqual(
    (await health()).windows.map((x) => x.kind),
    ['missing', 'scheduled'],
  );
  go(1960);
  assert.equal((await health()).state, 'late');
  assert.equal((await overview()).recovery.ok, true);
  assert.equal(f.sql.prepare('SELECT count(*) AS c FROM ieum_checkin').get().c, 2);
});

test('점검 복구 · 업무만 조회한 경우와 표시 없는 통합 조회, 실제 지연 및 재개를 구분', async (t) => {
  const { go, base, job, check, health, settings } = await room(t);
  go(800);
  assert.match((await job({})).automation_hint, /ieum_checkin_dots/);
  go(995);
  const partial = await health();
  assert.equal(partial.windows[0].kind, 'partial');
  assert.equal(partial.missed, 1);
  assert.equal(partial.last_integrated, null);
  assert.equal(partial.last_scheduled, null);
  const manual = await check({});
  assert.equal(manual.health.state, 'partial');
  assert.equal(manual.health.missed, 0);
  go(1890);
  assert.equal((await health()).state, 'unmarked');
  assert.equal((await health()).last_scheduled, null);
  go(2200);
  await check({ scheduled: true });
  go(2790);
  const h = await health();
  assert.equal(h.state, 'ok');
  assert.equal(h.last_scheduled, base + 2200);
  assert.deepEqual(
    h.windows.map((x) => x.kind),
    ['scheduled', 'unmarked', 'partial'],
  );
  await settings(60, false);
  const reset = await health();
  assert.equal(reset.state, 'unconfirmed');
  assert.deepEqual(reset.windows, []);
  assert.equal(reset.next, base + 2790 + 3600);
  await settings(0, false);
  assert.equal((await health()).next, null);
});

test('점검 복구 · 연속 수동 조회가 같은 구간의 실제 예약 증거를 지우지 않는다', async (t) => {
  const { go, base, f, check, health } = await room(t);
  go(100);
  await check({ scheduled: true });
  for (let i = 0; i < 28; i++) {
    go(400 + i);
    await check({});
  }
  go(990);
  const h = await health();
  assert.equal(h.windows[0].kind, 'scheduled');
  assert.equal(h.last_scheduled, base + 100);
  assert.equal(h.last_integrated, base + 427);
  assert.equal(f.sql.prepare('SELECT count(*) AS c FROM ieum_checkin').get().c, 24);
  f.sql.exec('DELETE FROM ieum_automation_window');
  assert.equal((await health()).windows[0].kind, 'unknown');
  for (let i = 2; i < 10; i++) {
    go(i * 900);
    await check({});
  }
  assert.ok(f.sql.prepare('SELECT count(*) AS c FROM ieum_automation_window').get().c <= 5);
});

test('점검 복구 · 대기열 복원 실패 후 안전하게 재조회하며 업무와 점검 기록을 대신 만들지 않는다', async (t) => {
  const { f, overview } = await room(t);
  await f.api('/api/jobs', {
    title: '가상',
    source: '지연 확인',
    request_id: 'example-test',
    roles: ['dots'],
    workflow: 'sequential',
  });
  f.sql.exec(
    "DELETE FROM ieum_attention; CREATE TRIGGER transient BEFORE INSERT ON ieum_attention BEGIN SELECT RAISE(ABORT,'unavailable'); END;",
  );
  assert.equal((await overview()).recovery.ok, false);
  f.sql.exec('DROP TRIGGER transient');
  const v = await overview();
  assert.equal(v.recovery.pending, 1);
  assert.equal(v.recovery.ok, true);
  assert.equal((await overview()).recovery.pending, 1);
  assert.equal(f.sql.prepare('SELECT count(*) AS c FROM ieum_checkin').get().c, 0);
  assert.equal(f.sql.prepare('SELECT dots FROM ieum_job').get().dots, null);
  assert.equal(f.sql.prepare('SELECT seen FROM ieum_attention').get().seen, null);
});

test('점검 복구 · 기존 실행 지침과 사용자 점검용 복구 문구를 분리한다', async (t) => {
  const { f, settings, overview } = await room(t);
  for (const role of ['duet', 'pickle', 'muse']) await settings(15, true, role);
  for (const a of (await overview()).agents) {
    assert.match(a.activity.health.prompt, /예약을 생성·변경하지/);
    assert.match(a.activity.health.prompt, /실제/);
    assert.match(a.monitor.prompt, /긴급 요청/);
    if (a.role === 'duet') assert.match(a.monitor.prompt, /duet_reviews/);
    if (a.role === 'pickle') assert.match(a.activity.health.prompt, /agent#automation/);
  }
  await f.denied('/role-api/automation', { action: 'overview' }, await f.browser('duet'), 403);
});
