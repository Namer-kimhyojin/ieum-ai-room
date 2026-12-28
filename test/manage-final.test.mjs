// 피클 대신 마감하기(worker/manager.js): 담당 결과가 모두 모였는데 피클이 2시간 안에 최종 보고를 하지 않으면 이음이 정리 담당의 결과 문서로 마감한다.
// 정리 담당이 없거나 기한을 넘겼으면 연결된 비서에게 정리를 맡긴다. 실제 앱·외부 주소는 쓰지 않는다. 빌드한 Worker와 메모리 DB, 가짜 시계만 쓴다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { owner } from './project-fixture.mjs';
import { hands, made, ONE, order, room } from './manage-fixture.mjs';

const PAIR = { workflow: 'parallel' };
const HEAD = (who) => '피클이 2시간 안에 최종 보고를 하지 않아 이음이 ' + who + '의 결과 문서로 마감했습니다.';
// 담당 결과를 낸다. 순차 업무는 단계 번호와 넘길 글을 함께 보낸다.
const give = async (f, id, role, text = role + ' 결과') => (await f.tool(role))('ieum_submit', { id, text, ...(f.row(id).flow ? { version: f.flow(id).version, handoff: '넘길 내용' } : {}) });
const all = async (f, id, roles) => { for (const role of roles) await give(f, id, role); };
// 결과보고 문서 칸(없으면 undefined)
const doc = (f, id) => {
  const row = f.sql.prepare("SELECT d.* FROM ieum_deliverable d JOIN ieum_job j ON j.owner=d.owner AND j.id=d.job_id WHERE d.job_id=? AND json_extract(j.deliverables,'$['||d.position||'].report')=1").get(id);
  return row && { ...row };
};
const write = async (f, id, text = '# 강연 정리\n\n- 1월 20일 14시 시민회관') => (await f.tool(doc(f, id).role))('ieum_files', { op: 'submit', id, deliverable_id: doc(f, id).id, text });
const cron = async (f, minutes) => { f.at(minutes); await f.cron(); };
const managed = async (f) => (await f.api('/api/state')).managed.map((m) => [m.id, m.kind, m.role, m.target, m.actor]);
// 연결된 비서들과, 결과가 모두 모이고 문서까지 온 병렬 업무 하나
async function ready(t, options, roles = ['duet', 'muse']) {
  const f = room(t, options);
  await f.ready;
  await hands(f, roles);
  const id = await made(f, roles, PAIR);
  await all(f, id, roles);
  await write(f, id);
  return { f, id };
}

test('대신 마감 · 문서가 온 지 2시간이 지나도 피클이 보고하지 않으면 그 문서로 마감하고 기록을 남긴다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse']);
  const id = await made(f, ['duet', 'muse'], PAIR);
  await all(f, id, ['duet', 'muse']);
  assert.deepEqual([doc(f, id).role, doc(f, id).status], ['duet', 'requested']);
  f.at(10);
  await write(f, id);
  const sent = doc(f, id);
  assert.ok(sent.file_id);
  // 문서가 온 때(13:10)부터 1시간 59분에는 하지 않는다
  await cron(f, 129);
  assert.deepEqual([f.row(id).final, f.log('close').length], [null, 0]);
  await cron(f, 130);
  const row = f.row(id), [mark, ...rest] = f.log('close');
  assert.equal(row.final, HEAD('듀엣') + '\n\n# 강연 정리\n\n- 1월 20일 14시 시민회관');
  assert.deepEqual([row.final_file, row.final_via, row.closed_at], [sent.file_id, '이음 대신 마감 · 듀엣 정리', null]);
  assert.equal(rest.length, 0);
  assert.deepEqual([mark.scope, mark.item_id, mark.role, mark.target, mark.actor, mark.at], ['job', id, 'pickle', 'duet', 'system', f.now()]);
  // 피클이 보고한 것으로 세지 않는다
  assert.deepEqual(f.sql.prepare("SELECT role,via FROM ieum_progress WHERE item_id=? AND stage='reported'").all(id).map((r) => ({ ...r })), [{ role: 'pickle', via: 'system' }]);
  // 업무함의 ‘이음이 챙긴 일’에 한 줄
  assert.deepEqual(await managed(f), [[id, 'close', 'pickle', 'duet', 'system']]);
  // 다시 점검해도 그대로다
  await cron(f, 135);
  assert.deepEqual([f.row(id).final, f.log('close').length], [row.final, 1]);
});

