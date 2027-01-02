// 한마디 창(ui/ask.js): 한 줄로 적으면 일의 끝(보고·게재·쌓기)과 의논부터 할지를 가려 계획을 보이고, 시작을 누르면 맡긴다.
// 예) ‘내년 행사 방향을 잡아 줘’ → 보고 · 의논부터 · 듀엣·닷츠가 의견 내기 → 피클이 정리해 알리기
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
  runInNewContext(read('shared/classify.js') + ';' + read('shared/vault-note.js') + ';' + read('shared/course-ways.js') + ';' + read('ui/office.js') + ';' + read('ui/ask.js') +
    ';this.end=askEnd;this.hard=askHard;this.plan=askPlan;this.send=askSend;this.done=askDone;this.facts=askFacts;this.suggest=suggestRoles;', ctx);
  // 대부분의 시험은 ‘적은 말 그대로’ 보내는 길을 본다. 지시서를 쓰는 길은 아래 ‘지시서’ 시험에서 본다
  ctx.full = ctx.plan;
  ctx.plan = (t, r, pick = {}) => ctx.full(t, r, { refine: false, ...pick });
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

test('의논 · 의논하자는 말이 있거나 방향·결정처럼 어려운 일만 의논부터 한다', () => {
  const { hard } = pure();
  const cases = [
    ['봄 행사 날짜를 의논해 줘', true], ['간식을 뭘로 할지 회의하자', true], ['이 계획에 대한 의견을 모아 줘', true],
    ['내년 사업 방향을 잡아 줘', true], ['두 안의 장단점을 비교해 줘', true], ['행사를 평일에 할지 주말에 할지 정해 줘', true], ['홍보 전략을 세워 줘', true],
    ['토요일 강연 안내문 써 줘', false], ['참가자 명단 확인해 줘', false], ['3월 운영 보고서 만들어 줘', false], ['봄 축제 홍보 글 써 줘', false], ['지원사업 자료를 조사해 쌓아 줘', false],
    // 문서나 표를 만들어 달라는 일은 ‘전략·방향’이 들어 있어도 의논으로 돌리지 않는다
    ['마케팅 전략 보고서 써 줘', false], ['사업 추진 방향을 문서로 정리해 줘', false], ['두 안의 장단점 비교표 만들어 줘', false], ['전략 보고서를 어떻게 쓸지 의논해 줘', true],
  ];
  for (const [text, want] of cases) assert.equal(hard(text), want, text);
});

test('계획 · 보고로 끝나는 일은 메인이 일을 나누고 비서마다 할 일을 적어 맡긴다(예전 ‘피클에게 맡기기’와 같은 길)', () => {
  const ctx = pure(), p = ctx.plan('참가자 명단에 빠진 사람이 있는지 확인해 줘', room(ctx));
  assert.deepEqual([p.end, p.talk, p.doc], ['report', false, false]);
  assert.deepEqual([...p.who], [], '고르지 않으면 메인이 고른다');
  assert.equal(p.lead, true);
  assert.deepEqual(steps(p), ['피클 알맞은 비서 고르기', '알맞은 비서 맡은 일 하기', '피클 모아서 보고']);
  assert.match(p.note, /피클이 일을 나누고 비서마다 할 일을 적어 맡깁니다/);
  assert.match(p.note, /바로 맡기려면 ‘함께할 비서’에서 고르세요\(예: 닷츠\)/, '적은 말에 맞는 비서를 귀띔한다');
  assert.deepEqual(plain(ctx.send(p, 'r-1')), { path: 'pickleplan', body: { action: 'create', request_id: 'r-1', title: p.title, source: p.text, roles: workers, roles_locked: false, dispatch: true } });
  // 비서를 직접 고르면 메인을 거치지 않고 바로 맡긴다
  const fast = ctx.plan('참가자 명단에 빠진 사람이 있는지 확인해 줘', room(ctx), { who: ['dots'] });
  assert.equal(fast.lead, false);
  assert.deepEqual(steps(fast), ['닷츠 맡은 일 하기', '피클 모아서 보고']);
  assert.deepEqual(plain(ctx.send(fast, 'r-1b')), { path: 'jobs', body: { title: fast.title, source: fast.text, roles: ['dots'], request_id: 'r-1b', dispatch: true } });
  // 고른 비서를 모두 풀면 다시 메인이 고른다
  assert.equal(ctx.plan('참가자 명단에 빠진 사람이 있는지 확인해 줘', room(ctx), { who: [] }).lead, true);
});

