// Every active request is derived from the same owner-scoped assignments used
// for reads/writes. The ledger contains no prompts, arguments or file bodies.
const liveModes = ['normal', 'focus', 'realtime', 'urgent', 'eco'];
async function liveMode(db, owner) {
  const m = await first(db, 'SELECT mode,until_at AS until FROM ieum_live WHERE owner=?', owner);
  return m && (!m.until || m.until > stamp()) ? m : { mode: 'normal', until: null };
}
async function liveSources(db, owner, targetRole = null) {
  // Avoid loading the full transcript, job results and file contents into a
  // background task, even when one of those documents is particularly large.
  const [jobs, debates, jobFiles, shared, mentions, called, photos, lates] = await Promise.all([
    all(
      db,
      `SELECT j.id,j.roles,j.automatic,j.auto_started,j.test_until,j.report_requested,j.created_at,
      j.duet IS NOT NULL AS duet,j.muse IS NOT NULL AS muse,j.dots IS NOT NULL AS dots,j.gemini IS NOT NULL AS gemini,j.grok IS NOT NULL AS grok,
      json_extract(j.flow,'$.version') AS version,json_extract(j.flow,'$.active') AS active,
      json_extract(j.flow,'$.blocked') AS blocked,json_extract(j.flow,'$.retry_at') AS retry_at,
      json_extract(j.flow,'$.updated_at') AS updated,json_extract(j.flow,'$.std.ed') AS ed,
      CASE WHEN json_extract(j.flow,'$.returns')>1 AND json_extract(j.flow,'$.team.write') IS NULL THEN
        (SELECT json_group_array(json(h.value)) FROM json_each(j.flow,'$.history') h WHERE json_extract(h.value,'$.action')='return') END AS backs,
      CASE WHEN json_extract(j.flow,'$.blocked') THEN (SELECT json_group_array(json_object('n',json_extract(p.value,'$.n'),'role',json_extract(p.value,'$.role'),'tries',json_extract(p.value,'$.tries'),'at',json_extract(p.value,'$.at')))
        FROM json_each(j.flow,'$.share.pieces') p WHERE json_extract(p.value,'$.state')='open') END AS parts,
      (${reportWaitSql('rd.id')}) AS report_id,(${reportWaitSql('rd.role')}) AS report_role
      FROM ieum_job j WHERE owner=? AND ${threadActiveJob}`,
      owner,
    ),
    all(
      db,
      `SELECT id,participants,status,turn,updated,
      json_extract(body,'$.room.participants') AS invited, json_extract(body,'$.room.round') AS round,
      json_extract(body,'$.room.question') AS question,json_extract(body,'$.room.pending') AS pending,
      json_array_length(body,'$.room.options') AS choices,json_extract(body,'$.room.votes.duet') IS NOT NULL AS voted
      FROM ieum_debate WHERE owner=? AND status IN ('open','report')`,
      owner,
    ),
    all(
      db,
      `SELECT f.file_id,f.job_id,f.author,f.roles,f.created_at,
      (SELECT group_concat(r.role) FROM ieum_file_read r
       WHERE r.owner=f.owner AND r.file_id=f.file_id AND r.contiguous=f.size) AS received
      FROM ieum_file f JOIN ieum_job j ON j.owner=f.owner AND j.id=f.job_id
      WHERE f.owner=? AND f.object_key IS NOT NULL AND ${threadActiveJob} AND NOT EXISTS
        (SELECT 1 FROM ieum_file n WHERE n.owner=f.owner AND n.previous_id=f.file_id)`,
      owner,
    ),
    all(
      db,
      `SELECT f.file_id,f.debate_id,f.created_at,f.deliveries,${duetDelivered} AS duet_received
      FROM ieum_debate_file f JOIN ieum_debate d ON d.owner=f.owner AND d.id=f.debate_id
      WHERE f.owner=? AND ${threadActiveDebate} AND f.object_key IS NOT NULL`,
      owner,
    ),
    openMentions(db, { role: 'owner', owner }),
    manageCalled(db, owner),
    contentCalls(db, owner),
    !targetRole || targetRole === 'pickle' ? manageLateSignals(db, owner) : [],
  ]);
  const next = [];
  // 자료 신호와 ‘두 번 되돌려짐’은 같은 것이면 요청 번호도 하나다. 앞 버전이 단계마다 새로 만든 줄이 남아 있으면 본 줄을 이어 써,
  // 이미 본 자료를 새 자료로 여기거나 업데이트 순간 다시 부르지 않는다. 고친 판은 파일 번호(ref)가 달라 새 신호가 된다.
  const kept = jobFiles.length || shared.length || lates.length || jobs.some((j) => j.backs)
    ? await all(db, `SELECT event_id,scope,item_id AS id,kind,ref,role,seen FROM ieum_attention WHERE owner=? AND kind IN ${liveOnce} ORDER BY seen IS NULL,done IS NOT NULL,rowid DESC`, owner) : [];
  const keyOf = (e) => [e.role, e.scope, e.id, e.kind, e.ref].join(':'), was = new Map();
  for (const e of kept) if (!was.has(keyOf(e))) was.set(keyOf(e), e);
  function add(role, scope, id, kind, ref = null, phase = 0, at = 0, nudged = null) {
    if (targetRole && targetRole !== role) return;
    if (!roles.includes(role) && role !== 'owner') return;
    next.push({ role, scope, id, kind, ref, phase, at: at || stamp(), ...(nudged ? { nudged } : {}) });
  }
  const tasks = new Map(),
    rooms = new Map();
  for (const j of jobs) {
    const participants = JSON.parse(j.roles);
    tasks.set(j.id, { ...j, participants });
    if (j.test_until) {
      // Short-lived delivery signal only. Never enter the automatic result queue.
      if (j.test_until > stamp()) for (const k of participants)
        if (k === 'dots' || k === 'duet') add(k, 'job', j.id, 'job', null, 0, j.created_at);
      continue;
    }
    // 같은 담당이 같은 앞 담당에게 두 번 되돌린 업무. 피클에게 한 번 알린다(피클이 되돌린 것은 피클이 안다).
    const back = j.backs && flowReturned(j, JSON.parse(j.backs));
    if (back && back.from !== 'pickle') add('pickle', 'job', j.id, 'returned_out', back.first, 0, back.first);
    const todo = j.version ? [j.active] : participants.filter((k) => !j[k]);
    if (!todo.length) todo.push('pickle');
    if (todo[0] === 'pickle' && j.ed >= 2) continue; // 새 판의 콘텐츠는 이음이 마무리한다(worker/content-flow.js). 피클을 부르지 않는다
    // 담당 결과가 모두 모였고 결과보고 문서를 기다리는 중이면 피클 대신 문서 담당을 부른다.
    if (todo[0] === 'pickle' && j.report_role && participants.every((k) => j[k]) && (j.automatic || j.report_requested)) {
      add(j.report_role, 'job', j.id, 'job', j.report_id, j.version || 0);
      continue;
    }
    // 나눈 몫마다 한 비서만 부른다. 누가 집으면 목록에서 빠진다(worker/share.js)
    for (const p of JSON.parse(j.parts || '[]')) add(p.role, 'piece', shareNo(j.id, p.n), 'job', null, 'piece' + p.tries, p.at);
    if (j.blocked && (!j.retry_at || j.retry_at > stamp())) continue;
    for (const role of todo)
      if (roles.includes(role) && (j.automatic || (role === 'pickle' && j.report_requested))) {
        // 이음이 다시 부르거나 넘긴 요청은 횟수를 붙여 새 요청으로 보낸다(worker/manager.js). 예) 단계 3 → '3#1'. 없으면 번호가 그대로라 다시 불리지 않는다.
        const again = called.get(j.id + ':' + role),
          phase = j.version || j.auto_started || 0,
          at = j.updated || (role !== 'pickle' ? j.auto_started || j.created_at : 0);
        add(
          role,
          'job',
          j.id,
          role === 'pickle' ? 'report' : 'job',
          null,
          again ? phase + '#' + again.n : phase,
          again ? Math.max(at, again.at) : at,
          again?.kind,
        );
      }
  }
  // 맡은 비서의 결과가 늦은 단계. 피클에게 단계마다 한 번 알린다(ref는 그 단계를 맡은 때). 결과가 오거나 넘기면 닫히고, 새 담당이 또 늦으면 새 신호가 된다.
  for (const r of lates) if (tasks.has(r.id) && !(tasks.get(r.id).ed >= 2)) add('pickle', 'job', r.id, 'late', r.since, 0, r.at);
  // 콘텐츠 사진을 그리거나 볼 비서. 차례와 상관없이 부르고, 다시 부르면 횟수가 붙어 새 요청이 된다. ref는 결과물(그리기)이나 파일(보기) 번호다. 여러 장이어도 한 비서에게 한 번만 부탁한다.
  for (const p of contentAsks(photos)) add(p.role, 'job', p.id, 'job', p.ref, p.what + ':' + p.revision + '#' + p.n, p.last ?? p.since, p.last ? 'nudge' : p.handed ? 'hand' : null);
  for (const d of debates) {
    const invited = JSON.parse(d.invited || '[]');
    const people = JSON.parse(d.participants).filter((k) => roles.includes(k) && invited.includes(k));
    rooms.set(d.id, people);
    for (const who of JSON.parse(d.pending || 'null') || [d.turn])
      if (people.includes(who))
        add(who, 'debate', d.id, d.status === 'report' ? 'report' : 'turn', d.question, d.round, d.updated);
    if (d.choices >= 2 && !d.voted && people.includes('duet'))
      add('duet', 'debate', d.id, 'vote', null, 0, d.updated);
  }
  for (const f of shared) {
    const sent = JSON.parse(f.deliveries || '{}');
    for (const k of rooms.get(f.debate_id) || []) {
      if (k === 'duet' ? f.duet_received : sent[k]?.full_delivery || sent[k]?.partial === false) continue;
      add(k, 'debate', f.debate_id, 'file', f.file_id, 0, f.created_at);
    }
  }
  for (const f of jobFiles) {
    const j = tasks.get(f.job_id);
    if (!j) continue;
    for (const k of JSON.parse(f.roles)) {
      if (!roles.includes(k) || f.author === k || (f.received || '').split(',').includes(k)) continue;
      if (k === 'pickle' && j.ed >= 2) continue;
      if (k !== 'pickle' && (!j.participants.includes(k) || (j.version && !j[k] && k !== j.active))) continue;
      add(k, 'job', f.job_id, 'file', f.file_id, 0, f.created_at);
    }
  }
  for (const m of mentions) add(m.target, m.scope, m.id, 'mention', m.ref, 0, m.at);
  return Promise.all(
    next.map(async ({ phase, ...e }) => ({
      ...e,
      ...(e.scope==='job' && tasks.get(e.id)?.test_until?{delivery_test:true}:{}),
      ...(e.scope==="job" && e.role==="dots" && tasks.get(e.id)?.test_until && tasks.get(e.id).participants.length===1?{account_probe:true}:{}),
      event_id: was.get(keyOf(e))?.event_id ?? await hash(JSON.stringify([owner, e.role, e.scope, e.id, e.kind, e.ref, phase])),
      ...(was.get(keyOf(e))?.seen ? { seen: was.get(keyOf(e)).seen } : {}),
    })),
  );
}
// 한 번 보면 되는 신호. 닫혔다 다시 열려도 본 때와 온 때를 그대로 두어 다시 부르지 않는다.
const liveOnce = "('file','returned_out','late')";
const liveColumns = 'event_id,scope,item_id AS id,kind,ref,role,at,seen,done,urgent';
async function liveSync(db, owner) {
  const old = await all(db, "SELECT event_id FROM ieum_attention WHERE owner=? AND scope!='guidance' AND done IS NULL", owner);
  const current = await liveSources(db, owner);
  const wanted = new Set(current.map((e) => e.event_id));
  const ids = new Set(old.map((e) => e.event_id));
  const removed = old.map((e) => e.event_id).filter((id) => !wanted.has(id));
  const inserted = current.filter((e) => !ids.has(e.event_id));
  const now = stamp();
  // Updates affect only IDs observed before reading the assignments. Never
  // close unseen work created by a different request in the meantime.
  const writes = [];
  for (let i = 0; i < removed.length; i += 200)
    writes.push(
      q(
        db,
        `UPDATE ieum_attention SET done=? WHERE owner=? AND done IS NULL
      AND event_id IN (SELECT value FROM json_each(?))`,
        now,
        owner,
        JSON.stringify(removed.slice(i, i + 200)),
      ),
    );
  for (let i = 0; i < inserted.length; i += 200)
    writes.push(
      q(
        db,
        `INSERT INTO ieum_attention(owner,event_id,scope,item_id,kind,ref,role,at)
      SELECT ?,json_extract(value,'$.event_id'),json_extract(value,'$.scope'),json_extract(value,'$.id'),
      json_extract(value,'$.kind'),json_extract(value,'$.ref'),json_extract(value,'$.role'),json_extract(value,'$.at')
      FROM json_each(?) WHERE 1
      ON CONFLICT(owner,event_id) DO UPDATE SET done=NULL,seen=CASE WHEN kind IN ${liveOnce} THEN seen END,
        at=CASE WHEN kind IN ${liveOnce} THEN at ELSE ? END,urgent=0 WHERE ieum_attention.done IS NOT NULL`,
        owner,
        JSON.stringify(inserted.slice(i, i + 200)),
        now,
      ),
    );
  if (removed.length)
    writes.push(
      q(
        db,
        `DELETE FROM ieum_attention WHERE owner=? AND done IS NOT NULL AND event_id IN
      (SELECT event_id FROM ieum_attention WHERE owner=? AND done IS NOT NULL
        AND NOT (kind IN ${liveOnce} AND scope='job' AND EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=ieum_attention.owner AND j.id=ieum_attention.item_id AND ${threadActiveJob}))
        ORDER BY done DESC,rowid DESC LIMIT -1 OFFSET 300)`,
        owner,
        owner,
      ),
    );
  if (writes.length && db.batch) await db.batch(writes);
  else for (const st of writes) await st.run();
  // Link established after assignment. Move only outstanding, never delivered
  // parallel requests forward to the connection time. Keep stable event IDs.
  if (current.some(e => e.kind === 'job' && ['duet','dots'].includes(e.role))) {
    await run(db, `WITH reconnect AS (
      SELECT a.event_id, CASE a.role WHEN 'dots' THEN
       (SELECT min(s.created) FROM ieum_dots_subscription s WHERE s.owner=a.owner
        AND ${dotsEventActive} AND (s.scope IS NULL OR s.scope='job') AND (s.target IS NULL OR s.target=a.item_id))
       ELSE (SELECT created FROM ieum_claude_wake WHERE owner=a.owner) END AS linked
      FROM ieum_attention a JOIN ieum_job j ON j.owner=a.owner AND j.id=a.item_id
      WHERE a.owner=? AND a.kind='job' AND a.scope='job' AND a.done IS NULL AND a.seen IS NULL
      AND j.auto_started IS NOT NULL AND j.automatic=1 AND j.test_until IS NULL AND ${threadActiveJob}
      AND ((a.role='dots' AND j.dots IS NULL AND NOT EXISTS
       (SELECT 1 FROM ieum_dots_delivery d WHERE d.event_id=a.event_id))
       OR (a.role='duet' AND j.duet IS NULL AND NOT EXISTS
       (SELECT 1 FROM ieum_claude_delivery d WHERE d.owner=a.owner AND d.event_id=a.event_id||':'||a.at))))
      UPDATE ieum_attention AS a SET at=r.linked FROM reconnect r
      WHERE a.owner=? AND a.event_id=r.event_id AND a.at<r.linked`, stamp(),owner,owner);
  }
  const active = await all(
    db,
    `SELECT ${liveColumns} FROM ieum_attention WHERE owner=? AND scope!='guidance' AND done IS NULL ORDER BY urgent DESC,at,event_id`,
    owner,
  );
  const tests=new Map(current.filter(e=>e.delivery_test).map(e=>[e.event_id,e]));
  // 다시 부른 요청이라는 표시(nudge 독려 · hand 넘김 · undo 되돌림). 보내는 쪽(닷츠 알림·휴대폰)만 쓰고 비서와 화면에는 보내지 않는다.
  const nudged=new Map(current.filter(e=>e.nudged).map(e=>[e.event_id,e.nudged]));
  // 다른 비서가 메인 자리를 맡았으면 그 자리(pickle)의 신호를 그 비서의 것으로 돌려준다(main 표시). 표에는 pickle로 남는다.
  const main = active.some((x) => x.role === 'pickle') ? await mainRole(db, owner) : 'pickle';
  return active.filter((x) => wanted.has(x.event_id)).map((x) => ({ ...x, ...(main !== 'pickle' && x.role === 'pickle' ? { role: main, main: true } : {}), urgent: !!x.urgent,
    ...(nudged.has(x.event_id)?{nudged:nudged.get(x.event_id)}:{}),
    ...(tests.has(x.event_id)?{delivery_test:true}:{}),
    ...(tests.get(x.event_id)?.account_probe?{account_probe:true}:{}) }));
}
async function pendingDotsEvents(db, owner) {
  return (await liveSync(db, owner)).filter((e) => e.role === 'dots');
}
async function liveDotsStatus(env, owner) {
  const [summary, attempts] = await Promise.all([
    dotsSubscriptionSummary(env.DB, owner), dotsEventAttempts(env.DB, owner),
  ]);
  return { ...summary, attempts, ready: dotsEventsReady(env) };
}
// Keep diagnostic receipts available to the delivery transports and the test dialog.
// They are never outstanding work, completed work or samples of response time.
const liveWorkOnly = `scope!='guidance' AND NOT EXISTS (
  SELECT 1 FROM ieum_job probe WHERE ieum_attention.scope='job' AND probe.owner=ieum_attention.owner
    AND probe.id=ieum_attention.item_id AND probe.test_until IS NOT NULL)`;
