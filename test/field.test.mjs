// 분야: 내가 정한 분야를 질문으로 펼쳐 깊이 쌓고, 쌓은 지식으로 SNS 글을 쓰고, 반응과 낡은 숫자를 다음 조사로 돌린다(worker/field.js · shared/field.js). 시계는 가짜이고 실제 앱·계정은 쓰지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { room } from './manage-fixture.mjs';
import { stage } from './content-guard-fixture.mjs';

const pure = new Function(readFileSync('shared/field.js', 'utf8') + ';return { fieldFacts, fieldMapRead, fieldNews, fieldBase, fieldSaid, fieldName };')();
const DAY = 1440, DAWN = 870; // 시험은 오후 1시에 시작한다. DAWN은 다음 날 새벽 3시 반(09:00 글을 만들기 시작하는 때)
const note = (facts = 3, more = '') => '## 요약\n에이전트는 반복 업무에 먼저 쓰인다.\n\n## 핵심 내용\n회의록과 보고서 초안에서 효과가 크다.\n\n## 사실과 출처\n' +
  Array.from({ length: facts }, (_, i) => `- ${i + 1}번 회사는 처리 시간을 ${30 + i}% 줄였다 | https://example.com/news/${i + 1} | 2026-12-0${i + 1} | 확인`).join('\n') + '\n- 시장이 두 배가 된다 | https://example.com/ | 2026-12-01 | 확인\n- 모두가 쓴다 | 못 찾음 | | 미확인' + more;
const map = '1. AI 에이전트와 챗봇은 무엇이 다른가 | 출발점이 된다\n2. 회의록에 쓰면 몇 시간을 아끼나 | 바로 따라 할 수 있다\n- 비용은 얼마나 드나 | 시작을 정한다\n- 실패한 회사는 왜 실패했나 | 같은 실수를 막는다\n- 개인정보는 어떻게 지키나 | 회사에서 꼭 묻는다\n- 1년 뒤 무엇이 바뀌나 | 미리 준비한다';
async function setup(t, roles = ['duet', 'dots']) {
  const f = room(t);
  await f.ready;
  const tools = {};
  for (const r of roles) tools[r] = await f.tool(r);
  return base(f, async (role, id, text) => { const flow = f.row(id).flow; return (tools[role] ||= await f.tool(role))('ieum_submit', { id, text, ...(flow ? { version: JSON.parse(flow).version, handoff: '이어서 써 주세요' } : {}) }); });
}
function base(f, submit) {
  const field = (data) => f.api('/api/field', data), one = async (i = 0) => (await field({ action: 'overview' })).fields[i];
  const make = (more = {}) => field({ action: 'create', request_id: crypto.randomUUID(), name: 'AI 에이전트를 업무에 쓰기', ...more });
  const jobs = () => f.sql.prepare("SELECT * FROM ieum_job WHERE request_id LIKE 'course-%' ORDER BY id").all();
  const asks = () => f.sql.prepare('SELECT * FROM ieum_field_ask ORDER BY id').all();
  // 지금 하는 회차를 끝낸다: 앞 비서는 자료, 마지막 비서가 text를 낸다
  const finish = async (text) => {
    const job = jobs().at(-1), seats = job.flow ? JSON.parse(job.flow).sequence.filter((x) => x !== 'pickle') : JSON.parse(job.roles);
    for (const r of seats.slice(0, -1)) await submit(r, job.id, '- 찾은 자료 | https://example.com/news/1 | 2026-12-01');
    await submit(seats.at(-1), job.id, text);
    f.at(tick += 5);
    await f.cron();
    return job;
  };
  let tick = 0;
  const at = async (min) => { tick = min; f.at(min); await f.cron(); };
  return { f, field, one, make, jobs, asks, finish, at, tick: () => tick };
}

