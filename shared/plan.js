// Declarations only. The browser preview and server use the same planner.
// A proposal does not grant consent or write/dispatch work. The initial
// assignment is always empty, including for a completely recognized request.
function composePlan(d = {}) {
  const analysis = ieumRoleAnalysis(d.title, d.request, d.requestedRoles, d.excludedRoles);
  const { conflicts, forbiddenRoles, forbiddenFields } = analysis;
  const reasons = new Set(analysis.reasons);
  const request = [d.title, d.request].join('\n').normalize('NFKC').toLowerCase();
  const selected = new Set(Array.isArray(d.formats) ? d.formats : []);
  const explicit = new Set(analysis.requested);
  const supplied = d.formats !== undefined;
  const kinds = [
    ['docx', /운영\s*계획|계획서|docx|일정표|기획안/],
    ['xlsx', /예산표|정산표|xlsx|항목별\s*예산/],
    ['pdf', /안내문|공지문|pdf|초대장/],
    ['hwpx', /hwpx|한글\s*(?:문서|파일|양식)|결재용\s*계획서/],
    ['pptx', /pptx|파워포인트|발표\s*자료|슬라이드/],
    ['png', /png|포스터|홍보\s*이미지/],
  ];
  const rejected = /^\s*(?:은|는|을|를|도)?\s*(?:제외|빼|불필요|필요\s*없|생략|없이|말고|작성하지|만들지)/;
  for (const [format, pattern] of kinds) {
    // An explicit format controls how to interpret a generic document name.
    // A Hangul plan does not imply that a second Word copy is wanted.
    const alternate = { docx: ['hwpx', 'pptx'], pdf: ['png'], xlsx: ['pptx'] }[format];
    const preferOther = alternate?.some(
      (k) => selected.has(k) || kinds.find(([f]) => f === k)[1].test(request),
    );
    const term =
      preferOther && !selected.has(format) ? new RegExp(format).exec(request) : pattern.exec(request);
    if (!term) continue;
    const excluded = rejected.test(
      request.slice(term.index + term[0].length, term.index + term[0].length + 16),
    );
    if (excluded && selected.has(format)) {
      conflicts.push(format.toUpperCase() + ' 선택과 제외 요청을 대조하세요.');
    } else if (!excluded && !selected.has(format)) {
      if (!supplied) selected.add(format);
      else conflicts.push('요청에 있는 ' + format.toUpperCase() + ' 형식을 포함할지 확인하세요.');
    }
  }
  if (!selected.size) conflicts.push('필요한 파일 형식을 선택하세요.');
  if ([...selected].some((key) => !kinds.some(([format]) => key === format))) {
    conflicts.push('직접 제작할 수 있는 파일 형식을 확인하세요.');
  }
  const steps = [];
  const limited = new Set(forbiddenFields);
  const common = ['title', 'date', 'time', 'place', 'capacity'];
  const allowed = (role) => !forbiddenRoles.includes(role) && (!explicit.size || explicit.has(role));
  function propose(id, role, label, needs, fields, output, check) {
    const visible = fields.filter((field) => !limited.has(field));
    if (!allowed(role) || !visible.length) {
      reasons.add(label + ' 단계는 소유자가 직접 처리합니다.');
      return;
    }
    steps.push({
      id,
      role,
      label,
      needs: needs.filter((n) => steps.some((s) => s.id === n)),
      fields: visible,
      output,
      check,
    });
  }
  if (selected.has('docx') || selected.has('hwpx') || selected.has('pptx')) {
    propose(
      'docx',
      'duet',
      '운영계획서 기획',
      [],
      [...common, 'purpose', 'audience', 'schedule', 'preparation'],
      '운영계획 또는 발표자료에 바로 넣을 진행 순서만 800자 이내로 작성',
      '확정 일시와 장소, 정원, 누락된 준비 사항을 구분합니다.',
    );
  }
  if (selected.has('xlsx') || selected.has('pptx')) {
    propose(
      'xlsx',
      'duet',
      '예산 항목 구성',
      [],
      ['title', 'capacity', 'budget', 'items'],
      '예산 검토 의견과 수량 제안',
      '상한액·단가·수량과 미정값을 구분합니다.',
    );
    reasons.add('예산표 계산과 파일 제작은 이음에서 수행합니다.');
  }
  if (selected.has('pdf') || selected.has('png')) {
    propose(
      'pdf',
      'muse',
      '참가 안내문 작성',
      ['docx'],
      [...common, 'audience', 'registration', 'notice'],
      selected.has('png')
        ? '포스터에 바로 넣을 안내 문안만 180자 이내로 작성'
        : '안내문에 바로 넣을 문안만 800자 이내로 작성',
      '신청 방법과 정원을 대조하고 공유 전 문안별 승인을 받습니다.',
    );
  }
  if (selected.size || analysis.roles.includes('dots')) {
    const checks = [...common];
    if (selected.has('xlsx') || selected.has('pptx')) checks.push('budget', 'items');
    if (selected.has('pdf') || selected.has('png')) checks.push('registration');
    propose(
      'review',
      'dots',
      '산출물 검수',
      ['docx', 'xlsx', 'pdf'],
      checks,
      '항목별 대조 결과와 미확인 사항',
      '공유된 자료만 대조하고 오류 위치와 수정 근거를 표시합니다.',
    );
  }
  if (explicit.has('pickle')) {
    propose(
      'report',
      'pickle',
      '종합 보고',
      steps.map((step) => step.id),
      ['title'],
      '검수 결과와 남은 결정',
      '소유자가 승인한 범위에서 누락과 상충 여부를 확인합니다.',
    );
  }
  const roles = [...new Set(steps.map((s) => s.role))];
  if (roles.includes('duet')) reasons.add('듀엣이 선택한 형식에 맞춰 계획이나 예산 항목을 정리합니다.');
  if (roles.includes('muse')) reasons.add('뮤즈가 참가 안내문에 넣을 초안을 작성합니다.');
  if (roles.includes('dots')) reasons.add('닷츠가 공유된 산출물의 공통값과 수치를 검수합니다.');
  for (const role of explicit) {
    if (!roles.includes(role) && !forbiddenRoles.includes(role)) {
      conflicts.push('지정한 담당과 필요한 산출물이 맞는지 확인하세요.');
    }
  }
  const required = {
    title: '제목',
    date: '날짜',
    time: '시각',
    place: '장소',
    capacity: '정원',
    budget: '예산',
    registration: '신청 방법',
  };
  const unknown = (value) => /^(?:미정|미확정|확인 중|나중에|tbd|)$/i.test(String(value ?? '').trim());
  const missing = Object.keys(required).filter(
    (key) => unknown(d[key]) || unknown(d.sources?.[key]) || d.confirmed?.[key] !== true,
  );
  if (missing.length)
    reasons.add(
      '값이나 출처가 미정이거나 확인 전인 항목은 ' + missing.map((k) => required[k]).join('·') + '입니다.',
    );
  reasons.add('기본은 직접 작성입니다. 담당과 공유 항목은 소유자가 확인한 뒤에만 배정할 수 있습니다.');
  validateGraph(steps);
  return {
    roles,
    reasons: [...reasons],
    conflicts: [...new Set(conflicts)],
    steps,
    forbiddenRoles,
    forbiddenFields,
    missing,
    uncertain: analysis.uncertain || !!conflicts.length,
    requiresConfirmation: true,
  };
}

