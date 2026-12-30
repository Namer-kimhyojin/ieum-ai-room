// In-memory D1 + explicit fake transport. No real task, token or network.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { compileFunction } from 'node:vm';
import { fixture, owner, other } from './project-fixture.mjs';

const source = (name) => readFileSync('worker/' + name + '.js', 'utf8');
const build = compileFunction(
  source('index').split('const cookie =')[0] +
    // 듀엣 연결이 살아 있는지 가리는 잣대(linkIdle, grantAlive)
    source('index').match(/const linkIdle = .*\n/)[0] +
    source('oauth').match(/const accessLifetime[^]*?(?=const protectedPath)/)[0] +
    '\n' +
    ['thread', 'drive', 'duet-debate', 'deliverables', 'live', 'role-keys', 'mcp-events', 'runner', 'pause', 'manager', 'content-stages', 'claude-wake'].map(source).join('\n') +
    '\nreturn {claudeWakeConfig,deliverClaudeWake,liveSync};',
  ['fetch', 'oauthIssuer', 'Date'],
);
const serial = () => randomBytes(32).toString('hex');
const input = () => ({
  action: 'connect',
  confirm: true,
  url: 'https://api.anthropic.com/v1/claude_code/routines/trig_' + serial().slice(0, 24) + '/fire',
  token: ['sk', 'ant', 'oat01', serial()].join('-'),
});
const admin = { owner, role: 'owner' };

function setup(t) {
  const { env, sql } = fixture(t);
  const dt = { at: Math.floor(Date.now() / 1000), status: 200, requests: [], delay: '90' };
  const api = build(
    async (url, req) => {
      dt.requests.push({ ...req, url });
      if (dt.status === 'timeout') throw Error('No response');
      if (dt.status === 'malformed') return Response.json({ private: 'never stored' });
      if (dt.status === 200)
        return Response.json({
          type: 'routine_fire',
          claude_code_session_id: 'session_synthetic',
          claude_code_session_url: 'https://claude.ai/code/session_synthetic',
        });
      return new Response('never stored', { status: dt.status, headers: { 'Retry-After': dt.delay } });
    },
    'https://example.invalid',
    class extends Date {
      static now() {
        return dt.at * 1000;
      }
    },
  );
  env.GOOGLE_DRIVE_TOKEN_KEY = serial();
  const status = (a = { action: 'status' }, user = admin) => api.claudeWakeConfig(env, user, a);
  const run = (query, ...p) => sql.prepare(query).run(...p);
  const link = (who = owner) =>
    run("INSERT INTO ieum_link(owner,role,mcp_hash,mcp_issued) VALUES(?,'duet',?,?)", who, serial(), dt.at);
  const oauth = () =>
    run(
      `INSERT INTO ieum_duet_oauth(request_hash,owner,client_id,resource,scope,challenge,
    pending_until,refresh_hash,issued) VALUES(?,?,'client','resource','ieum.duet','proof',?,?,?)`,
      serial(),
      owner,
      dt.at + 10,
      serial(),
      dt.at,
    );
  const connect = async () => {
    link();
    return status(input());
  };
  const queue = () => api.liveSync(env.DB, owner);
  const pump = (events, who = owner) => api.deliverClaudeWake(env, who, events);
  const job = (id, opt = {}) =>
    run(
      `INSERT INTO ieum_job(id,owner,title,source,request_id,created_at,roles,flow,automatic)
    VALUES(?,?,'Secret title','Restricted material',?,?,?,?,?)`,
      id,
      opt.owner || owner,
      serial(),
      opt.at ?? dt.at,
      JSON.stringify(opt.roles || ['duet']),
      opt.flow ? JSON.stringify(opt.flow) : null,
      opt.automatic ?? 1,
    );
  const room = (id, opts = {}) => {
    const people = ['duet', 'pickle'];
    run(
      `INSERT INTO ieum_debate(id,owner,participants,turn,status,version,body,request_id,updated)
    VALUES(?,?,?,?,'open',1,?,?,?)`,
      id,
      owner,
      JSON.stringify(people),
      opts.turn || 'duet',
      JSON.stringify({ room: { participants: people, round: 1, options: [], ...opts } }),
      serial(),
      dt.at,
    );
  };
  const comment = (ref, id, scope) =>
    run(
      `INSERT INTO ieum_comment(comment_id,owner,scope,item_id,author,target,audience,text,at,request_id)
    VALUES(?,?,?,?,'pickle','duet','["duet","pickle"]','secret',?,?)`,
      ref,
      owner,
      scope,
      id,
      dt.at,
      serial(),
    );
  const file = (ref, id) =>
    run(
      `INSERT INTO ieum_debate_file(file_id,owner,debate_id,name,size,sha256,upload_id,created_at,object_key)
    VALUES(?,?,?,'PRIVATE.png',20,?,?,?,'private')`,
      ref,
      owner,
      id,
      serial(),
      serial(),
      dt.at,
    );
  return { dt, env, sql, status, run, link, oauth, connect, queue, pump, job, room, comment, file };
}

