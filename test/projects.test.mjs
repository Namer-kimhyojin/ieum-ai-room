// Exercise the hosted Worker in process without a live account, network or persistent files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

let networkAttempts = 0;
globalThis.fetch = async () => {
  networkAttempts++;
  throw Error('Unexpected external request');
};
const { default: worker } = await import('../dist/server/index.js');
const origin = 'https://projects.example';
const owner = 'test-owner';
const other = 'unrelated-owner';
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

function education(changes = {}) {
  const facts = {
    title: '시민 AI 교육',
    date: '2027-03-20',
    time: '14:00',
    place: '시민회관',
    capacity: 100,
    budget: 3000000,
    registration: '현장 접수',
  };
  return {
    ...facts,
    purpose: '시민의 AI 활용 역량 강화',
    audience: '일반 시민',
    schedule: '14시 개회\n14시 10분 실습',
    preparation: '교재와 강의실 확인',
    manager: '교육팀',
    notice: '교육 시작 전에 입장해 주세요.',
    request:
      '운영계획서와 세부 예산표, 참가 안내문을 만들고 합계를 확인합니다. 외부 발송과 게시를 하지 않습니다.',
    items: [
      { name: '강사료', quantity: 2, unit: '회', price: 600000 },
      { name: '대관료', quantity: 1, unit: '회', price: 600000 },
      { name: '교재비', quantity: 100, unit: '부', price: 8000 },
      { name: '운영비', quantity: 1, unit: '식', price: 400000 },
    ],
    formats: ['docx', 'xlsx', 'pdf'],
    confirmed: Object.fromEntries(Object.keys(facts).map((key) => [key, true])),
    sources: Object.fromEntries(Object.keys(facts).map((key) => [key, '사용자 입력'])),
    requestedRoles: [],
    excludedRoles: [],
    ...changes,
  };
}

function projectDatabase(sql) {
  return {
    prepare(query) {
      const statement = sql.prepare(query);
      const bind = (...args) => {
        const execute = () => {
          const results = statement.all(...args);
          const meta = sql.prepare('SELECT changes() AS changes, last_insert_rowid() AS last_row_id').get();
          return { success: true, meta, results };
        };
        return {
          bind,
          first(column) {
            const row = statement.get(...args);
            return column ? (row?.[column] ?? null) : (row ?? null);
          },
          run: execute,
          all: execute,
        };
      };
      return bind();
    },
    batch(statements) {
      sql.exec('BEGIN');
      try {
        const results = statements.map((statement) => statement.all());
        sql.exec('COMMIT');
        return results;
      } catch (e) {
        sql.exec('ROLLBACK');
        throw e;
      }
    },
  };
}

