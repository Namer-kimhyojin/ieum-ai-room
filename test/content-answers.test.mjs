// 비서가 낸 답을 이음이 어떻게 읽는지: 검수 답의 모양, 숫자 맞추기, 사진 줄, 소식 줄. 그리고 비서 흉내(content-robot.mjs)로 24시간을 돌려 멀쩡한 글은 올라가고 모자란 글은 내 승인을 기다리는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NIGHT, at, jpeg, pass, post, posted, shotLines, stage, view } from './content-guard-fixture.mjs';
import { robots, check, facts, plan, shots, text } from './content-robot.mjs';
const read = (n) => readFileSync(n, 'utf8'), fns = ['contentCheckRead', 'contentCheckGaps', 'contentCutsLost', 'contentNewsRead', 'contentFigureSet', 'contentFigureMiss', 'contentShotsWhy', 'contentCutsRead', 'contentShotFit', 'contentLevelWhy', 'contentYears', 'managePick', 'contentTeam'];
const w = new Function('workers', 'roleNames', 'stamp', 'capabilityCan', 'CAPABILITIES', read('worker/manager.js') + '\n' + read('worker/content-stages.js') + '\n' + read('worker/content-level.js') + '\nreturn {' + fns.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }, () => 1_800_000_000, () => true, { kinds: {} });
const soon = { duet: 5, muse: 5, dots: 5 }, run = (t, say, more = {}) => robots(t, { every: soon, say, minutes: 1480, ...more });
const rows = check.split('\n').slice(1);

// ── 올라가면 안 되는 글 ──
test('사진 정보가 2개뿐인 줄을 두 번 내면 저절로 올라가지 않아야 한다', async (t) => {
  const r = await run(t, { shots: () => '사진 | 1 | 비서 고르기 / 9곳 연결 / 결제는 내가 | 마을' });
  assert.ok(r.log.some((x) => /정보가 2개뿐/.test(x)), '첫 번째는 돌려보냄');
  assert.equal(r.posted, 0, r.s.row().status);
});
test('세 장 가운데 두 장이 ‘없음’이어도 저절로 올라가지 않아야 한다', async (t) => {
  const r = await run(t, { shots: () => shots.split('\n')[0] + '\n사진 | 2 | 없음 | 마을 둘\n사진 | 3 | 없음 | 마을 셋' });
  assert.equal(r.posted, 0, r.s.row().status);
});
test('‘원문 확인 | 일치 | 주소는 열지 못함’이면 저절로 올라가지 않아야 한다', async (t) => {
  const r = await run(t, { check: () => check.replace('원문 확인 | 일치 | https://example.com/news/1', '원문 확인 | 일치 | 기획과 같음. 주소는 열지 못함') });
  assert.equal(r.posted, 0, r.s.row().status);
});
test('닷새 뒤에 올릴 글은 올라갈 때 소식이 3일을 넘지 않아야 한다', async (t) => {
  const s = await stage(t, { start: NIGHT, rule: { about: 'AI를 배웁니다', topics: 'AI 신기술' } }), { f } = s, day = 1440;
  await s.start({ topic: '', publish_at: f.now() + 5 * 86400 });
  const id = await s.assign();
  await s.submit('duet', id, '기획\n소식 | 2027-01-11 | https://example.com/a | 새 기능'); // 1월 14일에 기획, 1월 19일 게시 → 8일 된 소식
  await s.write('muse', id);
  await s.submit('dots', id, check.replace(/12월 10일 출시.*\n9곳.*\n/, '가격 | 일치 | 원문\n'));
  for (const m of [5 * day - 59, 5 * day + 1, 5 * day + 6]) await at(s, m);
  assert.deepEqual(posted(s), []);
});
test('고른 소식(첫 줄)이 오래됐으면 뒤에 적은 후보 줄이 새것이어도 다시 묻는다', () => {
  assert.ok(w.contentNewsRead('소식 | 2025-02-24 | https://a.com/old | 고른 이야기\n소식 | 2027-01-14 | https://a.com/new | 쓰지 않은 후보', 3, 1_799_900_000).why);
});

// ── 멀쩡한 글이 멈추지 않음 ──
const said = {
  '근거 뒤에 주소 칸': (x) => x.replace('발표문 첫 줄', '발표문 첫 줄 | https://example.com/news/1'), '끝에 한 문장': (x) => x + '\n\n고칠 것은 없습니다.',
  '소제목': (x) => x.replace('합격\n', '합격\n\n## 확인한 것\n'), '일치(괄호)': (x) => x.replace('9곳 | 일치', '9곳 | 일치(둘째 줄)'), '첫 줄 앞 제목': (x) => '# 업무 1 검수\n' + x,
  '검수 결과: 합격': (x) => x.replace('합격', '검수 결과: 합격'), '전각 막대 ｜': (x) => x.replaceAll('|', '｜'), '정해진 줄만 적음': (x) => x.replace(/12월 10일 출시.*\n9곳.*\n/, ''),
  '비교 또는 판단': (x) => x.replace('비교나 판단', '비교 또는 판단'), '사진 줄 하나 빠짐': (x) => x.replace(/사진 줄.*\n/, ''),
};
for (const [name, f] of Object.entries(said)) test('검수 답의 모양만 다르면(' + name + ') 받아 주거나 한 번 다시 내게 해야 한다', async (t) => {
  let n = 0;
  // 첫 답만 다르고, 다시 내라고 하면 정해진 모양으로 낸다.
  const r = await run(t, { check: () => (n++ ? check : f(check)) });
  assert.equal(r.posted, 3, r.s.row().note);
});
test('검수 답의 모양이 날마다 조금 다르면 사흘 만에 매일 글 만들기까지 멈춘다', async (t) => {
  const r = await robots(t, { every: { duet: 30, muse: 30, dots: 30 }, minutes: 6 * 1440, say: { check: () => check + '\n\n이상입니다.' } });
  const made = r.f.sql.prepare('SELECT count(*) AS n FROM ieum_content').get().n, rule = r.f.sql.prepare('SELECT problem FROM ieum_content_rule').get();
  assert.ok(made >= 6 && r.posted > 0, `엿새 동안 만든 글 ${made}건, 올라간 곳 ${r.posted}, 까닭: ${rule.problem}`);
});
const newsOk = (line) => w.contentNewsRead(line, 3, 1_799_900_000).why;
test('http 주소뿐인 원문도 받아야 한다', () => assert.equal(newsOk('소식 | 2027-01-14 | http://www.example.go.kr/1 | 새 제도'), null));
test('연도 없는 날짜, 전각 막대, ‘소식 줄’도 받거나 무엇이 틀렸는지 알려야 한다', () => {
  for (const x of ['소식 | 1월 14일 | https://a.com/1 | 새 기능', '소식 ｜ 2027-01-14 ｜ https://a.com/1 ｜ 새 기능', '소식 줄 | 2027-01-14 | https://a.com/1 | 새 기능']) assert.ok(newsOk(x) === null || /연도/.test(newsOk(x)), x + ' → ' + newsOk(x));
});

