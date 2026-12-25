// 설정 순서: 비서마다 '이음 연결 → 메시지 → 시험 → 예약 → 도착 확인'을 한 흐름으로 안내하고,
// 단계 상태를 실제 기록(연결·키·시험·정기 조회)으로 판정한다. 로컬 DOM·전송 대역으로 협업 운영 화면을 그린다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (path) => readFileSync(path, 'utf8');
const prompts = JSON.parse(read('ui/prompts.json'));
const guide = JSON.parse(read('shared/guide.json'));
const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const src = [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "<p>듀엣 루틴</p>", openDuet() {} };',
  read('ui/automation.js'),
  'globalThis.automationCenter = automationCenter;',
  read('ui/connection-check.js'),
  read('ui/app.js'),
].join('\n;\n');
const clock = 100_000;
const token = 'irp_' + 'ab'.repeat(20);

async function room({ agents: extraAgents = {}, rest: extraRest = {}, extra = {} } = {}) {
  const agents = roles.map((role) => ({
    role, connected: false,
    monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
    activity: { last_integrated: null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history: [] },
    ...(extraAgents[role] || {}),
  }));
  const rest = roles.map((role) => ({
    role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: prompts[role].recommended, polls: 0, revision: null,
    issued_at: null, expires_at: null, last_test: null, last_poll: null, previous_poll: null, last_ready: null,
    native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null }, connect_ready: true,
    ...(extraRest[role] || {}),
  }));
  const state = { role: 'owner', jobs: [], agents, compose_workspace: 'a' };
  const calls = [], nodes = new Map(), toasts = [], listeners = {};
  let now = clock;
  const node = (id) => {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '', textContent: '',
        addEventListener() {}, removeAttribute() {}, setAttribute() {}, focus() {}, scrollIntoView() {},
        showModal() { this.open = true; }, close() { this.open = false; },
      });
    return nodes.get(id);
  };
  const f = { calls, node, toasts, agents, rest, setNow: (t) => { now = t; } };
  const ctx = {
    crypto, URL, URLSearchParams, Response,
    location: new URL('/room#operations', 'https://example.test'),
    navigator: { clipboard: { async writeText() {}, async readText() { return ''; } } },
    document: {
      querySelector: (s) => (s.includes(':focus') ? null : node(s)),
      querySelectorAll: () => [],
      addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
    },
    window: { addEventListener() {} },
    history: { replaceState() {} },
    setInterval() {}, clearTimeout() {}, setTimeout() { return 0; },
    fetch: async (url, options) => {
      if (String(url).includes('/.well-known/')) return Response.json({}, { status: 404 });
      if (url === '/api/state') return Response.json(state);
      const body = JSON.parse(options.body);
      calls.push({ path: url, ...body });
      if (url === '/api/automation')
        return Response.json({ agents, now, items: [], rest, dots_cloud: { enabled: false, available: true, models: ['@cf/x/model'], model: '@cf/x/model', runs: 0 }, ...extra });
      if (url === '/api/rest') {
        const row = rest.find((r) => r.role === body.role);
        row.revision = 'f'.repeat(40);
        row.issued_at = clock;
        return Response.json({ ok: true, token, revision: row.revision });
      }
      if (url === '/api/autorun') return Response.json({ roles: {} });
      if (url === '/api/devices') return Response.json({ devices: [] });
      if (url === '/api/connections') return Response.json({ agents });
      throw Error('unexpected ' + url);
    },
  };
  await runInNewContext(src, ctx);
  ctx.toast = (text) => toasts.push(text);
  f.ctx = ctx;
  f.html = () => node('#automation').outerHTML || node('#root').innerHTML;
  f.click = (value, more = {}) => ctx.click({ dataset: { action: 'automation-op', value, ...more }, setAttribute() {} });
  f.flow = (k) => ctx.automationCenter.setupFlow(k);
  // 사용자가 접힘 칸을 여닫는 동작(document의 toggle 이벤트)
  f.toggle = (panel, open) => (listeners.toggle || []).forEach((fn) => fn({ target: { dataset: { panel }, isConnected: true, open } }));
  f.open = async (k) => {
    await f.click('toggle', { role: k });
    const html = f.html();
    return html.slice(html.indexOf('id="ac-detail-' + k + '"'));
  };
  return f;
}
const ids = (m) => Array.from(m.steps, (s) => s.id);
const states = (m) => Object.fromEntries(m.steps.map((s) => [s.id, s.state]));

