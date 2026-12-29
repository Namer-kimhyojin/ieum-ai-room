// ‘조치 필요’ 띠의 단추, 비서 부르기, 업무함의 연결 한 줄. 고칠 일마다 단추 하나, 결과는 다시 읽은 기록으로만 말한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const read = (p) => readFileSync(p, 'utf8');
const prompts = JSON.parse(read('ui/prompts.json')), guide = JSON.parse(read('shared/guide.json'));
const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const T = 1_766_000_000, day = 86400;
const src = (site) => [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + (site ? ',PERSONAL_INSTALL=true' : '') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" };',
  'const autonomy = { panel: () => "", async enter() {}, reset() {}, redraw() {}, duetControls: () => "", openDuet() { opened.push("duet"); }, click(b) { opened.push(b.dataset.auto); }, openedBy() {}, async openKey() { opened.push("key"); }, policy: () => rules.policy };',
  read('ui/qr.js'), read('ui/easy.js'), read('ui/automation.js'), 'globalThis.automationCenter = automationCenter;', read('ui/connection-check.js'), read('ui/care.js'), read('ui/app.js'),
].join('\n;\n');
const settle = () => new Promise((r) => setTimeout(r, 5));

// 여섯 비서가 모두 앱으로 잘 이어진 협업실
const joined = (agents, rest) => {
  Object.assign(agents[0], { connected: true, last_seen: T - 3000 });
  agents[1].oauth = { authorized_at: T - 9000, last_tool_call: T - 8000 };
  for (const i of [2, 3, 4, 5]) agents[i].app = { app: '앱', authorized_at: T - 9000, last_tool_call: T - 8000 };
  rest[0].native.last_poll = T - 3000;
};
async function room({ hash = '#operations', site = false, setup = null, phone = false, share = null, log = [], duet = {}, runners = null, devices = [], policy = null, cycle = null, state = {}, dotsLog = null } = {}) {
  const agents = roles.map((role) => ({ role, connected: false,
    monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
    activity: { last_integrated: null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: T }, history: [] } }));
  const rest = roles.map((role) => ({ role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: 0, revision: null, issued_at: null, expires_at: null, app: null, stale: [],
    last_test: null, last_poll: null, previous_poll: null, last_ready: null, native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null }, connect_ready: !site }));
  setup?.(agents, rest);
  const f = { agents, rest, devices, runners, cycle, log, dotsLog, cloud: null, items: [], now: T, down: false, calls: [], toasts: [], opened: [], reply: {}, refuse: {}, nodes: new Map(), listeners: {}, timers: [], later: [], active: null,
    duet: { ready: true, connected: true, enabled: true, last_attempt: T - 600, last_outcome: 'accepted', ...duet }, rules: { policy } };
  const node = (id) => {
    if (!f.nodes.has(id)) f.nodes.set(id, { innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '', textContent: '',
      addEventListener() {}, removeAttribute() {}, setAttribute() {}, closest: () => null, focus() { f.active = this; }, scrollIntoView() {}, showModal() { this.open = true; }, close() { this.open = false; }, querySelector: () => null, select() {} });
    return f.nodes.get(id);
  };
  const ctx = {
    crypto, TextEncoder, URL, URLSearchParams, Response, location: new URL('/room' + hash, 'https://example.test'), opened: f.opened, rules: f.rules,
    navigator: { userAgent: phone ? 'Android Mobile' : 'Windows NT 10.0', clipboard: { async writeText() {} }, ...(share ? { share } : {}) },
    document: { querySelector: (s) => (s.includes(':focus') ? null : node(s)), querySelectorAll: () => [], getElementById: (id) => node('#' + id), get activeElement() { return f.active; },
      addEventListener(type, fn) { (f.listeners[type] ||= []).push(fn); }, createElement: () => ({ select() {}, setSelectionRange() {}, remove() {} }), body: { append() {} }, execCommand: () => true },
    getSelection: () => ({ selectAllChildren() {}, toString: () => '' }), window: { addEventListener() {} }, setInterval(fn) { f.timers.push(fn); }, clearTimeout() {}, setTimeout(fn, ms) { f.later.push([fn, ms]); return f.later.length; },
    localStorage: { getItem: () => null, setItem() {} },
    fetch: async (url, options) => {
      if (String(url).includes('/.well-known/')) return Response.json({}, { status: 404 });
      if (url === '/api/state') return Response.json({ role: 'owner', jobs: [], agents, compose_workspace: 'a', ...state });
      const body = JSON.parse(options.body), path = url.slice(5);
      f.calls.push({ path, ...body });
      if (f.refuse[path]) return Response.json({ error: f.refuse[path] }, { status: 409 });
      if (f.reply[path]) { const out = await f.reply[path](body); if (out) return Response.json(out); }
      if (path === 'automation' && f.down) return Response.json({ error: '잠시 뒤' }, { status: 503 });
      if (path === 'automation' && body.action === 'route_probe') return Response.json({ now: f.now, ready: true, enabled: true, test: null });
      if (path === 'automation') return Response.json({ agents, now: f.now, items: f.items, rest, preferred: { duet: f.duet }, cycle: f.cycle, ...(f.cloud ? { dots_cloud: f.cloud } : {}) });
      if (path === 'autorun') return Response.json({ roles: { duet: { mode: 'routine', available: true, enabled: true, log: f.log }, ...(f.dotsLog ? { dots: { mode: 'cloud', available: true, enabled: true, log: f.dotsLog } } : {}) }, runners: f.runners });
      if (path === 'devices') return Response.json({ devices: f.devices });
      if (path === 'connections') return Response.json({ agents });
      if (path === 'start') return Response.json({ role: body.role, ticket: 't'.repeat(43), until: f.now + 900 });
      return Response.json({ ok: true });
    },
  };
  f.ctx = ctx;
  await runInContext(src(site), createContext(ctx));
  ctx.toast = (t) => f.toasts.push(t);
  await settle();
  f.click = async (value, data = {}) => { await ctx.automationCenter.click({ dataset: { value, ...data }, setAttribute() {}, closest: () => null }); await settle(); };
  f.page = () => ctx.automationCenter.page();
  f.easy = () => /<section class="easy[\s\S]*?<\/section>/.exec(f.page())?.[0] || '';
  f.step = () => /<h3[^>]*>([^<]*)/.exec(f.easy())?.[1];
  f.band = () => /<(section|details) class="ops-issues[\s\S]*?<\/\1>/.exec(f.page())?.[0] || '';
  // 띠의 한 줄. 예) line(f, 'duet:autorun')
  f.lines = () => [...f.band().matchAll(/<li data-issue="([^"]+)" data-row="([^"]+)"[^>]*>([\s\S]*?)<\/li>/g)].map(([, issue, row, html]) => ({ issue, row, html, title: />([^<]*)<\/b>/.exec(html)[1],
    buttons: [...html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)].map(([, at, text]) => ({ text: text.replace(/<[^>]+>/g, '').trim(), main: /class="primary"/.test(at),
      data: Object.fromEntries([...at.matchAll(/ data-([a-z-]+)="([^"]*)"/g)].map((m) => [m[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase()), m[2]])) })) }));
  f.line = (issue, n = 0) => f.lines().filter((x) => x.issue === issue)[n];
  // 그 줄의 단추를 화면에 있는 값 그대로 누른다
  f.press = async (issue, text, n = 0) => {
    const b = f.line(issue, n)?.buttons.find((x) => x.text === text);
    assert.ok(b, issue + ' 줄에 ‘' + text + '’ 단추가 있음: ' + f.band());
    await f.click(b.data.value, b.data);
  };
  f.refresh = async () => { for (const fn of f.timers) await fn(); await settle(); await ctx.automationCenter.refresh(); await settle(); };
  f.sent = (path, action) => f.calls.filter((c) => c.path === path && (!action || c.action === action));
  f.done = () => /<ul class="ops-did"[\s\S]*?<\/ul>/.exec(f.band())?.[0] || '';
  f.run = (code) => runInContext(code, ctx);
  return f;
}
const failed = (detail = '루틴 응답 없음(15초) · 1건', outcome = 'timeout', at = T - 60) => ({ at, outcome, detail });
const noTurn = (at = T - 30) => ({ at, outcome: 'skipped', detail: '부를 듀엣 차례가 없습니다. 이미 부른 건은 다시 부르지 않습니다.' });
const staleKey = (more = {}) => ({ kind: 'rest', retired_at: T - 7200, retired_by: 'issue', seen: T - 3600, ...more });
const pc = (host, ids, seen, id = 'a') => ({ device: id.repeat(32), host, roles: ids, cli: {}, version: '0.12.0', last_seen: seen, first_seen: seen, paused: false, status: Object.fromEntries(ids.map((k) => [k, { state: 'ok', text: '' }])), runs: [], commands: [] });
const lanes = (pick) => Object.fromEntries(roles.map((k) => [k, { runner: pick[k] || null, server: { ok: k === 'duet' }, pc_interval: 300, pc_intervals: [300] }]));

// ── ⑥ 비서 부르기 ──
test('부르기 · 누르기 전에 사용량을 알리고, 누르기 전 방문은 세지 않는다. 실제로 온 뒤에만 왔다고 한다', async () => {
  for (const k of ['pickle', 'duet']) {
    const f = await room({ setup: joined, phone: true, share: async () => {} });
    f.agents[0].last_seen = T + 30; f.agents[1].oauth.last_tool_call = T + 30; f.now = T + 50;
    await f.click('easy-fix', { role: k, fix: 'wake' });
    assert.match(f.easy(), /그 앱의 사용량을 조금 씁니다[\s\S]*id="easy-msg/, k + ' 보내는 단추보다 먼저 알린다');
    assert.equal(f.easy().split('class="primary"').length + f.easy().split('class="easy-link primary"').length, 3, '진한 단추는 하나');
    await f.refresh();
    assert.doesNotMatch(f.easy(), /왔습니다/, k);
    if (k === 'pickle') f.agents[0].last_seen = T + 60; else f.agents[1].oauth.last_tool_call = T + 60;
    f.now = T + 70;
    await f.refresh();
    assert.match(f.easy(), new RegExp(k === 'pickle' ? '피클이 왔습니다' : '듀엣이 왔습니다'));
  }
});

test('부르기 · 시험만 들어왔으면 왔다고만 하고 예약이 된다고 하지 않는다', async () => {
  const f = await room({ phone: true, setup: (agents, rest) => { joined(agents, rest); rest[0].app = { revision: 'a', issued_at: T - 9000, last_test: T - 8000, last_poll: null, grace: null, polls: 0 }; } });
  await f.click('easy-fix', { role: 'pickle', fix: 'wake' });
  f.rest[0].app.last_test = T + 20; f.now = T + 30;
  await f.refresh();
  assert.match(f.easy(), /피클이 왔습니다/);
  assert.match(f.easy(), /예약이 도는지는 다음 예약 시각이 지나야 알 수 있습니다/);
  assert.doesNotMatch(f.easy(), /예약이 (?:됩니다|돕니다|돌아갑니다)|연결이 끝났습니다/);
});

test('부르기 · 보낼 글에 키가 없고, 키를 쓰는 앱에는 키 자리만 적는다', async () => {
  for (const k of roles) for (const what of ['wake', 'wakeKey']) {
    const t = prompts[k][what];
    if (what === 'wakeKey' && !['pickle', 'muse'].includes(k)) { assert.equal(t, undefined, k); continue; }
    assert.ok(t && t.length < 700, k + ' ' + what);
    assert.doesNotMatch(t, /irp_|sk-|ieum_[a-f0-9]{20}|\/poll/, '키도, 예약으로 세는 주소도 넣지 않는다');
    assert.match(t, /예약은 (?:새로 )?만들거나 바꾸지 마세요/);
    if (what === 'wakeKey') assert.match(t, new RegExp('/api/v1/' + k + '/check[\\s\\S]*\\[보안 설정에 저장한 키\\]'));
  }
  // 브라우저로 쓰는 피클과 키로 쓰는 피클에게 보내는 글이 다르다
  const by = async (setup) => { const f = await room({ phone: true, share: async () => {}, setup }); await f.click('easy-fix', { role: 'pickle', fix: 'wake' }); return /id="easy-msg" hidden>([\s\S]*?)<\/span>/.exec(f.easy())[1]; };
  assert.match(await by(joined), /전용 브라우저/);
  const keyed = await by((agents, rest) => { rest[0].app = { revision: 'a', issued_at: T - 9000, last_test: null, last_poll: T - 200, grace: null, polls: 3 }; });
  assert.match(keyed, /\[보안 설정에 저장한 키\]/);
});

test('부르기 글 · 피클에게 작성이나 제출을 시키지 않는다', () => {
  for (const t of [prompts.pickle.wake, prompts.pickle.wakeKey]) {
    assert.match(t, /지시·독려·넘기기만/);
    assert.match(t, /다른 비서의 글을 대신 쓰지 마세요/);
    assert.doesNotMatch(t, /작성해|제출해|써 주세요|발언해|투표해|올려 주세요/);
  }
});

test('업무함 · 피클 부르기는 피클이 멈춘 줄에만 있고, 연결하지 않았으면 연결 화면을 연다', async () => {
  const item = (id, kind, who = ['duet']) => ({ id, title: '안내문', kind, roles: who, since: 1, days: 5 });
  const f = await room({ hash: '#jobs', setup: joined, state: { care: [item(1, 'report', ['pickle']), item(2, 'waiting'), item(3, 'review', ['owner'])] } });
  const html = f.run('careBand()'), rows = html.split('<li ').slice(1);
  assert.match(rows[0], /<a class="todo-go" href="#connect-pickle-wake"[^>]*>피클 부르기<\/a>/);
  for (const r of rows.slice(1)) assert.doesNotMatch(r, /피클 부르기/);
  const open = async (setup) => { const g = await room({ setup, hash: '#connect-pickle-wake' }); await settle(); return g.easy(); };
  assert.match(await open(joined), /id="easy-title">피클 부르기</);
  assert.match(await open(null), /id="easy-title">피클 연결하기</);
  // 60일 쉬어 끊긴 피클도 불러서는 오지 못한다
  assert.match(await open((agents) => { agents[0].idle_at = T - 61 * day; }), /id="easy-title">피클 연결하기</);
});

test('부르기 · 다녀가면 할 일은 없어지지만, 예약 조회가 들어올 때까지 다음 예약 때 확인한다고 남긴다', async () => {
  const late = (agents, rest) => { joined(agents, rest); agents[0].last_seen = T - 40 * 3600; rest[0].native.last_poll = T - 40 * 3600; };
  const f = await room({ setup: late });
  assert.deepEqual(f.line('pickle:tracking').buttons.map((b) => [b.text, b.main]), [['피클 부르기', true]]);
  assert.doesNotMatch(f.line('pickle:tracking').html, /다녀감/);
  f.agents[0].last_seen = T + 20; f.now = T + 30;
  await f.refresh();
  assert.equal(f.line('pickle:tracking'), undefined);
  assert.match(f.band(), /피클 · [^<]*<\/b><small>방금 다녀감 · 다음 예약 때 확인합니다/);
  f.rest[0].native.last_poll = T + 40; f.now = T + 50;
  await f.refresh();
  assert.equal(f.line('pickle:tracking'), undefined);
  assert.doesNotMatch(f.band(), /다녀감/);
});

// ── ⑦ 띠의 단추 ──
test('띠 · 고칠 일마다 진한 단추가 하나고, 설명은 한 줄이다', async () => {
  const f = await room({ policy: { enabled: false }, duet: { enabled: false }, cycle: { at: T - 60, failed: 2 }, devices: [pc('OLD', ['grok'], T - 5 * day)],
    setup: (agents, rest) => {
      joined(agents, rest);
      agents[0].pair = { ticket: 't'.repeat(43), until: T + 500, waiting: true };
      agents[2].app = { app: '뮤즈', authorized_at: T - 99 * day, last_tool_call: T - 9 * day, access_expired: true, refresh_available: false };
      agents[5].app.authorized_at = T - 85 * day;
      rest[3].stale = [staleKey({ retired_by: 'lost' })];
      Object.assign(agents[4].monitor, { interval_minutes: 1440, external_confirmed: true, configured_at: T - 9 * day });
      agents[4].monitor.overdue = true;
    } });
  f.items = [{ type: 'job', kind: 'manual', id: 3, title: 'x', actors: ['muse'], status: 'blocked', updated: T - 5 }];
  await f.refresh();
  const lines = f.lines();
  for (const x of lines) {
    assert.equal(x.buttons.filter((b) => b.main).length, 1, x.issue + ' ' + x.html);
    assert.doesNotMatch(x.html, /고치기</, x.issue);
    assert.ok((x.html.match(/<small/g) || []).length <= 1, x.issue);
  }
  const main = Object.fromEntries(lines.map((x) => [x.issue, x.buttons.find((b) => b.main).text]));
  assert.doesNotMatch(f.line('muse:access').html, /커넥터|\/mcp|단계/, '고치는 단추가 있으면 앱 설정 설명을 읽게 하지 않는다');
  assert.equal(main['pickle:approval'], '번호 적고 승인');
  assert.equal(main['muse:access'], '뮤즈 다시 연결');
  assert.equal(main['dots:key'], '새 키로 바꾸기');
  assert.equal(main['duet:policy'], '자율 협업 켜기');
  assert.equal(main['site:cycle'], '다시 점검');
  assert.equal(main['site:pc'], '이 PC는 안 써요');
  assert.equal(main['site:delay'], '늦은 업무 보기');
  assert.equal(main['gemini:secondary'], '이 알림 끄기');
  assert.equal(new Set(lines.map((x) => x.row)).size, lines.length, '줄 이름이 겹치지 않는다');
});

test('띠 단추 · 하는 중 → 결과가 그 줄에 보이고, 줄이 사라져도 10분 동안 맨 위에 남는다. 연달아 눌러도 한 번만 보낸다', async () => {
  const f = await room({ setup: joined, log: [failed()] });
  assert.match(f.line('duet:autorun').html, /15초/);
  let go;
  f.reply.autorunnow = () => new Promise((r) => { go = () => { f.now = T + 5; f.log = [{ at: T + 4, outcome: 'ok', detail: '루틴 호출 접수 · 1건' }, ...f.log]; r({ ok: true, run: f.log[0] }); }; });
  const first = f.press('duet:autorun', '지금 불러 보기');
  await settle();
  assert.match(f.line('duet:autorun').html, /role="status"[^>]*>하는 중</);
  await f.press('duet:autorun', '지금 불러 보기');
  assert.equal(f.sent('autorunnow').length, 1);
  go(); await first; await settle();
  assert.equal(f.line('duet:autorun'), undefined);
  assert.match(f.done(), /방금 한 일[\s\S]*듀엣 ·[\s\S]*됐습니다 · Claude가 호출을 받았습니다/);
  assert.match(f.band(), /이상 없음/);
  f.now = T + 5 + 601;
  await f.refresh();
  assert.equal(f.done(), '');
});

test('띠 단추 · 답은 받았어도 다시 읽은 기록으로 확인하지 못했으면 됐다고 하지 않고, 확인되면 그때 말을 바꾼다', async () => {
  const f = await room({ setup: joined, log: [failed()] });
  f.reply.autorunnow = () => { f.down = true; return { ok: true, run: { at: T + 4, outcome: 'ok', detail: '루틴 호출 접수 · 1건' } }; };
  await f.press('duet:autorun', '지금 불러 보기');
  assert.match(f.line('duet:autorun').html, /보냈습니다 · 아직 확인되지 않음/);
  assert.doesNotMatch(f.band(), /됐습니다/);
  f.down = false; f.now = T + 60; f.log = [{ at: T + 4, outcome: 'ok', detail: '루틴 호출 접수 · 1건' }, ...f.log];
  await f.refresh();
  assert.match(f.done(), /됐습니다/);
  // Claude가 받았는지 모르는 답은 됐다고 하지 않는다
  const g = await room({ setup: joined, log: [failed()] });
  g.reply.autorunnow = () => { g.log = [{ at: T + 4, outcome: 'ok', detail: '루틴 호출 · 응답 확인 불가 · 1건' }, ...g.log]; g.now = T + 5; return { ok: true, run: g.log[0] }; };
  await g.press('duet:autorun', '지금 불러 보기');
  assert.match(g.band(), /보냈습니다 · 아직 확인되지 않음/);
  assert.doesNotMatch(g.band(), /됐습니다/);
});

test('띠 단추 · 서버가 거절하면 그 까닭을 그대로 보인다', async () => {
  const f = await room({ setup: joined, log: [failed()] });
  f.refuse.autorunnow = '듀엣 Claude 루틴이 등록되지 않아 지금 실행할 수 없습니다.';
  await f.press('duet:autorun', '지금 불러 보기');
  assert.match(f.line('duet:autorun').html, /듀엣 Claude 루틴이 등록되지 않아 지금 실행할 수 없습니다\./);
  assert.doesNotMatch(f.band(), /됐습니다|하는 중/);
});

test('띠 단추 · 초점이 띠 안에 있어도 결과를 다시 그리고 초점을 지킨다', async () => {
  const f = await room({ setup: joined, log: [failed()] });
  const band = f.ctx.document.querySelector('#ops-issues');
  band.outerHTML = f.band();
  let back = 0;
  const btn = { id: '', tagName: 'BUTTON', dataset: { ...f.line('duet:autorun').buttons[0].data }, getAttribute: () => 'x', closest: () => null, parentElement: null, focus() { back++; } };
  Object.assign(band, { contains: (el) => el === btn, querySelectorAll: () => [btn] });
  f.active = btn;
  f.reply.autorunnow = () => { f.now = T + 5; f.log = [failed('루틴 호출 실패 · Claude 서버 오류(503) · 1건', 'error', T + 4), ...f.log]; return { ok: true, run: f.log[0] }; };
  // 세부 설정을 연 채여도(통째로 다시 그리지 않는 때) 띠는 새로 그린다
  f.log = [failed('다른 까닭', 'error', T - 5)];
  await f.click('easy-pick', { role: 'grok' });
  f.active = btn;
  await f.ctx.automationCenter.refresh(true);
  await settle();
  assert.match(band.outerHTML, /다른 까닭/);
  assert.ok(back > 0, '보던 단추로 초점이 돌아온다');
  back = 0; f.active = btn;
  await f.press('duet:autorun', '지금 불러 보기');
  assert.match(f.band(), /Claude 서버 오류\(503\)/);
  assert.equal(f.active, f.nodes.get('#ops-did-now'), '누른 뒤에는 결과로 간다');
});

test('띠 단추 · 멈춘 키가 둘이거나 꺼진 PC가 둘이면 줄 이름이 다르고 결과가 섞이지 않는다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); rest[2].stale = [staleKey(), staleKey({ retired_by: 'lost', retired_at: T - 9000 }), staleKey({ kind: 'mcp' })]; },
    devices: [pc('집', ['grok'], T - 5 * day, 'a'), pc('회사', ['grok'], T - 5 * day, 'b')] });
  const keys = f.lines().filter((x) => x.issue === 'muse:key').map((x) => x.row);
  assert.equal(new Set(keys).size, 3);
  assert.ok(keys.some((x) => /rest:issue/.test(x)) && keys.some((x) => /rest:lost/.test(x)) && keys.some((x) => /mcp:issue/.test(x)), keys.join());
  await f.press('site:pc', '이 PC는 안 써요', 1);
  assert.equal(f.sent('devicecommand').length, 0, '확인 창에서 눌러야 보낸다');
  assert.match(f.nodes.get('#modal').innerHTML, /회사/);
  await f.click('device-confirm');
  assert.deepEqual(f.sent('devicecommand').map((c) => [c.device, c.type]), [['b'.repeat(32), 'disconnect']]);
  assert.match(f.line('site:pc', 1).html, /보냈습니다/);
  assert.doesNotMatch(f.line('site:pc', 0).html, /보냈습니다/);
});

test('듀엣 부르기 · 건너뜀은 오류를 지우지 않고, 차례가 없으면 시험 신호 보내기를 준다', async () => {
  const f = await room({ setup: joined, log: [noTurn(), failed()] });
  const x = f.line('duet:autorun');
  assert.ok(x, '건너뛴 기록이 맨 위여도 앞의 오류가 보인다');
  assert.deepEqual(x.buttons.map((b) => b.text), ['시험 신호 보내기']);
  assert.match(x.html, /남은 일이 없습니다/);
  await f.press('duet:autorun', '시험 신호 보내기');
  assert.deepEqual(f.sent('automation', 'route_probe').map((c) => [c.role, c.route, c.send]).at(-1), ['duet', 'tracking', true]);
  // 부르기를 눌렀더니 차례가 없었을 때도 같다
  const g = await room({ setup: joined, log: [failed()] });
  g.reply.autorunnow = () => { g.log = [noTurn(T + 4), ...g.log]; g.now = T + 5; return { ok: true, run: g.log[0] }; };
  await g.press('duet:autorun', '지금 불러 보기');
  assert.deepEqual(g.line('duet:autorun').buttons.map((b) => b.text), ['시험 신호 보내기']);
  assert.doesNotMatch(g.band(), /됐습니다/);
  // 그 뒤 시험 신호를 Claude가 받았으면 앞의 오류는 지난 일이다
  g.duet = { ...g.duet, last_outcome: 'accepted', last_attempt: T + 40 }; g.now = T + 50;
  await g.refresh();
  assert.equal(g.line('duet:autorun'), undefined);
});

test('듀엣 부르기 · 열쇠를 거절했으면 Claude 열쇠 넣기를, 한 번의 실패는 한 줄로만', async () => {
  const f = await room({ setup: joined, duet: { last_outcome: 'http_401' }, log: [failed('루틴 호출 실패 · 토큰 거부(401) · 루틴 토큰 확인 · 1건', 'error')] });
  const mine = f.lines().filter((x) => x.issue.startsWith('duet:'));
  assert.equal(mine.length, 1, f.band());
  assert.deepEqual(mine[0].buttons.map((b) => b.text), ['Claude 열쇠 넣기']);
  assert.doesNotMatch(mine[0].html, /토큰|불러 보면/, '같은 것을 다른 이름으로 부르지 않고, 없는 단추를 말하지 않는다');
  await f.press(mine[0].issue, 'Claude 열쇠 넣기');
  assert.deepEqual(f.opened, ['key', 'duet'], '열쇠 넣는 창으로 바로 가고, 창이 열리지 않으면 듀엣 호출 설정을 보인다');
  assert.equal(f.sent('autorunnow').length, 0);
});

test('다시 점검 · 실패가 1건이라도 있으면 됐다고 하지 않고, 0건일 때만 이상 없음이다', async () => {
  const f = await room({ setup: joined, cycle: { at: T - 60, failed: 2 } });
  f.reply.autonomy = () => { f.now = T + 5; f.cycle = { at: T + 4, failed: 1 }; return { ok: false, failed: 1, at: T + 4 }; };
  await f.press('site:cycle', '다시 점검');
  assert.deepEqual(f.sent('autonomy').map((c) => c.action), ['run']);
  assert.match(f.line('site:cycle').html, /1건이 아직 안 됩니다/);
  assert.doesNotMatch(f.band(), /됐습니다|이상 없음/);
  f.reply.autonomy = () => { f.now = T + 15; f.cycle = { at: T + 14, failed: 0 }; return { ok: true, failed: 0, at: T + 14 }; };
  await f.press('site:cycle', '다시 점검');
  assert.match(f.done(), /이상 없음/);
});

test('자율 협업 켜기 · 함께 켜질 것을 먼저 알리고, 정해 둔 설정은 그대로 보낸다', async () => {
  const policy = { enabled: false, compile: true, documents: false, escalate: false, auto_finalize: true, delay: 60, job_maker: 'dots', debate_maker: 'pickle' };
  const f = await room({ setup: joined, policy, duet: { enabled: false } });
  assert.match(f.line('duet:policy').html, /함께 켜집니다: 결과 모으기, 이음이 대신 보고</);
  f.reply.autonomy = (b) => { if (b.action === 'overview') return { policy }; f.duet.enabled = true; f.now = T + 5; return { ok: true }; };
  await f.press('duet:policy', '자율 협업 켜기');
  assert.deepEqual(JSON.parse(JSON.stringify(f.sent('autonomy', 'policy'))), [{ path: 'autonomy', action: 'policy', policy: { ...policy, enabled: true }, confirm: true }]);
  assert.match(f.done(), /됐습니다 · 자율 협업을 켰습니다/);
  // 지금 설정을 아직 읽지 못했으면 바로 켜지 않고 설정을 연다
  const g = await room({ setup: joined, duet: { enabled: false } });
  assert.deepEqual(g.line('duet:policy').buttons.map((b) => [b.text, b.data.action]), [['운영 설정 열기', 'opssettings']]);
});

test('옛 키 · 새 키가 정한 간격 넘게 잘 들어오면 줄을 내리고, 그 전에는 지켜보기만 한다', async () => {
  const app = { revision: 'n'.repeat(40), issued_at: T - 3 * day, last_test: null, last_poll: null, grace: null, polls: 0, expires_at: T + 50 * day };
  const see = async (key, seen) => (await room({ setup: (agents, rest) => { joined(agents, rest); rest[0].app = { ...app, ...key }; rest[0].stale = [staleKey({ retired_at: T - 3 * day, seen })]; } }));
  // 피클의 예약은 하루 한 번(여유까지 26시간)
  const gone = await see({ last_poll: T - 60 }, T - 60 - 27 * 3600);
  assert.equal(gone.line('pickle:key'), undefined);
  assert.match(gone.band(), /이상 없음/);
  assert.doesNotMatch(gone.band(), /지켜보는 중/);
  for (const key of [{ last_poll: T - 60 }, { last_test: T - 60 }]) {
    const watch = await see(key, T - 3600);
    assert.equal(watch.line('pickle:key'), undefined, '건수로 세지 않는다');
    assert.match(watch.band(), /data-count="0"[\s\S]*피클[\s\S]*지켜보는 중 · 다음 예약 때 저절로 확인합니다/);
    assert.doesNotMatch(watch.band(), /조치 필요 \d+건/);
  }
  // 새 키가 들어온 뒤에 옛 키가 또 왔으면 고칠 일이다
  assert.ok((await see({ last_poll: T - 3600 }, T - 60)).line('pickle:key'));
});

test('알림 끄기 · 정해 둔 간격은 남는다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); Object.assign(agents[4].monitor, { interval_minutes: 1440, external_confirmed: true, configured_at: T - 9 * day, overdue: true }); } });
  f.reply.monitor = (b) => { Object.assign(f.agents[4].monitor, { external_confirmed: b.external_confirmed, interval_minutes: b.interval_minutes }); f.now = T + 5; return { ok: true }; };
  await f.press('gemini:secondary', '이 알림 끄기');
  assert.deepEqual(f.sent('monitor').map(({ path, ...b }) => b), [{ role: 'gemini', interval_minutes: 1440, external_confirmed: false }]);
  assert.match(f.done(), /알림을 껐습니다 · 하루 한 번 간격은 그대로입니다/);
});

test('앱이 맡게 하기 · 앱이 연결되지 않았으면 보이지 않고, 누르면 그 비서만 바꾼다', async () => {
  const off = [pc('집', ['muse', 'grok'], T - 2000)];
  const none = await room({ devices: off, runners: lanes({ muse: 'pc', grok: 'pc' }), setup: (agents, rest) => { rest[2].revision = 'p'; rest[2].last_poll = T - 2000; } });
  assert.doesNotMatch(none.band(), /앱이 맡게 하기/);
  assert.ok(none.lines().some((x) => x.buttons.some((b) => b.main && b.text === '컴퓨터에서 할 일 보기')));
  const f = await room({ devices: off, runners: lanes({ muse: 'pc', grok: 'pc' }), setup: (agents, rest) => { joined(agents, rest); delete agents[5].app; } });
  const line = f.lines().find((x) => x.buttons.some((b) => b.text === '앱이 맡게 하기'));
  assert.deepEqual(line.buttons.map((b) => [b.text, b.main]), [['앱이 맡게 하기', true], ['컴퓨터에서 할 일 보기', false]]);
  f.reply.runnerset = (b) => { f.runners[b.role].runner = b.runner; f.now = T + 5; return { ok: true }; };
  await f.press(line.issue, '앱이 맡게 하기');
  assert.deepEqual(f.sent('runnerset').map((c) => [c.role, c.runner]), [['muse', 'app']], '앱이 연결된 비서만');
  assert.match(f.band(), /됐습니다 · 이제 앱이 맡습니다/);
});

test('띠 · 끊기와 새 키는 누르지 않으면 요청을 보내지 않는다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); rest[0].stale = [staleKey()]; }, devices: [pc('집', ['grok'], T - 5 * day)], log: [failed()], cycle: { at: T - 60, failed: 1 }, policy: { enabled: false }, duet: { enabled: false } });
  await f.refresh();
  await f.ctx.automationCenter.refresh(true);
  await f.press('pickle:key', '피클 고치기');
  await f.click('easy-home');
  await f.press('site:pc', '이 PC는 안 써요');
  await f.click('device-confirm-no');
  for (const path of ['rest', 'devicecommand', 'devicedelete', 'runnerset', 'autorunnow', 'autonomy', 'monitor', 'start']) assert.equal(f.sent(path).length, 0, path);
});

test('ChatGPT Sites · 되지 않는 새 키와 부르기 대신 피클 고치기를 준다', async () => {
  const f = await room({ site: true, setup: (agents, rest) => { joined(agents, rest); rest[0].stale = [staleKey()]; agents[0].last_seen = T - 40 * 3600; rest[0].native.last_poll = T - 40 * 3600; } });
  // 단추 이름은 열리는 화면의 이름과 같다
  for (const row of ['pickle:key', 'pickle:tracking']) {
    assert.deepEqual(f.line(row).buttons.map((b) => b.text), ['피클 고치기'], row);
    await f.press(row, '피클 고치기');
    assert.match(f.easy(), /id="easy-title">피클 고치기<[\s\S]*피클에게 고치기 부탁하기/, row);
    await f.click('easy-home');
  }
  assert.doesNotMatch(f.band(), /5분마다 저절로|공개로 바꾸세요/);
});

// ── 업무함 한 줄과 60일 쉬어 끊긴 피클 ──
test('업무함 · 60일 쉰 피클만 있으면 ‘비서를 먼저 연결하세요’가 나오지 않고 다시 연결을 준다', async () => {
  const idle = (agents) => { agents[0].idle_at = T - 61 * day; };
  const f = await room({ hash: '#jobs', setup: idle });
  const html = f.run('todoBand()');
  assert.doesNotMatch(html, /비서를 먼저 연결하세요/);
  assert.match(html, /피클이 60일 쉬어 끊겼습니다[\s\S]*<a class="todo-go" href="#connect-pickle"[^>]*>피클 다시 연결</);
  assert.match((await room({ hash: '#jobs' })).run('todoBand()'), /비서를 먼저 연결하세요/, '아무도 연결한 적 없으면 그대로');
  // 비서 연결 화면에도 같은 말로 한 줄
  const ops = await room({ setup: idle });
  assert.match(ops.line('pickle:access').html, /60일 쉬어 끊겼습니다/);
  assert.deepEqual(ops.line('pickle:access').buttons.map((b) => b.text), ['피클 다시 연결']);
  assert.doesNotMatch(ops.band(), /연결한 비서가 아직 없습니다|이상 없음/);
  // 그 뒤 다른 길로 잘 쓰면 알리지 않는다
  assert.doesNotMatch((await room({ hash: '#jobs', setup: (agents, rest) => { idle(agents); agents[0].app = { app: '피클', authorized_at: T - 100, last_tool_call: T - 50 }; } })).run('todoBand()'), /60일/);
});

test('업무함 · 번호를 기다리는 피클과 끊긴 비서를 급한 순서로 두 줄까지 보이고, 누르면 그 단계가 열린다', async () => {
  const ended = { app: '앱', authorized_at: T - 99 * day, last_tool_call: T - 9 * day, access_expired: true, refresh_available: false };
  const setup = (agents, rest) => { joined(agents, rest); agents[1].oauth = ended; agents[2].app = ended; agents[0].pair = { ticket: 't'.repeat(43), until: T + 5e8, waiting: true }; };
  const f = await room({ hash: '#jobs', setup });
  const html = f.run('todoBand()');
  assert.deepEqual([...html.matchAll(/<b>([^<]*)<\/b>[\s\S]*?href="([^"]+)"[^>]*>([^<]*)</g)].map((m) => m.slice(1)), [
    ['피클이 번호를 기다립니다', '#connect-pickle', '번호 적고 승인'], ['듀엣이 끊겼습니다', '#connect-duet', '듀엣 다시 연결'], ['그 밖에 1명 더', '#operations', '비서 연결 보기']]);
  const g = await room({ hash: '#connect-pickle', setup });
  await settle();
  assert.match(g.easy(), /id="pair-mark-pickle"/);
  // 꺼 둔 비서와 잘 되는 비서는 말하지 않는다
  const off = await room({ hash: '#jobs', state: { role_off: ['duet'] }, setup: (agents, rest) => { joined(agents, rest); agents[1].oauth = ended; } });
  assert.equal(off.run('todoBand()'), '');
});

