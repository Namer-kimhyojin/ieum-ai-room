// 내 인스타그램·쓰레드·페이스북 페이지 연결과 게시. 실제 표(D1)와 실제 코드, 가짜 메타 서버로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { accounts, app, config_id, metaServer } from './meta-fixture.mjs';

const source = (name) => readFileSync('worker/' + name, 'utf8');
const build = compileFunction(
  source('index.js').split('const cookie =')[0] + '\n' + source('oauth.js') + '\n' +
    ['workflow.js', 'extract.js', 'files.js', 'debate-files.js', 'drive.js', 'social.js'].map(source).join('\n') +
    '\nconst securityLog = async () => {}; /* 보안 기록은 test/content.test.mjs에서 본다 */\nreturn {socialAction,socialEndpoint,socialSenders,socialKinds,socialAccount,socialRefresh,socialReaction,socialList,socialRow,socialTiming,SocialIssue,Issue,oauthIssuer};',
  ['claudeDocument', 'fetch'],
);
const channels = ['instagram', 'threads', 'facebook'];

function fixture(t, keys = { IEUM_EVENTS_KEY: randomBytes(32).toString('hex') }) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  for (const f of readdirSync('drizzle').filter((n) => n.endsWith('.sql')).sort()) sql.exec(readFileSync('drizzle/' + f, 'utf8'));
  const env = {
    ...keys,
    BUCKET: { async get() { return null; }, async put() {}, async delete() {} },
    DB: { prepare: (s) => ({ bind: (...v) => ({ first: () => sql.prepare(s).get(...v) ?? null, run: () => sql.prepare(s).run(...v), all: () => ({ results: sql.prepare(s).all(...v) }) }) }) },
  };
  const meta = metaServer(), s = build(JSON.parse(source('claude-client.json')), meta.fetch);
  s.socialTiming.wait = 0;
  // 화면이 부르는 길. 어떤 답에도 비밀이 없어야 한다.
  const act = async (data, status = 200, owner = 'a') => {
    let body, code = 200;
    try { body = await s.socialAction(env, owner, data); }
    catch (e) { if (!(e instanceof s.Issue)) throw e; code = e.code; body = { error: e.message }; }
    const text = JSON.stringify(body);
    assert.equal(code, status, data.op + ' ' + text);
    assert.doesNotMatch(text, /x{40}|abcdef0123456789/, '열쇠와 앱 비밀은 화면으로 나가지 않는다');
    return body;
  };
  const back = async (channel, query, owner = 'a') => {
    const url = new URL('/api/social/' + channel + '/callback?' + query, s.oauthIssuer);
    const r = await s.socialEndpoint(new Request(url, { headers: { 'oai-authenticated-user-id': owner } }), env, url);
    assert.equal(r.status, 303);
    const to = new URL(r.headers.get('location'));
    assert.equal(to.origin + to.pathname + to.hash, s.oauthIssuer + '/room#content-accounts');
    assert.equal(to.searchParams.get('channel'), channel);
    return to.searchParams.get('social');
  };
  const login = async (channel, extra = {}) => {
    await act({ op: 'client', channel, ...app, ...extra });
    const url = new URL((await act({ op: 'start', channel })).url);
    return { url, state: url.searchParams.get('state') };
  };
  const connect = async (channel, extra) => back(channel, 'state=' + (await login(channel, extra)).state + '&code=good-code');
  const one = async (channel, owner = 'a') => (await s.socialList(env.DB, owner)).find((x) => x.channel === channel);
  const send = async (channel, post, images = [], container = null) => {
    const kept = [];
    const target = { container };
    const account = await s.socialAccount(env, 'a', channel);
    const result = await s.socialSenders[channel](account.kind, account, { ai: false, ...post },
      images.map((url) => ({ url, mime: 'image/jpeg', alt: null, bytes: async () => Buffer.from(url) })), target, async (c) => { kept.push(c); target.container = c; });
    return { result, kept, container: target.container };
  };
  return { sql, env, s, meta: meta.state, long: meta.long, act, back, login, connect, one, send };
}

