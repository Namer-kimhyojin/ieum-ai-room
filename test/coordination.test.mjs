import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import worker from '../dist/server/index.js';

const origin = 'https://local.example';
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (f.startsWith('0009_')) {
      sql
        .prepare(
          'INSERT INTO ieum_job(owner,request_id,title,source,created_at,roles,duet,final,final_via) VALUES (?,?,?,?,?,?,?,?,?)',
        )
        .run(
          'a',
          'legacy',
          'previous',
          'source material',
          100,
          '["duet"]',
          'retained work',
          'retained final',
          'existing',
        );
    }
    sql.exec(readFileSync('drizzle/' + f, 'utf8'));
  }
  // 결과보고 문서 의뢰(운영 설정 '결과물 담당')는 result-maker.test.mjs에서 확인한다.
  sql.exec(`INSERT INTO ieum_policy(owner,settings,revision,changed) VALUES('a','{"job_maker":"pickle"}','maker',0)`);
  const DB = {
    prepare: (s) => ({
      bind: (...params) => {
        const q = sql.prepare(s);
        return {
          all: () => ({ results: q.all(...params) }),
          first: () => q.get(...params),
          run: () => q.run(...params),
        };
      },
    }),
    batch: async (list) => list.map((st) => st.all()),
  };
  async function api(path, data = {}, who = 'a', status = 200) {
    const headers = { 'Content-Type': 'application/json', Origin: origin };
    if (path === '/bridge') headers.authorization = 'Bearer ' + who;
    else headers['oai-authenticated-user-id'] = who;
    const r = await worker.fetch(
      new Request(origin + path, { method: 'POST', headers, body: JSON.stringify(data) }),
      { DB },
    );
    const result = await r.json();
    assert.equal(r.status, status, JSON.stringify(result));
    return result;
  }
  const rpc = async (token, name, args = {}, error = false) => {
    const r = await api(
      token ? '/bridge' : '/mcp',
      { id: 1, jsonrpc: '2.0', method: 'tools/call', params: { name, arguments: args } },
      token || 'a',
    );
    assert.equal(!!r.result?.isError, error, JSON.stringify(r.result));
    if (!error) return JSON.parse(r.result.content[0].text);
  };
  const key = async (role) => (await api('/api/key', { role })).key;
  return { api, rpc, key, sql };
}

