// OpenAI MCP Events, webhook delivery only. A trusted account/role creates
// its own subscription. No user content, credentials or URLs enter the event.
// 한 번 보면 되는 신호(worker/live.js liveOnce)를 이미 봤는가. 닷츠·휴대폰·조회가 함께 쓴다.
const liveSeenOnce = (e) => e.seen != null && ['file', 'returned_out', 'late'].includes(e.kind);
const dotsEventKinds = ['turn', 'job', 'report', 'mention', 'file', 'vote'];
const dotsEventScopes = ['job', 'debate'];
const dotsEventName = 'ieum.attention';
const dotsEventShape = {
  scope: { type: 'string', enum: dotsEventScopes },
  id: { type: 'integer', minimum: 1, description: '번호를 지정하면 scope도 선택하세요.' },
};
const dotsEventSpec = {
  name: dotsEventName,
  description:
    '닷츠에게 배정된 새 업무, 토론 차례, 질문과 자료 변경을 알립니다. 필터 없는 앱 연결 구독에는 지침 개정도 알립니다. scope=guidance는 ieum_checkin_dots로 최신 지침만 적용하고 종료하세요. 수신 후 해당 번호의 최신 권한과 처리 상태를 확인하세요.',
  delivery: ['webhook'],
  inputSchema: { type: 'object', properties: dotsEventShape, additionalProperties: false },
  payloadSchema: {
    type: 'object',
    properties: {
      scope: { type:'string',enum:[...dotsEventScopes,'guidance'] },
      id: {type:'integer',minimum:0},
      kind: { type: 'string', enum: [...dotsEventKinds,'refresh'] },
      ref: { type: ['integer', 'null'] },
    },
    required: ['scope', 'id', 'kind', 'ref'],
    additionalProperties: false,
  },
};
const dotsEventEncoder = new TextEncoder();
const dotsEventObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const dotsEventActive = `(s.expires IS NULL OR s.expires>?) AND
  (s.binding='account' OR EXISTS(SELECT 1 FROM ${mcpKeys} l
   WHERE l.owner=s.owner AND l.role='dots' AND l.mcp_hash=s.binding))`;
