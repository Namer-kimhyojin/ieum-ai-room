// 작업실: 비서들이 한 방에서 일하고 의논하는 화면(ui/office.js). 누가 일하고, 말할 차례이고, 쉬는지를 실제 기록으로 보인다.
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
  runInNewContext(readFileSync('ui/office.js', 'utf8') + ';this.view=officeView;this.talk=officeTalk;this.chat=officeChat;this.act=officeAct;this.react=officeReact;this.hail=officeHail;this.call=officeCall;this.flow=officeFlow;this.trip=officeTrip;', ctx);
  return ctx;
};
const agents = (on) => labels.map((role) => ({ role, on: on.includes(role) }));
const probe = { linked: (a) => a.on, lost: (a) => !!a.broken };
const seat = (rows, k) => rows.find((r) => r.k === k);

test('작업실 · 꺼 둔 비서는 쉬는 자리, 연결한 적 없는 비서는 문 밖, 나머지는 작업대에 있다', () => {
  const { view } = pure();
  const rows = view({ agents: agents(['pickle', 'duet', 'muse', 'dots']), role_off: ['muse'], jobs: [] }, [], probe);
  assert.deepEqual([...rows].map((r) => r.k), labels, '비서 순서는 늘 같다');
  assert.deepEqual([seat(rows, 'muse').place, seat(rows, 'muse').mood], ['rest', 'rest']);
  assert.deepEqual([seat(rows, 'grok').place, seat(rows, 'grok').mood, seat(rows, 'grok').say], ['door', 'out', '아직 안 왔어요']);
  const called = view({ agents: agents(['pickle']), role_off: [], jobs: [{ id: 1, title: '조사', results: { grok: null }, final: null }] }, [], probe);
  assert.deepEqual([seat(called, 'grok').place, seat(called, 'grok').say], ['door', '불렀지만 아직 안 왔어요'], '일을 받았는데 연결 전이면 그 사실을 알린다');
  assert.deepEqual([seat(rows, 'duet').place, seat(rows, 'duet').mood, seat(rows, 'duet').say], ['bench', 'idle', '기다리는 중']);
  assert.equal(seat(rows, 'duet').tag, '기다리는 중');
});

test('작업실 · 끊긴 비서는 작업대에 남아 도움이 필요하다고 알린다', () => {
  const { view } = pure();
  const list = agents(['pickle', 'duet']);
  list[1].broken = true;
  const duet = seat(view({ agents: list, role_off: [], jobs: [] }, [], probe), 'duet');
  assert.deepEqual([duet.place, duet.mood, duet.say], ['bench', 'lost', '연결이 끊겼어요']);
});