test('대신 마감 · 긴 문서는 잘라 붙임을 알리고, 원문을 읽지 못하면 붙임 문서를 보라고만 적는다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet']);
  const long = await made(f, ['duet'], PAIR), lost = await made(f, ['duet'], PAIR);
  await all(f, long, ['duet']);
  await all(f, lost, ['duet']);
  await write(f, long, '가'.repeat(25000));
  await write(f, lost);
  const { object_key: key } = f.sql.prepare('SELECT object_key FROM ieum_file WHERE file_id=?').get(doc(f, lost).file_id);
  f.objects.delete(key + '.text');
  await cron(f, 120);
  const text = f.row(long).final;
  assert.equal(text.length, 20000);
  assert.ok(text.startsWith(HEAD('듀엣') + '\n\n가가') && text.endsWith('가\n\n(뒤는 붙임 문서에 있습니다)'));
  assert.equal(f.row(lost).final, HEAD('듀엣') + '\n\n내용은 붙임 문서를 보세요.');
  assert.equal(f.row(lost).final_file, doc(f, lost).file_id);
});

test('대신 마감 · 밤에는 하지 않고, 밤은 2시간에서 뺀다', async (t) => {
  const { f, id } = await ready(t, { start: ONE + 7 * 3600 }); // 20:00
  await cron(f, 125); // 22:05
  assert.equal(f.row(id).final, null);
  await cron(f, 13 * 60 + 55); // 다음 날 09:55. 어제 한 시간(20~21시)과 오늘 55분
  assert.equal(f.row(id).final, null);
  await cron(f, 14 * 60); // 10:00
  assert.ok(f.row(id).final);
});

test('대신 마감 · 협업실을 쉰 시간은 빼고, 쉬는 중과 다시 시작한 직후에는 하지 않는다', async (t) => {
  const { f, id } = await ready(t);
  f.at(30);
  await f.pause();
  await cron(f, 180);
  assert.equal(f.row(id).final, null);
  await f.resume(); // 13:30~16:00을 쉼 → 13:00 + 2시간 + 2시간 30분 = 17:30
  await cron(f, 200);
  await cron(f, 269);
  assert.equal(f.row(id).final, null);
  await cron(f, 270);
  assert.ok(f.row(id).final);
});

test('대신 마감 · ‘늦은 일을 이음이 챙기기’를 끄면 하지 않는다', async (t) => {
  const { f, id } = await ready(t);
  const { policy } = await f.api('/api/autonomy', { action: 'overview' });
  await f.api('/api/autonomy', { action: 'policy', confirm: true, policy: { ...policy, manage: false } });
  await cron(f, 300);
  assert.deepEqual([f.row(id).final, f.log('close').length, f.log('stand').length], [null, 0, 0]);
});

test('정리 담당 세우기 · 결과보고 문서가 없던 업무는 연결된 비서에게 정리를 맡기고, 문서가 오면 다시 2시간 뒤 마감한다', async (t) => {
  const f = room(t);
  await f.ready;
  // 연결된 비서가 없을 때 만든 업무에는 결과보고 문서가 붙지 않는다
  const id = await made(f, ['duet', 'muse'], PAIR);
  assert.equal(f.row(id).deliverables, null);
  await hands(f, ['duet', 'muse']);
  await all(f, id, ['duet', 'muse']);
  await cron(f, 119);
  assert.equal(f.log('stand').length, 0);
  await cron(f, 120);
  const [mark, ...rest] = f.log('stand'), d = doc(f, id);
  assert.equal(rest.length, 0);
  assert.deepEqual([mark.item_id, mark.role, mark.target, mark.actor, mark.reason], [id, 'pickle', 'duet', 'system', '피클이 2시간 안에 최종 보고하지 않음']);
  assert.deepEqual([d.role, d.status, d.eta, d.kind], ['duet', 'requested', f.now() + 7200, 'doc']);
  assert.deepEqual(JSON.parse(f.row(id).deliverables).map((x) => [x.kind, x.role, x.report]), [['doc', 'duet', true]]);
  // 그 비서에게 요청이 간다
  assert.deepEqual(f.sql.prepare("SELECT role,kind,done FROM ieum_attention WHERE scope='job' AND item_id=? AND ref=?").all(id, d.id).map((r) => ({ ...r })), [{ role: 'duet', kind: 'job', done: null }]);
  const { job } = await (await f.tool('duet'))('ieum_next', {});
  assert.deepEqual([job.id, job.brief.action], [id, 'report']);
  assert.equal(f.row(id).final, null);
  f.at(130);
  await write(f, id);
  await cron(f, 249);
  assert.equal(f.row(id).final, null);
  await cron(f, 250);
  assert.ok(f.row(id).final.startsWith(HEAD('듀엣')));
  assert.equal(f.row(id).final_file, doc(f, id).file_id);
  assert.deepEqual(await managed(f), [[id, 'close', 'pickle', 'duet', 'system'], [id, 'stand', 'pickle', 'duet', 'system']]);
});

