// 긴 일: 하루에 끝나지 않는 일을 회차로 나눠 이어 간다(worker/course.js · shared/course-ways.js). 시계는 가짜이고 실제 앱·계정은 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ONE, room } from './manage-fixture.mjs';
import { stage } from './content-guard-fixture.mjs';

const pure = new Function(readFileSync('shared/course-ways.js', 'utf8') + ';return { courseWays, courseLong, courseRepeat, courseTurns, courseSuggest, courseSeats, courseEvery };')();
const DAY = 1440, kst = (t) => new Date((t + 32400) * 1000).toISOString().slice(0, 16).replace('T', ' ');
// 2027년 1월 15일은 금요일이다. 매주 월요일 09:00 → 1월 18일
const base = (more = {}) => ({ action: 'create', request_id: crypto.randomUUID(), title: '지원사업 안내서 만들기', aim: '지역 기업이 쓸 지원사업 안내서를 장마다 완성한다.', axis: 'report', way: 'relay', repeat: { days: [1], time: '09:00' }, turns: 3, ...more });
async function setup(t, roles = ['duet', 'dots']) {
  const f = room(t);
  await f.ready;
  const tools = {};
  for (const r of roles) tools[r] = await f.tool(r);
  const course = (data) => f.api('/api/course', data), all = async () => (await course({ action: 'overview' })).courses;
  const turn = (id, n) => f.sql.prepare('SELECT * FROM ieum_course_turn WHERE course_id=? AND n=?').get(id, n);
  const job = (id, n) => f.sql.prepare('SELECT * FROM ieum_job WHERE request_id=?').get(`course-${id}-${n}`);
  const submit = (role, id, text) => { const flow = f.row(id).flow; return tools[role]('ieum_submit', { id, text, ...(flow ? { version: JSON.parse(flow).version, handoff: '이어서 완성해 주세요' } : {}) }); };
  return { f, tools, course, all, turn, job, submit };
}

test('말에서 읽기 · 꾸준한 일인지, 요일과 시각, 회차를 알아듣는다', () => {
  for (const s of ['매주 지원사업 소식을 쌓아 줘', '석 달 동안 안내서를 만들어 줘', '빵 이야기를 10편 연재해 줘', '매일 아침 공고를 살펴봐 줘']) assert.equal(pure.courseLong(s), true, s);
  for (const s of ['토요일 강연 안내문 써 줘', '지원사업 조사해 줘', '이번 주 회의 정리', '3편의 글을 비교해 줘']) assert.equal(pure.courseLong(s), false, s);
  const day = (s, axis) => { const r = pure.courseRepeat(s, axis); return pure.courseEvery(r); };
  assert.equal(day('매주 월·목 오후 2시에 올려 줘'), '매주 월·목 14:00');
  assert.equal(day('매주 월요일과 수요일 9시 반'), '매주 월·수 09:30');
  assert.equal(day('매일 아침 8시'), '매일 08:00');
  assert.equal(day('평일마다 살펴봐'), '평일 09:00');
  assert.equal(day('매주 수집해 줘'), '매주 월 09:00', '‘수집’의 수는 요일이 아니다');
  assert.equal(day('주 3회 글을 올려 줘', 'post'), '매주 월·수·금 09:00');
  assert.equal(day('꾸준히 글을 올려 줘', 'post'), '매주 월·목 09:00');
  const turns = (s) => pure.courseTurns(s, pure.courseRepeat(s));
  assert.deepEqual([turns('빵 이야기를 10편 연재'), turns('매주 두 달 동안 정리'), turns('매주 쌓아 줘'), turns('주 2회 3주 동안')], [10, 8, 8, 6]);
});

test('협업 방식 추천 · 적은 말에 맞는 방식을 고르고, 있는 비서로 자리를 채운다', () => {
  assert.equal(pure.courseSuggest('바뀐 공고를 살펴봐 줘', 'report'), 'watch');
  assert.equal(pure.courseSuggest('안내서를 이어서 써 줘', 'report'), 'relay');
  assert.equal(pure.courseSuggest('보조금 법령을 깊이 공부', 'pile'), 'deepen');
  assert.equal(pure.courseSuggest('창고에 쌓은 자료로 글 올리기', 'post'), 'digest');
  const relay = pure.courseWays.report.relay;
  assert.deepEqual(pure.courseSeats(relay, ['dots', 'duet']).map((s) => s.role), ['duet', 'dots']);
  assert.deepEqual(pure.courseSeats(relay, ['muse']).map((s) => s.role), ['muse'], '한 명뿐이면 한 자리만');
  for (const axis of ['pile', 'post', 'report']) for (const w of Object.values(pure.courseWays[axis])) assert.ok(w.name && w.how && w.why && w.cost >= 1);
});

