// 듀엣 열쇠가 거절된 때: 조치 필요 띠와 연결 끝 화면에서 ‘Claude 열쇠 넣기’로 바로 간다.
// 화면 코드 전부(easy·automation·autonomy·app)를 가짜 서버 답으로 돌린다. 네트워크와 실제 열쇠는 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';

const read = (p) => readFileSync(p, 'utf8');
const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const source = [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" };',
  read('ui/qr.js'), read('ui/easy.js'), read('ui/automation.js'), 'globalThis.automationCenter = automationCenter;',
  read('ui/autonomy.js'), read('ui/connection-check.js'), read('ui/app.js'),
].join('\n;\n');
const clock = 100_000;
// 진짜 브라우저의 contains는 화면 요소가 아닌 것을 받으면 멈춘다. 예: autonomy.click({ dataset })
const holds = (el) => { if (el != null && !el.nodeType) throw TypeError("Failed to execute 'contains' on 'Node': parameter 1 is not of type 'Node'."); return false; };

async function room(outcome, { paused = false } = {}) {
  const agents = roles.map((role) => ({ role, connected: false,
    ...(role === 'duet' ? { oauth: { app: 'Claude', authorized_at: clock - 500, last_tool_call: clock - 400, refresh_available: true, access_expired: false } } : {}),
    monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
    activity: { last_integrated: role === 'duet' ? clock - 400 : null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history: [] } }));
  const rest = roles.map((role) => ({ role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: 0, revision: null, issued_at: null, expires_at: null,
    last_test: null, last_poll: null, previous_poll: null, last_ready: null, native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null }, connect_ready: true }));
  const claude = { ready: true, connected: true, enabled: true, accepted: 0, pending: 0, failed: 1, last_attempt: clock - 60, last_outcome: outcome };
  const nodes = new Map(), calls = [];
  const node = (id) => {
    if (!nodes.has(id)) nodes.set(id, { innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '', textContent: '',
      addEventListener() {}, removeAttribute() {}, setAttribute() {}, closest: () => null, focus() {}, scrollIntoView() {}, showModal() { this.open = true; }, close() { this.open = false; },
      querySelector: () => null, querySelectorAll: () => [], contains: holds });
    return nodes.get(id);
  };
  const ctx = {
    crypto, TextEncoder, URL, URLSearchParams, Response, location: new URL('https://example.test/room#operations'), navigator: { userAgent: 'Windows NT 10.0' },
    document: { querySelector: (s) => (s.includes(':focus') ? null : node(s)), querySelectorAll: () => [], getElementById: (id) => node('#' + id), addEventListener() {}, createElement: () => ({}), body: { append() {}, contains: holds, querySelectorAll: () => [] } },
    getSelection: () => ({ toString: () => '' }), window: { addEventListener() {} }, setInterval() {}, clearTimeout() {}, setTimeout: () => 1,
    localStorage: { getItem: () => null, setItem() {} }, history: { replaceState() {} },
    fetch: async (url, options) => {
      if (String(url).includes('/.well-known/')) return Response.json({}, { status: 404 });
      if (url === '/api/state') return Response.json({ role: 'owner', jobs: [], agents, compose_workspace: 'a' });
      const body = JSON.parse(options.body);
      calls.push({ path: url, ...body });
      if (url === '/api/automation') return Response.json({ agents, now: clock, items: [], rest, preferred: { duet: claude } });
      if (url === '/api/autorun') return Response.json({ roles: { duet: { mode: 'routine', enabled: true, available: true, log: [{ at: clock - 60, outcome: 'error', detail: '루틴 호출 실패' }] } }, runners: null });
      if (url === '/api/devices') return Response.json({ devices: [] });
      if (url === '/api/connections') return Response.json({ agents });
      if (url === '/api/autonomy') return Response.json({ policy: { enabled: true, delay: 30 }, claude, dots: {}, items: [], cycles: [] });
      throw Error('unexpected ' + url);
    },
  };
  if (paused) ctx.pauseState = () => ({ paused: true, until: null });
  await runInContext(source, createContext(ctx));
  await new Promise((r) => setTimeout(r, 15));
  const click = async (value, data = {}) => { await ctx.automationCenter.click({ dataset: { value, ...data }, nodeType: 1, setAttribute() {} }); await new Promise((r) => setTimeout(r, 5)); };
  const page = () => ctx.automationCenter.page();
  return { calls, node, click, page, easy: () => /<section class="easy[\s\S]*?<\/section>/.exec(page())[0], band: () => /<(section|details)[^>]*id="ops-issues"[\s\S]*?<\/\1>/.exec(page())?.[0] || '' };
}