test('지시서 · 맡기면 비서 하나가 먼저 자세한 지시서를 쓰고, 담당을 고르지 않았으면 담당까지 정한다', () => {
  const ctx = pure(), text = '참가자 명단에 빠진 사람이 있는지 확인해 줘', p = ctx.full(text, room(ctx));
  assert.deepEqual(steps(p), ['알맞은 비서 지시서 쓰고 담당 정하기', '알맞은 비서 맡은 일 하기', '피클 모아서 보고']);
  const sent = plain(ctx.send(p, 'r-1'));
  assert.equal(sent.path, 'pickleplan');
  assert.equal(sent.body.refine, true);
  assert.equal(p.way[0][0], '지시서');
  assert.ok(!p.way.some(([k]) => k === '메인'), '메인이 나누기를 기다리지 않는다');
  assert.match(ctx.done(p), /지시서/);
  assert.ok(plain(ctx.facts(p)).some(([k, v]) => k === '지시서' && v === '자세히 바꿔서'));
  const mine = ctx.full(text, room(ctx), { who: ['dots'] });
  assert.deepEqual(steps(mine), ['알맞은 비서 지시서 쓰기', '닷츠 맡은 일 하기', '피클 모아서 보고']);
  assert.deepEqual([plain(ctx.send(mine, 'r-2')).path, plain(ctx.send(mine, 'r-2')).body.refine], ['jobs', true]);
  const wide = ctx.full('다른 지역 축제 사례를 조사해 줘', room(ctx));
  assert.deepEqual(steps(wide).slice(0, 2), ['알맞은 비서 지시서 쓰기', '듀엣 겹치지 않게 나누기']);
  assert.equal(steps(ctx.full('3월 운영 보고서 만들어 줘', room(ctx)))[0], '알맞은 비서 지시서 쓰기');
  assert.equal(steps(ctx.full('지원사업 자료를 조사해 쌓아 줘', room(ctx)))[0], '알맞은 비서 지시서 쓰고 담당 정하기');
});
test('지시서 · 의논과 게재, 들어와 있는 비서가 없을 때와 내가 끈 때는 쓰지 않는다', () => {
  const ctx = pure();
  for (const p of [ctx.full('봄 행사 날짜를 의논해 줘', room(ctx)), ctx.full('인스타에 올릴 글 써 줘', room(ctx)), ctx.full('명단 확인해 줘', room(ctx, { here: ['muse'] })), ctx.full('명단 확인해 줘', room(ctx), { refine: false })]) {
    assert.equal(p.refine, false);
    assert.equal(plain(ctx.send(p, 'r-3')).body.refine, undefined);
  }
});
test('여럿이 나눠 하기 · 넓게 찾아야 하는 일은 한 비서가 이끌어 나누고, 아니면 전처럼 메인이 나눈다', () => {
  const ctx = pure(), wide = '다른 지역 축제 사례를 조사해 줘', p = ctx.plan(wide, room(ctx));
  assert.deepEqual([p.kind, p.share, p.shareable, p.leader], ['job', true, true, 'duet']);
  assert.deepEqual(steps(p), ['듀엣 겹치지 않게 나누기', '알맞은 비서 하나씩 맡아 동시에 하기', '듀엣 하나로 합치기', '피클 보고']);
  assert.deepEqual(plain(ctx.send(p, 's-1')), { path: 'jobs', body: { title: wide, source: wide, roles: ['duet'], workflow: 'sequential', share: true, request_id: 's-1' } });
  assert.match(ctx.done(p), /듀엣이 일을 나누면/);
  assert.ok(p.way.some(([k, v]) => k === '사용량' && /더 듭니다/.test(v)), '사용량이 더 든다고 미리 알린다');
  // 바꿀 수 있다: 바로 나누기로 바꾸기, 좁은 일도 나눠 하기로 바꾸기, 함께할 비서 고르기
  assert.equal(ctx.plan(wide, room(ctx), { share: false }).lead, true);
  assert.equal(ctx.plan('참가자 명단 확인해 줘', room(ctx)).share, false);
  const some = ctx.plan('참가자 명단 확인해 줘', room(ctx), { share: true, who: ['gemini', 'dots'] });
  assert.deepEqual([some.leader, plain(ctx.send(some, 's-2')).body.share], ['dots', { crew: ['dots', 'gemini'] }]);
  // 들어와 있는 비서가 없으면 나눌 사람이 없으므로 권하지 않는다
  assert.equal(ctx.plan(wide, room(ctx, { here: [] })).shareable, false);
  const pile = ctx.plan('지원사업 자료를 조사해 쌓아 줘', room(ctx), { share: true }), sent = plain(ctx.send(pile, 's-3'));
  assert.deepEqual([sent.path, sent.body.roles, /^지식 노트 · /.test(sent.body.title), !!sent.body.directive], ['jobs', ['duet'], true, true]);
});

