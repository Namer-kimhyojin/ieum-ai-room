// 분야 화면: 분야를 정하고, 질문과 답을 보고, 내 관점을 적고, 글로 잇는다(ui/field.js). 실제 앱과 외부 주소는 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(name, 'utf8').replaceAll('\r\n', '\n'), plain = (x) => JSON.parse(JSON.stringify(x));
const q = (id, text, state, more = {}) => ({ id, text, why: '까닭', kind: 'map', state, facts: 0, loose: 0, view: null, note: null, job: null, parent: null, checked_at: null, posts: 0, ...more });
const one = (more = {}) => ({ id: 3, name: 'AI 에이전트를 업무에 쓰기', aim: null, status: 'on', repeat: { days: [1, 3, 5], time: '10:00' }, next_at: 1_800_230_400, problem: null, mapped: true, now: null,
  asks: [q(1, '무엇이 다른가', 'done', { facts: 5, loose: 1, note: 31, job: 44, checked_at: 1_799_900_000, posts: 1, reaction: { views: 320, likes: 9, comments: 4 } }), q(2, '비용은', 'done', { facts: 3, note: 32, job: 45, checked_at: 1_799_900_000, view: '나는 <b>표</b>부터' }), q(4, '실패는', 'open'), q(5, '규정은', 'thin'), ...Array.from({ length: 8 }, (_, i) => q(10 + i, '질문 ' + i, 'open'))], ...more });
