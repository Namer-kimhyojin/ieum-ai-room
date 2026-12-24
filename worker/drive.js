// Owner-initiated Google Drive and OneDrive transfers. No bearer or refresh token is
// exposed to a browser, an assistant, or a user-provided URL. Both services share the
// consent, storage and cancellation steps; driveKinds holds what differs.
const driveScope = 'https://www.googleapis.com/auth/drive.file';
const driveAPI = 'https://www.googleapis.com/drive/v3/files';
const driveLimit = 8 * 1024 * 1024;
const driveId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v);
const driveTooBig = '파일은 8MiB까지 가져오거나 보낼 수 있습니다.';
const driveFormats = {
  'application/vnd.google-apps.document': [
    'docx',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  'application/vnd.google-apps.spreadsheet': [
    'xlsx',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
  'application/vnd.google-apps.presentation': [
    'pptx',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ],
  'application/vnd.google-apps.drawing': ['pdf', 'application/pdf'],
};
const graphDrive = 'https://graph.microsoft.com/v1.0/me/drive';
const graphScope = 'Files.ReadWrite.AppFolder offline_access';
const driveKinds = {
  drive: {
    table: 'ieum_drive',
    name: 'Google Drive',
    box: 'ieum-drive-v1',
    revision: 'ieum-drive-status-v1',
    scope: driveScope,
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    consent: { access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false' },
    token: 'https://oauth2.googleapis.com/token',
    revoke: 'https://oauth2.googleapis.com/revoke',
    origins: ['https://www.googleapis.com', 'https://oauth2.googleapis.com'],
    expired: ['invalid_grant'],
    granted: (scope) => scope === driveScope,
    callback: (p) =>
      (!p.has('iss') || p.get('iss') === 'https://accounts.google.com') &&
      (p.has('error') || !p.has('scope') || p.get('scope') === driveScope),
    client: (id, secret) =>
      ensure(
        /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id) && /^[\w.-]{8,256}$/.test(secret),
        400,
        'Google 웹 애플리케이션의 클라이언트 ID와 보안 비밀번호를 확인하세요.',
      ),
    denied: '이음에 접근을 허용한 Google Drive 파일인지 확인하세요.',
  },
  // Personal Microsoft accounts only, limited to the app's own folder (Apps/<app name>).
  // Files the owner puts there are visible; everything else in OneDrive is not.
  onedrive: {
    table: 'ieum_onedrive',
    name: '원드라이브',
    box: 'ieum-onedrive-v1',
    revision: 'ieum-onedrive-status-v1',
    scope: graphScope,
    authorize: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
    consent: { prompt: 'select_account' },
    token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
    tokenScope: graphScope,
    origins: ['https://graph.microsoft.com', 'https://login.microsoftonline.com'],
    expired: ['invalid_grant', 'interaction_required', 'consent_required'],
    granted: graphGranted,
    callback: () => true,
    client(id, secret) {
      const guid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
      ensure(guid.test(id), 400, '애플리케이션(클라이언트) ID를 확인하세요. 예: 11111111-2222-3333-4444-555555555555');
      ensure(!guid.test(secret), 400, '‘비밀 ID’가 아니라 옆 칸의 ‘값’을 넣으세요.');
      ensure(/^[!-~]{16,256}$/.test(secret), 400, '클라이언트 비밀의 ‘값’을 확인하세요.');
    },
    denied: '원드라이브의 ‘이음’ 폴더에 있는 파일인지 확인하세요.',
  },
};
// The token response may list scopes as full addresses. Any other file permission is refused.
function graphGranted(scope) {
  const names = String(scope)
    .split(/\s+/)
    .filter(Boolean)
    .map((x) => x.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase());
  return (
    names.includes('files.readwrite.appfolder') &&
    names.every((x) => ['files.readwrite.appfolder', 'offline_access', 'openid', 'profile', 'email', 'user.read'].includes(x))
  );
}
const driveMissing = (env) => env.kind.name + ' 연결을 확인하고 다시 승인하세요.';
const driveFailure = (env) => env.kind.name + ' 요청을 완료하지 못했습니다. 연결과 파일 권한을 확인하세요.';
// 받다가 끊긴 것. 이름은 그대로 둔다: 비서 깨우기가 이름으로 시간 초과를 가린다.
const driveCut = (env, e) =>
  Object.assign(new Issue(502, '이음과 ' + env.kind.name + ' 사이의 연결이 끊겼습니다. 잠시 뒤 다시 하세요.'), { name: e?.name });
const driveSecret = (value) => (typeof value === 'string' && /^[\da-f]{64}$/i.test(value) ? value : null);
// Either server secret is enough. setup-code.mjs registers IEUM_EVENTS_KEY on a new Cloudflare room.
function driveHasKey(env) {
  return !!(driveSecret(env.GOOGLE_DRIVE_TOKEN_KEY) || driveSecret(env.IEUM_EVENTS_KEY));
}
// OAuth client shared by the whole deployment (Google only).
function driveReady(env) {
  return (
    driveHasKey(env) &&
    typeof env.GOOGLE_DRIVE_CLIENT_ID === 'string' &&
    !!env.GOOGLE_DRIVE_CLIENT_ID.trim() &&
    typeof env.GOOGLE_DRIVE_CLIENT_SECRET === 'string' &&
    !!env.GOOGLE_DRIVE_CLIENT_SECRET.trim()
  );
}
// First the key that seals new values, then the one an earlier value may have been sealed with.
// The Google secret keeps its original direct use; every other combination is separated by HKDF.
async function driveKeys(env) {
  const own = driveSecret(env.GOOGLE_DRIVE_TOKEN_KEY),
    shared = driveSecret(env.IEUM_EVENTS_KEY);
  const google = env.kind === driveKinds.drive;
  const bytes = (hex) => Uint8Array.from(hex.match(/../g), (x) => parseInt(x, 16));
  const direct = (hex) =>
    crypto.subtle.importKey('raw', bytes(hex), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const derive = async (hex) =>
    crypto.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: new TextEncoder().encode(oauthIssuer),
        info: new TextEncoder().encode(env.kind.box),
      },
      await crypto.subtle.importKey('raw', bytes(hex), 'HKDF', false, ['deriveKey']),
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  const list = google
    ? [own && direct(own), shared && derive(shared)]
    : [shared && derive(shared), own && derive(own)];
  return Promise.all(list.filter(Boolean));
}
async function driveConfigure(env, owner, data, forget, common) {
  const locked = env.kind.name + ' 인증을 진행 중이거나 이미 연결되어 있습니다. 먼저 연결을 해제하세요.';
  if (forget) {
    const removed = await first(
      env.DB,
      `DELETE FROM ${env.kind.table} WHERE owner=? AND client_box IS NOT NULL
      AND token_box IS NULL AND (state_until IS NULL OR state_until BETWEEN 1 AND ?) RETURNING owner`,
      owner,
      stamp(),
    );
    ensure(removed, 409, locked);
    return json({ ok: true });
  }
  ensure(driveHasKey(env) && !common, 409, '개인 인증 설정을 사용할 수 없습니다.');
  const id = valid(data.client_id, 256),
    secret = valid(data.client_secret, 256);
  env.kind.client(id, secret);
  const client = await driveBox(env, owner, 'client', JSON.stringify([id, secret]));
  const saved = await first(
    env.DB,
    `INSERT INTO ${env.kind.table}(owner,client_box) VALUES(?,?)
    ON CONFLICT(owner) DO UPDATE SET client_box=excluded.client_box,state_hash=NULL,state_until=NULL,verifier=NULL
    WHERE token_box IS NULL AND (state_until IS NULL OR state_until BETWEEN 1 AND ?) RETURNING owner`,
    owner,
    client,
    stamp(),
  );
  ensure(saved, 409, locked);
  return json({ ok: true });
}
// Bind the ciphertext to its deployment, owner and purpose. Only a refresh
// token is persisted after consent. Access tokens live for a single operation.
async function driveBox(env, owner, purpose, value, open = false) {
  const utf8 = new TextEncoder();
  const keys = await driveKeys(env);
  const additionalData = utf8.encode(
    JSON.stringify([
      env.kind.box,
      oauthIssuer,
      purpose === 'client' ? null : env.clientId,
      owner,
      purpose,
    ]),
  );
  if (open) {
    for (const key of keys)
      try {
        const box = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
        const clear = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: box.slice(0, 12), additionalData },
          key,
          box.slice(12),
        );
        return new TextDecoder().decode(clear);
      } catch {}
    throw new Issue(409, '연결 정보를 읽을 수 없습니다. 연결을 해제한 뒤 다시 승인하세요.');
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    keys[0],
    utf8.encode(value),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(ciphertext)));
}
async function driveFetch(env, url, init) {
  // Never forward a grant or a bearer token to a redirect target.
  const target = new URL(url);
  ensure(
    env.kind.origins.includes(target.origin) &&
      !target.username &&
      !target.password,
    403,
    driveFailure(env),
  );
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw driveCut(env, e);
  }
}
async function driveBytes(message, max = driveLimit) {
  const big = () => new Issue(413, max === driveLimit ? driveTooBig : '요청 크기를 줄여 주세요.');
  if (Number(message.headers.get('content-length')) > max) {
    await message.body?.cancel();
    throw big();
  }
  if (!message.body) return new Uint8Array();
  const stream = message.body.getReader(),
    chunks = [];
  let n = 0;
  while (true) {
    const { done, value } = await stream.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) {
      await stream.cancel();
      throw big();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(n);
  let offset = 0;
  for (const part of chunks) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}
// 상대 서비스의 답 본문. 받다가 끊기면 이음 저장소의 문제가 아니라 연결이 끊긴 것이다.
const driveBody = (env, message, max) =>
  driveBytes(message, max).catch((e) => {
    throw e instanceof Issue ? e : driveCut(env, e);
  });
async function driveReply(env, message, max = 1024 * 1024, code = 502) {
  const bytes = await (code === 400 ? driveBytes(message, max) : driveBody(env, message, max));
  try {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new Issue(code, code === 400 ? '요청 형식을 확인하세요.' : driveFailure(env));
}
// Bounded JSON reader for other modules (Dots events, Claude routine).
const driveJson = (message, max, code) => driveReply({ kind: driveKinds.drive }, message, max, code);
const driveChanged = '연결 상태가 바뀌었습니다. 연결 상태를 다시 확인하세요.';
// A comparison value for stale tabs. It cannot be used as OAuth state or as a token.
function driveRevision(env, owner, row) {
  return hash(
    JSON.stringify([
      env.kind.revision,
      oauthIssuer,
      owner,
      row?.client_box,
      row?.state_hash,
      row?.token_box,
    ]),
  );
}
function drivePhase(row) {
  const until = row?.state_until;
  const active = until > stamp();
  // Earlier versions marked a claimed callback with 0. New claims expire if
  // the worker is interrupted between the token exchange and the final write.
  const processing = until === 0 || (active && !!row?.state_hash?.startsWith('processing:'));
  return {
    pending: active || processing,
    processing,
    expires_at: active && !processing ? until : null,
    expired: !!until && !active,
  };
}
const driveReturn = (env) => oauthIssuer + '/api/' + env.path + '/callback';
async function driveStart(env, owner, old) {
  ensure(!old?.token_box && !drivePhase(old).processing, 409, driveChanged);
  const state = random() + random(),
    verifier = random() + random(),
    digest = await hash(state),
    expires = stamp() + 600,
    box = await driveBox(env, owner, 'pkce', verifier);
  // A stale retry cannot overwrite a newer request, a completed grant, or an
  // in-flight token exchange, even if the two requests arrive simultaneously.
  const row = old
    ? await first(
        env.DB,
        `UPDATE ${env.kind.table} SET state_hash=?,state_until=?,verifier=?
         WHERE owner=? AND token_box IS NULL AND client_box IS ? AND state_hash IS ? AND state_until IS ?
         RETURNING owner`,
        digest,
        expires,
        box,
        owner,
        old.client_box,
        old.state_hash,
        old.state_until,
      )
    : await first(
        env.DB,
        `INSERT INTO ${env.kind.table}(owner,state_hash,state_until,verifier)
         VALUES(?,?,?,?) ON CONFLICT(owner) DO NOTHING RETURNING owner`,
        owner,
        digest,
        expires,
        box,
      );
  ensure(row, 409, driveChanged);
  const target = new URL(env.kind.authorize);
  target.search = new URLSearchParams({
    client_id: env.clientId,
    redirect_uri: driveReturn(env),
    response_type: 'code',
    scope: env.kind.scope,
    ...env.kind.consent,
    state,
    code_challenge_method: 'S256',
    code_challenge: await s256(verifier),
  });
  return json({
    url: target.href,
    expires_at: expires,
    revision: await driveRevision(env, owner, { ...old, state_hash: digest }),
  });
}
async function driveExchange(env, grant) {
  const response = await driveFetch(env, env.kind.token, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.clientId,
      client_secret: env.clientSecret,
      ...(env.kind.tokenScope ? { scope: env.kind.tokenScope } : {}),
      ...grant,
    }),
  });
  const data = await driveReply(env, response, 65536);
  if (!response.ok && env.kind.expired.includes(data.error)) return null;
  if (!response.ok && ['invalid_client', 'unauthorized_client'].includes(data.error))
    throw Object.assign(
      new Issue(409, env.kind.name + '에 등록한 앱의 비밀 값이 만료됐거나 맞지 않습니다. 연결 해제와 인증 설정 삭제 후 새 값으로 다시 설정하세요.'),
      { client: true },
    );
  ensure(
    response.ok &&
      /^Bearer$/i.test(data.token_type) &&
      typeof data.access_token === 'string' &&
      /^[!-~]{1,16384}$/.test(data.access_token) &&
      (data.scope === undefined || env.kind.granted(data.scope)) &&
      (data.refresh_token === undefined ||
        (typeof data.refresh_token === 'string' && /^[!-~]{1,16384}$/.test(data.refresh_token))),
    502,
    driveFailure(env),
  );
  return data;
}
async function driveCallback(env, owner, url) {
  const finish = (status) =>
    new Response(null, {
      status: 303,
      headers: { ...head, Location: oauthIssuer + '/room?' + env.path + '=' + status },
    });
  const p = url.searchParams;
  if (
    !env.clientSecret ||
    url.search.length > 8192 ||
    invalidFields(p) ||
    !/^[a-f0-9]{80}$/.test(p.get('state') || '') ||
    !env.kind.callback(p)
  )
    return finish('failed');
  const digest = await hash(p.get('state'));
  // Change the digest when claiming. The same state can never start a second exchange.
  const processing = 'processing:' + digest;
  const claim = await first(
    env.DB,
    `UPDATE ${env.kind.table} SET state_hash=?,state_until=?
    WHERE owner=? AND state_hash=? AND state_until>? AND token_box IS NULL RETURNING verifier`,
    processing,
    stamp() + 90,
    owner,
    digest,
    stamp(),
  );
  if (!claim) return finish('failed');
  try {
    if (p.get('error') === 'access_denied') return finish('cancelled');
    if (p.has('error') || !p.get('code')) return finish('failed');
    const grant = await driveExchange(env, {
      grant_type: 'authorization_code',
      code: p.get('code'),
      redirect_uri: driveReturn(env),
      code_verifier: await driveBox(env, owner, 'pkce', claim.verifier, true),
    });
    if (!grant?.refresh_token) return finish('failed');
    const linked = await first(
      env.DB,
      `UPDATE ${env.kind.table} SET token_box=?,connected_at=?,state_hash=NULL,
      state_until=NULL,verifier=NULL WHERE owner=? AND state_hash=? AND state_until>? AND token_box IS NULL RETURNING owner`,
      await driveBox(env, owner, 'refresh', grant.refresh_token),
      stamp(),
      owner,
      processing,
      stamp(),
    );
    // The folder appears in OneDrive on first use, so the owner can put files there right away.
    if (linked && env.kind === driveKinds.onedrive)
      await driveRequest(env, grant.access_token, graphDrive + '/special/approot').catch(() => {});
    return finish(linked ? 'connected' : 'failed');
  } catch (e) {
    return finish(e?.client ? 'client' : 'failed');
  } finally {
    await run(
      env.DB,
      `UPDATE ${env.kind.table} SET state_hash=NULL,state_until=NULL,verifier=NULL WHERE owner=? AND state_hash=?`,
      owner,
      processing,
    );
  }
}
async function driveAccess(env, owner) {
  const row = await first(env.DB, `SELECT token_box,connected_at FROM ${env.kind.table} WHERE owner=?`, owner);
  ensure(row?.token_box, 409, driveMissing(env));
  const grant = await driveExchange(env, {
    grant_type: 'refresh_token',
    refresh_token: await driveBox(env, owner, 'refresh', row.token_box, true),
  });
  if (!grant) {
    const ended = await first(
      env.DB,
      `UPDATE ${env.kind.table} SET token_box=NULL,connected_at=NULL WHERE owner=? AND token_box=? RETURNING owner`,
      owner,
      row.token_box,
    );
    throw new Issue(409, ended ? driveMissing(env) : driveChanged);
  }
  if (grant.refresh_token)
    await run(
      env.DB,
      `UPDATE ${env.kind.table} SET token_box=? WHERE owner=? AND token_box=?`,
      await driveBox(env, owner, 'refresh', grant.refresh_token),
      owner,
      row.token_box,
    );
  // Microsoft replaces the refresh token on every use, so a parallel transfer may have stored a
  // newer one. That is the same connection; a disconnected or reconnected account is not.
  ensure(
    await first(
      env.DB,
      `SELECT owner FROM ${env.kind.table} WHERE owner=? AND token_box IS NOT NULL AND connected_at IS ?`,
      owner,
      row.connected_at,
    ),
    409,
    driveMissing(env),
  );
  return grant.access_token;
}
async function driveCancel(env, owner, old) {
  // Cancel only the unclaimed request the owner saw. Never decrypt or revoke a grant.
  ensure(old?.state_hash && !old.token_box && !drivePhase(old).processing, 409, driveChanged);
  const removed = await first(
    env.DB,
    `UPDATE ${env.kind.table} SET state_hash=NULL,state_until=NULL,verifier=NULL
     WHERE owner=? AND token_box IS NULL AND state_hash=? AND state_until>? RETURNING owner`,
    owner,
    old.state_hash,
    stamp(),
  );
  ensure(removed, 409, driveChanged);
  return json({ ok: true });
}
async function driveDisconnect(env, owner, old) {
  if (old) {
    const removed = await first(
      env.DB,
      `UPDATE ${env.kind.table} SET token_box=NULL,connected_at=NULL,state_hash=NULL,
      state_until=NULL,verifier=NULL WHERE owner=? AND token_box IS ? AND state_hash IS ? RETURNING owner`,
      owner,
      old.token_box,
      old.state_hash,
    );
    ensure(removed, 409, '연결 상태가 변경되었습니다. 새로고침 후 다시 시도하세요.');
  }
  let revoked = !old?.token_box;
  if (old?.token_box && env.kind.revoke && env.clientSecret) {
    try {
      const token = await driveBox(env, owner, 'refresh', old.token_box, true);
      const response = await driveFetch(env, env.kind.revoke, {
        method: 'POST',
        body: new URLSearchParams({ token }),
      });
      revoked = response.ok;
    } catch {
      // Local disconnect is final even when Google cannot be reached.
    }
  }
  return json({ ok: true, revoked });
}
async function driveRequest(env, token, url, upload, redirect = false) {
  const headers = { Authorization: 'Bearer ' + token };
  if (upload) headers['Content-Type'] = upload.type;
  const response = await driveFetch(env, url, {
    headers,
    method: upload ? upload.method || 'POST' : 'GET',
    body: upload?.body,
  });
  if (!response.ok && !(redirect && response.status === 302)) {
    const { status } = response, why = status === 403 ? await driveReason(response) : '';
    await response.body?.cancel().catch(() => {});
    // refused: 상대가 분명히 거절했다. 5xx는 처리하고도 줄 수 있다.
    const no = (code, text) => Object.assign(new Issue(code, text), { refused: status < 500 || status === 507 });
    if (status === 401) throw no(409, driveMissing(env));
    if (['accessNotConfigured', 'SERVICE_DISABLED'].includes(why))
      throw no(409, 'Google Cloud에서 이 앱의 Google Drive API를 ‘사용 설정’한 뒤 몇 분 있다가 다시 하세요.');
    if (status === 507 || why === 'storageQuotaExceeded') throw no(409, env.kind.name + '의 저장 공간이 부족합니다.');
    if (status === 429 || /LimitExceeded$/.test(why)) throw no(429, '요청이 많아 ' + env.kind.name + '에서 잠시 막았습니다. 잠시 뒤 다시 하세요.');
    if (status === 403 || status === 404) throw no(403, env.kind.denied);
    throw no(502, driveFailure(env));
  }
  return response;
}
// 구글이 403에 적는 까닭 낱말만 본다. 답 원문은 화면이나 기록에 내보내지 않는다.
async function driveReason(response) {
  try {
    const { error } = JSON.parse(new TextDecoder().decode(await driveBytes(response, 65536)));
    const known = /^(?:accessNotConfigured|SERVICE_DISABLED|storageQuotaExceeded|(?:userRate|rate|daily)LimitExceeded)$/;
    return [error?.errors, error?.details].flat().map((x) => x?.reason).find((x) => known.test(x)) || '';
  } catch {
    return '';
  }
}
// 보내기: 저장된 뒤 답만 잃었을 수 있다. 다시 보내면 같은 파일이 하나 더 생기므로 먼저 확인하게 한다.
async function driveSaved(env, known, request) {
  try {
    const result = await driveReply(env, await request);
    if (known(result.id)) return result;
  } catch (e) {
    if (e.refused) throw e;
  }
  const { name } = env.kind;
  throw new Issue(502, name + '에 이미 저장됐을 수도 있습니다. 먼저 ' + name + '를 확인하고, 파일이 없을 때만 다시 보내세요.');
}
async function driveList(env, owner, data) {
  const params = new URLSearchParams({
    fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime)',
    orderBy: 'modifiedTime desc',
    q: "trashed = false and mimeType != 'application/vnd.google-apps.folder' and mimeType != 'application/vnd.google-apps.shortcut'",
    spaces: 'drive',
    pageSize: '50',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });
  if (data.page_token != null) params.set('pageToken', valid(data.page_token, 4096));
  const result = await driveReply(
    env,
    await driveRequest(env, await driveAccess(env, owner), driveAPI + '?' + params),
  );
  ensure(Array.isArray(result.files), 502, driveFailure(env));
  const files = result.files
    .filter((f) => driveId(f.id))
    .map((f) => ({
      id: f.id,
      name: f.name,
      mime: f.mimeType,
      modified: f.modifiedTime ?? null,
      size: f.size == null ? null : Number(f.size),
    }));
  return json({ files, next_page_token: result.nextPageToken || null });
}
// Read one Google file. Returns its display name and bytes.
async function driveRead(env, token, drive_id) {
  const item = driveAPI + '/' + drive_id;
  const meta = await driveReply(
    env,
    await driveRequest(
      env,
      token,
      item + '?supportsAllDrives=true&fields=id,name,mimeType,size,trashed,capabilities(canDownload)',
    ),
  );
  ensure(
    meta.id === drive_id && !meta.trashed && meta.capabilities?.canDownload !== false,
    403,
    '가져올 수 없는 파일입니다.',
  );
  let name = driveName(meta.name);
  const mime = valid(meta.mimeType, 256);
  let path = '?alt=media&supportsAllDrives=true';
  if (mime.startsWith('application/vnd.google-apps.')) {
    ensure(
      Object.hasOwn(driveFormats, mime),
      415,
      'Google 문서, 스프레드시트, 프레젠테이션, 드로잉만 변환할 수 있습니다.',
    );
    const [ext, format] = driveFormats[mime];
    path = '/export?mimeType=' + encodeURIComponent(format);
    if (!name.toLowerCase().endsWith('.' + ext)) name += '.' + ext;
  } else ensure(meta.size == null || Number(meta.size) <= driveLimit, 413, driveTooBig);
  return { name, bytes: await driveBody(env, await driveRequest(env, token, item + path)) };
}
const driveName = (value) =>
  valid(value, 1024)
    .normalize('NFC')
    .replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:*?"<>|]/g, '_');
