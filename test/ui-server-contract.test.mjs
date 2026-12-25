// 서버↔화면 계약: 실제 화면 코드(ui/automation.js·ui/app.js)가 보내는 요청을 실제 서버(dist/server)에 그대로 보낸다.
// 예: 연결된 PC '지금 확인' → devicecommand {device,type}, 서버 자동 실행 '켜기' → autorunset {role,enabled},
// 비서 브라우저 승인 → approve {role,ticket,mark}. 응답도 화면이 그대로 읽어 표시한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import worker from '../dist/server/index.js';

const read = (path) => readFileSync(path, 'utf8');
const src = [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "" };',
  read('ui/automation.js'),
  read('ui/app.js'),
].join('\n;\n');
const site = 'https://ieum.example.invalid';
const sha = (s) => createHash('sha256').update(s).digest('hex');
const hex = (n) => randomBytes(n).toString('hex');
const now = () => Math.floor(Date.now() / 1000);

function server(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort()) sql.exec(read('drizzle/' + f));
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return { bind: (...a) => ({ first: () => st.get(...a) ?? null, all: () => ({ results: st.all(...a) }), run: () => st.run(...a) }) };
    },
    batch(list) {
      sql.exec('BEGIN');
      try {
        const out = list.map((s) => s.all());
        sql.exec('COMMIT');
        return out;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
  const env = { DB, IEUM_AUTH: 'passkey' };
  const token = hex(40);
  sql.prepare('INSERT INTO ieum_owner(id,owner) VALUES(1,?)').run('pk:owner');
  sql.prepare('INSERT INTO ieum_owner_session(hash,created,expires,seen,stepup_at) VALUES(?,?,?,?,?)')
    .run(sha(token), now(), now() + 86400, now(), now());
  const send = (path, { method, headers = {}, body } = {}) =>
    worker.fetch(new Request(site + path, { method: method || (body ? 'POST' : 'GET'), body,
      headers: { Origin: site, Cookie: '__Host-ieum-owner=' + token, ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers } }), env);
  const api = async (p, data) => {
    const r = await send('/api/' + p, { body: JSON.stringify(data) });
    const out = await r.json();
    assert.equal(r.status, 200, p + ' ' + JSON.stringify(out));
    return out;
  };
  return { sql, env, send, api };
}

// 화면을 실제 서버에 붙인다. 화면의 fetch는 전부 서버로 가고, 요청 본문은 calls에 남는다.
async function room(srv, path = '/room#operations') {
  const calls = [], nodes = new Map(), toasts = [], handlers = {};
  let inflight = 0;
  const node = (id) => {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true, value: '',
        addEventListener() {}, removeAttribute() {}, setAttribute() {}, focus() {}, scrollIntoView() {},
        showModal() { this.open = true; }, close() { this.open = false; },
      });
    return nodes.get(id);
  };
  const ctx = {
    crypto, URLSearchParams, Response,
    location: new URL(path, site),
    navigator: { clipboard: { async writeText() {}, async readText() { return ''; } } },
    document: {
      querySelector: (s) => (s.includes(':focus') ? null : node(s)),
      querySelectorAll: () => [],
      addEventListener(k, fn) { handlers[k] = fn; },
    },
    window: { addEventListener() {} },
    history: { replaceState() {} },
    setInterval() {}, clearTimeout() {}, setTimeout() { return 0; },
    fetch: async (url, options = {}) => {
      if (options.body) calls.push({ path: url, ...JSON.parse(options.body) });
      inflight++;
      try { return await srv.send(url, { method: options.method, headers: options.headers, body: options.body }); }
      finally { inflight--; }
    },
  };
  await runInNewContext(src, ctx);
  ctx.toast = (text) => toasts.push(text);
  // 서버 처리(암호 연산 등)는 부하가 크면 몇 틱 안에 끝나지 않는다. 진행 중 요청이 없을 때까지 기다린다.
  const settle = async () => {
    for (let round = 0; round < 200; round++) {
      for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
      if (!inflight) return;
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  await settle();
  return {
    ctx, calls, toasts, node, settle,
    html: () => node('#automation').outerHTML || node('#root').innerHTML,
    click: async (value, extra = {}) => {
      await ctx.click({ dataset: { action: 'automation-op', value, ...extra }, setAttribute() {} });
      await settle();
    },
    input: async (id, ac, value, extra = {}) => {
      const el = node(id);
      el.dataset = { ac, ...extra };
      el.closest = () => true;
      el.checked = value;
      handlers.input({ target: el });
      await settle();
    },
  };
}

test('계약 · 연결된 PC: 실제 PC 보고 → 화면 표시 → 화면 버튼 요청이 서버에서 그대로 처리된다', async (t) => {
  const srv = server(t);
  const key = (await srv.api('rest', { role: 'dots', action: 'issue', revision: null })).token;
  const device = hex(16);
  // PC 도구(daemon/src/remote.rs)와 같은 본문
  const report = (extra = {}) => srv.send('/api/v1/device/report', {
    headers: { Authorization: 'Bearer ' + key, Cookie: '' },
    body: JSON.stringify({ device, host: 'DESKTOP-1', version: '0.4.2', roles: ['dots'], cli: { dots: 'codex' }, paused: false,
      runs: [{ role: 'dots', at: new Date().toISOString(), outcome: 'ok', seconds: 12 }], acked: [], ...extra }),
  });
  assert.equal((await report()).status, 200);

  const f = await room(srv);
  let html = f.html();
  const card = () => html.slice(html.indexOf('id="ac-device-' + device + '"')).split('</article>')[0];
  assert.ok(html.includes('id="ac-device-' + device + '"'), '서버 devices 응답을 화면이 읽는다');
  assert.match(card(), /<b>DESKTOP-1<\/b>/);
  assert.match(card(), /<b>닷츠<\/b> <small>codex<\/small>/);
  assert.match(card(), /<td>닷츠<\/td><td>완료<\/td><td>12초<\/td>/);

  // 지금 확인 · 일시 중지 → 서버 200, 대기 명령으로 보인다
  await f.click('device-cmd', { device, type: 'check_now' });
  await f.click('device-cmd', { device, type: 'pause' });
  assert.deepEqual(f.calls.filter((c) => c.path === '/api/devicecommand').map((c) => c.type), ['check_now', 'pause']);
  assert.ok(f.toasts.every((x) => !/보내지 못했습니다|요청 형식/.test(x)), f.toasts.join(' / '));
  html = f.html();
  assert.match(card(), /대기 명령 · 지금 확인, 일시 중지/);
  const sent = await (await report()).json();
  assert.deepEqual(sent.commands.map((c) => c.type), ['check_now', 'pause']);

  // 연결 해제 → 확인 창 → 서버(재확인 통과) → PC가 받는다
  await f.click('device-ask', { device, type: 'disconnect' });
  await f.click('device-confirm');
  assert.deepEqual(f.calls.findLast((c) => c.path === '/api/devicecommand'), { path: '/api/devicecommand', device, type: 'disconnect' });
  assert.match(f.toasts.at(-1), /연결 해제를 요청했습니다/);
  const out = await (await report()).json();
  assert.ok(out.commands.some((c) => c.type === 'disconnect'));

  // 목록에서 삭제
  await f.click('device-ask', { device, type: 'delete' });
  await f.click('device-confirm');
  assert.match(f.toasts.at(-1), /목록에서 삭제했습니다/);
  assert.deepEqual((await srv.api('devices', {})).devices, []);
});

test('계약 · 서버 자동 실행: 화면의 방식 고르기·간격·지금 실행이 서버에서 처리되고, 409 이유가 한국어 그대로 보인다', async (t) => {
  const srv = server(t);
  const f = await room(srv);
  const html = f.html();
  assert.ok(html.includes('id="ac-autorun"'), '서버 autorun 응답을 화면이 읽는다');
  for (const k of ['pickle', 'duet', 'muse', 'dots']) assert.ok(html.includes('id="ac-run-' + k + '"'), k);
  assert.doesNotMatch(html, /자동 실행 상태를 불러오지 못했습니다/);

  // Workers AI가 없는 서버: 서버 방식을 고르면 저장하지 않고 서버가 알려 준 이유를 보여 준다.
  await f.input('#ac-runner-row-dots-server', 'runner', true, { role: 'dots', way: 'server' });
  assert.equal(f.calls.some((c) => c.path === '/api/runnerset'), false);
  assert.match(f.toasts.at(-1), /Workers AI 연결이 없습니다/);
  const off = await srv.send('/api/runnerset', { body: JSON.stringify({ role: 'dots', runner: 'server' }) });
  assert.equal(off.status, 409);
  assert.match((await off.json()).error, /Workers AI 연결이 없습니다/);
  // 앱을 고르면 서버에 저장되고 다시 그린 화면에 선택이 남는다.
  await f.input('#ac-runner-row-dots-app', 'runner', true, { role: 'dots', way: 'app' });
  assert.match(f.html(), /id="ac-runner-row-dots-app"[^>]* checked/);
  assert.equal((await srv.api('autorun', {})).runners.dots.runner, 'app');
  f.node('#ac-pcevery-duet').value = '600';
  assert.equal((await srv.api('runnerset', { role: 'duet', pc_interval: 600 })).runners.duet.pc_interval, 600);
  // 듀엣 지금 실행: 루틴이 없으면 409 한국어 이유
  await f.click('autorun-now', { role: 'duet' });
  assert.deepEqual(f.calls.find((c) => c.path === '/api/autorunnow'), { path: '/api/autorunnow', role: 'duet' });
  const why = f.toasts.at(-1);
  const direct = await srv.send('/api/autorunnow', { body: JSON.stringify({ role: 'duet' }) });
  assert.equal(direct.status, 409);
  assert.equal(why, (await direct.json()).error, '서버가 준 이유를 그대로 보여 준다');
});

test('계약 · 비서 브라우저 승인: 화면이 띄어 쓴 번호를 6자리로 바꿔 보내고 서버가 대조한다', async (t) => {
  const srv = server(t);
  const role = 'pickle';
  const { ticket } = await srv.api('start', { role });
  const { mark } = await (await srv.send('/role-api/request', { body: JSON.stringify({ ticket }), headers: { Cookie: '' } })).json();
  const f = await room(srv);
  await f.click('toggle', { role });
  assert.ok(f.html().includes('id="pair-mark-' + role + '"'), '서버 waiting:true로 입력 칸을 보여 준다');
  assert.ok(!f.html().includes(mark), '번호는 화면에 없다');

  // 틀린 번호 → 서버가 거절하고, 화면은 까닭만 말한다
  const wrong = mark === '111111' ? '222222' : '111111', link = async () => (await srv.api('connections', {})).agents.find((a) => a.role === role);
  f.node('#pair-mark-' + role).value = wrong;
  await f.ctx.click({ dataset: { action: 'approve', value: role, ticket } });
  assert.deepEqual(f.calls.find((c) => c.path === '/api/approve'), { path: '/api/approve', role, ticket, mark: wrong });
  assert.match(f.node('#pair-say-' + role).textContent, /확인 번호가 다릅니다/);
  assert.ok(!f.toasts.some((s) => /승인했습니다/.test(s)), '승인했다고 하지 않는다');
  assert.deepEqual([(await link()).connected, (await link()).pair.waiting], [false, true]);
  // 띄어 쓴 번호 → 한 번에 승인
  f.node('#pair-mark-' + role).value = mark.slice(0, 3) + ' ' + mark.slice(3);
  const before = now();
  await f.ctx.click({ dataset: { action: 'approve', value: role, ticket } });
  assert.deepEqual(f.calls.findLast((c) => c.path === '/api/approve'), { path: '/api/approve', role, ticket, mark });
  assert.match(f.toasts.at(-1), /피클 연결을 승인했습니다/);
  const after = await link();
  assert.equal(after.pair, null, '승인 뒤 대기 요청 없음');
  // 화면은 서버가 준 승인 시각으로 새로 승인한 것을 안다(ui/easy.js approvedAt). 만료 시각은 다녀갈 때마다 늘어나 승인 때가 아니다
  assert.equal(after.last_seen, null, '비서가 아직 들어오지 않음');
  assert.ok(after.browser_approved >= before && after.browser_approved <= now(), '승인한 때');
});
