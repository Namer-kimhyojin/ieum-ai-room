// 한마디 창(ui/ask.js): 한 줄로 적으면 일의 끝(보고·게재·쌓기)과 협의부터 할지를 가려 계획을 보이고, 시작을 누르면 맡긴다.
// 예) ‘내년 행사 방향을 잡아 줘’ → 보고 · 협의부터 · 듀엣·닷츠가 의견 내기 → 피클이 정리해 알리기
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture } from './project-fixture.mjs';

const read = (name) => readFileSync(name, 'utf8').replaceAll('\r\n', '\n');
const names = { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const labels = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const workers = labels.slice(1);
const plain = (x) => JSON.parse(JSON.stringify(x));
const pure = () => {
  const ctx = { names, labels, workers };
  runInNewContext(read('shared/classify.js') + ';' + read('ui/office.js') + ';' + read('ui/ask.js') +
    ';this.end=askEnd;this.hard=askHard;this.plan=askPlan;this.send=askSend;this.done=askDone;this.suggest=suggestRoles;', ctx);
  return ctx;
};
// 방: 메인, 켜 둔 비서, 작업실에 들어와 있는 비서
const room = (ctx, more = {}) => ({ main: 'pickle', on: workers, here: ['duet', 'dots'], suggest: (t) => ctx.suggest(t, t), ...more });
const steps = (p) => [...p.steps].map((s) => (s.k ? names[s.k] : '알맞은 비서') + ' ' + s.does);

test('일의 끝 · 일은 한 종류이고, 적은 말에서 끝만 보고·게재·쌓기로 가린다', () => {
  const { end } = pure();
  const cases = [
    ['토요일 강연 안내문 써 줘', 'report'], ['참가자 명단 확인해 줘', 'report'], ['3월 운영 보고서 만들어 줘', 'report'], ['봄 행사 날짜를 의논해 줘', 'report'],
    ['인스타에 올릴 글 써 줘', 'post'], ['이번 주 소식 카드뉴스 만들어 줘', 'post'], ['봄 축제 홍보 글 써 줘', 'post'], ['인스타 글을 어떻게 쓸지 의논해 줘', 'post'],
    ['지원사업 자료를 조사해 쌓아 줘', 'pile'], ['탄소중립 정책을 지식으로 정리해 둬', 'pile'], ['옵시디언에 넣을 AI 동향을 모아 줘', 'pile'], ['‘지원사업’ 분야를 채워 줘', 'pile'],
  ];
  for (const [text, want] of cases) assert.equal(end(text), want, text);
});

test('협의 · 의논하자는 말이 있거나 방향·결정처럼 어려운 일만 협의부터 한다', () => {
  const { hard } = pure();
  const cases = [
    ['봄 행사 날짜를 의논해 줘', true], ['간식을 뭘로 할지 회의하자', true], ['이 계획에 대한 의견을 모아 줘', true],
    ['내년 사업 방향을 잡아 줘', true], ['두 안의 장단점을 비교해 줘', true], ['행사를 평일에 할지 주말에 할지 정해 줘', true], ['홍보 전략을 세워 줘', true],
    ['토요일 강연 안내문 써 줘', false], ['참가자 명단 확인해 줘', false], ['3월 운영 보고서 만들어 줘', false], ['봄 축제 홍보 글 써 줘', false], ['지원사업 자료를 조사해 쌓아 줘', false],
  ];
  for (const [text, want] of cases) assert.equal(hard(text), want, text);
});

test('계획 · 보고로 끝나는 쉬운 일은 적은 말에 맞는 비서가 하고 메인이 모아서 보고한다', () => {
  const ctx = pure(), p = ctx.plan('참가자 명단에 빠진 사람이 있는지 확인해 줘', room(ctx));
  assert.deepEqual([p.end, p.talk, p.doc], ['report', false, false]);
  assert.deepEqual([...p.who], ['dots']);
  assert.equal(p.lead, false);
  assert.deepEqual(steps(p), ['닷츠 맡은 일 하기', '피클 모아서 보고']);
  assert.deepEqual(plain(ctx.send(p, 'r-1')), { path: 'jobs', body: { title: p.title, source: p.text, roles: ['dots'], request_id: 'r-1', dispatch: true } });
});

test('계획 · 누가 할지 알 수 없는 일은 메인이 알맞은 비서를 고르게 맡긴다', () => {
  const ctx = pure(), p = ctx.plan('참가자 명단 확인해 줘', room(ctx, { main: 'duet', on: ['duet', 'muse'] }));
  assert.deepEqual([p.end, p.talk], ['report', false]);
  assert.equal(p.lead, true);
  assert.deepEqual([...p.who], []);
  assert.deepEqual(steps(p), ['듀엣 알맞은 비서 고르기', '알맞은 비서 맡은 일 하기', '듀엣 모아서 보고']);
  assert.deepEqual(plain(ctx.send(p, 'r-2')), { path: 'pickleplan', body: { action: 'create', request_id: 'r-2', title: '참가자 명단 확인해 줘', source: '참가자 명단 확인해 줘', roles: ['duet', 'muse'], roles_locked: false, dispatch: true } });
});

test('계획 · 쉬는 비서에게는 맡기지 않고, 켜 둔 비서가 없으면 까닭을 알린다', () => {
  const ctx = pure();
  const p = ctx.plan('참가자 명단 확인해 줘', room(ctx, { on: ['duet', 'muse'] }));
  assert.equal(p.lead, true, '닷츠가 쉬면 메인이 다른 비서를 고른다');
  assert.throws(() => ctx.plan('참가자 명단 확인해 줘', room(ctx, { on: [] })), /켜 둔 비서가 없습니다/);
  assert.throws(() => ctx.plan(' ', room(ctx)), /한 줄로 적어 주세요/);
});

test('계획 · 협의부터 하는 일은 작업실에 있는 비서가 의견을 내고 메인이 정리해 알린다', () => {
  const ctx = pure(), p = ctx.plan('봄 행사를 평일에 할지 주말에 할지 의논해 줘', room(ctx));
  assert.deepEqual([p.end, p.talk], ['report', true]);
  assert.deepEqual([...p.who], ['duet', 'dots']);
  assert.deepEqual(steps(p), ['듀엣 의견 내기', '닷츠 의견 내기', '피클 정리해 알리기']);
  const sent = plain(ctx.send(p, 'r-3'));
  assert.equal(sent.path, 'debate');
  assert.deepEqual([sent.body.action, sent.body.title, sent.body.participants, sent.body.parallel, sent.body.rounds, sent.body.request_id],
    ['create', p.title, ['pickle', 'duet', 'dots'], true, 2, 'r-3']);
  assert.deepEqual([...ctx.plan('회의하자', room(ctx, { here: [] })).who], workers);
  // 의논하자는 말이 없어도 어려운 일이면 협의부터 하고, 까닭을 적는다
  const hard = ctx.plan('내년 사업 방향을 잡아 줘', room(ctx));
  assert.equal(hard.talk, true);
  assert.match(hard.note, /어려운 일로 보여 협의부터 합니다/);
  assert.doesNotMatch(p.note, /어려운 일로 보여/, '의논하자고 적은 일에는 까닭을 달지 않는다');
  // 사용자가 ‘바로 나누기’로 바꾸면 협의 없이 맡긴다
  const now = ctx.plan('내년 사업 방향을 잡아 줘', room(ctx), { talk: false });
  assert.equal(now.talk, false);
  assert.equal(now.kind, 'job');
  assert.ok(['jobs', 'pickleplan'].includes(plain(ctx.send(now, 'r-3b')).path), '협의 없이 업무 길로 간다');
  // 쉬운 일도 ‘협의부터’로 바꿀 수 있다
  assert.equal(plain(ctx.send(ctx.plan('참가자 명단 확인해 줘', room(ctx), { talk: true }), 'r-3c')).path, 'debate');
  // 게재·쌓기로 끝나는 일을 협의부터 하면 협의만 열리므로 그 뒤에 다시 맡기라고 알린다
  const post = ctx.plan('인스타 글을 어떻게 쓸지 의논해 줘', room(ctx));
  assert.deepEqual([post.end, post.talk], ['post', true]);
  assert.equal(plain(ctx.send(post, 'r-3d')).path, 'debate');
  assert.match(post.note, /협의가 끝난 뒤 글 쓰기는 다시 맡겨 주세요/);
});

test('계획 · 보고서처럼 문서를 달라는 일은 자료 확인, 초안, 다듬기 차례로 하고 문서 파일로 보고한다', () => {
  const ctx = pure(), p = ctx.plan('3월 운영 보고서 만들어 줘', room(ctx));
  assert.deepEqual([p.end, p.talk, p.doc], ['report', false, true]);
  assert.deepEqual([...p.who], ['dots', 'duet', 'muse']);
  assert.deepEqual(steps(p), ['닷츠 자료 확인', '듀엣 초안 쓰기', '뮤즈 글 다듬기', '피클 문서로 묶어 보고']);
  const { path, body } = plain(ctx.send(p, 'r-4'));
  assert.equal(path, 'jobs');
  assert.deepEqual([body.workflow, body.order, body.delay_minutes, body.report], ['sequential', ['dots', 'duet', 'muse'], 120, { role: 'agent', format: 'docx' }]);
  assert.deepEqual(Object.keys(body.tasks), ['dots', 'duet', 'muse']);
  assert.equal(body.dispatch, undefined, '차례대로 하는 일은 이음이 차례마다 알린다');
  // 한 명만 남으면 차례가 없다
  const one = plain(ctx.send(ctx.plan('3월 운영 보고서 만들어 줘', room(ctx), { who: ['muse'] }), 'r-5')).body;
  assert.deepEqual([one.roles, one.workflow, one.order, one.dispatch], [['muse'], undefined, undefined, true]);
  // ‘한 장 보고’로 바꾸면 문서 파일 없이 보통 일로 간다
  const plainJob = ctx.plan('3월 운영 보고서 만들어 줘', room(ctx), { doc: false });
  assert.equal(plainJob.doc, false);
  assert.equal(plain(ctx.send(plainJob, 'r-5b')).body.report, undefined);
  // 보통 일도 ‘문서 파일’로 받을 수 있다
  assert.deepEqual(plain(ctx.send(ctx.plan('토요일 강연 안내문 써 줘', room(ctx), { doc: true }), 'r-5c')).body.report, { role: 'agent', format: 'docx' });
});

test('계획 · 게재로 끝나는 일은 올리라는 말이 없으면 초안만 만들고, 카드뉴스라고 적으면 카드뉴스로 맡긴다', () => {
  const ctx = pure(), p = ctx.plan('봄 축제 홍보 글 써 줘', room(ctx));
  assert.deepEqual([p.end, p.talk], ['post', false]);
  assert.equal(p.post, false);
  assert.match(p.note, /초안만 만듭니다/);
  assert.deepEqual(plain(ctx.send(p, 'r-6')), { path: 'content', body: { action: 'start', request_id: 'r-6', topic: '봄 축제 홍보 글 써 줘', draft: true } });
  const post = ctx.plan('이번 주 소식 카드뉴스 만들어서 인스타에 올려 줘', room(ctx));
  assert.deepEqual([post.post, post.cards], [true, 5]);
  assert.deepEqual(plain(ctx.send(post, 'r-7')).body, { action: 'start', request_id: 'r-7', topic: post.text, cards: 5 });
  assert.equal(ctx.plan('봄 축제 홍보 글 써 줘', room(ctx), { post: true }).post, true, '사용자가 게시까지로 바꿀 수 있다');
  // 끝을 게재로 직접 골라도 올리라는 말이 없으면 초안만이다(저절로 올라가지 않게)
  assert.equal(ctx.plan('토요일 강연 안내문 써 줘', room(ctx), { end: 'post' }).post, false);
});

test('계획 · 쌓기로 끝나는 일은 자료 찾기, 확인, 지식 노트 쓰기 차례로 하고 결과물로 남긴다', () => {
  const ctx = pure(), p = ctx.plan('지원사업 최신 동향을 조사해 쌓아 줘', room(ctx));
  assert.deepEqual([p.end, p.talk], ['pile', false]);
  assert.deepEqual([...p.who], ['gemini', 'dots', 'duet']);
  assert.deepEqual(steps(p), ['제미나이 자료 찾기', '닷츠 자료 확인', '듀엣 지식 노트 쓰기', '피클 확인해 알리기']);
  assert.match(p.note, /옵시디언 폴더를 연결해 두었으면 저절로 들어갑니다/);
  const { path, body } = plain(ctx.send(p, 'r-9'));
  assert.equal(path, 'jobs');
  assert.deepEqual([body.workflow, body.order, body.delay_minutes, body.report, body.dispatch], ['sequential', ['gemini', 'dots', 'duet'], 120, undefined, undefined]);
  assert.deepEqual(Object.keys(body.tasks), ['gemini', 'dots', 'duet']);
  assert.match(body.tasks.duet, /한 줄 요약.*핵심.*출처/);
  // 맡을 비서가 쉬면 남은 비서로, 아무도 없으면 켜 둔 첫 비서 혼자 한다
  assert.deepEqual([...ctx.plan('지원사업 자료를 쌓아 줘', room(ctx, { on: ['duet', 'muse'] })).who], ['duet']);
  const alone = ctx.plan('지원사업 자료를 쌓아 줘', room(ctx, { on: ['muse', 'grok'] }));
  assert.deepEqual([...alone.who], ['muse']);
  assert.deepEqual([plain(ctx.send(alone, 'r-9b')).body.workflow, plain(ctx.send(alone, 'r-9b')).body.dispatch], [undefined, true]);
});

test('계획 · 사용자가 끝과 비서를 바꾸면 그대로 따른다', () => {
  const ctx = pure();
  const p = ctx.plan('봄 축제 홍보 글 써 줘', room(ctx), { end: 'report', who: ['muse', 'grok'] });
  assert.deepEqual([p.end, p.talk], ['report', false]);
  assert.deepEqual([...p.who], ['muse', 'grok']);
  assert.deepEqual(plain(ctx.send(p, 'r-8')).body.roles, ['muse', 'grok']);
  assert.equal(ctx.plan('봄 축제 홍보 글 써 줘', room(ctx), { end: 'pile' }).end, 'pile');
  assert.equal(ctx.plan('봄 축제 홍보 글 써 줘', room(ctx), { end: '모르는 끝' }).end, 'post', '모르는 끝은 적은 말로 다시 가린다');
  assert.deepEqual([...ctx.plan('회의하자', room(ctx), { who: ['grok', 'nobody', 'duet'] }).who], ['duet', 'grok'], '모르는 이름은 빼고 늘 같은 순서로 둔다');
  assert.throws(() => ctx.plan('회의하자', room(ctx), { who: [] }), /함께 의논할 비서를 한 명 이상/);
  const long = ctx.plan('가'.repeat(300) + ' 확인해 줘', room(ctx));
  assert.equal([...long.title].length, 160, '제목은 160자까지');
  assert.equal([...long.text].length, 306);
});

test('알림 · 맡긴 뒤에는 끝에 맞는 말로 알린다', () => {
  const ctx = pure(), say = (text, pick) => ctx.done(ctx.plan(text, room(ctx), pick));
  assert.equal(say('참가자 명단에 빠진 사람이 있는지 확인해 줘'), '맡겼습니다. 닷츠가 일을 시작합니다.');
  assert.equal(say('내년 사업 방향을 잡아 줘'), '협의를 열었습니다. 듀엣·닷츠가 차례가 오면 의견을 냅니다.');
  assert.equal(say('3월 운영 보고서 만들어 줘'), '맡겼습니다. 닷츠부터 차례로 하고, 다 되면 문서로 받습니다.');
  assert.equal(say('봄 축제 홍보 글 써 줘'), '맡겼습니다. 다 되면 콘텐츠 화면의 초안에 남습니다.');
  assert.equal(say('지원사업 최신 동향을 조사해 쌓아 줘'), '맡겼습니다. 제미나이부터 차례로 하고, 다 되면 결과물에 쌓입니다.');
});

// 화면: 계획 카드. 글자만 보는 가짜 화면으로 그린다.
const screen = () => {
  const ctx = { names, labels, workers, h: (s) => String(s ?? ''), avatar: (k) => `<i data-k="${k}"></i>`, state: { role_off: [] }, drawn: 0,
    FormData: class { constructor(form) { this.form = form; } get(k) { return this.form[k]; } }, document: { activeElement: null } };
  ctx.render = () => { ctx.drawn++; };
  runInNewContext(read('shared/classify.js') + ';' + read('ui/office.js') + ';' + read('ui/ask.js') + ';this.ask=ask;', ctx);
  return ctx;
};
const pressed = (html, group) => {
  const part = html.split(`aria-label="${group}"`)[1]?.split('</div>')[0] || '';
  return [...part.matchAll(/aria-pressed="(true|false)">([^<]+)</g)].map((m) => m[2] + (m[1] === 'true' ? '●' : ''));
};

test('화면 · 계획 카드에는 일 종류 대신 일의 끝 세 갈래와 협의부터 할지가 보인다', async () => {
  const ctx = screen(), { ask } = ctx;
  ask.make({ text: '참가자 명단에 빠진 사람이 있는지 확인해 줘' });
  let html = ask.box();
  assert.doesNotMatch(html, /일 종류|>업무<|>의논<|>콘텐츠</, '종류 넷은 보이지 않는다');
  assert.deepEqual(pressed(html, '일의 끝'), ['보고●', '게재', '쌓기']);
  assert.deepEqual(pressed(html, '시작 방법'), ['바로 나누기●', '협의부터']);
  assert.deepEqual(pressed(html, '받는 모양'), ['한 장 보고●', '문서 파일']);
  // 끝을 쌓기로 바꾸면 차례가 바뀌고, 보고에만 있는 ‘받는 모양’은 사라진다
  await ask.click({ dataset: { value: 'end', id: 'pile' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '일의 끝'), ['보고', '게재', '쌓기●']);
  assert.deepEqual(pressed(html, '받는 모양'), []);
  assert.match(html, /지식 노트 쓰기/);
  // 협의부터로 바꾸면 의견 내기 차례가 보인다
  await ask.click({ dataset: { value: 'talk', id: 'yes' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '시작 방법'), ['바로 나누기', '협의부터●']);
  assert.match(html, /의견 내기/);
  // 게재에는 ‘어디까지’가 보인다
  await ask.click({ dataset: { value: 'end', id: 'post' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '어디까지'), ['초안만●', '게시까지']);
  assert.deepEqual(pressed(html, '시작 방법'), ['바로 나누기●', '협의부터'], '끝을 바꾸면 협의는 적은 말로 다시 가린다');
});

test('서버 · 한마디 창이 보내는 다섯 가지 글을 서버가 그대로 받는다', async (t) => {
  const ctx = pure(), f = fixture(t), r = room(ctx);
  const go = async (text, pick) => { const { path, body } = plain(ctx.send(ctx.plan(text, r, pick), 'ask-' + text.length + '-' + (pick ? 1 : 0))); return f.api('/api/' + path, body); };
  const job = await go('참가자 명단 확인해 줘');
  assert.ok(job.id > 0);
  const plan = await go('이것 좀 봐 줘', { who: [] });
  assert.ok(plan.id > 0 || plan.ok, JSON.stringify(plan));
  const talk = await go('내년 사업 방향을 잡아 줘');
  assert.ok(talk.id > 0);
  const doc = await go('3월 운영 보고서 만들어 줘');
  assert.ok(doc.id > 0);
  const pile = await go('지원사업 최신 동향을 조사해 쌓아 줘');
  assert.ok(pile.id > 0);
  const state = await f.api('/api/state');
  const made = state.jobs.find((j) => j.id === doc.id);
  assert.deepEqual(Object.keys(made.results).sort(), ['dots', 'duet', 'muse']);
  assert.equal(made.flow.active, 'dots', '첫 차례는 자료 확인이다');
  const piled = state.jobs.find((j) => j.id === pile.id);
  assert.deepEqual(Object.keys(piled.results).sort(), ['dots', 'duet', 'gemini']);
  assert.equal(piled.flow.active, 'gemini', '쌓기의 첫 차례는 자료 찾기다');
  assert.equal(state.plans.filter((p) => p.status === 'pending').length, 1);
});
