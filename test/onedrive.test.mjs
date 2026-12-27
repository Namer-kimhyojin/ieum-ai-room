// OneDrive transfers through the real Worker source: real D1 schema, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { compileFunction } from 'node:vm';

const source = (name) => readFileSync('worker/' + name, 'utf8');
const endpoint = compileFunction(
  source('index.js').split('const cookie =')[0] + '\n' + source('oauth.js') + '\n' +
    ['workflow.js', 'extract.js', 'files.js', 'debate-files.js', 'drive.js', 'manager.js', 'content-stages.js'].map(source).join('\n') +
    '\nreturn {driveEndpoint,driveLinked,libraryStatusForSetup,Issue,oauthIssuer};',
  ['claudeDocument', 'fetch'],
);
const client = { client_id: '11111111-2222-4333-8444-555555555555', client_secret: 'abc8Q~fixture-secret_value.000' };
const graph = 'https://graph.microsoft.com/v1.0/me/drive';
const file = 'ABC!s1';

function fixture(t, keys = { IEUM_EVENTS_KEY: randomBytes(32).toString('hex') }) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const f of readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort())
    db.exec(readFileSync('drizzle/' + f, 'utf8'));
  db.exec("INSERT INTO ieum_job(owner,title,source,request_id,created_at,roles) VALUES('a','x','text','1',1,'[]')");
  db.exec(`INSERT INTO ieum_debate(id,owner,participants,status,version,body,request_id,updated)
    VALUES(1,'a','["pickle","duet"]','open',1,'{}','one',1),(2,'a','["pickle","duet"]','final',1,'{}','two',1)`);
  const objects = new Map();
  const env = {
    ...keys,
    BUCKET: {
      async put(key, bytes) { objects.set(key, Uint8Array.from(bytes)); },
      async get(key) { return objects.has(key) ? { arrayBuffer: async () => objects.get(key).slice().buffer } : null; },
      async delete(list) { for (const k of [list].flat()) objects.delete(k); },
    },
    DB: { prepare: (s) => ({ bind: (...v) => ({ first: () => db.prepare(s).get(...v), run: () => db.prepare(s).run(...v) }) }) },
  };
  const state = { requests: [], serial: 0, scope: 'https://graph.microsoft.com/Files.ReadWrite.AppFolder', live: new Set() };
  const api = async (url, opts) => {
    const target = new URL(url);
    state.requests.push({ url: target, opts });
    assert.equal(opts.redirect, 'manual');
    if (target.origin === 'https://login.microsoftonline.com') {
      assert.equal(target.pathname, '/consumers/oauth2/v2.0/token');
      const body = opts.body;
      assert.equal(body.get('client_id'), client.client_id);
      assert.equal(body.get('client_secret'), client.client_secret);
      assert.equal(body.get('scope'), 'Files.ReadWrite.AppFolder offline_access');
      if (state.tokenError) return Response.json({ error: state.tokenError }, { status: 400 });
      if (body.get('grant_type') === 'authorization_code') {
        assert.equal(body.get('redirect_uri'), oauthIssuer + '/api/onedrive/callback');
        assert.equal(createHash('sha256').update(body.get('code_verifier')).digest('base64url'), state.challenge);
      } else {
        assert.ok(state.live.has(body.get('refresh_token')), 'only an issued refresh token is used');
        if (state.duringRefresh) { const f = state.duringRefresh; state.duringRefresh = null; await f(); }
      }
      const refresh_token = 'test-refresh-' + ++state.serial;
      state.live.add(refresh_token);
      return Response.json({ token_type: 'Bearer', scope: state.scope, access_token: 'test-access', refresh_token });
    }
    const answer = state.answer?.(target, opts);
    if (answer) return answer;
    if (target.hostname === 'files.example') {
      assert.equal(opts.headers, undefined, 'the temporary address never receives the access token');
      return new Response(state.download ?? 'text');
    }
    assert.equal(target.origin, 'https://graph.microsoft.com');
    assert.equal(opts.headers.Authorization, 'Bearer test-access');
    if (state.graphStatus) return Response.json({ error: 'private response' }, { status: state.graphStatus });
    const path = decodeURIComponent(target.href.split('?')[0]).slice(graph.length);
    if (path === '/special/approot') return Response.json({ id: 'root', name: '이음', webUrl: state.folder ?? 'https://onedrive.live.com/?id=root' });
    if (path === '/special/approot/children')
      return Response.json({
        value: [
          { id: 'ABC!old', name: '옛 자료.txt', size: 4, file: { mimeType: 'text/plain' }, lastModifiedDateTime: '2026-01-01T00:00:00Z' },
          { id: 'ABC!dir', name: '하위', folder: { childCount: 1 } },
          { id: file, name: '견적서.txt', size: 4, file: { mimeType: 'text/plain' }, lastModifiedDateTime: '2026-12-01T00:00:00Z' },
        ],
        '@odata.nextLink': graph + '/special/approot/children?$top=50&$skiptoken=next%26x',
      });
    if (opts.method === 'PUT') {
      state.upload = { path, params: target.searchParams, text: await new Response(opts.body).text(), type: opts.headers['Content-Type'] };
      return Response.json({ id: 'ABC!new', name: '견적서 1.txt', webUrl: 'https://onedrive.live.com/?id=new' }, { status: 201 });
    }
    const [, id, content] = path.match(/^\/items\/([^/]+)(\/content)?$/);
    if (content) {
      if (state.duringDownload) state.duringDownload();
      return new Response(null, { status: 302, headers: { Location: state.location ?? 'https://files.example/temp' } });
    }
    return Response.json({ id, name: '견적서.txt', size: id === 'ABC!huge' ? 9e6 : 4, ...(id === 'ABC!dir' ? { folder: {} } : { file: {} }) });
  };
  const { driveEndpoint, driveLinked, libraryStatusForSetup, Issue, oauthIssuer } = endpoint(JSON.parse(source('claude-client.json')), api);
  const post = async (path, data = {}, status = 200, who = 'a', kind = 'onedrive') => {
    const url = new URL('/api/' + kind + '/' + path, oauthIssuer);
    const headers = { 'oai-authenticated-user-id': who };
    const options = path.startsWith('callback') ? { headers } : {
      method: 'POST', body: JSON.stringify(data),
      headers: { ...headers, Origin: oauthIssuer, 'Content-Type': 'application/json' },
    };
    let response;
    try { response = await driveEndpoint(new Request(url, options), env, url); }
    catch (e) {
      if (!(e instanceof Issue)) throw e;
      response = Response.json({ error: e.message }, { status: e.code });
    }
    assert.equal(response.status, status, path.split('?')[0]);
    if (status === 303) return response.headers.get('location').split('?' + kind + '=')[1];
    const text = await response.text();
    assert.doesNotMatch(text, /fixture-secret|test-refresh|test-access|private response|files\.example/);
    return JSON.parse(text);
  };
  const start = async () => {
    const url = new URL((await post('start')).url);
    assert.equal(url.origin + url.pathname, 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize');
    assert.equal(url.searchParams.get('scope'), 'Files.ReadWrite.AppFolder offline_access');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    assert.equal(url.searchParams.get('redirect_uri'), oauthIssuer + '/api/onedrive/callback');
    state.challenge = url.searchParams.get('code_challenge');
    return 'callback?state=' + url.searchParams.get('state') + '&code=M.C5_fixture&session_state=x';
  };
  const connect = async () => {
    await post('configure', client);
    assert.equal(await post(await start(), {}, 303), 'connected');
  };
  return { db, env, state, objects, post, start, connect, driveLinked, libraryStatusForSetup };
}

