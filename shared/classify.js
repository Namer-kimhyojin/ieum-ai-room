// Plain script shared by the client and Worker. This is a deterministic hint,
// never an authorization decision. Only known terms are returned as evidence.
function ieumRoleAnalysis(title, source = '', requestedRoles = [], excludedRoles = []) {
  const labels = { duet: '듀엣', muse: '뮤즈', dots: '닷츠', pickle: '피클' };
  const workers = ['duet', 'muse', 'dots'];
  const allRoles = [...workers, 'pickle'];
  const names = {
    duet: /듀엣|\bduet\b/,
    muse: /뮤즈|\bmuse\b/,
    dots: /닷츠|\bdots\b/,
    pickle: /피클|\bpickle\b/,
  };
  const tasks = {
    duet: /기획|계획|준비|분석|일정|절차|할\s*일|체크리스트|실행|운영|프로젝트|회의|정리|요약|비교|전략|안배|추진|진행\s*순서|순서|차례|역할\s*분담|배치|안건|우선순위|담당\s*분배|누가\s*무엇을|docx|\b(?:plans?|planning|agenda|checklist|summar\w*)\b/,
    muse: /홍보|문안|안내문|공지문|뉴스레터|게시물|캡션|카피|글쓰기|초대장|포스터|보도자료|초안|콘텐츠|소셜|sns|블로그|광고|카드뉴스|문구|(?:초대|환영|소개|모집|짧은|독려하는|알림)\s*(?:메시지|글|편지|문자)|한\s*줄|인사말|전단|알리기|슬로건|pdf|\b(?:copywriting|draft|promotion|caption|invitation)\b/,
    dots: /검토|점검|검증|확인|팩트|사실|대조|검수|교정|오탈자|오타|오류|불일치|정확|수치|숫자|계산|검산|예산|비용|금액|장부|정산|영수증|합계|총액|더해|맞는지|맞나|일치|감사(?!합니다|드)|xlsx|\b(?:review|audit|check|verify|validat\w*)\b/,
  };
  const normalize = (v) =>
    String(v ?? '')
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, '');
  const requested = new Set();
  const blocked = new Set();
  const exclusive = new Set();
  const hints = new Map();
  const reasons = new Set();
  const conflicts = new Set();
  const instructions = new Set();
  function addRoles(list, set, label) {
    if (!Array.isArray(list) || list.some((role) => !allRoles.includes(role))) {
      conflicts.add('담당 역할을 확인하세요.');
      return;
    }
    for (const role of list) {
      set.add(role);
      reasons.add(labels[role] + ' · ' + label);
    }
  }
  addRoles(requestedRoles, requested, '사용자가 직접 지정');
  addRoles(excludedRoles, blocked, '사용자가 직접 제외');
  // Split on a denial, not just punctuation. “홍보 제외 예산 검토” contains
  // a negative and a positive instruction in the same short title.
  const denial =
    /제외(?:하고|해|한|하되)?|생략(?:하고|해)?|빼\s*(?:고|줘|주|줄|자|도|세요|십시오|요|$)|말고|아니라|없이|불필요|필요(?:가|는)?\s*(?:없|하지\s*않)|(?:하지|하지는|하지도|하지를|지)\s*(?:말|마|않)|금지|거부|비공개|차단|불허|안\s*(?:해도|할래|돼|함|한다|됩니다)|(?:안|못)\s*(?:맡|보내|넘기|공유|전달|허용)/g;
  const privateFields = new Set();
  const fieldRules = {
    title: /제목|행사명/,
    date: /일시|날짜|일자/,
    time: /일시|시간|시각/,
    place: /장소|주소|위치/,
    capacity: /정원|인원/,
    budget: /예산|금액|비용|금전/,
    items: /항목|내역|예산|단가|수량/,
    registration: /신청|접수|등록\s*방법|연락처|전화번호|이메일|개인\s*정보/,
    purpose: /목적|취지/,
    audience: /대상|명단|개인\s*정보/,
    schedule: /일정|시간표/,
    preparation: /준비/,
    manager: /담당자|성명|연락처|전화번호|이메일|개인\s*정보|이름/,
    notice: /문안|안내문|공지/,
    request: /원문|요청|개인\s*정보/,
  };
  const sharing = /공유|전송|전달|보내|공개|넘기|노출|제공|열람|반출|접근|허용/;
  const publish = /게재|게시(?!물)|발송|배포|업로드|결제/;
  const onlyWord = /^(?:에게|한테|로|으로)?만(?=$|[\s.,]|으로|해|검|맡|하|보|작성|정|진행|제작|확인|요청)/;
  function inspect(part, location, negative, denialWord = '') {
    const text = part.trim();
    const named = allRoles.filter((role) => names[role].test(text));
    const share = sharing.test(text) || /비공개|공유/.test(denialWord);
    // Distribution and drafting are separate duties. Only a ban on sharing
    // constrains read access, not “외부 게시와 발송은 하지 마”.
    if (negative && publish.test(text) && !share) {
      reasons.add('외부 게시·발송 등 요청에서 금지한 작업은 실행하지 않습니다.');
      return;
    }
    if (share) {
      const scope = text.replace(/(?:공유|열람|전달|허용)\s*대상/g, '공유');
      const fields = Object.keys(fieldRules).filter((field) => fieldRules[field].test(scope));
      if (negative) {
        for (const field of fields) privateFields.add(field);
        // The original instruction can contain a second copy of the private
        // value. Never offer it on a constrained assignment.
        if (fields.length) privateFields.add('request');
        // An unrestricted refusal is stronger than any inferred assignment.
        // In a role-specific refusal err on the side of excluding the role.
        const denied = named.length ? named : fields.length ? [] : allRoles;
        for (const role of denied) blocked.add(role);
        if (fields.length) reasons.add('명시된 자료는 공유 대상에서 제외합니다.');
        if (denied.length)
          reasons.add(
            named.length
              ? named.map((role) => labels[role]).join('·') + ' 공유 제외'
              : '외부 공유를 허용하지 않아 소유자가 직접 처리합니다.',
          );
        return;
      }
      const limit = /(?:^|[^0-9지])만(?=$|[\s.,]|공유|전달|전송|열람|공개|허용|제공|보내)/;
      if (limit.test(scope)) {
        if (named.length) {
          for (const role of allRoles) if (!named.includes(role)) blocked.add(role);
          for (const role of named) instructions.add(role);
          reasons.add('사용자가 지정한 수신자에게만 공유할 수 있습니다.');
        }
        if (fields.length) {
          for (const field of Object.keys(fieldRules)) if (!fields.includes(field)) privateFields.add(field);
          reasons.add('사용자가 명시한 항목만 공유할 수 있습니다.');
        }
        if (!named.length && !fields.length) {
          allRoles.forEach((role) => blocked.add(role));
          conflicts.add('공유 범위를 확인한 뒤 필요한 항목만 선택하세요.');
        }
        return;
      }
    }
    if (!text) return;
    if (negative && /(?:외부|다른|전체|모든)\s*(?:ai|앱|비서|담당)|자동\s*배정|외부\s*연결/.test(text)) {
      allRoles.forEach((role) => blocked.add(role));
      reasons.add('외부 담당자 배정 제외');
      return;
    }
    if (negative && named.length) {
      for (const role of named) {
        blocked.add(role);
        reasons.add(labels[role] + ' · ' + location + '에서 제외');
      }
      return;
    }
    if (named.length && !share) {
      if (/(?:듀엣|뮤즈|닷츠|피클)(?:에게|한테|으로|로)?만/.test(text)) {
        for (const role of allRoles) if (!named.includes(role)) blocked.add(role);
      }
      for (const role of named) {
        instructions.add(role);
        reasons.add(labels[role] + ' · ' + location + '에서 지정');
      }
    }
    // Ignore amounts or other supplied facts that are not a request for work.
    const fact =
      location === '본문' &&
      !/검토|점검|검증|확인|대조|맞는지|계산|오류|합계|정산|표|추가|작성|제작|만들|부탁|검산/.test(text);
    for (const role of workers) {
      let evidence = text;
      if (role === 'dots' && fact && !negative)
        evidence = text.replace(/(?:예산|금액|비용)(?:은|는|이|가|:)?\s*[\d,.]+\s*(?:천|만|억)?\s*원/g, '');
      const term = tasks[role].exec(evidence);
      if (!term) continue;
      const keyword = term[0].replace(/\s+/g, ' ').slice(0, 32);
      if (negative) {
        blocked.add(role);
        reasons.add(labels[role] + ' · ' + location + '의 ‘' + keyword + '’ 제외');
      } else {
        const allTerms = new RegExp(tasks[role].source, 'g');
        for (const match of evidence.matchAll(allTerms)) {
          // “예산 검토만” limits the second keyword, not the first.
          const tail = evidence.slice(match.index + match[0].length, match.index + match[0].length + 12);
          if (onlyWord.test(tail.split(/[\s·]/)[0])) exclusive.add(role);
        }
        if (!hints.has(role)) hints.set(role, location + '의 ‘' + keyword + '’');
      }
    }
  }
  const shareTerms =
    /듀엣|뮤즈|닷츠|피클|제목|정원|시각|장소|주소|시간|일시|날짜|예산|연락처|담당자|명단|신청\s*방법|금액|원문|공지|이름|인원|수량|단가|이메일|전화번호|요청|목적|준비|일정|문안|내역|대상/
      .source;
  const shareList = new RegExp('(' + shareTerms + ')\\s*[,，]\\s*(?=' + shareTerms + ')', 'g');
  for (const [value, location] of [
    [title, '제목'],
    [source, '본문'],
  ]) {
    const raw = normalize(value);
    const normalized = sharing.test(raw) || /비공개/.test(raw) ? raw.replace(shareList, '$1·') : raw;
    if (
      /제외하지|생략하지|빼지\s*(?:마|말)|금지하지|할지\s*(?:미정|고민)|(?:누가|어느\s*(?:앱|담당))\s*맡|할까[?？]/.test(
        normalized,
      )
    ) {
      conflicts.add('요청이 모호합니다. 담당과 제외 범위를 직접 확인하세요.');
    }
    for (const clause of normalized.split(
      /[\n;!?。]+|[.](?!\d)|[,，](?!\d)|(?:하되|작성하고|만들고|쓰고|검토하고|기획하고|요청하고|해\s*주고|맡기고|정리하고|하고\s+대신)\s+/,
    )) {
      let start = 0;
      for (const match of clause.matchAll(denial)) {
        inspect(clause.slice(start, match.index), location, true, match[0]);
        start = match.index + match[0].length;
      }
      inspect(clause.slice(start), location, false);
    }
  }
  // Structured choices override inference. A conflicting instruction requires
  // an explicit decision instead of falling through to another assistant.
  if (!requested.size) instructions.forEach((role) => requested.add(role));
  else if ([...instructions].some((role) => !requested.has(role))) {
    conflicts.add('선택한 담당과 글에 지정한 담당이 다릅니다.');
  }
  for (const role of requested) {
    if (blocked.has(role)) conflicts.add(labels[role] + ' 지정과 제외가 충돌합니다.');
  }
  if (exclusive.size && !requested.size) {
    for (const role of workers) if (!exclusive.has(role)) blocked.add(role);
    reasons.add('‘만’으로 한정한 범위에서 담당을 제안합니다.');
  }
  const allowed = (role) => !blocked.has(role) && (!requested.size || requested.has(role));
  const roles = allRoles.filter((role) => allowed(role) && (requested.has(role) || hints.has(role)));
  if (!requested.size) for (const role of roles) reasons.add(labels[role] + ' · ' + hints.get(role));
  if (!roles.length && !hints.size && !requested.size)
    reasons.add('분류 단서가 부족합니다. 필요한 담당을 직접 확인하세요.');
  return {
    roles,
    requested: [...requested],
    reasons: [...reasons],
    conflicts: [...conflicts],
    forbiddenRoles: allRoles.filter((role) => blocked.has(role)),
    forbiddenFields: [...privateFields],
    uncertain: (!hints.size && !requested.size) || !!conflicts.size,
  };
}

function suggestRoles(title, source = '') {
  const analysis = ieumRoleAnalysis(title, source);
  // Ordinary work shares the entire request, so it cannot safely infer a
  // recipient for a request that allows only selected fields.
  if (analysis.conflicts.length || analysis.forbiddenFields.length) return [];
  const workers = analysis.roles.filter((r) => r !== 'pickle');
  // Preserve the legacy fallback for unspecified tasks, never for an exclusion.
  if (!workers.length && !analysis.requested.length && !analysis.forbiddenRoles.length) return ['duet'];
  return workers;
}