function projectBucket(objects) {
  return {
    async put(key, value, opts = {}) {
      if (opts.onlyIf?.etagDoesNotMatch === '*' && objects.has(key)) return null;
      const bytes = Buffer.from(value);
      objects.set(key, bytes);
      return { key, size: bytes.length, etag: sha(bytes) };
    },
    async get(key, opts = {}) {
      const source = objects.get(key);
      if (!source) return null;
      const { offset = 0, length = source.length } = opts.range || {};
      const bytes = source.subarray(offset, offset + length);
      return {
        key,
        size: source.length,
        etag: sha(source),
        arrayBuffer: async () => Uint8Array.from(bytes).buffer,
        text: async () => bytes.toString(),
        json: async () => JSON.parse(bytes.toString()),
        body: new Blob([bytes]).stream(),
      };
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
  };
}

const account = (who) => ({ 'oai-authenticated-user-id': who });
const receiver = (p, step_id) => ({
  id: p.id,
  step_id,
  generation: p.steps.find((s) => s.id === step_id).generation,
});
const permission = (changes = {}) => ({
  allowed: true,
  cost: 'free',
  remaining: 10,
  expires: new Date(Date.now() + 86400000).toISOString(),
  method: '사용자 확인',
  read: true,
  submit: true,
  files: false,
  schedule: false,
  ...changes,
});
const step = (id, role, needs = [], fields = ['place']) => ({
  id,
  role,
  needs,
  fields,
  label: '확인 ' + id,
  output: '검토 의견',
  check: '확정 자료와 대조',
});
const finalSet = (p) => ({
  digest: p.digest,
  verified: p.artifacts.map((a) => a.sha256),
  report: '계획서와 예산표, 안내문 검토 완료',
});

function fixture(t, beforeUpgrade) {
  const before = networkAttempts;
  const sql = new DatabaseSync(':memory:');
  t.after(() => {
    sql.close();
    assert.equal(networkAttempts, before, 'No external requests from the Worker');
  });
  for (const file of readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort()) {
    if (file.startsWith('0011_')) beforeUpgrade?.(sql);
    sql.exec(readFileSync('drizzle/' + file, 'utf8'));
  }
  const objects = new Map();
  const env = { DB: projectDatabase(sql), BUCKET: projectBucket(objects) };
  let serial = 0;
  const requestId = () => 'project-request-' + ++serial;
  const mutation = (p, params = {}) => ({
    request_id: requestId(),
    ...(p ? { id: p.id, version: p.version } : {}),
    ...params,
  });
  function request(path, data, credentials = account(owner)) {
    const body = JSON.stringify(data);
    const headers = {
      Origin: origin,
      'Content-Type': 'application/json',
      'Content-Length': String(body?.length ? Buffer.byteLength(body) : 0),
      ...credentials,
    };
    return worker.fetch(new Request(origin + path, { method: body ? 'POST' : 'GET', headers, body }), env);
  }
  async function api(path, data, credentials) {
    const response = await request(path, data, credentials);
    const result = await response.json();
    assert.equal(
      response.status,
      200,
      path + ' ' + (data?.op || data?.action || '') + ' ' + (result.error || ''),
    );
    return result;
  }
  async function denied(path, data, credentials, status) {
    const response = await request(path, data, credentials);
    assert.ok(
      status ? response.status === status : response.status >= 400 && response.status < 500,
      path + ' ' + (data?.op || data?.action || '') + ' returned ' + response.status,
    );
    const { error } = await response.json();
    assert.ok(error, path + ' must explain the failure');
    return error;
  }
  const get = (p, credentials) => api('/api/projects', { op: 'get', id: p.id }, credentials);
  const save = (input = education(), p, credentials) =>
    api('/api/projects', mutation(p, { op: 'save', input }), credentials);
  const update = (route, p, params) => api('/api/' + route, mutation(p, params));
  const approve = (p, decision = 'approve', reason) =>
    update('approve', p, { decision, digest: p.digest, reason });
  const authorize = (p, role, changes) => update('capability', p, { role, capability: permission(changes) });
  const assign = (p, steps) => update('assign', p, { steps, consent: true });
  const act = (p, id, action, params) => mutation(p, { ...receiver(p, id), action, ...params });
  async function role(role, who = owner) {
    const { key } = await api('/api/key', { role }, account(who));
    return client(role, '/bridge', 'ieum_project', { Authorization: 'Bearer ' + key });
  }
  function client(role, path, name, credentials) {
    return async (args, rejected = false) => {
      const { result } = await api(
        path,
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
        credentials,
      );
      if (rejected) {
        assert.equal(result.isError, true, role + ' ' + args.action + ' must be denied');
        assert.doesNotMatch(result.content[0].text, /저장소에 연결할 수 없습니다/);
        return;
      }
      assert.ok(
        !result.isError,
        role + ' ' + args.action + ' ' + (result.isError ? result.content[0].text : ''),
      );
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    };
  }
  async function browser(role) {
    const invite = await api('/api/invite', { role });
    const response = await request('/role-api/login', invite, {});
    assert.equal(response.status, 200);
    return { Cookie: response.headers.get('set-cookie').split(';')[0] };
  }
  return {
    objects,
    env,
    sql,
    api,
    request,
    denied,
    mutation,
    get,
    save,
    update,
    approve,
    authorize,
    assign,
    act,
    client,
    role,
    browser,
  };
}

test('T04 · upgrading an occupied room keeps job numbers, final reports and per-file grants', async (t) => {
  const f = fixture(t, (sql) => {
    sql
      .prepare(
        `INSERT INTO ieum_job (id,owner,title,source,request_id,created_at,roles,duet,final)
      VALUES(35,?,'기존 업무','원문','old-request',1,'["duet"]','검토문','기존 최종 보고')`,
      )
      .run(owner);
    sql
      .prepare(
        `INSERT INTO ieum_file(file_id,owner,job_id,author,name,mime,size,kind,version,roles,created_at,sha256,object_key,upload_id)
      VALUES(71,?,35,'owner','기존.txt','text/plain',3,'source',1,'["duet"]',1,?,'legacy','legacy-upload')`,
      )
      .run(owner, sha('abc'));
  });
  f.objects.set('legacy', Buffer.from('abc'));
  await f.save();
  const { jobs } = await f.api('/api/state');
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].id, 35);
  assert.equal(jobs[0].final, '기존 최종 보고');
  assert.deepEqual(jobs[0].results, { duet: '검토문' });
  const { files } = await f.api('/api/files', { op: 'list', id: 35 });
  assert.deepEqual(
    files.map((x) => [x.file_id, x.roles]),
    [[71, ['duet']]],
  );
  assert.deepEqual((await f.api('/api/state', undefined, account(other))).jobs, []);
  await f.denied('/api/files', { op: 'read', file_id: 71 }, account(other));
});

test('T05 · project actions require account identity, matching origin and a request key scoped to that account', async (t) => {
  const f = fixture(t);
  const body = f.mutation(null, { op: 'save', input: education() });
  await f.denied('/api/projects', body, {}, 401);
  await f.denied('/api/projects', body, { ...account(owner), Origin: 'https://other.example' }, 403);
  await f.denied('/api/projects', { ...body, request_id: 'x' });
  const p = await f.api('/api/projects', body);
  assert.equal(p.status, 'draft');
  assert.deepEqual(p.steps, []);
  assert.deepEqual(p.artifacts, []);
  assert.equal(p.approval, null);
  assert.equal((await f.api('/api/projects', body)).id, p.id);
  const changed = { ...body, input: education({ title: '새 작업' }) };
  await f.denied('/api/projects', changed, undefined, 409);
  assert.deepEqual((await f.api('/api/projects', { op: 'list' }, account(other))).projects, []);
  const q = await f.api('/api/projects', changed, account(other));
  assert.notEqual(q.id, p.id);
  const route = '/api/projects/' + p.id;
  assert.equal((await f.api(route)).title, p.input.title);
  await f.denied(route, undefined, account(other));
  await f.denied('/api/projects', { op: 'get', id: p.id }, account(other));
  await f.denied('/api/plan', { id: p.id }, account(other));
  await f.denied('/api/projects', f.mutation(p, { op: 'save', input: changed.input }), account(other));
  assert.deepEqual(
    (await f.api('/api/projects', { op: 'list' })).projects.map((item) => item.id),
    [p.id],
  );
  assert.equal((await f.api('/api/plan', { id: p.id })).version, p.version);
  assert.deepEqual((await f.api('/api/state')).jobs, []);
});

test('T06, T22, T24 · missing, over-budget and conflicting facts are drafts only', async (t) => {
  const f = fixture(t);
  const over = education();
  over.items[2].quantity = 101;
  for (const [input, reason] of [
    [education({ registration: '' }), /접수|신청|registration/],
    [over, /예산|초과/],
    [education({ notice: '정원은 120명입니다.' }), /정원|인원|120명/],
  ]) {
    const p = await f.save(input);
    assert.equal(p.status, 'draft');
    const error = await f.denied('/api/render', f.mutation(p));
    assert.match(error, reason);
    await f.denied('/api/approve', f.mutation(p, { decision: 'approve', digest: p.digest, reviewed: true }));
    assert.equal((await f.get(p)).version, p.version);
    assert.equal(f.objects.size, 0);
  }
});