async function liveOverview(env, user) {
  const db = env.DB,
    { owner, role } = user,
    admin = role === 'owner';
  const [current, mode, sent, recent, dots, checks] = await Promise.all([
    liveSync(db, owner),
    liveMode(db, owner),
    guidanceOverview(db, owner),
    admin
      ? all(
          db,
          `SELECT ${liveColumns} FROM ieum_attention WHERE owner=? AND ${liveWorkOnly} AND done IS NOT NULL ORDER BY done DESC,rowid DESC LIMIT 100`,
          owner,
        )
      : [],
    admin ? liveDotsStatus(env, owner) : null,
    all(
      db,
      "SELECT role,max(at) AS checked FROM ieum_checkin WHERE owner=? AND kind=? AND via<>'webmcp' GROUP BY role",
      owner,
      'integrated',
    ),
  ]);
  const list = current.filter(e=>!e.delivery_test && (admin || e.role===role)).map(({ nudged: _, ...e }) => e);
  const agents = (admin ? roles : [role]).map((k) => {
    const complete = recent.filter((e) => e.role === k);
    return {
      role: k,
      checked: checks.find((a) => a.role === k)?.checked ?? null,
      instructions: sent[k],
      pending: list.filter((e) => e.role === k).length,
      done: complete.length,
      average_seconds: complete.length
        ? Math.round(complete.reduce((a, c) => a + Math.max(0, c.done - c.at), 0) / complete.length)
        : null,
    };
  });
  return {
    role,
    now: stamp(),
    ...mode,
    agents,
    events: [...list, ...recent.map((e) => ({ ...e, urgent: !!e.urgent }))],
    dots,
  };
}
async function liveAction(env, user, a) {
  threadActor(user);
  const { owner, role } = user,
    db = env.DB;
  ensure(a && typeof a === 'object' && !Array.isArray(a));
  const check = (...allowed) => ensure(Object.keys(a).every((k) => k === 'action' || allowed.includes(k)));
  if (a.action === 'pulse') {
    check('revision');
    const m = await liveMode(db, owner);
    const row = await first(
      db,
      `SELECT count(*) AS active,max(rowid) AS last,sum(urgent) AS priority,
      (SELECT count(*) FROM ieum_attention WHERE owner=? AND ${liveWorkOnly} AND done IS NOT NULL AND (?='owner' OR role=?)) AS finished
      FROM ieum_attention WHERE owner=? AND ${liveWorkOnly} AND done IS NULL AND (?='owner' OR role=?)`,
      owner,
      role,
      role,
      owner,
      role,
      role,
    );
    const reply = { role, now: stamp(), ...m, active: row.active, marker: JSON.stringify(row) };
    if (role !== 'owner' && a.revision !== roleSkills[role].revision) {
      reply.skill = roleSkills[role];
      await recordGuidance(db, user);
    }
    return reply;
  }
  if (a.action === 'overview') {
    check();
    return liveOverview(env, user);
  }
  if (role !== 'owner') throw permission();
  if (a.action === 'subscription_status') {
    check('diagnostic');
    const dots = await liveDotsStatus(env, owner);
    const blocked = dots.attempts?.find(a => a.channel === 'account' && a.operation === 'subscribe'
      && a.reason === 'callback_origin' && a.policy === 2);
    if (a.diagnostic === true && blocked)
      blocked.origin = await dotsRejectedOrigin(env, owner, blocked.at_ms).catch(() => null);
    return { role, now: stamp(), dots };
  }
  if (a.action === 'mode') {
    check('mode', 'minutes');
    const timed = ['focus', 'urgent', 'realtime'].includes(a.mode);
    ensure(liveModes.includes(a.mode) && (!timed || [15, 30, 60].includes(a.minutes)));
    await run(
      db,
      `INSERT INTO ieum_live(owner,mode,until_at) VALUES(?,?,?)
      ON CONFLICT(owner) DO UPDATE SET mode=excluded.mode,until_at=excluded.until_at`,
      owner,
      a.mode,
      timed ? stamp() + a.minutes * 60 : null,
    );
  } else if (a.action === 'priority') {
    check('event_id', 'urgent');
    ensure(
      typeof a.urgent === 'boolean' && typeof a.event_id === 'string' && /^[a-f0-9]{64}$/.test(a.event_id),
    );
    ensure(
      await first(
        db,
        'UPDATE ieum_attention SET urgent=? WHERE owner=? AND event_id=? AND done IS NULL RETURNING 1 AS ok',
        Number(a.urgent),
        owner,
        a.event_id,
      ),
      409,
      '이미 종료되었거나 찾을 수 없는 요청입니다.',
    );
  } else if (a.action === 'recover') {
    check();
    await liveSync(db, owner);
  } else if (a.action === 'unsubscribe') {
    check('confirm');
    ensure(a.confirm === true, 400, '구독 해제를 확인하세요.');
    await revokeDotsSubscriptions(db, owner);
  } else throw new Issue(400, '실시간 협업 작업을 확인하세요.');
  return { ok: true };
}

