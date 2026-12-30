// Project steps are private until the owner adopts an exact submission. The
// caller authenticates the actor and commits these changes with a project CAS.
const stepActors = ['duet', 'muse', 'dots', 'pickle'];
const stepInputFields = [
  'title',
  'date',
  'time',
  'place',
  'capacity',
  'budget',
  'registration',
  'purpose',
  'audience',
  'schedule',
  'preparation',
  'manager',
  'notice',
  'request',
  'items',
];
const stepStale = '작업이나 배정이 변경되었습니다. 최신 상태를 다시 확인하세요.';
const stepSettings =
  '연결과 자료 공유, 기능 허용, 추가 비용, 잔여 한도와 만료 시각을 확인하세요. 직접 처리하거나 확인 후 다시 배정할 수 있습니다.';
const stepText = (v, max = 20000) => {
  ensure(
    typeof v === 'string' && v.trim() && v.length <= max && !v.includes('\0'),
    400,
    '문구와 길이를 확인하세요.',
  );
  return v;
};
function stepNames(v) {
  ensure(
    Array.isArray(v) && new Set(v).size === v.length && v.every((k) => typeof k === 'string'),
    400,
    '중복 없이 목록을 지정하세요.',
  );
  return v.slice();
}
function stepCapability(a) {
  ensure(a && typeof a === 'object' && !Array.isArray(a));
  const expiry =
    typeof a.expires === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(a.expires) ? Date.parse(a.expires) : NaN;
  return {
    allowed: a.allowed === true,
    cost: ['free', 'paid'].includes(a.cost) ? a.cost : 'unknown',
    remaining: Number.isSafeInteger(a.remaining) && a.remaining >= 0 ? a.remaining : null,
    expires: Number.isFinite(expiry) ? new Date(expiry).toISOString() : null,
    method: typeof a.method === 'string' && a.method.length <= 100 ? a.method.trim() : '',
    read: a.read === true,
    submit: a.submit === true,
    files: a.files === true,
    // A declared schedule is not evidence of successful automated execution.
    schedule: a.schedule === true,
  };
}
function stepAvailable(p, role, now) {
  const c = p.capabilities?.[role];
  return (
    stepActors.includes(role) &&
    p.connected?.[role] === true &&
    (c?.connection_version ?? null) === (p.connection_versions?.[role] ?? null) &&
    c?.allowed === true &&
    c.cost === 'free' &&
    c.read === true &&
    c.submit === true &&
    typeof c.method === 'string' &&
    !!c.method.trim() &&
    Number.isSafeInteger(c.remaining) &&
    c.remaining > 0 &&
    typeof c.expires === 'string' &&
    Date.parse(c.expires) > now
  );
}
function stepPermitted(p, s) {
  return (
    !p.plan?.conflicts?.length &&
    stepActors.includes(s.role) &&
    !p.plan?.forbiddenRoles?.includes(s.role) &&
    !p.input.excludedRoles?.includes(s.role) &&
    s.fields.every((k) => stepInputFields.includes(k) && !p.plan?.forbiddenFields?.includes(k))
  );
}
function stepDefinition(s) {
  ensure(s && typeof s.id === 'string' && /^[\w-]{1,64}$/.test(s.id));
  return {
    id: s.id,
    label: stepText(s.label, 160),
    role: s.role,
    needs: stepNames(s.needs),
    fields: stepNames(s.fields),
    output: stepText(s.output, 1000),
    check: stepText(s.check, 1000),
  };
}
function stepInputs(p, s) {
  const fields = {};
  for (const k of s.fields) {
    if (!stepInputFields.includes(k) || !Object.hasOwn(p.input, k)) continue;
    const v = p.input[k];
    if (k === 'items' && Array.isArray(v))
      fields.items = v.map(({ name, quantity, price, unit }) => ({ name, quantity, price, unit }));
    else if (typeof v === 'string' || typeof v === 'number') fields[k] = v;
  }
  return fields;
}
// An assignment identifies a particular scope and actor, independent of the
// project's mutable version. It changes even if a role is later reassigned back.
function stepBinding(p, s, epoch) {
  return hash(
    JSON.stringify([
      p.id,
      p.input_version,
      epoch,
      stepDefinition(s),
      stepInputs(p, s),
      p.connection_versions?.[s.role] ?? null,
    ]),
  );
}
function stepApprovalDigest(p, s, approval) {
  return hash(
    JSON.stringify([
      p.id,
      p.input_version,
      s.id,
      s.role,
      s.binding,
      s.generation,
      s.result,
      s.share,
      s.receivers,
      approval.at,
      approval.input_version,
      approval.generation,
      approval.share,
      approval.receivers,
      approval.targets,
      s.needs.map((id) => p.steps.find((x) => x.id === id)?.approval?.digest),
    ]),
  );
}
function stepLookup(p, id) {
  const s = p.steps.find((x) => x.id === id);
  ensure(s, 400, '작업이 없습니다.');
  return s;
}
async function stepInputsCurrent(p, s, memo = new Map()) {
  if (memo.has(s.id)) return memo.get(s.id);
  memo.set(s.id, false);
  if (!stepPermitted(p, s) || s.binding !== (await stepBinding(p, s, s.epoch))) return false;
  for (const id of s.needs) {
    const source = p.steps.find((x) => x.id === id);
    if (source?.status !== 'done' || !source.approval || !(await stepInputsCurrent(p, source, memo)))
      return false;
    if (source.approval.digest !== (await stepApprovalDigest(p, source, source.approval))) return false;
  }
  memo.set(s.id, true);
  return true;
}
function stepReady(p) {
  const completed = new Set(p.steps.filter((s) => s.status === 'done').map((s) => s.id));
  for (const s of p.steps)
    if (s.status === 'waiting' || s.status === 'ready')
      s.status = s.needs.every((id) => completed.has(id)) ? 'ready' : 'waiting';
}
function stepReset(s) {
  if (s.result !== undefined)
    s.previous = { generation: s.generation, role: s.role, result: s.result, approval: s.approval ?? null };
  for (const key of [
    'result',
    'share',
    'receivers',
    'approval',
    'reason',
    'code',
    'retry_at',
    'attempts',
    'read_before_submit',
  ])
    delete s[key];
  s.generation++;
  s.status = 'waiting';
}
function stepHold(p, role, code) {
  for (const s of p.steps) {
    if (s.role !== role || !['ready', 'waiting', 'retry'].includes(s.status)) continue;
    s.status = 'hold';
    s.generation++;
    s.code = code;
    s.reason =
      code === 'auth'
        ? '계정 재연결 후 다시 배정하세요.'
        : code === 'quota'
          ? '사용 한도를 확인하고 다시 배정하세요.'
          : stepSettings;
    delete s.retry_at;
  }
}
async function stepAssign(p, a, now) {
  ensure(a.consent === true, 403, '담당과 각 작업에 전달할 입력을 확인한 뒤 동의하세요.');
  ensure(Array.isArray(a.steps), 400, '배정할 작업 목록을 확인하세요.');
  const steps = a.steps.map(stepDefinition);
  if (steps.length) {
    ensure(
      !p.plan?.conflicts?.length,
      409,
      '배정 조건에 충돌이 있습니다. 요청과 제외 조건을 먼저 확인하세요.',
    );
    try {
      validateGraph(steps);
    } catch {
      throw new Issue(400, '작업 번호와 선행 조건을 확인하세요. 순환 배정은 허용되지 않습니다.');
    }
  }
  const prior = new Map(p.steps.map((s) => [s.id, s]));
  const downstream = new Map(steps.map((s) => [s.id, []]));
  const affected = new Set();
  for (const s of steps) {
    for (const id of s.needs) downstream.get(id).push(s.id);
    ensure(stepPermitted(p, s), 403, '제외된 담당이나 공유할 수 없는 항목이 있습니다.');
    const old = prior.get(s.id);
    if (!old || old.status === 'hold' || old.binding !== (await stepBinding(p, s, old.epoch))) {
      affected.add(s.id);
    }
  }
  for (const id of affected) for (const child of downstream.get(id)) affected.add(child);
  for (const [i, s] of steps.entries()) {
    const old = prior.get(s.id);
    if (!affected.has(s.id)) {
      ensure(['done', 'submitted'].includes(old.status) || stepAvailable(p, s.role, now), 409, stepSettings);
      steps[i] = old;
      continue;
    }
    ensure(stepAvailable(p, s.role, now), 409, stepSettings);
    s.epoch = Math.max((old?.epoch || 0) + 1, p.version + 1);
    s.binding = await stepBinding(p, s, s.epoch);
    s.generation = (old?.generation || 0) + 1;
    s.status = 'waiting';
    if (old?.result !== undefined)
      s.previous = {
        role: old.role,
        generation: old.generation,
        result: old.result,
        approval: old.approval ?? null,
      };
  }
  p.steps = steps;
  stepReady(p);
}
async function stepAccept(p, s, a, now) {
  ensure(
    s.status === 'submitted' && typeof s.result === 'string' && (a.text === undefined || a.text === s.result),
    409,
    stepStale,
  );
  ensure(await stepInputsCurrent(p, s), 409, stepStale);
  const receivers = stepNames(a.receivers ?? []);
  const share = a.share ?? '';
  ensure(
    typeof share === 'string' && (receivers.length ? share.trim() && s.result.includes(share) : !share),
    400,
    '수신 작업과 제출된 원문에 포함된 공유 문구를 함께 선택하세요.',
  );
  const targets = [];
  for (const id of receivers) {
    const target = p.steps.find((t) => t.id === id);
    ensure(
      target?.needs.includes(s.id) && stepPermitted(p, target),
      403,
      '직접 연결된 다음 작업만 수신할 수 있습니다.',
    );
    ensure(
      stepAvailable(p, target.role, now) &&
        target.status === 'waiting' &&
        target.binding === (await stepBinding(p, target, target.epoch)),
      409,
      stepSettings,
    );
    targets.push({ id, role: target.role, binding: target.binding });
  }
  s.receivers = receivers;
  s.share = share;
  const approval = {
    at: new Date(now).toISOString(),
    generation: s.generation,
    input_version: p.input_version,
    share,
    receivers: receivers.slice(),
    targets,
  };
  approval.digest = await stepApprovalDigest(p, s, approval);
  s.approval = approval;
  s.status = 'done';
  stepReady(p);
}
function stepReturn(p, s, a) {
  ensure(['submitted', 'done'].includes(s.status), 409, '제출했거나 채택한 작업만 반려할 수 있습니다.');
  const reason = a.reason ? stepText(a.reason, 1000) : '소유자가 수정을 요청했습니다.';
  const reset = new Set([s.id, ...dependentIds(p.steps, s.id)]);
  for (const t of p.steps) if (reset.has(t.id) && t.status !== 'hold') stepReset(t);
  s.reason = reason;
  stepReady(p);
}
async function stepWork(p, role, s, action, a, now) {
  ensure(s.role === role && stepAvailable(p, role, now), 403, stepSettings);
  ensure(await stepInputsCurrent(p, s), 409, stepStale);
  if (action === 'next') {
    ensure(
      s.status === 'retry' && Date.parse(s.retry_at) <= now && (s.attempts || 0) < 2,
      409,
      '아직 다시 시도할 수 없습니다.',
    );
    s.attempts = (s.attempts || 0) + 1;
    s.generation++;
    s.status = 'ready';
    delete s.retry_at;
    delete s.reason;
    delete s.code;
    return;
  }
  ensure(s.status === 'ready', 409, stepStale);
  if (action === 'submit') {
    s.result = stepText(a.text);
    s.status = 'submitted';
    delete s.reason;
    const c = p.capabilities[role];
    p.capabilities[role] = { ...c, remaining: c.remaining - 1 };
    if (c.remaining === 1) stepHold(p, role, 'quota');
    return;
  }
  ensure(action === 'issue' && ['temporary', 'auth', 'quota'].includes(a.code));
  if (a.code !== 'temporary') {
    const cap = p.capabilities[role];
    p.capabilities[role] = a.code === 'auth' ? { ...cap, allowed: false } : { ...cap, remaining: 0 };
    stepHold(p, role, a.code);
    return;
  }
  const delay = [300000, 900000][s.attempts || 0];
  s.code = a.code;
  s.status = delay ? 'retry' : 'hold';
  s.reason = delay
    ? '일시 중단되었습니다. 재시도 시각 이후 문서 파일 만들기에서 재시도 조회를 선택하세요.'
    : '재시도 한도를 소진했습니다. 소유자가 다시 배정하세요.';
  if (delay) s.retry_at = new Date(now + delay).toISOString();
}
async function projectTransition(p, role, action, a) {
  ensure(p.status !== 'final', 409, '완료된 제작 요청입니다.');
  const manage = ['assign', 'capability', 'accept', 'return'].includes(action);
  ensure(manage || ['next', 'issue', 'submit'].includes(action), 400, '작업 동작을 확인하세요.');
  ensure(manage ? role === 'owner' : stepActors.includes(role), 403, '허용되지 않은 작업입니다.');
  const now = Date.now();
  // Stage changes until every guard has passed. A rejected edit leaves the
  // in-memory project just as a failed conditional write leaves storage.
  const draft = { ...p, steps: p.steps.map((s) => ({ ...s })), capabilities: { ...p.capabilities } };
  if (action === 'capability') {
    ensure(stepActors.includes(a.role));
    draft.capabilities[a.role] = {
      ...stepCapability(a.capability),
      connection_version: p.connection_versions?.[a.role] ?? null,
    };
    if (!stepAvailable(draft, a.role, now)) stepHold(draft, a.role, 'capability');
  } else if (action === 'assign') await stepAssign(draft, a, now);
  else {
    // Do not reveal whether a guessed step exists outside the caller's scope.
    const s = manage
      ? stepLookup(draft, a.step_id)
      : draft.steps.find((step) => step.id === a.step_id && step.role === role);
    ensure(s, 403, '현재 배정된 담당만 처리할 수 있습니다.');
    ensure(Number.isSafeInteger(a.generation) && a.generation === s.generation, 409, stepStale);
    if (action === 'accept') await stepAccept(draft, s, a, now);
    else if (action === 'return') stepReturn(draft, s, a);
    else await stepWork(draft, role, s, action, a, now);
  }
  p.steps = draft.steps;
  p.capabilities = draft.capabilities;
}
async function projectRoleSteps(p, role) {
  const now = Date.now();
  if (p.status === 'final' || !stepAvailable(p, role, now)) return [];
  const list = [],
    memo = new Map();
  for (const s of p.steps) {
    if (s.role !== role || !['ready', 'retry'].includes(s.status) || !(await stepInputsCurrent(p, s, memo)))
      continue;
    const view = {
      id: p.id,
      version: p.version,
      step_id: s.id,
      generation: s.generation,
      label: s.label,
      status: s.status,
    };
    if (s.status === 'retry') {
      list.push({ ...view, retry_at: s.retry_at });
      continue;
    }
    const handoffs = [];
    for (const id of s.needs) {
      const source = stepLookup(p, id);
      const consent = source.approval;
      if (consent.targets.some((t) => t.id === s.id && t.role === role && t.binding === s.binding))
        handoffs.push(consent.share);
    }
    list.push({
      ...view,
      output: s.output,
      check: s.check,
      fields: stepInputs(p, s),
      handoffs,
      ...(s.reason ? { reason: s.reason } : {}),
    });
  }
  return list;
}
