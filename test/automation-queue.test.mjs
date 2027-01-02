import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';

// Exercise the same role, database and permission helpers as the worker, without
// booting any HTTP route. SQLite enforces read-only access during each call.
const read = (path) => readFileSync(path, 'utf8');
const beforeTools = read('worker/index.js').split('\nconst str =')[0];
const now = 10000;
const query = runInNewContext(
  [beforeTools, read('worker/deliverables.js'), read('worker/autonomy.js'), read('worker/share.js'), read('worker/automation-queue.js'), 'automationQueue'].join('\n;\n'),
  {
    Date: class extends Date {
      static now() {
        return now * 1000;
      }
    },
  },
);
const secret = '비공개 원문 및 검토 내용';
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    sql.exec(read('drizzle/' + f));
  let order = 0;
  const parameters = (v) => (typeof v === 'object' && v !== null ? JSON.stringify(v) : v);
  function insert(table, fields) {
    const names = Object.keys(fields);
    return sql
      .prepare(`INSERT INTO ${table} (${names.join(',')}) VALUES (${names.map(() => '?').join(',')})`)
      .run(...Object.values(fields).map(parameters)).lastInsertRowid;
  }
  const job = (overrides = {}) =>
    insert('ieum_job', {
      owner: 'a',
      request_id: 'job-' + ++order,
      title: '업무 ' + order,
      source: secret,
      feedback: secret,
      created_at: now - order,
      roles: ['duet'],
      automatic: 1,
      ...overrides,
    });
  function debate({ state = {}, ...changes } = {}) {
    const defaults = {
      owner: 'a',
      request_id: 'room-' + ++order,
      participants: ['pickle', 'duet'],
      turn: 'duet',
      status: 'open',
      version: 1,
      updated: now - order,
      ...changes,
    };
    return insert('ieum_debate', {
      ...defaults,
      body: {
        room: {
          title: '토론 ' + order,
          participants: defaults.participants,
          turn: defaults.turn,
          status: defaults.status,
          goal: secret,
          messages: [{ text: secret }],
          report: { summary: secret },
          ...state,
        },
        receipts: { key: secret },
        link: secret,
      },
    });
  }
  const batches = [];
  const db = {
    prepare: (text) => ({
      bind: (...args) => ({
        all: () => {
          const results = sql.prepare(text).all(...args);
          assert.ok(results.length <= 201);
          assert.ok(!JSON.stringify(results).includes(secret), 'private data must stay inside SQLite');
          batches.push(results.length);
          return { results };
        },
      }),
    }),
  };
  async function queue(role = 'owner', extra = {}) {
    sql.exec('PRAGMA query_only=ON');
    try {
      const result = structuredClone(await query(db, { owner: 'a', channel: 'MCP', role, ...extra }));
      assert.ok(!JSON.stringify(result).includes(secret));
      return result;
    } finally {
      sql.exec('PRAGMA query_only=OFF');
    }
  }
  return { sql, job, debate, queue, batches };
}
const flow = (active, fields = {}) => ({
  active,
  updated_at: now - 6,
  due_at: now + 30,
  blocked: false,
  retry_at: null,
  problem: secret,
  packets: { duet: secret },
  archive: [{ text: secret }],
  ...fields,
});
const byId = ({ items }) => new Map(items.map((item) => [item.id, item]));

test('통합 조회 · 관리자에게 완료 확정, 수정 요청과 연결된 후속 업무를 표시한다', async (t) => {
  const f = fixture(t);
  const closed = f.job({ duet: secret, final: secret, closed_at: now });
  const previous = f.job({ duet: secret, final: secret });
  const child = f.job({ parent_id: previous, roles: ['muse', 'dots'], flow: flow('muse') });
  const review = f.job({ duet: secret, final: secret });
  const ready = f.job({ roles: ['duet', 'muse', 'dots'], muse: secret });
  const allDone = f.job({ duet: secret });
  f.job({ owner: 'b', parent_id: review, title: secret });
  const result = await f.queue();
  assert.equal(result.truncated, false);
  const entries = byId(result);
  assert.equal(entries.size, 6);
  assert.equal(entries.get(closed).status, 'closed');
  assert.equal(entries.get(closed).updated, now);
  assert.equal(entries.get(previous).status, 'followup');
  assert.equal(entries.get(previous).followup_id, child);
  assert.equal(entries.get(child).parent_id, previous);
  assert.equal(entries.get(child).requires_approval, false);
  assert.equal(entries.get(child).kind, 'sequential');
  assert.deepEqual(entries.get(child).actors, ['muse']);
  assert.equal(entries.get(review).status, 'review');
  assert.deepEqual(entries.get(review).actors, ['owner']);
  assert.equal(entries.get(review).followup_id, null);
  assert.equal(entries.get(ready).kind, 'parallel');
  assert.deepEqual(entries.get(ready).actors, ['duet', 'dots']);
  assert.equal(entries.get(allDone).status, 'finalize');
  assert.deepEqual(entries.get(allDone).actors, ['pickle']);
  assert.equal(result.items.at(-2).status, 'closed');
  assert.equal(result.items.at(-1).status, 'followup');
  const lead = byId(await f.queue('pickle'));
  assert.equal(lead.get(ready).status, 'waiting');
  assert.equal(lead.get(child).status, 'waiting');
  assert.equal(lead.get(review).status, 'review');
  assert.equal(lead.get(allDone).status, 'finalize');
});

