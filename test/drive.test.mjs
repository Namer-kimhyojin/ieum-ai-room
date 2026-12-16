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
    ['workflow.js', 'extract.js', 'files.js', 'drive.js'].map(source).join('\n') +
    '\nreturn {driveEndpoint,Issue,oauthIssuer};',
  ['claudeDocument', 'fetch'],
);
const scope = 'https://www.googleapis.com/auth/drive.file';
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
      return new Response('text');
    }
    return Response.json({
      id,
      name: id === 'doc' ? '문서' : '안내.txt',
      mimeType: id === 'doc' ? 'application/vnd.google-apps.document' : 'text/plain',
    });
  };
  const { driveEndpoint, Issue, oauthIssuer } = endpoint(JSON.parse(source('claude-client.json')), api);
  const post = async (path, data = {}, status = 200, who = 'a', origin = oauthIssuer) => {
    const url = new URL('/api/drive/' + path, oauthIssuer);
    const callback = path.startsWith('callback');
    const headers = who ? { 'oai-authenticated-user-id': who } : {};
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
  return { db, env, state, post, start, connect };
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
  const existing = await show(true, true, { configured: true, can_configure: false, custom_client: true });
  assert.match(existing.html, /인증 설정 삭제/);
  const connected = await show(true, true, { configured: true, connected: true, custom_client: true });
  assert.doesNotMatch(connected.html, /인증 설정 삭제/);
});