test('T13 · concurrent edits based on one revision commit exactly once', async (t) => {
  const f = fixture(t);
  const p = await f.save();
  const candidates = ['변경 A', '변경 B'].map((place) =>
    f.mutation(p, { op: 'save', input: education({ place }) }),
  );
  const responses = await Promise.all(candidates.map((body) => f.request('/api/projects', body)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
  const index = responses.findIndex((r) => r.ok);
  const saved = await f.get(p);
  assert.equal(saved.version, p.version + 1);
  assert.equal(saved.input_version, p.input_version + 1);
  assert.equal(saved.input.place, candidates[index].input.place);
  assert.equal(saved.previous.place, p.input.place);
  assert.equal((await f.api('/api/projects', candidates[index])).version, saved.version);
});

// The package uses ZIP STORE. Read each original by name and compare the
// independently downloaded file digests, manifest and published set.
function checkPackage(bytes, artifacts) {
  const parts = new Map();
  let pos = 0;
  while (bytes.readUInt32LE(pos) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(pos + 8), 0);
    const endName = pos + 30 + bytes.readUInt16LE(pos + 26);
    const name = bytes.toString('utf8', pos + 30, endName);
    const start = endName + bytes.readUInt16LE(pos + 28);
    const end = start + bytes.readUInt32LE(pos + 18);
    assert.equal(parts.has(name), false);
    parts.set(name, bytes.subarray(start, end));
    pos = end;
  }
  const originals = artifacts.filter((a) => a.format !== 'zip');
  const metadata = JSON.parse(parts.get('manifest.json').toString('utf8'));
  assert.equal(parts.size, originals.length + 1);
  assert.equal(metadata.files.length, originals.length);
  for (const file of originals) {
    const entry = metadata.files.find((f) => f.name === file.name);
    for (const key of ['size', 'sha256', 'format', 'version']) assert.equal(entry[key], file[key]);
    assert.equal(sha(parts.get(file.name)), file.sha256);
  }
}

test('T16, T21, T27 · disconnected owner renders once, verifies private outputs, approves and locks the exact set', async (t) => {
  const f = fixture(t);
  const draft = await f.save();
  const render = f.mutation(draft);
  const p = await f.api('/api/render', render);
  assert.equal(p.status, 'review');
  assert.equal(p.approval, null);
  assert.deepEqual(p.artifacts.map((a) => a.format).sort(), ['docx', 'pdf', 'xlsx', 'zip']);
  const count = f.objects.size;
  const again = await f.api('/api/render', render);
  assert.equal(again.version, p.version);
  assert.deepEqual(again.artifacts, p.artifacts);
  assert.equal(f.objects.size, count);
  const asRole = await f.browser('pickle');
  const otherProject = await f.save();
  for (const a of p.artifacts) {
    const data = { id: p.id, artifact_id: a.artifact_id };
    const response = await f.request('/api/artifact', data);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('Cache-Control'), /no-store/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.length, a.size);
    assert.equal(sha(bytes), a.sha256);
    if (a.format === 'zip') checkPackage(bytes, p.artifacts);
    assert.equal(bytes.subarray(0, 2).toString(), a.format === 'pdf' ? '%P' : 'PK');
    for (const auth of [account(other), asRole]) await f.denied('/api/artifact', data, auth);
    await f.denied('/api/artifact', { ...data, id: otherProject.id });
  }
  const approve = f.mutation(p, { decision: 'approve', digest: p.digest });
  await f.denied('/api/approve', approve, asRole);
  await f.denied('/api/approve', approve, account(other));
  await f.denied('/api/approve', { ...approve, digest: sha('wrong') });
  await f.denied('/api/finalize-set', f.mutation(p, { ...finalSet(p), reviewed: true }));
  const approved = await f.api('/api/approve', approve);
  assert.equal(approved.status, 'approved');
  assert.equal(approved.approval.digest, p.digest);
  const final = f.mutation(approved, finalSet(approved));
  await f.denied('/api/finalize-set', { ...final, verified: 1 });
  await f.denied('/api/finalize-set', { ...final, verified: final.verified.slice(1) });
  await f.denied('/api/finalize-set', { ...final, verified: final.verified.map(() => final.verified[0]) });
  const result = await f.api('/api/finalize-set', final);
  assert.equal(result.status, 'final');
  assert.equal(result.report, final.report);
  assert.deepEqual(result.artifacts, p.artifacts);
  assert.equal((await f.api('/api/finalize-set', final)).version, result.version);
  await f.denied('/api/assign', f.mutation(result, { steps: [], consent: true }));
  await f.denied(
    '/api/projects',
    f.mutation(result, { op: 'save', input: education({ place: '다른 장소' }) }),
  );
  assert.deepEqual((await f.api('/api/state')).jobs, []);
  assert.doesNotMatch(JSON.stringify(result.events), /시민회관|교육팀|현장 접수/);
});

test('T16–18, T25 · changed inputs, rejection and revocation invalidate stale decisions and hashes', async (t) => {
  const f = fixture(t);
  const initial = await f.update('render', await f.save());
  const approval = f.mutation(initial, { decision: 'approve', digest: initial.digest });
  const a = await f.api('/api/approve', approval);
  const revoked = await f.approve(a, 'revoke', '재검토 요청');
  assert.equal(revoked.approval, null);
  assert.deepEqual(revoked.artifacts, []);
  await f.denied('/api/artifact', { id: revoked.id, artifact_id: a.artifacts.at(-1).artifact_id });
  await f.denied('/api/finalize-set', f.mutation(revoked, finalSet(a)));
  const replay = await f.request('/api/approve', approval);
  assert.ok([200, 409].includes(replay.status));
  assert.equal((await f.get(initial)).approval, null);
  const changed = await f.save(education({ notice: '정원은 100명입니다.' }), revoked);
  assert.deepEqual(changed.artifacts, []);
  assert.equal(changed.approval, null);
  const fresh = await f.update('render', changed);
  assert.notEqual(fresh.digest, initial.digest);
  await f.denied('/api/approve', f.mutation(fresh, { decision: 'approve', digest: initial.digest }));
  const rejected = await f.approve(fresh, 'reject', '안내문 수정 필요');
  assert.equal(rejected.approval, null);
  await f.denied('/api/approve', f.mutation(rejected, { decision: 'approve', digest: fresh.digest }));
  const fixed = await f.save(education({ notice: '정원은 100명이며 선착순입니다.' }), rejected);
  const b = await f.approve(await f.update('render', fixed));
  await f.denied('/api/finalize-set', f.mutation(b, { ...finalSet(a), digest: b.digest }));
  const edit = await f.save(education({ manager: '다른 담당자' }), b);
  assert.equal(edit.approval, null);
  assert.deepEqual(edit.artifacts, []);
  await f.denied('/api/finalize-set', f.mutation(edit, finalSet(b)));
});

