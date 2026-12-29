// 비서 연결하기: 비서 하나를 고르면 할 일이 하나씩 나오고, 이음에 남은 실제 기록으로 저절로 넘어간다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext, runInNewContext } from 'node:vm';

const read = (p) => readFileSync(p, 'utf8');
const guide = JSON.parse(read('shared/guide.json')), prompts = JSON.parse(read('ui/prompts.json'));
const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const src = (site, access) => [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + (site ? ',PERSONAL_INSTALL=true' : '') + (access ? ',ACCESS_LOGIN=true' : '') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "", openDuet() {} }; const composer = { suspend: () => false, reset() {} }; const office = { enter() {}, page: () => "", reset() {} };',
  read('ui/qr.js'), read('ui/easy.js'), read('ui/automation.js'), 'globalThis.automationCenter = automationCenter;', read('ui/connection-check.js'), read('ui/app.js'),
].join('\n;\n');
const clock = 100_000;
const newKey = 'irp_' + 'f'.repeat(40);

async function room({ saved = null, site = false, hash = '#operations', peek = null, ua = 'Windows NT 10.0', devices = [], runners = null, down = false, late = null, duetLog = [], setup = null, access = false, now = clock, share = null, lost = false, out = false, store = new Map(), tab = new Map() } = {}) {
  const agents = roles.map((role) => ({ role, connected: false,
    monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
    activity: { last_integrated: null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history: [] } }));
  const guideCommand = site ? "$env:IEUM_ORIGIN='https://example.test'; irm 'https://guide.example/connect.txt' | iex" : undefined;
  const rest = roles.map((role) => ({ role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: 0, revision: null, issued_at: null, expires_at: null,
    last_test: null, last_poll: null, previous_poll: null, last_ready: null, native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null },
    connect_ready: !site, connect_guide: guideCommand }));
  setup?.(agents, rest);
  const f = { agents, rest, down, out, runners, calls: [], devices, events: { ready: true, active: 0 }, now, copyOk: true, copied: [], nodes: new Map(), listeners: {}, timers: [], later: [], lost, mark: '482915', focused: '', clip: [], clipOk: true, cancel: false, cut: [], scrolled: [] };
  const node = (id) => {
    if (!f.nodes.has(id)) f.nodes.set(id, { innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '', textContent: '',
      addEventListener() {}, removeAttribute() {}, setAttribute() {}, closest: () => null, focus() { f.focused = id; }, scrollIntoView() { f.scrolled.push(id); }, showModal() { this.open = true; }, close() { this.open = false; },
      // 창에서 찾는 것은 앱 조회 키 칸 하나뿐이다
      querySelector(s) { return id === '#modal' && s === '[data-rest-key]' && this.innerHTML.includes('data-rest-key') ? node('#bridge-key') : null; }, select() {} });
    return f.nodes.get(id);
  };
  const ctx = {
    crypto, TextEncoder, URL, URLSearchParams, Response, location: new URL('/room' + hash, 'https://example.test'),
    navigator: { userAgent: ua, clipboard: { async writeText(t) { if (!f.clipOk) throw Error('blocked'); f.clip.push(t); }, async readText() { return f.clip.at(-1) || ''; } }, ...(share ? { share } : {}) },
    document: { querySelector: (s) => (s.includes(':focus') ? null : node(s)), querySelectorAll: () => [], getElementById: (id) => node('#' + id),
      addEventListener(type, fn) { (f.listeners[type] ||= []).push(fn); },
      createElement: () => ({ value: '', select() {}, setSelectionRange() {}, remove() {} }), body: { append(el) { f.box = el; } },
      execCommand: (what) => { if (what === 'copy' && f.copyOk) f.copied.push(f.box.value); return f.copyOk; } },
    getSelection: () => ({ selectAllChildren() {}, toString: () => '' }), window: { addEventListener() {} }, setInterval(fn) { f.timers.push(fn); }, clearTimeout() {}, setTimeout(fn, ms) { f.later.push([fn, ms]); return f.later.length; },
    fetch: async (url, options) => {
      if (String(url).includes('/.well-known/')) return Response.json({}, { status: 404 });
      // 로그인이 풀리면 협업실의 모든 답이 401이다
      if (f.out) return Response.json({ error: '로그인하세요.' }, { status: 401 });
      if (url === '/api/state') return Response.json({ role: 'owner', jobs: [], agents, compose_workspace: 'a' });
      const body = JSON.parse(options.body);
      f.calls.push({ path: url, ...body });
      if (late === url) await new Promise(() => {});
      if (f.cut.includes(url)) throw TypeError('Failed to fetch'); // 인터넷이 끊김
      if (url === '/api/automation' && f.down) return Response.json({ error: '잠시 뒤' }, { status: 503 });
      if (url === '/api/automation') return Response.json({ agents, now: f.now, items: [], rest, preferred: { duet: {} } });
      if (url === '/api/autorun') return Response.json({ roles: { duet: { log: duetLog }, dots: { mode: 'none', events: f.events } }, runners: f.runners });
      if (url === '/api/runnerset') return Response.json({ ok: true });
      if (url === '/api/roleswitch') { f.off([]); return Response.json({ off: [] }); }
      if (url === '/api/devices') return f.devices ? Response.json({ devices: f.devices }) : Response.json({ error: '잠시 뒤' }, { status: 503 });
      if (url === '/api/connections') return f.lost ? Response.json({ error: '잠시 뒤' }, { status: 503 }) : Response.json({ agents });
      // 비서 브라우저 연결 요청(worker/index.js managePair). 시작은 늘 새 표로 바꾸고, 승인하면 만료 시각이 승인한 때부터 60일이 된다
      const asker = agents.find((a) => a.role === body.role);
      if (url === '/api/start') { asker.pair = { ticket: 't' + f.calls.length + 'k'.repeat(41), until: f.now + 900, waiting: false }; return Response.json({ role: body.role, ticket: asker.pair.ticket, until: asker.pair.until }); }
      if (url === '/api/deny') { asker.pair = null; return Response.json({ ok: true }); }
      if (url === '/api/approve') {
        if (!asker.pair) return Response.json({ error: '요청이 만료되었거나 이미 처리됐습니다.' }, { status: 409 });
        if (body.mark !== f.mark) return Response.json({ error: '확인 번호가 다릅니다.' }, { status: 409 });
        Object.assign(asker, { pair: null, connected: true, last_seen: null, browser_expires: f.now + 60 * 86400, browser_approved: f.now });
        return Response.json({ ok: true });
      }
      // 앱에 넣는 조회 키(worker/rest-poll.js restManage). 화면이 알던 판과 다르면 바꾸지 않는다
      if (url === '/api/rest') {
        const row = rest.find((r) => r.role === body.role);
        if (f.cancel) return Response.json({ error: 'stepup_required' }, { status: 403 });
        if ((row.app?.revision ?? null) !== body.revision) return Response.json({ error: '조회 키가 이미 변경되었습니다. 새로고침한 뒤 상태를 확인하세요.' }, { status: 409 });
        row.app = { revision: String(f.calls.length).padStart(40, 'b'), issued_at: f.now, last_test: null, last_poll: null, grace: null, polls: 0 };
        if (f.dropped) throw TypeError('Failed to fetch');
        return Response.json({ ok: true, token: newKey, revision: row.app.revision });
      }
      if (url === '/api/pairpeek') return Response.json(peek);
      if (url === '/api/pairconnect') return Response.json({ ok: true, roles: body.roles, mcp: body.mcp });
      throw Error('unexpected ' + url);
    },
  };
  // store·tab을 넘기면 같은 브라우저·같은 탭에서 새로 고친 것처럼 이어 쓴다
  const kept = store, shelf = (m) => ({ getItem: (key) => m.get(key) ?? null, setItem: (key, v) => { m.set(key, v); }, removeItem: (key) => { m.delete(key); } });
  if (saved) kept.set('ieum-easy', JSON.stringify(saved));
  Object.assign(ctx, { localStorage: shelf(kept), sessionStorage: shelf(tab) });
  f.ctx = ctx;
  f.saved = () => JSON.parse(kept.get('ieum-easy'));
  ctx.history = { replaceState: (a, b, to) => { f.url = to; ctx.location = new URL(to, 'https://example.test'); } };
  const ready = runInContext(src(site, access), createContext(ctx));
  if (!late) await ready; // late: 끝내 오지 않는 답은 기다리지 않는다
  await new Promise((r) => setTimeout(r, 15));
  f.click = async (value, data = {}) => { await ctx.automationCenter.click({ dataset: { value, ...data }, setAttribute() {} }); await new Promise((r) => setTimeout(r, 2)); };
  f.refresh = async () => { for (const fn of f.timers) await fn(); await new Promise((r) => setTimeout(r, 5)); await ctx.automationCenter.refresh(); };
  // 8초마다 저절로 하는 확인
  f.quiet = async () => { await ctx.automationCenter.refresh(true); await settle(); };
  f.link = async (to) => { ctx.location = new URL('/room' + to, 'https://example.test'); await ctx.automationCenter.enter(); await settle(); };
  // 보내기 단추를 누른다. 막았으면(앱을 열지 않음) true
  f.tap = async (id) => {
    const [, attrs] = new RegExp(`<(?:a|button)([^>]* id="${id}"[^>]*)>`).exec(f.easy()) || [];
    assert.ok(attrs, id + ' 단추가 화면에 있음');
    const dataset = Object.fromEntries([...attrs.matchAll(/ data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])), el = { id, dataset };
    el.textContent = />([^<]*)</.exec(f.easy().slice(f.easy().indexOf(attrs)))[1];
    let stopped = false;
    const event = { target: { closest: (s) => (s === '[data-send]' && dataset.send ? el : null) }, preventDefault() { stopped = true; } };
    for (const fn of f.listeners.click) fn(event);
    await new Promise((r) => setTimeout(r, 5));
    return stopped;
  };
  f.said = () => f.nodes.get('#notice')?.textContent || '';
  // ui/app.js가 받는 단추. 예) f.press('start', { value: 'pickle' })
  f.press = async (action, data = {}) => { await ctx.click({ dataset: { action, ...data } }); await settle(); };
  f.sent = (path) => f.calls.filter((c) => c.path === '/api/' + path);
  // 마지막으로 잡아 둔 저절로 읽기 차례를 돌린다. 예) 8초 뒤
  f.tick = async () => { const [fn, ms] = f.later.findLast(([, ms]) => ms >= 8000 && ms !== 20000); await fn(); await settle(); return ms; };
  f.run = (code) => runInContext(code, ctx);
  f.off = (list) => runInContext('state.role_off = ' + JSON.stringify(list), ctx);
  f.page = () => ctx.automationCenter.page();
  f.easy = () => /<section class="easy[\s\S]*?<\/section>/.exec(f.page())[0];
  f.step = () => /<h3[^>]*>([^<]*)/.exec(f.easy())?.[1];
  return f;
}
const qrSvg = runInNewContext(read('ui/qr.js') + ';qrSvg', { TextEncoder });
const keyed = (f, role, at) => { f.rest[roles.indexOf(role)].issued_at = at; };
const device = (role, state = 'ok') => ({ device: 'a'.repeat(32), host: 'HOME-PC', roles: [role], cli: { [role]: 'claude' }, version: '0.12.0', last_seen: clock, first_seen: clock, paused: false, status: { [role]: { state, text: '' } }, runs: [], commands: [] });

test('첫 화면 · 비서 여섯을 고르는 단추만 먼저 보이고, 자세한 설정은 접혀 있다', async () => {
  const f = await room(), html = f.page();
  for (const k of roles) assert.match(f.easy(), new RegExp(`id="easy-pick-${k}"[\\s\\S]*?${guide.easy.roles[k].app.replace(/[()]/g, '\\$&')}[\\s\\S]*?연결 전`));
  assert.match(html, /<details class="ops-more" data-panel="ops-more" >/);
  assert.ok(html.indexOf('ops-easy') < html.indexOf('ops-more'));
});

const row = (f, k) => new RegExp(`id="easy-pick-${k}"[\\s\\S]*?</li>`).exec(f.easy())?.[0].replaceAll('&nbsp;', ' ') || '';
test('첫 화면 · 여섯 비서의 지금 상태와 할 일 단추 하나가 먼저, 한꺼번에 연결은 그 아래 선택 사항', async () => {
  const f = await room();
  for (const k of roles) assert.match(row(f, k), /연결 전[\s\S]*class="easy-go[^"]*">연결하기</, k);
  // 가장 중요한 것처럼 보이던 띠는 목록 뒤로. 아직 연결하지 않은 비서가 있을 때만 보인다
  assert.ok(f.easy().indexOf('id="easy-pick-grok"') < f.easy().indexOf('id="easy-pick-all"'));
  assert.match(f.easy().slice(f.easy().indexOf('id="easy-pick-all"')), /선택/);
  f.devices = [{ ...device('pickle'), roles, cli: {}, status: Object.fromEntries(roles.map((k) => [k, { state: 'ok', text: '' }])) }];
  await f.refresh();
  assert.doesNotMatch(f.easy(), /easy-pick-all/);
  assert.match(f.easy(), /여섯 비서가 모두 연결돼 있습니다/);
});

test('첫 화면 · 연결된 비서는 언제 확인했는지, 문제가 있으면 무엇을 할지 쉬운 말로 적는다', async () => {
  const f = await room({ devices: [device('grok')] });
  f.agents[1].oauth = { authorized_at: clock - 9000, last_tool_call: clock - 8000, access_expired: true, refresh_available: false };
  f.agents[3].app = { app: 'ChatGPT', authorized_at: clock - 9000, last_tool_call: clock - 7300 };
  f.agents[3].activity.history = [{ kind: 'integrated', via: 'account', at: clock - 7300 }];
  await f.refresh();
  assert.match(row(f, 'grok'), /연결됨 · 방금 확인[\s\S]*>보기</);
  // 예약이 아직 없는 닷츠는 시각 대신 남은 일을 말한다
  assert.match(row(f, 'dots'), /연결됨 · 2단계 남음[\s\S]*>2단계 설정</);
  assert.match(row(f, 'duet'), /끊겼습니다[\s\S]*easy-go primary">다시 연결</);
  // 진한 단추는 문제가 있는 비서 하나에만
  assert.equal(f.easy().split('easy-go primary').length, 2);
  assert.match(f.easy(), /여섯 비서 중 2명이 연결돼 있습니다/);
});

test('첫 화면 · 꺼 둔 비서는 켜는 스위치만 보이고 연결 안 된 비서로 세지 않는다', async () => {
  const f = await room();
  f.off(['muse']);
  assert.match(row(f, 'muse'), /꺼 둠[\s\S]*data-roleswitch="muse"/);
  assert.doesNotMatch(row(f, 'muse'), /easy-go|data-value="easy-pick"/);
});

test('비서 하나의 자세한 설정 · 그 비서 것만 먼저 보이고, 지금 상태 → 이음에 연결 → 스스로 일하게 하기 → 기록과 고급 순서다', async () => {
  const f = await room({ hash: '#operations-duet' });
  await settle();
  const html = f.page(), at = (t) => { const i = html.indexOf(t); assert.ok(i >= 0, t); return i; };
  assert.match(html, /<div class="ops-first" hidden><section class="easy/, '여섯 비서 고르기는 숨긴다');
  assert.match(html, /<details class="ops-more is-one" data-panel="ops-more" open>/);
  assert.match(html, /data-value="toggle"[^>]*data-role="duet"[^>]*>[\s\S]{0,200}비서 모두 보기/);
  const detail = at('id="ac-detail-duet"'), part = html.slice(detail, html.indexOf('id="ac-detail-muse"'));
  ['지금 상태', 'id="ops-connection-duet"', '이음에 연결', 'id="ops-tracking-duet"', '스스로 일하게 하기', 'id="ops-flow-duet"', 'class="ops-choices"', '기록과 고급', 'id="ops-need-duet"', '정기 통합 조회']
    .reduce((from, t) => { const i = part.indexOf(t, from); assert.ok(i >= from, t); return i; }, 0);
  // 기록과 고급은 접혀 있다
  assert.match(part, /<details class="fold" data-panel="ops-needs-duet" >/);
  assert.match(part, /<details class="fold ops-fallback" data-panel="ops-fallback-duet" >/);
  // 닫으면 여섯 비서로 돌아가고 자세한 설정은 다시 접힌다
  await f.click('toggle', { role: 'duet' });
  assert.match(f.page(), /<div class="ops-first" ><section class="easy/);
  assert.match(f.page(), /<details class="ops-more" data-panel="ops-more" >/);
});

test('비서 하나의 자세한 설정 · 연결 순서를 하는 중이면 안내를 숨기지 않고, 실행 방식·PC 관리로 가면 모두 보기로 돌아간다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'grok' });
  await f.click('tracking', { role: 'duet' });
  assert.match(f.page(), /<div class="ops-first" ><section class="easy/);
  await f.click('easy-home');
  assert.doesNotMatch(f.page(), /ops-more is-one/, '고르는 화면으로 가면 열어 둔 비서를 닫는다');
  await f.click('toggle', { role: 'duet' });
  assert.match(f.page(), /ops-more is-one/);
  await f.click('pc-open', { role: 'duet' });
  assert.doesNotMatch(f.page(), /ops-more is-one/);
  assert.match(f.page(), /id="ops-way-pc" open>/);
});

test('안내 자료 · 비서마다 단계는 둘, 할 일은 셋까지이고 막혔을 때의 답이 있다', () => {
  const lists = [...roles.map((k) => guide.easy.roles[k].steps), guide.easy.roles.dots.site.steps, guide.easy.pc.steps];
  for (const steps of lists) {
    assert.equal(steps.length, 2);
    for (const s of steps) {
      assert.ok(s.do.length <= 3 && s.help.length, s.title);
      assert.ok(s.wait || s.next, s.title + ' · 다음으로 가는 길');
      for (const t of [...s.do, ...(s.share || [])]) assert.ok(t.length <= 75, t);
      assert.ok((s.share || []).length <= 3, s.title);
    }
  }
  for (const place of ['room', 'site']) for (const k of roles) assert.ok(guide.easy.order[place][k].every((w) => ['app', 'pc'].includes(w)));
  // 피클은 PC 도구를 기본으로 쓰지 않는다
  assert.equal(guide.easy.order.room.pickle[0], 'app');
  assert.equal(guide.easy.order.site.pickle[0], 'app');
});

test('앱 연결 · 고른 비서의 단계만 하나씩, 이음 기록이 오면 저절로 끝까지 간다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'grok' });
  assert.equal(f.step(), 'Grok에 이음 넣기');
  assert.match(f.easy(), /1 \/ 2/);
  assert.match(f.easy(), /id="easy-url" hidden>https:\/\/example\.test\/mcp</);
  assert.doesNotMatch(f.easy(), /그록에게 메시지 보내기/, '다음 단계는 아직 보이지 않음');
  f.agents[5].app = { app: 'Grok', authorized_at: clock, last_tool_call: null };
  await f.refresh();
  assert.equal(f.step(), '그록에게 메시지 보내기');
  assert.match(f.easy(), /id="easy-msg" hidden>이음 그록/);
  f.agents[5].activity.history = [{ kind: 'integrated', via: 'oauth', at: clock }];
  await f.refresh();
  assert.match(f.easy(), /그록 연결이 끝났습니다/);
  await f.click('easy-home');
  assert.match(f.easy(), /easy-pick ok" id="easy-pick-grok"/);
});

test('제미나이 · 되는 계정이 한정된 길은 첫 화면에 갈림길을 크게 보이고, 채팅에 붙여 넣지 말라고 알린다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'gemini' });
  const html = f.easy();
  assert.match(html, /class="easy-gate"[\s\S]*‘맞춤 앱\(\+ Custom\)’이 보이는 계정만[\s\S]*한국 계정이면 보이지 않습니다[\s\S]*id="easy-gate-way" data-way="pc"[^>]*>[^<]*컴퓨터에 설치해서 연결/);
  assert.ok(html.indexOf('class="easy-gate"') < html.indexOf('class="easy-do"'), '갈림길이 순서보다 위에 있다');
  assert.doesNotMatch(html, /class="easy-need"/, '같은 조건을 회색 준비물 줄로 또 적지 않는다');
  assert.match(html, /채팅 창에 붙여 넣으면 연결되지 않습니다/);
  assert.match(html, /채팅에 주소를 보냈더니 안 된대요/);
  // 갈림길 단추를 누르면 바로 컴퓨터로 연결하는 길로 간다
  await f.click('easy-way', { way: 'pc' });
  assert.equal(f.step(), '설치 파일 두 번 클릭하기');
  assert.doesNotMatch(f.easy(), /class="easy-gate"/, '다른 길에서는 갈림길을 보이지 않는다');
  // 계정 조건이 없는 비서에는 갈림길이 없다
  const g = await room();
  await g.click('easy-pick', { role: 'grok' });
  assert.doesNotMatch(g.easy(), /class="easy-gate"/);
});

test('이 컴퓨터 안 주소 · 협업실 주소가 127.0.0.1이면 AI 앱이 들어올 수 없는 주소라고 알린다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'gemini' });
  assert.doesNotMatch(f.easy(), /이 컴퓨터 안에서만 열립니다/, '인터넷에서 열리는 주소에서는 알리지 않는다');
  f.ctx.location = new URL('/room#operations', 'http://127.0.0.1:8816');
  await f.refresh();
  assert.match(f.easy(), /role="alert"[^>]*><b>이 협업실 주소는 이 컴퓨터 안에서만 열립니다<\/b><br>AI 앱은 이 주소로 들어올 수 없습니다/);
  // 컴퓨터에 설치해서 연결하는 길은 같은 컴퓨터에서 하므로 알리지 않는다
  await f.click('easy-way', { way: 'pc' });
  assert.doesNotMatch(f.easy(), /이 컴퓨터 안에서만 열립니다/);
});

test('막혔을 때 · 다른 방법 하나만 더 보여 주고, 설치 파일은 고른 비서용이다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'gemini' });
  assert.match(f.easy(), /다른 방법으로 하기 · 컴퓨터에 설치해서 연결/);
  await f.click('easy-way', { way: 'pc' });
  assert.equal(f.step(), '설치 파일 두 번 클릭하기');
  assert.match(f.easy(), /href="\/connect\.cmd\?for=gemini"/);
  assert.match(f.easy(), /안 돼요[\s\S]*href="\/connect-setup\.exe"[\s\S]*id="easy-origin" hidden>https:\/\/example\.test</, '파일이 안 열리면 설치 프로그램 하나만 더 권한다');
  await f.click('easy-next', { step: 'install' });
  assert.equal(f.step(), '코드가 같은지 보고 승인하기');
  // 코드 칸은 화면에 하나뿐이다
  assert.equal(f.page().split('id="ac-pair-code"').length, 2);
  f.devices = [device('gemini', 'error')];
  await f.refresh();
  assert.match(f.easy(), /컴퓨터에서 한 번 더 확인해 주세요/);
  f.devices = [device('gemini')];
  await f.refresh();
  assert.match(f.easy(), /제미나이 연결이 끝났습니다[\s\S]*컴퓨터가 켜져 있어야 합니다/);
});

test('ChatGPT Sites · 닷츠는 플러그인과 메시지 하나로 새 업무 알림까지, 다른 회사 비서는 PC로 바로 간다', async () => {
  const f = await room({ site: true });
  await f.click('easy-pick', { role: 'dots' });
  assert.equal(f.step(), 'ChatGPT에서 이음 켜기');
  await f.click('easy-next', { step: 'plugin' });
  assert.equal(f.step(), '닷츠에게 메시지 보내기');
  assert.match(f.easy(), /id="easy-msg" hidden>이음 닷츠 · 한 번에 연결하기[\s\S]*ieum\.attention/);
  f.agents[3].activity.history = [{ kind: 'integrated', via: 'account', at: clock }];
  await f.refresh();
  assert.match(f.easy(), /새 업무 알림이 아직 꺼져 있습니다/);
  f.events = { ready: true, active: 1 };
  await f.refresh();
  assert.match(f.easy(), /새 업무 알림이 켜져 있습니다/);
  await f.click('easy-pick', { role: 'grok' });
  assert.equal(f.step(), '설치 파일 두 번 클릭하기');
  assert.match(f.easy(), /다른 회사 앱이 바로 들어오지 못합니다/);
  assert.match(f.easy(), /href="\/connect\.cmd\?for=grok"/);
  assert.doesNotMatch(f.easy(), /다른 방법으로 하기/);
});

test('닷츠 한 번에 연결하기 문구 · 연결 확인, 알림 구독, 1시간 예비 확인을 한 번에 담고 비밀값을 묻지 않는다', () => {
  const t = prompts.dots.easy;
  assert.match(t, /ieum_checkin_dots\(\{\}\)[\s\S]*ieum\.attention[\s\S]*ttlMs=null[\s\S]*ieum_checkin_dots\(\{scheduled:true\}\)/);
  assert.match(t, /이미 있는 구독과 예약은 그대로 쓰고/);
  assert.doesNotMatch(t, /irp_|ieum_[a-f0-9]{20}|Authorization/);
});

test('PC 창이 연 주소 · 코드를 미리 채워 같은지만 묻고, 승인은 소유자가 누른다', async () => {
  const peek = { roles: ['muse'], mcp: true, host: 'HOME-PC', created: clock, from: { country: 'KR', org: 'KT', at: clock }, here: { country: 'KR' }, country_mismatch: false };
  const f = await room({ hash: '#operations-pc-ABCD2345', peek });
  await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(f.calls.filter((c) => c.path === '/api/pairpeek').map((c) => c.code), ['ABCD-2345']);
  assert.equal(f.url, '/room#operations', '주소에 코드를 남기지 않음');
  assert.equal(f.calls.filter((c) => c.path === '/api/pairconnect').length, 0, '저절로 승인하지 않음');
  assert.match(f.easy(), /뮤즈 연결하기[\s\S]*컴퓨터 창에도 이 코드가 보이나요\?[\s\S]*ABCD-2345[\s\S]*HOME-PC/);
  assert.equal(f.page().split('id="ac-pair-request"').length, 2);
  for (const id of ['ac-pair-role-muse', 'ac-pair-mcp', 'ac-pair-run']) f.nodes.set('#' + id, { checked: true, dataset: {} });
  await f.click('pair-approve');
  const sent = f.calls.find((c) => c.path === '/api/pairconnect');
  assert.deepEqual([sent.code, [...sent.roles], sent.mcp, sent.run_on_pc], ['ABCD-2345', ['muse'], true, true]);
});

test('다시 연결 · 지난 기록은 세지 않고 1단계부터 보여 준다', async () => {
  const f = await room();
  f.agents[1].oauth = { authorized_at: clock - 500, last_tool_call: clock - 400 };
  await f.refresh();
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
  await f.click('easy-redo');
  assert.equal(f.step(), 'Claude에서 이음 다시 연결하기');
  await f.click('easy-next', { step: 'connect' });
  assert.equal(f.step(), '듀엣에게 한마디 보내기');
  f.agents[1].oauth.last_tool_call = clock + 5;
  f.now = clock + 6;
  await f.refresh();
  assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
});

