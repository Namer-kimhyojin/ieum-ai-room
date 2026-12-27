// 비서 켜기·끄기: 끈 비서는 후보에서 빠지고(배정·토론 거절), 이음 접근이 막히며, 다시 켜면 바로 쓴다. 피클은 끌 수 없다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { everyStep, fixture, origin, overlap, owner, worker } from './project-fixture.mjs';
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

// 비서를 끄는 순간 다른 비서가 제출하면, 제출한 글과 넘긴 차례를 옛 값으로 덮지 않는다.
test('비서 끄기 · 끄는 순간 다른 비서가 제출해도 그 글과 차례가 남고 끈 비서만 빠진다', async (t) => {
  const f = fixture(t);
  const duet = await f.browser('duet');
  const row = (id) => f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id);
  const off = () => f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: false });
  const dropping = /^UPDATE ieum_job SET roles=/;
  const { id } = await f.api('/api/jobs', job({ roles: ['duet', 'dots', 'muse'], workflow: 'sequential', order: ['duet', 'dots', 'muse'] }));
  overlap(f.env.DB, dropping, () => f.api('/role-api/result', { id, version: 1, text: '듀엣 글', handoff: '넘길 글' }, duet));
  assert.equal((await off()).dropped.jobs, 1);
  const flow = JSON.parse(row(id).flow);
  assert.deepEqual([row(id).duet, JSON.parse(row(id).roles), flow.sequence, flow.active], ['듀엣 글', ['duet', 'muse'], ['duet', 'muse', 'pickle'], 'muse']);
  assert.deepEqual(flow.packets, { duet: '넘길 글' });
  assert.deepEqual(flow.history.map((h) => h.action), ['created', 'submit', 'skip']);
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: true });

  // 두 번 겹쳐도 세 번째에 빠진다. 그사이 바뀐 지연 기준은 덮지 않는다.
  const again = await f.api('/api/jobs', job({ roles: ['duet', 'dots'], workflow: 'sequential' }));
  const due = JSON.parse(row(again.id).flow).due_at;
  let times = 0;
  const nudge = () => {
    f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.due_at',json_extract(flow,'$.due_at')+100,'$.delay_minutes',777) WHERE id=?").run(again.id);
    if (++times < 2) overlap(f.env.DB, dropping, nudge);
  };
  overlap(f.env.DB, dropping, nudge);
  assert.equal((await off()).dropped.jobs, 1);
  assert.equal(times, 2);
  const after = JSON.parse(row(again.id).flow);
  assert.deepEqual([JSON.parse(row(again.id).roles), after.active, after.delay_minutes], [['duet'], 'duet', 777]);
  assert.ok(after.due_at > due + 200, '기한은 바뀐 기준으로 새로 센다');
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: true });

  // 끄려던 비서가 바로 그 순간 제출했으면 낸 글과 담당을 그대로 둔다.
  const own = await f.api('/api/jobs', job({ roles: ['duet', 'dots'] }));
  overlap(f.env.DB, dropping, () => f.sql.prepare("UPDATE ieum_job SET dots='방금 낸 글' WHERE id=?").run(own.id));
  assert.equal((await off()).dropped.jobs, 0);
  assert.deepEqual([row(own.id).dots, JSON.parse(row(own.id).roles)], ['방금 낸 글', ['duet', 'dots']]);
});

test('비서 끄기 · 정리 담당을 끄는 순간 결과물 목록이 바뀌어도 바뀐 내용을 덮지 않는다', async (t) => {
  const f = fixture(t);
  await f.api('/api/key', { role: 'duet' });
  const set = (enabled) => f.api('/api/roleswitch', { action: 'set', role: 'duet', enabled });
  const handing = /^UPDATE ieum_(job SET deliverables=|deliverable SET role='pickle')/;
  const make = async () => (await f.api('/api/jobs', job({ roles: ['dots'], report: { role: 'duet', format: 'docx' } }))).id;
  const both = (id) => {
    const item = f.sql.prepare('SELECT role,status FROM ieum_deliverable WHERE job_id=?').get(id);
    const [spec] = JSON.parse(f.sql.prepare('SELECT deliverables FROM ieum_job WHERE id=?').get(id).deliverables);
    return [spec.role, item.role, item.status, spec.reason];
  };
  const id = await make();
  overlap(f.env.DB, handing, () => f.sql.prepare("UPDATE ieum_job SET deliverables=json_set(deliverables,'$[0].reason','그사이 바뀐 까닭') WHERE id=?").run(id));
  await set(false);
  assert.deepEqual(both(id), ['pickle', 'pickle', 'requested', '그사이 바뀐 까닭']);
  await set(true);
  // 바로 그 순간 듀엣이 문서를 냈으면 피클에게 넘기지 않는다. 목록과 상태의 담당이 갈라지지 않는다.
  const sent = await make();
  overlap(f.env.DB, handing, () => f.sql.prepare("UPDATE ieum_deliverable SET status='submitted' WHERE job_id=?").run(sent));
  await set(false);
  assert.deepEqual(both(sent).slice(0, 3), ['duet', 'duet', 'submitted']);
});

