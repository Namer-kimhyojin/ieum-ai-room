// 자세한 안내(/guide/detail): 열 가지 주제를 왼쪽 메뉴로 나누고 한 번에 하나만 보여 준다.
// 주제마다 같은 짜임: 질문 → 한 줄 답 → 그림 → 할 일 순서 → 바로 가는 단추 하나 → 더 알아보기(쉬운 접힘) → 개발자용(맨 아래 한 칸).
// 주소·명령·도구 이름은 ‘개발자용’에만 둔다. 긴 글의 원문은 shared/guide.json에 있고, 항목마다 한 곳에서만 보여 준다.
// 이 파일은 app.js보다 먼저 묶이므로 icon·avatar·h 같은 함수는 그릴 때만 부른다.

// ── 주제와 주소 ──────────────────────────────────────────────
// [주소, 메뉴 이름, 그림, 묶음, 메뉴의 작은 글]
const helpMenu = [
  ['overview', '한눈에 보기', 'guide', '처음 할 일'],
  ['install', '내 협업실 만들기', 'box', '처음 할 일'],
  ['connect', '비서 연결하기', 'link', '처음 할 일'],
  ['workflow', '일 맡기기', 'send', '쓰는 방법'],
  ['debate', '토론과 문서', 'chat', '쓰는 방법'],
  ['content', '글 올리기', 'post', '쓰는 방법', '인스타그램·쓰레드·페이스북·X'],
  ['schedule', '스스로 일하게 하기', 'time', '쓰는 방법'],
  ['live', '활동 기록 보기', 'pulse', '쓰는 방법'],
  ['security', '안전하게 쓰기', 'lock', '도움이 필요할 때'],
  ['help', '안 될 때', 'search', '도움이 필요할 때'],
];
// 주제 안쪽의 자리. 예전 주소(/guide/detail#pc)도 여기서 맞는 주제를 찾는다.
const helpPlaces = { 'install-cloudflare': 'install', 'install-sites': 'install', download: 'install', prompts: 'connect', production: 'debate', pc: 'schedule' };
// 예: '#pc' → 스스로 일하게 하기의 #pc 자리, '#dots' → 비서 연결하기에서 닷츠를 고른 모습
function helpSpot(hash) {
  const key = String(hash || '').replace(/^#/, '');
  if (helpMenu.some(([id]) => id === key)) return { topic: key, known: true };
  // 협업실의 ‘운영 설정’과 활동 기록에서 오는 주소. 쉬운 첫 화면부터 보여 준다.
  if (key === 'automation') return { topic: 'schedule', known: true };
  const role = labels.includes(key) ? key : key.startsWith('guide-flow-') ? key.slice(11) : null;
  if (labels.includes(role)) return { topic: 'connect', spot: 'prompts', role, known: true };
  if (Object.hasOwn(helpPlaces, key)) return { topic: helpPlaces[key], spot: key, known: true };
  return { topic: 'overview', known: !key };
}

// ── 그림 부품 ────────────────────────────────────────────────
const helpArrow = (text = '') => `<span class="hp-arrow">${text ? '<small>' + text + '</small>' : ''}${icon('send')}</span>`;
const helpFaces = (roles) => '<span class="hp-faces">' + roles.map((k) => avatar(k)).join('') + '</span>';
// 작은 화면 그림. 옆의 글이 같은 내용을 말하므로 화면 낭독기에는 읽지 않는다.
// 예: helpShot('작업실', [['field', '토요일 강연 안내문 써 줘'], ['button', '맡기기']])
function helpShot(title, rows) {
  const draw = ([kind, text, extra]) => kind === 'face' ? `<p class="s-face">${avatar(extra)}<span>${text}</span></p>`
    : `<p class="s-${kind}">${extra ? icon(extra) : ''}<span>${text}</span></p>`;
  return `<div class="hp-shot" aria-hidden="true"><b>${title}</b>${rows.map(draw).join('')}</div>`;
}
// 할 일 순서. 예: [['로그인하기', '이메일로 가입한 계정을 씁니다.', helpShot(…)], …]
const helpSteps = (list) => `<ol class="hp-steps">${list.map(([title, text, shot]) =>
  `<li><div><h3>${title}</h3><p>${text}</p></div>${shot || ''}</li>`).join('')}</ol>`;
// 이름표(id)는 제목에 단다. 예: /guide/detail#pc
const helpFold = (title, body, id = '') => `<details class="fold"><summary>${id ? `<span id="${id}">${title}</span>` : title}</summary><div class="hp-fold">${body}</div></details>`;
const helpMore = (folds, title = '더 알아보기') => `<h2>${title}</h2><div class="hp-folds">${folds.join('')}</div>`;
// 개발자용: 몰라도 되는 주소·명령·도구 이름을 주제 맨 아래 한 칸에 모은다. parts: [소제목, 내용][]
const helpDev = (parts) => `<details class="fold hp-dev"><summary><span>개발자용 <small>몰라도 이음을 쓸 수 있습니다. 주소, 명령, 도구 이름을 모았습니다</small></span></summary><div class="hp-fold">${parts.length > 1
  ? parts.map(([title, body]) => `<details class="hp-ask"><summary>${title}</summary><div>${body}</div></details>`).join('') : parts[0][1]}</div></details>`;
const helpGo = (href, text, second = '') => `<p class="hp-go"><a class="cta" href="${href}">${text}</a>${second}</p>`;
const helpLink = (href, text) => `<a class="inline-link" href="${href}">${text}</a>`;
const helpOut = (href, text) => `<a class="inline-link" href="${href}" target="_blank" rel="noopener noreferrer">${text} ↗</a>`;
// 되는 것과 안 되는 것. 색만으로 가르지 않도록 표시와 제목을 함께 둔다.
const helpList = (kind, title, items) => `<div class="hp-list is-${kind}"><h3>${title}</h3><ul>${items.map((t) => `<li>${icon(kind === 'yes' ? 'check' : 'close')}<span>${t}</span></li>`).join('')}</ul></div>`;
// shared/guide.json의 항목을 제목으로 고른다. 예: helpPick('workflow', ['공동 자료실'])
const helpPick = (name, titles) => titles.map((t) => GUIDE[name].find(([x]) => x === t));
// 원문은 한 줄에 한 가지씩 적혀 있다. 줄마다 사이를 띄우고, ‘이름 · 설명’ 꼴이면 이름을 굵게 한다. 예: 자유 토론 · 중요한 쟁점과 할 일
const helpLines = (text) => text.split('\n').map((s) => `<span class="ln">${h(s).replace(/^([^·.]{2,14})(?= · )/, '<b>$1</b>')}</span>`).join('\n');
// 짧은 글 옆에 작은 화면 그림을 하나 둔다.
const helpNote = (text, shot = '') => `<div class="hp-note"><p>${helpLines(text)}</p>${shot}</div>`;
const helpWords = (name, titles, shots = {}) => `<dl class="hp-pairs">${helpPick(name, titles).map(([t, d]) => `<div><dt>${h(t)}</dt><dd${shots[t] ? ' class="hp-note"' : ''}><p>${helpLines(d)}</p>${shots[t] || ''}</dd></div>`).join('')}</dl>`;
const helpAsk = (titles) => helpPick('faq', titles).map(([q, a]) => `<details class="hp-ask"><summary>${h(q)}</summary><p>${helpLines(a)}</p></details>`).join('');

function guideList(lines) {
  return '<ol>' + lines.map((s) => '<li>' + h(s) + '</li>').join('') + '</ol>';
}
function guidePairs(rows) {
  return `<dl class="hp-pairs">${rows.map(([t, d]) => `<div><dt>${h(t)}</dt><dd>${h(d)}</dd></div>`).join('')}</dl>`;
}
// 설치할 곳은 두 가지, 설치 스킬은 ieum-install 하나. 개인 Sites 설치본에는 ZIP이 없어 GitHub로 안내한다.
function installZipLink(cls, text) {
  return personalSite
    ? '<a class="' + cls + '" href="https://github.com/Namer-kimhyojin/ieum-ai-room/blob/main/downloads/ieum-install.zip" target="_blank" rel="noopener noreferrer">' + text + ' · GitHub ↗</a>'
    : '<a class="' + cls + '" href="/ieum-install.zip" download>' + text + ' · ZIP</a>';
}
const installRequest = () => `<div class="install-command"><code id="install-request">${h('이음을 Cloudflare에 설치해 줘.')}</code>${action('설치 요청 문구 복사', 'clip', 'copy', 'light', 'data-target="install-request"')}</div>`;

// ── 주제 1 · 한눈에 보기 ─────────────────────────────────────
function helpOverview() {
  // 협업실의 메뉴 네 갈래(ui/app.js의 nav). 맡기는 기본 입구는 작업실 맨 위 한마디 창이다
  const rooms = [['table', '작업실', '한 줄로 일을 맡겨요'], ['box', '일감', '맡긴 일이 어디까지 왔는지 봐요'], ['folder', '결과물', '끝난 일을 읽고 남길 것을 넘겨요'], ['team', '협업 운영', '비서를 연결하고 살펴요']];
  const wants = [
    ['install', 'box', '내 협업실을 만들고 싶어요', '컴퓨터에서 파일을 두 번 클릭하면 됩니다'],
    ['connect', 'link', '쓰던 AI를 비서로 부르고 싶어요', 'Claude, ChatGPT, Gemini 같은 앱을 연결합니다'],
    ['workflow', 'send', '할 일을 맡기고 싶어요', '작업실에 한 줄만 적으면 피클이 나눠 줍니다'],
    ['debate', 'chat', '의견을 모으거나 문서를 만들고 싶어요', '일감의 의논방과 지식 노트를 씁니다'],
    ['content', 'post', '인스타그램에 글을 올리고 싶어요', '쓰레드와 페이스북 페이지에도 올립니다'],
    ['schedule', 'time', '내가 부르지 않아도 일하면 좋겠어요', '비서를 깨우는 방법을 고릅니다'],
    ['live', 'pulse', '어디까지 됐는지 보고 싶어요', '누가 무엇을 하는지 한 줄씩 남습니다'],
    ['security', 'lock', '안전한지 걱정돼요', '번호, 비밀 정보, 잃어버렸을 때 할 일을 봅니다'],
    ['help', 'search', '잘 안 돼요', '증상을 고르면 할 일이 나옵니다'],
  ];
  const picture = `<figure class="hp-map" aria-label="나와 이음과 비서가 일을 주고받는 그림">
   <div class="hp-map-me">${avatar('owner')}<b>나</b><small>휴대폰이나 컴퓨터</small></div>
   <div class="hp-map-way"><p><i>1</i>한 줄로 맡겨요${icon('send')}</p><p class="is-back"><i>4</i>결과를 확인해요${icon('send')}</p></div>
   <div class="hp-map-room"><h3>${avatar('logo')}내 협업실</h3><ul>${rooms.map(([pic, name, what]) => `<li>${icon(pic)}<b>${name}</b><small>${what}</small></li>`).join('')}</ul></div>
   <div class="hp-map-way"><p><i>2</i>일을 나눠 줘요${icon('send')}</p><p class="is-back"><i>3</i>결과를 올려요${icon('send')}</p></div>
   <ul class="hp-map-team">${labels.map((k) => `<li>${avatar(k)}<span><b>${names[k]}</b><small>${GUIDE.easy.roles[k].app.replace(/^뮤즈 \((.+)\)$/, '$1')}</small></span></li>`).join('')}</ul>
  </figure>`;
  return picture + helpGo('/room', '내 협업실 열기', helpLink('/demo', '로그인 없이 구경하기')) +
    `<h2>무엇을 하고 싶으세요?</h2><ul class="hp-wants">${wants.map(([id, pic, want, how]) => `<li><a href="#${id}">${icon(pic)}<span><b>${want}</b><small>${how}</small></span></a></li>`).join('')}</ul>` +
    helpMore([
      helpFold('처음이라면 이 순서로 하세요', helpSteps([
        ['내 협업실 열기', personalSite ? '내 ChatGPT 계정으로 로그인합니다.' : `지문이나 PIN으로 로그인합니다. 아직 없다면 ${helpLink('#install', '협업실부터 만드세요')}.`, helpShot('이음', [['button', '로그인', 'lock']])],
        ['피클과 한 명만 연결하기', `나머지는 나중에 해도 됩니다. ${helpLink('#connect', '비서별 순서 보기')}`, helpShot('비서 연결', [['face', '피클', 'pickle'], ['face', '듀엣', 'duet']])],
        ['작은 일 하나 맡기기', '작업실 맨 위에 한 줄 적고 ‘맡기기’를 누르세요. 예: 토요일 강연 안내문 써 줘', helpShot('작업실', [['field', '토요일 강연 안내문 써 줘'], ['button', '맡기기']])],
        ['결과를 읽고 끝내기', '‘일감’에서 열어 읽고, 마음에 들면 ‘완료 확정’을 누르세요.', helpShot('최종 보고', [['button', '완료 확정', 'check']])],
        ['남길 것만 넘기기', '끝난 일은 ‘지식’의 결과물 선반에 놓입니다. 남길 글만 ‘지식 창고로 넘기기’를 누르세요.', helpShot('결과물 선반', [['text', '강연 안내문', 'paper'], ['button', '지식 창고로 넘기기']])],
      ])),
      helpFold('비서 여섯은 무엇을 잘하나요?', `<div class="eg hp-people">${easyGuide.team()}</div>`),
    ]) + helpDev([['앱으로 협업 시작하기 · 정확한 순서', guideList(GUIDE.start) + `<p>${h(GUIDE.intro)}</p>`]]);
}

// ── 주제 2 · 내 협업실 만들기 ────────────────────────────────
function helpInstall() {
  const repo = 'https://github.com/Namer-kimhyojin/ieum-ai-room', pages = 'https://namer-kimhyojin.github.io/ieum-ai-room/downloads/';
  const [flare, sites] = ['cloudflare', 'sites'].map((id) => GUIDE.installWays.find((w) => w.id === id));
  const points = (w) => `<ul class="hp-dots">${w.points.map((p) => '<li>' + h(p) + '</li>').join('')}</ul>`;
  const way = (id, pic, name, badge, rows) => `<article id="install-${id}"><h3>${icon(pic)}${name}${badge ? `<em class="state is-ok">${badge}</em>` : ''}</h3>
    <dl>${rows.map(([what, how, ok]) => `<div><dt>${what}</dt><dd class="${ok ? 'is-yes' : 'is-no'}">${icon(ok ? 'check' : 'close')}${how}</dd></div>`).join('')}</dl></article>`;
  const picture = `<figure class="hp-two" aria-label="만들 곳 두 가지 비교">
    ${way('cloudflare', 'box', 'Cloudflare', '추천', [['여는 방법', '지문, 얼굴, PIN', true], ['정한 시각에 스스로 일하기', '됩니다', true], ['다른 회사 AI 연결', '됩니다', true], ['인스타그램 사진 올리기', '됩니다', true]])}
    ${way('sites', 'chat', 'ChatGPT Sites', '', [['여는 방법', 'ChatGPT 계정', true], ['정한 시각에 스스로 일하기', '안 됩니다', false], ['다른 회사 AI 연결', '비공개면 막힐 수 있습니다', false], ['인스타그램 사진 올리기', '비공개면 안 됩니다', false]])}
  </figure>`;
  const steps = helpSteps([
    ['Cloudflare에 가입하기', `협업실을 올려 둘 곳입니다. 이메일만 있으면 되고 카드는 필요 없습니다. ${helpOut('https://dash.cloudflare.com/sign-up', '가입 화면 열기')}`, helpShot('Cloudflare', [['field', '내 이메일'], ['button', '가입하기']])],
    ['설치 파일 두 번 클릭하기', '파란 창이 나오면 ‘추가 정보’를 누른 다음 ‘실행’ 단추를 누르세요.', helpShot('Windows의 PC 보호', [['link', '추가 정보'], ['button', '실행']])],
    ['로그인하고 허락하기', 'Cloudflare 화면이 열리면 로그인하고 ‘Allow’를 누르세요. 주소 이름은 Enter만 눌러도 됩니다.', helpShot('Cloudflare', [['text', '이음이 저장 공간을 만들어도 될까요?'], ['button', 'Allow']])],
    ['내 지문 등록하기', '‘패스키 등록’을 누르고 지문이나 얼굴을 대세요. 이제 나만 열 수 있습니다.', helpShot('이음', [['face', '내 협업실이 생겼습니다', 'logo'], ['button', '패스키 등록', 'lock']])],
  ]);
  const windows = `<p class="hp-sub">만들 때는 Windows 컴퓨터가 필요합니다. 만든 다음에는 휴대폰만으로도 쓸 수 있습니다.</p>${steps}`;
  const folds = [
    ...(personalSite ? [helpFold('Cloudflare에 하나 더 만들기', windows + `<p>${helpOut(pages + 'ieum-install.cmd', '설치 파일 받기')}</p>`)] : []),
    helpFold('맥을 쓰거나 AI에게 설치를 맡기고 싶어요', `<p>내 컴퓨터에서 일하는 AI 앱에 ‘설치 스킬’ 파일을 넣고 아래 글을 보내세요. 로그인과 지문 등록만 직접 하면 됩니다.</p>
      ${installRequest()}<p class="hp-links">${installZipLink('secondary', '설치 스킬 받기')}</p>`),
    helpFold('ChatGPT에 만들고 싶어요', `<p>ChatGPT에 같은 설치 스킬을 넣고 “이음을 내 ChatGPT Sites에 설치해 줘”라고 보내세요.</p><p class="hp-links">${installZipLink('secondary', '같은 설치 스킬 받기')}</p>`),
    helpFold('새 버전으로는 어떻게 바꾸나요?', (personalSite ? '<p><b>이 협업실은 ChatGPT에 만든 것입니다.</b> 이음을 설치한 ChatGPT에 “이음을 최신 버전으로 업데이트해 줘”라고 보내세요. 아래는 Cloudflare에 만든 협업실의 방법입니다.</p>' : '') + helpNote(GUIDE.faq.find(([q]) => q === '새 버전으로는 어떻게 바꾸나요?')[1],
      helpShot('설치 파일의 창', [['text', '새 버전으로 바꿀까요?'], ['code', 'y'], ['text', '새 버전이 나오면 저절로 바꿀까요?'], ['code', 'y']])) +
      `<p class="hp-links">${helpOut(pages + 'ieum-install.cmd', '새 설치 파일 받기')} ${helpLink('/room#operations-update', '협업 운영 → 업데이트')}</p>`),
    helpFold('사용 스킬을 받아야 하나요?', `<p>받지 않아도 됩니다. 비서를 연결하면 이음이 새 지침을 저절로 보내 줍니다.</p>
      <p>스킬은 이음 쓰는 법을 미리 적어 둔 파일입니다. Claude Code나 Codex처럼 스킬을 따로 넣는 앱을 쓸 때만 받으세요. 넣고 나서 “이음 연결해 줘”라고 보내면 연결까지 도와줍니다.</p>
      <p class="hp-links"><a class="secondary" href="/skill.zip" download>사용 스킬 받기 · ZIP</a> <a class="inline-link" href="/setup.md" download>전체 안내서 받기 · MD</a></p>
      <h4>비서 한 명의 스킬만 받기</h4><p class="hp-links">${labels.map((k) => '<a class="secondary" href="/skills/ieum-' + k + '.zip" download>' + names[k] + ' · ZIP</a>').join(' ')}</p>`, 'download'),
  ];
  const dev = helpDev([
    ['두 가지 설치의 세부 사항', [flare, sites].map((w) => `<h4>${h(w.title)} <small>${h(w.badge)}</small></h4>${points(w)}`).join('')],
    ['설치 스킬·사용 스킬과 앱 연결 방법', guideList(GUIDE.install)],
    ['소스 코드', `<p>${helpOut(repo + '/tree/v' + h(GUIDE.version), '소스 v' + h(GUIDE.version))}</p>`],
  ]);
  return '<h2>어디에 만들까요?</h2>' + picture +
    (personalSite ? helpGo('/room', '내 협업실 열기')
      : `<h2>설치 파일로 만들기</h2>${windows}` + helpGo(pages + 'ieum-install.cmd', '설치 파일 받기', '<small>Windows 10·11에서 쓰는 파일입니다</small>')) +
    helpMore(folds) + dev;
}

// ── 주제 3 · 비서 연결하기 ───────────────────────────────────
function helpConnect() {
  const picture = `<figure class="hp-hand" aria-label="비서를 연결하는 세 단계">
   <div><h3><i>1</i>앱에 이음 주소 넣기</h3>${helpShot('AI 앱의 연결 화면', [['field', '내 이음 주소', 'link'], ['button', '연결']])}</div>${helpArrow()}
   <div><h3><i>2</i>이음에서 승인하기</h3>${helpShot('이음', [['face', '듀엣이 들어오려고 합니다', 'duet'], ['button', '승인', 'check']])}</div>${helpArrow()}
   <div><h3><i>3</i>한마디 보내 보기</h3>${helpShot('AI 앱의 대화', [['say', GUIDE.easy.say], ['ok', '연결됨', 'check']])}</div>
  </figure>`;
  return picture + `<h2>어느 비서를 연결할까요?</h2><p class="hp-sub">피클과 한 명만 연결해도 시작할 수 있습니다. 이름을 누르면 그 비서의 순서가 나옵니다.</p>
   <div class="chooser hp-roles" role="group" aria-label="비서 고르기">${labels.map((k) => action(avatar(k) + `<span><b>${names[k]}</b><small>${GUIDE.easy.roles[k].app}</small></span>`, 'prompts', null, 'hp-role-pick', forRole(k) + ' aria-controls="prompts"')).join('')}</div>
   <div id="prompts" class="hp-role"></div>`;
}
// 고른 비서의 연결 순서 → 더 알아보기 → 그 비서의 개발자용. 비서를 바꾸면 모두 바뀐다.
function chooseRole(k) {
  if (!labels.includes(k)) return;
  const p = PROMPTS[k],
    r = GUIDE.roles[k],
    muse = k === 'muse',
    dots = k === 'dots';
  document
    .querySelectorAll('.chooser button')
    .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.value === k)));
  let id = 0;
  const snippet = (key, title = GUIDE.roleLabels[key]) => {
    if (!p[key]) return '';
    const ref = 'clip' + id++;
    return `<div class="snippet"><div class="row"><h4>${h(title)}</h4>
    ${action('복사', 'clip', 'copy', 'light', `aria-label="${h(title)} 복사" data-target="${ref}"`)}</div><div class="prose" id="${ref}">${h(p[key])}</div></div>`;
  };
  // 비서에게 그대로 보내는 글. 처음에는 쓰임과 복사 단추만 보이고, 글은 펴서 읽는다.
  const send = (key, title, when) => {
    const ref = 'clip' + id++;
    return `<li><div><b>${title}</b><p>${when}</p></div>${action('복사', 'clip', 'copy', 'light', `aria-label="${title} 글 복사" data-target="${ref}"`)}
      <details class="hp-ask"><summary>보낼 글 보기</summary><div class="prose" id="${ref}">${h(p[key])}</div></details></li>`;
  };
  const connection = muse ? '<section class="muse-work-guide"><h4>이음 뮤즈 업무 · OAuth 연결</h4>' + museWorkInstructions() + '</section>'
    : k === 'duet' ? duetInstructions() : guideList(r.steps);
  // 연결 화면(ui/easy.js)과 같은 순서. ChatGPT에 만든 협업실은 비서마다 되는 방법이 다르다.
  const easy = GUIDE.easy, me = { ...easy.roles[k], ...((personalSite && easy.roles[k].site) || {}) };
  const pc = (personalSite ? easy.order.site : easy.order.room)[k][0] === 'pc';
  const now = pc ? { ...easy.pc, app: '내 컴퓨터' } : me;
  const strip = (s) => h(s.do.join('. ') + '.').replace('여기에', '이음에');
  const shots = pc ? [helpShot('받은 파일', [['field', 'ieum 설치 파일', 'download'], ['button', '실행']]), helpShot('이음', [['code', 'ABCD-2345'], ['button', '연결 승인', 'check']])]
    : [k === 'pickle' ? helpShot('피클 대화', [['say', '이음에 연결해 줘'], ['code', '숫자 6개']]) : helpShot(h(me.app) + '의 연결 화면', [['field', '내 이음 주소', 'link'], ['face', names[k] + ' 승인', k]]),
      helpShot(h(me.app) + ' 대화', [['say', easy.say], ['ok', '연결됨', 'check']])];
  const stuck = [...now.steps.flatMap((s) => s.help || []),
    ...(pc ? [] : [['앱에서는 아무리 해도 안 돼요', `컴퓨터에 설치해서 연결할 수 있습니다. ‘다른 방법으로 하기’를 누르세요. 준비물: Windows 컴퓨터, ${easy.pc.tools[k]}`]])];
  const folds = [
    helpFold('하다가 막혔어요', `<dl class="hp-fix">${stuck.map(([see, act]) => `<div><dt>${h(see)}</dt><dd>${h(act)}</dd></div>`).join('')}</dl><p class="hp-links">${helpLink('#help', '다른 문제 찾아보기')}</p>`),
    helpFold(names[k] + '에게 보낼 글', `<p>복사해서 ${names[k]} 앱의 대화에 붙여 넣으세요. 급하면 “이음 업무 확인해줘” 한마디만 보내도 됩니다.</p><ul class="hp-send">${
      send('checkMcp', dots ? '맡은 일이 있는지 물어보기' : '연결됐는지 물어보기', '보기만 하고 결과는 내지 않습니다.')}${
      send(dots ? 'runAccount' : 'runOnce', '일 한 건 시키기', '할 수 있는 일 가운데 가장 오래 기다린 한 건을 실제로 합니다.')}${
      muse ? send('runManual', '번호를 정해 시키기', '[업무 번호]를 바꿔 보내세요. ‘등록하면 비서에게 바로 요청하기’를 끈 업무라면 ‘뮤즈에게 보낼 글 복사’를 누르세요. 번호가 저절로 들어갑니다.') : ''}${
      k === 'pickle' ? send('assign', '대화로 새 일 맡기기', '제목과 내용을 바꿔 보내세요. 협업실에서 이미 맡긴 일이면 보내지 마세요.') : ''}</ul>`),
    helpFold('컴퓨터에 있는 비서를 한꺼번에 연결하기', `<p>${h(easy.all.note)}. 컴퓨터를 켜 두는 동안 일합니다.</p><p class="hp-links"><a class="secondary" href="/room#connect-all">한꺼번에 연결하기</a> ${helpLink('#pc', '내 컴퓨터가 깨우게 하려면')}</p>`),
    helpFold('연결할 때 지킬 것', '<ul class="hp-dots"><li>비밀번호와 연결 키는 대화에 쓰지 마세요. 앱의 설정 칸에만 넣습니다.</li><li>같은 비서를 새 앱에 연결하면 앞의 앱 연결은 저절로 끊깁니다.</li><li>‘처음 설정 글까지 복사’로 글을 보냈다면 같은 글을 또 보내지 않아도 됩니다.</li></ul>'),
  ];
  const dev = helpDev([
    ['연결 방법', `${dots ? '<p>' + dotsLink() + '</p>' : ''}<p class="auth-method">${h(r.method)}</p>${connection}<p class="account-hint">${h(r.verification)}</p>`],
    // 이름표를 남기면 옛 주소(#guide-flow-dots)로 올 때 브라우저가 이 칸을 스스로 편다.
    ['설정 순서', guideFlow(k).replace(` id="guide-flow-${k}"`, '')],
    ['권장 방식', recommendedSetup(k, 'guide')],
    ['기본 업무 지침 보내기', `<p>설정 없이 업무 지침만 저장할 때 사용하세요. 처음에는 협업 운영 → 비서 지침의 ‘처음 설정 글까지 복사’ 하나로 시작할 수 있습니다.</p>${snippet('workMcp')}`],
    ['한 건 실행의 규칙', `<p>${h(GUIDE.run)}</p>`],
    ['대안 · 정기 통합 조회 설정', `<p>권장 방식을 쓸 수 없을 때만 이 문구를 보내세요. 기존 일정과 겹치지 않도록 앱에서 실행 시각과 권한을 확인하세요.</p>${snippet('scheduleMcp')}`],
    ...(k === 'pickle' ? [] : [['선택 사항 · 연결 키(MCP 키)로 연결한 경우', `<p>${h(p.setupExternal)}</p>${snippet('checkExternal', '연결 키로 연결 확인')}${snippet('workExternal')}${snippet('scheduleExternal', '대안 · 연결 키로 정기 통합 조회')}`]]),
    [k === 'pickle' ? '전용 브라우저 연습과 평일 예약' : '선택 사항 · 전용 브라우저로 연결한 경우', `<p>${h(p.setup)}</p>${snippet('trial')}${snippet('report')}${snippet('routine', '대안 · 전용 브라우저로 정기 통합 조회')}`],
    ...(muse ? [['이음 OAuth 시험 · 상태 조회 전용', '<section class="muse-trial-guide">' + museTrialInstructions() + '</section>']] : []),
  ]);
  $('#prompts').innerHTML = `<div class="hp-role-head">${avatar(k)}<div><h2>${names[k]} 연결하기</h2><p>${pc ? h(easy.siteWhy) : h(me.app) + '에 연결합니다.'} 준비물: ${h(now.need)}</p></div></div>
 ${helpSteps(now.steps.map((s, i) => [h(s.title), strip(s), shots[i]]))}
 ${helpGo('/room#connect-' + k, names[k] + ' 연결 시작하기', '<small>협업실에서 할 일이 하나씩 나옵니다</small>')}
 ${helpMore(folds)}${dev}`;
}

