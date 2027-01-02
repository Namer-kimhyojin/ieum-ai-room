// Local DOM and transport doubles exercise the real #automation route without app calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInContext, runInNewContext } from 'node:vm';

const read = (path) => readFileSync(path, 'utf8');
const src = [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "" };',
  read('ui/automation.js'),
  read('ui/pause.js'),
  read('ui/content.js'),
  read('ui/guide.js'),
  read('ui/help.js'),
  read('ui/app.js'),
].join('\n;\n');
const clock = 100_000;
function agent(role, index) {
  const on = index < 2;
  return {
    role,
    connected: true,
    monitor: {
      interval_minutes: on ? 60 : 0,
      external_confirmed: on,
      next_check: on ? (index ? clock + 600 : clock - 3700) : null,
      overdue: index === 0,
      last_check: on ? clock - 7300 : null,
      configured_at: clock - 14400,
      prompt: on ? role + ' <반복 지침>' : '',
    },
    activity: {
      last_integrated: on ? clock - 7300 : null,
      last_job: null,
      last_debate: null,
      cadence: { total: on ? 3 : 0, matched: index ? 3 : 2, started_at: clock - 10800 },
      history: on
        ? [
            {
              at: clock - 7300,
              kind: 'integrated',
              via: 'oauth',
              ready: 1,
              scheduled: true,
              revision: '<1>',
            },
            { at: clock - 10900, kind: 'job', via: 'mcp', ready: 0, scheduled: false },
          ]
        : [],
    },
  };
}
async function board(current = 'owner', integrated = false) {
  const owner = current === 'owner';
  const agents = ['pickle', 'duet', 'muse', 'dots'].map(agent);
  const items = [
    {
      type: 'job',
      kind: 'manual',
      id: 8,
      title: '<일반 안건>',
      actors: ['muse'],
      status: 'ready',
      explicit_instruction: true,
      requires_approval: true,
      updated: clock - 100,
    },
    {
      type: 'debate',
      kind: 'debate',
      id: 8,
      title: '토론 결론',
      actors: ['pickle'],
      status: 'finalize',
      automatic: true,
      updated: clock - 50,
    },
    {
      type: 'job',
      kind: 'sequential',
      id: 7,
      title: '수정 단계',
      actors: ['duet'],
      status: 'blocked',
      parent_id: 1,
      updated: clock - 20,
    },
  ];
  const state = {
    role: current,
    jobs: [],
    agents: owner ? agents : [],
    compose_workspace: owner ? 'a' : undefined,
  };
  const calls = [],
    nodes = new Map(),
    handlers = {},
    fixture = { calls, agents };
  const node = (id) => {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '',
        outerHTML: '',
        dataset: {},
        open: false,
        hidden: true,
        addEventListener() {},
        removeAttribute() {},
        setAttribute() {},
        focus() {},
        scrollIntoView() {},
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
        },
      });
    return nodes.get(id);
  };
  const ctx = {
    crypto,
    URLSearchParams,
    Response,
    location: new URL((owner ? '/room' : '/agent') + '#automation', 'https://example.test'),
    document: {
      querySelector: (s) => (s.includes(':focus') ? null : node(s)),
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
    },
    window: { addEventListener() {} },
    setInterval() {},
    clearTimeout() {},
    setTimeout(fn, ms) {
      if (ms === 60000) fixture.poll = fn;
    },
    fetch: async (path, options) => {
      if (path === '/api/state') return Response.json(state);
      if (path === '/role-api/check') return Response.json({ status: 'approved' });
      if (path === '/role-api/rpc')
        return Response.json({ result: { content: [{ text: JSON.stringify(state) }] } });
      // 서버 자동 실행·연결된 PC 목록은 별도 테스트(automation-ways-ui)에서 확인한다.
      if (path === '/api/autorun') return Response.json(fixture.autorun ?? { roles: {} });
      if (path === '/api/devices') return Response.json({ devices: fixture.devices ?? [] });
      const body = JSON.parse(options.body);
      calls.push(body);
      if (path === '/api/monitor') {
        const a = agents.find((a) => a.role === body.role);
        Object.assign(a.monitor, body);
        a.monitor.prompt = '새 지침';
        return Response.json({ ok: true });
      }
      assert.equal(path, owner ? '/api/automation' : '/role-api/automation');
      if(body.action==='route_probe') return Response.json({now:clock,ready:false,enabled:true});
      if (body.action === 'overview') {
        const response = Response.json({ agents, now: clock, items, ...fixture.extra });
        if (fixture.holdNext) {
          fixture.holdNext = false;
          await new Promise((resolve) => {
            fixture.release = resolve;
          });
        }
        return response;
      }
      if (body.action === 'intervals') {
        for (const a of agents)
          if (a.monitor.interval_minutes !== body.minutes) {
            a.monitor.interval_minutes = body.minutes;
            a.monitor.external_confirmed = false;
          }
        return Response.json({ ok: true });
      }
      if (body.action === 'check')
        return Response.json({
          now: clock,
          role: fixture.returnedRole || current,
          scheduled: body.scheduled,
          items,
          ready: 1,
          overdue: ['duet'],
          guide: '<지침>',
        });
      throw Error('unexpected automation operation');
    },
  };
  await runInNewContext(src, ctx);
  if (owner && !integrated) {
    ctx.switchBoard('automation');
    // The legacy view exercises older callers of the monitor API.
    await new Promise((resolve) => setImmediate(resolve));
  }
  if (owner && !integrated) calls.splice(0, 1);
  fixture.html = () => node('#automation').outerHTML || node('#root').innerHTML;
  fixture.click = (value, extra = {}) =>
    ctx.click({ dataset: { action: 'automation-op', value, ...extra }, setAttribute() {} });
  fixture.input = (id, ac, value, role) => {
    const el = node('#ac-' + id);
    el.dataset = { ac, role };
    el.closest = () => true;
    el.checked = value === true;
    el.value = String(value);
    handlers.input({ target: el });
  };
  fixture.node = node;
  fixture.ctx = ctx;
  fixture.route = async hash => {
    ctx.location.hash=hash;
    await ctx.switchBoard(ctx.boardForUrl());
  };
  assert.match(fixture.html(), integrated ? /ops-agent-grid/ : /자동화 관리센터/);
  return fixture;
}

test('old owner addresses share one operations tab with per-role settings and no laboratory panels', async () => {
  const b = await board('owner', true);
  assert.match(b.node('#root').innerHTML, /class="nav active" data-action="operations"/);
  assert.doesNotMatch(b.node('#root').innerHTML, /class="nav[^"]*" data-action="(automation|live|agents)"/);
  assert.match(b.html(), /피클 세부 설정·기록/);
  assert.match(b.html(), /정기 통합 조회 · 보조 일정/);
  assert.doesNotMatch(b.html(), /자동 협업 검증|담당 추천 비교|모두 적용/);
  assert.deepEqual(b.calls, [{ action: 'overview' }]);
});
test('메뉴 · 관리자 메뉴는 작업실·일감·지식·게재·협업 운영 다섯 갈래이고, 갈래 안의 화면은 아랫줄에 지금 화면 하나만 표시한다', async () => {
  const b = await board('owner', true);
  const html = b.node('#root').innerHTML, head = html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  assert.match(html, /<div class="room" data-mode="operations">\s*<header/);
  const nav = head.slice(head.indexOf('<nav'), head.indexOf('</nav>'));
  assert.deepEqual([...nav.matchAll(/data-action="(\w+)"/g)].map((m) => m[1]), ['office', 'jobs', 'results', 'content', 'operations']);
  assert.deepEqual([...nav.matchAll(/<\/svg>([^<]+)</g)].map((m) => m[1]), ['작업실', '일감', '지식', '게재', '협업 운영']);
  assert.doesNotMatch(nav, /사용 안내/);
  // 협업 운영 여섯 화면은 협업 운영에 있을 때 아랫줄로 보인다.
  const sub = head.slice(head.indexOf('<nav class="ops-nav"'), head.lastIndexOf('</nav>'));
  assert.deepEqual([...sub.matchAll(/<a href="([^"]+)"[^>]*><svg[\s\S]*?<\/svg><span>([^<]+)<\/span><\/a>/g)].map((m) => [m[1], m[2]]),
    [['#operations', '비서 연결'], ['#operations-activity', '활동 기록'], ['#operations-skills', '비서 지침'], ['#operations-storage', '파일 보관함'], ['#operations-security', '보안'], ['#operations-update', '업데이트']]);
  // 지금 화면 표시는 하나뿐. 위 갈래인 ‘협업 운영’은 갈래 표시만 한다.
  assert.equal([...head.matchAll(/aria-current="page"/g)].length, 1);
  assert.match(sub, /<a href="#operations" aria-current="page">/);
  assert.match(nav, /class="nav active" data-action="operations"[^>]*aria-current="true"/);
  const menu = head.slice(head.indexOf('<details class="owner-menu"'), head.indexOf('</details>'));
  assert.match(menu, /<summary aria-label="관리자 메뉴">/);
  assert.ok(menu.includes('href="/guide"'));
  assert.doesNotMatch(menu, /이음 첫 화면|보안/);
  assert.match(head, /<a class="brand" href="\/" aria-label="이음 첫 화면"[^>]*><b>[\s\S]*?<\/b>이음<span>/);
  // 새 연결·새 나라 알림은 메뉴를 열지 않아도 보인다.
  assert.ok(head.indexOf('id="security-badge"') < head.indexOf('<details class="owner-menu"'));
});
test('메뉴 · 관리자가 아닌 비서의 화면은 메뉴가 그대로다', async () => {
  const b = await board('duet');
  const html = b.node('#root').innerHTML, nav = html.slice(html.indexOf('<nav class="room-nav"'), html.indexOf('</nav>'));
  assert.deepEqual([...nav.matchAll(/data-action="(\w+)"/g)].map((m) => m[1]), ['jobs', 'debate', 'compose', 'operations']);
  assert.doesNotMatch(html, /class="ops-nav"/);
});
test('이음 줄 · 순서와 지금 차례를 그림과 글로 함께 알린다', async () => {
  const { ctx } = await board('owner', true);
  const html = ctx.threadLine([{ role: 'pickle', title: '피클', note: '일을 나눠요', state: 'done' }, { role: 'dots', title: '닷츠', state: 'now' }, { role: 'owner', title: '나' }], '식빵 글이 만들어지는 순서');
  assert.match(html, /^<ol class="thread" aria-label="식빵 글이 만들어지는 순서">/);
  assert.equal([...html.matchAll(/<li/g)].length, 3);
  assert.match(html, /<li class="done">[\s\S]*?<b>피클<\/b><small>일을 나눠요<\/small>/);
  assert.match(html, /<li class="now" aria-current="step">[\s\S]*?<b>닷츠<\/b><\/li>/);
});
test('automation owner sees estimates, distinct scheduled observations and filterable, escaped queue titles', async () => {
  const b = await board();
  assert.deepEqual(b.calls, [{ action: 'overview' }]);
  assert.match(b.html(), /목표 시각 2회 경과/);
  assert.match(b.html(), /최근 3개 점검 구간 중 2개/);
  assert.match(b.html(), /직전 조회와 1시간 간격/);
  assert.match(b.html(), /&lt;일반 안건&gt;/);
  assert.match(b.html(), /뮤즈 승인 필요/);
  assert.match(b.html(), /&lt;반복 지침&gt;/);
  assert.doesNotMatch(b.html(), /<일반 안건>|<반복 지침>/);
  b.input('query', 'query', '안건');
  assert.doesNotMatch(b.node('#ac-results').innerHTML, /토론 결론/);
  await b.click('reports');
  assert.match(b.html(), /토론 결론/);
  assert.doesNotMatch(b.html(), /일반 안건/);
  await b.poll();
  assert.equal(b.calls.length, 2);
});
test('owner keeps draft periods, clears changed confirmations, and bulk writes only on confirmation', async () => {
  const b = await board();
  const pickle = { role: 'pickle' };
  b.input('minutes-pickle', 'minutes', 30, 'pickle');
  assert.equal(b.node('#ac-confirmed-pickle').checked, false);
  assert.equal(b.node('#ac-copy-pickle').hidden, true);
  await b.poll();
  assert.equal(b.calls.length, 1);
  await b.click('refresh');
  assert.match(b.html(), /option value="30" selected/);
  await b.click('save', pickle);
  assert.deepEqual(b.calls.at(-2), { role: 'pickle', interval_minutes: 30, external_confirmed: false });
  b.input('batch', 'batch', 60);
  await b.click('intervals');
  assert.equal(b.calls.at(-1).action, 'overview');
  assert.match(b.node('#modal').innerHTML, /적용 확인/);
  await b.click('confirm');
  assert.deepEqual(b.calls.at(-2), { action: 'intervals', minutes: 60 });
  assert.equal(b.agents[1].monitor.external_confirmed, true);
});
test('automation stale draft cannot override an intervening edit after refresh', async () => {
  const b = await board();
  b.input('minutes-duet', 'minutes', 15, 'duet');
  b.agents[1].monitor.interval_minutes = 240;
  await b.click('refresh');
  await assert.rejects(b.click('save', { role: 'duet' }), /설정이 변경/);
  assert.equal(
    b.calls.every((c) => c.action === 'overview'),
    true,
  );
});
test('role landing, refresh and automatic timers never record a check. Scheduling is opt-in for one call only', async () => {
  const b = await board('pickle');
  await b.click('refresh');
  assert.deepEqual(b.calls, []);
  assert.equal(b.poll, undefined);
  assert.doesNotMatch(b.html(), /반복 지침 복사|통합 업무 목록/);
  await b.click('check');
  assert.deepEqual(b.calls.at(-1), { action: 'check', scheduled: false });
  assert.match(b.html(), /&lt;지침&gt;/);
  b.input('scheduled', 'scheduled', true);
  await b.click('check');
  assert.deepEqual(b.calls.at(-1), { action: 'check', scheduled: true });
  assert.equal(b.node('#ac-scheduled').checked, false);
  await b.click('check');
  assert.equal(b.calls.at(-1).scheduled, false);
  b.returnedRole = 'dots';
  await b.click('check');
  assert.match(b.html(), /조회한 역할이 다릅니다/);
  assert.doesNotMatch(b.html(), /일반 안건/);
});

test('recent manual observations cannot fill missing scheduled windows or be replaced by a stale response', async () => {
  const b = await board();
  b.holdNext = true;
  const stale = b.click('refresh');
  const pickle = b.agents[0];
  Object.assign(pickle.monitor, { last_check: clock - 1, next_check: clock + 3599, overdue: false });
  pickle.activity.last_integrated = clock - 1;
  pickle.activity.history.unshift({
    kind: 'integrated',
    at: clock - 1,
    via: 'browser',
    ready: 0,
    scheduled: false,
  });
  await b.click('refresh');
  assert.doesNotMatch(b.html(), /피클 조회 지연/);
  assert.match(b.html(), /피클 예약 실행 표시 누락/);
  assert.match(b.html(), /예약 표시 2\/3구간/);
  const latest = b.html();
  b.release();
  await stale;
  assert.equal(b.html(), latest);
});

test('운영 카드에서 무기한 구독과 기한이 있는 구독 및 갱신 실패를 구분한다',async()=>{
  const b=await board('owner',true);
  const dots={ready:true,account:{active:2,non_expiring:1,next_expiry:clock+3600},attempts:[]};
  b.extra={preferred:{dots,duet:{ready:true,connected:true,enabled:true}}};
  await b.route('#operations');
  assert.match(b.html(),/무기한 유지 1건/);
  assert.match(b.html(),/앱 자동 갱신 대상/);
  assert.match(b.html(),/이음 만료일 없음/);
  dots.attempts.push({channel:'account',operation:'subscribe',code:-32015});
  await b.route('#operations-dots');
  assert.match(b.html(),/기존 구독 활성 · 최근 등록 실패/);
  assert.ok(b.calls.every(a=>a.action==='overview'));
});

test('네 카드마다 두 테스트를 분리하며 열기만 해서는 신호를 보내지 않는다',async()=>{
  const b=await board('owner',true);
  for(const role of ['pickle','duet','muse','dots']){
    for(const route of ['access','tracking']){
      assert.ok(b.html().includes('data-value="probe-'+route+'" data-role="'+role+'"'));
      await b.click('probe-'+route,{role});
      assert.deepEqual(b.calls.at(-1),{action:'route_probe',role,route,send:false});
    }
  }
});

