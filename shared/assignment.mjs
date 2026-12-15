// The command-line evaluator and the owner comparison panel score the same
// complete sets. No prediction from a supplied answer is trusted as a key.
export const assignmentScore = (() => {
  const roles = ['duet', 'muse', 'dots'];
  const isSet = (v) => Array.isArray(v) && new Set(v).size === v.length && v.every((r) => roles.includes(r));
  const exactKeys = (v, keys) =>
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).length === keys.length &&
    keys.every((k) => Object.hasOwn(v, k));
  const valid = (value) => {
    if (!value) throw new Error('응답 형식을 확인하세요.');
  };
  const totals = () => ({
    total: 0,
    exact: 0,
    missing: 0,
    forbidden: 0,
    extra: 0,
    missing_roles: 0,
    forbidden_roles: 0,
    extra_roles: 0,
  });
  function summarize(predictions, source, { matrix, header, key_sha256 }) {
    const total = totals(),
      by_category = {},
      mismatches = [];
    for (const [id, category, , , required, forbidden] of matrix) {
      const proposed = predictions.get(id);
      valid(isSet(proposed));
      const missing = required.filter((r) => !proposed.includes(r));
      const violations = forbidden.filter((r) => proposed.includes(r));
      const extra = proposed.filter((r) => !required.includes(r));
      const exact = missing.length === 0 && extra.length === 0;
      for (const counts of [total, (by_category[category] ??= totals())]) {
        counts.total++;
        counts.exact += Number(exact);
        counts.missing += Number(!!missing.length);
        counts.forbidden += Number(!!violations.length);
        counts.extra += Number(!!extra.length);
        counts.missing_roles += missing.length;
        counts.forbidden_roles += violations.length;
        counts.extra_roles += extra.length;
      }
      if (!exact) mismatches.push({ id, missing, forbidden: violations, extra });
    }
    return {
      ...header,
      key_sha256,
      ...source,
      ...total,
      by_category,
      mismatches,
      threshold_met: total.exact >= 18 && !total.missing && !total.forbidden,
      automatic_enabled: false,
    };
  }
  function scoreReply(data, spec) {
    const { header } = spec;
    valid(
      exactKeys(data, ['set', 'input_sha256', 'answers']) &&
        data.set === header.set &&
        data.input_sha256 === header.input_sha256 &&
        Array.isArray(data.answers) &&
        data.answers.length === spec.matrix.length,
    );
    const ids = new Set(spec.matrix.map(([id]) => id));
    const answers = new Map();
    for (const item of data.answers) {
      valid(
        exactKeys(item, ['id', 'roles']) && ids.has(item.id) && !answers.has(item.id) && isSet(item.roles),
      );
      answers.set(item.id, item.roles);
    }
    return summarize(answers, { evaluation: 'external_reply', app_identity_verified: false }, spec);
  }
  return { isSet, exactKeys, valid, summarize, scoreReply };
})();
