import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('ui/pulse.js', 'utf8');
function view(path = '/room', role = 'owner') {
  const badge = {
      setAttribute(k, v) {
        this[k] = v;
      },
    },
    panel = {},
    timers = new Map(),
    handlers = {},
    calls = [],
    notices = [],
    sync = [];
  let id = 0;
  const ctx = {
    location: { pathname: path },
    DEMO: path === '/demo',
    role,
    labels: ['pickle', 'duet', 'muse', 'dots'],
    state: role ? { role, compose_workspace: 'private' } : null,
    mode: 'jobs',
    modal: { open: false },
    document: {
      hidden: false,
      addEventListener: (event, handler) => {
        handlers[event] = handler;
      },
    },
    window: {},
    toast: (s) => notices.push(s),
    setTimeout: (fn, ms) => {
      timers.set(++id, { fn, ms });
      return id;
    },
    clearTimeout: (n) => timers.delete(n),
    $: (sel) =>
      sel === '#live-count'
        ? badge
        : sel.startsWith('#skill-')
          ? { querySelector: (s) => (panel[s] ||= {}) }
          : null,
    api: async (name, args) => {
      calls.push([name, { ...args }]);
      return ctx.response;
    },
    syncOpenBoard: async () => {
      sync.push('jobs');
    },
    discussion: {
      sync: async () => {
        sync.push('debate');
        return !ctx.draft;
      },
    },
  };
  const watcher = runInNewContext(source + '\n;livePulse', ctx);
  const hide = (hidden) => {
    ctx.document.hidden = hidden;
    handlers.visibilitychange();
  };
  const run = async (delay, data = {}) => {
    assert.equal(timers.size, 1);
    const [key, { fn, ms }] = timers.entries().next().value;
    assert.equal(ms, delay);
    timers.delete(key);
    ctx.response =
      typeof data.then === 'function'
        ? data
        : { role: ctx.role, now: 100, marker: 'A', active: 2, mode: 'normal', ...data };
    await fn();
  };
  return { ctx, panel, badge, calls, notices, sync, watcher, timers, hide, run };
}

test('표시 중인 인증 화면만 모드에 따라 확인하고, 첫 조회나 같은 기록에는 본문을 읽지 않는다', async () => {
  for (const [path, role] of [
    ['/demo', 'owner'],
    ['/guide', 'owner'],
    ['/guide/detail', 'owner'],
    ['/privacy', 'owner'],
    ['/agent', null],
    ['/room', null],
    ['/agent', 'owner'],
  ]) {
    const { watcher, timers, hide } = view(path, role);
    watcher.start();
    hide(false);
    assert.equal(timers.size, 0);
  }
  const { ctx, watcher, run, badge, timers, calls, hide, sync } = view();
  watcher.start();
  watcher.start();
  await run(0);
  assert.equal(badge.textContent, '2');
  assert.equal(badge.hidden, false);
  await run(20000, { mode: 'eco' });
  await run(60000, { mode: 'urgent', until: 101 });
  await run(5000, { mode: 'focus', until: 200 });
  await run(5000, { mode: 'realtime', until: 99 });
  assert.deepEqual(sync, []);
  await run(20000, { active: 0 });
  assert.deepEqual(sync, ['jobs']);
  assert.equal(badge.hidden, true);
  hide(true);
  assert.equal(timers.size, 0);
  hide(false);
  await run(0, { active: 0 });
  assert.deepEqual(sync, ['jobs']);
  ctx.role = null;
  ctx.state = null;
  await run(20000);
  assert.equal(timers.size, 0);
  assert.equal(calls.length, 7);
  for (const c of calls) assert.deepEqual(c, ['live', { action: 'pulse' }]);
});

test('토론 초안과 업무 검색을 보존하고 제출이나 예약 조회 없이 보류된 변경을 나중에 반영한다', async () => {
  const { ctx, watcher, run, sync } = view();
  watcher.start();
  await run(0);
  ctx.mode = 'debate';
  ctx.draft = true;
  await run(20000, { marker: 'B' });
  ctx.draft = false;
  await run(20000, { marker: 'B' });
  await run(20000, { marker: 'B' });
  assert.deepEqual(sync, ['debate', 'debate']);
  ctx.mode = 'jobs';
  ctx.modal.open = true;
  await run(20000);
  ctx.modal.open = false;
  ctx.document.activeElement = { id: 'search' };
  await run(20000);
  assert.deepEqual(sync, ['debate', 'debate']);
  ctx.document.activeElement = null;
  await run(20000);
  assert.deepEqual(sync, ['debate', 'debate', 'jobs']);
  ctx.mode = 'compose';
  await run(20000, { marker: 'C' });
  assert.equal(sync.length, 3);
});

