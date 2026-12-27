// The progress journal records the first successful signal for a given role
// and stage. No titles, prompts, review content, credentials or request IDs.
const progressStages = [
  'accepted',
  'working',
  'submitted',
  'reported',
  'returned',
  'closed',
  'compiled',
  'reviewed',
];
const progressRoutes = [
  'mcp',
  'oauth',
  'account',
  'browser',
  'owner',
  'system',
  'auto',
  'manual',
  'scheduled',
  'webhook',
];
function progressItem(owner, scope, id) {
  return (
    typeof owner === 'string' &&
    !!owner &&
    ['job', 'debate'].includes(scope) &&
    Number.isSafeInteger(id) &&
    id > 0
  );
}
async function trackProgress(db, owner, scope, id, role, stage, via) {
  if (
    !progressItem(owner, scope, id) ||
    !(role === 'owner' || roles.includes(role)) ||
    !progressStages.includes(stage) ||
    !progressRoutes.includes(via)
  )
    return;
  try {
    await run(
      db,
      `INSERT INTO ieum_progress(owner,scope,item_id,role,stage,at,via)
       VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,scope,item_id,role,stage) DO NOTHING`,
      owner,
      scope,
      id,
      role,
      stage,
      stamp(),
      via,
    );
  } catch {
    // A committed submission must never be replayed because telemetry failed.
    console.warn('Progress marker unavailable');
  }
}
async function progressLog(db, owner, scope, id) {
  if (!progressItem(owner, scope, id)) return [];
  return all(
    db,
    `SELECT role,stage,at,via FROM ieum_progress
    WHERE owner=? AND scope=? AND item_id=? ORDER BY at,rowid`,
    owner,
    scope,
    id,
  );
}

// Aggregate file delivery using the same scope and representation as the live
// inbox. Include completed work, never superseded job files or Drive addresses.
const metricFiles = `WITH deliveries(role,received) AS (
  SELECT a.value, coalesce(r.contiguous=f.size,0)
  FROM ieum_file f JOIN ieum_job j ON j.owner=f.owner AND j.id=f.job_id
  JOIN json_each(f.roles) a
  LEFT JOIN ieum_file_read r ON r.owner=f.owner AND r.file_id=f.file_id AND r.role=a.value
  WHERE f.owner=? AND f.object_key IS NOT NULL AND a.value<>f.author
    AND NOT EXISTS (SELECT 1 FROM ieum_file n WHERE n.owner=f.owner AND n.previous_id=f.file_id)
    AND (a.value='pickle' OR (
      EXISTS (SELECT 1 FROM json_each(j.roles) p WHERE p.value=a.value)
      AND (j.flow IS NULL OR json_extract(j.flow,'$.active')=a.value OR
        CASE a.value WHEN 'duet' THEN j.duet IS NOT NULL WHEN 'muse' THEN j.muse IS NOT NULL
        WHEN 'dots' THEN j.dots IS NOT NULL WHEN 'gemini' THEN j.gemini IS NOT NULL WHEN 'grok' THEN j.grok IS NOT NULL ELSE 0 END)))
  UNION ALL
  SELECT a.value, CASE WHEN a.value='duet' THEN (${duetDelivered})
    ELSE coalesce(json_extract(f.deliveries,'$.'||a.value||'.full_delivery')=1 OR
      json_extract(f.deliveries,'$.'||a.value||'.partial')=0,0) END
  FROM ieum_debate_file f JOIN ieum_debate d ON d.owner=f.owner AND d.id=f.debate_id
  JOIN json_each(d.participants) a
  WHERE f.owner=? AND f.object_key IS NOT NULL
    AND EXISTS (SELECT 1 FROM json_each(d.body,'$.room.participants') p WHERE p.value=a.value)
) SELECT role,count(*) AS files,sum(received) AS received FROM deliveries GROUP BY role`;

// A contribution means at least one substantive speaking turn in a room.
// Ballots, owner notes, reads and logins do not count as speeches.
const metricRooms = `SELECT p.value AS role, count(*) AS debates,
  sum(json_type(d.body,'$.room.votes.'||p.value)='object') AS voted,
  sum(EXISTS (SELECT 1 FROM json_each(d.body,'$.room.messages') m
    WHERE json_extract(m.value,'$.role')=p.value
    AND json_extract(m.value,'$.kind') IN ('speech','question','answer','moderation'))) AS spoken
  FROM ieum_debate d JOIN json_each(d.participants) p
  WHERE d.owner=? AND EXISTS(SELECT 1 FROM json_each(d.body,'$.room.participants') a WHERE a.value=p.value)
  GROUP BY p.value`;

// A retry counts as followed by progress only when the very next transition
// is that step's submission. This is a temporal observation, not a claim that
// an external app recovered. Sequential histories retain up to 100 actions.
const metricRecovery = `SELECT count(*) AS attempted, coalesce(sum(
  json_extract(j.flow,'$.history['||(h.key+1)||'].role')=json_extract(h.value,'$.role') AND
  json_extract(j.flow,'$.history['||(h.key+1)||'].action') IN ('submit','final')
  ),0) AS recovered
  FROM ieum_job j JOIN json_each(j.flow,'$.history') h
  WHERE j.owner=? AND j.automatic=1 AND json_extract(h.value,'$.action')='retry'
    AND json_extract(h.value,'$.automatic')=1`;

