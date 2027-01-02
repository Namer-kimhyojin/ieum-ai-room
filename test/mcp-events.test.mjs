// Isolated D1 + injected callback transport. Never contact a live receiver.
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import { fixture, owner, other, account, origin, worker } from './project-fixture.mjs';

const source = (file) => readFileSync('worker/' + file + '.js', 'utf8');
const create = compileFunction(
  source('index').split('const cookie =')[0] +
    '\n' +
    ['workflow', 'share', 'content-stages', 'drive', 'pause', 'role-keys', 'mcp-events'].map(source).join('\n') +
    '\nreturn {mcpEventsRpc,deliverDotsEvents,dotsSubscriptionSummary,revokeDotsSubscriptions};',
  ['fetch', 'oauthIssuer', 'pendingDotsEvents', 'Date'],
);
const makeSecret = () => 'whsec_' + randomBytes(32).toString('base64');
const trustedURL = 'https://chatgpt.com/example/mcp-events/synthetic-callback';
const sender = { owner, role: 'dots', channel: 'ChatGPT' };
const name = 'ieum.attention';
const auth = { owner, role: 'dots', channel: 'MCP', binding: 'b'.repeat(64) };
const signature = (key, req) =>
  'v1,' +
  createHmac('sha256', Buffer.from(key.slice(6), 'base64'))
    .update([req.headers['webhook-id'], req.headers['webhook-timestamp'], req.body].join('.'))
    .digest('base64');

function setup(t) {
  const f = fixture(t);
  f.env.GOOGLE_DRIVE_TOKEN_KEY = randomBytes(32).toString('hex');
  const dt = { now: Math.floor(Date.now() / 1000), requests: [], queue: [], status: 200, echo: true };
  const secret = makeSecret();
  const delivery = { mode: 'webhook', url: trustedURL, secret };
  const params = { name, arguments: {}, delivery };
  const transport = async (url, opts) => {
    const event = JSON.parse(opts.body);
    dt.requests.push({ ...opts, url, event });
    if (event.type === 'verification' && dt.onverify) await dt.onverify();
    if (event.type === 'verification') {
      if (dt.verificationError) throw dt.verificationError;
      if (dt.verificationStatus) return new Response(null, { status: dt.verificationStatus });
      return Response.json({ challenge: dt.echo ? event.challenge : 'invalid' });
    }
    return new Response(null, { status: dt.status });
  };
  const api = create(
    transport,
    source('oauth').match(/const oauthIssuer = '([^']+)'/)[1],
    async (db, id) => (id === owner ? dt.queue : []),
    class extends Date {
      static now() {
        return dt.now * 1000;
      }
    },
  );
  const rpc = (method, p = params, user = sender) =>
    api.mcpEventsRpc(f.env, user, { jsonrpc: '2.0', id: 1, method: 'events/' + method, params: p });
  const subscribe = (args = {}, user = sender) => rpc('subscribe', { ...params, ...args }, user);
  const unsubscribe = (args = {}, user = sender) =>
    rpc('unsubscribe', { name, arguments: args, delivery: { mode: 'webhook', url: trustedURL } }, user);
  const pump = () => api.deliverDotsEvents(f.env, owner);
  const summary = () => api.dotsSubscriptionSummary(f.env.DB, owner);
  const job = (id, options = {}) =>
    f.sql
      .prepare(
        `INSERT INTO ieum_job(id,owner,title,source,request_id,created_at,roles,flow)
    VALUES(?,?,'PRIVATE TEXT','NO DISCLOSURE',?,?,?,?)`,
      )
      .run(
        id,
        options.owner ?? owner,
        crypto.randomUUID(),
        dt.now,
        JSON.stringify(options.roles || ['dots']),
        options.flow ? JSON.stringify(options.flow) : null,
      );
  const item = (event_id, extras = {}) => {
    const event = { event_id, at: dt.now, kind: 'job', id: 1, scope: 'job', secret, ...extras };
    f.sql
      .prepare(
        `INSERT INTO ieum_attention(owner,event_id,role,scope,item_id,kind,ref,at)
      VALUES(?,?,'dots',?,?,?,?,?)`,
      )
      .run(owner, event_id, event.scope, event.id, event.kind, event.ref ?? null, event.at);
    dt.queue.push(event);
  };
  return { f, dt, subscribe, unsubscribe, params, delivery, secret, pump, summary, job, item, rpc, api };
}

