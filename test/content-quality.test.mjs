// 글과 사진의 수준 기준(worker/content-level.js): 소식의 날짜, 원문 확인, 수준 판정, 글이 확정된 뒤의 그림 지시문과 그림 순서.
// 저절로 올라가면 안 되는 길을 막는 규칙은 content-guard.test.mjs가 두 순서로 모두 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NIGHT, about, at, jpeg, level, off, pass, post, posted, shotLines, stage, view } from './content-guard-fixture.mjs';

const read = (name) => readFileSync(name, 'utf8');
const names = ['contentNewsAuto', 'contentNewsRead', 'contentFigures', 'contentFigureSet', 'contentFigureMiss', 'contentShotsWhy', 'contentPromptOf', 'contentShotItems', 'contentShotFit', 'contentTeam', 'contentCutsRead', 'contentStyleRead'];
const w = new Function('workers', 'roleNames', 'stamp', read('worker/manager.js') + '\n' + read('worker/content-stages.js') + '\n' + read('worker/content-level.js') + '\nreturn {' + names.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }, () => 1_800_000_000);
const kst = (text) => Date.parse(text + '+09:00') / 1000;

// ── 소식의 날짜(시계는 한국 날짜) ────────────────────────────────
const news = (date, url = 'https://example.com/news/1') => `소식 | ${date} | ${url} | 예약까지 해 주는 기능이 나옴`;
test('소식의 나이 · 한국 날짜로 오늘부터 사흘 전까지 되고, 나흘 전과 앞날과 없는 날짜는 안 된다', () => {
  const why = (date, now = '2027-01-14T09:00', days = 3) => w.contentNewsRead('기획\n' + news(date), days, kst(now)).why;
  for (const date of ['2027-01-14', '2027-01-11', '2027.01.12', '2027. 1. 13.', '2027년 1월 13일', '2027/1/13']) assert.equal(why(date), null, date);
  assert.equal(why('2027-01-10'), '소식이 3일보다 오래됐습니다(1월 10일)');
  assert.equal(why('2027-01-15'), '소식의 날짜가 앞날입니다(1월 15일)');
  for (const date of ['2027-02-30', '2027-13-01', '어제', '']) assert.match(why(date), /날짜를 읽지 못했습니다/, date);
  assert.match(why('1월 13일'), /연도가 없습니다. ‘2027-01-14’처럼 연도까지/);
  // 하루의 경계는 한국 자정이다(UTC로는 앞날 15시).
  assert.deepEqual([why('2027-01-11', '2027-01-14T23:59'), why('2027-01-11', '2027-01-15T00:00') !== null], [null, true]);
  assert.deepEqual([why('2027-01-15', '2027-01-14T23:59') !== null, why('2027-01-15', '2027-01-15T00:00')], [true, null]);
  assert.deepEqual([why('2027-01-07', undefined, 7), why('2027-01-06', undefined, 7) !== null], [null, true]);
});
test('소식의 나이 · 표나 굵은 글씨로 적어도 읽고, 여러 소식이면 첫 줄을 본다. 주소가 없으면 안 된다', () => {
  const now = kst('2027-01-14T09:00'), r = (text) => w.contentNewsRead(text, 3, now);
  assert.deepEqual(r('| **소식** | 2027-01-13 | [발표](https://example.com/a) | 새 기능 |'), { why: null, date: '2027-01-13', url: 'https://example.com/a', what: '새 기능' });
  assert.equal(r('- ' + news('2027-01-13')).why, null);
  assert.match(r(news('2025-02-24') + '\n' + news('2027-01-12')).why, /하나만 첫 줄에/);
  assert.equal(r(news('2027-01-12') + '\n' + news('2025-02-24')).why, null);
  assert.match(r(news('2027-01-13', '공식 발표')).why, /원문 주소가 없습니다/);
  assert.match(r('기획: 요즘 뜨는 도구 소개').why, /‘소식’ 줄이 없습니다/);
});
test('소식의 나이 · 고르지 않은 설정은 주제와 소개를 보고 정하고, 동네 빵집은 막지 않는다', () => {
  assert.equal(w.contentNewsAuto({ about: 'AI 도구 소식을 전합니다', topics: '' }), 3);
  assert.equal(w.contentNewsAuto({ about: '회사 계정', topics: '신기술, 업계 동향' }), 3);
  for (const x of [about, { about: '포항의 동네 빵집입니다. 매일 아침 구운 빵과 가게 소식을 전합니다.', topics: '새 메뉴' }, { about: '취미로 그린 그림', topics: '' }]) assert.equal(w.contentNewsAuto(x), 0, x.about);
});