test('Windows가 아닌 기기 · 설치 단계에서 컴퓨터로 하라고 알린다', async () => {
  const f = await room({ ua: 'Android Mobile' });
  await f.click('easy-pick', { role: 'dots' });
  await f.click('easy-way', { way: 'pc' });
  assert.match(f.easy(), /Windows 컴퓨터에서 이 주소를 여세요[\s\S]*example\.test\/room#connect-dots/);
  assert.doesNotMatch(f.easy(), /easy-file/);
});

test('다른 창에 다녀와도 하던 단계에서 이어 간다', async () => {
  const f = await room({ saved: { k: 'dots', way: 'pc', passed: { 'pc:install': 1 }, since: 0, at: clock - 60 } });
  assert.equal(f.step(), '코드가 같은지 보고 승인하기');
  const old = await room({ saved: { k: 'dots', way: 'pc', passed: {}, since: 0, at: clock - 90000 } });
  assert.match(old.easy(), /id="easy-pick-dots"/);
});

test('앞 단계 · 이미 확인된 단계로도 돌아가고, 조사가 맞다', async () => {
  const f = await room();
  f.agents[5].app = { app: 'Grok', authorized_at: clock - 9, last_tool_call: null };
  await f.refresh();
  await f.click('easy-pick', { role: 'grok' });
  assert.equal(f.step(), '그록에게 메시지 보내기');
  await f.click('easy-back', { step: 'connect' });
  // 이미 승인을 받아 갔으면 앱 목록에 이음이 있다. 주소를 또 넣으면 이음이 두 개가 된다
  assert.equal(f.step(), 'Grok에서 이음 다시 연결하기');
  await f.click('easy-next', { step: 'connect' });
  assert.equal(f.step(), '그록에게 메시지 보내기');
  assert.doesNotMatch(JSON.stringify(guide.easy), /(피클|듀엣|그록)(가|를|는|와) |(뮤즈|닷츠|제미나이)(이|을|은|과) /);
});

test('한꺼번에 연결 · 파일 하나와 승인 한 번으로 이 컴퓨터의 비서가 모두 연결된다', async () => {
  const f = await room();
  // 다른 컴퓨터에서 이미 일하는 비서는 이번에 연결한 것으로 세지 않는다
  f.devices = [device('grok')]; keyed(f, 'grok', clock - 900);
  await f.refresh();
  assert.ok(f.easy().includes('id="easy-pick-all"'));
  await f.click('easy-pick', { role: 'all' });
  assert.equal(f.step(), '설치 파일 두 번 클릭하기');
  assert.match(f.easy(), /href="\/connect\.cmd\?for=all"/);
  await f.click('easy-next', { step: 'install' });
  assert.equal(f.step(), '코드가 같은지 보고 승인하기');
  f.devices.push(device('duet'), device('dots'));
  keyed(f, 'duet', clock + 5); keyed(f, 'dots', clock + 5); f.now = clock + 6;
  await f.refresh();
  assert.match(f.easy(), /듀엣·닷츠 연결이 끝났습니다/);
});

test('여러 비서를 한 번에 청한 코드 · 이미 연결된 비서가 있어도 승인 상자를 보여 준다', async () => {
  const peek = { roles: ['duet', 'dots'], mcp: true, host: 'HOME-PC', created: clock, from: { country: 'KR', org: 'KT', at: clock }, here: { country: 'KR' }, country_mismatch: false };
  const f = await room({ hash: '#operations-pc-ABCD2345', peek, devices: [device('duet')] });
  await new Promise((r) => setTimeout(r, 30));
  assert.match(f.easy(), /내 컴퓨터의 비서 연결하기[\s\S]*ABCD-2345[\s\S]*듀엣·닷츠 연결/);
  const one = await room({ hash: '#operations-pc-ABCD2345', peek: { ...peek, roles: ['duet'] }, devices: [device('duet')] });
  await new Promise((r) => setTimeout(r, 30));
  assert.match(one.easy(), /듀엣 연결하기[\s\S]*ABCD-2345/, '다시 연결할 때도 승인 상자가 먼저다');
});

test('휴대폰과 컴퓨터를 오갈 때 · 그림이나 주소로 같은 단계를 연다', async () => {
  const pc = await room();
  await pc.click('easy-pick', { role: 'pickle' });
  assert.ok(pc.easy().includes(qrSvg('https://example.test/room#connect-pickle')));
  const phone = await room({ ua: 'Android Mobile', hash: '#connect-dots' });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(phone.url, '/room#operations');
  assert.match(phone.easy(), /닷츠 연결하기/);
  assert.doesNotMatch(phone.easy(), /휴대폰에서 이어 하기/);
  const far = await room({ ua: 'iPhone Mobile', hash: '#connect-all' });
  await new Promise((r) => setTimeout(r, 20));
  assert.match(far.easy(), /example\.test\/room#connect-all/);
  assert.doesNotMatch(far.easy(), /connect\.cmd/);
});

const asking = (rolesAsked, more = {}) => ({ roles: rolesAsked, mcp: true, host: 'HOME-PC', created: clock, from: { country: 'KR', org: 'KT', at: clock }, here: { country: 'KR' }, country_mismatch: false, ...more });
const settle = () => new Promise((r) => setTimeout(r, 30));

test('이어 하는 주소 · 고른 방법(PC)도 함께 담아 같은 단계가 열린다', async () => {
  const phone = await room({ ua: 'iPhone Mobile' });
  await phone.click('easy-pick', { role: 'dots' });
  await phone.click('easy-way', { way: 'pc' });
  assert.match(phone.easy(), /example\.test\/room#connect-dots-pc</);
  const pc = await room({ hash: '#connect-dots-pc' });
  await settle();
  assert.equal(pc.url, '/room#operations');
  assert.match(pc.easy(), /닷츠 연결하기[\s\S]*connect\.cmd\?for=dots/);
  assert.ok(pc.run("operationHash.test('#connect-dots-pc')"), '로그인한 뒤에도 같은 주소로 돌아온다');
});

test('승인 화면 · 다른 컴퓨터의 연결이 끊기면 승인 단추 위에서 미리 알린다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['pickle', 'dots'], { replaces: [{ role: 'pickle', host: 'OFFICE-PC' }, { role: 'dots', host: 'OFFICE-PC' }] }) });
  await settle();
  const html = f.easy(), button = html.indexOf('id="easy-approve"');
  const dots = html.indexOf('승인하면 OFFICE-PC의 닷츠 연결은 끊깁니다'), pickle = html.indexOf('승인하면 OFFICE-PC의 피클 연결은 끊깁니다');
  assert.ok(dots > 0 && dots < button, '미리 체크된 비서');
  assert.ok(pickle > html.indexOf('id="ac-pair-role-pickle"') && pickle < button, '피클은 체크 칸 옆');
  const same = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['dots'], { replaces: [] }) });
  await settle();
  assert.doesNotMatch(same.easy(), /연결은 끊깁니다/);
});

test('승인 화면 · 피클은 미리 체크하지 않고 무엇을 열어 주는지 단추 위에 보여 준다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['pickle', 'dots']) });
  await settle();
  const html = f.easy(), box = html.indexOf('id="ac-pair-role-pickle"');
  assert.ok(box > 0 && box < html.indexOf('id="easy-approve"'));
  assert.doesNotMatch(/<input[^>]*ac-pair-role-pickle[^>]*>/.exec(html)[0], /checked/);
  assert.match(/<input[^>]*ac-pair-role-dots[^>]*>/.exec(html)[0], /checked/);
  assert.match(html, /피클[\s\S]*전체 업무 열람·업무 등록 권한/);
  assert.match(html, /HOME-PC<\/b> <small>\(PC가 밝힌 이름 · 확인 안 됨\)/);
  await f.click('pair-approve');
  assert.deepEqual([...f.calls.find((c) => c.path === '/api/pairconnect').roles], ['dots']);
  // 피클만 청한 코드도 직접 체크해야 승인된다
  const only = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['pickle']) });
  await settle();
  await only.click('pair-approve');
  assert.equal(only.calls.filter((c) => c.path === '/api/pairconnect').length, 0);
  assert.doesNotMatch(/<input[^>]*ac-pair-role-pickle[^>]*>/.exec(only.easy())[0], /checked/);
});

test('이미 PC로 일하는 비서 · 고르면 컴퓨터를 켜 두라는 마침 안내가 나온다', async () => {
  const f = await room({ devices: [device('grok')] });
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /그록 연결이 끝났습니다[\s\S]*컴퓨터가 켜져 있어야 합니다/);
});

test('승인한 뒤 · 같은 안내를 되풀이하지 않고 컴퓨터가 마무리하는 중이라고 알린다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['muse']) });
  await settle();
  await f.click('pair-approve');
  assert.match(f.easy(), /승인했습니다\. 컴퓨터가 마무리하는 중입니다/);
  assert.doesNotMatch(f.easy(), /‘연결 승인’을 누르세요/);
  await f.click('easy-back', { step: 'install' });
  await f.click('easy-next', { step: 'install' });
  assert.match(f.easy(), /‘연결 승인’을 누르세요/);
});

test('다시 연결 · 승인 전의 오류는 지우고, 승인한 뒤에 온 오류만 보여 준다', async () => {
  const old = device('grok', 'error');
  old.status.grok.text = '키 없음 · 협업실 승인을 받으세요';
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['grok']), devices: [old] });
  await settle();
  f.now = clock + 5;
  await f.refresh();
  await f.click('pair-approve');
  assert.match(f.easy(), /승인했습니다\. 컴퓨터가 마무리하는 중입니다/);
  assert.doesNotMatch(f.easy(), /승인을 받으세요/);
  f.devices = [{ ...old, last_seen: clock + 60, status: { grok: { state: 'error', text: '로그인이 필요합니다' } } }];
  f.now = clock + 61;
  await f.refresh();
  assert.match(f.easy(), /한 번 더 확인해 주세요[\s\S]*로그인이 필요합니다/);
});

const byApp = (f) => { f.agents[5].app = { app: 'Grok', authorized_at: clock - 50, last_tool_call: clock - 40 }; f.agents[5].activity.history = [{ kind: 'integrated', via: 'oauth', at: clock - 40 }]; };
test('앱으로 연결해 둔 비서를 PC로 이어 열면 · 끝났다고 하지 않고 설치 단계를 보여 준다', async () => {
  const f = await room();
  byApp(f);
  await f.refresh();
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /그록 연결이 끝났습니다[\s\S]*라고 보내면/);
  await f.link('#connect-grok-pc');
  assert.match(f.easy(), /1 \/ 2[\s\S]*connect\.cmd\?for=grok/);
  assert.doesNotMatch(f.easy(), /연결이 끝났습니다/);
});

test('앱 단계를 열어 둔 사이 PC로 연결이 끝나면 · 컴퓨터를 켜 두라고 알린다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'grok' });
  assert.equal(f.step(), 'Grok에 이음 넣기');
  f.devices = [device('grok')];
  await f.refresh();
  assert.match(f.easy(), /그록 연결이 끝났습니다[\s\S]*컴퓨터가 켜져 있어야 합니다/);
  assert.doesNotMatch(f.easy(), /라고 보내면/);
});

test('고른 비서와 다른 코드 · 코드가 청한 비서로 화면을 바꿔 승인할 수 있게 한다', async () => {
  const f = await room({ peek: asking(['muse']) });
  await f.click('easy-pick', { role: 'grok' });
  await f.click('easy-way', { way: 'pc' });
  await f.click('easy-next', { step: 'install' });
  f.nodes.set('#ac-pair-code', { value: 'ABCD-2345', dataset: {} });
  await f.click('pair-peek');
  assert.match(f.easy(), /뮤즈 연결하기[\s\S]*ABCD-2345[\s\S]*id="easy-approve"/);
});

test('컴퓨터 창이 이미 연결됨이라고 할 때 · 기다리지 않고 끝낼 수 있다', async () => {
  const f = await room({ devices: [device('duet')] });
  keyed(f, 'duet', clock - 900);
  await f.refresh();
  await f.click('easy-pick', { role: 'all' });
  await f.click('easy-next', { step: 'install' });
  assert.equal(f.step(), '코드가 같은지 보고 승인하기');
  assert.match(f.easy(), /컴퓨터 창에 ‘이미 연결됨’이라고 나와요/);
  // 숨겨 두지 않는다: 순서보다 위에 크게 알리고, 끝내는 단추는 하나뿐이다
  assert.match(f.easy(), /class="easy-gate ok"[\s\S]*이 컴퓨터는 이미 연결되어 있습니다[\s\S]*코드 확인 없이 끝난 것입니다[\s\S]*id="easy-already"/);
  assert.ok(f.easy().indexOf('class="easy-gate ok"') < f.easy().indexOf('class="easy-do"'), '알림이 순서보다 위에 있다');
  assert.equal(f.easy().split('id="easy-already"').length - 1, 1);
  // 처음 연결하는 컴퓨터에는 알리지 않는다
  const g = await room();
  await g.click('easy-pick', { role: 'gemini' }); await g.click('easy-way', { way: 'pc' }); await g.click('easy-next', { step: 'install' });
  assert.equal(g.step(), '코드가 같은지 보고 승인하기');
  assert.doesNotMatch(g.easy(), /이미 연결되어 있습니다|id="easy-already"/);
  await f.click('easy-already');
  assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
});

// PC 도구가 쓰는 조회 키와 MCP 키의 기록
function pcKeys(f, role, at) {
  Object.assign(f.rest[roles.indexOf(role)], { revision: 'r1', issued_at: at, last_test: at, last_poll: at, polls: 9, previous_poll: at - 300 });
  Object.assign(f.agents[roles.indexOf(role)], { mcp_issued: at, mcp_seen: at });
}
test('PC로만 연결한 비서 · 컴퓨터가 꺼지거나 오류여도 앱으로 연결했다고 하지 않는다', async () => {
  const f = await room({ devices: [device('grok')] });
  pcKeys(f, 'grok', clock - 60);
  f.now = clock + 1000;
  await f.refresh();
  assert.match(f.easy(), /id="easy-pick-grok"(?:(?!<\/button>)[\s\S])*컴퓨터가 꺼져 있어요/);
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /HOME-PC[\s\S]*켜면 다시 일합니다[\s\S]*컴퓨터를 켜세요[\s\S]*오른쪽 아래[\s\S]*이음 PC 연결 도구를 여세요[\s\S]*>도구가 없어요</);
  assert.equal(f.step(), undefined, '새로 연결하는 단계를 섞지 않는다');
  await f.click('easy-fresh', { way: 'pc' });
  assert.equal(f.step(), '설치 파일 두 번 클릭하기');
  await f.click('easy-home'); await f.click('easy-pick', { role: 'grok' }); await f.click('easy-fresh', { way: 'app' });
  assert.equal(f.step(), 'Grok에 이음 넣기');
  await f.click('easy-home');
  f.devices = [{ ...device('grok', 'error'), last_seen: f.now, status: { grok: { state: 'error', text: '로그인이 필요합니다' } } }];
  await f.refresh();
  assert.match(f.easy(), /id="easy-pick-grok"(?:(?!<\/button>)[\s\S])*컴퓨터에서 확인해 주세요/);
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /HOME-PC[\s\S]*로그인이 필요합니다/);
  assert.doesNotMatch(f.easy(), /연결이 끝났습니다/);
  // PC 연결을 해제하면 조회 키만 없어지고 MCP 키 기록은 남는다
  await f.click('easy-home');
  f.devices = []; f.now = clock + 200_000;
  Object.assign(f.rest[5], { revision: null, issued_at: null, last_test: null, last_poll: null, previous_poll: null, polls: 0 });
  await f.refresh();
  assert.match(f.easy(), /id="easy-pick-grok"(?:(?!<\/button>)[\s\S])*연결 전/);
  await f.click('easy-pick', { role: 'grok' });
  assert.equal(f.step(), 'Grok에 이음 넣기');
});

test('PC로 연결한 비서가 쉬는 동안(일시정지·앱이 실행)에도 · 연결됨이고, 다시 연결하라고 하지 않는다', async () => {
  const f = await room({ devices: [device('grok', 'rest'), device('duet')], runners: { duet: { runner: 'app' }, grok: { runner: 'pc' } } });
  pcKeys(f, 'grok', clock - 500); pcKeys(f, 'duet', clock - 500);
  await f.refresh();
  for (const k of ['grok', 'duet']) assert.match(f.easy(), new RegExp(`easy-pick ok" id="easy-pick-${k}"`));
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /듀엣 연결이 끝났습니다[\s\S]*자동 실행은[\s\S]*앱/);
  await f.click('easy-home');
  // 협업실을 일시정지해서 쉬는 것은 실행 방식 탓이 아니다
  f.ctx.pauseState = () => ({ paused: true });
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /그록 연결이 끝났습니다[\s\S]*일시정지/);
  assert.doesNotMatch(f.easy(), /PC를 고르세요/);
  // 다시 연결하는데 컴퓨터 창이 ‘이미 연결됨’으로 건너뛴 경우의 출구
  await f.click('easy-redo'); await f.click('easy-way', { way: 'pc' }); await f.click('easy-next', { step: 'install' });
  assert.match(f.easy(), /id="easy-already"/);
});

test('PC 창에서 온 연결을 끝내고 ‘다시 연결’ · 설치 파일 받기부터 시작한다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['grok']) });
  await settle();
  await f.click('pair-approve');
  f.devices = [device('grok')]; keyed(f, 'grok', clock + 1); f.now = clock + 2;
  await f.refresh();
  await f.click('easy-redo');
  assert.match(f.easy(), /1 \/ 2/);
});

test('ChatGPT Sites · 꺼진 PC를 목록에서 지워도 PC의 조회 기록을 닷츠 앱의 것으로 세지 않는다', async () => {
  const f = await room({ site: true });
  pcKeys(f, 'dots', clock - 5000);
  await f.refresh();
  assert.doesNotMatch(f.easy(), /easy-pick ok" id="easy-pick-dots"/);
});

test('PC 없이 연결 키로 직접 연결해 쓰는 비서 · ‘연결 전’이라고 하지 않고 쉬운 말로 적는다', async () => {
  const f = await room();
  // 제미나이는 예약이 선택이라 남은 단계가 없다
  Object.assign(f.agents[4], { mcp_issued: clock - 9000, mcp_seen: clock - 60 });
  await f.refresh();
  assert.match(row(f, 'gemini'), /연결 키로 쓰는 중 · \S+( 전)? 확인/);
  assert.doesNotMatch(f.easy(), /MCP/);
});

test('앱 승인이 만료됐어도 컴퓨터로 일하고 있으면 · 연결됨으로 보인다', async () => {
  const f = await room({ devices: [device('grok')] });
  f.agents[5].app = { app: 'Grok', authorized_at: clock - 9000, last_tool_call: clock - 8000, access_expired: true, refresh_available: false };
  await f.refresh();
  assert.match(f.easy(), /easy-pick ok" id="easy-pick-grok"/);
});

test('승인하는 사이에 온 컴퓨터의 지난 오류 · 승인이 실패한 것처럼 보이지 않는다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['grok']) });
  await settle();
  // 본인 확인을 하는 동안 컴퓨터가 정기 보고를 보냈다
  f.devices = [{ ...device('grok', 'error'), last_seen: clock + 4, status: { grok: { state: 'error', text: '키 없음 · 승인을 받으세요' } } }];
  f.now = clock + 7;
  await f.click('pair-approve');
  await settle();
  assert.match(f.easy(), /승인했습니다\. 컴퓨터가 마무리하는 중입니다/);
});

// 맨 위 띠와 여섯 비서 목록이 서로 반대로 말하지 않는다. 예) 초록 ‘이상 없음’ + 빨강 ‘컴퓨터에서 확인해 주세요’
const strip = (f) => /<(section|details) class="ops-issues[\s\S]*?<\/\1>/.exec(f.page())?.[0] || '';
const wrong = (role) => ({ ...device(role, 'error'), status: { [role]: { state: 'error', text: '로그인이 풀렸습니다' } } });
test('컴퓨터가 오류를 알려 온 비서 · 실행 방식과 상관없이 맨 위 띠도 같은 말로 알리고, 누르면 그 비서의 방법이 열린다', async () => {
  for (const runner of [null, 'app', 'pc']) {
    const f = await room({ devices: [wrong('duet'), device('grok')], runners: { duet: { runner } } });
    pcKeys(f, 'duet', clock - 500); pcKeys(f, 'grok', clock - 60);
    await f.refresh();
    assert.match(row(f, 'duet'), /컴퓨터에서 확인해 주세요/, runner);
    assert.doesNotMatch(strip(f), /이상 없음/, runner);
    assert.match(strip(f), /조치 필요 1건/, runner + ' 한 비서를 두 번 세지 않는다');
    // 일시정지 중에도 컴퓨터 로그인은 사람이 할 일로 남는다
    f.ctx.pauseState = () => ({ paused: true });
    assert.match(strip(f), /듀엣 · 컴퓨터에서 확인해 주세요/, runner);
  }
  const f = await room({ devices: [wrong('duet')] });
  assert.match(strip(f), /듀엣 · 컴퓨터에서 확인해 주세요[\s\S]*HOME-PC · 로그인이 풀렸습니다[\s\S]*data-value="pc-help"[^>]*data-role="duet"[^>]*>컴퓨터에서 할 일 보기</);
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /HOME-PC에 연결돼 있습니다[\s\S]*로그인이 풀렸습니다[\s\S]*‘로그인’을 누르고 [^<]+에 다시 로그인하세요/);
  assert.doesNotMatch(f.easy(), /설치 파일/);
  // 다시 연결하는 중에도 컴퓨터 오류는 그대로 알린다
  await f.click('easy-redo');
  assert.match(strip(f), /듀엣 · 컴퓨터에서 확인해 주세요/);
});
test('컴퓨터 오류가 일을 막지 않으면 · 꺼 둔 비서와 앱으로 잘 쓰는 비서는 조치 필요로 세지 않는다', async () => {
  const off = await room({ devices: [wrong('duet'), device('grok')] });
  off.off(['duet']);
  assert.match(strip(off), /이상 없음/);
  const app = await room({ devices: [wrong('duet')], runners: { duet: { runner: 'app' } }, setup: (agents, rest) => {
    agents[1].oauth = { authorized_at: clock - 9000, last_tool_call: clock - 60 };
  } });
  assert.match(row(app, 'duet'), /연결됨/);
  assert.match(strip(app), /이상 없음/);
  // 잘 쓰는 비서를 ‘다시 연결’ 하는 동안에도 마찬가지다
  await app.click('easy-pick', { role: 'duet' });
  await app.click('easy-redo');
  assert.match(strip(app), /이상 없음/);
});
test('앱 승인은 끝났지만 연결 키로 잘 쓰는 비서 · 띠는 이상 없음인데 목록만 ‘다시 연결’이라고 하지 않는다', async () => {
  const f = await room({ setup: (agents) => {
    Object.assign(agents[1], { mcp_issued: clock - 9000, mcp_seen: clock - 60, oauth: { authorized_at: clock - 90000, last_tool_call: clock - 80000, access_expired: true, refresh_available: false } });
  } });
  assert.match(strip(f), /이상 없음/);
  // 키로 잘 쓰고 있다. 남은 것은 스스로 일하게 하는 2단계뿐이다
  assert.match(row(f, 'duet'), /키로 연결됨 · 2단계 남음/);
  assert.doesNotMatch(row(f, 'duet'), /다시 연결/);
});

test('상태를 아직 못 받았거나 받지 못했을 때 · ‘연결 전’이라고 하지 않고, 연결하기 대신 새로고침을 준다', async () => {
  const wait = await room({ late: '/api/automation' });
  for (const k of roles) {
    assert.match(row(wait, k), /확인하는 중/, k);
    assert.doesNotMatch(row(wait, k), /연결 전|easy-go|easy-pick"[^>]*data-role/, k);
  }
  assert.doesNotMatch(wait.easy(), /easy-pick-all|하나만 고르세요/);
  assert.doesNotMatch(strip(wait), /새로고침/);

  const f = await room({ down: true });
  for (const k of roles) {
    assert.match(row(f, k), /지금은 알 수 없음/, k);
    assert.doesNotMatch(row(f, k), /연결 전|easy-go/, k);
  }
  assert.doesNotMatch(f.easy(), /easy-pick-all/);
  assert.match(f.easy(), /연결이 풀렸다는 뜻이 아닙니다/);
  assert.match(strip(f), /확인하지 못했습니다[\s\S]*data-value="refresh"[^>]*>새로고침</);
  // 새로고침을 누르면 다시 확인하고, 받으면 여느 때처럼 고를 수 있다
  f.down = false;
  await f.click('refresh');
  await settle();
  assert.match(row(f, 'duet'), /연결 전[\s\S]*>연결하기</);
  assert.match(f.easy(), /easy-pick-all/);
});
test('연결된 컴퓨터 목록만 받지 못했을 때 · 컴퓨터로 연결한 비서를 ‘연결 전’이라고 하지 않고 이상 없음이라고도 하지 않는다', async () => {
  const f = await room({ devices: [device('grok')] });
  f.agents[1].oauth = { authorized_at: clock - 9000, last_tool_call: clock - 60 };
  f.devices = null;
  await f.refresh();
  assert.match(row(f, 'grok'), /지금은 알 수 없음/);
  assert.match(row(f, 'duet'), /연결됨/);
  assert.doesNotMatch(strip(f), /이상 없음/);
  assert.match(strip(f), /data-value="refresh"/);
});

test('확인하지 못했는데 조치 필요한 비서도 있을 때 · ‘위 새로고침’이라고 했으면 새로고침 단추가 정말 있다', async () => {
  const ended = (agents) => { agents[5].app = { app: 'Grok', authorized_at: clock - 90000, last_tool_call: clock - 80000, access_expired: true, refresh_available: false }; };
  const f = await room({ down: true, setup: ended });
  // 띠를 접어 두었어도 이때는 펴서 단추를 보여 준다
  runInContext("collapsedPanels.add('ops-issues')", f.ctx);
  assert.match(f.easy(), /위 ‘새로고침’을 누르면/);
  assert.match(strip(f), /조치 필요 1건[\s\S]*그록 · 끊겼습니다[\s\S]*실행 기록을 확인하지 못했습니다[\s\S]*id="ops-issues-retry"[^>]*>새로고침</);
  assert.match(strip(f), /^<details[^>]* open>/);
  // 빨간 줄의 ‘다시 연결’은 기록을 못 받았어도 눌린다
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /그록 다시 연결/);
  await f.click('easy-home');
  assert.match(row(f, 'grok'), /끊겼습니다/);
  // 받으면 단추는 사라지고 접어 둔 대로 돌아간다
  f.down = false;
  await f.click('refresh');
  await settle();
  assert.match(strip(f), /조치 필요 1건/);
  assert.doesNotMatch(strip(f), /ops-issues-retry|확인하지 못했습니다/);
  assert.doesNotMatch(strip(f), /^<details[^>]* open>/);
});
test('컴퓨터로만 연결한 비서의 컴퓨터가 꺼졌을 때 · 실행 방식이 앱이어도 맨 위 띠가 이상 없음이라고 하지 않는다', async () => {
  const away = { ...device('duet'), last_seen: clock - 5000 };
  for (const runner of [null, 'app', 'pc']) {
    const f = await room({ devices: [away], runners: { duet: { runner } } });
    pcKeys(f, 'duet', clock - 5000);
    await f.refresh();
    assert.match(row(f, 'duet'), /컴퓨터가 꺼져 있어요/, runner);
    assert.doesNotMatch(strip(f), /이상 없음/, runner);
    assert.equal(strip(f).split('HOME-PC · 연락 없음 15분+</b>').length, 2, runner + ' 그 컴퓨터를 한 번 알린다');
  }
  // 앱으로 잘 쓰고 있으면 꺼 둔 컴퓨터는 문제가 아니다
  const app = await room({ devices: [away], runners: { duet: { runner: 'app' } }, setup: (agents) => { agents[1].oauth = { authorized_at: clock - 9000, last_tool_call: clock - 60 }; } });
  assert.match(row(app, 'duet'), /연결됨/);
  assert.match(strip(app), /이상 없음/);
});
test('휴대폰 목록 · 긴 상태는 줄을 바꿔 옆 단추를 덮지 않는다', () => {
  const css = readFileSync('ui/connect.css', 'utf8'), phone = css.slice(css.indexOf('.easy-pick { grid-template-columns: 40px'));
  assert.match(phone, /\.easy-pick em \{[^}]*white-space: normal/);
});

