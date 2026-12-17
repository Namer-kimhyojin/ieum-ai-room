// Local DOM and transport doubles exercise the real #automation route without app calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(path, 'utf8');
const src = [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "" };',
  read('ui/automation.js'),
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
  assert.match(b.html(), /피클 설정·기록/);
  assert.match(b.html(), /정기 통합 조회 · 보조 일정/);
  assert.doesNotMatch(b.html(), /자동 협업 검증|담당 추천 비교|모두 적용/);
  assert.deepEqual(b.calls, [{ action: 'overview' }]);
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

test('오류 점검은 지연, 등록 대기와 전달 실패 이력을 분리한다',async()=>{
  const b = await board('owner',true);
  b.extra = {
    rest:[{role:'pickle',revision:'local',last_poll:clock-700,last_ready:0}],
    preferred:{duet:{ready:true,connected:true,enabled:true,failed:2,last_attempt:clock-30},
      dots:{ready:true,account:{active:0,failed:0},attempts:[]}},
  };
  await b.route('#operations-errors');
  assert.match(b.html(),/피클 · REST 조회 지연/);
  assert.match(b.html(),/설정·확인 대기[\s\S]*닷츠 · 이벤트 구독 대기/);
  assert.match(b.html(),/전달 실패 이력[\s\S]*듀엣 · 전달 실패 기록 2건/);
  assert.doesNotMatch(b.html(),/닷츠 · 최근 구독 등록 실패/);
  assert.ok(b.calls.every(a=>a.action==='overview'));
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
