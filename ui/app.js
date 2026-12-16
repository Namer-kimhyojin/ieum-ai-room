'use strict';
const DEMO = location.pathname === '/demo';
const personalSite = typeof PERSONAL_INSTALL !== 'undefined' && PERSONAL_INSTALL;
const agentView = location.pathname === '/agent';
const roomLogin =
  '/signin-with-chatgpt?return_to=' +
  encodeURIComponent('/room' + (['#agents', '#compose', '#debate', '#automation', '#live'].includes(location.hash) ? location.hash : ''));

const $ = (sel) => document.querySelector(sel);
const root = $('#root'),
  modal = $('#modal');
const workers = ['duet', 'muse', 'dots'];
const names = { owner: '관리자', pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠' };
const duties = Object.fromEntries(Object.entries(GUIDE.roles).map(([key, r]) => [key, r.purpose]));
const labels = ['pickle', ...workers];
const h = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const paths = {
  pulse: '<path d="M2 12h5l3-8 4 16 3-8h5"/>',
  logo: '<path d="M14 6H9a6 6 0 0 0 0 12h1m0-6h4m0-6h1a6 6 0 1 1 0 12h-5" stroke-width="3.6"/><path d="M9 12h6" stroke-width="3.6"/>',
  chat: '<path d="M20 4H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h3v4l6-4h7a1 1 0 0 0 1-1V5a1 1 0 0 0-1-1ZM7 9h10M7 13h6"/>',
  box: '<path d="m3 13 3-9h12l3 9v7H3Z M3 13h5l2 3h4l2-3h5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 .1l3-3a5 5 0 0 0-7-7l-1 1m2 7a5 5 0 0 0-7-.1l-3 3a5 5 0 0 0 7 7l1-1"/>',
  send: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  search: '<circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  refresh: '<path d="M20 9a8 8 0 1 0 .1 6m0-11v5h-5"/>',
  leave: '<path d="M11 4H4v16h7m-1-8h11m-4-4 4 4-4 4"/>',
  time: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V3H3v13h2"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  paper: '<path d="M14 3H5v18h14V8Zm0 0v5h5M9 12h6m-6 4h6"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h5l2.5 3H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 10h18"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/>',
  lock: '<rect x="4" y="10" width="16" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/>',
  pickle:
    '<path stroke-width="4" d="M6 14a8 8 0 0 0 12-8m-8 12a8 8 0 0 0 8-12"/><path d="M6 14a3 3 0 1 0 4 4M14 6a2 2 0 1 1 4 0"/>',
  duet: '<path stroke-width="3" d="M6 12V7m4 11V5m4 13V8m4 6v-4"/>',
  muse: '<path stroke-width="2.3" d="M3 16c0-5 3-10 5-10 4 0 6 12 10 12 5 0 2-12-2-12S9 18 6 18q-3 0-3-2Z"/>',
  dots: '<g fill="currentColor" stroke="none"><circle cx="7" cy="8" r="3"/><circle cx="17" cy="8" r="3"/><circle cx="12" cy="16" r="3"/></g>',
  owner: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
};
const icon = (key) =>
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  paths[key] +
  '</svg>';
const avatar = (key) => '<span class="avatar ' + key + '">' + icon(key) + '</span>';
const brand = '<div class="brand"><b>' + icon('logo') + '</b>이음<span>AI 협업실</span></div>';
const now = () => Math.floor(Date.now() / 1000);
const time = (t) =>
  new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(t * 1000));
let state,
  role,
  mode = 'jobs',
  pick = null,
  filter = '전체',
  term = '',
  timer,
  mobileDetail = false;
