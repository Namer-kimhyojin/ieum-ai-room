// Owner sign-in for self-hosted Cloudflare deployments (IEUM_AUTH=access or passkey).
// ChatGPT Sites injects the signed-in owner as oai-authenticated-user-* headers.
// On Cloudflare those headers are client-controlled, so they are always removed
// and only re-added from a verified Cloudflare Access JWT of a configured owner.
// The rest of the worker keeps reading the same headers through viewer().
const accessIdentityHeaders = ['oai-authenticated-user-id', 'oai-authenticated-user-email'];
const accessKeyCache = new Map();
const accessKeyTtl = 3600e3,
  accessRefreshGap = 60e3,
  accessSkew = 60;
const accessText = new TextDecoder();
function accessBytes(part) {
  ensure(typeof part === 'string' && /^[A-Za-z0-9_-]*$/.test(part), 401);
  const b64 = part.replaceAll('-', '+').replaceAll('_', '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
}
function accessConfig(env) {
  const team = String(env.ACCESS_TEAM_DOMAIN || '')
    .trim()
    .toLowerCase()
    .replace(/^https:\/\//, '')
    .replace(/\/+$/, '');
  const aud = String(env.ACCESS_AUD || '').trim().toLowerCase();
  const owners = String(env.IEUM_OWNER_EMAIL || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  ensure(
    /^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) && /^[a-f0-9]{64}$/.test(aud) && owners.length,
    503,
    'Cloudflare Access 설정(ACCESS_TEAM_DOMAIN, ACCESS_AUD, IEUM_OWNER_EMAIL)을 확인하세요.',
  );
  return { team, aud, owners };
}
async function accessKeys(team, refresh = false) {
  const hit = accessKeyCache.get(team);
  const age = hit ? Date.now() - hit.at : Infinity;
  // Unknown key ids trigger at most one refetch per minute, so forged tokens cannot flood the certs endpoint.
  if (hit && (refresh ? age < accessRefreshGap : age < accessKeyTtl)) return hit.keys;
  const r = await fetch('https://' + team + '/cdn-cgi/access/certs', { redirect: 'error' });
  ensure(r.ok, 503, 'Cloudflare Access 인증서를 확인할 수 없습니다.');
  const body = await r.json();
  const keys = Array.isArray(body?.keys) ? body.keys.filter((k) => k?.kty === 'RSA' && typeof k.kid === 'string') : [];
  accessKeyCache.set(team, { at: Date.now(), keys });
  return keys;
}
async function verifyAccessToken(token, cfg) {
  const parts = String(token).split('.');
  if (parts.length !== 3) return null;
  let header, claims;
  try {
    header = JSON.parse(accessText.decode(accessBytes(parts[0])));
    claims = JSON.parse(accessText.decode(accessBytes(parts[1])));
  } catch {
    return null;
  }
  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !claims || typeof claims !== 'object') return null;
  const find = (keys) => keys.find((k) => k.kid === header.kid);
  const jwk = find(await accessKeys(cfg.team)) || find(await accessKeys(cfg.team, true));
  if (!jwk) return null;
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  let signed = false;
  try {
    signed = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      key,
      accessBytes(parts[2]),
      new TextEncoder().encode(parts[0] + '.' + parts[1]),
    );
  } catch {
    return null;
  }
  if (!signed) return null;
  const now = stamp(),
    aud = [].concat(claims.aud);
  if (claims.iss !== 'https://' + cfg.team || !aud.includes(cfg.aud)) return null;
  if (!Number.isFinite(claims.exp) || claims.exp + accessSkew <= now) return null;
  if (claims.nbf !== undefined && !(Number.isFinite(claims.nbf) && claims.nbf - accessSkew <= now)) return null;
  if (typeof claims.email !== 'string' || !claims.email.includes('@')) return null;
  return claims;
}
// scripts/build.mjs sets this to true for Cloudflare builds (IEUM_ORIGIN). There the Sites login
// headers are client-controlled, so an empty IEUM_AUTH must never fall back to 'sites'.
const cloudflareBuild = false; // cloudflare-build
// A rebuilt request keeps Cloudflare's request facts (country, network) for the security log.
function withHeaders(req, headers) {
  const next = new Request(req, { headers });
  if (req.cf && next.cf === undefined) Object.defineProperty(next, 'cf', { value: req.cf });
  return next;
}
// Returns the request with a trusted owner identity, or without one.
async function authenticate(req, env) {
  const configured = String(env.IEUM_AUTH || '').trim();
  if (!configured && cloudflareBuild)
    throw new Issue(503, '로그인 방식(IEUM_AUTH)이 비어 있습니다. wrangler.toml [vars]에 IEUM_AUTH = "passkey"를 넣고 다시 배포하세요.');
  const mode = configured || 'sites';
  ensure(['sites', 'access', 'passkey'].includes(mode), 503, 'IEUM_AUTH 값은 sites, access, passkey 중 하나입니다.');
  authMode = mode;
  if (mode === 'sites') return req;
  const headers = new Headers(req.headers);
  for (const name of accessIdentityHeaders) headers.delete(name);
  if (mode === 'passkey') {
    // 저장소가 쉬는 중(하루 한도)이면 로그인 여부를 읽지 못한다. 쪽을 여는 요청(/room · 로그인 화면)에서는 로그인하지 않은 것으로 다뤄
    // 로그인 화면으로 보낸다. 거기서 ‘저장소가 쉬는 중 · 오전 9시에 다시 열립니다’를 읽는다(worker/login-page.js).
    // 권한은 주지 않는 쪽이므로 더 엄격하다. API와 그 밖의 요청은 그대로 503 storage_limit로 까닭을 알린다.
    // 예) 한도 넘은 날 /room → 302 /login?next=%2Froom (전에는 화면에 {"code":"storage_limit",…} 글만 보였다)
    const page = req.method === 'GET' && [...passkeyPages, '/login', '/login.js', '/login.css'].includes(new URL(req.url).pathname);
    const owner = await passkeyOwner(req, env).catch((e) => {
      if (page && storageLimited(e)) return null;
      throw e;
    });
    if (owner) headers.set('oai-authenticated-user-id', owner);
    return withHeaders(req, headers);
  }
  const token = req.headers.get('cf-access-jwt-assertion');
  if (token) {
    const cfg = accessConfig(env);
    const claims = await verifyAccessToken(token, cfg);
    const email = claims?.email.trim().toLowerCase();
    if (email && cfg.owners.includes(email)) {
      // Email, not the IdP-specific subject, keeps the owner stable if the login method changes.
      headers.set('oai-authenticated-user-id', 'cf:' + email);
      headers.set('oai-authenticated-user-email', email);
    }
  }
  return withHeaders(req, headers);
}
