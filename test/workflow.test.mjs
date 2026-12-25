// Exercise the public Worker interfaces in process, with an isolated D1 fixture per scenario.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';

globalThis.fetch = async () => {
  throw Error('No network in workflow tests');
};
const { default: worker } = await import('../dist/server/index.js');
const { overlap } = await import('./project-fixture.mjs');
const origin = 'https://room.example';
const owner = 'fixture-owner',
  other = 'fixture-other';
const task = {
  title: '행사 공지 초안 작성 및 사실 검토',
  source: 'internal-source-14h',
  request_id: 'fixture-1',
  workflow: 'sequential',
  roles: ['dots', 'muse', 'duet'],
  delay_minutes: 120,
};
const ref = (j) => ({ id: j.id, version: j.flow.version });
const next = async (actor) => (await actor('next')).job;

async function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const name of readdirSync('drizzle')
    .filter((s) => s.endsWith('.sql'))
    .sort())
    sql.exec(readFileSync('drizzle/' + name, 'utf8'));
  // 결과보고 문서 의뢰(운영 설정 '결과물 담당')는 result-maker.test.mjs에서 확인한다.
  for (const who of [owner, other])
    sql.prepare(`INSERT INTO ieum_policy(owner,settings,revision,changed) VALUES(?,'{"job_maker":"pickle"}','maker',0)`).run(who);
  const DB = {
    prepare(query) {
      const stmt = sql.prepare(query);
      return {
        bind: (...args) => ({
          first: () => stmt.get(...args),
          all: () => ({ results: stmt.all(...args) }),
          run: () => stmt.run(...args),
        }),
      };
    },
    batch: async (list) => list.map((st) => ({ results: st.all().results })),
  };
  function request(path, data, credentials) {
    const headers = { ...credentials };
    if (data) Object.assign(headers, { Origin: origin, 'Content-Type': 'application/json' });
    const req = new Request(origin + path, {
      method: data ? 'POST' : 'GET',
      headers,
      body: JSON.stringify(data),
    });
    return worker.fetch(req, { DB });
  }
  const identity = (who) => ({ 'oai-authenticated-user-id': who });
  const api = async (path, data, who = owner, denied = false) => {
    const browser = who.startsWith('__Host-');
    const response = await request(
      (browser ? '/role-api/' : '/api/') + path,
      data,
      browser ? { Cookie: who } : identity(who),
    );
    if (denied)
      return assert.ok(response.status >= 400 && response.status < 500, path + ': ' + response.status);
    const result = await response.json();
    assert.equal(response.status, 200, path + ': ' + (result.error || ''));
    return result;
  };
  async function connect(role) {
    const invite = await api('invite', { role });
    const response = await request('/role-api/login', invite);
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  function tools(path, credentials) {
    return async (tool, args = {}, denied = false) => {
      const name = 'ieum_' + tool;
      const response = await request(
        path,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name, arguments: args },
        },
        credentials,
      );
      assert.equal(response.status, 200, name);
      const { result } = await response.json();
      if (denied) return assert.equal(result.isError, true, name + ' should be denied');
      assert.ok(!result.isError, name + ': ' + (result.isError ? result.content[0].text : ''));
      return JSON.parse(result.content[0].text);
    };
  }
  async function key(role, who = owner) {
    const issued = await api('key', { role }, who);
    return tools('/bridge', { Authorization: 'Bearer ' + issued.key });
  }
  const pickle = await key('pickle');
  const start = (params = {}) => pickle('create', { ...task, ...params });
  return {
    DB,
    sql,
    api,
    key,
    connect,
    start,
    pickle,
    duet: await key('duet'),
    muse: await key('muse'),
    dots: await key('dots'),
    native: tools('/mcp', identity(owner)),
    read: (id) => pickle('get', { id }),
  };
}