test('사실 읽기 · 원문 주소와 날짜가 있고 확인한 것만 확인된 사실로 센다', () => {
  const got = pure.fieldFacts(note());
  assert.equal(got.sure.length, 3);
  assert.deepEqual(got.sure[0], { fact: '1번 회사는 처리 시간을 30% 줄였다', url: 'https://example.com/news/1', date: '2026-12-01' });
  assert.deepEqual(got.loose, ['시장이 두 배가 된다', '모두가 쓴다'], '첫 화면 주소와 미확인은 세지 않는다');
  assert.equal(pure.fieldFacts('- 날짜 없음 | https://example.com/a | | 확인').sure.length, 0);
  assert.equal(pure.fieldFacts('- 확인 칸 없음 | https://example.com/a | 2026-12-01').sure.length, 0);
  assert.equal(pure.fieldFacts('| 사실 | 주소 | 날짜 | 확인 |\n|---|---|---|---|\n| 표로 낸 사실 | https://example.com/a/1 | 2026년 11월 | 확인 |').sure.length, 1, '표로 내도 읽는다');
  assert.equal(pure.fieldFacts('- 링크로 적음 | [발표문](https://example.com/b/2) | 2026.12.3 | 확인').sure[0].url, 'https://example.com/b/2');
});

test('질문 지도 읽기 · 질문과 까닭을 나누고, 머리말과 겹친 줄은 뺀다', () => {
  const got = pure.fieldMapRead('질문 | 왜 중요한가\n---|---\n' + map + '\n- 비용은 얼마나 드나 | 겹친 줄\n끝입니다');
  assert.equal(got.length, 6);
  assert.deepEqual(got[0], { text: 'AI 에이전트와 챗봇은 무엇이 다른가', why: '출발점이 된다' });
  assert.deepEqual(pure.fieldNews('## 사실과 출처\n- a | b\n## 새 질문\n- 작은 회사도 되나\n- 없음\n분야: AI'), ['작은 회사도 되나']);
  assert.ok(pure.fieldBase('빵').length >= 8);
});

test('말에서 읽기 · 쌓아서 올려 달라는 말은 분야로 알아듣는다', () => {
  for (const s of ['AI 에이전트를 업무에 쓰는 법을 깊이 쌓아서 SNS에 올려 줘', '빵 굽기에 대한 심도 있는 지식을 쌓고 그걸 SNS에 올려 줘']) assert.equal(pure.fieldSaid(s), true, s);
  for (const s of ['지원사업 조사해서 쌓아 줘', '오늘 나온 소식으로 쓰레드 글 써 줘', '토요일 강연 안내문 써 줘']) assert.equal(pure.fieldSaid(s), false, s);
  assert.equal(pure.fieldName('AI 에이전트를 업무에 쓰는 법을 깊이 쌓아서 SNS에 올려 줘'), 'AI 에이전트를 업무에 쓰는 법');
  assert.equal(pure.fieldName('빵 굽기에 대한 심도 있는 지식을 쌓고 그걸 SNS에 올려 줘'), '빵 굽기');
});

test('만들기 · 기본 질문이 바로 생기고, 첫 일은 질문 지도 한 건이다', async (t) => {
  const s = await setup(t);
  const { id, fields: [c] } = await s.make();
  assert.equal(c.id, id);
  assert.ok(c.asks.length >= 8, '비서를 부르기 전에도 질문이 보인다');
  assert.equal(c.now.kind, 'map');
  const [job] = s.jobs();
  assert.equal(JSON.parse(job.roles).length, 1, '지도는 비서 한 명이 그린다');
  assert.match(job.source, /AI 에이전트를 업무에 쓰기/);
  assert.deepEqual((await s.f.api('/api/course', { action: 'overview' })).courses, [], '긴 일 목록에는 따로 나오지 않는다');
  assert.deepEqual((await s.f.api('/api/state')).courses, []);
  assert.equal((await s.f.api('/api/state')).fields[0].name, 'AI 에이전트를 업무에 쓰기');
});

