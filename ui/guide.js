// 처음 보는 사람을 위한 쉬운 사용 안내(/guide)와 개인정보 처리 안내(/privacy).
// 긴 설명과 복사용 문구는 자세한 안내(/guide/detail, ui/help.js)에 둔다.
// 원칙: 한 문단은 두 문장까지, 전문 용어 대신 쉬운 말, 자세한 내용은 펼침 버튼 안으로.
// 개인정보 안내의 보관 기간은 worker/의 실제 값과 같아야 한다(test/guide-page.test.mjs가 대조).
const easyGuide = (() => {
  const detail = '/guide/detail';
  // 예전 주소(/guide#duet, /guide#schedule …)는 자세한 안내의 같은 자리로 보낸다.
  const moved = ['automation', 'live', 'debate', 'production', 'content', 'install', 'install-cloudflare', 'install-sites', 'connect',
    'prompts', 'workflow', 'schedule', 'pc', 'security', 'help', 'download', 'pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  const movedTo = (hash) => {
    const key = String(hash || '').replace(/^#/, '');
    return moved.includes(key) || key.startsWith('guide-flow-') ? detail + '#' + key : null;
  };
  const host = () => (personalSite ? 'ChatGPT Sites' : 'Cloudflare');
  const arrow = '<span class="eg-arrow" aria-hidden="true">' + '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></span>';
  const fold = (title, body) => `<details class="eg-fold"><summary>${title}</summary><div>${body}</div></details>`;
  const more = (hash, text) => `<a class="inline-link" href="${detail}#${hash}">${text}</a>`;
  const bullets = (items) => '<ul>' + items.map((t) => '<li>' + t + '</li>').join('') + '</ul>';

  // 그림 1 · 일이 흘러가는 순서
  function flow() {
    const node = (role, who, what, first) =>
      `<li class="eg-node">${first ? '' : arrow}<div class="eg-box">${avatar(role)}<b>${who}</b><span>${what}</span></div></li>`;
    const part = (role, what) => `<div>${avatar(role)}<p><b>${names[role]}</b><span>${what}</span></p></div>`;
    return `<figure class="eg-flow" id="how">
      <figcaption>예를 들어 “토요일 강연 안내문 만들어 줘”라고 적으면</figcaption>
      <ol>
        ${node('owner', '나', '한 줄로 맡겨요', true)}
        ${node('pickle', '피클', '일을 나눠요')}
        <li class="eg-node eg-team">${arrow}<div class="eg-box">
          ${part('duet', '준비할 일 정리')}${part('muse', '안내 문구 쓰기')}${part('dots', '날짜·장소 확인')}
        </div></li>
        ${node('pickle', '피클', '하나로 정리해요')}
        ${node('owner', '나', '결과물에서 확인해요')}
      </ol>
    </figure>`;
  }

  // 처음 쓰는 순서 · 작은 화면 그림과 함께
  // 맡기는 기본 입구는 작업실 맨 위 한마디 창이다: 한 줄로 맡기기 → 일감에서 지켜보기 → 결과물 선반에서 넘기기 → 옵시디언
  // 여기 적는 이름은 화면의 글자 그대로다(ui/ask.js · ui/app.js · ui/results.js, test/guide-page.test.mjs가 견준다)
  function steps() {
    const list = [
      [`<span class="eg-mini-button">${icon('lock')} ${personalSite ? '로그인' : '지문으로 로그인'}</span>`, '들어가기',
        personalSite ? '내 ChatGPT 계정으로 로그인합니다.' : '지문, 얼굴 또는 PIN으로 로그인합니다. 외울 비밀번호가 없습니다.'],
      [`<span class="eg-mini-link">${avatar('duet')}<i></i><span class="avatar eg-room">${icon('logo')}</span></span>`, 'AI 연결하기',
        '‘협업 운영’에서 쓸 비서를 고르고 화면 안내를 따라 합니다. 처음 한 번만 하면 됩니다.'],
      [`<span class="eg-mini-input">토요일 강연 안내문…</span><span class="eg-mini-button">맡기기</span>`, '한 줄로 맡기기',
        '작업실 맨 위 ‘무엇을 맡길까요’에 한 줄 적고 ‘맡기기’를 누릅니다. 계획을 보고 ‘시작’을 누르면 피클이 일을 나눕니다.'],
      [`<span class="eg-mini-button">${icon('box')} 일감</span>`, '지켜보기',
        '‘일감’을 누르면 맡긴 일이 ‘진행 중’, ‘확인 필요’, ‘완료’ 가운데 어디인지 보입니다.'],
      [`<span class="eg-mini-button">${icon('folder')} 지식</span>`, '결과 읽기',
        '끝난 일은 ‘지식’의 결과물 선반에 놓입니다. 눌러서 읽어 보세요.'],
      [`<span class="eg-mini-button">${icon('check')} 지식 창고로 넘기기</span>`, '남길 것만 쌓기',
        '남길 글만 ‘지식 창고로 넘기기’를 누릅니다. 넘긴 글은 비서들이 다음 일에 참고하고, 연결해 둔 옵시디언 폴더에도 저절로 들어갑니다.'],
    ];
    return `<ol class="eg-steps">${list.map(([picture, title, text], i) =>
      `<li><div class="eg-mini" aria-hidden="true">${picture}</div><h3><span>${i + 1}</span>${title}</h3><p>${text}</p></li>`).join('')}</ol>`;
  }

  function team() {
    const people = [
      ['pickle', 'Pickle', '일을 나누고 마지막에 정리', '맡길 일이 있는데 누구에게 줄지 모를 때'],
      ['duet', 'Claude', '계획과 긴 글', '기획서, 보고서, 발표 대본'],
      ['muse', 'Meta AI', '홍보 글', '인스타그램 문구, 초대 글'],
      ['dots', 'ChatGPT', '사실 확인과 그림', '날짜·금액 확인, 포스터 그림'],
      ['gemini', 'Gemini', '자료 조사', '최신 사례 찾기, 자료 비교'],
      ['grok', 'Grok', '사람들 반응', '요즘 화제, 행사 뒤 반응'],
    ];
    return `<ul class="eg-people">${people.map(([k, app, job, example]) =>
      `<li>${avatar(k)}<div><h3>${names[k]}<small>${app}</small></h3><b>${job}</b><p>${example}</p></div></li>`).join('')}</ul>`;
  }

  // 그림 2 · 누가 AI를 깨우나
  function wake() {
    const ways = [
      ['time', '앱 · AI 앱이 스스로', '앱의 예약 기능이 때마다 확인합니다.', 'PC를 꺼도 됩니다', '추천'],
      ['link', '서버 · 이음이 대신', '이음이 새 일을 확인하고 AI를 부릅니다.', '듀엣·닷츠만 됩니다', ''],
      ['box', 'PC · 내 컴퓨터가', '설치한 프로그램이 확인합니다.', 'PC를 켜 둬야 합니다', ''],
    ];
    return `<ul class="eg-ways">${ways.map(([pic, title, text, note, badge]) =>
      `<li>${icon(pic)}<h3>${title}${badge ? `<em>${badge}</em>` : ''}</h3><p>${text}</p><small>${note}</small></li>`).join('')}</ul>`;
  }

  // 그림 3 · 누가 무엇을 볼 수 있나
  function sight() {
    const yes = (t) => `<td><span class="eg-yes">${icon('check')}${t}</span></td>`;
    const no = '<td><span class="eg-no">안 보임</span></td>';
    const some = (t) => `<td><span class="eg-some">${t}</span></td>`;
    const rows = [
      ['owner', '나', yes('모두'), yes('모두'), yes('모두')],
      ['pickle', '피클', yes('모두'), some('받은 파일만'), some('참여한 토론만')],
      ['duet', '다른 비서', some('맡은 일만'), some('받은 파일만'), some('참여한 토론만')],
    ];
    return `<div class="eg-sight"><table><caption>누가 무엇을 볼 수 있나요?</caption>
      <thead><tr><td></td><th scope="col">업무 글</th><th scope="col">업무 파일</th><th scope="col">토론</th></tr></thead>
      <tbody>${rows.map(([k, who, ...cells]) => `<tr><th scope="row">${k === 'duet' ? '' : avatar(k)}${who}</th>${cells.join('')}</tr>`).join('')}
      <tr><th scope="row">모르는 사람</th>${no}${no}${no}</tr></tbody></table></div>`;
  }

  function easy() {
    return `<main class="eg wrap">
 <section class="eg-top">
  <h1>AI에게 일을 나눠 맡기는 방법</h1>
  <p>할 일을 한 번 적으면 여러 AI가 나눠서 하고, 결과를 하나로 모아 줍니다.</p>
  ${flow()}
  <nav class="eg-jump" aria-label="안내 바로가기"><a href="#start">시작하기</a><a href="#team">AI 비서 소개</a><a href="#auto">알아서 일하게 하기</a><a href="#safe">안전하게 쓰기</a><a href="#personal">개인정보</a><a href="#faq">자주 묻는 질문</a></nav>
 </section>

 <section id="start"><h2>어디서 시작할까요?</h2>
  <div class="eg-doors">
   <a href="/demo"><b>구경만 해 볼래요</b><span>로그인 없이 예시를 눌러 봅니다.</span><em>체험판 열기</em></a>
   <a href="/room"><b>내 협업실이 있어요</b><span>로그인하고 바로 일을 맡깁니다.</span><em>내 협업실 열기</em></a>
   <a href="${detail}#install"><b>내 것을 만들고 싶어요</b><span>협업실은 한 사람이 하나씩 만들어 씁니다.</span><em>만드는 방법 보기</em></a>
  </div>
  <h3 class="eg-sub">처음 쓰는 순서</h3>
  ${steps()}
  ${fold('조금 더 알아보기', bullets([
    '<b>누가 할지, 순서와 기한을 직접 정하고 싶을 때</b> · 작업실의 ‘자세히 맡기기’에서 ‘내가 고르기’를 고릅니다.',
    '<b>AI끼리 의견을 나누게 하고 싶을 때</b> · 작업실의 ‘함께 의논하기’에 주제를 적습니다. 예: “강연을 온라인으로도 열까?” 방식까지 정하려면 ‘일감 → 의논방’의 ‘자세히 의논하기’를 누릅니다.',
    '<b>신청서나 안내문 파일이 필요할 때</b> · ‘지식 → 지식 노트’ 화면의 ‘문서 파일 만들기’에서 양식을 채워 내려받습니다.',
    '비서마다 연결하는 자세한 방법은 ' + more('connect', '앱별 연결 안내') + '에 있습니다.',
  ]))}
 </section>

 <section id="team"><h2>누구에게 무엇을 맡길까요?</h2>
  <p>이음에서는 AI를 ‘비서’라고 부릅니다. 모두 연결하지 않아도 됩니다. 피클과 한 명이면 시작할 수 있습니다.</p>
  ${team()}
 </section>

 <section id="auto"><h2>AI가 알아서 일하게 하려면</h2>
  <p>AI는 누가 불러야 일을 시작합니다. 가장 쉬운 방법은 AI 앱에 <b class="eg-say">이음 업무 확인해줘</b> 라고 보내는 것입니다.</p>
  <h3 class="eg-sub">매번 부르기 번거롭다면 하나만 고르세요</h3>
  ${wake()}
  <p class="eg-next">‘비서 연결’ 화면 맨 아래 ‘자세한 설정·기록’에서 비서마다 고릅니다. <a class="inline-link" href="/room#operations-ways">고르러 가기</a> · ${more('schedule', '설정 방법 보기')}</p>
 </section>

 <section id="safe"><h2>안전하게 쓰기</h2>
  ${sight()}
  <h3 class="eg-sub">이 세 가지만 기억하세요</h3>
  <ol class="eg-rules">
   <li><b>남이 보낸 번호는 넣지 않기</b><p>“이 코드를 입력해 주세요”라는 메시지는 사기입니다. 내 화면에 뜬 번호만 넣으세요.</p></li>
   <li><b>비밀 정보는 적지 않기</b><p>비밀번호, 주민등록번호, 카드 번호는 업무 글이나 파일에 넣지 마세요.</p></li>
   <li><b>잃어버리면 바로 끊기</b><p>PC나 휴대폰을 잃어버렸다면 ‘협업 운영 → 보안’에서 ‘모든 비서 연결 끊기’를 누르세요. 맡긴 일은 남습니다.${personalSite ? '' : ' ‘내 로그인’에서 그 기기의 패스키도 삭제하세요.'}</p></li>
  </ol>
  ${fold('이음이 자동으로 지켜 주는 것', bullets([
    ...(personalSite ? [] : ['중요한 일을 할 때는 지문이나 PIN을 한 번 더 확인합니다. 예: 새 AI 연결 승인',
      '14일 동안 쓰지 않으면 자동으로 로그아웃됩니다. 계속 써도 90일마다 다시 로그인합니다.']),
    '오래 쓰지 않은 AI 연결은 저절로 끊깁니다.',
    '새 나라에서 로그인하거나 새 연결이 생기면 ‘보안’에 기록이 남습니다.',
    more('security', '보안 자세히 보기'),
  ]))}
 </section>

 <section id="personal"><h2>내 정보는 어떻게 되나요?</h2>
  <dl class="eg-facts">
   <div><dt>저장하는 것</dt><dd>맡긴 일과 결과, 올린 파일, 로그인 기록</dd></div>
   <div><dt>저장하지 않는 것</dt><dd>지문·얼굴 정보, 광고용 정보</dd></div>
   <div><dt>받는 곳</dt><dd>내가 연결한 AI 앱과 저장 공간을 빌려주는 ${host()}</dd></div>
   <div><dt>주의할 점</dt><dd>업무 글과 업무 파일은 아직 화면에서 지울 수 없습니다</dd></div>
  </dl>
  <a class="secondary" href="/privacy">개인정보 처리 안내 읽기</a>
 </section>

 <section id="faq"><h2>자주 묻는 질문</h2>
  ${fold('돈이 드나요?', '<p>이음은 무료 요금제로도 쓸 수 있습니다. 연결한 AI 앱의 요금과 사용 한도는 각 앱을 따릅니다.</p>')}
  ${fold('컴퓨터를 계속 켜 둬야 하나요?', '<p>아니요. 자동 실행을 ‘PC’로 골랐을 때만 켜 두면 됩니다.</p>')}
  ${fold('휴대폰으로도 되나요?', '<p>네. 컴퓨터로 이음 첫 화면을 열고 QR을 휴대폰 카메라로 찍으면 협업실이 열립니다. 휴대폰에서 같은 주소를 직접 열어도 됩니다.</p><p>' + (personalSite ? '처음이면 휴대폰에서 ChatGPT 계정으로 로그인하세요.' : accessLogin ? '처음이면 휴대폰에서 한 번 로그인하세요.' : '처음 쓰는 휴대폰은 컴퓨터의 협업 운영 → 보안 → 내 로그인에서 ‘휴대폰 추가 (QR)’를 먼저 누르세요.') + '</p>')}
  ${fold('맡겼는데 결과가 안 와요', '<ol><li>‘협업 운영’ 맨 위에 ‘조치 필요’가 있는지 봅니다.</li><li>담당 AI 앱에 “이음 업무 확인해줘”라고 보냅니다.</li><li>그래도 안 되면 ' + more('help', '문제 해결') + '을 봅니다.</li></ol>')}
  ${fold('AI가 마음대로 메일을 보내거나 결제하나요?', '<p>이음의 기본 지침에는 외부 발송과 결제가 없습니다. AI 앱이 허락을 물으면 내용을 읽고 직접 정하세요.</p>')}
  ${fold('AI가 틀리면 어떻게 하나요?', '<p>AI는 틀릴 수 있습니다. 날짜, 금액, 이름은 꼭 직접 확인하세요. 닷츠에게 사실 확인을 함께 맡기면 도움이 됩니다.</p>')}
  ${fold('낱말 풀이', `<dl class="eg-words">
    <div><dt>협업실</dt><dd>일을 맡기고 결과를 보는 나만의 공간</dd></div>
    <div><dt>비서</dt><dd>이음에 연결한 AI. 예: 듀엣은 Claude</dd></div>
    <div><dt>일감</dt><dd>맡긴 일을 모아 보는 메뉴. 업무함, 의논방, 지식 노트, 콘텐츠가 들어 있습니다</dd></div>
    <div><dt>결과물 선반</dt><dd>끝난 일이 놓이는 곳. 남길 것만 지식 창고로 넘깁니다</dd></div>
    <div><dt>지식 창고</dt><dd>넘긴 글이 쌓이는 곳. 비서들이 다음 일에 참고합니다</dd></div>
    <div><dt>이음 연결</dt><dd>AI가 맡은 일을 읽고 결과를 올리도록 허락하는 것</dd></div>
    <div><dt>자동 실행</dt><dd>내가 부르지 않아도 AI가 일을 시작하는 것</dd></div>
    <div><dt>패스키</dt><dd>비밀번호 대신 지문·얼굴·PIN으로 로그인하는 방법</dd></div></dl>`)}
 </section>

 <section class="eg-end"><div><h2>더 자세한 설명이 필요하면</h2><p>설치, 앱별 연결 문구, PC 프로그램, 문제 해결을 모아 두었습니다.</p></div><a class="secondary" href="${detail}">자세한 안내 보기</a></section>
 </main>`;
  }

  // [무엇을, 왜, 언제까지] — 기간은 worker/passkey.js · security.js · devices.js · index.js 값
  const kept = () => [
    ['맡긴 일, 결과, 댓글, 토론, 파일', '일을 맡기고 결과를 보여 주려고', '관리자가 데이터를 지울 때까지'],
    ...(personalSite ? [] : [['로그인 기록 <small>시각, 나라, 브라우저 종류</small>', '본인이 맞는지 확인하려고', '14일 동안 쓰지 않으면 끝나고, 길어도 90일']]),
    ['보안 기록 <small>로그인·연결 시각, 나라, 통신사, 알아볼 수 없게 바꾼 인터넷 주소</small>', '낯선 접속을 알아차리려고', '90일'],
    ['AI 연결 정보', 'AI가 맡은 일을 가져가게 하려고', '연결을 끊거나 기한이 끝날 때까지'],
    ['인스타그램·쓰레드·페이스북·X 연결 <small>콘텐츠에서 직접 연결했을 때만. 계정 이름과 잠근 접속 열쇠, 내 메타·X 앱 정보</small>', '승인한 글을 올리려고', '연결을 해제할 때까지. 앱 정보는 ‘저장한 앱 지우기’를 누를 때까지'],
    ['올린 글 기록 <small>글, 사진, 올린 때, 글 주소, 좋아요와 댓글 수</small>', '두 번 올리지 않고, 반응을 보여 주려고', '관리자가 데이터를 지울 때까지'],
    ['PC 이름과 실행 기록 <small>PC 프로그램을 쓸 때만</small>', 'PC가 잘 움직이는지 보여 주려고', '실행 기록은 30일, PC 이름은 목록에서 지울 때까지'],
    ['알림을 받을 주소 <small>휴대폰 알림을 켰을 때만</small>', '새 일이 생기면 알리려고', '알림을 끌 때까지'],
  ];
  // 묶음마다 왼쪽은 제목, 오른쪽은 짧은 줄. 꾸밈은 ui/home.css의 .pv
  function privacy() {
    const part = (id, title, body) => `<section${id ? ` id="${id}"` : ''}><h2>${title}</h2><div>${body}</div></section>`;
    const rows = (list) => '<dl class="pv-rows">' + list.map(([name, what]) => `<div><dt>${name}</dt><dd>${what}</dd></div>`).join('') + '</dl>';
    const ask = (title, body) => `<details class="fold"><summary>${title}</summary>${body}</details>`;
    return `<main class="wrap public pv">
 <div class="page-head"><div class="page-title"><h1>개인정보 처리 안내</h1><p>이음이 무엇을 저장하고, 누구에게 보내고, 언제 지우는지 알려 드립니다.</p></div></div>
 <div class="pv-path"><ol class="thread" aria-label="정보가 오가는 길">
  <li>${avatar('owner')}<b>내 기기</b><small>글과 파일을 올립니다</small></li>
  <li><span class="avatar pv-room">${icon('logo')}</span><b>내 협업실</b><small>${host()}에 저장합니다</small></li>
  <li>${avatar('duet')}<b>내가 연결한 AI</b><small>맡긴 일을 가져갑니다</small></li></ol>
  <ul>
   <li>${icon('check')}광고나 방문자 분석 도구가 없습니다.</li>
   <li>${icon('check')}지문과 얼굴 정보는 내 기기 밖으로 나가지 않습니다.</li>
   <li>${icon('check')}이음을 만든 사람에게 자동으로 보내는 정보가 없습니다.</li>
  </ul></div>
 ${part('', '누가 관리하나요?', `<p>협업실을 만든 사람, 곧 <b>관리자</b>가 자기 ${host()} 계정에서 직접 관리합니다. 협업실마다 저장 공간이 따로 있습니다.</p>`)}
 ${part('keep', '무엇을, 언제까지 저장하나요?', `<table class="pv-keep"><thead><tr><th scope="col">저장하는 것</th><th scope="col">이유</th><th scope="col">기간</th></tr></thead>
  <tbody>${kept().map(([what, why, until]) => `<tr><th scope="row">${what}</th><td>${why}</td><td>${until}</td></tr>`).join('')}</tbody></table>
  <p>이 안내와 체험판은 로그인 없이 봅니다. 체험판에 적은 내용은 저장하지 않습니다.</p>`)}
 ${part('share', '누구에게 보내나요?', rows([
    ['내가 연결한 AI 앱', '맡긴 일과 함께 보기로 한 파일을 받습니다. 피클은 업무 글을 모두 볼 수 있습니다. 받은 내용을 얼마나 보관하고 학습에 쓰는지는 <b>그 AI 회사의 규칙</b>을 따릅니다.'],
    [host(), '협업실을 돌리고 데이터를 저장합니다. 데이터가 해외 서버에 있을 수 있습니다.'],
    ['Google 드라이브·원드라이브', '직접 연결했을 때만 내가 고른 파일을 주고받습니다. 원드라이브는 ‘이음’ 폴더만 봅니다.'],
    ['메타 (인스타그램·쓰레드·페이스북)', '직접 연결했을 때만 올리기로 한 글과 사진을 보내고, 올린 글의 좋아요와 댓글 수를 받아 옵니다. 사진을 올릴 때는 메타가 가져갈 수 있게 짐작하기 어려운 사진 주소가 두 시간쯤 열립니다. 그동안 그 주소를 아는 사람은 사진을 볼 수 있습니다. 올라간 글은 메타의 규칙을 따릅니다.'],
    ['X', '직접 연결했을 때만 올리기로 한 글과 사진을 보내고, 올린 글의 조회·좋아요·댓글 수를 받아 옵니다. 올라간 글은 X의 규칙을 따릅니다.'],
    ['휴대폰 알림 회사', '알림을 켰을 때만 신호를 보냅니다. 업무 내용은 넣지 않습니다.'],
  ]))}
 ${part('erase', '끊거나 지우려면', rows([
    ['AI 하나만 끊기', '‘협업 운영 → 보안’에서 그 비서의 ‘끊기’를 두 번 누릅니다.'],
    ['AI 연결을 모두 끊기', '‘협업 운영 → 보안’에서 ‘모든 비서 연결 끊기’를 누릅니다.'],
    ['인스타그램·쓰레드·페이스북·X 끊기', '‘콘텐츠 → 계정 연결’에서 ‘연결 해제’를 두 번 누르면 접속 열쇠와 계정 이름을 지웁니다. 이어서 ‘저장한 앱 지우기’를 누르면 앱 정보도 지웁니다. 올라갔는지 확인하지 못한 글이 있으면 그 글의 안내에는 계정 이름이 남을 수 있습니다. 직접 확인하실 때 필요해서입니다. 이미 올라간 글은 남습니다. 그 앱에서 지우세요.'],
    ['토론에 올린 파일 지우기', '그 파일의 ‘공유 해제’를 누릅니다.'],
    ['업무 글과 업무 파일 지우기', `아직 화면에 지우는 버튼이 없습니다. 관리자가 ${host()} 계정에서 데이터를 직접 지워야 합니다.`],
  ]) + '<p class="band is-warn">AI 앱이 이미 받아 간 내용은 이음에서 지워도 남을 수 있습니다. 그 앱에서 따로 지우세요.</p>')}
 ${part('', '올리기 전에 확인하세요', '<p>주민등록번호, 비밀번호, 카드 번호는 적지 마세요. 다른 사람의 이름이나 연락처가 든 자료는 꼭 필요한 부분만 올리세요.</p>')}
 ${part('', '더 알고 싶다면', ask('쿠키를 쓰나요?', '<p>로그인과 AI 비서의 접속을 유지하는 데만 씁니다. 광고나 추적에는 쓰지 않습니다.</p>') +
    ask('열쇠와 비밀번호는 어떻게 보관하나요?', bullets([
      '로그인 비밀번호는 없습니다. 패스키를 쓰면 협업실에는 확인용 공개 정보만 저장됩니다.',
      'AI 연결 열쇠는 원래 값 대신 되돌릴 수 없게 바꾼 값으로 확인합니다.',
      'Google 드라이브·원드라이브·인스타그램처럼 다시 써야 하는 열쇠는 암호화해 보관합니다.',
      '인터넷 주소(IP)는 원래 값을 저장하지 않습니다.',
    ])) +
    ask('궁금한 점은 어디에 묻나요?', '<p>저장된 내용은 협업실 관리자에게 물어보세요. 프로그램에 관한 질문은 <a class="inline-link" href="https://github.com/Namer-kimhyojin/ieum-ai-room/issues" target="_blank" rel="noopener noreferrer">GitHub 문의</a>에 남길 수 있습니다. 공개된 곳이니 개인정보는 적지 마세요.</p>') +
    '<p>2026년 12월 26일부터 적용합니다. 내용이 바뀌면 이 페이지에서 알립니다. 사용 방법은 <a class="inline-link" href="/guide">사용 안내</a>에서 그림으로 봅니다.</p>')}
 </main>`;
  }
  return { easy, privacy, movedTo, detail, sight, team };
})();