test('정리 담당 세우기 · 피클 몫의 문서도 2시간 뒤 비서에게 맡기고, 맡길 비서가 없으면 그대로 둔다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['muse']);
  const id = await made(f, ['muse'], { ...PAIR, report: { role: 'pickle', format: 'txt' } });
  assert.equal(doc(f, id).role, 'pickle');
  await all(f, id, ['muse']);
  await cron(f, 120);
  assert.deepEqual([doc(f, id).role, doc(f, id).status, doc(f, id).format, f.log('stand').map((r) => r.target)], ['muse', 'requested', 'txt', ['muse']]);
  // 연결된 비서가 없는 협업실
  const g = room(t);
  await g.ready;
  const none = await g.job(['muse']);
  await g.api('/api/result', { id: none, role: 'muse', text: '내가 넣은 결과' });
  await cron(g, 120);
  await cron(g, 600);
  assert.deepEqual([g.row(none).final, g.log('stand').length, g.log('close').length, g.log('stop').length], [null, 0, 0, 1]);
});

test('순차 업무 · 피클 차례에서 2시간이 지나면 마감하고 단계가 끝난다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse']);
  const id = await made(f, ['duet', 'muse'], { ...order, order: ['duet', 'muse'] });
  await give(f, id, 'duet');
  f.at(20);
  await give(f, id, 'muse');
  assert.equal(f.flow(id).active, 'pickle');
  await write(f, id);
  await cron(f, 139);
  assert.equal(f.row(id).final, null);
  await cron(f, 140);
  const row = f.row(id), flow = f.flow(id);
  assert.ok(row.final.startsWith(HEAD(doc(f, id).role === 'duet' ? '듀엣' : '뮤즈')));
  assert.deepEqual([row.final_file, flow.active, flow.history.at(-1).action, f.log('close').length], [doc(f, id).file_id, null, 'final', 1]);
  // 문제를 알려 멈춘 단계는 마감하지 않는다
  const held = await made(f, ['duet'], { ...order, order: ['duet'] });
  await give(f, held, 'duet');
  await write(f, held);
  await f.pickle('ieum_finalize', { id: held, version: f.flow(held).version, action: 'issue', text: '날짜가 서로 다릅니다' });
  await cron(f, 600);
  assert.equal(f.row(held).final, null);
});

test('피클이 먼저 · 피클이 보고한 업무는 손대지 않고, 이음이 마감한 뒤에 온 피클의 보고는 정상으로 답한다', async (t) => {
  const { f, id } = await ready(t);
  f.at(100);
  await f.pickle('ieum_finalize', { id, text: '피클 보고' });
  await cron(f, 300);
  assert.deepEqual([f.row(id).final, f.log('close').length], ['피클 보고', 0]);
  // 병렬 업무와 순차 업무
  const flat = await made(f, ['duet', 'muse'], PAIR), line = await made(f, ['duet', 'muse'], { ...order, order: ['duet', 'muse'] });
  for (const job of [flat, line]) {
    await all(f, job, ['duet', 'muse']);
    await write(f, job);
  }
  const { version } = f.flow(line);
  await cron(f, 420);
  await cron(f, 425);
  assert.equal(f.log('close').length, 2);
  for (const [job, more] of [[flat, {}], [line, { version }]]) {
    const before = f.row(job).final, out = await f.pickle('ieum_finalize', { id: job, text: '늦은 피클 보고', ...more });
    assert.deepEqual([out.ok, out.id, out.message], [true, job, '이미 이음이 마감했습니다(#' + job + '). 다시 보고하지 마세요.']);
    assert.equal(f.row(job).final, before);
  }
});