test('Claude task is owner-only, opt-in, origin-pinned and encrypted with a specific live grant', async (t) => {
  const { env, dt, sql, run, status, link, oauth, pump, job } = setup(t);
  const a = input();
  const empty = { ready: true, connected: false, accepted: 0, pending: 0, failed: 0, last_attempt: null };
  assert.deepEqual(await status(), empty);
  await assert.rejects(status(a), { code: 409 });
  for (const user of [{ owner, role: 'duet' }, { owner, role: 'owner', trial: true }, {}])
    await assert.rejects(status(a, user), { code: 403 });
  link();
  oauth();
  for (const url of [
    a.url + '?x',
    a.url + '#',
    a.url + '/other',
    a.url + '\n',
    a.url.replace('https', 'http'),
    a.url.replace('api.', 'account@api.'),
    a.url.replace('api.anthropic.com', '127.0.0.1'),
    a.url.replace('anthropic.com', 'anthropic.com:443'),
    a.url.replace('trig_', 'task_'),
    a.url.replace('trig_', '../trig_'),
  ])
    await assert.rejects(status({ ...a, url }), { code: 400 });
  for (const auth of [
    { token: 'bad' },
    { token: a.token + '\n' },
    { confirm: false },
    { role: 'duet' },
    { action: 'disconnect' },
    { action: 'status' },
  ])
    await assert.rejects(status({ ...a, ...auth }), { code: 400 });
  const k = env.GOOGLE_DRIVE_TOKEN_KEY;
  delete env.GOOGLE_DRIVE_TOKEN_KEY;
  assert.equal((await status()).ready, false);
  await assert.rejects(status(a), { code: 503 });
  env.IEUM_EVENTS_KEY = k;
  assert.deepEqual(await status(a), { ...empty, connected: true });
  assert.deepEqual(await status(undefined, { owner: other, role: 'owner' }), empty);
  const row = sql.prepare('SELECT * FROM ieum_claude_wake').get();
  assert.ok(row.binding.startsWith('oauth:'));
  for (const s of [a.token, a.url]) assert.ok(!JSON.stringify([row, await status()]).includes(s));
  env.IEUM_EVENTS_KEY = serial();
  assert.deepEqual(await status(), empty);
  env.IEUM_EVENTS_KEY = k;
  run('UPDATE ieum_duet_oauth SET refresh_hash=?', serial());
  assert.equal((await status()).connected, true);
  run('DELETE FROM ieum_duet_oauth');
  assert.deepEqual(await status(), empty);
  job(1);
  await pump();
  assert.equal(dt.requests.length, 0);
  assert.equal((await status(a)).connected, true);
  run('UPDATE ieum_link SET mcp_hash=?', serial());
  await pump();
  assert.equal(dt.requests.length, 0);
  await assert.rejects(status({ action: 'disconnect' }), { code: 400 });
  assert.deepEqual(await status({ action: 'disconnect', confirm: true }), empty);
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_claude_wake').get().n, 0);
});

