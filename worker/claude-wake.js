// Claude Code API-only scheduled task. The saved task controls its own prompt
// and connectors. A fire contains no text, IDs, titles, files or role credentials.
// https://platform.claude.com/docs/en/api/claude-code/routines-fire
const claudeWakeEncoder = new TextEncoder();
const claudeWakeAddress = (url) =>
  typeof url === 'string' &&
  /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]{8,128}\/fire$/.test(url);
const claudeWakeCredential = (token) =>
  typeof token === 'string' && /^sk-ant-oat01-[A-Za-z0-9_-]{16,512}$/.test(token);
function claudeWakeKey(env) {
  const key = env.IEUM_EVENTS_KEY ?? env.GOOGLE_DRIVE_TOKEN_KEY;
  return typeof key === 'string' && /^[a-f0-9]{64}$/i.test(key) ? key : null;
}
async function claudeWakeBox(env, row, input) {
  const root = await crypto.subtle.importKey(
    'raw',
    Uint8Array.from(claudeWakeKey(env).match(/../g), (s) => parseInt(s, 16)),
    'HKDF',
    false,
    ['deriveKey'],
  );
  const key = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: claudeWakeEncoder.encode(oauthIssuer),
      info: claudeWakeEncoder.encode('ieum-claude-wake-v1'),
    },
    root,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt', 'encrypt'],
  );
  const additionalData = claudeWakeEncoder.encode(JSON.stringify([row.owner, row.binding, row.created]));
  if (input) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const box = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      claudeWakeEncoder.encode(JSON.stringify(input)),
    );
    return btoa(String.fromCharCode(...iv, ...new Uint8Array(box)));
  }
  const bytes = Uint8Array.from(atob(row.box), (c) => c.charCodeAt(0));
  const clear = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytes.slice(0, 12), additionalData },
    key,
    bytes.slice(12),
  );
  const result = JSON.parse(new TextDecoder().decode(clear));
  if (!claudeWakeAddress(result.url) || !claudeWakeCredential(result.token)) throw permission();
  return result;
}

// Bind to one specific issued grant. Refresh preserves the binding, whereas
// revoking it or issuing another key cannot silently reactivate an old task.
// alive: 지금 쓸 수 있거나 스스로 갱신할 수 있는 연결인지
const claudeWakeGrants = `
  SELECT owner,'oauth:'||request_hash AS binding,issued,${grantAlive} AS alive
    FROM ieum_duet_oauth WHERE owner=? AND issued IS NOT NULL
  UNION ALL
  SELECT owner,'connect:'||request_hash,issued,${grantAlive}
    FROM ieum_connect_grant WHERE owner=? AND role='duet' AND issued IS NOT NULL
  UNION ALL
  SELECT owner,'mcp:'||mcp_hash,NULL,used>?
    FROM ${mcpKeys} WHERE owner=? AND role='duet'`;
const claudeWakeArgs = (owner, t = stamp()) =>
  [...grantAliveArgs(t), owner, ...grantAliveArgs(t), owner, t - linkIdle, owner];
// 묶인 승인이 남아 있고 듀엣이 어느 길로든 이음에 들어올 수 있어야 한다.
// 예: OAuth에 묶어 둔 뒤 키로 쓰는 사람은, OAuth가 쉬어서 끝나도 등록이 그대로다.
const claudeWakeBound = `(SELECT max(g.binding=s.binding) AND max(g.alive) FROM (${claudeWakeGrants}) g)`;
async function claudeWakeRow(db, owner) {
  const row = await first(
    db,
    `SELECT s.*, ${claudeWakeBound} AS valid
    FROM ieum_claude_wake s WHERE s.owner=?`,
    ...claudeWakeArgs(owner),
    owner,
  );
  if (row && !row.valid) {
    // A rotated MCP key or revoked grant must not leave an unusable secret
    // in storage. A concurrently renewed configuration is protected by box.
    await run(db, 'DELETE FROM ieum_claude_wake WHERE owner=? AND box=?', owner, row.box);
    return null;
  }
  return row;
}

