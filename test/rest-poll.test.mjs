// Use the shipped Worker and in-memory migrations. Poll requests carry no browser
// origin, account or cookies, just like a role's scheduled HTTP client.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, origin, owner, other, worker, pickleMakes } from './project-fixture.mjs';

const header = (token) => ({ Authorization: 'Bearer ' + token });
const path = (role, action = 'poll') => '/api/v1/' + role + '/' + action;
const request = (f, url, headers, method = 'GET') =>
  worker.fetch(new Request(origin + url, { method, headers }), f.env);
const issue = (f, role, revision = null, who = owner) =>
  f.api('/api/rest', { action: 'issue', role, revision }, account(who));
const overview = async (f, who = owner) =>
  (await f.api('/api/automation', { action: 'overview' }, account(who))).rest;
const status = async (f, role, who) => (await overview(f, who)).find((entry) => entry.role === role);
const job = (roles, extra = {}) => ({
  request_id: crypto.randomUUID(),
  title: '가상 비공개 제목',
  source: '가상 비공개 원문',
  roles,
  ...extra,
});
function setup(t) {
  const f = fixture(t);
  let now = 2_000_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  f.tick = (seconds = 300) => (now += seconds);
  return f;
}
async function poll(f, role, token, action = 'poll', custom = false) {
  const res = await request(f, path(role, action), custom ? { 'X-Ieum-Key': token } : header(token));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.equal(res.headers.has('set-cookie'), false);
  const data = await res.json();
  assert.equal(data.role, role);
  assert.equal(data.scheduled, action === 'poll');
  assert.equal(data.checked_at, Date.now() / 1000);
  assert.equal(data.poll_after_seconds, role === 'dots' ? 3600 : 300);
  assert.equal(typeof data.needs_attention, 'boolean');
  assert.equal(typeof data.truncated, 'boolean');
  for (const key of ['ready', 'mentions', 'signals'])
    assert.ok(Number.isInteger(data[key]) && data[key] >= 0);
  assert.ok(data.revision);
  assert.ok(!JSON.stringify(data).includes(token));
  assert.doesNotMatch(
    JSON.stringify(data),
    /가상 비공개|test-owner|unrelated-owner|request_id|cookie|mcp_hash/,
  );
  return data;
}

test('REST · 수동 시험과 5분 경과 후 두 번의 예약 조회가 기존 통합 조회와 분리된다', async (t) => {
  const f = setup(t);
  await f.api('/api/monitor', { role: 'pickle', interval_minutes: 15, external_confirmed: true });
  const monitor = () => f.sql.prepare('SELECT * FROM ieum_monitor').all();
  const before = monitor();
  const initial = await overview(f);
  assert.deepEqual(initial.map((r) => r.role).sort(), ['dots', 'duet', 'gemini', 'grok', 'muse', 'pickle']);
  for (const r of initial.filter((x) => !['duet', 'gemini', 'grok'].includes(x.role))) {
    assert.equal(r.revision, null);
    assert.equal(r.polls, 0);
    assert.ok(r.url.endsWith(path(r.role)));
    // 앱 예약 주기: 닷츠 ChatGPT 1시간 · 피클 앱 매일(5분 불가) · 뮤즈 5분(가능한 가장 짧은 간격)
    assert.match(r.prompt, { dots: /1시간/, pickle: /매일/, muse: /5분/ }[r.role]);
  }
  const { token, revision } = await issue(f, 'pickle');
  assert.ok(token && revision);
  const check = await poll(f, 'pickle', token, 'check');
  assert.deepEqual(
    [check.needs_attention, check.ready, check.mentions, check.signals, check.next],
    [false, 0, 0, 0, null],
  );
  const tested = await status(f, 'pickle');
  assert.equal(tested.revision, revision);
  assert.equal(tested.last_test, check.checked_at);
  assert.equal(tested.last_poll, null);
  assert.equal(tested.polls, 0);
  const first = f.tick();
  await poll(f, 'pickle', token, 'poll', true);
  const second = f.tick();
  await poll(f, 'pickle', token);
  const manual = f.tick(15);
  await poll(f, 'pickle', token, 'check');
  const current = await status(f, 'pickle');
  assert.deepEqual(
    [
      current.polls,
      current.previous_poll,
      current.last_poll,
      current.last_scheduled,
      current.last_test,
      current.last_ready,
    ],
    [2, first, second, second, manual, 0],
  );
  const stored = f.sql.prepare("SELECT * FROM ieum_role_key WHERE kind='rest' AND retired_at IS NULL AND owner=? AND role=?").get(owner, 'pickle');
  assert.ok(stored.digest && !JSON.stringify(stored).includes(token));
  assert.ok(!JSON.stringify(current).includes(token));
  assert.ok(!JSON.stringify(current).includes(stored.digest));
  assert.equal((await status(f, 'muse')).last_test, null);
  assert.equal((await status(f, 'pickle', other)).revision, null);
  assert.deepEqual(monitor(), before);
  for (const table of ['ieum_checkin', 'ieum_automation_window', 'ieum_guidance'])
    assert.equal(f.sql.prepare('SELECT count(*) n FROM ' + table).get().n, 0);
});