test('Concurrent Duet inbox changes coalesce into one empty fire with strict headers and no payload', async (t) => {
  const { dt, sql, job, room, file, comment, pump, link, status, queue } = setup(t);
  const a = input();
  link();
  job(1, { at: dt.at - 1 });
  await status(a);
  await pump();
  assert.equal(dt.requests.length, 0);
  job(2);
  room(1, { options: ['a', 'b'] });
  file(1, 1);
  comment(1, 1, 'debate');
  const events = await queue();
  await Promise.all([pump(events), pump(events), pump(events)]);
  await pump();
  assert.equal(dt.requests.length, 1);
  const [req] = dt.requests;
  assert.equal(req.url, a.url);
  assert.equal(req.headers.Authorization, 'Bearer ' + a.token);
  assert.equal(req.headers['anthropic-version'], '2023-06-01');
  assert.equal(req.headers['anthropic-beta'], 'experimental-cc-routine-2026-04-01');
  assert.equal(req.headers['Content-Type'], 'application/json');
  assert.equal(req.method, 'POST');
  assert.equal(req.redirect, 'manual');
  assert.equal(req.credentials, 'omit');
  assert.equal(req.body, '{}');
  assert.equal((await status()).accepted, 1);
  const saved = sql.prepare("SELECT * FROM ieum_claude_delivery WHERE status='accepted'").all();
  assert.equal(saved.length, 5);
  for (const s of [a.url, a.token, 'Secret title', 'session_synthetic'])
    assert.ok(!JSON.stringify(saved).includes(s));
  dt.at += 31;
  await pump();
  assert.equal(dt.requests.length, 1);
});

test('Stale source rows, manual jobs, completed ballots, out-of-scope files and mentions never trigger', async (t) => {
  const { dt, job, room, comment, file, connect, run, queue, pump } = setup(t);
  await connect();
  job(1, { automatic: 0 });
  comment(1, 1, 'job');
  job(2, { roles: ['muse'] });
  job(3, { owner: other });
  job(4, { flow: { version: 1, active: 'muse', blocked: false } });
  job(5);
  room(1, { options: ['A', 'B'], turn: 'pickle' });
  room(2);
  room(3, { turn: 'pickle' });
  comment(2, 3, 'debate');
  file(1, 3);
  const old = await queue();
  run("UPDATE ieum_job SET duet='already submitted' WHERE id=5");
  run("UPDATE ieum_debate SET body=json_set(body,'$.room.votes.duet',1) WHERE id=1");
  run("UPDATE ieum_debate SET participants='[]' WHERE id=2");
  run('UPDATE ieum_comment SET resolved_at=? WHERE comment_id=2', dt.at);
  run('UPDATE ieum_debate_file SET object_key=NULL');
  await pump(old);
  assert.equal(dt.requests.length, 0);
  for (const kind of ['vote', 'file', 'mention', 'turn']) {
    if (kind === 'vote') room(4, { turn: 'pickle', options: ['A', 'B'] });
    if (kind === 'file') file(2, 3);
    if (kind === 'mention') comment(3, 3, 'debate');
    if (kind === 'turn') room(5, { turn: 'pickle', pending: ['duet'] });
    const before = dt.requests.length;
    await pump();
    assert.equal(dt.requests.length, before + 1, kind);
    dt.at += 31;
  }
});

test('Only explicit rate limiting retries, with Retry-After, stale guard and three attempts maximum', async (t) => {
  const { dt, connect, status, pump, job, run } = setup(t);
  await connect();
  dt.status = 429;
  job(1);
  await pump();
  assert.equal((await status()).pending, 1);
  dt.at += 80;
  await pump();
  assert.equal(dt.requests.length, 1);
  dt.at += 10;
  await pump();
  dt.at += 90;
  await pump();
  dt.at += 100;
  await pump();
  assert.equal(dt.requests.length, 3);
  assert.equal((await status()).failed, 1);
  job(2);
  await pump();
  run('UPDATE ieum_job SET closed_at=? WHERE id=2', dt.at);
  dt.at += 90;
  await pump();
  assert.equal(dt.requests.length, 4);
  assert.equal((await status()).pending, 0);
  for (const code of ['timeout', 'malformed', 302, 401, 500, 503]) {
    dt.status = code;
    job(10 + dt.requests.length);
    const before = dt.requests.length;
    await pump();
    dt.at += 40;
    await pump();
    assert.equal(dt.requests.length, before + 1, String(code));
  }
});

