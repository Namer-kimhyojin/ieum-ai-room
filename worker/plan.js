// 피클 배정. 소유자가 업무를 피클에게 맡기면 배정 요청으로 보관하고, 피클이 사용자 요청 사항을
// 먼저 반영해 담당·진행 방식·역할별 지시를 정한 뒤 등록합니다. 소유자가 고정한 담당과 진행 방식은
// 서버가 지키며, 피클은 고정되지 않은 항목만 정합니다.
const planTaskLimit = 600;
const planDirectiveLimit = 2000;

function planDirective(v) {
  if (v === undefined || v === null || v === '') return null;
  ensure(typeof v === 'string' && v.trim().length <= planDirectiveLimit, 400, '요청 사항은 2,000자 이내로 적어 주세요.');
  return v.trim() || null;
}
// tasks: 선택한 담당에게만 · 역할별로 글 한 줄 또는 질문표 항목
// 예: { duet: "일정표 위주로" } 또는 { dots: { question: "Q1~Q3 수치가 맞나?", deliverable: "판정표", after: ["duet"] } }
function planTasks(v, selected) {
  if (v === undefined || v === null) return null;
  ensure(v && typeof v === 'object' && !Array.isArray(v), 400, '역할별 지시를 확인하세요.');
  const out = {};
  for (const [k, t] of Object.entries(v)) {
    ensure(selected.includes(k), 400, '선택한 담당에게만 지시를 줄 수 있습니다.');
    if (typeof t === 'string') {
      ensure(t.trim() && t.trim().length <= planTaskLimit, 400, '역할별 지시는 1~600자로 적어 주세요.');
      out[k] = t.trim();
      continue;
    }
    const bad = meceTaskError(t, k, selected);
    ensure(!bad, 400, bad);
    out[k] = Object.fromEntries(
      Object.entries(t)
        .filter(([, x]) => (Array.isArray(x) ? x.length : typeof x === 'string' && x.trim()))
        .map(([f, x]) => [f, Array.isArray(x) ? x : x.trim()]),
    );
  }
  ensure(!meceCycle(out), 400, '선행(after) 관계가 서로를 기다립니다. 순서를 다시 정하세요.');
  return Object.keys(out).length ? out : null;
}
// 담당별 요청문 틀(피클이 tasks를 쓸 때 따름). 예시는 역량표의 요청문 한 줄입니다.
const planRequestTemplate = '[결과물]·[목적·대상]·[형식·분량]·[파일 형식·파일명]·[품질 기준]·[전달 방법]·[못 할 때 대체]';
// 예) 결과 문서 정리는 사용자가 듀엣에게 맡겼습니다(html). …
const planReportRule = (report) => '결과 문서 정리는 사용자가 ' +
  (report.role === 'agent' ? '배정한 비서 중 자동 추천으로 정했습니다' : roleNames[report.role] + '에게 맡겼습니다') + '(' + report.format +
  '). 그대로 적용되니 바꾸지 말고, 정리만 맡은 비서는 roles에 넣지 마세요.';
