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
// 'sent' 보냄 · 'later' 잠깐의 오류(429·5xx·끊김) · 'no' 거절. 잠깐의 오류까지 세면 알림 회사가 흔들린 날 뒤로 알림이 영영 꺼진다.
async function pushSend(db, key, sub) {
  let r;
  try {
    r = await fetch(sub.endpoint, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(10000),
      headers: { TTL: '3600', Urgency: 'high', Authorization: await pushAuth(key, sub.endpoint), 'Content-Length': '0' },
    });
  } catch {
    return 'later';
  }
  if (r.status === 429 || r.status >= 500) return 'later';
  if (r.status === 404 || r.status === 410)
    await run(db, 'DELETE FROM ieum_push_sub WHERE owner=? AND endpoint_hash=?', sub.owner, sub.endpoint_hash);
  else if (r.ok) await run(db, 'UPDATE ieum_push_sub SET last_ok=?,fails=0 WHERE owner=? AND endpoint_hash=?', stamp(), sub.owner, sub.endpoint_hash);
  else await run(db, 'UPDATE ieum_push_sub SET fails=fails+1 WHERE owner=? AND endpoint_hash=?', sub.owner, sub.endpoint_hash);
  return r.ok ? 'sent' : 'no';
}
const pushMissed = (results) => results.includes('later') && !results.includes('sent');
// 알린 것은 ieum_push_sent에 적어 한 번만 알린다. 어느 기기에도 닿지 못한 것은 '1>'·'2>'를 붙여 바꿔 적어 두고
// 4분 넘게 지난 다음 점검에서 다시 보낸다(모두 세 번까지). send는 닿지 못한 것만 돌려준다.
async function pushOnce(db, owner, items, keyOf, send) {
  if (!items.length) return;
  const now = stamp(), marks = (list) => list.flatMap((x) => ['1>' + keyOf(x), '2>' + keyOf(x)]);
  const kept = new Map((await all(db, 'SELECT event_key,at FROM ieum_push_sent WHERE owner=? AND event_key IN (SELECT value FROM json_each(?))',
    owner, JSON.stringify([...items.map(keyOf), ...marks(items)]))).map((r) => [r.event_key, r.at]));
  const tried = (x) => [2, 1].find((n) => kept.has(n + '>' + keyOf(x))) || 0;
  const recent = (x) => tried(x) > 0 && kept.get(tried(x) + '>' + keyOf(x)) > now - 240;
  // 새 요청과 묶여 곧바로 다시 나간 것은 횟수에 넣지 않는다. 잇달아 온 요청에 세 번을 몇 초 만에 다 쓰지 않게 한다.
  const count = (x) => tried(x) + Number(!recent(x));
  // 아직 남아 있는 일은 30일이 지나 기록을 지울 때도 남겨, 같은 것을 다시 알리지 않는다.
  const old = items.map(keyOf).filter((k) => kept.get(k) < now - 15 * 86400);
  if (old.length) await run(db, 'UPDATE ieum_push_sent SET at=? WHERE owner=? AND event_key IN (SELECT value FROM json_each(?))', now, owner, JSON.stringify(old));
  const open = items.filter((x) => !kept.has(keyOf(x)));
  if (open.every(recent)) return;
  // 두 점검이 겹쳐도 먼저 적은 쪽만 보낸다.
  const mine = new Set((await all(db, 'INSERT OR IGNORE INTO ieum_push_sent(owner,event_key,at) SELECT ?,value,? FROM json_each(?) RETURNING event_key',
    owner, now, JSON.stringify(open.map(keyOf)))).map((r) => r.event_key));
  const news = open.filter((x) => mine.has(keyOf(x)));
  if (!news.length) return;
  await run(db, 'DELETE FROM ieum_push_sent WHERE owner=? AND (at<? OR event_key IN (SELECT value FROM json_each(?)))', owner, now - 30 * 86400, JSON.stringify(marks(news)));
  const missed = (await send(news)).filter((x) => count(x) < 3);
  if (!missed.length) return;
  await run(db, 'INSERT OR IGNORE INTO ieum_push_sent(owner,event_key,at) SELECT ?,value,? FROM json_each(?)', owner, stamp(), JSON.stringify(missed.map((x) => count(x) + '>' + keyOf(x))));
  await run(db, 'DELETE FROM ieum_push_sent WHERE owner=? AND event_key IN (SELECT value FROM json_each(?))', owner, JSON.stringify(missed.map(keyOf)));
}
// 알림 문구. 늦어서 다시 부르거나 넘긴 요청은 새 요청과 다르게 적어, 놓친 일이 있다는 것과 어느 업무인지 알린다.
// 예) '이음 · 뮤즈가 늦습니다' / '#41 안내문 · 뮤즈 앱에서 “이음 업무 확인해줘”라고 보내세요.'  섞이면 '이음 · 새 요청 1건 · 늦은 일 2건'
async function pushWords(db, owner, news) {
  const say = '앱에서 “이음 업무 확인해줘”라고 보내세요.', kinds = [...new Set(news.map((e) => e.nudged || 'new'))];
  const who = [...new Set(news.map((e) => e.role))].map((r) => roleNames[r]).join('·'), mark = topicMark(who) === '은' ? '이' : '가';
  if (kinds.length === 1 && kinds[0] !== 'new') {
    const ids = [...new Set(news.map((e) => e.id))], shown = ids.slice(0, 3);
    const rows = await all(db, 'SELECT id,title FROM ieum_job WHERE owner=? AND id IN (SELECT value FROM json_each(?))', owner, JSON.stringify(shown));
    return { title: '이음 · ' + who + mark + ({ nudge: ' 늦습니다', hand: ' 대신 맡았습니다' }[kinds[0]] || ' 다시 맡았습니다'),
      body: shown.map((id) => '#' + id + ' ' + [...(rows.find((r) => r.id === id)?.title || '')].slice(0, 24).join('')).join(', ') +
        (ids.length > 3 ? ' 외 ' + (ids.length - 3) + '건' : '') + ' · ' + who + ' ' + say };
  }
  const by = [...new Set(news.map((e) => e.role))].map((r) => roleNames[r] + ' ' + news.filter((e) => e.role === r).length + '건').join(', ');
  const fresh = news.filter((e) => !e.nudged).length, late = news.length - fresh;
  return { title: '이음 · ' + [fresh && '새 요청 ' + fresh + '건', late && '늦은 일 ' + late + '건'].filter(Boolean).join(' · '), body: by + ' · 해당 ' + say };
}
// 새 요청(liveSync 대기열)에서 구독한 비서 몫만 골라, 아직 알리지 않은 것을 묶어 한 번 보낸다.
// 구독 이전에 생긴 요청은 알리지 않는다.
async function deliverPush(env, owner, queue) {
  const db = env.DB;
  // 일시정지 중에는 비서를 부르라고 알리지 않는다. 알린 것으로 적지 않으므로 다시 시작하면 한 번에 묶어 알린다.
  if (await roomPause(db, owner)) return;
  const subs = await all(db, 'SELECT * FROM ieum_push_sub WHERE owner=? AND fails<5', owner);
  if (!subs.length || !Array.isArray(queue) || !queue.length) return;
  // 이음이 다시 부르거나 대신 맡긴 요청은 낮에만 울린다. 밤에는 알린 것으로 적지 않아, 아침 점검(pushTick)이 묶어서 한 번 보낸다.
  if (!manageDay()) {
    const quiet = await manageQuiet(db, owner);
    queue = queue.filter((e) => !e.nudged && !(e.kind === 'job' && e.at <= quiet.get(e.id) + 60));
    if (!queue.length) return;
  }
  const wanted = new Set(subs.flatMap((s) => JSON.parse(s.roles || '[]')));
  const since = Math.min(...subs.map((s) => s.created));
  const fresh = queue.filter((e) => wanted.has(e.role) && !liveSeenOnce(e) && !['returned_out', 'late'].includes(e.kind) && typeof e.event_id === 'string' && Number.isSafeInteger(e.at) && e.at >= since);
  await pushOnce(db, owner, fresh, (e) => e.event_id, async (news) => {
    const by = {}, { title, body } = await pushWords(db, owner, news);
    for (const e of news) by[e.role] = (by[e.role] || 0) + 1;
    await run(db, `INSERT INTO ieum_push_note(owner,title,body,at) VALUES(?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET title=excluded.title,body=excluded.body,at=excluded.at`,
      owner, title, body, stamp());
    const key = await pushKey(db);
    if (!key) return [];
    const got = await Promise.all(subs.map((s) => ({ sub: s, roles: JSON.parse(s.roles || '[]') })).filter((x) => x.roles.some((r) => by[r]))
      .map(async (x) => ({ ...x, result: await pushSend(db, key, x.sub).catch(() => 'no') })));
    return news.filter((e) => pushMissed(got.filter((x) => x.roles.includes(e.role)).map((x) => x.result)));
  });
}
// 5분 점검: 새 요청 알림은 요청이 생길 때 보내므로, 조금 전에 닿지 못한 것이 있거나 밤사이 다시 부른 요청이 남은 협업실만 여기서 다시 본다.
async function pushTick(env) {
  const db = env.DB, now = stamp();
  const missed = await all(db, `SELECT DISTINCT s.owner FROM ieum_push_sub s WHERE s.fails<5 AND EXISTS (SELECT 1 FROM ieum_push_sent
      WHERE owner=s.owner AND at>? AND (event_key BETWEEN '1>' AND '1?' OR event_key BETWEEN '2>' AND '2?'))`, now - 3600);
  const night = manageDay(now) ? await manageSafe(() => all(db, `SELECT DISTINCT s.owner FROM ieum_push_sub s JOIN (
        SELECT owner,item_id,coalesce(target,role) AS role,at FROM ieum_manage WHERE scope='job' AND (kind IN ${manageCalls} OR kind IN ('image_call','look_call') OR (kind IN ('image','look') AND target IS NOT NULL)) AND at>?1
        UNION ALL SELECT g.owner,p.job_id,NULL,g.at FROM ieum_manage g JOIN ieum_plan_request p ON p.owner=g.owner AND p.id=g.item_id WHERE g.scope='plan' AND g.kind='assign' AND g.at>?1) m ON m.owner=s.owner
      JOIN ieum_attention a ON a.owner=m.owner AND a.scope='job' AND a.item_id=m.item_id AND a.kind='job' AND a.role=coalesce(m.role,a.role) AND a.done IS NULL AND a.at>=max(m.at,s.created)
      WHERE s.fails<5 AND EXISTS (SELECT 1 FROM json_each(s.roles) r WHERE r.value=a.role) AND NOT EXISTS (SELECT 1 FROM ieum_push_sent p WHERE p.owner=a.owner AND p.event_key=a.event_id)`, now - 86400), []) : [];
  for (const owner of new Set([...missed, ...night].map((r) => r.owner))) await deliverPush(env, owner, await liveSync(db, owner));
}
// 다섯 번 거절당해 알림이 멈춘 기기 수. 작업실이 1분에 한 번 읽는 사용량 답(worker/usage.js)에 실어, 화면이 따로 묻지 않게 한다.
// 예) 휴대폰 1대가 멈춤 → 1 → 작업실에 ‘휴대폰 알림이 꺼져 있습니다 [다시 켜기]’
const pushStopped = async (db, owner) => (await first(db, 'SELECT count(*) AS n FROM ieum_push_sub WHERE owner=? AND fails>=5', owner))?.n || 0;
// 소유자 화면: key(발신 키) · subscribe · unsubscribe · remove(다른 기기 알림 끄기) · list · test · resume(멈춘 알림 다시 켜기)
async function pushAction(db, owner, data, ua = '') {
  const action = data?.action;
  if (action === 'key') return { public_key: (await pushKey(db, true)).public_key, default_roles: pushDefaultRoles };
  if (action === 'list') {
    // stopped: 다섯 번 거절당해 더 보내지 않는 기기. 시험 알림이 닿거나 다시 저장하면 풀린다.
    const rows = await all(db, 'SELECT endpoint,roles,label,created,last_ok,fails FROM ieum_push_sub WHERE owner=? ORDER BY created', owner);
    return { subs: rows.map((r) => ({ id: r.endpoint.slice(-12), host: new URL(r.endpoint).hostname, roles: JSON.parse(r.roles), label: r.label, created: r.created, last_ok: r.last_ok, fails: r.fails,
      stopped: r.fails >= 5 })),
      default_roles: pushDefaultRoles };
  }
  if (action === 'resume') {
    // 작업실의 ‘다시 켜기’ 한 번: 멈춘 기기(다섯 번 거절)마다 알림을 하나 보내 본다. 받아 주면 그 기기는 다시 켜진다(pushSend가 횟수를 0으로).
    // 알림 회사가 잠깐 못 받은 것(later)이면 횟수만 되돌려 다음 알림부터 다시 보낸다. 또 거절하면 멈춘 채로 두고 어느 기기인지 알려 준다.
    // 예) 휴대폰 1대가 멈춤 → { resumed: 1, stopped: 0, left: [] } · 여전히 거절 → { resumed: 0, stopped: 1, left: [{ id: '…', roles: ['grok'] }] }
    const subs = await all(db, 'SELECT * FROM ieum_push_sub WHERE owner=? AND fails>=5 ORDER BY created', owner);
    if (!subs.length) return { resumed: 0, stopped: 0, left: [] };
    await run(db, `INSERT INTO ieum_push_note(owner,title,body,at) VALUES(?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET title=excluded.title,body=excluded.body,at=excluded.at`, owner, '이음 · 알림을 다시 켰습니다', '이 기기로 다시 알림이 옵니다.', stamp());
    const key = await pushKey(db);
    let resumed = 0;
    for (const sub of subs) {
      const result = key ? await pushSend(db, key, sub).catch(() => 'no') : 'no';
      if (result === 'later') await run(db, 'UPDATE ieum_push_sub SET fails=0 WHERE owner=? AND endpoint_hash=?', owner, sub.endpoint_hash);
      if (result !== 'no') resumed++;
    }
    const left = await all(db, 'SELECT endpoint,roles FROM ieum_push_sub WHERE owner=? AND fails>=5 ORDER BY created', owner);
    return { resumed, stopped: left.length, left: left.map((r) => ({ id: r.endpoint.slice(-12), roles: JSON.parse(r.roles) })) };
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
    return { ok: (await pushSend(db, await pushKey(db), sub)) === 'sent' };
  }
  throw new Issue(400, '알 수 없는 알림 요청입니다.');
}
async function pushPeek(db, owner) {
  const note = await first(db, 'SELECT title,body,at FROM ieum_push_note WHERE owner=?', owner);
  return note || { title: '이음', body: '새 요청이 있습니다.', at: null };
}
