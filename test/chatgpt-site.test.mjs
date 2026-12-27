// ChatGPT Sites 설치본에서 쓰는 ChatGPT 전용 기능: 대화 안 현황판, 대화 파일 바로 올리기, 도구 표시 문구, 설정 안내.
// 규격: MCP Apps(2026-01-26), ChatGPT 파일 입력(openai/fileParams).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../dist/server/index.js';

const site = 'https://room.example';
// 승인 주소는 만들 때 정한 주소로 온 요청에만 답한다.
const built = 'https://ieum.example.invalid';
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
    // R2처럼 '없을 때만 쓰기'를 지킨다.
    put: async (k, v, o) => (o?.onlyIf?.etagDoesNotMatch === '*' && objects.has(k) ? null : (objects.set(k, Buffer.from(v)), { key: k })),
    get: async (k) => (objects.has(k) ? { size: objects.get(k).length, arrayBuffer: async () => Uint8Array.from(objects.get(k)).buffer } : null),
    delete: async (keys) => [keys].flat().forEach((k) => objects.delete(k)),
  };
  const fetch = (path, init) => worker.fetch(new Request(path.startsWith('/') ? site + path : path, init), { DB, BUCKET, ...bindings });
  // 바깥 요청은 시험마다 정한 응답으로만 답한다.
  const calls = [];
  const original = globalThis.fetch;
  let reply = () => { throw Error('Unexpected external request'); };
  globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return reply(String(url), init); };
  t.after(() => { globalThis.fetch = original; });
  const rpc = async (method, params, who = 'a') => {
    const r = await worker.fetch(new Request(site + '/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: site, ...(who ? { 'oai-authenticated-user-id': who } : {}) },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    }), { DB, BUCKET, ...bindings });
    return r.json();
  };
  const page = async (body, { who = 'a', origin = site, env = {}, workspace } = {}) => {
    const r = await worker.fetch(new Request(site + '/api/sitetools', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, ...(who ? { 'oai-authenticated-user-id': who } : {}),
        ...(workspace ? { 'X-Ieum-Workspace': workspace } : {}) },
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
  return { sql, objects, bucket: BUCKET, fetch, calls, rpc, page, tool, ok, answer: (fn) => { reply = fn; }, use: (more) => { bindings = { ...bindings, ...more }; } };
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

test('파일 올리기: 일시정지 중에도 닷츠가 만든 결과는 올려 제출하고, 새 자료는 받지 않는다', async (t) => {
  const { ok, tool, answer, sql } = setup(t);
  const { id } = await ok('ieum_create', job);
  answer(() => new Response(png, { headers: { 'content-type': 'image/png' } }));
  sql.prepare('INSERT INTO ieum_room_pause(owner,since) VALUES(?,?)').run('a', Math.floor(Date.now() / 1000));
  const made = await ok('ieum_upload_dots', { id, file: image() });
  await ok('ieum_files_dots', { op: 'submit', id, file_id: made.file.file_id });
  assert.ok(sql.prepare('SELECT dots FROM ieum_job WHERE id=?').get(id).dots);
  assert.match((await tool('ieum_upload', { id, file: image(undefined, { file_id: 'f5' }) })).content[0].text, /일시정지 중/);
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_file').get().n, 1);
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

test('연결 안내: 알림은 처음부터 준비되어 있고 사이트 예약 문구와 함께 비밀값 없이 알려 준다', async (t) => {
  const { ok, objects } = setup(t);
  const auto = await ok('ieum_setup', {});
  assert.equal(auto.chatgpt.events.ready, true, '사용자가 비밀값을 넣지 않아도 켜져 있다');
  assert.doesNotMatch(auto.chatgpt.events.setup, /IEUM_EVENTS_KEY|게시/);
  const made = [...objects.values()].map((x) => x.toString()).filter((x) => /^[a-f0-9]{64}$/.test(x));
  assert.equal(made.length, 1);
  assert.ok(!JSON.stringify(auto).includes(made[0]));
  assert.equal(auto.chatgpt.schedule.text, guide.chatgptSite.schedule.text);
  assert.match(auto.chatgpt.schedule.text, /ieum_cycle\(\{scheduled:true\}\)/);
  assert.match(auto.chatgpt.schedule.text, /ieum_checkin_dots\(\{scheduled:true\}\)/);
  const key = 'ab'.repeat(32);
  const own = setup(t, { IEUM_EVENTS_KEY: key });
  const on = await own.ok('ieum_setup', { role: 'dots' });
  assert.equal(on.chatgpt.events.ready, true);
  assert.ok(!JSON.stringify(on).includes(key));
  assert.equal(own.objects.size, 0, '직접 넣은 비밀값이 있으면 따로 만들지 않는다');
});

test('연결 시험을 업무 조회나 이벤트 등록 없이 운영 화면에 표시한다', async (t) => {
  const { fetch, ok, sql } = setup(t);
  const overview = async (who) => {
    const response = await fetch('/api/automation', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: site, 'oai-authenticated-user-id': who },
      body: JSON.stringify({ action: 'overview' }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).agents.find((a) => a.role === 'dots');
  };
  assert.equal((await overview('a')).account_setup, null);
  const setupResult = await ok('ieum_setup', { role: 'dots' });
  assert.equal(setupResult.guide, site + '/guide');
  assert.ok(setupResult.access_status.account_seen > 0);
  assert.equal(setupResult.execution_status.events.active, 0);
  const dots = await overview('a');
  assert.equal(dots.account_setup, setupResult.access_status.account_seen);
  assert.deepEqual(dots.activity.history, []);
  assert.equal((await overview('b')).account_setup, null);
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_checkin').get().n, 0);
});

// ---- 로그인만으로 이어지는 연결 ----
// ChatGPT Sites가 로그인을 대신 확인하므로, 별도 승인이 필요하다는 신호를 하나도 주지 않아야 한다.
test('계정 연결: 별도 승인(OAuth)을 요구하는 신호가 없다', async (t) => {
  const { fetch } = setup(t);
  const rpc = (method, params) => fetch('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  for (const method of ['GET', 'HEAD'])
    assert.equal((await fetch(built + '/.well-known/oauth-protected-resource/mcp', { method })).status, 404, method);
  // 게시할 때 사용자 없이 도구와 화면 목록을 읽어 가도 로그인 오류(401)로 끊지 않는다. 업무 내용은 주지 않는다.
  for (const [method, params] of [['initialize', {}], ['tools/list', {}], ['resources/list', {}], ['resources/templates/list', {}],
    ['resources/read', { uri: 'ui://ieum/board-v1.html' }], ['events/list', {}]]) {
    const r = await rpc(method, params);
    assert.equal(r.status, 200, method);
    assert.equal(r.headers.get('www-authenticate'), null, method);
  }
  const denied = await (await rpc('tools/call', { name: 'ieum_board', arguments: {} })).json();
  assert.equal(denied.result.isError, true);
});

test('계정 연결: 듀엣처럼 다른 앱이 쓰는 승인 주소는 그대로 둔다', async (t) => {
  const { fetch } = setup(t);
  for (const path of ['/.well-known/oauth-protected-resource/bridge', '/.well-known/oauth-protected-resource/muse-work/bridge',
    '/.well-known/oauth-authorization-server'])
    assert.equal((await fetch(built + path)).status, 200, path);
});

test('알림: 열쇠는 사이트마다 한 번만 만들고, 저장소가 안 되면 알림만 꺼진다', async (t) => {
  const { rpc, objects } = setup(t);
  const [a, b] = await Promise.all([rpc('events/list'), rpc('initialize')]);
  assert.equal(a.result.events[0].name, 'ieum.attention');
  assert.deepEqual(b.result.capabilities.events, {});
  await rpc('events/list');
  assert.equal(objects.size, 1);
  const broken = setup(t);
  broken.bucket.get = async () => { throw Error('down'); };
  assert.deepEqual((await broken.rpc('events/list')).result.events, []);
  assert.equal((await broken.tool('ieum_board')).isError, undefined, '다른 도구는 그대로 쓴다');
});

test('알림: 닷츠가 비밀값 설정 없이 구독하고 새 업무를 바로 받는다. 나중에 비밀값을 넣어도 끊기지 않는다', async (t) => {
  const { rpc, ok, answer, calls, sql, use } = setup(t);
  answer(async (url, init) => {
    const body = JSON.parse(init.body);
    return Response.json(body.type === 'verification' ? { challenge: body.challenge } : {});
  });
  const made = await rpc('events/subscribe', { name: 'ieum.attention',
    delivery: { mode: 'webhook', url: 'https://chatgpt.com/backend-api/hooks/1', secret: 'whsec_' + Buffer.alloc(32, 7).toString('base64') } });
  assert.match(made.result?.id || JSON.stringify(made), /^sub_/);
  assert.equal(calls.length, 1);
  assert.ok(!sql.prepare('SELECT box FROM ieum_dots_subscription').get().box.includes('chatgpt.com'));
  await ok('ieum_create', { ...job, dispatch: true, request_id: 'n1' });
  assert.equal(calls.filter((c) => /"name":"ieum\.attention"/.test(c.init.body)).length, 1);
  use({ IEUM_EVENTS_KEY: 'cd'.repeat(32) });
  await ok('ieum_create', { ...job, dispatch: true, title: '두 번째', request_id: 'n2' });
  assert.equal(calls.filter((c) => /"name":"ieum\.attention"/.test(c.init.body)).length, 2);
});

test('화면 도구: 플러그인과 같은 도구 가운데 업무 확인·처리에 필요한 것만 준다', async (t) => {
  const { page, rpc } = setup(t);
  const { status, tools } = await page({});
  assert.equal(status, 200);
  assert.deepEqual(tools.map((x) => x.name).sort(), ['ieum_board', 'ieum_checkin_dots', 'ieum_create', 'ieum_debate_dots', 'ieum_dots_screen_status', 'ieum_files_dots',
    'ieum_get', 'ieum_next_dots', 'ieum_project_dots', 'ieum_read_dots', 'ieum_submit_dots', 'ieum_thread_dots']);
  const same = new Map((await rpc('tools/list')).result.tools.map((x) => [x.name, x]));
  for (const x of tools) {
    assert.match(x.title, /[가-힣]/);
    if (x.name === 'ieum_dots_screen_status') {
      assert.equal(same.has(x.name), false);
      assert.equal(x.read, true);
      assert.deepEqual(x.inputSchema, { type: 'object', properties: {}, additionalProperties: false });
      continue;
    }
    if (x.name === 'ieum_checkin_dots') {
      assert.deepEqual(x.inputSchema.properties, {});
      assert.equal(same.get(x.name).inputSchema.properties.scheduled.type, 'boolean');
    } else assert.deepEqual(x.inputSchema, same.get(x.name).inputSchema, x.name);
    assert.equal(x.read, same.get(x.name).annotations.readOnlyHint, x.name);
  }
});

test('화면 도구: 구독 상태는 읽기만 하고 화면 조회를 앱 예약으로 기록하지 않는다', async (t) => {
  const { page, sql, calls, fetch } = setup(t);
  const state = await (await fetch('/api/state', { headers: { 'oai-authenticated-user-id': 'a' } })).json();
  assert.ok(state.compose_workspace);
  const name = 'ieum_dots_screen_status';
  assert.equal((await page({ name }, { who: 'b', workspace: state.compose_workspace })).status, 401);
  assert.equal((await page({ name, args: { unused: true } })).status, 400);
  assert.equal((await page({ name, args: [] })).status, 400);
  const before = await page({ name }, { workspace: state.compose_workspace });
  assert.equal(before.ok, true);
  assert.equal(JSON.parse(before.text).active_account_subscriptions, 0);
  assert.equal(JSON.parse(before.text).last_screen_check_at, null);
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_checkin').get().n, 0);
  assert.equal((await page({ name: 'ieum_checkin_dots', args: { scheduled: true } })).status, 400);
  const check = await page({ name: 'ieum_checkin_dots' });
  assert.equal(check.ok, true, check.text);
  assert.deepEqual({ ...sql.prepare('SELECT via,scheduled FROM ieum_checkin').get() }, { via: 'webmcp', scheduled: 0 });
  assert.ok(JSON.parse((await page({ name })).text).last_screen_check_at);
  assert.equal(calls.length, 0);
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