// OneDrive (Microsoft Graph). The token itself is limited to the app folder.
const graphItem = (v) => typeof v === 'string' && /^[A-Za-z0-9!._-]{1,256}$/.test(v) && !/^\.+$/.test(v);
const graphLink = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      /^(?:onedrive\.live\.com|1drv\.ms|[\w-]+\.sharepoint\.com)$/.test(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
};
async function graphList(env, owner, data) {
  const token = await driveAccess(env, owner);
  const params = new URLSearchParams({ $top: '50' });
  if (data.page_token != null) params.set('$skiptoken', valid(data.page_token, 4096));
  const read = async (path) => driveReply(env, await driveRequest(env, token, graphDrive + path));
  const [folder, result] = await Promise.all([
    read('/special/approot'),
    read('/special/approot/children?' + params),
  ]);
  ensure(Array.isArray(result.value), 502, driveFailure(env));
  let next = null;
  if (result['@odata.nextLink']) {
    // Keep only the page marker. The next address is always built here.
    const link = new URL(result['@odata.nextLink']);
    next = [...link.searchParams].find(([k]) => k.toLowerCase() === '$skiptoken')?.[1] || null;
  }
  return json({
    files: result.value
      .filter((f) => f.file && graphItem(f.id))
      .map((f) => ({
        id: f.id,
        name: f.name,
        mime: f.file.mimeType ?? null,
        modified: f.lastModifiedDateTime ?? null,
        size: f.size == null ? null : Number(f.size),
      }))
      .sort((a, b) => String(b.modified).localeCompare(String(a.modified))),
    folder_name: typeof folder.name === 'string' ? folder.name.slice(0, 160) : null,
    folder_url: graphLink(folder.webUrl),
    next_page_token: next,
  });
}
async function graphRead(env, token, id) {
  const item = graphDrive + '/items/' + encodeURIComponent(id);
  const meta = await driveReply(env, await driveRequest(env, token, item));
  ensure(meta.file, 415, '폴더나 OneNote 노트는 가져올 수 없습니다. 파일을 선택하세요.');
  ensure(meta.size == null || Number(meta.size) <= driveLimit, 413, driveTooBig);
  const name = driveName(meta.name);
  let response = await driveRequest(env, token, item + '/content', null, true);
  if (response.status === 302) {
    // A short-lived address made for this one file. The access token must not go there.
    let url;
    try {
      url = new URL(response.headers.get('location'));
    } catch {}
    ensure(url?.protocol === 'https:' && !url.username && !url.password && !url.port, 502, driveFailure(env));
    try {
      response = await fetch(url.href, { redirect: 'manual', signal: AbortSignal.timeout(30000) });
    } catch (e) {
      throw driveCut(env, e);
    }
    ensure(response.ok, 502, driveFailure(env));
  }
  return { name, bytes: await driveBody(env, response) };
}
async function graphWrite(env, token, file, bytes) {
  const name = file.name.replace(/["*:<>?/\\|]/g, '_').replace(/^[\s~]+|[\s.]+$/g, '') || '이음 파일';
  const result = await driveSaved(
    env,
    graphItem,
    driveRequest(
      env,
      token,
      graphDrive +
        '/special/approot:/' +
        encodeURIComponent(name) +
        ':/content?@microsoft.graph.conflictBehavior=rename',
      { type: file.mime, body: bytes, method: 'PUT' },
    ),
  );
  return json({ id: result.id, name: result.name || name, url: graphLink(result.webUrl) });
}
async function driveImport(env, owner, data, debate = false) {
  const { id, drive_id } = data;
  const google = env.kind === driveKinds.drive;
  ensure(Number.isSafeInteger(id) && id > 0 && (google ? driveId : graphItem)(drive_id));
  if (debate) await debateDriveRoom(env, owner, data);
  else
    ensure(
      await first(env.DB, 'SELECT id FROM ieum_job WHERE owner=? AND id=?', owner, id),
      404,
      '업무를 확인하세요.',
    );
  const token = await driveAccess(env, owner);
  let { name, bytes } = await (google ? driveRead : graphRead)(env, token, drive_id);
  if (name.length > 160) {
    const suffix = name.match(/\.[a-z\d]{1,10}$/i)?.[0] || '';
    name = name.slice(0, 160 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
  }
  if (debate) return json(await saveDebateReference(env, owner, id, name, bytes));
  return json(await putOwnerFile(env, owner, { id, name, roles: [], kind: 'source' }, bytes));
}
async function driveExport(env, owner, data, debate = false) {
  const { file_id } = data;
  if (debate) await debateDriveRoom(env, owner, data);
  ensure(Number.isSafeInteger(file_id) && file_id > 0);
  // The trusted route selects the table. A client-supplied job or debate
  // flag must never grant access to the other library's matching file number.
  const { file, bytes, checkCurrent } = debate
    ? await getDebateDriveFile(env, owner, data.id, file_id)
    : await getOwnerFile(env, owner, file_id);
  ensure(bytes.byteLength <= driveLimit, 413, driveTooBig);
  const token = await driveAccess(env, owner);
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(file.mime) ? file.mime : 'application/octet-stream';
  if (env.kind === driveKinds.onedrive) {
    if (checkCurrent) await checkCurrent();
    return graphWrite(env, token, { name: file.name, mime }, bytes);
  }
  const boundary = 'ieum-' + random();
  // Only create new private copies in My Drive. No file IDs, parents,
  // sharing settings, or transfer URLs can be supplied by the client.
  const body = new Blob([
    '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n',
    JSON.stringify({ name: file.name }),
    '\r\n--' + boundary + '\r\nContent-Type: ' + mime + '\r\n\r\n',
    bytes,
    '\r\n--' + boundary + '--\r\n',
  ]);
  if (checkCurrent) await checkCurrent();
  const result = await driveSaved(
    env,
    driveId,
    driveRequest(
      env,
      token,
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
      { type: 'multipart/related; boundary=' + boundary, body },
    ),
  );
  return json({
    id: result.id,
    name: result.name || file.name,
    url: 'https://drive.google.com/file/d/' + result.id + '/view',
  });
}
// 하나라도 연결했는지. 예: 새로 설치한 협업실 → false. 새 표가 아직 없으면 undefined(안내만 숨기고 화면은 그대로).
async function driveLinked(db, owner) {
  try {
    return !!(await first(
      db,
      `SELECT 1 AS yes FROM ieum_drive WHERE owner=? AND token_box IS NOT NULL
       UNION ALL SELECT 1 FROM ieum_onedrive WHERE owner=? AND token_box IS NOT NULL`,
      owner,
      owner,
    ));
  } catch {
    return undefined;
  }
}
async function driveEndpoint(req, env, url) {
  const { owner } = viewer(req);
  ensure(url.origin === oauthIssuer, 403, '이음 주소를 확인하세요.');
  const [, route, path] = /^\/api\/(drive|onedrive)\/(.*)$/.exec(url.pathname) || [];
  ensure(route, 404);
  const common = route === 'drive' && driveReady(env);
  // Only what a transfer needs. The OAuth client is filled in below.
  env = {
    DB: env.DB,
    BUCKET: env.BUCKET,
    GOOGLE_DRIVE_TOKEN_KEY: env.GOOGLE_DRIVE_TOKEN_KEY,
    IEUM_EVENTS_KEY: env.IEUM_EVENTS_KEY,
    kind: driveKinds[route],
    path: route,
    ...(common
      ? { clientId: env.GOOGLE_DRIVE_CLIENT_ID, clientSecret: env.GOOGLE_DRIVE_CLIENT_SECRET }
      : {}),
  };
  let data;
  if (path === 'callback') ensure(req.method === 'GET', 405);
  else {
    ensure(req.method === 'POST', 405);
    ensure(req.headers.get('origin') === oauthIssuer, 403, '요청 출처를 확인하세요.');
    ensure(!url.search && !req.headers.has('authorization'), 400);
    ensure(req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === 'application/json', 415);
    // Same account check as the rest of the workspace. Older API callers
    // may omit this optional header. The callback is bound by its owner and state.
    const expected = req.headers.get('X-Ieum-Workspace');
    if (expected !== null)
      ensure(
        expected === (await hash('ieum-compose-v1/' + url.origin + '/' + owner)),
        401,
        '처음 사용한 계정으로 다시 로그인하세요.',
      );
    data = await driveReply(env, req, 16384, 400);
  }
  if (path === 'configure' || path === 'forget') return driveConfigure(env, owner, data, path === 'forget', common);
  const row = await first(
    env.DB,
    `SELECT token_box,connected_at,state_hash,state_until,client_box FROM ${env.kind.table} WHERE owner=?`,
    owner,
  );
  // Old workspace tabs used the same command for cancelling a pending
  // approval and revoking an active connection. Ask stale tabs to reload.
  // Preserve the API for legacy direct callers without a workspace header.
  const browserDisconnect = path === 'disconnect' && req.headers.has('X-Ieum-Workspace');
  if (path !== 'callback' && (path === 'cancel' || browserDisconnect || Object.hasOwn(data, 'revision'))) {
    ensure(data.revision === (await driveRevision(env, owner, row)), 409, driveChanged);
    if (path === 'cancel') return driveCancel(env, owner, row);
    if (path === 'disconnect') ensure(row?.token_box, 409, driveChanged);
  }
  const custom = !!row?.client_box;
  if (custom && driveHasKey(env)) {
    let id, secret;
    try {
      [id, secret] = JSON.parse(await driveBox(env, owner, 'client', row.client_box, true));
    } catch {
      // Even when settings were lost, allow the owner to erase local credentials.
      if (!['status', 'disconnect', 'callback'].includes(path)) throw new Issue(409, driveMissing(env));
    }
    env.clientId = id;
    env.clientSecret = secret;
  }
  if (path === 'callback') return driveCallback(env, owner, url);
  const configured = driveHasKey(env) && !!env.clientId && !!env.clientSecret;
  if (path === 'status') {
    return json({
      configured,
      connected: !!row?.token_box,
      connected_at: row?.connected_at ?? null,
      scope: env.kind.scope,
      can_configure: driveHasKey(env) && !common,
      custom_client: custom,
      redirect_uri: driveReturn(env),
      ...drivePhase(row),
      revision: await driveRevision(env, owner, row),
    });
  }
  if (path === 'disconnect') return driveDisconnect(env, owner, row);
  ensure(['start', 'list', 'import', 'export', 'debate-import', 'debate-export'].includes(path), 404);
  ensure(
    configured,
    503,
    '이 사이트에 ' + env.kind.name + ' 인증 설정이 없습니다. 직접 파일을 올리거나 내려받으세요.',
  );
  if (path === 'start') return driveStart(env, owner, row);
  if (path === 'list') return (route === 'drive' ? driveList : graphList)(env, owner, data);
  if (path === 'debate-import') return driveImport(env, owner, data, true);
  if (path === 'debate-export') return driveExport(env, owner, data, true);
  if (path === 'import') return driveImport(env, owner, data);
  return driveExport(env, owner, data);
}