test('migration keeps previously finalized manual reports and computes a restricted digest without re-queuing', async (t) => {
  const { api, rpc, key } = fixture(t);
  const pickle = await key('pickle'),
    duet = await key('duet');
  for (const token of [null, pickle]) {
    const job = await rpc(token, 'ieum_get', { id: 1 });
    assert.equal(job.lifecycle, 'awaiting_review');
    assert.equal(job.automatic, false);
    assert.equal(job.via.final, 'existing');
    assert.equal(job.final, 'retained final');
    assert.match(job.report, /retained work/);
  }
  const scoped = await rpc(duet, 'ieum_get', { id: 1 });
  assert.equal(scoped.report, null);
  assert.equal(scoped.final, null);
  assert.equal((await rpc(pickle, 'ieum_next')).job, null);
  await api('/api/reportrequest', { id: 1, requested: true }, 'a', 409);
  await rpc(pickle, 'ieum_review', { id: 1, action: 'confirm' }, true);
  await api('/api/review', { id: 1, action: 'confirm' }, 'b', 404);
  const done = await rpc(null, 'ieum_review', { id: 1, action: 'confirm' });
  assert.ok(done.closed_at);
  assert.deepEqual(await api('/api/review', { id: 1, action: 'confirm' }), done);
  assert.equal((await rpc(null, 'ieum_get', { id: 1 })).lifecycle, 'closed');
  await api('/api/review', { id: 1, action: 'followup', roles: ['dots'], feedback: 'revise' }, 'a', 409);
});
test('repeated feedback produces one child, scopes the new work and enforces fresh approval until closure', async (t) => {
  const { api, rpc, key } = fixture(t);
  const pickle = await key('pickle'),
    duet = await key('duet'),
    muse = await key('muse');
  const input = {
    id: 1,
    action: 'followup',
    roles: ['muse'],
    feedback: 'revision note',
    workflow: 'sequential',
  };
  for (const invalid of [
    { roles: ['muse', 'muse'] },
    { roles: ['owner'] },
    { roles: [] },
    { feedback: ' ' },
    { workflow: 'test' },
  ])
    await api('/api/review', { ...input, ...invalid }, 'a', 400);
  await api('/api/review', input, 'b', 404);
  const [first, again] = await Promise.all([rpc(null, 'ieum_review', input), api('/api/review', input)]);
  assert.deepEqual(first, again);
  const id = first.followup_id;
  assert.ok(id > 1 && first.receipt.includes('#' + id));
  await api('/api/review', { ...input, feedback: 'changed' }, 'a', 409);
  await api('/api/review', { id: 1, action: 'confirm' }, 'a', 409);
  await api('/api/review', { id, action: 'confirm' }, 'a', 409);
  const parent = await rpc(pickle, 'ieum_get', { id: 1 });
  assert.equal(parent.lifecycle, 'followup');
  assert.equal(parent.followup_id, id);
  assert.equal(parent.final, 'retained final');
  await rpc(duet, 'ieum_get', { id }, true);
  const { job } = await rpc(muse, 'ieum_next');
  assert.equal(job.parent_id, 1);
  assert.equal(job.feedback, input.feedback);
  assert.equal(job.source, 'source material');
  assert.doesNotMatch(JSON.stringify(job), /retained/);
  const draft = { id, version: 1, text: 'new draft' };
  await rpc(muse, 'ieum_submit', draft);
  const lead = (await rpc(pickle, 'ieum_next')).job;
  assert.equal(lead.id, id);
  assert.match(lead.report, /revision note/);
  await rpc(pickle, 'ieum_finalize', { id, version: lead.flow.version, text: 'revised' });
  assert.equal((await rpc(pickle, 'ieum_next')).job, null);
  const more = await api('/api/review', { ...input, id, roles: ['dots'], workflow: 'parallel' });
  const next = await rpc(null, 'ieum_next_dots');
  assert.equal(next.job.parent_id, id);
  assert.equal(next.job.id, more.followup_id);
  assert.deepEqual(Object.keys(next.job.results), ['dots']);
  await rpc(null, 'ieum_submit_dots', { id: next.job.id, text: 'checked' });
  await rpc(pickle, 'ieum_finalize', { id: next.job.id, text: 'approved' });
  await api('/api/review', { id: next.job.id, action: 'confirm' });
  const all = await rpc(null, 'ieum_list');
  assert.deepEqual(
    all.jobs.map((j) => j.lifecycle),
    ['closed', 'followup', 'followup'],
  );
});
test('only explicit successful polls count and a missed target is visible to the lead without leaking configuration', async (t) => {
  const { api, rpc, key, sql } = fixture(t);
  const duet = await key('duet'),
    pickle = await key('pickle');
  const monitor = async (role, who = 'a') =>
    (await api('/api/connections', {}, who)).agents.find((a) => a.role === role).monitor;
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    assert.equal((await monitor(role)).interval_minutes, 0);
    await api('/api/monitor', { role, interval_minutes: 30 });
    const m = await monitor(role);
    assert.equal(m.last_check, null);
    assert.equal(m.external_confirmed, false);
    assert.match(m.prompt, /30분마다/);
    assert.match(m.prompt, /중복/);
  }
  for (const invalid of [{ interval_minutes: 2 }, { role: 'owner' }, { external_confirmed: 'yes' }])
    await api('/api/monitor', { role: 'duet', interval_minutes: 30, ...invalid }, 'a', 400);
  await api('/api/monitor', { role: 'duet', interval_minutes: 30, external_confirmed: true });
  sql.exec("UPDATE ieum_monitor SET configured_at=1 WHERE role='duet'");
  await rpc(duet, 'ieum_status');
  await rpc(duet, 'ieum_next', { role: 'pickle' }, true);
  assert.equal((await monitor('duet')).overdue, true);
  assert.equal((await monitor('duet', 'b')).overdue, false);
  const missed = await rpc(pickle, 'ieum_next');
  assert.deepEqual(missed.overdue, [{ role: 'duet', last_check: null, interval_minutes: 30 }]);
  const response = await rpc(duet, 'ieum_next');
  assert.equal(response.overdue, undefined);
  const seen = await monitor('duet');
  assert.equal(seen.external_confirmed, true);
  assert.equal(seen.overdue, false);
  assert.equal(seen.next_check, seen.last_check + 1800);
  assert.equal(seen.skill_revision, response.skill.revision);
  assert.equal((await rpc(pickle, 'ieum_next')).overdue, undefined);
  await rpc(null, 'ieum_next_dots');
  assert.ok((await monitor('dots')).last_check);
  await api('/api/monitor', { role: 'duet', interval_minutes: 0, external_confirmed: true });
  const disabled = await monitor('duet');
  assert.equal(disabled.next_check, null);
  assert.equal(disabled.external_confirmed, false);
  assert.equal(disabled.last_check, seen.last_check);
});
test('each role package is available without job access and matches the deterministic skill archive', async () => {
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const path = '/skills/ieum-' + role + '.zip';
    const response = await worker.fetch(new Request(origin + path), {});
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/zip');
    assert.deepEqual(
      Buffer.from(await response.arrayBuffer()),
      readFileSync('downloads/ieum-' + role + '.zip'),
    );
  }
  assert.equal((await worker.fetch(new Request(origin + '/skills/ieum-owner.zip'), {})).status, 404);
});