test('이어달리기 · 회차가 끝나면 이음이 바로 마감하고, 다음 회차에는 짧은 메모만 넘긴다', async (t) => {
  const s = await setup(t), { f } = s;
  const { id, courses: [c] } = await s.course(base());
  assert.deepEqual([c.status, c.now.n, c.n, c.done, kst(c.next_at)], ['on', 1, 1, 0, '2027-01-18 09:00']);
  const one = s.job(id, 1);
  assert.match(one.source, /1회차\(모두 3회\)/);
  assert.deepEqual(JSON.parse(one.flow).sequence.slice(0, 2), ['duet', 'dots']);
  assert.equal(one.deliverables, null, '결과 문서를 따로 만들지 않는다');
  await s.submit('duet', one.id, '초안: 1장 개요를 썼습니다.');
  await s.submit('dots', one.id, '# 1장 개요\n\n지원 대상과 신청 순서를 정리했습니다.\n\n## 다음 할 일\n- 2장 접수 방법 쓰기');
  f.at(5);
  await f.cron();
  const shut = f.row(one.id);
  assert.match(shut.final, /1장 개요/);
  assert.equal(shut.final_via, '이음 · 긴 일', '메인을 부르지 않고 마지막 비서의 글로 마감한다');
  assert.deepEqual([s.turn(id, 1).status, s.turn(id, 1).next], ['done', '2장 접수 방법 쓰기']);
  // 정한 요일이 되기 전에는 다음 회차를 시작하지 않는다.
  f.at(DAY);
  await f.cron();
  assert.equal(s.job(id, 2), undefined);
  f.at(3 * DAY); // 월요일 13시
  await f.cron();
  const two = s.job(id, 2);
  assert.match(two.source, /\[이번에 할 일\] 2장 접수 방법 쓰기/);
  assert.match(two.source, /\[지난 회차 · 1회차\]/);
  assert.ok(two.source.length < 1500, '지난 글을 통째로 넘기지 않는다');
  // 회차 결과는 저절로 지식 창고에 들어간다.
  assert.deepEqual((await f.api('/api/knowledge', { action: 'list' })).notes.map((n) => n.title), [], '보고는 결과물 선반에 놓이고, 내가 넘긴 것만 지식 창고에 쌓인다');
});

test('끝 · 정한 회차를 모두 하면 마치고, 더 시작하지 않는다', async (t) => {
  const s = await setup(t, ['duet']), { f } = s;
  const { id } = await s.course(base({ turns: 2, way: 'watch' }));
  await s.submit('duet', s.job(id, 1).id, '바뀐 것 없음');
  f.at(3 * DAY);
  await f.cron();
  const two = s.job(id, 2);
  assert.match(two.source, /마지막 회차/);
  await s.submit('duet', two.id, '새 공고 1건');
  await f.cron();
  const [c] = await s.all();
  assert.deepEqual([c.status, c.done, c.next_at, c.log.map((x) => x.brief)], ['done', 2, null, ['새 공고 1건', '바뀐 것 없음']]);
  f.at(20 * DAY);
  await f.cron();
  assert.equal(s.job(id, 3), undefined);
  assert.equal((await f.api('/api/state')).courses?.length ?? 0, 0, '끝난 일은 작업실에 남지 않는다');
});

test('끊기지 않게 · 앞 회차가 안 끝나면 기다리고, 두 번 잇달아 버려지면 쉬면서 묻는다', async (t) => {
  const s = await setup(t), { f } = s, { id } = await s.course(base({ turns: 6 }));
  f.at(3 * DAY);
  await f.cron();
  assert.equal(s.job(id, 2), undefined, '1회차가 아직이라 겹쳐 시작하지 않는다');
  const drop = async (n) => { await f.api('/api/review', { id: s.job(id, n).id, action: 'close' }); await f.cron(); };
  await drop(1);
  assert.deepEqual([s.turn(id, 1).status, !!s.job(id, 2)], ['lost', true], '버린 회차 뒤에는 다음 회차로 이어 간다');
  await drop(2);
  const [c] = await s.all();
  assert.equal(c.status, 'hold');
  assert.match(c.problem, /두 회차가 잇달아/);
  f.at(30 * DAY);
  await f.cron();
  assert.equal(s.job(id, 3), undefined);
  await s.course({ action: 'now', id });
  assert.ok(s.job(id, 3), '지금 한 회차를 누르면 이어서 한다');
});