async function autoMetrics(db, owner) {
  const now = stamp();
  const [jobs, stages, rooms, files, monitors, checks, windows, recovery, debates] = await Promise.all([
    all(
      db,
      `SELECT j.id,j.roles,j.final IS NOT NULL AS reported,j.closed_at IS NOT NULL AS closed,
      j.duet IS NOT NULL AS duet,j.muse IS NOT NULL AS muse,j.dots IS NOT NULL AS dots,j.gemini IS NOT NULL AS gemini,j.grok IS NOT NULL AS grok,
      j.duet_via,j.muse_via,j.dots_via,j.gemini_via,j.grok_via,j.final_via,
      (j.flow IS NULL OR (json_extract(j.flow,'$.active')='pickle' AND json_extract(j.flow,'$.blocked')=0)) AS can_report,
      EXISTS(SELECT 1 FROM json_each(j.flow,'$.history') h
        WHERE json_extract(h.value,'$.role')='owner' AND json_extract(h.value,'$.action') IN ('issue','retry','return')) AS owner_step
      FROM ieum_job j WHERE j.owner=? AND j.automatic=1`,
      owner,
    ),
    all(
      db,
      `SELECT p.item_id,p.role,p.stage,p.at,p.via
      FROM ieum_progress p JOIN ieum_job j ON j.owner=p.owner AND j.id=p.item_id
      WHERE p.owner=? AND p.scope='job' AND j.automatic=1`,
      owner,
    ),
    all(db, metricRooms, owner),
    all(db, metricFiles, owner, owner),
    all(
      db,
      'SELECT role,interval_minutes,configured_at,external_confirmed FROM ieum_monitor WHERE owner=?',
      owner,
    ),
    memoAll(db, "SELECT role,kind,scheduled,at FROM ieum_checkin WHERE owner=? AND via<>'webmcp' ORDER BY at DESC,id DESC", owner),
    all(
      db,
      'SELECT role,configured_at,interval_minutes,slot,evidence,at FROM ieum_automation_window WHERE owner=?',
      owner,
    ),
    first(db, metricRecovery, owner),
    first(db, `SELECT count(*) AS total, count(CASE WHEN status='open' THEN 1 END) AS open,
        count(CASE WHEN status='report' THEN 1 END) AS ready,
        count(CASE WHEN status='final' THEN 1 END) AS reported,
        count(CASE WHEN status IN ('paused','stopped') THEN 1 END) AS halted
      FROM ieum_debate WHERE owner=?`, owner),
  ]);
  const journal = new Map();
  for (const p of stages) {
    if (!journal.has(p.item_id)) journal.set(p.item_id, []);
    journal.get(p.item_id).push(p);
  }
  const people = roles.map((role) => {
    const monitor = monitors.find((m) => m.role === role) || {};
    const health = recoveryHealth(
      role,
      monitor,
      checks.filter((c) => c.role === role),
      windows,
      now,
    );
    const known = health.windows.length > 0 && health.windows.every((w) => w.kind !== 'unknown');
    const room = rooms.find((r) => r.role === role),
      delivery = files.find((f) => f.role === role);
    return {
      role,
      assigned: 0,
      accepted: 0,
      submitted: 0,
      average_seconds: null,
      timed: 0,
      scheduled: known ? health.windows.filter((w) => w.kind === 'scheduled').length : null,
      expected: known ? health.windows.length : null,
      debates: room?.debates ?? 0,
      spoken: room?.spoken ?? 0,
      voted: room?.voted ?? 0,
      integrated: checks.find(c => c.role === role && c.kind === 'integrated')?.at ?? null,
      files: delivery?.files ?? 0,
      received: delivery?.received ?? 0,
    };
  });
  const summary = {
    automatic: jobs.length,
    ready: 0,
    reported: 0,
    closed: 0,
    interventions: 0,
    unattended: null,
  };
  const totals = new Map();
  for (const job of jobs) {
    const assigned = JSON.parse(job.roles),
      records = journal.get(job.id) || [];
    if (job.reported) summary.reported++;
    else if (job.can_report && !job.closed && assigned.every((role) => job[role])) summary.ready++;
    if (job.closed) summary.closed++;
    // Confirmation after reporting is distinct from assisted production.
    // Muse submissions require human review. An account call alone cannot
    // distinguish a person from a ChatGPT surface or prove unattended work.
    const assisted = records.some(
      (p) =>
        !['closed', 'compiled'].includes(p.stage) &&
        (['owner', 'manual'].includes(p.via) || (p.role === 'owner' && !['system', 'auto'].includes(p.via))),
    );
    let intervention = assisted || job.owner_step || job.muse;
    for (const stat of people) {
      const { role } = stat;
      const lead = role === 'pickle';
      if (!lead && !assigned.includes(role)) continue;
      stat.assigned++;
      const label = job[lead ? 'final_via' : role + '_via'];
      // Only the parallel Dots account tool shares the historical admin label.
      const ownerEntry =
        label?.startsWith(roleNames.owner + ' · ') &&
        !(role === 'dots' && label === roleNames.owner + ' · ChatGPT');
      if (ownerEntry) intervention = true;
      const direct = records.filter(
        (p) => p.role === role && !['owner', 'manual', 'system', 'auto'].includes(p.via),
      );
      const accepted = direct.find((p) => p.stage === 'accepted');
      const submitted = direct.find((p) => p.stage === (lead ? 'reported' : 'submitted'));
      if (accepted) stat.accepted++;
      if (!submitted || ownerEntry || !(lead ? job.reported : job[role])) continue;
      stat.submitted++;
      if (accepted && submitted.at >= accepted.at) {
        totals.set(role, (totals.get(role) || 0) + submitted.at - accepted.at);
        stat.timed++;
      }
    }
    if (intervention) summary.interventions++;
  }
  for (const stat of people)
    if (stat.timed) stat.average_seconds = Math.round(totals.get(stat.role) / stat.timed);
  return { roles: people, jobs: summary, debates, recovery, as_of: now };
}
