// 비서 연결하기: 비서 하나를 고르면 할 일이 하나씩 나오고, 이음에 남은 실제 기록으로 저절로 넘어간다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext, runInNewContext } from 'node:vm';

const read = (p) => readFileSync(p, 'utf8');
const guide = JSON.parse(read('shared/guide.json')), prompts = JSON.parse(read('ui/prompts.json'));
const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const src = (site) => [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + (site ? ',PERSONAL_INSTALL=true' : '') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "", openDuet() {} };',
  read('ui/qr.js'), read('ui/easy.js'), read('ui/automation.js'), 'globalThis.automationCenter = automationCenter;', read('ui/connection-check.js'), read('ui/app.js'),
].join('\n;\n');
const clock = 100_000;

async function room({ saved = null, site = false, hash = '#operations', peek = null, ua = 'Windows NT 10.0', devices = [], runners = null, down = false, late = null, setup = null } = {}) {
  const agents = roles.map((role) => ({ role, connected: false,
    monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
    activity: { last_integrated: null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history: [] } }));
  const guideCommand = site ? "$env:IEUM_ORIGIN='https://example.test'; irm 'https://guide.example/connect.txt' | iex" : undefined;
  const rest = roles.map((role) => ({ role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: 0, revision: null, issued_at: null, expires_at: null,
    last_test: null, last_poll: null, previous_poll: null, last_ready: null, native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null },
    connect_ready: !site, connect_guide: guideCommand }));
  setup?.(agents, rest);
  const f = { agents, rest, down, runners, calls: [], devices, events: { ready: true, active: 0 }, now: clock, nodes: new Map(), listeners: {}, timers: [] };
  const node = (id) => {
    if (!f.nodes.has(id)) f.nodes.set(id, { innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '', textContent: '',
      addEventListener() {}, removeAttribute() {}, setAttribute() {}, focus() {}, scrollIntoView() {}, showModal() { this.open = true; }, close() { this.open = false; } });
    return f.nodes.get(id);
  };
  const ctx = {
    crypto, TextEncoder, URL, URLSearchParams, Response, location: new URL('/room' + hash, 'https://example.test'),
    navigator: { userAgent: ua, clipboard: { async writeText() {}, async readText() { return ''; } } },
    document: { querySelector: (s) => (s.includes(':focus') ? null : node(s)), querySelectorAll: () => [], getElementById: (id) => node('#' + id),
      addEventListener(type, fn) { (f.listeners[type] ||= []).push(fn); } },
    window: { addEventListener() {} }, setInterval(fn) { f.timers.push(fn); }, clearTimeout() {}, setTimeout() { return 0; },
    fetch: async (url, options) => {
      if (String(url).includes('/.well-known/')) return Response.json({}, { status: 404 });
      if (url === '/api/state') return Response.json({ role: 'owner', jobs: [], agents, compose_workspace: 'a' });
      const body = JSON.parse(options.body);
      f.calls.push({ path: url, ...body });
      if (late === url) await new Promise(() => {});
      if (url === '/api/automation' && f.down) return Response.json({ error: '잠시 뒤' }, { status: 503 });
      if (url === '/api/automation') return Response.json({ agents, now: f.now, items: [], rest, preferred: { duet: {} } });
      if (url === '/api/autorun') return Response.json({ roles: { dots: { mode: 'none', events: f.events } }, runners: f.runners });
      if (url === '/api/devices') return f.devices ? Response.json({ devices: f.devices }) : Response.json({ error: '잠시 뒤' }, { status: 503 });
      if (url === '/api/connections') return Response.json({ agents });
      if (url === '/api/pairpeek') return Response.json(peek);
      if (url === '/api/pairconnect') return Response.json({ ok: true, roles: body.roles, mcp: body.mcp });
      throw Error('unexpected ' + url);
    },
  };
  const kept = new Map(saved ? [['ieum-easy', JSON.stringify(saved)]] : []);
  ctx.localStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, v) => { kept.set(key, v); } };
  f.ctx = ctx;
  f.saved = () => JSON.parse(kept.get('ieum-easy'));
  ctx.history = { replaceState: (a, b, to) => { f.url = to; ctx.location = new URL(to, 'https://example.test'); } };
  const ready = runInContext(src(site), createContext(ctx));
  if (!late) await ready; // late: 끝내 오지 않는 답은 기다리지 않는다
  await new Promise((r) => setTimeout(r, 15));
  f.click = async (value, data = {}) => { await ctx.automationCenter.click({ dataset: { value, ...data }, setAttribute() {} }); await new Promise((r) => setTimeout(r, 2)); };
  f.refresh = async () => { for (const fn of f.timers) await fn(); await new Promise((r) => setTimeout(r, 5)); await ctx.automationCenter.refresh(); };
  // 8초마다 저절로 하는 확인
  f.quiet = async () => { await ctx.automationCenter.refresh(true); await settle(); };
  f.link = async (to) => { ctx.location = new URL('/room' + to, 'https://example.test'); await ctx.automationCenter.enter(); await settle(); };
  f.off = (list) => runInContext('state.role_off = ' + JSON.stringify(list), ctx);
  f.page = () => ctx.automationCenter.page();
  f.easy = () => /<section class="easy[\s\S]*?<\/section>/.exec(f.page())[0];
  f.step = () => /<h3[^>]*>([^<]*)/.exec(f.easy())?.[1];
  return f;
}
const keyed = (f, role, at) => { f.rest[roles.indexOf(role)].issued_at = at; };
const device = (role, state = 'ok') => ({ device: 'a'.repeat(32), host: 'HOME-PC', roles: [role], cli: { [role]: 'claude' }, version: '0.12.0', last_seen: clock, first_seen: clock, paused: false, status: { [role]: { state, text: '' } }, runs: [], commands: [] });

