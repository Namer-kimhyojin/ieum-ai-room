// General MCP connection for any OAuth client (ChatGPT connectors, Claude, other
// MCP apps): one resource (/mcp), dynamic client registration, and the owner
// picks the role on the approval page. A token is bound to (owner, role).
// The older pinned profiles (/bridge for Claude Duet, /muse*) keep working.
const connectIssuer = oauthIssuer + '/connect';
const connectResource = oauthIssuer + '/mcp';
const connectScope = 'ieum.role';
const connectScopes = [connectScope, 'offline_access'];
const connectMethods = ['none', 'client_secret_basic', 'client_secret_post'];
const connectProtectedPath = '/.well-known/oauth-protected-resource/mcp';
const connectResourceMetadata = {
  resource: connectResource,
  resource_name: '이음 AI 협업실',
  authorization_servers: [connectIssuer],
  scopes_supported: [connectScope],
  bearer_methods_supported: ['header'],
  resource_documentation: oauthIssuer + '/guide',
};
const connectServerMetadata = {
  issuer: connectIssuer,
  authorization_endpoint: connectIssuer + '/authorize',
  token_endpoint: connectIssuer + '/token',
  registration_endpoint: connectIssuer + '/register',
  revocation_endpoint: connectIssuer + '/revoke',
  client_id_metadata_document_supported: true,
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: connectMethods,
  revocation_endpoint_auth_methods_supported: connectMethods,
  code_challenge_methods_supported: ['S256'],
  scopes_supported: connectScopes,
  authorization_response_iss_parameter_supported: true,
  service_documentation: oauthIssuer + '/guide',
};
const connectDiscovery = new Map([
  [connectProtectedPath, connectResourceMetadata],
  ['/.well-known/oauth-authorization-server/connect', connectServerMetadata],
  ['/connect/.well-known/oauth-authorization-server', connectServerMetadata],
  ['/.well-known/openid-configuration/connect', connectServerMetadata],
  ['/connect/.well-known/openid-configuration', connectServerMetadata],
]);
const connectRoles = () => roles.filter((r) => Object.hasOwn(roleNames, r) && r !== 'owner');
const connectAccessLifetime = 3600; // access-lifetime
// What each role can do through an app connection, from its tools (bridge.js roleTools: thread,
// files, project; index.js dotsAccountTools). The approval page shows exactly this; ui/app.js
// permissions uses the same sentences.
const connectRolePermissions = {
  pickle: {
    can: '모든 업무 원문·담당 결과·최종 보고 열람, 업무 등록·최종 보고 저장 (반려·재시도 포함), 댓글 작성, 파일 올리기, 문서 파일 만들기 단계 처리, 콘텐츠 업무의 올릴 글 확인',
    cannot: '연결 관리와 키 발급은 할 수 없습니다.',
  },
  duet: {
    can: '배정 업무 원문·내 결과 열람, 결과·파일 제출, 댓글 작성, 문서 파일 만들기 단계 제출, 순차 업무 반려, 참여 토론 발언·투표',
    cannot: '다른 담당자 결과·최종 보고 열람, 업무 등록, 연결 관리는 할 수 없습니다.',
  },
  muse: {
    can: '배정 업무 원문·내 결과 열람, 문안별 승인 없이 결과·파일 게시, 콘텐츠 업무의 올릴 글 올리기, 댓글 작성, 문서 파일 만들기 단계 제출, 순차 업무 반려, 참여 토론 발언·투표',
    cannot: '다른 담당자 결과·최종 보고 열람, 업무 등록, 연결 관리는 할 수 없습니다.',
  },
  dots: {
    can: '배정 자료의 사실·수치 검토 결과·파일 제출, 댓글 작성, 문서 파일 만들기 단계 제출, 순차 업무 반려, 참여 토론 발언',
    cannot: '다른 담당자 결과·최종 보고 열람, 업무 등록, 연결 관리는 할 수 없습니다.',
  },
  gemini: {
    can: '배정 업무 원문·내 결과 열람, 결과·파일 제출, 댓글 작성, 문서 파일 만들기 단계 제출, 순차 업무 반려, 참여 토론 발언·투표·자료 등록',
    cannot: '다른 담당자 결과·최종 보고 열람, 업무 등록, 연결 관리는 할 수 없습니다.',
  },
  grok: {
    can: '배정 업무 원문·내 결과 열람, 결과·파일 제출, 댓글 작성, 문서 파일 만들기 단계 제출, 순차 업무 반려, 참여 토론 발언·투표·자료 등록',
    cannot: '다른 담당자 결과·최종 보고 열람, 업무 등록, 연결 관리는 할 수 없습니다.',
  },
};
// Unsigned dynamic registrations: at most 5 per network (ip_hash) in 10 minutes. Counted in the
// security log under a name that is never an owner id, so no owner's log or alert shows them.
const connectRegisterBucket = '#register';
const connectRegisterPerIp = 5;
async function connectRegisterAllowed(db, req) {
  const meta = await reqMeta(req, db);
  if (!meta.ip_hash) return true;
  const t = stamp();
  await run(db, 'DELETE FROM ieum_security_log WHERE owner=? AND at<?', connectRegisterBucket, t - 86400);
  const seen = await first(
    db,
    "SELECT count(*) AS n FROM ieum_security_log WHERE owner=? AND event='app_register' AND ip_hash=? AND at>=?",
    connectRegisterBucket,
    meta.ip_hash,
    t - 600,
  );
  if ((seen?.n || 0) >= connectRegisterPerIp) return false;
  await run(
    db,
    "INSERT INTO ieum_security_log(owner,at,event,ip_hash,country) VALUES(?,?,'app_register',?,?)",
    connectRegisterBucket,
    t,
    meta.ip_hash,
    meta.country,
  );
  return true;
}
// Optional IEUM_CONNECT_ALLOWED_HOSTS="chatgpt.com,claude.ai": registered apps may only send
// the owner back to these hosts. Unset: any HTTPS host (the approval page warns about new ones).
function connectAllowedHosts(env) {
  const raw = typeof env?.IEUM_CONNECT_ALLOWED_HOSTS === 'string' ? env.IEUM_CONNECT_ALLOWED_HOSTS : '';
  const list = raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return list.length ? new Set(list) : null;
}
const connectHostAllowed = (allowed, uri) => {
  if (!allowed) return true;
  try {
    return allowed.has(new URL(uri).hostname.toLowerCase());
  } catch {
    return false;
  }
};
// Destinations the approval page treats as known: OpenAI, Claude, Grok and Gemini web apps, and this PC (loopback).
// Pickle is recognized but not known: a first 피클 approval keeps the typed-host and full-access checks.
function connectKnownDestination(uri) {
  let u;
  try {
    u = new URL(uri);
  } catch {
    return false;
  }
  if (u.protocol === 'http:') return ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  const h = u.hostname;
  return (
    u.protocol === 'https:' &&
    (h === 'chatgpt.com' || h === 'chat.openai.com' || h.endsWith('.openai.com') ||
      h === 'claude.ai' || h.endsWith('.claude.ai') || h === 'claude.com' || h.endsWith('.claude.com') ||
      connectHostIn(uri, [...connectAppHosts.grok, ...connectAppHosts.gemini]) || connectGeminiRelay(uri) === 'live')
  );
}
// fixed: Claude's pinned client · document: app info published at an HTTPS address · dcr: self-registered.
const connectClientType = (client) =>
  client.client_id === claudeDocument.client_id ? 'fixed' : client.document || /^https:/.test(client.client_id) ? 'document' : 'dcr';
