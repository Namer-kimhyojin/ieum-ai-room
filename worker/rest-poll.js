// A poll credential cannot be used for login, an MCP call, a file download or
// any write. Never pass its holder to a workflow handler as an agent.
const restRoles = ['pickle', 'muse'];
const restRoot = (role) => oauthIssuer + '/api/v1/' + role;
async function restOverview(db, owner) {
  const rows = await all(
    db,
    `SELECT role,revision,issued_at,last_test,last_poll,previous_poll,polls,last_ready
    FROM ieum_rest_poll WHERE owner=?`,
    owner,
  );
  const native = await all(
    db,
    'SELECT role,last_test,last_poll,previous_poll,polls,last_ready FROM ieum_rest_native WHERE owner=?',
    owner,
  );
  return restRoles.map((role) => {
    const row = rows.find((r) => r.role === role);
    return {
      role,
      url: restRoot(role) + '/poll',
      prompt: prompts[role].recommended,
      native: native.find((r) => r.role === role) ?? {
        last_poll: null,
        previous_poll: null,
        last_test: null,
        polls: 0,
        last_ready: null,
      },
      revision: row?.revision ?? null,
      issued_at: row?.issued_at ?? null,
      last_test: row?.last_test ?? null,
      polls: row?.polls ?? 0,
      last_poll: row?.last_poll ?? null,
      previous_poll: row?.previous_poll ?? null,
      last_scheduled: row?.last_poll ?? null,
      last_ready: row?.last_ready ?? null,
    };
  });
}
async function restManage(db, owner, input) {
  const { role, action, revision } = input;
  ensure(Object.keys(input).length === 3 && restRoles.includes(role) && ['issue', 'revoke'].includes(action));
  ensure(
    (action === 'issue' && revision === null) ||
      (typeof revision === 'string' && /^[a-f0-9]{40}$/.test(revision)),
  );
  const conflict = '조회 키가 이미 변경되었습니다. 새로고침한 뒤 상태를 확인하세요.';
  if (action === 'revoke') {
    const gone = await first(
      db,
      'DELETE FROM ieum_rest_poll WHERE owner=? AND role=? AND revision=? RETURNING role',
      owner,
      role,
      revision,
    );
    ensure(gone, 409, conflict);
    return { ok: true };
  }
  const token = 'irp_' + random(),
    fresh = random(),
    digest = await hash(token),
    at = stamp();
  // First issuance and replacement have separate preconditions. A stale
  // replacement must not recreate a credential after the owner revoked it.
  const saved =
    revision === null
      ? await first(
          db,
          `INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at) VALUES(?,?,?,?,?)
       ON CONFLICT(owner,role) DO NOTHING RETURNING revision`,
          owner,
          role,
          digest,
          fresh,
          at,
        )
      : await first(
          db,
          `UPDATE ieum_rest_poll SET digest=?,revision=?,issued_at=?,polls=0,
       last_test=NULL,last_poll=NULL,previous_poll=NULL,last_ready=NULL
       WHERE owner=? AND role=? AND revision=? RETURNING revision`,
          digest,
          fresh,
          at,
          owner,
          role,
          revision,
        );
  ensure(saved, 409, conflict);
  return { ok: true, token, revision: fresh };
}
async function restRead(db, req, role, scheduled) {
  if (req.method !== 'GET') return json({ error: 'GET only' }, 405, { Allow: 'GET' });
  ensure(!new URL(req.url).search, 400, '조회 주소에는 매개변수를 넣지 마세요.');
  const rejected = () =>
    json({ error: '이 역할의 REST 조회 키를 확인하세요.' }, 401, {
      'WWW-Authenticate': 'Bearer realm="ieum-rest"',
    });
  const auth = req.headers.get('authorization'),
    key = req.headers.get('x-ieum-key');
  if ((auth === null) === (key === null)) return rejected();
  const token = auth === null ? key : /^Bearer (irp_[a-f0-9]{40})$/i.exec(auth)?.[1];
  if (!token || !/^irp_[a-f0-9]{40}$/.test(token)) return rejected();
  const digest = await hash(token);
  const actor = await first(db, 'SELECT owner FROM ieum_rest_poll WHERE digest=? AND role=?', digest, role);
  if (!actor) return rejected();
  const owner = actor.owner;
  const signal = await restSignals(db, owner, role, scheduled);
  const { checked_at: now, ready } = signal;
  // Use the live credential in the final conditional update to catch a key
  // replacement/revocation while projecting the events.
  const recorded = scheduled
    ? await first(
        db,
        `UPDATE ieum_rest_poll SET polls=polls+1,
        previous_poll=CASE WHEN last_poll IS NULL OR last_poll<? THEN last_poll ELSE previous_poll END,
        last_ready=CASE WHEN last_poll IS NULL OR last_poll<=? THEN ? ELSE last_ready END,
        last_poll=max(coalesce(last_poll,0),?) WHERE owner=? AND role=? AND digest=? RETURNING role`,
        now,
        now,
        ready,
        now,
        owner,
        role,
        digest,
      )
    : await first(
        db,
        'UPDATE ieum_rest_poll SET last_test=max(coalesce(last_test,0),?) WHERE owner=? AND role=? AND digest=? RETURNING role',
        now,
        owner,
        role,
        digest,
      );
  if (!recorded) return rejected();
  return json({ ...signal, scheduled });
}
async function restSignals(db, owner, role, scheduled) {
  // Reconstruct today's requests without marking events as seen, performing
  // a full check-in, restarting work or triggering a downstream delivery.
  const [events, urgent, previous] = await Promise.all([
    liveSources(db, owner, role),
    all(
      db,
      'SELECT event_id FROM ieum_attention WHERE owner=? AND role=? AND done IS NULL AND urgent=1',
      owner,
      role,
    ),
    scheduled ? first(db,`SELECT coalesce(
      (SELECT revision FROM ieum_checkin WHERE owner=? AND role=? AND kind='integrated' ORDER BY id DESC LIMIT 1),
      (SELECT revision FROM ieum_guidance WHERE owner=? AND role=? ORDER BY sent_at DESC LIMIT 1)
    ) AS revision WHERE coalesce((SELECT json_extract(settings,'$.enabled')
      FROM ieum_policy WHERE owner=?),1)=1`,owner,role,owner,role,owner) : null,
  ]);
  const refresh = !!previous?.revision && previous.revision !== roleSkills[role].revision;
  const priorities = new Set(urgent.map((row) => row.event_id));
  const isTask = (e) => ['job', 'report', 'turn'].includes(e.kind);
  const report = e => role==='pickle' && e?.scope==='job' && e.kind==='report';
  const rank = (e) => (priorities.has(e.event_id) ? 0 : 4) + (report(e) ? 0 : e.kind === 'mention' ? 1 : isTask(e) ? 2 : 3);
  const firstEvent = events.sort((a, b) => rank(a) - rank(b) || a.at - b.at || a.id - b.id)[0];
  const ready = events.filter(isTask).length;
  const now = stamp();
  return {
    role,
    checked_at: now,
    poll_after_seconds: 300,
    needs_attention: !!firstEvent || refresh,
    ...(refresh ? {guidance_update:true} : {}),
    ready,
    mentions: events.filter((e) => e.kind === 'mention').length,
    signals: events.length,
    truncated: false,
    ...(report(firstEvent) ? {action:'finalize'} : {}),
    next: firstEvent ? { scope: firstEvent.scope, id: firstEvent.id } : null,
    revision: roleSkills[role].revision,
  };
}

