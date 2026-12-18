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
  assert.match((await f.api('/api/dotscloud', { action: 'status' })).last_result, /토론 #\d+ 1라운드 발언/);
  // 이미 발언했으면 다시 부르지 않는다.
  await tick(f);
  assert.equal(ai.seen.length, 1);
});