test('MCP Events · discovery, verified signed refresh, encryption, expiry and account scoping', async (t) => {
  const { f, dt, subscribe, unsubscribe, params, delivery, secret, pump, summary, job, item, rpc } = setup(t);
  assert.equal((await rpc('list')).result.events[0].name, name);
  for (const invalid of [
    { ...sender, role: 'muse' },
    { ...sender, channel: '웹 MCP' },
    auth,
    { ...sender, trial: true },
  ]) {
    assert.ok((await rpc('list', {}, invalid)).error);
    assert.ok((await subscribe({}, invalid)).error);
  }
  job(1);
  job(2, { owner: other });
  job(3, { roles: ['duet'] });
  job(4, { flow: { active: 'duet' } });
  for (const args of [
    { id: 1 },
    { scope: 'job', id: -1 },
    { scope: 'unrecognized' },
    { scope: 'job', id: 2 },
    { scope: 'job', id: 3 },
    { scope: 'job', id: 4 },
    { scope: 'debate', id: 1 },
    { role: 'duet' },
  ]) {
    assert.ok((await subscribe({ arguments: args })).error);
  }
  assert.equal(dt.requests.length, 0);
  const args = { scope: 'job', id: 1 };
  const first = await subscribe({ arguments: args, ttlMs: 120000 });
  assert.ok(first.result?.id);
  assert.equal(first.result.refreshBefore, new Date((dt.now + 120) * 1000).toISOString());
  assert.equal(first.result.cursor, null);
  const challenge = dt.requests[0];
  assert.equal(challenge.redirect, 'manual');
  assert.equal(challenge.credentials, 'omit');
  assert.deepEqual(Object.keys(challenge.event).sort(), ['challenge', 'type']);
  assert.equal(challenge.headers['webhook-signature'], signature(secret, challenge));
  assert.equal(challenge.headers['X-MCP-Subscription-Id'], first.result.id);
  assert.equal(
    (await subscribe({ arguments: { id: 1, scope: 'job' }, ttlMs: 120000 })).result.id,
    first.result.id,
  );
  assert.equal(dt.requests.length, 1);
  assert.equal((await summary()).active, 1);
  const row = f.sql.prepare('SELECT * FROM ieum_dots_subscription').get();
  for (const s of [secret, delivery.url])
    assert.ok(!JSON.stringify([row, first, await summary()]).includes(s));
  const replacement = makeSecret();
  assert.equal(
    (await subscribe({ arguments: args, delivery: { ...delivery, secret: replacement }, ttlMs: 120000 }))
      .result.id,
    first.result.id,
  );
  assert.equal(dt.requests.length, 2);
  assert.notEqual(dt.requests[0].event.challenge, dt.requests[1].event.challenge);
  const unrelated = { ...sender, owner: other };
  assert.deepEqual((await unsubscribe(args, unrelated)).result, {});
  assert.equal((await summary()).active, 1);
  item('first');
  item('wrong', { id: 3 });
  item('stale', { at: dt.now - 1200 });
  item('handled');
  f.sql.prepare("UPDATE ieum_attention SET done=? WHERE event_id='handled'").run(dt.now);
  await Promise.all([pump(), pump()]);
  assert.equal(dt.requests.length, 3);
  const req = dt.requests.at(-1);
  assert.equal(
    req.headers['webhook-signature'],
    [signature(replacement, req), signature(secret, req)].join(' '),
  );
  assert.equal(req.headers['webhook-id'], req.event.eventId);
  assert.equal(req.event.name, params.name);
  assert.deepEqual(req.event.data, { scope: 'job', id: 1, kind: 'job', ref: null });
  assert.equal(req.event.cursor, null);
  assert.doesNotMatch(req.body, /PRIVATE|DISCLOSURE|secret|whsec_|synthetic-callback/);
  dt.now += 121;
  item('expired');
  await pump();
  const expired = await summary();
  assert.equal(expired.active, 0);
  assert.equal(expired.account.inactive, 1);
  assert.equal(expired.account.accepted, 1);
  assert.equal(expired.account.last_verified, null);
  assert.equal(expired.account.next_expiry, null);
  assert.equal(dt.requests.length, 3);
  for (let i = 0; i < 2; i++) assert.deepEqual((await unsubscribe(args)).result, {});
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_dots_delivery').get().n, 0);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_dots_subscription').get().n, 0);
});

