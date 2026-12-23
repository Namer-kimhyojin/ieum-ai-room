// Security log, request metadata and owner step-up (a fresh passkey check before sensitive work).
// Never stores a raw IP address or a secret: ip_hash is an HMAC with this install's own salt
// (ieum_security_salt), cut to 16 hex characters. Details keep only short, non-secret fields.
const securityKeep = 90 * 86400;
const stepUpSeconds = 300;
// New-connection events counted by the room's security badge.
const securityConnectEvents = [
  'key_issue',
  'rest_key_issue',
  'pair_approve',
  'oauth_consent',
  'browser_link',
  'passkey_add',
  'invite_create',
];
const securitySecretField = /token|key|secret|code|password|hash|mark|ticket|cookie|verifier|challenge/i;
const securityKeys = new WeakMap();
async function securityKey(db) {
  if (!db || typeof db !== 'object') return null;
  if (securityKeys.has(db)) return securityKeys.get(db);
  const row = await first(db, 'SELECT salt FROM ieum_security_salt WHERE id=1');
  if (!row?.salt) return null;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(row.salt),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  securityKeys.set(db, key);
  return key;
}
// The network an address belongs to. IPv6 users get a whole /64 and can switch addresses inside it
// freely, so an IPv6 address counts as its /64 (per-network limits stay per network).
// 2001:db8:1:2:aaaa::1 → 2001:db8:1:2::/64 · ::ffff:198.51.100.1 → 198.51.100.1 · IPv4 unchanged.
function ipNetwork(ip) {
  const raw = typeof ip === 'string' ? ip.trim().toLowerCase().replace(/%.*$/, '') : '';
  if (!raw.includes(':')) return raw;
  let body = raw;
  // An embedded IPv4 tail (…:1.2.3.4) takes two groups.
  const tail = body.match(/(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (tail) {
    const [a, b, c, d] = tail.slice(1).map(Number);
    body = body.slice(0, -tail[0].length) + ((a << 8) | b).toString(16) + ':' + ((c << 8) | d).toString(16);
  }
  const halves = body.split('::');
  if (halves.length > 2) return raw;
  const part = (s) => (s ? s.split(':') : []);
  const head = part(halves[0]),
    rest = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - rest.length;
  if (fill < (halves.length === 2 ? 1 : 0) || (halves.length === 1 && head.length !== 8)) return raw;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...rest];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return raw;
  const n = groups.map((g) => parseInt(g, 16));
  // IPv4-mapped (::ffff:a.b.c.d): the IPv4 address itself.
  if (n.slice(0, 5).every((v) => v === 0) && n[5] === 0xffff)
    return [n[6] >> 8, n[6] & 255, n[7] >> 8, n[7] & 255].join('.');
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64';
}
// Who made a request, without keeping the address itself. db is needed only for ip_hash.
// ip_hash names the network: the IPv4 address, or the IPv6 /64 (ipNetwork).
async function reqMeta(req, db) {
  const cf = (req && req.cf) || {};
  const ip = ipNetwork(req?.headers?.get('cf-connecting-ip') || '');
  let ip_hash = null;
  if (ip && db) {
    try {
      const key = await securityKey(db);
      if (key) {
        const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(ip)));
        ip_hash = [...mac.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('');
      }
    } catch {
      ip_hash = null;
    }
  }
  const text = (v, n) => (typeof v === 'string' && v.trim() ? v.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, n) : null);
  return {
    ip_hash,
    country: typeof cf.country === 'string' && /^[A-Z0-9]{2}$/i.test(cf.country) ? cf.country.toUpperCase() : null,
    asn: Number.isSafeInteger(cf.asn) ? cf.asn : null,
    org: text(cf.asOrganization, 80),
    ua: text(req?.headers?.get('user-agent'), 160),
  };
}
// Short, readable device name for lists: "Windows · Chrome".
function uaLabel(ua) {
  if (!ua) return '알 수 없는 기기';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /iPhone|iPad/.test(ua)
      ? 'iPhone·iPad'
      : /Android/.test(ua)
        ? 'Android'
        : /Mac OS X|Macintosh/.test(ua)
          ? 'Mac'
          : /Linux|CrOS/.test(ua)
            ? 'Linux'
            : '기타';
  const app = /Edg\//.test(ua)
    ? 'Edge'
    : /SamsungBrowser/.test(ua)
      ? '삼성 인터넷'
      : /Whale\//.test(ua)
        ? '웨일'
        : /Chrome\//.test(ua)
          ? 'Chrome'
          : /Firefox\//.test(ua)
            ? 'Firefox'
            : /Safari\//.test(ua)
              ? 'Safari'
              : '앱';
  return os + ' · ' + app;
}
function securityDetail(detail) {
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  const out = {};
  for (const [k, v] of Object.entries(detail).slice(0, 12)) {
    if (securitySecretField.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 120);
    else if (typeof v === 'number' || typeof v === 'boolean' || v === null) out[k] = v;
    else if (Array.isArray(v)) out[k] = v.filter((x) => typeof x === 'string' || typeof x === 'number').slice(0, 8);
  }
  return Object.keys(out).length ? out : null;
}
// Records one event. Logging never blocks or fails the action it describes.
async function securityLog(db, owner, event, req, detail = null) {
  try {
    if (!db || typeof owner !== 'string' || !owner || !/^[a-z_]{2,32}$/.test(event)) return;
    const meta = await reqMeta(req, db),
      t = stamp(),
      clean = securityDetail(detail);
    await run(
      db,
      'INSERT INTO ieum_security_log(owner,at,event,ip_hash,country,asn,org,ua,detail) VALUES(?,?,?,?,?,?,?,?,?)',
      owner,
      t,
      event,
      meta.ip_hash,
      meta.country,
      meta.asn,
      meta.org,
      meta.ua,
      clean ? JSON.stringify(clean) : null,
    );
    await run(db, 'DELETE FROM ieum_security_log WHERE owner=? AND at<?', owner, t - securityKeep);
  } catch {
    console.warn('Security log skipped');
  }
}
// session: { stepup_at } of the current owner session (passkeyOwner sets env.ownerSession).
function isStepUpFresh(session, seconds = stepUpSeconds) {
  const at = session?.stepup_at;
  const t = stamp();
  return Number.isFinite(at) && at <= t + 60 && at > t - seconds;
}
// Owner API calls that need step-up only for some inputs (worker/index.js also has ownerStepUpPaths).
// rest issue: a new REST key · devicecommand disconnect: revokes a PC's REST keys.
// content: 내 인스타그램·페이스북·쓰레드 연결, 승인 없이 올리기 켜기
const ownerStepUpWhen = (path, data) =>
  (path === 'content' && ((data?.action === 'account' && ['paste', 'client', 'start'].includes(data.op)) || (data?.action === 'rule' && data.mode === 'auto'))) ||
  (path === 'rest' && data?.action === 'issue') || (path === 'devicecommand' && data?.type === 'disconnect');
