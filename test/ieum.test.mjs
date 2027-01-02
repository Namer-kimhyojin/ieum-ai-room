import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
// 협업 운영 머리줄의 'N / 4 연결 확인'은 없앴다. 대신 ① 이음 연결 상태(연결됨 표시) 개수를 센다.
const linked = (html) => (html.match(/class="pair-status enabled"/g) || []).length;
import worker from '../dist/server/index.js';
import { moved, overlap } from './project-fixture.mjs';
const site = 'https://room.example';
function setup() {
  const sql = new DatabaseSync(':memory:');
  for (const f of fs.readdirSync('drizzle').filter((n) => n.endsWith('.sql')))
    sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  // 결과보고 문서 의뢰(운영 설정 '결과물 담당')는 result-maker.test.mjs에서 확인한다.
  for (const who of ['a', 'b'])
    sql.prepare(`INSERT INTO ieum_policy(owner,settings,revision,changed) VALUES(?,'{"job_maker":"pickle"}','maker',0)`).run(who);
  const DB = {
    prepare(s) {
      const st = sql.prepare(s);
      return {
        bind(...args) {
          return {
            first: () => st.get(...args),
            all: () => ({ results: st.all(...args) }),
            run: () => st.run(...args),
          };
        },
      };
    },
    batch: async (list) => list.map((st) => st.all()),
  };
  const responseHeaders = [];
  const call = async (path, body, who, code = 200, origin = site) => {
    const headers = body ? { 'Content-Type': 'application/json', Origin: origin } : {};
    if (who?.startsWith('__Host-')) headers.Cookie = who;
    else if (who) headers['oai-authenticated-user-id'] = who;
    const r = await worker.fetch(
      new Request(site + path, {
        headers,
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
      }),
      { DB },
    );
    responseHeaders.push(r.headers);
    const data = await r.json();
    assert.equal(r.status, code, JSON.stringify(data));
    if (['/role-api/login', '/role-api/request'].includes(path) && code === 200) {
      const c = r.headers.get('set-cookie');
      assert.match(c, /HttpOnly; Secure; SameSite=Strict/);
      return path === '/role-api/login' ? c.split(';')[0] : { ...data, cookie: c.split(';')[0] };
    }
    return data;
  };
  const mcp = async (name, args = {}, who = 'a') =>
    (
      await call(
        '/mcp',
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
        who,
      )
    ).result;
  const web = async (cookie, name, args = {}, error = false) => {
    const r = await call(
      '/role-api/rpc',
      { jsonrpc: '2.0', method: 'tools/call', id: 2, params: { name, arguments: args } },
      cookie,
    );
    assert.equal(!!r.result.isError, error);
    return error ? null : JSON.parse(r.result.content[0].text);
  };
  const connect = async (role) => {
    const c = await call('/api/invite', { role }, 'a');
    const session = await call('/role-api/login', c);
    await call('/role-api/login', c, null, 401);
    return session;
  };
  return { call, mcp, web, connect, sql, DB, lastCookie: () => responseHeaders.at(-1).get('set-cookie') };
}
const job = {
  title: '가상 예시',
  source: '확정 시각 14시, 구 전단 15시',
  request_id: 'test',
  roles: ['duet', 'muse', 'dots'],
};
function assertSkill(skill, role) {
  assert.equal(skill.role, role);
  // 지침의 번호는 이음의 판이 아니라 지침이 마지막으로 바뀐 판이다.
  assert.match(skill.version, /^\d+\.\d+\.\d+$/);
  assert.ok(skill.changes.length >= 1 && skill.changes.length <= 3);
  assert.match(skill.revision, /^[a-f0-9]{12}$/);
  for (const key of ['name', 'summary', 'instructions']) assert.ok(skill[key].trim(), key);
}

test('public interfaces and separate account workspaces', async () => {
  for (const path of [
    '/',
    '/guide',
    '/guide/detail',
    '/privacy',
    '/demo',
    '/agent',
    '/room',
    '/style.css',
    '/app.js',
    '/setup.md',
    '/skill.zip',
  ]) {
    const response = await worker.fetch(new Request(site + path), {});
    assert.equal(response.status, 200);
    assert.ok((await response.arrayBuffer()).byteLength > 250);
  }
  const { call, mcp } = setup();
  await call('/api/state', null, null, 401);
  await call('/api/invite', { role: 'duet' }, 'a', 403, 'https://foreign.example');
  assert.equal((await mcp('ieum_list', {}, null)).isError, true);
  const discover = await call('/mcp', { method: 'server/discover', id: 2 });
  assert.ok(discover.result.capabilities.tools);
  const list = await call('/mcp', { method: 'tools/list', id: 3 });
  assert.deepEqual(list.result.tools.map((tool) => tool.name).sort(), [
    'ieum_board',
    'ieum_checkin_dots',
    'ieum_create',
    'ieum_cycle',
    'ieum_debate_dots',
    'ieum_files',
    'ieum_files_dots',
    'ieum_finalize',
    'ieum_get',
    'ieum_list',
    'ieum_next_dots',
    'ieum_project_dots',
    'ieum_read_dots',
    'ieum_request_report',
    'ieum_review',
    'ieum_setup',
    'ieum_submit_dots',
    'ieum_thread_dots',
    'ieum_upload',
    'ieum_upload_dots',
  ]);
  assert.ok((await mcp('ieum_setup', { role: 'pickle' })).content[0].text.includes('연습 01'));
  await call('/api/jobs', job, 'a');
  assert.equal((await call('/api/state', null, 'b')).jobs.length, 0);
  assert.equal((await mcp('ieum_get', { id: 1 }, 'b')).isError, true);
  await call('/api/invite', { role: 'owner' }, 'a', 400);
});
test('four assistants submit and assemble once, delegate cannot see other roles', async () => {
  const { call, mcp, connect } = setup();
  const p = await connect('pickle'),
    d = await connect('duet'),
    m = await connect('muse'),
    t = await connect('dots');
  const { id } = await call('/role-api/jobs', job, p);
  assert.equal((await call('/role-api/jobs', job, p)).id, id);
  await call('/role-api/jobs', { ...job, title: '다른 건' }, p, 409);
  await call('/role-api/jobs', { ...job, roles: ['dots'], request_id: '2' }, p);
  await call('/api/state', null, p, 401);
  await call('/role-api/state', null, 'a', 401);
  const before = await call('/role-api/state', null, d);
  assert.equal(before.jobs.length, 1);
  assert.deepEqual(before.jobs[0].results, { duet: null });
  await call('/role-api/result', { id, text: '준비' }, d);
  await call('/role-api/result', { id, text: '준비' }, d);
  await call('/role-api/result', { id, text: '수정' }, d, 409);
  await call('/role-api/result', { id, role: 'duet', text: '위임' }, t, 403);
  await call('/role-api/result', { id, text: '확인' }, t);
  await call('/role-api/invite', { role: 'duet' }, p, 403);
  await call('/role-api/final', { id, text: '완료' }, p, 409);
  await call('/api/result', { id, text: '문안', role: 'muse', reviewed: true }, 'a');
  await call('/role-api/final', { id, text: '완료' }, p);
  assert.equal((await call('/role-api/state', null, t)).jobs.at(-1).final, null);
  const done = JSON.parse((await mcp('ieum_get', { id })).content[0].text);
  assert.equal(done.final, '완료');
  assert.deepEqual(done.results, { duet: '준비', dots: '확인', muse: '문안' });
  await call('/api/revoke', { role: 'duet' }, 'a');
  await call('/role-api/state', null, d, 401);
});
test('ChatGPT tools work on owner data and reject repeats with changes', async () => {
  const { mcp } = setup();
  const read = async (k, x) => JSON.parse((await mcp(k, x)).content[0].text);
  const { id } = await read('ieum_create', { ...job, roles: ['dots'] });
  assert.deepEqual((await read('ieum_list')).jobs[0].pending, ['dots']);
  await read('ieum_submit_dots', { id, text: '검토' });
  assert.equal((await read('ieum_list')).jobs[0].status, '취합 대기');
  await read('ieum_finalize', { id, text: '보고' });
  assert.equal((await read('ieum_get', { id })).final, '보고');
  assert.equal((await mcp('ieum_finalize', { id, text: '변경' })).isError, true);
});
test('expired invitations and previously expired sessions stay invalid', async () => {
  const { call, connect, sql } = setup();
  const c = await call('/api/invite', { role: 'duet' }, 'a');
  sql.exec('UPDATE ieum_link SET until_at=0');
  await call('/role-api/login', c, null, 401);
  const d = await connect('dots');
  sql.exec('UPDATE ieum_link SET expires=0');
  await call('/role-api/state', null, d, 401);
});

function pairing() {
  const { call } = setup();
  const agent = async (role, owner = 'a') =>
    (await call('/api/state', null, owner)).agents.find((a) => a.role === role);
  const start = (role) => call('/api/start', { role }, 'a');
  const request = async (role) => {
    const { ticket, until } = await start(role);
    const { cookie, mark, role: requested } = await call('/role-api/request', { ticket });
    assert.equal(requested, role);
    assert.ok(mark != null && cookie.startsWith('__Host-'));
    return { cookie, approval: { role, ticket, mark }, until };
  };
  const blocked = async (cookie) => {
    await call('/role-api/state', null, cookie, 401);
    await call('/role-api/check', {}, cookie, 401);
  };
  return { call, agent, start, request, blocked };
}

test('owner approval activates exactly the requesting browser for each role', async () => {
  const { call, agent, request } = pairing();
  const { id } = await call('/api/jobs', job, 'a');
  await call('/api/jobs', job, 'b');
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const { cookie, approval, until } = await request(role);
    const { ticket, mark } = approval;
    const before = await agent(role);
    assert.equal(before.connected, false);
    // The room never receives the confirmation number, only that a request is waiting.
    assert.deepEqual(before.pair, { ticket, until, waiting: true });
    assert.equal((await agent(role, 'b')).pair, null);
    await call('/role-api/state', null, cookie, 401);
    assert.deepEqual(await call('/role-api/check', {}, cookie), { status: 'pending', role, mark, until });
    await call('/role-api/request', { ticket }, null, 409);
    assert.equal((await call('/api/approve', approval, 'a')).ok, true);
    await call('/api/approve', approval, 'a', 409);
    assert.deepEqual(await call('/role-api/check', {}, cookie), { status: 'approved', role });
    const state = await call('/role-api/state', null, cookie);
    assert.equal(state.role, role);
    assert.deepEqual(
      state.jobs.map((j) => j.id),
      [id],
    );
    if (role !== 'pickle') assert.deepEqual(state.jobs[0].results, { [role]: null });
    const after = await agent(role);
    assert.equal(after.connected, true);
    assert.equal(after.pair, null);
  }
});

test('pending approval is scoped to the owner, role, ticket and mark', async () => {
  const { call, agent, start, request } = pairing();
  await call('/api/start', { role: 'dots' }, null, 401);
  await call('/api/start', { role: 'dots' }, 'a', 403, 'https://foreign.example');
  const first = await start('duet');
  assert.deepEqual((await agent('duet')).pair, { ticket: first.ticket, until: first.until, waiting: false });
  const { approval, cookie } = await request('duet');
  await call('/role-api/request', { ticket: first.ticket }, null, 409);
  await call('/api/approve', approval, 'b', 409);
  await call('/api/approve', { ...approval, role: 'dots' }, 'a', 409);
  const mark =
    typeof approval.mark === 'number'
      ? approval.mark ^ 1
      : approval.mark.replace(/^./, (c) => (c === '1' ? '2' : '1'));
  await call('/api/approve', { ...approval, mark }, 'a', 409);
  await call('/api/approve', approval, cookie, 401);
  await call('/role-api/state', null, cookie, 401);
  assert.equal((await call('/role-api/check', {}, cookie)).status, 'pending');
  await call('/api/approve', approval, 'a');
  assert.equal((await call('/role-api/state', null, cookie)).role, 'duet');
});

test('denial and revocation invalidate waiting and approved sessions', async () => {
  const { call, agent, request, blocked } = pairing();
  const role = 'muse';
  const denied = await request(role);
  assert.equal((await call('/api/deny', { role, ticket: denied.approval.ticket }, 'a')).ok, true);
  assert.equal((await agent(role)).pair, null);
  await blocked(denied.cookie);
  await call('/api/approve', denied.approval, 'a', 409);
  const active = await request(role);
  await call('/api/approve', active.approval, 'a');
  const waiting = await request(role);
  await call('/api/revoke', { role }, 'a');
  await blocked(active.cookie);
  await blocked(waiting.cookie);
  await call('/api/approve', waiting.approval, 'a', 409);
});