test('띠 · 곧 끝나는 연결의 다시 연결은 지금까지의 연결을 세지 않고 첫 단계부터 시작한다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); agents[4].app.authorized_at = T - 85 * day; agents[1].oauth.authorized_at = T - 30 * day; agents[1].oauth.last_tool_call = T - 24 * day; } });
  assert.deepEqual(f.line('duet:idle').buttons.map((b) => [b.text, b.main]), [['듀엣 부르기', true], ['보안 열기', false]]);
  assert.match(f.line('duet:idle').html, /class="flat" data-sec="open"[^>]*>보안 열기</);
  await f.press('gemini:renew', '제미나이 다시 연결');
  // 앱 목록에 이음이 이미 있으므로 주소를 또 넣게 하지 않는다
  assert.match(f.easy(), /id="easy-title">제미나이 다시 연결<[\s\S]*주소를 또 넣지 마세요/);
  assert.doesNotMatch(f.easy(), /끝났습니다/);
});

// ── 검토하며 눌러 본 막다른 길 ──
test('이 PC는 안 써요 · 끊은 PC가 목록에 남아 같은 줄이 되돌아오지 않는다. 지우지 못했으면 됐다고 하지 않는다', async () => {
  const f = await room({ setup: joined, devices: [pc('옛 노트북', ['grok'], T - 5 * day)] });
  // 서버는 꺼진 PC를 끊어도 목록에서 빼지 않는다(worker/devices.js). 지우는 요청을 받아야 빠진다
  f.reply.devicedelete = ({ device }) => { f.devices = f.devices.filter((d) => d.device !== device); f.now = T + 5; return { ok: true }; };
  await f.press('site:pc', '이 PC는 안 써요');
  // 어느 PC의 것인지 모르는 키는 서버가 끊지 않는다. 다 멈춘다거나 들어올 때 끊긴다고 약속하지 않는다
  assert.match(f.nodes.get('#modal').innerHTML, /목록에서도 지웁니다[^<]*남은 키가 있으면[^<]*다시 나타납니다/);
  await f.click('device-confirm');
  assert.deepEqual(f.calls.filter((c) => /^device(command|delete)$/.test(c.path)).map((c) => [c.path, c.type]), [['devicecommand', 'disconnect'], ['devicedelete', undefined]], '끊기를 먼저 청하고 지운다');
  assert.equal(f.line('site:pc'), undefined);
  assert.match(f.done(), /됐습니다 · 목록에서 지웠습니다 · 남은 키는 보안 화면에서 확인하세요/);
  // 끊기를 거절당했으면 지우지도 않는다
  const g = await room({ setup: joined, devices: [pc('옛 노트북', ['grok'], T - 5 * day)] });
  g.refuse.devicecommand = '이 PC에서 실행 중인 역할이 아닙니다.';
  await g.press('site:pc', '이 PC는 안 써요');
  await g.click('device-confirm');
  assert.equal(g.sent('devicedelete').length, 0);
  assert.match(g.line('site:pc').html, /이 PC에서 실행 중인 역할이 아닙니다/);
  // ChatGPT Sites에는 5분 점검이 없어(docs/reference/installation.md) 꺼진 PC를 10분 뒤에 끊어 줄 것이 없다
  const s = await room({ site: true, setup: joined, devices: [pc('옛 노트북', ['grok'], T - 5 * day)] });
  await s.press('site:pc', '이 PC는 안 써요');
  assert.doesNotMatch(s.nodes.get('#modal').innerHTML, /10분 뒤/);
  assert.match(s.nodes.get('#modal').innerHTML, /꺼져 있으면 다시 켜져 이음에 들어올 때 끊습니다/);
  // PC 목록의 ‘연결 해제’는 예전 그대로 끊기만 한다
  const h = await room({ setup: joined, devices: [pc('집', ['grok'], T - 60)] });
  await h.click('device-ask', { device: 'a'.repeat(32), type: 'disconnect' });
  assert.doesNotMatch(h.nodes.get('#modal').innerHTML, /목록에서도 지웁니다/);
  await h.click('device-confirm');
  assert.equal(h.sent('devicedelete').length, 0);
});

