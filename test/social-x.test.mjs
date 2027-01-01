// X(옛 트위터) 연결과 게시. 실제 표(D1)와 실제 코드, 가짜 X 서버로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { xApp, xServer } from './x-fixture.mjs';
import { account, owner, worker } from './project-fixture.mjs';
import { robots, text } from './content-robot.mjs';

const source = (name) => readFileSync('worker/' + name, 'utf8');
const build = compileFunction(
  source('index.js').split('const cookie =')[0] + '\n' + source('oauth.js') + '\n' +
    ['workflow.js', 'extract.js', 'files.js', 'debate-files.js', 'drive.js', 'content-stages.js', 'content-flow.js', 'social.js', 'social-x.js', 'content.js'].map(source).join('\n') +
    '\nconst securityLog = async () => {};\nreturn {socialAction,socialEndpoint,socialSenders,socialAccount,socialRefresh,socialReaction,socialList,socialTiming,contentCount,contentFit,contentLimits,oauthIssuer,Issue};',
  ['claudeDocument', 'fetch'],
);
function fixture(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort()) sql.exec(readFileSync('drizzle/' + f, 'utf8'));
  const env = { IEUM_EVENTS_KEY: randomBytes(32).toString('hex'), DB: { prepare: (s) => ({ bind: (...v) => ({ first: () => sql.prepare(s).get(...v) ?? null, run: () => sql.prepare(s).run(...v), all: () => ({ results: sql.prepare(s).all(...v) }) }) }) } };
  const x = xServer(), s = build(JSON.parse(source('claude-client.json')), x.fetch);
  s.socialTiming.wait = 30;
  const act = async (data, status = 200) => {
    let body, code = 200;
    try { body = await s.socialAction(env, 'a', { channel: 'x', ...data }); } catch (e) { if (!(e instanceof s.Issue)) throw e; code = e.code; body = { error: e.message }; }
    const said = JSON.stringify(body);
    assert.equal(code, status, data.op + ' ' + said);
    assert.doesNotMatch(said, /x{40}|abcdef0123456789/, '열쇠와 앱 비밀은 화면으로 나가지 않는다');
    return body;
  };
  const back = async (query) => {
    const url = new URL('/api/social/x/callback?' + query, s.oauthIssuer), r = await s.socialEndpoint(new Request(url, { headers: { 'oai-authenticated-user-id': 'a' } }), env, url);
    return new URL(r.headers.get('location')).searchParams.get('social');
  };
  const login = async () => {
    const url = new URL((await act({ op: 'start' })).url);
    x.state.challenge = url.searchParams.get('code_challenge');
    return url;
  };
  const connect = async () => {
    await act({ op: 'client', ...xApp });
    assert.equal(await back('state=' + (await login()).searchParams.get('state') + '&code=good-code'), 'choose');
    const { pages: [page] } = await act({ op: 'pages' });
    await act({ op: 'page', page: page.id });
  };
  const one = async () => (await s.socialList(env.DB, 'a', env)).find((c) => c.channel === 'x');
  const row = () => ({ ...sql.prepare("SELECT * FROM ieum_social WHERE channel='x'").get() });
  const age = (seconds) => t.mock.timers.setTime(Date.now() + seconds * 1000);
  const send = async (post, images = [], container = null) => {
    const kept = [], target = { container }, me = await s.socialAccount(env, 'a', 'x');
    const result = await s.socialSenders.x(me.kind, me, { ai: false, ...post }, images.map((b) => ({ mime: 'image/jpeg', alt: '설명 ' + b, bytes: async () => Buffer.from(b) })), target, async (c) => { kept.push(c); target.container = c; });
    return { result, kept };
  };
  return { sql, env, s, x: x.state, act, back, login, connect, one, row, age, send };
}