test('설정 순서 · 비서별 단계 수와 순서가 앱의 실제 기능을 따른다', async () => {
  const f = await room();
  assert.deepEqual(ids(f.flow('pickle')), ['connect', 'message', 'test', 'schedule', 'confirm']);
  assert.deepEqual(ids(f.flow('duet')), ['connect', 'routine', 'trigger', 'test', 'work']);
  assert.deepEqual(ids(f.flow('muse')), ['connect', 'key', 'message', 'test', 'schedule', 'confirm']);
  assert.deepEqual(ids(f.flow('dots')), ['connect', 'message', 'test', 'schedule', 'confirm']);
  for (const k of roles) {
    const m = f.flow(k);
    // 처음에는 첫 단계만 '지금 할 일', 나머지는 대기.
    assert.equal(m.steps[0].state, 'now', k);
    assert.ok(m.steps.slice(1).every((s) => s.state === 'wait'), k);
    assert.equal(m.steps.filter((s) => s.state === 'now').length, 1);
    // 세부 화면에 같은 순서로 그려지고 '지금 할 일'만 펼친다.
    const detail = (await f.open(k)).split('id="ops-flow-' + k + '"')[1].split('</section>')[0];
    const order = [...detail.matchAll(/<li class="ops-flow-step (\w+)" data-step="(\w+)"><details data-panel="flow-\w+-\w+" ?(open)?>/g)];
    assert.deepEqual(order.map((x) => x[2]), ids(m), k);
    assert.deepEqual(order.filter((x) => x[3]).map((x) => x[2]), ['connect'], k);
    assert.ok(detail.includes('준비물</b> ' + guide.setupFlow.roles[k].ready), k);
  }
  // 앱이 지원하지 않는 방식은 단계에 없다: 피클 5분 예약, ChatGPT 예약의 헤더 조회.
  assert.doesNotMatch(JSON.stringify(guide.setupFlow.roles.pickle.steps), /5분/);
  assert.match(guide.setupFlow.roles.pickle.alt.join(' '), /5분 간격 예약은 피클 앱이 지원하지 않습니다/);
  assert.doesNotMatch(JSON.stringify(guide.setupFlow.roles.dots.steps), /X-Ieum-Key|Authorization/);
});

test('설정 순서 · 피클 상태는 연결 → 시험 도착 → 정기 조회 도착으로 바뀐다', async () => {
  let m = (await room({ agents: { pickle: { connected: true, last_seen: clock - 30 } } })).flow('pickle');
  assert.deepEqual(states(m), { connect: 'done', message: 'now', test: 'wait', schedule: 'wait', confirm: 'wait' });
  m = (await room({ agents: { pickle: { connected: true, last_seen: clock - 30 } },
    rest: { pickle: { native: { last_test: clock - 60, last_poll: null, polls: 0 } } } })).flow('pickle');
  assert.deepEqual(states(m), { connect: 'done', message: 'done', test: 'done', schedule: 'now', confirm: 'wait' });
  assert.match(m.steps.find((s) => s.id === 'test').label, /^최근 연결 확인 .+ 도착$/);
  // 첫 /poll 한 번은 수동으로 연 링크일 수 있다 → ④ 예약 확인만 완료, ⑤는 다음 예약을 기다린다.
  m = (await room({ agents: { pickle: { connected: true, last_seen: clock - 30 } },
    rest: { pickle: { native: { last_test: clock - 600, last_poll: clock - 120, polls: 1 } } } })).flow('pickle');
  assert.deepEqual(states(m), { connect: 'done', message: 'done', test: 'done', schedule: 'done', confirm: 'now' });
  assert.equal(m.steps.at(-1).label, '첫 조회 도착 · 다음 예약 대기');
  m = (await room({ agents: { pickle: { connected: true, last_seen: clock - 30 } },
    rest: { pickle: { native: { last_test: clock - 90000, last_poll: clock - 120, previous_poll: clock - 86520, polls: 2 } } } })).flow('pickle');
  assert.equal(m.complete, true);
  assert.match(m.steps.at(-1).label, /^최근 정기 조회 .+ 도착$/);
  // 피클 앱 예약은 매일 → 하루가 지나기 전에는 지연이 아니다. 26시간이 넘으면 조치 필요.
  m = (await room({ agents: { pickle: { connected: true } }, rest: { pickle: { native: { last_poll: clock - 20 * 3600, previous_poll: clock - 44 * 3600, polls: 2 } } } })).flow('pickle');
  assert.equal(states(m).confirm, 'done');
  m = (await room({ agents: { pickle: { connected: true } }, rest: { pickle: { native: { last_poll: clock - 27 * 3600, polls: 1 } } } })).flow('pickle');
  assert.equal(states(m).confirm, 'bad');
});

