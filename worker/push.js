// 휴대폰 웹 알림(Web Push): 이음이 깨울 수 없는 비서(피클·뮤즈·제미나이·그록 등)에게 새 요청이 생기면
// 소유자 휴대폰에 알림을 보낸다. 예: '새 요청 2건 · 그록 1, 뮤즈 1' → 눌러서 그 앱을 열고 "이음 업무 확인해줘".
// 내용 없는 알림(빈 본문)만 보내므로 암호화가 필요 없고, 알림 문구는 서비스 워커가 /api/pushpeek로 가져온다.
// 발신 키(VAPID)는 처음 켤 때 이 D1에 한 번 만들고, 구독 주소는 알려진 푸시 서비스 주소만 받는다.
const pushDefaultRoles = ['pickle', 'muse', 'gemini', 'grok'];
const pushHosts = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com', 'notify.windows.com', 'push.services.mozilla.com'];
const pushMaxSubs = 5;
const pushB64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function pushEndpointOk(value) {
  if (typeof value !== 'string' || value.length > 1000) return false;
  let u;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  const h = u.hostname.toLowerCase();
  return u.protocol === 'https:' && !u.port && !u.username && !u.password && pushHosts.some((x) => h === x || h.endsWith('.' + x));
}
async function pushKey(db, create = false) {
  const row = await first(db, 'SELECT public_key,private_jwk FROM ieum_push_key WHERE id=1');
  if (row || !create) return row;
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const public_key = pushB64(await crypto.subtle.exportKey('raw', pair.publicKey));
  const private_jwk = JSON.stringify(await crypto.subtle.exportKey('jwk', pair.privateKey));
  await run(db, 'INSERT OR IGNORE INTO ieum_push_key(id,public_key,private_jwk,created) VALUES(1,?,?,?)', public_key, private_jwk, stamp());
  return first(db, 'SELECT public_key,private_jwk FROM ieum_push_key WHERE id=1');
}
// VAPID(RFC 8292) 서명: ES256 JWT. aud는 푸시 서비스 주소, sub는 이 협업실 주소.
async function pushAuth(key, endpoint) {
  const enc = (o) => pushB64(new TextEncoder().encode(JSON.stringify(o)));
  const body = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud: new URL(endpoint).origin, exp: stamp() + 12 * 3600, sub: oauthIssuer });
  const priv = await crypto.subtle.importKey('jwk', JSON.parse(key.private_jwk), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, priv, new TextEncoder().encode(body));
  return 'vapid t=' + body + '.' + pushB64(sig) + ', k=' + key.public_key;
}
async function pushSend(db, key, sub) {
  try {
    const r = await fetch(sub.endpoint, {
      method: 'POST',
      headers: { TTL: '3600', Urgency: 'high', Authorization: await pushAuth(key, sub.endpoint), 'Content-Length': '0' },
    });
    if (r.status === 404 || r.status === 410)
      await run(db, 'DELETE FROM ieum_push_sub WHERE owner=? AND endpoint_hash=?', sub.owner, sub.endpoint_hash);
    else if (r.ok) await run(db, 'UPDATE ieum_push_sub SET last_ok=?,fails=0 WHERE owner=? AND endpoint_hash=?', stamp(), sub.owner, sub.endpoint_hash);
    else await run(db, 'UPDATE ieum_push_sub SET fails=fails+1 WHERE owner=? AND endpoint_hash=?', sub.owner, sub.endpoint_hash);
    return r.ok;
  } catch {
    await run(db, 'UPDATE ieum_push_sub SET fails=fails+1 WHERE owner=? AND endpoint_hash=?', sub.owner, sub.endpoint_hash);
    return false;
  }
}
// 새 요청(liveSync 대기열)에서 구독한 비서 몫만 골라, 아직 알리지 않은 것을 묶어 한 번 보낸다.
// 구독 이전에 생긴 요청은 알리지 않는다. 알린 요청은 다시 알리지 않는다(30일 보관).
async function deliverPush(env, owner, queue) {
  const db = env.DB;
  // 일시정지 중에는 비서를 부르라고 알리지 않는다. 알린 것으로 적지 않으므로 다시 시작하면 한 번에 묶어 알린다.
  if (await roomPause(db, owner)) return;
  const subs = await all(db, 'SELECT * FROM ieum_push_sub WHERE owner=? AND fails<5', owner);
  if (!subs.length || !Array.isArray(queue) || !queue.length) return;
  const wanted = new Set(subs.flatMap((s) => JSON.parse(s.roles || '[]')));
  const since = Math.min(...subs.map((s) => s.created));
  const fresh = queue.filter((e) => wanted.has(e.role) && typeof e.event_id === 'string' && Number.isSafeInteger(e.at) && e.at >= since);
  if (!fresh.length) return;
  const sent = new Set((await all(db, 'SELECT event_key FROM ieum_push_sent WHERE owner=? AND event_key IN (SELECT value FROM json_each(?))',
    owner, JSON.stringify(fresh.map((e) => e.event_id)))).map((r) => r.event_key));
  const news = fresh.filter((e) => !sent.has(e.event_id));
  if (!news.length) return;
  const t = stamp();
  for (const e of news) await run(db, 'INSERT OR IGNORE INTO ieum_push_sent(owner,event_key,at) VALUES(?,?,?)', owner, e.event_id, t);
  await run(db, 'DELETE FROM ieum_push_sent WHERE owner=? AND at<?', owner, t - 30 * 86400);
  const by = {};
  for (const e of news) by[e.role] = (by[e.role] || 0) + 1;
  const body = Object.entries(by).map(([r, n]) => roleNames[r] + ' ' + n + '건').join(', ');
  await run(db, `INSERT INTO ieum_push_note(owner,title,body,at) VALUES(?,?,?,?)
    ON CONFLICT(owner) DO UPDATE SET title=excluded.title,body=excluded.body,at=excluded.at`,
    owner, '이음 · 새 요청 ' + news.length + '건', body + ' · 해당 앱에서 “이음 업무 확인해줘”라고 보내세요.', t);
  const key = await pushKey(db);
  if (!key) return;
  await Promise.allSettled(subs.filter((s) => JSON.parse(s.roles || '[]').some((r) => by[r])).map((s) => pushSend(db, key, s)));
}
// 소유자 화면: key(발신 키) · subscribe · unsubscribe · remove(다른 기기 알림 끄기) · list · test
async function pushAction(db, owner, data, ua = '') {
  const action = data?.action;
  if (action === 'key') return { public_key: (await pushKey(db, true)).public_key, default_roles: pushDefaultRoles };
  if (action === 'list') {
    const rows = await all(db, 'SELECT endpoint,roles,label,created,last_ok,fails FROM ieum_push_sub WHERE owner=? ORDER BY created', owner);
    return { subs: rows.map((r) => ({ id: r.endpoint.slice(-12), host: new URL(r.endpoint).hostname, roles: JSON.parse(r.roles), label: r.label, created: r.created, last_ok: r.last_ok, fails: r.fails })),
      default_roles: pushDefaultRoles };
  }
  if (action === 'remove') {
    ensure(typeof data.id === 'string' && data.id.length === 12 && !/[\s'"]/.test(data.id), 400, '기기를 다시 고르세요.');
    await run(db, 'DELETE FROM ieum_push_sub WHERE owner=? AND substr(endpoint,-12)=?', owner, data.id);
    return { ok: true };
  }
  const endpoint = data?.endpoint;
  if (action === 'unsubscribe') {
    ensure(typeof endpoint === 'string');
    await run(db, 'DELETE FROM ieum_push_sub WHERE owner=? AND endpoint_hash=?', owner, await hash(endpoint));
    return { ok: true };
  }
  if (action === 'subscribe') {
    if (!pushEndpointOk(endpoint)) throw new Issue(400, '이 브라우저의 알림 주소를 쓸 수 없습니다. Chrome·Edge·Firefox·Safari 최신 버전에서 켜 주세요.');
    const list = Array.isArray(data.roles) ? [...new Set(data.roles)] : pushDefaultRoles;
    ensure(list.length > 0 && list.every((r) => roles.includes(r)));
    // 기기 이름. 예: 'Windows · Chrome' · 'Android · 삼성 인터넷'
    const label = ua ? uaLabel(ua) : typeof data.label === 'string' ? data.label.slice(0, 40) : '';
    const count = (await first(db, 'SELECT count(*) AS n FROM ieum_push_sub WHERE owner=? AND endpoint_hash<>?', owner, await hash(endpoint))).n;
    if (count >= pushMaxSubs) throw new Issue(400, '알림 받는 기기는 ' + pushMaxSubs + '대까지입니다. 쓰지 않는 기기의 알림을 먼저 끄세요.');
    await pushKey(db, true);
    await run(db, `INSERT INTO ieum_push_sub(owner,endpoint_hash,endpoint,roles,label,created,fails) VALUES(?,?,?,?,?,?,0)
      ON CONFLICT(owner,endpoint_hash) DO UPDATE SET roles=excluded.roles,label=coalesce(nullif(excluded.label,''),label),fails=0`,
      owner, await hash(endpoint), endpoint, JSON.stringify(list), label, stamp());
    return { ok: true, roles: list };
  }
  if (action === 'test') {
    ensure(typeof endpoint === 'string');
    const sub = await first(db, 'SELECT * FROM ieum_push_sub WHERE owner=? AND endpoint_hash=?', owner, await hash(endpoint));
    if (!sub) throw new Issue(404, '이 기기의 알림이 꺼져 있습니다.');
    await run(db, `INSERT INTO ieum_push_note(owner,title,body,at) VALUES(?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET title=excluded.title,body=excluded.body,at=excluded.at`, owner, '이음 · 알림 시험', '이 기기로 알림이 옵니다.', stamp());
    return { ok: await pushSend(db, await pushKey(db), sub) };
  }
  throw new Issue(400, '알 수 없는 알림 요청입니다.');
}
async function pushPeek(db, owner) {
  const note = await first(db, 'SELECT title,body,at FROM ieum_push_note WHERE owner=?', owner);
  return note || { title: '이음', body: '새 요청이 있습니다.', at: null };
}