test('Local execution budget survives configuration changes and expires as a rolling window', async (t) => {
  const { dt, connect, status, pump, job } = setup(t);
  await connect();
  for (let id = 1; id <= 12; id++) {
    job(id);
    await pump();
    assert.equal(dt.requests.length, id);
    dt.at += 30;
  }
  await status(input());
  job(13);
  await pump();
  assert.equal(dt.requests.length, 12);
  assert.equal((await status()).pending, 1);
  dt.at += 3240;
  await pump();
  assert.equal(dt.requests.length, 13);
  job(14);
  await pump();
  assert.equal(dt.requests.length, 13);
  dt.at += 30;
  await pump();
  assert.equal(dt.requests.length, 14);
});

test('A preexisting same-second inbox, stale permissions and disabled automation are excluded at claim', async (t) => {
  const { job, run, queue, dt, connect, pump, status } = setup(t);
  job(1);
  await queue();
  await connect();
  await pump();
  assert.equal(dt.requests.length, 0);
  job(2);
  const old = await queue();
  run(
    "INSERT INTO ieum_policy(owner,settings,revision,changed) VALUES(?,'{\"enabled\":false}','v1',?)",
    owner,
    dt.at,
  );
  await pump(old);
  assert.equal(dt.requests.length, 0);
  run('DELETE FROM ieum_policy WHERE owner=?', owner);
  run("UPDATE ieum_attention SET seen=? WHERE role='duet'", dt.at);
  await pump(old);
  assert.equal(dt.requests.length, 0);
  job(3);
  await pump();
  assert.equal(dt.requests.length, 1);
  assert.equal((await status()).accepted, 1);
});

test('Worker account route and actual automatic assignment reach the injected Claude transport only once', async (t) => {
  const f = fixture(t);
  f.env.IEUM_EVENTS_KEY = serial();
  const deliveries = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    deliveries.push({ url, ...options });
    return Response.json({ type: 'routine_fire', claude_code_session_id: 'session_fake' });
  });
  await f.api('/api/key', { role: 'duet' });
  const a = input(),
    path = '/api/autonomy';
  const change = { ...a, action: 'claude', op: 'connect' };
  await f.denied(path, change, {}, 401);
  const info = await f.api(path, change);
  assert.equal(info.connected, true);
  assert.ok(!JSON.stringify(info).includes(a.token));
  const job = { title: '비공개 제목', source: '민감한 자료', roles: ['duet'], request_id: serial() };
  await f.api('/api/jobs', job);
  assert.equal(deliveries.length, 0);
  const auto = { ...job, workflow: 'sequential', request_id: serial() };
  await f.api('/api/jobs', auto);
  await f.api('/api/jobs', auto);
  await f.api(path, { action: 'run' });
  assert.equal(deliveries.length, 1);
  assert.equal(deliveries[0].url, a.url);
  assert.equal(deliveries[0].body, '{}');
  const { claude } = await f.api(path, { action: 'overview' });
  assert.equal(claude.accepted, 1);
  assert.ok(!JSON.stringify(claude).includes(a.url));
  const off = await f.api(path, { action: 'claude', op: 'disconnect', confirm: true });
  assert.equal(off.connected, false);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_claude_wake').get().n, 0);
});