// Sensitive owner work needs a passkey check within the last 5 minutes. Only the built-in
// passkey sign-in can re-check; Sites and Cloudflare Access sign the owner in elsewhere.
function requireStepUp(env, seconds = stepUpSeconds) {
  if (authMode !== 'passkey') return;
  if (!isStepUpFresh(env?.ownerSession, seconds)) throw new Issue(403, 'stepup_required');
}
const securityRow = (r) => {
  let detail = null;
  try {
    detail = r.detail ? JSON.parse(r.detail) : null;
  } catch {
    detail = null;
  }
  return {
    at: r.at,
    event: r.event,
    country: r.country,
    asn: r.asn,
    org: r.org,
    device: r.ua ? uaLabel(r.ua) : null,
    ip: r.ip_hash,
    detail,
  };
};
// Owner API: securitylog (latest 200) and securityalerts (new connections and new sign-in countries, 7 days).
async function securityAction(db, owner, path, data) {
  ensure(data && typeof data === 'object' && !Object.keys(data).length, 400, '요청 형식을 확인하세요.');
  const t = stamp();
  if (path === 'securitylog') {
    const rows = await all(
      db,
      'SELECT at,event,ip_hash,country,asn,org,ua,detail FROM ieum_security_log WHERE owner=? ORDER BY at DESC,id DESC LIMIT 200',
      owner,
    );
    return { keep_days: securityKeep / 86400, items: rows.map(securityRow) };
  }
  ensure(path === 'securityalerts', 404, '경로를 확인하세요.');
  const since = t - 7 * 86400;
  const marks = securityConnectEvents.map(() => '?').join(',');
  const recent = await all(
    db,
    `SELECT at,event,ip_hash,country,asn,org,ua,detail FROM ieum_security_log
     WHERE owner=? AND at>=? AND event IN (${marks}) ORDER BY at DESC,id DESC LIMIT 50`,
    owner,
    since,
    ...securityConnectEvents,
  );
  const countries = async (op) =>
    (
      await all(
        db,
        `SELECT DISTINCT country FROM ieum_security_log WHERE owner=? AND event='login' AND country IS NOT NULL AND at${op}?`,
        owner,
        since,
      )
    ).map((r) => r.country);
  const known = await countries('<');
  // The very first sign-ins of an install have nothing to compare with.
  const fresh = known.length ? (await countries('>=')).filter((c) => !known.includes(c)) : [];
  return {
    since,
    count: recent.length + fresh.length,
    connections: recent.map(securityRow),
    new_countries: fresh,
  };
}
