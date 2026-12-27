// Isolated Worker tests: real D1 schema, local storage stubs, no network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { compileFunction } from 'node:vm';

const source = (name) => readFileSync('worker/' + name, 'utf8');
const endpoint = compileFunction(
  source('index.js').split('const cookie =')[0] +
    '\n' +
    source('oauth.js') +
    '\n' +
    ['workflow.js', 'extract.js', 'files.js', 'debate-files.js', 'drive.js', 'manager.js', 'content-stages.js'].map(source).join('\n') +
    '\nreturn {driveEndpoint,driveJson,Issue,oauthIssuer};',
  ['claudeDocument', 'fetch'],
);
const scope = 'https://www.googleapis.com/auth/drive.file';
// 답을 읽다 끊긴 것처럼 만든다.
const broken = () => new Response(new ReadableStream({ pull(c) { c.error(new DOMException('timed out', 'TimeoutError')); } }));
const credentials = { client_id: 'test-client.apps.googleusercontent.com', client_secret: 'fixture-secret' };
function fixture(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const f of readdirSync('drizzle')
    .filter((n) => n.endsWith('.sql'))
    .sort())
    db.exec(readFileSync('drizzle/' + f, 'utf8'));
  db.exec(
    "INSERT INTO ieum_job(owner,title,source,request_id,created_at,roles) VALUES('a','x','text','1',1,'[]')",
  );
  const objects = new Map();
  const env = {
    BUCKET: {
      async put(key, bytes) {
        objects.set(key, Uint8Array.from(bytes));
      },
      async get(key) {
        return objects.has(key) ? { arrayBuffer: async () => objects.get(key).slice().buffer } : null;
      },
      async delete(keys) {
        for (const k of [keys].flat()) objects.delete(k);
      },
    },
    GOOGLE_DRIVE_TOKEN_KEY: randomBytes(32).toString('hex'),
    DB: {
      prepare: (s) => ({
        bind: (...values) => ({
          first: () => db.prepare(s).get(...values),
          run: () => db.prepare(s).run(...values),
        }),
      }),
    },
  };
  const state = { requests: [], scope, revoked: true };
  const api = async (url, opts) => {
    const target = new URL(url);
    state.requests.push(target);
    assert.equal(opts.redirect, 'manual');
    // answer가 답을 주면 그 답으로 바꾼다(없으면 아래의 보통 답).
    const answer = await state.answer?.(target, opts);
    if (answer) return answer;
    if (target.href === 'https://oauth2.googleapis.com/revoke') {
      assert.equal(opts.body.get('token'), 'test-refresh');
      return new Response(null, { status: state.revoked ? 200 : 503 });
    }
    if (target.href === 'https://oauth2.googleapis.com/token') {
      assert.equal(opts.body.get('client_id'), credentials.client_id);
      assert.equal(opts.body.get('client_secret'), credentials.client_secret);
      const auth = opts.body.get('grant_type') === 'authorization_code';
      if (auth) {
        assert.equal(opts.body.get('redirect_uri'), oauthIssuer + '/api/drive/callback');
        assert.equal(
          createHash('sha256').update(opts.body.get('code_verifier')).digest('base64url'),
          state.challenge,
        );
        if (state.duringAuth) await state.duringAuth();
      } else {
        assert.equal(opts.body.get('refresh_token'), 'test-refresh');
        if (state.duringRefresh) state.duringRefresh();
        if (state.expired) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      }
      return Response.json({
        scope: state.scope,
        token_type: 'Bearer',
        access_token: 'test-access',
        ...(auth ? { refresh_token: 'test-refresh' } : {}),
      });
    }
    assert.equal(target.origin, 'https://www.googleapis.com');
    assert.equal(opts.headers.Authorization, 'Bearer test-access');
    if (target.pathname === '/drive/v3/files') {
      return Response.json({
        nextPageToken: 'more',
        files: [{ id: 'note', name: '안내.txt', size: '4', mimeType: 'text/plain' }],
      });
    }
    if (target.pathname === '/upload/drive/v3/files') {
      assert.equal(opts.method, 'POST');
      assert.equal(target.searchParams.get('uploadType'), 'multipart');
      assert.match(opts.headers['Content-Type'], /^multipart\/related; boundary=/);
      state.upload = await opts.body.text();
      return Response.json({ id: 'copy', name: '안내.txt' });
    }
    const [, id, action] = target.pathname.match(/^\/drive\/v3\/files\/([\w-]+)(\/export)?$/);
    if (id === 'missing') return Response.json({ error: 'private response' }, { status: 404 });
    if (id === 'hostile')
      return new Response(null, { status: 302, headers: { Location: 'https://other.invalid/' } });
    if (action) {
      assert.match(target.searchParams.get('mimeType'), /wordprocessingml\.document$/);
      return new Response('docx bytes');
    }
    if (target.searchParams.get('alt') === 'media') {
      if (id === 'huge') return new Response(new Uint8Array(8 * 1024 * 1024 + 1));
      if (state.duringDownload) state.duringDownload();
      return new Response(state.download ?? 'text');
    }
    return Response.json({
      id,
      name: id === 'doc' ? '문서' : '안내.txt',
      mimeType: id === 'doc' ? 'application/vnd.google-apps.document' : 'text/plain',
    });
  };
  const { driveEndpoint, driveJson, Issue, oauthIssuer } = endpoint(JSON.parse(source('claude-client.json')), api);
  const post = async (path, data = {}, status = 200, who = 'a', origin = oauthIssuer, workspace) => {
    const url = new URL('/api/drive/' + path, oauthIssuer);
    const callback = path.startsWith('callback');
    const headers = who ? { 'oai-authenticated-user-id': who } : {};
    if (workspace) headers['X-Ieum-Workspace'] = workspace;
    const options = callback
      ? { headers }
      : {
          headers: { ...headers, Origin: origin, 'Content-Type': 'application/json' },
          method: 'POST',
          body: JSON.stringify(data),
        };
    let response;
    try {
      response = await driveEndpoint(new Request(url, options), env, url);
    } catch (error) {
      if (!(error instanceof Issue)) throw error;
      response = Response.json({ error: error.message }, { status: error.code });
    }
    assert.equal(response.status, status, path.split('?')[0]);
    if (status === 303) return response.headers.get('location').split('?drive=')[1];
    const text = await response.text();
    assert.doesNotMatch(text, /fixture-secret|test-refresh|test-access|private response/);
    return JSON.parse(text);
  };
  const start = async () => {
    const url = new URL((await post('start')).url);
    assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
    assert.equal(url.searchParams.get('scope'), scope);
    assert.equal(url.searchParams.get('access_type'), 'offline');
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    state.challenge = url.searchParams.get('code_challenge');
    return 'callback?state=' + url.searchParams.get('state') + '&code=fixture';
  };
  const connect = async () => {
    await post('configure', credentials);
    assert.equal(await post(await start(), {}, 303), 'connected');
  };
  return { db, objects, env, state, post, start, connect, oauthIssuer, driveJson };
}

