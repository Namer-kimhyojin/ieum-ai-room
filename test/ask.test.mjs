// 한마디 창(ui/ask.js): 한 줄로 적으면 일 종류를 가려 계획을 보이고, 시작을 누르면 그 종류의 길로 맡긴다.
// 예) ‘봄 행사 날짜를 의논해 줘’ → 의논 · 듀엣·닷츠가 의견 내기 → 피클이 정리해 알리기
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
    ';this.kind=askKind;this.plan=askPlan;this.send=askSend;this.suggest=suggestRoles;', ctx);
  return ctx;
};
// 방: 메인, 켜 둔 비서, 작업실에 들어와 있는 비서
const room = (ctx, more = {}) => ({ main: 'pickle', on: workers, here: ['duet', 'dots'], suggest: (t) => ctx.suggest(t, t), ...more });
const steps = (p) => [...p.steps].map((s) => (s.k ? names[s.k] : '알맞은 비서') + ' ' + s.does);

test('종류 가리기 · 적은 말에서 의논, 문서, 콘텐츠를 가리고 나머지는 업무다', () => {
  const { kind } = pure();
  const cases = [
    ['봄 행사 날짜를 의논해 줘', 'talk'], ['간식을 뭘로 할지 회의하자', 'talk'], ['이 계획에 대한 의견을 모아 줘', 'talk'],
    ['3월 운영 보고서 만들어 줘', 'doc'], ['봄 행사 계획서 써 줘', 'doc'], ['회의 내용을 문서로 정리해 줘', 'doc'],
    ['인스타에 올릴 글 써 줘', 'content'], ['이번 주 소식 카드뉴스 만들어 줘', 'content'], ['봄 축제 홍보 글 써 줘', 'content'],
    ['토요일 강연 안내문 써 줘', 'job'], ['참가자 명단 확인해 줘', 'job'], ['예산 합계 다시 계산해 줘', 'job'],
    ['인스타 글을 어떻게 쓸지 의논해 줘', 'talk'],
  ];
  for (const [text, want] of cases) assert.equal(kind(text), want, text);
});

test('계획 · 업무는 적은 말에 맞는 비서가 하고 메인이 모아서 보고한다', () => {
  const ctx = pure(), p = ctx.plan('참가자 명단에 빠진 사람이 있는지 확인해 줘', room(ctx));
  assert.equal(p.kind, 'job');
  assert.deepEqual([...p.who], ['dots']);
  assert.equal(p.lead, false);
  assert.deepEqual(steps(p), ['닷츠 맡은 일 하기', '피클 모아서 보고']);
  assert.deepEqual(plain(ctx.send(p, 'r-1')), { path: 'jobs', body: { title: p.title, source: p.text, roles: ['dots'], request_id: 'r-1', dispatch: true } });
});