// connected: 연결된 역할(deliverableReach). 결과물마다 추천 담당·대체 여부·요청문을 함께 보냅니다.
function planView(r, connected = null, content = null) {
  const candidates = JSON.parse(r.roles);
  const allowed = deliverableHands(candidates, connected);
  const fixed = r.deliverables ? JSON.parse(r.deliverables) : [];
  // 사용자가 결과물을 고르지 않았으면 제목·원문·요청 사항에서 찾은 단서로 제안합니다(피클이 확인).
  const hinted = fixed.length ? [] : ieumDeliverableHints(r.title, [r.directive || '', r.source].join(' '))
    .map((kind) => ({ kind, format: CAPABILITIES.kinds[kind].formats[0], options: {} }));
  const advise = (item, locked) => {
    const pick = capabilityPick(item.kind, { allowed, connected, fixed: item.role || null });
    return { ...item, locked, suggested_role: pick?.role ?? null, fallback: !!pick?.fallback, reason: pick?.reason ?? '',
      request: capabilityAsk(item) };
  };
  return {
    id: r.id,
    request_id: r.request_id,
    title: r.title,
    source: r.source,
    directive: r.directive,
    roles: candidates,
    roles_locked: !!r.roles_locked,
    workflow: r.workflow || null,
    delay_minutes: r.delay_minutes ?? null,
    order: r.flow_order ? JSON.parse(r.flow_order) : null,
    dispatch: !!r.dispatch,
    ...(content ? { content: true } : {}),
    report: r.report ? JSON.parse(r.report) : null,
    created_at: r.created_at,
    job_id: r.job_id ?? null,
    status: r.cancelled_at ? 'cancelled' : r.job_id ? 'assigned' : 'pending',
    rules: [
      ...(content ? [content.v === 2 ? contentStageRule : contentPlanRule] : []),
      '사용자 요청 사항(directive)을 가장 먼저 반영하세요.',
      r.roles_locked ? '담당은 사용자가 고정했습니다. roles를 그대로 사용하세요.' : '담당은 후보(roles) 안에서 업무에 맞게 고르세요.',
      r.workflow ? '진행 방식은 사용자가 ' + (r.workflow === 'sequential' ? '순차' : '병렬') + '로 정했습니다.' : '진행 방식(parallel·sequential)은 피클이 정하세요.',
      r.flow_order ? '순차 순서는 사용자가 ' + JSON.parse(r.flow_order).join(' → ') + '로 정했습니다. 고른 담당에 맞춰 이 순서를 유지하세요.'
        : '순차라면 order로 처리 순서를 정하세요. 예) 사실 확인이 먼저 필요하면 닷츠 → 뮤즈 → 듀엣.',
      '각 담당의 특성에 맞춰 tasks에 역할별 지시를 적으세요. ' + capabilityFocus() + '.',
      fixed.length
        ? '결과물은 사용자가 정했습니다. 종류·형식·정한 옵션·정한 담당은 그대로 두고 빈 옵션과 담당만 정하세요.' +
          (fixed.some((d) => d.role && d.role !== 'pickle')
            ? ' 사용자가 정한 결과물 담당(' + [...new Set(fixed.filter((d) => d.role && d.role !== 'pickle').map((d) => d.role))].join('·') + ')은 roles에 꼭 넣으세요.'
            : '')
        :'결과물(deliverables)이 필요하면 suggested_deliverables를 참고해 ieum_create에 넣으세요. 필요 없으면 빼세요.',
      ...(r.report ? [planReportRule(JSON.parse(r.report))] : []),
      '결과물 담당은 역량표 1순위, 연결 안 된 비서는 2순위로 정하세요. 둘 다 없으면 대체 결과로 받으세요.' + (content?.v === 2 ? '' : ' 예) 이미지 → 생성 프롬프트 3안.') + ' 피클은 연결된 담당이 있으면 결과물을 맡지 않습니다.',
      '담당별 요청문 틀: ' + planRequestTemplate + '. 세부 사양은 deliverables에 두고 tasks는 600자 안에서 핵심만 쓰세요.',
      '외부 검색은 조사(research) 결과물을 맡은 담당에게만 허용하고 출처 URL·확인일을 요구하세요. 다른 담당과 피클은 검색하지 않고 출처만 확인합니다. 콘텐츠의 기획과 검수를 맡은 담당은 예외로, 공개된 웹에서 원문을 열고 주소를 적습니다. 발송·게시·결제는 금지입니다.',
    ],
    // 콘텐츠 사진은 이음이 담당을 정하므로 추천을 붙이지 않는다.
    deliverables: fixed.map((item) => (content?.v === 2 && item.kind === 'image' ? { ...item, locked: true, request: capabilityAsk({ ...item, photo: true }) } : advise(item, true))),
    ...(hinted.length ? { suggested_deliverables: hinted.map((item) => advise(item, false)) } : {}),
    request_template: planRequestTemplate,
  };
}
// 피클이 읽는 배정 요청 목록. 연결 상태는 한 번만 읽습니다.
async function planViews(db, owner, rows) {
  const connected = rows.length ? await deliverableReach(db, owner) : null;
  const contents = await contentRequests(db, owner, rows.map((r) => r.request_id));
  return rows.map((r) => planView(r, connected, contents.get(r.request_id) ?? null));
}
async function pendingPlans(db, owner) {
  const rows = await all(db, 'SELECT * FROM ieum_plan_request WHERE owner=? AND job_id IS NULL AND cancelled_at IS NULL ORDER BY id', owner);
  // 새 판의 콘텐츠는 이음이 바로 나눈다(worker/manager.js manageAssign). 30분이 지나도 못 나눈 것만 피클에게 보인다.
  const own = !rows.length ? [] : await contentSafe(() => all(db, "SELECT request_id FROM ieum_content WHERE owner=? AND job_id IS NULL AND cancelled_at IS NULL AND json_extract(body,'$.std.ed')>=2 AND created_at>?", owner, stamp() - 1800), []);
  return rows.filter((r) => !own.some((c) => c.request_id === r.request_id));
}
async function planAction(db, user, data) {
  const { owner, role } = user;
  const action = data?.action || 'list';
  if (action === 'list') {
    ensure(['owner', 'pickle'].includes(role), 403);
    const rows = role === 'owner'
      ? await all(db, 'SELECT * FROM ieum_plan_request WHERE owner=? ORDER BY id DESC LIMIT 30', owner)
      : await pendingPlans(db, owner);
    return {
      plans: await planViews(db, owner, rows),
      ...(role === 'pickle' ? { capabilities: capabilitySummary() } : {}),
    };
  }
  if (action === 'cancel') {
    if (role !== 'owner') throw permission();
    ensure(Number.isSafeInteger(data.id) && data.id > 0, 400);
    await run(db, 'UPDATE ieum_plan_request SET cancelled_at=? WHERE owner=? AND id=? AND job_id IS NULL AND cancelled_at IS NULL', stamp(), owner, data.id);
    return { ok: true };
  }
  ensure(action === 'create', 400);
  if (role !== 'owner') throw permission();
  const req = valid(data.request_id, 128, '요청 번호(request_id)'), title = valid(data.title, 160, '제목(title)'), source = valid(data.source, 20000, '원문(source)');
  const roles = data.roles;
  ensure(Array.isArray(roles) && roles.length >= 1 && roles.length <= workers.length && new Set(roles).size === roles.length && roles.every((r) => workers.includes(r)), 400, '후보 담당을 선택하세요.');
  ensure(typeof data.roles_locked === 'boolean' || data.roles_locked === undefined, 400);
  await ensureRolesOn(db, owner, roles);
  ensure(data.workflow == null || ['parallel', 'sequential'].includes(data.workflow), 400);
  const delay = data.delay_minutes ?? null;
  ensure(delay === null || (Number.isInteger(delay) && delay >= 5 && delay <= 10080), 400);
  ensure(data.dispatch === undefined || typeof data.dispatch === 'boolean', 400);
  const directive = planDirective(data.directive);
  // 소유자가 고른 결과물(선택). 담당을 정했으면 후보 담당이나 피클이어야 합니다.
  const deliverables = deliverableSpec(data.deliverables);
  ensure(deliverables.every((d) => !d.role || d.role === 'pickle' || roles.includes(d.role)), 400, '결과물 담당은 후보 담당이나 피클로 정하세요.');
  const order = data.order ?? null;
  ensure(order === null || (data.workflow !== 'parallel' && Array.isArray(order) && order.length === roles.length &&
    new Set(order).size === order.length && order.every((r) => roles.includes(r))), 400, '처리 순서에 후보 담당을 한 번씩 넣어 주세요.');
  ensure(data.refine === undefined || typeof data.refine === 'boolean', 400, '지시 다듬기(refine)는 true나 false로 정하세요.');
  const fixedJson = deliverables.length ? JSON.stringify(deliverables) : null;
  const report = await reportChoice(db, owner, data.report);
  ensure(!report || !deliverables.some((d) => d.kind === 'doc'), 400, '결과 문서와 보고서 결과물은 하나만 고르세요.');
  // 지시 다듬기(worker/refine.js): 지금 부를 수 있는 비서가 있으면 메인이 나누기를 기다리지 않고, 그 비서가 지시서를 쓰며 담당까지 정한다
  const refined = data.refine && !deliverables.length && !order && data.workflow !== 'sequential' && data.dispatch !== false
    ? await refinePlan(db, user, { request_id: req, title, source, directive, roles: workers.filter((r) => roles.includes(r)), locked: !!data.roles_locked, report, delay, dispatch: true }) : null;
  if (refined) return refined;
  await run(db, `INSERT INTO ieum_plan_request(owner,request_id,title,source,directive,roles,roles_locked,workflow,delay_minutes,dispatch,created_at,flow_order,deliverables,report)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(owner,request_id) DO NOTHING`,
    owner, req, title, source, directive, JSON.stringify(workers.filter((r) => roles.includes(r))), data.roles_locked ? 1 : 0,
    data.workflow ?? null, delay, data.dispatch === false ? 0 : 1, stamp(), order ? JSON.stringify(order) : null, fixedJson,
    report ? JSON.stringify(report) : null);
  const row = await first(db, 'SELECT * FROM ieum_plan_request WHERE owner=? AND request_id=?', owner, req);
  ensure(row && row.title === title && row.source === source && (row.deliverables ?? null) === fixedJson &&
    (row.report ?? null) === (report ? JSON.stringify(report) : null), 409, '같은 요청 번호에 다른 자료가 있습니다.');
  return { ok: true, plan: (await planViews(db, owner, [row]))[0] };
}
// Pickle registers a delegated plan through ieum_create / 자료 등록 with plan_id.
// Owner locks win over Pickle's choices; the owner's directive always travels with the job.
// ours: 이음이 대신 맡길 때 고른 비서를 후보로 둔 배정 요청(worker/manager.js manageAssign). done: 이음이 이미 맡긴 요청이면 그 답
async function planMerge(db, user, data, ours = null) {
  ensure(user.role === 'pickle', 403, '배정 요청은 피클만 등록합니다.');
  ensure(Number.isSafeInteger(data.plan_id) && data.plan_id > 0, 400);
  const p = ours || await first(db, 'SELECT * FROM ieum_plan_request WHERE owner=? AND id=?', user.owner, data.plan_id);
  ensure(p, 404, '배정 요청을 찾을 수 없습니다.');
  const done = !ours && p.job_id ? await manageAssigned(db, user, p) : null;
  if (done) return { done };
  ensure(!p.cancelled_at, 409, '사용자가 취소한 배정 요청입니다.');
  const candidates = JSON.parse(p.roles);
  let roles = data.roles === undefined ? candidates : data.roles;
  ensure(Array.isArray(roles) && roles.length && roles.every((r) => candidates.includes(r)), 409, '후보 담당 안에서 고르세요.');
  if (p.roles_locked) ensure(roles.length === candidates.length, 409, '사용자가 고정한 담당을 바꿀 수 없습니다.');
  const workflow = p.workflow || data.workflow || 'parallel';
  if (p.workflow && data.workflow !== undefined) ensure(data.workflow === p.workflow, 409, '사용자가 정한 진행 방식을 바꿀 수 없습니다.');
  // The owner's order wins; it is kept for the roles Pickle chose.
  let order = data.order;
  if (p.flow_order) {
    const fixed = JSON.parse(p.flow_order).filter((r) => roles.includes(r));
    if (order !== undefined) ensure(Array.isArray(order) && order.join() === fixed.join(), 409, '사용자가 정한 처리 순서를 바꿀 수 없습니다.');
    order = fixed;
  }
  const content = (await contentRequests(db, user.owner, [p.request_id])).get(p.request_id);
  // 콘텐츠는 이음이 순서를 확인한다. 담당표(team)와 마감(deadline)도 정해지면 업무에 함께 적는다(create → newFlow). 지금은 순서만 정한다.
  let team, deadline, delay, photo, std, tail;
  if (content?.v === 2) {
    std = content.std ? JSON.parse(content.std) : undefined;
    // 글이 확정된 뒤에 그리고 보는 두 단계의 시간을 남겨 둔다.
    tail = std && p.deliverables && JSON.parse(p.deliverables).some((d) => d.kind === 'image') ? (std.ed >= 2 ? 1 : 2) : undefined;
    const view = { ...(await contentView(db, null, user.owner)), web: !!std?.news }, line = Array.isArray(order) && order.every((r) => roles.includes(r)) ? order : null;
    const seats = std?.ed === 3 ? contentTrioTeam(view, roles) : contentOrderFit(view, roles, line);
    ensure(seats.write, 409, seats.why);
    ({ order } = seats);
    roles = workers.filter((r) => order.includes(r));
    team = { plan: seats.plan, write: seats.write, check: seats.check };
    deadline = content.at ? content.at - contentLead : null;
    delay = Math.round(contentSpan(stamp(), deadline, order.length + (tail ?? 0)) / 60);
    photo = { view, team, std };
  } else if (content) ({ order, team, deadline } = contentOrder(roles, order));
  // 소유자가 정한 결과물: 종류·형식·정한 옵션·정한 담당은 고정, 피클은 빈 옵션과 담당만 채웁니다.
  const fixed = p.deliverables ? JSON.parse(p.deliverables) : [];
  let deliverables = data.deliverables;
  if (fixed.length) {
    const given = deliverables ?? fixed;
    const keep = '사용자가 정한 결과물(종류·형식·옵션·담당)은 바꿀 수 없습니다. 빈 옵션과 담당만 정하세요.';
    // 콘텐츠 업무에는 피클이 자료 조사 결과물을 더할 수 있다(외부 검색은 조사 결과물 담당만 한다).
    const extra = content && Array.isArray(given) ? given.slice(fixed.length) : [];
    ensure(Array.isArray(given) && given.length === fixed.length + extra.length && extra.every((g) => g?.kind === 'research'), 409, keep);
    deliverables = fixed.map((f, i) => {
      const g = given[i];
      ensure(g && typeof g === 'object' && !Array.isArray(g), 400, '결과물 항목을 확인하세요.');
      const options = g.options ?? {};
      ensure(options && typeof options === 'object' && !Array.isArray(options), 400, '결과물 옵션을 확인하세요.');
      ensure((g.kind === undefined || g.kind === f.kind) && (g.format === undefined || g.format === f.format) &&
        (g.role === undefined || !f.role || g.role === f.role) &&
        Object.entries(f.options).every(([k, v]) => options[k] === undefined || options[k] === v), 409, keep);
      return { kind: f.kind, format: f.format, options: { ...options, ...f.options }, ...(f.role || g.role ? { role: f.role || g.role } : {}) };
    }).concat(extra);
    // 사용자가 결과물 담당을 정했으면 그 담당은 roles에서 뺄 수 없습니다. 예) 이미지 담당 닷츠 → roles에 dots
    for (const f of fixed)
      if (f.role && f.role !== 'pickle')
        ensure(roles.includes(f.role), 409, '사용자가 ' + CAPABILITIES.kinds[f.kind].label + ' 담당을 ' + roleNames[f.role] +
          '(으)로 정했습니다. roles에 ' + f.role + '를 넣으세요.');
  }
  // 사용자가 정한 결과 문서 담당과 형식은 바꿀 수 없다.
  const report = p.report ? JSON.parse(p.report) : null;
  if (report && data.report !== undefined)
    ensure((data.report?.role ?? report.role) === report.role && (data.report?.format ?? report.format) === report.format, 409,
      '사용자가 정한 결과 문서 담당과 형식을 바꿀 수 없습니다.');
  return {
    plan: p,
    content: !!content,
    ...(photo ? { photo } : {}),
    data: {
      request_id: p.request_id,
      title: p.title,
      source: p.source,
      roles,
      workflow,
      ...(workflow === 'sequential' ? { delay_minutes: delay ?? p.delay_minutes ?? data.delay_minutes ?? 120, ...(order ? { order } : {}), team, deadline, std, tail }
        : (p.delay_minutes ?? data.delay_minutes) != null ? { delay_minutes: p.delay_minutes ?? data.delay_minutes } : {}),
      directive: p.directive,
      // 콘텐츠의 담당은 이음이 맞추므로, 빠진 비서에게 적은 지시는 버린다.
      tasks: photo && data.tasks && typeof data.tasks === 'object' ? Object.fromEntries(Object.entries(data.tasks).filter(([k]) => roles.includes(k))) : data.tasks,
      ...(deliverables !== undefined ? { deliverables } : {}),
      ...(report || data.report !== undefined ? { report: report || data.report } : {}),
      dispatch: !!p.dispatch,
    },
  };
}
