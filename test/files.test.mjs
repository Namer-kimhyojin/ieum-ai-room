// Local Worker with a fresh SQLite database and a private in-memory object store per test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

globalThis.fetch = async () => {
  throw Error('Unexpected network request in a file test');
};
const { default: worker } = await import('../dist/server/index.js');
const origin = 'https://files.example';
const account = 'account-a';
const other = 'account-b';
const chunkBytes = 196608;
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const identity = (who) => ({ 'oai-authenticated-user-id': who });
const uploadSpec = (id, options = {}) => ({
  id,
  name: '자료.txt',
  size: 3,
  roles: [],
  kind: 'source',
  ...options,
});

function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const file of readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    sql.exec(readFileSync('drizzle/' + file, 'utf8'));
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
  const objects = new Map();
  const BUCKET = {
    async put(key, value, opts = {}) {
      if (opts.onlyIf?.etagDoesNotMatch === '*' && objects.has(key)) return null;
      const data = Buffer.from(value);
      objects.set(key, data);
      return { key, size: data.length, etag: sha(data) };
    },
    async get(key, opts = {}) {
      const data = objects.get(key);
      if (!data) return null;
      const { offset = 0, length = data.length } = opts.range || {};
      const bytes = data.subarray(offset, offset + length);
      return {
        key,
        size: data.length,
        etag: sha(data),
        text: async () => bytes.toString(),
        arrayBuffer: async () => Uint8Array.from(bytes).buffer,
      };
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
  };
  // IEUM_TEST_FILES=d1 runs the same suite on the D1 file store (binding FILES) instead of R2.
  let bindings = { DB, BUCKET };
  if (process.env.IEUM_TEST_FILES === 'd1') {
    const files = new DatabaseSync(':memory:');
    t.after(() => files.close());
    for (const file of readdirSync('drizzle-files').filter((f) => f.endsWith('.sql')).sort())
      files.exec(readFileSync('drizzle-files/' + file, 'utf8'));
    const FILES = {
      prepare(query) {
        const stmt = files.prepare(query);
        return {
          bind: (...args) => ({
            first: () => stmt.get(...args),
            all: () => ({ results: stmt.all(...args) }),
            run: () => stmt.run(...args),
          }),
        };
      },
    };
    bindings = { DB, FILES };
  }
  function request(path, data, credentials = {}) {
    const body = JSON.stringify(data);
    const headers = {
      Origin: origin,
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
      ...credentials,
    };
    return worker.fetch(new Request(origin + path, { method: 'POST', headers, body }), bindings);
  }
  async function api(path, data, credentials = identity(account), denied = false) {
    const response = await request(path, data, credentials);
    const body = await response.json();
    if (denied) {
      assert.ok(
        response.status >= 400 && response.status < 500,
        path + ' ' + data.op + ' ' + response.status,
      );
      return;
    }
    assert.equal(response.status, 200, path + ' ' + (data.op || '') + ' ' + (body.error || ''));
    return body;
  }
  function fileClient(path, credentials, toolName) {
    return async (op, params = {}, denied = false) => {
      const args = { ...params, op };
      if (!toolName) return api(path, args, credentials, denied);
      const message = {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name: toolName, arguments: args },
      };
      const { result } = await api(path, message, credentials);
      if (denied) {
        assert.equal(result.isError, true, toolName + ' ' + op + ' must be denied');
        assert.doesNotMatch(result.content[0].text, /저장소에 연결할 수 없습니다/);
        return;
      }
      assert.ok(!result.isError, toolName + ' ' + op + ' ' + (result.isError ? result.content[0].text : ''));
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    };
  }
  let serial = 0;
  async function job(roles = ['duet', 'muse', 'dots'], workflow = 'parallel', who = account) {
    return (
      await api(
        '/api/jobs',
        { request_id: 'fixture-' + ++serial, title: '행사 준비', source: '원문', roles, workflow },
        identity(who),
      )
    ).id;
  }
  async function roleClient(role, who = account) {
    const { key } = await api('/api/key', { role }, identity(who));
    return fileClient('/bridge', { Authorization: 'Bearer ' + key }, 'ieum_files');
  }
  // 한 비서의 키 하나로 파일 도구와 다른 도구를 함께 쓴다. 예) const duet = await agent('duet'); await duet.call('ieum_submit', { id, text })
  async function agent(role, who = account) {
    const { key } = await api('/api/key', { role }, identity(who));
    const credentials = { Authorization: 'Bearer ' + key };
    const call = async (name, args, denied = false) => {
      const { result } = await api('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, credentials);
      assert.equal(!!result.isError, denied, name + ' ' + result.content?.[0]?.text);
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    };
    return { files: fileClient('/bridge', credentials, 'ieum_files'), call };
  }
  async function browser(role) {
    const invite = await api('/api/invite', { role });
    const login = await request('/role-api/login', invite);
    assert.equal(login.status, 200);
    return fileClient('/role-api/files', { Cookie: login.headers.get('set-cookie').split(';')[0] });
  }
  return {
    sql,
    api,
    request,
    job,
    roleClient,
    agent,
    state: async () => (await worker.fetch(new Request(origin + '/api/state', { headers: identity(account) }), bindings)).json(),
    browser,
    owner: fileClient('/api/files', identity(account)),
    foreign: fileClient('/api/files', identity(other)),
    chat: fileClient('/mcp', identity(account), 'ieum_files'),
    dots: fileClient('/mcp', identity(account), 'ieum_files_dots'),
  };
}