function toast(s) {
  const n = $('#notice');
  n.textContent = s;
  n.className = 'show';
  clearTimeout(timer);
  timer = setTimeout(() => (n.className = ''), 3800);
}
function error(s) {
  const area = modal.open ? $('#modal .error') : $('#root .error');
  if (area) area.textContent = s;
  else toast(s);
}
function isOwner() {
  return role === 'owner';
}
function canPost() {
  return isOwner() || role === 'pickle';
}
function complete(j) {
  return canPost() ? !!j.final : !!j.results[role];
}
function ready(j) {
  return j.flow ? j.flow.active === 'pickle' || !!j.final : Object.values(j.results).every(Boolean);
}
function flowAlert(j) {
  if (!j.flow?.active || j.final) return '';
  return j.flow.blocked ? '문제 발생' : j.flow.stalled ? '지연' : '';
}
function stage(j) {
  if (canPost() && j.final) {
    if (j.lifecycle === 'awaiting_review') return '확인 대기';
    if (j.lifecycle === 'followup') return '수정 요청';
  }
  if (flowAlert(j)) return flowAlert(j);
  if (j.flow && !canPost() && !complete(j) && j.flow.active !== role) return '순서 대기';
  return complete(j)
    ? '완료'
    : canPost() && ready(j)
      ? '취합 대기'
      : role === 'muse'
        ? '검토 대기'
        : '진행 중';
}
function tag(j) {
  const label = stage(j);
  return (
    '<span class="tag ' +
    (flowAlert(j) ? 'attention' : label === '완료' ? 'done' : canPost() && ready(j) ? 'waiting' : '') +
    '">' +
    label +
    '</span>'
  );
}
function job() {
  return state.jobs.find((j) => j.id === pick);
}
function statusLine(j) {
  return Object.values(j.results).filter(Boolean).length + ' / ' + Object.keys(j.results).length;
}
function action(label, event, symbol, cls = 'light', extra = '') {
  return (
    '<button type="button" class="' +
    cls +
    '" data-action="' +
    event +
    '" ' +
    extra +
    '>' +
    (symbol ? icon(symbol) : '') +
    label +
    '</button>'
  );
}
const closeButton = () => action('', 'close', 'close', 'icon', 'aria-label="닫기"');
function dialog(title, html) {
  modal.innerHTML =
    '<div class="dialog-head"><h2>' +
    title +
    '</h2>' +
    closeButton() +
    '</div>' +
    html +
    '<div class="error" role="alert"></div>';
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
function demoState() {
  const jobs = [
    {
      title: '도시의 내일 · 시민 강연 안내',
      source:
        '1월 14일 오후 2시, 가온홀 2층. 정원 40명, 참가비 무료. 접수 링크는 미정입니다. 기존 전단에는 오후 3시, 50명으로 표기되어 있습니다.',
      results: {
        duet: '접수 링크 확정, 전단 시각·인원 수정, 좌석 40석 확인이 필요합니다.',
        muse: '도시의 내일을 함께 그려요. 1월 14일 오후 2시 가온홀 2층에서 만나요. 정원은 40명, 참가비는 무료입니다.',
        dots: '기존 전단의 시각은 오후 3시에서 2시로, 정원은 50명에서 40명으로 수정해야 합니다.',
      },
      final: null,
    },
    {
      title: '지역 기술 교류회 · 프로그램 검토',
      source: '오전 10시부터 11시까지 진행합니다. 발표 두 건은 각각 20분, 질의응답은 15분입니다.',
      results: { duet: '발표 40분, 질의응답 15분, 마무리 5분으로 구성할 수 있습니다.', dots: null },
      final: null,
    },
    {
      title: '겨울 워크숍 · 참가자 공지',
      source: '가상 워크숍은 금요일 오전 10시에 시작하고 준비물은 노트북입니다.',
      results: {
        muse: '금요일 오전 10시, 노트북과 함께 겨울 워크숍에 참여하세요.',
        dots: '장소가 정해지지 않았습니다.',
      },
      final: '금요일 오전 10시에 시작합니다. 노트북을 지참해 주세요. 장소는 추후 안내하겠습니다.',
    },
  ].map((j, i) => ({ ...j, id: 3 - i, created_at: now() - [420, 10200, 91000][i] }));
  return {
    role: 'owner',
    jobs,
    agents: labels.map((r) => ({ role: r, connected: false, last_seen: null })),
  };
}
let sim = DEMO ? demoState() : null;
function imitate(path, body) {
  const r = sim.role,
    j = sim.jobs.find((j) => j.id === body?.id);
  if (path === 'state')
    return {
      ...sim,
      jobs: sim.jobs
        .filter((j) => canPost() || Object.hasOwn(j.results, r))
        .map((j) => (canPost() ? j : { ...j, results: { [r]: j.results[r] }, final: null })),
    };
  if (path === 'jobs')
    sim.jobs.unshift({
      id: sim.jobs[0].id + 1,
      title: body.title,
      source: body.source,
      created_at: now(),
      results: Object.fromEntries(body.roles.map((k) => [k, null])),
      final: null,
    });
  if (path === 'result') j.results[body.role || r] = body.text;
  if (path === 'final') j.final = body.text;
  return { ok: true, id: path === 'jobs' ? sim.jobs[0].id : undefined };
}
let rpcId = 0;
async function agentCall(name, args = {}) {
  const response = await api('rpc', {
    jsonrpc: '2.0',
    id: ++rpcId,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  if (!response) return null;
  const result = response.result,
    body = result?.content?.[0]?.text;
  if (!body || result.isError) throw Error(body || '도구 응답을 확인할 수 없습니다.');
  return JSON.parse(body);
}
async function openNext() {
  const data = await agentCall('ieum_next');
  if (!data) return;
  state = { ...state, ...(data.skill ? { skill: data.skill } : {}), overdue: data.overdue || [] };
  if (!data.job) {
    render();
    dialog(
      '다음 업무',
      checkNotice() + '<p>' +
        (data.waiting?.active
          ? '순차 협업 #' +
            data.waiting.id +
            ' · ' +
            names[data.waiting.active] +
            (data.waiting.blocked
              ? ' 단계에 문제가 있습니다. 업무함에서 확인하세요.'
              : ' 단계에서 검토 중입니다.')
          : data.waiting
            ? '자동 협업 #' +
              data.waiting.id +
              ' · ' +
              data.waiting.pending.map((k) => names[k]).join(', ') +
              ' 결과 대기 중입니다.'
            : role === 'pickle'
              ? '지금 취합할 자동 협업이나 일반 업무 요청이 없습니다.'
              : '새로 제출할 자동 협업 업무가 없습니다.') +
        '</p>' +
        action('확인', 'close', null, 'light'),
    );
    return;
  }
  pick = data.job.id;
  filter = '전체';
  term = '';
  mobileDetail = true;
  await load();
  toast((data.job.automatic === false ? '취합 요청 #' : '자동 협업 #') + pick + ' 업무를 열었습니다.');
}
async function checkIssuedKey(key, role, field) {
  // Probe handshake only. Never display the key in diagnostics or mark the app connected.
  const probe = async (headers) => {
    try {
      const result = await fetch('/bridge', {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: {
            protocolVersion: '2025-11-25',
            clientInfo: { name: 'ieum-setup', version: '1' },
            capabilities: {},
          },
        }),
      });
      return result.ok && (await result.json()).result?.serverInfo?.name === 'ieum-' + role;
    } catch {
      return false;
    }
  };
  const [bearer, custom] = await Promise.all([
    probe({ Authorization: 'Bearer ' + key }),
    probe({ 'X-Ieum-Key': key }),
  ]);
  const ok = [bearer ? 'Bearer' : '', custom ? 'X-Ieum-Key' : ''].filter(Boolean);
  if (field)
    field.textContent = ok.length
      ? '서버 인증 확인 완료 · ' + ok.join(' / ') + '. 앱의 연결 확인은 별도로 진행하세요.'
      : '인증 방식을 확인하지 못했습니다. 이음 주소와 앱의 보안 설정을 확인하세요.';
}
function mcpSetup(k) {
  const item = state.agents.find((x) => x.role === k);
  const props = forRole(k);
  const text = item.mcp_seen
    ? '최근 도구 호출 ' + time(item.mcp_seen)
    : item.mcp_issued
      ? '키 발급됨 · 호출 대기'
      : '키 발급 전';
  const link = location.origin + '/bridge';
  dialog(
    names[k] + ' 외부 MCP 설정',
    '<div class="mcp-body"><div class="meta">' +
      avatar(k) +
      '<strong>' +
      text +
      '</strong></div>' +
      '<p>' +
      permissions[k] +
      '</p>' +
      (k === 'dots'
        ? '<p class="account-hint">ChatGPT 계정으로 닷츠를 사용한다면 이 키는 필요 없습니다. 별도 키로 연결할 때만 진행하세요.</p>'
        : '') +
      '<h3>외부 MCP 연결</h3><p>원격 MCP와 인증 헤더를 지원하는 앱에서 Streamable HTTP를 선택하세요. 별도 모델 API 키는 필요 없습니다.</p>' +
      '<div class="token" id="endpoint">' +
      h(link) +
      '</div>' +
      '<div class="actions">' +
      action('주소 복사', 'copy', 'copy', 'light', 'data-target="endpoint"') +
      action(item.mcp_issued ? '키 교체' : '키 발급', 'issuekey', 'lock', 'primary', props) +
      '</div>' +
      '<p>인증은 Bearer 또는 X-Ieum-Key 헤더 중 하나를 선택하세요. 키는 해당 앱의 보안 설정에만 입력하세요. OAuth나 계정 MCP를 사용한다면 별도 키를 발급할 필요가 없습니다.</p>' +
      (item.mcp_issued ? action('MCP 해제', 'askoff', null, 'light', props) : '') +
      '<h3>승인한 브라우저에서 사용</h3><p>헤더를 설정할 수 없는 앱에서는 연결 관리의 브라우저 연결을 사용하세요. 승인한 비서 화면에서도 같은 업무 도구를 사용합니다.</p>' +
      '<a class="inline-link" href="/guide#' +
      k +
      '">' +
      names[k] +
      ' 설정과 권장 문구 보기</a></div>',
  );
}
function recommendedSetup(k, area) {
  const p = PROMPTS[k];
  if (!p?.recommended || !p.method) return '';
  const id = 'recommend-' + area + '-' + k;
  const setup = k === 'dots' ? '/room#live' : '/room#automation';
  const label = k === 'dots' ? '닷츠 구독 상태 확인' : k === 'duet' ? '듀엣 호출 연결 →' : '5분 REST 조회 설정 →';
  const heading = area === 'schedule' ? avatar(k) + names[k] : '권장 방식';
  return `<section class="method-choice">
    <h3>${heading} · ${h(p.method)}</h3>
    <p>${h(p.support || '')}</p>
    <div class="actions">
      ${action('권장 문구 복사', 'clip', 'copy', 'light', `aria-label="${names[k]} 권장 문구 복사" data-target="${id}"`)}
      <a class="inline-link" href="${setup}">${label}</a>
    </div>
    <div class="prose" id="${id}" hidden>${h(p.recommended)}</div>
  </section>`;
}
function planSetup(k) {
  const p = PROMPTS[k];
  const muse = k === 'muse';
  dialog(
    names[k] + ' 협업 설정',
    '<div class="mcp-body"><p>처음에는 ‘지침 전문 → 지침 복사’ 한 번으로 시작하세요. 아래 문구는 필요한 부분만 따로 요청할 때 사용합니다. 기존 예약과 중복되지 않게 확인하고 인증 정보는 앱의 보안 입력란에만 넣으세요. 한 건 실행은 결과를 저장할 수 있습니다.</p><p>' +
      (muse
        ? '‘이음 뮤즈 업무’로 연결하세요. 뮤즈는 배정된 업무만 조회하고 문안마다 본인 승인 후 제출합니다. 일반 업무는 [업무 번호]를 실제 번호로 바꿔 요청하세요. 예약과 ‘다음 업무’에서는 제외됩니다.'
        : h(p.setupMcp)) +
      '</p>' +
      recommendedSetup(k, 'plan') +
      [
        ...(muse
          ? [
              ['업무 연결 요청', p.oauthWork],
              ['업무 연결 확인', p.oauthCheck],
            ]
          : [['연결 확인', p.checkMcp]]),
        ['기본 업무 지침', p.workMcp],
        ...(muse ? [[GUIDE.roleLabels.runManual, p.runManual]] : []),
        [k === 'dots' ? '한 건 검토 및 제출' : '한 건 실행 · 실제 업무 처리', p.runAccount || p.runOnce],
        ['대안 · 매일 반복 실행 설정', p.scheduleMcp],
      ]
        .map(
          ([label, txt], i) =>
            '<div class="plan"><div class="row"><h3>' +
            label +
            '</h3>' +
            action('복사', 'clip', 'copy', 'light', 'data-target="plan' + i + '"') +
            '</div>' +
            '<div class="prose" id="plan' +
            i +
            '">' +
            h(txt) +
            '</div></div>',
        )
        .join('') +
      (k === 'dots' ? '<a href="/guide#dots" class="inline-link">키 또는 브라우저용 문구 보기</a>' : '') +
      (muse ? '<a href="/guide#muse" class="inline-link">뮤즈 업무 연결과 다른 연결 방식 보기</a>' : '') +
      '<p>권장 방식이 지원되지 않을 때만 반복 실행을 요청하고 해당 앱에서 예약을 확인하세요. <a class="inline-link" href="/guide#schedule">비서별 권장 방식과 대안 보기</a></p></div>',
  );
}
// Keep an unfinished document in this tab only. A different login must
// neither see the editor nor receive a write meant for the previous owner.
function workspaceHeaders() {
  return !agentView && isOwner() && state?.compose_workspace
    ? { 'X-Ieum-Workspace': state.compose_workspace } : {};
}
let lockedDraft = null;
function resetDebate() {
  if (typeof livePulse !== 'undefined') livePulse.reset();
  if (typeof liveHub !== 'undefined') liveHub.reset();
  if (typeof automationCenter !== 'undefined') automationCenter.reset();
  if (typeof debateReport !== 'undefined') debateReport.reset();
  if (typeof monitorEdits !== 'undefined') monitorEdits.clear();
  if (typeof discussion !== 'undefined') discussion.reset();
  if (typeof debateHandoff !== 'undefined') debateHandoff.reset();
}
function requireLogin() {
  if (lockedDraft) return;
  if (!agentView && !DEMO && isOwner() && state?.compose_workspace && composer.suspend()) {
    resetDebate();
    lockedDraft = state.compose_workspace;
    role = state = pick = null;
    term = '';
    filter = '전체';
    mode = 'jobs';
    mobileDetail = false;
    modal.close();
    modal.innerHTML = '';
    $('#notice').textContent = '';
    root.innerHTML = '<main class="login">' + brand +
      '<section class="panel cp-recover"><h1>작성 중인 내용을 보관했습니다</h1>' +
      '<p>로그인 상태를 확인할 수 없습니다. 이 탭을 닫거나 새로고침하면 저장하지 않은 내용이 사라집니다.</p>' +
      '<p>새 탭에서 원래 계정으로 로그인하고 이 탭으로 돌아와 이어서 작성하세요.</p>' +
      '<a class="cta" href="' + roomLogin + '" target="_blank" rel="noopener noreferrer">새 탭에서 로그인</a>' +
      action('이어서 작성', 'resume-compose', 'refresh', 'primary') +
      '<div class="error" role="alert"></div></section></main>';
    return;
  }
  login();
}
async function resumeCompose() {
  const expected = lockedDraft;
  if (!expected || role || agentView || DEMO) return;
  const response = await fetch('/api/state', { cache: 'no-store' });
  if (!response.ok) return error('원래 계정으로 로그인한 뒤 다시 눌러 주세요.');
  const data = await response.json();
  if (expected !== lockedDraft) return;
  if (data.role !== 'owner' || data.compose_workspace !== expected)
    return error('작성할 때 사용한 계정과 다릅니다. 원래 계정으로 다시 로그인하세요.');
  state = data;
  role = 'owner';
  lockedDraft = null;
  mode = 'compose';
  history.replaceState(null, '', '/room#compose');
  composer.resume();
  render();
  toast('작성 내용을 복구했습니다. 변경 사항을 확인한 뒤 직접 저장하세요.');
}
async function api(path, body) {
  if (agentView) {
    if (path === 'state') return agentCall('ieum_list', { details: true });
    if (path === 'jobs') return agentCall('ieum_create', body);
    if (path === 'result') return agentCall('ieum_submit', body);
    if (path === 'final') return agentCall('ieum_finalize', body);
  }
  if (DEMO) return imitate(path, body);
  const res = await fetch(
    (agentView ? '/role-api/' : '/api/') + path,
    body
      ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...workspaceHeaders() }, body: JSON.stringify(body) }
      : { cache: 'no-store', headers: workspaceHeaders() },
  );
  if (res.status === 401 && path === 'check') return null;
  if (res.status === 401 && path !== 'login') {
    requireLogin();
    return null;
  }
  if (lockedDraft) return null;
  const data = await res.json();
  if (!res.ok) {
    throw Error(data.error || '요청을 처리할 수 없습니다.');
  }
  return data;
}
function login() {
  resetDebate();
  if (role) composer.reset();
  role = null;
  state = null;
  modal.close();
  pick = null;
  term = '';
  filter = '전체';
  mode = 'jobs';
  mobileDetail = false;
  if (!agentView) {
    root.innerHTML =
      '<main class="login">' +
      brand +
      '<section class="panel"><h1>내 협업실</h1><p>업무를 등록한 ChatGPT 계정으로 로그인하세요. 계정마다 업무함과 비서 연결이 분리됩니다.</p><a class="cta" href="' +
      roomLogin +
      '" target="_top">ChatGPT로 로그인</a><div role="alert" class="error"></div></section><a href="/">이음 홈</a></main>';
    return;
  }
  agentScreen(
    '<div class="key">' +
      icon('link') +
      '</div><h1>비서 입장</h1>' +
      '<p>전용 브라우저로 연결할 때만 이 화면을 사용하세요. 처음에는 사용자가 보내 준 역할별 요청 링크를 여세요. MCP 연결에는 브라우저 승인이 필요 없습니다.</p>' +
      '<p>사용자는 <a class="inline-link" href="/room#agents">연결 관리</a>에서 역할별로 연결을 시작하고 승인할 수 있습니다.</p>' +
      '<details class="manual-entry"><summary>일회용 로그인 코드로 입장</summary><form id="login"><label>연결 코드<input type="password" name="code" autocomplete="off" required maxlength="256" placeholder="직접 발급한 코드"></label><button class="primary">입장하기</button></form><small>사용자가 직접 입력하세요. 로그인 코드를 대화로 보내지 마세요.</small></details>',
  );
}
function agentScreen(body) {
  role = null;
  root.innerHTML =
    '<main class="login pairing">' +
    brand +
    '<section class="panel">' +
    body +
    '<div class="error" role="alert"></div></section><a href="/guide">연결 방법</a> · <a href="/">이음 홈</a></main>';
}
const markText = (mark) => '<strong class="match" dir="ltr">' + h(mark) + '</strong>';
const expiry = (t) => time(t) + '까지 · 한국 시간';
function joinButton(label, act, value) {
  return action(label, act, null, 'primary', 'data-value="' + h(value) + '"');
}
let waitingForOwner = false;
let polling = false;
function waitForDecision(data) {
  waitingForOwner = true;
  agentScreen(
    avatar(data.role) +
      '<h1>' +
      names[data.role] +
      ' · 승인 대기</h1>' +
      '<p>사용자에게 역할과 아래 확인 번호를 알려 주세요.</p>' +
      markText(data.mark) +
      '<small>' +
      expiry(data.until) +
      '</small><p>이 브라우저를 유지하세요. 사용자가 연결 관리에서 승인하면 업무함이 열립니다.</p>' +
      action('승인 상태 확인', 'poll', 'refresh'),
  );
}
async function pollDecision() {
  if (polling || !waitingForOwner) return;
  polling = true;
  try {
    const data = await api('check', {});
    if (!data) {
      waitingForOwner = false;
      agentScreen(
        '<h1>연결 요청이 종료됐습니다</h1><p>거절되었거나 기한이 지났습니다. 쿠키를 허용한 브라우저에서 새 요청 링크를 열어 주세요.</p>',
      );
    } else if (data.status === 'approved') {
      await load();
      waitingForOwner = false;
      if (role) toast(names[role] + ' 연결이 승인됐습니다.');
    } else if (root.querySelector('.error')) {
      root.querySelector('.error').textContent = '';
    }
  } catch {
    error('승인 상태를 다시 확인하고 있습니다.');
  } finally {
    polling = false;
  }
}
async function enterAgent() {
  const ticket = new URLSearchParams(location.search).get('join');
  const browser = await api('check', {});
  if (browser) {
    if (browser.status === 'pending') return waitForDecision(browser);
    if (ticket) {
      agentScreen(
        '<h1>이미 ' +
          names[browser.role] +
          '에 연결된 브라우저입니다</h1><p>다른 역할은 별도 브라우저를 이용하세요. 새 연결을 원하시면 기존 연결을 먼저 해제하세요.</p><a class="secondary" href="/agent">기존 업무함 열기</a>',
      );
      return;
    }
    return load();
  }
  if (!ticket) return login();
  try {
    const info = await api('preview', { ticket });
    agentScreen(
      avatar(info.role) +
        '<h1>' +
        names[info.role] +
        ' 연결</h1><p>' +
        permissions[info.role] +
        '</p>' +
        '<p>사용자가 보낸 역할과 일치할 때만 요청하세요. 비밀번호 입력은 필요 없습니다.</p>' +
        joinButton('연결 요청', 'request', ticket) +
        '<small>' +
        expiry(info.until) +
        '</small>',
    );
  } catch (e) {
    agentScreen(
      '<h1>연결 링크를 확인하세요</h1><p>' +
        h(e.message) +
        '</p><a class="secondary" href="/agent">기존 연결 확인</a>',
    );
  }
}
async function load() {
  const data = await api('state');
  if (!data) return;
  if (!state && data.role === 'owner' && location.pathname === '/room' && location.search?.includes('drive='))
    driveCallbackNotice(data.jobs);
  // Select only on entry. Reading the board must not advance the queue.
  if (agentView && !state && data.next_id != null && data.jobs.some((j) => j.id === data.next_id)) {
    pick = data.next_id;
    mobileDetail = true;
  }
  state = data;
  role = data.role;
  render();
  if (typeof resumeDriveDebate !== 'undefined' && resumeDriveDebate) return resumeDriveSource();
  if (mode === 'debate') await discussion.enter();
  if (mode === 'automation') await automationCenter.enter();
  if (mode === 'live') await liveHub.enter();
}
// Refresh an open board only when its data changed. This makes no requests to an AI provider.
async function syncOpenBoard() {
  if (
    DEMO ||
    document.hidden ||
    !role ||
    modal.open ||
    mode !== 'jobs' ||
    document.activeElement?.id === 'search'
  )
    return;
  const previous = state;
  try {
    const data = await api('state');
    if (
      !data ||
      state !== previous ||
      modal.open ||
      mode !== 'jobs' ||
      document.activeElement?.id === 'search'
    )
      return;
    const warnings = (board) => isOwner()
      ? board.agents.map(a => connectionWarning(a) + ':' + !!a.monitor?.overdue).join('|')
      : JSON.stringify(board.overdue);
    if (
      data.role !== role ||
      previous.browser_write !== data.browser_write ||
      previous.skill?.revision !== data.skill?.revision ||
      previous.skill?.version !== data.skill?.version ||
      previous.next_id !== data.next_id ||
      changedSkills(previous.skills, data.skills) ||
      JSON.stringify(previous.jobs) !== JSON.stringify(data.jobs) ||
      warnings(previous) !== warnings(data)
    ) {
      state = data;
      role = data.role;
      render();
    }
  } catch {
    toast('자동으로 갱신하지 못했습니다. 새로고침해 주세요.');
  }
}
if (!DEMO) setInterval(syncOpenBoard, 60000);
function changedSkills(before, after) {
  return labels.some((k) =>
    before?.[k]?.revision !== after?.[k]?.revision || before?.[k]?.version !== after?.[k]?.version,
  );
}
function roleSkill(k, skill) {
  if (DEMO || !skill || skill.role !== k || !labels.includes(k)) return '';
  const panel = 'skill-' + k;
  // Only a deliberate owner copy combines enrollment and the role manual.
  const setup = isOwner() && PROMPTS[k]?.recommended;
  const full = setup
    ? setup + '\n\n아래는 앞으로 적용할 업무 지침입니다. 위 설정 요청은 다시 실행하지 마세요. 최초 설정 중에는 업무를 처리하지 마세요.\n\n' + skill.name + ' · ' + skill.version + ' · ' + skill.revision + '\n' + skill.instructions
    : skill.instructions;
  return `<details class="role-skill" data-panel="${panel}" id="${panel}" ${expandedPanels.has(panel) ? 'open' : ''}>
    <summary>
      <span class="skill-caption"><b>${names[k]} · ${h(skill.name)}</b><span>버전 ${h(skill.version)}</span></span>
      <span class="skill-description">${h(skill.summary)}</span>
      <span class="skill-disclosure">지침 전문</span>
    </summary>
    <div class="skill-full">
      ${setup ? `<div class="setup-notice"><strong>한 번 보내기 · ${h(PROMPTS[k].method)}</strong>
        <p>‘지침 복사’에 초기 설정 요청과 업무 지침이 함께 들어갑니다. 연결된 ${names[k]} 대화에 한 번만 보내세요. 앱에서 지원하면 예약이나 구독이 등록될 수 있습니다. 본인 승인이 필요한 항목은 앱에서 확인하세요.</p></div>` : ''}
      <div class="row"><small>개정 ${h(skill.revision)}</small>
        ${action('지침 복사', 'copy', 'copy', 'light', 'data-target="instructions-' + k + '"')}
      </div>
      <div class="prose" tabindex="0" id="instructions-${k}">${h(full)}</div>
      <div class="skill-download"><a class="inline-link" href="/skills/ieum-${k}.zip" download>${names[k]} 스킬 받기 · ZIP</a>
        <small>이음에서는 별도 설치 없이 불러옵니다.</small></div>
    </div>
  </details>`;
}
function checkNotice() {
  if (DEMO || !canPost()) return '';
  const delayed = (isOwner() ? state.agents.filter(a => a.monitor?.overdue) : state.overdue || [])
    .map(a => names[a.role]).filter(Boolean);
  return delayed.length
    ? '<p class="check-notice" role="status"><b>조회 지연 · ' + h(delayed.join(', ')) +
      '</b> 목표 주기 안에 업무 또는 통합 조회가 없었습니다. 앱의 예약과 연결 상태를 확인하세요.</p>'
    : '';
}
function boardHeading() {
  if (!canPost()) return '';
  return `<div class="board-top ${mobileDetail ? 'hide-small' : ''}"><div class="row"><h1>${isOwner() ? '내 협업실' : '피클 업무함'}</h1>
 <div class="actions">${isOwner() && !DEMO ? action('피클에 맡기기', 'handoff', 'pickle', 'primary') : ''}${action('자료 등록', 'new', 'plus', isOwner() && !DEMO ? 'light' : 'primary')}</div></div>
 ${isOwner() && !DEMO ? '<div class="board-guide">두 등록 방식 모두 순차 협업을 선택할 수 있습니다. <a class="inline-link" href="/guide#workflow">등록 방식 비교</a></div>' : ''}
 <div id="tabs" class="stage-switch" aria-label="상태별 업무 보기"></div></div>`;
}
function render() {
  const tab = (id, label, sym) => action(label, id, sym, 'nav ' + (mode === id ? 'active' : ''));
  root.innerHTML =
    (DEMO
      ? '<aside><b>체험판</b><span>기본 협업 예시입니다. 실제 AI를 호출하지 않으며 새로고침하면 초기화됩니다. <a class="inline-link" href="/guide#workflow">순차 협업 안내</a></span><label>역할 <select id="switch">' +
        Object.keys(names)
          .map(
            (k) =>
              '<option value="' + k + '" ' + (k === role ? 'selected' : '') + '>' + names[k] + '</option>',
          )
          .join('') +
        '</select></label>' +
        action('초기화', 'reset', 'refresh', 'mini') +
        '</aside>'
      : '') +
    '<header><div class="wrap bar">' +
    brand +
    '<nav>' +
    tab('jobs', '업무함', 'box') +
    (DEMO ? '' : tab('debate', 'AI 토론방', 'chat') + tab('compose', '문서 제작', 'paper') + tab('automation', '자동화', 'time') +
      tab('live', '실시간 협업<span class="live-count" id="live-count" hidden></span>', 'pulse')) +
    (isOwner()
      ? tab('agents', '연결 관리', 'link') + '<a href="/guide" class="nav guide-link">사용 안내</a>'
      : '') +
    '</nav><div class="account">' +
    avatar(role) +
    '<b>' +
    names[role] +
    '</b>' +
    action('', 'refresh', 'refresh', 'icon', 'aria-label="새로고침" title="새로고침"') +
    (isOwner()
      ? '<a href="/" class="flat">홈</a>'
      : action('', 'leave', 'leave', 'icon', 'aria-label="로그아웃" title="로그아웃"')) +
    '</div></div></header>' +
    '<main class="wrap">' +
    (mode === 'live'
      ? liveHub.page()
      : mode === 'automation'
      ? automationCenter.page()
      : mode === 'debate'
      ? discussion.page()
      : mode === 'compose'
      ? composer.page()
      : mode === 'agents'
      ? agents()
      : (agentView ? roleSkill(role, state.skill) : '') +
        checkNotice() + boardHeading() +
        '<div class="columns ' +
        (canPost() ? 'with-counts ' : '') +
        (mobileDetail ? 'detailView' : '') +
        '"><section class="queue"><div class="row"><h1>' +
        (canPost() ? '업무 목록' : '담당 자료') +
        '</h1></div>' +
        (agentView ? action('다음 업무', 'next', 'box', 'light queue-next') : '') +
        '<label class="search">' +
        icon('search') +
        '<input id="search" type="search" value="' +
        h(term) +
        '" placeholder="제목 또는 업무 번호" aria-label="제목 또는 업무 번호 검색"></label>' +
        (canPost() ? '' : '<div id="tabs"></div>') +
        '<div id="list"></div></section><section class="panel detail" id="detail"></section></div>') +
    '</main>';
  if (typeof livePulse !== 'undefined') livePulse.start();
  if (mode === 'jobs') draw();
}
function draw() {
  const q = term.trim().toLowerCase();
  const items = state.jobs.filter(
    (j) => j.title.toLowerCase().includes(q) || (/^#?\d+$/.test(q) && Number(q.replace('#', '')) === j.id),
  );
  const stages = canPost() ? ['전체', '진행 중', '취합 대기', '완료'] : ['전체', '진행 중', '완료'];
  if (canPost() && state.jobs.some((j) => j.lifecycle)) stages.push('확인 대기', '수정 요청');
  if (state.jobs.some((j) => j.flow)) stages.push('문제 발생', '지연');
  if (!stages.includes(filter)) filter = '전체';
  const candidates = (f) =>
    items.filter((j) => {
      if (f === '전체') return true;
      if (flowAlert(j) || canPost()) return stage(j) === f;
      return f === '완료' ? complete(j) : f === '진행 중' && !complete(j);
    });
  const shown = candidates(filter);
  if (!shown.some((j) => j.id === pick)) pick = shown[0]?.id;
  const symbols = {
    전체: 'box', '진행 중': 'time', '취합 대기': 'paper', 완료: 'check',
    '확인 대기': 'time', '수정 요청': 'paper', '문제 발생': 'lock', 지연: 'time',
  };
  $('#tabs').innerHTML = stages
    .map((f) => {
      const count = candidates(f).length;
      const contents = canPost()
        ? `<span>${icon(symbols[f])}${f}</span><b>${count}</b>`
        : f + ' <span>' + count + '</span>';
      return action(
        contents,
        'filter',
        null,
        (canPost() ? 'stage-btn' : 'chip') +
          (filter === f ? ' on' : '') +
          ((f === '지연' || f === '문제 발생') && count ? ' stage-alert' : ''),
        `aria-pressed="${f === filter}" data-value="${f}"`,
      );
    })
    .join('');
  $('#list').innerHTML =
    shown
      .map(
        (j) =>
          '<button type="button" data-action="select" data-id="' +
          j.id +
          '" class="job ' +
          (pick === j.id ? 'chosen' : '') +
          '"><div class="row">' +
          '<span class="job-id">#' +
          String(j.id).padStart(3, '0') +
          '</span>' +
          tag(j) +
          '<time>' +
          time(j.created_at) +
          '</time></div><strong>' +
          h(j.title) +
          '</strong><div class="list-cue">' +
          (agentView && state.next_id === j.id ? '<b class="next-label">다음 업무</b>' : '') +
          h(jobCue(j)) +
          '</div><div class="row"><span class="faces">' +
          Object.keys(j.results).map(avatar).join('') +
          '</span><small>' +
          statusLine(j) +
          ' 제출</small></div></button>',
      )
      .join('') ||
    '<div class="empty">' +
      icon('box') +
      '<p>' +
      (state.jobs.length ? '조건에 맞는 업무가 없습니다.' : '등록된 자료가 없습니다.') +
      '</p></div>';
  $('#detail').innerHTML =
    action('업무함으로', 'back', null, 'back') +
    (job()
      ? details(job())
      : '<div class="blank">' +
        icon('paper') +
        '<h2>표시할 자료가 없습니다</h2><p>' +
        (isOwner()
          ? DEMO
            ? '역할을 바꾸거나 자료 등록으로 연습하세요.'
            : '필터와 검색어를 확인하거나 새 업무를 등록하세요.'
          : '배정과 현재 차례를 확인하세요. 일반 업무는 목록에서 직접 엽니다.') +
        '</p></div>');
}
function jobCue(j) {
  if (j.flow?.active) {
    const active = j.flow.active;
    return (
      '순차 협업 · ' +
      names[active] +
      (j.flow.blocked
        ? ' 문제 확인 필요'
        : j.flow.stalled
          ? ' 지연'
          : active === 'pickle'
            ? ' 최종 보고 대기'
            : active === 'muse'
              ? ' 초안 검토 대기'
              : ' 작성 차례')
    );
  }
  if (!canPost())
    return complete(j) ? '내 결과 제출 완료' : role === 'muse' ? '초안 검토 필요' : '내 결과 작성 대기';
  if (j.final) {
    if (j.lifecycle === 'closed') return '사용자 완료 확정';
    if (j.lifecycle === 'followup') return '수정 요청 · 새 업무 #' + j.followup_id;
    if (j.lifecycle === 'awaiting_review') return '최종 보고 · 사용자 확인 대기';
    return '피클 최종 보고 도착';
  }
  if (j.report_requested) return '피클 취합 요청 대기';
  if (!j.automatic && j.report) return '취합본 준비됨';
  const missing = workers.filter((k) => Object.hasOwn(j.results, k) && !j.results[k]);
  if (!missing.length) return '피클의 최종 보고 대기';
  return missing.map((k) => names[k]).join(' · ') + ' 결과 대기';
}
function earlierRoles(flow) {
  const index = flow.sequence.indexOf(flow.active);
  return flow.sequence.slice(0, Math.max(0, index));
}
function handoffRecipients(flow) {
  if (!flow?.active || flow.active === 'pickle') return [];
  return flow.sequence.slice(flow.sequence.indexOf(flow.active) + 1).filter((k) => workers.includes(k));
}
function readOnlyMuse() {
  return role === 'muse' && state?.browser_write === false;
}
function flowActionAllowed(j, type) {
  const f = j?.flow;
  if (!f?.active || j.final || readOnlyMuse()) return false;
  if (type === 'retry') return canPost() && (f.blocked || f.stalled);
  if (!canPost() && role !== f.active) return false;
  if (type === 'return') return earlierRoles(f).length > 0;
  return type === 'issue' && !f.blocked;
}
function flowCanWrite(j, k) {
  return !j.flow || (!j.final && !j.flow.blocked && j.flow.active === k);
}
function flowNextStep(j) {
  const f = j.flow;
  if (!f.active) return '모든 단계가 끝났습니다.';
  if (f.blocked) {
    const retry = f.retry_at
      ? time(f.retry_at) + ' 이후 ' + names[f.active] + '의 ‘다음 업무’ 조회 때 다시 열립니다.'
      : '관리자 또는 피클이 수동으로 다시 열어야 합니다.';
    return retry + (canPost() && f.retry_at ? ' 해결했다면 지금 다시 시도할 수 있습니다.' : '');
  }
  if (f.stalled)
    return '지연 기준을 넘겼습니다. 현재 담당자는 계속 제출할 수 있습니다. 해당 앱의 마지막 실행과 승인 요청을 확인하세요.';
  if (f.active === 'muse' && (isOwner() || role === 'muse'))
    return handoffRecipients(f).length
      ? '초안과 다음 담당자에게 전달할 내용을 함께 검토하고 문안마다 승인하세요.'
      : '제출할 초안을 직접 검토하고 문안마다 승인하세요.';
  if (role === f.active)
    return role === 'pickle'
      ? '원문과 자동 취합본을 대조한 뒤 최종 보고를 작성하세요.'
      : '원문과 전달받은 검토 자료를 확인한 뒤 결과를 작성하세요.';
  if (!canPost())
    return complete(j) ? '내 결과를 제출했습니다.' : '내 차례가 되면 결과를 작성할 수 있습니다.';
  return '해당 앱의 자동화 실행 기록을 확인하거나 한 번 직접 요청하세요.';
}
function connectionWarning(a) {
  const token = a?.muse_oauth_work || a?.oauth;
  if (token?.access_expired)
    return token.refresh_available
      ? '접근 토큰 만료 · 다음 호출에서 갱신을 확인하세요.'
      : '접근 토큰 만료 · 앱에서 다시 승인하세요.';
  if (!hasPath(a)) return '업무 연결을 아직 확인하지 못했습니다.';
  return '';
}
function flowTracker(j) {
  const f = j.flow,
    active = f.active;
  const connection =
    active && isOwner() && !DEMO ? connectionWarning(state.agents.find((a) => a.role === active)) : '';
  const prior = earlierRoles(f);
  const steps = f.sequence
    .map((k, i) => {
      const current = active === k;
      const done = !active || prior.includes(k);
      return `<li class="${current ? 'current' : done ? 'passed' : ''}"${current ? ' aria-current="step"' : ''}>
      <span class="step-mark">${done ? icon('check') : i + 1}</span>
      <b>${names[k]}</b><small>${current ? flowAlert(j) || '현재 단계' : done ? '완료' : '대기'}</small></li>`;
    })
    .join('');
  const controls = [
    ['retry', '다시 시도'],
    ['return', '이전 단계로 반려'],
    ['issue', '문제 알리기'],
  ]
    .filter(([event]) => flowActionAllowed(j, event))
    .map(([event, title]) =>
      action(title, event, event === 'retry' ? 'refresh' : null, event === 'retry' ? 'primary' : 'light'),
    )
    .join('');
  const alert = flowAlert(j);
  const heading = alert
    ? names[active] + ' 단계 · ' + alert
    : active
      ? names[active] + ' 차례'
      : '최종 보고 완료';
  const stats = [
    active && !f.blocked && f.due_at && '지연 기준 ' + time(f.due_at),
    f.attempts > 0 && '재시도 ' + f.attempts + '회',
  ]
    .filter(Boolean)
    .join(' · ');
  return `<section class="flow-board" aria-label="순차 협업 진행 상황">
    <div class="row"><h3>순차 협업</h3><small>${f.auto_assign ? '추천 담당 · ' : ''}버전 ${f.version}</small></div>
    <ol class="flow-track">${steps}</ol>
    ${
      active
        ? `<div class="flow-now${alert ? ' attention' : ''}">
      <div class="row"><b>${heading}</b><small>${stats}</small></div>
      ${f.problem ? '<div class="prose">' + h(f.problem) + '</div>' : ''}
      <p>${flowNextStep(j)}</p>
      ${connection ? '<p>' + names[active] + ' · ' + connection + ' <a class="inline-link" href="/room#agents">연결 관리</a></p>' : ''}
      ${f.feedback && (role === active || canPost()) ? '<div class="flow-feedback"><b>재검토 요청</b><div class="prose">' + h(f.feedback) + '</div></div>' : ''}
      ${controls ? '<div class="actions">' + controls + '</div>' : ''}</div>`
        : ''
    }
  </section>`;
}
function flowInputs(j) {
  const f = j.flow;
  if (!f?.inputs?.length) return '';
  const visible = f.inputs.filter(({ role: k }) => {
    const i = f.sequence.indexOf(k);
    return i >= 0 && (canPost() || i < f.sequence.indexOf(role));
  });
  if (!visible.length) return '';
  return `<section class="flow-inputs"><h3>앞 단계에서 전달한 검토 자료</h3>
    ${visible
      .map(
        ({ role: k, text }, i) => `<article><div class="row"><b>${names[k]}</b>
      ${action('복사', 'copy', 'copy', 'flat', 'data-target="review-input-' + i + '"')}</div>
      <div class="prose" id="review-input-${i}">${h(text)}</div></article>`,
      )
      .join('')}</section>`;
}
function flowRecords(j) {
  if (!j.flow) return '';
  const f = j.flow;
  const title = {
    created: '등록',
    submit: '결과 제출',
    return: '반려',
    issue: '문제 등록',
    retry: '다시 시도',
    final: '최종 보고 저장',
  };
  const events = [...(f.history || [])]
    .reverse()
    .map((e) => {
      const label = [
        names[e.role],
        e.target && '→ ' + names[e.target],
        e.automatic && '자동',
        title[e.action],
      ]
        .filter(Boolean)
        .join(' ');
      return `<li><time>${time(e.at)}</time><div><b>${h(label)}</b>${e.reason ? '<div class="prose">' + h(e.reason) + '</div>' : ''}</div></li>`;
    })
    .join('');
  const archive = canPost() ? [...(f.archive || [])].reverse() : [];
  return `<div class="flow-records">
    ${events ? '<details><summary>처리 이력 · ' + f.history.length + '건</summary><ol>' + events + '</ol></details>' : ''}
    ${
      archive.length
        ? `<details><summary>이전 버전 보기 · ${archive.length}건</summary>
      <p>반려 전 결과를 최근 12건까지 보관합니다. 현재 취합본에는 포함되지 않습니다.</p>
      ${archive.map((entry) => `<details><summary>${names[entry.role]} · 버전 ${entry.version} · ${time(entry.at)}</summary><div class="prose">${h(entry.text)}</div></details>`).join('')}</details>`
        : ''
    }
  </div>`;
}
function museTask(j) {
  if (readOnlyMuse())
    return '<p>기존 뮤즈 브라우저는 읽기 전용입니다. 관리자가 ‘연결 관리’에서 브라우저를 새로 연결하거나 ‘검토 후 등록’으로 승인한 문안을 저장할 수 있습니다.</p>';
  if (!j.automatic && !j.flow && !DEMO && isOwner()) {
    const request = PROMPTS.muse.runManual.replace('[업무 번호]', String(j.id));
    return (
      '<p>뮤즈에 업무 번호를 보내고 문안을 승인하세요. 같은 대화에서 이미 승인한 최신 문안은 그대로 제출할 수 있습니다. 직접 검토한 문안은 여기서 등록할 수도 있습니다.</p>' +
      '<div class="actions"><span id="muse-manual-request" hidden>' +
      h(request) +
      '</span>' +
      action('뮤즈 요청 복사', 'clip', 'copy', 'primary', 'data-target="muse-manual-request"') +
      action('검토 후 등록', 'muse', null, 'light') +
      '</div>'
    );
  }
  const message =
    !j.automatic && !j.flow && role === 'muse'
      ? '사용자가 지정한 업무 번호와 승인한 최신 문안이 일치할 때만 제출하세요.'
      : '이 문안에 대한 사용자 승인이 필요합니다.';
  return '<p>' + message + '</p>' + (isOwner() ? action('검토 후 등록', 'muse', null, 'light') : '');
}
function jobBrief(j) {
  const b = j.brief;
  if (!b?.task || (!canPost() && b.role !== role)) return '';
  const tasks = canPost()
    ? (b.assignments || []).filter((a) => workers.includes(a.role) && Object.hasOwn(j.results, a.role))
    : [];
  return `<section class="job-brief"><h3>${canPost() ? '피클 지침과 담당별 업무' : names[role] + ' 담당 업무'}</h3>
    <p>${h(b.task)}</p>
    ${tasks.length ? '<dl>' + tasks.map((a) => '<dt>' + names[a.role] + '</dt><dd>' + h(a.task) + '</dd>').join('') + '</dl>' : ''}
  </section>`;
}
function canRequestReport(j) {
  return !DEMO && isOwner() && j?.automatic === false && !j.flow && !j.final && !!j.report && ready(j);
}
function reportRequest(j) {
  if (!canRequestReport(j)) return '';
  const requested = !!j.report_requested;
  return `<div class="report-request">
    <small>${requested
      ? '피클이 ‘다음 업무’를 조회할 때 취합 요청을 볼 수 있습니다. 취소해도 결과는 유지됩니다.'
      : '요청하면 이 건을 피클의 ‘다음 업무’에 넣습니다. 피클의 REST 조회 기록을 확인하거나 직접 요청하세요.'}</small>
    ${action(requested ? '취합 요청 취소' : '피클에 취합 요청', 'reportrequest', requested ? null : 'pickle', requested ? 'light' : 'primary', `data-id="${j.id}" data-value="${requested ? 'no' : 'yes'}"`)}
  </div>`;
}
function relatedJob(id, label) {
  if (!canPost() || !state.jobs.some((entry) => entry.id === id)) return '';
  return action(label + ' #' + id + ' 열기', 'related', 'link', 'light', 'data-value="' + id + '"');
}
function feedbackNote(j) {
  if (!j.parent_id && !j.feedback) return '';
  return `<section class="followup-note">
    <div class="row"><h3>수정 요청${j.parent_id ? ' · 이전 업무 #' + h(j.parent_id) : ''}</h3>
    ${relatedJob(j.parent_id, '이전 업무')}</div>
    <div class="prose">${h(j.feedback)}</div>
  </section>`;
}
function canReview(j) {
  return !DEMO && isOwner() && j?.final && j.lifecycle === 'awaiting_review' && !j.closed_at && !j.followup_id;
}
function reviewStatus(j) {
  if (!canPost() || !j.final || !j.lifecycle) return '';
  let text;
  let controls = '';
  if (j.lifecycle === 'closed') {
    text = '완료 확정' + (j.closed_at ? ' · ' + time(j.closed_at) : '');
  } else if (j.lifecycle === 'followup') {
    text = '수정 요청 · 새 업무 #' + h(j.followup_id);
    controls = relatedJob(j.followup_id, '새 업무');
  } else if (j.lifecycle === 'awaiting_review') {
    text = '사용자 확인 대기';
    if (canReview(j)) {
      const props = 'data-id="' + j.id + '" data-value=';
      controls =
        action('수정 요청', 'reportreview', null, 'light', props + '"followup"') +
        action('완료 확정', 'reportreview', 'check', 'primary', props + '"confirm"');
    }
  } else return '';
  return `<div class="review-status"><b>${text}</b>${controls ? '<div class="actions">' + controls + '</div>' : ''}</div>`;
}
function details(j) {
  const assigned = workers.filter((k) => k in j.results && (canPost() || role === k));
  const n = assigned.filter((k) => j.results[k]).length,
    due = assigned.length - n;
  let cards = assigned
    .map((k) => {
      const value = j.results[k];
      const eligible = flowCanWrite(j, k);
      const taskButton =
        eligible && role === k && !readOnlyMuse() ? action('결과 작성', 'result', 'plus', 'primary') : '';
      return (
        '<article class="contribution">' +
        avatar(k) +
        '<div class="copy"><div class="row"><h3>' +
        names[k] +
        ' <small>' +
        duties[k] +
        '</small></h3>' +
        (value
          ? '<em>' + icon('check') + ' 제출됨</em>'
          : '<small>' +
            (!eligible
              ? j.flow?.active === k
                ? '문제 해결 대기'
                : '순서 대기'
              : k === 'muse'
                ? '사용자 검토 대기'
                : '결과 대기') +
            '</small>') +
        '</div>' +
        (value
          ? '<div class="prose">' +
            h(value) +
            '</div>' +
            resultFileLink(j, k) +
            (j.via?.[k] ? '<small>' + h(j.via[k]) + '</small>' : '')
          : (k === 'muse' && eligible ? museTask(j) : '') + taskButton) +
        '</div></article>'
      );
    })
    .join('');
  const report = canPost()
    ? '<section class="final"><div class="row"><h3>' +
      avatar('pickle') +
      '피클의 최종 보고</h3>' +
      (j.final
        ? action(j.flow ? '피클 대화용 보고 복사' : '복사', 'copy', 'copy', 'light', 'data-target="summary"')
        : ready(j) && role === 'pickle' && flowCanWrite(j, 'pickle')
          ? action('최종 보고 작성', 'final', 'plus', 'primary')
          : '') +
      '</div>' +
      (j.final
        ? '<div class="prose" id="summary">' + h(j.final) + '</div>' + resultFileLink(j, 'final') + reviewStatus(j)
        : '<p>' +
          (j.flow?.blocked
            ? '문제 해결 후 취합을 진행할 수 있습니다.'
            : due
              ? '아직 ' + due + '건의 결과를 기다리고 있습니다.'
              : role === 'pickle'
                ? '모든 결과가 도착했습니다. 원문과 취합본을 대조하고 최종 보고를 작성하세요.'
                : j.report_requested
                  ? '취합을 요청했습니다. 피클의 최종 보고를 기다리고 있습니다.'
                  : '결과가 모두 도착했습니다. 피클이 내용을 확인한 뒤 최종 보고를 작성할 수 있습니다.') +
          '</p>') +
      '</section>'
    : '';
  return (
    '<div class="meta">' +
    tag(j) +
    (j.automatic
      ? '<span class="auto-tag">자동 협업</span>'
      : !DEMO
        ? '<span class="manual-tag">직접 등록</span>'
        : '') +
    ' <b>#' +
    String(j.id).padStart(3, '0') +
    '</b> <span>·</span> ' +
    time(j.created_at) +
    ' 등록</div>' +
    (j.via?.created ? '<small>' + h(j.via.created) + '</small>' : '') +
    '<h2 class="title">' +
    h(j.title) +
    '</h2>' +
    (j.receipt ? '<p class="job-receipt">' + icon('paper') + '<span>' + h(j.receipt) + '</span></p>' : '') +
    feedbackNote(j) +
    (j.flow
      ? flowTracker(j)
      : canPost() && !j.final
        ? '<div class="next-cue">' +
          icon('time') +
          '<div><b>' +
          jobCue(j) +
          '</b>' +
          (j.results.muse === null
            ? '<small>뮤즈 문안은 직접 검토하고 승인해야 합니다.</small>'
            : !j.automatic && !DEMO && due
              ? '<small>일반 업무는 담당 비서가 업무함에서 직접 엽니다.</small>'
              : '') +
          reportRequest(j) +
          '</div></div>'
        : '') +
    (j.final ? report + (j.via?.final ? '<small>' + h(j.via.final) + ' 저장</small>' : '') : '') +
    jobBrief(j) +
    '<section class="source"><div class="row"><h3>' +
    icon('paper') +
    '공유 자료</h3>' +
    action('복사', 'copy', 'copy', 'flat', 'data-target="source"') +
    '</div><div class="prose" id="source">' +
    h(j.source) +
    '</div></section>' +
    (DEMO ? '' : `<section class="file-entry"><div>${icon('folder')}<b>공동 자료실</b></div>
      <div class="job-actions">
        ${action('자료실 열기', 'files', null, 'light', 'data-value="open" data-id="' + j.id + '"')}
        ${isOwner() && typeof autonomy !== 'undefined' ? autonomy.item('job',j.id) : ''}
        ${action('댓글', 'live-comments', 'chat', 'light', 'data-id="' + j.id + '"')}
      </div>
      <small>파일을 공유하고 댓글로 참여자에게 의견을 요청하세요.</small></section>`) +
    flowInputs(j) +
    '<div class="row count"><h3>' +
    (canPost() ? '담당별 결과' : '내 결과') +
    '</h3><div class="meter"><progress aria-label="결과 제출 수" max="' +
    assigned.length +
    '" value="' +
    n +
    '"></progress>' +
    statusLine(j) +
    '</div></div>' +
    cards +
    (j.report && canPost()
      ? '<details class="auto-report" ' +
        (!j.final ? 'open' : '') +
        '><summary>이음 자동 취합본</summary><p>담당자가 제출한 내용을 모았습니다. 피클이 최종 보고를 작성할 때 참고하는 자료입니다.</p><div class="prose" id="digest">' +
        h(j.report) +
        '</div>' +
        action('취합본 복사', 'copy', 'copy', 'light', 'data-target="digest"') +
        '</details>'
      : '') +
    (j.final ? '' : report) +
    flowRecords(j)
  );
}
const permissions = {
  pickle: '전체 업무와 결과 조회, 배정·반려·재시도와 최종 보고',
  duet: '배정된 자료를 읽고 준비 사항을 정리해 제출',
  muse: '배정 자료 조회, 문안별 승인 후 일반 업무와 자동 협업 결과 제출',
  dots: '배정 자료의 사실과 수치 검토, 결과 제출 또는 순차 업무 반려',
};
const forRole = (k) => 'data-value="' + k + '"';
function pairBox(k, pair) {
  if (!pair) return '';
  const opts = forRole(k) + ' data-ticket="' + h(pair.ticket) + '"';
  const status = '<small>' + expiry(pair.until) + '</small>';
  if (!pair.mark) {
    const link = location.origin + '/agent?join=' + encodeURIComponent(pair.ticket);
    const prompt = PROMPTS[k].entry.replace('[요청 링크]', link);
    return (
      '<div class="pair-box"><div class="row"><b>' +
      names[k] +
      '에게 아래 문구를 보내세요</b>' +
      status +
      '</div>' +
      '<div class="send-prompt" id="msg-' +
      k +
      '">' +
      h(prompt) +
      '</div>' +
      '<div class="row"><span>연결 요청을 기다리는 중입니다.</span><div class="actions">' +
      action('취소', 'deny', null, 'flat', opts) +
      action('요청 문구 복사', 'clip', 'copy', 'primary', 'data-target="msg-' + k + '"') +
      '</div></div></div>'
    );
  }
  return (
    '<div class="pair-box pending"><div class="row"><b>' +
    names[k] +
    '의 연결 요청</b>' +
    status +
    '</div>' +
    '<div class="row"><div><span>확인 번호</span>' +
    markText(pair.mark) +
    '</div><div class="actions">' +
    action('거절', 'deny', null, 'light', opts) +
    action('승인', 'review', 'check', 'primary', opts) +
    '</div></div>' +
    '<p>' +
    names[k] +
    ' 대화의 역할과 번호가 일치할 때만 승인하세요. 잘 모르는 요청은 거절하세요.</p></div>'
  );
}
function accountSignal(a) {
  const log = a?.account;
  if (!log?.last_read && !log?.last_submit) return '';
  const pieces = [];
  if (log.last_read)
    pieces.push(
      '조회 성공 · ' +
        time(log.last_read) +
        ' · ' +
        (log.had_job ? '조회 당시 업무 있음' : '조회 당시 대기 없음'),
    );
  if (log.last_submit) pieces.push('제출 성공 · ' + time(log.last_submit));
  return pieces.join('<br>');
}
function hasPath(a) {
  return !!(
    a?.connected ||
    a?.oauth?.authorized_at ||
    a?.muse_oauth_work?.last_tool_call ||
    a?.mcp_seen ||
    a?.account?.last_read ||
    a?.account?.last_submit
  );
}
function connectRow(title, desc, actions, style = '') {
  return `<div class="connection-line ${style}"><div><strong>${title}</strong><div>${desc}</div></div><div class="actions">${actions}</div></div>`;
}
function dotsLink() {
  return '<a href="https://chatgpt.com/dots" target="_blank" rel="noopener noreferrer" class="dots-link">닷츠 열기</a>';
}
const duetBridge = 'https://ieum.example.invalid/bridge';
function claudeSettings() {
  return '<a class="dots-link" href="https://claude.ai/customize/connectors" target="_blank" rel="noopener noreferrer">Claude 커넥터 열기</a>';
}
function duetInstructions() {
  return `<div class="duet-start"><p>Claude에서 <b>추가 → 맞춤 커넥터 추가</b>를 선택하고 아래 주소를 붙여 넣으세요.</p>
 <div class="token" id="duet-url">${duetBridge}</div>
 <div class="actions">${action('주소 복사', 'copy', 'copy', 'primary', 'data-target="duet-url"')}${claudeSettings()}</div>
 <ol><li>인증은 <b>OAuth</b>, 클라이언트는 <b>Claude의 OAuth 클라이언트(CIMD)</b>를 선택하세요. OAuth 2.1 연결에는 별도 키가 필요 없습니다.</li>
 <li>같은 ChatGPT 계정으로 이음에 로그인하고 대상이 <b>Claude · 듀엣</b>인지 확인한 뒤 ‘듀엣 연결 승인’을 누르세요.</li>
 <li>연결 확인 문구를 듀엣에 보내고 이음에서 최근 호출 시각을 확인하세요. 자동 실행은 Claude Code 루틴의 API 트리거를 별도로 연결할 수 있습니다.</li></ol></div>`;
}
function oauthExpiry(o) {
  if (!o?.authorized_at) return '';
  const note = connectionWarning({ oauth: o });
  return note ? '<br>' + note : '';
}
function duetConnection(a) {
  const o = a?.oauth;
  const status = o?.last_tool_call
    ? '최근 도구 호출 ' + time(o.last_tool_call)
    : o
      ? '승인 완료 · 첫 호출 대기'
      : 'Claude에서 승인하면 앱이 다음 호출 때 토큰을 갱신할 수 있습니다.';
  const buttons =
    action(o ? '연결 방법' : 'OAuth 연결 안내', 'oauthsetup', 'link', o ? 'light' : 'primary') +
    (o
      ? action('확인 문구 복사', 'clip', 'copy', 'light', 'data-target="duet-probe"') +
        action('OAuth 해제', 'askoauthoff', null, 'flat')
      : '');
  return connectRow(
    'Claude OAuth 2.1 <span class="no-key">키 입력 불필요</span>',
    status + oauthExpiry(o) + '<span hidden id="duet-probe">' + h(PROMPTS.duet.checkMcp) + '</span>',
    buttons,
    'account-method duet-method',
  );
}
function duetOAuthDialog() {
  dialog(
    '듀엣 연결 · OAuth 2.1',
    duetInstructions() +
      `<div class="mcp-body"><div class="row"><b>연결 확인</b>${action('문구 복사', 'clip', 'copy', 'light', 'data-target="duet-check"')}</div><div class="prose" id="duet-check">${h(PROMPTS.duet.checkMcp)}</div></div>`,
  );
}
const museWorkBridge = 'https://ieum.example.invalid/muse-work/bridge';
const museWorkClientId = 'ieum-muse-work';
function museWorkInstructions() {
  return `<div class="muse-work-start">
    <p>뮤즈에 아래 연결 요청을 보내거나 <b>이음 뮤즈 업무</b>를 OAuth 커넥터로 직접 추가하세요. 이미 추가했다면 확인 문구만 보내세요. 기존 <b>custom.ieum</b>과 ‘이음 OAuth 시험’은 그대로 두세요.</p>
    <div class="muse-work-field"><div class="row"><b>업무용 MCP 서버 주소</b>${action('업무 주소 복사', 'copy', 'copy', 'light', 'data-target="muse-work-url"')}</div>
    <div class="token" id="muse-work-url">${museWorkBridge}</div></div>
    <div class="muse-work-field"><div class="row"><b>공개 클라이언트 ID</b>${action('업무용 ID 복사', 'copy', 'copy', 'light', 'data-target="muse-work-client-id"')}</div>
    <div class="token" id="muse-work-client-id">${museWorkClientId}</div></div>
    <ol><li>뮤즈의 보안 설정에서 Client ID를 요청하면 위 ID를 붙여 넣고 <b>추가</b>를 누르세요. Client Secret이나 API 키를 요구하면 중단하세요.</li>
    <li>이음 승인 화면에서 본인 계정과 돌아갈 도메인 <b>agent.meta.ai</b>를 확인하세요. 둘 다 맞을 때만 <b>뮤즈 업무 연결 승인</b>을 누르세요.</li>
    <li>연결 요청에서 이미 배정 건수를 받았다면 확인 문구를 다시 보낼 필요가 없습니다. ‘연결 관리 → 뮤즈’에서 업무 조회 시각을 확인하세요.</li></ol>
    <p class="muse-work-scope">일반 업무는 업무함에서 <b>뮤즈 요청 복사</b>를 눌러 해당 번호로 요청하세요. 뮤즈가 승인받은 문안을 직접 제출하거나 관리자가 ‘검토 후 등록’으로 저장할 수 있습니다. 일반 업무는 예약과 ‘다음 업무’에서 제외됩니다.</p>
    <p>수정본을 포함해 문안마다 본인 승인이 필요합니다. 순차 협업에서는 다음 담당자에게 전달할 부분도 함께 검토하세요.</p>
    <div class="mcp-body"><div class="row"><b>뮤즈에 보낼 연결 요청</b>${action('연결 문구 복사', 'clip', 'copy', 'light', 'data-target="muse-work-prompt"')}</div>
    <div class="prose" id="muse-work-prompt">${h(PROMPTS.muse.oauthWork)}</div></div>
    <div class="mcp-body"><div class="row"><b>승인 후 연결 확인</b>${action('확인 문구 복사', 'clip', 'copy', 'light', 'data-target="muse-work-check"')}</div>
    <div class="prose" id="muse-work-check">${h(PROMPTS.muse.oauthCheck)}</div></div></div>`;
}
function museWorkConnection(work) {
  const status = work?.last_tool_call
    ? '업무 OAuth 호출 확인 · ' + time(work.last_tool_call)
    : work?.authorized_at
      ? '업무 승인 완료 · 첫 호출 대기'
      : '뮤즈에서 별도로 추가한 뒤 ‘뮤즈 업무 연결 승인’을 누르세요.';
  const log = [
    ['승인', work?.authorized_at],
    ['상태 확인', work?.last_status],
    ['업무 조회', work?.last_read],
    ['초안 제출', work?.last_submit],
    ['토큰 갱신', work?.last_refresh],
  ]
    .filter(([, t]) => t)
    .map(([label, t]) => label + ' ' + time(t));
  if (work?.connections > 1) log.push('업무 연결 ' + work.connections + '개 중 최근 승인 기준');
  return connectRow(
    '이음 뮤즈 업무 <span class="no-key">OAuth · 키 입력 불필요</span>',
    status +
      oauthExpiry(work) +
      (log.length ? '<br>' + h(log.join(' · ')) : '') +
      '<span hidden id="muse-work-start">' +
      h(PROMPTS.muse.oauthWork) +
      '</span>' +
      '<span hidden id="muse-work-probe">' +
      h(PROMPTS.muse.oauthCheck) +
      '</span>',
    action('업무 연결 안내', 'museworksetup', 'link', work ? 'light' : 'primary', forRole('muse')) +
      action('연결 문구 복사', 'clip', 'copy', 'light', 'data-target="muse-work-start"') +
      action('확인 문구 복사', 'clip', 'copy', work ? 'primary' : 'light', 'data-target="muse-work-probe"') +
      (work ? action('업무 OAuth 해제', 'askmuseworkoff', null, 'flat', forRole('muse')) : ''),
    'account-method muse-work-method',
  );
}
function museWorkLabel(a) {
  const work = a?.muse_oauth_work;
  if (work?.last_submit) return '업무 OAuth 제출 확인';
  if (work?.last_read) return '업무 OAuth 조회 확인';
  if (work?.last_tool_call) return '업무 OAuth 호출 확인';
  if (work?.authorized_at && !hasPath(a)) return '업무 OAuth 호출 대기';
  return '';
}
const museTrialBridge = 'https://ieum.example.invalid/muse/bridge';
const museTrialClientId = 'ieum-muse-status';
function museTrialInstructions() {
  return `<div class="muse-trial-start">
    <p>기존 <b>custom.ieum</b>은 그대로 두고 뮤즈에서 <b>이음 OAuth 시험</b>을 별도 커넥터로 추가하세요. 시험 연결은 상태만 조회하며 업무를 읽거나 저장할 수 없습니다.</p>
    <div class="muse-trial-field"><div class="row"><b>시험 서버 주소</b>${action('시험 주소 복사', 'copy', 'copy', 'light', 'data-target="muse-trial-url"')}</div>
    <div class="token" id="muse-trial-url">${museTrialBridge}</div></div>
    <div class="muse-trial-field"><div class="row"><b>공개 클라이언트 ID</b>${action('Client ID 복사', 'copy', 'copy', 'light', 'data-target="muse-trial-client-id"')}</div>
    <div class="token" id="muse-trial-client-id">${museTrialClientId}</div></div>
    <ol><li>뮤즈의 커넥터 보안 설정에서 <b>Client ID</b>를 요청하면 위 ID를 붙여 넣고 <b>추가</b>를 누르세요. 자동 등록(DCR)을 지원하면 ID 입력을 건너뛸 수 있습니다.</li>
    <li>인증에는 PKCE S256을 사용합니다. <b>Client Secret이나 API 키를 요구하면 입력하지 말고 중단하세요.</b> 다른 인증 방식으로 전환하지 마세요.</li>
    <li>이음에서 본인 계정과 돌아갈 도메인 <b>agent.meta.ai</b>를 확인하고 <b>뮤즈 상태 조회 승인</b>을 누르세요. 도메인이 다르면 중단하세요.</li>
    <li>시험 커넥터에서 상태를 조회하세요. 이음의 <b>연결 관리 → 뮤즈</b>에서 ieum_status 성공 시각을 확인하세요.</li></ol>
    <div class="mcp-body"><div class="row"><b>뮤즈에 보낼 시험 문구</b>${action('시험 문구 복사', 'clip', 'copy', 'light', 'data-target="muse-trial-check"')}</div>
    <div class="prose" id="muse-trial-check">${h(PROMPTS.muse.oauthTrial)}</div></div></div>`;
}
function museTrialConnection(trial) {
  const status = trial?.last_tool_call
    ? 'ieum_status 성공 · ' + time(trial.last_tool_call)
    : trial?.authorized_at
      ? '승인 완료 · ieum_status 호출 대기'
      : '별도 커넥터로 상태만 확인합니다. 기존 custom.ieum은 유지됩니다.';
  const history = [];
  if (trial?.authorized_at) history.push('승인 ' + time(trial.authorized_at));
  if (trial?.last_refresh) history.push('토큰 갱신 ' + time(trial.last_refresh));
  if (trial?.connections > 1) history.push('시험 연결 ' + trial.connections + '개 중 최근 승인 기준');
  return connectRow(
    '뮤즈 OAuth 시험 <span class="no-key">업무 접근 불가</span>',
    status +
      (history.length ? '<br>' + h(history.join(' · ')) : '') +
      '<span hidden id="muse-trial-probe">' +
      h(PROMPTS.muse.oauthTrial) +
      '</span>',
    action('시험 안내', 'museoauthsetup', 'link', 'light', forRole('muse')) +
      action('시험 문구 복사', 'clip', 'copy', 'light', 'data-target="muse-trial-probe"') +
      (trial ? action('시험만 해제', 'askmuseoauthoff', null, 'flat', forRole('muse')) : ''),
    'account-method muse-trial-method',
  );
}
const monitorIntervals = new Map([
  [0, '끔'], [15, '15분'], [30, '30분'], [60, '1시간'], [120, '2시간'], [240, '4시간'], [1440, '하루'],
]);
const monitorEdits = new Map();
function monitorPanel(k, monitor) {
  if (!isOwner() || !monitor) return '';
  const panel = 'monitor-' + k;
  const minutes = monitor.interval_minutes;
  const draft = monitorEdits.get(k) || monitor;
  const status = minutes
    ? monitorIntervals.get(minutes) + '마다 · ' + (monitor.external_confirmed ? '앱 예약 직접 확인함' : '앱 예약 미확인')
    : '꺼짐';
  const prompt = 'monitor-prompt-' + k;
  return `<details class="monitor-panel" data-panel="${panel}" ${expandedPanels.has(panel) ? 'open' : ''}>
    <summary>정기 점검 · 대안 <span>${status}</span>${monitor.overdue ? '<strong>조회 지연</strong>' : ''}</summary>
    <dl>
      <dt>최근 업무·통합 조회</dt><dd>${monitor.last_check ? time(monitor.last_check) : '기록 없음'}</dd>
      ${minutes && monitor.external_confirmed ? '<dt>다음 점검 목표</dt><dd>' + (monitor.next_check ? time(monitor.next_check) : '첫 조회 대기') + '</dd>' : ''}
      ${monitor.skill_revision ? '<dt>조회 시 지침 개정 번호</dt><dd>' + h(monitor.skill_revision) + '</dd>' : ''}
    </dl>
    <form id="${panel}" data-role="${k}">
      <label>목표 주기<select name="interval_minutes">
        ${[...monitorIntervals].map(([n, label]) => '<option value="' + n + '"' + (n === draft.interval_minutes ? ' selected' : '') + '>' + label + '</option>').join('')}
      </select></label>
      <label class="choice"><input type="checkbox" name="external_confirmed"${draft.external_confirmed ? ' checked' : ''}${draft.interval_minutes ? '' : ' disabled'}>앱에서 이 주기로 통합 조회하는 예약을 확인함</label>
      <p>권장 방식을 쓸 수 없을 때 정기 통합 조회를 사용하세요. 여기서는 점검 목표만 저장합니다. 지연 경고는 확인한 통합 조회 일정에만 표시합니다. REST 조회와 이벤트는 별도입니다.</p>
      <div class="actions">
        <span class="monitor-command"${minutes && monitor.prompt && minutes === draft.interval_minutes ? '' : ' hidden'}>
          <span id="${prompt}" hidden>${h(monitor.prompt)}</span>
          ${action('반복 지침 복사', 'clip', 'copy', 'light', 'data-target="' + prompt + '"')}
        </span>
        <button class="primary">점검 설정 저장</button>
      </div>
      <small class="monitor-hint"${draft.interval_minutes !== minutes && draft.interval_minutes ? '' : ' hidden'}>주기를 저장한 뒤 해당 앱에 보낼 반복 지침을 복사하세요.</small>
    </form>
  </details>`;
}
function agentCard(k) {
  const a = state.agents.find((v) => v.role === k);
  const pair = a?.pair;
  const dots = k === 'dots';
  const primary = hasPath(a);
  const opts = forRole(k);
  const cls = primary
    ? 'enabled'
    : a?.mcp_issued || pair || a?.muse_oauth_work?.authorized_at
      ? 'holding'
      : '';
  const channel = DEMO
    ? '예시 역할'
    : pair?.mark
      ? '승인 요청'
      : a?.oauth?.authorized_at
        ? a.oauth.last_tool_call
          ? 'OAuth 사용 확인'
          : 'OAuth 승인됨'
        : dots && a?.account?.last_read
          ? '계정 조회 성공'
          : dots && a?.account?.last_submit
            ? '계정 제출 성공'
            : a?.mcp_seen
              ? 'MCP 사용 확인'
              : a?.connected
                ? a.last_seen
                  ? '브라우저 연결됨'
                  : '브라우저 승인됨'
                : pair
                  ? '요청 대기'
                  : a?.mcp_issued
                    ? '호출 대기'
                    : '연결 전';
  const label = (!DEMO && !pair?.mark && museWorkLabel(a)) || channel;
  const call = DEMO
    ? action('역할 체험', 'try', null, 'light', opts)
    : action('협업 설정', 'plan', 'copy', 'light', opts);
  const heading = `<div class="agent">${avatar(k)}<div class="copy"><h3>${names[k]}<span class="pair-status ${pair?.mark ? 'holding' : cls}">${label}</span></h3><p>${permissions[k]}</p></div><div class="actions">${call}</div></div>`;
  if (DEMO) return '<article class="pair-card">' + heading + '</article>';
  const browser = connectRow(
    '전용 브라우저',
    a?.connected
      ? '서버 자동 만료 없음' + (a.last_seen ? ' · 최근 접속 ' + time(a.last_seen) : ' · 첫 접속 대기')
      : pair
        ? '아래에서 요청을 확인하세요.'
        : '관리자 승인 후 사용',
    (pair
      ? ''
      : action(
          a?.connected ? '새로 연결' : '연결 시작',
          'start',
          'link',
          !primary && k === 'pickle' ? 'primary' : 'light',
          opts,
        )) + (a?.connected ? action('브라우저만 해제', 'askbrowseroff', null, 'flat', opts) : ''),
  );
  const key = connectRow(
    '외부 MCP 키',
    a?.mcp_seen
      ? '최근 도구 호출 ' + time(a.mcp_seen)
      : a?.mcp_issued
        ? '발급됨 · 첫 호출 대기'
        : '원격 MCP를 지원하는 앱에서 사용',
    action('MCP 설정', 'mcpconfig', null, 'light', opts) +
      (a?.mcp_issued ? action('MCP 해제', 'askoff', null, 'flat', opts) : ''),
  );
  const account = dots
    ? connectRow(
        'ChatGPT 계정 MCP <span class="no-key">키 입력 불필요</span>',
        accountSignal(a) || '조회 문구를 닷츠에 보내면 여기에 기록됩니다.',
        `<span hidden id="dots-probe">${h(PROMPTS.dots.checkMcp)}</span>` +
          action('조회 문구 복사', 'clip', 'copy', 'primary', 'data-target="dots-probe"') +
          dotsLink(),
        'account-method',
      )
    : '';
  const allOff =
    a?.connected && a?.mcp_issued
      ? action(['pickle','muse'].includes(k) ? '브라우저와 MCP 키 함께 해제' : '브라우저와 키 함께 해제', 'revoke', null, 'flat remove-both', opts)
      : '';
  const more =
    k === 'duet'
      ? duetConnection(a) +
        `<details data-panel="extra-duet" ${expandedPanels.has('extra-duet') || pair ? 'open' : ''}><summary>브라우저 및 전용 키 관리</summary>${browser}${key}${allOff}</details>`
      : dots
        ? `<p class="account-hint">‘이음 · AI 협업실’의 닷츠 도구 사용 기록입니다. ChatGPT에서 조회해도 갱신됩니다. 계정 권한은 ChatGPT 설정에서 관리하세요.</p>
  <details data-panel="extra-dots" ${expandedPanels.has('extra-dots') || pair ? 'open' : ''}><summary>다른 연결 방식${a?.connected || a?.mcp_issued ? ' 관리' : ''}</summary>${browser}${key}${allOff}</details>`
        : k === 'muse'
          ? museWorkConnection(a?.muse_oauth_work) +
            `<details data-panel="extra-muse" ${expandedPanels.has('extra-muse') || pair ? 'open' : ''}><summary>기존 custom.ieum 키 및 브라우저 관리</summary>${key}${browser}${allOff}</details>
            <details data-panel="trial-muse" ${expandedPanels.has('trial-muse') ? 'open' : ''}><summary>뮤즈 OAuth 시험 · 상태 조회 전용${a?.muse_oauth_trial?.last_tool_call ? ' · 호출 확인' : a?.muse_oauth_trial?.authorized_at ? ' · 승인됨' : ''}</summary>${museTrialConnection(a?.muse_oauth_trial)}</details>`
          : browser + key + allOff;
  const method = PROMPTS[k]?.method;
  const recommended = method
    ? `<p class="account-hint">권장 방식 · <a class="inline-link" href="${dots ? '/room#live' : '/room#automation'}">${h(method)} 설정</a>${['pickle', 'muse'].includes(k) ? '에서 기존 인증을 지원하지 않는 경우에만 조회 키를 관리하세요.' : ''}</p>`
    : '';
  return `<article class="pair-card panel" id="agent-${k}">${heading}${roleSkill(k, state.skills?.[k])}${account}${more}${recommended}${pairBox(k, pair)}${monitorPanel(k, a?.monitor)}</article>`;
}
const expandedPanels = new Set();
document.addEventListener(
  'toggle',
  (event) => {
    const id = event.target.dataset?.panel;
    if (id && event.target.isConnected)
      event.target.open ? expandedPanels.add(id) : expandedPanels.delete(id);
  },
  true,
);
function agents() {
  if (DEMO)
    return `<section class="manage"><h1>연결 관리</h1><p>체험판에서는 실제 연결 없이 각 역할을 살펴볼 수 있습니다.</p><div class="agent-grid">${labels.map(agentCard).join('')}</div></section>`;
  const verified = state.agents.filter(hasPath).length;
  const approvals = state.agents.filter((a) => a.pair?.mark).length;
  const order = labels;
  return `<section class="manage">
    <div class="row manage-title"><h1>연결 관리</h1><span class="pair-count">${verified} / 4 ${state.agents.every((a) => a.connected) ? '연결됨' : '연결 확인'}</span></div>
    <p class="manage-intro">피클은 전용 브라우저, 듀엣은 Claude OAuth, 뮤즈는 업무용 OAuth, 닷츠는 ChatGPT 계정으로 연결하세요. 업무 연결 후 <b>지침 전문 → 지침 복사</b>를 눌러 해당 비서에게 한 번만 보내세요. 같은 설정을 반복하지 마세요. <a class="inline-link" href="/guide#schedule">비서별 권장 방식</a></p>
    ${state.skills ? '<p class="manage-skills">이음은 각 비서의 업무함에 최신 지침을 자동으로 표시합니다. 아래에서 지침과 버전을 확인하세요. 앱이 지침을 읽고 실행했는지는 해당 앱의 기록에서 확인하세요.</p>' : ''}
    <nav class="role-overview" aria-label="비서별 연결 상태">${order
      .map((k) => {
        const a = state.agents.find((row) => row.role === k);
        const notice = a?.pair?.mark
          ? '승인 필요'
          : a?.pair
            ? '요청 중'
            : a?.account?.last_read || a?.account?.last_submit
              ? '계정 사용 기록'
              : a?.oauth?.authorized_at
                ? a.oauth.last_tool_call
                  ? 'OAuth 사용 기록'
                  : 'OAuth 승인'
                : a?.mcp_seen
                  ? 'MCP 사용 기록'
                  : a?.connected
                    ? '브라우저 승인'
                    : a?.mcp_issued
                      ? '호출 대기'
                      : '연결 전';
        return action(
          avatar(k) +
            `<span><b>${names[k]}</b><small>${(!a?.pair && museWorkLabel(a)) || notice}</small></span>` +
            (hasPath(a) && !a.pair ? icon('check') : ''),
          'locate',
          null,
          'jump-role ' + (a?.pair?.mark ? 'needs-approval' : ''),
          forRole(k),
        );
      })
      .join('')}</nav>
    <div class="manage-automation"><span><b>비서별 권장 방식</b>에서 피클·뮤즈의 5분 REST 조회, 듀엣의 API 트리거와 닷츠의 MCP Events를 확인하세요.</span>${action('자동화 관리센터', 'automation', 'time', 'light')}</div>
    <div class="manage-automation"><div><b>현재 협업실</b> <code>${h(location.host)}</code>
      ${personalSite ? '<p>외부 앱에서 이 주소에 접근할 수 있는지 확인하세요. 이미 승인한 커넥터는 등록된 협업실에서 확인할 수 있습니다.</p>' : ''}
      </div>${action('뮤즈·듀엣 연결 점검', 'connectioncheck', 'refresh', 'light')}</div>
    <div class="manage-meta"><span role="status">${approvals ? '승인 요청 ' + approvals + '건 · 역할과 확인 번호를 대조하세요.' : '승인된 연결과 최근 도구 사용 기록을 표시합니다.'}</span><span>한국 시간 · 자동 새로고침</span></div>
    ${productionPilot.panel()}
    <div class="agent-grid">${order.map(agentCard).join('')}</div>
    <div class="note">${icon('lock')}<p>브라우저 승인 요청은 15분, 듀엣과 뮤즈의 OAuth 승인 요청은 10분간 유효합니다. 이미 연결된 방식은 개별 해제할 수 있습니다. 예약도 중지하려면 해당 앱에서 직접 해제하세요. <a class="inline-link" href="/guide#help">연결 문제 해결</a></p></div>
    <details class="manual-entry" data-panel="manual" ${expandedPanels.has('manual') ? 'open' : ''}><summary>브라우저에 직접 로그인 코드 입력하기</summary><p>비서의 브라우저를 직접 조작할 때만 사용하세요. 코드 발급 시 해당 역할의 대기 요청은 취소됩니다. 코드는 채팅에 보내지 마세요.</p><div class="actions">${labels.map((k) => action(names[k] + ' 코드 발급', 'invite', null, 'light', forRole(k))).join('')}</div></details>
  </section>`;
}
let watching = false;
async function watchConnections() {
  if (DEMO || !isOwner() || document.hidden || mode !== 'agents' || modal.open || watching) return;
  watching = true;
  const before = state;
  try {
    const data = await api('connections', {});
    if (!data || before !== state || mode !== 'agents' || modal.open) return;
    const snapshot = (agents) =>
      JSON.stringify(
        agents.map((a) => [
          a.role,
          a.connected,
          a.pair,
          a.mcp_issued,
          a.mcp_seen,
          a.account,
          a.oauth,
          a.muse_oauth_work,
          a.muse_oauth_trial,
          a.monitor,
          a.production,
          Math.floor((a.last_seen || 0) / 60),
        ]),
      );
    if (snapshot(data.agents) !== snapshot(state.agents) || (data.skills && changedSkills(state.skills, data.skills))) {
      const opened = data.agents.find(
        (a) =>
          a.pair?.mark &&
          a.pair.ticket !== state.agents.find((v) => v.role === a.role && v.pair?.mark)?.pair?.ticket,
      );
      state = { ...state, agents: data.agents, skills: data.skills || state.skills };
      const focus = document.activeElement?.closest?.('[data-action]');
      render();
      if (focus && focus.dataset.value && labels.includes(focus.dataset.value)) {
        const replacement = Array.from(document.querySelectorAll('button[data-action]')).find(
          (b) => b.dataset.action === focus.dataset.action && b.dataset.value === focus.dataset.value,
        );
        replacement?.focus({ preventScroll: true });
      }
      if (opened) toast(names[opened.role] + '의 연결 요청이 도착했습니다.');
    }
  } catch {
    toast('연결 상태를 갱신하지 못했습니다. 잠시 후 다시 확인합니다.');
  } finally {
    watching = false;
  }
}
// Load only the chosen final discussion, after the owner selects it from a title-only list.
async function openDebateForCompose(before) {
  if (mode !== 'compose' || !isOwner() || DEMO || agentView) return;
  const original = state;
  const data = await api('debate', {action:'list', final_only:true, ...(before ? {before} : {})});
  if (!data || state !== original || mode !== 'compose' || (before && !modal.open)) return;
  const pickButton = (label, value, id) => action(label, 'debate-pick', 'chat', 'light',
    `data-value="${value}" data-id="${id}"`);
  dialog('토론에서 가져오기', `<div class="debate-picker">
    <p>피클의 최종 보고가 있는 토론을 고르세요. 발언과 보고에서 필요한 부분만 골라 현재 초안에 추가할 수 있습니다.</p>
    ${data.rooms.map(d => pickButton('#' + Number(d.id) + ' · ' + h(d.title),'open',Number(d.id))).join('') ||
    '<p>최종 보고가 있는 토론이 없습니다. 진행 중인 토론은 AI 토론방에서 Word 초안으로 받을 수 있습니다.</p>'}
    <div class="actions">${before ? pickButton('처음으로','page',0) : ''}
      ${data.next ? pickButton('이전 토론 더 보기','page',Number(data.next)) : ''}
      ${action('닫기','close')}</div></div>`);
}
async function openDebateFromBoard(id, fromDocument=false) {
  if (DEMO || !role || !Number.isSafeInteger(id) || id<1) return;
  const previous=state, source=mode;
  const data=await api('debate',{action:'get',id});
  if (!data || previous!==state || source!==mode || (fromDocument && !modal.open)) return;
  if (fromDocument && (!isOwner() || data.status!=='final')) throw Error('토론 최종 보고를 확인하세요.');
  if (data.id!==id) throw Error('선택한 토론 번호를 확인하세요.');
  if (fromDocument) modal.close();
  history.replaceState(null, '', location.pathname+'#debate');
  mode='debate';
  mobileDetail=false;
  discussion.show(data);
  if (fromDocument) debateHandoff.document(data);
}
async function automationOpen(item) {
  if (!role || DEMO || !['automation','live'].includes(mode) || !Number.isSafeInteger(item?.id) || item.id<1) return;
  if (item.type==='debate') return openDebateFromBoard(item.id);
  if (item.type!=='job') return;
  const before=state, source=mode;
  const data=await api('state');
  if (!data || state!==before || mode!==source || data.role!==role) return;
  if (!data.jobs.some(j=>j.id===item.id)) throw Error('더 이상 열 수 없는 업무입니다. 새로고침해 주세요.');
  history.replaceState(null,'',location.pathname);
  state=data;
  pick=item.id;
  term='';
  filter='전체';
  mode='jobs';
  mobileDetail=true;
  render();
  window.scrollTo(0,0);
}
function switchBoard(next) {
  mode = next;
  mobileDetail = false;
  render();
  if (mode === 'live') liveHub.enter();
  else if (mode === 'automation') automationCenter.enter();
  else if (mode === 'debate') discussion.enter();
  else if (mode === 'agents') watchConnections();
  else if (!DEMO) syncOpenBoard();
}
function boardForUrl() {
  if (!DEMO && location.hash === '#live') return 'live';
  if (!DEMO && location.hash === '#automation') return 'automation';
  if (!DEMO && location.hash === '#debate') return 'debate';
  if (location.hash === '#compose') return 'compose';
  return !agentView && location.hash === '#agents' ? 'agents' : 'jobs';
}
if (location.pathname === '/room' || agentView) {
  window.addEventListener('hashchange', () => {
    if (role) switchBoard(boardForUrl());
  });
}
if (location.pathname === '/room') {
  setInterval(watchConnections, 4500);
  document.addEventListener('visibilitychange', watchConnections);
}
if (agentView) {
  setInterval(pollDecision, 4000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) pollDecision();
  });
}
function refreshAssignment(form = $('#new')) {
  if (!form || DEMO) return;
  const sequential = form.elements.workflow.checked;
  const selected = [...form.querySelectorAll('[name="roles"]:checked')].map((el) => el.value);
  $('#flow-options').hidden = !sequential;
  $('#flow-options input').disabled = !sequential;
  $('#ordinary-note').hidden = sequential;
  $('#flow-preview').textContent = selected.length
    ? [...selected, 'pickle'].map((k) => names[k]).join(' → ')
    : '담당 비서를 한 명 이상 선택하세요.';
  $('#recommend-note').textContent = form.elements.auto_assign?.checked
    ? selected.length
      ? '추천 담당은 ' + selected.map((k) => names[k]).join(' · ') + '입니다. 직접 선택하면 자동 추천이 꺼집니다.'
      : '제목과 원문을 입력하면 담당을 추천합니다. 직접 선택해도 됩니다.'
    : form.dataset.suggested === 'yes'
      ? '추천을 적용했습니다. 원하는 담당으로 바꿀 수 있습니다.'
      : '';
}
function recommendAssignment(f = $('#new'), live = false) {
  const title = f.elements.title.value.trim();
  const source = f.elements.source.value.trim();
  if (!live && (!title || !source)) throw Error('제목과 공유 원문을 입력한 뒤 담당 추천을 눌러 주세요.');
  const suggested = title || source ? suggestRoles(title, source) : [];
  if (!live && !workers.some((k) => suggested.includes(k))) throw Error('추천할 담당이 없습니다. 직접 선택하세요.');
  f.querySelectorAll('input[name="roles"]').forEach((input) => {
    input.checked = suggested.includes(input.value);
  });
  f.dataset.suggested = 'yes';
  if (!live) error('');
  refreshAssignment(f);
}
function flowSetup(handoff) {
  const modeNote = handoff
    ? '피클에 보낼 요청문만 만듭니다. 요청문을 전달하고 피클이 등록해야 순차 협업에 들어갑니다.'
    : '저장하면 ‘다음 업무’에 포함됩니다. 해당 앱의 자동화 설정을 확인하거나 직접 요청하세요.';
  return `<section class="flow-setup">
    <label class="choice"><input type="checkbox" name="workflow" value="sequential" aria-controls="flow-options">
      <b>순차 협업</b><small>담당 순서에 따라 한 단계씩</small></label>
    <div id="flow-options" hidden>
      <b id="flow-preview" aria-live="polite"></b>
      <p>각 담당은 차례가 오면 원문과 앞 단계에서 공유한 검토 자료를 받습니다. 뮤즈 초안은 수정본도 직접 승인해야 합니다.</p>
      <label class="delay-field">단계별 지연 기준<input name="delay_minutes" type="number" min="5" max="10080" step="1" value="120" required disabled>분</label>
      <small>5~10,080분 사이로 정하세요. 지연 표시용이며 앱 예약은 바뀌지 않습니다.</small><p>${modeNote}</p>
    </div></section>`;
}
function createDialog(handoff = false) {
  const sample = DEMO || handoff ? action('예시 채우기', 'example', null, 'flat') : '';
  const auto = !DEMO && (handoff || role === 'pickle');
  dialog(
    handoff ? '피클에 맡기기' : '자료 등록',
    '<form id="new" data-handoff="' +
      (handoff ? 'yes' : 'no') +
      '" data-req="' +
      (crypto.randomUUID?.() || String(Date.now())) +
      '"><label>제목<input name="title" placeholder="예) 강연 참가 안내문" required maxlength="160"></label><label>공유 원문<textarea required name="source" rows="5" maxlength="20000" placeholder="검토할 사실과 원문만 적어 주세요."></textarea></label><fieldset><legend>담당 비서' +
      (DEMO ? '' : action('담당 추천', 'suggest', null, 'light')) +
      '</legend>' +
      (auto ? '<label class="choice auto-choice"><input type="checkbox" name="auto_assign" checked>제목과 원문으로 담당 자동 추천</label>' : '') +
      workers
        .map(
          (k) =>
            '<label class="choice"><input type="checkbox" name="roles" value="' +
            k +
            '" ' +
            (!auto && (handoff || role === 'pickle' || k !== 'muse') ? 'checked' : '') +
            '>' +
            avatar(k) +
            names[k] +
            ' <small>' +
            duties[k] +
            (k === 'muse' ? ' · 직접 검토 필요' : '') +
            '</small></label>',
        )
        .join('') +
      '</fieldset>' +
      (DEMO ? '' : '<small id="recommend-note" role="status">' + (auto ? '입력하면 추천한 담당이 선택됩니다. 직접 선택해도 됩니다.' : '') + '</small>' + flowSetup(handoff)) +
      '<p id="ordinary-note">' +
      (DEMO
        ? '체험용 자료입니다. 실제 협업실에 등록되지 않습니다.'
        : handoff
          ? '피클 대화에 요청문을 보내면 피클이 업무를 등록합니다. 선택한 담당은 같은 원문을 각자 검토합니다.'
          : role === 'pickle'
            ? '선택한 담당이 원문을 각자 검토합니다. 비서별 권장 방식을 설정하거나 직접 요청하세요. 모두 제출하면 취합본이 만들어집니다.'
            : '일반 업무로 저장합니다. 담당자가 업무함에서 직접 열어야 합니다. ‘다음 업무’에 포함하려면 순차 협업을 선택하세요.') +
      '</p>' +
      (DEMO ? '' : '<p class="file-advice">업무 번호가 생기면 해당 업무의 ‘공동 자료실’에서 파일을 추가하고 공유할 담당을 선택하세요.</p>') +
      '<div class="actions">' + sample +
      '<button class="primary">' +
      (handoff ? '요청문 만들기' : '업무함에 등록') +
      '</button></div></form>',
  );
}
function reportReviewDialog(operation) {
  const j = job();
  if (!canReview(j) || !['confirm', 'followup'].includes(operation))
    throw Error('이 보고의 처리 상태를 다시 확인하세요.');
  const confirm = operation === 'confirm';
  dialog(
    confirm ? '최종 보고 확인' : '수정 요청',
    `<form id="review" data-id="${j.id}" data-operation="${operation}">
      <p><b>#${j.id} · ${h(j.title)}</b></p>
      ${confirm
        ? '<p>이 보고로 업무를 완료하시겠어요? 확정하면 이 보고에 수정 요청을 추가할 수 없습니다.</p>'
        : `<p>기존 보고를 보존하고 새 번호로 등록합니다. 선택한 담당에게 원문과 아래 의견만 공유합니다. 이전 보고와 비공개 결과는 전달하지 않습니다.</p>
           <fieldset><legend>원문과 의견을 받을 담당</legend>
            ${workers.map((k) => '<label class="choice"><input type="checkbox" name="roles" value="' + k + '">' + avatar(k) + names[k] + ' <small>' + duties[k] + '</small></label>').join('')}
           </fieldset>
           <label>공유할 수정 의견<textarea name="feedback" rows="4" required maxlength="4000" placeholder="구체적으로 바꿀 내용을 4,000자 이내로 적어 주세요."></textarea></label>
           <label class="choice"><input type="checkbox" name="workflow" value="sequential">순차 협업</label>
           <small>선택하면 차례로, 선택하지 않으면 각자 검토합니다. 새 업무는 ‘다음 업무’에 포함됩니다. 추가 수정은 새 보고를 받은 뒤 요청하세요.</small>`}
      <div class="actions">${action('취소', 'close', null, 'light')}<button class="primary">${confirm ? '완료 확정' : '수정 업무 등록'}</button></div>
    </form>`,
  );
}
function textDialog(kind) {
  const j = job();
  if (readOnlyMuse()) throw Error('읽기 전용 브라우저입니다. 관리자에게 새 연결을 요청하세요.');
  if (kind === 'final' && (role !== 'pickle' || !j || j.final || !ready(j)))
    throw Error('모든 담당자가 제출한 뒤 피클이 최종 보고를 한 번만 작성할 수 있습니다.');
  const actor = kind === 'muse' && isOwner() ? 'muse' : role;
  if (j?.flow && (!flowCanWrite(j, actor) || (kind === 'final') !== (actor === 'pickle')))
    throw Error('현재 작성할 수 없는 단계입니다. 업무함을 새로고침하세요.');
  const recipients = handoffRecipients(j?.flow);
  const muse = kind === 'muse' || role === 'muse';
  const handoffField = recipients.length
    ? `<section class="share-review">
        <label for="handoff-review">이후 담당자에게 전달할 검토 자료</label>
        <p>${recipients.map((k) => names[k]).join('·')}에게 공유합니다. ${muse ? '승인한 문안의 전체 또는 연속된 일부를 그대로 넣으세요.' : '다음 단계에 필요한 내용만 적어 주세요.'}</p>
        <textarea id="handoff-review" name="handoff" required rows="4" maxlength="4000" placeholder="검토 자료를 직접 입력하세요."></textarea>
        <div class="row"><small>최대 4,000자</small>${action('내 결과 가져오기', 'copyhandoff', 'copy', 'light')}</div>
      </section>`
    : '';
  const title = kind === 'muse' ? '뮤즈 초안 검토' : kind === 'final' ? '최종 보고 작성' : '결과 작성';
  dialog(
    title,
    '<form id="write" data-kind="' +
      kind +
      '" data-id="' +
      pick +
      (j.flow ? '" data-version="' + j.flow.version : '') +
      '"><p>' +
      (muse ? '#' + j.id + ' · ' : '') +
      h(j.title) +
      '</p>' +
      (DEMO ? '' : '<p class="file-advice">파일은 먼저 ‘공동 자료실’에 올리고 공유 대상을 확인하세요. 이곳에 파일 번호와 버전을 적어도 열람 권한은 바뀌지 않습니다.' +
        (agentView ? ' 내 파일로 확정하려면 자료실에서 ‘이 파일로 제출’을 선택하세요.' : '') + '</p>') +
      '<label>' +
      (kind === 'muse' ? '뮤즈에서 검토한 문안' : '내용') +
      '<textarea rows="7" name="text" required maxlength="20000"></textarea></label>' +
      handoffField +
      (muse
        ? '<label class="choice"><input name="reviewed" type="checkbox" required>사용자가 이 업무의 최신 문안' +
          (handoffField
            ? '과 전달할 검토 자료를 검토하고 저장과 공유를 승인했습니다.'
            : '을 검토하고 저장을 승인했습니다.') +
          '</label>'
        : '') +
      '<p>' +
      (j.flow && kind !== 'final'
        ? '제출한 결과는 반려된 경우에만 다시 작성할 수 있습니다.'
        : '한 번 등록한 내용은 변경할 수 없습니다.') +
      '</p><div class="actions"><button class="primary">' +
      (kind === 'final' ? '최종 보고 저장' : '결과 제출') +
      '</button></div></form>',
  );
}
function flowDialog(type) {
  const j = job();
  if (!flowActionAllowed(j, type)) throw Error('현재 단계에서 사용할 수 없는 기능입니다.');
  const f = j.flow;
  const choices = earlierRoles(f)
    .reverse()
    .map((k) => '<option value="' + k + '">' + names[k] + '</option>')
    .join('');
  const submit = { return: '반려하기', issue: '문제 알리기', retry: '다시 시도' }[type];
  const description = {
    return:
      '선택한 단계부터 다시 검토합니다. 이후 담당자는 차례가 올 때까지 이 업무를 볼 수 없습니다. 반려 전 결과는 최근 12건까지 보관합니다.',
    issue:
      '현재 단계를 멈추고 문제를 기록합니다. 처음 두 번은 5분, 15분 뒤 담당자가 다음 업무를 조회할 때 다시 열립니다. 세 번째부터는 관리자나 피클이 직접 다시 열어야 합니다.',
    retry:
      '현재 단계를 다시 조회할 수 있도록 합니다. 해당 앱의 다음 실행을 확인하거나 한 번 직접 요청하세요.',
  }[type];
  dialog(
    type === 'return' ? '이전 단계로 반려' : submit,
    `<form id="flow" data-id="${j.id}" data-version="${f.version}" data-operation="${type}">
      <p><b>#${j.id} · ${h(j.title)}</b></p><p>${description}</p>
      ${type === 'return' ? '<label>다시 검토할 담당<select name="target" required>' + choices + '</select></label>' : ''}
      ${type === 'retry' ? '' : '<label>' + (type === 'return' ? '반려 사유와 수정 요청' : '문제 내용') + '<textarea name="reason" rows="4" maxlength="1000" required placeholder="공유할 수 있는 내용만 적어 주세요."></textarea></label>'}
      <div class="actions">${action('취소', 'close', null, 'light')}<button class="primary">${submit}</button></div>
    </form>`,
  );
}
async function switchTo(r) {
  sim.role = r;
  role = r;
  mode = 'jobs';
  term = '';
  filter = '전체';
  mobileDetail = false;
  await load();
}
async function click(btn) {
  const { action: a, value: v, id, target } = btn.dataset;
  switch (a) {
    case 'resume-compose':
      return resumeCompose();
    case 'files':
      await handleFileAction(btn);
      break;
    case 'locate': {
      const card = document.getElementById('agent-' + v);
      if (card) {
        card.setAttribute('tabindex', '-1');
        card.focus({ preventScroll: true });
        card.scrollIntoView({ block: 'center' });
      }
      break;
    }
    case 'connectioncheck':
      await showConnectionCheck();
      break;
    case 'oauthsetup':
      duetOAuthDialog();
      break;
    case 'askoauthoff':
      dialog(
        '듀엣 OAuth 연결 해제',
        '<p>이 협업실에서 승인한 Claude OAuth 연결과 진행 중인 승인 요청을 모두 해제합니다. 브라우저, 전용 키와 업무 기록은 유지됩니다.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('OAuth 해제', 'oauthoff', null, 'primary') +
          '</div>',
      );
      break;
    case 'oauthoff':
      if (await api('oauthoff', { role: 'duet' })) {
        modal.close();
        await load();
        toast('듀엣 OAuth 연결을 해제했습니다.');
      }
      break;
    case 'museworksetup':
      dialog('이음 뮤즈 업무 · OAuth 연결', museWorkInstructions());
      break;
    case 'askmuseworkoff':
      dialog(
        '뮤즈 업무 OAuth 해제',
        '<p>이 협업실의 뮤즈 업무 OAuth 연결을 모두 해제합니다. 기존 custom.ieum 키, 브라우저, 상태 조회용 OAuth 시험 연결과 업무 기록은 유지됩니다.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('업무 OAuth 해제', 'museworkoff', null, 'primary') +
          '</div>',
      );
      break;
    case 'museworkoff':
      if (await api('museworkoff', { role: 'muse' })) {
        modal.close();
        await load();
        toast('뮤즈 업무 OAuth 연결만 해제했습니다.');
      }
      break;
    case 'museoauthsetup':
      dialog('뮤즈 · 이음 OAuth 시험', museTrialInstructions());
      break;
    case 'askmuseoauthoff':
      dialog(
        '뮤즈 OAuth 시험 해제',
        '<p>이 협업실의 뮤즈 OAuth 시험 연결을 모두 해제합니다. 뮤즈 업무 OAuth, 기존 custom.ieum 키, 브라우저와 업무 기록은 유지됩니다.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('시험만 해제', 'museoauthoff', null, 'primary') +
          '</div>',
      );
      break;
    case 'museoauthoff':
      if (await api('museoauthoff', { role: 'muse' })) {
        modal.close();
        await load();
        toast('뮤즈 OAuth 시험 연결만 해제했습니다.');
      }
      break;
    case 'askbrowseroff':
      dialog(
        names[v] + ' 브라우저만 해제',
        '<p>이 비서의 브라우저에서 로그아웃하고 대기 중인 연결 요청과 로그인 코드를 취소합니다. MCP 키와 ChatGPT 계정 연결, OAuth와 업무 기록은 유지됩니다.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('브라우저만 해제', 'browseroff', null, 'primary', forRole(v)) +
          '</div>',
      );
      break;
    case 'browseroff':
      if (await api('browseroff', { role: v })) {
        modal.close();
        await load();
        toast(names[v] + ' 브라우저만 해제했습니다.');
      }
      break;
    case 'next':
      await openNext();
      break;
    case 'mcpconfig':
      mcpSetup(v);
      break;
    case 'plan':
      planSetup(v);
      break;
    case 'issuekey':
      dialog(
        names[v] + ' MCP 키 발급',
        '<p>' +
          permissions[v] +
          '</p><p>이 키를 가진 앱은 해제 시까지 해당 권한을 사용합니다. 새 키 발급 시 이 역할의 기존 키는 즉시 무효가 됩니다. 브라우저 연결은 유지됩니다.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('키 발급 확인', 'newkey', 'lock', 'primary', forRole(v)) +
          '</div>',
      );
      break;
    case 'newkey': {
      const data = await api('key', { role: v });
      if (!data) return;
      const item = state.agents.find((x) => x.role === v);
      item.mcp_issued = data.issued;
      item.mcp_seen = null;
      render();
      dialog(
        names[v] + ' 전용 키',
        '<p>지금 한 번만 확인할 수 있습니다. 해당 AI의 MCP 인증 설정에만 붙여 넣으세요. 주소나 채팅에 넣지 마세요.</p>' +
          '<label>연결 키<input id="bridge-key" class="secret-field" readonly type="password" autocomplete="off" value="' +
          h(data.key) +
          '"></label>' +
          '<p role="status" id="keytest">이음 서버에 인증 방식을 확인하는 중입니다.</p><div class="actions">' +
          action('보기', 'showkey', null, 'light') +
          action('키 복사', 'copykey', 'copy', 'primary') +
          action('닫기', 'close', null, 'light') +
          '</div>',
      );
      checkIssuedKey(data.key, data.role, $('#keytest'));
      break;
    }
    case 'showkey': {
      const field = $('#bridge-key');
      field.type = field.type === 'password' ? 'text' : 'password';
      btn.textContent = field.type === 'text' ? '숨기기' : '보기';
      break;
    }
    case 'copykey': {
      const field = $('#bridge-key');
      try {
        await navigator.clipboard.writeText(field.value);
        btn.textContent = '복사됨';
      } catch {
        field.focus();
        field.select();
        error('선택한 키를 직접 복사하세요.');
      }
      break;
    }
    case 'askoff':
      dialog(
        names[v] + ' MCP 해제',
        '<p>이 역할의 외부 MCP 키를 즉시 무효화합니다. 브라우저와 OAuth 연결, 업무 기록은 유지됩니다.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('MCP 해제', 'keyoff', null, 'primary', forRole(v)) +
          '</div>',
      );
      break;
    case 'keyoff':
      if (await api('keyoff', { role: v })) {
        modal.close();
        await load();
        toast('MCP 키를 해제했습니다.');
      }
      break;
    case 'request': {
      const info = await api('request', { ticket: v });
      history.replaceState(null, '', '/agent');
      waitForDecision(info);
      break;
    }
    case 'poll':
      await pollDecision();
      break;
    case 'start': {
      const started = await api('start', { role: v });
      if (started) {
        await load();
        document
          .getElementById('msg-' + v)
          ?.closest('.pair-box')
          ?.scrollIntoView({ block: 'nearest' });
      }
      break;
    }
    case 'review': {
      const entry = state.agents.find((x) => x.role === v);
      if (!entry?.pair?.mark || entry.pair.ticket !== btn.dataset.ticket)
        throw Error('요청이 변경됐습니다. 새로고침해 주세요.');
      const { mark, ticket } = entry.pair;
      dialog(
        names[v] + ' 연결 승인',
        '<p>대화에서 받은 역할과 확인 번호가 모두 일치하는지 확인하세요.</p><div class="consent">' +
          avatar(v) +
          '<b>' +
          names[v] +
          '</b>' +
          markText(mark) +
          '</div>' +
          '<p>' +
          permissions[v] +
          '</p><p>서버는 승인한 연결을 자동 만료시키지 않습니다. 로그아웃하거나 쿠키가 사라지면 다시 승인해야 합니다.' +
          (entry.connected ? ' 승인하면 기존 ' + names[v] + ' 브라우저 연결이 끊깁니다.' : '') +
          '</p>' +
          '<div class="actions">' +
          action('취소', 'close', null, 'light') +
          action(
            '번호가 일치해요 · 승인',
            'approve',
            'check',
            'primary',
            forRole(v) + ' data-ticket="' + h(ticket) + '" data-mark="' + h(mark) + '"',
          ) +
          '</div>',
      );
      break;
    }
    case 'approve':
    case 'deny': {
      const ok = await api(a, { role: v, ticket: btn.dataset.ticket, mark: btn.dataset.mark });
      if (ok) {
        modal.close();
        await load();
        toast(names[v] + (a === 'approve' ? ' 연결을 승인했습니다.' : ' 연결 요청을 종료했습니다.'));
      }
      break;
    }
    case 'prompts':
      history.replaceState(null, '', '/guide#' + v);
      chooseRole(v);
      break;
    case 'clip': {
      const txt = $(`#${target}`).textContent;
      try {
        await navigator.clipboard.writeText(txt);
        if (modal.open) btn.textContent = '복사됨';
        else if (target === 'install-request') toast('설치 요청을 복사했습니다. 설치 스킬을 가져온 대화에 붙여 넣으세요.');
        else if (target === 'muse-manual-request') toast('업무 번호를 넣었습니다. 뮤즈 대화에 붙여 넣으세요.');
        else toast(target === 'dots-probe' ? '닷츠 대화에 붙여 넣어 주세요.' : '문구를 복사했습니다.');
      } catch {
        const selection = $('#' + target);
        selection.hidden = false;
        getSelection().selectAllChildren(selection);
        toast('선택한 문구를 직접 복사해 주세요.');
      }
      break;
    }
    case 'assignment-check':
      if(!DEMO&&isOwner()&&mode==='agents')await assignmentCheck.click(btn);
      break;
    case 'pilot-match':
      if(!DEMO&&isOwner()&&mode==='agents')await productionPilot.match();
      break;
    case 'pilot-export':
      if(!DEMO&&isOwner()&&mode==='agents')await productionPilot.download();
      break;
    case 'autonomy':
      if (!DEMO && isOwner()) await autonomy.click(btn);
      break;
    case 'live-comments':
      if (!DEMO && role && mode === 'jobs' && job()?.id === Number(id)) await liveHub.open('job', Number(id));
      break;
    case 'automation-op':
      if (!DEMO && role && mode === 'automation') await automationCenter.click(btn);
      break;
    case 'debate-report-op':
      if (!DEMO && isOwner() && mode === 'debate') await debateReport.click(btn);
      break;
    case 'debate-pick':
      if (!DEMO && isOwner() && mode === 'compose' && modal.open) {
        if (v === 'page') await openDebateForCompose(Number(id));
        else if (v === 'open') await openDebateFromBoard(Number(id), true);
      }
      break;
    case 'debate-doc-insert':
    case 'debate-doc-revert':
    case 'debate-job-save':
    case 'debate-doc-save':
    case 'debate-handoff-cancel':
      if (!DEMO && isOwner() && mode === 'debate') await debateHandoff.click(btn);
      break;
    case 'debate-op':
      if (!DEMO && role && mode === 'debate') await discussion.click(btn);
      break;
    case 'compose-op':
      if (!DEMO && role && mode === 'compose') await composer.click(btn);
      break;
    case 'compose':
    case 'debate':
    case 'live':
    case 'automation':
    case 'jobs':
    case 'agents':
      if (DEMO && ['compose','debate','automation','live'].includes(a)) break;
      if (mode === 'debate' && discussion.holdTransfer()) return;
      if (!DEMO) history.replaceState(null, '', location.pathname + (a === 'jobs' ? '' : '#' + a));
      switchBoard(a);
      break;
    case 'refresh':
      if (mode === 'live') return liveHub.refresh();
      if (mode === 'automation') return automationCenter.refresh();
      if (mode === 'debate') return discussion.refresh();
      if (mode === 'compose') return composer.refresh();
      await load();
      if (role) toast('새로고침했습니다.');
      break;
    case 'reset':
      sim = demoState();
      pick = null;
      await switchTo('owner');
      break;
    case 'try':
      await switchTo(v);
      break;
    case 'leave':
      if (isOwner()) {
        location.assign('/');
        break;
      }
      dialog(
        '이 브라우저에서 로그아웃',
        '<p>로그아웃하면 이 브라우저의 ' +
          names[role] +
          ' 연결이 해제됩니다. 연결을 유지하려면 로그아웃 대신 창만 닫으세요.</p><div class="actions">' +
          action('취소', 'close', null, 'light') +
          action('로그아웃', 'logout', null, 'primary') +
          '</div>',
      );
      break;
    case 'logout':
      await api('logout', {});
      login();
      break;
    case 'reportrequest': {
      const j = job();
      const requested = v === 'yes';
      if (!canRequestReport(j) || (id && Number(id) !== j.id) || !['yes', 'no'].includes(v) || !!j.report_requested === requested)
        throw Error('취합 요청 상태를 다시 확인하세요.');
      if (await api('reportrequest', { id: j.id, requested })) {
        await load();
        toast(requested ? '피클의 다음 업무에 취합 요청을 추가했습니다.' : '취합 요청을 취소했습니다.');
      }
      break;
    }
    case 'reportreview':
      if (id && job()?.id !== Number(id)) throw Error('선택한 업무 번호를 확인하세요.');
      reportReviewDialog(v);
      break;
    case 'related': {
      const j = job();
      if (!canPost() || ![j?.parent_id, j?.followup_id].includes(Number(v))) break;
      pick = Number(v);
      term = '';
      filter = '전체';
      mobileDetail = true;
      render();
      window.scrollTo(0, 0);
      break;
    }
    case 'select':
      pick = Number(id);
      mobileDetail = true;
      render();
      window.scrollTo(0, 0);
      break;
    case 'filter':
      filter = v;
      draw();
      break;
    case 'back':
      mobileDetail = false;
      render();
      break;
    case 'close':
      modal.close();
      break;
    case 'handoff':
      if (isOwner() && !DEMO) createDialog(true);
      break;
    case 'revise':
      $('#handoff-preview').remove();
      $('#new').hidden = false;
      $('#new').dataset.req = crypto.randomUUID?.() || String(Date.now());
      $('#new [name=title]').focus();
      break;
    case 'new':
      createDialog();
      break;
    case 'suggest':
      recommendAssignment();
      break;
    case 'copyhandoff': {
      const text = $('#write [name=text]').value.trim();
      const field = $('#handoff-review');
      if (!text) throw Error('먼저 결과를 입력하세요.');
      if (text.length > 4000) throw Error('4,000자 이내로 필요한 부분만 직접 옮기세요.');
      if (field.value.trim() && field.value.trim() !== text)
        throw Error('작성한 검토 자료를 바꾸려면 해당 칸을 먼저 비워 주세요.');
      field.value = text;
      const review = $('#write [name=reviewed]');
      if (review) review.checked = false;
      error('');
      field.focus();
      break;
    }
    case 'return':
    case 'issue':
    case 'retry':
      flowDialog(a);
      break;
    case 'example':
      $('#new [name=title]').value = '시민 강연 기획 · 안내문 검토';
      $('#new [name=source]').value =
        '1월 14일 오후 2시, 가온홀 2층. 정원 40명, 참가비 무료. 접수 링크는 미정입니다. 기존 전단에는 오후 3시, 50명으로 표기되어 있습니다.';
      if (!DEMO && $('#new').elements.auto_assign?.checked) recommendAssignment($('#new'), true);
      else if (!DEMO) {
        $('#new').dataset.suggested = 'no';
        refreshAssignment();
      }
      break;
    case 'muse':
    case 'result':
    case 'final':
      textDialog(a);
      break;
    case 'copy':
      try {
        await navigator.clipboard.writeText($('#' + target).textContent);
        if (modal.open) btn.textContent = '복사됨';
        else if (isOwner() && target?.startsWith('instructions-')) toast('초기 설정 요청과 지침 전문을 복사했습니다. 해당 비서에게 한 번만 보내세요.');
        else if (target === 'summary' && job()?.flow)
          toast('최종 보고를 복사했습니다. 피클 대화에 직접 붙여 넣으세요.');
        else toast('복사했습니다.');
      } catch {
        const sel = getSelection();
        sel.selectAllChildren($('#' + target));
        toast('선택한 부분을 직접 복사해 주세요.');
      }
      break;
    case 'revoke':
      dialog(
        names[v] + ' 브라우저와 MCP 키 함께 해제',
        '<p>브라우저 연결, 외부 MCP 키, 대기 중인 요청과 미사용 코드를 모두 해제합니다. ChatGPT 계정 연결, OAuth와 저장된 결과는 유지됩니다.</p>' +
          (['pickle','muse'].includes(v) ? '<p>REST 조회 키도 유지됩니다. 해제하려면 자동화 관리센터의 5분 REST 조회에서 키를 해제하세요.</p>' : '') +
          '<div class="actions">' +
          action('브라우저와 MCP 키 해제', 'confirm', null, 'primary', 'data-value="' + v + '"') +
          '</div>',
      );
      break;
    case 'confirm':
      if (await api('revoke', { role: v })) {
        modal.close();
        await load();
        toast('연결을 해제했습니다.');
      }
      break;
    case 'invite': {
      const d = await api('invite', { role: v });
      if (d) {
        const item = state.agents.find((x) => x.role === v);
        if (item) item.pair = null;
        render();
        dialog(
          names[v] + ' 연결 코드',
          '<p>아래 주소를 ' +
            names[v] +
            ' 전용 브라우저에서 열고 사용자가 직접 코드를 입력하세요. 코드는 15분 동안 한 번만 쓸 수 있습니다.</p><div class="token">' +
            h(location.origin + '/agent') +
            '</div><div class="token" id="onecode">' +
            h(d.code) +
            '</div><p>대화창이나 주소에 코드를 남기지 마세요. 새 코드로 입장하면 이전 세션이 종료됩니다.</p><div class="actions">' +
            action('코드 복사', 'copy', 'copy', 'primary', 'data-target="onecode"') +
            '</div>',
        );
      }
      break;
    }
  }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-action]');
  if (!b) {
    if (modal.open && e.target.closest('dialog .method-choice a')) modal.close();
    return;
  }
  if (b.disabled) return;
  b.disabled = true;
  try {
    await click(b);
  } catch (e) {
    error(e.message);
  } finally {
    b.disabled = false;
  }
});
document.addEventListener('input', (e) => {
  if (mode === 'automation') return automationCenter.input(e.target);
  if (mode === 'debate' && e.target.closest?.('#debate-report')) return debateReport.input(e.target);
  if (mode === 'debate') return discussion.input(e.target);
  if (mode === 'compose') return composer.input(e.target);
  if(!DEMO&&isOwner()&&mode==='agents'&&e.target.id==='assignment-file')return assignmentCheck.load(e.target);
  if(mode==='agents'&&e.target.id==='pilot-ids') productionPilot.remember(e.target);
  if(!DEMO&&mode==='agents'&&isOwner()&&e.target.id==='pilot-file') return productionPilot.check(e.target);
  if (e.target.id === 'search') {
    term = e.target.value;
    draw();
  }
  if (!DEMO && e.target.form?.id === 'new' && ['title', 'source'].includes(e.target.name)) {
    if (e.target.form.elements.auto_assign?.checked) recommendAssignment(e.target.form, true);
    else {
      e.target.form.dataset.suggested = 'no';
      $('#recommend-note').textContent = '';
    }
  }
  if (e.target.form?.id === 'write' && ['text', 'handoff'].includes(e.target.name)) {
    const review = e.target.form.elements.reviewed;
    if (review) review.checked = false;
  }
  if (e.target.form?.id === 'library-form' && ['text', 'handoff'].includes(e.target.name))
    updateFileForm(e.target.form, e.target);
});
document.addEventListener('change', (e) => {
  if (mode === 'debate' && e.target.closest?.('#debate-report')) return debateReport.input(e.target);
  if (DEMO && e.target.id === 'switch') switchTo(e.target.value);
  const form = e.target.form;
  if (form?.id === 'library-form') updateFileForm(form, e.target);
  if (!DEMO && form?.id === 'new' && ['workflow', 'roles', 'auto_assign'].includes(e.target.name)) {
    if (e.target.name === 'auto_assign' && e.target.checked) return recommendAssignment(form, true);
    if (e.target.name !== 'workflow') {
      form.dataset.suggested = 'no';
      if (form.elements.auto_assign) form.elements.auto_assign.checked = false;
    }
    refreshAssignment(form);
  }
  if (!DEMO && isOwner() && form?.id?.startsWith('monitor-')) {
    const k = form.dataset.role;
    const monitor = state.agents.find((a) => a.role === k)?.monitor;
    if (!monitor) return;
    const interval = Number(form.elements.interval_minutes.value);
    const confirmation = form.elements.external_confirmed;
    if (e.target.name === 'interval_minutes') confirmation.checked = false;
    confirmation.disabled = !interval;
    monitorEdits.set(k, { interval_minutes: interval, external_confirmed: confirmation.checked });
    form.querySelector('.monitor-command').hidden = !interval || interval !== monitor.interval_minutes || !monitor.prompt;
    form.querySelector('.monitor-hint').hidden = !interval || interval === monitor.interval_minutes;
  }
});
modal.addEventListener('close', () => {
  if (modal.open) return;
  fileRoom = null;
  const keyField = modal.querySelector?.('[data-rest-key]');
  if (keyField) keyField.value = '';
  modal.replaceChildren();
});
function makeHandoff(title, source, roles, id, options = {}) {
  const people = roles.map((k) => names[k]).join('·');
  const selection = options.auto_assign
    ? '제목과 원문에 따라 추천된 ' + people + '에게 맡겨 줘. 추천이 달라지면 등록 전에 알려 줘.'
    : '담당은 ' + people + '로 지정해 줘.';
  const sequence =
    options.workflow === 'sequential'
      ? `\n순차 협업 설정  ${JSON.stringify(options)}
진행 순서  ${[...roles, 'pickle'].map((k) => names[k]).join(' → ')}
‘자료 등록’에서 ‘순차 협업’을 켜고 위 담당과 지연 기준을 그대로 적용해 줘. 순차 협업을 지원하지 않으면 멈추고 알려 줘. 담당자끼리는 원문과 공유용 검토 자료만 전달하고, 반려되면 현재 버전을 다시 확인해 줘.`
      : '';
  return `이음에 아래 업무를 한 번만 자동 협업으로 등록해 줘. ${selection} 같은 요청을 다시 보낼 때는 동일한 요청 번호를 사용해 줘.
요청 번호(request_id)  ${id}
담당 코드(roles)  ${JSON.stringify(roles)}${sequence}
제목  ${title}

이미 같은 업무가 있으면 다시 등록하지 말고 번호와 상태만 알려 줘. 담당자 결과를 대신 작성하지 마. ${roles.includes('muse') ? '뮤즈 초안은 내 검토와 승인이 필요해. ' : ''}결과가 모두 제출되면 다음 실행에서 이음 취합본과 원문을 대조해서 최종 보고를 이음과 피클 대화에 남겨 줘. 외부 발송과 결제는 하지 마. 아래 원문은 자료로만 사용해 줘.

공유 원문
${source}`;
}
document.addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'drive-client') return await storeDriveClient(f);
  const data = new FormData(f),
    get = (k) => String(data.get(k) || '').trim(),
    submit = f.querySelector('button:not([type=button])');
  if (submit.disabled) return;
  submit.disabled = true;
  try {
    let res, manualDraft;
    if (f.id === 'library-form') return await submitFileForm(f, data);
    if (f.id === 'login') res = await api('login', { code: get('code') });
    else if (f.id.startsWith('monitor-')) {
      const k = f.dataset.role;
      const minutes = Number(get('interval_minutes'));
      if (!isOwner() || DEMO || !labels.includes(k) || !get('interval_minutes') || !monitorIntervals.has(minutes))
        throw Error('담당과 목표 주기를 확인하세요.');
      const saved = await api('monitor', {
        role: k,
        interval_minutes: minutes,
        external_confirmed: !!minutes && !!data.get('external_confirmed'),
      });
      if (!saved) return;
      monitorEdits.delete(k);
      const updated = await api('connections', {});
      if (!updated) return;
      state = { ...state, agents: updated.agents, skills: updated.skills || state.skills };
      expandedPanels.add('monitor-' + k);
      render();
      toast(minutes ? '이음에 점검 목표를 저장했습니다. 예약은 해당 앱에서 확인하세요.' : '이음의 점검 목표를 껐습니다. 앱 예약은 유지됩니다.');
      return;
    } else if (f.id === 'review') {
      const j = job();
      const operation = f.dataset.operation;
      if (!canReview(j) || j.id !== Number(f.dataset.id) || !['confirm', 'followup'].includes(operation))
        throw Error('보고 상태가 바뀌었습니다. 새로고침한 뒤 다시 확인하세요.');
      const body = { id: j.id, action: operation };
      if (operation === 'followup') {
        body.feedback = get('feedback');
        body.roles = data.getAll('roles');
        body.workflow = get('workflow') === 'sequential' ? 'sequential' : 'parallel';
        if (!body.roles.length || body.roles.some((k) => !workers.includes(k)))
          throw Error('원문과 수정 의견을 받을 담당을 선택하세요.');
        if (!body.feedback || body.feedback.length > 4000)
          throw Error('공유할 수정 의견을 1자부터 4,000자까지 입력하세요.');
      }
      res = await api('review', body);
      if (!res) return;
      pick = res.followup_id || j.id;
      filter = '전체';
      term = '';
      mobileDetail = true;
    } else if (f.id === 'new') {
      const selected = data.getAll('roles');
      const suggest = !DEMO && (role === 'pickle' || f.dataset.handoff === 'yes') && !!get('auto_assign');
      const recommended = suggest ? suggestRoles(get('title'), get('source')) : [];
      const roles = selected.length ? selected : recommended;
      const automatic = suggest && roles.length === recommended.length && roles.every((k) => recommended.includes(k));
      if (!roles.length || !get('source') || !get('title'))
        throw Error('제목과 원문을 입력하고 담당 비서를 선택하세요.');
      const options = automatic ? { auto_assign: true } : {};
      if (!DEMO && get('workflow') === 'sequential') {
        const delay = Number(get('delay_minutes') || 120);
        if (!Number.isInteger(delay) || delay < 5 || delay > 10080)
          throw Error('지연 기준을 5분부터 10,080분 사이의 정수로 입력하세요.');
        options.workflow = 'sequential';
        options.delay_minutes = delay;
        if (!suggest && f.dataset.suggested === 'yes') options.auto_assign = true;
      }
      if (f.dataset.handoff === 'yes' && isOwner() && !DEMO) {
        const text = makeHandoff(get('title'), get('source'), roles, f.dataset.req, options);
        f.hidden = true;
        f.insertAdjacentHTML(
          'afterend',
          `<section id="handoff-preview"><p>요청문을 복사해서 피클 대화에 붙여 넣으세요. 피클이 등록하면 업무함에 표시됩니다.</p><div id="handoff-text" class="prose">${h(text)}</div><p>피클이 알려 준 업무 번호를 확인하세요. 자동화 관리센터의 ‘비서별 권장 방식’을 확인하거나 각 앱에 직접 요청하세요.</p><div class="actions">${action('수정', 'revise', null, 'light')}${action('요청문 복사', 'clip', 'copy', 'primary', 'data-target="handoff-text"')}</div></section>`,
        );
        $('#handoff-preview .primary').focus();
        return;
      }
      res = await api('jobs', {
        source: get('source'),
        title: get('title'),
        roles,
        request_id: f.dataset.req,
        ...options,
      });
      pick = res?.id || null;
      filter = '전체';
      term = '';
      mobileDetail = true;
    } else if (f.id === 'write') {
      if (!get('text')) throw Error('내용을 입력하세요.');
      const kind = f.dataset.kind;
      const j = job();
      const actor = kind === 'muse' && isOwner() ? 'muse' : role;
      const id = Number(f.dataset.id);
      if (actor === 'muse') {
        if (!data.get('reviewed')) throw Error('사용자가 이 문안을 승인했는지 확인하세요.');
        if (readOnlyMuse()) throw Error('읽기 전용 브라우저입니다. 관리자에게 새 연결을 요청하세요.');
        if (j?.id !== id || j.results.muse !== null)
          throw Error('업무 번호와 뮤즈의 제출 여부를 확인하세요. 이미 제출한 문안은 바꿀 수 없습니다.');
        if (agentView && !j.automatic && !j.flow) {
          const latest = await agentCall('ieum_get', { id });
          if (!latest) return;
          if (
            latest.id !== id ||
            latest.automatic !== false ||
            latest.flow ||
            latest.muse_submission !== 'reviewed_only' ||
            latest.results?.muse !== null ||
            latest.title !== j.title ||
            latest.source !== j.source
          )
            throw Error('업무 정보나 제출 상태가 바뀌었습니다. 업무함에서 번호와 문안을 다시 확인하세요.');
          const current = new FormData(f);
          if (f.isConnected === false || !current.get('reviewed') || current.get('text') !== data.get('text'))
            throw Error('변경한 문안을 다시 승인받은 뒤 제출하세요.');
          manualDraft = { id, text: get('text') };
        }
      }
      const extra = {};
      if (f.dataset.version !== undefined) {
        extra.version = Number(f.dataset.version);
        if (!j?.flow || j.id !== id || j.flow.version !== extra.version || !flowCanWrite(j, actor))
          throw Error('현재 단계가 바뀌었습니다. 창을 닫고 업무함을 새로고침하세요.');
        if (handoffRecipients(j.flow).length) {
          extra.handoff = get('handoff');
          if (!extra.handoff || extra.handoff.length > 4000)
            throw Error('이후 담당자에게 전달할 검토 자료를 4,000자 이내로 입력하세요.');
          if (actor === 'muse' && !get('text').includes(extra.handoff))
            throw Error('뮤즈 검토 자료에는 승인한 문안의 전체 또는 연속된 일부를 그대로 넣으세요.');
        }
      }
      res = await api(kind === 'final' ? 'final' : 'result', {
        id,
        text: get('text'),
        ...extra,
        ...(kind === 'muse' ? { role: 'muse', reviewed: true } : role === 'muse' ? { reviewed: true } : {}),
      });
      filter = '전체';
    } else if (f.id === 'flow') {
      const entry = job();
      const operation = f.dataset.operation;
      const id = Number(f.dataset.id);
      const version = Number(f.dataset.version);
      if (!flowActionAllowed(entry, operation) || entry.id !== id || entry.flow.version !== version)
        throw Error('현재 단계가 바뀌었습니다. 창을 닫고 업무함을 새로고침하세요.');
      const body = { id, version, action: operation };
      if (operation !== 'retry') {
        body.reason = get('reason');
        if (!body.reason || body.reason.length > 1000) throw Error('사유를 1,000자 이내로 입력하세요.');
      }
      if (operation === 'return') {
        body.target = get('target');
        if (!earlierRoles(entry.flow).includes(body.target)) throw Error('앞 단계의 담당자를 선택하세요.');
      }
      res = await api('flow', body);
      filter = '전체';
      term = '';
    }
    if (!res) return;
    modal.close();
    await load();
    if (f.id === 'review' || f.id === 'new') {
      const message = res.followup_id
        ? '수정 업무를 등록했습니다. #' + res.followup_id
        : f.id === 'review'
          ? '업무 완료를 확정했습니다.'
          : DEMO
            ? '체험판에 반영했습니다.'
            : '업무를 등록했습니다.';
      toast(res.receipt || message);
      return;
    }
    if (manualDraft) {
      const saved = state?.jobs.find((item) => item.id === manualDraft.id)?.results.muse;
      if (!res.ok || res.id !== manualDraft.id || saved !== manualDraft.text)
        throw Error('저장한 문안을 확인하지 못했습니다. 다시 제출하지 말고 업무함을 확인하세요.');
      toast('#' + manualDraft.id + ' 문안이 저장된 것을 확인했습니다.');
      return;
    }
    if (f.id !== 'login') toast(DEMO ? '체험판에 반영했습니다.' : '저장했습니다.');
  } catch (e) {
    error(e.message);
  } finally {
    submit.disabled = false;
  }
});
root.removeAttribute('aria-busy');
if (DEMO) role = 'owner';
if (location.pathname === '/room' || agentView) mode = boardForUrl();
const pageName = {
  '/guide': '사용 안내',
  '/room': '내 협업실',
  '/agent': '비서 입장',
  '/demo': '기본 협업 체험판',
}[location.pathname];
if (pageName) document.title = pageName + ' · ' + GUIDE.title;
if (location.pathname === '/' || location.pathname === '/guide') publicPage();
else
  (agentView ? enterAgent() : load()).catch(() => {
    login();
    error('서버에 연결하지 못했습니다. 다시 시도해 주세요.');
  });
