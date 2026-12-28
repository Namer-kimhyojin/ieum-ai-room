// 원탁: 비서들이 한 탁자에 둘러앉은 화면(ui/office.js). 누가 일하고, 말할 차례이고, 쉬는지를 실제 기록으로 보인다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const names = { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const pure = () => {
  const ctx = { names, labels, workers: labels.slice(1) };
  runInNewContext(readFileSync('ui/office.js', 'utf8') + ';this.view=officeView;this.talk=officeTalk;', ctx);
  return ctx;
};
const agents = (on) => labels.map((role) => ({ role, on: on.includes(role) }));
const probe = { linked: (a) => a.on, lost: (a) => !!a.broken };
const seat = (rows, k) => rows.find((r) => r.k === k);

test('원탁 · 꺼 둔 비서는 쉬는 자리, 연결한 적 없는 비서는 문 밖, 나머지는 탁자에 앉는다', () => {
  const { view } = pure();
  const rows = view({ agents: agents(['pickle', 'duet', 'muse', 'dots']), role_off: ['muse'], jobs: [] }, [], probe);
  assert.deepEqual([...rows].map((r) => r.k), labels, '비서 순서는 늘 같다');
  assert.deepEqual([seat(rows, 'muse').place, seat(rows, 'muse').mood], ['rest', 'rest']);
  assert.deepEqual([seat(rows, 'grok').place, seat(rows, 'grok').mood, seat(rows, 'grok').say], ['door', 'out', '아직 안 왔어요']);
  const called = view({ agents: agents(['pickle']), role_off: [], jobs: [{ id: 1, title: '조사', results: { grok: null }, final: null }] }, [], probe);
  assert.deepEqual([seat(called, 'grok').place, seat(called, 'grok').say], ['door', '불렀지만 아직 안 왔어요'], '일을 받았는데 연결 전이면 그 사실을 알린다');
  assert.deepEqual([seat(rows, 'duet').place, seat(rows, 'duet').mood, seat(rows, 'duet').say], ['table', 'idle', '기다리는 중']);
});

test('원탁 · 끊긴 비서는 탁자에 앉은 채 도움이 필요하다고 알린다', () => {
  const { view } = pure();
  const list = agents(['pickle', 'duet']);
  list[1].broken = true;
  const duet = seat(view({ agents: list, role_off: [], jobs: [] }, [], probe), 'duet');
  assert.deepEqual([duet.place, duet.mood, duet.say], ['table', 'lost', '연결이 끊겼어요']);
});

test('원탁 · 맡은 일이 있으면 일하는 중이고, 차례대로 하는 일은 지금 차례인 비서만 일한다', () => {
  const { view } = pure();
  const jobs = [
    { id: 1, title: '행사 안내문', results: { duet: null, dots: '끝' }, final: null },
    { id: 2, title: '예산 점검', results: { duet: null, dots: null }, final: null, flow: { active: 'dots', sequence: ['duet', 'dots'] } },
    { id: 3, title: '지난 일', results: { muse: null }, final: '보고' },
    { id: 4, title: '모은 글', results: { gemini: '끝' }, final: null },
  ];
  const rows = view({ agents: agents(labels), role_off: [], jobs }, [], probe);
  assert.deepEqual([seat(rows, 'duet').mood, seat(rows, 'duet').say, seat(rows, 'duet').jobs], ['work', '행사 안내문 하는 중', 1]);
  assert.deepEqual([seat(rows, 'dots').mood, seat(rows, 'dots').say], ['work', '예산 점검 하는 중']);
  assert.equal(seat(rows, 'muse').mood, 'idle', '보고까지 끝난 일은 세지 않는다');
  assert.deepEqual([seat(rows, 'pickle').mood, seat(rows, 'pickle').say], ['work', '모은 글 보고 정리 중'], '모두 낸 일은 피클이 정리한다');
});