test('설정 순서 · PC 연결 도구가 켜져 있어도 피클 앱 예약(매일)은 6분 만에 지연으로 보지 않는다', async () => {
  // PC 도구가 같은 키로 5분마다 조회 중 + 피클 앱 예약(기존 인증)은 20시간 전.
  const m = (await room({ agents: { pickle: { connected: true } },
    rest: { pickle: { revision: 'f'.repeat(40), issued_at: clock - 9000, last_poll: clock - 60, previous_poll: clock - 360, polls: 30,
      native: { last_poll: clock - 20 * 3600, previous_poll: clock - 44 * 3600, polls: 2 } } } })).flow('pickle');
  assert.equal(states(m).confirm, 'done');
});

test('설정 순서 · 뮤즈 조회 인증은 키 없음·키 발급·업무 OAuth를 구분한다', async () => {
  const app = { app: { app: 'Meta', last_tool_call: clock - 30 } };
  let f = await room({ agents: { muse: app } });
  let m = f.flow('muse');
  assert.deepEqual(states(m), { connect: 'done', key: 'now', message: 'wait', test: 'wait', schedule: 'wait', confirm: 'wait' });
  let detail = await f.open('muse');
  assert.match(detail, /data-step="key"><details data-panel="flow-muse-key" open>[\s\S]*?data-value="rest-issue" data-role="muse"/);
  // 키 발급 → 완료 표시와 만료일, 키용 주소만 복사.
  f = await room({ agents: { muse: app }, rest: { muse: { revision: 'f'.repeat(40), issued_at: clock - 100, expires_at: clock + 86400 * 60 } } });
  // PC 연결 도구가 받은 키만 있으면 앱에 넣을 키는 아직 없다.
  assert.equal(states(f.flow('muse')).key, 'now');
  f = await room({ agents: { muse: app }, rest: { muse: { app: { revision: 'f'.repeat(40), issued_at: clock - 100, expires_at: clock + 86400 * 60 } } } });
  m = f.flow('muse');
  assert.equal(states(m).key, 'done');
  assert.match(m.steps[1].label, /^키 발급 /);
  detail = await f.open('muse');
  assert.match(detail, /쓰지 않으면 .+ 만료/);
  assert.ok(detail.includes('data-target="ops-flow-muse-keytest"') && detail.includes('data-target="ops-flow-muse-keypoll"'));
  // 업무 OAuth가 있으면 키가 필요 없다.
  m = (await room({ agents: { muse: { ...app, muse_oauth_work: { authorized_at: clock - 50, last_tool_call: clock - 40, refresh_available: true } } } })).flow('muse');
  assert.equal(states(m).key, 'done');
  assert.equal(m.steps[1].label, '업무 OAuth 사용 · 키 불필요');
});

