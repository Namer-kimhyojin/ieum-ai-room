// 끊기지 않고 올리는 새 판의 콘텐츠(worker/content-flow.js): 그림에 내용이 담기는가, 검수가 직접 고치는가, 한 곳이 막혀도 나머지가 올라가는가
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { robots, text, shots, check as passed, facts } from './content-robot.mjs';
import { about, at, every, post, posted, shotLines, stage, NIGHT } from './content-guard-fixture.mjs';
const read = (name) => readFileSync(name, 'utf8');
const NOW = 1_800_000_000;
const names = ['contentPolishRead', 'contentPolishOn', 'contentSwap', 'contentFacts', 'contentShotFill', 'contentShotItems', 'contentFlowPrompt', 'contentFlowAt', 'contentFlowTake', 'contentHome', 'contentFlowTask', 'contentSourceLine'];
const limits = Object.fromEntries(['instagram', 'threads', 'facebook', 'x'].map((c) => [c, { text: c === 'threads' ? 500 : 2200 }]));
const w = new Function('workers', 'roleNames', 'stamp', 'contentLimits', 'contentCount', 'socialKinds', ['manager', 'content-stages', 'content-level', 'content-flow'].map((x) => read('worker/' + x + '.js')).join('\n') + '\nreturn {' + names.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠' }, () => NOW, limits, (c, t) => [...t].length, { threads: { name: '쓰레드' }, instagram: { name: '인스타그램' } });
const team = { plan: 'gemini', write: 'muse', check: 'duet' };
const flow = (more = {}) => ({ sequence: ['gemini', 'muse', 'duet', 'pickle'], active: 'gemini', team, std: { ed: 2, news: 3, given: false }, packets: {}, ...more });

test('검수 답에서 바꾸기·빼기·사진·멈춤을 읽는다', () => {
  const r = w.contentPolishRead('합격\n바꾸기 | 12월 17일 | 12월 16일\n- **빼기** | “세계 최초로”\n사진 | 2 | 제목 / 가 / 나 / 다 | 장면');
  assert.deepEqual(r.swaps, [{ from: '12월 17일', to: '12월 16일' }, { from: '세계 최초로', to: '' }]);
  assert.equal(r.stop, null);
  assert.equal(r.redo, false);
  assert.equal(r.cuts[0].at, 2);
  assert.equal(w.contentPolishRead('합격').swaps.length, 0);
  assert.equal(w.contentPolishRead('멈춤 | 원문에 없는 출시 소식임').stop, '원문에 없는 출시 소식임');
  assert.equal(w.contentPolishRead('합격\n멈춤 | 없음').stop, null, '‘없음’은 멈춤이 아니다');
  assert.equal(w.contentPolishRead('고칠 것\n날짜 | 고칠 것 | 16일임').redo, true, '옛 모양의 답은 글 담당에게 한 번 돌아간다');
  assert.equal(w.contentPolishRead('고칠 것\n바꾸기 | 17일 | 16일').redo, false, '직접 고쳤으면 돌려보내지 않는다');
});
test('고친 말은 올릴 곳마다의 글과 사진 줄에 함께 옮긴다', () => {
  const polish = w.contentPolishRead('합격\n바꾸기 | 9곳 | 8곳\n빼기 | 세계 최초로\n바꾸기 | 없는 말 | 다른 말');
  const r = w.contentPolishOn(polish, { all: '가는 9곳, 나는 19곳과 이어집니다. 세계 최초로 나왔습니다.', threads: '9곳 연결' }, ['instagram', 'threads'], [{ n: 1, at: 1, line: '제목 / 9곳 연결', shot: '마을' }], 5);
  assert.deepEqual(r.texts, { all: '가는 8곳, 나는 19곳과 이어집니다. 나왔습니다.', threads: '8곳 연결' });
  assert.equal(r.cuts[0].line, '제목 / 8곳 연결');
  assert.deepEqual([r.n, r.missed], [2, ['없는 말']]);
  assert.equal(w.contentSwap('세계 최초로', { from: '세계 최초로', to: '' }), null, '글이 비게 되면 바꾸지 않는다');
  const long = '가'.repeat(499);
  assert.equal(w.contentPolishOn({ swaps: [{ from: '가가가', to: '나'.repeat(20) }], cuts: null }, { all: long }, ['threads'], null, 5).texts, null, '글자 수를 넘기는 고침은 받지 않는다');
});
test('내용이 빠진 사진 줄은 올릴 글에서 채운다', () => {
  for (const cuts of [null, [], [{ n: 1, at: 1, line: '', shot: '카페 창가' }], [{ n: 1, at: 1, line: '비서 고르기', shot: '' }]]) {
    const [c] = w.contentShotFill(cuts, { all: text }), items = w.contentShotItems(c.line);
    assert.ok(items.length >= 4, c.line);
    assert.ok(items.slice(1).some((x) => x.text.includes('12월 10일')) && !/출처/.test(c.line), c.line);
    assert.ok(items.slice(1).every((x) => [...x.text].length <= 40), c.line);
  }
  const good = { n: 1, at: 1, line: '비서 고르기 / ' + facts, shot: '종이 마을' };
  assert.deepEqual(w.contentShotFill([good], { all: text }), [good], '충분하면 그대로 둔다');
});
test('그림 지시문에는 제목과 정보마다 글과 그림이 짝으로 들어간다', () => {
  const items = w.contentShotItems('어디에 맡길까? / 가: 12월 10일 출시 @ 달력 / 가: 9곳 연결 @ 가게 아홉 채 / 나: 5곳 연결 / 결제는 내가 승인 @ 계산대');
  const p = w.contentFlowPrompt({ n: 1, total: 2, items, shot: '종이 마을', style: '종이 공예', gist: '비서 둘을 견줌', source: w.contentSourceLine(text), version: 2 });
  for (const x of ['어디에 맡길까?', '가: 9곳 연결', '나: 5곳 연결', '결제는 내가 승인', '출처: 발표한 곳, 1월 13일']) assert.ok(p.includes('“' + x + '”'), x);
  assert.match(p, /그림: 가게 아홉 채/);
  assert.match(p, /좌우 비교/);
  assert.match(p, /글자 없이 풍경만 그리지 않는다/);
});
test('소식 줄은 한 번만 다시 묻고, 오래된 소식만 막는다', () => {
  const day = (n) => new Date((NOW + 32400 - n * 86400) * 1000).toISOString().slice(0, 10), take = (f, text) => w.contentFlowTake(f, 'gemini', { text, photo: true, now: NOW });
  const home = flow(), line = '소식 | ' + day(1) + ' | https://example.com/ | 새 기능';
  assert.match(take(home, line), /첫 화면/);
  assert.equal(take(home, line), null);
  assert.equal(home.news.why, null);
  assert.match(home.news.note, /첫 화면/);
  const none = flow();
  take(none, '기획'); assert.equal(take(none, '기획'), null);
  assert.equal(none.news.why, null, '줄이 없어도 막지 않는다');
  const old = flow();
  take(old, '소식 | ' + day(9) + ' | https://example.com/a | 옛 소식'); take(old, '소식 | ' + day(9) + ' | https://example.com/a | 옛 소식');
  assert.match(old.news.why, /오래됐습니다/);
  assert.equal(w.contentFlowTake(flow(), 'muse', { text, photo: true, now: NOW }), null, '사진 줄이 없어도 검수할 비서가 있으면 돌려보내지 않는다');
  assert.equal(w.contentFlowTake(flow(), 'duet', { text: '아무 말', photo: true, now: NOW }), null, '검수 답은 다시 묻지 않는다');
});
test('할 일은 앞 판보다 짧다', () => {
  const now = flow(), old = flow({ std: { news: 3, given: false } }), size = (f, r) => [...w.contentFlowTask(f, r, 1, true)].length;
  assert.ok(size(now, 'muse') < 1100 && size(now, 'duet') < 900 && size(now, 'gemini') < 900, [size(now, 'gemini'), size(now, 'muse'), size(now, 'duet')].join());
  assert.match(w.contentFlowTask(now, 'duet', 1, true), /바꾸기 \| /);
  assert.ok(old);
});
test('늦은 글은 낮에 다른 글과 떨어진 때를 찾아 올린다', () => {
  const nine = Math.floor((NOW + 32400) / 86400) * 86400; // 한국 시각 09:00
  assert.equal(w.contentFlowAt(nine, [], nine - 3600), nine);
  assert.equal(w.contentFlowAt(nine, [], nine + 2 * 3600), nine + 2 * 3600);
  const t = w.contentFlowAt(nine, [nine + 3 * 3600], nine + 2 * 3600);
  assert.equal(t, nine + 6 * 3600);
  assert.equal(w.contentFlowAt(null, [], nine - 6 * 3600), nine, '밤에는 아침 9시까지 기다린다');
});

const crew = { gemini: 20, muse: 15, duet: 25, dots: 15 };
const nobody = (f, id) => f.sql.prepare("SELECT count(*) AS n FROM ieum_attention WHERE role='pickle' AND scope='job' AND item_id=?").get(id).n;
const prompts = (f, id = 1) => JSON.parse(f.row(id).deliverables).filter((d) => d.photo).map((d) => d.prompt);
test('비서들이 저마다 어긋난 답을 내도 세 곳에 모두 올라간다', async (t) => {
  const r = await robots(t, { ed: 2, every: crew, say: {
    plan: (now) => '기획\n소식 | ' + new Date((now - 54000) * 1000).toISOString().slice(0, 10) + ' | https://example.com/ | 새 기능',
    shots: () => '',
    check: () => '고칠 것\n원문 확인 | 미확인 | 웹을 열 수 없음\n날짜 | 고칠 것 | 근거가 모자람',
  } });
  assert.equal(r.posted, 3, r.log.join('\n'));
  assert.equal(nobody(r.f, 1), 0, '피클을 부르지 않는다');
  const list = prompts(r.f);
  assert.ok(list.length && list.every((p) => /정보 3칸 “/.test(p)), list[0]);
});
test('모두 제대로 하면 한 번씩만 일하고 게시 시각에 올라간다', async (t) => {
  const r = await robots(t, { ed: 2, every: crew, say: { check: () => '합격\n바꾸기 | 9곳 | 8곳' } });
  assert.equal(r.posted, 3, r.log.join('\n'));
  assert.ok(posted(r.s).every((x) => x.includes('8곳') && !x.includes('9곳')), posted(r.s)[0]);
  assert.ok(prompts(r.f).every((p) => p.includes('8곳 연결') && !p.includes('9곳')));
  const work = r.log.filter((x) => / (?:plan|write|check)/.test(x) && parseInt(x, 10) < 1440).map((x) => x.split(' ').at(-1));
  assert.deepEqual(work, ['plan', 'write', 'check']);
});
test('사진이 끝내 안 오면 글만 올릴 수 있는 곳에는 올리고, 못 올린 곳은 까닭을 남긴다', async (t) => {
  const r = await robots(t, { ed: 2, every: crew, paints: [], minutes: 1700 });
  assert.equal(r.posted, 2, r.log.join('\n'));
  const left = { ...r.f.sql.prepare("SELECT status,error FROM ieum_post_target WHERE channel='instagram' AND post_id=1").get() };
  assert.equal(left.status, 'failed');
  assert.match(left.error, /사진이 오지 않아/);
});
test('한 곳의 연결이 끊겨도 나머지는 올라간다', async (t) => {
  const r = await robots(t, { ed: 2, every: crew, setup: async (s) => s.f.sql.exec("UPDATE ieum_social SET problem='다시 로그인하세요' WHERE channel='facebook'") });
  assert.equal(r.posted, 2, r.log.join('\n'));
  assert.match(r.f.sql.prepare("SELECT error FROM ieum_post_target WHERE channel='facebook' AND post_id=1").get().error, /연결/);
});
test('지어낸 소식이면 멈추고 나에게 묻는다', async (t) => {
  const r = await robots(t, { ed: 2, every: crew, say: { check: () => '멈춤 | 발췌에 없는 출시 소식임' } });
  assert.equal(r.posted, 0, r.log.join('\n'));
  assert.match(r.s.row().note, /발췌에 없는 출시 소식임/);
});
test('못 한다고 알린 비서의 일은 바로 다른 비서가 이어받는다', async (t) => {
  const s = await stage(t, { ed: 2, roles: ['duet', 'muse', 'dots', 'gemini'], start: NIGHT }), { f } = s;
  await f.cron(); f.go(5);
  await s.start({ publish_at: f.now() + 86400 });
  const id = f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id;
  assert.ok(id, '시작하자마자 이음이 나눈다');
  const { active } = f.flow(id);
  for (const r of ['duet', 'dots']) f.sql.prepare('INSERT INTO ieum_rest_native(owner,role,last_poll) VALUES(?,?,?)').run('test-owner', r, f.now());
  const r = await s.submit(active, id, '웹을 열 수 없습니다', { action: 'issue' });
  assert.notEqual(r.active, active, JSON.stringify(r));
  assert.equal(f.flow(id).blocked, false);
});
test('올릴 때가 지난 글은 다음 글을 막지 않는다', async (t) => {
  const s = await stage(t, { ed: 2, roles: ['duet', 'muse', 'dots'], start: NIGHT - 3600, rule: { repeat: { ...every, lead: 6 } } }), { f } = s;
  for (let i = 0; i < 3; i++) await s.start({ publish_at: f.now() + 1800 + i });
  await at(s, 20 * 60);
  const n = f.sql.prepare('SELECT count(*) AS n FROM ieum_content').get().n, { problem } = f.sql.prepare('SELECT problem FROM ieum_content_rule').get();
  assert.equal(n, 4, problem);
});
test('승인을 받기로 한 글은 다 되자마자 나에게 온다', async (t) => {
  const s = await stage(t, { ed: 2, roles: ['duet', 'muse', 'dots'], mode: 'review', start: NIGHT }), { f } = s;
  await s.start({ publish_at: f.now() + 86400 });
  f.go(5); await f.cron(); f.go(5); await f.cron();
  const id = f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id, { team: who } = f.flow(id);
  await s.submit(who.plan, id, '기획'); await s.write(who.write, id); await s.submit(who.check, id, '합격');
  f.go(5); await f.cron();
  assert.equal(s.row().status, 'review');
  assert.match(s.row().note, /다 됐습니다/);
});
test('피클이 없어도, 비서가 한 명뿐이어도 정한 시각에 올라간다', async (t) => {
  const r = await robots(t, { ed: 2, every: { muse: 60 } });
  assert.deepEqual((await r.s.overview()).missing, []);
  assert.equal(r.posted > 0, true, r.log.join('\n'));
});