test('원탁 · 의논 중이면 말할 차례인 비서가 먼저 보이고, 나머지는 듣는 중이다', () => {
  const { view } = pure();
  const jobs = [{ id: 1, title: '행사 안내문', results: { duet: null, dots: null }, final: null }];
  const rooms = [
    { id: 7, title: '봄 행사 날짜', status: 'open', participants: ['pickle', 'duet', 'dots', 'grok'], turn: 'duet' },
    { id: 8, title: '끝난 의논', status: 'final', participants: ['pickle', 'muse'], turn: 'muse' },
  ];
  const rows = view({ agents: agents(labels), role_off: [], jobs }, rooms, probe);
  assert.deepEqual([seat(rows, 'duet').mood, seat(rows, 'duet').say], ['talk', '말할 차례 · 봄 행사 날짜'], '말할 차례가 맡은 일보다 먼저다');
  assert.deepEqual([seat(rows, 'dots').mood, seat(rows, 'dots').say], ['work', '행사 안내문 하는 중'], '차례가 아니면 맡은 일을 한다');
  assert.deepEqual([seat(rows, 'grok').mood, seat(rows, 'grok').say], ['listen', '의견 듣는 중 · 봄 행사 날짜']);
  assert.equal(seat(rows, 'muse').mood, 'idle', '끝난 의논은 세지 않는다');
  const together = view({ agents: agents(labels), role_off: [], jobs: [] },
    [{ id: 9, title: '표어 정하기', status: 'open', participants: ['pickle', 'duet', 'dots'], parallel: true, pending: ['dots'], turn: 'duet' }], probe);
  assert.equal(seat(together, 'dots').mood, 'talk', '함께 말하는 의논은 아직 말하지 않은 비서가 차례다');
  assert.equal(seat(together, 'duet').mood, 'listen');
});

test('원탁 · 함께 의논하기는 진행자 없이 모두 같은 자격으로 말하고 합의를 찾는 방식으로 연다', async (t) => {
  const { talk } = pure();
  const body = talk({ title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다', roles: ['dots', 'duet'], rounds: 2 });
  assert.deepEqual(JSON.parse(JSON.stringify(body)), { action: 'create', title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다',
    participants: ['pickle', 'duet', 'dots'], roles: {}, options: [], mode: 'consensus', rounds: 2, moderated: false, parallel: true, consent: true });
  assert.throws(() => talk({ title: '혼자', goal: '내용', roles: [], rounds: 2 }), /한 명 이상/);
  assert.equal(talk({ title: '가', goal: '나', roles: ['duet'], rounds: 9 }).rounds, 2, '횟수가 이상하면 두 번으로 한다');
  const f = fixture(t);
  const made = await f.api('/api/debate', { ...body, request_id: 'round-1' });
  assert.equal(made.moderated, false);
  assert.equal(made.mode, 'consensus');
  assert.deepEqual([...made.pending].sort(), ['dots', 'duet'], '둘 다 첫 차례에 함께 말한다');
});

async function screen(f, hash = '#office') {
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  const nodes = new Map(), saved = new Map(), log = { toasts: [], replaced: [] };
  const node = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: '', textContent: '', open: false, disabled: false, hidden: false, value: '', dataset: {}, style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, showModal() { this.open = true; }, close() { this.open = false; },
      setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, scrollIntoView() {}, closest: () => null, append() {}, remove() {} });
    return nodes.get(s);
  };
  const location = new URL('/room' + hash, site);
  const ctx = {
    document: { querySelector: node, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null, createElement: () => node('made'), hidden: false, activeElement: null },
    location, URLSearchParams, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto, Blob, TextEncoder, URL, FormData,
    localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'Windows NT 10.0' },
    window: { addEventListener() {}, scrollTo() {}, getSelection: () => null }, history: { replaceState: (a, b, to) => log.replaced.push(to) },
    fetch: (url, o = {}) => worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...account(owner) } }), f.env),
  };
  await runInNewContext('this.now=()=>({mode,off:state?.role_off});this.refresh=()=>office.refresh();' + js, ctx);
  const html = (s = '#root') => node(s).innerHTML;
  const settle = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };
  await settle(() => html().includes('of-stage'));
  return { ctx, html, log, settle, click: (value, id) => ctx.click({ dataset: { action: 'office-op', value, id } }) };
}
const part = (html, cls) => html.split('class="' + cls)[1]?.split('</section>')[0] || '';