// 열쇠만 바꿔 넣을 때 이어 쓸 주소. 살아 있는 등록에 저장된 것만 쓰고, 화면으로는 돌려주지 않는다.
async function claudeWakeSaved(env, row) {
  try {
    return row && (await claudeWakeBox(env, row)).url;
  } catch {
    return null;
  }
}
async function claudeWakeConfig(env, user, a) {
  if (user?.role !== 'owner' || !user.owner || user.trial || user.browser_write === 0) throw permission();
  ensure(a && typeof a === 'object' && !Array.isArray(a));
  const { owner } = user,
    db = env.DB,
    ready = !!claudeWakeKey(env);
  const fields = {
    status: ['action'],
    connect: ['action', 'url', 'token', 'confirm'],
    disconnect: ['action', 'confirm'],
  };
  ensure(
    typeof a.action === 'string' &&
      Object.hasOwn(fields, a.action) &&
      Object.keys(a).every((k) => fields[a.action].includes(k)),
  );
  if (a.action !== 'status') ensure(a.confirm === true, 400, '듀엣 자동 실행 설정 변경을 확인하세요.');
  if (a.action === 'disconnect') {
    await run(db, 'DELETE FROM ieum_claude_wake WHERE owner=?', owner);
  } else if (a.action === 'connect') {
    ensure(ready, 503, '서버의 이벤트 암호화 설정을 확인하세요.');
    ensure(!Object.hasOwn(a, 'url') || claudeWakeAddress(a.url), 400, 'Claude Code 작업의 Fire URL을 확인하세요.');
    ensure(claudeWakeCredential(a.token), 400, '해당 작업의 API 트리거 전용 토큰을 확인하세요.');
    const grant = await first(
      db,
      `SELECT binding FROM (${claudeWakeGrants}) WHERE alive ORDER BY issued DESC,binding LIMIT 1`,
      ...claudeWakeArgs(owner),
    );
    ensure(grant, 409, '듀엣의 이음 연결을 먼저 설정하세요. 예: Claude의 커넥터에서 이음을 듀엣으로 승인');
    const before = await claudeWakeRow(db, owner);
    const url = a.url ?? (await claudeWakeSaved(env, before));
    ensure(url, 409, '부르는 주소가 저장돼 있지 않습니다. 주소도 함께 넣으세요.');
    // 등록이 살아 있으면 등록한 때를 그대로 둔다. 그래야 열쇠를 바꾸기 전에 와서 아직 안 부른 일이 버려지지 않는다.
    const row = { owner, binding: grant.binding, created: before?.created ?? stamp() };
    const box = await claudeWakeBox(env, row, { url, token: a.token });
    const waiting = before ? await hash(before.box) : null;
    // Ignore existing inbox entries even if created during this same second.
    const [saved] = await db.batch([
      q(
        db,
        `INSERT INTO ieum_claude_wake(owner,binding,box,created)
      SELECT owner,binding,?,? FROM (${claudeWakeGrants}) WHERE alive AND binding=?
      ON CONFLICT(owner) DO UPDATE SET binding=excluded.binding,box=excluded.box,created=excluded.created
      RETURNING created`,
        box,
        row.created,
        ...claudeWakeArgs(owner),
        row.binding,
      ),
      // 401·403·404는 루틴이 시작되지 않은 분명한 거절이다. 그 차례만 새 토큰으로 한 번 더 부른다.
      // 시간 초과·500처럼 접수됐을 수도 있는 건은 두 번 시작될 수 있어 그대로 둔다.
      // 간격 때문에 기다리던 차례(queued·retry)도 새 토큰으로 옮긴다. 간격과 한도는 meter 줄이 그대로 지킨다.
      q(
        db,
        `UPDATE ieum_claude_delivery AS d SET binding=?,status='queued',attempts=0,due=NULL,updated=?
        WHERE d.owner=? AND ((d.status IN ('failed','queued') AND d.outcome IN ('http_401','http_403','http_404'))
          OR (d.binding=? AND d.status IN ('queued','retry')))
        AND EXISTS (SELECT 1 FROM ieum_claude_wake s WHERE s.owner=d.owner AND s.box=?)
        AND EXISTS (SELECT 1 FROM ieum_attention a WHERE a.owner=d.owner AND a.role='duet'
          AND a.event_id||':'||a.at=d.event_id AND a.done IS NULL AND a.seen IS NULL)`,
        await hash(box),
        stamp(),
        owner,
        waiting,
        box,
      ),
      ...(before ? [] : [q(
        db,
        `INSERT INTO ieum_claude_delivery(owner,event_id,binding,batch,attempts,status,updated)
        SELECT a.owner,a.event_id||':'||a.at,?, ?,0,'prior',s.created
        FROM ieum_claude_wake s JOIN ieum_attention a ON s.owner=a.owner
        WHERE s.owner=? AND s.box=? AND a.at=s.created AND a.role='duet' AND a.done IS NULL
        ON CONFLICT(owner,event_id) DO NOTHING`,
        await hash(box),
        random(),
        owner,
        box,
      )]),
    ]);
    ensure(saved.results?.length, 409, '듀엣 연결이 변경됐습니다. 연결 상태를 확인하세요.');
  }
  const status = { ready, connected: false, accepted: 0, failed: 0, pending: 0, last_attempt: null };
  const row = ready && (await claudeWakeRow(db, owner));
  if (!row) return status;
  try {
    await claudeWakeBox(env, row);
  } catch {
    return status;
  }
  // A 200 with an unrecognized body cannot prove session creation. Correlate
  // only a later check-in for this exact assignment, never a generic OAuth use.
  const binding = await hash(row.box);
  // 전달 통계는 무거워서 30초 동안 재사용한다(쓰기가 있으면 즉시 새로 읽음).
  const { counts, latest } = await memo(db, 'claude-wake\u0000' + owner + '\u0000' + binding, async () => {
    const counts = await first(
      db,
      `SELECT
      count(DISTINCT CASE WHEN d.status='accepted' THEN d.batch END) AS accepted,
      count(DISTINCT CASE WHEN d.outcome='invalid_response' AND EXISTS (
        SELECT 1 FROM ieum_attention a WHERE a.owner=d.owner AND a.role='duet'
          AND a.event_id||':'||a.at=d.event_id AND a.seen BETWEEN d.updated AND d.updated+300
      ) THEN d.batch END) AS matched,
      count(DISTINCT CASE WHEN d.status='failed' AND coalesce(d.outcome,'')!='invalid_response' OR (d.status='sending' AND d.due<=?) THEN d.batch END) AS failed,
      count(DISTINCT CASE WHEN (d.status IN ('retry','queued') OR (d.status='sending' AND d.due>?))
        AND EXISTS (SELECT 1 FROM ieum_attention a WHERE a.owner=d.owner AND a.role='duet'
          AND a.event_id||':'||a.at=d.event_id AND a.done IS NULL AND a.seen IS NULL) THEN d.batch END) AS pending,
      max(CASE WHEN d.attempts>0 THEN d.updated END) AS last_attempt
      FROM ieum_claude_delivery d WHERE d.owner=? AND d.binding=? AND d.status!='meter'`,
      stamp(),
      stamp(),
      owner,
      binding,
    );
    const latest = counts.last_attempt && await first(db,
      `SELECT d.outcome,d.status,a.seen FROM ieum_claude_delivery d
        LEFT JOIN ieum_attention a ON a.owner=d.owner AND a.role='duet'
          AND a.event_id||':'||a.at=d.event_id AND a.seen BETWEEN d.updated AND d.updated+300
        WHERE d.owner=? AND d.binding=? AND d.status!='meter' AND d.attempts>0
        ORDER BY d.updated DESC,a.seen DESC,d.rowid DESC LIMIT 1`, owner, binding);
    return { counts, latest };
  });
  if (!counts.matched) delete counts.matched;
  if (!latest) return { ...status, ...counts, connected: true };
  const uncertain = latest.outcome === 'invalid_response';
  return { ...status, ...counts, connected: true,
    last_outcome: uncertain ? (latest.seen ? 'http_200_seen' : 'http_200_unverified') : latest.outcome || latest.status,
    last_matched_check: latest.seen ?? null };
}