test('REST · 접근 경로·역할·헤더를 엄격히 구분하고 거절된 요청은 집계하지 않는다', async (t) => {
  const f = setup(t);
  const browser = await f.browser('pickle');
  const { key } = await f.api('/api/key', { role: 'muse' });
  const { token } = await issue(f, 'muse');
  const auth = header(token);
  for (const [url, headers, expected, method] of [
    [path('muse'), {}, 401],
    [path('muse'), account(owner), 401],
    [path('muse'), browser, 401],
    [path('muse'), header(key), 401],
    [path('muse'), { Authorization: 'Basic ' + token }, 401],
    [path('muse'), { ...auth, 'X-Ieum-Key': token }, 401],
    [path('pickle'), auth, 401],
    [path('muse') + '?role=pickle', auth, 400],
    [path('muse', 'check') + '?access_token=example', auth, 400],
    [path('muse'), auth, 405, 'POST'],
    [path('muse', 'check'), auth, 405, 'PUT'],
  ]) {
    const response = await request(f, url, headers, method);
    assert.equal(response.status, expected, url);
    assert.ok(!(await response.text()).includes(token));
  }
  await f.denied('/api/rest', { action: 'issue', role: 'pickle', revision: null }, browser, 401);
  await f.denied('/api/rest', { action: 'issue', role: 'owner', revision: null }, account(owner), 400);
  await f.denied('/role-api/rest', { action: 'issue', role: 'pickle', revision: null }, browser, 403);
  await f.denied('/api/automation', { action: 'overview' }, auth, 401);
  await f.denied('/api/result', { id: 1, role: 'muse', text: '가상 비공개 결과', reviewed: true }, auth, 401);
  assert.equal(
    (await f.request('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/list' }, auth)).status,
    401,
  );
  const info = await status(f, 'muse');
  assert.deepEqual([info.polls, info.last_poll, info.last_test], [0, null, null]);
});

test('REST · 교체와 폐기는 현재 키에만 적용하고 다른 계정과 기존 연결을 보존한다', async (t) => {
  const f = setup(t);
  const pickle = await f.browser('pickle');
  const { key } = await f.api('/api/key', { role: 'muse' });
  const read = f.client('muse', '/bridge', 'ieum_status', header(key));
  const old = await issue(f, 'muse');
  await f.denied('/api/rest', { action: 'issue', role: 'muse', revision: null }, account(owner), 409);
  const peer = await issue(f, 'muse', null, other);
  const lead = await issue(f, 'pickle');
  await poll(f, 'muse', old.token);
  const current = await issue(f, 'muse', old.revision);
  assert.notEqual(current.token, old.token);
  assert.notEqual(current.revision, old.revision);
  assert.equal((await status(f, 'muse')).polls, 0);
  for (const action of ['revoke', 'issue'])
    await f.denied('/api/rest', { action, role: 'muse', revision: old.revision }, account(owner), 409);
  await f.denied(
    '/api/rest',
    { action: 'revoke', role: 'muse', revision: current.revision },
    account(other),
    409,
  );
  assert.equal((await request(f, path('muse'), header(old.token))).status, 401);
  await poll(f, 'muse', current.token);
  await f.api('/api/rest', { action: 'revoke', role: 'muse', revision: current.revision });
  assert.equal((await request(f, path('muse', 'check'), header(current.token))).status, 401);
  assert.equal((await status(f, 'muse')).revision, null);
  await poll(f, 'muse', peer.token);
  await poll(f, 'pickle', lead.token);
  assert.equal((await read({})).role, 'muse');
  assert.equal((await f.api('/role-api/state', undefined, pickle)).role, 'pickle');
});

