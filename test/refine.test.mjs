// 지시 다듬기(worker/refine.js): 짧은 지시를 비서 하나가 상세한 작업 지시서로 바꾸고, 같은 업무가 그 지시서로 본 작업을 시작한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { room } from './manage-fixture.mjs';
import { origin, worker } from './project-fixture.mjs';

const { briefRead, briefSplit, briefJoin } = new Function(readFileSync(new URL('../shared/brief.js', import.meta.url), 'utf8') + ';return { briefRead, briefSplit, briefJoin };')();
const PC = { 'User-Agent': 'ieum-connect/0.15.0' };
const SAID = '우리 동네 소상공인 지원 사업을 정리해 줘';
const BRIEF = `[목적] 처음 신청하는 가게 주인이 읽고, 무엇을 먼저 신청할지 정한다.
[꼭 담을 것]
1. 누가 신청할 수 있는가(업종·매출·지역)
2. 얼마까지 받는가
3. 언제까지 어디에 내는가
4. 떨어지는 까닭 세 가지
[자료] 시청과 중소벤처기업부 공고 가운데 최근 3개월 것 다섯 건 이상. 사실마다 주소와 날짜를 적는다.
[결과 모양] 첫 줄에 결론, 이어서 비교표 하나와 신청 순서. 한 쪽 반.
[하지 말 것] 제도의 뜻을 길게 풀지 않는다. 끝난 공고를 넣지 않는다.
[잘됐는지]
- 표의 금액마다 공고 주소가 있는가
- 마감 날짜에 연도까지 있는가
[짐작한 것] ‘우리 동네’를 협업실 소개에 있는 시로 보았다.
[담당]
제미나이 | 공고를 찾아 표로 정리한다. 금액과 마감은 원문 그대로 적는다.
닷츠 | 표의 금액과 마감을 공고와 대조하고 틀린 곳을 고친다.`;

// 비서를 PC로 맡기고 한 번 조회하게 한다. 그래야 ‘지금 바로 부를 수 있는 비서’로 본다
async function begin(t, list = ['duet', 'gemini', 'dots']) {
  const f = room(t);
  await f.ready;
  f.poll = {};
  for (const role of list) {
    const { token } = await f.api('/api/rest', { role, action: 'issue', revision: null });
    f.poll[role] = async () => (await worker.fetch(new Request(origin + '/api/v1/' + role + '/poll', { headers: { ...PC, Authorization: 'Bearer ' + token } }), f.env)).json();
    await f.poll[role]();
    await f.api('/api/runnerset', { role, runner: 'pc' });
    await f.tool(role);
  }
  f.call = async (role, name, args) => (await f.tool(role))(name, args);
  f.start = async (more = {}) => (await f.api('/api/jobs', { request_id: crypto.randomUUID(), title: SAID, source: SAID, roles: ['gemini', 'dots'], dispatch: true, refine: true, ...more })).id;
  f.plan = async (more = {}) => {
    const request_id = crypto.randomUUID();
    await f.api('/api/pickleplan', { action: 'create', request_id, title: SAID, source: SAID, roles: ['duet', 'gemini', 'dots'], roles_locked: false, dispatch: true, refine: true, ...more });
    return f.sql.prepare('SELECT id FROM ieum_job WHERE request_id=?').get(request_id)?.id ?? null;
  };
  f.brief = async (id, text = BRIEF) => { const role = f.flow(id).active, { flow } = await f.call(role, 'ieum_get', { id }); return f.call(role, 'ieum_submit', { id, version: flow.version, text }); };
  f.tasks = (id) => JSON.parse(f.row(id).tasks ?? 'null');
  return f;
}
const no = async (p, re) => assert.match(JSON.stringify(await p.catch((e) => e.message ?? String(e))), re);