test('MCP Events · account provider hosts require verification, retain stable identity and deliver once', async (t) => {
  const { f, dt, job, item, pump, subscribe, delivery, summary, rpc } = setup(t);
  f.sql.prepare("INSERT INTO ieum_link(owner,role,mcp_hash) VALUES(?,'dots',?)").run(owner, auth.binding);
  job(1);
  const url = 'https://events.eu.openai.com/hook/abc?token=opaque';
  const request = { delivery: { ...delivery, url } };
  assert.equal((await subscribe(request, auth)).error.data.reason, 'callback_origin');
  assert.equal(dt.requests.length, 0);
  for (const [status, reason] of [[307,'callback_redirect'],[403,'callback_denied']]) {
    dt.verificationStatus = status;
    assert.equal((await subscribe(request)).error.data.reason, reason);
    assert.equal((await summary()).active, 0);
  }
  dt.verificationStatus = null;
  dt.echo = false;
  assert.equal((await subscribe(request)).error.data.reason, 'challenge_failed');
  assert.equal((await summary()).active, 0);
  dt.echo = true;
  const id = (await subscribe(request)).result.id;
  assert.equal((await subscribe(request)).result.id, id);
  assert.equal((await summary()).account.active, 1);
  item('event-1');
  await pump();
  await pump();
  assert.equal(dt.requests.length, 5);
  assert.equal((await summary()).account.accepted, 1);
  for (const req of dt.requests) {
    assert.equal(req.url, url);
    assert.equal(req.redirect, 'manual');
    assert.equal(req.credentials, 'omit');
    assert.equal(req.headers['webhook-signature'], signature(delivery.secret, req));
  }
  assert.deepEqual((await rpc('unsubscribe', { name, delivery: { mode: 'webhook', url } })).result, {});
  assert.equal((await summary()).active, 0);
  const alias = (await subscribe({ delivery: { ...delivery, url: 'https://events.chatgpt.com:443/hook' } })).result.id;
  assert.ok(alias);
  assert.equal((await subscribe({ delivery: { ...delivery, url: 'https://EVENTS.chatgpt.com/hook' } })).result.id, alias);
  assert.equal((await summary()).account.active, 1);
});

test('MCP Events · deny untrusted URLs, empty storage keys, invalid input and failed verification', async (t) => {
  const { f, dt, subscribe, delivery, summary, rpc } = setup(t);
  delete f.env.GOOGLE_DRIVE_TOKEN_KEY;
  assert.deepEqual((await rpc('list')).result.events, []);
  assert.ok((await subscribe()).error);
  f.env.IEUM_EVENTS_KEY = randomBytes(32).toString('hex');
  for (const url of [
    'http://chatgpt.com/x',
    'https://chatgpt.com.invalid/x',
    'https://chatgpt.com:8000/x',
    'https://chatgpt.com@invalid.example/y',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://[::1]/',
    'https://chatgpt.com/a#x',
    'https://events.openai.com.attacker.example/a',
    'https://notopenai.com/x',
    'https://tenant.openai.example/x',
    'https://cdn.openaiusercontent.com/x',
    'https://internal.openai.com/x',
    'https://events..openai.com/x',
    'https://events.openai.com./x',
    'https://events%2eopenai.com/x',
    'https://xn--test.openai.com/x',
    'https://events.openai.com:8443/x',
    'https://events.chatgpt.com@127.0.0.1/x',
    'https://169.254.169.254/metadata',
    'https://[::ffff:127.0.0.1]/x',
    'https://10.0.0.1/x',
  ]) {
    assert.equal((await subscribe({ delivery: { ...delivery, url } })).error.code, -32015);
  }
  for (const arg of [
    { delivery: { ...delivery, secret: 'whsec_AA==' } },
    { name: 'bad' },
    { delivery: { ...delivery, mode: 'poll' } },
    { cursor: 'unsupported' },
    { ttlMs: -1 },
  ]) {
    assert.equal((await subscribe(arg)).error.code, -32602);
  }
  assert.equal(dt.requests.length, 0);
  dt.echo = false;
  assert.equal((await subscribe()).error.code, -32015);
  assert.equal((await summary()).active, 0);
  dt.echo = true;
  assert.ok((await subscribe()).result.id);
  assert.equal((await summary()).active, 1);
});