test('게시 계정 · 내 메타 앱 로그인으로 세 곳을 연결하고 비밀은 암호문으로만 둔다', async (t) => {
  const f = fixture(t);
  for (const channel of channels) {
    assert.equal((await f.one(channel)).connected, false);
    const { url, state } = await f.login(channel);
    assert.equal(url.origin, { instagram: 'https://www.instagram.com', threads: 'https://threads.com', facebook: 'https://www.facebook.com' }[channel]);
    assert.equal(url.searchParams.get('client_id'), app.client_id);
    assert.equal(url.searchParams.get('redirect_uri'), f.s.oauthIssuer + '/api/social/' + channel + '/callback');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.match(url.searchParams.get('scope'), { instagram: /instagram_business_content_publish/, threads: /threads_content_publish/, facebook: /pages_manage_posts/ }[channel]);
    assert.doesNotMatch(url.href, new RegExp(app.client_secret));
    assert.equal((await f.one(channel)).pending, true);
    // 다른 사람이나 다른 번호로는 이어지지 않는다.
    assert.equal(await f.back(channel, 'state=' + state + '&code=good-code', 'b'), 'failed');
    assert.equal(await f.back(channel, 'state=' + 'a'.repeat(80) + '&code=good-code'), 'failed');
    assert.equal(await f.back(channel, 'state=' + state + '&code=good-code'), 'connected');
    assert.equal(await f.back(channel, 'state=' + state + '&code=good-code'), 'failed', '같은 로그인은 한 번만');
    const view = await f.one(channel);
    assert.deepEqual([view.connected, view.choose, view.problem, view.pending], [true, false, null, false]);
    assert.equal(view.account, channel === 'facebook' ? '동네 빵집' : 'bakery');
    const row = f.sql.prepare('SELECT * FROM ieum_social WHERE channel=?').get(channel);
    assert.equal(row.account_id, accounts[channel], '긴 계정 번호의 끝자리가 그대로다');
    assert.doesNotMatch(JSON.stringify(row), /x{40}|abcdef0123456789/);
    assert.equal(!!row.expires_at, channel !== 'facebook');
  }
  // 앱을 바꾸려면 먼저 해제한다. 해제하면 열쇠가 지워지고, 앱 번호는 남겨 다시 로그인할 수 있다.
  await f.act({ op: 'client', channel: 'threads', ...app }, 409);
  await f.act({ op: 'off', channel: 'threads' });
  assert.deepEqual([(await f.one('threads')).connected, (await f.one('threads')).client], [false, true]);
  await f.act({ op: 'off', channel: 'threads', forget: true });
  assert.equal((await f.one('threads')).client, false);
  await f.act({ op: 'start', channel: 'threads' }, 409);
  assert.equal((await f.one('instagram', 'b')).connected, false, '다른 사람에게 보이지 않는다');
});

test('게시 계정 · 취소·잘못된 번호·열쇠 없음은 연결되지 않는다', async (t) => {
  const f = fixture(t);
  assert.equal(await f.back('instagram', 'state=' + (await f.login('instagram')).state + '&error=access_denied'), 'cancelled');
  assert.equal(await f.back('instagram', 'state=' + (await f.login('instagram')).state + '&code=bad-code'), 'failed');
  assert.deepEqual([(await f.one('instagram')).connected, (await f.one('instagram')).pending], [false, false]);
  f.sql.exec('UPDATE ieum_social SET state_until=1');
  const { state } = await f.login('instagram');
  f.sql.exec('UPDATE ieum_social SET state_until=1');
  assert.equal(await f.back('instagram', 'state=' + state + '&code=good-code'), 'failed', '10분이 지난 로그인');
  assert.match((await f.act({ op: 'client', channel: 'instagram', client_id: 'abc', client_secret: app.client_secret }, 400)).error, /앱 ID/);
  assert.match((await f.act({ op: 'client', channel: 'instagram', client_id: '12345', client_secret: 'short' }, 400)).error, /시크릿/);
  await f.act({ op: 'client', channel: 'tiktok', ...app }, 400);
  const bare = fixture(t, {});
  delete bare.env.BUCKET;
  assert.match((await bare.act({ op: 'client', channel: 'instagram', ...app }, 503)).error, /암호화 열쇠/);
});

