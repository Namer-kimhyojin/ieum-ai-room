// Isolated in-process regression tests. No HTTP client, real account or persistent DB.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture as projectFixture, owner, other, pickleMakes, worker } from './project-fixture.mjs';
import { createHash, randomBytes } from 'node:crypto';

const origin = 'https://ieum.example.invalid';
const resource = origin + '/bridge';
const client_id = 'https://claude.ai/oauth/mcp-oauth-client-metadata';
const redirect_uri = 'https://claude.ai/api/mcp/auth_callback';
const scope = 'ieum.duet';
const secret = () => randomBytes(32).toString('base64url');
const digest = (s) => createHash('sha256').update(s).digest('base64url');
const json = async (response) => {
  try {
    return await response.json();
  } catch {
    throw Error('Expected JSON response, HTTP ' + response.status);
  }
};

function setup(t, beforeUpgrade) {
  const project = projectFixture(t, beforeUpgrade);
  pickleMakes(project.sql, owner);
  const { DB } = project.env;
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
  return { project, sql: project.sql, send, authorize, consentPage, consent, issueCode, token, refresh, issued, tool };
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
  const { sql, issued, refresh, tool } = setup(t);
  const old = await issued();
  const response = await refresh(old.refresh_token);
  assert.equal(response.status, 200);
  const current = await json(response);
  assert.ok(Boolean(current.refresh_token && current.refresh_token !== old.refresh_token));
  assert.ok(Boolean(current.access_token && current.access_token !== old.access_token));
  assert.equal((await tool(current.access_token, 'ieum_status')).role, 'duet');
  // 답을 놓친 앱이 60초 안에 다시 보내면 같은 새 토큰을 받는다. 지나서 다시 쓰면 연결을 끊는다.
  const { expires_in, ...retried } = await json(await refresh(old.refresh_token));
  assert.deepEqual({ ...retried, expires_in: current.expires_in }, current);
  assert.ok(expires_in > 3500 && expires_in <= 3600);
  sql.prepare('UPDATE ieum_duet_oauth SET refreshed=refreshed-61').run();
  await invalidGrant(await refresh(old.refresh_token));
  await invalidGrant(await refresh(current.refresh_token));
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
  const firstApproval = await consent(active, owner);
  assert.equal(firstApproval.status, 303);
  // Approving the same request again issues a new code; the earlier one stops working.
  const secondApproval = await consent(active, owner);
  assert.equal(secondApproval.status, 303);
  const codeOf = (r) => new URL(r.headers.get('Location')).searchParams.get('code');
  assert.notEqual(codeOf(firstApproval), codeOf(secondApproval));
  await invalidGrant(await token(codeOf(firstApproval))); // replaced
  assert.equal((await token(codeOf(secondApproval))).status, 200);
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
  sql.prepare('UPDATE ieum_duet_oauth SET refreshed=refreshed-61').run();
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

test('T30 · Duet expiry, lost refresh reply and reconnection never switch to a key or reassign a stage', async (t) => {
  const { project: f, send, tool, refresh, issued } = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const role = 'duet';
  const agent = async () => (await f.api('/api/connections', {})).agents.find((a) => a.role === role);
  const backup = await f.role(role);
  const original = await issued();
  const prepared = await f.authorize(await f.save(), role);
  const spec = prepared.plan.steps.find((s) => s.id === 'docx');
  const p = await f.assign(prepared, [spec]);
  const get = { action: 'get', id: p.id, step_id: spec.id };
  const submit = f.act(p, spec.id, 'submit', { text: '14시 실습 안내' });
  const read = (pair) => tool(pair.access_token, 'ieum_project', get);
  const checkBlocked = async (pair) => {
    for (const args of [get, submit]) {
      const response = await send('/bridge', {
        bearer: pair.access_token,
        data: { ...rpcStatus, params: { name: 'ieum_project', arguments: args } },
      });
      assert.equal(response.status, 401);
      assert.match(response.headers.get('www-authenticate'), /invalid_token/);
      assert.doesNotMatch(await response.text(), /시민회관|14시 실습 안내/);
    }
  };
  now += (original.expires_in - 1) * 1000;
  assert.equal((await read(original)).fields.place, p.input.place);
  now += 1000;
  await checkBlocked(original);
  const expired = await agent();
  assert.equal(expired.oauth.access_expired, true);
  assert.equal(expired.oauth.last_refresh, null);
  assert.equal(expired.oauth.refresh_available, true);
  assert.equal(expired.mcp_seen, null);

  // A valid rotation changes only the short-lived credentials. A client
  // that lost a later rotation response may present the old refresh token.
  const wrongTarget = await refresh(original.refresh_token, { resource: origin + '/mcp' });
  assert.equal(wrongTarget.status, 400);
  assert.equal((await agent()).oauth.last_refresh, null);
  const current = await json(await refresh(original.refresh_token));
  assert.equal((await agent()).oauth.last_refresh, Math.floor(now / 1000));
  assert.equal((await agent()).oauth.access_expired, false);
  assert.equal((await read(current)).generation, p.steps[0].generation);
  now += current.expires_in * 1000;
  await checkBlocked(current);
  const rotated = await json(await refresh(current.refresh_token));
  now += 61000;
  const failed = await refresh(current.refresh_token);
  assert.equal(failed.status, 400);
  const error = await json(failed);
  assert.equal(error.error, 'invalid_grant');
  assert.equal(error.reauthorization_required, true);
  assert.equal(error.retryable, false);
  assert.ok(!error.access_token && !error.refresh_token);
  await checkBlocked(rotated);
  const held = await f.get(p);
  assert.equal(held.capabilities.duet.allowed, false);
  assert.equal(held.version, p.version);
  assert.deepEqual(held.steps, p.steps);
  assert.equal((await agent()).oauth, null);
  assert.equal((await agent()).mcp_seen, null);
  // Explicitly using the surviving key cannot inherit the earlier consent.
  await backup(get, true);
  await backup(submit, true);

  const replacement = await issued();
  assert.equal((await agent()).oauth.last_refresh, null);
  await tool(replacement.access_token, 'ieum_project', get, true);
  const rebound = await f.assign(await f.authorize(held, role), [spec]);
  assert.ok((await read(replacement)).generation > p.steps[0].generation);
  await tool(replacement.access_token, 'ieum_project', submit, true);
  await tool(
    replacement.access_token,
    'ieum_project',
    f.act(rebound, spec.id, 'submit', { text: submit.text }),
  );
  const saved = await f.get(p);
  assert.equal(saved.steps[0].result, submit.text);
  assert.equal(saved.steps[0].status, 'submitted');
  assert.equal(saved.events.filter((e) => e.action === 'submit').length, 1);
});

test('T30 · upgrading a legacy Duet grant retains its authorization and records only a later successful rotation', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const prior = setup(t);
  const old = await prior.issued();
  await prior.tool(old.access_token, 'ieum_status');
  // Restore a synthetic, already-authorized row into the old schema before
  // applying the remaining SQL migrations in sequence.
  const migrated = setup(t, (sql) => {
    const columns = sql
      .prepare('PRAGMA table_info(ieum_duet_oauth)')
      .all()
      .map((c) => c.name);
    assert.ok(!columns.includes('refreshed'));
    const stored = prior.sql.prepare('SELECT * FROM ieum_duet_oauth').get();
    sql
      .prepare('INSERT INTO ieum_duet_oauth VALUES (' + columns.map(() => '?').join(',') + ')')
      .run(...columns.map((key) => stored[key]));
  });
  const summary = async (who = owner) => {
    const response = await migrated.send('/api/connections', { who, data: {} });
    return (await json(response)).agents.find((a) => a.role === 'duet').oauth;
  };
  const before = await summary();
  assert.equal(before.connections, 1);
  assert.ok(before.last_tool_call);
  assert.equal(before.last_refresh, null);
  now += old.expires_in * 1000;
  assert.equal((await summary()).access_expired, true);
  const rotated = await json(await migrated.refresh(old.refresh_token));
  const restored = await summary();
  assert.equal(restored.last_refresh, Math.floor(now / 1000));
  assert.equal(restored.last_tool_call, before.last_tool_call);
  assert.equal(restored.authorized_at, before.authorized_at);
  assert.equal(await summary(other), null);
  assert.equal((await migrated.tool(rotated.access_token, 'ieum_status')).role, 'duet');
});

test('끝난 연결 · 30일 쉰 듀엣 승인으로는 제작을 맡지 못하고, 키로도 붙어 있으면 맡긴 허락이 그대로다', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  for (const withKey of [false, true]) {
    const { project: f, issued } = setup(t);
    if (withKey) await f.role('duet');
    await issued();
    const p = await f.authorize(await f.save(), 'duet');
    const allowed = async () => (await f.get(p)).capabilities.duet.allowed;
    now += 2 * 3600 * 1000;
    assert.equal(await allowed(), true, '한 시간이 지난 것은 앱이 갱신한다');
    now += 31 * 86400 * 1000;
    assert.equal(await allowed(), withKey);
  }
});
