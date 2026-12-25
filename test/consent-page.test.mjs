// 승인 화면(/connect, 듀엣, 뮤즈)의 단추 하나: 본인 확인과 승인을 차례로 한다. 화면 스크립트를 작은 브라우저 흉내로 돌린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import worker from '../dist/server/index.js';

const code = await (await worker.fetch(new Request('https://ieum.example.invalid/connect/consent.js'), { IEUM_AUTH: 'passkey' })).text();
const buf = new Uint8Array([1, 2, 3]).buffer;
const wait = () => new Promise((r) => setTimeout(r, 5));

// left: 서버가 적어 준, 본인 확인이 남은 초(0이면 다시 확인, -1이면 확인이 없는 설치). roles: [비서, 고름, 제목, 끊기는 말]
// reply: 서버 답을 바꿔 줌, keys: 이 창에서 패스키를 쓸 수 있나
function open({ left = 0, mobile = false, fail, roles = [], host, hold, reply, keys = true } = {}) {
  const sent = [], asked = [], timers = [], reloads = [];
  let now = 1_000_000_000;
  const el = (more = {}) => ({ hidden: false, disabled: false, textContent: '', className: '', value: '', checked: false, dataset: {}, on: {}, focused: 0,
    addEventListener(k, f) { this.on[k] = f; }, focus() { this.focused++; }, ...more });
  const radios = roles.map(([value, checked, title, cut]) => el({ value, checked: !!checked, type: 'radio', tagName: 'INPUT', dataset: { title, cut: cut || '', cuts: cut?.startsWith('지금') ? '1' : '' } }));
  const typed = host && el({ dataset: { host }, tagName: 'INPUT' }), wideRow = el(), wide = host && el({ type: 'checkbox', tagName: 'INPUT' });
  const nodes = { '#consent-phone': el({ hidden: true }), '#consent-msg': el(), '#consent-why': el(), '#consent-title': el(), '#consent-cut': el(), '#consent-wide': wideRow };
  const form = el({ dataset: { left: String(left) }, inert: false });
  const approve = el({ textContent: left ? '승인' : '본인 확인하고 승인' });
  // 브라우저처럼: 꺼진 단추나 잠긴 양식은 눌리지 않고, 막지 않은 누름만 양식을 보낸다
  const press = (node, submits) => () => {
    if (node.disabled || form.inert) return;
    let stopped = false;
    node.on.click?.({ preventDefault() { stopped = true; } });
    if (submits && !stopped) form.on.submit?.({ submitter: node, preventDefault() { stopped = true; } });
    if (submits && !stopped) sent.push(['승인', radios.find((r) => r.checked)?.value || '']);
  };
  approve.click = press(approve, true);
  nodes['#consent-phone'].click = press(nodes['#consent-phone'], false);
  Object.assign(form, {
    reportValidity: () => true,
    querySelector: (s) => (s.includes('approve') ? approve : s.includes('confirm_host') ? typed || null : s.includes('pickle_ok') ? wide || null : null),
    querySelectorAll: (s) => (s.includes('role') ? radios : []),
  });
  const ctx = vm.createContext({
    Uint8Array, atob, btoa, String, Object, Error, Number, Math, Infinity,
    Date: { now: () => now }, setTimeout: (f, ms) => timers.push([now + ms, f]),
    document: { querySelector: (s) => (s.startsWith('form') ? form : nodes[s] || null) },
    location: { reload: () => reloads.push(1) },
    navigator: { userAgentData: { mobile }, userAgent: '', credentials: !keys ? undefined : { get: async ({ publicKey }) => {
      asked.push(publicKey);
      if (hold) await hold;
      if (fail) throw Object.assign(Error('browser text'), { name: fail });
      return { id: 'AQID', response: { clientDataJSON: buf, authenticatorData: buf, signature: buf } };
    } } },
    fetch: async (path) => { sent.push([path]); if (reply) return reply(path); return { ok: true, json: async () => (path.endsWith('/options') ? { id: 'q', publicKey: { challenge: 'AQID', allowCredentials: [{ type: 'public-key', id: 'AQID' }] } } : { ok: true }) }; },
  });
  vm.runInContext(code, ctx);
  const pass = (seconds) => { now += seconds * 1000; for (const [at, f] of timers.splice(0)) at <= now ? f() : timers.push([at, f]); };
  const pick = (value) => { for (const r of radios) r.checked = r.value === value; form.on.change?.({}); };
  return { form, approve, radios, typed, wide, wideRow, sent, asked, reloads, pass, pick, phone: nodes['#consent-phone'], msg: nodes['#consent-msg'], why: nodes['#consent-why'], title: nodes['#consent-title'], cut: nodes['#consent-cut'],
    type(text) { typed.value = text; form.on.input?.({}); } };
}
const grok = [['grok', true, 'Grok을 그록으로 연결할까요?', '지금 그록 연결은 끊깁니다 · Grok'], ['muse', false, 'Grok을 뮤즈로 연결할까요?', '비서마다 앱 연결은 하나입니다']];

