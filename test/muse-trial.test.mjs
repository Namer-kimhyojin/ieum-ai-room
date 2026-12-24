// In-process Worker, synthetic clients and a fresh in-memory D1 fixture for every test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixture as projectFixture, owner, other, pickleMakes, worker } from './project-fixture.mjs';
import { createHash, randomBytes } from 'node:crypto';

const origin = 'https://ieum.example.invalid';
const trial = {
  path: '/muse',
  scope: 'ieum.muse.status',
  publicId: 'ieum-muse-status',
  field: 'muse_oauth_trial',
};
const work = {
  path: '/muse-work',
  scope: 'ieum.muse.work',
  publicId: 'ieum-muse-work',
  field: 'muse_oauth_work',
};
const redirect_uri = 'https://agent.meta.ai/api/hatch/oauth/callback';
const random = () => randomBytes(32).toString('base64url');
const methods = ['none', 'client_secret_basic', 'client_secret_post'];

async function json(response, expected = 200) {
  assert.equal(response.status, expected);
  return response.json();
}

function setup(t, BUCKET) {
  const project = projectFixture(t);
  pickleMakes(project.sql, owner);
  const { DB } = project.env;
  function send(path, { who, data, form, auth } = {}) {
    const headers = {};
    if (who) headers['oai-authenticated-user-id'] = who;
    if (auth) headers.Authorization = auth;
    if (path.startsWith('/api/') || path.endsWith('/consent')) headers.Origin = origin;
    if (data || form)
      headers['Content-Type'] = form ? 'application/x-www-form-urlencoded' : 'application/json';
    const body = form ? new URLSearchParams(form).toString() : JSON.stringify(data);
    if (body) headers['Content-Length'] = String(Buffer.byteLength(body));
    return worker.fetch(
      new Request(origin + path, {
        method: body ? 'POST' : 'GET',
        headers,
        body,
        redirect: 'manual',
      }),
      { DB, BUCKET },
    );
  }
  const admin = (path, data = {}, who = owner) => send('/api/' + path, { who, data });
  const setupStatus = async (who = owner) => {
    const response = await json(
      await send('/mcp', {
        who,
        data: {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'ieum_setup', arguments: { role: 'muse' } },
        },
      }),
    );
    return JSON.parse(response.result.content[0].text);
  };
  const surface = (profile) => oauthFixture(send, admin, profile);
  return { project, send, admin, setupStatus, ...surface(trial), work: surface(work) };
}

