// 협업실 일시정지: 서버의 AI 호출과 비서의 새 일 처리를 모두 멈추고, 다시 시작하면 멈춘 자리부터 잇는다.
// 이미 하던 일의 제출은 받는다(쓴 토큰을 버리지 않게). 업무·연결 키는 지우지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { fixture, owner, worker } from './project-fixture.mjs';

const now = () => Math.floor(Date.now() / 1000);
const hex = (n) => randomBytes(n).toString('hex');
const job = (changes = {}) => ({ request_id: crypto.randomUUID(), title: '안내문', source: '12월 20일 14시', dispatch: true, ...changes });
const tick = (f) => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
const pause = (f, until = 'manual') => f.api('/api/roompause', { action: 'pause', until });
const resume = (f) => f.api('/api/roompause', { action: 'resume' });
const events = (f) => f.sql.prepare("SELECT event,detail FROM ieum_security_log WHERE event LIKE 'room_%' ORDER BY id").all();
const mcp = async (f, path, name, args, credentials) =>
  (await f.api(path, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, credentials)).result;

test('일시정지 · 소유자만 켜고 끄며, 다시 시작할 때를 고르고 보안 기록에 남는다', async (t) => {
  const f = fixture(t);
  assert.deepEqual(await f.api('/api/roompause', { action: 'status' }), { paused: false });
  assert.equal((await f.api('/api/state')).pause.paused, false);
  const manual = await pause(f);
  assert.deepEqual([manual.paused, manual.until], [true, null]);
  assert.ok(Math.abs(manual.since - now()) < 5);
  assert.deepEqual((await f.api('/api/state')).pause, manual);
  // 멈춘 동안 시각만 바꿀 수 있다. 멈춘 시각은 그대로 둔다.
  f.sql.prepare('UPDATE ieum_room_pause SET since=since-100').run();
  const hour = await pause(f, 'hour');
  assert.ok(Math.abs(hour.until - now() - 3600) < 5);
  assert.equal(hour.since, manual.since - 100);
  // 다음 한국 시간 오전 9시.
  const { until } = await pause(f, 'morning');
  assert.equal((until + 9 * 3600) % 86400, 9 * 3600);
  assert.ok(until > now() && until <= now() + 86400);
  await f.denied('/api/roompause', { action: 'pause', until: 'forever' }, undefined, 400);
  await f.denied('/api/roompause', { action: 'pause', until: 'hour', extra: 1 }, undefined, 400);
  assert.deepEqual(await resume(f), { paused: false });
  assert.deepEqual(await resume(f), { paused: false }); // 두 번 눌러도 괜찮다.
  assert.deepEqual(events(f).map((e) => e.event), ['room_pause', 'room_pause', 'room_pause', 'room_resume']);
  // 비서는 켜고 끌 수 없다.
  const muse = await f.browser('muse');
  await f.denied('/role-api/roompause', { action: 'pause', until: 'manual' }, muse, 403);
  assert.equal((await f.api('/api/roompause', { action: 'status' })).paused, false);
});

test('일시정지 · 모든 비서(피클 포함)는 짧은 안내만 받고, 하던 일의 제출만 받는다', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle'), muse = await f.browser('muse');
  const { key } = await f.api('/api/key', { role: 'duet' });
  const duet = { Authorization: 'Bearer ' + key };
  const made = await f.api('/api/jobs', job({ roles: ['duet', 'dots'] }));
  await pause(f);
  // 전용 브라우저
  for (const who of [pickle, muse]) assert.match(await f.denied('/role-api/state', undefined, who, 403), /일시정지 중[\s\S]*바로 끝내/);
  // 역할 MCP · 계정 연결: 오류로 표시하지 않아 다시 시도하지 않게 한다. 업무 내용은 싣지 않는다.
  for (const [path, name, who] of [['/bridge', 'ieum_next', duet], ['/bridge', 'ieum_checkin', duet], ['/mcp', 'ieum_checkin_dots'], ['/mcp', 'ieum_board'], ['/mcp', 'ieum_cycle']]) {
    const r = await mcp(f, path, name, {}, who);
    assert.ok(!r.isError, name);
    assert.match(r.content[0].text, /일시정지 중/);
    assert.ok(JSON.stringify(r).length < 500, name + ' 응답이 짧아야 한다');
    assert.doesNotMatch(JSON.stringify(r), /안내문/);
  }
  // 하던 일의 제출은 받는다.
  const sent = await mcp(f, '/bridge', 'ieum_submit', { id: made.id, text: '일정표 초안' }, duet);
  assert.ok(!sent.isError, sent.content[0].text);
  assert.equal(f.sql.prepare('SELECT duet FROM ieum_job WHERE id=?').get(made.id).duet, '일정표 초안');
  // 소유자는 그대로 보고 새 업무를 적어 둔다.
  assert.equal((await f.api('/api/state')).jobs.length, 1);
  const later = await f.api('/api/jobs', job({ title: '나중 업무', roles: ['duet'] }));
  await resume(f);
  const next = await mcp(f, '/bridge', 'ieum_next', {}, duet);
  assert.equal(JSON.parse(next.content[0].text).job.id, later.id);
  await f.api('/role-api/state', undefined, pickle);
});

