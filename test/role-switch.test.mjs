// 비서 켜기·끄기: 끈 비서는 후보에서 빠지고(배정·토론 거절), 이음 접근이 막히며, 다시 켜면 바로 쓴다. 피클은 끌 수 없다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, origin, worker } from './project-fixture.mjs';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const job = (changes = {}) => ({ request_id: crypto.randomUUID(), title: '안내문', source: '12월 20일 14시', ...changes });

test('비서 켜기·끄기 · 끈 비서는 배정·토론·접근이 막히고, 켜면 다시 쓴다', async (t) => {
  const f = fixture(t);
  const muse = await f.browser('muse');
  let out = await f.api('/api/roleswitch', { action: 'list' });
  assert.deepEqual(out.off, []);
  assert.ok(!out.switchable.includes('pickle'));
  await f.denied('/api/roleswitch', { action: 'set', role: 'pickle', enabled: false }, undefined, 400);

  out = await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
  assert.deepEqual(out.off, ['muse']);
  const state = await f.api('/api/state');
  assert.deepEqual(state.role_off, ['muse']);
  // 배정·피클 배정 요청·토론 후보에서 거절(이유에 이름).
  assert.match(await f.denied('/api/jobs', job({ roles: ['muse', 'dots'] }), undefined, 409), /뮤즈는 꺼져 있습니다/);
  await f.denied('/api/pickleplan', { action: 'create', ...job(), roles: ['muse'] }, undefined, 409);
  await f.denied('/api/debate', { action: 'create', consent: true, request_id: crypto.randomUUID(), title: '주제', goal: '목표',
    participants: ['pickle', 'muse'], mode: 'free', rounds: 1 }, undefined, 409);
  // 추천 배정은 꺼진 비서를 빼고 등록한다.
  const auto = await f.api('/api/jobs', job({ auto_assign: true, title: '문안 작성', source: '홍보 문안을 써 주세요' }));
  assert.ok(auto.id);
  const made = (await f.api('/api/state')).jobs.find((j) => j.id === auto.id);
  assert.ok(!JSON.stringify(made.assigned ?? made.roles ?? made.flow ?? made).includes('"muse"'), JSON.stringify(Object.keys(made)));
  // 이음 접근 차단.
  assert.match(await f.denied('/role-api/state', undefined, muse, 403), /뮤즈는 사용자가 꺼 두었습니다/);

  // 모두 끌 수는 없다.
  await f.api('/api/roleswitch', { action: 'set', role: 'duet', enabled: false });
  await f.api('/api/roleswitch', { action: 'set', role: 'gemini', enabled: false });
  await f.api('/api/roleswitch', { action: 'set', role: 'grok', enabled: false });
  await f.denied('/api/roleswitch', { action: 'set', role: 'dots', enabled: false }, undefined, 409);

  // 다시 켜면 바로 쓴다.
  out = await f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: true });
  assert.deepEqual(out.off, ['duet', 'gemini', 'grok']);
  await f.api('/role-api/state', undefined, muse);
  const log = f.sql.prepare("SELECT event FROM ieum_security_log WHERE event IN ('role_on','role_off') ORDER BY at, rowid").all().map((r) => r.event);
  assert.deepEqual(log, ['role_off', 'role_off', 'role_off', 'role_off', 'role_on']);
});

test('비서 끄기 · 진행 중 업무·토론에서 자동으로 빠지고 다음 차례로 넘어간다', async (t) => {
  const f = fixture(t);
  const duet = await f.browser('duet');
  // 병렬 업무: 듀엣은 제출, 닷츠는 결과 대기.
  const parallel = await f.api('/api/jobs', job({ roles: ['duet', 'dots'] }));
  f.sql.prepare("UPDATE ieum_job SET duet='일정표 초안' WHERE id=?").run(parallel.id);
  // 순차 업무: 닷츠 차례 → 다음은 뮤즈.
  const seq = await f.api('/api/jobs', job({ roles: ['dots', 'muse'], workflow: 'sequential' }));
  // 닷츠가 이미 낸 업무는 그대로 둔다.
  const done = await f.api('/api/jobs', job({ roles: ['dots'] }));
  f.sql.prepare("UPDATE ieum_job SET dots='검증 완료' WHERE id=?").run(done.id);
  // 토론: 듀엣 발언 후 닷츠 차례.
  let d = await f.api('/api/debate', { action: 'create', consent: true, request_id: crypto.randomUUID(), title: '주제', goal: '목표',
    participants: ['pickle', 'duet', 'dots'], mode: 'free', rounds: 2 });
  d = d.room || d;
  d = await f.api('/role-api/debate', { action: 'speak', id: d.id, version: d.version, request_id: crypto.randomUUID(), text: '첫 의견' }, duet);
  d = d.room || d;
  assert.equal(d.turn, 'dots');

  const out = await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: false });
  assert.deepEqual(out.dropped, { jobs: 2, debates: 1 });
  const row = (id) => f.sql.prepare('SELECT roles,flow,dots FROM ieum_job WHERE id=?').get(id);
  assert.deepEqual(JSON.parse(row(parallel.id).roles), ['duet']);
  const flow = JSON.parse(row(seq.id).flow);
  assert.equal(flow.active, 'muse');
  assert.deepEqual(flow.sequence, ['muse', 'pickle']);
  assert.equal(flow.history.at(-1).action, 'skip');
  assert.deepEqual(JSON.parse(row(done.id).roles), ['dots']);
  assert.equal(row(done.id).dots, '검증 완료');
  const got = await f.api('/api/debate', { action: 'get', id: d.id });
  const room = got.room || got;
  assert.deepEqual(room.participants, ['pickle', 'duet']);
  assert.equal(room.round, 2);
  assert.equal(room.turn, 'duet');
  assert.match(room.messages.at(-1).text, /닷츠를 사용자가 꺼 두어 토론에서 뺐습니다/);
});

