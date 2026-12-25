// A job and its workflow are committed in one SQLite UPDATE. The version
// checked at commit protects against stale browser tabs, duplicate MCP calls
// and overlapping runs. Parallel jobs never acquire a workflow implicitly.
function newFlow(assigned, data, actor, now) {
  const delay = data.delay_minutes ?? 120;
  ensure(
    Number.isInteger(delay) && delay >= 5 && delay <= 10080,
    400,
    '지연 기준은 5분에서 7일 사이로 지정하세요.',
  );
  return {
    sequence: [...assigned, 'pickle'],
    active: assigned[0],
    version: 1,
    updated_at: now,
    delay_minutes: delay,
    due_at: now + delay * 60,
    // 이음이 정한 단계별 담당표와 마감. 예) team { plan:'dots', write:'duet', check:'muse' }. 없으면 칸을 만들지 않는다.
    ...(data.team ? { team: data.team } : {}),
    ...(data.deadline ? { deadline: data.deadline } : {}),
    auto_assign: data.auto_assign === true,
    attempts: 0,
    blocked: false,
    problem: null,
    feedback: null,
    retry_at: null,
    packets: {},
    archive: [],
    history: [{ action: 'created', at: now, role: actor }],
  };
}
function isLeadRole(role) {
  return role === 'owner' || role === 'pickle';
}
function visibleJob(row, role) {
  if (!row) return false;
  if (isLeadRole(role)) return true;
  if (!workers.includes(role)) return false;
  // 배정하지 않은 정리 담당은 결과가 모두 모인 뒤에만 본다(worker/deliverables.js).
  if (!JSON.parse(row.roles).includes(role)) return reportReader(row, role);
  return !row.flow || !!row[role] || JSON.parse(row.flow).active === role;
}
function flowView(row, role) {
  const f = JSON.parse(row.flow),
    primary = isLeadRole(role),
    current = f.active === role;
  const canSee = primary || current;
  const end = primary ? f.sequence.length : Math.max(0, f.sequence.indexOf(role));
  // Only the designated review packets are shared downstream. Never reuse the
  // raw results, approval log or the archived work of another assistant here.
  return {
    sequence: f.sequence,
    active: f.active,
    version: f.version,
    updated_at: f.updated_at,
    due_at: f.due_at,
    delay_minutes: f.delay_minutes,
    auto_assign: f.auto_assign,
    attempts: f.attempts,
    stalled: !!(f.active && !f.blocked && stamp() >= f.due_at),
    blocked: f.blocked,
    retry_at: f.retry_at,
    problem: canSee ? f.problem : null,
    feedback: canSee ? f.feedback : null,
    inputs: f.sequence
      .slice(0, end)
      .filter((k) => f.packets[k])
      .map((k) => ({ role: k, text: f.packets[k] })),
    archive: primary ? f.archive : f.archive.filter((item) => item.role === role),
    history: primary
      ? f.history
      : f.history.map(({ at, role, action, target }) => ({
          at,
          role,
          action,
          ...(target ? { target } : {}),
        })),
  };
}
function flowSummary(j) {
  const f = j.flow;
  return f
    ? {
        workflow: 'sequential',
        active: f.active,
        version: f.version,
        blocked: f.blocked,
        stalled: f.stalled,
        due_at: f.due_at,
        retry_at: f.retry_at,
      }
    : {};
}
function makeDigest(row, keys) {
  const flow = row.flow ? JSON.parse(row.flow) : null;
  const sections = ['#' + row.id + ' ' + row.title];
  if (row.feedback) sections.push('수정 요청 · 이전 업무 #' + row.parent_id + '\n' + row.feedback);
  if (flow) {
    sections.push(
      '순차 검토 완료 · ' +
        flow.sequence
          .slice(0, -1)
          .map((k) => roleNames[k])
          .join(' → ') +
        ' · 재작업 ' +
        (flow.returns || 0) +
        '회',
    );
  }
  sections.push(
    ...keys.map((k) => roleNames[k] + ' · ' + (row[k + '_via'] || '출처 미기록') + '\n' + row[k]),
  );
  return sections.join('\n\n');
}
function checkAgentWrite(user) {
  if (user.role === 'muse' && user.channel !== 'MCP' && user.browser_write !== 1) throw permission();
}
function nextDue(f, now) {
  f.updated_at = now;
  f.version += 1;
  f.due_at = f.active ? now + f.delay_minutes * 60 : null;
}
function clearFlowProblem(f) {
  f.blocked = false;
  f.problem = null;
  f.retry_at = null;
}
// 읽고 저장하는 사이 담당·차례가 바뀌었거나 업무가 닫혔을 때 쓰는 하나뿐인 문구
const sorryStale = '그사이 담당이나 차례가 바뀌었습니다. 다시 확인하세요.';
// also: 이 단계가 저장될 때만 함께 저장할 문장들을 만드는 함수 (조건, 값) → 문장 목록
async function commitStep(db, row, f, changes, event, receipt, also = null) {
  // 단계 번호와 함께 담당 목록도 본다. 뒤 차례 비서를 끄면 번호는 그대로여서, 번호만 보면 끈 비서가 순서에 되살아난다.
  const open = "owner=? AND id=? AND final IS NULL AND closed_at IS NULL AND roles=? AND json_extract(flow,'$.version')=?",
    seen = [row.owner, row.id, row.roles, f.version];
  nextDue(f, event.at);
  f.history = [...f.history, event].slice(-100);
  f.last_receipt = receipt;
  const fields = ['flow=?'],
    values = [JSON.stringify(f)];
  for (const [key, value] of Object.entries(changes)) {
    ensure(
      [
        'duet',
        'muse',
        'dots',
        'gemini',
        'grok',
        'final',
        'duet_via',
        'muse_via',
        'dots_via',
        'gemini_via',
        'grok_via',
        'final_via',
        'duet_file',
        'muse_file',
        'dots_file',
        'gemini_file',
        'grok_file',
        'final_file',
      ].includes(key),
      400,
    );
    fields.push(key + '=?');
    values.push(value);
  }
  const step = q(db, 'UPDATE ieum_job SET ' + fields.join(',') + ' WHERE ' + open + ' RETURNING id', ...values, ...seen);
  const saved = also ? (await db.batch([...also('EXISTS (SELECT 1 FROM ieum_job WHERE ' + open + ')', seen), step])).at(-1).results[0] : await step.first();
  if (!saved) {
    const already = await first(
      db,
      "SELECT json_extract(flow,'$.last_receipt') AS receipt FROM ieum_job WHERE owner=? AND id=?",
      row.owner,
      row.id,
    );
    ensure(already?.receipt === receipt, 409, sorryStale);
  }
  return { ok: true, id: row.id, version: f.version, active: f.active, action: event.action };
}
// A timed retry makes the same step eligible on its next authenticated poll.
// No process here starts an external AI or marks an unanswered task complete.
async function changeStep(db, user, row, data, action, systemRetry = false, fileId = null) {
  ensure(visibleJob(row, user.role), 404, '업무를 찾을 수 없습니다.');
  ensure(row.flow, 409, '순차 협업에서만 사용할 수 있습니다.');
  const f = JSON.parse(row.flow),
    t = stamp(),
    actor = user.role,
    lead = isLeadRole(actor);
  checkAgentWrite(user);
  ensure(
    Number.isSafeInteger(data.version) && data.version > 0,
    400,
    '최신 업무의 flow.version을 포함하세요.',
  );
  const receipt = await hash(
    JSON.stringify([
      actor,
      action,
      data.version,
      data.text,
      data.handoff,
      data.target,
      data.reason,
      data.reviewed,
      data.role,
      systemRetry,
      ...(fileId ? [fileId] : []),
    ]),
  );
  if (f.last_receipt === receipt)
    return { ok: true, id: row.id, version: f.version, active: f.active, action };
  ensure(f.version === data.version && f.active && !row.final, 409, sorryStale);
  const changes = {},
    event = { at: t, action, role: actor };
  if (action === 'retry') {
    ensure(lead || systemRetry, 403);
    ensure(f.blocked || t >= f.due_at, 409, '지연되거나 중단된 단계만 다시 시도할 수 있습니다.');
    if (systemRetry) {
      ensure(actor === f.active && f.retry_at && t >= f.retry_at, 409);
      event.automatic = true;
    }
    clearFlowProblem(f);
    f.attempts++;
  } else if (action === 'issue' || action === 'return') {
    ensure(lead || f.active === actor, 403, '현재 담당자만 반려하거나 중단을 알릴 수 있습니다. 최신 업무를 다시 확인하세요.');
    const reason = valid(data.reason ?? data.text, 1000, '사유(text)');
    event.reason = reason;
    if (action === 'issue') {
      ensure(!f.blocked, 409, '이미 중단된 단계입니다.');
      f.problem = reason;
      f.blocked = true;
      const wait = [300, 900][f.attempts];
      f.retry_at = wait ? t + wait : null;
    } else {
      const index = f.sequence.indexOf(data.target);
      ensure(
        index >= 0 &&
          index < f.sequence.indexOf(f.active) &&
          workers.includes(data.target) &&
          !!row[data.target],
        400,
        '이미 제출한 이전 단계만 반려할 수 있습니다.',
      );
      event.target = data.target;
      for (const key of f.sequence.slice(index, -1)) {
        if (row[key])
          f.archive.push({ role: key, text: row[key], at: t, version: f.version, via: row[key + '_via'] });
        changes[key] = null;
        changes[key + '_via'] = null;
        changes[key + '_file'] = null;
        delete f.packets[key];
      }
      f.archive = f.archive.slice(-12);
      f.returns = (f.returns || 0) + 1;
      f.feedback = reason;
      f.active = data.target;
      f.attempts = 0;
      clearFlowProblem(f);
    }
  } else {
    ensure(!f.blocked, 409, '중단된 단계입니다. 연결과 문제를 확인한 뒤 재시도하세요.');
    const value = valid(data.text, 20000, '본문(text)');
    if (action === 'final') {
      ensure(
        lead && f.active === 'pickle' && f.sequence.slice(0, -1).every((k) => !!row[k]),
        409,
        '담당별 검토가 먼저 필요합니다.',
      );
      const doc = await reportGate(db, user, row);
      changes.final = value;
      changes.final_file = fileId ?? doc;
      changes.final_via = originLabel(user);
      f.active = null;
    } else {
      const key = actor === 'owner' ? data.role : actor;
      ensure(
        action === 'submit' &&
          workers.includes(key) &&
          key === f.active &&
          !row[key] &&
          (!data.role || key === data.role),
        403,
        '현재 담당자만 결과를 제출할 수 있습니다.',
      );
      const next = f.sequence[f.sequence.indexOf(key) + 1];
      if (next !== 'pickle') {
        const packet = valid(data.handoff, 4000, '다음 담당(' + roleNames[next] + ')에게 넘길 내용(handoff)');
        if (key === 'muse')
          ensure(
            value.includes(packet),
            400,
            '검토 자료에는 뮤즈 문안의 전체 또는 일부만 담아 주세요.',
          );
        f.packets[key] = packet;
      }
      event.role = key;
      changes[key] = value;
      changes[key + '_file'] = fileId;
      changes[key + '_via'] = originLabel(user);
      f.active = next;
    }
    f.attempts = 0;
    f.feedback = null;
    clearFlowProblem(f);
  }
  // 되돌리면 올라온 콘텐츠 글도 같은 순간에 ‘다시 쓸 글’로 바꾼다.
  const content=action==='return' && await contentOfJob(db,user.owner,row.id);
  const saved=await commitStep(db,row,f,changes,event,receipt,content?(when,args)=>contentReturned(db,user.owner,row.id,when,args):null);
  if(action==='return' && row.deliverables)await reportReopen(db,user.owner,row.id);
  if(action==='return')await trackProgress(db,user.owner,'job',row.id,data.target,'returned',user.role==='owner'?'owner':checkVia(user));
  return saved;
}
async function flowAction(db, user, data) {
  ensure(Number.isSafeInteger(data.id) && data.id > 0 && ['return', 'issue', 'retry'].includes(data.action));
  const row = await first(db, 'SELECT * FROM ieum_job WHERE owner=? AND id=?', user.owner, data.id);
  return changeStep(db, user, row, data, data.action);
}
async function findNext(db, user, requestedId) {
  const { role, owner } = user;
  ensure(roles.includes(role), 403);
  const lead = role === 'pickle';
  const legacy = lead
    ? workers.map((k) => " (instr(roles,'" + k + "')=0 OR " + k + ' IS NOT NULL)').join(' AND ')
    : "instr(roles,'" + role + "')>0 AND " + role + ' IS NULL';
  const specific = requestedId !== undefined;
  if (specific) ensure(role==='dots' && Number.isSafeInteger(requestedId) && requestedId>0);
  const params = specific ? [owner,requestedId,role] : [owner,role];
  // 결과물 상태(deliverable_state)도 함께 읽어 brief에 넣습니다.
  const query = `SELECT *, ${deliverableStateSql('ieum_job')} FROM ieum_job WHERE owner=? ${specific ? 'AND id=?' : ''} AND closed_at IS NULL
   AND test_until IS NULL AND NOT EXISTS (SELECT 1 FROM ieum_job child WHERE child.owner=ieum_job.owner AND child.parent_id=ieum_job.id)
   AND ${lead ? `(automatic=1 OR report_requested=1) AND NOT EXISTS (${reportWaitSql('1', 'ieum_job')})` : 'automatic=1'} AND final IS NULL
   AND ((flow IS NULL AND (${legacy})) OR
   (flow IS NOT NULL AND json_extract(flow,'$.active')=? AND
   (json_extract(flow,'$.blocked')=0 ${specific ? '' : "OR json_extract(flow,'$.retry_at')<=?"})))
   ORDER BY EXISTS (SELECT 1 FROM ieum_attention a WHERE a.owner=ieum_job.owner
     AND a.scope='job' AND a.item_id=ieum_job.id AND a.role='${role}'
     AND a.done IS NULL AND a.urgent=1) DESC,id LIMIT 1`;
  let row = specific ? await first(db,query,...params) : await first(db, query, ...params, stamp());
  if (row?.flow) {
    const f = JSON.parse(row.flow);
    if (f.blocked) {
      try {
        await changeStep(db, user, row, { version: f.version }, 'retry', true);
      } catch (e) {
        if (!(e instanceof Issue && e.code === 409)) throw e;
      }
      row = await first(db, query, ...params, stamp());
      if (row?.flow && JSON.parse(row.flow).blocked) row = null;
    }
  }
  if (row && visibleJob(row,role) && (role!=='dots' || row.dots===null)) return { role, job: present(row, role) };
  // 새 업무가 없으면, 담당 결과가 모두 모여 결과보고 문서를 만들 차례인 업무를 준다.
  if (!lead) {
    const due = await first(db, `SELECT j.*, ${deliverableStateSql('j')} FROM ieum_job j WHERE j.owner=? ${specific ? 'AND j.id=?' : ''}
      AND (j.automatic=1 OR j.report_requested=1) AND j.test_until IS NULL AND ${threadActiveJob} AND ${reportDueSql(role)}
      ORDER BY j.id LIMIT 1`, owner, ...(specific ? [requestedId] : []));
    if (due) return { role, job: present(due, role) };
  }
  if (lead) {
    const pending = await first(
      db,
      `SELECT * FROM ieum_job WHERE owner=? AND automatic=1 AND final IS NULL AND closed_at IS NULL AND test_until IS NULL ORDER BY CASE WHEN json_extract(flow,'$.blocked')=1 THEN 0 WHEN json_extract(flow,'$.due_at')<=? THEN 1 ELSE 2 END,id ASC LIMIT 1`,
      owner,
      stamp(),
    );
    if (pending) return { role, job: null, waiting: summaryFor(present(pending, role), role) };
  }
  return { role, job: null };
}