test('일시정지 · PC 도구·정기 조회에는 할 일 없음으로 답해 AI를 실행하지 않게 한다', async (t) => {
  const f = fixture(t);
  const { token } = await f.api('/api/rest', { action: 'issue', role: 'duet', revision: null });
  await f.api('/api/jobs', job({ roles: ['duet'] }));
  const poll = async (kind = 'poll') => {
    const r = await f.request('/api/v1/duet/' + kind, undefined, { Authorization: 'Bearer ' + token });
    return [r.status, await r.json()];
  };
  assert.equal((await poll())[1].needs_attention, true);
  await pause(f);
  f.sql.prepare('UPDATE ieum_rest_poll SET grace=NULL').run();
  for (const kind of ['poll', 'check']) {
    const [status, body] = await poll(kind);
    assert.equal(status, 200);
    assert.deepEqual([body.needs_attention, body.ready, body.next, body.paused, body.role], [false, 0, null, true, 'duet']);
    assert.match(body.note, /일시정지 중/);
  }
  // 멈춘 동안에도 키가 오래 안 쓴 것으로 만료되지 않는다.
  assert.ok(f.sql.prepare('SELECT grace FROM ieum_rest_poll').get().grace >= now() - 5);
  // 틀린 키는 멈춘 것도 알려 주지 않는다.
  assert.equal((await f.request('/api/v1/duet/poll', undefined, { Authorization: 'Bearer irp_' + '0'.repeat(40) })).status, 401);
  await resume(f);
  assert.equal((await poll())[1].needs_attention, true);
});

test('일시정지 · 닷츠 클라우드는 5분 점검·지금 실행 모두 AI를 부르지 않고, 실행 중이면 다음 호출 전에 멈춘다', async (t) => {
  const f = fixture(t);
  let calls = 0;
  f.env.AI = { async run() { calls++; return { response: '- 시간 14시: 일치\n- 장소: 일치' }; } };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await pause(f);
  await f.api('/api/jobs', job({ roles: ['dots'] }));
  await tick(f);
  assert.match(await f.denied('/api/autorunnow', { role: 'dots' }, undefined, 409), /일시정지/);
  assert.equal(calls, 0);
  await resume(f);
  await tick(f);
  assert.equal(calls, 1);
  assert.match(f.sql.prepare('SELECT dots FROM ieum_job').get().dots, /14시: 일치/);

  // 지목 댓글을 여러 번에 걸쳐 처리하던 중 일시정지하면, 다음 AI 호출은 하지 않는다.
  const { id } = f.sql.prepare('SELECT id FROM ieum_job').get();
  await f.api('/api/thread', { action: 'post', scope: 'job', id, request_id: crypto.randomUUID(), text: '장소를 다시 확인해 주세요', target: 'dots' });
  calls = 0;
  f.env.AI = { async run() {
    calls++;
    if (calls === 1) await pause(f);
    return { choices: [{ message: { content: '', tool_calls: [{ id: 'c' + calls, type: 'function', function: { name: 'ieum_checkin', arguments: '{}' } }] } }] };
  } };
  await tick(f);
  assert.equal(calls, 1);
});

