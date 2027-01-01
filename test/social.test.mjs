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
    ['workflow.js', 'extract.js', 'files.js', 'debate-files.js', 'drive.js', 'content-stages.js', 'social.js', 'social-x.js'].map(source).join('\n') +
    '\nconst securityLog = async () => {}; /* 보안 기록은 test/content.test.mjs에서 본다 */\nreturn {driveBox,socialEnv,socialAction,socialEndpoint,socialSenders,socialKinds,socialAccount,socialRefresh,socialReaction,socialList,socialRow,socialTiming,SocialIssue,Issue,oauthIssuer};',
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
  const meta = metaServer(), gaps = [];
  // 메타가 답하는 사이에 다른 일이 끼어든 것을 흉내 낸다(한 번).
  const between = (on, job) => gaps.push({ on, job });
  const fetch = async (address, opts) => {
    const at = gaps.findIndex((x) => x.on.test(address));
    if (at >= 0) await gaps.splice(at, 1)[0].job();
    return meta.fetch(address, opts);
  };
  const s = build(JSON.parse(source('claude-client.json')), fetch);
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
  // 로그인하고 돌아온 상태까지(확인 전)
  const enter = async (channel, extra) => back(channel, 'state=' + (await login(channel, extra)).state + '&code=good-code');
  // "이 계정이 맞나요?"에 답한다. 처음 연결은 계정이 하나뿐이어도 묻는다.
  const confirm = async (channel) => {
    const { pages: [page] } = await act({ op: 'pages', channel });
    await act({ op: 'page', channel, page: page.id });
  };
  const connect = async (channel, extra) => {
    assert.equal(await enter(channel, extra), 'choose');
    await confirm(channel);
  };
  const paste = async (channel, token) => {
    await act({ op: 'paste', channel, token });
    if ((await one(channel)).choose) await confirm(channel);
  };
  const raw = (channel) => ({ ...sql.prepare('SELECT * FROM ieum_social WHERE owner=? AND channel=?').get('a', channel) });
  const one = async (channel, owner = 'a') => (await s.socialList(env.DB, owner, env)).find((x) => x.channel === channel);
  const send = async (channel, post, images = [], container = null) => {
    const kept = [];
    const target = { container };
    const account = await s.socialAccount(env, 'a', channel);
    const result = await s.socialSenders[channel](account.kind, account, { ai: false, ...post },
      images.map((url) => ({ url, mime: 'image/jpeg', alt: null, bytes: async () => Buffer.from(url) })), target, async (c) => { kept.push(c); target.container = c; });
    return { result, kept, container: target.container };
  };
  return { sql, env, s, meta: meta.state, long: meta.long, act, back, login, enter, confirm, connect, paste, raw, one, send, between };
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
    assert.equal(await f.back(channel, 'state=' + state + '&code=good-code'), 'choose');
    assert.equal(await f.back(channel, 'state=' + state + '&code=good-code'), 'failed', '같은 로그인은 한 번만');
    await f.confirm(channel);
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
  assert.equal(await f.back('instagram', 'state=' + state + '&code=good-code'), 'late', '10분이 지난 로그인');
  assert.match((await f.act({ op: 'client', channel: 'instagram', client_id: 'abc', client_secret: app.client_secret }, 400)).error, /앱 ID/);
  assert.match((await f.act({ op: 'client', channel: 'instagram', client_id: '12345', client_secret: 'short' }, 400)).error, /시크릿/);
  await f.act({ op: 'client', channel: 'tiktok', ...app }, 400);
  const bare = fixture(t, {});
  delete bare.env.BUCKET;
  assert.match((await bare.act({ op: 'client', channel: 'instagram', ...app }, 503)).error, /암호화 열쇠/);
});