test('Only the current worker receives the task and private answers stay separate from handoffs', async (t) => {
  const { start, pickle, duet, muse, dots, native, read } = await setup(t);
  const { id, receipt } = await start();
  assert.ok(receipt.trim());
  assert.equal((await start()).id, id);
  const first = await next(duet);
  assert.equal(first.id, id);
  assert.deepEqual(first.flow.sequence, ['duet', 'muse', 'dots', 'pickle']);
  assert.equal(first.brief.role, 'duet');
  assert.deepEqual(first.brief.assignments.map((a) => a.role), ['duet']);
  assert.equal(first.flow.active, 'duet');
  assert.ok(Number.isInteger(first.flow.version));
  assert.deepEqual(first.flow.inputs, []);
  for (const actor of [muse, dots]) {
    assert.equal(await next(actor), null);
    await actor('get', { id }, true);
    assert.doesNotMatch(JSON.stringify(await actor('list', { details: true })), /internal-source-14h/);
  }
  assert.equal((await native('next_dots')).job, null);
  assert.equal(await next(pickle), null);
  await pickle('finalize', { ...ref(first), text: 'too early' }, true);
  await duet('submit', { ...ref(first), text: 'missing handoff' }, true);
  await native('submit_dots', { ...ref(first), text: 'out of turn' }, true);
  await duet('submit', { ...ref(first), text: 'duet-private', handoff: 'duet-shared' });

  const draft = await next(muse);
  assert.equal(draft.brief.role, 'muse');
  assert.equal(draft.flow.active, 'muse');
  assert.ok(draft.flow.version > first.flow.version);
  assert.deepEqual(draft.flow.inputs, [{ role: 'duet', text: 'duet-shared' }]);
  assert.doesNotMatch(JSON.stringify(draft), /duet-private/);
  const answer = { ...ref(draft), text: 'muse-private muse-shared', handoff: 'muse-shared' };
  await muse('submit', { ...answer, reviewed: true, handoff: 'unapproved' }, true);
  await muse('submit', answer);
  assert.doesNotMatch(JSON.stringify(await duet('list', { details: true })), /muse-(?:private|shared)/);
  const { job: check, skill } = await native('next_dots');
  assert.equal(skill.role, 'dots');
  assert.equal(check.brief.role, 'dots');
  assert.equal(check.flow.active, 'dots');
  assert.ok(check.flow.inputs.some((x) => x.role === 'muse' && x.text === 'muse-shared'));
  assert.doesNotMatch(JSON.stringify(check), /duet-private|muse-private/);
  await native('submit_dots', { ...ref(check), text: 'verified' });
  const ready = await next(pickle);
  assert.deepEqual(ready.brief.assignments.map((a) => a.role), ['duet', 'muse', 'dots']);
  assert.equal(ready.flow.active, 'pickle');
  assert.deepEqual(ready.results, {
    duet: 'duet-private',
    muse: 'muse-private muse-shared',
    dots: 'verified',
  });
  await pickle('finalize', { ...ref(check), text: 'stale' }, true);
  await pickle('finalize', { ...ref(ready), text: 'approved report' });
  const done = await read(id);
  assert.equal(done.final, 'approved report');
  assert.equal(done.lifecycle, 'awaiting_review');
  assert.equal(done.flow.active, null);
  assert.equal(await next(pickle), null);
  await pickle('finalize', { ...ref(done), text: 'rewrite' }, true);
});

test('A private handoff cannot cross accounts or reach unassigned workers', async (t) => {
  const { start, read, key, api, duet, dots, muse } = await setup(t);
  const { id } = await start({ roles: ['dots', 'duet'] });
  const first = await next(duet);
  assert.deepEqual(first.flow.sequence, ['duet', 'dots', 'pickle']);
  await duet('submit', { ...ref(first), text: 'private-study', handoff: 'brief-for-dots' });
  const current = await next(dots);
  assert.deepEqual(current.flow.inputs, [{ role: 'duet', text: 'brief-for-dots' }]);
  for (const actor of [muse, await key('dots', other)]) {
    assert.equal(await next(actor), null);
    await actor('get', { id }, true);
    await actor('submit', { ...ref(current), text: 'wrong role', handoff: 'wrong' }, true);
    assert.doesNotMatch(
      JSON.stringify(await actor('list', { details: true })),
      /private-study|brief-for-dots/,
    );
  }
  await api('flow', { ...ref(current), action: 'issue', reason: 'unrelated' }, other, true);
  assert.deepEqual(ref(await read(id)), ref(current));
  assert.equal((await api('state', undefined, other)).jobs.length, 0);
});

test('Muse can report an issue without review and only the owner or Pickle can resume the blocked step', async (t) => {
  const { start, read, api, connect, pickle, muse } = await setup(t);
  const { id } = await start({ roles: ['muse'] });
  const initial = await next(muse);
  await muse('submit', { ...ref(initial), action: 'issue', reviewed: false, text: 'need confirmation' });
  const blocked = await read(id);
  assert.equal(blocked.flow.blocked, true);
  assert.match(JSON.stringify(blocked.flow.problem), /need confirmation/);
  assert.equal(await next(muse), null);
  const retry = { ...ref(blocked), action: 'retry' };
  await api('flow', retry, await connect('muse'), true);
  await api('flow', retry, other, true);
  await muse('submit', { ...ref(blocked), reviewed: true, text: 'still blocked' }, true);
  await pickle('finalize', retry);
  const resumed = await next(muse);
  assert.equal(resumed.flow.blocked, false);
  assert.ok(resumed.flow.attempts > initial.flow.attempts);
  assert.ok(resumed.flow.version > blocked.flow.version);
  await api('flow', retry, owner, true);
  await muse('submit', { ...ref(initial), reviewed: true, text: 'old version' }, true);
  await muse('submit', { ...ref(resumed), reviewed: true, text: 'approved' });
  const ready = await next(pickle);
  assert.equal(ready.id, id);
  assert.ok(ready.flow.history.some((event) => event.action === 'issue'));
  assert.ok(ready.flow.history.some((event) => event.action === 'retry'));
});