async function upload(actor, id, body, params = {}) {
  const bytes = Buffer.from(body);
  const spec = uploadSpec(id, { size: bytes.length, ...params });
  const { upload_id, chunk_size } = await actor('begin', spec);
  assert.ok(upload_id);
  assert.equal(chunk_size, chunkBytes);
  for (let offset = 0, index = 0; offset < bytes.length; offset += chunk_size, index++) {
    const data = bytes.subarray(offset, offset + chunk_size).toString('base64');
    await actor('chunk', { upload_id, index, data });
  }
  const { file } = await actor('finish', { upload_id });
  assert.ok(Number.isInteger(file.file_id));
  assert.equal(file.id, id);
  assert.equal(file.size, bytes.length);
  assert.equal(file.sha256, sha(bytes));
  assert.equal(file.name, spec.name);
  return file;
}

async function download(actor, file_id) {
  const blocks = [];
  let offset = 0;
  do {
    const response = await actor('read', { file_id, offset });
    assert.equal(response.file.file_id, file_id);
    const bytes = Buffer.from(response.data, 'base64');
    assert.ok(bytes.length > 0);
    blocks.push(bytes);
    if (response.next_offset !== null) assert.equal(response.next_offset, offset + bytes.length);
    offset = response.next_offset;
  } while (offset !== null);
  return Buffer.concat(blocks);
}

test('owner privacy, explicit per-file recipients and revocation cover list, bytes and extracted text', async (t) => {
  const { job, roleClient, owner, chat, dots, foreign, request } = fixture(t);
  const id = await job();
  const pickle = await roleClient('pickle'),
    duet = await roleClient('duet');
  const crossAccount = await roleClient('duet', other);
  const source = '행사명,일시\n신입 교육,14시';
  const file = await upload(owner, id, source, { name: '교육 일정.csv', roles: ['duet'] });
  const ref = { file_id: file.file_id };
  assert.equal(file.author, 'owner');
  assert.equal(file.version, 1);
  assert.equal(file.has_text, true);
  assert.equal((await request('/api/files', { op: 'list', id })).status, 401);
  assert.equal(
    (
      await request(
        '/api/files',
        { op: 'list', id },
        { ...identity(account), Origin: 'https://other.example' },
      )
    ).status,
    403,
  );
  for (const user of [foreign, crossAccount]) await user('list', { id }, true);
  for (const user of [pickle, dots]) assert.deepEqual((await user('list', { id })).files, []);
  for (const user of [pickle, dots, foreign, crossAccount]) {
    await user('read', ref, true);
    await user('text', ref, true);
    await user('share', { ...ref, roles: ['pickle'] }, true);
  }
  assert.equal((await duet('text', ref)).text.trim(), source);
  assert.deepEqual(await download(chat, file.file_id), Buffer.from(source));
  await duet('share', { ...ref, roles: ['dots'] }, true);
  await owner('share', { ...ref, roles: ['dots', 'pickle'] });
  assert.equal((await dots('text', ref)).text.trim(), source);
  assert.deepEqual(await download(pickle, file.file_id), Buffer.from(source));
  assert.deepEqual((await duet('list', { id })).files, []);
  await duet('read', ref, true);
  await owner('share', { ...ref, roles: [] });
  await dots('text', ref, true);
  await pickle('read', ref, true);
});

