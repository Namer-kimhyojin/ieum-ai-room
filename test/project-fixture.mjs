// Exercise the hosted Worker in process without a live account, network or persistent files.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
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

function projectBucket(files) {
  // 이음이 스스로 만드는 알림 열쇠(system/)는 업무 파일 수에 넣지 않는다.
  const system = new Map();
  const objects = {
    of: (key) => (key.startsWith('system/') ? system : files),
    has: (key) => objects.of(key).has(key),
    get: (key) => objects.of(key).get(key),
    set: (key, value) => objects.of(key).set(key, value),
    delete: (key) => objects.of(key).delete(key),
  };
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

// 결과물 담당을 '피클이 직접'으로 둔다. 결과보고 문서 의뢰와 상관없는 흐름을 확인하는 시험에 쓴다.
const pickleMakes = (sql, ...owners) => {
  for (const who of owners)
    sql.prepare(`INSERT INTO ieum_policy(owner,settings,changed,revision) VALUES(?,'{"job_maker":"pickle"}',0,'maker')`).run(who);
};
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

export { fixture, account, owner, other, education, permission, checkPackage, sha, origin, worker, pickleMakes };