test('자율 협업 켜기 · 다른 기기에서 바꾼 설정을 되돌리지 않고, 함께 켜질 것이 달라졌으면 켜지 않고 다시 묻는다', async () => {
  const seen = { enabled: false, compile: true, documents: false, escalate: false, auto_finalize: false, delay: 60, job_maker: 'dots', debate_maker: 'pickle' };
  const f = await room({ setup: joined, policy: seen, duet: { enabled: false } });
  const serve = (policy) => (b) => { if (b.action === 'overview') { f.rules.policy = policy; return { policy }; } f.duet.enabled = b.policy.enabled; f.now = T + 5; return { ok: true }; };
  // 그사이 휴대폰에서 담당과 대기 시간을 바꿨다
  f.reply.autonomy = serve({ ...seen, delay: 120, job_maker: 'muse', auto_finalize: true });
  await f.press('duet:policy', '자율 협업 켜기');
  assert.equal(f.sent('autonomy', 'policy').length, 0, '적어 두지 않은 것(대신 보고)을 함께 켜지 않는다');
  assert.match(f.line('duet:policy').html, /함께 켜집니다: [^<]*대신 보고[\s\S]*함께 켜질 것이 바뀌었습니다/);
  await f.press('duet:policy', '자율 협업 켜기');
  assert.deepEqual(JSON.parse(JSON.stringify(f.sent('autonomy', 'policy').map((c) => c.policy))), [{ ...seen, delay: 120, job_maker: 'muse', auto_finalize: true, enabled: true }]);
  assert.match(f.done(), /됐습니다 · 자율 협업을 켰습니다/);
});