test('REST · 뮤즈 배정에서 피클 보고까지 기존 문안 승인과 제출 이력을 유지한다', async (t) => {
  const f = setup(t);
  pickleMakes(f.sql, owner);
  const muse = await issue(f, 'muse');
  const lead = await issue(f, 'pickle');
  const peer = await issue(f, 'muse', null, other);
  const browser = await f.browser('pickle');
  const { key } = await f.api('/api/key', { role: 'muse' });
  const submit = f.client('muse', '/bridge', 'ieum_submit', header(key));
  await f.api('/api/jobs', job(['muse']));
  await f.api('/api/jobs', job(['duet', 'muse'], { workflow: 'sequential' }));
  const { id } = await f.api('/role-api/jobs', job(['muse']), browser);
  const records = () =>
    ['ieum_job', 'ieum_attention', 'ieum_progress'].map((table) =>
      f.sql.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all(),
    );
  const before = records();
  const signal = await poll(f, 'muse', muse.token);
  assert.equal(signal.ready, 1);
  assert.equal(signal.needs_attention, true);
  assert.deepEqual(signal.next, { scope: 'job', id });
  assert.equal((await poll(f, 'muse', peer.token)).needs_attention, false);
  assert.equal((await poll(f, 'pickle', lead.token)).needs_attention, false);
  assert.deepEqual(records(), before);
  const text = '가상 비공개 문안';
  assert.equal(f.sql.prepare('SELECT muse FROM ieum_job WHERE id=?').get(id).muse, null);
  await submit({ id, text });
  f.tick();
  assert.equal((await poll(f, 'muse', muse.token)).needs_attention, false);
  const report = await poll(f, 'pickle', lead.token);
  assert.equal(report.ready, 1);
  assert.deepEqual(report.next, { scope: 'job', id });
  const row = f.sql.prepare('SELECT muse,final FROM ieum_job WHERE id=?').get(id);
  assert.deepEqual([row.muse, row.final], [text, null]);
});

test('REST · 일반 업무는 명시적으로 취합을 요청한 동안에만 피클 차례로 표시한다', async (t) => {
  const f = setup(t);
  const { token } = await issue(f, 'pickle');
  const { id } = await f.api('/api/jobs', job(['duet']));
  await f.api('/api/result', { id, role: 'duet', text: '가상 비공개 검토' });
  for (const requested of [false, true, false]) {
    await f.api('/api/reportrequest', { id, requested });
    const signal = await poll(f, 'pickle', token);
    assert.equal(signal.needs_attention, requested);
    assert.equal(signal.ready, Number(requested));
    assert.deepEqual(signal.next, requested ? { scope: 'job', id } : null);
    f.tick();
  }
});

test('REST · 토론 발언과 미해결 지목을 분리하고 일시 정지하면 신호를 멈춘다', async (t) => {
  const f = setup(t);
  const { token } = await issue(f, 'muse');
  const d = await f.api('/api/debate', {
    action: 'create',
    consent: true,
    request_id: crypto.randomUUID(),
    participants: ['pickle', 'duet', 'muse'],
    title: '가상 비공개 주제',
    goal: '가상 비공개 목표',
  });
  const ref = { scope: 'debate', id: d.id };
  const signal = () => poll(f, 'muse', token);
  assert.equal((await signal()).needs_attention, false);
  const message = await f.api('/api/thread', {
    ...ref,
    action: 'post',
    text: '가상 비공개 댓글',
    target: 'muse',
    request_id: crypto.randomUUID(),
  });
  f.tick();
  const mentioned = await signal();
  assert.equal(mentioned.mentions, 1);
  assert.equal(mentioned.ready, 0);
  assert.equal(mentioned.needs_attention, true);
  await f.api('/api/thread', { action: 'resolve', ...ref, comment_id: message.comment_id });
  f.tick();
  assert.equal((await signal()).needs_attention, false);
  const { key } = await f.api('/api/key', { role: 'duet' });
  const speak = f.client('duet', '/bridge', 'ieum_debate', header(key));
  const next = await speak({
    action: 'speak',
    id: d.id,
    version: d.version,
    request_id: crypto.randomUUID(),
    text: '가상 비공개 발언',
  });
  f.tick();
  const active = await signal();
  assert.equal(active.ready, 1);
  assert.deepEqual(active.next, ref);
  await f.api('/api/debate', {
    action: 'pause',
    id: d.id,
    version: next.version,
    request_id: crypto.randomUUID(),
  });
  f.tick();
  assert.equal((await signal()).needs_attention, false);
});

