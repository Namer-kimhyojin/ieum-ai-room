// Owner-initiated Google Drive transfers. No bearer or refresh token is exposed
// to a browser, an assistant, or a user-provided URL.
const driveScope = 'https://www.googleapis.com/auth/drive.file';
const driveAPI = 'https://www.googleapis.com/drive/v3/files';
const driveLimit = 8 * 1024 * 1024;
const driveId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,256}$/.test(v);
const driveMissing = 'Google Drive 연결을 확인하고 다시 승인하세요.';
const driveFailure = 'Google Drive 요청을 완료하지 못했습니다. 연결과 파일 권한을 확인하세요.';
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
function driveHasKey(env) {
  return typeof env.GOOGLE_DRIVE_TOKEN_KEY === 'string' && /^[\da-f]{64}$/i.test(env.GOOGLE_DRIVE_TOKEN_KEY);
}
function driveReady(env) {
  return (
    driveHasKey(env) &&
    typeof env.GOOGLE_DRIVE_CLIENT_ID === 'string' &&
    !!env.GOOGLE_DRIVE_CLIENT_ID.trim() &&
    typeof env.GOOGLE_DRIVE_CLIENT_SECRET === 'string' &&
    !!env.GOOGLE_DRIVE_CLIENT_SECRET.trim()
  );
}
async function driveConfigure(env, owner, data, forget) {
  const locked = 'Google 인증을 진행 중이거나 이미 연결되어 있습니다. 먼저 연결을 해제하세요.';
  if (forget) {
    const removed = await first(
      env.DB,
      `DELETE FROM ieum_drive WHERE owner=? AND client_box IS NOT NULL
      AND token_box IS NULL AND (state_until IS NULL OR state_until BETWEEN 1 AND ?) RETURNING owner`,
      owner,
      stamp(),
    );
    ensure(removed, 409, locked);
    return json({ ok: true });
  }
  ensure(driveHasKey(env) && !driveReady(env), 409, '개인 인증 설정을 사용할 수 없습니다.');
  const id = valid(data.client_id, 256),
    secret = valid(data.client_secret, 256);
  ensure(
    /^[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/.test(id) && /^[\w.-]{8,256}$/.test(secret),
    400,
    'Google 웹 애플리케이션의 클라이언트 ID와 보안 비밀번호를 확인하세요.',
  );
  const client = await driveBox(env, owner, 'client', JSON.stringify([id, secret]));
  const saved = await first(
    env.DB,
    `INSERT INTO ieum_drive(owner,client_box) VALUES(?,?)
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
  const bytes = Uint8Array.from(env.GOOGLE_DRIVE_TOKEN_KEY.match(/../g), (h) => parseInt(h, 16));
  const key = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
  const additionalData = utf8.encode(
    JSON.stringify([
      'ieum-drive-v1',
      oauthIssuer,
      purpose === 'client' ? null : env.GOOGLE_DRIVE_CLIENT_ID,
      owner,
      purpose,
    ]),
  );
  if (open) {
    try {
      const box = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
      const clear = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: box.slice(0, 12), additionalData },
        key,
        box.slice(12),
      );
      return new TextDecoder().decode(clear);
    } catch {
      throw new Issue(409, '연결 정보를 읽을 수 없습니다. 연결을 해제한 뒤 다시 승인하세요.');
    }
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    utf8.encode(value),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(ciphertext)));
}
async function driveFetch(url, init) {
  // Never forward a grant or a bearer token to a redirect target.
  const target = new URL(url);
  ensure(
    ['https://www.googleapis.com', 'https://oauth2.googleapis.com'].includes(target.origin) &&
      !target.username &&
      !target.password,
    403,
    driveFailure,
  );
  try {
    return await fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(30000) });
  } catch {
    throw new Issue(502, driveFailure);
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
async function driveJson(message, max = 1024 * 1024, code = 502) {
  const bytes = await driveBytes(message, max);
  try {
    const data = JSON.parse(new TextDecoder().decode(bytes));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {}
  throw new Issue(code, code === 400 ? '요청 형식을 확인하세요.' : driveFailure);
}
const driveChanged = 'Google Drive 연결 상태가 바뀌었습니다. 연결 상태를 다시 확인하세요.';
// A comparison value for stale tabs. It cannot be used as OAuth state or as a token.
function driveRevision(owner, row) {
  return hash(
    JSON.stringify([
      'ieum-drive-status-v1',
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
        `UPDATE ieum_drive SET state_hash=?,state_until=?,verifier=?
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
        `INSERT INTO ieum_drive(owner,state_hash,state_until,verifier)
         VALUES(?,?,?,?) ON CONFLICT(owner) DO NOTHING RETURNING owner`,
        owner,
        digest,
        expires,
        box,
      );
  ensure(row, 409, driveChanged);
  const target = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  target.search = new URLSearchParams({
    client_id: env.GOOGLE_DRIVE_CLIENT_ID,
    redirect_uri: oauthIssuer + '/api/drive/callback',
    response_type: 'code',
    scope: driveScope,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'false',
    state,
    code_challenge_method: 'S256',
    code_challenge: await s256(verifier),
  });
  return json({
    url: target.href,
    expires_at: expires,
    revision: await driveRevision(owner, { ...old, state_hash: digest }),
  });
}
async function driveExchange(env, grant) {
  const response = await driveFetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      client_id: env.GOOGLE_DRIVE_CLIENT_ID,
      client_secret: env.GOOGLE_DRIVE_CLIENT_SECRET,
      ...grant,
    }),
  });
  const data = await driveJson(response, 32768);
  if (!response.ok && data.error === 'invalid_grant') return null;
  ensure(
    response.ok &&
      /^Bearer$/i.test(data.token_type) &&
      typeof data.access_token === 'string' &&
      /^[!-~]{1,8192}$/.test(data.access_token) &&
      (data.scope === undefined || data.scope === driveScope) &&
      (data.refresh_token === undefined ||
        (typeof data.refresh_token === 'string' && /^[!-~]{1,8192}$/.test(data.refresh_token))),
    502,
    driveFailure,
  );
  return data;
}
async function driveCallback(env, owner, url) {
  const finish = (status) =>
    new Response(null, {
      status: 303,
      headers: { ...head, Location: oauthIssuer + '/room?drive=' + status },
    });
  const p = url.searchParams;
  if (
    !driveReady(env) ||
    url.search.length > 8192 ||
    invalidFields(p) ||
    !/^[a-f0-9]{80}$/.test(p.get('state') || '') ||
    (p.has('iss') && p.get('iss') !== 'https://accounts.google.com')
  )
    return finish('failed');
  const digest = await hash(p.get('state'));
  // Change the digest when claiming. The same state can never start a second exchange.
  const processing = 'processing:' + digest;
  const claim = await first(
    env.DB,
    `UPDATE ieum_drive SET state_hash=?,state_until=?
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
    if (p.has('error') || !p.get('code') || (p.has('scope') && p.get('scope') !== driveScope))
      return finish('failed');
    const grant = await driveExchange(env, {
      grant_type: 'authorization_code',
      code: p.get('code'),
      redirect_uri: oauthIssuer + '/api/drive/callback',
      code_verifier: await driveBox(env, owner, 'pkce', claim.verifier, true),
    });
    if (!grant?.refresh_token) return finish('failed');
    const linked = await first(
      env.DB,
      `UPDATE ieum_drive SET token_box=?,connected_at=?,state_hash=NULL,
      state_until=NULL,verifier=NULL WHERE owner=? AND state_hash=? AND state_until>? AND token_box IS NULL RETURNING owner`,
      await driveBox(env, owner, 'refresh', grant.refresh_token),
      stamp(),
      owner,
      processing,
      stamp(),
    );
    return finish(linked ? 'connected' : 'failed');
  } catch {
    return finish('failed');
  } finally {
    await run(
      env.DB,
      'UPDATE ieum_drive SET state_hash=NULL,state_until=NULL,verifier=NULL WHERE owner=? AND state_hash=?',
      owner,
      processing,
    );
  }
}
async function driveAccess(env, owner) {
  const row = await first(env.DB, 'SELECT token_box FROM ieum_drive WHERE owner=?', owner);
  ensure(row?.token_box, 409, driveMissing);
  const grant = await driveExchange(env, {
    grant_type: 'refresh_token',
    refresh_token: await driveBox(env, owner, 'refresh', row.token_box, true),
  });
  if (!grant) {
    await run(
      env.DB,
      'UPDATE ieum_drive SET token_box=NULL,connected_at=NULL WHERE owner=? AND token_box=?',
      owner,
      row.token_box,
    );
    throw new Issue(409, driveMissing);
  }
  const active = grant.refresh_token
    ? await first(
        env.DB,
        'UPDATE ieum_drive SET token_box=? WHERE owner=? AND token_box=? RETURNING owner',
        await driveBox(env, owner, 'refresh', grant.refresh_token),
        owner,
        row.token_box,
      )
    : await first(env.DB, 'SELECT owner FROM ieum_drive WHERE owner=? AND token_box=?', owner, row.token_box);
  ensure(active, 409, driveMissing);
  return grant.access_token;
}
async function driveCancel(env, owner, old) {
  // Cancel only the unclaimed request the owner saw. Never decrypt or revoke a grant.
  ensure(old?.state_hash && !old.token_box && !drivePhase(old).processing, 409, driveChanged);
  const removed = await first(
    env.DB,
    `UPDATE ieum_drive SET state_hash=NULL,state_until=NULL,verifier=NULL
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
      `UPDATE ieum_drive SET token_box=NULL,connected_at=NULL,state_hash=NULL,
      state_until=NULL,verifier=NULL WHERE owner=? AND token_box IS ? AND state_hash IS ? RETURNING owner`,
      owner,
      old.token_box,
      old.state_hash,
    );
    ensure(removed, 409, '연결 상태가 변경되었습니다. 새로고침 후 다시 시도하세요.');
  }
  let revoked = !old?.token_box;
  if (old?.token_box && driveReady(env)) {
    try {
      const token = await driveBox(env, owner, 'refresh', old.token_box, true);
      const response = await driveFetch('https://oauth2.googleapis.com/revoke', {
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
async function driveRequest(token, url, upload) {
  const headers = { Authorization: 'Bearer ' + token };
  if (upload) headers['Content-Type'] = upload.type;
  const response = await driveFetch(url, { headers, method: upload ? 'POST' : 'GET', body: upload?.body });
  if (!response.ok) {
    await response.body?.cancel();
    if (response.status === 401) throw new Issue(409, driveMissing);
    if (response.status === 403 || response.status === 404)
      throw new Issue(403, '이음에 접근을 허용한 Google Drive 파일인지 확인하세요.');
    throw new Issue(response.status === 429 ? 429 : 502, driveFailure);
  }
  return response;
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
  const result = await driveJson(await driveRequest(await driveAccess(env, owner), driveAPI + '?' + params));
  ensure(Array.isArray(result.files), 502, driveFailure);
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
async function driveImport(env, owner, data, debate = false) {
  const { id, drive_id } = data;
  ensure(Number.isSafeInteger(id) && id > 0 && driveId(drive_id));
  if (debate) await debateDriveRoom(env, owner, data);
  else
    ensure(
      await first(env.DB, 'SELECT id FROM ieum_job WHERE owner=? AND id=?', owner, id),
      404,
      '업무를 확인하세요.',
    );
  const token = await driveAccess(env, owner);
  const item = driveAPI + '/' + drive_id;
  const meta = await driveJson(
    await driveRequest(
      token,
      item + '?supportsAllDrives=true&fields=id,name,mimeType,size,trashed,capabilities(canDownload)',
    ),
  );
  ensure(
    meta.id === drive_id && !meta.trashed && meta.capabilities?.canDownload !== false,
    403,
    '가져올 수 없는 파일입니다.',
  );
  let name = valid(meta.name, 1024)
    .normalize('NFC')
    .replace(/[\\/\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:*?"<>|]/g, '_');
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
  if (name.length > 160) {
    const suffix = name.match(/\.[a-z\d]{1,10}$/i)?.[0] || '';
    name = name.slice(0, 160 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix;
  }
  const bytes = await driveBytes(await driveRequest(token, item + path));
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
  const boundary = 'ieum-' + random();
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(file.mime) ? file.mime : 'application/octet-stream';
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
  const result = await driveJson(
    await driveRequest(
      token,
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name',
      { type: 'multipart/related; boundary=' + boundary, body },
    ),
  );
  ensure(driveId(result.id), 502, driveFailure);
  return json({
    id: result.id,
    name: result.name || file.name,
    url: 'https://drive.google.com/file/d/' + result.id + '/view',
  });
}
async function driveEndpoint(req, env, url) {
  const { owner } = viewer(req);
  ensure(url.origin === oauthIssuer, 403, '이음 주소를 확인하세요.');
  const path = url.pathname.slice('/api/drive/'.length);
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
    data = await driveJson(req, 16384, 400);
  }
  if (path === 'configure' || path === 'forget') return driveConfigure(env, owner, data, path === 'forget');
  const row = await first(
    env.DB,
    'SELECT token_box,connected_at,state_hash,state_until,client_box FROM ieum_drive WHERE owner=?',
    owner,
  );
  // Old workspace tabs used the same command for cancelling a pending
  // approval and revoking an active connection. Ask stale tabs to reload.
  // Preserve the API for legacy direct callers without a workspace header.
  const browserDisconnect = path === 'disconnect' && req.headers.has('X-Ieum-Workspace');
  if (path !== 'callback' && (path === 'cancel' || browserDisconnect || Object.hasOwn(data, 'revision'))) {
    ensure(data.revision === (await driveRevision(owner, row)), 409, driveChanged);
    if (path === 'cancel') return driveCancel(env, owner, row);
    if (path === 'disconnect') ensure(row?.token_box, 409, driveChanged);
  }
  const custom = !!row?.client_box;
  const common = driveReady(env);
  if (custom) {
    let id, secret;
    try {
      [id, secret] = JSON.parse(await driveBox(env, owner, 'client', row.client_box, true));
    } catch {
      // Even when settings were lost, allow the owner to erase local credentials.
      if (!['status', 'disconnect', 'callback'].includes(path)) throw new Issue(409, driveMissing);
    }
    env = {
      BUCKET: env.BUCKET,
      GOOGLE_DRIVE_TOKEN_KEY: env.GOOGLE_DRIVE_TOKEN_KEY,
      DB: env.DB,
      GOOGLE_DRIVE_CLIENT_ID: id,
      GOOGLE_DRIVE_CLIENT_SECRET: secret,
    };
  }
  if (path === 'callback') return driveCallback(env, owner, url);
  const configured = driveReady(env);
  if (path === 'status') {
    return json({
      configured,
      connected: !!row?.token_box,
      connected_at: row?.connected_at ?? null,
      scope: driveScope,
      can_configure: driveHasKey(env) && !common,
      custom_client: custom,
      redirect_uri: oauthIssuer + '/api/drive/callback',
      ...drivePhase(row),
      revision: await driveRevision(owner, row),
    });
  }
  if (path === 'disconnect') return driveDisconnect(env, owner, row);
  ensure(['start', 'list', 'import', 'export', 'debate-import', 'debate-export'].includes(path), 404);
  ensure(
    configured,
    503,
    '이 사이트에 Google Drive 인증 설정이 없습니다. 직접 파일을 올리거나 내려받으세요.',
  );
  if (path === 'start') return driveStart(env, owner, row);
  if (path === 'list') return driveList(env, owner, data);
  if (path === 'debate-import') return driveImport(env, owner, data, true);
  if (path === 'debate-export') return driveExport(env, owner, data, true);
  if (path === 'import') return driveImport(env, owner, data);
  return driveExport(env, owner, data);
}
