// 휴대폰 QR: 브라우저의 표준 패스키 창을 휴대폰(QR)부터 열도록 부탁하는지 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import worker from '../dist/server/index.js';

const site = 'https://ieum.example.invalid';
const wait = () => new Promise((r) => setTimeout(r, 5));
const buf = new Uint8Array([1, 2, 3]).buffer;
const page = async (path) => (await worker.fetch(new Request(site + path), { IEUM_AUTH: 'passkey' })).text();

// 로그인·승인 화면 스크립트를 실제로 돌리는 작은 브라우저 흉내.
// down: 로그인 상태를 물을 때 503으로 돌려줄 답들(앞에서부터 하나씩). 예) down: [{ code: 'storage_limit', error: '…' }]
function browser({ hash = '', mobile = false, registered = true, signedIn = false, search = '', fail, transports = ['hybrid', 'internal'], down = [] } = {}) {
  const asked = [], sent = [], nodes = {}, timers = [];
  const node = (id) => (nodes[id] ??= {
    id, hidden: true, disabled: false, value: '', checked: false, textContent: '', className: '', dataset: {}, on: {},
    addEventListener(k, f) { this.on[k] = f; }, focus() {}, querySelector: (s) => (s.includes('approve') ? node('approve') : null),
  });
  const answer = (publicKey, more) => {
    asked.push(publicKey);
    if (fail) throw Object.assign(Error('browser text'), { name: fail });
    return { id: 'AQID', authenticatorAttachment: 'cross-platform', response: { clientDataJSON: buf, ...more } };
  };
  const ctx = vm.createContext({
    URL, URLSearchParams, Uint8Array, atob, btoa, String, Object, Error, confirm: () => true, PublicKeyCredential: class {},
    setTimeout: (f, ms) => timers.push([f, ms]), clearTimeout: () => {},
    location: { origin: site, search, hash, replace: (to) => sent.push(['go', to]) },
    document: { getElementById: node, querySelector: (s) => node(s.replace(/^#/, '')), querySelectorAll: () => [] },
    navigator: {
      userAgentData: { mobile },
      userAgent: '',
      credentials: {
        get: async ({ publicKey }) => answer(publicKey, { authenticatorData: buf, signature: buf }),
        create: async ({ publicKey }) => answer(publicKey, { attestationObject: buf, getTransports: () => transports }),
      },
    },
    fetch: async (path, init) => {
      const body = JSON.parse(init.body);
      sent.push([path, body]);
      if (path === '/auth/status' && down.length) { const said = down.shift(); return { ok: false, status: 503, json: async () => said }; }
      const publicKey = { challenge: 'AQID', user: { id: 'AQID' }, authenticatorSelection: { userVerification: 'required' }, allowCredentials: [{ type: 'public-key', id: 'AQID' }], excludeCredentials: [] };
      return { ok: true, json: async () => (path === '/auth/status' ? { registered, signed_in: signedIn } : path.endsWith('/options') ? { id: 'q', publicKey } : { ok: true, next: '/room' }) };
    },
  });
  ctx.window = ctx;
  return { ctx, node, asked, sent, timers, click: async (id) => { await node(id).on.click?.(); await wait(); } };
}
const open = async (path, opts) => {
  const b = browser(opts);
  vm.runInContext(await page(path), b.ctx);
  await wait();
  return b;
};
const plain = (x) => JSON.parse(JSON.stringify(x));

test('휴대폰 QR · 로그인 화면에서 QR 단추는 휴대폰 확인만 부탁하고, 기본 단추는 그대로 둔다', async () => {
  const b = await open('/login.js');
  await b.click('signin-phone');
  assert.deepEqual(plain(b.asked[0].hints), ['hybrid']);
  assert.deepEqual(plain(b.asked[0].allowCredentials[0].transports), ['hybrid']);
  assert.ok(b.sent.some(([p]) => p === '/auth/login/verify'));
  await b.click('signin-button');
  assert.equal(b.asked[1].hints, undefined);
  assert.equal(b.asked[1].allowCredentials[0].transports, undefined);
});

test('휴대폰 QR · 등록도 QR로 할 수 있고, 휴대폰으로 만든 패스키라고 알린다', async () => {
  const b = await open('/login.js', { registered: false });
  b.node('code').value = 'ABCD';
  await b.click('setup-phone');
  assert.deepEqual(plain(b.asked[0].hints), ['hybrid']);
  assert.deepEqual(plain(b.asked[0].authenticatorSelection), { userVerification: 'required', authenticatorAttachment: 'cross-platform' });
  const verify = () => b.sent.filter(([p]) => p === '/auth/register/verify').at(-1)[1];
  assert.equal(verify().phone, true);
  const key = await open('/login.js', { registered: false, transports: ['usb'] });
  key.node('code').value = 'ABCD';
  await key.click('setup-button');
  assert.equal(key.asked[0].hints, undefined);
  assert.equal(key.sent.at(-2)[1].phone, false);
});

test('휴대폰 QR · 휴대폰에서 열면 QR 단추를 숨기고, PC에서는 보여 준다', async () => {
  const at = async (mobile) => { const b = await open('/login.js', { mobile }); return [b.node('phone-signin').hidden, b.node('phone-setup').hidden]; };
  assert.deepEqual(await at(false), [false, false]);
  assert.deepEqual(await at(true), [true, true]);
  const html = await page('/login');
  assert.match(html, /id="phone-signin" hidden[\s\S]*휴대폰 QR로 로그인[\s\S]*블루투스/);
  assert.match(html, /id="phone-setup" hidden[\s\S]*휴대폰 QR로 등록/);
  // 협업실에 있는 갈래와 단추 이름 그대로 알려 준다
  assert.match(html, /다른 기기에 로그인돼 있으면[\s\S]*협업 운영 → 보안 → 내 로그인 → ‘휴대폰 추가 \(QR\)’/);
  const ui = fs.readFileSync('ui/security.js', 'utf8');
  for (const name of ['내 로그인', '휴대폰 추가 (QR)', '이 기기 추가']) assert.ok(ui.includes(name), name);
});

test('휴대폰 QR · 끝나지 않으면 블루투스를 확인하라고 알리고, 이미 등록한 기기는 한국말로 알린다', async () => {
  const b = await open('/login.js', { fail: 'NotAllowedError' });
  await b.click('signin-phone');
  assert.match(b.node('message').textContent, /블루투스/);
  // 휴대폰에 패스키가 없으면 로그인된 기기에서 먼저 추가하라고 알린다.
  assert.match(b.node('message').textContent, /패스키가 없다고 나오면[^]*보안 → 내 로그인 → ‘휴대폰 추가 \(QR\)’/);
  await b.click('signin-button');
  assert.doesNotMatch(b.node('message').textContent, /블루투스/);
  // 처음 쓰는 휴대폰으로 첫 화면의 QR을 찍으면 이 화면에 온다. 할 일을 그 휴대폰에서 알려 준다.
  const first = await open('/login.js', { fail: 'NotAllowedError', mobile: true });
  assert.equal(first.node('phone-first').hidden, false);
  await first.click('signin-button');
  assert.match(first.node('message').textContent, /이 휴대폰이 처음이면[^]*로그인된 컴퓨터[^]*보안 → 내 로그인 → ‘휴대폰 추가 \(QR\)’/);
  assert.equal(b.node('phone-first').hidden, true);
  assert.match(await page('/login'), /<li id="phone-first" hidden>/);
  const c = await open('/login.js', { fail: 'InvalidStateError' });
  c.node('code').value = 'ABCD';
  await c.click('setup-phone');
  assert.match(c.node('message').textContent, /이미 등록/);
});

test('휴대폰 QR · 협업실 본인 확인 창에서도 휴대폰을 고를 수 있다', async () => {
  const app = fs.readFileSync('ui/app.js', 'utf8');
  const code = app.slice(app.indexOf('const b64uBytes'), app.indexOf('let stepUpWait'));
  const b = browser();
  vm.runInContext(code + ';globalThis.run = passkeyStepUp;', b.ctx);
  await b.ctx.run(true);
  await b.ctx.run();
  assert.deepEqual(plain(b.asked[0].hints), ['hybrid']);
  assert.equal(b.asked[1].hints, undefined);
  assert.match(app, /data-step="phone">등록된 휴대폰으로 확인 \(QR\)/);
});

test('로그인 화면 · 숨긴 항목은 모양 지정이 있어도 보이지 않는다', async () => {
  assert.match(await page('/login.css'), /\[hidden\]\{display:none!important\}/);
});

test('로그인 뒤에도 하던 일로 간다 · 휴대폰으로 찍은 승인 주소의 # 뒤를 이어 준다', async () => {
  for (const [hash, to] of [['#operations-pc-ABCD2345', '/room#operations-pc-ABCD2345'], ['#connect-dots', '/room#connect-dots'], ['#connect-pickle-key-tabc123', '/room#connect-pickle-key-tabc123'], ['#operations', '/room#operations'], ['#content-accounts', '/room#content-accounts'], ['#debate', '/room#debate'], ['', '/room'], ['#//evil.example', '/room'], ['#<script>', '/room']]) {
    const b = await open('/login.js', { hash });
    await b.click('signin-button');
    assert.deepEqual(b.sent.at(-1), ['go', to]);
  }
});

test('로그인 화면 · 처음 쓰는 휴대폰은 QR 아래 단추를 안내한다', async () => {
  // 안내가 말하는 단추가 연결 화면의 QR 아래에 정말 있다
  assert.ok(fs.readFileSync('ui/easy.js', 'utf8').includes('>이 휴대폰이 처음이에요</button>'));
  const list = /<li id="phone-first" hidden>([\s\S]*?)<\/li>/.exec(await page('/login'))[1].replace(/<[^>]+>/g, '');
  assert.match(list, /이 휴대폰이 처음이면 컴퓨터의 QR 아래 ‘이 휴대폰이 처음이에요’를 누르세요/);
  assert.match(list, /그 단추가 없으면[^]*보안 → 내 로그인 → ‘휴대폰 추가 \(QR\)’/);
  const at = async (hash, mobile = true) => { const b = await open('/login.js', { fail: 'NotAllowedError', mobile, hash }); await b.click('signin-button'); return b.node('message').textContent; };
  // 비서 연결 화면의 QR로 왔으면 그 QR 아래 단추 하나만 말한다
  assert.match(await at('#connect-pickle-tabc123'), /이 휴대폰이 처음이면, 컴퓨터의 QR 아래 ‘이 휴대폰이 처음이에요’를 먼저 누르세요/);
  assert.doesNotMatch(await at('#connect-pickle-tabc123'), /휴대폰 추가/);
  // 첫 화면의 QR로 왔으면 그 단추가 없다
  assert.match(await at(''), /보안 → 내 로그인 → ‘휴대폰 추가 \(QR\)’/);
  assert.doesNotMatch(await at('#connect-pickle', false), /처음이에요/);
});

test('로그인 화면 · 다른 사이트로는 넘겨 주지 않는다', async () => {
  const go = async (next, signedIn) => { const b = await open('/login.js', { search: '?next=' + encodeURIComponent(next), signedIn }); return b.sent.at(-1); };
  for (const bad of ['https://evil.example/room', '//evil.example', '/\\evil.example', '/\t/evil.example', 'javascript:alert(1)', 'https://['])
    assert.deepEqual(await go(bad, true), ['go', '/room'], bad);
  for (const good of ['/room', '/room#connect-pickle-key-tabc123', '/room#operations', '/oauth/authorize?client_id=x&scope=a%20b', '/connect/authorize?code=1#operations'])
    assert.deepEqual(await go(good, true), ['go', good], good);
});

test('휴대폰 등록 · 끝난 뒤에도 연결 화면에 머문다', async () => {
  const app = fs.readFileSync('ui/app.js', 'utf8');
  const code = app.slice(app.indexOf('const b64uBytes'), app.indexOf('let stepUpWait')) + ';' + fs.readFileSync('ui/security.js', 'utf8') + ';globalThis.press = secClick;';
  const press = async (dataset, opts) => {
    const b = browser(opts), told = [], moved = [];
    const publicKey = { challenge: 'AQID', user: { id: 'AQID' }, authenticatorSelection: { userVerification: 'required' }, excludeCredentials: [] };
    Object.assign(b.ctx, { api: async (path, body) => (path !== 'passkeyadd' ? moved.push(path) && null : body.credential ? { label: '휴대폰' } : { id: 'q', publicKey }), isOwner: () => true, modal: { open: false },
      toast: (s) => told.push(s), automationCenter: { phoneAdded: () => told.push('연결 화면') } });
    vm.runInContext(code, b.ctx);
    let failed = '';
    await b.ctx.press({ dataset }).catch((e) => { failed = e.message; });
    return { told, moved, hash: b.ctx.location.hash, failed };
  };
  const add = { sec: 'passkey-add', phone: '1' };
  const stay = await press({ ...add, stay: '1' });
  assert.deepEqual([stay.told, stay.moved, stay.hash], [['연결 화면'], [], ''], '보안 화면으로 옮기지 않는다');
  const go = await press(add);
  assert.equal(go.hash, '#operations-security');
  // 안 되면 블루투스와, QR 없이 하는 길을 알려 준다
  const stop = await press({ ...add, stay: '1' }, { fail: 'NotAllowedError' });
  assert.deepEqual(stop.told, []);
  assert.match(stop.failed, /블루투스[^]*설정 코드 사용/);
});

// ── 저장소가 쉬는 중(무료 저장소의 하루 한도) ──
test('로그인 화면 · 저장소가 쉬는 중이면 ‘확인하는 중’에 머물지 않고 까닭과 풀리는 때를 말하며, ‘지금 다시 확인’ 한 번으로 이어진다', async () => {
  const rest = { code: 'storage_limit', error: '저장소가 오늘 쓸 수 있는 하루 한도를 넘어 쉬는 중입니다. 오전 9시(한국 시각)에 저절로 다시 열립니다.' };
  const b = await open('/login.js', { down: [rest, rest] });
  const lead = () => b.node('lead').textContent;
  assert.match(lead(), /저장소가 쉬는 중입니다.*오전 9시\(한국 시각\)에 저절로 다시 열립니다/);
  assert.doesNotMatch(lead(), /확인하는 중/);
  assert.equal(b.node('recheck').hidden, false);
  assert.equal(b.node('signin').hidden, true, '로그인 단추를 눌러도 소용없으므로 보이지 않는다');
  assert.equal(b.node('message').textContent, '');
  assert.deepEqual(b.timers.map(([, ms]) => ms), [300000], '5분 뒤 스스로 한 번 다시 묻는다');
  await b.click('recheck');
  assert.match(lead(), /저장소가 쉬는 중입니다/);
  await b.click('recheck');
  assert.equal(b.node('recheck').hidden, true);
  assert.equal(b.node('signin').hidden, false);
  assert.match(lead(), /등록한 패스키로 로그인하세요/);
  assert.equal(b.sent.filter(([p]) => p === '/auth/status').length, 3);
  // 로그인돼 있었으면 저장소가 열리자마자 보던 곳으로 간다.
  const c = await open('/login.js', { down: [rest], signedIn: true, search: '?next=%2Froom' });
  await c.timers[0][0]();
  await wait();
  assert.deepEqual(c.sent.at(-1), ['go', '/room']);
  // 까닭을 모르는 실패: ‘확인하는 중’에 머물지 않고 ‘다시 확인’ 단추를 보인다.
  const d = await open('/login.js', { down: [{ error: '로그인 상태를 확인한 후 다시 시도하세요.' }] });
  assert.equal(d.node('lead').textContent, '로그인 상태를 확인하지 못했습니다.');
  assert.equal(d.node('recheck').hidden, false);
  assert.match(await page('/login'), /<button type="button" class="second" id="recheck" hidden>지금 다시 확인<\/button>/);
});