test('scheduled guidance update is separate from real work and clears after integrated check-in',async t=>{
  const f=setup(t);
  for(const role of ['pickle','muse']){
    const {token}=await issue(f,role);
    const browser=await f.browser(role);
    f.sql.prepare("INSERT INTO ieum_checkin(owner,role,at,kind,via,scheduled,ready,revision) VALUES(?,?,1,'integrated','browser',1,0,'stale')").run(owner,role);
    assert.equal((await poll(f,role,token,'check')).needs_attention,false);
    const signal=await poll(f,role,token);
    assert.equal(signal.guidance_update,true);
    assert.equal(signal.needs_attention,true);
    assert.deepEqual([signal.ready,signal.signals,signal.next],[0,0,null]);
    const result=await f.api('/role-api/automation',{action:'check',scheduled:true},browser);
    assert.equal(result.skill.revision,signal.revision);
    assert.equal((await poll(f,role,token)).needs_attention,false);
    const state=await f.api('/api/live',{action:'overview'});
    assert.equal(state.agents.find(a=>a.role===role).instructions.sent_revision,signal.revision);
  }
});

test('피클 · 조회 직후 생긴 보고 요청은 다음 예약까지 유지되고 최종 저장 후 사라진다',async t=>{
  const f=setup(t), {token}=await issue(f,'pickle'), browser=await f.browser('pickle');
  const {id}=await f.api('/role-api/jobs',job(['dots']),browser);
  const view=async()=> (await f.api('/api/state')).pickle_reports;
  const before=await poll(f,'pickle',token);
  f.tick(17);
  await f.api('/api/result',{id,role:'dots',text:'검토 완료'});
  // 피클 앱 예약은 매일이라 26시간까지는 늦은 것이 아니다. PC가 맡으면 정한 간격 + 1분
  f.tick(93_500);
  let [row]=await view();
  assert.deepEqual([row.stage,row.late,row.late_after],['awaiting_poll',false,93600]);
  await f.api('/api/runnerset',{role:'pickle',runner:'pc',pc_interval:600});
  f.sql.prepare("INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,'pickle','pc','00000000pc',?)").run(owner,before.checked_at);
  [row]=await view();
  assert.deepEqual([row.late,row.late_after],[true,660]);
  await f.api('/api/runnerset',{role:'pickle',runner:'app'});
  f.tick(100);
  [row]=await view();
  assert.equal(row.stage,'awaiting_poll');
  assert.equal(row.last_poll,before.checked_at);
  assert.equal(row.late,true);
  assert.deepEqual(await view(),[row]);
  assert.deepEqual((await f.api('/api/state',undefined,account(other))).pickle_reports,[]);
  assert.equal((await f.api('/role-api/state',undefined,browser)).pickle_reports,undefined);
  const signal=await poll(f,'pickle',token);
  assert.equal(signal.action,'finalize');
  assert.deepEqual(signal.next,{scope:'job',id});
  assert.equal((await view())[0].stage,'awaiting_check');
  const check=await f.api('/role-api/automation',{action:'check',scheduled:true},browser);
  assert.equal(check.suggested_next.id,id);
  assert.equal((await view())[0].stage,'checked');
  f.tick();
  assert.equal((await poll(f,'pickle',token)).action,'finalize');
  await f.api('/role-api/final',{id,text:'최종 보고'},browser);
  assert.deepEqual(await view(),[]);
  f.tick();
  assert.equal((await poll(f,'pickle',token)).action,undefined);
});