test('새로고침을 눌러 그 단추가 없어지면 · 키보드 자리는 비서 목록의 첫 단추로 간다', async () => {
  const f = await room(), root = f.ctx.document.querySelector('#automation');
  const retry = { id: 'ops-issues-retry', tagName: 'BUTTON', dataset: { value: 'refresh' }, getAttribute: () => null, closest: () => null };
  let hits = 0;
  Object.assign(root, { contains: (x) => x === retry, querySelectorAll: () => [] });
  f.nodes.set('#ops-easy button', { focus: () => { hits++; } });
  // 누른 단추는 처리하는 동안 잠겨서 브라우저가 초점을 문서 전체로 옮긴다
  f.ctx.document.body = {};
  f.ctx.document.activeElement = f.ctx.document.body;
  await f.ctx.automationCenter.click(retry);
  assert.equal(hits, 1);
  // 기다리는 사이 다른 곳으로 갔으면 데려오지 않는다
  f.ctx.document.activeElement = {};
  await f.ctx.automationCenter.click(retry);
  assert.equal(hits, 1);
  // 보던 단추가 저절로 새로 그린 화면에 없을 때도 같다
  f.ctx.document.activeElement = retry;
  await f.refresh();
  assert.equal(hits, 2);
});
test('비서 연결 화면을 저절로 새로 그려도 키보드로 보던 단추에 그대로 있다', async () => {
  const f = await room(), root = f.ctx.document.querySelector('#automation');
  const make = () => ({ id: 'easy-pick-duet', tagName: 'BUTTON', dataset: { value: 'easy-pick', role: 'duet' }, hits: 0, getAttribute: () => null, closest: () => null, focus() { this.hits++; f.ctx.document.activeElement = this; } });
  let now = make();
  const before = now;
  Object.assign(root, { contains: (x) => x === now, querySelectorAll: () => [now] });
  Object.defineProperty(root, 'outerHTML', { configurable: true, get: () => '', set() { now = make(); } });
  f.ctx.document.activeElement = before;
  await f.refresh();
  assert.notEqual(now, before);
  assert.equal(now.hits, 1);
  // 다른 곳을 보고 있었으면 데려오지 않는다
  f.ctx.document.activeElement = {};
  await f.refresh();
  assert.equal(now.hits, 0);
});

test('자동 실행은 앱이 맡고 컴퓨터는 연결만 할 때 · 안내가 끝난다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['duet']), runners: { duet: { runner: 'app' } } });
  await settle();
  f.nodes.set('#ac-pair-run', { checked: false, dataset: {} });
  await f.click('pair-approve');
  f.devices = [{ ...device('duet'), last_seen: clock + 20 }];
  keyed(f, 'duet', clock + 10); f.now = clock + 21;
  await f.refresh();
  assert.match(f.easy(), /듀엣 연결이 끝났습니다[\s\S]*자동 실행은[\s\S]*앱/);
  assert.doesNotMatch(f.easy(), /컴퓨터가 알아서 처리합니다/);
});

test('끝난 안내 · 나중에 컴퓨터를 꺼도 ‘마무리하는 중’으로 돌아가지 않는다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['grok', 'duet']) });
  await settle();
  await f.click('pair-approve');
  f.devices = [device('grok'), device('duet')];
  keyed(f, 'grok', clock + 1); keyed(f, 'duet', clock + 1); f.now = clock + 2;
  await f.refresh();
  assert.match(f.easy(), /듀엣·그록 연결이 끝났습니다/);
  f.now = clock + 2000;
  await f.refresh();
  assert.match(f.easy(), /듀엣·그록 연결이 끝났습니다/);
  // 화면을 닫았다 다시 열면 첫 화면
  const again = await room({ saved: { ...f.saved(), at: clock } });
  assert.match(again.easy(), /id="easy-pick-all"/);
});

test('다시 연결 · 마지막 단계에는 눌러도 소용없는 ‘했어요’가 없다', async () => {
  const f = await room();
  f.agents[1].oauth = { authorized_at: clock - 500, last_tool_call: clock - 400 };
  await f.refresh();
  await f.click('easy-pick', { role: 'duet' });
  await f.click('easy-redo');
  assert.match(f.easy(), /했어요/);
  await f.click('easy-next', { step: 'connect' });
  assert.equal(f.step(), '듀엣에게 한마디 보내기');
  assert.doesNotMatch(f.easy(), /했어요/);
});

test('컴퓨터 시계가 빨라도 · 첫 조회가 늦은 화면에서 연결이 끝난 것을 알아본다', async () => {
  const f = await room({ hash: '#operations-pc-ABCD2345', peek: asking(['grok']), down: true });
  await settle();
  f.down = false;
  await f.click('pair-approve');
  f.devices = [device('grok')]; keyed(f, 'grok', clock + 10); f.now = clock + 20;
  await f.refresh();
  assert.match(f.easy(), /그록 연결이 끝났습니다/);
});

test('안내를 열어 둔 채 저절로 확인할 때 · 연결된 PC 목록도 새로 그린다', async () => {
  const f = await room({ devices: [{ ...device('grok'), pending: [{ id: 1, action: 'check', created: clock }] }] });
  await f.click('easy-pick', { role: 'duet' });
  const ways = f.nodes.get('#ops-ways') || (f.nodes.set('#ops-ways', { outerHTML: '' }), f.nodes.get('#ops-ways'));
  f.devices = [device('muse')];
  await f.quiet();
  assert.match(ways.outerHTML, /id="ops-ways"[\s\S]*뮤즈/);
  // 바뀐 것이 없으면 다시 그리지 않는다
  ways.outerHTML = '그대로';
  await f.quiet();
  assert.equal(ways.outerHTML, '그대로');
});

test('피클 번호 칸 · 안내에서 받고 있으면 아래 세부 설정에는 또 만들지 않는다', async () => {
  const f = await room();
  f.agents[0].pair = { ticket: 't'.repeat(43), until: clock + 500, waiting: true };
  await f.refresh();
  assert.equal(f.page().split('id="pair-mark-pickle"').length, 2);
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  assert.equal(f.page().split('id="pair-mark-pickle"').length, 2);
  assert.match(f.page().slice(f.page().indexOf('id="ops-connection-pickle"')), /‘비서 연결하기’에 적으세요/);
});

test('QR · 정답 그림과 같고, 너무 긴 글은 그리지 않는다', () => {
  const qr = runInNewContext(read('ui/qr.js') + ';qrSvg', { TextEncoder });
  // 이 값은 OpenCV로 읽어 확인한 그림의 지문이다. 만드는 방법을 바꾸면 다시 읽어 보고 고친다.
  const print = (t) => createHash('sha256').update(qr(t)).digest('hex').slice(0, 16);
  assert.deepEqual(['A', 'https://ieum.haru27.workers.dev/room#connect-all', 'w'.repeat(134)].map(print), ['5b1d8ce8c6d05b19', '5b7d13be7c9e4b4d', 'dc9796cbc34d9f9d']);
  assert.equal(qr('w'.repeat(135)), '');
});

// ── 고치기에도 같은 화면을 쓴다: 새 키 넣기(key) · 비서 부르기(wake) ──
const T = 1_766_000_000, stampOf = (t) => '-t' + t.toString(36);
const joinedPickle = (agents) => { Object.assign(agents[0], { connected: true, last_seen: T - 9000 }); };
const everyone = (agents) => {
  joinedPickle(agents);
  agents[1].oauth = { authorized_at: T - 9000, last_tool_call: T - 8000 };
  for (const i of [2, 3, 4, 5]) agents[i].app = { app: '앱', authorized_at: T - 9000, last_tool_call: T - 8000 };
};
// 앱에 넣은 조회 키의 기록
const appKeyed = (f, role, row) => { f.rest[roles.indexOf(role)].app = { revision: 'a'.repeat(40), issued_at: null, last_test: null, last_poll: null, grace: null, polls: 0, ...row }; };

test('안내 자료 · 새 키와 부르기도 할 일은 셋까지이고 막혔을 때의 답이 있다', () => {
  const { key, wake, fix } = guide.easy.fix, { relink } = guide.easy;
  assert.deepEqual([key.steps.length, wake.steps.length, fix.steps.length], [2, 1, 2]);
  for (const s of [...key.steps, ...wake.steps, ...fix.steps, { ...relink, title: relink.step, wait: true }]) {
    assert.ok(s.do.length <= 3 && s.help.length && s.wait, s.title);
    for (const t of [...s.do, ...(s.share || []), ...(s.send || []), ...(s.again || []), s.title]) assert.ok(t.length <= 75, t);
  }
  // 연결 방법 고르기에는 나오지 않는다
  for (const place of ['room', 'site']) for (const k of roles) assert.ok(!guide.easy.order[place][k].some((w) => guide.easy.fix[w]));
  assert.ok(!guide.easy.ways.key && !guide.easy.ways.wake && !guide.easy.ways.fix);
});

test('주소 · 새 키와 부르기 주소가 같은 비서의 같은 단계를 연다', async () => {
  for (const [way, title, step] of [['key', '피클 새 키 넣기', '새 조회 키 만들기'], ['wake', '피클 부르기', '피클 부르기']]) {
    const pc = await room({ now: T, setup: everyone, hash: '#connect-pickle-' + way });
    await settle();
    assert.equal(pc.url, '/room#operations');
    assert.match(pc.easy(), new RegExp(`id="easy-title">${title}<`));
    assert.equal(pc.step(), step);
    const to = '#connect-pickle-' + way + stampOf(T);
    assert.ok(pc.easy().includes(qrSvg('https://example.test/room' + to)), way + ' QR에는 시작한 시각이 붙은 주소');
    const phone = await room({ now: T + 60, setup: everyone, hash: to, ua: 'Android Mobile' });
    await settle();
    assert.match(phone.easy(), new RegExp(`id="easy-title">${title}<`));
    assert.equal(phone.step(), step);
    assert.equal(phone.saved().since, T, way + ' 두 기기가 같은 시각부터 센다');
  }
});

test('주소 · 모두 함께(all)에는 새 키·부르기가 없고 PC만 열린다', async () => {
  const f = await room({ now: T, setup: everyone, hash: '#connect-all-key' });
  await settle();
  assert.match(f.easy(), /id="easy-pick-pickle"/, '허용하지 않는 주소는 협업 운영으로');
  assert.equal(f.ctx.location.hash, '#operations');
  const all = await room({ now: T, hash: '#connect-all-pc' });
  await settle();
  assert.equal(all.step(), '설치 파일 두 번 클릭하기');
  const odd = await room({ now: T, hash: '#connect-grok-hello' });
  await settle();
  assert.equal(odd.step(), 'Grok에 이음 넣기', '모르는 꼬리는 그 비서의 첫 단계로');
  // 주소 규칙은 두 파일에 있다. 같은 주소를 받고 같은 주소를 막는다
  const inAuto = runInNewContext(/const connectHash = (\/.+\/);/.exec(read('ui/automation.js'))[1]);
  const good = ['pickle', 'dots-pc', 'dots-app', 'pickle-key', 'grok-wake', 'pickle-key' + stampOf(T), 'gemini-wake-t1234567', 'pickle-fix', 'pickle-fix' + stampOf(T), 'duet' + stampOf(T), 'all', 'all-pc', 'all' + stampOf(T)];
  const bad = ['all-key', 'all-wake', 'all-fix', 'pickle-fix-key', 'all-app', 'pickle-key-t12345', 'pickle-key-t12345678', 'pickle-key-tABCDEF', 'pickle-key-482915', 'pickle-key-x123456', 'owner', 'pickle-key-wake'];
  for (const [list, ok] of [[good, true], [bad, false]]) for (const a of list) {
    assert.equal(f.run(`operationHash.test('#connect-${a}')`), ok, 'app.js ' + a);
    assert.equal(inAuto.test('#connect-' + a), ok, 'automation.js ' + a);
  }
});

test('주소 · 하루 지난 시각과 앞선 시각은 버린다', async () => {
  const since = async (t, way = '-key') => { const f = await room({ now: T, setup: everyone, hash: '#connect-pickle' + way + stampOf(t) }); await settle(); return f.saved().since; };
  assert.equal(await since(T - 86000), T - 86000);
  assert.equal(await since(T + 200), T + 200);
  assert.equal(await since(T - 86500), T, '하루 지난 시각');
  assert.equal(await since(T + 400), T, '5분 넘게 앞선 시각');
  // 처음 연결은 시각이 없던 것으로 본다
  assert.equal(await since(T - 86500, ''), 0);
  assert.equal(await since(T - 60, ''), T - 60);
});

test('새 키·부르기 · 먼저 다시 읽은 서버 시각부터 세고, 읽지 못하면 시작하지 않는다', async () => {
  const f = await room({ now: T, setup: everyone });
  // 화면이 마지막으로 읽은 뒤, 누르기 직전에 피클이 다녀갔다
  f.agents[0].last_seen = T + 30; f.now = T + 50;
  await f.click('easy-fix', { role: 'pickle', fix: 'wake' });
  assert.equal(f.saved().since, T + 50);
  await f.refresh();
  assert.doesNotMatch(f.easy(), /왔습니다/, '누르기 전에 온 것은 세지 않는다');
  await f.click('easy-home');
  f.down = true;
  await f.click('easy-fix', { role: 'pickle', fix: 'key' });
  assert.match(f.easy(), /기록을 읽지 못했습니다[\s\S]*data-value="easy-fix"[^>]*data-role="pickle"[^>]*data-fix="key"[^>]*>다시 누르기</);
  assert.doesNotMatch(f.easy(), /<svg viewBox|새 키 만들기/);
  assert.equal(f.saved().k, null, '새로 고쳤을 때 옛 기록으로 이어 가지 않게 기억하지 않는다');
  f.down = false; f.now = T + 90;
  await f.click('easy-fix', { role: 'pickle', fix: 'key' });
  assert.equal(f.step(), '새 조회 키 만들기');
  assert.equal(f.saved().since, T + 90);
});

test('새 키 길 · 듀엣·제미나이는 키 붙여 넣기 화면을 열지 않는다', async () => {
  for (const k of ['duet', 'gemini']) {
    const f = await room({ now: T, setup: everyone, hash: `#connect-${k}-key` });
    await settle();
    assert.doesNotMatch(f.easy(), /새 키 넣기/);
    assert.match(f.easy(), /id="easy-pick-pickle"/, k + ' 연결 화면을 시작하지 않는다');
    // 지금의 ‘고치기’와 같은 곳: 그 비서의 자세한 설정이 펼쳐진다
    assert.ok(f.run(`expandedPanels.has('flow-key-${k}')`), k);
    assert.match(f.page(), new RegExp(`id="ac-detail-${k}" class="ops-detail" (?!hidden)`), k);
    assert.match(f.page(), /id="ac-detail-pickle" class="ops-detail" hidden/);
    // 읽지 못해 멈췄다가 다시 눌러 키 칸으로 가도 멈춘 화면이 남지 않는다
    f.down = true;
    await f.click('easy-fix', { role: k, fix: 'key' });
    assert.match(f.easy(), /기록을 읽지 못했습니다/);
    f.down = false;
    await f.click('easy-fix', { role: k, fix: 'key' });
    assert.match(f.easy(), /id="easy-pick-pickle"/, k);
  }
  for (const k of ['pickle', 'muse', 'dots', 'grok']) {
    const f = await room({ now: T, setup: everyone, hash: `#connect-${k}-key` });
    await settle();
    assert.equal(f.step(), '새 조회 키 만들기', k);
  }
});

test('새 키·부르기 · 아직 연결하지 않은 비서는 연결 화면으로 간다', async () => {
  for (const way of ['key', 'wake']) {
    const f = await room({ now: T, hash: '#connect-grok-' + way });
    await settle();
    assert.equal(f.step(), 'Grok에 이음 넣기', way);
    assert.equal(f.saved().since, 0);
  }
});

test('Sites · 피클 키 문제는 피클 고치기로, 나머지는 다시 연결로 간다', async () => {
  for (const way of ['key', 'wake']) for (const [k, step] of [['pickle', '피클에게 고치기 부탁하기'], ['dots', 'ChatGPT에서 이음 켜기'], ['duet', '설치 파일 두 번 클릭하기'], ['grok', '설치 파일 두 번 클릭하기']]) {
    const f = await room({ now: T, setup: everyone, site: true, hash: `#connect-${k}-${way}` });
    await settle();
    assert.equal(f.step(), step, k + ' ' + way);
    assert.doesNotMatch(f.easy(), /끝났습니다|새 키 넣기|부르기/);
  }
});

test('끝 글 · 새 키와 부르기에는 ‘연결이 끝났습니다’를 쓰지 않는다', async () => {
  const f = await room({ now: T, setup: everyone });
  await f.click('easy-fix', { role: 'pickle', fix: 'key' });
  assert.match(f.easy(), /1 \/ 2/);
  // 옛 키의 기록으로는 넘어가지 않고, 만들기만 해서는 끝나지 않는다
  appKeyed(f, 'pickle', { issued_at: T - 500, last_test: T - 400 });
  await f.refresh();
  assert.match(f.easy(), /1 \/ 2/);
  appKeyed(f, 'pickle', { issued_at: T + 10 }); f.now = T + 20;
  await f.refresh();
  assert.match(f.easy(), /2 \/ 2/);
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
  // 닷츠·그록의 키는 대화 앱이 아니라 따로 키를 넣어 둔 앱이 쓴다: 어느 앱인지 모르니 열지 않고 복사만 준다
  const dots = await room({ now: T, setup: everyone });
  await dots.click('easy-fix', { role: 'dots', fix: 'key' });
  appKeyed(dots, 'dots', { issued_at: T + 1 }); dots.now = T + 2;
  await dots.refresh();
  assert.equal(dots.step(), '키를 넣어 둔 앱에 새 키 넣기');
  assert.doesNotMatch(dots.easy(), /easy-msg-(open|share)/);
  const at = Date.UTC(2025, 11, 25, 23, 45) / 1000; // 서울 08:45
  appKeyed(f, 'pickle', { issued_at: T + 10, last_test: at }); f.now = at + 5;
  await f.refresh();
  assert.match(f.easy(), /<h3[^>]*>새 키로 들어왔습니다 · 08:45</);
  assert.doesNotMatch(f.easy(), /연결이 끝났습니다/);
  await f.click('easy-fix', { role: 'duet', fix: 'wake' });
  assert.equal(f.step(), '듀엣 부르기');
  f.agents[1].oauth.last_tool_call = at + 60; f.now = at + 70;
  await f.refresh();
  assert.match(f.easy(), /<h3[^>]*>듀엣이 왔습니다 · 08:46</);
  assert.match(f.easy(), /예약이 도는지는 다음 예약 시각이 지나야 알 수 있습니다/);
  assert.doesNotMatch(f.easy(), /연결이 끝났습니다|라고 보내면/);
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
});

test('새 키·부르기·번호 승인 · 기록으로만 넘어가고 ‘했어요’가 없다', async () => {
  const f = await room({ now: T, setup: everyone });
  for (const fix of ['key', 'wake']) {
    await f.click('easy-fix', { role: 'pickle', fix });
    await f.click('easy-here');
    assert.doesNotMatch(f.easy(), /했어요/, fix);
  }
  await f.click('easy-pick', { role: 'pickle' });
  await f.click('easy-redo');
  await f.click('easy-here');
  assert.equal(f.step(), '피클에게 연결 부탁하기');
  assert.doesNotMatch(f.easy(), /했어요/);
});

test('여섯 비서의 원래 연결 단계와 판정은 그대로다', async () => {
  for (const site of [false, true]) for (const k of roles) {
    const way = guide.easy.order[site ? 'site' : 'room'][k][0], own = { ...guide.easy.roles[k], ...((site && guide.easy.roles[k].site) || {}) };
    const f = await room({ site });
    await f.click('easy-pick', { role: k });
    assert.equal(f.step(), (way === 'pc' ? guide.easy.pc.steps : own.steps)[0].title, k);
    assert.match(f.easy(), /연결하기<\/h2>[\s\S]*1 \/ 2/);
  }
  // 새 키나 부르기를 하다가 그만두어도 목록의 상태는 바뀌지 않는다
  const f = await room({ now: T, setup: everyone }), rows = () => roles.map((k) => row(f, k));
  const before = rows();
  for (const fix of ['key', 'wake']) {
    await f.click('easy-fix', { role: 'pickle', fix });
    await f.click('easy-home');
    assert.deepEqual(rows(), before, fix);
  }
});

// ── 피클 고치기와 비서 줄 ──
// 여섯 비서가 모두 앱으로 끝까지 연결된 협업실. 피클은 전용 브라우저의 연결 시험, 나머지는 도구를 부른 기록이 있다
const allSet = (agents, rest) => {
  everyone(agents); seenPickle(agents, rest);
  for (const [i, via] of [[3, 'account'], [4, 'oauth'], [5, 'oauth']]) agents[i].activity.history = [{ kind: 'integrated', via, at: T - 8000 }];
};
const mended = (f, t) => { f.now = t + 1; Object.assign(f.agents[0], { last_seen: t }); f.rest[0].native.last_test = t; };
const mendRoom = async (more = {}) => { const f = await room({ ua: mobile, share: share(), now: T, setup: allSet, ...more }); await f.click('easy-pick', { role: 'pickle' }); await f.click('easy-fix', { role: 'pickle', fix: 'fix' }); return f; };
const letterOf = (f) => /id="msg-pickle">([^<]*)</.exec(f.easy())?.[1] || '';

