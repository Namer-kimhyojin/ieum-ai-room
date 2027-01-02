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
  // 앞 판의 콘텐츠 시험: 새 판 표시(std.ed)를 떼어, 업데이트할 때 만들던 글이 앞 순서 그대로 끝나는지 본다.
  // 새 판을 보는 시험(content-flow.test.mjs)은 newContent(sql)로 이 표시를 남긴다.
  if (sql.prepare("SELECT 1 AS y FROM sqlite_master WHERE name='ieum_content'").get())
    sql.exec("CREATE TRIGGER test_old_content AFTER INSERT ON ieum_content BEGIN UPDATE ieum_content SET body=json_remove(body,'$.std.ed') WHERE id=new.id; END");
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

// 겹치는 순간을 만든다: 저장 문장(pattern)이 실행되기 바로 앞에 다른 일(work)을 한 번 끝까지 끼워 넣는다.
// 예) 듀엣이 글을 저장하기 직전에 내가 듀엣을 끔
function overlap(db, pattern, work) {
  const { prepare, batch } = db;
  // 한꺼번에 저장하는 문장들(batch) 가운데 하나여도, 끼워 넣은 일이 끝난 뒤에 모두 함께 실행한다.
  db.batch = async (list) => {
    if (!list.some((x) => x.done)) return batch(list);
    db.batch = batch;
    await Promise.all(list.map((x) => x.done));
    return batch(list.map((x) => (x.done ? x.real() : x)));
  };
  db.prepare = (query) => {
    if (!pattern.test(query.trim())) return prepare(query);
    db.prepare = prepare;
    const done = work();
    if (!done?.then) return prepare(query);
    const later = (name, args) => async () => {
      await done;
      return prepare(query).bind(...args)[name]();
    };
    return { bind: (...args) => ({ done, real: () => prepare(query).bind(...args), first: later('first', args), all: later('all', args), run: later('run', args) }) };
  };
}
// 겹칠 수 있는 자리를 모두 해 본다: act가 저장소에 보내는 명령(sql에 맞는 것) 하나하나의 바로 앞에 other를 끝까지 끼워 넣고,
// 그때마다 같은 처음 상태로 되돌린다. check에는 두 일의 결과(실패했으면 Error)를 준다. 끼워 넣어 본 자리 수를 돌려준다.
// 예) 고쳐 달라기 × 이음의 점검 → 어느 자리에 끼워도 내가 고친 글이 남는다
async function everyStep(f, act, other, check, sql = /ieum_(job|content|post|plan|debate|role_switch|deliverable)/) {
  const db = f.env.DB, tables = f.sql.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((x) => x.name);
  const rows = new Map(tables.map((name) => [name, f.sql.prepare(`SELECT * FROM "${name}"`).all()])), objects = new Map(f.objects);
  const restore = () => {
    f.sql.exec('BEGIN');
    for (const [name, list] of rows) {
      f.sql.exec(`DELETE FROM "${name}"`);
      for (const row of list) f.sql.prepare(`INSERT INTO "${name}" VALUES(${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
    }
    f.sql.exec('COMMIT');
    f.objects.clear();
    for (const [key, value] of objects) f.objects.set(key, value);
  };
  const settle = (work) => Promise.resolve().then(work).catch((e) => e);
  for (let nth = 1; ; nth++) {
    let count = 0, ran = null;
    const before = async (text) => {
      if (ran || !sql.test(text) || ++count < nth) return;
      f.env.DB = db;
      ran = { at: text.trim().replace(/\s+/g, ' ').slice(0, 90) };
      ran.other = await settle(other);
    };
    const wrap = (text, st) => ({ text, st, bind: (...args) => wrap(text, st.bind(...args)),
      ...Object.fromEntries(['first', 'all', 'run'].map((k) => [k, async (...args) => { await before(text); return st[k](...args); }])) });
    f.env.DB = { prepare: (text) => wrap(text, db.prepare(text)),
      batch: async (list) => { for (const x of list) await before(x.text ?? ''); return db.batch(list.map((x) => x.st ?? x)); } };
    const acted = await settle(act);
    f.env.DB = db;
    if (!ran) {
      restore();
      return nth - 1;
    }
    try {
      await check({ act: acted, other: ran.other, nth, at: ran.at });
    } catch (e) {
      e.message = nth + '번째 자리(' + ran.at + '): ' + e.message;
      throw e;
    }
    restore();
  }
}
// 그사이 담당이나 차례가 바뀐 저장은 모두 이 한 문장으로 거절한다.
const moved = '그사이 담당이나 차례가 바뀌었습니다. 다시 확인하세요.';

export { everyStep, overlap, moved, fixture, account, owner, other, education, permission, checkPackage, sha, origin, worker, pickleMakes };
// 새 판의 콘텐츠로 시험한다. ed 2: 업데이트할 때 만들던 앞 판(기획 → 글 → 검수 → 그림) · 3: 지금 판(주제와 사실 → 글과 그림 → 올리기)
export const newContent = (sql, ed = 3) => sql.exec('DROP TRIGGER IF EXISTS test_old_content' + (ed === 3 ? '' : `; CREATE TRIGGER test_old_content AFTER INSERT ON ieum_content BEGIN UPDATE ieum_content SET body=json_set(body,'$.std.ed',${ed}) WHERE id=new.id; END`));
