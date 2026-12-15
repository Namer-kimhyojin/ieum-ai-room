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
    duet: /기획|계획|준비|분석|일정|절차|할\s*일|체크리스트|실행|운영|프로젝트|회의(?!실)|목차|개요|진행안|배정안|배정표|시간\s*배분|큰\s*틀|정리|요약|비교|전략|안배|추진|진행\s*순서|순서|차례|역할\s*분담|배치|안건|우선순위|담당\s*분배|누가\s*무엇을|docx|\b(?:plans?|planning|agenda|checklist|summar\w*)\b/,
    muse: /홍보|문안|(?:안내|공지|초대|환영|소개|모집|감사|짧은|독려하는|알림)\s*(?:메시지|글|편지|문자|메일)|안내문|공지문|뉴스레터|게시물|캡션|카피|글쓰기|초대장|포스터|보도자료|초안|콘텐츠|소셜|sns|블로그|광고|카드뉴스|문구|한\s*줄|인사말|감사\s*인사|환영사|개회사|폐회사|축하사|격려사|전단|알리기|슬로건|pdf|\b(?:copywriting|draft|promotion|caption|invitation)\b/,
    dots: /검토|점검|검증|확인|팩트|사실|대조|검수|교정|오탈자|오타|오류|불일치|정확|수치|숫자|계산|검산|(?:비용|가격|금액|요금|단가)\s*차이|차액|예산|비용|금액|장부|정산|영수증|합계|총액|더해|맞는지|맞나|일치|(?:회계|재무|내부|외부|세무|행정|정기|국정|업무|특별)\s*감사|감사\s*(?:의견|결과|보고서|대상|증빙|실시|기준|대비)|감사를\s*(?:진행|실시)|xlsx|\b(?:review|audit|check|verify|validat\w*)\b/,
  };
  // A comparison of prices is a calculation. Other comparisons can still
  // be planning work, even when requested alongside a financial comparison.
  const priceComparison =
    /(?:비용|가격|단가|원가|금액|견적|요금|운임|수수료|이용료|재료비|인건비|교통비|배송비|제작비|임대료|대관료|금리|세율|연회비|총액)(?:을|를|끼리|의|도|만)?\s*(?:서로\s*)?비교/g;
  const context = [title, source].join(' ').normalize('NFKC');
  const moneyContext = /(?:\d|천|만|억)\s*원|가격|요금|비용|견적|단가|지출|원가/.test(context);
  const writingContext =
    /글|문장|표현|문체|말투|말씀|말을|읽기|읽는|라고\s*(?:붙|적|쓰)|딱딱해|[“‘"]|메시지|메일|편지|대본|대사|원고|낭독|읽을|붙일|적을|전하고|전할|문구|인사말/.test(
      context,
    );
  // Pair a task with its context. A number, a writing sample or the word
  // "twice" in the supplied facts is not, by itself, a request to do work.
  // Emit fixed descriptions, never the span of source material between cues.
  function intent(role, text) {
    if (
      role === 'duet' &&
      /(?:인원|인력|차량|좌석|담당자|직원|장비|구역|시간대|개인별|사람별|팀별|부서별)(?:을|를|도|별로|별|로)?\s*배정/.test(
        text,
      )
    )
      return '인력과 자원 배정';
    if (
      role === 'muse' &&
      (/공지(?:를|는|도|만)?\s*(?:작성|써|쓰|만들|올려)|공지에\s*(?:추가|넣|담|반영)(?!기\s*전)/.test(text) ||
        (writingContext && /풀어\s*(?:써|쓰|적어)/.test(text)))
    )
      return '독자용 문구 작성';
    if (role === 'duet' && /(?:순번|작업\s*순위)(?:을|를)?\s*(?:매겨|매기|정하|정해|짜|나누|나눠)/.test(text))
      return '작업 순번 지정';
    if (
      role === 'duet' &&
      /(?:구성|동선|흐름|시간표)(?:을|를|도|만)?\s*(?:잡아|정해|짜|나눠|설계|작성|만들)|(?:어떤|무슨)\s*흐름으로\s*(?:이끌|진행|이어)/.test(
        text,
      )
    )
      return '진행 방식 설계';
    if (
      role === 'duet' &&
      /(?:누가|각자|어디서|어디에서)\s*(?:무엇을|뭘|무슨\s*일을|어떤\s*일을)\s*(?:맡|할|하|분담)/.test(text)
    )
      return '역할 분담';
    if (
      role === 'muse' &&
      /(?:멘트|대사|대본|발언문|원고)(?:도|을|를|만)?\s*(?:부탁|써|쓰|작성|지어|만들|다듬|추천)/.test(text)
    )
      return '낭독용 문구 작성';
    if (
      role === 'muse' &&
      writingContext &&
      /(?:(?:기분|마음)\s*(?:안\s*상하게|상하지\s*않게)|상냥하게|다정하게|부드럽게|친절하게|공손하게|정중하게|따뜻하게|간결하게|자연스럽게|매끄럽게)\s*(?:다듬|고쳐|바꿔|표현|써)/.test(
        text,
      )
    )
      return '글의 어조 수정';
    if (
      role === 'muse' &&
      /(?:문장|한마디|표현|말투|문체|짧은\s*글|[두세네]\s*줄)(?:을|를|로|으로|만)?\s*(?:지어|지으|써|쓰|다듬|작성|만들|고쳐|바꿔|바꾸|추천|윤문|줄여)/.test(
        text,
      )
    )
      return '짧은 글 작성·수정';
    if (role !== 'dots') return '';
    if (/(?:셈|합산|수량|인원수|잔액)(?:이|가|은|는)?\s*(?:맞아|맞을|맞는|맞지|틀린|맞고)/.test(text))
      return '셈 확인';
    if (
      /차액|얼마(?:를|나)?\s*(?:아낄|절약|차이)|(?:어느\s*쪽이|어느\s*게)\s*(?:더\s*)?(?:저렴|싼지|싸|비싸|비싼지)/.test(
        text,
      ) ||
      (moneyContext &&
        /얼마(?:나)?\s*(?:더|덜)\s*(?:드는|드나|들지|들까|들어(?!가|오)|비싸|싸|저렴)/.test(text))
    )
      return '가격 차이 계산';
    if (
      /\d\s*(?:석|인승|명|자리|개|팀|대|매|권|인분)/.test(text) &&
      /(?:수용|탑승|태울|들어갈|넣을)(?:이|할)?\s*(?:가능|수\s*있|수\s*없)|(?:남는지|모자라|모자랄|충분한지|충분할까|부족한지|부족할까)/.test(
        text,
      )
    )
      return '수량과 수용 가능 여부 대조';
    if (
      /(?:결제|청구|요금|대금|이용료|값이|값을|지출|인출|출금|송금|차감|입금|납부|이체)/.test(text) &&
      /(?:두\s*번|이중|중복)\s*(?:찍|나간|빠져|빠진|반영|처리|청구|결제|인출|출금|송금|차감|입금|납부|이체)/.test(
        text,
      )
    )
      return '중복 거래 확인';
    return '';
  }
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
    /제외(?:하고|해|한|하되)?|생략(?:하고|해)?|건너\s*뛰(?:고|어|세요)?|빼\s*(?:고|줘|주|줄|자|도|세요|십시오|요|$)|말고|아니라|없이|불필요|필요(?:가|는)?\s*(?:없|하지\s*않)|(?:하지|하지는|하지도|하지를|지)\s*(?:말|마|않)|금지|거부|비공개|차단|불허|안\s*(?:해도|할래|돼|함|한다|됩니다)|(?:안|못)\s*(?:맡|보내|넘기|공유|전달|허용)/g;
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
      if (role === 'duet') evidence = evidence.replace(priceComparison, ' ');
      // In “광고 일정” the object of a request or exclusion is the schedule.
      // Keep both roles for an explicit list such as “광고와 일정”.
      if (role === 'muse')
        evidence = evidence.replace(/(?:홍보|광고|게시물|포스터|초대장)\s*(?=일정|계획|절차)/g, ' ');
      if (role === 'dots' && !negative)
        evidence = text.replace(
          /(?:예산|금액|비용)(?:에\s*(?:관한|대한))?\s*(?:얘기|이야기|논의|주제|안건)/g,
          '',
        );
      if (role === 'dots' && fact && !negative)
        evidence = evidence.replace(
          /(?:예산|금액|비용)(?:은|는|이|가|:)?\s*[\d,.]+\s*(?:천|만|억)?\s*원/g,
          '',
        );
      if (role === 'dots') evidence = evidence.replace(priceComparison, '금액 대조');
      const term = tasks[role].exec(evidence);
      const keyword = term ? term[0].replace(/\s+/g, ' ').slice(0, 32) : intent(role, evidence);
      if (!keyword) continue;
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
    const raw = normalize(value).replace(/(기분|마음)\s*상하지\s*않게/g, '$1 안 상하게');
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