test('듀엣 부르기 · 이번 부르기의 답을 모르면, 조금 앞의 다른 접수 기록으로 됐다고 하지 않는다', async () => {
  const f = await room({ setup: joined, log: [failed()] });
  // 서버의 답에는 시각이 없다(worker/autorun.js). 화면을 읽은 뒤 누르기 전에 5분 점검이 먼저 불렀다
  f.reply.autorunnow = () => {
    f.log = [{ at: T + 50, outcome: 'ok', detail: '루틴 호출 · 응답 확인 불가 · 1건' }, { at: T + 20, outcome: 'ok', detail: '루틴 호출 접수 · 1건' }, ...f.log]; f.now = T + 55;
    f.duet = { ...f.duet, last_outcome: 'http_200_unverified', last_attempt: T + 50 };
    return { ok: true, run: { outcome: 'ok', detail: '루틴 호출 · 응답 확인 불가 · 1건' } };
  };
  await f.press('duet:autorun', '지금 불러 보기');
  assert.match(f.band(), /보냈습니다 · 아직 확인되지 않음/);
  assert.doesNotMatch(f.band(), /됐습니다/);
  // 그 뒤 같은 요청을 보러 온 기록이 생기면 된 것이다
  f.duet = { ...f.duet, last_outcome: 'http_200_seen' }; f.now = T + 90;
  await f.refresh();
  assert.match(f.done(), /됐습니다/);
});

