// ChatGPT Sites 설치본에서 쓰는 ChatGPT 전용 기능: 대화 안 현황판, 대화 파일 바로 올리기, 도구 표시 문구, 설정 안내.
// 규격: MCP Apps(2026-01-26), ChatGPT 파일 입력(openai/fileParams).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

const site = 'https://room.example';
const guide = JSON.parse(fs.readFileSync('shared/guide.json', 'utf8'));
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const job = { title: '행사 안내문', source: '비밀 원문 14시', request_id: 'r1', roles: ['muse', 'dots'] };

function setup(t, bindings = {}) {
  const sql = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql'))) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  for (const who of ['a', 'b'])
    sql.prepare(`INSERT INTO ieum_policy(owner,settings,revision,changed) VALUES(?,'{"job_maker":"pickle"}','maker',0)`).run(who);
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return { bind: (...args) => ({ first: () => st.get(...args), all: () => ({ results: st.all(...args) }), run: () => st.run(...args) }) };
    },
    batch: async (list) => list.map((st) => st.all()),
  };
  const objects = new Map();
  const BUCKET = {
    put: async (k, v) => (objects.set(k, Buffer.from(v)), { key: k }),
    get: async (k) => (objects.has(k) ? { size: objects.get(k).length, arrayBuffer: async () => Uint8Array.from(objects.get(k)).buffer } : null),
    delete: async (keys) => [keys].flat().forEach((k) => objects.delete(k)),
  };
  // 바깥 요청은 시험마다 정한 응답으로만 답한다.
  const calls = [];
  const original = globalThis.fetch;
  let reply = () => { throw Error('Unexpected external request'); };
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return reply(String(url)); };
  t.after(() => { globalThis.fetch = original; });
  const rpc = async (method, params, who = 'a') => {
    const r = await worker.fetch(new Request(site + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: site, ...(who ? { 'oai-authenticated-user-id': who } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }), { DB, BUCKET, ...bindings });
    return r.json();
  };
  const page = async (body, { who = 'a', origin = site, env = {} } = {}) => {
    const r = await worker.fetch(new Request(site + '/api/sitetools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, ...(who ? { 'oai-authenticated-user-id': who } : {}) },
      body: JSON.stringify(body),
    }), { DB, BUCKET, ...bindings, ...env });
    return { status: r.status, ...(await r.json()) };
  };
  const tool = async (name, args = {}, who = 'a') => {
    const { result } = await rpc('tools/call', { name, arguments: args }, who);
    return result;
  };
  const ok = async (name, args, who) => {
    const r = await tool(name, args, who);
    assert.ok(!r.isError, r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
  return { sql, objects, calls, rpc, page, tool, ok, answer: (fn) => { reply = fn; } };
}
const image = (url = 'https://files.oaiusercontent.com/file-1?sig=x', extra = {}) =>
  ({ download_url: url, file_id: 'file_1', mime_type: 'image/png', file_name: 'poster.png', ...extra });

test('도구 목록: 모든 도구에 우리말 이름과 진행 문구가 있고, 화면은 현황판에만, 파일 입력은 올리기 도구에만 붙는다', async (t) => {
  const { rpc } = setup(t);
  const { tools } = (await rpc('tools/list')).result;
  for (const x of tools) {
    assert.match(x.title || '', /[가-힣]/, x.name + ' title');
    for (const key of ['openai/toolInvocation/invoking', 'openai/toolInvocation/invoked']) {
      assert.match(x._meta?.[key] || '', /[가-힣]/, x.name + ' ' + key);
      assert.ok(x._meta[key].length <= 64, x.name + ' ' + key);
    }
  }
  assert.equal(new Set(tools.map((x) => x.title)).size, tools.length, '이름이 겹치지 않는다');
  assert.deepEqual(tools.filter((x) => x._meta.ui).map((x) => x.name), ['ieum_board']);
  const board = tools.find((x) => x.name === 'ieum_board');
  assert.equal(board.annotations.readOnlyHint, true);
  assert.ok(board.outputSchema.properties.jobs);
  assert.equal(board._meta['openai/outputTemplate'], board._meta.ui.resourceUri);
  const uploads = tools.filter((x) => x._meta['openai/fileParams']);
  assert.deepEqual(uploads.map((x) => x.name).sort(), ['ieum_upload', 'ieum_upload_dots']);
  for (const x of uploads) {
    assert.deepEqual(x._meta['openai/fileParams'], ['file']);
    const f = x.inputSchema.properties.file;
    assert.deepEqual(Object.keys(f.properties).sort(), ['download_url', 'file_id', 'file_name', 'mime_type']);
    assert.deepEqual(f.required, ['download_url', 'file_id']);
    assert.ok(x.inputSchema.required.includes('file'));
    assert.equal(x.annotations.readOnlyHint, false);
  }
});

test('연결 시작: 화면 지원을 알리고, 첫 512자 안에 현황판·올리기·닷츠 시작 도구를 적는다', async (t) => {
  const { rpc } = setup(t);
  const r = (await rpc('initialize', { protocolVersion: '2025-11-25' })).result;
  assert.ok(r.capabilities.resources);
  for (const name of ['ieum_board', 'ieum_upload', 'ieum_checkin_dots']) assert.ok(r.instructions.slice(0, 512).includes(name), name);
});

test('현황판 화면: 목록과 본문을 주고, 바깥 파일을 부르지 않으며 스크립트가 바르다', async (t) => {
  const { rpc } = setup(t);
  const [entry, ...rest] = (await rpc('resources/list')).result.resources;
  assert.equal(rest.length, 0);
  assert.equal(entry.mimeType, 'text/html;profile=mcp-app');
  const [page] = (await rpc('resources/read', { uri: entry.uri })).result.contents;
  assert.equal(page.uri, entry.uri);
  assert.equal(page.mimeType, 'text/html;profile=mcp-app');
  assert.equal(page._meta.ui.domain, site);
  assert.deepEqual(page._meta.ui.csp, { connectDomains: [], resourceDomains: [] });
  assert.match(page.text, /^<!doctype html>/i);
  assert.doesNotMatch(page.text, /(?:src|href)=["']?https?:|@import|innerHTML/i);
  for (const [, code] of page.text.matchAll(/<script>([\s\S]*?)<\/script>/g)) new vm.Script(code);
  assert.deepEqual((await rpc('resources/templates/list')).result, { resourceTemplates: [] });
  assert.equal((await rpc('resources/read', { uri: 'ui://ieum/none.html' })).error.code, -32002);
});

test('현황판: 진행 상태를 정해진 모양으로 주고 원문과 다른 계정 업무는 넣지 않는다', async (t) => {
  const { tool, ok, rpc } = setup(t);
  const { id } = await ok('ieum_create', job);
  const r = await tool('ieum_board');
  const out = r.structuredContent;
  assert.equal(out.room, site + '/room');
  assert.deepEqual(out.counts, { working: 1, ready: 0, review: 0, trouble: 0 });
  assert.deepEqual(out.jobs, [{ id, title: '행사 안내문', status: '진행 중', tone: 'working', waiting: ['뮤즈', '닷츠'] }]);
  assert.match(r.content[0].text, /행사 안내문/);
  assert.doesNotMatch(JSON.stringify(r), /비밀 원문/);
  const { outputSchema } = (await rpc('tools/list')).result.tools.find((x) => x.name === 'ieum_board');
  assert.deepEqual(Object.keys(out).sort(), Object.keys(outputSchema.properties).sort());
  assert.deepEqual((await tool('ieum_board', {}, 'b')).structuredContent.jobs, []);
  assert.equal((await tool('ieum_board', {}, null))?.isError, true);
  assert.equal((await tool('ieum_board', { id: 1 })).isError, true);
});

test('현황판: 끝난 업무는 빼고 여덟 건까지만 보여 준다', async (t) => {
  const { tool, ok, sql } = setup(t);
  for (let i = 0; i < 10; i++) await ok('ieum_create', { ...job, title: '업무 ' + i, request_id: 'n' + i });
  sql.prepare("UPDATE ieum_job SET final='끝',closed_at=1 WHERE id=(SELECT max(id) FROM ieum_job)").run();
  const { structuredContent: out } = await tool('ieum_board');
  assert.equal(out.jobs.length, 8);
  assert.equal(out.more, 1);
  assert.ok(!out.jobs.some((j) => j.title === '업무 9'));
});

test('파일 올리기: 소유자는 자료로, 닷츠는 결과로 저장하고 다시 불러도 한 번만 저장한다', async (t) => {
  const { ok, answer, calls, sql } = setup(t);
  const { id } = await ok('ieum_create', job);
  answer(() => new Response(png, { headers: { 'content-type': 'image/png' } }));
  const source = await ok('ieum_upload', { id, file: image(), roles: ['dots'] });
  assert.equal(source.file.kind, 'source');
  assert.equal(source.file.name, 'poster.png');
  assert.ok(source.file.roles.includes('dots'));
  const made = await ok('ieum_upload_dots', { id, file: image() });
  assert.equal(made.file.kind, 'result');
  assert.equal(made.file.author, 'dots');
  assert.equal(made.file.size, png.length);
  assert.match(made.next, /ieum_files_dots/);
  assert.equal((await ok('ieum_upload_dots', { id, file: image() })).file.file_id, made.file.file_id);
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_file').get().n, 2);
  assert.equal(calls.length, 2, '이미 저장한 파일은 다시 받지 않는다');
  assert.equal(calls[0].init.redirect, 'manual');
  assert.equal(calls[0].init.headers, undefined);
  await ok('ieum_files_dots', { op: 'submit', id, file_id: made.file.file_id });
  assert.ok(sql.prepare('SELECT dots FROM ieum_job WHERE id=?').get(id).dots);
});

test('파일 올리기: 이름이 없으면 형식에 맞는 이름을 붙이고, 경로 문자는 바꾼다', async (t) => {
  const { ok, answer } = setup(t);
  const { id } = await ok('ieum_create', job);
  answer(() => new Response(png));
  assert.match((await ok('ieum_upload_dots', { id, file: { download_url: 'https://files.oaiusercontent.com/x', file_id: 'f2', mime_type: 'image/png' } })).file.name, /\.png$/);
  assert.equal((await ok('ieum_upload_dots', { id, file: image(undefined, { file_id: 'f3', file_name: 'a/b:c.png' }) })).file.name, 'a_b_c.png');
  assert.equal((await ok('ieum_upload_dots', { id, name: '포스터.png', file: image(undefined, { file_id: 'f4' }) })).file.name, '포스터.png');
});

test('파일 올리기: ChatGPT 파일 주소만 받고, 다른 곳으로 넘기거나 잘못된 파일이면 저장하지 않는다', async (t) => {
  const { tool, ok, answer, calls, sql } = setup(t);
  const { id } = await ok('ieum_create', job);
  const bad = async (url, why) => {
    const r = await tool('ieum_upload_dots', { id, file: image(url) });
    assert.equal(r.isError, true, url);
    assert.match(r.content[0].text, why);
  };
  for (const url of ['http://files.oaiusercontent.com/a', 'https://evil.example/a', 'https://oaiusercontent.com.evil.example/a',
    'https://u:p@files.oaiusercontent.com/a', 'https://files.oaiusercontent.com:8443/a', 'https://127.0.0.1/a', 'not a url'])
    await bad(url, /ChatGPT/);
  assert.equal(calls.length, 0);
  answer(() => new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } }));
  await bad(undefined, /ChatGPT/);
  assert.equal(calls.length, 1);
  answer(() => new Response('gone', { status: 403 }));
  await bad(undefined, /다시/);
  answer(() => new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }));
  await bad(undefined, /그림|형식/);
  answer(() => new Response(png, { headers: { 'content-length': String(9 * 1024 * 1024) } }));
  await bad(undefined, /8MiB/);
  answer(() => new Response(new ReadableStream({ pull(c) { c.enqueue(new Uint8Array(1024 * 1024)); } })));
  await bad(undefined, /8MiB/);
  answer(() => { throw Error('secret-url network'); });
  const r = await tool('ieum_upload_dots', { id, file: image() });
  assert.equal(r.isError, true);
  assert.doesNotMatch(r.content[0].text, /secret|sig=/);
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_file').get().n, 0);
});

