import { test } from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, other, owner, sha } from './project-fixture.mjs';

async function fixtureAuto(t) {
  let now = 2000000000;
  t.mock.method(Date, 'now', () => now * 1000);
  const f = fixture(t),
    uid = () => crypto.randomUUID();
  const pickle = await f.browser('pickle');
  const job = async (roles = ['dots'], workflow = 'parallel', manual = false) =>
    (
      await f.api(
        manual ? '/api/jobs' : '/role-api/jobs',
        { request_id: uid(), title: '내부 검토', source: '미결 사항을 구분합니다.', roles, workflow },
        manual ? account(owner) : pickle,
      )
    ).id;
  const response = (id, role = 'dots', extra = {}) =>
    f.api('/api/result', { id, role, text: '내부 검토 완료 · 결정 필요', ...extra });
  const auto = (a) => f.api('/api/autonomy', a);
  const detail = (id, scope = 'job') => auto({ action: 'detail', scope, id });
  const cycle = f.client('owner', '/mcp', 'ieum_cycle', account(owner));
  const overview = () => auto({ action: 'overview' });
  const policy = {
    enabled: true,
    compile: true,
    documents: true,
    escalate: true,
    auto_finalize: true,
    delay: 15,
  };
  const save = (change = {}) => auto({ action: 'policy', policy: { ...policy, ...change }, confirm: true });
  const row = (id) => f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id);
  const download = (id, format, scope = 'job') =>
    f.request('/api/autonomy', { action: 'download', scope, id, format });
  return {
    f,
    job,
    auto,
    cycle,
    detail,
    response,
    save,
    policy,
    pickle,
    row,
    overview,
    download,
    move: (s) => (now += s),
  };
}
test('자율 점검 · 결과가 모두 도착한 시점에 취합본과 DOCX 생성, 승인 없는 보고와 다른 계정 노출 차단', async (t) => {
  const { f, job, response, detail, overview, row, cycle, move, download } = await fixtureAuto(t);
  const id = await job(['duet', 'dots']);
  await response(id, 'duet');
  assert.equal((await detail(id)).compiled, false);
  assert.equal((await download(id, 'docx')).status, 409);
  await response(id);
  const d = await detail(id);
  assert.equal(d.compiled, true);
  assert.ok(d.generated_at && d.bytes && d.sha256?.length === 64);
  assert.match(d.text, /듀엣/);
  assert.match(d.text, /닷츠/);
  const res = await download(id, 'docx');
  assert.equal(sha(Buffer.from(await res.arrayBuffer())), d.sha256);
  move(7200);
  const r = await cycle({ scheduled: true });
  assert.equal(r.finalized, 0);
  assert.equal(row(id).final, null);
  assert.equal((await overview()).cycles[0].via, 'scheduled');
  await f.denied('/api/autonomy', { action: 'detail', scope: 'job', id }, account(other), 404);
  await f.denied(
    '/api/autonomy',
    { action: 'download', scope: 'job', id, format: 'pdf' },
    account(other),
    404,
  );
  await f.denied('/role-api/autonomy', { action: 'run' }, await f.browser('dots'), 403);
  assert.equal(f.sql.prepare('SELECT COUNT(*) AS n FROM ieum_checkin').get().n, 0);
  await cycle({ scheduled: 'true' }, true);
  await cycle({ owner: other }, true);
});
test('자율 점검 · 유예 만료와 사전 승인 후 한 번만 자동 보고하고 완료 확정은 남긴다', async (t) => {
  const { f, job, response, move, save, cycle, detail, row, auto, policy } = await fixtureAuto(t);
  const id = await job();
  await response(id);
  move(99999);
  await f.denied('/api/autonomy', { action: 'policy', policy }, account(owner), 400);
  await save();
  move(899);
  assert.equal((await cycle({})).finalized, 0);
  await save();
  move(1);
  const trials = await Promise.all([cycle({ scheduled: true }), auto({ action: 'run' })]);
  assert.equal(
    trials.reduce((sum, r) => sum + r.finalized, 0),
    1,
  );
  assert.match(row(id).final, /내부 검토 완료/);
  assert.equal(row(id).final_via, '이음 자동 취합');
  assert.equal(row(id).closed_at, null);
  assert.equal((await cycle({})).finalized, 0);
  const final = await detail(id);
  assert.equal(final.reported, true);
  assert.equal(final.log.filter((p) => p.stage === 'reported').length, 1);
  await f.denied('/api/final', { id, text: '덮어쓰기' }, account(owner), 409);
});
test('자율 점검 · 수동·순차·미해결 지목과 보고 선점은 보호하고 뮤즈 동의를 지킨다', async (t) => {
  const { f, job, response, save, row, move, cycle, pickle } = await fixtureAuto(t);
  await save();
  const manual = await job(['dots'], 'parallel', true),
    mention = await job(),
    seq = await job(['dots'], 'sequential'),
    fast = await job(),
    muse = await job(['muse']);
  for (const id of [manual, mention, fast]) await response(id);
  await response(seq, 'dots', { version: 1, handoff: '검토 완료' });
  await f.api('/api/thread', {
    action: 'post',
    scope: 'job',
    id: mention,
    request_id: 'fixture-mention',
    text: '결정 확인 요청',
    target: 'pickle',
  });
  await f.api('/role-api/final', { id: fast, text: '피클이 작성한 보고' }, pickle);
  await f.denied('/api/result', { id: muse, role: 'dots', text: '미배정' }, account(owner), 403);
  move(1000);
  assert.equal((await cycle({})).finalized, 0);
  for (const id of [manual, mention, seq, muse]) assert.equal(row(id).final, null);
  assert.equal(row(fast).final, '피클이 작성한 보고');
});
test('자율 점검 · 차단된 순차 단계는 재시도 시각에만 재개하며 역할을 대행하지 않음', async (t) => {
  const { f, job, cycle, move, row, save } = await fixtureAuto(t);
  const id = await job(['duet'], 'sequential');
  await f.api('/api/flow', { id, action: 'issue', version: 1, reason: '본문 읽기 실패' });
  move(299);
  assert.equal((await cycle({})).recovered, 0);
  await save({ enabled: false });
  move(10);
  assert.equal((await cycle({})).recovered, 0);
  await save({ enabled: true });
  assert.equal((await cycle({})).recovered, 1);
  assert.equal(row(id).duet, null);
  assert.equal(JSON.parse(row(id).flow).active, 'duet');
  assert.equal((await cycle({})).recovered, 0);
});
test('자율 점검 · 토론 결론은 여섯 형식으로 받을 수 있고 권한 철회는 즉시 적용된다', async (t) => {
  const { f, pickle, cycle, detail, save, download } = await fixtureAuto(t);
  const { id } = await f.api('/api/debate', {
    action: 'create',
    request_id: 'example-debate',
    title: '교육 계획',
    goal: '순서 정리',
    rounds: 1,
    participants: ['pickle', 'duet'],
    consent: true,
  });
  const act = async (browser, action, args) => {
    const { version } = await f.api('/api/debate', { id, action: 'get' });
    return f.api(
      '/role-api/debate',
      { action, id, version, request_id: crypto.randomUUID(), ...args },
      browser,
    );
  };
  await act(await f.browser('duet'), 'speak', { text: '현장 참석을 제안합니다.' });
  await act(pickle, 'conclude', {
    summary: '교육 안내',
    agreement: '맞춤형 교육',
    dissent: '시각 이견',
    pending: '날짜 확인',
    recommendation: '직접 결정',
  });
  await cycle({});
  const d = await detail(id, 'debate');
  assert.ok(d.generated_at);
  assert.match(d.text, /날짜 확인/);
  for (const format of ['docx', 'hwpx', 'pptx', 'xlsx', 'pdf', 'png']) {
    const res = await download(id, format, 'debate');
    assert.equal(res.status, 200, format);
    const data = Buffer.from(await res.arrayBuffer());
    assert.equal(res.headers.get('x-ieum-sha256'), sha(data));
    assert.ok(data.length > 100);
  }
  await save({ documents: false });
  assert.equal((await download(id, 'pdf', 'debate')).status, 409);
});