test('a role browser, dedicated MCP and account Dots exchange original image and multi-chunk result', async (t) => {
  const { job, roleClient, browser, owner, dots, api } = fixture(t);
  const id = await job(['duet', 'dots']);
  const lead = await browser('pickle'),
    duet = await roleClient('duet');
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const image = await upload(lead, id, png, { name: '원본.png', roles: ['duet'] });
  assert.equal(image.mime, 'image/png');
  assert.equal(image.author, 'pickle');
  assert.deepEqual(await download(duet, image.file_id), png);
  // 비서가 올린 자료는 받는 사람으로 고르지 않은 담당도 읽는다. 이 업무를 맡지 않은 비서는 못 읽는다.
  assert.deepEqual(await download(dots, image.file_id), png);
  await (await roleClient('muse'))('read', { file_id: image.file_id }, true);
  const report = Buffer.alloc(chunkBytes * 2 + 23, 65);
  const plan = await upload(duet, id, report, {
    name: '준비 사항.txt',
    kind: 'result',
    roles: ['dots', 'pickle'],
  });
  assert.equal(plan.author, 'duet');
  assert.equal(plan.kind, 'result');
  assert.deepEqual(await download(dots, plan.file_id), report);
  assert.deepEqual(await download(owner, plan.file_id), report);
  assert.deepEqual(await download(lead, plan.file_id), report);
  const review = await upload(dots, id, '검산 완료', { name: '검토.txt', kind: 'result', roles: ['pickle'] });
  assert.equal(review.author, 'dots');
  assert.equal((await lead('text', { file_id: review.file_id })).text.trim(), '검산 완료');
  assert.equal((await duet('text', { file_id: review.file_id })).text.trim(), '검산 완료');
  await dots('begin', uploadSpec(id, { kind: 'final' }), true);
  await duet('begin', uploadSpec(id, { kind: 'source' }), true);
  await dots('share', { file_id: review.file_id, roles: ['duet'] }, true);
  await api('/api/result', { id, role: 'duet', text: '기획 첨부 #' + plan.file_id });
  await api('/api/result', { id, role: 'dots', text: '검토 첨부 #' + review.file_id });
  const final = await upload(lead, id, '종합 보고', { name: '최종.md', kind: 'final' });
  assert.equal(final.kind, 'final');
  await api('/api/final', { id, text: '최종 보고 #' + final.file_id });
  assert.equal((await lead('list', { id })).can_upload, false);
  await owner('begin', uploadSpec(id), true);
  assert.equal((await owner('text', { file_id: final.file_id })).text.trim(), '종합 보고');
});

test('partial uploads stay private, enforce the expected bytes and uploader, and finish only once', async (t) => {
  const { job, owner, foreign, roleClient } = fixture(t);
  const id = await job(['duet']);
  const duet = await roleClient('duet');
  const { upload_id } = await owner('begin', uploadSpec(id, { roles: ['duet'] }));
  const chunk = { upload_id, index: 0, data: Buffer.from('abc').toString('base64') };
  for (const editor of [duet, foreign]) {
    await editor('chunk', chunk, true);
    await editor('finish', { upload_id }, true);
  }
  for (const bad of [{ index: -1 }, { index: 1 }, { data: '???' }, { data: 'YQ==' }])
    await owner('chunk', { ...chunk, ...bad }, true);
  await owner('finish', { upload_id }, true);
  assert.deepEqual((await duet('list', { id })).files, []);
  await owner('chunk', chunk);
  assert.deepEqual((await duet('list', { id })).files, []);
  const { file } = await owner('finish', { upload_id });
  const again = await owner('finish', { upload_id });
  assert.equal(again.file.file_id, file.file_id);
  assert.equal((await owner('list', { id })).files.length, 1);
  assert.deepEqual(await download(duet, file.file_id), Buffer.from('abc'));
});

