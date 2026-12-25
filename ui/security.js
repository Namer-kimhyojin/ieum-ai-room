// 보안 화면: 연결된 비서 · 모든 비서 연결 끊기 · 로그인한 기기 · 패스키 · 보안 기록 · 새 연결 알림 배지.
// 협업 운영 → 보안 탭(/room#operations-security, 옛 주소 /room#security)에 그립니다. 상단 알림 배지도 이 탭으로 옵니다. 서버 호출은 모두 app.js의 api()를 거치므로
// 본인 확인(지문/PIN)이 필요한 작업(모두 끊기·세션 끊기·패스키 삭제)은 확인 창이 자동으로 뜹니다.
// 버튼은 data-sec 속성만 쓰고 app.js의 data-action 처리와 섞지 않습니다(모든 기기 로그아웃만 app.js 처리 재사용).
const secRoles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const secRoleNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const secKindNames = {
  browser: '비서 브라우저',
  mcp: '연결 키',
  rest: '조회 키(앱에 넣은 키)',
  rest_pc: '조회 키(PC 연결 도구)',
  app: '앱 연결(앱에서 승인)',
  oauth: 'Claude 연결(앱에서 승인)',
  muse_work: '뮤즈 업무 연결(앱에서 승인)',
  muse_trial: '뮤즈 상태 연결(앱에서 승인)',
  trigger: '듀엣 바로 부르기',
  events: '닷츠 새 일 알림',
  cloud: '닷츠 클라우드 실행',
  pending: '승인을 기다리는 연결',
};
const secEventNames = {
  login: '로그인',
  logout: '로그아웃',
  logout_all: '모든 기기에서 로그아웃',
  passkey_add: '패스키 추가',
  passkey_delete: '패스키 삭제',
  passkey_rename: '패스키 이름 변경',
  stepup: '본인 확인(지문/PIN)',
  key_issue: '연결 키 만들기',
  connection_off: '연결 하나 끊기',
  rest_key_issue: '조회 키 만들기',
  pair_request: '연결 요청',
  pair_approve: 'PC 연결 승인',
  oauth_consent: '앱 연결 승인',
  invite_create: '브라우저 로그인 코드 만들기',
  browser_link: '비서 브라우저 연결',
  lockdown: '모든 비서 연결 끊기',
  session_revoke: '로그인한 기기 끊기',
  device_new: '새 PC가 연결됨',
  device_command: 'PC에 보낸 명령',
  device_delete: 'PC 목록에서 삭제',
  device_revoke: 'PC 연결을 풀어 키를 없앰',
  role_on: '비서 켜기',
  role_off: '비서 끄기',
  room_pause: '협업실 일시정지',
  room_resume: '협업실 다시 시작',
  social_on: '게시 계정 연결',
  social_off: '게시 계정 연결 해제',
  content_auto_on: '승인 없이 올리기 켜기',
  content_auto_off: '승인 없이 올리기 끄기',
};
// PC 원격 명령(device_command)의 type. 예: 'PC에 보낸 명령 · 연결 해제 · 듀엣·닷츠 · DESKTOP-1 (PC가 밝힌 이름)'
const secCommandNames = { pause: '일시 중지', resume: '다시 시작', check_now: '지금 확인', disconnect: '연결 해제' };
// 배지 문구: 최근 7일 새 연결(서버 securityalerts의 connections)
const secAlertNames = {
  pair_approve: '새 PC를 연결했어요',
  oauth_consent: '새 앱을 연결했어요',
  key_issue: '새 연결 키를 만들었어요',
  rest_key_issue: '새 조회 키를 만들었어요',
  browser_link: '비서 브라우저를 연결했어요',
  passkey_add: '새 패스키를 추가했어요',
  invite_create: '브라우저 로그인 코드를 만들었어요',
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
// 배지용: 오늘이면 '오후 9:52', 아니면 '12월 17일 오후 9:52'
function secClock(t, nowSec) {
  const day = (x) => secFormat(x, { month: 'long', day: 'numeric' });
  const at = secFormat(t, { hourCycle: 'h12', hour: 'numeric', minute: '2-digit' });
  return day(t) === day(nowSec) ? at : day(t) + ' ' + at;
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
    if (!secRoles.includes(r?.role)) continue;
    const used = (x) => Math.max(x.last_poll || 0, x.last_test || 0) || null;
    if (r.app) push(r.role, 'rest', used(r.app), r.app.expires_at);
    // 위쪽 값의 만료는 PC 키의 것이고, 조회 기록은 두 키를 합친 것이다.
    if (r.revision && r.revision !== r.app?.revision) push(r.role, 'rest_pc', used(r), r.expires_at);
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
// 배지: '확인함' 이후의 새 연결·새 국가 로그인만. 예: "새 PC를 연결했어요 · 오전 3:12 · 미국"
function secBadge(alerts, ack, nowSec) {
  const seen = { at: Number(ack?.at) || 0, countries: Array.isArray(ack?.countries) ? ack.countries : [] };
  const items = (Array.isArray(alerts?.connections) ? alerts.connections : []).filter((c) => c && c.at > seen.at);
  const countries = (Array.isArray(alerts?.new_countries) ? alerts.new_countries : []).filter((c) => !seen.countries.includes(c));
  const total = items.length + countries.length;
  if (!total) return null;
  const top = items.sort((a, b) => b.at - a.at)[0];
  const text = top
    ? [secAlertNames[top.event] || '새로 연결했어요', secClock(top.at, nowSec), secCountry(top.country)].filter(Boolean).join(' · ')
    : '새 나라에서 로그인했어요 · ' + secCountry(countries[0]);
  return {
    text: text + (total > 1 ? ' · 그 밖에 ' + (total - 1) + '건' : ''),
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
  if (typeof d.from === 'string' && typeof d.to === 'string') out.push(d.from + ' → ' + d.to);
  if (d.via) out.push({ invite: '로그인 코드', pair: '연결 확인', passkey: '패스키', signed_in: '로그인한 기기에서 추가', setup_code: '설정 코드' }[d.via] || d.via);
  if (d.reset === true) out.push('다른 패스키 ' + (Number(d.removed) || 0) + '개 지움');
  if (typeof d.total === 'number') out.push(d.total + '개 끊음');
  if (typeof d.count === 'number') out.push(d.count + '곳');
  if (d.mcp === true) out.push('연결 키 포함');
  if (d.all === true) out.push('이 기기 포함');
  if ('until' in d) out.push(d.until ? secTime(d.until) + '에 다시 시작' : '직접 다시 시작할 때까지');
  if (typeof d.minutes === 'number') out.push((d.auto ? '정한 시각에 자동 · ' : '') + (d.minutes < 60 ? d.minutes + '분' : Math.round(d.minutes / 6) / 10 + '시간') + ' 멈춤');
  if (d.sessions != null && typeof d.sessions === 'number') out.push('로그인 ' + d.sessions + '곳 종료');
  return out.join(' · ');
}

// ---- 화면 조각 ----
// 상대 시각: 훑어보기용. 정확한 시각은 title에 둔다. 예: 8분 전 · 3시간 전 · 2일 전 · 11. 2. 09:10
function secAgo(t, nowSec) {
  const s = nowSec - t;
  if (s < 60) return '방금';
  if (s < 3600) return Math.floor(s / 60) + '분 전';
  if (s < 86400) return Math.floor(s / 3600) + '시간 전';
  if (s < 30 * 86400) return Math.floor(s / 86400) + '일 전';
  return secTime(t);
}
// 만료: 넉넉하면 날짜, 7일 안이면 남은 시간을 강조한다. 예: 2월 19일 · 3일 남음
function secUntil(t, nowSec) {
  const s = t - nowSec;
  if (s <= 0) return { text: '만료됨', soon: true };
  if (s < 3600) return { text: Math.ceil(s / 60) + '분 남음', soon: true };
  if (s < 86400) return { text: Math.floor(s / 3600) + '시간 남음', soon: true };
  if (s < 7 * 86400) return { text: Math.floor(s / 86400) + '일 남음', soon: true };
  return { text: secFormat(t, { month: 'long', day: 'numeric' }), soon: false };
}
// '조회 키(PC 연결 도구)' → ['조회 키', 'PC 연결 도구']
function secKindParts(kind) {
  const name = secKindNames[kind] || String(kind ?? ''), m = name.match(/^(.*?)\((.*)\)$/);
  return m ? [m[1], m[2]] : [name, ''];
}
const secAvatar = (role) => '<span class="sec-avatar ' + role + '">' + secIcon(role) + '</span>';
const secPlainAvatar = (key) => '<span class="sec-avatar owner">' + secIcon(key) + '</span>';
// 이 화면에서만 쓰는 아이콘(app.js의 icon()과 같은 굵기)
const secGlyphs = {
  pc: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8.5 20h7M12 16v4"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 8-8m-3 3 3 3"/>',
};
const secGlyph = (k) =>
  '<span class="sec-glyph"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' +
  secGlyphs[k] + '</svg></span>';
const secDevice = (name) => (/iPhone|iPad|Android|휴대폰/i.test(name || '') ? 'phone' : 'pc');
// 모든 목록이 같은 칸을 쓴다: 이름 · 마지막 사용 · 만료(또는 등록) · 버튼. 휴대폰에서는 칸 이름(sec-k)이 보인다.
const secCell = (cls, label, text, title = '') =>
  '<span class="' + cls + '"' + (title ? ' title="' + secEsc(title) + '"' : '') + '><i class="sec-k">' + label + '</i> ' + secEsc(text) + '</span>';
const secHead = (first, last) =>
  '<div class="sec-cols" aria-hidden="true"><span>' + first + '</span><span>마지막 사용</span><span>' + last + '</span></div>';
const secUsedCell = (t, nowSec, none = '기록 없음') =>
  secCell(t ? 'sec-used' : 'sec-used never', '마지막 사용', t ? secAgo(t, nowSec) : none, t ? secTime(t) : '');
function secUntilCell(t, nowSec) {
  if (!t) return secCell('sec-until', '만료', '—');
  const u = secUntil(t, nowSec);
  return secCell(u.soon ? 'sec-until soon' : 'sec-until', '만료', u.text, secTime(t));
}

// 이 연결만 끊기: 한 번 더 눌러야 실행(패스키 삭제와 같은 방식)
const secOffPaths = ['browseroff', 'keyoff', 'connectoff', 'oauthoff', 'museworkoff', 'museoauthoff'];
function secConnectionHtml(r, nowSec) {
  const [name, note] = secKindParts(r.kind);
  const small = [note, r.detail].filter(Boolean).join(' · ');
  const sub = [r.host ? '돌아갈 곳 ' + r.host : '', !r.last && r.idle ? '앱에서 “이음 업무 확인해줘”라고 보내 보세요' : ''].filter(Boolean).join(' · ');
  return (
    '<li><div class="sec-name"><b>' + secEsc(name) + '</b>' +
    (small ? '<small>' + secEsc(small) + '</small>' : '') +
    (r.since && nowSec - r.since < 86400 ? '<span class="sec-tag">새 연결</span>' : '') +
    (sub ? '<span class="sec-sub">' + secEsc(sub) + '</span>' : '') + '</div>' +
    secUsedCell(r.last, nowSec, r.idle ? '아직 쓴 적 없음' : '기록 없음') +
    secUntilCell(r.expires, nowSec) +
    (r.off && secOffPaths.includes(r.off)
      ? '<button type="button" class="sec-off" data-sec="conn-off" data-path="' + secEsc(r.off) + '" data-role="' + secEsc(r.role) +
        '" aria-label="' + secEsc(secRoleNames[r.role] + ' ' + (secKindNames[r.kind] || r.kind)) + ' 끊기">끊기</button>'
      : '') +
    '</li>'
  );
}
function secConnectionsHtml(rows, nowSec = Math.floor(Date.now() / 1000)) {
  const of = (role) => rows.filter((r) => r.role === role);
  const on = secRoles.filter((role) => of(role).length), off = secRoles.filter((role) => !of(role).length);
  const soon = rows.filter((r) => r.expires && secUntil(r.expires, nowSec).soon).length;
  const list = on
    .map(
      (role) =>
        '<section class="sec-role"><h3>' + secAvatar(role) + '<span>' + secEsc(secRoleNames[role]) + ' <small>' + of(role).length + '개</small></span></h3>' +
        '<ul class="sec-list">' + of(role).map((r) => secConnectionHtml(r, nowSec)).join('') + '</ul></section>',
    )
    .join('');
  return (
    '<p class="sec-lead">' + (on.length ? '비서 ' + on.length + '명이 연결 ' + rows.length + '개를 쓰고 있습니다' + (soon ? ' · <b class="soon">곧 끝나는 연결 ' + soon + '개</b>' : '') : '아직 연결된 비서가 없습니다') + '</p>' +
    (on.length ? '<p class="sec-note">모르는 연결이 있으면 ‘끊기’를 두 번 누르세요. 그 연결만 끊깁니다.</p>' + secHead('연결', '만료') + '<div class="sec-roles">' + list + '</div>' : '') +
    (off.length ? '<p class="sec-none"><b>연결이 없는 비서</b>' + off.map((role) => '<span>' + secAvatar(role) + secEsc(secRoleNames[role]) + '</span>').join('') + '</p>' : '') +
    (rows.some((r) => !secOffPaths.includes(r.off)) ? '<p class="sec-note">‘끊기’가 없는 연결은 맨 아래 ‘모든 비서 연결 끊기’로 함께 끊습니다.</p>' : '')
  );
}
function secSessionsHtml(view, nowSec = Math.floor(Date.now() / 1000)) {
  if (view.auth !== 'passkey')
    return '<p class="sec-empty">' + (typeof personalSite !== 'undefined' && personalSite
      ? '이 협업실은 ChatGPT 계정으로 로그인합니다. 로그아웃은 ChatGPT에서 하세요.'
      : '이 협업실은 다른 서비스의 계정으로 로그인합니다. 로그아웃은 로그인한 서비스에서 하세요.') + '</p>';
  const list = view.sessions || [];
  if (!list.length) return '<p class="sec-empty">로그인한 기기가 없습니다.</p>';
  return (
    secHead('기기', '만료') + '<ul class="sec-list sec-flat">' +
    list
      .map(
        (s) =>
          '<li>' + secGlyph(secDevice(s.browser)) + '<div class="sec-name"><b>' + secEsc(s.browser) + '</b>' +
          (s.current ? '<span class="sec-tag">이 기기</span>' : '') +
          '<span class="sec-sub">' + secEsc([secCountry(s.country), secTime(s.created) + ' 로그인'].filter(Boolean).join(' · ')) + '</span></div>' +
          secUsedCell(s.last_used, nowSec) + secUntilCell(s.expires, nowSec) +
          (s.current
            ? ''
            : '<button type="button" class="sec-off" data-sec="session-revoke" data-id="' + secEsc(s.id) + '" aria-label="' + secEsc(s.browser) + ' 로그인 끊기">끊기</button>') +
          '</li>',
      )
      .join('') +
    '</ul>'
  );
}
const secOnPhone = () =>
  typeof navigator !== 'undefined' && (navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || ''));
// 로그인한 채로 새 기기 추가(설정 코드 없이). 휴대폰에서 열면 QR 단추는 숨긴다.
function secPasskeyAddHtml(onPhone) {
  return (
    '<div class="sec-add"><b>새 기기 추가</b>' +
    '<p class="sec-note">설정 코드 없이 바로 추가합니다. 예: ‘휴대폰 추가 (QR)’ → PC 화면의 QR을 휴대폰 카메라로 찍기 → 휴대폰 지문/PIN</p>' +
    '<div class="sec-add-actions">' +
    (onPhone ? '' : '<button type="button" class="primary" data-sec="passkey-add" data-phone="1">' + secIcon('plus') + '휴대폰 추가 (QR)</button>') +
    '<button type="button" class="light" data-sec="passkey-add">이 기기 추가</button></div></div>'
  );
}
function secPasskeysHtml(view, nowSec = Math.floor(Date.now() / 1000), onPhone = secOnPhone()) {
  if (view.auth !== 'passkey') return '<p class="sec-empty">이 협업실은 패스키를 쓰지 않습니다.</p>';
  const list = view.passkeys || [];
  const last = list.length <= 1;
  return (
    secHead('이름', '등록') + '<ul class="sec-list sec-flat">' +
    list
      .map(
        (p) =>
          '<li>' + secGlyph('key') + '<div class="sec-name" data-name="' + secEsc(p.id) + '"><b>' + secEsc(p.label) + '</b>' +
          (p.current ? ' <span class="sec-tag">이 기기</span>' : '') +
          '<button type="button" class="sec-link" data-sec="passkey-rename" data-id="' + secEsc(p.id) + '" data-label="' + secEsc(p.label) + '" aria-label="' + secEsc(p.label) + ' 이름 바꾸기">이름 바꾸기</button></div>' +
          secUsedCell(p.last_used, nowSec) +
          secCell('sec-until', '등록', p.created ? secFormat(p.created, { month: 'long', day: 'numeric' }) : '—', secTime(p.created)) +
          '<button type="button" class="sec-off" data-sec="passkey-delete" data-id="' + secEsc(p.id) + '"' +
          (last ? ' disabled title="마지막 1개는 지울 수 없습니다"' : '') + ' aria-label="' + secEsc(p.label) + ' 패스키 삭제">삭제</button></li>',
      )
      .join('') +
    '</ul>' +
    '<p class="sec-note">' + (last ? '마지막 패스키 1개는 지울 수 없습니다. 예: 휴대폰을 먼저 추가한 뒤 PC 패스키 삭제<br>' : '') +
    '삭제하면 그 패스키로 로그인한 기기도 끊깁니다. 예전에 로그인한 기기는 위 목록에서 직접 끊으세요.</p>' +
    secPasskeyAddHtml(onPhone)
  );
}
// 이름 바꾸기 입력칸. 예: '휴대폰 (QR로 등록)' → '내 갤럭시'. '이름 없는 패스키'는 빈칸으로 시작한다.
function secPasskeyRenameHtml(p) {
  const now = p.label === '이름 없는 패스키' ? '' : p.label || '';
  return '<span class="sec-rename"><input type="text" class="sec-rename-input" data-id="' + secEsc(p.id) + '" maxlength="30" value="' + secEsc(now) +
    '" aria-label="패스키 이름" placeholder="예: 내 갤럭시" autocomplete="off">' +
    '<button type="button" class="primary" data-sec="passkey-rename-save" data-id="' + secEsc(p.id) + '">저장</button>' +
    '<button type="button" class="light" data-sec="passkey-rename-cancel">취소</button></span>';
}
// 추가 뒤 안내. 휴대폰은 거기서 로그인하는 법까지 알려 준다.
function secPasskeyAddedMessage(out, phone, origin) {
  return phone
    ? '휴대폰을 추가했습니다. 휴대폰에서 ' + origin + '/room 을 열고 ‘패스키로 로그인’을 누르세요. 이름은 목록의 ‘이름 바꾸기’로 바꿀 수 있습니다.'
    : out.label + ' 패스키를 추가했습니다. 이름은 목록의 ‘이름 바꾸기’로 바꿀 수 있습니다.';
}
// out: { sessions } from POST /api/passkeydelete
function secPasskeyDeletedMessage(out) {
  const n = Number(out?.sessions) || 0;
  return n > 0
    ? '패스키를 삭제하고 그 패스키로 로그인한 기기 ' + n + '곳을 끊었습니다.'
    : '패스키를 삭제했습니다. 모르는 기기라면 로그인한 기기도 확인해 끊으세요.';
}
// 날짜별로 묶는다. 늘 있는 일(로그인·본인 확인)은 흐리게, 연결이 바뀐 일은 진하게.
const secRoutine = ['login', 'logout', 'stepup'];
function secLogHtml(items) {
  if (!items?.length) return '<p class="sec-empty">기록이 없습니다.</p>';
  const days = [];
  for (const i of items) {
    const day = secFormat(i.at, { month: 'long', day: 'numeric', weekday: 'short' });
    if (days[days.length - 1]?.day !== day) days.push({ day, items: [] });
    days[days.length - 1].items.push(i);
  }
  return days
    .map(
      (d) =>
        '<div class="sec-day"><h2>' + secEsc(d.day) + '</h2><ol class="sec-log">' +
        d.items
          .map((i) => {
            const detail = secLogDetail(i.detail);
            return (
              '<li' + (secRoutine.includes(i.event) ? ' class="routine"' : '') + '><time>' + secEsc(secFormat(i.at, { hour: '2-digit', minute: '2-digit' })) + '</time>' +
              '<div class="sec-name"><b>' + secEsc(secEventNames[i.event] || i.event) + '</b>' + (detail ? '<span class="sec-sub">' + secEsc(detail) + '</span>' : '') + '</div>' +
              '<span class="sec-where">' + secEsc([secCountry(i.country), i.device].filter(Boolean).join(' · ')) + '</span></li>'
            );
          })
          .join('') +
        '</ol></div>',
    )
    .join('');
}
const secTabs = { links: '연결된 비서', login: '내 로그인', log: '보안 기록' };
// view: { rows, auth, sessions, passkeys, log, failed: [] } · tab: 열어 둘 탭
function secPanelHtml(view, tab = 'links') {
  const rows = view.rows || [], open = secTabs[tab] ? tab : 'links';
  const counts = { links: rows.length, login: view.auth === 'passkey' ? (view.sessions || []).length : 0 };
  const pane = (key, html) =>
    '<div class="sec-pane" role="tabpanel" id="sec-pane-' + key + '" aria-labelledby="sec-tab-' + key + '"' + (key === open ? '' : ' hidden') + '>' + html + '</div>';
  return (
    '<div id="sec-panel" class="sec-panel sec-main"><div class="sec-tabs" role="tablist" aria-label="보안에서 볼 것">' +
    Object.entries(secTabs)
      .map(
        ([key, name]) =>
          '<button type="button" role="tab" id="sec-tab-' + key + '" data-sec="tab" data-tab="' + key + '" aria-controls="sec-pane-' + key + '" aria-selected="' + (key === open) + '"' +
          (key === open ? '' : ' tabindex="-1"') + '>' + name + (counts[key] ? '<small>' + counts[key] + '</small>' : '') + '</button>',
      )
      .join('') +
    '</div><div class="sec-body">' +
    (view.failed?.length ? '<p class="band is-warn sec-warn">일부 정보를 불러오지 못했습니다: ' + secEsc(view.failed.join(', ')) + '</p>' : '') +
    pane('links', '<section>' + secConnectionsHtml(rows) + '</section>') +
    pane(
      'login',
      '<section><div class="sec-title"><h2 class="section-title">로그인한 기기</h2>' +
        (view.auth === 'passkey' ? '<button type="button" class="light" data-action="owner-logoutall">모든 기기에서 로그아웃</button>' : '') +
        '</div>' + secSessionsHtml(view) + '</section><section><h2 class="section-title">패스키</h2><p class="sec-note">비밀번호 대신 지문이나 PIN으로 로그인하는 열쇠입니다.</p>' + secPasskeysHtml(view) + '</section>',
    ) +
    pane('log', '<section><p class="sec-note">최근 ' + (view.log?.length || 0) + '건입니다. 기록은 90일 동안 보관합니다.</p>' + secLogHtml(view.log) + '</section>') +
    '</div><section class="sec-danger-zone"><p><b>키가 새어 나간 것 같거나 PC를 잃어버렸나요?</b><span>모든 연결을 한 번에 끊습니다. 업무·토론·파일·지침은 그대로 남습니다.</span></p>' +
    '<button type="button" class="sec-danger" data-sec="lockdown">' + secIcon('lock') + '모든 비서 연결 끊기</button></section>' +
    '</div>'
  );
}
// 불러오는 동안 같은 뼈대를 보여 주어 화면이 튀지 않게 한다.
const secLoadingHtml = () =>
  '<div id="sec-panel" class="sec-panel sec-main" aria-busy="true"><div class="sec-tabs"></div><div class="sec-body"><p class="sec-note" role="status">연결과 로그인 기록을 읽고 있습니다</p><div class="sec-skeleton" aria-hidden="true">' +
  '<i></i>'.repeat(6) + '</div></div></div>';
function secLockdownConfirmHtml(view) {
  const rows = view.rows || [];
  const lines = secRoles
    .map((role) => {
      const mine = rows.filter((r) => r.role === role);
      return '<li' + (mine.length ? '' : ' class="none"') + '>' + secAvatar(role) + '<b>' + secRoleNames[role] + '</b> ' +
        (mine.length ? secEsc(mine.map((r) => secKindNames[r.kind] || r.kind).join(', ')) : '연결 없음') + '</li>';
    })
    .join('');
  return (
    '<div class="sec-panel"><p class="sec-lead">아래 연결을 한 번에 끊습니다. 되돌릴 수 없고, 다시 쓰려면 새로 연결해야 합니다.</p>' +
    '<ul class="sec-sum">' + lines + '<li>' + secPlainAvatar('link') + '<b>PC 연결 도구</b> 조회 키·승인을 기다리는 코드·연결된 PC 목록·기다리던 명령 → PC는 다음 확인 때 멈춤 (실행 기록은 남음)</li></ul>' +
    '<p class="sec-keep">' + secIcon('check') + '업무·토론·파일·지침은 그대로입니다.</p>' +
    (view.auth === 'passkey'
      ? '<label class="sec-check"><input type="checkbox" id="sec-sessions" checked><span>다른 기기 로그인도 끊기 <small>지금 쓰는 이 기기는 끊기지 않습니다</small></span></label>'
      : '') +
    '<div class="actions"><span class="sec-note">누르면 지문/PIN 확인 창이 뜹니다.</span><button type="button" class="light" data-sec="open">취소</button>' +
    '<button type="button" class="sec-danger" data-sec="lockdown-run">모두 끊기</button></div></div>'
  );
}
function secLockdownResultHtml(out) {
  const kinds = (role) =>
    Object.entries(out.roles?.[role] || {})
      .filter(([, n]) => n > 0)
      .map(([k, n]) => (secKindNames[k] || k) + ' ' + n)
      .join(', ');
  const plain = (key, name, text) => '<li>' + secPlainAvatar(key) + '<b>' + name + '</b> ' + text + '</li>';
  return (
    '<div class="sec-panel"><p class="sec-lead"><b>' + secEsc(secLockdownMessage(out)) + '</b></p><ul class="sec-sum">' +
    secRoles.map((r) => '<li' + (kinds(r) ? '' : ' class="none"') + '>' + secAvatar(r) + '<b>' + secRoleNames[r] + '</b> ' + secEsc(kinds(r) || '없음') + '</li>').join('') +
    (out.sessions != null ? plain('lock', '다른 기기 로그인', out.sessions + '곳 종료') : '') +
    (out.devices ? plain('link', '연결된 PC 목록', out.devices + '대 비움' + (out.device_commands ? ' · 기다리던 명령 ' + out.device_commands + '건 취소' : '')) : '') +
    '</ul><p class="sec-keep">' + secIcon('check') + secEsc(out.kept || '업무·토론·파일·지침은 그대로입니다.') + '</p>' +
    // 로그인을 끊어도 패스키는 남는다. 기기를 주운 사람이 잠금을 풀면 다시 들어올 수 있다
    (out.sessions != null ? '<p class="sec-note">기기를 잃어버렸다면 ‘내 로그인’ 탭에서 그 기기의 패스키도 삭제하세요.</p>' : '') +
    '<section><h3>다시 연결하려면</h3>' +
    '<p class="sec-note">PC 연결 도구에서 ‘다시 연결’을 누르세요(쓰던 경우만, 선택 사항). 조회 키를 없앴으므로 PC는 다음 확인 때 멈춥니다. 연결된 PC 목록과 기다리던 명령도 지웠습니다(실행 기록은 남음).</p>' +
    (out.pc_command ? '<p class="sec-note">예: PowerShell에서 아래 한 줄 실행 → 마법사에서 다시 연결</p><div class="token">' + secEsc(out.pc_command) + '</div>' : '') +
    '<p class="sec-note">다른 비서도 협업 운영 &gt; 비서 연결에서 다시 연결하세요. 예: 피클 브라우저 연결 시작, 연결 키 새로 만들기</p></section>' +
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
  secTab = 'links';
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
  const badge = document.getElementById('security-badge');
  if (!badge || badge.dataset.sec === 'on') return;
  badge.dataset.sec = 'on';
  secRefreshAlerts(false);
}
// 보안은 협업 운영의 한 탭이다. 어디서 눌러도 그 탭으로 옮겨 가고, 이미 보고 있으면 내용만 새로 읽는다.
const secHash = '#operations-security';
const secSectionHtml = () =>
  '<section class="ops-security" aria-label="보안">' + (secView ? secPanelHtml(secView, secTab) : secLoadingHtml()) + '</section>';
async function secOpen() {
  if (typeof isOwner === 'function' && !isOwner()) return;
  if (modal.open) modal.close();
  if (location.hash !== secHash) location.hash = secHash;
  else if (mode !== 'operations') switchBoard('operations');
  else return secLoad();
}
async function secLoad() {
  if (typeof isOwner === 'function' && !isOwner()) return;
  // 하나 끊은 뒤에도 보던 탭을 그대로 두고 내용만 바꾼다.
  document.getElementById('sec-panel')?.setAttribute('aria-busy', 'true');
  const parts = ['연결', '자동 실행', '로그인한 기기', '패스키', '보안 기록'];
  const got = await Promise.allSettled([
    api('connections', {}),
    api('automation', { action: 'overview' }),
    api('sessions', {}),
    api('passkeys', {}),
    api('securitylog', {}),
  ]);
  const panel = document.getElementById('sec-panel');
  if (!got.some((g) => g.value)) return panel?.removeAttribute('aria-busy');
  const value = (i) => (got[i].status === 'fulfilled' ? got[i].value : null);
  secView = {
    rows: secConnectionRows(value(0)?.agents, value(1)),
    auth: value(2)?.auth || (typeof state !== 'undefined' ? state?.auth : null),
    sessions: value(2)?.sessions || [],
    passkeys: value(3)?.passkeys || [],
    log: value(4)?.items || [],
    failed: parts.filter((_, i) => got[i].status !== 'fulfilled' || !got[i].value),
  };
  if (!panel) return;
  const focused = panel.contains(document.activeElement);
  panel.outerHTML = secPanelHtml(secView, secTab);
  if (focused) document.getElementById('sec-tab-' + secTab)?.focus({ preventScroll: true });
  secRefreshAlerts(true);
}
function secShowTab(key, focus) {
  if (!secTabs[key]) return;
  secTab = key;
  for (const t of document.querySelectorAll('#sec-panel [role="tab"]')) {
    const on = t.dataset.tab === key;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    document.getElementById('sec-pane-' + t.dataset.tab).hidden = !on;
    if (on && focus) t.focus();
  }
}
// 실수 방지: 첫 번째 누름은 버튼만 바꾸고, 6초 안에 한 번 더 눌러야 true. 지나면 원래대로 돌아간다.
function secArmed(b, text) {
  if (b.dataset.confirm === '1') return true;
  const label = b.textContent,
    aria = b.getAttribute('aria-label') || label;
  b.dataset.confirm = '1';
  b.textContent = text;
  b.setAttribute('aria-label', aria + ', 한 번 더 누르면 실행합니다');
  setTimeout(() => {
    if (!b.isConnected || b.disabled) return;
    delete b.dataset.confirm;
    b.textContent = label;
    b.setAttribute('aria-label', aria);
  }, 6000);
  return false;
}
async function secClick(b) {
  const what = b.dataset.sec;
  if (what === 'tab') return secShowTab(b.dataset.tab);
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
    if (!secView) await secLoad();
    return dialog('모든 비서 연결 끊기', secLockdownConfirmHtml(secView || { rows: [] }));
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
    if (!secArmed(b, '정말 끊기')) return;
    const out = await api(b.dataset.path, { role: b.dataset.role });
    if (!out) return;
    toast(secRoleNames[b.dataset.role] + ' 연결을 끊었습니다. 업무·파일은 그대로입니다.');
    if (typeof load === 'function') load().catch(() => {});
    return secOpen();
  }
  if (what === 'session-revoke') {
    await api('sessionrevoke', { id: b.dataset.id });
    toast('그 기기의 로그인을 끊었습니다.');
    return secOpen();
  }
  if (what === 'passkey-add') {
    // stay: 비서 연결 화면의 QR 옆에서 눌렀다. 끝나도 하던 단계에 머문다
    const phone = b.dataset.phone === '1', stay = b.dataset.stay === '1';
    // 본인 확인(지문/PIN)은 api()가 먼저 묻는다.
    const start = await api('passkeyadd', {});
    if (!start) return;
    const key = start.publicKey;
    key.challenge = b64uBytes(key.challenge);
    key.user.id = b64uBytes(key.user.id);
    key.excludeCredentials = key.excludeCredentials.map((c) => ({ ...c, id: b64uBytes(c.id) }));
    if (phone) {
      key.hints = ['hybrid'];
      key.authenticatorSelection = { ...key.authenticatorSelection, authenticatorAttachment: 'cross-platform' };
    }
    let cred;
    try {
      cred = await navigator.credentials.create({ publicKey: key });
    } catch (err) {
      throw Error(
        err.name === 'InvalidStateError' ? (phone ? '이 휴대폰은 이미 등록돼 있습니다. 휴대폰에서 바로 ‘패스키로 로그인’을 쓰세요.' : '이 기기는 이미 등록돼 있습니다.')
          : err.name !== 'NotAllowedError' ? err.message
            : phone ? 'QR 확인이 끝나지 않았습니다. PC와 휴대폰의 블루투스와 인터넷이 켜져 있는지 보고 다시 누르세요.' +
              (stay ? ' 그래도 안 되면 휴대폰의 로그인 화면에서 ‘새 기기 추가 · 설정 코드 사용’을 고르세요.' : '')
              : '추가를 취소했거나 시간이 지났습니다. 다시 누르세요.',
      );
    }
    const out = await api('passkeyadd', {
      id: start.id,
      phone: cred.authenticatorAttachment === 'cross-platform' && !!cred.response.getTransports?.().includes('hybrid'),
      credential: { id: cred.id, clientDataJSON: bytesB64u(cred.response.clientDataJSON), attestationObject: bytesB64u(cred.response.attestationObject) },
    });
    if (!out) return;
    if (stay) return automationCenter.phoneAdded();
    toast(secPasskeyAddedMessage(out, phone, location.origin));
    return secOpen();
  }
  if (what === 'passkey-rename') {
    const cell = b.closest('.sec-name');
    if (!cell) return;
    cell.innerHTML = secPasskeyRenameHtml({ id: b.dataset.id, label: b.dataset.label });
    const input = cell.querySelector('input');
    input?.focus();
    input?.select();
    return;
  }
  if (what === 'passkey-rename-cancel') return secOpen();
  if (what === 'passkey-rename-save') {
    const input = b.closest('.sec-rename')?.querySelector('input');
    const label = (input?.value || '').trim();
    if (!label) {
      input?.focus();
      throw Error('이름을 쓰세요. 예: 내 갤럭시');
    }
    const out = await api('passkeyrename', { id: b.dataset.id, label });
    if (!out) return;
    toast('이름을 ‘' + out.label + '’(으)로 바꿨습니다.');
    return secOpen();
  }
  if (what === 'passkey-delete') {
    if (!secArmed(b, '정말 삭제')) return;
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
  // 이름 입력칸: Enter = 저장, Esc = 취소.
  document.addEventListener('keydown', (e) => {
    const input = e?.target?.closest?.('.sec-rename-input');
    if (!input || (e.key !== 'Enter' && e.key !== 'Escape')) return;
    e.preventDefault();
    input.closest('.sec-rename')?.querySelector(e.key === 'Enter' ? '[data-sec="passkey-rename-save"]' : '[data-sec="passkey-rename-cancel"]')?.click();
  });
  // 탭은 좌우 방향키·Home·End로도 옮긴다.
  document.addEventListener('keydown', (e) => {
    const t = e?.target?.closest?.('#sec-panel [role="tab"]');
    if (!t) return;
    const keys = Object.keys(secTabs),
      at = keys.indexOf(t.dataset.tab);
    const to = { ArrowRight: at + 1, ArrowLeft: at - 1 + keys.length, Home: 0, End: keys.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    secShowTab(keys[to % keys.length], true);
  });
  document.addEventListener('DOMContentLoaded', () => {
    const rootNode = document.getElementById?.('root');
    if (!rootNode || typeof MutationObserver === 'undefined') return;
    new MutationObserver(secMount).observe(rootNode, { childList: true });
    secMount();
  });
}