test('T25 · changing private object bytes after approval cannot silently finalize the set', async (t) => {
  const f = fixture(t);
  const p = await f.approve(await f.update('render', await f.save()));
  const first = p.artifacts[0];
  const bytes = [...f.objects.values()].find((v) => sha(v) === first.sha256);
  assert.ok(bytes);
  bytes[0] ^= 1;
  await f.denied('/api/artifact', { id: p.id, artifact_id: first.artifact_id }, undefined, 409);
  await f.denied('/api/finalize-set', f.mutation(p, finalSet(p)));
  assert.notEqual((await f.get(p)).status, 'final');
});

test('T10–12 · an active connector alone grants no data access, revocation stops existing work', async (t) => {
  const f = fixture(t);
  const dots = await f.role('dots');
  const steps = [step('review', 'dots')];
  let p = await f.save();
  assert.equal(p.connected.dots, true);
  const tryAssign = (consent = true) => f.denied('/api/assign', f.mutation(p, { steps, consent }));
  await tryAssign();
  for (const changes of [
    { cost: 'paid' },
    { cost: 'unknown' },
    { remaining: 0 },
    { expires: '2020-01-01T00:00:00.000Z' },
    { read: false },
    { submit: false },
  ]) {
    p = await f.authorize(p, 'dots', changes);
    await tryAssign();
  }
  p = await f.authorize(p, 'dots');
  await tryAssign(false);
  assert.deepEqual((await dots({ action: 'list' })).steps, []);
  p = await f.assign(p, steps);
  const get = { action: 'get', id: p.id, step_id: 'review' };
  assert.deepEqual((await dots(get)).fields, { place: '시민회관' });
  p = await f.authorize(p, 'dots', { allowed: false });
  await dots(get, true);
  await dots(f.act(p, 'review', 'submit', { text: '승인 전 제출' }), true);
  assert.deepEqual((await dots({ action: 'list' })).steps, []);
  const direct = await f.assign(p, []);
  assert.deepEqual(direct.steps, []);
  assert.equal((await f.update('render', direct)).status, 'review');
});

test('T13, T15 · two role sessions cannot overwrite each other or submit after a reassignment', async (t) => {
  const f = fixture(t);
  const duet = await f.browser('duet');
  const dots = await f.role('dots');
  const p = await f.assign(await f.authorize(await f.authorize(await f.save(), 'duet'), 'dots'), [
    step('review', 'duet'),
  ]);
  const args = ['검토문 1', '검토문 2'].map((text) => f.act(p, 'review', 'submit', { text }));
  const submitted = await Promise.all(args.map((a) => f.request('/role-api/step', a, duet)));
  assert.deepEqual(submitted.map((r) => r.status).sort(), [200, 409]);
  const stored = await f.get(p);
  const winner = args[submitted.findIndex((r) => r.ok)];
  assert.equal(stored.steps[0].status, 'submitted');
  assert.equal(stored.steps[0].result, winner.text);
  assert.equal((await f.api('/role-api/step', winner, duet)).version, stored.version);
  const returned = await f.api(
    '/api/step',
    f.act(stored, 'review', 'return', { reason: '출처를 확인해 주세요.' }),
  );
  const changed = await f.assign(returned, [step('review', 'dots')]);
  await f.denied('/role-api/step', f.act(returned, 'review', 'submit', { text: '기한이 지난 제출' }), duet);
  await f.denied('/role-api/step', f.act(changed, 'review', 'submit', { text: '권한 없는 제출' }), duet);
  assert.equal((await dots(f.act(changed, 'review', 'submit', { text: '새 담당자 의견' }))).ok, true);
  assert.equal((await f.get(p)).steps[0].result, '새 담당자 의견');
});