// Per-request state is isolated in fetch(). Background notification work never
// changes the response to an already committed job, vote or comment.
function liveMutation(name, a) {
  if (!name || !a) return false;
  const op = name.replace(/^ieum_/, '').replace(/_dots$/, '');
  if (['debate', 'read'].includes(op))
    return !['list', 'get', 'next', 'file_list', 'file_diff', 'file_begin', 'file_chunk'].includes(a.action);
  if (op === 'thread') return ['post', 'resolve'].includes(a.action);
  if (op === 'files') return !['list', 'diff', 'begin', 'chunk'].includes(a.op);
  if (op === 'post') return ['upload', 'look'].includes(a.op);
  return [
    'debate_brief',
    'debate_speak',
    'jobs',
    'create',
    'result',
    'final',
    'submit',
    'finalize',
    'flow',
    'review',
    'dispatch',
    'reportrequest',
    'request_report',
    'projectcopy',
    'upload',
    'next',
    'share',
  ].includes(op);
}
async function pumpLive(env, owner, sync) {
  await manageTick(env, owner);
  try {
    await runAutonomy(env,owner,sync?'event':'request');
  } catch {
    // Next authenticated change or recovery will re-derive missing requests.
    console.warn('Live collaboration will reconcile on the next check');
  }
}
// Immutable file IDs have a separate delivery cursor per recipient. A complete
// native image or untruncated text response can also fulfil the file request.
// Only contiguous byte ranges advance the cursor. A retry cannot undo progress.
async function fileSeen(db, user, row, start = 0, end = row.size) {
  if (
    !roles.includes(user.role) ||
    row.owner !== user.owner ||
    !row.object_key ||
    start < 0 ||
    end <= start ||
    end > row.size
  )
    return;
  try {
    if (start === 0) {
      await run(
        db,
        `INSERT INTO ieum_file_read(owner,file_id,role,at,contiguous) VALUES(?,?,?,?,?)
        ON CONFLICT(owner,file_id,role) DO UPDATE SET at=excluded.at,contiguous=excluded.contiguous
        WHERE ieum_file_read.contiguous<excluded.contiguous`,
        user.owner,
        row.file_id,
        user.role,
        stamp(),
        end,
      );
    } else {
      await run(
        db,
        `UPDATE ieum_file_read SET at=?,contiguous=? WHERE owner=? AND file_id=? AND role=?
        AND contiguous>=? AND contiguous<?`,
        stamp(),
        end,
        user.owner,
        row.file_id,
        user.role,
        start,
        end,
      );
    }
  } catch {
    console.warn('Shared file receipt unavailable');
  }
}
// 업무를 번호로 열거나 다음 업무로 받아도 그 요청을 본 것으로 적는다.
const liveOpened = (db, user, id) => run(db, `UPDATE ieum_attention SET seen=? WHERE owner=? AND role=? AND scope='job' AND item_id=? AND kind IN ('job','report')
  AND done IS NULL AND seen IS NULL`, stamp(), user.owner, user.role, id);