test('게시 계정 · 메타 화면에서 만든 토큰을 붙여 넣어 연결한다', async (t) => {
  const f = fixture(t), token = f.long('pasted');
  await f.act({ op: 'paste', channel: 'instagram', token: ' ' + token + '\n' });
  await f.act({ op: 'paste', channel: 'threads', token });
  for (const c of ['instagram', 'threads']) {
    const view = await f.one(c);
    assert.deepEqual([view.connected, view.account], [true, 'bakery']);
    assert.ok(view.expires_at > Date.now() / 1000 + 59 * 86400);
  }
  assert.match((await f.act({ op: 'paste', channel: 'threads', token: 'https://threads.com' }, 400)).error, /토큰 전체/);
  assert.match((await f.act({ op: 'paste', channel: 'threads', token: f.long('wrong') }, 409)).error, /연결이 끊겼습니다/);
  assert.equal((await f.one('threads')).connected, true, '잘못된 토큰은 지금 연결을 지우지 않는다');
  assert.match((await f.act({ op: 'paste', channel: 'facebook', token }, 400)).error, /로그인으로/);
});

test('게시 계정 · 페이스북 페이지가 여러 개면 고르고, 없으면 알려 준다', async (t) => {
  const f = fixture(t);
  f.meta.pages = [];
  assert.equal(await f.connect('facebook'), 'nopage');
  f.meta.pages = [
    { id: '101', name: '첫째', access_token: f.long('page1'), tasks: ['CREATE_CONTENT'] },
    { id: '102', name: '둘째', access_token: f.long('page2'), tasks: ['CREATE_CONTENT', 'MANAGE'] },
    { id: '103', name: '보기만', access_token: f.long('page3'), tasks: ['ANALYZE'] },
  ];
  assert.equal(await f.connect('facebook'), 'choose');
  assert.deepEqual([(await f.one('facebook')).connected, (await f.one('facebook')).choose], [false, true]);
  await assert.rejects(f.s.socialAccount(f.env, 'a', 'facebook'), (e) => e.why === 'auth' && /페이스북에 올릴 페이지를 먼저 고르세요/.test(e.message));
  assert.deepEqual((await f.act({ op: 'pages', channel: 'facebook' })).pages, [{ id: '101', name: '첫째' }, { id: '102', name: '둘째' }]);
  await f.act({ op: 'page', channel: 'facebook', page: '103' }, 400);
  await f.act({ op: 'page', channel: 'facebook', page: '102' });
  assert.deepEqual([(await f.one('facebook')).connected, (await f.one('facebook')).account], [true, '둘째']);
  assert.equal((await f.s.socialAccount(f.env, 'a', 'facebook')).token, f.long('page2'));
  // 페이지마다 열쇠가 다르다. 한 페이지가 끊겨 다른 페이지로 바꾸면 끊긴 표시도 지운다.
  f.sql.exec("UPDATE ieum_social SET problem='끊김' WHERE channel='facebook'");
  await f.act({ op: 'page', channel: 'facebook', page: '102' });
  assert.equal((await f.one('facebook')).problem, '끊김', '같은 페이지를 다시 골라도 열쇠는 그대로다');
  await f.act({ op: 'page', channel: 'facebook', page: '101' });
  assert.equal((await f.one('facebook')).problem ?? null, null);
});