test('MCP Events · bounded exponential retry, stable IDs, permanent failures and owner cancellation', async (t) => {
  const { dt, subscribe, job, item, pump, summary, api, f } = setup(t);
  job(1);
  await subscribe();
  dt.status = 503;
  item('temporary');
  await pump();
  await pump();
  assert.equal(dt.requests.length, 2);
  assert.equal((await summary()).pending, 1);
  const req = dt.requests.at(-1);
  for (const delay of [30, 60, 120]) {
    dt.now += delay;
    await pump();
    assert.equal(dt.requests.at(-1).event.eventId, req.event.eventId);
    assert.notEqual(dt.requests.at(-1).headers['webhook-signature'], req.headers['webhook-signature']);
  }
  dt.now += 400;
  await pump();
  assert.equal(dt.requests.length, 5);
  assert.equal((await summary()).failed, 1);
  for (const code of [413, 302, 410]) {
    const before = dt.requests.length;
    dt.status = code;
    item('permanent-' + code);
    await pump();
    dt.now += 120;
    await pump();
    assert.equal(dt.requests.length, before + 1);
  }
  const retired = await summary();
  assert.equal(retired.active, 0);
  assert.equal(retired.account.inactive, 1);
  assert.equal(retired.account.failed, 4);
  assert.equal(retired.account.pending, 0);
  assert.equal(retired.account.last_failure, dt.now - 120);
  dt.status = 200;
  await subscribe();
  await api.revokeDotsSubscriptions(f.env.DB, owner);
  item('canceled');
  const before = dt.requests.length;
  await pump();
  assert.equal(dt.requests.length, before);
});

test('MCP Events · diagnostic separates failed registration from cleanup and does not leak callback data', async (t) => {
  const { f, dt, params, subscribe, unsubscribe } = setup(t);
  const status = (credentials) => f.api('/api/live', { action: 'subscription_status' }, credentials);
  const latest = async (op) => (await status()).dots.attempts.find((a) => a.operation === op);
  assert.deepEqual((await status()).dots.attempts, []);
  const rejected = await subscribe({ delivery: { ...params.delivery, url: 'https://foreign.example/opaque-path' } });
  assert.equal(rejected.error.data.reason, 'callback_origin');
  assert.equal(dt.requests.length, 0);
  assert.deepEqual((await unsubscribe()).result, {});
  assert.equal((await latest('subscribe')).reason, 'callback_origin');
  assert.equal((await latest('subscribe')).policy, 2);
  const diagnostic = (credentials) => f.api('/api/live', { action: 'subscription_status', diagnostic: true }, credentials);
  const read = await diagnostic();
  assert.equal(read.dots.attempts.find(a => a.operation === 'subscribe').origin, 'https://foreign.example');
  assert.doesNotMatch(JSON.stringify(read), /opaque-path|whsec_|synthetic-callback/);
  assert.deepEqual((await diagnostic({ 'oai-authenticated-user-id': other })).dots.attempts, []);
  const stored = () => f.sql.prepare("SELECT rejected_origin FROM ieum_dots_event_attempt WHERE operation='subscribe'").get().rejected_origin;
  assert.ok(stored());
  assert.doesNotMatch(stored(), /foreign|opaque-path|whsec_/);
  assert.equal((await latest('unsubscribe')).reason, 'removed');
  assert.deepEqual((await status({ 'oai-authenticated-user-id': other })).dots.attempts, []);
  assert.doesNotMatch(JSON.stringify(await status()), /opaque-path|foreign\.example|whsec_|synthetic-callback/);
  dt.verificationStatus = 503;
  assert.equal((await subscribe()).error.data.reason, 'callback_http');
  assert.equal((await latest('subscribe')).reason, 'callback_http');
  dt.verificationStatus = null;
  dt.verificationError = new DOMException('no response', 'TimeoutError');
  assert.equal((await subscribe()).error.data.reason, 'timeout');
  dt.verificationError = null;
  dt.echo = false;
  assert.equal((await subscribe()).error.data.reason, 'challenge_failed');
  assert.equal((await status()).dots.active, 0);
  dt.echo = true;
  await subscribe();
  assert.equal((await status()).dots.active, 1);
  assert.equal((await latest('subscribe')).reason, 'registered');
  assert.equal(stored(), null);
});