const off = (f, role, enabled = false) => f.api('/api/roleswitch', { action: 'set', role, enabled });
const done = (x) => { if (x instanceof Error) throw x; return x; };

test('비서 끄기 · 토론에서도 끄는 순간 다른 비서가 발언하면 다시 읽어 빼고, 발언은 그대로 남는다', async (t) => {
  for (const extra of [{}, { parallel: true }]) {
    const f = fixture(t), duet = await f.browser('duet');
    const room = (id) => { const d = f.sql.prepare('SELECT * FROM ieum_debate WHERE id=?').get(id); return { ...JSON.parse(d.body).room, listed: JSON.parse(d.participants) }; };
    const made = await f.api('/api/debate', { action: 'create', consent: true, request_id: crypto.randomUUID(), title: '주제', goal: '목표', participants: ['pickle', 'duet', 'muse', 'dots'], mode: 'free', rounds: 2, ...extra });
    const { id, version } = made.room || made, request_id = crypto.randomUUID();
    const speak = () => f.api('/role-api/debate', { action: 'speak', id, version, request_id, text: '첫 의견' }, duet);
    const check = (r, spoke = r.act, dropped = r.other) => {
      assert.equal(done(dropped).dropped.debates, 1);
      const d = room(id);
      assert.deepEqual([d.participants, d.listed], [['pickle', 'duet', 'muse'], ['pickle', 'duet', 'muse']]);
      if (extra.parallel) assert.ok(!d.pending.includes('dots'));
      else assert.equal(d.turn, spoke instanceof Error ? 'duet' : 'muse');
      assert.equal(d.messages.some((m) => m.text === '첫 의견'), !(spoke instanceof Error), '성공했다고 답한 발언은 남는다');
    };
    assert.ok(await everyStep(f, () => off(f, 'dots'), speak, (r) => check(r, r.other, r.act)) > 3);
    assert.ok(await everyStep(f, speak, () => off(f, 'dots'), (r) => check(r)) > 1);
    // 두 비서를 함께 꺼도 둘 다 빠진다.
    assert.ok(await everyStep(f, () => off(f, 'dots'), () => off(f, 'muse'), (r) => { done(r.act); done(r.other); assert.deepEqual(room(id).listed, ['pickle', 'duet']); }) > 3);
  }
});

test('비서 끄기 · 뒤 차례 비서를 꺼도 지금 차례인 비서는 받아 간 번호로 제출하고, 겹쳐도 끈 비서가 순서에 되살아나지 않는다', async (t) => {
  const f = fixture(t), duet = await f.browser('duet');
  const { id } = await f.api('/api/jobs', job({ roles: ['duet', 'dots', 'muse'], workflow: 'sequential', order: ['duet', 'dots', 'muse'] }));
  const now = () => { const j = f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id); return { ...j, roles: JSON.parse(j.roles), flow: JSON.parse(j.flow) }; };
  const submit = () => f.api('/role-api/result', { id, version: 1, text: '듀엣 글', handoff: '넘길 글' }, duet);
  const check = async (r, sent = r.act) => {
    if (sent instanceof Error) await submit(); // 정확히 겹쳐 거절됐으면 같은 번호로 다시 낸다.
    const j = now();
    assert.deepEqual([j.duet, j.roles, j.flow.sequence, j.flow.active, j.flow.packets], ['듀엣 글', ['duet', 'muse'], ['duet', 'muse', 'pickle'], 'muse', { duet: '넘길 글' }]);
  };
  assert.ok(await everyStep(f, submit, () => off(f, 'dots'), (r) => { done(r.other); return check(r); }) > 1);
  assert.ok(await everyStep(f, () => off(f, 'dots'), submit, (r) => { done(r.act); return check(r, r.other); }) > 3);
  // 겹치지 않아도: 닷츠를 끈 뒤 듀엣이 전에 받은 번호로 낸다. 차례인 비서를 끄면 번호가 오른다.
  await off(f, 'dots');
  assert.equal(now().flow.version, 1);
  await check({ act: await submit() });
  await off(f, 'muse');
  assert.deepEqual([now().flow.active, now().flow.version], ['pickle', 3]);
});