test('T16, T37, T39 · only the selected excerpt reaches a downstream step after all dependencies are accepted', async (t) => {
  const f = fixture(t);
  const muse = await f.role('muse');
  const duet = await f.role('duet');
  const dots = await f.role('dots');
  const pickle = await f.role('pickle');
  const foreign = await f.role('muse', other);
  let p = await f.save();
  for (const role of ['duet', 'muse', 'dots', 'pickle']) p = await f.authorize(p, role);
  const draft = step('draft', 'muse', [], ['date', 'place']);
  const plan = step('plan', 'duet');
  const review = step('review', 'dots', ['draft', 'plan'], ['capacity']);
  const report = step('report', 'pickle', ['review']);
  await f.denied(
    '/api/assign',
    f.mutation(p, {
      consent: true,
      steps: [
        { ...draft, needs: ['plan'] },
        { ...plan, needs: ['draft'] },
      ],
    }),
  );
  p = await f.assign(p, [draft, plan, review, report]);
  const read = (id) => ({ action: 'get', id: p.id, step_id: id });
  const museGet = await muse(read('draft'));
  assert.deepEqual(museGet.fields, { date: p.input.date, place: p.input.place });
  assert.doesNotMatch(JSON.stringify(museGet), /교육팀|3000000|현장 접수/);
  await pickle(read('draft'), true);
  await foreign(read('draft'), true);
  await dots(read('review'), true);
  const excerpt = '시민회관에서 진행합니다.';
  const text = '내부 메모. ' + excerpt;
  await muse(f.act(p, 'draft', 'submit', { text, reviewed: true }), true);
  assert.equal((await f.get(p)).version, p.version);
  await muse(f.act(p, 'draft', 'submit', { text }));
  p = await f.get(p);
  const find = (id) => p.steps.find((s) => s.id === id);
  assert.equal(find('draft').status, 'submitted');
  assert.equal(find('draft').result, text);
  assert.equal(find('review').status, 'waiting');
  await dots(read('review'), true);
  assert.doesNotMatch(JSON.stringify(await duet(read('plan'))), /내부 메모/);
  for (const [share, receivers] of [
    ['다른 문구', ['review']],
    [excerpt, ['report']],
    [excerpt, ['plan']],
  ]) {
    await f.denied('/api/step', f.act(p, 'draft', 'accept', { share, receivers }));
  }
  const adopt = f.act(p, 'draft', 'accept', { share: excerpt, receivers: ['review'] });
  await muse(adopt, true);
  await f.denied('/api/step', adopt, account(other));
  await f.denied('/api/step', { ...adopt, text: text + ' 한 글자 수정' });
  p = await f.api('/api/step', adopt);
  assert.equal(find('review').status, 'waiting');
  await dots(read('review'), true);
  await duet(f.act(p, 'plan', 'submit', { text: '계획 비공개 검토' }));
  p = await f.api('/api/step', f.act(await f.get(p), 'plan', 'accept'));
  assert.equal(find('review').status, 'ready');
  const info = await dots(read('review'));
  assert.deepEqual(info.fields, { capacity: 100 });
  assert.deepEqual(info.handoffs, [excerpt]);
  assert.doesNotMatch(JSON.stringify(info), /내부 메모|계획 비공개 검토/);
  await f.denied('/api/projects', f.mutation(p, { op: 'apply', input: education({ notice: excerpt }) }));
  for (const [id, actor] of [
    ['review', dots],
    ['report', pickle],
  ]) {
    await actor(f.act(p, id, 'submit', { text: '검토 완료' }));
    p = await f.api('/api/step', f.act(await f.get(p), id, 'accept'));
  }
  p = await f.update('projects', p, { op: 'apply', input: education({ notice: excerpt }) });
  assert.equal(p.input.notice, excerpt);
  assert.equal(p.steps.length, 4);
  assert.ok(p.steps.every((s) => s.status === 'done'));
  assert.equal(p.approval, null);
  const approved = await f.approve(await f.update('render', p));
  assert.equal((await f.update('finalize-set', approved, finalSet(approved))).status, 'final');
});

test('T28 · temporary issues wait five then fifteen minutes, resume on poll, then stop', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const f = fixture(t);
  const dots = await f.role('dots');
  let p = await f.assign(await f.authorize(await f.save(), 'dots'), [step('review', 'dots')]);
  const issue = () => dots(f.act(p, 'review', 'issue', { code: 'temporary', text: '일시 오류' }));
  for (const minutes of [5, 15]) {
    await issue();
    p = await f.get(p);
    assert.equal(p.steps[0].status, 'retry');
    const due = Date.parse(p.steps[0].retry_at);
    assert.ok(Math.abs(due - (now + minutes * 60000)) < 1000);
    now = due - 1000;
    await dots(f.act(p, 'review', 'next'), true);
    assert.equal((await f.get(p)).steps[0].status, 'retry');
    now = due + 1000;
    await dots(f.act(p, 'review', 'next'));
    p = await f.get(p);
    assert.equal(p.steps[0].status, 'ready');
  }
  await issue();
  p = await f.get(p);
  assert.equal(p.steps[0].status, 'hold');
  now += 60 * 60000;
  await dots(f.act(p, 'review', 'next'), true);
  assert.equal((await f.get(p)).steps[0].status, 'hold');
});

test('T30 · authorization and quota failures hold work without trying another agent', async (t) => {
  const f = fixture(t);
  const duet = await f.role('duet');
  const backup = await f.role('pickle');
  for (const code of ['auth', 'quota']) {
    const p = await f.assign(await f.authorize(await f.save(), 'duet'), [step('review', 'duet')]);
    await duet(f.act(p, 'review', 'issue', { code, text: '작업 중지' }));
    const held = await f.get(p);
    assert.equal(held.steps[0].status, 'hold');
    await duet(f.act(held, 'review', 'submit', { text: '임의 제출' }), true);
    assert.deepEqual((await backup({ action: 'list' })).steps, []);
  }
});

test('T17, T40 · reassignment loses prior handoffs and returning one task preserves its accepted sibling', async (t) => {
  const f = fixture(t);
  const duet = await f.role('duet');
  const dots = await f.role('dots');
  const pickle = await f.role('pickle');
  let p = await f.save();
  for (const role of ['duet', 'dots', 'pickle']) p = await f.authorize(p, role);
  const parallel = [step('plan', 'duet'), step('budget', 'duet', [], ['budget'])];
  const downstream = (role) => step('review', role, ['plan', 'budget']);
  p = await f.assign(p, [...parallel, downstream('dots')]);
  for (const { id } of parallel) {
    const text = id === 'plan' ? '검수자만 볼 일정' : '원 단위 예산 검토 완료';
    await duet(f.act(p, id, 'submit', { text }));
    p = await f.api(
      '/api/step',
      f.act(await f.get(p), id, 'accept', id === 'plan' ? { share: text, receivers: ['review'] } : {}),
    );
  }
  const get = { action: 'get', id: p.id, step_id: 'review' };
  assert.deepEqual((await dots(get)).handoffs, ['검수자만 볼 일정']);
  const changed = await f.assign(p, [...parallel, downstream('pickle')]);
  await dots(get, true);
  await dots(f.act(p, 'review', 'submit', { text: '이전 배정으로 제출' }), true);
  assert.deepEqual((await pickle(get)).handoffs, []);
  await pickle(f.act(changed, 'review', 'submit', { text: '자료 점검' }));
  p = await f.api('/api/step', f.act(await f.get(p), 'review', 'accept'));
  const returned = await f.api('/api/step', f.act(p, 'plan', 'return', { reason: '내용 변경' }));
  const byId = (project, id) => project.steps.find((s) => s.id === id);
  assert.equal(byId(returned, 'plan').status, 'ready');
  assert.equal(byId(returned, 'review').status, 'waiting');
  assert.ok(byId(returned, 'review').generation > byId(p, 'review').generation);
  assert.deepEqual(byId(returned, 'budget'), byId(p, 'budget'));
  await pickle(get, true);
  await duet({ ...f.act(p, 'plan', 'submit', { text: '구 버전' }), version: returned.version }, true);
});