test('게시 계정 · 메타 화면에서 만든 토큰을 붙여 넣어 연결한다', async (t) => {
  const f = fixture(t), token = f.long('pasted');
  await f.paste('instagram', ' ' + token + '\n');
  await f.paste('threads', token);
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
  assert.equal(await f.enter('facebook'), 'nopage');
  f.meta.pages = [
    { id: '101', name: '첫째', access_token: f.long('page1'), tasks: ['CREATE_CONTENT'] },
    { id: '102', name: '둘째', access_token: f.long('page2'), tasks: ['CREATE_CONTENT', 'MANAGE'] },
    { id: '103', name: '보기만', access_token: f.long('page3'), tasks: ['ANALYZE'] },
  ];
  assert.equal(await f.enter('facebook'), 'choose');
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
  // 메타의 '서버 오류, 다시 하세요'(음수 번호)와 읽을 수 없는 답은 거절이 아니다.
  for (const reply of [{ error: { code: -1, error_subcode: 2207001, message: 'Instagram server error. Try again.' } }, { error: { code: -2, error_subcode: 2207003 } }, { body: '<html></html>' }, { body: '' }, { body: 'x', status: 403 }]) {
    const [kind, message] = await why('instagram', { on: media, ...reply });
    assert.deepEqual([kind, /거절|[A-Z]/.test(message)], ['retry', false], message);
  }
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
  await f.paste('instagram', token);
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
  await f.paste('instagram', f.long('pasted'));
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
    client_id: app.client_id, redirect_uri: f.s.oauthIssuer + '/api/social/instagram/callback', response_type: 'code', state, config_id, override_default_response_type: 'true', prompt: 'login',
  }, '권한은 구성이 정한다. 메타 화면이 만들어 주는 로그인 주소에, 계정을 늘 묻게 하는 값만 더한다');
  assert.equal(await f.back('instagram', 'state=' + state + '&code=bad-code'), 'failed');
  await f.connect('instagram', { config_id });
  const view = await f.one('instagram');
  assert.deepEqual([view.connected, view.account, view.expires_at], [true, 'bakery', null]);
  await f.send('instagram', { text: '로그인으로' }, ['https://ieum.example/1.jpg']);
  assert.deepEqual(hostsOf(f), ['https://graph.facebook.com']);
  await f.act({ op: 'client', channel: 'threads', ...app, config_id }, 400);
  const g = fixture(t);
  assert.match((await g.act({ op: 'client', channel: 'instagram', ...app, config_id: 'abc' }, 400)).error, /통합 로그인 화면에서 만든 구성/, '새 앱인데 비우라고만 하면 연결할 수 없다');
  // 페이스북도 구성 ID로 로그인할 수 있다.
  const page = (await g.login('facebook', { config_id })).url.searchParams;
  assert.deepEqual([page.get('config_id'), page.get('prompt')], [config_id, null]);
});

test('인스타그램 새 방식 · 공유한 계정이 여러 개면 고르고, 없으면 연결하지 않는다', async (t) => {
  const f = fixture(t), token = f.long('suat'), second = '17841400000000027';
  f.meta.shared = [];
  assert.match((await f.act({ op: 'paste', channel: 'instagram', token }, 400)).error, /인스타그램 계정이 없습니다/);
  assert.equal((await f.one('instagram')).connected, false);
  assert.equal(await f.enter('instagram', { config_id }), 'nopage');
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
  assert.equal(await f.enter('instagram', { config_id }), 'choose');
  assert.match((await f.act({ op: 'pages', channel: 'threads' }, 409)).error, /^쓰레드를 먼저 연결하세요/);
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
  await f.paste('instagram', 'suat_' + 'x'.repeat(3000));
  assert.equal((await f.one('instagram')).connected, true);
  f.meta.dead.add('suat_' + 'x'.repeat(3000));
  await assert.rejects(f.send('instagram', { text: '글' }, ['https://ieum.example/1.jpg']), (e) => e.why === 'auth');
});

