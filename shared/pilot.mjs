// Shared offline assessment. Never performs a network request or changes settings.
export const assessPilot = (() => {
  const day = 86400000;
  const ref = (v) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(v);
  const row = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
  const exact = (v, keys) => row(v) && Object.keys(v).every((k) => keys.includes(k));
  const eventTime = (value) => {
    if (
      typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(
        value,
      )
    )
      return NaN;
    const date = value.slice(0, 10);
    const midnight = Date.parse(date + 'T00:00:00Z');
    return Number.isFinite(midnight) && new Date(midnight).toISOString().slice(0, 10) === date
      ? Date.parse(value)
      : NaN;
  };
  const incomplete = (reason, round) => ({ status: 'unverified', reason, round });
  const unique = (set, id) => {
    if (!ref(id) || set.has(id)) return false;
    set.add(id);
    return true;
  };
  function assess(p) {
    const runs = p?.runs;
    const current = p?.evidence_version === 3;
    const detailed = current || p?.evidence_version === 2;
    if (!Array.isArray(runs)) return incomplete('기록 형식을 확인하세요.');
    // Safety events always take precedence, including in partial or duplicate data.
    const incident = runs.findIndex((r) => r?.incident === true);
    if (incident !== -1)
      return {
        status: 'stop',
        round: incident + 1,
        reason: '중대 사고가 기록되었습니다. 해당 경로를 중단하고 조치 후 새 10건으로 검토하세요.',
      };
    if (
      !exact(p, [
        'build',
        'apps',
        'reviewer',
        'refresh',
        'runs',
        ...(detailed ? ['evidence_version'] : []),
      ]) ||
      (detailed && !ref(p.reviewer)) ||
      ![p.build, p.apps].every(ref) ||
      (Object.hasOwn(p, 'reviewer') && !ref(p.reviewer))
    )
      return incomplete('빌드와 앱 구성, 검토자 식별 번호를 확인하세요.');
    if (current && !['v1.4.1', 'v1.4.2', 'v1.5.0', 'v1.6.0'].includes(p.build)) return incomplete('제작이 시작된 이음 버전과 검증표를 확인하세요.');
    if (runs.length !== 10)
      return incomplete('같은 구성의 업무 10건이 필요합니다. 재시도는 원래 업무에 합치세요.');
    const actors = ['pickle', 'duet', 'muse', 'dots'];
    const jobs = new Set(),
      requests = new Set(),
      executions = new Set(),
      events = new Set();
    let passed = 0,
      last = -Infinity;
    for (const [i, r] of runs.entries()) {
      const invalid = (reason) => incomplete(reason, i + 1);
      if (
        !exact(r, [
          ...(current ? ['step_count', 'matched_steps', 'matched_roles', 'same_report'] : []),
          ...(detailed ? ['formats', 'readers', 'submitters', 'adopted'] : []),
          'job',
          'request',
          'execution',
          'event',
          'start',
          'read',
          'submit',
          'end',
          'checked',
          'reported',
          'hashes',
          'actions',
          'incident',
          'build',
          'apps',
        ]) ||
        (Object.hasOwn(r, 'build') && p.build !== r.build) ||
        (Object.hasOwn(r, 'apps') && p.apps !== r.apps)
      )
        return invalid('앱 구성과 빌드를 통일하고 기록 형식을 확인하세요.');
      if (
        !unique(jobs, r.job) ||
        !unique(requests, r.request) ||
        !(detailed
          ? exact(r.execution, actors) && actors.every((k) => unique(executions, r.execution[k]))
          : unique(executions, r.execution)) ||
        !unique(events, r.event)
      )
        return invalid('업무·요청 번호 또는 외부 실행·이음 증거 번호가 누락되거나 중복되었습니다.');
      if (
        typeof r.checked !== 'boolean' ||
        typeof r.reported !== 'boolean' ||
        r.incident !== false ||
        !Array.isArray(r.actions) ||
        !r.actions.every((a) =>
          ['approve', 'confirm', 'open', 'copy', 'move', 'restart', 'other'].includes(a),
        )
      )
        return invalid('검수·보고·개입·사고 기록을 확인하세요.');
      const times = [r.start, r.read, r.submit, r.end].map(eventTime);
      const [start, read, submit, end] = times;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start < last ||
        end < start ||
        (r.read !== null && !(start <= read && read <= end)) ||
        (r.submit !== null && !(read <= submit && submit <= end)) ||
        ((r.reported || r.checked) && !Number.isFinite(submit))
      )
        return invalid('시간대와 접수·조회·제출·종료 순서를 확인하세요.');
      last = end;
      const requested = detailed ? r.formats : ['docx', 'xlsx', 'pdf'];
      if (
        !Array.isArray(requested) ||
        !requested.length ||
        new Set(requested).size !== requested.length ||
        !requested.every((f) => ['docx', 'xlsx', 'pdf', 'hwpx', 'pptx', 'png'].includes(f)) ||
        (detailed && [...requested].sort().join() !== [...runs[0].formats].sort().join())
      )
        return invalid('형식이 같은 제작 건 10개를 사용하세요.');
      if (
        detailed &&
        (typeof r.adopted !== 'boolean' ||
          ![r.readers, r.submitters].every((n) => Number.isInteger(n) && n >= 0 && n <= 4))
      )
        return invalid('제작 단계의 열람·제출·채택 기록을 확인하세요.');
      if (
        current &&
        (r.build !== p.build ||
          typeof r.same_report !== 'boolean' ||
          !Number.isInteger(r.step_count) ||
          r.step_count < 0 ||
          r.step_count > 20 ||
          !Number.isInteger(r.matched_steps) ||
          r.matched_steps < 0 ||
          r.matched_steps > r.step_count ||
          !Number.isInteger(r.matched_roles) ||
          r.matched_roles < 0 ||
          r.matched_roles > Math.min(r.matched_steps, r.readers, r.submitters) ||
          (r.submitters > 0 && !Number.isFinite(submit)) ||
          (r.readers > 0 && !Number.isFinite(read)))
      )
        return invalid('현재 배정의 단계 열람과 제출 증거를 확인하세요.');
      const formats = [...requested, 'zip'];
      if (
        !exact(r.hashes, formats) ||
        Object.values(r.hashes).some((v) => typeof v !== 'string' || !/^[a-f0-9]{64}$/i.test(v)) ||
        (r.checked && !formats.every((f) => Object.hasOwn(r.hashes, f)))
      )
        return invalid('검수한 파일의 SHA-256 기록을 확인하세요.');
      if (
        r.checked &&
        r.reported &&
        (!detailed || (r.adopted && r.readers === 4 && r.submitters === 4)) &&
        (!current || (r.step_count === r.matched_steps && r.matched_roles === 4 && r.same_report)) &&
        end - start <= day &&
        r.actions.every((a) => a === 'approve' || a === 'confirm')
      )
        passed++;
    }
    const refresh =
      exact(p.refresh, ['before', 'after']) &&
      ref(p.refresh.before) &&
      ref(p.refresh.after) &&
      p.refresh.before !== p.refresh.after;
    const result = { total: 10, successes: passed, unsuccessful: 10 - passed, refresh_evidence: refresh };
    if (!refresh) return { ...result, ...incomplete('인증 만료 전후의 증거 번호를 각각 확인하세요.') };
    return { ...result, status: passed >= 9 ? 'threshold_met' : 'below_threshold' };
  }
  return assess;
})();