// ── 주제 4 · 일 맡기기 ───────────────────────────────────────
function helpWork() {
  const line = threadLine([
    { role: 'owner', title: '나', note: '할 일 적기' }, { role: 'pickle', title: '피클', note: '일 나누기' }, { role: 'duet', title: '듀엣', note: '준비할 일 정리' },
    { role: 'muse', title: '뮤즈', note: '안내 문구 쓰기' }, { role: 'dots', title: '닷츠', note: '날짜와 장소 확인' }, { role: 'pickle', title: '피클', note: '하나로 모으기' }, { role: 'owner', title: '나', note: '결과 확인' },
  ], '일이 흘러가는 순서');
  const ways = `<figure class="hp-two hp-relay" aria-label="일하는 순서 두 가지">
   <article><h3>동시에 따로</h3><div class="hp-draw is-same">${helpFaces(['duet', 'muse', 'dots'])}${helpArrow()}${avatar('pickle')}</div><p>모두 같은 글을 보고 각자 답합니다.</p><p class="hp-eg">예: 안내문에 대한 의견 세 가지 받기</p></article>
   <article><h3>차례대로 이어서</h3><div class="hp-draw">${avatar('duet')}${helpArrow()}${avatar('muse')}${helpArrow()}${avatar('dots')}${helpArrow()}${avatar('pickle')}</div><p>앞 비서의 결과를 다음 비서가 이어받습니다.</p><p class="hp-eg">예: 계획 → 글쓰기 → 사실 확인</p></article>
  </figure>`;
  return `<figure class="hp-line"><figcaption>예: “토요일 강연 안내문 만들어 줘”라고 적으면</figcaption>${line}</figure>
   <h2>이 순서로 하면 됩니다</h2>${helpSteps([
      ['한 줄 적고 ‘맡기기’ 누르기', '협업실을 열면 나오는 작업실 맨 위에 있습니다. 다른 화면에서는 메뉴의 ‘맡기기’를 누르면 옵니다.', helpShot('작업실', [['field', '토요일 강연 안내문 써 줘'], ['button', '맡기기']])],
      ['계획 보고 ‘시작’ 누르기', '누가 어떤 차례로 할지 보여 줍니다. 바꿀 것이 있으면 그것을 누르세요. 날짜, 장소, 분량처럼 꼭 지킬 것은 ‘자세한 내용’에 적으세요. 누르기 전에는 아무것도 보내지 않습니다.', helpShot('이렇게 진행합니다', [['face', '누가 할지는 피클이 정해요', 'pickle'], ['field', '오후 2시, 가온홀 2층, 무료'], ['button', '시작']])],
      ['‘일감’에서 지켜보기', '맡긴 일이 ‘진행 중’, ‘확인 필요’, ‘완료’ 가운데 어디인지 보입니다. 작업실의 ‘3D 현황판’에서는 비서들이 일하는 모습을 보고 눌러서 다룹니다.', helpShot('업무함', [['text', '강연 안내문 · 진행 중', 'box']])],
      ['결과 읽고 고르기', '마음에 들면 ‘완료 확정’, 고칠 곳이 있으면 ‘수정 요청’을 누르세요.', helpShot('최종 보고', [['face', '안내문을 완성했습니다', 'pickle'], ['button', '완료 확정', 'check'], ['light', '수정 요청']])],
      ['남길 것만 넘기기', '끝난 일은 ‘지식’의 결과물 선반에 놓입니다. ‘지식 창고로 넘기기’를 누르면 완료 확정도 함께 되고, 비서들이 다음 일에 참고합니다. 연결해 둔 옵시디언 폴더에도 저절로 들어갑니다.', helpShot('결과물 선반', [['text', '강연 안내문', 'paper'], ['button', '지식 창고로 넘기기']])],
      ['결과로 다음 일 맡기기', '글을 열고 ‘이어서 맡기기’나 ‘SNS 글로 만들기’를 누르세요. 그 글을 바탕으로 이어서 합니다.', helpShot('강연 안내문', [['button', '이어서 맡기기'], ['light', 'SNS 글로 만들기']])],
    ])}${helpGo('/room', '일 맡기러 가기', helpLink('/demo', '체험판에서 연습하기'))}
   <h2>내 분야를 깊이 쌓고 글로 올립니다</h2>${helpSteps([
      ['‘분야’에 이름 적기', '‘지식 → 결과물’에 있습니다. 질문을 하나씩 확인해 쌓고, 그 답으로 SNS 글을 씁니다.', helpShot('분야', [['field', 'AI 에이전트를 업무에 쓰기'], ['button', '이 분야로 시작']])],
    ])}
   <h2>오래 걸리는 일은 회차로 이어 갑니다</h2><p class="hp-sub">‘매주’, ‘꾸준히’, ‘10편 연재’처럼 적으면 알맞은 협업 방식을 제안합니다.</p>${helpSteps([
      ['꾸준한 일로 적기', '예: 매주 지원사업 소식을 조사해 쌓아 줘', helpShot('이렇게 진행합니다', [['field', '매주 지원사업 소식을 조사해 쌓아 줘'], ['radio-on', '나눠 모으기 · 추천']])],
      ['‘긴 일’에서 지켜보기', '‘일감 → 긴 일’에 몇 회차인지, 다음에 할 일이 무엇인지 보입니다. 부탁을 적거나 쉬게 할 수 있습니다.', helpShot('긴 일', [['text', '지원사업 소식 · 3/12회', 'refresh'], ['light', '쉬기']])],
    ])}
   <h2>넓은 일은 여럿이 나눠 합니다</h2>${helpSteps([
      ['시작 방법에서 고르기', '동시에 하고 합칩니다. 사용량은 늡니다.', helpShot('이렇게 진행합니다', [['field', '축제 사례를 조사해 줘'], ['radio-on', '여럿이 나눠 하기']])],
    ])}
   <h2>일하는 순서는 두 가지입니다</h2><p class="hp-sub">고르지 않아도 됩니다. 피클이 알맞은 순서를 정합니다.</p>${ways}` +
    helpMore([
      helpFold('누가 할지 정하는 방법', helpWords('workflow', ['피클에게 맡기기', '내가 직접 고르기', '피클 앱의 대화로 맡기기'], {
        '피클에게 맡기기': helpShot('자세히 맡기기', [['radio-on', '피클에게 맡기기'], ['radio', '내가 고르기']]),
        '피클 앱의 대화로 맡기기': helpShot('피클 대화', [['say', '강연 안내문을 이음에 맡겨 줘']]) })),
      helpFold('파일을 함께 보려면', helpWords('workflow', ['공동 자료실', '파일로 결과 내기'], {
        '공동 자료실': helpShot('공동 자료실', [['button', '파일 올리기', 'plus'], ['face', '피클에게 보여 주기', 'pickle']]),
        '파일로 결과 내기': helpShot('공동 자료실', [['text', '강연 안내문.docx', 'paper'], ['button', '이 파일로 제출', 'check']]) })),
      helpFold('결과는 어떻게 모이나요?', helpWords('workflow', ['결과 모으기', '최종 보고', '결과 문서'], {
        '결과 모으기': helpShot('업무함', [['ok', '세 비서가 모두 냈습니다', 'check'], ['button', '피클에게 보고 요청']]) })),
      helpFold('고칠 곳이 있거나 궁금할 때', helpWords('workflow', ['끝내기와 고쳐 달라고 하기', '앞 비서에게 돌려보내기', '댓글로 물어보기'], {
        '댓글로 물어보기': helpShot('댓글', [['face', '닷츠에게', 'dots'], ['say', '장소가 2층이 맞나요?']]) })),
      helpFold('피클에게 보낼 연습 글', `<p>강연 안내문을 세 비서가 차례로 살펴보는 예시입니다. 피클 앱에 보내면 <b>내 협업실</b>에 진짜 업무가 생깁니다. 구경만 하려면 ${helpLink('/demo', '체험판')}을 여세요.</p>
        <div class="snippet"><div class="row"><h4>시민 강연 안내문 검토</h4>${action('예시 복사', 'clip', 'copy', 'light', 'data-target="guide-example"')}</div><div id="guide-example" class="prose">${h(GUIDE.example)}</div></div>`),
    ]) + helpDev([
      ['업무 방식 세 가지', `<ul class="hp-modes">${GUIDE.modes.map(([name, who, how, queue]) => `<li><b>${h(name)}</b> <small>${h(who)}</small><p>${h(how)}</p><small>다음 업무 ${h(queue)}</small></li>`).join('')}</ul>`],
      ['비서가 지키는 규칙과 도구', guidePairs(helpPick('workflow', ['검토', '공유', '업무·댓글·제작 도구']))],
    ]);
}