test('피클 고치기 · 글 하나로 두 경우를 함께 부탁하고, 키와 예약은 새로 만들지 않는다', async () => {
  const f = await mendRoom();
  assert.match(f.easy(), /id="easy-title">피클 고치기</);
  assert.equal(f.sent('start').length, 1, '휴대폰에서는 누르는 순간 글을 한 번 만든다');
  assert.match(f.easy(), /id="msg-pickle-share"[^>]*>피클에게 보내기</);
  const letter = letterOf(f);
  assert.ok(letter.includes('https://example.test/agent?join=' + f.agents[0].pair.ticket), letter);
  assert.match(letter, /이미 연결돼 있습니다[\s\S]*연결 시험[\s\S]*연결 요청[\s\S]*6자리[\s\S]*\/agent#automation[\s\S]*연결 시험/);
  // 이미 연결된 화면에는 ‘예약 조회’가 없다. 어느 화면인지 주소로 말한다
  assert.match(letter, /4\. [^\n]*\/agent#automation[^\n]*‘예약 조회’/);
  assert.doesNotMatch(letter, /같은 화면/);
  assert.match(letter, /키와 예약은 새로 만들지 마세요/);
  assert.doesNotMatch(letter, /\[요청 링크\]|api\/v1|irp_|role-api\/pickle\/check/);
  // 노트북은 QR. 글은 휴대폰에서 만든다
  const pc = await mendRoom({ ua: 'Windows NT 10.0', share: null });
  assert.ok(pc.easy().includes(qrSvg('https://example.test/room#connect-pickle-fix' + stampOf(T))));
  assert.equal(pc.sent('start').length, 0);
  const phone = await room({ ua: mobile, share: share(), now: T + 20, setup: allSet, hash: '#connect-pickle-fix' + stampOf(T) });
  await settle();
  assert.match(phone.easy(), /id="easy-title">피클 고치기<[\s\S]*피클에게 보내기/);
  assert.equal(phone.sent('start').length, 1);
  assert.equal(phone.saved().since, T);
});

test('피클 고치기 · 글을 만든 뒤에 온 전용 브라우저의 연결 시험으로만 끝난다', async () => {
  const f = await mendRoom({ ua: 'Windows NT 10.0', share: null });
  // 휴대폰에서 60초 뒤에 글을 만들었다. 그 앞에 온 시험은 이 글의 답이 아니다
  f.rest[0].native.last_test = T + 30; f.agents[0].pair = pairing({ until: T + 60 + 900 }); f.now = T + 61;
  await f.refresh();
  assert.match(f.easy(), /1 \/ 2/);
  assert.doesNotMatch(f.easy(), /들어왔습니다/);
  const at = Date.UTC(2025, 11, 17, 23, 45) / 1000; // 서울 08:45
  f.agents[0].pair.until = at + 600;
  mended(f, at);
  await f.refresh();
  assert.match(f.easy(), /<h3[^>]*>피클이 키 없이 들어왔습니다 · 08:45<\/h3>[\s\S]*정해진 시간에도 스스로 오는지는 다음 예약 때 알 수 있습니다/);
  assert.doesNotMatch(f.easy(), /연결이 끝났습니다/);
  // 새 키는 꼭 필요할 때만, 옅게
  assert.match(f.easy(), /피클이 키가 꼭 필요하다고 할 때만[\s\S]*class="flat"[^>]*data-value="easy-fix"[^>]*data-fix="key"[^>]*>[\s\S]*?새 키로 바꾸기</);
  // 남은 연결 글은 저절로 한 번만 취소한다
  await settle();
  assert.deepEqual(f.sent('deny').map((c) => [c.role, c.ticket]), [['pickle', 't'.repeat(43)]]);
  await f.refresh();
  assert.equal(f.sent('deny').length, 1);
  assert.match(f.easy(), /키 없이 들어왔습니다/);
});

test('피클 고치기 · 키로 들어온 다른 앱이나 예약 조회로는 끝나지 않는다', async () => {
  const f = await mendRoom();
  appKeyed(f, 'pickle', { issued_at: T - 500, last_test: T + 20, last_poll: T + 30, grace: T + 30 });
  Object.assign(f.rest[0].native, { last_poll: T + 40, previous_poll: T + 35, polls: 3 });
  f.agents[0].last_seen = T + 40;
  f.agents[0].activity.history = [{ kind: 'integrated', via: 'browser', at: T + 40 }];
  f.now = T + 50;
  await f.refresh();
  assert.match(f.easy(), /1 \/ 2/);
  assert.doesNotMatch(f.easy(), /들어왔습니다/);
  assert.equal(f.sent('deny').length, 0);
});

test('피클 고치기 · 로그인이 풀려 있었으면 번호를 승인하고, 승인한 뒤에 온 시험으로만 끝난다', async () => {
  const f = await mendRoom();
  // 번호를 기다리는 동안 옛 브라우저가 시험을 눌러도 끝이 아니다
  f.agents[0].pair.waiting = true; mended(f, T + 20);
  await f.refresh();
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  assert.doesNotMatch(f.easy(), /들어왔습니다/);
  field(f, '482915'); f.now = T + 40;
  await approve(f); await f.refresh();
  assert.equal(f.step(), '승인했습니다. 피클이 들어오기를 기다립니다');
  assert.match(f.easy(), /2 \/ 2[\s\S]*피클이 가만있으면[\s\S]*id="easy-msg-share"[^>]*>승인했다고 피클에게 알리기</);
  assert.match(/id="easy-msg"[^>]*>([^<]*)</.exec(f.easy())[1], /승인했습니다[\s\S]*\/agent#automation[\s\S]*연결 시험/);
  mended(f, T + 60);
  await f.refresh();
  assert.match(f.easy(), /피클이 키 없이 들어왔습니다/);
  // 끝난 화면이어도 번호 요청이 오면 번호 칸으로 돌아간다
  f.agents[0].pair = pairing({ waiting: true, until: T + 900 }); f.now = T + 70;
  await f.refresh();
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  assert.doesNotMatch(f.easy(), /들어왔습니다/);
});

test('피클 고치기 · 안 쓴 키가 있어도 고치기가 먼저이고, 키 없이 들어오면 안 쓴 키 줄도 빠진다', async () => {
  const f = await room({ ua: mobile, share: share(), now: T, setup: (agents, rest) => {
    allSet(agents, rest);
    rest[0].app = { revision: 'c'.repeat(40), issued_at: T - 600, last_test: null, last_poll: null, grace: null, polls: 0 };
  } });
  assert.match(strip(f), /새 키를 아직 앱에 넣지 않았습니다/);
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /data-fix="fix"/);
  assert.doesNotMatch(f.easy(), /방금 만든 키|이어 하기/);
  await f.click('easy-fix', { role: 'pickle', fix: 'fix' });
  assert.match(f.easy(), /피클에게 보내기/);
  mended(f, T + 30);
  await f.refresh();
  assert.match(f.easy(), /피클이 키 없이 들어왔습니다/);
  assert.match(strip(f), /이상 없음/);
});

test('피클 고치기 · 연결한 적이 없으면 연결 화면으로, 다른 비서면 다시 연결로 간다', async () => {
  const none = await room({ now: T, hash: '#connect-pickle-fix' });
  await settle();
  assert.equal(none.step(), '피클에게 연결 부탁하기');
  const duet = await room({ now: T, setup: allSet, hash: '#connect-duet-fix' });
  await settle();
  assert.match(duet.easy(), /Claude|듀엣/);
  assert.doesNotMatch(duet.easy(), /고치기 부탁|피클/);
  // 협업실이 쉬는 동안에는 들어와도 기록이 남지 않는다. 먼저 알린다
  const f = await mendRoom();
  assert.doesNotMatch(f.easy(), /기록이 남지 않습니다/);
  f.ctx.pauseState = () => ({ paused: true });
  assert.match(f.easy(), /일시정지 중이라[\s\S]*기록이 남지 않습니다/);
  assert.match(f.easy(), /data-pause="resume"/, '그 자리에서 다시 시작한다');
});

test('피클 고치기 · 시작하자마자 자주 읽어 피클이 다녀가면 곧 끝난다', async () => {
  const f = await room({ ua: 'Windows NT 10.0', now: T, setup: allSet });
  // 단추로 시작했을 때, QR 주소로 열었을 때, 첫 읽기가 1분 뒤로 밀리지 않는다
  await f.click('easy-pick', { role: 'pickle' });
  await f.click('easy-fix', { role: 'pickle', fix: 'fix' });
  mended(f, T + 20);
  assert.equal(await f.tick(), 8000, '고치기 단추');
  assert.match(f.easy(), /피클이 키 없이 들어왔습니다/);
  const g = await room({ ua: mobile, share: share(), now: T, setup: allSet, hash: '#connect-pickle-fix-t' + T.toString(36) });
  await settle();
  assert.equal(g.step(), '피클에게 고치기 부탁하기');
  assert.equal(await g.tick(), 8000, 'QR 주소');
});

test('피클 고치기 · 끝난 뒤 다른 기기에서 또 승인해도 들어온 시각을 그대로 말한다', async () => {
  const f = await mendRoom({ ua: 'Windows NT 10.0', share: null });
  mended(f, T + 30); await f.refresh();
  const said = () => /키 없이 들어왔습니다 · ([^<]*)</.exec(f.easy())?.[1], at = said();
  assert.ok(at);
  Object.assign(f.agents[0], { browser_approved: T + 600, last_seen: null }); f.now = T + 601;
  await f.refresh();
  assert.equal(said(), at);
});

test('피클 고치기 · 목록에 다녀오거나 다른 기기에서 피클 줄을 눌러도 고치던 데로 돌아온다', async () => {
  const f = await mendRoom(), sent = letterOf(f);
  assert.match(sent, /이음 피클 · 고치기/);
  await f.click('easy-home');
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /id="easy-title">피클 고치기</);
  assert.equal(letterOf(f), sent, '보낸 글 그대로');
  assert.equal(f.sent('start').length, 1);
  mended(f, T + 30); await f.refresh();
  assert.match(f.easy(), /피클이 키 없이 들어왔습니다/);
  // 휴대폰에서 만든 글이 살아 있을 때 노트북에서 피클 줄을 누른 경우. 번호를 승인한 뒤에도 고치기로 이어진다
  const pc = await room({ now: T + 60, setup: (agents, rest) => { allSet(agents, rest); agents[0].pair = pairing({ until: T + 900 }); } });
  await pc.click('easy-pick', { role: 'pickle' });
  assert.match(pc.easy(), /id="easy-title">피클 고치기<[\s\S]*class="to-phone easy-scan"/);
  pc.agents[0].pair.waiting = true; await pc.refresh();
  field(pc, '482915'); await approve(pc); await pc.refresh();
  assert.equal(pc.step(), '승인했습니다. 피클이 들어오기를 기다립니다');
  assert.doesNotMatch(pc.easy(), /예약 작업을 매일/);
  // 처음 연결을 끝내지 못한 피클이면 지금처럼 연결로 이어진다. 예약 글까지 보내야 한다
  const half = await room({ now: T + 60, ua: mobile, share: share(), setup: (agents, rest) => { allSet(agents, rest); rest[0].native.last_test = null; agents[0].activity.history = []; agents[0].pair = pairing({ until: T + 900 }); } });
  await half.click('easy-pick', { role: 'pickle' });
  assert.match(half.easy(), /id="easy-title">피클 연결하기</);
});

test('피클 처음 연결 · 이미 연결된 브라우저가 글을 열었다면 어떻게 할지 ‘안 돼요’에 있다', async () => {
  const f = await room({ ua: mobile, share: share(), now: T });
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /‘이미 연결돼 있습니다’라고 해요<\/dt><dd>[^<]*‘다른 비서 고르기’/);
  // 그대로 따라 하면 끝난다. 예) 승인은 됐는데 예약 글을 보내기 전에 ‘앞 단계’로 돌아가 글을 새로 만든 경우
  const g = await room({ ua: mobile, share: share(), now: T, setup: (agents, rest) => { allSet(agents, rest); rest[0].native.last_test = null; agents[0].activity.history = []; } });
  await g.click('easy-pick', { role: 'pickle' });
  await g.click('easy-back', { step: 'connect' });
  await g.press('start', { value: 'pickle' });
  mended(g, T + 30); await g.refresh();
  assert.doesNotMatch(g.easy(), /들어왔습니다|끝났습니다/, '번호를 승인하기 전에는 스스로 끝내지 않는다');
  await g.click('easy-home');
  assert.match(row(g, 'pickle'), /연결됨/);
  await g.click('easy-pick', { role: 'pickle' });
  assert.match(g.easy(), /피클이 키 없이 들어왔습니다/);
});

test('피클 처음 연결 · 예약 글까지 보내야 끝난다', async () => {
  const f = await room({ ua: mobile, share: share(), now: T });
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(letterOf(f), /예약하지 마세요/);
  f.agents[0].pair.waiting = true; await f.refresh();
  field(f, '482915'); await approve(f);
  // 승인한 브라우저가 업무함을 연 것만으로는 끝이 아니다
  f.agents[0].last_seen = T + 30; f.now = T + 31;
  await f.refresh();
  assert.equal(f.step(), '피클에게 메시지 보내기');
  assert.match(/id="easy-msg"[^>]*>([^<]*)</.exec(f.easy())[1], /예약 작업을 매일 한 건 만드세요/);
  assert.doesNotMatch(f.easy(), /끝났습니다/);
  mended(f, T + 60);
  await f.refresh();
  assert.match(f.easy(), /피클 연결이 끝났습니다/);
});

// 끝난 화면에서 고칠 때 누르는 단추들. 예) ['피클이 안 돼요 · 고치기']
const mends = (f) => [...(/<div class="easy-row" id="easy-mend">([\s\S]*?)<\/div>/.exec(f.easy())?.[1] || '').matchAll(/<button[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]*)</g)].map((m) => m[1].trim());

test('비서 줄 · 비서마다 정한 단추만 보인다', async () => {
  const again = ['다시 연결'], want = { pickle: ['피클이 안 돼요 · 고치기'], duet: again, muse: ['앱에서 이음이 안 돼요 · 다시 연결', '키가 안 맞는다고 해요 · 새 키로 바꾸기'], dots: again, gemini: again, grok: again };
  const f = await room({ now: T, setup: allSet });
  assert.match(f.easy(), /앱에서 안 되는 비서가 있으면 그 줄을 누르세요/);
  for (const k of roles) {
    await f.click('easy-pick', { role: k });
    assert.match(f.easy(), /연결이 끝났습니다/, k);
    assert.deepEqual(mends(f), want[k], k);
    assert.doesNotMatch(f.easy(), /처음부터 다시/, k);
    assert.doesNotMatch(/<div class="easy-row" id="easy-mend">[\s\S]*?<\/div>/.exec(f.easy())[0], /class="primary"/, '잘 되는 화면에는 진한 단추가 없다');
  }
  // 컴퓨터로 연결한 비서는 앱의 키나 전용 브라우저와 상관없다
  const pc = await room({ devices: [device('pickle'), device('muse')] });
  for (const k of ['pickle', 'muse']) { await pc.click('easy-pick', { role: k }); assert.deepEqual(mends(pc), again, 'PC ' + k); }
  // ChatGPT에 만든 협업실에는 앱이 키로 들어오지 못한다. 새 키 단추가 없다
  const site = await mendRoom({ site: true });
  assert.match(site.easy(), /id="easy-title">피클 고치기</);
  assert.doesNotMatch(site.easy(), /새 키 만들기/);
  // 연결한 비서가 없으면 그 말도 없다
  assert.doesNotMatch((await room()).easy(), /앱에서 안 되는 비서/);
  assert.doesNotMatch(read('ui/easy.js') + read('shared/guide.json') + read('ui/automation.js') + read('ui/help.js'), /처음부터 다시/);
});

test('비서 줄 · 연결이 끝난 비서도 고치기로 갈 수 있다', async () => {
  const f = await room({ now: T, setup: allSet });
  await f.click('easy-pick', { role: 'muse' });
  assert.match(f.easy(), /data-value="easy-fix"[^>]*data-role="muse"[^>]*data-fix="key"/);
  await f.click('easy-fix', { role: 'muse', fix: 'key' });
  assert.equal(f.step(), '새 조회 키 만들기');
  await f.click('easy-pick', { role: 'muse' });
  await f.click('easy-redo');
  assert.match(f.easy(), /id="easy-title">뮤즈 다시 연결</);
  // 다시 연결해야 하는 비서는 목록 맨 위로 온다
  f.agents[5].app = { app: 'Grok', authorized_at: T - 99999, last_tool_call: T - 90000, access_expired: true, refresh_available: false };
  await f.click('easy-home'); await f.refresh();
  assert.match(row(f, 'grok'), /끊겼습니다/);
  assert.deepEqual([...f.easy().matchAll(/id="easy-pick-([a-z]+)"/g)].map((m) => m[1]).slice(0, 2), ['grok', 'pickle']);
});

test('키 단추 · 쓰던 키가 있으면 ‘새 키로 바꾸기’, 없으면 ‘새 키 만들기’로 부른다', async () => {
  for (const held of [false, true]) {
    const f = await room({ now: T, setup: (agents, rest) => { allSet(agents, rest); if (held) for (const r of rest) r.app = { revision: 'c'.repeat(40), issued_at: T - 600, last_test: T - 500, last_poll: T - 500, grace: null, polls: 1 }; } });
    for (const k of roles) await f.click('flow-key', { role: k });
    const named = [...f.page().matchAll(/data-value="rest-issue"[^>]*>(?:<svg[\s\S]*?<\/svg>)?([^<]*)</g)].map((m) => m[1].trim());
    assert.deepEqual([...new Set(named)], [held ? '새 키로 바꾸기' : '새 키 만들기']);
    assert.doesNotMatch(f.page(), />\s*조회 키 (발급|교체)</);
    await f.click('rest-issue', { role: 'duet' });
    assert.match(modalOf(f).innerHTML, /듀엣 새 키 만들기[\s\S]*id="ac-rest-confirm"[^>]*>[\s\S]*?새 키 만들기</);
  }
});

test('듀엣 처음 연결 · 채워진 창에는 협업실 주소만 들어간다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'duet' });
  assert.equal(f.step(), 'Claude에 이음 넣기');
  const [, href] = /<a class="easy-link primary"[^>]*href="([^"]*)"[^>]*>Claude에서 이음 추가하기 ↗</.exec(f.easy()) || [];
  const url = new URL(href.replaceAll('&amp;', '&'));
  assert.equal(url.origin + url.pathname, 'https://claude.ai/customize/connectors');
  assert.deepEqual([...url.searchParams], [['modal', 'add-custom-connector'], ['connectorName', '이음'], ['connectorUrl', 'https://example.test/bridge']]);
  assert.match(f.easy(), /이름과 주소가 채워진 창/);
  // 창이 비어 나오면 직접 넣을 수 있게 주소 복사도 옅게 둔다
  assert.match(f.easy(), /id="easy-url" hidden>https:\/\/example\.test\/bridge</);
  // 휴대폰에서 되는지는 확인하지 못했다. 컴퓨터로 주소 보내기가 먼저다
  const phone = await room({ ua: mobile, share: share() });
  await phone.click('easy-pick', { role: 'duet' });
  assert.doesNotMatch(phone.easy(), /add-custom-connector/);
});

test('다시 연결 · 채워진 창을 쓰지 않고, 주소를 또 넣으라고 하지 않는다', async () => {
  const opens = { duet: ['Claude', 'https://claude.ai/customize/connectors'], muse: ['뮤즈', 'https://muse.ai'], dots: ['ChatGPT', 'https://chatgpt.com/plugins'], gemini: ['Gemini', 'https://gemini.google.com/apps'], grok: ['Grok', 'https://grok.com/connectors'] };
  const first = Object.fromEntries(Object.keys(opens).map((k) => [k, guide.easy.roles[k].steps[0].title]));
  for (const [k, [app, url]] of Object.entries(opens)) {
    const f = await room({ now: T, setup: allSet });
    await f.click('easy-pick', { role: k });
    await f.click('easy-redo');
    const html = f.easy();
    assert.match(html, new RegExp(`id="easy-title">${{ duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }[k]} 다시 연결<`), k);
    assert.equal(f.step(), app + '에서 이음 다시 연결하기', k);
    assert.match(html, /주소를 또 넣지 마세요/, k);
    assert.ok(html.includes(`href="${url}"`), k + ' 여는 주소');
    assert.match(html, new RegExp(`class="easy-link primary"[^>]*>${app} 열기 ↗<`), k);
    assert.doesNotMatch(html, /add-custom-connector|주소 복사|id="easy-url"|준비물/, k);
    // 다른 기기에서 같은 주소를 열어도 다시 연결 글이다
    const other = await room({ now: T + 20, setup: allSet, hash: '#connect-' + k + stampOf(T) });
    await settle();
    assert.equal(other.step(), app + '에서 이음 다시 연결하기', k + ' 다른 기기');
    // 목록에 없다고 할 때만 처음 연결 글
    assert.match(html, /class="flat"[^>]*id="easy-unlisted"[^>]*>목록에 이음이 없어요</, k);
    await f.click('easy-unlisted');
    assert.equal(f.step(), first[k], k);
    assert.match(f.easy(), /다시 연결<\/h2>/, k);
    const kept = await room({ now: T, setup: allSet, saved: f.saved() });
    assert.equal(kept.step(), first[k], '새로 고쳐도 그대로');
  }
  // ‘끊겼습니다’ 줄을 눌러도 같은 글이고, 예전 메시지 기록으로 끝났다고 하지 않는다
  const f = await room({ now: T, setup: (agents, rest) => { allSet(agents, rest); agents[4].app = { app: 'Gemini', authorized_at: T - 99999, last_tool_call: T - 90000, access_expired: true, refresh_available: false }; } });
  assert.match(row(f, 'gemini'), />다시 연결</);
  await f.click('easy-pick', { role: 'gemini' });
  assert.equal(f.step(), 'Gemini에서 이음 다시 연결하기');
  Object.assign(f.agents[4].app, { authorized_at: T + 20, access_expired: false }); f.now = T + 21;
  await f.refresh();
  assert.equal(f.step(), '제미나이에게 메시지 보내기');
  assert.match(f.easy(), /제미나이 다시 연결<\/h2>/, '승인한 뒤에도 제목이 바뀌지 않는다');
  // 처음 연결하는 비서에는 다시 연결 글이 나오지 않는다
  const fresh = await room({ now: T, hash: '#connect-grok' + stampOf(T - 30) });
  await settle();
  assert.equal(fresh.step(), 'Grok에 이음 넣기');
});

test('닷츠 · 앱 승인만으로는 끝나지 않고 메시지가 들어와야 끝난다', async () => {
  for (const again of [false, true]) {
    const f = await room({ now: T, setup: again ? allSet : null });
    await f.click('easy-pick', { role: 'dots' });
    if (again) await f.click('easy-redo');
    f.agents[3].app = { app: 'ChatGPT', authorized_at: T + 10, last_tool_call: null }; f.now = T + 11;
    await f.refresh();
    assert.equal(f.step(), '닷츠에게 메시지 보내기');
    assert.doesNotMatch(f.easy(), /끝났습니다/);
    f.agents[3].activity.history = [{ kind: 'integrated', via: 'account', at: T + 30 }]; f.now = T + 31;
    await f.refresh();
    assert.match(f.easy(), /닷츠 연결이 끝났습니다/);
  }
});

test('준비물 · 확인하지 않은 요금제를 말하지 않고, 제미나이의 조건과 닷츠에 키가 필요 없음을 알린다', async () => {
  assert.doesNotMatch(JSON.stringify(guide.easy), /유료|무료 계정에는 없습니다/);
  const need = async (k) => { const f = await room(); await f.click('easy-pick', { role: k }); return f.easy(); };
  for (const k of ['dots', 'grok']) assert.match(await need(k), /준비물[\s\S]*요금제에 따라[\s\S]*없을 수 있습니다/, k);
  assert.match(await need('gemini'), /class="easy-gate"[\s\S]*미국[\s\S]*영어[\s\S]*만 18세 이상[\s\S]*개인 계정[\s\S]*컴퓨터에 설치해서 연결/);
  assert.match(await need('dots'), /키는 필요 없습니다/);
  // 새 키를 만들러 온 닷츠에게도 먼저 말한다
  const f = await room({ now: T, setup: allSet });
  await f.click('easy-fix', { role: 'dots', fix: 'key' });
  assert.match(f.easy(), /ChatGPT로만 쓰면 키는 필요 없습니다[\s\S]*id="easy-issue"/);
  await f.click('easy-pick', { role: 'dots' }); await f.click('easy-redo');
  assert.match(f.easy(), /키는 필요 없습니다/);
});

test('휴대폰의 닷츠 · 컴퓨터가 없으면 이음 서버에 맡길 수 있다고, 다른 AI이고 요금이 나올 수 있음을 먼저 알리고 그 자리에서 맡긴다', async () => {
  const lanes = (ok, runner = null) => Object.fromEntries(roles.map((k) => [k, { runner, server: ok ? { ok: true } : { ok: false, why: 'Workers AI 연결이 없습니다' } }]));
  for (const again of [false, true]) {
    const f = await room({ now: T, ua: phoneUa, share: share(), runners: lanes(true), setup: again ? allSet : undefined });
    await f.click('easy-pick', { role: 'dots' });
    if (again) await f.click('easy-redo');
    assert.match(f.easy(), /아래 단추로 주소를 보내고, 컴퓨터에서 그 주소를 여세요[\s\S]*>컴퓨터로 주소 보내기<[\s\S]*ChatGPT가 아닌 다른 AI[\s\S]*요금이 나올 수 있습니다[\s\S]*class="flat"[^>]*data-value="easy-server"[^>]*>이음 서버에 맡기기</);
    assert.equal(f.sent('runnerset').length, 0);
    f.runners.dots.runner = 'server';
    await f.click('easy-server', { role: 'dots' });
    assert.deepEqual(f.sent('runnerset').map((c) => [c.role, c.runner]), [['dots', 'server']]);
    assert.match(f.easy(), /이음 서버가 닷츠를 맡았습니다/);
    assert.doesNotMatch(f.easy(), />이음 서버에 맡기기</);
  }
  // 서버가 맡을 수 없는 협업실에서는 되지 않는 단추 대신 까닭만
  const none = await room({ ua: phoneUa, share: share(), runners: lanes(false) }); await none.click('easy-pick', { role: 'dots' });
  assert.match(none.easy(), /컴퓨터가 없으면 나중에 하세요/);
  assert.doesNotMatch(none.easy(), />이음 서버에 맡기기<|Workers AI/);
  const f = await room({ ua: phoneUa, share: share(), runners: lanes(true) });
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /컴퓨터에서 그 주소를 여세요/);
  assert.doesNotMatch(f.easy(), /이음 서버에 맡기기/);
  // 컴퓨터 화면과 ChatGPT에 만든 협업실에는 없다
  const pc = await room({ runners: lanes(true) }); await pc.click('easy-pick', { role: 'dots' });
  assert.doesNotMatch(pc.easy(), /이음 서버에 맡기기/);
  const site = await room({ ua: phoneUa, share: share(), site: true, runners: lanes(true) }); await site.click('easy-pick', { role: 'dots' });
  assert.doesNotMatch(site.easy(), /이음 서버에 맡기기|컴퓨터가 없으면/);
});

test('듀엣 다시 연결 · 전에 자동으로 부르던 듀엣에게만 Claude 열쇠를 다시 넣으라고 한다', async () => {
  for (const before of [true, false]) {
    const f = await room({ now: T, setup: allSet, ...(before ? { duetLog: [{ at: T - 900, outcome: 'ok', detail: '루틴 호출 접수 · 1건' }] } : {}) });
    await f.click('easy-pick', { role: 'duet' });
    assert.doesNotMatch(f.easy(), /열쇠/, '다시 연결한 때에만');
    await f.click('easy-redo');
    Object.assign(f.agents[1].oauth, { authorized_at: T + 10, last_tool_call: T + 20 }); f.now = T + 21;
    await f.refresh();
    assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
    if (before) assert.match(f.easy(), /Claude 열쇠가 지워집니다[\s\S]*class="primary"[^>]*data-value="duet-key"[^>]*>[\s\S]*?Claude 열쇠 넣기</);
    else { assert.doesNotMatch(f.easy(), /열쇠|혼자서도 일하게 하기/); assert.match(f.easy(), /id="easy-auto"[\s\S]*data-value="method"[^>]*data-role="duet"[^>]*>[\s\S]*?호출 연결 창 열기/); }
  }
});

// ── 보내기 단추와 QR ──
const phoneUa = 'Mozilla/5.0 (Linux; Android 15) Mobile';
const share = (result) => { const sent = [], fn = async (data) => { sent.push(data); if (result) throw Object.assign(Error('browser text'), { name: result }); }; return Object.assign(fn, { sent }); };

test('노트북 · 할 일이 휴대폰 앱에 있으면 QR이 맨 위이고, 이 컴퓨터에서 하기는 그 아래다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'pickle' });
  const html = f.easy(), qr = html.indexOf(qrSvg('https://example.test/room#connect-pickle'));
  assert.ok(qr > html.indexOf('id="easy-step"') && qr < html.indexOf('이 컴퓨터에서 하기'));
  assert.doesNotMatch(html, /id="easy-start"|<div class="easy-row">\s*<\/div>/);
  await f.click('easy-here');
  assert.match(f.easy(), /id="easy-start"/);
  assert.match(f.easy(), /<summary>휴대폰에서 이어 하기<\/summary>/, 'QR은 접어서 남긴다');
  assert.equal(f.saved().local, true, '새로 고쳐도 고른 기기에서 이어 간다');
  await f.click('easy-pick', { role: 'pickle' });
  assert.doesNotMatch(f.easy(), /id="easy-start"/);
  // 휴대폰에는 QR이 없고 바로 할 수 있다
  const phone = await room({ ua: phoneUa });
  await phone.click('easy-pick', { role: 'pickle' });
  assert.match(phone.easy(), /id="msg-pickle"/);
  assert.doesNotMatch(phone.easy(), /easy-scan|이 컴퓨터에서 하기/);
});