test('MCP Events · protocol header identifies an invalid account envelope for diagnosis only', async (t) => {
  const f = fixture(t);
  const result = await f.api('/mcp', { params: { name } }, {
    'oai-authenticated-user-id': owner, 'mcp-method': 'events/subscribe',
  });
  assert.equal(result.error.code, -32600);
  const s = await f.api('/api/live', { action: 'subscription_status' });
  assert.equal(s.dots.attempts[0].reason, 'invalid_request');
  assert.equal(s.dots.active, 0);
});

test('MCP Events · Dots key rotation, assignment changes and ciphertext integrity stop delivery', async (t) => {
  const { dt, subscribe, job, item, pump, summary, f } = setup(t);
  job(1);
  f.sql.prepare("INSERT INTO ieum_link(owner,role,mcp_hash) VALUES(?,'dots',?)").run(owner, auth.binding);
  assert.ok((await subscribe({}, auth)).result?.id);
  item('new');
  await pump();
  assert.equal((await summary()).accepted, 1);
  f.sql.prepare("UPDATE ieum_link SET mcp_hash=NULL WHERE role='dots'").run();
  item('revoked');
  await pump();
  assert.equal(dt.requests.length, 2);
  assert.equal((await summary()).active, 0);
  await subscribe();
  f.sql.prepare("UPDATE ieum_job SET roles='[]'").run();
  await pump();
  assert.equal(dt.requests.length, 3);
  f.sql.prepare('UPDATE ieum_job SET roles=?').run(JSON.stringify(['dots']));
  f.sql.prepare("UPDATE ieum_dots_subscription SET box='malformed'").run();
  dt.queue.shift();
  await pump();
  assert.equal(dt.requests.length, 3);
  assert.equal((await summary()).account.active, 0);
  assert.equal((await summary()).account.inactive, 1);
  assert.ok((await summary()).account.last_failure);
});