test('테스트 · 접근, 예약, 수동 시험 기록은 분리하고 소유자만 점검한다',async t=>{
  const f=setup(t);
  const probe=(role,route='access')=>f.api('/api/automation',{action:'route_probe',role,route});
  for(const role of ['pickle','muse','duet','dots']){
    assert.equal((await probe(role)).at,null);
    assert.ok(!(await probe(role,'tracking')).at);
  }
  const browser=await f.browser('pickle');
  await f.denied('/role-api/automation',{action:'route_probe',role:'pickle',route:'access'},browser,403);
  const {token}=await issue(f,'pickle');
  await poll(f,'pickle',token,'check');
  assert.equal((await probe('pickle','tracking')).at,null);
  f.tick();
  await poll(f,'pickle',token);
  assert.equal((await probe('pickle','tracking')).at,Date.now()/1000);
  assert.equal(f.sql.prepare('select count(*) n from ieum_checkin').get().n,0);
  const setupResult=await f.client('dots','/mcp','ieum_setup',account(owner))({role:'dots'});
  assert.equal(setupResult.access_status.account_seen,Date.now()/1000);
  assert.equal((await probe('dots')).at,Date.now()/1000);
  assert.equal(f.sql.prepare('select last_read from ieum_dots_activity').get().last_read,null);
});

test('테스트 · 제미나이·그록은 시험 신호 없이 PC 연결 도구 조회를 기다리고, 알림 구독을 요구하지 않는다',async t=>{
  const f=setup(t);
  const probe=(role,route='tracking',send=false)=>f.api('/api/automation',{action:'route_probe',role,route,send});
  for(const role of ['gemini','grok']){
    // 예) 연결 전: 자동 실행 테스트는 바로 대기 상태(설정 필요 아님), 접속 테스트는 설정 필요.
    assert.deepEqual(await probe(role),{now:Date.now()/1000,ready:true,at:null});
    assert.equal((await probe(role,'access')).ready,false);
    await f.denied('/api/automation',{action:'route_probe',role,route:'tracking',send:true},undefined,409);
  }
  const {token}=await issue(f,'gemini');
  f.tick();
  await poll(f,'gemini',token);
  assert.equal((await probe('gemini')).at,Date.now()/1000);
  assert.equal((await probe('grok')).at,null);
  assert.equal(f.sql.prepare("select count(*) n from ieum_job where test_until is not null").get().n,0);
});

test('닷츠 · 전용 키로 1시간 REST 조회를 쓰고 새 업무가 생기면 needs_attention으로 알린다', async (t) => {
  const f = setup(t);
  const { token } = await issue(f, 'dots');
  const muse = (await issue(f, 'muse')).token;
  const check = await poll(f, 'dots', token, 'check');
  assert.deepEqual([check.needs_attention, check.ready, check.next], [false, 0, null]);
  // A key only works for its own role.
  assert.equal((await request(f, path('dots', 'check'), header(muse))).status, 401);
  assert.equal((await request(f, path('muse', 'check'), header(token))).status, 401);
  const browser = await f.browser('pickle');
  const { id } = await f.api('/role-api/jobs', job(['dots']), browser);
  f.tick();
  const signal = await poll(f, 'dots', token);
  assert.equal(signal.needs_attention, true);
  assert.equal(signal.ready, 1);
  assert.deepEqual(signal.next, { scope: 'job', id });
  const row = await status(f, 'dots');
  assert.equal(row.polls, 1);
  assert.ok(row.url.endsWith('/api/v1/dots/poll'));
  // 닷츠 기본 메시지는 키 없이 앱 연결 조회(ChatGPT 예약은 헤더 GET 미지원). 키 주소는 설정 순서의 대체 수단에만.
  assert.match(row.prompt, /ieum_checkin_dots\(\{scheduled:true\}\)/);
  assert.doesNotMatch(row.prompt, /X-Ieum-Key|Authorization/);
});