test('원탁 화면 · 메뉴에 원탁이 있고, 연결 안 된 비서는 문 밖에, 꺼 둔 비서는 쉬는 자리에 그린다', async (t) => {
  const f = fixture(t);
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  const ui = await screen(f), html = ui.html();
  assert.equal(ui.ctx.now().mode, 'office');
  assert.match(html, /data-action="office"[^>]*aria-current="page"[^>]*>.*?원탁/s, '메뉴에서 지금 화면으로 표시한다');
  assert.match(part(html, 'of-rest'), /data-id="muse"/, '꺼 둔 뮤즈는 쉬는 자리');
  assert.match(part(html, 'of-door'), /data-id="duet"/, '연결한 적 없는 듀엣은 문 밖');
  assert.doesNotMatch(part(html, 'of-door'), /data-id="muse"/);
  assert.match(html, /aria-label="뮤즈, 쉬는 중"/);
  const words = html.split('class="of-page')[1].replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(words, /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON/, '쉬운 말만 쓴다');
});

test('원탁 화면 · 비서를 누르면 할 수 있는 일이 나오고, 쉬게 하기와 깨우기가 실제로 켜고 끈다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  await ui.click('pick', 'dots');
  assert.match(ui.html(), /class="of-card"[^>]*>.*?닷츠.*?data-value="connect".*?data-value="rest"/s, '연결 전에는 연결하기가 먼저 나온다');
  await ui.click('rest', 'dots');
  await ui.settle(() => /data-id="dots"/.test(part(ui.html(), 'of-rest')));
  assert.deepEqual([...ui.ctx.now().off], ['dots']);
  assert.match(part(ui.html(), 'of-rest'), /data-id="dots"/);
  await ui.click('pick', 'dots');
  assert.match(ui.html(), /class="of-card"[^>]*>.*?data-value="wake"/s);
  assert.doesNotMatch(ui.html().split('class="of-card"')[1].split('</aside>')[0], /data-value="rest"/, '쉬는 비서에게는 깨우기만 보인다');
  await ui.click('wake', 'dots');
  await ui.settle(() => !ui.ctx.now().off.length);
  assert.deepEqual([...ui.ctx.now().off], []);
  await ui.click('pick', 'pickle');
  assert.doesNotMatch(ui.html().split('class="of-card"')[1].split('</aside>')[0], /data-value="rest"/, '피클은 쉬게 할 수 없다');
});

test('원탁 화면 · 함께 의논하기를 누르면 주제만 적는 창이 열리고, 연 의논이 탁자 위에 보인다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  await ui.click('talk');
  const form = ui.html('#modal');
  assert.match(form, /<form id="office-talk"/);
  assert.match(form, /name="title"[^>]*required/);
  assert.match(form, /name="roles" value="duet"/);
  assert.doesNotMatch(form, /name="roles" value="pickle"/, '피클은 기록을 맡아 늘 함께한다');
  const { talk } = pure();
  await f.api('/api/debate', { ...talk({ title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다', roles: ['duet', 'dots'], rounds: 2 }), request_id: 'round-2' });
  await ui.ctx.refresh();
  await ui.settle(() => ui.html().includes('봄 행사 날짜'));
  assert.match(part(ui.html(), 'of-top'), /봄 행사 날짜/, '탁자 위에 지금 의논하는 주제가 놓인다');
  assert.match(part(ui.html(), 'of-door'), /aria-label="듀엣, 불렀지만 아직 안 왔어요"/, '의논에 불렸는데 연결 전이면 문 밖에서 그 사실을 알린다');
});