test('설정 순서 · 닷츠는 키 없이 ChatGPT 예약(ieum_checkin_dots scheduled)으로 완료되고 늦으면 조치 필요', async () => {
  const conn = { app: { app: 'ChatGPT', last_tool_call: clock - 30 }, account_setup: clock - 40 };
  let m = (await room({ agents: { dots: conn } })).flow('dots');
  assert.deepEqual(states(m), { connect: 'done', message: 'now', test: 'wait', schedule: 'wait', confirm: 'wait' });
  const activity = (history, last) => ({ last_integrated: last, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history });
  m = (await room({ agents: { dots: { ...conn, activity: activity([{ at: clock - 50, kind: 'integrated', via: 'account', scheduled: false }], clock - 50) } } })).flow('dots');
  assert.deepEqual(states(m), { connect: 'done', message: 'done', test: 'done', schedule: 'now', confirm: 'wait' });
  m = (await room({ agents: { dots: { ...conn, activity: activity([{ at: clock - 120, kind: 'integrated', via: 'account', scheduled: true }], clock - 120) } } })).flow('dots');
  assert.deepEqual(states(m), { connect: 'done', message: 'done', test: 'done', schedule: 'done', confirm: 'now' });
  const f = await room({ agents: { dots: { ...conn, activity: activity([
    { at: clock - 120, kind: 'integrated', via: 'account', scheduled: true },
    { at: clock - 3720, kind: 'integrated', via: 'account', scheduled: true }], clock - 120) } } });
  m = f.flow('dots');
  assert.equal(m.complete, true);
  assert.match(m.steps.at(-1).label, /^최근 예약 조회 .+ 도착$/);
  // ② 자동 실행 배지도 같은 기록을 본다(키 미발급이라고 하지 않는다).
  const card = f.html().slice(f.html().indexOf('id="ac-agent-dots"')).split('</article>')[0];
  assert.match(card, /<b>자동 실행<\/b><span class="ac-badge ac-good">예약으로 확인 중</);
  assert.doesNotMatch(card, /키 미발급/);
  m = (await room({ agents: { dots: { ...conn, activity: activity([{ at: clock - 7200, kind: 'integrated', via: 'account', scheduled: true }], clock - 7200) } } })).flow('dots');
  assert.equal(states(m).confirm, 'bad');
  // 클라우드 실행(via=mcp)·전용 브라우저(via=browser)의 scheduled 조회는 ChatGPT 예약 근거가 아니다.
  const g = await room({ agents: { dots: { ...conn, activity: activity([
    { at: clock - 60, kind: 'integrated', via: 'mcp', scheduled: true },
    { at: clock - 400, kind: 'integrated', via: 'browser', scheduled: true }], clock - 60) } } });
  assert.deepEqual(states(g.flow('dots')), { connect: 'done', message: 'now', test: 'wait', schedule: 'wait', confirm: 'wait' });
  const cloudCard = g.html().slice(g.html().indexOf('id="ac-agent-dots"')).split('</article>')[0];
  assert.doesNotMatch(cloudCard, /예약으로 확인 중/);
});

test('설정 순서 · 듀엣은 루틴 연결 → 시험 호출 → 실제 처리로 판정하고 호출 서버가 없으면 알린다', async () => {
  const oauth = { oauth: { authorized_at: clock - 100, last_tool_call: clock - 90, refresh_available: true } };
  let m = (await room({ agents: { duet: oauth }, extra: { preferred: { duet: { ready: true, connected: false } } } })).flow('duet');
  assert.deepEqual(states(m), { connect: 'done', routine: 'now', trigger: 'wait', test: 'wait', work: 'wait' });
  m = (await room({ agents: { duet: oauth }, extra: { preferred: { duet: { ready: false, connected: false } } } })).flow('duet');
  assert.equal(states(m).trigger, 'bad');
  assert.equal(m.steps[2].label, '호출 서버 설정 필요');
  const f = await room({ agents: { duet: oauth }, extra: { preferred: { duet: { ready: true, connected: true, enabled: true, last_outcome: 'http_200_seen', last_matched_check: clock - 20 } } } });
  m = f.flow('duet');
  assert.deepEqual(states(m), { connect: 'done', routine: 'done', trigger: 'done', test: 'done', work: 'now' });
  const detail = await f.open('duet');
  // 루틴 지침은 시험 문구 → 업무 처리 문구 순서로 하나씩만 복사한다.
  assert.ok(detail.includes('data-target="ops-flow-duet-routine"') && detail.includes('data-target="ops-flow-duet-work"'));
  assert.ok(detail.includes(prompts.duet.routineWork.replaceAll('<', '&lt;').slice(0, 40)));
  // 정상 성공(루틴 세션 생성 확인)은 서버가 'accepted'로 남긴다 → 시험 호출 완료, 업무 지침 교체가 지금 할 일.
  m = (await room({ agents: { duet: oauth }, extra: { preferred: { duet: { ready: true, connected: true, enabled: true, last_outcome: 'accepted', last_attempt: clock - 30 } } } })).flow('duet');
  assert.deepEqual(states(m), { connect: 'done', routine: 'done', trigger: 'done', test: 'done', work: 'now' });
  assert.match(m.steps[3].label, /^HTTP 200 · 루틴 세션 생성 확인 /);
  // 실패(예: 401)는 완료가 아니다.
  m = (await room({ agents: { duet: oauth }, extra: { preferred: { duet: { ready: true, connected: true, enabled: true, last_outcome: 'http_401', last_attempt: clock - 30 } } } })).flow('duet');
  assert.notEqual(states(m).test, 'done');
});

