// This is a delegation endpoint for the hosted Claude client, not a login
// provider. Sign-in and the site-scoped owner ID are always provided by Sites.
// Pin one reviewed client document and its callback. Never resolve an arbitrary
// client_id URL or reflect a supplied redirect target.
const oauthIssuer = 'https://ieum.example.invalid';
const duetResource = oauthIssuer + '/bridge';
const duetClient = claudeDocument.client_id;
const duetCallback = claudeDocument.redirect_uris[0];
const duetScope = 'ieum.duet';
const oauthScopes = [duetScope, 'offline_access'];
const accessLifetime = 3600; // access-lifetime
// Every app connection (Duet, Muse, /connect apps) refreshes its one-hour access token.
// A refresh token family ends 90 days after approval or after 30 days without a refresh.
// refresh_floor is the day migration 0037 ran, so earlier approvals count from then.
const refreshMaxAge = 90 * 86400,
  refreshIdle = 30 * 86400;
const refreshAlive =
  'max(issued,coalesce(refresh_floor,0))>? AND max(coalesce(refreshed,issued),coalesce(refresh_floor,0))>?';
const refreshAliveArgs = (t) => [t - refreshMaxAge, t - refreshIdle];
// Access tokens live `lifetime` seconds after issue or refresh. Tokens minted before migration 0037
// (refresh_floor; up to 10 years) keep working for legacyAccessGrace after it, so a connected app
// (e.g. Codex for Dots) is not cut at deploy; its first refresh moves it to the one-hour rule.
// legacyAccessGrace < refreshIdle, so an app that refreshes on the final 401 still can.
// Connections without refresh end refreshMaxAge after approval (or after 0037).
const legacyAccessGrace = 14 * 86400;
const accessCap =
  '((refresh_hash IS NULL AND max(issued,coalesce(refresh_floor,0))>?) OR coalesce(refreshed,issued)>?' +
  ' OR (coalesce(refreshed,issued)<refresh_floor AND refresh_floor>?))';
const accessCapArg = (lifetime, t = stamp()) => [t - refreshMaxAge, t - lifetime, t - legacyAccessGrace];
const accessUntilSql = (lifetime) =>
  'CASE WHEN refresh_hash IS NULL THEN min(access_until,max(issued,coalesce(refresh_floor,0))+' +
  refreshMaxAge +
  ') WHEN coalesce(refreshed,issued)<refresh_floor THEN min(access_until,max(refresh_floor+' +
  legacyAccessGrace +
  ',coalesce(refreshed,issued)+' +
  Number(lifetime) +
  ')) ELSE min(access_until,coalesce(refreshed,issued)+' +
  Number(lifetime) +
  ') END';
// 갱신할 때와 같은 잣대(refreshAlive)로 센다. 그래야 화면·배정·자동 실행이 끝난 연결을 살아 있다고 하지 않는다.
const grantRenewable = `(refresh_hash IS NOT NULL AND ${refreshAlive})`;
const grantAlive = `(${accessUntilSql(accessLifetime)}>? OR ${grantRenewable})`;
const grantAliveArgs = (t = stamp()) => [t, ...refreshAliveArgs(t)];
// 갱신 답을 놓쳤거나 두 곳이 함께 갱신한 앱은 같은 갱신 토큰을 곧바로 다시 보낸다. 이 시간 안에는 같은 새 토큰을 준다.
const refreshRetry = 60;
// 새 토큰은 이 설치본만 아는 값(ieum_security_salt)과 옛 토큰으로 만든다. 옛 토큰만으로는 만들 수 없고, DB에는 지금처럼 해시만 남는다.
async function renewedSecrets(db, old) {
  const key = await securityKey(db);
  if (!key) return [random() + random(), random() + random()];
  const parts = await Promise.all([0, 1, 2].map((n) =>
    crypto.subtle.sign('HMAC', key, new TextEncoder().encode('refresh ' + n + ' ' + old))));
  const hex = parts.flatMap((p) => [...new Uint8Array(p)]).map((b) => b.toString(16).padStart(2, '0')).join('');
  return [hex.slice(0, 80), hex.slice(80, 160)];
}
const protectedPath = '/.well-known/oauth-protected-resource/bridge';
const duetMetadata = {
  resource: duetResource,
  resource_name: '이음 · 듀엣',
  authorization_servers: [oauthIssuer],
  scopes_supported: [duetScope],
  bearer_methods_supported: ['header'],
  resource_documentation: oauthIssuer + '/guide#duet',
};
const issuerMetadata = {
  issuer: oauthIssuer,
  authorization_endpoint: oauthIssuer + '/oauth/authorize',
  token_endpoint: oauthIssuer + '/oauth/token',
  revocation_endpoint: oauthIssuer + '/oauth/revoke',
  client_id_metadata_document_supported: true,
  response_types_supported: ['code'],
  response_modes_supported: ['query'],
  grant_types_supported: ['authorization_code', 'refresh_token'],
  token_endpoint_auth_methods_supported: ['none'],
  revocation_endpoint_auth_methods_supported: ['none'],
  code_challenge_methods_supported: ['S256'],
  scopes_supported: oauthScopes,
  authorization_response_iss_parameter_supported: true,
  service_documentation: oauthIssuer + '/guide#duet',
};
const oauthInvalid = (error = 'invalid_request', status = 400) =>
  json({ error }, status, { Pragma: 'no-cache' });