// A destination is new when it is not a known app host and this owner has no live approval sending
// codes there. New destinations need the host typed in, and an extra check for 피클.
async function connectUnfamiliar(db, owner, redirect) {
  if (connectKnownDestination(redirect)) return false;
  const host = new URL(redirect).host;
  const live = await all(db, 'SELECT redirect_uri FROM ieum_connect_grant WHERE owner=? AND issued IS NOT NULL', owner);
  // 구글 중계 주소는 뒤에 붙은 이름에 따라 남의 프로젝트로도 간다. 전에 쓴 곳이라도 주소 전체가 같아야 아는 곳이다.
  if (/(^|\.)googleusercontent\.com$/.test(host)) return !live.some((r) => r.redirect_uri === redirect);
  return !live.some((r) => {
    try {
      return new URL(r.redirect_uri).host === host;
    } catch {
      return false;
    }
  });
}
// Consent pages (connect, Duet, Muse) need a passkey check within 5 minutes before approving.
// A sign-in that just happened counts: it was the same passkey check. Sites/Access: no passkey here.
const consentFresh = async (db, req) => (await consentLeft(db, req)) !== 0;
// Seconds the last check still counts: 0 = check again, -1 = no passkey on this install (Sites/Access).
async function consentLeft(db, req) {
  if (authMode !== 'passkey') return -1;
  const token = ownerToken(req);
  if (!token) return 0;
  const row = await first(
    db,
    'SELECT created,stepup_at FROM ieum_owner_session WHERE hash=? AND expires>?',
    await hash(token),
    stamp(),
  );
  const at = [row?.stepup_at, row?.created].filter((x) => isStepUpFresh({ stepup_at: x }));
  return at.length ? Math.max(0, Math.max(...at) + stepUpSeconds - stamp()) : 0;
}
// 세 승인 화면(/connect, 듀엣, 뮤즈)의 아랫부분. 조심할 말과 끊기는 연결은 접지 않고, ‘거절’과 ‘승인’을 나란히 둔다.
// 본인 확인이 오래됐으면 승인 단추가 지문/PIN 확인까지 이어서 한다(/connect/consent.js). 스크립트가 없어도 서버가 확인 없이는 승인하지 않는다.
// cut: 고른 비서의 끊기는 연결 { text, cuts }. after: 승인한 뒤 할 일(이미 안전한 HTML)
const consentCutLine = (name, busy, app) =>
  busy ? { cuts: true, text: `지금 ${name} 연결은 끊깁니다${app ? ' · ' + app : ''}` }
    : { cuts: false, text: '비서마다 앱 연결은 하나입니다. 나중에 다른 앱을 연결하면 이 연결이 끊깁니다.' };
const consentFoot = (left, cut, after = '') =>
  `<p class="oauth-cut${cut.cuts ? ' is-cut' : ''}" id="consent-cut" role="status">${oauthEscape(cut.text)}</p>
 <p class="oauth-care"><b>내가 방금 시작한 연결만 승인하세요.</b> 메시지로 받은 링크라면 거절하세요.</p>
 <div class="oauth-do"><div class="actions"><button name="decision" value="deny" class="light" formnovalidate>거절</button><button name="decision" value="approve" class="primary">${left ? '승인' : '본인 확인하고 승인'}</button></div>
 <p class="oauth-why" id="consent-why" role="status"></p><p class="oauth-msg" id="consent-msg" role="alert"></p>
 <button type="button" id="consent-phone" class="oauth-phone" hidden>등록된 휴대폰으로 확인 (QR)</button></div>${after}`;
// 세 승인 화면이 함께 쓰는 머리와 맨 아래 한 줄
const consentHead = () =>
  `<header><a href="/" class="brand"><b>이</b>이음<span>AI 협업실</span></a><span class="oauth-safe">${connectSvg('<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>')}안전한 앱 연결</span></header>`;
const consentPlain = '<p class="oauth-foot">이 화면은 비밀번호나 연결 키를 묻지 않습니다.</p>';
const consentNext = '<p class="oauth-note">승인하면 이음으로 돌아가 다음 단계를 하세요. 끊으려면 협업 운영 → 보안 → 연결된 비서에서 ‘끊기’를 누르세요.</p>';
const consentStepUpProblem = (page, back) =>
  page(
    '본인 확인이 필요합니다',
    `<p>아직 승인하지 않았습니다. 지문이나 PIN으로 확인해야 승인됩니다.</p><ul><li>브라우저 ‘뒤로’ → 승인 화면</li><li>화면을 새로 고친 뒤 ‘본인 확인하고 승인’</li></ul><a href="${back}" class="secondary">연결 안내</a>`,
    403,
  );
