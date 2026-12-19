// Plain script shared by the client and Worker. This is a deterministic hint,
// never an authorization decision. Only known terms are returned as evidence.
function ieumRoleAnalysis(title, source = '', requestedRoles = [], excludedRoles = []) {
  const labels = { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록', pickle: '피클' };
  const workers = ['duet', 'muse', 'dots', 'gemini', 'grok'];
  const allRoles = [...workers, 'pickle'];
  const names = {
    duet: /듀엣|\bduet\b/,
    muse: /뮤즈|\bmuse\b/,
    dots: /닷츠|\bdots\b/,
    gemini: /제미나이|재미나이|제미니|\bgemini\b/i,
    grok: /그록|\bgrok\b/i,
    pickle: /피클|\bpickle\b/,
  };
  const tasks = {
    duet: /기획|계획|준비|분석|일정|절차|할\s*일|체크\s*리스트|단계별|로드맵|업무\s*분장|분담표|진행표|순서도|시간표|차례표|구성안|업무\s*분담|실행안|실행|운영(?!\s*(?:시간|일자|기간|요일|비|자|팀|진))|프로젝트|회의(?!실|\s*(?:참석자|참가자|안내|공지|초대|장소|링크|비|수당))|목차|개요|진행안|배정안|배정표|시간\s*배분|큰\s*틀|정리|요약|비교|전략|안배|추진|진행\s*순서|순서|차례|역할\s*분담|배치|안건|우선순위|담당\s*분배|누가\s*무엇을|docx|\b(?:plans?|planning|agenda|checklist|summar\w*)\b/,
    muse: /홍보|문안|(?:안내|공지|초대|환영|소개|모집|감사|짧은|독려하는|알림)\s*(?:메시지|글|편지|문자|메일)|안내\s*문(?!의)|공지\s*문(?!의)|공고문|사과문|해명문|축사|축하\s*인사|홍보물|초청장|뉴스레터|게시물|캡션|카피|글쓰기|초대장|포스터|보도자료|초안|콘텐츠|소셜|sns|블로그|광고|카드뉴스|문구|한\s*줄|인사말|감사\s*인사|환영사|개회사|폐회사|축하사|격려사|전단|알리기|슬로건|pdf|\b(?:copywriting|draft|promotion|caption|invitation)\b/,
    dots: /검토|점검|검증|확인|팩트|사실|대조|검수|교정|오탈자|오타|맞춤법|띄어쓰기|오류|산출(?!물)|재계산|과다\s*청구|잔액|잔돈|평균값|할인액|누락|모순|엇갈리|상충|틀린\s*(?:점|곳|부분|대목|수|내용|표기)|불일치|정확|수치|숫자|계산|검산|(?:비용|가격|금액|요금|단가)\s*차이|차액|예산|비용|금액|장부|정산|영수증|합계|총액|더해|맞는지|맞을까|맞을지|틀렸는지|맞나|일치|(?:회계|재무|내부|외부|세무|행정|정기|국정|업무|특별)\s*감사|감사\s*(?:의견|결과|보고서|대상|증빙|실시|기준|대비)|감사를\s*(?:진행|실시)|xlsx|\b(?:review|audit|check|verify|validat\w*)\b/,
    // 제미나이는 이름으로 지정하거나 피클이 고를 때만 배정합니다(키워드 자동 추천 없음).
    gemini: /(?!)/,
    grok: /(?!)/,
  };
  // A comparison of prices is a calculation. Other comparisons can still
  // be planning work, even when requested alongside a financial comparison.
  const priceComparison =
    /(?:비용|가격|단가|원가|금액|견적|요금|운임|수수료|이용료|재료비|인건비|교통비|배송비|제작비|임대료|대관료|금리|세율|연회비|총액)(?:을|를|끼리|의|도|만)?\s*(?:서로\s*)?비교/g;
  const context = [title, source].join(' ').normalize('NFKC');
  const moneyContext = /(?:\d|천|만|억)\s*원|가격|요금|비용|견적|단가|지출|원가/.test(context);
  const quantitativeContext = /\d/.test(context);
  const recordContext =
    /(?:명단|내역|목록|항목|기록|자료|문서|표|일시|날짜|시간|이름|내용|문장|숫자|청구|거래|주문|기재|원본|원문|데이터|서류|대장|사람|인원)/.test(
      context,
    );
  const writingContext =
    /글|문장|표현|문체|말투|말씀|말을|말할\s*내용|전할\s*말|읽기|읽는|라고\s*(?:붙|적|쓰)|단톡방|메신저|채팅방|카톡|한마디|공지|안내문|어조|인삿말|[“‘"]|메시지|메일|편지|대본|대사|원고|낭독|읽을|붙일|적을|전하고|전할|문구|인사말/.test(
      context,
    );
  // A request to suggest words differs from a check of what was said.
  const speechRequest =
    /(?:뭐라(?:고)?|무어라(?:고)?|무슨\s*말을?|어떤\s*말(?:로|을)?|어떻게)\s*(?:(?:말씀|말|인사|소개|답변?|답장|안내|설명|공지|표현)(?:을|를)?\s*(?:드리면|드릴|드려야|드리는\s*게|전할|전하면|하면|할까|할지|해야|하는\s*게|건네면|꺼내면)|쓰면|써야|쓸지|쓸까|적으면|적을지|적을까)/;
  // A procedural label or lesson topic may include words used for
  // verification. Remove just the label, not an adjacent check request.
  function verificationEvidence(text) {
    return text
      .replace(
        /(?:출석|출결|신분증?|본인|신원|인적\s*사항|접수|신청|참석|예약|입장권|승차권|이용권|차표|티켓|좌석|수강증|참가증|신청자|명찰|초대장)\s*(?:확인|점검)(?=\s*(?:부터|까지|에서|후|뒤|다음|절차|단계|과정|업무|창구|데스크|담당|순서|및|[와과]|\s*에\s*이어))/g,
        ' ',
      )
      .replace(
        /(?:예산|금액|비용|가격|수치|숫자|합계|영수증|장부|정산|계산|검산)(?:안|표|서)?(?:을|를|의|에\s*대한|에\s*관한)?\s*(?:(?:직접\s*)?(?:정해|세워|다뤄|작성해|편성해|계산해|짜|관리해|살펴|비교해)\s*보는|(?:계산|비교|검산|편성|선택|관리|산정|작성|정리|결정|연습)(?:을|를)?(?:\s*하는)?|짜기|세우기|알아보기|배우기|다루는|배우는|정하는|짜는)?\s*(?:(?:법|방법)(?:을\s*배우는)?\s*)?(?:무료\s*|체험\s*|입문\s*|기초\s*)?(?=수업|교실|강의|교육(?!비)|특강|강좌|워크숍|실습|세미나|강연|연수)/g,
        ' ',
      );
  }
  // Pair a task with its context. A number, a writing sample or the word
  // "twice" in the supplied facts is not, by itself, a request to do work.
  // Emit fixed descriptions, never the span of source material between cues.
  const formDesign =
    /(?:양식|서식|템플릿|항목|입력란|신청서|신청\s*폼)(?:을|를|은|는|도|만)?\s*(?:새로\s*|다시\s*)?(?:구성|설계|정해|짜|만들|만드|작성|배치|고안)/;
  function intent(role, text) {
    if (role === 'duet' && formDesign.test(text)) return '서식과 항목 구성';
    if (
      role === 'muse' &&
      /(?:알릴|보낼|전할|들려줄|띄울|올릴|붙일|실을|게재할|안내할|알려\s*줄)\s*(?:짧은\s*)?(?:한두|두세|서너|한|두|세|네|몇|\d+)\s*(?:줄|문장|마디|단락)/.test(
        text,
      )
    )
      return '짧은 알림 문장 작성';
    if (
      role === 'dots' &&
      /(?:잘못된|잘못\s*(?:쓴|적은|적힌|기재된|입력된|표기된)|틀린|다른)\s*(?:곳|부분|점|항목|대목|표기|문장|내용|기록|연락처|이름|일자|날짜|시각|주소|장소)(?:을|를|이|만|도)?\s*(?:짚|찾|검|골라|비교|알려|밝혀)/.test(
        text,
      )
    )
      return '오류와 차이 확인';
    if (
      role === 'duet' &&
      /(?:거쳐야|먼저\s*해야|시작하면|뭐부터|무엇부터|어디서부터|어떻게\s*(?:꾸리|진행|준비|시작|나누|배분|구성))|(?:언제|누구|무엇|뭘|어디|어떤\s*일)(?:을|를|가|서|부터)?\s*(?:먼저|시작|맡|배치|진행|해야|하면|손대)|(?:역할|업무|일감|작업|담당|시간|조|\d+\s*분)(?:은|는|도|을|를|별로)?\s*(?:어떻게\s*)?(?:나눠|나누|분배|짜|정해|배분)|(?:단계|구성|진행|경로|절차|방안|동선|순서)(?:을|를|도|만)?\s*(?:설계|구상|제안|짜|잡아|알려|세워|나눠|정해)|(?:순서|흐름|단계|우선순위)(?:를|대로|별로)?\s*(?:잡|세|얘기|나열|적|설명|목록)/.test(
        text,
      )
    )
      return '진행 계획과 역할 분담';
    if (
      role === 'muse' &&
      (speechRequest.test(text) ||
        /(?:말문|첫마디|첫\s*인사|인사말|환영의\s*말|인사\s*한마디)(?:을|를|는|도|만)?\s*(?:어떻게|써|적어|지어|다듬|뽑아|준비해|부탁|추천)/.test(
          text,
        ))
    )
      return '전할 말과 답변 작성';
    if (
      role === 'muse' &&
      /(?:공고|공지|알림|초대|안내|축하|감사|홍보|모집)(?:를|을|도|는|만|용)?\s*(?:글|문장|메시지|메일|문자|멘트|이메일|카톡|게시글|포스터|방송|카드|배너)|(?:메시지|문자|이메일|메일|편지|환영|축하|사과|인사|안내|공지|모집|용|홍보|소개)\s*(?:한|두|세|네|다섯|[1-9])\s*(?:마디|줄|문장|통|자|개|단락)|(?:문장|문구|말투|글|문자|메시지|언어|초대|홍보|호소|소개|게시판|첫인사|마지막\s*인사|권유|알림|안내|공지)(?:를|을|도|는|만|용|에)?\s*(?:한|두|세)?\s*(?:줄|문장)?(?:로|으로)?\s*(?:정중하게|친근하게|짧게|간단히|눈에\s*띄게|따뜻하게|부드럽게|쉽게)\s*(?:써|보이|적|작성|바꿔|변경|다듬|손봐|고쳐|줄여|부탁|알려)/.test(
        text,
      )
    )
      return '안내와 홍보용 표현 작성';
    if (
      role === 'muse' &&
      /(?:안내|공지|공고|축하|안부|독려|초대|모집|인사|첫인사|끝인사|소식|멘트|제목|문장|알림|문자|메시지|이?메일|편지|글|글귀|원고|표현|말투|한마디|두세\s*줄|카톡|단톡방)(?:를|을|는|은|만|도|로|으로|에|용|처럼|처럼만|에다|씩|한\s*통|두\s*개)?\s*(?:짧게\s*|새로\s*|다시\s*)?(?:써|쓰|작성|적어|지어|지으|만들|바꿔|다듬|고쳐|고치|풀어|올려|제안|부탁|추천|붙일|싣|보낼|올릴|줄여|뽑아|한\s*줄|두\s*문장)/.test(
        text,
      )
    )
      return '독자에게 전할 글 작성';
    if (
      role === 'muse' &&
      writingContext &&
      /(?:윤문|말투로|문체로|톤으로|어조로|읽기\s*(?:좋|편)|쉽게\s*풀|부담\s*없게\s*(?:다듬|바꿔)|눈길을?\s*끌|(?:딱딱하게|어색하게|사무적으로|무뚝뚝하게|건조하게|매끄럽게|다정하게|자연스럽게|부드럽게|친근하게|공손하게|정중하게|예의\s*있게|편안하게)(?:\s*(?:좀|다시|고쳐서|풀어서|말을))?\s*(?:손(?:봐|질)|고쳐|다듬|순화|바꿔|바꾸|풀어|표현|적어|만들|고치|써|부탁))/.test(
        text,
      )
    )
      return '문장과 표현 다듬기';
    if (
      role === 'dots' &&
      recordContext &&
      /(?:겹치|겹친|빠진|빠졌|누락|중복|틀린|틀렸|잘못(?:된|\s*적|\s*들어)|다른\s*(?:부분|점|곳)|다른지|같은지|차이가\s*나|차이점|어긋|앞뒤가|맞지\s*않)/.test(
        text,
      )
    )
      return '자료 간 차이와 누락 대조';
    if (
      role === 'dots' &&
      quantitativeContext &&
      /(?:몇\s*(?:명|번|회|대|개|석|팀|장|박스|상자|퍼센트|프로|분|시간|일|원|조)|얼마(?:나|인지|씩|가|를|야|죠|예요|까요|일까|일지|가량)?\s*(?:남|모자|들(?!어가|어오)|되|부족|필요|씩|일|예|야|$)|(?:남은|부족한|모자란|합친|남는|더한)\s*(?:자리|인원|금액|양|수량)|(?:더하|나누|곱하|빼|합치)면\s*(?:총|모두|전부|몇|얼마)|(?:전부|모두|다)\s*(?:탈|앉을|들어갈|받을|처리할)\s*수\s*있)/.test(
        text,
      )
    )
      return '수량 및 금액 산정';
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
    /제외(?:하고|해|한|하되)?|생략(?:하고|해)?|건너\s*뛰(?:고|어|세요)?|빼\s*(?:고|줘|주|줄|자|도|세요|십시오|요|야|기로|놓|면|$)|말고|아니라|없이|불필요|필요(?:가|는)?\s*(?:없|하지\s*않)|(?:하지|하지는|하지도|하지를|지)\s*(?:말|마|않)|금지|거부|비공개|차단|불허|(?<![가-힣])안\s*(?:해도|할래|돼|함|한다|됩니다|해(?:요|도|$)|할게|할\s*거|할\s*필요|하겠|맡겨|시켜|시킬|하는\s*걸로)|제작\s*중지|패스|(?:는|은)\s*(?:됐고|됐어|됐습니다|나중에)|보류|(?:안|못)\s*(?:맡|보내|넘기|공유|전달|허용)/g;
  // Owner-only work must not silently fall through to ordinary Duet routing.
  const self =
    /(?:(?:내가|제가|나\s*혼자|저\s*혼자|본인이|소유자가)(?:\s*직접|\s*따로|\s*혼자)?\s*(?:처리|담당|작성|준비|기획|진행|만들|검토|검산|확인|정리|검증|계산|수정|할|하|맡|쓸|쓰|알아서)|직접\s*처리\s*$|직접\s*(?:[가-힣]{1,6})?(?:할게|할래|하겠|합니다|하니|할\s*테니|할\s*거|맡을게|쓸게|볼게))/;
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
    if (negative && publish.test(text) && !share && !named.length) {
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
    if (
      negative &&
      /(?:누구|아무|어느|어떤)(?:에게도|한테도|도|\s*(?:앱|비서|담당|인공지능|에이전트|ai)(?:도|에게도|한테도)?)/.test(
        text,
      )
    ) {
      allRoles.forEach((r) => blocked.add(r));
      reasons.add('다른 담당에게 배정하지 않도록 요청했습니다.');
      return;
    }
    if (
      negative &&
      /(?:외부|다른|전체|모든)\s*(?:ai|앱|비서|담당|에이전트|사람)|자동\s*배정|외부\s*연결|(?:^|\s)(?:다|모두|전부)\s*(?:배정|제외|빼)/.test(
        text,
      )
    ) {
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
    const compareRecords =
      /비교/.test(text) &&
      /명단|수치|금액|내역|차이점|누락|기록|두\s*표|수량|원본|날짜|기재|수입|지출|단가|인원|견적|기준표|원문|실제/.test(
        text,
      );
    for (const role of workers) {
      let evidence = role === 'dots' && !negative ? verificationEvidence(text) : text;
      // In a rewrite, quoted text supplies wording, not new tasks. Apply
      // this only to hints, after explicit permissions and exclusions.
      if (!negative && /다듬|윤문|순화|고쳐|바꿔|바꾸|손봐|풀어\s*써/.test(text))
        evidence = evidence.replace(/“[^”\n]*”|‘[^’\n]*’|"[^"\n]*"/g, '문장');
      // Designing a form and checking its filled-in figures are distinct.
      if (role !== 'duet' && formDesign.test(evidence))
        evidence = evidence.replace(
          /(?:예산|정산|청구|지출|결산|거래|계산|영수증|홍보|광고)(?:서|표|내역서)?\s*(?=양식|서식|템플릿|신청서)/g,
          ' ',
        );
      // Quoted or existing documents are often sources for a check, not
      // an additional request to create the same document from scratch.
      if (
        !negative &&
        role !== 'dots' &&
        /검토|검증|검산|확인|맞는지|교정|오탈자|대조|오류|정확|불일치|누락|잘못(?:된|\s*적힌)\s*(?:부분|항목|점|곳|내용|표기|연락처|날짜)/.test(
          text,
        )
      ) {
        evidence = evidence.replace(
          /(?:안내문|공지문|포스터|초대장|홍보물|시간표|일정표|운영계획서|계획서|기획안|발표자료|보고서|회의록|문구|원고|초안|정리한\s*자료|정리된\s*자료)(?:에서|속|상의|에|의|에\s*적힌|을|를)?(?=\s*(?:검토|대조|검증|확인|검산|검수|교정|일시|날짜|금액|비용|사실|수치|오탈자|오류|오타|적힌|쓰인|있는|기재된|표기된|맞춤법|잘못|명시된))/g,
          ' ',
        );
      }
      if (role === 'duet' && !negative) {
        evidence = evidence.replace(
          /(?:일정|계획|시간표|회의|운영|배정|준비)(?:은|는|이|가|을|를)?\s*(?:이미\s*)?(?:기존|그대로|변경\s*없이|유지|확정|끝났|마쳤|완료|정해졌|정했|정해진|잡혔|잡아\s*뒀)/g,
          ' ',
        );
      }
      if (role === 'duet' && compareRecords) evidence = evidence.replace(/비교/g, ' ');
      if (role === 'duet')
        evidence = evidence
          .replace(priceComparison, ' ')
          .replace(
            /(?:\d+|(?:^|[^가-힣])(?:한두|두세|서너|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열|여러|몇))\s*차례(?!표)|뒷정리|정리\s*정돈/g,
            ' ',
          );
      // In “광고 일정” the object of a request or exclusion is the schedule.
      // Keep both roles for an explicit list such as “광고와 일정”.
      if (role === 'muse')
        evidence = evidence.replace(/(?:홍보|광고|게시물|포스터|초대장)\s*(?=일정|계획|절차)/g, ' ');
      if (role === 'dots' && !negative)
        evidence = evidence.replace(
          /(?:예산|금액|비용)(?:에\s*(?:관한|대한))?\s*(?:얘기|이야기|논의|주제|안건)/g,
          '',
        );
      if (role === 'dots' && fact && !negative)
        evidence = evidence.replace(
          /(?:예산|금액|비용)(?:은|는|이|가|:)?\s*[\d,.]+\s*(?:천|만|억)?\s*원/g,
          '',
        );
      if (role === 'dots') evidence = evidence.replace(priceComparison, '금액 대조');
      if (role === 'dots' && compareRecords) evidence = evidence.replace(/비교/g, '대조');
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
          if (onlyWord.test(tail.split(/[\s·]/)[0])) {
            exclusive.add(role);
            // '계획과 홍보만' limits both members of the list.
            const joined = evidence
              .slice(0, match.index)
              .match(/([가-힣a-z]+)(?:와|과|및|하고|이랑|랑|·)\s*$/);
            if (joined) for (const k of workers) if (tasks[k].test(joined[1])) exclusive.add(k);
          }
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
    const raw = normalize(value)
      .replace(/(기분|마음)\s*상하지\s*않게/g, '$1 안 상하게')
      .replace(
        /(?:딱딱하지|무뚝뚝하지|어색하지|거칠지|불쾌하지|부담스럽지|퉁명스럽지|차갑지|사무적이지|건조하지)\s*않게/g,
        '부드럽게',
      )
      .replace(
        /(?:혼동|실수|오해|혼선|착오|차질|누락|부담|오류|오타|빠짐|문제|무리|불편|비용\s*부담)\s*없이/g,
        ' ',
      )
      .replace(
        /(?:틀린|빠진|잘못된|겹친)\s*(?:게|곳|부분|항목|내용|사람|점|것)(?:은|이)?\s*없(?:나|는지)/g,
        '오류 확인',
      )
      .replace(/(?:맞지|일치하지)\s*않(?:는|은)\s*(?:항목|것|곳|내용|부분|점)/g, '불일치');
    const normalized =
      sharing.test(raw) || /비공개/.test(raw)
        ? raw.replace(shareList, '$1·')
        : raw.replace(
            /(듀엣|뮤즈|닷츠|피클|\bduet\b|\bmuse\b|\bdots\b|\bpickle\b)\s*[,，]\s*(?=듀엣|뮤즈|닷츠|피클|duet|muse|dots|pickle)/g,
            '$1·',
          );
    if (
      /제외하지|생략하지|빼지\s*(?:마|말)|금지하지|(?:듀엣|뮤즈|닷츠|피클)(?:와|과|이랑|랑)?\s*(?:듀엣|뮤즈|닷츠|피클)\s*중|(?:듀엣|뮤즈|닷츠|피클)\s*(?:혹은|아니면|또는)|(?:맡길지|할지|정할지|제외할지)\s*(?:미정|고민)|(?:누가|어느\s*(?:앱|담당))\s*맡|할까[?？]/.test(
        normalized.replace(speechRequest, ' '),
      )
    ) {
      conflicts.add('요청이 모호합니다. 담당과 제외 범위를 직접 확인하세요.');
    }
    // Keep the verb with its object. Dropping “계산하고” or “작성하고”
    // would lose the first request in a compound instruction.
    const clauses = normalized.replace(
      /((?:작성|검토|기획|요청|설계|배정|정리|계산|구성|수정|검증|확인|비교|검산|준비|점검|검수|대조|제작|분담|배분|진행|산출|분석)(?:하고|하되)|만들고|쓰고|짜고|정하고|해\s*주고|맡기고|할\s*테니|할게요?|하겠습니다|할\s*거니까)\s+/g,
      '$1\n',
    );
    for (const clause of clauses.split(/[\n;!?。]+|[.](?!\d)|[,，](?!\d)|(?:하되|하고\s+대신)\s+/)) {
      if (
        self.test(clause) &&
        !sharing.test(clause) &&
        !/(?:내가|제가)\s*(?:할|해야\s*할|하고\s*싶은)\s*말/.test(clause)
      ) {
        const namedTask = workers.some((k) => tasks[k].test(clause) || names[k].test(clause));
        if (namedTask) inspect(clause, location, true);
        else {
          allRoles.forEach((r) => blocked.add(r));
          reasons.add('소유자가 직접 처리합니다.');
        }
        continue;
      }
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
  if (!roles.length && !hints.size && !requested.size && !blocked.size)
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
  // 결과물 단서(이미지·음성·조사·대본)는 역량표의 1순위 담당을 더합니다. 지정·제외한 담당은 그대로 지킵니다.
  // 예) '홍보 포스터 이미지 만들어 줘' → 뮤즈(문안) + 닷츠(이미지).
  if (!analysis.requested.length)
    for (const role of ieumDeliverableRoles(title, source))
      if (!workers.includes(role) && !analysis.forbiddenRoles.includes(role)) workers.push(role);
  // Preserve the legacy fallback for unspecified tasks, never for an exclusion.
  if (!workers.length && !analysis.requested.length && !analysis.forbiddenRoles.length) return ['duet'];
  return ['duet', 'muse', 'dots', 'gemini', 'grok'].filter((r) => workers.includes(r));
}
// 결과물 종류 단서. 권한 결정이 아니라 추천용 힌트입니다.
// 예) '포스터 이미지' → image, '10분 팟캐스트' → script·audio, '그림 말고 문안만' → 없음, '팟캐스트 대본만' → script.
const ieumDeliverableCues = [
  ['image_edit', /(?:이미지|사진|그림)\s*(?:을|를)?\s*(?:편집|보정|합성|배경\s*제거)|누끼/],
  // '그림자', '브랜드·기업 이미지(개선)', '참고 이미지 첨부'는 만들 결과물이 아니므로 뺍니다.
  ['image', /(?<!(?:브랜드|기업|회사|기관|도시|국가|대외|참고|첨부)\s*)이미지(?!\s*(?:(?:을|를)\s*)?(?:개선|제고|관리|전략|쇄신|첨부|참고|참조))|그림(?!자)|일러스트|삽화|썸네일|배너|포스터(?!\s*(?:문안|문구|카피|글|원고|검토))|\b(?:image|illustration|thumbnail)\b/],
  ['audio', /팟캐스트|음성\s*파일|오디오|녹음\s*파일|mp3|m4a|나레이션\s*(?:파일|녹음)|\b(?:podcast|audio)\b/],
  ['script', /대본|팟캐스트|나레이션|\b(?:podcast|script)\b/],
  // '출처'만으로는 조사로 보지 않습니다(예: '출처: 내부 회의 메모'). '출처를 붙여·달아·찾아'처럼 요청할 때만.
  ['research', /리서치|출처\s*(?:(?:을|를)\s*)?(?:붙|달|찾|조사|밝|표기|명시|확인)|(?:자료|시장|사례|현황|동향|웹)\s*조사|조사해|조사\s*(?:보고서|자료)|최신\s*동향|\bresearch\b/],
  ['slides', /발표\s*자료|슬라이드|pptx?\b|프레젠테이션/],
  ['sheet', /엑셀|xlsx|스프레드\s*시트|표로\s*정리/],
  ['video', /(?:영상|동영상|비디오|숏폼|릴스)\s*(?:을|를)?\s*(?:제작|만들|편집|생성)|\bvideo\b/],
];
function ieumDeliverableHints(title, source = '') {
  const text = [title, source].join(' ').normalize('NFKC').toLowerCase();
  const negation = '\\s*(?:은|는|이|가|을|를|도)?\\s*(?:말고|빼고|제외|없이|필요\\s*없|생략)';
  const kinds = [];
  for (const [kind, cue] of ieumDeliverableCues) {
    if (!cue.test(text)) continue;
    // 모든 언급이 부정이면 뺍니다. 예) '그림 말고 문안만'
    const all = text.match(new RegExp(cue.source, 'g')) || [];
    const denied = text.match(new RegExp('(?:' + cue.source + ')' + negation, 'g')) || [];
    if (denied.length >= all.length) continue;
    if (kind === 'audio' && /대본\s*만|음성\s*(?:은|는)?\s*(?:말고|빼고|없이)/.test(text) && !/음성\s*파일|mp3|m4a|오디오/.test(text)) continue;
    if (kind === 'image' && kinds.includes('image_edit')) continue;
    kinds.push(kind);
  }
  return kinds;
}
// 추천 담당을 더하는 결과물: 이미지·이미지 편집·음성·대본·조사. 역량표(CAPABILITIES)가 없으면 더하지 않습니다.
function ieumDeliverableRoles(title, source = '') {
  if (typeof CAPABILITIES === 'undefined') return [];
  return ieumDeliverableHints(title, source)
    .filter((kind) => ['image', 'image_edit', 'audio', 'script', 'research'].includes(kind))
    .map((kind) => CAPABILITIES.kinds[kind].rank.find((r) => r !== 'pickle'))
    .filter(Boolean);
}