test('T21 · an interrupted object write leaves no published partial set and the same request can resume', async (t) => {
  const f = fixture(t);
  const p = await f.save();
  const render = f.mutation(p);
  const saveObject = f.env.BUCKET.put;
  let writes = 0;
  f.env.BUCKET.put = async (...args) => {
    if (++writes === 2) throw Error('simulated storage interruption');
    return saveObject(...args);
  };
  const interrupted = await f.request('/api/render', render);
  assert.ok(interrupted.status >= 500);
  const current = await f.get(p);
  assert.equal(current.version, p.version);
  assert.deepEqual(current.artifacts, []);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_artifact').get().n, 0);
  f.env.BUCKET.put = saveObject;
  const result = await f.api('/api/render', render);
  assert.equal(result.artifacts.length, 4);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_artifact').get().n, 4);
  assert.equal(f.objects.size, 4);
});

test('T31 · disabling project writes preserves existing projects, downloads and ordinary jobs', async (t) => {
  const f = fixture(t);
  const job = await f.api('/api/jobs', {
    request_id: 'old-job-request',
    title: '기존 업무',
    source: '기존 입력',
    roles: ['duet'],
  });
  const p = await f.update('render', await f.save());
  f.env.IEUM_COMPOSE_DISABLED = '1';
  await f.denied('/api/projects', f.mutation(null, { op: 'save', input: education() }), undefined, 503);
  await f.denied('/api/approve', f.mutation(p, { decision: 'approve', digest: p.digest }), undefined, 503);
  assert.equal((await f.get(p)).version, p.version);
  const [artifact] = p.artifacts;
  const file = await f.request('/api/artifact', { id: p.id, artifact_id: artifact.artifact_id });
  assert.equal(file.status, 200);
  assert.equal(sha(Buffer.from(await file.arrayBuffer())), artifact.sha256);
  assert.deepEqual(
    (await f.api('/api/state')).jobs.map((j) => j.id),
    [job.id],
  );
  const next = await f.api('/api/jobs', {
    request_id: 'second-job-request',
    title: '일반 업무',
    source: '신규 입력',
    roles: ['dots'],
  });
  assert.notEqual(job.id, next.id);
  f.env.IEUM_COMPOSE_DISABLED = '0';
  assert.equal((await f.approve(p)).status, 'approved');
});

// Browser and Worker load these declarations from the same file. Only the
// size-limit tests substitute the generators to control exact byte counts.
function sharedCompose(makers = {}) {
  const code = readFileSync('shared/compose.js', 'utf8');
  return runInNewContext(code + '\n;({composeExample, checkCompose, composeBundle})', {
    crypto,
    Uint8Array,
    TextEncoder,
    ...makers,
  });
}

test('T22 · the education example recalculates the exact excess and clears it after a correction', () => {
  const { composeExample, checkCompose } = sharedCompose();
  const d = composeExample();
  const before = checkCompose(d);
  assert.equal(before.errors.length, 0, before.errors.join(' '));
  assert.equal(before.total, 3000000);
  assert.equal(before.balance, 0);
  assert.equal(before.excess, 0);
  assert.equal(before.perPerson, 30000);
  const books = d.items.find((x) => x.name === '교재비');
  assert.equal(books.quantity, 100);
  books.quantity++;
  const changed = checkCompose(d);
  assert.equal(changed.total, 3008000);
  assert.equal(changed.balance, -8000);
  assert.equal(changed.excess, 8000);
  assert.match(changed.errors.join(' '), /8,000원.*초과/);
  books.quantity--;
  assert.deepEqual(checkCompose(d), before);
});

test('T06, T24 · source, confirmation, calendar, time and explicit capacity must all agree before generation', () => {
  const { checkCompose } = sharedCompose();
  const d = education();
  assert.equal(checkCompose(d).errors.length, 0);
  for (const overrides of [
    { confirmed: { ...d.confirmed, date: false } },
    { sources: { ...d.sources, registration: '' } },
    { registration: '미정' },
    { date: '2027-02-29' },
    { time: '24:15' },
    { capacity: 100.5 },
    { notice: '모집 인원은 120명입니다.' },
    { notice: '교육 시작은 오후 3시입니다.' },
    { notice: '교육일은 2027년 3월 21일입니다.' },
    { items: [{ ...d.items[0], quantity: -1 }] },
    { items: [{ ...d.items[0], price: 0.5 }] },
    { formats: ['unknown'] },
  ])
    assert.ok(checkCompose({ ...d, ...overrides }).errors.length, JSON.stringify(overrides));
  assert.equal(
    checkCompose({
      ...d,
      notice: '접수 마감은 2027-03-18, 교육 시작은 오후 2시입니다. 정원 100명, 강사 2명.',
    }).errors.length,
    0,
  );
});