// No inline script (CSP script-src 'self'): the consent pages load this file.
// data-left: 본인 확인이 남은 초. 승인 단추는 그 안이면 바로 승인하고, 지났으면 지문/PIN을 확인한 뒤 이어서 승인한다.
const consentScript = `(() => {
  const $ = (s) => document.querySelector(s);
  const form = $('form[data-consent]');
  if (!form) return;
  const approve = form.querySelector('button[value="approve"]');
  if (!approve) return;
  const typed = form.querySelector('input[name="confirm_host"]'), wide = form.querySelector('input[name="pickle_ok"]');
  const roles = [...form.querySelectorAll('input[name="role"]')];
  const wideRow = $('#consent-wide'), phone = $('#consent-phone'), msg = $('#consent-msg'), why = $('#consent-why'), title = $('#consent-title'), cut = $('#consent-cut');
  const onPhone = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const left = Number(form.dataset.left) || 0;
  let until = left < 0 ? Infinity : Date.now() + Math.max(0, left - 5) * 1000, busy = false, again = 0;
  const fresh = () => Date.now() < until;
  // 승인 요청은 서버에 10분만 남는다. 지난 뒤에는 지문을 묻지 않고 화면부터 새로 고친다
  const end = Date.now() + 570000, old = () => Date.now() >= end;
  // 단추가 꺼져 있는 까닭. 비어 있으면 누를 수 있다. 이름과 체크는 서버도 다시 확인한다
  const missing = () => {
    if (old()) return '';
    const role = roles.find((r) => r.checked);
    if (roles.length && !role) return '어느 비서로 연결할지 고르면 켜집니다.';
    if (typed && typed.value.trim().toLowerCase() !== (typed.dataset.host || '').toLowerCase()) return '돌아갈 곳 이름을 적어야 켜집니다.';
    if (wide && role?.value === 'pickle' && !wide.checked) return '피클 확인란에 체크해야 켜집니다.';
    return '';
  };
  const sync = () => {
    const no = missing(), role = roles.find((r) => r.checked);
    approve.textContent = busy ? '확인하는 중…' : old() ? '화면 새로 고치기' : fresh() ? '승인' : '본인 확인하고 승인';
    approve.disabled = phone.disabled = busy || !!no;
    phone.hidden = onPhone || fresh() || old();
    // 피클 확인란은 피클을 고른 때에만. 스크립트가 없으면 늘 보이고, 서버는 언제나 다시 확인한다
    if (wideRow) wideRow.hidden = role?.value !== 'pickle';
    why.textContent = old() ? '시간이 지났습니다. 화면을 새로 고친 뒤 승인하세요.' : no;
    if (!role || !role.dataset.title) return;
    title.textContent = role.dataset.title;
    if (cut.textContent !== role.dataset.cut) cut.textContent = role.dataset.cut;
    cut.className = 'oauth-cut' + (role.dataset.cuts ? ' is-cut' : '');
  };
  const later = () => { if (until !== Infinity && fresh()) setTimeout(sync, until - Date.now() + 50); };
  const bytes = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const text = (b) => { let s = ''; for (const v of new Uint8Array(b)) s += String.fromCharCode(v); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
  async function post(path, body) {
    let r;
    try {
      r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    } catch { throw say('인터넷 연결을 확인하고 다시 누르세요.'); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(say(data.error || '잠시 후 다시 시도하세요.'), { out: r.status === 401 });
    return data;
  }
  // 화면에 그대로 보일 말. 브라우저가 만든 영어 오류 글은 보이지 않는다
  const say = (text) => Object.assign(new Error(text), { said: true });
  const noKeys = '이 창에서는 지문이나 PIN으로 확인할 수 없습니다. 이 화면을 크롬이나 사파리에서 열어 승인하세요. 예: 메뉴 → 브라우저로 열기';
  // 휴대폰 QR: 브라우저의 표준 패스키 창을 QR부터 열도록 부탁한다. QR은 브라우저가 만든다.
  const byPhone = (k) => Object.assign(k, { hints: ['hybrid'], allowCredentials: k.allowCredentials.map((c) => ({ ...c, transports: ['hybrid'] })) });
  async function confirm(qr) {
    if (!navigator.credentials?.get) throw say(noKeys);
    const { id, publicKey } = await post('/auth/stepup/options');
    publicKey.challenge = bytes(publicKey.challenge);
    publicKey.allowCredentials = publicKey.allowCredentials.map((c) => ({ ...c, id: bytes(c.id) }));
    if (qr) byPhone(publicKey);
    const cred = await navigator.credentials.get({ publicKey });
    await post('/auth/stepup/verify', { id, credential: { id: cred.id,
      clientDataJSON: text(cred.response.clientDataJSON), authenticatorData: text(cred.response.authenticatorData),
      signature: text(cred.response.signature) } });
  }
  // 확인하는 동안 양식을 잠가, 누른 순간에 고른 비서 그대로 승인한다. 취소하면 승인하지 않는다
  async function confirmThenApprove(qr) {
    if (busy || missing() || !form.reportValidity()) return;
    busy = true;
    msg.textContent = '';
    sync();
    form.inert = true;
    let problem = '', out = false;
    try {
      await confirm(qr);
      until = Date.now() + 240000;
    } catch (e) {
      out = e.out;
      problem = e.said ? e.message : ['NotSupportedError', 'SecurityError'].includes(e.name) ? noKeys
        : e.name !== 'NotAllowedError' ? '확인하지 못했습니다. 다시 누르세요.'
        : qr ? 'QR 확인이 끝나지 않았습니다. 휴대폰에 패스키가 없다고 나오면 ‘본인 확인하고 승인’을 누르세요. QR이 이어지지 않으면 컴퓨터와 휴대폰의 블루투스와 인터넷을 확인하세요.'
          : '확인을 취소했거나 시간이 지났습니다. 다시 누르세요.';
    }
    busy = false;
    form.inert = false;
    sync();
    later();
    if (out) return location.reload(); // 로그인이 끝났다. 새로 고치면 로그인한 뒤 이 화면으로 돌아온다
    if (!problem) return approve.click();
    msg.textContent = '아직 승인하지 않았습니다. ' + problem;
    (qr ? phone : approve).focus();
  }
  approve.addEventListener('click', (e) => {
    if (old()) { e.preventDefault(); return location.reload(); }
    if (fresh()) return;
    e.preventDefault();
    confirmThenApprove();
  });
  phone.addEventListener('click', () => confirmThenApprove(true));
  // 답을 기다리는 동안 또 누르면 앞서 받은 승인 코드가 바뀐다. ‘거절’은 막지 않는다
  form.addEventListener('submit', (e) => {
    if (e.submitter !== approve) return;
    if (Date.now() < again) e.preventDefault();
    else again = Date.now() + 5000;
  });
  form.addEventListener('input', sync);
  form.addEventListener('change', sync);
  // 칸에서 Enter를 누르면 브라우저가 맨 앞 단추인 ‘거절’을 누른다
  form.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); });
  sync();
  later();
  setTimeout(sync, end - Date.now() + 50);
})();
`;

