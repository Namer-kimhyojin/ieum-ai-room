// 시험용 가짜 메타 서버(인스타그램·쓰레드·페이스북). 실제 메타와 같은 주소·칸·답 모양만 흉내 내고, 밖으로는 아무것도 보내지 않는다.
import assert from 'node:assert/strict';

const long = (name) => name + '_' + 'x'.repeat(48);
export const app = { client_id: '1234567890123456', client_secret: 'abcdef0123456789abcdef0123456789' };
// 자바스크립트 숫자로 읽으면 끝자리가 바뀌는 번호
export const accounts = { instagram: '17841400000000019', threads: '24000000000000017', facebook: '100000000000001' };
// 새 메타 앱(통합 로그인)의 구성 번호. 이 방식의 인스타그램 열쇠는 'suat'로 시작하고 graph.facebook.com에서만 통한다.
export const config_id = '9876543210987654';
const hosts = {
  'https://api.instagram.com': 'instagram', 'https://graph.instagram.com': 'instagram',
  'https://graph.threads.com': 'threads', 'https://graph.facebook.com': 'facebook',
};
export function metaServer() {
  let serial = 18000000000000100n;
  const id = () => String(++serial);
  const state = {
    requests: [], // { host, channel, method, path, params }
    shared: [{ id: accounts.instagram, username: 'bakery' }], // 새 방식에서 앱에 공유한 인스타그램 계정
    boxes: new Map(), // 준비 상자
    posts: [], // 실제로 올라간 글 { channel, id, text, images, ai }
    photos: new Map(),
    status: 'FINISHED', // 새 준비 상자의 상태
    pages: [{ id: accounts.facebook, name: '동네 빵집', access_token: long('page'), tasks: ['CREATE_CONTENT'] }],
    dead: new Set(), // 만료된 열쇠
    limit: { quota_usage: 2, config: { quota_total: 50, quota_duration: 86400 } }, // 오늘 올린 수와 한도
    scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts'], // debug_token이 알려 주는 권한
    valid: true, // debug_token의 is_valid
    fail: [], // { on: /media_publish/, status, error, lost: true면 처리하고 답만 잃음(error가 있으면 그 오류로, body가 있으면 그 본문으로 답함) }
    serial: 0,
    fetchImage: null, // 메타가 그림 주소를 여는 시늉(콘텐츠 시험에서 이음 주소를 실제로 연다)
  };
  // 메타는 번호를 따옴표 없이 주기도 한다.
  const reply = (data, status = 200) =>
    new Response(JSON.stringify(data).replace(/"(\d{16,})"/g, '$1'), { status, headers: { 'Content-Type': 'application/json' } });
  const refuse = (error, status = 400) => reply({ error }, status);
  const handle = async (channel, method, path, p, host) => {
    const token = p.access_token, unified = channel === 'instagram' && host === 'https://graph.facebook.com';
    const me = (unified && state.shared.find((x) => path.includes('/' + x.id + '/'))?.id) || accounts[channel];
    // 열쇠는 발급한 서버에서만 통한다.
    if (token && /^suat/.test(token) !== unified && channel !== 'threads') return refuse({ code: 190, type: 'OAuthException', message: 'Invalid OAuth access token - Cannot parse access token' });
    if (channel === 'facebook' && /^(long|pasted)/.test(token || '')) return refuse({ code: 190, type: 'OAuthException', message: 'Invalid OAuth access token - Cannot parse access token' });
    // 앱 번호와 비밀의 짝 확인. 틀리면 메타가 이유에 비밀을 되돌려 적는다고 보고, 그것이 새지 않는지 본다.
    if (p.grant_type === 'client_credentials') {
      assert.deepEqual([method, path, channel], ['GET', channel === 'threads' ? '/oauth/access_token' : '/v27.0/oauth/access_token', channel === 'threads' ? 'threads' : 'facebook']);
      if (p.client_id !== app.client_id || p.client_secret !== app.client_secret) return refuse({ code: 1, type: 'OAuthException', message: 'Error validating client secret. ' + p.client_id + '|' + p.client_secret });
      return reply({ access_token: p.client_id + '|' + long('app'), token_type: 'bearer' });
    }
    if (channel !== 'facebook' && path === '/oauth/access_token') {
      assert.deepEqual([method, p.client_id, p.client_secret, p.grant_type], ['POST', app.client_id, app.client_secret, 'authorization_code']);
      assert.match(p.redirect_uri, new RegExp('/api/social/' + channel + '/callback$'));
      if (p.code !== 'good-code') return refuse({ message: 'Invalid code', code: 100 });
      return reply({ access_token: long('short'), user_id: me });
    }
    if (path === '/access_token') {
      assert.deepEqual([method, p.grant_type, p.client_secret, token], ['GET', channel === 'threads' ? 'th_exchange_token' : 'ig_exchange_token', app.client_secret, long('short')]);
      return reply({ access_token: long('long' + ++state.serial), token_type: 'bearer', expires_in: 5184000 });
    }
    if (path === '/refresh_access_token') {
      assert.equal(p.grant_type, channel === 'threads' ? 'th_refresh_token' : 'ig_refresh_token');
      if (state.dead.has(token)) return refuse({ code: 190, message: 'expired' });
      return reply({ access_token: long('long' + ++state.serial), token_type: 'bearer', expires_in: 5184000 });
    }
    const [, version, rest] = path.match(/^\/(v[\d.]+)\/(.+)$/) || assert.fail('unknown path ' + path);
    assert.equal(version, channel === 'threads' ? 'v1.0' : 'v27.0');
    if (unified && rest === 'oauth/access_token') {
      assert.deepEqual([method, p.client_id, p.client_secret, p.grant_type], ['GET', app.client_id, app.client_secret, undefined]);
      assert.match(p.redirect_uri, /\/api\/social\/instagram\/callback$/);
      if (p.code !== 'good-code') return refuse({ message: 'Invalid code', code: 100 });
      return reply({ access_token: long('suat'), token_type: 'bearer' });
    }
    if (channel === 'facebook' && rest === 'oauth/access_token') {
      assert.deepEqual([method, p.client_id, p.client_secret], ['GET', app.client_id, app.client_secret]);
      if (p.grant_type === 'fb_exchange_token') return reply({ access_token: long('user-long') });
      if (p.code !== 'good-code') return refuse({ message: 'Invalid code', code: 100 });
      return reply({ access_token: long('user-short') });
    }
    assert.ok(token, '열쇠 없이 부르지 않는다: ' + path);
    if (state.dead.has(token)) return refuse({ code: 190, type: 'OAuthException', message: 'Session has expired ' + token });
    if (channel === 'facebook' && rest === 'debug_token') {
      assert.equal(method, 'GET');
      if (token !== app.client_id + '|' + app.client_secret) return refuse({ code: 190, type: 'OAuthException', message: 'Invalid OAuth access token ' + token });
      return reply({ data: { is_valid: state.valid && !state.dead.has(p.input_token), scopes: state.scopes } });
    }
    if (rest === me + (channel === 'threads' ? '/threads_publishing_limit' : '/content_publishing_limit') && channel !== 'facebook') {
      assert.deepEqual([method, p.fields], ['GET', 'quota_usage,config']);
      return reply({ data: state.limit ? [state.limit] : [] });
    }
    if (rest === 'me/accounts') return reply({ data: state.pages });
    if (rest === 'me/assigned_instagram_accounts') {
      if (!unified) return refuse({ code: 100, message: '(#100) Tried accessing nonexisting field (assigned_instagram_accounts) on node type (User)' });
      assert.equal(p.fields, 'id,username');
      return reply({ data: state.shared });
    }
    assert.ok(!unified || !/^me\b/.test(rest), '새 방식의 열쇠로 me를 부르면 인스타그램 계정이 아니다');
    if (rest === 'me') {
      if (!/^(long|pasted)/.test(token)) return refuse({ code: 190, message: 'bad' });
      return reply(channel === 'threads' ? { id: me, username: 'bakery' } : { data: [{ user_id: me, username: 'bakery' }] });
    }
    if (channel === 'instagram' ? rest === me + '/media' : rest === me + '/threads') {
      if (method === 'GET') return reply({ data: state.posts.filter((x) => x.channel === channel).reverse().map((x) => ({ id: x.id, caption: x.text, permalink: 'https://www.instagram.com/p/' + x.id + '/' })) });
      if (p.image_url && state.fetchImage) await state.fetchImage(p.image_url);
      const box = id();
      state.boxes.set(box, { channel, params: p, status: state.status });
      return reply({ id: box });
    }
    if (rest === me + '/media_publish' || rest === me + '/threads_publish') {
      const box = state.boxes.get(p.creation_id);
      assert.equal(method, 'POST');
      if (box.post) return channel === 'threads' ? reply({ id: box.post }) : refuse({ code: -1, message: 'already published' }, 400);
      if (box.status !== 'FINISHED') return refuse({ code: 9007, error_subcode: 2207027, message: 'not ready' });
      const children = (box.params.children || '').split(',').filter(Boolean).map((x) => state.boxes.get(x).params);
      const made = id();
      Object.assign(box, { status: 'PUBLISHED', post: made });
      state.posts.push({ channel, account: me, id: made, text: box.params.caption ?? box.params.text ?? '', images: (children.length ? children : box.params.image_url ? [box.params] : []).map((x) => x.image_url),
        ai: (box.params.is_ai_generated ?? box.params.is_made_with_ai) === 'true' });
      return reply({ id: made });
    }
    if (channel === 'facebook') {
      if (rest === me + '/photos') {
        assert.equal(p.published, 'false');
        const photo = id();
        state.photos.set(photo, Buffer.from(await p.source.arrayBuffer()));
        return reply({ id: photo });
      }
      if (rest === me + '/feed') {
        const images = Object.keys(p).filter((k) => k.startsWith('attached_media[')).map((k) => JSON.parse(p[k]).media_fbid);
        for (const x of images) assert.ok(state.photos.has(x));
        const made = me + '_' + id();
        state.posts.push({ channel, id: made, text: p.message ?? '', images, ai: false, created: new Date().toISOString() });
        return reply({ id: made });
      }
      if (rest === me + '/published_posts')
        return reply({ data: state.posts.filter((x) => x.channel === channel).map((x) => ({ id: x.id, message: x.text, created_time: x.created })) });
      const post = state.posts.find((x) => x.id === rest);
      assert.ok(post, 'unknown ' + rest);
      if (method === 'POST') { post.ai = p.is_ai_generated === 'true'; return reply({ success: true }); }
      return reply({ reactions: { summary: { total_count: 5 } }, comments: { summary: { total_count: 2 } } });
    }
    if (rest.endsWith('/insights')) return reply({ data: [{ name: 'views', values: [{ value: 120 }] }, { name: 'likes', values: [{ value: 7 }] }, { name: 'replies', values: [{ value: 1 }] }] });
    const box = state.boxes.get(rest);
    if (box) return reply(channel === 'threads' ? { id: rest, status: box.status, error_message: box.error } : { id: rest, status_code: box.status, status: box.error ?? box.status });
    const post = state.posts.find((x) => x.id === rest);
    assert.ok(post, 'unknown ' + rest);
    if (p.fields === 'permalink') return reply({ permalink: 'https://www.' + (channel === 'threads' ? 'threads.com/@bakery/post/' : 'instagram.com/p/') + rest + '/' });
    return reply({ like_count: 12, comments_count: 3 });
  };
  const fetch = async (address, opts = {}) => {
    const url = new URL(address), method = opts.method || 'GET';
    assert.ok(hosts[url.origin], '정해 둔 메타 주소가 아닙니다: ' + url.origin);
    assert.equal(opts.redirect, 'manual');
    assert.ok(opts.signal, '기다리는 시간에 끝이 있어야 한다');
    const params = Object.fromEntries(method === 'GET' ? url.searchParams : opts.body);
    if (method !== 'GET') assert.equal(url.search, '', '보내는 요청의 주소에는 열쇠를 적지 않는다');
    const unified = hosts[url.origin] === 'facebook' && (/^suat/.test(params.access_token || '') || /\/instagram\/callback$/.test(params.redirect_uri || ''));
    const channel = unified ? 'instagram' : hosts[url.origin];
    state.requests.push({ host: url.origin, channel, method, path: url.pathname, params });
    const at = state.fail.findIndex((x) => x.on.test(url.pathname) && (!x.method || x.method === method));
    const fail = at >= 0 ? state.fail.splice(at, 1)[0] : null;
    if (fail && !fail.lost) {
      if (fail.empty) return reply({});
      if (fail.network) throw new TypeError('fetch failed');
      if (fail.body !== undefined) return new Response(fail.body, { status: fail.status || 200 });
      return refuse(fail.error || { message: 'failed', code: 1 }, fail.status || 400);
    }
    state.most = Math.max(state.most || 0, (state.busy = (state.busy || 0) + 1));
    if (state.delay) await new Promise((done) => setTimeout(done, state.delay));
    const response = await handle(channel, method, url.pathname, params, url.origin).finally(() => state.busy--);
    if (fail?.lost && fail.error) return refuse(fail.error, fail.status);
    if (fail?.lost && fail.body !== undefined) return new Response(fail.body);
    if (fail?.lost) throw new TypeError('fetch failed');
    return response;
  };
  return { state, fetch, long };
}