test('T19, T26 · synthetic byte boundaries reject an oversized original but keep originals for an oversized ZIP', async () => {
  const limit = 8 * 1024 * 1024;
  const small = () => new Uint8Array([1, 2, 3]);
  const makers = {
    makeDocx: small,
    makeXlsx: small,
    makeNoticePdf: small,
    makeZip: () => new Uint8Array(limit + 1),
  };
  const d = education();
  const files = await sharedCompose(makers).composeBundle(d, 2);
  assert.deepEqual(
    Array.from(files, (f) => f.format),
    d.formats,
  );
  for (const f of files) {
    assert.equal(f.sha256, sha(f.data));
    assert.equal(f.version, 2);
  }
  const exact = await sharedCompose({ ...makers, makeZip: () => new Uint8Array(limit) }).composeBundle(d);
  assert.equal(exact.at(-1).format, 'zip');
  assert.equal(exact.at(-1).size, limit);
  await assert.rejects(
    sharedCompose({ ...makers, makeDocx: () => new Uint8Array(limit + 1) }).composeBundle(d),
    /8 MiB/,
  );
});

test('T29 · identical input yields the same files on a direct path and with an approved manual review', async (t) => {
  const f = fixture(t);
  const direct = await f.update('render', await f.save());
  const dots = await f.role('dots');
  let p = await f.assign(await f.authorize(await f.save(), 'dots'), [
    step('review', 'dots', [], ['budget', 'items']),
  ]);
  const info = await dots({ action: 'get', id: p.id, step_id: 'review' });
  assert.equal(info.fields.budget, 3000000);
  assert.deepEqual(info.fields.items, education().items);
  await dots(f.act(p, 'review', 'submit', { text: '예산 일치' }));
  p = await f.api('/api/step', f.act(await f.get(p), 'review', 'accept'));
  const reviewed = await f.update('render', p);
  const content = (project) => project.artifacts.map(({ format, sha256 }) => ({ format, sha256 }));
  assert.deepEqual(content(reviewed), content(direct));
  assert.deepEqual(direct.steps, []);
  assert.equal(reviewed.steps[0].status, 'done');
});

test('T12, T15 · replacing a connector cannot revive access to an older assignment', async (t) => {
  const f = fixture(t);
  const first = await f.role('duet');
  const steps = [step('draft', 'duet')];
  let p = await f.assign(await f.authorize(await f.save(), 'duet'), steps);
  const read = { action: 'get', id: p.id, step_id: 'draft' };
  assert.deepEqual((await first(read)).fields, { place: '시민회관' });
  const replacement = await f.role('duet');
  assert.deepEqual((await replacement({ action: 'list' })).steps, []);
  await replacement(read, true);
  await replacement(f.act(p, 'draft', 'submit', { text: '이전 연결에 배정된 업무' }), true);
  const original = p.steps[0].generation;
  await f.denied('/api/assign', f.mutation(p, { steps, consent: true }), undefined, 409);
  p = await f.authorize(p, 'duet');
  await replacement(read, true);
  p = await f.assign(p, steps);
  assert.ok(p.steps[0].generation > original);
  assert.deepEqual((await replacement(read)).fields, { place: '시민회관' });
});

test('the account MCP step tool exposes only Dots work and cannot approve its own result', async (t) => {
  const f = fixture(t);
  const dots = f.client('dots', '/mcp', 'ieum_project_dots', account(owner));
  await f.client('dots', '/mcp', 'ieum_next_dots', account(owner))({});
  await f.role('duet');
  let p = await f.authorize(await f.authorize(await f.save(), 'dots'), 'duet');
  p = await f.assign(p, [step('check', 'dots'), step('draft', 'duet', [], ['registration'])]);
  const { steps } = await dots({ action: 'list' });
  assert.deepEqual(
    steps.map((s) => s.step_id),
    ['check'],
  );
  await dots({ action: 'get', id: p.id, step_id: 'draft' }, true);
  await dots(f.act(p, 'check', 'submit', { text: '검토 의견' }));
  p = await f.get(p);
  assert.equal(p.steps[0].status, 'submitted');
  await dots(f.act(p, 'check', 'accept'), true);
  assert.equal((await f.get(p)).steps[0].status, 'submitted');
});

test('T21 · a lost D1 reply after commit returns the already stored set without object deletion or duplication', async (t) => {
  const f = fixture(t);
  const p = await f.save();
  const render = f.mutation(p);
  const commit = f.env.DB.batch;
  let interrupted = false;
  f.env.DB.batch = (statements) => {
    commit(statements);
    interrupted = true;
    throw Error('simulated lost commit response');
  };
  const result = await f.api('/api/render', render);
  assert.ok(interrupted);
  f.env.DB.batch = commit;
  assert.equal(result.status, 'review');
  const retry = await f.api('/api/render', render);
  assert.equal(retry.version, p.version + 1);
  assert.deepEqual(retry.artifacts, result.artifacts);
  assert.equal(f.objects.size, 4);
  assert.equal(
    f.sql.prepare('SELECT COUNT(*) AS n FROM ieum_event WHERE request_id=?').get(render.request_id).n,
    1,
  );
  assert.equal((await f.approve(retry)).status, 'approved');
});