test('a new request replaces only the pending request until approved', async () => {
  const { call, agent, request, blocked } = pairing();
  const role = 'pickle';
  const old = await request(role);
  await call('/api/approve', old.approval, 'a');
  const stale = await request(role);
  const fresh = await request(role);
  await blocked(stale.cookie);
  await call('/api/approve', stale.approval, 'a', 409);
  assert.equal((await agent(role)).connected, true);
  assert.equal((await call('/role-api/state', null, old.cookie)).role, role);
  await call('/role-api/state', null, fresh.cookie, 401);
  await call('/api/approve', fresh.approval, 'a');
  await blocked(old.cookie);
  assert.equal((await call('/role-api/state', null, fresh.cookie)).role, role);
});

test('expired tickets cannot be claimed or approved after 15 minutes', async () => {
  const { call, start, request, blocked } = pairing();
  const unused = await start('duet');
  const { approval, cookie } = await request('dots');
  const original = Date.now;
  const later = original() + 901000;
  try {
    Date.now = () => later;
    await call('/role-api/request', { ticket: unused.ticket }, null, 409);
    await call('/api/approve', approval, 'a', 409);
    await blocked(cookie);
  } finally {
    Date.now = original;
  }
});

test('preview does not claim an invitation and cannot disclose approval or owner data', async () => {
  const { call, mcp } = setup();
  const role = 'pickle';
  const { ticket, until } = await call('/api/start', { role }, 'a');
  assert.deepEqual(await call('/role-api/preview', { ticket }), { role, until });
  await call('/role-api/request', { ticket }, null, 403, 'https://foreign.example');
  const { cookie, mark } = await call('/role-api/request', { ticket });
  assert.match(mark, /^[1-9][0-9]{5}$/);
  await call('/role-api/preview', { ticket }, null, 409);
  await call('/role-api/check', { ticket }, null, 401);
  const report = JSON.parse((await mcp('ieum_list', {})).content[0].text);
  assert.deepEqual(report.agents[0], { role, connected: false, last_seen: null });
  const pending = (await call('/api/connections', {}, 'a')).agents[0].pair;
  assert.deepEqual(pending, { ticket, until, waiting: true });
  await call('/api/approve', { role, ticket, mark }, 'a');
  await call('/role-api/connections', {}, cookie, 403);
  await call('/role-api/approve', { role, ticket, mark }, cookie, 403);
  await call('/role-api/start', { role: 'dots' }, cookie, 403);
  const other = await call('/api/start', { role: 'dots' }, 'a');
  await call('/role-api/request', { ticket: other.ticket }, cookie, 409);
  await call('/role-api/request', { ticket: other.ticket });
});

test('previous login option and pending approvals cannot both activate', async () => {
  const { call } = setup();
  const role = 'duet';
  const code = await call('/api/invite', { role }, 'a');
  const { ticket } = await call('/api/start', { role }, 'a');
  await call('/role-api/login', code, null, 401);
  const { cookie, mark } = await call('/role-api/request', { ticket });
  const next = await call('/api/invite', { role }, 'a');
  await call('/api/approve', { role, ticket, mark }, 'a', 409);
  await call('/role-api/check', {}, cookie, 401);
  const alt = await call('/role-api/login', next);
  assert.equal((await call('/role-api/state', null, alt)).role, role);
});

test('the migration retains existing jobs, sessions and their owner', async () => {
  const sql = new DatabaseSync(':memory:');
  const migrations = fs
    .readdirSync('drizzle')
    .filter((f) => f.endsWith('.sql'))
    .sort();
  sql.exec(fs.readFileSync('drizzle/' + migrations[0], 'utf8'));
  sql
    .prepare('INSERT INTO ieum_link(owner,role,session,expires,seen) VALUES(?,?,?,?,?)')
    .run('a', 'pickle', 'old', 9999999999, 100);
  sql
    .prepare('INSERT INTO ieum_job(owner,request_id,title,source,roles,created_at) VALUES(?,?,?,?,?,?)')
    .run('a', 'retained', '협업 시험', '가상 강연', '["duet","muse","dots"]', 100);
  const before = sql.prepare('SELECT * FROM ieum_job').get();
  for (const f of migrations.slice(1)) sql.exec(fs.readFileSync('drizzle/' + f, 'utf8'));
  const after = sql.prepare('SELECT * FROM ieum_job').get();
  assert.deepEqual(
    { ...after },
    {
      ...before,
      automatic: 0,
      test_until: null,
      auto_started: null,
      directive: null,
      tasks: null,
      deliverables: null,
      created_via: null,
      duet_via: null,
      muse_via: null,
      dots_via: null,
      final_via: null,
      flow: null,
      report_requested: 0,
      closed_at: null,
      parent_id: null,
      feedback: null,
      duet_file: null,
      muse_file: null,
      dots_file: null,
      gemini: null,
      gemini_via: null,
      gemini_file: null,
      grok: null,
      grok_via: null,
      grok_file: null,
      final_file: null,
    },
  );
  assert.deepEqual(
    { ...sql.prepare('SELECT owner,role,session,pair_hash FROM ieum_link').get() },
    { owner: 'a', role: 'pickle', session: 'old', pair_hash: null },
  );
  sql.close();
});

// Run the delivered controller against the in-memory Worker, with minimal view stubs.
test('manager and role views agree on request label and switch to assigned work after approval', async () => {
  const { DB, call } = setup();
  await call('/api/jobs', job, 'a');
  const { runInNewContext } = await import('node:vm');
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  function view(url, who) {
    let cookie;
    const location = new URL(url, site);
    const nodes = new Map();
    const querySelector = (key) => {
      if (!nodes.has(key))
        nodes.set(key, {
          innerHTML: '',
          open: false,
          close() {
            this.open = false;
          },
          showModal() {
            this.open = true;
          },
          addEventListener() {},
          removeAttribute() {},
          querySelector,
        });
      return nodes.get(key);
    };
    const context = {
      document: {
        querySelector,
        addEventListener() {},
        getElementById() {
          return null;
        },
      },
      window: { addEventListener() {} },
      history: { replaceState() {} },
      location,
      setTimeout() {},
      clearTimeout() {},
      setInterval() {},
      URLSearchParams,
      fetch: async (path, opts) => {
        const headers = { ...opts.headers, origin: site };
        if (who) headers['oai-authenticated-user-id'] = who;
        if (cookie) headers.cookie = cookie;
        const result = await worker.fetch(new Request(site + path, { ...opts, headers }), { DB });
        if (result.headers.has('set-cookie')) cookie = result.headers.get('set-cookie').split(';')[0];
        return result;
      },
    };
    const ready = runInNewContext(js, context);
    return {
      ready,
      querySelector,
      html: () => querySelector('#root').innerHTML,
      click: (dataset) => context.click({ dataset }),
      refresh: async () => { await context.watchConnections(); context.render(); },
      poll: context.pollDecision,
    };
  }
  const owner = view('/room#agents', 'a');
  await owner.ready;
  assert.match(owner.html(), /연결 시작/);
  for (const [value, name] of Object.entries({ pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠' })) {
    await owner.click({ action: 'start', value });
    const ticket = owner.html().match(/agent\?join=([a-f0-9]{40})/)[1];
    assert.doesNotMatch(owner.html(), /\[요청 링크\]/);
    const agent = view('/agent?join=' + ticket);
    await agent.ready;
    assert.ok(agent.html().includes(name + ' 연결'));
    assert.match(agent.html(), /연결 요청/);
    await agent.click({ action: 'request', value: ticket });
    const mark = agent.html().match(/dir="ltr">(\d{6})</)[1];
    assert.doesNotMatch(agent.html(), /가상 예시/);
    await owner.refresh();
    // 소유자 화면은 번호를 보여 주지 않고, 비서 화면의 6자리를 직접 입력받는다.
    assert.ok(owner.html().includes('id="pair-mark-' + value + '"'));
    assert.doesNotMatch(owner.html(), new RegExp('dir="ltr">' + mark + '<'));
    owner.querySelector('#pair-mark-' + value).value = mark;
    // 번호를 적고 한 번 누르면 확인 창 없이 승인한다.
    await owner.click({ action: 'approve', value, ticket });
    assert.ok(!owner.querySelector('#modal').open);
    await agent.poll();
    assert.match(agent.querySelector('#list').innerHTML, /가상 예시/);
    await owner.refresh();
  }
  assert.equal(linked(owner.html()), 4);
  assert.match(owner.html(), /미사용 시 [^<]*만료/);
});

test('approved grants and one-time logins have no server deadline and refresh client cookies on use', async () => {
  const { call, sql, lastCookie } = setup();
  const role = 'pickle';
  const { ticket } = await call('/api/start', { role }, 'a');
  const { cookie, mark } = await call('/role-api/request', { ticket });
  await call('/role-api/check', {}, cookie);
  assert.equal(lastCookie(), null);
  await call('/api/approve', { role, ticket, mark }, 'a');
  assert.equal(lastCookie(), null);
  const code = await call('/api/invite', { role: 'duet' }, 'a');
  const direct = await call('/role-api/login', code);
  const verifyRenewal = (expected) => {
    assert.equal(lastCookie().split(';')[0], expected);
    assert.match(lastCookie(), /Path=\/; Max-Age=34560000; HttpOnly; Secure; SameSite=Strict/);
  };
  verifyRenewal(direct);
  assert.equal(
    sql.prepare('SELECT COUNT(*) AS n FROM ieum_link WHERE session IS NOT NULL AND expires IS NULL').get().n,
    2,
  );
  const original = Date.now;
  const start = original();
  try {
    for (const days of [31, 365, 730, 1095, 1460]) {
      Date.now = () => start + days * 86400000;
      for (const key of [cookie, direct]) {
        assert.equal((await call('/role-api/check', {}, key)).status, 'approved');
        verifyRenewal(key);
        await call('/role-api/state', null, key);
        verifyRenewal(key);
      }
      const listing = await call('/api/state', null, 'a');
      assert.equal(lastCookie(), null);
      assert.deepEqual(
        listing.agents.filter((a) => a.connected).map((a) => a.role),
        ['pickle', 'duet'],
      );
    }
    await call('/api/revoke', { role }, 'a');
    await call('/role-api/state', null, cookie, 401);
    assert.equal(lastCookie(), null);
    await call('/role-api/check', {}, cookie, 401);
    await call('/role-api/logout', {}, direct);
    assert.match(lastCookie(), /Max-Age=0;/);
    await call('/role-api/state', null, direct, 401);
    assert.equal(
      (await call('/api/state', null, 'a')).agents.some((x) => x.connected),
      false,
    );
  } finally {
    Date.now = original;
  }
});

test('v2 connections carry forward only when active at the transition', async () => {
  const { call, connect, sql, lastCookie } = setup();
  const keep = await connect('dots');
  const expired = await connect('pickle');
  const cutover = Date.parse('2026-12-15T11:55:23Z') / 1000;
  const old = sql.prepare('UPDATE ieum_link SET expires=? WHERE role=?');
  old.run(cutover + 3600, 'dots');
  old.run(cutover, 'pickle');
  sql.prepare("INSERT INTO ieum_link(owner,role,expires) VALUES('a','duet',?)").run(cutover + 3600);
  const original = Date.now;
  try {
    Date.now = () => (cutover + 7 * 86400) * 1000;
    const visible = (await call('/api/connections', {}, 'a')).agents;
    assert.deepEqual(
      visible.filter((a) => a.connected).map((x) => x.role),
      ['dots'],
    );
    await call('/role-api/check', {}, expired, 401);
    await call('/role-api/state', null, expired, 401);
    assert.equal(lastCookie(), null);
    assert.equal((await call('/role-api/check', {}, keep)).status, 'approved');
    assert.equal((await call('/role-api/state', null, keep)).role, 'dots');
    assert.match(lastCookie(), /Max-Age=34560000/);
    assert.equal(sql.prepare("SELECT expires FROM ieum_link WHERE role='dots'").get().expires, null);
    await call('/api/revoke', { role: 'dots' }, 'a');
    await call('/role-api/check', {}, keep, 401);
  } finally {
    Date.now = original;
  }
});

function bridgeFixture() {
  const { DB, call, connect } = setup();
  const issue = async (role, owner = 'a') => {
    const granted = await call('/api/key', { role }, owner);
    assert.equal(granted.role, role);
    assert.ok(granted.key);
    return granted.key;
  };
  const bridge = async (key, name = 'ieum_status', args = {}, expect = 200, extra = {}) => {
    const headers = { 'Content-Type': 'application/json', ...extra };
    if (key) headers.Authorization = 'Bearer ' + key;
    const req = new Request(site + '/bridge', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: args },
      }),
    });
    const response = await worker.fetch(req, { DB });
    assert.equal(response.status, expect === 'error' ? 200 : expect, name);
    if (!response.ok) return;
    const { result } = await response.json();
    if (expect === 'error') {
      assert.equal(result.isError, true, name);
      return result.content[0].text;
    }
    assert.ok(!result.isError, name);
    return JSON.parse(result.content[0].text);
  };
  const next = async (key) => (await bridge(key, 'ieum_next')).job;
  return { call, connect, issue, bridge, next };
}

