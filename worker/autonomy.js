// A cycle never assumes the identity of a connected assistant. The owner can
// separately opt into a literal, attributed compilation after a waiting period.
const autoDefaults = Object.freeze({
  enabled: true,
  compile: true,
  documents: true,
  escalate: true,
  auto_finalize: false,
  delay: 30,
  // 결과물(결과보고 문서)을 만드는 비서. 최종 보고는 언제나 피클이 한다.
  // 'agent' = 다른 비서(역량표 자동 추천) · 'pickle' = 피클이 직접 · 비서 이름 = 그 비서
  job_maker: 'agent',
  debate_maker: 'pickle',
  // 늦은 일을 이음이 챙기기(worker/manager.js)
  manage: true,
  // 넘길지 물었는데 낮 2시간 동안 답이 없으면 권한 비서에게 넘기기(worker/manager.js ‘답 없는 물음’)
  ask_hand: true,
  // PC에서 도는 비서를 동시에 몇 명까지 쓰나(worker/rest-poll.js · worker/share.js)
  crew: 3,
});
const autoCrews = [1, 2, 3, 5];
const autoFormats = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  hwpx: 'application/hwp+zip',
  png: 'image/png',
  pdf: 'application/pdf',
};
async function autoSettings(db, owner) {
  const value = await first(db, 'SELECT settings,changed,revision FROM ieum_policy WHERE owner=?', owner);
  return {
    policy: value ? { ...autoDefaults, ...JSON.parse(value.settings) } : autoDefaults,
    changed: value?.changed || 0,
    revision: value?.revision || null,
  };
}
function autoPolicyValid(p) {
  return (
    p &&
    typeof p === 'object' &&
    !Array.isArray(p) &&
    Object.keys(p).length === Object.keys(autoDefaults).length &&
    Object.keys(autoDefaults).every((k) =>
      k === 'delay'
        ? [15, 30, 60, 120].includes(p[k])
        : k === 'crew' ? autoCrews.includes(p[k])
        : k === 'job_maker' || k === 'debate_maker'
          ? ['agent', 'pickle', ...workers].includes(p[k])
          : typeof p[k] === 'boolean',
    ) &&
    (!p.auto_finalize || p.compile)
  );
}
const autoResultsSql = workers
  .map((k) => "(instr(j.roles,'" + k + "')=0 OR j." + k + ' IS NOT NULL)')
  .join(' AND ');
// 피클이 최종 보고할 차례: 담당 결과가 모두 있고, 기다릴 결과보고 문서가 없다(worker/deliverables.js).
const autoReadySql = () => `${autoResultsSql} AND NOT EXISTS (${reportWaitSql('1')})`;
const autoSafeSql = `j.auto_started IS NULL AND j.automatic=1 AND j.flow IS NULL AND j.final IS NULL AND j.closed_at IS NULL
  AND j.parent_id IS NULL AND j.duet_file IS NULL AND j.muse_file IS NULL AND j.dots_file IS NULL AND j.gemini_file IS NULL AND j.grok_file IS NULL
  AND NOT EXISTS(SELECT 1 FROM ieum_file f WHERE f.owner=j.owner AND f.job_id=j.id)
  AND NOT EXISTS(SELECT 1 FROM ieum_comment c WHERE c.owner=j.owner AND c.scope='job' AND c.item_id=j.id
    AND c.target IS NOT NULL AND c.resolved_at IS NULL)`;