// ── 숫자와 날짜, 사진 줄 ─────────────────────────────────────────
test('숫자 맞추기 · 모양이 달라도 같은 날짜와 숫자는 같게 보고, 글에 없는 것만 짚는다', () => {
  const miss = (line, text) => w.contentFigureMiss(line, w.contentFigureSet(text));
  assert.deepEqual(miss('12/10 출시 / 4500원 / 9시', '12월 10일에 나왔고 4,500원, 매일 09:00'), []);
  assert.deepEqual(miss('1만 2천 명 / 9곳', '12,000명이 쓰는 아홉 곳'), []);
  assert.deepEqual(miss('12월 17일 출시', '12월 16일 출시'), ['12월 17일']);
  assert.deepEqual(miss('① 고르기 / 2단계 맡기기', '숫자가 없는 글'), [], '순서 표시는 세지 않는다');
});
test('사진 줄 · 정보가 모자라거나 글에 없는 숫자면 고칠 것을 알려 준다', () => {
  const why = (line, text = post) => w.contentShotsWhy(w.contentCutsRead('사진 | 1 | ' + line + ' | 창가'), text);
  assert.equal(why('소금빵 / 겉은 바삭 / 속은 촉촉 / 소금은 위에 / 4,500원'), null);
  assert.match(why('소금빵 / 맛있음 / 바삭'), /정보가 2개뿐입니다. 짧은 정보 4~8개/);
  assert.equal(why('이렇게 고르세요 / 1. 갓 구운 것 @ 쟁반 / 2. 소금 보기 / 3) 만져 보기 / 4. 4,500원 내기'), null, '순서 번호는 글에 없어도 된다');
  assert.match(why('소금빵 / 겉은 바삭 / 속은 촉촉 / 소금은 위에 / 4,800원'), /‘4800’|‘4,800’/);
  assert.match(w.contentShotsWhy(null, post), /사진 줄이 없습니다/);
});
test('그림 지시문 · 들어갈 글은 한 글자도 바꾸지 않고 따옴표와 자리로 적고, 비교는 좌우로 놓는다', () => {
  const items = w.contentShotItems('AI 비서, 어디에 맡길까? @ 위쪽 하늘 / 가: 12월 10일 출시 @ 왼쪽 첫 가게 간판 / 가: 9곳 연결 / 나: 12월 16일 출시 / 나: 5곳 연결 / 결제는 내가 승인 @ 아래 계산대');
  const text = w.contentPromptOf({ n: 1, total: 3, items, shot: '종이로 만든 마을 지도', style: '종이 공예. 크림색 절반', gist: '두 비서가 나왔습니다.', version: 4 });
  for (const part of ['세로 4:5', 'jpg', '1MB 이하', '확정된 글 4판', '종이로 만든 마을 지도', '3장 모두 똑같이', '종이 공예. 크림색 절반', '제목(가장 크게) “AI 비서, 어디에 맡길까?” → 위쪽 하늘', '“가: 12월 10일 출시” → 왼쪽 첫 가게 간판', '“결제는 내가 승인” → 아래 계산대', '‘가’ 쪽은 왼쪽, ‘나’ 쪽은 오른쪽', '한 글자도 바꾸지 말고', '휴대폰에서 읽히게', '회사 로고']) assert.ok(text.includes(part), part);
  assert.match(text, /“나: 5곳 연결” → 오른쪽/);
});

// ── 흐름: 소식 계정 ──────────────────────────────────────────────
const newsRule = { about: 'AI 도구를 알려 줍니다', topics: 'AI 신기술, 새로 나온 도구' };
const checkNews = pass + '\n새 소식 | 일치 | 1월 13일 발표\n원문 확인 | 일치 | 발표 글을 열어 봄 https://example.com/news/1';
const newsDesk = async (t, more = {}) => { const s = await stage(t, { start: NIGHT, rule: newsRule, ...more }); s.id = await s.make(24 * 60, { ...(more.make ?? {}) }); return s; };
// 주제를 비운 저절로 만들기처럼
const quiet = async (t, more = {}) => { const s = await stage(t, { start: NIGHT, rule: newsRule, ...more }); await s.start({ topic: '', publish_at: s.f.now() + 86400 }); s.id = await s.assign(); return s; };
const live = async (s) => { for (const m of [1381, 1441, 1446, 1451]) await at(s, m); return posted(s); };