test('bridge accepts either key header, rotates keys and distinguishes keyoff from full revoke', async () => {
  const { call, connect, issue, bridge } = bridgeFixture();
  const role = 'duet';
  await call('/api/key', { role }, null, 401);
  await bridge(null, 'ieum_status', {}, 401);
  await bridge('invalid', 'ieum_status', {}, 401);
  const browser = await connect(role);
  const old = await issue(role);
  assert.equal((await bridge(old)).role, role);
  assert.equal((await bridge(null, 'ieum_status', {}, 200, { 'X-Ieum-Key': old })).role, role);
  await bridge(old, 'ieum_status', {}, 403, { Origin: 'https://foreign.example' });
  const fresh = await issue(role);
  await bridge(old, 'ieum_status', {}, 401);
  assert.equal((await bridge(fresh)).role, role);
  await call('/api/keyoff', { role }, 'a');
  await bridge(fresh, 'ieum_status', {}, 401);
  assert.equal((await call('/role-api/state', null, browser)).role, role);
  const last = await issue(role);
  await call('/api/revoke', { role }, 'a');
  await bridge(last, 'ieum_status', {}, 401);
  await call('/role-api/state', null, browser, 401);
});

test('bridge isolates owners and assignments and rejects invalid or unauthorized calls', async () => {
  const { issue, bridge, next } = bridgeFixture();
  const p = await issue('pickle'),
    d = await issue('duet'),
    t = await issue('dots');
  const other = await issue('duet', 'b');
  const { id } = await bridge(p, 'ieum_create', { ...job, roles: ['duet'] });
  for (const key of [t, other]) {
    assert.deepEqual((await bridge(key, 'ieum_list')).jobs, []);
    assert.equal(await next(key), null);
    await bridge(key, 'ieum_get', { id }, 'error');
    await bridge(key, 'ieum_submit', { id, text: '접근 불가' }, 'error');
  }
  await bridge(d, 'ieum_create', job, 'error');
  await bridge(d, 'ieum_finalize', { id, text: '권한 없음' }, 'error');
  await bridge(p, 'ieum_submit', { id, text: '대리 제출' }, 'error');
  await bridge(d, 'ieum_unknown', {}, 'error');
  await bridge(d, 'ieum_get', { id: -1 }, 'error');
  await bridge(d, 'ieum_submit', { id, text: '' }, 'error');
  assert.deepEqual((await next(d)).results, { duet: null });
});

test('a Muse key can submit an approved draft on an existing ordinary job without enabling automation', async () => {
  const { call, issue, bridge, next } = bridgeFixture();
  const { id } = await call('/api/jobs', { ...job, roles: ['muse'] }, 'a');
  const otherTask = await call('/api/jobs', { ...job, request_id: 'other', roles: ['dots'] }, 'a');
  const p = await issue('pickle'),
    m = await issue('muse'),
    foreign = await issue('muse', 'b');
  const draft = { id, text: '일반 문안' };
  const approved = { ...draft, reviewed: true };
  assert.equal((await bridge(m)).manual_submission, 'auto_publish');
  const assigned = await bridge(m, 'ieum_get', { id });
  assert.equal(assigned.automatic, false);
  assert.equal(assigned.muse_submission, 'auto_publish');
  assert.equal(await next(m), null);
  await bridge(m, 'ieum_submit', { ...approved, id: otherTask.id }, 'error');
  await bridge(foreign, 'ieum_submit', approved, 'error');
  assert.equal((await bridge(p, 'ieum_get', { id })).results.muse, null);
  for (let attempt = 0; attempt < 2; attempt++)
    assert.deepEqual(await bridge(m, 'ieum_submit', approved), { ok: true, id });
  await bridge(m, 'ieum_submit', { ...approved, text: '다른 문안' }, 'error');
  assert.equal((await bridge(m, 'ieum_get', { id })).muse_submission, 'submitted');
  const saved = await bridge(p, 'ieum_get', { id });
  assert.deepEqual(saved.results, { muse: draft.text });
  assert.equal(saved.via.muse, '뮤즈 · MCP');
  assert.equal(saved.automatic, false);
  assert.ok(saved.report.includes(draft.text));
  assert.equal((await bridge(m, 'ieum_get', { id })).report, null);
  assert.equal(await next(p), null);
});

test('ordinary Muse results require browser write access or owner registration and approval for each draft', async () => {
  const { call, connect, sql, mcp, web } = setup();
  const { id } = await call('/api/jobs', job, 'a');
  const asOwner = async () => JSON.parse((await mcp('ieum_get', { id })).content[0].text);
  assert.equal((await asOwner()).muse_submission, 'auto_publish');
  const draft = { id, text: '승인 문안' };
  const approved = { ...draft, reviewed: true };
  const old = await connect('muse');
  sql.exec("UPDATE ieum_link SET browser_write=0 WHERE role='muse'");
  assert.equal((await web(old, 'ieum_status')).manual_submission, 'read_only');
  assert.equal((await web(old, 'ieum_get', { id })).muse_submission, 'read_only');
  assert.equal((await call('/role-api/state', null, old)).browser_write, false);
  await web(old, 'ieum_submit', approved, true);
  await call('/role-api/result', approved, old, 403);
  const browser = await connect('muse');
  assert.equal((await web(browser, 'ieum_status')).manual_submission, 'auto_publish');
  assert.equal((await web(browser, 'ieum_get', { id })).muse_submission, 'auto_publish');
  assert.equal((await call('/role-api/state', null, browser)).browser_write, true);
  await call('/role-api/result', draft, browser);
  await call('/role-api/result', { ...draft, reviewed: false }, browser);
  await call('/role-api/result', { ...approved, role: 'duet' }, browser, 403);
  await call('/role-api/result', approved, browser);
  await call('/role-api/result', approved, browser);
  assert.equal((await web(browser, 'ieum_get', { id })).muse_submission, 'submitted');
  assert.equal((await asOwner()).muse_submission, 'submitted');
  await call('/role-api/result', { ...approved, text: '변경' }, browser, 409);
  const second = await call('/api/jobs', { ...job, request_id: 'owner' }, 'a');
  const manual = { id: second.id, role: 'muse', text: '소유자가 검토한 문안' };
  await call('/api/result', manual, 'a');
  await call('/api/result', { ...manual, reviewed: true }, 'a');
  await call('/role-api/result', { ...approved, id: second.id }, browser, 409);
  const [registered, direct] = (await call('/api/state', null, 'a')).jobs;
  assert.equal(registered.results.muse, manual.text);
  assert.equal(registered.via.muse, '관리자 · 웹');
  assert.equal(direct.results.muse, approved.text);
  assert.equal(direct.via.muse, '뮤즈 · 웹');
  assert.ok(!registered.automatic && !direct.automatic);
});

test('four bridge roles deliver one job and one report with write-once submissions', async () => {
  const { issue, bridge, next } = bridgeFixture();
  const p = await issue('pickle'),
    d = await issue('duet'),
    m = await issue('muse'),
    t = await issue('dots');
  const { ok, id } = await bridge(p, 'ieum_create', job);
  assert.equal(ok, true);
  assert.equal((await bridge(p, 'ieum_create', job)).id, id);
  await bridge(p, 'ieum_create', { ...job, source: '변경' }, 'error');
  const list = await bridge(p, 'ieum_list');
  assert.equal(list.role, 'pickle');
  assert.deepEqual(
    list.jobs.map((j) => j.id),
    [id],
  );
  const read = () => bridge(p, 'ieum_get', { id });
  assert.equal((await read()).automatic, true);
  for (const key of [d, m, t]) assert.equal((await next(key)).id, id);
  await bridge(d, 'ieum_submit', { id, text: '준비' });
  await bridge(d, 'ieum_submit', { id, text: '준비' });
  await bridge(d, 'ieum_submit', { id, text: '덮어쓰기' }, 'error');
  assert.equal(await next(d), null);
  assert.deepEqual((await next(t)).results, { dots: null });
  await bridge(t, 'ieum_submit', { id, text: '검증' });
  assert.equal((await read()).report, null);
  await bridge(p, 'ieum_finalize', { id, text: '조기 취합' }, 'error');
  await bridge(m, 'ieum_submit', { id, text: '문안' });
  const ready = await next(p);
  assert.equal(ready.id, id);
  assert.deepEqual(ready.results, { duet: '준비', muse: '문안', dots: '검증' });
  assert.ok(typeof ready.report === 'string' && ready.report.trim());
  await bridge(p, 'ieum_finalize', { id, text: '최종 보고' });
  assert.equal((await read()).final, '최종 보고');
  assert.equal(await next(p), null);
  assert.equal((await bridge(d, 'ieum_get', { id })).final, null);
  await bridge(p, 'ieum_finalize', { id, text: '변경 시도' }, 'error');
});

test('approved browser tools, app keys, and the account queue share new jobs without replaying old ones', async () => {
  const { call, sql, mcp, connect, web } = setup();
  const p = await connect('pickle'),
    d = await connect('duet'),
    m = await connect('muse');
  await call('/api/jobs', { ...job, request_id: 'old' }, 'a');
  const dotsNext = async () => JSON.parse((await mcp('ieum_next_dots', {})).content[0].text).job;
  assert.equal(await dotsNext(), null);
  const { id } = await web(p, 'ieum_create', job);
  const waiting = await web(p, 'ieum_next');
  assert.equal(waiting.job, null);
  assert.deepEqual(waiting.waiting.pending, ['duet', 'muse', 'dots']);
  assert.deepEqual((await web(d, 'ieum_next')).job.results, { duet: null });
  await web(d, 'ieum_submit', { id, text: '준비' });
  await web(d, 'ieum_submit', { id, text: '위임', role: 'muse' }, true);
  assert.equal((await dotsNext()).id, id);
  await mcp('ieum_submit_dots', { id, text: '대조' });
  assert.equal(await dotsNext(), null);
  sql.exec("UPDATE ieum_link SET browser_write=0 WHERE role='muse'");
  await web(m, 'ieum_submit', { id, text: '문안', reviewed: true }, true);
  const fresh = await connect('muse');
  await web(fresh, 'ieum_submit', { id, text: '문안' });
  await web(fresh, 'ieum_submit', { id, text: '문안', reviewed: true });
  const draft = (await web(p, 'ieum_next')).job;
  assert.equal(draft.id, id);
  assert.match(draft.report, /대조/);
  assert.equal(draft.via.dots, '관리자 · ChatGPT');
  assert.equal(draft.via.duet, '듀엣 · 웹 MCP');
  assert.equal(draft.final, null);
  await web(p, 'ieum_finalize', { id, text: '가상 최종 문안' });
  const done = await web(p, 'ieum_get', { id });
  assert.equal(done.final, '가상 최종 문안');
  assert.equal(done.via.final, '피클 · 웹 MCP');
  assert.equal((await web(p, 'ieum_next')).job, null);
  const dView = await web(d, 'ieum_get', { id });
  assert.equal(dView.report, null);
  assert.deepEqual(Object.keys(dView.via), ['duet']);
  await call('/role-api/key', { role: 'muse' }, p, 403);
});

test('external MCP discovery keeps keys out of job data, browser state, and the account plugin', async () => {
  const { call, DB, mcp, sql } = setup();
  const role = 'dots';
  const { key } = await call('/api/key', { role }, 'a');
  const invoke = async (method, params = {}) => {
    const res = await worker.fetch(
      new Request(site + '/bridge', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ jsonrpc: '2.0', id: 4, method, params }),
      }),
      { DB },
    );
    assert.equal(res.status, 200);
    return (await res.json()).result;
  };
  const initialized = await invoke('initialize', { protocolVersion: '2025-06-18' });
  assert.equal(initialized.protocolVersion, '2025-06-18');
  assert.ok(initialized.instructions.trim());
  assert.deepEqual(
    (await invoke('tools/list')).tools.map((x) => x.name).sort(),
    ['ieum_checkin', 'ieum_debate', 'ieum_files', 'ieum_get', 'ieum_list', 'ieum_main', 'ieum_next', 'ieum_post', 'ieum_project', 'ieum_read', 'ieum_share', 'ieum_skill', 'ieum_status', 'ieum_submit', 'ieum_thread'],
  );
  const text = JSON.stringify([
    await call('/api/connections', {}, 'a'),
    await mcp('ieum_list', {}),
    sql.prepare('SELECT * FROM ieum_link').get(),
  ]);
  assert(!text.includes(key));
  assert.equal((await call('/api/connections', {}, 'a')).agents.find((x) => x.role === role).mcp_seen, null);
  await invoke('tools/call', { name: 'ieum_status', arguments: {} });
  const a = (await call('/api/connections', {}, 'a')).agents.find((x) => x.role === role);
  assert.ok(a.mcp_seen);
  assert.equal(a.connected, false);
  const bad = await mcp('ieum_submit', { id: 1, text: 'x' });
  assert(bad.isError);
});