function autoCompileJob(j) {
  const assigned = JSON.parse(j.roles);
  if (
    j.final ||
    !j.automatic ||
    j.closed_at ||
    j.followup_id ||
    !assigned.length ||
    assigned.some((k) => !workers.includes(k) || !j[k]?.trim())
  )
    return null;
  if (j.flow) {
    const flow = JSON.parse(j.flow);
    if (flow.active !== 'pickle' || flow.blocked) return null;
  }
  // Preserve all supplied facts, caveats and attribution. Never truncate into
  // an apparently complete result or manufacture a missing role's contribution.
  const text = [
    '이음 자동 취합 · ' + j.title,
    '담당자가 제출한 내용을 원문 그대로 모았습니다. 제안이나 미정 사항은 확정된 결정으로 간주하지 않습니다.',
    ...assigned.map((k) => roleNames[k] + ' · ' + (j[k + '_via'] || '출처 미기록') + '\n' + j[k]),
  ].join('\n\n');
  return text;
}
function autoReportText(report) {
  return [
    ['summary', '요약'],
    ['agreement', '합의 사항'],
    ['dissent', '이견'],
    ['pending', '미결 사항'],
    ['recommendation', '권고안'],
  ]
    .map(([key, label]) => label + '\n' + report[key])
    .join('\n\n');
}
async function autoMaterial(db, owner, scope, id) {
  ensure(['job', 'debate'].includes(scope) && Number.isSafeInteger(id) && id > 0);
  if (scope === 'job') {
    const row = await first(
      db,
      `SELECT j.*,(${autoSafeSql}) AS eligible,
      (SELECT c.id FROM ieum_job c WHERE c.owner=j.owner AND c.parent_id=j.id) AS followup_id
      FROM ieum_job j WHERE j.owner=? AND j.id=?`,
      owner,
      id,
    );
    ensure(row, 404, '업무를 찾을 수 없습니다.');
    const text = row.final || autoCompileJob(row) || '';
    return {
      scope,
      id,
      title: row.title,
      text,
      kind: row.final ? 'final' : 'draft',
      eligible: !!row.eligible && !!text && text.length <= 20000,
      author: row.final_via,
      automatic: !!row.automatic,
      closed: !!(row.closed_at || row.followup_id),
    };
  }
  const row = await first(
    db,
    `SELECT status,json_extract(body,'$.room.title') AS title,
    json_extract(body,'$.room.report') AS report FROM ieum_debate WHERE owner=? AND id=?`,
    owner,
    id,
  );
  ensure(row, 404, '토론을 찾을 수 없습니다.');
  return {
    scope,
    id,
    title: row.title,
    text: row.status === 'final' && row.report ? autoReportText(JSON.parse(row.report)) : '',
    kind: 'final',
    eligible: false,
    closed: row.status === 'stopped',
  };
}
const autoFields = 'scope,item_id AS id,kind,at,digest,generated,bytes,checksum,attempts,due';
async function autoOutputInfo(db, owner, scope, id) {
  return first(
    db,
    `SELECT ${autoFields} FROM ieum_auto_output WHERE owner=? AND scope=? AND item_id=?`,
    owner,
    scope,
    id,
  );
}
async function autoDigest(d) {
  return hash(JSON.stringify([d.scope, d.id, d.kind, d.title, d.text]));
}
async function autoPersist(db, owner, d) {
  const digest = await autoDigest(d);
  // A late draft cannot replace a final report. Output keys are scoped to
  // the owner, so otherwise identical jobs in two accounts cannot collide.
  const made = await first(
    db,
    `INSERT INTO ieum_auto_output(owner,scope,item_id,kind,at,touched,digest)
    VALUES(?,?,?,?,?,?,?) ON CONFLICT(owner,scope,item_id) DO UPDATE SET
      kind=excluded.kind,at=excluded.at,touched=excluded.touched,digest=excluded.digest,generated=NULL,
      artifact=NULL,checksum=NULL,bytes=NULL,due=NULL,attempts=0
    WHERE ieum_auto_output.digest<>excluded.digest AND ieum_auto_output.kind<>'final' RETURNING digest`,
    owner,
    d.scope,
    d.id,
    d.kind,
    stamp(),
    stamp(),
    digest,
  );
  const row = await autoOutputInfo(db, owner, d.scope, d.id);
  if (row?.digest !== digest) return null;
  if (made) await trackProgress(db, owner, d.scope, d.id, 'owner', 'compiled', 'system');
  return { ...row, created: !!made };
}
async function autoFingerprint(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('');
}
async function autoRender(db, owner, d, row, manual = false) {
  if (!row || row.generated || !d.text || d.text.length > 64000) return;
  const now = stamp();
  const lease = await first(
    db,
    `UPDATE ieum_auto_output SET due=?, attempts=attempts+1,touched=?
    WHERE owner=? AND scope=? AND item_id=? AND digest=? AND generated IS NULL
    AND ((attempts<3 AND (due IS NULL OR due<=?)) OR (?=1 AND (due IS NULL OR due<=?)))
    RETURNING attempts`,
    now + 120,
    now,
    owner,
    d.scope,
    d.id,
    row.digest,
    now,
    Number(manual),
    now,
  );
  if (!lease) return;
  try {
    const bytes = await autoDocument(d, 'docx');
    ensure(bytes?.length > 128 && bytes[0] === 80 && bytes[1] === 75 && bytes.length <= 500000);
    await run(
      db,
      `UPDATE ieum_auto_output SET artifact=?,generated=?,checksum=?,bytes=?,due=NULL
      WHERE owner=? AND scope=? AND item_id=? AND digest=? AND attempts=?`,
      libraryBase64(bytes),
      stamp(),
      await autoFingerprint(bytes),
      bytes.length,
      owner,
      d.scope,
      d.id,
      row.digest,
      lease.attempts,
    );
  } catch {
    await run(
      db,
      `UPDATE ieum_auto_output SET due=? WHERE owner=? AND scope=? AND item_id=? AND digest=? AND attempts=?`,
      lease.attempts >= 3 ? null : now + (lease.attempts === 1 ? 300 : 900),
      owner,
      d.scope,
      d.id,
      row.digest,
      lease.attempts,
    );
    throw new Issue(503, '문서 생성에 실패했습니다. 원본은 유지됩니다.');
  }
}
async function autoSaveIfDue(db, owner, d, row, settings) {
  const p = settings.policy;
  if (
    !d.eligible ||
    d.kind !== 'draft' ||
    !p.auto_finalize ||
    !settings.revision ||
    stamp() < Math.max(row.at, settings.changed) + p.delay * 60
  )
    return false;
  // Revalidate consent, exact source, absence of open questions, file and
  // review restrictions and the race with Pickle in the final write itself.
  const latest = await autoMaterial(db, owner, d.scope, d.id);
  if (!latest.eligible || (await autoDigest(latest)) !== row.digest) return false;
  const saved = await first(
    db,
    `UPDATE ieum_job AS j SET final=?,final_via='이음 자동 취합'
    WHERE j.owner=? AND j.id=? AND ${autoSafeSql} AND ${autoReadySql()} AND json_extract(j.flow,'$.team.write') IS NULL
    AND EXISTS(SELECT 1 FROM ieum_policy p WHERE p.owner=j.owner AND p.revision=?)
    AND EXISTS(SELECT 1 FROM ieum_auto_output o WHERE o.owner=j.owner AND o.scope='job' AND o.item_id=j.id AND o.digest=?)
    RETURNING id`,
    d.text,
    owner,
    d.id,
    settings.revision,
    row.digest,
  );
  if (!saved) return false;
  await trackProgress(db, owner, 'job', d.id, 'owner', 'reported', 'system');
  return true;
}
async function autoPending(db, owner, p, via) {
  // Keep the cycle bounded, prefer new/changed reports, then overdue work.
  const now = stamp();
  return all(
    db,
    `SELECT s.scope,s.id FROM (
     SELECT 'job' AS scope,j.id,CASE WHEN j.final IS NULL THEN 'draft' ELSE 'final' END AS kind
     FROM ieum_job j WHERE (j.owner=? AND j.final IS NOT NULL AND ?)
      OR (j.owner=? AND j.automatic=1 AND j.final IS NULL AND j.closed_at IS NULL AND ?
        AND (${autoReadySql()}) AND (j.flow IS NULL OR (json_extract(j.flow,'$.active')='pickle' AND json_extract(j.flow,'$.blocked')=0)))
     UNION ALL SELECT 'debate',d.id,'final' FROM ieum_debate d WHERE d.owner=? AND d.status='final' AND ?
    ) s LEFT JOIN ieum_auto_output o ON o.owner=? AND o.scope=s.scope AND o.item_id=s.id
    WHERE o.digest IS NULL OR o.kind<>s.kind OR (s.kind='draft' AND ? AND o.at<=?)
       OR (? AND o.generated IS NULL AND (o.attempts<3 OR ?) AND (o.due IS NULL OR o.due<=?))
    ORDER BY (o.digest IS NULL OR o.kind<>s.kind) DESC,coalesce(o.touched,0),s.id DESC LIMIT 4`,
    owner,
    Number(p.documents),
    owner,
    Number(p.compile),
    owner,
    Number(p.documents),
    owner,
    Number(p.auto_finalize),
    now - 60 * p.delay,
    Number(p.documents),
    Number(via === 'manual'),
    now,
  );
}
async function autoResume(db, owner) {
  const rows = await all(
    db,
    `SELECT * FROM ieum_job WHERE owner=? AND automatic=1 AND final IS NULL AND closed_at IS NULL
    AND flow IS NOT NULL AND json_extract(flow,'$.blocked')=1 AND json_extract(flow,'$.retry_at')<=?
    ORDER BY id LIMIT 3`,
    owner,
    stamp(),
  );
  let count = 0;
  for (const row of rows) {
    const f = JSON.parse(row.flow);
    if (!roles.includes(f.active) || !f.retry_at || f.attempts >= 2) continue;
    // Re-open only the existing retryable step. No claim, assistant text or
    // approval is generated; the role must still authenticate to submit.
    try {
      const event = { role: f.active, action: 'retry', automatic: true, via: 'system', at: stamp() };
      const receipt = await hash(JSON.stringify(['scheduled-retry', owner, row.id, f.version]));
      clearFlowProblem(f);
      f.attempts++;
      await commitStep(db, row, f, {}, event, receipt);
      count++;
    } catch (e) {
      if (!(e instanceof Issue && e.code === 409)) throw e;
    }
  }
  return count;
}
async function runAutonomy(env, owner, via) {
  const db = env.DB,
    settings = await autoSettings(db, owner),
    p = settings.policy;
  const stats = { at: stamp(), via, ready: 0, compiled: 0, finalized: 0, failed: 0, recovered: 0 };
  // 일시정지: 비서를 부르지 않고, 기한이 지난 것으로 보고 자동 확정하지도 않는다. 다시 시작할 때 이어서 한다.
  if (await roomPause(db, owner)) return { ...stats, paused: true };
  if (p.enabled) {
    try {
      stats.recovered = await autoResume(db, owner);
    } catch {
      stats.failed++;
    }
    for (const item of await autoPending(db, owner, p, via)) {
      try {
        let d = await autoMaterial(db, owner, item.scope, item.id);
        if (!d.text || (d.kind === 'draft' && !p.compile)) continue;
        let row = await autoPersist(db, owner, d);
        if (!row) continue;
        if (row.created) stats.compiled++;
        if (await autoSaveIfDue(db, owner, d, row, settings)) {
          stats.finalized++;
          d = await autoMaterial(db, owner, item.scope, item.id);
          row = await autoPersist(db, owner, d);
        }
        if (row && !row.created)
          await run(
            db,
            'UPDATE ieum_auto_output SET touched=? WHERE owner=? AND scope=? AND item_id=? AND digest=?',
            stamp(),
            owner,
            item.scope,
            item.id,
            row.digest,
          );
        if (p.documents && env.IEUM_COMPOSE_DISABLED !== '1')
          await autoRender(db, owner, d, row, via === 'manual');
      } catch {
        stats.failed++;
      }
    }
  }
  await reportSweep(env, owner);
  let queue = await liveSync(db, owner);
  stats.ready = queue.filter((e) => e.kind === 'report' && e.scope === 'job' && (e.role === 'pickle' || e.main)).length;
  if (p.enabled && p.escalate) {
    const cutoff = stamp() - p.delay * 60;
    const late = queue.filter(
      (e) =>
        e.at <= cutoff &&
        !e.urgent &&
        e.role !== 'owner' &&
        ['report', 'job', 'turn', 'mention'].includes(e.kind),
    );
    if (late.length) {
      await run(
        db,
        `UPDATE ieum_attention SET urgent=1 WHERE owner=? AND done IS NULL AND at<=? AND role<>'owner' AND kind IN ('report','job','turn','mention') AND urgent=0`,
        owner,
        cutoff,
      );
      queue = queue
        .map((e) => (e.at <= cutoff ? { ...e, urgent: true } : e))
        .sort((a, b) => Number(b.urgent) - Number(a.urgent));
    }
  }
  // Existing, separately authorized subscriptions still work even when
  // background report generation is disabled.
  if (p.enabled) {
    try {
      queue.push(...await guidanceSignals(db,owner));
    } catch {
      // Preserve real assignments even if the guidance ledger is unavailable.
      stats.failed++;
    }
  }
  const routes = [
    deliverDotsEvents(
      env,
      owner,
      queue.filter((e) => e.role === 'dots'),
    ),
  ];
  if (p.enabled)
    routes.push(
      deliverClaudeWake(
        env,
        owner,
        queue.filter((e) => e.role === 'duet'),
      ),
    );
  // 휴대폰 웹 알림: 구독한 비서의 새 요청만, 한 번씩.
  routes.push(deliverPush(env, owner, queue));
  // 잠자는 연결: 선을 걸어 둔 PC에 비서 이름만 알린다. PC가 바로 조회한다.
  routes.push(deliverLine(env, owner, queue));
  for (const r of await Promise.allSettled(routes)) if (r.status === 'rejected') stats.failed++;
  if (
    ['manual', 'scheduled'].includes(via) ||
    stats.compiled ||
    stats.failed ||
    stats.finalized ||
    stats.recovered
  ) {
    await run(
      db,
      'INSERT INTO ieum_cycle(owner,at,via,ready,compiled,finalized,failed,recovered) VALUES(?,?,?,?,?,?,?,?)',
      owner,
      stats.at,
      via,
      stats.ready,
      stats.compiled,
      stats.finalized,
      stats.failed,
      stats.recovered,
    );
    await run(
      db,
      'DELETE FROM ieum_cycle WHERE owner=? AND id IN (SELECT id FROM ieum_cycle WHERE owner=? ORDER BY id DESC LIMIT -1 OFFSET 100)',
      owner,
      owner,
    );
  }
  return { ok: !stats.failed, enabled: p.enabled, ...stats };
}