test('revision chains keep old bytes and separate ACLs, with author and job checks', async (t) => {
  const { job, owner, roleClient, dots } = fixture(t);
  const id = await job(),
    otherId = await job();
  const duet = await roleClient('duet'),
    muse = await roleClient('muse');
  const first = await upload(duet, id, '초판', { kind: 'result', roles: ['dots', 'pickle'] });
  const previous_id = first.file_id;
  const params = { kind: 'result', roles: ['pickle'], previous_id };
  await duet('begin', uploadSpec(id, { ...params, roles: ['muse'] }), true);
  await dots('begin', uploadSpec(id, params), true);
  await owner('begin', uploadSpec(otherId, params), true);
  await owner('begin', uploadSpec(id, { ...params, kind: 'source' }), true);
  const second = await upload(duet, id, '개정판', params);
  assert.equal(second.previous_id, previous_id);
  assert.equal(second.version, 2);
  assert.equal((await dots('text', { file_id: previous_id })).text.trim(), '초판');
  assert.equal((await dots('text', { file_id: second.file_id })).text.trim(), '개정판', '알릴 사람이 아니어도 같은 업무의 담당은 읽는다');
  assert.equal((await owner('text', { file_id: second.file_id })).text.trim(), '개정판');
  await owner('share', { file_id: second.file_id, roles: ['muse'] });
  assert.equal((await muse('text', { file_id: second.file_id })).text.trim(), '개정판');
  assert.equal((await muse('text', { file_id: previous_id })).text.trim(), '초판');
});

test('sequential recipients need their current step, and Muse needs approval for every attachment', async (t) => {
  const { job, roleClient, owner, dots, api } = fixture(t);
  const id = await job(['duet', 'muse', 'dots'], 'sequential');
  const duet = await roleClient('duet'),
    muse = await roleClient('muse');
  const original = await upload(owner, id, '배정 자료', { roles: ['duet', 'muse', 'dots'] });
  const ref = { file_id: original.file_id };
  assert.equal((await duet('text', ref)).text.trim(), '배정 자료');
  await muse('read', ref, true);
  await dots('read', ref, true);
  await api('/api/result', { id, version: 1, role: 'duet', text: '기획', handoff: '공유 자료' });
  await duet('begin', uploadSpec(id, { kind: 'result' }), true);
  assert.equal((await muse('text', ref)).text.trim(), '배정 자료');
  const params = { kind: 'result', roles: ['dots', 'pickle'] };
  const draft = await upload(muse, id, '승인된 문안', params);
  await muse('begin', uploadSpec(id, { ...params, previous_id: draft.file_id }));
  await dots('read', { file_id: draft.file_id }, true);
  await api('/api/result', {
    id,
    version: 2,
    role: 'muse',
    text: '승인된 문안',
    handoff: '문안',
    reviewed: true,
  });
  assert.equal((await dots('text', { file_id: draft.file_id })).text.trim(), '승인된 문안');
  assert.equal((await duet('text', { file_id: draft.file_id })).text.trim(), '승인된 문안', '앞 단계 담당도 뒤 담당의 자료를 읽는다');
});