test('원드라이브: 서버 열쇠가 하나라도 있으면 화면에서 설정하고, 비밀은 암호화해 둔다', async (t) => {
  const { post, connect, db, env, state } = fixture(t);
  assert.equal((await post('status')).can_configure, true);
  assert.match((await post('configure', { ...client, client_secret: client.client_id }, 400)).error, /비밀 ID/);
  await post('configure', { ...client, client_id: 'https://other.invalid' }, 400);
  await connect();
  assert.ok(state.requests.some((r) => r.url.pathname.endsWith('/special/approot')), 'the folder is created on connection');
  const row = db.prepare('SELECT * FROM ieum_onedrive').get();
  assert.ok(row.token_box && row.client_box && !row.verifier && !row.state_hash);
  assert.doesNotMatch(JSON.stringify(row), /test-refresh|test-access|fixture-secret|11111111/);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ieum_drive').get().n, 0);
  assert.equal((await post('status', {}, 200, 'a', 'drive')).connected, false);
  assert.equal((await post('status', {}, 200, 'b')).connected, false);
  delete env.IEUM_EVENTS_KEY;
  assert.equal((await post('status')).configured, false);
});
test('원드라이브: 폴더의 파일만 최신순으로 보이고, 가져올 때 접근 열쇠는 임시 주소로 가지 않는다', async (t) => {
  const { post, connect, state } = fixture(t);
  await connect();
  const list = await post('list');
  assert.deepEqual(list.files.map((f) => f.name), ['견적서.txt', '옛 자료.txt']);
  assert.equal(list.folder_url, 'https://onedrive.live.com/?id=root');
  assert.equal(list.next_page_token, 'next&x');
  await post('list', { page_token: list.next_page_token });
  assert.equal(state.requests.at(-1).url.searchParams.get('$skiptoken'), 'next&x');
  state.folder = 'https://evil.invalid/';
  assert.equal((await post('list')).folder_url, null);
  const { file: saved } = await post('import', { id: 1, drive_id: file });
  assert.equal(saved.name, '견적서.txt');
  assert.deepEqual(saved.roles, []);
  await post('import', { id: 1, drive_id: '../../users' }, 400);
  await post('import', { id: 1, drive_id: 'ABC!dir' }, 415);
  await post('import', { id: 1, drive_id: 'ABC!huge' }, 413);
  await post('import', { id: 1, drive_id: file }, 503, 'b');
  state.location = 'http://files.example/temp';
  await post('import', { id: 1, drive_id: file }, 502);
});
test('원드라이브: 보내기는 폴더 안에 새 이름으로 만들고 기존 파일을 덮지 않는다', async (t) => {
  const { post, connect, state } = fixture(t);
  await connect();
  const { file: saved } = await post('import', { id: 1, drive_id: file });
  const out = await post('export', { file_id: saved.file_id, parents: ['x'] });
  assert.equal(out.name, '견적서 1.txt');
  assert.equal(out.url, 'https://onedrive.live.com/?id=new');
  assert.equal(state.upload.path, '/special/approot:/견적서.txt:/content');
  assert.equal(state.upload.params.get('@microsoft.graph.conflictBehavior'), 'rename');
  assert.equal(state.upload.text, 'text');
  state.graphStatus = 507;
  assert.match((await post('export', { file_id: saved.file_id }, 409)).error, /저장 공간/);
});
test('원드라이브: 답을 받다 끊기면 연결이 끊겼다고, 보낸 뒤 답을 잃으면 먼저 원드라이브를 확인하라고 말한다', async (t) => {
  const { post, connect, state } = fixture(t);
  await connect();
  const { file: saved } = await post('import', { id: 1, drive_id: file });
  const broken = () => new Response(new ReadableStream({ pull(c) { c.error(new DOMException('timed out', 'TimeoutError')); } }));
  const drop = () => { throw new TypeError('fetch failed'); };
  const cut = '이음과 원드라이브 사이의 연결이 끊겼습니다. 잠시 뒤 다시 하세요.';
  for (const lose of [broken, drop]) {
    state.answer = (url) => (url.pathname.endsWith('/children') ? lose() : null);
    assert.equal((await post('list', {}, 502)).error, cut);
    state.answer = (url) => (url.hostname === 'files.example' ? lose() : null);
    assert.equal((await post('import', { id: 1, drive_id: file }, 502)).error, cut);
  }
  let puts = 0;
  const send = async (answer, status) => {
    state.answer = (_, opts) => (opts.method === 'PUT' ? (puts++, answer()) : null);
    return (await post('export', { file_id: saved.file_id }, status)).error;
  };
  const lost = '원드라이브에 이미 저장됐을 수도 있습니다. 먼저 원드라이브를 확인하고, 파일이 없을 때만 다시 보내세요.';
  for (const answer of [broken, drop, () => new Response('x', { status: 504 }), () => Response.json({})]) assert.equal(await send(answer, 502), lost);
  assert.equal(puts, 4);
  assert.match(await send(() => new Response(null, { status: 507 }), 409), /저장 공간이 부족/);
  assert.match(await send(() => new Response(null, { status: 429 }), 429), /요청이 많아 .*잠시 뒤/);
  assert.match(await send(() => new Response(null, { status: 403 }), 403), /‘이음’ 폴더/);
});
test('원드라이브: 토론 자료도 같은 확인을 거친다', async (t) => {
  const { post, connect, state } = fixture(t);
  await connect();
  await post('debate-import', { id: 1, drive_id: file }, 403);
  await post('debate-import', { id: 2, drive_id: file, consent: true }, 409);
  const { file: saved } = await post('debate-import', { id: 1, drive_id: file, consent: true });
  await post('debate-export', { id: 1, file_id: saved.file_id, consent: true });
  assert.equal(state.upload.text, 'text');
});
test('원드라이브: 두 작업이 함께 돌아 열쇠가 바뀌어도 연결이 유지되고, 끊은 뒤에는 되살아나지 않는다', async (t) => {
  const { post, connect, state, db } = fixture(t);
  await connect();
  state.duringRefresh = () => post('list');
  await post('list');
  assert.equal((await post('status')).connected, true);
  await post('list');
  state.duringRefresh = () => post('disconnect');
  await post('list', {}, 409);
  assert.equal(db.prepare('SELECT token_box FROM ieum_onedrive').get().token_box, null);
});
test('원드라이브: 만료·틀린 비밀 값·넓은 권한·취소를 구분한다', async (t) => {
  const { post, connect, start, state } = fixture(t);
  await connect();
  state.tokenError = 'invalid_client';
  assert.match((await post('list', {}, 409)).error, /비밀 값/);
  assert.equal((await post('status')).connected, true);
  state.tokenError = 'invalid_grant';
  await post('list', {}, 409);
  assert.equal((await post('status')).connected, false);
  state.tokenError = null;
  state.scope = 'Files.ReadWrite.All';
  assert.equal(await post(await start(), {}, 303), 'failed');
  state.scope = 'Files.ReadWrite.AppFolder Files.Read';
  assert.equal(await post(await start(), {}, 303), 'failed');
  state.scope = 'Files.ReadWrite.AppFolder offline_access User.Read';
  assert.equal(await post((await start()).replace('code=M.C5_fixture', 'error=access_denied'), {}, 303), 'cancelled');
  assert.equal(await post(await start(), {}, 303), 'connected');
  assert.deepEqual(await post('disconnect'), { ok: true, revoked: false });
  await post('forget');
  assert.equal((await post('status')).configured, false);
});
test('구글 드라이브: 구글용 열쇠가 없어도 공용 열쇠로 설정하고, 나중에 구글용 열쇠를 넣어도 계속 읽는다', async (t) => {
  const { post, env, db } = fixture(t);
  const google = { client_id: 'test.apps.googleusercontent.com', client_secret: 'fixture-secret' };
  assert.equal((await post('status', {}, 200, 'a', 'drive')).can_configure, true);
  await post('configure', google, 200, 'a', 'drive');
  assert.equal((await post('status', {}, 200, 'a', 'drive')).configured, true);
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM ieum_drive').get()), /fixture-secret/);
  env.GOOGLE_DRIVE_TOKEN_KEY = randomBytes(32).toString('hex');
  assert.equal((await post('status', {}, 200, 'a', 'drive')).configured, true);
  assert.equal((await post('status')).can_configure, true);
});