// End-to-end JSON-RPC against the bundled worker, including the key-bound
// bridge and account connection. Transport remains strictly in memory.
test('MCP Events · actual account and Dots bridge advertise, subscribe and unsubscribe independently', async (t) => {
  const f = fixture(t),
    cb = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const body = JSON.parse(opts.body);
    cb.push({ url, body });
    return Response.json({ challenge: body.challenge });
  });
  const rpc =
    (path, credentials) =>
    (method, params = {}) =>
      f.api(path, { jsonrpc: '2.0', id: 1, method, params }, credentials);
  const account = rpc('/mcp');
  // 계정 연결(ChatGPT Sites)은 비밀값이 없어도 스스로 만든 열쇠로 켜져 있다.
  assert.deepEqual((await account('initialize')).result.capabilities.events, {});
  f.env.IEUM_EVENTS_KEY = randomBytes(32).toString('hex');
  const role = async (name) =>
    rpc('/bridge', { 'x-ieum-key': (await f.api('/api/key', { role: name })).key });
  const duet = await role('duet'),
    dots = await role('dots'),
    browser = rpc('/role-api/rpc', await f.browser('dots'));
  const delivery = { mode: 'webhook', url: trustedURL, secret: makeSecret() };
  const room = await f.api('/api/debate', {
    action: 'create',
    consent: true,
    title: '가상 토론',
    goal: '가상 이벤트 확인',
    participants: ['pickle', 'dots'],
    request_id: crypto.randomUUID(),
  });
  const params = { name, arguments: { scope: 'debate', id: room.id }, delivery };
  for (const client of [browser, duet]) {
    assert.equal((await client('initialize')).result.capabilities.events, undefined);
    assert.ok((await client('events/subscribe', params)).error);
  }
  assert.equal(cb.length, 0);
  const ids = [];
  for (const client of [account, dots]) {
    for (const method of ['initialize', 'server/discover'])
      assert.deepEqual((await client(method)).result.capabilities.events, {});
    const list = await client('events/list');
    assert.equal(list.result.events[0].name, name);
    const s = await client('events/subscribe', params);
    assert.ok(s.result?.id);
    ids.push(s.result.id);
    assert.ok(!JSON.stringify(s).includes(delivery.secret));
  }
  assert.notEqual(...ids);
  assert.equal(cb.filter((c) => c.body.type === 'verification').length, 2);
  const status = async () =>
    JSON.parse(
      (await account('tools/call', { name: 'ieum_setup', arguments: { role: 'dots' } })).result.content[0]
        .text,
    );
  const stats = await status();
  assert.equal(stats.live.subscriptions.active, 2);
  assert.equal(stats.live.subscriptions.account_active, 1);
  assert.equal(stats.live.subscriptions.bridge_active, 1);
  assert.equal(stats.live.subscriptions.account.active, 1);
  assert.ok(stats.live.subscriptions.account.last_verified);
  assert.ok(stats.live.subscriptions.account.next_expiry > stats.live.subscriptions.account.last_verified);
  assert.ok(!JSON.stringify(stats).includes(delivery.url));
  const auto = await f.api('/api/autonomy', { action: 'overview' });
  assert.equal(auto.dots.ready, true);
  assert.equal(auto.dots.account.active, 1);
  assert.equal(auto.dots.bridge_active, 1);
  await f.api('/api/keyoff', { role: 'dots' });
  assert.equal((await status()).live.subscriptions.active, 1);
  assert.deepEqual((await account('events/unsubscribe', params)).result, {});
  assert.equal((await status()).live.subscriptions.active, 0);
});

test('MCP Events · cancel during refresh, maximum subscriptions and bounded burst handling', async (t) => {
  const { dt, delivery, subscribe, unsubscribe, summary, job, item, pump, api, f } = setup(t);
  const [race, duplicate] = await Promise.all([subscribe(), subscribe()]);
  assert.ok(race.result.id);
  assert.deepEqual(duplicate.result, race.result);
  assert.equal((await summary()).account.active, 1);
  dt.onverify = async () => {
    await unsubscribe();
  };
  assert.ok((await subscribe({ delivery: { ...delivery, secret: makeSecret() } })).error);
  assert.equal((await summary()).active, 0);
  delete dt.onverify;
  for (let i = 0; i < 8; i++) {
    const result = await subscribe({ delivery: { ...delivery, url: trustedURL + '-' + i } });
    assert.ok(result.result.id);
  }
  const before = dt.requests.length;
  assert.ok((await subscribe()).error);
  assert.equal(dt.requests.length, before);
  assert.equal((await summary()).active, 8);
  job(1);
  item('burst');
  await pump();
  assert.equal((await summary()).accepted, 4);
  await pump();
  assert.equal((await summary()).accepted, 8);
  await api.revokeDotsSubscriptions(f.env.DB, owner);
  assert.equal((await summary()).active, 0);
});