const daily = { repeat: { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00' }, mode: 'auto', channels: ['threads'] };
function screen(answer = () => ({ fields: [], posting: null }), state = {}) {
  const ctx = { h: (s) => String(s ?? '').replaceAll('<', '&lt;'), mode: 'field', sent: [], said: [], went: [], drawn: 0, res: [], state: { fields: [], ...state }, location: { pathname: '/room', hash: '#field' }, history: { replaceState: (a, b, to) => ctx.went.push(to) },
    document: { querySelector: () => null }, crypto: globalThis.crypto, toast: (s) => ctx.said.push(s), switchBoard: (m) => { ctx.mode = m; }, todoRow: (...x) => x.join('|'), pageHead: (a, b, c) => `<h1>${a}</h1>${b}${c}`,
    results: { tabs: (on) => `[tabs ${on}]`, click: async (b) => ctx.res.push(plain(b.dataset)) }, api: async (path, body) => { ctx.sent.push(plain({ path, ...body })); return answer(body); } };
  ctx.render = () => { ctx.drawn++; };
  runInNewContext(['shared/course-ways', 'shared/field', 'ui/course', 'ui/field'].map((n) => read(n + '.js')).join(';') + ';this.field=field;this.strip=fieldStrip;this.hint=fieldHint;', ctx);
  ctx.go = (value, id = '') => ctx.field.click({ dataset: { value, id: String(id) } });
  ctx.type = (id, value) => ctx.field.input({ id, value });
  return ctx;
}

test('처음 · 분야가 없으면 이름만 적으면 시작되는 칸이 열려 있다', async () => {
  const ctx = screen((b) => (b.action === 'create' ? { ok: true, id: 3, fields: [one({ now: { kind: 'map', job: 9 } })], posting: daily } : { fields: [], posting: daily }));
  await ctx.field.load();
  assert.match(ctx.field.page(), /\[tabs field\]/);
  assert.match(ctx.field.page(), /id="fd-name"/);
  assert.match(ctx.field.page(), /좁힐수록 깊어집니다/);
  await ctx.go('start');
  assert.equal(ctx.sent.filter((x) => x.action === 'create').length, 0, '이름이 비면 보내지 않고 알린다');
  assert.match(ctx.field.page(), /role="alert"/);
  ctx.type('fd-name', 'AI 에이전트를 업무에 쓰기');
  await ctx.go('day', 2);
  await ctx.go('start');
  const sent = ctx.sent.find((x) => x.action === 'create');
  assert.deepEqual([sent.name, sent.repeat], ['AI 에이전트를 업무에 쓰기', { days: [1, 2, 3, 5], time: '10:00' }]);
  assert.match(ctx.field.page(), /질문 지도를 그리고 있습니다/);
  assert.doesNotMatch(ctx.field.page(), /id="fd-name"/, '시작하면 칸을 접는다');
});

test('카드 · 답·글·반응과 다음 차례를 보이고, 남은 질문은 다섯만 펼친다', async () => {
  const ctx = screen(() => ({ fields: [one()], posting: daily }));
  await ctx.field.load();
  const html = ctx.field.page();
  assert.match(html, /답 2<\/b> \/ 질문 12/);
  assert.match(html, /확인된 사실 5개/);
  assert.match(html, /조회 320/);
  assert.match(html, /매일 09:00/);
  assert.match(html, /나는 &lt;b>표/, '적은 말은 그대로 글자로 보인다');
  assert.match(html, /남은 질문 4개 더 보기/);
  assert.match(html, /원문을 찾지 못한 질문/);
  const off = screen(() => ({ fields: [one()], posting: { ...daily, repeat: null } }));
  await off.field.load();
  assert.match(off.field.page(), /정기 발행이 꺼져 있어[^<]*쌓기만/);
  assert.match(off.field.page(), /href="#content-rule"/);
});

test('단추 · 내 관점, 질문 더하기, 먼저 하기, 글로 만들기, 끝내기는 한 번 더 묻기', async () => {
  const ctx = screen(() => ({ fields: [one()], posting: daily }));
  await ctx.field.load();
  await ctx.go('view-open', 1);
  ctx.type('fd-view-1', '나는 회의록부터 맡겼다');
  await ctx.go('view', 1);
  ctx.type('fd-add-3', '작은 가게도 되나');
  await ctx.go('add', 3);
  await ctx.go('first', 4);
  await ctx.go('post', 31);
  await ctx.go('read', 44);
  await ctx.go('ask-end', 3);
  assert.match(ctx.field.page(), /쌓은 답은 지식 창고에 그대로/);
  await ctx.go('finish', 3);
  const acts = ctx.sent.filter((x) => x.action !== 'overview').map(({ path, ...x }) => x);
  assert.deepEqual(acts, [{ action: 'view', ask: 1, text: '나는 회의록부터 맡겼다' }, { action: 'add', id: 3, text: '작은 가게도 되나' }, { action: 'first', ask: 4 }, { action: 'finish', id: 3 }]);
  assert.deepEqual(ctx.res, [{ value: 'next-post', id: 'note-31' }, { value: 'goto', id: '44' }]);
});

test('작업실 줄과 지금 할 일 · 분야가 없으면 한 줄로 권하고, 멈추면 알린다', () => {
  const ctx = screen();
  assert.match(ctx.strip(), /분야 정하기/);
  ctx.state.fields = [{ id: 3, name: '빵 <굽기>', status: 'on', problem: null, next_at: 1_800_230_400, doing: 'ask', asks: 20, done: 5 }];
  assert.match(ctx.strip(), /빵 &lt;굽기>/);
  assert.match(ctx.strip(), /5\/20/);
  assert.equal(ctx.hint(), '');
  ctx.state.fields[0].problem = '맡길 수 있는 비서가 없습니다.';
  assert.match(ctx.hint(), /맡길 수 있는 비서가 없습니다/);
});

test('단추 · 새로 쌓인 답을 읽을 때 업무 목록을 먼저 받고, 저장소 표가 없으면 만들기 칸 대신 알린다', async () => {
  const ctx = screen(() => ({ fields: [one()], posting: daily }), { jobs: [] });
  ctx.load = async () => { ctx.res.push('load'); };
  await ctx.field.load();
  assert.match(ctx.field.page(), /data-value="post" data-id="31"/);
  await ctx.go('read', 44);
  assert.deepEqual(ctx.res, ['load', { value: 'goto', id: '44' }]);
  const old = screen(() => ({ fields: [], posting: null, pending: true }));
  await old.field.load();
  assert.doesNotMatch(old.field.page(), /id="fd-name"/);
  assert.match(old.field.page(), /업데이트/);
});