test('접속한 비서의 지침 개정만 반영하고 표시된 버전을 다음 요청에 보낸다', async () => {
  const { ctx, watcher, run, sync, notices, panel, calls } = view('/agent', 'duet');
  ctx.state.skill = { role: 'duet', name: '듀엣 지침', revision: 'old', version: '1.6.2' };
  const skill = {
    role: 'duet',
    revision: 'new',
    version: '1.7.0',
    summary: '검토 지침',
    instructions: '<b>승인한 범위만</b>',
  };
  watcher.start();
  await run(0, { skill: { ...skill, role: 'pickle' } });
  assert.equal(ctx.state.skill.revision, 'old');
  await run(20000, { skill });
  assert.equal(ctx.state.skill.name, '듀엣 지침');
  assert.equal(ctx.state.skill.revision, 'new');
  assert.equal(panel['#instructions-duet'].textContent, skill.instructions);
  await run(20000, { skill });
  assert.deepEqual(
    calls.map(([, p]) => p.revision),
    ['old', 'old', 'new'],
  );
  assert.equal(notices.length, 1);
  assert.deepEqual(sync, ['jobs']);
});

test('대기 중인 이전 로그인 응답과 숨겨진 탭의 늦은 응답을 무시하고 한 번만 재개한다', async () => {
  const { watcher, run, timers, badge, hide, sync } = view();
  watcher.start();
  const pending = Promise.withResolvers();
  const first = run(0, pending.promise);
  hide(true);
  hide(false);
  assert.equal(timers.size, 0);
  pending.resolve({ role: 'owner', marker: 'stale', active: 30 });
  await first;
  assert.equal(badge.hidden, true);
  await run(0);
  assert.equal(badge.textContent, '2');
  const slow = Promise.withResolvers();
  const late = run(20000, slow.promise);
  watcher.reset();
  watcher.start();
  slow.resolve({ role: 'owner', marker: 'discard', active: 10 });
  await late;
  assert.equal(badge.hidden, true);
  await run(0, { role: 'muse', active: 7 });
  assert.equal(badge.hidden, true);
  assert.equal(timers.size, 1);
  assert.deepEqual(sync, []);
  watcher.reset();
  assert.equal(timers.size, 0);
});

test('모드 변경을 저장하면 절전 대기를 중단하고 새 주기를 확인한다', async () => {
  const { watcher, run, sync } = view();
  watcher.start();
  await run(0, { mode: 'eco' });
  watcher.wake();
  await run(0, { mode: 'focus', until: 160 });
  await run(5000, { mode: 'urgent', until: 180 });
  assert.deepEqual(sync, []);
});

test('실제 업무함 렌더링과 로그아웃이 폴링을 시작하고 중지한다', async () => {
  const app = readFileSync('ui/app.js', 'utf8');
  const nodes = new Map(),
    calls = [],
    timers = new Map();
  const node = (selector) => {
    if (!nodes.has(selector))
      nodes.set(selector, {
        open: false,
        addEventListener() {},
        removeAttribute() {},
        setAttribute() {},
        close() {},
      });
    return nodes.get(selector);
  };
  let count = 0;
  const context = {
    GUIDE: JSON.parse(readFileSync('shared/guide.json', 'utf8')),
    PROMPTS: {},
    composer: { reset() {} },
    location: new URL('https://example.invalid/room#jobs'),
    window: { addEventListener() {} },
    document: { addEventListener() {}, querySelector: node, querySelectorAll: () => [] },
    setInterval() {},
    setTimeout: (fn, ms) => {
      timers.set(++count, { fn, ms });
      return count;
    },
    clearTimeout: (id) => timers.delete(id),
    fetch: async (path, opts) => {
      calls.push(path);
      if (path === '/api/state')
        return Response.json({ role: 'owner', agents: [], jobs: [], compose_workspace: 'one' });
      assert.equal(path, '/api/live');
      assert.deepEqual(JSON.parse(opts.body), { action: 'pulse' });
      return Response.json({ role: 'owner', mode: 'focus', now: 110, until: 150, active: 4, marker: '1' });
    },
  };
  runInNewContext(app + '\n;\n' + source, context);
  await new Promise((resolve) => setImmediate(resolve));
  assert.match(node('#root').innerHTML, /id="live-count"/);
  const [entry] = [...timers].filter(([, v]) => v.ms === 0);
  assert.ok(entry);
  timers.delete(entry[0]);
  await entry[1].fn();
  assert.equal(node('#live-count').textContent, '4');
  context.render();
  assert.equal(node('#live-count').textContent, '4');
  assert.equal([...timers.values()].filter((t) => t.ms === 5000).length, 1);
  context.login();
  assert.equal([...timers.values()].filter((t) => t.ms === 5000).length, 0);
  assert.deepEqual(calls, ['/api/state', '/api/live']);
});