test('듀엣 부르기 · 차례가 없던 것이 지난 일이면 다시 불러 보기를 주고, 시험 신호도 사용량을 쓴다고 먼저 알린다', async () => {
  // 한 시간 전에는 차례가 없었지만, 그 뒤 새 차례를 부르다 실패했다. 이때 시험 신호는 서버가 거절한다(밀린 일이 있음)
  const f = await room({ setup: joined, log: [noTurn(T - 3600)], duet: { last_outcome: 'http_500', last_attempt: T - 60 } });
  assert.deepEqual(f.line('duet:tracking').buttons.map((b) => b.text), ['지금 불러 보기']);
  assert.doesNotMatch(f.line('duet:tracking').html, /부를 차례가 없습니다/);
  const g = await room({ setup: joined, log: [noTurn(T - 30)], duet: { last_outcome: 'http_500', last_attempt: T - 60 } });
  assert.deepEqual(g.line('duet:tracking').buttons.map((b) => b.text), ['시험 신호 보내기']);
  assert.match(g.line('duet:tracking').html, /남은 일이 없습니다[^<]*사용량을 씁니다/);
});

test('새 열쇠 저장 · 저장한 뒤에는 앞의 거절을 다시 꺼내지 않는다. 예: 부를 일이 없어 저장만 한 때', async () => {
  const saved = { at: T - 30, outcome: 'skipped', detail: '새 열쇠를 저장했습니다. 아직 부르지 않았습니다.' };
  for (const detail of ['루틴 호출 실패 · 토큰 거부(401) · 루틴 토큰 확인 · 1건', '루틴 호출 실패 · 열쇠 거절(401) · 새 열쇠를 넣으세요 · 1건']) {
    const f = await room({ setup: joined, duet: { last_outcome: null }, log: [failed(detail, 'error')] });
    assert.deepEqual(f.line('duet:autorun').buttons.map((b) => b.text), ['Claude 열쇠 넣기']);
    f.log = [saved, ...f.log];
    await f.refresh();
    assert.deepEqual(f.lines().filter((x) => x.issue.startsWith('duet:')), []);
  }
});