test('소식 · 기획이 오래된 소식을 내면 까닭을 알려 한 번 다시 고르게 하고, 새 소식이면 저절로 올라간다', async (t) => {
  const s = await quiet(t), { f, id } = s, task = (await s.get('duet', id)).brief.task;
  assert.match(task, /최근 3일\(2027-01-11~2027-01-14, 한국 날짜\)[\s\S]*후보 3개[\s\S]*공식 발표를 먼저[\s\S]*‘소식 \| 날짜 \| 원문 주소 \| 무엇이 새로운가’/);
  const no = await s.submit('duet', id, '기획\n' + news('2025-02-24'));
  assert.equal(no.again, true);
  assert.match(no.message, /아직 받지 않았습니다. 소식이 3일보다 오래됐습니다\(2월 24일\)/);
  assert.deepEqual([f.flow(id).active, f.row(id).duet], ['duet', null], '오래된 기획은 저장하지 않는다');
  assert.match((await s.get('duet', id)).brief.task, /고칠 점\(flow.feedback\)을 먼저 보세요/);
  await s.submit('duet', id, '기획\n' + news('2027-01-13'));
  assert.equal(f.flow(id).active, 'muse');
  await s.write('muse', id);
  assert.match((await s.get('dots', id)).brief.task, /기획에 적힌 주소를 웹에서 직접 열어[\s\S]*새 소식 · 원문 확인 · 구체적인 사실 · 비교나 판단 · 바로 해 볼 것/);
  await s.submit('dots', id, checkNews);
  assert.deepEqual(await live(s), [post]);
});
test('소식 · 다시 골라도 오래됐거나 줄이 없으면 글은 만들되, 피클이 보고해도 내 승인을 기다린다', async (t) => {
  for (const [last, why] of [[news('2025-02-24'), /소식이 3일보다 오래됐습니다/], ['주제: 요즘 도구', /‘소식’ 줄이 없습니다/]]) {
    const s = await quiet(t), { f, id } = s;
    await s.submit('duet', id, '기획\n' + news('2025-01-01'));
    assert.notEqual((await s.submit('duet', id, '기획\n' + last)).again, true, '두 번째는 더 돌려보내지 않는다');
    await s.write('muse', id);
    await s.submit('dots', id, checkNews);
    await s.as('pickle', 'ieum_post', { op: 'get', id });
    await s.submit('pickle', id, '확인했습니다');
    await f.cron();
    assert.equal(s.row().status, 'review');
    assert.match(s.row().note, why);
    assert.deepEqual(await live(s), []);
  }
});
test('소식 · 내가 주제를 적어 맡긴 글과 상관없음 계정은 날짜로 막지 않는다', async (t) => {
  const s = await newsDesk(t), { id } = s; // stage의 start는 주제 ‘소금빵’을 적는다
  assert.match((await s.get('duet', id)).brief.task, /주제는 사용자가 정했습니다[\s\S]*최근 3일/);
  assert.notEqual((await s.submit('duet', id, '기획: 소금빵')).again, true);
  await s.write('muse', id);
  assert.doesNotMatch((await s.get('dots', id)).brief.task, /새 소식/);
  await s.submit('dots', id, pass + '\n원문 확인 | 일치 | 열어 봄 https://example.com/news/1');
  assert.deepEqual(await live(s), [post]);
  const bakery = await stage(t, { start: NIGHT });
  await bakery.start({ topic: '', publish_at: bakery.f.now() + 86400 });
  const b = await bakery.assign();
  assert.notEqual((await bakery.submit('duet', b, '기획: 소금빵')).again, true);
  await bakery.write('muse', b);
  assert.doesNotMatch((await bakery.get('dots', b)).brief.task, /새 소식|원문 확인/);
  await bakery.submit('dots', b, pass);
  assert.deepEqual(await live(bakery), [post]);
});
test('소식 · 기획과 글을 한 비서가 맡으면 handoff의 소식 줄을 보고, 다시 고르게 할 때는 올린 글도 다시 쓴다', async (t) => {
  const s = await quiet(t, { roles: ['duet', 'dots'] }), { f, id } = s;
  assert.deepEqual([f.flow(id).team.plan, f.flow(id).team.write], ['duet', 'duet']);
  assert.match((await s.get('duet', id)).brief.task, /기획과 글을 함께[\s\S]*소식 줄/);
  assert.equal((await s.write('duet', id)).again, true);
  assert.equal(s.row().author, 'draft');
  await s.as('duet', 'ieum_post', { op: 'upload', id, text: post });
  await s.submit('duet', id, post, { handoff: '기획\n' + news('2027-01-13') });
  assert.equal(f.flow(id).active, 'dots');
  assert.match(JSON.stringify((await s.get('dots', id)).flow.inputs), /2027-01-13/, '검수에게 기획과 주소가 간다');
  await s.submit('dots', id, checkNews);
  assert.deepEqual(await live(s), [post]);
});

