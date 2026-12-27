// 피클이 콘텐츠를 골라 맡기기(worker/content.js contentCreate): 초안만 · 게시까지 · 카드뉴스.
// 가장 중요한 것: ‘승인 없이 올리기’가 켜져 있어도 피클이 맡긴 글과 초안은 어떤 길로도 저절로 올라가지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NIGHT, about, at, every, jpeg, pass, post, posted, shotLines, stage } from './content-guard-fixture.mjs';

const read = (name) => readFileSync(name, 'utf8');
const names = ['contentNewsRead', 'contentNewsStale', 'contentShotsWhy', 'contentCutsRead', 'contentCutsLost'];
const w = new Function('workers', 'roleNames', 'stamp', read('worker/manager.js') + '\n' + read('worker/content-stages.js') + '\n' + read('worker/content-level.js') + '\nreturn {' + names.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }, () => 1_800_000_000);
const kst = (text) => Date.parse(text + '+09:00') / 1000;
const ask = (content, more = {}) => ({ request_id: crypto.randomUUID(), title: '소금빵 이야기', source: '이번 주에 새로 나온 소금빵을 알려 주세요. 가격은 4,500원입니다.', content, ...more });
const contents = (s) => s.f.sql.prepare('SELECT count(*) AS n FROM ieum_content').get().n;
const live = async (s, list = [1381, 1441, 1446, 1451, 1500, 1800, 2900]) => { for (const m of list) await at(s, m); return posted(s); };
// 기획·글·검수까지. 담당은 이음이 맞춘 대로
const work = async (s, id, { cuts } = {}) => {
  const { team } = s.f.flow(id);
  if (team.plan !== team.write) await s.submit(team.plan, id, '기획');
  await s.write(team.write, id, post, cuts);
  await s.twice(team.check, id, pass);
};
const report = async (s, id) => { await s.as('pickle', 'ieum_post', { op: 'get', id }); await s.submit('pickle', id, '확인했습니다'); await s.f.cron(); };
const desk = (t, more = {}) => stage(t, { start: NIGHT, mode: 'auto', ...more });
const tomorrow = '2027-01-15 09:00'; // NIGHT에서 하루 뒤

// ── 게시까지 ────────────────────────────────────────────────────
test('게시까지 · 승인 없이 올리기가 켜져 있어도, 피클이 보고하든 오지 않든 내 승인을 기다린다', async (t) => {
  for (const come of [true, false]) {
    const s = await desk(t), made = await s.as('pickle', 'ieum_create', ask({ goal: 'post', publish_at: tomorrow })), { id } = made;
    assert.equal(s.f.now() + 86400, kst('2027-01-15T09:00'));
    assert.match(made.message, /승인해야 올라갑니다/);
    assert.deepEqual([s.body().mode, s.body().by, s.body().publish_at], ['review', 'pickle', kst('2027-01-15T09:00')]);
    assert.match(s.f.row(id).title, /^콘텐츠 · 소금빵 이야기/);
    assert.match(s.f.row(id).source, /가격은 4,500원입니다/, '사용자가 한 말을 비서가 읽는다');
    assert.match(s.f.row(id).directive, /사용자가 승인한 뒤 이음 서버가/);
    assert.ok(s.f.flow(id).team.check, '콘텐츠의 순서로 간다');
    await work(s, id);
    if (come) await report(s, id);
    assert.deepEqual(await live(s), []);
    assert.equal(s.row().status, 'review');
    const { posts: [p] } = await s.overview();
    assert.equal(p.draft, undefined);
    await s.content({ action: 'approve', id: p.id, version: p.version });
    await s.f.cron();
    assert.deepEqual(posted(s), [post], '내가 승인하면 올라간다');
  }
});
test('게시까지 · 설정을 껐다 켜거나, 되돌리거나, 고쳐 달라고 한 뒤에도 저절로 올라가지 않는다', async (t) => {
  const s = await desk(t), { id } = await s.as('pickle', 'ieum_create', ask({ goal: 'post', publish_at: tomorrow }));
  for (const mode of ['review', 'auto']) await s.content({ action: 'rule', ...about, channels: ['threads'], mode });
  await work(s, id);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.back('pickle', id, s.f.flow(id).team.write);
  await s.write(s.f.flow(id).team.write, id);
  await s.twice(s.f.flow(id).team.check, id, pass);
  await report(s, id);
  assert.equal(s.row().status, 'review');
  const { job_id } = await s.content({ action: 'revise', id: s.row().id, version: s.row().version, feedback: '짧게' });
  await s.write(s.f.flow(job_id).team.write, job_id);
  await report(s, job_id);
  assert.deepEqual([s.body().mode, s.body().by, s.row().status], ['review', 'pickle', 'review']);
  assert.deepEqual(await live(s), []);
});
test('게시까지 · 표시가 하나라도 남아 있으면 mode가 auto로 바뀌어도 예약하지 않는다(이중 잠금)', async (t) => {
  for (const goal of ['post', 'draft']) for (const come of [true, false]) {
    const s = await desk(t), { id } = await s.as('pickle', 'ieum_create', ask({ goal, ...(goal === 'post' ? { publish_at: tomorrow } : {}) }));
    s.f.sql.exec("UPDATE ieum_content SET body=json_set(body,'$.mode','auto','$.publish_at'," + kst('2027-01-15T09:00') + ')');
    await work(s, id);
    if (come) await report(s, id);
    assert.deepEqual(await live(s), [], goal + come);
    assert.equal(s.row().status, 'review');
  }
});

