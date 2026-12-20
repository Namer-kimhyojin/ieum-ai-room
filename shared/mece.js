// 겹치지 않고 빠짐없는(MECE) 배정 · 화면과 서버가 같은 규칙을 씁니다.
// 한 비서 = 한 질문 · 한 관점. 경고는 등록을 막지 않고 피클·소유자에게 보여 주기만 합니다.
// 예: 듀엣 "일정과 예산" · 닷츠 "일정과 예산 확인" → 겹침 경고 · 담당 5명 → 권장 3명 초과 경고
const meceCap = 3;
const meceCharters = {
  pickle: { question: '무엇을 결정하면 되나?', perspective: '조정·종합', deliverable: '질문 나누기 → 배정 → 최종 보고', must_not: '담당 결과를 대신 작성' },
  duet: { question: '어떻게 할까?', perspective: '구조·절차·논리', deliverable: '계획표·단계·위험 목록', must_not: '사실 판정, 최종 게시 문안' },
  muse: { question: '어떻게 말할까?', perspective: '독자·어조·표현', deliverable: '게시·제출 문안', must_not: '새 사실 추가, 계획 변경' },
  dots: { question: '맞는가?', perspective: '검증(맞음·틀림·확인 불가와 출처)', deliverable: '주장별 판정표', must_not: '새 아이디어 제안' },
  gemini: { question: '무엇이 더 있나?', perspective: '탐색(최신 1차 자료·대안·사례)', deliverable: '출처 붙은 자료 목록과 대안 2~3개', must_not: '여론 추정, 결론 내리기' },
  grok: { question: '사람들은 어떻게 반응하나?', perspective: '여론·화제(실시간)', deliverable: '표본 수·수집 시각·비율이 있는 반응 요약', must_not: '사실 판정, 계획 세우기' },
};
// 역할 밖 일을 맡긴 지시를 찾는 낱말. 예: 그록에게 "가격이 맞는지 검증" → 사실 판정은 닷츠 몫
const meceOutside = {
  duet: [/(?:사실|수치|날짜)\s*(?:확인|검증|대조)/, '사실·수치 검증은 닷츠가 맡습니다.'],
  muse: [/(?:검증|사실\s*확인|조사)/, '검증·조사는 닷츠·제미나이가 맡습니다.'],
  dots: [/(?:아이디어|기획|제안|문안\s*작성)/, '아이디어·기획은 듀엣, 문안은 뮤즈가 맡습니다.'],
  gemini: [/(?:여론|반응|댓글)/, '사람들 반응은 그록이 맡습니다.'],
  grok: [/(?:검증|맞는지|사실\s*확인|팩트)/, '사실 판정은 닷츠가 맡습니다.'],
};
const meceFields = { question: 300, deliverable: 200, perspective: 100, must_not: 200 };
const meceNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
// 지시가 글 한 줄이면 그대로, 질문표 항목이면 한 줄로 이어 붙입니다.
function meceTaskText(t) {
  if (typeof t === 'string') return t;
  if (!t || typeof t !== 'object') return '';
  return [
    t.question && '질문: ' + t.question,
    t.deliverable && '산출물: ' + t.deliverable,
    t.perspective && '관점: ' + t.perspective,
    t.must_not && '하지 말 것: ' + t.must_not,
  ].filter(Boolean).join(' · ');
}
function meceQuestion(t) {
  return typeof t === 'string' ? t : t?.question || '';
}
// 글자 두 개씩 묶은 조각의 겹침 비율(자카드). 띄어쓰기·문장부호·흔한 요청어는 뺍니다.
function meceGrams(s) {
  const plain = String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/해\s*주세요|해주세요|하세요|해\s*줘|주세요|확인|정리|검토|작성/g, ' ')
    .replace(/[^0-9a-z가-힣]+/g, '');
  const out = new Set();
  for (let i = 0; i + 1 < plain.length; i++) out.add(plain.slice(i, i + 2));
  return out;
}
function meceSimilar(a, b) {
  const x = meceGrams(a),
    y = meceGrams(b);
  if (x.size < 3 || y.size < 3) return 0;
  let both = 0;
  for (const g of x) if (y.has(g)) both++;
  return both / (x.size + y.size - both);
}
// roles: 배정한 담당 · tasks: { 역할: 글 | {question, deliverable, perspective, must_not, after} }
// 반환: [{ code, roles, message }] · 비어 있으면 경고 없음
function meceCheck(roles, tasks) {
  const workers = (Array.isArray(roles) ? roles : []).filter((r) => r !== 'pickle');
  const t = tasks && typeof tasks === 'object' ? tasks : {};
  const out = [];
  if (workers.length > meceCap)
    out.push({
      code: 'over_cap',
      roles: workers,
      message: '담당 ' + workers.length + '명 · 권장 ' + meceCap + '명 이하입니다. 질문이 서로 다를 때만 늘리세요.',
    });
  const given = workers.filter((r) => meceQuestion(t[r]).trim());
  for (let i = 0; i < given.length; i++)
    for (let j = i + 1; j < given.length; j++) {
      const a = given[i],
        b = given[j],
        s = meceSimilar(meceQuestion(t[a]), meceQuestion(t[b]));
      if (s >= 0.5)
        out.push({
          code: 'overlap',
          roles: [a, b],
          message: meceNames[a] + '·' + meceNames[b] + ' 지시가 같은 내용을 묻습니다(겹침 ' + Math.round(s * 100) + '%). 질문을 나누거나 한 명에게 맡기세요.',
        });
    }
  if (given.length && given.length < workers.length) {
    const missing = workers.filter((r) => !given.includes(r));
    out.push({
      code: 'no_question',
      roles: missing,
      message: missing.map((r) => meceNames[r]).join('·') + '에게 질문이 없어 기본 역할로 진행합니다. 빠진 질문이 없는지 확인하세요.',
    });
  }
  for (const r of given) {
    const rule = meceOutside[r];
    // '하지 말 것'은 빼고 질문·산출물만 봅니다. 예: 닷츠 "하지 말 것: 새 제안"은 역할 밖이 아님
    const asked = typeof t[r] === 'string' ? t[r] : [t[r].question, t[r].deliverable].filter(Boolean).join(' ');
    if (rule && rule[0].test(asked)) out.push({ code: 'outside', roles: [r], message: meceNames[r] + ' 지시가 역할 밖입니다. ' + rule[1] });
  }
  return out;
}
// 질문표 항목 검사 · 잘못되면 오류 문구, 맞으면 null
function meceTaskError(v, role, selected) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return '질문표 항목 형식을 확인하세요.';
  for (const k of Object.keys(v)) if (!(k in meceFields) && k !== 'after') return '질문표 항목에 쓸 수 없는 칸이 있습니다: ' + k;
  if (typeof v.question !== 'string' || !v.question.trim()) return '질문표 항목마다 질문(question)을 적어 주세요.';
  for (const [k, max] of Object.entries(meceFields))
    if (v[k] !== undefined && (typeof v[k] !== 'string' || v[k].trim().length > max)) return k + '는 ' + max + '자 이내 글로 적어 주세요.';
  if (v.after !== undefined) {
    if (!Array.isArray(v.after) || new Set(v.after).size !== v.after.length) return '선행(after)은 역할 목록으로 적어 주세요.';
    if (v.after.some((k) => k === role || !selected.includes(k))) return '선행(after)에는 선택한 다른 담당만 넣을 수 있습니다.';
  }
  return null;
}
// 선행 관계에 순환이 있으면 true · 예: 듀엣 after 닷츠, 닷츠 after 듀엣
function meceCycle(tasks) {
  const after = (r) => (tasks[r] && typeof tasks[r] === 'object' && tasks[r].after) || [];
  const seen = {};
  const visit = (r) => {
    if (seen[r] === 1) return true;
    if (seen[r] === 2) return false;
    seen[r] = 1;
    const bad = after(r).some(visit);
    seen[r] = 2;
    return bad;
  };
  return Object.keys(tasks).some(visit);
}