test('통합 조회 · 순차 협업에서 현재 담당에게만 제목을 보이고 병렬 협업에서도 자기 차례만 보인다', async (t) => {
  const f = fixture(t);
  const seq = f.job({ roles: ['duet', 'muse', 'dots'], flow: flow('duet', { due_at: now }) });
  const parallel = f.job({ roles: ['duet', 'muse', 'dots'], dots: secret });
  const feedback = f.job({
    roles: ['duet', 'muse', 'dots'],
    duet: secret,
    flow: flow('muse'),
    parent_id: 44,
  });
  f.job({ owner: 'b', title: secret });
  f.job({ duet: secret, final: secret });
  f.job({ roles: ['notduet'], title: secret });
  const duet = byId(await f.queue('duet'));
  assert.deepEqual([...duet.keys()], [parallel, seq]);
  assert.equal(duet.get(seq).stalled, true);
  assert.equal(duet.get(seq).due_at, now);
  assert.equal(duet.get(seq).updated, now - 6);
  assert.deepEqual(duet.get(parallel).actors, ['duet']);
  assert.equal(duet.get(parallel).requires_approval, false);
  const muse = byId(await f.queue('muse'));
  assert.deepEqual([...muse.keys()], [parallel, feedback]);
  assert.deepEqual(muse.get(parallel).actors, ['muse']);
  assert.ok(!muse.get(parallel).requires_approval && !muse.get(feedback).requires_approval);
  assert.equal(muse.get(feedback).parent_id, 44);
  assert.deepEqual((await f.queue('dots')).items, []);
});

test('통합 조회 · 일반 업무는 직접 지시가 필요하며 별도 취합 요청만 피클의 자동 대상이다', async (t) => {
  const f = fixture(t);
  const manual = f.job({ automatic: 0, roles: ['muse'] });
  const unrequested = f.job({ automatic: 0, duet: secret });
  const requested = f.job({ automatic: 0, duet: secret, report_requested: 1 });
  const lead = byId(await f.queue('pickle'));
  assert.equal(lead.get(manual).status, 'waiting');
  assert.equal(lead.get(unrequested).status, 'finalize');
  assert.equal(lead.get(unrequested).automatic, false);
  assert.equal(lead.get(unrequested).explicit_instruction, true);
  assert.equal(lead.get(requested).kind, 'manual');
  assert.equal(lead.get(requested).status, 'finalize');
  assert.equal(lead.get(requested).automatic, true);
  assert.equal(lead.get(requested).explicit_instruction, false);
  const {
    items: [item],
  } = await f.queue('muse', { channel: 'browser', browser_write: 1 });
  assert.deepEqual(
    [item.id, item.automatic, item.explicit_instruction, item.requires_approval],
    [manual, false, true, false],
  );
  assert.deepEqual((await f.queue('duet')).items, []);
});

test('통합 조회 · 재시도 시각이 되어도 읽기만으로 중단 상태와 버전이 변하지 않는다', async (t) => {
  const f = fixture(t);
  const stop = (retry_at) =>
    f.job({ flow: flow('duet', { version: 5, blocked: true, retry_at, due_at: now - 1 }) });
  const later = stop(now + 1),
    exhausted = stop(null),
    due = stop(now);
  const before = f.sql.prepare('SELECT flow FROM ieum_job ORDER BY id').all();
  const owner = byId(await f.queue());
  for (const entry of owner.values()) {
    assert.equal(entry.status, 'blocked');
    assert.equal(entry.stalled, false);
  }
  assert.equal(owner.get(later).retry_due, false);
  assert.equal(owner.get(exhausted).retry_due, false);
  const { items } = await f.queue('duet');
  assert.equal(items.length, 1);
  assert.equal(items[0].id, due);
  assert.equal(items[0].retry_due, true);
  assert.equal(items[0].retry_at, now);
  assert.equal(items[0].status, 'blocked');
  assert.deepEqual(f.sql.prepare('SELECT flow FROM ieum_job ORDER BY id').all(), before);
});