// ── 주제 5 · 토론과 문서 ─────────────────────────────────────
function helpDebate() {
  const say = (k, text, last) => `<li class="${last ? 'is-last' : ''}">${avatar(k)}<div><b>${names[k]}${last ? ' · 정리' : ''}</b><p>${text}</p></div></li>`;
  const talk = `<figure class="hp-talk"><figcaption>예: “강연을 온라인으로도 열까요?”</figcaption><ol>
    ${say('duet', '멀리 사는 분도 올 수 있어서 좋습니다.')}${say('dots', '촬영 장비 빌리는 값을 먼저 확인해야 합니다.')}${say('muse', '당일에는 현장 분위기를 살리는 편이 낫습니다.')}
    ${say('pickle', '강연은 현장에서만 열고, 녹화한 영상을 나중에 올리는 방법을 권합니다.', true)}</ol></figure>`;
  const papers = [['운영계획서', '워드'], ['예산표', '엑셀'], ['참가 안내문', 'PDF'], ['결재 문서', '한글'], ['발표자료', '파워포인트'], ['안내 포스터', '그림']];
  return `<h2>의논방 · 비서들이 의견을 나눕니다</h2>${talk}${helpSteps([
    ['‘자세히 의논하기’에서 주제 적기', '‘일감 → 의논방’에 있습니다. 무엇을 정하고 싶은지 한 줄로 적으세요. 고를 것이 있으면 선택지도 적으세요.', helpShot('자세히 의논하기', [['field', '강연을 온라인으로도 열까요?'], ['button', '토론 시작']])],
    ['함께할 비서 고르기', '피클과 한 명 이상이면 됩니다. 처음에는 한 번씩만 말하게 해 보세요. 올린 자료는 초대한 비서가 모두 봅니다.', helpShot('함께할 비서', [['face', '피클', 'pickle'], ['face', '듀엣', 'duet'], ['face', '닷츠', 'dots']])],
    ['피클의 정리 읽기', '보고서는 워드 파일로 내려받을 수 있습니다.', helpShot('최종 보고', [['face', '권하는 방법과 이유', 'pickle'], ['light', '보고서 만들기', 'download']])],
  ])}<p class="hp-sub">빨리 묻고 싶으면 작업실의 ‘함께 의논하기’에 주제만 적으세요. 방식과 바퀴 수는 정하지 않아도 됩니다.</p>
   ${helpGo('/room#debate', '의논방 열기', helpLink('/room#operations', '참여할 앱 연결하기'))}
   <section id="production"><h2>문서 파일 만들기 · 행사 서류를 한 번에 만듭니다</h2>
   <figure class="hp-papers" aria-label="한 번 적으면 문서 여섯 가지가 나오는 그림">${helpShot('행사 정보', [['field', '행사 이름'], ['field', '날짜와 장소'], ['field', '예산']])}${helpArrow('한 번만 적으면')}<ul>${papers.map(([name, app]) => `<li>${icon('paper')}<b>${name}</b><small>${app}</small></li>`).join('')}</ul></figure>
   <p class="hp-sub">AI를 연결하지 않아도 됩니다. ‘불러오기’에서 ‘예시 채우기’를 누르면 바로 연습할 수 있고, 저장하기 전까지 적은 내용은 이 기기에만 남습니다.</p>
   <p class="hp-sub">일감의 ‘지식 노트’ 화면 오른쪽 위 ‘문서 파일 만들기’로 들어갑니다.</p>
   <p class="hp-go"><a class="secondary" href="/room#compose">문서 파일 만들기 열기</a></p></section>` +
    helpMore([
      helpFold('토론을 시작할 때', helpWords('workflow', ['토론 시작하기', '한꺼번에 말하기', '토론 방식 일곱 가지'], {
        '한꺼번에 말하기': helpShot('말하는 방식', [['radio', '차례대로'], ['radio-on', '한꺼번에']]) })),
      helpFold('토론이 멈추지 않게 하려면', helpWords('workflow', ['토론 이어 가기', '피클이 토론 이끌기'], {
        '토론 이어 가기': helpShot('의논방', [['face', '듀엣이 말할 차례', 'duet'], ['button', '듀엣에게 보낼 문구 복사', 'copy']]) })),
      helpFold('토론에 자료를 넣거나 문서로 받을 때', helpWords('workflow', ['토론에 자료 넣기', '토론을 문서로 받기'], {
        '토론에 자료 넣기': helpShot('토론 자료', [['light', '파일 올리기', 'plus'], ['light', 'Drive 링크 추가', 'link']]),
        '토론을 문서로 받기': helpShot('토론 보고서', [['button', 'DOCX 내려받기', 'download']]) })),
      helpFold('행사 서류를 만들고 확정할 때', helpWords('workflow', ['문서 만들기', '문서 여섯 가지와 확정하기', '저장한 제작 찾기와 복사', '문서를 만들 때 비서 부르기'], {
        '문서 만들기': helpShot('문서 파일 만들기', [['light', '예시 채우기'], ['button', '이음에 초안 저장']]) })),
      helpFold('완성된 문서 예시 받기', `<p>교육 행사를 예로 만든 파일입니다. 묶음 파일(ZIP)로 내려받습니다.</p><p class="hp-links"><a class="secondary" href="/examples/education.zip" download>기본 3종 받기</a> <a class="secondary" href="/examples/education-all.zip" download>6종 모두 받기</a></p>`),
    ]) + helpDev([['토론 첨부 파일 확인', guidePairs(helpPick('workflow', ['토론 첨부 파일 확인']))]]);
}

