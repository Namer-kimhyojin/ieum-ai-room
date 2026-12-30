// Server observations and the owner's app-confirmation checklist are distinct.
const automationCenter = (() => {
  const status = {
    ready: '처리 대기',
    waiting: '순서 대기',
    blocked: '진행 불가',
    paused: '일시정지',
    finalize: '피클 보고 대기',
    review: '사용자 확인',
    followup: '후속 업무 연결',
    closed: '완료',
    stopped: '중단',
    final: '보고 완료',
  };
  const kind = { manual: '일반 업무', parallel: '병렬 협업', sequential: '순차 협업', debate: '토론' };
  const channel = { browser: '브라우저', mcp: 'MCP', account: '앱 연결(/mcp)', oauth: 'OAuth', webmcp: 'ChatGPT 화면 도구' };
  const checks = { integrated: '통합', job: '업무', debate: '토론' };
  // 소유자는 '보고 등록'(자율 협업 기준 보고 등록됨)으로, 비서는 '피클 보고'(보고 대기)로 거른다.
  // 예: 소유자 → 전체 · 처리할 일 · 보고 등록 · 확인·후속 · 지연·중단 · 종료
  const filterSets = {
    owner: { all: '전체', action: '처리할 일', reported: '보고 등록', follow: '확인·후속', delay: '지연·중단', done: '종료' },
    agent: { all: '전체', action: '처리할 일', report: '피클 보고', follow: '확인·후속', delay: '지연·중단', done: '종료' },
  };
  const filters = () => filterSets[isOwner() ? 'owner' : 'agent'];
  const reportOf = (i) => (typeof autonomy !== 'undefined' && autonomy.reportOf?.(i.type, i.id)) || null;
  const drafts = new Map();
  let snapshot,
    identity,
    timerId,
    busy,
    scheduled,
    batch,
    category,
    type,
    query,
    actor,
    limit,
    issue,
    receipt,
    confirmation;
  let generation = 0,
    failures = 0,
    bound = false,
    reading = false;
  const backoff = [60000, 5000, 15000, 30000, 60000];
  const healthLabels = {
    disabled: '점검 끔',
    waiting: '점검 대기',
    late: '확인이 늦었습니다',
    unmarked: '예약 표시 없음',
    partial: '일부만 조회',
    missing: '조회 기록 없음',
    unconfirmed: '앱 예약 미확인',
    ok: '예약 표시 확인',
    unknown: '기록 부족',
  };
  const evidence = {
    scheduled: '예약 표시 통합 조회',
    unmarked: '통합 조회 · 예약 표시 없음',
    partial: '업무·토론만 조회',
    missing: '조회 기록 없음',
    unknown: '보존 기록 부족',
  };
  const tips = {
    disabled: '점검 목표가 꺼져 있습니다. 앱에 이미 등록된 예약은 유지됩니다.',
    waiting: '점검 구간과 유예 시간이 끝난 뒤 기록을 확인하세요.',
    late: '통합 조회가 늦어졌습니다. 앱의 실행 기록과 이음 연결 상태를 먼저 확인하세요.',
    unmarked:
      '통합 조회는 있었으나 예약 표시가 없습니다. 실제 예약으로 시작한 경우에만 예약 실행으로 표시하세요.',
    partial: '업무나 토론만 조회했습니다. 다음 실행 때 통합 조회로 두 목록을 함께 확인하세요.',
    missing:
      '완료된 점검 구간에 조회 기록이 없습니다. 앱의 실행 내역을 확인하고 기존 예약을 중복 등록하지 마세요.',
    unconfirmed:
      '앱의 예약 목록에서 주기와 다음 실행 시각을 확인하세요. 이음에 목표를 저장해도 앱 예약은 생성되지 않습니다.',
    ok: '예약 표시가 있는 통합 조회를 확인했습니다. 실제 실행 경로는 앱에서 확인하세요.',
    unknown: '보존된 기록이 부족해 판단할 수 없습니다. 앱 실행 내역과 다음 구간을 확인하세요.',
  };
  const healthOf = (a) => a.activity?.health;
  const target = (a) => (healthOf(a) ? healthOf(a).next : a.monitor.next_check);
  const late = (a) => {
    const info = healthOf(a);
    if (!a.monitor.external_confirmed) return false;
    if (!info) return a.monitor.overdue;
    return !!a.monitor.interval_minutes && !!info.next && snapshot.now >= info.next + info.grace_seconds;
  };
  const missedCount = (a) =>
    healthOf(a)
      ? Math.floor(
          (snapshot.now - target(a) - healthOf(a).grace_seconds) / (60 * a.monitor.interval_minutes),
        ) + 1
      : missed(a.monitor);
  function healthState(a) {
    const key = healthOf(a).state;
    if (!a.monitor.interval_minutes) return 'disabled';
    if (!a.monitor.external_confirmed) return 'unconfirmed';
    if (key === 'disabled') return key;
    return late(a) ? 'late' : key === 'late' ? 'waiting' : key;
  }
  function windows(info) {
    if (!info) return '';
    const rows = info.windows || [];
    const grace = info.grace_seconds % 60 ? info.grace_seconds + '초' : duration(info.grace_seconds);
    return `<div class="ac-windows">
      <b>통합 조회 점검 구간</b>
      <div>최근 예약 표시 · ${stamp(info.last_scheduled)}</div>
      ${info.grace_seconds ? `<small>목표 후 유예 ${h(grace)} 포함 · 최신순</small>` : ''}
      ${
        rows.length
          ? '<ol>' +
            rows
              .map(
                (w) =>
                  `<li><time>${stamp(w.start)} ~ ${stamp(w.end)}</time><span>${h(evidence[w.kind] || evidence.unknown)}</span></li>`,
              )
              .join('') +
            '</ol>'
          : '<div>판정이 끝난 구간이 없습니다.</div>'
      }
    </div>`;
  }
  function correction(info, k, key, pending = false) {
    if (!info) return '';
    const promptId = 'ac-recovery-' + k;
    const copy = isOwner() && ['late', 'missing', 'unmarked', 'partial', 'unknown'].includes(key) &&
      typeof info.prompt === 'string' && info.prompt;
    return `<div class="ac-between ac-correction">
      <span>${key === 'late' && info.windows?.[0] ? '최근 구간 · ' + h(evidence[info.windows[0].kind] || evidence.unknown) + '<br>' : ''}${h(tips[key] || tips.unknown)}</span>
      ${
        copy
          ? `<span id="ac-fix-${k}" ${pending ? 'hidden' : ''}>
        ${action('복구 문구 복사', 'clip', 'copy', 'light', `data-target="${promptId}" aria-label="${name(k)} 복구 문구 복사"`)}
      </span>`
          : ''
      }
    </div>${copy ? `<div class="ac-command" id="${promptId}" hidden>${h(info.prompt)}</div>` : ''}`;
  }
  function recheck() {
    const r = snapshot.recovery;
    if (!r) return '';
    return `<div class="ac-between ac-recheck" role="status">
      <span><b>서버 자동 재점검</b> · ${stamp(r.at)} · ${r.ok ? '점검 완료' : '일부 기록 확인 불가'}</span>
      <span>${r.ok && Number.isInteger(r.pending) ? '처리 대기 ' + r.pending + '건' : '새로고침으로 다시 확인하세요.'}</span>
      <small>활동 기록의 기다리는 요청을 점검합니다. 앱을 실행하거나 예약을 변경하지 않습니다.</small>
    </div>`;
  }
  const workspace = () => role + '/' + (state?.compose_workspace || '');
  const live = () => ['automation', 'operations'].includes(mode) && role && workspace() === identity;
  const name = (k) => (labels.includes(k) || k === 'owner' ? names[k] : '');
  const stamp = (t) => (t ? time(t) : '기록 없음');
  const frequency = (n) => monitorIntervals.get(n) || '미설정';
  const signature = (m) => m.interval_minutes + ':' + !!m.external_confirmed;
  const command = (text, value, symbol = '', style = 'light', extra = '') =>
    action(text, 'automation-op', symbol, style, `data-value="${value}" ${extra}`);
  const panel = (k) => snapshot?.agents?.find((a) => a.role === k);
  const periodOptions = (value) =>
    [...monitorIntervals]
      .map(([n, text]) => `<option value="${n}" ${n === value ? 'selected' : ''}>${h(text)}</option>`)
      .join('');
  const roleText = (arr) =>
    arr
      .map((v) => name(v.role || v))
      .filter(Boolean)
      .join(' · ');
  const missed = (m) =>
    m.interval_minutes && m.next_check && snapshot.now >= m.next_check
      ? Math.floor((snapshot.now - m.next_check) / (60 * m.interval_minutes)) + 1
      : 0;
  function duration(seconds) {
    const min = Math.floor(seconds / 60);
    if (min < 1) return '1분 미만';
    const days = Math.floor(min / 1440),
      hours = Math.floor(min / 60) % 24;
    return [days && days + '일', hours && hours + '시간', min % 60 && (min % 60) + '분']
      .filter(Boolean)
      .join(' ');
  }
  function reset() {
    clearTimeout(probe?.timer);
    probe=null;
    dropped=[];
    sync(state?.tests); // 협업실이 바뀌면 그 협업실의 테스트만 남긴다
    if (typeof autonomy !== 'undefined') autonomy.reset();
    generation++;
    failures = 0;
    reading = false;
    restOpen = false;
    restPending = null;
    pairCode = '';
    pairPeek = null;
    pairMcp = false;
    pairPick = new Set();
    autorun = devices = deviceAsk = null;
    fixes.clear();
    devicesMissed = false;
    clearRestKey();
    clearTimeout(timerId);
    drafts.clear();
    expanded.clear();
    snapshot = identity = batch = receipt = confirmation = null;
    busy = scheduled = false;
    category = type = actor = 'all';
    query = issue = '';
    limit = 12;
  }
  function bind() {
    if (!bound) {
      bound = true;
      window.addEventListener?.('pagehide', clearRestKey);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && probe?.run?.state === 'wait') readProbe(probe);
        if (!live() || !isOwner()) return;
        if (document.hidden) clearTimeout(timerId);
        else if (idle() && !failures && !reading) refresh(true);
        else poll();
      });
    }
  }
  function ensure() {
    bind();
    if (identity !== workspace()) {
      reset();
      identity = workspace();
    }
  }
  function matches(i, key) {
    switch (key) {
      case 'action':
        return (
          (['ready', 'finalize', 'review'].includes(i.status) || i.retry_due) &&
          (isOwner() || i.actors.includes(role))
        );
      case 'report':
        return i.status === 'finalize';
      case 'reported':
        return !!reportOf(i)?.reported;
      case 'follow':
        return ['followup', 'review'].includes(i.status) || !!i.parent_id || !!i.followup_id || !!i.job_id;
      case 'delay':
        return i.stalled || ['blocked', 'paused', 'stopped'].includes(i.status);
      case 'done':
        return ['closed', 'final', 'stopped'].includes(i.status);
      default:
        return true;
    }
  }
  const metric = (label, count, caption, value, warn = false) =>
    command(
      `<span>${label}</span><strong>${h(count)}</strong><small>${h(caption)}</small>`,
      value,
      '',
      'ac-metric' + (warn ? ' ac-warn' : ''),
    );
  function deliveryNote(code) {
    const help = {http_400:'루틴 일시정지와 요청 형식 확인',http_401:'‘Claude 열쇠 넣기’를 누르세요',
      http_403:'Claude 계정·조직의 API 호출 권한 확인',http_404:'루틴을 찾지 못함. ‘Claude 열쇠 넣기’에서 주소도 다시 넣으세요',
      http_429:'호출 한도 도달 · 재시도 시각 대기',timeout:'Claude가 답하지 않았습니다',
      network:'Claude에 닿지 못했습니다',invalid_response:'Claude의 답을 알아보지 못했습니다',failed:'이전 실패 · 원인 기록 없음',
      sending:'호출 결과 대기'};
    return (String(code).startsWith('http_') && !['http_401', 'http_404'].includes(code) ? 'HTTP ' + code.slice(5) + ' · ' : '') + (help[code] || '앱 실행 기록 확인');
  }
  // 듀엣을 부르는 열쇠가 거절됐나(ui/autonomy.js의 Claude 열쇠 넣기로 푼다)
  const duetRefused = () => !!snapshot?.preferred?.duet?.connected && /^http_40[134]$/.test(snapshot.preferred.duet.last_outcome || '');
  function preferredStatus(role) {
    const rest = restRow(role);
    // 닷츠 ChatGPT 예약은 키 없이 이음 앱 연결 도구(scheduled=true)로 조회한다. 그 기록이 키 조회보다 새로우면 그것을 본다.
    const appRun = role === 'dots' && rest ? scheduledCheck('dots') : null;
    if (appRun && appRun >= (rest.last_poll || 0)) {
      const slow = snapshot.now - appRun > pollLimit('dots');
      return { label: slow ? '예약 확인 지연' : '예약으로 확인 중', tone: slow ? 'ac-bad' : 'ac-good', note: 'ChatGPT가 ' + stamp(appRun) + '에 확인' };
    }
    // 제미나이·그록: 앱 연결의 ieum_checkin. 예) 직접 요청 → '앱에서 확인함' · 예약 → '예약으로 확인 중'
    const asked = askable(role) ? latest(...appChecks(role)) : null;
    if (asked && asked >= Math.max(rest?.last_poll || 0, rest?.native?.last_poll || 0)) {
      const run = scheduledCheck(role), slow = run === asked && snapshot.now - run > appPollLimit(role);
      return { label: slow ? '예약 확인 지연' : run === asked ? '예약으로 확인 중' : '앱에서 확인함', tone: slow ? 'ac-bad' : 'ac-good', note: '앱이 ' + stamp(asked) + '에 확인' };
    }
    if (role === 'dots' && rest && !rest.revision) return { label: '예약 만들기 전', note: '설정 순서대로 ChatGPT 예약을 만드세요.' };
    if (rest) {
      const [status, tone, recent] = restStatus(rest);
      const label = tone === 'ac-good' ? '제때 확인 중' : tone === 'ac-bad' ? '확인이 늦어짐' : status;
      const count = recent.last_ready;
      const note = recent.last_poll && Number.isInteger(count)
        ? stamp(recent.last_poll) + '에 확인 · ' + (count ? '업무·토론 차례 ' + count + '건' : '기다리는 일 없음')
        : '';
      return { label, tone, note };
    }
    if (role === 'duet' && snapshot?.preferred?.duet) {
      const d = snapshot.preferred.duet;
      if (!d.ready) return { label: '호출 서버 설정 필요' };
      if (!d.connected) return { label: '바로 부르기 등록 전' };
      if (!d.enabled) return { label: '등록됨 · 자율 협업 꺼짐' };
      if (d.last_outcome === 'http_200_seen')
        return {label:'호출 후 통합 조회 확인',tone:'ac-good',note:'HTTP 200 · 같은 요청 조회 '+stamp(d.last_matched_check)};
      if (d.last_outcome === 'http_200_unverified')
        return {label:'HTTP 200 · 실행 확인 필요',note:'앱 실행 기록을 확인하세요. 자동 재호출은 하지 않습니다.'};
      if (duetRefused())
        return {label:'Claude가 듀엣 열쇠를 거절함', tone:'ac-bad', note:deliveryNote(d.last_outcome), act:'method',
          hint:'‘Claude 열쇠 넣기’를 누르고 칸 하나만 채우면 밀린 일로 다시 부릅니다.'};
      if (d.last_outcome && d.last_outcome !== 'accepted')
        return {label:'듀엣을 부르지 못했습니다', tone:'ac-bad', note:deliveryNote(d.last_outcome)};
      return { label: '바로 부르기 연결됨', tone: 'ac-good',
        note: d.last_attempt ? '최근 호출 시도 ' + stamp(d.last_attempt) : '첫 요청 대기' };
    }
    if (role === 'dots' && snapshot?.preferred?.dots) {
      const d = snapshot.preferred.dots;
      const active = d.account?.active ?? 0;
      if (active && d.attempts?.some(a=>a.channel==='account' && a.operation==='subscribe' && Number.isInteger(a.code)))
        return {label:'기존 구독 활성 · 최근 등록 실패',tone:'ac-bad',note:'기존 구독을 해제하지 말고 최근 등록·갱신 기록을 확인하세요.'};
      if (!active && d.bridge_active > 0) return {label:'연결 키 구독만 켜짐',note:'앱 연결(/mcp) 구독 대기'};
      return !d.ready ? { label: '이벤트 서버 설정 필요' }
        : active && d.account?.last_failure && d.account.last_failure > (d.account.last_accepted || 0)
          ? {label:'구독 활성 · 전달 실패',tone:'ac-bad',note:'수신 주소와 최근 전달 결과를 확인하세요.'}
        : active ? { label: '활성 구독 ' + active + '건', tone: 'ac-good', note: d.account?.last_accepted ? '최근 이벤트 접수 ' + stamp(d.account.last_accepted) : '이벤트 접수 대기' }
          : d.account?.inactive > 0 ? {label:'구독 종료 · 재연결 필요',tone:'ac-bad',note:'닷츠에서 기존 구독과 갱신 기록을 확인하세요.'}
          : d.attempts?.some((a) => a.channel === 'account' && a.operation === 'subscribe' && Number.isInteger(a.code))
            ? { label: '최근 구독 등록 실패', tone: 'ac-bad' } : { label: '이벤트 구독 대기' };
    }
    return null;
  }
  function methods() {
    if (typeof PROMPTS === 'undefined') return '';
    const cards = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'].map((k) => {
      const p = PROMPTS?.[k];
      if (!p?.method || !p.support || !p.recommended) return '';
      const id = 'ac-recommended-' + k;
      const preferred = preferredStatus(k);
      const open = k === 'dots'
        ? '<a class="inline-link" href="/room#live">이벤트 구독 확인</a>'
        : command(k === 'duet' ? '듀엣 호출 설정' : 'REST 설정', 'method', 'link', 'light',
            `data-role="${k}" aria-label="${name(k)} ${k === 'duet' ? '호출 설정' : 'REST 설정'}"`);
      return `<article>
        <h3>${avatar(k)} ${name(k)}</h3>
        <b>${h(p.method)}</b><p>${h(p.support)}</p>
        ${preferred ? `<div class="ac-preferred-state"><span class="ac-badge ${preferred.tone || ''}">${h(preferred.label)}</span>${preferred.note ? `<small>${h(preferred.note)}</small>` : ''}</div>` : ''}
        <div class="ac-line">${open}${action('권장 문구 복사', 'clip', 'copy', 'flat',
          `aria-label="${name(k)} 권장 문구 복사" data-target="${id}"`)}</div>
        <div class="ac-command" id="${id}" hidden>${h(p.recommended)}</div>
      </article>`;
    }).join('');
    return cards ? `<section class="ac-card ac-padding ac-methods">
      <h2>비서별 권장 방식</h2>
      <p><a class="inline-link" href="/room#operations-skills">비서 지침 → 처음 설정 글까지 복사</a>로 연결한 비서마다 한 번씩 보내세요. 업무 지침에 권장 설정도 포함되어 있습니다.</p>
      <p>이미 지침을 보냈다면 다른 문구를 추가로 보낼 필요가 없습니다. 설정만 따로 요청할 때 아래 ‘권장 문구 복사’를 사용하세요. 실제 등록과 실행은 앱에서 확인하세요.</p>
      <div class="ac-method-grid">${cards}</div>
    </section>` : '';
  }

  function openMethod(k) {
    if (k === 'duet' && typeof autonomy !== 'undefined') return autonomy.openDuet();
    if (!restRow(k)) return;
    if (!restOpen) {
      restOpen = true;
      draw();
    }
    jump('rest-card-' + k);
  }
  function summary() {
    const { agents, items } = snapshot;
    const planned = agents.filter((a) => a.monitor.interval_minutes);
    const confirmed = planned.filter((a) => a.monitor.external_confirmed);
    const delayed = confirmed.filter(late);
    const gaps = delayed.reduce((n, a) => n + missedCount(a), 0);
    const next = confirmed.filter((a) => target(a) && !late(a)).sort((a, b) => target(a) - target(b))[0];
    const unconfirmed = planned.filter((a) => !a.monitor.external_confirmed);
    const missing = confirmed.filter(
      (a) => !healthOf(a) && a.activity?.cadence?.total > a.activity?.cadence?.matched,
    );
    const attention = items.filter((i) => matches(i, 'delay')).length;
    return `<div class="ac-metrics">
      ${metric('정기 통합 조회 목표', planned.length + ' / ' + agents.length, unconfirmed.length ? '앱 예약 미확인 ' + unconfirmed.length + '명' : planned.length ? '앱 예약 직접 확인함' : '필요한 비서만 설정하세요.', 'agents')}
      ${metric('정기 통합 조회 지연', delayed.length + '명', delayed.length ? '목표 시각 ' + gaps + '회 경과' : next ? (target(next) <= snapshot.now ? '유예 중 ' : '다음 ') + name(next.role) + ' · ' + stamp(target(next)) : '다음 점검 목표 없음', delayed.length ? 'late' : 'agents', !!delayed.length)}
      ${metric('피클 보고 대기', items.filter((i) => matches(i, 'report')).length + '건', '업무·토론 보고 모아보기', 'reports')}
      ${metric('지연·중단 항목', attention + '건', '진행 불가·일시정지 포함', 'problems', !!attention)}
    </div>
    ${missing.length ? `<div class="ac-warning"><strong>정기 통합 조회 · ${roleText(missing)} 예약 실행 표시 누락</strong></div>` : ''}
    <small>정기 통합 조회 지연은 앱 예약을 직접 확인한 비서만 집계합니다. REST 조회와 이벤트는 위 권장 방식에서 확인하세요.</small>
    ${recheck()}`;
  }
  // REST probes have separate credentials and timestamps. They never count as
  // a browser or MCP check-in, even if the client used the scheduled URL.
  const restRoles = ['pickle', 'muse', 'dots'];
  let restOpen = false, restPending;
  const restRow = (k) => restRoles.includes(k) && Array.isArray(snapshot?.rest)
    && snapshot.rest.find((r) => r?.role === k);
  // The unified PC connector (ieum-connect) uses the same read-only key for every role.
  const keyRow = (k) => Array.isArray(snapshot?.rest) && snapshot.rest.find((r) => r?.role === k);
  // 앱에 넣는 조회 키. PC 연결 도구가 받은 키와 따로다. 예) PC를 다시 연결해도 피클 앱의 키는 그대로
  const appKey = (k) => keyRow(k)?.app || null;
  const pcKey = (k) => { const r = keyRow(k); return !!r?.revision && r.revision !== r.app?.revision; };
  // PC 상태는 PC 연결 도구 창과 같은 값(state·text)과 같은 낱말을 쓴다. 예) 듀엣 'error · 키 없음' → 두 화면 모두 '오류 · 키 없음'
  const pcWord = { ok: '조회 중', busy: '작업 중', hold: '대기', error: '오류', off: '꺼짐', paused: '일시 중지', rest: '쉼' };
  const pcTone = { ok: 'ac-good', busy: 'ac-good', error: 'ac-bad' };
  const pcRank = ['busy', 'ok', 'hold', 'paused', 'rest', 'off', 'error'];
  // 상태를 보고하지 않는 옛 PC 도구(0.6.0 이하): 조회 키가 없거나 그 키로 조회가 끊겼으면 조회 중으로 보지 않는다.
  function legacyRole(d, k) {
    if (d.paused) return { state: 'paused', text: '' };
    const r = keyRow(k);
    if (!r?.revision) return { state: 'error', text: '키 없음 · PC 연결 도구에서 ‘다시 연결’' };
    if (!r.last_poll || snapshot.now - r.last_poll > (k === 'dots' ? 7200 : 1500)) return { state: 'error', text: '조회 기록이 끊겼습니다 · PC 연결 도구를 업데이트하세요' };
    return { state: 'ok', text: '' };
  }
  function pcRoleOn(d, k) {
    const st = d.status ? d.status[k] || { state: 'error', text: '상태 보고 없음' } : legacyRole(d, k);
    // 방금 앱·서버로 바꿨으면 PC의 다음 보고(최대 5분) 전에도 쉬는 것으로 본다.
    return chosen(k) && chosen(k) !== 'pc' && ['ok', 'busy', 'hold'].includes(st.state) ? { state: 'rest', text: '' } : st;
  }
  // 최근 15분 안에 보고한 PC들 중 이 비서를 가장 잘 맡고 있는 PC와 그 상태. 없으면 null
  function pcRole(k) {
    if (!Array.isArray(devices) || !snapshot) return null;
    return devices.filter((d) => d.roles.includes(k) && snapshot.now - d.last_seen < 900).map((d) => ({ d, ...pcRoleOn(d, k) }))
      .sort((a, b) => pcRank.indexOf(a.state) - pcRank.indexOf(b.state))[0] || null;
  }
  // PC가 실제로 이 비서를 맡고 있는가(오류·꺼짐·쉼은 아님)
  const connectorActive = (k) => {
    if (Array.isArray(devices)) return ['ok', 'busy', 'hold', 'paused'].includes(pcRole(k)?.state);
    const r = keyRow(k);
    return !!(r?.revision && r.last_poll && snapshot.now - r.last_poll < 900);
  };
  // 사용자가 고른 실행 방식과 간격(/api/autorun runners). 예) { runner:'pc', pc_interval:300 }
  const lane = (k) => autorun?.runners?.[k] || null;
  const chosen = (k) => lane(k)?.runner || null;
  const pcEvery = (k) => lane(k)?.pc_interval || (k === 'dots' ? 3600 : 300);
  // 잠자는 연결이 붙은 PC: 일이 생기면 바로 알림을 받고, 놓친 것이 없는지 30분마다만 다시 확인한다(worker/line.js)
  const pcLined = (k) => !!lane(k)?.pc_line;
  const pcPace = (k) => Math.max(pcLined(k) ? 1800 : 0, pcEvery(k));
  // 정기 조회가 늦었다고 볼 시간(초). 앱 예약의 실제 주기 + 여유. 예: 닷츠 1시간 → 65분 · 피클 앱 매일 → 26시간 · 뮤즈 5분 → 6분 · PC는 정한 간격
  const pollLimit = (k) => (connectorActive(k) && k !== 'dots' ? pcPace(k) + 60 : k === 'dots' ? 3900 : k === 'pickle' ? 93600 : 360);
  // 앱 예약만의 주기 + 여유(PC 연결 도구 여부와 무관). 설정 순서의 ‘정기 조회 도착’ 판정에 쓴다.
  const appPollLimit = (k) => ({ dots: 3900, pickle: 93600, gemini: 93600, grok: 93600 })[k] || 360;
  // 앱 예약이 남긴 통합 조회(scheduled=true). 예: 닷츠 ChatGPT 예약의 ieum_checkin_dots({scheduled:true}) → 13:00
  const latest = (...v) => Math.max(0, ...v.map((x) => (Number.isFinite(x) ? x : 0))) || null;
  // 앱 연결(/mcp)로 부르는 비서만: 닷츠는 ChatGPT 계정 경로(via='account'), 제미나이·그록은 앱 연결 승인(via='oauth').
  // PC·클라우드 실행(mcp), 전용 브라우저(browser), 열린 화면 도구(webmcp)는 앱 설정의 근거로 세지 않는다.
  const appVia = { dots: 'account', gemini: 'oauth', grok: 'oauth' };
  const askable = (k) => appVia[k] === 'oauth'; // 예약 없이 대화로 직접 요청해도 되는 비서
  const appChecks = (k, scheduled) => (panel(k)?.activity?.history || [])
    .filter((r) => appVia[k] && r?.kind === 'integrated' && r.via === appVia[k] && (!scheduled || r.scheduled)).map((r) => r.at);
  const scheduledCheck = (k) => latest(...appChecks(k, true));
  // Same defaults as the wizard (daemon/src/clis.rs preferred_cli): 듀엣·그록 claude · 닷츠 codex · 피클·뮤즈·제미나이 agy(Antigravity).
  // 그록·뮤즈의 본래 도구(grok·muse)는 유료라서 직접 고르거나 PC에 설치돼 있을 때만 쓴다.
  const defaultCli = { pickle: 'agy', duet: 'claude', muse: 'agy', dots: 'codex', gemini: 'agy', grok: 'claude' };
  const cliNames = ['claude', 'codex', 'agy', 'gemini', 'grok', 'muse'];
  const cliLabel = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity (agy)', gemini: 'Gemini CLI', grok: 'Grok Build (grok · 유료)', muse: 'Muse Code (muse · 유료)' };
  const cliPick = {};
  function cliOf(k) {
    if (cliNames.includes(cliPick[k])) return cliPick[k];
    const reported = Array.isArray(devices) && devices.map((d) => d.cli[k]).find((c) => cliNames.includes(c));
    return reported || defaultCli[k];
  }
  const connectorOrder = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  // One pairing box for the whole PC: the wizard shows one code for every role it connects.
  // pairPick: roles the owner ticked. 피클 starts unticked (every job, job registration); MCP keys too.
  // One pairing box for the whole PC: the wizard shows one code for every role it connects.
  // pairPick: roles the owner ticked. 피클 starts unticked (every job, job registration); MCP keys too.
  let pairCode = '', pairPeek = null, pairMcp = false, pairRun = true, pairPick = new Set();
  // Owner-only extras for 협업 운영 > 비서 연결: server auto-run (/api/autorun) and connected PCs (/api/devices).
  let autorun = null, devices = null, deviceAsk = null, devicesMissed = false;
  // 실행 기록과 연결된 PC 목록을 다 받았는가. 하나라도 없으면 ‘연결 전’이나 ‘이상 없음’이라고 말하지 않는다.
  const checked = () => !!snapshot && Array.isArray(devices);
  const checkFailed = () => !checked() && (snapshot ? devicesMissed : !!issue);
  const pairPlain = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  // [낱말, 색, 이유]. PC 연결 도구 창과 같은 낱말
  function connectorState(k) {
    if (Array.isArray(devices)) {
      const r = pcRole(k), old = devices.find((x) => x.roles.includes(k));
      if (r) return [pcWord[r.state] || '오류', pcTone[r.state] || '', r.text === pcWord[r.state] ? '' : r.text];
      if (old) return ['연락 없음 15분+', 'ac-bad', '최근 보고 ' + stamp(old.last_seen) + ' · PC가 켜져 있는지 확인하세요'];
      return ['미연결', '', ''];
    }
    const r = keyRow(k);
    if (connectorActive(k)) return ['조회 중', 'ac-good', ''];
    if (r?.revision && r.last_poll) return ['조회 지연', 'ac-bad', ''];
    return ['미연결', '', ''];
  }
  function connectorToml(k) {
    // agy는 이음 연결 설정 파일(--settings)을 PC 연결 도구가 만들어야 하므로 비서 하나 설정(setup --roles)을 권함
    // grok·muse도 막을 도구와 이음 등록을 PC 연결 도구가 함께 맞춘다
    if (cliOf(k) === 'grok' || cliOf(k) === 'muse')
      return `# 이 도구는 설정 파일을 직접 쓰지 말고 아래 명령으로 만드세요\n# ieum-connect setup --roles ${k} --cli ${k}=${cliOf(k)}`;
    if (cliOf(k) === 'agy')
      return `# agy는 설정 파일을 직접 쓰지 말고 ieum-connect setup --roles ${k} --cli ${k}=agy 로 만드세요\n[roles.${k}]\nenabled = true\ncommand = ["agy", "-p", "{prompt}", "--no-server"]\ntimeout_seconds = 900`;
    const cmd = cliOf(k) === 'claude'
      ? `["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-${k}"]`
      : cliOf(k) === 'gemini'
        ? `["gemini", "--allowed-mcp-server-names", "ieum-${k}", "-p", "{prompt}"]`
        : '["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "{prompt}"]';
    // interval_seconds 생략 → 서버 권장 주기(닷츠 1시간 · 그 외 5분). 지정하면 그 값을 그대로 씀(daemon/src/config.rs).
    return `[roles.${k}]\nenabled = true\n# interval_seconds 생략 = 서버 권장(${k === 'dots' ? '1시간' : '5분'})\ncommand = ${cmd}\ntimeout_seconds = 900`;
  }
  // Same commands as the wizard (daemon/src/clis.rs, install.rs, mcpreg.rs). Config files hold only the
  // IEUM_<ROLE>_MCP_KEY reference; ieum-connect puts the key into that variable at run time.
  const cliPackage = { claude: '@anthropic-ai/claude-code', codex: '@openai/codex', gemini: '@google/gemini-cli' };
  const cliNode = { claude: 18, codex: 16, gemini: 20 };
  // npm이 아니라 만든 회사의 공식 스크립트로 설치하는 도구
  const cliScript = {
    agy: ['irm https://antigravity.google/cli/install.ps1 | iex', '구글'],
    grok: ['irm https://x.ai/cli/unified/install.ps1 | iex', 'xAI'],
    muse: ['irm https://dev.meta.ai/install.ps1 | iex', 'Meta'],
  };
  function cliSteps(k) {
    const cli = cliOf(k), url = location.origin + '/bridge', env = 'IEUM_' + k.toUpperCase() + '_MCP_KEY';
    const login = {
      codex: ['codex login', '확인: codex login status'],
      claude: ['claude auth login', '확인: claude auth status --json · 옛 버전은 claude 실행 → 로그인 → /exit'],
      agy: ['agy login', '확인: agy login --status · 구글 계정으로 로그인'],
      grok: ['grok login', '유료 · SuperGrok·X Premium+ 구독 계정으로 로그인'],
      muse: ['muse', '유료 · 처음 실행하면 브라우저에서 메타 계정 로그인 · 마치면 /exit'],
      gemini: ['ieum-connect cli gemini-key', '구글 개인 로그인은 지원 종료 · aistudio.google.com/apikey에서 만든 무료 API 키를 붙여 넣기 (PC 연결 도구 없이: %USERPROFILE%\\.gemini\\.env에 GEMINI_API_KEY=키)'],
    }[cli];
    const mcp = {
      codex: `codex mcp add ieum_${k} --url ${url} --bearer-token-env-var ${env}`,
      claude: `claude mcp add --transport http --scope user ieum-${k} ${url} --header 'Authorization: Bearer \${${env}}'`,
      gemini: JSON.stringify({ ['ieum-' + k]: { url, type: 'http', headers: { Authorization: 'Bearer ${' + env + '}' } } }),
    }[cli] || `ieum-connect setup --roles ${k} --cli ${k}=${cli}`;
    if (cliScript[cli]) return [
      { id: 'install', title: '① CLI 설치', cmd: cliScript[cli][0], note: cliScript[cli][1] + ' 공식 설치 스크립트 · Node.js 필요 없음 · 설치 후 새 PowerShell 창에서 계속' },
      { id: 'login', title: '② 로그인', cmd: login[0], note: login[1] },
      { id: 'mcp', title: '③ MCP 등록', cmd: mcp, note: '이음 등록과 막을 도구 설정을 PC 연결 도구가 만들고 코드 연결·시험까지 함께 합니다' },
      { id: 'check', title: '④ 시험', cmd: `ieum-connect check ${k}`, note: '연결 정상이 나오면 완료' },
    ];
    return [
      { id: 'node', title: '① CLI 설치 · Node.js 확인', cmd: 'node -v',
        note: `v${cliNode[cli]} 이상이면 다음으로 · 없으면 winget install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements · 위의 바로 실행은 Node.js도 저절로 설치` },
      { id: 'install', title: '① CLI 설치', cmd: 'npm install -g ' + cliPackage[cli], note: '설치 후 새 PowerShell 창에서 계속' },
      { id: 'login', title: '② 로그인', cmd: login[0], note: login[1] },
      { id: 'mcp', title: '③ MCP 등록', cmd: connectGuide() ? `ieum-connect setup --roles ${k} --cli ${k}=${cli}` : mcp,
        note: connectGuide() ? 'ChatGPT Sites 협업실은 출입 열쇠가 필요해 PC 연결 도구가 대신 등록하고 이어 줍니다'
          : cli === 'gemini' ? '~/.gemini/settings.json 의 "mcpServers"에 추가 (gemini mcp add는 키를 파일에 풀어 씀)'
          : '키 값은 붙여 넣지 않음 · ieum-connect가 실행할 때 ' + env + '로 넣음 · 마법사가 이미 등록했으면 생략' },
      { id: 'check', title: '④ 시험', cmd: `ieum-connect check ${k}`, note: `${cli} mcp list 에 ${cli === 'codex' ? 'ieum_' : 'ieum-'}${k}가 보이면 등록 완료` },
    ];
  }
  function connectorManual(k) {
    const cli = cliOf(k), panel = 'ops-pc-manual-' + k;
    const options = cliNames.map((c) => `<option value="${c}" ${c === cli ? 'selected' : ''}>${h(cliLabel[c])}</option>`).join('');
    const steps = cliSteps(k).map((s) => `<li><b>${h(s.title)}</b>
        <div class="ac-command ops-cli-cmd" id="ac-cli-${k}-${s.id}">${h(s.cmd)}</div>
        <div class="ac-line">${action('명령 복사', 'clip', 'copy', 'flat', `data-target="ac-cli-${k}-${s.id}" aria-label="${name(k)} ${h(s.title)} 명령 복사"`)}<small>${h(s.note)}</small></div></li>`).join('');
    return `<details class="ops-pc-manual" data-panel="${panel}" ${expandedPanels.has(panel) ? 'open' : ''}>
      <summary>직접 설정</summary>
      <p>${name(k)} · <label>실행 도구 <select data-ac="clipick" data-role="${k}" aria-label="${name(k)} 실행 도구 선택">${options}</select></label></p>
      <div class="ops-pc-run">
        <p><b>바로 실행</b> · 설치 → 로그인 → 코드 연결 → 이음 등록 → 시험을 한 번에</p>
        <ul>
          <li>PC 연결 도구에서: 트레이 아이콘 → <b>비서</b> 또는 <b>설정</b> 탭 → ${name(k)} <b>연결하기·다시 설정</b> (없는 AI 도구는 설치하고 로그인 창까지 이어서 엽니다)</li>
          ${connectReady() ? `<li>창이 안 열리거나 막히면: <a class="ops-dl" href="/connect.cmd?role=${k}&amp;cli=${cli}" download="ieum-connect-${k}.cmd">배치 파일 받기</a>
            <small>받은 파일을 더블클릭 · ‘Windows의 PC 보호’가 뜨면 추가 정보 → 실행 · 명령 창에서 단계마다 진행이 보이고, 승인 코드는 ② 코드 입력 칸에 넣습니다</small></li>` : ''}
        </ul>
      </div>
      <details class="ops-pc-steps-each"><summary>명령어 하나씩 실행</summary>
      <ol class="ops-cli-steps">${steps}</ol>
      </details>
      <details class="ops-pc-config"><summary>PC 연결 도구 설정 파일 (선택)</summary>
        <p><code>ieum-connect init --origin ${h(location.origin)}</code> → 설정 파일에 아래 추가 → <code>ieum-connect pair ${k}</code> → ② 코드 입력</p>
        <div class="ac-command" id="ac-connector-${k}-toml">${h(connectorToml(k))}</div>
        <div class="ac-line">${action('설정 복사', 'clip', 'copy', 'flat', `data-target="ac-connector-${k}-toml"`)}${action('연결 키 만들기·확인', 'mcpconfig', 'lock', 'light', `data-value="${k}"`)}</div>
      </details>
    </details>`;
  }
  // Country code → short Korean name. Example: US → 미국, KR → 한국.
  function countryName(code) {
    if (typeof code !== 'string' || !/^[A-Z]{2}$/.test(code)) return '알 수 없음';
    if (code === 'KR') return '한국';
    try {
      return new Intl.DisplayNames(['ko'], { type: 'region' }).of(code) || code;
    } catch {
      return code;
    }
  }
  const pairRoleNote = { pickle: '전체 업무 열람·업무 등록 권한' };
  // 승인하면 끊기는 다른 PC의 연결. 예) ‘승인하면 OFFICE-PC의 피클 연결은 끊깁니다’
  const pairCut = (k) => { const x = pairPeek.replaces.find((r) => r.role === k); return x ? `승인하면 ${h(x.host)}의 ${name(k)} 연결은 끊깁니다` : ''; };
  function pairRequestBox() {
    if (!pairPeek) return '';
    const replaced = pairPeek.roles.filter((k) => pcKey(k) && !pairCut(k));
    const from = pairPeek.from || {};
    const where = [countryName(from.country), from.org ? h(from.org) : '', from.at ? stamp(from.at) : ''].filter(Boolean).join(' · ');
    const roleBox = (k) => `<label class="ops-pair-role"><input type="checkbox" id="ac-pair-role-${k}" data-ac="pairrole" data-role="${k}" ${pairPick.has(k) ? 'checked' : ''}>
        ${name(k)}${pairRoleNote[k] ? ` <small>${pairRoleNote[k]} · 꼭 필요할 때만</small>` : ''}${pairCut(k) ? ` <small class="ops-pair-cut">${pairCut(k)}</small>` : ''}</label>`;
    return `<div class="ops-pair-request" id="ac-pair-request" role="status">
      <p class="ops-pair-warn">메시지·전화로 받은 코드는 입력하지 마세요. 예: '지원 담당자인데 코드 입력해 주세요'</p>
      ${pairPeek.mismatch ? `<p class="ops-pair-alert" role="alert"><b>요청 위치 ${countryName(from.country)} · 지금 브라우저 ${countryName(pairPeek.here)}</b><br>
        직접 시작한 연결이 아니면 ‘취소’를 누르세요.</p>` : ''}
      <p><b>${pairPeek.host ? h(pairPeek.host) : '이름 없는 PC'}</b> <small class="ops-pair-unverified">(PC가 밝힌 이름 · 확인 안 됨)</small><br>
        ${h(pairPeek.roles.map(name).join('·'))} 연결을 요청합니다<br>
        <small>요청 위치 ${where} · 코드 ${h(pairPeek.code)}${replaced.length ? ' · PC가 쓰던 키 교체: ' + h(replaced.map(name).join('·')) : ''}<br>
        앱에 넣어 둔 키는 그대로입니다.</small></p>
      <fieldset class="ops-pair-roles"><legend>연결할 역할 (체크한 역할만 연결)</legend>${pairPeek.roles.map(roleBox).join('')}</fieldset>
      ${pairPeek.mcp ? `<label class="ops-pair-mcp"><input type="checkbox" id="ac-pair-mcp" data-ac="pairmcp" ${pairMcp ? 'checked' : ''}>
        연결 키도 함께 주기 (PC가 일을 읽고 올릴 때 씀)</label>` : '<small>이 PC는 할 일이 있는지 확인하는 조회 키만 받습니다.</small>'}
      <label class="ops-pair-mcp"><input type="checkbox" id="ac-pair-run" data-ac="pairrun" ${pairRun ? 'checked' : ''}>
        자동 실행도 이 PC가 맡기 (위에서 체크한 역할 · 서버와 앱 예약은 쉼)</label>
      <div class="ac-line">${command('연결 승인', 'pair-approve', 'lock', 'primary')}${command('취소', 'pair-cancel', '', 'flat')}</div>
    </div>`;
  }
  function connectorRow(k) {
    const d = Array.isArray(devices) && devices.find((x) => x.roles.includes(k));
    const [label, tone, why] = connectorState(k);
    const seen = d ? '최근 확인 ' + stamp(d.last_seen) + ' · ' + (d.cli[k] || cliOf(k)) : '연결된 PC 없음 · 기본 도구 ' + cliOf(k);
    return `<li class="ops-pc-role" id="ac-pc-role-${k}">
      <div class="ac-between"><span>${avatar(k)} <b>${name(k)}</b> <small>${h(seen)}</small></span>
        <span class="ac-badge ${tone}">${label}</span></div>
      ${why ? `<small class="ops-pc-why">${h(why)}</small>` : ''}
      ${connectorManual(k)}</li>`;
  }
  // ChatGPT Sites는 실행 파일을 배포할 수 없어 공개 설명서 사이트에서 받는 명령을 서버가 준다.
  const connectGuide = () => (Array.isArray(snapshot?.rest) && snapshot.rest.find((r) => typeof r?.connect_guide === 'string')?.connect_guide) || '';
  // Set by the server only when this site serves a wizard-capable ieum-connect.exe (not on ChatGPT Sites).
  const connectReady = () => Array.isArray(snapshot?.rest) && snapshot.rest.some((r) => r?.connect_ready === true);
  function pcInstall() {
    if (!connectReady() && connectGuide())
      return `<li><b>① 설치</b><p>시작 메뉴에서 PowerShell을 열고 아래 한 줄을 붙여 넣은 뒤 Enter를 누르세요.</p>
          <div class="ac-command" id="ops-pc-install">${h(connectGuide())}</div>
          <div class="ac-line">${action('명령 복사', 'clip', 'copy', 'light', 'data-target="ops-pc-install"')}</div>
          <p class="ops-pc-key"><b>처음 한 번, 사이트 출입 열쇠를 넣습니다</b><br>
            이 협업실은 ChatGPT에 있어서 PC 프로그램은 열쇠가 있어야 들어옵니다. 설치 창에 나오는 문구를 ChatGPT에 붙여 넣고, 받은 열쇠를 설치 창에 넣으세요.</p>
          <ul class="ops-tips"><li>열쇠는 PC의 설치 창에만 넣고, 협업실 화면이나 채팅에는 열쇠를 다시 적지 마세요.</li><li>다른 PC에도 같은 열쇠를 씁니다. 새로 만들면 앞 열쇠는 못 씁니다.</li><li>Windows 보호 화면이 나오면 ‘추가 정보 → 실행’을 누르세요.</li></ul></li>`;
    if (!connectReady())
      return `<li><b>① 설치</b><p>설치 파일을 준비하지 못했습니다. 협업실을 업데이트하면 나타납니다. 협업 운영 → 업데이트</p></li>`;
    const install = 'irm ' + location.origin + '/connect.ps1 | iex';
    return `<li><b>① 설치</b><p>PowerShell을 열고 아래 한 줄을 붙여 넣은 뒤 Enter를 누르세요.</p>
          <div class="ac-command" id="ops-pc-install">${h(install)}</div>
          <div class="ac-line">${action('명령 복사', 'clip', 'copy', 'light', 'data-target="ops-pc-install"')}
            <a class="ops-dl" href="/connect.cmd" download="ieum-connect.cmd">배치 파일 받기</a>
            <a class="inline-link" href="/downloads/ieum-connect.exe" download>실행 파일 직접 받기</a></div>
          <ul class="ops-tips"><li>배치 파일을 받아 두 번 눌러도 똑같이 설치됩니다.</li><li>Windows 보호 화면이 나오면 ‘추가 정보 → 실행’을 누르세요.</li><li>연결 창이 AI 도구 설치와 로그인까지 이어서 합니다.</li></ul></li>`;
  }
  // 비서 연결하기(ui/easy.js)의 승인 상자. 코드가 같은지만 보면 되도록 줄이고, 나머지 선택은 ‘자세히’에 둔다.
  // PC가 연결 키를 청했으면 그 키가 있어야 일을 하므로 미리 체크해 둔다(끌 수 있음).
  function easyApprove() {
    const p = pairPeek, from = p.from || {};
    const where = [from.country ? countryName(from.country) : '', from.org ? h(from.org) : ''].filter(Boolean).join(' · ');
    // 피클은 모든 업무를 보는 비서라 미리 체크하지 않고, 접어 두지도 않는다
    const wide = p.roles.filter((k) => pairRoleNote[k]);
    const box = (id, on, text, key, extra = '') => `<label class="ops-pair-mcp"><input type="checkbox" id="${id}" data-ac="${key}" ${extra} ${on ? 'checked' : ''}> <span>${text}</span></label>`;
    return `<div class="easy-approve" id="ac-pair-request" tabindex="-1" role="status">
      ${p.mismatch ? `<p class="ops-pair-alert" role="alert"><b>요청 위치 ${countryName(from.country)} · 지금 브라우저 ${countryName(p.here)}</b><br>직접 시작한 연결이 아니면 ‘취소’를 누르세요.</p>` : ''}
      <p>컴퓨터 창에도 이 코드가 보이나요?</p><strong class="easy-code">${h(p.code)}</strong>
      <p><b>${p.host ? h(p.host) : '이름 없는 PC'}</b> <small>(PC가 밝힌 이름 · 확인 안 됨)${where ? ' · ' + where : ''}<br>${h(p.roles.map(name).join('·'))} 연결 · 메시지나 전화로 받은 코드라면 ‘취소’를 누르세요</small></p>
      ${wide.map((k) => box('ac-pair-role-' + k, pairPick.has(k), `<b>${name(k)}${p.roles.length > 1 ? '도' : ''} 연결</b> · ${pairRoleNote[k]}을 줍니다. 내 컴퓨터일 때만 체크하세요${pairCut(k) ? '. ' + pairCut(k) : ''}`, 'pairrole', `data-role="${k}"`)).join('')}
      ${p.roles.filter((k) => !wide.includes(k) && pairCut(k)).map((k) => `<p class="ops-pair-cut">${pairCut(k)}</p>`).join('')}
      <div class="easy-row">${command('같아요 · 연결 승인', 'pair-approve', 'lock', 'primary', 'id="easy-approve"')}${command('취소', 'pair-cancel', '', 'flat')}</div>
      <details><summary>자세히</summary>
        ${p.roles.filter((k) => !wide.includes(k)).map((k) => box('ac-pair-role-' + k, pairPick.has(k), name(k) + ' 연결', 'pairrole', `data-role="${k}"`)).join('')}
        ${p.mcp ? box('ac-pair-mcp', pairMcp, '연결 키도 함께 주기 (PC가 일을 읽고 올릴 때 씀)', 'pairmcp') : ''}
        ${box('ac-pair-run', pairRun, '자동 실행도 이 PC가 맡기', 'pairrun')}</details></div>`;
  }
  const codeField = () => `<div class="ac-line ops-pair"><label>확인 코드 <input id="ac-pair-code" data-ac="paircode" inputmode="text" autocomplete="off" maxlength="9" placeholder="ABCD-2345" value="${h(pairCode)}"></label>
            ${command('확인', 'pair-peek', 'check', 'light')}</div>`;
  // 아직 쓸 수 있는 연결 요청. 15분이 지났으면 다음 목록을 받기 전이라도 없는 것으로 본다
  const pairNow = (k) => { const p = state?.agents?.find((a) => a.role === k)?.pair; return p && !(p.until <= flowNow()) ? p : null; };
  const resting = () => typeof ownerAway === 'function' && ownerAway();
  const easy = typeof connectEasy !== 'function' || typeof GUIDE === 'undefined' || !GUIDE.easy ? null : connectEasy({
    command_: command, facts: (k) => flowFacts(k, true), now: () => flowNow(), ready: () => !!snapshot, checked, failed: checkFailed, off: (k) => (state?.role_off || []).includes(k),
    onPc: (k) => connectorActive(k), resting: (k) => pcRole(k)?.state === 'rest', roomPaused: () => roomPaused(), pcHost: (k) => pcRole(k)?.d.host || '컴퓨터',
    // PC 연결 도구 없이 연결 키를 앱에 직접 넣어 하루 안에 쓴 비서
    keySeen: (k) => state?.agents?.find((a) => a.role === k)?.mcp_seen || 0,
    byKey: (k) => Array.isArray(devices) && !devices.some((d) => d.roles.includes(k)) && flowNow() - (state?.agents?.find((a) => a.role === k)?.mcp_seen || 0) < 86400,
    // 이 비서를 맡은 컴퓨터가 15분 넘게 소식이 없으면 그 이름. 연결을 해제했으면(키 없음) 빈 값
    pcAway: (k) => (Array.isArray(devices) && keyRow(k)?.revision && !pcRole(k) && devices.filter((d) => d.roles.includes(k)).map((d) => d.host || '다른 컴퓨터')[0]) || '',
    keyAt: (k) => keyRow(k)?.issued_at || 0,
    // after보다 뒤에 온 오류만. 예) 승인하기 전의 ‘승인을 받으세요’는 이미 지난 말이다
    pcError: (k, after = 0) => { const r = pcRole(k); return r?.state === 'error' && r.d.last_seen > after ? r.text || '확인 필요' : ''; },
    // 컴퓨터가 마지막으로 알려 온 때 · 켜고 끄는 스위치(꺼 둔 비서 줄에 쓴다)
    seen: (k) => pcRole(k)?.d.last_seen || 0, toggle: (k) => roleToggle(k, (state?.role_off || []).includes(k)),
    // 2단계 · 자동 실행: 비서 카드와 같은 판정(stepsOf)과 설정 순서의 지금 단계(flowModel). 아직 읽지 못했으면 null
    auto: (k) => {
      if (!snapshot) return null;
      const [label, , tone] = accessPath(k, state?.agents?.find((a) => a.role === k) || {});
      const t = stepsOf(k, { label, tone, note: '' }, preferredStatus(k))[1];
      return { state: t.state, label: t.label, via: cadence(k).via, step: flowModel(k)?.current?.id || '' };
    },
    // 예약이 있다고 했다. 설정 순서의 ‘예약 등록을 확인했어요’와 같다
    check: (k) => markFlow(k, 'schedule'),
    pcs: () => (Array.isArray(devices) ? devices : []).filter((d) => snapshot && snapshot.now - d.last_seen < 86400).map((d) => d.host || '이름 없는 컴퓨터'),
    notWindows: () => typeof navigator !== 'undefined' && !!navigator.userAgent && !/Windows/.test(navigator.userAgent),
    onPhone: () => onPhone(),
    pair: () => pairPeek, dropPair: () => { pairPeek = null; pairCode = ''; }, approveBox: easyApprove, codeField,
    pairBox: (k, say) => pairBox(k, pairNow(k), say), pairAt: (k) => pairNow(k),
    // 앱이 맡은 일을 쉬는 중인가. 새 키로 들어와도 업무는 받지 않는다
    appRests: (k) => roomPaused() || (state?.role_off || []).includes(k) || (!!chosen(k) && chosen(k) !== 'app'),
    // 비서가 번호를 띄우고 승인을 기다리는 중인가
    asking: (k) => pairWaiting(pairNow(k)),
    // 오래 만지지 않아 저절로 읽기를 쉬는 중인가
    asleep: resting,
    // 휴대폰으로 처음 열 때의 로그인 안내(ui/app.js phoneLogin). 패스키 협업실만 QR 옆에서 휴대폰을 등록한다
    passkey: () => !personalSite && !accessLogin,
    phoneNote: () => phoneLogin('') + (personalSite || accessLogin ? ' 로그인한 뒤 QR을 한 번 더 찍으세요.' : ''),
    // 새 키를 보여 주는 창이 아직 열려 있는가. 복사했는지는 닫은 뒤에 말한다
    keyOpen: () => keyStep && modal.open,
    withSubject: (k) => withSubject(k), withObject: (k) => withObject(k), withTopic: (k) => withTopic(k), clock: (t) => time(t).slice(-5), day: (t) => time(t),
    alerts: () => autorun?.roles?.dots?.events || null, duetRefused: () => cadence('duet').via === 'routine' && duetRefused(), waking: () => !!snapshot?.preferred?.duet?.connected, wokeBefore: () => duetBefore(),
    // 이 비서를 이음 서버에 맡길 수 있는가. 아직 모르면 null
    server: (k) => (lane(k) ? { ok: lane(k).server.ok, on: lane(k).server.ok && chosen(k) === 'server', last: k === 'dots' ? snapshot?.dots_cloud : null } : null),
    pcSteps: (k) => pcSteps({ k }),
  });
  // 할 일 카드를 화면 맨 위로. 사람이 다른 칸에 적고 있거나 비서의 자세한 설정을 펼쳐 두었으면 그대로 둔다
  function toTop() {
    if (!expanded.size && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) $('#ops-easy')?.scrollIntoView?.({ block: 'start' });
  }
  // 이어 하는 주소: 비서 · 길(app·pc·새 키·부르기) · 시작한 시각(36진수). ui/app.js의 operationHash와 같은 주소를 받는다
  const connectHash = /^#connect-(?:(pickle|duet|muse|dots|gemini|grok)(?:-(app|pc|key|wake|fix))?|(all)(?:-(pc))?)(?:-t([0-9a-z]{6,7}))?$/;
  // 방금 다시 읽은 서버 시각. 읽지 못했으면 0
  async function readNow() {
    const before = snapshot;
    await refresh();
    return snapshot !== before && !failures ? snapshot.now : 0;
  }
  // 연결 화면을 연다. 새 키·부르기는 먼저 다시 읽은 서버 시각부터 세고, 읽지 못하면 시작하지 않는다.
  // 예) 08:00에 다녀간 피클을 08:02에 부르면 08:02 뒤에 온 것만 ‘왔습니다’로 센다
  async function openEasy(k, way, at = 0, sure = false) {
    let from = at;
    if (easy.fixing(way) && (!at || !snapshot || failures)) {
      const now = await readNow();
      if (!live()) return;
      if (!now) from = null;
      else from = at || now;
    }
    // 끊긴 비서는 불러도 이음에 들어오지 못한다. 새로 연결하는 화면을 연다
    if (way === 'wake' && flowFacts(k).access.bad) { way = undefined; from = flowNow(); }
    if (from !== null && easy.wayFor(k, way, sure) === '') {
      easy.unstop();
      return click({ dataset: { value: 'flow-key', role: k } });
    }
    expanded.clear();
    if (from === null) easy.stop(k, way, at);
    else easy.open(k, way, from, sure);
    draw();
    $('#ops-easy')?.scrollIntoView?.({ block: 'start' });
    $('#easy-step')?.focus?.({ preventScroll: true });
    poll(); // 이제 도착을 기다린다. 앞에 잡아 둔 1분 뒤를 기다리지 않고 8초 뒤에 읽는다
  }
  // 모두 부르기(ui/easy.js): 다음 비서의 연결 화면을 연다. 남은 비서가 없으면(end) 비서 목록으로 돌아간다
  // 예) 듀엣이 들어옴 → ‘듀엣이 들어왔습니다. 다음은 닷츠’ → 닷츠 연결 화면
  async function callTo(to, came = '') {
    if (!to) return;
    if (came) toast(withSubject(came) + ' 들어왔습니다' + (to === 'end' ? '' : '. 다음은 ' + names[to]));
    if (to === 'end') return draw();
    await openEasy(to);
    if (onPhone()) await writeFirst(to);
  }
  // 새로 읽을 때마다 본다: 지금 연결하던 비서가 들어왔으면 다음 비서로 넘어간다
  const callOn = () => { const next = easy?.callNext(); return next ? callTo(next[0], next[1]).catch(() => {}) : undefined; };
  // 새 키를 만들겠다고 온 곳: 401 안내의 주소와 1.34.2의 휴대폰 QR(#operations-pickle-key).
  // 일부러 끊은 키면 새로 만들지 먼저 정해야 하므로 키 칸만 연다. 듀엣·제미나이는 키 칸과 만들기 창으로 간다
  async function newKey(k) {
    const last = (keyRow(k)?.stale || []).filter((s) => s.kind === 'rest').sort((a, b) => b.retired_at - a.retired_at)[0];
    const cell = !!last && !staleSwap.includes(last.retired_by);
    if (easy && !cell && easy.wayFor(k, 'key', true)) return openEasy(k, 'key', 0, true);
    await click({ dataset: { value: 'flow-key', role: k } });
    if (!cell) await click({ dataset: { value: 'rest-issue', role: k } });
  }
  // 휴대폰에서 QR 주소로 처음 열었거나 ‘연결하기’를 눌렀을 때만 피클에게 보낼 글을 한 번 미리 만든다. 방금 받은 연결 목록에도 요청이 없어야 한다.
  // 취소하거나 15분이 지났거나 새로 고친 뒤에는 사람이 ‘다시 보내기’를 누른다. 저절로 또 만들면 방금 보낸 글이 못 쓰게 된다
  let writingFirst = false; // 두 번 눌러도 글은 하나. 둘째 글이 첫째 글을 못 쓰게 한다
  async function writeFirst(k) {
    if (failures || writingFirst || !easy.mayWrite(k)) return;
    let made = null;
    writingFirst = true;
    easy.writing(true);
    try {
      const list = await api('connections', {});
      if (!live() || !Array.isArray(list?.agents)) return;
      state.agents = list.agents;
      if (easy.mayWrite(k)) made = await api('start', { role: k });
      if (made && live()) state.agents = state.agents.map((a) => (a.role === k ? { ...a, pair: { ticket: made.ticket, until: made.until, waiting: false } } : a));
    } catch (e) {
      toast(whyNot(e));
    } finally {
      writingFirst = false;
      easy.writing(false, made);
    }
    if (made) toTop(); // 글이 생겨 카드가 길어졌다. ‘피클에게 보내기’가 첫 화면에 보이게 한다
  }
  // PC 창이 연 주소(#operations-pc-ABCD2345)에서 코드를 받아 승인 화면을 띄운다. 승인은 소유자가 직접 누른다.
  async function fromPc() {
    // 휴대폰·다른 기기에서 이어 온 주소. 예) #connect-dots, #connect-dots-pc, #connect-all
    const [, one, oneWay, all, allWay, t] = (easy && connectHash.exec(location.hash)) || [], role = one || all;
    if (role && isOwner()) {
      globalThis.history?.replaceState(null, '', location.pathname + location.search + '#operations');
      // 하루보다 오래됐거나 5분 넘게 앞선 시각은 없던 것으로 본다. 만들어 둔 새 키를 이어서 넣는 주소는 그 키를 만든 때 그대로 받는다
      const at = t ? parseInt(t, 36) : 0;
      const fits = (at >= flowNow() - 86400 && at <= flowNow() + 300) || (oneWay === 'key' && at === appKey(one)?.issued_at);
      await openEasy(role, oneWay || allWay, fits ? at : 0);
      return writeFirst(role);
    }
    const plain = easy && /^#operations-pc-([A-Z0-9]{8})$/.exec(location.hash)?.[1];
    if (!plain || !isOwner()) return;
    globalThis.history?.replaceState(null, '', location.pathname + location.search + '#operations');
    pairCode = plain.slice(0, 4) + '-' + plain.slice(4);
    await peekPair(true);
    expanded.clear();
    if (pairPeek) easy.fromPc(pairPeek.roles, plain, pairPeek.from.at);
    draw();
    $('#ops-easy')?.scrollIntoView?.({ block: 'start' });
    poll();
  }
  // ③ PC 연결 도구 (선택 · PC 필요): 설치 → 코드 입력 → 역할 상태·직접 설정 → 연결된 PC 원격 관리.
  function pcPanel() {
    const on = connectorOrder.filter(connectorActive).length;
    return `<div class="ops-pc" id="ops-pc" tabindex="-1" aria-labelledby="ops-pc-title">
      <div class="ac-between"><h3 id="ops-pc-title">PC 연결 도구 · Windows</h3><span class="ac-badge ${on ? 'ac-good' : ''}">${on} / ${connectorOrder.length} 조회 중</span></div>
      <p>PC 한 대로 여섯 비서를 함께 실행합니다. PC가 켜져 있어야 합니다.</p>
      <details class="fold" data-panel="ops-pc-how" ${expandedPanels.has('ops-pc-how') ? 'open' : ''}><summary>어떻게 일하나요?</summary><ul>
        <li>정한 간격마다 이음을 확인하고, 할 일이 있을 때만 고른 AI 도구를 켭니다.</li>
        <li>쓸 수 있는 도구: Claude, Codex, Antigravity, Gemini, Grok Build, Muse Code</li>
        <li>없는 도구는 연결할 때 설치하고 로그인 창까지 열어 줍니다.</li>
        <li>사용 한도나 로그인 때문에 막히면 설치된 다른 도구가 대신하고, 결과에 ‘대신 실행’이라고 적습니다. 예) 닷츠의 Codex 한도 → Claude Code가 대신 실행</li></ul></details>
      <ol class="ops-pc-steps">
        ${pcInstall()}
        <li><b>② 코드 입력</b><p>PC 화면에 나온 8자리 코드를 넣으세요. 코드 하나로 여러 비서를 연결합니다.</p>
          ${easy?.approving() ? '<p>위 ‘비서 연결하기’에서 이어서 하세요.</p>' : codeField() + pairRequestBox()}</li>
        <li><b>③ 비서별 상태 · 직접 설정</b>
          <ul class="ops-pc-roles">${connectorOrder.map(connectorRow).join('')}</ul></li>
      </ol>
      ${devicePanel()}
    </div>`;
  }
  // 연결된 PC: name the PC reported (unverified), roles·CLI, version, last report, state, commands, recent runs.
  const runOutcome = { ok: '완료', error: '실패', timeout: '시간 초과', skipped: '건너뜀' };
  // 실패 이유(PC 도구 0.10.0부터)와 고치는 법. 예: '로그인 필요 → PC 창에서 로그인을 마친 뒤 지금 확인'
  const runWhy = {
    login: ['로그인 필요', 'PC 창의 비서 카드에서 ‘로그인’을 마친 뒤 ‘지금 확인’을 누르세요.'],
    quota: ['사용 한도', '한도가 풀리면 저절로 다시 합니다. 급하면 업무를 다른 비서에게 맡기세요.'],
    unsupported: ['로그인 방식 지원 종료', 'PC 창의 비서 카드에서 ‘로그인’을 눌러 다른 방식으로 바꾸세요. 예: 제미나이는 무료 API 키'],
    start: ['실행 도구를 켜지 못함', 'PC 창의 비서 카드에서 ‘다시 설정’을 눌러 실행 도구를 설치하세요.'],
    stopped: ['PC 도구가 꺼져 중단', 'PC 연결 도구가 켜져 있는지 확인하세요. 다음 확인 때 다시 합니다.'],
    unknown: ['그 밖의 오류', 'PC 창의 활동 기록에서 오류 내용을 확인하세요.'],
    timeout: ['시간 초과', '제한 시간 안에 끝나지 않았습니다. 업무를 나누거나 PC 창의 설정에서 제한 시간을 늘리세요.'],
    old: ['이유 기록 없음', 'PC 연결 도구를 0.10.0 이상으로 올리면 다음 실패부터 이유가 보입니다.'],
  };
  const whyOf = (r) => (r.outcome === 'timeout' ? 'timeout' : r.outcome !== 'error' ? null : Object.hasOwn(runWhy, r.reason) ? r.reason : 'old');
  // 비서마다 마지막으로 실제 실행한 것이 실패면 알려 준다. 건너뜀은 실행이 아니다.
  function runTrouble(d) {
    return d.roles.map((k) => {
      const last = d.runs.filter((r) => r.role === k && r.outcome !== 'skipped').sort((a, b) => runAt(b.at) - runAt(a.at))[0];
      const why = last && whyOf(last);
      return why ? `<p class="ops-run-why" role="status"><b>${name(k)} 실행 실패 · ${runWhy[why][0]} <small>${stamp(runAt(last.at))}</small></b> ${runWhy[why][1]}</p>` : '';
    }).join('');
  }
  const commandName = { pause: '일시 중지', resume: '다시 시작', check_now: '지금 확인', disconnect: '연결 해제' };
  const runAt = (v) => (Number.isFinite(v) ? v : typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Math.floor(Date.parse(v) / 1000) : null);
  function deviceState(d) {
    const quiet = (d.roles || []).length > 0 && d.roles.every((r) => (state.role_off || []).includes(r));
    if (snapshot && snapshot.now - d.last_seen >= 900) return quiet ? ['연락 없음 · 맡은 비서가 모두 꺼짐', ''] : ['연락 없음 15분+', 'ac-bad'];
    return d.paused ? ['일시 중지', ''] : ['실행 중', 'ac-good'];
  }
  function deviceCard(d) {
    const [label, tone] = deviceState(d), attrs = `data-device="${d.device}"`;
    const seen = snapshot && snapshot.now - d.last_seen < 900;
    const roles = d.roles.map((k) => {
      const st = pcRoleOn(d, k);
      return `<li>${avatar(k)} <b>${name(k)}</b> <small>${h(d.cli[k] || '—')}</small> <span class="ac-badge ${seen ? pcTone[st.state] || '' : ''}">${seen ? pcWord[st.state] : '확인 안 됨'}</span>${
        seen && st.text && st.text !== pcWord[st.state] ? ` <small>${h(st.text)}</small>` : ''}</li>`;
    }).join('') || '<li>역할 없음</li>';
    const runs = d.runs.slice(0, 10);
    return `<article class="ops-device" id="ac-device-${d.device}">
      <div class="ac-between"><span><b>${d.host ? h(d.host) : '이름 없는 PC'}</b> <small class="ops-pair-unverified">(PC가 밝힌 이름 · 확인 안 됨)</small></span>
        <span class="ac-badge ${tone}">${label}</span></div>
      <ul class="ops-device-roles" aria-label="맡은 비서">${roles}</ul>
      ${runTrouble(d)}
      <dl class="ac-log">
        <div><dt>버전</dt><dd>${d.version ? h(d.version) : '—'}</dd></div>
        <div><dt>최근 확인</dt><dd>${stamp(d.last_seen)} · ${countryName(d.country)}</dd></div>
      </dl>
      ${d.pending.length ? `<p class="ops-device-pending" role="status">대기 명령 · ${h(d.pending.map((c) => commandName[c.type] || '명령').join(', '))} · 다음 확인 때 적용됩니다(1~5분)</p>` : ''}
      <div class="ac-line ops-device-actions">
        ${command('지금 확인', 'device-cmd', 'refresh', 'light', attrs + ' data-type="check_now"')}
        ${d.paused ? command('다시 시작', 'device-cmd', '', 'light', attrs + ' data-type="resume"') : command('일시 중지', 'device-cmd', '', 'light', attrs + ' data-type="pause"')}
        ${command('연결 해제', 'device-ask', 'lock', 'flat', attrs + ' data-type="disconnect"')}
        ${command('목록에서 삭제', 'device-ask', '', 'flat', attrs + ' data-type="delete"')}
      </div>
      <small>명령은 다음 확인 때 적용됩니다(1~5분).</small>
      <details class="ops-device-runs" data-panel="ops-device-runs-${d.device}" ${expandedPanels.has('ops-device-runs-' + d.device) ? 'open' : ''}>
        <summary>최근 실행 ${runs.length}건</summary>
        ${runs.length ? `<table class="ops-runs"><thead><tr><th>시각</th><th>역할</th><th>결과</th><th>시간</th></tr></thead><tbody>${runs.map((r) => `<tr>
          <td>${stamp(runAt(r.at))}</td><td>${name(r.role) || '—'}</td><td>${h(runOutcome[r.outcome] || '기타')}${r.outcome === 'error' && whyOf(r) !== 'old' ? ' · ' + runWhy[whyOf(r)][0] : ''}</td><td>${Number.isInteger(r.seconds) ? r.seconds + '초' : '—'}</td></tr>`).join('')}</tbody></table>` : '<p>아직 실행 기록이 없습니다.</p>'}
      </details>
    </article>`;
  }
  function devicePanel() {
    if (!Array.isArray(devices))
      // ‘새로고침하세요’ 대신 그 자리에 단추 하나. 저장소가 쉬는 중이면 화면 위 띠가 까닭을 말한다
      return '<section class="ops-devices" id="ac-devices"><h3>연결된 PC</h3><p>연결된 PC 목록을 불러오지 못했습니다.</p>' + command('다시 읽기', 'refresh', 'refresh', 'flat', 'aria-label="연결된 PC 목록 다시 읽기"') + '</section>';
    return `<section class="ops-devices" id="ac-devices" aria-label="연결된 PC">
      <h3>연결된 PC · ${devices.length}대</h3>
      ${devices.length ? devices.map(deviceCard).join('') : '<p>아직 연결된 PC가 없습니다. PC 연결 도구가 처음 확인하러 오면 여기에 나옵니다.</p>'}
    </section>`;
  }
  function connectorCard(k) {
    const r = keyRow(k);
    if (!r) return '';
    const [label, tone] = connectorState(k);
    return `<article class="ac-rest-role ops-connector" id="ac-connector-${k}">
      <div class="ac-between"><h3>PC 연결 도구</h3><span class="ac-badge ${tone}">${label}</span></div>
      <p>PC 하나가 연결과 확인, 실행을 모두 맡습니다. PC가 켜져 있어야 합니다.</p>
      <p>PC에 확인 코드(예: ABCD-2345)가 보이면 ‘PC 연결·관리 → ② 코드 입력’에 넣고 ‘확인’ → ‘연결 승인’을 누르세요.${pcKey(k) ? ' 다시 연결하면 PC가 쓰던 키만 새로 바뀌고, 앱에 넣어 둔 키는 그대로입니다.' : ''}</p>
      <div class="ac-line">${command('PC 연결 도구로 이동', 'pc-open', 'link', 'light', `data-role="${k}"`)}</div>
      <dl class="ac-log">
        <div><dt>최근 조회</dt><dd>${stamp(r.last_poll)}</dd></div>
        <div><dt>조회 횟수</dt><dd>${Number.isInteger(r.polls) ? r.polls + '회' : '—'}</dd></div>
        <div><dt>최근 대기</dt><dd>${r.last_poll && Number.isInteger(r.last_ready) ? r.last_ready + '건' : '—'}</dd></div>
      </dl></article>`;
  }
  // Which method actually runs a role, and how often. The probe dialog, step cards and badges all read this,
  // so the title, badge and hint always name the same cadence. Example: 닷츠 ChatGPT 예약 → 1시간.
  const every = (m) => (m >= 1440 ? '하루' : m >= 60 ? m / 60 + '시간' : m + '분');
  function cadence(k) {
    const pick = chosen(k);
    const cloudOn = k === 'dots' && (autorun?.roles?.dots?.mode === 'cloud' ? autorun.roles.dots.enabled : snapshot?.dots_cloud?.enabled);
    if (pick === 'server' ? k === 'dots' : !pick && cloudOn) return cadenceOf(k, 'cloud', (lane(k)?.server_interval || 300) / 60);
    // ieum-connect polls at the interval the owner picked (worker/runner.js): 기본 닷츠 1시간 · 그 외 5분.
    if (pick ? pick === 'pc' : connectorActive(k)) return cadenceOf(k, 'pc', pcPace(k) / 60);
    return cadenceOf(k, pick === 'app' && k === 'duet' ? 'self' : 'app');
  }
  // 정해진 방식의 이름과 기록이 남는 곳. 테스트 창은 시작할 때의 방식을 그대로 보여 준다(서버의 routeWay와 같은 이름).
  function cadenceOf(k, via, m) {
    if (via === 'cloud') return { via, minutes: m, title: '클라우드 실행 · ' + every(m), where: '서버 자동 실행 기록' };
    if (via === 'pc') return { via, minutes: m, title: 'PC 연결 도구 · ' + (pcLined(k) ? '일이 생기면 바로' : every(m)), where: 'PC 트레이 상태와 로그' };
    if (via === 'self') return { via, minutes: 0, title: 'Claude 앱에서 직접 요청', where: 'Claude 대화 기록' };
    return appCadence(k);
  }
  // 앱 기본 방식 고정값(다른 방식이 켜져 있어도 바뀌지 않음). ② ‘앱 기본 방식’ 카드 제목에 쓴다.
  function appCadence(k) {
    if (k === 'duet') return { via: 'routine', minutes: 0, title: 'Claude Code API 트리거 · 루틴 호출', where: 'Claude 루틴 실행 기록' };
    // 앱 예약의 실제 최소 주기: ChatGPT 1시간(이음 앱 연결 도구로 조회) · 피클 앱 매일(1회·매일·매주·매월) · 뮤즈 목표 5분.
    if (k === 'dots') return { via: 'app', minutes: 60, title: 'ChatGPT 예약 · 1시간 · 이음 앱 연결 조회', where: 'ChatGPT 예약 작업 기록' };
    if (k === 'pickle') return { via: 'app', minutes: 1440, title: 'REST API 폴링 · 매일 · 피클 앱 예약', where: '피클 앱의 예약 작업 기록' };
    // 제미나이: Gemini 앱 연결(/mcp)을 대화나 예약 작업(지원 시)이 부른다. 예) 매일 09:40 · 이음 제미나이 조회.
    if (k === 'gemini') return { via: 'app', minutes: 1440, title: 'Gemini 앱 연결 · 직접 요청 · 예약 작업(선택)', where: 'Gemini 대화·예약 작업 기록' };
    // 그록: Grok 앱 커넥터(/mcp)를 대화나 예약 작업(Tasks, 지원 시)이 부른다. PC 연결 도구에서는 Grok Build(유료)나 Claude 등이 실행한다.
    if (k === 'grok') return { via: 'app', minutes: 1440, title: 'Grok 앱 연결 · 직접 요청 · 예약 작업(선택)', where: 'Grok 대화·예약 작업 기록' };
    return { via: 'app', minutes: 5, title: 'REST API 폴링 · 5분 · 뮤즈 앱 예약', where: '뮤즈 앱의 예정 작업 기록' };
  }
  // 카드와 ‘지금 상태’에 쓰는 쉬운 말. 기술 이름(REST·API)은 접힌 방식별 설정에만 쓴다.
  const plainAccess = { pickle: '피클 전용 브라우저', duet: 'Claude에서 승인', muse: '뮤즈 앱에서 승인', dots: 'ChatGPT 앱 연결', gemini: 'Gemini 앱 연결', grok: 'Grok 앱 연결' };
  const plainStart = { pickle: '하루 한 번 확인 · 피클 앱 예약', duet: '새 일이 생기면 이음이 Claude를 부름', muse: '5분마다 확인 · 뮤즈 앱 예약', dots: '1시간마다 확인 · ChatGPT 예약', gemini: 'Gemini 앱에서 직접 요청 · 예약은 선택', grok: 'Grok 앱에서 직접 요청 · 예약은 선택' };
  function plainCadence(k) {
    const c = cadence(k);
    return c.via === 'cloud' ? '이음 서버가 ' + every(c.minutes) + '마다 확인' : ['pc', 'self'].includes(c.via) ? c.title : plainStart[k];
  }
  // ② 자동 실행 방식: 앱 기본 방식(추천) → 서버 자동 실행 → PC 연결 도구(선택, 맨 뒤·기본 접힘).
  function methodChooser(k, native) {
    const cloud = k === 'dots' ? snapshot?.dots_cloud : null, pick = chosen(k);
    // 듀엣 루틴은 PC와 별개로 돈다. 피클·뮤즈·닷츠의 REST 기록은 PC 도구도 남기므로 PC가 돌면 앱 방식으로 세지 않는다.
    const nativeOn = (() => { const st = preferredStatus(k); return st?.tone === 'ac-good' && (k === 'duet' || !connectorActive(k)); })();
    const items = [
      { id: 'app', title: '앱 기본 방식 · ' + plainStart[k],
        meta: { pickle: '추천 · PC와 키가 필요 없음', duet: '추천 · PC가 필요 없음', muse: '추천 · PC가 필요 없음', dots: '추천 · PC와 키가 필요 없음 · 1시간보다 자주는 안 됨', gemini: 'PC와 키가 필요 없음', grok: 'PC와 키가 필요 없음' }[k], on: pick ? pick === 'app' || (pick === 'server' && k === 'duet') : nativeOn, body: native },
      ...(cloud ? [{ id: 'cloud', title: '서버 자동 실행 · 클라우드', meta: '5분마다 확인 · PC와 앱 없이 Workers AI 모델이 처리', on: pick ? pick === 'server' : !!cloud.enabled, body: dotsCloudCard() }] : []),
      // PC 연결 도구는 여섯 비서 모두 연결·조회·실행을 맡는다(그록은 Grok Build가 유료라 기본은 Claude Code가 대신 실행).
      { id: 'pc', title: 'PC 연결 도구 (공통)', meta: k === 'grok' ? '선택 · PC가 켜져 있어야 함 · Grok Build(유료)나 Claude Code 등이 실행' : '선택 · PC가 켜져 있어야 함 · 원래 AI 도구가 막히면 다른 도구가 대신 실행', on: pick ? pick === 'pc' : connectorActive(k), body: connectorCard(k) },
    ].filter((x) => x.body);
    const opened = items.some((y) => expandedPanels.has('ops-choice-' + k + '-' + y.id));
    // 앱 방식의 할 일은 바로 위 ‘설정 순서’에 있으므로 접어 둔다(같은 복사 단추가 두 번 나오지 않게).
    const flow = !!flowModel(k);
    const lead = items.find((x) => x.on && x.id !== 'pc') || items[0];
    return `<div class="ops-choices" role="list" aria-label="${name(k)} 자동 실행 방식">${items.map((x) => {
      const panel = 'ops-choice-' + k + '-' + x.id;
      const open = opened ? expandedPanels.has(panel) : x.id !== 'pc' && (flow ? x.on && x.id !== 'app' : x === lead);
      return `<details class="ops-choice${x.on ? ' on' : ''}" role="listitem" data-panel="${panel}" data-way="${x.id}" ${open ? 'open' : ''}>
        <summary><span><b>${h(x.title)}</b><small>${h(x.meta)}</small></span><span class="ac-badge ${x.on ? 'ac-good' : ''}">${x.on ? '사용 중' : pick ? '쉼' : x.id === 'pc' ? '선택 사항' : '선택'}</span></summary>
        ${x.body}</details>`;
    }).join('')}</div>`;
  }
  function restStatus(row) {
    // Compare polls first. A more recent connection test does not prove the
    // schedule is running and must not replace a prior run or reset a delay.
    // 닷츠는 기존 인증(native) REST 경로가 없다. 서버가 빈 native 행을 보내도 키 기록만 본다.
    const native = row.role === 'dots' ? null : row.native;
    const useNative = native && (native.last_poll
      ? native.last_poll >= (row.last_poll || 0)
      : !row.last_poll && native.last_test && native.last_test >= (row.last_test || 0));
    const recent = useNative ? native : row;
    const source = useNative ? '기존 인증' : row.revision ? '조회 키' : '';
    const status = (text, tone) => [text + (source ? ' · ' + source : ''), tone, recent];
    if (!source) return status(native ? '첫 시험 대기' : '키 미발급', '');
    if (!recent.last_poll) return status(recent.last_test ? '시험 확인 · 첫 조회 대기' : '첫 조회 대기', 'ac-current');
    if (snapshot.now - recent.last_poll > pollLimit(row.role)) return status('조회 지연', 'ac-bad');
    return status('조회 기록 있음', 'ac-good');
  }
  function restMetrics(row, recent) {
    const delta = recent.previous_poll && recent.last_poll >= recent.previous_poll ? recent.last_poll - recent.previous_poll : null;
    const gap = delta == null ? '두 번 조회 후 표시' : [
      delta >= 60 && Math.floor(delta / 60) + '분',
      (delta % 60 !== 0 || !delta) && (delta % 60) + '초',
    ].filter(Boolean).join(' ');
    return `<dl class="ac-log">
        <div><dt>최근 정기 조회</dt><dd>${stamp(recent.last_poll)}</dd></div>
        <div><dt>직전 정기 조회</dt><dd>${stamp(recent.previous_poll)}</dd></div>
        <div><dt>두 조회 사이</dt><dd>${gap}</dd></div>
        <div><dt>최근 연결 확인</dt><dd>${stamp(recent.last_test)}</dd></div>
        <div><dt>정기 조회 횟수</dt><dd>${Number.isInteger(recent.polls) ? recent.polls + '회' : '—'}</dd></div>
        <div><dt>최근 업무·토론 차례</dt><dd>${recent.last_poll && Number.isInteger(recent.last_ready) ? recent.last_ready + '건' : '—'}</dd></div>
        ${row.role === 'dots' ? `<div><dt>최근 ChatGPT 예약 조회</dt><dd>${stamp(scheduledCheck('dots'))}</dd></div>`
          : askable(row.role) ? `<div><dt>최근 앱 연결 조회</dt><dd>${stamp(latest(...appChecks(row.role)))}</dd></div>` : ''}
      </dl>`;
  }
  const restLate = (k) => `<p class="ac-rest-late">최근 조회 후 ${k === 'dots' ? '65분' : k === 'pickle' && !connectorActive(k) ? '26시간' : Math.round(pollLimit(k) / 60) + '분'}이 지났습니다. 앱의 예약 주기(${k === 'dots' ? '1시간' : k === 'pickle' && !connectorActive(k) ? '매일' : every((pollLimit(k) - 60) / 60)})와 실행 기록을 확인하세요.</p>`;
  const restDual = (row) => row.native && row.role !== 'dots' && row.revision && (row.native.last_poll || row.native.last_test)
    ? `<p>기존 인증 · 최근 조회 ${stamp(row.native.last_poll)} · 시험 ${stamp(row.native.last_test)}<br>조회 키 · 최근 조회 ${stamp(row.last_poll)} · 시험 ${stamp(row.last_test)}</p>` : '';
  const restHandoff = { pickle: '처리할 일이 있으면 승인된 전용 브라우저로 이어갑니다.', dots: '처리할 일이 있으면 앱 연결(/mcp)로 이어갑니다.', gemini: '처리할 일이 있으면 앱 연결(/mcp)로 이어갑니다.', grok: '처리할 일이 있으면 앱 연결(/mcp)로 이어갑니다.',
    muse: '처리할 일이 있으면 업무용 OAuth로 이어갑니다. 배정된 내용을 이음에 자동 게시합니다.' };
  function restCard(row, embedded = false) {
    const k = row.role, label = name(k), attrs = `data-role="${k}"`;
    const [text, tone, recent] = restStatus(row);
    const copy = (caption, key, style = 'light') => action(caption, 'clip', 'copy', style,
      `aria-label="${label} ${caption}" data-target="ac-rest-${k}-${key}"`);
    // 협업 운영 ② 앱 기본 방식: 설정은 위 ‘설정 순서’ 한 곳에서 하고, 여기는 메시지 복사와 접힌 실행 기록만 둔다.
    // 예: 닷츠 → 'ChatGPT 예약 · 1시간 · 이음 앱 연결 조회' · 지금 할 일 4단계 · [메시지 복사] · ▸ 실행 기록
    if (embedded) {
      const st = preferredStatus(k) || { label: text, tone };
      const flow = flowModel(k), now = flow?.steps.find((s) => s.state === 'now' || s.state === 'bad');
      const logPanel = 'ops-restlog-' + k;
      const logOpen = expandedPanels.has(logPanel) || (st.tone === 'ac-bad' && !(typeof collapsedPanels !== 'undefined' && collapsedPanels.has(logPanel)));
      return `<article class="ac-rest-role" id="ac-rest-card-${k}" tabindex="-1">
      <div class="ac-between"><h3>${h(appCadence(k).title)}</h3><span class="ac-badge ${st.tone || ''}">${h(st.label)}</span></div>
      <p>${restHandoff[k]}</p>
      <p class="ops-muted">${now ? `위 ‘설정 순서’ ${now.n}단계 · ${h(now.title)}부터 이어서 하세요.` : flow ? '설정 순서를 모두 마쳤습니다.' : ''}</p>
      <div class="ac-line">${copy('메시지 복사', 'prompt', now?.id === 'message' ? 'primary' : 'light')}${command('설정 순서 보기', 'flow', '', 'flat', attrs)}</div>
      <div class="ac-command" id="ac-rest-${k}-prompt" hidden>${h(row.prompt)}</div>
      <details class="ac-rest-log" data-panel="${logPanel}" ${logOpen ? 'open' : ''}>
        <summary>실행 기록 · 최근 정기 조회 ${stamp(latest(recent.last_poll, scheduledCheck(k)))}</summary>
        ${restMetrics(row, recent)}${tone === 'ac-bad' ? restLate(k) : ''}${restDual(row)}
      </details></article>`;
    }
    return `<article class="ac-rest-role" id="ac-rest-card-${k}" tabindex="-1">
      <div class="ac-between"><h3>${avatar(k) + ' ' + label}</h3><span class="ac-badge ${tone}">${text}</span></div>
      <p>${restHandoff[k]}</p>
      ${restMetrics(row, recent)}
      ${tone === 'ac-bad' ? restLate(k) : ''}
      ${restDual(row)}
      <details class="ac-rest-key" ${row.app ? 'open' : ''}>
      <summary>대체 수단 · 전용 조회 키</summary>
      <p>${k === 'dots' ? '헤더를 붙일 수 있는 앱에서만 사용하세요. ChatGPT 예약은 키 없이 앱 연결로 조회합니다.' : '기존 인증으로 조회할 수 없고 앱이 보안 헤더를 지원할 때만 사용하세요.'} 키는 보안 설정에만 저장하세요.</p>
      <div class="ac-line">
        ${command(row.app ? '새 키로 바꾸기' : '새 키 만들기', 'rest-issue', 'lock', row.app ? 'light' : 'primary', attrs)}
        ${copy('설정 문구 복사', 'prompt', row.app ? 'primary' : 'light')}
        ${row.app ? command('키 해제', 'rest-revoke', '', 'flat', attrs) : ''}
      </div>
      <div class="ac-command" id="ac-rest-${k}-prompt" hidden>${h(row.prompt)}</div>
      <div class="ac-rest-address">
        <small>${row.app ? '키 발급 · ' + stamp(row.app.issued_at) + ' · ' : ''}예약용 GET</small>
        <code id="ac-rest-${k}-poll">${h(row.url)}</code>
        <code id="ac-rest-${k}-test" hidden>${h(row.url.replace(/\/poll$/, '/check'))}</code>
        <div class="ac-line">${copy('시험 주소 복사', 'test')}${copy('예약 주소 복사', 'poll')}</div>
      </div></details></article>`;
  }
  // ---- 설정 순서: 비서마다 ‘이음 연결 → 메시지 → 시험 → 예약 → 도착 확인’을 한 흐름으로 ----
  // 단계 문구(제목·할 일·예시)는 GUIDE.setupFlow 한 곳에서 오고(/guide·안내서와 같음), 완료 여부는 이음이 받은 실제 기록으로 판정한다.
  // 예: 닷츠 1 이음 연결 ✓ → 2 메시지 ✓ → 3 연결 확인 도착 ✓ 12:05 → 4 ChatGPT 예약 확인(지금 할 일) → 5 예약 조회 도착(대기)
  // 상태: done(완료) · now(지금 할 일, 하나만 펼침) · sent(내가 할 일은 했고 기록을 기다림) · option(선택, 건너뛰어도 됨) · wait(대기) · bad(조치 필요, 펼침)
  // 예: 그록 메시지 복사 → 2단계 '복사함' → 3단계가 지금 할 일('도착 기다리는 중') → ieum_checkin 도착 → 2·3단계 ✓
  // 복사·확인 표시는 이 브라우저에만 두고(비밀값 없음), 기다릴 시간이 지나도 기록이 없으면 그 단계로 되돌린다.
  const flowMarkKey = 'ieum-flow-marks';
  let flowMarks = {};
  try { flowMarks = JSON.parse(localStorage.getItem(flowMarkKey)) || {}; } catch {}
  const flowNow = () => snapshot?.now || Math.floor(Date.now() / 1000);
  const flowMark = (k, step) => {
    const at = flowMarks[k + ':' + step];
    return at && flowNow() - at < (step === 'schedule' ? Math.max(3600, appPollLimit(k)) : 3600) ? at : null;
  };
  function markFlow(k, step) {
    flowMarks[k + ':' + step] = flowNow();
    try { localStorage.setItem(flowMarkKey, JSON.stringify(flowMarks)); } catch {}
    repaintStatus();
    poll();
  }
  // 복사 버튼(app.js 'clip')이 알려 준다. 설정 순서의 문구가 아니면 null → 기본 안내.
  function flowCopied(target) {
    const [, a, b] = /^(?:ops-flow-([a-z]+)-(?:msg|keymsg)|ac-rest-([a-z]+)-prompt)$/.exec(target || '') || [], k = a || b;
    if (target === 'ops-flow-duet-routine') {
      markFlow('duet', 'routine');
      return '듀엣 루틴의 지침 칸에 붙여 넣으세요. 다음은 API 트리거입니다.';
    }
    if (!k || !flowSpec(k)?.steps.some((s) => s.id === 'message')) return null;
    markFlow(k, 'message');
    return name(k) + ' 대화에 붙여 넣으세요. 도착하면 자동으로 다음 단계로 넘어갑니다.';
  }
  const flowSpec = (k) => (typeof GUIDE !== 'undefined' && GUIDE.setupFlow?.roles?.[k]) || null;
  // appOnly: PC 도구가 쓰는 키(조회 키·연결 키)의 기록을 빼고 앱에서 온 것만 본다. PC가 꺼졌다고 그 기록이 앱의 것이 되지는 않는다
  function flowFacts(k, appOnly = false) {
    const all = state?.agents?.find((a) => a.role === k) || panel(k) || {};
    const conn = appOnly ? { ...all, mcp_issued: null, mcp_seen: null } : all;
    const row = keyRow(k) || {};
    // PC 연결 도구는 따로 받은 키를 쓰므로, 앱에 넣은 키의 기록만 앱 예약의 증거로 본다.
    const key = row.app || {};
    const native = k === 'dots' ? {} : row.native || {};
    const [label, at, tone] = accessPath(k, conn);
    const poll = latest(native.last_poll, key.last_poll, scheduledCheck(k));
    // 닷츠·제미나이·그록 시험 = 메시지의 ieum_checkin 한 번(앱 연결의 통합 조회 기록). 연결 확인 문구(ieum_next_dots)와 구분된다.
    const app = appChecks(k), test = latest(native.last_test, key.last_test, poll, ...app);
    // 정기 조회가 두 번 이상 왔는지. 첫 한 번은 수동으로 연 링크일 수 있어 ‘예약 확인’까지만 본다.
    // 예: 피클 09:00 첫 조회 → ④ 완료 · ⑤ ‘첫 조회 도착 · 다음 예약 대기’ → 다음 날 09:00 → ⑤ 완료
    const repeated = k === 'dots'
      ? appChecks('dots', true).length >= 2 || !!key.previous_poll || key.polls >= 2
      // 제미나이·그록은 예약 없이 직접 요청해도 된다 → 10분 넘게 떨어진 조회 두 번. 설정 대화에서 연달아 부른 것은 한 번으로 본다.
      : (askable(k) && Math.max(0, ...app) - Math.min(...app) >= 600) || !!native.previous_poll || native.polls >= 2 || !!key.previous_poll || key.polls >= 2;
    return { conn, row, poll, test, app: latest(...app), asked: latest(native.last_test, native.last_poll), repeated, access: { label, at, ok: tone === 'ac-good', bad: tone === 'ac-bad' } };
  }
  function flowModel(k) {
    const spec = flowSpec(k);
    if (!spec) return null;
    const f = flowFacts(k), d = snapshot?.preferred?.duet || {}, work = lastWork(k);
    const museOAuth = k === 'muse' && !!f.conn.muse_oauth_work?.authorized_at;
    // 설정 순서는 앱 예약만 본다 → PC 도구가 켜져 있어도 앱 예약 주기로 판정. 예: 피클 매일 → 26시간
    // 제미나이·그록은 예약이 멈춰도 그 뒤 직접 요청이 왔으면 멈춘 것이 아니다.
    const last = askable(k) ? latest(f.poll, f.app) : f.poll;
    const slow = !!f.poll && !!snapshot && snapshot.now - last > appPollLimit(k);
    const duetBad = k === 'duet' && preferredStatus('duet')?.tone === 'ac-bad' ? preferredStatus('duet').label : '';
    const checks = {
      connect: () => ({ done: f.access.ok, bad: f.access.bad && f.access.label, note: f.access.label + (f.access.at ? ' · ' + stamp(f.access.at) : '') }),
      key: () => (museOAuth ? { done: true, note: '업무 OAuth 사용 · 키 불필요' }
        : f.row.app ? { done: true, note: '키 발급 ' + stamp(f.row.app.issued_at) } : { done: false }),
      message: () => ({ done: !!f.test, note: '연결 확인이 도착함' }),
      test: () => (k === 'duet'
        // 정상 성공은 서버가 'accepted'(루틴 세션 생성 확인)로 남긴다. 'http_200_seen'은 본문 미확인 200 + 같은 요청 조회.
        ? { done: ['accepted', 'http_200_seen'].includes(d.last_outcome) || !!work, bad: duetBad,
          note: d.last_outcome === 'accepted' ? 'HTTP 200 · 루틴 세션 생성 확인 ' + stamp(d.last_attempt)
            : d.last_matched_check ? 'HTTP 200 · 조회 확인 ' + stamp(d.last_matched_check) : '처리 기록으로 확인' }
        : { done: !!f.test, waiting: '도착 기다리는 중', note: (appVia[k] ? '최근 앱 연결 조회 ' : '최근 연결 확인 ') + stamp(f.test) + ' 도착' }),
      schedule: () => ({ done: !!f.poll, note: '첫 예약 조회 ' + stamp(f.poll) }),
      confirm: () => ({ done: f.repeated || (askable(k) && !!f.test && !!work), bad: slow && '조회 지연 · 앱 예약 확인', waiting: '첫 예약 조회 기다리는 중',
        pending: f.poll ? '첫 조회 도착 · 다음 예약 대기' : askable(k) && f.test && '첫 조회 확인 · 10분 뒤 한 번 더',
        note: (askable(k) ? '최근 조회 ' : k === 'dots' ? '최근 예약 조회 ' : '최근 정기 조회 ') + stamp(last) + ' 도착' }),
      routine: () => ({ done: !!d.connected, note: '루틴 연결됨' }),
      trigger: () => ({ done: !!d.connected, bad: d.ready === false && '호출 서버 설정 필요',
        note: 'API 트리거 연결됨' + (d.enabled === false ? ' · 자율 협업 꺼짐' : '') }),
      work: () => ({ done: !!work, note: '최근 처리 ' + stamp(work) }),
    };
    const sentLabel = { message: '복사함 · 붙여 넣기', routine: '복사함 · 루틴에 붙여 넣기', schedule: '확인함 · 첫 조회로 완료' };
    let reached = false, sent = false;
    const steps = spec.steps.map((s, i) => {
      const r = (checks[s.id] || (() => ({ done: false })))();
      const st = r.bad ? 'bad' : r.done ? 'done' : reached ? 'wait' : s.optional ? 'option' : sentLabel[s.id] && flowMark(k, s.id) ? 'sent' : 'now';
      if (st === 'now' || st === 'bad') reached = true;
      const label = st === 'done' ? r.note || '완료' : st === 'bad' ? r.bad : st === 'now' ? r.pending || (sent && r.waiting) || '지금 할 일'
        : st === 'sent' ? sentLabel[s.id] : st === 'option' ? '선택 · 건너뛰어도 됨' : '대기';
      if (st === 'sent') sent = true;
      return { ...s, n: i + 1, state: st, label };
    });
    const done = steps.filter((s) => s.state === 'done').length;
    // 선택 단계는 실제로 했을 때만 개수에 넣는다. 예: 그록 직접 요청 4 / 4 · 예약까지 쓰면 5 / 5
    const total = steps.filter((s) => !s.optional || s.state === 'done').length;
    const current = steps.find((s) => s.state === 'now' || s.state === 'bad') || null;
    return { k, spec, steps, done, total, current, complete: done === total, museOAuth, facts: f };
  }
  // 한 단계에 필요한 것만: 메시지 하나 또는 주소 하나, 그 단계의 버튼 하나.
  function flowCopy(k, caption, id, value, style = 'light') {
    return value ? `${action(caption, 'clip', 'copy', style, `aria-label="${name(k)} ${caption}" data-target="${id}"`)}<span class="ac-command" id="${id}" hidden>${h(value)}</span>` : '';
  }
  // 키를 넣을 곳. 예: 피클 → 피클 앱 ‘비밀 정보’
  const keyPlace = (k) => { const at = typeof GUIDE === 'undefined' ? null : GUIDE.easy?.fix?.key?.place; return at?.[k] || at?.other || '앱의 보안 설정'; };
  function flowKey(k) {
    const row = keyRow(k), held = appKey(k);
    if (!row) return '';
    const attrs = `data-role="${k}"`, base = row.url.replace(/\/poll$/, '');
    // 키 경로 전용 메시지(피클·닷츠). 뮤즈는 기본 메시지에 키 경로가 들어 있다.
    const keyMsg = typeof PROMPTS === 'undefined' ? '' : PROMPTS[k]?.recommendedKey || '';
    return `<div class="ops-flow-key">
      <p>${held ? '키 발급 ' + stamp(held.issued_at) + (held.expires_at ? ' · 쓰지 않으면 ' + stamp(held.expires_at) + ' 만료' : '') : '발급 전 · 키는 발급 직후 한 번만 보여 줍니다(지문/PIN 본인 확인).'}${pcKey(k) ? '<br>PC 연결 도구는 따로 받은 키를 씁니다. 여기서 만들거나 바꿔도 PC 연결은 그대로입니다.' : ''}</p>
      <div class="ac-line">${command(held ? '새 키로 바꾸기' : '새 키 만들기', 'rest-issue', 'lock', held ? 'light' : 'primary', attrs)}${held ? command('키 해제', 'rest-revoke', '', 'flat', attrs) : ''}</div>
      <small>헤더 한 곳에만 · Authorization: Bearer [보안 설정에 저장한 키] 또는 X-Ieum-Key: [보안 설정에 저장한 키] · 주소에 키를 붙이면 거부(400)</small>
      <p class="ops-flow-addr"><span>키용 시험 GET <code>${h(base + '/check')}</code></span><span>키용 예약 GET <code>${h(row.url)}</code></span></p>
      <div class="ac-line">${flowCopy(k, '키용 시험 주소 복사', 'ops-flow-' + k + '-keytest', base + '/check')}${flowCopy(k, '키용 예약 주소 복사', 'ops-flow-' + k + '-keypoll', row.url)}</div>
      ${keyMsg ? `<p class="ops-flow-keynext"><b>키 경로 순서</b> ① 새 키 만들기 → ② 키 복사 → ${keyPlace(k)}에 붙여넣기 → ③ ‘키 경로 메시지 복사’ → ${name(k)} 대화에 붙여넣기 → ④ 연결 확인 도착</p>
      <div class="ac-line">${flowCopy(k, '키 경로 메시지 복사', 'ops-flow-' + k + '-keymsg', keyMsg, held ? 'primary' : 'light')}</div>
      <small>메시지에는 키 자리 ‘[보안 설정에 저장한 키]’만 있습니다. 실제 키는 채팅에 붙이지 마세요.</small>` : ''}
    </div>`;
  }
  // 피클 기존 인증 조회는 같은 사이트 링크로만 열린다(주소창 직접 입력은 Sec-Fetch-Site 검사로 403). 그래서 주소 복사 대신 위치를 안내한다.
  const pickleLink = (label, url) => `<small>피클 전용 브라우저 → <code>/agent#automation</code> → ‘${label}’ 링크 · <code>${h(url.replace(location.origin, ''))}</code> · 주소창에 직접 입력하면 403</small>`;
  function flowExtras(k, s, m) {
    const role = `data-role="${k}"`, origin = location.origin, p = typeof PROMPTS === 'undefined' ? {} : PROMPTS[k] || {};
    const native = { pickle: [origin + '/role-api/pickle/check', origin + '/role-api/pickle/poll'], muse: [origin + '/muse-work/bridge', origin + '/muse-work/bridge'] }[k];
    const keyFold = (title) => `<details class="ops-flow-keyfold" data-panel="flow-key-${k}" ${expandedPanels.has('flow-key-' + k) || (appKey(k) && !(typeof collapsedPanels !== 'undefined' && collapsedPanels.has('flow-key-' + k))) ? 'open' : ''}><summary>${title}</summary>${flowKey(k)}</details>`;
    const help = m.spec.help ? `<a class="inline-link" href="${h(m.spec.help)}" target="_blank" rel="noopener noreferrer">공식 안내 ↗</a>` : '';
    const refresh = command('기록 새로고침', 'refresh', 'refresh', 'flat');
    // 지금 할 일의 버튼만 진하게. 예: 그록 메시지를 복사하면 ‘메시지 복사’는 옅어지고 3단계가 진해진다.
    const lead = s.state === 'now' || s.state === 'bad';
    switch (s.id) {
      case 'connect':
        // ChatGPT Sites는 로그인이 곧 연결이다. 주소를 넣는 화면 대신 플러그인 연결을 부탁하는 문구를 준다.
        if (k === 'dots' && typeof personalSite !== 'undefined' && personalSite)
          return `<div class="ac-line">${flowCopy(k, '확인 문구 복사', 'ops-flow-dots-say', chatgptStartPrompt(), lead ? 'primary' : 'light')}${flowCopy(k, '연결 부탁 문구 복사', 'ops-flow-dots-link', GUIDE.chatgptSite.plugin.ask)}${refresh}</div>`;
        return `<div class="ac-line">${command('① 연결 화면 열기', 'access', 'link', lead ? 'primary' : 'flat', role)}${k === 'duet' ? flowCopy(k, '연결 확인 문구 복사', 'ops-flow-duet-check', p.checkMcp) : ''}</div>`;
      case 'key':
        return m.museOAuth ? '<p class="ops-flow-ok">‘이음 뮤즈 업무’ 승인이 있습니다 → 키 없이 진행하세요.</p>'
          : flowKey(k) + `<small>${h(GUIDE.setupFlow.secret)}</small>`;
      case 'message':
        return `<div class="ac-line">${flowCopy(k, '메시지 복사', 'ops-flow-' + k + '-msg', p.recommended, lead ? 'primary' : 'light')}</div>
          <small>${h(k === 'muse' ? GUIDE.setupFlow.secret : '메시지 하나에 시험 → 예약 → 매 실행 처리 → 금지 사항 → 결과 알림이 순서대로 들어 있습니다.')}</small>`;
      case 'test':
        if (k === 'duet') return `<div class="ac-line">${command(testing(k, 'tracking') ? '테스트 중 · 중간 확인' : '테스트', 'probe-tracking', '', lead ? 'primary' : 'flat', role)}</div>`;
        return `<div class="ac-line">${k === 'pickle' ? pickleLink('연결 시험', native[0])
          : k === 'muse' && m.museOAuth ? flowCopy(k, '시험 주소 복사', 'ops-flow-muse-test', native[0]) + '<small>헤더 X-Ieum-Poll: check</small>' : ''}${refresh}</div>
          ${k === 'pickle' ? keyFold('막힐 때만 · 전용 조회 키') : k === 'dots' ? keyFold('헤더를 붙일 수 있는 다른 앱 · 전용 조회 키') : ''}`;
      case 'schedule':
        return `<div class="ac-line">${k === 'pickle' ? pickleLink('예약 조회', native[1])
          : k === 'muse' && m.museOAuth ? flowCopy(k, '예약 주소 복사', 'ops-flow-muse-poll', native[1]) + '<small>헤더 X-Ieum-Poll: poll</small>' : ''}${s.optional || !(lead || s.state === 'sent') ? '' : command(s.state === 'sent' ? '다시 확인했어요' : '예약 등록을 확인했어요', 'flow-checked', '', lead ? 'primary' : 'flat', role)}${help}</div>`;
      case 'confirm':
        if (askable(k)) return `<div class="ac-line">${flowCopy(k, '조회 문구 복사', 'ops-flow-' + k + '-ask', '이음 업무 확인해줘', lead ? 'primary' : 'light')}${refresh}</div>`;
        return `<div class="ac-line">${command(testing(k, 'tracking') ? '테스트 중 · 중간 확인' : '자동 실행 테스트', 'probe-tracking', '', 'flat', role)}${refresh}</div>`;
      case 'routine':
        return `<div class="ac-line"><a class="inline-link" href="https://claude.ai/code/routines" target="_blank" rel="noopener noreferrer">Claude Code 루틴 열기 ↗</a>${flowCopy(k, '시험 문구 복사', 'ops-flow-duet-routine', p.routineCheck, lead ? 'primary' : 'light')}</div>
          <small>허용 도메인 예: ${h(location.host)}</small>`;
      case 'trigger':
        return `<div class="ac-line">${command(snapshot?.preferred?.duet?.connected ? '호출 연결 확인' : '호출 연결 창 열기', 'method', 'link', lead ? 'primary' : 'flat', role)}${help}</div>`;
      case 'work':
        return `<div class="ac-line">${flowCopy(k, '업무 처리 문구 복사', 'ops-flow-duet-work', p.routineWork, lead ? 'primary' : 'light')}</div>`;
    }
    return '';
  }
  // 단계가 바뀌면 지난 펼침 기록을 지운다: 끝난 단계는 접히고 새로 할 단계가 펼쳐진다.
  const flowSeen = new Map(), flowDrawn = new Map();
  function flowSettle(m) {
    for (const s of m.steps) {
      const id = 'flow-' + m.k + '-' + s.id;
      if (flowSeen.has(id) && flowSeen.get(id) !== s.state) {
        expandedPanels.delete(id);
        if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete(id);
      }
      flowSeen.set(id, s.state);
    }
  }
  function setupGuide(k) {
    const m = flowModel(k);
    if (!m) return '';
    flowSettle(m);
    const tone = { done: 'ac-good', bad: 'ac-bad', now: 'ac-current', sent: 'ac-sent', option: '', wait: '' };
    const closed = (id) => typeof collapsedPanels !== 'undefined' && collapsedPanels.has(id);
    const steps = m.steps.map((s) => {
      const id = 'flow-' + k + '-' + s.id;
      const open = expandedPanels.has(id) || ((s.state === 'now' || s.state === 'bad') && !closed(id));
      return `<li class="ops-flow-step ${s.state}" data-step="${s.id}"><details data-panel="${id}" ${open ? 'open' : ''}>
        <summary${s === m.current ? ' aria-current="step"' : ''}>${stepMarker(s)}<b>${h(s.title)}</b><span class="ac-badge ${tone[s.state]}">${h(s.label)}</span></summary>
        <div class="ops-flow-body"><p>${h(s.do)}</p><p class="ops-flow-ex">${h(s.example)}</p>${flowExtras(k, s, m)}</div></details></li>`;
    }).join('');
    const html = `<section class="ops-flow" id="ops-flow-${k}" tabindex="-1" aria-labelledby="ops-flow-title-${k}">
      <div class="ac-between"><div><h3 id="ops-flow-title-${k}">설정 순서</h3><small>${h(m.spec.way)}</small></div>
        <span class="ops-flow-count">${m.current ? `<b>지금 ${m.current.n}단계</b>` : ''}<span class="ac-badge ${m.complete ? 'ac-good' : ''}">${m.complete ? '완료' : m.done + ' / ' + m.total + ' 완료'}</span></span></div>
      <p class="ops-flow-ready"><b>준비물</b> ${h(m.spec.ready)}</p>
      <ol class="ops-flow-steps" aria-label="${name(k)} 설정 순서">${steps}</ol>
      ${m.complete ? `<p class="ops-flow-done" role="status">완료 · 이음이 ${name(k)}의 ${k === 'duet' ? '실제 처리' : askable(k) ? '조회' : '정기 조회'}를 받고 있습니다.</p>` : ''}
      <details class="ops-flow-alt" data-panel="flow-alt-${k}" ${expandedPanels.has('flow-alt-' + k) ? 'open' : ''}><summary>안 될 때 · 대안</summary>
        <ul>${m.spec.alt.map((t) => `<li>${h(t)}</li>`).join('')}</ul></details>
    </section>`;
    flowDrawn.set(k, html);
    return html;
  }
  // 펼쳐 둔 설정 순서만 새 기록으로 다시 그린다. 버튼을 누른 직후에도 바뀌어야 하므로 초점은 같은 단계의 제목으로 옮겨 둔다.
  function repaintFlow(k) {
    const el = $('#ops-flow-' + k);
    if (!el || window.getSelection?.()?.toString()) return;
    const before = flowDrawn.get(k), next = setupGuide(k);
    if (!next || next === before) return;
    const focus = document.activeElement, inside = el.contains?.(focus);
    const step = inside && focus.closest?.('[data-step]')?.dataset.step;
    el.outerHTML = next;
    if (inside) $('#ops-flow-' + k + (step ? ` [data-step="${step}"] summary` : ''))?.focus?.({ preventScroll: true });
  }
  // 글이 아닌 파일 일만 남아 AI를 부르지 않고 넘어간 때. 예: '건너뜀 · 업무 #7 …'
  const cloudSkipped = (d) => d?.last_ok == null && /^건너뜀 · /.test(d?.last_result || '');
  function dotsCloudCard() {
    const c = snapshot?.dots_cloud;
    if (!c) return '';
    const label = !c.enabled ? '꺼짐' : c.last_ok === false ? '최근 실행 실패' : cloudSkipped(c) ? '파일 일 남음' : '켜짐 · 5분';
    const tone = !c.enabled || cloudSkipped(c) ? '' : c.last_ok === false ? 'ac-bad' : 'ac-good';
    const models = c.models.map((m) => `<option value="${h(m)}" ${m === c.model ? 'selected' : ''}>${h(m.split('/').pop())}</option>`).join('');
    return `<article class="ac-rest-role" id="ac-dots-cloud">
      <div class="ac-between"><h3>Cloudflare 클라우드 실행 · 선택</h3><span class="ac-badge ${tone}">${label}</span></div>
      <p>앱 대신 이음 서버가 5분마다 닷츠의 일을 확인하고, 있을 때만 한 건씩 처리해 올립니다. 글만 씁니다. 그림이나 문서 파일은 닷츠 앱에 “이음 업무 확인해줘”라고 보내 이어서 만드세요.</p>
      <p>처리하는 AI는 ChatGPT가 아니라 아래 모델입니다. 하루 무료 사용량을 넘으면 Cloudflare 요금제에 따라 멈추거나 요금이 나옵니다.</p>
      ${c.available ? '' : '<p class="ac-rest-late">Workers AI 연결이 없어 켤 수 없습니다.</p>'}
      <dl class="ac-log">
        <div><dt>최근 확인</dt><dd>${stamp(c.last_check)}</dd></div>
        <div><dt>최근 처리</dt><dd>${stamp(c.last_run)}</dd></div>
        <div><dt>처리 횟수</dt><dd>${c.runs}회</dd></div>
        <div><dt>최근 결과</dt><dd>${h(c.last_result || '—')}</dd></div>
        ${c.retry_at ? `<div><dt>다시 시도</dt><dd>${stamp(c.retry_at)} · 새 요청이 오면 바로</dd></div>` : ''}
      </dl>
      <div class="ac-line">
        <label>모델 <select id="ac-dots-cloud-model" ${c.enabled ? 'disabled' : ''}>${models}</select></label>
        ${c.enabled ? '<small>모델은 끈 뒤에 바꿀 수 있습니다.</small>' : ''}
        ${command(c.enabled ? '끄기' : '켜기', 'dots-cloud', '', c.enabled ? 'flat' : 'primary', `data-role="dots" data-on="${c.enabled ? 0 : 1}" ${c.available || c.enabled ? '' : 'disabled'}`)}
      </div></article>`;
  }
  async function setDotsCloud(btn) {
    const enabled = btn.dataset.on === '1';
    const model = $('#ac-dots-cloud-model')?.value;
    try {
      await api('dotscloud', { action: 'set', enabled, model });
      toast(enabled ? '닷츠 클라우드 실행을 켰습니다. 5분 안에 첫 확인이 기록됩니다.' : '닷츠 클라우드 실행을 껐습니다.');
    } catch (e) {
      toast(e?.message || '설정을 저장하지 못했습니다.');
    }
    await refresh();
  }
  // ② 서버 자동 실행: /api/autorun. 역할별 방식 · 켜기 · 지금 실행 · 마지막·다음 예상 · 최근 기록.
  // 예: "듀엣 · Claude 루틴 · 켜짐 · 최근 10:05 처리 1건", "피클 · 앱 예약 조회 · 최근 10:05 · 다음 예상 10:10"
  const autorunModes = { app_poll: '앱 예약 조회', routine: 'Claude 루틴', cloud: '클라우드 실행', events: '이벤트 구독', none: '미설정' };
  const autorunOutcome = { ok: '처리', error: '오류', timeout: '시간 초과', skipped: '건너뜀', idle: '대기 없음' };
  // 비서 한 명 = 한 줄: 누가 실행하나(앱·서버·PC 중 하나) · 지금 상태 · 확인 간격 · 할 일 버튼 · 접힌 기록.
  // 예) 듀엣 [앱|서버|●PC] · PC 오류 · 키 없음 → [PC 연결하기]
  const wayWord = { app: '앱', server: '서버', pc: 'PC' };
  const wayBy = { app: '앱이', server: '서버가', pc: 'PC가' };
  const everyWord = (s) => (s ? every(s / 60) + '마다' : '새 요청 때만');
  function pcStatus(k) {
    const [label, tone, why] = connectorState(k), r = pcRole(k);
    // 키는 PC에 살아 있는데 보고에 이 비서만 없다: PC 창에서 꺼 두었거나, 방금 연결해 첫 보고를 기다리는 중이다.
    if (label === '미연결' && autorun?.runners?.[k]?.pc_ready && Array.isArray(devices) && devices.some((d) => snapshot.now - d.last_seen < 900))
      return { label: 'PC에서 꺼짐', tone: 'ac-bad', note: 'PC 창에서 이 비서를 켜거나 다른 방식을 고르세요. 방금 연결했다면 5분만 기다리세요.' };
    if (label === '미연결') return { label: 'PC 연결 필요', tone: 'ac-bad', note: autorun?.runners?.[k]?.pc_ready === false ? '연결할 때까지 앱 예약과 서버가 대신 확인합니다' : '이 비서를 맡을 PC가 아직 없습니다', act: 'pc-open' };
    const seen = r?.d.last_seen || keyRow(k)?.last_poll;
    return { label: 'PC ' + label, tone, note: why || (seen ? '최근 보고 ' + stamp(seen) : ''),
      ...(r?.state === 'error' && /키 없음|연결/.test(r.text) ? { act: 'pc-open' } : {}) };
  }
  // 지금 실제로 돌고 있는 방식들. 고르기 전에는 겹칠 수 있다. 예) 듀엣 ['server','pc']
  function activeWays(k) {
    const r = autorun?.roles?.[k], out = [];
    if ((k === 'duet' && r?.mode === 'routine' && r.enabled) || (k === 'dots' && (r?.enabled || snapshot?.dots_cloud?.enabled))) out.push('server');
    if (connectorActive(k)) out.push('pc');
    else if (k !== 'duet' && preferredStatus(k)?.tone === 'ac-good') out.push('app');
    return out;
  }
  const wayNow = (k) => chosen(k) || activeWays(k)[0] || 'app';
  const pcReady = (k) => (Array.isArray(devices) ? !!pcRole(k) && !['error', 'off'].includes(pcRole(k).state) : connectorActive(k));
  function wayStatus(k, way) {
    if (way === 'pc') return pcStatus(k);
    if (way === 'server') {
      const r = autorun?.roles?.[k], last = failedRun(k);
      if (!lane(k)?.server.ok) return { label: '서버 설정 필요', tone: 'ac-bad', note: lane(k)?.server.why || '', act: 'tracking' };
      if (last) return { label: '최근 실행 ' + autorunOutcome[last.outcome], tone: 'ac-bad', note: last.detail };
      return { label: '서버가 확인 중', tone: 'ac-good',
        note: [r?.last_run ? '최근 ' + stamp(r.last_run) : '실행 기록 없음', r?.next_run ? '다음 ' + stamp(r.next_run) : ''].filter(Boolean).join(' · ') };
    }
    if (['duet', 'gemini', 'grok'].includes(k))
      return { label: '직접 요청', tone: '', note: (k === 'duet' ? 'Claude' : name(k)) + ' 앱에서 “이음 업무 확인해줘”라고 보내면 처리' };
    const st = preferredStatus(k) || {}, good = st.tone === 'ac-good';
    return { label: good ? '앱이 확인 중' : st.tone === 'ac-bad' ? '앱 조회 멈춤' : '앱 예약 필요', tone: st.tone === 'ac-current' ? '' : st.tone || '',
      note: st.note || (good ? '' : name(k) + ' 앱에 예약 작업을 만드세요'), ...(good ? {} : { act: 'tracking' }) };
  }
  function wayPicker(k, where) {
    const at = lane(k);
    if (!at) return '';
    const never = !['duet', 'dots'].includes(k), now = at.runner ? [] : activeWays(k);
    return `<div class="run-pick" role="radiogroup" aria-label="${name(k)} 실행 방식">${['app', 'server', 'pc'].map((way) => {
      const off = way === 'server' && never;
      return `<label class="${off ? 'off' : now.includes(way) ? 'now' : ''}" ${off ? `title="${h(at.server.why)}"` : now.includes(way) ? 'title="지금 켜져 있음"' : ''}><input type="radio" name="runner-${where}-${k}" id="ac-runner-${where}-${k}-${way}" data-ac="runner" data-role="${k}" data-way="${way}" ${at.runner === way ? 'checked' : ''} ${off || !isOwner() ? 'disabled' : ''} aria-label="${name(k)} · ${wayBy[way]} 실행${off ? ' · 지원 안 함' : now.includes(way) ? ' · 지금 켜져 있음' : ''}"><span>${wayWord[way]}</span></label>`;
    }).join('')}</div>`;
  }
  function wayEvery(k, way) {
    const at = lane(k);
    if (way === 'app') {
      const m = { pickle: 1440, muse: 5, dots: 60 }[k];
      return `<span class="run-every"><small>확인 간격</small><b>${m ? (m >= 1440 ? '하루 한 번' : every(m) + '마다') : '요청할 때'}</b><small>앱에서 정함</small></span>`;
    }
    const [key, list, now] = way === 'pc' ? ['pcevery', at.pc_intervals, pcEvery(k)] : ['serverevery', at.server_intervals, at.server_interval ?? 300];
    const all = list.includes(now) ? list : [...list, now].sort((a, b) => a - b);
    return `<label class="run-every"><small>확인 간격</small><select id="ac-${key}-${k}" data-ac="${key}" data-role="${k}" ${isOwner() ? '' : 'disabled'} aria-label="${name(k)} 확인 간격">${
      all.map((s) => `<option value="${s}" ${s === now ? 'selected' : ''}>${everyWord(s)}</option>`).join('')}</select>${
      way === 'pc' && pcLined(k) ? '<small>지금은 일이 생기면 바로 알림 · 30분마다 다시 확인</small>' : ''}</label>`;
  }
  function runRow(k) {
    const at = lane(k);
    if ((state.role_off || []).includes(k))
      return `<li class="run-row is-off" id="ac-run-${k}" tabindex="-1"><span class="run-who">${avatar(k)}<b>${name(k)}</b></span><small>꺼 둔 비서입니다 · 위 카드에서 켜면 다시 고를 수 있습니다</small></li>`;
    const way = wayNow(k), st = wayStatus(k, way), active = at.runner ? [] : activeWays(k), r = autorun.roles[k];
    const log = (r?.log || []).slice(0, 20), panel = 'ops-run-log-' + k;
    const act = st.act === 'pc-open' ? command('PC 연결하기', 'pc-open', '', 'light', `data-role="${k}" aria-label="${name(k)} PC 연결하기"`)
      : st.act ? command('설정하기', st.act, '', 'light', `data-role="${k}" aria-label="${name(k)} ${wayWord[way]} 설정하기"`)
        : way === 'server' && r?.available ? command('지금 실행', 'autorun-now', 'refresh', 'light', `data-role="${k}" aria-label="${name(k)} 지금 실행"`) : '';
    const unset = active.length > 1
      ? `<p class="run-hint"><b>${active.map((w) => wayWord[w]).join('와 ')}가 함께 켜져 있습니다.</b> 하나를 고르면 나머지는 쉽니다.</p>` : '';
    // 앱 예약은 이음이 끌 수 없다. 이음이 '할 일 없음'으로 답해 겹치지 않게 한다.
    const appNote = at.runner && at.runner !== 'app' && ['pickle', 'muse', 'dots'].includes(k)
      ? `<p>${name(k)} 앱에 만든 예약이 있으면 앱에서 끄세요. 남아 있어도 REST 조회에는 ‘할 일 없음’으로 답합니다.</p>` : '';
    return `<li class="run-row" id="ac-run-${k}" tabindex="-1">
      <span class="run-who">${avatar(k)}<b>${name(k)}</b></span>
      ${wayPicker(k, 'row')}
      <span class="run-state"><span class="ac-badge ${st.tone}">${h(st.label)}</span>${st.note ? `<small>${h(st.note)}</small>` : ''}</span>
      ${wayEvery(k, way)}
      <span class="run-act">${act}</span>
      ${unset}
      <details class="ops-run-log" data-panel="${panel}" ${expandedPanels.has(panel) ? 'open' : ''}><summary>자세히${log.length ? ' · 서버 실행 기록 ' + log.length + '건' : ''}</summary>
        ${r?.note && way !== 'pc' ? `<p>${h(r.note)}</p>` : ''}${appNote}
        ${log.length ? `<ol>${log.map((e) => `<li><time>${stamp(e.at)}</time> <b>${h(autorunOutcome[e.outcome] || '기록')}</b>${e.detail ? ' · ' + h(e.detail) : ''}</li>`).join('')}</ol>` : ''}
        ${command('방식별 설정 방법 보기', 'tracking', '', 'flat', `data-role="${k}" aria-label="${name(k)} 방식별 설정 방법 보기"`)}
      </details></li>`;
  }
  const unsetRoles = () => connectorOrder.filter((k) => lane(k) && !chosen(k) && !(state.role_off || []).includes(k));
  function autorunPanel() {
    if (!autorun?.runners) return `<div class="ops-autorun" id="ac-autorun"><p>자동 실행 상태를 불러오지 못했습니다.</p>${command('다시 읽기', 'refresh', 'refresh', 'flat', 'aria-label="자동 실행 상태 다시 읽기"')}${dotsCloudCard()}</div>`;
    const todo = unsetRoles();
    return `<div class="ops-autorun" id="ac-autorun">
      ${todo.length && isOwner() ? `<div class="run-keep"><p><b>아직 고르지 않은 비서 ${todo.length}명</b><br><small>지금 켜진 방식(없으면 앱)으로 한 번에 정할 수 있습니다 · ${todo.map((k) => name(k) + ' ' + wayWord[wayNow(k)]).join(' · ')}</small></p>
        ${command('이대로 정하기', 'runner-keep', 'check', 'primary')}</div>` : ''}
      <ul class="run-list">${connectorOrder.filter(lane).map(runRow).join('')}</ul></div>`;
  }
  function openPc() {
    if (easy) expanded.clear();
    expandedPanels.add('ops-more');
    expandedPanels.add('ops-way-pc');
    if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete('ops-way-pc');
    draw();
    const panel = $('#ops-pc');
    panel?.focus?.({ preventScroll: true });
    panel?.scrollIntoView?.({ block: 'start' });
  }
  async function setRunner(k, way) {
    // 아직 쓸 수 없는 방식은 바꾸지 않고 필요한 설정으로 안내한다(아무도 실행하지 않는 상태를 막음).
    if (way === 'pc' && !pcReady(k)) {
      openPc();
      return toast(name(k) + '의 PC 연결이 먼저 필요합니다. 연결을 승인하면 PC로 바뀝니다.');
    }
    if (way === 'server' && !lane(k)?.server.ok) {
      draw();
      return toast(name(k) + ' · ' + (lane(k)?.server.why || '서버 설정이 필요합니다') + '. ‘자세히’에서 설정 방법을 보세요.');
    }
    try {
      await api('runnerset', { role: k, runner: way });
      toast(name(k) + ' · 이제 ' + wayBy[way] + ' 맡습니다. 나머지 방식은 쉽니다.');
    } catch (e) {
      toast(e?.message || '실행 방식을 저장하지 못했습니다.');
    }
    await refresh();
  }
  async function keepRunners() {
    const list = unsetRoles().map((k) => [k, wayNow(k)]);
    try {
      for (const [role, runner] of list) await api('runnerset', { role, runner });
      toast(list.length + '명의 실행 방식을 정했습니다.');
    } catch (e) {
      toast(e?.message || '실행 방식을 저장하지 못했습니다.');
    }
    await refresh();
  }
  async function setEvery(k, key, seconds) {
    if (!Number.isFinite(seconds)) return;
    try {
      await api('runnerset', { role: k, [key]: seconds });
      toast(name(k) + ' 확인 간격 · ' + everyWord(seconds) + (key === 'pc_interval' ? '. PC에는 5분 안에 반영됩니다.' : ''));
    } catch (e) {
      toast(e?.message || '확인 간격을 저장하지 못했습니다.');
    }
    await refresh();
  }
  async function runAutorun(k) {
    try {
      const run = (await api('autorunnow', { role: k }))?.run;
      // 서버가 부르지 않았거나 실패했으면 그 까닭을 그대로
      toast(run?.detail && run.outcome !== 'ok' ? run.detail : name(k) + (k === 'dots' ? ' 클라우드 실행(Workers AI)을' : ' 실행을') + ' 요청했습니다. 결과는 최근 기록에 남습니다.');
    } catch (e) {
      toast(e?.message || '지금 실행할 수 없습니다.');
    }
    await refresh();
  }
  // Remote PC commands are picked up at the PC's next report (1–5 min). Disconnect and delete ask first.
  async function sendDevice(device, type) {
    if (!Array.isArray(devices) || !devices.some((d) => d.device === device)) return;
    try {
      await api('devicecommand', { device, type });
      toast((commandName[type] || '명령') + ' 요청을 보냈습니다. 다음 확인 때 적용됩니다(1~5분).');
    } catch (e) {
      toast(e?.message || '명령을 보내지 못했습니다.');
    }
    await refresh();
  }
  function askDevice(device, type, row = '') {
    const d = Array.isArray(devices) && devices.find((x) => x.device === device);
    if (!d || modal.open) return;
    deviceAsk = { device, type, row };
    const label = (d.host ? h(d.host) : '이름 없는 PC') + ' <small>(PC가 밝힌 이름 · 확인 안 됨)</small>';
    const roles = h(d.roles.map(name).join('·') || '모든 역할');
    dialog(type === 'disconnect' ? 'PC 연결 해제' : '목록에서 삭제', type === 'disconnect'
      ? `<p><b>${label}</b> · ${roles}</p><ul><li>PC가 다음 확인 때(1~5분) 이 비서들의 일을 멈춥니다.</li>
        <li>이 PC가 받은 키가 모두 멈춥니다. 앱에 넣은 키와 다른 PC의 키는 그대로입니다.</li>
        <li>${typeof personalSite !== 'undefined' && personalSite ? 'PC가 꺼져 있으면 다시 켜져 이음에 들어올 때 끊습니다.' : 'PC가 꺼져 있어도 10분 뒤에는 이음이 끊습니다.'}</li>
        ${row ? '<li>목록에서도 지웁니다. 남은 키가 있으면 그 PC가 켜질 때 다시 나타납니다.</li>' : ''}<li>본인 확인(지문/PIN)이 필요합니다.</li><li>다시 쓰려면 비서 연결에서 그 비서의 ‘연결하기’를 누르세요.</li></ul>
        <div class="actions">${action('취소', 'close', '', 'light')}${command('연결 해제', 'device-confirm', 'lock', 'sec-danger', 'id="ac-device-confirm"')}</div>`
      : `<p><b>${label}</b></p><ul><li>목록에서만 지웁니다. PC의 키는 그대로입니다.</li>
        <li>PC가 계속 보고하면 다시 나타납니다. 키까지 끊으려면 ‘연결 해제’를 쓰세요.</li></ul>
        <div class="actions">${action('취소', 'close', '', 'light')}${command('목록에서 삭제', 'device-confirm', '', 'primary', 'id="ac-device-confirm"')}</div>`);
  }
  async function confirmDevice() {
    const ask = deviceAsk;
    deviceAsk = null;
    if (!ask || !modal.open) return;
    modal.close();
    try {
      if (ask.type === 'delete') {
        await api('devicedelete', { device: ask.device });
        toast('목록에서 삭제했습니다.');
      } else {
        const asked = await api('devicecommand', { device: ask.device, type: 'disconnect' });
        if (!ask.row) toast('연결 해제를 요청했습니다. 다음 확인 때 적용됩니다(1~5분).'); // 띠에서 온 꺼진 PC는 그 줄에 결과를 적는다
        if (ask.row && asked) await forgetDevice(ask);
      }
    } catch (e) {
      toast(e?.message || '요청을 처리하지 못했습니다.');
      if (ask.row) noteIssue(ask.row, { state: 'bad', text: e?.message || '요청을 처리하지 못했습니다.' });
    }
    await refresh();
  }
  // 띠의 ‘이 PC는 안 써요’: 꺼진 PC는 끊어도 목록에 남아 같은 줄이 되돌아오므로 이어서 목록에서도 지운다. 끊기 명령은 서버에 남지만, 누구의 것인지 모르는 키는 멈추지 않으므로 다 멈췄다고 하지 않는다
  async function forgetDevice({ row, device }) {
    try {
      await api('devicedelete', { device });
    } catch {
      return noteIssue(row, { state: 'bad', text: '끊기는 청했지만 목록에서 지우지 못했습니다. 다시 누르세요.' });
    }
    noteIssue(row, { text: '목록에서 지웠습니다 · 남은 키는 보안 화면에서 확인하세요', sure: () => Array.isArray(devices) && !devices.some((d) => d.device === device) });
  }
  // Load /api/autorun and /api/devices on every 협업 운영 tab: the '조치 필요' 띠와 활동 기록의 서버 실행 기록이 함께 쓴다.
  // A missing route leaves the old view.
  const wantExtras = () => isOwner() && mode === 'operations';
  const hex = (v) => typeof v === 'string' && /^[0-9a-f]{32,64}$/i.test(v);
  function readAutorun(r) {
    if (!r?.roles || typeof r.roles !== 'object') return null;
    const roles = {};
    for (const k of connectorOrder) {
      const x = r.roles[k];
      if (!x || typeof x !== 'object') continue;
      roles[k] = { mode: Object.hasOwn(autorunModes, x.mode) ? x.mode : 'none', available: x.available === true, enabled: x.enabled === true,
        last_run: Number.isFinite(x.last_run) ? x.last_run : null, next_run: Number.isFinite(x.next_run) ? x.next_run : null,
        note: typeof x.note === 'string' ? x.note.slice(0, 200) : '',
        events: x.events ? { ready: x.events.ready === true, active: Number(x.events.active) || 0 } : null,
        log: (Array.isArray(x.log) ? x.log : []).filter((e) => e && Number.isFinite(e.at)).slice(0, 20)
          .map((e) => ({ at: e.at, outcome: String(e.outcome || ''), detail: typeof e.detail === 'string' ? e.detail.slice(0, 120) : '' })) };
    }
    const num = (list) => (Array.isArray(list) ? list.filter(Number.isFinite) : []);
    const runners = {};
    for (const k of r.runners && typeof r.runners === 'object' ? connectorOrder : []) {
      const x = r.runners[k];
      if (!x || typeof x !== 'object') continue;
      runners[k] = { runner: Object.hasOwn(wayWord, x.runner) ? x.runner : null,
        server: { ok: x.server?.ok === true, why: typeof x.server?.why === 'string' ? x.server.why.slice(0, 80) : '' },
        pc_ready: typeof x.pc_ready === 'boolean' ? x.pc_ready : null,
        pc_line: x.pc_line === true,
        pc_interval: Number.isFinite(x.pc_interval) ? x.pc_interval : null, pc_intervals: num(x.pc_intervals),
        server_interval: Number.isFinite(x.server_interval) ? x.server_interval : null, server_intervals: num(x.server_intervals) };
    }
    return { roles, runners: Object.keys(runners).length ? runners : null };
  }
  function readDevices(r) {
    if (!Array.isArray(r?.devices)) return null;
    return r.devices.filter((d) => hex(d?.device) && Number.isFinite(d.last_seen)).map((d) => ({
      device: d.device.toLowerCase(), host: typeof d.host === 'string' ? d.host.slice(0, 64) : '',
      version: typeof d.version === 'string' ? d.version.slice(0, 32) : '',
      roles: (Array.isArray(d.roles) ? d.roles : []).filter((k) => connectorOrder.includes(k)),
      cli: Object.fromEntries(Object.entries(d.cli && typeof d.cli === 'object' ? d.cli : {})
        .filter(([k, v]) => connectorOrder.includes(k) && typeof v === 'string').map(([k, v]) => [k, v.slice(0, 16)])),
      status: d.status && typeof d.status === 'object' ? Object.fromEntries(Object.entries(d.status)
        .filter(([k, v]) => connectorOrder.includes(k) && v && Object.hasOwn(pcWord, v.state))
        .map(([k, v]) => [k, { state: v.state, text: typeof v.text === 'string' ? v.text.slice(0, 80) : '' }])) : null,
      paused: d.paused === true, last_seen: d.last_seen,
      country: typeof d.country === 'string' ? d.country : null,
      runs: (Array.isArray(d.runs) ? d.runs : []).filter((x) => x && typeof x === 'object').slice(0, 10),
      pending: (Array.isArray(d.pending) ? d.pending : []).filter((c) => c && typeof c === 'object'),
    }));
  }
  function loadExtras() {
    if (!wantExtras()) return null;
    const quiet = (p) => p.then((r) => r, () => null);
    return Promise.all([quiet(api('autorun', {})), quiet(api('devices', {}))]);
  }
  // 협업 운영 > 비서 연결: 비서별 자동 실행 방식. 기본은 PC 없이 동작하고 PC 연결 도구는 맨 뒤·기본 접힘.
  const wayOpen = (id, fallback) => (expandedPanels.has(id) ? true : typeof collapsedPanels !== 'undefined' && collapsedPanels.has(id) ? false : fallback);
  function appWays() {
    return `<ul class="ops-app-ways">${connectorOrder.map((k) => {
      const st = preferredStatus(k), c = cadence(k);
      return `<li id="ac-way-${k}">${avatar(k)}<span><b>${name(k)}</b> <small>${h(plainStart[k])}${c.via !== 'app' && c.via !== 'routine' ? ' · 지금은 ' + h(c.title) : ''}</small></span>
        <span class="ac-line"><span class="ac-badge ${st?.tone || ''}">${h(st?.label || '설정 전')}</span>${command('설정', 'tracking', '', 'flat', `data-role="${k}" aria-label="${name(k)} 앱 기본 방식 설정"`)}</span></li>`;
    }).join('')}</ul>`;
  }
  // ChatGPT Sites 설치본에서만 보인다. 문구는 GUIDE.chatgptSite 한 곳에서 온다(설치 안내·ieum_setup과 같음).
  function chatgptPanel() {
    const g = GUIDE.chatgptSite;
    const copy = (label, key, value) => action(label, 'clip', 'copy', 'light', `data-target="chatgpt-site-${key}"`) +
      `<div class="prose" id="chatgpt-site-${key}" hidden>${h(value)}</div>`;
    const step = (item, more = '') => `<li><b>${h(item.title)}</b> ${h(item.do)}${item.example ? `<br><small>${h(item.example)}</small>` : ''}${more ? `<div class="actions">${more}</div>` : ''}</li>`;
    return `<div class="chatgpt-box"><p>${h(g.intro)}</p><ol class="chatgpt-steps">
      ${step(g.plugin, copy('확인 문구 복사', 'plugin-say', chatgptStartPrompt()) + copy('연결 부탁 문구 복사', 'plugin-ask', g.plugin.ask))}
      ${step(g.chat, g.chat.examples.map((x, i) => copy('“' + x + '” 복사', 'say-' + i, x)).join(''))}
      ${step(g.screen, `<span id="chatgpt-site-screen-status" role="status">${typeof siteToolsLabel === 'function' ? h(siteToolsLabel()) : ''}</span>
        ${action('화면 도구 다시 등록', 'sitetools-retry', 'refresh', 'light', 'id="chatgpt-site-screen-retry"' +
          (typeof siteToolsStatus !== 'undefined' && siteToolsStatus === 'failed' ? '' : ' hidden'))}
        ${copy('“' + g.screen.say + '” 복사', 'screen', g.screen.say)}`)}
      </ol><details class="fold" data-panel="chatgpt-background" ${expandedPanels.has('chatgpt-background') ? 'open' : ''}>
        <summary>예약과 새 업무 알림</summary>
        <ul class="chatgpt-steps">
          ${step(g.schedule, copy('예약 부탁 문구 복사', 'schedule-ask', g.schedule.ask) + copy('직접 만들 때 넣을 문구 복사', 'schedule', g.schedule.text))}
          ${step(g.events, PROMPTS.dots?.events ? copy('이벤트 설정 문구 복사', 'events', PROMPTS.dots.events) : '')}
        </ul><ul>${g.limits.map((x) => `<li>${h(x)}</li>`).join('')}</ul>
      </details></div>`;
  }
  // 연결 시험과 계정 조회 시각만 본다. 화면 도구와 실제 예약 실행은 각각의 기록에서 확인한다.
  function chatgptSeen() {
    const dots = panel('dots');
    const seen = (dots?.activity?.history || []).filter((x) => x.via === 'account');
    return Math.max(chatgptSetupAt(), dots?.account_setup || 0, ...seen.map((x) => x.at || 0));
  }
  function chatgptWay(way) {
    const at = chatgptSeen();
    return way('chatgpt', GUIDE.chatgptSite.title, '대화 안 현황판 · 열린 화면 도구',
      at ? '연결됨 · ' + stamp(at) : '연결 확인 필요', at ? 'ac-good' : 'ac-bad', chatgptPanel(), wayOpen('ops-way-chatgpt', !at));
  }
  let waysHtml = '';
  function waysPanel() {
    const way = (id, title, meta, badge, tone, body, open) =>
      `<details class="ops-way" data-way="${id}" data-panel="ops-way-${id}" id="ops-way-${id}" ${open ? 'open' : ''}>
        <summary><span><b>${title}</b><small>${meta}</small></span><span class="ac-badge ${tone}">${badge}</span></summary>${body}</details>`;
    const pcOpen = expandedPanels.has('ops-way-pc') || !!pairPeek || !!pairCode;
    const on = connectorOrder.filter(connectorActive).length;
    return waysHtml = `<section class="ac-card ac-padding ops-ways" id="ops-ways" tabindex="-1" aria-labelledby="ops-ways-title">
      <h2 id="ops-ways-title">비서별 자동 실행</h2>
      <p class="run-lead">비서마다 <b>하나만</b> 고르세요. 고르지 않은 방식은 쉽니다.</p>
      <dl class="run-ways">
        <div><dt>앱</dt><dd><b>각 AI 앱의 예약이 확인</b><span>PC를 꺼도 됩니다. 간격은 앱에서 정합니다.</span></dd></div>
        <div><dt>서버</dt><dd><b>이음 서버가 대신 실행</b><span>PC를 꺼도 됩니다. 듀엣과 닷츠만 됩니다.</span></dd></div>
        <div><dt>PC</dt><dd><b>내 PC의 연결 도구가 실행</b><span>여섯 비서 모두 됩니다. PC가 켜져 있어야 합니다.</span></dd></div>
      </dl>
      ${autorunPanel()}
      ${typeof personalSite !== 'undefined' && personalSite ? chatgptWay(way) : ''}
      ${way('app', '앱 예약 설정', '비서마다 앱에서 할 일과 지금 상태', 'PC 불필요', '', appWays(), wayOpen('ops-way-app', false))}
      ${way('pc', 'PC 연결·관리', '설치 · 코드 입력 · 연결된 PC', on ? on + '명 맡는 중' : 'PC 필요', '', pcPanel(), pcOpen)}
    </section>`;
  }
  function restPanel() {
    const rows = restRoles.map(restRow).filter((r) => r && typeof r.url === 'string' && typeof r.prompt === 'string');
    if (!rows.length) return '';
    return `<section class="ac-card ac-padding ac-rest">
      <div class="ac-between">
        <div><h2>할 일 확인</h2><p>비서가 할 일이 있는지 먼저 확인합니다. 피클 앱은 하루 한 번, 뮤즈 앱은 5분마다입니다.</p></div>
        ${command(restOpen ? '설정 닫기' : '설정 열기', 'rest-toggle', 'time', 'light', `aria-controls="ac-rest-body" aria-expanded="${restOpen}"`)}
      </div>
      <div class="ac-line ac-rest-summary" ${restOpen ? 'hidden' : ''}>${rows.map(row => {
        const [text, tone] = restStatus(row);
        return `<span class="ac-badge ${tone}">${name(row.role)} · ${text}</span>`;
      }).join('')}</div>
      <div id="ac-rest-body" ${restOpen ? '' : 'hidden'}>
        <ol class="ac-rest-help">
          <li><b>기존 인증 우선</b> 피클은 승인된 브라우저, 뮤즈는 업무용 OAuth를 앱이 직접 재사용할 수 있을 때만 조회합니다. 쿠키·토큰을 추출하거나 채팅에 보내지 마세요.</li>
          <li><b>실행 확인</b> 연결 시험은 <code>/check</code>, 실제 예약 실행은 <code>/poll</code>로 구분합니다. 정기 조회가 두 번 이상 기록된 뒤 앱의 실행 기록과 간격을 대조하세요. 로그인 화면으로 이동하면 중단하세요.</li>
          <li><b>대체 수단</b> 기존 인증을 쓸 수 없을 때만 아래 전용 조회 키를 검토하세요. 키용 설정 문구에는 시험 성공 후 예약 요청도 들어 있습니다. 전에 만든 예약과 겹치지 않게 확인하세요.</li>
        </ol>
        <div class="ac-rest-grid">${rows.map((row) => restCard(row)).join('')}</div>
        <p class="ac-rest-note">이음은 예약용 주소로 들어온 조회를 별도로 기록합니다. 실제 실행 여부와 기존 예약 중복은 해당 앱에서 확인하세요. 키를 발급해도 앱 예약이나 통합 조회 목표는 바뀌지 않습니다.</p>
      </div>
    </section>`;
  }
  function history(a) {
    const records = a.activity?.history || [];
    const cadence = !healthOf(a) && a.activity?.cadence;
    return `<div class="ac-evidence"><h3>최근 조회 기록</h3>
      <dl class="ac-log">
      ${Object.entries(checks)
        .map(([key, label]) => `<div><dt>${label}</dt><dd>${stamp(a.activity?.['last_' + key])}</dd></div>`)
        .join('')}
      </dl>
      ${windows(healthOf(a))}
      ${cadence?.total ? `<div class="ac-helper">최근 ${h(cadence.total)}개 점검 구간 중 ${h(cadence.matched)}개에서 예약 표시 통합 조회를 확인했습니다. <small>${stamp(cadence.started_at)}부터 종료된 구간 기준</small></div>` : ''}
      ${
        records.length
          ? `<ol class="ac-history">${records
              .map((r, index) => {
                const earlier = records[index + 1],
                  elapsed = earlier ? r.at - earlier.at : null;
                return `<li><div><time>${stamp(r.at)}</time> <b>${h(checks[r.kind])} 조회</b>
        <span>${h(channel[r.via])}${r.scheduled ? ' · 예약 실행 표시' : ''}</span></div>
        <small>${elapsed !== null ? '직전 조회와 ' + duration(elapsed) + ' 간격 · ' : ''}${Number.isInteger(r.ready) ? '처리 대기 ' + r.ready + '건' : ''}${r.revision ? ' · 지침 ' + h(r.revision) : ''}</small></li>`;
              })
              .join('')}</ol>`
          : '<p>서버에 기록된 조회가 없습니다.</p>'
      }
      <small>조회 시각은 이음이 기록합니다. 예약 실행 표시는 비서가 요청할 때 선택한 값입니다. 종류별 최근 24건까지 표시합니다.</small></div>`;
  }
  function settings(a) {
    const k = a.role,
      m = a.monitor,
      d = drafts.get(k) || m;
    const changed = d.interval_minutes !== m.interval_minutes;
    const conflict = d.base && d.base !== signature(m);
    return `<div class="ac-settings ac-stack">
      <h3>${name(k)} 점검 설정</h3>
      <label class="ac-between">목표 주기 <select id="ac-minutes-${k}" data-ac="minutes" data-role="${k}">${periodOptions(d.interval_minutes)}</select></label>
      <label class="ac-check"><input id="ac-confirmed-${k}" type="checkbox" data-ac="verified" data-role="${k}"
        ${d.external_confirmed ? 'checked' : ''} ${!d.interval_minutes ? 'disabled' : ''}>앱에서 이 주기로 통합 조회하는 예약을 확인했습니다.</label>
      <div id="ac-hint-${k}" class="ac-helper" ${changed ? '' : 'hidden'}>설정을 저장한 뒤 새 지침을 복사하세요. ‘끔’으로 바꿔도 앱 예약은 유지됩니다.</div>
      ${conflict ? `<div class="ac-warning">다른 화면에서 설정이 변경되었습니다. 저장된 값을 확인한 뒤 다시 적용하세요.</div>` : ''}
      <div class="ac-line">${command('설정 저장', 'save', 'check', 'primary', `data-role="${k}"`)}
        ${command('저장값으로 되돌리기', 'undo', '', 'flat', `data-role="${k}" id="ac-undo-${k}" ${drafts.has(k) ? '' : 'hidden'}`)}</div>
      ${m.prompt && a.instruction?.kind !== 'scheduled' && !changed
        ? `<div class="ac-line">${action('보조 통합 조회 지침 복사','clip','copy','light',`data-target="ac-secondary-${k}"`)}
          <span id="ac-secondary-${k}" hidden>${h(m.prompt)}</span></div>` : ''}
      <small>앱 예약의 등록, 변경, 취소는 해당 앱에서 진행하세요.</small>
    </div>`;
  }
  function agent(a) {
    const k = a.role,
      m = a.monitor,
      enabled = m.interval_minutes > 0;
    const pending = drafts.get(k);
    const warning = connectionWarning(a);
    const info = healthOf(a);
    const cadence = info
      ? {
          total: (info.windows || []).filter((w) => w.kind !== 'unknown').length,
          matched: (info.windows || []).filter((w) => w.kind === 'scheduled').length,
        }
      : a.activity?.cadence;
    const overdue = late(a),
      next = m.external_confirmed ? target(a) : null;
    const key = info && healthState(a);
    const tone = info
      ? key === 'ok'
        ? 'ac-good'
        : ['late', 'missing', 'partial', 'unmarked'].includes(key)
          ? 'ac-bad'
          : ''
      : overdue
        ? 'ac-bad'
        : enabled && m.external_confirmed && (m.last_check || 0) >= (m.configured_at || 1)
          ? 'ac-good'
          : '';
    const copyId = 'ac-prompt-' + k;
    const instruction = a.instruction || (m.prompt ? { kind: 'scheduled', text: m.prompt } : null);
    const observed = !!m.last_check && m.last_check >= (m.configured_at || 0);
    const badge = info
      ? healthLabels[key] || healthLabels.unknown
      : overdue
        ? '조회 지연'
        : !enabled
          ? '점검 끔'
          : !m.external_confirmed
            ? '앱 예약 미확인'
            : !observed
            ? '첫 조회 대기'
            : '목표 내 조회';
    const copy =
      instruction?.text
        ? `<span id="ac-copy-${k}" ${instruction.kind === 'scheduled' && pending && pending.interval_minutes !== m.interval_minutes ? 'hidden' : ''}>
       ${action(instruction.kind === 'setup' ? '설정 문구 복사' : '반복 지침 복사', 'clip', 'copy', 'light',
         `data-target="${copyId}" title="${h(instruction.label || '정기 통합 조회')}"`)}${instruction.label ? `<small>${h(instruction.label)}</small>` : ''}</span>`
        : '';
    return `<article class="ac-agent" id="ac-agent-${k}" tabindex="-1">
      <div class="ac-agent-row">
        <div class="ac-identity">${avatar(k)}<div><b>${name(k)}</b><span class="ac-badge ${tone}">${badge}</span></div></div>
        <div class="ac-cell"><small>목표 주기</small><b>${frequency(m.interval_minutes)}</b><span>${!enabled ? '목표 미설정' : m.external_confirmed ? '앱 예약 직접 확인함' : '앱 예약 미확인'}</span></div>
        <div class="ac-cell"><small>최근 통합 조회</small><b>${stamp(info ? info.last_integrated : a.activity?.last_integrated)}</b><span>최근 점검 · ${stamp(m.last_check)}</span>
        ${cadence?.total ? `<span class="${m.external_confirmed && cadence.matched < cadence.total ? 'ac-gap' : ''}">예약 표시 ${h(cadence.matched)}/${h(cadence.total)}구간</span>` : ''}</div>
        <div class="ac-cell ${overdue ? 'ac-late' : ''}"><small>다음 통합 조회 목표</small><b>${next ? stamp(next) : '—'}</b><span>${overdue ? '목표 ' + missedCount(a) + '회 경과' : next ? (next <= snapshot.now ? '유예 시간 중' : duration(next - snapshot.now) + ' 후') : enabled ? '앱 예약 확인 후 점검' : '사용 시 주기를 정하세요.'}</span></div>
        <div class="ac-line ac-agent-buttons">${copy}
        ${command('설정·기록', 'toggle', '', 'light', `data-role="${k}" aria-controls="ac-detail-${k}" aria-expanded="false"`)}</div>
      </div>
      ${correction(info, k, key, pending && pending.interval_minutes !== m.interval_minutes)}
      ${warning ? `<div class="ac-link-warning">${h(warning)} ${action('연결 관리', 'agents', 'link', 'flat')}</div>` : ''}
      ${copy ? `<div class="ac-command" id="${copyId}" hidden>${h(instruction.text)}</div>` : ''}
      <div id="ac-detail-${k}" class="ac-detail" hidden>${settings(a)}${history(a)}</div>
    </article>`;
  }
  function monitors() {
    return `<section class="ac-card" id="ac-agents" tabindex="-1">
      <div class="ac-between ac-padding">
       <div><h2>비서별 정기 점검 · 선택 사항</h2><p>권장 방식을 쓸 수 없을 때 정기 통합 조회를 보조 수단으로 설정하세요. 앱별 기존 예약을 먼저 확인하세요.</p></div>
       <div class="ac-line"><select data-ac="batch" id="ac-batch" aria-label="공통 목표 주기">
        <option value="" ${batch == null ? 'selected' : ''}>보조 주기 선택</option>${periodOptions(batch)}</select>${command('모두 적용', 'intervals')}</div>
      </div>
      ${snapshot.agents
        .filter((a) => labels.includes(a.role))
        .map(agent)
        .join('')}
      <p class="ac-foot">최근 점검은 업무·통합 조회를 포함합니다. 예약 표시는 비서가 예약 실행으로 표시한 통합 조회만 집계합니다. REST 조회나 이벤트만 사용한다면 보조 점검 목표를 꺼도 됩니다. 앱의 실제 예약은 그대로 유지됩니다.</p>
    </section>`;
  }

  const routes = {
    pickle: ['전용 브라우저', '연결 링크를 피클에서 열고, 확인 번호가 같으면 승인하세요.', 'REST API 폴링 · 매일', '세부 설정의 ‘설정 순서’대로 메시지를 보내고 피클 앱 예약(매일)을 확인하세요.'],
    duet: ['Claude MCP · OAuth 2.1', 'Claude에 이음 커넥터를 추가하고 듀엣 권한을 승인하세요.', 'Claude Code API 트리거', '이음 커넥터를 쓰는 루틴의 Fire URL과 전용 토큰을 등록하세요.'],
    muse: ['앱 연결(/mcp)', '뮤즈의 맞춤 커넥터에서 이음 앱 연결(/mcp)을 승인하고 역할로 뮤즈를 고르세요. 이미 쓰던 ‘이음 뮤즈 업무’ 커넥터도 그대로 됩니다.', 'REST API 폴링 · 5분', '세부 설정의 ‘설정 순서’대로 조회 인증을 정하고 메시지를 보낸 뒤 뮤즈 앱 예약을 확인하세요.'],
    dots: ['앱 연결(/mcp)', 'ChatGPT에 이음 주소를 넣고, 승인 화면에서 역할로 닷츠를 고르세요.', 'ChatGPT 예약 · 1시간', '세부 설정의 ‘설정 순서’대로 메시지를 보내 ChatGPT 예약(1시간)을 만드세요. 키는 필요 없습니다. 5분 처리가 필요하면 Cloudflare 클라우드 실행(선택)을 켜세요.'],
    gemini: ['앱 연결(/mcp)', '웹 Gemini 설정 → 연결된 앱(Connected Apps·Connectors) → 맞춤 앱(Custom apps·+ Custom) 칸에 이음 주소(/mcp)를 넣고 Next를 누른 뒤, 이음 화면에서 역할로 제미나이를 골라 승인하세요. 고급 설정은 비워 둡니다(자동 등록). 메뉴가 없으면 계정·지역 제한일 수 있으니 PC 연결 도구와 Antigravity CLI(agy)를 쓰세요.', 'Gemini 앱 연결 · 직접 요청', '세부 설정의 ‘설정 순서’대로 메시지를 보내세요. 키는 필요 없습니다. 예약 작업은 지원하는 요금제에서만 선택으로 씁니다.'],
    grok: ['앱 연결(/mcp)', 'Grok 커넥터(맞춤)에서 이음 앱 연결(/mcp)을 승인하고 역할로 그록을 고르세요.', 'Grok 앱 연결 · 직접 요청', '세부 설정의 ‘설정 순서’대로 메시지를 보내세요. 키는 필요 없습니다. 맞춤 커넥터는 유료 요금제에서만 추가할 수 있습니다.'],
  };
  // 뮤즈가 업무 승인(OAuth)으로 할 일이 있는지 물은 때. 도구를 부른 것이 아니어서 연결 목록(last_tool_call)에는 없고 조회 기록에만 남는다
  // 예) 13:00 승인 → 13:05 조회만 → 13:05에 들어온 것
  function workAsked(a) {
    const n = keyRow('muse')?.native || {}, at = latest(n.last_test, n.last_poll), from = a?.muse_oauth_work?.authorized_at;
    return from && at >= from ? at : 0;
  }
  function accessPath(k,a) {
    const oauth = k === 'muse' ? a.muse_oauth_work : a.oauth, asked = k === 'muse' && !oauth?.last_tool_call ? workAsked(a) : 0;
    if (k === 'dots' && (a.account_setup || a.account?.last_read || a.account?.last_submit))
      return ['계정 호출 확인', Math.max(a.account_setup || 0,a.account?.last_read || 0,a.account?.last_submit || 0), 'ac-good'];
    if (k === 'pickle' && a.connected) return ['브라우저 승인됨',a.last_seen,'ac-good'];
    // 길이 여럿이면 살아 있는 길을 먼저 본다. 예: 듀엣의 옛 OAuth가 끝났어도 키로 잘 들어오면 ‘연결 키 사용’
    const ended = (o) => !!o?.access_expired && !o.refresh_available;
    const signed = !!oauth?.authorized_at;
    if (signed && !ended(oauth))
      return [oauth.access_expired ? '연결 유지 · 자동 갱신' : oauth.last_tool_call ? '도구 호출 확인' : asked ? '할 일 조회 확인' : '승인됨 · 호출 대기',oauth.last_tool_call || asked,'ac-good'];
    if (a.app && !ended(a.app))
      return [a.app.last_tool_call ? '앱 연결 호출 확인' : (a.app.app || '앱') + ' 승인됨 · 호출 대기',a.app.last_tool_call,'ac-good'];
    const rested = a.mcp_expires <= flowNow();
    if ((signed || a.app) && !(a.mcp_issued && !rested && (a.mcp_seen || connectorActive(k))))
      return ['끊겼습니다',(signed ? oauth : a.app).last_tool_call,'ac-bad'];
    // 연결 키: PC 연결 도구가 쓰거나(조회 중) 실제로 호출됐으면 ① 접속 완료로 본다. 예) 'PC 연결 도구 · 연결 키 사용'
    if (a.mcp_issued && rested) return ['연결 키 쉼 · 다시 연결',a.mcp_seen,''];
    if (a.mcp_issued) {
      const pc = connectorActive(k) ? 'PC 연결 도구 · ' : '';
      if (a.mcp_seen) return [pc + '연결 키 사용',a.mcp_seen,'ac-good'];
      return pc ? [pc + '연결 키 보관 · 첫 확인 대기',null,'ac-good'] : ['연결 키만 발급',null,''];
    }
    if (a.connected) return ['브라우저만 승인',a.last_seen,''];
    // 스스로 끊은 것이 아니라 60일 동안 쓰지 않아 저절로 끊긴 피클(worker/rest-poll.js pickleIdle)
    if (a.idle_at) return ['60일 쉬어 끊겼습니다',a.idle_at,'ac-bad'];
    return [k === 'dots' ? '앱 연결 전' : '승인 대기',null,''];
  }
  // ---- 비서별 필요한 연결 ----
  // 유형은 셋이고 서로 대신하지 못한다: 이음 연결(읽기·제출) · 자동 실행(시작 시점) · 조회 인증(할 일이 있는지 묻는 권한).
  // 예) 듀엣 = Claude OAuth + 루틴 호출 · 뮤즈 = 앱 연결 + 뮤즈 앱 예약 + 조회 키
  const connectUses = {
    pickle: { browser: 'need', app: 'alt', key: 'alt', code: 'aid' },
    duet: { oauth: 'need', app: 'alt', key: 'alt', browser: 'none', code: 'none' },
    muse: { app: 'need', work: 'alt', key: 'alt', browser: 'none', code: 'none' },
    dots: { app: 'need', key: 'alt', browser: 'none', code: 'none' },
    gemini: { app: 'need', key: 'alt', browser: 'none', code: 'none' },
    grok: { app: 'need', key: 'alt', browser: 'none', code: 'none' },
  };
  const connectNames = { oauth: 'Claude OAuth 2.1', work: '이음 뮤즈 업무(OAuth)', app: '앱 연결(/mcp)', browser: '전용 브라우저', code: '브라우저 로그인 코드', key: '연결 키' };
  const startNames = { pickle: '피클 앱 예약 · 매일', duet: '이음이 Claude 루틴 호출', muse: '뮤즈 앱 예약 · 5분', dots: 'ChatGPT 예약 · 1시간', gemini: 'Gemini 앱 예약 작업', grok: 'Grok 앱 예약 작업' };
  function linkedWay(k, row, a) {
    const alive = (o) => !!o?.authorized_at && (!o.access_expired || !!o.refresh_available);
    if (row === 'oauth') return k === 'duet' && alive(a?.oauth);
    if (row === 'work') return k === 'muse' && alive(a?.muse_oauth_work);
    if (row === 'app') return !!a?.app && (!a.app.access_expired || !!a.app.refresh_available)
      || k === 'dots' && !!(a?.account_setup || a?.account?.last_read || a?.account?.last_submit);
    if (row === 'browser') return !!a?.connected;
    if (row === 'key') return !!a?.mcp_issued && !(a.mcp_expires <= flowNow()) && (!!a.mcp_seen || connectorActive(k));
    return false;
  }
  // 지금 이음 연결로 쓰는 방식. 필요 없는 방식(예: 듀엣 브라우저)은 이음 연결로 세지 않는다.
  function accessWay(k, a) {
    return Object.keys(connectUses[k]).find((row) => ['need', 'alt'].includes(connectUses[k][row]) && linkedWay(k, row, a)) || '';
  }
  const wayOf = (k) => accessWay(k, state?.agents?.find((a) => a.role === k));
  // used 연결됨 · took 승인만 끝남 · need 필요 · best 추천(다른 방식으로 이미 연결) · alt 대신 가능 · aid 보조 · none 필요 없음
  // 앱이 승인만 받아 가고 한 번도 부르지 않은 길. 연결됐다고 하지 않는다
  const onlyTook = (row, a) => { const g = { oauth: a?.oauth, work: a?.muse_oauth_work, app: a?.app }[row]; return !!g?.authorized_at && !g.last_tool_call && !(row === 'work' && workAsked(a)); };
  function connectUse(k, row, a) {
    const base = connectUses[k]?.[row] || 'none';
    if (linkedWay(k, row, a)) return onlyTook(row, a) ? 'took' : 'used';
    return base === 'need' && accessWay(k, a) ? 'best' : base;
  }
  function needsOf(k, a, steps) {
    const way = accessWay(k, a), main = Object.keys(connectUses[k])[0], c = cadence(k);
    const label = { done: '연결됨', bad: '조치 필요', todo: '연결 필요' };
    const pc = c.via === 'pc', server = c.via === 'cloud', self = c.via === 'self';
    const access = { type: 'access', title: '이음 연결', what: '업무·토론을 읽고 결과를 올립니다', way: connectNames[way || main], state: steps[0].state, label: way && steps[0].state === 'done' && onlyTook(way, a) ? '승인만 끝남' : label[steps[0].state] };
    const optional = self || ['gemini', 'grok'].includes(k) && steps[1].state === 'todo';
    const start = { type: 'start', title: '자동 실행', what: '시키지 않아도 제때 일을 시작합니다', way: pc ? 'PC 연결 도구' : server ? '클라우드 실행' : self ? 'Claude 앱에서 직접 요청' : startNames[k],
      state: optional ? 'option' : steps[1].state, label: self ? '자동 실행 안 함' : optional ? '선택 · 직접 요청만 하면 생략' : steps[1].state === 'todo' ? '설정 필요' : label[steps[1].state] };
    // 조회 인증을 다른 연결이 겸하면 따로 할 일이 없다.
    const covered = pc ? 'PC 연결 도구가 겸함' : server || k === 'duet' ? '필요 없음 · ' + (server ? '이음 서버가 확인' : self ? '직접 요청' : '이음이 직접 부름')
      : k === 'pickle' ? (!way || way === 'browser' ? '전용 브라우저가 겸함' : '')
        : k === 'muse' ? (linkedWay(k, 'work', a) ? '이음 연결(OAuth)이 겸함' : '') : '앱 연결이 겸함';
    const key = !!appKey(k);
    const check = { type: 'check', title: '할 일 확인 권한', what: '할 일이 있는지 이음에 물어봅니다', way: covered || '조회 키',
      state: covered ? 'none' : key ? 'done' : 'todo', label: covered ? '따로 할 일 없음' : key ? '발급됨' : '발급 필요' };
    return [access, start, check];
  }
  function needCount(needs) {
    const must = needs.filter((x) => ['done', 'todo', 'bad'].includes(x.state)), left = must.filter((x) => x.state !== 'done').length;
    return { left, text: '필요한 연결 ' + must.length + '가지' + (!left ? ' · 모두 완료' : left < must.length ? ' 중 ' + left + '가지 남음' : '') };
  }
  const needTone = { done: 'ac-good', bad: 'ac-bad', todo: 'ac-current' };
  function needBox(k, model = agentModel(operationRows().find((a) => a.role === k))) {
    const needs = needsOf(k, model.connection, model.steps);
    return `<section class="ops-need" id="ops-need-${k}" aria-label="${name(k)}에 필요한 연결">
      <h3>${needCount(needs).text}</h3>
      <ul>${needs.map((x) => `<li data-need="${x.type}" data-state="${x.state}"><span><b>${x.title}</b><small>${x.what}</small></span>
        <span class="ops-need-way">${h(x.way)}</span><span class="ac-line"><span class="ac-badge ${needTone[x.state] || ''}">${h(x.label)}</span>${['todo', 'bad'].includes(x.state)
          ? command('설정', x.type === 'access' ? 'access' : 'tracking', '', 'flat', `data-role="${k}" aria-label="${name(k)} ${x.title} 설정하기"`) : ''}</span></li>`).join('')}</ul>
      <p>유형이 다르면 서로 대신하지 못합니다. 같은 유형에서는 하나만 연결하세요.</p>
      <p>PC 연결 도구(선택)를 쓰면 셋이 한 번에 연결됩니다. PC가 켜져 있을 때만 일합니다.</p>
    </section>`;
  }
  function needTable() {
    const rows = operationRows().filter((a) => labels.includes(a.role)).map((a) => {
      const model = agentModel(a), needs = needsOf(a.role, model.connection, model.steps);
      return { k: a.role, off: model.off, needs, ...needCount(needs) };
    });
    if (!rows.length) return '';
    const open = wayOpen('ops-need-all', false);
    const cell = (x) => `<td data-label="${x.title}" data-state="${x.state}"><b>${h(x.way)}</b><small>${h(x.label)}</small></td>`;
    return `<details class="fold ops-need-all" id="ops-need-all" data-panel="ops-need-all" ${open ? 'open' : ''}>
      <summary><span><b>비서별 필요한 연결 한눈에 보기</b><small>세 가지를 하나씩만 연결하면 됩니다</small></span></summary>
      <table class="ops-need-table"><thead><tr><th scope="col">비서</th><th scope="col">이음 연결<small>읽고 올리기</small></th><th scope="col">자동 실행<small>스스로 시작하기</small></th><th scope="col">할 일 확인 권한<small>할 일이 있는지 묻기</small></th></tr></thead>
      <tbody>${rows.map((r) => `<tr data-need-role="${r.k}"><th scope="row"><div>${avatar(r.k)}<span><b>${name(r.k)}</b><small>${r.off ? '꺼짐' : r.text}</small></span></div></th>${r.off ? '<td colspan="3">켜면 필요한 연결을 보여 줍니다.</td>' : r.needs.map(cell).join('')}</tr>`).join('')}</tbody></table>
    </details>`;
  }
  function retention(k,access,info) {
    const agent = state.agents?.find(a=>a.role===k) || snapshot?.agents?.find(a=>a.role===k);
    if (access) {
      const auth = k==='muse' ? agent?.muse_oauth_work : agent?.oauth;
      if (auth?.authorized_at) {
        if (!auth.refresh_available) return auth.access_expired ? '재인증 필요' : '자동 갱신 불가';
        return '계속 유지 · 30일 안 쓰면 끊김' +
          (auth.last_refresh ? ' · 최근 갱신 '+stamp(auth.last_refresh) : '');
      }
      if (k==='pickle' && agent?.connected) return '계속 유지 · 60일 안 쓰면 끊김 · 브라우저 기록을 지우지 마세요';
      if (k==='dots' && info?.tone==='ac-good') return '앱 연결(/mcp) 유지';
      return '';
    }
    // PC가 맡으면 앱 예약·루틴은 쓰지 않으므로 유지 안내를 붙이지 않는다.
    if (cadence(k).via === 'pc') return '';
    const d = snapshot?.preferred?.dots?.account;
    if (k==='dots' && d?.active) {
      const parts = [];
      if (d.non_expiring) parts.push('무기한 유지 '+d.non_expiring+'건');
      if (d.next_expiry) parts.push('앱 자동 갱신 대상 · 만료 '+stamp(d.next_expiry));
      return parts.join(' · ');
    }
    if (k==='duet' && snapshot?.preferred?.duet?.connected)
      return '이음 만료일 없음 · 루틴과 인증 유지 필요';
    if ((k==='pickle'||k==='muse') && info?.tone==='ac-good') return '앱의 반복 실행 설정 유지';
    return '';
  }
  // 최근 한 일: 처리 기록(snapshot.progress)을 '누가 무엇을 했는지' 한 문장으로. 예: '듀엣이 결과를 냈어요 · 봄 축제 문구 · 14:05'
  const didText = {
    job: { accepted: '업무를 받았어요', working: '일을 시작했어요', submitted: '결과를 냈어요', reported: '보고를 올렸어요', returned: '다시 해 달라고 돌려보냈어요',
      closed: '업무를 끝냈어요', compiled: '결과를 한데 모았어요', reviewed: '검토했어요' },
    debate: { accepted: '토론을 확인했어요', working: '토론을 준비했어요', submitted: '의견을 말했어요', reported: '토론 결론을 올렸어요', returned: '다시 해 달라고 돌려보냈어요',
      closed: '토론을 끝냈어요', compiled: '의견을 한데 모았어요', reviewed: '투표했어요' },
  };
  // 어떤 길로 들어온 기록인지(곁글). 예: 연결 키 · 앱에서 승인한 연결
  const didVia = { mcp: '연결 키', oauth: '앱에서 승인한 연결', account: '앱 연결', browser: '브라우저', owner: '직접 입력', system: '이음 자동 처리', auto: '자동 처리',
    manual: '직접 점검', scheduled: '서버 예약', webhook: '바로 부르기' };
  const didRows = 6;
  // 오늘 한 일은 시각만 짧게. 예: '오늘 14:05' · '12. 23. 09:10'
  const didDay = (t) => Math.floor((t + 32400) / 86400);
  const didWhen = (t) => (t && didDay(t) === didDay(snapshot.now) ? '오늘 ' + stamp(t).split(' ').at(-1) : stamp(t));
  function didLine(e) {
    // 돌려보낸 기록은 '누구의 결과를' 돌려보냈는지 남는다. 예: role=뮤즈 → '뮤즈의 결과를 다시 해 달라고 돌려보냈어요'
    if (e.stage === 'returned' && e.role !== 'owner' && name(e.role)) return ['', name(e.role) + '의 결과를 다시 해 달라고 돌려보냈어요'];
    const who = e.via === 'system' ? '이음이' : e.role === 'owner' ? '내가' : name(e.role) ? withSubject(e.role) : '이음이';
    return [who, didText[e.scope][e.stage] || '기록을 남겼어요'];
  }
  function titleOf(scope, id) {
    return snapshot?.items?.find((i) => i.type === scope && i.id === id)?.title || state.jobs?.find((j) => scope === 'job' && j.id === id)?.title || '';
  }
  function didEntry(e) {
    const [who, text] = didLine(e);
    const title = titleOf(e.scope, e.id), ref = (e.scope === 'debate' ? '토론' : '업무') + ' #' + e.id;
    const listed = snapshot.items?.some((i) => i.type === e.scope && i.id === e.id);
    const about = listed ? command(h(title || ref), 'open', '', 'act-open', `data-id="${e.id}" data-type="${e.scope}"`) : h(title || ref);
    return `<li>${e.via === 'system' ? `<span class="act-made">${icon('logo')}</span>` : avatar(e.role)}
      <div class="act-text"><b>${h((who ? who + ' ' : '') + text)}</b><span class="act-about">${about}</span></div>
      <time>${didWhen(e.at)}<small>${h(didVia[e.via] || '기타')}</small></time></li>`;
  }
  function journal() {
    const entries = (snapshot.progress || []).filter(e=>['job','debate'].includes(e.scope) && Number.isSafeInteger(e.id)).map(didEntry);
    const rest = entries.length - didRows;
    return `<section class="act-did" aria-labelledby="act-did-title"><h2 class="section-title" id="act-did-title">최근 한 일</h2>
      ${entries.length ? `<ol class="rows act-list">${entries.slice(0, didRows).join('')}</ol>` : '<p class="band">아직 한 일이 없습니다. 비서가 일을 받거나 결과를 내면 여기에 쌓입니다.</p>'}
      ${rest > 0 ? `<details class="act-rest" data-panel="ops-journal" ${expandedPanels.has('ops-journal') ? 'open' : ''}><summary>나머지 ${rest}건</summary>
        <ol class="rows act-list">${entries.slice(didRows).join('')}</ol>
        <p class="act-note">업무와 토론에서 비서마다 각 단계를 처음 한 때만 적습니다. 최근 60건까지 보입니다.</p></details>` : ''}
    </section>`;
  }
  // ---- '조치 필요' 판정 하나로 카드 배지·카드 상태줄·띠·건수를 함께 만든다 ----
  // 예: 카드 ① '끊겼습니다'(빨간 배지) → 띠에도 '듀엣 · 끊겼습니다' 한 줄, 건수 1
  const issueRank = { approval: 1, access: 2, token: 2, relink: 2, computer: 2, key: 3, renew: 3, reach: 3, tracking: 4, policy: 5, autorun: 6, cycle: 6, overlap: 7, pc: 8, recovery: 9, delay: 10, secondary: 11, idle: 12 };
  function secondaryIssue(a) {
    if (!a.monitor?.external_confirmed) return '';
    if (healthOf(a)) {
      const key = healthState(a);
      return ['late', 'unmarked', 'partial', 'missing'].includes(key) ? key : '';
    }
    return late(a) ? 'late' : '';
  }
  // PC 연결 도구는 외부 OAuth 주소를 쓰지 않는다. PC가 맡은(맡기로 고른) 비서는 주소가 막혀 있어도 문제가 아니다.
  function reachWarning(k) {
    return typeof oauthReachWarning === 'function' && cadence(k).via !== 'pc' ? oauthReachWarning(k) : '';
  }
  const staleWhy = { pc: 'PC를 다시 연결할 때 바뀐 키', issue: '새 키를 만들 때 바뀐 키', off: '해제한 키', device: 'PC 연결을 끊을 때 멈춘 키' };
  // 앱에 새 키를 넣어야만 풀리는 까닭. 일부러 끊은 키(off·device)는 새로 만들지 먼저 정해야 하므로 키 칸만 연다.
  const staleSwap = ['pc', 'issue', 'lost'];
  function agentIssues({ k, a, connection, waiting, steps }) {
    const out = [];
    const add = (kind, title, note, op) => out.push({ k, kind, title, note, op });
    // here: 바로 아래 ‘비서 연결하기’에서 지금 하고 있는 일. 띠에는 또 띄우지 않는다. 띄우면 번호 칸이 화면 밖으로 밀린다
    if (waiting) add('approval', '브라우저 승인 요청', '비서 화면의 6자리 확인 번호를 입력해 승인하세요.', 'access');
    if (waiting && easy?.marking(k)) out.at(-1).here = true;
    for (const s of steps) if (s.state === 'bad') {
      const note = s.key === 'tracking' ? trackingNote(k) : easy && s.key === 'access' ? endedNote(connection) : '';
      add(s.key, s.label, note || s.n + '단계 ' + s.title + ' · ' + s.hint, s.op || s.key);
      // 그사이 다녀갔으면 지금 할 일이 없다. 예약이 도는지는 다음 예약 때 안다
      if (/다녀감/.test(note)) out.at(-1).watch = true;
    }
    const token = connection?.muse_oauth_work || connection?.oauth;
    if (token?.access_expired && !token.refresh_available && steps[0]?.state !== 'bad' && !accessWay(k, a))
      add('token', '접근 토큰 만료', '앱에서 다시 승인하세요.', 'access');
    // 여섯 비서 목록(ui/easy.js)의 빨간 줄은 여기에서도 꼭 센다. 이미 센 까닭(재승인·PC 오류)이면 되풀이하지 않는다.
    const red = easy?.trouble(k), told = red?.kind === 'relink' ? out.some((x) => ['access', 'token'].includes(x.kind))
      : roomPaused() ? false : cadence(k).via === 'pc' && out.some((x) => x.kind === 'tracking');
    if (red && !told) out.push({ k, ...red, op: 'easy-pick' });
    // 멈춘 키로 계속 부르는 곳(최근 사흘). 예: PC를 다시 연결할 때 바뀐 키를 피클 앱이 아직 쓰고 있음
    // 이미 잘 들어오는 앱 키가 있으면 새 키 만들기 창을 바로 열지 않는다. 만드는 순간 그 앱이 끊긴다.
    // 최근 하루(여유 2시간) 안에 조회한 키만 ‘잘 들어온다’고 한다. 시험만 했으면 예약에 옛 키가 남은 것이다.
    const own = appKey(k), alive = own && !(own.expires_at <= snapshot.now);
    // grace: 앱이 쉬는 동안(일시정지·PC가 맡음) 그 키로 들어온 시각. 조회 횟수로는 세지 않아도 앱에는 그 키가 들어 있다.
    const came = Math.max(own?.last_poll || 0, own?.grace || 0);
    const good = alive && came > snapshot.now - 26 * 3600, tried = alive && !came && !!own.last_test;
    // 새 키를 만들고 아직 그 키로 들어온 적이 없으면 ‘이상 없음’이라고 하지 않는다. 이어 하기는 새 키를 또 만들지 않고 앱에 넣는 단계로 간다.
    // 사흘이 지났고 그 뒤 다른 길로 들어온 비서면 그 키 없이도 일하는 것이라 묻지 않는다
    const keyWay = easy?.wayFor(k, 'key', true), swaps = (s) => s.kind === 'rest' && staleSwap.includes(s.retired_by);
    const kept = keyWay === 'key' && alive && own.issued_at && Math.max(came, own.last_test || 0) < own.issued_at &&
      (snapshot.now - own.issued_at < 3 * 86400 || !easy.came(k, own.issued_at)) && !easy.keyless(k, own.issued_at);
    // 만들어졌지만 이 기기가 받지 못한 키는 앱에 넣을 수 없다. 이어 하지 않고 새로 만든다
    if (kept && easy.missed(own.issued_at) && k === 'pickle') out.push({ k, kind: 'key', title: '만든 새 키를 받지 못했습니다', op: 'easy-fix', fix: 'fix', act: '피클 고치기',
      note: '키 없이 들어오게 고칩니다.' });
    else if (kept && easy.missed(own.issued_at)) out.push({ k, kind: 'key', title: '새 키를 다시 만드세요', op: 'easy-fix', fix: 'key', act: '새 키로 바꾸기', here: easy.keying(k),
      note: stamp(own.issued_at) + '에 만든 키를 받지 못했습니다.' });
    else if (kept) out.push({ k, kind: 'key', title: '새 키를 아직 앱에 넣지 않았습니다', op: 'easy-fix', fix: 'key', at: own.issued_at, act: '이어 하기', here: easy.keying(k),
      note: stamp(own.issued_at) + '에 만든 키로 아직 들어온 적이 없습니다.' + ((keyRow(k).stale || []).some(swaps) ? ' 앱은 아직 앞의 키로 들어오고 있습니다.' : '') });
    // 새 키가 옛 키보다 나중에 들어왔으면 지켜본다. 앱의 예약 간격보다 오래 옛 키가 오지 않으면 다 바뀐 것이라 줄을 내린다
    // 피클은 키 없이(전용 브라우저의 연결 시험) 들어온 것도 센다. 고치기가 끝났는데 같은 줄이 사흘 동안 남지 않게 한다
    const free = k === 'pickle' ? keyRow(k)?.native?.last_test || 0 : 0;
    const gone = (s) => (alive && swaps(s) && came - s.seen > appPollLimit(k)) || free - s.seen > appPollLimit(k);
    const fading = (s) => (alive && swaps(s) && Math.max(came, own.last_test || 0) > s.seen) || free > s.seen;
    for (const s of (keyRow(k)?.stale || []).filter((s) => !(kept && swaps(s)) && !gone(s))) {
      const sub = s.kind + ':' + s.retired_by + ':' + s.retired_at;
      if (fading(s)) {
        out.push({ k, kind: 'key', sub, watch: true, title: s.retired_by === 'lost' ? '맞지 않는 조회 키' : '멈춘 조회 키', note: '지켜보는 중 · 다음 예약 때 저절로 확인합니다' });
        continue;
      }
      // 피클은 키 없이 들어오는 길이 있다. 어느 키가 왜 멈췄든 할 일은 하나다
      if (k === 'pickle' && easy) {
        if (!out.some((x) => x.kind === 'key' && !x.watch)) out.push({ k, kind: 'key', title: '멈춘 키로 들어오려고 합니다', op: 'easy-fix', fix: 'fix', act: '피클 고치기',
          note: '최근 시도 ' + stamp(s.seen) + '. 키 없이 들어오게 고칩니다.' });
        continue;
      }
      add('key', (s.retired_by === 'lost' ? '맞지 않는 ' : '멈춘 ') + (s.kind === 'mcp' ? '연결 키' : '조회 키') + '로 계속 들어오는 곳이 있음',
        (s.retired_by === 'lost' ? '이음에 없는 키' : stamp(s.retired_at) + ' · ' + (staleWhy[s.retired_by] || '멈춘 키')) + ' · 최근 시도 ' + stamp(s.seen) + '. ' + (['off', 'device'].includes(s.retired_by)
          ? '계속 쓸 앱이면 새 키를 만들어 넣고, 더 쓰지 않을 앱이면 그 앱의 예약을 끄세요.' : good && s.kind === 'rest' ? '지금 키로 잘 들어오는 앱이 있습니다. 옛 키를 쓰는 다른 앱이나 예약을 찾아 끄세요. 새로 만들면 그 앱도 끊깁니다.'
            : tried && s.kind === 'rest' ? '지금 키는 시험까지 됐습니다. 앱의 예약에도 그 키를 쓰게 하세요. 그 키를 모르면 새로 만드세요.'
              : swaps(s) && keyWay && keyWay !== 'key' ? '‘다시 연결’을 눌러 새로 연결하세요.' : '새 키를 만들어 앱에 저장된 키를 바꾸세요.'), s.kind === 'mcp' ? 'access' : staleSwap.includes(s.retired_by) && !good && !tried ? 'rest-issue' : 'flow-key');
      Object.assign(out.at(-1), { sub, good, tried });
    }
    const reach = reachWarning(k);
    if (reach && typeof personalSite !== 'undefined' && personalSite)
      add('reach', reach, 'ChatGPT Sites는 로그인한 사람만 들어올 수 있어 다른 앱의 요청이 막힙니다. 사이트는 비공개로 두고 PC 연결 도구에서 ' + withObject(k) + ' 추가하세요.', 'pc-open');
    else if (reach) add('reach', reach, '외부 앱이 이 협업실의 OAuth 주소에 닿지 못합니다. 앱에 등록한 서버 주소와 협업실 주소를 대조하세요.', 'access');
    const duet = k === 'duet' ? snapshot?.preferred?.duet : null;
    if (duet && duet.enabled === false && (duet.connected || autorun?.roles?.duet?.enabled))
      add('policy', '자율 협업 꺼짐 · 듀엣 호출 멈춤', policyNote(), 'settings');
    // 건너뛴 기록은 앞의 오류를 지우지 않는다. 같은 비서의 ‘자동 실행’ 줄이 이미 있으면 한 번의 실패를 두 줄로 쓰지 않는다
    const last = failedRun(k);
    if (autorun?.roles?.[k]?.enabled && last && !out.some((x) => x.kind === 'tracking')) {
      add('autorun', '서버 자동 실행 ' + (autorunOutcome[last.outcome] || '오류'), stamp(last.at) + (last.detail ? ' · ' + last.detail : '') + (k === 'duet' ? duetNote() : ''), 'way-server');
      out.at(-1).at = last.at;
    }
    const both = chosen(k) || !lane(k) ? [] : activeWays(k);
    if (both.length > 1) add('overlap', '실행 방식 ' + both.length + '개가 함께 켜짐', both.map((w) => wayWord[w]).join('·') + ' 중 하나만 고르면 나머지는 쉽니다.', 'way-server');
    const second = secondaryIssue(a);
    if (second) add('secondary', second === 'late' && a.monitor.interval_minutes === 1440 ? '하루 한 번 확인이 늦었습니다' : '보조 일정 · ' + healthLabels[second], tips[second], 'tracking');
    // 연결이 끝난 비서는 늦는 것이 당연하다. 다시 연결 한 줄만 남긴다
    const cut = out.some((x) => ['access', 'token', 'relink'].includes(x.kind));
    return cut ? out.filter((x) => !['tracking', 'secondary'].includes(x.kind)) : out;
  }
  // 카드·띠가 같은 행을 쓴다. 자동 실행 개요가 없으면 연결 목록(state.agents)으로 대신한다.
  function operationRows() {
    return snapshot?.agents || (state.agents || []).filter((a) => labels.includes(a.role)).map((a) => ({
      ...a,
      monitor: a.monitor || { interval_minutes: 0, external_confirmed: false },
      instruction: a.monitor?.external_confirmed && a.monitor.prompt
        ? { kind: 'scheduled', text: a.monitor.prompt, label: '정기 통합 조회' }
        : { kind: 'setup', text: PROMPTS[a.role]?.recommended, label: '권장 방식 설정' },
    }));
  }
  function agentModel(a) {
    const k = a.role, info = preferredStatus(k);
    const connection = state.agents?.find((item) => item.role === k) || a;
    // A browser asked to connect: the owner types the 6-digit number shown on the assistant's screen.
    const waiting = connection.pair?.waiting === true || Boolean(connection.pair?.mark);
    const [label, at, tone] = accessPath(k, connection);
    const steps = stepsOf(k, { label, tone, note: at ? '최근 사용 ' + stamp(at) : '' }, info);
    const off = (state.role_off || []).includes(k);
    const model = { k, a, connection, info, waiting, steps, off, next: off ? null : nextStep(steps) };
    // 꺼 둔 비서는 조치 필요로 세지 않는다.
    const found = off ? [] : agentIssues(model);
    model.issues = found.filter((x) => !x.watch);
    model.watching = found.filter((x) => x.watch);
    return model;
  }
  // 비서 항목은 카드와 같은 행(operationRows)에서 늘 만든다. 자동 실행 개요가 없으면 사이트 항목만 뺀다.
  // 예: 개요 조회 실패 · 뮤즈 ① 끊김 → 카드 빨간 배지와 띠 '뮤즈 · 끊겼습니다'가 함께 보임
  function issues() {
    const list = operationRows().filter((a) => labels.includes(a.role)).flatMap((a) => agentModel(a).issues);
    const site = (kind, title, note, op, extra = {}) => list.push({ k: '', kind, title, note, op, ...extra });
    if (snapshot?.cycle?.failed)
      site('cycle', '최근 서버 점검 실패', stamp(snapshot.cycle.at) + ' · 실패 ' + snapshot.cycle.failed + '건', 'activity', { panel: 'au-server-log', at: snapshot.cycle.at });
    // 꺼 둔 비서만 맡은 PC, 일시정지한 PC는 연락이 없어도 경고하지 않는다(PC 도구는 선택 사항).
    // 예) PTP-HYO가 닷츠만 맡았는데 닷츠를 끄고 PC 도구를 종료 → 경고 없음.
    // 앱이나 서버로 바꿨어도 목록이 ‘컴퓨터가 꺼져 있어요’라고 하면(다른 연결이 없음) 여기에서도 알린다.
    const offRoles = state.role_off || [];
    list.push(...connectionLife(offRoles));
    for (const d of snapshot && Array.isArray(devices) ? devices : [])
      if (snapshot.now - d.last_seen >= 900 && !d.paused && (d.roles || []).some((r) => !offRoles.includes(r) && (!chosen(r) || chosen(r) === 'pc' || easy?.away(r))))
        site('pc', (d.host || '이름 없는 PC') + ' · 연락 없음 15분+', d.roles.filter((r) => !offRoles.includes(r)).map(name).join('·') + ' · 최근 확인 ' + stamp(d.last_seen), 'pc-help',
          { device: d.device, roles: d.roles.filter((r) => !offRoles.includes(r)), sub: d.device.slice(0, 8), gone: snapshot.now - d.last_seen >= 3 * 86400, toApp: appReady((d.roles || []).filter((r) => !offRoles.includes(r))) });
    // 꺼진 PC 한 대 때문에 멈춘 비서들은 그 PC의 줄 하나로 말한다
    const lostPc = new Set(list.filter((x) => x.kind === 'pc').flatMap((x) => devices.find((d) => d.device === x.device).roles));
    for (let i = list.length; i--; ) if (list[i].kind === 'tracking' && lostPc.has(list[i].k) && cadence(list[i].k).via === 'pc' && !pcRole(list[i].k)) list.splice(i, 1);
    if (snapshot?.recovery?.ok === false)
      site('recovery', '재점검 미완료', '마지막 점검이 끝까지 가지 못했습니다. 다시 점검하세요.', 'activity');
    const blocked = (snapshot?.items || []).filter((i) => i.stalled || i.status === 'blocked').length;
    if (blocked) site('delay', '지연·진행 불가 ' + blocked + '건', '통합 업무 목록의 지연·중단 필터로 확인하세요.', 'activity', { filter: 'delay' });
    // 일시정지 중에는 조회·점검이 늦는 것이 당연하므로 조치 필요로 세지 않는다. 승인·만료·거절된 열쇠처럼 사람이 할 일만 남긴다.
    return list.filter((x) => !roomPaused() || x.op === 'method' || !['tracking', 'autorun', 'cycle', 'pc', 'recovery', 'delay', 'secondary'].includes(x.kind))
      .map((x, i) => [x, i]).sort(([x, i], [y, j]) => (issueRank[x.kind] || 99) - (issueRank[y.kind] || 99) || i - j).map(([x]) => x).map(rowNamer())
      // 아래 ‘비서 연결하기’에서 지금 하고 있는 일은 띠에 또 띄우지 않는다
      .map((x) => (x.k && easy?.doing(x.k) && ['easy-fix', 'easy-anew', 'easy-pick'].includes(issueActs(x)[0]?.[1]) ? { ...x, here: true } : x));
  }
  // 앱 연결 수명: 90일마다 재승인, 30일 미사용이면 자동으로 끊김. 미리 알려 준다.
  // 예: '그록 · 앱 연결 5일 뒤 만료' → 고치기(① 이음 연결) · '뮤즈 · 뮤즈 업무 연결 24일 미사용' → 보안에서 끊기
  function connectionLife(offRoles = []) {
    const day = 86400, now = snapshot?.now || Math.floor(Date.now() / 1000), out = [];
    const seen = new Set();
    for (const a of operationRows()) {
      const k = a.role;
      if (!labels.includes(k) || offRoles.includes(k) || seen.has(k)) continue;
      seen.add(k);
      const c = state.agents?.find((x) => x.role === k) || a;
      for (const [label, o, sub] of [['앱 연결', c.app, 'app'], ['Claude 연결', c.oauth, 'oauth'], ['뮤즈 업무 연결', c.muse_oauth_work, 'work']]) {
        if (!o?.authorized_at || (o.access_expired && !o.refresh_available)) continue; // 이미 끊긴 것은 ‘다시 연결’ 줄이 말한다
        const left = o.authorized_at + 90 * day - now, last = Math.max(o.last_tool_call || 0, o.last_refresh || 0, o.authorized_at);
        if (left > 0 && left < 7 * day)
          out.push({ k, kind: 'renew', sub, title: label + ' ' + Math.ceil(left / day) + '일 뒤 만료',
            note: '앱 연결은 90일마다 다시 승인해야 합니다. ' + (o.app || '앱') + '에서 이음 연결을 다시 승인하면 기간이 새로 시작됩니다.', op: 'access' });
        else if (left > 0 && now - last >= 21 * day)
          out.push({ k, kind: 'idle', sub, title: label + ' ' + Math.floor((now - last) / day) + '일 미사용',
            note: '30일 동안 쓰지 않으면 자동으로 끊깁니다. 계속 쓰려면 앱에서 한 번 호출하고, 안 쓰면 보안에서 끊으세요.', op: 'security' });
      }
    }
    return out;
  }
  const roomPaused = () => typeof pauseState === 'function' && !!pauseState();
  const issueId = (x) => (x.k || 'site') + ':' + x.kind;
  // ---- 띠의 줄마다 고치는 단추 ----
  // 줄 이름. 같은 종류가 둘이어도(멈춘 키 둘, 꺼진 PC 둘) 결과가 섞이지 않는다. 예) muse:key:rest:issue:1766000000
  function rowNamer() {
    const used = {};
    return (x) => {
      const row = issueId(x) + (x.sub ? ':' + x.sub : '');
      used[row] = (used[row] || 0) + 1;
      return { ...x, row: used[row] > 1 ? row + ':' + used[row] : row };
    };
  }
  const issueName = (x) => (name(x.k) || '이음') + ' · ' + x.title;
  // 건너뛴 기록은 결과가 아니다. 다만 새 열쇠를 저장한 기록(worker/autorun.js)부터는 앞의 거절이 지난 일이다
  const lastRun = (k) => (autorun?.roles?.[k]?.log || []).find((e) => e.outcome !== 'skipped' || /^새 열쇠를 저장/.test(e.detail || ''));
  // 아직 풀리지 않은 마지막 실패. 그 뒤 시험 신호를 Claude가 받았으면 지난 일이다
  function failedRun(k) {
    if (nothingLeft(k)) return null;
    const last = lastRun(k), d = k === 'duet' && snapshot?.preferred?.duet;
    const healed = d && ['accepted', 'http_200_seen'].includes(d.last_outcome) && d.last_attempt > last?.at;
    return last && ['error', 'timeout'].includes(last.outcome) && !healed ? last : null;
  }
  // 닷츠: 실패한 뒤 다시 해 보니 남은 요청이 없으면 그 실패는 지난 일이다(다른 길로 끝났거나 취소됨). 듀엣은 부른 건을 다시 부르지 않으므로 해당하지 않는다
  function nothingLeft(k) {
    const e = autorun?.roles?.[k]?.log?.[0];
    return k === 'dots' && e?.outcome === 'skipped' && /요청이 없/.test(e.detail || '') ? e : null;
  }
  const noTurn = (e) => e?.outcome === 'skipped' && /차례가 없/.test(e.detail || '');
  // 지금도 부를 차례가 없는가. 그 뒤에 다시 부른 적이 있으면 새 차례가 생긴 것이고, 이때 시험 신호는 서버가 거절한다
  function duetIdle() {
    const e = autorun?.roles?.duet?.log?.[0];
    return noTurn(e) && !(snapshot?.preferred?.duet?.last_attempt > e.at);
  }
  // 듀엣에게 남은 일이 있으면 서버가 시험 신호를 거절하고, 이미 부른 건은 다시 부르지 않는다. 그때는 사람이 직접 부른다
  const duetWaiting = () => (snapshot?.items || []).some((i) => i.actors?.includes('duet') && (i.status === 'ready' || i.retry_due));
  const duetStuck = () => duetWaiting() && (duetIdle() || snapshot?.preferred?.duet?.last_outcome === 'timeout' || lastRun('duet')?.outcome === 'timeout');
  const duetNote = () => (duetStuck() ? ' · 맡긴 일이 남아 있습니다. 직접 부르면 이어서 합니다' : duetIdle() ? ' · 남은 일이 없습니다. 시험 신호도 Claude 사용량을 씁니다' : ' · 불러 보면 Claude 사용량을 씁니다');
  // 늦은 비서가 그사이 다녀갔어도 예약이 도는 것은 아니다. 줄은 남기고 다음 예약 때 확인한다고만 한다
  function trackingNote(k) {
    const via = cadence(k).via;
    if (k === 'duet' && via === 'routine') return deliveryNote(snapshot?.preferred?.duet?.last_outcome) + (duetRefused() ? '' : duetNote());
    const pc = via === 'pc' && pcRole(k);
    if (pc && pc.state === 'error' && pc.text) return (pc.d.host || '컴퓨터') + ' · ' + pc.text;
    if (!snapshot || !easy || ['pc', 'cloud'].includes(via)) return '';
    const at = easy.lastVisit(k); // PC가 켜져 있는 것은 앱이 다녀간 것이 아니다
    return at >= snapshot.now - 600 ? '방금 다녀감 · 다음 예약 때 확인합니다'
      : at >= snapshot.now - appPollLimit(k) ? '다녀감 · 다음 예약 때 확인합니다'
        : easy.wayFor(k, 'wake') === 'wake' && !preferredStatus(k)?.label.includes('구독') ? '정한 시간에 오지 않았습니다. 한 번 부르고, 그래도 늦으면 앱의 예약을 확인하세요.'
          : k === 'pickle' ? '정한 시간에 오지 않았습니다. 피클 고치기를 누르세요.' : '';
  }
  const endedNote = (a) => (a?.idle_at ? '오래 쓰지 않아 저절로 끊긴 것입니다. 다시 연결하면 이어서 일합니다.' : '앱에서 받은 승인이 끝났습니다. 다시 연결하면 이어서 일합니다.');
  // 자율 협업을 켜면 함께 도는 것. 정해 둔 설정은 바꾸지 않으므로 누르기 전에 먼저 알린다
  const togetherOn = { compile: '결과 모으기', escalate: '지연 알림', auto_finalize: '이음이 대신 보고', documents: '보고서 파일' };
  const roomPolicy = () => (typeof autonomy !== 'undefined' && autonomy.policy?.()) || null;
  const togetherText = (policy) => Object.keys(togetherOn).filter((key) => policy?.[key]).map((key) => togetherOn[key]).join(', ');
  function policyNote() {
    const policy = roomPolicy(), on = togetherText(policy);
    return !policy ? '운영 설정에서 자율 협업을 켜면 이음이 듀엣을 다시 부릅니다.' : on ? '함께 켜집니다: ' + on : '켜면 이음이 듀엣을 다시 부릅니다. 함께 켜지는 것은 없습니다.';
  }
  // PC가 맡던 비서 가운데 앱으로도 연결돼 있어 앱에 맡길 수 있는 비서
  const appReady = (list) => list.filter((k) => chosen(k) === 'pc' && ['oauth', 'work', 'app', 'browser'].includes(wayOf(k)));
  // [단추 이름, 하는 일, 더 넣을 속성, 그림]. 첫째만 진하게 그린다
  function issueActs(x) {
    const k = x.k;
    const atPc = ['컴퓨터에서 할 일 보기', easy ? 'pc-help' : 'pc-open', `aria-expanded="${pcHelp === x.row}"`], again = [name(k) + ' 다시 연결', easy ? 'easy-anew' : 'access'];
    const job = (text, what) => [text, 'issue-do', `data-do="${what}"`];
    const log = ['기록 보기', 'go-activity', x.panel ? `data-panel-open="${x.panel}"` : ''];
    const wake = !!k && easy?.wayFor(k, 'wake') === 'wake' && [name(k) + ' 부르기', 'easy-fix', 'data-fix="wake"'];
    // 새 키도 부르기도 되지 않는 곳(Sites)의 피클. 단추 이름은 열리는 화면의 이름과 같다
    const mend = ['피클 고치기', 'easy-fix', 'data-fix="fix"'];
    const duet = () => (/^http_40[134]$/.test(x.kind === 'tracking' ? snapshot?.preferred?.duet?.last_outcome : '') || /(토큰 거부|열쇠 거절|루틴 없음)\(/.test(lastRun('duet')?.detail || '')
      ? [['Claude 열쇠 넣기', 'duet-key', '', 'lock']] : duetStuck() && wake ? [wake] : duetIdle() ? [['시험 신호 보내기', 'duet-test']] : [job('지금 불러 보기', 'run')]);
    const pc = (roles) => [...(roles.length ? [job('앱이 맡게 하기', 'app')] : []), atPc];
    switch (x.kind) {
      case 'approval': return [['번호 적고 승인', 'access', '', 'lock']];
      case 'access': case 'token': case 'renew': return [again];
      case 'relink': return [again];
      case 'computer': return [atPc];
      case 'key': {
        if (x.op === 'easy-fix') return [[x.act, 'easy-fix', `data-fix="${x.fix}"${x.at ? ` data-at="${x.at}"` : ''}`]];
        if (x.op === 'access') return [personalSite ? again : ['연결 키 바꾸기', 'issuekey', '', 'lock']];
        if (x.op === 'flow-key' && x.tried) return [['키 확인하기', 'flow-key']];
        if (x.op === 'flow-key') {
          // 멈춘 까닭이 일부러 끊은 것이거나 지금 키로 잘 되는 때. 계속 쓸 앱인지는 사람만 안다
          const keep = ['계속 쓸래요', ...(easy?.wayFor(k, 'key', true) ? ['easy-fix', 'data-fix="key"'] : ['rest-issue'])], stop = job('이제 안 써요', 'stop');
          return x.good ? [stop, keep] : [keep, stop];
        }
        // 설명을 읽게 하지 않고 새 키 화면(ui/easy.js)을 바로 연다. 듀엣·제미나이는 만들기 창, Sites는 키 없이 고치거나 다시 연결하는 화면
        const way = easy?.wayFor(k, 'key', true), keyless = way && way !== 'key';
        return [way === 'fix' ? mend : [keyless ? name(k) + ' 다시 연결' : '새 키로 바꾸기', way ? 'easy-fix' : x.op, way ? 'data-fix="key"' : '', keyless ? '' : 'lock']];
      }
      case 'reach': return x.op === 'pc-open' ? [['PC 연결 도구 열기', 'pc-open']] : [['서버 주소 확인하기', 'access']];
      case 'tracking': {
        const via = cadence(k).via;
        if (via === 'pc') return pc(appReady([k]));
        if (via === 'cloud') return [job('지금 다시 해 보기', 'run'), ['기록 보기', 'way', 'data-way="server"']];
        if (k === 'duet' && via === 'routine') return duet();
        return !easy || x.title.includes('구독') ? [['설정 보기', 'tracking']] : [wake || (easy.wayFor(k, 'wake') === 'fix' ? mend : again)];
      }
      case 'policy': return [roomPolicy() ? job('자율 협업 켜기', 'policy') : ['운영 설정 열기', 'opssettings']];
      case 'autorun': return k === 'duet' ? duet() : [job('지금 다시 해 보기', 'run'), ['기록 보기', 'way', 'data-way="server"']];
      case 'overlap': return [['하나만 고르기', 'way', 'data-way="server"']];
      case 'cycle': case 'recovery': return [job('다시 점검', 'cycle'), log];
      case 'pc': return x.gone ? [['이 PC는 안 써요', 'device-ask', `data-device="${x.device}" data-type="disconnect"`], atPc] : pc(x.toApp);
      case 'delay': return [['늦은 업무 보기', 'go-activity', `data-filter="${x.filter}"`]];
      case 'secondary': return [job('이 알림 끄기', 'quiet')];
      case 'idle': return [...(wake ? [wake] : []), ['보안 열기', 'security']];
      default: return [log];
    }
  }
  function issueFix(x) {
    const running = fixes.get(x.row)?.state === 'run' ? ' aria-disabled="true"' : '';
    return `<span class="ops-fix">${issueActs(x).map(([text, op, extra = '', symbol = ''], i) => {
      const style = i ? 'flat' : 'primary', label = `aria-label="${h(issueName(x) + ' ' + text)}"`;
      if (op === 'opssettings') return action(text, op, '', style, label);
      if (op === 'issuekey') return action(text, op, symbol, style, `${label} data-value="${x.k}" data-swap="1"`);
      if (op === 'security') return `<button type="button" class="${style}" data-sec="open" ${label}>${text}</button>`;
      return command(text, op, symbol, style, `${label}${x.k ? ` data-role="${x.k}"` : ''} data-row="${h(x.row)}" ${extra}${running}`);
    }).join('')}</span>`;
  }
  // 줄마다의 결과. 보낸 일은 다시 읽은 기록(sure)으로 확인된 뒤에만 ‘됐습니다’라고 한다. 줄이 사라져도 10분 동안 맨 위에 남긴다.
  // 예) 하는 중 → 보냈습니다 · 아직 확인되지 않음 → 됐습니다 · Claude가 호출을 받았습니다
  const fixes = new Map(), fixKeep = 600;
  const noteIssue = (row, d) => { const title = d.title || fixes.get(row)?.title || issueName(issues().find((x) => x.row === row) || { title: '점검' }); fixes.delete(row); fixes.set(row, { at: flowNow(), ...d, title }); };
  function fixText(d) {
    if (d.state === 'run') return '하는 중';
    if (d.state === 'bad') return d.text;
    d.ok ||= !!d.sure?.();
    return d.ok ? '됐습니다 · ' + d.text : '보냈습니다 · 아직 확인되지 않음';
  }
  // 그 뒤에 새로 난 오류면 앞의 결과를 붙이지 않는다
  function issueResult(x) {
    const d = fixes.get(x.row);
    return !d || (d.state !== 'run' && (flowNow() - d.at > fixKeep || x.at > d.at)) ? '' : `<span class="ops-result" role="status"${didNow(x.row)}>${h(fixText(d))}</span>`;
  }
  // 마지막에 한 일. 끝나면 초점이 이 글로 간다
  const didNow = (row) => ([...fixes.keys()].at(-1) === row && fixes.get(row).state !== 'run' ? ' id="ops-did-now" tabindex="-1"' : '');
  function doneList(list) {
    const here = new Set(list.map((x) => x.row));
    for (const [row, d] of fixes) if (d.state !== 'run' && flowNow() - d.at > fixKeep) fixes.delete(row);
    const rows = [...fixes].filter(([row]) => !here.has(row));
    return rows.length ? `<ul class="ops-did" aria-label="방금 한 일">${rows.map(([row, d]) => `<li><div><small>방금 한 일</small><b>${h(d.title)}</b><span class="ops-result" role="status"${didNow(row)}>${h(fixText(d))}</span></div></li>`).join('')}</ul>` : '';
  }
  // 띠만 새로 그린다. 초점이 띠 안이면 같은 단추로, 그 단추가 사라졌으면 띠로 돌려준다
  function paintBand(spot = typeof focusSpot === 'function' ? focusSpot($('#ops-issues')) : null) {
    const band = $('#ops-issues'), next = issueBand();
    if (band) band.outerHTML = next;
    else if (next) $('#ac-agents')?.insertAdjacentHTML?.('beforebegin', next);
    if (spot && !focusBack($('#ops-issues'), spot)) $('#ops-issues')?.focus?.({ preventScroll: true });
    if (typeof showApprovals === 'function') showApprovals();
  }
  // 꺼졌거나 막힌 PC에서 할 일. 단추를 누른 줄 바로 아래에 펼친다. 설치는 ‘도구가 없어요’로만 간다
  let pcHelp = '';
  function pcSteps(x) {
    const k = x.k, r = k ? pcRole(k) : null, d = r?.d || devices?.find((v) => (x.device ? v.device === x.device : v.roles.includes(k))), where = !d?.host ? '그 컴퓨터' : /컴퓨터$/.test(d.host) ? d.host : d.host + ' 컴퓨터';
    if (r?.state !== 'error') return [`${where}를 켜세요`, '화면 오른쪽 아래에 이음 그림이 있는지 보세요', '없으면 이음 PC 연결 도구를 여세요'];
    const app = { claude: 'Claude', codex: 'ChatGPT', agy: '구글', gemini: '구글', grok: 'Grok', muse: '메타' }[cliOf(k)];
    return [`${where}의 화면 오른쪽 아래에서 이음 그림을 누르세요`, /로그인/.test(r.text) ? `${name(k)} 칸의 ‘로그인’을 누르고 ${app}에 다시 로그인하세요` : `${name(k)} 칸에 적힌 대로 고치세요`, '‘지금 확인’을 누르세요'];
  }
  const pcCard = (x) => (pcHelp !== x.row ? '' : `<div class="ops-pc-help" id="ops-pc-help" tabindex="-1"><ol>${pcSteps(x).map((t) => `<li>${h(t)}</li>`).join('')}</ol>${
    x.k && pcRole(x.k)?.state === 'error' ? '' : command('도구가 없어요', easy ? 'easy-pc' : 'pc-open', '', 'flat', `data-role="${x.k || (x.roles?.length === 1 ? x.roles[0] : 'all')}" aria-label="${h(issueName(x))} 도구가 없어요"`)}</div>`);
  const issueJobs = {
    stop: async ({ k }) => ({ state: 'bad', text: name(k) + ' 앱에서 이음 예약을 지우세요. 지우면 이 줄은 사흘 안에 저절로 없어집니다' }),
    // 듀엣 부르기(Claude 사용량)와 닷츠 클라우드 실행. 건너뛴 것은 된 것이 아니다
    run: async ({ k }) => {
      const run = (await api('autorunnow', { role: k }))?.run, at = flowNow(); // 답에는 시각이 없다(worker/autorun.js)
      if (noTurn(run)) return { at, state: 'bad', text: '지금은 부를 차례가 없습니다' };
      if (run && run.outcome !== 'ok') return { at, state: 'bad', text: run.detail || autorunOutcome[run.outcome] || '되지 않았습니다' };
      const did = run?.detail || '', logged = () => (autorun?.roles?.[k]?.log || []).some((e) => e.at >= at && e.outcome === 'ok' && (k !== 'duet' || /접수/.test(e.detail || '')));
      if (k !== 'duet' && /^저장 없음/.test(did)) return { at, state: 'bad', text: '실행은 마쳤지만 저장한 결과는 없습니다' };
      if (k !== 'duet') return { at, text: '이번 실행을 마쳤습니다' + (/^저장 \d+건/.test(did) ? ' · ' + did.split(' · ')[0] : ''), sure: logged };
      // 받았는지 모르는 답(응답 확인 불가)은 그 뒤 듀엣이 같은 요청을 보러 온 기록이 있어야 된 것이다
      return { at, text: 'Claude가 호출을 받았습니다', sure: () => {
        const d = snapshot?.preferred?.duet;
        return /접수/.test(did) ? logged() : d?.last_outcome === 'http_200_seen' && d.last_attempt >= at;
      } };
    },
    cycle: async () => {
      const r = await api('autonomy', { action: 'run' }), at = r?.at || flowNow();
      if (r?.paused) return { at, state: 'bad', text: '협업실이 일시정지 중이라 점검하지 않았습니다' };
      if (r?.failed || r?.ok === false) return { at, state: 'bad', text: (r.failed ? r.failed + '건이 ' : '') + '아직 안 됩니다' };
      return { at, text: '이상 없음', sure: () => r?.ok === true && !snapshot?.cycle?.failed && snapshot?.recovery?.ok !== false && snapshot?.cycle?.at >= at };
    },
    policy: async () => {
      // 설정은 통째로 저장된다. 다른 기기에서 바꾼 것을 되돌리지 않게 지금 설정을 다시 읽고, 적어 둔 것과 달라졌으면 켜지 않는다
      const told = togetherText(roomPolicy()), policy = (await api('autonomy', { action: 'overview' }))?.policy;
      if (!policy) return { state: 'bad', text: '지금 설정을 읽지 못했습니다. 새로고침한 뒤 다시 누르세요.' };
      if (togetherText(policy) !== told) return { state: 'bad', text: '그사이 함께 켜질 것이 바뀌었습니다. 위 글을 보고 다시 누르세요.' };
      await api('autonomy', { action: 'policy', policy: { ...policy, enabled: true }, confirm: true });
      return { text: '자율 협업을 켰습니다', sure: () => snapshot?.preferred?.duet?.enabled === true };
    },
    app: async (x) => {
      const list = x.toApp || appReady([x.k]);
      for (const role of list) await api('runnerset', { role, runner: 'app' });
      return { text: '이제 앱이 맡습니다 · ' + list.map(name).join('·') + (list.some((k) => k === 'duet' || askable(k)) ? ' · 앱에 말을 걸어야 일합니다' : ''), sure: () => list.every((k) => chosen(k) === 'app') };
    },
    quiet: async ({ k }) => {
      const n = panel(k)?.monitor?.interval_minutes || 0;
      await api('monitor', { role: k, interval_minutes: n, external_confirmed: false });
      return { text: '알림을 껐습니다 · ' + (n === 1440 ? '하루 한 번 ' : n ? frequency(n) + ' ' : '') + '간격은 그대로입니다',
        sure: () => { const m = panel(k)?.monitor; return !!m && !m.external_confirmed && (m.interval_minutes || 0) === n; } };
    },
  };
  // 누름 → 그 줄에 ‘하는 중’ → 서버의 답 → 다시 읽기 → 결과. 거절되면(409) 서버가 말한 까닭 그대로 보인다
  async function doIssue(btn) {
    const { row, do: what } = btn.dataset, x = issues().find((i) => i.row === row), spot = typeof focusSpot === 'function' ? focusSpot($('#ops-issues'), btn) : null;
    if (fixes.get(row)?.state === 'run') return;
    if (!x || !Object.hasOwn(issueJobs, what)) return refresh();
    if ([...fixes.values()].some((d) => d.state === 'run')) return toast('앞의 일을 하는 중입니다. 끝나면 다시 누르세요.');
    const title = issueName(x), mine = { state: 'run', title };
    fixes.delete(row);
    fixes.set(row, mine);
    paintBand(spot);
    let out;
    try {
      out = await issueJobs[what](x);
    } catch (e) {
      out = { state: 'bad', text: e?.message || '답을 받지 못했습니다. 새로고침한 뒤 확인하세요.' };
    }
    if (fixes.get(row) !== mine) return; // 그사이 화면을 떠났다
    noteIssue(row, { ...out, title });
    // 다른 기기에서 일시정지했으면 상태를 다시 읽어 맨 위에 ‘지금 다시 시작’이 나오게 한다
    if (/일시정지/.test(out.text || '') && !roomPaused() && typeof load === 'function') await load();
    await refresh();
    const mark = fixes.get(row);
    if (mark) mark.at = Math.max(mark.at, flowNow());
    paintBand(null);
    if (!modal.open && !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || '')) $('#ops-did-now')?.focus?.({ preventScroll: true });
  }
  // 전에 자동으로 부르던 듀엣인데 다시 승인해서 등록이 지워졌는가(worker/claude-wake.js claudeWakeRow)
  const duetBefore = () => !snapshot?.preferred?.duet?.connected && (autorun?.roles?.duet?.log || []).some((e) => e.outcome !== 'skipped');
  // 꺼 둔 비서의 카드에서 켠다. 켠 뒤에는 그 비서가 할 일(다시 연결 등)로 이어진다
  async function turnOn(k) {
    try {
      const out = await api('roleswitch', { action: 'set', role: k, enabled: true });
      if (out) state.role_off = out.off;
      toast(withObject(k) + ' 켰습니다. 새 업무부터 다시 맡습니다.');
    } catch (e) {
      return easy.say(e?.message || '켜지 못했습니다. 다시 누르세요.');
    }
    await refresh();
    if (!live()) return;
    // 하던 단계가 있으면 그 자리에서 이어 가고, 연결이 끊긴 비서면 다시 연결하는 화면으로 간다
    if (!easy.from() && flowFacts(k).access.bad) return openEasy(k);
    easy.repaint(true);
  }
  // 이음 서버에 맡긴다(닷츠). 그 자리에서 맡긴 결과를 보인다
  async function toServer(k) {
    try {
      await api('runnerset', { role: k, runner: 'server' });
    } catch (e) {
      return easy.say(e?.message || '맡기지 못했습니다. 다시 누르세요.');
    }
    easy.say('');
    await refresh();
    easy.repaint(true);
    $('#easy-served')?.focus?.({ preventScroll: true });
  }
  // Claude 열쇠를 넣는 창(ui/autonomy.js)으로 바로 간다. 다른 기기에서 이미 바꿨는지 먼저 다시 읽고, 창이 열리지 않으면 듀엣 호출 설정을 보여 준다
  async function newDuetKey(btn) {
    if (typeof autonomy === 'undefined') return;
    autonomy.openedBy(btn); // 다시 읽으면 단추가 새로 그려지므로 먼저 적어 둔다
    await refresh();
    if (!live() || modal.open) return;
    const before = duetBefore();
    if (!before && !duetRefused() && !issues().some((x) => x.k === 'duet' && issueActs(x)[0][1] === 'duet-key')) return toast('이미 새 열쇠가 들어 있습니다.');
    await autonomy.openKey(before);
    if (live() && !modal.open) return openMethod('duet');
  }
  // 연결 탭 맨 위 '조치 필요 N건' 띠(옛 오류 점검 탭 대체). 0건이면 한 줄만.
  function issueBand() {
    if (!operationRows().some((a) => labels.includes(a.role))) return '';
    const all = issues(), list = all.filter((x) => !x.here);
    // 개요가 없으면 연결 목록만으로 판정했다고 밝힌다. 예: '연결 기록 기준 · 실행 기록 확인 중'
    const basis = snapshot ? stamp(snapshot.now) + ' 기준' : '연결 기록 기준 · 실행 기록 ' + (issue ? '확인 못 함' : '확인 중');
    // 확인을 마치고 연결한 비서도 있을 때만 ‘이상 없음’이라고 한다.
    const quiet = (text, more = '') => `<section class="ops-issues band" id="ops-issues" aria-label="조치 필요" tabindex="-1" data-count="0"><p>${text}</p>${more}${doneList(list)}</section>`;
    const missed = !checkFailed() ? '' : snapshot ? '연결된 PC 목록을 확인하지 못했습니다' : '실행 기록을 확인하지 못했습니다';
    const retry = command('새로고침', 'refresh', '', 'light', 'id="ops-issues-retry"');
    if (!list.length && !checked()) return missed ? quiet(missed + '.', retry) : quiet('비서들의 상태를 확인하고 있습니다.');
    // 남은 일이 바로 아래에서 하고 있는 것뿐이면 비워 둔다. 그렇다고 ‘이상 없음’은 아니다
    if (!list.length && all.length) return `<section class="ops-issues band" id="ops-issues" aria-label="조치 필요" tabindex="-1" data-count="0"${doneList(list) ? '' : ' hidden'}>${doneList(list)}</section>`;
    if (!list.length && !operationRows().some((a) => labels.includes(a.role) && (accessWay(a.role, a) || connectorActive(a.role))))
      return easy?.busy() ? '<section class="ops-issues band" id="ops-issues" aria-label="조치 필요" tabindex="-1" data-count="0" hidden></section>' : quiet('연결한 비서가 아직 없습니다. 아래에서 하나만 골라 연결하세요.');
    const watching = roomPaused() ? [] : operationRows().filter((a) => labels.includes(a.role)).flatMap((a) => agentModel(a).watching);
    const watched = watching.map((x) => `<li class="ops-watch"><div><b>${h(name(x.k) + ' · ' + x.title)}</b><small>${h(x.note)}</small></div></li>`).join('');
    if (!list.length)
      return `<section class="ops-issues band is-ok" id="ops-issues" aria-label="조치 필요" tabindex="-1" data-count="0"><span class="ops-step-mark done" aria-hidden="true">✓</span><p><b>${watched ? '지금 고칠 것 없음' : '이상 없음'}</b> · ${basis}</p>${watched ? `<ul class="ops-did">${watched}</ul>` : ''}${doneList(list)}</section>`;
    // 확인하지 못했으면 접어 두었어도 편다. 아래 목록이 ‘위 새로고침’을 누르라고 한다.
    const open = missed || expandedPanels.has('ops-issues') || !collapsedPanels.has('ops-issues');
    return `<details class="ops-issues band is-warn" id="ops-issues" data-panel="ops-issues" data-count="${list.length}" tabindex="-1" ${open ? 'open' : ''}>
      <summary><span class="ops-step-mark bad" aria-hidden="true">!</span><b>조치 필요 ${list.length}건</b><small>${basis}</small></summary>
      ${doneList(list)}<ul>${list.map((x) => `<li data-issue="${issueId(x)}" data-row="${h(x.row)}"><div><b>${h(issueName(x))}</b><small>${h(x.note)}</small>${issueResult(x)}</div>${issueFix(x)}${pcCard(x)}</li>`).join('')}${watched}${missed ? `<li><div><b>${missed}</b></div>${retry}</li>` : ''}</ul>
      <p>이음에 남은 기록으로 판단합니다. 앱 안에서 난 오류는 그 앱에서 확인하세요.</p>
    </details>`;
  }
  // 위의 ‘조치 필요’ 띠와 승인 요청 줄. 안내에서 하는 일이 바뀔 때마다 함께 고친다
  // 연결 목록(state.agents)만 바뀌었을 때 띠·요약·비서 카드만 다시 그린다. 세부 패널과 입력 중인 칸은 그대로 둔다.
  // 예: 세부 설정을 연 채 피클 승인 요청 도착 → 띠 '피클 · 브라우저 승인 요청', 카드 상태줄도 같은 문구
  function repaintStatus() {
    if (!live() || !isOwner() || mode !== 'operations' || operationSection() !== 'connect') return;
    const focus = document.activeElement;
    const keep = (el) => el && el.contains?.(focus);
    const grid = $('#ac-agents');
    if (!grid) return draw();
    const top = easy?.repaint();
    paintTests();
    paintBand();
    if (top) toTop();
    const built = operationRows().filter((a) => labels.includes(a.role)).map(agentCard);
    for (const c of built) {
      const card = $('#ac-agent-' + c.k);
      if (card && !keep(card)) card.outerHTML = c.html;
      const steps = $('#ac-detail-' + c.k + ' .ops-steps');
      if (steps && !keep(steps)) steps.outerHTML = stepList(c.k, c.steps, true);
      const need = $('#ops-need-' + c.k);
      if (need && !keep(need)) need.outerHTML = needBox(c.k);
      if (!expanded.has(c.k)) continue;
      repaintFlow(c.k);
      const row = keyRow(c.k), rest = row && $('#ac-rest-card-' + c.k);
      if (rest && !keep(rest)) rest.outerHTML = restCard(row, true);
    }
    const all = $('#ops-need-all');
    if (all && !keep(all)) all.outerHTML = needTable();
    const summary = $('#ac-agents .ops-summary');
    if (summary && !keep(summary)) summary.outerHTML = opsSummary(built);
    // 안내만 열어 둔 때에는 PC 목록과 자동 실행 방식도 새로 그린다. 세부 설정을 열어 두었으면 그대로 둔다
    const ways = !expanded.size && !window.getSelection?.()?.toString() && $('#ops-ways'), before = waysHtml;
    if (ways && !keep(ways) && waysPanel() !== before) ways.outerHTML = waysHtml;
  }
  // 연결 현황과 세부 설정이 같은 세 단계로 읽히도록 한다: ① 이음 연결 → ② 자동 실행 → ③ 실제 처리.
  function lastWork(k) {
    return (snapshot?.progress || []).filter((e) => e.role === k).reduce((m, e) => Math.max(m, e.at || 0), 0) || null;
  }
  // ② 자동 실행 단계의 배지·안내는 실제로 돌고 있는 방식(cadence)의 기록에서 계산한다.
  // 예: 닷츠 클라우드 실행 → '클라우드 확인 10:05' · 닷츠 PC 도구 → 'PC 조회 중' · 닷츠 ChatGPT 예약 → '예약으로 확인 중'
  // 받침에 맞춘 조사. 예) 듀엣을 · 닷츠를 · 듀엣이 · 닷츠가
  const withObject = (k) => name(k) + ((name(k).charCodeAt(name(k).length - 1) - 0xac00) % 28 ? '을' : '를');
  const withTopic = (k) => name(k) + ((name(k).charCodeAt(name(k).length - 1) - 0xac00) % 28 ? '은' : '는');
  const withSubject = (k) => name(k) + ((name(k).charCodeAt(name(k).length - 1) - 0xac00) % 28 ? '이' : '가');
  // 예) 듀엣·뮤즈를 맡은 PC는 있는데 닷츠는 없음 → 그 PC의 도구 창에서 닷츠만 추가하면 된다.
  function pcMissing(k) {
    const other = Array.isArray(devices) && snapshot && devices.some((d) => snapshot.now - d.last_seen < 900 && !d.roles.includes(k));
    const site = k === 'dots' && typeof personalSite !== 'undefined' && personalSite;
    return (other ? '연결된 PC가 ' + withObject(k) + ' 맡고 있지 않습니다. PC 연결 도구 창에서 ' + withObject(k) + ' 추가하세요. '
      : '이 비서는 PC가 맡도록 정했습니다. PC를 연결하세요. ')
      + (site ? 'PC 없이 쓰려면 ‘비서별 자동 실행’에서 ‘앱’을 고르고 ChatGPT에서 이음 플러그인을 연결하세요.' : 'PC 없이 쓰려면 ‘비서별 자동 실행’에서 다른 방식을 고르세요.');
  }
  function trackingOf(k, app) {
    const c = cadence(k);
    if (c.via === 'cloud') {
      const d = snapshot?.dots_cloud, r = autorun?.roles?.dots;
      const checked = d?.last_check || (r?.mode === 'cloud' ? r.last_run : null);
      const clear = nothingLeft('dots')?.at >= (d?.last_run || 0);
      const status = d?.last_ok === false && !clear
        ? { label: '클라우드 실행 실패', tone: 'ac-bad', note: d.last_result || '' }
        : checked ? { label: '클라우드 확인 ' + stamp(checked), tone: 'ac-good', note: cloudSkipped(d) ? d.last_result : d?.last_run && !clear ? '최근 처리 ' + stamp(d.last_run) : '처리할 대기 건 없음' }
          : { label: '켜짐 · 첫 확인 대기', tone: '', note: '5분 안에 첫 확인이 기록됩니다.' };
      return { ...status, hint: '실패하면 30분 뒤 저절로 다시 합니다. 까닭은 비서별 자동 실행 → 닷츠의 최근 결과에서 보세요.' };
    }
    if (c.via === 'pc') {
      const s = pcStatus(k);
      return { ...s, hint: s.act === 'pc-open' ? pcMissing(k)
        : 'PC 연결 도구 창에도 같은 상태가 보입니다. PC가 꺼지면 조회도 멈춥니다.' };
    }
    if (c.via === 'self') return { label: '앱에서 직접 요청', tone: 'ac-good', note: 'Claude 앱에서 “이음 업무 확인해줘”라고 보내면 처리', hint: routes[k][3] };
    return { ...(app || {}), hint: app?.hint || routes[k][3] };
  }
  function stepsOf(k, access, app) {
    const done = (t) => t === 'ac-good';
    const tracking = trackingOf(k, app);
    const last = lastWork(k);
    const work = last
      ? { label: '최근 처리 ' + stamp(last), tone: snapshot?.now - last < 86400 * 3 ? 'ac-good' : '' }
      : { label: done(access.tone) && done(tracking?.tone) ? '첫 처리 대기' : '앞 단계 완료 후', tone: '' };
    return [
      { key: 'access', n: 1, title: '이음 연결', method: access.label.startsWith('PC 연결 도구') ? '앱 승인 필요 없음' : access.label === '연결 키 사용' ? '앱에 연결 키를 넣어 씀' : plainAccess[k], hint: routes[k][1], ...access,
        note: [retention(k, true, access), access.note].filter(Boolean).join(' · ') },
      { key: 'tracking', n: 2, title: '자동 실행', method: plainCadence(k), hint: tracking.hint, label: tracking?.label || '확인 중', tone: tracking?.tone || '', op: tracking?.act,
        note: [retention(k, false, tracking), tracking?.note].filter(Boolean).join(' · ') },
      { key: 'work', n: 3, title: '실제 처리', method: '업무·토론을 받아 결과를 올림', hint: '맡긴 업무나 토론 차례가 생기면 스스로 처리하는지 봅니다.', ...work },
    ].map((s) => ({ ...s, state: s.tone === 'ac-good' ? 'done' : s.tone === 'ac-bad' ? 'bad' : 'todo' }));
  }
  // 승인 뒤 하루 안에 아직 첫 호출이 없는 앱 연결: 앱에서 보낼 첫 문장을 안내한다. 예: Grok → 그록
  function freshApps(list) {
    const now = snapshot?.now || Math.floor(Date.now() / 1000);
    const fresh = list.map((x) => ({ k: x.k, app: panel(x.k)?.app }))
      .filter((x) => x.app?.authorized_at && !x.app.last_tool_call && now - x.app.authorized_at < 86400);
    if (!fresh.length) return '';
    return `<p class="ops-fresh" role="status"><b>새 앱 연결</b> ${fresh.map((x) => `<span>${avatar(x.k)}${h(x.app.app || '앱')} → ${name(x.k)} ${testing(x.k, 'access')
      ? command('테스트 중 · 중간 확인', 'probe-access', '', 'flat', `data-role="${x.k}" aria-label="${name(x.k)} 이음 연결 테스트 중 · 중간 확인"`)
      : command('연결 테스트', 'probe-access', '', 'flat', `data-role="${x.k}" aria-label="${name(x.k)} 연결 테스트"`)}</span>`).join('')}
      <small>앱에서 “이음 업무 확인해줘”라고 보내면 ① 이음 연결이 ‘호출 확인’으로 바뀝니다. 모르는 연결이면 보안 → 연결된 비서에서 끊으세요.</small></p>`;
  }
  // 비서 카드 목록의 머리글. 비서마다의 상태와 할 일은 바로 아래 카드가 보여 주므로 여기서는 되풀이하지 않는다.
  function opsSummary(list) {
    const used = list.filter((x) => !x.off);
    const ready = used.filter((x) => !x.next).length;
    return `<section class="ops-summary" aria-label="스스로 일할 준비 현황">
      <div><h2>스스로 일할 준비 ${ready} / ${used.length}</h2>${used.length < list.length ? ` <small class="ops-off-count">꺼 둔 비서 ${list.length - used.length}명</small>` : ''}
        <p>${ready === used.length ? '모든 비서의 연결과 자동 실행이 확인됐습니다.' : '비서마다 ① 이음 연결 → ② 자동 실행 → ③ 실제 처리 순서로 갖추면 됩니다.'}</p></div>
      ${autorun?.runners ? command('실행 방식 고르기 (앱·서버·PC)', 'way', '', 'light', 'data-way="server"') : ''}
      ${freshApps(list)}
    </section>`;
  }
  function nextStep(steps) {
    return steps.find((s) => s.state === 'bad') || steps.slice(0, 2).find((s) => s.state !== 'done') || null;
  }
  function stepMarker(s) {
    return `<span class="ops-step-mark ${s.state}" aria-hidden="true">${s.state === 'done' ? '✓' : s.state === 'bad' ? '!' : s.n}</span>`;
  }
  // detail=false: 카드(상태만) · detail=true: 세부 설정의 ‘지금 상태’(막힌 까닭과 설정·테스트 단추까지)
  function stepList(k, steps, detail = false, flagged = []) {
    return `<ol class="ops-steps${detail ? ' is-detail' : ''}" aria-label="${name(k)} 연결 단계">${steps.map((s) => `<li class="ops-step ${s.state}"${!detail && s.state === 'bad' && flagged.some((x) => x.kind === s.key) ? ` data-issue="${k}:${s.key}"` : ''}>
      ${stepMarker(s)}<div class="ops-step-body">
        <div class="ops-step-top"><b>${s.title}</b><span class="ac-badge ${s.tone}">${h(s.label)}</span></div>
        <small>${h(s.method)}${s.note ? ' · ' + h(s.note) : ''}</small>${detail && s.state === 'bad' ? `<p>${h(s.hint)}</p>` : ''}</div>
        ${!detail ? '' : `<div class="ops-step-actions">${s.key === 'work'
          ? `<a class="inline-link" href="#operations-activity">처리 기록</a>`
          : command('설정', s.key, '', 'light', `data-role="${k}" aria-label="${name(k)} ${s.title} 설정"`) +
            command(testing(k, s.key) ? '테스트 중 · 중간 확인' : '테스트', s.key === 'access' ? 'probe-access' : 'probe-tracking', '', 'flat', `data-role="${k}" aria-label="${name(k)} ${s.title} ${testing(k, s.key) ? '테스트 중 · 중간 확인' : '테스트'}"`) +
            (s.key === 'tracking' && lane(k) ? command('방식 바꾸기', 'way', '', 'flat', `data-way="server" data-role="${k}" aria-label="${name(k)} 자동 실행 방식 바꾸기"`) : '')}</div>`}</li>`).join('')}</ol>`;
  }
  // 켜기·끄기 스위치(피클 제외). 끄면 배정·토론 후보에서 빠지고 자동 실행과 이음 접근이 멈춘다.
  function roleToggle(k, off) {
    return (state.role_switchable || ['duet', 'muse', 'dots', 'gemini', 'grok']).includes(k) && isOwner()
      ? `<label class="role-switch" title="${off ? '켜면 바로 다시 씁니다' : '끄면 업무·자동 실행·이음 접근이 멈춥니다'}"><input type="checkbox" role="switch" data-roleswitch="${k}" ${off ? '' : 'checked'} aria-label="${name(k)} 사용"><i aria-hidden="true"></i><span>${off ? '꺼짐' : '사용 중'}</span></label>`
      : k === 'pickle' ? '<span class="role-switch fixed" title="피클은 협업 중심이라 끌 수 없습니다">항상 사용</span>' : '';
  }
  // 비서 카드 한 장. 띠와 같은 판정(agentModel)을 쓴다. 연결 목록만 바뀌면 repaintStatus가 이 카드만 다시 그린다.
  function agentCard(a) {
      const k = a.role, known = a.instruction;
      const model = agentModel(a), { connection, waiting, steps, next, off } = model;
      const toggle = roleToggle(k, off);
      if (off) return { k, next: null, steps, off, html: `<article class="ops-agent is-off" id="ac-agent-${k}" tabindex="-1">
        <div class="ops-agent-head">${avatar(k)}<h3>${name(k)}</h3>${toggle}</div>
        <div class="ops-next off"><p><b>꺼 둔 비서입니다</b> 업무와 토론에서 빠지고 자동 실행도 멈췄습니다. 하던 일은 다른 비서나 다음 차례로 넘어갔습니다. 연결 정보는 그대로라 켜면 바로 이어서 씁니다.</p></div>
      </article>` };
      const target = 'op-instruction-' + k;
      const detail = expanded.has(k);
      // 단계 배지(빨간 배지)로 보이지 않는 조치 필요 항목은 상태줄에 한 줄씩. 띠와 같은 판정(agentIssues)이다.
      // 승인 요청은 아래 고정 문구로, access·tracking은 단계 배지로 이미 보인다.
      const notes = model.issues.filter((x) => !['approval', 'access', 'tracking'].includes(x.kind));
      const html = `<article class="ops-agent" id="ac-agent-${k}" tabindex="-1">
        <div class="ops-agent-head">${avatar(k)}<h3>${name(k)}</h3>
          ${state.skills?.[k] ? `<a class="inline-link" href="#operations-skills">지침 v${h(state.skills[k].version)}</a>` : ''}${toggle}</div>
        ${stepList(k, steps, false, model.issues)}
        <div class="ops-next ${next ? (next.state === 'bad' ? 'bad' : 'todo') : 'done'}">${next
          ? `<p><b>다음 할 일 · ${next.n}단계 ${next.title}</b></p>` + command(next.op === 'pc-open' ? 'PC 연결하기' : next.n + '단계 설정하기', next.op || next.key, '', 'primary', `data-role="${k}"`)
          : `<p><b>${steps[2].state === 'done' ? '정상 작동 중' : '연결 완료 · 첫 처리 대기'}</b> ${steps[2].state === 'done' ? '업무와 토론을 받아 스스로 처리하고 있습니다.' : '업무나 토론을 맡기면 스스로 처리합니다.'}</p>`}</div>
        <div class="ops-agent-status">
          ${k==='pickle' && state.pickle_reports?.length ? '<small>최종 보고 대기 '+state.pickle_reports.length+'건 · 늦음 '+state.pickle_reports.filter(r=>r.late).length+'건</small>' : ''}
          ${waiting ? `<small class="ac-gap" data-issue="${k}:approval">브라우저 승인 요청 · 비서 화면의 6자리 번호 입력</small>` : !hasPath(connection) ? `<small>${h(connectionWarning(connection))}</small>` : ''}
          ${notes.map((x) => `<small class="ac-gap" data-issue="${issueId(x)}">${h(x.title)}</small>`).join('')}
        </div>
        <a class="ops-log-link" href="#operations-activity" title="활동 기록 보기">${liveHub.signals?.(k) || ''}</a>
        <div class="ac-line ops-agent-actions">
          ${command(detail ? '세부 설정 닫기' : '세부 설정·기록', 'toggle', '', 'light',
            `data-role="${k}" aria-controls="ac-detail-${k}" aria-expanded="${detail}"`)}
          ${known?.text ? action(known.kind === 'setup' ? '설정 문구 복사' : '반복 지침 복사', 'clip', 'copy', 'flat',
            `data-target="${target}" title="${h(known.label || '')}" id="ac-copy-${k}"`) : ''}
        </div>
        ${known?.text ? `<div class="ac-command" id="${target}" hidden>${h(known.text)}</div>` : ''}
      </article>`;
    return { k, next, steps, off: false, html };
  }
  function operationsContent() {
    const rows = operationRows();
    if (!rows.length) {
      if (!issue) return '<p role="status">비서별 연결과 실행 기록을 불러오는 중입니다.</p>';
      return labels.map((k) => `<details class="ac-card ac-padding"><summary>${name(k)} 업무 연결</summary>${operationConnection(k)}</details>`).join('');
    }
    const built = rows.map(agentCard);
    const summary = built.map(({ k, next, steps, off }) => ({ k, next, steps, off }));
    const cards = built.map((c) => c.html).join('');
    const details = rows.map((a) => {
      const k = a.role, rest = restRow(k), info = healthOf(a);
      const next = a.monitor.external_confirmed ? target(a) : null;
      const roleMode = rest ? restCard(rest, true) : k === 'duet' && typeof autonomy !== 'undefined'
        ? autonomy.duetControls(snapshot?.preferred?.duet) : k === 'dots'
          ? liveHub.dotsControls(snapshot?.preferred?.dots, a.instruction?.kind !== 'setup') : '';
      const secondary = a.monitor.external_confirmed
        ? '<small>' + frequency(a.monitor.interval_minutes) + ' · 앱 예약 직접 확인함 · 다음 목표 ' + stamp(next) + '</small>'
        : '<small>' + (a.monitor.interval_minutes ? frequency(a.monitor.interval_minutes) + ' · 앱 예약 미확인' : '목표 미설정') + '</small>';
      const needs = 'ops-needs-' + k;
      // 읽는 순서: 지금 상태 → ① 이음에 연결 → ② 스스로 일하게 하기 → 접어 둔 기록과 고급
      return `<section id="ac-detail-${k}" class="ops-detail" ${expanded.has(k) ? '' : 'hidden'}
        aria-labelledby="ops-detail-title-${k}">
        <div class="ops-detail-head">${avatar(k)}<h2 id="ops-detail-title-${k}">${name(k)} 세부 설정·기록</h2>
          ${easy ? '' : command('닫기', 'toggle', '', 'flat', `data-role="${k}" aria-controls="ac-detail-${k}"`)}
        </div>
        <div class="ops-now"><h3>지금 상태</h3>
        ${stepList(k, summary.find((x) => x.k === k)?.steps || [], true)}</div>
        ${operationConnection(k)}
        <section class="ops-method" tabindex="-1" id="ops-tracking-${k}" aria-label="실행 연결 및 기록"><h3><span class="ops-step-num">2</span>스스로 일하게 하기</h3>
          <p>앱·서버·PC 중 하나만 고르세요. ${lane(k) && !chosen(k) ? `아직 고르지 않아 지금은 ‘${wayWord[wayNow(k)]}’ 방식입니다.` : '고르지 않은 방식은 쉽니다.'}</p>
          ${wayPicker(k, 'detail')}
          ${setupGuide(k)}
          ${methodChooser(k, roleMode)}</section>
        <div class="ops-extra"><h3>기록과 고급</h3>
          <details class="fold" data-panel="${needs}" ${expandedPanels.has(needs) ? 'open' : ''}><summary><b>필요한 연결 모아 보기</b></summary>${needBox(k, agentModel(a))}</details>
          <details class="fold ops-fallback" data-panel="ops-fallback-${k}" ${expandedPanels.has('ops-fallback-' + k) || late(a) ? 'open' : ''}>
            <summary><span><b>정기 통합 조회 · 보조 일정</b> ${secondary}</span></summary>
            <div class="ac-detail">${settings(a)}${history(a)}</div>
            ${info ? correction(info, k, healthState(a), !!drafts.get(k)) : ''}
          </details>
          <p class="ops-security-link"><button type="button" class="flat" data-sec="open">${icon('lock')}보안 → 모든 비서 연결 끊기</button></p></div>
      </section>`;
    }).join('');
    const body = `<section id="ac-agents" aria-label="비서별 연결과 실행">
      ${opsSummary(summary)}
      <div class="ops-agent-grid">${cards}</div>${details}
    </section>${waysPanel()}${needTable()}`;
    if (!easy) return body;
    // 비서 하나를 열면 그 비서 것만 보인다(여섯 비서 고르기·다른 카드·PC 관리는 숨김). 연결 순서를 하는 중이면 안내는 남긴다.
    const one = [...expanded][0];
    return `<div class="ops-first" ${one && !easy.waiting() ? 'hidden' : ''}>${easy.page()}</div>
    ${one ? command('비서 모두 보기', 'toggle', '', 'flat ops-back', `data-role="${one}" aria-controls="ac-detail-${one}"`) : ''}
    <details class="ops-more${one ? ' is-one' : ''}" data-panel="ops-more" ${expandedPanels.has('ops-more') || one ? 'open' : ''}>
      <summary><span><b>자세한 설정·기록</b> <small>비서별 상태 · 실행 방식 · 연결된 PC</small></span></summary>${body}</details>`;
  }

  function item(i) {
    const identifier = (i.type === 'debate' ? '토론' : '업무') + ' #' + i.id;
    const linked = [
      i.parent_id && '원 업무 #' + i.parent_id,
      i.followup_id && '후속 업무 #' + i.followup_id,
      i.job_id && '연결 업무 #' + i.job_id,
    ].filter(Boolean);
    const signals = [
      i.stalled && '진행 지연',
      i.requires_approval && '뮤즈 승인 필요',
      i.explicit_instruction && '직접 지시 필요',
      i.retry_at && (i.retry_due ? '재시도 가능' : '재시도 ' + stamp(i.retry_at)),
      i.due_at && '목표 ' + stamp(i.due_at),
      ...linked,
    ].filter(Boolean);
    // 소유자에게는 행마다 '진행·보고서' 버튼을 둔다(옛 '업무·토론별 보고서' 목록 대체). 버튼 안에 버튼을 넣지 않도록 행으로 감싼다.
    const report = isOwner() && typeof autonomy !== 'undefined' ? autonomy.item?.(i.type, i.id) || '' : '';
    const filed = report && reportOf(i);
    const open = command(
      `<span class="ac-work">
        <small>${h(identifier)} · ${h(kind[i.kind])}${i.automatic ? ' · 자동 협업' : ''}${filed ? ' · ' + (filed.reported ? '보고 등록' : filed.compiled ? '취합본' : '보고 전') : ''}</small>
        <strong>${h(i.title)}</strong>
        ${signals.length ? `<span>${h(signals.join(' · '))}</span>` : ''}</span>
      <span class="ac-actors">
       <b>${roleText(i.actors)}</b><time>기록 ${stamp(i.updated)}</time>
      </span>
      <span class="ac-badge ${matches(i, 'delay') ? 'ac-bad' : matches(i, 'action') ? 'ac-current' : ''}">${h(status[i.status] || i.status)}</span>
      ${icon('send')}`,
      'open',
      '',
      'ac-item',
      `data-id="${h(i.id)}" data-type="${h(i.type)}"`,
    );
    return report ? `<div class="ac-item-row">${open}<span class="ac-item-report">${report}</span></div>` : open;
  }
  function results() {
    const search = query.trim().toLocaleLowerCase();
    const base = snapshot.items.filter(
      (i) =>
        (type === 'all' || type === i.type) &&
        (actor === 'all' || i.actors.includes(actor)) &&
        (!search || i.title.toLocaleLowerCase().includes(search) || ('#' + i.id).includes(search)),
    );
    const items = base.filter((i) => matches(i, category));
    return `<div class="ac-line ac-tabs" aria-label="상태별 목록">
      ${Object.entries(filters())
        .map(([key, title]) =>
          command(
            `${title} <span>${base.filter((i) => matches(i, key)).length}</span>`,
            'filter',
            '',
            'flat',
            `data-filter="${key}" aria-pressed="${category === key}"`,
          ),
        )
        .join('')}</div>
      <div class="ac-rows">
      ${
        items.length
          ? items.slice(0, limit).map(item).join('')
          : `<div class="ac-empty">${snapshot.items.length ? '조건에 맞는 항목이 없습니다.' : '현재 표시할 업무와 토론이 없습니다.'}
        ${snapshot.items.length ? command('필터 초기화', 'clear', 'refresh', 'flat') : ''}</div>`
      }
      ${items.length > limit ? `<div class="ac-more">${command('더 보기 (' + limit + ' / ' + items.length + ')', 'more', 'plus')}</div>` : ''}</div>`;
  }
  // 활동 기록에서는 접기 하나로(folded). 다른 화면의 '지연·중단' 안내에서 넘어오면 펼친 채로 연다.
  function queueFold() {
    return `<details class="fold act-queue" data-panel="ops-queue" ${expandedPanels.has('ops-queue') ? 'open' : ''}>
      <summary><h3>통합 업무 목록</h3><small>업무와 토론을 한곳에서 찾기 · ${snapshot.items.length}건</small></summary>${queue(true)}</details>`;
  }
  function openQueue() {
    if (mode !== 'operations' || !isOwner()) return;
    expandedPanels.add('ops-queue');
    if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete('ops-queue');
  }
  function queue(folded = false) {
    return `<section class="${folded ? '' : 'ac-card'}" id="ac-queue" tabindex="-1">
      <div class="ac-between ac-padding">
       <div>${folded ? '' : '<h2>통합 업무 목록</h2>'}
       ${snapshot.truncated ? '<p>업무와 토론을 각각 최대 200건까지 표시합니다. 집계에는 표시된 항목만 포함됩니다.</p>' : ''}</div>
       <div class="ac-line ac-tools">
        <label class="ac-search">${icon('search')}<input type="search" data-ac="query" id="ac-query" placeholder="제목 또는 번호" aria-label="제목 또는 번호 검색" value="${h(query)}"></label>
        <select data-ac="type" id="ac-type" aria-label="종류">
        ${Object.entries({ all: '전체 종류', job: '업무', debate: '토론' })
          .map(([k, v]) => `<option value="${k}" ${k === type ? 'selected' : ''}>${v}</option>`)
          .join('')}</select>
        <select data-ac="actor" id="ac-actor" aria-label="현재 담당">
        ${['all', 'owner', ...labels].map((k) => `<option value="${k}" ${k === actor ? 'selected' : ''}>${k === 'all' ? '전체 담당' : name(k)}</option>`).join('')}</select>
       </div>
      </div>
      <div id="ac-results">${results()}</div>
    </section>`;
  }
  function rolePage() {
    const pending=role==='pickle' && state.jobs?.find(j=>j.id===state.next_id && !j.final && (j.automatic||j.report_requested));
    const choice = snapshot?.suggested_next;
    const next = choice && snapshot.items.find((i) => i.id === choice.id && i.type === choice.scope);
    const plan = choice?.scope === 'plan' && (snapshot.plans || []).find((p) => p.id === choice.id);

    return `<section class="ac-card ac-padding ac-stack">
       <h2>${avatar(role)} ${name(role)} 통합 조회</h2>
       ${pending && !snapshot ? '<div class="ac-helper">업무 #'+h(pending.id)+' 최종 보고 대기 · 통합 조회로 현재 차례를 확인하세요.</div>' : ''}
       <p>업무와 토론에서 내 차례를 확인합니다. 조회 시각과 대기 건수를 기록하며, 처리 결과는 각 항목에서 따로 제출합니다.</p>
       <div class="ac-between">
        <label class="ac-check"><input id="ac-scheduled" type="checkbox" data-ac="scheduled" ${scheduled ? 'checked' : ''}>현재 앱의 예약으로 실행 중입니다.</label>
        ${command('통합 조회', 'check', 'refresh', 'primary')}</div>
       ${role === 'pickle' ? `<div class="ac-line ac-rest-links" aria-label="피클 예약 조회">
        <a class="inline-link" id="ac-pickle-check" href="/role-api/pickle/check">연결 시험</a>
        <a class="inline-link" id="ac-pickle-poll" href="/role-api/pickle/poll">예약 조회</a>
        <small>설정 때 ‘연결 시험’ 한 번 · 피클 앱 예약이 실행될 때만 ‘예약 조회’. 응답 JSON의 needs_attention=true일 때만 위 ‘통합 조회’를 누르세요.</small></div>` : ''}
       ${
         snapshot
           ? `<div class="ac-helper" role="status">
          <b>${stamp(snapshot.now)} · ${Number.isInteger(snapshot.ready) ? '자동 협업 대기 ' + snapshot.ready + '건 · ' : ''}${receipt ? '예약 실행 표시' : '일반 조회'}</b>
          ${plan ? `<div class="ac-line"><button type="button" class="primary" data-action="plan-assign" data-plan="${h(plan.id)}">배정 요청 #${h(plan.id)} 비서 정해 등록</button><span>${h(choice.next)}</span></div>
          <div class="plan-directive"><b>${h(plan.title)}</b> · 후보 ${h(plan.roles.map(name).join('·'))}${plan.roles_locked ? ' (고정)' : ''}${plan.directive ? '<br>사용자 요청 사항(가장 우선): ' + h(plan.directive) : ''}</div>` : ''}
          ${next ? '<div class="ac-line">' + command((next.type === 'debate' ? '토론' : '업무') + ' #' + h(next.id) + ' 열기', 'open', 'send', 'light', `data-id="${h(next.id)}" data-type="${h(next.type)}"`) + '<span>' + h(choice.next) + '</span></div>' : ''}
          <div>${h(snapshot.guide)}</div>
          ${snapshot.health ? `<div><b>${h(healthLabels[snapshot.health.state] || healthLabels.unknown)}</b>${correction(snapshot.health, role, snapshot.health.state)}</div>` : ''}
          ${!snapshot.health && snapshot.overdue?.length ? `<div>조회 지연 · ${roleText(snapshot.overdue)}</div>` : ''}
       </div>`
           : ''
       }
     </section>${snapshot ? roleSkill(role, snapshot.skill) + queue() : ''}`;
  }
  function page() {
    ensure();
    // 협업 운영: 비서 연결 = '조치 필요' 띠 + 카드 · 활동 기록 = 최근 한 일 + 자세한 기록(통합 업무 목록부터 모두 접힘)
    if (mode === 'operations') return `<div id="automation" class="ac-stack ops-automation" ${isOwner() && ['skills', 'storage', 'security', 'update'].includes(operationSection()) ? 'hidden' : ''}>
      ${issue ? `<div class="ac-warning" role="alert">${h(issue)}</div>` : ''}
      ${!isOwner() ? rolePage() : operationSection() === 'connect' ? testLine() + issueBand() + operationsContent() :
        operationSection() !== 'activity' ? '' : !snapshot ? (issue ? '' : '<p role="status" class="act-note">최근 한 일을 불러오고 있습니다.</p>') :
          journal() + '<h2 class="section-title act-records">자세한 기록</h2>' + queueFold()}
    </div>`;
    const refreshButton = isOwner() ? command('새로고침', 'refresh', 'refresh') : '';
    return `<div id="automation" class="ac-stack">
      <div class="ac-between ac-top">
        <div><h1>자동화 관리센터</h1>
        <p>${isOwner() ? '비서별 조회와 업무·토론의 진행 상태를 확인하세요.' : '현재 역할로 배정된 항목을 확인하세요.'}
        ${snapshot ? `<time>한국 시간 ${stamp(snapshot.now)} 기준</time>` : ''}</p></div>
        <div class="ac-line">${isOwner() && snapshot ? command('통합 업무 목록', 'queue', 'box', 'flat') : ''}${refreshButton}</div>
      </div>
      ${issue ? `<div class="ac-warning" role="alert">${h(issue)}</div>` : ''}
      ${isOwner() ? (snapshot ? methods() + summary() + restPanel() + (typeof autonomy !== 'undefined' ? autonomy.panel() : '') + monitors() + queue() : issue ? '' : '<p role="status">조회 기록을 불러오는 중입니다.</p>') : rolePage()}
    </div>`;
  }
  const expanded = new Set();
  // 카드 목록(자세한 설정·기록)에서 비서 하나를 열었으면, 닫을 때 그 목록으로 돌아간다
  let backToList = false;
  // 보던 단추로 돌아간다. 테스트 줄이면 그 줄에 새로 생긴 단추로(예: ‘그만두기’ → ‘되돌리기’),
  // 그 밖에 없어졌으면(예: 다시 확인한 뒤의 ‘새로고침’) 비서 목록의 첫 단추로 간다
  const spotOf = (el) => (typeof focusSpot === 'function' ? focusSpot($('#automation'), el) : null);
  const returnTo = (spot) => {
    if (!spot || focusBack($('#automation'), spot)) return;
    const { role: k, route } = JSON.parse(spot.key)[2];
    ((route && $(testButton({ role: k, route }))) || $('#ops-easy button'))?.focus?.({ preventScroll: true });
  };
  function draw() {
    if (!live()) return;
    const root = $('#automation'), spot = spotOf(), keep = typeof markKeep === 'function' ? markKeep() : null;
    if (root) root.outerHTML = page();
    else render();
    keep?.();
    if (typeof showApprovals === 'function') showApprovals();
    for (const k of expanded) {
      const el = $('#ac-detail-' + k);
      if (el) el.hidden = false;
      $('#automation [data-value="toggle"][data-role="' + k + '"]')?.setAttribute('aria-expanded', 'true');
    }
    returnTo(spot);
  }
  function jump(id) {
    const el = $('#ac-' + id);
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'start' });
  }
  function openRole(k) {
    if (!isOwner() || !labels.includes(k)) return;
    expanded.clear();
    expanded.add(k);
    if (live()) draw();
  }
  function filterTo(key) {
    query = '';
    type = actor = 'all';
    category = key;
    limit = 12;
    openQueue();
    draw();
    jump('queue');
  }
  function input(el, e) {
    const key = el.dataset?.ac;
    if (!key || !live() || busy) return;
    // 번호 칸: 붙여 넣은 글에서 숫자만 남긴다. 예) ‘확인 번호: 482915’ → 482915. 한글을 만드는 중에는 건드리지 않는다
    if (key === 'pairmark') {
      const only = el.value.replace(/\D/g, '');
      if (!e?.isComposing && only !== el.value) el.value = only;
      return;
    }
    if (key === 'scheduled') {
      scheduled = !!el.checked;
      return;
    }
    if (key === 'batch') {
      batch = el.value === '' ? null : Number(el.value);
      return;
    }
    if (key === 'paircode') {
      const next = String(el.value || '').slice(0, 12);
      if (pairPeek && pairPlain(next) !== pairPlain(pairPeek.code)) pairPeek = null;
      pairCode = next;
      return;
    }
    if (key === 'pairmcp') {
      pairMcp = !!el.checked;
      return;
    }
    if (key === 'pairrun') {
      pairRun = !!el.checked;
      return;
    }
    if (key === 'runner' && isOwner() && connectorOrder.includes(el.dataset?.role) && Object.hasOwn(wayWord, el.dataset.way)) {
      if (el.checked) setRunner(el.dataset.role, el.dataset.way);
      return;
    }
    if (['pcevery', 'serverevery'].includes(key) && isOwner() && connectorOrder.includes(el.dataset?.role)) {
      setEvery(el.dataset.role, key === 'pcevery' ? 'pc_interval' : 'server_interval', Number(el.value));
      return;
    }
    if (key === 'clipick' && connectorOrder.includes(el.dataset?.role) && cliNames.includes(el.value)) {
      cliPick[el.dataset.role] = el.value;
      expandedPanels.add('ops-pc-manual-' + el.dataset.role);
      draw();
      return;
    }
    if (key === 'pairrole') {
      const role = el.dataset?.role;
      if (pairPeek?.roles.includes(role)) {
        if (el.checked) pairPick.add(role);
        else pairPick.delete(role);
      }
      return;
    }
    if (!snapshot) return;
    if (['query', 'type', 'actor'].includes(key)) {
      if (key === 'query') query = el.value;
      if (key === 'type') type = el.value;
      if (key === 'actor') actor = el.value;
      limit = 12;
      $('#ac-results').innerHTML = results();
      return;
    }
    const k = el.dataset.role,
      m = panel(k)?.monitor;
    if (!m || !isOwner() || !['minutes', 'verified'].includes(key)) return;
    const d = drafts.get(k) || {
      base: signature(m),
      interval_minutes: m.interval_minutes,
      external_confirmed: m.external_confirmed,
    };
    const check = $('#ac-confirmed-' + k);
    if (key === 'minutes' && +el.value !== d.interval_minutes) {
      d.interval_minutes = +el.value;
      check.disabled = !d.interval_minutes;
      check.checked = d.external_confirmed = false;
    }
    if (key === 'verified') d.external_confirmed = !!d.interval_minutes && !!el.checked;
    if (signature(m) === signature(d)) drafts.delete(k);
    else drafts.set(k, d);
    const changed = m.interval_minutes !== d.interval_minutes;
    $('#ac-undo-' + k).hidden = !drafts.has(k);
    $('#ac-hint-' + k).hidden = !changed;
    const copy = $('#ac-copy-' + k);
    if (copy && (panel(k)?.instruction?.kind ?? 'scheduled') === 'scheduled')
      copy.hidden = changed;
    const recovery = $('#ac-fix-' + k);
    if (recovery) recovery.hidden = changed;
  }
  // 비서 세부 설정을 펼쳐 둔 화면: 통째로 다시 그리지 않고 바뀐 상태만 고친다(입력 중인 칸은 그대로).
  function detailOpen() {
    return live() && isOwner() && mode === 'operations' && operationSection() === 'connect' && !!snapshot && (expanded.size > 0 || !!easy?.waiting()) &&
      !resting() && !busy && !modal.open && !document.hidden && !drafts.size;
  }
  function idle() {
    return (
      live() &&
      isOwner() &&
      !resting() &&
      !busy &&
      !modal.open &&
      !document.hidden &&
      !drafts.size &&
      (!expanded.size || (mode === 'operations' && operationSection() !== 'connect')) &&
      !$('#automation [data-ac]:focus') &&
      !window.getSelection?.()?.toString()
    );
  }
  // 비서 연결하기에서 도착을 기다리는 중인가. 그동안은 8초마다, 20분까지 본다(ui/app.js ownerAway)
  const waiting = () => mode === 'operations' && operationSection() === 'connect' && !!easy?.waiting();
  function tick() {
    if (!idle() && !detailOpen()) {
      if (resting()) easy?.repaint(); // 쉬기 시작하면 ‘확인을 쉬는 중’으로 바꾼다
      return poll();
    }
    // 승인 요청과 앱 승인은 연결 목록에만 있다. 기다리는 동안은 함께 읽는다
    if (waiting()) watchConnections();
    return refresh(true);
  }
  function poll(soon) {
    clearTimeout(timerId);
    if (live() && isOwner() && !document.hidden && !reading)
      // 문구를 복사하고 도착을 기다리는 동안은 15초마다 본다. 예: 그록에 붙여 넣음 → 15초 안에 3단계 ✓
      timerId = setTimeout(tick,
        soon || (!failures && waiting() ? 8000
          : !failures && [...expanded].some((k) => flowMark(k, 'message') && flowModel(k)?.current?.id === 'test') ? 15000 : backoff[failures]));
  }
  async function enter() {
    ensure();
    if (isOwner()) {
      if (!document.hidden) await refresh();
      await fromPc();
    } else {
      // Opening the tab is never a check, even after a previous scheduled execution.
      reset();
      ensure();
      draw();
    }
  }
  async function refresh(quiet = false) {
    if (!live() || busy) return;
    if (!isOwner()) {
      toast('조회 기록을 남기려면 ‘통합 조회’를 눌러 주세요.');
      return;
    }
    // Only the owner's read can be retried. Never replay check-ins,
    // confirmations or writes when a response is lost.
    const token = ++generation;
    const reports = typeof autonomy !== 'undefined' ? autonomy.enter() : null;
    const extras = loadExtras();
    reading = true;
    clearTimeout(timerId);
    let timeout;
    try {
      const result = await Promise.race([
        api('automation', { action: 'overview' }),
        new Promise((_, reject) => {
          timeout = setTimeout(() => reject(Error('응답 시간이 지났습니다.')), 20000);
        }),
      ]);
      if (!live() || token !== generation || (quiet && !idle() && !detailOpen())) return;
      if (
        !Array.isArray(result?.agents) ||
        !Array.isArray(result.items) ||
        !Number.isFinite(result.now) ||
        result.agents.some(
          (a) =>
            !labels.includes(a?.role) ||
            !a.monitor ||
            (a.activity?.health?.windows != null && !Array.isArray(a.activity.health.windows)),
        ) ||
        result.items.some((i) => typeof i?.title !== 'string' || !Array.isArray(i.actors))
      )
        throw Error('점검 응답을 확인하지 못했습니다.');
      failures = 0;
      issue = '';
      snapshot = result;
      if (Array.isArray(result.tests)) sync(result.tests, result.now);
      if (extras) {
        const [run, pcs] = await extras;
        if (!live() || token !== generation) return;
        autorun = readAutorun(run);
        devices = readDevices(pcs);
        devicesMissed = !devices;
        if (typeof autonomy !== 'undefined') autonomy.redraw?.();
      }
      if (state?.agents)
        state.agents = state.agents.map((a) => ({ ...a, monitor: panel(a.role)?.monitor || a.monitor }));
      if (quiet && detailOpen()) repaintStatus();
      else draw();
      callOn();
    } catch (e) {
      if (!live() || token !== generation || (quiet && !idle() && !detailOpen())) return;
      failures = Math.min(failures + 1, backoff.length - 1);
      issue =
        '최신 기록을 가져오지 못했습니다. ' +
        (snapshot ? '마지막 조회 결과를 표시합니다. ' : '') +
        '화면을 열어 두면 ' +
        backoff[failures] / 1000 +
        '초 후 다시 확인합니다. 입력 중에는 잠시 멈춥니다.';
      if (quiet && detailOpen()) repaintStatus();
      else draw();
    } finally {
      clearTimeout(timeout);
      await reports;
      if (token === generation) {
        reading = false;
        // 자율 협업 개요가 늦게 오면 '보고 등록' 필터·행 표시를 다시 계산한다. 예: 보고 등록 0 → 2
        const box = snapshot && live() && isOwner() && $('#ac-results');
        if (box && !box.contains?.(document.activeElement)) box.innerHTML = results();
        poll();
      }
    }
  }
  async function peekPair(linked = false) {
    const field = linked ? null : $('#ac-pair-code');
    const plain = pairPlain(typeof field?.value === 'string' && field.value ? field.value : pairCode);
    if (plain.length !== 8) return toast('PC 화면의 8자리 확인 코드를 입력하세요. 예: ABCD-2345');
    const code = plain.slice(0, 4) + '-' + plain.slice(4);
    try {
      const r = await api('pairpeek', { code });
      const roles = Array.isArray(r?.roles) ? r.roles.filter((k) => labels.includes(k)) : [];
      if (!roles.length) throw Error('연결 요청을 확인하지 못했습니다.');
      pairCode = code;
      const country = (v) => (typeof v === 'string' && /^[A-Z]{2}$/.test(v) ? v : null);
      const from = r.from && typeof r.from === 'object' ? r.from : {};
      pairPeek = {
        code, roles, mcp: r.mcp === true, host: typeof r.host === 'string' ? r.host.slice(0, 64) : '',
        from: { country: country(from.country), org: typeof from.org === 'string' ? from.org.slice(0, 80) : '',
          at: Number.isInteger(from.at) ? from.at : Number.isInteger(r.created) ? r.created : null },
        here: country(r.here?.country),
        mismatch: r.country_mismatch === true,
        replaces: (Array.isArray(r.replaces) ? r.replaces : []).filter((x) => roles.includes(x?.role) && typeof x.host === 'string' && x.host)
          .map((x) => ({ role: x.role, host: x.host.slice(0, 64) })),
      };
      // Default: every requested role except 피클; no MCP key until the owner ticks it.
      // ‘비서 연결하기’에서는 PC가 청한 연결 키를 미리 체크한다(없으면 일을 못 함).
      const simple = !!easy && (linked || easy.approving());
      pairPick = new Set(roles.filter((k) => k !== 'pickle'));
      pairMcp = simple && pairPeek.mcp;
      // 고른 비서와 다른 코드를 적었으면 코드가 청한 비서로 화면을 맞춘다
      if (!linked && easy?.approving()) easy.fromPc(roles, plain, pairPeek.from.at);
    } catch (e) {
      pairPeek = null;
      toast(e?.message || '확인 코드를 확인하지 못했습니다.');
    }
    draw();
    $('#ac-pair-request')?.focus?.({ preventScroll: true });
  }
  async function approvePair() {
    if (!pairPeek) return toast('먼저 확인 코드를 입력하고 ‘확인’을 누르세요.');
    const box = $('#ac-pair-mcp');
    const mcp = pairPeek.mcp && (typeof box?.checked === 'boolean' ? box.checked : pairMcp);
    const runBox = $('#ac-pair-run');
    const run_on_pc = typeof runBox?.checked === 'boolean' ? runBox.checked : pairRun;
    const request = pairPeek;
    const picked = request.roles.filter((k) => {
      const tick = $('#ac-pair-role-' + k);
      return typeof tick?.checked === 'boolean' ? tick.checked : pairPick.has(k);
    });
    let done = false;
    if (!picked.length) return toast(request.roles.length === 1 ? `‘${name(request.roles[0])} 연결’ 칸을 체크한 뒤 승인하세요` : '연결할 역할을 하나 이상 체크하세요. 예: 닷츠');
    try {
      const r = await api('pairconnect', { code: request.code, roles: picked, mcp, run_on_pc });
      const roles = (Array.isArray(r?.roles) ? r.roles : request.roles).filter((k) => labels.includes(k));
      toast(roles.map(name).join('·') + ' PC 연결을 승인했습니다.' + (r?.mcp ? ' 연결 키도 함께 줬습니다.' : '') + ' PC 화면에서 완료를 확인하세요.');
      pairPeek = null;
      pairCode = '';
      pairMcp = false;
      pairPick = new Set();
      done = true;
      easy?.approved();
    } catch (e) {
      pairPeek = null;
      toast(e?.message || '연결을 승인하지 못했습니다.');
    }
    await refresh();
    // 승인하는 사이에 컴퓨터가 보낸 ‘승인을 받으세요’는 지난 말이므로, 승인 시각을 방금 받은 서버 시각으로 다시 적는다
    if (done) easy?.approved();
    draw();
  }
  const onPhone = () => typeof navigator !== 'undefined' && /Android|iPhone|iPad|Mobile/.test(navigator.userAgent || '');
  // 만들기·교체·해제를 확인하는 창. 피클·뮤즈·닷츠·그록의 만들기는 이 창 대신 쉬운 새 키 화면(ui/easy.js)을 쓴다
  function askRest(k, revoke) {
    const row = keyRow(k);
    const held = appKey(k);
    if (!row || (revoke && !held) || modal.open) return;
    const explanation = revoke
      ? '이 키로는 더 이상 조회할 수 없습니다. 이 키의 조회 기록이 삭제됩니다. 기존 인증은 유지됩니다. 앱의 반복 실행은 해당 앱에서 따로 중지하세요.'
      : (held ? '앱에 넣어 둔 지금 키는 바로 멈추고 그 키의 조회 기록만 지워집니다. ' : '') +
        '새 키는 이 비서의 대기 요청만 확인할 수 있습니다. 키를 받으면 해당 앱의 보안 인증 설정에만 저장하세요.';
    restPending = { action: revoke ? 'revoke' : 'issue', role: k, revision: held?.revision ?? null };
    dialog(
      name(k) + (revoke ? ' 조회 키 해제' : ' 새 키 만들기'),
      `${!revoke && ['duet', 'gemini'].includes(k) && flowFacts(k, true).access.ok ? '<p><b>앱으로 연결돼 있으면 키가 필요 없습니다.</b> 키를 넣어 둔 다른 앱이 있을 때만 만드세요.</p>' : ''}<p>${explanation}</p><p>브라우저 연결, 앱 연결, 업무 기록은 그대로입니다.${pcKey(k) ? ' PC 연결 도구가 쓰는 키는 그대로입니다.' : ''}</p>
      ${revoke ? '' : '<p class="ops-muted">확인을 누르면 지문/PIN 본인 확인 창이 열릴 수 있습니다(5분 안에 확인했다면 생략). 키는 발급 직후 한 번만 보여 줍니다.</p>'}
      <div class="actions">${action('취소', 'close', '', 'light')}${command(revoke ? '해제 확인' : '새 키 만들기', 'rest-confirm', 'lock', revoke ? 'sec-danger' : 'primary', `data-role="${k}" id="ac-rest-confirm"`)}</div>`,
    );
  }
  function clearRestKey() {
    const keyField = modal.querySelector?.('[data-rest-key]');
    if (keyField) {
      keyField.value = '';
      modal.close();
    }
  }
  // 쉬운 새 키 창에 적을 ‘넣을 곳’. 나머지 비서는 어느 앱에 넣었는지 이음이 모른다
  // 키를 보여 주는 창. 쉬운 새 키 화면에서 만들었으면(steps) 복사한 뒤 할 일은 그 화면의 2단계가 말한다. 아니면 이 창에서 바로 준다
  let keyStep = false;
  function showRestKey(k, key, steps = false) {
    const ask = steps ? '' : easy?.keyAsk(k) || '';
    keyStep = steps;
    dialog(
      name(k) + (steps ? ' 새 키' : ' REST 조회 키'),
      `<p><b>지금 한 번만 보입니다.</b> ${steps ? '‘키 복사’를 누르면 다음 할 일이 나옵니다.' : name(k) + '의 보안 입력란에만 복사하세요.'} 주소나 채팅에 넣지 마세요.</p>
      <ul class="ops-key-where"><li>넣을 곳 · ${keyPlace(k)}</li>
        ${steps ? '' : '<li>헤더 한 곳에만 · Authorization: Bearer [키] 또는 X-Ieum-Key: [키]</li>'}
        <li>복사한 키는 ${wipeNote}</li></ul>
      <label>${steps ? '새 키' : '조회 전용 키'}<input type="password" id="bridge-key" data-rest-key class="secret-field" readonly autocomplete="off"></label>
      <div class="actions">${action('보기', 'showkey', '', 'light')}${action('키 복사', 'copykey', 'copy', 'primary')}${action('닫기', 'close', '', 'light')}</div>
      ${ask ? `<p>키를 넣은 뒤 그 앱에 새 키로 한 번 들어와 달라고 하세요. 보낼 글에는 키가 없습니다.</p>
      <div class="ac-line">${flowCopy(k, '확인 부탁 글 복사', 'ops-rest-ask', ask)}</div>` : ''}`,
    );
    // Never put the token in snapshot, reusable HTML, URLs or request prompts.
    $('#bridge-key').value = key;
  }
  // 키를 복사했다(ui/app.js copykey). 쉬운 새 키 화면이면 창을 닫고 앱에 넣는 단계를 보여 준다
  function keyCopied() {
    if (!keyStep || !modal.querySelector?.('[data-rest-key]')) return;
    easy.copied();
    keyStep = false;
    clearRestKey();
    keyNext();
  }
  // 키를 화면에 펼쳐 봤다(‘보기’, 저절로 복사하지 못함). 손으로 옮겼을 수 있으므로 ‘복사하지 않았습니다’라고 하지 않는다
  const keyByHand = () => { if (keyStep) easy.copied(); };
  // 키 창을 닫았다. 복사하지 않았으면 2단계가 그것부터 말한다
  function keyClosed() {
    if (!keyStep) return;
    keyStep = false;
    keyNext();
  }
  function keyNext() {
    if (!live() || !easy?.repaint(true)) return;
    paintBand();
    toTop();
  }
  async function confirmRest(k) {
    if (!restPending || k !== restPending.role || !modal.open || !$('#ac-rest-confirm')) return;
    const body = restPending;
    restPending = null;
    modal.close();
    const out = await changeKey(body);
    if (!out) return;
    if (out.why) {
      issue = out.why;
      draw();
      return toast(issue);
    }
    if (body.action === 'issue') {
      if (!modal.open) showRestKey(k, out.key);
      else toast('키를 발급했습니다. 확인하지 못했다면 새로고침 후 키를 교체하세요.');
    } else toast(name(k) + ' REST 조회 키를 해제했습니다.');
    await refresh();
  }
  // 조회 키를 만들거나 해제한다. 화면이 알던 판 번호(revision)를 함께 보내 두 기기에서 동시에 바꾸는 일을 서버가 막는다.
  // { key } 또는 { why, missed }. 까닭은 서버가 말한 그대로이고, 답을 받지 못했으면(missed) 바뀌었는지 모른다. 그사이 화면을 떠났으면 null
  async function changeKey(body) {
    const token = ++generation;
    reading = false;
    clearTimeout(timerId);
    const container = $('#automation');
    busy = container.inert = true;
    const here = () => live() && token === generation;
    try {
      const result = await api('rest', body);
      if (!here()) return null;
      if (!result?.ok || (body.action === 'issue' && !result.token)) throw Error();
      return { key: result.token, revision: result.revision };
    } catch (e) {
      if (!here()) return null;
      return e?.cancelled ? { why: '본인 확인을 취소했습니다. 키는 바뀌지 않았습니다.' } : e?.status && e.status < 500 ? { why: e.message }
        : { why: 'REST 키 변경을 확인하지 못했습니다. 새로고침한 뒤 발급 상태를 확인하세요.', missed: true };
    } finally {
      container.inert = false;
      if (token === generation) {
        busy = false;
        poll();
      }
    }
  }
  // 쉬운 새 키 화면의 ‘새 키 만들기’. 확인 창을 또 띄우지 않는다. 본인 확인(지문·PIN)은 서버가 청한다(worker/security.js)
  async function makeKey(k) {
    if (modal.open) return;
    const before = appKey(k)?.revision ?? null;
    easy.say('');
    const out = await changeKey({ action: 'issue', role: k, revision: before });
    if (!out) return;
    if (out.key) {
      // 다시 읽지 못해도 만든 것은 안다. 모르는 척하면 방금 복사한 키를 멈추게 하는 단추가 앞에 남는다
      const row = keyRow(k), at = Math.max(flowNow(), easy.from());
      if (row) row.app = { revision: out.revision, issued_at: at };
      easy.showed(at, out.revision);
      showRestKey(k, out.key, true);
    }
    // 다시 읽은 뒤에 말한다. 다른 기기에서 먼저 만들었으면 그 키의 2단계로, 답만 받지 못했으면 1단계에 머문다
    await refresh();
    if (!out.why || !live()) return;
    const changed = !failures && (appKey(k)?.revision ?? null) !== before, made = out.missed && changed;
    easy.say(made ? '새 키가 만들어졌지만 받지 못했습니다. 새 키를 다시 만드세요.'
      : !out.missed ? (changed ? '다른 기기에서 키를 먼저 바꿨습니다' : out.why) : failures ? '새 키가 만들어졌는지 확인하지 못했습니다. 인터넷 연결을 확인하세요.' : '새 키를 만들지 못했습니다. 다시 누르세요.', made ? appKey(k).issued_at : 0);
  }
  function askBulk() {
    if (batch == null || !monitorIntervals.has(batch)) throw Error('공통 목표 주기를 선택하세요.');
    const affected = snapshot.agents.filter((a) => a.monitor.interval_minutes !== batch);
    if (!affected.length) {
      toast('모든 비서가 이미 같은 목표 주기입니다.');
      return;
    }
    confirmation = { minutes: batch, roles: affected.map((a) => a.role) };
    dialog(
      '정기 통합 조회의 공통 목표를 적용할까요?',
      `<p>${roleText(affected)}의 목표 주기를 <b>${frequency(batch)}</b>으로 바꿉니다. 주기가 변경되는 비서의 예약 확인 표시${affected.some((a) => drafts.has(a.role)) ? '와 저장하지 않은 개별 설정' : ''}가 초기화됩니다.</p>
       <p>기존 앱 예약과 REST 조회, 이벤트 설정은 그대로 유지됩니다. 앱에서 새 주기를 확인하세요.</p>
       <div class="ac-line">${action('취소', 'close')}${command('적용 확인', 'confirm', 'check', 'primary')}</div>`,
    );
  }
  async function submit(op, k) {
    const owner = isOwner(),
      bulk = op === 'confirm';
    let path = 'automation',
      body,
      keys = [];
    if (!owner && op === 'check') {
      body = { action: 'check', scheduled: scheduled === true && $('#ac-scheduled')?.checked === true };
      scheduled = false;
      $('#ac-scheduled').checked = false;
    } else if (owner && bulk && confirmation && modal.open) {
      body = { action: 'intervals', minutes: confirmation.minutes };
      keys = confirmation.roles;
      confirmation = null;
      modal.close();
    } else if (owner && op === 'save' && labels.includes(k)) {
      const m = panel(k)?.monitor,
        d = drafts.get(k);
      if (!m || !d) {
        toast('변경된 설정이 없습니다.');
        return;
      }
      if (d.base !== signature(m)) {
        throw Error('설정이 변경되었습니다. 저장값으로 되돌린 뒤 다시 입력하세요.');
      }
      if (!monitorIntervals.has(d.interval_minutes)) throw Error('목표 주기를 다시 선택하세요.');
      path = 'monitor';
      keys = [k];
      body = {
        role: k,
        interval_minutes: d.interval_minutes,
        external_confirmed: !!d.interval_minutes && !!d.external_confirmed,
      };
    } else return;
    const token = ++generation;
    reading = false;
    clearTimeout(timerId);
    const container = $('#automation');
    busy = container.inert = true;
    try {
      const result = await api(path, body);
      if (!result || !live() || token !== generation) return;
      if (!owner) {
        if (result.role !== role) {
          snapshot = null;
          throw Error('조회한 역할이 다릅니다. 다시 로그인하세요.');
        }
        if (!Array.isArray(result.items) || !Number.isFinite(result.now))
          throw Error('응답이 불완전합니다. 실제 실행 내역을 먼저 확인하세요.');
        receipt = body.scheduled && result.scheduled === true;
        snapshot = result;
        issue = '';
        draw();
        return;
      }
      for (const key of keys) {
        drafts.delete(key);
      }
      if (bulk) batch = null;
    } catch (e) {
      if (live() && token === generation) {
        issue = owner
          ? '저장 여부를 확인하지 못했습니다. 새로고침으로 먼저 확인하세요. ' + e.message
          : '통합 조회를 확인할 수 없습니다. ' +
            (snapshot ? '직전 조회 결과를 표시합니다. ' : '') +
            e.message;
        draw();
        toast(issue);
      }
      return;
    } finally {
      container.inert = false;
      if (token === generation) {
        busy = false;
        poll();
      }
    }
    await refresh();
    if (live() && !issue) toast('이음의 점검 목표를 저장했습니다.');
  }
  // 테스트는 이음 서버가 기다린다(worker/automation.js). 화면은 서버가 준 목록을 보여 주고, 창은 그중 하나를 들여다본다.
  // 예) 피클 08:01 시작 → 창이나 브라우저를 닫음 → 다음 날 휴대폰으로 열면 업무함에 ‘피클 자동 실행 테스트 · 됐습니다 [결과 보기]’
  let probe=null; // 창에 보이는 테스트 { k, route, result: 서버 응답, run: 그 테스트 한 줄, saved: 서버가 기다려 줌 }
  let tests=[], testsAt=0; // 서버가 준 목록(기다리는 것과 아직 안 본 결과)과 받은 때
  let dropped=[]; // 방금 그만둔 테스트들. 저마다 20초 동안 되돌릴 수 있다
  const told=new Set(); // 이 화면에서 이미 알린 결과
  const testKey=t=>[t.role,t.route,t.started_at].join(':');
  const heldTest=(k,route)=>tests.find(t=>t.role===k&&t.route===route);
  const testing=(k,route)=>heldTest(k,route)?.state==='wait';
  const testTitle=t=>name(t.role)+(t.route==='access'?' 이음 연결 테스트':' 자동 실행 테스트');
  // 줄마다 단추가 같으므로 이름에 비서와 테스트를 넣는다. 예) ‘피클 자동 실행 테스트 그만두기’
  const testDo=(t,text,value,style='light')=>command(text,value,'',style,`data-role="${t.role}" data-route="${t.route}" aria-label="${h(testTitle(t)+' '+text)}"`);
  const testButton=t=>`#ops-tests [data-role="${t.role}"][data-route="${t.route}"]`;
  const signalWay=way=>['routine','self'].includes(way); // 이음이 시험 신호를 보내고 답을 기다리는 방식(듀엣)
  const shown=p=>probe===p&&modal.open&&!!$('#route-probe');
  const askTest=(t,more)=>api('automation',{action:'route_probe',role:t.role,route:t.route,...more});
  function testNote(t){
    if(t.state==='ok')return stamp(t.arrived_at)+(t.route==='access'?'에 접근했습니다.':'에 이음에 왔습니다.');
    return t.arrived_at>t.until_at?'기다리던 '+stamp(t.until_at)+'이 지난 '+stamp(t.arrived_at)+'에 왔습니다.':'확인할 것과 ‘다시 테스트하기’는 결과 창에 있습니다.';
  }
  // 서버가 준 목록으로 바꾼다: 화면을 열 때(state) · 1분마다 새로 읽을 때 · 테스트 단추를 누른 답
  function sync(list,now){
    tests=isOwner()&&Array.isArray(list)?list.filter(t=>labels.includes(t?.role)&&['access','tracking'].includes(t.route)):[];
    testsAt=now||Math.floor(Date.now()/1000);
    if(state&&Array.isArray(list))state.tests=list; // 화면을 옮겨 다시 시작할 때(reset) 이미 본 결과를 되살리지 않는다
    dropped=dropped.filter(d=>!heldTest(d.role,d.route)); // 되돌렸거나 새로 시작했으면 되돌릴 것이 없다
    tell();
    paintTests();
  }
  // 새로 끝난 것은 한 알림으로 묶는다. 열린 창에 가려 못 읽으므로, 창이 있으면 닫힌 뒤에 알린다.
  function tell(){
    const news=tests.filter(t=>t.state!=='wait'&&!told.has(testKey(t)));
    if(!news.length||modal.open)return;
    for(const t of news)told.add(testKey(t));
    toast(news.length>1?'테스트 '+news.length+'건이 끝났습니다. 결과는 업무함 맨 위에 있습니다.':testTitle(news[0])+' 결과: '+news[0].result);
  }
  // 업무함 ‘지금 할 일’의 한 줄. 결과를 열어 볼 때까지 남는다.
  const testHint=()=>tests.filter(t=>t.state!=='wait')
    .map(t=>todoRow(h(testTitle(t)+' · '+t.result),h(testNote(t)),testDo(t,'결과 보기','probe-view'))).join('');
  // 협업 운영 → 비서 연결 맨 위
  function testLine(){
    const row=(t,tone,title,note,buttons)=>`<div class="ops-test is-${tone}">${avatar(t.role)}
        <div><b>${h(title)}</b><small>${h(note)}</small></div><div class="ops-test-do">${buttons}</div></div>`;
    // 되돌리기는 그만둔 그 자리에 둔다. 줄이 사라져 아래 비서의 ‘그만두기’가 올라오면, 두 번 눌렀을 때 그것까지 멈춘다.
    const place=t=>[t.started_at,t.role,t.route].join(':');
    const rows=[...tests,...dropped].sort((a,b)=>place(a).localeCompare(place(b),'en',{numeric:true})).map(t=>dropped.includes(t)
      ?row(t,'wait',testTitle(t)+'를 그만뒀습니다','되돌리면 처음 시작한 '+stamp(t.started_at)+'부터 이어집니다.',testDo(t,'되돌리기','probe-undo'))
      :t.state==='wait'
      ?row(t,'wait',testTitle(t)+' 중',duration(Math.max(0,testsAt-t.started_at))+' 지남 · '+stamp(t.until_at)+'까지 기다림',
        testDo(t,'중간 확인','probe-view')+testDo(t,'그만두기','probe-stop','flat'))
      :row(t,t.state,testTitle(t)+' · '+t.result,testNote(t),testDo(t,'결과 보기','probe-view')));
    return `<section class="ops-tests" id="ops-tests" aria-label="테스트" ${rows.length?'':'hidden'}>${rows.join('')}</section>`;
  }
  function paintTests(){
    const box=$('#ops-tests');
    if(!box)return;
    const spot=box.contains?.(document.activeElement)?spotOf():null; // 다른 곳을 보고 있으면 초점을 건드리지 않는다
    box.outerHTML=testLine();
    returnTo(spot);
  }
  // 단추의 말이 바뀌거나 줄이 사라져 초점을 잃었으면 가까운 단추로 돌려준다
  const refocus=(...near)=>{
    for(const s of [...near,'#ops-tests button','#ops-easy button','.todo-band button','.board-top button'])
      if(!document.activeElement||document.activeElement===document.body)$(s)?.focus?.({preventScroll:true});
  };
  const repaintTests=()=>{ if(live())draw(); else if(mode==='jobs'&&!jobForm)render(); };
  // 봤음·그만두기·되돌리기. 봤음과 그만두기는 화면부터 바꾸고 답이 오면 맞춘다. 저장하지 못했으면 누르기 전으로 돌린다.
  async function markTest(t,op){
    const home=workspace();
    if(op!=='undo'){
      tests=tests.filter(x=>testKey(x)!==testKey(t));
      if(op==='stop')dropped.push(keepDrop(t));
      repaintTests();
    }
    try{
      const r=await askTest(t,{op,started:t.started_at});
      if(!r||home!==workspace())return;
      if(op==='undo')dropped=dropped.filter(d=>testKey(d)!==testKey(t));
      sync(r.tests,r.now);
      if(op==='stop')toast(testTitle(t)+'를 그만뒀습니다. 20초 안에 되돌릴 수 있습니다.');
    }catch(e){
      if(home!==workspace())return;
      if(op!=='undo'){
        dropped=dropped.filter(d=>testKey(d)!==testKey(t));
        if(!heldTest(t.role,t.route))tests=[...tests,t];
        repaintTests();
      }
      toast(e.status?e.message:'저장하지 못했습니다. 연결을 확인하고 다시 누르세요.');
    }
  }
  function keepDrop(t){
    const d={...t}, later=()=>setTimeout(()=>{
      if(!dropped.includes(d))return;
      if($('#ops-tests')?.contains?.(document.activeElement))return later(); // 되돌리기에 초점이 있으면 치우지 않는다
      dropped=dropped.filter(x=>x!==d);
      paintTests();
    },20000);
    later();
    return d;
  }
  // 창을 닫을 때(ui/app.js): 보던 결과는 본 것으로 적고, 누른 단추는 바로 ‘테스트 중 · 중간 확인’이 된다.
  function closed(){
    const p=probe;
    probe=null;
    clearTimeout(p?.timer);
    if(p?.saved&&p.run?.state!=='wait')markTest(p.run,'seen');
    else if(p)repaintTests();
    if(p)refocus(`[data-value="probe-${p.route}"][data-role="${p.k}"]`);
    tell();
  }
  // 표(0052)를 아직 만들지 않은 서버: 창을 열어 둔 동안만 화면이 도착 시각으로 판정한다.
  function localRun(p,r){
    const signal=p.route==='tracking'&&signalWay(p.way), t=signal?r.test:null;
    if(!r.ready||signal&&!(t&&(p.sent||t.until_at>r.now&&!t.seen&&t.status!=='failed')))return null;
    if(!t)p.start??=r.now;
    const minutes=t||p.route==='access'?5:p.minutes||5, start=t?t.started:p.start, until=t?t.until_at:start+(p.limit||minutes*60+60);
    const cloud=!t&&p.route==='tracking'&&p.way==='cloud'?r.cloud:null;
    const at=t?t.seen:Math.max(r.at||0,cloud?.last_check||0), came=t?!!at:at>start;
    const fail=came?cloud?.last_ok===false&&'클라우드 실행이 실패했습니다':t?.status==='failed'&&t.outcome!=='invalid_response'&&'전달하지 못했습니다';
    const state=fail?'bad':came&&at<=until?'ok':came||r.now>until?'bad':'wait';
    return {role:p.k,route:p.route,way:p.way,minutes,started_at:start,until_at:until,arrived_at:came?at:null,state,
      result:state==='ok'?'됐습니다':fail||(t?'시간 안에 확인되지 않았습니다':'시간 안에 오지 않았습니다')};
  }
  function probeView(p){
    const {k,route,result:r,run}=p, box=$('#route-probe'), access=route==='access';
    // 기다리는 방식의 이름과 주기는 시작할 때 것으로 보여 준다. 예) 닷츠 ChatGPT 예약 1시간 · PC 도구 · 클라우드 5분
    const way=run?.way||p.way, signal=!access&&signalWay(way), cad=cadenceOf(k,way,run?.minutes||p.minutes), gap=every(cad.minutes);
    const cloud=way==='cloud'?r.cloud:null, test=signal&&run&&r.test?.started===run.started_at?r.test:null;
    const state=run?run.state:r.ready?'ready':'setup', wait=state==='wait', over=state==='ok'||state==='bad';
    const start=run?.started_at, until=run?.until_at, came=run?.arrived_at, late=came>until;
    const changed=run?.result?.startsWith('방식이 바뀌어'), resend=signal&&!changed, cloudFail=run?.result?.startsWith('클라우드'), missed=run?.result?.startsWith('전달하지');
    const who=name(k), ga=((who.charCodeAt(who.length-1)-0xac00)%28?'이':'가'), subj=who+ga;
    const when=t=>t ? stamp(t)+':'+String(t%60).padStart(2,'0'):'기록 없음';
    const span=s=>{s=Math.max(0,Math.round(s/60));return s>=60?Math.floor(s/60)+'시간'+(s%60?' '+s%60+'분':''):s+'분';};
    const btn=(label,value,style='light')=>command(label,value,'',style,`data-role="${k}" data-route="${route}"`);
    const place=cad.where.replace(/ 기록$/,'');
    const lead=access?subj+' 이음 연결로 실제로 들어오는지 확인합니다.':
      signal?'이음이 시험 신호를 1건 보내고, '+subj+' 받아서 이음에 확인하러 오는지 봅니다.':
      subj+' '+(gap==='하루'?'매일':gap+'마다')+' 이음에 스스로 확인하러 오는지 봅니다.';
    const label=!signal?(access?'새 접근 대기':'다음 '+gap+' 조회 대기'):test?.status==='matched'?'HTTP 200 · 같은 시험 신호 조회 확인':came?'시험 신호 조회 확인':
      test?.status==='accepted'?'앱 접수 확인 · 조회 미확인':test?.outcome==='invalid_response'?'HTTP 200 · 접수 미확인':'전달 확인 중';
    const head={setup:'먼저 연결 설정이 필요합니다',ready:'테스트할 준비가 됐습니다',wait:signal?'확인하는 중':'기다리는 중'}[state]||run.result;
    const sub=state==='setup'?(!signal?'카드의 ‘설정 순서’에서 ① 이음 연결부터 진행하세요.':r.enabled?'Claude Code 루틴의 호출 주소 연결을 확인하세요.':'협업 운영 → 운영 설정에서 ‘자율 협업 사용’을 켜세요.'):
      state==='ready'?'아래 단추를 눌러야 신호를 보냅니다.':
      wait?label+' · '+stamp(until)+'까지':
      state==='ok'?when(came)+'에 '+subj+' '+(access?'접근했습니다.':'이음에 왔습니다.')+(signal?' ('+label+')':''):
      cloudFail?String(cloud?.last_result||'').replace(/^실패 · /,''):
      changed?'시작할 때의 방식: '+cad.title:
      late?'기다리던 '+stamp(until)+'이 지난 '+when(came)+'에 왔습니다.':missed?'앱에 신호를 보내지 못했습니다.':stamp(until)+'까지 기다렸습니다.';
    const steps=!run?[]:signal?[
      ['시험 신호 보냄',start,'done'],
      [who+' 앱이 받음',null,came||['accepted','matched'].includes(test?.status)?'done':wait?'now':'fail'],
      ['이음에 확인하러 옴',came,came?'done':wait?'wait':'fail'],
    ]:[
      ['테스트 시작',start,'done'],
      [subj+' '+(access?'접근':'확인하러 옴'),came,came?late?'fail':'done':wait?'now':'fail'],
      ['이음에 기록됨',came,came?'done':'wait'],
    ];
    const tips=[];
    if(wait&&signal)tips.push('같은 신호를 다시 보내지 않습니다. 앱이 받은 것과 이음에 온 것을 나눠 보여 줍니다.');
    else if(wait&&!access)tips.push(way==='pc'?'빨리 확인하려면 PC 트레이 아이콘에서 ‘지금 확인’을 누르세요.':way==='cloud'?'빨리 확인하려면 서버 자동 실행에서 ‘지금 실행’을 누르세요.':
      '빨리 확인하려면 '+place+'을 지금 한 번 실행하세요.','주소를 직접 열어 본 것은 세지 않고, 예약으로 온 요청만 셉니다.');
    else if(state==='ok')tips.push(access?'연결만 확인한 것입니다. 자동 실행은 ‘자동 실행 테스트’로 따로 확인하세요.':'실제로 일을 처리했는지는 '+cad.where+'에서 확인하세요.');
    else if(cloudFail)tips.push(cloud?.paused_until?'무료 사용량은 매일 한국 시간 오전 9시에 다시 채워집니다. 그때까지 5분 반복은 쉬고, 그 뒤 자동으로 다시 시도합니다.':cloud?.retry_at?'30분쯤 뒤 저절로 다시 합니다. 바로 하려면 ‘지금 실행’을 누르세요.':'비서별 자동 실행 → 닷츠의 최근 결과에서 까닭을 보세요.');
    else if(changed)tips.push('지금 방식과 주기로 다시 테스트하세요.');
    else if(state==='bad')tips.push(...(access?['앱에 아래 문구를 다시 보내 보세요.','앱에서 이음 연결이 해제되지 않았는지 확인하세요.']:signal?[cad.where+'에서 최근 실행이 있었는지 확인하세요.']:
      [(way==='pc'?'테스트하는 동안 컴퓨터와 이음 PC 연결 도구가 켜져 있었는지 확인하세요.':place+'이 켜져 있는지 확인하세요.')+' (주기 '+gap+')','최근 실행에 로그인·인증 오류가 없는지 확인하세요.','조회 키를 쓴다면 만료되지 않았는지 확인하세요.']));
    let extra='';
    if(access&&(wait||state==='bad')){
      const link=wayOf(k), ask=place=>place+' 연결에서 ieum_status만 한 번 호출해 '+who+'('+k+') 역할을 확인해 줘. 업무 조회나 제출은 하지 마.';
      const prompt=link==='app'&&k!=='dots'?ask('이음'):k==='pickle'?'승인된 전용 브라우저에서 '+location.origin+'/agent 를 열어 피클 역할만 확인해 줘. 업무를 선택하거나 제출하지 마.':
        k==='dots'?'이음 앱 연결(/mcp)에서 ieum_setup({role:"dots"})만 호출해 줘. 업무 조회나 제출은 하지 마.':
        ask({muse:link==='work'?'이음 뮤즈 업무':'이음',duet:link==='oauth'?'이음 듀엣':'이음'}[k]||'이음');
      extra=`<div class="pr-send"><p><b>${h(who)}에게 보낼 문구</b>${r.renew?' · 다음 호출 때 앱이 스스로 이어 붙입니다.':''}</p>
        <div class="prose" id="probe-text">${h(prompt)}</div>${action('문구 복사','clip','copy',wait?'primary':'light','data-target="probe-text"')}</div>`;
    }else if(resend&&(state==='ready'||over))extra=`<div class="pr-send"><p>시험 신호 1건을 보냅니다.</p><ul class="pr-tips">
        <li>앱의 사용량이 조금 쓰일 수 있습니다.</li><li>업무함에는 나타나지 않고, 결과 제출도 막혀 있습니다.</li><li>대기 중인 요청이 있으면 테스트를 미룹니다.</li></ul>
        ${btn(over?'다시 테스트하기':'시험 신호 보내기','probe-send','primary')}</div>`;
    const spent=wait?r.now-start:0, most=wait?until-start:1, pct=Math.min(100,Math.max(2,Math.round(spent/Math.max(1,most)*100)));
    // 닫아도 된다는 안내는 휴대폰 첫 화면에 보이게 진행 막대 바로 아래에 둔다. 연결 테스트는 문구를 보내야 오므로 보내기 전에 닫게 하지 않는다.
    // 표를 아직 만들지 않은 서버에서는 닫으면 끝나므로, 닫아도 된다고 하지 않는다.
    const leave=wait&&p.saved?action('닫고 계속하기','close','','primary'):'';
    const later='중간 확인은 ‘협업 운영 → 비서 연결’ 맨 위에서, 결과는 업무함 맨 위에서 봅니다.';
    const away=!wait?'':!p.saved?'<div class="pr-away"><p>이 창을 열어 둔 동안만 기다립니다. 협업실 데이터베이스를 업데이트하면 창을 닫아도 이어집니다.</p></div>':
      access?`<div class="pr-away"><p><b>먼저 아래 문구를 ${h(who)}에게 보내세요(${span(most)} 안).</b> 보낸 뒤에는 창을 닫아도 됩니다. ${later}</p></div>`:
      `<div class="pr-away"><p><b>${way==='pc'?'창은 닫아도 됩니다. 이 비서는 PC가 확인하므로 컴퓨터는 켜 두세요.':'창을 닫거나 컴퓨터를 꺼도 됩니다.'}</b> ${later}</p>${leave}</div>`;
    const mark={setup:'!',ready:icon('send'),wait:icon('time'),ok:icon('check'),bad:icon('close')}[state];
    const stepHtml=steps.length?`<ol class="pr-steps">${steps.map(([t,ts,st],i)=>`<li class="pr-${st}"><span class="pr-no" aria-hidden="true">${st==='done'?'✓':st==='fail'?'✕':i+1}</span><span>${h(t)}</span><time>${ts?h(when(ts)):st==='now'?'기다리는 중…':st==='fail'?'확인 안 됨':'—'}</time></li>`).join('')}</ol>`:'';
    const spot=typeof focusSpot==='function'?focusSpot(box):null;
    box.innerHTML=`<p class="pr-lead">${h(lead)}</p>
      <div class="pr-status pr-${state}" role="status" tabindex="-1"><span class="pr-icon" aria-hidden="true">${mark}</span><div><b>${h(head)}</b><small>${h(sub)}</small></div></div>
      ${wait?`<progress class="pr-bar" aria-label="기다린 시간" max="100" value="${pct}">${pct}%</progress><small class="pr-elapsed">${span(spent)} 지남 · 최대 ${span(most)}</small>`:''}
      ${away}
      ${stepHtml}
      <dl class="pr-facts"><div><dt>방식</dt><dd><strong>${h(access?routes[k][0]:signal?routes[k][2]:cad.title)}</strong></dd></div>${signal?'':`<div><dt>마지막 기록</dt><dd>${h(when(Math.max(r.at||0,cloud?.last_check||0)))}</dd></div>`}</dl>
      ${tips.length?`<ul class="pr-tips">${tips.map(t=>`<li>${h(t)}</li>`).join('')}</ul>`:''}
      ${extra}
      <div class="pr-foot"><small>마지막 확인 ${when(r.now)} · 한국 시간</small><span>${over?resend?'':btn('다시 테스트하기','probe-again','primary'):btn('지금 다시 확인','probe-read')}${access?leave:''}</span></div>`;
    probeFocus(spot);
  }
  // 누른 단추로 돌아간다. 결과가 나와 그 단추가 없어졌으면 결과로 간다: ‘다시 테스트하기’에 두면 Enter 한 번에 결과가 지워지고 새로 기다린다.
  function probeFocus(spot){
    const box=$('#route-probe');
    if(spot&&!focusBack(box,spot))box.querySelector?.('.pr-status')?.focus();
  }
  // op: open 처음 열기(설정이 됐는지부터 본다) · start 새로 시작 · view 지금 판정
  async function readProbe(p,op='view',send=false){
    if(!p||p.loading||!isOwner())return;
    clearTimeout(p.timer);
    p.loading=true;
    const home=workspace(), t={role:p.k,route:p.route};
    if(send)$('#route-probe').textContent='시험 신호를 보내는 중입니다. 창을 닫아도 됩니다.';
    try{
      let r=op==='open'?await askTest(t,{send:false}):null;
      if(op!=='open'||r?.ready)r=await askTest(t,op==='view'?{op}:{op:'start',...(send?{send}:{})});
      if(!r||!isOwner()||home!==workspace())return;
      if(Array.isArray(r.tests))sync(r.tests,r.now);
      if(probe!==p)return repaintTests();
      // 다른 화면에서 그만뒀거나 이미 본 테스트
      if(op==='view'&&!r.run&&p.saved!==false&&Array.isArray(r.tests)){
        modal.close();
        return toast('다른 화면에서 그만뒀거나 이미 확인한 테스트입니다.');
      }
      if(op!=='view'){
        const c=cadence(p.k);
        p.start=null;
        Object.assign(p,{way:r.way||c.via,minutes:r.minutes||c.minutes,limit:r.limit,sent:send});
      }
      p.saved=!!r.run;
      p.run=r.run||localRun(p,r);
      p.result=r;
      if(!shown(p))return;
      probeView(p);
      if(p.run?.state==='wait')later(p,p.run.minutes>=60?60:15);
    }catch(e){
      if(shown(p))$('#route-probe').innerHTML='<p role="alert">'+h(e.message)+'</p>'+command('다시 확인','probe-read');
    }finally{p.loading=false;}
  }
  // 창을 열어 둔 동안만 묻는다. 탭을 보고 있지 않으면 기다렸다가 다시 볼 때 확인한다(기다리는 일은 서버가 한다).
  function later(p,seconds){
    clearTimeout(p.timer);
    p.timer=setTimeout(()=>{if(shown(p))document.hidden?later(p,seconds):readProbe(p);},seconds*1000);
  }
  function openProbe(k,route,op,send){
    probe={k,route};
    dialog(name(k)+(route==='access'?' · 이음 연결 테스트':' · 자동 실행 테스트'),'<section id="route-probe">최신 기록을 확인하고 있습니다.</section>');
    return readProbe(probe,op,send&&op==='start');
  }
  async function probeClick(op,k,btn){
    const route=btn.dataset.route, held=heldTest(k,route), gone=dropped.find(d=>d.role===k&&d.route===route), p=probe;
    // 기다리는 테스트가 있으면 이어서 보여 주고, 없거나 끝났으면 새로 시작한다
    if(op==='probe-access'||op==='probe-tracking')return openProbe(k,op.slice(6),testing(k,op.slice(6))?'view':'open');
    if(op==='probe-view')return held&&openProbe(k,route,'view');
    // 누른 단추는 처리하는 동안 잠겨 초점을 잃으므로, 끝나면 그 줄의 단추로 돌려준다
    if(op==='probe-stop'&&held||op==='probe-undo'&&gone){
      const t=held||gone;
      await markTest(t,op.slice(6));
      return refocus(testButton(t));
    }
    if(!p)return;
    // 누른 단추는 처리하는 동안 잠겨 초점을 잃으므로, 끝나면 같은 단추(없어졌으면 결과)로 돌려준다
    const box=()=>$('#route-probe'), spot=typeof focusSpot==='function'?focusSpot(box(),btn):null;
    if(op==='probe-read')await readProbe(p,p.run?'view':'open');
    if(op==='probe-again')await readProbe(p,'start');
    if(op==='probe-send'&&p.route==='tracking')await readProbe(p,'start',true);
    if(shown(p)&&(!document.activeElement||document.activeElement===document.body))probeFocus(spot);
  }
  async function click(btn) {
    const { value: op, role: k, id, type: source } = btn.dataset;
    // 테스트는 업무함의 ‘결과 보기’에서도 열린다
    if (op?.startsWith('probe-')) return isOwner() && (!k || labels.includes(k)) ? probeClick(op, k, btn) : undefined;
    if (!live() || busy) return;
    if (op === 'refresh') {
      // 누른 단추는 처리하는 동안 잠겨 초점을 잃으므로 끝난 뒤 돌려준다
      const spot = spotOf(btn);
      await refresh();
      if (document.activeElement === document.body) returnTo(spot);
      return;
    }
    if (op === 'check' || op === 'save' || op === 'confirm') return submit(op, k);
    if (!snapshot && !(easy && op?.startsWith('easy-')) && !['access','tracking','toggle','pair-peek','pair-approve','pair-cancel','device-confirm'].includes(op)) return;
    if (isOwner() && op === 'easy-fix' && easy?.fixing(btn.dataset.fix) && labels.includes(k)) return openEasy(k, btn.dataset.fix, Number(btn.dataset.at) || 0).then(() => (onPhone() ? writeFirst(k) : undefined));
    if (isOwner() && op === 'easy-anew' && easy && labels.includes(k)) {
      // 띠의 ‘다시 연결’: 지금까지의 연결은 세지 않고 새로 연결한다
      await openEasy(k, undefined, flowNow());
      if (onPhone()) { easy.anew(); await writeFirst(k); }
      return;
    }
    if (isOwner() && op === 'issue-do') return doIssue(btn);
    if (op === 'pc-help' && btn.dataset.row) {
      pcHelp = pcHelp === btn.dataset.row ? '' : btn.dataset.row;
      paintBand();
      const box = pcHelp && $('#ops-pc-help');
      if (box) (box.focus?.({ preventScroll: true }), box.scrollIntoView?.({ block: 'center' }));
      return;
    }
    if (isOwner() && op === 'duet-key') return newDuetKey(btn);
    // 부를 차례가 없을 때: 시험 신호 하나를 보내고 듀엣이 실제로 오는지 지켜본다. 이미 보낸 신호가 있으면 그것을 이어서 본다
    if (isOwner() && op === 'duet-test') return openProbe('duet', 'tracking', testing('duet', 'tracking') ? 'view' : 'start', true);
    if (isOwner() && easy && op?.startsWith('easy-')) {
      // 연결 안내를 만지면 열어 둔 비서의 자세한 설정은 닫는다. 화면에는 한 번에 한 비서 일만 둔다
      if (expanded.size) { expanded.clear(); draw(); }
      // 모두 부르기: 건너뛰기·이어서 부르기는 다음 비서의 연결 화면을 열고, 그만하기는 줄만 없앤다
      if (op === 'easy-call-skip' || op === 'easy-call-go') return callTo(easy.callMove(op === 'easy-call-skip'));
      if (op === 'easy-call-stop') { easy.callStop(); return draw(); }
      if (op === 'easy-call-office') {
        easy.callStop();
        globalThis.history?.replaceState(null, '', location.pathname + location.search + '#office'); // 이 파일의 history는 활동 기록이다
        return switchBoard('office');
      }
      if (op === 'easy-issue') return labels.includes(k) ? makeKey(k) : undefined;
      if (op === 'easy-pc') return openEasy(labels.includes(k) ? k : 'all', 'pc');
      if (op === 'easy-on') return turnOn(k);
      if (op === 'easy-server') return toServer(k);
      // ‘다시 연결’은 방금 다시 읽은 서버 시각부터 센다. 읽지 못하면 시작하지 않는다
      if (op === 'easy-redo') {
        if (!(await readNow())) return toast(GUIDE.easy.unread);
        if (!live()) return;
      }
      const begins = onPhone() ? easy.begins(op, k, btn.dataset.way) : '';
      const top = easy.click(op, btn);
      paintBand();
      if (top) toTop();
      if (begins) {
        easy.anew();
        await writeFirst(begins);
      }
      return poll();
    }
    // 자세한 설정 안으로 데려가는 버튼은 접힌 상자부터 연다. 예: 조치 필요 → ‘설정’
    if (['way', 'pc-open', 'agents'].includes(op) || (easy && op === 'toggle' && !expanded.has(k) && expandedPanels.has('ops-more'))) backToList = true;
    if (['way', 'pc-open', 'agents'].includes(op)) { expandedPanels.add('ops-more'); if (easy) expanded.clear(); }
    if (op === 'open') {
      const row = snapshot.items.find((i) => i.type === source && i.id === Number(id));
      if (row) return automationOpen(row);
    }
    if (op === 'clear' || op === 'queue') return filterTo('all');
    if (op === 'reports') return filterTo('report');
    if (op === 'problems') return filterTo('delay');
    if (op === 'filter' || op === 'more') {
      if (op === 'more') limit += 12;
      else {
        category = btn.dataset.filter;
        limit = 12;
      }
      $('#ac-results').innerHTML = results();
      if (op === 'filter') $('#ac-results [aria-pressed="true"]')?.focus({ preventScroll: true });
      return;
    }
    if (!isOwner()) return;
    if (op === 'method') return openMethod(k);
    if (op === 'rest-toggle') {
      restOpen = !restOpen;
      $('#ac-rest-body').hidden = !restOpen;
      $('.ac-rest-summary').hidden = restOpen;
      btn.setAttribute('aria-expanded', String(restOpen));
      if (btn.lastChild) btn.lastChild.textContent = restOpen ? '설정 닫기' : '설정 열기';
      return;
    }
    // 새 키를 만드는 길은 하나다: 피클·뮤즈·닷츠·그록은 쉬운 새 키 화면. 키 창은 듀엣·제미나이와 Sites만 쓴다
    if (op === 'rest-issue' && easy?.wayFor(k, 'key', true) === 'key') return openEasy(k, 'key', 0, true);
    if (op === 'rest-issue' || op === 'rest-revoke') return askRest(k, op === 'rest-revoke');
    if (op === 'pair-peek') return peekPair();
    if (op === 'pair-approve') return approvePair();
    if (op === 'pair-cancel') {
      pairPeek = null;
      return draw();
    }
    if (op === 'autorun-now' && connectorOrder.includes(k)) return runAutorun(k);
    if (op === 'device-cmd' && hex(btn.dataset.device) && ['check_now', 'pause', 'resume'].includes(source))
      return sendDevice(btn.dataset.device, source);
    if (op === 'device-ask' && hex(btn.dataset.device) && ['disconnect', 'delete'].includes(source))
      return askDevice(btn.dataset.device, source, btn.dataset.row);
    if (op === 'device-confirm') return confirmDevice();
    if (op === 'pc-open') return openPc();
    if (op === 'runner-keep') return keepRunners();
    // 서버: 그 비서 줄로. 예) '서버 자동 실행 오류' 고치기 → 듀엣 줄의 실행 기록을 펼침
    if (op === 'way' && btn.dataset.way === 'server') {
      if (k && connectorOrder.includes(k)) expandedPanels.add('ops-run-log-' + k);
      draw();
      const row = (k && $('#ac-run-' + k)) || $('#ops-ways');
      row?.focus?.({ preventScroll: true });
      row?.scrollIntoView?.({ block: k ? 'center' : 'start' });
      return;
    }
    if (op === 'way' && ['app', 'pc'].includes(btn.dataset.way)) {
      const id = 'ops-way-' + btn.dataset.way;
      expandedPanels.add(id);
      if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete(id);
      draw();
      const panel = $('#' + id);
      panel?.focus?.({ preventScroll: true });
      panel?.scrollIntoView?.({ block: 'start' });
      return;
    }
    // '조치 필요' 띠 → 활동 기록 탭(필터·기록 펼침). 예: 지연·진행 불가 → 통합 업무 목록 '지연·중단'
    if (op === 'go-activity') {
      if (Object.hasOwn(filters(), btn.dataset.filter || '')) {
        category = btn.dataset.filter;
        limit = 12;
        openQueue();
      }
      if (/^[a-z-]+$/.test(btn.dataset.panelOpen || '')) expandedPanels.add(btn.dataset.panelOpen);
      location.hash = '#operations-activity';
      return;
    }
    if (op === 'rest-confirm') return confirmRest(k);
    if (op === 'dots-cloud') return setDotsCloud(btn);
    if (op === 'agents') return jump('agents');
    if (op === 'intervals') return askBulk();
    if (op === 'late') {
      const first = snapshot.agents.find(late);
      if (first) {
        expanded.add(first.role);
        draw();
        jump('agent-' + first.role);
      }
    }
    if (!labels.includes(k)) return;
    if (op === 'flow-checked') {
      markFlow(k, 'schedule');
      return toast('확인했습니다. 첫 예약 조회가 도착하면 자동으로 완료됩니다.');
    }
    // 띠의 ‘번호 적고 승인’은 업무함의 단추(#connect-pickle)와 같은 카드를 연다
    if (op === 'access' && btn.dataset.row && easy && pairWaiting(pairNow(k)) && !easy.marking(k)) await openEasy(k);
    if (op === 'access' && easy?.marking(k)) {
      $('#ops-easy')?.scrollIntoView?.({ block: 'start' });
      $('#pair-mark-' + k)?.focus?.({ preventScroll: true });
      return;
    }
    if (op === 'flow-key' && mode === 'operations') {
      expandedPanels.add('flow-key-' + k);
      // 키 칸은 ‘조회 키’ 또는 ‘시험’ 단계 안에 있다. 그 단계가 끝나 접혀 있어도 보이게 함께 편다.
      for (const id of ['key', 'test']) {
        expandedPanels.add('flow-' + k + '-' + id);
        if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete('flow-' + k + '-' + id);
      }
      openRole(k);
      const box = $('[data-panel="flow-key-' + k + '"]') || $('#ops-flow-' + k);
      box?.scrollIntoView?.({ block: 'center' });
      return;
    }
    // 비서 카드의 ‘2단계 설정하기’는 연결 마법사의 2단계를 연다. 마법사에 길이 없는 경우(컴퓨터·서버가 맡음)만 자세한 설정으로 간다
    if (op === 'tracking' && mode === 'operations' && isOwner() && easy?.autoLeft(k)) return openEasy(k);
    if (['access','tracking','flow'].includes(op) && mode === 'operations') {
      openRole(k);
      // ② 자동 실행 설정은 ‘설정 순서’ 한 곳에서 이어서 한다. 예: 닷츠 2단계 설정하기 → 설정 순서 4단계(지금 할 일) 펼침
      const panel = op === 'access' ? $('#ops-connection-' + k) : $('#ops-flow-' + k) || $('#ops-tracking-' + k);
      panel?.focus?.({preventScroll:true});
      panel?.scrollIntoView?.({block:'start'});
      // 승인 요청이 와 있으면 번호 칸까지 간다
      const mark = op === 'access' && pairWaiting(pairNow(k)) && $('#pair-mark-' + k);
      mark?.focus?.({ preventScroll: true });
      mark?.scrollIntoView?.({ block: 'center' });
      return;
    }
    if (op === 'toggle') {
      const el = $('#ac-detail-' + k);
      if (mode === 'operations') {
        const wasOpen = expanded.has(k);
        expanded.clear();
        if (!wasOpen) expanded.add(k);
        else if (easy && !backToList) expandedPanels.delete('ops-more');
        draw();
        // 닫으면 왔던 곳으로: 카드 목록에서 열었으면 그 카드, 아니면 맨 위 여섯 비서 목록의 그 비서
        if (wasOpen) {
          const from = easy && !backToList ? $('#easy-pick-' + k) : $('#ac-agent-' + k + ' [data-value="toggle"]');
          from?.focus?.({ preventScroll: true });
          from?.scrollIntoView?.({ block: 'center' });
          backToList = false;
        } else $('#ac-detail-' + k)?.scrollIntoView?.({ block: easy ? 'start' : 'nearest' });
        return;
      }
      el.hidden = !el.hidden;
      if (el.hidden) expanded.delete(k);
      else expanded.add(k);
      btn.setAttribute('aria-expanded', String(!el.hidden));
    }
    if (op === 'undo') {
      drafts.delete(k);
      draw();
    }
  }
  // 서버 자동 실행 기록(autorun_log): 활동 기록 > 서버 실행 기록이 서버 점검(cycle)과 시간순으로 합친다.
  // 예: { at, role: 'duet', outcome: 'error', detail: 'HTTP 401' }
  function autorunLog() {
    return connectorOrder.flatMap((k) => (autorun?.roles?.[k]?.log || []).map((e) => ({ ...e, role: k })));
  }
  return { page, enter, reset, sync, closed, testHint, input, refresh, click, openRole, newKey, keyCopied, keyByHand, keyClosed, keyEasy: () => keyStep, workAsked, repaintStatus, marking: (k) => !!easy?.marking(k), pairing: (k) => !!easy?.pairing(k), waiting, wake: () => poll(400), phoneAdded: () => easy?.phoneAdded(), accessHelp: k => routes[k][1], reachWarning, connectUse, needTable, setupFlow: flowModel, flowCopied,
    redraw: draw, autorunLog, issues, titleOf, ended: (a) => accessPath(a.role, a)[2] === 'ac-bad',
    // 작업실(ui/office.js): 한 번이라도 이어진 비서인가
    linked: (a) => accessPath(a.role, a)[2] === 'ac-good' || !!a.connected,
    // 작업실의 ‘모두 부르기’: 부를 비서를 적어 두고 첫 비서를 돌려준다
    call: (roles) => easy?.callStart(roles) || '' };
})();