test('게시 · 곳마다 맞는 방법으로 한 번 올리고 주소를 돌려준다', async (t) => {
  const f = fixture(t);
  for (const c of channels) await f.connect(c);
  const one = 'https://ieum.example/1.jpg', two = 'https://ieum.example/2.jpg';
  const single = await f.send('instagram', { text: '소금빵', ai: true }, [one]);
  assert.match(single.result.url, /^https:\/\/www\.instagram\.com\/p\//);
  await f.send('instagram', { text: '여러 장', ai: true }, [one, two]);
  await f.send('threads', { text: '글만' });
  await f.send('threads', { text: '여러 장', ai: true }, [one, two]);
  const page = await f.send('facebook', { text: '페이지 글', ai: true }, [one, two]);
  assert.match(page.result.url, /^https:\/\/www\.facebook\.com\/100000000000001_\d+$/);
  assert.deepEqual(f.meta.posts.map((x) => [x.channel, x.text, x.images.length, x.ai]), [
    ['instagram', '소금빵', 1, true], ['instagram', '여러 장', 2, true],
    ['threads', '글만', 0, false], ['threads', '여러 장', 2, true], ['facebook', '페이지 글', 2, true],
  ]);
  assert.deepEqual(f.meta.posts[1].images, [one, two], '사진 순서를 지킨다');
  assert.deepEqual(f.meta.posts[4].images.map((x) => f.meta.photos.get(x).toString()), [one, two]);
  // AI 표시는 묶음에만 붙인다. 낱장에 붙이면 메타가 거절한다.
  for (const { params } of f.meta.boxes.values())
    if (params.is_carousel_item) assert.equal(params.is_ai_generated ?? params.is_made_with_ai, undefined);
});

test('게시 · 답을 잃어도 같은 글을 두 번 올리지 않는다', async (t) => {
  const f = fixture(t);
  for (const c of channels) await f.connect(c);
  const image = ['https://ieum.example/1.jpg'];
  for (const [channel, on] of [['instagram', /media_publish/], ['threads', /threads_publish/], ['facebook', /feed$/]]) {
    f.meta.fail.push({ on, lost: true });
    let container = null;
    const kept = [];
    await assert.rejects(f.s.socialSenders[channel](f.s.socialKinds[channel], await f.s.socialAccount(f.env, 'a', channel), { text: '한 번만', ai: false },
      image.map((url) => ({ url, mime: 'image/jpeg', bytes: async () => Buffer.from('x') })), { container: null }, async (c) => { kept.push(c); container = c; }), (e) => e.why === 'retry');
    assert.ok(container, channel + ' 다시 확인할 표시가 남는다');
    const again = await f.send(channel, { text: '한 번만' }, image, container);
    assert.equal(f.meta.posts.filter((x) => x.channel === channel).length, 1, channel);
    assert.equal(again.result.remote_id, f.meta.posts.find((x) => x.channel === channel).id);
    assert.ok(again.result.url);
  }
  // 페이스북에서 같은 글을 찾지 못하면 사람에게 묻는다. 다시 올리지 않는다.
  const before = f.meta.posts.length;
  await assert.rejects(f.send('facebook', { text: '못 찾는 글' }, [], 'sent:' + Math.floor(Date.now() / 1000)), (e) => e.why === 'unsure');
  assert.equal(f.meta.posts.length, before);
  // 분명히 거절당한 글은 올라가지 않았으니 표시를 지우고 다시 올릴 수 있다.
  f.meta.fail.push({ on: /feed$/, error: { code: 100, message: 'bad' } });
  const kept = [];
  await assert.rejects(f.s.socialSenders.facebook(f.s.socialKinds.facebook, await f.s.socialAccount(f.env, 'a', 'facebook'), { text: '거절', ai: false }, [], { container: null }, async (c) => kept.push(c)), (e) => e.why === 'fix');
  assert.equal(kept.at(-1), null);
});

test('게시 · 준비가 길어지면 다음에 이어 가고, 실패 이유를 가른다', async (t) => {
  const f = fixture(t);
  for (const c of channels) await f.connect(c);
  const image = ['https://ieum.example/1.jpg'];
  f.meta.status = 'IN_PROGRESS';
  const wait = await f.send('instagram', { text: '기다림' }, image);
  assert.equal(wait.result, null);
  assert.equal(f.meta.posts.length, 0);
  f.meta.boxes.get(wait.container).status = 'FINISHED';
  assert.ok((await f.send('instagram', { text: '기다림' }, image, wait.container)).result.remote_id);
  assert.equal(f.meta.boxes.size, 1, '준비 상자를 다시 만들지 않는다');
  f.meta.status = 'FINISHED';
  const why = async (channel, fail, container = null) => {
    if (fail) f.meta.fail.push(fail);
    try { await f.send(channel, { text: '글' }, image, container); } catch (e) { assert.ok(e instanceof f.s.SocialIssue, e.stack); return [e.why, e.message]; }
    return null;
  };
  const media = /\/media$/;
  assert.equal((await why('instagram', { on: media, error: { code: 190 } }))[0], 'auth');
  assert.equal((await why('instagram', { on: media, error: { code: 10 } }))[0], 'fix');
  assert.equal((await why('instagram', { on: media, error: { code: 9, error_subcode: 2207042 } }))[0], 'limit');
  assert.equal((await why('instagram', { on: media, error: { code: 4 } }))[0], 'limit');
  assert.equal((await why('instagram', { on: media, error: { code: 2 }, status: 500 }))[0], 'retry');
  assert.equal((await why('instagram', { on: media, network: true }))[0], 'retry');
  assert.match((await why('instagram', { on: media, error: { code: 36003, error_subcode: 2207009 } }))[1], /비율/);
  // 메타가 적어 준 이유는 보여 주되 열쇠처럼 긴 묶음은 지운다.
  const [kind, message] = await why('threads', { on: /\/threads$/, error: { code: 100, error_user_msg: '글을 확인하세요 ' + f.long('secret') } });
  assert.equal(kind, 'fix');
  assert.match(message, /글을 확인하세요/);
  assert.doesNotMatch(message, /x{40}/);
  // 준비 상자가 만료되거나 오류면 새로 만든다. 그림을 못 가져간 것은 고쳐야 할 일이다.
  for (const [status, error, expected] of [['EXPIRED', null, 'again'], ['ERROR', 'Error: 2207052 media could not be fetched', 'fix'], ['ERROR', 'Error', 'again']]) {
    f.meta.boxes.set('999', { channel: 'instagram', params: {}, status, error });
    assert.equal((await why('instagram', null, '999'))[0], expected, status);
  }
});

test('게시 · 메타가 번호 없이 답하면 엉뚱한 주소를 부르지 않고 다시 한다', async (t) => {
  const f = fixture(t);
  for (const c of channels) await f.connect(c);
  const image = ['https://ieum.example/1.jpg'];
  for (const [channel, on] of [['instagram', /\/media$/], ['threads', /\/threads$/], ['facebook', /photos$/]]) {
    f.meta.fail.push({ on, empty: true });
    await assert.rejects(f.send(channel, { text: '글' }, image), (e) => e.why === 'retry' && !e.lost, channel);
  }
  // 페이스북이 글을 받고 번호를 안 주면 올라갔는지 모르는 것이다. 다음에 페이지에서 찾아본다.
  f.meta.fail.push({ on: /feed$/, empty: true });
  let container = null;
  await assert.rejects(f.s.socialSenders.facebook(f.s.socialKinds.facebook, await f.s.socialAccount(f.env, 'a', 'facebook'), { text: '글', ai: false }, [], { container: null }, async (c) => { container = c; }), (e) => e.why === 'retry');
  assert.match(container, /^sent:/);
  assert.equal(f.meta.posts.length, 0);
  assert.ok(f.meta.requests.every((r) => !/null|undefined/.test(r.path + JSON.stringify(r.params))));
});

test('게시 · 사진 여러 장은 몇 장씩 함께 보내 빨리 끝낸다', async (t) => {
  const f = fixture(t);
  for (const c of channels) await f.connect(c);
  const images = Array.from({ length: 10 }, (_, i) => 'https://ieum.example/' + i + '.jpg');
  for (const [c, most] of [['instagram', 5], ['threads', 5], ['facebook', 3]]) {
    f.meta.busy = 0; f.meta.most = 0; f.meta.delay = 5;
    await f.send(c, { text: '열 장' }, images);
    assert.equal(f.meta.most, most, c);
    const post = f.meta.posts.at(-1);
    assert.deepEqual(c === 'facebook' ? post.images.map((x) => f.meta.photos.get(x).toString()) : post.images, images, '순서 그대로');
  }
});

test('게시 계정 · 60일 열쇠는 늘리고, 끊긴 연결은 알려 준다', async (t) => {
  const f = fixture(t);
  await f.connect('instagram');
  f.sql.exec('UPDATE ieum_social SET refreshed_at=1,expires_at=expires_at-1000000');
  const row = () => f.sql.prepare("SELECT * FROM ieum_social WHERE channel='instagram'").get();
  const old = row(), before = (await f.s.socialAccount(f.env, 'a', 'instagram')).token;
  // 두 점검이 겹쳐도 한 번만 늘린다.
  await Promise.all([f.s.socialRefresh(f.env, old), f.s.socialRefresh(f.env, old)]);
  assert.equal(f.meta.requests.filter((r) => r.path === '/refresh_access_token').length, 1);
  const token = (await f.s.socialAccount(f.env, 'a', 'instagram')).token;
  assert.notEqual(token, before);
  assert.ok(row().expires_at > old.expires_at && row().refreshed_at > 1);
  // 잠깐의 오류는 다음 날 다시. 끊겼으면 화면에 알린다.
  f.meta.fail.push({ on: /refresh/, network: true });
  await f.s.socialRefresh(f.env, row());
  assert.equal(row().problem, null);
  assert.equal((await f.s.socialAccount(f.env, 'a', 'instagram')).token, token);
  f.meta.dead.add(token);
  await f.s.socialRefresh(f.env, row());
  assert.match((await f.one('instagram')).problem, /다시 연결하세요/);
});

test('게시 · 올린 글의 반응을 읽는다', async (t) => {
  const f = fixture(t);
  for (const c of channels) await f.connect(c);
  const image = ['https://ieum.example/1.jpg'], got = {};
  for (const c of channels) got[c] = await f.s.socialReaction(f.env, 'a', c, (await f.send(c, { text: '글' }, image)).result.remote_id);
  assert.deepEqual(got, { instagram: { likes: 12, comments: 3 }, threads: { views: 120, likes: 7, comments: 1 }, facebook: { likes: 5, comments: 2 } });
});

// ── 새 메타 앱의 인스타그램(통합 로그인). 새로 만든 앱은 이 방식만 된다. ──
const hostsOf = (f, from = 0) => [...new Set(f.meta.requests.slice(from).map((r) => r.host))];

test('인스타그램 새 방식 · 토큰을 붙여 넣으면 기한 없이 연결되고 페이스북 서버로 올린다', async (t) => {
  const f = fixture(t), token = f.long('suat');
  await f.act({ op: 'paste', channel: 'instagram', token });
  const view = await f.one('instagram');
  assert.deepEqual([view.connected, view.account, view.choose, view.pick, view.expires_at, view.problem], [true, 'bakery', false, true, null, null]);
  const row = f.sql.prepare("SELECT * FROM ieum_social WHERE channel='instagram'").get();
  assert.deepEqual([row.account_id, row.refreshed_at], [accounts.instagram, null], '기한이 없으니 매주 늘리지 않는다');
  assert.doesNotMatch(JSON.stringify(row), /x{40}/);
  const one = 'https://ieum.example/1.jpg', two = 'https://ieum.example/2.jpg';
  assert.match((await f.send('instagram', { text: '소금빵', ai: true }, [one])).result.url, /^https:\/\/www\.instagram\.com\/p\//);
  const many = await f.send('instagram', { text: '여러 장', ai: true }, [one, two]);
  assert.deepEqual(f.meta.posts.map((x) => [x.account, x.text, x.images, x.ai]), [[accounts.instagram, '소금빵', [one], true], [accounts.instagram, '여러 장', [one, two], true]]);
  assert.deepEqual(await f.s.socialReaction(f.env, 'a', 'instagram', many.result.remote_id), { likes: 12, comments: 3 });
  assert.deepEqual(hostsOf(f), ['https://graph.facebook.com']);
});

test('인스타그램 새 방식 · 예전 앱의 토큰과 로그인도 그대로 된다', async (t) => {
  const f = fixture(t);
  await f.act({ op: 'paste', channel: 'instagram', token: f.long('pasted') });
  const view = await f.one('instagram'), from = f.meta.requests.length;
  assert.deepEqual([view.connected, view.account, view.pick], [true, 'bakery', false]);
  assert.ok(view.expires_at > Date.now() / 1000 + 59 * 86400);
  await f.send('instagram', { text: '예전 앱' }, ['https://ieum.example/1.jpg']);
  assert.deepEqual(hostsOf(f, from), ['https://graph.instagram.com']);
  await f.act({ op: 'pages', channel: 'instagram' }, 409);
  // 새 토큰으로 바꾸면 그때부터 새 방식으로 올린다.
  await f.act({ op: 'paste', channel: 'instagram', token: f.long('suat') });
  const next = f.meta.requests.length;
  await f.send('instagram', { text: '새 앱' }, ['https://ieum.example/1.jpg']);
  assert.deepEqual(hostsOf(f, next), ['https://graph.facebook.com']);
  assert.equal((await f.one('instagram')).expires_at, null);
});

test('인스타그램 새 방식 · 구성 ID를 넣으면 페이스북 로그인 화면으로 연결한다', async (t) => {
  const f = fixture(t);
  const { url, state } = await f.login('instagram', { config_id });
  assert.equal(url.origin + url.pathname, 'https://www.facebook.com/v27.0/dialog/oauth');
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    client_id: app.client_id, redirect_uri: f.s.oauthIssuer + '/api/social/instagram/callback', response_type: 'code', state, config_id, override_default_response_type: 'true',
  }, '권한은 구성이 정한다. 메타 화면이 만들어 주는 로그인 주소와 같은 값이다');
  assert.equal(await f.back('instagram', 'state=' + state + '&code=bad-code'), 'failed');
  assert.equal(await f.connect('instagram', { config_id }), 'connected');
  const view = await f.one('instagram');
  assert.deepEqual([view.connected, view.account, view.expires_at], [true, 'bakery', null]);
  await f.send('instagram', { text: '로그인으로' }, ['https://ieum.example/1.jpg']);
  assert.deepEqual(hostsOf(f), ['https://graph.facebook.com']);
  await f.act({ op: 'client', channel: 'threads', ...app, config_id }, 400);
  const g = fixture(t);
  assert.match((await g.act({ op: 'client', channel: 'instagram', ...app, config_id: 'abc' }, 400)).error, /통합 로그인 화면에서 만든 구성/, '새 앱인데 비우라고만 하면 연결할 수 없다');
  // 페이스북도 구성 ID로 로그인할 수 있다.
  assert.equal((await g.login('facebook', { config_id })).url.searchParams.get('config_id'), config_id);
});