function oauthFixture(send, admin, { path, scope, publicId, field }) {
  const issuer = origin + path,
    resource = issuer + '/bridge';
  async function summary(who = owner) {
    const { agents } = await json(await admin('connections', {}, who));
    return agents.find((a) => a.role === 'muse')[field];
  }
  const rpc = (bearer, name = 'ieum_status', args = {}, endpoint = path + '/bridge') =>
    send(endpoint, {
      auth: bearer && 'Bearer ' + bearer,
      data: {
        jsonrpc: '2.0',
        id: 1,
        method: name ? 'tools/call' : 'tools/list',
        params: name ? { name, arguments: args } : {},
      },
    });
  const register = (overrides = {}) =>
    send(path + '/register', {
      data: {
        client_name: 'Muse fixture',
        redirect_uris: [redirect_uri],
        response_types: ['code'],
        grant_types: ['authorization_code', 'refresh_token'],
        token_endpoint_auth_method: 'none',
        scope,
        ...overrides,
      },
    });
  async function client(method = 'none', manual = false) {
    const registration = manual
      ? { client_id: publicId, redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' }
      : await json(await register({ token_endpoint_auth_method: method }), 201);
    const { client_id, client_secret } = registration;
    assert.deepEqual(registration.redirect_uris, [redirect_uri]);
    assert.ok(client_id);
    assert.equal(registration.token_endpoint_auth_method, method);
    assert.equal(Boolean(client_secret), method !== 'none');
    const state = random(),
      verifier = random();
    function authorize(who = owner, overrides = {}) {
      const params = new URLSearchParams({
        response_type: 'code',
        client_id,
        redirect_uri,
        state,
        scope,
        resource,
        code_challenge_method: 'S256',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        ...overrides,
      });
      return send(path + '/authorize?' + params, { who });
    }
    async function pending() {
      const response = await authorize();
      assert.equal(response.status, 200);
      const request = (await response.text()).match(/name=["']request["'][^>]*value=["']([^"']+)["']/i)?.[1];
      assert.ok(request, 'Missing consent request');
      return request;
    }
    const consent = (request, who = owner, decision = 'approve') =>
      send(path + '/consent', { who, form: { request, decision } });
    async function code() {
      const response = await consent(await pending());
      assert.ok([302, 303].includes(response.status));
      const target = new URL(response.headers.get('location'));
      assert.equal(target.origin + target.pathname, redirect_uri);
      assert.equal(target.searchParams.get('state'), state);
      assert.equal(target.searchParams.get('iss'), issuer);
      assert.ok(target.searchParams.get('code'));
      return target.searchParams.get('code');
    }
    function post(endpoint, params, secret = client_secret) {
      const form = { ...params };
      let auth;
      if (method === 'client_secret_basic')
        auth = 'Basic ' + Buffer.from(client_id + ':' + secret).toString('base64');
      else {
        form.client_id = client_id;
        if (method === 'client_secret_post') form.client_secret = secret;
      }
      return send(path + '/' + endpoint, { form, auth });
    }
    const exchange = (code, overrides = {}, secret) =>
      post(
        'token',
        {
          grant_type: 'authorization_code',
          code,
          redirect_uri,
          resource,
          code_verifier: verifier,
          ...overrides,
        },
        secret,
      );
    const refresh = (refresh_token, overrides = {}) =>
      post('token', { grant_type: 'refresh_token', refresh_token, resource, ...overrides });
    const revoke = (token) => post('revoke', { token, token_type_hint: 'refresh_token' });
    const issue = async () => json(await exchange(await code()));
    return { authorize, pending, consent, code, exchange, refresh, revoke, issue };
  }
  return { issuer, resource, scope, summary, register, client, rpc };
}

async function denied(response) {
  assert.ok(
    response.status >= 400 && response.status < 500,
    'Expected a client error, got ' + response.status,
  );
  const body = await response.text();
  assert.doesNotMatch(body, /"(?:access_token|refresh_token|client_id)"\s*:/);
}

for (const profile of [trial, work]) {
  test(
    'Discovery and registration are scoped to ' + profile.path + ' and the provider callback',
    async (t) => {
      const fixture = setup(t);
      const { send } = fixture;
      const { issuer, resource, scope, rpc, register } = profile === work ? fixture.work : fixture;
      const challenge = await rpc();
      assert.equal(challenge.status, 401);
      const uri = challenge.headers.get('www-authenticate').match(/resource_metadata="([^"]+)"/)?.[1];
      assert.equal(new URL(uri).origin, origin);
      const metadata = await json(await send(new URL(uri).pathname));
      assert.equal(metadata.resource, resource);
      assert.deepEqual(metadata.authorization_servers, [issuer]);
      assert.deepEqual(metadata.scopes_supported, [scope]);
      const auth = await json(await send('/.well-known/oauth-authorization-server' + profile.path));
      assert.equal(auth.issuer, issuer);
      assert.equal(auth.registration_endpoint, issuer + '/register');
      assert.equal(auth.authorization_endpoint, issuer + '/authorize');
      assert.equal(auth.token_endpoint, issuer + '/token');
      assert.equal(auth.revocation_endpoint, issuer + '/revoke');
      assert.deepEqual(auth.code_challenge_methods_supported, ['S256']);
      for (const method of methods) assert.ok(auth.token_endpoint_auth_methods_supported.includes(method));
      for (const bad of ['http://muse.ai/fixture/callback', 'https://muse.ai.example.org/fixture/callback'])
        await denied(await register({ redirect_uris: [bad] }));
    },
  );
}

test('Consent is single-use, bound to the owner, callback, S256, resource and status scope', async (t) => {
  const { client, summary } = setup(t);
  const { authorize, consent, pending } = await client();
  for (const overrides of [
    { scope: trial.scope + ' ieum.duet' },
    { resource: origin + '/bridge' },
    { resource: '' },
    { code_challenge_method: 'plain' },
    { redirect_uri: redirect_uri + '/other' },
  ])
    await denied(await authorize(owner, overrides));
  const anonymous = await authorize(null);
  assert.doesNotMatch(await anonymous.text(), /name=["']request["']/);
  await denied(await consent(await pending(), null));
  await denied(await consent(await pending(), other));
  const request = await pending();
  const decline = await consent(request, owner, 'deny');
  const callback = new URL(decline.headers.get('location'));
  assert.equal(callback.searchParams.get('error'), 'access_denied');
  assert.ok(!callback.searchParams.has('code'));
  await denied(await consent(request));
  assert.equal(await summary(), null);
});

test('A Muse code cannot be exchanged with the wrong verifier or resource, or used twice', async (t) => {
  const { code, exchange } = await setup(t).client();
  await denied(await exchange(await code(), { code_verifier: random() }));
  await denied(await exchange(await code(), { resource: origin + '/bridge' }));
  await denied(await exchange(await code(), { scope: 'ieum.duet' }));
  const once = await code();
  assert.equal((await exchange(once)).status, 200);
  await denied(await exchange(once));
});

for (const method of methods) {
  test('Muse ' + method + ' authenticates, rotates both tokens and rejects refresh reuse', async (t) => {
    const { project: { sql }, client, rpc, summary } = setup(t);
    const { code, exchange, issue, refresh } = await client(method);
    if (method !== 'none') await denied(await exchange(await code(), {}, random()));
    const pair = await issue();
    assert.ok(pair.access_token && pair.refresh_token);
    assert.equal(pair.scope, trial.scope);
    assert.match(pair.token_type, /^bearer$/i);
    assert.equal((await summary()).last_refresh, null);
    const next = await json(await refresh(pair.refresh_token));
    assert.ok(next.access_token && next.access_token !== pair.access_token);
    assert.ok(next.refresh_token && next.refresh_token !== pair.refresh_token);
    assert.ok((await summary()).last_refresh);
    assert.equal((await rpc(pair.access_token)).status, 401);
    assert.equal((await rpc(next.access_token)).status, 200);
    // 답을 놓친 앱이 60초 안에 다시 보내면 같은 새 토큰을 받는다. 다른 앱은 받지 못하고, 그 시도로 연결이 끊기지도 않는다.
    const again = await json(await refresh(pair.refresh_token));
    assert.deepEqual({ ...again, expires_in: next.expires_in }, next);
    await denied(await (await client(method)).refresh(pair.refresh_token));
    assert.equal((await rpc(next.access_token)).status, 200);
    sql.prepare('UPDATE ieum_muse_trial SET refreshed=refreshed-61').run();
    await denied(await refresh(pair.refresh_token));
    assert.equal((await rpc(next.access_token)).status, 401);
  });
}

test('Trial exposes only status, with no job access or credential crossover to the regular bridge', async (t) => {
  const { send, admin, client, rpc, summary } = setup(t);
  const { key } = await json(await admin('key', { role: 'muse' }));
  const job = {
    title: 'local-only-title',
    source: 'local-only-source',
    request_id: 'fixture',
    roles: ['muse'],
  };
  const { id } = await json(await admin('jobs', job));
  const { access_token } = await (await client()).issue();
  assert.equal((await rpc(key)).status, 401);
  assert.equal((await rpc(access_token, 'ieum_status', {}, '/bridge')).status, 401);
  const listing = await json(await rpc(access_token, null));
  assert.deepEqual(
    listing.result.tools.map((tool) => tool.name),
    ['ieum_status'],
  );
  for (const [name, args] of [
    ['ieum_skill', {}],
    ['ieum_project', { action: 'list' }],
    ['ieum_files', { op: 'list', id }],
    ['ieum_files', { op: 'read', file_id: 1 }],
    ['ieum_list', { details: true }],
    ['ieum_get', { id }],
    ['ieum_next', {}],
    ['ieum_create', job],
    ['ieum_submit', { id, text: 'trial', reviewed: true }],
  ]) {
    const result = await json(await rpc(access_token, name, args));
    assert.ok(result.error || result.result?.isError === true, name);
    assert.doesNotMatch(JSON.stringify(result), /local-only-/);
  }
  const before = await summary();
  assert.ok(before.authorized_at);
  assert.equal(before.connections, 1);
  assert.equal(before.last_tool_call, null);
  const status = await json(await rpc(access_token));
  assert.equal(JSON.parse(status.result.content[0].text).role, 'muse');
  assert.equal(JSON.parse(status.result.content[0].text).manual_submission, undefined);
  assert.equal(JSON.parse(status.result.content[0].text).skill, undefined);
  assert.doesNotMatch(JSON.stringify(status), /local-only-/);
  assert.ok((await summary()).last_tool_call);
  const { jobs } = await json(await send('/api/state', { who: owner }));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].results.muse, null);
});

test('Owner and OAuth revocation disable the trial while leaving the regular key intact', async (t) => {
  const { admin, summary, rpc, client } = setup(t);
  const { issue, revoke, refresh } = await client();
  const { key } = await json(await admin('key', { role: 'muse' }));
  const pair = await issue();
  assert.equal(await summary(other), null);
  assert.equal((await admin('museoauthoff', { role: 'muse' }, other)).status, 200);
  await denied(await admin('museoauthoff', { role: 'duet' }));
  assert.equal((await rpc(pair.access_token)).status, 200);
  assert.equal((await admin('museoauthoff', { role: 'muse' })).status, 200);
  assert.equal(await summary(), null);
  assert.equal((await rpc(pair.access_token)).status, 401);
  await denied(await refresh(pair.refresh_token));
  const renewed = await issue();
  assert.equal((await revoke(renewed.refresh_token)).status, 200);
  assert.equal(await summary(), null);
  assert.equal((await rpc(renewed.access_token)).status, 401);
  await denied(await refresh(renewed.refresh_token));
  assert.equal((await rpc(key, 'ieum_status', {}, '/bridge')).status, 200);
});

test('Owner setup can verify only the latest trial without opening job data', async (t) => {
  const { admin, client, rpc, send, setupStatus } = setup(t);
  await json(await admin('key', { role: 'muse' }));
  const first = await (await client()).issue();
  assert.equal((await rpc(first.access_token)).status, 200);
  const before = await setupStatus();
  assert.ok(before.muse_oauth_trial.last_tool_call && before.muse_key_configured);
  assert.equal((await setupStatus(other)).muse_oauth_trial, null);
  const second = await (await client()).issue();
  const after = await setupStatus();
  assert.equal(after.muse_oauth_trial.connections, 2);
  assert.equal(after.muse_oauth_trial.last_tool_call, null);
  assert.equal(after.jobs, undefined);
  assert.equal((await rpc(second.access_token)).status, 200);
  assert.ok((await setupStatus()).muse_oauth_trial.last_tool_call);
  for (const path of ['/api/state', '/mcp', '/bridge', '/role-api/rpc']) {
    const res = await send(path, { who: owner, auth: 'Bearer ' + second.access_token });
    assert.equal(res.status, 401);
  }
});

test('Registration cannot include wildcard, unrelated, unreviewed or ambiguous callback destinations', async (t) => {
  const { register } = setup(t);
  for (const uri of [
    'https://unknown.muse.ai/callback',
    redirect_uri + '/',
    'https://muse.ai/*',
    'https://muse.ai/cb#x',
    'https://muse.ai:8844/cb',
    'https://user@muse.ai/cb',
    'https://muse.ai/cb?code=x',
    'https://muse.ai/../cb',
  ]) {
    await denied(await register({ redirect_uris: [redirect_uri, uri] }));
  }
  await denied(await register({ grant_types: ['implicit'] }));
  await denied(await register({ scope: 'ieum.duet' }));
});

test('Hosted public ID pins the exact Muse callback, PKCE, signed-in owner and status permission', async (t) => {
  const { client, summary, rpc } = setup(t);
  const { authorize, pending, consent, exchange, refresh } = await client('none', true);
  for (const wrong of [
    'https://not-muse.example/cb',
    redirect_uri + '/',
    redirect_uri + '?return=1',
    redirect_uri.replace('agent.', 'www.'),
    redirect_uri.replace('hatch', 'other'),
  ]) {
    await denied(await authorize(owner, { redirect_uri: wrong }));
  }
  await denied(await authorize(owner, { code_challenge_method: 'plain' }));
  const page = await authorize();
  assert.equal(page.status, 200);
  assert.match(await page.text(), /agent\.meta\.ai/);
  assert.match(page.headers.get('content-security-policy'), /form-action 'self' https:\/\/agent\.meta\.ai https:;/);
  const next = await pending();
  await denied(await consent(next, other));
  assert.equal(await summary(), null);
  const response = await consent(next);
  assert.equal(response.status, 303);
  const target = new URL(response.headers.get('location'));
  assert.equal(target.origin + target.pathname, redirect_uri);
  const code = target.searchParams.get('code');
  assert.ok(code);
  await denied(await exchange(code, { redirect_uri: redirect_uri + '2' }));
  const pair = await json(await exchange(code));
  assert.equal((await summary()).last_tool_call, null);
  assert.equal((await json(await rpc(pair.access_token))).result.structuredContent.trial, true);
  assert.equal((await rpc(pair.access_token, 'ieum_get', {}, '/bridge')).status, 401);
  assert.ok((await summary()).last_tool_call);
  assert.ok((await json(await refresh(pair.refresh_token))).access_token);
});

test('Work OAuth requires its own approval, scope, issuer and PKCE verifier', async (t) => {
  const fixture = setup(t);
  const active = fixture.work;
  const status = await fixture.client('none', true);
  const client = await active.client('none', true);
  for (const overrides of [
    { client_id: trial.publicId },
    { scope: trial.scope },
    { resource: fixture.resource },
    { code_challenge_method: 'plain' },
    { redirect_uri: redirect_uri + '/' },
  ])
    await denied(await client.authorize(owner, overrides));
  await denied(await status.authorize(owner, { scope: work.scope }));
  await denied(await active.register({ scope: trial.scope }));
  const request = await client.pending();
  await denied(await client.consent(request, other));
  await denied(await status.consent(request));
  const rejected = await client.consent(request, owner, 'deny');
  assert.equal(new URL(rejected.headers.get('location')).searchParams.get('error'), 'access_denied');
  await denied(await client.consent(request));
  await denied(await client.exchange(await client.code(), { code_verifier: random() }));
  await denied(await client.exchange(await client.code(), { resource: fixture.resource }));
  assert.equal(await active.summary(), null);
  const pair = await client.issue();
  assert.equal(pair.scope, work.scope);
  assert.equal(await fixture.summary(), null);
  assert.equal(await active.summary(other), null);
  const initial = await active.summary();
  assert.ok(initial.authorized_at);
  assert.equal(initial.connections, 1);
  for (const field of ['last_status', 'last_tool_call', 'last_read', 'last_submit', 'last_refresh'])
    assert.equal(initial[field], null, field);
  const statusResult = (await json(await active.rpc(pair.access_token))).result.structuredContent;
  assert.equal(statusResult.trial, false);
  assert.equal(statusResult.role, 'muse');
  assert.equal(statusResult.manual_submission, 'auto_publish');
  const after = await active.summary();
  assert.ok(after.last_status && after.last_tool_call);
  assert.equal(after.last_read, null);
  assert.deepEqual((await fixture.setupStatus()).muse_oauth_work, after);
  assert.equal((await fixture.setupStatus(other)).muse_oauth_work, null);
  const next = await json(await client.refresh(pair.refresh_token));
  assert.equal((await json(await client.refresh(pair.refresh_token))).refresh_token, next.refresh_token);
  fixture.project.sql.prepare('UPDATE ieum_muse_work SET refreshed=refreshed-61').run();
  await denied(await client.refresh(pair.refresh_token));
});

test('Muse work OAuth can submit a reviewed draft to an existing ordinary assignment only', async (t) => {
  const { admin, send, work: active } = setup(t);
  const job = { request_id: 'existing', title: 'Ordinary task', source: 'Fixture input', roles: ['muse'] };
  const { id } = await json(await admin('jobs', job));
  const unassigned = await json(await admin('jobs', { ...job, request_id: 'other', roles: ['duet'] }));
  const foreign = await json(await admin('jobs', job, other));
  const client = await active.client('none', true);
  const consent = await (await client.authorize()).text();
  assert.match(consent, /일반 업무와 자동 협업/);
  assert.match(consent, /문안별 승인 없이/);
  const { access_token } = await client.issue();
  const call = async (name, args) => (await json(await active.rpc(access_token, name, args))).result;
  const submit = (args) => call('ieum_submit', args);
  const draft = { id, text: 'Reviewed ordinary draft' };
  const approved = { ...draft, reviewed: true };
  const read = async () => (await call('ieum_get', { id })).structuredContent;
  const assigned = await read();
  assert.equal(assigned.automatic, false);
  assert.equal(assigned.muse_submission, 'auto_publish');
  assert.equal((await call('ieum_next')).structuredContent.job, null);
  for (const [args, reason] of [
    [{ ...approved, id: unassigned.id }, /업무를 찾을 수 없습니다/],
    [{ ...approved, id: foreign.id }, /업무를 찾을 수 없습니다/],
  ]) {
    const denied = await submit(args);
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, reason);
  }
  assert.equal((await read()).results.muse, null);
  assert.equal((await active.summary()).last_submit, null);
  for (let attempt = 0; attempt < 2; attempt++)
    assert.deepEqual((await submit(draft)).structuredContent, { ok: true, id });
  assert.equal((await submit({ ...approved, text: 'Replacement' })).isError, true);
  const saved = await read();
  assert.deepEqual(saved.results, { muse: draft.text });
  assert.equal(saved.via.muse, '뮤즈 · MCP OAuth');
  assert.equal(saved.muse_submission, 'submitted');
  assert.equal(saved.automatic, false);
  assert.ok((await active.summary()).last_submit);
  const { jobs } = await json(await send('/api/state', { who: other }));
  assert.equal(jobs[0].results.muse, null);
});

test('Muse work DCR reads assigned tasks only and permits reviewed automatic submissions once', async (t) => {
  const { work: active, admin, setupStatus, send } = setup(t);
  const { access_token } = await (await active.client('client_secret_basic')).issue();
  const { key } = await json(await admin('key', { role: 'pickle' }));
  const listing = await json(await active.rpc(access_token, null));
  assert.deepEqual(listing.result.tools.map((tool) => tool.name).sort(), [
    'ieum_checkin',
    'ieum_debate',
    'ieum_files',
    'ieum_get',
    'ieum_list',
    'ieum_next',
    'ieum_post',
    'ieum_project',
    'ieum_read',
    'ieum_skill',
    'ieum_status',
    'ieum_submit',
    'ieum_thread',
  ]);
  function actor(token, endpoint) {
    return async (name, args = {}, reject = false) => {
      const { result, error } = await json(await active.rpc(token, name, args, endpoint));
      if (reject) return assert.ok(error || result?.isError, name + ' must be denied');
      assert.ok(result && !result.isError, name);
      return result.structuredContent ?? JSON.parse(result.content[0].text);
    };
  }
  const lead = actor(key, '/bridge'),
    call = actor(access_token);
  const { skill } = await call('ieum_skill');
  assert.equal(skill.role, 'muse');
  const initialized = await json(await send(work.path + '/bridge', {
    auth: 'Bearer ' + access_token,
    data: { jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '2025-06-18' } },
  }));
  assert.ok(initialized.result.instructions.includes(skill.instructions));
  assert.deepEqual((await call('ieum_status')).skill, skill);
  assert.deepEqual((await setupStatus()).skill, skill);
  const job = {
    request_id: 'approved',
    title: 'Local job',
    source: 'Fixture input',
    roles: ['muse', 'duet'],
  };
  const { id } = await lead('ieum_create', job);
  await json(await admin('result', { id, role: 'duet', text: 'private-duet-text' }));
  const unassigned = await lead('ieum_create', { ...job, request_id: 'unassigned', roles: ['dots'] });
  const ordinary = await json(await admin('jobs', { ...job, request_id: 'ordinary' }));
  const foreign = await json(await admin('jobs', job, other));
  assert.ok(listing.result.tools.find((t) => t.name === 'ieum_list').inputSchema.properties.count_only);
  assert.deepEqual(await call('ieum_list', { count_only: true }), { role: 'muse', count: 2 });
  assert.deepEqual(await call('ieum_list', { count_only: true, details: true }), { role: 'muse', count: 2 });
  await call('ieum_list', { count_only: 'true' }, true);
  const { jobs, skill: listSkill } = await call('ieum_list', { details: true });
  assert.deepEqual(listSkill, skill);
  assert.deepEqual(jobs.map((row) => row.id).sort(), [id, ordinary.id].sort());
  assert.doesNotMatch(JSON.stringify(jobs), /private-duet-text/);
  const opened = await call('ieum_get', { id: ordinary.id });
  assert.equal(opened.automatic, false);
  assert.deepEqual(opened.skill, skill);
  assert.deepEqual(opened.brief.assignments.map((a) => a.role), ['muse']);
  const { job: next, skill: nextSkill } = await call('ieum_next');
  assert.deepEqual(nextSkill, skill);
  assert.equal(next.id, id);
  assert.equal((await call('ieum_get', { id })).muse_submission, undefined);
  assert.deepEqual(next.results, { muse: null });
  assert.ok((await active.summary()).last_read);
  const approved = { id, text: 'Reviewed draft', reviewed: true };
  for (const hidden of [unassigned.id, foreign.id]) {
    await call('ieum_get', { id: hidden }, true);
    await call('ieum_submit', { ...approved, id: hidden }, true);
  }
  await call('ieum_create', { ...job, request_id: 'denied' }, true);
  await call('ieum_finalize', { id, text: 'denied' }, true);
  assert.equal((await active.summary()).last_submit, null);
  await call('ieum_submit', { id, text: approved.text });
  await call('ieum_submit', { ...approved, text: 'replacement' }, true);
  assert.equal((await call('ieum_next')).job, null);
  assert.deepEqual((await call('ieum_get', { id })).results, { muse: approved.text });
  assert.deepEqual((await lead('ieum_get', { id })).results, {
    muse: approved.text,
    duet: 'private-duet-text',
  });
  const status = await setupStatus();
  assert.ok(status.muse_oauth_work.last_submit);
  assert.equal(status.jobs, undefined);
  assert.equal(status.muse_oauth_trial, null);
});

test('Work refresh, owner disconnect and client revocation preserve trial and legacy key boundaries', async (t) => {
  const fixture = setup(t);
  const active = fixture.work;
  const client = await active.client('none', true);
  const status = await fixture.client('none', true);
  const trialPair = await status.issue();
  const pair = await client.issue();
  const { key } = await json(await fixture.admin('key', { role: 'muse' }));
  assert.equal((await active.rpc(key)).status, 401);
  assert.equal((await active.rpc(trialPair.access_token)).status, 401);
  assert.equal((await fixture.rpc(pair.access_token)).status, 401);
  assert.equal((await fixture.rpc(pair.access_token, 'ieum_status', {}, '/bridge')).status, 401);
  await denied(await client.refresh(trialPair.refresh_token));
  await denied(await status.refresh(pair.refresh_token));
  await denied(await client.refresh(pair.refresh_token, { scope: trial.scope }));
  const next = await json(await client.refresh(pair.refresh_token));
  assert.ok(next.access_token !== pair.access_token && next.refresh_token !== pair.refresh_token);
  assert.ok((await active.summary()).last_refresh);
  assert.equal((await fixture.summary()).last_refresh, null);
  assert.equal((await active.rpc(pair.access_token)).status, 401);
  await denied(await fixture.admin('museworkoff', { role: 'duet' }));
  await json(await fixture.admin('museworkoff', { role: 'muse' }, other));
  assert.equal((await active.rpc(next.access_token)).status, 200);
  await json(await fixture.admin('museworkoff', { role: 'muse' }));
  assert.equal(await active.summary(), null);
  await denied(await client.refresh(next.refresh_token));
  assert.equal((await active.rpc(next.access_token)).status, 401);
  assert.equal((await fixture.rpc(trialPair.access_token)).status, 200);
  const second = await client.issue();
  await json(await fixture.admin('museoauthoff', { role: 'muse' }));
  assert.equal((await active.rpc(second.access_token)).status, 200);
  assert.equal((await client.revoke(second.refresh_token)).status, 200);
  assert.equal((await active.rpc(second.access_token)).status, 401);
  await denied(await client.refresh(second.refresh_token));
  assert.equal((await fixture.rpc(key, 'ieum_status', {}, '/bridge')).status, 200);
});

test('work OAuth accepts a 20,000-character Korean draft plus handoff and a full file chunk, trial remains restricted', async (t) => {
  const objects = new Map();
  const bucket = {
    async put(key, data) {
      objects.set(key, Buffer.from(data));
      return { key };
    },
    async get(key) {
      const bytes = objects.get(key);
      if (!bytes) return null;
      return {
        size: bytes.length,
        arrayBuffer: async () => Uint8Array.from(bytes).buffer,
        text: async () => bytes.toString(),
      };
    },
    async delete(keys) {
      for (const key of [keys].flat()) objects.delete(key);
    },
  };
  const { admin, work: active, rpc, client } = setup(t, bucket);
  const { access_token } = await (await active.client('client_secret_basic')).issue();
  const trialPair = await (await client()).issue();
  const { id } = await json(
    await admin('jobs', {
      title: '긴 원고',
      source: '가'.repeat(20000),
      roles: ['muse', 'dots'],
      workflow: 'sequential',
      request_id: 'long-copy',
    }),
  );
  const call = async (name, args) => {
    const { result } = await json(await active.rpc(access_token, name, args));
    assert.ok(result && !result.isError, name + ' ' + (args.op || ''));
    return result.structuredContent;
  };
  const file = (args) => call('ieum_files', args);
  const bytes = Buffer.alloc(196608, 97);
  const { upload_id, chunk_size } = await file({
    op: 'begin',
    id,
    name: '원고.txt',
    size: bytes.length,
    kind: 'result',
    roles: ['dots', 'pickle'],
    reviewed: true,
  });
  assert.equal(chunk_size, bytes.length);
  const data = bytes.toString('base64');
  const chunk = { op: 'chunk', upload_id, index: 0, data };
  await file(chunk);
  const { file: result } = await file({ op: 'finish', upload_id });
  assert.equal(result.author, 'muse');
  assert.equal(result.size, bytes.length);
  const read = { op: 'read', file_id: result.file_id };
  const deniedRead = await json(await rpc(trialPair.access_token, 'ieum_files', read));
  assert.equal(deniedRead.result.isError, true);
  assert.ok(!JSON.stringify(deniedRead).includes(data));
  const original = await call('ieum_get', { id });
  assert.equal(original.source.length, 20000);
  assert.equal(original.results.muse, null);
  const text = '한'.repeat(20000);
  await call('ieum_submit', {
    id,
    text,
    handoff: text.slice(0, 4000),
    version: original.flow.version,
    reviewed: true,
  });
  assert.equal((await call('ieum_get', { id })).results.muse, text);
  const overLimit = '가'.repeat(180000);
  const tooLarge = await active.rpc(access_token, 'ieum_files', { ...chunk, data: overLimit });
  assert.ok([400, 413].includes(tooLarge.status));
});

test('T30 · Muse work must reconnect after expiration and refresh rejection without touching trial, key or existing work', async (t) => {
  const { project: f, work: active, admin, client, summary } = setup(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const role = 'muse';
  const backup = await f.role(role);
  const status = await client('none', true);
  const trialPair = await status.issue();
  const workClient = await active.client('none', true);
  const pair = await workClient.issue();
  const ordinary = await json(
    await admin('jobs', {
      title: '가상 접수',
      source: '문안 검토용 원본',
      request_id: 'renewal-fixture',
      roles: [role],
    }),
  );
  const prepared = await f.authorize(await f.save(), role);
  const spec = { ...prepared.plan.steps.find((s) => s.id === 'pdf'), needs: [] };
  const p = await f.assign(prepared, [spec]);
  const get = { action: 'get', id: p.id, step_id: spec.id };
  const submit = f.act(p, spec.id, 'submit', { text: '접수대에서 확인하세요.' });
  const read = async (access) => (await json(await active.rpc(access, 'ieum_project', get))).result;
  const checkBlocked = async (access) => {
    for (const [name, payload] of [
      ['ieum_get', { id: ordinary.id }],
      ['ieum_submit', { id: ordinary.id, text: '승인된 가상 문안', reviewed: true }],
      ['ieum_project', get],
      ['ieum_project', submit],
    ]) {
      const response = await active.rpc(access, name, payload);
      assert.equal(response.status, 401);
      assert.match(response.headers.get('www-authenticate'), /invalid_token/);
      assert.doesNotMatch(await response.text(), /시민회관|문안 검토용 원본/);
    }
  };
  assert.equal((await read(pair.access_token)).structuredContent.fields.place, p.input.place);
  now += pair.expires_in * 1000;
  await checkBlocked(pair.access_token);
  assert.equal((await active.summary()).access_expired, true);
  const rotated = await json(await workClient.refresh(pair.refresh_token));
  assert.equal((await active.summary()).last_refresh, Math.floor(now / 1000));
  assert.equal((await read(rotated.access_token)).structuredContent.generation, p.steps[0].generation);
  assert.equal((await active.summary()).last_submit, null);
  // Model a connector still holding an older refresh after the next expiry.
  now += rotated.expires_in * 1000;
  await checkBlocked(rotated.access_token);
  const failed = await json(await workClient.refresh(pair.refresh_token), 400);
  assert.equal(failed.error, 'invalid_grant');
  assert.equal(failed.reauthorization_required, true);
  assert.equal(failed.retryable, false);
  assert.ok(!failed.access_token && !failed.refresh_token);
  assert.equal(await active.summary(), null);
  assert.equal((await summary()).last_tool_call, null);
  assert.equal((await summary()).last_refresh, null);
  const trialStillUsable = await json(await status.refresh(trialPair.refresh_token));
  assert.equal(trialStillUsable.scope, trial.scope);
  assert.equal((await active.rpc(trialStillUsable.access_token, 'ieum_project', get)).status, 401);
  const state = await f.api('/api/state');
  assert.equal(state.agents.find((a) => a.role === role).mcp_seen, null);
  assert.equal(state.jobs.find((j) => j.id === ordinary.id).results.muse, null);
  const held = await f.get(p);
  assert.deepEqual(held.steps, p.steps);
  assert.equal(held.version, p.version);
  assert.equal(held.capabilities.muse.allowed, false);
  await backup(get, true);
  await backup(submit, true);

  const fresh = await workClient.issue();
  assert.equal((await read(fresh.access_token)).isError, true);
  const rebound = await f.assign(await f.authorize(held, role), [spec]);
  const current = (await read(fresh.access_token)).structuredContent;
  assert.ok(current.generation > p.steps[0].generation);
  const submitStep = async (args) =>
    (await json(await active.rpc(fresh.access_token, 'ieum_project', args))).result;
  assert.equal((await submitStep(submit)).isError, true);
  const ok = await submitStep(f.act(rebound, spec.id, 'submit', { text: submit.text }));
  assert.equal(ok.structuredContent.ok, true);
  assert.equal((await f.get(p)).steps[0].status, 'submitted');
  const unapproved = await json(
    await active.rpc(fresh.access_token, 'ieum_submit', {
      id: ordinary.id,
      text: '검토 전 초안',
      reviewed: false,
    }),
  );
  assert.equal(unapproved.result.structuredContent.ok, true);
  assert.equal((await f.api('/api/state')).jobs[0].results.muse, '검토 전 초안');
});

test('끝난 연결 · 뮤즈를 두 번 승인했으면 나중 것이 쉬어서 끝나도 쓰고 있는 연결의 상태를 보인다', async (t) => {
  const fixture = setup(t), { work: active, project: { sql } } = fixture;
  const client = await active.client('none', true);
  await client.issue();
  await client.issue();
  const day = 86400, now = Math.floor(Date.now() / 1000);
  const [used, left] = sql.prepare('SELECT request_hash FROM ieum_muse_work ORDER BY rowid').all().map((r) => r.request_hash);
  const age = (id, issued, refreshed) => sql.prepare('UPDATE ieum_muse_work SET issued=?,refreshed=?,access_until=?,refresh_floor=NULL WHERE request_hash=?')
    .run(now - issued * day, now - refreshed * day, now - refreshed * day + 3600, id);
  age(left, 40, 31);
  age(used, 50, 0);
  let seen = await active.summary();
  assert.deepEqual([seen.connections, seen.access_expired, seen.refresh_available], [2, false, true]);
  age(used, 50, 31);
  seen = await active.summary();
  assert.deepEqual([seen.access_expired, seen.refresh_available], [true, false]);
  assert.equal(seen.authorized_at, now - 40 * day);
});