test('each role receives the same current instructions through setup, discovery and job tools', async () => {
  const { call, connect, mcp, web } = setup();
  const created = await call('/api/jobs', job, 'a');
  assert.ok(created.receipt.trim());
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const cookie = await connect(role);
    const { skill } = JSON.parse((await mcp('ieum_setup', { role })).content[0].text);
    assertSkill(skill, role);
    const { result } = await call('/role-api/rpc', { jsonrpc: '2.0', id: 1, method: 'initialize' }, cookie);
    assert.ok(result.instructions.includes(skill.instructions));
    assert.deepEqual(await web(cookie, 'ieum_skill'), { role, skill });
    await web(cookie, 'ieum_skill', { role: 'owner' }, true);
    for (const [name, args] of [
      ['ieum_status'],
      ['ieum_list'],
      ['ieum_list', { details: true }],
      ['ieum_next'],
      ['ieum_get', { id: created.id }],
    ]) {
      const response = await web(cookie, name, args);
      assert.deepEqual(response.skill, skill, role + ' ' + name);
      if (name === 'ieum_next') assert.equal(response.job, null);
      if (name === 'ieum_get') {
        assert.equal(response.brief.role, role);
        assert.ok(response.brief.action.trim() && response.brief.task.trim());
        assert.deepEqual(response.brief.assignments.map((a) => a.role), role === 'pickle' ? job.roles : [role]);
        assert.ok(response.brief.assignments.every((a) => a.task.trim()));
      }
    }
  }
});

test('account Dots calls report successful reads and submissions by owner independently of all other connections', async () => {
  const { call, mcp, connect, sql } = setup();
  const account = async (who = 'a') =>
    (await call('/api/connections', {}, who)).agents.find((x) => x.role === 'dots').account;
  const list = async (who = 'a') => JSON.parse((await mcp('ieum_list', {}, who)).content[0].text);
  assert.equal(await account(), null);
  assert.equal((await list()).dots_account, null);
  assert.ok((await mcp('ieum_next_dots', {}, null)).isError);
  assert.equal(await account(), null);
  const empty = await mcp('ieum_next_dots');
  const { skill, automation_hint, ...queue } = JSON.parse(empty.content[0].text);
  assert.match(automation_hint, /ieum_checkin_dots/);
  assertSkill(skill, 'dots');
  assert.deepEqual(queue, { role: 'dots', job: null });
  const read = await account();
  assert.ok(read.last_read && read.had_job === false && read.last_submit === null);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM ieum_link').get().n, 0);
  assert.equal((await list('b')).dots_account, null);
  assert.equal(await account('b'), null);
  const pickle = await connect('pickle');
  const { id } = await call('/role-api/jobs', { ...job, roles: ['dots'] }, pickle);
  const next = JSON.parse((await mcp('ieum_next_dots')).content[0].text);
  assert.equal(next.job.id, id);
  assert.deepEqual(next.skill, skill);
  assert.equal((await account()).had_job, true);
  assert.ok((await mcp('ieum_submit_dots', { id: 9999, text: '없는 건' })).isError);
  assert.equal((await account()).last_submit, null);
  assert.equal((await mcp('ieum_submit_dots', { id, text: '대조 완료' })).isError, undefined);
  const submitted = (await list()).dots_account;
  assert.ok(submitted.last_submit && submitted.last_read && submitted.had_job);
  assert.deepEqual(Object.keys(submitted).sort(), ['had_job', 'last_read', 'last_submit']);
  assert.deepEqual((await call('/role-api/state', null, pickle)).agents, []);
  await call('/api/revoke', { role: 'dots' }, 'a');
  assert.deepEqual(await account(), submitted);
  assert.equal(await account('b'), null);
});
test('browser-only disconnect keeps role key working, cancels pending access and cannot affect another account', async () => {
  const { call, connect, issue, bridge } = bridgeFixture();
  const role = 'dots';
  const browser = await connect(role),
    key = await issue(role);
  const other = await issue(role, 'b');
  await bridge(key, 'ieum_create', job, 'error');
  const get = async () => (await call('/api/connections', {}, 'a')).agents.find((x) => x.role === role);
  assert.equal((await get()).mcp_seen, null);
  const { ticket } = await call('/api/start', { role }, 'a');
  const { cookie, mark } = await call('/role-api/request', { ticket });
  await call('/role-api/browseroff', { role }, browser, 403);
  await call('/api/browseroff', { role }, null, 401);
  await call('/api/browseroff', { role: 'owner' }, 'a', 400);
  await call('/api/browseroff', { role }, 'b');
  assert.equal((await get()).connected, true);
  await call('/api/browseroff', { role }, 'a');
  const revoked = await get();
  assert.ok(!revoked.connected && revoked.mcp_issued && !revoked.pair);
  await call('/role-api/state', null, browser, 401);
  await call('/role-api/check', {}, cookie, 401);
  await call('/api/approve', { role, ticket, mark }, 'a', 409);
  assert.equal((await bridge(key)).role, 'dots');
  assert.equal((await bridge(other)).role, 'dots');
  const invite = await call('/api/invite', { role }, 'a');
  await call('/api/browseroff', { role }, 'a');
  await call('/role-api/login', invite, null, 401);
  assert.ok((await get()).mcp_seen);
});

// Execute the shipped script with a minimal DOM adapter, without any browser or network.
async function viewModel(route, who, fixture = setup()) {
  const { runInNewContext } = await import('node:vm');
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  const nodes = new Map(),
    handlers = {},
    rpc = [],
    requests = [],
    addresses = [];
  const querySelector = (s) => {
    if (!nodes.has(s))
      nodes.set(s, {
        innerHTML: '',
        open: false,
        disabled: false,
        showModal() {
          this.open = true;
        },
        close() {
          this.open = false;
        },
        setAttribute() {},
        removeAttribute() {},
        addEventListener() {},
        focus() {},
        querySelector,
      });
    return nodes.get(s);
  };
  const ctx = {
    document: {
      querySelector,
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        const previous = handlers[k];
        handlers[k] = previous && ['input', 'change'].includes(k)
          ? (event) => { previous(event); return fn(event); } : fn;
      },
      getElementById: () => null,
    },
    location: new URL(route, site), TextEncoder,
    URLSearchParams,
    setTimeout() {},
    clearTimeout() {},
    setInterval() {},
    window: { addEventListener() {}, scrollTo() {} },
    crypto,
    history: { replaceState: (state, title, to) => { addresses.push(to); } },
    FormData: class {
      constructor(form) {
        return form.data;
      }
    },
    fetch: async (path, opts) => {
      requests.push(path);
      if (path === '/role-api/rpc') rpc.push(JSON.parse(opts.body).params);
      const headers = { ...opts.headers, Origin: site };
      if (who?.startsWith('__Host-')) headers.Cookie = who;
      else if (who) headers['oai-authenticated-user-id'] = who;
      return worker.fetch(new Request(site + path, { ...opts, headers }), { DB: fixture.DB });
    },
  };
  await runInNewContext(js, ctx);
  return {
    ctx,
    html: (s = '#root') => querySelector(s).innerHTML,
    click: (action, value, id) => ctx.click({ dataset: { action, value, id } }),
    loadConnectionSummary: async () => { await ctx.watchConnections(); ctx.render(); },
    submit: (id, dataset, fields) =>
      handlers.submit({
        preventDefault() {},
        target: {
          id,
          dataset,
          data: new URLSearchParams(fields),
          querySelector: () => ({ disabled: false }),
        },
      }),
    handlers,
    rpc,
    requests,
    addresses,
  };
}

test('owner connection cards and each role browser display matching instructions without running the queue', async () => {
  const fixture = setup();
  const owner = await viewModel('/room#agents', 'a', fixture);
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const cookie = await fixture.connect(role);
    const { skill } = await fixture.web(cookie, 'ieum_skill');
    const agent = await viewModel('/agent', cookie, fixture);
    for (const html of [owner.html(), agent.html()]) {
      assert.ok(html.includes('data-panel="skill-' + role + '"'));
      assert.ok(html.includes('id="instructions-' + role + '"'));
      assert.ok(html.includes('href="/skills/ieum-' + role + '.zip"'));
      assert.ok(html.includes(skill.version) && html.includes(skill.revision));
    }
    assert.equal((agent.html().match(/class="role-skill"/g) || []).length, 1);
    const message = JSON.parse(fs.readFileSync('ui/prompts.json','utf8'))[role].recommended;
    const decode = s=>s.replaceAll('&#39;', "'").replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    const getCopy = html => decode(html.split('id="instructions-' + role + '">')[1].split('</div>')[0]);
    const setupText = getCopy(owner.html());
    assert.ok(setupText.startsWith(message + '\n\n') && setupText.endsWith(skill.instructions));
    assert.equal(getCopy(agent.html()),skill.instructions);
    assert.equal(setupText.split(message).length,2);
    assert.ok(!agent.rpc.some((p) => p.name === 'ieum_next'));
  }
});

test('monitor settings reload the saved target without claiming that an external schedule exists', async () => {
  const fixture = setup();
  const ui = await viewModel('/room#agents', 'a', fixture);
  assert.match(ui.html(), /data-panel="ops-fallback-pickle"/);
  async function save(minutes, confirmed = false) {
    const input = (key, value, checked) => ui.handlers.input({ target: {
      closest: () => true, dataset: { ac: key, role: 'pickle' }, value, checked,
    }});
    input('minutes', String(minutes), false);
    if (confirmed) input('verified', '', true);
    await ui.ctx.click({ dataset: { action: 'automation-op', value: 'save', role: 'pickle' } });
    const { agents } = await fixture.call('/api/connections', {}, 'a');
    return agents.find((a) => a.role === 'pickle').monitor;
  }
  const target = await save(60);
  assert.equal(target.interval_minutes, 60);
  assert.equal(target.external_confirmed, false);
  const confirmed = await save(60, true);
  assert.equal(confirmed.external_confirmed, true);
  assert.equal((await save(0)).interval_minutes, 0);
  assert.ok(ui.requests.filter((path) => path === '/api/monitor').length >= 3);
});

test('entering a role board selects its next assignment once and refresh preserves a manual selection', async () => {
  const fixture = setup();
  const pickle = await fixture.connect('pickle');
  await fixture.web(pickle, 'ieum_create', { ...job, title: '지금 처리할 건' });
  const manual = await fixture.call('/api/jobs', { ...job, title: '일반 업무 선택', request_id: 'later' }, 'a');
  const role = await viewModel('/agent', await fixture.connect('duet'), fixture);
  assert.match(role.html('#detail'), /지금 처리할 건/);
  assert.match(role.html('#detail'), /<details class="fold job-brief" data-panel="job-\d+-brief" open>/);
  await role.click('select', undefined, String(manual.id));
  await role.click('refresh');
  assert.match(role.html('#detail'), /일반 업무 선택/);
  assert.ok(!role.rpc.some((p) => p.name === 'ieum_next'));
});

test('Pickle registration defaults to classification, owner handoff passes all candidates, ordinary entry keeps manual roles', async () => {
  const fixture = setup();
  const owner = await viewModel('/room', 'a', fixture);
  const auto = /<input(?=[^>]*name="auto_assign")(?=[^>]*\bchecked\b)[^>]*>/;
  await owner.click('new');
  assert.doesNotMatch(owner.html(), auto);
  await owner.click('job-list');
  await owner.click('handoff');
  // 맡기기는 후보 전원을 넘기고 피클이 담당을 고른다.
  assert.doesNotMatch(owner.html(), auto);
  assert.match(owner.html(), /name="roles" value="muse" checked/);
  const pickle = await viewModel('/agent', await fixture.connect('pickle'), fixture);
  await pickle.click('new');
  assert.match(pickle.html(), auto);
  await pickle.submit('new', { req: 'pick-default', handoff: 'no' }, {
    title: '행사 준비 계획과 사실 검증',
    source: '가상 강연',
    auto_assign: 'on',
  });
  assert.equal(pickle.rpc.find((p) => p.name === 'ieum_create')?.arguments.auto_assign, true);
  const [saved] = (await fixture.call('/api/state', null, 'a')).jobs;
  assert.equal(saved.automatic, true);
  assert.deepEqual(Object.keys(saved.results), ['duet', 'dots']);
  assert.match(pickle.html('#detail'), /<details class="fold job-brief" data-panel="job-\d+-brief" open>/);
});