test('Owner delivery test wakes both apps once without opening the auto submission queue',async t=>{
  const f=fixture(t);
  f.env.IEUM_EVENTS_KEY=serial();
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url, options)=>{
    const body=JSON.parse(options.body);
    if(body.type==='verification') return Response.json({challenge:body.challenge});
    calls.push(body);
    return new Response(null,{status:url.startsWith('https://api.anthropic.com/')?401:204});
  });
  await f.api('/api/key',{role:'duet'});
  await f.api('/api/autonomy',{...input(),action:'claude',op:'connect'});
  const reg=await f.api('/mcp',{jsonrpc:'2.0',id:1,method:'events/subscribe',params:{
    name:'ieum.attention',delivery:{mode:'webhook',url:'https://chatgpt.com/mock',secret:'whsec_'+randomBytes(32).toString('base64')}
  }});
  assert.ok(reg.result.id);
  const create=f.client('owner','/mcp','ieum_create');
  const sample={request_id:'ieum-delivery-test-v1',title:'듀엣·닷츠 전달 시험',
    source:'가상 자료 · 가온홀 정원 40명. 전달 확인 전용이며 제출과 외부 작업은 없습니다.',
    workflow:'parallel',roles:['duet','dots']};
  await create({...sample,source:'different'},true);
  assert.equal(calls.length,0);
  const job=await create(sample);
  assert.equal(job.automatic,false);
  assert.equal((await f.api('/api/state')).jobs.length,0);
  await f.denied('/api/result',{id:job.id,role:'duet',text:'invalid'},undefined,403);
  assert.equal((await create(sample)).id,job.id);
  assert.equal(calls.length,2);
  assert.ok(calls.some(x=>x.data?.id===job.id));
  assert.doesNotMatch(JSON.stringify(calls),/가온홀|whsec_/);
  const noTestWork=async()=>{
    const board=await f.api('/api/live',{action:'overview'});
    assert.deepEqual(board.events,[]);
    for(const a of board.agents)assert.equal(a.pending+a.done,0);
    assert.equal((await f.api('/api/live',{action:'pulse'})).active,0);
  };
  await noTestWork();
  const setup=f.client('owner','/mcp','ieum_setup');
  assert.equal((await setup({role:'duet'})).execution_status.last_outcome,'http_401');
  assert.equal((await setup({role:'dots'})).live.subscriptions.account.last_outcome,'accepted');
  f.sql.prepare('UPDATE ieum_job SET test_until=1 WHERE id=?').run(job.id);
  await noTestWork();
  await create(sample);
  assert.equal(calls.length,2);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM ieum_attention WHERE done IS NULL').get().n,0);
});

test('Unrecognized HTTP 200 is inconclusive until a matching Duet check-in, never replayed',async t=>{
  const { dt,connect,job,pump,status,run }=setup(t);
  await connect();
  dt.status='malformed';
  job(1);
  await pump();
  const first=await status();
  assert.equal(first.last_outcome,'http_200_unverified');
  assert.equal(first.matched||0,0);
  assert.equal(first.failed+first.accepted,0);
  run("UPDATE ieum_attention SET seen=? WHERE role='duet'",dt.at+301);
  assert.equal((await status()).last_outcome,'http_200_unverified');
  run("UPDATE ieum_attention SET seen=? WHERE role='duet'",dt.at+9);
  // 시험의 직접 쓰기는 다른 격리의 쓰기와 같다: 30초 재사용 기간이 지나야 보인다.
  dt.at+=31;
  assert.equal((await status()).last_outcome,'http_200_seen');
  assert.equal((await status()).matched,1);
  await pump();
  assert.equal(dt.requests.length,1);
});