test('파일 올리기: 같은 ChatGPT 파일 서버 안에서 넘기는 것은 따라간다', async (t) => {
  const { ok, answer, calls } = setup(t);
  const { id } = await ok('ieum_create', job);
  answer((url) => url.startsWith('https://chatgpt.com/')
    ? new Response(null, { status: 302, headers: { location: 'https://sdmntpr.oaiusercontent.com/raw' } }) : new Response(png));
  assert.equal((await ok('ieum_upload_dots', { id, file: image('https://chatgpt.com/backend-api/files/1') })).file.size, png.length);
  assert.equal(calls.length, 2);
});

test('파일 올리기: 권한이 없는 업무면 파일을 받기 전에 멈춘다', async (t) => {
  const { tool, ok, answer, calls } = setup(t);
  const { id } = await ok('ieum_create', { ...job, roles: ['muse'] });
  answer(() => new Response(png));
  const denied = await tool('ieum_upload_dots', { id, file: image() });
  assert.equal(denied.isError, true);
  assert.doesNotMatch(denied.content[0].text, /등록되지 않은|저장소/);
  assert.equal((await tool('ieum_upload', { id, file: image() }, 'b')).isError, true);
  assert.equal((await tool('ieum_upload', { id, file: image(), extra: 1 })).isError, true);
  assert.equal((await tool('ieum_upload', { id, file: 'https://files.oaiusercontent.com/a' })).isError, true);
  assert.equal(calls.length, 0);
});