test('설정 순서 · 피클 키 대안은 키 경로 메시지를 따로 주고 키 창은 넣을 곳만 말한다', async () => {
  assert.match(prompts.pickle.recommendedKey, /api\/v1\/pickle\/check[\s\S]*매일[\s\S]*api\/v1\/pickle\/poll/);
  assert.match(prompts.pickle.recommendedKey, /Authorization: Bearer \[보안 설정에 저장한 키\]/);
  assert.match(prompts.dots.recommendedKey, /api\/v1\/dots\/poll/);
  for (const k of ['pickle', 'dots']) assert.doesNotMatch(prompts[k].recommendedKey, /irp_[a-f0-9]{8,}/);
  const f = await room({ agents: { pickle: { connected: true } }, rest: { pickle: { app: { revision: 'f'.repeat(40), issued_at: clock - 100, expires_at: clock + 86400 * 60 } } } });
  const detail = await f.open('pickle');
  assert.ok(detail.includes('data-target="ops-flow-pickle-keymsg"'));
  assert.match(detail, /키 경로 순서<\/b> ① 새 키 만들기 → ② 키 복사 → 피클 앱 ‘비밀 정보’/);
  // 접은 키 칸은 다시 그려도 접힌 채로 둔다.
  assert.match(detail, /data-panel="flow-key-pickle" open>/);
  f.toggle('flow-key-pickle', false);
  await f.open('pickle');
  assert.match(await f.open('pickle'), /data-panel="flow-key-pickle" >/);
  await f.click('rest-issue', { role: 'pickle' });
  await f.click('rest-confirm', { role: 'pickle' });
  assert.match(f.node('#modal').innerHTML, /지금 한 번만 보입니다[\s\S]*넣을 곳 · 피클 앱 ‘비밀 정보’/);
  assert.doesNotMatch(f.node('#modal').innerHTML, /다음 단계|설정 순서/, '다른 자리를 찾아가라고 하지 않는다');
});

test('설정 순서 · ② 앱 기본 방식 카드(embedded)에도 메시지 복사가 있고 실행 기록은 접혀 있다', async () => {
  const f = await room({ agents: { dots: { app: { app: 'ChatGPT', last_tool_call: clock - 30 } } } });
  const detail = await f.open('dots');
  const card = detail.slice(detail.indexOf('id="ac-rest-card-dots"')).split('</article>')[0];
  assert.match(card, /data-target="ac-rest-dots-prompt"><svg[\s\S]*?<\/svg>메시지 복사<\/button>/);
  assert.match(card, /id="ac-rest-dots-prompt" hidden>/);
  assert.match(card, /<details class="ac-rest-log" data-panel="ops-restlog-dots" >\s*<summary>실행 기록 · /);
  assert.match(card, /설정 순서’ 2단계 · 닷츠에게 보낼 메시지부터/);
  // 단계 안의 메시지 복사는 지금 할 일이면 강조된다.
  assert.match(detail, /data-step="message"><details data-panel="flow-dots-message" open>[\s\S]*?class="primary" data-action="clip" aria-label="닷츠 메시지 복사" data-target="ops-flow-dots-msg"/);
  for (const k of ['pickle', 'muse']) {
    const d = await f.open(k);
    assert.ok(d.includes('data-target="ac-rest-' + k + '-prompt"'), k);
    assert.ok(d.includes('data-target="ops-flow-' + k + '-msg"'), k);
  }
  // '설정 순서 보기'와 ② 단계 설정 버튼은 설정 순서로 이동한다.
  await f.click('flow', { role: 'dots' });
  await f.click('tracking', { role: 'dots' });
  assert.ok(f.calls.every((c) => c.path !== '/api/rest'));
});