// ── 주제 6 · 글 올리기 ───────────────────────────────────────
function helpContent() {
  const line = threadLine([
    { role: 'owner', title: '나', note: '주제 적기' }, { role: 'gemini', title: '제미나이', note: '주제와 사실' }, { role: 'dots', title: '닷츠', note: '글과 그림' }, { role: 'owner', title: '나', note: '승인', state: 'now' }, { role: 'muse', title: '뮤즈', note: '올리기' },
  ], '글이 올라가는 순서');
  // 소금빵 그림. 휴대폰 안의 ‘사진’ 자리에 넣는다.
  const bread = '<svg viewBox="0 0 88 56" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 40C8 20 26 8 44 8s36 12 38 32c-6 6-12 8-20 6-6 4-30 4-36 0-8 2-14 0-20-6Z"/><path d="M27 13c-3 9-3 22-1 33M44 8v41M61 13c3 9 3 22 1 33"/><path d="M35 20h.1M52 18h.1M53 29h.1M36 32h.1"/></svg>';
  const phone = (name, me, photo, body, rules) => `<li><div class="hp-phone" aria-hidden="true"><b>${name}</b><p class="p-me">${avatar('owner')}${me}</p>${photo ? `<div class="p-photo">${bread}</div>` : ''}<p class="p-text">${body}</p></div>
    <h3>${name}</h3><ul>${rules.map((t) => '<li>' + t + '</li>').join('')}</ul></li>`;
  const way = (name, badge, faces, text, note) => `<article><h3>${name}${badge ? `<em class="state is-ok">${badge}</em>` : ''}</h3><div class="hp-draw">${faces}</div><p>${text}</p><p class="hp-eg">${note}</p></article>`;
  const count = (c) => contentPath[c].length;
  const dotsRow = (c) => `<li><b>${contentShort[c]}</b><span class="hp-count" aria-hidden="true">${'<i></i>'.repeat(count(c))}</span><small>${count(c)}단계</small></li>`;
  const late = typeof contentLate === 'function' ? contentLate() : '';
  return `<figure class="hp-line"><figcaption>예: 동네 빵집이 “이번 주 새 소금빵”이라고 적으면</figcaption>${line}</figure>
   ${late ? `<div class="band is-warn">${late}</div>` : ''}
   <h2>내가 할 일은 세 가지입니다</h2>${helpSteps([
      ['‘콘텐츠’에서 주제 적기', '올릴 곳과 시각도 함께 고르세요. 시각을 비우면 승인한 뒤 바로 올라갑니다.', helpShot('콘텐츠 자세히 맡기기', [['field', '이번 주 새 소금빵'], ['field', '토요일 오전 9시', 'time']])],
      ['글과 사진 보기', '날짜, 가격, 이름은 꼭 직접 확인하세요. 지적이 있는 글은 ‘지적한 것 고쳐 달라기’ 하나로 다시 부탁합니다.', helpShot('승인할 글', [['photo', '사진', 'post'], ['text', '갓 구운 소금빵이 나왔어요']])],
      ['승인하기', '승인한 글만 올라갑니다. 승인하지 않으면 아무 곳에도 올라가지 않습니다.', helpShot('승인할 글', [['button', '승인하고 올리기', 'check'], ['light', '비서에게 고쳐 달라기']])],
    ])}${helpGo('/room#content', '콘텐츠 열기')}
   <h2>올리는 방법은 둘 중 하나입니다</h2><figure class="hp-two" aria-label="올리는 방법 두 가지">
     ${way('내가 승인한 뒤 올리기', '처음에는 이것', avatar('dots') + helpArrow() + avatar('owner') + helpArrow() + avatar('logo'), '내가 보고 누른 글만 올라갑니다.', '처음부터 이렇게 정해져 있습니다')}
     ${way('승인 없이 올리기', '', avatar('dots') + helpArrow() + avatar('logo'), '검수 비서가 틀린 곳을 바로 고치고 정한 시각에 올립니다. 내용을 믿기 어렵다고 멈춘 글만 나에게 먼저 묻습니다.', '올린 글은 이음에서 지울 수 없으니 익숙해진 뒤에 고르세요')}
   </figure>
   <h2>올리는 곳마다 이렇게 다릅니다</h2><ul class="hp-phones">
     ${phone('인스타그램', '우리 빵집', true, '갓 구운 소금빵이 나왔어요 #소금빵', ['사진 1장 이상이 꼭 있어야 합니다', '글은 2,200자까지', '해시태그 30개까지'])}
     ${phone('쓰레드', '우리 빵집', false, '오늘 소금빵은 11시에 나옵니다. 식기 전에 오세요.', ['글은 500자까지로 짧습니다', '사진 없이도 됩니다'])}
     ${phone('페이스북 페이지', '우리 빵집', true, '새 메뉴를 소개합니다. 자세한 이야기는 아래에 적었습니다.', ['글은 5,000자까지', '사진 없이도 됩니다', '개인 프로필에는 못 올립니다'])}
     ${phone('X', '우리 빵집', false, '소금빵이 11시에 나옵니다. 오늘은 50개만 굽습니다.', ['글은 한글 140자쯤으로 가장 짧습니다', '길면 이음이 앞 문장만 남깁니다', '한 건마다 X에 요금을 냅니다(약 0.015달러)'])}
   </ul>
   <h2>계정은 처음 한 번만 연결합니다</h2><div class="hp-once"><ul>${Object.keys(contentPath).map(dotsRow).join('')}</ul>
     <div><p>그림을 보면서 한 단계씩 합니다. 마치면 ‘올릴 준비 확인’이 글을 올리지 않고 점검만 해 줍니다.</p><p class="hp-go"><a class="secondary" href="/room#content-accounts">계정 연결하기</a></p></div></div>
   <h2>올리기 전에 알아 두세요</h2><div class="hp-lists">
     ${helpList('yes', '됩니다', ['글과 사진 올리기. 사진은 10장까지', '날짜와 시각을 정해 두기', '요일마다 저절로 만들기', 'AI 사진에 ‘AI로 만듦’ 표시 붙이기'])}
     ${helpList('no', '안 됩니다', ['영상·릴스·스토리 올리기', '올린 글을 이음에서 고치거나 지우기', '정한 시각이 하루 넘게 지난 글 올리기'])}
   </div>` +
    helpMore([
      helpFold('계정 연결 순서 모두 보기', `<p>처음 한 번 메타 개발자 사이트에서 무료 앱을 만들어 연결해야 합니다. 앱은 하나만 만들어 인스타그램·쓰레드·페이스북에 같이 씁니다. X는 X 개발자 사이트에서 따로 만듭니다.</p>${contentGuide()}
        <p>메타나 X에서 복사한 ‘토큰’과 ‘시크릿 코드’는 이음 화면에만 넣고 비서와의 대화에는 넣지 마세요.</p><p>인스타그램·쓰레드·페이스북은 실제 계정으로 연결했고, 페이스북 페이지는 글이 올라가 다른 사람에게 보이는 것까지 확인했습니다(2026년 12월). X는 X의 답을 흉내 낸 서버로만 시험했습니다. 첫 글은 로그아웃한 브라우저에서 잘 보이는지 보세요.</p>`),
      helpFold('‘확인 필요’가 보이면', '<p>올렸는데 메타의 답을 받지 못한 글입니다. 두 번 올라가지 않도록 이음은 다시 보내지 않고 기다립니다. 내 계정을 열어 글이 있는지 보고 ‘올라가 있음’이나 ‘안 올라감 · 다시 올리기’를 누르세요.</p>'),
      helpFold('초안만 만들기와 카드뉴스', '<p>‘게재’의 ‘콘텐츠 자세히 맡기기’에서 고릅니다.</p><p><b>초안만</b>: 글과 사진까지 만들어 ‘초안’에 둡니다. 저절로 올라가지 않습니다. [올리기 준비]를 누르면 ‘승인 기다리는 글’로 가고, 승인해야 올라갑니다.</p><p><b>카드뉴스</b>: 사진 1장에 소식 1건입니다. 예: 5건 → 소식 5개와 사진 5장</p><p>피클에게 말로 시켜도 됩니다. 예: ‘AI 뉴스 5건으로 카드뉴스 초안 만들어 줘’. 피클이 맡긴 글은 ‘승인 없이 올리기’가 켜져 있어도 내가 승인해야 올라갑니다.</p>'),
      helpFold('정한 요일마다 저절로 만들기', '<p>‘콘텐츠 → 자동 설정’에 계정 소개, 읽는 사람, 말투, 피할 것을 적고 요일과 시각을 고르세요. 예: 월·목 오전 9시, 하루 전에 만들기 → 일·수 아침에 만들기 시작 → 승인하면 월·목 9시에 올라갑니다.</p><p>뉴스를 다루면 ‘다룰 소식’을 최근 3일로, 가게 이야기라면 상관없음으로 두세요. ‘사진 화풍’도 여기에서 고릅니다. 예: 종이 공예</p><p>확인하지 않은 글이 3건 쌓이면 새로 만들지 않고 쉽니다. 사진이 덜 와서 멈춘 글은 세지 않습니다. 한 건을 승인하거나 그만두면 저절로 다시 시작합니다(게시 3시간 전까지).</p>'),
      helpFold('ChatGPT에 만든 협업실이라면', '<p>정한 시각에 저절로 깨어나지 못합니다. 그 시각 뒤에 협업실을 열거나 비서가 확인하면 올라갑니다. 시각을 꼭 지켜야 하면 Cloudflare 협업실을 쓰세요.</p><p>비공개 사이트에서는 인스타그램과 쓰레드에 사진을 올릴 수 없습니다. 메타가 사진을 가져가지 못하기 때문입니다.</p>'),
      helpFold('글과 사진을 만드는 과정이 궁금하면', '<p>‘콘텐츠’에 주제를 적으면 세 단계로 만듭니다. <b>주제와 사실 → 글과 그림 → 올리기</b></p><p>한 비서가 원문을 열어 꼭 넣을 사실을 적고, 다른 한 비서가 같은 문구로 글과 그림을 함께 만듭니다. 이음이 글과 그림의 숫자·날짜를 사실과 맞춰 보고, 다르면 한 번 돌려보냅니다. 그래도 다르면 올리지 않고 나에게 묻습니다.</p><p>15분 안에 열지 않은 비서의 일은 요즘 오는 다른 비서에게 넘깁니다. 몇 시에 누구에게 넘기는지 카드에 나옵니다. 마지막은 뮤즈가 보고, 제때 오지 않으면 이음이 그대로 올립니다.</p><p>그림이 안 오면 쓰레드와 페이스북에는 글만 올리고 인스타그램은 쉽니다. 그릴 비서가 없으면 ‘사진 3장이 필요합니다’가 나옵니다. 지시문을 복사해 그림 앱에 붙여 넣고, 나온 그림을 올리면 이어 갑니다.</p><p>내가 승인한 글만 정한 시각에 올라갑니다(기본값).</p><p>내가 찍은 사진은 승인 화면의 ‘사진 넣기’로 넣습니다. 비서에게 고쳐 달라고 해도 그대로 남습니다.</p>'),
    ]);
}