// ── 수준 판정 ────────────────────────────────────────────────────
test('수준 · 정해진 줄이 빠졌거나 ‘미확인’이면 피클이 보고해도 내 승인을 기다리고, 승인 카드에 무엇이 모자란지 보인다', async (t) => {
  for (const [answer, why] of [
    [pass.replace(/\n비교나 판단.*/, ''), /‘비교나 판단’이\(가\) 빠졌습니다/],
    [pass.replace(/바로 해 볼 것 \| 일치/, '바로 해 볼 것 | 미확인'), /‘바로 해 볼 것’을\(를\) 확인하지 못했습니다/],
  ]) {
    const s = await stage(t, { start: NIGHT }), id = await s.make(24 * 60);
    await s.submit('duet', id, '기획');
    await s.write('muse', id);
    await s.twice('dots', id, answer);
    await s.as('pickle', 'ieum_post', { op: 'get', id });
    await s.submit('pickle', id, '확인했습니다');
    await s.f.cron();
    assert.match(s.row().note, why);
    const [card] = (await s.overview()).posts;
    assert.equal(card.team.passed, false);
    assert.equal(card.level.rows.filter((r) => !r.ok).length, 1);
    assert.deepEqual(await live(s), []);
  }
});
test('수준 · 수준 줄만 있고 글의 사실을 본 줄이 없으면 합격으로 치지 않는다', async (t) => {
  const s = await stage(t, { start: NIGHT }), id = await s.make(24 * 60);
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.twice('dots', id, '합격' + level);
  assert.deepEqual(await live(s), []);
  assert.match(s.row().note, /합격 여부를 확인하지 못했습니다/);
});
test('수준 · ‘고칠 것’은 한 번 돌려보내고, 고친 글이 합격하면 저절로 올라가고 또 모자라면 내 승인이다', async (t) => {
  const thin = '고칠 것\n구체적인 사실 | 고칠 것 | 날짜와 숫자가 없음\n비교나 판단 | 고칠 것 | 없음\n바로 해 볼 것 | 일치 | 있음';
  for (const [second, count] of [[pass, 1], [thin, 0]]) {
    const s = await stage(t, { start: NIGHT }), id = await s.make(24 * 60);
    await s.submit('duet', id, '기획');
    await s.write('muse', id, '소금빵이 중요해지고 있습니다.');
    await s.submit('dots', id, thin);
    assert.equal(s.f.flow(id).active, 'muse');
    await s.write('muse', id);
    await s.submit('dots', id, second);
    assert.equal((await live(s)).length, count);
    if (!count) assert.match(s.row().note, /고칠 점이 남았습니다/);
  }
});
test('수준 · 검수에 고칠 점이 남아도 그림은 바로 부탁하고, 글은 내 승인을 기다린다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), bad = pass.replace('합격', '고칠 것').replace('비교나 판단 | 일치', '비교나 판단 | 고칠 것');
  await s.submit('duet', id, '기획');
  await s.write('muse', id); await s.submit('dots', id, bad);
  await s.f.cron();
  assert.equal(s.f.flow(id).photo_at, undefined, '고쳐 쓰는 동안에는 그리지 않는다');
  await s.write('muse', id); await s.submit('dots', id, bad);
  await s.f.cron();
  const cell = s.cells(id)[0];
  assert.ok(s.f.flow(id).photo_at, '더 고쳐 쓸 차례가 없으면 그림을 부탁한다');
  assert.deepEqual(s.asked(), [[cell.role, cell.id]]);
  assert.match((await s.get(cell.role, id)).brief.task, /그림 지시문/);
  await s.photo(cell.role, id);
  await at(s, 24 * 60 + 10);
  const p = (await s.overview()).posts[0];
  assert.deepEqual([p.status, p.images.length, p.undrawn], ['review', 1, undefined]);
  assert.match(p.note, /고칠 점이 남았습니다/);
  assert.deepEqual(posted(s), [], '저절로 올리지 않는다');
});
test('수준 · 게시 시각이 지난 글의 그림은 받아 본 비서에게는 두 시간을 주고, 보지도 않으면 30분 만에 넘긴다', async (t) => {
  for (const seen of [true, false]) {
    const s = await stage(t, { start: NIGHT, channels: ['instagram'], roles: ['duet', 'muse', 'dots', 'gemini'] }), id = await s.make(60), bad = pass.replace('합격', '고칠 것').replace('비교나 판단 | 일치', '비교나 판단 | 고칠 것'), { team: who } = s.f.flow(id);
    await at(s, 2 * 60);
    await s.submit(who.plan, id, '기획');
    for (let i = 0; i < 2; i++) { await s.write(who.write, id); await s.submit(who.check, id, bad); }
    await s.f.cron();
    const { role } = s.cells(id)[0], from = s.f.flow(id).photo_at;
    assert.ok(from);
    if (seen) s.f.sql.prepare("UPDATE ieum_attention SET seen=? WHERE scope='job' AND item_id=? AND role=? AND ref IS NOT NULL").run(s.f.now(), id, role);
    await s.wait(50);
    assert[seen ? 'equal' : 'notEqual'](s.cells(id)[0].role, role, seen ? '그리는 중에 빼앗지 않는다' : '받아 보지 않았으면 다른 비서에게 넘긴다');
    if (!seen) continue;
    await s.wait(80);
    assert.notEqual(s.cells(id)[0].role, role, '두 시간이 지나도 안 오면 넘긴다');
  }
});
test('수준 · 그림을 부탁할 때 요즘 오지 않는 비서의 칸은 지금 오는 비서에게 준다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'], roles: ['duet', 'muse', 'dots', 'gemini', 'grok'] }), id = await s.make(24 * 60), { team: who } = s.f.flow(id);
  await s.submit(who.plan, id, '기획');
  await s.write(who.write, id);
  assert.equal(s.cells(id)[0].role, 'dots');
  s.f.sql.prepare('INSERT INTO ieum_rest_native(owner,role,last_poll) VALUES(?,?,?)').run('test-owner', 'grok', s.f.now());
  await s.submit(who.check, id, pass);
  assert.equal(s.cells(id)[0].role, 'grok');
  assert.deepEqual(s.asked(), [['grok', s.cells(id)[0].id]]);
});
// 비서가 이음에 다녀간 때를 적는다(스스로 조회하는 앱과 같다)
const came = (s, role) => s.f.sql.prepare('INSERT INTO ieum_rest_native(owner,role,last_poll) VALUES(?,?,?) ON CONFLICT(owner,role) DO UPDATE SET last_poll=excluded.last_poll').run('test-owner', role, s.f.now());
test('수준 · 제때 오지 않아 그림을 놓친 비서가 다시 오면 그 비서에게 돌려주고, 부탁한 때를 새로 알린다', async (t) => {
  for (const seen of [false, true]) {
    const s = await stage(t, { start: NIGHT, channels: ['instagram'], roles: ['duet', 'muse', 'dots', 'gemini'] }), id = await s.make(60), { team: who } = s.f.flow(id);
    await at(s, 2 * 60);
    await s.submit(who.plan, id, '기획'); for (let i = 0; i < 2; i++) { await s.write(who.write, id); await s.submit(who.check, id, pass.replace('합격', '고칠 것').replace('비교나 판단 | 일치', '비교나 판단 | 고칠 것')); }
    await s.f.cron();
    const first = s.cells(id)[0].role;
    assert.ok(s.f.flow(id).photo_at);
    await s.wait(40);
    const next = s.cells(id)[0].role;
    assert.notEqual(next, first, '오지 않으면 넘긴다');
    const p = (await s.overview()).posts[0], handed = s.f.sql.prepare("SELECT max(at) AS at FROM ieum_manage WHERE kind='image'").get().at;
    assert.deepEqual(p.draw, { role: next, at: handed }, '처음 부탁한 때가 아니라 지금 맡은 비서에게 부탁한 때');
    assert.ok(handed > s.f.flow(id).photo_at);
    if (seen) s.f.sql.prepare("UPDATE ieum_attention SET seen=? WHERE scope='job' AND item_id=? AND role=? AND done IS NULL").run(s.f.now(), id, next);
    s.f.go(5); came(s, first); await s.f.cron();
    assert.equal(s.cells(id)[0].role, seen ? next : first, seen ? '받아 본 비서가 그리는 중이면 빼앗지 않는다' : '아직 아무도 시작하지 않았으면 돌려준다');
    if (seen) continue;
    assert.deepEqual(s.asked(), [[first, s.cells(id)[0].id]], '돌아온 비서를 새로 부른다');
    assert.match((await s.get(first, id)).brief.task, /그림 지시문/);
    await s.photo(first, id);
    assert.equal((await s.overview()).posts[0].images.length, 1);
  }
});
test('수준 · 그릴 비서가 없다고 한 글도 놓친 비서가 다시 오면 맡기고, 오기만 하고 그리지 않으면 두 번까지만 한다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'] }), id = await s.make(60), { team: who } = s.f.flow(id);
  await at(s, 2 * 60);
  await s.submit(who.plan, id, '기획'); await s.write(who.write, id); await s.submit(who.check, id, pass);
  await s.f.cron();
  const first = s.cells(id)[0].role;
  await s.wait(180);
  assert.equal(s.cells(id)[0].role, 'pickle', '모두 오지 않으면 나에게 부탁한다');
  await s.wait(60);
  assert.equal(s.cells(id)[0].role, 'pickle', '아무도 오지 않으면 그대로다');
  for (const again of [true, true, false]) {
    s.f.go(5); came(s, first); await s.f.cron();
    assert.equal(s.cells(id)[0].role, again ? first : 'pickle');
    await s.wait(60);
    assert.equal(s.cells(id)[0].role, 'pickle');
  }
});
test('수준 · 아직 그림을 부탁하지 않은 글은 내가 저장하면(고치지 않아도) 그때 그림을 부탁한다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), bad = pass.replace('합격', '고칠 것').replace('비교나 판단 | 일치', '비교나 판단 | 고칠 것');
  await s.submit('duet', id, '기획');
  for (let i = 0; i < 2; i++) { await s.write('muse', id); await s.submit('dots', id, bad); }
  // 앞 판(1.54.0까지)에서 그림을 부르지 않은 채 남은 글
  s.f.sql.exec("UPDATE ieum_job SET flow=json_remove(flow,'$.photo_at')");
  s.f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.lock')");
  const p = (await s.overview()).posts[0];
  assert.deepEqual([p.undrawn, p.draw], [true, undefined]);
  await s.content({ action: 'save', id: p.id, version: p.version, texts: p.texts, channels: p.channels, ai_label: true });
  const after = (await s.overview()).posts[0];
  assert.deepEqual([after.undrawn, after.prompts?.length > 0], [undefined, true]);
  assert.deepEqual(after.draw, { role: s.cells(id)[0].role, at: s.f.flow(id).photo_at }, '누구에게 언제 부탁했는지 화면에 알린다');
  assert.match((await s.get(s.cells(id)[0].role, id)).brief.task, /그림 지시문/);
});
test('수준 · 업데이트하기 전에 시작한 글은 옛 기준 그대로 저절로 올라간다', async (t) => {
  const s = await stage(t, { start: NIGHT, old: true, rule: newsRule }), id = await s.make(24 * 60);
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.submit('dots', id, '합격\n가격 4,500원 | 일치 | 원문 둘째 줄\n올릴 글만 있음 | 일치 | 없음');
  assert.deepEqual(await live(s), [post]);
});
test('원문 확인 · 소식 계정은 웹을 여는 비서를 검수로 먼저 고르고, 못 열었으면 내 승인이다', async (t) => {
  const cloud = { cloud: true, reach: { dots: 'server' } };
  assert.equal(w.contentTeam(view(['duet', 'muse'], cloud)).check, 'dots', '상관없음 계정은 지금대로');
  assert.equal(w.contentTeam(view(['duet', 'muse'], { ...cloud, web: true })).check, 'duet');
  assert.equal(w.contentTeam(view(['muse'], { ...cloud, web: true })).check, 'dots', '열 수 있는 비서가 없으면 서버 닷츠');
  const s = await quiet(t), { id } = s;
  await s.submit('duet', id, '기획\n' + news('2027-01-13'));
  await s.write('muse', id);
  await s.submit('dots', id, pass + '\n새 소식 | 일치 | 기획에 있음\n원문 확인 | 미확인 | 주소를 열지 못함');
  assert.deepEqual(await live(s), []);
  assert.match(s.row().note, /원문을 열어 보지 못했습니다/);
});