test('휴대폰 · 컴퓨터 웹에서 하는 단계는 컴퓨터로 주소 보내기가 먼저다', async () => {
  for (const k of ['duet', 'dots']) {
    const send = share(), f = await room({ ua: phoneUa, share: send });
    await f.click('easy-pick', { role: k });
    assert.match(f.easy(), /컴퓨터에서 합니다[\s\S]*class="primary"[^>]*id="easy-share"[^>]*>컴퓨터로 주소 보내기</);
    assert.doesNotMatch(f.easy(), /id="easy-url-open"/);
    await f.click('easy-share');
    assert.equal(send.sent[0].url, 'https://example.test/room#connect-' + k);
    const opens = k === 'duet' ? />Claude에서 이음 추가하기 ↗</ : /id="easy-url-open"/;
    await f.click('easy-here');
    assert.match(f.easy(), opens, '이 휴대폰에서 하기');
    // 컴퓨터에서는 QR을 내지 않는다
    const pc = await room();
    await pc.click('easy-pick', { role: k });
    assert.doesNotMatch(pc.easy(), /휴대폰에서 이어 하기|easy-scan/);
    assert.match(pc.easy(), opens);
  }
});

test('보내기 · 공유 창을 닫아도 보냈다고 하지 않는다', async () => {
  const open = async (send) => {
    const f = await room({ ua: phoneUa, share: send, setup: joinedPickle, now: T });
    await f.click('easy-fix', { role: 'pickle', fix: 'wake' });
    assert.match(f.easy(), /id="easy-msg-share"[^>]*>피클에게 보내기<[\s\S]*id="easy-msg-btn"[^>]*>[\s\S]*?복사</);
    f.nodes.set('#easy-msg', { textContent: '보낼 글', hidden: true });
    await f.tap('easy-msg-share');
    return f;
  };
  const closed = await open(share('AbortError'));
  assert.equal(closed.said(), '');
  assert.doesNotMatch(closed.easy(), /보냈습니다/);
  const send = share(), done = await open(send);
  assert.deepEqual({ ...send.sent[0] }, { text: '보낼 글' });
  assert.equal(done.said(), '보낸 뒤 피클의 답을 기다립니다');
  // 공유 창이 아예 안 열리면 글을 펼쳐 준다
  const broken = await open(share('NotAllowedError'));
  assert.match(broken.said(), /복사/);
  assert.equal(broken.nodes.get('#easy-msg').hidden, false);
});

test('보내기 · 공유 창을 못 쓰면 복사 단추만 보인다', async () => {
  const f = await room({ ua: phoneUa, setup: joinedPickle, now: T });
  await f.click('easy-fix', { role: 'pickle', fix: 'wake' });
  assert.doesNotMatch(f.easy(), /보내기<|easy-msg-share|easy-msg-open/);
  assert.match(f.easy(), /class="primary" data-action="clip"[^>]*id="easy-msg-btn"[^>]*>[\s\S]*?메시지 복사</);
  // 컴퓨터의 공유 창에는 피클 앱이 없다
  const pc = await room({ setup: joinedPickle, now: T, share: share() });
  await pc.click('easy-fix', { role: 'pickle', fix: 'wake' });
  await pc.click('easy-here');
  assert.doesNotMatch(pc.easy(), /easy-msg-share/);
});

test('복사하고 열기 · 누른 순간 복사하고 진짜 링크로 앱을 연다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /<a class="easy-link primary" id="easy-url-open" href="https:\/\/grok\.com\/connectors" target="_blank" rel="noopener noreferrer"[^>]*>주소 복사하고 Grok 열기 ↗<\/a>/);
  f.nodes.set('#easy-url', { textContent: 'https://example.test/mcp', hidden: true });
  assert.equal(await f.tap('easy-url-open'), false, '여는 것을 막지 않는다');
  assert.deepEqual(f.copied, ['https://example.test/mcp']);
  // 두 번째 단계는 대화를 바로 연다
  const chats = { duet: 'https://claude.ai/new', muse: 'https://muse.ai', dots: 'https://chatgpt.com/', gemini: 'https://gemini.google.com', grok: 'https://grok.com' };
  for (const [k, url] of Object.entries(chats)) {
    const g = await room({ setup: (agents) => { agents[roles.indexOf(k)][k === 'duet' ? 'oauth' : 'app'] = { app: '앱', authorized_at: clock, last_tool_call: null }; } });
    await g.click('easy-pick', { role: k });
    assert.ok(g.easy().includes(`id="easy-msg-open" href="${url}"`), k);
  }
  assert.equal(guide.easy.roles.pickle.chat, undefined, '피클은 여는 주소가 확인되지 않았다');
});

test('복사하고 열기 · 복사가 안 되면 앱을 열지 않고 글을 펼친다', async () => {
  const f = await room({ ua: phoneUa });
  await f.click('easy-pick', { role: 'grok' });
  f.copyOk = false;
  f.nodes.set('#easy-url', { textContent: 'https://example.test/mcp', hidden: true });
  assert.equal(await f.tap('easy-url-open'), true);
  assert.equal(f.nodes.get('#easy-url').hidden, false);
  // 저절로 다시 그려도 펼친 글이 남고, 이제는 여는 단추가 된다
  assert.match(f.easy(), /id="easy-url-open"[^>]*>Grok 열기 ↗<[\s\S]*길게 눌러 복사하세요[\s\S]*id="easy-url">https:\/\/example\.test\/mcp</);
  assert.doesNotMatch(f.easy(), /data-send="open"/);
});

test('QR·주소·보낼 글·기억 칸에 키·확인 번호·로그인 값이 없다', async () => {
  const ticket = 'k'.repeat(43), secret = new RegExp(`irp_|ieum_[a-f0-9]{20}|Bearer (?!\\[)|\\b\\d{6}\\b|session|cookie|a{40}|482915`, 'i');
  for (const [ua, send] of [['Windows NT 10.0', null], [phoneUa, share()]]) for (const k of roles) for (const fix of ['', 'key', 'wake', 'fix', 'made']) {
    const f = await room({ ua, share: send, now: T, setup: (agents, rest) => {
      everyone(agents);
      agents[0].pair = { ticket, until: T + 500, waiting: false, mark: '' };
      rest[0].app = { revision: 'a'.repeat(40), issued_at: T - 50, last_test: null, last_poll: null, grace: null };
    } });
    if (fix) await f.click('easy-fix', { role: k, fix: fix === 'made' ? 'key' : fix }); else { await f.click('easy-pick', { role: k }); await f.click('easy-redo'); }
    if (fix === 'made') { appKeyed(f, k, { issued_at: T + 1 }); f.now = T + 2; await f.refresh(); }
    for (const here of [false, true]) {
      if (here) await f.click('easy-here');
      const html = f.easy(), hidden = [...html.matchAll(/<span id="[^"]+"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]).join('\n');
      assert.doesNotMatch(hidden, secret, k + fix);
      assert.doesNotMatch(f.run('JSON.stringify(localStorage.getItem("ieum-easy"))'), secret, k + fix);
      assert.ok(!String(f.run('localStorage.getItem("ieum-easy")')).includes(ticket));
    }
    // 휴대폰에서 컴퓨터로 보내는 주소와 QR 주소는 같은 주소다: 비서·할 일·시각만 담는다
    if (send && /id="easy-share"/.test(f.easy())) { await f.click('easy-share'); assert.match(send.sent.at(-1).url, /^https:\/\/example\.test\/room#connect-[a-z]+(-(pc|key|wake|fix))?(-t[0-9a-z]{6,7})?$/); }
  }
});

test('QR 안내 · 패스키·Access·Sites가 서로 다른 로그인 방법을 말한다', async () => {
  const box = async (more) => { const f = await room(more); await f.click('easy-pick', { role: 'pickle' }); return /<div class="[^"]*easy-scan[\s\S]*?<div class="easy-row"/.exec(f.easy())[0]; };
  const passkey = await box({}), access = await box({ access: true }), site = await box({ site: true });
  // 무엇을 하는 단추인지와 언제 누르는지를 단추 바로 앞에 적는다
  assert.match(passkey, /이 휴대폰으로 이음에 들어온 적이 없으면 먼저 누르세요<\/p>\s*<button[^>]*data-sec="passkey-add" data-phone="1" data-stay="1"[^>]*>이 휴대폰이 처음이에요</);
  assert.match(access, /처음이면 휴대폰에서 한 번 로그인하세요\. 로그인한 뒤 QR을 한 번 더 찍으세요/);
  assert.match(site, /처음이면 휴대폰에서 ChatGPT 계정으로 로그인하세요\. 로그인한 뒤 QR을 한 번 더 찍으세요/);
  for (const t of [access, site]) assert.doesNotMatch(t, /passkey-add|지문|패스키/);
});

test('휴대폰 등록 · 끝나면 QR 아래에서 다시 찍으라고 알리고 연결 화면에 머문다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'pickle' });
  f.ctx.automationCenter.phoneAdded();
  const html = f.easy();
  assert.ok(html.indexOf('등록했습니다. 위 QR을 다시 찍으세요') > html.indexOf('<svg viewBox'));
  await f.click('easy-pick', { role: 'pickle' });
  assert.doesNotMatch(f.easy(), /등록했습니다/);
});

test('피클 번호 칸 · 승인 요청이 와 있으면 노트북도 QR 대신 번호 칸을 보여 준다', async () => {
  const f = await room({ setup: (agents) => { agents[0].pair = { ticket: 't'.repeat(43), until: clock + 500, waiting: true }; } });
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  assert.doesNotMatch(f.easy(), /easy-scan/);
  assert.equal(f.ctx.automationCenter.marking('pickle'), true);
  // 보낼 글만 만들어 둔 때는 QR이 먼저이고, 번호 칸이 있다고 하지 않는다
  const sent = await room({ setup: (agents) => { agents[0].pair = { ticket: 't'.repeat(43), until: clock + 500, waiting: false }; } });
  await sent.click('easy-pick', { role: 'pickle' });
  assert.match(sent.easy(), /easy-scan/);
  assert.equal(sent.ctx.automationCenter.marking('pickle'), false);
});

// ── 피클 연결: 번호 한 번, 승인 한 번 ──
const mobile = 'Mozilla/5.0 (Linux; Android 15) Mobile';
const pairing = (more = {}) => ({ ticket: 't'.repeat(43), until: clock + 500, waiting: false, ...more });
const field = (f, value) => { const el = f.ctx.document.querySelector('#pair-mark-pickle'); if (value !== undefined) el.value = value; return el; };
// 브라우저로 연결했고 시험 기록도 있는 피클
const seenPickle = (agents, rest) => { Object.assign(agents[0], { connected: true, last_seen: T - 9000, browser_approved: T - 90000, browser_expires: T - 9000 + 60 * 86400 }); rest[0].native.last_test = T - 9000; };
const approve = (f) => f.press('approve', { value: 'pickle', ticket: f.agents[0].pair?.ticket || 'gone' });

test('피클 노트북 화면 · QR이 맨 위이고 요청이 오면 번호 칸으로 바뀐다', async () => {
  for (const ua of ['Windows NT 10.0', mobile]) {
    const f = await room({ ua });
    await f.click('easy-pick', { role: 'pickle' });
    if (ua !== mobile) assert.match(f.easy(), /easy-scan[\s\S]*이 컴퓨터에서 하기/);
    assert.match(f.easy(), /class="easy-wait"[^>]*>피클이 요청하면 번호 칸이 저절로 나옵니다</, '번호를 여기에서도 적을 수 있음을 미리 알린다');
    f.agents[0].pair = pairing({ waiting: true });
    await f.refresh();
    assert.doesNotMatch(f.easy(), /easy-scan|이 컴퓨터에서 하기/, ua);
    assert.match(f.easy(), /<label class="pair-mark-field"[^>]*>피클 화면의 여섯 자리 번호를 적으세요<input id="pair-mark-pickle"/);
    assert.match(f.easy(), /data-action="approve"[^>]*data-value="pickle"[^>]*data-ticket="t{43}"[^>]*>[\s\S]*?승인<\/button>/);
    assert.match(f.easy(), /class="easy-wait"[^>]*>승인하면 저절로 넘어갑니다. 지문이나 PIN을 한 번 더 묻습니다</);
    assert.equal(f.page().split('data-action="approve"').length, 2, '승인 단추는 하나뿐');
    assert.doesNotMatch(f.page(), /번호 확인 · 승인|data-action="review"/);
  }
});

test('띠에서 온 승인 · 번호 칸이 실제로 있고 거기에 초점이 간다', async () => {
  // 안내를 열어 두지 않았으면 그 비서의 원래 연결 상자로
  const f = await room({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } });
  assert.match(f.page(), /브라우저 승인 요청[\s\S]*data-value="access"/);
  assert.equal(f.ctx.automationCenter.marking('pickle'), false);
  await f.click('access', { role: 'pickle' });
  assert.match(f.page().slice(f.page().indexOf('id="ops-connection-pickle"')), /id="pair-mark-pickle"/);
  assert.equal(f.focused, '#pair-mark-pickle');
  // 안내에서 받고 있으면 그 칸으로
  await f.click('easy-pick', { role: 'pickle' });
  f.focused = '';
  await f.click('access', { role: 'pickle' });
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  assert.equal(f.focused, '#pair-mark-pickle');
  // 보낼 글만 있는 동안에는 번호 칸이 있다고 하지 않고, 같은 글을 두 번 그리지도 않는다
  f.agents[0].pair = pairing();
  await f.refresh();
  await f.click('easy-here');
  assert.match(f.easy(), /id="msg-pickle"/);
  assert.equal(f.ctx.automationCenter.marking('pickle'), false);
  assert.equal(f.page().split('id="msg-pickle"').length, 2);
  assert.match(f.page().slice(f.page().indexOf('id="ops-connection-pickle"')), /맨 위 ‘비서 연결하기’에서 이어서 하세요/);
});

test('저절로 시작 · 처음 한 번만 하고 취소·만료 뒤에는 단추로만 다시 만든다', async () => {
  const f = await room({ ua: mobile, share: share(), hash: '#connect-pickle' });
  await settle();
  assert.deepEqual(f.sent('start'), [{ path: '/api/start', role: 'pickle' }]);
  assert.match(f.easy(), /id="msg-pickle-share"[^>]*>피클에게 보내기</, '열자마자 보낼 수 있다');
  assert.doesNotMatch(f.easy(), /‘연결 시작’|id="easy-start"/);
  assert.ok(!JSON.stringify(f.saved()).includes(f.agents[0].pair.ticket), '연결 글의 주소는 기억하지 않는다');
  // 취소
  await f.press('deny', { value: 'pickle', ticket: f.agents[0].pair.ticket });
  await f.refresh();
  assert.match(f.easy(), /앞에 보낸 메시지는 취소됐습니다[\s\S]*>새 메시지 만들기<\/button>/);
  assert.doesNotMatch(f.easy(), /시간이 지났습니다/);
  // 같은 QR을 또 찍어도, 새로 고쳐도 저절로 만들지 않는다
  await f.link('#connect-pickle');
  assert.match(f.easy(), />새 메시지 만들기<\/button>/);
  const again = await room({ ua: mobile, saved: f.saved() });
  await settle();
  assert.match(again.easy(), />새 메시지 만들기<\/button>/);
  assert.deepEqual([f.sent('start').length, again.sent('start').length], [1, 0]);
  // 단추로는 다시 만든다. 15분이 지나면 다시 단추가 나온다
  await f.press('start', { value: 'pickle' });
  assert.match(f.easy(), /id="msg-pickle"/);
  f.now = clock + 1000;
  await f.ctx.automationCenter.refresh();
  assert.match(f.easy(), /시간이 지났습니다[\s\S]*>새 메시지 만들기<\/button>/, '기한이 지난 글은 보내게 하지 않는다');
  assert.equal(f.sent('start').length, 2);
});

test('저절로 시작 · 다시 연결하는 QR이면 그때 한 번 만든다', async () => {
  const f = await room({ ua: mobile, now: T + 60, setup: joinedPickle, hash: '#connect-pickle' + stampOf(T) });
  await settle();
  assert.equal(f.step(), '피클에게 연결 부탁하기');
  assert.equal(f.sent('start').length, 1);
  await f.link('#connect-pickle' + stampOf(T));
  assert.equal(f.sent('start').length, 1);
  f.agents[0].pair = null;
  await f.refresh();
  await f.link('#connect-pickle' + stampOf(T + 30));
  assert.equal(f.sent('start').length, 2);
});

test('저절로 시작 · 노트북, 이미 있는 요청, 끝난 연결, 읽지 못한 때에는 만들지 않는다', async () => {
  const none = async (more, note, look) => { const f = await room({ ua: mobile, hash: '#connect-pickle', ...more }); await settle(); assert.equal(f.sent('start').length, 0, note); if (look) assert.match(f.easy(), look, note); return f; };
  await none({ ua: 'Windows NT 10.0' }, '노트북은 QR만', /easy-scan/);
  await none({ setup: (agents) => { agents[0].pair = pairing(); } }, '보낸 글이 살아 있음', /id="msg-pickle"/);
  await none({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } }, '번호를 적을 차례', /id="pair-mark-pickle"/);
  await none({ now: T, setup: (agents) => { joinedPickle(agents); agents[0].activity.history = [{ kind: 'integrated', via: 'browser', scheduled: false, at: T - 9000 }]; } }, '이미 연결함');
  await none({ lost: true }, '연결 목록을 못 받음', /id="easy-start"[^>]*>[\s\S]*?연결 시작</);
  await none({ down: true }, '기록을 못 받음');
  await none({ hash: '#connect-grok' }, '다른 비서', /Grok에 이음 넣기/);
  await none({ hash: '#operations' }, '첫 화면');
});

test('저절로 시작 · 휴대폰에서 ‘연결하기’를 누른 때만 한 번 만들고, ‘보기’나 노트북에서는 만들지 않는다', async () => {
  const f = await room({ ua: mobile, share: share() });
  await f.click('easy-pick', { role: 'pickle' });
  assert.equal(f.sent('start').length, 1, '연결하기');
  assert.match(f.easy(), /id="msg-pickle-share"[^>]*>피클에게 보내기</);
  assert.doesNotMatch(f.easy(), /‘연결 시작’/, '이미 한 일을 다시 시키지 않는다');
  // 기다리는 요청이 있으면 또 만들지 않는다
  await f.click('easy-home');
  await f.click('easy-pick', { role: 'pickle' });
  assert.equal(f.sent('start').length, 1);
  // 취소한 뒤 사람이 ‘연결하기’를 다시 누르면 새로 만든다
  await f.press('deny', { value: 'pickle', ticket: f.agents[0].pair.ticket });
  await f.click('easy-home');
  await f.click('easy-pick', { role: 'pickle' });
  assert.equal(f.sent('start').length, 2);
  // 새로 고쳐 화면을 그냥 연 것으로는 만들지 않는다
  f.agents[0].pair = null;
  const again = await room({ ua: mobile, saved: f.saved() });
  await settle();
  assert.equal(again.sent('start').length, 0);
  // 이미 연결된 비서의 ‘보기’
  const done = await room({ ua: mobile, now: T, setup: seenPickle });
  assert.match(row(done, 'pickle'), />2단계 설정</);
  await done.click('easy-pick', { role: 'pickle' });
  assert.equal(done.sent('start').length, 0);
  // 노트북은 QR만. 다른 비서의 ‘연결하기’도 만들지 않는다
  const pc = await room();
  await pc.click('easy-pick', { role: 'pickle' });
  await pc.click('easy-pick', { role: 'grok' });
  assert.equal(pc.sent('start').length, 0);
});

test('승인 한 번 · 번호가 여섯 자리가 아니면 보내지 않는다', async () => {
  const f = await room({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } });
  await f.click('easy-pick', { role: 'pickle' });
  const said = () => f.ctx.document.querySelector('#pair-say-pickle').textContent;
  for (const typed of ['', '48291', '4829155', '번호']) {
    field(f, typed); f.focused = '';
    await approve(f);
    assert.equal(f.sent('approve').length, 0, typed);
    assert.equal(f.focused, '#pair-mark-pickle', '번호 칸으로 간다');
    assert.match(said(), /피클 화면의 여섯 자리 번호를 적으세요/);
  }
  // 틀린 번호는 서버가 거절한다. 적은 번호는 남겨 고치게 한다
  field(f, '111111');
  await approve(f);
  assert.match(said(), /확인 번호가 다릅니다/);
  assert.equal(field(f).value, '111111');
  assert.doesNotMatch(f.said(), /승인했습니다/);
  // 본인 확인을 취소하면 까닭을 그대로 말한다
  f.run("api = ((send) => async (path, body) => { if (path === 'approve') throw Object.assign(Error('본인 확인을 취소했습니다. 다시 누르면 확인 창이 열립니다.'), { cancelled: true }); return send(path, body); })(globalThis.sendApi = api)");
  await approve(f);
  assert.match(said(), /본인 확인을 취소했습니다/);
  f.run('api = sendApi');
  // 띄어 적어도 같은 번호. 한 번 누르면 바로 승인하고 확인 창을 또 띄우지 않는다
  field(f, '482 915');
  await approve(f);
  assert.deepEqual(f.sent('approve').at(-1), { path: '/api/approve', role: 'pickle', ticket: 't'.repeat(43), mark: '482915' });
  assert.equal(f.sent('approve').length, 2);
  assert.ok(!f.nodes.get('#modal')?.open, '확인 창이 없다');
  assert.match(f.said(), /피클 연결을 승인했습니다/);
  assert.equal(f.step(), '피클에게 메시지 보내기');
});

test('승인 한 번 · 주의 두 줄이 단추 위에 늘 보인다', async () => {
  for (const site of [false, true]) for (const connected of [false, true]) {
    const f = await room({ site, setup: (agents) => { agents[0].pair = pairing({ waiting: true }); agents[0].connected = connected; } });
    await f.click('easy-pick', { role: 'pickle' });
    if (connected) await f.click('easy-redo');
    const html = f.easy(), box = html.slice(html.indexOf('class="pair-box pending"'), html.indexOf('data-action="approve"')).replace(/<details[\s\S]*?<\/details>/g, '');
    assert.match(box, /방금 내가 보낸 피클 대화에 나온 번호만 적으세요\. 다른 사람이 보낸 번호면 거절하세요/);
    assert.doesNotMatch(f.page(), /메시지로 받은 번호/, '피클이 대화로 답한 번호를 막는 말은 없다');
    assert.equal(/지금 연결된 브라우저는 끊깁니다/.test(box), connected, '연결된 브라우저가 있을 때만');
    // 무엇을 할 수 있게 되는지는 접어서 남긴다
    assert.match(html, /<details[^>]*data-panel="pair-can-pickle"[\s\S]*?피클이 할 수 있는 일[\s\S]*?60일/);
  }
});

test('다시 연결한 뒤 승인하면 1단계가 끝난다', async () => {
  const f = await room({ now: T, setup: (agents) => { joinedPickle(agents); agents[0].browser_expires = T - 9000 + 60 * 86400; agents[0].activity.history = [{ kind: 'integrated', via: 'browser', at: T - 9000 }]; } });
  await f.click('easy-pick', { role: 'pickle' });
  await f.click('easy-redo');
  assert.equal(f.step(), '피클에게 연결 부탁하기');
  f.agents[0].pair = pairing({ waiting: true, until: T + 500 });
  // 승인을 기다리는 동안 지금 쓰던 브라우저가 다녀가도 넘어가지 않는다
  f.now = T + 20; Object.assign(f.agents[0], { last_seen: T + 15, browser_expires: T + 15 + 60 * 86400 });
  await f.refresh();
  assert.match(f.easy(), /id="pair-mark-pickle"/);
  field(f, '482915'); f.now = T + 40;
  await approve(f);
  await f.refresh();
  assert.equal(f.agents[0].last_seen, null, '피클이 아직 들어오지 않았어도');
  assert.equal(f.step(), '피클에게 메시지 보내기');
  assert.match(f.easy(), /2 \/ 2/);
  // 2단계의 끝은 실제로 들어온 기록
  assert.doesNotMatch(f.easy(), /연결이 끝났습니다/);
  f.agents[0].activity.history = [{ kind: 'integrated', via: 'browser', at: T + 60 }]; f.now = T + 70;
  f.rest[0].native.last_test = T + 60;
  await f.refresh();
  assert.match(f.easy(), /피클 연결이 끝났습니다/);
});

test('기다리는 동안 · 10분이 지나도 읽고 20분 뒤에는 쉬는 중이라고 알린다', async () => {
  const f = await room(), reads = () => [f.sent('connections').length, f.sent('automation').length];
  const since = (min) => f.run(`lastTouch = Date.now() - ${min} * 60000`);
  await f.click('easy-pick', { role: 'pickle' });
  let [list, log] = reads();
  since(11);
  assert.equal(await f.tick(), 8000);
  assert.deepEqual(reads(), [list + 1, log + 1], '승인 요청과 기록을 함께 읽는다');
  assert.doesNotMatch(f.easy(), /쉬는 중/);
  [list, log] = reads();
  since(21);
  const shown = f.ctx.document.querySelector('#ops-easy');
  await f.tick();
  assert.deepEqual(reads(), [list, log], '20분 뒤에는 읽지 않는다');
  assert.match(shown.outerHTML, /class="easy-wait"[^>]*>확인을 쉬는 중 · 화면을 누르면 이어서 봅니다</);
  // 다시 그리면서 화면이 스스로 되돌린 초점은 사람이 만진 것이 아니다. 창으로 돌아온 것은 만진 것이다
  f.run("touched({ type: 'focus', target: {} })");
  assert.equal(f.run('ownerAway()'), true);
  // 화면을 만지면 곧 이어서 읽는다
  f.later.length = 0;
  f.run('touched()');
  const [wake, ms] = f.later.at(-1);
  assert.ok(ms >= 200 && ms < 1000, '누르는 중인 단추를 갈아 끼우지 않게 손을 뗀 뒤에');
  await wake(); await settle();
  assert.ok(f.sent('automation').length > log && f.sent('connections').length > list);
  assert.match(shown.outerHTML, /class="easy-wait"[^>]*>피클이 요청하면/);
  since(21);
  f.run("touched({ type: 'focus', target: window })");
  assert.equal(f.run('ownerAway()'), false);
  // 기다리는 일이 없으면 지금처럼 10분 뒤에 쉰다
  await f.click('easy-home');
  since(11);
  assert.equal(f.run('ownerAway()'), true);
  since(9);
  assert.equal(f.run('ownerAway()'), false);
});