// ── 주제 7 · 스스로 일하게 하기 ──────────────────────────────
function helpSchedule() {
  const way = (name, badge, draw, facts, faces) => `<article><h3>${name}${badge ? `<em class="state is-ok">${badge}</em>` : ''}</h3><div class="hp-draw">${draw}</div>
    <ul>${facts.map((t) => '<li>' + t + '</li>').join('')}</ul><p class="hp-who"><small>되는 비서</small>${helpFaces(faces)}</p></article>`;
  const screen = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4M8 20h8"/></svg>';
  const sign = (pic, text) => `<span class="hp-sign">${pic === 'pc' ? screen : icon(pic)}<small>${text}</small></span>`;
  const picture = `<figure class="hp-three" aria-label="비서를 깨우는 방법 세 가지">
    ${way('앱 · AI 앱이 스스로', '추천', sign('time', 'AI 앱의 예약') + helpArrow() + avatar('logo'), ['앱이 때가 되면 이음을 확인합니다', '컴퓨터를 꺼도 됩니다', '제미나이와 그록은 앱에서 되는지 먼저 시험하세요'], ['pickle', 'duet', 'muse', 'dots'])}
    ${way('서버 · 이음이 대신', '', avatar('logo') + helpArrow() + sign('bell', 'AI를 부름'), personalSite ? ['이음이 새 일을 확인하고 AI를 부릅니다', '이 협업실에서는 쓸 수 없습니다'] : ['이음이 새 일을 확인하고 AI를 부릅니다', '컴퓨터를 꺼도 됩니다'], ['duet', 'dots'])}
    ${way('PC · 내 컴퓨터가', '', sign('pc', '내 컴퓨터') + helpArrow() + avatar('logo'), ['설치한 프로그램이 이음을 확인합니다', 'Windows 컴퓨터를 켜 둬야 합니다'], labels)}
  </figure>`;
  return `<p class="hp-sub">비서마다 <b>하나만</b> 고르세요. 고르지 않은 방법은 쉽니다.</p>${picture}
   <h2>이렇게 정하세요</h2>${helpSteps([
      ['‘자세한 설정·기록’ 열기', '‘협업 운영 → 비서 연결’ 화면의 맨 아래에 있습니다.', helpShot('비서 연결', [['face', '피클', 'pickle'], ['face', '듀엣', 'duet'], ['light', '자세한 설정·기록']])],
      ['비서마다 하나 고르기', '‘비서별 자동 실행’에서 앱, 서버, PC 가운데 하나를 누르세요.', helpShot('비서별 자동 실행', [['radio-on', '앱'], ['radio', '서버'], ['radio', 'PC']])],
      ['저절로 일했는지 보기', '조금 기다렸다가 ‘활동 기록’을 여세요. 새 기록이 있으면 잘된 것입니다.', helpShot('활동 기록', [['ok', '듀엣이 확인했습니다', 'check']])],
    ])}${helpGo('/room#operations-ways', '깨우는 방법 고르기', helpLink('/room#operations-activity', '활동 기록 보기'))}` +
    helpMore([
      helpFold('비서마다 언제 확인하나요?', `<p>‘앱’을 골랐을 때입니다. 앱마다 예약하는 방법이 달라 처음 한 번 설정해야 합니다.</p><ul class="hp-when">${[
        ['pickle', '하루 한 번', '피클 앱의 예약'], ['duet', '새 일이 생기면', '이음이 Claude를 부릅니다. Claude 유료 요금제가 필요합니다'], ['muse', '5분마다', '뮤즈 앱의 예약'],
        ['dots', '1시간마다', 'ChatGPT의 예약'], ['gemini', '내가 부를 때', '앱의 예약이 되면 하루 한 번도 됩니다'], ['grok', '내가 부를 때', '앱의 예약이 되면 하루 한 번도 됩니다'],
      ].map(([k, when, how]) => `<li>${avatar(k)}<div><b>${names[k]} · ${when}</b><small>${how}</small></div><a class="inline-link" href="/room#operations-${k}" aria-label="${names[k]} 설정하기">설정하기</a></li>`).join('')}</ul>
        <p>급하면 그 비서의 앱에 “이음 업무 확인해줘”라고 보내세요.</p>`),
      helpFold('내 컴퓨터가 깨우게 하려면', `<p>꼭 필요한 것은 아닙니다. Windows 컴퓨터 한 대로 여섯 비서를 모두 맡기고 싶을 때 씁니다. 1분부터 3시간까지 확인하는 간격을 고를 수 있습니다.</p>
        ${helpWords('pcTool', ['코드 하나로 여러 비서', '작업 표시줄의 이음 그림(트레이)', '웹에서 원격 관리', 'ChatGPT Sites 협업실'], {
          '코드 하나로 여러 비서': helpShot('이음', [['code', 'ABCD-2345'], ['button', '연결 승인', 'check']]),
          '작업 표시줄의 이음 그림(트레이)': helpShot('작업 표시줄', [['lamp-ok', '초록 · 잘됨'], ['lamp-run', '파랑 · 일하는 중'], ['lamp-bad', '빨강 · 확인 필요'], ['lamp-rest', '회색 · 잠시 멈춤']]) })}
        <p class="hp-links"><a class="secondary" href="/room#connect-all">컴퓨터에 설치하기</a></p>`, 'pc'),
      helpFold('하루 한 번만 확인하게 하려면', `<p>${helpLines(GUIDE.timing)}</p>
        <ul class="hp-times">${GUIDE.schedule.map(([role, time, title, url, desc]) => `<li><time>${time}</time><div><b>${names[role]}</b><p>${h(desc)}</p></div><a class="inline-link" href="${h(url)}" aria-label="${h(title)} 공식 안내" target="_blank" rel="noopener noreferrer">공식 안내 ↗</a></li>`).join('')}</ul>`),
      helpFold('결과가 모이면 저절로 정리하게 하려면', helpWords('workflow', ['이음이 결과를 모아 주기'], {
        '이음이 결과를 모아 주기': helpShot('운영 설정', [['ok', '자율 협업 사용', 'check'], ['ok', '결과 모으기', 'check'], ['text', '이음이 대신 보고']]) })),
      helpFold('돈이 더 드나요?', helpNote(GUIDE.limits)),
    ]) + helpDev([
      ['세 가지 방식의 세부 사항', `<p>기본은 PC 없이 동작합니다. PC 연결 도구는 편의를 위한 선택 사항입니다. 비서마다 <b>하나만</b> 고르세요. 고르지 않은 방식은 쉽니다.</p>
        <ol>${GUIDE.connectOrder.map(([t, b, d]) => `<li><b>${h(t)}</b> <small>${h(b)}</small><p>${h(d)}</p></li>`).join('')}</ol>`],
      ['비서별 권장 문구', `<p>아래는 설정만 따로 요청하는 문구입니다. 이미 지침을 보냈다면 중복 전송하지 마세요. 권장 문구는 실제 예약이나 구독을 요청할 수 있습니다. 기존 설정을 먼저 확인하고 같은 요청을 두 번 처리하지 않도록 하세요.</p>
        <div class="method-grid">${labels.map((k) => recommendedSetup(k, 'schedule')).join('')}</div>
        <p>피클·뮤즈는 처리할 요청이 있을 때만 기존 업무 연결을 사용합니다. 조회 간격은 피클이 매일, 뮤즈가 5분입니다. 각 앱의 실행 시각과 최종 응답 시각은 달라질 수 있습니다.</p>`],
      ['조회·호출·이벤트 구독', guidePairs(helpPick('workflow', ['피클(매일)·뮤즈(5분) REST 조회', '듀엣 호출 연결', '닷츠 이벤트 구독', '협업 운영']))],
      ['PC 연결 도구 (ieum-connect) · 선택 사항', guidePairs(helpPick('pcTool', ['한 줄 설치', '설정 마법사', 'CLI 설치·로그인', '로그 보호']))],
      ['업무와 토론을 한곳에서 확인하기', `<p>이음은 피클 중심 협업입니다. 기본은 REST API와 각 앱의 기본 기능으로 <b>별도 PC 없이</b> 동작합니다. 피클·뮤즈는 REST API 폴링, 듀엣은 Claude Code API 트리거, 닷츠는 ChatGPT 예약과 MCP Events 구독을 사용합니다.</p>
        <p>업무 연결을 승인한 뒤 ${helpLink('/room#operations-skills', '협업 운영 → 비서 지침 → 지침 전문과 처음 설정 글')}에서 ‘처음 설정 글까지 복사’를 눌러 설정 요청과 전체 지침을 해당 비서에게 한 번 보내세요. 이음의 조회·전달 기록과 각 앱의 실행 기록을 대조하면 진행이 멈춘 단계를 찾을 수 있습니다. ‘조치 필요’ 띠에서 고칠 항목을 확인하세요.</p>`],
      ['예약 실행 확인', `<p>${h(GUIDE.check)}</p><p>${helpOut('https://ai.meta.com/muse/', 'Meta 뮤즈 기능 안내')}</p>`],
    ]);
}