test('비서 끄기 · 배정하는 순간 꺼도 꺼진 비서를 기다리는 업무가 생기지 않는다', async (t) => {
  const f = fixture(t);
  const open = () => f.sql.prepare('SELECT * FROM ieum_job WHERE closed_at IS NULL').all().map((j) => ({ ...j, roles: JSON.parse(j.roles) }));
  for (const workflow of ['parallel', 'sequential']) {
    const data = job({ roles: ['duet', 'dots'], workflow }), make = () => f.api('/api/jobs', data);
    const check = (r, made = r.act, turned = r.other) => {
      done(turned);
      const list = open();
      assert.ok(list.every((j) => !j.roles.includes('dots')), JSON.stringify(list.map((j) => j.roles)));
      if (made instanceof Error) assert.match(made.message, /닷츠는 꺼져 있습니다/), assert.equal(list.length, 0);
      else assert.deepEqual(list.map((j) => [j.id, j.roles]), [[made.id, ['duet']]]);
    };
    assert.ok(await everyStep(f, make, () => off(f, 'dots'), check) > 3);
    assert.ok(await everyStep(f, () => off(f, 'dots'), make, (r) => check(r, r.other, r.act)) > 3);
  }
  // 업무함의 수정 요청도, 확인한 뒤 넣는 순간에 끈 비서에게는 맡기지 않는다.
  const { id } = await f.api('/api/jobs', job({ roles: ['duet'] }));
  f.sql.prepare("UPDATE ieum_job SET duet='글',final='보고' WHERE id=?").run(id);
  overlap(f.env.DB, /^INSERT INTO ieum_job/, () => off(f, 'dots'));
  assert.match(await f.denied('/api/review', { id, action: 'followup', roles: ['dots'], feedback: '표를 더하세요' }, undefined, 409), /닷츠는 꺼져 있습니다/);
  assert.deepEqual(open().map((j) => j.id), [id]);
});

// ── 이음이 챙기는 업무(worker/manager.js)는 빼는 대신 다른 비서에게 넘긴다 ──
// 휴대폰으로 부를 수 있고 연결도 된 비서들. 넘길 후보가 된다. 화면을 한 번 열어 기준 번호를 남긴 뒤의 업무부터 챙긴다.
async function managed(f, roles) {
  await f.api('/api/state');
  await f.api('/api/push', { action: 'key' });
  await f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/phone-000000000001', roles });
  const tool = {};
  for (const role of ['pickle', ...roles]) {
    const { key } = await f.api('/api/key', { role });
    tool[role] = (name, args) => f.client(role, '/bridge', name, { Authorization: 'Bearer ' + key })(args);
  }
  const hands = () => f.sql.prepare("SELECT role,target,body FROM ieum_manage WHERE kind='hand' ORDER BY id").all().map((r) => [r.role, r.target, JSON.parse(r.body).mode, JSON.parse(r.body).cause]);
  const row = (id) => { const j = f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id); return { ...j, roles: JSON.parse(j.roles), flow: j.flow && JSON.parse(j.flow) }; };
  const make = async (list) => (await tool.pickle('ieum_create', { ...job(), roles: list, workflow: 'sequential', order: list })).id;
  return { tool, hands, row, make };
}

test('비서 끄기 · 챙기는 업무는 비어 있던 비서가 바로 이어받고, 뒤 차례를 넘겨도 지금 비서는 받아 간 번호로 낸다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const f = fixture(t), { tool, hands, row, make } = await managed(f, ['muse', 'dots', 'duet', 'gemini']);
  const id = await make(['muse', 'dots']);
  const out = await off(f, 'dots');
  assert.deepEqual(out.dropped, { jobs: 0, debates: 0, handed: 1 });
  let j = row(id);
  assert.deepEqual([j.roles, j.flow.sequence, j.flow.active, j.flow.version], [['duet', 'muse'], ['muse', 'duet', 'pickle'], 'muse', 1]);
  await tool.muse('ieum_submit', { id, version: 1, text: '뮤즈 글', handoff: '뮤즈 글' });
  // 차례인 비서를 끄면 번호가 오르고 새 담당을 바로 부른다. 닷츠를 다시 켜도 한 번 빠진 업무는 다시 맡기지 않는다
  await f.api('/api/roleswitch', { action: 'set', role: 'dots', enabled: true });
  await off(f, 'duet');
  j = row(id);
  assert.deepEqual([j.flow.active, j.flow.version, j.flow.sequence], ['gemini', 3, ['muse', 'gemini', 'pickle']]);
  assert.deepEqual(hands(), [['dots', 'duet', 'swap', 'off'], ['duet', 'gemini', 'swap', 'off']]);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_attention WHERE role='gemini' AND item_id=? AND done IS NULL").get(id).n, 1);
});