test('Claude 열쇠 넣기 · 다른 기기에서 이미 바꿨으면 아무 일도 없는 단추가 되지 않고 줄이 내려간다', async () => {
  const f = await room({ setup: joined, duet: { last_outcome: 'http_401' } });
  f.duet = { ...f.duet, last_outcome: 'accepted', last_attempt: T + 5 }; f.now = T + 10;
  await f.press('duet:tracking', 'Claude 열쇠 넣기'); // 먼저 다시 읽어 보니 이미 바뀌었다
  assert.equal(f.line('duet:tracking'), undefined);
  assert.ok(f.toasts.some((t) => /이미 새 열쇠/.test(t)), f.toasts.join());
  assert.deepEqual(f.opened, [], '열쇠를 또 넣게 하지 않는다');
});

test('부르기 · PC가 켜져 있다는 것만으로 앱이 다녀갔다고 하지 않는다', async () => {
  const off = pc('집', ['pickle'], T - 60);
  off.status.pickle.state = 'paused';
  const f = await room({ devices: [off], runners: lanes({ pickle: 'app' }), setup: (agents, rest) => { joined(agents, rest); agents[0].last_seen = T - 40 * 3600; rest[0].native.last_poll = T - 40 * 3600; } });
  assert.ok(f.line('pickle:tracking'), f.band());
  assert.doesNotMatch(f.line('pickle:tracking').html, /다녀감/);
});