test('Dots can return to Duet and rework clears superseded answers and restarts every later stage', async (t) => {
  const { start, duet, muse, native, pickle, read } = await setup(t);
  const { id } = await start();
  const first = await next(duet);
  await duet('submit', { ...ref(first), text: 'draft-v1', handoff: 'old-study' });
  const obsolete = await next(muse);
  await muse('submit', { ...ref(obsolete), text: 'copy-v1 old-copy', reviewed: true, handoff: 'old-copy' });
  const rejected = (await native('next_dots')).job;
  const back = { ...ref(rejected), action: 'return', target: 'duet', text: 'check opening time' };
  await native('submit_dots', { ...back, target: 'pickle' }, true);
  await native('submit_dots', back);
  const reset = await read(id);
  assert.equal(reset.flow.active, 'duet');
  assert.deepEqual(reset.results, { duet: null, muse: null, dots: null });
  assert.ok(reset.flow.history.some((event) => event.action === 'return' && event.target === 'duet'));
  assert.equal(await next(muse), null);
  assert.equal((await native('next_dots')).job, null);
  const redo = await next(duet);
  assert.match(JSON.stringify(redo.flow.feedback), /check opening time/);
  assert.doesNotMatch(JSON.stringify(redo), /copy-v1|old-copy/);
  await duet('submit', { ...ref(first), text: 'stale', handoff: 'discard' }, true);
  await duet('submit', { ...ref(redo), text: 'draft-v2', handoff: 'corrected-time' });
  const second = await next(muse);
  assert.deepEqual(second.flow.inputs, [{ role: 'duet', text: 'corrected-time' }]);
  await muse('submit', { ...ref(obsolete), text: 'stale', reviewed: true, handoff: 'stale' }, true);
  await muse('submit', {
    ...ref(second),
    text: 'copy-v2 revised-copy',
    reviewed: true,
    handoff: 'revised-copy',
  });
  const check = (await native('next_dots')).job;
  assert.doesNotMatch(JSON.stringify(check), /old-study|old-copy|draft-v2|copy-v2/);
  await native('submit_dots', { ...ref(check), text: 'checked-v2' });
  const ready = await next(pickle);
  assert.deepEqual(ready.results, { duet: 'draft-v2', muse: 'copy-v2 revised-copy', dots: 'checked-v2' });
  await pickle('finalize', { ...ref(ready), action: 'return', target: 'muse', text: 'shorten' });
  const partial = await read(id);
  assert.equal(partial.flow.active, 'muse');
  assert.deepEqual(partial.results, { duet: 'draft-v2', muse: null, dots: null });
  assert.equal(partial.report, null);
  await pickle('finalize', { ...ref(ready), text: 'no longer ready' }, true);
});

test('Stalled work uses the configured deadline and owner retry advances the version and renews the deadline', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { start, api, read, duet } = await setup(t);
  const { id } = await start({ roles: ['duet'] });
  const initial = await next(duet);
  assert.equal(initial.flow.due_at - initial.flow.updated_at, 120 * 60);
  assert.equal(initial.flow.stalled, false);
  now = (initial.flow.due_at + 1) * 1000;
  const late = await read(id);
  assert.equal(late.flow.stalled, true);
  assert.equal(late.flow.blocked, false);
  await api('flow', { ...ref(late), action: 'retry' });
  const current = await next(duet);
  assert.equal(current.flow.stalled, false);
  assert.ok(current.flow.due_at > late.flow.due_at);
  assert.ok(current.flow.version > late.flow.version);
  await duet('submit', { ...ref(initial), text: 'late answer' }, true);
  await duet('submit', { ...ref(current), text: 'current answer' });
});