// Secure reuse is opt-in at the transport. The same origin browser and
// the work OAuth resource each authenticate their own request. No credential
// or delegated grant ever crosses between the two or into setup instructions.
async function restNative(db, owner, role, scheduled, condition, bindings) {
  const signal = await restSignals(db, owner, role, scheduled);
  const { checked_at: at, ready } = signal;
  const recorded = await first(
    db,
    `INSERT INTO ieum_rest_native(owner,role,last_test,last_poll,polls,last_ready)
    SELECT ?,?,?,?,?,? WHERE EXISTS (${condition})
    ON CONFLICT(owner,role) DO UPDATE SET
     polls=polls+excluded.polls,
     last_test=CASE WHEN excluded.last_test IS NOT NULL THEN max(coalesce(last_test,0),excluded.last_test) ELSE last_test END,
     previous_poll=CASE WHEN last_poll<excluded.last_poll THEN last_poll ELSE previous_poll END,
     last_ready=CASE WHEN excluded.last_poll>=coalesce(last_poll,0) THEN excluded.last_ready ELSE last_ready END,
     last_poll=CASE WHEN excluded.last_poll IS NOT NULL THEN max(coalesce(last_poll,0),excluded.last_poll) ELSE last_poll END
    RETURNING role`,
    owner,
    role,
    scheduled ? null : at,
    scheduled ? at : null,
    Number(scheduled),
    scheduled ? ready : null,
    ...bindings(stamp()),
  );
  ensure(recorded, 401, '기존 업무 연결을 확인하세요.');
  return json({ ...signal, scheduled });
}
async function restPickle(db, req, scheduled) {
  const url = new URL(req.url);
  ensure(req.method === 'GET', 405);
  ensure(!url.search, 400);
  ensure(!req.headers.has('origin') || req.headers.get('origin') === url.origin, 403);
  ensure(!req.headers.has('sec-fetch-site') || req.headers.get('sec-fetch-site') === 'same-origin', 403);
  const session = deviceCookie(req);
  ensure(session && !req.headers.has('authorization') && !req.headers.has('x-ieum-key'), 401);
  const digest = await hash(session);
  const condition = `SELECT owner FROM ieum_link WHERE session=? AND role='pickle' AND ${activeSession}`;
  const actor = await first(db, condition, digest, policyChange);
  ensure(actor, 401, '승인된 피클 전용 브라우저에서만 조회하세요.');
  return restNative(db, actor.owner, 'pickle', scheduled, condition + ' AND owner=?', () => [
    digest,
    policyChange,
    actor.owner,
  ]);
}
