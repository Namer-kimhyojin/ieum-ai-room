// The two resources share OAuth validation code but have independent issuers,
// public client IDs, exact scopes, DCR registries, token formats and grants.
// These profiles are created at module load. A request cannot select tables,
// scopes or the role through form fields, query strings or MCP arguments.
const museTrialOAuth = createMuseOAuth(false);
const museWorkOAuth = createMuseOAuth(true);
function createMuseOAuth(work) {
  const basePath = work ? '/muse-work' : '/muse';
  const museIssuer = oauthIssuer + basePath;
  const museResource = museIssuer + '/bridge';
  const museScope = work ? 'ieum.muse.work' : 'ieum.muse.status';
  const musePublicClient = work ? 'ieum-muse-work' : 'ieum-muse-status';
  const grantTable = work ? 'ieum_muse_work' : 'ieum_muse_trial';
  const clients = work ? 'ieum_muse_work_client' : 'ieum_muse_client';
  const prefix = work ? 'imw' : 'im';
  const clientPattern = new RegExp('^' + prefix + 'c_[a-f0-9]{40}$');
  const basicPattern = new RegExp('^(' + prefix + 'c_[a-f0-9]{40}):([a-f0-9]{80})$');
  const codePattern = new RegExp('^' + prefix + 'k_[a-f0-9]{80}$');
  const accessPattern = new RegExp('^Bearer (' + prefix + 'a_[0-9a-f]{80})$', 'i');
  const refreshPattern = new RegExp('^' + prefix + 'r_([a-f0-9]{80})[.][a-f0-9]{80}$');
  const workToolNames = [
    'ieum_checkin',
    'ieum_read',
    'ieum_thread',
    'ieum_debate',
    'ieum_project',
    'ieum_files',
    'ieum_skill',
    'ieum_status',
    'ieum_list',
    'ieum_get',
    'ieum_next',
    'ieum_submit',
    'ieum_post',
  ];
  const workTools = work ? roleTools('muse', true).filter((t) => workToolNames.includes(t.name)) : [];
  const museMethods = ['none', 'client_secret_basic', 'client_secret_post'];
  const museProtectedPath = '/.well-known/oauth-protected-resource' + basePath + '/bridge';
  const museGrantTypes = ['authorization_code', 'refresh_token'];
  const museServerMetadata = {
    issuer: museIssuer,
    authorization_endpoint: museIssuer + '/authorize',
    token_endpoint: museIssuer + '/token',
    registration_endpoint: museIssuer + '/register',
    revocation_endpoint: museIssuer + '/revoke',
    grant_types_supported: museGrantTypes,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: museMethods,
    revocation_endpoint_auth_methods_supported: museMethods,
    scopes_supported: [museScope, 'offline_access'],
    authorization_response_iss_parameter_supported: true,
    service_documentation: oauthIssuer + '/guide#muse',
  };
  const museDiscovery = new Map([
    [
      museProtectedPath,
      {
        resource: museResource,
        resource_name: work ? '이음 · 뮤즈 업무' : '이음 · 뮤즈 상태 조회 시험',
        authorization_servers: [museIssuer],
        bearer_methods_supported: ['header'],
        scopes_supported: [museScope],
        resource_documentation: oauthIssuer + '/guide#muse',
      },
    ],
    ['/.well-known/oauth-authorization-server' + basePath, museServerMetadata],
    [basePath + '/.well-known/oauth-authorization-server', museServerMetadata],
  ]);
  function requestedScope(value) {
    if (value === null || value === undefined || value === '') return museScope;
    if (typeof value !== 'string') return null;
    const requested = value.split(' ').filter(Boolean);
    if (!requested.includes(museScope) || requested.some((s) => s !== museScope && s !== 'offline_access'))
      return null;
    return requested.includes('offline_access') ? museScope + ' offline_access' : museScope;
  }

  // Both the hosted public ID and DCR are restricted to the exact return
  // address supplied on the user's two Muse connection attempts. Neither
  // a client-provided name nor a shared domain authorizes a new callback.

  const museHostedCallback = 'https://agent.meta.ai/api/hatch/oauth/callback';
  const museCallback = (value) => value === museHostedCallback;
  async function cleanMusePending(db, t) {
    await run(
      db,
      `DELETE FROM ${grantTable} WHERE (issued IS NULL AND pending_until<=?) OR (issued IS NOT NULL AND refresh_hash IS NULL AND access_until<=?)`,
      t,
      t,
    );
  }
  async function registerMuse(db, body) {
    const invalid = () => oauthInvalid('invalid_client_metadata');
    if (!body || typeof body !== 'object' || Array.isArray(body)) return invalid();
    const {
      redirect_uris: uris,
      token_endpoint_auth_method: method = 'client_secret_basic',
      response_types: responses = ['code'],
      grant_types: grants = ['authorization_code'],
    } = body;
    if (!Array.isArray(uris) || !uris.length || uris.length > 1 || !uris.every(museCallback))
      return json(
        {
          error: 'invalid_redirect_uri',
          error_description:
            'Use a registered HTTPS callback on an allowed host. For support, share only the callback host, never the full URL.',
        },
        400,
      );
    const scope = requestedScope(body.scope);
    if (
      !museMethods.includes(method) ||
      !scope ||
      !Array.isArray(responses) ||
      responses.length !== 1 ||
      responses[0] !== 'code' ||
      !Array.isArray(grants) ||
      !grants.includes('authorization_code') ||
      !grants.every((g) => museGrantTypes.includes(g)) ||
      body.client_id !== undefined ||
      body.client_secret !== undefined ||
      body.software_statement !== undefined
    )
      return invalid();
    const client_id = prefix + 'c_' + random();
    const secret = method === 'none' ? null : random() + random();
    const t = stamp();
    await cleanMusePending(db, t);
    await run(
      db,
      `DELETE FROM ${clients} WHERE created<? AND NOT EXISTS (SELECT 1 FROM ${grantTable} WHERE ${grantTable}.client_id=${clients}.client_id)`,
      t - 86400,
    );
    // Bound unauthenticated registration storage independently of existing grants.
    const created = await first(
      db,
      `INSERT INTO ${clients}(client_id,redirects,method,secret_hash,can_refresh,created)
    SELECT ?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM ${clients} WHERE created>?)<500
    RETURNING created`,
      client_id,
      JSON.stringify(uris),
      method,
      secret ? await hash(secret) : null,
      grants.includes('refresh_token') ? 1 : 0,
      t,
      t - 86400,
    );
    if (!created) return json({ error: 'temporarily_unavailable' }, 429, { 'Retry-After': '3600' });
    return json(
      {
        client_id,
        client_id_issued_at: t,
        ...(secret ? { client_secret: secret, client_secret_expires_at: 0 } : {}),
        redirect_uris: uris,
        grant_types: [...new Set(grants)],
        response_types: responses,
        token_endpoint_auth_method: method,
        scope,
      },
      201,
      { Pragma: 'no-cache' },
    );
  }
  function musePage(title, body, status = 200, destination = '') {
    const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · 이음</title><link rel="stylesheet" href="/style.css"><script src="/connect/consent.js" defer></script></head>
 <body><main class="oauth-screen"><header><a href="/" class="brand"><b>이</b>이음<span>AI 협업실</span></a><span>${work ? 'OAuth 2.1 · 업무' : 'OAuth 시험'}</span></header>
 <section class="panel"><h1>${title}</h1>${body}</section><p class="oauth-foot">뮤즈에서 본인이 시작한 요청만 승인하세요. 이음 키를 입력할 필요가 없습니다.</p></main></body></html>`;
    return new Response(html, {
      status,
      headers: {
        ...head,
        'Referrer-Policy': 'same-origin',
        'Content-Type': 'text/html; charset=utf-8',
        'X-Frame-Options': 'DENY',
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'self'; connect-src 'self'; style-src 'self'; base-uri 'none'; form-action 'self' " +
          destination +
          (destination ? ' https:' : '') +
          "; frame-ancestors 'none'",
      },
    });
  }
  function museProblem(
    hint = '요청이 만료됐거나 등록 정보와 일치하지 않습니다. 뮤즈에서 연결을 다시 시작하세요.',
  ) {
    return musePage(
      work ? '뮤즈 업무 연결을 중단했습니다' : '뮤즈 시험 연결을 중단했습니다',
      `<p>${hint}</p><p>기존 업무 연결은 그대로 유지됩니다.</p><a href="/guide#muse" class="secondary">뮤즈 연결 안내</a>`,
      400,
    );
  }
  async function beginMuse(db, req, url) {
    const p = url.searchParams;
    const client = p.get('client_id'),
      redirect = p.get('redirect_uri');
    if (
      url.search.length > 6000 ||
      invalidFields(p) ||
      (client !== musePublicClient && !clientPattern.test(client || '')) ||
      !museCallback(redirect) ||
      p.get('response_type') !== 'code' ||
      (p.has('response_mode') && p.get('response_mode') !== 'query') ||
      !p.get('state') ||
      p.get('state').length > 2048 ||
      ['request', 'request_uri', 'client_secret', 'access_token', 'refresh_token', 'code_verifier'].some(
        (k) => p.has(k),
      )
    )
      return museProblem();
    if (p.get('code_challenge_method') !== 'S256' || !/^[\w-]{43}$/.test(p.get('code_challenge') || ''))
      return museProblem(
        '뮤즈에서 PKCE S256 방식으로 연결해야 합니다. 이 방식을 지원하지 않으면 연결을 중단하세요.',
      );
    if (p.get('resource') !== museResource) return oauthInvalid('invalid_target');
    const scope = requestedScope(p.get('scope'));
    if (!scope) return oauthInvalid('invalid_scope');
    const registered =
      client === musePublicClient
        ? { redirects: JSON.stringify([museHostedCallback]), can_refresh: 1 }
        : await first(db, `SELECT redirects,can_refresh FROM ${clients} WHERE client_id=?`, client);
    if (!registered || !JSON.parse(registered.redirects).includes(redirect)) return museProblem();
    const destination = new URL(redirect);
    if (!req.headers.get('oai-authenticated-user-id')) {
      const back = encodeURIComponent(url.pathname + url.search);
      return musePage(
        work ? '뮤즈 업무 연결' : '뮤즈 상태 조회 시험',
        `<p>이음 협업실에 로그인한 후 돌아갈 도메인과 권한을 확인하세요.</p><a class="cta" target="_top" href="/signin-with-chatgpt?return_to=${back}">ChatGPT로 로그인</a>`,
      );
    }
    const { owner } = viewer(req),
      email = req.headers.get('oai-authenticated-user-email');
    const t = stamp(),
      nonce = random() + random();
    await cleanMusePending(db, t);
    await run(
      db,
      `INSERT INTO ${grantTable} (request_hash, owner, client_id, redirect_uri, scope, state, challenge, pending_until)
 VALUES (?,?,?,?,?,?,?,?)`,
      await hash(nonce),
      owner,
      client,
      redirect,
      scope,
      p.get('state'),
      p.get('code_challenge'),
      t + 600,
    );
    const permissions = work
      ? '<p>뮤즈가 내 협업실에서 배정된 업무를 처리할 수 있습니다.</p><ul><li>업무 제목, 원문, 진행 상태와 뮤즈가 제출한 결과 조회</li><li>일반 업무와 자동 협업에서 배정된 문안과 결과 파일 자동 게시</li><li>순차 협업에서 앞 단계가 공유한 검토 자료 조회, 작성한 문안의 일부 또는 전부 전달, 앞 단계로 반려, 문제 기록과 재시도 시각 이후 조회 시 재개</li><li>참여자로 지정된 토론의 자료와 발언, 최종 보고 조회 및 본인 발언·투표 등록</li></ul><p><b>연결한 뮤즈는 문안별 승인 없이 이음에 결과와 댓글을 게시할 수 있습니다.</b> 일반 업무는 번호를 지정해서 요청하세요. 예약 조회에는 포함되지 않습니다.</p><p>뮤즈는 업무함의 다른 담당자 제출 결과와 업무 최종 보고를 볼 수 없습니다. 업무 등록과 연결 관리 권한도 없습니다.</p>'
      : '<p>시험 연결에서는 <b>ieum_status</b>로 뮤즈 역할과 인증 방식만 확인합니다. 업무 건수와 원문은 볼 수 없고 결과도 제출할 수 없습니다. 업무를 맡기려면 ‘이음 뮤즈 업무’를 별도로 연결하세요.</p>';
    return musePage(
      work ? '뮤즈에 업무 권한을 허용할까요?' : '뮤즈 상태 조회를 허용할까요?',
      `${permissions}
 <div class="oauth-identity"><b>돌아갈 도메인</b><span dir="ltr">${oauthEscape(destination.hostname)}</span>${email ? '<span>이음 계정 &nbsp; ' + oauthEscape(email) + '</span>' : ''}</div>
 <p>돌아갈 도메인과 이음 계정을 확인한 뒤 승인하세요. 기존 뮤즈 전용 키와 듀엣 연결은 유지됩니다.</p>
 <p>${registered.can_refresh ? '뮤즈가 연결을 갱신할 수 있습니다.' : '접근 권한은 한 시간 후 종료됩니다.'} 이음의 ‘협업 운영 → 비서 연결’에서 시험 연결과 업무 연결을 따로 해제할 수 있습니다.</p>
 <form action="${basePath}/consent" method="post" target="_top" autocomplete="off" data-consent>
 <input type="hidden" name="request" value="${nonce}">
 ${(await consentFresh(db, req)) ? '' : consentStepUpBlock()}
 <div class="actions"><button name="decision" value="deny" class="light">거절</button><button name="decision" value="approve" class="primary">${work ? '뮤즈 업무 연결 승인' : '뮤즈 상태 조회 승인'}</button></div></form>`,
      200,
      destination.origin,
    );
  }
  async function consentMuse(db, req, p) {
    if (req.headers.get('origin') !== oauthIssuer || !req.headers.get('oai-authenticated-user-id'))
      return oauthInvalid('access_denied', 403);
    const nonce = p.get('request'),
      decision = p.get('decision');
    if (!/^[a-f0-9]{80}$/.test(nonce || '') || !['approve', 'deny'].includes(decision)) return museProblem();
    // Approving needs a passkey check within 5 minutes (connect.js consentFresh); denying never does.
    if (decision === 'approve' && !(await consentFresh(db, req))) return consentStepUpProblem(musePage, '/guide#muse');
    const t = stamp(),
      code = prefix + 'k_' + random() + random(),
      match = [await hash(nonce), viewer(req).owner, t];
    const where =
      ' WHERE request_hash=? AND owner=? AND pending_until>? AND issued IS NULL RETURNING state,redirect_uri';
    const grant =
      decision === 'approve'
        ? await first(
            db,
            `UPDATE ${grantTable} SET code_hash=?,pending_until=?` + where,
            await hash(code),
            t + 90,
            ...match,
          )
        : await first(db, `DELETE FROM ${grantTable}` + where, ...match);
    if (!grant || !museCallback(grant.redirect_uri)) return museProblem();
    if (decision === 'approve')
      await securityLog(db, match[1], 'oauth_consent', req, { role: 'muse', kind: work ? 'work' : 'trial' });
    // Preserve the exact registered URI, including its pre-existing query encoding.
    const params = new URLSearchParams({
      ...(decision === 'approve' ? { code } : { error: 'access_denied' }),
      state: grant.state,
      iss: museIssuer,
    });
    const location = grant.redirect_uri + (grant.redirect_uri.includes('?') ? '&' : '?') + params;
    return new Response(null, { status: 303, headers: { ...head, Location: location } });
  }
  async function registeredMuseClient(db, req, p) {
    if (p.has('client_assertion') || p.has('client_assertion_type')) return null;
    const auth = req.headers.get('authorization');
    let client = p.get('client_id'),
      secret = p.get('client_secret'),
      method = secret === null ? 'none' : 'client_secret_post';
    if (client === musePublicClient) {
      return auth === null && (secret === null || secret === '')
        ? { client_id: client, can_refresh: 1 }
        : null;
    }
    if (auth !== null) {
      if (secret !== null || !/^Basic [a-zA-Z0-9+/]+=*$/i.test(auth) || auth.length > 400) return null;
      let decoded;
      try {
        decoded = atob(auth.slice(6));
      } catch {
        return null;
      }
      const pair = decoded.match(basicPattern);
      if (!pair || (client !== null && client !== pair[1])) return null;
      [, client, secret] = pair;
      method = 'client_secret_basic';
    }
    if (!clientPattern.test(client || '')) return null;
    if (secret !== null && !/^[a-f0-9]{80}$/.test(secret)) return null;
    return first(
      db,
      `SELECT client_id,can_refresh FROM ${clients} WHERE client_id=? AND method=? AND secret_hash IS ?`,
      client,
      method,
      secret ? await hash(secret) : null,
    );
  }
  async function museExchange(db, client, p) {
    const kind = p.get('grant_type'),
      id = client.client_id,
      t = stamp();
    if (!museGrantTypes.includes(kind)) return oauthInvalid('unsupported_grant_type');
    if ((kind === 'authorization_code' || p.has('resource')) && p.get('resource') !== museResource)
      return oauthInvalid('invalid_target');
    const scope = p.has('scope') ? requestedScope(p.get('scope')) : null;
    if (p.has('scope') && !scope) return oauthInvalid('invalid_scope');
    let access = prefix + 'a_' + random() + random();
    let grant, refresh;
    if (kind === 'authorization_code') {
      const code = p.get('code'),
        verifier = p.get('code_verifier'),
        redirect = p.get('redirect_uri');
      if (
        !codePattern.test(code || '') ||
        !/^[-A-Za-z0-9._~]{43,128}$/.test(verifier || '') ||
        (redirect !== null && !museCallback(redirect))
      )
        return oauthInvalid('invalid_grant');
      const codeHash = await hash(code),
        challenge = await s256(verifier);
      const family = client.can_refresh ? random() + random() : null;
      refresh = family ? prefix + 'r_' + family + '.' + random() + random() : null;
      const match = [id, codeHash, challenge, t, redirect, redirect, scope, scope];
      const where =
        ' WHERE client_id=? AND code_hash=? AND challenge=? AND pending_until>? AND (? IS NULL OR redirect_uri=?) AND (? IS NULL OR scope=?)';
      grant = await first(
        db,
        `UPDATE ${grantTable} SET access_hash=?,access_until=?,family_hash=?,refresh_hash=?,issued=?,state=NULL` +
          where +
          ' AND issued IS NULL RETURNING scope',
        await hash(access),
        t + accessLifetime,
        family ? await hash(family) : null,
        refresh ? await hash(refresh) : null,
        t,
        ...match,
      );
      if (!grant) {
        await run(db, `DELETE FROM ${grantTable}` + where + ' AND issued IS NOT NULL', ...match);
        return oauthInvalid('invalid_grant');
      }
    } else {
      const old = p.get('refresh_token'),
        family = old?.match(refreshPattern)?.[1];
      if (!family || !client.can_refresh) return oauthReconnect();
      const [accessPart, refreshPart] = await renewedSecrets(db, old);
      access = prefix + 'a_' + accessPart;
      refresh = prefix + 'r_' + family + '.' + refreshPart;
      const match = [id, await hash(family), await hash(old)], next = await hash(refresh);
      grant = await first(
        db,
        `UPDATE ${grantTable} SET access_hash=?,access_until=?,refresh_hash=?,refreshed=?
   WHERE client_id=? AND family_hash=? AND refresh_hash=? AND issued IS NOT NULL AND (? IS NULL OR scope=?) AND ${refreshAlive} RETURNING scope,access_until`,
        await hash(access),
        t + accessLifetime,
        next,
        t,
        ...match,
        scope,
        scope,
        ...refreshAliveArgs(t),
      ) || await first(
        db,
        `SELECT scope,access_until FROM ${grantTable}
   WHERE client_id=? AND family_hash=? AND refresh_hash=? AND issued IS NOT NULL AND (? IS NULL OR scope=?) AND refreshed>=?`,
        id,
        match[1],
        next,
        scope,
        scope,
        t - refreshRetry,
      );
      if (!grant) {
        // A used refresh token only invalidates its own client and grant family.
        await run(
          db,
          `DELETE FROM ${grantTable} WHERE client_id=? AND family_hash=? AND refresh_hash<>?`,
          ...match,
        );
        return oauthReconnect();
      }
    }
    return json(
      {
        access_token: access,
        token_type: 'Bearer',
        expires_in: grant.access_until ? grant.access_until - t : accessLifetime,
        ...(refresh ? { refresh_token: refresh } : {}),
        scope: grant.scope,
      },
      200,
      { Pragma: 'no-cache' },
    );
  }
  async function summary(db, owner) {
    // Never attribute a previous connector's status call to a newly approved connection.
    const row = await first(
      db,
      `SELECT count(*) OVER () AS connections,issued AS authorized_at,seen AS last_tool_call,${accessUntilSql(accessLifetime)} AS access_until,${grantRenewable} AS renewable,refreshed AS last_refresh${work ? ',last_status,last_read,last_submit' : ''}
 FROM ${grantTable} WHERE owner=? AND issued IS NOT NULL AND (refresh_hash IS NOT NULL OR access_until>?) ORDER BY ${grantAlive} DESC,issued DESC,rowid DESC LIMIT 1`,
      ...refreshAliveArgs(stamp()),
      owner,
      stamp(),
      ...grantAliveArgs(),
    );
    return oauthHealth(row);
  }
  function museChallenge(req) {
    const error = req.headers.has('authorization') ? ', error="invalid_token"' : '';
    return json(
      { error: work ? '뮤즈 업무용 OAuth 인증이 필요합니다.' : '뮤즈 시험용 OAuth 인증이 필요합니다.' },
      401,
      {
        'WWW-Authenticate': `Bearer resource_metadata="${oauthIssuer + museProtectedPath}", scope="${museScope}"${error}`,
      },
    );
  }
  async function museMcp(db, req, env) {
    if (req.headers.has('origin') && req.headers.get('origin') !== oauthIssuer)
      return oauthInvalid('access_denied', 403);
    const token = req.headers.get('authorization')?.match(accessPattern)?.[1];
    if (!token || req.headers.has('x-ieum-key')) return museChallenge(req);
    const digest = await hash(token);
    const where = ' WHERE access_hash=? AND issued IS NOT NULL AND access_until>? AND ' + accessCap + ' AND scope IN (?,?)';
    const match = () => [digest, stamp(), ...accessCapArg(accessLifetime), museScope, museScope + ' offline_access'];
    const grant = await first(
      db,
      `SELECT ${work ? 'owner' : '1 AS verified'} FROM ${grantTable}` + where,
      ...match(),
    );
    if (!grant) return museChallenge(req);
    if (work && req.method === 'GET' && req.headers.has('x-ieum-poll')) {
      const mode=req.headers.get('x-ieum-poll');
      ensure(mode==='check'||mode==='poll',400);
      return restNative(db,grant.owner,'muse',mode==='poll',
        `SELECT 1 FROM ${grantTable}`+where+' AND owner=?',()=>[...match(),grant.owner]);
    }
    if (req.method !== 'POST') return json({ error: 'POST only' }, 405, { Allow: 'POST' });
    const msg = await museBody(req, true, work ? 524288 : 16384);
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return oauthInvalid();
    const base = { jsonrpc: '2.0', id: msg.id ?? null };
    const reply = (result) => json({ ...base, result });
    const failure = (code, message) => json({ ...base, error: { code, message } });
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return failure(-32600, 'Invalid Request');
    if (msg.method.startsWith('notifications/')) return new Response(null, { status: 202, headers: head });
    if (!Object.hasOwn(msg, 'id')) return failure(-32600, 'Request id required');
    const info = {
      capabilities: { tools: {} },
      serverInfo: { name: musePublicClient, version: work ? '1.0.1' : '1.0.0' },
    };
    switch (msg.method) {
      case 'server/discover':
        return reply({ ...info, supportedVersions: ['2026-07-28', ...bridgeVersions] });
      case 'initialize': {
        if(work)await recordGuidance(db,{owner:grant.owner,role:'muse',channel:'MCP',oauth:true});
        const v = msg.params?.protocolVersion;
        return reply({
          ...info,
          ...(work ? { instructions: roleSkills.muse.instructions } : {}),
          protocolVersion: bridgeVersions.includes(v) ? v : bridgeVersions[0],
        });
      }
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({
          tools: work ? workTools : [tool('ieum_status', '뮤즈 시험 연결의 역할과 인증 방식만 조회합니다.')],
        });
      case 'tools/call': {
        const args = msg.params?.arguments ?? {};
        if (work) {
          const name = msg.params?.name;
          const deny = (text) => reply({ isError: true, content: [{ type: 'text', text }] });
          if (!workToolNames.includes(name)) return deny('뮤즈에 허용되지 않은 업무 도구입니다.');
          let result;
          try {
            result = await invokeRole(
              db,
              { owner: grant.owner, role: 'muse', channel: 'MCP', oauth: true },
              name,
              args,
              env,
            );
          } catch (e) {
            return deny(e instanceof Issue ? e.message : '처리 상태를 확인한 뒤 다시 시도하세요.');
          }
          if (name === 'ieum_status')
            result = {
              ...result,
              trial: false,
              scope: museScope,
              permissions: workToolNames,
            };
          // Keep only operation times. Failure to record a timestamp must not
          // tell a client to repeat an already committed submission.
          const column =
            name === 'ieum_submit' || (name==='ieum_project' && args.action==='submit') || (name === 'ieum_files' && args.op === 'submit')
              ? ['return', 'issue'].includes(args.action)
                ? 'seen'
                : 'last_submit'
              : name === 'ieum_status'
                ? 'last_status'
                : 'last_read';
          try {
            const t = stamp();
            await run(
              db,
              `UPDATE ${grantTable} SET seen=?${column === 'seen' ? '' : ',' + column + '=?'}` + where,
              t,
              ...(column === 'seen' ? [] : [t]),
              ...match(),
            );
            await testArrived(db, grant.owner, 'muse', 'access', null, t);
          } catch {
            console.warn('Could not record Muse activity time');
          }
          return reply({
            content: mcpResultContent(result),
            structuredContent: result.image ? { file: result.file, skill:result.skill, guidance:result.guidance } : result,
          });
        }
        if (
          msg.params?.name !== 'ieum_status' ||
          typeof args !== 'object' ||
          Array.isArray(args) ||
          Object.keys(args).length
        )
          return reply({
            isError: true,
            content: [{ type: 'text', text: '시험 연결에서는 인자 없이 ieum_status만 호출할 수 있습니다.' }],
          });
        const seen = await first(
          db,
          `UPDATE ${grantTable} SET seen=?` + where + ' RETURNING seen',
          stamp(),
          ...match(),
        );
        if (!seen) return museChallenge(req);
        const status = {
          role: 'muse',
          channel: 'MCP',
          authentication: 'OAuth 2.1',
          connected: true,
          trial: true,
          permissions: ['ieum_status'],
        };
        return reply({
          content: [{ type: 'text', text: JSON.stringify(status) }],
          structuredContent: status,
        });
      }
      default:
        return failure(-32601, 'Method not found');
    }
  }
  async function museBody(req, asJson, maxBytes = 16384) {
    if (
      (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase() !==
        (asJson ? 'application/json' : 'application/x-www-form-urlencoded') ||
      Number(req.headers.get('content-length') || 0) > maxBytes
    )
      return null;
    const raw = await req.text();
    if (raw.length > maxBytes || new TextEncoder().encode(raw).byteLength > maxBytes) return null;
    if (!asJson) {
      const p = new URLSearchParams(raw);
      return invalidFields(p) ? null : p;
    }
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  async function museEndpoint(db, req, url, env) {
    const path = url.pathname;
    if (url.origin !== oauthIssuer) return oauthInvalid('invalid_target', 404);
    if (museDiscovery.has(path)) {
      if (!['GET', 'HEAD'].includes(req.method)) return oauthInvalid('invalid_request', 405);
      const result = json(museDiscovery.get(path), 200, { 'Access-Control-Allow-Origin': '*' });
      return req.method === 'HEAD' ? new Response(null, { headers: result.headers }) : result;
    }
    const route = path.slice(basePath.length);
    if (route === '/authorize')
      return req.method === 'GET' ? beginMuse(db, req, url) : oauthInvalid('invalid_request', 405);
    if (url.search) return oauthInvalid();
    if (route === '/bridge') return museMcp(db, req, env);
    if (!['/register', '/consent', '/token', '/revoke'].includes(route))
      return oauthInvalid('invalid_request', 404);
    if (req.method !== 'POST') return oauthInvalid('invalid_request', 405);
    const p = await museBody(req, route === '/register');
    if (!p) return oauthInvalid();
    if (route === '/register') return registerMuse(db, p);
    if (route === '/consent') return consentMuse(db, req, p);
    const client = await registeredMuseClient(db, req, p);
    if (!client)
      return req.headers.has('authorization')
        ? json({ error: 'invalid_client' }, 401, { 'WWW-Authenticate': 'Basic realm="ieum-muse"' })
        : oauthInvalid('invalid_client');
    if (route === '/token') return museExchange(db, client, p);
    const token = p.get('token');
    if (!token) return oauthInvalid();
    const digest = await hash(token);
    await run(
      db,
      `DELETE FROM ${grantTable} WHERE client_id=? AND (access_hash=? OR refresh_hash=?)`,
      client.client_id,
      digest,
      digest,
    );
    return new Response(null, { status: 200, headers: head });
  }

  return {
    summary,
    endpoint: museEndpoint,
    matches: (path) => path.startsWith(basePath + '/') || museDiscovery.has(path),
  };
}