test('Drive is owner-only, same origin, with no fallback to user-provided servers', async (t) => {
  const { env, post, state } = fixture(t);
  await post('start', {}, 401, null);
  await post('configure', credentials, 403, 'a', 'https://other.invalid');
  await post('status?access_token=unknown', {}, 400);
  await post('configure', { ...credentials, client_id: 'https://other.invalid' }, 400);
  await post('import', { id: 1, drive_id: 'unknown' }, 503);
  assert.equal((await post('status')).can_configure, true);
  delete env.GOOGLE_DRIVE_TOKEN_KEY;
  assert.equal((await post('status')).can_configure, false);
  await post('configure', credentials, 409);
  assert.equal(state.requests.length, 0);
});
test('Drive consent is single-use, owner-bound and protected by PKCE, with secrets encrypted at rest', async (t) => {
  const { post, start, state, db } = fixture(t);
  await post('configure', credentials);
  const callback = await start();
  assert.equal((await post('status')).pending, true);
  await post('configure', credentials, 409);
  await post('forget', {}, 409);
  assert.equal(await post(callback, {}, 303, 'b'), 'failed');
  assert.equal(state.requests.length, 0);
  assert.equal(await post(callback, {}, 303), 'connected');
  assert.equal(await post(callback, {}, 303), 'failed');
  assert.equal(state.requests.length, 1);
  await post('configure', credentials, 409);
  await post('forget', {}, 409);
  const row = db.prepare('SELECT * FROM ieum_drive').get();
  assert.ok(row.token_box && row.client_box && !row.verifier && !row.state_hash);
  assert.doesNotMatch(JSON.stringify(row), /test-refresh|test-access|fixture-secret|test-client/);
  assert.equal((await post('status', {}, 200, 'b')).connected, false);
  await post('list', {}, 503, 'b');
  db.exec(
    "INSERT INTO ieum_drive(owner,client_box,token_box) SELECT 'b',client_box,token_box FROM ieum_drive WHERE owner='a'",
  );
  await post('list', {}, 409, 'b');
  assert.equal(state.requests.length, 1);
  assert.deepEqual(await post('disconnect'), { ok: true, revoked: true });
  assert.equal((await post('status')).custom_client, true);
  await post('forget');
  assert.equal((await post('status')).configured, false);
});
test('Drive imports only into own jobs, converts Google docs, bounds downloads and creates private copies', async (t) => {
  const { post, state, connect, db } = fixture(t);
  await connect();
  const list = await post('list', { page_token: 'a&fields=extra' });
  assert.equal(list.files[0].size, 4);
  assert.equal(list.next_page_token, 'more');
  assert.equal(state.requests.at(-1).searchParams.get('pageToken'), 'a&fields=extra');
  const before = state.requests.length;
  await post('configure', credentials, 200, 'b');
  await post('import', { id: 1, drive_id: 'https://other.invalid' }, 400);
  await post('import', { id: 1, drive_id: 'note' }, 404, 'b');
  await post('import', { id: 99, drive_id: 'note' }, 404);
  assert.equal(state.requests.length, before);
  const { file } = await post('import', { id: 1, drive_id: 'note', roles: ['duet'] });
  assert.deepEqual(file.roles, []);
  assert.equal(file.kind, 'source');
  assert.equal((await post('import', { id: 1, drive_id: 'doc' })).file.name, '문서.docx');
  await post('import', { id: 1, drive_id: 'missing' }, 403);
  await post('import', { id: 1, drive_id: 'hostile' }, 502);
  await post('import', { id: 1, drive_id: 'huge' }, 413);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ieum_file').get().n, 2);
  await post('export', { file_id: file.file_id }, 404, 'b');
  const output = await post('export', { file_id: file.file_id, parents: ['x'], role: 'anyone' });
  assert.equal(output.url, 'https://drive.google.com/file/d/copy/view');
  assert.match(state.upload, /안내.txt/);
  assert.match(state.upload, /\r\n\r\ntext\r\n/);
  assert.doesNotMatch(state.upload, /parents|permissions|anyone/);
});
test('구글 드라이브: 403은 까닭을 나눠 알리고, 구글의 답 원문은 내보내지 않는다', async (t) => {
  const { post, connect, state } = fixture(t);
  await connect();
  const no = (error, status = 403) => () => Response.json({ error: { code: status, message: 'private response', ...error } }, { status });
  const why = async (answer, status, path = 'list', data = {}) => {
    state.answer = (url) => (url.origin === 'https://www.googleapis.com' ? answer(url) : null);
    const { error } = await post(path, data, status);
    state.answer = null;
    return error;
  };
  const reason = (reason) => no({ errors: [{ domain: 'usageLimits', reason, message: 'private response' }] });
  assert.match(await why(reason('accessNotConfigured'), 409), /Google Cloud에서 .*Google Drive API.*사용 설정/);
  assert.match(await why(no({ status: 'PERMISSION_DENIED', details: [{ reason: 'SERVICE_DISABLED' }] }), 409), /Google Drive API/);
  for (const code of ['userRateLimitExceeded', 'rateLimitExceeded', 'dailyLimitExceeded'])
    assert.match(await why(reason(code), 429), /요청이 많아 .*잠시 뒤/, code);
  assert.match(await why(no({}, 429), 429), /요청이 많아 .*잠시 뒤/);
  assert.match(await why(reason('storageQuotaExceeded'), 409), /저장 공간이 부족/);
  // 허용하지 않은 파일, 모르는 까닭, 읽을 수 없는 답은 전처럼 파일 허용을 보라고 한다.
  for (const answer of [reason('insufficientFilePermissions'), no({ errors: 'x', details: [null] }), () => new Response('<html>private response', { status: 403 }), () => new Response(broken().body, { status: 403 }), () => new Response('x'.repeat(70000), { status: 403 })])
    assert.equal(await why(answer, 403, 'import', { id: 1, drive_id: 'note' }), '이음에 접근을 허용한 Google Drive 파일인지 확인하세요.');
});
test('구글 드라이브: 답을 받다 끊기면 저장소가 아니라 연결이 끊겼다고 말한다', async (t) => {
  const { post, connect, state, driveJson } = fixture(t);
  await connect();
  const cut = { error: '이음과 Google Drive 사이의 연결이 끊겼습니다. 잠시 뒤 다시 하세요.' };
  const drop = () => { throw new TypeError('fetch failed'); };
  for (const lose of [broken, drop]) {
    state.answer = (url) => (url.pathname === '/token' ? lose() : null);
    assert.deepEqual(await post('list', {}, 502), cut);
    state.answer = (url) => (url.pathname === '/drive/v3/files' ? lose() : null);
    assert.deepEqual(await post('list', {}, 502), cut);
    state.answer = (url) => (url.searchParams.get('alt') === 'media' ? lose() : null);
    assert.deepEqual(await post('import', { id: 1, drive_id: 'note' }, 502), cut);
  }
  // 이 도우미를 함께 쓰는 비서 깨우기는 이름으로 시간 초과를 가린다.
  await assert.rejects(driveJson(broken(), 4096), { name: 'TimeoutError' });
});
test('구글 드라이브: 보낸 뒤 답을 잃으면 먼저 드라이브를 확인하라고 하고, 분명한 거절은 전처럼 말한다', async (t) => {
  const { post, connect, state } = fixture(t);
  await connect();
  const { file } = await post('import', { id: 1, drive_id: 'note' });
  let saved = 0;
  const send = async (answer, status) => {
    state.answer = (url) => (url.pathname.startsWith('/upload/') ? (saved++, answer()) : null);
    return (await post('export', { file_id: file.file_id }, status)).error;
  };
  const lost = 'Google Drive에 이미 저장됐을 수도 있습니다. 먼저 Google Drive를 확인하고, 파일이 없을 때만 다시 보내세요.';
  for (const answer of [() => { throw new DOMException('t', 'TimeoutError'); }, broken, () => new Response('x', { status: 503 }), () => new Response('<html>'), () => Response.json({})])
    assert.equal(await send(answer, 502), lost);
  assert.equal(saved, 5, '스스로 다시 보내지 않는다');
  const full = () => Response.json({ error: { errors: [{ reason: 'storageQuotaExceeded' }] } }, { status: 403 });
  assert.match(await send(full, 409), /저장 공간이 부족/);
  for (const [status, code] of [[400, 502], [401, 409], [403, 403], [429, 429], [302, 502]])
    assert.notEqual(await send(() => new Response(null, { status }), code), lost, String(status));
  // 보내기 전에 끊긴 것은 저장되지 않았다.
  state.answer = (url) => (url.pathname === '/token' ? broken() : null);
  assert.match((await post('export', { file_id: file.file_id }, 502)).error, /연결이 끊겼습니다/);
});
test('Drive cancellation, expiry, excess scope and interrupted consent cannot connect', async (t) => {
  const { post, start, db, env, state } = fixture(t);
  env.GOOGLE_DRIVE_CLIENT_ID = credentials.client_id;
  env.GOOGLE_DRIVE_CLIENT_SECRET = credentials.client_secret;
  await post('configure', credentials, 409);
  const cancelled = await start();
  assert.equal(await post(cancelled.replace('code=fixture', 'error=access_denied'), {}, 303), 'cancelled');
  assert.equal(await post(cancelled, {}, 303), 'failed');
  const expired = await start();
  db.exec('UPDATE ieum_drive SET state_until=1');
  assert.equal(await post(expired, {}, 303), 'failed');
  assert.equal(state.requests.length, 0);
  state.scope = 'https://www.googleapis.com/auth/drive';
  assert.equal(await post(await start(), {}, 303), 'failed');
  state.scope = scope;
  state.duringAuth = () => post('disconnect');
  assert.equal(await post(await start(), {}, 303), 'failed');
  assert.equal((await post('status')).connected, false);
});
test('Drive local disconnect succeeds even if Google revocation fails and an invalid grant requires consent again', async (t) => {
  const { post, connect, state, start } = fixture(t);
  await connect();
  state.expired = true;
  await post('list', {}, 409);
  assert.equal((await post('status')).connected, false);
  state.expired = false;
  assert.equal(await post(await start(), {}, 303), 'connected');
  state.revoked = false;
  assert.equal((await post('disconnect')).revoked, false);
  await post('list', {}, 409);
});