test('MCP Events · real job mutation notifies assigned Dots only, no duplicate or cross-account notification', async (t) => {
  const f = fixture(t);
  f.env.IEUM_EVENTS_KEY = randomBytes(32).toString('hex');
  const secret = makeSecret(),
    deliveries = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const event = JSON.parse(opts.body);
    if (event.type === 'verification') return Response.json({ challenge: event.challenge });
    deliveries.push({ url, ...opts, event });
    return new Response(null, { status: 202 });
  });
  async function post(path, data, who = owner) {
    const body = JSON.stringify(data),
      wait = [];
    const request = new Request(origin + path, {
      method: 'POST',
      body,
      headers: {
        ...account(who),
        Origin: origin,
        'Content-Type': 'application/json',
        'Content-Length': String(Buffer.byteLength(body)),
      },
    });
    const response = await worker.fetch(request, f.env, { waitUntil: (promise) => wait.push(promise) });
    assert.equal(response.status, 200, path);
    if (data.action === 'subscription_status') assert.equal(wait.length, 0);
    await Promise.all(wait);
    return response.json();
  }
  const subscribe = await post('/mcp', {
    jsonrpc: '2.0',
    id: 1,
    method: 'events/subscribe',
    params: {
      name,
      arguments: { scope: 'job' },
      delivery: { mode: 'webhook', url: trustedURL, secret },
    },
  });
  assert.ok(subscribe.result.id);
  const status = await post('/api/live', { action: 'subscription_status' });
  assert.equal(status.role, 'owner');
  assert.equal(status.dots.ready, true);
  assert.equal(status.dots.account.active, 1);
  assert.equal(status.dots.account.accepted, 0);
  assert.equal((await post('/api/live', { action: 'subscription_status' }, other)).dots.account.active, 0);
  const job = {
    title: '비공개 제목',
    source: '비공개 원문',
    request_id: crypto.randomUUID(),
    roles: ['dots'],
    workflow: 'sequential',
  };
  await post('/api/jobs', job, other);
  await post('/api/jobs', { ...job, request_id: crypto.randomUUID(), roles: ['duet'] });
  await post('/api/debate', {
    action: 'create',
    consent: true,
    title: '참여 토론',
    goal: '종류 필터 확인',
    participants: ['pickle', 'dots'],
    request_id: crypto.randomUUID(),
  });
  assert.equal(deliveries.length, 0);
  const { id } = await post('/api/jobs', job);
  assert.equal(deliveries.length, 1);
  const req = deliveries[0];
  assert.equal(req.url, trustedURL);
  assert.equal(req.headers['webhook-signature'], signature(secret, req));
  assert.equal(req.headers['X-MCP-Subscription-Id'], subscribe.result.id);
  assert.deepEqual(req.event.data, { kind: 'job', id, scope: 'job', ref: null });
  assert.doesNotMatch(req.body, /비공개|원문|역할|example|secret/);
  await post('/api/jobs', job);
  await post('/api/live', { action: 'recover' });
  assert.equal(deliveries.length, 1);
  const board = await post('/api/live', { action: 'overview' });
  assert.equal(board.dots.accepted, 1);
  assert.equal(board.dots.pending, 0);
  assert.equal(
    board.events.filter((e) => e.role === 'dots' && e.scope === 'job' && e.id === id && !e.done).length,
    1,
  );
  await post('/api/live', { action: 'unsubscribe', confirm: true });
  await post('/api/jobs', { ...job, request_id: crypto.randomUUID() });
  assert.equal(deliveries.length, 1);
});

test('Explicit null stays active until revoked, numeric refresh restores expiry and omitted TTL remains bounded', async t => {
  const { subscribe, unsubscribe, summary, dt, job, item, pump } = setup(t);
  job(1);
  const first = (await subscribe()).result;
  assert.equal(first.refreshBefore,new Date((dt.now+604800)*1000).toISOString());
  dt.now += 61;
  const renewed = (await subscribe({ttlMs:null})).result;
  assert.equal(renewed.id,first.id);
  assert.equal(renewed.refreshBefore,null);
  const account = (await summary()).account;
  assert.equal(account.non_expiring,1);
  assert.equal(account.next_expiry,null);
  assert.equal(account.last_renewal,dt.now);
  dt.now += 86400*365;
  item('retained');
  await pump();
  assert.equal((await summary()).account.accepted,1);
  const shorter = (await subscribe({ttlMs:120000})).result;
  assert.equal(shorter.id,first.id);
  assert.equal(shorter.refreshBefore,new Date((dt.now+120)*1000).toISOString());
  assert.equal((await summary()).account.non_expiring,0);
  dt.now += 121;
  assert.equal((await summary()).account.active,0);
  assert.equal((await subscribe({ttlMs:null})).result.refreshBefore,null);
  await unsubscribe();
  assert.equal((await summary()).active,0);
});