test('unsupported types, out-of-range sizes, unsafe names and unassigned recipients are refused', async (t) => {
  const { job, owner, roleClient, dots } = fixture(t);
  const id = await job(['duet']);
  const unassigned = await roleClient('muse');
  await unassigned('list', { id }, true);
  await dots('list', { id }, true);
  for (const invalid of [
    { name: '../file.txt' },
    { name: 'path\\file.md' },
    { name: 'binary.exe' },
    { name: 'bad.svg' },
    { name: '가'.repeat(161) + '.md' },
    { size: 8 * 1024 * 1024 + 1 },
    { size: -1 },
    { size: 3.5 },
    { roles: ['dots'] },
    { roles: ['owner'] },
    { kind: 'unknown' },
  ])
    await owner('begin', uploadSpec(id, invalid), true);
  assert.deepEqual((await owner('list', { id })).files, []);
});

test('only the owner can register an approved Google Drive URL, with its own access list', async (t) => {
  const { job, owner, roleClient, dots } = fixture(t);
  const id = await job();
  const lead = await roleClient('pickle');
  const params = {
    id,
    name: '교육 계획',
    roles: ['dots'],
    drive_url: 'https://drive.google.com/file/d/1aBcDeFgHiJkLmNoPqRsTuVwXyZ123456/view',
  };
  await lead('link', params, true);
  await dots('link', params, true);
  for (const url of [
    'https://drive.google.com.other.example/file/d/example/view',
    'https://drive.google.com@other.example/file/d/example/view',
    'http://drive.google.com/file/d/example/view',
    'https://example.invalid/private',
  ])
    await owner('link', { ...params, drive_url: url }, true);
  const { file } = await owner('link', params);
  assert.equal(file.drive_url, params.drive_url);
  assert.deepEqual((await lead('list', { id })).files, []);
  const listed = (await dots('list', { id })).files;
  assert.equal(listed.length, 1);
  assert.equal(listed[0].drive_url, params.drive_url);
  await owner('share', { file_id: file.file_id, roles: [] });
  assert.deepEqual((await dots('list', { id })).files, []);
});

test('file submission binds the result to its own task, author and exact revision, then closes with Pickle’s file', async (t) => {
  const { job, roleClient, dots, sql } = fixture(t);
  const id = await job(['duet', 'dots']);
  const secondId = await job(['duet', 'dots']);
  const lead = await roleClient('pickle'),
    duet = await roleClient('duet');
  const state = () =>
    sql.prepare('SELECT duet_file,dots_file,final_file,duet,dots,final FROM ieum_job WHERE id=?').get(id);
  const plan = await upload(duet, id, '계획서', { kind: 'result', roles: ['dots', 'pickle'] });
  const changed = await upload(duet, id, '개정 계획서', {
    kind: 'result',
    roles: ['dots', 'pickle'],
    previous_id: plan.file_id,
  });
  const input = await upload(lead, id, '원본', { roles: ['duet', 'dots'] });
  const spec = { id, file_id: changed.file_id, text: '실행 계획을 첨부합니다.' };
  assert.equal(state().duet_file, null);
  assert.equal(state().duet, null);
  await dots('submit', spec, true);
  await duet('submit', { ...spec, id: secondId }, true);
  await lead('submit', { id, file_id: input.file_id }, true);
  assert.equal(state().duet, null);
  await duet('submit', spec);
  assert.equal(state().duet_file, changed.file_id);
  assert.ok(state().duet.includes(spec.text));
  await duet('submit', { ...spec, file_id: plan.file_id }, true);
  assert.equal(state().duet_file, changed.file_id);
  const checks = await upload(dots, id, '점검표', { kind: 'result', roles: ['pickle'] });
  await dots('submit', { id, file_id: checks.file_id });
  assert.ok(state().dots);
  assert.equal(state().dots_file, checks.file_id);
  assert.equal(state().final, null);
  const report = await upload(lead, id, '요약', { kind: 'final' });
  await lead('submit', { id, file_id: report.file_id, text: '최종본' });
  assert.equal(state().final_file, report.file_id);
  assert.ok(state().final.includes('최종본'));
  assert.equal((await lead('list', { id })).can_upload, false);
});

