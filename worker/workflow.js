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
    // 이 단계를 맡은 비서와 맡은 때. 단계가 바뀌거나, 되돌리거나, 다시 열 때만 새로 적는다(재시도는 그대로).
    since: { role: assigned[0], at: now },
    // since를 적을 때의 단계 번호. 앞 버전은 이 칸을 모르고 번호만 올리므로, 다르면 since가 옛것이다(worker/manager.js).
    since_version: 1,
    delay_minutes: delay,
    due_at: now + delay * 60,
    // 이음이 정한 단계별 담당표와 마감. 예) team { plan:'dots', write:'duet', check:'muse' }. 없으면 칸을 만들지 않는다.
    ...(data.team ? { team: data.team } : {}),
    ...(data.deadline ? { deadline: data.deadline } : {}),
    // 콘텐츠의 수준 기준(worker/content-level.js)과, 글 뒤에 남은 그림 단계 수
    ...(data.std ? { std: data.std } : {}),
    ...(data.tail ? { tail: data.tail } : {}),
    // 여럿이 나눠 하기(worker/share.js)
    ...(data.share ? { share: data.share } : {}),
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
// 되돌리기는 같은 담당이 같은 앞 담당에게 두 번까지(콘텐츠는 따로 정한다: worker/content-stages.js). 사용자는 제한이 없다.
// 예) 닷츠 → 제미나이 두 번 → 세 번째는 거절하고, 지금 자료로 판정해 내라고 알려 준다. 횟수는 flow.history로 세므로 진행 중이던 업무도 함께 센다.
// 사용자가 되돌려 새로 시작시키면 그 뒤부터 다시 센다.
const flowBackMax = 2;
const flowHeldText = '발췌 기준 대조 완료(외부 원문 독립 확인 보류)';
const flowHeldMark = '외부 원문 확인 보류';
const flowBackRule = (role) => (role === 'pickle' ? '더 되돌려야 하면 사용자에게 물어보세요.' : '지금 있는 자료로 판정해 결과를 제출하세요.') +
  ' 이음 안에서 확인할 수 없는 것은 ‘' + flowHeldText + '’라고 적으세요.';
const flowFresh = (history = []) => history.slice(history.findLastIndex((e) => e.action === 'return' && e.role === 'owner') + 1);
const flowBacks = (history, from, target) => flowFresh(history).filter((e) => e.action === 'return' && e.role === from && e.target === target);
// 두 번 넘게 되돌려졌는데 되돌린 담당이 아직 결과를 내지 않은 것 가운데 마지막 것. first는 두 번째로 되돌린 때(알림을 한 번만 보내는 열쇠)
// 예) { from: 'dots', target: 'gemini', count: 2, reason: '원문을 확인할 수 없음', at, first }
function flowReturned(row, history) {
  const crew = JSON.parse(row.roles), pairs = new Map();
  for (const e of flowFresh(history)) if (e.action === 'return' && ['pickle', ...workers].includes(e.role)) {
    const key = e.role + '>' + e.target, p = pairs.get(key), count = (p?.count || 0) + 1;
    pairs.set(key, { from: e.role, target: e.target, count, reason: e.reason ?? null, at: e.at, first: count === flowBackMax ? e.at : p?.first });
  }
  return [...pairs.values()].filter((p) => p.count >= flowBackMax && (p.from === 'pickle' ? !row.final : crew.includes(p.from) && !row[p.from]))
    .sort((a, b) => b.at - a.at)[0] ?? null;
}
const flowReturnedView = ({ first: _, ...p }) => p;
// 피클의 통합 조회에 넣는 두 번 되돌려진 업무(worker/automation.js)
const flowReturnedList = async (db, owner, ids) => (await all(db, 'SELECT * FROM ieum_job WHERE owner=? AND id IN (SELECT value FROM json_each(?)) ORDER BY id', owner, JSON.stringify(ids)))
  .flatMap((row) => { const p = row.flow && flowReturned(row, JSON.parse(row.flow).history); return p ? [{ id: row.id, title: row.title, ...flowReturnedView(p) }] : []; });