const dotsEventSecret = (key) => typeof key === 'string' && /^[a-f0-9]{64}$/i.test(key);
const dotsEventRoot = (env) => [env.IEUM_EVENTS_KEY ?? env.GOOGLE_DRIVE_TOKEN_KEY, env.siteEventsKey].find(dotsEventSecret);
function dotsEventsReady(env) {
  return !!dotsEventRoot(env);
}
const dotsEventList = (env) => ({ result: { events: dotsEventsReady(env) ? [dotsEventSpec] : [] } });
// ChatGPT Sites gives an installer no way to register a secret, so the room makes its own.
// It lives in the file storage, apart from the sealed subscriptions in D1. No route reads this object.
const siteEventsObject = 'system/events-key';
const siteEventsMemo = new WeakMap();
async function siteEventsKey(env, path) {
  const store = env.BUCKET;
  if (!store) return;
  if (dotsEventsReady(env)) {
    // The owner's own secret comes first. Look for an earlier key only if a sealed box needs it.
    env.siteEventsOlder = () => siteEventsLoad(env, store, false);
    return;
  }
  if (path === '/mcp' || path === '/bridge' || /^\/(?:role-)?api\//.test(path)) env.siteEventsKey = await siteEventsLoad(env, store, true);
}
async function siteEventsLoad(env, store, create) {
  // Only the finished value is shared. A Worker must not wait on another request's storage call.
  if (siteEventsMemo.has(store)) return siteEventsMemo.get(store);
  const read = async () => {
    const saved = await store.get(siteEventsObject);
    const key = saved && new TextDecoder().decode(await saved.arrayBuffer());
    return dotsEventSecret(key) ? key : null;
  };
  try {
    let key = await read();
    if (!key && create) {
      const fresh = new TextEncoder().encode(
        Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, '0')).join(''));
      // Create once: a simultaneous first request elsewhere keeps the earlier key.
      await store.put(siteEventsObject, fresh, { onlyIf: { etagDoesNotMatch: '*' } }).catch(() => null);
      key = await read();
      if (!key) {
        // Storage without conditional writes.
        await store.put(siteEventsObject, fresh);
        key = await read();
      }
    }
    if (key) siteEventsMemo.set(store, key);
    return key;
  } catch {
    // Only the notifications wait for the next request.
    console.warn('Event key unavailable');
    return null;
  }
}
async function dotsEventBox(env, identity, value, open = false) {
  const input = dotsEventRoot(env);
  if (!open || !env.siteEventsOlder) return dotsEventSeal(input, identity, value, open);
  try {
    return await dotsEventSeal(input, identity, value, true);
  } catch (e) {
    // Sealed before the owner added a secret to this site.
    const older = await env.siteEventsOlder();
    if (!older) throw e;
    return dotsEventSeal(older, identity, value, true);
  }
}
async function dotsEventSeal(input, identity, value, open) {
  // Use a domain-separated key even if the deployment already has a storage key.
  const material = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(input.match(/../g), (s) => parseInt(s, 16)),
    'HKDF',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: dotsEventEncoder.encode(oauthIssuer),
      info: dotsEventEncoder.encode('ieum-events-v1'),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  const additionalData = dotsEventEncoder.encode(
    JSON.stringify([identity.owner, identity.binding, identity.id, identity.scope, identity.target]),
  );
  if (open) {
    const box = Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: box.slice(0, 12), additionalData },
      key,
      box.slice(12),
    );
    return JSON.parse(new TextDecoder().decode(clear));
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    dotsEventEncoder.encode(JSON.stringify(value)),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(box)));
}
// Workers public HTTPS fetch performs DNS and TLS at connection time. Never
// route via a client-supplied resolver, proxy, Host header or redirect.
function dotsCallbackIssue(url, binding) {
  if (
    typeof url !== 'string' ||
    url.length > 2048 ||
    /[^\x21-\x7e]|[\\#]/.test(url) ||
    !/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(url)
  )
    return 'invalid_url';
  try {
    const u = new URL(url);
    const host = u.hostname, labels = host.split('.');
    if (u.protocol !== 'https:' || u.port || u.username || u.password || u.hash ||
        u.pathname === '/' || host.length > 253 || labels.length < 2 ||
        !/^[a-z]{2,63}$/.test(labels.at(-1)) ||
        labels.some(l => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(l) ||
          /^(?:xn--|(?:localhost|internal|local|private|metadata)$)/.test(l)) ||
        url.slice(url.indexOf('/', 8)) !== u.pathname + u.search)
      return 'invalid_url';
    if (host === 'chatgpt.com' || host === 'api.openai.com') return null;
    // Only the authenticated Sites account transport can use provider subdomains.
    // Match a complete DNS suffix. No tenant sites, user content or custom domains.
    return binding === 'account' && (host.endsWith('.chatgpt.com') || host.endsWith('.openai.com'))
      ? null : 'callback_origin';
  } catch {
    return 'invalid_url';
  }
}
function dotsEventKey(secret) {
  if (typeof secret !== 'string' || !/^whsec_[a-zA-Z0-9+/]{32,86}={0,2}$/.test(secret)) return null;
  try {
    const raw = atob(secret.slice(6));
    if (
      raw.length < 24 ||
      raw.length > 64 ||
      btoa(raw).replace(/=+$/, '') !== secret.slice(6).replace(/=+$/, '')
    )
      return null;
    return Uint8Array.from(raw, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
async function dotsWebhook(id, config, event, binding) {
  if (dotsCallbackIssue(config.url, binding)) throw new Error('Callback unavailable');
  const body = JSON.stringify(event),
    at = stamp(),
    eventId = event.eventId || 'verify_' + random();
  const value = dotsEventEncoder.encode(eventId + '.' + at + '.' + body);
  const signatures = [];
  for (const secret of [
    config.secret,
    ...(config.previous && config.rotate_until > at ? [config.previous] : []),
  ]) {
    const key = await crypto.subtle.importKey(
      'raw',
      dotsEventKey(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign'],
    );
    const sig = await crypto.subtle.sign('HMAC', key, value);
    signatures.push('v1,' + btoa(String.fromCharCode(...new Uint8Array(sig))));
  }
  return fetch(config.url, {
    method: 'POST',
    body,
    redirect: 'manual',
    credentials: 'omit',
    signal: AbortSignal.timeout(5000),
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': eventId,
      'webhook-timestamp': String(at),
      'webhook-signature': signatures.join(' '),
      'X-MCP-Subscription-Id': id,
    },
  });
}
async function dotsChallenge(id, delivery, binding) {
  const challenge = random() + random();
  const res = await dotsWebhook(id, delivery, { type: 'verification', challenge }, binding);
  if (!res.ok) {
    await res.body?.cancel();
    if (res.status >= 300 && res.status < 400) return 'callback_redirect';
    if (res.status === 401 || res.status === 403) return 'callback_denied';
    return 'callback_http';
  }
  let echo;
  try {
    echo = (await driveJson(res, 4096)).challenge;
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw e;
    return 'challenge_failed';
  }
  if (typeof echo !== 'string' || echo.length !== challenge.length) return 'challenge_failed';
  let diff = 0;
  for (let i = 0; i < challenge.length; i++) diff |= challenge.charCodeAt(i) ^ echo.charCodeAt(i);
  return diff === 0 ? null : 'challenge_failed';
}
async function dotsEventVisible(db, owner, scope, id) {
  if (!id) return true;
  if (scope === 'job')
    return visibleJob(
      await first(
        db,
        `SELECT roles,flow,deliverables,test_until,${workers.map((k) => k + ' IS NOT NULL AS ' + k).join(',')} FROM ieum_job WHERE owner=? AND id=?`,
        owner,
        id,
      ),
      'dots',
    );
  return !!(await first(
    db,
    `SELECT 1 FROM ieum_debate WHERE owner=? AND id=? AND EXISTS
       (SELECT 1 FROM json_each(participants) WHERE value='dots')
       AND EXISTS (SELECT 1 FROM json_each(body,'$.room.participants') WHERE value='dots')`,
    owner,
    id,
  ));
}
async function revokeDotsSubscriptions(db, owner, id = null) {
  const where = 'owner=?' + (id ? ' AND id=?' : '');
  const args = id ? [owner, id] : [owner];
  await db.batch([
    q(
      db,
      'DELETE FROM ieum_dots_delivery WHERE subscription IN (SELECT id FROM ieum_dots_subscription WHERE ' +
        where +
        ')',
      ...args,
    ),
    q(db, 'DELETE FROM ieum_dots_subscription WHERE ' + where, ...args),
  ]);
  return { ok: true };
}
const dotsEventOperations = ['events/subscribe', 'events/unsubscribe'];
const dotsEventFailure = (code, message, reason) => ({
  error: { code, message, ...(reason ? { data: { reason } } : {}) },
});
function dotsEventChannel(user) {
  if (!user.owner || user.role !== 'dots' || user.trial || user.browser_write === 0) return null;
  return user.channel === 'ChatGPT' ? 'account' : user.channel === 'MCP' ? 'bridge' : null;
}
async function mcpEventsRpc(env, user, r, hintedMethod) {
  const channel = dotsEventChannel(user);
  const operation = dotsEventOperations.includes(r.method) ? r.method
    : typeof r.method !== 'string' && dotsEventOperations.includes(hintedMethod) ? hintedMethod : null;
  const started = Date.now();
  const reply = r.jsonrpc === '2.0' && typeof r.method === 'string' && Object.hasOwn(r, 'id')
    ? await dotsEventOperation(env, user, r)
    : dotsEventFailure(-32600, 'Invalid Request', 'invalid_request');
  if (channel && operation) {
    const code = reply.error?.code ?? null;
    const method = operation.slice('events/'.length);
    const reason = reply.error ? (reply.error.data?.reason ?? 'unknown_error')
      : method === 'subscribe' ? 'registered' : 'removed';
    // Only fixed reason codes are recorded. Request bodies, identity and callback data stay out of logs.
    console.info('ieum.dots.events', { channel, method, code, reason });
    try {
      // A rejected registration can be diagnosed by the owner. No path, query,
      // key or request body is kept. The next registration replaces the box.
      const diagnostic = channel === 'account' && method === 'subscribe' && reason === 'callback_origin' &&
        dotsEventsReady(env) ? await dotsEventBox(env, dotsOriginIdentity(user.owner, started),
          new URL(r.params.delivery.url).origin).catch(() => null) : null;
      await run(env.DB, `INSERT INTO ieum_dots_event_attempt(owner,channel,operation,started_ms,code,reason,policy,rejected_origin)
        VALUES(?,?,?,?,?,?,2,?) ON CONFLICT(owner,channel,operation) DO UPDATE SET
        started_ms=excluded.started_ms,code=excluded.code,reason=excluded.reason,
        policy=excluded.policy,rejected_origin=excluded.rejected_origin
        WHERE excluded.started_ms >= ieum_dots_event_attempt.started_ms`,
        user.owner, channel, method, started, code, reason, diagnostic);
    } catch {
      console.warn('Dots subscription diagnostic unavailable');
    }
  }
  return reply;
}
async function dotsEventOperation(env, user, r) {
  const { owner, channel } = user;
  const db = env.DB,
    now = stamp();
  const failure = dotsEventFailure;
  const bad = (reason) => failure(-32602, '이벤트 구독 조건을 확인하세요.', reason);
  const denied = () => failure(-32003, '닷츠의 권한을 확인하세요.', 'access_denied');
  if (!dotsEventChannel(user)) return denied();
  const binding = channel === 'ChatGPT' ? 'account' : user.binding;
  const isBound = async () =>
    (binding === 'account' && channel === 'ChatGPT') ||
    (typeof binding === 'string' &&
      /^[0-9a-f]{64}$/.test(binding) &&
      !!(await first(
        db,
        `SELECT 1 FROM ${mcpKeys} WHERE owner=? AND role='dots' AND mcp_hash=?`,
        owner,
        binding,
      )));
  try {
    if (!(await isBound())) return denied();
    if (r.method === 'events/list')
      return dotsEventList(env);
    if (!dotsEventOperations.includes(r.method))
      return failure(-32601, 'Method not found');
    const p = r.params;
    if (!dotsEventObject(p) || p.name !== dotsEventName) return bad('invalid_event');
    if (!dotsEventObject(p.delivery) || p.delivery.mode !== 'webhook') return bad('invalid_delivery');
    const args = p.arguments === undefined ? {} : p.arguments;
    if (
      !dotsEventObject(args) ||
      Object.keys(args).some((k) => !['scope', 'id'].includes(k)) ||
      ('scope' in args && !dotsEventScopes.includes(args.scope)) ||
      ('id' in args && (!args.scope || !Number.isSafeInteger(args.id) || args.id < 1))
    )
      return bad('invalid_filter');
    const scope = args.scope ?? null,
      target = args.id ?? null;
    const { secret } = p.delivery;
    const callbackIssue = dotsCallbackIssue(p.delivery.url, binding);
    if (callbackIssue) return failure(-32015, '허용된 HTTPS 콜백 주소를 확인하세요.', callbackIssue);
    // Default port and authority case must not create two subscriptions.
    const url = new URL(p.delivery.url).href;
    const subscribe = r.method === 'events/subscribe';
    if (subscribe) {
      if (!dotsEventsReady(env)) return failure(-32000, '서버의 이벤트 암호화 설정을 확인하세요.', 'server_unavailable');
      if (!dotsEventKey(secret)) return bad('invalid_signing_key');
      if (p.cursor != null) return bad('unsupported_cursor');
      if (p.ttlMs != null && (!Number.isSafeInteger(p.ttlMs) || p.ttlMs <= 0)) return bad('invalid_ttl');
      if (!(await dotsEventVisible(db, owner, scope, target))) return denied();
    }
    const id = 'sub_' + (await hash(JSON.stringify([owner, binding, url, dotsEventName, scope, target])));
    if (!subscribe) {
      await revokeDotsSubscriptions(db, owner, id);
      return { result: {} };
    }
    // Bound stale keys and delivery records even if the client disconnects
    // without unsubscribing. Keep the cut-off check inside each SQL statement.
    const dead =
      'SELECT s.id FROM ieum_dots_subscription s WHERE s.owner=? AND NOT (' + dotsEventActive + ')';
    await db.batch([
      q(db, 'DELETE FROM ieum_dots_delivery WHERE subscription IN (' + dead + ')', owner, now),
      q(db, 'DELETE FROM ieum_dots_subscription WHERE id IN (' + dead + ')', owner, now),
      q(
        db,
        `DELETE FROM ieum_dots_delivery WHERE subscription IN
        (SELECT id FROM ieum_dots_subscription WHERE owner=?) AND updated<? AND NOT EXISTS
        (SELECT 1 FROM ieum_attention a WHERE a.owner=? AND (a.event_id=ieum_dots_delivery.event_id OR a.event_id||':reminder'=ieum_dots_delivery.event_id) AND a.done IS NULL)`,
        owner,
        now - 604800,
        owner,
      ),
    ]);
    const old = await first(db, 'SELECT * FROM ieum_dots_subscription WHERE owner=? AND id=?', owner, id);
    const active = old && (old.expires == null || old.expires > now);
    if (
      !active &&
      (await first(db, 'SELECT count(*) AS n FROM ieum_dots_subscription WHERE owner=?', owner)).n >= 8
    )
      return failure(-32000, '사용하지 않는 닷츠 구독을 해제한 뒤 다시 시도하세요.', 'subscription_limit');
    const prev = active ? await dotsEventBox(env, old, old.box, true) : null;
    const config = { url, secret };
    let verified = old?.verified;
    if (!prev || prev.secret !== secret || verified + 300 <= now) {
      try {
        const reason = await dotsChallenge(id, config, binding);
        if (reason) return failure(-32015, '콜백 확인에 실패했습니다.', reason);
      } catch (e) {
        return failure(
          -32015,
          '콜백 확인에 실패했습니다.',
          ['AbortError', 'TimeoutError'].includes(e?.name) ? 'timeout' : 'callback_network',
        );
      }
      verified = stamp();
    }
    if (!(await isBound()) || !(await dotsEventVisible(db, owner, scope, target))) return denied();
    if (prev?.secret && secret !== prev.secret) {
      config.previous = prev.secret;
      config.rotate_until = stamp() + 300;
    } else if (prev?.previous && prev.rotate_until > stamp()) {
      config.previous = prev.previous;
      config.rotate_until = prev.rotate_until;
    }
    const box = await dotsEventBox(env, { id, owner, binding, scope, target }, config);
    // Only an explicit null grants a non-expiring subscription. A missing TTL
    // receives a finite default. Never extend a shorter client grant on refresh.
    const ttl = p.ttlMs === undefined ? 604800000 : p.ttlMs;
    const requestedUntil = ttl === null ? null : stamp() + Math.max(60, Math.min(Math.floor(ttl / 1000), 604800));
    let until = requestedUntil;
    // A refresh cannot reactivate a grant canceled during callback verification.
    const saved = active
      ? await first(
          db,
          `UPDATE ieum_dots_subscription SET box=?,verified=?,expires=?,updated=?
       WHERE owner=? AND id=? AND box=? AND (expires IS NULL OR expires>?) RETURNING id`,
          box,
          verified,
          until,
          stamp(),
          owner,
          id,
          old.box,
          stamp(),
        )
      : await first(
          db,
          `INSERT INTO ieum_dots_subscription(id,owner,binding,scope,target,box,verified,expires,created,updated)
      SELECT ?,?,?,?,?,?,?,?,?,? WHERE
      (SELECT count(*) FROM ieum_dots_subscription s WHERE s.owner=? AND ${dotsEventActive})<8
      ON CONFLICT(id) DO NOTHING RETURNING id`,
          id,
          owner,
          binding,
          scope,
          target,
          box,
          verified,
          until,
          stamp(),
          stamp(),
          owner,
          stamp(),
        );
    if (!saved) {
      // A duplicate request can lose the insert/refresh race to an identical
      // registration. Return only the winner's verified expiration. A cancel,
      // stale binding, or different secret still requires a new request.
      const current = await first(
        db,
        `SELECT s.* FROM ieum_dots_subscription s WHERE s.owner=? AND s.id=? AND ${dotsEventActive}`,
        owner,
        id,
        stamp(),
      );
      const unchanged = current && (current.expires === null || Number.isSafeInteger(current.expires)) &&
        (requestedUntil === null ? current.expires === null :
          current.expires !== null && current.expires <= requestedUntil) &&
        (await dotsEventBox(env, current, current.box, true)).secret === secret;
      if (!unchanged || !(await dotsEventVisible(db, owner, scope, target)))
        return failure(-32000, '구독 상태가 바뀌었습니다. 구독 수와 활성 상태를 확인하세요.', 'subscription_conflict');
      until = current.expires;
    }
    return {
      result: { id, refreshBefore: until === null ? null : new Date(until * 1000).toISOString(), cursor: null, truncated: false },
    };
  } catch {
    return failure(-32603, '이벤트 연결을 확인하세요.', 'storage_error');
  }
}

function dotsOriginIdentity(owner, started) {
  return { owner, binding: 'diagnostic', id: 'account-subscribe', scope: 'origin', target: started };
}
async function dotsRejectedOrigin(env, owner, started) {
  const row = await first(env.DB, `SELECT rejected_origin FROM ieum_dots_event_attempt
    WHERE owner=? AND channel='account' AND operation='subscribe' AND started_ms=?
    AND reason='callback_origin' AND policy=2`, owner, started);
  if (!row?.rejected_origin) return null;
  return dotsEventBox(env, dotsOriginIdentity(owner, started), row.rejected_origin, true);
}
async function dotsEventAttempts(db, owner) {
  // Kept separately so follow-up cleanup or delivery retention cannot erase a registration failure.
  return all(db, `SELECT channel,operation,started_ms AS at_ms,code,reason,policy
    FROM ieum_dots_event_attempt WHERE owner=? ORDER BY started_ms DESC`, owner).catch(() => null);
}

// These are webhook delivery receipts, not model actions or proof of user review.
async function dotsSubscriptionSummary(db, owner) {
  const [total, account] = await all(
    db,
    `WITH registrations AS (
      SELECT s.*, (${dotsEventActive}) AS active FROM ieum_dots_subscription s WHERE s.owner=?
    ), channels(channel) AS (VALUES ('all'), ('account'))
    SELECT
    count(DISTINCT CASE WHEN s.active THEN s.id END) AS active,
    count(DISTINCT CASE WHEN NOT s.active THEN s.id END) AS inactive,
    count(CASE WHEN d.status='accepted' THEN 1 END) AS accepted,
    count(CASE WHEN s.active AND d.status IN ('sending','retry') AND EXISTS (
      SELECT 1 FROM ieum_attention a WHERE a.owner=s.owner AND a.event_id=d.event_id
        AND a.role='dots' AND a.done IS NULL
    ) THEN 1 END) AS pending,
    count(CASE WHEN d.status='failed' THEN 1 END) AS failed,
    max(CASE WHEN d.status='accepted' THEN d.updated END) AS last_accepted,
    max(d.updated) AS last_attempt,
    substr(max(printf('%012d',d.updated) || coalesce(d.outcome,d.status)),13) AS last_outcome,
    max(CASE WHEN d.status='failed' THEN d.updated END) AS last_failure,
    max(CASE WHEN s.active THEN s.verified END) AS last_verified,
    count(DISTINCT CASE WHEN s.active AND s.expires IS NULL THEN s.id END) AS non_expiring,
    max(CASE WHEN s.active AND s.updated>s.created THEN s.updated END) AS last_renewal,
    min(CASE WHEN s.active THEN s.expires END) AS next_expiry
    FROM channels c LEFT JOIN registrations s ON c.channel='all' OR s.binding='account'
    LEFT JOIN ieum_dots_delivery d ON d.subscription=s.id
    GROUP BY c.channel ORDER BY c.channel='account'`,
    stamp(),
    owner,
  );
  return { ...total, account_active: account.active, bridge_active: total.active - account.active, account };
}

async function dispatchDotsEvent(env, s, item, reminder=false) {
  const db = env.DB,
    now = stamp(),
    event = reminder ? item.event_id+':reminder' : item.event_id;
  const { id, scope, kind } = item,
    ref = item.ref ?? null;
  if (scope==='guidance') {
    if (s.binding!=='account' || s.scope || s.target || kind!=='refresh' || id!==0 ||
        ref!==parseInt(roleSkills.dots.revision,16)) return;
  } else if (!(await dotsEventVisible(db, s.owner, scope, id))) return;
  // Claim atomically across simultaneous page loads and MCP calls. A lease
  // permits retry after worker interruption without creating a new event ID.
  // A webhook 2xx acknowledges transport only. Use a separate immutable
  // receipt for one reminder across all account subscriptions. Never replay
  // a job that has actually been accepted or has since left the queue.
  const lease = reminder ? await first(db,
    `INSERT INTO ieum_dots_delivery(subscription,event_id,attempts,due,status,updated)
     SELECT s.id,?,1,NULL,'sending',? FROM ieum_dots_subscription s
     JOIN ieum_attention a ON a.owner=s.owner AND a.event_id=?
     JOIN ieum_job j ON j.owner=a.owner AND j.id=a.item_id
     JOIN ieum_dots_delivery d ON d.subscription=s.id AND d.event_id=a.event_id
     WHERE s.owner=? AND s.id=? AND s.binding='account' AND s.box=? AND ${dotsEventActive}
     AND d.status='accepted' AND d.updated<=? AND a.scope='job' AND a.kind='job'
     AND a.role='dots' AND a.item_id=? AND a.done IS NULL
     AND j.automatic=1 AND j.test_until IS NULL AND j.final IS NULL AND j.closed_at IS NULL AND j.dots IS NULL
     AND EXISTS (SELECT 1 FROM json_each(j.roles) WHERE value='dots')
     AND (j.flow IS NULL OR (json_extract(j.flow,'$.active')='dots' AND NOT json_extract(j.flow,'$.blocked')))
     AND NOT EXISTS (SELECT 1 FROM ieum_job c WHERE c.owner=j.owner AND c.parent_id=j.id)
     AND NOT EXISTS (SELECT 1 FROM ieum_progress p WHERE p.owner=j.owner AND p.scope='job' AND
       p.item_id=j.id AND p.role='dots' AND p.stage IN ('accepted','working','submitted'))
     AND coalesce((SELECT json_extract(settings,'$.enabled') FROM ieum_policy WHERE owner=j.owner),1)=1
     AND NOT EXISTS (SELECT 1 FROM ieum_dots_delivery prior WHERE prior.event_id=?)
     ON CONFLICT DO NOTHING RETURNING attempts`,
    event,now,item.event_id,s.owner,s.id,s.box,now,now-600,id,event)
    : await first(
    db,
    `INSERT INTO ieum_dots_delivery(subscription,event_id,attempts,due,status,updated)
    SELECT s.id,?,1,?,'sending',? FROM ieum_dots_subscription s
    WHERE s.owner=? AND s.id=? AND s.box=? AND ${dotsEventActive}
    AND EXISTS (SELECT 1 FROM ieum_attention a WHERE a.owner=s.owner AND a.event_id=?
      AND a.role='dots' AND a.done IS NULL AND a.scope=? AND a.item_id=? AND a.kind=? AND a.ref IS ?)
    ON CONFLICT(subscription,event_id) DO UPDATE SET
      attempts=ieum_dots_delivery.attempts+1,due=excluded.due,status='sending',outcome=NULL,updated=excluded.updated
    WHERE ieum_dots_delivery.status IN ('sending','retry')
      AND ieum_dots_delivery.due<=? AND ieum_dots_delivery.attempts<4 RETURNING attempts`,
    event,
    now + 30,
    now,
    s.owner,
    s.id,
    s.box,
    now,
    event,
    scope,
    id,
    kind,
    ref,
    now,
  );
  if (!lease) return false;
  const payload = {
    eventId: 'evt_' + (await hash(JSON.stringify([s.id, event]))),
    name: dotsEventName,
    timestamp: new Date((reminder ? now : item.at) * 1000).toISOString(),
    data: { scope, id, kind, ref },
    cursor: null,
  };
  let config;
  try {
    config = await dotsEventBox(env, s, s.box, true);
  } catch {
    // Unreadable callback configuration needs a fresh verified registration.
  }
  const unusable = dotsCallbackIssue(config?.url, s.binding) || !dotsEventKey(config.secret);
  let code = 0;
  if (!unusable) {
    try {
      const res = await dotsWebhook(s.id, config, payload, s.binding);
      code = res.status;
      await res.body?.cancel();
    } catch {
      /* Failure category only; never persist callback bodies or secret URLs. */
    }
  }
  const retry = !reminder && !unusable && lease.attempts < 4 && (code === 0 || code === 408 || code === 429 || code >= 500);
  const status = retry ? 'retry' : code >= 200 && code < 300 ? 'accepted' : 'failed';
  const then = stamp();
  await run(
    db,
    `UPDATE ieum_dots_delivery SET status=?,due=?,updated=?,outcome=? WHERE subscription=? AND
    event_id=? AND status='sending' AND attempts=?`,
    status,
    retry ? then + 30 * 2 ** (lease.attempts - 1) : null,
    then,
    unusable ? 'invalid_config' : status === 'accepted' ? status : code ? 'http_' + code : 'network',
    s.id,
    event,
    lease.attempts,
  );
  // Retire a gone endpoint or unreadable registration. A current registration
  // saved concurrently has a different sealed configuration and is preserved.
  if (unusable || code === 410)
    await run(
      db,
      'UPDATE ieum_dots_subscription SET expires=0 WHERE owner=? AND id=? AND box=?',
      s.owner,
      s.id,
      s.box,
    );
  return true;
}
async function deliverDotsEvents(env, owner, pending) {
  if (!owner || !dotsEventsReady(env) || (await roomPause(env.DB, owner))) return;
  const db = env.DB,
    now = stamp();
  const subs = await all(
    db,
    `SELECT s.* FROM ieum_dots_subscription s WHERE s.owner=? AND ${dotsEventActive} ORDER BY s.created,s.id LIMIT 8`,
    owner,
    now,
  );
  if (!subs.length) return;
  // Work from the same server-side Dots queue that enforces assignment,
  // open turns, file access and resolution. Never replay historical content.
  const queue = pending ?? await pendingDotsEvents(db, owner);
  if (!queue.length) return;
  const candidates = queue.filter(
    (item) =>
      typeof item.event_id === 'string' &&
      item.event_id.length > 0 &&
      ((dotsEventScopes.includes(item.scope) && Number.isSafeInteger(item.id) &&
        item.id > 0 && dotsEventKinds.includes(item.kind)) ||
       (item.scope==='guidance' && item.kind==='refresh' && item.id===0)) &&
      (item.ref == null || Number.isSafeInteger(item.ref)) &&
      Number.isSafeInteger(item.at) &&
      item.at > 0 &&
      item.at <= stamp(),
  );
  if (!candidates.length) return;
  const rows = await all(
    db,
    `SELECT d.* FROM ieum_dots_delivery d JOIN ieum_dots_subscription s ON s.id=d.subscription
     WHERE s.owner=? AND d.event_id IN (SELECT value FROM json_each(?))`,
    owner,
    JSON.stringify(candidates.flatMap(i => [i.event_id,i.event_id+':reminder'])),
  );
  const receipts = new Map(rows.map((row) => [JSON.stringify([row.subscription, row.event_id]), row]));
  const reminders = new Map();
  let budget = 4;
  for (const item of candidates) {
    const receivers=item.account_probe ? subs.filter(s=>s.binding==='account' && (!s.scope||s.scope==='job') && !s.target).slice(0,1) : subs;
    for (const s of receivers) {
      if (item.at < s.created || (s.scope && s.scope !== item.scope) || (s.target && s.target !== item.id))
        continue;
      if (liveSeenOnce(item)) continue; // 이미 본 자료로는 다시 부르지 않는다
      const prev = receipts.get(JSON.stringify([s.id, item.event_id]));
      if (prev?.status==='accepted' && prev.updated<=now-600 && item.scope==='job' &&
          item.kind==='job' && !item.nudged && s.binding==='account' && !receipts.has(JSON.stringify([s.id,item.event_id+':reminder'])))
        reminders.set(item.event_id,{s,item});
      if (prev && (prev.due == null || prev.due > now)) continue;
      if (prev?.attempts >= 4) {
        await run(
          db,
          `UPDATE ieum_dots_delivery SET status='failed',due=NULL
          WHERE subscription=? AND event_id=? AND status='sending' AND attempts>=4 AND due<=?`,
          s.id,
          item.event_id,
          now,
        );
        continue;
      }
      try {
        await dispatchDotsEvent(env, s, item);
      } catch {
        // An unreadable old secret or transient D1 problem must not roll back
        // submitted work or interfere with other subscriptions.
        console.warn('Dots webhook delivery unavailable');
      }
      if (--budget === 0) return;
    }
  }
  // Fresh deliveries have priority. At most one recovery wake per pass.
  for(const {s,item} of reminders.values()) {
    if(await dispatchDotsEvent(env,s,item,true)) break;
  }
}