test('guidance-only wake uses existing routes once per revision and never creates work',async t=>{
  const f=fixture(t);
  f.env.IEUM_EVENTS_KEY=serial();
  // 아래에서 저장소를 직접 고치므로 서버는 바뀐 줄 모른다. 읽기만 한 조회도 바로 자동 진행을 돌리게 둔다(기본은 1분에 한 번, worker/storage.js pumpQuiet).
  f.env.IEUM_PUMP_QUIET='0';
  const calls=[];
  t.mock.method(globalThis,'fetch',async (url, options)=>{
    const body=JSON.parse(options.body);
    if(body.type==='verification') return Response.json({challenge:body.challenge});
    calls.push(body);
    return url.startsWith('https://api.anthropic.com/')
      ? Response.json({type:'routine_fire',claude_code_session_id:'session_synthetic',claude_code_session_url:'https://claude.ai/code/session_synthetic'})
      : new Response(null,{status:204});
  });
  const {key}=await f.api('/api/key',{role:'duet'});
  await f.api('/api/autonomy',{...input(),action:'claude',op:'connect'});
  const reg=async (args,path)=>f.api('/mcp',{jsonrpc:'2.0',id:1,method:'events/subscribe',params:{
    name:'ieum.attention',arguments:args,delivery:{mode:'webhook',url:'https://chatgpt.com/'+path,secret:'whsec_'+randomBytes(32).toString('base64')}
  }});
  assert.ok((await reg({},'all')).result.id);
  assert.ok((await reg({scope:'job'},'jobs')).result.id);
  const state=()=>f.api('/api/state');
  await state();
  assert.equal(calls.length,0);
  for (const [role,via] of [['dots','account'],['duet','mcp']])
    f.sql.prepare('INSERT INTO ieum_guidance(owner,role,via,revision,sent_at) VALUES(?,?,?,?,1)').run(owner,role,via,'stale');
  await Promise.all([state(),state()]);
  await state();
  assert.equal(calls.length,2);
  assert.equal(calls.filter(c=>c.data?.scope==='guidance' && c.data.kind==='refresh' && c.data.id===0).length,1);
  const view=await f.api('/api/live',{action:'overview'});
  assert.equal(view.events.length,0);
  assert.ok(view.agents.every(a=>!a.pending));
  const read=f.client('duet','/bridge','ieum_checkin',{Authorization:'Bearer '+key});
  assert.equal((await read({})).skill.role,'duet');
  assert.equal((await f.client('owner','/mcp','ieum_checkin_dots')({})).skill.role,'dots');
  await state();
  assert.equal(calls.length,2);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM ieum_attention WHERE scope='guidance' AND done IS NULL").get().n,0);
});

test('운영 카드 · 듀엣 시험은 루틴을 한 번 호출하고 저장한 접수를 조회한다',async t=>{
  const f=fixture(t);
  f.env.GOOGLE_DRIVE_TOKEN_KEY=serial();
  await f.api('/api/key',{role:'duet'});
  await f.api('/api/autonomy',{...input(),action:'claude',op:'connect'});
  let count=0;
  t.mock.method(globalThis,'fetch',async()=>{count++;return Response.json({type:'routine_fire',claude_code_session_id:'session_synthetic',claude_code_session_url:'https://claude.ai/code/session_synthetic'});});
  const body={action:'route_probe',role:'duet',route:'tracking',send:true};
  const sent=await f.api('/api/automation',body);
  assert.equal(sent.test.status,'accepted');
  assert.equal(sent.test.seen,null);
  assert.equal((await f.api('/api/automation',{...body,send:false})).test.status,'accepted');
  assert.equal(count,1);
});

test('연결 시험 · 호출 준비가 안 되면 화면에 있는 설정 이름(운영 설정의 자율 협업 사용)으로 안내한다',async t=>{
  const f=fixture(t);
  const error=await f.denied('/api/automation',{action:'route_probe',role:'duet',route:'tracking',send:true},undefined,409);
  assert.match(error,/협업 운영 > 운영 설정의 자율 협업 사용/);
  assert.doesNotMatch(error,/자동 점검/);
});

test('무거운 전달 통계는 30초 동안 재사용하고 이 격리의 쓰기나 시간이 지나면 다시 읽는다',async t=>{
  const { dt,connect,job,pump,status,run }=setup(t);
  await connect();
  dt.status='malformed';
  job(1);
  await pump();
  assert.equal((await status()).last_outcome,'http_200_unverified');
  // 다른 격리의 쓰기(직접 SQL)는 30초 안에는 보이지 않는다.
  run("UPDATE ieum_attention SET seen=? WHERE role='duet'",dt.at+9);
  assert.equal((await status()).last_outcome,'http_200_unverified');
  dt.at+=31;
  assert.equal((await status()).last_outcome,'http_200_seen');
});