// ---- 1.12.0 · 비서별 자동 실행 방식 선택(기본: PC 없이 동작, PC 연결 도구는 선택 사항), 서버 자동 실행·연결된 PC,
// 자동 실행 테스트 주기, 브라우저 확인 번호 직접 입력, 키 복사 후 클립보드 정리, 안내 페이지 핵심 문구 ----
{
  const src = [
    'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
    'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "<p>닷츠 앱 연결 구독</p>", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "<p>듀엣 루틴</p>" };',
    read('ui/automation.js'),
    read('ui/connection-check.js'),
    read('ui/security.js'),
    read('ui/content.js'),
    read('ui/guide.js'), read('ui/help.js'),
    read('ui/pause.js'), read('ui/app.js'),
  ].join('\n;\n');
  const clock = 100_000;
  const hexId = (c) => c.repeat(32);

  // 실행 방식(worker/runner.js runnerView와 같은 모양). pick: { duet: 'pc' }
  function runnerFixture(pick = {}, more = {}) {
    const pcList = [60, 180, 300, 600, 900, 1800, 3600, 10800], serverList = { duet: [0, 900, 1800, 3600], dots: [300, 600, 1800, 3600] };
    return Object.fromEntries(['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'].map((k) => [k, {
      runner: pick[k] || null, server: serverList[k] ? { ok: true } : { ok: false, why: '서버가 이 앱을 대신 실행할 수 없습니다' },
      pc_interval: k === 'dots' ? 3600 : 300, pc_intervals: pcList,
      ...(serverList[k] ? { server_interval: k === 'duet' ? 900 : 300, server_intervals: serverList[k] } : {}), ...(more[k] || {}),
    }]));
  }
  function autorunFixture(pick, more) {
    return {
      runners: runnerFixture(pick, more),
      roles: {
        pickle: { mode: 'app_poll', available: false, enabled: true, last_run: clock - 300, next_run: clock + 300, late: false, interval_seconds: 300, note: '앱 예약이 조회합니다', log: [{ at: clock - 300, outcome: 'ok', detail: '대기 없음' }] },
        duet: { mode: 'routine', available: true, enabled: true, last_run: clock - 600, next_run: clock + 300, note: '', log: [{ at: clock - 600, outcome: 'ok', detail: '처리 1건' }, { at: clock - 900, outcome: 'error', detail: 'HTTP 401 <x>' }] },
        muse: { mode: 'app_poll', available: false, enabled: false, last_run: null, next_run: null, late: false, interval_seconds: 300, note: '뮤즈 앱의 조회 기록이 아직 없습니다.', log: [] },
        dots: { mode: 'app_poll', available: true, enabled: false, last_run: clock - 60, next_run: clock + 3540, late: false, interval_seconds: 3600, model: '@cf/x/model', events: { ready: true, active: 0 }, note: '닷츠 앱이 1시간마다 직접 조회합니다. 클라우드 실행을 켜면 PC 없이 서버가 처리합니다.', log: [] },
      },
    };
  }
  function deviceFixture() {
    const runs = Array.from({ length: 12 }, (_, i) => ({ role: i % 2 ? 'dots' : 'duet', at: new Date((clock - i * 60) * 1000).toISOString(), outcome: ['ok', 'error', 'timeout', 'skipped'][i % 4], seconds: 10 + i }));
    return [
      { device: hexId('a'), host: 'DESKTOP-<A>', version: '0.3.0', roles: ['duet', 'dots'], cli: { duet: 'claude', dots: 'codex' }, status: { duet: { state: 'ok', text: '조회 중' }, dots: { state: 'ok', text: '조회 중' } }, paused: false, last_seen: clock - 60, country: 'KR', runs, pending: [] },
      { device: hexId('b'), host: '', version: '0.2.9', roles: ['muse'], cli: { muse: 'gemini' }, paused: true, last_seen: clock - 120, country: 'US', runs: [], pending: [{ id: 'c1', type: 'resume' }] },
      { device: hexId('c'), host: 'OLD-PC', version: '0.2.0', roles: ['pickle'], cli: { pickle: 'gemini' }, paused: false, last_seen: clock - 1000, country: null, runs: [], pending: [] },
    ];
  }

  async function room({ path = '/room#operations', devices = deviceFixture(), autorun = autorunFixture(), cloud = false, agents: extraAgents, extra = {}, reach = null, items = [], overview = true, sites = false, registry = null, siteTools = null, release = null, pause = null, touch = false, clockwork = null } = {}) {
    const agents = ['pickle', 'duet', 'muse', 'dots'].map((role) => ({
      role, connected: false,
      monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
      activity: { last_integrated: null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history: [] },
      ...(extraAgents?.[role] || {}),
    }));
    const rest = ['pickle', 'muse', 'dots', 'duet'].map((role) => ({
      role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: 0, revision: role === 'dots' ? 'r1' : null,
      issued_at: null, last_test: null, last_poll: role === 'dots' ? clock - 60 : null, previous_poll: null, last_ready: null,
      native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null }, connect_ready: true,
    }));
    const state = { role: 'owner', jobs: [], agents, compose_workspace: 'a', release, ...(pause ? { pause } : {}) };
    const calls = [], nodes = new Map(), toasts = [], handlers = {}, timers = [];
    const node = (id) => {
      if (!nodes.has(id))
        nodes.set(id, {
          innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '',
          addEventListener() {}, removeAttribute() {}, setAttribute() {}, focus() {}, scrollIntoView() {},
          showModal() { this.open = true; }, close() { this.open = false; },
        });
      return nodes.get(id);
    };
    const clip = { text: '', denied: false };
    const f = { calls, state, node, toasts, timers, clip, devices, autorun, probe: { now: clock, ready: true, at: clock - 4000 }, refuse: null, replaced: [], on: {}, loads: 0 };
    const ctx = {
      crypto, URL, URLSearchParams, Response, AbortController,
      location: new URL(path, 'https://example.test'),
      navigator: {
        clipboard: {
          async writeText(t) { clip.text = t; },
          async readText() { if (clip.denied) throw Error('denied'); return clip.text; },
        },
      },
      document: {
        querySelector: (s) => (s.includes(':focus') ? null : node(s)),
        querySelectorAll: () => [],
        addEventListener(k, fn) { handlers[k] = fn; (f.on[k] ??= []).push(fn); },
        ...(registry ? { modelContext: registry } : {}),
      },
      window: { addEventListener(k, fn) { (f.on[k] ??= []).push(fn); } },
      ...(touch ? { addEventListener(k, fn) { (f.on[k] ??= []).push(fn); } } : {}), // 화면을 다시 만졌는지 보는 곳(ui/app.js lastTouch)
      history: { replaceState(_, __, url) { f.replaced.push(url); ctx.location = new URL(url, ctx.location); } },
      ...(clockwork ? { Date: Object.assign(function (...a) { return new Date(...a); }, { now: clockwork, parse: Date.parse, UTC: Date.UTC, prototype: Date.prototype }) } : {}),
      setInterval() {}, clearTimeout() {},
      setTimeout(fn, ms) { timers.push({ fn, ms }); return timers.length; },
      fetch: async (url, options) => {
        // 외부 OAuth 주소 도달 확인(백그라운드). 예: 비공개 사이트 로그인 화면 → 401 HTML
        if (String(url).includes('/.well-known/oauth-protected-resource'))
          return reach === 'blocked' ? new Response('<html>Sign in</html>', { status: 401, headers: { 'content-type': 'text/html' } })
            : Response.json({}, { status: 404 });
        if (url === '/api/state') { f.loads++; return Response.json(state); }
        const body = JSON.parse(options.body);
        calls.push({ path: url, ...body });
        if (url === '/api/automation' && body.action === 'route_probe') return Response.json(f.answer?.(body) ?? f.probe);
        // overview=false: 자동 실행 개요 조회 실패(연결 목록만 있음)
        if (url === '/api/automation' && !overview) return Response.json({ error: '일시 오류' }, { status: 503 });
        if (url === '/api/automation')
          return Response.json({ agents, now: clock, items, rest, dots_cloud: { enabled: cloud, available: true, models: ['@cf/x/model'], model: '@cf/x/model', runs: 0, last_check: cloud ? clock - 30 : null }, ...extra });
        if (url === '/api/autorun') return Response.json(f.autorun);
        if (url === '/api/devices') return Response.json({ devices: f.devices });
        if (f.refuse?.[url]) return Response.json({ error: f.refuse[url] }, { status: 409 });
        if (['/api/runnerset', '/api/autorunset', '/api/autorunnow', '/api/devicecommand', '/api/devicedelete', '/api/approve', '/api/deny'].includes(url))
          return Response.json({ ok: true, id: 'cmd1', ...f.answer?.[url] });
        if (url === '/api/connections') return Response.json({ agents });
        if (url === '/api/sitetools' && siteTools) return Response.json(await siteTools(body));
        throw Error('unexpected ' + url);
      },
    };
    await runInNewContext('const PERSONAL_INSTALL = ' + sites + ';' + src, ctx);
    ctx.toast = (text) => toasts.push(text);
    f.ctx = ctx;
    f.html = () => node('#automation').outerHTML || node('#root').innerHTML;
    f.click = (value, extra = {}) => ctx.click({ dataset: { action: 'automation-op', value, ...extra }, setAttribute() {} });
    f.input = (id, ac, value, extra = {}) => {
      const el = node(id);
      el.dataset = { ac, ...extra };
      el.closest = () => true;
      if (typeof value === 'boolean') el.checked = value;
      else el.value = value;
      handlers.input({ target: el });
    };
    f.settle = () => new Promise((r) => setImmediate(r));
    return f;
  }

  const runRow = (html, k) => html.slice(html.indexOf('id="ac-run-' + k + '"')).split('</details></li>')[0];
  test('비서별 자동 실행 · 세 방식 설명 → 비서마다 한 줄(앱·서버·PC 중 하나) → 접힌 앱 설정·PC 관리', async () => {
    const f = await room();
    const html = f.html();
    const ways = html.slice(html.indexOf('id="ops-ways"'));
    assert.match(ways, /비서마다 <b>하나만<\/b> 고르세요/);
    for (const t of ['각 AI 앱의 예약이 확인', '이음 서버가 대신 실행', '내 PC의 연결 도구가 실행']) assert.ok(ways.includes(t), t);
    for (const k of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) {
      const row = runRow(html, k);
      assert.equal((row.match(/type="radio"/g) || []).length, 3, k + ' 방식 셋 중 하나');
      assert.equal((row.match(/type="radio"[^>]*disabled/g) || []).length, ['duet', 'dots'].includes(k) ? 0 : 1, k + ' 서버를 못 쓰면 잠금');
    }
    assert.match(runRow(html, 'pickle'), /title="서버가 이 앱을 대신 실행할 수 없습니다"/);
    const folded = [...html.matchAll(/<details class="ops-way" data-way="(\w+)"[^>]*?( open)?>/g)].map((m) => [m[1], !!m[2]]);
    assert.deepEqual(folded, [['app', false], ['pc', false]]);
    const pc = html.slice(html.indexOf('id="ops-way-pc"'));
    assert.ok(pc.includes('irm https://example.test/connect.ps1 | iex'));
    assert.ok(pc.includes('href="/downloads/ieum-connect.exe"'));
    assert.equal(html.match(/data-ac="paircode"/g).length, 1);
    assert.ok(pc.includes('data-ac="paircode"') && pc.includes('id="ac-devices"'));
    assert.ok(html.indexOf('id="ac-agents"') < html.indexOf('id="ops-ways"'));
    const bare = (await room({ devices: [] })).html();
    assert.match(bare, /피클<\/h3>[\s\S]*?하루 한 번 확인 · 피클 앱 예약/);
    assert.doesNotMatch(bare.slice(0, bare.indexOf('id="ops-ways"')), /PC 연결 도구 · /);
  });

  test('ChatGPT 전용 기능 · Sites에서 대화와 화면 도구를 먼저, 자동 실행은 접어서 보여 준다', async () => {
    assert.doesNotMatch((await room()).html(), /ops-way-chatgpt/);
    const f = await room({ sites: true });
    const html = f.html(), g = JSON.parse(read('shared/guide.json')).chatgptSite;
    const box = html.slice(html.indexOf('id="ops-way-chatgpt"'), html.indexOf('id="ops-way-app"'));
    for (const k of ['plugin', 'chat', 'schedule', 'events', 'screen']) assert.ok(box.includes('<b>' + g[k].title + '</b>'), k);
    const background = box.indexOf('data-panel="chatgpt-background"');
    assert.ok(box.indexOf('<b>' + g.screen.title + '</b>') < background &&
      background < box.indexOf('<b>' + g.schedule.title + '</b>'));
    assert.match(box, /data-panel="chatgpt-background"\s*>/);
    assert.ok(box.includes(g.schedule.text));
    assert.ok(box.includes(g.schedule.ask), '예약은 말 한마디로 부탁할 수 있다');
    assert.doesNotMatch(box, /IEUM_EVENTS_KEY|키 만드는/, '알림은 비밀값 없이 켜져 있다');
    assert.match(box, /이벤트 설정 문구 복사/);
    for (const x of g.chat.examples) assert.ok(box.includes(x), x);
    // 복사 단추마다 복사할 글이 있다.
    for (const [, id] of box.matchAll(/data-target="([\w-]+)"/g)) assert.ok(box.includes('id="' + id + '"'), id);
  });

  const startPrompt = '대상 협업실 https://example.test/room\n' +
    JSON.parse(read('shared/guide.json')).chatgptSite.plugin.say.replaceAll('"', '&quot;');

  test('닷츠 설정 순서 · Sites에서는 주소를 넣는 화면 대신 플러그인 연결 문구를 준다', async () => {
    const step = async (sites) => {
      const f = await room({ sites });
      const html = f.html();
      const from = html.indexOf('id="ops-flow-dots"');
      return from < 0 ? '' : html.slice(from).match(/data-step="connect"[\s\S]*?<\/li>/)[0];
    };
    const g = JSON.parse(read('shared/guide.json')).chatgptSite;
    const site = await step(true);
    assert.ok(site.includes(g.plugin.ask) && site.includes(startPrompt));
    assert.doesNotMatch(site, /연결 화면 열기/);
    assert.match(await step(false), /연결 화면 열기/);
  });

  test('ChatGPT 전용 기능 · 화면 도구 호출과 계정 연결 확인을 구분한다', async () => {
    const g = JSON.parse(read('shared/guide.json')).chatgptSite;
    const way = (html) => html.match(/<details[^>]*id="ops-way-chatgpt"[^>]*>[\s\S]*?<\/summary>/)[0];
    const f = await room({ sites: true }), html = f.html();
    assert.match(way(html), /id="ops-way-chatgpt" open/);
    assert.match(way(html), /ac-bad">연결 확인 필요</);
    assert.ok(html.includes('id="chatgpt-site-plugin-say" hidden>' + startPrompt + '<'));
    assert.ok(html.includes('id="chatgpt-site-plugin-ask" hidden>' + g.plugin.ask + '<'));
    const at = clock - 120;
    const screen = (await room({ sites: true, agents: { dots: { activity: { last_integrated: at, last_job: null, last_debate: null,
      cadence: { total: 0, matched: 0, started_at: clock }, history: [{ kind: 'integrated', at, scheduled: false, via: 'webmcp' }] } } } })).html();
    assert.match(way(screen), /ac-bad">연결 확인 필요</);
    const done = (await room({ sites: true, agents: { dots: { account_setup: at } } })).html();
    assert.doesNotMatch(way(done), /\bopen\b/);
    assert.match(way(done), /ac-good">연결됨 · /);
  });

  test('ChatGPT Sites 첫 업무함 · 연결을 확인한 뒤 바로 현황판을 열거나 첫 업무를 작성한다', async () => {
    assert.doesNotMatch((await room({ path: '/room#jobs' })).html(), /id="chatgpt-start"/);
    const f = await room({ path: '/room#jobs', sites: true });
    assert.match(f.html(), /id="chatgpt-start"/);
    assert.ok(f.html().includes('id="chatgpt-start-prompt" hidden>' + startPrompt + '<'));
    assert.match(f.html().split('id="chatgpt-start"')[1], /data-action="handoff"[^>]*>(?:(?!<\/button>)[\s\S])*?첫 업무 쓰기<\/button>/);
    assert.doesNotMatch(f.html(), /비서를 먼저 연결하세요|이벤트 설정 문구 복사|예약 부탁 문구 복사/);
    f.state.agents.find((a) => a.role === 'dots').account_setup = clock;
    await f.ctx.syncOpenBoard();
    assert.match(f.html(), /닷츠 계정 연결을 확인했습니다/);
    assert.match(f.html(), /id="chatgpt-start-prompt" hidden>이음 업무 현황 보여 줘</);
    assert.deepEqual(f.calls, []);
  });

  test('화면 도구(WebMCP) · Sites 화면을 열면 ChatGPT가 쓸 도구를 한 번 등록하고, 결과와 오류를 돌려준다', async () => {
    const list = [
      { name: 'ieum_board', title: '업무 현황 보기', description: '현황', inputSchema: { type: 'object' }, read: true },
      { name: 'ieum_create', title: '새 업무 맡기기', description: '등록', inputSchema: { type: 'object' }, read: false },
    ];
    const siteTools = (b) => (!b.name ? { tools: list } : b.name === 'ieum_board' ? { ok: true, text: '진행 1' } : { ok: false, text: '제목을 확인하세요.' });
    const added = [];
    const registry = { registerTool: async (tool, options) => { added.push({ tool, options }); } };
    const f = await room({ sites: true, registry, siteTools });
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(added.map((x) => x.tool.name), ['ieum_board', 'ieum_create']);
    const [board, create] = added;
    assert.equal(board.tool.title, '업무 현황 보기');
    assert.deepEqual({ ...board.tool.annotations }, { readOnlyHint: true, untrustedContentHint: true });
    assert.equal(create.tool.annotations.readOnlyHint, false);
    assert.equal(board.options.signal.aborted, false);
    assert.match(f.node('#chatgpt-site-screen-status').textContent, /사용 가능/);
    assert.equal(await board.tool.execute({}), '진행 1');
    assert.deepEqual(f.calls.at(-1), { path: '/api/sitetools', name: 'ieum_board', args: {} });
    await assert.rejects(create.tool.execute({ title: '' }), /제목을 확인하세요/);
    await f.ctx.load();
    await new Promise((r) => setTimeout(r, 0));
    assert.equal(added.length, 2, '다시 불러와도 한 번만 등록한다');
    // 다른 설치본이나 지원하지 않는 브라우저에서는 아무 요청도 하지 않는다.
    for (const options of [{ sites: false, registry }, { sites: true }, { sites: true, registry: {} }])
      assert.ok(!(await room(options)).calls.some((c) => c.path === '/api/sitetools'));
    assert.equal(added.length, 2);
    f.on.pagehide[0]();
    assert.equal(board.options.signal.aborted, true);
    await assert.rejects(board.tool.execute({}), /로그인하세요/);
    f.on.pageshow[0]({ persisted: true });
    await f.settle();
    assert.equal(added.length, 4, '뒤로 가기로 화면을 복원하면 한 번 다시 등록한다');
    // 등록에 실패해도 화면은 그대로 쓸 수 있다.
    let fail = true;
    const bad = await room({ sites: true, siteTools, registry: { registerTool() { if (fail) throw Error('no'); } } });
    await new Promise((r) => setTimeout(r, 0));
    assert.match(bad.html(), /ops-ways/);
    assert.match(bad.node('#chatgpt-site-screen-status').textContent, /등록하지 못했습니다/);
    assert.equal(bad.node('#chatgpt-site-screen-retry').hidden, false);
    fail = false;
    await bad.ctx.click({ dataset: { action: 'sitetools-retry' } });
    assert.match(bad.node('#chatgpt-site-screen-status').textContent, /사용 가능/);
    assert.equal(bad.node('#chatgpt-site-screen-retry').hidden, true);
  });

  test('새 버전 알림 · 바뀐 점과 업데이트 문구를 보여 주고, 설치한 곳에 맞는 앱을 알려 준다', async () => {
    assert.doesNotMatch((await room()).html() + (await room()).node('#root').innerHTML, /새 버전/);
    const release = { current: '1.21.0', latest: '1.58.0', changes: ['한마디 업데이트 <b>'] };
    for (const [sites, app, phrase] of [[false, 'Claude Code', '이음(https://example.test)을 최신 버전으로 업데이트해 줘.'],
      [true, 'ChatGPT', '$ieum-install 이음(https://example.test)을 최신 버전으로 업데이트해 줘.']]) {
      const f = await room({ sites, release });
      const html = f.node('#root').innerHTML;
      const box = html.slice(html.indexOf('class="release-note"')).split('</section>')[0];
      assert.match(box, /새 버전 1\.58\.0/);
      assert.match(box, /지금은 1\.21\.0/);
      assert.ok(box.includes('한마디 업데이트 &lt;b&gt;'));
      assert.ok(box.includes(app), app);
      assert.ok(box.includes('id="update-request" hidden>' + phrase), phrase);
      assert.match(box, /data-target="update-request"/);
      // 설치 파일은 Cloudflare 협업실에만 맞는다
      assert.equal(box.includes('downloads/ieum-install.cmd'), !sites);
      assert.equal(box.includes('downloads/ieum-install.zip'), sites);
    }
  });

  test('협업실 일시정지 · 맨 위 띠와 단추로 알리고, 멈춘 동안의 조회 지연은 조치 필요로 세지 않는다', async () => {
    const late = { pickle: { monitor: { interval_minutes: 60, external_confirmed: true, next_check: clock - 3700, overdue: true, last_check: clock - 7300, configured_at: clock - 14400, prompt: '' } } };
    const open = await room({ agents: late });
    assert.doesNotMatch(open.node('#root').innerHTML, /pause-band/);
    assert.match(band(open.html()), /늦었습니다|늦어짐/);
    const far = Math.floor(Date.now() / 1000) + 86400 * 2;
    const f = await room({ agents: late, pause: { paused: true, since: clock, until: far } });
    const root = f.node('#root').innerHTML;
    const box = root.slice(root.indexOf('class="pause-band"')).split('</section>')[0];
    assert.match(box, /일시정지 중[\s\S]*에 다시 시작[\s\S]*data-pause="resume"[^>]*>지금 다시 시작/);
    assert.match(root, /data-pause="open"[^>]*>(<svg[\s\S]*?<\/svg>)?일시정지 중<\/button>/);
    assert.doesNotMatch(band(f.html()), /늦었습니다|늦어짐/);
    // 정한 시각이 지나면 새로 고치기 전에도 띠를 거둔다.
    assert.doesNotMatch((await room({ pause: { paused: true, since: clock, until: clock + 60 } })).node('#root').innerHTML, /pause-band/);
  });

  test('비서별 자동 실행 · 고르기 전 겹친 방식을 알리고, 지금 방식 그대로 한 번에 정한다', async () => {
    const f = await room();
    const html = f.html();
    assert.match(runRow(html, 'duet'), /서버와 PC가 함께 켜져 있습니다\.<\/b> 하나를 고르면 나머지는 쉽니다/);
    assert.match(html, /듀엣 · 실행 방식 2개가 함께 켜짐|실행 방식 2개가 함께 켜짐/);
    assert.match(html, /아직 고르지 않은 비서 6명/);
    await f.click('runner-keep');
    const sent = f.calls.filter((c) => c.path === '/api/runnerset');
    assert.equal(sent.length, 6);
    assert.deepEqual(sent.find((c) => c.role === 'duet'), { path: '/api/runnerset', role: 'duet', runner: 'server' });
    assert.deepEqual(sent.find((c) => c.role === 'dots'), { path: '/api/runnerset', role: 'dots', runner: 'pc' });
    const done = (await room({ autorun: autorunFixture({ pickle: 'app', duet: 'pc', muse: 'app', dots: 'pc', gemini: 'app', grok: 'app' }) })).html();
    assert.doesNotMatch(done, /아직 고르지 않은 비서|함께 켜져/);
  });

  test('비서별 자동 실행 · 고르면 바로 저장하고, 못 쓰는 방식은 바꾸지 않고 할 일을 알려 준다', async () => {
    const f = await room({ autorun: autorunFixture({ duet: 'server' }, { dots: { server: { ok: false, why: 'Workers AI 연결이 없습니다' } } }) });
    f.input('#ac-runner-row-duet-pc', 'runner', true, { role: 'duet', way: 'pc' });
    await f.settle();
    await f.settle();
    assert.deepEqual(f.calls.find((c) => c.path === '/api/runnerset'), { path: '/api/runnerset', role: 'duet', runner: 'pc' });
    assert.match(f.toasts.at(-1), /듀엣 · 이제 PC가 맡습니다\. 나머지 방식은 쉽니다/);
    // 이 비서를 맡은 PC가 없으면 바꾸지 않고 PC 연결을 연다 · 서버 설정이 없으면 이유를 말한다.
    const n = f.calls.length;
    f.input('#ac-runner-row-gemini-pc', 'runner', true, { role: 'gemini', way: 'pc' });
    await f.settle();
    assert.match(f.toasts.at(-1), /제미나이의 PC 연결이 먼저 필요합니다/);
    assert.match(f.html(), /id="ops-way-pc" open/);
    f.input('#ac-runner-row-dots-server', 'runner', true, { role: 'dots', way: 'server' });
    await f.settle();
    assert.match(f.toasts.at(-1), /Workers AI 연결이 없습니다/);
    assert.equal(f.calls.filter((c) => c.path === '/api/runnerset').length, 1);
    assert.equal(f.calls.length, n);
  });

  test('비서별 자동 실행 · 확인 간격은 고른 방식의 값이고 바꾸면 저장된다(PC 5분 → 10분)', async () => {
    const f = await room({ autorun: autorunFixture({ duet: 'pc', dots: 'server', pickle: 'app' }) });
    const html = f.html();
    assert.match(runRow(html, 'duet'), /id="ac-pcevery-duet"[\s\S]*<option value="300" selected>5분마다/);
    assert.match(runRow(html, 'dots'), /id="ac-serverevery-dots"[\s\S]*<option value="300" selected>5분마다/);
    assert.match(runRow(html, 'pickle'), /하루 한 번<\/b><small>앱에서 정함/);
    f.input('#ac-pcevery-duet', 'pcevery', '600', { role: 'duet' });
    await f.settle();
    await f.settle();
    assert.deepEqual(f.calls.find((c) => c.path === '/api/runnerset'), { path: '/api/runnerset', role: 'duet', pc_interval: 600 });
    assert.match(f.toasts.at(-1), /듀엣 확인 간격 · 10분마다/);
    // 바꾼 간격은 단계 카드의 방식 이름에도 그대로 나온다.
    const ten = (await room({ autorun: autorunFixture({ duet: 'pc' }, { duet: { pc_interval: 600 } }) })).html();
    assert.match(ten.slice(ten.indexOf('id="ac-agent-duet"')).split('</article>')[0], /PC 연결 도구 · 10분/);
  });

  test('잠자는 연결 · 선이 붙은 PC는 ‘일이 생기면 바로’로 적고, 정한 간격은 선이 끊겼을 때의 값으로 남긴다', async () => {
    const on = (await room({ autorun: autorunFixture({ duet: 'pc' }, { duet: { pc_interval: 600, pc_line: true } }) })).html();
    assert.match(on.slice(on.indexOf('id="ac-agent-duet"')).split('</article>')[0], /PC 연결 도구 · 일이 생기면 바로/);
    assert.match(runRow(on, 'duet'), /id="ac-pcevery-duet"[\s\S]*<option value="600" selected>10분마다[\s\S]*일이 생기면 바로 알림 · 30분마다 다시 확인/);
    const off = (await room({ autorun: autorunFixture({ duet: 'pc' }, { duet: { pc_interval: 600 } }) })).html();
    assert.doesNotMatch(off, /일이 생기면 바로/);
  });

  test('PC 상태 · 협업실은 PC 창과 같은 낱말·이유를 보여 주고, 오류인 비서를 조회 중으로 세지 않는다', async () => {
    const devices = [{ ...deviceFixture()[0], status: { duet: { state: 'error', text: "키 없음 · '다시 연결'로 협업실 승인을 받으세요" }, dots: { state: 'ok', text: '조회 중' } } }];
    const html = (await room({ devices, autorun: autorunFixture({ duet: 'pc', dots: 'pc' }) })).html();
    const row = runRow(html, 'duet');
    assert.match(row, /ac-badge ac-bad">PC 오류</);
    assert.match(row, /키 없음 · &#39;다시 연결&#39;/);
    assert.match(row, /data-value="pc-open" data-role="duet"/);
    assert.match(runRow(html, 'dots'), /PC 조회 중/);
    assert.match(html, /1명 맡는 중/);
    // 닷츠를 서버로 바꾼 직후: PC가 아직 '조회 중'으로 보고했어도 쉼으로 보고 맡은 수에 넣지 않는다.
    const moved = (await room({ devices: [deviceFixture()[0]], autorun: autorunFixture({ duet: 'pc', dots: 'server' }) })).html();
    assert.match(moved, /<b>닷츠<\/b> <small>codex<\/small> <span class="ac-badge ">쉼<\/span>/);
    assert.match(moved, /1명 맡는 중/);
    // 상태를 보내지 않는 옛 PC 도구: 키가 없는 비서는 조회 중이 아니다.
    const old = [{ ...deviceFixture()[0], version: '0.6.0', status: undefined }];
    assert.match(runRow((await room({ devices: old, autorun: autorunFixture({ duet: 'pc' }) })).html(), 'duet'), /PC 오류[\s\S]*키 없음/);
  });

  test('방식 선택 · 역할 세부 설정도 앱 기본 방식이 먼저이고 PC 연결 도구는 사용 중이어도 저절로 펼치지 않는다', async () => {
    const f = await room();
    await f.click('toggle', { role: 'dots' });
    const html = f.html();
    const detail = html.slice(html.indexOf('id="ac-detail-dots"'));
    const choices = [...detail.matchAll(/<details class="ops-choice[^"]*" role="listitem" data-panel="ops-choice-dots-(\w+)" data-way="\w+" ?(open)?>/g)].map((m) => [m[1], !!m[2]]);
    assert.deepEqual(choices.map(([id]) => id), ['app', 'cloud', 'pc']);
    assert.equal(choices.find(([id]) => id === 'pc')[1], false);
    // 앱 방식의 할 일은 바로 위 ‘설정 순서’가 보여 준다. 같은 복사 단추가 두 번 나오지 않게 접어 둔다.
    assert.ok(detail.indexOf('id="ops-flow-dots"') < detail.indexOf('class="ops-choices"'));
    assert.equal(choices[0][1], false);
    // 서버(클라우드)로 돌고 있으면 그 설정은 펼쳐 둔다.
    const cloud = await room({ devices: [], cloud: true, autorun: { roles: { dots: { mode: 'cloud', enabled: true, available: true, log: [] } } } });
    await cloud.click('toggle', { role: 'dots' });
    assert.match(cloud.html(), /data-panel="ops-choice-dots-cloud" data-way="cloud" open>/);
  });

  test('서버 자동 실행 · 서버를 고른 비서만 지금 실행, 실행 기록과 실패 이유, 409 이유', async () => {
    const f = await room({ devices: [], autorun: autorunFixture({ duet: 'server', dots: 'app', pickle: 'app' }) });
    let html = f.html();
    assert.match(runRow(html, 'duet'), /서버가 확인 중<[\s\S]*최근 [^<·]+ · 다음 [^<·]+</);
    assert.match(runRow(html, 'duet'), /서버 실행 기록 2건[\s\S]*HTTP 401 &lt;x&gt;/);
    assert.match(html, /data-value="autorun-now" data-role="duet"/);
    assert.doesNotMatch(html, /data-value="autorun-now" data-role="(dots|pickle)"/);
    await f.click('autorun-now', { role: 'duet' });
    assert.deepEqual(f.calls.find((c) => c.path === '/api/autorunnow'), { path: '/api/autorunnow', role: 'duet' });
    // 서버가 부르지 않았다고 답하면 ‘요청했습니다’라고 하지 않는다
    f.answer = { '/api/autorunnow': { run: { outcome: 'skipped', detail: '부를 듀엣 차례가 없습니다. 이미 부른 건은 다시 부르지 않습니다.' } } };
    await f.click('autorun-now', { role: 'duet' });
    assert.equal(f.toasts.at(-1), '부를 듀엣 차례가 없습니다. 이미 부른 건은 다시 부르지 않습니다.');
    f.answer = { '/api/autorunnow': { run: { outcome: 'ok', detail: '루틴 호출 접수 · 1건' } } };
    await f.click('autorun-now', { role: 'duet' });
    assert.match(f.toasts.at(-1), /듀엣 실행을 요청했습니다/);
    f.refuse = { '/api/autorunnow': '피클은 앱 예약으로 실행합니다. 앱에서 실행하세요.' };
    await f.click('autorun-now', { role: 'dots' });
    assert.equal(f.toasts.at(-1), '피클은 앱 예약으로 실행합니다. 앱에서 실행하세요.');
    f.autorun = null;
    await f.click('refresh');
    html = f.html();
    assert.match(html, /자동 실행 상태를 불러오지 못했습니다/);
  });

  test('연결된 PC · 이름(확인 안 됨)·역할·CLI·버전·국가·상태·명령·최근 실행 10건, 명령은 다음 확인 때 적용', async () => {
    const f = await room();
    const html = f.html();
    const card = (c) => html.slice(html.indexOf('id="ac-device-' + hexId(c) + '"')).split('</article>')[0];
    const a = card('a'), b = card('b'), c = card('c');
    assert.match(a, /<b>DESKTOP-&lt;A&gt;<\/b> <small class="ops-pair-unverified">\(PC가 밝힌 이름 · 확인 안 됨\)<\/small>/);
    assert.match(a, /<b>듀엣<\/b> <small>claude<\/small> <span class="ac-badge ac-good">조회 중<\/span>/);
    assert.match(a, /<b>닷츠<\/b> <small>codex<\/small>/);
    assert.match(a, /0\.3\.0/);
    assert.match(a, /한국/);
    assert.match(a, /실행 중/);
    assert.match(a, /data-type="pause"/);
    assert.equal((a.match(/<tr>\s*<td>/g) || []).length, 10, '최근 실행은 10건까지');
    assert.match(a, /<td>듀엣<\/td><td>완료<\/td><td>10초<\/td>/);
    // 마지막 실행이 실패면 이유와 고치는 법을 먼저 보여 준다(옛 PC 도구는 이유가 없다). 성공한 비서는 알리지 않는다.
    assert.match(a, /닷츠 실행 실패 · 이유 기록 없음 <small>[^<]+<\/small><\/b> PC 연결 도구를 0\.10\.0 이상/);
    assert.doesNotMatch(a, /듀엣 실행 실패/);
    assert.match(b, /이름 없는 PC/);
    assert.match(b, /일시 중지/);
    assert.match(b, /data-type="resume"/);
    assert.match(b, /대기 명령 · 다시 시작 · 다음 확인 때 적용됩니다\(1~5분\)/);
    assert.match(c, /연락 없음 15분\+/);
    for (const t of ['check_now', 'disconnect', 'delete']) assert.match(a, new RegExp('data-type="' + t + '"'));
    // 지금 확인 → devicecommand, 안내 토스트.
    await f.click('device-cmd', { device: hexId('a'), type: 'check_now' });
    assert.deepEqual(f.calls.find((x) => x.path === '/api/devicecommand'), { path: '/api/devicecommand', device: hexId('a'), type: 'check_now' });
    assert.match(f.toasts.at(-1), /다음 확인 때 적용됩니다\(1~5분\)/);
    // 연결 해제는 확인 창을 거친다(서버에서 재확인). 확인 전에는 보내지 않는다.
    const before = f.calls.filter((x) => x.path === '/api/devicecommand').length;
    await f.click('device-ask', { device: hexId('a'), type: 'disconnect' });
    assert.equal(f.calls.filter((x) => x.path === '/api/devicecommand').length, before);
    assert.match(f.node('#modal').innerHTML, /PC가 꺼져 있어도 10분 뒤에는 이음이 끊습니다/);
    await f.click('device-confirm');
    assert.deepEqual(f.calls.filter((x) => x.path === '/api/devicecommand').at(-1), { path: '/api/devicecommand', device: hexId('a'), type: 'disconnect' });
    await f.click('device-ask', { device: hexId('c'), type: 'delete' });
    await f.click('device-confirm');
    assert.deepEqual(f.calls.find((x) => x.path === '/api/devicedelete'), { path: '/api/devicedelete', device: hexId('c') });
    // 목록에 없는 기기·잘못된 명령은 보내지 않는다.
    const n = f.calls.length;
    await f.click('device-cmd', { device: hexId('d'), type: 'check_now' });
    await f.click('device-cmd', { device: hexId('a'), type: 'shell' });
    assert.equal(f.calls.length, n);
  });

  test('직접 설정 · CLI 설치·로그인·MCP 등록·시험 명령이 PC 도구(daemon)의 실제 명령과 같다', async () => {
    const f = await room();
    const html = f.html();
    // 역할별 기본 CLI(듀엣 claude · 닷츠 codex · 피클·뮤즈 gemini)와 같은 명령.
    assert.ok(html.includes('npm install -g @openai/codex'));
    assert.ok(html.includes('npm install -g @anthropic-ai/claude-code'));
    assert.ok(html.includes('npm install -g @google/gemini-cli'));
    assert.ok(html.includes('codex login'));
    assert.ok(html.includes('claude auth login'));
    assert.ok(html.includes('codex mcp add ieum_dots --url https://example.test/bridge --bearer-token-env-var IEUM_DOTS_MCP_KEY'));
    assert.ok(html.includes("claude mcp add --transport http --scope user ieum-duet https://example.test/bridge --header &#39;Authorization: Bearer ${IEUM_DUET_MCP_KEY}&#39;") ||
      html.includes("claude mcp add --transport http --scope user ieum-duet https://example.test/bridge --header 'Authorization: Bearer ${IEUM_DUET_MCP_KEY}'"));
    assert.ok(html.includes('ieum-connect check dots'));
    assert.match(html, /data-target="ac-cli-dots-install"/);
    // CLI를 바꾸면 그 역할 명령이 바뀐다.
    f.input('#clipick-dots', 'clipick', 'claude', { role: 'dots' });
    assert.ok(f.html().includes('claude mcp add --transport http --scope user ieum-dots'));
  });

  test('자동 실행 테스트 · 닷츠 대화상자의 제목·배지·안내가 실제 방식의 같은 주기를 말한다', async () => {
    const label = async (opts) => {
      const f = await room(opts);
      await f.click('probe-tracking', { role: 'dots' });
      await f.settle();
      return f.node('#route-probe').innerHTML;
    };
    // ChatGPT 예약(이음 앱 연결 조회, PC 없음) → 1시간.
    let html = await label({ devices: [] });
    assert.match(html, /<strong>ChatGPT 예약 · 1시간 · 이음 앱 연결 조회<\/strong>/);
    assert.match(html, /다음 1시간 조회 대기/);
    assert.doesNotMatch(html, /5분/);
    // 클라우드 실행을 켜면 → 5분.
    html = await label({ devices: [], cloud: true, autorun: { roles: { dots: { mode: 'cloud', enabled: true, available: true, log: [] } } } });
    assert.match(html, /<strong>클라우드 실행 · 5분<\/strong>/);
    assert.doesNotMatch(html, /1시간/);
    // PC 연결 도구가 닷츠를 조회하면 → 서버 권장 주기(닷츠 1시간).
    html = await label();
    assert.match(html, /<strong>PC 연결 도구 · 1시간<\/strong>/);
    assert.match(html, /다음 1시간 조회 대기/);
    // 피클 앱 예약은 매일(5분 간격 예약 불가).
    const f = await room({ devices: [] });
    await f.click('probe-tracking', { role: 'pickle' });
    await f.settle();
    const pickle = f.node('#route-probe').innerHTML;
    assert.match(pickle, /<strong>REST API 폴링 · 매일 · 피클 앱 예약<\/strong>/);
    assert.match(pickle, /다음 하루 조회 대기/);
    assert.match(pickle, /피클이 매일 이음에 스스로 확인하러 오는지 봅니다/);
  });

  test('자동 실행 테스트 · 제미나이는 시험 신호 대신 PC 연결 도구·앱 예약의 다음 조회를 기다린다', async () => {
    const open = async (opts) => {
      const f = await room(opts);
      f.probe = { now: clock, ready: true, at: null };
      await f.click('probe-tracking', { role: 'gemini' });
      await f.settle();
      return f.node('#route-probe').innerHTML;
    };
    // PC 없음 → Gemini 앱 예약 작업(매일). 듀엣의 ‘Claude Code 루틴’ 안내나 시험 신호 버튼이 나오면 안 된다.
    let html = await open({ devices: [] });
    assert.match(html, /<strong>Gemini 앱 연결 · 직접 요청 · 예약 작업\(선택\)<\/strong>/);
    assert.match(html, /class="pr-status pr-wait"[\s\S]*?다음 하루 조회 대기/);
    assert.doesNotMatch(html, /Claude Code 루틴|시험 신호 보내기|먼저 설정이 필요합니다/);
    // PC 연결 도구가 제미나이를 조회 중 → 5분, 트레이 ‘지금 확인’ 안내.
    html = await open({ devices: [{ device: hexId('d'), host: 'PC', version: '0.7.0', roles: ['gemini'], cli: { gemini: 'agy' }, status: { gemini: { state: 'ok', text: '조회 중' } }, paused: false, last_seen: clock - 60, country: 'KR', runs: [], pending: [] }] });
    assert.match(html, /<strong>PC 연결 도구 · 5분<\/strong>/);
    assert.match(html, /다음 5분 조회 대기/);
    assert.match(html, /PC 트레이 아이콘에서 ‘지금 확인’/);
    assert.doesNotMatch(html, /Claude Code 루틴|시험 신호 보내기/);
  });

  test('연결 시험 창 · 실제로 붙은 길에 맞는 문구를 주고, 스스로 갱신되는 연결은 그렇게 말한다', async () => {
    const open = async (role, patch, probe = {}) => {
      const f = await room({ devices: [], agents: { [role]: patch } });
      f.probe = { now: clock, ready: true, at: null, ...probe };
      await f.click('probe-access', { role });
      await f.settle();
      return f.node('#route-probe').innerHTML;
    };
    const app = { authorized_at: clock - 900, app: 'ChatGPT', access_expired: false };
    assert.match(await open('pickle', { app }), /이음 연결에서 ieum_status만 한 번 호출해 피클\(pickle\) 역할을 확인해 줘/);
    assert.match(await open('pickle', { connected: true }), /승인된 전용 브라우저에서/);
    assert.match(await open('muse', { app }), /[^’] ?이음 연결에서 ieum_status만/);
    assert.doesNotMatch(await open('muse', { app }), /이음 뮤즈 업무 연결에서/);
    assert.match(await open('muse', { muse_oauth_work: { authorized_at: clock - 900 } }), /이음 뮤즈 업무 연결에서/);
    const renew = await open('muse', { app }, { renew: true });
    assert.match(renew, /다음 호출 때 앱이 스스로 이어 붙입니다/);
    assert.doesNotMatch(renew, /새로 받아야/);
  });

  test('업무함 · 피클의 보고가 늦으면 앱인지 PC인지에 맞춰 무엇을 볼지 말한다', async () => {
    const f = await room({ path: '/room#jobs' });
    const hint = (late_after) => runInNewContext('state.pickle_reports = [{ id: 3, late: true, stage: "awaiting_poll", late_after: ' + late_after + ' }]; reportProgress({ id: 3 })', f.ctx);
    assert.match(hint(93600), /피클 앱의 예약이 켜져 있는지/);
    assert.match(hint(660), /PC 연결 도구가 켜져 있는지/);
    assert.doesNotMatch(hint(660), /피클 앱의 예약/);
  });

  test('닷츠 클라우드 · 건너뛴 일은 실패로 보이지 않고, 다시 할 시각과 못 하는 일을 말한다', async () => {
    const skip = '건너뜀 · 업무 #7은 파일을 만들어야 합니다. 닷츠 앱에서 “이음 업무 확인해줘”';
    const cloud = (d) => ({ enabled: true, available: true, models: ['@cf/x/model'], model: '@cf/x/model', runs: 1, last_check: clock - 30, last_run: clock - 60, ...d });
    const open = async (d) => {
      const f = await room({ devices: [], cloud: true, extra: { dots_cloud: cloud(d) }, autorun: { roles: { dots: { mode: 'cloud', enabled: true, available: true, log: [] } } } });
      const html = f.html();
      return { f, card: html.slice(html.indexOf('id="ac-dots-cloud"')).split('</article>')[0], html };
    };
    let v = await open({ last_ok: null, last_result: skip });
    assert.match(v.card, /class="ac-badge ">파일 일 남음</);
    assert.ok(v.card.includes(skip));
    assert.match(v.card, /글만 씁니다/);
    assert.ok(v.html.split('건너뜀 · 업무 #7').length > 2, '비서 카드에도 같은 글이 보인다');
    v = await open({ last_ok: false, last_result: '실패 · AI 서버가 붐빕니다.', retry_at: clock + 1500 });
    assert.match(v.card, /다시 시도/);
    assert.match(v.card, /새 요청이 오면 바로/);
    assert.match(v.html, /30분 뒤 저절로 다시 합니다/);
    assert.doesNotMatch(v.html, /Workers AI 사용량을 확인하세요/);
    assert.doesNotMatch((await open({ last_ok: true, last_result: '처리 1건' })).card, /다시 시도/);
  });

  test('비서별 자동 실행 · PC로 골랐지만 맡은 PC가 없으면 앱과 서버가 대신한다고 알린다', async () => {
    const f = await room({ devices: [], autorun: { roles: {}, runners: { pickle: { runner: 'pc', pc_ready: false, pc_interval: 300, pc_intervals: [300] } } } });
    assert.match(runRow(f.html(), 'pickle'), /연결할 때까지 앱 예약과 서버가 대신 확인합니다/);
  });

  test('비서별 자동 실행 · PC에 키는 있는데 그 비서만 보고에 없으면 PC 창에서 켜라고 한다', async () => {
    const pc = [{ device: hexId('a'), host: 'MY-PC', version: '0.12.1', roles: ['duet'], cli: {}, status: { duet: { state: 'ok', text: '조회 중' } }, paused: false, last_seen: clock - 30, country: null, runs: [], pending: [] }];
    const f = await room({ devices: pc, autorun: { roles: {}, runners: { pickle: { runner: 'pc', pc_ready: true, pc_interval: 300, pc_intervals: [300] } } } });
    const row = runRow(f.html(), 'pickle');
    assert.match(row, /PC에서 꺼짐/);
    assert.match(row, /PC 창에서 이 비서를 켜거나 다른 방식을 고르세요/);
    assert.doesNotMatch(row, /맡을 PC가 아직 없습니다/);
  });

  test('PC 연결 해제 창 · 어떤 키가 멈추고 어떤 키가 그대로인지 알린다', async () => {
    const f = await room();
    await f.click('device-ask', { device: f.devices[0].device, source: 'disconnect', type: 'disconnect' });
    const html = f.node('#modal').innerHTML;
    assert.match(html, /이 PC가 받은 키가 모두 멈춥니다/);
    assert.match(html, /앱에 넣은 키와 다른 PC의 키는 그대로입니다/);
    assert.doesNotMatch(html, /REST/);
    // 다시 쓰는 법은 명령어가 아니라 화면에 있는 단추로. 끊는 단추는 보안 화면과 같은 빨강
    assert.doesNotMatch(html, /ieum-connect|<code>/);
    assert.match(html, /비서 연결[^<]*‘연결하기’/);
    assert.match(html, /<button[^>]*class="sec-danger"[^>]*id="ac-device-confirm"[^>]*>/);
  });

  test('비서 연결 · 60일 쉬어 끝난 키는 연결됨으로 세지 않고, 다른 길이 살아 있으면 토큰 만료를 알리지 않는다', async () => {
    const f = await room({ devices: [] });
    const use = (a) => { f.ctx.testAgent = { role: 'duet', ...a }; return runInNewContext('automationCenter.connectUse("duet", "key", testAgent)', f.ctx); };
    const key = { mcp_issued: clock - 80 * 86400, mcp_seen: clock - 61 * 86400 };
    assert.notEqual(use({ ...key, mcp_expires: clock - 86400 }), 'used');
    assert.equal(use({ ...key, mcp_expires: clock + 86400 }), 'used');
    const dead = { oauth: { authorized_at: clock - 90 * 86400, access_expired: true, refresh_available: false } };
    const issues = async (a) => (await room({ devices: [], agents: { duet: { ...dead, ...a } } })).html().match(/ops-issues band is-(ok|warn)/)[1];
    assert.equal(await issues({ mcp_issued: clock - 900, mcp_seen: clock - 60, mcp_expires: clock + 86400 }), 'ok');
    assert.equal(await issues({}), 'warn');
  });

  test('자동 실행 테스트 창 · 상태 한 줄, 진행 막대, 3단계, 빨리 확인하는 방법을 보여 준다', async () => {
    const f = await room({ devices: [] });
    await f.click('probe-tracking', { role: 'dots' });
    await f.settle();
    let html = f.node('#route-probe').innerHTML;
    assert.match(html, /class="pr-status pr-wait"[\s\S]*?기다리는 중/);
    assert.match(html, /<progress class="pr-bar"/);
    assert.doesNotMatch(html, /style="/);
    assert.match(html, /테스트 시작[\s\S]*?닷츠가 확인하러 옴[\s\S]*?이음에 기록됨/);
    assert.match(html, /빨리 확인하려면 ChatGPT 예약 작업을 지금 한 번 실행하세요/);
    assert.match(html, /지금 다시 확인/);
    // 그림글자(이모지)는 기기마다 모양과 색이 달라 쓰지 않는다
    assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);
    // 기록이 도착하면 성공 표시와 단계 완료.
    f.probe = { now: clock + 120, ready: true, at: clock + 60 };
    await f.click('probe-read', { role: 'dots' });
    await f.settle();
    html = f.node('#route-probe').innerHTML;
    assert.match(html, /class="pr-status pr-ok"[\s\S]*?됐습니다/);
    assert.doesNotMatch(html, /<progress class="pr-bar"/);
    assert.equal((html.match(/class="pr-done"/g) || []).length, 3);
    // 설정이 안 되어 있으면 단계 없이 설정 안내만.
    f.probe = { now: clock, ready: false };
    await f.click('probe-tracking', { role: 'dots' });
    await f.settle();
    html = f.node('#route-probe').innerHTML;
    assert.match(html, /pr-setup[\s\S]*?먼저 연결 설정이 필요합니다/);
    assert.doesNotMatch(html, /pr-steps/);
  });

  // 테스트는 서버가 기다린다. 서버의 판정은 route-test.test.mjs에서 확인하고, 여기서는 화면이 그 목록을 보여 주는지만 본다.
  const tested = (role, more = {}) => ({ role, route: 'tracking', started_at: clock, until_at: clock + 93600, way: 'app', minutes: 1440, state: 'wait', arrived_at: null, result: null, ...more });
  const good = (role, more = {}) => tested(role, { state: 'ok', arrived_at: clock + 57900, result: '됐습니다', ...more });
  const bad = (role, more = {}) => tested(role, { state: 'bad', result: '시간 안에 오지 않았습니다', ...more });
  // 서버 흉내: f.server.tests가 표. start는 새 줄, view는 지금 줄, stop·seen은 목록에서 빼기, undo는 되돌리기
  async function testRoom(tests = [], opts = {}) {
    const f = await room({ devices: [], ...opts });
    f.server = { now: clock, tests, gone: [], reply: {} };
    f.answer = (b) => {
      const s = f.server, at = s.tests.findIndex((t) => t.role === b.role && t.route === b.route);
      const legacy = { now: s.now, ready: true, at: clock - 4000, ...s.reply };
      if (!b.op) return legacy;
      if (b.op === 'start' && s.tests[at]?.state !== 'wait') {
        const run = tested(b.role, { route: b.route, started_at: s.now, until_at: s.now + 93600, ...s.next });
        s.tests = [...s.tests.filter((_, i) => i !== at), run];
        return { ...legacy, run, way: run.way, minutes: run.minutes, tests: s.tests };
      }
      if (['stop', 'seen'].includes(b.op) && at >= 0) s.gone.push(...s.tests.splice(at, 1));
      if (b.op === 'undo') {
        const back = s.gone.findIndex((t) => t.role === b.role && t.route === b.route && t.started_at === b.started);
        if (back >= 0 && at < 0) s.tests.push(...s.gone.splice(back, 1));
      }
      return { ...legacy, run: s.tests.find((t) => t.role === b.role && t.route === b.route) || null, tests: s.tests };
    };
    // 줄만 새로 그린 것(paintTests)도 화면 글에 넣는다
    let drawn = '';
    Object.defineProperty(f.node('#ops-tests'), 'outerHTML', { get: () => drawn, set(v) {
      drawn = v;
      const [at, key] = f.node('#automation').outerHTML ? [f.node('#automation'), 'outerHTML'] : [f.node('#root'), 'innerHTML'];
      at[key] = at[key].replace(/<section class="ops-tests"[\s\S]*?<\/section>/, () => v);
    } });
    f.state.tests = tests;
    await f.ctx.load();
    await f.settle();
    f.ops = () => f.calls.filter((c) => c.action === 'route_probe').map((c) => c.op || 'read');
    f.box = () => f.node('#route-probe').innerHTML;
    f.line = () => { const html = f.html(); return html.slice(html.indexOf('id="ops-tests"')).split('</section>')[0]; };
    f.shut = async () => { f.node('#modal').close(); runInNewContext('automationCenter.closed()', f.ctx); await f.settle(); await f.settle(); };
    return f;
  }
  const sameTest = (role, route = 'tracking') => ({ role, route });

  test('자동 실행 테스트 · 창을 닫으면 서버가 기다리고, 누른 단추와 맨 위 줄이 바로 ‘중간 확인’이 된다', async () => {
    const f = await testRoom();
    await f.click('probe-tracking', { role: 'pickle' });
    assert.deepEqual(f.ops(), ['read', 'start']);
    assert.match(f.box(), /창을 닫거나 컴퓨터를 꺼도 됩니다/);
    assert.match(f.box(), /중간 확인은 ‘협업 운영 → 비서 연결’ 맨 위에서/);
    assert.match(f.box(), /data-action="close"[^>]*>[\s\S]*?닫고 계속하기/);
    assert.match(f.box(), /매일 · 피클 앱 예약/);
    await f.shut();
    assert.match(f.line(), /피클 자동 실행 테스트 중[\s\S]*?중간 확인[\s\S]*?그만두기/);
    runInNewContext('automationCenter.openRole("pickle")', f.ctx);
    assert.match(f.html(), /data-value="probe-tracking" data-role="pickle"[^>]*>[^<]*테스트 중 · 중간 확인/);
    // 다시 누르면 새로 시작하지 않고 처음 시작한 때부터 보여 준다
    f.server.now = clock + 7200;
    await f.click('probe-tracking', { role: 'pickle' });
    assert.equal(f.ops().at(-1), 'view');
    assert.match(f.box(), /2시간 지남 · 최대 26시간/);
  });

  test('자동 실행 테스트 · PC 방식은 컴퓨터를 켜 두라고 하고, 표가 없는 서버에서는 닫아도 된다고 하지 않는다', async () => {
    const f = await testRoom();
    f.server.next = { way: 'pc', minutes: 5, until_at: clock + 360 };
    await f.click('probe-tracking', { role: 'muse' });
    assert.match(f.box(), /창은 닫아도 됩니다\. 이 비서는 PC가 확인하므로 컴퓨터는 켜 두세요\./);
    assert.doesNotMatch(f.box(), /컴퓨터를 꺼도 됩니다/);
    assert.match(f.box(), /<strong>PC 연결 도구 · 5분<\/strong>/);
    const old = await room({ devices: [] });
    await old.click('probe-tracking', { role: 'pickle' });
    assert.match(old.node('#route-probe').innerHTML, /이 창을 열어 둔 동안만 기다립니다/);
    assert.doesNotMatch(old.node('#route-probe').innerHTML, /꺼도 됩니다|닫고 계속하기/);
  });

  test('자동 실행 테스트 · 결과는 업무함과 비서 연결 맨 위에 볼 때까지 남고, 창을 닫을 때 치운다', async () => {
    const f = await testRoom([good('pickle')], { path: '/room#jobs' });
    assert.match(f.html(), /<b>피클 자동 실행 테스트 · 됐습니다<\/b>[\s\S]*?결과 보기/);
    assert.deepEqual(f.toasts, ['피클 자동 실행 테스트 결과: 됐습니다']);
    // 다시 읽어도 같은 결과를 또 알리지 않고, 줄은 그대로 남는다
    await f.ctx.load();
    assert.equal(f.toasts.length, 1);
    assert.match(f.html(), /피클 자동 실행 테스트 · 됐습니다/);
    // 업무함에서 바로 연다
    await f.click('probe-view', sameTest('pickle'));
    assert.match(f.box(), /class="pr-status pr-ok"[\s\S]*?됐습니다/);
    assert.ok(!f.ops().includes('seen'), '열어 둔 동안에는 치우지 않는다');
    await f.shut();
    assert.deepEqual(f.calls.at(-1), { path: '/api/automation', action: 'route_probe', role: 'pickle', route: 'tracking', op: 'seen', started: clock });
    assert.doesNotMatch(f.html(), /피클 자동 실행 테스트/);
    const g = await testRoom([bad('muse', { minutes: 5, until_at: clock + 360 })]);
    assert.match(g.line(), /is-bad[\s\S]*?뮤즈 자동 실행 테스트 · 시간 안에 오지 않았습니다[\s\S]*?결과 보기/);
  });

  test('자동 실행 테스트 · 함께 끝난 결과는 한 알림으로 묶고, 창이 열려 있으면 닫힌 뒤에 알린다', async () => {
    const f = await testRoom([tested('pickle'), tested('dots', { minutes: 60, until_at: clock + 3660 }), tested('gemini')]);
    assert.deepEqual(f.toasts, []);
    await f.click('probe-view', sameTest('gemini'));
    f.server.tests = [good('pickle'), bad('dots'), tested('gemini')];
    await f.click('probe-read');
    assert.deepEqual(f.toasts, []);
    await f.shut();
    assert.deepEqual(f.toasts, ['테스트 2건이 끝났습니다. 결과는 업무함 맨 위에 있습니다.']);
  });

  test('자동 실행 테스트 · 끝난 결과가 있을 때 누르면 새로 시작하고, 끝난 창에는 ‘다시 테스트하기’가 있다', async () => {
    const f = await testRoom([bad('pickle')]);
    f.server.now = clock + 90000;
    await f.click('probe-view', sameTest('pickle'));
    assert.match(f.box(), /pr-bad[\s\S]*?시간 안에 오지 않았습니다[\s\S]*?피클 앱의 예약 작업이 켜져 있는지[\s\S]*?다시 테스트하기/);
    assert.doesNotMatch(f.box(), /지금 다시 확인/);
    await f.click('probe-again', sameTest('pickle'));
    assert.match(f.box(), /pr-wait[\s\S]*?1분? ?지남|pr-wait[\s\S]*?0분 지남/);
    assert.equal(f.server.tests[0].started_at, clock + 90000);
    const g = await testRoom([good('pickle')]);
    g.server.now = clock + 90000;
    await g.click('probe-tracking', { role: 'pickle' });
    assert.equal(g.ops().at(-1), 'start');
    assert.match(g.box(), /pr-wait/);
  });

  test('자동 실행 테스트 · 그만두면 잠시 되돌릴 수 있고, 되돌리면 처음 시작한 때로 이어진다', async () => {
    const f = await testRoom([tested('pickle')]);
    f.server.now = clock + 79200;
    await f.click('probe-stop', sameTest('pickle'));
    assert.deepEqual(f.calls.at(-1), { path: '/api/automation', action: 'route_probe', role: 'pickle', route: 'tracking', op: 'stop', started: clock });
    assert.match(f.line(), /피클 자동 실행 테스트를 그만뒀습니다[\s\S]*?되돌리기/);
    assert.doesNotMatch(f.line(), /중간 확인/);
    await f.click('probe-undo', sameTest('pickle'));
    assert.deepEqual([f.calls.at(-1).op, f.calls.at(-1).started], ['undo', clock]);
    assert.match(f.line(), /피클 자동 실행 테스트 중[\s\S]*?22시간 지남/);
    assert.doesNotMatch(f.line(), /그만뒀습니다/);
    // 되돌리지 않으면 잠시 뒤 줄이 사라진다
    await f.click('probe-stop', sameTest('pickle'));
    f.timers.filter((t) => t.ms === 20000).at(-1).fn();
    assert.match(f.node('#ops-tests').outerHTML, /hidden><\/section>/);
  });

  // 줄마다 비서와 단추만 모은다. 예) ['pickle:probe-undo', 'gemini:probe-view', 'gemini:probe-stop']
  const lineButtons = (f) => [...f.line().matchAll(/data-value="([\w-]+)" data-role="(\w+)"/g)].map((m) => m[2] + ':' + m[1]);

  test('자동 실행 테스트 · 잇달아 그만둬도 되돌리기가 비서마다 그 자리에 남아, 아래 비서의 단추가 올라오지 않는다', async () => {
    const f = await testRoom([tested('pickle'), tested('gemini', { started_at: clock + 10 }), tested('muse', { started_at: clock + 20 })]);
    await f.click('probe-stop', sameTest('pickle'));
    assert.deepEqual(lineButtons(f), ['pickle:probe-undo', 'gemini:probe-view', 'gemini:probe-stop', 'muse:probe-view', 'muse:probe-stop']);
    await f.click('probe-stop', sameTest('gemini'));
    assert.deepEqual(lineButtons(f), ['pickle:probe-undo', 'gemini:probe-undo', 'muse:probe-view', 'muse:probe-stop']);
    assert.match(f.toasts.at(-1), /제미나이 자동 실행 테스트를 그만뒀습니다/);
    // 되돌리기는 하나씩 치워진다: 먼저 그만둔 것의 20초가 뒤의 것을 지우지 않는다
    await f.click('probe-undo', sameTest('pickle'));
    assert.deepEqual([f.calls.at(-1).op, f.calls.at(-1).role, f.calls.at(-1).started], ['undo', 'pickle', clock]);
    assert.deepEqual(lineButtons(f), ['pickle:probe-view', 'pickle:probe-stop', 'gemini:probe-undo', 'muse:probe-view', 'muse:probe-stop']);
    f.timers.filter((t) => t.ms === 20000)[0].fn();
    assert.ok(lineButtons(f).includes('gemini:probe-undo'));
  });

  test('자동 실행 테스트 · 그만둔 뒤 새로 시작하면 앞의 되돌리기 줄을 치운다', async () => {
    const f = await testRoom([tested('pickle')]);
    await f.click('probe-stop', sameTest('pickle'));
    f.server.now = clock + 5;
    await f.click('probe-tracking', { role: 'pickle' });
    await f.shut();
    assert.deepEqual(lineButtons(f), ['pickle:probe-view', 'pickle:probe-stop']);
    assert.doesNotMatch(f.line(), /그만뒀습니다/);
  });

  test('자동 실행 테스트 · 인터넷이 끊겨 저장하지 못하면 누르기 전으로 돌아가고, 되돌리기는 다시 누를 수 있다', async () => {
    const f = await testRoom([tested('pickle')]);
    const answer = f.answer, offline = () => { throw TypeError('Failed to fetch'); };
    f.answer = offline;
    await f.click('probe-stop', sameTest('pickle'));
    assert.deepEqual(lineButtons(f), ['pickle:probe-view', 'pickle:probe-stop']);
    assert.doesNotMatch(f.line(), /그만뒀습니다/);
    assert.match(f.toasts.at(-1), /저장하지 못했습니다\. 연결을 확인하고 다시 누르세요/);
    f.answer = answer;
    await f.click('probe-stop', sameTest('pickle'));
    f.answer = offline;
    await f.click('probe-undo', sameTest('pickle'));
    assert.deepEqual(lineButtons(f), ['pickle:probe-undo']);
    f.answer = answer;
    await f.click('probe-undo', sameTest('pickle'));
    assert.deepEqual(lineButtons(f), ['pickle:probe-view', 'pickle:probe-stop']);
    assert.ok(!f.toasts.some((t) => /fetch/.test(t)));
  });

  test('이음 연결 테스트 · 문구를 보내기 전에 창을 닫게 하지 않고, PC 안내를 섞지 않는다', async () => {
    for (const way of ['app', 'pc']) {
      const f = await testRoom();
      f.server.next = { way, minutes: 5, until_at: clock + 360 };
      await f.click('probe-access', { role: 'gemini' });
      assert.match(f.box(), /먼저 아래 문구를 제미나이에게 보내세요\(6분 안\)\.[\s\S]*?보낸 뒤에는 창을 닫아도 됩니다/);
      assert.doesNotMatch(f.box(), /꺼도 됩니다|컴퓨터/);
      // 닫는 단추는 보낼 문구보다 뒤에 있다
      assert.ok(f.box().indexOf('닫고 계속하기') > f.box().indexOf('id="probe-text"'));
    }
  });

  test('자동 실행 테스트 · 창을 닫아도 된다는 안내와 단추는 휴대폰 첫 화면에 보이게 진행 단계보다 위에 있다', async () => {
    const f = await testRoom();
    await f.click('probe-tracking', { role: 'pickle' });
    const at = (x) => f.box().indexOf(x);
    assert.ok(at('pr-bar') < at('pr-away') && at('pr-away') < at('닫고 계속하기') && at('닫고 계속하기') < at('pr-steps'));
    assert.equal(f.box().split('닫고 계속하기').length, 2);
  });

  test('자동 실행 테스트 · PC 방식이 실패하면 컴퓨터와 PC 연결 도구가 켜져 있었는지 묻는다', async () => {
    const f = await testRoom([bad('gemini', { way: 'pc', minutes: 5, until_at: clock + 360 })]);
    await f.click('probe-view', sameTest('gemini'));
    assert.match(f.box(), /테스트하는 동안 컴퓨터와 이음 PC 연결 도구가 켜져 있었는지 확인하세요\. \(주기 5분\)/);
    assert.doesNotMatch(f.box(), /로그이 켜져/);
  });

  test('듀엣 테스트 · 도중에 방식이 바뀐 결과에서는 신호 보내기가 아니라 지금 방식으로 다시 시작한다', async () => {
    const f = await testRoom([bad('duet', { way: 'routine', minutes: 5, until_at: clock + 300, result: '방식이 바뀌어 다시 테스트해야 합니다' })]);
    f.server.next = { way: 'pc', minutes: 5, until_at: clock + 360 };
    await f.click('probe-view', sameTest('duet'));
    assert.match(f.box(), /data-value="probe-again"[^>]*>[\s\S]*?다시 테스트하기/);
    assert.doesNotMatch(f.box(), /probe-send|시험 신호 1건을 보냅니다/);
    await f.click('probe-again', sameTest('duet'));
    assert.deepEqual([f.calls.at(-1).op, f.calls.at(-1).send], ['start', undefined]);
    assert.match(f.box(), /pr-wait[\s\S]*?PC 연결 도구 · 5분/);
  });

  test('자동 실행 테스트 · 확인하는 사이 결과가 나오면 초점을 ‘다시 테스트하기’가 아니라 결과에 둔다', async () => {
    const f = await testRoom([tested('pickle')]);
    await f.click('probe-view', sameTest('pickle'));
    runInNewContext(read('ui/easy.js').split('// 비서 연결하기')[0], f.ctx); // 보던 자리를 지키는 focusSpot·focusBack
    const box = f.node('#route-probe'), focused = [];
    const btn = { id: '', tagName: 'BUTTON', dataset: { action: 'automation-op', value: 'probe-read', ...sameTest('pickle') }, getAttribute: () => null, closest: () => null, parentElement: null, setAttribute() {}, focus() { focused.push('probe-read'); } };
    box.contains = (el) => el === btn;
    box.querySelectorAll = () => (/data-value="probe-read"/.test(box.innerHTML) ? [btn] : []);
    box.querySelector = (q) => ({ focus() { focused.push(q); } });
    await f.ctx.click(btn);
    assert.deepEqual([...new Set(focused)], ['probe-read'], '아직 기다리는 중이면 같은 단추');
    focused.length = 0;
    f.server.tests = [good('pickle')];
    await f.ctx.click(btn);
    assert.deepEqual([...new Set(focused)], ['.pr-status']);
    assert.match(f.box(), /class="pr-status pr-ok" role="status" tabindex="-1"/);
  });

  test('자동 실행 테스트 · 줄마다 단추 이름에 비서와 테스트를 넣어, 듣기만 해도 어느 것인지 안다', async () => {
    const f = await testRoom([tested('pickle'), tested('gemini', { route: 'access' }), good('dots')]);
    for (const label of ['피클 자동 실행 테스트 중간 확인', '피클 자동 실행 테스트 그만두기', '제미나이 이음 연결 테스트 그만두기', '닷츠 자동 실행 테스트 결과 보기'])
      assert.ok(f.line().includes('aria-label="' + label + '"'), label);
    await f.click('probe-stop', sameTest('pickle'));
    assert.ok(f.line().includes('aria-label="피클 자동 실행 테스트 되돌리기"'));
    const g = await testRoom([good('pickle')], { path: '/room#jobs' });
    assert.ok(g.html().includes('aria-label="피클 자동 실행 테스트 결과 보기"'));
  });

  test('자동 실행 테스트 · 새 앱 연결의 단추도 ‘테스트 중 · 중간 확인’이 되고, 업무함에서 본 결과가 협업 운영에 다시 나오지 않는다', async () => {
    const f = await testRoom([tested('duet', { route: 'access' })], { agents: { duet: { app: { app: 'Claude', authorized_at: clock - 60, last_tool_call: null } } } });
    const fresh = f.html().slice(f.html().indexOf('새 앱 연결')).split('</p>')[0];
    assert.match(fresh, /aria-label="듀엣 이음 연결 테스트 중 · 중간 확인"[^>]*>[^<]*테스트 중 · 중간 확인/);
    const g = await testRoom([good('pickle')], { path: '/room#jobs' });
    await g.click('probe-view', sameTest('pickle'));
    await g.shut();
    g.ctx.location = new URL('/room#operations', 'https://example.test');
    const entered = g.ctx.switchBoard(g.ctx.boardForUrl());
    assert.doesNotMatch(g.html(), /피클 자동 실행 테스트 · 됐습니다/, '서버의 답을 기다리는 동안에도');
    await entered;
  });

  test('업무함 · 오래 자리를 비웠다가 다시 만지거나 탭으로 돌아오면 1분을 기다리지 않고 바로 새로 읽는다', async () => {
    let now = Date.now();
    const f = await room({ path: '/room#jobs', touch: true, clockwork: () => now });
    const before = f.loads;
    for (const fn of f.on.pointerdown) fn();
    await f.settle();
    assert.equal(f.loads, before, '계속 쓰는 동안 누를 때마다 읽지는 않는다');
    now += 700_000;
    f.state.tests = [good('pickle')];
    for (const fn of f.on.pointerdown) fn();
    for (let i = 0; i < 4; i++) await f.settle();
    assert.equal(f.loads, before + 1);
    assert.match(f.html(), /피클 자동 실행 테스트 · 됐습니다/);
    for (const fn of f.on.visibilitychange) fn();
    for (let i = 0; i < 4; i++) await f.settle();
    assert.equal(f.loads, before + 2);
  });

  test('자동 실행 테스트 · ‘지금 다시 확인’은 확인 시각을 바꾸고, 창을 연 동안만 스스로 다시 묻는다', async () => {
    const f = await testRoom();
    await f.click('probe-tracking', { role: 'muse' });
    const time = () => /마지막 확인 ([^·]+) ·/.exec(f.box())[1];
    const before = time();
    f.server.now = clock + 17;
    await f.click('probe-read', sameTest('muse'));
    assert.notEqual(time(), before);
    assert.match(time(), /:\d\d:\d\d/);
    const asked = f.ops().length, wait = f.timers.at(-1);
    await f.shut();
    wait.fn();
    await f.settle();
    assert.equal(f.ops().length, asked);
  });

  test('듀엣 테스트 · 신호는 단추를 눌러야 보내고, 지난 시간은 신호를 보낸 때부터 센다', async () => {
    const f = await testRoom([], { agents: { duet: { oauth: { authorized_at: clock, last_tool_call: clock } } } });
    const answer = f.answer;
    f.answer = (b) => (b.op === 'start' && !b.send ? { now: f.server.now, ready: true, enabled: true, test: null, run: null, way: 'routine', minutes: 5, tests: [] } : answer(b));
    await f.click('probe-tracking', { role: 'duet' });
    assert.match(f.box(), /테스트할 준비가 됐습니다[\s\S]*?시험 신호 보내기/);
    f.server.now = clock + 7200;
    f.server.next = { way: 'routine', minutes: 5, until_at: clock + 7500 };
    f.server.reply = { test: { started: clock + 7200, until_at: clock + 7500, seen: null, status: 'accepted' } };
    await f.click('probe-send', sameTest('duet'));
    assert.deepEqual([f.calls.at(-1).op, f.calls.at(-1).send], ['start', true]);
    assert.match(f.box(), /확인하는 중[\s\S]*?0분 지남 · 최대 5분/);
    await f.shut();
    assert.match(f.line(), /듀엣 자동 실행 테스트 중[\s\S]*?1분 미만 지남/);
  });

  test('자동 실행 테스트 · 화면의 말은 ‘테스트’ 하나로 쓴다', async () => {
    const f = await testRoom([bad('pickle'), good('dots'), tested('muse')]);
    for (const role of ['pickle', 'dots', 'muse']) {
      await f.click('probe-view', sameTest(role));
      assert.doesNotMatch(f.box(), /시험/);
      await f.shut();
    }
    assert.doesNotMatch(f.line(), /시험/);
    const g = await testRoom([], { agents: { grok: undefined, duet: { app: { app: 'Claude', authorized_at: clock - 60, last_tool_call: null } } } });
    assert.match(g.html(), /연결 테스트/);
  });

  test('자동 실행 테스트 · 협업실이 바뀌면 앞 협업실의 테스트를 남기지 않는다', async () => {
    const f = await testRoom([tested('pickle')]);
    assert.match(f.line(), /피클/);
    f.state.compose_workspace = 'b';
    f.state.tests = [tested('muse')];
    await f.ctx.load();
    await f.settle();
    assert.doesNotMatch(f.line(), /피클/);
    assert.match(f.line(), /뮤즈/);
  });

  test('브라우저 연결 승인 · 서버는 번호를 보내지 않고 소유자가 비서 화면의 6자리를 직접 입력한다', async () => {
    const pair = { ticket: 't1', until: clock + 900, waiting: true };
    const f = await room({ agents: { pickle: { pair } } });
    await f.click('toggle', { role: 'pickle' });
    const html = f.html();
    assert.match(html, /<input id="pair-mark-pickle" class="pair-mark-input" data-ac="pairmark" inputmode="numeric" data-ticket="t1"/);
    assert.match(html, /피클 화면의 여섯 자리 번호를 적으세요/);
    assert.match(html, /방금 내가 보낸 피클 대화에 나온 번호만 적으세요\. 다른 사람이 보낸 번호면 거절하세요/);
    // 번호 없이 승인하면 보내지 않고 번호 칸 아래에 까닭을 남긴다.
    await f.ctx.click({ dataset: { action: 'approve', value: 'pickle', ticket: 't1' } });
    assert.match(f.node('#pair-say-pickle').textContent, /여섯 자리 번호를 적으세요/);
    assert.ok(!f.calls.some((c) => c.path === '/api/approve'));
    // 그사이 다른 요청으로 바뀌었으면 보내지 않는다.
    f.node('#pair-mark-pickle').value = '48 29 15';
    await assert.rejects(f.ctx.click({ dataset: { action: 'approve', value: 'pickle', ticket: 'old' } }), /요청이 변경됐습니다/);
    // 확인 창 없이 한 번에 승인한다.
    await f.ctx.click({ dataset: { action: 'approve', value: 'pickle', ticket: 't1' } });
    assert.ok(!f.node('#modal').open);
    assert.deepEqual(f.calls.find((c) => c.path === '/api/approve'), { path: '/api/approve', role: 'pickle', ticket: 't1', mark: '482915' });
    // 거절에는 번호를 보내지 않는다.
    await f.ctx.click({ dataset: { action: 'deny', value: 'pickle', ticket: 't1' } });
    assert.deepEqual(f.calls.find((c) => c.path === '/api/deny'), { path: '/api/deny', role: 'pickle', ticket: 't1' });
    // 이전 서버가 번호(mark)를 보내도 화면에는 표시하지 않고 입력 칸만 보여 준다.
    const old = await room({ agents: { pickle: { pair: { ticket: 't2', until: clock + 900, mark: '731846' } } } });
    await old.click('toggle', { role: 'pickle' });
    assert.match(old.html(), /id="pair-mark-pickle"/);
    assert.doesNotMatch(old.html(), /731846/);
  });

  test('닷츠를 앱으로 골랐는데 예약이 없으면 할 일을 한 번만 말한다', async () => {
    const html = (await room({ devices: [], autorun: autorunFixture({ duet: 'app', gemini: 'app' }) })).html();
    assert.match(runRow(html, 'duet'), /직접 요청<[\s\S]*Claude 앱에서 “이음 업무 확인해줘”/);
    assert.match(runRow(html, 'gemini'), /직접 요청/);
    assert.match(runRow(html, 'muse'), /앱 예약 필요|미발급|대기/);
  });

  // 단계 카드 '② 자동 실행'은 실제로 도는 방식(cadence)의 기록으로 배지·안내를 만든다.
  const stepTwo = (html, k) => {
    const card = html.slice(html.indexOf('id="ac-agent-' + k + '"')).split('</article>')[0];
    return { card, badge: /<b>자동 실행<\/b><span class="ac-badge ([^"]*)">([^<]*)</.exec(card) };
  };
  test('단계 카드 · 닷츠 클라우드 실행이면 REST 키 배지·ChatGPT 1시간 안내 대신 클라우드 기록을 보여 준다', async () => {
    const autorun = autorunFixture();
    autorun.roles.dots = { ...autorun.roles.dots, mode: 'cloud', enabled: true, last_run: clock - 30 };
    const html = (await room({ devices: [], cloud: true, autorun })).html();
    const { card, badge } = stepTwo(html, 'dots');
    assert.match(card, /이음 서버가 5분마다 확인/);
    assert.equal(badge[1], 'ac-good');
    assert.match(badge[2], /^클라우드 확인 /);
    assert.doesNotMatch(card, /키 미발급|전용 조회 키로 1시간마다/);
  });
  test('단계 카드 · 닷츠를 PC 도구가 돌리면 PC 상태를, 듀엣 ① 앱 기본 방식은 PC가 아닌 루틴 상태를 보여 준다', async () => {
    const extra = { preferred: { duet: { ready: true, connected: false } } };
    const f = await room({ extra });
    const html = f.html();
    const { badge } = stepTwo(html, 'dots');
    assert.equal(badge[2], 'PC 조회 중');
    assert.match(stepTwo(html, 'dots').card, /PC 연결 도구 · 1시간 · 최근 보고 /);
    // 듀엣도 PC(기기 a)가 돌리지만 ① 앱 기본 방식 줄은 루틴 상태(미등록)를 그대로 보여 준다.
    const way = html.slice(html.indexOf('id="ac-way-duet"')).split('</li>')[0];
    assert.match(way, /바로 부르기 등록 전/);
    assert.match(way, /지금은 PC 연결 도구 · 5분/, '고르기 전에는 앱 줄에 지금 방식을 함께 적는다');
    assert.doesNotMatch(html, /PC 연결 도구 조회 확인/);
  });
  test('승인 대기 · 서버가 mark만 보내도 비서 카드에 승인 요청을 표시한다(app.js와 같은 판정)', async () => {
    const f = await room({ agents: { pickle: { pair: { ticket: 't3', until: clock + 900, mark: '731846' } } } });
    const card = f.html().slice(f.html().indexOf('id="ac-agent-pickle"')).split('</article>')[0];
    assert.match(card, /브라우저 승인 요청 · 비서 화면의 6자리 번호 입력/);
    assert.doesNotMatch(card, /731846/);
  });
  test('PC 연결 도구 설정 예시 · interval_seconds를 넣지 않아 서버 권장 주기(닷츠 1시간)를 따른다', async () => {
    const f = await room();
    const toml = f.html().match(/id="ac-connector-dots-toml">([^<]*)</)[1];
    assert.doesNotMatch(toml, /^interval_seconds/m);
    assert.match(toml, /# interval_seconds 생략 = 서버 권장\(1시간\)/);
  });

  test('키 복사 · 60초 뒤 클립보드가 복사한 값 그대로일 때만 비운다', async () => {
    const f = await room();
    f.node('#bridge-key').value = 'ieum_SECRET';
    await f.ctx.click({ dataset: { action: 'copykey' }, set textContent(v) {} });
    assert.equal(f.clip.text, 'ieum_SECRET');
    assert.equal(f.toasts.at(-1), '복사했습니다. 60초 뒤 지워질 수 있으니 바로 붙여 넣으세요');
    const wipe = f.timers.filter((t) => t.ms === 60000).at(-1);
    assert.ok(wipe, '60초 타이머');
    await wipe.fn();
    assert.equal(f.clip.text, '');
    // 그 사이 다른 내용을 복사했으면 건드리지 않는다.
    f.ctx.scheduleClipboardWipe('irp_KEY');
    f.clip.text = '다른 메모';
    await f.timers.at(-1).fn();
    assert.equal(f.clip.text, '다른 메모');
    // 읽기가 막히면(권한 거부) 건드리지 않는다.
    f.ctx.scheduleClipboardWipe('다른 메모');
    f.clip.denied = true;
    await f.timers.at(-1).fn();
    assert.equal(f.clip.text, '다른 메모');
    // 일회용 로그인 코드 복사도 같은 정리를 쓴다.
    f.clip.denied = false;
    f.node('#onecode').textContent = 'CODE-1';
    await f.ctx.click({ dataset: { action: 'copy', target: 'onecode' }, set textContent(v) {} });
    assert.equal(f.timers.at(-1).ms, 60000);
  });

  test('안내 페이지 · 설치 두 가지, 기본 정책 순서, PC 연결 도구 선택 사항, 보안, 버전 1.58.0', async () => {
    const f = await room({ path: '/guide/detail' });
    const html = f.node('#root').innerHTML;
    const version = JSON.parse(read('package.json')).version;
    assert.equal(version, '1.58.0');
    assert.equal(JSON.parse(read('shared/guide.json')).version, version);
    assert.ok(html.includes('버전 ' + version));
    for (const id of ['install', 'schedule', 'pc', 'security', 'connect', 'download']) assert.ok(html.includes('id="' + id + '"'), id);
    // 설치 두 가지.
    assert.match(html, /id="install"[\s\S]*?Cloudflare에 설치[\s\S]*?v1\.58\.0[\s\S]*?ChatGPT Sites에 설치/);
    // 설치 스킬은 하나: 두 방법 모두 같은 ZIP을 받는다.
    assert.doesNotMatch(html, /ieum-install-cf/);
    assert.match(html, /href="\/ieum-install\.zip" download/);
    // 두 설치의 기능 차이를 Sites 카드에서 바로 알린다.
    assert.match(html, /id="install-sites"[\s\S]*?서버 자동 실행 없음 · 비공개 사이트는 다른 AI 연결이 막힐 수 있음/);
    assert.match(html, /패스키/);
    // 비서별 자동 실행: 하나만 고르기 · 앱 → 서버 → PC(선택).
    const schedule = html.slice(html.indexOf('id="schedule"'));
    const order = ['앱 · 각 AI 앱의 예약', '서버 · 이음 서버가 대신 실행', 'PC · 연결 도구 (ieum-connect)'].map((t) => schedule.indexOf(t));
    assert.ok(order[0] >= 0 && order[0] < order[1] && order[1] < order[2], String(order));
    assert.match(schedule, /비서마다 <b>하나만<\/b> 고르세요/);
    assert.ok(html.includes('기본은 PC 없이 동작합니다. PC 연결 도구는 편의를 위한 선택 사항입니다.'));
    assert.match(html, /PC 연결 도구 \(ieum-connect\) · 선택 사항/);
    for (const t of ['한 줄 설치', '설정 마법사', '트레이', '코드 하나로 여러 비서', 'CLI 설치·로그인', '웹에서 원격 관리', '로그 보호']) assert.ok(html.includes(t), t);
    for (const t of ['지문 재확인', '14일', '90일', '모든 기기 로그아웃', '보안 화면', '모두 끊기', '메시지로 받은 코드는 입력하지 마세요', '60일']) assert.ok(html.includes(t), t);
    // 예전 문구는 현재 구성으로 바뀌었다.
    for (const old of ['내 계정에 독립된 이음 설치하기', '이 협업실에서 사용할 스킬', '역할별 스킬 받기 · 선택 사항', '비공개 사이트에서는 외부 앱의 접속이 제한될 수 있습니다'])
      assert.doesNotMatch(html, new RegExp(old));
    // 운영 주소나 개인 정보를 쓰지 않는다.
    // 설치한 사람의 실제 주소가 안내에 섞이지 않는다(예시 주소 ieum.example.workers.dev·ieum.내계정.workers.dev만 허용).
    assert.doesNotMatch(html + read('shared/guide.json'), /\bieum\.(?!example\.)[a-z0-9][a-z0-9-]*\.workers\.dev/);
  });

  // ---- 협업 운영 통폐합: 5탭 → 3탭 + 운영 설정 대화상자, '조치 필요' 띠, OAuth 점검 버튼 제거 ----
  const issueIds = (html) => [...html.matchAll(/data-issue="([^"]+)"/g)].map((m) => m[1]);
  const band = (html) => {
    const at = html.indexOf('id="ops-issues"');
    return at < 0 ? '' : html.slice(html.lastIndexOf('<', at), html.indexOf(html.includes('<details class="ops-issues') ? '</details>' : '</section>', at));
  };
  const cardsOf = (html) => html.slice(html.indexOf('class="ops-agent-grid"'), html.indexOf('id="ac-detail-'));

  test('협업 운영 · 화면마다 제 이름과 한 줄 설명을 쓰고, 단추는 그 화면에 필요한 것만 둔다', async () => {
    const f = await room();
    const headOf = () => { const r = f.node('#root').innerHTML; return r.slice(r.indexOf('class="page-head"'), r.indexOf('id="ops-approvals"')); };
    const root = f.node('#root').innerHTML;
    assert.doesNotMatch(root, /오류 점검|운영 설정·보고서|OAuth 연결 점검|data-action="connectioncheck"|id="ops-count"|\/ 4 연결 확인/);
    const head = headOf();
    assert.match(head, /<h1>비서 연결<\/h1><p>[^<]+<\/p>/);
    // 정책 요약을 누르면 운영 설정이 열린다.
    assert.match(head, /<button type="button" class="ops-policy" id="ops-policy" data-action="opssettings"[^>]*>(<span>[^<]+<\/span>)+<\/button>/);
    assert.match(head, /data-push="open"[^>]*><svg[\s\S]*?휴대폰 알림[\s\S]*?data-action="opssettings"[^>]*>[\s\S]*?운영 설정[\s\S]*?data-pause="open"[^>]*><svg[\s\S]*?일시정지<\/button>/);
    assert.doesNotMatch(head, /data-usage/);
    // 브라우저 로그인 코드는 ① 이음 연결 고급 안으로 옮겼다.
    assert.doesNotMatch(root, /data-panel="manual"/);
    await f.click('toggle', { role: 'pickle' });
    assert.match(f.html(), /id="ops-connection-pickle"[\s\S]*?다른 연결 방식 \(고급\)[\s\S]*?브라우저 로그인 코드[\s\S]*?data-action="invite"/);
    assert.match(f.html(), /data-sec="open"[^>]*>[\s\S]*?보안 → 모든 비서 연결 끊기</);
    for (const [hash, name] of [['#operations-activity', '활동 기록'], ['#operations-skills', '비서 지침'], ['#operations-storage', '파일 보관함'], ['#operations-security', '보안'], ['#operations-update', '업데이트']]) {
      f.ctx.location.hash = hash;
      await f.ctx.switchBoard(f.ctx.boardForUrl());
      assert.match(headOf(), new RegExp('<h1>' + name + '</h1><p>[^<]+</p>'), name);
      assert.doesNotMatch(headOf(), /id="ops-policy"|data-pause/, name);
      assert.equal(/data-usage="open"/.test(headOf()), name === '활동 기록', name);
      // '지금 점검'은 활동 기록 제목 줄에 하나.
      assert.equal(/data-action="autonomy" data-auto="run"[^>]*>[\s\S]*?지금 점검/.test(headOf()), name === '활동 기록', name);
      // 화면 제목과 같은 제목을 안에 또 두지 않는다.
      const inside = f.node('#root').innerHTML.split('id="ops-approvals"')[1];
      assert.doesNotMatch(inside, new RegExp('<h2[^>]*>(' + name + '|업무·토론 비서 지침)</h2>'), name);
    }
  });

  test('조치 필요 띠 · 카드 빨간 배지와 같은 판정(재승인·조회 지연·자율 협업 꺼짐·서버 점검 실패·지연 업무·PC 연락 없음)', async () => {
    const agents = {
      // 앱 연결(/mcp) 만료 + 갱신 불가 → 카드 ① '끊겼습니다'(옛 오류 점검은 a.app을 빠뜨렸다)
      muse: { app: { app: 'ChatGPT', authorized_at: clock - 9000, access_expired: true, refresh_available: false, last_tool_call: clock - 8000 } },
      pickle: { pair: { ticket: 't9', until: clock + 900, waiting: true } },
    };
    const extra = {
      preferred: { duet: { ready: true, connected: true, enabled: false }, dots: { ready: true, account: { active: 0 }, attempts: [] } },
      cycle: { at: clock - 120, failed: 2 },
      recovery: { at: clock - 60, ok: false },
    };
    const items = [{ type: 'job', kind: 'manual', id: 3, title: '멈춘 업무', actors: ['muse'], status: 'blocked', updated: clock - 5 }];
    const f = await room({ agents, extra, items });
    const html = f.html();
    const strip = band(html);
    assert.match(strip, /조치 필요 \d+건/);
    const inBand = issueIds(strip), inCards = issueIds(cardsOf(html));
    // 카드에 보이는 조치 필요 항목은 모두 띠에 있고, 띠의 비서 항목은 모두 카드에 있다.
    assert.deepEqual([...inCards].sort(), inBand.filter((id) => !id.startsWith('site:')).sort());
    for (const id of ['pickle:approval', 'muse:access', 'duet:policy', 'site:cycle', 'site:recovery', 'site:delay', 'site:pc'])
      assert.ok(inBand.includes(id), id);
    // 카드 ① 빨간 배지 '끊겼습니다'가 띠에도 같은 이름으로 있다.
    assert.match(cardsOf(html), /data-issue="muse:access"[\s\S]*?ac-badge ac-bad">끊겼습니다/);
    assert.match(strip, /뮤즈 · 끊겼습니다/);
    assert.match(strip, /듀엣 · 자율 협업 꺼짐 · 듀엣 호출 멈춤[\s\S]*?data-action="opssettings"/);
    assert.match(strip, /OLD-PC · 연락 없음 15분\+/);
    assert.equal(Number(strip.match(/data-count="(\d+)"/)[1]), inBand.length);
    assert.equal(Number(strip.match(/조치 필요 (\d+)건/)[1]), inBand.length);
    // 표시 순서: 승인 요청 → 재승인 → … → 지연·진행 불가
    assert.ok(inBand.indexOf('pickle:approval') < inBand.indexOf('muse:access'));
    assert.ok(inBand.indexOf('muse:access') < inBand.indexOf('site:delay'));
    // 고치기 → 활동 기록(지연·중단 필터)
    f.ctx.location.hash = '#operations';
    await f.click('go-activity', { filter: 'delay' });
    assert.equal(f.ctx.location.hash, '#operations-activity');
    // 이상이 없으면 한 줄만.
    const linked = { pickle: { connected: true, last_seen: clock - 60 } };
    const ok = await room({ devices: [], autorun: { roles: {} }, agents: linked });
    assert.match(band(ok.html()), /이상 없음<\/b> · [^<]+ 기준/);
    assert.doesNotMatch(ok.html(), /조치 필요 \d+건/);
  });

  test('본인 확인 창 · 휴대폰 QR은 등록된 휴대폰만 된다고 알리고, 새 기기 추가 때는 순서를 보여 준다', async () => {
    const f = await room();
    const plain = runInContext('stepUpHtml("approve", false)', f.ctx);
    assert.match(plain, /data-step="phone">등록된 휴대폰으로 확인 \(QR\)</);
    assert.match(plain, /이음 패스키가 있는 휴대폰에서만/);
    assert.match(plain, /data-step="go">[\s\S]*지문\/PIN으로 확인/);
    assert.doesNotMatch(plain, /새 기기를 추가하기 전에/);
    // 새 기기 추가: ① 이 기기로 확인 → ② 새 휴대폰으로 QR, 지문/PIN이 먼저 눈에 띈다.
    const add = runInContext('stepUpHtml("passkeyadd", false)', f.ctx);
    assert.match(add, /새 기기를 추가하기 전에[\s\S]*① [^<]*지문\/PIN[\s\S]*② [^<]*QR/);
    // 휴대폰에서 열면 QR 단추와 설명이 없다.
    const mobile = runInContext('stepUpHtml("approve", true)', f.ctx);
    assert.doesNotMatch(mobile, /data-step="phone"|휴대폰에서만/);
    // QR이 안 끝났을 때 안내: 패스키가 없다고 나오면 지문/PIN으로.
    assert.match(runInContext('stepUpError({ name: "NotAllowedError" }, true)', f.ctx), /패스키가 없다고 나오면[^<]*지문\/PIN으로 확인/);
    assert.match(runInContext('stepUpError({ name: "NotAllowedError" }, false)', f.ctx), /다시 누르세요/);
  });

  test('업데이트 탭 · 지금 버전과 새 버전, 설치한 곳 두 가지(ChatGPT Sites·Cloudflare)마다 가장 쉬운 방법, 함께 바뀌는 것', async () => {
    const f = await room({ path: '/room#operations-update', release: { current: '9.8.0', latest: '9.9.0', changes: ['새 기기 추가'] } });
    assert.equal(f.ctx.operationSection(), 'update');
    const html = f.node('#root').innerHTML;
    assert.match(html, /data-section="update"/);
    assert.match(html, /id="automation"[^>]* hidden>/);
    const page = html.slice(html.indexOf('<section class="ops-update"'));
    // 맨 위: 지금 버전 → 새 버전. 위 알림과 겹치지 않게 이 화면에서는 새 버전 알림을 또 띄우지 않는다.
    assert.match(page, /지금 <b>9\.8\.0<\/b>[\s\S]*?새 버전 <b>9\.9\.0<\/b>/);
    assert.doesNotMatch(html, /class="release-note"/);
    // 펼쳐 두는 것은 이 협업실에 맞는 방법 하나. 나머지(자동 업데이트 준비·한마디·명령·다른 설치 방식)는 모두 접는다.
    const outside = page.replace(/<details[\s\S]*<\/details>/, '');
    assert.match(outside, /이 협업실[\s\S]*?설치 파일 두 번 클릭[\s\S]*?downloads\/ieum-install\.cmd/);
    assert.doesNotMatch(outside, /GitHub|ChatGPT Sites|API 토큰|update-cloudflare/);
    assert.match(outside, /up-keep/);
    assert.equal((page.match(/class="easy-link primary"|class="primary"/g) || []).length, 1);
    assert.match(page, /<li>새 기기 추가<\/li>/);
    // 두 가지 설치 모두 보이고, 이 협업실(Cloudflare)이 먼저 '이 협업실' 표시와 함께 나온다.
    const cf = page.indexOf('data-way="cloudflare"'), gpt = page.indexOf('data-way="sites"');
    assert.ok(cf > 0 && gpt > cf, '이 협업실 방식이 먼저');
    assert.match(page.slice(cf, gpt), /이 협업실/);
    assert.doesNotMatch(page.slice(gpt), /이 협업실 바꾸기/);
    // Cloudflare: 가장 쉬운 것은 설치 파일. 저절로 바뀌게 하는 것도 같은 설치 파일이 먼저고, GitHub는 PC를 안 켜는 사람용이다. AI에게 맡기려면 한마디, 명령은 접어 둔다.
    const cfPart = page.slice(cf, gpt);
    assert.match(cfPart, /설치 파일 두 번 클릭[\s\S]*?downloads\/ieum-install\.cmd[\s\S]*?GitHub가 바꾸기[\s\S]*?Claude Code에 한마디/);
    const auto = cfPart.split('data-panel="up-auto"')[1].split('data-panel="up-claude"')[0];
    assert.match(auto, /내 PC가 바꾸기[\s\S]*?새 버전이 나오면 저절로 바꿀까요\?[\s\S]*?GitHub가 바꾸기/, '쉬운 방법이 먼저');
    assert.match(auto, /PC가 켜진 날[\s\S]*?앞 버전으로 되돌/);
    assert.equal((cfPart.split('data-panel="up-auto"')[0].match(/저절로 바꿀까요/g) || []).length, 1, '접기 전에도 저절로 바뀌게 할 수 있다고 한 번 알린다');
    assert.match(cfPart, /GitHub가 바꾸기[\s\S]*?비공개 저장소[\s\S]*?ieum-update\.yml[\s\S]*?CLOUDFLARE_API_TOKEN[\s\S]*?IEUM_ORIGIN[\s\S]*?Run workflow/);
    assert.match(cfPart, /href="https:\/\/namer-kimhyojin\.github\.io\/ieum-ai-room\/downloads\/ieum-update\.yml"/);
    assert.match(cfPart, /Claude Code/);
    assert.match(cfPart, /data-action="clip"[^>]*data-target="update-ask-cloudflare"/);
    assert.match(cfPart, /id="update-ask-cloudflare"[^>]*>이음\(http[^<]*\)을 최신 버전으로 업데이트해 줘/);
    assert.match(cfPart, /update-cloudflare\.mjs check --origin/);
    // ChatGPT Sites: ChatGPT에 한마디, 스킬이 없을 때 다시 넣는 법, 자동으로는 안 바뀌고 알림으로 알려 줌.
    const gptPart = page.slice(gpt);
    assert.match(gptPart, /ChatGPT/);
    assert.match(gptPart, /id="update-ask-sites"[^>]*>\$ieum-install 이음을 최신 버전으로 업데이트해 줘/);
    assert.match(gptPart, /data-action="clip"[^>]*data-target="update-ask-sites"/);
    assert.match(gptPart, /downloads\/ieum-install\.zip/);
    assert.match(gptPart, /알림/);
    for (const word of ['홈페이지', '비서 스킬', 'PC 연결 도구', '업무', '파일', '주소']) assert.ok(page.includes(word), word);
    assert.match(page, /6시간/);
    // ChatGPT Sites 설치본에서는 ChatGPT 방법이 먼저, 문구에 이 협업실 주소가 들어간다.
    const sites = await room({ path: '/room#operations-update', sites: true });
    const sp = sites.node('#root').innerHTML;
    const s1 = sp.indexOf('data-way="sites"'), s2 = sp.indexOf('data-way="cloudflare"');
    assert.ok(s1 > 0 && s2 > s1, 'ChatGPT 방법이 먼저');
    assert.match(sp.slice(s1, s2), /이 협업실/);
    assert.match(sp, /id="update-ask-sites"[^>]*>\$ieum-install 이음\(http[^<]*\)을 최신 버전으로 업데이트해 줘/);
    assert.match(sp, /id="update-ask-cloudflare"[^>]*>이음을 최신 버전으로 업데이트해 줘/);
    // 새 버전 소식이 없으면 그렇게만 적는다.
    assert.match(sp, /새 버전 소식 없음/);
  });

  test('옛 주소 · #operations-errors는 연결 탭(띠 펼침)으로, #operations-report는 활동 기록(담당별 기록 펼침)로 넘어간다', async () => {
    const errors = await room({ path: '/room#operations-errors', items: [{ type: 'job', kind: 'manual', id: 4, title: 'x', actors: ['duet'], status: 'blocked', updated: clock }] });
    assert.deepEqual(errors.replaced, ['/room#operations']);
    assert.equal(errors.ctx.operationSection(), 'connect');
    assert.match(errors.node('#root').innerHTML, /data-section="connect"/);
    assert.match(band(errors.html()), /<details class="ops-issues band is-warn"[^>]* open>/);
    const report = await room({ path: '/room#operations-report' });
    assert.deepEqual(report.replaced, ['/room#operations-activity']);
    assert.equal(report.ctx.operationSection(), 'activity');
    assert.match(report.node('#root').innerHTML, /data-section="activity"/);
    assert.equal(runInContext('expandedPanels.has("au-metrics")', report.ctx), true);
    // 보안 화면 옛 주소 → 협업 운영의 보안 탭. 창이 아니라 탭 안에 그린다.
    const security = await room({ path: '/room#security' });
    assert.deepEqual(security.replaced, ['/room#operations-security']);
    assert.equal(security.ctx.operationSection(), 'security');
    assert.match(security.node('#root').innerHTML, /data-section="security"[\s\S]*?<section class="ops-security"[^>]*>\s*<div id="sec-panel"/);
    assert.match(security.node('#root').innerHTML, /id="automation"[^>]* hidden>/);
    assert.equal(security.node('#modal').open, false);
    // 첫 화면 QR 밑의 링크: 보안 화면의 ‘내 로그인’ 탭을 바로 연다.
    const mine = await room({ path: '/room#operations-security-login' });
    assert.deepEqual(mine.replaced, ['/room#operations-security']);
    assert.equal(mine.ctx.operationSection(), 'security');
    assert.equal(runInContext('secTab', mine.ctx), 'login');
    assert.equal(runInContext('secTab', security.ctx), 'links');
    // 새 주소는 그대로 둔다.
    const now = await room({ path: '/room#operations-activity' });
    assert.deepEqual(now.replaced, []);
  });

  test('외부 OAuth 주소가 막히면 협업 운영을 열 때 백그라운드로 확인해 해당 비서 카드와 띠에 경고 한 줄', async () => {
    const f = await room({ reach: 'blocked', devices: [], autorun: { roles: {} } });
    for (let i = 0; i < 4; i++) await f.settle();
    const html = f.html();
    const text = '뮤즈 · 사이트 로그인 화면이 외부 OAuth 요청을 막고 있습니다 · 공개 범위 확인 필요';
    assert.ok(band(html).includes(text));
    assert.ok(band(html).includes('듀엣 · 사이트 로그인 화면이 외부 OAuth 요청을 막고 있습니다'));
    const muse = html.slice(html.indexOf('id="ac-agent-muse"')).split('</article>')[0];
    assert.match(muse, /data-issue="muse:reach">사이트 로그인 화면이 외부 OAuth 요청을 막고 있습니다 · 공개 범위 확인 필요/);
    // 대화상자를 열지 않고, 승인 기록 API도 부르지 않는다.
    assert.equal(f.node('#modal').open, false);
    assert.ok(!f.calls.some((c) => c.path === '/api/connectioncheck'));
    // 열려 있으면(도달 가능·응답 없음) 경고를 띄우지 않는다.
    const open = await room({ devices: [], autorun: { roles: {} } });
    for (let i = 0; i < 4; i++) await open.settle();
    assert.doesNotMatch(open.html(), /외부 OAuth 요청을 막고/);
  });

  test('비공개 ChatGPT Sites · PC가 맡은 비서는 막힌 주소로 경고하지 않고, 나머지는 PC 연결을 안내한다', async () => {
    const on = { state: 'ok', text: '조회 중' };
    const pc = (roles) => [{ device: hexId('a'), host: 'MY-PC', version: '0.11.1', roles, cli: {}, status: Object.fromEntries(roles.map((k) => [k, on])),
      paused: false, last_seen: clock - 30, country: null, runs: [], pending: [] }];
    const runners = (pick) => ({ roles: {}, runners: Object.fromEntries(['duet', 'muse', 'dots'].map((k) => [k,
      { runner: pick[k] || null, server: { ok: false, why: '' } }])) });
    const see = async (options) => {
      const f = await room({ reach: 'blocked', sites: true, ...options });
      for (let i = 0; i < 4; i++) await f.settle();
      return f.html();
    };
    // 듀엣·뮤즈는 PC가 정상으로 맡고, 닷츠는 PC를 골랐지만 그 PC에 없다.
    const html = await see({ devices: pc(['duet', 'muse']), autorun: runners({ duet: 'pc', muse: 'pc', dots: 'pc' }) });
    assert.doesNotMatch(band(html), /듀엣 ·|뮤즈 ·|OAuth/);
    assert.match(band(html), /닷츠 · PC 연결 필요/);
    assert.match(band(html), /연결된 PC가 닷츠를 맡고 있지 않습니다/);
    assert.match(band(html), /PC 없이 쓰려면[^<]*‘앱’/);
    // 고르지 않았어도 PC가 실제로 맡고 있으면 같다.
    assert.doesNotMatch(band(await see({ devices: pc(['duet', 'muse']), autorun: { roles: {} } })), /듀엣 ·|뮤즈 ·/);
    // 뮤즈 카드(PC 작업 중): 경고도, 쓰지 않는 앱 승인·앱 예약 문구도 없다.
    const busy = await see({ devices: [{ ...pc(['duet', 'muse'])[0], status: { duet: on, muse: { state: 'busy', text: '작업 처리 중' } } }],
      autorun: runners({ duet: 'pc', muse: 'pc' }), agents: { muse: { mcp_issued: true, mcp_seen: clock - 60 } } });
    const muse = busy.slice(busy.indexOf('id="ac-agent-muse"')).split('</article>')[0];
    assert.match(muse, /PC 연결 도구 · 연결 키 사용/);
    assert.match(muse, /앱 승인 필요 없음/);
    assert.doesNotMatch(muse, /OAuth|막고 있습니다|비공개 사이트라|앱의 반복 실행/);
    assert.doesNotMatch(busy, /막고 있습니다|비공개 사이트라/);
    // PC가 없으면 공개 범위를 바꾸라고 하지 않고 PC 연결 도구를 안내한다.
    const none = band(await see({ devices: [], autorun: { roles: {} } }));
    assert.match(none, /뮤즈 · 비공개 사이트라 앱에서 바로 연결할 수 없습니다 · PC 연결 도구 필요/);
    assert.doesNotMatch(none, /공개 범위 확인|주소를 대조/);
    // Cloudflare 협업실도 PC가 맡은 비서는 경고하지 않는다.
    assert.doesNotMatch(band(await see({ sites: false, devices: pc(['duet', 'muse']), autorun: { roles: {} } })), /OAuth/);
  });

  test('비서 연결 · ‘이상 없음’과 ‘조치 필요’는 같은 자리·같은 모양(band)이고, 정책 요약은 쉬운 말이다', async () => {
    const ok = await room({ devices: [], autorun: { roles: {} }, agents: { pickle: { connected: true, last_seen: clock - 60 } } });
    assert.match(ok.html(), /<section class="ops-issues band is-ok" id="ops-issues"[^>]* data-count="0">/);
    const bad = await room({ items: [{ type: 'job', kind: 'manual', id: 4, title: 'x', actors: ['duet'], status: 'blocked', updated: clock }] });
    assert.match(bad.html(), /<details class="ops-issues band is-warn" id="ops-issues"/);
    for (const f of [ok, bad]) assert.ok(f.html().indexOf('id="ops-issues"') < f.html().indexOf('id="ac-agents"'));
    runInContext('autonomy.policy = () => ({ enabled: true, auto_finalize: true, delay: 30, job_maker: "agent", debate_maker: "dots" }); autonomy.makerLine = () => "결과물 담당 업무함=닷츠, 의논방=피클이 직접";', ok.ctx);
    const said = runInContext('operationPolicyText()', ok.ctx);
    assert.match(said, /^자율 협업 켬 · /);
    assert.match(said, /30분 뒤 자동 보고 · 결과물 담당: 업무함은 닷츠, 의논방은 피클이 직접$/);
  });

  test('비서 카드 · 지금 상태와 다음 할 일 하나만 보이고, 시험·방식 바꾸기는 세부 설정의 ‘지금 상태’에 있다', async () => {
    const f = await room({ devices: [] });
    const html = f.html();
    for (const k of ['pickle', 'duet', 'muse', 'dots']) {
      const at = html.indexOf('id="ac-agent-' + k + '"'), card = html.slice(at, html.indexOf('</article>', at));
      const detail = html.slice(html.indexOf('id="ac-detail-' + k + '"'), html.indexOf('id="ops-connection-' + k + '"'));
      assert.doesNotMatch(card, /probe-access|probe-tracking|data-way="server"|REST|API|OAuth/, k);
      assert.equal((card.match(/class="primary"/g) || []).length, 1, k);
      assert.match(detail, /지금 상태[\s\S]*data-value="access" data-role="[a-z]+"[\s\S]*probe-access[\s\S]*probe-tracking[\s\S]*방식 바꾸기/, k);
    }
  });

  test('활동 기록 탭 · 최근 한 일을 누가·무엇을·언제로 먼저, 통합 업무 목록은 접어서, 보고 등록 필터', async () => {
    const items = [{ type: 'job', kind: 'manual', id: 5, title: '보고 <업무>', actors: ['pickle'], status: 'closed', updated: clock }];
    const step = (stage, role, more = {}) => ({ scope: 'job', id: 5, role, stage, at: clock - 60, via: 'mcp', ...more });
    const progress = [step('closed', 'owner', { via: 'owner' }), step('reported', 'pickle'), step('compiled', 'owner', { via: 'system' }),
      step('submitted', 'duet'), step('reviewed', 'dots', { scope: 'debate', id: 9 }), step('submitted', 'muse', { scope: 'debate', id: 9 }),
      step('working', 'muse'), step('accepted', 'muse'), step('returned', 'owner', { via: 'owner' })];
    const f = await room({ path: '/room#operations-activity', items, extra: { progress } });
    const html = f.html();
    const did = html.indexOf('최근 한 일'), all = html.indexOf('data-panel="ops-queue"');
    assert.ok(did > 0 && all > did, '최근 한 일이 먼저');
    for (const line of ['내가 업무를 끝냈어요', '피클이 보고를 올렸어요', '이음이 결과를 한데 모았어요', '듀엣이 결과를 냈어요', '닷츠가 투표했어요', '뮤즈가 의견을 말했어요', '뮤즈가 일을 시작했어요', '뮤즈가 업무를 받았어요', '내가 다시 해 달라고 돌려보냈어요'])
      assert.ok(html.includes(line), line);
    // 제목을 아는 일은 제목으로, 모르는 일은 번호로. 누르면 그 일이 열린다.
    assert.match(html, /data-value="open"[^>]*data-id="5" data-type="job"[^>]*>[^<]*보고 &lt;업무&gt;/);
    assert.match(html, /토론 #9/);
    // 처음 6줄 뒤는 접는다. 어떤 연결로 들어왔는지도 남긴다.
    const more = html.indexOf('data-panel="ops-journal"');
    assert.equal((html.slice(did, more).match(/<li/g) || []).length, 6);
    assert.match(html.slice(more, all), /나머지 3건/);
    assert.match(html.slice(did, all), /연결 키/);
    // 통합 업무 목록은 접혀 있고, 다른 화면에서 넘어오면 펼친다.
    assert.match(html, /<details class="fold[^"]*" data-panel="ops-queue" ?>[\s\S]*?통합 업무 목록[\s\S]*?id="ac-queue"/);
    await f.click('go-activity', { filter: 'delay' });
    await f.ctx.switchBoard(f.ctx.boardForUrl());
    assert.match(f.html(), /data-panel="ops-queue" open>/);
    assert.doesNotMatch(html, /실제 처리 기록|기록 확인 중|자율 협업 기록을 불러오는 중/);
    assert.match(html, /data-filter="reported"[^>]*>보고 등록/);
    assert.doesNotMatch(html, /data-filter="report"|피클 보고 <span>|id="ops-issues"|ops-agent-grid/);
  });

  test('연결 목록이 바뀌면(세부 설정을 연 채) 띠와 비서 카드도 같은 판정으로 다시 그린다', async () => {
    const agents = { muse: { app: { app: 'ChatGPT', authorized_at: clock - 9000, access_expired: false, refresh_available: true, last_tool_call: clock - 8000 } } };
    const f = await room({ agents, devices: [], autorun: { roles: {} } });
    await f.click('toggle', { role: 'pickle' });
    assert.doesNotMatch(f.html(), /pickle:approval/);
    // 피클 브라우저 승인 요청 도착 + 뮤즈 앱 연결 만료(갱신 불가)
    const live = runInContext('state.agents', f.ctx);
    const next = JSON.parse(JSON.stringify(live));
    next.find((a) => a.role === 'pickle').pair = { ticket: 't1', until: clock + 900, waiting: true };
    Object.assign(next.find((a) => a.role === 'muse').app, { access_expired: true, refresh_available: false });
    f.ctx.fetch = ((base) => async (url, options) => url === '/api/connections' ? Response.json({ agents: next }) : base(url, options))(f.ctx.fetch);
    await runInContext('watchConnections()', f.ctx);
    const strip = f.node('#ops-issues').outerHTML;
    const cards = ['pickle', 'duet', 'muse', 'dots'].map((k) => f.node('#ac-agent-' + k).outerHTML).join('');
    assert.match(strip, /조치 필요 2건/);
    assert.deepEqual(issueIds(strip).sort(), ['muse:access', 'pickle:approval']);
    assert.deepEqual(issueIds(cards).sort(), issueIds(strip).sort());
    assert.match(cards, /브라우저 승인 요청 · 비서 화면의 6자리 번호 입력/);
    assert.match(f.node('#ac-agents .ops-summary').outerHTML, /<h2>스스로 일할 준비 \d \/ \d</);
    // 쓰이지 않던 갱신 함수는 없다.
    assert.equal(runInContext('typeof automationCenter.updatePaths', f.ctx), 'undefined');
  });

  test('없어진 이름을 안내하지 않는다 · 보안의 ‘연결된 비서’, 피클의 ‘비서 정해 등록’', () => {
    const text = ['easy', 'automation', 'autonomy', 'live', 'security'].map((n) => read('ui/' + n + '.js')).join('\n');
    assert.doesNotMatch(text, /보안 → 연결 한눈에 보기|역할 배분해 등록/);
    assert.match(text, /모르는 연결이면 보안 → 연결된 비서에서 끊으세요/);
    assert.match(text, /배정 요청 #[^\n]* 비서 정해 등록/);
  });

  test('비서 연결 · 확인하지 못했거나 연결한 비서가 없으면 ‘이상 없음’이라고 하지 않는다', async () => {
    const none = await room({ devices: [], autorun: { roles: {} } });
    assert.doesNotMatch(none.html(), /이상 없음/);
    assert.match(band(none.html()), /연결한 비서가 아직 없습니다/);
    const failed = await room({ devices: [], autorun: { roles: {} }, overview: false, agents: { pickle: { connected: true, last_seen: clock - 60 } } });
    assert.doesNotMatch(failed.html(), /이상 없음/);
    assert.match(band(failed.html()), /실행 기록을 확인하지 못했습니다/);
  });

  test('자동 실행 개요를 못 받아도 카드에 보이는 조치 필요 항목은 띠에도 있다', async () => {
    const agents = { muse: { app: { app: 'ChatGPT', authorized_at: clock - 9000, access_expired: true, refresh_available: false, last_tool_call: clock - 8000 } } };
    const f = await room({ agents, overview: false, devices: [], autorun: { roles: {} } });
    const html = f.html();
    assert.match(html, /최신 기록을 가져오지 못했습니다/);
    const strip = band(html);
    assert.match(strip, /조치 필요 1건[\s\S]*?연결 기록 기준 · 실행 기록 확인 못 함/);
    assert.deepEqual(issueIds(strip), ['muse:access']);
    assert.deepEqual(issueIds(cardsOf(html)), ['muse:access']);
  });

  test('자율 협업 개요가 늦게 와도 통합 업무 목록의 보고 등록 건수를 다시 계산한다', async () => {
    const items = [{ type: 'job', kind: 'manual', id: 5, title: '보고 업무', actors: ['pickle'], status: 'closed', updated: clock }];
    const f = await room({ path: '/room#operations-activity', items });
    let release;
    f.ctx.lateWait = new Promise((r) => { release = r; });
    f.ctx.lateReports = {};
    runInContext('autonomy.enter = () => lateWait; autonomy.reportOf = (t, id) => lateReports[t + id] || null;', f.ctx);
    const pending = runInContext('automationCenter.refresh()', f.ctx);
    for (let i = 0; i < 6; i++) await f.settle();
    assert.match(f.html(), /data-filter="reported"[^>]*>보고 등록 <span>0<\/span>/);
    f.ctx.lateReports.job5 = { reported: true, compiled: true };
    release();
    await pending;
    assert.match(f.node('#ac-results').innerHTML, /data-filter="reported"[^>]*>보고 등록 <span>1<\/span>/);
  });

  // ---- 비서별 필요한 연결: 유형(이음 연결 · 자동 실행 · 조회 인증)과 방식별 표시 ----
  const needBox = (html, k) => html.match(new RegExp(`<section class="ops-need" id="ops-need-${k}"[\\s\\S]*?</section>`))?.[0] || '';
  const needRow = (html, k, type) => needBox(html, k).match(new RegExp(`<li data-need="${type}"[\\s\\S]*?</li>`))?.[0] || '';
  const useRow = (html, k, row) => {
    const at = html.indexOf(`id="ops-connection-${k}"`);
    const part = html.slice(at, html.indexOf(`id="ops-tracking-${k}"`, at));
    return part.match(new RegExp(`data-connect="${row}" data-use="(\\w+)"`))?.[1];
  };

  test('조치 필요 · 멈춘 키로 계속 부르는 앱을 언제 왜 멈췄는지와 함께 알리고 새 키 자리를 연다', async () => {
    const row = (role, extra) => ({ role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: 0, revision: 'pc1', app: null, stale: [],
      native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null }, ...extra });
    const f = await room({ devices: [], extra: { rest: [
      row('pickle', { stale: [{ kind: 'rest', retired_at: clock - 3600, retired_by: 'pc', seen: clock - 60 }] }),
      row('duet', { stale: [{ kind: 'mcp', retired_at: clock - 7200, retired_by: 'issue', seen: clock - 90 }] }),
      row('muse', { stale: [{ kind: 'rest', retired_at: clock - 7200, retired_by: 'off', seen: clock - 90 }] }),
      row('dots', {}),
    ] } });
    const html = band(f.html());
    assert.match(html, /data-issue="pickle:key"[\s\S]*?피클[\s\S]*?멈춘 조회 키로 계속 들어오는 곳이 있음[\s\S]*?PC를 다시 연결할 때 바뀐 키[\s\S]*?새 키를 만들어/);
    assert.match(html, /data-issue="duet:key"[\s\S]*?멈춘 연결 키로 계속 들어오는 곳이 있음[\s\S]*?새 키를 만들 때 바뀐 키/);
    assert.match(html, /data-issue="muse:key"[\s\S]*?해제한 키[\s\S]*?더 쓰지 않을 앱이면 그 앱의 예약을 끄세요/);
    assert.ok(!issueIds(f.html()).includes('dots:key'));
    // 바뀐 조회 키는 단추 하나로 새 키 만들기 창까지 간다. 일부러 해제한 키는 키 칸만 연다. 연결 키는 이음 연결로
    const fix = (k, op) => new RegExp('<button[^>]*data-value="' + op + '"[^>]*data-role="' + k + '"[^>]*>|<button[^>]*data-role="' + k + '"[^>]*data-value="' + op + '"[^>]*>');
    assert.match(html, fix('pickle', 'rest-issue'));
    assert.match(html, />새 키로 바꾸기</);
    assert.match(html, /data-role="muse"[^>]*data-do="stop"[^>]*>이제 안 써요</, '일부러 끊은 앱은 계속 쓸지 먼저 묻는다');
    assert.match(html, />계속 쓸래요</);
    assert.match(html, /data-action="issuekey"[^>]*data-value="duet"[^>]*>[\s\S]*?연결 키 바꾸기</);
    await f.click('flow-key', { role: 'pickle' });
    assert.match(f.html(), /data-panel="flow-key-pickle" open>[\s\S]*?새 키 만들기/);
    // 이음에 없는 키(1.33.0까지 바뀐 키의 기록이 없던 때의 것)로 부르는 앱도 같은 자리에서 알린다.
    const g = await room({ devices: [], extra: { rest: [row('pickle', { stale: [{ kind: 'rest', retired_at: clock - 7200, retired_by: 'lost', seen: clock - 90 }] }), row('dots', {})] } });
    assert.match(band(g.html()), /data-issue="pickle:key"[\s\S]*?맞지 않는 조회 키로 계속 들어오는 곳이 있음[\s\S]*?이음에 없는 키 · 최근 시도[\s\S]*?새 키를 만들어/);
    assert.match(band(g.html()), fix('pickle', 'rest-issue'));
    // 이미 잘 쓰는 앱 키가 있으면 새로 만드는 창을 바로 열지 않는다. 만들면 쓰던 앱이 끊긴다.
    const two = await room({ devices: [], extra: { rest: [row('pickle', { app: { issued_at: clock - 86400, revision: 'r', last_poll: clock - 120 }, stale: [{ kind: 'rest', retired_at: clock - 7200, retired_by: 'lost', seen: clock - 90 }] }), row('dots', {})] } });
    assert.match(band(two.html()), /class="primary"[^>]*data-do="stop"[^>]*>이제 안 써요</, '잘 되는 앱을 끊는 단추를 앞에 두지 않는다');
    assert.match(band(two.html()), /지금 키로 잘 들어오는 앱이 있습니다[\s\S]*?새로 만들면 그 앱도 끊깁니다/);
    // 시험만 해 본 키는 ‘잘 들어오는 앱’이 아니다. 예) 피클이 새 키로 시험만 하고 5분 예약에는 옛 키가 남음
    const app = async (extra) => band((await room({ devices: [], extra: { rest: [row('pickle', { app: { issued_at: clock - 10 * 86400, expires_at: clock + 50 * 86400, revision: 'r', last_poll: null, last_test: null, ...extra },
      stale: [{ kind: 'rest', retired_at: clock - 7200, retired_by: 'lost', seen: clock - 90 }] }), row('dots', {})] } })).html());
    const tried = await app({ last_test: clock - 9 * 86400 });
    assert.doesNotMatch(tried, /잘 들어오는 앱이 있습니다/);
    assert.match(tried, /지금 키는 시험까지 됐습니다[\s\S]*?예약에도 그 키를 쓰게 하세요/);
    assert.match(tried, fix('pickle', 'flow-key'));
    // 앱이 쉬는 동안(일시정지·PC가 맡음)의 조회도 잘 들어오는 것이다.
    assert.match(await app({ grace: clock - 120 }), /지금 키로 잘 들어오는 앱이 있습니다/);
    // 한참 전에 조회가 끊겼거나, 오래 안 써서 끝난 키면 새로 만든다.
    for (const extra of [{ last_poll: clock - 5 * 86400 }, { last_poll: clock - 70 * 86400, last_test: clock - 70 * 86400, expires_at: clock - 10 * 86400 }]) {
      const html = await app(extra);
      assert.doesNotMatch(html, /잘 들어오는 앱이|시험까지 됐습니다/);
      assert.match(html, fix('pickle', 'rest-issue'));
    }
    // 키 칸을 감싼 단계까지 펴야 보인다. 끝난 단계는 접혀 있어, 전에는 눌러도 아무것도 안 보였다.
    const at = f.html().indexOf('data-panel="flow-key-pickle"');
    assert.match(f.html().slice(0, at).split('class="ops-flow-step').at(-1), /<details data-panel="flow-pickle-\w+" open>/);
  });

  test('필요한 연결 · 비서마다 연결 유형 셋과 해야 할 연결 수를 보여 준다', async () => {
    const f = await room({ devices: [] });
    const html = f.html();
    // 뮤즈: 앱 연결(/mcp)은 조회 인증을 겸하지 않아 셋 다 필요
    assert.match(needBox(html, 'muse'), /필요한 연결 3가지/);
    assert.match(needRow(html, 'muse', 'check'), /data-state="todo"[\s\S]*조회 키/);
    // 듀엣: 이음이 직접 부르므로 조회 인증이 필요 없다
    assert.match(needBox(html, 'duet'), /필요한 연결 2가지/);
    assert.match(needRow(html, 'duet', 'check'), /data-state="none"[\s\S]*필요 없음/);
    assert.match(needRow(html, 'duet', 'start'), /Claude 루틴/);
    // 피클: 브라우저 승인이 조회 인증을 겸한다
    assert.match(needRow(html, 'pickle', 'check'), /data-state="none"[\s\S]*전용 브라우저가 겸함/);
    assert.match(needBox(html, 'pickle'), /유형이 다르면 서로 대신하지 못합니다/);
  });

  test('필요한 연결 · 실제 연결 상태에 따라 남은 수와 조회 인증이 바뀐다', async () => {
    const f = await room({ devices: [], agents: {
      duet: { oauth: { authorized_at: clock - 900, last_tool_call: clock - 60, refresh_available: true } },
      muse: { muse_oauth_work: { authorized_at: clock - 900, last_tool_call: clock - 60, refresh_available: true } },
      pickle: { app: { app: 'ChatGPT', authorized_at: clock - 900, last_tool_call: clock - 60, refresh_available: true } },
    } });
    const html = f.html();
    assert.match(needRow(html, 'duet', 'access'), /data-state="done"[\s\S]*Claude OAuth 2\.1/);
    assert.match(needBox(html, 'duet'), /필요한 연결 2가지 중 1가지 남음/);
    // 뮤즈 업무 OAuth는 조회 인증까지 겸해 조회 키가 필요 없다
    assert.match(needRow(html, 'muse', 'access'), /data-state="done"[\s\S]*이음 뮤즈 업무/);
    assert.match(needRow(html, 'muse', 'check'), /data-state="none"/);
    // 피클을 브라우저 대신 앱 연결로 쓰면 조회 키가 따로 필요하다
    assert.match(needRow(html, 'pickle', 'access'), /data-state="done"[\s\S]*앱 연결/);
    assert.match(needRow(html, 'pickle', 'check'), /data-state="todo"[\s\S]*조회 키/);
  });

  test('필요한 연결 · PC 연결 도구가 맡은 비서는 자동 실행과 조회 인증을 도구가 겸한다', async () => {
    const [pc] = deviceFixture();
    const autorun = autorunFixture();
    autorun.runners = { ...autorun.runners, duet: { ...autorun.runners?.duet, runner: 'pc' } };
    const f = await room({ autorun, devices: [{ ...pc, status: { duet: { state: 'ok', text: '조회 중' } } }], agents: { duet: { mcp_issued: clock - 900, mcp_seen: clock - 60 } } });
    const html = f.html();
    assert.match(needRow(html, 'duet', 'access'), /data-state="done"[\s\S]*연결 키/);
    assert.match(needRow(html, 'duet', 'start'), /data-state="done"[\s\S]*PC 연결 도구/);
    assert.match(needRow(html, 'duet', 'check'), /data-state="none"[\s\S]*PC 연결 도구가 겸함/);
    assert.match(needBox(html, 'duet'), /모두 완료/);
  });

  test('필요한 연결 · 직접 요청으로만 쓰기로 정한 듀엣은 자동 실행을 남은 일로 세지 않는다', async () => {
    const autorun = autorunFixture();
    autorun.runners = { ...autorun.runners, duet: { ...autorun.runners?.duet, runner: 'app' } };
    const html = (await room({ autorun, devices: [] })).html();
    assert.match(needRow(html, 'duet', 'start'), /data-state="option"[\s\S]*직접 요청/);
    assert.match(needBox(html, 'duet'), /필요한 연결 1가지/);
  });

  test('이음 연결 · 모든 방식을 보여 주되 방식마다 필요·대신 가능·필요 없음을 적는다', async () => {
    const f = await room();
    const html = f.html();
    const uses = (k) => Object.fromEntries(['oauth', 'work', 'app', 'browser', 'code', 'key'].map((r) => [r, useRow(html, k, r)]).filter(([, v]) => v));
    assert.deepEqual(uses('duet'), { oauth: 'need', app: 'alt', browser: 'none', code: 'none', key: 'alt' });
    assert.deepEqual(uses('pickle'), { app: 'alt', browser: 'need', code: 'aid', key: 'alt' });
    assert.deepEqual(uses('muse'), { work: 'alt', app: 'need', browser: 'none', code: 'none', key: 'alt' });
    assert.deepEqual(uses('dots'), { app: 'need', browser: 'none', code: 'none', key: 'alt' });
    const duet = html.slice(html.indexOf('id="ops-connection-duet"'), html.indexOf('id="ops-tracking-duet"'));
    assert.match(duet, /하나만 연결하면 됩니다/);
    assert.ok(duet.indexOf('대신 쓸 수 있는 방식') < duet.indexOf('이 비서에는 필요 없는 방식'));
  });

  test('이음 연결 · 다른 방식으로 이미 연결했으면 추천 방식을 또 연결하라고 하지 않는다', async () => {
    const f = await room({ agents: { duet: { app: { app: 'Claude', authorized_at: clock - 900, last_tool_call: clock - 60, refresh_available: true } } } });
    const html = f.html();
    assert.equal(useRow(html, 'duet', 'app'), 'used');
    assert.equal(useRow(html, 'duet', 'oauth'), 'best');
    assert.match(needRow(html, 'duet', 'access'), /data-state="done"/);
  });

  test('한눈에 보기 · 비서별 연결 유형 표, 꺼 둔 비서는 꺼짐으로만 표시', async () => {
    const f = await room();
    const table = f.html().match(/<table class="ops-need-table"[\s\S]*?<\/table>/)?.[0] || '';
    for (const t of ['이음 연결', '자동 실행', '할 일 확인 권한']) assert.ok(table.includes(t), t);
    assert.equal((table.match(/<tr data-need-role=/g) || []).length, 4);
    runInContext("state.role_off = ['dots']", f.ctx);
    const after = runInContext('automationCenter.needTable()', f.ctx);
    assert.match(after, /data-need-role="dots"[^>]*>[\s\S]*?꺼짐/);
  });
}