// Check the live source again at the atomic claim, including the current
// audience. An old queue snapshot cannot reopen a closed task or a cast vote.
// 결과보고 문서 요청: ref가 결과물 번호다(worker/live.js). 콘텐츠 사진을 보는 요청은 파일 번호다(worker/content-stages.js).
const duetReportDue = `((a.kind='job' AND EXISTS (SELECT 1 FROM ieum_deliverable rd WHERE rd.owner=a.owner AND rd.id=a.ref
  AND rd.job_id=j.id AND rd.role='duet' AND rd.status IN ('requested','accepted','revision')))
  OR (a.kind='job' AND a.ref IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(j.deliverables) x WHERE json_extract(x.value,'$.look')='duet')))`;
// main: 듀엣이 메인 자리를 맡았을 때(worker/role-switch.js). 그 자리(pickle)에 온, 아직 보지 않은 신호로도 깨운다. 예) 모아서 보고할 차례
const claudeWakeEligible = (main = false) => `(${main ? "(a.role='pickle' AND a.done IS NULL AND a.seen IS NULL AND a.scope!='guidance') OR " : ''}a.role='duet' AND a.done IS NULL AND a.seen IS NULL
  AND (a.kind!='mention' OR EXISTS (SELECT 1 FROM ieum_comment c
    WHERE c.owner=a.owner AND c.comment_id=a.ref AND c.scope=a.scope AND c.item_id=a.item_id
    AND c.target='duet' AND c.resolved_at IS NULL AND EXISTS (SELECT 1 FROM json_each(c.audience) WHERE value='duet')))
  AND ((a.scope='guidance' AND a.kind='refresh' AND a.item_id=0 AND a.ref IS NOT NULL)
  OR (a.scope='job' AND EXISTS (SELECT 1 FROM ieum_job j
    WHERE j.owner=a.owner AND j.id=a.item_id AND ${threadActiveJob} AND (j.automatic=1 OR (a.kind='job' AND j.test_until>?))
    AND (${duetReportDue} OR EXISTS (SELECT 1 FROM json_each(j.roles) WHERE value='duet'))
    AND (j.flow IS NULL OR ${duetReportDue} OR (json_extract(j.flow,'$.active')='duet' AND
      (NOT json_extract(j.flow,'$.blocked') OR json_extract(j.flow,'$.retry_at')<=?)))
    AND (a.kind='mention' OR (a.kind='job' AND (j.duet IS NULL OR ${duetReportDue}))
      OR (a.kind='file' AND EXISTS (SELECT 1 FROM ieum_file f
        WHERE f.owner=a.owner AND f.job_id=j.id AND f.file_id=a.ref AND f.object_key IS NOT NULL
        AND f.author!='duet' AND EXISTS (SELECT 1 FROM json_each(f.roles) WHERE value='duet')
        AND NOT EXISTS (SELECT 1 FROM ieum_file n WHERE n.owner=f.owner AND n.previous_id=f.file_id)
        AND NOT EXISTS (SELECT 1 FROM ieum_file_read r WHERE r.owner=f.owner AND r.file_id=f.file_id
          AND r.role='duet' AND r.contiguous=f.size))))))
  OR (a.scope='debate' AND EXISTS (SELECT 1 FROM ieum_debate d
    WHERE d.owner=a.owner AND d.id=a.item_id AND ${threadActiveDebate}
    AND EXISTS (SELECT 1 FROM json_each(d.participants) WHERE value='duet')
    AND EXISTS (SELECT 1 FROM json_each(d.body,'$.room.participants') WHERE value='duet')
    AND (a.kind='mention'
      OR (a.kind='turn' AND d.status='open' AND
        ((json_extract(d.body,'$.room.pending') IS NULL AND d.turn='duet')
          OR EXISTS (SELECT 1 FROM json_each(d.body,'$.room.pending') WHERE value='duet')))
      OR (a.kind='vote' AND json_array_length(d.body,'$.room.options')>=2
        AND json_extract(d.body,'$.room.votes.duet') IS NULL)
      OR (a.kind='file' AND EXISTS (SELECT 1 FROM ieum_debate_file f WHERE
        f.owner=a.owner AND f.debate_id=d.id AND f.file_id=a.ref
        AND f.object_key IS NOT NULL AND NOT ${duetDelivered})))))))`;