test('쌓기 · 지도가 오면 질문을 바꾸고 바로 첫 질문을 판다. 확인된 사실이 있는 글만 답으로 친다', async (t) => {
  const s = await setup(t);
  await s.make();
  await s.finish(map);
  let c = await s.one();
  assert.equal(c.asks.length, 6, '손대지 않은 기본 질문은 지도로 바뀐다');
  assert.equal(c.now?.kind, 'ask', '지도가 오면 기다리지 않고 첫 질문을 시작한다');
  const job = s.jobs().at(-1);
  assert.match(job.title, /^지식 · AI 에이전트와 챗봇은 무엇이 다른가/);
  assert.deepEqual(JSON.parse(job.flow).sequence.slice(0, 2), ['dots', 'duet']);
  await s.finish(note(3, '\n\n## 새 질문\n- 작은 회사도 쓸 수 있나\n분야: AI'));
  c = await s.one();
  const [a] = c.asks.filter((x) => x.state === 'done');
  assert.deepEqual([a.text, a.facts, a.loose], ['AI 에이전트와 챗봇은 무엇이 다른가', 3, 2]);
  assert.ok(c.asks.some((x) => x.text === '작은 회사도 쓸 수 있나' && x.kind === 'more'), '조사하다 생긴 질문이 지도에 붙는다');
  const { notes } = await s.f.api('/api/knowledge', { action: 'list' });
  assert.deepEqual(notes.map((n) => n.id), [a.note], '질문의 답만 지식 창고에 쌓인다. 지도는 쌓지 않는다');
  assert.equal(c.now, null);
  assert.ok(c.next_at > s.f.now(), '다음 질문은 정한 요일에 이어 간다');
});

test('확인 안 된 답 · 한 번 더 찾고, 그래도 없으면 모자란 채로 남겨 글에 쓰지 않는다', async (t) => {
  const s = await setup(t);
  await s.make();
  await s.finish(map);
  await s.finish(note(0));
  let c = await s.one();
  const q = 'AI 에이전트와 챗봇은 무엇이 다른가', state = () => c.asks.find((x) => x.text === q).state;
  assert.equal(state(), 'open', '다른 질문을 한 뒤 다시 찾는다');
  for (let i = 0; i < 6 && state() !== 'thin'; i++) { await s.field({ action: 'now', id: c.id }); await s.finish(note(0)); c = await s.one(); }
  assert.equal(state(), 'thin');
});

test('지도가 엉뚱하면 기본 질문으로 이어 간다', async (t) => {
  const s = await setup(t);
  await s.make();
  await s.finish('알겠습니다. 질문을 만들겠습니다.');
  const c = await s.one();
  assert.ok(c.asks.length >= 8);
  assert.equal(c.now.kind, 'ask');
});

test('비서가 한 명뿐이면 찾기와 쓰기를 함께 맡긴다', async (t) => {
  const s = await setup(t, ['duet']);
  await s.make();
  await s.finish(map);
  const job = s.jobs().at(-1);
  assert.deepEqual(JSON.parse(job.roles), ['duet']);
  assert.match(Object.values(job).join('\n'), /자료|원문을 웹에서 직접 열어/);
  assert.match(Object.values(job).join('\n'), /사실과 출처/);
});

test('질문 손보기 · 더하기, 먼저 하기, 빼기, 내 관점. 쉬기와 끝내기', async (t) => {
  const s = await setup(t), { id } = await s.make();
  await s.finish(map);
  await s.field({ action: 'add', id, text: '포항의 작은 공장도 쓸 수 있나' });
  let c = await s.one();
  const mine = c.asks.find((x) => x.kind === 'mine');
  assert.equal(c.asks.filter((x) => x.state === 'open')[0].id, mine.id, '내가 더한 질문을 먼저 한다');
  const other = c.asks.find((x) => x.text === '비용은 얼마나 드나');
  await s.field({ action: 'first', ask: other.id });
  assert.equal((await s.one()).asks.filter((x) => x.state === 'open')[0].id, other.id);
  await s.field({ action: 'drop', ask: mine.id });
  assert.ok(!(await s.one()).asks.some((x) => x.id === mine.id));
  await s.field({ action: 'view', ask: other.id, text: '나는 회의록부터 맡겨 봤다' });
  assert.equal((await s.one()).asks.find((x) => x.id === other.id).view, '나는 회의록부터 맡겨 봤다');
  await s.field({ action: 'hold', id });
  assert.equal((await s.one()).status, 'hold');
  await s.field({ action: 'resume', id });
  c = await s.field({ action: 'edit', id, repeat: { days: [2, 4], time: '11:00' } });
  assert.deepEqual(c.fields[0].repeat, { days: [2, 4], time: '11:00' });
  await s.field({ action: 'finish', id });
  assert.equal((await s.one()).status, 'done');
});