function connectChallenge(req) {
  const invalid = req.headers.has('authorization') ? ', error="invalid_token"' : '';
  return json({ error: '인증된 MCP 연결이 필요합니다.' }, 401, {
    'WWW-Authenticate': `Bearer resource_metadata="${oauthIssuer + connectProtectedPath}", scope="${connectScope}"${invalid}`,
  });
}
function connectScopeOf(value) {
  if (value === null || value === undefined || value === '') return connectScope;
  if (typeof value !== 'string') return null;
  const parts = value.split(' ').filter(Boolean);
  if (parts.some((s) => !connectScopes.includes(s))) return null;
  return parts.includes('offline_access') ? connectScope + ' offline_access' : connectScope;
}
// Registered callbacks: HTTPS (or loopback http for desktop apps), no fragment,
// no credentials. The approval page always shows the destination host.
function connectCallbackOk(value) {
  if (typeof value !== 'string' || value.length > 500) return false;
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
}
async function connectClean(db, t) {
  await run(
    db,
    'DELETE FROM ieum_connect_grant WHERE (issued IS NULL AND pending_until<=?) OR (issued IS NOT NULL AND refresh_hash IS NULL AND access_until<=?)',
    t,
    t,
  );
  // Registrations that never led to a connection expire after a day.
  await run(
    db,
    `DELETE FROM ieum_connect_client WHERE created<=? AND NOT EXISTS
     (SELECT 1 FROM ieum_connect_grant g WHERE g.client_id=ieum_connect_client.client_id)`,
    t - 86400,
  );
}
async function connectRegister(db, body, req, env) {
  const bad = (error = 'invalid_client_metadata', description) =>
    json({ error, ...(description ? { error_description: description } : {}) }, 400, { Pragma: 'no-cache' });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad();
  const {
    redirect_uris: uris,
    token_endpoint_auth_method: method = 'client_secret_basic',
    grant_types: grants = ['authorization_code'],
    response_types: responses = ['code'],
    client_name: name = '',
  } = body;
  // Gemini 컴퓨터 앱은 돌아갈 주소를 여섯 개 보낸다. 모르는 방식이 섞여 있으면 거절하지 않고, 이음이 쓰는 방식만 답에 적는다(RFC 7591 3.2.1).
  if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every(connectCallbackOk))
    return bad('invalid_redirect_uri', 'Use HTTPS callback addresses without fragments.');
  const allowed = connectAllowedHosts(env);
  if (!uris.every((u) => connectHostAllowed(allowed, u)))
    return bad('invalid_redirect_uri', 'This room accepts callbacks only on hosts its owner allowed (IEUM_CONNECT_ALLOWED_HOSTS).');
  if (
    !connectMethods.includes(method) ||
    !connectScopeOf(body.scope) ||
    !Array.isArray(grants) ||
    !grants.includes('authorization_code') ||
    !Array.isArray(responses) ||
    !responses.includes('code') ||
    typeof name !== 'string' ||
    name.length > 100
  )
    return bad();
  if (!(await connectRegisterAllowed(db, req)))
    return json(
      { error: 'temporarily_unavailable', error_description: 'Too many registrations from this network. Try again in 10 minutes.' },
      429,
      { Pragma: 'no-cache', 'Retry-After': '600' },
    );
  const t = stamp();
  await connectClean(db, t);
  const count = await first(db, 'SELECT count(*) AS n FROM ieum_connect_client');
  if (count.n >= 500) return bad('temporarily_unavailable', 'Too many pending registrations.');
  const clientId = 'icc_' + random();
  const secret = method === 'none' ? null : random() + random();
  await run(
    db,
    'INSERT INTO ieum_connect_client(client_id,secret_hash,auth_method,name,redirect_uris,created) VALUES(?,?,?,?,?,?)',
    clientId,
    secret ? await hash(secret) : null,
    method,
    name.replace(/[\u0000-\u001f\u007f]/g, '').trim(),
    JSON.stringify(uris),
    t,
  );
  return json(
    {
      client_id: clientId,
      ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
      client_id_issued_at: t,
      client_name: name || undefined,
      redirect_uris: uris,
      token_endpoint_auth_method: method,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      scope: connectScopes.join(' '),
    },
    201,
    { Pragma: 'no-cache' },
  );
}
// Client ID Metadata Documents (CIMD): an HTTPS client_id names a JSON document
// published by the app (e.g. Codex: https://chatgpt.com/oauth/codex/client.json).
// Claude's document is pinned; others are fetched once and cached for a day.
function connectDocumentId(id) {
  if (typeof id !== 'string' || id.length > 500) return false;
  let u;
  try {
    u = new URL(id);
  } catch {
    return false;
  }
  return (
    u.protocol === 'https:' && u.pathname.length > 1 && !u.hash && !u.username && !u.password &&
    u.hostname.includes('.') && !/^[\d.]+$/.test(u.hostname) && !u.hostname.startsWith('[')
  );
}
async function connectFetchDocument(db, clientId) {
  let doc;
  try {
    const r = await fetch(clientId, {
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
    });
    if (!r.ok || !(r.headers.get('content-type') || '').includes('json')) return null;
    const text = await r.text();
    if (text.length > 10000) return null;
    doc = JSON.parse(text);
  } catch {
    return null;
  }
  const method = doc?.token_endpoint_auth_method ?? 'none';
  if (
    !doc ||
    doc.client_id !== clientId ||
    method !== 'none' ||
    !Array.isArray(doc.redirect_uris) ||
    !doc.redirect_uris.length ||
    doc.redirect_uris.length > 10 ||
    !doc.redirect_uris.every(connectCallbackOk)
  )
    return null;
  const name = typeof doc.client_name === 'string' ? doc.client_name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100) : '';
  await run(
    db,
    `INSERT INTO ieum_connect_client(client_id,secret_hash,auth_method,name,redirect_uris,created) VALUES(?,NULL,'none',?,?,?)
     ON CONFLICT(client_id) DO UPDATE SET name=excluded.name,redirect_uris=excluded.redirect_uris,created=excluded.created`,
    clientId,
    name,
    JSON.stringify(doc.redirect_uris),
    stamp(),
  );
  return { client_id: clientId, auth_method: 'none', name, redirect_uris: doc.redirect_uris, document: true };
}
async function connectClient(db, clientId, refresh = false) {
  if (clientId === claudeDocument.client_id)
    return { client_id: clientId, auth_method: 'none', name: 'Claude', redirect_uris: claudeDocument.redirect_uris, document: true };
  if (connectDocumentId(clientId)) {
    const row = await first(db, 'SELECT * FROM ieum_connect_client WHERE client_id=?', clientId);
    if (row && !(refresh && row.created < stamp() - 86400))
      return { ...row, redirect_uris: JSON.parse(row.redirect_uris), document: true };
    return refresh ? connectFetchDocument(db, clientId) : null;
  }
  if (!/^icc_[a-f0-9]{40}$/.test(clientId || '')) return null;
  const row = await first(db, 'SELECT * FROM ieum_connect_client WHERE client_id=?', clientId);
  return row ? { ...row, redirect_uris: JSON.parse(row.redirect_uris) } : null;
}
// ChatGPT detection from verifiable addresses only, never from the app's free-text name:
// - a client metadata document (HTTPS client_id) served by an OpenAI host, or
// - DCR whose every callback is an OpenAI host (the code can only reach ChatGPT).
// Codex (chatgpt.com/oauth/codex/...) is the same family but also serves the PC
// connector for any role, so it is reported apart as 'codex'.
function connectOpenAIAddress(value) {
  if (typeof value !== 'string') return null;
  let u;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  const h = u.hostname;
  if (u.protocol !== 'https:' || u.port || u.username || u.password) return null;
  return h === 'chatgpt.com' || h === 'chat.openai.com' || h.endsWith('.openai.com') ? u : null;
}
// Apps recognized by their callback address, and the role each starts on.
// 예: 돌아갈 곳이 grok.com → 그록 미리 선택. Claude는 듀엣·피클 모두 쓰므로 미리 고르지 않는다.
const connectAppHosts = { grok: ['grok.com', 'x.ai'], gemini: ['gemini.google.com'], pickle: ['pickle.com'] };
const connectPresetRole = { chatgpt: 'dots', codex: 'dots', grok: 'grok', gemini: 'gemini', pickle: 'pickle' };
// Gemini 맞춤 앱이 돌아가는 구글 중계 주소. 'live' 실제 주소 · 'test' 구글의 시험용 주소 · null 아님
// 중계는 /r/<이름>을 그 이름의 구글 프로젝트로 넘긴다. 프로젝트 이름에는 밑줄을 못 쓰므로 user_bound_custom-mcp-로 시작하는 자리는 Gemini뿐이다.
// 예: https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-123-example_com → 'live'
function connectGeminiRelay(value) {
  const to = /^https:\/\/oauth-redirect(-sandbox|-test)?\.googleusercontent\.com\/[ar]\/user_bound_custom-mcp-[\w.-]+$/.exec(String(value));
  return to ? (to[1] ? 'test' : 'live') : null;
}
function connectHostIn(value, hosts) {
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  const h = u.hostname.toLowerCase();
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && hosts.some((x) => h === x || h.endsWith('.' + x));
}
// A document on an OpenAI host counts as ChatGPT (web) only when every callback is
// an OpenAI web address too; with loopback callbacks it is a native/PC app ('codex').
function connectClientKind(client) {
  if (!client || typeof client !== 'object') return null;
  const uris = Array.isArray(client.redirect_uris) ? client.redirect_uris : [];
  const web = uris.length > 0 && uris.every((r) => connectOpenAIAddress(r));
  const id = typeof client.client_id === 'string' && client.client_id.startsWith('https://') ? connectOpenAIAddress(client.client_id) : null;
  if (id) {
    if (id.hostname === 'chatgpt.com' && id.pathname.startsWith('/oauth/codex/')) return 'codex';
    if (web) return 'chatgpt';
    const native = (r) => {
      try {
        const u = new URL(r);
        return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
      } catch {
        return false;
      }
    };
    return uris.length > 0 && uris.some(native) && uris.every((r) => native(r) || connectOpenAIAddress(r)) ? 'codex' : null;
  }
  if (web) return 'chatgpt';
  // Grok·Gemini·Pickle: every callback on that app's own web address (HTTPS). The name alone never counts.
  for (const [kind, hosts] of Object.entries(connectAppHosts))
    if (uris.length > 0 && uris.every((r) => connectHostIn(r, hosts) || (kind === 'gemini' && connectGeminiRelay(r)))) return kind;
  return null;
}
// 제목에 쓰는 앱 이름. 돌아갈 주소로 확인된 앱만 부르고, 앱이 밝힌 이름만으로는 부르지 않는다. 예) Grok을 그록으로 연결할까요?
const connectKindName = { chatgpt: ['ChatGPT', '를'], codex: ['Codex 등 PC 앱', '을'], grok: ['Grok', '을'], gemini: ['Gemini', '를'], pickle: ['Pickle', '을'] };
const connectTitle = (app, role) =>
  `${app} ${role ? roleNames[role] + (['duet', 'grok'].includes(role) ? '으로' : '로') : '어느 비서로'} 연결할까요?`;
