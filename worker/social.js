// 내 인스타그램·페이스북 페이지·쓰레드·X 연결과 게시. 비서에게는 열쇠를 주지 않는다. 실제 게시는 승인된 글만 이음 서버가 한다.
// 연결은 두 가지다. ① 로그인: 내 메타 앱의 번호와 비밀을 넣고 메타 화면에서 허용한다(셋 다).
//    한 번 넣은 앱은 해제해도 남아서, 다시 연결할 때는 로그인만 하면 된다.
// ② 토큰 붙여 넣기: 메타 개발자 화면의 '토큰 생성'으로 받은 열쇠를 넣는다(인스타그램·쓰레드). 로그인이 안 될 때의 다른 길이다.
// 인스타그램은 새 메타 앱(통합 로그인)과 예전 앱(Instagram 로그인)이 서버와 열쇠부터 다르다. 2026년 10월 말부터 새로 만든 앱은 통합 로그인만 된다.
// 60일짜리 열쇠(쓰레드, 예전 인스타그램)는 이음이 매주 늘리고, 페이스북 페이지와 새 인스타그램 열쇠는 만료일이 없다.
// 암호화·대기 상태는 worker/drive.js의 것을 함께 쓴다(driveBox·drivePhase).
const metaVersion = 'v27.0';
const socialKinds = {
  instagram: {
    name: '인스타그램',
    box: 'ieum-social-instagram-v1',
    graph: 'https://graph.instagram.com',
    version: metaVersion,
    authorize: 'https://www.instagram.com/oauth/authorize',
    scope: 'instagram_business_basic,instagram_business_content_publish',
    grant: 'https://api.instagram.com',
    extend: 'ig_exchange_token',
    refresh: 'ig_refresh_token',
    me: 'user_id,username',
  },
  threads: {
    name: '쓰레드',
    box: 'ieum-social-threads-v1',
    graph: 'https://graph.threads.com',
    version: 'v1.0',
    authorize: 'https://threads.com/oauth/authorize',
    scope: 'threads_basic,threads_content_publish,threads_manage_insights',
    grant: 'https://graph.threads.com',
    extend: 'th_exchange_token',
    refresh: 'th_refresh_token',
    me: 'id,username',
  },
  facebook: {
    name: '페이스북 페이지',
    box: 'ieum-social-facebook-v1',
    graph: 'https://graph.facebook.com',
    version: metaVersion,
    authorize: 'https://www.facebook.com/' + metaVersion + '/dialog/oauth',
    scope: 'business_management,pages_show_list,pages_read_engagement,pages_manage_posts',
  },
  // 부르는 방법은 worker/social-x.js에 있다.
  x: {
    name: 'X',
    box: 'ieum-social-x-v1',
    graph: 'https://api.x.com',
    authorize: 'https://x.com/i/oauth2/authorize',
    scope: 'tweet.read tweet.write users.read media offline.access',
  },
};
const socialChannels = Object.keys(socialKinds);
// 새 메타 앱의 인스타그램. 페이스북과 같은 서버를 쓰고, 권한은 메타 화면에서 만든 '구성'이 정한다.
// 이 열쇠로 me를 부르면 인스타그램 계정이 아니라 메타가 만든 가상 사용자가 나온다. 계정은 공유받은 목록에서 고른다.
const socialUnified = { ...socialKinds.instagram, graph: socialKinds.facebook.graph, authorize: socialKinds.facebook.authorize, scope: null, grant: null, extend: null, refresh: null, me: null };
// 게시 준비가 끝났는지 묻는 간격. 시험에서는 0으로 바꾼다.
const socialTiming = { wait: 3000, tries: 4 };
const socialEnv = (env, channel) => ({
  DB: env.DB,
  BUCKET: env.BUCKET,
  GOOGLE_DRIVE_TOKEN_KEY: env.GOOGLE_DRIVE_TOKEN_KEY,
  IEUM_EVENTS_KEY: env.IEUM_EVENTS_KEY,
  kind: socialKinds[channel],
  channel,
});
// why: 'auth' 다시 연결해야 함 · 'limit' 하루 한도 · 'retry' 잠시 뒤 다시 · 'fix' 글이나 그림을 고쳐야 함 · 'unsure' 올라갔는지 모름
class SocialIssue extends Issue {
  constructor(why, msg, code = 502) {
    super(code, msg);
    this.why = why;
  }
}
const socialAuthText = (kind) => kind.name + ' 연결이 끊겼습니다. 콘텐츠 → 계정 연결에서 다시 연결하세요.';
// 자주 나오는 거절 이유. 앞은 메타의 세부 번호.
const socialReasons = {
  2207042: ['limit', '하루에 올릴 수 있는 수를 넘었습니다. 한 시간 뒤 다시 시도합니다.'],
  2207052: ['fix', '메타가 그림을 가져가지 못했습니다. 협업실 주소가 로그인 없이 열리는지 확인하세요.'],
  2207009: ['fix', '그림의 가로세로 비율이 맞지 않습니다. 세로 4:5부터 가로 1.91:1까지만 됩니다.'],
  2207005: ['fix', '그림 형식이 맞지 않습니다. JPEG로 바꿔 주세요.'],
  2207004: ['fix', '그림이 8MB를 넘습니다.'],
  2207010: ['fix', '글이 너무 깁니다.'],
  2207027: ['wait', '메타가 게시를 준비하고 있습니다.'],
  2207020: ['again', '준비한 글의 시간이 지나 다시 준비합니다.'],
};
function socialError(kind, status, data) {
  const e = data?.error && typeof data.error === 'object' ? data.error : {};
  const known = socialReasons[e.error_subcode];
  if (known) return new SocialIssue(known[0], known[1]);
  if ([190, 102].includes(e.code)) return new SocialIssue('auth', socialAuthText(kind), 409);
  if (e.code === 10 || (e.code >= 200 && e.code < 300))
    return new SocialIssue('fix', kind.name + ' 게시 권한이 없습니다. ' + (kind.box === socialKinds.instagram.box ? '프로페셔널 계정인지와 ' : '') + '메타 앱의 권한을 확인한 뒤 다시 연결하세요.', 403);
  if ([4, 9, 17, 32, 613].includes(e.code) || (e.code >= 80000 && e.code < 80100) || status === 429)
    return new SocialIssue('limit', '요청이 많아 메타가 잠시 막았습니다. 한 시간 뒤 다시 시도합니다.', 429);
  // 음수 번호는 메타의 '서버 오류, 다시 하세요'다(예: -1/2207001). 400으로 오기도 한다. 읽을 수 없는 답도 거절로 보지 않는다.
  if (e.is_transient === true || e.code < 0 || !data || [1, 2].includes(e.code) || status >= 500)
    return new SocialIssue('retry', kind.name + '에서 잠시 오류가 났습니다. 다시 시도합니다.');
  // 메타가 준 이유를 짧게 보여 준다. 긴 영문·숫자 묶음(열쇠나 32자리 앱 비밀일 수 있는 것)은 지운다.
  const detail = String(e.error_user_msg || e.message || '').replace(/[\w|.-]{32,}/g, '…').replace(/\s+/g, ' ').trim().slice(0, 200);
  return new SocialIssue('fix', kind.name + '이(가) 거절했습니다' + (detail ? ': ' + detail : '. 연결과 글을 확인하세요.'));
}
// 메타의 계정 번호는 자바스크립트 숫자로 읽으면 끝자리가 바뀐다. 읽기 전에 글자로 바꾼다.
function socialJson(text) {
  try {
    const data = JSON.parse(text.replace(/([:[,]\s*)(\d{16,})(?=\s*[,}\]])/g, '$1"$2"'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  return null;
}
// 정해 둔 메타 주소로만 보낸다. 열쇠를 다른 주소로 넘기지 않게 이동(redirect)도 따라가지 않는다.
async function socialCall(kind, method, path, params) {
  const url = new URL(path, kind.graph);
  ensure([kind.graph, kind.grant].includes(url.origin), 403);
  const form = params instanceof FormData;
  if (method === 'GET') url.search = new URLSearchParams(params);
  let response, data;
  try {
    response = await fetch(url.href, {
      method,
      redirect: 'manual',
      signal: AbortSignal.timeout(30000),
      ...(method === 'GET' ? {} : { body: form ? params : new URLSearchParams(params) }),
    });
    data = socialJson(new TextDecoder().decode(await driveBytes(response, 1024 * 1024)));
  } catch {
    throw Object.assign(new SocialIssue('retry', kind.name + '에 연결하지 못했습니다. 다시 시도합니다.'), { lost: true });
  }
  if (!response.ok || !data || data.error) {
    const issue = socialError(kind, response.status, data), e = data?.error;
    // 메타가 알아듣고 분명히 거절한 답. 잠깐의 오류나 한도는 아니다.
    issue.refused = !!data && response.status >= 400 && response.status < 500 && issue.why !== 'limit' && e?.code !== 2 && !(e?.code < 0) && e?.is_transient !== true;
    // 5xx이거나 답을 읽지 못했으면 메타가 처리했는지 알 수 없다.
    if (response.status >= 500 || (response.ok && !data)) issue.lost = true;
    throw issue;
  }
  return data;
}
const socialPath = (kind, rest) => '/' + kind.version + '/' + rest;
const socialId = (v) => (/^\d{1,32}(?:_\d{1,32})?$/.test(String(v ?? '')) ? String(v) : null);
const socialToken = (v) => {
  const s = typeof v === 'string' ? v.trim() : '';
  ensure(/^[A-Za-z0-9_|.-]{40,4096}$/.test(s), 400, '메타 화면에서 만든 토큰 전체를 붙여 넣으세요.');
  return s;
};
const socialRow = (db, owner, channel) => first(db, 'SELECT * FROM ieum_social WHERE owner=? AND channel=?', owner, channel);
const socialOpen = async (senv, owner, row) => JSON.parse(await driveBox(senv, owner, 'token', row.token_box, true));
// 화면에 보내는 상태. 열쇠와 앱 비밀은 어떤 모양으로도 나가지 않는다.
function socialView(channel, row, login = false) {
  const phase = drivePhase(row);
  return {
    channel,
    name: socialKinds[channel].name,
    connected: !!row?.token_box && !!row?.account_id,
    account: row?.account_name ?? null,
    ...(channel === 'facebook' && row?.token_box && row.account_id ? { page: row.account_id } : {}), // 페이지를 여는 주소에 쓴다. 관리자 화면에만 간다
    choose: !!row?.token_box && !row?.account_id,
    // 확인 전이면 늘 고르고, 그 뒤에는 올릴 곳을 바꿀 수 있는 연결(페이스북 페이지, 새 방식의 인스타그램)만. 예전 인스타그램 열쇠에는 만료일이 있다.
    pick: !!row?.token_box && (!row.account_id || (!['threads', 'x'].includes(channel) && !row.expires_at)),
    client: !!row?.client_box,
    login, // 로그인 단추 하나로 연결할 수 있다(인스타그램은 구성 번호까지 있어야 한다)
    redirect_uri: socialReturn(channel),
    paste: !!socialKinds[channel].refresh,
    pending: phase.pending,
    connected_at: row?.connected_at ?? null,
    expires_at: row?.token_box ? (row.expires_at ?? null) : null,
    problem: row?.problem ?? null,
  };
}
// 화면에 줄 때만 env를 받는다. 인스타그램 앱에 구성 번호가 있는지는 잠근 값을 열어 봐야 알고, 밖으로는 있다/없다만 준다.
async function socialList(db, owner, env = null) {
  const rows = await all(db, 'SELECT * FROM ieum_social WHERE owner=?', owner), of = (c) => rows.find((r) => r.channel === c);
  const insta = env && of('instagram')?.client_box ? await socialClientOf(socialEnv(env, 'instagram'), owner, of('instagram')).catch(() => null) : null;
  return socialChannels.map((c) => socialView(c, of(c), c === 'instagram' ? !!insta?.config : !!of(c)?.client_box));
}
// 열쇠가 어느 계정 것인지 메타에 묻는다. 예: @my_shop
async function socialMe(kind, token) {
  const raw = await socialCall(kind, 'GET', socialPath(kind, 'me'), { fields: kind.me, access_token: token });
  const me = Array.isArray(raw.data) ? raw.data[0] : raw;
  const id = socialId(me?.user_id ?? me?.id);
  ensure(id, 502, kind.name + ' 계정을 확인하지 못했습니다. 다시 연결하세요.');
  return { id, name: typeof me.username === 'string' ? me.username.slice(0, 80) : id };
}
// 새 방식의 열쇠로 올릴 수 있는 인스타그램 계정들. 어느 것인지는 사람이 정한다.
async function socialShared(token) {
  const list = await socialCall(socialUnified, 'GET', socialPath(socialUnified, 'me/assigned_instagram_accounts'), { fields: 'id,username', limit: '100', access_token: token });
  const pages = (Array.isArray(list.data) ? list.data : []).filter((x) => socialId(x?.id)).slice(0, 25)
    .map((x) => ({ id: socialId(x.id), name: String(x.username || x.id).slice(0, 80) }));
  return { box: { token, pages }, account: null, refreshed: null, expires: null };
}
// 붙여 넣은 인스타그램 토큰이 새 앱 것인지 예전 앱 것인지는 메타에 물어 가른다. 다른 서버의 토큰이면 메타가 '읽을 수 없는 토큰'이라고 답한다.
async function socialPasted(kind, channel, token) {
  if (channel === 'instagram') {
    try {
      const got = await socialShared(token);
      ensure(got.box.pages.length, 400, '이 토큰에 공유한 인스타그램 계정이 없습니다. 메타 화면에서 토큰을 다시 만들면서 올릴 계정을 고르세요.');
      return got;
    } catch (e) {
      if (e?.why === 'fix' && e.code !== 403)
        throw new Issue(400, '이 토큰으로는 인스타그램 계정을 찾지 못했습니다. 메타 앱의 ‘통합 로그인’ 설정 화면에서 ‘토큰 생성’으로 만든 토큰을 넣으세요.');
      if (e?.why !== 'auth') throw e;
    }
  }
  // 만료일은 60일로 적고, 첫 연장 때 실제 값으로 바꾼다.
  const account = await socialMe(kind, token), now = stamp();
  return { box: { token }, account, refreshed: now, expires: now + socialMonths() };
}
const socialMonths = (value) => (Number(value) > 0 ? Math.floor(Number(value)) : 60 * 86400);
const socialNoKey = '먼저 이음의 암호화 열쇠를 준비하세요. 협업 운영 → 파일 보관함에 방법이 있습니다.';
// 예약한 글은 승인할 때 보던 계정에 올라가야 한다. 남아 있는 동안에는 계정을 바꾸거나 다른 계정으로 다시 연결하지 않는다.
// 올라갔는지 모르는 글('확인 필요')도 같다. 그 계정을 열어 봐야 답할 수 있고, 다른 계정에 다시 올리면 두 곳에 올라간다.
const socialLeft = (where) => `(SELECT count(*) FROM ieum_post_target t JOIN ieum_post p ON p.id=t.post_id
  WHERE t.owner=ieum_social.owner AND t.channel=ieum_social.channel AND ${where})`;
const socialBooked = socialLeft("t.status IN ('wait','working') AND p.status='scheduled'"), socialAsked = socialLeft("t.status='check' AND p.status<>'cancelled'");
// 새 계정의 번호와 이름을 받는다. 인스타그램은 연결 방식에 따라 번호가 다를 수 있어 이름도 본다(페이스북 페이지 이름은 겹칠 수 있다).
const socialMayMove = `(ieum_social.account_id IS NULL OR ieum_social.account_id=? OR (ieum_social.channel<>'facebook' AND ieum_social.account_name=?) OR ${socialBooked}+${socialAsked}=0)`;
const socialSame = (row, channel, x) => !!row?.account_id && (x.id === row.account_id || (channel !== 'facebook' && x.name === row.account_name));
// 새 열쇠를 넣어도 되는 때: 확인 전, 같은 계정, 끊겼고 남은 예약이 없음. 정상 연결은 다른 계정으로 덮지 않는다. 받는 값은 socialMayMove와 같다.
const socialMayLink = `(ieum_social.account_id IS NULL OR ieum_social.account_id=? OR (ieum_social.channel<>'facebook' AND ieum_social.account_name=?) OR (ieum_social.problem IS NOT NULL AND ${socialBooked}+${socialAsked}=0))`;
// 확인받기 전에는 계정을 정하지 않는다. 쓰던 계정이 새 목록에 있을 때만 이어서 쓴다. other: 정상 연결에 다른 계정이 왔다.
const socialKeep = (row, channel, got) => {
  const list = got.box.pages ?? [got.account], account = list.find((x) => socialSame(row, channel, x)) ?? null;
  return { ...got, account, box: got.box.pages ? got.box : { ...got.box, me: got.account },
    other: !account && list.length > 0 && !!row?.token_box && !!row.account_id && !row.problem };
};
async function socialStays(db, owner, channel) {
  const now = await first(db, `SELECT account_name AS name,${socialBooked} AS booked,${socialAsked} AS asked FROM ieum_social WHERE owner=? AND channel=?`, owner, channel);
  return [
    now?.booked && `예약한 글 ${now.booked}건이 ${now.name} ${channel === 'facebook' ? '페이지' : '계정'}에 올라갈 예정입니다. 글이 올라간 뒤에 바꾸거나, ‘올릴 글’에서 예약을 먼저 멈추세요.`,
    now?.asked && `올라갔는지 확인할 글이 ${now.asked}건 있습니다. ‘올릴 글’에서 먼저 답하세요.`,
  ].filter(Boolean).join(' ') || null;
}
const socialMoved = '그사이 연결이 바뀌었습니다. 새로고침하고 다시 하세요.';
async function socialPaste(env, owner, channel, data) {
  const kind = socialKinds[channel];
  ensure(kind.refresh, 400, (channel === 'x' ? 'X는' : '페이스북은') + ' 로그인으로 연결하세요.');
  const senv = socialEnv(env, channel);
  ensure(driveHasKey(senv), 503, socialNoKey);
  const row = await socialRow(env.DB, owner, channel), got = socialKeep(row, channel, await socialPasted(kind, channel, socialToken(data.token)));
  if (got.other)
    throw new Issue(409, (await socialStays(env.DB, owner, channel)) ?? `지금은 @${row.account_name}에 연결돼 있습니다. 방금 넣은 토큰은 다른 계정 것이라 바꾸지 않았습니다. 바꾸려면 ‘연결 해제’를 먼저 누르세요.`);
  // 메타에 묻는 사이 연결을 해제했으면 묻지 않고 되살리지 않는다.
  const linked = await first(
    env.DB,
    `INSERT INTO ieum_social(owner,channel,token_box,account_id,account_name,connected_at,refreshed_at,expires_at) VALUES(?,?,?,?,?,?,?,?)
     ON CONFLICT(owner,channel) DO UPDATE SET token_box=excluded.token_box,account_id=excluded.account_id,account_name=excluded.account_name,
     connected_at=excluded.connected_at,refreshed_at=excluded.refreshed_at,expires_at=excluded.expires_at,problem=NULL,state_hash=NULL,state_until=NULL
     WHERE (excluded.account_id IS NULL OR ieum_social.account_id IS NOT NULL) AND ${socialMayLink} RETURNING owner`,
    owner, channel, await driveBox(senv, owner, 'token', JSON.stringify(got.box)), got.account?.id ?? null, got.account?.name ?? null, stamp(), got.refreshed, got.expires,
    got.account?.id ?? null, got.account?.name ?? null,
  );
  ensure(linked, 409, (await socialStays(env.DB, owner, channel)) ?? socialMoved);
}
// 앱 번호와 비밀이 짝인지 메타에 묻는다. 메타가 분명히 거절할 때만 막는다.
async function socialPaired(channel, id, secret, config, kept) {
  const kind = socialWay(channel, config);
  if (kind === socialKinds.instagram) return; // 예전 인스타그램 앱은 확인하는 방법이 문서에 없다
  try {
    await socialCall(kind, 'GET', channel === 'threads' ? '/oauth/access_token' : socialPath(kind, 'oauth/access_token'), { client_id: id, client_secret: secret, grant_type: 'client_credentials' });
  } catch (e) {
    if (e?.refused)
      throw new Issue(400, channel === 'threads'
        ? 'Threads 앱 ID와 시크릿 코드가 서로 맞지 않습니다. 이름에 ‘Threads’가 붙은 두 값을 다시 복사하세요.'
        : kept ? '이음에 있던 앱 시크릿 코드가 맞지 않습니다. 메타에서 바뀐 것일 수 있으니 새로 복사해 넣으세요.'
        : '앱 ID와 앱 시크릿 코드가 서로 맞지 않습니다. 앱 기본 설정 맨 위에 있는 값을 다시 복사하세요.');
  }
}
// 로그인에 쓸 내 메타 앱: 번호·비밀·로그인 구성 번호(새 인스타그램은 꼭, 페이스북은 선택)
async function socialClient(env, owner, channel, data) {
  const senv = socialEnv(env, channel);
  ensure(driveHasKey(senv), 503, socialNoKey);
  const text = (v) => (typeof v === 'string' ? v.trim() : '');
  const id = text(data.client_id), config = text(data.config_id), apps = await socialApps(env, owner);
  // 시크릿을 비워 보내면, 같은 번호의 메타 앱을 이미 넣어 둔 것이 있을 때만 그 값을 여기서 다시 쓴다. 밖으로는 내보내지 않는다.
  const main = channel === 'facebook' || (channel === 'instagram' && !!config);
  const kept = main && !text(data.client_secret) ? (apps.find((x) => x.id === id && x.channel === channel) ?? apps.find((x) => x.id === id)) : null;
  const secret = kept?.secret ?? text(data.client_secret);
  // X의 번호와 비밀은 짝이 맞는지 미리 물어볼 길이 없다. 모양만 보고, 맞는지는 로그인할 때 드러난다.
  const plain = channel === 'x';
  ensure(plain ? /^[\w-]{15,80}$/.test(id) : /^\d{5,32}$/.test(id), 400, plain ? 'X의 Client ID를 다시 복사하세요.' : '앱 ID는 숫자입니다. 예: 1234567890123456');
  ensure(plain ? /^[\w-]{30,120}$/.test(secret) : /^[\da-f]{32}$/i.test(secret), 400, plain ? 'X의 Client Secret을 다시 복사하세요.' : '앱 시크릿 코드 32자리를 확인하세요.');
  ensure(!config || (!plain && channel !== 'threads' && /^\d{5,32}$/.test(config)), 400, '구성 ID는 숫자입니다. ' + (channel === 'instagram' ? '통합 로그인 화면에서 만든 구성의 번호를 넣으세요. 예전 방식 앱이면 비워 두세요.' : '없으면 비워 두세요.'));
  if (!plain) await socialPaired(channel, id, secret, config, !!kept);
  // 정상 연결에 저장한 앱은 바꾸지 않는다. 저장한 앱이 없거나, 확인 전이거나, 끊겼으면 로그인할 수 있게 받는다.
  // 같은 앱에서 구성만 새로 만든 인스타그램은 받는다(빠진 권한을 더할 때). 올리는 데 쓰는 열쇠는 그대로다.
  const same = channel === 'instagram' && config ? (apps.find((x) => x.channel === channel && x.id === id)?.box ?? null) : null;
  const saved = await first(
    env.DB,
    `INSERT INTO ieum_social(owner,channel,client_box) VALUES(?,?,?)
     ON CONFLICT(owner,channel) DO UPDATE SET client_box=excluded.client_box,state_hash=NULL,state_until=NULL
     WHERE (token_box IS NULL OR account_id IS NULL OR problem IS NOT NULL OR ieum_social.client_box IS NULL OR ieum_social.client_box=?) AND NOT (coalesce(state_hash,'') LIKE 'processing:%' AND coalesce(state_until,0)>?) RETURNING owner`,
    owner, channel, await driveBox(senv, owner, 'client', JSON.stringify([id, secret, config || null])), same, stamp(),
  );
  ensure(saved, 409, '이미 연결되어 있습니다. 앱을 바꾸려면 먼저 연결을 해제하세요.');
}
// 구성 번호가 있는 인스타그램 앱은 새 방식으로 로그인한다.
const socialWay = (channel, config) => (channel === 'instagram' && config ? socialUnified : socialKinds[channel]);
const socialReturn = (channel) => oauthIssuer + '/api/social/' + channel + '/callback';
async function socialClientOf(senv, owner, row) {
  ensure(row?.client_box, 409, senv.kind.name + ' 앱 ID와 앱 시크릿 코드를 먼저 저장하세요.');
  const [id, secret, config] = JSON.parse(await driveBox(senv, owner, 'client', row.client_box, true));
  return { id, secret, config };
}
// 저장해 둔 메타 앱(기본 앱 ID). 쓰레드와 예전 인스타그램은 번호와 비밀이 다른 값이라 넣지 않는다. 비밀이 들어 있으니 서버 안에서만 쓴다.
async function socialApps(env, owner) {
  const found = [];
  for (const channel of ['facebook', 'instagram']) {
    const row = await socialRow(env.DB, owner, channel);
    if (!row?.client_box) continue;
    const app = await socialClientOf(socialEnv(env, channel), owner, row).catch(() => null);
    if (app && (channel === 'facebook' || app.config)) found.push({ ...app, channel, box: row.client_box });
  }
  return found;
}
async function socialStart(env, owner, channel) {
  const senv = socialEnv(env, channel), row = await socialRow(env.DB, owner, channel);
  const client = await socialClientOf(senv, owner, row);
  const state = random() + random();
  const saved = await first(
    env.DB,
    `UPDATE ieum_social SET state_hash=?,state_until=? WHERE owner=? AND channel=? AND client_box=?
     AND NOT (coalesce(state_hash,'') LIKE 'processing:%' AND coalesce(state_until,0)>?) RETURNING owner`,
    await hash(state), stamp() + 600, owner, channel, row.client_box, stamp(),
  );
  ensure(saved, 409, '로그인을 처리하고 있습니다. 잠시 뒤 다시 누르세요.');
  if (channel === 'x') return xStart(client, state);
  const kind = socialWay(channel, client.config), url = new URL(kind.authorize);
  url.search = new URLSearchParams({
    client_id: client.id,
    redirect_uri: socialReturn(channel),
    response_type: 'code',
    state,
    // 구성으로 로그인할 때는 메타 화면이 만들어 주는 주소와 똑같이 보낸다.
    ...(client.config ? { config_id: client.config, override_default_response_type: 'true' } : { scope: kind.scope }),
    // 이미 로그인된 회사 계정으로 넘어가지 않게 계정을 늘 묻는다. 통합 로그인에만 있는 값이다.
    ...(kind === socialUnified ? { prompt: 'login' } : {}),
    // 인스타그램 로그인에는 같은 뜻의 값이 따로 있다. 쓰레드에는 없어서 화면 안내(계정 고르기)로 대신한다.
    ...(kind === socialKinds.instagram ? { force_reauth: 'true' } : {}),
  });
  return { url: url.href };
}
// 메타가 준 일회용 번호(code)를 오래 쓰는 열쇠로 바꾼다. 저장할 내용과 계정을 돌려준다.
async function socialExchange(channel, client, code, state) {
  if (channel === 'x') return xExchange(client, code, state);
  const kind = socialWay(channel, client.config), app = { client_id: client.id, client_secret: client.secret };
  if (kind === socialUnified) {
    const { access_token } = await socialCall(kind, 'GET', socialPath(kind, 'oauth/access_token'), { ...app, redirect_uri: socialReturn(channel), code });
    return socialShared(socialToken(access_token));
  }
  if (channel !== 'facebook') {
    const raw = await socialCall(kind, 'POST', kind.grant + '/oauth/access_token', { ...app, grant_type: 'authorization_code', redirect_uri: socialReturn(channel), code });
    const short = Array.isArray(raw.data) ? raw.data[0] : raw;
    const long = await socialCall(kind, 'GET', '/access_token', { grant_type: kind.extend, client_secret: client.secret, access_token: short.access_token });
    const token = socialToken(long.access_token), now = stamp();
    return { box: { token }, account: await socialMe(kind, token), refreshed: now, expires: now + socialMonths(long.expires_in) };
  }
  const path = socialPath(kind, 'oauth/access_token');
  const short = await socialCall(kind, 'GET', path, { ...app, redirect_uri: socialReturn(channel), code });
  const long = await socialCall(kind, 'GET', path, { ...app, grant_type: 'fb_exchange_token', fb_exchange_token: short.access_token });
  const list = await socialCall(kind, 'GET', socialPath(kind, 'me/accounts'), { fields: 'id,name,access_token,tasks', limit: '100', access_token: long.access_token });
  const pages = (Array.isArray(list.data) ? list.data : [])
    .filter((x) => socialId(x?.id) && typeof x.access_token === 'string' && (!Array.isArray(x.tasks) || x.tasks.includes('CREATE_CONTENT')))
    .slice(0, 25)
    .map((x) => ({ id: socialId(x.id), name: String(x.name || x.id).slice(0, 80), token: x.access_token }));
  return { box: { pages }, account: null, refreshed: null, expires: null };
}
async function socialCallback(env, owner, channel, url, req) {
  const finish = (status) =>
    new Response(null, { status: 303, headers: { ...head, Location: oauthIssuer + '/room?social=' + status + '&channel=' + channel + '#content-accounts' } });
  const p = url.searchParams, state = p.get('state') || '';
  if (url.search.length > 8192 || !/^[a-f0-9]{80}$/.test(state)) return finish('failed');
  const digest = await hash(state), processing = 'processing:' + digest, db = env.DB;
  // 같은 로그인 요청을 두 번 쓰지 못하게 먼저 표시를 바꾼다.
  const row = await first(
    db,
    'UPDATE ieum_social SET state_hash=?,state_until=? WHERE owner=? AND channel=? AND state_hash=? AND state_until>? RETURNING *',
    processing, stamp() + 90, owner, channel, digest, stamp(),
  );
  // 내가 누른 로그인인데 시간만 지났으면 늦었다고 알린다. 다시 쓴 것과 모르는 것은 실패다.
  if (!row) return finish((await first(db, 'SELECT 1 AS y FROM ieum_social WHERE owner=? AND channel=? AND state_hash=?', owner, channel, digest)) ? 'late' : 'failed');
  try {
    if (p.has('error')) return finish(p.get('error') === 'access_denied' ? 'cancelled' : 'failed');
    const code = (p.get('code') || '').replace(/#_$/, '');
    if (!code) return finish('failed');
    const senv = socialEnv(env, channel);
    const got = socialKeep(row, channel, await socialExchange(channel, await socialClientOf(senv, owner, row), code, state));
    if (got.box.pages?.length === 0) return finish('nopage');
    if (got.other) return finish((await socialStays(db, owner, channel)) ? 'kept' : 'other');
    const linked = await first(
      db,
      `UPDATE ieum_social SET token_box=?,account_id=?,account_name=?,connected_at=?,refreshed_at=?,expires_at=?,problem=NULL,
       state_hash=NULL,state_until=NULL WHERE owner=? AND channel=? AND state_hash=? AND client_box=? AND ${socialMayLink} RETURNING owner`,
      await driveBox(senv, owner, 'token', JSON.stringify(got.box)), got.account?.id ?? null, got.account?.name ?? null, stamp(),
      got.refreshed, got.expires, owner, channel, processing, row.client_box, got.account?.id ?? null, got.account?.name ?? null,
    );
    if (!linked && row.account_id && !(got.account && socialSame(row, channel, got.account)) && (await socialStays(db, owner, channel))) return finish('kept');
    // 확인 전이면 계정을 고를 때 적는다.
    if (linked && got.account) await securityLog(db, owner, 'social_on', req, { channel });
    return finish(!linked ? 'failed' : got.account ? 'connected' : 'choose');
  } catch {
    return finish('failed');
  } finally {
    await run(db, 'UPDATE ieum_social SET state_hash=NULL,state_until=NULL WHERE owner=? AND channel=? AND state_hash=?', owner, channel, processing);
  }
}
// GET /api/social/<곳>/callback 만 주소로 들어온다. 나머지는 모두 /api/content(JSON).
async function socialEndpoint(req, env, url) {
  const { owner } = viewer(req);
  ensure(url.origin === oauthIssuer, 403, '이음 주소를 확인하세요.');
  const channel = /^\/api\/social\/([a-z]+)\/callback$/.exec(url.pathname)?.[1];
  ensure(socialChannels.includes(channel), 404);
  ensure(req.method === 'GET', 405);
  return socialCallback(env, owner, channel, url, req);
}
// 올릴 곳을 확인하거나 고른다. 처음 연결은 계정이 하나뿐이어도 여기를 거쳐야 글이 올라간다.
async function socialPages(env, owner, channel, pick) {
  const senv = socialEnv(env, channel);
  const row = await socialRow(env.DB, owner, channel);
  ensure(row?.token_box, 409, { instagram: '인스타그램을', threads: '쓰레드를', facebook: '페이스북을', x: 'X를' }[channel] + ' 먼저 연결하세요.');
  // 계정이 하나인 열쇠(쓰레드, 예전 인스타그램)는 확인 전에만 목록이 있다. 같은 답을 두 번 눌러도 괜찮다.
  const box = await socialOpen(senv, owner, row), pages = box.pages ?? (box.me && (!row.account_id || String(pick) === row.account_id) ? [box.me] : null);
  ensure(pages, 409, '이 연결에는 계정이 하나뿐입니다. 다른 계정을 쓰려면 연결을 해제하고 다시 연결하세요.');
  if (pick !== undefined) {
    const page = pages.find((x) => x.id === String(pick));
    ensure(page, 400, '목록에 있는 ' + (channel === 'facebook' ? '페이지를' : '계정을') + ' 고르세요.');
    // 페이지마다 열쇠가 다르므로, 다른 곳으로 바꾸면 끊긴 표시를 지운다.
    const moved = await first(env.DB, `UPDATE ieum_social SET problem=CASE WHEN account_id=? THEN problem ELSE NULL END,account_id=?,account_name=?
      WHERE owner=? AND channel=? AND token_box=? AND ${socialMayMove} RETURNING owner`, page.id, page.id, page.name, owner, channel, row.token_box, page.id, page.name);
    ensure(moved, 409, (await socialStays(env.DB, owner, channel)) ?? socialMoved);
  }
  return pages.map(({ id, name }) => ({ id, name }));
}
// 연결 해제: 이음에 있는 열쇠를 지운다. forget이면 저장한 앱 번호·비밀도 지운다.
async function socialOff(db, owner, channel, forget) {
  // 게시 요청의 답을 잃은 글은 다른 계정으로 확인할 수 없다. 보낸 계정의 이름을 적어 사람에게 묻는다.
  const row = await socialRow(db, owner, channel);
  if (row?.account_id) await run(db, "UPDATE ieum_post_target SET status='check',lock_until=NULL,error=? WHERE owner=? AND channel=? AND status IN ('wait','working') AND container LIKE 'sent:%'", socialAsk(channel, row.account_name), owner, channel);
  await run(db, `UPDATE ieum_social SET token_box=NULL,account_id=NULL,account_name=NULL,connected_at=NULL,refreshed_at=NULL,expires_at=NULL,
    problem=NULL,state_hash=NULL,state_until=NULL${forget ? ',client_box=NULL' : ''} WHERE owner=? AND channel=?`, owner, channel);
}
async function socialAction(env, owner, data) {
  const { op, channel } = data;
  ensure(socialChannels.includes(channel), 400, '연결할 곳을 고르세요.');
  if (op === 'paste') await socialPaste(env, owner, channel, data);
  else if (op === 'off') await socialOff(env.DB, owner, channel, data.forget === true);
  else if (op === 'client') await socialClient(env, owner, channel, data);
  else if (op === 'start') return socialStart(env, owner, channel);
  else if (op === 'app') {
    // 번호만 준다. app은 메타 화면 바로가기에, apps는 시크릿을 다시 묻지 않아도 되는지 보는 데 쓴다.
    const apps = [...new Set((await socialApps(env, owner)).map((x) => x.id))];
    return { ok: true, app: apps[0] ?? null, apps };
  }
  else if (op === 'check') return { ok: true, ...(await socialCheck(env, owner, channel)), channels: await socialList(env.DB, owner, env) };
  else {
    ensure(['pages', 'page'].includes(op), 400);
    const pages = await socialPages(env, owner, channel, op === 'page' ? String(data.page ?? '') : undefined);
    return { ok: true, pages, channels: await socialList(env.DB, owner, env) };
  }
  return { ok: true, channels: await socialList(env.DB, owner, env) };
}
// 올라갔는지 모를 때 묻는 말. 지금 연결된 계정이 아니라 보낸 계정을 열어 봐야 한다.
const socialAsk = (channel, name) => (!name ? socialKinds[channel].name : channel === 'facebook' ? `페이스북 ‘${name}’ 페이지` : `${socialKinds[channel].name} @${name}`) + '에 올라갔는지 열어 보고 알려 주세요.';
const socialPickText = (channel) => ({ instagram: '인스타그램에 올릴 계정을', threads: '쓰레드에 올릴 계정을', facebook: '페이스북에 올릴 페이지를', x: 'X에 올릴 계정을' })[channel] + ' 먼저 고르세요. 콘텐츠 → 계정 연결에 있습니다.';
// 게시에 쓸 계정과 열쇠. kind는 그 열쇠가 통하는 서버다(인스타그램은 새 방식과 예전 방식이 다르다).
async function socialAccount(env, owner, channel) {
  if (channel === 'x') return xAccount(env, owner);
  const row = await socialRow(env.DB, owner, channel), kind = socialKinds[channel];
  if (row?.token_box && !row.account_id) throw new SocialIssue('auth', socialPickText(channel), 409);
  if (!row?.token_box) throw new SocialIssue('auth', socialAuthText(kind), 409);
  const box = await socialOpen(socialEnv(env, channel), owner, row);
  const token = box.token || box.pages?.find((x) => x.id === row.account_id)?.token;
  if (!token) throw new SocialIssue('auth', socialAuthText(kind), 409);
  return { id: row.account_id, name: row.account_name, token, kind: channel === 'instagram' && box.pages ? socialUnified : kind };
}
// 아직 계정을 고르지 않은 연결은 끊긴 것이 아니므로 표시하지 않는다.
async function socialBroken(db, owner, channel, message) {
  await run(db, 'UPDATE ieum_social SET problem=? WHERE owner=? AND channel=? AND token_box IS NOT NULL AND account_id IS NOT NULL', message, owner, channel);
}
// 올릴 준비가 됐는지 글을 올리지 않고 본다. why: null 괜찮음 · link 끊김 · write 권한 없음 · full 오늘 다 씀 · busy 지금은 모름
async function socialCheck(env, owner, channel) {
  if (channel === 'x') return xCheck(env, owner);
  const row = await socialRow(env.DB, owner, channel), me = await socialAccount(env, owner, channel);
  // 보는 사이 열쇠나 페이지가 바뀌었으면 새 연결에 끊김을 적지 않는다.
  const broken = async () => {
    await run(env.DB, 'UPDATE ieum_social SET problem=? WHERE owner=? AND channel=? AND token_box=? AND account_id=?', socialAuthText(socialKinds[channel]), owner, channel, row.token_box, me.id);
    return { why: 'link', left: null };
  };
  try {
    if (channel === 'facebook') {
      const app = await socialClientOf(socialEnv(env, channel), owner, row);
      const { data } = await socialCall(me.kind, 'GET', socialPath(me.kind, 'debug_token'), { input_token: me.token, access_token: app.id + '|' + app.secret });
      if (data?.is_valid === false) return await broken();
      return { why: !Array.isArray(data?.scopes) ? 'busy' : data.scopes.includes('pages_manage_posts') ? null : 'write', left: null };
    }
    const { data } = await socialCall(me.kind, 'GET', socialPath(me.kind, me.id + (channel === 'threads' ? '/threads_publishing_limit' : '/content_publishing_limit')), { fields: 'quota_usage,config', access_token: me.token });
    const q = Array.isArray(data) ? data[0] : null, total = Number(q?.config?.quota_total), used = Number(q?.quota_usage);
    if (!q) return { why: 'busy', left: null };
    const left = total > 0 && used >= 0 ? Math.max(0, total - used) : null;
    return { why: left === 0 ? 'full' : null, left };
  } catch (e) {
    if (!(e instanceof Issue)) throw e;
    if (e.why === 'auth' && channel !== 'facebook') return broken(); // 페이스북은 앱 비밀이 바뀐 것일 수 있다
    return { why: e.code === 403 ? 'write' : 'busy', left: null };
  }
}
// 60일 열쇠를 매주 늘린다. 실패하면 다음 날 다시 해 보고, 만료되면 다시 연결하라고 알린다.
async function socialRefresh(env, row) {
  if (row.channel === 'x') return xRefresh(env, row.owner);
  const { owner, channel } = row, kind = socialKinds[channel], senv = socialEnv(env, channel), now = stamp();
  // 겹쳐 실행돼도 한 번만 늘리도록 시각을 먼저 옮긴다(실패하면 하루 뒤 다시).
  const mine = await first(env.DB, 'UPDATE ieum_social SET refreshed_at=? WHERE owner=? AND channel=? AND token_box=? AND refreshed_at IS ? RETURNING owner',
    now - 6 * 86400, owner, channel, row.token_box, row.refreshed_at);
  if (!mine) return;
  try {
    const box = await socialOpen(senv, owner, row), { token } = box;
    const next = await socialCall(kind, 'GET', '/refresh_access_token', { grant_type: kind.refresh, access_token: token });
    const fresh = socialToken(next.access_token);
    await run(env.DB, 'UPDATE ieum_social SET token_box=?,refreshed_at=?,expires_at=?,problem=NULL WHERE owner=? AND channel=? AND token_box=?',
      await driveBox(senv, owner, 'token', JSON.stringify({ ...box, token: fresh })), now, now + socialMonths(next.expires_in), owner, channel, row.token_box);
  } catch (e) {
    if (e?.why === 'auth' || row.expires_at <= now) await socialBroken(env.DB, owner, channel, socialAuthText(kind));
  }
}
// 메타가 만든 것의 번호. 번호가 없으면 다음 단계로 가지 않는다.
const socialMade = (kind, data) => {
  const id = socialId(data.id);
  if (!id) throw new SocialIssue('retry', kind.name + '이(가) 번호를 주지 않았습니다. 다시 시도합니다.');
  return id;
};
// 사진을 몇 장씩 함께 보낸다. 순서는 그대로다.
async function socialEach(list, size, work) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(...(await Promise.all(list.slice(i, i + size).map(work))));
  return out;
}
const socialSleep = (ms) => new Promise((done) => setTimeout(done, ms));
// 준비 상자(container)의 상태를 읽는다. FINISHED가 될 때까지 잠깐 기다리고, 더 걸리면 다음 점검으로 넘긴다.
async function socialReady(kind, account, id) {
  const field = kind === socialKinds.threads ? 'status' : 'status_code';
  for (let i = 0; i < socialTiming.tries; i++) {
    if (i) await socialSleep(socialTiming.wait);
    const s = await socialCall(kind, 'GET', socialPath(kind, id), {
      fields: kind === socialKinds.threads ? 'status,error_message' : 'status_code,status',
      access_token: account.token,
    });
    if (['FINISHED', 'PUBLISHED'].includes(s[field])) return s[field];
    if (s[field] === 'EXPIRED') throw new SocialIssue('again', '준비한 글의 시간이 지나 다시 준비합니다.');
    if (s[field] === 'ERROR') {
      // 인스타그램은 이유를 'Error: 2207052 …'처럼 적어 준다.
      const known = socialReasons[/\b(2207\d{3})\b/.exec(String(s.status || s.error_message || ''))?.[1]];
      throw new SocialIssue(known?.[0] || 'again', known?.[1] || kind.name + '이(가) 글을 준비하지 못했습니다. 다시 시도합니다.');
    }
  }
  return null;
}
// 게시 한 번. 끝나면 {remote_id, url}, 더 기다려야 하면 null. keep(container)은 다음 단계 전에 DB에 적는다.
// 두 번 올라가지 않게: 게시 요청을 보내기 바로 전에 'sent:' 표시를 남긴다(인스타그램·쓰레드는 준비 상자 번호, 페이스북은 보낸 시각).
// 표시가 남아 있으면 올라갔을 수도 있는 글이다. 처음 보낸 것을 메타가 분명히 거절했을 때만 지운다.
// 앞서 보내고 답을 잃은 글(before)이면, 이번 거절은 그 글이 안 올라갔다는 뜻이 아니다. 새로 준비하지도 않는다.
const socialSent = (container) => String(container || '').startsWith('sent:');
async function socialSend(mark, keep, send, before = null) {
  await keep('sent:' + mark);
  try {
    return await send();
  } catch (e) {
    if (socialSent(before) && e.why === 'again') throw new SocialIssue('unsure', '앞서 보낸 글이 올라갔는지 확인하지 못했습니다.');
    if (!e.lost && !socialSent(before) && ['fix', 'limit', 'auth'].includes(e.why)) await keep(null);
    throw e;
  }
}
const socialSenders = {
  async instagram(kind, account, post, images, target, keep) {
    const token = { access_token: account.token };
    let box = target.container?.replace('sent:', '');
    if (!box) {
      const label = { caption: post.text, ...(post.ai ? { is_ai_generated: 'true' } : {}) };
      const make = async (params) => socialMade(kind, await socialCall(kind, 'POST', socialPath(kind, account.id + '/media'), { ...params, ...token }));
      const picture = (x) => ({ image_url: x.url, ...(x.alt ? { alt_text: x.alt } : {}) });
      if (images.length === 1) box = await make({ ...picture(images[0]), ...label });
      else {
        const children = await socialEach(images, 5, (x) => make({ ...picture(x), is_carousel_item: 'true' }));
        box = await make({ media_type: 'CAROUSEL', children: children.join(','), ...label });
      }
      await keep(box);
    }
    const ready = await socialReady(kind, account, box);
    if (!ready) return null;
    const latest = async () => {
      const list = await socialCall(kind, 'GET', socialPath(kind, account.id + '/media'), { fields: 'id,caption,permalink', limit: '10', ...token });
      // 페이스북 서버는 글을 돌려줄 때 @를 뺀다.
      const plain = (s) => String(s || '').replaceAll('@', '').trim();
      return (list.data || []).find((x) => plain(x.caption) === plain(post.text)) || {};
    };
    if (ready === 'PUBLISHED') {
      const found = await latest().catch(() => ({}));
      return { remote_id: socialId(found.id), url: found.permalink };
    }
    const id = socialId((await socialSend(box, keep, () => socialCall(kind, 'POST', socialPath(kind, account.id + '/media_publish'), { creation_id: box, ...token }), target.container)).id);
    const seen = await socialCall(kind, 'GET', socialPath(kind, id), { fields: 'permalink', ...token }).catch(() => ({}));
    return { remote_id: id, url: seen.permalink };
  },
  async threads(kind, account, post, images, target, keep) {
    const token = { access_token: account.token };
    let box = target.container?.replace('sent:', '');
    if (!box) {
      const label = { ...(post.text ? { text: post.text } : {}), ...(post.ai ? { is_made_with_ai: 'true' } : {}) };
      const make = async (params) => socialMade(kind, await socialCall(kind, 'POST', socialPath(kind, account.id + '/threads'), { ...params, ...token }));
      const picture = (x) => ({ media_type: 'IMAGE', image_url: x.url });
      if (!images.length) box = await make({ media_type: 'TEXT', ...label });
      else if (images.length === 1) box = await make({ ...picture(images[0]), ...label });
      else {
        const children = await socialEach(images, 5, (x) => make({ ...picture(x), is_carousel_item: 'true' }));
        box = await make({ media_type: 'CAROUSEL', children: children.join(','), ...label });
      }
      await keep(box);
    }
    const ready = await socialReady(kind, account, box);
    if (!ready) return null;
    const send = () => socialCall(kind, 'POST', socialPath(kind, account.id + '/threads_publish'), { creation_id: box, ...token });
    // 이미 올라간 상자로 다시 게시하면 쓰레드는 같은 글 번호를 돌려준다. 거절해도 글은 올라가 있으니 올린 것으로 끝낸다.
    const id = socialId((ready === 'PUBLISHED' ? await send().catch(() => ({})) : await socialSend(box, keep, send, target.container)).id);
    const seen = id ? await socialCall(kind, 'GET', socialPath(kind, id), { fields: 'permalink', ...token }).catch(() => ({})) : {};
    return { remote_id: id, url: seen.permalink };
  },
  async facebook(kind, account, post, images, target, keep) {
    const token = { access_token: account.token };
    const address = (id) => ({ remote_id: id, url: id ? 'https://www.facebook.com/' + id : null });
    const sent = Number(/^sent:(\d+)$/.exec(target.container || '')?.[1] || 0);
    if (sent) {
      // 보낸 뒤 답을 못 받았다. 페이지에 같은 글이 있는지 먼저 본다.
      const list = await socialCall(kind, 'GET', socialPath(kind, account.id + '/published_posts'), { fields: 'id,message,created_time', limit: '25', ...token });
      const same = (list.data || []).find((x) => post.text && String(x.message || '').trim() === post.text.trim() && Date.parse(x.created_time) / 1000 >= sent - 120);
      if (same) return address(socialId(same.id));
      throw new SocialIssue('unsure', '보낸 글을 페이지에서 찾지 못했습니다.');
    }
    const media = await socialEach(images, 3, async (x) => {
      const form = new FormData();
      form.set('source', new Blob([await x.bytes()], { type: x.mime }), 'image.' + (x.mime === 'image/png' ? 'png' : 'jpg'));
      form.set('published', 'false');
      if (x.alt) form.set('alt_text_custom', x.alt);
      form.set('access_token', account.token);
      return socialMade(kind, await socialCall(kind, 'POST', socialPath(kind, account.id + '/photos'), form));
    });
    const made = await socialSend(stamp(), keep, () => socialCall(kind, 'POST', socialPath(kind, account.id + '/feed'), {
      ...(post.text ? { message: post.text } : {}),
      ...Object.fromEntries(media.map((id, i) => ['attached_media[' + i + ']', JSON.stringify({ media_fbid: id })])),
      ...token,
    }));
    const id = socialId(made.id);
    // 번호 없는 답은 올라갔는지 알 수 없다. 표시를 남겨 다음에 페이지에서 찾아본다.
    if (!id) throw new SocialIssue('retry', kind.name + '의 답을 확인하지 못했습니다. 다시 확인합니다.');
    // 페이스북은 AI 표시를 올린 뒤에만 붙일 수 있다(2026-11 기준).
    if (post.ai && id) await socialCall(kind, 'POST', socialPath(kind, id), { is_ai_generated: 'true', ...token }).catch(() => {});
    return address(id);
  },
};
// 올린 글의 반응. 예: { likes: 12, comments: 3 }. 못 읽으면 null이고 게시에는 영향이 없다.
async function socialReaction(env, owner, channel, id) {
  if (channel === 'x') return xReaction(env, owner, id);
  const account = await socialAccount(env, owner, channel), { kind } = account, token = { access_token: account.token };
  const count = (v) => (Number.isSafeInteger(Number(v)) ? Number(v) : 0);
  if (channel === 'instagram') {
    const r = await socialCall(kind, 'GET', socialPath(kind, id), { fields: 'like_count,comments_count', ...token });
    return { likes: count(r.like_count), comments: count(r.comments_count) };
  }
  if (channel === 'threads') {
    const r = await socialCall(kind, 'GET', socialPath(kind, id + '/insights'), { metric: 'views,likes,replies', ...token });
    const of = (name) => count((r.data || []).find((x) => x.name === name)?.values?.[0]?.value);
    return { views: of('views'), likes: of('likes'), comments: of('replies') };
  }
  const r = await socialCall(kind, 'GET', socialPath(kind, id), { fields: 'reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0)', ...token });
  return { likes: count(r.reactions?.summary?.total_count), comments: count(r.comments?.summary?.total_count) };
}