test('첫 화면 · 비서 여섯을 고르는 단추만 먼저 보이고, 자세한 설정은 접혀 있다', async () => {
  const f = await room(), html = f.page();
  for (const k of roles) assert.match(f.easy(), new RegExp(`id="easy-pick-${k}"[\\s\\S]*?${guide.easy.roles[k].app.replace(/[()]/g, '\\$&')}[\\s\\S]*?연결 전`));
  assert.match(html, /<details class="ops-more" data-panel="ops-more" >/);
  assert.ok(html.indexOf('ops-easy') < html.indexOf('ops-more'));
});

const row = (f, k) => new RegExp(`id="easy-pick-${k}"[\\s\\S]*?</(?:button|div)></li>`).exec(f.easy())?.[0].replaceAll('&nbsp;', ' ') || '';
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
  assert.match(row(f, 'dots'), /연결됨 · 2시간 전 확인/);
  assert.match(row(f, 'duet'), /다시 연결해야 해요[\s\S]*easy-go primary">다시 연결</);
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
      for (const t of s.do) assert.ok(t.length <= 75, t);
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

test('처음부터 다시 · 지난 기록은 세지 않고 1단계부터 보여 준다', async () => {
  const f = await room();
  f.agents[1].oauth = { authorized_at: clock - 500, last_tool_call: clock - 400 };
  await f.refresh();
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
  await f.click('easy-redo');
  assert.equal(f.step(), 'Claude에 이음 넣기');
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
  assert.equal(f.step(), 'Grok에 이음 넣기');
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
  assert.match(pc.easy(), /휴대폰에서 이어 하기[\s\S]*<svg viewBox/);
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
  assert.match(read('ui/app.js'), /connect-\(\?:pickle\|duet\|muse\|dots\|gemini\|grok\|all\)\(\?:-\(\?:app\|pc\)\)\?/, '로그인한 뒤에도 같은 주소로 돌아온다');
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
  assert.equal(f.step(), 'Grok에 이음 넣기');
  assert.match(f.easy(), /HOME-PC[\s\S]*켜면 다시 일합니다/);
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

test('PC 창에서 온 연결을 끝내고 ‘처음부터 다시’ · 설치 파일 받기부터 시작한다', async () => {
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
  Object.assign(f.agents[2], { mcp_issued: clock - 9000, mcp_seen: clock - 60 });
  await f.refresh();
  assert.match(row(f, 'muse'), /연결 키로 쓰는 중 · \S+( 전)? 확인/);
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
  assert.match(strip(f), /듀엣 · 컴퓨터에서 확인해 주세요[\s\S]*HOME-PC · 로그인이 풀렸습니다[\s\S]*data-value="easy-pick"[^>]*data-role="duet"[^>]*>방법 보기</);
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /HOME-PC에서 확인해 주세요[\s\S]*로그인이 풀렸습니다/);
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
  // 잘 쓰는 비서를 ‘처음부터 다시’ 하는 동안에도 마찬가지다
  await app.click('easy-pick', { role: 'duet' });
  await app.click('easy-redo');
  assert.match(strip(app), /이상 없음/);
});
test('앱 승인은 끝났지만 연결 키로 잘 쓰는 비서 · 띠는 이상 없음인데 목록만 ‘다시 연결’이라고 하지 않는다', async () => {
  const f = await room({ setup: (agents) => {
    Object.assign(agents[1], { mcp_issued: clock - 9000, mcp_seen: clock - 60, oauth: { authorized_at: clock - 90000, last_tool_call: clock - 80000, access_expired: true, refresh_available: false } });
  } });
  assert.match(strip(f), /이상 없음/);
  assert.match(row(f, 'duet'), /연결 키로 쓰는 중/);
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
  assert.match(strip(f), /조치 필요 1건[\s\S]*그록 · 재승인 필요[\s\S]*실행 기록을 확인하지 못했습니다[\s\S]*id="ops-issues-retry"[^>]*>새로고침</);
  assert.match(strip(f), /^<details[^>]* open>/);
  // 빨간 줄의 ‘다시 연결’은 기록을 못 받았어도 눌린다
  await f.click('easy-pick', { role: 'grok' });
  assert.match(f.easy(), /그록 연결하기/);
  await f.click('easy-home');
  assert.match(row(f, 'grok'), /다시 연결해야 해요/);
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

test('처음부터 다시 · 마지막 단계에는 눌러도 소용없는 ‘했어요’가 없다', async () => {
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
