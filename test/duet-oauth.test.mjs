// Isolated in-process regression tests. No HTTP client, real account or persistent DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

globalThis.fetch = async () => {
  throw Error('Network calls are disabled in this fixture');
};
const { default: worker } = await import('../dist/server/index.js');
const origin = 'https://ieum.example.invalid';
const resource = origin + '/bridge';
const client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const redirect_uri = 'https://claude.ai/api/mcp/auth_callback';
const scope = 'ieum.duet';
const secret = () => randomBytes(32).toString('base64url');
const digest = (s) => createHash('sha256').update(s).digest('base64url');
const owner = 'local-account-A',
  other = 'local-account-B';
const json = async (response) => {
  try {
    return await response.json();
  } catch {
    throw Error('Expected JSON response, HTTP ' + response.status);
  }
};

function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  const dir = 'drizzle/';
  for (const name of readdirSync(dir)
    .filter((s) => s.endsWith('.sql'))
    .sort())
    sql.exec(readFileSync(dir + name, 'utf8'));
  const DB = {
    prepare(query) {
      const st = sql.prepare(query);
      return {
        bind: (...values) => ({
          first: () => st.get(...values),
          all: () => ({ results: st.all(...values) }),
          run: () => st.run(...values),
        }),
      };
    },
  };
  const send = (path, { who, form, data, bearer } = {}) => {
    const headers = {};
    if (who) headers['oai-authenticated-user-id'] = who;
    if (bearer) headers.Authorization = 'Bearer ' + bearer;
    const post = !!(form || data);
    if (post && path !== '/oauth/token' && path !== '/bridge') headers.Origin = origin;
    if (post) headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json';
    const body = form ? new URLSearchParams(form).toString() : data ? JSON.stringify(data) : undefined;
    const request = new Request(origin + path, {
      method: post ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'manual',
    });
    return worker.fetch(request, { DB });
  };
  const verifier = secret(),
    state = secret();
  const authorize = (who, overrides = {}) =>
    send(
      '/oauth/authorize?' +
        new URLSearchParams({
          response_type: 'code',
          client_id,
          redirect_uri,
          state,
          resource,
          scope,
          code_challenge_method: 'S256',
          code_challenge: digest(verifier),
          ...overrides,
        }),
      { who },
    );
  const consentPage = async () => {
    const response = await authorize(owner);
    assert.equal(response.status, 200);
    const request = (await response.text()).match(
      /<input\b[^>]*\bname=["']request["'][^>]*\bvalue=["']([^"']+)["']/i,
    )?.[1];
    assert.ok(Boolean(request), 'The consent page must bind an opaque request to the signed-in owner');
    return request;
  };
  const consent = (request, who, decision = 'approve') =>
    send('/oauth/consent', { who, form: { request, decision } });
  const issueCode = async () => {
    const response = await consent(await consentPage(), owner);
    assert.ok([302, 303].includes(response.status), 'Consent must redirect to Claude');
    const location = response.headers.get('location');
    assert.ok(Boolean(location), 'Missing OAuth redirect');
    const url = new URL(location, origin);
    assert.ok(url.origin + url.pathname === redirect_uri);
    assert.ok(url.searchParams.get('state') === state);
    const code = url.searchParams.get('code');
    assert.ok(Boolean(code), 'Missing authorization code after approval');
    return code;
  };
  const token = (code, overrides = {}) =>
    send('/oauth/token', {
      form: {
        grant_type: 'authorization_code',
        client_id,
        redirect_uri,
        resource,
        code,
        code_verifier: verifier,
        ...overrides,
      },
    });
  const refresh = (refresh_token, overrides = {}) =>
    send('/oauth/token', {
      form: {
        grant_type: 'refresh_token',
        client_id,
        resource,
        refresh_token,
        ...overrides,
      },
    });
  const issued = async () => {
    const response = await token(await issueCode());
    assert.equal(response.status, 200);
    const pair = await json(response);
    assert.ok(Boolean(pair.access_token && pair.refresh_token));
    assert.ok(/^bearer$/i.test(pair.token_type));
    if (pair.scope !== undefined) assert.ok(pair.scope === scope);
    return pair;
  };
  const tool = async (bearer, name, args = {}, denied = false) => {
    const response = await send('/bridge', {
      bearer,
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      },
    });
    assert.equal(response.status, 200, name);
    const { result } = await json(response);
    if (denied) return assert.ok(result?.isError === true, name + ' must reject this operation');
    assert.ok(result && !result.isError, name + ' should succeed');
    try {
      return JSON.parse(result.content[0].text);
    } catch {
      throw Error('Invalid tool response for ' + name);
    }
  };
  return { sql, send, authorize, consentPage, consent, issueCode, token, refresh, issued, tool };
}