// One execution covers the whole pending inbox. Keep immutable per-attempt
// meter rows so retries, concurrency and token replacement respect the cap.
async function claudeWakeClaim(db, row, keys, batch, binding, main = false) {
  const { owner, box } = row,
    now = stamp();
  const [claimed, meter] = await db.batch([
    q(
      db,
      `WITH budget AS MATERIALIZED (
      SELECT (count(*)<12 AND COALESCE(max(updated),0)<=? AND COALESCE(max(due),0)<=?) AS ok
      FROM ieum_claude_delivery WHERE owner=? AND status='meter' AND (updated>? OR due>?))
      INSERT INTO ieum_claude_delivery(owner,event_id,binding,batch,attempts,due,status,updated)
      SELECT a.owner,a.event_id||':'||a.at,?,?,b.ok,?,
        CASE WHEN b.ok THEN 'sending' ELSE 'queued' END,?
      FROM ieum_claude_wake s JOIN ieum_attention a ON a.owner=s.owner CROSS JOIN budget b
      WHERE s.owner=? AND s.box=? AND ${claudeWakeBound} AND a.at<=?
        AND (a.at>=s.created OR EXISTS (SELECT 1 FROM ieum_claude_delivery d WHERE d.owner=a.owner
          AND d.event_id=a.event_id||':'||a.at AND d.binding=? AND d.status IN ('queued','retry')))
        AND COALESCE((SELECT json_extract(settings,'$.enabled') FROM ieum_policy WHERE owner=s.owner),1)=1
        AND a.event_id||':'||a.at IN (SELECT value FROM json_each(?))
        AND ${claudeWakeEligible(main)}
      ON CONFLICT(owner,event_id) DO UPDATE SET attempts=ieum_claude_delivery.attempts+1,
        due=excluded.due,status='sending',outcome=NULL,batch=excluded.batch,updated=excluded.updated
      WHERE excluded.status='sending' AND ieum_claude_delivery.binding=excluded.binding
        AND (ieum_claude_delivery.status='queued'
          OR (ieum_claude_delivery.status='retry' AND ieum_claude_delivery.due<=?))
        AND ieum_claude_delivery.attempts<3`,
      now - 30,
      now,
      owner,
      now - 3600,
      now,
      binding,
      batch,
      now + 30,
      now,
      owner,
      box,
      ...claudeWakeArgs(owner, now),
      now,
      binding,
      JSON.stringify(keys),
      now,
      now,
      now,
    ),
    q(
      db,
      `INSERT INTO ieum_claude_delivery(owner,event_id,binding,batch,attempts,status,updated)
      SELECT owner,'attempt:'||batch,binding,batch,1,'meter',? FROM ieum_claude_delivery
      WHERE owner=? AND batch=? AND status='sending' LIMIT 1 RETURNING batch`,
      now,
      owner,
      batch,
    ),
  ]);
  return claimed.success && !!meter.results?.length;
}