test('T14, T27 · only the owner can copy one verified original into an existing job, privately and once', async (t) => {
  const f = fixture(t);
  const pickle = await f.browser('pickle');
  const duet = await f.browser('duet');
  const create = (who = owner) =>
    f.api(
      '/api/jobs',
      { request_id: 'target-job', title: '교육 검토', source: '계획서 검토', roles: ['duet'] },
      account(who),
    );
  const target = await create();
  const foreign = await create(other);
  const approved = await f.approve(await f.update('render', await f.save()));
  const original = approved.artifacts.find((a) => a.format === 'docx');
  const zip = approved.artifacts.find((a) => a.format === 'zip');
  const copy = (p, file = original) =>
    f.mutation(p, {
      digest: p.digest,
      job_id: target.id,
      artifact_id: file.artifact_id,
      sha256: file.sha256,
      consent: true,
    });
  const route = '/api/projectcopy';
  await f.denied(route, copy(approved));
  const final = await f.update('finalize-set', approved, finalSet(approved));
  await f.denied(route, copy(final, zip));
  for (const override of [
    { job_id: foreign.id },
    { job_id: 9999 },
    { roles: ['duet'] },
    { consent: false },
    { sha256: zip.sha256 },
    { digest: sha('old') },
    { version: approved.version },
  ])
    await f.denied(route, { ...copy(final), ...override });
  await f.denied(route, copy(final), account(other));
  await f.denied('/role-api/projectcopy', copy(final), pickle);
  const list = { op: 'list', id: target.id };
  assert.deepEqual((await f.api('/api/files', list)).files, []);
  const request = copy(final);
  const { file } = await f.api(route, request);
  assert.equal(file.id, target.id);
  assert.equal(file.author, 'owner');
  assert.equal(file.kind, 'source');
  assert.equal(file.sha256, original.sha256);
  assert.deepEqual(file.roles, []);
  for (const retry of [request, copy(final)])
    assert.equal((await f.api(route, retry)).file.file_id, file.file_id);
  assert.equal((await f.api('/api/files', list)).files.length, 1);
  const read = { op: 'read', file_id: file.file_id };
  const bytes = Buffer.from((await f.api('/api/files', read)).data, 'base64');
  assert.equal(sha(bytes), original.sha256);
  for (const auth of [pickle, duet]) {
    assert.deepEqual((await f.api('/role-api/files', list, auth)).files, []);
    await f.denied('/role-api/files', read, auth);
    await f.denied('/role-api/files', { ...read, op: 'text' }, auth);
  }
  await f.api('/api/files', { ...read, op: 'share', roles: ['duet'] });
  assert.equal((await f.api('/role-api/files', read, duet)).file.sha256, original.sha256);
  await f.denied('/role-api/files', read, pickle);
  assert.equal((await f.get(final)).version, final.version);
  assert.equal((await f.api('/api/state')).jobs[0].final, null);
  await f.api('/api/result', { id: target.id, role: 'duet', text: '계획 검토 완료' });
  await f.api('/api/final', { id: target.id, text: '기존 업무의 최종 보고' });
  await f.denied(
    route,
    copy(
      final,
      final.artifacts.find((a) => a.format === 'xlsx'),
    ),
    undefined,
    409,
  );
  assert.equal((await f.api('/api/files', list)).files.length, 1);
});

async function workspace(fixture, credentials, actor = 'owner') {
  const nodes = new Map(),
    handlers = {},
    calls = [],
    downloads = [];
  function node(id) {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '',
        textContent: '',
        open: false,
        removeAttribute() {},
        addEventListener() {},
        focus() {},
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
        },
      });
    return nodes.get(id);
  }
  const owner = actor === 'owner';
  const src = await (await worker.fetch(new Request(origin + '/app.js'), {})).text();
  const ctx = {
    crypto,
    URLSearchParams,
    Uint8Array,
    TextEncoder,
    TextDecoder,
    Blob,
    URL,
    location: new URL((owner ? '/room' : '/agent') + '#compose', 'https://compose.example'),
    document: {
      querySelector: node,
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
      createElement: () => ({
        click() {
          downloads.push(this.download);
        },
        remove() {},
      }),
      body: { append() {} },
    },
    window: { addEventListener() {}, scrollTo() {} },
    history: { replaceState() {} },
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    fetch: async (path, opts) => {
      const body = opts.body ? JSON.parse(opts.body) : {};
      calls.push({ path, ...body });
      return fixture.request(path, opts.body ? body : undefined, credentials);
    },
  };
  await runInNewContext(src, ctx);
  const click = (value, id = '') => ctx.click({ dataset: { action: 'compose-op', value, id: String(id) } });
  const input = (cp, val) =>
    handlers.input({ target: { dataset: { cp }, value: String(val), checked: val === true } });
  const html = (id = '#root') => node(id).innerHTML;
  assert.match(html(), /문서 제작/);
  return { click, input, html, calls, downloads, node };
}

test('Owner -> role -> adopted result -> generation -> approval -> verification -> copy via local Worker', async (t) => {
  const f = fixture(t);
  const cookie = await f.browser('muse');
  const job = await f.api('/api/jobs', {
    request_id: 'public-smoke',
    title: '자료 검증',
    source: '이음 테스트',
    roles: ['duet'],
  });
  const ui = await workspace(f);
  const bot = await workspace(f, cookie, 'muse');
  const check = (ui) => assert.equal(ui.node('#composer .error').textContent, '');
  await ui.click('sample');
  await ui.click('save');
  check(ui);
  await ui.click('page', 'assign');
  ui.input('cap.muse.remaining', '2');
  ui.input('cap.muse.expires', '2099-12-28T09:00');
  ui.input('cap.muse.verified', true);
  await ui.click('capability', 'muse');
  check(ui);
  ui.input('choose.2', true);
  ui.input('scope.2.0', true);
  await ui.click('assign');
  await ui.click('confirm');
  check(ui);
  await bot.click('tasks');
  check(bot);
  await bot.click('task', 0);
  check(bot);
  assert.match(bot.html(), /시민 AI 교육/);
  assert.doesNotMatch(bot.html(), /시민회관/);
  bot.input('response', '들어오세요. 행사장에서 뵙겠습니다.');
  await bot.click('submit');
  await bot.click('confirm');
  check(bot);
  await ui.click('refresh');
  await ui.click('accept', 0);
  await ui.click('confirm');
  check(ui);
  await ui.click('insert', 0);
  await ui.click('confirm');
  await ui.click('save');
  await ui.click('confirm');
  check(ui);
  await ui.click('render');
  check(ui);
  await ui.click('approve');
  await ui.click('confirm');
  check(ui);
  for (let i = 0; i < 4; i++) ui.input('inspected.' + i, true);
  ui.input('report', '검수 완료');
  await ui.click('finalize');
  await ui.click('confirm');
  check(ui);
  await ui.click('copy-file', 2);
  ui.input('job', 'job-' + job.id);
  await ui.click('confirm');
  check(ui);
  assert.match(ui.html(), /자료실에 파일/);
  const files = (await f.api('/api/files', { id: job.id, op: 'list' })).files;
  assert.equal(files.length, 1);
  assert.deepEqual(files[0].roles, []);
});