// ── 주제 8 · 활동 기록 보기 ──────────────────────────────────
function helpLive() {
  const row = (k, what, tone, state, mean) => `<li><div>${avatar(k)}<p><b>${names[k]}</b><small>${what}</small></p><span class="state ${tone}">${state}</span></div><p>${mean}</p></li>`;
  return `<figure class="hp-log"><figcaption><span>활동 기록</span><span>이런 뜻입니다</span></figcaption><ul>
    ${row('muse', '업무 · 강연 초대 문구', '', '기다리는 중', '부탁이 도착했습니다. 비서가 확인할 차례입니다.')}
    ${row('duet', '토론 · 말할 차례', 'is-wait', '오래 기다림', '15분이 지났는데 아직입니다. 직접 불러 보세요.')}
    ${row('dots', '업무 · 날짜 확인', 'is-ok', '끝냄', '끝났습니다. 업무를 열면 결과가 있습니다.')}
   </ul></figure>
   <h2>늦는 비서가 있다면</h2>${helpSteps([
      ['‘오래 기다림’이 있는지 보기', '고장이 아닙니다. 답이 늦다는 뜻입니다.', helpShot('지금 진행 중', [['face', '듀엣 · 말할 차례', 'duet'], ['late', '오래 기다림']])],
      ['‘요청 문구 복사’ 누르기', '‘더 보기’를 누르면 나옵니다. 그 비서에게 보낼 말이 저절로 만들어집니다.', helpShot('지금 진행 중', [['light', '요청 문구 복사', 'copy']])],
      ['그 AI 앱에 붙여 넣기', '보내면 비서가 바로 확인합니다. 답은 이음에 올라옵니다.', helpShot('AI 앱의 대화', [['say', '이음에 말할 차례가 있어요'], ['button', '보내기', 'send']])],
    ])}${helpGo('/room#operations-activity', '활동 기록 열기')}` +
    helpMore([
      helpFold('화면에 있는 이름 알아보기', `<dl class="hp-fix">${[
        ['지금 진행 중', '아직 끝나지 않은 일입니다. ‘더 보기’를 누르면 댓글을 쓰거나 급하다고 표시할 수 있습니다.'],
        ['최근 한 일', '비서가 끝낸 일입니다. 예: 듀엣이 결과를 냈어요'],
        ['통합 업무 목록', '업무와 토론을 한곳에서 찾습니다.'],
        ['요청 기록', '누구에게 언제 맡겼고 언제 끝났는지 나옵니다.'],
        ['비서별 사용량', '비서마다 얼마나 일했는지 나옵니다.'],
      ].map(([name, what]) => `<div><dt>${name}</dt><dd>${what}</dd></div>`).join('')}</dl>`),
      helpFold('새 소식은 얼마나 자주 보이나요?', helpWords('workflow', ['활동 기록'], { '활동 기록': helpShot('활동 기록', [['button', '지금 점검', 'check']]) })),
    ]) + helpDev([['최신 지침 전달', guidePairs(helpPick('workflow', ['최신 지침 전달']))]]);
}