test('내 손잡이 · 부탁, 주기 바꾸기, 쉬기, 이어서, 여기서 끝내기', async (t) => {
  const s = await setup(t, ['duet']), { f } = s, { id } = await s.course(base({ way: 'watch', first: 'slot' }));
  assert.equal(s.job(id, 1), undefined, '정한 요일부터 시작할 수도 있다');
  await s.course({ action: 'tell', id, text: '마감이 가까운 것부터' });
  await s.course({ action: 'edit', id, repeat: { days: [3], time: '10:00' }, turns: 5 });
  let [c] = await s.all();
  assert.deepEqual([c.tell, c.turns, kst(c.next_at)], ['마감이 가까운 것부터', 5, '2027-01-20 10:00']);
  await s.course({ action: 'hold', id });
  f.at(6 * DAY);
  await f.cron();
  assert.equal(s.job(id, 1), undefined, '쉬는 동안에는 시작하지 않는다');
  await s.course({ action: 'resume', id });
  await s.course({ action: 'now', id });
  assert.match(s.job(id, 1).source, /\[이번에 할 일\] 마감이 가까운 것부터/);
  [c] = await s.all();
  assert.equal(c.tell, undefined, '부탁은 한 번만 쓴다');
  await f.denied('/api/course', { action: 'now', id }, undefined, 409);
  await s.course({ action: 'finish', id });
  assert.equal((await s.all())[0].status, 'done');
  await f.denied('/api/course', { action: 'hold', id }, undefined, 409);
});

test('막는 것 · 잘못된 값, 다섯 개 넘게, 비서의 요청은 받지 않는다. 같은 요청은 한 번만 만든다', async (t) => {
  const s = await setup(t, ['duet']), { f } = s, no = (data, status = 400) => f.denied('/api/course', data, undefined, status);
  for (const bad of [{ axis: 'x' }, { way: 'split' }, { turns: 1 }, { turns: 61 }, { repeat: { days: [], time: '09:00' } }, { repeat: { days: [1], time: '9시' } }, { title: '' }, { mode: 'auto' }]) await no(base(bad));
  await no(base({ axis: 'post', way: 'series' }), 409);
  const same = base({ way: 'watch' }), { id } = await s.course(same);
  assert.equal((await s.course(same)).id, id);
  for (let i = 0; i < 4; i++) await s.course(base({ way: 'watch', first: 'slot' }));
  await no(base({ way: 'watch' }), 409);
  const { key } = await f.api('/api/key', { role: 'muse' });
  await f.denied('/role-api/course', { action: 'overview' }, { Authorization: 'Bearer ' + key }, 404).catch(() => {});
});

test('협업실을 쉬면 긴 일도 쉬고, 다시 켜면 이어 간다', async (t) => {
  const s = await setup(t, ['duet']), { f } = s, { id } = await s.course(base({ way: 'watch', first: 'slot' }));
  await f.pause();
  f.at(3 * DAY);
  await f.cron();
  assert.equal(s.job(id, 1), undefined);
  await f.resume();
  await f.cron();
  assert.ok(s.job(id, 1));
});