test('연결 안내: 알림 준비 여부와 사이트 예약 문구를 비밀값 없이 알려 준다', async (t) => {
  const off = await setup(t).ok('ieum_setup', {});
  assert.equal(off.chatgpt.events.ready, false);
  assert.match(off.chatgpt.events.setup, /IEUM_EVENTS_KEY/);
  assert.equal(off.chatgpt.schedule.text, guide.chatgptSite.schedule.text);
  assert.match(off.chatgpt.schedule.text, /ieum_cycle\(\{scheduled:true\}\)/);
  assert.match(off.chatgpt.schedule.text, /ieum_checkin_dots\(\{scheduled:true\}\)/);
  const key = 'ab'.repeat(32);
  const on = await setup(t, { IEUM_EVENTS_KEY: key }).ok('ieum_setup', { role: 'dots' });
  assert.equal(on.chatgpt.events.ready, true);
  assert.ok(!JSON.stringify(on).includes(key));
});

test('화면 도구: 플러그인과 같은 도구 가운데 업무 확인·처리에 필요한 것만 준다', async (t) => {
  const { page, rpc } = setup(t);
  const { status, tools } = await page({});
  assert.equal(status, 200);
  assert.deepEqual(tools.map((x) => x.name).sort(), ['ieum_board', 'ieum_checkin_dots', 'ieum_create', 'ieum_debate_dots', 'ieum_files_dots',
    'ieum_get', 'ieum_next_dots', 'ieum_project_dots', 'ieum_read_dots', 'ieum_submit_dots', 'ieum_thread_dots']);
  const same = new Map((await rpc('tools/list')).result.tools.map((x) => [x.name, x]));
  for (const x of tools) {
    assert.deepEqual(x.inputSchema, same.get(x.name).inputSchema, x.name);
    assert.match(x.title, /[가-힣]/);
    assert.equal(x.read, same.get(x.name).annotations.readOnlyHint, x.name);
  }
});