test('an owner can request or cancel a Pickle summary for a ready ordinary job', async () => {
  const fixture = setup();
  const { id } = await fixture.call('/api/jobs', { ...job, roles: ['dots'] }, 'a');
  const owner = await viewModel('/room', 'a', fixture);
  assert.doesNotMatch(owner.html('#detail'), /data-action="reportrequest"/);
  await fixture.call('/api/result', { id, role: 'dots', text: '대조 결과' }, 'a');
  await owner.click('refresh');
  assert.match(owner.html('#detail'), /data-action="reportrequest"[^>]*data-value="yes"[\s\S]*?피클에게 보고 요청/);
  const pickle = await fixture.connect('pickle');
  const next = async () => (await fixture.web(pickle, 'ieum_next')).job;
  assert.equal(await next(), null);
  await owner.click('reportrequest', 'yes', String(id));
  assert.match(owner.html('#detail'), /data-value="no"[\s\S]*?보고 요청 취소/);
  const ready = await next();
  assert.equal(ready.id, id);
  assert.equal(ready.automatic, false);
  assert.match(ready.report, /대조 결과/);
  await owner.click('reportrequest', 'no', String(id));
  assert.equal(await next(), null);
  const [saved] = (await fixture.call('/api/state', null, 'a')).jobs;
  assert.equal(saved.results.dots, '대조 결과');
  assert.equal(saved.report, ready.report);
});

for (const operation of ['confirm', 'followup']) {
  test('only the owner can review a delivered report via ' + operation, async () => {
    const fixture = setup();
    const pickle = await fixture.connect('pickle');
    const { id } = await fixture.web(pickle, 'ieum_create', { ...job, roles: ['dots'] });
    await fixture.call('/api/result', { id, role: 'dots', text: '날짜 대조' }, 'a');
    await fixture.web(pickle, 'ieum_finalize', { id, text: '최종 보고 원문' });
    const lead = await viewModel('/agent', pickle, fixture);
    assert.match(lead.html('#detail'), /확인 대기/);
    assert.doesNotMatch(lead.html('#detail'), /data-action="reportreview"/);
    const owner = await viewModel('/room', 'a', fixture);
    await owner.click('filter', '확인 대기');
    assert.match(owner.html('#detail'), /최종 보고 원문/);
    assert.match(owner.html('#detail'), /data-action="reportreview"/);
    await owner.click('reportreview', operation, String(id));
    assert.match(owner.html('#modal'), /id="review"/);
    const dataset = { id: String(id), operation };
    const jobs = async () => (await fixture.call('/api/state', null, 'a')).jobs;
    assert.equal((await jobs())[0].lifecycle, 'awaiting_review');
    if (operation === 'confirm') {
      await owner.submit('review', dataset, {});
      assert.equal((await jobs())[0].lifecycle, 'closed');
      await owner.click('filter', '완료');
      assert.match(owner.html('#detail'), /최종 보고 원문/);
      assert.doesNotMatch(owner.html('#detail'), /data-action="reportreview"/);
      return;
    }
    assert.match(owner.html('#modal'), /name="feedback"/);
    assert.doesNotMatch(owner.html('#modal'), /<input[^>]*name="roles"[^>]*checked/);
    const feedback = '다시 확인 <script>금지</script>';
    await owner.submit('review', dataset, { feedback, roles: 'duet', workflow: 'sequential' });
    const [child, parent] = await jobs();
    assert.equal(parent.lifecycle, 'followup');
    assert.equal(parent.final, '최종 보고 원문');
    assert.equal(child.parent_id, id);
    assert.deepEqual(child.flow.sequence, ['duet', 'pickle']);
    await owner.click('filter', '수정 요청');
    assert.match(owner.html('#detail'), /data-action="related"/);
    await owner.click('related', String(child.id));
    assert.match(owner.html('#detail'), /&lt;script&gt;금지&lt;\/script&gt;/);
    assert.doesNotMatch(owner.html('#detail'), /<script>/);
  });
}

test('the Muse browser checks approval and the selected ordinary job before submitting through MCP', async () => {
  const fixture = setup();
  const { id } = await fixture.call('/api/jobs', job, 'a');
  const cookie = await fixture.connect('muse');
  const ui = await viewModel('/agent', cookie, fixture);
  assert.match(ui.html('#detail'), /data-action="result"/);
  await ui.click('result');
  assert.doesNotMatch(ui.html('#modal'), /<input[^>]*name="reviewed"[^>]*required/);
  const text = '변경 후 승인한 문안';
  const target = {
    id: 'write',
    dataset: { kind: 'result', id: String(id) },
    data: new URLSearchParams({ text }),
    querySelector: () => ({ disabled: false }),
  };
  ui.handlers.input({ target: { name: 'text', form: target } });
  const submit = () => ui.handlers.submit({ preventDefault() {}, target });
  ui.rpc.length = 0;
  const updateSource = fixture.sql.prepare('UPDATE ieum_job SET source=? WHERE id=?');
  updateSource.run('변경된 원문', id);
  await submit();
  assert.deepEqual(ui.rpc, [{ name: 'ieum_get', arguments: { id } }]);
  updateSource.run(job.source, id);
  ui.rpc.length = 0;
  await submit();
  assert.deepEqual(ui.rpc, [
    { name: 'ieum_get', arguments: { id } },
    { name: 'ieum_submit', arguments: { id, text } },
    { name: 'ieum_list', arguments: { details: true } },
  ]);
  assert.match(ui.html('#detail'), /변경 후 승인한 문안/);
  assert.doesNotMatch(ui.html('#detail'), /data-action="result"/);
  const [saved] = (await fixture.call('/api/state', null, 'a')).jobs;
  assert.equal(saved.via.muse, '뮤즈 · 웹 MCP');
  assert.equal(saved.automatic, false);
});

test('an older read-only Muse browser can view the ordinary job while the owner can register a draft', async () => {
  const fixture = setup();
  await fixture.call('/api/jobs', job, 'a');
  const cookie = await fixture.connect('muse');
  fixture.sql.exec("UPDATE ieum_link SET browser_write=0 WHERE role='muse'");
  const legacy = (await viewModel('/agent', cookie, fixture)).html('#detail');
  assert.match(legacy, /읽기 전용/);
  assert.doesNotMatch(legacy, /data-action="result"/);
  const owner = await viewModel('/room', 'a', fixture);
  assert.match(owner.html('#detail'), /data-target="muse-manual-request"/);
  assert.doesNotMatch(owner.html('#detail'), /\[업무 번호\]/);
  assert.match(owner.html('#detail'), /data-action="muse"/);
  await owner.click('muse');
  assert.doesNotMatch(owner.html('#modal'), /<input[^>]*name="reviewed"[^>]*required/);
});