// A rejected refresh is terminal for this credential. Keep the same wire
// response for expired, revoked and replayed grants, without identifying an
// account or disclosing whether the grant ever existed.
function oauthReconnect() {
  return json(
    {
      error: 'invalid_grant',
      error_description: 'Reconnect through OAuth. Do not retry this token or switch credentials.',
      reauthorization_required: true,
      retryable: false,
    },
    400,
    { Pragma: 'no-cache' },
  );
}
function bridgeChallenge(req) {
  const current = new URL(req.url).origin === oauthIssuer;
  const invalid = req.headers.has('authorization') ? ', error="invalid_token"' : '';
  return json({ error: '인증된 MCP 연결이 필요합니다.' }, 401, {
    'WWW-Authenticate': current
      ? `Bearer resource_metadata="${oauthIssuer + protectedPath}", scope="${duetScope}"${invalid}`
      : 'Bearer realm="ieum"',
  });
}
function invalidFields(params) {
  const keys = [...params.keys()];
  return (
    new Set(keys).size !== keys.length ||
    keys.some((k) => !k) ||
    [...params.values()].some((v) => /[\u0000-\u001f\u007f]/.test(v))
  );
}
function requestScope(value) {
  if (value === null || value === '') return duetScope;
  const parts = value.split(' ').filter(Boolean);
  if (!parts.includes(duetScope) || !parts.every((s) => oauthScopes.includes(s))) return null;
  return oauthScopes.filter((s) => parts.includes(s)).join(' ');
}
const oauthEscape = (val) =>
  String(val).replace(
    /[<>&"']/g,
    (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' })[c],
  );
function approvalPage(title, body, status = 200) {
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · 이음</title><link rel="stylesheet" href="/style.css"><script src="/connect/consent.js" defer></script></head>
 <body><main class="oauth-screen"><header><a href="/" class="brand"><b>이</b>이음<span>AI 협업실</span></a><span>OAuth 2.1</span></header>
 <section class="panel"><h1>${title}</h1>${body}</section><p class="oauth-foot">본인이 Claude에서 시작한 요청만 승인하세요. 비밀번호나 연결 키를 입력할 필요가 없습니다.</p></main></body></html>`;
  return new Response(html, {
    status,
    headers: {
      ...head,
      'Referrer-Policy': 'same-origin',
      'Content-Type': 'text/html; charset=utf-8',
      'X-Frame-Options': 'DENY',
      'X-Robots-Tag': 'noindex, nofollow',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; base-uri 'none'; form-action 'self' https://claude.ai https:; frame-ancestors 'none'",
    },
  });
}
function oauthProblem() {
  return approvalPage(
    '연결 요청을 확인할 수 없습니다',
    '<p>요청이 만료됐거나 설정이 일치하지 않습니다. Claude에서 이음 연결을 다시 시작하세요.</p><a href="/guide#duet" class="secondary">듀엣 연결 안내</a>',
    400,
  );
}
async function beginDuetConsent(db, req, url) {
  const params = url.searchParams;
  if (
    url.search.length > 6000 ||
    invalidFields(params) ||
    params.get('client_id') !== duetClient ||
    params.get('redirect_uri') !== duetCallback ||
    params.get('response_type') !== 'code' ||
    (params.has('response_mode') && params.get('response_mode') !== 'query') ||
    params.get('code_challenge_method') !== 'S256' ||
    !/^[\w-]{43}$/.test(params.get('code_challenge') || '') ||
    !params.get('state') ||
    params.get('state').length > 2048 ||
    ['request', 'request_uri', 'access_token', 'client_secret', 'code_verifier'].some((k) => params.has(k))
  )
    return oauthProblem();
  if (params.get('resource') !== duetResource) return oauthInvalid('invalid_target');
  const scope = requestScope(params.get('scope'));
  if (!scope) return oauthInvalid('invalid_scope');
  if (!req.headers.get('oai-authenticated-user-id')) {
    const back = encodeURIComponent(url.pathname + url.search);
    return approvalPage(
      '듀엣을 이음에 연결',
      '<p>듀엣에 연결할 협업실에 로그인하세요. 로그인 후 권한을 확인하고 승인할 수 있습니다.</p><a class="cta" target="_top" href="/signin-with-chatgpt?return_to=' +
        back +
        '">ChatGPT로 로그인</a>',
    );
  }
  const owner = viewer(req).owner;
  const email = req.headers.get('oai-authenticated-user-email');
  const nonce = random() + random(),
    t = stamp();
  // Store no credential in the page URL. Each form is bound to its owner and can be submitted only once.
  await run(db, 'DELETE FROM ieum_duet_oauth WHERE issued IS NULL AND pending_until<=?', t);
  await run(
    db,
    `INSERT INTO ieum_duet_oauth(request_hash,owner,client_id,resource,scope,state,challenge,pending_until)
 VALUES(?,?,?,?,?,?,?,?)`,
    await hash(nonce),
    owner,
    duetClient,
    duetResource,
    scope,
    params.get('state'),
    params.get('code_challenge'),
    t + 600,
  );
  const fresh = await consentFresh(db, req);
  return approvalPage(
    '듀엣에 권한을 허용할까요?',
    `<p>Claude에서 듀엣이 내 협업실의 배정 업무를 처리할 수 있습니다.</p>
 <div class="oauth-identity"><b>Claude · 듀엣</b><span>돌아갈 곳 &nbsp; claude.ai</span>${email ? '<span>이음 계정 &nbsp; ' + oauthEscape(email) + '</span>' : ''}</div>
 <ul><li>배정된 업무의 제목, 원문, 진행 상태와 듀엣이 제출한 결과 조회</li><li>준비 사항과 검토 결과 제출</li><li>순차 협업에서 이후 담당자에게 검토 자료 전달, 문제 기록과 재시도 시각 이후 조회 시 재개</li><li>참여자로 지정된 토론의 자료와 발언, 최종 보고 조회 및 본인 발언·투표 등록</li></ul>
 <p>순차 협업은 듀엣 차례부터 보입니다. 업무함의 다른 담당자 제출 결과와 업무 최종 보고는 볼 수 없으며, 업무 등록과 연결 관리 권한도 없습니다.</p>
 <p>Claude는 연결을 갱신할 수 있습니다. 새로 승인하면 이전 듀엣 OAuth 연결은 끊깁니다. 이음의 ‘협업 운영 → 비서 연결’에서 언제든 해제할 수 있습니다. 반복 실행은 Claude에서 따로 설정하세요.</p>
 <form action="/oauth/consent" method="post" target="_top" autocomplete="off" data-consent>
 <input type="hidden" name="request" value="${nonce}">
 ${fresh ? '' : consentStepUpBlock()}
 <div class="actions"><button name="decision" value="deny" class="light">거절</button><button name="decision" value="approve" class="primary">듀엣 연결 승인</button></div></form>`,
  );
}
async function completeConsent(db, req, p) {
  if (req.headers.get('origin') !== oauthIssuer || !req.headers.get('oai-authenticated-user-id'))
    return oauthInvalid('access_denied', 403);
  const nonce = p.get('request'),
    decision = p.get('decision');
  if (!/^[a-f0-9]{80}$/.test(nonce || '') || !['approve', 'deny'].includes(decision)) return oauthProblem();
  const owner = viewer(req).owner,
    requestHash = await hash(nonce),
    t = stamp();
  // Approving needs a passkey check within 5 minutes (connect.js consentFresh); denying never does.
  if (decision === 'approve' && !(await consentFresh(db, req))) return consentStepUpProblem(approvalPage, '/guide#duet');
  const code = 'ic_' + random() + random();
  const match =
    ' WHERE request_hash=? AND owner=? AND issued IS NULL AND pending_until>? RETURNING state';
  const grant =
    decision === 'approve'
      ? await first(
          db,
          'UPDATE ieum_duet_oauth SET code_hash=?,pending_until=?' + match,
          await hash(code),
          t + 90,
          requestHash,
          owner,
          t,
        )
      : await first(db, 'DELETE FROM ieum_duet_oauth' + match, requestHash, owner, t);
  if (!grant) return oauthProblem();
  if (decision === 'approve') await securityLog(db, owner, 'oauth_consent', req, { role: 'duet', app: 'Claude' });
  const target = new URL(duetCallback);
  if (decision === 'approve') target.searchParams.set('code', code);
  else target.searchParams.set('error', 'access_denied');
  target.searchParams.set('state', grant.state);
  target.searchParams.set('iss', oauthIssuer);
  return new Response(null, { status: 303, headers: { ...head, Location: target.href } });
}
async function s256(verifier) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}
async function makeDuetTokens(family = random() + random(), [accessPart, refreshPart] = [random() + random(), random() + random()]) {
  // Both components are secret. A rotated token still authenticates its family
  // so that an attempted replay invalidates that family, never another grant.
  const access = 'ia_' + accessPart,
    refresh = 'ir_' + family + '.' + refreshPart;
  const values = await Promise.all([hash(access), hash(family), hash(refresh)]);
  return { access, refresh, values };
}
async function duetExchange(db, p) {
  const kind = p.get('grant_type');
  const t = stamp();
  if (!['authorization_code', 'refresh_token'].includes(kind)) return oauthInvalid('unsupported_grant_type');
  if (p.has('resource') && p.get('resource') !== duetResource) return oauthInvalid('invalid_target');
  const scope = requestScope(p.get('scope'));
  if (!scope) return oauthInvalid('invalid_scope');
  let grant, pair;
  if (kind === 'authorization_code') {
    if (!p.has('resource')) return oauthInvalid('invalid_target');
    const code = p.get('code'),
      verifier = p.get('code_verifier');
    if (
      !/^ic_[a-f0-9]{80}$/.test(code || '') ||
      !/^[-A-Za-z0-9._~]{43,128}$/.test(verifier || '') ||
      (p.has('redirect_uri') && p.get('redirect_uri') !== duetCallback)
    )
      return oauthInvalid('invalid_grant');
    const codeHash = await hash(code),
      challenge = await s256(verifier);
    pair = await makeDuetTokens();
    grant = await first(
      db,
      `UPDATE ieum_duet_oauth SET access_hash=?,family_hash=?,refresh_hash=?,access_until=?,issued=?,state=NULL
    WHERE code_hash=? AND challenge=? AND client_id=? AND resource=? AND pending_until>? AND issued IS NULL
    AND (? IS NULL OR scope=?) RETURNING scope,owner,request_hash`,
      ...pair.values,
      t + accessLifetime,
      t,
      codeHash,
      challenge,
      duetClient,
      duetResource,
      t,
      p.has('scope') ? scope : null,
      scope,
    );
    if (!grant) {
      await run(
        db,
        'DELETE FROM ieum_duet_oauth WHERE code_hash=? AND challenge=? AND issued IS NOT NULL AND pending_until>?',
        codeHash,
        challenge,
        t,
      );
      return oauthInvalid('invalid_grant');
    }
    // One Duet OAuth connection per room: a new approval ends the earlier ones.
    await run(
      db,
      'DELETE FROM ieum_duet_oauth WHERE owner=? AND issued IS NOT NULL AND request_hash<>?',
      grant.owner,
      grant.request_hash,
    );
  } else {
    const token = p.get('refresh_token');
    const family = token?.match(/^ir_([a-f0-9]{80})\.[a-f0-9]{80}$/)?.[1];
    if (!family) return oauthReconnect();
    const old = await hash(token);
    pair = await makeDuetTokens(family, await renewedSecrets(db, token));
    grant = await first(
      db,
      `UPDATE ieum_duet_oauth SET access_hash=?,family_hash=?,refresh_hash=?,access_until=?,refreshed=?
     WHERE refresh_hash=? AND family_hash=? AND client_id=? AND resource=? AND issued IS NOT NULL
     AND (? IS NULL OR scope=?) AND ${refreshAlive} RETURNING scope,access_until`,
      ...pair.values,
      t + accessLifetime,
      t,
      old,
      pair.values[1],
      duetClient,
      duetResource,
      p.has('scope') ? scope : null,
      scope,
      ...refreshAliveArgs(t),
    ) || await first(
      db,
      `SELECT scope,access_until FROM ieum_duet_oauth WHERE refresh_hash=? AND family_hash=? AND client_id=? AND resource=?
     AND issued IS NOT NULL AND (? IS NULL OR scope=?) AND refreshed>=?`,
      pair.values[2],
      pair.values[1],
      duetClient,
      duetResource,
      p.has('scope') ? scope : null,
      scope,
      t - refreshRetry,
    );
    if (!grant) {
      const reused = await first(
        db,
        `DELETE FROM ieum_duet_oauth WHERE family_hash=? AND refresh_hash<>? RETURNING issued`,
        pair.values[1],
        old,
      );
      if (
        !reused &&
        p.has('scope') &&
        (await first(db, 'SELECT issued FROM ieum_duet_oauth WHERE refresh_hash=?', old))
      )
        return oauthInvalid('invalid_scope');
      return oauthReconnect();
    }
  }
  return json(
    {
      access_token: pair.access,
      token_type: 'Bearer',
      expires_in: grant.access_until ? grant.access_until - t : accessLifetime,
      refresh_token: pair.refresh,
      scope: grant.scope,
    },
    200,
    { Pragma: 'no-cache' },
  );
}
async function oauthEndpoint(db, req, url) {
  const path = url.pathname;
  if (url.origin !== oauthIssuer) return oauthInvalid('invalid_target', 404);
  const isMeta =
    path === protectedPath ||
    path === '/.well-known/oauth-protected-resource' ||
    path === '/.well-known/oauth-authorization-server';
  if (isMeta) {
    if (!['GET', 'HEAD'].includes(req.method)) return oauthInvalid('invalid_request', 405);
    const doc = path === '/.well-known/oauth-authorization-server' ? issuerMetadata : duetMetadata;
    const result = json(doc, 200, { 'Access-Control-Allow-Origin': '*' });
    return req.method === 'HEAD' ? new Response(null, { headers: result.headers }) : result;
  }
  if (path === '/oauth/authorize')
    return req.method === 'GET' ? beginDuetConsent(db, req, url) : oauthInvalid('invalid_request', 405);
  if (!['/oauth/consent', '/oauth/token', '/oauth/revoke'].includes(path))
    return oauthInvalid('invalid_request', 404);
  if (req.method !== 'POST') return oauthInvalid('invalid_request', 405);
  if (
    url.search ||
    req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !==
      'application/x-www-form-urlencoded' ||
    Number(req.headers.get('content-length') || 0) > 12000
  )
    return oauthInvalid();
  const text = await req.text();
  if (text.length > 12000) return oauthInvalid();
  const p = new URLSearchParams(text);
  if (invalidFields(p)) return oauthInvalid();
  if (path === '/oauth/consent') return completeConsent(db, req, p);
  if (
    req.headers.has('authorization') ||
    p.has('client_secret') ||
    p.has('client_assertion') ||
    p.get('client_id') !== duetClient
  )
    return oauthInvalid('invalid_client');
  if (path === '/oauth/token') return duetExchange(db, p);
  const token = p.get('token');
  if (!token) return oauthInvalid();
  const digest = await hash(token);
  await run(
    db,
    'DELETE FROM ieum_duet_oauth WHERE client_id=? AND (access_hash=? OR refresh_hash=?)',
    duetClient,
    digest,
    digest,
  );
  return new Response(null, { status: 200, headers: head });
}
async function duetOAuthIdentity(db, req, token) {
  const u = new URL(req.url);
  if (u.origin + u.pathname !== duetResource) return null;
  const access = await hash(token);
  const result = await first(
    db,
    `SELECT owner,scope FROM ieum_duet_oauth WHERE access_hash=? AND client_id=? AND resource=? AND issued IS NOT NULL AND access_until>? AND ${accessCap}`,
    access,
    duetClient,
    duetResource,
    stamp(),
    ...accessCapArg(accessLifetime),
  );
  if (!result || !result.scope.split(' ').includes(duetScope)) return null;
  return { owner: result.owner, role: 'duet', channel: 'MCP', oauth: true };
}
async function duetOAuthSummary(db, owner) {
  const row = await first(
    db,
    `SELECT count(*) OVER () AS connections,issued AS authorized_at,seen AS last_tool_call,refreshed AS last_refresh,${accessUntilSql(accessLifetime)} AS access_until,${grantRenewable} AS renewable FROM ieum_duet_oauth WHERE owner=? AND issued IS NOT NULL ORDER BY ${grantAlive} DESC,issued DESC,rowid DESC LIMIT 1`,
    ...refreshAliveArgs(stamp()),
    owner,
    ...grantAliveArgs(),
  );
  return oauthHealth(row);
}
function oauthHealth(row) {
  if (!row?.connections) return null;
  const { access_until, renewable, ...info } = row;
  return {
    ...info,
    access_expires_at: access_until,
    access_expired: access_until <= stamp(),
    refresh_available: !!renewable,
  };
}