test('승인 화면 · 승인 단추 하나로 본인 확인과 승인을 차례로 한다', async () => {
  const b = open({ roles: grok });
  assert.equal(b.approve.textContent, '본인 확인하고 승인');
  assert.equal(b.approve.disabled, false);
  b.approve.click();
  assert.equal(b.form.inert, true, '확인하는 동안 고른 것을 바꾸지 못한다');
  b.approve.click();
  await wait();
  assert.deepEqual(b.sent, [['/auth/stepup/options'], ['/auth/stepup/verify'], ['승인', 'grok']], '확인을 마친 뒤에 한 번만 승인한다');
  assert.equal(b.asked.length, 1);
  assert.equal(b.asked[0].hints, undefined);
  // 방금 확인했으면 바로 승인한다
  const quick = open({ left: 200, roles: grok });
  assert.equal(quick.approve.textContent, '승인');
  quick.approve.click();
  assert.deepEqual(quick.sent, [['승인', 'grok']]);
  // 본인 확인이 없는 설치(Sites·Access)도 ‘승인’ 하나
  const site = open({ left: -1 });
  site.pass(500);
  assert.equal(site.approve.textContent, '승인');
  site.approve.click();
  assert.deepEqual(site.sent, [['승인', '']]);
});

test('승인 화면 · 본인 확인을 취소하면 승인되지 않고 까닭을 말한다', async () => {
  const b = open({ roles: grok, fail: 'NotAllowedError' });
  b.approve.click();
  await wait();
  assert.deepEqual(b.sent, [['/auth/stepup/options']]);
  assert.match(b.msg.textContent, /아직 승인하지 않았습니다/);
  assert.doesNotMatch(b.msg.textContent, /browser text|블루투스/);
  assert.deepEqual([b.form.inert, b.approve.disabled, b.approve.textContent, b.approve.focused], [false, false, '본인 확인하고 승인', 1]);
  // 다시 누를 수 있다
  b.approve.click();
  assert.equal(b.msg.textContent, '');
  await wait();
  assert.equal(b.asked.length, 2);
  const c = open({ roles: grok, fail: 'NotAllowedError' });
  c.phone.click();
  await wait();
  assert.match(c.msg.textContent, /블루투스/);
  assert.ok(!c.sent.some(([x]) => x === '승인'));
});

test('승인 화면 · 확인한 지 오래되면 단추가 다시 ‘본인 확인하고 승인’이 된다', async () => {
  const b = open({ left: 60, roles: grok });
  assert.deepEqual([b.approve.textContent, b.phone.hidden], ['승인', true]);
  b.pass(61);
  assert.deepEqual([b.approve.textContent, b.phone.hidden], ['본인 확인하고 승인', false]);
  b.approve.click();
  assert.deepEqual(b.sent, [['/auth/stepup/options']], '확인 없이 승인하지 않는다');
  await wait();
  assert.equal(b.sent.at(-1)[0], '승인');
});

test('승인 화면 · 휴대폰 QR 확인은 컴퓨터에서만 보이고, 확인되면 이어서 승인한다', async () => {
  assert.equal(open({ roles: grok, mobile: true }).phone.hidden, true);
  const b = open({ roles: grok });
  assert.equal(b.phone.hidden, false);
  b.phone.click();
  await wait();
  assert.deepEqual([...b.asked[0].hints], ['hybrid']);
  assert.deepEqual(b.sent.at(-1), ['승인', 'grok']);
});

test('승인 화면 · 비서를 바꾸면 제목과 끊기는 연결도 바뀐다', () => {
  const b = open({ roles: grok });
  assert.deepEqual([b.title.textContent, b.cut.textContent], ['Grok을 그록으로 연결할까요?', '지금 그록 연결은 끊깁니다 · Grok']);
  assert.match(b.cut.className, /is-cut/);
  b.pick('muse');
  assert.deepEqual([b.title.textContent, b.cut.textContent], ['Grok을 뮤즈로 연결할까요?', '비서마다 앱 연결은 하나입니다']);
  assert.doesNotMatch(b.cut.className, /is-cut/);
});