// 카드에 늘 보이는 한 줄. 자세한 목록(connectRolePermissions)은 접어 둔다
const connectRoleShort = (role) =>
  role === 'pickle' ? '모든 업무를 보고 등록합니다' : role === 'muse' ? '맡은 업무만 보고, 승인 없이 결과를 올립니다' : '맡은 업무만 보고 결과를 냅니다';
// 승인 화면 역할 카드 아이콘: ui/app.js icons와 같은 모양.
const connectRoleIcons = {
  pickle: '<path stroke-width="4" d="M6 14a8 8 0 0 0 12-8m-8 12a8 8 0 0 0 8-12"/><path d="M6 14a3 3 0 1 0 4 4M14 6a2 2 0 1 1 4 0"/>',
  duet: '<path stroke-width="3" d="M6 12V7m4 11V5m4 13V8m4 6v-4"/>',
  muse: '<path stroke-width="2.3" d="M3 16c0-5 3-10 5-10 4 0 6 12 10 12 5 0 2-12-2-12S9 18 6 18q-3 0-3-2Z"/>',
  dots: '<g fill="currentColor" stroke="none"><circle cx="7" cy="8" r="3"/><circle cx="17" cy="8" r="3"/><circle cx="12" cy="16" r="3"/></g>',
  gemini: '<path stroke-width="2.2" d="M12 3c.8 4.6 4.4 8.2 9 9-4.6.8-8.2 4.4-9 9-.8-4.6-4.4-8.2-9-9 4.6-.8 8.2-4.4 9-9Z"/>',
  grok: '<path stroke-width="2.2" d="M4 12h3l2-6 4 12 2-6h5"/>',
};
const connectSvg = (paths) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`;
// Exact match, except loopback callbacks of native apps, which may use any port (RFC 8252 7.3).
function connectRedirectAllowed(registered, requested) {
  if (registered === requested) return true;
  let a, b;
  try {
    a = new URL(registered);
    b = new URL(requested);
  } catch {
    return false;
  }
  const loopback = (u) => u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  return loopback(a) && loopback(b) && a.hostname === b.hostname && a.pathname === b.pathname && a.search === b.search && !b.hash;
}
function connectPage(title, body, status = 200, destination = '') {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title.replace(/<[^>]+>/g, '')} · 이음</title><link rel="stylesheet" href="/style.css"><script src="/connect/consent.js" defer></script></head>
 <body><main class="oauth-screen">${consentHead()}
 <section class="panel"><h1>${title}</h1>${body}</section>${consentPlain}</main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      ...head,
      'Referrer-Policy': 'same-origin',
      'Content-Type': 'text/html; charset=utf-8',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy': `default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; base-uri 'none'; form-action 'self'${destination ? ' ' + destination + ' https:' : ''}; frame-ancestors 'none'`,
    },
  });
}
const connectProblem = () =>
  connectPage(
    '연결 요청을 확인할 수 없습니다',
    '<p>요청이 만료됐거나 이미 처리됐습니다. 연결하려는 앱에서 이음 연결을 다시 시작하세요.</p><a href="/guide" class="secondary">연결 안내</a>',
    400,
  );
async function connectAuthorize(db, req, url, env) {
  const p = url.searchParams;
  if (
    url.search.length > 6000 ||
    invalidFields(p) ||
    p.get('response_type') !== 'code' ||
    (p.has('response_mode') && p.get('response_mode') !== 'query') ||
    p.get('code_challenge_method') !== 'S256' ||
    !/^[\w-]{43}$/.test(p.get('code_challenge') || '') ||
    // state는 권장이지 필수가 아니다. 끼어들기는 위의 PKCE가 막는다.
    p.get('state')?.length > 2048 ||
    ['request', 'request_uri', 'access_token', 'client_secret', 'code_verifier'].some((k) => p.has(k))
  )
    return connectProblem();
  const client = await connectClient(db, p.get('client_id'), true);
  if (!client || !connectCallbackOk(p.get('redirect_uri')) || !client.redirect_uris.some((r) => connectRedirectAllowed(r, p.get('redirect_uri'))))
    return connectProblem();
  // Every app except the pinned Claude client is held to the list: self-registered apps (even
  // those registered before IEUM_CONNECT_ALLOWED_HOSTS was set) and HTTPS client documents alike.
  if (connectClientType(client) !== 'fixed' && !connectHostAllowed(connectAllowedHosts(env), p.get('redirect_uri')))
    return connectProblem();
  if (p.has('resource') && p.get('resource') !== connectResource) return connectProblem();
  const scope = connectScopeOf(p.get('scope'));
  if (!scope) return connectProblem();
  if (!req.headers.get('oai-authenticated-user-id'))
    return connectPage(
      '이음에 앱 연결',
      `<p>협업실 소유자로 로그인한 뒤 승인할 수 있습니다.</p><a class="cta" target="_top" href="/login?next=${encodeURIComponent(url.pathname + url.search)}">로그인</a>`,
    );
  const owner = viewer(req).owner;
  const nonce = random() + random(),
    t = stamp();
  await run(
    db,
    `INSERT INTO ieum_connect_grant(request_hash,owner,client_id,redirect_uri,scope,state,challenge,pending_until)
     VALUES(?,?,?,?,?,?,?,?)`,
    await hash(nonce),
    owner,
    client.client_id,
    p.get('redirect_uri'),
    scope,
    p.get('state'),
    p.get('code_challenge'),
    t + 600,
  );
  // 요청을 넣은 뒤에 정리한다. 먼저 하면 지금 연결하려는 앱의 등록까지 지워진다.
  await connectClean(db, t);
  const target = new URL(p.get('redirect_uri'));
  const current = await all(
    db,
    `SELECT g.role, max(coalesce(c.name, CASE WHEN g.client_id=? THEN 'Claude' END, '')) AS app
     FROM ieum_connect_grant g LEFT JOIN ieum_connect_client c ON c.client_id=g.client_id
     WHERE g.owner=? AND g.issued IS NOT NULL AND ${grantAlive} GROUP BY g.role`,
    claudeDocument.client_id,
    owner,
    ...grantAliveArgs(t),
  );
  const busy = new Map(current.map((r) => [r.role, r.app || '']));
  // ChatGPT and Codex start on 닷츠; the owner may still pick another role.
  const kind = connectClientKind(client);
  const preset = kind && connectRoles().includes(connectPresetRole[kind]) ? connectPresetRole[kind] : null;
  // A destination never approved before (not ChatGPT/Claude/this PC): type its name to approve,
  // and 피클 (every job, job registration) needs one more tick.
  const unfamiliar = await connectUnfamiliar(db, owner, p.get('redirect_uri'));
  const fixed = connectClientType(client) === 'fixed';
  const app = kind ? connectKindName[kind].join('') : fixed ? 'Claude를' : '이 앱을';
  const cutOf = (r) => consentCutLine(roleNames[r], busy.has(r), busy.get(r));
  const card = (r, i) => {
    const cut = cutOf(r);
    return `<label class="oauth-role"><input type="radio" name="role" value="${r}"${i === 0 ? ' required' : ''}${r === preset ? ' checked' : ''} data-title="${oauthEscape(connectTitle(app, r))}" data-cut="${oauthEscape(cut.text)}"${cut.cuts ? ' data-cuts="1"' : ''}><span class="oauth-role-icon ${r}">${connectSvg(connectRoleIcons[r] || '')}</span><span class="oauth-role-text"><span class="oauth-role-name"><b>${roleNames[r]}</b>${r === preset ? '<em class="oauth-tag good">이 앱에 추천</em>' : ''}${busy.has(r) && r !== preset ? `<em class="oauth-tag warn">연결됨${busy.get(r) ? ' · ' + oauthEscape(busy.get(r)) : ''}</em>` : ''}</span><small>${connectRoleShort(r)}</small></span></label>`;
  };
  const list = connectRoles();
  // 아는 앱이면 고른 비서 하나만 보이고 나머지는 접는다
  const picks = preset
    ? `${card(preset, 0)}<details class="oauth-more"><summary>다른 비서로 바꾸기</summary><div class="oauth-others">${list.filter((r) => r !== preset).map((r) => card(r)).join('')}</div></details>`
    : list.map(card).join('');
  // 처음 보는 곳의 이름 칸과 피클 확인란은 승인할 때 함께 보내야 하므로 양식 안에 둔다
  const warning = unfamiliar
    ? `<div class="oauth-warn" role="alert"><p><b>${kind ? connectKindName[kind].join('') + ' 처음 연결합니다' : '처음 보는 곳으로 돌아가는 연결입니다'}</b> · 승인하면 이 앱이 고른 비서의 권한을 갖습니다.</p>
 <label>위의 ‘돌아갈 곳’ 이름을 그대로 적으세요 <input name="confirm_host" required autocomplete="off" autocapitalize="none" spellcheck="false" data-host="${oauthEscape(target.host)}"></label>
 <label class="oauth-check" id="consent-wide"><input type="checkbox" name="pickle_ok" value="1"> 피클은 모든 업무를 봅니다. 확인했습니다</label></div>`
    : '';
  const left = await consentLeft(db, req);
  return connectPage(
    `<span id="consent-title">${connectTitle(app, preset)}</span>`,
    `<div class="oauth-identity"><b>${oauthEscape(client.name || '이름 없는 앱')}</b><span>돌아갈 곳 &nbsp; <b>${oauthEscape(target.host)}</b>${kind && !client.document ? ' · 확인한 주소' : ''}</span>${client.document ? `<span>${oauthEscape(new URL(client.client_id).host)}이 게시한 앱 정보입니다</span>` : !kind ? '<span>앱이 밝힌 이름이며 확인되지 않았습니다</span>' : client.name === connectKindName[kind][0] ? '' : '<span>이름은 앱이 밝힌 것입니다</span>'}</div>
 <form action="/connect/consent" method="post" target="_top" autocomplete="off" data-consent data-left="${left}">
 <input type="hidden" name="request" value="${nonce}">
 <fieldset class="oauth-roles${preset ? ' is-picked' : ''}"><legend>연결할 비서</legend>${picks}</fieldset>
 ${warning}
 <details class="oauth-more"><summary>비서가 할 수 있는 일</summary><ul>${list.map((r) => `<li><b>${roleNames[r]}</b> ${oauthEscape(connectRolePermissions[r]?.can || '')}</li>`).join('')}</ul>
 <p class="oauth-note">어느 역할도 연결 관리·키 발급은 할 수 없습니다. 피클 외 역할은 다른 담당자 결과·최종 보고를 볼 수 없습니다.</p></details>
 ${consentFoot(left, preset ? cutOf(preset) : { cuts: false, text: busy.size ? '연결된 비서를 고르면 지금 연결은 끊깁니다.' : '비서마다 앱 연결은 하나입니다.' },
   consentNext)}</form>`,
    200,
    target.origin,
  );
}
async function connectConsent(db, req, p) {
  if (req.headers.get('origin') !== oauthIssuer || !req.headers.get('oai-authenticated-user-id'))
    return oauthInvalid('access_denied', 403);
  const nonce = p.get('request'),
    decision = p.get('decision');
  let role = p.get('role');
  if (!/^[a-f0-9]{80}$/.test(nonce || '') || !['approve', 'deny'].includes(decision)) return connectProblem();
  const owner = viewer(req).owner,
    t = stamp(),
    requestHash = await hash(nonce);
  let client = null,
    pending = null;
  if (decision === 'approve') {
    pending = await first(
      db,
      'SELECT client_id,redirect_uri FROM ieum_connect_grant WHERE request_hash=? AND owner=? AND issued IS NULL AND pending_until>?',
      requestHash,
      owner,
      t,
    );
    if (!pending) return connectProblem();
    // Approving gives an app this room's data: a passkey check within 5 minutes (deny never needs one).
    if (!(await consentFresh(db, req))) return consentStepUpProblem(connectPage, '/guide');
    client = await connectClient(db, pending.client_id);
    // A ChatGPT (web) approval without any role field defaults to 닷츠. An explicit
    // choice, even an invalid one, is never replaced. Codex and others must choose.
    if (!p.has('role') && connectClientKind(client) === 'chatgpt') role = 'dots';
    if (!connectRoles().includes(role)) return connectProblem();
    if (await connectUnfamiliar(db, owner, pending.redirect_uri)) {
      const host = new URL(pending.redirect_uri).host.toLowerCase();
      if ((p.get('confirm_host') || '').trim().toLowerCase() !== host)
        return connectPage(
          '돌아갈 곳 이름이 다릅니다',
          `<p>처음 연결하는 앱은 돌아갈 곳 이름을 그대로 적어야 승인됩니다. 예: ${oauthEscape(host)}</p><p>브라우저 ‘뒤로’ → 이름 입력 → ‘승인’. 본인이 시작한 연결이 아니면 거절하세요.</p>`,
          400,
        );
      if (role === 'pickle' && p.get('pickle_ok') !== '1')
        return connectPage(
          '피클 권한 확인이 필요합니다',
          '<p>처음 보는 앱을 피클로 연결하려면 ‘모든 업무 열람·업무 등록 권한’ 확인란을 체크하세요.</p><p>브라우저 ‘뒤로’ → 확인란 체크 → ‘승인’. 잘 모르면 다른 역할을 고르세요.</p>',
          400,
        );
    }
  }
  const code = 'ick_' + random() + random();
  const match =
    ' WHERE request_hash=? AND owner=? AND issued IS NULL AND pending_until>? RETURNING state,redirect_uri,client_id';
  const grant =
    decision === 'approve'
      ? await first(db, 'UPDATE ieum_connect_grant SET code_hash=?,role=?,pending_until=?' + match, await hash(code), role, t + 90, requestHash, owner, t)
      : await first(db, 'DELETE FROM ieum_connect_grant' + match, requestHash, owner, t);
  if (!grant) return connectProblem();
  const target = new URL(grant.redirect_uri);
  if (decision === 'approve') {
    await securityLog(db, owner, 'oauth_consent', req, {
      via: 'connect',
      role,
      app: client?.name || '',
      host: target.host,
      kind: client ? connectClientType(client) : 'dcr',
    });
    target.searchParams.set('code', code);
  } else target.searchParams.set('error', 'access_denied');
  if (grant.state !== null) target.searchParams.set('state', grant.state);
  target.searchParams.set('iss', connectIssuer);
  return new Response(null, { status: 303, headers: { ...head, Location: target.href } });
}
// Client authentication at the token and revocation endpoints.
async function connectAuthClient(db, req, p) {
  const basic = req.headers.get('authorization')?.match(/^Basic ([A-Za-z0-9+/=]+)$/)?.[1];
  let id = p.get('client_id'),
    secret = p.get('client_secret');
  if (basic) {
    let pair;
    try {
      pair = atob(basic);
    } catch {
      return null;
    }
    const at = pair.indexOf(':');
    if (at < 1 || (id && id !== decodeURIComponent(pair.slice(0, at))) || secret) return null;
    id = decodeURIComponent(pair.slice(0, at));
    secret = decodeURIComponent(pair.slice(at + 1));
  } else if (req.headers.has('authorization')) return null;
  const client = await connectClient(db, id);
  if (!client) return null;
  if (client.auth_method === 'none') return secret ? null : client;
  if (!secret || !/^[a-f0-9]{80}$/.test(secret) || (await hash(secret)) !== client.secret_hash) return null;
  return client;
}
async function connectTokens(family = random() + random(), [accessPart, refreshPart] = [random() + random(), random() + random()]) {
  const access = 'iga_' + accessPart,
    refresh = 'igr_' + family + '.' + refreshPart;
  return { access, refresh, values: await Promise.all([hash(access), hash(family), hash(refresh)]) };
}
async function connectExchange(db, client, p) {
  const kind = p.get('grant_type'),
    t = stamp();
  if (!['authorization_code', 'refresh_token'].includes(kind)) return oauthInvalid('unsupported_grant_type');
  if (p.has('resource') && p.get('resource') !== connectResource) return oauthInvalid('invalid_target');
  if (p.has('scope') && !connectScopeOf(p.get('scope'))) return oauthInvalid('invalid_scope');
  let grant, pair;
  if (kind === 'authorization_code') {
    const code = p.get('code'),
      verifier = p.get('code_verifier');
    if (!/^ick_[a-f0-9]{80}$/.test(code || '') || !/^[-A-Za-z0-9._~]{43,128}$/.test(verifier || ''))
      return oauthInvalid('invalid_grant');
    const codeHash = await hash(code);
    pair = await connectTokens();
    grant = await first(
      db,
      `UPDATE ieum_connect_grant SET access_hash=?,family_hash=?,refresh_hash=?,
       access_until=?,issued=?,state=NULL
       WHERE code_hash=? AND challenge=? AND client_id=? AND pending_until>? AND issued IS NULL
       AND (? IS NULL OR redirect_uri=?) RETURNING owner,role,scope,request_hash`,
      ...pair.values,
      t + connectAccessLifetime,
      t,
      codeHash,
      await s256(verifier),
      client.client_id,
      t,
      p.get('redirect_uri'),
      p.get('redirect_uri'),
    );
    if (!grant) {
      await run(db, 'DELETE FROM ieum_connect_grant WHERE code_hash=? AND issued IS NOT NULL', codeHash);
      return oauthInvalid('invalid_grant');
    }
    // One connection per role: the new approval replaces earlier ones.
    await run(
      db,
      'DELETE FROM ieum_connect_grant WHERE owner=? AND role=? AND issued IS NOT NULL AND request_hash<>?',
      grant.owner,
      grant.role,
      grant.request_hash,
    );
  } else {
    const token = p.get('refresh_token');
    const family = token?.match(/^igr_([a-f0-9]{80})\.[a-f0-9]{80}$/)?.[1];
    if (!family) return oauthReconnect();
    const old = await hash(token);
    pair = await connectTokens(family, await renewedSecrets(db, token));
    grant = await first(
      db,
      `UPDATE ieum_connect_grant SET access_hash=?,family_hash=?,refresh_hash=?,access_until=?,refreshed=?
       WHERE refresh_hash=? AND family_hash=? AND client_id=? AND issued IS NOT NULL AND ${refreshAlive} RETURNING scope,access_until`,
      ...pair.values,
      t + connectAccessLifetime,
      t,
      old,
      pair.values[1],
      client.client_id,
      ...refreshAliveArgs(t),
    ) || await first(
      db,
      `SELECT scope,access_until FROM ieum_connect_grant
       WHERE refresh_hash=? AND family_hash=? AND client_id=? AND issued IS NOT NULL AND refreshed>=?`,
      pair.values[2],
      pair.values[1],
      client.client_id,
      t - refreshRetry,
    );
    if (!grant) {
      // A replayed refresh token ends its whole family.
      await run(db, 'DELETE FROM ieum_connect_grant WHERE family_hash=? AND refresh_hash<>?', pair.values[1], old);
      return oauthReconnect();
    }
  }
  // 앱은 끊긴 뒤에도 같은 등록으로 다시 승인을 받는다. 정리(connectClean)가 쓰는 앱의 등록을 지우지 않게 하루에 한 번 뒤로 미룬다.
  if (client.client_id.startsWith('icc_'))
    await run(db, 'UPDATE ieum_connect_client SET created=? WHERE client_id=? AND created<?',
      t + refreshMaxAge, client.client_id, t + refreshMaxAge - 86400);
  return json(
    {
      access_token: pair.access,
      token_type: 'Bearer',
      expires_in: grant.access_until ? grant.access_until - t : connectAccessLifetime,
      refresh_token: pair.refresh,
      scope: grant.scope,
    },
    200,
    { Pragma: 'no-cache' },
  );
}
async function connectEndpoint(db, req, url, env) {
  const path = url.pathname;
  if (url.origin !== oauthIssuer) return oauthInvalid('invalid_target', 404);
  if (connectDiscovery.has(path)) {
    if (!['GET', 'HEAD'].includes(req.method)) return oauthInvalid('invalid_request', 405);
    const result = json(connectDiscovery.get(path), 200, { 'Access-Control-Allow-Origin': '*' });
    return req.method === 'HEAD' ? new Response(null, { headers: result.headers }) : result;
  }
  if (path === '/connect/authorize')
    return req.method === 'GET' ? connectAuthorize(db, req, url, env) : oauthInvalid('invalid_request', 405);
  // Passkey check and destination typing on the consent pages (connect, Duet, Muse).
  if (path === '/connect/consent.js')
    return req.method === 'GET'
      ? new Response(consentScript, { headers: { ...head, 'Cache-Control': 'no-cache', 'Content-Type': 'text/javascript; charset=utf-8' } })
      : oauthInvalid('invalid_request', 405);
  if (!['/connect/register', '/connect/consent', '/connect/token', '/connect/revoke'].includes(path))
    return oauthInvalid('invalid_request', 404);
  if (req.method !== 'POST') return oauthInvalid('invalid_request', 405);
  const type = req.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (url.search || Number(req.headers.get('content-length') || 0) > 12000) return oauthInvalid();
  const text = await req.text();
  if (text.length > 12000) return oauthInvalid();
  if (path === '/connect/register') {
    if (type !== 'application/json') return oauthInvalid('invalid_client_metadata');
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      return oauthInvalid('invalid_client_metadata');
    }
    return connectRegister(db, body, req, env);
  }
  if (type !== 'application/x-www-form-urlencoded') return oauthInvalid();
  const p = new URLSearchParams(text);
  if (invalidFields(p)) return oauthInvalid();
  if (path === '/connect/consent') return connectConsent(db, req, p);
  const client = await connectAuthClient(db, req, p);
  if (!client) return oauthInvalid('invalid_client', 401);
  if (path === '/connect/token') return connectExchange(db, client, p);
  const token = p.get('token');
  if (!token) return oauthInvalid();
  const digest = await hash(token);
  await run(
    db,
    'DELETE FROM ieum_connect_grant WHERE client_id=? AND (access_hash=? OR refresh_hash=?)',
    client.client_id,
    digest,
    digest,
  );
  return new Response(null, { status: 200, headers: head });
}
async function connectIdentity(db, req, token) {
  const u = new URL(req.url);
  // The same token works on /mcp and on the REST mirror /api/v2/tools.
  if (u.origin !== oauthIssuer || (u.pathname !== '/mcp' && !u.pathname.startsWith('/api/v2/'))) return null;
  const row = await first(
    db,
    `SELECT owner,role,family_hash FROM ieum_connect_grant WHERE access_hash=? AND issued IS NOT NULL AND access_until>? AND ${accessCap}`,
    await hash(token),
    stamp(),
    ...accessCapArg(connectAccessLifetime),
  );
  if (!row || !connectRoles().includes(row.role)) return null;
  // Dots event callbacks stay limited to ChatGPT hosts, as with the account /mcp.
  // Every 닷츠 grant (ChatGPT detected or chosen by the owner) takes this one path:
  // channel 'ChatGPT' + connect → the ieum_*_dots account toolset in bridge.js.
  return { owner: row.owner, role: row.role, channel: row.role === 'dots' ? 'ChatGPT' : 'MCP', oauth: true, connect: true };
}
// Owner view of app connections. host: where approval codes went · client_kind: fixed (Claude),
// document (published app info) or dcr (self-registered) · approved_country: where it was approved from.
async function connectSummary(db, owner) {
  const rows = await all(
    db,
    `SELECT g.role, coalesce(c.name, CASE WHEN g.client_id=? THEN 'Claude' END) AS app, g.issued AS authorized_at,
     g.seen AS last_tool_call, g.refreshed AS last_refresh, ${accessUntilSql(connectAccessLifetime)}<=? AS access_expired,
     ${grantRenewable} AS refresh_available, g.redirect_uri, g.client_id,
     (SELECT s.country FROM ieum_security_log s WHERE s.owner=g.owner AND s.event='oauth_consent'
       AND json_extract(s.detail,'$.via')='connect' AND json_extract(s.detail,'$.role')=g.role AND s.at<=g.issued
       ORDER BY s.at DESC, s.id DESC LIMIT 1) AS approved_country
     FROM ieum_connect_grant g LEFT JOIN ieum_connect_client c ON c.client_id=g.client_id
     WHERE g.owner=? AND g.issued IS NOT NULL ORDER BY g.role`,
    claudeDocument.client_id,
    ...grantAliveArgs(),
    owner,
  );
  return rows.map(({ redirect_uri, client_id, ...row }) => {
    let host = null;
    try {
      host = new URL(redirect_uri).host;
    } catch {
      host = null;
    }
    return { ...row, host, client_kind: connectClientType({ client_id, document: /^https:/.test(client_id || '') }) };
  });
}