test('설정 순서 · 메시지와 화면에 키 원문을 넣지 않고 키 자리만 표시한다', async () => {
  for (const k of roles) {
    const text = prompts[k].recommended;
    assert.doesNotMatch(text, /irp_[a-f0-9]{8,}|ieum_[a-z0-9]{20,}|sk-ant/i, k);
    assert.match(text, /\[역할\][\s\S]*\[금지\][\s\S]*\[결과 알림\]/, k);
    assert.doesNotMatch(text, /설정·기록 → (5분|1시간) REST 실행/, k);
  }
  assert.match(prompts.muse.recommended, /Authorization: Bearer \[보안 설정에 저장한 키\]/);
  assert.match(prompts.pickle.recommended, /role-api\/pickle\/check[\s\S]*매일[\s\S]*role-api\/pickle\/poll/);
  assert.match(prompts.dots.recommended, /ieum_checkin_dots\(\{scheduled:true\}\)/);
  assert.doesNotMatch(prompts.dots.recommended, /X-Ieum-Key|Authorization/);
  // 실제 발급: 본인 재확인 안내 → 키는 비밀 입력칸에만, 화면·메시지에는 남지 않는다.
  const f = await room({ agents: { pickle: { connected: true } } });
  await f.open('pickle');
  await f.click('rest-issue', { role: 'pickle' });
  assert.match(f.node('#modal').innerHTML, /지문\/PIN 본인 확인/);
  await f.click('rest-confirm', { role: 'pickle' });
  assert.deepEqual(f.calls.find((c) => c.path === '/api/rest'), { path: '/api/rest', action: 'issue', role: 'pickle', revision: null });
  assert.equal(f.node('#bridge-key').value, token);
  assert.match(f.node('#modal').innerHTML, /넣을 곳 · 피클 앱 ‘비밀 정보’/);
  assert.ok(!f.html().includes(token) && !f.node('#modal').innerHTML.includes(token));
});

test('설정 순서 · 단계 정의와 prompts.json 키 참조가 빠짐없이 이어진다', () => {
  const known = ['connect', 'key', 'message', 'test', 'schedule', 'confirm', 'routine', 'trigger', 'work'];
  assert.deepEqual(Object.keys(guide.setupFlow.roles), roles);
  for (const k of roles) {
    const r = guide.setupFlow.roles[k];
    assert.ok(r.way && r.ready && r.help?.startsWith('https://') && r.alt.length >= 2, k);
    for (const s of r.steps) {
      assert.ok(known.includes(s.id), k + '/' + s.id);
      assert.ok(s.title && s.do && s.example?.length, k + '/' + s.id);
    }
    assert.equal(new Set(r.steps.map((s) => s.id)).size, r.steps.length, k);
    // 메시지 단계가 있으면 복사할 완성 문구가 있어야 한다. 듀엣은 루틴 문구 두 개.
    if (r.steps.some((s) => s.id === 'message')) assert.ok(prompts[k].recommended, k);
  }
  assert.ok(prompts.duet.routineCheck && prompts.duet.routineWork && prompts.duet.checkMcp);
  // 코드가 읽는 prompts 키가 prompts.json에 모두 있다. 예: PROMPTS.dots.events · prompts[role].recommended
  const files = [
    ...readdirSync('ui').filter((n) => n.endsWith('.js')).map((n) => 'ui/' + n),
    ...readdirSync('worker').filter((n) => n.endsWith('.js')).map((n) => 'worker/' + n),
  ];
  const any = new Set(roles.flatMap((k) => Object.keys(prompts[k])));
  for (const file of files) {
    const code = read(file);
    for (const [, who, key] of code.matchAll(/\b(?:PROMPTS|prompts)(?:\??\.(pickle|duet|muse|dots)|\[[^\]]+\])\??\.([A-Za-z]+)\b/g)) {
      if (who) assert.ok(Object.hasOwn(prompts[who], key), file + ' ' + who + '.' + key);
      else assert.ok(any.has(key), file + ' *.' + key);
    }
  }
});