async function previewAutonomy(db, owner, d, p) {
  let o = await autoOutputInfo(db, owner, d.scope, d.id);
  if (o && o.digest !== (await autoDigest(d))) o = null;
  const reported = d.kind === 'final' && !!d.text,
    compiled = !!o,
    documents = !!d.text && d.text.length <= 64000 && p.enabled && p.documents && (reported || p.compile);
  const reason = !d.text
    ? ''
    : d.text.length > 64000
      ? '취합본이 64,000자를 넘습니다. 원문에서 내용을 확인하세요.'
      : !p.enabled
        ? '자동 관리가 꺼져 있습니다.'
        : !reported && !p.compile
          ? '자동 취합이 꺼져 있습니다.'
          : !p.documents
            ? '문서 생성을 껐습니다.'
            : o?.generated
              ? 'DOCX 생성 완료 · 다른 형식은 선택할 때 생성합니다.'
              : o?.attempts >= 3
                ? '문서 생성 재시도 한도에 도달했습니다. 직접 재점검하세요.'
                : o?.due
                  ? '다음 문서 생성 시도를 기다립니다.'
                  : '점검 시 DOCX를 생성합니다.';
  return {
    scope: d.scope,
    id: d.id,
    title: d.title,
    compiled,
    reported,
    documents,
    reason,
    status: d.closed
      ? '종료'
      : reported
        ? d.author === '이음 자동 취합'
          ? '이음 자동 취합 · 확인 대기'
          : '최종 보고 저장'
        : d.scope === 'debate'
          ? '토론 진행 중'
          : !d.automatic
            ? '일반 업무'
            : !d.text
              ? '담당 결과 대기'
              : !p.compile || !p.enabled
                ? '피클 취합 대기'
                : d.eligible && p.auto_finalize
                  ? '피클 우선 · 지연 시 자동 취합'
                  : '피클 최종 보고 대기',
    generated_at: o?.generated ?? null,
    sha256: o?.checksum ?? null,
    bytes: o?.bytes ?? null,
  };
}
async function autoOverview(env, user) {
  const { owner } = user,
    db = env.DB;
  const [{ policy }, metrics, cycles, claude, dots, items] = await Promise.all([
    autoSettings(db, owner),
    autoMetrics(db, owner),
    all(
      db,
      'SELECT at,via,ready,compiled,finalized,failed,recovered FROM ieum_cycle WHERE owner=? ORDER BY id DESC LIMIT 10',
      owner,
    ),
    claudeWakeConfig(env, user, { action: 'status' }),
    liveDotsStatus(env, owner),
    all(
      db,
      `SELECT a.scope,a.id,a.title,a.status,(o.digest IS NOT NULL AND o.kind=a.kind) AS compiled,
      (a.kind='final') AS reported, o.generated
      FROM (SELECT 'job' AS scope,j.id,j.title,j.created_at AS at,
        CASE WHEN j.closed_at IS NOT NULL THEN '완료' WHEN j.final_via='이음 자동 취합' THEN '이음 자동 취합 · 확인 대기'
        WHEN j.final IS NOT NULL THEN '최종 보고 저장' WHEN ${autoReadySql()} AND (j.flow IS NULL OR (json_extract(j.flow,'$.active')='pickle' AND json_extract(j.flow,'$.blocked')=0)) THEN '피클 취합 대기' ELSE '담당 결과 대기' END AS status,
        CASE WHEN j.final IS NOT NULL THEN 'final' WHEN ${autoReadySql()} AND (j.flow IS NULL OR (json_extract(j.flow,'$.active')='pickle' AND json_extract(j.flow,'$.blocked')=0)) THEN 'draft' ELSE 'pending' END AS kind
        FROM ieum_job j WHERE j.owner=? AND (j.automatic=1 OR j.report_requested=1 OR j.final IS NOT NULL)
        UNION ALL SELECT 'debate',id,json_extract(body,'$.room.title'),updated,
        CASE status WHEN 'final' THEN '토론 보고 저장' WHEN 'report' THEN '피클 토론 보고 대기'
          WHEN 'stopped' THEN '토론 중단' WHEN 'paused' THEN '토론 일시정지' ELSE '토론 진행 중' END,
        CASE status WHEN 'final' THEN 'final' WHEN 'report' THEN 'report' ELSE 'pending' END
        FROM ieum_debate WHERE owner=?) a
      LEFT JOIN ieum_auto_output o ON o.owner=? AND o.scope=a.scope AND o.item_id=a.id
      ORDER BY a.kind IN ('draft','report') DESC,a.at DESC,a.id DESC LIMIT 60`,
      owner,
      owner,
      owner,
    ),
  ]);
  return {
    policy,
    metrics,
    cycles,
    claude,
    dots,
    items: items.map(({ compiled, reported, generated, ...item }) => ({
      ...item,
      reported: !!reported,
      compiled: !!compiled,
      documents: !!compiled && !!generated && policy.enabled && policy.documents,
      reason: compiled && generated && policy.enabled && policy.documents ? 'DOCX 생성 완료' : '',
    })),
  };
}
async function autoDownload(env, owner, d, p, format) {
  ensure(Object.hasOwn(autoFormats, format));
  ensure(
    p.enabled && p.documents && (d.kind === 'final' || p.compile) && d.text && d.text.length <= 64000,
    409,
    '문서 생성 권한과 최신 보고 내용을 확인하세요.',
  );
  if (['pptx', 'png', 'hwpx'].includes(format))
    ensure(env.IEUM_EXTENSIONS_DISABLED !== '1', 403, '확장 형식이 꺼져 있습니다.');
  ensure(env.IEUM_COMPOSE_DISABLED !== '1', 403, '문서 파일 만들기가 꺼져 있습니다.');
  const digest = await autoDigest(d);
  let bytes;
  if (format === 'docx') {
    const record = await first(
      env.DB,
      'SELECT artifact,checksum FROM ieum_auto_output WHERE owner=? AND scope=? AND item_id=? AND digest=? AND generated IS NOT NULL',
      owner,
      d.scope,
      d.id,
      digest,
    );
    if (record?.artifact) {
      bytes = Uint8Array.from(atob(record.artifact), (x) => x.charCodeAt(0));
      ensure((await autoFingerprint(bytes)) === record.checksum, 409, '보관한 파일의 검증에 실패했습니다.');
    }
  }
  if (!bytes) bytes = await autoDocument(d, format);
  const latest = await autoMaterial(env.DB, owner, d.scope, d.id);
  ensure((await autoDigest(latest)) === digest, 409, '보고가 변경됐습니다. 다시 확인하세요.');
  return new Response(bytes, {
    headers: {
      ...head,
      'Content-Type': autoFormats[format],
      'Content-Disposition':
        'attachment; filename="ieum-' + d.scope + '-' + d.id + '-' + d.kind + '.' + format + '"',
      'X-Ieum-SHA256': await autoFingerprint(bytes),
    },
  });
}
async function autoAction(env, user, a) {
  if (user.role !== 'owner' || !user.owner) throw permission();
  const db = env.DB,
    owner = user.owner;
  const fields = (...keys) => ensure(Object.keys(a).every((k) => k === 'action' || keys.includes(k)));
  if (a.action === 'overview') {
    fields();
    return autoOverview(env, user);
  }
  if (a.action === 'policy') {
    fields('policy', 'confirm');
    // 결과물 담당이나 늦은 일 챙기기, 물음 넘기기를 모르는 이전 화면에서 저장해도 지금 설정을 유지한다.
    const { job_maker, debate_maker, manage, ask_hand, crew } = (await autoSettings(db, owner)).policy;
    const policy = a.policy && typeof a.policy === 'object' && !Array.isArray(a.policy)
      ? { job_maker, debate_maker, manage, ask_hand, crew, ...a.policy } : null;
    ensure(a.confirm === true && autoPolicyValid(policy), 400, '자동화 설정을 확인하세요.');
    const settings = JSON.stringify(
      Object.fromEntries(Object.keys(autoDefaults).map((k) => [k, policy[k]])),
    );
    await run(
      db,
      `INSERT INTO ieum_policy(owner,settings,changed,revision) VALUES(?,?,?,?)
      ON CONFLICT(owner) DO UPDATE SET settings=excluded.settings,changed=excluded.changed,revision=excluded.revision
      WHERE ieum_policy.settings<>excluded.settings`,
      owner,
      settings,
      stamp(),
      random(),
    );
    return { ok: true };
  }
  if (a.action === 'claude') {
    fields('op', 'confirm', 'url', 'token');
    const { action, op, ...params } = a;
    const renewed = op === 'connect' && !!(await claudeWakeRow(db, owner));
    if (renewed) await liveSync(db, owner); // 그사이 끝난 일을 밀린 일로 세지 않는다
    const status = await claudeWakeConfig(env, user, { action: op, ...params });
    // 거절돼 밀려 있던 차례나, 열쇠를 바꾸는 동안 남아 있던 듀엣 일이 있을 때만 새 열쇠로 바로 불러 본다.
    // 이미 부른 일은 다시 부르지 않고 까닭만 돌려준다. 부르지 못해도 저장은 그대로다.
    if (op !== 'connect' || !(status.pending || (renewed && (await liveSources(db, owner, 'duet')).length))) {
      if (op === 'connect') await autorunDuetSaved(db, owner);
      return { ok: true, ...status };
    }
    const run = await autorunDuetAgain(env, owner);
    if (run?.outcome === 'skipped') await autorunDuetSaved(db, owner);
    return { ok: true, ...(await claudeWakeConfig(env, user, { action: 'status' })), run };
  }
  if (a.action === 'run') {
    fields();
    await ensureRoomRuns(db, owner);
    return runAutonomy(env, owner, 'manual');
  }
  ensure(a.action === 'detail' || a.action === 'download');
  fields('scope', 'id', ...(a.action === 'download' ? ['format'] : []));
  const d = await autoMaterial(db, owner, a.scope, a.id);
  const { policy } = await autoSettings(db, owner);
  if (a.action === 'download') return autoDownload(env, owner, d, policy, a.format);
  const info = await previewAutonomy(db, owner, d, policy);
  return {
    ...info,
    text: info.reported || (policy.enabled && policy.compile) ? d.text : '',
    log: await progressLog(db, owner, d.scope, d.id),
  };
}
async function autoCycleTool(env, user, args) {
  ensure(user.role === 'owner' && user.owner, 403);
  ensure(
    args &&
      typeof args === 'object' &&
      !Array.isArray(args) &&
      Object.keys(args).every((k) => k === 'scheduled') &&
      (args.scheduled === undefined || typeof args.scheduled === 'boolean'),
  );
  return runAutonomy(env, user.owner, args.scheduled === true ? 'scheduled' : 'manual');
}
async function autoNext(db, user, result) {
  const j = result.job;
  if (!j) return;
  await trackProgress(db, user.owner, 'job', j.id, user.role, 'accepted', checkVia(user));
  if (user.role !== 'pickle' || !j.automatic || j.final || !j.report) return;
  const { policy } = await autoSettings(db, user.owner);
  if (!policy.enabled || !policy.compile) return;
  const d = await autoMaterial(db, user.owner, 'job', j.id);
  if (d.kind === 'draft' && d.text) {
    const row = await autoOutputInfo(db, user.owner, 'job', j.id);
    result.job.compilation = { text: d.text, ready_at: row?.at || null, system_generated: true };
  }
}
async function autoCacheJob(env, owner, id) {
  const { policy: p } = await autoSettings(env.DB, owner);
  if (!p.enabled || !p.compile) return;
  const d = await autoMaterial(env.DB, owner, 'job', id);
  if (!d.text || d.kind !== 'draft') return;
  const row = await autoPersist(env.DB, owner, d);
  if (p.documents && env.IEUM_COMPOSE_DISABLED !== '1') await autoRender(env.DB, owner, d, row);
}
