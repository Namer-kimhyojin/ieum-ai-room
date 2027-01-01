// X(옛 트위터) 연결과 게시. 나머지 곳과 달리 메타가 아니라서 열쇠 모양과 부르는 방법이 다르다(worker/social.js에서 channel이 x일 때만 온다).
// 연결: 내 X 개발자 앱의 Client ID와 Client Secret을 넣고 X 화면에서 허용한다. 열쇠는 두 시간짜리이고, 이음이 저절로 새로 받는다.
// 새로 받는 열쇠(refresh)는 한 번만 쓸 수 있어, 받자마자 저장하고 두 점검이 함께 받지 않게 한다(xAccount).
// 값: X가 글마다 충전금에서 뺀다. 글에 주소가 들어가면 훨씬 비싸므로 글 지침에서 주소를 빼게 한다(worker/content-flow.js).
const xGrace = 300; // 열쇠가 끝나기 5분 전부터 새로 받는다
// X가 주는 답: 잘됐으면 { data }, 아니면 { title, detail, type, status } 또는 { error, error_description }
function xError(status, data) {
  const kind = socialKinds.x, said = [data?.type, data?.title, data?.detail, data?.reason, data?.error, data?.error_description, ...(Array.isArray(data?.errors) ? data.errors.map((e) => e?.message) : [])].filter((x) => typeof x === 'string').join(' ');
  if (status === 401 || /invalid_grant|token was invalid/i.test(said)) return new SocialIssue('auth', socialAuthText(kind), 409);
  if (status === 402 || /credits?-?\s?depleted/i.test(said)) return new SocialIssue('fix', 'X 개발자 계정의 충전금이 모자랍니다. console.x.com에서 충전한 뒤 다시 시도하세요.', 402);
  if (/client-not-enrolled|client-forbidden/i.test(said)) return new SocialIssue('fix', 'X 개발자 앱이 글 올리기를 쓸 수 없는 상태입니다. console.x.com에서 앱의 요금제(Pay-per-use)와 환경(Production)을 확인하세요.', 403);
  if (/duplicate/i.test(said)) return new SocialIssue('fix', '같은 글이 이미 X에 있어 올리지 못했습니다.', 403);
  if (/missing-scopes|insufficient.?scope/i.test(said) || status === 403) return new SocialIssue('fix', 'X 글쓰기 권한이 없습니다. 개발자 앱의 권한을 ‘Read and write’로 바꾼 뒤 다시 연결하세요.', 403);
  if (status === 429) return new SocialIssue('limit', '요청이 많아 X가 잠시 막았습니다. 한 시간 뒤 다시 시도합니다.', 429);
  if (status >= 500 || !data) return new SocialIssue('retry', 'X에서 잠시 오류가 났습니다. 다시 시도합니다.');
  const detail = String(data.detail || data.error_description || data.title || '').replace(/[\w|.-]{32,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 200);
  return new SocialIssue('fix', 'X가 거절했습니다' + (detail ? ': ' + detail : '. 연결과 글을 확인하세요.'));
}
// 정해 둔 X 주소로만 보낸다. 열쇠를 다른 주소로 넘기지 않게 이동(redirect)도 따라가지 않는다.
async function xCall(method, path, { token, basic, query, form, json } = {}) {
  const url = new URL(path, socialKinds.x.graph);
  ensure(url.origin === socialKinds.x.graph, 403);
  if (query) url.search = new URLSearchParams(query);
  let response, data;
  try {
    response = await fetch(url.href, {
      method, redirect: 'manual', signal: AbortSignal.timeout(30000),
      headers: { Authorization: token ? 'Bearer ' + token : 'Basic ' + btoa(basic.id + ':' + basic.secret), ...(json ? { 'Content-Type': 'application/json' } : {}) },
      ...(json ? { body: JSON.stringify(json) } : form ? { body: form instanceof FormData ? form : new URLSearchParams(form) } : {}),
    });
    data = socialJson(new TextDecoder().decode(await driveBytes(response, 1024 * 1024)));
  } catch {
    throw Object.assign(new SocialIssue('retry', 'X에 연결하지 못했습니다. 다시 시도합니다.'), { lost: true });
  }
  if (response.ok && data && (data.data || data.access_token)) return data;
  const issue = xError(response.ok ? 502 : response.status, response.ok ? null : data);
  if (response.ok || response.status >= 500) issue.lost = true;
  throw issue;
}
// 로그인 요청마다 다른 비밀 말(PKCE). 돌아온 표시(state)와 앱 비밀로 다시 만들 수 있어 따로 저장하지 않는다.
const xVerifier = (client, state) => hash('ieum-x:' + state + ':' + client.secret);
async function xStart(client, state) {
  const url = new URL(socialKinds.x.authorize);
  url.search = new URLSearchParams({ response_type: 'code', client_id: client.id, redirect_uri: socialReturn('x'), scope: socialKinds.x.scope, state,
    code_challenge: await s256(await xVerifier(client, state)), code_challenge_method: 'S256' });
  return { url: url.href };
}
const xText = (v) => {
  ensure(typeof v === 'string' && /^[\w.~+/=-]{20,4096}$/.test(v), 502, 'X가 열쇠를 주지 않았습니다. 다시 로그인하세요.');
  return v;
};
const xBox = (got, now) => ({ token: xText(got.access_token), refresh: xText(got.refresh_token), until: now + (Number(got.expires_in) > 0 ? Math.floor(Number(got.expires_in)) : 7200), scope: String(got.scope || '').slice(0, 300) });
async function xExchange(client, code, state) {
  const now = stamp(), got = await xCall('POST', '/2/oauth2/token', { basic: client, form: { grant_type: 'authorization_code', code, redirect_uri: socialReturn('x'), code_verifier: await xVerifier(client, state) } });
  const box = xBox(got, now), { data } = await xCall('GET', '/2/users/me', { token: box.token }), id = socialId(data?.id);
  ensure(id, 502, 'X 계정을 확인하지 못했습니다. 다시 연결하세요.');
  return { box, account: { id, name: String(data.username || id).slice(0, 80) }, refreshed: now, expires: null };
}
// 게시에 쓸 계정과 열쇠. 끝나 가면 새로 받는다. 두 점검이 겹치면 먼저 잡은 쪽만 받고, 다른 쪽은 새 열쇠가 저장되기를 잠깐 기다린다.
async function xAccount(env, owner, force = false) {
  const db = env.DB, senv = socialEnv(env, 'x');
  let began = null;
  for (let i = 0; i < 6; i++) {
    const row = await socialRow(db, owner, 'x'), now = stamp();
    if (row?.token_box && !row.account_id) throw new SocialIssue('auth', socialPickText('x'), 409);
    if (!row?.token_box || row.problem) throw new SocialIssue('auth', socialAuthText(socialKinds.x), 409); // 끊긴 연결은 다시 로그인해야 살아난다
    const box = await socialOpen(senv, owner, row), account = { id: row.account_id, name: row.account_name, token: box.token, scope: box.scope, kind: socialKinds.x };
    began ??= row.token_box;
    if (box.until > now + xGrace && !(force && row.token_box === began)) return account;
    const mine = await first(db, 'UPDATE ieum_social SET refreshed_at=? WHERE owner=? AND channel=? AND token_box=? AND coalesce(refreshed_at,0)<=? RETURNING owner', now, owner, 'x', row.token_box, now - 60);
    if (mine) {
      let got;
      try {
        got = await xCall('POST', '/2/oauth2/token', { basic: await socialClientOf(senv, owner, row), form: { grant_type: 'refresh_token', refresh_token: box.refresh } });
      } catch (e) {
        // 이미 쓴 열쇠라는 답이면 다시 로그인해야 한다. 그 밖의 잠깐 오류는 다음 점검에서 다시 받는다.
        if (e instanceof SocialIssue && !e.lost && e.why === 'fix') throw new SocialIssue('auth', socialAuthText(socialKinds.x), 409);
        throw e;
      }
      const next = xBox(got, now);
      await run(db, 'UPDATE ieum_social SET token_box=?,problem=NULL WHERE owner=? AND channel=? AND token_box=?', await driveBox(senv, owner, 'token', JSON.stringify({ ...box, ...next })), owner, 'x', row.token_box);
      return { ...account, token: next.token, scope: next.scope || box.scope };
    }
    await socialSleep(socialTiming.wait / 3);
  }
  throw new SocialIssue('retry', 'X 열쇠를 새로 받고 있습니다. 다시 시도합니다.');
}
// 일주일에 한 번 열쇠를 새로 받아 둔다. 오래 글을 안 올려도 연결이 끊기지 않는다.
async function xRefresh(env, owner) {
  try { await xAccount(env, owner, true); } catch (e) { if (e?.why === 'auth') await socialBroken(env.DB, owner, 'x', socialAuthText(socialKinds.x)); }
}
// 올릴 준비. 글을 올리거나 계정을 읽으면 충전금이 들어, 열쇠와 받은 권한만 본다.
async function xCheck(env, owner) {
  try {
    const { scope } = await xAccount(env, owner), has = (x) => scope.split(/[\s,]+/).includes(x);
    return { why: !scope || (has('tweet.write') && (has('media') || has('media.write'))) ? null : 'write', left: null };
  } catch (e) {
    if (!(e instanceof SocialIssue)) throw e;
    if (e.why === 'auth') await socialBroken(env.DB, owner, 'x', socialAuthText(socialKinds.x));
    return { why: e.why === 'auth' ? 'link' : 'busy', left: null };
  }
}
const xPlain = (s) => String(s || '').replace(/https?:\/\/\S+/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, '').slice(0, 80);
// 게시 한 번. 사진을 먼저 올리고 번호를 붙여 글을 만든다. 두 번 올라가지 않게 보내기 바로 전에 표시를 남긴다(socialSend).
async function xSend(kind, account, post, images, target, keep) {
  const { token } = account, address = (id) => ({ remote_id: id, url: id ? 'https://x.com/' + encodeURIComponent(account.name) + '/status/' + id : null });
  const sent = Number(/^sent:(\d+)$/.exec(target.container || '')?.[1] || 0);
  if (sent) {
    // 보낸 뒤 답을 못 받았다. 내 글에 같은 글이 있는지 먼저 본다.
    const { data } = await xCall('GET', '/2/users/' + account.id + '/tweets', { token, query: { max_results: '5', 'tweet.fields': 'created_at' } }).catch((e) => { if (e.lost && e.why !== 'retry') return {}; throw e; });
    const same = (Array.isArray(data) ? data : []).find((x) => xPlain(x.text).startsWith(xPlain(post.text).slice(0, 60)) && Date.parse(x.created_at) / 1000 >= sent - 120);
    if (same) return address(socialId(same.id));
    throw new SocialIssue('unsure', '보낸 글을 X에서 찾지 못했습니다.');
  }
  const media = await socialEach(images, 3, async (x) => {
    const form = new FormData();
    form.set('media', new Blob([await x.bytes()], { type: x.mime }), 'image.' + (x.mime === 'image/png' ? 'png' : 'jpg'));
    form.set('media_category', 'tweet_image');
    const { data } = await xCall('POST', '/2/media/upload', { token, form }), id = socialId(data?.id);
    if (!id) throw new SocialIssue('retry', 'X가 사진 번호를 주지 않았습니다. 다시 시도합니다.');
    // 사진 설명은 못 붙여도 글은 올린다.
    if (x.alt) await xCall('POST', '/2/media/metadata', { token, json: { id, metadata: { alt_text: { text: [...x.alt].slice(0, 1000).join('') } } } }).catch(() => {});
    return id;
  });
  const { data } = await socialSend(stamp(), keep, () => xCall('POST', '/2/tweets', { token, json: { text: post.text, ...(media.length ? { media: { media_ids: media } } : {}), ...(post.ai && media.length ? { made_with_ai: true } : {}) } }));
  const id = socialId(data?.id);
  if (!id) throw new SocialIssue('retry', 'X의 답을 확인하지 못했습니다. 다시 확인합니다.');
  return address(id);
}
async function xReaction(env, owner, id) {
  const { token } = await xAccount(env, owner), { data } = await xCall('GET', '/2/tweets/' + id, { token, query: { 'tweet.fields': 'public_metrics' } });
  const m = data?.public_metrics ?? {}, count = (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : 0);
  return { views: count(m.impression_count), likes: count(m.like_count), comments: count(m.reply_count) };
}
socialSenders.x = xSend;