test('작업실 · 맡은 일이 있으면 일하는 중이고, 차례대로 하는 일은 지금 차례인 비서만 일한다', () => {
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

test('작업실 · 의논 중이면 말할 차례인 비서가 먼저 보이고, 나머지는 듣는 중이다', () => {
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
  // 의논하는 비서는 모임 탁자로 모이고, 일하는 비서는 작업대에 남는다. 말풍선에는 짧은 말만 쓴다.
  assert.deepEqual([seat(rows, 'duet').place, seat(rows, 'grok').place, seat(rows, 'dots').place, seat(rows, 'muse').place], ['meet', 'meet', 'bench', 'bench']);
  assert.deepEqual([seat(rows, 'duet').tag, seat(rows, 'grok').tag, seat(rows, 'dots').tag], ['말할 차례', '듣는 중', '일하는 중']);
  assert.deepEqual([seat(rows, 'duet').note, seat(rows, 'dots').note], ['봄 행사 날짜', '행사 안내문']);
  assert.equal(seat(rows, 'muse').mood, 'idle', '끝난 의논은 세지 않는다');
  const together = view({ agents: agents(labels), role_off: [], jobs: [] },
    [{ id: 9, title: '표어 정하기', status: 'open', participants: ['pickle', 'duet', 'dots'], parallel: true, pending: ['dots'], turn: 'duet' }], probe);
  assert.equal(seat(together, 'dots').mood, 'talk', '함께 말하는 의논은 아직 말하지 않은 비서가 차례다');
  assert.equal(seat(together, 'duet').mood, 'listen');
});

test('모두 부르기 · 문 밖에 있거나 끊긴 비서만 차례대로 부르고, 꺼 둔 비서와 들어와 있는 비서는 부르지 않는다', () => {
  const { view, call } = pure();
  const list = agents(['pickle', 'duet', 'dots']);
  list[1].broken = true;
  const rows = view({ agents: list, role_off: ['gemini'], jobs: [] }, [], probe);
  assert.deepEqual([...call(rows)], ['duet', 'muse', 'grok'], '끊긴 듀엣, 문 밖의 뮤즈와 그록');
  assert.deepEqual([...call(view({ agents: agents(labels), role_off: [], jobs: [] }, [], probe))], [], '모두 들어와 있으면 부를 비서가 없다');
});

test('몸짓 · 가만히 있는 비서는 모습에 맞는 몸짓을 번갈아 하고, 말하는 중이거나 끊긴 비서는 하지 않는다', () => {
  const { act } = pure();
  const all = (mood) => [...new Set(Array.from({ length: 24 }, (_, n) => act(mood, n)))];
  assert.deepEqual(all('idle').sort(), ['hop', 'look', 'note', 'spin', 'stretch', 'wave']);
  assert.deepEqual(all('listen').sort(), ['look', 'nodding', 'note']);
  assert.deepEqual(all('work').sort(), ['look', 'spark', 'think']);
  assert.deepEqual(all('rest'), ['turn']);
  assert.deepEqual(all('out'), ['peek']);
  for (const mood of ['talk', 'lost', undefined]) assert.deepEqual(all(mood), [null], String(mood));
});

test('반응 · 새로 온 비서는 인사하고, 일을 받으면 놀라고, 끝내면 기뻐하고, 의견을 내면 말한다', () => {
  const { react } = pure();
  const row = (k, place, mood, jobs = 0) => ({ k, place, mood, jobs });
  const before = [row('pickle', 'bench', 'idle'), row('duet', 'door', 'out'), row('muse', 'bench', 'work', 2), row('dots', 'bench', 'idle'), row('gemini', 'rest', 'rest'), row('grok', 'bench', 'idle')];
  const after = [row('pickle', 'bench', 'idle'), row('duet', 'bench', 'idle'), row('muse', 'bench', 'work', 1), row('dots', 'bench', 'work', 1), row('gemini', 'bench', 'idle'), row('grok', 'meet', 'listen')];
  const said = [{ id: 1, role: 'owner', kind: 'system', text: '시작' }, { id: 2, role: 'grok', kind: 'speech', text: '의견' }];
  assert.deepEqual({ ...react(before, after, [said[0]], said) }, { duet: 'hi', muse: 'done', dots: 'new', gemini: 'stretch', grok: 'speak' });
  assert.deepEqual({ ...react(after, after, said, said) }, {}, '달라진 것이 없으면 반응도 없다');
  assert.deepEqual({ ...react([], after, [], said) }, {}, '처음 그릴 때는 반응하지 않는다');
  const broke = after.map((r) => (r.k === 'muse' ? row('muse', 'bench', 'lost', 0) : r));
  assert.equal(react(after, broke, said, said).muse, undefined, '끊겨서 일이 줄어든 것은 기뻐할 일이 아니다');
});

test('대답 · 누른 비서는 지금 모습에 맞는 말로 대답한다', () => {
  const { hail } = pure();
  assert.deepEqual(['idle', 'work', 'talk', 'listen', 'rest', 'out', 'lost'].map((mood) => hail({ mood })),
    ['네, 부르셨어요?', '지금 하는 중이에요', '제가 말할 차례예요', '듣고 있어요', '쿨쿨… 깨워 주세요', '아직 밖이에요', '연결이 끊겼어요']);
});

test('말풍선 · 의논에서 오간 말을 최근 네 마디까지 짧게 보이고, 말하는 비서가 바뀔 때마다 좌우로 번갈아 놓는다', () => {
  const { chat } = pure();
  const say = (id, role, text, kind = 'speech') => ({ id, role, kind, text, round: 1 });
  const room = { id: 7, title: '봄 행사 날짜', messages: [say(1, 'owner', '의논을 시작합니다', 'system'), say(2, 'duet', '## 의견\n\n**토요일 오후**가 좋습니다. 가족 단위가 오기 쉽습니다.'),
    say(3, 'dots', '평일 저녁은 직장인이 오기 쉽습니다.'), say(4, 'dots', '다만 준비 시간이 짧습니다.'), say(5, 'duet', '가'.repeat(200)), say(6, 'grok', '둘 다 열어 보는 방법도 있습니다.', 'question')] };
  const lines = [...chat(room)].map((x) => ({ ...x }));
  assert.deepEqual(lines.map((x) => x.k), ['dots', 'dots', 'duet', 'grok'], '알림 글은 빼고 최근 네 마디');
  assert.deepEqual(lines.map((x) => x.side), ['l', 'l', 'r', 'l'], '같은 비서가 이어 말하면 같은 쪽');
  assert.equal(lines[0].text, '평일 저녁은 직장인이 오기 쉽습니다.');
  assert.equal(lines[2].text, '가'.repeat(90) + '…');
  assert.equal([...chat({ ...room, messages: room.messages.slice(0, 2) })][0].text, '의견 토요일 오후가 좋습니다. 가족 단위가 오기 쉽습니다.', '꾸밈 기호는 뺀다');
  assert.deepEqual([...chat({ messages: [] })], []);
  assert.deepEqual([...chat(null)], []);
});

test('작업실 · 함께 의논하기는 진행자 없이 모두 같은 자격으로 말하고 합의를 찾는 방식으로 연다', async (t) => {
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

const plain = (x) => JSON.parse(JSON.stringify(x));
test('일감 판 · 나눌 차례인 요청은 받음, 하는 일은 하는 중, 보고를 기다리거나 확인할 일은 검토, 끝난 일은 결과물 선반에 놓는다', () => {
  const { flow } = pure();
  const board = {
    plans: [{ id: 3, status: 'pending', title: '콘텐츠 · 봄 소식', roles: ['muse'] }, { id: 2, status: 'done', title: '나눈 요청', roles: ['duet'] }],
    jobs: [
      { id: 1, title: '안내문', results: { duet: null, dots: '끝' }, final: null },
      { id: 2, title: '예산', results: { dots: '끝' }, final: null },
      { id: 4, title: '차례 일', results: { duet: '끝', muse: null }, final: null, flow: { active: 'muse', sequence: ['duet', 'muse', 'pickle'] } },
      { id: 5, title: '보고 차례', results: { duet: '끝' }, final: null, flow: { active: 'pickle', sequence: ['duet', 'pickle'] } },
      { id: 6, title: '확인할 보고', results: { duet: '끝' }, final: '보고', lifecycle: 'awaiting_review' },
      { id: 7, title: '끝난 일', results: { duet: '끝' }, final: '보고', lifecycle: 'closed' },
      { id: 8, title: '그만둔 일', results: { duet: null }, final: null, lifecycle: 'closed' },
    ],
  };
  const rooms = [{ id: 9, title: '날짜 의논', status: 'open', participants: ['pickle', 'duet', 'dots'] }, { id: 10, title: '정리 중 의논', status: 'report', participants: ['pickle', 'muse'] },
    { id: 11, title: '끝난 의논', status: 'final', participants: ['pickle', 'muse'] }, { id: 12, title: '닫은 의논', status: 'closed', participants: ['pickle'] }];
  const got = plain(flow(board, rooms)), line = (list) => list.map((x) => [x.id, x.kind, x.title, x.note]);
  assert.deepEqual(line(got.got), [['plan-3', '콘텐츠', '봄 소식', '나눌 차례']]);
  assert.deepEqual(line(got.doing), [['room-9', '의논', '날짜 의논', '의논 중'], ['job-4', '업무', '차례 일', '뮤즈 차례'], ['job-1', '업무', '안내문', '2명 중 1명 냄']]);
  assert.deepEqual(line(got.check), [['room-10', '의논', '정리 중 의논', '정리 중'], ['job-6', '업무', '확인할 보고', '확인해 주세요'], ['job-5', '업무', '보고 차례', '보고 정리 중'], ['job-2', '업무', '예산', '보고 정리 중']]);
  assert.deepEqual(line(got.done), [['room-11', '의논', '끝난 의논', '끝남'], ['job-7', '업무', '끝난 일', '끝남']]);
  assert.deepEqual(got.doing[0].who, ['duet', 'dots'], '의논은 기록을 맡은 피클을 빼고 적는다');
  assert.deepEqual(plain(flow({}, null)), { got: [], doing: [], check: [], done: [] });
});

test('걸어 다니기 · 일하는 비서는 자기 일감과 책장을 다녀오고, 기다리는 비서는 일감 판과 책장과 선반을 구경하며, 나머지는 제자리다', () => {
  const { trip } = pure(), world = { board: 2, books: 5, done: 1 };
  const go = (r, w, times) => Array.from({ length: times }, (_, i) => { const t = trip(r, w, i + 1); return t ? t.to + (t.get ? '+' + t.get : '') : null; });
  assert.deepEqual(go({ mood: 'work', place: 'bench', job: 12 }, world, 5), ['job-12+paper', null, 'know+book', null, 'job-12+paper']);
  assert.deepEqual(go({ mood: 'work', place: 'bench', job: 12 }, { ...world, books: 0 }, 3), ['job-12+paper', null, 'job-12+paper'], '책이 없으면 책장에 가지 않는다');
  assert.deepEqual(go({ mood: 'idle', place: 'bench' }, world, 7), ['board', null, 'know', null, 'done', null, 'board']);
  assert.deepEqual(go({ mood: 'idle', place: 'bench' }, { board: 0, books: 0, done: 0 }, 3), [null, null, null], '볼 것이 없으면 제자리에 있다');
  for (const r of [{ mood: 'talk', place: 'meet' }, { mood: 'listen', place: 'meet' }, { mood: 'work', place: 'meet', job: null, room: 7 }, { mood: 'rest', place: 'rest' }, { mood: 'out', place: 'door' }, { mood: 'lost', place: 'bench', job: 3 }])
    assert.deepEqual(go(r, world, 4), [null, null, null, null], r.mood + ' ' + r.place);
  assert.deepEqual([trip({ mood: 'work', place: 'bench', job: 12 }, world, 1).act, trip({ mood: 'idle', place: 'bench' }, world, 3).act], ['job', 'book']);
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
    window: { addEventListener() {}, scrollTo() {}, getSelection: () => null }, history: { replaceState: (a, b, to) => { log.replaced.push(to); location.hash = new URL(to, site).hash; } },
    fetch: (url, o = {}) => worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...account(owner) } }), f.env),
  };
  await runInNewContext('this.now=()=>({mode,off:state?.role_off});this.refresh=()=>office.refresh();' + js, ctx);
  const html = (s = '#root') => node(s).innerHTML;
  const settle = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };
  await settle(() => html().includes(hash === '#jobs' ? 'board-top' : 'of-stage'));
  return { ctx, html, log, settle, click: (value, id) => ctx.click({ dataset: { action: 'office-op', value, id } }), ask: (value, id) => ctx.click({ dataset: { action: 'ask-op', value, id } }) };
}
const part = (html, cls) => html.split('class="' + cls)[1]?.split('</section>')[0] || '';