test('화면 도구: 업무를 맡기고 현황을 보고, 오류는 그대로 알려 준다', async (t) => {
  const { page, sql } = setup(t);
  const made = await page({ name: 'ieum_create', args: job });
  assert.equal(made.ok, true, made.text);
  assert.equal(sql.prepare('SELECT COUNT(*) n FROM ieum_job').get().n, 1);
  const board = await page({ name: 'ieum_board' });
  assert.match(board.text, /행사 안내문/);
  assert.doesNotMatch(board.text, /비밀 원문/);
  const wrong = await page({ name: 'ieum_get', args: { id: 999 } });
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /[가-힣]/);
  assert.doesNotMatch((await page({ name: 'ieum_board' }, { who: 'b' })).text, /행사 안내문/);
});

test('화면 도구: 소유자가 결정할 일과 다른 사이트의 요청, Sites가 아닌 설치에서는 막는다', async (t) => {
  const { page } = setup(t);
  for (const name of ['ieum_review', 'ieum_finalize', 'ieum_upload', 'ieum_cycle', 'toString', 7])
    assert.equal((await page({ name })).status, 400, String(name));
  assert.equal((await page({}, { origin: 'https://evil.example' })).status, 403);
  assert.notEqual((await page({}, { who: null })).status, 200);
  assert.notEqual((await page({}, { env: { IEUM_AUTH: 'passkey' } })).status, 200);
});