test('협업 운영 · 최종 보고 전 토론과 같은 번호 업무를 구분하고 다른 협업실 기록을 제외한다', async t=>{
  const {f,job,overview,detail}=await fixtureAuto(t);
  const id=await job();
  const room=await f.api('/api/debate',{action:'create',request_id:'ops-1',consent:true,
    title:'자료 회의',goal:'공개하지 않는 원문',participants:['pickle','duet']});
  assert.equal(id,room.id);
  const result=await overview();
  assert.equal(result.metrics.debates.open,1);
  assert.equal(result.metrics.debates.reported,0);
  assert.equal(result.items.filter(i=>i.id===id).length,2);
  assert.equal(result.items.find(i=>i.scope==='debate').reported,false);
  assert.equal((await detail(room.id,'debate')).documents,false);
  assert.ok(!JSON.stringify(result).includes('공개하지 않는 원문'));
  const foreign=await f.api('/api/autonomy',{action:'overview'},account(other));
  assert.equal(foreign.metrics.debates.total,0);
  assert.equal(foreign.items.length,0);
});

test('병렬 요청 · 연결 후 미전달 건, 재요청 중복 차단, 전원 제출 뒤 피클만 취합', async t => {
  const { f, job, response, save, row, move, cycle } = await fixtureAuto(t);
  await save({ documents:false });
  const id = await job(['duet','muse','dots'], 'parallel', true);
  await response(id,'duet');
  const pending = () => f.sql.prepare("SELECT role FROM ieum_attention WHERE item_id=? AND scope='job' AND done IS NULL ORDER BY role").all(id).map(r=>r.role);
  const request = {id,confirm:true};
  await f.denied('/api/dispatch',request,account(other),409);
  await f.api('/api/dispatch', request);
  assert.deepEqual(pending(),['dots','muse']);
  const previous = row(id).auto_started;
  await f.denied('/api/dispatch',{...request,previous},account(owner),409);
  move(60);
  f.sql.prepare("INSERT INTO ieum_dots_subscription(id,owner,binding,box,verified,expires,created,updated) VALUES ('demo',?,'account','unused',1,?,?,?)").run(owner,previous+3600,previous+60,previous+60);
  await cycle({});
  assert.equal(f.sql.prepare("SELECT at FROM ieum_attention WHERE role='dots' AND item_id=? AND done IS NULL").get(id).at,previous+60);
  await response(id,'muse');
  move(1801);
  await f.api('/api/dispatch',{...request,previous});
  await f.denied('/api/dispatch',{...request,previous},account(owner),409);
  assert.deepEqual(pending(),['dots']);
  await response(id);
  assert.deepEqual(pending(),['pickle']);
  move(3600);
  await cycle({});
  assert.equal(row(id).final,null);
  await f.denied('/api/dispatch',{...request,previous:row(id).auto_started},account(owner),409);
  const fresh = await f.api('/api/jobs',{title:'자료',source:'내용',roles:['dots'],request_id:crypto.randomUUID(),dispatch:true});
  assert.equal(fresh.automatic,true);
  assert.ok(row(fresh.id).auto_started);
});