test('작업실 화면 · 메뉴에 작업실이 있고, 연결 안 된 비서는 문 밖에, 꺼 둔 비서는 쉬는 자리에 그린다', async (t) => {
  const f = fixture(t);
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  const ui = await screen(f), html = ui.html();
  assert.equal(ui.ctx.now().mode, 'office');
  assert.match(html, /data-action="office"[^>]*aria-current="page"[^>]*>.*?작업실/s, '메뉴에서 지금 화면으로 표시한다');
  for (const zone of ['of-meet', 'of-bench', 'of-rest', 'of-door']) assert.match(html, new RegExp('<section class="' + zone + ' of-zone"'), zone);
  assert.match(part(html, 'of-bench'), /비서를 연결하면 여기서 일합니다/, '아무도 연결하지 않은 작업대는 비어 있다');
  assert.doesNotMatch(html, / style="/, '꾸밈은 CSS로만 한다');
  assert.equal(html.split('<span class="of-emote" aria-hidden="true"></span>').length - 1, 6, '비서마다 몸짓 표시 자리가 있다');
  assert.match(part(html, 'of-rest'), /data-id="muse"/, '꺼 둔 뮤즈는 쉬는 자리');
  assert.match(part(html, 'of-door'), /data-id="duet"/, '연결한 적 없는 듀엣은 문 밖');
  assert.doesNotMatch(part(html, 'of-door'), /data-id="muse"/);
  assert.match(html, /aria-label="뮤즈, 쉬는 중"/);
  const words = html.split('class="of-page')[1].replace(/<[^>]+>/g, ' ');
  assert.doesNotMatch(words, /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON/, '쉬운 말만 쓴다');
});

test('작업실 화면 · 비서를 누르면 할 수 있는 일이 나오고, 쉬게 하기와 깨우기가 실제로 켜고 끈다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  await ui.click('pick', 'dots');
  assert.match(ui.html(), /class="of-card"[^>]*>.*?닷츠.*?data-value="connect".*?data-value="rest"/s, '연결 전에는 연결하기가 먼저 나온다');
  assert.match(part(ui.html(), 'of-door'), /data-id="dots"[^>]*aria-pressed="true"><span class="of-bub of-hail"><span>아직 밖이에요<\/span><\/span>/, '누른 비서가 말풍선으로 대답한다');
  assert.equal(ui.html().split('of-hail').length - 1, 1, '대답은 누른 비서만 한다');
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

test('작업실 화면 · 메뉴를 줄이며 가려진 기능으로 가는 바로 가기가 있고, 비서 카드에서 지침과 연결 설정을 연다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  const quick = ui.html().split('class="of-quick"')[1]?.split('</nav>')[0] || '';
  for (const [href, label] of [['#operations-skills', '비서 지침'], ['#operations', '비서 연결'], ['#operations-ways', 'PC 연결 도구'], ['#operations-activity', '활동 기록'],
    ['#operations-storage', '파일 보관함'], ['#operations-security', '보안'], ['#operations-update', '업데이트'], ['/guide', '사용 안내']])
    assert.match(quick, new RegExp('href="' + href + '"[^>]*>' + label + '<'), label);
  assert.match(quick, /data-pause="open"/, '일시정지도 첫 화면에서 누른다');
  assert.doesNotMatch(quick, / style=/, '꾸밈은 CSS 파일에만 둔다');
  await ui.click('pick', 'duet');
  const card = ui.html().split('class="of-card"')[1].split('</aside>')[0];
  assert.match(card, /data-value="skill" data-id="duet"[^>]*>지침 보기/);
  assert.match(card, /data-value="setup" data-id="duet"[^>]*>연결 설정/);
});

test('작업실 화면 · 함께 의논하기를 누르면 주제만 적는 창이 열리고, 연 의논이 탁자 위에 보인다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  await ui.click('talk');
  const form = ui.html('#modal');
  assert.match(form, /<form id="office-talk"/);
  assert.match(form, /name="title"[^>]*required/);
  assert.match(form, /name="roles" value="duet"/);
  assert.doesNotMatch(form, /name="roles" value="pickle"/, '피클은 기록을 맡아 늘 함께한다');
  const { talk } = pure();
  const room = await f.api('/api/debate', { ...talk({ title: '봄 행사 날짜', goal: '평일 저녁과 토요일 오후 중 고릅니다', roles: ['duet', 'dots'], rounds: 2 }), request_id: 'round-2' });
  await ui.ctx.refresh();
  await ui.settle(() => ui.html().includes('봄 행사 날짜'));
  assert.match(part(ui.html(), 'of-board'), new RegExp('data-id="room-' + room.id + '"[^>]*>.*?봄 행사 날짜.*?의논 중', 's'), '일감 판의 하는 중에 의논이 놓인다');
  assert.match(part(ui.html(), 'of-meet'), /봄 행사 날짜/, '모임 탁자에 주제가 걸린다');
  assert.match(part(ui.html(), 'of-meet'), /아직 나온 의견이 없습니다/);
  assert.match(part(ui.html(), 'of-door'), /aria-label="듀엣, 불렀지만 아직 안 왔어요"/, '의논에 불렸는데 연결 전이면 문 밖에서 그 사실을 알린다');
  // 듀엣이 의견을 내면 말풍선으로 보인다.
  const key = (await f.api('/api/key', { role: 'duet' })).key, duet = f.client('duet', '/bridge', 'ieum_debate', { Authorization: 'Bearer ' + key });
  const mine = await duet({ action: 'get', id: room.id });
  await duet({ action: 'speak', ...mine.speak_args, text: '**토요일 오후**가 좋습니다. 가족 단위가 오기 쉽습니다.' });
  await ui.ctx.refresh();
  await ui.settle(() => ui.html().includes('of-chat'));
  assert.match(part(ui.html(), 'of-meet'), /<ol class="of-chat"[^>]*><li class="of-l"><span class="avatar duet">.*?<p><b>듀엣<\/b>토요일 오후가 좋습니다\. 가족 단위가 오기 쉽습니다\.<\/p><\/li>/s);
});