test('초안·승인 글 · 피클이 늦게 보고하면 ‘피클이 아직 확인하지 않은’이라는 말이 사라진다', async (t) => {
  for (const goal of ['draft', 'post']) {
    const s = await desk(t, { channels: ['instagram', 'threads'] }), { id } = await s.as('pickle', 'ieum_create', ask({ goal, ...(goal === 'post' ? { publish_at: tomorrow } : {}) }));
    await work(s, id, { cuts: shotLines(1) });
    await s.f.cron();
    assert.ok(s.cells(id).length, '사진 칸이 있다');
    for (const [i, c] of s.cells(id).entries()) await s.photo(c.role, id, undefined, i + 1);
    await at(s, 1381);
    assert.match(s.row().note, /피클이 아직 확인하지 않/, goal);
    await report(s, id);
    await s.f.cron();
    assert.doesNotMatch(s.row().note ?? '', /아직 확인하지 않/, goal);
    assert.match(s.row().note, /피클이 보고를 마/);
    assert.deepEqual([s.row().status, posted(s)], ['review', []]);
  }
});

// ── 초안만 ──────────────────────────────────────────────────────
test('초안만 · 다 되면 초안으로 남고, 알림과 승인 대기에 세지 않으며, [올리기 준비]를 눌러야 승인할 수 있다', async (t) => {
  for (const come of [true, false]) {
    const s = await desk(t), made = await s.as('pickle', 'ieum_create', ask({ goal: 'draft' })), { id } = made;
    assert.match(made.message, /초안만/);
    assert.match(s.f.row(id).source, /^\[만들 것\] 쓰레드에 올릴 글 1건 · 초안만/);
    assert.match(s.f.row(id).directive, /초안/);
    assert.match((await s.as('pickle', 'ieum_post', { op: 'get', id })).publish, /초안/);
    assert.equal((await s.overview()).contents[0].draft, true);
    await work(s, id);
    if (come) await report(s, id);
    assert.deepEqual(await live(s), []);
    const { posts: [p], contents: making } = await s.overview();
    assert.deepEqual([p.status, p.draft, making.length], ['review', true, 0]);
    if (!come) assert.match(p.note, /피클이 아직 확인하지 않은 초안/);
    assert.equal((await s.f.api('/api/state')).content_waiting ?? null, null);
    await s.content({ action: 'ready', id: 9999 }).then(() => assert.fail(), () => {});
    await assert.rejects(s.content({ action: 'approve', id: p.id, version: p.version }), /올리기 준비/);
    assert.equal(s.row().status, 'review');
    await s.content({ action: 'ready', id: p.id });
    assert.equal((await s.f.api('/api/state')).content_waiting.review, 1);
    assert.deepEqual(await live(s, [3000, 3005]), [], '승인 대기로만 간다');
    const [q] = (await s.overview()).posts;
    assert.equal(q.draft, undefined);
    await assert.rejects(s.content({ action: 'ready', id: p.id }), /초안/);
    await s.content({ action: 'approve', id: q.id, version: q.version });
    await s.f.cron();
    assert.deepEqual(posted(s), [post]);
  }
});
test('초안만 · 휴대폰 알림은 ‘승인할 글’이 아니라 ‘초안이 나왔습니다’ 한 번이다', async (t) => {
  const s = await desk(t), { id } = await s.as('pickle', 'ieum_create', ask({ goal: 'draft' }));
  await s.f.phone(['muse']);
  await work(s, id);
  const seen = [], was = s.f.sent.phone;
  await report(s, id);
  if (s.f.sent.phone > was) seen.push(s.f.note().title);
  for (let m = 5; m <= 300; m += 5) { const n = s.f.sent.phone; await at(s, m); if (s.f.sent.phone > n) seen.push(s.f.note().title); }
  assert.deepEqual(seen.filter((x) => /승인|초안/.test(x)), ['이음 · 초안이 나왔습니다']);
  await s.content({ action: 'ready', id: s.row().id });
  for (let m = 305; m <= 400; m += 5) { const n = s.f.sent.phone; await at(s, m); assert.equal(s.f.sent.phone, n); }
});
test('초안만 · 고쳐 달라고 한 뒤에도 초안이고, 내가 직접 고쳐 저장해도 초안이다', async (t) => {
  const s = await desk(t), { id } = await s.as('pickle', 'ieum_create', ask({ goal: 'draft' }));
  await work(s, id);
  await report(s, id);
  let [p] = (await s.overview()).posts;
  await s.content({ action: 'save', id: p.id, version: p.version, texts: { all: post }, channels: ['threads'], ai_label: false });
  [p] = (await s.overview()).posts;
  assert.equal(p.draft, true);
  const { job_id } = await s.content({ action: 'revise', id: p.id, version: p.version, feedback: '짧게' });
  await s.write(s.f.flow(job_id).team.write, job_id);
  await report(s, job_id);
  assert.equal((await s.overview()).posts[0].draft, true);
  assert.deepEqual(await live(s), []);
});
test('초안만 · 초안 세 건이 있어도 매일 만들기는 이어지고, 매일 만드는 글에는 초안이 섞이지 않는다', async (t) => {
  const fill = async (goal) => {
    const s = await desk(t);
    for (let i = 0; i < 3; i++) await s.as('pickle', 'ieum_create', ask({ goal }, { title: '비밀초안 ' + i }));
    await s.content({ action: 'rule', ...about, channels: ['threads'], mode: 'auto', repeat: every });
    await at(s, 1441);
    return s;
  };
  const busy = await fill('post');
  assert.equal(contents(busy), 3, '올릴 글 세 건이면 전처럼 쉬어 간다');
  const s = await fill('draft');
  assert.equal(contents(s), 4);
  const day = s.f.sql.prepare('SELECT * FROM ieum_plan_request ORDER BY id DESC').get();
  assert.match(day.request_id, /^content-\d+$/);
  assert.doesNotMatch(day.source, /비밀초안|초안만/);
  assert.equal(JSON.parse(s.f.sql.prepare('SELECT body FROM ieum_content ORDER BY id DESC').get().body).mode, 'auto', '매일 글은 전처럼 저절로 올라간다');
});
test('초안만 · 내가 콘텐츠 화면에서 맡길 때도 고를 수 있고, 고르지 않으면 전과 같다', async (t) => {
  const s = await desk(t);
  await s.start({ draft: true, cards: 2 });
  assert.deepEqual([s.body().draft, s.body().mode, s.body().std.cards], [1, 'review', 2]);
  await assert.rejects(s.start({ draft: true, publish_at: s.f.now() + 86400 }), /초안에는 올릴 시각/);
  for (const cards of [1, 11, 2.5, '3']) await assert.rejects(s.start({ cards }), /2건부터 10건/);
  await s.start();
  assert.deepEqual([s.body().draft, s.body().by, s.body().mode, s.body().std.cards], [undefined, undefined, 'auto', undefined]);
});