test('띠 · 열쇠가 거절되면 Claude 열쇠 넣기로 바로 간다', async () => {
  for (const code of ['http_401', 'http_403', 'http_404']) {
    const f = await room(code);
    assert.match(f.band(), /듀엣[\s\S]*Claude가 듀엣 열쇠를 거절함/, code);
    const fix = /<button[^>]*data-value="duet-key"[^>]*data-role="duet"[^>]*>[\s\S]*?<\/button>/.exec(f.band())?.[0] || '';
    assert.match(fix, /Claude 열쇠 넣기/, code);
    assert.match(fix, /aria-label="[^"]*Claude 열쇠 넣기"/, code);
    assert.doesNotMatch(f.band(), /http_40|세부 설정에서/, code);
    assert.doesNotMatch(f.band(), /서버 자동 실행 오류/, '같은 까닭을 두 줄로 말하지 않는다');
    await f.click('duet-key', { role: 'duet' });
    assert.match(f.node('#modal').innerHTML, /듀엣 Claude 열쇠 넣기/, code);
    assert.equal(/<details/.test(f.node('#modal').innerHTML), code !== 'http_404', '404면 주소 칸도 펼쳐 둔다');
  }
});

test('띠 · 열쇠 문제가 아닌 부르기 실패와 잘 되는 듀엣에는 새 열쇠를 권하지 않는다', async () => {
  for (const code of ['timeout', 'http_500', 'accepted', undefined]) {
    const f = await room(code);
    assert.doesNotMatch(f.band(), /Claude 열쇠 넣기/, String(code));
    assert.match(f.band(), /서버 자동 실행 오류|부르지 못했습니다/, String(code)); // 같은 실패는 한 줄로만
  }
});

test('연결 끝 화면 · 듀엣이 연결돼 있어도 열쇠가 거절됐으면 혼자 일하지 않는다고 알리고 Claude 열쇠 넣기를 둔다', async () => {
  const f = await room('http_401');
  await f.click('easy-pick', { role: 'duet' });
  assert.match(f.easy(), /듀엣 연결이 끝났습니다/);
  assert.match(f.easy(), /혼자 일하지 않아요/);
  assert.match(f.easy(), /data-value="duet-key"[^>]*data-role="duet"[^>]*>[\s\S]*?Claude 열쇠 넣기/);
  await f.click('duet-key', { role: 'duet' });
  assert.match(f.node('#modal').innerHTML, /듀엣 Claude 열쇠 넣기/, '끝 화면의 단추도 창을 연다');
  assert.doesNotMatch(f.easy(), /혼자서도 일하게 하기/);
  const ok = await room('accepted');
  await ok.click('easy-pick', { role: 'duet' });
  assert.match(ok.easy(), /듀엣 연결이 끝났습니다/);
  assert.doesNotMatch(ok.easy(), /혼자 일하지 않아요|Claude 열쇠 넣기/);
});

test('띠 · 일시정지 중에도 거절된 열쇠는 남긴다. 휴대폰이 보낸 주소를 컴퓨터에서 열면 단추가 있어야 한다', async () => {
  const f = await room('http_401', { paused: true });
  assert.match(f.band(), /Claude 열쇠 넣기/);
  const other = await room('timeout', { paused: true });
  assert.doesNotMatch(other.band(), /Claude 열쇠 넣기|접수 확인 필요|서버 자동 실행 오류/, '다른 늦음은 지금처럼 세지 않는다');
});