test('낡은 지식 · 60일이 지난 답은 다시 확인하고, 새 글이 오면 옛 글은 쓰지 않게 빼 둔다', async (t) => {
  const s = await setup(t), { id } = await s.make();
  await s.finish(map);
  await s.finish(note());
  s.f.sql.exec("UPDATE ieum_field_ask SET state='drop' WHERE state='open'");
  const before = (await s.one()).asks.find((x) => x.state === 'done');
  s.f.sql.exec('UPDATE ieum_field_ask SET checked_at=checked_at-61*86400');
  await s.field({ action: 'now', id });
  let c = await s.one();
  assert.equal(c.now.kind, 'check');
  const job = s.jobs().at(-1);
  assert.match(job.source, /1번 회사는 처리 시간을 30% 줄였다/, '앞에서 확인한 사실을 주고 바뀐 것만 본다');
  await s.finish(note(4));
  c = await s.one();
  const after = c.asks.find((x) => x.id === before.id);
  assert.equal(after.facts, 4);
  assert.notEqual(after.note, before.note);
  const { notes } = await s.f.api('/api/knowledge', { action: 'list' });
  assert.equal(notes.find((n) => n.id === before.note).off, true, '옛 글은 지우지 않고 빼 둔다');
});

test('읽어 온 글 한꺼번에 빼 두기 · 지우지 않고 쓰지 않게만 한다', async (t) => {
  const { f } = await setup(t);
  for (const i of [1, 2, 3]) await f.api('/api/knowledge', { action: 'import', consent: true, notes: [{ path: 'OLD/' + i + '.md', text: '# 옛 글 ' + i + '\n\n내용' }] });
  const { notes } = await f.api('/api/knowledge', { action: 'list' });
  await f.api('/api/knowledge', { action: 'set', ids: notes.slice(0, 2).map((n) => n.id), off: true });
  assert.deepEqual((await f.api('/api/knowledge', { action: 'list' })).notes.map((n) => n.off).sort(), [false, true, true]);
});