test('번호를 적는 중이면 다시 그리지 않고, 다른 기기에서 승인했으면 적던 중이라도 넘어간다', async () => {
  const f = await room({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } });
  await f.click('easy-pick', { role: 'pickle' });
  f.page();
  const box = f.ctx.document.querySelector('#ops-easy'), input = { id: 'pair-mark-pickle', tagName: 'INPUT', dataset: { ac: 'pairmark', ticket: 't'.repeat(43) }, focus() {} };
  box.contains = (x) => x === input;
  f.ctx.document.activeElement = input;
  box.outerHTML = '그대로';
  f.run("expandedPanels.add('easy-help')"); // 화면이 달라질 까닭이 있어도
  await f.quiet();
  assert.equal(box.outerHTML, '그대로');
  Object.assign(f.agents[0], { pair: null, connected: true, browser_expires: clock + 60 * 86400, browser_approved: clock });
  await f.refresh(); await f.quiet();
  assert.match(box.outerHTML, /피클에게 메시지 보내기/);
});

test('다시 연결 · 옛 브라우저가 다녀가도 번호를 기다리는 동안은 끝났다고 하지 않는다', async () => {
  // 옛 브라우저가 들어오면 만료 시각과 ‘마지막으로 쓴 때’, 연결 시험까지 모두 새로 적힌다
  const visit = (f, t) => { f.now = t + 1; Object.assign(f.agents[0], { last_seen: t, browser_expires: t + 60 * 86400 }); f.rest[0].native.last_test = t; };
  const f = await room({ ua: mobile, share: share(), now: T, setup: seenPickle });
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /피클 연결이 끝났습니다/);
  await f.click('easy-redo');
  await f.press('start', { value: 'pickle' });
  visit(f, T + 15); await f.refresh();
  assert.equal(f.step(), '피클에게 연결 부탁하기', '보낸 글이 살아 있는 동안');
  assert.match(f.easy(), /피클에게 보내기/);
  f.agents[0].pair.waiting = true; visit(f, T + 30); await f.refresh();
  assert.match(f.easy(), /id="pair-mark-pickle"/, '번호를 기다리는 동안');
  // 승인하지 않고 시간이 지났으면 그렇게 말한다. 옛 브라우저가 또 다녀가도 끝이 아니다
  visit(f, T + 1000); await f.refresh();
  assert.match(f.easy(), /시간이 지났습니다[\s\S]*id="easy-start"[^>]*>[\s\S]*?새 메시지 만들기</);
  assert.doesNotMatch(f.easy(), /끝났습니다/);
  // 승인하면 2단계. 승인하기 전의 시험은 이번 것으로 세지 않는다
  await f.press('start', { value: 'pickle' });
  f.agents[0].pair.waiting = true; visit(f, T + 1100); await f.refresh();
  field(f, '482915'); f.now = T + 1200;
  await approve(f); await f.refresh();
  assert.equal(f.step(), '피클에게 메시지 보내기');
  assert.match(f.easy(), /2 \/ 2/);
  visit(f, T + 1300); await f.refresh();
  assert.match(f.easy(), /피클 연결이 끝났습니다/);

  // 끝난 화면을 열어 둔 노트북에 번호 요청이 오면 번호 칸으로 돌아가고, 취소되면 옛 연결로 끝났다고 하지 않는다
  const pc = await room({ now: T, setup: seenPickle });
  await pc.click('easy-pick', { role: 'pickle' });
  assert.match(pc.easy(), /피클 연결이 끝났습니다/);
  pc.agents[0].pair = pairing({ waiting: true, until: T + 800 });
  await pc.refresh();
  assert.match(pc.easy(), /id="pair-mark-pickle"/);
  assert.equal(pc.saved().since, T - 100, '연결 글을 만든 때부터 센다');
  pc.agents[0].pair = null; await pc.refresh();
  assert.match(pc.easy(), /앞에 보낸 메시지는 취소됐습니다<\/b><br>휴대폰에서 ‘새 메시지 만들기’를 누르세요[\s\S]*easy-scan/, '노트북에는 QR 위에');
  assert.doesNotMatch(pc.easy(), /끝났습니다/);
  // 목록으로 나갔다 오면 지금 연결된 그대로
  await pc.click('easy-home'); await pc.click('easy-pick', { role: 'pickle' });
  assert.match(pc.easy(), /피클 연결이 끝났습니다/);
});

test('번호 칸 · 붙여 넣은 글에서 숫자 여섯 개만 남긴다', async () => {
  const f = await room({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } });
  await f.click('easy-pick', { role: 'pickle' });
  const input = /<input id="pair-mark-pickle"[^>]*>/.exec(f.easy())[0];
  assert.doesNotMatch(input, /maxlength|pattern/, '붙여 넣은 글을 자르지 않는다');
  assert.match(input, /inputmode="numeric"/);
  const typed = (value, isComposing = false) => {
    const el = { id: 'pair-mark-pickle', value, dataset: { ac: 'pairmark' }, closest: () => ({}) };
    for (const fn of f.listeners.input) fn({ target: el, isComposing });
    return el.value;
  };
  assert.equal(typed('482 915'), '482915');
  assert.equal(typed('확인 번호: 482915'), '482915');
  assert.equal(typed('482915'), '482915');
  assert.equal(typed('화'), '');
  assert.equal(typed('ㅎ', true), 'ㅎ', '글자를 만드는 중에는 건드리지 않는다');
  // 여섯 개가 아니면 자르지 않고 보내지도 않는다
  assert.equal(typed('4829155'), '4829155');
  field(f, '확인 번호: 4829155');
  await approve(f);
  assert.equal(f.sent('approve').length, 0);
  field(f, '확인 번호: 482915');
  await approve(f);
  assert.equal(f.sent('approve').at(-1).mark, '482915');
});

// ── 새 조회 키: 만들기 → 앱에 넣기 → 들어온 기록 ──
const modalOf = (f) => f.nodes.get('#modal') || {};
const oldKey = (agents, rest) => { everyone(agents); rest[0].app = { revision: 'a'.repeat(40), issued_at: T - 50000, last_test: T - 40000, last_poll: T - 9000, grace: null, polls: 3 }; };
const keyRoom = async (more = {}) => { const f = await room({ ua: mobile, share: share(), now: T, setup: oldKey, ...more }); await f.click('easy-fix', { role: 'pickle', fix: 'key' }); return f; };

test('새 키 · 만들기만 하면 2단계에서 기다린다', async () => {
  const f = await keyRoom();
  assert.equal(f.step(), '새 조회 키 만들기');
  assert.ok(f.easy().indexOf('지금 쓰던 키는 멈춥니다') > 0 && f.easy().indexOf('지금 쓰던 키는 멈춥니다') < f.easy().indexOf('id="easy-issue"'));
  await f.click('easy-issue', { role: 'pickle' });
  assert.deepEqual(f.sent('rest'), [{ path: '/api/rest', action: 'issue', role: 'pickle', revision: 'a'.repeat(40) }], '확인 창 없이 한 번, 알던 판 번호와 함께');
  assert.equal(modalOf(f).open, true);
  assert.equal(f.nodes.get('#bridge-key').value, newKey);
  assert.match(modalOf(f).innerHTML, /지금 한 번만 보입니다[\s\S]*피클 앱 ‘비밀 정보’/);
  for (const text of [modalOf(f).innerHTML, f.page(), JSON.stringify(f.saved())]) assert.doesNotMatch(text, /irp_/, '키는 그 칸에만 있다');
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
  f.now = T + 500; await f.refresh();
  assert.match(f.easy(), /2 \/ 2/);
  assert.doesNotMatch(f.easy(), /들어왔습니다|끝났습니다/);
  // 보낼 글에는 키가 없고 시험 주소만 있다
  await f.click('easy-kept');
  assert.match(f.easy(), /id="easy-msg-share"[^>]*>피클에게 보내기</);
  assert.match(f.easy(), /id="easy-msg"[^>]*>이음 피클 · 새 키 확인 부탁[\s\S]*https:\/\/example\.test\/api\/v1\/pickle\/check/);
});

test('새 키 · 시험이 들어오면 끝난다', async () => {
  const f = await keyRoom();
  await f.click('easy-issue', { role: 'pickle' });
  f.rest[0].app.last_test = T + 60; f.now = T + 70;
  await f.refresh();
  assert.match(f.easy(), /<h3[^>]*>새 키로 들어왔습니다 · /);
  assert.match(f.easy(), /예약이 도는지는 다음 예약 시각이 지나야 알 수 있습니다/);
  assert.doesNotMatch(f.easy(), /쉬는 중/);
});

test('새 키 · 일시정지했거나 PC가 맡은 동안 들어와도 끝난다', async () => {
  for (const [came, runners] of [[{ grace: T + 60 }, null], [{ last_test: T + 60 }, { pickle: { runner: 'pc' } }], [{ last_test: T + 50, grace: T + 60 }, null]]) {
    const f = await keyRoom({ runners });
    await f.click('easy-issue', { role: 'pickle' });
    Object.assign(f.rest[0].app, came); f.now = T + 70;
    await f.refresh();
    assert.match(f.easy(), /<h3[^>]*>새 키로 들어왔습니다 · /);
    assert.match(f.easy(), /지금은 쉬는 중이라 업무는 받지 않습니다/, '들어온 것과 일하는 것은 다르다');
    assert.doesNotMatch(f.easy(), /예약이 도는지는/);
  }
});

test('새 키 · 복사하면 창이 닫히고 2단계가 보인다. 복사가 안 되면 창이 남는다', async () => {
  const f = await keyRoom();
  await f.click('easy-issue', { role: 'pickle' });
  f.clipOk = false;
  await f.press('copykey');
  assert.equal(modalOf(f).open, true, '직접 고를 수 있게 남긴다');
  assert.equal(f.nodes.get('#bridge-key').type, 'text');
  f.clipOk = true; f.focused = '';
  await f.press('copykey');
  assert.deepEqual(f.clip, [newKey]);
  assert.equal(modalOf(f).open, false);
  assert.equal(f.nodes.get('#bridge-key').value, '', '닫을 때 칸을 비운다');
  assert.equal(f.focused, '#easy-step');
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
  assert.ok(f.later.some(([, ms]) => ms === 60000), '60초 뒤 복사한 값을 비운다');
  // 키 창에는 다른 자리를 찾아가라는 말이 없다
  await f.click('easy-back', { step: 'newkey' });
  await f.click('easy-issue', { role: 'pickle' });
  assert.doesNotMatch(modalOf(f).innerHTML, /설정 순서|세부 설정|다음 단계/);
});

test('새 키 · 본인 확인을 취소하면 까닭을 말하고 키는 그대로다', async () => {
  const f = await keyRoom();
  f.cancel = true; f.run('stepUp = async () => false');
  await f.click('easy-issue', { role: 'pickle' });
  assert.match(f.easy(), /role="alert"[^>]*>본인 확인을 취소했습니다\. 키는 바뀌지 않았습니다\.</);
  assert.equal(f.step(), '새 조회 키 만들기');
  assert.equal(f.rest[0].app.revision, 'a'.repeat(40));
  assert.ok(!modalOf(f).open);
  // 다시 눌러 확인하면 이어진다. 앞의 까닭은 지운다
  f.cancel = false;
  await f.click('easy-issue', { role: 'pickle' });
  assert.equal(modalOf(f).open, true);
  assert.doesNotMatch(f.easy(), /취소했습니다/);
});

test('새 키 · 답을 받지 못했으면 만들어졌는지 다시 읽고 사실대로 말한다', async () => {
  const f = await keyRoom();
  f.dropped = true;
  await f.click('easy-issue', { role: 'pickle' });
  assert.ok(!modalOf(f).open);
  assert.match(f.easy(), /role="alert"[^>]*>새 키가 만들어졌지만 받지 못했습니다\. 새 키를 다시 만드세요\.</);
  assert.equal(f.step(), '새 조회 키 만들기', '받지 못한 키를 앱에 넣으라고 하지 않는다');
  assert.doesNotMatch(f.easy(), /방금 만든 키를 넣었어요|Failed to fetch/);
  f.dropped = false; f.now = T + 9;
  await f.click('easy-issue', { role: 'pickle' });
  assert.equal(modalOf(f).open, true);
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
});

test('새 키 · 만든 뒤 기록을 다시 읽지 못해도 또 만들라고 하지 않는다', async () => {
  const f = await keyRoom();
  f.down = true;
  await f.click('easy-issue', { role: 'pickle' });
  assert.equal(modalOf(f).open, true);
  await f.press('copykey');
  assert.equal(f.step(), '피클 앱에 새 키 넣기', '방금 복사한 키를 멈추게 하는 단추를 앞에 두지 않는다');
  assert.equal(f.sent('rest').length, 1);
});

test('새 키 · 방금 만든 안 쓴 키가 있으면 또 만들기를 앞에 두지 않는다', async () => {
  const setup = (agents, rest) => { everyone(agents); rest[0].app = { revision: 'c'.repeat(40), issued_at: T - 600, last_test: null, last_poll: null, grace: null, polls: 0 }; };
  const f = await keyRoom({ setup });
  assert.match(f.easy(), /class="primary"[^>]*id="easy-kept"[^>]*>방금 만든 키를 넣었어요<[\s\S]*class="light"[^>]*id="easy-issue"[^>]*>[\s\S]*?새 키 만들기<[\s\S]*앞 키는 멈춥니다/);
  assert.equal(f.easy().split('class="primary"').length, 2);
  await f.click('easy-kept');
  assert.equal(f.step(), '피클 앱에 새 키 넣기', '2단계로 갈 뿐 끝으로 치지 않는다');
  assert.equal(f.sent('rest').length, 0);
  assert.equal(f.saved().since, T - 600);
  // 하루가 지났거나 이미 들어온 적이 있는 키는 방금 만든 키가 아니다
  for (const app of [{ issued_at: T - 90000 }, { issued_at: T - 600, last_test: T - 500 }]) {
    const old = await keyRoom({ setup: (agents, rest) => { setup(agents, rest); Object.assign(rest[0].app, app); } });
    assert.doesNotMatch(old.easy(), /방금 만든 키/);
    assert.match(old.easy(), /class="primary"[^>]*id="easy-issue"/);
  }
});

test('새 키 · 다른 기기에서 먼저 바꿨으면 덮어쓰지 않고 알린다', async () => {
  const f = await keyRoom();
  f.rest[0].app = { revision: 'd'.repeat(40), issued_at: T + 20, last_test: null, last_poll: null, grace: null, polls: 0 }; f.now = T + 30;
  await f.click('easy-issue', { role: 'pickle' });
  assert.equal(f.rest[0].app.revision, 'd'.repeat(40));
  assert.match(f.easy(), /role="alert"[^>]*>다른 기기에서 키를 먼저 바꿨습니다</);
  assert.doesNotMatch(f.easy(), /새로고침한 뒤/, '이미 다시 읽었다');
  assert.ok(!modalOf(f).open);
  assert.equal(f.step(), '피클 앱에 새 키 넣기', '다시 읽어 그 기기에서 만든 키로 이어 간다');
});

test('옛 주소 · 401 안내의 키 주소로 와도 쉬운 화면이 열린다', async () => {
  for (const [k, ua] of [['pickle', mobile], ['pickle', 'Windows NT 10.0'], ['muse', mobile], ['dots', mobile], ['grok', mobile]]) {
    const f = await room({ now: T, ua, hash: '#operations-' + k + '-key' });
    await settle();
    assert.equal(f.ctx.location.hash, '#operations', k);
    assert.equal(f.step(), '새 조회 키 만들기', k + ' · 이음에 연결한 적이 없어도');
    assert.equal(f.saved().since, T);
    assert.ok(!modalOf(f).open, '확인 창을 띄우지 않는다');
    assert.equal(f.sent('rest').length, 0, '저절로 만들지 않는다');
  }
  // 듀엣·제미나이는 지금의 키 칸과 만들기 창으로
  const duet = await room({ now: T, setup: everyone, hash: '#operations-duet-key' });
  await settle();
  assert.ok(duet.run("expandedPanels.has('flow-key-duet')"));
  assert.match(modalOf(duet).innerHTML, /듀엣 새 키 만들기[\s\S]*id="ac-rest-confirm"/);
  assert.doesNotMatch(modalOf(duet).innerHTML, /<svg viewBox="0 0 \d+ \d+" class="qr|to-phone/);
  // 일부러 끊은 키는 새로 만들지 먼저 정해야 하므로 키 칸만 연다
  const off = await room({ now: T, setup: (agents, rest) => { everyone(agents); rest[0].stale = [{ kind: 'rest', retired_at: T - 90, retired_by: 'off', seen: T - 50 }]; }, hash: '#operations-pickle-key' });
  await settle();
  assert.ok(off.run("expandedPanels.has('flow-key-pickle')"));
  assert.ok(!modalOf(off).open);
  assert.doesNotMatch(off.easy(), /새 키 넣기/);
  // Sites에는 다른 앱이 키로 들어오지 못하므로 다시 연결하는 길로
  const site = await room({ now: T, setup: everyone, site: true, hash: '#operations-pickle-key' });
  await settle();
  assert.equal(site.step(), '피클에게 고치기 부탁하기');
});

test('새 키 · 자세한 설정의 ‘새 키 만들기’도 같은 화면으로 온다', async () => {
  const f = await room({ now: T });
  await f.click('rest-issue', { role: 'pickle' });
  assert.equal(f.step(), '새 조회 키 만들기');
  assert.ok(!modalOf(f).open);
  // 듀엣·제미나이와 Sites는 지금의 창. 만든 뒤 할 일을 그 창에서 바로 준다
  for (const [k, site] of [['duet', false], ['gemini', false], ['pickle', true]]) {
    const g = await room({ now: T, setup: everyone, site });
    await g.click('rest-issue', { role: k });
    assert.match(modalOf(g).innerHTML, /id="ac-rest-confirm"[^>]*>[\s\S]*?새 키 만들기</, k);
    await g.click('rest-confirm', { role: k });
    assert.equal(g.nodes.get('#bridge-key').value, newKey, k);
    assert.match(modalOf(g).innerHTML, new RegExp('확인 부탁 글 복사[\\s\\S]*이음 ' + { duet: '듀엣', gemini: '제미나이', pickle: '피클' }[k] + ' · 새 키 확인 부탁'), k);
    assert.doesNotMatch(modalOf(g).innerHTML, /설정 순서|to-phone|irp_/, k);
    await g.press('copykey');
    assert.equal(modalOf(g).open, true, '이 창에서 이어서 한다');
  }
});

test('새 키 · 만들고 아직 안 들어왔으면 띠가 이상 없음이 되지 않고, 이어 하기는 새 키를 만들지 않는다', async () => {
  const stale = [{ kind: 'rest', retired_at: T - 600, retired_by: 'issue', seen: T - 100 }];
  const at = (issued, more = {}) => (agents, rest) => { everyone(agents); rest[0].app = { revision: 'c'.repeat(40), issued_at: issued, last_test: null, last_poll: null, grace: null, polls: 0, ...more }; rest[0].stale = stale; };
  for (const list of [[], stale]) {
    const f = await room({ now: T, setup: (agents, rest) => { at(T - 600)(agents, rest); rest[0].stale = list; } });
    assert.doesNotMatch(strip(f), /이상 없음/);
    assert.equal(strip(f).split('data-issue="pickle:key"').length, 2, '한 비서에 한 줄');
    assert.match(strip(f), /피클 · 새 키를 아직 앱에 넣지 않았습니다[\s\S]*data-value="easy-fix"[^>]*data-role="pickle"[^>]*data-fix="key"[^>]*data-at="1765999400"[^>]*>이어 하기</);
    assert.doesNotMatch(strip(f), />새 키 만들기</);
    await f.click('easy-fix', { role: 'pickle', fix: 'key', at: String(T - 600) });
    assert.equal(f.step(), '피클 앱에 새 키 넣기');
    assert.equal(f.sent('rest').length, 0);
    // 그 키로 들어오면 띠도 풀린다
    Object.assign(f.rest[0].app, { last_test: T + 5, last_poll: T + 5 }); f.rest[0].stale = []; f.now = T + 6;
    await f.refresh();
    assert.match(strip(f), /이상 없음/);
  }
  // 이틀 전에 만든 키도 QR로 휴대폰에서 이어 하면 2단계다
  const phone = await room({ now: T, ua: mobile, setup: at(T - 2 * 86400), hash: '#connect-pickle-key' + stampOf(T - 2 * 86400) });
  await settle();
  assert.equal(phone.step(), '피클 앱에 새 키 넣기');
  // 만들어 두고 쓰지 않은 지 오래된 키는, 그 뒤 다른 길로 잘 들어오고 있으면 묻지 않는다
  const old = await room({ now: T, setup: (agents, rest) => { at(T - 5 * 86400)(agents, rest); rest[0].stale = []; } });
  assert.match(strip(old), /이상 없음/);
  // 끝난 키(60일)와 옛 키로 두드리는 앱은 새로 만든다
  const dead = await room({ now: T, setup: at(T - 61 * 86400, { expires_at: T - 86400 }) });
  assert.match(strip(dead), /data-value="easy-fix"[^>]*data-fix="fix"[^>]*>[\s\S]*?피클 고치기</);
});

test('띠 · 키가 안 맞을 때의 단추는 실제로 고칠 수 있는 길로 바로 간다', async () => {
  const at = (k, retired_by = 'pc') => (agents, rest) => { everyone(agents); rest[roles.indexOf(k)].stale = [{ kind: 'rest', retired_at: T - 600, retired_by, seen: T - 100 }]; };
  const press = async (f, k) => {
    const [, value, more] = new RegExp(`data-issue="${k}:key"[\\s\\S]*?data-value="([a-z-]+)"([^>]*)>`).exec(strip(f));
    await f.click(value, { role: k, ...Object.fromEntries([...more.matchAll(/ data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])) });
  };
  for (const k of ['muse', 'dots', 'grok']) {
    const f = await room({ now: T, setup: at(k, 'lost') });
    assert.match(strip(f), />새 키로 바꾸기</, k);
    await press(f, k);
    assert.equal(f.step(), '새 조회 키 만들기', k);
  }
  const duet = await room({ now: T, setup: at('duet') });
  await press(duet, 'duet');
  assert.match(modalOf(duet).innerHTML, /듀엣 새 키 만들기/);
  // Sites에서는 만들 키가 없다. 새 키를 만들라고 하지 않고 다시 연결하는 길을 준다
  const site = await room({ now: T, site: true, setup: at('pickle') });
  assert.match(strip(site), /data-issue="pickle:key"[\s\S]*?키 없이 들어오게 고칩니다[\s\S]*?>피클 고치기</);
  assert.doesNotMatch(strip(site), /새 키/);
  await press(site, 'pickle');
  assert.equal(site.step(), '피클에게 고치기 부탁하기');
});

test('새 키 · 노트북에서 만든 키 창에는 새로 만드는 QR이 없다', async () => {
  const f = await keyRoom({ ua: 'Windows NT 10.0', share: null });
  const html = f.easy(), qr = qrSvg('https://example.test/room#connect-pickle-key' + stampOf(T));
  // 노트북의 첫 화면은 QR이 크게, 이 컴퓨터에서 만들기는 그 아래 옅게
  assert.ok(html.includes(qr));
  assert.match(html, /피클을 쓰는 휴대폰으로 찍으세요[\s\S]*키는 휴대폰에서 만듭니다/);
  assert.match(html.slice(html.indexOf(qr)), /class="flat"[^>]*id="easy-local"[^>]*>이 컴퓨터에서 만들기</);
  assert.doesNotMatch(html, /id="easy-issue"|class="primary"/);
  await f.click('easy-here');
  await f.click('easy-issue', { role: 'pickle' });
  assert.equal(modalOf(f).open, true);
  assert.doesNotMatch(modalOf(f).innerHTML, /to-phone|휴대폰에서 새로 만들면|찍으세요/);
  assert.ok(!modalOf(f).innerHTML.includes(qr));
  // 휴대폰에서 만들었으면 노트북은 만든 시각을 말하고, 보낼 일은 휴대폰에 맡긴다
  const pc = await keyRoom({ ua: 'Windows NT 10.0', share: null });
  const at = Date.UTC(2025, 11, 25, 23, 45) / 1000; // 서울 08:45
  appKeyed(pc, 'pickle', { issued_at: at }); pc.now = at + 5;
  await pc.refresh();
  assert.equal(pc.step(), '피클 앱에 새 키 넣기');
  assert.match(pc.easy(), /새 키를 만들었습니다 · 08:45/);
});

test('새 키 · 키 없이 연결하기가 늘 보이고, 누르면 지금부터 새로 연결한다', async () => {
  const f = await keyRoom();
  assert.match(f.easy().slice(f.easy().indexOf('id="easy-issue"')), /class="flat"[^>]*id="easy-other"[^>]*data-way="fix"[^>]*>키 없이 연결하기</);
  assert.match(f.easy(), /<summary>안 돼요<\/summary>\s*<dl><div><dt>[^<]*<\/dt><dd>‘키 없이 연결하기’를 누르세요/);
  assert.equal(f.easy().split('id="easy-other"').length, 2, '같은 단추를 두 번 두지 않는다');
  // 피클은 휴대폰에서 누르면 보낼 글까지 만들어 둔다. 지금 쓰던 연결을 이번 것으로 세지 않는다
  f.agents[0].last_seen = T + 5; f.now = T + 6; await f.refresh();
  await f.click('easy-way', { way: 'fix' });
  assert.equal(f.step(), '피클에게 고치기 부탁하기');
  assert.equal(f.sent('start').length, 1);
  assert.match(f.easy(), /id="msg-pickle-share"/);
  // 노트북에서는 QR만
  const pc = await keyRoom({ ua: 'Windows NT 10.0', share: null });
  await pc.click('easy-way', { way: 'fix' });
  assert.equal(pc.sent('start').length, 0);
  assert.match(pc.easy(), /easy-scan/);
  // 뮤즈는 앱 목록의 이음을 다시 연결한다
  const muse = await room({ now: T, setup: everyone });
  await muse.click('easy-fix', { role: 'muse', fix: 'key' });
  await muse.click('easy-here');
  assert.match(muse.easy(), /id="easy-other"[^>]*data-way="app"[^>]*>키 없이 연결하기</);
  await muse.click('easy-way', { way: 'app' });
  assert.equal(muse.step(), '뮤즈에서 이음 다시 연결하기');
});

// ---- ⑤ 로그인이 풀렸을 때, 승인만 끝났을 때 ----
const loginOf = (f) => f.nodes.get('#root')?.innerHTML || '';
const loginTo = (f) => decodeURIComponent((/<a class="cta"[^>]* href="([^"]+)"/.exec(loginOf(f))?.[1] || '').replaceAll('&amp;', '&'));

test('로그인이 풀렸다가 돌아와도 같은 단계가 열린다', async () => {
  // 피클을 처음부터 다시 연결하는 중(1단계)과, 그록을 PC로 연결하다 ‘창이 열렸어요’를 누른 뒤(2단계)
  const doing = {
    connect: async (f) => { await f.click('easy-pick', { role: 'pickle' }); await f.click('easy-redo'); return '피클에게 연결 부탁하기'; },
    computer: async (f) => { await f.click('easy-pick', { role: 'grok' }); await f.click('easy-redo'); if (/easy-other/.test(f.easy())) await f.click('easy-way', { way: 'pc' }); await f.click('easy-next', { step: 'install' }); return '코드가 같은지 보고 승인하기'; },
  };
  for (const kind of [{}, { access: true }, { site: true }]) for (const [name, start] of Object.entries(doing)) {
    const store = new Map(), tab = new Map(), more = { store, tab, setup: everyone, ...kind }, say = name + JSON.stringify(kind);
    const f = await room({ ...more, now: T }), title = await start(f);
    assert.equal(f.step(), title, say);
    const before = f.saved();
    f.out = true;
    await f.refresh();
    assert.match(loginOf(f), /<h1>내 협업실<\/h1>/, say);
    assert.match(loginTo(f), /\/room#operations$/, say);
    // 하던 단계와 기준 시각을 지우지 않는다
    assert.deepEqual([f.saved().k, f.saved().way, f.saved().since, f.saved().passed], [before.k, before.way, before.since, before.passed], say);
    // 로그인하는 사이 주소의 # 뒤가 사라져도(Access·ChatGPT) 하던 단계가 열린다
    const back = await room({ ...more, now: T + 90, hash: '' });
    assert.equal(back.run('mode'), 'operations', say);
    assert.equal(back.step(), title, say);
    assert.equal(back.saved().since, before.since, say);
    // 한 번만 이어 준다. 그 뒤에 협업실을 그냥 열면 첫 화면인 작업실이다
    assert.equal((await room({ ...more, now: T + 120, hash: '' })).run('mode'), 'office', say);
  }
});

test('처음 쓰는 휴대폰 · QR로 열었는데 로그인이 필요해도, 로그인하면 그 단계가 열린다', async () => {
  const hash = '#connect-pickle-key' + stampOf(T - 60);
  for (const [kind, to] of [[{}, '/login?next=/room' + hash], [{ site: true }, '/signin-with-chatgpt?return_to=/room' + hash], [{ access: true }, '/room' + hash]]) {
    const store = new Map(), tab = new Map(), more = { store, tab, ua: phoneUa, now: T, setup: everyone, ...kind };
    const f = await room({ ...more, hash, out: true });
    assert.equal(loginTo(f), to);
    const back = await room({ ...more, hash: '' });
    assert.match(back.easy(), kind.site ? /피클 고치기/ : /피클 새 키 넣기/, JSON.stringify(kind));
  }
  // 컴퓨터 승인 코드는 이 칸에 적지 않는다. 로그인 주소에만 이어 준다
  const pcTab = new Map(), pc = await room({ tab: pcTab, now: T, hash: '#operations-pc-ABCD2345', out: true });
  assert.equal(loginTo(pc), '/login?next=/room#operations-pc-ABCD2345');
  assert.doesNotMatch(JSON.stringify([...pcTab]), /ABCD2345/);
  assert.equal((await room({ tab: pcTab, now: T, hash: '', setup: everyone })).run('mode'), 'operations');
  // 오래 두었던 자리로는 데려가지 않는다
  const tab = new Map();
  await room({ tab, now: T, hash, out: true });
  const [key, kept] = [...tab][0];
  tab.set(key, JSON.stringify({ ...JSON.parse(kept), at: Date.now() - 86400_000 - 1000 }));
  assert.equal((await room({ tab, now: T, hash: '', setup: everyone })).run('mode'), 'office');
  // 그 칸에 다른 글이 들어 있어도 이 협업실의 자리로만 간다
  for (const bad of ['//evil.example', '#nowhere', 'https://evil.example/#operations']) {
    tab.set(key, JSON.stringify({ to: bad, at: Date.now() }));
    assert.equal((await room({ tab, now: T, hash: '', setup: everyone })).run('mode'), 'office', bad);
  }
});

test('다시 연결 · 승인만으로 연결됐다고 하지 않는다', async () => {
  const at = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date((T + 10) * 1000));
  for (const [k, slot] of [['duet', 'oauth'], ['grok', 'app'], ['gemini', 'app'], ['muse', 'muse_oauth_work']]) {
    // 앱 승인이 끝나 ‘다시 연결’을 누른 비서. 예전에 다녀간 기록은 남아 있다
    const f = await room({ now: T, setup: (agents, rest) => {
      everyone(agents);
      const i = roles.indexOf(k);
      delete agents[i].app;
      agents[i][slot] = { app: '앱', authorized_at: T - 90 * 86400, last_tool_call: T - 86400, access_expired: true, refresh_available: false };
      rest[i].native.last_test = rest[i].native.last_poll = T - 86400;
    } });
    assert.match(row(f, k), />다시 연결</, k);
    await f.click('easy-pick', { role: k });
    // 앱이 승인을 받아 갔다. 비서는 아직 들어오지 않았다
    f.agents[roles.indexOf(k)][slot] = { app: '앱', authorized_at: T + 10, last_tool_call: null, access_expired: false, refresh_available: true };
    f.now = T + 20;
    await f.refresh();
    assert.doesNotMatch(f.easy(), /연결이 끝났습니다|easy-done/, k);
    assert.ok(f.easy().includes('승인했습니다 · ' + at + '. 이제 메시지를 보내세요'), k);
    assert.equal(f.step(), guide.easy.roles[k].steps[1].title, k);
    await f.click('easy-home');
    assert.doesNotMatch(row(f, k), /연결됨/, k);
    assert.match(row(f, k), /승인했습니다 ·[^<]*메시지를[\s\S]*>이어서 하기</, k);
    // 비서가 새 승인으로 실제로 들어온 뒤에만 연결됐다고 한다
    f.agents[roles.indexOf(k)][slot].last_tool_call = T + 40;
    f.now = T + 50;
    await f.refresh();
    // 듀엣·뮤즈는 스스로 일하게 하는 2단계가 남았다고 알린다
    assert.match(row(f, k), ['duet', 'muse'].includes(k) ? /연결됨 · 2단계 남음/ : /연결됨 · 방금 확인/, k);
    await f.click('easy-pick', { role: k });
    assert.match(f.easy(), /연결이 끝났습니다/, k);
  }
});

test('승인만 끝난 글 · 이미 쓰는 길이 있으면 새 승인을 아직 안 썼어도 연결됨 그대로다', async () => {
  const f = await room({ now: T, setup: (agents, rest) => {
    everyone(agents);
    rest[1].native.last_test = T - 8000;
    agents[1].app = { app: 'Claude Code', authorized_at: T - 100, last_tool_call: null };
  } });
  assert.match(row(f, 'duet'), /연결됨/);
  assert.doesNotMatch(f.easy(), /승인을 받아 갔습니다/);
});

test('자세한 설정 · 승인만 끝난 앱을 ‘연결됨’이라고 하지 않는다', async () => {
  const f = await room({ now: T, setup: (agents) => { everyone(agents); agents[5].app = { app: 'Grok', authorized_at: T - 100, last_tool_call: null }; } });
  const line = (k) => /data-connect="app"[\s\S]*?<div class="actions">/.exec(f.run(`operationConnection(${JSON.stringify(k)})`))[0].replace(/<span hidden[\s\S]*?<\/span>/g, '');
  assert.match(line('grok'), /Grok · 승인했습니다 · [\s\S]*이제 메시지를 보내세요/);
  assert.doesNotMatch(line('grok'), /연결됨/);
  assert.match(line('gemini'), /연결됨[\s\S]*최근 호출/);
});

// ---- 첫 배포 확인(⑨) ----
test('Sites 화면에 지문·저절로 다시 부름·공개로 바꾸세요가 없다', async () => {
  for (const ua of ['Windows NT 10.0', phoneUa]) for (const k of roles) {
    const f = await room({ site: true, ua, now: T, share: share(), setup: everyone });
    const shown = [f.easy()];
    await f.click('easy-pick', { role: k });
    shown.push(f.easy());
    await f.click('easy-redo');
    shown.push(f.easy());
    for (const fix of ['key', 'wake']) { await f.click('easy-fix', { role: k, fix }); shown.push(f.easy()); }
    for (const html of shown) assert.doesNotMatch(html, /지문|패스키|다시 부릅니다|공개로 바꾸/, k);
  }
});

test('새 설치 · 비서를 하나도 연결하지 않았으면 이상 없음이라고 하지 않는다', async () => {
  for (const kind of [{}, { access: true }, { site: true }]) {
    const f = await room(kind);
    assert.doesNotMatch(f.page(), /이상 없음|모두 연결돼 있습니다/, JSON.stringify(kind));
  }
});

test('쉬운 말 · 새 단추와 안내에 어려운 말이 없다', async () => {
  // 앱 화면에 적힌 이름(커넥터, Client ID 등)은 원래 단계에만 있다. 새 키·부르기·QR·로그인 글에는 없어야 한다
  const hard = /토큰|OAuth|MCP|API|URL|HTTP|REST|헤더|세션|인증|패스키 등록|리다이렉트|워크플로|에이전트|서버/i;
  const words = (html) => html.replace(/<(\w+)[^>]* hidden[^>]*>[\s\S]*?<\/\1>/g, ' ').replace(/<pre[\s\S]*?<\/pre>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' '); // 보낼 글 속 주소는 낱말이 아니다
  for (const kind of [{}, { access: true }, { site: true }]) for (const ua of ['Windows NT 10.0', phoneUa]) for (const fix of ['key', 'wake']) {
    const f = await room({ ...kind, ua, now: T, share: share(), setup: everyone });
    for (const role of ['pickle', 'muse', 'grok']) { await f.click('easy-fix', { role, fix }); assert.doesNotMatch(words(f.easy()), hard, [JSON.stringify(kind), role, fix].join(' ')); }
    f.out = true;
    await f.refresh();
    assert.match(loginOf(f), /<h1>내 협업실<\/h1>/);
    assert.doesNotMatch(words(loginOf(f)), hard, JSON.stringify(kind));
  }
});

// ---- 검토 뒤 고침 ----
// 진짜 화면처럼 갈아 끼운다: 카드를 새로 그리면 번호 칸도 빈 새 칸이 된다
const realCard = (f, id = '#ops-easy', html = f.easy()) => {
  const box = f.ctx.document.querySelector(id);
  let now = '';
  Object.defineProperty(box, 'outerHTML', { configurable: true, get: () => now, set(next) {
    now = next;
    const ticket = /<input id="pair-mark-pickle"[^>]*data-ticket="([^"]*)"/.exec(next)?.[1];
    Object.assign(field(f), { value: '', dataset: ticket ? { ac: 'pairmark', ticket } : {} });
  } });
  box.outerHTML = html;
  return box;
};
const nextRead = (f) => f.later.findLast(([, ms]) => ms >= 8000 && ms !== 20000)?.[1];
const picked = (f, text) => { f.ctx.window.getSelection = () => ({ toString: () => text }); };
// 승인 요청이 와서 연결 목록이 바뀐 때(ui/app.js가 되풀이해 본다)
const watch = async (f) => { await f.run('watchConnections()'); await settle(); };
const paused = (f, on = true) => { f.ctx.pauseState = () => (on ? { paused: true, until: null } : null); };
const buttonOf = (html, id) => new RegExp(`<button[^>]*id="${id}"[^>]*>`).exec(html)?.[0] || '';