test('Owner assignment builds a canonical sequence and allows the active browser to report an issue', async (t) => {
  const { api, connect } = await setup(t);
  const { roles, ...job } = task;
  const { id } = await api('jobs', { ...job, auto_assign: true });
  const stored = async () => (await api('state')).jobs.find((j) => j.id === id);
  const current = await stored();
  const sequence = current.flow.sequence;
  assert.ok(sequence.length >= 2);
  assert.deepEqual(
    sequence,
    ['duet', 'muse', 'dots', 'pickle'].filter((role) => sequence.includes(role)),
  );
  assert.equal(sequence.at(-1), 'pickle');
  assert.equal(current.flow.active, sequence[0]);
  const browser = await connect(current.flow.active);
  await api('flow', { ...ref(current), action: 'issue', reason: 'source missing' }, browser);
  const blocked = await stored();
  assert.equal(blocked.flow.blocked, true);
  await api('flow', { ...ref(blocked), action: 'retry' });
  assert.equal((await stored()).flow.blocked, false);
});

test('A reported failure retries after 5 and 15 minutes at the next poll, then waits for human intervention', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { start, duet, read, api } = await setup(t);
  const { id } = await start({ roles: ['duet'] });
  for (const minutes of [5, 15, 0]) {
    const current = await next(duet);
    await duet('submit', { ...ref(current), action: 'issue', text: 'blocked' });
    const { flow } = await read(id);
    assert.equal(flow.blocked, true);
    assert.equal(flow.retry_at, minutes ? Math.floor(now / 1000) + minutes * 60 : null);
    assert.equal(await next(duet), null);
    now += (minutes || 240) * 60000;
  }
  assert.equal(await next(duet), null);
  const last = await read(id);
  assert.equal(last.flow.attempts, 2);
  await api('flow', { ...ref(last), action: 'retry' });
  const j = await next(duet);
  assert.equal(j.flow.attempts, 3);
  const write = { ...ref(j), text: 'completed' };
  await Promise.all([duet('submit', write), duet('submit', write)]);
  assert.equal((await read(id)).flow.history.filter((e) => e.action === 'submit').length, 1);
});

test('Automatic suggestions, native Dots legacy arguments and browser Pickle cooperate through the same queue', async (t) => {
  const { api, native, connect, duet } = await setup(t);
  const lead = await connect('pickle');
  const job = {
    request_id: 'classify1',
    title: '행사 준비 계획과 사실 검증',
    source: '사용자 자료',
    workflow: 'sequential',
    auto_assign: true,
  };
  const created = await api('jobs', job, lead);
  assert.deepEqual(created.roles, ['duet', 'dots']);
  const j = await next(duet);
  assert.equal(j.flow.auto_assign, true);
  await duet('submit', { ...ref(j), text: 'private', handoff: 'check time' });
  const first = (await native('next_dots')).job;
  const answer = (job, text) =>
    native('submit_dots', { id: job.id, text: JSON.stringify({ version: job.flow.version, ...text }) });
  await answer(first, { action: 'return', target: 'duet', text: 'revise' });
  const back = await next(duet);
  assert.equal(back.flow.feedback, 'revise');
  await duet('submit', { ...ref(back), text: 'corrected', handoff: '14:00' });
  const second = (await native('next_dots')).job;
  await answer(second, { text: 'verified' });
  const ready = (await api('state', undefined, lead)).jobs.find((j) => j.id === created.id);
  assert.equal(ready.flow.active, 'pickle');
  assert.match(ready.report, /corrected/);
  assert.doesNotMatch(ready.report, /private/);
  assert.equal(ready.flow.archive[0].text, 'private');
  await api('final', { ...ref(ready), text: 'final report' }, lead);
  const done = (await api('state')).jobs[0];
  assert.equal(done.final, 'final report');
  assert.equal(done.flow.active, null);
  await api('flow', { ...ref(done), action: 'return', reason: 'late', target: 'duet' }, lead, true);
});

test('접수 글은 실제로 처리하는 순서대로 담당을 적는다', async (t) => {
  const { api, connect } = await setup(t);
  const lead = await connect('pickle');
  const job = (request_id, order) => ({ request_id, title: '순서', source: '원문', roles: ['duet', 'muse', 'dots'], workflow: 'sequential', ...(order ? { order } : {}) });
  const made = await api('jobs', job('order-1', ['dots', 'duet', 'muse']), lead);
  assert.equal(made.active, 'dots');
  assert.match(made.receipt, /접수 · 순차 · 닷츠 → 듀엣 → 뮤즈 → 피클 취합$/);
  assert.match((await api('jobs', job('order-2'), lead)).receipt, /순차 · 듀엣 → 뮤즈 → 닷츠 → 피클 취합$/);
  // 나중에 업무를 열어도 같은 글이고, 담당에게는 자기 이름만 보인다.
  const receipt = async (who) => (await api('state', undefined, who)).jobs.find((j) => j.id === made.id).receipt;
  assert.equal(await receipt(lead), made.receipt);
  assert.match(await receipt(await connect('dots')), /순차 · 닷츠$/);
});