// ── 숫자 ──
for (const [line, body] of [['12.10 출시', '12월 10일 출시'], ['2026.12.10 출시', '12월 10일 출시'], ['12월 10일 시작', '12월 10~16일'], ['12곳', '열두 곳'], ['3주', '세 주'], ['4건', '네 건'], ['3편', '세 편'], ['2개 회사', '두 회사'], ['2,000만 명', '2천만 명'], ['1.2억', '1억 2천만'], ['7일', '일주일'], ['50%', '절반'], ['1/3', '3분의 1'], ['1️⃣ 고르기', '먼저 고르세요'], ['STEP 1 고르기', '먼저 고르세요'], ['방법 1: 고르기', '먼저 고르세요']])
  test('숫자 · 사진 ‘' + line + '’ = 글 ‘' + body + '’', () => assert.deepEqual(w.contentFigureMiss(line, w.contentFigureSet(body)), []));
test('숫자 · 사진의 ‘여덟 곳’이 글의 ‘9곳’과 다르면 짚어야 한다', () => assert.ok(w.contentFigureMiss('여덟 곳', w.contentFigureSet('9곳')).length));
test('사진 줄 · 앞에 번호(1.)가 붙거나 장면 칸이 빠진 줄을 조용히 버리지 않아야 한다', () => {
  assert.ok(w.contentCutsRead('1. 사진 | 1 | 제목 / ' + facts + ' | 마을'));
  const cuts = w.contentCutsRead(shots.replace(' | 종이 마을 2', ''));
  assert.ok(cuts.length === 3 || w.contentShotsWhy(cuts, text), cuts.length + '장만 남고 아무 말이 없음');
});

// ── 담당 ──
test('소식 글의 검수를 넘길 때 웹을 못 여는 서버 닷츠를 먼저 고르지 않아야 한다', () => {
  const v = { ...view(['duet', 'muse', 'gemini', 'grok'], { cloud: true, reach: { dots: 'server' } }), waits: [], life: {} }, seat = w.contentTeam({ ...v, web: true });
  assert.notEqual(seat.check, 'dots');
  const flow = { std: { news: 3 }, team: { plan: seat.plan, write: seat.write, check: seat.check }, sequence: [...seat.order, 'pickle'], active: seat.check };
  const job = { roles: JSON.stringify(seat.order), flow: JSON.stringify(flow), duet: null, muse: 'x', dots: null, gemini: 'x', grok: null };
  assert.notEqual(w.managePick(v, { job, from: seat.check }).to, 'dots');
});