test('통합 조회 · 초대와 발언 순서를 확인하고 피클과 관리자만 후속 업무 번호를 받는다', async (t) => {
  const f = fixture(t);
  const turn = f.debate({ state: { job_id: 11 } });
  const answer = f.debate({ turn: 'pickle', state: { focus: 'pickle' } });
  const report = f.debate({ status: 'report', turn: 'pickle' });
  const paused = f.debate({ status: 'paused', turn: null });
  const final = f.debate({ status: 'final', turn: null, state: { job_id: 41 } });
  const stopped = f.debate({ status: 'stopped', turn: null });
  f.debate({ owner: 'b', state: { title: secret } });
  const admin = byId(await f.queue());
  assert.equal(admin.size, 6);
  assert.equal(admin.get(turn).status, 'ready');
  assert.equal(admin.get(final).job_id, 41);
  assert.equal(admin.get(stopped).status, 'stopped');
  assert.deepEqual(admin.get(paused).actors, ['owner']);
  const lead = byId(await f.queue('pickle'));
  assert.equal(lead.get(turn).status, 'waiting');
  assert.equal(lead.get(answer).status, 'ready');
  assert.equal(lead.get(report).status, 'finalize');
  assert.equal(lead.get(final).status, 'final');
  assert.equal(lead.get(final).job_id, 41);
  // A stale denormalized membership column confers no access.
  f.debate({ state: { participants: ['pickle', 'dots'], title: secret } });
  f.debate({ participants: ['pickle', 'dots'], state: { title: secret } });
  const { items } = await f.queue('duet');
  assert.equal(items.length, 1);
  assert.equal(items[0].type, 'debate');
  assert.equal(items[0].id, turn);
  assert.equal(items[0].job_id, null);
  assert.deepEqual((await f.queue('dots')).items, []);
});

test('통합 조회 · 시험 자격과 피클 이외의 읽기 전용 연결로는 대기열을 열 수 없다', async (t) => {
  const f = fixture(t);
  for (const [role, extra] of [
    ['unknown'],
    ['muse', { trial: true }],
    ['muse', { channel: 'browser' }],
    ['duet', { browser_write: 0 }],
    ['muse', { browser_write: 0, channel: 'browser' }],
    ['owner', { owner: '' }],
    ['duet', { owner: null }],
  ]) {
    await assert.rejects(f.queue(role, extra), { code: 403 });
  }
  assert.deepEqual(f.batches, []);
});

test('통합 조회 · 진행 건이 최근 종료 건에 묻히지 않고 역할별 상한에서만 잘림을 알린다', async (t) => {
  const f = fixture(t);
  const work = f.job({ created_at: 1 });
  const discussion = f.debate({ updated: 2 });
  for (let i = 0; i < 200; i++) {
    f.job({ created_at: now + i, closed_at: now + i, duet: secret, final: secret });
    f.debate({ status: 'final', turn: null, updated: now + i });
  }
  const admin = await f.queue();
  assert.equal(admin.truncated, true);
  assert.equal(admin.items.length, 400);
  assert.equal(admin.items.filter((v) => v.type === 'debate').length, 200);
  assert.deepEqual(
    admin.items.slice(0, 2).map((v) => [v.type, v.id]),
    [
      ['debate', discussion],
      ['job', work],
    ],
  );
  assert.deepEqual(f.batches, [201, 201]);
  const agent = await f.queue('duet');
  assert.equal(agent.truncated, false);
  assert.equal(agent.items.length, 2);
  for (let i = 0; i < 199; i++) f.job({ created_at: now + i });
  assert.equal((await f.queue('duet')).truncated, false);
  const latest = f.job({ created_at: now + 300 });
  const result = await f.queue('duet');
  assert.equal(result.truncated, true);
  assert.equal(result.items[0].id, latest);
  assert.equal(result.items.length, 201);
});