test('비서 끄기 · 꺼 둔 동안에도 계속 확인한 키는 60일이 지나도 살아 있고, 이미 만료된 키는 살리지 않는다', async (t) => {
  const f = fixture(t);
  let now = 2_000_000_000;
  t.mock.method(Date, 'now', () => now * 1000);
  const get = (path, key) => worker.fetch(new Request(origin + path, { headers: { Authorization: 'Bearer ' + key } }), f.env);
  const tool = (key) => worker.fetch(new Request(origin + '/api/v2/tools/ieum_checkin', {
    method: 'POST', headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }, body: '{}' }), f.env);
  const issue = async (role) => [(await f.api('/api/rest', { action: 'issue', role, revision: null })).token, (await f.api('/api/key', { role })).key];
  const [poll, work] = await issue('gemini'), [idlePoll, idleWork] = await issue('grok');
  for (const role of ['gemini', 'grok']) await f.api('/api/roleswitch', { action: 'set', role, enabled: false });
  for (let day = 0; day < 61; day++) {
    now += 86400;
    const off = await get('/api/v1/gemini/poll', poll);
    assert.deepEqual([off.status, (await off.json()).role_off, (await tool(work)).status], [403, true, 403]);
  }
  for (const role of ['gemini', 'grok']) await f.api('/api/roleswitch', { action: 'set', role, enabled: true });
  assert.deepEqual([(await get('/api/v1/gemini/poll', poll)).status, (await tool(work)).status], [200, 200]);
  assert.deepEqual([(await get('/api/v1/grok/poll', idlePoll)).status, (await tool(idleWork)).status], [401, 401], '쓰지 않은 키는 그대로 만료');
});

test('토론 규칙 · 빼기는 피클 정리 시점과 동시 발언 대기도 남은 인원으로 다시 센다', () => {
  const raw = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
  const plain = (x) => JSON.parse(JSON.stringify(x));
  const rules = { create: (...a) => plain(raw.create(...a)), apply: (...a) => plain(raw.apply(...a)), drop: (...a) => plain(raw.drop(...a)) };
  const base = { title: '시간', goal: '비교', participants: ['pickle', 'duet', 'muse', 'dots'], rounds: 2, mode: 'free' };
  // 피클 진행: 개회 → 듀엣·뮤즈 발언 → 닷츠 차례에 닷츠를 뺌 → 바로 피클 1라운드 정리.
  let d = rules.create('owner', { ...base, moderated: true }, 1);
  const act = (role, a) => (d = rules.apply(d, role, a, 2 + d.messages.length));
  act('pickle', { action: 'moderate', text: '시작합니다.' });
  act('duet', { action: 'speak', text: '안 1' });
  act('muse', { action: 'speak', text: '안 2' });
  assert.equal(d.turn, 'dots');
  d = rules.drop(d, 'dots', 50);
  assert.deepEqual(d.participants, ['pickle', 'duet', 'muse']);
  assert.equal(d.chair_pending, true);
  assert.equal(d.turn, 'pickle');
  // 동시 발언: 듀엣만 냈고 뮤즈·닷츠 대기 → 닷츠를 빼면 뮤즈만 남는다.
  d = rules.create('owner', { ...base, parallel: true }, 1);
  act('duet', { action: 'speak', text: '안 1' });
  d = rules.drop(d, 'dots', 50);
  assert.deepEqual(d.pending, ['muse']);
  act('muse', { action: 'speak', text: '안 2' });
  assert.equal(d.round, 2);
  assert.deepEqual(d.pending, ['duet', 'muse']);
});