async function noGrant(response) {
  assert.ok(response.status < 500, 'A rejected OAuth request must not crash the worker');
  const destination = new URL(response.headers.get('Location') || '/', origin);
  assert.ok(!destination.searchParams.has('code'), 'Unexpected authorization code');
  const body = await response.text();
  assert.ok(!/name=["']request["']|"(access_token|refresh_token|code)"\s*:/.test(body));
  if (response.status < 400 && response.status >= 300)
    assert.ok(destination.origin === origin || destination.searchParams.has('error'));
}
async function invalidGrant(response) {
  assert.equal(response.status, 400);
  const data = await json(response);
  assert.ok(data.error === 'invalid_grant' && !data.access_token && !data.refresh_token);
}

test('OAuth consent requires the same authenticated owner as the original request', async (t) => {
  const { authorize, consentPage, consent } = setup(t);
  await noGrant(await authorize(null));
  await noGrant(await consent(await consentPage(), null));
  await noGrant(await consent(await consentPage(), other));
  await noGrant(await consent(await consentPage(), owner, 'deny'));
});

test('Duet authorization rejects excess scope, incorrect resource, PKCE downgrade and code reuse', async (t) => {
  const { authorize, issueCode, token } = setup(t);
  for (const overrides of [
    { scope: 'ieum.duet ieum.pickle' },
    { resource: origin + '/mcp' },
    { code_challenge_method: 'plain' },
  ])
    await noGrant(await authorize(owner, overrides));
  await invalidGrant(await token(await issueCode(), { code_verifier: secret() }));
  const fresh = await issueCode();
  assert.equal((await token(fresh)).status, 200);
  await invalidGrant(await token(fresh));
});

test('OAuth refresh replaces both credentials and rejects replay of the previous refresh token', async (t) => {
  const { issued, refresh, tool } = setup(t);
  const old = await issued();
  const response = await refresh(old.refresh_token);
  assert.equal(response.status, 200);
  const current = await json(response);
  assert.ok(Boolean(current.refresh_token && current.refresh_token !== old.refresh_token));
  assert.ok(Boolean(current.access_token && current.access_token !== old.access_token));
  assert.equal((await tool(current.access_token, 'ieum_status')).role, 'duet');
  await invalidGrant(await refresh(old.refresh_token));
});

test('OAuth Duet sees assigned work only and submits once through the local bridge', async (t) => {
  const { issued, send, tool } = setup(t);
  const { access_token: duet } = await issued();
  const lead = await send('/api/key', { who: owner, data: { role: 'pickle' } });
  assert.equal(lead.status, 200);
  const { key: pickle } = await json(lead);
  assert.ok(Boolean(pickle));
  const input = {
    title: '로컬 안내문',
    source: '오후 2시, 40명, 접수 링크 미정',
    request_id: 'pilot',
    roles: ['duet'],
  };
  const { id } = await tool(pickle, 'ieum_create', input);
  const second = await tool(pickle, 'ieum_create', { ...input, request_id: 'dots-only', roles: ['dots'] });
  const unrelated = await send('/api/jobs', { who: other, data: input });
  assert.equal(unrelated.status, 200);
  const foreign = await json(unrelated);
  assert.ok(Number.isInteger(id) && Number.isInteger(foreign.id) && id !== foreign.id);
  const { skill } = await tool(duet, 'ieum_skill');
  assert.equal(skill.role, 'duet');
  const initialized = await json(await send('/bridge', {
    bearer: duet,
    data: { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
  }));
  assert.ok(initialized.result.instructions.includes(skill.instructions));
  const status = await tool(duet, 'ieum_status');
  assert.equal(status.role, 'duet');
  const list = await tool(duet, 'ieum_list');
  assert.deepEqual(list.jobs.map((j) => j.id), [id]);
  const next = await tool(duet, 'ieum_next');
  assert.equal(next.job.id, id);
  const assigned = await tool(duet, 'ieum_get', { id });
  for (const response of [status, list, next, assigned]) assert.deepEqual(response.skill, skill);
  assert.deepEqual(assigned.brief.assignments.map((a) => a.role), ['duet']);
  const source = await json(await send('/api/files', {
    who: owner,
    data: {
      op: 'link',
      id,
      name: '일정',
      drive_url: 'https://docs.google.com/spreadsheets/d/1LocalExampleProject123456789/edit',
      roles: ['duet'],
    },
  }));
  const files = await tool(duet, 'ieum_files', { op: 'list', id });
  assert.deepEqual(files.files.map((file) => file.file_id), [source.file.file_id]);
  assert.deepEqual((await tool(pickle, 'ieum_files', { op: 'list', id })).files, []);
  await tool(duet, 'ieum_files', { op: 'share', file_id: source.file.file_id, roles: ['pickle'] }, true);
  for (const hidden of [second.id, foreign.id]) {
    await tool(duet, 'ieum_files', { op: 'list', id: hidden }, true);
    await tool(duet, 'ieum_get', { id: hidden }, true);
    await tool(duet, 'ieum_submit', { id: hidden, text: '제출 불가' }, true);
  }
  await tool(duet, 'ieum_create', input, true);
  await tool(duet, 'ieum_finalize', { id, text: '역할 제한' }, true);
  const text = '좌석 40석을 확인하고 접수 링크를 확정합니다.';
  await tool(duet, 'ieum_submit', { id, text });
  await tool(duet, 'ieum_submit', { id, text: '덮어쓰기' }, true);
  assert.equal((await tool(duet, 'ieum_next')).job, null);
  assert.deepEqual((await tool(pickle, 'ieum_get', { id })).results, { duet: text });
});

const rpcStatus = {
  jsonrpc: '2.0',
  id: 1,
  method: 'tools/call',
  params: { name: 'ieum_status', arguments: {} },
};
test('Discovery uses exactly the configured resource, hosted client and HTTPS issuer', async (t) => {
  const { send, authorize } = setup(t);
  const response = await send('/bridge', { data: rpcStatus });
  assert.equal(response.status, 401);
  const hdr = response.headers.get('www-authenticate');
  assert.ok(hdr.includes('resource_metadata="' + origin + '/.well-known/oauth-protected-resource/bridge"'));
  const target = await json(await send('/.well-known/oauth-protected-resource/bridge'));
  assert.equal(target.resource, resource);
  assert.deepEqual(target.authorization_servers, [origin]);
  const meta = await json(await send('/.well-known/oauth-authorization-server'));
  assert.equal(meta.issuer, origin);
  assert.equal(meta.client_id_metadata_document_supported, true);
  assert.equal(meta.authorization_endpoint, origin + '/oauth/authorize');
  assert.deepEqual(meta.code_challenge_methods_supported, ['S256']);
  assert.deepEqual(meta.token_endpoint_auth_methods_supported, ['none']);
  for (const params of [
    { redirect_uri: origin + '/' },
    { client_id: origin + '/client' },
    { response_type: 'token' },
    { scope: 'ieum.muse' },
    { state: '' },
  ]) {
    const bad = await authorize(owner, params);
    assert.equal(bad.status, 400);
    assert.ok(!bad.headers.has('location'));
  }
  const login = await authorize(null);
  const link = (await login.text()).match(/href="(\/signin-with-chatgpt\?return_to=[^"]+)"/)?.[1];
  assert.ok(link && new URL(link, origin).searchParams.get('return_to').startsWith('/oauth/authorize?'));
});

test('Consent is short-lived and single-use, access expiry leaves refresh available, reuse invalidates the family', async (t) => {
  const { sql, consentPage, consent, issueCode, issued, token, refresh, tool, send } = setup(t);
  const first = await consentPage();
  sql.prepare('UPDATE ieum_duet_oauth SET pending_until=0').run();
  await noGrant(await consent(first, owner));
  const active = await consentPage();
  assert.equal((await consent(active, owner)).status, 303);
  await noGrant(await consent(active, owner));
  const expired = await issueCode();
  sql.prepare('UPDATE ieum_duet_oauth SET pending_until=0 WHERE issued IS NULL').run();
  await invalidGrant(await token(expired));
  const old = await issued();
  sql.prepare('UPDATE ieum_duet_oauth SET access_until=0').run();
  const probe = async (pair) =>
    (await send('/bridge', { data: rpcStatus, bearer: pair.access_token })).status;
  assert.equal(await probe(old), 401);
  const latest = await json(await refresh(old.refresh_token));
  assert.equal(await probe(latest), 200);
  assert.equal((await tool(latest.access_token, 'ieum_status')).authentication, 'OAuth 2.1');
  await invalidGrant(await refresh(old.refresh_token));
  assert.equal(await probe(latest), 401);
  await invalidGrant(await refresh(latest.refresh_token));
});

test('Owner, client and role revocation boundaries remain independent of existing browser and key', async (t) => {
  const { send, issued, sql, refresh, tool } = setup(t);
  const role = 'duet';
  const current = async (who) =>
    (await json(await send('/api/connections', { who, data: {} }))).agents.find((a) => a.role === role);
  const { key } = await json(await send('/api/key', { who: owner, data: { role } }));
  const oauth = await issued();
  const acct = await current(owner);
  assert.equal(acct.oauth.connections, 1);
  assert.equal(acct.oauth.last_tool_call, null);
  assert.equal((await current(other)).oauth, null);
  const status = await tool(oauth.access_token, 'ieum_status');
  assert.equal(status.authentication, 'OAuth 2.1');
  assert.ok((await current(owner)).oauth.last_tool_call);
  assert.equal((await current(owner)).mcp_seen, null);
  const body = JSON.stringify([await current(owner), sql.prepare('SELECT * FROM ieum_duet_oauth').all()]);
  assert.ok(!body.includes(oauth.access_token) && !body.includes(oauth.refresh_token));
  await send('/api/oauthoff', { who: other, data: { role } });
  assert.equal((await send('/api/oauthoff', { who: owner, data: { role: 'pickle' } })).status, 400);
  assert.equal((await tool(oauth.access_token, 'ieum_status')).role, role);
  await send('/api/browseroff', { who: owner, data: { role } });
  assert.equal((await tool(oauth.access_token, 'ieum_status')).role, role);
  const revoke = await send('/api/oauthoff', { who: owner, data: { role } });
  assert.equal(revoke.status, 200);
  assert.equal((await current(owner)).oauth, null);
  assert.equal((await send('/bridge', { data: rpcStatus, bearer: oauth.access_token })).status, 401);
  await invalidGrant(await refresh(oauth.refresh_token));
  assert.equal((await tool(key, 'ieum_status')).role, role);
  const again = await issued();
  await send('/api/keyoff', { who: owner, data: { role } });
  assert.equal((await tool(again.access_token, 'ieum_status')).role, role);
  assert.equal(
    (await send('/oauth/revoke', { form: { token: again.refresh_token, client_id } })).status,
    200,
  );
  assert.equal((await current(owner)).oauth, null);
  await invalidGrant(await refresh(again.refresh_token));
});
