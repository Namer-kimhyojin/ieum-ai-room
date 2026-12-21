// 보안 화면: 연결 한눈에 보기 · 모든 에이전트 연결 끊기 · 로그인 세션 · 패스키 · 보안 기록 · 새 연결 알림 배지.
// 상단 '보안' 버튼, 상단 알림 배지, 협업 운영 머리글, /room#security 에서 엽니다. 서버 호출은 모두 app.js의 api()를 거치므로
// 본인 확인(지문/PIN)이 필요한 작업(모두 끊기·세션 끊기·패스키 삭제)은 확인 창이 자동으로 뜹니다.
// 버튼은 data-sec 속성만 쓰고 app.js의 data-action 처리와 섞지 않습니다(모든 기기 로그아웃만 app.js 처리 재사용).
const secRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const secRoleNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const secKindNames = {
  browser: '비서 브라우저',
  mcp: 'MCP 키',
  rest: 'REST 조회 키(PC 연결 도구 포함)',
  app: '앱 연결(OAuth)',
  oauth: 'Claude 연결(OAuth)',
  muse_work: '뮤즈 업무 연결(OAuth)',
  muse_trial: '뮤즈 상태 연결(OAuth)',
  trigger: '듀엣 루틴 트리거',
  events: '닷츠 이벤트 구독',
  cloud: '닷츠 클라우드 실행',
  pending: '대기 중인 연결 요청',
};
const secEventNames = {
  login: '로그인',
  logout: '로그아웃',
  logout_all: '모든 기기 로그아웃',
  passkey_add: '패스키 추가',
  passkey_delete: '패스키 삭제',
  stepup: '본인 확인(지문/PIN)',
  key_issue: 'MCP 키 발급',
  connection_off: '연결 하나 끊기',
  rest_key_issue: 'REST 조회 키 발급',
  pair_request: '연결 요청',
  pair_approve: 'PC 연결 승인',
  oauth_consent: '앱 연결 동의',
  invite_create: '브라우저 로그인 코드 발급',
  browser_link: '비서 브라우저 연결',
  lockdown: '모든 연결 끊기',
  session_revoke: '로그인 세션 끊기',
  device_new: '새 PC 보고',
  device_command: 'PC 원격 명령',
  device_delete: 'PC 목록에서 삭제',
  device_revoke: 'PC 연결 해제로 키 폐기',
};
// PC 원격 명령(device_command)의 type. 예: 'PC 원격 명령 · 연결 해제 · 듀엣·닷츠 · DESKTOP-1 (PC가 밝힌 이름)'
const secCommandNames = { pause: '일시 중지', resume: '다시 시작', check_now: '지금 확인', disconnect: '연결 해제' };
// 배지 문구: 최근 7일 새 연결(서버 securityalerts의 connections)
const secAlertNames = {
  pair_approve: '새 PC 승인됨',
  oauth_consent: '새 앱 연결 동의',
  key_issue: 'MCP 키 발급됨',
  rest_key_issue: 'REST 키 발급됨',
  browser_link: '새 비서 브라우저 연결',
  passkey_add: '새 패스키 추가됨',
  invite_create: '브라우저 코드 발급됨',
};
const secOAuthDays = 90;
const secEsc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const secIcon = (k) => (typeof icon === 'function' ? icon(k) : '');
function secCountry(code) {
  if (!code) return '';
  try {
    return new Intl.DisplayNames(['ko'], { type: 'region' }).of(code) || code;
  } catch {
    return code;
  }
}
const secFormat = (t, opts) =>
  new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hourCycle: 'h23', ...opts }).format(new Date(t * 1000));