// ── 맡길 수 있는 사람과 요청 번호 ──────────────────────────────────
test('맡기기 · 피클만 되고, 같은 요청 번호는 한 번만 만들며, 다른 내용이면 거절한다', async (t) => {
  const s = await desk(t), body = ask({ goal: 'draft', cards: 3 });
  for (const role of ['duet', 'muse', 'dots']) await s.no(role, 'ieum_create', body, 404);
  await assert.rejects(s.f.api('/api/jobs', { ...body, roles: ['duet'] }), /콘텐츠 화면/);
  assert.equal(contents(s), 0);
  const a = await s.as('pickle', 'ieum_create', body), b = await s.as('pickle', 'ieum_create', body);
  assert.deepEqual([a.id, contents(s), s.f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n], [b.id, 1, 1]);
  await s.no('pickle', 'ieum_create', { ...body, content: { goal: 'post', cards: 3 } });
  await s.no('pickle', 'ieum_create', { ...body, source: '다른 글' });
  const plain = { request_id: crypto.randomUUID(), title: '안내문', source: '1월 20일', roles: ['duet'] };
  await s.as('pickle', 'ieum_create', plain);
  await s.no('pickle', 'ieum_create', { ...plain, content: { goal: 'draft' } });
  assert.equal(contents(s), 1, '보통 업무에 콘텐츠가 붙지 않는다');
  await s.content({ action: 'drop', id: s.f.sql.prepare('SELECT id FROM ieum_content').get().id });
  await s.no('pickle', 'ieum_create', body);
});
test('맡기기 · 틀린 칸은 아무것도 만들지 않고 무엇이 틀렸는지 알려 준다', async (t) => {
  const s = await desk(t);
  for (const [content, more, why] of [
    [{}, {}, /goal/], [{ goal: 'auto' }, {}, /draft/], [{ goal: 'draft', cards: 1 }, {}, /2/], [{ goal: 'draft', cards: 11 }, {}, /10/],
    [{ goal: 'draft', publish_at: tomorrow }, {}, /초안에는 올릴 시각/], [{ goal: 'post', publish_at: '내일' }, {}, /2027-01-15 09:00|2026-12-27 09:00/],
    [{ goal: 'post', publish_at: '2027-01-01 09:00' }, {}, /지난 시각/], [{ goal: 'post', publish_at: '2027-02-30 09:00' }, {}, /2026-12-27 09:00/], [{ goal: 'post', channels: ['tiktok'] }, {}, /올릴 곳|channels/],
    [{ goal: 'draft' }, { plan_id: 1 }, /plan_id/], [{ goal: 'draft' }, { deliverables: [{ kind: 'image' }] }, /deliverables/], [{ goal: 'draft' }, { tasks: { muse: '' } }, /지시/], [{ goal: 'draft', color: 1 }, {}, /color/],
  ]) await assert.rejects(s.as('pickle', 'ieum_create', ask(content, more)), why, JSON.stringify([content, more]));
  assert.deepEqual([contents(s), s.f.sql.prepare('SELECT count(*) AS n FROM ieum_plan_request').get().n], [0, 0]);
});
test('맡기기 · 고른 값은 그대로, 없는 값은 자동 설정의 것을 쓴다', async (t) => {
  const s = await desk(t, { channels: ['threads', 'instagram'] });
  await s.as('pickle', 'ieum_create', ask({ goal: 'draft' }));
  assert.deepEqual([s.body().channels, s.body().topic], [['instagram', 'threads'], '']);
  await s.as('pickle', 'ieum_create', ask({ goal: 'post', channels: ['threads'], topic: '소금빵 가격' }, { roles: ['muse', 'dots'], order: ['muse', 'dots'], tasks: { muse: '짧게' }, directive: '존댓말로' }));
  const row = s.f.sql.prepare('SELECT * FROM ieum_job ORDER BY id DESC').get();
  assert.deepEqual([s.body().channels, s.body().topic, JSON.parse(row.roles)], [['threads'], '소금빵 가격', ['muse', 'dots']]);
  assert.match(row.source, /\[주제\] 소금빵 가격[\s\S]*존댓말로/);
  assert.match(row.tasks, /짧게/);
});
test('맡기기 · 콘텐츠로 등록하지 않은 SNS 글은 막지 않고 한 줄로 알려 준다', async (t) => {
  const s = await desk(t), plain = async (title, source = '자료') => (await s.as('pickle', 'ieum_create', { request_id: crypto.randomUUID(), title, source, roles: ['duet'] })).tip;
  for (const title of ['콘텐츠 초안 · AI 뉴스 카드뉴스(이미지 1장당 뉴스 1건)', '인스타그램 게시물 만들기', 'SNS 글 써 주세요', '쓰레드 글 하나']) assert.match(await plain(title), /콘텐츠로 등록하면[\s\S]*content/, title);
  assert.match(await plain('이번 주 소식', '인스타그램에 올릴 카드뉴스 5장'), /콘텐츠로 등록하면/);
  for (const title of ['강연 안내문', 'SNS 글 반응 분석 보고서', '카드 결제 안내']) assert.equal(await plain(title), undefined, title);
});