// ── 24시간 흐름과 고비 ──
const P = { duet: 60, muse: 60, dots: 60 }, phone = (s) => s.f.phone(['duet', 'muse', 'dots', 'gemini', 'grok']);
const c = (f) => ({ check: () => f(check) });
for (const [name, o] of Object.entries({
  '5분마다': { every: { duet: 5, muse: 5, dots: 5 } }, '1시간마다': { every: P }, '4시간마다': { every: { duet: 240, muse: 240, dots: 240 } },
  '뮤즈 안 옴': { every: { ...P, muse: 0 } }, '듀엣 안 옴': { every: { ...P, duet: 0 } }, '다섯 가운데 닷츠·제미나이 안 옴': { every: { ...P, dots: 0, gemini: 0, grok: 60 } },
  '표·굵은 글씨': { every: P, say: c(() => '합격\n| 항목 | 결과 | 근거 |\n|---|---|---|\n' + rows.map((x) => '| **' + x.split(' | ')[0] + '** | ' + x.split(' | ').slice(1).join(' | ') + ' |').join('\n')) },
  '줄 순서·번호·일치함': { every: P, say: c(() => '합격입니다.\n' + [...rows].reverse().map((x, i) => i + 1 + '. ' + x.replace('| 일치 |', '| 일치함 |')).join('\n')) },
  '날짜 2027.01.13': { every: P, say: { plan: (now, flow) => plan(now, flow).replace(/2027-(\d\d)-(\d\d)/, '2027.$1.$2') } },
})) test('24시간 · ' + name + ' · 피클 없이 세 곳에 올라감', async (t) => { const r = await robots(t, { ...o, setup: phone, minutes: 1480 }); assert.equal(r.posted, 3, r.log.join('\n')); });
test('24시간 · 기획·사진 줄·검수·사진 확인이 한 번씩 어긋나도 1시간마다면 올라감', async (t) => {
  const n = {}, first = (k, bad, good) => (n[k] = (n[k] ?? 0) + 1) === 1 ? bad : good;
  const r = await robots(t, { every: P, setup: phone, minutes: 1480, say: { plan: (now) => first('p', '기획만', plan(now)), shots: () => first('s', '없음', shots), check: () => first('c', '고칠 것\n9곳 | 고칠 것 | 8곳', check) } });
  assert.equal(r.posted, 3, r.log.join('\n'));
});
const desk = async (t, more = {}) => { const s = await stage(t, { start: NIGHT, channels: ['instagram', 'threads'], ...more }), id = await s.make(24 * 60); await s.submit('duet', id, '기획'); await s.write('muse', id, post, shotLines(2)); await s.submit('dots', id, pass); return { s, id, f: s.f }; };
for (const [when, m, ok] of [['게시 30분 전', 1410, 1441], ['게시 30분 뒤', 1470, 1476], ['게시 2시간 뒤(낮)', 1560, 1566]]) test('늦은 사진 · ' + when + '에 모두 오고 확인되면 저절로 올라감', async (t) => {
  const { s, id } = await desk(t);
  await at(s, 1381); await at(s, m - 5);
  assert.match(s.row().note ?? '', /사진|^$/);
  const files = []; for (const n of [1, 2]) files.push(await s.photo(s.cells(id)[n - 1].role, id, jpeg(1080, 1350, 400 + n), n));
  for (const x of files) await s.see(JSON.parse(s.f.row(id).deliverables)[0].look, id, x);
  for (const x of [m, ok, ok + 5, ok + 10]) await at(s, x);
  assert.equal(posted(s).length, 2, s.row().status + ' ' + s.row().note);
});
test('겹쳐 실행된 점검 · 예약과 게시 때 셋이 함께 돌아도 한 번씩만 올라감', async (t) => {
  const { s, id, f } = await desk(t), files = [];
  for (const n of [1, 2]) files.push(await s.photo('dots', id, jpeg(1080, 1350, 400 + n), n));
  for (const x of files) await s.see('duet', id, x);
  for (const m of [1381, 1386, 1441, 1446, 1451]) { f.at(m); await Promise.all([f.cron(), f.cron(), f.cron()]); }
  assert.equal(posted(s).length, 2);
});
test('겹쳐 온 검수 · 합격과 고칠 것이 함께 와도 고칠 것이 묻히지 않음', async (t) => {
  const s = await stage(t, { start: NIGHT }), id = await s.make(24 * 60);
  await s.submit('duet', id, '기획'); await s.write('muse', id);
  const no = '고칠 것\n가격 | 고칠 것 | 5,000원', [, late] = await Promise.allSettled([s.submit('dots', id, pass), s.submit('dots', id, no)]);
  assert.equal(late.status, 'rejected', '진 쪽은 저장되지 않았다고 듣는다');
  await s.submit('dots', id, no); // 다시 열어 보고 다시 냄
  for (const m of [1381, 1441, 1446]) await at(s, m);
  assert.deepEqual(posted(s), []);
});
test('다시 내기 · 돌려받은 비서를 이음이 다시 부르고, 내 화면의 단계도 그대로', async (t) => {
  const s = await stage(t, { start: NIGHT, rule: { about: 'AI를 배웁니다', topics: 'AI 신기술' } }), { f } = s;
  await phone(s); await s.start({ topic: '', publish_at: f.now() + 86400 });
  const id = await s.assign(); await f.cron();
  const v = f.flow(id).version, bad = { id, version: v, text: '기획만' };
  assert.equal((await s.as('duet', 'ieum_submit', bad)).again, true);
  const twice = await s.as('duet', 'ieum_submit', bad);
  f.go(5); await f.cron();
  assert.equal(f.open('duet').length, 1, '다시 부름');
  assert.equal(twice.again, true, '똑같이 다시 보내도 까닭을 다시 듣는다');
});
test('고칠 점이 남은 사진은 두 번 다시 그린 뒤 내 승인', async (t) => {
  const { s, id } = await desk(t), look = JSON.parse(s.f.row(id).deliverables)[0].look;
  const two = await s.photo('dots', id, jpeg(1080, 1350, 444), 2); await s.see(look, id, two);
  for (let i = 0; i < 3; i++) { const x = await s.photo('dots', id, jpeg(1080, 1350, 500 + i), 1); await s.see(look, id, x, 'fix', '글자가 틀림'); s.f.go(15); await s.f.cron(); }
  for (const m of [1381, 1441, 1446]) await at(s, m);
  assert.deepEqual(posted(s), []);
  assert.match(s.row().note, /글자가 틀림/);
});
test('그릴 비서가 없음 · 내가 모두 올리면 검수 합격한 글은 저절로 올라감', async (t) => {
  const s = await stage(t, { start: NIGHT, roles: ['duet', 'muse'], channels: ['instagram'] }), id = await s.make(24 * 60), { team } = s.f.flow(id);
  if (team.plan !== team.write) await s.submit(team.plan, id, '기획');
  await s.write(team.write, id, post, shotLines(2)); await s.submit(team.check, id, pass);
  const role = s.cells(id)[0].role;
  if (role !== 'pickle') await s.as(role, 'ieum_files', { op: 'submit', deliverable_id: s.cells(id)[0].id, fallback_text: '못 만듭니다', reason: '없음' });
  assert.equal(s.cells(id)[0].role, 'pickle');
  for (const n of [1, 2]) await s.ownCell(id, n, jpeg(1080, 1350, 500 + n));
  for (const m of [1381, 1391, 1441, 1446]) await at(s, m);
  assert.equal(posted(s).length, 1, s.row().status + ' ' + s.row().note);
});
test('검수에 답이 없어 건너뛴 닷츠에게 그림을 또 맡겨 4시간을 쓰지 않아야 한다', async (t) => {
  const r = await robots(t, { every: { duet: 60, muse: 60, dots: 0, gemini: 60, grok: 60 }, setup: (s) => s.f.phone(['duet', 'muse', 'dots', 'gemini', 'grok']), minutes: 1000 });
  assert.ok(!r.log.some((x) => /챙김 .* image dots/.test(x)), r.log.filter((x) => /dots|사진 1/.test(x)).join('\n'));
});
test('돌려받은 답을 똑같이 다시 보내면 ‘다시 내라’는 까닭도 다시 들어야 한다', async (t) => {
  const s = await stage(t, { start: NIGHT, rule: { about: 'AI를 배웁니다', topics: 'AI 신기술' } });
  await s.start({ topic: '', publish_at: s.f.now() + 86400 });
  const id = await s.assign(), bad = { id, version: s.f.flow(id).version, text: '기획만' };
  await s.as('duet', 'ieum_submit', bad);
  assert.equal((await s.as('duet', 'ieum_submit', bad)).again, true);
});
test('사진 세 장 중 두 장이 끝내 안 온 글이 쌓여도 매일 글 만들기는 이어져야 한다', async (t) => {
  // 그리는 비서가 1번만 내고 나머지는 못 낸다
  const r = await robots(t, { every: { duet: 30, muse: 30, dots: 0 }, minutes: 10 });
  const { s, f } = r, made = [];
  for (let d = 0; d < 5; d++) {
    f.at(10 + d * 1440); await f.cron(); f.go(70); await f.cron();
    const id = f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id; if (!id || made.includes(id)) continue;
    made.push(id);
    const { team } = f.flow(id);
    if (team.plan !== team.write) await s.submit(team.plan, id, plan(f.now()));
    await s.write(team.write, id, text, shots); await s.submit(team.check, id, check);
    const p = s.cells(id)[0].role; await s.photo(p, id, jpeg(1080, 1350, 400 + d), 1);
    for (let m = 0; m < 1360; m += 60) { f.go(60); await f.cron(); }
  }
  assert.equal(made.length, 5, '만든 업무 ' + made.length + ' · ' + f.sql.prepare('SELECT problem FROM ieum_content_rule').get().problem);
});

