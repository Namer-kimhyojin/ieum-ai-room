// A check-in is a read-only projection of the current assignments. Never call
// findNext here: it may commit a due retry. The write endpoints recheck access,
// the current turn, workflow versions and any required approval.
async function automationQueue(db, user) {
  const { owner, role } = user || {};
  const admin = role === 'owner',
    lead = admin || role === 'pickle';
  if (
    typeof owner !== 'string' ||
    !owner ||
    (!admin && !roles.includes(role)) ||
    user.trial === true ||
    (!admin && user.browser_write === 0 && !isLegacyPickleBrowser(user)) ||
    (role === 'muse' && !canSubmitMuseDraft(user))
  )
    throw permission();
  const now = stamp(),
    limit = 200;
  // The only dynamic column is an authenticated member of the fixed workers
  // array. Filter before LIMIT so other roles cannot crowd out this role's work.
  const jobScope = lead
    ? ''
    : `AND ((j.final IS NULL AND j.closed_at IS NULL AND j.${role} IS NULL
    AND EXISTS (SELECT 1 FROM json_each(j.roles) a WHERE a.value=?)
    AND (j.flow IS NULL OR (json_extract(j.flow,'$.active')=?
      AND (json_extract(j.flow,'$.blocked')=0 OR json_extract(j.flow,'$.retry_at')<=?)))) OR ${reportDueSql(role)})`;
  const debateScope = admin
    ? ''
    : `AND instr(participants,?)>0 ${lead ? '' : "AND status IN ('open','report') AND (turn=? OR EXISTS (SELECT 1 FROM json_each(body,'$.room.pending') WHERE value=?))"}`;
  const [jobs, debates] = await Promise.all([
    all(
      db,
      `SELECT j.id,j.title,j.parent_id,j.automatic,j.report_requested,
      j.final IS NOT NULL AS reported, j.closed_at IS NOT NULL AS closed,
      ${lead ? 'j.roles,j.duet IS NOT NULL AS duet,j.muse IS NOT NULL AS muse,j.dots IS NOT NULL AS dots,j.gemini IS NOT NULL AS gemini,j.grok IS NOT NULL AS grok,' : ''}
      c.id AS followup_id, j.flow IS NOT NULL AS sequential,
      ${lead ? `(${reportWaitSql('rd.role')})` : `(CASE WHEN j.${role} IS NOT NULL OR instr(j.roles,'"${role}"')=0 THEN '${role}' END)`} AS report_role,
      json_extract(j.flow,'$.active') AS active, (json_extract(j.flow,'$.blocked') AND NOT ${shareGoingSql('j')}) AS blocked, ${shareGoingSql('j')} AS sharing,
      json_extract(j.flow,'$.due_at') AS due_at, json_extract(j.flow,'$.retry_at') AS retry_at,
      coalesce(j.closed_at,c.created_at,json_extract(j.flow,'$.updated_at'),j.created_at) AS updated
      FROM ieum_job j LEFT JOIN ieum_job c ON c.owner=j.owner AND c.parent_id=j.id
      WHERE j.owner=? AND j.test_until IS NULL ${jobScope}
      ORDER BY (j.closed_at IS NOT NULL OR c.id IS NOT NULL),
      ${role==='pickle' ? `(j.final IS NULL AND (j.automatic=1 OR j.report_requested=1) AND ${autoReadySql()}
        AND (j.flow IS NULL OR (json_extract(j.flow,'$.active')='pickle' AND NOT coalesce(json_extract(j.flow,'$.blocked'),0)))) DESC,` : ''}
      updated DESC,j.id DESC LIMIT ?`,
      owner,
      ...(lead ? [] : [role, role, now]),
      limit + 1,
    ),
    // Only extract titles from the bounded shortlist. No transcript, messages,
    // report, job body, private result or credential is loaded into the worker.
    all(
      db,
      `SELECT s.id,s.status,s.turn,s.updated,json_extract(d.body,'$.room.title') AS title,
      json_extract(d.body,'$.room.pending') AS pending,
      ${lead ? "json_extract(d.body,'$.room.job_id')" : 'NULL'} AS job_id
      FROM (SELECT id,status,turn,updated FROM ieum_debate WHERE owner=? ${debateScope}
        ORDER BY status IN ('final','stopped'),updated DESC,id DESC LIMIT ?) s
      JOIN ieum_debate d ON d.id=s.id AND d.owner=?
      ${admin ? '' : "WHERE EXISTS (SELECT 1 FROM json_each(d.body,'$.room.participants') a WHERE a.value=?)"}
      ORDER BY s.status IN ('final','stopped'),s.updated DESC,s.id DESC`,
      owner,
      ...(admin ? [] : [JSON.stringify(role), ...(lead ? [] : [role, role])]),
      limit + 1,
      owner,
      ...(admin ? [] : [role]),
    ),
  ]);
  function jobItem(j) {
    const kind = j.sequential ? 'sequential' : j.automatic ? 'parallel' : 'manual';
    let actors = [],
      status;
    if (j.closed) status = 'closed';
    else if (j.followup_id) status = 'followup';
    else if (j.reported) {
      status = 'review';
      actors = ['owner'];
    } else {
      if (j.sequential) actors = roles.includes(j.active) ? [j.active] : [];
      else if (!lead) actors = [role];
      else {
        const assigned = JSON.parse(j.roles);
        actors = workers.filter((k) => assigned.includes(k) && !j[k]);
        if (!actors.length) actors = ['pickle'];
      }
      // 피클 차례 앞에 결과보고 문서를 기다리면 문서 담당의 차례로 보여 준다.
      if (j.report_role && (!lead || (actors[0] === 'pickle' && JSON.parse(j.roles).every((k) => j[k])))) actors = [j.report_role];
      if (j.blocked) status = 'blocked';
      else if (j.sharing) status = 'waiting';
      else if (actors.includes('pickle')) status = 'finalize';
      else if (role === 'pickle') status = 'waiting';
      else status = 'ready';
    }
    const automatic = !!j.automatic || (!!j.report_requested && status === 'finalize');
    const retry_at = status === 'blocked' ? j.retry_at : null;
    return {
      type: 'job',
      id: j.id,
      title: j.title,
      kind,
      status,
      actors,
      automatic,
      explicit_instruction: !automatic && ['ready', 'waiting', 'finalize'].includes(status),
      requires_approval: false,
      parent_id: j.parent_id,
      followup_id: lead ? j.followup_id : null,
      job_id: null,
      due_at: j.due_at,
      retry_at,
      retry_due: retry_at != null && retry_at <= now,
      stalled: !!(j.active && !j.blocked && !j.sharing && j.due_at != null && j.due_at <= now),
      updated: j.updated,
    };
  }
  function debateItem(d) {
    let status = d.status;
    if (status === 'open') status = role === 'pickle' && d.turn !== role ? 'waiting' : 'ready';
    else if (status === 'report') status = 'finalize';
    const floor = d.pending ? JSON.parse(d.pending) : d.turn ? [d.turn] : [];
    const actors = status === 'paused' ? ['owner'] : lead ? floor : floor.filter((r) => r === role);
    return {
      type: 'debate',
      id: d.id,
      title: d.title,
      kind: 'debate',
      status,
      actors,
      automatic: true,
      explicit_instruction: false,
      requires_approval: false,
      parent_id: null,
      followup_id: null,
      job_id: d.job_id,
      due_at: null,
      retry_at: null,
      retry_due: false,
      stalled: false,
      updated: d.updated,
    };
  }
  const items = [...jobs.slice(0, limit).map(jobItem), ...debates.slice(0, limit).map(debateItem)];
  const historical = (item) => ['followup', 'closed', 'final', 'stopped'].includes(item.status);
  items.sort((a, b) => historical(a) - historical(b) || b.updated - a.updated || b.id - a.id);
  return { items, truncated: jobs.length > limit || debates.length > limit };
}