test('승인 화면 · 단추가 꺼져 있으면 무엇을 하면 켜지는지 말한다', () => {
  const b = open({ left: 200, host: 'evil.example', roles: [['pickle', false, '', ''], ['duet', false, '', '']] });
  const at = () => [b.approve.disabled, b.why.textContent];
  assert.deepEqual(at(), [true, '어느 비서로 연결할지 고르면 켜집니다.']);
  b.approve.click();
  assert.deepEqual(b.sent, []);
  b.pick('pickle');
  assert.deepEqual(at(), [true, '돌아갈 곳 이름을 적어야 켜집니다.']);
  b.type('EVIL.example ');
  assert.deepEqual(at(), [true, '피클 확인란에 체크해야 켜집니다.']);
  b.wide.checked = true;
  b.form.on.change({});
  assert.deepEqual(at(), [false, '']);
  b.wide.checked = false;
  b.pick('duet');
  assert.deepEqual(at(), [false, '']);
  // 이름 칸에서 Enter를 눌러도 맨 앞 단추(거절)가 눌리지 않는다
  let stopped = 0;
  b.form.on.keydown({ key: 'Enter', target: b.typed, preventDefault: () => stopped++ });
  assert.equal(stopped, 1);
  b.form.on.keydown({ key: 'Enter', target: { tagName: 'BUTTON' }, preventDefault: () => stopped++ });
  assert.equal(stopped, 1);
});

test('승인 화면 · 피클 확인란은 피클을 고른 때에만 보인다', () => {
  const b = open({ left: 200, host: 'evil.example', roles: [['pickle', false, '', ''], ['duet', false, '', '']] });
  assert.equal(b.wideRow.hidden, true);
  b.pick('pickle');
  assert.equal(b.wideRow.hidden, false);
  b.pick('duet');
  assert.equal(b.wideRow.hidden, true);
});

test('승인 화면 · 인터넷이 끊겼거나 지문을 못 쓰는 창이면 영어 오류 대신 할 일을 말한다', async () => {
  const off = open({ roles: grok, reply: () => { throw TypeError('Failed to fetch'); } });
  off.approve.click();
  await wait();
  assert.match(off.msg.textContent, /아직 승인하지 않았습니다\. 인터넷 연결을 확인/);
  // 앱 안에서 열린 창: 패스키 기능이 없거나 막혀 있다
  for (const o of [{ keys: false }, { fail: 'NotSupportedError' }, { fail: 'SecurityError' }]) {
    const b = open({ roles: grok, ...o });
    b.approve.click();
    await wait();
    assert.match(b.msg.textContent, /이 창에서는 지문이나 PIN으로 확인할 수 없습니다/, JSON.stringify(o));
    assert.match(b.msg.textContent, /크롬이나 사파리/);
    assert.ok(!b.sent.some(([x]) => x === '승인'));
  }
  for (const o of [{ fail: 'UnknownError' }, { reply: () => ({ ok: false, status: 500, json: async () => { throw Error('Unexpected token <'); } }) }]) {
    const b = open({ roles: grok, ...o });
    b.approve.click();
    await wait();
    assert.doesNotMatch(b.msg.textContent, /[A-Za-z]{4,}/);
    assert.match(b.msg.textContent, /다시/);
  }
  // 서버가 말한 까닭은 그대로 보인다
  const said = open({ roles: grok, reply: () => ({ ok: false, status: 429, json: async () => ({ error: '확인을 너무 자주 했습니다.' }) }) });
  said.approve.click();
  await wait();
  assert.match(said.msg.textContent, /확인을 너무 자주 했습니다/);
});

test('승인 화면 · 그사이 로그인이 끝났으면 새로 고쳐 로그인으로 이어진다', async () => {
  const b = open({ roles: grok, reply: () => ({ ok: false, status: 401, json: async () => ({ error: '다시 로그인하세요.' }) }) });
  b.approve.click();
  await wait();
  assert.equal(b.reloads.length, 1);
  assert.ok(!b.sent.some(([x]) => x === '승인'));
});

test('승인 화면 · 요청 시간(10분)이 지나면 지문을 묻기 전에 화면을 새로 고치게 한다', async () => {
  for (const left of [0, 200, -1]) {
    const b = open({ left, roles: grok });
    b.pass(500);
    assert.notEqual(b.approve.textContent, '화면 새로 고치기');
    b.pass(80);
    assert.equal(b.approve.textContent, '화면 새로 고치기', String(left));
    assert.match(b.why.textContent, /시간이 지났습니다/);
    assert.equal(b.phone.hidden, true);
    b.approve.click();
    await wait();
    assert.equal(b.reloads.length, 1);
    assert.deepEqual([b.sent.length, b.asked.length], [0, 0]);
  }
});

test('승인 화면 · 승인을 잇달아 눌러도 한 번만 보내고, 거절은 언제나 보낸다', () => {
  const b = open({ left: 200, roles: grok });
  b.approve.click();
  b.approve.click();
  assert.deepEqual(b.sent, [['승인', 'grok']]);
  let stopped = 0;
  b.form.on.submit({ submitter: { value: 'deny' }, preventDefault: () => stopped++ });
  assert.equal(stopped, 0);
  // 돌아와서 다시 누를 수 있다
  b.pass(6);
  b.approve.click();
  assert.equal(b.sent.length, 2);
});
