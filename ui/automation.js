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
  const channel = { browser: '브라우저', mcp: 'MCP', account: '앱 연결(/mcp)', oauth: 'OAuth' };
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
    late: '통합 조회 지연',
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
      <small>실시간 협업 요청을 점검합니다. 앱을 실행하거나 예약을 변경하지 않습니다.</small>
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
    clearTimeout(probe?.timer); probe=null;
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
  function ensure() {
    if (!bound) {
      bound = true;
      window.addEventListener?.('pagehide', clearRestKey);
      document.addEventListener('visibilitychange', () => {
        if (!live() || !isOwner()) return;
        if (document.hidden) clearTimeout(timerId);
        else if (idle() && !failures && !reading) refresh(true);
        else poll();
      });
    }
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
    const help = {http_400:'루틴 일시정지와 요청 형식 확인',http_401:'해당 루틴의 전용 토큰 확인',
      http_403:'Claude 계정·조직의 API 호출 권한 확인',http_404:'루틴과 호출 주소 확인',
      http_429:'호출 한도 도달 · 재시도 시각 대기',timeout:'응답 지연 · 중복 호출 전 앱 기록 확인',
      network:'네트워크 응답 없음',invalid_response:'응답 형식 확인 필요',failed:'이전 실패 · 원인 기록 없음',
      sending:'호출 결과 대기'};
    return (String(code).startsWith('http_') ? 'HTTP '+code.slice(5)+' · ' : '') + (help[code] || '앱 실행 기록 확인');
  }
  function preferredStatus(role) {
    const rest = restRow(role);
    // 닷츠 ChatGPT 예약은 키 없이 이음 앱 연결 도구(scheduled=true)로 조회한다. 그 기록이 키 조회보다 새로우면 그것을 본다.
    const appRun = role === 'dots' && rest ? scheduledCheck('dots') : null;
    if (appRun && appRun >= (rest.last_poll || 0)) {
      const slow = snapshot.now - appRun > pollLimit('dots');
      return { label: slow ? '예약 조회 지연' : '예약 조회 확인', tone: slow ? 'ac-bad' : 'ac-good', note: '최근 ChatGPT 예약 조회 ' + stamp(appRun) };
    }
    if (role === 'dots' && rest && !rest.revision) return { label: '예약 조회 대기', note: '설정 순서대로 ChatGPT 예약을 만드세요.' };
    if (rest) {
      const [status, tone, recent] = restStatus(rest);
      const label = tone === 'ac-good' ? 'REST 조회 확인' : tone === 'ac-bad' ? 'REST 조회 지연' : status;
      const count = recent.last_ready;
      const note = recent.last_poll && Number.isInteger(count)
        ? '최근 조회 ' + stamp(recent.last_poll) + ' · ' + (count ? '업무·토론 차례 ' + count + '건' : '대기 차례 없음')
        : '';
      return { label, tone, note };
    }
    if (role === 'duet' && snapshot?.preferred?.duet) {
      const d = snapshot.preferred.duet;
      if (!d.ready) return { label: '호출 서버 설정 필요' };
      if (!d.connected) return { label: 'API 트리거 미등록' };
      if (!d.enabled) return { label: '등록됨 · 자율 협업 꺼짐' };
      if (d.last_outcome === 'http_200_seen')
        return {label:'호출 후 통합 조회 확인',tone:'ac-good',note:'HTTP 200 · 같은 요청 조회 '+stamp(d.last_matched_check)};
      if (d.last_outcome === 'http_200_unverified')
        return {label:'HTTP 200 · 실행 확인 필요',note:'앱 실행 기록을 확인하세요. 자동 재호출은 하지 않습니다.'};
      if (d.last_outcome && d.last_outcome !== 'accepted')
        return {label:'트리거 연결 · 접수 확인 필요', tone:'ac-bad', note:deliveryNote(d.last_outcome)};
      return { label: 'API 트리거 연결됨', tone: 'ac-good',
        note: d.last_attempt ? '최근 호출 시도 ' + stamp(d.last_attempt) : '첫 요청 대기' };
    }
    if (role === 'dots' && snapshot?.preferred?.dots) {
      const d = snapshot.preferred.dots;
      const active = d.account?.active ?? 0;
      if (active && d.attempts?.some(a=>a.channel==='account' && a.operation==='subscribe' && Number.isInteger(a.code)))
        return {label:'기존 구독 활성 · 최근 등록 실패',tone:'ac-bad',note:'기존 구독을 해제하지 말고 최근 등록·갱신 기록을 확인하세요.'};
      if (!active && d.bridge_active > 0) return {label:'외부 MCP 구독만 활성',note:'앱 연결(/mcp) 구독 대기'};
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
      <p><a class="inline-link" href="/room#agents">연결 관리 → 지침 복사</a>에서 연결한 비서마다 지침을 한 번씩 보내세요. 업무 지침에 권장 설정도 포함되어 있습니다.</p>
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
  // Connected PCs come from /api/devices. A REST key alone (for example the ChatGPT schedule) is not a PC.
  const pcDevice = (k) => Array.isArray(devices) && snapshot
    ? devices.find((d) => d.roles.includes(k) && snapshot.now - d.last_seen < 900) : null;
  const connectorActive = (k) => {
    if (Array.isArray(devices)) return !!pcDevice(k);
    const r = keyRow(k);
    return !!(r?.revision && r.last_poll && snapshot.now - r.last_poll < 900);
  };
  // 정기 조회가 늦었다고 볼 시간(초). 앱 예약의 실제 주기 + 여유. 예: 닷츠 1시간 → 65분 · 피클 앱 매일 → 26시간 · PC·뮤즈 5분 → 6분
  const pollLimit = (k) => (k === 'dots' ? 3900 : k === 'pickle' && !connectorActive(k) ? 93600 : 360);
  // 앱 예약만의 주기 + 여유(PC 연결 도구 여부와 무관). 설정 순서의 ‘정기 조회 도착’ 판정에 쓴다.
  const appPollLimit = (k) => ({ dots: 3900, pickle: 93600, gemini: 93600, grok: 93600 })[k] || 360;
  // 앱 예약이 남긴 통합 조회(scheduled=true). 예: 닷츠 ChatGPT 예약의 ieum_checkin_dots({scheduled:true}) → 13:00
  const latest = (...v) => Math.max(0, ...v.map((x) => (Number.isFinite(x) ? x : 0))) || null;
  // ChatGPT 계정 경로(via='account')만 센다. 닷츠 클라우드 실행(via='mcp')·전용 브라우저(via='browser')의 scheduled 기록은 제외.
  const accountChecks = (k, scheduled) => (panel(k)?.activity?.history || [])
    .filter((r) => r?.kind === 'integrated' && r.via === 'account' && (!scheduled || r.scheduled)).map((r) => r.at);
  const scheduledCheck = (k) => latest(...accountChecks(k, true));
  // Same defaults as the wizard (daemon/src/clis.rs preferred_cli): 듀엣·그록 claude · 닷츠 codex · 피클·뮤즈·제미나이 gemini.
  const defaultCli = { pickle: 'gemini', duet: 'claude', muse: 'gemini', dots: 'codex', gemini: 'gemini', grok: 'claude' };
  const cliNames = ['claude', 'codex', 'gemini'];
  const cliPick = {};
  function cliOf(k) {
    if (cliNames.includes(cliPick[k])) return cliPick[k];
    const reported = Array.isArray(devices) && devices.map((d) => d.cli[k]).find((c) => cliNames.includes(c));
    return reported || defaultCli[k];
  }
  const connectorOrder = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  // One pairing box for the whole PC: the wizard shows one code for every role it connects.
  // pairPick: roles the owner ticked. 피클 starts unticked (every job, job registration); MCP keys too.
  let pairCode = '', pairPeek = null, pairMcp = false, pairPick = new Set();
  // Owner-only extras for 협업 운영 > 연결·자동 실행: server auto-run (/api/autorun) and connected PCs (/api/devices).
  let autorun = null, devices = null, deviceAsk = null;
  const pairPlain = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 8);
  function connectorState(k) {
    if (Array.isArray(devices)) {
      const d = pcDevice(k), old = devices.find((x) => x.roles.includes(k));
      if (d) return d.paused ? ['일시 중지', ''] : ['조회 중', 'ac-good'];
      if (old) return ['연락 없음 15분+', 'ac-bad'];
    }
    const r = keyRow(k), on = !Array.isArray(devices) && connectorActive(k);
    if (on) return ['조회 중', 'ac-good'];
    if (!Array.isArray(devices) && r?.revision && r.last_poll) return ['조회 지연', 'ac-bad'];
    return ['미연결', ''];
  }
  function connectorToml(k) {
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
  function cliSteps(k) {
    const cli = cliOf(k), url = location.origin + '/bridge', env = 'IEUM_' + k.toUpperCase() + '_MCP_KEY';
    const login = {
      codex: ['codex login', '확인: codex login status'],
      claude: ['claude auth login', '확인: claude auth status --json · 옛 버전은 claude 실행 → 로그인 → /exit'],
      gemini: ['ieum-connect cli gemini-key', '구글 개인 로그인은 지원 종료 · aistudio.google.com/apikey에서 만든 무료 API 키를 붙여 넣기 (PC 연결 도구 없이: %USERPROFILE%\\.gemini\\.env에 GEMINI_API_KEY=키)'],
    }[cli];
    const mcp = {
      codex: `codex mcp add ieum_${k} --url ${url} --bearer-token-env-var ${env}`,
      claude: `claude mcp add --transport http --scope user ieum-${k} ${url} --header 'Authorization: Bearer \${${env}}'`,
      gemini: JSON.stringify({ ['ieum-' + k]: { url, type: 'http', headers: { Authorization: 'Bearer ${' + env + '}' } } }),
    }[cli];
    return [
      { id: 'node', title: '① CLI 설치 · Node.js 확인', cmd: 'node -v',
        note: `v${cliNode[cli]} 이상이면 다음으로 · 없으면 winget install -e --id OpenJS.NodeJS.LTS` },
      { id: 'install', title: '① CLI 설치', cmd: 'npm install -g ' + cliPackage[cli], note: '설치 후 새 PowerShell 창에서 계속' },
      { id: 'login', title: '② 로그인', cmd: login[0], note: login[1] },
      { id: 'mcp', title: '③ MCP 등록', cmd: mcp,
        note: cli === 'gemini' ? '~/.gemini/settings.json 의 "mcpServers"에 추가 (gemini mcp add는 키를 파일에 풀어 씀)'
          : '키 값은 붙여 넣지 않음 · ieum-connect가 실행할 때 ' + env + '로 넣음 · 마법사가 이미 등록했으면 생략' },
      { id: 'check', title: '④ 시험', cmd: `ieum-connect check ${k}`, note: `${cli} mcp list 에 ${cli === 'codex' ? 'ieum_' : 'ieum-'}${k}가 보이면 등록 완료` },
    ];
  }
  function connectorManual(k) {
    const cli = cliOf(k), panel = 'ops-pc-manual-' + k;
    const options = cliNames.map((c) => `<option value="${c}" ${c === cli ? 'selected' : ''}>${c}</option>`).join('');
    const steps = cliSteps(k).map((s) => `<li><b>${h(s.title)}</b>
        <div class="ac-command ops-cli-cmd" id="ac-cli-${k}-${s.id}">${h(s.cmd)}</div>
        <div class="ac-line">${action('명령 복사', 'clip', 'copy', 'flat', `data-target="ac-cli-${k}-${s.id}" aria-label="${name(k)} ${h(s.title)} 명령 복사"`)}<small>${h(s.note)}</small></div></li>`).join('');
    return `<details class="ops-pc-manual" data-panel="${panel}" ${expandedPanels.has(panel) ? 'open' : ''}>
      <summary>직접 설정</summary>
      <p>마법사 없이 PowerShell에서 차례대로 실행합니다. ${name(k)} · <label>CLI <select data-ac="clipick" data-role="${k}" aria-label="${name(k)} CLI 선택">${options}</select></label></p>
      <ol class="ops-cli-steps">${steps}</ol>
      <details class="ops-pc-config"><summary>PC 연결 도구 설정 파일 (선택)</summary>
        <p><code>ieum-connect init --origin ${h(location.origin)}</code> → 설정 파일에 아래 추가 → <code>ieum-connect pair ${k}</code> → ② 코드 입력</p>
        <div class="ac-command" id="ac-connector-${k}-toml">${h(connectorToml(k))}</div>
        <div class="ac-line">${action('설정 복사', 'clip', 'copy', 'flat', `data-target="ac-connector-${k}-toml"`)}${action('MCP 키 발급·확인', 'mcpconfig', 'lock', 'light', `data-value="${k}"`)}</div>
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
  function pairRequestBox() {
    if (!pairPeek) return '';
    const replaced = pairPeek.roles.filter((k) => keyRow(k)?.revision);
    const from = pairPeek.from || {};
    const where = [countryName(from.country), from.org ? h(from.org) : '', from.at ? stamp(from.at) : ''].filter(Boolean).join(' · ');
    const roleBox = (k) => `<label class="ops-pair-role"><input type="checkbox" id="ac-pair-role-${k}" data-ac="pairrole" data-role="${k}" ${pairPick.has(k) ? 'checked' : ''}>
        ${name(k)}${pairRoleNote[k] ? ` <small>${pairRoleNote[k]} · 꼭 필요할 때만</small>` : ''}</label>`;
    return `<div class="ops-pair-request" id="ac-pair-request" role="status">
      <p class="ops-pair-warn">메시지·전화로 받은 코드는 입력하지 마세요. 예: '지원 담당자인데 코드 입력해 주세요'</p>
      ${pairPeek.mismatch ? `<p class="ops-pair-alert" role="alert"><b>요청 위치 ${countryName(from.country)} · 지금 브라우저 ${countryName(pairPeek.here)}</b><br>
        직접 시작한 연결이 아니면 ‘취소’를 누르세요.</p>` : ''}
      <p><b>${pairPeek.host ? h(pairPeek.host) : '이름 없는 PC'}</b> <small class="ops-pair-unverified">(PC가 밝힌 이름 · 확인 안 됨)</small><br>
        ${h(pairPeek.roles.map(name).join('·'))} 연결을 요청합니다<br>
        <small>요청 위치 ${where} · 코드 ${h(pairPeek.code)}${replaced.length ? ' · 기존 조회 키 교체: ' + h(replaced.map(name).join('·')) : ''}</small></p>
      <fieldset class="ops-pair-roles"><legend>연결할 역할 (체크한 역할만 연결)</legend>${pairPeek.roles.map(roleBox).join('')}</fieldset>
      ${pairPeek.mcp ? `<label class="ops-pair-mcp"><input type="checkbox" id="ac-pair-mcp" data-ac="pairmcp" ${pairMcp ? 'checked' : ''}>
        MCP 키도 함께 발급 (해당 역할의 기존 MCP 키는 교체됨)</label>` : '<small>PC가 MCP 키를 요청하지 않았습니다. 조회 키만 발급합니다.</small>'}
      <div class="ac-line">${command('연결 승인', 'pair-approve', 'lock', 'primary')}${command('취소', 'pair-cancel', '', 'flat')}</div>
    </div>`;
  }
  function connectorRow(k) {
    const d = Array.isArray(devices) && devices.find((x) => x.roles.includes(k));
    const [label, tone] = connectorState(k);
    const seen = d ? '최근 확인 ' + stamp(d.last_seen) + ' · ' + (d.cli[k] || cliOf(k)) : '연결된 PC 없음 · 기본 CLI ' + cliOf(k);
    return `<li class="ops-pc-role" id="ac-pc-role-${k}">
      <div class="ac-between"><span>${avatar(k)} <b>${name(k)}</b> <small>${h(seen)}</small></span>
        <span class="ac-badge ${tone}">${label}</span></div>
      ${connectorManual(k)}</li>`;
  }
  // Set by the server only when this site serves a wizard-capable ieum-connect.exe (not on ChatGPT Sites).
  const connectReady = () => Array.isArray(snapshot?.rest) && snapshot.rest.some((r) => r?.connect_ready === true);
  function pcInstall() {
    if (!connectReady())
      return `<li><b>① 설치</b> · 이 협업실은 PC 연결 도구를 배포하지 않습니다
          <small>Cloudflare 설치본에서 관리자가 배포할 때만 제공 · 지금은 위 ① 앱 기본 방식을 쓰세요</small></li>`;
    const install = 'irm ' + location.origin + '/connect.ps1 | iex';
    return `<li><b>① 설치</b> · PowerShell에 붙여 넣고 Enter
          <div class="ac-command" id="ops-pc-install">${h(install)}</div>
          <div class="ac-line">${action('명령 복사', 'clip', 'copy', 'light', 'data-target="ops-pc-install"')}
            <a class="inline-link" href="/downloads/ieum-connect.exe" download>실행 파일 직접 받기</a></div>
          <small>처음 실행 시 Windows 보호 화면이 나오면 ‘추가 정보 → 실행’ · 마법사가 CLI 설치·로그인·MCP 등록까지 안내</small></li>`;
  }
  // ③ PC 연결 도구 (선택 · PC 필요): 설치 → 코드 입력 → 역할 상태·직접 설정 → 연결된 PC 원격 관리.
  function pcPanel() {
    const on = connectorOrder.filter(connectorActive).length;
    return `<div class="ops-pc" id="ops-pc" tabindex="-1" aria-labelledby="ops-pc-title">
      <div class="ac-between"><h3 id="ops-pc-title">PC 연결 도구 · Windows</h3><span class="ac-badge ${on ? 'ac-good' : ''}">${on} / ${connectorOrder.length} 조회 중</span></div>
      <p>앱 기본 방식 대신 PC 한 대로 여섯 비서를 함께 실행합니다. 1~5분마다 이음을 확인하고, 할 일이 있을 때만 Claude·Codex·Gemini를 실행합니다. 원래 CLI가 막히면(사용 한도·로그인) 설치된 다른 CLI가 그 역할로 대신 실행하고 결과에 ‘대신 실행’을 표시합니다. 예) 닷츠(Codex 한도) → Claude Code가 대신 실행. PC가 켜져 있어야 합니다.</p>
      <ol class="ops-pc-steps">
        ${pcInstall()}
        <li><b>② 코드 입력</b> · 마법사 화면의 8자리 코드 (예: ABCD-2345) · 코드 하나로 여러 비서 연결
          <div class="ac-line ops-pair"><label>확인 코드 <input id="ac-pair-code" data-ac="paircode" inputmode="text" autocomplete="off" maxlength="9" placeholder="ABCD-2345" value="${h(pairCode)}"></label>
            ${command('확인', 'pair-peek', 'check', 'light')}</div>
          ${pairRequestBox()}</li>
        <li><b>③ 역할별 상태 · 직접 설정</b>
          <ul class="ops-pc-roles">${connectorOrder.map(connectorRow).join('')}</ul></li>
      </ol>
      ${devicePanel()}
    </div>`;
  }
  // 연결된 PC: name the PC reported (unverified), roles·CLI, version, last report, state, commands, recent runs.
  const runOutcome = { ok: '완료', error: '실패', timeout: '시간 초과', skipped: '건너뜀' };
  const commandName = { pause: '일시 중지', resume: '다시 시작', check_now: '지금 확인', disconnect: '연결 해제' };
  const runAt = (v) => (Number.isFinite(v) ? v : typeof v === 'string' && Number.isFinite(Date.parse(v)) ? Math.floor(Date.parse(v) / 1000) : null);
  function deviceState(d) {
    const quiet = (d.roles || []).length > 0 && d.roles.every((r) => (state.role_off || []).includes(r));
    if (snapshot && snapshot.now - d.last_seen >= 900) return quiet ? ['연락 없음 · 맡은 비서가 모두 꺼짐', ''] : ['연락 없음 15분+', 'ac-bad'];
    return d.paused ? ['일시 중지', ''] : ['실행 중', 'ac-good'];
  }
  function deviceCard(d) {
    const [label, tone] = deviceState(d), attrs = `data-device="${d.device}"`;
    const roles = d.roles.map((k) => name(k) + ' ' + (d.cli[k] || '—')).join(' · ') || '역할 없음';
    const runs = d.runs.slice(0, 10);
    return `<article class="ops-device" id="ac-device-${d.device}">
      <div class="ac-between"><span><b>${d.host ? h(d.host) : '이름 없는 PC'}</b> <small class="ops-pair-unverified">(PC가 밝힌 이름 · 확인 안 됨)</small></span>
        <span class="ac-badge ${tone}">${label}</span></div>
      <dl class="ac-log">
        <div><dt>역할·CLI</dt><dd>${h(roles)}</dd></div>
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
          <td>${stamp(runAt(r.at))}</td><td>${name(r.role) || '—'}</td><td>${h(runOutcome[r.outcome] || '기타')}</td><td>${Number.isInteger(r.seconds) ? r.seconds + '초' : '—'}</td></tr>`).join('')}</tbody></table>` : '<p>아직 실행 기록이 없습니다.</p>'}
      </details>
    </article>`;
  }
  function devicePanel() {
    if (!Array.isArray(devices))
      return '<section class="ops-devices" id="ac-devices"><h3>연결된 PC</h3><p>연결된 PC 목록을 불러오지 못했습니다. 새로고침하세요.</p></section>';
    return `<section class="ops-devices" id="ac-devices" aria-label="연결된 PC">
      <h3>연결된 PC · ${devices.length}대</h3>
      ${devices.length ? devices.map(deviceCard).join('') : '<p>아직 보고한 PC가 없습니다. PC 연결 도구가 처음 조회하면 여기에 표시됩니다.</p>'}
    </section>`;
  }
  function connectorCard(k) {
    const r = keyRow(k);
    if (!r) return '';
    const [label, tone] = connectorState(k);
    return `<article class="ac-rest-role ops-connector" id="ac-connector-${k}">
      <div class="ac-between"><small>ieum-connect · ${name(k)} · 선택 사항</small><span class="ac-badge ${tone}">${label}</span></div>
      <p>PC가 켜져 있을 때 여섯 비서가 같은 PC 도구를 씁니다. 연결(MCP 키)·조회(REST)·실행을 PC 하나로 모두 맡습니다. 설치와 코드 입력은 아래 ‘③ PC 연결 도구’에서 한 번에 합니다.${r.revision ? ' 다시 연결하면 기존 조회 키는 교체됩니다.' : ''}</p>
      <p class="ops-pair-note"><small>PC에 확인 코드(예: ABCD-2345)가 보이면 ③ PC 연결 도구 → ② 코드 입력에 넣고 ‘확인’ → ‘연결 승인’</small></p>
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
    if (k === 'dots' && (autorun?.roles?.dots?.mode === 'cloud' ? autorun.roles.dots.enabled : snapshot?.dots_cloud?.enabled))
      return { via: 'cloud', minutes: 5, title: '클라우드 실행 · 5분', where: '서버 자동 실행 기록' };
    // ieum-connect polls at the server's poll_after_seconds (worker/rest-poll.js): 닷츠 1시간 · 그 외 5분.
    if (connectorActive(k)) {
      const m = k === 'dots' ? 60 : 5;
      return { via: 'pc', minutes: m, title: 'PC 연결 도구 · ' + every(m), where: 'PC 트레이 상태와 로그' };
    }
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
    // 그록: Grok 앱 커넥터(/mcp)를 대화나 예약 작업(Tasks, 지원 시)이 부른다. Grok CLI가 없어 PC 연결 도구에서는 Claude 등이 대신 실행한다.
    if (k === 'grok') return { via: 'app', minutes: 1440, title: 'Grok 앱 연결 · 직접 요청 · 예약 작업(선택)', where: 'Grok 대화·예약 작업 기록' };
    return { via: 'app', minutes: 5, title: 'REST API 폴링 · 5분 · 뮤즈 앱 예약', where: '뮤즈 앱의 예정 작업 기록' };
  }
  // ② 자동 실행 방식: 앱 기본 방식(추천) → 서버 자동 실행 → PC 연결 도구(선택, 맨 뒤·기본 접힘).
  function methodChooser(k, native) {
    const cloud = k === 'dots' ? snapshot?.dots_cloud : null;
    // 듀엣 루틴은 PC와 별개로 돈다. 피클·뮤즈·닷츠의 REST 기록은 PC 도구도 남기므로 PC가 돌면 앱 방식으로 세지 않는다.
    const nativeOn = (() => { const st = preferredStatus(k); return st?.tone === 'ac-good' && (k === 'duet' || !connectorActive(k)); })();
    const items = [
      { id: 'app', title: '앱 기본 방식 · ' + { pickle: '전용 브라우저 · REST 매일', duet: 'Claude 루틴 호출', muse: '뮤즈 앱 · REST 5분', dots: 'ChatGPT 예약 · 1시간', gemini: 'Gemini 앱 연결 · 직접 요청', grok: 'Grok 앱 연결 · 직접 요청' }[k],
        meta: { pickle: '피클 앱 예약(매일)이 조회 · 추천 · PC·키 불필요', duet: '이음이 Claude 루틴을 호출 · 추천 · PC 불필요', muse: '뮤즈 앱이 조회 · 추천 · PC 불필요', dots: 'ChatGPT 예약이 앱 연결로 조회 · 최소 1시간 · 추천 · PC·키 불필요', gemini: 'Gemini 대화나 예약 작업이 앱 연결로 조회 · PC·키 불필요', grok: 'Grok 대화나 예약 작업이 앱 연결로 조회 · PC·키 불필요' }[k], on: nativeOn, body: native },
      ...(cloud ? [{ id: 'cloud', title: '서버 자동 실행 · 클라우드', meta: '5분 · PC·앱 없이 · Workers AI 모델이 처리 · PC 불필요', on: !!cloud.enabled, body: dotsCloudCard() }] : []),
      // PC 연결 도구는 여섯 비서 모두 연결·조회·실행을 맡는다(그록은 Grok CLI가 없어 다른 CLI가 대신 실행).
      { id: 'pc', title: 'PC 연결 도구 (공통)', meta: k === 'grok' ? '선택 · PC 필요 · Claude Code 등이 그록 역할로 대신 실행' : '선택 · PC 필요 · PC 켜져 있을 때 · 원래 CLI가 막히면 대신 실행', on: connectorActive(k), body: connectorCard(k) },
    ].filter((x) => x.body);
    const chosen = items.some((y) => expandedPanels.has('ops-choice-' + k + '-' + y.id));
    // Default open: the method in use other than the PC tool, else the app method. The PC tool never opens by itself.
    const lead = items.find((x) => x.on && x.id !== 'pc') || items[0];
    return `<div class="ops-choices" role="list" aria-label="${name(k)} 자동 실행 방식">${items.map((x) => {
      const panel = 'ops-choice-' + k + '-' + x.id;
      const open = chosen ? expandedPanels.has(panel) : x === lead && x.id !== 'pc';
      return `<details class="ops-choice${x.on ? ' on' : ''}" role="listitem" data-panel="${panel}" data-way="${x.id}" ${open ? 'open' : ''}>
        <summary><span><b>${h(x.title)}</b><small>${h(x.meta)}</small></span><span class="ac-badge ${x.on ? 'ac-good' : ''}">${x.on ? '사용 중' : x.id === 'pc' ? '선택 사항' : '선택'}</span></summary>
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
        <div><dt>최근 연결 시험</dt><dd>${stamp(recent.last_test)}</dd></div>
        <div><dt>정기 조회 횟수</dt><dd>${Number.isInteger(recent.polls) ? recent.polls + '회' : '—'}</dd></div>
        <div><dt>최근 업무·토론 차례</dt><dd>${recent.last_poll && Number.isInteger(recent.last_ready) ? recent.last_ready + '건' : '—'}</dd></div>
        ${row.role === 'dots' ? `<div><dt>최근 ChatGPT 예약 조회</dt><dd>${stamp(scheduledCheck('dots'))}</dd></div>` : ''}
      </dl>`;
  }
  const restLate = (k) => `<p class="ac-rest-late">최근 조회 후 ${k === 'dots' ? '65분' : k === 'pickle' && !connectorActive(k) ? '26시간' : '6분'}이 지났습니다. 앱의 예약 주기(${k === 'dots' ? '1시간' : k === 'pickle' && !connectorActive(k) ? '매일' : '5분'})와 실행 기록을 확인하세요.</p>`;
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
        <summary>실행 기록 · 최근 정기 조회 ${stamp(k === 'dots' ? latest(recent.last_poll, scheduledCheck('dots')) : recent.last_poll)}</summary>
        ${restMetrics(row, recent)}${tone === 'ac-bad' ? restLate(k) : ''}${restDual(row)}
      </details></article>`;
    }
    return `<article class="ac-rest-role" id="ac-rest-card-${k}" tabindex="-1">
      <div class="ac-between"><h3>${avatar(k) + ' ' + label}</h3><span class="ac-badge ${tone}">${text}</span></div>
      <p>${restHandoff[k]}</p>
      ${restMetrics(row, recent)}
      ${tone === 'ac-bad' ? restLate(k) : ''}
      ${restDual(row)}
      <details class="ac-rest-key" ${row.revision ? 'open' : ''}>
      <summary>대체 수단 · 전용 조회 키</summary>
      <p>${k === 'dots' ? '헤더를 붙일 수 있는 앱에서만 사용하세요. ChatGPT 예약은 키 없이 앱 연결로 조회합니다.' : '기존 인증으로 조회할 수 없고 앱이 보안 헤더를 지원할 때만 사용하세요.'} 키는 보안 설정에만 저장하세요.</p>
      <div class="ac-line">
        ${command(row.revision ? '조회 키 교체' : '조회 키 발급', 'rest-issue', 'lock', row.revision ? 'light' : 'primary', attrs)}
        ${copy('설정 문구 복사', 'prompt', row.revision ? 'primary' : 'light')}
        ${row.revision ? command('키 해제', 'rest-revoke', '', 'flat', attrs) : ''}
      </div>
      <div class="ac-command" id="ac-rest-${k}-prompt" hidden>${h(row.prompt)}</div>
      <div class="ac-rest-address">
        <small>${row.revision ? '키 발급 · ' + stamp(row.issued_at) + ' · ' : ''}예약용 GET</small>
        <code id="ac-rest-${k}-poll">${h(row.url)}</code>
        <code id="ac-rest-${k}-test" hidden>${h(row.url.replace(/\/poll$/, '/check'))}</code>
        <div class="ac-line">${copy('시험 주소 복사', 'test')}${copy('예약 주소 복사', 'poll')}</div>
      </div></details></article>`;
  }
  // ---- 설정 순서: 비서마다 ‘이음 연결 → 메시지 → 시험 → 예약 → 도착 확인’을 한 흐름으로 ----
  // 단계 문구(제목·할 일·예시)는 GUIDE.setupFlow 한 곳에서 오고(/guide·안내서와 같음), 완료 여부는 이음이 받은 실제 기록으로 판정한다.
  // 예: 닷츠 1 이음 연결 ✓ → 2 메시지 ✓ → 3 시험 도착 ✓ 12:05 → 4 ChatGPT 예약 확인(지금 할 일) → 5 예약 조회 도착(대기)
  // 상태: done(완료) · now(지금 할 일, 하나만 펼침) · wait(대기) · bad(조치 필요, 펼침)
  const flowSpec = (k) => (typeof GUIDE !== 'undefined' && GUIDE.setupFlow?.roles?.[k]) || null;
  function flowFacts(k) {
    const conn = state?.agents?.find((a) => a.role === k) || panel(k) || {};
    const row = keyRow(k) || {};
    // PC 연결 도구가 같은 키로 조회 중이면 그 기록은 앱 예약의 증거가 아니다.
    const key = connectorActive(k) ? {} : row;
    const native = k === 'dots' ? {} : row.native || {};
    const [label, at, tone] = accessPath(k, conn);
    const poll = k === 'dots' ? latest(scheduledCheck('dots'), key.last_poll) : latest(native.last_poll, key.last_poll);
    // 닷츠 시험 = 메시지의 ieum_checkin_dots 한 번(ChatGPT 계정 경로의 통합 조회 기록). 연결 확인 문구(ieum_next_dots)와 구분된다.
    const test = latest(native.last_test, key.last_test, poll, ...(k === 'dots' ? accountChecks('dots') : []));
    // 정기 조회가 두 번 이상 왔는지. 첫 한 번은 수동으로 연 링크일 수 있어 ‘예약 확인’까지만 본다.
    // 예: 피클 09:00 첫 조회 → ④ 완료 · ⑤ ‘첫 조회 도착 · 다음 예약 대기’ → 다음 날 09:00 → ⑤ 완료
    const repeated = k === 'dots'
      ? accountChecks('dots', true).length >= 2 || !!key.previous_poll || key.polls >= 2
      : !!native.previous_poll || native.polls >= 2 || !!key.previous_poll || key.polls >= 2;
    return { conn, row, poll, test, repeated, access: { label, at, ok: tone === 'ac-good', bad: tone === 'ac-bad' } };
  }
  function flowModel(k) {
    const spec = flowSpec(k);
    if (!spec) return null;
    const f = flowFacts(k), d = snapshot?.preferred?.duet || {}, work = lastWork(k);
    const museOAuth = k === 'muse' && !!f.conn.muse_oauth_work?.authorized_at;
    // 설정 순서는 앱 예약만 본다 → PC 도구가 켜져 있어도 앱 예약 주기로 판정. 예: 피클 매일 → 26시간
    const slow = !!f.poll && !!snapshot && snapshot.now - f.poll > appPollLimit(k);
    const duetBad = k === 'duet' && preferredStatus('duet')?.tone === 'ac-bad' ? preferredStatus('duet').label : '';
    const checks = {
      connect: () => ({ done: f.access.ok, bad: f.access.bad && f.access.label, note: f.access.label + (f.access.at ? ' · ' + stamp(f.access.at) : '') }),
      key: () => (museOAuth ? { done: true, note: '업무 OAuth 사용 · 키 불필요' }
        : f.row.revision ? { done: true, note: '키 발급 ' + stamp(f.row.issued_at) } : { done: false }),
      message: () => ({ done: !!f.test, note: '시험 도착으로 확인' }),
      test: () => (k === 'duet'
        // 정상 성공은 서버가 'accepted'(루틴 세션 생성 확인)로 남긴다. 'http_200_seen'은 본문 미확인 200 + 같은 요청 조회.
        ? { done: ['accepted', 'http_200_seen'].includes(d.last_outcome) || !!work, bad: duetBad,
          note: d.last_outcome === 'accepted' ? 'HTTP 200 · 루틴 세션 생성 확인 ' + stamp(d.last_attempt)
            : d.last_matched_check ? 'HTTP 200 · 조회 확인 ' + stamp(d.last_matched_check) : '처리 기록으로 확인' }
        : { done: !!f.test, note: (k === 'dots' ? '최근 앱 연결 조회 ' : '최근 연결 시험 ') + stamp(f.test) + ' 도착' }),
      schedule: () => ({ done: !!f.poll, note: '첫 예약 조회 ' + stamp(f.poll) }),
      confirm: () => ({ done: f.repeated, bad: slow && '조회 지연 · 앱 예약 확인', pending: f.poll && '첫 조회 도착 · 다음 예약 대기',
        note: (k === 'dots' ? '최근 예약 조회 ' : '최근 정기 조회 ') + stamp(f.poll) + ' 도착' }),
      routine: () => ({ done: !!d.connected, note: '루틴 연결됨' }),
      trigger: () => ({ done: !!d.connected, bad: d.ready === false && '호출 서버 설정 필요',
        note: 'API 트리거 연결됨' + (d.enabled === false ? ' · 자율 협업 꺼짐' : '') }),
      work: () => ({ done: !!work, note: '최근 처리 ' + stamp(work) }),
    };
    let reached = false;
    const steps = spec.steps.map((s, i) => {
      const r = (checks[s.id] || (() => ({ done: false })))();
      const st = r.bad ? 'bad' : r.done ? 'done' : reached ? 'wait' : 'now';
      if (st === 'now' || st === 'bad') reached = true;
      const label = st === 'done' ? r.note || '완료' : st === 'bad' ? r.bad : st === 'now' ? r.pending || '지금 할 일' : '대기';
      return { ...s, n: i + 1, state: st, label };
    });
    const done = steps.filter((s) => s.state === 'done').length;
    return { k, spec, steps, done, complete: done === steps.length, museOAuth, facts: f };
  }
  // 한 단계에 필요한 것만: 메시지 하나 또는 주소 하나, 그 단계의 버튼 하나.
  function flowCopy(k, caption, id, value, style = 'light') {
    return value ? `${action(caption, 'clip', 'copy', style, `aria-label="${name(k)} ${caption}" data-target="${id}"`)}<span class="ac-command" id="${id}" hidden>${h(value)}</span>` : '';
  }
  // 키를 넣을 곳. 예: 피클 → 피클 앱 ‘비밀 정보’
  const keyWhere = { pickle: '피클 앱 ‘비밀 정보’(이음 주소로만 사용 제한)', duet: 'PC 연결 도구(코드 연결 시 자동)', muse: '뮤즈 커넥터의 보안 입력란', dots: '헤더를 지원하는 앱의 보안 설정', gemini: '헤더를 지원하는 앱의 보안 설정', grok: '헤더를 지원하는 앱의 보안 설정' };
  // 키 창의 다음 단계: 역할마다 실제로 이어지는 버튼. 예: 피클 → 키 경로 메시지 복사
  const keyNext = { pickle: '설정 순서 3단계 ‘전용 조회 키’ 안의 ‘키 경로 메시지 복사’', dots: '설정 순서 3단계 ‘전용 조회 키’ 안의 ‘키 경로 메시지 복사’',
    muse: '설정 순서의 ‘메시지 복사’(키 경로 포함)', duet: 'PC 연결 도구 설정', gemini: 'PC 연결 도구 설정', grok: '세부 설정의 ‘설정 순서’' };
  function flowKey(k) {
    const row = keyRow(k);
    if (!row) return '';
    const attrs = `data-role="${k}"`, base = row.url.replace(/\/poll$/, '');
    // 키 경로 전용 메시지(피클·닷츠). 뮤즈는 기본 메시지에 키 경로가 들어 있다.
    const keyMsg = typeof PROMPTS === 'undefined' ? '' : PROMPTS[k]?.recommendedKey || '';
    return `<div class="ops-flow-key">
      <p>${row.revision ? '키 발급 ' + stamp(row.issued_at) + (row.expires_at ? ' · 쓰지 않으면 ' + stamp(row.expires_at) + ' 만료' : '') : '발급 전 · 키는 발급 직후 한 번만 보여 줍니다(지문/PIN 본인 확인).'}</p>
      <div class="ac-line">${command(row.revision ? '조회 키 교체' : '조회 키 발급', 'rest-issue', 'lock', row.revision ? 'light' : 'primary', attrs)}${row.revision ? command('키 해제', 'rest-revoke', '', 'flat', attrs) : ''}</div>
      <small>헤더 한 곳에만 · Authorization: Bearer [보안 설정에 저장한 키] 또는 X-Ieum-Key: [보안 설정에 저장한 키] · 주소에 키를 붙이면 거부(400)</small>
      <p class="ops-flow-addr"><span>키용 시험 GET <code>${h(base + '/check')}</code></span><span>키용 예약 GET <code>${h(row.url)}</code></span></p>
      <div class="ac-line">${flowCopy(k, '키용 시험 주소 복사', 'ops-flow-' + k + '-keytest', base + '/check')}${flowCopy(k, '키용 예약 주소 복사', 'ops-flow-' + k + '-keypoll', row.url)}</div>
      ${keyMsg ? `<p class="ops-flow-keynext"><b>키 경로 순서</b> ① 조회 키 발급 → ② 키 복사 → ${keyWhere[k]}에 붙여넣기 → ③ ‘키 경로 메시지 복사’ → ${name(k)} 대화에 붙여넣기 → ④ 시험 도착 확인</p>
      <div class="ac-line">${flowCopy(k, '키 경로 메시지 복사', 'ops-flow-' + k + '-keymsg', keyMsg, row.revision ? 'primary' : 'light')}</div>
      <small>메시지에는 키 자리 ‘[보안 설정에 저장한 키]’만 있습니다. 실제 키는 채팅에 붙이지 마세요.</small>` : ''}
    </div>`;
  }
  // 피클 기존 인증 조회는 같은 사이트 링크로만 열린다(주소창 직접 입력은 Sec-Fetch-Site 검사로 403). 그래서 주소 복사 대신 위치를 안내한다.
  const pickleLink = (label, url) => `<small>피클 전용 브라우저 → <code>/agent#automation</code> → ‘${label}’ 링크 · <code>${h(url.replace(location.origin, ''))}</code> · 주소창에 직접 입력하면 403</small>`;
  function flowExtras(k, s, m) {
    const role = `data-role="${k}"`, origin = location.origin, p = typeof PROMPTS === 'undefined' ? {} : PROMPTS[k] || {};
    const native = { pickle: [origin + '/role-api/pickle/check', origin + '/role-api/pickle/poll'], muse: [origin + '/muse-work/bridge', origin + '/muse-work/bridge'] }[k];
    const keyFold = (title) => `<details class="ops-flow-keyfold" data-panel="flow-key-${k}" ${expandedPanels.has('flow-key-' + k) || (keyRow(k)?.revision && !(typeof collapsedPanels !== 'undefined' && collapsedPanels.has('flow-key-' + k))) ? 'open' : ''}><summary>${title}</summary>${flowKey(k)}</details>`;
    const help = m.spec.help ? `<a class="inline-link" href="${h(m.spec.help)}" target="_blank" rel="noopener noreferrer">공식 안내 ↗</a>` : '';
    const refresh = command('기록 새로고침', 'refresh', 'refresh', 'flat');
    switch (s.id) {
      case 'connect':
        return `<div class="ac-line">${command('① 연결 화면 열기', 'access', 'link', s.state === 'done' ? 'flat' : 'primary', role)}${k === 'duet' ? flowCopy(k, '연결 확인 문구 복사', 'ops-flow-duet-check', p.checkMcp) : ''}</div>`;
      case 'key':
        return m.museOAuth ? '<p class="ops-flow-ok">‘이음 뮤즈 업무’ OAuth 연결됨 → 키 없이 진행하세요.</p>'
          : flowKey(k) + `<small>${h(GUIDE.setupFlow.secret)}</small>`;
      case 'message':
        return `<div class="ac-line">${flowCopy(k, '메시지 복사', 'ops-flow-' + k + '-msg', p.recommended, s.state === 'done' ? 'light' : 'primary')}</div>
          <small>${h(k === 'muse' ? GUIDE.setupFlow.secret : '메시지 하나에 시험 → 예약 → 매 실행 처리 → 금지 사항 → 결과 알림이 순서대로 들어 있습니다.')}</small>`;
      case 'test':
        if (k === 'duet') return `<div class="ac-line">${command('테스트', 'probe-tracking', '', s.state === 'done' ? 'flat' : 'primary', role)}</div>`;
        return `<div class="ac-line">${k === 'pickle' ? pickleLink('연결 시험', native[0])
          : k === 'muse' && m.museOAuth ? flowCopy(k, '시험 주소 복사', 'ops-flow-muse-test', native[0]) + '<small>헤더 X-Ieum-Poll: check</small>' : ''}${refresh}</div>
          ${k === 'pickle' ? keyFold('막힐 때만 · 전용 조회 키') : k === 'dots' ? keyFold('헤더를 붙일 수 있는 다른 앱 · 전용 조회 키') : ''}`;
      case 'schedule':
        return `<div class="ac-line">${k === 'pickle' ? pickleLink('예약 조회', native[1])
          : k === 'muse' && m.museOAuth ? flowCopy(k, '예약 주소 복사', 'ops-flow-muse-poll', native[1]) + '<small>헤더 X-Ieum-Poll: poll</small>' : ''}${help}</div>`;
      case 'confirm':
        return `<div class="ac-line">${command('자동 실행 테스트', 'probe-tracking', '', 'flat', role)}${refresh}</div>`;
      case 'routine':
        return `<div class="ac-line"><a class="inline-link" href="https://claude.ai/code/routines" target="_blank" rel="noopener noreferrer">Claude Code 루틴 열기 ↗</a>${flowCopy(k, '시험 문구 복사', 'ops-flow-duet-routine', p.routineCheck, s.state === 'done' ? 'light' : 'primary')}</div>
          <small>허용 도메인 예: ${h(location.host)}</small>`;
      case 'trigger':
        return `<div class="ac-line">${command(snapshot?.preferred?.duet?.connected ? '호출 연결 확인' : '호출 연결 창 열기', 'method', 'link', s.state === 'done' ? 'flat' : 'primary', role)}${help}</div>`;
      case 'work':
        return `<div class="ac-line">${flowCopy(k, '업무 처리 문구 복사', 'ops-flow-duet-work', p.routineWork, s.state === 'now' ? 'primary' : 'light')}</div>`;
    }
    return '';
  }
  function setupGuide(k) {
    const m = flowModel(k);
    if (!m) return '';
    const tone = { done: 'ac-good', bad: 'ac-bad', now: 'ac-current', wait: '' };
    const closed = (id) => typeof collapsedPanels !== 'undefined' && collapsedPanels.has(id);
    const steps = m.steps.map((s) => {
      const id = 'flow-' + k + '-' + s.id;
      const open = expandedPanels.has(id) || ((s.state === 'now' || s.state === 'bad') && !closed(id));
      return `<li class="ops-flow-step ${s.state}" data-step="${s.id}"><details data-panel="${id}" ${open ? 'open' : ''}>
        <summary>${stepMarker(s)}<b>${h(s.title)}</b><span class="ac-badge ${tone[s.state]}">${h(s.label)}</span></summary>
        <div class="ops-flow-body"><p>${h(s.do)}</p><p class="ops-flow-ex">${h(s.example)}</p>${flowExtras(k, s, m)}</div></details></li>`;
    }).join('');
    return `<section class="ops-flow" id="ops-flow-${k}" tabindex="-1" aria-labelledby="ops-flow-title-${k}">
      <div class="ac-between"><h3 id="ops-flow-title-${k}">설정 순서 · ${h(m.spec.way)}</h3>
        <span class="ac-badge ${m.complete ? 'ac-good' : ''}">${m.complete ? '완료' : m.done + ' / ' + m.steps.length + ' 완료'}</span></div>
      <p class="ops-flow-ready"><b>준비물</b> ${h(m.spec.ready)}</p>
      <ol class="ops-flow-steps" aria-label="${name(k)} 설정 순서">${steps}</ol>
      ${m.complete ? `<p class="ops-flow-done" role="status">완료 · 이음이 ${name(k)}의 ${k === 'duet' ? '실제 처리' : '정기 조회'}를 받고 있습니다.</p>` : ''}
      <details class="ops-flow-alt" data-panel="flow-alt-${k}" ${expandedPanels.has('flow-alt-' + k) ? 'open' : ''}><summary>안 될 때 · 대안</summary>
        <ul>${m.spec.alt.map((t) => `<li>${h(t)}</li>`).join('')}</ul></details>
    </section>`;
  }
  function dotsCloudCard() {
    const c = snapshot?.dots_cloud;
    if (!c) return '';
    const label = c.enabled ? (c.last_ok === false ? '최근 실행 실패' : '켜짐 · 5분') : '꺼짐';
    const tone = c.enabled ? (c.last_ok === false ? 'ac-bad' : 'ac-good') : '';
    const models = c.models.map((m) => `<option value="${h(m)}" ${m === c.model ? 'selected' : ''}>${h(m.split('/').pop())}</option>`).join('');
    return `<article class="ac-rest-role" id="ac-dots-cloud">
      <div class="ac-between"><h3>Cloudflare 클라우드 실행 · 선택</h3><span class="ac-badge ${tone}">${label}</span></div>
      <p>앱 대신 이음 서버가 5분마다 닷츠 대기 건을 확인하고, 있을 때만 Cloudflare Workers AI가 닷츠 역할 도구로 배정된 한 건을 처리해 이음에 제출합니다. 처리 AI는 ChatGPT가 아닌 아래 모델이며 하루 무료 사용량을 넘으면 Cloudflare 요금제에 따라 멈추거나 과금됩니다.</p>
      ${c.available ? '' : '<p class="ac-rest-late">Workers AI 연결이 없어 켤 수 없습니다.</p>'}
      <dl class="ac-log">
        <div><dt>최근 확인</dt><dd>${stamp(c.last_check)}</dd></div>
        <div><dt>최근 처리</dt><dd>${stamp(c.last_run)}</dd></div>
        <div><dt>처리 횟수</dt><dd>${c.runs}회</dd></div>
        <div><dt>최근 결과</dt><dd>${h(c.last_result || '—')}</dd></div>
      </dl>
      <div class="ac-line">
        <label>모델 <select id="ac-dots-cloud-model" ${c.enabled ? 'disabled' : ''}>${models}</select></label>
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
  function autorunRow(k) {
    const r = autorun?.roles?.[k];
    if (!r) return '';
    const mode = autorunModes[r.mode] || autorunModes.none;
    const log = r.log.slice(0, 20), recent = log[0];
    // 닷츠의 켜기·지금 실행은 언제나 클라우드 실행(Workers AI)이다. 앱이 조회 중이어도 스위치는 클라우드 켜짐 여부.
    // 예: '닷츠 · 앱 예약 조회 · 앱이 조회 중 · 클라우드 실행 꺼짐 · 최근 10:05'
    const cloudSwitch = k === 'dots' && r.mode !== 'cloud';
    const state = r.mode === 'app_poll' ? (!r.last_run ? '조회 기록 없음' : r.late ? '조회 지연' : '앱이 조회 중')
      : r.mode === 'events' ? '사용 중'
      : r.mode === 'none' ? ''
      : r.enabled ? '켜짐' : '꺼짐';
    const line = [name(k) + ' · ' + mode, state,
      cloudSwitch && (r.available || r.enabled) ? '클라우드 실행 ' + (r.enabled ? '켜짐' : '꺼짐') : '',
      r.last_run ? '최근 ' + stamp(r.last_run) + (recent?.detail ? ' ' + recent.detail : '') : '실행 기록 없음',
      r.next_run ? '다음 예상 ' + stamp(r.next_run) : ''].filter(Boolean).join(' · ');
    const what = cloudSwitch ? '클라우드 실행' : mode;
    const toggle = r.available || r.enabled
      ? `<label class="ops-switch"><input type="checkbox" role="switch" id="ac-autorun-${k}" data-ac="autorun" data-role="${k}" ${r.enabled ? 'checked' : ''} ${r.available ? '' : 'disabled'} aria-label="${name(k)} ${what} 켜기">${cloudSwitch ? '클라우드 실행 켜기' : '켜기'}</label>` : '';
    const now = cloudSwitch ? '클라우드로 지금 실행' : '지금 실행';
    const panel = 'ops-run-log-' + k;
    return `<li class="ops-run-row ${r.enabled ? 'on' : ''}" id="ac-autorun-row-${k}">
      <div class="ac-between"><span>${avatar(k)} <b>${h(line)}</b></span>
        <span class="ac-line">${toggle}${r.available ? command(now, 'autorun-now', 'refresh', 'light', `data-role="${k}" aria-label="${name(k)} ${now}"`) : ''}</span></div>
      ${r.note ? `<small>${h(r.note)}</small>` : ''}
      <details class="ops-run-log" data-panel="${panel}" ${expandedPanels.has(panel) ? 'open' : ''}><summary>최근 기록 ${log.length}건</summary>
        ${log.length ? `<ol>${log.map((e) => `<li><time>${stamp(e.at)}</time> <b>${h(autorunOutcome[e.outcome] || '기록')}</b>${e.detail ? ' · ' + h(e.detail) : ''}</li>`).join('')}</ol>` : '<p>아직 기록이 없습니다.</p>'}
      </details></li>`;
  }
  function autorunPanel() {
    if (!autorun) return `<div class="ops-autorun" id="ac-autorun"><p>서버 자동 실행 상태를 불러오지 못했습니다. 새로고침하세요.</p>${dotsCloudCard()}</div>`;
    return `<div class="ops-autorun" id="ac-autorun">
      <p>이음 서버가 5분마다 대신 확인합니다. 듀엣은 Claude 루틴을 호출하고, 닷츠는 Cloudflare 클라우드에서 처리합니다. ‘지금 실행’은 가능한 역할에만 보입니다.</p>
      <ul class="ops-run-list">${connectorOrder.map(autorunRow).join('')}</ul></div>`;
  }
  async function setAutorun(k, enabled, el) {
    try {
      await api('autorunset', { role: k, enabled });
      toast(name(k) + (k === 'dots' ? ' 클라우드 실행을 ' : ' 서버 자동 실행을 ') + (enabled ? '켰습니다. 다음 5분 확인부터 적용됩니다.' : '껐습니다.'));
    } catch (e) {
      if (el) el.checked = !enabled;
      toast(e?.message || '설정을 저장하지 못했습니다.');
    }
    await refresh();
  }
  async function runAutorun(k) {
    try {
      await api('autorunnow', { role: k });
      toast(name(k) + (k === 'dots' ? ' 클라우드 실행(Workers AI)을' : ' 실행을') + ' 요청했습니다. 결과는 최근 기록에 남습니다.');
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
  function askDevice(device, type) {
    const d = Array.isArray(devices) && devices.find((x) => x.device === device);
    if (!d || modal.open) return;
    deviceAsk = { device, type };
    const label = (d.host ? h(d.host) : '이름 없는 PC') + ' <small>(PC가 밝힌 이름 · 확인 안 됨)</small>';
    const roles = h(d.roles.map(name).join('·') || '모든 역할');
    dialog(type === 'disconnect' ? 'PC 연결 해제' : '목록에서 삭제', type === 'disconnect'
      ? `<p><b>${label}</b> · ${roles}</p><ul><li>PC가 다음 확인 때(1~5분) 키를 지우고 해당 역할을 끕니다.</li>
        <li>10분 안에 PC 응답이 없으면 서버가 해당 역할의 REST 조회 키를 폐기합니다.</li>
        <li>본인 확인(지문/PIN)이 필요합니다.</li><li>다시 쓰려면 PC에서 <code>ieum-connect setup</code></li></ul>
        <div class="actions">${action('취소', 'close', '', 'light')}${command('연결 해제', 'device-confirm', 'lock', 'primary', 'id="ac-device-confirm"')}</div>`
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
        await api('devicecommand', { device: ask.device, type: 'disconnect' });
        toast('연결 해제를 요청했습니다. 다음 확인 때 적용됩니다(1~5분).');
      }
    } catch (e) {
      toast(e?.message || '요청을 처리하지 못했습니다.');
    }
    await refresh();
  }
  // Load /api/autorun and /api/devices on every 협업 운영 tab: the '조치 필요' 띠와 활동·보고서의 서버 실행 기록이 함께 쓴다.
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
        log: (Array.isArray(x.log) ? x.log : []).filter((e) => e && Number.isFinite(e.at)).slice(0, 20)
          .map((e) => ({ at: e.at, outcome: String(e.outcome || ''), detail: typeof e.detail === 'string' ? e.detail.slice(0, 120) : '' })) };
    }
    return { roles };
  }
  function readDevices(r) {
    if (!Array.isArray(r?.devices)) return null;
    return r.devices.filter((d) => hex(d?.device) && Number.isFinite(d.last_seen)).map((d) => ({
      device: d.device.toLowerCase(), host: typeof d.host === 'string' ? d.host.slice(0, 64) : '',
      version: typeof d.version === 'string' ? d.version.slice(0, 32) : '',
      roles: (Array.isArray(d.roles) ? d.roles : []).filter((k) => connectorOrder.includes(k)),
      cli: Object.fromEntries(Object.entries(d.cli && typeof d.cli === 'object' ? d.cli : {})
        .filter(([k, v]) => connectorOrder.includes(k) && typeof v === 'string').map(([k, v]) => [k, v.slice(0, 16)])),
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
  // 협업 운영 > 연결·자동 실행: 비서별 자동 실행 방식. 기본은 PC 없이 동작하고 PC 연결 도구는 맨 뒤·기본 접힘.
  const wayOpen = (id, fallback) => (expandedPanels.has(id) ? true : typeof collapsedPanels !== 'undefined' && collapsedPanels.has(id) ? false : fallback);
  function appWays() {
    return `<ul class="ops-app-ways">${connectorOrder.map((k) => {
      const st = preferredStatus(k), c = cadence(k);
      const app = { pickle: '전용 브라우저 · REST 매일', duet: 'Claude 루틴 호출', muse: '뮤즈 앱 · REST 5분', dots: 'ChatGPT 예약 · 1시간 · 앱 연결 구독', gemini: 'Gemini 앱 연결 · 직접 요청', grok: 'Grok 앱 연결 · 직접 요청' }[k];
      return `<li id="ac-way-${k}"><span>${avatar(k)} <b>${name(k)}</b> <small>${h(app)}${c.via !== 'app' && c.via !== 'routine' ? ' · 지금은 ' + h(c.title) : ''}</small></span>
        <span class="ac-line"><span class="ac-badge ${st?.tone || ''}">${h(st?.label || '설정 전')}</span>${command('설정', 'tracking', '', 'flat', `data-role="${k}" aria-label="${name(k)} 앱 기본 방식 설정"`)}</span></li>`;
    }).join('')}</ul>`;
  }
  function waysPanel() {
    const way = (id, n, title, meta, badge, tone, body, open) =>
      `<details class="ops-way" data-way="${id}" data-panel="ops-way-${id}" id="ops-way-${id}" ${open ? 'open' : ''}>
        <summary><span><b>${n} ${title}</b><small>${meta}</small></span><span class="ac-badge ${tone}">${badge}</span></summary>${body}</details>`;
    const pcOpen = expandedPanels.has('ops-way-pc') || !!pairPeek || !!pairCode;
    return `<section class="ac-card ac-padding ops-ways" id="ops-ways" aria-labelledby="ops-ways-title">
      <h2 id="ops-ways-title">비서별 자동 실행 · 방식 선택</h2>
      <p class="ops-policy">기본은 PC 없이 동작합니다. PC 연결 도구는 편의를 위한 선택 사항입니다.</p>
      ${way('app', '①', '앱 기본 방식 · REST', '앱 연결·예약·브라우저로 조회 · 예: 피클 5분 · 닷츠 ChatGPT 예약 1시간', '추천 · PC 불필요', 'ac-good', appWays(), wayOpen('ops-way-app', true))}
      ${way('server', '②', '서버 자동 실행', '듀엣 루틴 · 닷츠 클라우드 · 이음 서버가 5분마다 확인', 'PC 불필요', '', autorunPanel(), wayOpen('ops-way-server', true))}
      ${way('pc', '③', 'PC 연결 도구', 'Windows PC 한 대로 여섯 비서의 연결·조회·실행 · PC가 켜져 있어야 함', '선택 · PC 필요', '', pcPanel(), pcOpen)}
    </section>`;
  }
  function restPanel() {
    const rows = restRoles.map(restRow).filter((r) => r && typeof r.url === 'string' && typeof r.prompt === 'string');
    if (!rows.length) return '';
    return `<section class="ac-card ac-padding ac-rest">
      <div class="ac-between">
        <div><h2>5분 REST 조회</h2><p>피클과 뮤즈가 처리할 요청이 있는지 먼저 확인합니다. 최근 정기 조회에 사용한 인증 방식과 해당 방식의 기록을 표시합니다.</p></div>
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
          <li><b>대체 수단</b> 기존 인증을 쓸 수 없을 때만 아래 전용 조회 키를 검토하세요. 키용 설정 문구에는 시험 성공 후 5분 예약 요청도 포함됩니다. 기존 예약과 겹치지 않게 확인하세요.</li>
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
    pickle: ['전용 브라우저', '연결 링크를 피클에서 열고 확인 번호를 대조해 승인하세요.', 'REST API 폴링 · 매일', '세부 설정의 ‘설정 순서’대로 메시지를 보내고 피클 앱 예약(매일)을 확인하세요.'],
    duet: ['Claude MCP · OAuth 2.1', 'Claude에 이음 커넥터를 추가하고 듀엣 권한을 승인하세요.', 'Claude Code API 트리거', '이음 커넥터를 쓰는 루틴의 Fire URL과 전용 토큰을 등록하세요.'],
    muse: ['MCP · OAuth 2.1', '뮤즈 업무 커넥터에서 시험용과 구분해 업무 권한을 승인하세요.', 'REST API 폴링 · 5분', '세부 설정의 ‘설정 순서’대로 조회 인증을 정하고 메시지를 보낸 뒤 뮤즈 앱 예약을 확인하세요.'],
    dots: ['앱 연결(/mcp)', '이음 앱 연결(/mcp)에서 닷츠 도구를 확인하세요.', 'ChatGPT 예약 · 1시간', '세부 설정의 ‘설정 순서’대로 메시지를 보내 ChatGPT 예약(1시간)을 만드세요. 키는 필요 없습니다. 5분 처리가 필요하면 Cloudflare 클라우드 실행(선택)을 켜세요.'],
    gemini: ['앱 연결(/mcp)', '웹 Gemini 설정 → 커넥터 → + 맞춤에 이음 주소(/mcp)를 넣고 OAuth로 승인한 뒤 역할로 제미나이를 고르세요. 클라이언트 ID는 비워 둡니다(자동 등록). 메뉴가 없으면 계정·지역 제한일 수 있으니 PC 연결 도구와 Antigravity CLI(agy)를 쓰세요.', 'Gemini 앱 연결 · 직접 요청', '세부 설정의 ‘설정 순서’대로 메시지를 보내세요. 키는 필요 없습니다. 예약 작업은 지원하는 요금제에서만 선택으로 씁니다.'],
    grok: ['앱 연결(/mcp)', 'Grok 커넥터(맞춤)에서 이음 앱 연결(/mcp)을 승인하고 역할로 그록을 고르세요.', 'Grok 앱 연결 · 직접 요청', '세부 설정의 ‘설정 순서’대로 메시지를 보내세요. 키는 필요 없습니다. 맞춤 커넥터는 유료 요금제에서만 추가할 수 있습니다.'],
  };
  function accessPath(k,a) {
    const oauth = k === 'muse' ? a.muse_oauth_work : a.oauth;
    if (k === 'dots' && (a.account_setup || a.account?.last_read || a.account?.last_submit))
      return ['계정 호출 확인', Math.max(a.account_setup || 0,a.account?.last_read || 0,a.account?.last_submit || 0), 'ac-good'];
    if (k === 'pickle' && a.connected) return ['브라우저 승인됨',a.last_seen,'ac-good'];
    if (a.app && !(k === 'muse' ? a.muse_oauth_work : a.oauth)?.authorized_at)
      return a.app.access_expired && !a.app.refresh_available
        ? ['재승인 필요',a.app.last_tool_call,'ac-bad']
        : [a.app.last_tool_call ? '앱 연결 호출 확인' : (a.app.app || '앱') + ' 승인됨 · 호출 대기',a.app.last_tool_call,'ac-good'];
    if (oauth?.authorized_at) return oauth.access_expired
      ? [oauth.refresh_available ? '연결 유지 · 자동 갱신' : '재승인 필요',oauth.last_tool_call,oauth.refresh_available ? 'ac-good' : 'ac-bad']
      : [oauth.last_tool_call ? '도구 호출 확인' : '승인됨 · 호출 대기',oauth.last_tool_call, 'ac-good'];
    // MCP 키: PC 연결 도구가 쓰거나(조회 중) 실제로 호출됐으면 ① 접속 완료로 본다. 예) 'PC 연결 도구 · MCP 키 사용'
    if (a.mcp_issued) {
      const pc = connectorActive(k) ? 'PC 연결 도구 · ' : '';
      if (a.mcp_seen) return [pc + 'MCP 키 사용',a.mcp_seen,'ac-good'];
      return pc ? [pc + 'MCP 키 보관 · 호출 대기',null,'ac-good'] : ['별도 MCP 키 발급',null,''];
    }
    if (a.connected) return ['브라우저만 승인',a.last_seen,''];
    return [k === 'dots' ? '앱 연결 전' : '승인 대기',null,''];
  }
  function retention(k,access,info) {
    const agent = state.agents?.find(a=>a.role===k) || snapshot?.agents?.find(a=>a.role===k);
    if (access) {
      const auth = k==='muse' ? agent?.muse_oauth_work : agent?.oauth;
      if (auth?.authorized_at) {
        if (!auth.refresh_available) return auth.access_expired ? '재인증 필요' : '자동 갱신 불가';
        return '해제 전까지 유지 · 앱에서 자동 갱신' +
          (auth.last_refresh ? ' · 최근 갱신 '+stamp(auth.last_refresh) : '');
      }
      if (k==='pickle' && agent?.connected) return '해제 전까지 유지 · 브라우저 데이터 보존 필요';
      if (k==='dots' && info?.tone==='ac-good') return '앱 연결(/mcp) 유지';
      return '';
    }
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
  function journal() {
    const stages = { accepted:'접수', working:'진행', submitted:'결과 제출', reported:'보고 저장',
      returned:'반려', closed:'완료', compiled:'취합', reviewed:'검토' };
    const sources = {...channel, owner:'관리자', system:'이음', auto:'자동 처리', manual:'직접 점검',
      scheduled:'서버 예약', webhook:'이벤트'};
    const entries = (snapshot.progress || []).filter(e=>['job','debate'].includes(e.scope) && Number.isSafeInteger(e.id));
    const open = expandedPanels.has('ops-journal');
    return `<details class="ac-card ac-padding ops-journal ops-fold" data-panel="ops-journal" ${open ? 'open' : ''}><summary><h2>실제 처리 기록</h2><small>${entries.length}건 · 펼쳐서 보기</small></summary>
      <p>업무와 토론에서 담당별로 각 단계를 처음 기록한 시각입니다. 최근 60건을 표시합니다.</p>
      ${entries.length ? `<ol>${entries.map(e=>{
        const stage = e.scope==='debate' && e.stage==='submitted' ? '발언·진행' :
          e.scope==='debate' && e.stage==='reviewed' ? '투표' : stages[e.stage] || '기타';
        return `<li><time>${stamp(e.at)}</time><b>${name(e.role) || '이음'}</b>
          <span>${e.scope==='debate'?'토론':'업무'} #${e.id} · ${h(stage)}</span>
          <small>${h(sources[e.via] || '기타')}</small></li>`;
      }).join('')}</ol>` : '<p>아직 기록된 처리 단계가 없습니다.</p>'}
    </details>`;
  }
  // ---- '조치 필요' 판정 하나로 카드 배지·카드 상태줄·띠·건수를 함께 만든다 ----
  // 예: 카드 ① '재승인 필요'(빨간 배지) → 띠에도 '듀엣 · 재승인 필요' 한 줄, 건수 1
  const issueRank = { approval: 1, access: 2, token: 2, renew: 3, reach: 3, tracking: 4, policy: 5, autorun: 6, cycle: 6, pc: 8, recovery: 9, delay: 10, secondary: 11, idle: 12 };
  function secondaryIssue(a) {
    if (!a.monitor?.external_confirmed) return '';
    if (healthOf(a)) {
      const key = healthState(a);
      return ['late', 'unmarked', 'partial', 'missing'].includes(key) ? key : '';
    }
    return late(a) ? 'late' : '';
  }
  function agentIssues({ k, a, connection, waiting, steps }) {
    const out = [];
    const add = (kind, title, note, op) => out.push({ k, kind, title, note, op });
    if (waiting) add('approval', '브라우저 승인 요청', '비서 화면의 6자리 확인 번호를 입력해 승인하세요.', 'access');
    for (const s of steps) if (s.state === 'bad') add(s.key, s.label, s.n + '단계 ' + s.title + ' · ' + s.hint, s.key);
    const token = connection?.muse_oauth_work || connection?.oauth;
    if (token?.access_expired && !token.refresh_available && steps[0]?.state !== 'bad')
      add('token', '접근 토큰 만료', '앱에서 다시 승인하세요.', 'access');
    const reach = typeof oauthReachWarning === 'function' ? oauthReachWarning(k) : '';
    if (reach) add('reach', reach, '외부 앱이 이 협업실의 OAuth 주소에 닿지 못합니다. 앱에 등록한 서버 주소와 협업실 주소를 대조하세요.', 'access');
    const duet = k === 'duet' ? snapshot?.preferred?.duet : null;
    if (duet && duet.enabled === false && (duet.connected || autorun?.roles?.duet?.enabled))
      add('policy', '자율 협업 꺼짐 · 듀엣 호출 멈춤', '듀엣 5분 점검 = 자율 협업 + 서버 자동 실행 둘 다 켬', 'settings');
    const run = autorun?.roles?.[k], last = run?.log?.[0];
    if (run?.enabled && last && ['error', 'timeout'].includes(last.outcome))
      add('autorun', '서버 자동 실행 ' + (autorunOutcome[last.outcome] || '오류'), stamp(last.at) + (last.detail ? ' · ' + last.detail : ''), 'way-server');
    const second = secondaryIssue(a);
    if (second) add('secondary', '보조 일정 · ' + healthLabels[second], tips[second], 'tracking');
    return out;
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
    model.issues = off ? [] : agentIssues(model);
    return model;
  }
  // 비서 항목은 카드와 같은 행(operationRows)에서 늘 만든다. 자동 실행 개요가 없으면 사이트 항목만 뺀다.
  // 예: 개요 조회 실패 · 뮤즈 ① 재승인 필요 → 카드 빨간 배지와 띠 '뮤즈 · 재승인 필요'가 함께 보임
  function issues() {
    const list = operationRows().filter((a) => labels.includes(a.role)).flatMap((a) => agentModel(a).issues);
    const site = (kind, title, note, op, extra = {}) => list.push({ k: '', kind, title, note, op, ...extra });
    if (snapshot?.cycle?.failed)
      site('cycle', '최근 서버 점검 실패', stamp(snapshot.cycle.at) + ' · 실패 ' + snapshot.cycle.failed + '건 · 활동·보고서 > 서버 실행 기록에서 원인 확인', 'activity', { panel: 'au-server-log' });
    // 꺼 둔 비서만 맡은 PC, 일시정지한 PC는 연락이 없어도 경고하지 않는다(PC 도구는 선택 사항).
    // 예) PTP-HYO가 닷츠만 맡았는데 닷츠를 끄고 PC 도구를 종료 → 경고 없음.
    const offRoles = state.role_off || [];
    list.push(...connectionLife(offRoles));
    for (const d of snapshot && Array.isArray(devices) ? devices : [])
      if (snapshot.now - d.last_seen >= 900 && !d.paused && (d.roles || []).some((r) => !offRoles.includes(r)))
        site('pc', (d.host || '이름 없는 PC') + ' · 연락 없음 15분+', '최근 확인 ' + stamp(d.last_seen) + ' · PC가 켜져 있고 PC 연결 도구가 실행 중인지 확인하세요. 이 PC를 더 쓰지 않으면 PC 목록에서 지우세요.', 'pc-open');
    if (snapshot?.recovery?.ok === false)
      site('recovery', '재점검 미완료', '활동·보고서에서 ‘지금 점검’을 다시 실행하세요.', 'activity');
    const blocked = (snapshot?.items || []).filter((i) => i.stalled || i.status === 'blocked').length;
    if (blocked) site('delay', '지연·진행 불가 ' + blocked + '건', '통합 업무 목록의 지연·중단 필터로 확인하세요.', 'activity', { filter: 'delay' });
    return list.map((x, i) => [x, i]).sort(([x, i], [y, j]) => (issueRank[x.kind] || 99) - (issueRank[y.kind] || 99) || i - j).map(([x]) => x);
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
      for (const [label, o] of [['앱 연결', c.app], ['Claude 연결', c.oauth], ['뮤즈 업무 연결', c.muse_oauth_work]]) {
        if (!o?.authorized_at) continue;
        const left = o.authorized_at + 90 * day - now, last = Math.max(o.last_tool_call || 0, o.last_refresh || 0, o.authorized_at);
        if (left > 0 && left < 7 * day)
          out.push({ k, kind: 'renew', title: label + ' ' + Math.ceil(left / day) + '일 뒤 만료',
            note: '앱 연결은 90일마다 다시 승인해야 합니다. ' + (o.app || '앱') + '에서 이음 연결을 다시 승인하면 기간이 새로 시작됩니다.', op: 'access' });
        else if (left > 0 && now - last >= 21 * day)
          out.push({ k, kind: 'idle', title: label + ' ' + Math.floor((now - last) / day) + '일 미사용',
            note: '30일 동안 쓰지 않으면 자동으로 끊깁니다. 계속 쓰려면 앱에서 한 번 호출하고, 안 쓰면 보안에서 끊으세요.', op: 'security' });
      }
    }
    return out;
  }
  const issueId = (x) => (x.k || 'site') + ':' + x.kind;
  function issueFix(x) {
    const who = x.k ? ` data-role="${x.k}"` : '';
    const label = `aria-label="${h((name(x.k) || '이음') + ' · ' + x.title)} 고치기"`;
    if (x.op === 'settings') return action('운영 설정 열기', 'opssettings', '', 'flat', label);
    if (x.op === 'access' || x.op === 'tracking') return command('고치기', x.op, '', 'flat', label + who);
    if (x.op === 'way-server') return command('고치기', 'way', '', 'flat', label + ' data-way="server"');
    if (x.op === 'pc-open') return command('고치기', 'pc-open', '', 'flat', label);
    if (x.op === 'security') return `<button type="button" class="flat" data-sec="open" ${label}>보안 열기</button>`;
    return command('고치기', 'go-activity', '', 'flat', label + (x.filter ? ` data-filter="${x.filter}"` : '') + (x.panel ? ` data-panel-open="${x.panel}"` : ''));
  }
  // 연결 탭 맨 위 '조치 필요 N건' 띠(옛 오류 점검 탭 대체). 0건이면 한 줄만.
  function issueBand() {
    if (!operationRows().some((a) => labels.includes(a.role))) return '';
    const list = issues();
    // 개요가 없으면 연결 목록만으로 판정했다고 밝힌다. 예: '연결 기록 기준 · 실행 기록 확인 중'
    const basis = snapshot ? stamp(snapshot.now) + ' 기준' : '연결 기록 기준 · 실행 기록 ' + (issue ? '확인 못 함' : '확인 중');
    if (!list.length)
      return `<section class="ops-issues ok" id="ops-issues" aria-label="조치 필요" data-count="0"><p><b>이상 없음</b> · ${basis}</p></section>`;
    const open = expandedPanels.has('ops-issues') || !collapsedPanels.has('ops-issues');
    return `<details class="ops-issues ac-card" id="ops-issues" data-panel="ops-issues" data-count="${list.length}" tabindex="-1" ${open ? 'open' : ''}>
      <summary><b>조치 필요 ${list.length}건</b><small>${basis} · 이음 기록으로 판정 · 외부 앱 내부 오류는 해당 앱에서 확인</small></summary>
      <ul>${list.map((x) => `<li data-issue="${issueId(x)}"><div><b>${h((name(x.k) || '이음') + ' · ' + x.title)}</b><small>${h(x.note)}</small></div>${issueFix(x)}</li>`).join('')}</ul>
    </details>`;
  }
  // 연결 목록(state.agents)만 바뀌었을 때 띠·요약·비서 카드만 다시 그린다. 세부 패널과 입력 중인 칸은 그대로 둔다.
  // 예: 세부 설정을 연 채 피클 승인 요청 도착 → 띠 '피클 · 브라우저 승인 요청', 카드 상태줄도 같은 문구
  function repaintStatus() {
    if (!live() || !isOwner() || mode !== 'operations' || operationSection() !== 'connect') return;
    const focus = document.activeElement;
    const keep = (el) => el && el.contains?.(focus);
    const grid = $('#ac-agents');
    if (!grid) return draw();
    const band = $('#ops-issues'), next = issueBand();
    if (!keep(band)) {
      if (band) band.outerHTML = next;
      else if (next) grid.insertAdjacentHTML?.('beforebegin', next);
    }
    const built = operationRows().filter((a) => labels.includes(a.role)).map(agentCard);
    for (const c of built) {
      const card = $('#ac-agent-' + c.k);
      if (card && !keep(card)) card.outerHTML = c.html;
      const steps = $('#ac-detail-' + c.k + ' .ops-steps');
      if (steps && !keep(steps)) steps.outerHTML = stepList(c.k, c.steps, true);
    }
    const summary = $('#ac-agents .ops-summary');
    if (summary && !keep(summary)) summary.outerHTML = opsSummary(built);
  }
  // 연결 현황과 세부 설정이 같은 세 단계로 읽히도록 한다: ① 이음 연결 → ② 자동 실행 → ③ 실제 처리.
  function lastWork(k) {
    return (snapshot?.progress || []).filter((e) => e.role === k).reduce((m, e) => Math.max(m, e.at || 0), 0) || null;
  }
  // ② 자동 실행 단계의 배지·안내는 실제로 돌고 있는 방식(cadence)의 기록에서 계산한다.
  // 예: 닷츠 클라우드 실행 → '클라우드 확인 10:05' · 닷츠 PC 도구 → 'PC 조회 중' · 닷츠 ChatGPT 예약 → 'REST 조회 확인'
  function trackingOf(k, app) {
    const c = cadence(k);
    if (c.via === 'cloud') {
      const d = snapshot?.dots_cloud, r = autorun?.roles?.dots;
      const checked = d?.last_check || (r?.mode === 'cloud' ? r.last_run : null);
      const status = d?.last_ok === false
        ? { label: '클라우드 실행 실패', tone: 'ac-bad', note: d.last_result || '' }
        : checked ? { label: '클라우드 확인 ' + stamp(checked), tone: 'ac-good', note: d?.last_run ? '최근 처리 ' + stamp(d.last_run) : '처리할 대기 건 없음' }
          : { label: '켜짐 · 첫 확인 대기', tone: '', note: '5분 안에 첫 확인이 기록됩니다.' };
      return { ...status, hint: '서버 자동 실행 > 닷츠에서 클라우드 실행 기록을 확인하세요. 실패하면 모델과 Workers AI 사용량을 확인하세요.' };
    }
    if (c.via === 'pc') {
      const [label, tone] = connectorState(k), seen = pcDevice(k)?.last_seen || keyRow(k)?.last_poll;
      return { label: 'PC ' + label, tone, note: seen ? '최근 보고 ' + stamp(seen) : '',
        hint: 'PC 트레이 상태와 로그를 확인하세요. PC가 꺼지면 조회도 멈춥니다. 앱 기본 방식은 PC 없이 동작합니다.' };
    }
    return { ...(app || {}), hint: routes[k][3] };
  }
  function stepsOf(k, access, app) {
    const done = (t) => t === 'ac-good';
    const tracking = trackingOf(k, app);
    const last = lastWork(k);
    const work = last
      ? { label: '최근 처리 ' + stamp(last), tone: snapshot?.now - last < 86400 * 3 ? 'ac-good' : '' }
      : { label: done(access.tone) && done(tracking?.tone) ? '첫 처리 대기' : '앞 단계 완료 후', tone: '' };
    return [
      { key: 'access', n: 1, title: '이음 연결', method: routes[k][0], hint: routes[k][1], ...access,
        note: [retention(k, true, access), access.note].filter(Boolean).join(' · ') },
      { key: 'tracking', n: 2, title: '자동 실행', method: cadence(k).title, hint: tracking.hint, label: tracking?.label || '확인 중', tone: tracking?.tone || '',
        note: [retention(k, false, tracking), tracking?.note].filter(Boolean).join(' · ') },
      { key: 'work', n: 3, title: '실제 처리', method: '업무·토론을 받아 제출', hint: '배정된 업무나 토론 차례가 생기면 자동으로 처리되는지 확인합니다.', ...work },
    ].map((s) => ({ ...s, state: s.tone === 'ac-good' ? 'done' : s.tone === 'ac-bad' ? 'bad' : 'todo' }));
  }
  // 승인 뒤 하루 안에 아직 첫 호출이 없는 앱 연결: 앱에서 보낼 첫 문장을 안내한다. 예: Grok → 그록
  function freshApps(list) {
    const now = snapshot?.now || Math.floor(Date.now() / 1000);
    const fresh = list.map((x) => ({ k: x.k, app: panel(x.k)?.app }))
      .filter((x) => x.app?.authorized_at && !x.app.last_tool_call && now - x.app.authorized_at < 86400);
    if (!fresh.length) return '';
    return `<p class="ops-fresh" role="status"><b>새 앱 연결</b> ${fresh.map((x) => `<span>${avatar(x.k)}${h(x.app.app || '앱')} → ${name(x.k)} ${command('연결 시험', 'probe-access', '', 'flat', `data-role="${x.k}" aria-label="${name(x.k)} 연결 시험"`)}</span>`).join('')}
      <small>앱에서 “이음 업무 확인해줘”라고 보내면 ① 이음 연결이 ‘호출 확인’으로 바뀝니다. 모르는 연결이면 보안 → 연결 한눈에 보기에서 끊으세요.</small></p>`;
  }
  function opsSummary(list) {
    const used = list.filter((x) => !x.off);
    const ready = used.filter((x) => !x.next).length;
    const todo = used.filter((x) => x.next);
    return `<section class="ops-summary ac-card" aria-label="연결 준비 현황">
      <div><b>연결 준비 ${ready} / ${used.length}</b>${used.length < list.length ? ` <small class="ops-off-count">꺼 둔 비서 ${list.length - used.length}명</small>` : ''}
        <p>비서마다 ① 이음 연결 → ② 자동 실행 → ③ 실제 처리 순서로 확인합니다. 대기 수에는 지목 댓글과 자료 확인 요청도 포함됩니다.</p></div>
      <ul>${list.map((x) => `<li class="${x.off ? 'off' : x.next ? (x.next.state === 'bad' ? 'bad' : 'todo') : 'done'}">${avatar(x.k)}<span><b>${name(x.k)}</b>
        <small>${x.off ? '꺼짐 · 배정·자동 실행 멈춤' : x.next ? x.next.n + '단계 ' + x.next.title + ' · ' + h(x.next.label) : x.steps[2].state === 'done' ? '정상 작동' : '첫 처리 대기'}</small></span>
        ${x.next ? command('설정', x.next.key, '', 'flat', `data-role="${x.k}" aria-label="${name(x.k)} ${x.next.title} 설정"`) : ''}</li>`).join('')}</ul>
      ${todo.length ? '' : '<p class="ops-summary-ok">모든 비서의 연결과 자동 실행이 확인됐습니다.</p>'}
      ${freshApps(list)}
    </section>`;
  }
  function nextStep(steps) {
    return steps.find((s) => s.state === 'bad') || steps.slice(0, 2).find((s) => s.state !== 'done') || null;
  }
  function stepMarker(s) {
    return `<span class="ops-step-mark ${s.state}" aria-hidden="true">${s.state === 'done' ? '✓' : s.state === 'bad' ? '!' : s.n}</span>`;
  }
  function stepList(k, steps, compact = false, flagged = []) {
    return `<ol class="ops-steps${compact ? ' compact' : ''}" aria-label="${name(k)} 연결 단계">${steps.map((s) => `<li class="ops-step ${s.state}"${!compact && s.state === 'bad' && flagged.some((x) => x.kind === s.key) ? ` data-issue="${k}:${s.key}"` : ''}>
      ${stepMarker(s)}<div class="ops-step-body">
        <div class="ops-step-top"><b>${s.title}</b><span class="ac-badge ${s.tone}">${h(s.label)}</span></div>
        <small>${h(s.method)}${s.note && !compact ? ' · ' + h(s.note) : ''}</small>
        ${compact ? '' : `<div class="ops-step-actions">${s.key === 'work'
          ? `<a class="inline-link" href="#operations-activity">처리 기록</a>`
          : command('설정', s.key, '', 'flat', `data-role="${k}" aria-label="${name(k)} ${s.title} 설정"`) +
            command('테스트', s.key === 'access' ? 'probe-access' : 'probe-tracking', '', 'flat', `data-role="${k}" aria-label="${name(k)} ${s.title} 테스트"`)}</div>`}
      </div></li>`).join('')}</ol>`;
  }
  // 비서 카드 한 장. 띠와 같은 판정(agentModel)을 쓴다. 연결 목록만 바뀌면 repaintStatus가 이 카드만 다시 그린다.
  function agentCard(a) {
      const k = a.role, known = a.instruction;
      const model = agentModel(a), { connection, waiting, steps, next, off } = model;
      // 켜기·끄기 스위치(피클 제외). 끄면 배정·토론 후보에서 빠지고 자동 실행과 이음 접근이 멈춘다.
      const toggle = (state.role_switchable || ['duet', 'muse', 'dots', 'gemini', 'grok']).includes(k) && isOwner()
        ? `<label class="role-switch" title="${off ? '켜면 바로 다시 씁니다' : '끄면 배정·자동 실행·이음 접근이 멈춥니다'}"><input type="checkbox" role="switch" data-roleswitch="${k}" ${off ? '' : 'checked'} aria-label="${name(k)} 사용"><i aria-hidden="true"></i><span>${off ? '꺼짐' : '사용 중'}</span></label>`
        : k === 'pickle' ? '<span class="role-switch fixed" title="피클은 협업 중심이라 끌 수 없습니다">항상 사용</span>' : '';
      if (off) return { k, next: null, steps, off, html: `<article class="ops-agent ac-card is-off" id="ac-agent-${k}" tabindex="-1">
        <div class="ops-agent-head">${avatar(k)}<h3>${name(k)}</h3>${toggle}</div>
        <div class="ops-next off"><p><b>꺼 둔 비서입니다</b><br><small>진행 중이던 업무·토론에서 빠져 다음 차례로 넘어갔고, 새 업무·토론 후보에서도 빠집니다. 자동 실행도 멈췄습니다. ${name(k)}가 이음에 들어와도 업무를 받지 못합니다. 연결 정보는 그대로라 켜면 바로 이어서 씁니다.</small></p></div>
      </article>` };
      const target = 'op-instruction-' + k;
      const detail = expanded.has(k);
      // 단계 배지(빨간 배지)로 보이지 않는 조치 필요 항목은 상태줄에 한 줄씩. 띠와 같은 판정(agentIssues)이다.
      // 승인 요청은 아래 고정 문구로, access·tracking은 단계 배지로 이미 보인다.
      const notes = model.issues.filter((x) => !['approval', 'access', 'tracking'].includes(x.kind));
      const html = `<article class="ops-agent ac-card" id="ac-agent-${k}" tabindex="-1">
        <div class="ops-agent-head">${avatar(k)}<h3>${name(k)}</h3>
          ${state.skills?.[k] ? `<a class="inline-link" href="#operations-skills">지침 v${h(state.skills[k].version)}</a>` : ''}${toggle}</div>
        ${stepList(k, steps, false, model.issues)}
        <div class="ops-next ${next ? (next.state === 'bad' ? 'bad' : 'todo') : 'done'}">${next
          ? `<p><b>다음 할 일 · ${next.n}단계 ${next.title}</b><br><small>${h(next.hint)}</small></p>` + command(next.n + '단계 설정하기', next.key, '', 'primary', `data-role="${k}"`)
          : `<p><b>${steps[2].state === 'done' ? '정상 작동 중' : '연결 완료 · 첫 처리 대기'}</b><br><small>${steps[2].state === 'done' ? '업무와 토론을 자동으로 받아 처리하고 있습니다.' : '업무나 토론을 배정하면 자동으로 처리합니다.'}</small></p>`}</div>
        <div class="ops-agent-status">
          ${k==='pickle' && state.pickle_reports?.length ? '<small>최종 보고 대기 '+state.pickle_reports.length+'건 · 6분 이상 '+state.pickle_reports.filter(r=>r.late).length+'건</small>' : ''}
          ${waiting ? `<small class="ac-gap" data-issue="${k}:approval">브라우저 승인 요청 · 비서 화면의 6자리 번호 입력</small>` : !hasPath(connection) ? `<small>${h(connectionWarning(connection))}</small>` : ''}
          ${notes.map((x) => `<small class="ac-gap" data-issue="${issueId(x)}">${h(x.title)}</small>`).join('')}
        </div>
        <a class="ops-log-link" href="#operations-activity" title="활동·보고서 보기">${liveHub.signals?.(k) || ''}</a>
        <div class="ac-line ops-agent-actions">
          ${command(detail ? '세부 설정 닫기' : '세부 설정·기록', 'toggle', 'link', detail ? 'primary' : 'light',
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
        ? '<span>' + frequency(a.monitor.interval_minutes) + ' · 앱 예약 직접 확인함 · 다음 목표 ' + stamp(next) + '</span>'
        : '<span>' + (a.monitor.interval_minutes ? frequency(a.monitor.interval_minutes) + ' · 앱 예약 미확인' : '목표 미설정') + '</span>';
      return `<section id="ac-detail-${k}" class="ac-card ac-padding ops-detail" ${expanded.has(k) ? '' : 'hidden'}
        aria-labelledby="ops-detail-title-${k}">
        <div class="ac-between"><h2 id="ops-detail-title-${k}">${avatar(k)} ${name(k)} 세부 설정·기록</h2>
          ${command('닫기', 'toggle', '', 'flat', `data-role="${k}" aria-controls="ac-detail-${k}"`)}
        </div>
        ${stepList(k, summary.find((x) => x.k === k)?.steps || [], true)}
        ${setupGuide(k)}
        <p class="ops-muted">${typeof GUIDE !== 'undefined' && GUIDE.setupFlow ? h(GUIDE.setupFlow.intro) + ' ' : ''}아래 ① 이음 연결과 ② 자동 실행은 다른 방식·해제·실행 기록용입니다. ③ 실제 처리는 활동·보고서에서 확인합니다.</p>
        <div class="ops-detail-grid">${operationConnection(k)}<section class="ops-method" tabindex="-1" id="ops-tracking-${k}" aria-label="실행 연결 및 기록"><h3><span class="ops-step-num">2</span>자동 실행 · 방식 선택</h3><p>방식 하나를 골라 설정하세요. 여러 방식을 켜도 같은 건은 한 번만 처리됩니다.</p>
          ${methodChooser(k, roleMode)}</section></div>
        <details class="ops-fallback" data-panel="ops-fallback-${k}" ${expandedPanels.has('ops-fallback-' + k) || late(a) ? 'open' : ''}>
          <summary><b>정기 통합 조회 · 보조 일정</b> ${secondary}</summary>
          <div class="ac-detail">${settings(a)}${history(a)}</div>
          ${info ? correction(info, k, healthState(a), !!drafts.get(k)) : ''}
        </details>
        <p class="ops-muted ops-security-link"><button type="button" class="flat" data-sec="open">${icon('lock')}전체 연결·모두 끊기 → 보안</button></p>
      </section>`;
    }).join('');
    return `<section id="ac-agents" aria-label="비서별 연결과 실행">
      ${opsSummary(summary)}
      <div class="ops-agent-grid">${cards}</div>${details}
    </section>${waysPanel()}`;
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
  function queue() {
    return `<section class="ac-card" id="ac-queue" tabindex="-1">
      <div class="ac-between ac-padding">
       <div><h2>통합 업무 목록</h2>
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
          ${plan ? `<div class="ac-line"><button type="button" class="primary" data-action="plan-assign" data-plan="${h(plan.id)}">배정 요청 #${h(plan.id)} 역할 배분해 등록</button><span>${h(choice.next)}</span></div>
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
    // 협업 운영: 연결·자동 실행 = '조치 필요' 띠 + 카드 · 활동·보고서 = 통합 업무 목록 + 실제 처리 기록(접힘)
    if (mode === 'operations') return `<div id="automation" class="ac-stack ops-automation" ${isOwner() && operationSection() === 'skills' ? 'hidden' : ''}>
      ${issue ? `<div class="ac-warning" role="alert">${h(issue)}</div>` : ''}
      ${!isOwner() ? rolePage() : operationSection() === 'connect' ? issueBand() + operationsContent() :
        !snapshot ? (issue ? '' : '<p role="status">기록 확인 중</p>') :
          operationSection() === 'activity' ? queue() + journal() : ''}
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
  function draw() {
    if (!live()) return;
    const root = $('#automation');
    if (root) root.outerHTML = page();
    else render();
    for (const k of expanded) {
      const el = $('#ac-detail-' + k);
      if (el) el.hidden = false;
      $('#automation [data-value="toggle"][data-role="' + k + '"]')?.setAttribute('aria-expanded', 'true');
    }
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
    draw();
    jump('queue');
  }
  function input(el) {
    const key = el.dataset?.ac;
    if (!key || !live() || busy) return;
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
    if (key === 'autorun' && isOwner() && connectorOrder.includes(el.dataset?.role)) {
      setAutorun(el.dataset.role, !!el.checked, el);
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
  function idle() {
    return (
      live() &&
      isOwner() &&
      !(typeof ownerAway === 'function' && ownerAway()) &&
      !busy &&
      !modal.open &&
      !document.hidden &&
      !drafts.size &&
      (!expanded.size || (mode === 'operations' && operationSection() !== 'connect')) &&
      !$('#automation [data-ac]:focus') &&
      !window.getSelection?.()?.toString()
    );
  }
  function poll() {
    clearTimeout(timerId);
    if (live() && isOwner() && !document.hidden && !reading)
      timerId = setTimeout(() => (idle() ? refresh(true) : poll()), backoff[failures]);
  }
  async function enter() {
    ensure();
    if (isOwner()) {
      if (!document.hidden) await refresh();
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
      if (!live() || token !== generation || (quiet && !idle())) return;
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
      if (extras) {
        const [run, pcs] = await extras;
        if (!live() || token !== generation) return;
        autorun = readAutorun(run);
        devices = readDevices(pcs);
        if (typeof autonomy !== 'undefined') autonomy.redraw?.();
      }
      if (state?.agents)
        state.agents = state.agents.map((a) => ({ ...a, monitor: panel(a.role)?.monitor || a.monitor }));
      draw();

    } catch (e) {
      if (!live() || token !== generation || (quiet && !idle())) return;
      failures = Math.min(failures + 1, backoff.length - 1);
      issue =
        '최신 기록을 가져오지 못했습니다. ' +
        (snapshot ? '마지막 조회 결과를 표시합니다. ' : '') +
        '화면을 열어 두면 ' +
        backoff[failures] / 1000 +
        '초 후 다시 확인합니다. 입력 중에는 잠시 멈춥니다.';
      draw();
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
  async function peekPair() {
    const field = $('#ac-pair-code');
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
      };
      // Default: every requested role except 피클; no MCP key until the owner ticks it.
      pairPick = new Set(roles.filter((k) => k !== 'pickle'));
      pairMcp = false;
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
    const request = pairPeek;
    const picked = request.roles.filter((k) => {
      const tick = $('#ac-pair-role-' + k);
      return typeof tick?.checked === 'boolean' ? tick.checked : pairPick.has(k);
    });
    if (!picked.length) return toast('연결할 역할을 하나 이상 체크하세요. 예: 닷츠');
    try {
      const r = await api('pairconnect', { code: request.code, roles: picked, mcp });
      const roles = (Array.isArray(r?.roles) ? r.roles : request.roles).filter((k) => labels.includes(k));
      toast(roles.map(name).join('·') + ' PC 연결을 승인했습니다.' + (r?.mcp ? ' MCP 키도 새로 발급했습니다.' : '') + ' PC 화면에서 완료를 확인하세요.');
      pairPeek = null;
      pairCode = '';
      pairMcp = false;
      pairPick = new Set();
    } catch (e) {
      pairPeek = null;
      toast(e?.message || '연결을 승인하지 못했습니다.');
    }
    await refresh();
    draw();
  }
  function askRest(k, revoke) {
    const row = keyRow(k);
    if (!row || (revoke && !row.revision) || modal.open) return;
    const actionName = revoke ? '해제' : row.revision ? '교체' : '발급';
    const explanation = revoke
      ? '이 키로는 더 이상 조회할 수 없습니다. 이 키의 조회 기록이 삭제됩니다. 기존 인증은 유지됩니다. 앱의 반복 실행은 해당 앱에서 따로 중지하세요.'
      : (row.revision ? '기존 REST 키는 즉시 무효화되며 해당 키의 조회 기록만 초기화됩니다. ' : '') +
        '새 키는 이 비서의 대기 요청만 확인할 수 있습니다. 키를 받으면 해당 앱의 보안 인증 설정에만 저장하세요.';
    restPending = { action: revoke ? 'revoke' : 'issue', role: k, revision: row.revision };
    dialog(
      name(k) + ' REST 조회 키 ' + actionName,
      `<p>${explanation}</p><p>브라우저·MCP·OAuth 연결과 업무 기록은 유지됩니다.</p>
      ${revoke ? '' : '<p class="ops-muted">확인을 누르면 지문/PIN 본인 확인 창이 열릴 수 있습니다(5분 안에 확인했다면 생략). 키는 발급 직후 한 번만 보여 줍니다.</p>'}
      <div class="actions">${action('취소', 'close', '', 'light')}${command(actionName + ' 확인', 'rest-confirm', 'lock', 'primary', `data-role="${k}" id="ac-rest-confirm"`)}</div>`,
    );
  }
  function clearRestKey() {
    const keyField = modal.querySelector?.('[data-rest-key]');
    if (keyField) {
      keyField.value = '';
      modal.close();
    }
  }
  function showRestKey(k, key) {
    dialog(
      name(k) + ' REST 조회 키',
      `<p>지금 한 번만 확인할 수 있습니다. ${name(k)}의 보안 입력란에만 복사하세요. 주소나 채팅에 넣지 마세요.</p>
      <ul class="ops-key-where"><li>넣을 곳 · ${keyWhere[k] || '앱의 보안 설정'}</li>
        <li>헤더 한 곳에만 · Authorization: Bearer [키] 또는 X-Ieum-Key: [키]</li>
        <li>복사하면 60초 뒤 클립보드에서 지웁니다 · 다음 단계: ${keyNext[k] || '설정 순서의 ‘메시지 복사’'}</li></ul>
      <label>조회 전용 키<input type="password" id="bridge-key" data-rest-key class="secret-field" readonly autocomplete="off"></label>
      <div class="actions">${action('보기', 'showkey', '', 'light')}${action('키 복사', 'copykey', 'copy', 'primary')}${action('닫기', 'close', '', 'light')}</div>`,
    );
    // Never put the token in snapshot, reusable HTML, URLs or request prompts.
    $('#bridge-key').value = key;
  }
  async function confirmRest(k) {
    if (!restPending || k !== restPending.role || !modal.open || !$('#ac-rest-confirm')) return;
    const body = restPending;
    restPending = null;
    modal.close();
    const token = ++generation;
    reading = false;
    clearTimeout(timerId);
    const container = $('#automation');
    busy = container.inert = true;
    try {
      const result = await api('rest', body);
      if (!live() || token !== generation) return;
      if (!result?.ok || (body.action === 'issue' && !result.token)) throw Error();
      if (body.action === 'issue') {
        if (!modal.open) showRestKey(k, result.token);
        else toast('키를 발급했습니다. 확인하지 못했다면 새로고침 후 키를 교체하세요.');
      } else toast(name(k) + ' REST 조회 키를 해제했습니다.');
    } catch {
      if (live() && token === generation) {
        issue = 'REST 키 변경을 확인하지 못했습니다. 새로고침한 뒤 발급 상태를 확인하세요.';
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
  let probe;
  // 제미나이·그록: 이음이 보낼 시험 신호가 없다. PC 연결 도구(5분)나 앱 예약 작업(매일)의 조회를 기다린다.
  const pollOnly=['gemini','grok'];
  function probeView(p) {
    const {k,route,result:r}=p, access=route==='access', rest=restRoles.includes(k)||pollOnly.includes(k);
    const root=$('#route-probe');
    if(!root || !r)return;
    // Title, status and hints name the cadence actually in use (cadence()): 닷츠 ChatGPT 예약 1시간 · PC 도구 · 클라우드 5분.
    const cad=cadence(k), minutes=!access&&rest?cad.minutes||5:5, gap=every(minutes);
    const cloudAt=!access&&cad.via==='cloud'?Math.max(autorun?.roles?.dots?.last_run||0,snapshot?.dots_cloud?.last_check||0):0;
    const started=p.start, test=r.test, at=Math.max(r.at||0,cloudAt), fresh=at>started, expires=started+minutes*60+60;
    const timed=r.now>=expires, title=access?routes[k][0]:rest?cad.title:routes[k][2];
    const every15=minutes>=60?60:15;
    const who=name(k), ga=((who.charCodeAt(who.length-1)-0xac00)%28?'이':'가'), subj=who+ga;
    const when=t=>t ? stamp(t)+':'+String(t%60).padStart(2,'0'):'기록 없음';
    const span=s=>{s=Math.max(0,Math.round(s/60));return s>=60?Math.floor(s/60)+'시간'+(s%60?' '+s%60+'분':''):s+'분';};
    const btn=(label,value,style='light')=>command(label,value,'',style,`data-role="${k}"`);
    // state: setup(설정 필요) · ready(시험 가능) · wait(기다리는 중) · ok(확인됨) · bad(시간 초과·실패)
    let state, head, sub, lead, steps=[], tips=[], extra='', watch=false, bar=null, until=expires;
    if(access||rest){
      watch=r.ready&&!fresh&&!timed;
      const cloudFail=!access&&cad.via==='cloud'&&fresh&&snapshot?.dots_cloud?.last_ok===false;
      state=!r.ready?'setup':cloudFail?'bad':fresh?'ok':timed?'bad':'wait';
      const last=access?r.at:at;
      lead=access?subj+' 이음 연결로 실제로 들어오는지 확인합니다.':subj+' '+(gap==='하루'?'매일':gap+'마다')+' 이음에 스스로 확인하러 오는지 봅니다.';
      const label=access?'새 접근 대기':'다음 '+gap+' 조회 대기';
      head={setup:'먼저 연결 설정이 필요합니다',ok:'됐습니다',bad:cloudFail?'클라우드 실행이 실패했습니다':'시간 안에 오지 않았습니다',wait:'기다리는 중'}[state];
      sub=state==='ok'?when(last)+'에 '+subj+' '+(access?'접근했습니다.':'이음에 왔습니다.'):
        cloudFail?String(snapshot.dots_cloud.last_result||'').replace(/^실패 · /,''):state==='wait'?label+' · '+stamp(expires)+'까지':state==='bad'?label+' · '+stamp(expires)+'에 끝남':'카드의 ‘설정 순서’에서 ① 이음 연결부터 진행하세요.';
      if(state==='wait')bar=[r.now-started,expires-started];
      if(state!=='setup')steps=[
        ['시험 시작',started,'done'],
        [subj+' '+(access?'접근':'확인하러 옴'),fresh?last:null,fresh?'done':state==='bad'?'fail':'now'],
        ['이음에 기록됨',fresh?last:null,fresh?'done':'wait'],
      ];
      if(state==='wait'&&!access){
        tips.push(cad.via==='pc'?'빨리 확인하려면 PC 트레이 아이콘에서 ‘지금 확인’을 누르세요.':
          cad.via==='cloud'?'빨리 확인하려면 서버 자동 실행에서 ‘지금 실행’을 누르세요.':
          '빨리 확인하려면 '+cad.where.replace(/ 기록$/,'')+'을 지금 한 번 실행하세요.');
        tips.push('주소를 직접 열어 본 시험은 세지 않고, 예약으로 온 요청만 셉니다.');
      }
      if(state==='ok'&&!access)tips.push('실제로 일을 처리했는지는 '+cad.where+'에서 확인하세요.');
      if(state==='ok'&&access)tips.push('연결만 확인한 것입니다. 자동 실행은 ‘자동 실행 테스트’로 따로 확인하세요.');
      if(cloudFail)tips.push(snapshot.dots_cloud.paused_until?'무료 사용량은 매일 한국 시간 오전 9시에 다시 채워집니다. 그때까지 5분 반복은 쉬고, 그 뒤 자동으로 다시 시도합니다.':'서버 자동 실행의 최근 기록에서 실패 이유를 확인하세요.');
      else if(state==='bad')tips.push(...(access?['앱에 아래 문구를 다시 보내 보세요.','앱에서 이음 연결이 해제되지 않았는지 확인하세요.']:
        [cad.where.replace(/ 기록$/,'')+'이 켜져 있는지 확인하세요. (주기 '+gap+')','최근 실행에 로그인·인증 오류가 없는지 확인하세요.','조회 키를 쓴다면 만료되지 않았는지 확인하세요.']));
      if(access&&r.ready&&!fresh){
        const prompt=k==='pickle'?'승인된 전용 브라우저에서 '+location.origin+'/agent 를 열어 피클 역할만 확인해 줘. 업무를 선택하거나 제출하지 마.':
          k==='dots'?'이음 앱 연결(/mcp)에서 ieum_setup({role:"dots"})만 호출해 줘. 업무 조회나 제출은 하지 마.':
          ({muse:'이음 뮤즈 업무',duet:'이음 듀엣'}[k]||'이음')+' 연결에서 ieum_status만 한 번 호출해 '+who+'('+k+') 역할을 확인해 줘. 업무 조회나 제출은 하지 마.';
        extra=`<div class="pr-send"><p><b>${h(who)}에게 보낼 문구</b>${r.renew?' · 다음 호출 때 연결 승인을 새로 받아야 합니다.':''}</p>
          <div class="prose" id="probe-text">${h(prompt)}</div>${action('문구 복사','clip','copy','primary','data-target="probe-text"')}</div>`;
      }
    }else{
      const running=test&&test.until_at>r.now;
      const failed=test?.status==='failed' && test.outcome!=='invalid_response';
      watch=running&&!test.seen&&!failed;
      if(test?.until_at)until=test.until_at;
      state=!r.ready?'setup':test?.seen?'ok':failed?'bad':running?'wait':test?'bad':'ready';
      lead='이음이 시험 신호를 1건 보내고, '+subj+' 받아서 이음에 확인하러 오는지 봅니다.';
      const label=test?.status==='matched'?'HTTP 200 · 동일 시험 요청 조회 확인':test?.seen?'시험 요청 조회 확인':failed?'전달 실패':test?.status==='accepted'?'앱 접수 확인 · 조회 미확인':
        test?.outcome==='invalid_response'?'HTTP 200 · 접수 미확인':running?'전달 확인 중':test?'시험 종료 · 조회 미확인':r.ready?'시험 가능':'설정 확인 필요';
      head={setup:'먼저 설정이 필요합니다',ready:'시험할 준비가 됐습니다',wait:'확인하는 중',ok:'됐습니다',bad:failed?'전달하지 못했습니다':'시간 안에 확인되지 않았습니다'}[state];
      sub=state==='setup'?(r.enabled?(k==='dots'?'앱 연결(/mcp)의 업무 알림 구독을 확인하세요.':'Claude Code 루틴의 호출 주소 연결을 확인하세요.'):'협업 운영 → 운영 설정에서 ‘자율 협업 사용’을 켜세요.'):
        state==='ok'?when(test.seen)+'에 '+subj+' 이음에 왔습니다. ('+label+')':label;
      if(state==='wait')bar=[r.now-test.started,test.until_at-test.started];
      if(test)steps=[
        ['시험 신호 보냄',test.started,'done'],
        [who+' 앱이 받음',null,['accepted','matched'].includes(test.status)||test.seen?'done':failed?'fail':running?'now':'fail'],
        ['이음에 확인하러 옴',test.seen||null,test.seen?'done':running&&!failed?'wait':'fail'],
      ];
      if(state==='wait')tips.push('같은 시험을 다시 보내지 않습니다. 앱이 받은 것과 이음에 온 것을 나눠 보여 줍니다.');
      if(state==='ready'||state==='bad')extra=`<div class="pr-send"><p>시험 신호 1건을 보냅니다.</p><ul class="pr-tips">
          <li>앱의 사용량이 조금 쓰일 수 있습니다.</li><li>업무함에는 나타나지 않고, 결과 제출도 막혀 있습니다.</li><li>대기 중인 요청이 있으면 시험을 미룹니다.</li></ul>
          ${btn(state==='bad'?'다시 시험하기':'시험 신호 보내기','probe-send','primary')}</div>`;
      if(state==='bad'&&!failed)tips.push(cad.where+'에서 최근 실행이 있었는지 확인하세요.');
    }
    const icon={setup:'!',ready:'▶',wait:'⏳',ok:'✓',bad:'✕'}[state];
    const pct=bar?Math.min(100,Math.max(2,Math.round(bar[0]/Math.max(1,bar[1])*100))):0;
    const stepHtml=steps.length?`<ol class="pr-steps">${steps.map(([t,ts,st],i)=>`<li class="pr-${st}"><span class="pr-no" aria-hidden="true">${st==='done'?'✓':st==='fail'?'✕':i+1}</span><span>${h(t)}</span><time>${ts?h(when(ts)):st==='now'?'기다리는 중…':st==='fail'?'확인 안 됨':'—'}</time></li>`).join('')}</ol>`:'';
    root.innerHTML=`<p class="pr-lead">${h(lead)}</p>
      <div class="pr-status pr-${state}" role="status"><span class="pr-icon" aria-hidden="true">${icon}</span><div><b>${h(head)}</b><small>${h(sub)}</small></div></div>
      ${bar?`<progress class="pr-bar" aria-label="기다린 시간" max="100" value="${pct}">${pct}%</progress><small class="pr-elapsed">${span(bar[0])} 지남 · 최대 ${span(bar[1])}</small>`:''}
      ${stepHtml}
      <dl class="pr-facts"><div><dt>방식</dt><dd><strong>${h(title)}</strong></dd></div>${access||rest?`<div><dt>마지막 기록</dt><dd>${h(when(access?r.at:at))}</dd></div>`:''}</dl>
      ${tips.length?`<ul class="pr-tips">${tips.map(t=>`<li>${h(t)}</li>`).join('')}</ul>`:''}
      ${extra}
      <div class="pr-foot"><small>${watch?every15+'초마다 자동 확인 중 · '+stamp(until)+'까지':'확인 시각 '+stamp(r.now)} · 한국 시간</small>${btn('지금 다시 확인','probe-read')}</div>`;
    if(watch)p.timer=setTimeout(()=>readProbe(p),every15*1000);
  }
  async function readProbe(p,send=false){
    if(!p||probe!==p||!modal.open||p.loading||!live()||!$('#route-probe'))return;
    clearTimeout(p.timer);
    p.loading=true;
    if(send)$('#route-probe').textContent='시험 신호를 보내는 중입니다.';
    try{
      const r=await api('automation',{action:'route_probe',role:p.k,route:p.route,send});
      if(probe!==p||!modal.open||!r||!live())return;
      p.start??=r.now;
      p.result=r;
      probeView(p);
    }catch(e){
      if(probe===p&&modal.open&&$('#route-probe'))$('#route-probe').innerHTML='<p role="alert">'+h(e.message)+'</p>'+command('기록 다시 확인','probe-read');
    }finally{p.loading=false;}
  }
  async function click(btn) {
    if (!live() || busy) return;
    const { value: op, role: k, id, type: source } = btn.dataset;
    if (op === 'refresh') return refresh();
    if (isOwner() && op==='probe-read') return readProbe(probe);
    if (isOwner() && op==='probe-send' && probe && probe.k===k && probe.route==='tracking') return readProbe(probe,true);
    if (isOwner() && labels.includes(k) && ['probe-access','probe-tracking'].includes(op)) {
      const route=op.slice(6);
      clearTimeout(probe?.timer);
      probe={k,route};
      dialog(name(k)+(route==='access'?' · 이음 연결 테스트':' · 자동 실행 테스트'),'<section id="route-probe">최신 기록을 확인하고 있습니다.</section>');
      return readProbe(probe);
    }
    if (op === 'check' || op === 'save' || op === 'confirm') return submit(op, k);
    if (!snapshot && !['access','tracking','toggle','pair-peek','pair-approve','pair-cancel','device-confirm'].includes(op)) return;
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
      return askDevice(btn.dataset.device, source);
    if (op === 'device-confirm') return confirmDevice();
    if (op === 'pc-open') {
      expandedPanels.add('ops-way-pc');
      if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete('ops-way-pc');
      draw();
      const panel = $('#ops-pc');
      panel?.focus?.({ preventScroll: true });
      panel?.scrollIntoView?.({ block: 'start' });
      return;
    }
    if (op === 'way' && ['app', 'server', 'pc'].includes(btn.dataset.way)) {
      const id = 'ops-way-' + btn.dataset.way;
      expandedPanels.add(id);
      if (typeof collapsedPanels !== 'undefined') collapsedPanels.delete(id);
      draw();
      const panel = $('#' + id);
      panel?.focus?.({ preventScroll: true });
      panel?.scrollIntoView?.({ block: 'start' });
      return;
    }
    // '조치 필요' 띠 → 활동·보고서 탭(필터·기록 펼침). 예: 지연·진행 불가 → 통합 업무 목록 '지연·중단'
    if (op === 'go-activity') {
      if (Object.hasOwn(filters(), btn.dataset.filter || '')) {
        category = btn.dataset.filter;
        limit = 12;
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
    if (['access','tracking','flow'].includes(op) && mode === 'operations') {
      openRole(k);
      // ② 자동 실행 설정은 ‘설정 순서’ 한 곳에서 이어서 한다. 예: 닷츠 2단계 설정하기 → 설정 순서 4단계(지금 할 일) 펼침
      const panel = op === 'access' ? $('#ops-connection-' + k) : $('#ops-flow-' + k) || $('#ops-tracking-' + k);
      panel?.focus?.({preventScroll:true});
      panel?.scrollIntoView?.({block:'start'});
      return;
    }
    if (op === 'toggle') {
      const el = $('#ac-detail-' + k);
      if (mode === 'operations') {
        const wasOpen = expanded.has(k);
        expanded.clear();
        if (!wasOpen) expanded.add(k);
        draw();
        if (wasOpen) $('#ac-agent-' + k + ' [data-value="toggle"]')?.focus({ preventScroll: true });
        else $('#ac-detail-' + k)?.scrollIntoView({ block: 'nearest' });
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
  // 서버 자동 실행 기록(autorun_log): 활동·보고서 > 서버 실행 기록이 서버 점검(cycle)과 시간순으로 합친다.
  // 예: { at, role: 'duet', outcome: 'error', detail: 'HTTP 401' }
  function autorunLog() {
    return connectorOrder.flatMap((k) => (autorun?.roles?.[k]?.log || []).map((e) => ({ ...e, role: k })));
  }
  return { page, enter, reset, input, refresh, click, openRole, repaintStatus, accessHelp: k => routes[k][1], setupFlow: flowModel,
    redraw: draw, autorunLog, issues };
})();