test('인스타그램 새 방식 · 답을 잃어도 두 번 올리지 않고, @가 빠져 돌아온 글도 찾는다', async (t) => {
  const f = fixture(t), image = ['https://ieum.example/1.jpg'], text = '@bakery 오늘의 빵';
  await f.paste('instagram', f.long('suat'));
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

// ── 처음 연결은 늘 확인하고, 정상 연결은 지킨다. ──
const other = { id: '17841400000000055', username: 'event' };

test('게시 계정 · 계정이 하나뿐이어도 처음에는 확인 전이고, 확인하면 연결된다', async (t) => {
  const f = fixture(t);
  const check = async (channel) => {
    const view = await f.one(channel);
    assert.deepEqual([view.connected, view.choose, view.pick, view.account, view.problem], [false, true, true, null, null], channel);
    await assert.rejects(f.s.socialAccount(f.env, 'a', channel), (e) => e.why === 'auth' && { instagram: /^인스타그램에 올릴 계정을/, threads: /^쓰레드에 올릴 계정을/, facebook: /^페이스북에 올릴 페이지를/ }[channel].test(e.message));
    const { pages } = await f.act({ op: 'pages', channel });
    assert.deepEqual(pages, [{ id: accounts[channel], name: channel === 'facebook' ? '동네 빵집' : 'bakery' }]);
    await f.act({ op: 'page', channel, page: '999' }, 400);
    await f.act({ op: 'page', channel }, 400);
    await f.act({ op: 'check', channel }, 409);
    assert.equal((await f.one(channel)).choose, true);
    for (let i = 0; i < 2; i++) {
      const out = (await f.act({ op: 'page', channel, page: pages[0].id })).channels.find((x) => x.channel === channel);
      assert.deepEqual([out.connected, out.choose, out.account], [true, false, pages[0].name], '두 번 눌러도 괜찮다');
    }
    assert.equal((await f.s.socialAccount(f.env, 'a', channel)).id, accounts[channel]);
  };
  for (const channel of channels) {
    assert.equal(await f.enter(channel), 'choose');
    await check(channel);
    // 같은 계정으로 다시 로그인하면 묻지 않는다.
    const { url } = await f.act({ op: 'start', channel });
    assert.equal(await f.back(channel, 'state=' + new URL(url).searchParams.get('state') + '&code=good-code'), 'connected');
    // 해제하고 다시 연결하면 다시 묻는다.
    await f.act({ op: 'off', channel });
    assert.equal(await f.enter(channel), 'choose');
  }
  // 붙여 넣기도 같다(새 방식 인스타그램, 쓰레드).
  const g = fixture(t);
  for (const [channel, token] of [['instagram', 'suat'], ['threads', 'pasted']]) {
    await g.act({ op: 'paste', channel, token: g.long(token) });
    assert.deepEqual([(await g.one(channel)).connected, (await g.one(channel)).choose], [false, true]);
    await g.confirm(channel);
    assert.equal((await g.one(channel)).connected, true);
  }
  // 확정한 뒤 고를 것이 없는 연결(쓰레드)은 목록을 주지 않는다.
  assert.match((await g.act({ op: 'pages', channel: 'threads' }, 409)).error, /하나뿐입니다/);
  await g.act({ op: 'page', channel: 'threads', page: '999' }, 409);
});

test('게시 계정 · 정상 연결에 다른 계정이 오면 거절하고 DB 줄이 그대로다', async (t) => {
  const f = fixture(t), token = f.long('suat');
  await f.connect('instagram', { config_id });
  const was = f.raw('instagram');
  f.meta.shared = [other];
  const why = (await f.act({ op: 'paste', channel: 'instagram', token }, 409)).error;
  assert.match(why, /지금은 @bakery에 연결돼 있습니다[\s\S]*‘연결 해제’를 먼저/);
  assert.deepEqual(f.raw('instagram'), was);
  const again = async (channel) => f.back(channel, 'state=' + new URL((await f.act({ op: 'start', channel })).url).searchParams.get('state') + '&code=good-code');
  assert.equal(await again('instagram'), 'other');
  assert.deepEqual(f.raw('instagram'), was, '로그인 표시까지 지워진다');
  // 여러 개가 와도 쓰던 계정이 없으면 같다. 있으면 이어서 쓴다.
  f.meta.shared = [other, { id: '17841400000000066', username: 'third' }];
  await f.act({ op: 'paste', channel: 'instagram', token }, 409);
  assert.deepEqual(f.raw('instagram'), was);
  f.meta.shared.push({ id: accounts.instagram, username: 'bakery' });
  await f.act({ op: 'paste', channel: 'instagram', token });
  assert.deepEqual([(await f.one('instagram')).connected, (await f.one('instagram')).account], [true, 'bakery']);
  // 페이스북은 이름이 같아도 번호가 다르면 다른 페이지다.
  await f.connect('facebook');
  const page = f.raw('facebook');
  f.meta.pages = [{ id: '102', name: '동네 빵집', access_token: f.long('page2'), tasks: ['CREATE_CONTENT'] }];
  assert.equal(await again('facebook'), 'other');
  assert.deepEqual(f.raw('facebook'), page);
});

test('게시 계정 · 메타에 묻는 사이 연결이 확정되면, 늦게 온 다른 계정이 덮어쓰지 않는다', async (t) => {
  const f = fixture(t), token = f.long('suat');
  await f.act({ op: 'paste', channel: 'instagram', token });
  const page = async () => { await f.act({ op: 'page', channel: 'instagram', page: accounts.instagram }); };
  // 확인 전에 다른 계정의 토큰을 넣었고, 메타가 답하기 전에 먼저 것이 확정됐다.
  f.between(/assigned_instagram_accounts/, async () => { await page(); f.meta.shared = [other]; });
  assert.match((await f.act({ op: 'paste', channel: 'instagram', token }, 409)).error, /그사이 연결이 바뀌었습니다/);
  assert.deepEqual([(await f.one('instagram')).connected, (await f.one('instagram')).account], [true, 'bakery']);
  // 토큰을 넣고 기다리는 사이 연결을 해제했으면 되살리지 않는다.
  f.sql.exec("UPDATE ieum_social SET problem='끊김'");
  f.meta.shared = [{ id: accounts.instagram, username: 'bakery' }];
  f.between(/assigned_instagram_accounts/, () => f.act({ op: 'off', channel: 'instagram' }));
  assert.match((await f.act({ op: 'paste', channel: 'instagram', token }, 409)).error, /그사이 연결이 바뀌었습니다/);
  assert.equal((await f.one('instagram')).connected, false);
  // 확인하는 사이 열쇠가 바뀌면 화면에서 본 계정으로 확정하지 않는다.
  const g = fixture(t);
  await g.act({ op: 'paste', channel: 'threads', token: g.long('pasted') });
  const { prepare } = g.env.DB;
  let once = true;
  g.env.DB.prepare = (s) => {
    if (once && /^UPDATE ieum_social SET problem=CASE/.test(s)) { once = false; g.sql.exec("UPDATE ieum_social SET token_box='new'"); }
    return prepare(s);
  };
  assert.match((await g.act({ op: 'page', channel: 'threads', page: accounts.threads }, 409)).error, /그사이 연결이 바뀌었습니다/);
  assert.equal(g.raw('threads').account_id, null);
});

test('게시 계정 · 끊긴 연결에 다른 계정이 오면 확인 전이 되고, 같은 계정이면 묻지 않고 이어진다', async (t) => {
  const f = fixture(t), token = f.long('suat');
  const cut = () => f.sql.exec("UPDATE ieum_social SET problem='끊김'");
  await f.paste('instagram', token);
  cut();
  await f.act({ op: 'paste', channel: 'instagram', token });
  assert.deepEqual([(await f.one('instagram')).connected, (await f.one('instagram')).problem], [true, null]);
  cut();
  f.meta.shared = [other];
  await f.act({ op: 'paste', channel: 'instagram', token });
  assert.deepEqual([(await f.one('instagram')).choose, (await f.one('instagram')).account, (await f.one('instagram')).problem], [true, null, null]);
  await f.confirm('instagram');
  assert.equal((await f.one('instagram')).account, 'event');
});

test('게시 계정 · 이미 연결해 둔 예전 모양의 줄은 그대로 쓴다', async (t) => {
  const f = fixture(t), now = Math.floor(Date.now() / 1000);
  // 1.32.1까지 저장한 모양: { token } · { token, pages } · { pages }
  const save = async (channel, box, name, expires) => {
    const lock = (purpose, value) => f.s.driveBox(f.s.socialEnv(f.env, channel), 'a', purpose, JSON.stringify(value));
    f.sql.prepare('INSERT OR REPLACE INTO ieum_social(owner,channel,client_box,token_box,account_id,account_name,connected_at,refreshed_at,expires_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run('a', channel, await lock('client', [app.client_id, app.client_secret, null]), await lock('token', box), accounts[channel], name, now, expires && now, expires);
  };
  const month = now + 50 * 86400, old = f.long('pasted'), image = ['https://ieum.example/1.jpg'];
  await save('threads', { token: old }, 'bakery', month);
  await save('instagram', { token: old }, 'bakery', month);
  await save('facebook', { pages: [{ id: accounts.facebook, name: '동네 빵집', token: f.long('page') }] }, '동네 빵집', null);
  const all = () => Object.fromEntries(channels.map((c) => [c, f.raw(c)])), was = all();
  for (const channel of channels) {
    const view = await f.one(channel);
    assert.deepEqual([view.connected, view.choose, view.pick, view.problem], [true, false, channel === 'facebook', null], channel);
    assert.equal((await f.act({ op: 'check', channel })).why, null, channel);
    assert.ok((await f.send(channel, { text: '글' }, image)).result.remote_id);
  }
  await f.act({ op: 'pages', channel: 'instagram' }, 409);
  await f.act({ op: 'pages', channel: 'threads' }, 409);
  assert.equal((await f.act({ op: 'pages', channel: 'facebook' })).pages.length, 1);
  assert.deepEqual(all(), was, '보고 올리는 것만으로는 줄이 바뀌지 않는다');
  await f.s.socialRefresh(f.env, was.threads);
  assert.notEqual((await f.s.socialAccount(f.env, 'a', 'threads')).token, old);
  // 새 방식 인스타그램
  await save('instagram', { token: f.long('suat'), pages: [{ id: accounts.instagram, name: 'bakery' }] }, 'bakery', null);
  assert.deepEqual([(await f.one('instagram')).connected, (await f.one('instagram')).pick], [true, true]);
  assert.equal((await f.act({ op: 'check', channel: 'instagram' })).why, null);
  assert.equal((await f.s.socialAccount(f.env, 'a', 'instagram')).kind.graph, 'https://graph.facebook.com');
  await f.act({ op: 'paste', channel: 'instagram', token: f.long('suat') });
  assert.equal((await f.one('instagram')).connected, true, '같은 계정이면 묻지 않는다');
});

test('게시 계정 · 쓰레드는 확인 전에 열쇠를 늘려도 확인할 계정이 남는다', async (t) => {
  const f = fixture(t);
  await f.act({ op: 'paste', channel: 'threads', token: f.long('pasted') });
  const was = f.raw('threads');
  await f.s.socialRefresh(f.env, was);
  assert.notEqual(f.raw('threads').token_box, was.token_box);
  assert.deepEqual((await f.act({ op: 'pages', channel: 'threads' })).pages, [{ id: accounts.threads, name: 'bakery' }]);
  await f.confirm('threads');
  assert.match((await f.s.socialAccount(f.env, 'a', 'threads')).token, /^long/);
});

test('올릴 준비 확인 · 점검은 글을 올리지 않는다', async (t) => {
  const f = fixture(t), on = /publishing_limit|debug_token/;
  for (const c of channels) await f.connect(c);
  const was = channels.map(f.raw), from = f.meta.requests.length;
  const why = async (channel, fail) => {
    if (fail) f.meta.fail.push({ on, ...fail });
    const { ok, why, left, channels: list } = await f.act({ op: 'check', channel });
    assert.deepEqual([ok, list.length], [true, 4]);
    return [why, left];
  };
  assert.deepEqual([await why('instagram'), await why('threads'), await why('facebook')], [[null, 48], [null, 48], [null, null]]);
  for (const channel of ['instagram', 'threads']) {
    assert.deepEqual(await why(channel, { error: { code: 10, message: 'no permission ' + f.long('long1') } }), ['write', null]);
    for (const fail of [{ error: { code: 1 }, status: 500 }, { error: { code: 4 } }, { error: { code: 100 } }, { network: true }, { empty: true }])
      assert.deepEqual(await why(channel, fail), ['busy', null], channel + JSON.stringify(fail));
  }
  f.meta.limit = { quota_usage: 50, config: { quota_total: 50 } };
  assert.deepEqual(await why('threads'), ['full', 0]);
  f.meta.limit = { quota_usage: 3 };
  assert.deepEqual(await why('threads'), [null, null], '한도를 모르면 숫자를 말하지 않는다');
  f.meta.limit = null;
  assert.deepEqual(await why('threads'), ['busy', null]);
  f.meta.scopes = ['pages_show_list'];
  assert.deepEqual(await why('facebook'), ['write', null]);
  f.meta.scopes = undefined;
  assert.deepEqual(await why('facebook'), ['busy', null]);
  assert.deepEqual(channels.map(f.raw), was, '아직 끊긴 것이 아니므로 줄은 그대로다');
  // 끊긴 것이 분명하면 화면에 알린다.
  assert.deepEqual(await why('instagram', { error: { code: 190, message: 'expired ' + f.long('long1') } }), ['link', null]);
  assert.match((await f.one('instagram')).problem, /다시 연결하세요/);
  f.meta.valid = false;
  assert.deepEqual(await why('facebook'), ['link', null]);
  assert.ok((await f.one('facebook')).problem);
  assert.equal((await f.one('threads')).problem, null);
  assert.ok(f.meta.requests.slice(from).every((r) => r.method === 'GET'), '보내는 요청이 하나도 없다');
  assert.equal(f.meta.posts.length, 0);
  // 연결하지 않은 곳은 점검하지 않는다.
  await f.act({ op: 'off', channel: 'threads' });
  await f.act({ op: 'check', channel: 'threads' }, 409);
});

test('올릴 준비 확인 · 페이스북 점검에서 앱 비밀이 틀려도 연결을 끊지 않는다', async (t) => {
  const f = fixture(t);
  await f.connect('facebook');
  const was = f.raw('facebook');
  f.meta.fail.push({ on: /debug_token/, error: { code: 190, message: 'Invalid OAuth access token ' + app.client_id + '|' + app.client_secret } });
  assert.equal((await f.act({ op: 'check', channel: 'facebook' })).why, 'busy');
  assert.deepEqual(f.raw('facebook'), was);
  // 점검하는 사이 다른 페이지로 바꾸면 그 페이지에 끊김을 적지 않는다.
  f.meta.pages.push({ id: '102', name: '둘째', access_token: f.long('page2'), tasks: ['CREATE_CONTENT'] });
  assert.equal(await f.back('facebook', 'state=' + new URL((await f.act({ op: 'start', channel: 'facebook' })).url).searchParams.get('state') + '&code=good-code'), 'connected');
  f.meta.valid = false;
  f.between(/debug_token/, () => f.act({ op: 'page', channel: 'facebook', page: '102' }));
  await f.act({ op: 'check', channel: 'facebook' });
  assert.deepEqual([(await f.one('facebook')).account, (await f.one('facebook')).problem], ['둘째', null]);
});

test('게시 계정 · 앱 번호와 비밀의 짝이 틀리면 저장하지 않고, 메타가 답하지 않으면 저장한다', async (t) => {
  const f = fixture(t), wrong = { ...app, client_secret: '0'.repeat(32) };
  const refuse = async (channel, extra) => (await f.act({ op: 'client', channel, ...wrong, ...extra }, 400)).error;
  assert.match(await refuse('threads'), /Threads 앱 ID와 시크릿 코드가 서로 맞지 않습니다/);
  assert.match(await refuse('facebook'), /앱 ID와 앱 시크릿 코드가 서로 맞지 않습니다/);
  assert.match(await refuse('instagram', { config_id }), /앱 ID와 앱 시크릿 코드가 서로 맞지 않습니다/);
  assert.doesNotMatch(await refuse('threads') + await refuse('facebook'), /0{32}/);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_social').get().n, 0);
  // 맞는 앱을 저장한 뒤 틀린 값을 넣어도 앞의 것이 남는다.
  await f.act({ op: 'client', channel: 'threads', ...app });
  const was = f.raw('threads');
  await refuse('threads');
  assert.deepEqual(f.raw('threads'), was);
  // 메타가 잠깐 답하지 못하면 막지 않는다. 짝이 틀렸으면 로그인에서 드러난다.
  for (const fail of [{ network: true }, { error: { code: 2 }, status: 500 }, { error: { code: 2 } }, { error: { code: -1 } }, { error: { code: 1, is_transient: true } }, { error: { code: 4 } }]) {
    f.meta.fail.push({ on: /oauth\/access_token/, ...fail });
    await f.act({ op: 'client', channel: 'threads', ...wrong });
    assert.equal(f.meta.fail.length, 0);
  }
  // 예전 인스타그램 앱은 확인하는 방법이 없어 묻지 않는다.
  const from = f.meta.requests.length;
  await f.act({ op: 'client', channel: 'instagram', ...wrong });
  assert.equal(f.meta.requests.length, from);
});

test('게시 계정 · 토큰만으로 연결한 쓰레드는 앱을 저장하고 로그인할 수 있고, 저장한 앱은 덮지 않는다', async (t) => {
  const f = fixture(t);
  await f.paste('threads', f.long('pasted'));
  // 권한이 빠진 토큰이면 정상 연결이어도 앱을 넣고 로그인해야 한다. 덮을 앱이 없으니 막지 않는다.
  await f.act({ op: 'client', channel: 'threads', ...app });
  assert.deepEqual([(await f.one('threads')).connected, (await f.one('threads')).account], [true, 'bakery']);
  const was = f.raw('threads');
  assert.match((await f.act({ op: 'client', channel: 'threads', ...app }, 409)).error, /이미 연결되어 있습니다/);
  assert.deepEqual(f.raw('threads'), was);
  f.sql.exec("UPDATE ieum_social SET problem='끊김',client_box=NULL");
  const { state } = await f.login('threads');
  assert.deepEqual([(await f.one('threads')).account, (await f.one('threads')).problem], ['bakery', '끊김']);
  assert.equal(await f.back('threads', 'state=' + state + '&code=good-code'), 'connected');
  assert.equal((await f.one('threads')).problem, null);
  // 확인 전에도 앱을 다시 넣을 수 있다.
  await f.act({ op: 'off', channel: 'threads', forget: true });
  await f.act({ op: 'paste', channel: 'threads', token: f.long('pasted') });
  await f.act({ op: 'client', channel: 'threads', ...app });
  assert.equal((await f.one('threads')).choose, true);
});

test('게시 계정 · op app은 번호만 준다', async (t) => {
  const f = fixture(t), ask = () => f.act({ op: 'app', channel: 'threads' });
  assert.deepEqual(await ask(), { ok: true, app: null, apps: [] });
  // 쓰레드와 예전 인스타그램의 번호는 메타 앱 번호가 아니다.
  await f.act({ op: 'client', channel: 'threads', ...app });
  await f.act({ op: 'client', channel: 'instagram', ...app });
  assert.deepEqual(await ask(), { ok: true, app: null, apps: [] });
  await f.act({ op: 'client', channel: 'instagram', ...app, config_id });
  assert.deepEqual(await ask(), { ok: true, app: app.client_id, apps: [app.client_id] });
  await f.act({ op: 'client', channel: 'facebook', ...app });
  assert.deepEqual(await ask(), { ok: true, app: app.client_id, apps: [app.client_id] });
  assert.deepEqual(await f.act({ op: 'app', channel: 'threads' }, 200, 'b'), { ok: true, app: null, apps: [] }, '다른 사람의 것은 모른다');
  // 저장한 것을 열 수 없으면 모른다고 한다.
  f.sql.exec("UPDATE ieum_social SET client_box='x'");
  assert.deepEqual(await ask(), { ok: true, app: null, apps: [] });
  await f.act({ op: 'app' }, 400);
});

test('게시 계정 · 통합 로그인에만 prompt=login을 붙이고, 늦은 로그인은 late, 재사용은 failed', async (t) => {
  const f = fixture(t);
  assert.equal((await f.login('instagram', { config_id })).url.searchParams.get('prompt'), 'login');
  for (const c of channels) assert.equal((await f.login(c)).url.searchParams.get('prompt'), null, c);
  // 인스타그램 로그인에는 메타가 정한 값이 따로 있다. 켜져 있는 계정으로 넘어가지 않고 로그인 화면부터 보인다.
  // 쓰레드에는 이런 값이 없어(메타 문서) 붙이지 않는다. 계정은 화면 안내로 고른다.
  for (const c of channels) assert.equal((await f.login(c)).url.searchParams.get('force_reauth'), c === 'instagram' ? 'true' : null, c);
  assert.equal((await f.login('instagram', { config_id })).url.searchParams.get('force_reauth'), null);
  for (const c of channels) {
    const { state } = await f.login(c), query = 'state=' + state + '&code=good-code';
    f.sql.prepare('UPDATE ieum_social SET state_until=1 WHERE channel=?').run(c);
    assert.equal(await f.back(c, query), 'late');
    assert.equal(await f.back(c, query, 'b'), 'failed');
    assert.equal(await f.back(c, 'state=' + 'a'.repeat(80) + '&code=good-code'), 'failed');
    const next = 'state=' + (await f.login(c)).state + '&code=good-code';
    assert.equal(await f.back(c, query), 'failed', '새로 누른 뒤의 옛 로그인');
    assert.equal(await f.back(c, next), 'choose');
    assert.equal(await f.back(c, next), 'failed', '재사용');
  }
});

test('게시 계정 · 메타가 돌려준 말에 열쇠나 앱 비밀이 섞여도 화면에 내보내지 않는다', async (t) => {
  const f = fixture(t), part = 'x'.repeat(39) + '.' + 'x'.repeat(39);
  f.meta.fail.push({ on: /\/me$/, error: { code: 100, error_user_msg: '확인하세요 ' + app.client_id + '|' + app.client_secret + ' ' + part } });
  const why = (await f.act({ op: 'paste', channel: 'threads', token: f.long('pasted') }, 502)).error;
  assert.match(why, /확인하세요 … …$/);
});

test('인스타그램 로그인 · 처음부터 게시까지 되고, 끊기면 저장한 앱으로 로그인만 다시 하면 묻지 않고 이어진다', async (t) => {
  const f = fixture(t);
  assert.equal((await f.one('instagram')).login, false);
  await f.connect('instagram', { config_id });
  const on = await f.one('instagram');
  assert.deepEqual([on.connected, on.login, on.account, on.expires_at], [true, true, 'bakery', null]);
  assert.equal((await f.act({ op: 'check', channel: 'instagram' })).why, null);
  assert.ok((await f.send('instagram', { text: '로그인으로' }, ['https://ieum.example/1.jpg'])).result.remote_id);
  f.sql.exec("UPDATE ieum_social SET problem='끊김'");
  // 앱을 다시 넣지 않는다. 로그인 한 번이면 같은 계정으로 이어진다.
  const state = new URL((await f.act({ op: 'start', channel: 'instagram' })).url).searchParams.get('state');
  assert.equal(await f.back('instagram', 'state=' + state + '&code=good-code'), 'connected');
  assert.deepEqual([(await f.one('instagram')).problem, (await f.one('instagram')).account], [null, 'bakery']);
  // 구성이 없는 예전 앱은 이 단추로 로그인할 수 없다.
  await f.act({ op: 'off', channel: 'instagram', forget: true });
  await f.act({ op: 'client', channel: 'instagram', ...app });
  assert.deepEqual([(await f.one('instagram')).client, (await f.one('instagram')).login], [true, false]);
});

test('인스타그램 로그인 · 같은 메타 앱의 시크릿이 이음에 있으면 구성 번호만 받는다', async (t) => {
  const f = fixture(t), only = { op: 'client', channel: 'instagram', client_id: app.client_id, config_id };
  assert.match((await f.act(only, 400)).error, /시크릿 코드 32자리/, '없으면 받아야 한다');
  // 쓰레드 앱의 시크릿은 다른 값이라 쓰지 않는다.
  await f.act({ op: 'client', channel: 'threads', ...app });
  await f.act(only, 400);
  await f.act({ op: 'client', channel: 'facebook', ...app });
  await f.act({ ...only, client_id: '999999999999999' }, 400);
  await f.act(only, 400, 'b');
  await f.act({ op: 'client', channel: 'instagram', client_id: app.client_id }, 400);
  await f.act({ op: 'client', channel: 'threads', client_id: app.client_id }, 400);
  assert.equal(f.sql.prepare("SELECT count(*) AS n FROM ieum_social WHERE channel='instagram' OR owner='b'").get().n, 0, '거절하면 아무것도 저장하지 않는다');
  await f.act(only);
  assert.doesNotMatch(JSON.stringify(f.raw('instagram')), /abcdef0123456789/, '암호문으로만 둔다');
  const state = new URL((await f.act({ op: 'start', channel: 'instagram' })).url).searchParams.get('state');
  assert.equal(await f.back('instagram', 'state=' + state + '&code=good-code'), 'choose');
  // 반대로 인스타그램에 먼저 넣었으면 페이스북에서도 다시 묻지 않는다.
  await f.act({ op: 'off', channel: 'facebook', forget: true });
  await f.act({ op: 'client', channel: 'facebook', client_id: app.client_id });
  assert.equal(await f.back('facebook', 'state=' + new URL((await f.act({ op: 'start', channel: 'facebook' })).url).searchParams.get('state') + '&code=good-code'), 'choose');
  // 예전 인스타그램 앱의 시크릿은 메타 앱의 것이 아니다.
  const old = fixture(t);
  await old.act({ op: 'client', channel: 'instagram', ...app });
  await old.act({ op: 'client', channel: 'facebook', client_id: app.client_id }, 400);
});

test('인스타그램 로그인 · 저장된 시크릿이 메타에서 바뀌었으면 새로 넣으라고 한다', async (t) => {
  const f = fixture(t);
  f.meta.fail.push({ on: /oauth\/access_token/, network: true }); // 메타가 답하지 않아 틀린 값이 저장된 때
  await f.act({ op: 'client', channel: 'facebook', ...app, client_secret: '0'.repeat(32) });
  const why = (await f.act({ op: 'client', channel: 'instagram', client_id: app.client_id, config_id }, 400)).error;
  assert.match(why, /이음에 있던 앱 시크릿 코드가 맞지 않습니다/);
  assert.doesNotMatch(why, /0{32}/);
  await f.act({ op: 'client', channel: 'instagram', ...app, config_id });
});

test('인스타그램 로그인 · 연결된 채로 구성만 새로 만들어 바꿀 수 있고, 다른 앱으로는 못 바꾼다', async (t) => {
  const f = fixture(t), next = '1111222233334444';
  await f.connect('instagram', { config_id });
  const was = f.raw('instagram');
  await f.act({ op: 'client', channel: 'instagram', client_id: '999999999999999', client_secret: app.client_secret }, 409);
  assert.deepEqual(f.raw('instagram'), was);
  await f.act({ op: 'client', channel: 'instagram', client_id: app.client_id, config_id: next });
  assert.equal(f.raw('instagram').token_box, was.token_box, '올리는 데 쓰는 열쇠는 그대로다');
  const url = new URL((await f.act({ op: 'start', channel: 'instagram' })).url);
  assert.equal(url.searchParams.get('config_id'), next);
  assert.equal(await f.back('instagram', 'state=' + url.searchParams.get('state') + '&code=good-code'), 'connected');
});

test('인스타그램 로그인 · 토큰으로 연결해 둔 계정은 업데이트 뒤에도 그대로 올리고, 로그인으로 바꿔도 같은 계정이면 묻지 않는다', async (t) => {
  const f = fixture(t);
  await f.paste('instagram', f.long('suat'));
  const was = f.raw('instagram'), view = await f.one('instagram');
  assert.deepEqual([view.connected, view.problem, view.choose, view.client, view.login], [true, null, false, false, false]);
  assert.equal((await f.act({ op: 'check', channel: 'instagram' })).why, null);
  assert.ok((await f.send('instagram', { text: '그대로' }, ['https://ieum.example/1.jpg'])).result.remote_id);
  assert.deepEqual(f.raw('instagram'), was, '저장한 줄이 바뀌지 않는다');
  await f.act({ op: 'client', channel: 'instagram', ...app, config_id });
  assert.deepEqual([(await f.one('instagram')).connected, f.raw('instagram').token_box], [true, was.token_box]);
  const state = new URL((await f.act({ op: 'start', channel: 'instagram' })).url).searchParams.get('state');
  assert.equal(await f.back('instagram', 'state=' + state + '&code=good-code'), 'connected');
});