test('부르기 · 일시정지 중이면 보내기 전에 까닭을 말하고, 끝없이 기다리게 하지 않는다', async () => {
  for (const phone of [true, false]) {
    const f = await room({ phone, share: async () => {}, setup: joined });
    f.run('globalThis.pauseState = () => ({ since: 1 })');
    await f.click('easy-fix', { role: 'pickle', fix: 'wake' });
    assert.match(f.easy(), /일시정지 중이라 불러도 일하지 않습니다[\s\S]*data-pause="resume"[^>]*>지금 다시 시작</, '휴대폰 ' + phone);
    assert.doesNotMatch(f.easy(), /들어오면 저절로 끝납니다/);
    assert.doesNotMatch(f.easy(), /id="easy-msg-share"|class="to-phone/, '다시 시작하기 전에는 보내게 하지 않는다');
    f.run('globalThis.pauseState = () => null');
    await f.refresh();
    assert.match(f.easy(), phone ? /id="easy-msg-share"/ : /class="to-phone/);
  }
});

test('업무함 · ChatGPT Sites에서는 부르기 대신 실제로 열리는 화면 이름을 적는다', async () => {
  const care = [{ id: 1, title: '안내문', kind: 'report', roles: ['pickle'], since: 1, days: 5 }];
  const f = await room({ hash: '#jobs', site: true, setup: joined, state: { care } });
  assert.match(f.run('careBand()'), /href="#connect-pickle-wake"[^>]*>피클 고치기</);
  assert.doesNotMatch(f.run('careBand()'), /피클 부르기/);
});

test('띠 · 휴대폰에서 ‘다시 연결’을 두 번 눌러도 연결 글은 한 번만 만든다', async () => {
  const f = await room({ phone: true, share: async () => {}, setup: (agents) => { agents[0].idle_at = T - 61 * day; } });
  const { data } = f.line('pickle:access').buttons[0];
  await Promise.all([f.click(data.value, data), f.click(data.value, data)]);
  assert.equal(f.sent('start').length, 1, '두 번째 글이 첫 번째 글을 못 쓰게 한다');
  assert.match(f.easy(), /id="easy-title">피클 연결하기</);
});

test('닷츠 서버 실행 · 남은 요청이 없으면 실패 줄을 내리고, 저장한 것이 없으면 됐다고 하지 않는다', async () => {
  const cloud = { enabled: true, available: true, last_ok: false, last_run: T - 3600, last_check: T - 3600, last_result: '실패 · 시간 초과', runs: 3, models: ['m'], model: 'm' };
  const start = async () => {
    const f = await room({ setup: joined, runners: { ...lanes({ dots: 'server' }), dots: { runner: 'server', server: { ok: true }, pc_interval: 300, pc_intervals: [300], server_interval: 300 } }, dotsLog: [failed('실패 · 시간 초과', 'error', T - 3600)] });
    f.cloud = cloud; await f.refresh();
    return f;
  };
  const f = await start();
  assert.equal(f.lines().filter((x) => x.issue.startsWith('dots:')).length, 1, f.band());
  f.reply.autorunnow = () => { f.now = T + 5; f.cloud = { ...cloud, last_check: T + 4 }; f.dotsLog = [{ at: T + 4, outcome: 'skipped', detail: '처리할 닷츠 요청이 없습니다.' }, ...f.dotsLog]; return { ok: true, run: { outcome: 'skipped', detail: '처리할 닷츠 요청이 없습니다.' } }; };
  await f.press('dots:tracking', '지금 다시 해 보기');
  assert.equal(f.lines().filter((x) => x.issue.startsWith('dots:')).length, 0, '더 할 것이 없는 줄이 남지 않는다: ' + f.band());
  assert.match(f.done(), /처리할 닷츠 요청이 없습니다/);
  assert.doesNotMatch(f.done(), /됐습니다/);
  const g = await start();
  g.reply.autorunnow = () => { g.now = T + 5; g.cloud = { ...cloud, last_ok: true, last_run: T + 4, last_check: T + 4, last_result: '저장 없음 · 도구 3회' }; g.dotsLog = [{ at: T + 4, outcome: 'ok', detail: '저장 없음 · 도구 3회' }, ...g.dotsLog]; return { ok: true, run: { outcome: 'ok', detail: '저장 없음 · 도구 3회' } }; };
  await g.press('dots:tracking', '지금 다시 해 보기');
  assert.doesNotMatch(g.band(), /됐습니다/);
  assert.match(g.done(), /저장한 결과는 없습니다/);
});

test('앱이 맡게 하기 · 어느 비서를 바꿨는지 이름을 적는다', async () => {
  const f = await room({ devices: [pc('집', ['muse', 'grok'], T - 2000)], runners: lanes({ muse: 'pc', grok: 'pc' }), setup: (agents, rest) => { joined(agents, rest); delete agents[5].app; } });
  const line = f.lines().find((x) => x.buttons.some((b) => b.text === '앱이 맡게 하기'));
  f.reply.runnerset = (b) => { f.runners[b.role].runner = b.runner; f.now = T + 5; return { ok: true }; };
  await f.press(line.issue, '앱이 맡게 하기');
  assert.match(f.band(), /이제 앱이 맡습니다 · 뮤즈/);
});

// ── 검토에서 나온 어긋난 단추와 되풀이되는 줄 ──
const texts = (f, issue, n = 0) => f.line(issue, n)?.buttons.map((b) => b.text);
const late = (agents, rest) => { joined(agents, rest); agents[0].last_seen = T - 40 * 3600; rest[0].native.last_poll = T - 40 * 3600; };

test('띠 · 아래에서 하고 있는 일은 같은 줄과 단추를 또 보이지 않고, 그만두면 다시 나온다', async () => {
  const ended = { app: '앱', authorized_at: T - 99 * day, last_tool_call: T - 9 * day, access_expired: true, refresh_available: false };
  const f = await room({ setup: (agents, rest) => { late(agents, rest); agents[2].app = { ...ended }; } });
  await f.press('pickle:tracking', '피클 부르기');
  assert.equal(f.line('pickle:tracking'), undefined, '부르는 중');
  assert.ok(f.line('muse:access'), '다른 비서의 줄은 그대로');
  await f.click('easy-home');
  assert.ok(f.line('pickle:tracking'));
  await f.press('muse:access', '뮤즈 다시 연결');
  assert.equal(f.line('muse:access'), undefined, '다시 연결하는 중');
  assert.ok(f.line('pickle:tracking'));
});

test('띠 · 늦은 비서가 방금 다녀갔으면 할 일로 세지 않고 다음 예약 때 확인한다고만 한다', async () => {
  const f = await room({ setup: late });
  f.agents[0].last_seen = T + 20; f.now = T + 30;
  await f.refresh();
  assert.equal(f.line('pickle:tracking')?.buttons.length ?? 0, 0);
  assert.match(f.band(), /data-count="0"[\s\S]*피클[\s\S]*방금 다녀감 · 다음 예약 때 확인합니다/);
  assert.doesNotMatch(f.band(), /조치 필요 \d+건|이상 없음/);
});

test('듀엣 · 답이 없던 일이 아직 남아 있으면 서버가 거절할 시험 신호 대신 듀엣 부르기를 준다', async () => {
  const item = { type: 'job', kind: 'manual', id: 3, title: 'x', actors: ['duet'], automatic: 1, status: 'ready', updated: T - 5 };
  for (const log of [[noTurn(), failed()], [failed()]]) {
    const f = await room({ setup: joined, log });
    f.items = [item];
    await f.refresh();
    assert.deepEqual(texts(f, 'duet:autorun'), ['듀엣 부르기']);
    await f.press('duet:autorun', '듀엣 부르기');
    assert.equal(f.step(), '듀엣 부르기');
    assert.equal(f.sent('automation', 'route_probe').length, 0);
  }
  // 남은 일이 없을 때만 시험 신호
  const g = await room({ setup: joined, log: [noTurn(), failed()] });
  g.items = [{ ...item, actors: ['muse'] }, { ...item, status: 'closed' }];
  await g.refresh();
  assert.deepEqual(texts(g, 'duet:autorun'), ['시험 신호 보내기']);
});

test('띠 · 연결 키 바꾸기는 키 만드는 창을 바로 연다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); rest[4].stale = [staleKey({ kind: 'mcp', retired_by: 'off' })]; } });
  const b = f.line('gemini:key').buttons[0];
  assert.deepEqual([b.text, b.data.action, b.data.value], ['연결 키 바꾸기', 'issuekey', 'gemini']);
  await f.ctx.click({ dataset: b.data });
  assert.match(f.nodes.get('#modal').innerHTML, /제미나이 연결 키 바꾸기[\s\S]*앱으로 연결돼 있으면 키가 필요 없습니다[\s\S]*data-action="newkey"/);
  // 앱 연결이 없는 비서에게는 그 말을 하지 않는다
  const g = await room();
  await g.ctx.click({ dataset: { action: 'issuekey', value: 'gemini' } });
  assert.doesNotMatch(g.nodes.get('#modal').innerHTML, /키가 필요 없습니다/);
});

test('띠 · PC가 꺼졌으면 설치가 아니라 켜고 확인할 세 가지를 그 줄 아래에 보인다', async () => {
  for (const site of [false, true]) {
    const f = await room({ site, devices: [pc('집', ['grok'], T - 2000)], runners: lanes({ grok: 'pc' }), setup: (agents, rest) => { rest[5].revision = 'p'; rest[5].last_poll = T - 2000; } });
    const mine = f.lines().filter((x) => x.issue === 'site:pc' || x.issue.startsWith('grok:'));
    assert.equal(mine.length, 1, '같은 까닭은 한 줄: ' + f.band());
    assert.equal(mine[0].issue, 'site:pc');
    assert.match(mine[0].html, /그록/);
    await f.press('site:pc', '컴퓨터에서 할 일 보기');
    assert.match(f.band(), /집 컴퓨터를 켜세요[\s\S]*오른쪽 아래[\s\S]*이음 PC 연결 도구를 여세요[\s\S]*>도구가 없어요</);
    // 이름이 ‘…컴퓨터’로 끝나면 컴퓨터를 두 번 말하지 않는다
    const g = await room({ site, devices: [pc('우리집 컴퓨터', ['grok'], T - 2000)], runners: lanes({ grok: 'pc' }), setup: (agents, rest) => { rest[5].revision = 'p'; rest[5].last_poll = T - 2000; } });
    await g.press('site:pc', '컴퓨터에서 할 일 보기');
    assert.match(g.band(), /<li>우리집 컴퓨터를 켜세요</);
    assert.doesNotMatch(f.page(), /data-panel="ops-way-pc" id="ops-way-pc" open|id="ops-way-pc" open/, '설치 칸으로 데려가지 않는다');
  }
});

test('띠 · 컴퓨터의 로그인이 풀렸으면 연결하는 단계가 아니라 로그인할 곳을 보인다', async () => {
  const bad = pc('집', ['grok'], T - 60);
  bad.cli = { grok: 'claude' };
  bad.status.grok = { state: 'error', text: "Claude Code 로그인 필요" };
  const f = await room({ devices: [bad], runners: lanes({ grok: 'pc' }), setup: (agents, rest) => { rest[5].revision = 'p'; rest[5].last_poll = T - 60; } });
  const mine = f.lines().filter((x) => x.issue.startsWith('grok:'));
  assert.equal(mine.length, 1, f.band());
  await f.press(mine[0].issue, '컴퓨터에서 할 일 보기');
  assert.match(f.band(), /집[\s\S]*‘로그인’을 누르고 Claude에 다시 로그인하세요/);
  assert.doesNotMatch(f.band(), /도구가 없어요/);
  assert.equal(f.step(), undefined, '연결 단계를 열지 않는다');
});

test('띠 · 번호 적고 승인은 업무함과 같은 카드를 연다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); agents[0].pair = { ticket: 't'.repeat(43), until: T + 500, waiting: true }; } });
  await f.press('pickle:approval', '번호 적고 승인');
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  assert.equal(f.page().split('id="pair-mark-pickle"').length, 2, '번호 칸은 하나');
  assert.doesNotMatch(f.page(), /ops-more is-one/, '자세한 설정을 열지 않는다');
});