test('지시서 읽기 · 제목을 조금 다르게 써도 읽고, 담당은 따로 떼고, 빠진 칸을 알려 준다', () => {
  const r = briefRead(BRIEF);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.crew.map((c) => c.role), ['gemini', 'dots']);
  assert.match(r.crew[0].task, /^공고를 찾아/);
  assert.ok(!r.body.includes('닷츠 |') && r.body.includes('[잘됐는지]\n- 표의 금액마다'));
  const md = briefRead(BRIEF.replace('[목적] ', '## 목적\n').replace('[꼭 담을 것]', '**[꼭 담을 것]**').replace('[하지 말 것] ', '### 하지 말 것\n'));
  assert.deepEqual(md.missing, []);
  assert.deepEqual(briefRead('잘 정리해 주세요').missing, ['목적', '꼭 담을 것', '결과 모양', '하지 말 것', '잘됐는지', '짐작한 것']);
  assert.ok(briefRead(BRIEF.replace('[결과 모양]', '[결과]')).missing.includes('결과 모양'));
  // 글 속의 ‘자료’ 같은 말은 제목으로 보지 않는다
  assert.equal(briefRead(BRIEF.replace('4. 떨어지는 까닭 세 가지', '자료 다섯 곳을 견준 결과')).parts['꼭 담을 것'].split('\n').length, 4);
});
test('지시서 붙이기 · 내가 한 말은 그대로 앞에 남고 다시 나눌 수 있다', () => {
  const all = briefJoin(SAID, '듀엣', '[목적]\n읽는 사람');
  assert.ok(all.startsWith(SAID + '\n\n[작업 지시서 · 듀엣'));
  assert.deepEqual(briefSplit(all), { said: SAID, by: '듀엣', text: '[목적]\n읽는 사람' });
  assert.deepEqual(briefSplit(SAID), { said: SAID, by: null, text: '' });
});
test('맡기면 만드는 비서가 아닌 비서가 먼저 지시서를 쓰고, 만드는 비서는 아직 부르지 않는다', async (t) => {
  const f = await begin(t), id = await f.start();
  assert.equal(f.flow(id).active, 'duet');
  assert.equal(f.open('duet').length, 1);
  assert.equal(f.open('gemini').length + f.open('dots').length, 0);
  const job = await f.call('duet', 'ieum_get', { id });
  assert.match(job.brief.task, /지시서/);
  for (const k of ['목적', '꼭 담을 것', '결과 모양', '하지 말 것', '잘됐는지', '짐작한 것', '담당']) assert.ok(job.brief.task.includes('[' + k + ']'), k);
  assert.match(job.brief.task, /dots\(닷츠.*gemini\(제미나이/s);
  assert.equal(job.source, SAID);
  const mine = (await f.api('/api/state')).jobs.find((j) => j.id === id);
  assert.deepEqual(mine.flow.refine.then, ['dots', 'gemini']);
  // 기한 줄도 15분이다. 두 시간 뒤에 넘긴다고 적지 않는다
  const [term] = (await f.api('/api/manage', { action: 'terms' })).terms.filter((x) => x.id === id);
  assert.deepEqual([term.role, term.due, term.hand], ['duet', mine.flow.refine.until, 0]);
});
test('지시서가 오면 같은 업무가 본 작업으로 바뀌고, 비서마다 자세한 할 일을 받는다', async (t) => {
  const f = await begin(t), id = await f.start();
  const r = await f.brief(id);
  assert.match(r.message, /닷츠·제미나이/);
  const row = f.row(id);
  assert.deepEqual(JSON.parse(row.roles), ['dots', 'gemini']);
  assert.equal(row.flow, null);
  assert.equal(row.duet, null, '지시서는 결과로 남지 않는다');
  assert.ok(row.source.startsWith(SAID + '\n\n[작업 지시서 · 듀엣'));
  assert.match(f.tasks(id).gemini, /^공고를 찾아/);
  assert.equal(f.open('gemini').length, 1);
  assert.equal(f.open('dots').length, 1);
  assert.equal(f.open('duet').length, 0);
  const job = await f.call('gemini', 'ieum_get', { id });
  assert.match(job.brief.task, /공고를 찾아.*작업 지시서.*잘됐는지/s);
  await f.call('gemini', 'ieum_submit', { id, text: '공고 다섯 건' });
  assert.equal(f.row(id).gemini, '공고 다섯 건');
});
test('빠진 칸이 있으면 받지 않고 무엇이 빠졌는지 알려 준다', async (t) => {
  const f = await begin(t), id = await f.start();
  await no(f.brief(id, '잘 정리해 주세요. 자세하고 정확하게 부탁합니다.'), /목적.*꼭 담을 것/);
  assert.ok(f.flow(id).refine);
  await f.brief(id);
  assert.equal(f.row(id).flow, null);
});
test('차례대로 하는 일도 지시서 뒤에 정한 차례로 간다', async (t) => {
  const f = await begin(t), id = await f.start({ dispatch: undefined, workflow: 'sequential', order: ['gemini', 'dots'], tasks: { gemini: '자료를 찾아 주세요' }, delay_minutes: 30 });
  const before = f.flow(id).version, r = await f.brief(id), flow = f.flow(id);
  assert.deepEqual(flow.sequence, ['gemini', 'dots', 'pickle']);
  assert.equal(flow.active, 'gemini');
  assert.ok(flow.version > before);
  assert.equal(flow.delay_minutes, 30);
  assert.equal(flow.refine, undefined);
  assert.match(f.tasks(id).gemini, /^공고를 찾아/, '한 문장 지시보다 지시서의 할 일이 낫다');
  assert.equal(r.active, 'gemini');
});
test('만드는 비서가 하나뿐이고 그 비서만 있으면 스스로 다듬고, 이어서 다시 불린다', async (t) => {
  const f = await begin(t, ['duet']), id = await f.start({ roles: ['duet'] });
  assert.equal(f.flow(id).active, 'duet');
  const first = f.open('duet')[0].event_id;
  await f.brief(id);
  const next = f.open('duet');
  assert.equal(next.length, 1);
  assert.notEqual(next[0].event_id, first, '본 작업은 새로 부른다');
});
test('나눠 하기 · 지시서를 먼저 쓰고, 이끄는 비서가 그 지시서로 나눈다', async (t) => {
  const f = await begin(t), id = await f.start({ dispatch: undefined, roles: ['duet'], workflow: 'sequential', share: true });
  assert.notEqual(f.flow(id).active, 'duet', '이끄는 비서와 다른 비서가 다듬는다');
  assert.doesNotMatch((await f.call(f.flow(id).active, 'ieum_get', { id })).brief.task, /\[담당\]/);
  await f.brief(id);
  assert.equal(f.flow(id).active, 'duet');
  const job = await f.call('duet', 'ieum_get', { id });
  assert.match(job.brief.task, /ieum_share.*작업 지시서/s);
});
test('비서를 고르지 않으면 지시서를 쓰는 비서가 담당까지 정하고, 피클을 기다리지 않는다', async (t) => {
  const f = await begin(t), id = await f.plan();
  assert.ok(id, '업무가 바로 생긴다');
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_plan_request').get().n, 0);
  const role = f.flow(id).active;
  assert.match((await f.call(role, 'ieum_get', { id })).brief.task, /1~3명/);
  await f.brief(id);
  assert.deepEqual(JSON.parse(f.row(id).roles), ['dots', 'gemini']);
  assert.equal(f.row(id).automatic, 1);
  assert.doesNotMatch(f.row(id).created_via, /^관리자/, '내가 고른 비서가 아니므로 늦으면 묻지 않고 넘긴다');
});
test('담당을 적지 않았으면 이음이 알맞은 비서를 고른다', async (t) => {
  const f = await begin(t), id = await f.plan();
  await f.brief(id, BRIEF.split('[담당]')[0]);
  assert.ok(JSON.parse(f.row(id).roles).length >= 1);
  assert.equal(f.row(id).flow, null);
});
test('내가 고른 비서는 지시서를 쓰는 비서가 바꾸지 못한다', async (t) => {
  const f = await begin(t), id = await f.plan({ roles: ['dots'], roles_locked: true });
  await f.brief(id);
  assert.deepEqual(JSON.parse(f.row(id).roles), ['dots']);
});
test('15분 안에 오지 않으면 내가 적은 말 그대로 시작한다', async (t) => {
  const f = await begin(t), id = await f.start();
  f.go(10); await f.cron();
  assert.ok(f.flow(id).refine);
  const old = await f.call('duet', 'ieum_get', { id });
  f.go(6); await f.cron();
  const row = f.row(id);
  assert.equal(row.flow, null);
  assert.equal(row.source, SAID);
  assert.deepEqual(JSON.parse(row.roles), ['dots', 'gemini']);
  assert.equal(f.open('gemini').length, 1);
  await no(f.call('duet', 'ieum_submit', { id, version: old.flow.version, text: BRIEF }), /찾을 수 없|순차|바뀌/);
  assert.equal(f.row(id).duet, null);
});
test('못 한다고 하거나, 내가 기다리지 않겠다고 하면 바로 시작한다', async (t) => {
  const f = await begin(t), a = await f.start(), b = await f.start();
  await f.call('duet', 'ieum_submit', { id: a, version: f.flow(a).version, action: 'issue', text: '사용 한도입니다' });
  assert.equal(f.row(a).flow, null);
  await f.api('/api/flow', { id: b, version: f.flow(b).version, action: 'retry' });
  assert.equal(f.row(b).flow, null);
  assert.equal(f.row(b).source, SAID);
});
test('다듬던 비서를 끄면 다른 비서가 이어 쓰거나 그대로 시작하고, 협업실을 쉬는 동안에는 시작하지 않는다', async (t) => {
  const f = await begin(t), id = await f.start();
  await f.api('/api/roleswitch', { role: 'duet', enabled: false });
  f.go(16); await f.cron();
  assert.equal(f.row(id).flow, null);
  assert.deepEqual(JSON.parse(f.row(id).roles), ['dots', 'gemini']);
  await f.api('/api/roleswitch', { role: 'duet', enabled: true });
  for (const r of ['duet', 'gemini', 'dots']) await f.poll[r]();
  const b = await f.start({ roles: ['dots'] });
  assert.ok(f.flow(b).refine);
  await f.pause(); f.go(20); await f.cron();
  assert.ok(f.flow(b).refine);
  await f.resume(); await f.cron();
  assert.equal(f.row(b).flow, null);
});
test('긴 일도 회차마다 지시서를 쓰되, 정해 둔 비서별 할 일은 그대로 둔다', async (t) => {
  const f = await begin(t), id = await f.start({ dispatch: undefined, workflow: 'sequential', order: ['gemini', 'dots'], tasks: { gemini: '지식 노트 모양으로 조사하기' }, refine: 'keep' });
  assert.doesNotMatch((await f.call(f.flow(id).active, 'ieum_get', { id })).brief.task, /\[담당\]/);
  await f.brief(id);
  assert.equal(f.tasks(id).gemini, '지식 노트 모양으로 조사하기');
  await f.api('/api/course', { action: 'create', request_id: crypto.randomUUID(), title: '지원 사업 소식', aim: '매주 지원 사업 소식을 쌓아 줘', axis: 'pile', way: 'split', repeat: { days: [1], time: '09:00' }, turns: 4 });
  const turn = f.sql.prepare("SELECT flow FROM ieum_job WHERE request_id LIKE 'course-%'").get();
  assert.ok(JSON.parse(turn.flow).refine);
});
test('지금 부를 수 있는 비서가 없으면 예전처럼 바로 맡긴다', async (t) => {
  const f = await begin(t, []), id = await f.start({ roles: ['duet'] });
  assert.equal(f.row(id).flow, null);
  assert.deepEqual(JSON.parse(f.row(id).roles), ['duet']);
  assert.equal(await f.plan(), null);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_plan_request').get().n, 1);
});
test('같은 요청을 두 번 보내도 업무는 하나이고, 지시서가 붙은 뒤에도 거절하지 않는다', async (t) => {
  const f = await begin(t), request_id = crypto.randomUUID(), id = await f.start({ request_id });
  assert.equal(await f.start({ request_id }), id);
  await f.brief(id);
  assert.equal(await f.start({ request_id }), id);
  const p = crypto.randomUUID(), one = await f.plan({ request_id: p });
  await f.plan({ request_id: p });
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job WHERE request_id=?').get(p).n, 1);
  assert.equal(one, null, 'plan()은 새 번호로 찾으므로 비어 있다');
});
test('비서와 피클은 지시 다듬기를 시키지 못하고, 모르는 값은 받지 않는다', async (t) => {
  const f = await begin(t);
  await no(f.start({ refine: 'yes' }), /refine/);
  const pickle = await f.tool('pickle');
  await no(pickle('ieum_create', { request_id: crypto.randomUUID(), title: '가', source: '나', roles: ['duet'], refine: true }), /refine|알 수 없|허용|지원/i);
});