test('Drive offers upload, owner-only link instructions and existing OAuth choices without exposing metadata', async () => {
  const view = compileFunction(
    readFileSync('ui/files.js', 'utf8') +
      `
    return async function show(room, status) {
      fileRoom = room;
      libraryApi = async (target, data, op) => {
        if (op !== 'status' || target !== room) throw Error('Unexpected request');
        return status;
      };
      let html;
      libraryScreen = (target, title, body) => { html = body; };
      await drivePanel(room);
      return {html, setup: () => {driveSetup(room); return html;}, choices: driveChoices(room)};
    }`,
    ['action', 'h', 'isOwner', 'location'],
  );
  const origin = 'https://example.test';
  const show = (owner, upload, status) =>
    view(
      (text, act, icon, cls, extra) => text + extra,
      String,
      () => owner,
      { origin },
    )({ id: 7, title: 'private-title', canUpload: upload }, status);
  const first = await show(true, true, { can_configure: true, redirect_uri: origin + '/api/drive/callback' });
  assert.match(first.html, /파일 올리기/);
  assert.match(first.html, /Drive 링크 추가/);
  assert.match(first.html, /업무 #7/);
  assert.match(first.html, /roles=\[\]/);
  assert.match(first.html, /https:\/\/example\.test/);
  assert.doesNotMatch(first.html, /private-title|drive-client-secret/);
  assert.match(first.setup(), /설정 없이 자료 추가하기/);
  assert.match(first.setup(), /Google 계정 이메일이나 로그인 비밀번호/);
  assert.equal((await show(false, true, {})).choices, '');
  assert.equal((await show(true, false, {})).choices, '');
  const central = await show(true, true, { configured: true, can_configure: false });
  assert.match(central.html, /Google 계정 연결/);
  assert.doesNotMatch(central.html, /Google OAuth 최초 설정/);
  const checking = await show(true, true, { configured: true, pending: true, processing: true });
  assert.match(checking.html, /Google 승인 처리 중/);
  assert.match(checking.html, /연결 상태 확인/);
  assert.doesNotMatch(checking.html, /다시 시작|승인 요청 취소|연결 해제|인증 설정 삭제/);
  const expired = await show(true, true, { configured: true, expired: true });
  assert.match(expired.html, /만료되었습니다/);
  assert.match(expired.html, /Google 계정 연결/);
  const existing = await show(true, true, { configured: true, can_configure: false, custom_client: true });
  assert.match(existing.html, /인증 설정 삭제/);
  const connected = await show(true, true, { configured: true, connected: true, custom_client: true });
  assert.doesNotMatch(connected.html, /인증 설정 삭제/);
});

test('Drive retry replaces only the selected request, never an exchange or a connected account', async (t) => {
  const { post, start, state, oauthIssuer } = fixture(t);
  const workspace = createHash('sha256')
    .update('ieum-compose-v1/' + oauthIssuer + '/a')
    .digest('hex');
  await post('configure', credentials, 200, 'a', oauthIssuer, workspace);
  await post('start', {}, 401, 'b', oauthIssuer, workspace);
  const old = await start();
  const pending = await post('status');
  assert.ok(pending.pending && !pending.processing && !pending.expired);
  assert.ok(pending.expires_at > Date.now() / 1000 && pending.expires_at <= Date.now() / 1000 + 600);
  assert.doesNotMatch(JSON.stringify(pending), /accounts.google.com|state_hash|verifier|token_box/);
  const first = { revision: pending.revision };
  const fresh = await post('start', first);
  const params = new URL(fresh.url).searchParams;
  const callback = 'callback?state=' + params.get('state') + '&code=fixture';
  state.challenge = params.get('code_challenge');
  const current = { revision: fresh.revision };
  assert.notDeepEqual(first, current);
  assert.equal((await post('status')).revision, current.revision);
  await post('start', first, 409);
  await post('cancel', first, 409);
  await post('cancel', current, 409, 'b');
  assert.equal(await post(old, {}, 303), 'failed');
  assert.equal(state.requests.length, 0);
  state.duringAuth = async () => {
    const processing = await post('status');
    assert.ok(processing.processing && processing.pending);
    assert.equal(processing.expires_at, null);
    assert.equal(await post(callback, {}, 303), 'failed');
    await post('start', {}, 409);
    await post('cancel', current, 409);
    await post('cancel', { revision: processing.revision }, 409);
  };
  assert.equal(await post(callback, {}, 303), 'connected');
  assert.equal(await post(callback, {}, 303), 'failed');
  await post('start', current, 409);
  await post('start', {}, 409);
  await post('cancel', current, 409);
  await post('disconnect', current, 409);
  await post('disconnect', {}, 409, 'a', oauthIssuer, workspace);
  const connected = await post('status');
  assert.ok(connected.connected && !connected.processing && !connected.pending);
  await post('cancel', { revision: connected.revision }, 409);
  assert.equal(state.requests.length, 1);
  await post('disconnect', { revision: connected.revision }, 200, 'a', oauthIssuer, workspace);
  assert.equal(state.requests.length, 2);
});

test('Drive cancel and expiry preserve the OAuth client, even after an interrupted exchange', async (t) => {
  const { post, start, state } = fixture(t);
  await post('configure', credentials);
  const old = await start();
  await post('cancel', {}, 409);
  await post('cancel', { revision: (await post('status')).revision });
  assert.equal(await post(old, {}, 303), 'failed');
  const cancelled = await post('status');
  assert.ok(cancelled.configured && cancelled.custom_client && !cancelled.pending && !cancelled.connected);
  assert.equal(state.requests.length, 0);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const stale = await start();
  now += 601000;
  const expired = await post('status');
  assert.ok(expired.expired && !expired.pending && !expired.processing);
  assert.equal(await post(stale, {}, 303), 'failed');
  const current = await start();
  let retry;
  state.duringAuth = async () => {
    now += 91000;
    const recovered = await post('status');
    assert.ok(recovered.expired && !recovered.pending && !recovered.processing);
    retry = await start();
  };
  assert.equal(await post(current, {}, 303), 'failed');
  state.duringAuth = null;
  assert.equal(await post(retry, {}, 303), 'connected');
});

test('Drive fallback keeps a validated same-tab link only in the active dialog', async (t) => {
  const { post, oauthIssuer } = fixture(t);
  await post('configure', credentials);
  const storage = [],
    actions = [];
  const room = { id: 7, canUpload: false };
  let html = '',
    onExpiry,
    manual,
    navigated,
    waiting;
  const modal = { addEventListener() {}, querySelector: () => manual };
  const location = {
    origin: oauthIssuer,
    assign(url) {
      assert.match(html, /Google 로그인 열기/);
      navigated = url;
      throw Error('blocked ' + url);
    },
  };
  const view = compileFunction(
    readFileSync('ui/files.js', 'utf8') +
      `
    fileRoom=room;
    libraryApi=async(target,data,op)=>request(op,data);
    libraryScreen=(target,title,body)=>render(body);
    return {panel:()=>drivePanel(room), click:op=>driveOperation(room,op), check:url=>driveAddress(url,true), pending:drivePending};
  `,
    [
      'room',
      'request',
      'render',
      'location',
      'modal',
      'window',
      'sessionStorage',
      'setTimeout',
      'clearTimeout',
      'isOwner',
      'h',
      'action',
    ],
  )(
    room,
    async (op, data) => {
      actions.push(op);
      return post(op, data);
    },
    (body) => {
      html = body;
    },
    location,
    modal,
    { addEventListener() {} },
    { setItem: (...args) => storage.push(args) },
    (fn, delay) => {
      onExpiry = fn;
      waiting = delay;
    },
    () => {},
    () => true,
    (txt) => String(txt).replaceAll('&', '&amp;'),
    (label, event, icon, cls, extra) => label + extra,
  );
  await view.panel();
  await view.click('drive-start');
  assert.ok(navigated && waiting > 0 && waiting <= 600000);
  assert.match(html, /target="_self"/);
  assert.match(html, /Chrome.*Safari/);
  assert.match(html, /Google 로그인 다시 시작/);
  assert.ok(html.includes(navigated.replaceAll('&', '&amp;')));
  assert.deepEqual(storage, [['ieum-drive-job', '7']]);
  assert.doesNotMatch(JSON.stringify(room), /accounts.google.com|code_challenge|state=/);
  const good = navigated;
  for (const bad of [
    good.replace('accounts.google.com', 'accounts.google.com.evil.invalid'),
    good.replace('accounts.google.com', 'user@accounts.google.com'),
    good.replace('https:', 'http:'),
    good.replace('auth?', 'auth/extra?'),
    good.replace('drive.file', 'drive'),
    good.replace(encodeURIComponent(oauthIssuer), encodeURIComponent('https://other.invalid')),
    good + '&state=again',
    good + '#fragment',
    good.replace('S256', 'plain'),
  ])
    assert.equal(view.check(bad), '');
  let removed = false;
  manual = {
    parentElement: {},
    removeAttribute(name) {
      removed = name === 'href';
    },
  };
  onExpiry();
  assert.ok(removed);
  assert.match(manual.parentElement.textContent, /연결 상태/);
  await view.panel();
  assert.match(html, /승인 요청 취소/);
  assert.doesNotMatch(html, /accounts.google.com|Google 로그인 열기/);
  await view.click('drive-start');
  assert.notEqual(navigated, good);
  await view.click('drive-stop');
  assert.match(html, /drive-cancel/);
  assert.doesNotMatch(html, /drive-disconnect/);
  await view.click('drive-cancel');
  assert.deepEqual(actions, ['status', 'start', 'status', 'start', 'cancel', 'status']);
  assert.match(html, /Google 계정 연결/);
});

function driveDebates(t) {
  const fx = fixture(t);
  const add = fx.db
    .prepare(`INSERT INTO ieum_debate(id,owner,participants,status,version,body,request_id,updated)
      VALUES(?,?,'["pickle","duet"]',?,1,'{}',?,1)`);
  add.run(1, 'a', 'open', 'one');
  add.run(2, 'a', 'paused', 'two');
  add.run(3, 'b', 'open', 'other');
  add.run(4, 'a', 'report', 'report');
  add.run(5, 'a', 'final', 'done');
  return fx;
}

test('Drive copies use the selected debate only, including when job and debate file numbers coincide', async (t) => {
  const { db, objects, post, connect, state } = driveDebates(t);
  await connect();
  const input = { id: 1, drive_id: 'note', consent: true };
  const { file: job } = await post('import', input);
  const output = { id: 1, file_id: job.file_id, consent: true };
  const before = state.requests.length;
  await post('debate-import', input, 401, null);
  await post('debate-export', output, 401, null);
  await post('debate-import', { ...input, consent: false }, 403);
  await post('debate-export', { ...output, consent: false }, 403);
  await post('debate-import', { ...input, id: 3 }, 404);
  await post('debate-import', { ...input, id: 5 }, 409);
  await post('debate-import', { ...input, drive_id: 'https://other.invalid' }, 400);
  await post('debate-export', output, 404);
  assert.equal(state.requests.length, before);
  state.download = 'DEBATE-ONLY BYTES';
  const { file } = await post('debate-import', input);
  assert.equal(job.file_id, file.file_id);
  assert.equal(file.sha256, createHash('sha256').update(state.download).digest('hex'));
  assert.equal(file.has_text, true);
  assert.doesNotMatch(
    JSON.stringify(file),
    /drive_url|upload_id|object_key|DEBATE-ONLY|client_box|token_box/,
  );
  const saved = db.prepare('SELECT * FROM ieum_debate_file WHERE file_id=?').get(file.file_id);
  assert.equal(saved.extracted, state.download);
  assert.match(saved.object_key, /^debate\/files\//);
  assert.equal(saved.drive_url, null);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ieum_file').get().n, 1);
  await post('debate-import', input, 409);
  assert.equal(objects.size, 3, 'A duplicate import leaves only the job original, preview and debate file');
  const prior = state.requests.length;
  await post('debate-export', { ...output, id: 2 }, 404);
  await post('debate-export', { ...output, id: 3 }, 404);
  await post('debate-export', { ...output, id: 5 }, 409);
  const source = objects.get(saved.object_key);
  objects.set(
    saved.object_key,
    Uint8Array.from(source, () => 0),
  );
  await post('debate-export', output, 409);
  objects.set(saved.object_key, source);
  assert.equal(state.requests.length, prior);
  await post('export', { ...output, debate: true });
  assert.doesNotMatch(state.upload, /DEBATE-ONLY/);
  const copy = await post('debate-export', { ...output, parents: ['x'], job_id: 1, role: 'anyone' });
  assert.equal(copy.url, 'https://drive.google.com/file/d/copy/view');
  assert.match(state.upload, /DEBATE-ONLY BYTES/);
  assert.doesNotMatch(state.upload, /parents|permissions|anyone|object_key|upload_id/);
  const { file: doc } = await post('debate-import', { ...input, id: 2, drive_id: 'doc' });
  assert.equal(doc.name, '문서.docx');
  await post('debate-export', { ...output, id: 2, file_id: doc.file_id });
  await post('debate-import', { ...input, id: 4 });
  await post('debate-import', { ...input, id: 2, drive_id: 'huge' }, 413);
  await post('debate-import', { ...input, id: 2, drive_id: 'hostile' }, 502);
});

test('Drive debate consent cannot publish after a room closes or export a removed file', async (t) => {
  const { db, objects, post, connect, state } = driveDebates(t);
  await connect();
  const input = { id: 1, drive_id: 'note', consent: true };
  state.duringDownload = () => db.prepare("UPDATE ieum_debate SET status='stopped' WHERE id=1").run();
  await post('debate-import', input, 409);
  assert.equal(objects.size, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ieum_debate_file').get().n, 0);
  state.duringDownload = null;
  const { file } = await post('debate-import', { ...input, id: 2 });
  state.duringRefresh = () => db.prepare('DELETE FROM ieum_debate_file WHERE file_id=?').run(file.file_id);
  await post('debate-export', { id: 2, file_id: file.file_id, consent: true }, 409);
  assert.equal(state.upload, undefined);
  state.duringRefresh = null;
  const { file: report } = await post('debate-import', { ...input, id: 4 });
  state.duringRefresh = () => db.prepare("UPDATE ieum_debate SET status='final' WHERE id=4").run();
  await post('debate-export', { id: 4, file_id: report.file_id, consent: true }, 409);
  assert.equal(state.upload, undefined);
  assert.equal(db.prepare('SELECT count(*) AS n FROM ieum_file').get().n, 0);
});