test('계획 · 누가 할지 알 수 없는 업무는 메인이 알맞은 비서를 고르게 맡긴다', () => {
  const ctx = pure(), p = ctx.plan('참가자 명단 확인해 줘', room(ctx, { main: 'duet', on: ['duet', 'muse'] }));
  assert.equal(p.kind, 'job');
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

test('계획 · 의논은 작업실에 있는 비서가 함께하고, 없으면 켜 둔 비서 모두를 부른다', () => {
  const ctx = pure(), p = ctx.plan('봄 행사를 평일에 할지 주말에 할지 의논해 줘', room(ctx));
  assert.equal(p.kind, 'talk');
  assert.deepEqual([...p.who], ['duet', 'dots']);
  assert.deepEqual(steps(p), ['듀엣 의견 내기', '닷츠 의견 내기', '피클 정리해 알리기']);
  const sent = plain(ctx.send(p, 'r-3'));
  assert.equal(sent.path, 'debate');
  assert.deepEqual([sent.body.action, sent.body.title, sent.body.participants, sent.body.parallel, sent.body.rounds, sent.body.request_id],
    ['create', p.title, ['pickle', 'duet', 'dots'], true, 2, 'r-3']);
  assert.deepEqual([...ctx.plan('회의하자', room(ctx, { here: [] })).who], workers);
});

test('계획 · 문서는 자료 확인, 초안, 다듬기 차례로 하고 결과를 문서 파일로 받는다', () => {
  const ctx = pure(), p = ctx.plan('3월 운영 보고서 만들어 줘', room(ctx));
  assert.equal(p.kind, 'doc');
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
});

test('계획 · 콘텐츠는 올리라는 말이 없으면 초안만 만들고, 카드뉴스라고 적으면 카드뉴스로 맡긴다', () => {
  const ctx = pure(), p = ctx.plan('봄 축제 홍보 글 써 줘', room(ctx));
  assert.equal(p.kind, 'content');
  assert.equal(p.post, false);
  assert.match(p.note, /초안만 만듭니다/);
  assert.deepEqual(plain(ctx.send(p, 'r-6')), { path: 'content', body: { action: 'start', request_id: 'r-6', topic: '봄 축제 홍보 글 써 줘', draft: true } });
  const post = ctx.plan('이번 주 소식 카드뉴스 만들어서 인스타에 올려 줘', room(ctx));
  assert.deepEqual([post.post, post.cards], [true, 5]);
  assert.deepEqual(plain(ctx.send(post, 'r-7')).body, { action: 'start', request_id: 'r-7', topic: post.text, cards: 5 });
  assert.equal(ctx.plan('봄 축제 홍보 글 써 줘', room(ctx), { post: true }).post, true, '사용자가 게시까지로 바꿀 수 있다');
});

test('계획 · 사용자가 종류와 비서를 바꾸면 그대로 따른다', () => {
  const ctx = pure();
  const p = ctx.plan('봄 축제 홍보 글 써 줘', room(ctx), { kind: 'job', who: ['muse', 'grok'] });
  assert.equal(p.kind, 'job');
  assert.deepEqual([...p.who], ['muse', 'grok']);
  assert.deepEqual(plain(ctx.send(p, 'r-8')).body.roles, ['muse', 'grok']);
  assert.deepEqual([...ctx.plan('회의하자', room(ctx), { who: ['grok', 'nobody', 'duet'] }).who], ['duet', 'grok'], '모르는 이름은 빼고 늘 같은 순서로 둔다');
  assert.throws(() => ctx.plan('회의하자', room(ctx), { who: [] }), /함께 의논할 비서를 한 명 이상/);
  const long = ctx.plan('가'.repeat(300) + ' 확인해 줘', room(ctx));
  assert.equal([...long.title].length, 160, '제목은 160자까지');
  assert.equal([...long.text].length, 306);
});

test('서버 · 한마디 창이 보내는 네 가지 글을 서버가 그대로 받는다', async (t) => {
  const ctx = pure(), f = fixture(t), r = room(ctx);
  const go = async (text, pick) => { const { path, body } = plain(ctx.send(ctx.plan(text, r, pick), 'ask-' + text.length + '-' + (pick ? 1 : 0))); return f.api('/api/' + path, body); };
  const job = await go('참가자 명단 확인해 줘');
  assert.ok(job.id > 0);
  const plan = await go('이것 좀 봐 줘', { who: [] });
  assert.ok(plan.id > 0 || plan.ok, JSON.stringify(plan));
  const talk = await go('봄 행사 날짜를 의논해 줘');
  assert.ok(talk.id > 0);
  const doc = await go('3월 운영 보고서 만들어 줘');
  assert.ok(doc.id > 0);
  const state = await f.api('/api/state');
  const made = state.jobs.find((j) => j.id === doc.id);
  assert.deepEqual(Object.keys(made.results).sort(), ['dots', 'duet', 'muse']);
  assert.equal(made.flow.active, 'dots', '첫 차례는 자료 확인이다');
  assert.equal(state.plans.filter((p) => p.status === 'pending').length, 1);
});