// 예: 12. 18. 03:12
function secTime(t) {
  if (!t) return '—';
  return secFormat(t, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}
// 배지용: 오늘이면 03:12, 아니면 12. 17. 03:12
function secClock(t, nowSec) {
  const day = (x) => secFormat(x, { year: 'numeric', month: 'numeric', day: 'numeric' });
  return day(t) === day(nowSec) ? secFormat(t, { hour: '2-digit', minute: '2-digit' }) : secTime(t);
}

// 역할별 연결 목록: /api/connections(agents) + 자동 실행 개요(REST 키·듀엣 트리거·닷츠 구독·클라우드)
function secConnectionRows(agents, overview) {
  const rows = [];
  // off: 이 연결만 끊는 서버 경로 · since: 승인 시각(하루 안이면 '새 연결' 표시) · host: 돌아갈 곳
  const push = (role, kind, last, expires, detail = '', extra = {}) =>
    rows.push({ role, kind, last: last || null, expires: expires || null, detail, ...extra });
  const oauth = (role, kind, o, off) => {
    if (o?.authorized_at)
      push(role, kind, o.last_tool_call || o.last_refresh, o.authorized_at + secOAuthDays * 86400, o.app || '', {
        off, since: o.authorized_at, host: o.host || '', idle: !o.last_tool_call,
      });
  };
  for (const a of Array.isArray(agents) ? agents : []) {
    if (!secRoles.includes(a?.role)) continue;
    if (a.connected) push(a.role, 'browser', a.last_seen, a.browser_expires, '', { off: 'browseroff' });
    if (a.pair?.until) push(a.role, 'pending', null, a.pair.until, '브라우저 연결 확인 대기');
    if (a.mcp_issued) push(a.role, 'mcp', a.mcp_seen, a.mcp_expires, '', { off: 'keyoff' });
    if (a.app) oauth(a.role, 'app', { ...a.app, app: a.app.app || '앱' }, 'connectoff');
    if (a.oauth) oauth(a.role, 'oauth', a.oauth, 'oauthoff');
    if (a.muse_oauth_work) oauth(a.role, 'muse_work', a.muse_oauth_work, 'museworkoff');
    if (a.muse_oauth_trial) oauth(a.role, 'muse_trial', a.muse_oauth_trial, 'museoauthoff');
  }
  for (const r of Array.isArray(overview?.rest) ? overview.rest : []) {
    if (secRoles.includes(r?.role) && r.issued_at)
      push(r.role, 'rest', Math.max(r.last_poll || 0, r.last_test || 0) || null, r.expires_at);
  }
  if (overview?.preferred?.duet?.connected) push('duet', 'trigger', overview.preferred.duet.last_attempt, null);
  const events = overview?.preferred?.dots?.active || 0;
  if (events > 0) push('dots', 'events', overview.preferred.dots.last_accepted, null, events + '개');
  if (overview?.dots_cloud?.enabled) push('dots', 'cloud', overview.dots_cloud.last_run, null, overview.dots_cloud.model || '');
  return rows;
}
// 예: "피클 3개·듀엣 2개 연결을 끊었습니다."
function secLockdownMessage(out) {
  const parts = secRoles.filter((r) => out?.counts?.[r] > 0).map((r) => secRoleNames[r] + ' ' + out.counts[r] + '개');
  const pc = (out?.pc?.approved || 0) + (out?.pc?.waiting || 0);
  if (pc) parts.push('PC 연결 요청 ' + pc + '개');
  if (out?.devices > 0) parts.push('연결된 PC ' + out.devices + '대');
  return parts.length ? parts.join('·') + ' 연결을 끊었습니다.' : '끊을 연결이 없었습니다.';
}
// 배지: '확인함' 이후의 새 연결·새 국가 로그인만. 예: "새 PC 승인됨 · 03:12 · 미국"
function secBadge(alerts, ack, nowSec) {
  const seen = { at: Number(ack?.at) || 0, countries: Array.isArray(ack?.countries) ? ack.countries : [] };
  const items = (Array.isArray(alerts?.connections) ? alerts.connections : []).filter((c) => c && c.at > seen.at);
  const countries = (Array.isArray(alerts?.new_countries) ? alerts.new_countries : []).filter((c) => !seen.countries.includes(c));
  const total = items.length + countries.length;
  if (!total) return null;
  const top = items.sort((a, b) => b.at - a.at)[0];
  const text = top
    ? [secAlertNames[top.event] || '새 연결', secClock(top.at, nowSec), secCountry(top.country)].filter(Boolean).join(' · ')
    : '새 국가 로그인 · ' + secCountry(countries[0]);
  return {
    text: text + (total > 1 ? ' 외 ' + (total - 1) + '건' : ''),
    count: total,
    latest: Math.max(seen.at, ...items.map((c) => c.at)),
    countries: [...new Set([...seen.countries, ...countries])],
  };
}
function secLogDetail(d) {
  if (!d || typeof d !== 'object') return '';
  const out = [];
  if (d.type) out.push(secCommandNames[d.type] || d.type);
  if (d.role) out.push(secRoleNames[d.role] || d.role);
  if (Array.isArray(d.roles)) out.push(d.roles.map((r) => secRoleNames[r] || r).join('·'));
  if (d.kind && secKindNames[d.kind]) out.push(secKindNames[d.kind]);
  if (d.app) out.push(d.app);
  if (d.target) out.push('돌아갈 곳 ' + d.target);
  if (d.host) out.push(d.host + ' (PC가 밝힌 이름)');
  if (d.version) out.push('v' + d.version);
  if (d.device) out.push(d.device);
  if (d.via) out.push({ invite: '로그인 코드', pair: '연결 확인', passkey: '패스키' }[d.via] || d.via);
  if (typeof d.total === 'number') out.push(d.total + '개 끊음');
  if (typeof d.count === 'number') out.push(d.count + '곳');
  if (d.mcp === true) out.push('MCP 키 포함');
  if (d.all === true) out.push('이 기기 포함');
  if (d.sessions != null && typeof d.sessions === 'number') out.push('로그인 ' + d.sessions + '곳 종료');
  return out.join(' · ');
}

// 이 연결만 끊기: 한 번 더 눌러야 실행(패스키 삭제와 같은 방식)
const secOffPaths = ['browseroff', 'keyoff', 'connectoff', 'oauthoff', 'museworkoff', 'museoauthoff'];
function secConnectionsHtml(rows, nowSec = Math.floor(Date.now() / 1000)) {
  return secRoles
    .map((role) => {
      const mine = rows.filter((r) => r.role === role);
      const body = mine.length
        ? '<ul class="sec-list">' +
          mine
            .map(
              (r) =>
                '<li><div class="sec-line"><b>' + secEsc(secKindNames[r.kind] || r.kind) + '</b>' +
                (r.detail ? ' <small>' + secEsc(r.detail) + '</small>' : '') +
                (r.since && nowSec - r.since < 86400 ? ' <span class="sec-tag">새 연결</span>' : '') +
                (r.off && secOffPaths.includes(r.off)
                  ? '<button type="button" class="flat sec-off" data-sec="conn-off" data-path="' + secEsc(r.off) + '" data-role="' + secEsc(role) +
                    '" aria-label="' + secEsc(secRoleNames[role] + ' ' + (secKindNames[r.kind] || r.kind)) + ' 끊기">끊기</button>'
                  : '') + '</div>' +
                '<span class="sec-meta">' + (r.host ? '돌아갈 곳 ' + secEsc(r.host) + ' · ' : '') +
                (r.last ? '마지막 사용 ' + secEsc(secTime(r.last)) : r.idle ? '첫 호출 대기 · 앱에서 “이음 업무 확인해줘”라고 보내 보세요' : '마지막 사용 ' + secEsc(secTime(r.last))) +
                (r.expires ? ' · 만료 예정 ' + secEsc(secTime(r.expires)) : '') + '</span></li>',
            )
            .join('') +
          '</ul>'
        : '<p class="sec-empty">연결 없음</p>';
      return '<div class="sec-role"><h4><span class="sec-avatar ' + role + '">' + secIcon(role) + '</span>' + secEsc(secRoleNames[role]) + ' <small>' + mine.length + '개</small></h4>' + body + '</div>';
    })
    .join('');
}
function secSessionsHtml(view) {
  if (view.auth !== 'passkey')
    return '<p class="sec-empty">패스키 로그인(IEUM_AUTH=passkey)에서만 표시합니다. 지금 로그인 방식에서는 해당 서비스에서 로그아웃하세요.</p>';
  const list = view.sessions || [];
  return (
    '<ul class="sec-list">' +
    (list.length
      ? list
          .map(
            (s) =>
              '<li><b>' + secEsc(s.browser) + '</b>' + (s.country ? ' <small>' + secEsc(secCountry(s.country)) + '</small>' : '') +
              (s.current ? ' <span class="sec-tag">현재 기기</span>' : '') +
              '<span class="sec-meta">로그인 ' + secEsc(secTime(s.created)) + ' · 마지막 사용 ' + secEsc(secTime(s.last_used)) +
              ' · 만료 ' + secEsc(secTime(s.expires)) + '</span>' +
              (s.current
                ? ''
                : '<button type="button" class="light sec-row-action" data-sec="session-revoke" data-id="' + secEsc(s.id) + '">끊기</button>') +
              '</li>',
          )
          .join('')
      : '<li class="sec-empty">로그인 세션이 없습니다.</li>') +
    '</ul><div class="actions"><button type="button" class="light" data-action="owner-logoutall">모든 기기에서 로그아웃</button></div>'
  );
}
function secPasskeysHtml(view) {
  if (view.auth !== 'passkey') return '<p class="sec-empty">패스키 로그인에서만 표시합니다.</p>';
  const list = view.passkeys || [];
  const last = list.length <= 1;
  return (
    '<ul class="sec-list">' +
    list
      .map(
        (p) =>
          '<li><b>' + secEsc(p.label) + '</b><span class="sec-meta">등록 ' + secEsc(secTime(p.created)) +
          ' · 마지막 사용 ' + secEsc(secTime(p.last_used)) + '</span>' +
          '<button type="button" class="light sec-row-action" data-sec="passkey-delete" data-id="' + secEsc(p.id) + '"' +
          (last ? ' disabled title="마지막 1개는 지울 수 없습니다"' : '') + '>삭제</button></li>',
      )
      .join('') +
    '</ul>' +
    (last ? '<p class="sec-note">마지막 패스키 1개는 지울 수 없습니다. 예: 휴대폰을 먼저 추가한 뒤 PC 패스키 삭제</p>' : '') +
    '<p class="sec-note">삭제하면 그 패스키로 로그인한 기기도 끊깁니다. 예전 로그인은 위 로그인 세션에서 직접 끊으세요.</p>'
  );
}
// out: { sessions } from POST /api/passkeydelete
function secPasskeyDeletedMessage(out) {
  const n = Number(out?.sessions) || 0;
  return n > 0
    ? '패스키를 삭제하고 그 패스키로 로그인한 기기 ' + n + '곳을 끊었습니다.'
    : '패스키를 삭제했습니다. 모르는 기기라면 로그인 세션도 확인해 끊으세요.';
}
function secLogHtml(items) {
  if (!items?.length) return '<p class="sec-empty">기록이 없습니다.</p>';
  return (
    '<div class="sec-table-wrap"><table class="sec-table"><thead><tr><th>시각</th><th>내용</th><th>국가</th><th>브라우저</th><th>세부</th></tr></thead><tbody>' +
    items
      .map(
        (i) =>
          '<tr><td>' + secEsc(secTime(i.at)) + '</td><td>' + secEsc(secEventNames[i.event] || i.event) + '</td><td>' +
          secEsc(secCountry(i.country) || '—') + '</td><td>' + secEsc(i.device || '—') + '</td><td>' + secEsc(secLogDetail(i.detail)) + '</td></tr>',
      )
      .join('') +
    '</tbody></table></div>'
  );
}
// view: { rows, auth, sessions, passkeys, log, failed: [] }
function secPanelHtml(view) {
  return (
    '<div class="sec-panel">' +
    (view.failed?.length ? '<p class="sec-warn">일부 정보를 불러오지 못했습니다: ' + secEsc(view.failed.join(', ')) + '</p>' : '') +
    '<section><h3>' + secIcon('link') + '연결 한눈에 보기</h3><p class="sec-note">역할별 연결 종류·돌아갈 곳·마지막 사용·만료 예정입니다. 모르는 연결은 ‘끊기’를 두 번 눌러 그 연결만 끊으세요. 전부 의심되면 아래에서 모두 끊으세요.</p>' +
    '<div class="sec-roles">' + secConnectionsHtml(view.rows || []) + '</div></section>' +
    '<section class="sec-danger-zone"><h3>모든 에이전트 연결 끊기</h3><ul class="sec-bullets">' +
    '<li>끊는 것: 비서 브라우저·MCP 키·REST 조회 키·앱 연결·듀엣/뮤즈 OAuth·듀엣 트리거·닷츠 구독·닷츠 클라우드·PC 연결 도구 조회 키와 승인 대기 코드</li>' +
    '<li>남는 것: 업무·토론·파일·지침</li><li>예: 키가 유출된 것 같을 때, PC를 잃어버렸을 때</li></ul>' +
    '<button type="button" class="sec-danger" data-sec="lockdown">' + secIcon('lock') + '모든 에이전트 연결 끊기</button></section>' +
    '<section><h3>로그인 세션</h3>' + secSessionsHtml(view) + '</section>' +
    '<section><h3>패스키</h3>' + secPasskeysHtml(view) + '</section>' +
    '<section><details class="sec-log"><summary>보안 기록 (최근 ' + (view.log?.length || 0) + '건 · 90일 보관)</summary>' + secLogHtml(view.log) + '</details></section>' +
    '</div>'
  );
}
function secLockdownConfirmHtml(view) {
  const rows = view.rows || [];
  const lines = secRoles
    .map((role) => {
      const mine = rows.filter((r) => r.role === role);
      return '<li><b>' + secRoleNames[role] + '</b> ' + (mine.length ? secEsc(mine.map((r) => secKindNames[r.kind] || r.kind).join(', ')) : '연결 없음') + '</li>';
    })
    .join('');
  return (
    '<div class="sec-panel"><p>아래 연결을 한 번에 끊습니다. 되돌릴 수 없고, 다시 쓰려면 새로 연결해야 합니다.</p>' +
    '<ul class="sec-bullets">' + lines + '<li><b>PC 연결 도구 (선택 사항)</b> 조회 키·승인 대기 코드·연결된 PC 목록·대기 명령 → PC는 다음 확인 때 401로 멈춤 (실행 기록은 남음)</li></ul>' +
    '<p class="sec-note">업무·토론·파일·지침은 그대로입니다.</p>' +
    (view.auth === 'passkey'
      ? '<label class="sec-check"><input type="checkbox" id="sec-sessions"> 다른 기기 로그인도 끊기 <small>(이 기기는 유지)</small></label>'
      : '') +
    '<p class="sec-note">누르면 지문/PIN 확인 창이 뜹니다.</p>' +
    '<div class="actions"><button type="button" class="light" data-sec="open">취소</button>' +
    '<button type="button" class="sec-danger" data-sec="lockdown-run">모두 끊기</button></div></div>'
  );
}
function secLockdownResultHtml(out) {
  const kinds = (role) =>
    Object.entries(out.roles?.[role] || {})
      .filter(([, n]) => n > 0)
      .map(([k, n]) => (secKindNames[k] || k) + ' ' + n)
      .join(', ');
  return (
    '<div class="sec-panel"><p><b>' + secEsc(secLockdownMessage(out)) + '</b></p><ul class="sec-bullets">' +
    secRoles.map((r) => '<li><b>' + secRoleNames[r] + '</b> ' + secEsc(kinds(r) || '없음') + '</li>').join('') +
    (out.sessions != null ? '<li><b>다른 기기 로그인</b> ' + out.sessions + '곳 종료</li>' : '') +
    (out.devices ? '<li><b>연결된 PC 목록</b> ' + out.devices + '대 비움' + (out.device_commands ? ' · 대기 명령 ' + out.device_commands + '건 취소' : '') + '</li>' : '') +
    '</ul><p class="sec-note">' + secEsc(out.kept || '업무·토론·파일·지침은 그대로입니다.') + '</p>' +
    '<p class="sec-pc">' + secIcon('link') + 'PC 연결 도구에서 ‘다시 연결’을 누르세요(쓰던 경우만, 선택 사항). 조회 키가 폐기되어 PC는 다음 확인 때 401로 멈춥니다. 연결된 PC 목록·대기 명령도 지웠습니다(실행 기록은 남음).</p>' +
    (out.pc_command ? '<p class="sec-note">예: PowerShell에서 아래 한 줄 실행 → 마법사에서 다시 연결</p><div class="token">' + secEsc(out.pc_command) + '</div>' : '') +
    '<p class="sec-note">다른 비서도 협업 운영 &gt; 연결·자동 실행에서 다시 연결하세요. 예: 피클 브라우저 연결 시작, MCP 키 새로 발급</p>' +
    '<div class="actions"><button type="button" class="light" data-sec="open">보안 화면으로</button>' +
    '<button type="button" class="primary" data-action="close">닫기</button></div></div>'
  );
}

// ---- 화면 연결(브라우저에서만) ----
const secAckKey = 'ieum-security-ack';
let secAlerts = null,
  secAlertsAt = 0,
  secAlertsBusy = false,
  secView = null,
  secHashOpened = false;
function secAck() {
  try {
    return JSON.parse(localStorage.getItem(secAckKey)) || { at: 0, countries: [] };
  } catch {
    return { at: 0, countries: [] };
  }
}
function secPaintBadge() {
  const b = document.getElementById('security-badge');
  if (!b) return;
  const info = secAlerts && secBadge(secAlerts, secAck(), Math.floor(Date.now() / 1000));
  const html = info
    ? '<button type="button" class="sec-badge-open" data-sec="open" title="' + secEsc(info.text) + ' · 눌러서 보안 화면 열기">' + secEsc(info.text) + '</button>' +
      '<button type="button" class="sec-badge-ack" data-sec="ack">확인함</button>'
    : '';
  if (b.innerHTML !== html) b.innerHTML = html;
  b.hidden = !info;
}
async function secRefreshAlerts(force) {
  if (secAlertsBusy || (!force && secAlerts && Date.now() - secAlertsAt < 300000)) return secPaintBadge();
  secAlertsBusy = true;
  try {
    const data = await api('securityalerts', {});
    if (data) {
      secAlerts = data;
      secAlertsAt = Date.now();
    }
  } catch {
    // 배지는 보조 기능: 실패해도 화면은 그대로 둔다.
  } finally {
    secAlertsBusy = false;
  }
  secPaintBadge();
}
function secMount() {
  if ((typeof DEMO !== 'undefined' && DEMO) || typeof isOwner !== 'function' || !isOwner()) return;
  // 협업 운영 머리줄에는 넣지 않는다. 비서 세부 설정 맨 아래 '전체 연결·모두 끊기 → 보안'과 상단 '보안' 버튼으로 연다.
  const badge = document.getElementById('security-badge');
  if (!badge || badge.dataset.sec === 'on') return;
  badge.dataset.sec = 'on';
  badge.insertAdjacentHTML('afterend', '<button type="button" class="flat sec-open" data-sec="open" title="연결 확인·모두 끊기·로그인 기록">' + secIcon('lock') + '보안</button>');
  secRefreshAlerts(false);
  if (!secHashOpened && location.hash === '#security') {
    secHashOpened = true;
    secOpen().catch((e) => error(e.message));
  }
}
async function secOpen() {
  if (typeof isOwner === 'function' && !isOwner()) return;
  dialog('보안', '<div id="sec-panel" class="sec-panel" aria-busy="true"><p>보안 상태를 불러오는 중…</p></div>');
  const parts = ['연결', '자동 실행', '로그인 세션', '패스키', '보안 기록'];
  const got = await Promise.allSettled([
    api('connections', {}),
    api('automation', { action: 'overview' }),
    api('sessions', {}),
    api('passkeys', {}),
    api('securitylog', {}),
  ]);
  const panel = document.getElementById('sec-panel');
  if (!modal.open || !panel) return;
  const value = (i) => (got[i].status === 'fulfilled' ? got[i].value : null);
  secView = {
    rows: secConnectionRows(value(0)?.agents, value(1)),
    auth: value(2)?.auth || (typeof state !== 'undefined' ? state?.auth : null),
    sessions: value(2)?.sessions || [],
    passkeys: value(3)?.passkeys || [],
    log: value(4)?.items || [],
    failed: parts.filter((_, i) => got[i].status !== 'fulfilled' || !got[i].value),
  };
  panel.outerHTML = secPanelHtml(secView);
  secRefreshAlerts(true);
}
async function secClick(b) {
  const what = b.dataset.sec;
  if (what === 'open') return secOpen();
  if (what === 'ack') {
    const info = secAlerts && secBadge(secAlerts, secAck(), Math.floor(Date.now() / 1000));
    try {
      localStorage.setItem(secAckKey, JSON.stringify({ at: info?.latest || Math.floor(Date.now() / 1000), countries: info?.countries || [] }));
    } catch {
      secAlerts = null;
    }
    return secPaintBadge();
  }
  if (what === 'lockdown') {
    if (!secView) await secOpen();
    return dialog('모든 에이전트 연결 끊기', secLockdownConfirmHtml(secView || { rows: [] }));
  }
  if (what === 'lockdown-run') {
    const sessions = !!document.getElementById('sec-sessions')?.checked;
    const out = await api('lockdown', { sessions });
    if (!out) return;
    secView = null;
    toast(secLockdownMessage(out));
    dialog('연결을 끊었습니다', secLockdownResultHtml(out));
    secAlertsAt = 0;
    if (typeof load === 'function') load().catch(() => {});
    return;
  }
  if (what === 'conn-off') {
    if (!secOffPaths.includes(b.dataset.path) || !secRoles.includes(b.dataset.role)) return;
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      b.textContent = '한 번 더 누르면 끊기';
      return;
    }
    const out = await api(b.dataset.path, { role: b.dataset.role });
    if (!out) return;
    toast(secRoleNames[b.dataset.role] + ' 연결을 끊었습니다. 업무·파일은 그대로입니다.');
    if (typeof load === 'function') load().catch(() => {});
    return secOpen();
  }
  if (what === 'session-revoke') {
    await api('sessionrevoke', { id: b.dataset.id });
    toast('로그인 세션을 끊었습니다.');
    return secOpen();
  }
  if (what === 'passkey-delete') {
    // 실수 방지: 한 번 더 눌러야 삭제
    if (b.dataset.confirm !== '1') {
      b.dataset.confirm = '1';
      b.textContent = '한 번 더 누르면 삭제';
      return;
    }
    const out = await api('passkeydelete', { id: b.dataset.id });
    if (!out) return;
    toast(secPasskeyDeletedMessage(out));
    return secOpen();
  }
}
// 이 파일은 app.js보다 앞에 묶이므로(scripts/build.mjs) 시작 시점에는 app.js의 값을 건드리지 않고,
// 문서 준비가 끝난 뒤(defer 스크립트 실행 후) 연결한다.
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', async (e) => {
    const b = e?.target?.closest?.('[data-sec]');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.disabled = true;
    try {
      await secClick(b);
    } catch (err) {
      error(err.message);
    } finally {
      b.disabled = false;
    }
  });
  document.addEventListener('DOMContentLoaded', () => {
    const rootNode = document.getElementById?.('root');
    if (!rootNode || typeof MutationObserver === 'undefined') return;
    new MutationObserver(secMount).observe(rootNode, { childList: true });
    secMount();
  });
}
