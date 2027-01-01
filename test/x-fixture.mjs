// 시험용 가짜 X 서버. 실제 X(api.x.com)와 같은 주소·칸·답 모양만 흉내 내고, 밖으로는 아무것도 보내지 않는다.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

const long = (name) => name + '_' + 'x'.repeat(48);
export const xApp = { client_id: 'Q2xpZW50LWlkLWZvci10ZXN0OjE6Y2k', client_secret: 'abcdef0123456789-secret_for_test_abcdef0123456789' };
export function xServer() {
  let serial = 1900000000000000000n;
  const state = { requests: [], posts: [], media: new Map(), tokens: new Map(), refresh: null, seen: null, fail: [], me: { id: '1700000000000000017', username: 'Bakery_X' }, turn: 0, life: 7200 };
  const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const grant = () => {
    const token = long('at' + ++state.turn), refresh = long('rt' + state.turn);
    state.tokens.clear();
    state.tokens.set(token, true);
    state.refresh = refresh;
    return reply({ token_type: 'bearer', expires_in: state.life, access_token: token, refresh_token: refresh, scope: state.scope ?? 'tweet.read tweet.write users.read media offline.access' });
  };
  const handle = async (method, url, opts) => {
    const auth = opts.headers.Authorization, path = url.pathname;
    if (path === '/2/oauth2/token') {
      assert.equal(auth, 'Basic ' + Buffer.from(xApp.client_id + ':' + xApp.client_secret).toString('base64'));
      const p = Object.fromEntries(opts.body);
      if (p.grant_type === 'refresh_token') return p.refresh_token === state.refresh ? grant() : reply({ error: 'invalid_request', error_description: 'Value passed for the token was invalid.' }, 400);
      assert.equal(p.grant_type, 'authorization_code');
      assert.match(p.redirect_uri, /\/api\/social\/x\/callback$/);
      if (p.code !== 'good-code' || createHash('sha256').update(p.code_verifier).digest('base64url') !== state.challenge) return reply({ error: 'invalid_request', error_description: 'Value passed for the authorization code was invalid.' }, 400);
      return grant();
    }
    if (!state.tokens.has(auth.replace('Bearer ', ''))) return reply({ title: 'Unauthorized', type: 'about:blank', status: 401, detail: 'Unauthorized' }, 401);
    if (path === '/2/users/me') return reply({ data: { ...state.me, name: '동네 빵집' } });
    if (path === '/2/media/upload') {
      assert.equal(opts.body.get('media_category'), 'tweet_image');
      const id = String(++serial);
      state.media.set(id, { bytes: Buffer.from(await opts.body.get('media').arrayBuffer()) });
      return reply({ data: { id } });
    }
    if (path === '/2/media/metadata') { const p = JSON.parse(opts.body); state.media.get(p.id).alt = p.metadata.alt_text.text; return reply({ data: { id: p.id } }); }
    if (path === '/2/tweets') {
      const p = JSON.parse(opts.body);
      if (state.posts.some((x) => x.text === p.text)) return reply({ title: 'Forbidden', status: 403, detail: 'You are not allowed to create a Tweet with duplicate content.' }, 403);
      const id = String(++serial);
      for (const x of p.media?.media_ids ?? []) assert.ok(state.media.has(x));
      state.posts.push({ channel: 'x', id, text: p.text, images: p.media?.media_ids ?? [], ai: !!p.made_with_ai, created_at: new Date().toISOString() });
      return reply({ data: { id, text: p.text } }, 201);
    }
    if (path === '/2/users/' + state.me.id + '/tweets') return reply({ data: state.posts.map(({ id, text, created_at }) => ({ id, text, created_at })).reverse() });
    const post = state.posts.find((x) => path === '/2/tweets/' + x.id);
    assert.ok(post, 'unknown ' + path);
    return reply({ data: { id: post.id, public_metrics: { impression_count: 120, like_count: 7, reply_count: 1 } } });
  };
  const fetch = async (address, opts = {}) => {
    const url = new URL(address), method = opts.method || 'GET';
    assert.equal(url.origin, 'https://api.x.com', '정해 둔 X 주소가 아닙니다');
    assert.equal(opts.redirect, 'manual');
    assert.ok(opts.signal);
    assert.doesNotMatch(url.href, /x{40}|abcdef0123456789/, '주소에는 열쇠를 적지 않는다');
    state.requests.push(method + ' ' + url.pathname);
    const at = state.fail.findIndex((x) => x.on.test(url.pathname)), fail = at >= 0 ? state.fail.splice(at, 1)[0] : null;
    if (fail && !fail.lost) return reply(fail.body ?? { title: 'x' }, fail.status);
    const r = await handle(method, url, opts);
    if (fail?.lost) throw new TypeError('fetch failed');
    return r;
  };
  return { state, fetch };
}