// ── 주제 9 · 안전하게 쓰기 ───────────────────────────────────
function helpSecurity() {
  const code = `<figure class="hp-two hp-code" aria-label="넣어도 되는 번호와 넣으면 안 되는 번호">
    <article class="is-yes"><h3>${icon('check')}넣어도 됩니다</h3><div class="hp-draw">${helpShot('내 컴퓨터의 창', [['code', 'ABCD-2345']])}<b class="hp-same" aria-hidden="true">=</b>${helpShot('이음 승인 화면', [['code', 'ABCD-2345']])}</div><p>내가 연 두 화면의 번호가 똑같을 때만 승인하세요.</p></article>
    <article class="is-no"><h3>${icon('close')}넣지 마세요</h3><div class="hp-draw">${helpShot('모르는 사람의 메시지', [['say', '지원 담당자입니다. 이 코드를 입력해 주세요'], ['code', 'ZXCV-9876']])}</div><p>누가 보내 준 번호는 사기입니다.</p></article>
   </figure>`;
  // ChatGPT에 만든 협업실은 로그인과 패스키를 ChatGPT가 맡아 그 부분을 뺀다.
  const lost = [['다른 기기로 ‘보안’ 열기', '‘협업 운영’ 아래에 있습니다.', helpShot('협업 운영', [['text', '보안', 'lock']])],
    ['‘모든 비서 연결 끊기’ 누르기', personalSite ? '나온 창에서 ‘모두 끊기’를 누르세요. 맡긴 일, 토론, 파일은 그대로 남습니다.'
      : '나온 창에서 ‘다른 기기 로그인도 끊기’가 켜져 있는지 보고 ‘모두 끊기’를 누르세요. 맡긴 일, 토론, 파일은 그대로 남습니다.',
    helpShot('보안', personalSite ? [['danger', '모든 비서 연결 끊기', 'lock']] : [['danger', '모든 비서 연결 끊기', 'lock'], ['ok', '다른 기기 로그인도 끊기', 'check']])],
    ...(personalSite ? [] : [['그 기기의 패스키도 삭제하기', '‘내 로그인’에서 잃어버린 기기를 찾아 ‘삭제’를 두 번 누르세요. 그래야 다시 들어오지 못합니다.', helpShot('내 로그인', [['text', '잃어버린 휴대폰', 'lock'], ['light', '삭제']])]]),
    ['필요한 비서만 다시 연결하기', '새로 연결하면 전처럼 일합니다.', helpShot('비서 연결', [['face', '피클', 'pickle'], ['light', '다시 연결', 'link']])]];
  return `<h2>번호는 내 화면에 뜬 것만 넣으세요</h2>${code}
   <h2>기기를 잃어버렸다면 바로 끊으세요</h2>${helpSteps(lost)}${personalSite ? '' : '<p class="hp-sub hp-after">로그인할 기기가 하나도 없나요? 설치 파일을 다시 열고 1을 누르세요. 새 버전으로 바꿀지 먼저 물으면 y를 누르세요. 등록 화면에서는 ‘패스키를 잃어버렸어요’를 켜세요.</p>'}${helpGo('/room#operations-security', '보안 화면 열기')}
   <h2>누가 무엇을 볼 수 있나요?</h2><div class="eg hp-sight">${easyGuide.sight()}</div><p class="hp-sub">주민등록번호, 비밀번호, 카드 번호는 업무 글과 파일에 넣지 마세요. 맡은 비서가 그 내용을 읽습니다.</p>` +
    helpMore([
      helpFold('비서 연결을 끊으려면 어떻게 하나요?', helpNote(GUIDE.faq.find(([q]) => q === '비서 연결을 끊으려면 어떻게 하나요?')[1], helpShot('연결된 비서', [['face', '듀엣', 'duet'], ['light', '끊기']]))),
      helpFold('모르는 연결이 보일 때', `<ol><li>${personalSite ? '‘연결된 비서’' : '‘연결된 비서’와 ‘내 로그인’'}에서 모르는 것의 ‘끊기’를 두 번 누릅니다.</li><li>확실하지 않으면 ‘모든 비서 연결 끊기’를 누릅니다.</li><li>쓰던 비서만 다시 연결합니다.</li></ol>`),
      helpFold('이음이 지켜 주는 것', helpWords('security', [...(personalSite ? [] : ['지문 재확인', '로그인 유지', '모든 기기 로그아웃']), '보안 화면', '승인 화면 경고', '오래 안 쓰면 저절로 끊김', '키 복사'])),
      helpFold('공개되는 화면과 나만 보는 화면', `${personalSite ? publicPrivacy() : `<p>${helpLines(GUIDE.privacy)}</p>`}<p class="hp-links">${helpLink('/privacy', '개인정보 처리 안내 읽기')}</p>`),
    ]) + helpDev([['연결을 끊을 때 지워지는 것', guidePairs([...helpPick('security', ['모두 끊기']), ...helpPick('faq', ['방식별로 연결을 해제하려면 어떻게 하나요?'])])],
      ...(personalSite ? [['이 설치본의 공개 범위', `<p>${h(GUIDE.privacy)}</p>`]] : [])]);
}

// ── 주제 10 · 안 될 때 ───────────────────────────────────────
// [증상 묶음, 그림, 더 물어보는 것(guide.json의 faq 제목), [이렇게 보이면, 이렇게 하세요]…] · 글자만 적은 줄은 faq의 질문과 답을 그대로 쓴다.
const helpTrouble = () => [
  ['로그인이 안 돼요', 'lock', [], [
    ...(personalSite ? [
      ['연결하다가 로그인하래요', '‘ChatGPT로 로그인’을 누르세요. 협업실을 만든 계정으로 로그인하면 하던 단계가 다시 열립니다.']] : accessLogin ? [
      ['연결하다가 로그인하래요', '‘다시 열기’를 누르세요. 회사 로그인 창에서 로그인하면 하던 단계가 다시 열립니다.'],
      ['로그인했는데 들어가지지 않아요', '이 협업실의 관리자로 정한 이메일인지 보세요. 다른 이메일이면 로그아웃한 뒤 다시 로그인하세요.']] : [
      ['QR을 찍었는데 휴대폰이 로그인하래요', '이음에 들어온 적이 없는 휴대폰이면 컴퓨터의 QR 아래 ‘이 휴대폰이 처음이에요’를 먼저 누르세요. 등록이 끝나면 위 QR을 다시 찍으세요.'],
      ['연결하다가 로그인하래요', '‘로그인하고 이어 하기’를 누르세요. 로그인하면 하던 단계가 다시 열립니다.'],
      ['지문으로 열리지 않아요', '등록한 기기인지 보세요. 새 기기라면 이미 로그인한 기기에서 ‘협업 운영 → 보안 → 내 로그인 → 휴대폰 추가 (QR)’를 누르세요. 로그인한 기기가 하나도 없으면 설치 파일을 다시 열고 1을 누르세요.'],
      ['휴대폰 QR이 안 돼요', '두 기기의 블루투스와 인터넷을 켜고 가까이 두세요. 처음이면 ‘휴대폰 QR로 등록’을 먼저 하세요.']]),
    ...(personalSite ? [] : [['‘데이터베이스 업데이트 필요’가 나와요', '설치 파일을 다시 열고 y를 누르세요. 맡긴 일은 지워지지 않습니다.']]),
    '쓰다가 로그인이 풀렸어요',
    ['업무가 하나도 안 보여요', '다른 주소를 열었을 수 있습니다. 설치할 때 받은 주소인지 확인하세요.']]],
  ['비서가 연결되지 않아요', 'link', ['연결했는데 비서가 업무를 못 찾아요', '듀엣이 토론에서 이음을 못 찾아요', '브라우저를 계속 열어 둬야 하나요?', '처음 설정 글을 보내면 설정이 모두 끝나나요?', '비서의 지침이 바뀌면 다시 보내야 하나요?'], [
    ['앱이 주소를 못 찾는대요', '내 협업실 주소인지 보세요. ‘/room’은 빼고 ‘/mcp’만 붙입니다. 듀엣은 ‘/bridge’입니다.'],
    ['“이음 도구가 없다”고 답해요', '앱에 이음이 들어 있는지 보고 새 대화에서 다시 보내세요. ChatGPT는 @를 눌러 이음을 골라야 합니다.'],
    ['연결을 추가하는 메뉴가 없어요', '컴퓨터의 인터넷 브라우저로 열어 보세요. 그래도 없으면 요금제나 지역 때문일 수 있습니다. 컴퓨터에 설치하는 방법을 쓰세요.'],
    ['승인했는데 연결됐다고 안 나와요', '‘승인했습니다’는 앱에 허락만 나간 때입니다. 화면의 메시지를 비서에게 보내세요. 비서가 들어오면 저절로 바뀝니다.'],
    ['잘되다가 끊겼어요', '앱 연결은 30일 동안 안 쓰면 끊기고, 계속 써도 90일마다 다시 승인합니다. ‘비서 연결’에서 새로 연결하세요.'],
    ['피클이 “403”이라고 답해요', '연결은 멀쩡합니다. 주소를 직접 열면 막힙니다. 피클 전용 브라우저의 이음 화면에서 ‘연결 시험’이나 ‘예약 조회’를 눌러 여세요.'],
    ['비서가 “401”이라고 답해요', '연결이 끊겼거나 키가 멈췄습니다. ‘비서 연결’에서 새로 연결하거나 새 키를 넣으세요.'],
    ['피클의 번호가 안 맞아요', '번호는 15분 동안만 씁니다. ‘새 메시지 만들기’를 눌러 새 메시지를 보내세요.'],
    ['모든 비서가 한꺼번에 끊겼어요', '설치할 때 쓴 AI에게 “이음을 내 주소로 다시 배포해 줘”라고 말하세요.']]],
  ['비서가 일을 안 해요', 'time', ['부탁은 갔는데 결과가 안 보여요', '멈춘 일은 언제 다시 시작하나요?', '‘단계가 바뀌었다’고 나와요', '예약한 시각 전에 답을 받을 수 있나요?', '내가 직접 고른 일도 뮤즈가 낼 수 있나요?', '비서가 작은 것까지 자꾸 묻나요?'], [
    ['부를 때만 일해요', '그 앱의 예약이 켜져 있는지 보세요. 이음이 앱의 예약을 대신 켜지는 못합니다.'],
    ['모두 ‘일시정지 중’이라고 답해요', '협업실 맨 위 띠에서 ‘지금 다시 시작’을 누르세요.'],
    ['뮤즈가 멈췄어요', '뮤즈 앱에 승인 창이 떠 있는지 보세요. ‘항상 허용’으로 바꾸면 멈추지 않습니다.'],
    ['컴퓨터가 깨우는 방법인데 조용해요', '컴퓨터가 켜져 있고 작업 표시줄에 이음 그림이 있는지 보세요.'],
    '모두 냈는데 마지막 보고가 없어요',
    '‘늦어짐’과 ‘문제 발생’은 어떻게 다른가요?']],
  ['토론이 멈췄어요', 'chat', ['비서가 토론 자료를 봤는지 어떻게 아나요?', '드라이브에 있는 파일로 토론하려면 어떻게 하나요?'], [
    '토론을 시작했는데 다음 비서가 답하지 않아요',
    ['모두 말했는데 결론이 없어요', '피클 차례입니다. 피클을 부르세요.'],
    ['투표를 할 수 없어요', '토론을 시작할 때 선택지를 2개 이상 적어야 합니다.'],
    '의논방에서 비서가 그림이나 링크를 못 봐요']],
  ['파일이 말썽이에요', 'folder', ['문서 파일이 만들어지지 않아요', '비서는 파일에서 무엇을 읽나요?', '고친 파일을 다시 올리려면 어떻게 하나요?', '비서가 앱에서 만든 파일을 못 보내요', '드라이브 링크와 드라이브 연결은 어떻게 다른가요?', '구글 로그인 화면이 안 열려요', '드라이브 연결을 끊으면 파일도 사라지나요?'], [
    '비서가 내 파일을 못 열어요',
    '파일을 올렸는데 안 냈다고 나와요',
    ['파일이 안 올라가요', '파일 하나는 8MB까지입니다.']]],
  ['글이 안 올라가요', 'post', [], [
    ['‘확인 필요’가 보여요', '메타의 답을 못 받은 글입니다. 내 계정을 보고 ‘올라가 있음’이나 ‘안 올라감 · 다시 올리기’를 누르세요.'],
    ['정한 시각이 지났는데 그대로예요', '하루 넘게 지난 글은 올리지 않습니다. ‘다시 시도’를 누르면 지금 올립니다.'],
    ['다른 계정이 나왔어요', '확인하기 전에는 글이 올라가지 않습니다. ‘내 계정으로 다시 하기’를 누르세요.'],
    ['초대를 수락했는데 연결이 안 됐어요', '수락은 준비입니다. ‘콘텐츠 → 계정 연결’에서 ‘이어서 하기’를 눌러 마지막 단계까지 하세요.'],
    ['연결 창이 안 떠요', '주소창 끝에 팝업 차단 표시가 있으면 눌러서 허용하세요.'],
    ['인스타그램 사진이 안 올라가요', 'ChatGPT에 만든 비공개 협업실에서는 인스타그램과 쓰레드에 사진을 올릴 수 없습니다.']]],
];
function helpFix() {
  const group = ([name, pic, asks, rows]) => `<details class="fold"><summary>${icon(pic)}<span>${name}</span></summary><div class="hp-fold">
     <dl class="hp-fix">${rows.map((row) => (typeof row === 'string' ? helpPick('faq', [row]).map(([q, a]) => [h(q), helpLines(a)])[0] : row)).map(([see, act]) => `<div><dt>${see}</dt><dd>${act}</dd></div>`).join('')}</dl>${asks.length ? '<h4>자주 묻는 질문</h4>' + helpAsk(asks) : ''}</div></details>`;
  const flow = `<figure class="hp-find" aria-label="먼저 해 볼 일을 차례로 가리키는 그림"><ol>
    <li><i>1</i><div><h3>‘비서 연결’ 맨 위에 ‘조치 필요’가 있나요?</h3><p>있으면 거기 적힌 대로 하세요. 없으면 2번으로 넘어가세요.</p></div></li>
    <li><i>2</i><div><h3>AI 앱에 한마디 보내 보세요</h3><p><b class="hp-say">${h(GUIDE.easy.say)}</b></p></div></li></ol>
    <div class="hp-fork"><article><h3>${icon('check')}답이 와요</h3><p>연결은 멀쩡합니다. 깨우는 방법을 다시 고르세요.</p>${helpLink('#schedule', '스스로 일하게 하기')}</article>
    <article><h3>${icon('close')}답이 없어요</h3><p>연결이 문제입니다. 그 비서를 다시 연결하세요.</p>${helpLink('#connect', '비서 연결하기')}</article></div></figure>`;
  return `<h2>먼저 이 두 가지를 해 보세요</h2>${flow}${helpGo('/room#operations', '비서 연결 열기')}
   <h2>어떤 문제인가요?</h2><div class="hp-folds hp-trouble">${helpTrouble().map(group).join('')}</div>
   <p class="hp-sub hp-warn">결과가 저장됐는지 모르겠다면 다시 보내기 전에 업무를 먼저 열어 보세요. 두 번 낼 수 있습니다.</p>` +
    helpDev([
      ['도구·토큰·예약 기록에 관한 질문', guidePairs(helpPick('faq', ['예약 실행으로 신고된 기록은 무엇인가요?', '통합 조회에서 보이는 일반 업무를 바로 처리하나요?', '목표 확인 주기를 설정하면 앱이 자동으로 실행되나요?',
        '토론 자료를 열 수 있는 도구인지 확인하고 싶어요', '토론 파일은 어떻게 나눠 받나요?', '뮤즈 연결에서 큰 파일을 한 번에 보내도 되나요?', '뮤즈가 상태만 확인해요', '접근 토큰이 만료됐어요', '개인 Google OAuth 앱을 쓰려면 어떻게 하나요?']))],
      ['연결 키(MCP 키)를 앱에 직접 넣는 경우', `<p>${h(GUIDE.key)}</p><div class="hp-copy"><code id="bridge-url">${h(location.origin)}/bridge</code>${action('주소 복사', 'copy', 'copy', 'light', 'data-target="bridge-url"')}</div>`],
      ['전용 브라우저 연결과 연습 예시', `<p>${h(GUIDE.browser)}</p><p>${h(GUIDE.exercise)}</p>`],
    ]);
}