async function liveInbox(db, user) {
  const mode = await liveMode(db, user.owner);
  const debateOnly = isLegacyPickleBrowser(user);
  // 메인 자리로 들어왔으면(user.seat) 그 자리의 신호만, 아니면 내 신호만 본다. 내 조회에서는 메인 자리 신호를 세기만 한다(main).
  const mine = (await liveSync(db, user.owner)).filter((event) => event.role === (user.seat ?? user.role));
  const current = mine.filter((event) => !!event.main === !!user.seat && (!debateOnly || event.scope === 'debate'))
    .map(({ main: _, ...event }) => (user.seat ? { ...event, role: 'pickle' } : event));
  const at = stamp();
  // Mark only the requests actually returned by this check-in.
  const top = current.slice(0, 100);
  // 열린 ChatGPT 화면에서 사람이 본 것(webMcp)은 닷츠 앱이 본 것이 아니다. 적으면 앱에 갈 알림이 꺼진다.
  const ids = user.webMcp ? [] : top.filter((e) => e.seen == null).map((e) => e.event_id);
  if (ids.length)
    await run(
      db,
      `UPDATE ieum_attention SET seen=? WHERE owner=? AND role=? AND done IS NULL AND seen IS NULL AND event_id IN (SELECT value FROM json_each(?))`,
      at,
      user.owner,
      user.role,
      JSON.stringify(ids),
    );
  return {
    ...mode,
    events: top.map(({ nudged: _, ...e }) => ({ ...e, seen: e.seen ?? (user.webMcp ? null : at) })),
    more: current.length > top.length,
    ...(!user.seat && mine.some((event) => event.main) ? { main: mine.filter((event) => event.main).length } : {}),
  };
}

async function preferredJob(db, user, visible) {
  const urgent = await all(
    db,
    `SELECT item_id FROM ieum_attention
    WHERE owner=? AND role=? AND scope='job' AND done IS NULL AND urgent=1`,
    user.owner,
    user.role,
  );
  if (urgent.length) {
    const ids = new Set(urgent.map((e) => e.item_id));
    const id = suggestedNext(
      visible.filter((j) => ids.has(j.id)),
      user.role,
    );
    if (id) return id;
  }
  return suggestedNext(visible, user.role);
}

// 지금 메인 자리를 맡은 비서(worker/role-switch.js ‘메인 자리’). 맡긴 적이 없거나 피클에게 돌려줬으면 pickle이다.
async function mainRole(db, owner) {
  if (!db || !owner) return 'pickle';
  // 기록 표가 아직 없는 저장소(업데이트 직후)에서는 피클로 본다
  try {
    const row = await first(db, "SELECT role FROM ieum_manage WHERE owner=? AND event_key='main' AND undone_at IS NULL", owner);
    return row && workers.includes(row.role) ? row.role : 'pickle';
  } catch {
    return 'pickle';
  }
}