test('account activity refreshes independently of browser sessions, pending credentials do not count as confirmed', async () => {
  const fixture = setup();
  await fixture.call('/api/key', { role: 'dots' }, 'a');
  const ui = await viewModel('/room#agents', 'a', fixture);
  assert.equal(linked(ui.html()), 0);
  assert.match(ui.html(), /발급됨 · 첫 호출 대기/);
  assert.match(ui.html(), /조회 문구 복사/);
  assert.doesNotMatch(ui.html(), /계정 조회 성공/);
  await fixture.mcp('ieum_next_dots');
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /계정 조회 성공/);
  assert.match(ui.html(), /조회 당시 대기 없음/);
  assert.equal(linked(ui.html()), 1);
  await fixture.connect('dots');
  await ui.loadConnectionSummary();
  assert.equal(linked(ui.html()), 1);
  assert.match(ui.html(), /브라우저만 해제/);
  assert.match(ui.html(), /브라우저와 키 함께 해제/);
  await ui.click('askbrowseroff', 'dots');
  assert.match(ui.html('#modal'), /연결 키와 앱에서 승인한 연결/);
  assert.doesNotMatch((await viewModel('/room#agents', 'b', fixture)).html(), /계정 조회 성공/);
});
test('연결 키 화면은 한 이름(연결 키)만 쓰고, PC 연결 도구의 키를 앱에 넣은 키로 말하지 않는다', async () => {
  const f = setup();
  // 듀엣은 PC 연결 도구만 키를 쓴다. 앱에 넣은 키는 아직 없다.
  f.sql.exec("INSERT INTO ieum_role_key(digest,owner,role,kind,revision,issued_at) VALUES('" + 'a'.repeat(64) + "','a','duet','mcp','r1',1700000000)");
  const ui = await viewModel('/room#agents', 'a', f);
  assert.doesNotMatch(ui.html(), /MCP 키|외부 MCP|MCP 해제|업무 키/);
  await ui.click('mcpconfig', 'duet');
  let box = ui.html('#modal');
  assert.match(box, />키 만들기</, '앱에 넣은 키가 없으면 교체가 아니라 만들기');
  assert.match(box, /PC 연결 도구는 자기 키를 따로 씁니다/);
  assert.match(box, /openapi\.json\?role=duet&amp;auth=key/);
  assert.doesNotMatch(box, /MCP 키|외부 MCP|업무 키/);
  await ui.click('issuekey', 'duet');
  box = ui.html('#modal');
  assert.match(box, /PC 연결 도구가 쓰는 키는 그대로/);
  await ui.click('newkey', 'duet');
  await ui.click('mcpconfig', 'duet');
  box = ui.html('#modal');
  assert.match(box, />키 바꾸기</);
  assert.match(box, />연결 키 끊기</);
  await ui.click('askoff', 'duet');
  assert.match(ui.html('#modal'), /앱에 넣은 키와 PC 연결 도구의 키를 모두 끊습니다/);
});
test('비서 입장 · 이미 다른 비서가 쓰는 브라우저면 그 자리에서 연결을 끊고 새 연결로 이어 간다', async () => {
  const f = setup(), cookie = await f.connect('pickle');
  const invite = await f.call('/api/start', { role: 'muse' }, 'a');
  const ui = await viewModel('/agent?join=' + invite.ticket, cookie, f);
  assert.match(ui.html(), /이 브라우저는 피클 비서가 쓰고 있습니다/);
  assert.match(ui.html(), /data-action="unjoin"[^>]*>[^<]*이 브라우저 연결 끊기/);
  await ui.click('unjoin', 'pickle');
  assert.match(ui.html('#modal'), /피클 연결이 끊깁니다/);
  assert.ok(!ui.requests.includes('/role-api/logout'), '물어보기 전에는 끊지 않는다');
  await ui.click('unjoinnow');
  assert.ok(ui.requests.includes('/role-api/logout'));
  assert.match(ui.html(), /뮤즈 연결<\/h1>/);
});
test('비서 입장 · 이미 연결된 브라우저 안내는 같은 협업실·같은 비서·살아 있는 글일 때만 나오고 끊기 단추가 없다', async () => {
  const f = setup(), cookie = await f.connect('pickle');
  const invite = await f.call('/api/start', { role: 'pickle' }, 'a');
  const before = f.sql.prepare("SELECT * FROM ieum_link WHERE owner='a' AND role='pickle'").get();
  const ui = await viewModel('/agent?join=' + invite.ticket, cookie, f);
  assert.match(ui.html(), /이미 연결돼 있습니다/);
  assert.match(ui.html(), /<a [^>]*href="\/role-api\/pickle\/check"[^>]*>연결 시험</);
  assert.doesNotMatch(ui.html(), /unjoin|끊기|data-action="request"/);
  // 시험하고 뒤로 와도 끝난 글을 다시 열지 않는다. 그 주소를 다시 열면 ‘연결 끊기’가 나온다. 예약 조회가 있는 화면으로 온다
  assert.deepEqual(ui.addresses, ['/agent#automation']);
  // 새 권한도 새 쿠키도 주지 않고, 보낸 글도 그대로 둔다
  assert.deepEqual(await f.call('/role-api/preview', { ticket: invite.ticket }, cookie), { role: 'pickle', until: invite.until, linked: true });
  assert.equal(f.lastCookie(), null);
  assert.deepEqual(f.sql.prepare("SELECT * FROM ieum_link WHERE owner='a' AND role='pickle'").get(), before);
  await f.call('/role-api/request', { ticket: invite.ticket }, cookie, 409);
  // 피클이 아니면 연결 시험이 없다. 업무함만 권한다
  const duet = await f.connect('duet'), more = await f.call('/api/start', { role: 'duet' }, 'a');
  const screen = (await viewModel('/agent?join=' + more.ticket, duet, f)).html();
  assert.match(screen, /이미 연결돼 있습니다[\s\S]*href="\/agent"/);
  assert.doesNotMatch(screen, /role-api|끊기/);
});
test('비서 입장 · 남의 협업실이나 다른 비서의 글, 끝난 글이면 이미 연결됐다고 하지 않고 거절한다', async () => {
  const f = setup(), cookie = await f.connect('pickle');
  const other = await f.call('/api/start', { role: 'pickle' }, 'b');
  const muse = await f.call('/api/start', { role: 'muse' }, 'a');
  const gone = await f.call('/api/start', { role: 'pickle' }, 'a');
  await f.call('/api/deny', { role: 'pickle', ticket: gone.ticket }, 'a');
  for (const { ticket } of [other, muse, gone]) {
    await f.call('/role-api/preview', { ticket }, cookie, 409);
    const html = (await viewModel('/agent?join=' + ticket, cookie, f)).html();
    assert.doesNotMatch(html, /이미 연결돼 있습니다|role-api/);
    assert.match(html, /이 브라우저는 피클 비서가 쓰고 있습니다/);
  }
});
test('비서 입장 · 일시정지나 꺼 둔 비서면 로그인 화면 대신 까닭과 다시 확인 단추를 보인다', async () => {
  const f = setup(), cookie = await f.connect('pickle'), muse = await f.connect('muse');
  await f.call('/api/roompause', { action: 'pause', until: 'manual' }, 'a');
  const paused = (await viewModel('/agent', cookie, f)).html();
  assert.match(paused, /지금은 쉬는 중입니다/);
  assert.match(paused, /일시정지 중입니다/);
  assert.match(paused, /href="\/agent"[^>]*>다시 확인</);
  assert.doesNotMatch(paused, /연결 코드|서버에 연결하지 못했습니다/);
  await f.call('/api/roompause', { action: 'resume' }, 'a');
  await f.call('/api/roleswitch', { action: 'set', role: 'muse', enabled: false }, 'a');
  const off = (await viewModel('/agent', muse, f)).html();
  assert.match(off, /지금은 쉬는 중입니다/);
  assert.doesNotMatch(off, /연결 코드|서버에 연결하지 못했습니다/);
  // 띠의 문장만 본다. 피클 지침에는 ‘저장소가 쉬는 중이라는 답’이라는 말이 있다
  assert.doesNotMatch((await viewModel('/agent', cookie, f)).html(), /지금은 쉬는 중입니다/);
});
test('피클 배정 화면 · 콘텐츠 업무에서 웹 조사를 맡길 비서를 고르면 조사 결과물이 함께 등록된다', async () => {
  const f = setup(), cookie = await f.connect('pickle');
  const image = { kind: 'image', format: 'jpg', options: { ratio: '4:5' } };
  f.sql.exec("INSERT INTO ieum_content(owner,request_id,title,body,created_at) VALUES('a','c1','빵집 새 메뉴','{}',1700000000)");
  const plan = (request_id, title, more) => f.call('/api/pickleplan', { action: 'create', request_id, title, source: '소금빵', roles: ['dots', 'muse'], ...more }, 'a');
  await plan('c1', '빵집 새 메뉴', { workflow: 'sequential', deliverables: [image] });
  await plan('p2', '포스터 업무', { workflow: 'parallel', deliverables: [image] });
  const ui = await viewModel('/agent', cookie, f);
  const open = async (title) => {
    const id = f.sql.prepare('SELECT id FROM ieum_plan_request WHERE title=?').get(title).id;
    await ui.ctx.click({ dataset: { action: 'plan-assign', plan: String(id) } });
    return id;
  };
  await open('포스터 업무');
  assert.doesNotMatch(ui.html(), /웹 조사 맡기기/, '결과물이 정해진 보통 업무에는 서버가 조사 결과물을 더 받지 않는다');
  const id = await open('빵집 새 메뉴');
  assert.match(ui.html(), /웹 조사 맡기기/);
  assert.match(ui.html(), /name="research"/);
  await ui.submit('new', { plan: String(id), req: 'c1', handoff: 'no' }, [['roles', 'dots'], ['roles', 'muse'], ['research', 'dots'], ['task_dots', '웹에서 찾아 출처를 적기']]);
  const kinds = f.sql.prepare('SELECT kind,role FROM ieum_deliverable ORDER BY position').all().map((x) => x.kind + ':' + x.role);
  assert.deepEqual(kinds.filter((x) => x.startsWith('research')), ['research:dots']);
  assert.equal(kinds.length, 2);
});
test('job filters, actionable status and title or number search reflect the selected role', async () => {
  const { html, ctx, handlers, click } = await viewModel('/demo');
  assert.match(html('#tabs'), /확인 필요/);
  assert.equal([...html('#tabs').matchAll(/data-value=/g)].length, 4);
  assert.match(html('#list'), /닷츠 결과를 기다리는 중/);
  await click('filter', '확인 필요');
  assert.match(html('#list'), /시민 강연/);
  assert.doesNotMatch(html('#list'), /교류회|워크숍/);
  await click('filter', '완료');
  const complete = html('#detail');
  assert.ok(
    complete.indexOf('피클의 최종 보고') > 0 &&
      complete.indexOf('피클의 최종 보고') < complete.indexOf('비서별 결과') &&
      complete.indexOf('비서별 결과') < complete.indexOf('부탁한 내용'),
  );
  await click('filter', '전체');
  handlers.input({ target: { id: 'search', value: '#002' } });
  assert.match(html('#list'), /교류회/);
  assert.doesNotMatch(html('#list'), /워크숍|시민 강연/);
  await ctx.switchTo('dots');
  assert.doesNotMatch(html('#list'), /보고 차례/);
  assert.doesNotMatch(html(), /피클에 맡기기/);
});
test('피클에 맡기기는 업무를 직접 등록하지 않고 선택한 후보·요청 사항으로 배정 요청만 저장한다', async () => {
  const { html, click, requests, handlers } = await viewModel('/room', 'a');
  await click('handoff');
  assert.match(html(), /피클에게 맡기기/);
  assert.match(html(), /name="directive"/);
  const before = requests.length;
  const data = new URLSearchParams({ title: '행사', source: '<script>test</script>', roles: 'dots', directive: '수치만 확인', plan_workflow: '' });
  const btn = { disabled: false };
  const target = { data, id: 'new', dataset: { req: 'idem1', handoff: 'yes' }, querySelector: () => btn, insertAdjacentHTML() {} };
  await handlers.submit({ preventDefault() {}, target });
  const sent = requests.slice(before);
  assert.ok(sent.includes('/api/pickleplan'));
  assert.ok(!sent.includes('/api/jobs'));
});
test('public guide deep links choose the correct workflow with independent copy targets', async () => {
  const guide = await viewModel('/guide/detail#dots');
  const p = guide.html('#prompts');
  assert.ok(p.indexOf('ieum_next_dots') >= 0 && p.indexOf('ieum_next_dots') < p.indexOf('ieum_status'));
  assert.match(p, /일 한 건 시키기/);
  for (const role of ['duet', 'muse', 'pickle', 'dots']) {
    await guide.click('prompts', role);
    const html = guide.html('#prompts');
    const ids = [...html.matchAll(/id="(clip\d+)"/g)].map((m) => m[1]);
    assert.ok(ids.length >= 5);
    assert.equal(ids.length, new Set(ids).size);
    for (const id of ids) assert.ok(html.includes('data-target="' + id + '"'));
  }
  const home = await viewModel('/');
  assert.match(home.html(), /피클 최종 보고 예시/);
  assert.deepEqual(home.requests, []);
});
test('Duet setup provides the hosted OAuth link and a status-only test without obtaining an API key', async () => {
  const fixture = setup();
  const ui = await viewModel('/room#agents', 'a', fixture);
  assert.match(ui.html(), /연결 방법<\/button>/);
  await ui.click('oauthsetup');
  assert.match(ui.html('#modal'), /https:\/\/claude.ai\/customize\/connectors/);
  assert.match(ui.html('#modal'), /CIMD/);
  assert.match(ui.html('#modal'), /ieum_status/);
  assert.ok(!ui.requests.includes('/api/key'));
  const guide = await viewModel('/guide/detail#duet');
  assert.match(guide.html('#prompts'), /Claude 커넥터 열기/);
  assert.match(guide.html('#prompts'), /OAuth 2.1/);
});

test('Muse trial guide and controls distinguish consent, success and renewal from work access', async () => {
  const fixture = setup();
  const ui = await viewModel('/room#agents', 'a', fixture);
  assert.doesNotMatch(ui.html(), /기존 뮤즈 상태 조회 시험|시험만 해제/);
  await ui.click('museoauthsetup', 'muse');
  const guide = await viewModel('/guide/detail#muse');
  for (const html of [ui.html('#modal'), guide.html('#prompts')]) {
    assert.ok(html.includes('https://ieum.example.invalid/muse/bridge'));
    assert.match(html, /기존 custom\.ieum과 API 키는 변경하지 마/);
    assert.match(html, /PKCE S256/);
    assert.match(html, /id="muse-trial-client-id">ieum-muse-status</);
    assert.match(html, /data-target="muse-trial-client-id"/);
    assert.match(html, /data-target="muse-trial-check"/);
  }
  await ui.click('close');
  fixture.sql.exec(
    "INSERT INTO ieum_muse_trial(request_hash,owner,client_id,redirect_uri,scope,challenge,pending_until,issued,access_until) VALUES('test','a','local','local','ieum.muse.status','local',0,100,4102444800)",
  );
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /승인 완료 · ieum_status 호출 대기/);
  assert.doesNotMatch(ui.html(), /ieum_status 성공/);
  fixture.sql.exec('UPDATE ieum_muse_trial SET seen=200, refreshed=300');
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /ieum_status 성공/);
  assert.match(ui.html(), /토큰 갱신/);
  assert.equal(linked(ui.html()), 0);
  await ui.click('askmuseoauthoff');
  assert.match(ui.html('#modal'), /시험만 해제/);
  await ui.click('museoauthoff');
  assert.ok(ui.requests.includes('/api/museoauthoff'));
  assert.doesNotMatch(ui.html(), /시험만 해제/);
  for (const endpoint of ['key', 'keyoff', 'revoke', 'oauthoff', 'browseroff'])
    assert.ok(!ui.requests.includes('/api/' + endpoint));
});

test('Muse work OAuth UI offers separate approval, read-only verification and independent disconnection', async () => {
  const fixture = setup();
  const ui = await viewModel('/room#agents', 'a', fixture);
  await ui.click('museworksetup', 'muse');
  const guide = await viewModel('/guide/detail#muse');
  for (const html of [ui.html('#modal'), guide.html('#prompts')]) {
    assert.match(html, /id="muse-work-client-id">ieum-muse-work</);
    assert.match(html, /muse-work\/bridge/);
    assert.match(html, /count_only:true/);
    assert.match(html, /(<b>|‘)승인(<\/b>|’)을 누르세요/);
    for (const name of ['url', 'client-id', 'prompt', 'check']) {
      assert.ok(html.includes('data-target="muse-work-' + name + '"'));
      assert.ok(html.includes('id="muse-work-' + name + '"'));
    }
  }
  await ui.click('close');
  fixture.sql.exec(
    "INSERT INTO ieum_muse_work(request_hash,owner,client_id,redirect_uri,scope,challenge,pending_until,issued,access_until) VALUES('test','a','ieum-muse-work','local','ieum.muse.work','local',0,100,4102444800)",
  );
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /업무 승인 완료 · 첫 호출 대기/);
  assert.equal(linked(ui.html()), 0);
  fixture.sql.exec('UPDATE ieum_muse_work SET seen=120, last_status=120');
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /업무 OAuth 호출 확인/);
  assert.equal(linked(ui.html()), 1);
  fixture.sql.exec('UPDATE ieum_muse_work SET seen=300, last_read=140,last_submit=250,refreshed=280');
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /업무 OAuth 제출 확인/);
  assert.match(ui.html(), /업무 조회 /);
  assert.match(ui.html(), /토큰 갱신 /);
  await ui.click('askmuseworkoff');
  assert.match(ui.html('#modal'), /기존 custom\.ieum 키/);
  await ui.click('museworkoff');
  assert.ok(ui.requests.includes('/api/museworkoff'));
  assert.doesNotMatch(ui.html(), /업무 OAuth 제출 확인/);
  assert.equal(linked(ui.html()), 0);
  for (const op of ['key', 'keyoff', 'revoke', 'museoauthoff', 'oauthoff', 'browseroff'])
    assert.ok(!ui.requests.includes('/api/' + op));
});