test('file submission applies current workflow version, approval, handoff and return rules', async (t) => {
  const { job, roleClient, dots, api, sql } = fixture(t);
  const id = await job(['muse', 'dots'], 'sequential');
  const muse = await roleClient('muse');
  const draft = await upload(muse, id, '승인된 초안', {
    kind: 'result',
    roles: ['pickle', 'dots'],
  });
  const spec = {
    id,
    file_id: draft.file_id,
    text: '승인된 초안',
    handoff: '초안',
    version: 1,
  };
  const state = () => sql.prepare('SELECT muse_file,muse,flow FROM ieum_job WHERE id=?').get(id);
  for (const invalid of [{ version: 2 }, { handoff: '미승인 문구' }])
    await muse('submit', { ...spec, ...invalid }, true);
  assert.equal(state().muse_file, null);
  await muse('submit', spec);
  assert.equal(state().muse_file, draft.file_id);
  assert.equal(JSON.parse(state().flow).active, 'dots');
  assert.equal((await dots('text', { file_id: draft.file_id })).text.trim(), '승인된 초안');
  await api('/api/flow', { id, version: 2, action: 'return', target: 'muse', reason: '내용 변경' });
  assert.equal(state().muse, null);
  assert.equal(state().muse_file, null);
  await muse('submit', spec, true);
  await dots('read', { file_id: draft.file_id }, true);
});

test('direct text creation preserves Korean UTF-8, supports limited reads and opens the file to the other assigned roles', async (t) => {
  const { job, roleClient, dots, owner } = fixture(t);
  const id = await job(['duet', 'muse', 'dots']);
  const duet = await roleClient('duet'),
    muse = await roleClient('muse');
  const text = '항목,금액\n재료비,32000';
  const write = { id, name: '확인표.csv', kind: 'result', roles: ['pickle'], text };
  assert.equal((await muse('write', write)).file.author,'muse');
  const { file } = await duet('write', write);
  assert.equal(file.author, 'duet');
  assert.equal(file.size, Buffer.byteLength(text));
  const ref = { file_id: file.file_id };
  const part = await owner('read', { ...ref, offset: 4, limit: 5 });
  assert.equal(part.next_offset, 9);
  assert.deepEqual(Buffer.from(part.data, 'base64'), Buffer.from(text).subarray(4, 9));
  await owner('read', { ...ref, offset: -1 }, true);
  assert.equal((await dots('text', ref)).text.trim(), text);
  assert.equal((await owner('text', ref)).text.trim(), text);
});

test('a conflicting retry or wrong checksum cannot replace a chunk or publish an incomplete file', async (t) => {
  const { job, owner } = fixture(t);
  const id = await job(['duet']);
  const original = Buffer.from('abc');
  const { upload_id } = await owner('begin', uploadSpec(id, { sha256: sha(Buffer.from('xyz')) }));
  const first = { upload_id, index: 0, data: original.toString('base64') };
  await owner('chunk', first);
  await owner('chunk', first);
  await owner('chunk', { ...first, data: Buffer.from('xyz').toString('base64') }, true);
  await owner('finish', { upload_id }, true);
  assert.deepEqual((await owner('list', { id })).files, []);
});

test('started uploads cannot finish after the sender loses their workflow step', async (t) => {
  const { job, roleClient, owner, api } = fixture(t);
  const id = await job(['duet', 'dots'], 'sequential');
  const duet = await roleClient('duet');
  const { upload_id } = await duet('begin', uploadSpec(id, { kind: 'result', roles: ['dots'] }));
  await duet('chunk', { upload_id, index: 0, data: Buffer.from('abc').toString('base64') });
  await api('/api/result', { id, role: 'duet', version: 1, text: '기획서', handoff: '검토 자료' });
  await duet('finish', { upload_id }, true);
  await api('/api/flow', { id, version: 2, action: 'return', target: 'duet', reason: '다시 작성' });
  await duet('finish', { upload_id }, true);
  assert.deepEqual((await owner('list', { id })).files, []);
});