// Only local step IDs can be dependencies. Kahn's algorithm avoids recursion
// and does not depend on the order in which the owner supplied the steps.
function ieumDependencyGraph(steps) {
  if (!Array.isArray(steps)) throw new Error('제작 단계 목록을 확인하세요.');
  const projects = new Set(steps.map((step) => step?.project_id).filter((id) => id != null));
  if (projects.size > 1) throw new Error('다른 제작 건의 단계는 연결할 수 없습니다.');
  const next = new Map();
  const incoming = new Map();
  for (const step of steps) {
    if (
      !step ||
      typeof step.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(step.id) ||
      next.has(step.id) ||
      !Array.isArray(step.needs)
    ) {
      throw new Error('단계 번호, 중복 또는 선행 작업 목록을 확인하세요.');
    }
    next.set(step.id, []);
    incoming.set(step.id, step.needs.length);
  }
  for (const { id, needs } of steps) {
    if (new Set(needs).size !== needs.length) throw new Error('중복된 선행 단계가 있습니다.');
    for (const parent of needs) {
      if (!next.has(parent)) throw new Error('같은 제작 건에 없는 선행 단계입니다.');
      next.get(parent).push(id);
    }
  }
  const queue = steps.filter((step) => !step.needs.length).map((step) => step.id);
  for (let i = 0; i < queue.length; i++) {
    for (const child of next.get(queue[i])) {
      const left = incoming.get(child) - 1;
      incoming.set(child, left);
      if (!left) queue.push(child);
    }
  }
  if (queue.length !== steps.length) throw new Error('선행 단계에 순환이 있습니다.');
  return next;
}

function validateGraph(steps) {
  ieumDependencyGraph(steps);
  return true;
}

// Return only affected descendants. Parallel siblings may share a role but
// their results are still independent. The caller handles the target itself.
function dependentIds(steps, id) {
  const next = ieumDependencyGraph(steps);
  if (!next.has(id)) throw new Error('대상 단계가 없습니다.');
  const ids = new Set(next.get(id));
  for (const current of ids) for (const child of next.get(current)) ids.add(child);
  return steps.filter((s) => ids.has(s.id)).map((s) => s.id);
}