test('띠 · 꺼 둔 키로 들어오는 뮤즈에는 두 가지로만 묻는다', async () => {
  const f = await room({ setup: (agents, rest) => { joined(agents, rest); rest[2].stale = [staleKey({ retired_by: 'off' })]; } });
  assert.deepEqual(texts(f, 'muse:key'), ['계속 쓸래요', '이제 안 써요']);
  await f.press('muse:key', '이제 안 써요');
  assert.match(f.line('muse:key').html, /뮤즈 앱에서 이음 예약을 지우세요/);
  assert.equal(f.sent('rest').length, 0);
  await f.press('muse:key', '계속 쓸래요');
  assert.equal(f.step(), '새 조회 키 만들기');
});

test('띠 · 연결이 끝난 비서에는 다시 연결 한 줄만 남긴다', async () => {
  const idle = await room({ setup: (agents, rest) => { late(agents, rest); Object.assign(agents[0], { connected: false, last_seen: null, idle_at: T - 61 * day }); } });
  assert.deepEqual(idle.lines().filter((x) => x.issue.startsWith('pickle:')).map((x) => x.issue), ['pickle:access'], idle.band());
  const ended = await room({ setup: (agents, rest) => { joined(agents, rest); agents[5].app = { app: 'Grok', authorized_at: T - 50 * day, last_tool_call: T - 35 * day, access_expired: true, refresh_available: false }; } });
  assert.deepEqual(ended.lines().filter((x) => x.issue.startsWith('grok:')).map((x) => [x.issue, x.buttons.map((b) => b.text).join()]), [['grok:access', '그록 다시 연결']]);
  assert.match(ended.line('grok:access').title, /그록 · 끊겼습니다/);
  assert.match(ended.easy(), /id="easy-pick-grok"[\s\S]*?끊겼습니다/, '목록도 같은 말');
});

test('띠 단추 · 끝나면 초점이 방금 한 일의 결과로 간다', async () => {
  const f = await room({ setup: joined, log: [failed()] });
  f.reply.autorunnow = () => { f.now = T + 5; f.log = [{ at: T + 4, outcome: 'ok', detail: '루틴 호출 접수 · 1건' }, ...f.log]; return { ok: true, run: f.log[0] }; };
  await f.press('duet:autorun', '지금 불러 보기');
  assert.match(f.done(), /id="ops-did-now"/);
  assert.equal(f.active, f.nodes.get('#ops-did-now'));
});

test('띠 · 쉬운 말로 적는다', async () => {
  const f = await room({ setup: joined, duet: { last_outcome: 'timeout' } });
  assert.match(f.line('duet:tracking').html, /듀엣을 부르지 못했습니다[\s\S]*Claude가 답하지 않았습니다/);
  assert.doesNotMatch(f.band(), /네트워크 응답|트리거|접수 확인|중복 호출/);
  const g = await room({ setup: joined, duet: { last_outcome: 'http_500' }, log: [noTurn(T - 30)] });
  assert.doesNotMatch(g.band(), /부를 차례가 없/, '남은 일이 없다는 말과 겹치지 않는다');
  const s = await room({ setup: (agents, rest) => { joined(agents, rest); Object.assign(agents[4].monitor, { interval_minutes: 1440, external_confirmed: true, configured_at: T - 9 * day, overdue: true }); } });
  assert.match(s.line('gemini:secondary').html, /하루 한 번 확인이 늦었습니다/);
  const site = await room({ site: true, setup: late });
  assert.match(site.line('pickle:tracking').html, /정한 시간에 오지 않았습니다\. 피클 고치기를 누르세요/);
});