test('작업실 화면 · 문 밖에 비서가 있으면 모두 부르기 단추가 나오고, 누르면 첫 비서의 연결 화면으로 간다', async (t) => {
  const f = fixture(t);
  await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  const ui = await screen(f), door = part(ui.html(), 'of-door');
  assert.match(door, /data-value="call"[^>]*>모두 부르기</, '문 밖에 여럿이면 모두 부르기');
  assert.match(door, /5명을 차례로 연결합니다/, '꺼 둔 뮤즈는 세지 않는다');
  assert.doesNotMatch(ui.html(), / style="/);
  await ui.click('call');
  assert.equal(ui.ctx.location.hash, '#connect-pickle', '첫 비서의 연결 화면을 연다');
  const kept = JSON.parse(ui.ctx.localStorage.getItem('ieum-call'));
  assert.deepEqual(kept.roles, ['pickle', 'duet', 'dots', 'gemini', 'grok'], '부를 비서를 차례대로 적어 둔다');
  assert.deepEqual(kept.skip, []);
});

test('첫 화면 · 협업실을 주소만으로 열면 작업실이 나오고, 업무함은 일감 메뉴로 간다', async (t) => {
  const f = fixture(t), ui = await screen(f, '');
  assert.equal(ui.ctx.now().mode, 'office');
  assert.deepEqual(ui.log.replaced, ['/room#office'], '주소에 자리 이름을 붙인다');
  const html = ui.html(), nav = html.slice(html.indexOf('<nav class="room-nav"'), html.indexOf('</nav>'));
  assert.deepEqual([...nav.matchAll(/data-action="(\w+)"/g)].map((m) => m[1]), ['office', 'jobs', 'results', 'operations']);
  await ui.ctx.click({ dataset: { action: 'jobs' } });
  assert.equal(ui.ctx.now().mode, 'jobs');
  assert.equal(ui.ctx.location.hash, '#jobs', '업무함에도 자리 이름이 있어 새로 고쳐도 업무함이다');
});

test('메뉴 · 일감에 있으면 아랫줄이 업무함·AI 토론방·문서 제작·콘텐츠로 바뀌고, 작업실과 결과물에는 아랫줄이 없다', async (t) => {
  const f = fixture(t), ui = await screen(f, '#jobs');
  const head = (hash, to) => {
    ui.ctx.location.hash = hash;
    ui.ctx.switchBoard(to);
    const html = ui.html();
    assert.match(html, new RegExp('<div class="room" data-mode="' + to + '">'));
    return html.slice(html.indexOf('<header'), html.indexOf('</header>'));
  };
  const links = (h) => [...h.matchAll(/<a href="(#[^"]*)"( aria-current="page")?><svg[\s\S]*?<\/svg><span>([^<]+)<\/span><\/a>/g)].map((m) => m[1] + ' ' + m[3] + (m[2] ? ' *' : ''));
  const jobs = head('#jobs', 'jobs');
  assert.deepEqual(links(jobs), ['#jobs 업무함 *', '#debate AI 토론방', '#compose 문서 제작', '#content 콘텐츠']);
  assert.match(jobs, /<nav class="ops-nav" aria-label="일감 메뉴">/);
  assert.equal([...jobs.matchAll(/aria-current="page"/g)].length, 1);
  assert.match(jobs, /class="nav active" data-action="jobs"[^>]*aria-current="true"/, '위 갈래는 갈래 표시만 한다');
  assert.deepEqual(links(head('#debate', 'debate')), ['#jobs 업무함', '#debate AI 토론방 *', '#compose 문서 제작', '#content 콘텐츠']);
  for (const [hash, action] of [['#office', 'office'], ['#results', 'results']]) {
    const h = head(hash, 'office');
    assert.doesNotMatch(h, /class="ops-nav"/, hash);
    assert.equal([...h.matchAll(/aria-current=/g)].length, 1, hash);
    assert.match(h, new RegExp('class="nav active" data-action="' + action + '"[^>]*aria-current="page"'), hash);
  }
  assert.equal(links(head('#operations', 'operations')).length, 6, '협업 운영에 있으면 여섯 화면이 아랫줄이다');
  // 화면을 옮길 때 시작한 읽기가 끝난 뒤에 마친다(시험이 끝나면 저장소가 닫힌다)
  await new Promise((r) => setTimeout(r, 300));
});

test('작업실 화면 · 한마디로 맡기면 계획이 펼쳐지고, 시작하면 일감 판에 카드로 올라와 누르면 내용이 나온다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  const page = () => ui.html().split('class="of-page')[1];
  assert.ok(page().indexOf('<form id="ask">') < page().indexOf('class="of-stage'), '한마디 창이 방 위에 있다');
  for (const [cls, spot] of [['of-board of-zone', 'board'], ['of-know', 'know'], ['of-done of-zone', 'done']])
    assert.match(page(), new RegExp('<section class="' + cls + '"[^>]*data-spot="' + spot + '"'), spot + ': 비서가 찾아올 수 있게 자리 이름이 있다');
  assert.match(part(page(), 'of-board'), /맡기면 여기에 놓입니다/);
  assert.match(part(page(), 'of-done'), /끝난 일이 여기에 놓입니다/);
  await ui.ask('sample', '0');
  assert.match(page(), /class="ask-plan"[^>]*>.*?일의 끝.*?aria-pressed="true">보고<.*?aria-pressed="true">바로 나누기<.*?data-value="start"/s, '보내기 전에 계획을 보여 준다');
  assert.equal((await f.api('/api/state')).jobs.length, 0, '시작을 누르기 전에는 아무것도 보내지 않는다');
  await ui.ask('start');
  await ui.settle(() => /class="of-item"/.test(page()));
  const { jobs, plans } = await f.api('/api/state');
  assert.equal(jobs.length + plans.filter((p) => p.status === 'pending').length, 1, '한 건만 맡겨진다');
  const id = jobs.length ? 'job-' + jobs[0].id : 'plan-' + plans[0].id;
  assert.match(part(page(), 'of-board'), new RegExp('data-value="thing" data-id="' + id + '" data-spot="' + id + '" aria-pressed="false">.*?토요일 강연 안내문 써 줘', 's'));
  assert.doesNotMatch(page(), /class="ask-plan"/, '맡긴 뒤에는 계획 카드를 접는다');
  await ui.click('thing', id);
  const card = page().split('class="of-card"')[1].split('</aside>')[0];
  assert.match(card, /토요일 강연 안내문 써 줘/);
  assert.match(card, new RegExp('<li aria-current="step">' + (jobs.length ? '하는 중' : '받음') + '</li>'), '어디까지 왔는지 알린다');
  assert.match(card, new RegExp('data-value="' + (jobs.length ? 'open' : 'jobs') + '"'));
  assert.match(part(page(), 'of-board'), new RegExp('data-id="' + id + '"[^>]*aria-pressed="true"'));
  await ui.click('thing', id);
  assert.doesNotMatch(page(), /class="of-card"/, '다시 누르면 닫힌다');
  assert.doesNotMatch(page(), / style="/, '꾸밈은 CSS로만 한다');
});

test('작업실 화면 · 결과물 메뉴로 오면 선반이 열려 있고, 닫으면 작업실로 돌아온다', async (t) => {
  const f = fixture(t), ui = await screen(f, '#results');
  assert.equal(ui.ctx.now().mode, 'office');
  assert.match(ui.html(), /class="nav active" data-action="results"[^>]*aria-current="page"/);
  assert.match(ui.html(), /<aside class="of-card" aria-label="결과물 선반">.*?끝난 일 0건/s);
  await ui.click('close');
  assert.equal(ui.ctx.location.hash, '#office');
  assert.doesNotMatch(ui.html(), /class="of-card"/);
  assert.match(ui.html(), /class="nav active" data-action="office"[^>]*aria-current="page"/);
});
