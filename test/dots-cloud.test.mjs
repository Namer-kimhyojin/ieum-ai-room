// 닷츠 Cloudflare 클라우드 실행(선택): 켠 경우에만, 대기 건이 있을 때만 AI가 한 건을 처리한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { account, fixture, owner, worker } from './project-fixture.mjs';

const job = () => ({ request_id: crypto.randomUUID(), title: '가상 검증 업무', source: '14시 시민회관 실습', roles: ['dots'] });

function fakeAI(script) {
  const seen = [];
  return {
    seen,
    async run(model, input) {
      seen.push({ model, tools: (input.tools || []).map((t) => t.function.name), last: input.messages.at(-1), system: input.messages[0].content });
      const step = script[seen.length - 1];
      return step ? { choices: [{ message: { content: step.text || '', tool_calls: (step.calls || []).map(([name, args], i) => ({ id: 'c' + seen.length + i, type: 'function', function: { name, arguments: JSON.stringify(args) } })) } }] } : { response: '끝' };
    },
  };
}
const tick = (f) => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);

test('닷츠 클라우드 실행 · 끄면 아무 것도 하지 않고, 켜면 대기 건이 있을 때만 한 건을 처리해 제출한다', async (t) => {
  const f = fixture(t);
  const status = () => f.api('/api/dotscloud', { action: 'status' });
  // AI 연결이 없으면 켤 수 없다.
  assert.equal((await status()).available, false);
  await f.denied('/api/dotscloud', { action: 'set', enabled: true }, account(owner), 409);

  let id;
  // 업무는 서버가 열고 제출한다. 모델은 도구 없이 검증 내용만 쓴다.
  const ai = fakeAI([{ text: '- 시간 14시: 일치\n- 장소 시민회관: 일치' }]);
  f.env.AI = ai;
  const off = await status();
  assert.deepEqual([off.available, off.enabled, off.runs], [true, false, 0]);
  await f.denied('/api/dotscloud', { action: 'set', enabled: true, model: '@cf/unknown' }, account(owner), 400);

  // 꺼져 있으면 대기 건이 있어도 AI를 부르지 않는다.
  const browser = await f.browser('pickle');
  ({ id } = await f.api('/role-api/jobs', job(), browser));
  await tick(f);
  assert.equal(ai.seen.length, 0);

  const on = await f.api('/api/dotscloud', { action: 'set', enabled: true });
  assert.deepEqual([on.enabled, on.model, on.interval_seconds], [true, '@cf/openai/gpt-oss-120b', 300]);
  await tick(f);
  const after = await status();
  assert.equal(after.runs, 1);
  assert.equal(after.last_ok, true);
  assert.match(after.last_result, /업무 #\d+ 검증 결과 제출/);
  assert.equal(ai.seen.length, 1);
  assert.deepEqual(ai.seen[0].tools, []);
  assert.match(ai.seen[0].last.content, /14시 시민회관 실습/);
  const state = await f.api('/api/state');
  const saved = state.jobs.find((j) => j.id === id);
  assert.match(JSON.stringify(saved), /장소 시민회관: 일치/);

  // 처리할 것이 없으면 확인만 기록하고 AI를 부르지 않는다.
  const calls = ai.seen.length;
  await tick(f);
  assert.equal(ai.seen.length, calls);
  assert.equal((await status()).runs, 1);
  assert.ok((await status()).last_check);

  const overview = await f.api('/api/automation', { action: 'overview' });
  assert.equal(overview.dots_cloud.enabled, true);
  // 협업 운영을 열지 않은 화면도 자동 실행 테스트를 판정할 수 있게 같은 기록을 준다.
  const probe = await f.api('/api/automation', { action: 'route_probe', role: 'dots', route: 'tracking' });
  assert.deepEqual(probe.cloud, overview.dots_cloud);
  assert.equal((await f.api('/api/dotscloud', { action: 'set', enabled: false })).enabled, false);
});

test('닷츠 클라우드 실행 · 피클 지시와 사용자 요청을 모델에 주고, 순차면 다음 담당 인계까지 한 번에 제출한다', async (t) => {
  const f = fixture(t);
  const ai = fakeAI([{ text: '- 시간 14시: 일치\n### 인계\n시간은 원문과 같습니다.' }]);
  f.env.AI = ai;
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const browser = await f.browser('pickle');
  const { id } = await f.api('/role-api/jobs', { ...job(), roles: ['dots', 'muse'], workflow: 'sequential', order: ['dots', 'muse'],
    directive: '시간만 확인', tasks: { dots: '14시만 대조하세요.' } }, browser);
  await tick(f);
  assert.match(ai.seen[0].last.content, /14시만 대조하세요/);
  assert.match(ai.seen[0].last.content, /시간만 확인/);
  assert.match(ai.seen[0].system, /인계/);
  const view = (await f.api('/api/state')).jobs.find((j) => j.id === id);
  assert.equal(view.flow.active, 'muse');
  assert.match(JSON.stringify(view), /시간 14시: 일치/);
  assert.match((await f.api('/api/dotscloud', { action: 'status' })).last_result, /업무 #\d+ 검증 결과 제출/);
});

test('닷츠 클라우드 실행 · 토론에서 닷츠 차례면 서버가 차례를 열고 모델 발언을 한 번만 저장한다', async (t) => {
  const f = fixture(t);
  const ai = fakeAI([{ text: '- 14시 개최: 원문과 일치\n- 정원 40명: 미확인' }]);
  f.env.AI = ai;
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const room = await f.api('/api/debate', { action: 'create', request_id: crypto.randomUUID(), consent: true,
    participants: ['pickle', 'dots'], title: '행사 일정 검토', goal: '일정 확정', mode: 'free', rounds: 1,
    directive: '숫자 위주로 검토', roles: { dots: '수치 검증' } });
  const before = await f.api('/api/debate', { action: 'get', id: room.id });
  assert.equal(before.turn, 'dots');
  await tick(f);
  assert.equal(ai.seen.length, 1);
  assert.deepEqual(ai.seen[0].tools, []);
  assert.match(ai.seen[0].system, /수치 검증/);
  assert.match(ai.seen[0].last.content, /숫자 위주로 검토/);
  const after = await f.api('/api/debate', { action: 'get', id: room.id });
  assert.ok(after.messages.some((m) => m.role === 'dots' && /14시 개최/.test(m.text)));
  assert.match((await f.api('/api/dotscloud', { action: 'status' })).last_result, /토론 #\d+ 1바퀴째 발언/);
  // 이미 발언했으면 다시 부르지 않는다.
  await tick(f);
  assert.equal(ai.seen.length, 1);
});

// 시계를 앞으로 돌리며 5분 점검을 여러 번 한다.
function clock(t) {
  const real = Date.now;
  let ahead = 0;
  Date.now = () => real() + ahead * 1000;
  t.after(() => { Date.now = real; });
  return async (f, times) => { for (let i = 0; i < times; i++) { ahead += 300; await tick(f); } };
}
const assigned = async (f, extra = {}) => {
  const { id } = await f.api('/api/jobs', { ...job(), ...extra });
  await f.api('/api/dispatch', { id, confirm: true });
  return id;
};
const cloudLog = (f) => f.sql.prepare("SELECT outcome,detail FROM ieum_autorun_log WHERE role='dots' ORDER BY id").all();

test('닷츠 클라우드 실행 · 파일 만들기만 남은 업무로는 AI를 부르지 않고, 까닭을 한 번만 남기며, 닷츠 앱에서는 그대로 만든다', async (t) => {
  const f = fixture(t), later = clock(t);
  const ai = fakeAI([{ text: '- 시간 14시: 일치' }, { text: '- 정원 40명: 일치' }]);
  f.env.AI = ai;
  const { key } = await f.api('/api/key', { role: 'dots' });
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const id = await assigned(f, { deliverables: [{ kind: 'image', role: 'dots' }] });
  await later(f, 24);
  assert.equal(ai.seen.length, 1, '검증 글만 쓰고 그림 때문에 다시 부르지 않는다');
  const notes = cloudLog(f).filter((r) => r.outcome === 'skipped');
  assert.equal(notes.length, 1, '두 시간 동안 까닭은 한 번만 남긴다');
  assert.match(notes[0].detail, new RegExp('업무 #' + id + '[\\s\\S]*닷츠 앱'));
  const status = await f.api('/api/dotscloud', { action: 'status' });
  assert.deepEqual([status.runs, status.last_ok, status.last_result], [1, null, notes[0].detail]);
  const now = await f.api('/api/autorunnow', { role: 'dots' });
  assert.deepEqual([now.run.outcome, now.run.detail, ai.seen.length], ['skipped', notes[0].detail, 1]);

  // 닷츠 앱은 같은 일을 그대로 받고, 만든 파일도 낼 수 있다.
  const bearer = { Authorization: 'Bearer ' + key };
  const seen = await f.client('dots', '/bridge', 'ieum_checkin', bearer)({});
  assert.match(JSON.stringify(seen), /"kind":"image"/);
  const d = f.sql.prepare("SELECT id FROM ieum_deliverable WHERE role='dots' AND kind='image'").get();
  const png = Buffer.alloc(120, 7);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(png);
  png.writeUInt32BE(1080, 16);
  png.writeUInt32BE(1080, 20);
  const up = await worker.fetch(new Request('https://projects.example/api/v1/files/upload?' + new URLSearchParams({ deliverable: d.id, name: 'card.png' }), { method: 'POST', headers: bearer, body: png }), f.env);
  assert.equal(up.status, 200, await up.clone().text());
  await f.api('/api/review', { id, action: 'close' });
  await later(f, 1);
  assert.equal((await f.api('/api/dotscloud', { action: 'status' })).last_result, null, '파일 일이 남지 않으면 까닭을 거둔다');

  // 새 검증 업무가 오면 다음 점검에서 바로 부른다.
  await assigned(f, { title: '둘째 검증', source: '정원 40명' });
  await later(f, 1);
  assert.equal(ai.seen.length, 2);
  assert.match(ai.seen[1].last.content, /정원 40명/);
});

test('닷츠 클라우드 실행 · 업무 자료 파일을 읽는 일도 앱의 몫이라 그것만 남으면 AI를 부르지 않는다', async (t) => {
  const f = fixture(t), later = clock(t);
  const ai = fakeAI([{ text: '- 시간 14시: 일치' }]);
  f.env.AI = ai;
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const { id } = await f.api('/api/jobs', job());
  const bytes = Buffer.from('14시 시민회관');
  const { upload_id } = await f.api('/api/files', { op: 'begin', id, name: '일정.txt', size: bytes.length, kind: 'source', roles: ['dots'] });
  await f.api('/api/files', { op: 'chunk', upload_id, index: 0, data: bytes.toString('base64') });
  await f.api('/api/files', { op: 'finish', upload_id });
  await f.api('/api/dispatch', { id, confirm: true });
  await later(f, 12);
  assert.equal(ai.seen.length, 1);
  assert.equal(cloudLog(f).filter((r) => r.outcome === 'skipped').length, 1);
});

test('닷츠 클라우드 실행 · AI 오류는 쉬운 한국어로 알리고 30분 뒤에 다시 부른다', async (t) => {
  for (const [raw, says] of [
    ['InferenceUpstreamError: 3040: Capacity temporarily exceeded, please try again.', /AI 서버가 붐빕니다/],
    ['10000: Authentication error (token cf-secret-value-123)', /허락하지 않았습니다[\s\S]*Workers AI 연결/],
    ['5007: No such model @cf/openai/gpt-oss-120b or task', /다른 모델/],
    ['5006: Error: oneOf at \'/\' not met', /오류가 났습니다\(번호 5006\)/],
  ]) {
    const f = fixture(t), later = clock(t);
    let calls = 0;
    f.env.AI = { run: async () => { calls++; throw new Error(raw); } };
    await f.api('/api/dotscloud', { action: 'set', enabled: true });
    await assigned(f);
    await later(f, 6);
    assert.equal(calls, 1, raw + ' · 30분이 되기 전에는 다시 부르지 않는다');
    const status = await f.api('/api/dotscloud', { action: 'status' });
    assert.equal(status.last_ok, false);
    assert.match(status.last_result, says);
    assert.match(status.last_result, /30분 뒤 다시/);
    assert.doesNotMatch(status.last_result, /secret|Error|exceeded|model @/i, '영어 오류와 비밀값은 보이지 않는다');
    assert.ok(status.retry_at > Date.now() / 1000);
    assert.equal(status.paused_until, null, '무료 사용량 표시와는 다른 값이다');
    await later(f, 1);
    assert.equal(calls, 2);
    // 새 업무는 기다리게 하지 않고, ‘지금 실행’도 바로 부른다.
    await later(f, 1);
    assert.equal(calls, 2);
    await assigned(f, { title: '새 업무' });
    await later(f, 1);
    assert.equal(calls, 3);
    await f.api('/api/autorunnow', { role: 'dots' });
    assert.equal(calls, 4);
  }
});

test('닷츠 클라우드 실행 · AI가 답하지 않으면 90초에서 끊고, 늦게 온 답은 저장하지 않는다', async (t) => {
  const f = fixture(t);
  let answer;
  f.env.AI = { run: () => new Promise((done) => { answer = done; }) };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await assigned(f);
  const real = globalThis.setTimeout, waits = [];
  globalThis.setTimeout = (work, ms, ...rest) => (ms >= 30000 ? (waits.push(ms), real(work, 1)) : real(work, ms, ...rest));
  t.after(() => { globalThis.setTimeout = real; });
  const { run } = await f.api('/api/autorunnow', { role: 'dots' });
  assert.deepEqual([waits, run.outcome], [[90000], 'error']);
  assert.match(run.detail, /90초 안에 답하지 않았습니다/);
  answer({ response: '늦은 답' });
  await new Promise((done) => real(done, 5));
  assert.equal(f.sql.prepare('SELECT dots FROM ieum_job').get().dots, null);
});

test('닷츠 클라우드 실행 · 실패한 실행 도중에 온 새 요청도 다음 점검에서 바로 부른다', async (t) => {
  const f = fixture(t), real = Date.now;
  let ahead = 0, calls = 0;
  Date.now = () => real() + ahead * 1000;
  t.after(() => { Date.now = real; });
  f.env.AI = { run: async () => {
    if (++calls > 1) return { response: '- 일치' };
    ahead += 40;
    await assigned(f, { title: '도중에 온 업무' });
    ahead += 40;
    throw new Error('3040: Capacity temporarily exceeded');
  } };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await assigned(f);
  await tick(f);
  ahead += 300;
  await tick(f);
  assert.equal(calls, 2);
});

test('닷츠 클라우드 실행 · 저장 없이 끝난 요청으로 5분마다 다시 부르지 않는다', async (t) => {
  const f = fixture(t), later = clock(t);
  const ai = fakeAI([]); // 아무 도구도 쓰지 않고 '끝'이라고만 답하는 모델
  f.env.AI = ai;
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const { id } = await f.api('/api/jobs', { ...job(), roles: ['duet', 'dots'] });
  await f.api('/api/thread', { action: 'post', scope: 'job', id, request_id: crypto.randomUUID(), text: '날짜를 확인해 주세요', target: 'dots' });
  // 첫 점검은 검증 글을 내고, 다음 점검은 댓글에 답하지 못한 채 끝난다.
  await later(f, 7);
  assert.equal(ai.seen.length, 2);
  await later(f, 1);
  assert.equal(ai.seen.length, 3, '30분 뒤에는 다시 해 본다');
});

test('닷츠 클라우드 실행 · 저장소가 쉬는 중이면 까닭을 적고, 저장소가 열리는 오전 9시까지 AI를 다시 부르지 않는다', async (t) => {
  const f = fixture(t), later = clock(t);
  const ai = fakeAI([{ text: '- 시간 14시: 일치' }, { text: '- 시간 14시: 일치' }]);
  f.env.AI = ai;
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  await assigned(f);
  // 모델이 답한 뒤 결과를 저장하려는 때에 저장소 하루 한도에 걸린다.
  const db = f.env.DB, prepare = db.prepare;
  db.prepare = (query) => {
    if (ai.seen.length && /\bieum_job\b/.test(query)) throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");
    return prepare.call(db, query);
  };
  t.after(() => { db.prepare = prepare; });
  await later(f, 1);
  assert.equal(ai.seen.length, 1);
  const status = await f.api('/api/dotscloud', { action: 'status' });
  assert.match(status.last_result, /저장소.*쉬는 중.*오전 9시/);
  assert.doesNotMatch(status.last_result, /오류가 났습니다|D1_ERROR|exceeded/);
  assert.ok(status.paused_until > Date.now() / 1000, '저장소가 열릴 때까지 쉰다');
  assert.equal(status.paused_until % 86400, 0, '저장소는 UTC 0시(한국 오전 9시)에 열린다');
  // 30분이 지나도 같은 요청으로 AI를 다시 부르지 않는다(무료 사용량을 헛되이 쓰지 않는다).
  const left = Math.floor((status.paused_until - Date.now() / 1000) / 300);
  await later(f, Math.max(0, Math.min(8, left - 1)));
  assert.equal(ai.seen.length, 1);
});