test('기한을 넘긴 정리 담당 · 다른 비서를 한 번 더 세우고, 두 번 세운 뒤에는 멈춘다', async (t) => {
  const f = room(t);
  await f.ready;
  await hands(f, ['duet', 'muse', 'gemini']);
  const id = await made(f, ['duet', 'muse'], PAIR);
  await all(f, id, ['duet', 'muse']);
  assert.deepEqual([doc(f, id).role, doc(f, id).eta], ['duet', ONE + 7200]);
  // 듀엣의 기한 안에는 기다린다
  await cron(f, 119);
  assert.equal(f.log('stand').length, 0);
  await cron(f, 120);
  assert.deepEqual([f.log('stand').map((r) => r.target), doc(f, id).role, doc(f, id).eta], [['muse'], 'muse', f.now() + 7200], '업무에 참여한 비서가 먼저');
  assert.equal(f.open('duet').filter((r) => r.item_id === id).length, 0, '듀엣의 옛 요청은 지운다');
  await cron(f, 239);
  assert.equal(f.log('stand').length, 1);
  await cron(f, 240);
  assert.deepEqual([f.log('stand').map((r) => r.target), doc(f, id).role], [['muse', 'gemini'], 'gemini']);
  for (const m of [360, 365, 420]) await cron(f, m);
  assert.deepEqual([f.log('stand').length, f.log('close').length, f.row(id).final, doc(f, id).role], [2, 0, null, 'gemini']);
  // 늦게라도 문서가 오면 그 문서로 마감한다. 20:00에 온 문서 → 밤을 빼고 다음 날 10:00
  await write(f, id);
  await cron(f, 21 * 60 - 1);
  assert.equal(f.row(id).final, null);
  await cron(f, 21 * 60);
  assert.ok(f.row(id).final.startsWith(HEAD('제미나이')));
  assert.equal(f.log('stand').length, 2);
});

test('건드리지 않는 업무 · 콘텐츠 업무와 기준 번호 이전 업무', async (t) => {
  const f = room(t, { open: false });
  await hands(f, ['duet']);
  // 첫 업무를 만들 때 기준 번호가 적힌다. 그 업무는 옛 방식 그대로 둔다.
  const old = await f.job(['duet']), mine = await f.job(['duet']), content = await f.job(['duet']);
  assert.deepEqual(f.log('start').filter((r) => r.scope === 'job').map((r) => r.item_id), [old]);
  f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at,job_id) VALUES(?,'c1','콘텐츠','{\"channels\":[\"threads\"],\"v\":2}',?,?)").run(owner, ONE, content);
  for (const id of [old, mine, content]) {
    await all(f, id, ['duet']);
    await write(f, id);
  }
  for (const m of [120, 125, 130, 600]) await cron(f, m);
  assert.deepEqual([old, mine, content].map((id) => !!f.row(id).final), [false, true, false]);
  assert.deepEqual(f.log('close').map((r) => r.item_id), [mine]);
});

test('조회 수 · 마감할 업무가 없으면 5분 점검이 4번 넘게 묻지 않는다', async (t) => {
  const { f, id } = await ready(t);
  const count = async (minutes) => {
    f.at(minutes);
    const { DB } = f.env, asked = [];
    f.env.DB = { ...DB, prepare: (sql) => (asked.push(sql), DB.prepare(sql)) };
    await f.cron();
    f.env.DB = DB;
    const from = asked.findIndex((sql) => /kind='start'/.test(sql));
    return from < 0 ? 0 : asked.length - from;
  };
  // 아직 2시간이 안 됐을 때와, 마감한 뒤
  assert.ok((await count(60)) <= 4);
  await cron(f, 120);
  assert.ok(f.row(id).final);
  assert.ok((await count(180)) <= 4);
});

// ── 화면(ui/care.js) ──
test('이음이 챙긴 일 화면 · 정리를 맡긴 줄과 대신 마감한 줄', () => {
  const ctx = { canPost: () => true, DEMO: false, names: { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록', owner: '관리자' },
    isOwner: () => true, careShut: () => false, time: () => '14:05', h: (s) => String(s).replaceAll('<', '&lt;'), document: { getElementById: () => null } };
  const line = { record: 5, id: 41, title: '안내문', role: 'pickle', target: 'duet', actor: 'system', at: 1, count: 1, waiting: false };
  ctx.state = { managed: [{ ...line, kind: 'stand' }, { ...line, record: 6, kind: 'close' }] };
  runInNewContext(readFileSync('ui/care.js', 'utf8') + '\nthis.ui={manageBand};', ctx);
  const html = ctx.ui.manageBand();
  assert.deepEqual([...html.matchAll(/<span>([^<]*) · 14:05<\/span>/g)].map((m) => m[1]), ['피클이 오지 않아 듀엣에게 정리를 맡김', '피클 대신 마감 · 듀엣 정리']);
  assert.doesNotMatch(html, /undefined|null|data-care="(undo|nudge)"/);
});