test('Dots account opens only the job named in overlapping events and rejects stale targets',async t=>{
  const f=fixture(t);
  const create=async (who=owner,roles=['dots'])=>(await f.api('/api/jobs',{
    title:'병렬 확인',source:'가상',request_id:crypto.randomUUID(),roles,dispatch:true
  },account(who))).id;
  const a=await create(), b=await create(), c=await create(other), d=await create(owner,['duet']);
  const next=f.client('dots','/mcp','ieum_next_dots',account(owner));
  const check=await f.client('dots','/mcp','ieum_checkin_dots',account(owner))({});
  const target=check.live.events.find(e=>e.id===b && e.kind==='job');
  assert.deepEqual(target.next_args,{id:b});
  assert.equal((await next(target.next_args)).job.id,b);
  for(const id of [c,d,999]) assert.equal((await next({id})).job,null);
  await next({id:0},true);
  await f.api('/api/result',{id:b,role:'dots',text:'완료'});
  assert.equal((await next({id:b})).job,null);
  assert.equal((await next({})).job.id,a);
});

test('Dots sends one recovery signal for an unclaimed automatic job despite concurrent polls',async t=>{
  const {f,dt,subscribe,pump,job,item}=setup(t);
  await subscribe();
  for(let id=1;id<=3;id++) { job(id); item('signal-'+id,{id}); }
  f.sql.exec("UPDATE ieum_job SET automatic=1 WHERE id<3");
  f.sql.prepare("INSERT INTO ieum_progress(owner,scope,item_id,role,stage,at,via) VALUES(?,'job',1,'dots','accepted',?,'account')").run(owner,dt.now);
  await pump();
  assert.equal(dt.requests.length,4);
  dt.now+=599;
  await pump();
  assert.equal(dt.requests.length,4);
  dt.now++;
  await Promise.all([pump(),pump()]);
  assert.equal(dt.requests.length,5);
  const retry=dt.requests.at(-1).event;
  assert.equal(retry.data.id,2);
  assert.notEqual(retry.eventId,dt.requests[2].event.eventId);
  dt.now+=1800;
  await pump();
  assert.equal(dt.requests.length,5);
});

test('운영 카드 · 닷츠 시험은 앱 접수와 재조회를 구분하고 중복 발송과 제출을 차단한다',async t=>{
  const {f,subscribe}=setup(t);
  const body={action:'route_probe',route:'tracking',role:'dots',send:true};
  await f.denied('/api/automation',body,account(owner),409);
  await subscribe();
  let count=0;
  t.mock.method(globalThis,'fetch',async()=>{count++;return Response.json({});});
  const sent=await f.api('/api/automation',body);
  assert.equal(sent.test.status,'accepted');
  assert.equal(sent.test.seen,null);
  await f.denied('/api/automation',body,account(owner),409);
  const id=f.sql.prepare('select id from ieum_job').get().id;
  assert.equal((await f.api('/api/state')).jobs.length,0);
  await f.denied('/api/result',{id,role:'dots',text:'불가'},account(owner),403);
  const check=await f.client('dots','/mcp','ieum_checkin_dots',account(owner))({});
  assert.equal(check.live.events[0].delivery_test,true);
  assert.equal(check.live.events[0].next_args,undefined);
  assert.equal(check.ready,0);
  assert.equal((await f.api('/api/live',{action:'overview'})).events.length,0);
  const result=await f.api('/api/automation',{...body,send:false});
  assert.ok(result.test.seen);
  assert.equal(count,1);
  assert.equal((await f.api('/api/automation',{...body,send:false},account(other))).test ?? null,null); // no subscription: REST status, no event test
});

test('자동 실행 테스트 · 알림 구독이 켜진 닷츠도 예약 조회가 오면 온 것으로 본다',async t=>{
  const {f,subscribe}=setup(t);
  const ask=more=>f.api('/api/automation',{action:'route_probe',route:'tracking',role:'dots',...more});
  await subscribe();
  const {run}=await ask({op:'start'});
  assert.deepEqual([run.state,run.way],['wait','app']);
  await f.client('dots','/mcp','ieum_checkin_dots',account(owner))({scheduled:true});
  const legacy=await ask({send:false});
  assert.ok(legacy.at>=run.started_at);
  assert.deepEqual([legacy.ready,legacy.test,legacy.cloud.enabled],[true,null,false]);
  assert.equal((await ask({op:'view'})).run.state,'ok');
});