// ── 다시 내기 ──
const newsDesk = async (t, more = {}) => { const s = await stage(t, { start: NIGHT, rule: { about: 'AI를 배웁니다', topics: 'AI 신기술' }, ...more }); await s.start({ topic: '', publish_at: s.f.now() + 86400 }); const id = await s.assign(); return { s, id, f: s.f }; };
const good = (day = '2027-01-13') => '기획\n소식 | ' + day + ' | https://example.com/news/1 | 새 기능', sure = pass + '\n새 소식 | 일치 | 1월 13일\n원문 확인 | 일치 | https://example.com/news/1';
test('다시 내기 · 빠진 줄의 이름을 적어 검수 비서에게 한 번만 돌려주고, 또 빠지면 그 이름으로 내 승인을 기다린다', async (t) => {
  const { s, id, f } = await newsDesk(t), short = sure.replace(/\n원문 확인.*/, '').replace(/\n바로 해 볼 것.*/, '');
  await s.submit('duet', id, good()); await s.write('muse', id);
  const r = await s.submit('dots', id, short);
  assert.equal(r.again, true);
  assert.match(r.message, /빠진 줄: ‘원문 확인’, ‘바로 해 볼 것’/);
  assert.equal(f.flow(id).active, 'dots');
  assert.match((await s.get('dots', id)).brief.task, /앞서 낸 답은 받지 못했습니다/);
  assert.notEqual((await s.submit('dots', id, short)).again, true);
  await at(s, 1381);
  assert.equal(s.row().status, 'review');
  assert.match(s.row().note, /‘원문 확인’, ‘바로 해 볼 것’/);
  for (const m of [1441, 1446]) await at(s, m);
  assert.deepEqual(posted(s), []);
});
test('다시 내기 · 고친 글이 다시 오면 검수 비서에게도 기회를 다시 한 번 준다. ‘고칠 것’은 모양이 틀려도 바로 글 담당에게 간다', async (t) => {
  const { s, id, f } = await newsDesk(t);
  await s.submit('duet', id, good()); await s.write('muse', id);
  assert.equal((await s.submit('dots', id, '합격')).again, true);
  assert.notEqual((await s.submit('dots', id, '고칠 것\n가격 | 고칠 것 | 5,000원')).again, true);
  assert.equal(f.flow(id).active, 'muse');
  await s.write('muse', id);
  assert.equal((await s.submit('dots', id, '합격')).again, true);
  await s.submit('dots', id, sure);
  for (const m of [1381, 1441, 1446]) await at(s, m);
  assert.deepEqual(posted(s), [post]);
});
test('다시 내기 · 사진 줄은 모자란 번호만 다시 내도 나머지가 그대로 남는다', async (t) => {
  const s = await stage(t, { start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), three = shotLines(3).split('\n');
  await s.submit('duet', id, '기획');
  const r = await s.write('muse', id, post, [three[0], '사진 | 2 | 소금빵 / 겉은 바삭 | 식탁', three[2]].join('\n'));
  assert.equal(r.again, true);
  assert.match(r.message, /2번/);
  await s.write('muse', id, post, three[1]);
  assert.deepEqual([s.f.flow(id).active, s.f.flow(id).shots.cuts.map((c) => c.at), s.f.flow(id).shots.why], ['dots', [1, 2, 3], undefined]);
  await s.submit('dots', id, pass);
  assert.equal(s.cells(id).length, 3);
});
test('사진 줄 · 버린 줄이 두 번째에도 남으면 그 까닭과 함께 내 승인을 기다린다', async (t) => {
  const r = await run(t, { shots: () => shots.replace(' | 종이 마을 2', '') });
  assert.equal(r.posted, 0);
  assert.match(r.s.row().note, /2번 사진 줄에 장면이 없습니다/);
});
test('소식 · 하루 앞서 만드는 글은 사흘 된 소식도 올라가고, 닷새 뒤 글은 까닭을 보이며 내가 승인하면 올라간다', async (t) => {
  const { s, id } = await newsDesk(t);
  await s.submit('duet', id, good('2027-01-11')); await s.write('muse', id); await s.submit('dots', id, sure);
  for (const m of [1381, 1441, 1446]) await at(s, m);
  assert.deepEqual(posted(s), [post]);
  const far = await stage(t, { start: NIGHT, rule: { about: 'AI를 배웁니다', topics: 'AI 신기술' } });
  await far.start({ topic: '', publish_at: far.f.now() + 5 * 86400 });
  const b = await far.assign();
  await far.submit('duet', b, good('2027-01-11')); await far.write('muse', b); await far.submit('dots', b, sure);
  await at(far, 5 * 1440 - 59);
  assert.match(far.row().note, /올리는 날에는 8일 지난 소식입니다\(1월 11일\)/);
  await far.content({ action: 'approve', id: far.row().id, version: far.row().version });
  for (const m of [5 * 1440 + 1, 5 * 1440 + 6]) await at(far, m);
  assert.deepEqual(posted(far), [post]);
});
test('담당 · 세 명 가운데 검수 비서가 안 오면 기획만 한 비서가 검수해 올라간다. 글을 쓴 비서는 검수하지 않는다', async (t) => {
  const r = await robots(t, { every: { duet: 60, muse: 60, dots: 0 }, setup: (s) => s.f.phone(['duet', 'muse', 'dots']), paints: ['muse', 'gemini', 'grok'], minutes: 1480 }), id = r.f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id, { team } = r.f.flow(id);
  assert.notEqual(team.check, team.write);
  assert.ok(team.check, r.log.join('\n'));
  assert.equal(r.posted, 3, r.log.join('\n'));
});

// ── 느슨하게 읽다가 합격으로 잘못 읽지 않음 ──
const line = (x) => '합격\n' + x, base = line('날짜 | 일치 | 원문');
test('읽기 · 반대 뜻이나 애매한 말이 하나라도 있으면 합격이 아니다', () => {
  for (const x of ['합격 아님\n합격\n날짜 | 일치 | 원문', '고칠 것이 있습니다\n합격\n날짜 | 일치 | 원문', '결론: 합격 보류\n날짜 | 일치 | 원문', '검수 결과: 불합격\n날짜 | 일치 | 원문', '합격(가격 빼고)\n날짜 | 일치 | 원문', '조건부 합격\n날짜 | 일치 | 원문',
    line('## 가격은 사천 원\n날짜 | 일치 | 원문'), line('날짜 | 일치(원문은 사천 원) | 원문'), line('날짜 | 일치(원문은 15일) | -'), line('날짜 | 일치(일부) | -'), line('날짜 | 일치(원문 미확인) | -'), line('날짜 | 거의 일치 | 원문'), line('날짜 | 일치함? | 원문'), line('날짜 | 고칠 것 없음 | 원문'),
    line('날짜 | 일치 | 원문 | 고칠 것'), line('날짜 | 일치 | 원문 | 14일은 틀림'), base + '\n이상입니다. 다만 가격은 확인하세요.', base + '\n고칠 것은 가격입니다.', base + '\n고칠 것은 없습니다만 가격을 보세요', base + '\n불합격', base + '\n검수 결과: 고칠 것', base + '\n# 고칠 것\n- 가격', base + '\n가격│고칠 것│4,000원']) {
    const v = w.contentCheckRead(x);
    assert.ok(!v.ok || v.unknown.length, x);
  }
  for (const x of ['이상입니다.', '이상 없습니다.', '고칠 것은 없습니다.', '검수를 마쳤습니다. 감사합니다.']) assert.equal(w.contentCheckRead(base + '\n' + x).ok, true, x);
  for (const x of ['날짜 | 일치(세 번째 문단) | 원문', '날짜 | 일치(원문과 같음) | 원문 | https://example.com/1', '날짜 │ 일치 │ 원문']) assert.equal(w.contentCheckRead(line(x)).ok, true, x);
});
test('숫자 · 다르게 적은 같은 수는 넘기고, 비슷해 보여도 다른 수는 짚는다', () => {
  const miss = (a, b) => w.contentFigureMiss(a, w.contentFigureSet(b));
  for (const [a, b] of [['12월 10일 출시', '12월 16일'], ['4,500원', '4,000원'], ['2026.12.10', '2025년 12월 10일'], ['12.10 출시', '12월 16일'], ['3.5배', '3배'], ['1.2억', '1억 3천만'], ['오전 9시', '오후 9시'], ['세 시', '네 시'], ['세 곳', '4곳'], ['2/3', '3분의 1'], ['5.6 모델', '5.5 모델'], ['3만원', '3만 5천원'], ['5천명', '5백명'], ['포인트 5개', '네 개'], ['단계 3가지', '네 가지'], ['12월 10일·11일', '12월 10일']]) assert.ok(miss(a, b).length, a + ' ≠ ' + b);
  for (const [a, b] of [['열두 곳', '12곳'], ['한 번에', '여러 곳'], ['네 앱', '당신의 앱'], ['3만 원', '30,000원'], ['1만 2,000원', '12,000원'], ['12월 10~16일', '12월 10일부터 16일까지'], ['9시', '오후 9시'], ['21:00', '밤 9시'], ['09:30', '오전 9시 반'], ['3천만', '3,000만'], ['팁 3', '팁'], ['포인트 5개', '다섯 개']]) assert.deepEqual(miss(a, b), [], a + ' = ' + b);
});

// ── 옳은 답과 틀린 답 ── 받아도 되는 모양만 합격으로 읽는다. 애매하면 다시 묻고, 그래도 같으면 내 승인을 기다린다.
const seat = { std: { news: 3 }, news: { date: '2027-01-14', url: 'x' }, team: { plan: 'duet', write: 'muse', check: 'dots' }, sequence: ['duet', 'muse', 'dots', 'pickle'] };
const rest = '\n새 소식 | 일치 | 1월 14일\n구체적인 사실 | 일치 | 날짜 2개와 숫자 3개\n비교나 판단 | 일치 | 5곳 안쪽이면 무료로 충분\n바로 해 볼 것 | 일치 | 가입해 보기\n올릴 글만 있음 | 일치 | 안내 문장 없음';
const fact = (x) => '합격\n12월 10일 출시 | ' + x + '\n원문 확인 | 일치 | https://example.com/news/1' + rest, open = (x) => '합격\n12월 10일 출시 | 일치 | 발표문 첫 줄\n원문 확인 | ' + x + rest;
const passes = (x) => { const c = w.contentCheckRead(x); return c.ok && !c.unknown.length && !w.contentLevelWhy(seat, { dots: x, flow: JSON.stringify(seat) }, c) && !w.contentCheckGaps(seat, x); };
const URL1 = 'https://example.com/news/1', item = (name, proof) => fact('일치 | 발표문').replace(/\n.*?\n/, '\n' + name + ' | 일치 | ' + proof + '\n'), swap = (name, proof) => fact('일치 | 발표문').replace(new RegExp('\n' + name + ' \\| .*'), '\n' + name + ' | 일치 | ' + proof);
const right = [
  fact('일치 | 발표문 첫 줄'), fact('일치 | 공식 발표 셋째 문단'), fact('일치 | 하루비서 출시 글 둘째 문단'), fact('일치 | 원문에 12월 10일이라고 적힘'), fact('일치함 | 발표문'), fact('일치합니다. | 발표문'), fact('**일치** | 발표문'), fact('일치 ✅ | 발표문'), fact('✅ 일치 | 발표문'),
  fact('일치(둘째 줄) | 발표문'), fact('일치(3번째 문단) | 발표문'), fact('일치(원문과 같음) | 발표문'), fact('일치(발표문 둘째 문단 참고) | 원문'), fact('일치(하단 표) | 원문'), fact('일치(2쪽 표 3) | 자료'), fact('일치(' + URL1 + ') | 발표문'),
  fact('일치 | 발표문 | 첫 문단 셋째 줄'), fact('일치 | 발표문 | ' + URL1), fact('일치 | 발표문').replace('합격', '✅ 합격'), fact('일치 | 발표문').replace('합격', '검수 결과: 합격입니다.'),
  open('일치 | ' + URL1), open('일치 | ' + URL1 + ' 본문을 빠짐없이 대조함, 오류 없음'), open('일치 | ' + URL1 + ' 에서 잘못된 점 없음'), ...['원문과 차이 없이 같음 ' + URL1, URL1 + ' 원문과 맞춰 봄. 오류 없음', '로그인 새 기능 발표문 첫 줄 ' + URL1, '주소 두 곳을 모두 열어 봄 ' + URL1 + ' https://example.com/news/2', '오류 수정 발표문을 읽음 ' + URL1, '제한 해제 발표문을 읽음 ' + URL1, URL1 + ' 열람함', URL1 + ' 열람', URL1 + ' 접속해 봄', '직접 열어 봄: ' + URL1, URL1 + ' 원문 끝까지 읽음', URL1 + ' 원문을 빠지지 않고 읽음', '새 요금 발표문을 읽음 ' + URL1, '회사 블로그 글을 열어 읽음 ' + URL1].map((x) => open('일치 | ' + x)), open('일치(첫 문단) | ' + URL1),
  // 근거에 값이 그대로 있거나 본 자리만 있음
  ...['12월 9일 발표문 첫 줄', '12월 11일자 기사 첫 문단', '2026년 12월 10일', '원문: 출시일 12월 10일', '발표문 첫 줄, 12월 10일(수)', '12월 10일 출시, 발표는 12월 9일', '하루비서가 12.10 출시한다고 적힘', '원문과 다른 점 없음', '2쪽 둘째 문단', '공식 블로그 첫 문단에 12월 10일부터 제공이라고 적힘', '발표문에 적힌 출시일과 같음', '3~4번째 문단', URL1].map((x) => fact('일치 | ' + x)),
  ...[['9곳', '발표문: 은행 3곳, 카드 6곳'], ['9곳', '발표문에 아홉 곳'], ['9곳과 연결', '발표문 표에 9개'], ['월 9,900원', '요금 안내에 9900원'], ['9,900원', '첫째 표 9,900원'], ['이름 하루비서', '발표문 제목'], ['카드 없이 가입', '원문 둘째 줄에 카드 없이 가입이라고 적힘'], ['12월 10일 출시 예정', '원문에 12월 10일 출시 예정이라고 적힘'], ['12월 10일 발표', '12월 10일 발표문 제목']].map(([a, b]) => item(a, b)),
  fact('일치 | 발표문') + '\n이대로 올려도 됩니다.', swap('올릴 글만 있음', '안내 없음'), swap('올릴 글만 있음', '안내 문장이 섞이지 않음'), swap('올릴 글만 있음', '본문만 있음'), swap('새 소식', '어제'), swap('비교나 판단', '다른 도구와 견줌'), swap('구체적인 사실', '빠진 것 없음'),
];
const wrong = [
  ...['원문과 반대', '접속 실패', '원문 접속 실패', '기억으로 확인', '짐작', '거짓', '로그인 벽에 막힘', '원문은 작년', '원문은 듀엣사 발표', '일부', '부분 일치', '원문 없음', '원문과 다름', '12월 16일', '아마도', '첫 줄만', '확인 필요'].map((x) => fact('일치(' + x + ') | 발표문')),
  ...['12월 10일 | 12월 16일', '발표문 | 접속 실패', '발표문 | 원문과 반대', '발표문 | 5,000원', '발표문 | 하루비서', '발표문에는 12월 16일', '발표문과 다름', '원문과 반대', '원문을 열지 못함', '접속 실패', '기억으로 적음'].map((x) => fact('일치 | ' + x)),
  ...['일치(접속 실패) | ' + URL1, '일치(로그인 벽) | ' + URL1, '일치(기획 글만 봄) | ' + URL1, '일치(접속 차단됨) | ' + URL1, '일치 | 검색 결과 요약으로 대신함', '일치 | ' + URL1 + ' 검색 요약으로 확인', '일치 | 404 페이지', '일치 | ' + URL1 + ' 404 페이지', '일치 | 접근 제한', '일치 | 기획의 근거와 같음',
    '일치 | 원문과 반대', '일치 | ' + URL1 + ' 로그인 필요', '일치 | ' + URL1 + ' | 접속 실패', '일치 | 오류 없이 열리지 않음', '일치 | -', '일치'].map(open),
  // 원문 확인: 열지 못했거나, 주소가 없거나, 뜻을 모르는 말이 섞임
  ...['발췌 기준 대조 완료(외부 원문 독립 확인 보류)', ...['발췌 기준 대조 완료', '외부 원문 독립 확인 보류', '본문이 비어 있음', 'access denied', 'timeout', '500 오류', '확인 필요', '확인 예정', '삭제된 기사', '페이지 없음', '캐시로 봄', '제목만 봄', '유료 기사라 앞부분만 읽음', '검색 결과로 확인', '다른 기사로 확인', '접속 안됨', '접속불가', '열어 봐야 함', '열었는데 내용이 이상함', '열지 않음'].map((x) => URL1 + ' ' + x),
    '원문과 차이 없이 같음', '원문과 맞춰 봄. 오류 없음', '발표문 첫 줄', '열어 봄', '기획 담당이 원문을 봤음', '넘겨받은 원문 요지', '발표문을 요약한 글'].map((x) => open('일치 | ' + x)),
  // 사실: 값이 다르거나, 원문에 없거나, 분명하지 않음
  ...['원문에 없음', '원문에 없는 내용', '원문에 안 나옴', '원문에는 1월 출시', '원문은 작년 일', '원문 미게재', '', '-', '출처 없음', '추가 확인 필요', '확인 예정', '일부만 일치', '글만 보고 판단', '원문 삭제됨', '원문보다 과장됨', '원문은 다른 회사 발표', '원문은 듀엣사 발표', '원문은 듀엣사 기사', '발표문에는 12월 출시', '12월 10일인지 확인 필요', '12월 10일이 아님', '12월 10일은 발표일이고 출시는 내년', '12월 10일, 원문은 12월 16일', '2024년 12월 10일', '2024년 12월 9일 발표문 첫 줄', '기획 글 첫 줄', '작년 발표문 첫 줄', '발췌 기준 대조 완료(외부 원문 독립 확인 보류)'].map((x) => fact('일치 | ' + x)),
  ...[['9곳', '발표문에는 일곱 곳'], ['9곳과 연결', '발표문에는 7개'], ['9곳', '은행 3곳, 카드 5곳'], ['30% 빨라짐', '발표문은 20퍼센트'], ['9,900원', '발표문은 1만 2천 원'], ['5명 참여', '6명'], ['12월 10일 발표', '12월 9일 발표문 첫 줄'], ['9곳, 월 9,900원', '원문에 9곳']].map(([a, b]) => item(a, b)),
  swap('올릴 글만 있음', '안내 문장이 있음'), swap('올릴 글만 있음', '인사말이 섞여 있음'), swap('올릴 글만 있음', '확인 필요'), swap('새 소식', '2024년 기사'), swap('새 소식', '새 소식 아님'), swap('비교나 판단', '없음'), swap('구체적인 사실', '부족함'), swap('바로 해 볼 것', '할 일이 없음'), swap('구체적인 사실', '숫자는 못 찾음'),
  '합격\n가격 4,500원 | 일치 | 원문 5,000원\n원문 확인 | 일치 | ' + URL1 + rest, '❌ 합격\n날짜 | 일치 | 발표문\n원문 확인 | 일치 | ' + URL1 + rest, fact('일치 | 발표문') + '\n확인할 것: 가격',
];
test('검수 답 · 옳은 답 ' + right.length + '개는 바로 받는다', () => assert.deepEqual(right.filter((x) => !passes(x)).map((x) => x.split('\n').slice(0, 3).join(' / ') + ' → ' + w.contentCheckGaps(seat, x)), []));
test('검수 답 · 틀리거나 애매한 답 ' + wrong.length + '개는 합격으로 읽지 않고 한 번 다시 묻는다', () => {
  assert.deepEqual(wrong.filter(passes).map((x) => x.split('\n').slice(0, 3).join(' / ')), []);
  assert.deepEqual(wrong.filter((x) => !w.contentCheckGaps(seat, x)).map((x) => x.split('\n').slice(0, 3).join(' / ')), []);
});
test('검수 답 · 아주 긴 괄호와 근거도 금방 읽는다', () => { const at = performance.now(); w.contentCheckRead(fact('일치(' + '원문 둘째 줄 '.repeat(3000) + '반대) | 발표문')); for (const x of ['가', '12월 10일 ', URL1 + ' ']) w.contentCheckRead(fact('일치 | ' + x.repeat(20000)) + '\n원문 확인 | 일치 | ' + x.repeat(20000)); assert.ok(performance.now() - at < 500); });
for (const [k, f] of Object.entries({
  '원문을 못 엶(결과 칸)': () => check.replace('원문 확인 | 일치 |', '원문 확인 | 일치(접속 실패) |'), '사실이 원문과 반대': () => check.replace('12월 10일 출시 | 일치 |', '12월 10일 출시 | 일치(원문과 반대) |'),
  '칸이 글·원문으로 나뉨': () => check.replace('12월 10일 출시 | 일치 | 발표문 첫 줄', '12월 10일 출시 | 일치 | 12월 10일 | 12월 16일'),
  '지침의 보류 말을 ‘일치’의 근거로 씀': () => check.replace('| 일치 | ' + URL1, '| 일치 | 발췌 기준 대조 완료(외부 원문 독립 확인 보류)'), '원문에 없다면서 일치': () => check.replace('발표문 첫 줄', '원문에 없음'), '9곳인데 일곱 곳': () => check.replace('발표문 둘째 줄', '발표문에는 일곱 곳'),
})) test('24시간 · ' + k + '을 두 번 내면 올라가지 않고 내 승인을 기다린다', async (t) => { const r = await run(t, { check: f }); assert.deepEqual([r.posted, r.s.row().status], [0, 'review']); });
test('카드뉴스 · 줄 수가 아니라 서로 다른 주소로 원문을 본 소식을 센다', () => {
  const seat3 = { ...seat, std: { news: 3, cards: 3 }, news: { ...seat.news, list: [1, 2, 3].map((n) => ({ date: '2027-01-14', url: 'https://example.com/news/' + n })) } }, u = (n) => 'https://example.com/news/' + n;
  const go = (list, f = seat3) => { const x = open('일치 | ' + URL1).replace(/\n원문 확인.*/, '\n' + list.join('\n')); return [!w.contentCheckGaps(f, x), !w.contentLevelWhy(f, { dots: x, flow: JSON.stringify(f) }, w.contentCheckRead(x))]; }, row = (n, url) => `원문 확인 ${n} | 일치 | ${url}`;
  for (const list of [[row(1, u(1)), row(2, u(2)), row(3, u(3))], [row('', [1, 2, 3].map(u).join(' '))]]) assert.deepEqual(go(list), [true, true], list[0]);
  for (const list of [[1, 2, 3].map((n) => row(n, u(1))), [row(1, u(1)), row(2, u(1) + '/'), row(3, u(1) + '#a')], [1, 1, 1].map((n) => row(n, u(1))), [row(1, u(1)), row(2, u(2))], [row(1, u(1)), row(2, u(2)), row(3, u(3) + ' 확인 필요')]]) assert.deepEqual(go(list), [false, false], list.join(' / '));
  assert.deepEqual(go([row(1, u(1)), row(2, u(2))], { ...seat3, news: { ...seat3.news, list: [1, 2, 2].map((n) => ({ date: '2027-01-14', url: u(n) })) } }), [true, true], '두 소식의 원문이 같은 주소면 그 주소로 충분하다');
});
test('24시간 · 원문을 빠짐없이 대조했다는 답은 막히지 않고 올라간다', async (t) => {
  const r = await run(t, { check: () => check.replace('원문 확인 | 일치 | ' + URL1, '원문 확인 | 일치 | ' + URL1 + ' 본문을 빠짐없이 대조함, 오류 없음') });
  assert.equal(r.posted, 3, r.s.row().note);
});

// ── 그림의 연도 ──
test('연도 · 글에 연도가 없으면 소식 날짜의 연도와 견준다. 소식 날짜가 없으면 올리는 때와 반년 안의 연도만 받는다', () => {
  const now = Date.parse('2026-12-27T09:00:00+09:00') / 1000, keys = w.contentFigureSet('12월 10일 출시'), miss = (line, flow, k = keys) => w.contentFigureMiss(line, k, w.contentYears(flow, now));
  const news = { news: { date: '2026-12-10' } }, cards = { news: { date: '2026-12-10', list: [{ date: '2026-12-10' }, { date: '2027-01-02' }] } };
  assert.deepEqual([miss('2024년 12월 10일 출시', news), miss('2024.12.10 출시', news), miss('2026년 12월 10일 출시', news), miss('2026-12-10', news)], [['2024'], ['2024'], [], []]);
  assert.deepEqual([miss('2025년 12월 10일', cards), miss('2027년 12월 10일', cards)], [['2025'], []]);
  assert.deepEqual([miss('2024년 12월 10일', {}), miss('2026년 12월 10일', {}), miss('2027년 12월 10일', {})], [['2024'], [], []]);
  assert.deepEqual(miss('2024년 12월 10일', news, w.contentFigureSet('2024년 12월 10일 출시')), [], '글에 있는 연도는 그대로 받는다');
});
test('연도 · 사진 줄에 틀린 연도를 두 번 내면 그림 지시문에는 들어가지 않는다', async (t) => {
  const r = await run(t, { shots: () => shots.replaceAll('12월 10일 출시', '2024년 12월 10일 출시') });
  assert.ok(r.log.some((x) => /2024/.test(x)) || r.s.f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n);
  assert.doesNotMatch(r.f.sql.prepare('SELECT deliverables FROM ieum_job').get().deliverables, /2024/);
});