// 원문을 직접 확인하지 못하고 발췌로만 대조한 결과를 낸 담당. 받아 주되 확인된 것처럼 보이지 않게 표시한다.
// 적는 말이 조금 달라도 알아본다. 예) ‘**발췌 기준** 대조 완료’, ‘발췌본 기준으로 대조를 완료’, ‘외부 원문 확인은 보류’
// ‘발췌 기준 대조 완료가 아닙니다’는 원문을 확인했다고 함께 적었을 때만 뺀다. 헷갈리면 보류로 본다.
function flowHeldIn(text) {
  const plain = String(text || '').replace(/[*_`~]/g, ''), done = '발췌(?:본|문)?\\s*기준\\s*(?:으로\\s*)?대조\\s*(?:를\\s*)?완료';
  const said = /원문[^.\n]{0,30}확인(?:했|하였|함)/.test(plain) ? plain.replace(RegExp(done + '\\s*(?:가|는)?\\s*아(?:니|닙|님|닌)', 'g'), '') : plain;
  return RegExp(done + '|외부\\s*원문\\s*(?:(?:독립|직접)\\s*)?확인\\s*(?:은|을|이)?\\s*보류').test(said);
}
const flowHeld = (row, keys = JSON.parse(row.roles)) => keys.filter((k) => flowHeldIn(row[k]));
const flowHeldNote = (held) => flowHeldMark + ' · ' + held.map((k) => roleNames[k]).join('·') + ': 원문을 직접 확인하지 못하고 발췌로 대조한 결과입니다.';
// 정리한 문서에 넣을 글. 보류라고 스스로 적지 않았으면 맨 앞에 붙인다. 예) ‘외부 원문까지 모두 확인했습니다’라고 틀리게 적은 보고
const flowHeldDoc = (row, text) => {
  const held = flowHeld(row);
  return held.length && !RegExp(flowHeldMark + '(?!\\s*(?:는|가|은)?\\s*(?:없|않|아니|아님|해제|하지))').test(text) ? flowHeldNote(held) + '\n\n' + text : text;
};
function isLeadRole(role) {
  return role === 'owner' || role === 'pickle';
}
function visibleJob(row, role) {
  if (!row) return false;
  if (isLeadRole(role)) return true;
  if (!workers.includes(role)) return false;
  // 콘텐츠 사진을 그리거나 보는 비서는 차례와 상관없이 연다(worker/content-stages.js).
  if (contentHelper(row, role)) return true;
  // 나눈 몫을 맡은 비서(worker/share.js)
  if (shareSeat(row, role)) return true;
  // 배정하지 않은 정리 담당은 결과가 모두 모인 뒤에만 본다(worker/deliverables.js).
  if (!JSON.parse(row.roles).includes(role)) return reportReader(row, role);
  return !row.flow || !!row[role] || JSON.parse(row.flow).active === role;
}
function flowView(row, role) {
  const f = JSON.parse(row.flow),
    primary = isLeadRole(role),
    current = f.active === role;
  const canSee = primary || current;
  // 몫을 나눠 하는 중은 사람과 피클에게 ‘멈춤’으로 보이지 않게 한다(worker/share.js)
  const going = primary && shareGoing(f);
  const end = primary ? f.sequence.length : Math.max(0, f.sequence.indexOf(role));
  const staged = contentStaged(f);
  // Only the designated review packets are shared downstream. Never reuse the
  // raw results, approval log or the archived work of another assistant here.
  return {
    sequence: f.sequence,
    active: f.active,
    ...(staged && workers.includes(role) && f.sequence.includes(role) ? { stage: contentStageOf(f, role) } : {}),
    ...(staged && f.std?.news ? { news: true } : {}), // 원문을 열어 확인해야 하는 글(worker/dots-cloud.js)
    version: f.version,
    updated_at: f.updated_at,
    due_at: f.due_at,
    delay_minutes: f.delay_minutes,
    auto_assign: f.auto_assign,
    attempts: f.attempts,
    stalled: !!(f.active && !f.blocked && stamp() >= f.due_at),
    blocked: f.blocked && !going,
    ...(going ? { sharing: true } : {}),
    retry_at: f.retry_at,
    ...(f.share && canSee ? { share: shareView(f.share) } : {}),
    // 지시를 다듬는 중(worker/refine.js). then: 지시서가 나오면 할 비서들. 아직 정하지 않았으면 빈 목록
    ...(f.refine && canSee ? { refine: { until: f.refine.until, then: f.refine.next?.flow?.sequence.slice(0, -1) ?? f.refine.next?.roles ?? (f.refine.plan.locked ? f.refine.plan.roles : []) } } : {}),
    problem: canSee && !going ? f.problem : null,
    feedback: canSee ? f.feedback : null,
    // 콘텐츠의 검수에게는 올릴 글을 맨 앞에 둔다. 자료가 길어 뒤가 잘려도 글은 남는다(worker/content-stages.js).
    inputs: staged ? contentInputs(f, end) : f.sequence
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
  const held = flowHeld(row, keys);
  if (held.length) sections.push(flowHeldNote(held) + ' 확인된 것으로 적지 마세요.');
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
    ...keys.map((k) => roleNames[k] + ' · ' + (row[k + '_via'] || '출처 미기록') + (held.includes(k) ? ' · ' + flowHeldMark : '') + '\n' + row[k]),
  );
  return sections.join('\n\n');
}
function checkAgentWrite(user) {
  if (user.role === 'muse' && user.channel !== 'MCP' && user.browser_write !== 1) throw permission();
}
// step이 0이면 단계 번호를 그대로 둔다(뒤 차례만 바뀐 때).
function nextDue(f, now, step = 1) {
  // 앞 버전이 번호를 올려 둔 업무는 그때부터 센다.
  if (f.since_version !== undefined && f.since_version !== f.version) f.since = { role: f.active, at: f.updated_at };
  f.updated_at = now;
  f.version += step;
  f.since_version = f.version;
  f.due_at = f.active ? now + f.delay_minutes * 60 : null;
}
// 차례를 넘긴다. 늦은 시간은 여기서 적은 때부터 센다(worker/manager.js).
function turnTo(f, role, now) {
  f.active = role;
  f.since = { role, at: now };
  f.since_version = f.version;
}
// 받아 간 단계 번호가 지금 것인가. 넘겼다가 되돌린 단계는 원래 비서가 처음 받아 간 번호도 받는다(worker/manager.js manageUndo).
const flowSame = (f, role, version) => f.version === version ||
  (f.again?.role === role && f.active === role && f.again.now === f.version && f.again.was.includes(version));
function clearFlowProblem(f) {
  f.blocked = false;
  f.problem = null;
  f.retry_at = null;
}
// 읽고 저장하는 사이 담당·차례가 바뀌었거나 업무가 닫혔을 때 쓰는 하나뿐인 문구
const sorryStale = '그사이 담당이나 차례가 바뀌었습니다. 다시 확인하세요.';
// also: 이 단계가 저장될 때만 함께 저장할 문장들을 만드는 함수 (조건, 값) → 문장 목록
// 결과물 목록(deliverables)을 바꾸면 그 상태 줄도 같은 묶음에서 만든다. 그사이 목록이 바뀌었으면 저장하지 않고 다시 읽는다.
async function commitStep(db, row, f, changes, event, receipt, also = null) {
  // 단계 번호와 함께 담당 목록도 본다. 뒤 차례 비서를 끄면 번호는 그대로여서, 번호만 보면 끈 비서가 순서에 되살아난다.
  const listed = 'deliverables' in changes;
  const open = "owner=? AND id=? AND final IS NULL AND closed_at IS NULL AND roles=? AND json_extract(flow,'$.version')=?" + (listed ? ' AND deliverables=?' : ''),
    seen = [row.owner, row.id, row.roles, f.version, ...(listed ? [row.deliverables] : [])];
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
        'deliverables',
      ].includes(key),
      400,
    );
    fields.push(key + '=?');
    values.push(value);
  }
  const step = q(db, 'UPDATE ieum_job SET ' + fields.join(',') + ' WHERE ' + open + ' RETURNING id', ...values, ...seen);
  const before = also ? also('EXISTS (SELECT 1 FROM ieum_job WHERE ' + open + ')', seen) : [];
  const saved = before.length || listed ? (await db.batch([...before, step, ...(listed ? [deliverableRows(db, row.owner, 'id', row.id)] : [])]))[before.length].results[0] : await step.first();
  if (!saved) {
    const now = await first(db, 'SELECT roles,flow,final,closed_at,deliverables FROM ieum_job WHERE owner=? AND id=?', row.owner, row.id), flow = now?.flow ? JSON.parse(now.flow) : null;
    // moved: 이 단계는 그대로인데 뒤 차례의 담당만 바뀌었다. changeStep이 다시 읽어 저장한다.
    if (flow?.last_receipt !== receipt) throw Object.assign(new Issue(409, sorryStale),
      { moved: !!flow && (now.roles !== row.roles || (listed && now.deliverables !== row.deliverables)) && flow.version === seen[3] && now.final === null && now.closed_at === null });
  }
  return { ok: true, id: row.id, version: f.version, active: f.active, action: event.action };
}
// A timed retry makes the same step eligible on its next authenticated poll.
// No process here starts an external AI or marks an unanswered task complete.
async function changeStep(db, user, row, ...more) {
  for (let tries = 3; ; tries--) {
    try {
      return await takeStep(db, user, row, ...more);
    } catch (e) {
      if (!e?.moved || tries < 2) throw e;
      row = await first(db, 'SELECT * FROM ieum_job WHERE owner=? AND id=?', user.owner, row.id);
    }
  }
}
const contentAgainText = (why) => '아직 받지 않았습니다. ' + why + ' 고쳐서 한 번 더 제출하세요. 업무를 다시 열어 새 번호(flow.version)를 확인하세요.';
async function takeStep(db, user, row, data, action, systemRetry = false, fileId = null) {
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
  // 돌려받은 답을 똑같이 다시 보냈으면 까닭도 다시 알린다.
  const sent = f.history?.at(-1);
  if (f.last_receipt === receipt && f.std && sent?.action === 'return' && sent.role === 'system' && sent.target === actor)
    return { ok: true, id: row.id, version: f.version, active: f.active, action, again: true, message: contentAgainText(sent.reason) };
  if (f.last_receipt === receipt)
    return { ok: true, id: row.id, version: f.version, active: f.active, action, ...(sent?.action === 'refined' ? { refined: true } : {}) };
  if (f.refine && !row.final) return refineStep(db, user, row, f, data, action, receipt);
  // 콘텐츠: 제 차례가 끝난 뒤에 온 반대도 버리지 않는다. 저절로 한 예약을 풀고 나에게 알린다(worker/content-stages.js).
  const late = contentStaged(f) || row.final ? await contentObject(db, user, row, f, data, action) : null;
  if (late) return late;
  ensure(flowSame(f, actor, data.version) && f.active && !row.final, 409, sorryStale);
  const staged = contentStaged(f), fresh = staged && contentNew(f);
  // 새 판의 검수가 한 번 더 되돌리려 하면 그 말을 남기고 이어 간다. 글은 검수가 직접 고친다(worker/content-flow.js).
  if (fresh && action === 'return' && actor === f.team.check && f.active === actor && contentBackFull(f, actor)) { action = 'submit'; data = { ...data, text: data.reason ?? data.text }; }
  const mine = staged && action === 'submit' && actor === f.team.check && f.active === actor, check = mine && !fresh ? contentCheckRead(data.text) : null, polish = mine && fresh && actor !== f.team.write ? contentPolishRead(data.text) : null;
  // fit: 다시 낸 기획에 맞춘 사진 칸(contentCutsSpec) · again: 기준에 안 맞아 같은 비서에게 다시 맡기는 까닭(worker/content-level.js)
  let told = null, limit = null, fit = null, again = null, redraft = false, polished = null;
  // 내가 손댄 글은 비서가 되돌리지 못한다. 예) 사용자가 12시로 승인한 글을 피클이 되돌림 → 거절
  const kept = staged && actor !== 'owner' && (action === 'return' || check?.fix || polish?.redo) && JSON.parse((await contentOfJob(db, user.owner, row.id))?.body ?? '{}').mine;
  ensure(!kept || action !== 'return', 409, '사용자가 직접 고치거나 승인한 글입니다. 고칠 점은 사용자에게 알리세요.');
  if (staged && action === 'return' && !(actor === 'owner')) limit = contentBackFull(f, actor);
  // 되돌릴 만큼 되돌린 글은 다시 쓰게 하지 않고 내가 정한다.
  if (limit) ensure(actor === 'pickle', 409, '이미 한 번 되돌렸습니다. ' + (actor === f.team.check ? '검수 결과를 제출하세요. 남은 고칠 점은 사용자가 정합니다.' : '지금 있는 기획으로 이어서 하세요.'));
  if (limit) return contentAskMe(db, row, f, valid(data.reason ?? data.text, 1000, '사유(text)'), action);
  if ((check?.fix || polish?.redo) && !kept && !contentBackFull(f, actor) && f.sequence.indexOf(f.team.write) < f.sequence.indexOf(actor) && row[f.team.write]) {
    // 검수가 ‘고칠 것’이면 글 담당에게 바로 돌려보낸다. 검수 글은 고칠 점으로 함께 간다.
    const text = valid(data.text, 20000, '본문(text)');
    data = { ...data, target: f.team.write, reason: [...text].slice(0, 1000).join('') };
    action = 'return';
    f.archive.push({ role: actor, text, at: t, version: f.version, via: originLabel(user) });
    told = '고칠 것을 ' + roleNames[f.team.write] + '에게 돌려보냈습니다. 고친 글이 오면 다시 부릅니다.';
  }
  const changes = {},
    event = { at: t, action, role: actor };
  if (staged && action === 'return' && actor !== 'owner') f.back = { ...f.back, [contentBackWho(f, actor)]: (f.back?.[contentBackWho(f, actor)] || 0) + 1 };
  if (action === 'retry') {
    ensure(lead || systemRetry, 403);
    // 콘텐츠를 확인하다 알린 문제는 내가 풀 때까지 막는다. 다시 조회하는 것만으로 사라지면 그 글이 저절로 올라간다.
    ensure(!staged || !f.blocked || f.active !== 'pickle' || actor === 'owner', 409, '콘텐츠의 문제는 사용자가 풉니다. 사용자의 답을 기다리세요.');
    ensure(f.blocked || t >= f.due_at, 409, '지연되거나 중단된 단계만 다시 시도할 수 있습니다.');
    if (systemRetry) {
      ensure(actor === f.active && f.retry_at && t >= f.retry_at, 409);
      event.automatic = true;
    }
    // 몫이 도는 중이면 남은 몫을 빼고 지금까지 모인 것으로 합치게 한다(worker/share.js)
    if (shareGoing(f)) shareClose(f, t);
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
      f.retry_at = wait && !(staged && f.active === 'pickle') ? t + wait : null;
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
      ensure(staged || actor === 'owner' || flowBacks(f.history, actor, data.target).length < flowBackMax, 409,
        roleNames[data.target] + '에게 이미 두 번 되돌렸습니다. ' + flowBackRule(actor));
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
      turnTo(f, data.target, t);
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
      const next = f.sequence[f.sequence.indexOf(key) + 1], writes = staged && key === f.team.write;
      if (staged && f.std) again = (fresh ? contentFlowTake : contentLevelTake)(f, key, { text: writes ? await contentPacket(db, row, f, key, value) : value, handoff: data.handoff, photo: !!contentPhoto(row), source: [row.feedback, row.source].filter(Boolean).join('\n'), told: !!check && !!JSON.parse((await contentOfJob(db, user.owner, row.id))?.body ?? '{}').told, now: t });
      if (again) {
        // 처음 어긋난 제출은 저장하지 않고, 까닭을 알려 같은 비서가 한 번 다시 낸다. 소식을 다시 고르면 올린 글도 다시 쓴다.
        f.archive = [...f.archive, { role: key, text: value, at: t, version: f.version, via: originLabel(user) }].slice(-12);
        redraft = writes && (!!f.news?.why || (contentTrio(f) && !!f.miss));
        turnTo(f, key, t);
        Object.assign(event, { action: 'return', role: 'system', target: key, reason: again });
      } else {
      if (staged && f.std && !contentTrio(f) && writes && f.team.plan === key && typeof data.handoff === 'string' && data.handoff.trim()) f.plan = [...data.handoff].slice(0, 8000).join('');
      if (next !== 'pickle') {
        const packet = staged ? await contentPacket(db, row, f, key, value, data.handoff)
          : valid(data.handoff, 4000, '다음 담당(' + roleNames[next] + ')에게 넘길 내용(handoff)');
        if (key === 'muse' && !staged)
          ensure(
            value.includes(packet),
            400,
            '검토 자료에는 뮤즈 문안의 전체 또는 일부만 담아 주세요.',
          );
        f.packets[key] = packet;
      }
      // 기획이 나오면 그 순간부터 사진을 부탁한다.
      if (staged && !f.std && key === f.team.plan && contentPhoto(row)) {
        f.photo_at ??= t;
        // 기획에 적힌 사진 줄만큼 사진 칸을 만든다. 글까지 함께 맡았으면 낸 글이 올릴 글이라 읽지 않는다.
        const cuts = key !== f.team.write && (contentCutsRead(value) ?? contentCutsRead(data.handoff));
        if (cuts) {
          fit = contentCutsSpec(JSON.parse(row.deliverables), cuts, await all(db, 'SELECT position,status,file_id FROM ieum_deliverable WHERE owner=? AND job_id=?', row.owner, row.id));
          changes.deliverables = JSON.stringify(fit.spec);
        }
      }
      if (polish) polished = await contentPolishStep(db, row, f, polish, t);
      event.role = key;
      changes[key] = value;
      changes[key + '_file'] = fileId;
      changes[key + '_via'] = originLabel(user);
      turnTo(f, next, t);
      }
    }
    f.attempts = 0;
    f.feedback = again;
    clearFlowProblem(f);
  }
  // 되돌리면 올라온 콘텐츠 글도 같은 순간에 ‘다시 쓸 글’로 바꾼다.
  // 새 방식에서는 다시 검수, 피클과 내가 알린 문제, 두 번째 ‘고칠 것’도 글의 예약과 한 번에 저장한다(worker/content-stages.js contentStepSql).
  const content=(action==='return' || (staged && ((lead && ['issue','retry'].includes(action)) || check?.fix))) && await contentOfJob(db,user.owner,row.id);
  const saved=await commitStep(db,row,f,changes,event,receipt,content||fit||redraft||polished?(when,args)=>[...(polished?polished(when,args):[]),...(content?contentStepSql(db,user,row,f,{action,target:data.target,fix:check?.fix?data.text:null,body:JSON.parse(content.body)},when,args):[]),...(fit?contentCutsSql(db,row.owner,row.id,fit,when,args):[]),...(redraft?contentReturned(db,row.owner,row.id,when,args):[])]:null);
  if(action==='return' && row.deliverables)await reportReopen(db,user.owner,row.id);
  if(action==='return')await trackProgress(db,user.owner,'job',row.id,data.target,'returned',user.role==='owner'?'owner':checkVia(user));
  if(again){
    await trackProgress(db,user.owner,'job',row.id,event.target,'returned','system');
    return {...saved,again:true,message:contentAgainText(again)};
  }
  // 검수가 끝나 글이 확정됐으면 그 글로 그림 지시문을 만들고, 그때부터 그릴 비서를 부른다.
  if(staged && f.std && f.active==='pickle')await contentSafe(()=>contentLock(db,row.owner,row.id),null);
  // 세 단계에서는 글을 낸 비서가 쉬지 않고 이어서 그림까지 만든다. 그 비서의 그림 지시문을 답에 함께 준다.
  const draw=contentTrio(f) && action==='submit' && actor===f.team.write && f.active==='pickle' ? await contentSafe(()=>contentDrawNext(db,row.owner,row.id,actor),null) : null;
  if(draw)return {...saved,...draw};
  // 새 판에서 비서가 못 한다고 알리면 기다리지 않고 다른 비서에게 넘긴다. 맡을 비서가 없으면 그대로 두었다가 다시 해 본다.
  if(fresh && action==='issue' && workers.includes(actor) && f.active===actor){
    const went=await contentSafe(()=>manageAway(db,user.owner,row.id,actor,null,'비서가 못 한다고 알림'),null);
    if(went)return {...saved,version:went.version,active:went.active,message:'알려 줘서 고맙습니다. '+(went.to?roleNames[went.to]+'에게 넘겼습니다.':'다음 단계로 넘어갔습니다.')};
  }
  // 되돌려 받을 비서가 꺼져 있으면 기다리지 않고 바로 다른 비서에게 넘긴다(worker/manager.js).
  const passed=action==='return'?await manageReturned(db,user.owner,row.id,data.target):null;
  if(passed)return {...saved,version:passed.version,active:passed.active,message:passed.message};
  return told?{...saved,message:told}:saved;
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