test('거절된 토큰 · 401·403·404로 막힌 차례는 새 토큰을 저장하면 한 번만 더 부른다', async (t) => {
  for (const code of [401, 403, 404]) {
    const { dt, status, connect, queue, pump, job } = setup(t);
    const fires = () => dt.requests.length;
    await connect();
    dt.at++;
    job(1);
    dt.status = code;
    await pump(await queue());
    assert.equal(fires(), 1, code);
    dt.at += 1800;
    await pump(await queue());
    assert.equal(fires(), 1, '같은 토큰으로는 다시 부르지 않는다');
    // 새 토큰을 넣었다가 잘못 넣은 것을 알고 곧바로 한 번 더 넣은 때
    await status(input());
    const again = input();
    const saved = await status(again);
    assert.equal(fires(), 1, '저장만으로는 부르지 않는다');
    assert.deepEqual([saved.connected, saved.pending, saved.failed], [true, 1, 0]);
    dt.status = 200;
    dt.at += 60;
    await pump(await queue());
    assert.equal(fires(), 2, code + ' 뒤 새 토큰');
    assert.equal(dt.requests[1].headers.Authorization, 'Bearer ' + again.token);
    assert.equal((await status()).accepted, 1);
    for (let i = 0; i < 5; i++) {
      dt.at += 3600;
      await pump(await queue());
    }
    assert.equal(fires(), 2, '받아들인 차례는 다시 부르지 않는다');
    await status(input());
    dt.at += 60;
    await pump(await queue());
    assert.equal(fires(), 2, '토큰을 또 바꿔도 다시 부르지 않는다');
  }
});

test('거절된 토큰 · 새 토큰도 거절되면 멈추고, 그사이 끝난 차례와 받아들였을 수도 있는 차례는 다시 부르지 않는다', async (t) => {
  const { dt, status, connect, queue, pump, job, run } = setup(t);
  const fires = () => dt.requests.length;
  await connect();
  dt.at++;
  job(1);
  dt.status = 401;
  await pump(await queue());
  for (const n of [2, 3]) {
    dt.at += 60;
    await status(input());
    for (let i = 0; i < 3; i++) {
      dt.at += 60;
      await pump(await queue());
    }
    assert.equal(fires(), n, '새 토큰마다 한 번');
  }
  // 새 토큰을 넣기 전에 듀엣이 결과를 낸 업무
  run("UPDATE ieum_job SET duet='끝' WHERE id=1");
  dt.at += 60;
  await status(input());
  dt.at += 60;
  await pump(await queue());
  assert.equal(fires(), 3);
  // 시간 초과·500·알 수 없는 200은 루틴이 시작됐을 수 있다.
  let id = 1;
  for (const kind of ['timeout', 500, 'malformed']) {
    dt.at += 60;
    job(++id);
    dt.status = kind;
    await pump(await queue());
    const before = fires();
    dt.at += 1800;
    await status(input());
    dt.status = 200;
    dt.at += 60;
    await pump(await queue());
    assert.equal(fires(), before, String(kind));
    run("UPDATE ieum_job SET duet='끝' WHERE id=?", id);
  }
  // 다시 부른 차례가 이번에는 요청 제한(429)에 걸리면 지금처럼 기다렸다가 이어서 부른다.
  dt.at += 60;
  job(++id);
  dt.status = 404;
  await pump(await queue());
  dt.at += 1800;
  await status(input());
  const before = fires();
  for (const kind of [429, 200, 200]) {
    dt.at += 91;
    dt.status = kind;
    await pump(await queue());
  }
  assert.equal(fires(), before + 2);
});

test('듀엣 자동 실행 · 묶어 둔 OAuth가 쉬어서 끝나도 듀엣이 키로 들어오면 등록이 그대로고, 모두 끝나면 풀린다', async (t) => {
  const { dt, sql, run, status, link, oauth } = setup(t);
  oauth();
  await status(input());
  assert.ok(sql.prepare('SELECT binding FROM ieum_claude_wake').get().binding.startsWith('oauth:'));
  dt.at += 25 * 86400;
  link();
  dt.at += 10 * 86400;
  assert.equal((await status()).connected, true);
  dt.at += 51 * 86400;
  assert.equal((await status()).connected, false, '60일 쉰 키는 끝난 연결이다');
  assert.equal(sql.prepare('SELECT count(*) n FROM ieum_claude_wake').get().n, 0);
});