test('일시정지 · 듀엣 깨우기(Claude 루틴)를 부르지 않고, 다시 시작하면 밀린 요청으로 한 번 부른다', async (t) => {
  const f = fixture(t);
  f.env.IEUM_EVENTS_KEY = hex(32);
  let fired = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/api\.anthropic\.com\//);
    fired++;
    return Response.json({ type: 'routine_fire', claude_code_session_id: 'session_synthetic' });
  };
  t.after(() => { globalThis.fetch = original; });
  await f.api('/api/key', { role: 'duet' });
  await f.api('/api/autonomy', { action: 'claude', op: 'connect', confirm: true,
    url: 'https://api.anthropic.com/v1/claude_code/routines/trig_' + hex(12) + '/fire', token: ['sk', 'ant', 'oat01', hex(24)].join('-') });
  await new Promise((r) => setTimeout(r, 1100));
  await pause(f);
  await f.api('/api/jobs', job({ roles: ['duet'] }));
  await tick(f);
  assert.match(await f.denied('/api/autorunnow', { role: 'duet' }, undefined, 409), /일시정지/);
  assert.match(await f.denied('/api/autonomy', { action: 'run' }, undefined, 409), /일시정지/);
  assert.equal(fired, 0);
  await resume(f);
  assert.equal(fired, 1, '5분을 기다리지 않고 바로');
  await tick(f);
  assert.equal(fired, 1);
});

test('일시정지 · 휴대폰 알림을 보내지 않고, 다시 시작하면 밀린 요청을 한 번에 알린다', async (t) => {
  const f = fixture(t);
  let sent = 0;
  const original = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /^https:\/\/fcm\.googleapis\.com\//);
    sent++;
    return new Response(null, { status: 201 });
  };
  t.after(() => { globalThis.fetch = original; });
  await f.api('/api/push', { action: 'key' });
  await f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/abc123', roles: ['grok'] });
  await pause(f);
  for (const title of ['반응 조사', '후기 조사']) await f.api('/api/jobs', job({ title, roles: ['grok'] }));
  await tick(f);
  assert.equal(sent, 0);
  await resume(f);
  assert.equal(sent, 1);
  assert.match((await f.api('/api/pushpeek', {})).title, /새 요청 2건/);
});

test('일시정지 · 정한 시각이 지나면 저절로 다시 시작하고, 멈춘 만큼 기한을 미룬다', async (t) => {
  const f = fixture(t);
  const flow = await f.api('/api/jobs', job({ roles: ['duet', 'dots'], workflow: 'sequential', dispatch: undefined }));
  const due = () => f.sql.prepare("SELECT json_extract(flow,'$.due_at') AS due FROM ieum_job WHERE id=?").get(flow.id).due;
  const doc = await f.api('/api/jobs', job({ roles: ['duet'], deliverables: [{ kind: 'doc', format: 'docx' }] }));
  const eta = () => f.sql.prepare('SELECT eta FROM ieum_deliverable WHERE job_id=?').get(doc.id).eta;
  await pause(f, 'hour');
  // 두 시간 전에 멈추고 한 시간 전에 다시 시작하기로 한 것으로 바꾼다.
  const t0 = now() - 7200;
  f.sql.prepare('UPDATE ieum_room_pause SET since=?,until=?').run(t0, t0 + 3600);
  f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.due_at',?) WHERE id=?").run(t0 + 600, flow.id);
  f.sql.prepare('UPDATE ieum_deliverable SET eta=? WHERE job_id=?').run(t0 + 1200, doc.id);
  await tick(f);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_room_pause').get().n, 0);
  assert.equal(due(), t0 + 600 + 3600);
  assert.equal(eta(), t0 + 1200 + 3600);
  const log = events(f).at(-1);
  assert.equal(log.event, 'room_resume');
  assert.equal(JSON.parse(log.detail).auto, true);

  // 5분 점검이 없는 설치본도 다음 요청에서 저절로 풀린다. 기한은 한 번만 미룬다.
  await pause(f, 'hour');
  f.sql.prepare('UPDATE ieum_room_pause SET since=?,until=?').run(t0, t0 + 3600);
  assert.equal((await f.api('/api/state')).pause.paused, false);
  await f.api('/api/state');
  assert.equal(events(f).filter((e) => e.event === 'room_resume').length, 2);
  // 멈추기 전에 이미 지난 기한은 그대로 둔다.
  await pause(f);
  f.sql.prepare('UPDATE ieum_deliverable SET eta=? WHERE job_id=?').run(now() - 500, doc.id);
  const before = eta();
  await resume(f);
  assert.equal(eta(), before);
});

test('일시정지 · 다른 소유자의 협업실에는 영향이 없다', async (t) => {
  const f = fixture(t);
  await pause(f);
  const them = { 'oai-authenticated-user-id': 'unrelated-owner' };
  assert.equal((await f.api('/api/state', undefined, them)).pause.paused, false);
  assert.notEqual(owner, 'unrelated-owner');
  assert.doesNotMatch((await mcp(f, '/mcp', 'ieum_board', {}, them)).content[0].text, /일시정지 중/);
});