test('Sequential board shows the active role, scoped corrections, delayed steps and escaped previous versions', async () => {
  const fixture = setup();
  const { id } = await fixture.call('/api/jobs', { ...job, workflow: 'sequential', delay_minutes: 90 }, 'a');
  const board = async () => viewModel('/room', 'a', fixture);
  const start = await board();
  // 차례대로 하는 업무: 이음 줄이 정한 순서 그대로이고 모두 선으로 이어진다. 등록 기록에도 순차라고 남는다.
  assert.match(start.html('#detail'), /data-crew="0"><ol class="thread"[\s\S]*avatar duet[\s\S]*avatar muse[\s\S]*avatar dots[\s\S]*avatar pickle/);
  assert.match(start.html('#detail'), /접수<\/dt><dd>[^<]*순차/);
  assert.match(start.html('#detail'), /듀엣 차례/);
  assert.match(start.html('#detail'), /업무 연결을 아직 확인하지 못했습니다/);
  assert.doesNotMatch(start.html('#detail'), /앞 비서에게 돌려보내기/);
  await start.click('handoff');
  // 새 업무는 기본이 ‘피클에게 맡기기’. 담당 추천은 ‘내가 고르기’에서만 보인다.
  assert.match(start.html(), /<h1>자세히 맡기기<\/h1>/);
  assert.match(start.html(), /name="assign_mode" value="pickle" checked/);
  assert.match(start.html(), /name="assign_mode" value="owner"/);
  assert.doesNotMatch(start.html(), /담당 추천/);
  assert.match(start.html(), /name="plan_workflow"[\s\S]*value="sequential"/);
  assert.match(start.html(), /name="roles_locked"/);
  await fixture.call(
    '/api/result',
    { id, version: 1, role: 'duet', text: '<img src=x>', handoff: '<b>검토</b>' },
    'a',
  );
  const review = await board();
  assert.match(review.html('#detail'), /뮤즈 차례/);
  assert.match(review.html('#detail'), /data-action="return"[\s\S]*?앞 비서에게 돌려보내기/);
  await review.click('return');
  assert.match(review.html('#modal'), /<option value="duet"/);
  assert.doesNotMatch(review.html('#modal'), /<option value="dots"/);
  await fixture.call(
    '/api/flow',
    { id, version: 2, action: 'return', target: 'duet', reason: '<script>fix</script>' },
    'a',
  );
  const redo = (await board()).html('#detail');
  assert.match(redo, /&lt;script&gt;fix/);
  assert.doesNotMatch(redo, /<img src=x>|<script>fix/);
  await fixture.call('/api/flow', { id, version: 3, action: 'issue', reason: 'problem' }, 'a');
  const issue = await board();
  assert.match(issue.html('#detail'), /다시 시도/);
  assert.match(issue.html('#tabs'), /stage-alert/);
  assert.match(issue.html('#list'), /문제 발생/);
  await issue.click('retry');
  assert.match(issue.html('#modal'), /data-operation="retry"/);
});
test('An expired access token with a refresh credential is distinguished from a disconnected agent', async () => {
  const fixture = setup();
  const now = Math.floor(Date.now() / 1000);
  fixture.sql.exec(
    `INSERT INTO ieum_duet_oauth(request_hash,owner,client_id,resource,scope,challenge,pending_until,issued,access_until,refresh_hash,seen) VALUES('x','a','x','local','scope','abc',0,${now - 7200},${now - 3600},'never-expose-token',${now - 7000})`,
  );
  const ui = await viewModel('/room#agents', 'a', fixture);
  assert.doesNotMatch(ui.html(), /접근 토큰 만료/); // refreshable: no owner action needed
  const summary = await fixture.call('/api/connections', {}, 'a');
  assert.doesNotMatch(JSON.stringify(summary), /never-expose-token/);
  const token = summary.agents.find((a) => a.role === 'duet').oauth;
  assert.equal(token.access_expired, true);
  assert.equal(token.refresh_available, true);
  fixture.sql.exec(`UPDATE ieum_duet_oauth SET issued=${now},access_until=4102444800`);
  await ui.loadConnectionSummary();
  assert.doesNotMatch(ui.html(), /접근 토큰 만료/);
  // 30일 동안 쉬면 갱신이 거절된다. 그때는 다시 승인하라고 말한다.
  fixture.sql.exec(`UPDATE ieum_duet_oauth SET issued=${now - 31 * 86400},access_until=${now - 30 * 86400}`);
  await ui.loadConnectionSummary();
  assert.match(ui.html(), /접근 토큰 만료 · 앱에서 다시 승인하세요/);
});
test('Scheduling guide separates background support from live connector verification', async () => {
  const ui = await viewModel('/guide/detail#workflow');
  assert.match(ui.html(), /id="workflow"/);
  for (const host of [
    'pickle.com/help/tasks/scheduled',
    'support.claude.com',
    'ai.meta.com/muse/',
    'learn.chatgpt.com/docs/dots',
  ])
    assert.ok(ui.html().includes(host));
  assert.match(ui.html(), /이음 내부/);
});

test('Public navigation, role copy targets and the downloaded manual stay in sync', async () => {
  const prompts = JSON.parse(fs.readFileSync('ui/prompts.json', 'utf8'));
  const guide = JSON.parse(fs.readFileSync('shared/guide.json', 'utf8'));
  const doc = await (await worker.fetch(new Request(site + '/setup.md'), {})).text();
  const page = await (await worker.fetch(new Request(site + '/guide'), {})).text();
  assert.ok(page.includes(guide.description));
  assert.doesNotMatch(page, /\\n\s*<title>|page-description/);
  const main = await viewModel('/');
  const ui = await viewModel('/guide/detail');
  const esc = (s) =>
    s
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;')
      .replaceAll("'", '&#39;');
  for (const target of ['connect', 'workflow', 'schedule', 'help', 'download']) {
    assert.ok(main.html().includes('/guide/detail#' + target));
    assert.ok(ui.html().includes('id="' + target + '"'));
  }
  for (const [role, p] of Object.entries(prompts)) {
    await ui.click('prompts', role);
    const current = ui.html('#prompts');
    const text = ui.html() + current;
    assert.ok(current.includes(guide.roles[role].method));
    const ids = [...text.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    for (const ref of text.matchAll(/data-target="([^"]+)"/g)) assert.ok(ids.includes(ref[1]), ref[1]);
    for (const key of [
      'recommended',
      'workMcp',
      'scheduleMcp',
      'checkMcp',
      'runOnce',
      'runAccount',
      'trial',
      'report',
      'routine',
      'checkExternal',
      'workExternal',
      'scheduleExternal',
      'assign',
      'oauthWork',
      'oauthTrial',
      'oauthCheck',
    ]) {
      if (!p[key]) continue;
      assert.ok(current.includes(esc(p[key])), role + '/' + key);
      assert.ok(doc.replaceAll('{내 협업실 주소}', 'https://ieum.example.invalid').includes(p[key]), 'Manual ' + role + '/' + key);
    }
    assert.ok(p.scheduleMcp.includes('매일 ' + guide.schedule.find((row) => row[0] === role)[1]));
    assert.equal((p.entry.match(/\[요청 링크\]/g) || []).length, 1);
    assert.ok(!doc.includes('[요청 링크]'));
  }
  // 여러 줄 답은 줄마다 나눠 그리므로 태그를 뺀 글과 견준다.
  const shown = ui.html().replace(/<[^>]+>/g, '');
  for (const row of guide.faq)
    for (const line of row) assert.ok(shown.includes(esc(line)) && doc.includes(line), line.slice(0, 60));
  assert.deepEqual(ui.requests, []);
});
test('Primary guidance and alternative keys remain separate across the owner connection panel and MCP setup', async () => {
  const fixture = setup();
  const room = await viewModel('/room', 'a', fixture);
  assert.match(room.html(), /href="\/guide\/detail#workflow">맡기는 방법 더 보기/);
  await room.click('handoff');
  assert.match(room.html(), /name="assign_mode" value="pickle" checked><span><b>피클에게 맡기기 <em>추천/);
  assert.match(room.html(), /name="assign_mode" value="owner"><span><b>내가 고르기/);
  const managed = await viewModel('/room#agents', 'a', fixture);
  const prompts = JSON.parse(fs.readFileSync('ui/prompts.json', 'utf8'));
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const config = JSON.parse((await fixture.mcp('ieum_setup', { role })).content[0].text);
    assert.deepEqual(config.agents, prompts[role]);
    await managed.click('plan', role);
    const panel = managed.html('#modal');
    assert.match(panel, /기본 업무 지침/);
    assert.match(panel, /매일 반복 실행 설정/);
    assert.match(panel, /한 건/);
    assert.doesNotMatch(panel, /키 발급 확인/);
    await managed.click('close');
  }
  assert.match(prompts.muse.setupMcp, /muse-work\/bridge/);
  assert.match(prompts.muse.checkMcp, /trial=false/);
  assert.match(prompts.muse.oauthTrial, /trial=true/);
  assert.match(prompts.muse.setupExternal, /X-Ieum-Key/);
  assert.doesNotMatch(prompts.muse.runOnce, /reviewed:/);
  assert.ok(!managed.requests.some((p) => /api\/(jobs|key|flow|result|final)/.test(p)));
});

test('the on-demand file dialog separates owner options, Muse approval and safe text or image previews', async () => {
  const fixture = setup();
  const { id } = await fixture.call('/api/jobs', job, 'a');
  const cookie = await fixture.connect('muse');
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  );
  const digest = await crypto.subtle.digest('SHA-256', image);
  const items = [
    {
      file_id: 22,
      id,
      author: 'muse',
      roles: ['pickle'],
      kind: 'result',
      version: 1,
      created_at: 456,
      name: '문안 & 검토.txt',
      mime: 'text/plain',
      size: 5,
      has_text: true,
    },
    {
      file_id: 23,
      id,
      author: 'owner',
      roles: ['muse'],
      kind: 'source',
      version: 1,
      created_at: 123,
      name: '참고.png',
      mime: 'image/png',
      size: image.length,
      sha256: Buffer.from(digest).toString('hex'),
    },
  ];
  for (const isOwner of [true, false]) {
    const ui = await viewModel(isOwner ? '/room' : '/agent', isOwner ? 'a' : cookie, fixture);
    assert.match(ui.html('#detail'), /data-action="files"/);
    assert.ok(!ui.requests.some((path) => path.endsWith('/files')));
    const received = [];
    const route = isOwner ? '/api/files' : '/role-api/files';
    Object.assign(ui.ctx, { btoa, atob, URL });
    ui.ctx.fetch = async (path, opts) => {
      const args = JSON.parse(opts.body);
      received.push([path, args.op]);
      assert.equal(path, route);
      if (args.op === 'list') {
        assert.equal(args.id, id);
        return Response.json({ files: items, roles: ['pickle', ...job.roles], can_upload: true });
      }
      if (args.op === 'text')
        return Response.json({ text: '<b>복사할 내용</b>', truncated: false, notice: '' });
      if (args.op === 'read')
        return Response.json({ file: items[1], data: image.toString('base64'), next_offset: null });
      throw Error('Unexpected file operation');
    };
    const modal = () => ui.html('#modal');
    await ui.click('files', 'open', String(id));
    assert.match(modal(), /문안 &amp; 검토/);
    assert.match(modal(), /data-value="image"/);
    for (const op of ['open-drive', 'open-onedrive', 'export', 'share', 'link'])
      assert.equal(modal().includes('data-value="' + op + '"'), isOwner, op);
    assert.equal(modal().includes('data-value="submit"'), !isOwner);
    await ui.click('files', 'text', '22');
    assert.match(modal(), /&lt;b&gt;복사할 내용&lt;\/b&gt;/);
    assert.doesNotMatch(modal(), /<b>복사할 내용<\/b>/);
    await ui.click('files', 'image', '23');
    assert.ok(modal().includes('src="data:image/png;base64,' + image.toString('base64') + '"'));
    await ui.click('files', 'upload');
    assert.match(modal(), /name="upload"/);
    assert.match(modal(), /name="roles"/);
    // 내가 올릴 때는 비서를 모두 고른 채로 시작한다. 비서가 올릴 때 고르는 것은 알릴 비서라 비어 있다.
    assert.equal(/name="roles"[^>]+checked/.test(modal()), isOwner);
    assert.match(modal(), isOwner ? /<legend>공유 대상<\/legend>/ : /<legend>알릴 비서<\/legend>[^]*이 업무의 비서는 모두 읽을 수 있습니다/);
    assert.equal(modal().includes('name="reviewed"'), false);
    if (!isOwner) {
      await ui.click('files', 'submit', '22');
      assert.doesNotMatch(modal(), /name="reviewed" required/);
      assert.match(modal(), /name="confirm" required/);
    }
    assert.deepEqual(received, [
      [route, 'list'],
      [route, 'text'],
      [route, 'read'],
    ]);
  }
});