test('Conflicting simultaneous submissions commit only one version and a matching retry is idempotent', async (t) => {
  const { start, read, duet } = await setup(t);
  const { id } = await start({ roles: ['duet'] });
  const first = await next(duet);
  const submit = (text) => duet('submit', { ...ref(first), text });
  const result = await Promise.allSettled([submit('first'), submit('second')]);
  assert.equal(result.filter((r) => r.status === 'fulfilled').length, 1);
  const saved = await read(id);
  assert.equal(saved.flow.version, first.flow.version + 1);
  assert.equal(saved.flow.active, 'pickle');
  await submit(saved.results.duet);
  const record = await read(id);
  assert.deepEqual(record.flow.history, saved.flow.history);
});

test('닫는 순간과 겹친 제출·되돌림·최종 보고는 저장하지 않고, 다시 열면 이어서 낸다', async (t) => {
  const { DB, sql, api, start, duet, pickle, read } = await setup(t);
  const { id } = await start({ roles: ['duet'] });
  const row = () => ({ ...sql.prepare('SELECT flow,duet,final FROM ieum_job WHERE id=?').get(id) });
  const closing = async (send) => {
    const before = row();
    overlap(DB, /^UPDATE ieum_job SET flow=/, () => api('review', { id, action: 'close' }));
    await send();
    assert.deepEqual(row(), before);
    await api('review', { id, action: 'reopen' });
  };
  const first = await next(duet);
  await closing(() => duet('submit', { ...ref(first), text: '늦은 글' }, true));
  const again = await next(duet);
  await duet('submit', { ...ref(again), text: '듀엣 글' });
  // 이미 저장한 글을 다시 보내는 것은 닫힌 뒤에도 성공한다.
  await api('review', { id, action: 'close' });
  await duet('submit', { ...ref(again), text: '듀엣 글' });
  await api('review', { id, action: 'reopen' });
  await closing(async () => pickle('finalize', { ...ref(await read(id)), text: '늦은 보고' }, true));
  await closing(async () => pickle('finalize', { ...ref(await read(id)), action: 'return', target: 'duet', text: '늦은 되돌림' }, true));
  await pickle('finalize', { ...ref(await read(id)), text: '최종 보고' });
  assert.equal((await read(id)).final, '최종 보고');
});

test('피클 대기에는 닫힌 업무와 시험 업무가 나오지 않는다', async (t) => {
  const { sql, api, start, pickle } = await setup(t);
  const waiting = async () => (await pickle('next')).waiting?.id ?? null;
  const { id } = await start({ roles: ['duet'] });
  assert.equal(await waiting(), id);
  await api('review', { id, action: 'close' });
  assert.equal(await waiting(), null);
  const trial = (await start({ roles: ['duet'], request_id: 'fixture-2' })).id;
  assert.equal(await waiting(), trial);
  sql.prepare('UPDATE ieum_job SET test_until=? WHERE id=?').run(Math.floor(Date.now() / 1000) + 300, trial);
  assert.equal(await waiting(), null);
  await api('review', { id, action: 'reopen' });
  assert.equal(await waiting(), id);
});

test('담당표와 마감은 이음이 정한 것만 업무에 적히고, 밖에서 보낸 값은 버린다', async (t) => {
  const { sql, api } = await setup(t);
  const { id } = await api('jobs', { ...task, team: { write: 'duet' }, deadline: 1 });
  const flow = JSON.parse(sql.prepare('SELECT flow FROM ieum_job WHERE id=?').get(id).flow);
  assert.deepEqual(['team' in flow, 'deadline' in flow], [false, false]);
  // newFlow에 넘긴 담당표와 마감은 그대로 저장된다.
  const newFlow = compileFunction(/function newFlow[\s\S]*?\n}\n/.exec(readFileSync('worker/workflow.js', 'utf8'))[0] + 'return newFlow;', ['ensure'])(assert.ok);
  const team = { plan: 'duet', write: 'muse', check: 'dots' };
  const made = newFlow(['duet', 'muse', 'dots'], { team, deadline: 1800000000 }, 'pickle', 1790000000);
  assert.deepEqual([made.team, made.deadline], [team, 1800000000]);
  const plain = newFlow(['muse'], {}, 'owner', 1790000000);
  assert.deepEqual(['team' in plain, 'deadline' in plain], [false, false]);
});
