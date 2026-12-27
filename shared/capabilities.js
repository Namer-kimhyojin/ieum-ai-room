// 역량표(shared/capabilities.json → CAPABILITIES) 읽기 전용 함수. 서버와 화면이 함께 씁니다.
// 역할 특장·결과물 담당 순위·대체 결과·요청문 틀은 모두 이 표에서 나옵니다.
const capabilityRoleKeys = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const capabilityKinds = Object.keys(CAPABILITIES.kinds);
const capabilityMax = 5;
const capabilityDetail = 300;
// 정리 맡기기(업무별 결과 문서)에서 고르는 문서 형식. 담당이 본문을 내면 이음이 파일로 만든다(shared/report-doc.js).
const reportFormats = { docx: '워드 (docx)', html: '웹 문서 (html · A4)', txt: '텍스트 (txt)' };

function capabilityLevel(role, kind) {
  return CAPABILITIES.roles[role]?.outputs?.[kind]?.level || '?';
}
// ● 공식 지원은 만들 수 있음. ◐ 조건부는 그 결과물의 순위(rank)에 든 비서만 만들 수 있음으로 봅니다.
// 예) 듀엣 이미지 ◐(SVG·차트만)는 순위 밖 → 대체 결과(프롬프트). ○ 미지원, ? 미확인도 대체 결과.
function capabilityCan(role, kind) {
  const k = CAPABILITIES.kinds[kind], level = capabilityLevel(role, kind);
  return !!k && k.rank.length > 0 && (level === '●' || (level === '◐' && k.rank.includes(role)));
}
function capabilityDuty(role) {
  return CAPABILITIES.roles[role]?.duty || '';
}
// 결과물 하나의 담당을 고릅니다.
// allowed: 이 업무에 넣을 수 있는 역할, connected: 연결된 역할(null이면 연결 확인 생략), fixed: 사용자가 정한 담당.
// 예) image, 닷츠 미연결 → 피클(2순위). 1·2순위 모두 미연결 → 연결된 다른 담당이 대체 결과(프롬프트)를 냅니다.
function capabilityPick(kind, { allowed = capabilityRoleKeys, connected = null, fixed = null } = {}) {
  const k = CAPABILITIES.kinds[kind];
  if (!k) return null;
  const name = (r) => CAPABILITIES.roles[r].name;
  const how = (r) => CAPABILITIES.roles[r].outputs[kind]?.how || '';
  const live = (r) => !connected || connected.includes(r);
  const result = (role, fallback, reason) => ({
    role,
    rank: k.rank.indexOf(role) + 1 || null,
    level: capabilityLevel(role, kind),
    fallback,
    reason,
  });
  if (fixed) {
    if (capabilityCan(fixed, kind)) return result(fixed, false, k.chip + ' · ' + name(fixed) + ' 지정 — ' + how(fixed));
    return result(fixed, true, k.chip + ' · ' + name(fixed) + ' 지정 — 직접 만들 수 없어 ' + k.fallback + '(으)로 대체');
  }
  const ranked = k.rank.filter((r) => allowed.includes(r));
  const first = ranked.find(live);
  if (first) {
    const skipped = ranked.slice(0, ranked.indexOf(first)).map(name);
    return result(first, false, k.chip + ' · ' + name(first) + ' 추천 — ' + how(first) +
      (skipped.length ? ' (' + skipped.join('·') + ' 미연결)' : ''));
  }
  // 1·2순위가 후보 밖이거나 모두 미연결: 후보 중 연결된 담당이 만들거나 대체 결과를 냅니다.
  // 후보가 아무도 연결되지 않았으면 연결을 따지지 않고 1순위(없으면 대체 담당)를 둡니다.
  const backup = [...new Set([k.fallback_role, ...allowed.filter((r) => r !== 'pickle'), ...allowed])]
    .filter((r) => r && allowed.includes(r))
    .sort((a, b) => Number(capabilityCan(b, kind)) - Number(capabilityCan(a, kind)));
  const nobody = !!connected && !allowed.some((r) => connected.includes(r));
  const stand = nobody ? ranked[0] || backup[0] : backup.find(live);
  if (!stand) return null;
  const note = nobody ? ' (연결 확인 필요)' : ranked.length ? ' (' + ranked.map(name).join('·') + ' 미연결)' : '';
  if (capabilityCan(stand, kind)) return result(stand, false, k.chip + ' · ' + name(stand) + ' 추천 — ' + how(stand) + note);
  return result(stand, true, k.chip + ' · ' + name(stand) + ' 대체 — ' +
    (k.rank.length ? k.rank.map(name).join('·') + ' 없음' : '만들 수 있는 비서 없음') + note + ', ' + k.fallback + '(으)로 받음');
}
// 결과물 목록 검증·정리. 화면은 미리 검사에, 서버는 저장 전에 씁니다.
// 입력 예) [{ kind: 'image', format: 'png', options: { ratio: '3:4', count: 1, detail: '실존 인물 금지' }, role: 'dots' }]
function capabilityNormalize(list) {
  const fail = (error) => ({ ok: false, error });
  if (list === undefined || list === null) return { ok: true, items: [] };
  if (!Array.isArray(list)) return fail('결과물은 목록으로 보내세요. 예: [{"kind":"image"}]');
  if (list.length > capabilityMax) return fail('결과물은 ' + capabilityMax + '개까지 고를 수 있습니다.');
  const items = [];
  for (const raw of list) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('결과물 항목을 확인하세요.');
    if (!Object.keys(raw).every((key) => ['kind', 'format', 'options', 'role'].includes(key)))
      return fail('결과물 항목은 kind·format·options·role만 쓸 수 있습니다.');
    const k = CAPABILITIES.kinds[raw.kind];
    if (!k) return fail('모르는 결과물 종류입니다. 예: ' + capabilityKinds.join('·'));
    const format = raw.format === undefined ? k.formats[0] : raw.format === 'jpeg' ? 'jpg' : raw.format;
    if (!k.formats.includes(format)) return fail(k.label + '은(는) ' + k.formats.join('·') + ' 형식만 됩니다.');
    if (raw.role !== undefined && !capabilityRoleKeys.includes(raw.role)) return fail('결과물 담당을 확인하세요.');
    const given = raw.options ?? {};
    if (!given || typeof given !== 'object' || Array.isArray(given)) return fail(k.label + ' 옵션을 확인하세요.');
    const options = {};
    for (const [key, value] of Object.entries(given)) {
      const rule = key === 'detail' ? { type: 'text', max: capabilityDetail, label: '추가 요청' } : k.options[key];
      if (!rule) return fail(k.label + '에 없는 옵션입니다: ' + key + '. 예: ' + (Object.keys(k.options).concat('detail')).join('·'));
      const label = k.label + ' ' + (rule.label || key);
      if (rule.enum) {
        if (!rule.enum.includes(value)) return fail(label + ' 값을 확인하세요. 예: ' + rule.enum.join('·'));
      } else if (rule.type === 'int') {
        if (!Number.isInteger(value) || value < rule.min || value > rule.max)
          return fail(label + '은(는) ' + rule.min + '~' + rule.max + ' 사이 정수입니다.');
      } else {
        if (typeof value !== 'string' || !value.trim() || value.trim().length > rule.max || /[\u0000-\u001f\u007f\u0085\u2028\u2029]/.test(value))
          return fail(label + '은(는) ' + rule.max + '자 이내 한 줄로 적어 주세요.');
        // 요청문 한 줄의 구분자(| ')와 방향 제어 문자는 받지 않습니다. 예) "시민' | 품질: …"로 규칙을 덧쓰지 못하게.
        if (/[|'\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value))
          return fail(label + "에는 | ' 기호와 방향 제어 문자를 쓸 수 없습니다. 예: 시민 강연");
      }
      options[key] = typeof value === 'string' ? value.trim() : value;
    }
    items.push({ kind: raw.kind, format, options, ...(raw.role ? { role: raw.role } : {}) });
  }
  return { ok: true, items };
}
// 담당에게 가는 요청문 한 줄: [결과물]·[형식·분량]·[품질]·[전달]·[못 할 때 대체].
// 예) 이미지·포스터 · png · 비율 3:4 · 글자 '○○ 강연' | 품질: 실존 인물·로고 금지 | 못 만들면: 생성 프롬프트 3안 (md)
function capabilityAsk(item) {
  const k = CAPABILITIES.kinds[item.kind];
  if (!k) return '';
  const opts = Object.entries(item.options || {})
    .filter(([key]) => key !== 'detail')
    .map(([key, value]) => (k.options[key]?.label || key) + ' ' + (k.options[key]?.type === 'text' ? "'" + value + "'" : value));
  return [k.label, item.format, ...opts].join(' · ') +
    (item.options?.detail ? ' | 요청: ' + item.options.detail : '') +
    (item.shot ? ' | ' + item.cut + '번 사진 · 장면: ' + item.shot + ' · 들어갈 글: ' + (item.line || '없음') : '') +
    ' | 품질: ' + k.quality +
    ' | 못 만들면: ' + (item.photo ? '못 만든다고 알리기(다른 비서에게 맡깁니다)' : k.fallback);
}
// 피클에게 주는 역량표 요약: 결과물별 1·2순위와 비서별 수준.
function capabilitySummary() {
  return {
    checked: CAPABILITIES.checked,
    levels: CAPABILITIES.levels,
    kinds: Object.fromEntries(capabilityKinds.map((kind) => {
      const k = CAPABILITIES.kinds[kind];
      return [kind, { label: k.label, rank: k.rank, formats: k.formats, options: Object.keys(k.options), fallback: k.fallback,
        ...(k.search ? { search: true } : {}), ...(k.unsupported ? { unsupported: k.unsupported } : {}) }];
    })),
    roles: Object.fromEntries(capabilityRoleKeys.map((role) => {
      const r = CAPABILITIES.roles[role];
      return [role, { name: r.name, app: r.app, strengths: r.strengths,
        levels: Object.fromEntries(capabilityKinds.map((kind) => [kind, capabilityLevel(role, kind)])) }];
    })),
  };
}
// 피클 배정 지침의 '담당 특성' 줄. 예) 듀엣: 계획·장문·대본·음성, 뮤즈: 문안·게시, 닷츠: 사실 검증·조사·이미지
function capabilityFocus() {
  return ['duet', 'muse', 'dots', 'gemini', 'grok'].map((r) => CAPABILITIES.roles[r].name + ': ' + CAPABILITIES.roles[r].focus).join(', ');
}
// 90일(review_days)이 지나면 운영 화면에 '역량표 재확인 필요'를 띄웁니다.
function capabilityReview(now = Date.now() / 1000) {
  const dates = [CAPABILITIES.checked, ...capabilityRoleKeys.map((r) => CAPABILITIES.roles[r].checked)];
  const oldest = Math.min(...dates.map((d) => Date.parse(d + 'T00:00:00Z') / 1000));
  const days = Math.max(0, Math.floor((now - oldest) / 86400));
  return { checked: CAPABILITIES.checked, days, stale: days > CAPABILITIES.review_days, review_days: CAPABILITIES.review_days };
}