test('X · 내 앱으로 로그인하고 계정을 확인하면 연결되고, 비밀은 암호문으로만 둔다', async (t) => {
  const f = fixture(t);
  assert.deepEqual([(await f.one()).connected, (await f.one()).paste], [false, false]);
  await f.act({ op: 'client', client_id: '12 34', client_secret: 'x' }, 400);
  await f.act({ op: 'client', ...xApp });
  const url = await f.login(), p = url.searchParams;
  assert.equal(url.origin + url.pathname, 'https://x.com/i/oauth2/authorize');
  assert.deepEqual([p.get('client_id'), p.get('response_type'), p.get('code_challenge_method'), p.get('redirect_uri')], [xApp.client_id, 'code', 'S256', f.s.oauthIssuer + '/api/social/x/callback']);
  for (const x of ['tweet.write', 'media', 'offline.access']) assert.ok(p.get('scope').split(' ').includes(x), x);
  assert.doesNotMatch(url.href, /abcdef0123456789/);
  assert.equal(await f.back('state=' + p.get('state') + '&error=access_denied'), 'cancelled');
  assert.equal(await f.back('state=' + (await f.login()).searchParams.get('state') + '&code=bad-code'), 'failed');
  assert.equal(await f.back('state=' + (await f.login()).searchParams.get('state') + '&code=good-code'), 'choose', '처음에는 내 계정이 맞는지 묻는다');
  const { pages } = await f.act({ op: 'pages' });
  assert.deepEqual(pages, [{ id: f.x.me.id, name: 'Bakery_X' }]);
  await f.act({ op: 'page', page: pages[0].id });
  const view = await f.one();
  assert.deepEqual([view.connected, view.account, view.pick, view.problem], [true, 'Bakery_X', false, null]);
  assert.doesNotMatch(JSON.stringify(f.row()), /x{40}|abcdef0123456789/);
  await f.act({ op: 'paste', token: 'pasted_' + 'x'.repeat(48) }, 400);
});
test('X · 글과 사진을 올리고 주소를 돌려준다', async (t) => {
  const f = fixture(t);
  await f.connect();
  assert.deepEqual([(await f.act({ op: 'check' })).why, f.x.posts.length], [null, 0], '점검은 글을 올리지 않는다');
  const r = await f.send({ text: '소금빵', ai: true }, ['한 장', '두 장']);
  assert.equal(r.result.url, 'https://x.com/Bakery_X/status/' + f.x.posts[0].id);
  assert.deepEqual([f.x.posts[0].text, f.x.posts[0].ai, f.x.posts[0].images.map((i) => f.x.media.get(i).bytes.toString()), f.x.posts[0].images.map((i) => f.x.media.get(i).alt)], ['소금빵', true, ['한 장', '두 장'], ['설명 한 장', '설명 두 장']]);
  await f.send({ text: '글만', ai: true });
  assert.deepEqual([f.x.posts[1].images, f.x.posts[1].ai], [[], false]);
  // 사진 설명을 못 붙여도 글은 올라간다.
  f.x.fail.push({ on: /metadata/, status: 503 });
  await f.send({ text: '설명 없이' }, ['세 장']);
  assert.equal(f.x.posts.length, 3);
  assert.deepEqual(await f.s.socialReaction(f.env, 'a', 'x', f.x.posts[0].id), { views: 120, likes: 7, comments: 1 });
});
test('X · 답을 잃어도 같은 글을 두 번 올리지 않고, 못 찾으면 나에게 묻는다', async (t) => {
  const f = fixture(t);
  await f.connect();
  f.x.fail.push({ on: /tweets$/, lost: true });
  const mark = [];
  const me = await f.s.socialAccount(f.env, 'a', 'x');
  await assert.rejects(f.s.socialSenders.x(me.kind, me, { text: '한 번만', ai: false }, [], { container: null }, async (c) => mark.push(c)), (e) => e.why === 'retry');
  assert.match(mark.at(-1), /^sent:\d+$/);
  const again = await f.send({ text: '한 번만' }, [], mark.at(-1));
  assert.deepEqual([f.x.posts.length, again.result.remote_id], [1, f.x.posts[0].id]);
  await assert.rejects(f.send({ text: '없는 글' }, [], mark.at(-1)), (e) => e.why === 'unsure');
  assert.equal(f.x.posts.length, 1);
});
test('X · 실패한 까닭을 가르고 무엇을 할지 알려 준다', async (t) => {
  const f = fixture(t);
  await f.connect();
  const fails = async (fail, why, say) => { f.x.fail.push({ on: /tweets$/, ...fail }); await assert.rejects(f.send({ text: '글 ' + why + say }), (e) => { assert.equal(e.why, why, e.message); assert.match(e.message, say); return true; }); };
  await fails({ status: 402, body: { title: 'CreditsDepleted', detail: 'credits depleted' } }, 'fix', /충전/);
  await fails({ status: 403, body: { detail: 'duplicate content' } }, 'fix', /같은 글/);
  await fails({ status: 403, body: { reason: 'client-not-enrolled' } }, 'fix', /요금제/);
  await fails({ status: 403, body: { title: 'Forbidden' } }, 'fix', /Read and write/);
  await fails({ status: 429 }, 'limit', /잠시 막/);
  await fails({ status: 503 }, 'retry', /다시 시도/);
  await fails({ status: 401 }, 'auth', /다시/);
  f.x.scope = 'tweet.read users.read';
});
test('X · 두 시간짜리 열쇠는 저절로 새로 받고, 함께 물어도 한 번만 받는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const f = fixture(t);
  await f.connect();
  const turn = f.x.turn;
  await f.s.socialAccount(f.env, 'a', 'x');
  assert.equal(f.x.turn, turn, '아직 쓸 수 있으면 그대로');
  f.age(7000);
  const [a, b] = await Promise.all([f.s.socialAccount(f.env, 'a', 'x'), f.s.socialAccount(f.env, 'a', 'x')]);
  assert.deepEqual([f.x.turn, a.token === b.token], [turn + 1, true]);
  await f.send({ text: '새 열쇠로' });
  // 한 주에 한 번은 글이 없어도 새로 받아 연결을 살려 둔다.
  f.age(7 * 86400);
  await f.s.socialRefresh(f.env, f.row());
  assert.equal(f.x.turn, turn + 2);
  // 잠깐 오류면 연결을 끊지 않는다.
  f.age(8000);
  f.x.fail.push({ on: /token$/, status: 503 });
  await assert.rejects(f.s.socialAccount(f.env, 'a', 'x'), (e) => e.why === 'retry');
  assert.equal((await f.one()).problem, null);
  // X에서 연결을 끊었으면 다시 로그인하라고 한다.
  f.age(100);
  f.x.refresh = 'gone';
  await f.s.socialRefresh(f.env, f.row());
  assert.match((await f.one()).problem, /다시/);
  assert.equal((await f.act({ op: 'check' })).why, 'link');
});
test('X · 한글은 두 자, 주소는 23자로 세고, 긴 글은 문장 단위로 줄인다', (t) => {
  const { s } = fixture(t);
  assert.deepEqual(['안녕', 'ab', '😀', 'https://example.com/' + 'a'.repeat(80)].map((x) => s.contentCount('x', x)), [4, 2, 2, 23]);
  const all = '소금빵이 새로 나왔습니다. ' + '겉은 바삭하고 속은 촉촉합니다. '.repeat(12) + '\n출처: https://example.com/news';
  const out = s.contentFit({ all }, ['instagram', 'x']);
  assert.equal(out.all, all, '다른 곳의 글은 그대로다');
  assert.ok(s.contentCount('x', out.x) <= 280 && /습니다\.$|합니다\.$/.test(out.x), out.x);
  assert.doesNotMatch(out.x, /https?:|출처/);
  assert.equal(s.contentFit({ all: '짧은 글' }, ['x', 'threads']).x, undefined);
  assert.equal(s.contentFit({ all, x: '따로 쓴 글' }, ['x']).x, '따로 쓴 글');
  for (const long of ['가'.repeat(400), '가나 '.repeat(200)]) { const { x } = s.contentFit({ all: long }, ['x']); assert.ok(s.contentCount('x', x) <= 280 && x.endsWith('…'), x); }
});
test('X까지 네 곳에 저절로 올라가고, X 글은 짧게 줄어든다', async (t) => {
  const x = xServer(), more = '\n' + '이어지는 곳이 9곳이라 쓰던 앱을 그대로 쓸 수 있습니다. '.repeat(6);
  const r = await robots(t, { ed: 2, every: { pickle: 60, duet: 60, dots: 60, muse: 60 }, say: { write: () => text + more }, setup: async (s) => {
    const rest = globalThis.fetch;
    globalThis.fetch = async (url, init) => (String(url).startsWith('https://api.x.com') ? x.fetch(url, init) : rest(url, init));
    t.after(() => { globalThis.fetch = rest; });
    await s.content({ action: 'account', op: 'client', channel: 'x', ...xApp });
    const p = new URL((await s.content({ action: 'account', op: 'start', channel: 'x' })).url).searchParams;
    x.state.challenge = p.get('code_challenge');
    await worker.fetch(new Request(p.get('redirect_uri') + '?state=' + p.get('state') + '&code=good-code', { headers: account(owner) }), s.f.env);
    await s.content({ action: 'account', op: 'page', channel: 'x', page: x.state.me.id });
    const body = JSON.parse(s.f.sql.prepare('SELECT body FROM ieum_content_rule').get().body);
    s.f.sql.prepare('UPDATE ieum_content_rule SET body=?').run(JSON.stringify({ ...body, channels: [...body.channels, 'x'] }));
  } });
  assert.deepEqual([r.posted, x.state.posts.length], [3, 1], r.log.join('\n'));
  const [post] = x.state.posts;
  assert.ok(post.text.startsWith('새 비서가 나왔습니다.') && post.text.length < 200 && !/출처|http/.test(post.text), post.text);
  assert.equal(post.images.length, 3);
  assert.ok(r.s.meta.posts.every((m) => m.text.length > 250), '다른 곳에는 긴 글이 그대로 올라간다');
});
