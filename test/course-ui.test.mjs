// 긴 일의 화면: 한마디 창의 협업 방식 제안(ui/ask.js), 긴 일 화면과 작업실의 ‘이어 가는 일’ 줄(ui/course.js). 실제 앱과 외부 주소는 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (name) => readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
const names = { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'], workers = labels.slice(1), plain = (x) => JSON.parse(JSON.stringify(x));
const study = { brief: { request: '지식 노트 규칙 (ieum_knowledge)\n…' } };
// 화면 하나를 통째로 흉내 낸다. answer(body)는 서버의 답
function screen({ jobs = [], courses = [], shelf = { kept: [] }, answer = () => ({ courses: [] }) } = {}) {
  const ctx = { names, labels, workers, h: (s) => String(s ?? '').replaceAll('<', '&lt;'), avatar: (k) => `<i data-k="${k}"></i>`, mode: 'course', pick: null, mobileDetail: false, sent: [], said: [], went: [], drawn: 0,
    state: { role_off: [], jobs, courses, shelf }, location: { pathname: '/room', hash: '#course' }, history: { replaceState: (a, b, to) => ctx.went.push(to) }, document: { activeElement: null, querySelector: () => null },
    crypto: globalThis.crypto, toast: (s) => ctx.said.push(s), load: async () => {}, switchBoard: (m) => { ctx.mode = m; }, mainRole: () => 'pickle', todoRow: (...x) => x.join('|'), pageHead: (a, b, c) => `<h1>${a}</h1>${b}${c}`,
    FormData: class { constructor(f) { this.f = f; } get(k) { return this.f[k]; } }, api: async (path, body) => { ctx.sent.push(plain({ path, ...body })); return answer(body); } };
  ctx.render = () => { ctx.drawn++; };
  runInNewContext(['shared/classify', 'shared/vault-note', 'shared/course-ways', 'ui/office', 'ui/ask', 'ui/course'].map((n) => read(n + '.js')).join(';') +
    ';this.ask=ask;this.course=course;this.ideas=courseIdeas;this.strip=courseStrip;this.hint=courseHint;this.plan=askPlan;this.send=askSend;this.done=askDone;this.sayOf=courseSay;', ctx);
  ctx.go = (value, id = '') => ctx.course.click({ dataset: { value, id: String(id) } });
  return ctx;
}
const room = (more = {}) => ({ main: 'pickle', on: workers, here: ['duet', 'dots'], suggest: () => [], ...more });
const posting = { rule: { channels: ['threads'], mode: 'auto', repeat: { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00' } }, accounts: [{ channel: 'threads', connected: true }] };
const one = (more = {}) => ({ id: 7, title: '안내서 만들기', axis: 'report', way: 'relay', aim: '안내서', repeat: { days: [1], time: '09:00' }, turns: 4, keep: true, status: 'on', problem: null, next_at: 1_800_230_400, done: 1, n: 1, next: '2장 쓰기', now: null, log: [{ n: 1, ok: true, brief: '1장을 씀', at: 1_799_985_600 }], ...more });

test('제안 · 꾸준한 일로 적으면 협업 방식·요일·회차를 골라 보이고, 그대로 보낸다', () => {
  const ctx = screen(), p = ctx.plan('매주 월·목 오후 2시 지원사업 소식을 조사해 쌓아 줘', room());
  assert.deepEqual([p.kind, p.end, p.talk, p.course.way, p.course.turns], ['course', 'pile', false, 'split', 8]);
  const { path, body } = plain(ctx.send(p, 'q-1'));
  assert.equal(path, 'course');
  assert.deepEqual([body.action, body.axis, body.way, body.repeat, body.turns, body.first], ['create', 'pile', 'split', { days: [1, 4], time: '14:00' }, 8, undefined]);
  assert.match(ctx.done(p), /1회차를 바로 맡겼고, 매주 월·목 14:00에 이어 갑니다/);
  const relay = ctx.plan('두 달 동안 매주 안내서를 한 장씩 써 줘', room());
  assert.deepEqual(plain(relay.steps), [{ k: 'duet', does: '초안 쓰기' }, { k: 'dots', does: '고쳐 완성하기' }]);
  assert.match(relay.way.map((x) => x.join(' ')).join(' '), /다음 할 일만 다음 회차에 넘깁니다/);
  assert.match(relay.way.at(-1)[1], /내가 넘긴 것만 지식 창고에/);
  assert.match(p.way.at(-1)[1], /지식 창고에 저절로 쌓입니다/);
  const picked = plain(ctx.send(ctx.plan('두 달 동안 매주 안내서를 한 장씩 써 줘', room(), { way: 'watch', days: [3], time: '10:30', turns: 12, first: 'slot', who: ['muse'] }), 'q-2')).body;
  assert.deepEqual([picked.way, picked.repeat, picked.turns, picked.first, picked.roles], ['watch', { days: [3], time: '10:30' }, 12, 'slot', ['muse']]);
  // 한 번에 끝나는 일은 전과 같고, 눌러서 바꿀 수 있다
  assert.equal(ctx.plan('토요일 강연 안내문 써 줘', room()).kind, 'job');
  assert.equal(ctx.plan('토요일 강연 안내문 써 줘', room(), { long: true }).kind, 'course');
  assert.equal(ctx.plan('매주 지원사업 소식을 쌓아 줘', room(), { long: false }).kind, 'pile');
});

test('제안 · 게재는 콘텐츠 설정을 따르고, 승인은 조이기만 하며, 정기 발행이 돌고 있으면 알린다', () => {
  const ctx = screen(), text = '매주 월·목 우리 일 이야기를 SNS에 10편 연재해 줘';
  const p = ctx.plan(text, room({ content: posting }));
  assert.deepEqual([p.course.way, p.course.turns, p.approve, p.block], ['series', 10, 'auto', '']);
  assert.match(p.note, /정기 발행도 매일 09:00에 따로/);
  assert.equal(plain(ctx.send(p, 'q-3')).body.review, undefined);
  assert.equal(plain(ctx.send(ctx.plan(text, room({ content: posting }), { approve: 'review' }), 'q-4')).body.review, true);
  assert.match(ctx.plan(text, room({ content: { rule: null, accounts: [] } })).block, /먼저 저장/);
  assert.equal(ctx.plan('매주 지식 창고에 쌓은 글로 SNS 글을 8편 연재해 줘', room({ content: posting }), { end: 'post' }).course.way, 'digest');
});

test('한마디 창 · 추천한 방식에 표시하고, 방식·요일·회차를 눌러 바꾸면 그대로 시작한다', async () => {
  const ctx = screen();
  ctx.mode = 'office';
  ctx.ask.make({ text: '두 달 동안 매주 안내서를 한 장씩 써 줘' });
  let html = ctx.ask.box();
  assert.match(html, /aria-label="얼마나".*?aria-pressed="false">한 번<.*?aria-pressed="true">꾸준히 이어서</s);
  assert.match(html, /aria-pressed="true">이어달리기 · 추천</);
  assert.match(html, /회차마다 비서 2명쯤 일합니다/);
  assert.doesNotMatch(html, /aria-label="시작 방법"|aria-label="기다리는 시간"|aria-label="메인"/, '긴 일에는 고를 것을 줄인다');
  const press = (value, id) => ctx.ask.click({ dataset: { value, id: String(id) } });
  await press('way', 'watch');
  await press('day', 3);
  await press('day', 1);
  await press('turns', 12);
  html = ctx.ask.box();
  assert.match(html, /aria-pressed="true">살펴보기</);
  assert.match(html, /매주 수 09:00 · 모두 12회/);
  await press('start', '');
  assert.deepEqual([ctx.sent.at(-1).path, ctx.sent.at(-1).way, ctx.sent.at(-1).repeat.days, ctx.sent.at(-1).turns], ['course', 'watch', [3], 12]);
});

test('긴 일 화면 · 세 축마다 하나씩 제안하고, 누르면 한마디 창에 계획이 펼쳐진다', async () => {
  const jobs = [{ id: 1, title: '지식 노트 · 지역 축제 지원 제도', final: '끝', ...study }, { id: 2, title: '강연 안내문', final: '끝', brief: {} }, { id: 3, title: '콘텐츠 · 빵', final: '끝', brief: {} }];
  const ctx = screen({ jobs, shelf: { kept: ['job-1', 'job-2'] } });
  await ctx.course.enter();
  const html = ctx.course.page(), ideas = plain(ctx.ideas({ jobs: [...jobs].reverse(), kept: 2, courses: [] }));
  assert.deepEqual(ideas.map((x) => [x.end, x.way.name]), [['pile', '깊이 파기'], ['post', '지식에서 꺼내 쓰기'], ['report', '이어달리기']]);
  assert.match(html, /매주 지역 축제 지원 제도 새 소식을 조사해 쌓아 줘/);
  assert.match(html, /매주 ‘강연 안내문’ 일을 이어서/);
  assert.match(html, /지식 창고의 글 2건을 꺼내 씁니다/);
  await ctx.go('idea', 1);
  assert.deepEqual([ctx.mode, ctx.went.at(-1)], ['office', '/room#office']);
  assert.match(ctx.ask.box(), /aria-pressed="true">지식에서 꺼내 쓰기 · 추천</);
});

test('긴 일 화면 · 지금 어디인지와 다음 할 일을 보이고, 부탁·쉬기·바꾸기·끝내기를 한다', async () => {
  let now = one();
  const ctx = screen({ answer: (b) => ({ courses: [now], daily: posting.rule.repeat }) });
  await ctx.course.enter();
  let html = ctx.course.page();
  for (const re of [/이어달리기 · 매주 월 09:00/, /2회차를 1월 1\d일/, /<b>다음 할 일<\/b>2장 쓰기/, /1\/4회/, /정기 발행이 매일 09:00에 따로/, /지난 회차 1건/]) assert.match(html, re);
  ctx.course.input({ id: 'co-tell-7', value: '그림도 넣어 줘' });
  assert.match(ctx.course.page(), /value="그림도 넣어 줘"/, '다시 그려도 적던 말이 남는다');
  await ctx.go('tell', 7);
  assert.deepEqual([ctx.sent.at(-1).action, ctx.sent.at(-1).text], ['tell', '그림도 넣어 줘']);
  await ctx.go('edit', 7);
  await ctx.go('day', 4);
  ctx.course.input({ id: 'co-turns', value: '9' });
  await ctx.go('save', 7);
  assert.deepEqual([ctx.sent.at(-1).action, ctx.sent.at(-1).repeat, ctx.sent.at(-1).turns], ['edit', { days: [1, 4], time: '09:00' }, 9]);
  const before = ctx.sent.length;
  await ctx.go('ask-end', 7);
  assert.equal(ctx.sent.length, before, '끝내기는 한 번 더 묻는다');
  assert.match(ctx.course.page(), /여기서 끝낼까요\? 쌓인 결과는 그대로 남습니다/);
  await ctx.go('finish', 7);
  assert.equal(ctx.sent.at(-1).action, 'finish');
  now = one({ now: { n: 2, job: 31, state: 'work', at: 1 } });
  await ctx.course.enter();
  html = ctx.course.page();
  assert.match(html, /2회차를 하고 있습니다/);
  assert.doesNotMatch(html, /지금 한 회차/, '하는 중에는 겹쳐 시작하지 못한다');
  await ctx.go('job', 31);
  assert.deepEqual([ctx.pick, ctx.mode], [31, 'jobs']);
  for (const [c, re] of [[{ status: 'hold', now: null }, /쉬고 있습니다/], [{ status: 'done', now: null, done: 4 }, /4회를 마쳤습니다/], [{ axis: 'post', now: { n: 2, state: 'review' } }, /내 승인을 기다립니다/]]) assert.match(ctx.sayOf(one(c)), re);
});

test('작업실 · 이어 가는 일이 있을 때만 한 줄로 보이고, 멈추면 지금 할 일에 올린다', () => {
  assert.equal(screen().strip(), '');
  const ctx = screen({ courses: [{ id: 7, title: '안내서 <만들기>', axis: 'report', status: 'hold', problem: '두 회차가 잇달아 끝나지 못해 쉬고 있습니다.', turns: 4, done: 1, n: null, next_at: null }] });
  assert.match(ctx.strip(), /안내서 &lt;만들기>.*쉬는 중.*1\/4회/s);
  assert.match(ctx.hint(), /긴 일이 멈춰 있습니다\|안내서 &lt;만들기>/);
});

test('제안 · 날짜가 박힌 한 번짜리 일은 이어 가자고 권하지 않고, 이미 이어 가는 축은 접어 둔다', async () => {
  const ctx = screen(), idea = (title) => plain(ctx.ideas({ jobs: [{ id: 1, title, final: '끝', brief: {} }] }))[2];
  for (const title of ['토요일 강연 안내문 써 줘', '3월 2일 행사 초대장', '1. 15. 회의 자료 정리']) assert.match(idea(title).text, /지원사업 공고에서 바뀐 것/, title);
  assert.match(idea('사업 안내서 정리').text, /매주 ‘사업 안내서 정리’ 일을 이어서/);
  const busy = screen({ answer: () => ({ courses: [one({ axis: 'pile', way: 'split' }), one({ id: 8, axis: 'post', way: 'series' })] }) });
  await busy.course.enter();
  const [first, rest] = busy.course.page().split('<details class="co-more">');
  assert.doesNotMatch(first, /지원사업 새 소식을 조사해/);
  assert.match(first, /지원사업 공고에서 바뀐 것/);
  assert.match(rest, /다른 제안 2건[\s\S]*지원사업 새 소식을 조사해/);
  await busy.go('idea', 1);
  assert.match(busy.ask.box(), /SNS에 8편 연재해 줘/, '접어 둔 제안도 제 번호로 열린다');
});

test('긴 일 화면 · 부탁 칸은 ‘부탁하기’를 누르거나 적어 둔 것이 있을 때만 펼친다', async () => {
  const ctx = screen({ answer: () => ({ courses: [one()] }) });
  await ctx.course.enter();
  assert.doesNotMatch(ctx.course.page(), /id="co-tell-7"/);
  await ctx.go('tell-open', 7);
  assert.match(ctx.course.page(), /id="co-tell-7"/);
  await ctx.go('tell-open', 7);
  assert.doesNotMatch(ctx.course.page(), /id="co-tell-7"/);
  const told = screen({ answer: () => ({ courses: [one({ tell: '표로 정리해 줘' })] }) });
  await told.course.enter();
  assert.match(told.course.page(), /value="표로 정리해 줘"/);
});

test('긴 일 화면 · 지난 회차에서 그 결과를 바로 연다', async () => {
  const log = [{ n: 2, ok: true, brief: '2장', at: 1, job: 32 }, { n: 1, ok: false, brief: '그만둠', at: 1, job: null }], opened = [];
  const ctx = screen({ answer: () => ({ courses: [one({ log })] }) });
  ctx.results = { click: (b) => opened.push([b.dataset.value, b.dataset.id]) };
  await ctx.course.enter();
  const html = ctx.course.page();
  assert.match(html, /<b>2회차<\/b>.*?data-value="result" data-id="32"[^>]*>결과 보기</s);
  assert.equal(html.match(/data-value="result"/g).length, 1, '결과가 없는 회차에는 단추가 없다');
  await ctx.go('result', 32);
  assert.deepEqual(opened, [['goto', '32']]);
});