// ── 사진: 글이 확정된 뒤에 그린다 ──────────────────────────────────
const desk = async (t, { n = 3, ...more } = {}) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'], ...more }), id = await s.make(24 * 60);
  await s.submit('duet', id, '기획\n화풍 | 색연필 그림. 배경은 노을빛');
  return Object.assign(s, { id, draft: (text = post, cuts = shotLines(n)) => s.write('muse', id, text, cuts), ok: () => s.submit('dots', id, pass) });
};
const spec = (s) => JSON.parse(s.f.row(s.id).deliverables).filter((d) => d.photo);

test('그림 순서 · 검수가 합격하기 전에는 그릴 비서를 부르지 않고, 합격하면 확정된 글로 만든 지시문을 그대로 준다', async (t) => {
  const s = await desk(t), { f, id } = s;
  await s.draft();
  assert.deepEqual([s.asked(), spec(s).some((d) => d.prompt), f.flow(id).photo_at ?? null], [[], false, null]);
  assert.match((await s.get('dots', id)).brief.task, /사진 줄/);
  await s.ok();
  assert.deepEqual([s.cells(id).length, s.asked().map((x) => x[0])], [3, ['dots']]);
  const cells = spec(s), job = await s.get('dots', id);
  assert.match(cells[1].prompt, /2번 사진 · 모두 3장 · 확정된 글 \d+판[\s\S]*색연필 그림. 배경은 노을빛[\s\S]*“소금빵 둘”[\s\S]*“겉은 바삭” → 왼쪽 쟁반/);
  assert.equal(new Set(cells.map((d) => /4\. 화풍.*/.exec(d.prompt)[0])).size, 1, '세 장이 한 화풍');
  assert.match(job.brief.task, /줄이거나 바꾸지 말고 그대로 그림 도구에 넣으세요/);
  for (const d of cells) assert.ok(job.brief.task.includes(d.prompt), '지시문 전문');
  assert.equal(job.brief.plan, undefined, '글과 어긋날 수 있는 기획 초안은 주지 않는다');
});
test('그림 순서 · 세 장이 다 오고 볼 비서가 지시문과 맞춰 본 뒤에만 저절로 올라간다. 피클이 왔든 안 왔든 같다', async (t) => {
  for (const pickle of [false, true]) {
    const s = await desk(t), { f, id } = s;
    await s.draft();
    await s.ok();
    const one = await s.photo('dots', id, jpeg(), 1);
    if (pickle) { await s.as('pickle', 'ieum_post', { op: 'get', id }); await s.submit('pickle', id, '확인했습니다'); }
    await at(s, 1381);
    assert.equal(s.row().status, 'review', '한 장만으로 올리지 않는다');
    assert.match(s.row().note, /사진 3장 가운데 1장만 왔습니다/);
    const { version } = s.row();
    await at(s, 1386);
    assert.equal(s.row().version, version, '같은 상태면 다시 쓰지 않는다');
    // 늦으면 남은 사진은 다음 비서에게 넘어가 있다.
    const files = [one];
    for (const n of [2, 3]) files.push(await s.photo(s.cells(id)[n - 1].role, id, jpeg(1080, 1350, 400 + n * 100), n));
    const eyes = spec(s).map((d) => d.look), look = (await s.get(eyes[0], id)).brief.task; // 볼 비서도 늦으면 바뀐다. 그린 비서는 자기 사진을 보지 않는다
    assert.ok(eyes.every((r, i) => r && r !== s.cells(id)[i].role), String(eyes));
    assert.match(look, /아래 들어갈 글과 하나씩 맞춰[\s\S]*“소금빵 하나”[\s\S]*“가격은 4,500원”/);
    assert.match(look, /이름표 두세 개뿐[\s\S]*글자나 표만/);
    for (const [i, x] of files.entries()) await s.see(eyes[i], id, x, 'ok', '제목과 정보 4개가 목록과 같음');
    await at(s, 1391);
    assert.equal(s.row().status, 'scheduled', s.row().note);
    for (const m of [1441, 1446]) await at(s, m);
    assert.equal(posted(s).length, 1);
    assert.deepEqual(s.shown(), files);
  }
});
test('그림 순서 · 끝내 다 오지 않으면 온 사진만으로 올리지 않는다', async (t) => {
  const s = await desk(t), { id } = s;
  await s.draft();
  await s.ok();
  await s.see('duet', id, await s.photo('dots', id, jpeg(), 1));
  assert.deepEqual(await live(s), []);
  assert.equal(s.row().status, 'review');
});
test('사진 줄 · 글에 없는 숫자가 있으면 그림 전에 글 담당에게 한 번 되돌리고, 또 있으면 그 정보를 빼고 내 승인이다', async (t) => {
  const wrong = shotLines(1).replace('4,500원', '4,800원');
  const s = await desk(t, { n: 1 }), { id } = s;
  const no = await s.draft(post, wrong);
  assert.equal(no.again, true);
  assert.match(no.message, /1번 사진의 ‘4,?800’이\(가\) 올릴 글에 없습니다/);
  assert.equal(s.row().author, 'muse', '올린 글은 그대로 둔다');
  await s.submit('muse', id, post, { handoff: wrong });
  assert.equal(s.f.flow(id).active, 'dots');
  await s.ok();
  assert.doesNotMatch(spec(s)[0].prompt, /800/);
  await s.see('duet', id, await s.photo('dots', id));
  assert.deepEqual(await live(s), []);
  assert.match(s.row().note, /글에 없어 뺐습니다/);
  const fixed = await desk(t, { n: 1 });
  await fixed.draft(post, wrong);
  await fixed.submit('muse', fixed.id, post, { handoff: shotLines(1) });
  await fixed.ok();
  await fixed.see('duet', fixed.id, await fixed.photo('dots', fixed.id));
  assert.equal((await live(fixed)).length, 1);
});
test('확정한 뒤 글이 바뀌면 · 들어갈 글에 닿은 사진만 새 지시문으로 다시 그리고, 닿지 않으면 그대로 둔다', async (t) => {
  const lines = shotLines(2).split('\n'), cuts = [lines[0], lines[1].replace('가격은 4,500원', '버터가 가득')].join('\n');
  const s = await desk(t, { mode: 'review' }), { id, f } = s;
  await s.draft(post, cuts);
  await s.ok();
  const was = spec(s).map((d) => d.prompt), files = [await s.photo('dots', id, jpeg(), 1), await s.photo('dots', id, jpeg(1080, 1350, 500), 2)];
  for (const x of files) await s.see('duet', id, x);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다');
  await f.cron();
  const save = async (text) => { const p = (await s.overview()).posts[0]; await s.content({ action: 'save', id: p.id, version: p.version, texts: { all: text }, channels: ['instagram'], ai_label: true }); };
  await save(post + ' 오늘도 따끈합니다.');
  assert.deepEqual(spec(s).map((d) => d.prompt), was, '숫자와 무관한 고침');
  await save(post.replace('4,500', '4,800'));
  assert.match(spec(s)[0].prompt, /“가격은 4,800원”/);
  assert.equal(spec(s)[1].prompt, was[1]);
  assert.deepEqual(s.cells(id).map((d) => d.status), ['revision', 'submitted']);
  assert.match((await s.get('dots', id)).brief.task, /4,800원/);
});
test('고쳐 달라기 · 이어진 업무에서 글의 숫자가 바뀌면 그 사진만 다시 그리게 한다', async (t) => {
  const s = await desk(t, { n: 1, mode: 'review' }), { id, f } = s;
  await s.draft();
  await s.ok();
  await s.see('duet', id, await s.photo('dots', id));
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다');
  await f.cron();
  await s.content({ action: 'revise', id: s.row().id, version: s.row().version, feedback: '가격은 4,800원으로' });
  const next = f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id, task = (await s.get('muse', next)).brief.task;
  assert.notEqual(next, id);
  assert.match(task, /사용자의 고칠 점\(feedback\)을 반영해/);
  assert.equal(f.flow(next).std.given, true, '이미 정한 주제의 날짜를 다시 묻지 않는다');
  await s.write('muse', next, post.replace('4,500', '4,800'), shotLines(1).replace('4,500', '4,800'));
  for (const r of f.flow(next).sequence.filter((r) => !['muse', 'pickle'].includes(r))) if (f.flow(next).active === r) await s.submit(r, next, pass);
  assert.match(spec(s)[0].prompt, /4,800원/);
  assert.equal(s.cells(id)[0].status, 'revision');
});
test('시간 · 그리기와 보기 두 단계의 시간을 남기고 나눈다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), plain = await stage(t, { start: NIGHT }), one = await plain.make(24 * 60);
  assert.deepEqual([s.f.flow(id).tail, plain.f.flow(one).tail], [2, undefined]);
  // 23시간을 여섯으로 나누면 4시간 가까이. 아무도 안 오면 첫 차례를 그만큼 기다린 뒤 넘긴다.
  await off(s.f, 'gemini');
  assert.ok(s.f.flow(id).stage_minutes === undefined || s.f.flow(id).stage_minutes >= 30);
});