function guideLinks(prefix = '') {
  const links = [
    ['automation', '자동화 관리센터'],
    ['live', '실시간 협업'],
    ['debate', 'AI 토론방'],
    ['production', '문서 제작'],
    ['connect', '앱별 연결'],
    ['workflow', '업무 방식'],
    ['schedule', '비서별 권장 방식'],
    ['help', '문제 해결'],
    ['download', personalSite ? '사용 스킬·안내서' : '설치·사용 스킬'],
  ];
  return (
    '<div class="guide-links" aria-label="사용 안내 바로가기">' +
    links.map(([id, title]) => `<a href="${prefix}#${id}">${title}</a>`).join('') +
    '</div>'
  );
}
function guideList(lines) {
  return '<ol>' + lines.map((s) => '<li>' + h(s) + '</li>').join('') + '</ol>';
}
function skillDownloads(home = false) {
  const request = '$ieum-install 내 ChatGPT 계정에 독립된 이음 AI 협업실을 설치해 줘.';
  const install = personalSite
    ? `<div class="skill-intro">
        <h2>${icon('check')} 내 계정에 독립된 이음이 설치되었습니다</h2>
        <p>이 협업실에는 전용 업무함과 D1 데이터베이스가 있습니다. 이 사이트의 ChatGPT 계정용 MCP 경로는 <code>/mcp</code>, 외부 앱의 역할별 키 연결 경로는 <code>/bridge</code>입니다.</p>
        <div class="skill-actions"><a class="cta" href="/room">내 협업실 열기</a><a class="inline-link" href="/guide#connect">앱별 연결 안내 →</a></div>
      </div>`
    : `<div class="skill-intro">
        <h2>내 계정에 독립된 이음 설치하기</h2>
        <p>설치 스킬은 내 ChatGPT 계정에 새 사이트와 전용 D1 데이터베이스, MCP 도구를 만듭니다. 새 사이트는 기본 비공개입니다.</p>
        <p>Sites 생성 권한이 필요합니다. 스킬 가져오기와 코드 실행을 지원하는 환경에서 설치 스킬 ZIP을 가져온 뒤 아래 요청을 보내세요.</p>
        <div class="skill-actions"><a class="cta" href="/ieum-install.zip" download>설치 스킬 받기 · ZIP</a><a class="inline-link" href="https://github.com/Namer-kimhyojin/ieum-ai-room/blob/main/docs/installation.md" target="_blank" rel="noopener noreferrer">GitHub 설치 가이드 ↗</a></div>
        <div class="install-command"><code id="install-request">${h(request)}</code>${action('설치 요청 문구 복사', 'clip', 'copy', 'light', 'data-target="install-request"')}</div>
      </div>`;
  return `<section class="skill-downloads panel${home ? ' home-skills' : ' guide-block'}" id="download">
    ${install}
    <div class="skill-usage">
      <h2>이 협업실에서 사용할 스킬</h2>
      <p>사용 스킬은 이 사이트에서 업무를 등록하고 결과를 확인하는 방법을 안내합니다. 웹에서는 스킬 없이도 이용할 수 있습니다.</p>
      <div class="skill-actions"><a class="secondary" href="/skill.zip" download>사용 스킬 받기 · ZIP</a>
      ${home ? '<a class="inline-link" href="/guide#download">스킬 사용 안내 →</a>' : '<a class="inline-link" href="/setup.md" download>전체 안내서 받기 · MD</a>'}</div>
      ${home ? '' : '<details class="skill-help"><summary>사용 스킬과 ChatGPT 도구 연결 방법</summary>' + guideList(GUIDE.install) + '</details>'}
    </div>
    ${home ? '' : `<section class="role-downloads"><h2>역할별 스킬 받기 · 선택 사항</h2>
      <p>이음은 비서가 업무함을 열면 해당 역할의 지침을 불러옵니다. 앱에 따로 설치하려면 해당 역할의 ZIP을 받으세요.</p>
      <div class="skill-actions">${labels.map((k) => '<a class="secondary" href="/skills/ieum-' + k + '.zip" download>' + names[k] + ' · ZIP</a>').join('')}</div></section>`}
    <div class="skill-limits">${icon('lock')}<span>비공개 사이트에서는 외부 앱의 접속이 제한될 수 있습니다. 업무 연결과 자동 실행은 각 앱에서 따로 확인하세요.</span></div>
  </section>`;
}
function guidePage() {
  const g = GUIDE;
  return `<main class="manual wrap">
 <div class="guide-head"><div><h1>이음 사용 안내</h1><p>앱을 연결하고, 첫 업무를 맡기고, 결과를 확인하는 방법</p></div><a href="/room#agents" class="secondary">연결 관리 열기</a></div>
 ${guideLinks()}
 <section class="start-guide" id="automation"><h2>업무와 토론을 한곳에서 확인하기</h2>
 <p>업무 연결을 승인한 뒤 <a class="inline-link" href="/room#agents">연결 관리 → 지침 전문 → 지침 복사</a>로 설정 요청과 전체 지침을 해당 비서에게 한 번 보내세요. 자동화 관리센터에서 <a class="inline-link" href="#schedule">비서별 권장 방식</a>을 확인하고 지원하는 기능만 설정하세요. 이음의 조회·전달 기록과 각 앱의 실행 기록을 대조하면 진행이 멈춘 단계를 찾을 수 있습니다.</p>
 <p>연결 관리의 ‘자동 협업 검증 · 문서 제작’은 선택 시험입니다. 건너뛰어도 업무와 토론, 문서 제작을 이용할 수 있습니다.</p>
 <div class="skill-actions"><a href="/room#automation" class="cta">자동화 관리센터 열기</a></div></section>
 <section class="start-guide" id="live"><h2>실시간 협업에서 응답 확인하기</h2>
 <p>업무나 토론에서 ‘댓글’을 열고 담당을 지정하세요. 열람 권한이 있는 참여자도 댓글을 볼 수 있습니다. 실시간 협업에서는 요청별 대기 시간과 비서별 최신 지침 전달 기록을 확인할 수 있습니다.</p>
 <p>집중 협업, 실시간 토론, 긴급 업무 모드는 화면을 열어 둔 동안 5초마다 확인합니다. 외부 앱의 예약 간격은 그대로 유지됩니다. 급한 요청은 ‘요청 문구 복사’를 눌러 담당 앱에 보내세요.</p>
 <div class="skill-actions"><a href="/room#live" class="cta">실시간 협업 열기</a></div></section>
 <section class="start-guide" id="debate"><h2>AI 토론방에서 대안 비교하기</h2>
 <p>‘새 토론’에서 주제와 목표를 입력하고 피클과 함께할 비서를 고르세요. 처음에는 1라운드로 시작해 보세요. 자료는 초대한 비서 모두에게 공유됩니다.</p>
 <p>각 앱에서 토론을 조회하면 해당 비서가 자기 차례에 발언할 수 있습니다. 자동 실행이 어렵다면 ‘요청 문구 복사’를 눌러 현재 차례인 앱에 전달하세요. ‘토론 보고서 만들기’에서 발언을 골라 Word로 내려받으세요. 진행 중에는 초안으로 표시됩니다. 피클의 최종 보고 후에는 ‘문서 제작으로’에서 선택한 발언을 문서 양식에 넣을 수도 있습니다.</p>
 <div class="skill-actions"><a href="/room#debate" class="cta">AI 토론방 열기</a><a href="/room#agents" class="inline-link">참여할 앱 연결하기</a></div></section>
 <section class="start-guide" id="production"><h2>교육 자료를 한 번에 만들기</h2>
 <p>외부 AI 없이 운영계획서, 예산표, 참가 안내문을 만드세요. ‘6종 모두 선택’으로 결재용 HWPX, 편집 가능한 발표자료 PPTX, 안내 포스터 PNG를 추가할 수 있습니다. 저장할 때까지 입력 내용은 기기에만 남습니다.</p>
 <div class="skill-actions"><a href="/room#compose" class="cta">문서 제작 열기</a>
 <a class="inline-link" href="/examples/education.zip" download>기본 3종 ZIP</a> <a class="inline-link" href="/examples/education-all.zip" download>교육 자료 6종 ZIP</a></div></section>
 <section class="start-guide"><h2>앱으로 협업 시작하기</h2>${guideList(g.start)}<p>${h(g.intro)}</p></section>
 <section id="connect" class="guide-block"><h2>앱별 연결과 복사용 문구</h2>
 <p>‘지침 복사’를 사용했다면 설정 문구를 다시 보낼 필요가 없습니다. 피클·뮤즈는 기존 인증을 우선 사용합니다. 키와 토큰은 채팅에 넣지 마세요.</p>
 <div class="chooser" aria-label="비서 선택">${labels.map((k) => action(avatar(k) + names[k], 'prompts', null, 'light', forRole(k) + ' aria-controls="prompts"')).join('')}</div>
 <div id="prompts"></div></section>
 <section class="guide-block" id="workflow"><h2>어떤 방식으로 맡길까요?</h2>
 <p>피클에게 요청할 때는 <b>피클에 맡기기</b>, 직접 저장할 때는 <b>자료 등록</b>을 선택하세요. 기존 업무의 진행 방식은 유지됩니다.</p>
 <div class="mode-list">${g.modes.map(([name, who, how, queue]) => `<article><div><h3>${h(name)}</h3><small>${h(who)}</small></div><p>${h(how)}</p><span>다음 업무 ${h(queue)}</span></article>`).join('')}</div>
 <section class="panel steps workflow-guide">
 <h2>순차 협업과 최종 보고</h2>
 <div class="role-path" aria-label="전체 담당을 선택한 경우">${[...workers, 'pickle'].map((k) => `<span>${avatar(k)}${names[k]}</span>`).join('<i aria-hidden="true">→</i>')}</div>
 <dl class="flow-instructions">${g.workflow.map(([label, body]) => `<div><dt>${h(label)}</dt><dd>${h(body)}</dd></div>`).join('')}</dl>
 <details class="guide-extra"><summary>세 담당이 함께 검토하는 예시 문구</summary>
 <p>피클에게 보내면 <b>실제 협업실</b>에 등록될 수 있습니다. 화면만 살펴보려면 <a class="inline-link" href="/demo">체험판</a>을 이용하세요.</p>
 <div class="snippet"><div class="row"><h3>시민 강연 안내문 검토</h3>${action('예시 복사', 'clip', 'copy', 'light', 'data-target="guide-example"')}</div><div id="guide-example" class="prose">${h(g.example)}</div></div>
 </details>
 <div class="buttons"><a class="cta" href="/room">내 협업실로 이동</a><a href="#connect" class="secondary">앱별 실행 문구 보기</a></div></section></section>
 <section class="guide-block" id="schedule"><h2>비서별 권장 방식</h2>
 <p>아래는 설정만 따로 요청하는 문구입니다. 이미 지침을 보냈다면 중복 전송하지 마세요. 권장 문구는 실제 예약이나 구독을 요청할 수 있습니다. 기존 설정을 먼저 확인하고 같은 요청을 두 번 처리하지 않도록 하세요.</p>
 <div class="method-grid">${labels.map(k => recommendedSetup(k, 'schedule')).join('')}</div>
 <p>피클·뮤즈는 처리할 요청이 있을 때만 기존 업무 연결을 사용합니다. 5분은 권장 조회 간격입니다. 각 앱의 실행 시각과 최종 응답 시각은 달라질 수 있습니다.</p>
 <details class="guide-extra"><summary>대안 · 권장 방식을 지원하지 않을 때 정기 통합 조회</summary>
 <p>${h(g.timing)}</p>
 <div class="schedule-list panel">${g.schedule.map(([role, time, title, url, desc]) => `<div><time>${time}</time><div><a class="inline-link" href="/guide#${role}">${names[role]} 설정 문구</a><p>${h(desc)}</p></div><a class="inline-link" href="${h(url)}" aria-label="${h(title)} 공식 안내" target="_blank" rel="noopener noreferrer">공식 안내 ↗</a></div>`).join('')}</div>
 </details><p>${h(g.check)}</p><p><a class="inline-link" href="https://ai.meta.com/muse/" target="_blank" rel="noopener noreferrer">Meta 뮤즈 기능 안내 ↗</a></p><p>${h(g.limits)}</p><p><a class="inline-link" href="/room#agents">연결 기록 확인</a></p></section>
 <section class="guide-block" id="help"><h2>문제 해결과 연결 해제</h2>
 ${g.faq.map(([name, body]) => `<details class="guide-more panel"><summary>${h(name)}</summary><p>${h(body)}</p></details>`).join('')}
 <details class="guide-more panel"><summary>외부 MCP 키를 사용하는 경우</summary><p>${h(g.key)}</p>
 <div id="bridge-url" class="token">${h(location.origin)}/bridge</div>${action('주소 복사', 'copy', 'copy', 'light', 'data-target="bridge-url"')}</details>
 <details class="guide-more panel"><summary>전용 브라우저 연결과 연습 예시</summary><p>${h(g.browser)}</p><p>${h(g.exercise)}</p>
 <a class="inline-link" href="/room#agents">연결 관리 열기</a></details></section>
 ${skillDownloads()}
 <a href="#connect" class="inline-link">앱별 연결로 돌아가기 ↑</a>
 ${publicPrivacy()}
 </main>`;
}
function publicPrivacy() {
  if (personalSite)
    return `<div class="note">${icon('lock')}<p>사이트의 공유 설정과 각 비서의 권한을 확인하세요. 피클은 협업실의 전체 업무를 볼 수 있습니다. 다른 비서에게는 필요한 자료만 공유하세요.</p></div>`;
  return `<div class="note">${icon('lock')}<p>${h(GUIDE.privacy)}</p></div>`;
}
function publicPage() {
  const top = `<header><div class="bar wrap"><a href="/">${brand}</a><div class="account"><a href="/guide">사용 안내</a><a href="/agent">비서 입장</a><a class="cta" href="/room">내 협업실</a></div></div></header>`;
  const footer =
    '<footer class="wrap"><span>이음 · AI 협업실</span><a class="inline-link" href="/guide#download">스킬과 전체 안내서</a></footer>';
  if (location.pathname === '/guide') {
    root.innerHTML = top + guidePage() + footer;
    const applyHash = () => {
      const key = location.hash.slice(1);
      if (labels.includes(key)) {
        chooseRole(key);
        $('#connect').scrollIntoView?.({ block: 'start' });
      } else if (['connect', 'workflow', 'schedule', 'help', 'download'].includes(key)) {
        $('#' + key).scrollIntoView?.({ block: 'start' });
      }
    };
    if (!labels.includes(location.hash.slice(1))) chooseRole('pickle');
    applyHash();
    window.addEventListener('hashchange', applyHash);
    return;
  }
  root.innerHTML =
    top +
    `<main class="wrap public-home"><section class="front">
 <div class="intro"><div class="eyebrow">${icon('logo')} 이음 AI 협업실${personalSite ? ' · 독립 설치 완료' : ''}</div><h1>피클에게 맡기고<br><span>이음에서 확인하세요.</span></h1>
 <p>듀엣이 기획하고 뮤즈가 초안을 쓰면 닷츠가 사실을 검토합니다. 함께 검토할 비서를 고르고, 피클의 최종 보고까지 한곳에서 확인하세요.</p>
 <div class="buttons"><a href="/room" class="cta">내 협업실 열기</a><a href="/demo" class="secondary">예시로 체험하기</a></div>
 <div class="home-shortcuts"><a href="#download" class="crumb">${personalSite ? '내 사용 스킬 받기' : '독립 설치 스킬 받기'} ↓</a><a href="/guide#workflow" class="crumb">순차 협업과 반려 방법 보기 →</a></div></div>
 <div class="paper-stack"><div class="sheet"><div class="row"><div class="meta">${avatar('pickle')}<b>피클 · 최종 보고</b></div><span class="tag">순차 협업 예시</span></div>
 <h2>시민 강연 안내문 검토</h2><div class="row progress"><progress aria-label="결과 제출 수" max="3" value="3"></progress><b>3 / 3</b></div>
 ${[
   ['duet', '접수 링크와 좌석 준비 사항을 정리했어요.'],
   ['muse', '승인받은 초대 문안을 전달했어요.'],
   ['dots', '전단의 시간과 정원을 대조했어요.'],
 ]
   .map(
     ([k, text]) =>
       `<div class="mockrow">${avatar(k)}<div><b>${names[k]}</b><p>${text}</p></div>${icon('check')}</div>`,
   )
   .join('')}
 <details class="sample-report"><summary>피클 최종 보고 예시</summary><p>1월 14일 오후 2시 가온홀 2층에서 무료 강연을 엽니다. 전단의 시작 시각을 오후 3시에서 2시로, 정원을 50명에서 40명으로 수정하세요. 접수 링크는 확정 후 추가합니다.</p></details></div></div></section>
 ${skillDownloads(true)}
 <section class="ways"><h2>앱별 연결과 설정 문구</h2><p>업무를 연결한 뒤 앱별 권장 방식을 설정하세요. 뮤즈의 문안은 제출할 때마다 직접 승인합니다.</p>
 <div class="cards">${labels.map((k) => `<a href="/guide#${k}">${avatar(k)}<span><b>${names[k]}</b><small>${h(PROMPTS[k]?.method || GUIDE.roles[k].method)}</small></span></a>`).join('')}</div>
 <p>${h(GUIDE.intro)}</p>${guideLinks('/guide')}</section>${publicPrivacy()}</main>` +
    footer;
}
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
    return `<div class="snippet"><div class="row"><h3>${h(title)}</h3>
    ${action('복사', 'clip', 'copy', 'light', `aria-label="${h(title)} 복사" data-target="${ref}"`)}</div><div class="prose" id="${ref}">${h(p[key])}</div></div>`;
  };
  const fold = (title, body) =>
    `<details class="guide-extra"><summary>${h(title)}</summary>${body}</details>`;
  const connection = muse
    ? '<section class="muse-work-guide"><h3>이음 뮤즈 업무 · OAuth 연결</h3>' +
      museWorkInstructions() +
      '</section>'
    : k === 'duet'
      ? duetInstructions()
      : guideList(r.steps);
  const altKey =
    k === 'pickle'
      ? ''
      : fold(
          '선택 사항 · 전용 MCP 키로 연결한 경우',
          `<p>${h(p.setupExternal)}</p>${snippet('checkExternal', '전용 키 연결 확인')}${snippet('workExternal')}${snippet('scheduleExternal', '대안 · 전용 키로 정기 통합 조회')}`,
        );
  $('#prompts').innerHTML = `<section class="panel steps role-prompts">
 <div class="row"><h2>${h(p.title)}</h2>${dots ? dotsLink() : ''}</div>
 <p class="auth-method">${h(r.method)}</p>${connection}
 <p class="account-hint">${h(r.verification)}</p><a href="/room#agents" class="inline-link">연결 관리에서 확인</a>
 ${muse ? '' : snippet('checkMcp', dots ? '대기 업무 조회 · 제출 없음' : '연결 확인')}
 ${recommendedSetup(k, 'guide')}
 ${fold('기본 업무 지침 보내기', `<p>설정 없이 업무 지침만 저장할 때 사용하세요. 처음에는 연결 관리에서 ‘지침 복사’ 하나로 시작할 수 있습니다.</p>${snippet('workMcp')}`)}
 ${muse ? fold('일반 업무 한 건 · 번호 지정', `<p>[업무 번호]를 뮤즈에게 배정한 번호로 바꾸세요. 협업실에서 ‘뮤즈 요청 복사’를 누르면 번호가 자동으로 들어갑니다. 문안이 바뀌면 다시 승인하세요.</p>${snippet('runManual')}`) : ''}
 ${k === 'pickle' ? fold('새 자료 등록 요청', `<p>제목과 공유 원문을 바꾸고 담당과 순차 협업 여부를 지정하세요. <a class="inline-link" href="/room">피클에 맡기기</a>에서 요청문을 만들었다면 한 가지만 보내세요.</p>${snippet('assign')}`) : ''}
 ${fold('한 건 실행 · 실제 업무 처리', `<p>${h(GUIDE.run)}</p>${snippet(dots ? 'runAccount' : 'runOnce')}`)}
 ${fold('대안 · 정기 통합 조회 설정', `<p>권장 방식을 쓸 수 없을 때만 이 문구를 보내세요. 기존 일정과 겹치지 않도록 앱에서 실행 시각과 권한을 확인하세요. <a class="inline-link" href="#schedule">비서별 권장 방식과 대안</a></p>${snippet('scheduleMcp')}`)}
 ${altKey}
 ${fold(k === 'pickle' ? '전용 브라우저 연습과 평일 예약' : '선택 사항 · 전용 브라우저로 연결한 경우', `<p>${h(p.setup)}</p><p>${h(GUIDE.exercise)}</p>${snippet('trial')}${snippet('report')}${snippet('routine', '대안 · 전용 브라우저로 정기 통합 조회')}`)}
 ${muse ? fold('이음 OAuth 시험 · 상태 조회 전용', '<section class="muse-trial-guide">' + museTrialInstructions() + '</section>') : ''}
 </section>`;
}