// ── 카드뉴스 ────────────────────────────────────────────────────
const day = (n, d = '2027-01-13') => `소식 ${n} | ${d} | https://example.com/news/${n} | ${n}번째 도구가 나옴`;
test('카드뉴스 · 소식 줄이 건수만큼 있고 저마다 날짜와 주소가 맞아야 한다', () => {
  const now = kst('2027-01-14T09:00'), r = (list, n = 3) => w.contentNewsRead(list.join('\n'), 3, now, n);
  const good = r([day(1), day(2, '2027-01-12'), day(3)]);
  assert.equal(good.why, null);
  assert.deepEqual(good.list.map((x) => [x.date, x.what]), [['2027-01-13', '1번째 도구가 나옴'], ['2027-01-12', '2번째 도구가 나옴'], ['2027-01-13', '3번째 도구가 나옴']]);
  assert.match(r([day(1), day(2)]).why, /소식 줄이 2건입니다. 3건/);
  assert.match(r([day(1), day(2), day(3), day(4)]).why, /4건입니다. 3건/);
  assert.match(r([day(1), day(2, '2025-02-24'), day(3)]).why, /소식 2번[\s\S]*3일보다 오래/);
  assert.match(r([day(1), day(2).replace(/https\S+/, '공식 발표'), day(3)]).why, /소식 2번[\s\S]*주소가 없습니다/);
  assert.match(r([day(1), day(1).replace('소식 1', '소식 2'), day(3)]).why, /같은 소식/);
  assert.deepEqual(r([day(2), day(1), day(3)]).list.map((x) => x.what[0]), ['1', '2', '3'], '적힌 번호를 따른다');
  // 하나라도 오래되면 올리는 날의 나이로 다시 본다.
  const flow = { std: { news: 3, given: true, cards: 3 }, news: good };
  assert.equal(w.contentNewsStale(flow, kst('2027-01-16T09:00')), null);
  assert.match(w.contentNewsStale(flow, kst('2027-01-17T09:00')), /5일 지난/);
});
test('카드뉴스 · 사진 줄은 소식 수만큼이고 열 장까지 된다', () => {
  const line = (n) => Array.from({ length: n }, (_, i) => `사진 | ${i + 1} | 제목 / 가 / 나 / 다 / 라 | 장면 ${i + 1}`).join('\n');
  assert.equal(w.contentCutsRead(line(10), 10).length, 10);
  assert.equal(w.contentCutsRead(line(10)).length, 5, '보통 글은 그대로 다섯 장');
  assert.deepEqual(w.contentCutsLost(line(10), 10), []);
  const why = (n, cards) => w.contentShotsWhy(w.contentCutsRead(line(n), cards), '글', [], false, cards);
  assert.equal(why(7, 7), null);
  assert.match(why(3, 5), /사진 줄이 3장입니다. 소식 5건/);
});
for (const channels of [['instagram'], ['threads']]) test('카드뉴스 · 처음부터 끝까지: 사진 k번이 소식 k번을 다루고 초안으로 남는다 · ' + channels, async (t) => {
  const s = await desk(t, { channels }), { f } = s, n = 6, list = (k) => Array.from({ length: k }, (_, i) => day(i + 1)).join('\n');
  const { id } = await s.as('pickle', 'ieum_create', ask({ goal: 'draft', cards: n }, { title: 'AI 뉴스 카드뉴스', source: '최근 AI 뉴스로 만들어 주세요.' })), { team } = f.flow(id);
  assert.deepEqual([s.body().std.cards, s.body().std.news], [n, 3], '뉴스를 맡겼으면 빵집 계정이어도 최근 3일을 본다');
  assert.match(f.row(id).source, /카드뉴스 6장\(사진 1장에 소식 1건\)/);
  const task = (await s.get(team.plan, id)).brief.task;
  assert.match(task, /소식 6건[\s\S]*‘소식 번호 \| 날짜 \| 원문 주소 \| 무엇이 새로운가’/);
  assert.doesNotMatch(task, /많아도 5장|하나만 적으세요/);
  assert.equal((await s.submit(team.plan, id, list(5))).again, true);
  assert.equal((await s.submit(team.plan, id, list(6))).again, undefined);
  assert.match((await s.get(team.write, id)).brief.task, /소식마다[\s\S]*사진 k번은 소식 k번/);
  const text = Array.from({ length: n }, (_, i) => i + 1 + '. ' + (i + 1) + '번째 도구가 나왔습니다. 가격은 4,500원입니다.').join('\n');
  const cuts = Array.from({ length: n }, (_, i) => `사진 | ${i + 1} | 도구 ${'가나다라마바'[i]} / 새로 나옴 / 쉽게 씀 / 앱에서 됨 / 가격은 4,500원 | 책상 ${i + 1}`);
  assert.equal((await s.write(team.write, id, text, cuts.slice(0, 5).join('\n'))).again, true);
  await s.write(team.write, id, text, cuts.join('\n'));
  assert.match((await s.get(team.check, id)).brief.task, /소식마다 ‘원문 확인/);
  const head = pass + '\n새 소식 | 일치 | 모두 1월 13일';
  assert.equal((await s.submit(team.check, id, head + '\n원문 확인 1 | 일치 | https://example.com/news/1')).again, true, '원문은 소식마다 연다');
  assert.match((await s.get(team.check, id)).brief.task, /맞는 예\) ①[\s\S]*②[\s\S]*틀린 예\)/);
  await s.submit(team.check, id, head + Array.from({ length: n }, (_, i) => `\n원문 확인 ${i + 1} | 일치 | https://example.com/news/${i + 1}`).join(''));
  await f.cron();
  assert.equal(s.cells(id).length, n);
  const spec = JSON.parse(f.row(id).deliverables).filter((d) => d.photo);
  spec.forEach((d, i) => { assert.match(d.prompt, new RegExp('알리는 것: .*' + (i + 1) + '번째 도구가 나옴')); assert.match(d.prompt, new RegExp(i + 1 + '번 사진 · 모두 6장')); });
  for (let i = 1; i <= n; i++) await s.photo(s.cells(id)[i - 1].role, id, jpeg(1080, 1350, 400 + i), i);
  await report(s, id);
  const [p] = (await s.overview()).posts;
  assert.deepEqual([p.draft, p.images.length, p.level.news.list.length, p.level.rows.find((r) => r.name === '원문 확인').ok], [true, n, n, true]);
  assert.deepEqual(await live(s), []);
});