test('8 MiB binary transfer round-trips 43 chunks without exposing bytes to an unassigned role', async (t) => {
  const { job, roleClient, dots } = fixture(t);
  const id = await job(['duet', 'dots']);
  const duet = await roleClient('duet'),
    pickle = await roleClient('pickle');
  const bytes = Buffer.allocUnsafe(8 * 1024 * 1024);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i + Math.floor(i / chunkBytes)) % 251;
  const file = await upload(duet, id, bytes, { name: '원본 묶음.zip', kind: 'result', roles: ['dots'] });
  assert.equal(Math.ceil(file.size / chunkBytes), 43);
  assert.deepEqual(await download(dots, file.file_id), bytes);
  assert.equal((await pickle('read', { file_id: file.file_id, offset: 0, limit: 16 })).next_offset, 16, '피클은 담당이 올린 자료를 언제나 읽는다');
  await (await roleClient('muse'))('read', { file_id: file.file_id }, true);
});

test('MCP write supports 60,000 Korean characters and rejects longer text without a second file', async (t) => {
  const { job, roleClient, dots } = fixture(t);
  const id = await job(['duet', 'dots']);
  const duet = await roleClient('duet');
  const text = '기획안'.repeat(20000);
  const args = { id, name: '기획안.md', kind: 'result', roles: ['dots'], text };
  const { file } = await duet('write', args);
  assert.equal(file.size, 180000);
  assert.equal((await download(dots, file.file_id)).toString(), text);
  await duet('write', { ...args, text: text + '끝' }, true);
  assert.equal((await dots('list', { id })).files.length, 1);
});

test('MCP returns an actual image block only for an allowed raster image', async (t) => {
  const { api, job, owner } = fixture(t);
  const id = await job(['dots']);
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const f = await upload(owner, id, Buffer.from(data, 'base64'), { name: '작은.png', roles: ['dots'] });
  const call = async (file_id) =>
    (
      await api('/mcp', {
        id: 1,
        method: 'tools/call',
        jsonrpc: '2.0',
        params: { name: 'ieum_files_dots', arguments: { op: 'image', file_id } },
      })
    ).result;
  const r = await call(f.file_id);
  assert.deepEqual(r.content[1], { type: 'image', mimeType: 'image/png', data });
  assert.doesNotMatch(r.content[0].text, /iVBORw/);
  await owner('share', { file_id: f.file_id, roles: [] });
  assert.equal((await call(f.file_id)).isError, true);
  const wrong = await upload(owner, id, 'plain text', { name: 'wrong.jpg', roles: ['dots'] });
  assert.equal((await call(wrong.file_id)).isError, true);
});

// ── 공동 자료실을 참여 비서 모두가 보기 · 긴 답변은 자료실에, 방에는 요약 ──
const longAnswer = (who) => '### 요약\n' + who + '의 핵심 두 줄입니다.\n- 비용은 32,000원\n\n### 본문\n' + '자세한 근거와 계산 과정을 적습니다. '.repeat(60).trim();
const answers = (list) => list.filter((f) => / 답변\.md$/.test(f.name)).map((f) => [f.name, f.author, f.kind, f.version, f.roles]);

test('공동 자료실 · 비서가 올린 자료는 받는 사람으로 고르지 않아도 그 업무의 비서 모두가 읽는다', async (t) => {
  const f = fixture(t);
  const id = await f.job(['duet', 'muse', 'dots']), alone = await f.job(['duet']);
  const duet = await f.agent('duet'), muse = await f.agent('muse');
  const { file } = await duet.files('write', { id, name: '듀엣 조사.md', kind: 'result', roles: ['pickle'], text: '조사한 내용' });
  assert.deepEqual(file.roles, ['pickle'], '알릴 사람은 고른 그대로다');
  const ref = { file_id: file.file_id };
  assert.equal((await muse.files('text', ref)).text.trim(), '조사한 내용');
  assert.equal((await f.dots('text', ref)).text.trim(), '조사한 내용');
  assert.deepEqual((await muse.files('list', { id })).files.map((x) => x.file_id), [file.file_id]);
  // 알림은 고른 사람에게만 간다. 읽을 수 있다고 모두를 깨우지 않는다.
  await f.state();
  assert.deepEqual(f.sql.prepare("SELECT role FROM ieum_attention WHERE kind='file' ORDER BY role").all().map((r) => r.role), ['pickle']);
  // 그 업무를 맡지 않은 비서는 못 본다
  const lone = await duet.files('write', { id: alone, name: '혼자.md', kind: 'result', roles: [], text: '혼자 쓴 글' });
  await muse.files('text', { file_id: lone.file.file_id }, true);
  await f.dots('text', { file_id: lone.file.file_id }, true);
  // 내가(관리자가) 올린 자료는 지금처럼 고른 비서만 본다
  const mine = await upload(f.owner, id, '내 자료', { roles: ['duet'] });
  assert.equal((await duet.files('text', { file_id: mine.file_id })).text.trim(), '내 자료');
  await muse.files('text', { file_id: mine.file_id }, true);
});