test('비밀 값이 틀리면 첫 연결에서 이유를 알려 준다', async (t) => {
  const x = fixture(t);
  await x.post('configure', client);
  const callback = await x.start();
  x.state.tokenError = 'invalid_client';
  assert.equal(await x.post(callback, {}, 303), 'client');
});
test('새 표가 아직 없어도 첫 화면과 설정 안내는 멈추지 않는다', async (t) => {
  const x = fixture(t);
  x.db.exec('DROP TABLE ieum_onedrive');
  assert.equal(await x.driveLinked(x.env.DB, 'a'), undefined);
  assert.equal((await x.libraryStatusForSetup(x.env, 'a')).onedrive_connected, false);
});

// ── 화면(ui/files.js · ui/storage.js) ──
function screen(status, extra = {}, href = 'https://example.test/room') {
  const calls = [], store = new Map();
  let html = '', went = '';
  const modal = { open: true, addEventListener() {}, close() {}, querySelector: () => null };
  const location = { origin: 'https://example.test', href, hash: '', assign: (u) => (went = u) };
  const view = compileFunction(
    `let role='owner', mode='operations', pick=null, mobileDetail=false, state={jobs:[],storage_linked:false}; const DEMO=false, agentView=false, personalSite=false;
     const names={owner:'관리자',pickle:'피클',duet:'듀엣'}, labels=['pickle','duet'], toast=(m)=>note('toast',m), history={replaceState:(a,b,u)=>note('address',u)}, error=(m)=>{ throw Error(m); };
     const api=async(path,body)=>call(path,body), $=()=>null, time=String, dialog=(title,body)=>paint(title+body), operationSection=()=>'storage';
     ` + readFileSync('ui/files.js', 'utf8') + readFileSync('ui/storage.js', 'utf8') +
      '\nreturn {hub:openDriveHub, op:(o,id,item)=>driveOperation(fileRoom,o,id,item), check:(u,s)=>driveAddress(u,true,s), room:(r)=>{fileRoom=r;mode=r.hub?mode:"jobs";pick=r.id;}, hint:storageHint, back:driveCallbackNotice, section:storageSectionHtml, load:storageLoad, later:()=>storageClick("later"), state};',
    ['note', 'call', 'paint', 'h', 'icon', 'action', 'isOwner', 'modal', 'location', 'window', 'sessionStorage', 'localStorage', 'document', 'setTimeout', 'clearTimeout'],
  )(
    (...x) => calls.push(x),
    async (path, body) => { calls.push([path, body]); const r = extra[path] ?? status; return typeof r === 'function' ? r() : r; },
    (x) => (html = x),
    String, () => '', (label, a, i, c, more = '') => label + ' ' + more + '|', () => true, modal, location,
    { addEventListener() {} },
    { setItem: (k, v) => store.set(k, v), getItem: (k) => store.get(k) ?? null, removeItem: (k) => store.delete(k) },
    { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    { getElementById: () => null, querySelector: () => null }, () => 1, () => {},
  );
  return { view, calls, store, html: () => html, went: () => went };
}
const back = 'https://example.test/api/onedrive/callback';
test('원드라이브 화면: 업무 없이 열면 바로 설정 순서를 보여 준다', async () => {
  const x = screen({ can_configure: true, redirect_uri: back });
  await x.view.hub('onedrive');
  assert.deepEqual(x.calls.map((c) => c[0]), ['onedrive/status']);
  for (const text of ['개인 Microsoft 계정만', '비밀 ID', back, '드라이브' ]) assert.ok(x.html().includes(text), text);
  assert.doesNotMatch(x.html(), /업무 #|#0/);
});
test('원드라이브 화면: 마이크로소프트 로그인 주소만 열고, 돌아올 곳을 기억한다', async () => {
  const q = new URLSearchParams({
    client_id: client.client_id, redirect_uri: back, scope: 'Files.ReadWrite.AppFolder offline_access', response_type: 'code',
    code_challenge_method: 'S256', prompt: 'select_account', state: 'b'.repeat(80), code_challenge: 'a'.repeat(43),
  });
  const good = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize?' + q;
  const x = screen({ configured: true, custom_client: true, revision: 'r' },
    { 'onedrive/start': { url: good, expires_at: Math.floor(Date.now() / 1000) + 600, revision: 'n' } });
  await x.view.hub('onedrive');
  await x.view.op('drive-start');
  assert.equal(x.went(), new URL(good).href);
  assert.equal(x.store.get('ieum-drive-job'), 'hub');
  assert.equal(x.view.check(good, 'drive'), '');
  for (const bad of [good.replace('consumers', 'common'), good.replace('AppFolder', 'All'), good.replace('login.microsoftonline.com', 'login.microsoftonline.com.evil.invalid')])
    assert.equal(x.view.check(bad, 'onedrive'), '');
});
test('원드라이브 화면: 가져오기 전에 개인정보와 내부 자료를 확인하게 하고, 이음 폴더로 가는 길을 보여 준다', async () => {
  const x = screen({ configured: true, connected: true }, {
    'onedrive/list': { files: [{ id: file, name: '견적서.xlsx', size: 4 }], folder_name: '이음', folder_url: 'https://onedrive.live.com/?id=root' },
  });
  x.view.room({ id: 1, title: '업무', role: 'owner', files: [], roles: [], canUpload: true });
  await x.view.op('open-onedrive');
  await x.view.op('drive-list');
  assert.match(x.html(), /앱 › 이음/);
  assert.match(x.html(), /href="https:\/\/onedrive\.live\.com/);
  await x.view.op('import', 0);
  assert.match(x.html(), /개인정보나 기관 내부 자료/);
  assert.equal(x.calls.filter((c) => c[0] === 'onedrive/import').length, 0);
});
test('파일 보관함: 새 협업실에만 안내하고, 나중에를 누르면 숨긴다. 열쇠가 없으면 준비 방법을 알려 준다', async () => {
  const x = screen({ can_configure: false });
  assert.match(x.view.hint(), /연결하기/);
  x.view.state.storage_linked = true;
  assert.equal(x.view.hint(), '');
  x.view.state.storage_linked = false;
  x.view.state.jobs.push({ id: 1 });
  assert.equal(x.view.hint(), '');
  x.view.state.jobs.length = 0;
  await x.view.later();
  assert.equal(x.view.hint(), '');
  assert.doesNotMatch(x.view.section(), /암호화 열쇠/);
  await x.view.load();
  assert.match(x.view.section(), /--key-only/);
  const ready = screen({ can_configure: true });
  await ready.view.load();
  assert.doesNotMatch(ready.view.section(), /--key-only/);
  assert.equal((ready.view.section().match(/>연결하기</g) || []).length, 2);
  // 화면 제목은 위에 이미 있으므로 안에 또 두지 않는다. 보관함마다 상태 하나, 단추 하나, 다른 점 한 줄.
  assert.doesNotMatch(ready.view.section(), /<h2[^>]*>파일 보관함/);
  for (const [k, differs] of [['onedrive', /같은 폴더로 보냅니다/], ['drive', /이음이 만든 파일만/]]) {
    const card = ready.view.section().split('data-service="' + k + '"')[1].split('</section>')[0];
    assert.equal((card.match(/class="state/g) || []).length, 1, k);
    assert.equal((card.match(/<button/g) || []).length, 1, k);
    assert.match(card, differs);
  }
});
test('파일 보관함: 한쪽 상태를 못 읽어도 다른 쪽은 관리할 수 있다', async () => {
  const x = screen({ configured: true, connected: true }, { 'onedrive/status': () => { throw Error('저장소'); } });
  await x.view.load();
  assert.match(x.view.section(), /data-storage="drive"/);
  assert.match(x.view.section(), /상태를 읽지 못함/);
});
test('로그인에서 돌아왔을 때 비밀 값이 틀렸다면 무엇을 할지 말하고, 연결 화면으로 돌아간다', () => {
  const x = screen({}, {}, 'https://example.test/room?onedrive=client');
  x.store.set('ieum-drive-job', 'hub');
  x.view.back([]);
  assert.deepEqual(x.calls, [['address', '/room#operations-storage'], ['toast', '원드라이브에 등록한 앱의 비밀 값이 맞지 않습니다. 연결 창에서 ‘인증 설정 삭제’를 누르고 새 값을 넣으세요.']]);
});