test('설정 순서 · /guide 안내와 /setup.md가 같은 단계를 보여 준다', () => {
  // 자동 실행 ‘테스트’와 헷갈리지 않게, 설정 순서의 이 단계는 ‘연결 확인’이라고 부른다
  assert.doesNotMatch(read('shared/guide.json') + read('ui/automation.js') + read('skills/ieum/references/setup.md'), /시험 도착|최근 연결 시험/);
  const doc = read('skills/ieum/references/setup.md');
  for (const k of roles) {
    const r = guide.setupFlow.roles[k];
    assert.ok(doc.includes('설정 순서 · ' + r.way), 'setup.md ' + k);
    for (const s of r.steps) assert.ok(doc.includes(s.title + '** ' + s.do), 'setup.md ' + k + '/' + s.id);
  }
  const app = read('ui/app.js');
  assert.match(app, /GUIDE\.setupFlow/);
});

const log = (...rows) => ({ last_integrated: rows[0]?.at ?? null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock },
  history: rows.map((r) => ({ kind: 'integrated', via: 'oauth', scheduled: false, ...r })) });
const grokApp = { app: { app: 'Grok', authorized_at: clock - 9000, last_tool_call: clock - 30 } };

test('설정 순서 · 그록·제미나이는 앱 연결의 ieum_checkin 기록으로 다음 단계가 켜진다', async () => {
  for (const k of ['grok', 'gemini']) {
    const at = async (...rows) => (await room({ agents: { [k]: { ...grokApp, activity: log(...rows) } } })).flow(k);
    assert.deepEqual(states(await at()), { connect: 'done', message: 'now', test: 'wait', schedule: 'wait', confirm: 'wait' }, k);
    // 첫 조회 → 시험 완료. 예약은 선택이라 건너뛸 수 있고, 조회 도착이 지금 할 일이 된다.
    let m = await at({ at: clock - 50 });
    assert.deepEqual(states(m), { connect: 'done', message: 'done', test: 'done', schedule: 'option', confirm: 'now' }, k);
    assert.match(m.steps[2].label, /^최근 앱 연결 조회 .+ 도착$/);
    assert.match(m.steps[3].label, /선택/);
    assert.equal(m.total, 4);
    // 예약 없이 한 번 더 조회해도 끝난다.
    m = await at({ at: clock - 50 }, { at: clock - 900 });
    assert.equal(m.complete, true, k);
    assert.equal(m.done, 4);
    // 설정 대화 안에서 연달아 부른 조회는 두 번째 조회로 세지 않는다.
    assert.equal((await at({ at: clock - 50 }, { at: clock - 60 })).complete, false);
    // 예약으로 조회하면 예약 단계까지 완료.
    m = await at({ at: clock - 50, scheduled: true }, { at: clock - 86400 });
    assert.deepEqual([m.complete, m.done, m.total], [true, 5, 5]);
    // 예약이 26시간 넘게 멈추면 조치 필요. 그 뒤 직접 조회했으면 멈춘 것이 아니다.
    assert.equal(states(await at({ at: clock - 27 * 3600, scheduled: true }, { at: clock - 51 * 3600, scheduled: true })).confirm, 'bad');
    assert.equal((await at({ at: clock - 60 }, { at: clock - 27 * 3600, scheduled: true })).complete, true);
    // PC 도구의 키 조회(via=mcp)는 앱 설정의 근거가 아니다.
    assert.equal(states(await at({ at: clock - 50, via: 'mcp' })).message, 'now');
  }
  // ② 자동 실행 배지도 같은 기록을 본다.
  const f = await room({ agents: { grok: { ...grokApp, activity: log({ at: clock - 50 }) } } });
  const card = f.html().slice(f.html().indexOf('id="ac-agent-grok"')).split('</article>')[0];
  assert.match(card, /<b>자동 실행<\/b><span class="ac-badge ac-good">앱에서 확인함</);
});