test('뮤즈 · 승인한 뒤 할 일 조회만 해도 들어온 것으로 센다', async () => {
  for (const kind of ['last_test', 'last_poll']) {
    const f = await room({ now: T, setup: (agents) => { agents[2].muse_oauth_work = { authorized_at: T - 600, last_tool_call: null, access_expired: false, refresh_available: true }; } });
    await f.click('easy-pick', { role: 'muse' });
    assert.equal(f.step(), '뮤즈에게 한마디 보내기');
    f.rest[2].native[kind] = T - 700;
    await f.refresh();
    assert.equal(f.step(), '뮤즈에게 한마디 보내기', '승인하기 전의 조회는 세지 않는다');
    assert.match(f.run("operationConnection('muse')"), /첫 호출 대기/);
    f.rest[2].native[kind] = T - 100;
    await f.refresh();
    assert.match(f.easy(), /뮤즈 연결이 끝났습니다/, kind);
    await f.click('easy-home');
    assert.match(row(f, 'muse'), /연결됨/);
    // 자세한 설정도 같은 말을 한다
    assert.doesNotMatch(f.page(), /승인만 끝남|호출 대기|승인을 받아 갔습니다/);
    assert.match(f.run("operationConnection('muse')"), /할 일 조회 확인/);
  }
});

test('번호 칸 · 다른 곳을 누른 사이 화면이 바뀌어도 적던 번호가 남고, 요청이 바뀌면 비운다', async () => {
  const f = await room({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } });
  await f.click('easy-pick', { role: 'pickle' });
  const box = realCard(f);
  field(f, '4829');
  f.run("expandedPanels.add('easy-help')");
  await f.quiet();
  assert.match(box.outerHTML, /data-panel="easy-help" open/, '화면은 새로 그렸다');
  assert.equal(field(f).value, '4829');
  // 통째로 새로 그려도 같다
  realCard(f, '#automation', f.page());
  field(f, '48291');
  f.ctx.automationCenter.redraw();
  assert.equal(field(f).value, '48291');
  // 새 요청의 칸에는 앞의 번호를 넣지 않는다
  f.agents[0].pair = pairing({ waiting: true, ticket: 'n'.repeat(43) });
  await watch(f);
  assert.equal(field(f).dataset.ticket, 'n'.repeat(43));
  assert.equal(field(f).value, '');
});