// ── 틀 ───────────────────────────────────────────────────────
// 주제마다 [질문, 한 줄 답, 그리는 함수]
const helpBody = () => ({
  overview: ['이음은 어떻게 쓰나요?', '할 일을 한 번 적으면 여러 AI 비서가 나눠서 하고, 결과를 이음에 모아 줍니다.', helpOverview],
  install: personalSite ? ['협업실을 하나 더 만들 수 있나요?', '이 협업실은 이미 만들어져 있습니다. 하나 더 만들고 싶을 때만 아래를 보세요.', helpInstall]
    : ['내 협업실은 어떻게 만드나요?', '가입한 다음 설치 파일을 두 번 클릭하면 됩니다. 무료로 시작하고, 한 사람이 하나씩 만들어 씁니다.', helpInstall],
  connect: ['비서는 어떻게 연결하나요?', '쓰던 AI 앱에 이음 주소를 넣고 ‘승인’을 누르면 됩니다. 비서마다 처음 한 번만 하세요.', helpConnect],
  workflow: ['일은 어떻게 맡기나요?', '작업실 맨 위에 한 줄만 적으세요. 누가 무엇을 할지는 피클이 정합니다.', helpWork],
  debate: ['토론과 문서는 언제 쓰나요?', '정하기 어려운 일은 의논방에서 의견을 모으고, 행사 서류는 지식 노트 화면의 ‘문서 파일 만들기’에서 만드세요.', helpDebate],
  content: ['인스타그램·쓰레드·페이스북·X에 어떻게 올리나요?', '주제만 적으세요. 비서들이 글과 사진을 만들고, 내가 승인하면 이음이 올립니다.', helpContent],
  schedule: ['내가 부르지 않아도 일하게 하려면?', '비서를 깨우는 방법을 고르세요. 처음이라면 ‘앱’이 가장 쉽습니다.', helpSchedule],
  live: ['어디까지 됐는지 어디서 보나요?', '‘활동 기록’에서 봅니다. 기다리는 일, 늦는 일, 끝난 일이 한 줄씩 나옵니다.', helpLive],
  security: ['안전하게 쓰려면 무엇을 지키나요?', '번호는 내 화면에 뜬 것만 넣고, 기기를 잃어버리면 바로 ‘모든 비서 연결 끊기’를 누르세요.', helpSecurity],
  help: ['무엇이 안 되나요?', '두 가지만 해 보면 어디가 문제인지 알 수 있습니다. 그다음 증상을 고르세요.', helpFix],
});
function guidePage(first = helpSpot(location.hash).topic) {
  const body = helpBody(), groups = [...new Set(helpMenu.map((m) => m[3]))];
  const item = ([id, name, pic, , small]) => `<a href="#${id}"${id === first ? ' aria-current="page"' : ''}>${icon(pic)}<span>${name}${small ? `<small>${small}</small>` : ''}</span></a>`;
  const next = (i) => (helpMenu[i + 1] ? `<nav class="hp-next" aria-label="다음 주제"><a href="#${helpMenu[i + 1][0]}"><small>다음 주제</small><b>${helpMenu[i + 1][1]}</b>${icon('send')}</a></nav>` : '');
  // 처음 그릴 때는 늘 ‘한눈에 보기’가 켜져 있고, 바로 이어서 helpGoTo가 주소에 맞는 주제를 연다.
  return `<main class="hp"><div class="hp-side">
   <button type="button" class="hp-pick" id="hp-pick" aria-controls="hp-menu" aria-expanded="false"><span><small>무엇이 궁금하세요?</small><b id="hp-now">${helpMenu.find(([id]) => id === first)[1]}</b></span></button>
   <nav id="hp-menu" aria-label="안내 주제">${groups.map((g) => `<p>${g}</p>${helpMenu.filter((m) => m[3] === g).map(item).join('')}`).join('')}
    <p class="hp-foot"><a href="/guide">그림으로 보는 쉬운 안내</a><span>버전 ${h(GUIDE.version)}</span></p></nav></div>
  <div class="hp-body">${helpMenu.map(([id], i) => { const [ask, answer, draw] = body[id]; return `<section class="hp-topic" id="${id}"${id === 'overview' ? '' : ' hidden="until-found"'}><div class="hp-in">${pageHead(ask, answer)}${draw()}${next(i)}</div></section>`; }).join('\n')}</div></main>`;
}
// 주제 하나만 보인다. 숨긴 주제는 until-found라 브라우저 찾기(Ctrl+F)로는 찾힌다.
function helpShow(topic) {
  document.querySelectorAll('.hp-topic').forEach((x) => { x.hidden = x.id === topic ? false : 'until-found'; });
  document.querySelectorAll('#hp-menu a[aria-current], #hp-menu a').forEach((a) => {
    if (a.getAttribute('href') === '#' + topic) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  const name = helpMenu.find(([id]) => id === topic)[1];
  $('#hp-now').textContent = name;
  document.title = name + ' · 자세한 안내 · ' + GUIDE.title;
}
const helpMenuOpen = (open) => $('#hp-pick').setAttribute('aria-expanded', String(open));
function helpGoTo(focus = false) {
  const { topic, spot, role } = helpSpot(location.hash);
  if (role) chooseRole(role);
  helpShow(topic);
  helpMenuOpen(false);
  const box = spot && $('#' + spot);
  if (box) {
    // 접힌 곳에 있는 자리는 바깥 접힘부터 모두 펼친다.
    for (let x = box; x; x = x.parentElement) if (x.tagName === 'DETAILS') x.open = true;
    box.scrollIntoView?.({ block: 'start' });
  } else window.scrollTo?.(0, 0);
  const title = focus && document.querySelector('.hp-topic:not([hidden]) h1');
  if (title) { title.tabIndex = -1; title.focus({ preventScroll: true }); }
}
function helpStart() {
  if (!helpSpot(location.hash).role) chooseRole('pickle');
  helpGoTo();
  window.addEventListener('hashchange', () => helpGoTo(true));
  $('#hp-pick').addEventListener?.('click', () => helpMenuOpen($('#hp-pick').getAttribute('aria-expanded') !== 'true'));
  const main = document.querySelector('.hp');
  // 지금 주소와 같은 링크를 다시 눌러도 그 주제의 맨 위로 간다(주소가 안 바뀌어 hashchange가 없다).
  main?.addEventListener?.('click', (e) => { if (e.target.closest('a[href^="#"]')?.hash === location.hash) helpGoTo(true); });
  main?.addEventListener?.('keydown', (e) => { if (e.key === 'Escape' && $('#hp-pick').getAttribute('aria-expanded') === 'true') { helpMenuOpen(false); $('#hp-pick').focus(); } });
  // 찾기로 다른 주제의 글이 찾히면 그 주제로 바꾼다.
  main?.addEventListener?.('beforematch', (e) => { const found = e.target.closest?.('.hp-topic'); if (found) helpShow(found.id); });
}