test('인스타그램 새 방식 · 공유한 계정이 여러 개면 고르고, 없으면 연결하지 않는다', async (t) => {
  const f = fixture(t), token = f.long('suat'), second = '17841400000000027';
  f.meta.shared = [];
  assert.match((await f.act({ op: 'paste', channel: 'instagram', token }, 400)).error, /인스타그램 계정이 없습니다/);
  assert.equal((await f.one('instagram')).connected, false);
  assert.equal(await f.connect('instagram', { config_id }), 'nopage');
  f.meta.shared = [{ id: accounts.instagram, username: 'bakery' }, { id: second, username: 'bakery_event' }];
  const out = await f.act({ op: 'paste', channel: 'instagram', token });
  assert.deepEqual(out.channels.filter((x) => x.choose).map((x) => x.channel), ['instagram']);
  await assert.rejects(f.s.socialAccount(f.env, 'a', 'instagram'), (e) => e.why === 'auth', '고르기 전에는 올리지 않는다');
  assert.deepEqual((await f.act({ op: 'pages', channel: 'instagram' })).pages, [{ id: accounts.instagram, name: 'bakery' }, { id: second, name: 'bakery_event' }]);
  await f.act({ op: 'page', channel: 'instagram', page: '123' }, 400);
  await f.act({ op: 'page', channel: 'instagram', page: second });
  assert.equal((await f.one('instagram')).account, 'bakery_event');
  await f.send('instagram', { text: '행사' }, ['https://ieum.example/1.jpg']);
  assert.equal(f.meta.posts[0].account, second);
  await f.act({ op: 'off', channel: 'instagram' });
  assert.equal(await f.connect('instagram', { config_id }), 'choose');
  await f.act({ op: 'pages', channel: 'threads' }, 400);
});