test('비서 끄기 · 내가 고른 담당이어도 묻지 않고 넘긴다. 맡을 비서가 없으면 지금처럼 순서에서 뺀다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const f = fixture(t), { hands, row } = await managed(f, ['dots', 'duet']);
  const one = (await f.api('/api/jobs', job({ roles: ['dots'], workflow: 'sequential' }))).id, both = (await f.api('/api/jobs', job({ roles: ['dots', 'muse'], dispatch: true }))).id;
  assert.deepEqual((await off(f, 'dots')).dropped, { jobs: 0, debates: 0, handed: 2 });
  assert.deepEqual([row(one).roles, row(both).roles], [['duet'], ['duet', 'muse']]);
  // 남은 비서 가운데 부를 수 있는 비서가 없다
  assert.deepEqual((await off(f, 'duet')).dropped, { jobs: 2, debates: 0 });
  assert.deepEqual([row(one).roles, row(one).flow.active, row(both).roles, hands().length], [[], 'pickle', ['muse'], 2]);
});

test('비서 끄기 · v가 없는 콘텐츠와 이미 있던 업무는 지금처럼 순서에서만 뺀다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const f = fixture(t), early = (await f.api('/api/jobs', job({ roles: ['muse', 'dots'], workflow: 'sequential', order: ['muse', 'dots'] }))).id;
  const { hands, row, make } = await managed(f, ['muse', 'dots', 'duet']), old = await make(['muse', 'dots']);
  f.sql.prepare("INSERT INTO ieum_content(owner,request_id,title,body,created_at,job_id) VALUES(?,'c1','콘텐츠','{\"channels\":[\"threads\"]}',1,?)").run(owner, old);
  const out = await off(f, 'muse');
  assert.deepEqual(out.dropped, { jobs: 2, debates: 0 });
  assert.deepEqual(hands(), []);
  for (const id of [early, old]) {
    const { roles, flow } = row(id);
    assert.deepEqual([roles, flow.sequence, flow.active, flow.version], [['dots'], ['dots', 'pickle'], 'dots', 2]);
    const { action, role, reason } = flow.history.at(-1);
    assert.deepEqual([action, role, reason], ['skip', 'muse', '비서 꺼짐']);
  }
});

test('비서 끄기 · 이미 낸 뮤즈를 끈 뒤 뮤즈에게 되돌리면 바로 다른 비서로 넘어간다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const f = fixture(t), { tool, hands, row, make } = await managed(f, ['muse', 'dots', 'duet']);
  const id = await make(['muse', 'dots']);
  await tool.muse('ieum_submit', { id, version: 1, text: '뮤즈 글', handoff: '뮤즈 글' });
  assert.deepEqual((await off(f, 'muse')).dropped, { jobs: 0, debates: 0 });
  assert.equal(row(id).muse, '뮤즈 글');
  const out = await tool.dots('ieum_submit', { id, version: 2, action: 'return', target: 'muse', text: '시간을 고치세요' });
  const j = row(id);
  assert.deepEqual([out.ok, out.active, out.version], [true, 'duet', j.flow.version]);
  assert.match(out.message, /뮤즈는 꺼져 있어 듀엣에게 넘겼습니다/);
  assert.deepEqual([j.muse, j.duet, j.roles, j.flow.sequence, j.flow.active, j.flow.feedback], [null, null, ['duet', 'dots'], ['duet', 'dots', 'pickle'], 'duet', '시간을 고치세요']);
  assert.deepEqual(j.flow.archive.map((a) => [a.role, a.text]), [['muse', '뮤즈 글']]);
  assert.deepEqual(hands(), [['muse', 'duet', 'swap', 'off']]);
  // 새 담당은 고칠 까닭도 함께 받는다
  assert.match(JSON.stringify(await tool.duet('ieum_get', { id })), /시간을 고치세요/);
});

test('비서 끄기 · 끄는 순간 그 비서가 내면 낸 글이 남고 넘기지 않는다', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 201 }));
  const f = fixture(t), { tool, hands, row, make } = await managed(f, ['muse', 'dots', 'duet']);
  const id = await make(['muse', 'dots']), send = () => tool.muse('ieum_submit', { id, version: 1, text: '뮤즈 글', handoff: '뮤즈 글' });
  const seen = new Set();
  const check = (r) => {
    const j = row(id), won = j.muse === '뮤즈 글';
    seen.add(won);
    if (won) assert.deepEqual([hands().length, j.flow.active, j.roles], [0, 'dots', ['muse', 'dots']]);
    else assert.deepEqual([hands().length, j.flow.active, j.roles], [1, 'duet', ['duet', 'dots']], r.at);
  };
  // 끄기 전에 들어온 제출이 저장되는 사이에 끈 것과, 끄는 사이에 들어온 제출
  assert.ok(await everyStep(f, send, () => off(f, 'muse'), (r) => { done(r.other); check(r); }) > 3);
  assert.ok(await everyStep(f, () => off(f, 'muse'), send, (r) => { done(r.act); check(r); }) > 3);
  assert.equal(seen.size, 2);
});