test('답변 자료 · 긴 결과는 공동 자료실에 ‘비서 답변.md’로 남고, 짧은 결과와 같은 글 다시 보내기는 파일을 늘리지 않는다', async (t) => {
  const f = fixture(t);
  const id = await f.job(['duet', 'muse', 'dots']);
  const duet = await f.agent('duet'), muse = await f.agent('muse');
  const text = longAnswer('듀엣');
  assert.equal((await duet.call('ieum_submit', { id, text })).ok, true);
  const { files } = await f.owner('list', { id });
  assert.deepEqual(answers(files), [['듀엣 답변.md', 'duet', 'result', 1, []]]);
  const ref = { file_id: files[0].file_id };
  assert.equal((await f.owner('text', ref)).text, text);
  assert.equal((await muse.files('text', ref)).text, text, '다른 담당도 읽는다');
  // 방에 저장된 결과와 파일 제출 칸은 그대로다
  const row = { ...f.sql.prepare('SELECT duet,duet_file FROM ieum_job WHERE id=?').get(id) };
  assert.deepEqual(row, { duet: text, duet_file: null });
  // 화면에는 그 파일 번호가 함께 온다
  const { jobs } = await f.state();
  assert.deepEqual(jobs.find((j) => j.id === id).answers, { duet: ref.file_id });
  // 같은 글을 다시 보내면 성공이고 파일은 하나다
  assert.equal((await duet.call('ieum_submit', { id, text })).ok, true);
  assert.equal(answers((await f.owner('list', { id })).files).length, 1);
  // 짧은 결과는 방에만 남는다
  await muse.call('ieum_submit', { id, text: '짧은 답입니다.' });
  assert.equal(answers((await f.owner('list', { id })).files).length, 1);
  assert.deepEqual(f.sql.prepare("SELECT role FROM ieum_attention WHERE kind='file'").all(), [], '답변 자료로는 아무도 깨우지 않는다');
});

test('답변 자료 · 되돌려 받아 다시 낸 답은 같은 이름의 새 판으로 쌓인다', async (t) => {
  const f = fixture(t);
  const id = await f.job(['duet', 'muse'], 'sequential');
  const duet = await f.agent('duet'), muse = await f.agent('muse');
  const flow = async () => (await f.state()).jobs.find((j) => j.id === id).flow;
  await duet.call('ieum_submit', { id, version: (await flow()).version, text: longAnswer('듀엣 1판'), handoff: '1판 인계' });
  await muse.call('ieum_submit', { id, version: (await flow()).version, action: 'return', target: 'duet', text: '출처를 더 적어 주세요' });
  await duet.call('ieum_submit', { id, version: (await flow()).version, text: longAnswer('듀엣 2판'), handoff: '2판 인계' });
  const list = (await f.owner('list', { id })).files.filter((x) => x.name === '듀엣 답변.md').sort((a, b) => a.version - b.version);
  assert.deepEqual(list.map((x) => [x.version, x.previous_id]), [[1, null], [2, list[0].file_id]]);
  assert.match((await muse.files('text', { file_id: list[1].file_id })).text, /듀엣 2판/);
});