test('계획 · 자세한 내용을 덧붙이면 맡기는 글에 함께 간다', () => {
  const ctx = pure(), more = '대상은 지역 소상공인\n분량은 한 쪽';
  const job = ctx.plan('토요일 강연 안내문 써 줘', room(ctx), { more });
  assert.equal(job.more, more);
  assert.equal(plain(ctx.send(job, 'm-1')).body.source, '토요일 강연 안내문 써 줘\n\n자세한 내용:\n' + more);
  const doc = ctx.plan('3월 운영 보고서 만들어 줘', room(ctx), { more });
  assert.match(plain(ctx.send(doc, 'm-2')).body.source, /자세한 내용:\n대상은 지역 소상공인/);
  const talk = ctx.plan('내년 사업 방향을 잡아 줘', room(ctx), { more });
  assert.match(plain(ctx.send(talk, 'm-3')).body.goal, /대상은 지역 소상공인/);
  const pile = ctx.plan('지원사업 자료를 조사해 쌓아 줘', room(ctx), { more });
  assert.match(plain(ctx.send(pile, 'm-4')).body.source, /꼭 다룰 것:\n대상은 지역 소상공인/);
  assert.equal([...ctx.plan('안내문 써 줘', room(ctx), { more: '가'.repeat(2500) }).more].length, 2000, '2,000자까지');
  assert.equal(plain(ctx.send(ctx.plan('안내문 써 줘', room(ctx), { more: '  ' }), 'm-5')).body.source, '안내문 써 줘', '비워 두면 붙이지 않는다');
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

test('계획 · 의논부터 하는 일은 작업실에 있는 비서가 의견을 내고 메인이 정리해 알린다', () => {
  const ctx = pure(), p = ctx.plan('봄 행사를 평일에 할지 주말에 할지 의논해 줘', room(ctx));
  assert.deepEqual([p.end, p.talk], ['report', true]);
  assert.deepEqual([...p.who], ['duet', 'dots']);
  assert.deepEqual(steps(p), ['듀엣 의견 내기', '닷츠 의견 내기', '피클 정리해 알리기']);
  const sent = plain(ctx.send(p, 'r-3'));
  assert.equal(sent.path, 'debate');
  assert.deepEqual([sent.body.action, sent.body.title, sent.body.participants, sent.body.parallel, sent.body.rounds, sent.body.request_id],
    ['create', p.title, ['pickle', 'duet', 'dots'], true, 2, 'r-3']);
  assert.deepEqual([...ctx.plan('회의하자', room(ctx, { here: [] })).who], workers);
  // 의논하자는 말이 없어도 어려운 일이면 의논부터 하고, 까닭을 적는다
  const hard = ctx.plan('내년 사업 방향을 잡아 줘', room(ctx));
  assert.equal(hard.talk, true);
  assert.match(hard.note, /어려운 일로 보여 의논부터 합니다/);
  assert.doesNotMatch(p.note, /어려운 일로 보여/, '의논하자고 적은 일에는 까닭을 달지 않는다');
  // 사용자가 ‘바로 나누기’로 바꾸면 의논 없이 맡긴다
  const now = ctx.plan('내년 사업 방향을 잡아 줘', room(ctx), { talk: false });
  assert.equal(now.talk, false);
  assert.equal(now.kind, 'job');
  assert.ok(['jobs', 'pickleplan'].includes(plain(ctx.send(now, 'r-3b')).path), '의논 없이 업무 길로 간다');
  // 쉬운 일도 ‘의논부터’로 바꿀 수 있다
  assert.equal(plain(ctx.send(ctx.plan('참가자 명단 확인해 줘', room(ctx), { talk: true }), 'r-3c')).path, 'debate');
  // 게재·쌓기로 끝나는 일을 의논부터 하면 의논만 열리므로 그 뒤에 다시 맡기라고 알린다
  const post = ctx.plan('인스타 글을 어떻게 쓸지 의논해 줘', room(ctx));
  assert.deepEqual([post.end, post.talk], ['post', true]);
  assert.equal(plain(ctx.send(post, 'r-3d')).path, 'debate');
  assert.match(post.note, /의논이 끝난 뒤 글 쓰기는 다시 맡겨 주세요/);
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

test('계획 · 쌓기로 끝나는 일은 지식 노트로 맡긴다(메인이 영역을 나누고 비서마다 글을 하나씩 쓴다)', () => {
  const ctx = pure(), p = ctx.plan('지원사업 최신 동향을 조사해 쌓아 줘', room(ctx));
  assert.deepEqual([p.end, p.talk, p.kind], ['pile', false, 'pile']);
  assert.deepEqual([...p.who], []);
  assert.deepEqual(steps(p), ['피클 조사할 영역 나누기', '알맞은 비서 맡은 영역을 조사해 글 쓰기', '피클 확인해 알리기']);
  assert.match(p.note, /지식 노트는 다 쓰면 지식 창고에 저절로 들어가고, 연결해 둔 옵시디언 폴더에도 들어갑니다/, '쌓기만은 넘기지 않아도 들어간다(서버의 실제 동작)');
  assert.doesNotMatch(p.note, /결과물 선반/);
  const { path, body } = plain(ctx.send(p, 'r-9'));
  assert.equal(path, 'pickleplan');
  assert.deepEqual([body.action, body.request_id, body.title, body.source], ['create', 'r-9', '지식 노트 · 지원사업 최신 동향을 조사해 쌓아 줘', '주제: 지원사업 최신 동향을 조사해 쌓아 줘']);
  assert.deepEqual([body.roles, body.roles_locked, body.workflow, body.dispatch], [workers, false, 'parallel', true]);
  assert.match(body.directive, /^지식 노트 규칙 \(ieum_knowledge\)/, '이 규칙이 붙어야 ‘지식 노트 받기’와 꼬리표·분야가 생긴다');
  assert.match(body.directive, /출처\(주소와 발행일\)/);
  // 비서를 고르면 그 비서들만 영역을 나눠 맡는다
  const two = ctx.plan('지원사업 자료를 쌓아 줘', room(ctx), { who: ['gemini', 'dots'] });
  assert.deepEqual(steps(two), ['피클 조사할 영역 나누기', '닷츠 맡은 영역을 조사해 글 쓰기', '제미나이 맡은 영역을 조사해 글 쓰기', '피클 확인해 알리기']);
  assert.deepEqual([plain(ctx.send(two, 'r-9b')).body.roles, plain(ctx.send(two, 'r-9b')).body.roles_locked], [['dots', 'gemini'], true]);
  assert.equal([...plain(ctx.send(ctx.plan('가'.repeat(200) + ' 쌓아 줘', room(ctx)), 'r-9c')).body.title].length, 120, '제목은 120자까지');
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
  assert.equal(say('참가자 명단에 빠진 사람이 있는지 확인해 줘'), '맡겼습니다. 피클이 알맞은 비서에게 나눠 맡깁니다.');
  assert.equal(say('참가자 명단에 빠진 사람이 있는지 확인해 줘', { who: ['dots'] }), '맡겼습니다. 닷츠가 일을 시작합니다.');
  assert.equal(say('내년 사업 방향을 잡아 줘'), '의논을 열었습니다. 듀엣·닷츠가 차례가 오면 의견을 냅니다.');
  assert.equal(say('3월 운영 보고서 만들어 줘'), '맡겼습니다. 닷츠부터 차례로 하고, 다 되면 문서로 받습니다.');
  assert.equal(say('봄 축제 홍보 글 써 줘'), '맡겼습니다. 다 되면 콘텐츠 화면의 초안에 남습니다.');
  assert.equal(say('지원사업 최신 동향을 조사해 쌓아 줘'), '맡겼습니다. 피클이 조사할 영역을 나눠 맡기고, 다 쓰면 지식 창고에 저절로 쌓입니다.');
});

// 화면: 계획 카드. 글자만 보는 가짜 화면으로 그린다.
// 진행 방식 한 장: 메인·역할·답이 없을 때·보고(누가 어떤 모양으로)·게재(어디에 언제 승인 여부)를 계획 카드에 함께 적는다
const way = (p) => Object.fromEntries(plain(p.way));
test('진행 방식 · 보고로 끝나는 일은 누가 나누고, 답이 없으면 어떻게 하고, 누가 보고하는지 한 장에 적는다', () => {
  const ctx = pure(), text = '참가자 명단에 빠진 사람이 있는지 확인해 줘', p = ctx.plan(text, room(ctx)), w = way(p);
  assert.deepEqual(Object.keys(w), ['메인', '역할', '답이 없으면', '보고']);
  assert.match(w['메인'], /피클이 일을 나누고 늦으면 챙깁니다\. 피클이 1시간 안에 나누지 않으면 이음이 대신 나눕니다/);
  assert.match(w['역할'], /피클이 알맞은 비서를 고르고 비서마다 할 일을 적어 맡깁니다/);
  assert.match(w['답이 없으면'], /2시간 뒤 다시 부르고 30분 뒤 한 번 더 부릅니다\. 그래도 없으면 다른 비서에게 넘깁니다/);
  assert.match(w['보고'], /피클이 결과를 모아 한 장으로 보고합니다/);
  assert.equal(p.wait, 120);
  assert.equal(plain(ctx.send(p, 'w-1')).body.delay_minutes, undefined, '2시간은 기본값이라 따로 보내지 않는다');
  // 기다리는 시간을 바꾸면 안내와 보내는 값이 함께 바뀐다
  const quick = ctx.plan(text, room(ctx), { wait: 30 });
  assert.match(way(quick)['답이 없으면'], /^30분 뒤 다시 부르고/);
  assert.equal(plain(ctx.send(quick, 'w-2')).body.delay_minutes, 30);
  assert.equal(ctx.plan(text, room(ctx), { wait: 7 }).wait, 120, '고를 수 없는 값은 기본값으로 둔다');
  // 자세히 맡기기와 같은 네 가지(30분 · 2시간 · 6시간 · 하루)에서 고른다
  const half = ctx.plan(text, room(ctx), { wait: 360 });
  assert.match(way(half)['답이 없으면'], /^6시간 뒤 다시 부르고/);
  assert.equal(plain(ctx.send(half, 'w-2b')).body.delay_minutes, 360);
  // 비서를 직접 고르면 메인을 거치지 않고, 넘기기 전에 나에게 묻는다
  const fast = ctx.plan(text, room(ctx), { who: ['dots'], wait: 1440 }), f = way(fast);
  assert.match(f['메인'], /피클을 거치지 않고 바로 맡깁니다\. 마지막 보고만 피클이 합니다/);
  assert.match(f['역할'], /고른 비서\(닷츠\)에게 같은 일을 맡깁니다/);
  assert.match(f['답이 없으면'], /^하루 뒤 다시 부르고 30분 뒤 한 번 더 부릅니다\. 그래도 없으면 내가 고른 비서라 넘기기 전에 나에게 묻습니다/);
  assert.equal(plain(ctx.send(fast, 'w-3')).body.delay_minutes, 1440);
  // 메인이 바뀌어 있으면 그 이름으로 적는다
  assert.match(way(ctx.plan(text, room(ctx, { main: 'duet' })))['메인'], /^듀엣이 일을 나누고/);
});

test('진행 방식 · 문서로 받는 일은 누가 어떤 모양으로 묶는지 적고, 모양을 바꾸면 그대로 보낸다', () => {
  const ctx = pure(), p = ctx.plan('3월 운영 보고서 만들어 줘', room(ctx)), w = way(p);
  assert.equal(p.form, 'docx');
  assert.match(w['역할'], /닷츠 자료 확인 → 듀엣 초안 쓰기 → 뮤즈 글 다듬기/);
  assert.match(w['답이 없으면'], /한 단계에 2시간까지 기다린 뒤 다시 부르고/);
  assert.match(w['보고'], /결과 문서 담당 비서가 워드 문서로 묶고 피클이 보고합니다\. 피클이 2시간 안에 보고하지 않으면 그 문서로 이음이 마감합니다/);
  const web = ctx.plan('3월 운영 보고서 만들어 줘', room(ctx), { form: 'html', wait: 30 });
  assert.match(way(web)['보고'], /웹 문서로 묶고/);
  const { body } = plain(ctx.send(web, 'w-4'));
  assert.deepEqual([body.report, body.delay_minutes], [{ role: 'agent', format: 'html' }, 30]);
  assert.equal(ctx.plan('3월 운영 보고서 만들어 줘', room(ctx), { form: 'pptx' }).form, 'docx', '서버가 받지 않는 모양은 고를 수 없다');
  assert.equal(ctx.plan('참가자 명단 확인해 줘', room(ctx)).form, null);
});

test('진행 방식 · 의논과 쌓기도 메인과 역할을 적는다', () => {
  const ctx = pure(), talk = way(ctx.plan('내년 사업 방향을 잡아 줘', room(ctx))), pile = ctx.plan('지원사업 자료를 조사해 쌓아 줘', room(ctx), { wait: 30 });
  assert.match(talk['메인'], /피클이 의견을 정리해 알립니다/);
  assert.match(talk['역할'], /듀엣·닷츠가 같은 자격으로 두 번씩 의견을 냅니다/);
  assert.equal(talk['답이 없으면'], undefined, '의논은 차례가 오면 의견을 낸다. 기다리는 시간을 고르지 않는다');
  assert.match(way(pile)['역할'], /피클이 조사할 영역을 나누고 비서마다 글을 하나씩 씁니다/);
  assert.match(way(pile)['보고'], /넘기지 않아도 지식 창고에 글로 들어갑니다/);
  assert.equal(plain(ctx.send(pile, 'w-5')).body.delay_minutes, 30);
});

// 콘텐츠 설정(올릴 곳·승인·정기 발행)과 연결된 계정. 콘텐츠 화면이 읽어 오는 것과 같은 모양이다
const contentRoom = (more = {}) => ({ rule: { channels: ['instagram', 'threads'], mode: 'auto', repeat: { days: [1, 4], time: '09:00', lead: 24 } },
  accounts: [{ channel: 'instagram', name: '인스타그램', connected: true }, { channel: 'threads', name: '쓰레드', connected: true }, { channel: 'facebook', name: '페이스북', connected: false }], ...more });
test('진행 방식 · 게재는 누가 올리는지, 어디에 언제 올리는지, 승인을 받는지, 정기 발행이 켜져 있는지 적는다', () => {
  const ctx = pure(), text = '봄 축제 홍보 글 써서 올려 줘', r = room(ctx, { content: contentRoom() }), p = ctx.plan(text, r), w = way(p);
  assert.equal(p.post, true);
  assert.deepEqual(plain(p.steps.map((x) => x.does)), ['주제와 사실', '글과 그림', '올리기']);
  assert.match(w['역할'], /한 비서가 주제와 사실을 정하고, 다른 한 비서가 글과 그림을 함께 만듭니다/);
  assert.match(w['답이 없으면'], /15분 안에 열지 않은/);
  assert.match(w['올리는 이'], /이음이 연결해 둔 내 계정으로 직접 올립니다\. 비서는 글과 사진만 만듭니다/);
  assert.match(w['정기 발행'], /매주 월·목 09:00에 저절로 한 건씩 만듭니다/);
  assert.deepEqual([[...p.places], [...p.to], p.approve, p.at], [['instagram', 'threads'], ['instagram', 'threads'], 'auto', null]);
  assert.deepEqual(plain(ctx.send(p, 'c-1')).body, { action: 'start', request_id: 'c-1', topic: text }, '바꾸지 않으면 저장해 둔 설정대로 간다');
  // 올릴 곳·시각·승인을 이 글만 바꾼다
  const at = 1900000000, one = ctx.plan(text, r, { to: ['threads'], at, approve: 'review' });
  assert.deepEqual([[...one.to], one.approve, one.at], [['threads'], 'review', at]);
  assert.deepEqual(plain(ctx.send(one, 'c-2')).body, { action: 'start', request_id: 'c-2', topic: text, channels: ['threads'], publish_at: at, mode: 'review' });
  // 승인 없이 올리기는 콘텐츠 설정에서만 켠다. 설정이 ‘내 승인 뒤’면 이 글만 풀 수 없다
  const strict = ctx.plan(text, room(ctx, { content: contentRoom({ rule: { channels: ['instagram', 'threads'], mode: 'review', repeat: null } }) }), { approve: 'auto' });
  assert.deepEqual([strict.approve, strict.loose, plain(strict.sent)], ['review', false, {}]);
  assert.equal(p.loose, true);
  assert.deepEqual([...ctx.plan(text, r, { to: ['facebook'] }).to], ['instagram', 'threads'], '연결하지 않은 곳은 고를 수 없다');
  // 초안만이면 올리지 않는다
  const draft = ctx.plan('봄 축제 홍보 글 써 줘', r), d = way(draft);
  assert.match(d['올리는 이'], /초안만 만듭니다\. 올리지 않습니다/);
  assert.deepEqual([draft.approve, draft.at], [null, null]);
  assert.deepEqual(plain(ctx.send(ctx.plan('봄 축제 홍보 글 써 줘', r, { at, approve: 'auto' }), 'c-3')).body, { action: 'start', request_id: 'c-3', topic: '봄 축제 홍보 글 써 줘', draft: true }, '초안에는 시각과 승인을 보내지 않는다');
  // 정기 발행이 꺼져 있을 때, 설정을 아직 저장하지 않았을 때
  assert.match(way(ctx.plan(text, room(ctx, { content: contentRoom({ rule: { channels: ['threads'], mode: 'review', repeat: null } }) })))['정기 발행'], /꺼져 있습니다/);
  const none = ctx.plan(text, room(ctx, { content: contentRoom({ rule: null }) }));
  assert.match(none.block, /콘텐츠 화면에서 계정 소개와 올릴 곳을 먼저 저장/);
  // 설정을 아직 읽지 못했으면 아는 것만 적는다
  const blind = ctx.plan(text, room(ctx));
  assert.equal(way(blind)['정기 발행'], undefined);
  assert.equal(blind.block, '');
});

const screen = () => {
  const ctx = { names, labels, workers, h: (s) => String(s ?? ''), avatar: (k) => `<i data-k="${k}"></i>`, state: { role_off: [] }, drawn: 0,
    FormData: class { constructor(form) { this.form = form; } get(k) { return this.form[k]; } }, document: { activeElement: null }, crypto: globalThis.crypto, toast: () => {}, load: async () => {} };
  ctx.render = () => { ctx.drawn++; };
  runInNewContext(read('shared/classify.js') + ';' + read('shared/course-ways.js') + ';' + read('ui/office.js') + ';' + read('ui/ask.js') + ';this.ask=ask;', ctx);
  return ctx;
};
const pressed = (html, group) => {
  const part = html.split(`aria-label="${group}"`)[1]?.split('</div>')[0] || '';
  return [...part.matchAll(/aria-pressed="(true|false)">([^<]+)</g)].map((m) => m[2] + (m[1] === 'true' ? '●' : ''));
};

test('화면 · 계획 카드에는 일 종류 대신 일의 끝 세 갈래와 의논부터 할지가 보인다', async () => {
  const ctx = screen(), { ask } = ctx;
  ask.make({ text: '참가자 명단에 빠진 사람이 있는지 확인해 줘' });
  let html = ask.box();
  assert.doesNotMatch(html, /일 종류|>업무<|>의논<|>콘텐츠</, '종류 넷은 보이지 않는다');
  assert.deepEqual(pressed(html, '일의 끝'), ['보고●', '게재', '쌓기']);
  assert.deepEqual(pressed(html, '시작 방법'), ['바로 나누기●', '의논부터']);
  assert.deepEqual(pressed(html, '결과 문서'), ['한 장 보고●', '워드 문서', '웹 문서']);
  assert.deepEqual(pressed(html, '기다리는 시간'), ['30분', '2시간●', '6시간', '하루']);
  assert.match(html, /<dl class="ask-way"[^>]*>.*<dt>메인<\/dt><dd>피클이 일을 나누고/s);
  // 끝을 쌓기로 바꾸면 차례가 바뀌고, 보고에만 있는 ‘결과 문서’는 사라진다
  await ask.click({ dataset: { value: 'end', id: 'pile' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '일의 끝'), ['보고', '게재', '쌓기●']);
  assert.deepEqual(pressed(html, '결과 문서'), []);
  assert.match(html, /조사할 영역 나누기/);
  assert.match(html, /맡은 영역을 조사해 글 쓰기/);
  // 자세한 내용 칸: 적은 글은 끝을 바꿔도 남고, 보낼 때 함께 간다
  assert.match(html, /<textarea id="ask-more"[^>]*maxlength="2000"/);
  ask.input({ id: 'ask-more', value: '경북 위주로' });
  await ask.click({ dataset: { value: 'end', id: 'report' } });
  assert.match(ask.box(), /<textarea id="ask-more"[^>]*>경북 위주로<\/textarea>/);
  await ask.click({ dataset: { value: 'end', id: 'pile' } });
  // 의논부터로 바꾸면 의견 내기 차례가 보인다
  await ask.click({ dataset: { value: 'talk', id: 'yes' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '시작 방법'), ['바로 나누기', '의논부터●']);
  assert.match(html, /의견 내기/);
  // 게재에는 ‘어디까지’가 보인다
  await ask.click({ dataset: { value: 'end', id: 'post' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '어디까지'), ['초안만●', '게시까지']);
  assert.deepEqual(pressed(html, '시작 방법'), ['바로 나누기●', '의논부터'], '끝을 바꾸면 의논은 적은 말로 다시 가린다');
});

test('화면 · 계획 카드에 진행 방식이 한 장으로 보이고, 기다리는 시간·문서 모양·메인을 그 자리에서 바꾼다', async () => {
  const ctx = screen(), { ask } = ctx, sent = [];
  ctx.api = async (path, body) => { sent.push([path, body]); return { ok: true, id: 1 }; };
  // 듀엣이 작업실에 들어와 있다(연결됨)
  ctx.state.agents = [{ role: 'duet', activity: { last_seen: 1 } }];
  ask.make({ text: '3월 운영 보고서 만들어 줘' });
  let html = ask.box();
  assert.match(html, /<dl class="ask-way" aria-label="진행 방식">/);
  for (const label of ['메인', '역할', '답이 없으면', '보고']) assert.match(html, new RegExp('<dt>' + label + '</dt><dd>[^<]+</dd>'), label);
  assert.deepEqual(pressed(html, '결과 문서'), ['한 장 보고', '워드 문서●', '웹 문서']);
  assert.deepEqual(pressed(html, '기다리는 시간'), ['30분', '2시간●', '6시간', '하루']);
  await ask.click({ dataset: { value: 'doc', id: 'html' } });
  await ask.click({ dataset: { value: 'wait', id: '30' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '결과 문서'), ['한 장 보고', '워드 문서', '웹 문서●']);
  assert.deepEqual(pressed(html, '기다리는 시간'), ['30분●', '2시간', '6시간', '하루']);
  assert.match(html, /한 단계에 30분까지 기다린 뒤 다시 부르고/);
  // 메인은 지금 맡은 비서가 눌려 있고, 다른 비서를 누르면 작업실의 ‘메인으로 삼기’ 확인으로 간다(협업실 전체에 적용)
  assert.match(html, /aria-label="메인"[^>]*>.*aria-pressed="true">피클</s);
  assert.match(html, /<button type="button" class="ask-chip" data-action="office-op" data-value="main" data-id="duet" aria-pressed="false">듀엣<\/button>/);
  assert.match(html, /메인은 협업실에 한 명입니다/);
  await ask.click({ dataset: { value: 'start' } });
  const [path, body] = sent.at(-1);
  assert.deepEqual(plain([path, body.report, body.delay_minutes]), ['jobs', { role: 'agent', format: 'html' }, 30]);
});

test('화면 · 게재 카드에서 올릴 곳·올릴 때·승인을 이 글만 바꾸고, 설정이 없으면 시작을 막는다', async () => {
  const ctx = screen(), { ask } = ctx, sent = [];
  let over = contentRoom();
  ctx.api = async (path, body) => { sent.push([path, body]); return body.action === 'overview' ? over : { ok: true, id: 1 }; };
  ask.make({ text: '봄 축제 홍보 글 써서 올려 줘' });
  await ask.ready();
  let html = ask.box();
  assert.deepEqual(pressed(html, '올릴 곳'), ['인스타그램●', '쓰레드●']);
  assert.match(html, /<button type="button" class="ask-chip" disabled>페이스북 · 연결 전<\/button>/);
  assert.deepEqual(pressed(html, '올릴 때'), ['다 되면 바로●', '시각 정하기']);
  assert.deepEqual(pressed(html, '승인'), ['내 승인 뒤', '승인 없이●']);
  assert.match(html, /<dt>올리는 이<\/dt><dd>이음이 연결해 둔 내 계정으로 직접 올립니다/);
  assert.match(html, /<dt>정기 발행<\/dt><dd>매주 월·목 09:00에 저절로/);
  await ask.click({ dataset: { value: 'to', id: 'instagram' } });
  await ask.click({ dataset: { value: 'approve', id: 'review' } });
  await ask.click({ dataset: { value: 'when', id: 'at' } });
  html = ask.box();
  assert.deepEqual(pressed(html, '올릴 곳'), ['인스타그램', '쓰레드●']);
  assert.deepEqual(pressed(html, '승인'), ['내 승인 뒤●', '승인 없이']);
  assert.match(html, /<input id="ask-at" type="datetime-local"/);
  // 마지막 한 곳은 뺄 수 없다
  await ask.click({ dataset: { value: 'to', id: 'threads' } });
  assert.deepEqual(pressed(ask.box(), '올릴 곳'), ['인스타그램', '쓰레드●']);
  // 시각을 정하기로 하고 비워 두면 보내지 않는다
  await ask.click({ dataset: { value: 'start' } });
  assert.match(ask.box(), /올릴 시각을 고르세요/);
  assert.equal(sent.filter(([, b]) => b.action === 'start').length, 0);
  ask.input({ id: 'ask-at', value: '2099-03-02T09:00' });
  await ask.click({ dataset: { value: 'start' } });
  const body = sent.at(-1)[1];
  assert.deepEqual(plain([body.action, body.channels, body.mode, body.publish_at]), ['start', ['threads'], 'review', Math.floor(new Date('2099-03-02T09:00').getTime() / 1000)]);
  // 초안만이면 올릴 때와 승인은 묻지 않는다
  ask.make({ text: '봄 축제 홍보 글 써 줘' });
  html = ask.box();
  assert.deepEqual(pressed(html, '올릴 때'), [], '읽어 둔 설정은 다음 계획에도 바로 쓴다');
  assert.deepEqual(pressed(html, '승인'), []);
  assert.deepEqual(pressed(html, '올릴 곳'), ['인스타그램●', '쓰레드●'], '초안도 어느 곳에 맞춰 쓸지는 고른다');
  // 콘텐츠 설정을 아직 저장하지 않았으면 까닭을 알리고 시작을 막는다
  over = contentRoom({ rule: null });
  ask.reset();
  ask.make({ text: '봄 축제 홍보 글 써서 올려 줘' });
  await ask.ready();
  html = ask.box();
  assert.match(html, /콘텐츠 화면에서 계정 소개와 올릴 곳을 먼저 저장/);
  assert.match(html, /data-value="start" disabled/);
  assert.match(html, /<a class="inline-link" href="#content-rule">콘텐츠 설정 열기<\/a>/);
});

test('서버 · 한마디 창이 보내는 다섯 가지 글을 서버가 그대로 받는다', async (t) => {
  const ctx = pure(), f = fixture(t), r = room(ctx);
  const go = async (text, pick) => { const { path, body } = plain(ctx.send(ctx.plan(text, r, pick), 'ask-' + text.length + '-' + (pick ? 1 : 0))); return f.api('/api/' + path, body); };
  // 보통 일: 고르지 않으면 메인에게 계획을 맡기고, 비서를 고르면 바로 업무가 된다
  const lead = await go('참가자 명단 확인해 줘');
  assert.ok(lead.id > 0 || lead.ok, JSON.stringify(lead));
  const job = await go('참가자 명단 확인해 줘', { who: ['dots'] });
  assert.ok(job.id > 0);
  const talk = await go('내년 사업 방향을 잡아 줘');
  assert.ok(talk.id > 0);
  const doc = await go('3월 운영 보고서 만들어 줘');
  assert.ok(doc.id > 0);
  const pile = await go('지원사업 최신 동향을 조사해 쌓아 줘');
  assert.ok(pile.id > 0 || pile.ok, JSON.stringify(pile));
  const state = await f.api('/api/state');
  const made = state.jobs.find((j) => j.id === doc.id);
  assert.deepEqual(Object.keys(made.results).sort(), ['dots', 'duet', 'muse']);
  assert.equal(made.flow.active, 'dots', '첫 차례는 자료 확인이다');
  assert.equal(state.jobs.find((j) => j.id === job.id).title, '참가자 명단 확인해 줘');
  const waiting = state.plans.filter((p) => p.status === 'pending');
  assert.deepEqual(waiting.map((p) => p.title).sort(), ['지식 노트 · 지원사업 최신 동향을 조사해 쌓아 줘', '참가자 명단 확인해 줘'], '보통 일과 쌓기는 메인의 계획을 기다린다');
  assert.ok(waiting.some((p) => /^지식 노트 · /.test(p.title)), '쌓기는 지식 노트로 간다');
});

// ── 1.54.0: 고를 것을 접어 두고 정해 둔 것만 보인다 ──
test('화면 · 계획 카드는 정해 둔 것만 보이고, 하나를 누르면 그것을 바꾸는 칸이 펼쳐진다', async () => {
  const ctx = screen(), { ask } = ctx;
  ask.make({ text: '3월 운영 보고서 만들어 줘' });
  let html = ask.box();
  assert.match(html, /aria-label="이렇게 진행합니다" data-new>/);
  assert.doesNotMatch(ask.box(), /data-new/, '다시 그릴 때는 떠오르지 않는다(누를 때마다 깜박이지 않게)');
  const facts = (x) => [...(x.split('class="ask-facts"')[1]?.split('</ul>')[0] || '').matchAll(/<small>([^<]+)<\/small><b>([^<]+)<\/b>/g)].map((m) => m[1] + ' ' + m[2]);
  assert.deepEqual(facts(html), ['시작 방법 바로 나누기', '함께할 비서 닷츠·듀엣·뮤즈', '결과 문서 워드 문서', '기다리는 시간 2시간']);
  assert.match(html, /<div class="ask-fold" id="ask-fold" hidden>/, '고를 것은 접어 둔다');
  assert.match(html, /aria-expanded="false" aria-controls="ask-fold"/);
  await ask.click({ dataset: { value: 'open', id: '결과 문서' } });
  assert.match(ask.box(), /<div class="ask-fold" id="ask-fold">/);
  // 펼친 채로 바꾸면 그대로 펼쳐져 있고, 정해 둔 것도 함께 바뀐다
  await ask.click({ dataset: { value: 'doc', id: 'html' } });
  html = ask.box();
  assert.match(html, /<div class="ask-fold" id="ask-fold">/);
  assert.ok(facts(html).includes('결과 문서 웹 문서'));
  await ask.click({ dataset: { value: 'fold' } });
  assert.match(ask.box(), /id="ask-fold" hidden>/);
  // 새로 적으면 다시 접힌다. 올릴 곳과 승인처럼 밖으로 나가는 일은 접혀 있어도 보인다
  ctx.api = async () => contentRoom();
  ask.make({ text: '봄 축제 홍보 글 써서 올려 줘' });
  await ask.ready();
  assert.deepEqual(facts(ask.box()), ['시작 방법 바로 나누기', '어디까지 게시까지', '올릴 곳 인스타그램·쓰레드', '올릴 때 다 되면 바로', '승인 승인 없이']);
  await ask.click({ dataset: { value: 'when', id: 'at' } });
  ask.input({ id: 'ask-at', value: '2099-03-02T09:00' });
  assert.ok(facts(ask.box()).includes('올릴 때 3월 2일 09:00'));
});

test('화면 · 맡긴 뒤에는 어디서 볼지 그 자리에 남고, 지난번에 맡긴 말을 다시 고를 수 있다', async () => {
  const ctx = screen(), { ask } = ctx;
  ctx.api = async () => ({ ok: true, id: 1 });
  ctx.state.jobs = [
    { id: 1, title: '참가자 명단 확인해 줘', source: '참가자 명단 확인해 줘', final: '끝' },
    { id: 2, title: '비서가 나눈 일', source: '원문 자료', final: '끝' },
    { id: 3, title: '콘텐츠 · 소금빵', source: '[만들 것] 인스타그램에 올릴 글', final: '끝' },
    { id: 4, title: '행사 예산표 정리해 줘', source: '행사 예산표 정리해 줘\n\n자세한 내용:\n3월 기준', final: null },
    { id: 5, title: '행사 예산표 정리해 줘', source: '행사 예산표 정리해 줘', final: '끝' },
  ];
  let html = ask.box();
  assert.match(html, /지난번처럼<\/span>.*행사 예산표 정리해 줘.*참가자 명단 확인해 줘/s);
  assert.equal([...html.matchAll(/행사 예산표 정리해 줘/g)].length, 1, '같은 말은 한 번만');
  assert.doesNotMatch(html, /비서가 나눈 일|소금빵/, '내가 적은 말만 보인다');
  await ask.click({ dataset: { value: 'again', id: '1' } });
  assert.match(ask.box(), />참가자 명단 확인해 줘<\/textarea>/);
  assert.match(ask.box(), /class="ask-plan"/);
  await ask.click({ dataset: { value: 'start' } });
  html = ask.box();
  assert.match(html, /class="ask-said" role="status"><span>맡겼습니다[^<]*<\/span><a class="inline-link" href="#jobs">업무함에서 보기<\/a>/);
  ask.input({ id: 'ask-text', value: '새 일' });
  assert.doesNotMatch(ask.box(), /ask-said/, '새로 적기 시작하면 치운다');
  ask.make({ text: '매주 지원사업 소식을 조사해 쌓아 줘' });
  await ask.click({ dataset: { value: 'start' } });
  assert.match(ask.box(), /href="#course">긴 일에서 보기</);
});

test('이어서 맡기기 · 이어 갈 글을 비서가 읽을 글에 붙이고, 게재는 번호만 보내 서버가 글을 꺼낸다', () => {
  const ctx = pure(), from = { ref: { job: 7 }, label: '업무 #7', title: '지원 조사', text: '대상은 5명 미만' };
  const plan = (text, pick = {}) => ctx.plan(text, room(ctx, { content: contentRoom() }), { from, ...pick });
  const job = plain(ctx.send(plan('표로 바꿔 줘'), 'r')).body;
  assert.equal(job.title, '표로 바꿔 줘 · ‘지원 조사’에 이어서');
  assert.match(job.source, /^표로 바꿔 줘\n\n\[이어 갈 글 · 업무 #7\] 지원 조사\n대상은 5명 미만$/);
  assert.match(plain(ctx.send(plan('이 안을 의논해 줘'), 'r')).body.goal, /\[이어 갈 글 · 업무 #7\]/);
  assert.match(plain(ctx.send(plan('더 조사해 쌓아 줘'), 'r')).body.source, /\[이어 갈 글 · 업무 #7\]/);
  const post = plain(ctx.send(plan('SNS 글 써 줘', { end: 'post', talk: false }), 'r')).body;
  assert.deepEqual([post.from, /대상은/.test(post.topic)], [{ job: 7 }, false]);
  const long = plan('표로 바꿔 줘', { from: { ...from, text: '가'.repeat(9000) } });
  assert.ok(plain(ctx.send(long, 'r')).body.source.length < 6200, '긴 글은 앞부분만 붙인다');
});