test('협업 운영 · 접근과 자동 실행을 따로 열고 각 메뉴를 주소로 다시 찾을 수 있다', async () => {
  const f = setup();
  await f.connect('pickle');
  const ui = await viewModel('/room#operations','a',f);
  const settle = async () => {
    await new Promise(resolve=>setImmediate(resolve));
    ui.ctx.render();
    return ui.html();
  };
  const first = await settle();
  // 카드마다 단계별 설정 버튼이 있다(다음 할 일·요약 버튼은 추가).
  assert.equal((first.match(/aria-label="[^"]+ 이음 연결 설정"/g)||[]).length >= 4, true);
  assert.equal((first.match(/aria-label="[^"]+ 자동 실행 설정"/g)||[]).length >= 4, true);
  assert.match(first, /스스로 일할 준비 \d \/ 6/);
  assert.match(first, /다음 할 일 · 1단계 이음 연결/);
  for (const method of ['전용 브라우저','REST API 폴링','Claude Code API 트리거','앱 연결(/mcp)','OAuth 2.1'])
    assert.ok(first.includes(method),method);
  for (const op of ['access','tracking']) {
    await ui.ctx.click({dataset:{action:'automation-op',value:op,role:'duet'}});
    assert.match(await settle(), /id="ac-detail-duet" class="ops-detail" (?!hidden)/);
  }
  // 협업 운영 3탭: 비서 연결 → 활동 기록 → 비서 지침. 오류 점검·운영 설정·보고서 탭은 없다.
  assert.match(first, /조치 필요 \d+건|이상 없음/);
  assert.doesNotMatch(first, /오류 점검|운영 설정·보고서|OAuth 연결 점검/);
  for (const [key, expected] of Object.entries({
    skills:['고친 날','지침 복사','지침 전문','스킬 받기','지침은 언제 바뀌나요?','자동 업무와 참여 토론'],
    activity:['지금 진행 중','최근 한 일','통합 업무 목록','활동 기록','지금 점검','담당별 기록','투표한 토론','서버 실행 기록','요청 기록'],
  })) {
    ui.ctx.location.hash = '#operations-'+key;
    await ui.ctx.switchBoard(ui.ctx.boardForUrl());
    const view = await settle();
    assert.ok(view.includes('data-section="'+key+'"'),key);
    assert.ok(view.includes('href="#operations-'+key+'" aria-current="page"'),key);
    for (const token of expected) assert.ok(view.includes(token),key+' '+token);
    if (key !== 'skills') continue;
    // 비서 한 줄씩(이름 · 맡은 일 · 고친 날), 누르면 펼친다. 버전과 개정 번호는 펼친 곳에 남긴다.
    const rows = view.match(/<details class="fold ops-manual" data-panel="ops-manual-\w+" id="ops-manual-\w+" ?>/g) || [];
    assert.equal(rows.length, 6);
    const pickle = view.slice(view.indexOf('id="ops-manual-pickle"'), view.indexOf('id="ops-manual-duet"'));
    const line = pickle.slice(0, pickle.indexOf('</summary>'));
    assert.match(line, /<b>피클<\/b><small>[^<]+<\/small>[\s\S]*?고친 날 \d+월 \d+일/);
    assert.doesNotMatch(line, /<button|<a /);
    assert.match(pickle, /data-target="manual-text-pickle"[\s\S]*?id="manual-text-pickle"/);
    assert.match(pickle, /버전 \d+\.\d+/);
    assert.match(pickle, /받아 간 기록이 없|새 지침을 받아 갔|다음에 들어올 때/);
    const plainText = view.slice(view.indexOf('class="ops-manuals"')).replace(/id="(?:instructions|manual-text)-\w+"[^>]*>[\s\S]*?<\/div>/g, '');
    assert.doesNotMatch(plainText, /개정|경로별|전달 시각/);
  }
  // 옛 주소는 새 탭으로 넘어간다.
  for (const [old, section] of [['errors','connect'],['report','activity']]) {
    ui.ctx.location.hash = '#operations-'+old;
    await ui.ctx.switchBoard(ui.ctx.boardForUrl());
    const view = await settle();
    assert.ok(view.includes('data-section="'+section+'"'),old);
    assert.ok(!view.includes('#operations-'+old+'" aria-current'),old);
  }
  assert.ok(!ui.requests.some(s=>s.includes('/role-api/')));
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_checkin').get().n,0);
});

test('새 업무는 창이 아니라 페이지로 열리고, 목록·메뉴로 돌아올 수 있다', async () => {
  const fixture = setup();
  await fixture.call('/api/jobs', job, 'a');
  const ui = await viewModel('/room', 'a', fixture);
  await ui.click('handoff');
  const page = ui.html();
  assert.equal(ui.ctx.document.querySelector('#modal').open, false);
  // 뼈대: 되돌아가기 + 부탁할 말 + 접어 둔 고르기(비서·순서·결과 문서) + 넓은 맡기기 단추
  for (const mark of ['flat back', 'class="jb-field"', 'class="jb-who"', 'data-panel="new-people"', 'data-panel="new-flow"', 'id="report-setup"', 'class="primary jb-send"'])
    assert.ok(page.includes(mark), mark);
  assert.match(page, /data-action="job-list"/);
  assert.doesNotMatch(page, /id="list"|id="detail"/);
  await ui.click('job-list');
  assert.match(ui.html(), /id="list"/);
  assert.doesNotMatch(ui.html(), /id="new"/);
  // 적는 동안 '업무함' 메뉴를 눌러도 목록으로 간다.
  await ui.click('handoff');
  await ui.click('jobs');
  assert.match(ui.html(), /id="list"/);
});
test('새 업무를 적는 동안 자동 갱신이 화면을 바꾸지 않고, 새로고침해도 입력 페이지에 머문다', async () => {
  const fixture = setup();
  const ui = await viewModel('/room', 'a', fixture);
  await ui.click('handoff');
  await fixture.call('/api/jobs', job, 'a');
  const before = ui.requests.length;
  await ui.ctx.syncOpenBoard();
  assert.equal(ui.requests.length, before);
  await ui.click('refresh');
  assert.match(ui.html(), /id="new"/);
});
test('적던 새 업무는 목록에 다녀와도 남고, 배정 방식을 바꾸면 제목·원문·요청 사항만 옮긴다', async () => {
  const { ctx } = await viewModel('/room', 'a');
  const form = (handoff, saved) => ({
    dataset: { handoff, plan: '', ...(saved ? { saved } : {}) },
    elements: [['title', 'text'], ['source', 'textarea'], ['directive', 'textarea'], ['roles', 'checkbox', 'duet'], ['roles', 'checkbox', 'muse'], ['assign_mode', 'radio', 'pickle']]
      .map(([name, type, value = '']) => ({ name, type, value, checked: false })),
    querySelectorAll: () => [],
    querySelector: () => null,
  });
  const first = form('yes');
  first.elements[0].value = '강연 안내문';
  first.elements[1].value = '원문';
  first.elements[2].value = '표로 정리';
  first.elements[4].checked = true;
  ctx.keepJobDraft(first);
  const again = form('yes');
  ctx.restoreJobDraft(again);
  assert.deepEqual(again.elements.map((el) => [el.value, el.checked]), first.elements.map((el) => [el.value, el.checked]));
  const direct = form('no');
  ctx.restoreJobDraft(direct);
  assert.deepEqual(direct.elements.slice(0, 3).map((el) => el.value), ['강연 안내문', '원문', '표로 정리']);
  assert.equal(direct.elements[4].checked, false);
  // 등록을 마치면 비운다.
  ctx.finishJobForm(first);
  ctx.keepJobDraft(first);
  const blank = form('yes');
  ctx.restoreJobDraft(blank);
  assert.equal(blank.elements[0].value, '');
});

test('새 업무 · 결과 문서를 만들 비서와 형식을 고르고, 연결되지 않은 비서는 고를 수 없다', async () => {
  const fixture = setup();
  await fixture.call('/api/key', { role: 'duet' }, 'a');
  const ui = await viewModel('/room', 'a', fixture);
  await ui.click('handoff');
  // 운영 설정의 업무함 담당(이 시험에서는 피클)이 먼저 골라져 있다.
  assert.match(ui.html(), /name="report_role" value="pickle" checked/);
  assert.match(ui.html(), /name="report_role" value="duet"><span>듀엣</);
  assert.match(ui.html(), /name="report_role" value="grok" disabled><span>그록 · 연결 안 됨</);
  for (const format of ['docx', 'html', 'txt']) assert.match(ui.html(), new RegExp('name="report_format" value="' + format + '"'));
  const line = { textContent: '' };
  ui.ctx.reportLine({ querySelector: () => line, elements: { report_role: { value: 'duet' }, report_format: { value: 'html' } } });
  assert.equal(line.textContent, '듀엣이 정리 · 웹 문서 (html · A4)');
});
test('업무 상세 · 결과 문서를 만들 비서와 상태를 보여 주고, 문서 없이 보고하면 그렇게 적는다', async () => {
  const fixture = setup();
  await fixture.call('/api/key', { role: 'duet' }, 'a');
  const { id } = await fixture.call('/api/jobs', { ...job, roles: ['muse'], report: { role: 'duet', format: 'html' } }, 'a');
  const detail = async () => (await viewModel('/room', 'a', fixture)).html('#detail');
  assert.match(await detail(), /결과 문서<\/dt><dd>듀엣 · 웹 문서 \(html · A4\) · 결과가 모이면 만듦/);
  await fixture.call('/api/result', { id, role: 'muse', text: '문안' }, 'a');
  assert.match(await detail(), /듀엣의 정리 문서를 기다리고 있습니다/);
  await fixture.call('/api/final', { id, text: '바로 보고' }, 'a');
  assert.match(await detail(), /정리 없이 보고/);
});

test('병렬 업무 · 담당에서 빠지거나 업무가 닫힌 뒤에는 저장하지 않고, 이미 저장한 글은 다시 보내도 된다', async () => {
  const { call, connect, sql, DB } = setup();
  const [d, t, p] = [await connect('duet'), await connect('dots'), await connect('pickle')];
  const row = (id) => sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id);
  let n = 0;
  const make = async (changes = {}) => (await call('/api/jobs', { ...job, request_id: 'overlap-' + ++n, roles: ['duet', 'dots'], ...changes }, 'a')).id;
  const off = (enabled) => call('/api/roleswitch', { action: 'set', role: 'duet', enabled }, 'a');

  // 듀엣이 글을 저장하기 직전에 내가 듀엣을 끈다.
  const gone = await make();
  overlap(DB, /^UPDATE ieum_job SET duet_via=/, () => off(false));
  assert.equal((await call('/role-api/result', { id: gone, text: '늦은 글' }, d, 409)).error, moved);
  assert.deepEqual([row(gone).duet, row(gone).duet_via, row(gone).roles], [null, null, '["dots"]']);
  await off(true);

  // 닫힌 업무: 병렬과 순차 모두 비서의 글을 받지 않는다.
  const parallel = await make(), sequential = await make({ workflow: 'sequential' });
  for (const id of [parallel, sequential]) await call('/api/review', { id, action: 'close' }, 'a');
  assert.equal((await call('/role-api/result', { id: parallel, text: '늦은 글' }, d, 409)).error, moved);
  assert.equal((await call('/role-api/result', { id: sequential, version: 1, text: '늦은 글', handoff: '요약' }, d, 409)).error, moved);
  for (const id of [parallel, sequential]) assert.equal(row(id).duet, null);
  assert.equal(JSON.parse(row(sequential).flow).version, 1);

  // 결과가 모두 모인 뒤 닫은 업무에는 피클의 최종 보고도 저장하지 않는다. 다시 열면 된다.
  const shut = await make({ roles: ['duet'] });
  await call('/role-api/result', { id: shut, text: '듀엣 글' }, d);
  await call('/api/review', { id: shut, action: 'close' }, 'a');
  assert.equal((await call('/role-api/final', { id: shut, text: '늦은 보고' }, p, 409)).error, moved);
  assert.equal(row(shut).final, null);
  await call('/api/review', { id: shut, action: 'reopen' }, 'a');
  await call('/role-api/final', { id: shut, text: '최종 보고' }, p);

  // 같은 글을 다시 보내면 그사이 최종 보고가 있어도 성공한다. 다른 글로는 바꿀 수 없다.
  const done = await make();
  await call('/role-api/result', { id: done, text: '듀엣 글' }, d);
  await call('/role-api/result', { id: done, text: '닷츠 글' }, t);
  await call('/role-api/final', { id: done, text: '최종 보고' }, p);
  await call('/role-api/result', { id: done, text: '듀엣 글' }, d);
  assert.match((await call('/role-api/result', { id: done, text: '다른 글' }, d, 409)).error, /이미 제출한 결과는 덮어쓸 수 없습니다/);
  assert.deepEqual([row(done).duet, row(done).final], ['듀엣 글', '최종 보고']);
  await call('/role-api/final', { id: done, text: '최종 보고' }, p);

  // 최종 보고를 저장하는 순간 담당이 바뀌면, 새 담당의 결과 없이 끝내지 않는다.
  const swap = await make({ roles: ['duet'] });
  await call('/role-api/result', { id: swap, text: '듀엣 글' }, d);
  overlap(DB, /^UPDATE ieum_job SET final_via=/, () => sql.prepare('UPDATE ieum_job SET roles=? WHERE id=?').run('["duet","dots"]', swap));
  assert.equal((await call('/role-api/final', { id: swap, text: '이른 보고' }, p, 409)).error, moved);
  assert.deepEqual([row(swap).final, row(swap).final_via], [null, null]);
  await call('/role-api/result', { id: swap, text: '닷츠 글' }, t);
  await call('/role-api/final', { id: swap, text: '최종 보고' }, p);
});