test('나눠 모으기 · 지식 노트로 맡기고, 메인이 마치면 지식 창고에 쌓인 뒤 다음 회차로 간다', async (t) => {
  const s = await setup(t, ['duet', 'muse']), { f } = s, { id } = await s.course(base({ axis: 'pile', way: 'split', title: '지역 축제 지원 제도' }));
  const { plans } = await f.api('/api/pickleplan', { action: 'list' }), plan = plans.find((p) => p.request_id === `course-${id}-1`);
  assert.match(plan.title, /^지식 노트 · 지역 축제 지원 제도 · 1회차$/);
  assert.match(plan.directive, /^지식 노트 규칙/);
  const pickle = await f.tool('pickle'), made = await pickle('ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['duet'], workflow: 'parallel' });
  await s.submit('duet', made.id, '### 요약\n국비는 3월 접수\n\n# 국비\n\n내용');
  await pickle('ieum_finalize', { id: made.id, text: '국비 영역을 정리했습니다.\n\n## 다음 할 일\n- 도비 지원 조사\n분야: 지원사업' });
  f.at(3 * DAY);
  await f.cron();
  assert.equal(s.turn(id, 1).next, '도비 지원 조사');
  const again = (await f.api('/api/pickleplan', { action: 'list' })).plans.find((p) => p.request_id === `course-${id}-2`);
  assert.match(again.source, /\[이번에 할 일\] 도비 지원 조사/);
  assert.equal((await f.api('/api/knowledge', { action: 'list' })).notes.length, 1);
});

test('게재 · 첫 글은 바로, 다음 글은 정한 시각 하루 전에 만들기 시작하고, 지식 창고의 글로 쓴다', async (t) => {
  const s = await stage(t, { roles: ['duet', 'muse', 'dots'], ed: 2 }), { f } = s;
  await f.api('/api/knowledge', { action: 'vault', notes: [{ path: '빵/소금빵.md', title: '소금빵 이야기', text: '# 소금빵 이야기\n\n소금빵은 일본 에히메의 한 빵집에서 시작했다고 알려져 있습니다.' }] }).catch(() => null);
  const { id, courses: [c] } = await f.api('/api/course', base({ axis: 'post', way: 'series', title: '빵 이야기', aim: '동네 빵 이야기를 차례로 소개한다', repeat: { days: [3], time: '09:00' }, turns: 3 }));
  assert.deepEqual([c.axis, c.now.n, kst(c.next_at)], ['post', 1, '2027-01-20 09:00']);
  const content = f.sql.prepare('SELECT * FROM ieum_content WHERE request_id=?').get(`course-${id}-1`);
  assert.match(JSON.parse(content.body).topic, /동네 빵 이야기.*1번째 글/);
  // 첫 글이 올라간 것으로 둔다.
  const now = f.now();
  f.sql.prepare("INSERT INTO ieum_post(owner,content_id,author,status,version,texts,channels,created_at,updated_at) VALUES(?,?,'duet','done',1,?,?,?,?)").run(content.owner, content.id, JSON.stringify({ all: '소금빵의 시작을 소개했습니다.' }), '["threads"]', now, now);
  await s.wait(10);
  assert.equal(f.sql.prepare('SELECT status FROM ieum_course_turn WHERE course_id=? AND n=1').get(id).status, 'done');
  f.at(3 * DAY + 20 * 60); // 월요일을 지나 화요일 09시
  await f.cron();
  const two = f.sql.prepare('SELECT * FROM ieum_content WHERE request_id=?').get(`course-${id}-2`), body = JSON.parse(two.body);
  assert.equal(kst(body.publish_at), '2027-01-20 09:00');
  assert.match(body.topic, /앞에서 다뤄 뺄 것: 소금빵의 시작/);
});

test('지식에서 꺼내 쓰기 · 창고의 글을 원문으로 주고, 한 번 쓴 글은 다시 쓰지 않는다', async (t) => {
  const s = await stage(t, { roles: ['duet', 'muse', 'dots'], ed: 2 }), { f } = s, now = f.now();
  for (const [i, x] of ['소금빵의 시작', '식빵의 결'].entries()) f.sql.prepare("INSERT INTO ieum_knowledge(owner,source,ref,title,body,at) SELECT owner,'vault',?,?,?,? FROM ieum_content_rule").run('빵/' + i, x, '# ' + x + '\n\n동네 빵 이야기에 쓸 내용 ' + x, now);
  const { id } = await f.api('/api/course', base({ axis: 'post', way: 'digest', title: '빵 지식', aim: '동네 빵 이야기를 쉽게 풀어 소개', turns: 4 }));
  const source = (n) => f.sql.prepare('SELECT source FROM ieum_plan_request WHERE request_id=?').get(`course-${id}-${n}`).source;
  const first = /\[지식 창고 #(\d+)\]/.exec(source(1))[1];
  assert.match(source(1), /다시 조사하지 않고/);
  f.sql.exec('UPDATE ieum_content SET cancelled_at=' + now);
  await s.wait(10);
  await f.api('/api/course', { action: 'now', id });
  assert.notEqual(/\[지식 창고 #(\d+)\]/.exec(source(2))[1], first);
});

test('회차 결과 · 끝난 회차는 완료로 정리되고, 지난 회차마다 결과로 가는 업무 번호가 있다', async (t) => {
  const s = await setup(t), { f } = s, { id } = await s.course(base()), one = s.job(id, 1);
  await s.submit('duet', one.id, '초안');
  await s.submit('dots', one.id, '# 1장\n\n완성본');
  f.at(5);
  await f.cron();
  assert.ok(f.row(one.id).closed_at, '회차마다 완료 확정을 누르지 않는다');
  const [c] = await s.all();
  assert.deepEqual(c.log.map((x) => [x.n, x.ok, x.job]), [[1, true, one.id]]);
  assert.deepEqual((await f.api('/api/state')).shelf.kept, [], '결과는 결과물 선반에서 기다린다');
});