test('설정 순서 · 메시지를 복사하면 도착 확인이 켜지고, 한 시간 넘게 오지 않으면 메시지 단계로 돌아온다', async () => {
  const f = await room({ agents: { grok: { ...grokApp } } });
  await f.open('grok');
  await f.ctx.click({ dataset: { action: 'clip', target: 'ops-flow-grok-msg' }, setAttribute() {} });
  let m = f.flow('grok');
  assert.deepEqual(states(m), { connect: 'done', message: 'sent', test: 'now', schedule: 'wait', confirm: 'wait' });
  assert.match(m.steps[1].label, /^복사함 · /);
  assert.equal(m.steps[2].label, '도착 기다리는 중');
  assert.equal(m.done, 1); // 복사는 완료가 아니다
  const html = f.node('#ops-flow-grok').outerHTML;
  assert.match(html, /data-step="message"><details data-panel="flow-grok-message" >/);
  assert.match(html, /data-step="test"><details data-panel="flow-grok-test" open>\s*<summary aria-current="step">/);
  assert.match(html, /지금 3단계/);
  assert.match(f.toasts.at(-1), /그록/);
  f.setNow(clock + 3700);
  await f.ctx.automationCenter.refresh();
  assert.equal(states(f.flow('grok')).message, 'now');
});

test('설정 순서 · 듀엣은 시험 문구를 복사하면 API 트리거 단계가 켜진다', async () => {
  const f = await room({ agents: { duet: { oauth: { authorized_at: clock - 100, last_tool_call: clock - 90, refresh_available: true } } } });
  await f.ctx.click({ dataset: { action: 'clip', target: 'ops-flow-duet-routine' }, setAttribute() {} });
  assert.deepEqual(states(f.flow('duet')), { connect: 'done', routine: 'sent', trigger: 'now', test: 'wait', work: 'wait' });
});

test('설정 순서 · 앱 예약을 확인했다고 누르면 첫 예약 조회를 기다리는 단계로 넘어간다', async () => {
  const f = await room({ agents: { pickle: { connected: true, last_seen: clock - 30 } }, rest: { pickle: { native: { last_test: clock - 60, last_poll: null, polls: 0 } } } });
  assert.match(await f.open('pickle'), /data-value="flow-checked" data-role="pickle"/);
  await f.click('flow-checked', { role: 'pickle' });
  const m = f.flow('pickle');
  assert.deepEqual(states(m), { connect: 'done', message: 'done', test: 'done', schedule: 'sent', confirm: 'now' });
  assert.equal(m.steps.at(-1).label, '첫 예약 조회 기다리는 중');
});

test('설정 순서 · 세부 설정을 펼쳐 둔 동안에도 새 기록이 오면 그 단계가 켜진다', async () => {
  const f = await room({ agents: { grok: { ...grokApp } } });
  await f.open('grok');
  // 브라우저는 펼친 채 그려진 칸에도 toggle을 보낸다. 끝난 단계가 그 기록 때문에 열려 있으면 안 된다.
  f.toggle('flow-grok-message', true);
  f.agents.find((a) => a.role === 'grok').activity = log({ at: clock - 5 });
  await f.ctx.automationCenter.refresh(true);
  const html = f.node('#ops-flow-grok').outerHTML;
  const open = [...html.matchAll(/<li class="ops-flow-step (\w+)" data-step="(\w+)"><details data-panel="[\w-]+" ?(open)?>/g)].filter((x) => x[3]).map((x) => x[2] + ':' + x[1]);
  assert.deepEqual(open, ['confirm:now']);
  assert.match(html, /data-step="schedule"[\s\S]*?선택/);
});

test('연결 감시 · 앱 연결(/mcp)이 새로 승인되거나 호출되면 화면을 다시 그린다', () => {
  const app = read('ui/app.js');
  assert.match(app.slice(app.indexOf('async function watchConnections')).split('JSON.stringify(data.agents')[0].slice(0, 1200), /\ba\.app\b/);
});
