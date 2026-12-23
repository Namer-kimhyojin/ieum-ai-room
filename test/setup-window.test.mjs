// PC 연결 도구의 설치 창(daemon/src/gui/ui/setup.js)을 아주 작은 가짜 화면에서 그대로 실행한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const UI = 'daemon/src/gui/ui/';
class El {
  constructor(tag) { Object.assign(this, { tag, kids: [], dataset: {}, on: {}, cls: new Set(), own: '', value: '', checked: false, disabled: false }); }
  get className() { return [...this.cls].join(' '); }
  set className(v) { this.cls = new Set(v.split(/\s+/).filter(Boolean)); }
  get classList() {
    const c = this.cls;
    return { add: (x) => c.add(x), remove: (x) => c.delete(x), contains: (x) => c.has(x), toggle: (x, on = !c.has(x)) => (on ? c.add(x) : c.delete(x)) };
  }
  get textContent() { return this.own + this.kids.map((k) => k.textContent).join(''); }
  set textContent(v) { this.own = String(v); this.kids = []; }
  append(...k) { this.kids.push(...k); }
  appendChild(k) { this.kids.push(k); return k; }
  replaceChildren(...k) { this.own = ''; this.kids = k; }
  prepend() {} setAttribute() {} focus() {} select() {}
  addEventListener(k, f) { (this.on[k] ||= []).push(f); }
  click() { for (const f of this.on.click || []) f({ preventDefault() {} }); }
  all(tag) { return this.kids.flatMap((k) => [...(k.tag === tag ? [k] : []), ...k.all(tag)]); }
  querySelector(s) { return s === '.wait' ? this.kids.find((k) => k.cls.has('wait')) || null : null; }
}
function open() {
  const ids = {}, sent = [];
  for (const m of readFileSync(UI + 'setup.html', 'utf8').matchAll(/<(\w+)([^>]*?)\bid="([\w-]+)"[^>]*/g)) {
    ids[m[3]] = new El(m[1]);
    ids[m[3]].className = /class="([^"]*)"/.exec(m[0])?.[1] || '';
  }
  const wait = new El('li');
  wait.className = 'wait';
  ids.rows.append(wait);
  const document = { title: '', body: new El('body'), activeElement: null, createElement: (t) => new El(t), addEventListener() {},
    querySelector: (s) => (/^#[\w-]+$/.test(s) ? ids[s.slice(1)] : null),
    querySelectorAll: (s) => (s === '#rows input[type=checkbox]' ? ids.rows.all('input') : s === '#rows select' ? ids.rows.all('select') : []) };
  const window = { ipc: { postMessage: (m) => sent.push(JSON.parse(m)) }, addEventListener() {} };
  const ctx = vm.createContext(Object.assign(window, { window, document, setInterval: () => 0, clearInterval() {}, qrSvg: () => '' }));
  for (const f of ['app.js', 'setup.js']) vm.runInContext(readFileSync(UI + f, 'utf8'), ctx);
  sent.length = 0;
  return { ids, sent, recv: (kind, data) => window.ieum.recv({ kind, data }), page: () => [1, 2, 3].find((n) => !ids['p' + n].cls.has('hidden')),
    chosen: () => sent.filter((c) => c.cmd === 'choose').map((c) => [...c.roles]) };
}
const row = (role, cli, native = true) => ({ role, label: role, cli, installed: true, login: 'ok', native, fix: { fix: 'none' } });
const rows = [row('pickle', 'claude', false), row('duet', 'claude'), row('muse', 'claude', false), row('dots', 'codex'), row('gemini', 'agy'), row('grok', 'claude', false)];
const move = { from: 'https://ieum.old.workers.dev', roles: ['duet'] };

test('협업실 옮기기 · 비서 목록이 오기 전에는 누를 수 없고, 오면 쓰던 비서와 함께 시작한다', () => {
  const w = open();
  w.recv('move', move);
  assert.equal(w.ids['ready-go'].textContent, '이 협업실로 옮기기');
  assert.equal(w.ids['ready-go'].disabled, true);
  w.recv('rows', { rows, picked: ['duet'] });
  assert.equal(w.ids['ready-go'].disabled, false);
  w.ids['ready-go'].click();
  assert.deepEqual(w.chosen(), [['duet', 'dots', 'gemini']]);
  assert.equal(w.page(), 2);
});

test('옮긴 뒤 ‘비서 더 연결하기’ · 누르기 전에는 아무것도 시작하지 않는다', () => {
  for (const auto of [{ role: 'duet' }, { role: null }]) {
    const w = open();
    w.recv('auto', auto);
    w.recv('move', move);
    w.recv('rows', { rows, picked: ['duet'] });
    assert.deepEqual(w.chosen(), [], '옮기는 일은 사람이 눌러야 시작한다');
    w.ids['ready-go'].click();
    for (const e of [{ type: 'step', n: 1 }, { type: 'role', role: 'duet', ok: true, detail: '' }, { type: 'done', ok: true }]) w.recv('event', e);
    assert.equal(w.page(), 3);
    w.sent.length = 0;
    w.ids['add-more'].click();
    w.recv('move', null);
    w.recv('have', ['duet']);
    w.recv('rows', { rows, picked: ['duet'] });
    assert.deepEqual(w.sent, [{ cmd: 'detect' }]);
    assert.equal(w.page(), 1);
  }
});