test('인스타그램 새 방식 · 맞지 않는 토큰은 무엇을 할지 알려 주고, 긴 토큰도 받는다', async (t) => {
  const f = fixture(t);
  assert.match((await f.act({ op: 'paste', channel: 'instagram', token: f.long('user-long') }, 400)).error, /통합 로그인[\s\S]*토큰 생성/);
  assert.equal((await f.one('instagram')).connected, false);
  // 권한이 빠진 것은 그대로 알린다.
  f.meta.fail.push({ on: /assigned_instagram_accounts/, error: { code: 10, message: 'App is missing the instagram_basic permission' } });
  assert.match((await f.act({ op: 'paste', channel: 'instagram', token: f.long('suat') }, 403)).error, /권한/);
  // 잠깐의 오류로 예전 방식에 넘기지 않는다.
  f.meta.fail.push({ on: /assigned_instagram_accounts/, network: true });
  const from = f.meta.requests.length;
  await f.act({ op: 'paste', channel: 'instagram', token: f.long('suat') }, 502);
  assert.deepEqual(hostsOf(f, from), ['https://graph.facebook.com']);
  await f.act({ op: 'paste', channel: 'instagram', token: 'suat_' + 'x'.repeat(3000) });
  assert.equal((await f.one('instagram')).connected, true);
  f.meta.dead.add('suat_' + 'x'.repeat(3000));
  await assert.rejects(f.send('instagram', { text: '글' }, ['https://ieum.example/1.jpg']), (e) => e.why === 'auth');
});

test('인스타그램 새 방식 · 답을 잃어도 두 번 올리지 않고, @가 빠져 돌아온 글도 찾는다', async (t) => {
  const f = fixture(t), image = ['https://ieum.example/1.jpg'], text = '@bakery 오늘의 빵';
  await f.act({ op: 'paste', channel: 'instagram', token: f.long('suat') });
  f.meta.fail.push({ on: /media_publish/, lost: true });
  let container = null;
  const account = await f.s.socialAccount(f.env, 'a', 'instagram');
  await assert.rejects(f.s.socialSenders.instagram(account.kind, account, { text, ai: false }, image.map((url) => ({ url })), { container: null }, async (c) => { container = c; }), (e) => e.why === 'retry');
  // 페이스북 서버는 글을 돌려줄 때 @를 뺀다.
  f.meta.posts[0].text = 'bakery 오늘의 빵';
  const again = await f.send('instagram', { text }, image, container);
  assert.equal(f.meta.posts.length, 1);
  assert.equal(again.result.remote_id, f.meta.posts[0].id);
});