// ── 자동 설정과 최근 글 ───────────────────────────────────────────
test('자동 설정 · 소식 나이와 화풍을 저장하고, 두 칸을 모르는 옛 화면이 저장해도 앞에 고른 것이 남는다', async (t) => {
  const s = await stage(t, { rule: newsRule }), rule = async () => (await s.overview()).rule, save = (more) => s.content({ action: 'rule', ...about, ...newsRule, channels: ['threads'], mode: 'auto', ...more });
  let r = await rule();
  assert.deepEqual([r.news, r.news_now, r.style], [null, 3, '']);
  await save({ news: 30, style: '그림책 수채' });
  await save({});
  r = await rule();
  assert.deepEqual([r.news, r.news_now, r.style], [30, 30, '그림책 수채']);
  await save({ news: 0 });
  assert.equal((await rule()).news_now, 0);
  await assert.rejects(save({ news: 5 }), /3일, 7일, 30일/);
  // 1.36.0에서 저장한 설정에는 두 칸이 없다.
  s.f.sql.exec("UPDATE ieum_content_rule SET body=json_remove(body,'$.news','$.style')");
  assert.deepEqual([(await rule()).news, (await rule()).news_now], [null, 3]);
});
test('최근 글 · 세 곳에 올린 글은 한 줄로 묶고, 만드는 중인 글도 함께 주어 같은 주제를 되풀이하지 않는다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['threads', 'facebook'] }), id = await s.make(24 * 60);
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  assert.equal((await live(s)).length, 2);
  await s.start({ topic: '식빵' });
  await s.start({ topic: '바게트' });
  const { source } = (await s.f.api('/api/pickleplan', { action: 'list' })).plans.find((p) => /\[주제\] 바게트/.test(p.source));
  assert.equal(source.split('\n').filter((x) => /오늘 구운 소금빵/.test(x)).length, 1, source);
  assert.match(source, /(쓰레드·페이스북 페이지|페이스북 페이지·쓰레드) “오늘 구운/);
  assert.match(source, /만드는 중: 식빵/);
});

// ── 페이스북 페이지 번호 ─────────────────────────────────────────
test('페이스북 · 페이지 번호는 관리자 화면에만 가고, 비서와 다른 계정 줄에는 없다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['facebook', 'threads'] }), id = await s.make(24 * 60);
  const page = s.f.sql.prepare("SELECT account_id FROM ieum_social WHERE channel='facebook'").get().account_id, { accounts } = await s.overview();
  assert.deepEqual(accounts.map((a) => [a.channel, a.page]), [['instagram', undefined], ['threads', undefined], ['facebook', page], ['x', undefined]]);
  assert.match(page, /^\d+$/);
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const seen = JSON.stringify([await s.as(role, 'ieum_checkin', {}), await s.as(role, 'ieum_post', { op: 'get', id }), await s.get(role, id).catch(() => null)]);
    assert.ok(!seen.includes(page), role);
  }
});