// ── 쌓은 지식에서 글로 ──
async function posts(t, rule = {}) {
  const s = await stage(t, { roles: ['duet', 'muse', 'dots'], ed: 2, rule: { repeat: { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', lead: 6 }, ...rule } });
  const x = base(s.f, (role, id, text) => { const flow = s.f.row(id).flow; return s.as(role, 'ieum_submit', { id, text, ...(flow ? { version: JSON.parse(flow).version, handoff: '이어서 써 주세요' } : {}) }); });
  const plan = () => s.f.sql.prepare("SELECT * FROM ieum_plan_request WHERE request_id LIKE 'content-%' ORDER BY id DESC").get();
  const content = () => JSON.parse(s.f.sql.prepare('SELECT body FROM ieum_content ORDER BY id DESC').get().body);
  return { ...x, s, plan, content };
}

test('글쓰기 · 정기 발행이 쌓은 지식부터 꺼내 쓰고, 확인된 사실과 내 관점만 준다', async (t) => {
  const x = await posts(t), { id } = await x.make();
  await x.finish(map);
  await x.finish(note());
  const a = (await x.one()).asks.find((q) => q.state === 'done');
  await x.field({ action: 'view', ask: a.id, text: '나는 회의록부터 맡겨 봤다' });
  await x.at(DAWN);
  const { source } = x.plan();
  assert.match(source, /AI 에이전트와 챗봇은 무엇이 다른가/);
  assert.match(source, /1번 회사는 처리 시간을 30% 줄였다/);
  assert.match(source, /나는 회의록부터 맡겨 봤다/);
  assert.match(source, /\[쓰지 말 것\][^\n]*시장이 두 배가 된다/);
  assert.deepEqual(x.content().field, { id, ask: a.id });
  assert.equal((await x.one()).asks.find((q) => q.id === a.id).posts, 1);
  // 쓸 지식이 떨어지면 새 소식으로 쓰되 내 분야에서 고른다.
  await x.at(DAWN + DAY);
  assert.match(x.plan().source, /\[내 분야\] AI 에이전트를 업무에 쓰기/);
  assert.deepEqual(x.content().field, { id });
});

test('글쓰기 · 관점이 없으면 겪은 일을 지어내지 않게 하고, 쉬는 분야는 쓰지 않는다', async (t) => {
  const x = await posts(t), { id } = await x.make();
  await x.finish(map);
  await x.finish(note());
  const a = (await x.one()).asks.find((q) => q.state === 'done');
  const made = await x.f.api('/api/content', { action: 'start', request_id: crypto.randomUUID(), from: { note: a.note } });
  assert.ok(made.id);
  const src = x.f.sql.prepare('SELECT source FROM ieum_plan_request ORDER BY id DESC').get().source;
  assert.match(src, /\[쓰지 말 것\]/, '결과물에서 만들어도 확인된 사실만 준다');
  assert.match(src, /겪은 일을 지어내지/);
  await x.field({ action: 'hold', id });
  await x.at(DAWN);
  assert.doesNotMatch(x.plan().source, /내 분야|1번 회사/);
});

test('반응 · 가장 좋았던 글의 질문을 더 깊이 판다', async (t) => {
  const x = await posts(t), { id } = await x.make(), { sql } = x.f, now = x.f.now();
  await x.finish(map);
  await x.finish(note());
  const list = x.asks().slice(0, 20).filter((q) => q.kind === 'map').slice(0, 4), owner = list[0].owner;
  const post = (ask, views) => {
    const c = sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at) VALUES(?,?,'글',?,?) RETURNING id").get(owner, crypto.randomUUID(), JSON.stringify({ v: 2, channels: ['threads'], mode: 'auto', field: { id, ask } }), now).id;
    const cols = sql.prepare("SELECT name,type,\"notnull\" AS need,dflt_value AS d,pk FROM pragma_table_info('ieum_post')").all().filter((k) => k.need && k.d === null && !k.pk);
    const val = { owner, content_id: c, texts: '{"all":"글"}', status: 'done', created_at: now, updated_at: now, channels: '["threads"]' };
    const names = [...new Set([...cols.map((k) => k.name), 'content_id', 'status', 'texts'])];
    const p = sql.prepare(`INSERT INTO ieum_post(${names.join(',')}) VALUES(${names.map(() => '?').join(',')}) RETURNING id`).get(...names.map((k) => val[k] ?? 0)).id;
    const need = sql.prepare("SELECT name,\"notnull\" AS need,dflt_value AS d FROM pragma_table_info('ieum_post_target')").all().filter((k) => k.need && k.d === null).map((k) => k.name);
    const tv = { post_id: p, owner, channel: 'threads', status: 'done', done_at: now, reaction: JSON.stringify({ views, likes: 1, comments: 2 }) }, tn = [...new Set([...need, ...Object.keys(tv)])];
    sql.prepare(`INSERT INTO ieum_post_target(${tn.join(',')}) VALUES(${tn.map(() => '?').join(',')})`).run(...tn.map((k) => tv[k] ?? 0));
  };
  post(list[0].id, 100); post(list[1].id, 900); post(list[2].id, 120);
  await x.field({ action: 'now', id });
  const c = await x.one(), hit = c.asks.find((q) => q.kind === 'hit');
  assert.ok(hit, '반응이 뚜렷하게 좋았던 질문에서 새 질문이 나온다');
  assert.equal(hit.parent, list[1].id);
  assert.match(hit.why, /조회 900/);
  assert.equal(c.now.ask, hit.id, '그 질문부터 판다');
});

test('콘텐츠 업무에는 앞 콘텐츠의 보고서를 붙이지 않는다', async (t) => {
  const s = await stage(t, { roles: ['duet', 'muse', 'dots'], ed: 2 }), { f } = s;
  f.sql.prepare("INSERT INTO ieum_knowledge(owner,source,ref,title,body,at) SELECT owner,'job','901','콘텐츠 · 소금빵','소금빵 이야기 게재 보고. 만들 것 올릴 글 게시 예정 한국 시간 주제 소금빵 계정 소개 동네 빵집 매일 아침 구운 빵을 소개합니다 읽는 사람 근처 주민 말투 다정하고 짧게 피할 과장',? FROM ieum_content_rule").run(f.now());
  f.sql.prepare("INSERT INTO ieum_knowledge(owner,source,ref,title,body,at) SELECT owner,'job','902','지식 · 소금빵','소금빵 이야기 지식. 만들 것 올릴 글 게시 예정 한국 시간 주제 소금빵 계정 소개 동네 빵집 매일 아침 구운 빵을 소개합니다 읽는 사람 근처 주민 말투 다정하고 짧게 피할 과장',? FROM ieum_content_rule").run(f.now());
  await s.start({ publish_at: f.now() + 86400 });
  const { id } = f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get();
  await s.get(f.flow(id).active, id);
  const used = f.sql.prepare('SELECT k.ref FROM ieum_knowledge_use u JOIN ieum_knowledge k ON k.id=u.note_id WHERE u.job_id=?').all(id).map((r) => r.ref);
  assert.ok(!used.includes('901'));
  assert.ok(used.includes('902'));
});

test('정리 · 지도와 모자란 답은 결과물 선반에 쌓이지 않고, 답은 지식 창고에만 있다', async (t) => {
  const s = await setup(t);
  await s.make();
  const jobMap = await s.finish(map), thin = await s.finish(note(0));
  const { shelf } = await s.f.api('/api/state');
  for (const j of [jobMap, thin]) assert.ok(shelf.gone.includes('job-' + j.id));
  assert.ok(s.f.row(jobMap.id).closed_at, '완료 확정을 누르지 않는다');
});

test('새 표가 아직 없는 협업실에서도 다른 기능은 그대로 돈다', async (t) => {
  const x = await posts(t);
  x.f.sql.exec('DROP TABLE ieum_field; DROP TABLE ieum_field_ask;');
  assert.deepEqual((await x.f.api('/api/state')).fields, []);
  assert.deepEqual((await x.field({ action: 'overview' })).fields, []);
  await x.at(DAWN);
  assert.ok(x.plan(), '정기 발행은 지금까지처럼 시작한다');
  assert.equal(x.content().field, undefined);
});

test('지킬 것 · 모르는 칸, 빈 이름, 네 번째 분야, 같은 분야는 받지 않는다', async (t) => {
  const s = await setup(t), no = (data, status) => s.f.denied('/api/field', data, undefined, status), make = (name) => ({ action: 'create', request_id: crypto.randomUUID(), name });
  await no({ ...make('빵'), extra: 1 }, 400);
  await no(make(' '), 400);
  await s.field(make('빵'));
  await no(make(' 빵 '), 409);
  await s.field(make('과자'));
  await s.field(make('커피'));
  await no(make('차'), 409);
});

test('다시 확인이 부실해도 멀쩡한 답은 지킨다. 두 번 잇달아 확인하지 못하면 글에서 뺀다', async (t) => {
  const s = await setup(t), { id } = await s.make(), age = () => s.f.sql.exec("UPDATE ieum_field_ask SET checked_at=checked_at-61*86400 WHERE state='done'");
  await s.finish(map);
  await s.finish(note());
  s.f.sql.exec("UPDATE ieum_field_ask SET state='drop' WHERE state='open'");
  const before = (await s.one()).asks.find((x) => x.state === 'done');
  age();
  await s.field({ action: 'now', id });
  await s.finish('모양을 지키지 않은 글입니다.');
  let after = (await s.one()).asks.find((x) => x.id === before.id);
  assert.deepEqual([after.state, after.facts, after.note], ['done', 3, before.note]);
  assert.equal((await s.f.api('/api/knowledge', { action: 'list' })).notes.find((n) => n.id === before.note).off, false);
  age();
  await s.field({ action: 'now', id });
  await s.finish('또 모양을 지키지 않은 글입니다.');
  after = (await s.one()).asks.find((x) => x.id === before.id);
  assert.equal(after.state, 'thin');
});

test('쉬는 중 · ‘지금 하나 더’를 누르면 다시 이어 가고, 저절로 쉬면 화면도 쉬는 중으로 보인다', async (t) => {
  const s = await setup(t), { id } = await s.make();
  await s.finish(map);
  await s.finish(note());
  await s.field({ action: 'hold', id });
  await s.field({ action: 'now', id });
  assert.equal(s.f.sql.prepare('SELECT status FROM ieum_field').get().status, 'on');
  assert.equal((await s.one()).status, 'on');
  s.f.sql.exec("UPDATE ieum_course SET status='hold',problem='두 회차가 잇달아 끝나지 못해 쉬고 있습니다.'");
  const c = await s.one();
  assert.deepEqual([c.status, c.next_at], ['hold', null]);
  await s.field({ action: 'resume', id });
  assert.equal((await s.one()).status, 'on');
});

test('질문이 많이 쌓여도 답한 것과 뺀 것은 자리를 차지하지 않고, 꽉 차면 까닭을 바로 알린다', async (t) => {
  const s = await setup(t), { id } = await s.make(), { owner } = s.f.sql.prepare('SELECT owner FROM ieum_field').get();
  const put = s.f.sql.prepare("INSERT INTO ieum_field_ask(field_id,owner,text,kind,state,rank,created_at) VALUES(?,?,?,'map',?,50,1)");
  for (let i = 0; i < 80; i++) put.run(id, owner, '지난 질문 ' + i, i % 2 ? 'done' : 'drop');
  await s.field({ action: 'add', id, text: '새로 궁금한 것' });
  await assert.rejects(s.field({ action: 'add', id, text: '새로 궁금한 것' }), /이미 있는 질문/);
  for (let i = 0; i < 80; i++) put.run(id, owner, '남은 질문 ' + i, 'open');
  await assert.rejects(s.field({ action: 'add', id, text: '하나 더 궁금한 것' }), /80개/);
});

test('조사 중에 끝내도 그 답은 지식 창고에 들어간다', async (t) => {
  const s = await setup(t), { id } = await s.make();
  await s.finish(map);
  await s.field({ action: 'finish', id });
  await s.finish(note());
  const c = await s.one();
  assert.equal(c.status, 'done');
  assert.equal(c.now, null);
  assert.equal(c.asks.filter((a) => a.state === 'done').length, 1);
});

test('만들다 끊긴 분야 · 이어서 시작하거나 끝낼 수 있다', async (t) => {
  const s = await setup(t), { id } = await s.make();
  s.f.sql.exec("DELETE FROM ieum_course_turn; DELETE FROM ieum_course; UPDATE ieum_field SET body='{}'");
  await s.field({ action: 'resume', id });
  assert.ok((await s.one()).repeat);
  s.f.sql.exec("DELETE FROM ieum_course_turn; DELETE FROM ieum_course; UPDATE ieum_field SET body='{}'");
  await s.field({ action: 'finish', id });
  assert.equal((await s.one()).status, 'done');
});

test('그만둔 글의 이야기는 바로 다음 날 다시 나오지 않고, 한 주 뒤에 다시 쓴다', async (t) => {
  const x = await posts(t);
  await x.make();
  await x.finish(map);
  await x.finish(note());
  const a = (await x.one()).asks.find((q) => q.state === 'done');
  await x.at(DAWN);
  assert.equal(x.content().field.ask, a.id);
  await x.f.api('/api/content', { action: 'drop', id: x.f.sql.prepare('SELECT max(id) AS id FROM ieum_content').get().id });
  await x.at(DAWN + DAY);
  assert.equal(x.content().field.ask, undefined);
  // 하루씩 지나간다. 만들다 만 글이 다음 글을 막지 않게 날마다 치운다. 어느 날 그 이야기가 다시 나오나
  let back = null;
  for (let d = 2; d <= 9 && !back; d++) {
    x.f.sql.exec('UPDATE ieum_content SET cancelled_at=coalesce(cancelled_at,created_at)');
    await x.at(DAWN + d * DAY);
    if (x.content().field?.ask === a.id) back = d;
  }
  assert.ok(back >= 7, back + '일째');
});
