import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('ui/automation.js', 'utf8');
function fixture(role = 'owner') {
  const timers = new Map(),
    handlers = {},
    calls = [],
    nodes = new Map();
  const labels = ['pickle', 'duet', 'muse', 'dots'];
  const names = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠' };
  const agents = labels.map((role, i) => ({
    role,
    monitor: { interval_minutes: 15, external_confirmed: i !== 3, overdue: true, next_check: 9000 },
    activity: {
      cadence: { total: 10, matched: 0 },
      health: {
        state: ['waiting', 'unmarked', 'partial', 'unconfirmed'][i],
        next: i ? 10700 : 9950,
        grace_seconds: 120,
        last_integrated: 9500,
        last_scheduled: null,
        prompt: role + ' <복구>',
        windows: ['unmarked', 'partial', 'missing', 'unknown', 'scheduled'].map((kind, n) => ({
          start: 9000 - n * 900,
          end: 9900 - n * 900,
          kind,
        })),
      },
    },
  }));
  const result = { now: 10000, agents, items: [], recovery: { at: 9999, pending: 2, ok: true } };
  const node = (id) => {
    if (id.includes(':focus')) return null;
    if (!nodes.has(id))
      nodes.set(id, {
        hidden: true,
        checked: false,
        setAttribute() {},
        scrollIntoView() {},
        focus() {},
      });
    return nodes.get(id);
  };
  let index = 0;
  const f = { agents, result, timers, calls, handlers, node };
  const ctx = {
    role,
    state: { agents },
    mode: 'automation',
    labels,
    names,
    modal: { open: false },
    isOwner: () => role === 'owner',
    window: {},
    document: {
      hidden: false,
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
    },
    monitorIntervals: new Map([
      [15, '15분'],
      [30, '30분'],
    ]),
    monitorEdits: new Map(),
    avatar: () => '',
    icon: () => '',
    time: String,
    action: (title, op, icon, cls, extra) => `<button ${extra}>${title}</button>`,
    h: (s) => String(s).replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    $: node,
    connectionWarning: () => '',
    roleSkill: () => '',
    toast() {},
    clearTimeout(id) {
      timers.delete(id);
    },
    setTimeout(fn, ms) {
      timers.set(++index, { fn, ms });
      return index;
    },
    api: async (path, body) => {
      calls.push({ path, ...body });
      if (f.fail) throw Error('일시 오류');
      if (f.hold)
        await new Promise((resolve) => {
          f.release = resolve;
        });
      if (body.action === 'check')
        return {
          role,
          now: result.now,
          items: [],
          health: agents[1].activity.health,
          guide: '',
          scheduled: body.scheduled,
        };
      return structuredClone(result);
    },
  };
  const hub = runInNewContext(source + '\nautomationCenter', ctx);
  Object.assign(f, {
    hub,
    ctx,
    html: () => node('#automation').outerHTML,
    click: (value, role) => hub.click({ dataset: { value, role }, setAttribute() {} }),
    async tick(ms) {
      assert.equal(timers.size, 1);
      const [id, task] = [...timers][0];
      assert.equal(task.ms, ms);
      timers.delete(id);
      await task.fn();
    },
  });
  hub.page();
  return f;
}

test('서버 유예 시간과 통합 조회를 우선하며 보존 한계를 누락으로 표시하지 않는다', async () => {
  const w = fixture();
  await w.hub.enter();
  assert.match(w.html(), /서버 자동 재점검.*9999/);
  assert.match(w.html(), /처리 대기 2건/);
  assert.match(w.html(), /유예 시간 중/);
  assert.doesNotMatch(w.html(), /목표 시각 .*회 경과|예약 실행 표시 누락/);
  for (const label of [
    '예약 표시 없음',
    '업무·토론만 조회',
    '조회 기록 없음',
    '보존 기록 부족',
    '앱 예약 미확인',
    '예약 표시 1/4구간',
  ])
    assert.ok(w.html().includes(label), label);
  assert.match(w.html(), /data-target="ac-recovery-duet"/);
  assert.match(w.html(), /duet &lt;복구&gt;/);
  assert.doesNotMatch(w.html(), /<복구>/);
  w.result.now = 10070;
  w.agents[0].monitor.overdue = false;
  w.result.recovery = { at: 10070, ok: false, pending: null };
  await w.tick(60000);
  assert.match(w.html(), /목표 시각 1회 경과/);
  assert.match(w.html(), /통합 조회 지연/);
  assert.match(w.html(), /일부 기록 확인 불가/);
  assert.doesNotMatch(w.html(), /처리 대기 null건/);
});