test('일시정지 중 · 메시지 단계에서 까닭과 다시 시작 단추를 말하고, 끝난 글도 사실대로다', async () => {
  for (const [k, ua] of [['pickle', mobile], ['pickle', 'Windows NT 10.0'], ['muse', mobile], ['grok', 'Windows NT 10.0']]) {
    const i = roles.indexOf(k);
    const f = await room({ now: T, ua, share: ua === mobile ? share() : null, setup: (agents) => {
      if (k === 'pickle') Object.assign(agents[0], { connected: true, last_seen: null, browser_approved: T - 60, browser_expires: T - 60 + 60 * 86400 });
      else agents[i][k === 'muse' ? 'muse_oauth_work' : 'app'] = { app: '앱', authorized_at: T - 60, last_tool_call: null, refresh_available: true };
    } });
    await f.click('easy-pick', { role: k });
    const title = f.step();
    assert.match(title, /보내기$/, k);
    assert.doesNotMatch(f.easy(), /일시정지/);
    paused(f);
    const html = f.easy(), alert = html.indexOf('협업실이 일시정지 중입니다');
    assert.equal(f.step(), title);
    assert.ok(alert > 0 && alert < html.indexOf('data-pause="resume"'), k);
    assert.match(html, /다시 시작한 뒤 메시지를 보내세요[\s\S]*<button[^>]*class="primary"[^>]*data-pause="resume"[^>]*>지금 다시 시작</, k);
    assert.doesNotMatch(html, /id="easy-msg|easy-scan|들어오면 저절로 끝납니다/, '지금 보내도 끝나지 않는 일을 시키지 않는다');
    paused(f, false);
    assert.match(f.easy(), ua === mobile || k !== 'pickle' ? /id="easy-msg/ : /easy-scan/, k);
  }
  // 승인하는 1단계는 일시정지와 상관없다
  const first = await room();
  paused(first);
  await first.click('easy-pick', { role: 'grok' });
  assert.match(first.easy(), /id="easy-url-open"/);
  assert.doesNotMatch(first.easy(), /일시정지/);
  const done = await room({ now: T, setup: everyone });
  done.agents[2] = Object.assign(done.agents[2], { app: null, muse_oauth_work: { authorized_at: T - 900, last_tool_call: T - 800, refresh_available: true } });
  await done.refresh();
  paused(done);
  await done.click('easy-pick', { role: 'muse' });
  assert.match(done.easy(), /뮤즈 연결이 끝났습니다[\s\S]*일시정지 중입니다\. 다시 시작하면 일합니다/);
  assert.doesNotMatch(done.easy(), /보내면 맡은 일을 합니다/);
});

test('새 키 · 이 기기에 없는 키를 붙여 넣으라고 하지 않는다', async () => {
  // 컴퓨터에서 만들고 QR로 휴대폰에서 이어 한 때
  const other = (agents, rest) => { everyone(agents); rest[0].app = { revision: 'c'.repeat(40), issued_at: T - 600, last_test: null, last_poll: null, grace: null, polls: 0 }; };
  const f = await room({ now: T, ua: mobile, share: share(), setup: other, hash: '#connect-pickle-key' + stampOf(T - 700) });
  await settle();
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
  assert.match(f.easy(), /에 만든 새 키가 이 기기에는 없습니다/);
  assert.doesNotMatch(f.easy(), /복사한 키를 붙여 넣으세요/);
  assert.match(buttonOf(f.easy(), 'easy-kept'), /class="primary"/, '이미 넣었으면 그대로 이어 간다');
  assert.match(buttonOf(f.easy(), 'easy-issue'), /class="light"/);
  await f.click('easy-kept');
  assert.doesNotMatch(f.easy(), /이 기기에는 없습니다|복사한 키를 붙여 넣으세요/);
  assert.match(f.easy(), /새 키 확인을 부탁하세요[\s\S]*id="easy-msg-share"/);
  assert.equal(f.sent('rest').length, 0);
  // 이 기기에서 새로 만들면 붙여 넣는 단계 그대로. 새로 고쳐도 기억하지만 키는 어디에도 남기지 않는다
  f.now = T + 5;
  await f.click('easy-issue', { role: 'pickle' });
  await f.press('copykey');
  assert.match(f.easy(), /복사한 키를 붙여 넣으세요/);
  assert.doesNotMatch(JSON.stringify(f.saved()), /irp_|f{40}/);
  const again = await room({ now: T + 60, ua: mobile, share: share(), saved: f.saved(), setup: (agents, rest) => { everyone(agents); rest[0].app = { ...f.rest[0].app }; } });
  assert.match(again.easy(), /복사한 키를 붙여 넣으세요/);
  // 만드는 중에 다른 메뉴로 갔으면 그 키를 보여 준 적이 없다
  const left = await keyRoom();
  let open; const gate = new Promise((r) => { open = r; });
  left.ctx.gate = gate;
  left.run("api = ((send) => async (path, body) => { const out = await send(path, body); if (path === 'rest') await gate; return out; })(api)");
  const making = left.click('easy-issue', { role: 'pickle' });
  await settle();
  left.run("mode = 'jobs'"); open(); await making;
  left.run("mode = 'operations'");
  left.now = T + 20; await left.refresh();
  assert.ok(!modalOf(left).open);
  assert.match(left.easy(), /이 기기에는 없습니다/);
});

test('새 키 · 피클이 받지 못한 키면 띠는 키 없이 고치기로 데려간다', async () => {
  const f = await keyRoom();
  f.dropped = true; f.now = T + 5;
  await f.click('easy-issue', { role: 'pickle' });
  assert.match(f.easy(), /만들어졌지만 받지 못했습니다/);
  await f.click('easy-home');
  const [, more] = /data-issue="pickle:key"[\s\S]*?data-value="easy-fix"([^>]*)>/.exec(strip(f)) || [];
  assert.match(strip(f), /피클 · 만든 새 키를 받지 못했습니다/);
  assert.doesNotMatch(strip(f), /아직 앱에 넣지 않았습니다|이어 하기/);
  await f.click('easy-fix', { role: 'pickle', ...Object.fromEntries([...more.matchAll(/ data-([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])) });
  assert.equal(f.step(), '피클에게 고치기 부탁하기');
});

test('새 키 · 복사한 키가 없을 때 나갈 길이 늘 보이고, 복사하지 않고 닫았으면 그것부터 말한다', async () => {
  const f = await keyRoom();
  await f.click('easy-issue', { role: 'pickle' });
  assert.doesNotMatch(f.easy(), /복사하지 않았습니다/, '키 창이 열려 있는 동안은 아직 모른다');
  modalOf(f).open = false; // 복사하지 않고 닫음
  f.ctx.automationCenter.keyClosed();
  assert.match(f.easy(), /키를 복사하지 않았습니다/);
  assert.match(buttonOf(f.easy(), 'easy-issue'), /class="primary"/);
  assert.match(f.easy(), />[^<]*새 키 다시 만들기</);
  assert.equal(f.easy().split('class="primary"').length, 2, '진한 단추는 하나');
  f.now = T + 9;
  await f.click('easy-issue', { role: 'pickle' });
  await f.press('copykey');
  assert.doesNotMatch(f.easy(), /복사하지 않았습니다/);
  assert.match(f.easy(), /id="easy-kept"[\s\S]*복사한 키가 없으면[\s\S]*새 키 다시 만들기</);
  assert.match(buttonOf(f.easy(), 'easy-issue'), /class="(flat|light)"/);
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
});

test('꺼 둔 비서 · 주소나 QR로 열면 단계 대신 켜기 단추가 나오고, 켜면 그 자리에서 이어 간다', async () => {
  for (const [k, name] of [['dots', '닷츠는'], ['grok', '그록은']]) for (const setup of [null, everyone]) for (const way of ['', '-key']) {
    const f = await room({ now: T, setup });
    f.off([k]);
    await f.link(`#connect-${k}${way}` + (way ? '' : stampOf(T - 60)));
    assert.ok(f.easy().includes(name + ' 꺼 두었습니다'), k + way);
    assert.match(f.easy(), new RegExp(`id="easy-on"[^>]*data-role="${k}"[^>]*>${name.slice(0, 2)} 켜기<`));
    assert.doesNotMatch(f.easy(), /<h3|easy-bar|끝났습니다|id="easy-(msg|url|issue)/, k + way);
    assert.equal(f.sent('start').length, 0);
    f.off([]);
    assert.ok(f.step(), '켜면 하던 단계');
    assert.doesNotMatch(f.easy(), /꺼 두었습니다/);
  }
});

test('글이 골라진 채 번호 요청이 오면 번호 칸이 나온다', async () => {
  const f = await room({ ua: mobile, share: share(), hash: '#connect-pickle' });
  await settle();
  const box = realCard(f);
  picked(f, '이음 연결을 부탁해');
  // 할 일이 그대로면 고른 글을 풀지 않는다
  const before = box.outerHTML;
  f.run("expandedPanels.add('easy-help')");
  await f.quiet();
  assert.equal(box.outerHTML, before);
  f.agents[0].pair = { ...f.agents[0].pair, waiting: true };
  await watch(f);
  assert.match(box.outerHTML, /id="pair-mark-pickle"/);
  // 승인·만료처럼 할 일이 바뀐 때도 그린다
  f.agents[0].pair = null;
  await watch(f);
  assert.match(box.outerHTML, /새 메시지 만들기/);
});

test('첫 확인 · 주소나 ‘조치 필요’ 단추로 열어도 8초 뒤에 다시 읽는다', async () => {
  for (const [hash, more] of [['#connect-pickle', { ua: mobile }], ['#connect-pickle', {}], ['#connect-grok', {}], ['#connect-pickle-key', { now: T, setup: oldKey }]]) {
    const f = await room({ hash, ...more });
    await settle();
    assert.equal(nextRead(f), 8000, hash);
  }
  const f = await room({ now: T, setup: oldKey });
  assert.equal(nextRead(f), 60000);
  await f.click('easy-fix', { role: 'pickle', fix: 'key' });
  assert.equal(nextRead(f), 8000);
});

test('처음부터 다시 · 옛 연결이 다녀간 것으로 끝났다고 하지 않는다', async () => {
  const f = await room({ now: T, setup: everyone });
  for (const [k, i, slot] of [['duet', 1, 'oauth'], ['grok', 5, 'app']]) {
    await f.click('easy-pick', { role: k });
    await f.click('easy-redo');
    const from = f.now;
    // 옛 승인으로 예약이 다녀감
    Object.assign(f.agents[i], { last_seen: from + 20 });
    f.agents[i][slot].last_tool_call = from + 20;
    f.agents[i].activity.history = [{ kind: 'integrated', via: 'oauth', at: from + 20 }];
    f.now = from + 30;
    await f.refresh();
    // 앱에 이미 있는 이음을 다시 연결하는 화면(1단계)에 그대로 있다
    assert.match(f.step(), /에서 이음 다시 연결하기$/, k);
    assert.match(f.easy(), /지금 연결도 잘 됩니다/);
    // ‘했어요’를 눌러도 그 앞에 다녀간 것은 세지 않는다
    await f.click('easy-next', { step: 'connect' });
    assert.equal(f.step(), guide.easy.roles[k].steps[1].title, k);
    // 새로 승인하고 들어온 것은 끝
    f.agents[i][slot] = { app: '앱', authorized_at: f.now + 5, last_tool_call: f.now + 9, refresh_available: true };
    f.agents[i].activity.history = [{ kind: 'integrated', via: 'oauth', at: f.now + 9 }];
    f.now += 20;
    await f.refresh();
    assert.match(f.easy(), /연결이 끝났습니다/, k);
    await f.click('easy-home');
  }
});

test('인터넷이 끊겼을 때 · 브라우저의 영어 글 대신 할 일을 말한다', async () => {
  const f = await room({ setup: (agents) => { agents[0].pair = pairing({ waiting: true }); } });
  await f.click('easy-pick', { role: 'pickle' });
  field(f, '482915');
  f.cut = ['/api/approve'];
  await approve(f);
  assert.equal(f.ctx.document.querySelector('#pair-say-pickle').textContent, '인터넷 연결을 확인하고 다시 누르세요');
  assert.equal(field(f).value, '482915');
  // 휴대폰에서 보낼 글을 미리 만들 때와, ‘연결 시작’을 직접 누를 때
  const phone = await room({ ua: mobile });
  phone.cut = ['/api/start'];
  await phone.click('easy-pick', { role: 'pickle' });
  assert.equal(phone.said(), '인터넷 연결을 확인하고 다시 누르세요');
  await assert.rejects(phone.press('start', { value: 'pickle' }), /^Error: 인터넷 연결을 확인하고 다시 누르세요$/);
});

test('피클에게 보내기 · 휴대폰에서는 단추가 보낼 글보다 위이고, 글은 접혀 있다가 복사가 막히면 펼쳐진다', async () => {
  const f = await room({ ua: mobile, share: share(), hash: '#connect-pickle' });
  await settle();
  const at = (t) => { const i = f.easy().indexOf(t); assert.ok(i > 0, t); return i; };
  assert.ok(at('class="easy-do"') < at('id="msg-pickle-share"') && at('id="msg-pickle-share"') < at('id="msg-pickle-btn"') && at('id="msg-pickle-btn"') < at('id="msg-pickle"'));
  assert.match(f.easy(), /<details class="send-view"[^>]*data-panel="send-msg-pickle" ?><summary>메시지 보기<\/summary>\s*<div class="send-prompt" id="msg-pickle">/);
  assert.match(f.easy(), /class="send-how" id="msg-pickle-how" hidden>길게 눌러 복사하세요</);
  // 글을 만든 뒤에 카드를 다시 맨 위로 올린다
  f.agents[0].pair = null; await watch(f); f.scrolled.length = 0;
  await f.click('easy-home'); await f.click('easy-pick', { role: 'pickle' });
  assert.equal(f.sent('start').length, 2);
  assert.ok(f.scrolled.filter((id) => id === '#ops-easy').length >= 2, '고른 때와 글을 만든 뒤');
  f.ctx.document.querySelector('#msg-pickle').textContent = '보낼 글';
  f.clipOk = false;
  await f.press('clip', { target: 'msg-pickle' });
  assert.match(f.easy(), /<details class="send-view"[^>]*open>/);
  assert.match(f.easy(), /class="send-how" id="msg-pickle-how">길게 눌러 복사하세요</);
  // 노트북에서는 지금처럼 글이 바로 보인다
  const pc = await room({ setup: (agents) => { agents[0].pair = pairing(); } });
  await pc.click('easy-pick', { role: 'pickle' }); await pc.click('easy-here');
  assert.doesNotMatch(pc.easy(), /send-view/);
  assert.match(pc.easy(), /id="msg-pickle-how" hidden>위 글을 골라 Ctrl\+C로 복사하세요</);
});

test('번호 칸이 이 카드에 있으면 · 위의 노란 줄과 조치 필요 줄로 밀어내지 않는다', async () => {
  const f = await room();
  const yellow = () => f.ctx.document.querySelector('#ops-approvals');
  await f.click('easy-pick', { role: 'pickle' });
  f.page(); f.scrolled.length = 0;
  f.agents[0].pair = pairing({ waiting: true });
  await watch(f);
  assert.equal(f.ctx.automationCenter.marking('pickle'), true);
  assert.deepEqual([yellow().hidden, yellow().textContent], [true, '']);
  assert.ok(f.scrolled.includes('#ops-easy'), '번호 칸이 처음 나올 때 카드를 맨 위로');
  assert.doesNotMatch(strip(f), /브라우저 승인 요청|이상 없음/);
  assert.match(f.run('operations()'), /<p id="ops-approvals"[^>]* hidden><\/p>/);
  // 이미 나와 있으면 다시 끌어 올리지 않는다
  f.scrolled.length = 0; f.run("expandedPanels.add('easy-help')");
  await f.quiet();
  assert.deepEqual(f.scrolled, []);
  // 목록으로 나가면 둘 다 다시 보인다
  await f.click('easy-home');
  assert.match(strip(f), /브라우저 승인 요청/);
  assert.deepEqual([yellow().hidden, /승인 요청 1건/.test(yellow().textContent)], [false, true]);
  // 다른 칸에 적는 중이면 끌어 올리지 않는다
  const typing = await room();
  await typing.click('easy-pick', { role: 'pickle' }); typing.page(); typing.scrolled.length = 0;
  typing.ctx.document.activeElement = { id: 'search', tagName: 'INPUT', dataset: {}, focus() {} };
  typing.agents[0].pair = pairing({ waiting: true });
  await watch(typing);
  assert.ok(!typing.scrolled.includes('#ops-easy'));
});

test('비서를 고르거나 단계가 바뀌면 카드를 맨 위로 올린다', async () => {
  const f = await room();
  const moved = async (value, data) => { f.scrolled.length = 0; await f.click(value, data); return f.scrolled.at(-1) === '#ops-easy'; };
  assert.ok(await moved('easy-pick', { role: 'pickle' }), '고르기');
  assert.ok(await moved('easy-here'), '이 컴퓨터에서 하기');
  await f.click('easy-pick', { role: 'grok' });
  assert.ok(await moved('easy-way', { way: 'pc' }), '다른 방법');
  assert.ok(await moved('easy-next', { step: 'install' }), '다음');
  assert.ok(await moved('easy-back', { step: 'install' }), '앞 단계');
});

test('새 키 화면을 열어 둔 동안 · 위에 빨간 ‘조치 필요’를 또 띄우지 않고, 이상 없음이라고도 하지 않는다', async () => {
  const f = await keyRoom();
  await f.click('easy-issue', { role: 'pickle' });
  await f.press('copykey');
  f.now = T + 5; await f.refresh();
  assert.equal(f.step(), '피클 앱에 새 키 넣기');
  assert.doesNotMatch(f.page(), /조치 필요 1건|이상 없음/);
  assert.match(f.page(), /id="ops-issues"[^>]*hidden/);
  await f.click('easy-home');
  assert.match(strip(f), /새 키를 아직 앱에 넣지 않았습니다[\s\S]*이어 하기/);
  // 다른 비서의 일은 그대로 알린다
  await f.click('easy-fix', { role: 'pickle', fix: 'key', at: String(f.rest[0].app.issued_at) });
  f.rest[5].stale = [{ kind: 'rest', retired_at: T - 600, retired_by: 'lost', seen: T - 100 }];
  await f.refresh();
  assert.match(strip(f), /조치 필요 1건[\s\S]*그록/);
  assert.doesNotMatch(strip(f), /피클 · 새 키/);
});

test('새 키 창 · 어려운 말이 없다', async () => {
  for (const [k, where] of [['pickle', '피클 앱 ‘비밀 정보’ 칸'], ['muse', '뮤즈 앱의 보안 설정 칸'], ['dots', '키를 넣어 둔 앱의 보안 설정 칸'], ['grok', '키를 넣어 둔 앱의 보안 설정 칸']]) {
    const f = await room({ now: T, ua: mobile, share: share(), setup: everyone });
    await f.click('easy-fix', { role: k, fix: 'key' });
    await f.click('easy-issue', { role: k });
    const html = modalOf(f).innerHTML;
    assert.ok(html.includes('<li>넣을 곳 · ' + where + '</li>'), k);
    assert.match(html, /복사한 키는 60초 뒤 지워질 수 있으니 바로 붙여 넣으세요/);
    assert.match(html, /<label>새 키<input/);
    assert.doesNotMatch(html, /클립보드|헤더|커넥터|조회 전용|제한|REST/, k);
    await f.press('copykey');
    assert.doesNotMatch(f.said(), /클립보드/);
  }
});

// ── 검토에서 나온 막힘 ──
test('새 키 · 앱에 넣기 전에는 메시지 복사를 두지 않는다. 방금 복사한 키가 지워지기 때문이다', async () => {
  for (const [k, open] of [['muse', '뮤즈 열기'], ['pickle', ''], ['dots', '']]) {
    const f = await room({ ua: mobile, now: T, setup: oldKey });
    await f.click('easy-fix', { role: k, fix: 'key' });
    await f.click('easy-issue', { role: k });
    await f.press('copykey');
    assert.match(f.easy(), /2 \/ 2/, k);
    assert.doesNotMatch(f.easy(), /id="easy-msg|data-send=|메시지 복사/, k + ' · 키를 덮어쓰는 단추가 없다');
    if (open) assert.match(f.easy(), new RegExp(`<a class="easy-link primary"[^>]*>${open} ↗<`), k);
    assert.equal(f.easy().split(/class="(?:easy-link )?primary"/).length, 2, k + ' · 진한 단추는 하나');
    assert.match(f.easy(), /id="easy-kept"[^>]*>키를 앱에 넣었어요</, k);
    await f.click('easy-kept');
    assert.match(f.easy(), /id="easy-msg"/, k + ' · 넣은 뒤에 확인을 부탁한다');
    assert.doesNotMatch(f.easy(), /복사한 키를 붙여 넣으세요|id="easy-kept"/, k);
  }
});

test('키 복사 · 다른 앱에 가 있어 지우지 못했으면 이음으로 돌아왔을 때 지운다', async () => {
  const f = await keyRoom(), board = f.ctx.navigator.clipboard, read = board.readText;
  await f.click('easy-issue', { role: 'pickle' });
  assert.match(modalOf(f).innerHTML, /60초 뒤 지워질 수 있으니 바로 붙여 넣으세요/);
  await f.press('copykey');
  assert.match(f.said(), /60초 뒤 지워질 수 있으니 바로 붙여 넣으세요/);
  board.readText = async () => { throw Error('Document is not focused.'); };
  for (const [fn] of f.later.filter(([, ms]) => ms === 60000)) await fn();
  assert.equal(f.clip.at(-1), newKey, '아직 남아 있다');
  board.readText = read;
  for (const fn of f.listeners.visibilitychange || []) await fn();
  await settle();
  assert.equal(f.clip.at(-1), '');
  // 한 번 지운 뒤에는 다시 건드리지 않는다
  await board.writeText(newKey);
  for (const fn of f.listeners.visibilitychange || []) await fn();
  await settle();
  assert.equal(f.clip.at(-1), newKey);
});

test('다시 연결 · 화면을 읽은 뒤 누르기 전에 한 승인은 새 연결로 세지 않는다', async () => {
  const f = await room({ now: T, setup: everyone });
  await f.click('easy-pick', { role: 'dots' });
  f.agents[3].app = { app: 'ChatGPT', authorized_at: T + 40, last_tool_call: T + 50 }; f.now = T + 60;
  await f.click('easy-redo');
  assert.equal(f.saved().since, T + 60, '방금 다시 읽은 서버 시각부터 센다');
  await f.refresh();
  assert.match(f.easy(), /1 \/ 2/);
});

test('띠 · 피클의 키가 안 맞으면 언제나 피클 고치기 하나다. 새 키는 고치기 화면 맨 아래에만 있다', async () => {
  const stale = (by, kind = 'rest') => [{ kind, retired_at: T - 600, retired_by: by, seen: T - 100 }];
  const app = { revision: 'c'.repeat(40), issued_at: T - 9000, last_test: T - 8000, last_poll: null, grace: null, polls: 0 };
  for (const [name, more] of Object.entries({ pc: { stale: stale('pc') }, lost: { stale: stale('lost') }, issue: { stale: stale('issue') }, off: { stale: stale('off') }, device: { stale: stale('device') },
    'lost·지금 키는 됨': { stale: stale('off'), app: { ...app, last_poll: T - 5000 } } })) {
    const f = await room({ now: T, setup: (agents, rest) => { everyone(agents); Object.assign(rest[0], more); } });
    const line = /<li data-issue="pickle:key"[\s\S]*?<\/li>/.exec(strip(f))?.[0] || '';
    assert.deepEqual([...line.matchAll(/<button[^>]*>([^<]*)</g)].map((m) => m[1]), ['피클 고치기'], name);
    assert.doesNotMatch(line, /새 키/, name);
    await f.click('easy-fix', { role: 'pickle', fix: 'fix' });
    assert.match(f.easy(), /피클에게 고치기 부탁하기[\s\S]*data-fix="key"/, name);
  }
});

// ── 2단계 · 자동 실행 ──
// 닷츠를 앱으로 연결해 둔 협업실. 예약은 아직 없다
const dotsLinked = (agents) => { agents[3].app = { app: 'ChatGPT', authorized_at: clock - 600, last_tool_call: clock - 500 }; agents[3].activity.history = [{ kind: 'integrated', via: 'account', at: clock - 500 }]; };

test('2단계 · 연결이 끝나면 같은 화면에서 자동 실행으로 이어지고, 예약이 이음을 확인하면 저절로 끝난다', async () => {
  const f = await room();
  await f.click('easy-pick', { role: 'dots' });
  f.agents[3].app = { app: 'ChatGPT', authorized_at: clock, last_tool_call: clock };
  f.agents[3].activity.history = [{ kind: 'integrated', via: 'account', at: clock }];
  await f.refresh();
  assert.match(f.easy(), /닷츠 연결이 끝났습니다/);
  assert.match(f.easy(), /id="easy-auto"[\s\S]*2단계 · 자동 실행[\s\S]*ChatGPT에 ‘이음 닷츠 조회’ 예약이 있는지 보기/);
  assert.match(f.easy(), /id="easy-auto-msg" hidden>이음 닷츠/, '예약을 부탁할 글');
  assert.match(f.easy(), /id="easy-auto-next"[^>]*>[^<]*예약이 있어요/);
  await f.click('easy-auto-next');
  assert.match(f.easy(), /첫 예약 조회를 기다립니다/);
  assert.doesNotMatch(f.easy(), /id="easy-auto-next"/, '확인했다고 한 뒤에는 기다리기만 한다');
  f.agents[3].activity.history.push({ kind: 'integrated', via: 'account', at: clock + 3600, scheduled: true }); f.now = clock + 3610;
  await f.refresh();
  assert.match(f.easy(), /class="easy-auto ok" id="easy-auto"/);
  assert.doesNotMatch(f.easy(), /예약 부탁하기|예약이 있어요/);
});

test('2단계 · 연결만 된 비서는 목록에서 ‘2단계 남음’과 단추 하나로 알리고, 나중에 하기로 하면 조르지 않는다', async () => {
  const store = new Map(), f = await room({ setup: dotsLinked, store });
  assert.match(f.easy(), /id="easy-pick-dots"[\s\S]*?연결됨 · 2단계(&nbsp;| )남음[\s\S]*?<span class="easy-go[^"]*">2단계 설정</);
  await f.click('easy-pick', { role: 'dots' });
  assert.match(f.easy(), /id="easy-auto-later"[^>]*>[^<]*나중에 하기/);
  await f.click('easy-auto-later');
  assert.match(f.easy(), /나중에 하기로 했습니다[\s\S]*id="easy-auto-on"[^>]*>[^<]*2단계 이어서 하기/);
  assert.doesNotMatch(f.easy(), /예약이 있어요/);
  await f.click('easy-home');
  assert.match(f.easy(), /id="easy-pick-dots"[\s\S]*?<span class="easy-go[^"]*">보기</);
  assert.doesNotMatch(f.easy(), /2단계(&nbsp;| )남음/);
  // 새로 고쳐도 기억한다
  const again = await room({ setup: dotsLinked, store });
  assert.doesNotMatch(again.easy(), /2단계(&nbsp;| )남음/);
  await again.click('easy-pick', { role: 'dots' });
  assert.match(again.easy(), /id="easy-auto-on"/);
  await again.click('easy-auto');
  assert.match(again.easy(), /id="easy-auto-next"/);
});

test('2단계 · 비서마다 쉬운 방법 하나만 보이고, 피클에게는 컴퓨터를 권하지 않는다', async () => {
  const f = await room({ now: T, setup: allSet });
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /id="easy-auto"[\s\S]*피클 앱에 ‘이음 조회’ 예약이 있는지 보기/);
  assert.match(f.easy(), /id="easy-auto-msg" hidden>이음 피클 · 자동 조회 설정/);
  assert.doesNotMatch(f.easy(), /data-way="pc"/);
  await f.click('easy-home');
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /id="easy-auto"[\s\S]*data-value="method"[^>]*data-role="duet"[^>]*>[\s\S]*?호출 연결 창 열기/);
  assert.match(f.easy(), /data-value="easy-fresh"[^>]*data-way="pc"[^>]*>[^<]*컴퓨터에 맡기기/);
  assert.doesNotMatch(f.easy(), /혼자서도 일하게 하기/);
  await f.click('easy-home');
  await f.click('easy-pick', { role: 'muse' });
  assert.match(f.easy(), /id="easy-auto"[\s\S]*뮤즈 앱에 넣을 키 만들기[\s\S]*data-value="easy-fix"[^>]*data-fix="key"/);
  f.rest[2].app = { revision: 'c'.repeat(40), issued_at: T + 10, last_test: T + 20, last_poll: null, grace: null, polls: 0 }; f.now = T + 30;
  await f.refresh();
  assert.match(f.easy(), /뮤즈 앱 ‘예정’에 반복 작업이 있는지 보기/);
  assert.match(f.easy(), /id="easy-auto-msg" hidden>이음 뮤즈 · 자동 조회 설정/);
  // 대화로 부르기만 해도 되는 비서는 처음 확인한 것으로 끝난 것이다
  await f.click('easy-home');
  assert.match(f.easy(), /id="easy-pick-gemini"[\s\S]*?<span class="easy-go[^"]*">보기</);
  await f.click('easy-pick', { role: 'gemini' });
  assert.match(f.easy(), /class="easy-auto ok" id="easy-auto"/);
});

test('2단계 · 직접 부르기로 정한 듀엣은 끝난 것으로 보고 조르지 않는다', async () => {
  const f = await room({ runners: { duet: { runner: 'app' } }, setup: (agents) => { agents[1].oauth = { authorized_at: clock - 900, last_tool_call: clock - 60 }; } });
  assert.doesNotMatch(f.easy(), /2단계(&nbsp;| )남음/);
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /class="easy-auto ok" id="easy-auto"/);
  assert.doesNotMatch(f.easy(), /호출 연결 창 열기/);
});

test('사용 스위치 · 목록의 비서마다 켜고 끄는 스위치가 있어 자세한 설정을 열지 않아도 된다', async () => {
  const f = await room({ setup: dotsLinked });
  for (const k of ['duet', 'muse', 'dots', 'gemini', 'grok'])
    assert.match(f.easy(), new RegExp(`id="easy-pick-${k}"[\\s\\S]*?</button><label class="role-switch"[^>]*><input type="checkbox" role="switch" data-roleswitch="${k}" checked`), k);
  assert.match(f.easy(), /id="easy-pick-pickle"[\s\S]*?<\/button><span class="role-switch fixed"/);
  f.off(['grok']);
  await f.refresh();
  assert.match(f.easy(), /class="easy-pick is-off" id="easy-pick-grok"[\s\S]*?data-roleswitch="grok" +aria/);
});

test('비서 카드 · ‘2단계 설정하기’는 자세한 설정이 아니라 연결 마법사의 2단계를 연다', async () => {
  const f = await room({ setup: dotsLinked });
  await f.click('tracking', { role: 'dots' });
  assert.match(f.easy(), /<h2 id="easy-title">닷츠/);
  assert.match(f.easy(), /id="easy-auto-next"/);
});

test('안내 자료 · 2단계도 비서마다 할 일은 셋까지이고 다음으로 가는 길이 있다', () => {
  const auto = guide.easy.auto;
  for (const k of roles) {
    const steps = auto.roles[k].steps;
    assert.ok(steps.length >= 1 && steps.length <= 3, k);
    for (const s of steps) {
      assert.ok(s.ids.length && s.title && s.do.length <= 3, k + ' · ' + s.title);
      assert.ok(s.send || s.next || s.dialog || s.fix || s.wait, s.title + ' · 다음으로 가는 길');
      for (const t of s.do) assert.ok(t.length <= 75, t);
    }
  }
  assert.equal(auto.roles.pickle.pc, false, '피클은 PC 도구를 권하지 않는다');
  // 대화로 부르기만 해도 되는 비서에게는 2단계를 조르지 않는다
  assert.deepEqual(roles.filter((k) => auto.roles[k].optional), ['gemini', 'grok']);
});

test('2단계 · 연결 키로 쓰는 비서도 2단계가 남았다고 알리고, 누르면 연결 단계가 아니라 2단계가 열린다', async () => {
  const store = {};
  const f = await room({ store });
  Object.assign(f.agents[0], { mcp_issued: clock - 9000, mcp_seen: clock - 60 });
  await f.refresh();
  assert.match(row(f, 'pickle'), /키로 연결됨 · 2단계 남음[\s\S]*>2단계 설정</);
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /피클은 연결 키로 이음에 연결돼 있습니다/);
  assert.match(f.easy(), /id="easy-auto-step">피클 앱에 ‘이음 조회’ 예약이 있는지 보기/);
  assert.match(f.easy(), /id="easy-auto-next"/);
  assert.doesNotMatch(f.easy(), /data-way="pc"/);
  // 나중에 하기로 하면 목록은 예전처럼 ‘연결 바꾸기’만 보인다
  await f.click('easy-auto-later');
  assert.match(f.easy(), /나중에 하기로 했습니다/);
  await f.click('easy-home');
  assert.match(row(f, 'pickle'), /연결 키로 쓰는 중 · \S+( 전)? 확인[\s\S]*>연결 바꾸기</);
  // 다시 열면 같은 화면이고, 앱 연결로 바꾸는 길은 단추 하나로 남아 있다
  await f.click('easy-pick', { role: 'pickle' });
  assert.match(f.easy(), /id="easy-auto-on"/);
  assert.match(f.easy(), /id="easy-swap"[^>]*>앱 연결로 바꾸기</);
  await f.click('easy-swap');
  assert.doesNotMatch(f.easy(), /연결 키로 이음에 연결돼 있습니다|id="easy-auto"/);
  assert.match(f.easy(), /<h2 id="easy-title">피클 연결하기/);
});

test('비서 카드 · 연결 키로 쓰는 비서의 ‘2단계 설정하기’도 마법사의 2단계를 연다', async () => {
  const f = await room();
  Object.assign(f.agents[3], { mcp_issued: clock - 9000, mcp_seen: clock - 60 });
  await f.refresh();
  await f.click('tracking', { role: 'dots' });
  assert.match(f.easy(), /닷츠는 연결 키로 이음에 연결돼 있습니다/);
  assert.match(f.easy(), /id="easy-auto-step">ChatGPT에 ‘이음 닷츠 조회’ 예약이 있는지 보기/);
});

// ── 모두 부르기: 작업실(ui/office.js)에서 시작해 밖에 있는 비서를 차례로 연결한다 ──
const callStrip = (f) => /<div class="easy-call"[\s\S]*?<\/div>\s*<\/div>/.exec(f.easy())?.[0] || '';
const arrive = (f, role) => {
  const a = f.agents[roles.indexOf(role)];
  // 앱이 승인을 받아 가고(10초 뒤), 비서가 그 승인으로 이음에 들어왔다(30초 뒤)
  a.app = { app: 'x', authorized_at: f.now + 10, last_tool_call: null };
  a.activity.history = [{ kind: 'integrated', via: role === 'dots' ? 'account' : 'oauth', at: f.now + 30 }];
  f.now += 31;
};

test('모두 부르기 · 한 비서가 들어오면 저절로 다음 비서의 연결 화면으로 넘어가고, 모두 들어오면 작업실로 가는 단추가 나온다', async () => {
  const f = await room();
  assert.equal(callStrip(f), '', '부르기 전에는 줄이 없다');
  assert.equal(f.ctx.automationCenter.call(['grok', 'dots', 'nobody']), 'dots', '비서 순서대로 첫 비서를 돌려준다');
  await f.link('#connect-dots');
  assert.equal(f.step(), 'ChatGPT에 이음 넣기');
  assert.match(callStrip(f), /모두 부르기/);
  assert.match(callStrip(f), /2명 중 0명 들어옴/);
  assert.match(callStrip(f), /class="is-now"[^>]*>(?:(?!<\/li>)[\s\S])*닷츠(?:(?!<\/li>)[\s\S])*연결하는 중/);
  assert.match(callStrip(f), /<li>(?:(?!<\/li>)[\s\S])*그록(?:(?!<\/li>)[\s\S])*기다리는 중/);
  assert.match(callStrip(f), /닷츠가 들어오면 저절로 다음 비서로 넘어갑니다/);
  assert.doesNotMatch(f.easy(), / style="/, '꾸밈은 CSS로만 한다');
  arrive(f, 'dots');
  await f.refresh();
  assert.equal(f.step(), 'Grok에 이음 넣기', '닷츠가 들어오자 그록 차례로 넘어간다');
  assert.match(callStrip(f), /2명 중 1명 들어옴/);
  assert.match(callStrip(f), /class="is-in"[^>]*>(?:(?!<\/li>)[\s\S])*닷츠(?:(?!<\/li>)[\s\S])*들어옴/);
  assert.match(f.said(), /닷츠가 들어왔습니다/);
  arrive(f, 'grok');
  await f.refresh();
  assert.match(callStrip(f), /모두 들어왔습니다/);
  assert.match(callStrip(f), /data-value="easy-call-office"[^>]*>작업실로 가기</);
  assert.match(f.easy(), /id="easy-pick-grok"/, '끝나면 비서 목록으로 돌아온다');
  await f.click('easy-call-office');
  assert.equal(f.ctx.localStorage.getItem('ieum-call'), null, '끝난 부르기는 지운다');
  assert.equal(f.url, '/room#office');
});

test('모두 부르기 · 건너뛰면 다음 비서로 가고, 그만하면 줄이 사라지며 하던 연결은 그대로 둔다', async () => {
  const f = await room();
  f.ctx.automationCenter.call(['duet', 'dots', 'grok']);
  await f.link('#connect-duet');
  assert.match(callStrip(f), /data-value="easy-call-skip"[^>]*>건너뛰기</);
  await f.click('easy-call-skip');
  assert.equal(f.step(), 'ChatGPT에 이음 넣기', '듀엣을 건너뛰고 닷츠로');
  assert.match(callStrip(f), /class="is-skip"[^>]*>(?:(?!<\/li>)[\s\S])*듀엣(?:(?!<\/li>)[\s\S])*건너뜀/);
  await f.click('easy-home');
  assert.match(callStrip(f), /data-value="easy-call-go"[^>]*>이어서 부르기</, '목록으로 나가면 이어서 부르기가 나온다');
  await f.click('easy-call-go');
  assert.equal(f.step(), 'ChatGPT에 이음 넣기');
  await f.click('easy-call-stop');
  assert.equal(callStrip(f), '');
  assert.equal(f.step(), 'ChatGPT에 이음 넣기', '하던 연결 화면은 그대로');
  assert.equal(f.ctx.localStorage.getItem('ieum-call'), null);
});

test('모두 부르기 · 새로 고쳐도 이어지고, 건너뛴 비서가 있으면 몇 명이 들어왔는지와 남은 일을 알린다', async () => {
  const store = new Map();
  const f = await room({ store });
  f.ctx.automationCenter.call(['dots', 'grok']);
  await f.link('#connect-dots');
  const again = await room({ store, hash: '#connect-dots' });
  assert.match(callStrip(again), /2명 중 0명 들어옴/, '새로 고친 화면에도 줄이 있다');
  arrive(again, 'dots');
  await again.refresh();
  assert.equal(again.step(), 'Grok에 이음 넣기');
  await again.click('easy-call-skip');
  assert.match(callStrip(again), /2명 중 1명이 들어왔습니다/);
  assert.match(callStrip(again), /남은 비서는 아래 목록에서 연결할 수 있습니다/);
  const words = callStrip(again).replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(words, /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON/, '쉬운 말만 쓴다');
});

test('모두 부르기 · 지금 비서가 연결 키 같은 다른 길로 들어와도 다음 비서로 넘어간다', async () => {
  const f = await room();
  f.ctx.automationCenter.call(['dots', 'grok']);
  await f.link('#connect-dots');
  assert.equal(f.step(), 'ChatGPT에 이음 넣기');
  f.agents[3].mcp_seen = f.now;
  await f.refresh();
  assert.equal(f.step(), 'Grok에 이음 넣기', '닷츠가 연결 키로 들어왔으니 그록 차례');
  assert.match(callStrip(f), /2명 중 1명 들어옴/);
});