async function deliverClaudeWake(env, owner, queue) {
  if (!owner || !claudeWakeKey(env) || (await roomPause(env.DB, owner))) return;
  const db = env.DB,
    row = await claudeWakeRow(db, owner);
  if (!row) return;
  // 듀엣을 앱·PC가 맡기로 했으면 서버는 부르지 않는다 (worker/runner.js)
  if (runnerRests(await runnerRow(db, owner, 'duet'), 'server')) return;
  const pending = queue ?? (await liveSync(db, owner));
  const keys = pending
    .filter(
      (e) =>
        e.role === 'duet' &&
        (e.scope !== 'guidance' || (e.kind==='refresh' && e.id===0 && e.ref===parseInt(roleSkills.duet.revision,16))) &&
        e.done == null &&
        e.seen == null &&
        e.at <= stamp() &&
        typeof e.event_id === 'string',
    )
    .map((e) => e.event_id + ':' + e.at);
  if (!keys.length) return;
  let target;
  try {
    target = await claudeWakeBox(env, row);
  } catch {
    return;
  }
  const batch = random(),
    binding = await hash(row.box);
  if (!(await claudeWakeClaim(db, row, keys, batch, binding, pending.some((e) => e.main && e.role === 'duet')))) return;
  // Anthropic has no idempotency key. Never retry a timeout, malformed
  // success response, worker interruption or potentially ambiguous 5xx.
  let outcome = 'network', accepted = false,
    retryAfter = null;
  try {
    const response = await fetch(target.url, {
      method: 'POST',
      redirect: 'manual',
      credentials: 'omit',
      signal: AbortSignal.timeout(15000),
      headers: {
        Authorization: 'Bearer ' + target.token,
        'anthropic-beta': 'experimental-cc-routine-2026-04-01',
        'anthropic-version': '2023-06-01',
        'Content-Type': 'application/json',
      },
      body: '{}',
    });
    outcome = 'http_' + response.status;
    if (response.status === 200) {
      outcome = 'invalid_response';
      const out = await driveJson(response, 16384);
      accepted =
        (out.type === 'routine_fire' || out.type == null) && !out.error &&
        typeof out.claude_code_session_id === 'string' &&
        /^session_[A-Za-z0-9_-]+$/.test(out.claude_code_session_id);
      if (accepted) outcome = 'accepted';
    } else {
      if (response.status === 429) {
        const value = response.headers.get('Retry-After') || '';
        const delay = /^\d+$/.test(value) ? Number(value) : Math.ceil(Date.parse(value) / 1000) - stamp();
        retryAfter = stamp() + Math.max(60, Number.isFinite(delay) ? Math.min(31536000, delay) : 60);
      }
      await response.body?.cancel();
    }
  } catch (e) {
    if (['AbortError','TimeoutError'].includes(e?.name)) outcome = 'timeout';
    // No response bodies, session URLs, credentials or prompts retained.
  }
  const now = stamp();
  await db.batch([
    q(
      db,
      `UPDATE ieum_claude_delivery SET
        status=CASE WHEN status='meter' THEN 'meter' WHEN ? THEN 'accepted'
          WHEN ? IS NOT NULL AND attempts<3 THEN 'retry' WHEN ?='invalid_response' THEN 'unverified' ELSE 'failed' END,
        outcome=?,updated=?,due=CASE WHEN status='meter' OR attempts<3 THEN ? ELSE NULL END
      WHERE owner=? AND batch=? AND status IN ('sending','meter')`,
      Number(accepted),
      retryAfter,
      outcome,
      outcome,
      now,
      retryAfter,
      owner,
      batch,
    ),
    q(
      db,
      `DELETE FROM ieum_claude_delivery WHERE owner=? AND updated<? AND (due IS NULL OR due<?) AND NOT EXISTS
      (SELECT 1 FROM ieum_attention a WHERE a.owner=? AND a.role='duet' AND a.done IS NULL
         AND a.event_id||':'||a.at=ieum_claude_delivery.event_id)`,
      owner,
      now - 604800,
      now,
      owner,
    ),
  ]);
}