test('소유자 조회 오류는 마지막 결과를 유지하고 5·15·30·60초까지만 간격을 늘린다', async () => {
  const w = fixture();
  await w.hub.enter();
  w.fail = true;
  for (const ms of [60000, 5000, 15000, 30000, 60000]) {
    await w.tick(ms);
    assert.match(w.html(), /마지막 조회 결과/);
    assert.match(w.html(), /서버 자동 재점검/);
  }
  w.fail = false;
  await w.tick(60000);
  assert.doesNotMatch(w.html(), /마지막 조회 결과/);
  await w.tick(60000);
  assert.ok(w.calls.every((c) => c.action === 'overview'));
  w.ctx.document.hidden = true;
  w.handlers.visibilitychange();
  assert.equal(w.timers.size, 0);
  w.ctx.mode = 'jobs';
  w.ctx.document.hidden = false;
  w.handlers.visibilitychange();
  assert.equal(w.timers.size, 0);
});

test('응답 대기 중 편집을 시작하면 현재 입력을 덮지 않고 쓰기를 재시도하지 않는다', async () => {
  const w = fixture();
  await w.hub.enter();
  const original = w.html();
  w.hold = true;
  const pending = w.tick(60000);
  w.hub.input({ dataset: { ac: 'minutes', role: 'duet' }, value: '30' });
  w.result.now++;
  w.release();
  await pending;
  assert.equal(w.html(), original);
  assert.equal(w.node('#ac-fix-duet').hidden, true);
  w.fail = true;
  await w.click('save', 'duet');
  await w.tick(60000);
  assert.equal(w.calls.filter((c) => c.path === 'monitor').length, 1);
  assert.match(w.html(), /저장 여부를 확인하지 못했습니다/);
});

test('역할 화면은 직접 조회할 때만 예약 표시를 기록하고 지연 원인을 설명한다', async () => {
  const w = fixture('duet');
  await w.hub.enter();
  await w.hub.refresh();
  assert.deepEqual(w.calls, []);
  w.node('#ac-scheduled').checked = true;
  w.hub.input({ dataset: { ac: 'scheduled' }, checked: true });
  await w.click('check');
  assert.equal(w.calls[0].scheduled, true);
  assert.match(w.html(), /실제 예약으로 시작한 경우에만/);
  assert.doesNotMatch(w.html(), /복구 문구 복사/);
  w.fail = true;
  await w.click('check');
  assert.equal(w.calls[1].scheduled, false);
  assert.equal(w.timers.size, 0);
  assert.equal(w.calls.length, 2);
});

test('첫 조회가 멈춰도 다음 점검으로 복구하며 늦은 응답을 다시 반영하지 않는다', async () => {
  const w = fixture();
  w.hold = true;
  const initial = w.hub.enter();
  await w.tick(20000);
  await initial;
  assert.match(w.html(), /5초 후 다시 확인/);
  w.hold = false;
  w.result.now = 11111;
  await w.tick(5000);
  const latest = w.html();
  assert.match(latest, /11111 기준/);
  w.result.now = 22222;
  w.release();
  await Promise.resolve();
  assert.equal(w.html(), latest);
  assert.equal(w.calls.length, 2);
  w.hub.reset();
  assert.equal(w.timers.size, 0);
});
