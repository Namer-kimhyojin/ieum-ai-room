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
  const channel = { browser: '브라우저', mcp: 'MCP', account: '계정 MCP', oauth: 'OAuth' };
  const checks = { integrated: '통합', job: '업무', debate: '토론' };
  const filters = {
    all: '전체',
    action: '처리할 일',
    report: '피클 보고',
    follow: '확인·후속',
    delay: '지연·중단',
    done: '종료',
  };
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
      if (!d.enabled) return { label: '등록됨 · 자동 점검 꺼짐' };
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
      if (!active && d.bridge_active > 0) return {label:'외부 MCP 구독만 활성',note:'계정 MCP 구독 대기'};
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
    const cards = ['pickle', 'duet', 'muse', 'dots'].map((k) => {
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
  const restRoles = ['pickle', 'muse'];
  let restOpen = false, restPending;
  const restRow = (k) => restRoles.includes(k) && Array.isArray(snapshot?.rest)
    && snapshot.rest.find((r) => r?.role === k);
  function restStatus(row) {
    // Compare polls first. A more recent connection test does not prove the
    // schedule is running and must not replace a prior run or reset a delay.
    const native = row.native;
    const useNative = native && (native.last_poll
      ? native.last_poll >= (row.last_poll || 0)
      : !row.last_poll && native.last_test && native.last_test >= (row.last_test || 0));
    const recent = useNative ? native : row;
    const source = useNative ? '기존 인증' : row.revision ? '조회 키' : '';
    const status = (text, tone) => [text + (source ? ' · ' + source : ''), tone, recent];
    if (!source) return status(native ? '첫 시험 대기' : '키 미발급', '');
    if (!recent.last_poll) return status(recent.last_test ? '시험 확인 · 첫 조회 대기' : '첫 조회 대기', 'ac-current');
    if (snapshot.now - recent.last_poll > 360) return status('조회 지연', 'ac-bad');
    return status('조회 기록 있음', 'ac-good');
  }
  function restCard(row, embedded = false) {
    const k = row.role, label = name(k), attrs = `data-role="${k}"`;
    const [text, tone, recent] = restStatus(row);
    const delta = recent.previous_poll && recent.last_poll >= recent.previous_poll ? recent.last_poll - recent.previous_poll : null;
    const gap = delta == null ? '두 번 조회 후 표시' : [
      delta >= 60 && Math.floor(delta / 60) + '분',
      (delta % 60 !== 0 || !delta) && (delta % 60) + '초',
    ].filter(Boolean).join(' ');
    const copy = (caption, key, style = 'light') => action(caption, 'clip', 'copy', style,
      `aria-label="${label} ${caption}" data-target="ac-rest-${k}-${key}"`);
    return `<article class="ac-rest-role" id="ac-rest-card-${k}" tabindex="-1">
      <div class="ac-between"><h3>${embedded ? '5분 REST 실행' : avatar(k) + ' ' + label}</h3>${embedded ? '' : `<span class="ac-badge ${tone}">${text}</span>`}</div>
      <p>${k === 'pickle' ? '처리할 일이 있으면 승인된 전용 브라우저로 이어갑니다.' : '처리할 일이 있으면 업무용 OAuth로 이어갑니다. 배정된 내용을 이음에 자동 게시합니다.'}</p>
      <dl class="ac-log">
        <div><dt>최근 정기 조회</dt><dd>${stamp(recent.last_poll)}</dd></div>
        <div><dt>직전 정기 조회</dt><dd>${stamp(recent.previous_poll)}</dd></div>
        <div><dt>두 조회 사이</dt><dd>${gap}</dd></div>
        <div><dt>최근 연결 시험</dt><dd>${stamp(recent.last_test)}</dd></div>
        <div><dt>정기 조회 횟수</dt><dd>${Number.isInteger(recent.polls) ? recent.polls + '회' : '—'}</dd></div>
        <div><dt>최근 업무·토론 차례</dt><dd>${recent.last_poll && Number.isInteger(recent.last_ready) ? recent.last_ready + '건' : '—'}</dd></div>
      </dl>
      ${tone === 'ac-bad' ? '<p class="ac-rest-late">최근 조회 후 6분이 지났습니다. 앱의 예약 주기와 실행 기록을 확인하세요.</p>' : ''}
      ${row.native && row.revision && (row.native.last_poll || row.native.last_test) ? `<p>기존 인증 · 최근 조회 ${stamp(row.native.last_poll)} · 시험 ${stamp(row.native.last_test)}<br>조회 키 · 최근 조회 ${stamp(row.last_poll)} · 시험 ${stamp(row.last_test)}</p>` : ''}
      <details class="ac-rest-key" ${row.revision ? 'open' : ''}>
      <summary>대체 수단 · 전용 조회 키</summary>
      <p>기존 인증으로 조회할 수 없고 앱이 보안 헤더를 지원할 때만 사용하세요. 키는 보안 설정에만 저장하세요.</p>
      <div class="ac-line">
        ${command(row.revision ? '조회 키 교체' : '조회 키 발급', 'rest-issue', 'lock', row.revision ? 'light' : 'primary', attrs)}
        ${embedded ? '' : copy('설정 문구 복사', 'prompt', row.revision ? 'primary' : 'light')}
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
    pickle: ['전용 브라우저', '연결 링크를 피클에서 열고 확인 번호를 대조해 승인하세요.', 'REST API 폴링 · 5분', '피클의 전용 브라우저 인증으로 5분마다 조회하도록 설정하세요.'],
    duet: ['Claude MCP · OAuth 2.1', 'Claude에 이음 커넥터를 추가하고 듀엣 권한을 승인하세요.', 'Claude Code API 트리거', '이음 커넥터를 쓰는 루틴의 Fire URL과 전용 토큰을 등록하세요.'],
    muse: ['MCP · OAuth 2.1', '뮤즈 업무 커넥터에서 시험용과 구분해 업무 권한을 승인하세요.', 'REST API 폴링 · 5분', '업무용 OAuth로 5분마다 조회하도록 뮤즈 앱에서 설정하세요.'],
    dots: ['ChatGPT 계정 MCP', '같은 계정의 이음 플러그인에서 닷츠 도구를 확인하세요.', 'MCP Events 구독', '지원되는 계정에서 ieum.attention 이벤트를 한 번 구독하세요.'],
  };
  function accessPath(k,a) {
    const oauth = k === 'muse' ? a.muse_oauth_work : a.oauth;
    if (k === 'dots' && (a.account_setup || a.account?.last_read || a.account?.last_submit))
      return ['계정 호출 확인', Math.max(a.account_setup || 0,a.account?.last_read || 0,a.account?.last_submit || 0), 'ac-good'];
    if (k === 'pickle' && a.connected) return ['브라우저 승인됨',a.last_seen,'ac-good'];
    if (oauth?.authorized_at) return oauth.access_expired
      ? [oauth.refresh_available ? '토큰 갱신 대기' : '재승인 필요',oauth.last_tool_call,oauth.refresh_available ? '' : 'ac-bad']
      : [oauth.last_tool_call ? '도구 호출 확인' : '승인됨 · 호출 대기',oauth.last_tool_call, 'ac-good'];
    if (a.mcp_issued) return [a.mcp_seen ? '별도 MCP 키 사용' : '별도 MCP 키 발급',a.mcp_seen,''];
    if (a.connected) return ['브라우저만 승인',a.last_seen,''];
    return [k === 'dots' ? '계정 호출 기록 없음' : '승인 대기',null,''];
  }
  function retention(k,access,info) {
    const agent = state.agents?.find(a=>a.role===k) || snapshot?.agents?.find(a=>a.role===k);
    if (access) {
      const auth = k==='muse' ? agent?.muse_oauth_work : agent?.oauth;
      if (auth?.authorized_at) {
        if (!auth.refresh_available) return auth.access_expired ? '재인증 필요' : '자동 갱신 불가';
        return (auth.access_expired ? '다음 호출에서 갱신 대기' : '앱에서 자동 갱신 가능') +
          (auth.last_refresh ? ' · 최근 갱신 '+stamp(auth.last_refresh) : '');
      }
      if (k==='pickle' && agent?.connected) return '해제 전까지 유지 · 브라우저 데이터 보존 필요';
      if (k==='dots' && info?.tone==='ac-good') return 'ChatGPT 계정 연결 유지';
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
  function routeButton(k,which,info) {
    const access = which === 'access';
    const [method,step] = routes[k].slice(access ? 0 : 2);
    const title = access ? '이음 연결' : '자동 실행';
    const keep = retention(k,access,info);
    return command(`<span class="ops-path-title">${title}<span>설정</span></span>
      <strong>${method}</strong><span class="ac-badge ${info?.tone || ''}">${h(info?.label || '확인 중')}</span>
      <small>${h(keep && info?.tone==='ac-good' ? keep : step)}</small>${keep && info?.tone!=='ac-good' ? `<small>${h(keep)}</small>` : ''}${info?.note ? `<small class="ops-last">${h(info.note)}</small>` : ''}`,which,'','ops-path',
      `data-role="${k}" aria-controls="ac-detail-${k}" aria-label="${name(k)} ${title} 설정 · ${method} · ${h(info?.label || '확인 중')}"`);
  }
  function journal() {
    const stages = { accepted:'접수', working:'진행', submitted:'결과 제출', reported:'보고 저장',
      returned:'반려', closed:'완료', compiled:'취합', reviewed:'검토' };
    const sources = {...channel, owner:'관리자', system:'이음', auto:'자동 처리', manual:'직접 점검',
      scheduled:'서버 예약', webhook:'이벤트'};
    const entries = (snapshot.progress || []).filter(e=>['job','debate'].includes(e.scope) && Number.isSafeInteger(e.id));
    return `<section class="ac-card ac-padding ops-journal"><h2>실제 처리 기록</h2>
      <p>업무와 토론에서 담당별로 각 단계를 처음 기록한 시각입니다. 최근 60건을 표시합니다.</p>
      ${entries.length ? `<ol>${entries.map(e=>{
        const stage = e.scope==='debate' && e.stage==='submitted' ? '발언·진행' :
          e.scope==='debate' && e.stage==='reviewed' ? '투표' : stages[e.stage] || '기타';
        return `<li><time>${stamp(e.at)}</time><b>${name(e.role) || '이음'}</b>
          <span>${e.scope==='debate'?'토론':'업무'} #${e.id} · ${h(stage)}</span>
          <small>${h(sources[e.via] || '기타')}</small></li>`;
      }).join('')}</ol>` : '<p>아직 기록된 처리 단계가 없습니다.</p>'}
    </section>`;
  }
  function diagnostics() {
    const issues = [], setup = [], past = [];
    const dots = snapshot.preferred?.dots;
    const reasons = dots?.attempts?.filter(a=>a.channel==='account' && Number.isInteger(a.code));
    function add(group,k,title,note) {
      group.push(`<li><div><b>${name(k) || '이음'} · ${h(title)}</b><p>${h(note)}</p></div>
        <a class="inline-link" href="#operations-${k}">${labels.includes(k) ? '설정·기록' : '확인하기'}</a></li>`);
    }
    for (const a of snapshot.agents) {
      const k = a.role, status = preferredStatus(k);
      const oauth = a.oauth || a.muse_oauth_work;
      if (oauth?.access_expired)
        add(oauth.refresh_available ? setup : issues,k,oauth.refresh_available ? '다음 호출에서 갱신 대기' : 'OAuth 재인증 필요',connectionWarning(a));
      else if (!hasPath(a)) add(setup,k,'이음 연결 확인 대기',routes[k][1]);
      if (status?.tone === 'ac-bad') add(issues,k,status.label,
        k === 'dots' ? '닷츠 설정에서 최근 구독 요청과 해제 사유를 확인하세요.' : (status.note || '') + ' · 앱의 예약과 인증을 확인하세요.');
      else if (status && status.tone !== 'ac-good') add(setup,k,status.label,routes[k][3]);
      if (a.monitor.external_confirmed && healthOf(a)) {
        const key = healthState(a);
        if (['late','unmarked','partial','missing'].includes(key))
          add(issues,k,'보조 일정 · '+healthLabels[key],tips[key]);
      }
    }
    for (const [k,c] of [['duet',snapshot.preferred?.duet],['dots',snapshot.preferred?.dots?.account]]) {
      if (c?.failed) add(past,k,'전달 실패 기록 '+c.failed+'건',
        '최근 전달 시도 '+stamp(c.last_attempt)+' · 접수 건수와 실제 처리 기록을 대조하세요.');
    }
    if (snapshot.cycle?.failed) add(issues,'report','최근 서버 점검 실패',stamp(snapshot.cycle.at)+' · 운영 설정과 최근 처리를 확인하세요.');
    if (snapshot.recovery?.ok === false) add(issues,'activity','재점검 미완료','활동 내역에서 누락·전달 점검을 확인하세요.');
    const blocked = snapshot.items.filter(i=>i.stalled || i.status==='blocked').length;
    if (blocked) add(issues,'activity','지연·진행 불가 '+blocked+'건','통합 업무 목록에서 지연·중단 필터를 사용하세요.');
    const section = (label,rows,empty) => `<section class="ac-card ac-padding ops-diagnostics"><h2>${label} · ${rows.length}</h2>
      ${rows.length ? `<ul>${rows.join('')}</ul>` : `<p>${empty}</p>`}</section>`;
    return `<p>한국 시간 ${stamp(snapshot.now)} 기준입니다. 이음이 받은 요청과 저장된 기록으로 점검합니다. 외부 앱 내부 오류는 해당 앱에서 확인하세요.</p>
      ${section('조치 필요',issues,'최근 기록에 감지된 오류가 없습니다.')}
      ${section('설정·확인 대기',setup,'추가 설정 대기 항목이 없습니다.')}
      ${reasons?.length ? `<section class="ac-card ac-padding ops-diagnostics"><h2>닷츠 구독 진단</h2>${liveHub.dotsAttempts(reasons)}</section>` : ''}
      ${section('전달 실패 이력',past,'저장된 전달 실패 기록이 없습니다.')}`;
  }
  function updatePaths() {
    if (!isOwner() || !live()) return;
    for (const a of state.agents) {
      if (!labels.includes(a.role)) continue;
      const b = $('#ac-agent-' + a.role + ' [data-value="access"]');
      const [label,at,tone] = accessPath(a.role,a);
      if (b && b !== document.activeElement) b.outerHTML = routeButton(a.role,'access',{label,tone,note:at ? '최근 사용 '+stamp(at):''});
    }
  }
  function operationsContent() {
    const rows = snapshot?.agents || (state.agents || []).filter((a) => labels.includes(a.role)).map((a) => ({
      ...a,
      monitor: a.monitor || { interval_minutes: 0, external_confirmed: false },
      instruction: a.monitor?.external_confirmed && a.monitor.prompt
        ? { kind: 'scheduled', text: a.monitor.prompt, label: '정기 통합 조회' }
        : { kind: 'setup', text: PROMPTS[a.role]?.recommended, label: '권장 방식 설정' },
    }));
    if (!rows.length) {
      if (!issue) return '<p role="status">비서별 연결과 실행 기록을 불러오는 중입니다.</p>';
      return labels.map((k) => `<details class="ac-card ac-padding"><summary>${name(k)} 업무 연결</summary>${operationConnection(k)}</details>`).join('');
    }
    const cards = rows.map((a) => {
      const k = a.role, known = a.instruction, info = preferredStatus(k);
      const connection = state.agents?.find((item) => item.role === k) || a;
      const warning = connectionWarning(connection), waiting = connection.pair?.mark;
      const [label,at,tone] = accessPath(k,connection);
      const accessSummary = {label, tone, note:at ? '최근 사용 ' + stamp(at) : ''};
      const target = 'op-instruction-' + k;
      const detail = expanded.has(k);
      return `<article class="ops-agent ac-card" id="ac-agent-${k}" tabindex="-1">
        <div class="ops-agent-head">${avatar(k)}<h3>${name(k)}</h3>
          ${state.skills?.[k] ? `<a class="inline-link" href="#operations-skills">지침 v${h(state.skills[k].version)}</a>` : ''}</div>
        ${routeButton(k,'access',accessSummary)}
        ${routeButton(k,'tracking',info)}
        <div class="ops-tests">
          ${command('연결 테스트','probe-access','','light',`data-role="${k}" aria-label="${name(k)} 이음 연결 테스트"`)}
          ${command('자동 실행 테스트','probe-tracking','','light',`data-role="${k}" aria-label="${name(k)} 자동 실행 테스트"`)}
        </div>
        <div class="ops-agent-status">
          ${k==='pickle' && state.pickle_reports?.length ? '<small>최종 보고 대기 '+state.pickle_reports.length+'건 · 6분 이상 '+state.pickle_reports.filter(r=>r.late).length+'건</small>' : ''}
          ${waiting ? '<small class="ac-gap">브라우저 승인 요청</small>' : warning ? `<small class="ac-gap">${h(warning)}</small>` : ''}
          ${a.monitor.external_confirmed && late(a) ? '<small class="ac-gap">보조 통합 조회 지연</small>' : ''}
        </div>
        <a class="ops-log-link" href="#operations-activity" title="활동 내역 보기">${liveHub.signals?.(k) || ''}</a>
        <div class="ac-line ops-agent-actions">
          ${command(detail ? '설정·기록 닫기' : '설정·기록', 'toggle', 'link', detail ? 'primary' : 'light',
            `data-role="${k}" aria-controls="ac-detail-${k}" aria-expanded="${detail}"`)}
          ${known?.text ? action(known.kind === 'setup' ? '설정 문구 복사' : '반복 지침 복사', 'clip', 'copy', 'flat',
            `data-target="${target}" title="${h(known.label || '')}" id="ac-copy-${k}"`) : ''}
        </div>
        ${known?.text ? `<div class="ac-command" id="${target}" hidden>${h(known.text)}</div>` : ''}
      </article>`;
    }).join('');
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
        <div class="ac-between"><h2 id="ops-detail-title-${k}">${avatar(k)} ${name(k)} 설정·기록</h2>
          ${command('닫기', 'toggle', '', 'flat', `data-role="${k}" aria-controls="ac-detail-${k}"`)}
        </div>
        <div class="ops-detail-grid">${operationConnection(k)}<section class="ops-method" tabindex="-1" id="ops-tracking-${k}" aria-label="실행 연결 및 기록"><h3>자동 실행 · ${routes[k][2]}</h3><p>${routes[k][3]}</p>
          <p>${k === 'duet' ? '새 요청을 이음이 루틴으로 보냅니다. OAuth와 별도로 트리거를 등록하세요.' :
            k === 'dots' ? '계정 MCP와 별도로 ieum.attention 구독이 필요합니다.' :
            '앱에서 5분마다 이음에 요청 유무를 확인합니다. 기존 인증을 사용할 수 있으면 조회 키를 발급하지 마세요.'}</p>${roleMode}</section></div>
        <details class="ops-fallback" data-panel="ops-fallback-${k}" ${expandedPanels.has('ops-fallback-' + k) || late(a) ? 'open' : ''}>
          <summary><b>정기 통합 조회 · 보조 일정</b> ${secondary}</summary>
          <div class="ac-detail">${settings(a)}${history(a)}</div>
          ${info ? correction(info, k, healthState(a), !!drafts.get(k)) : ''}
        </details>
      </section>`;
    }).join('');
    return `<section id="ac-agents" aria-label="비서별 연결과 실행">
      <p class="ops-band">비서별로 이음 연결과 자동 실행을 선택해 설정하세요. 대기 수에는 지목 댓글과 자료 확인 요청도 포함됩니다.</p>
      <div class="ops-agent-grid">${cards}</div>${details}
    </section>`;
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
    return command(
      `<span class="ac-work">
        <small>${h(identifier)} · ${h(kind[i.kind])}${i.automatic ? ' · 자동 협업' : ''}</small>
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
      ${Object.entries(filters)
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

    return `<section class="ac-card ac-padding ac-stack">
       <h2>${avatar(role)} ${name(role)} 통합 조회</h2>
       ${pending && !snapshot ? '<div class="ac-helper">업무 #'+h(pending.id)+' 최종 보고 대기 · 통합 조회로 현재 차례를 확인하세요.</div>' : ''}
       <p>업무와 토론에서 내 차례를 확인합니다. 조회 시각과 대기 건수를 기록하며, 처리 결과는 각 항목에서 따로 제출합니다.</p>
       <div class="ac-between">
        <label class="ac-check"><input id="ac-scheduled" type="checkbox" data-ac="scheduled" ${scheduled ? 'checked' : ''}>현재 앱의 예약으로 실행 중입니다.</label>
        ${command('통합 조회', 'check', 'refresh', 'primary')}</div>
       ${
         snapshot
           ? `<div class="ac-helper" role="status">
          <b>${stamp(snapshot.now)} · ${Number.isInteger(snapshot.ready) ? '자동 협업 대기 ' + snapshot.ready + '건 · ' : ''}${receipt ? '예약 실행 표시' : '일반 조회'}</b>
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
    if (mode === 'operations') return `<div id="automation" class="ac-stack ops-automation" ${isOwner() && ['skills','report'].includes(operationSection()) ? 'hidden' : ''}>
      ${issue ? `<div class="ac-warning" role="alert">${h(issue)}</div>` : ''}
      ${!isOwner() ? rolePage() : operationSection() === 'connect' ? operationsContent() :
        !snapshot ? (issue ? '' : '<p role="status">기록 확인 중</p>') :
          operationSection() === 'errors' ? diagnostics() : operationSection() === 'activity' ? journal() + queue() : ''}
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
        poll();
      }
    }
  }
  function askRest(k, revoke) {
    const row = restRow(k);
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
  function probeView(p) {
    const {k,route,result:r}=p, access=route==='access', rest=restRoles.includes(k);
    const root=$('#route-probe');
    if(!root || !r)return;
    const started=p.start, test=r.test, fresh=r.at>started, expires=started+360;
    const timed=r.now>=expires, title=routes[k][access?0:2];
    const when=t=>t ? stamp(t)+':'+String(t%60).padStart(2,'0'):'기록 없음';
    const btn=(label,value)=>command(label,value,'','light',`data-role="${k}"`);
    let label='',detail='',more='',tone='',watch=false;
    if(access||rest){
      watch=r.ready&&!fresh&&!timed;
      label=!r.ready?'연결 설정 필요':fresh?(access?'새 접근 확인':'새 REST 조회 확인'):timed?'시간 내 새 기록 없음':access?'새 접근 대기':'다음 5분 조회 대기';
      tone=fresh&&r.ready?'ac-good':watch?'':'ac-bad';
      detail=(access?'최근 접근 ':'최근 예약용 REST 조회 ')+when(r.at);
      if(!r.ready) more='<p>카드의 이음 연결 설정에서 인증 상태를 확인하세요.</p>';
      else if(access){
        const prompt=k==='pickle'?'승인된 전용 브라우저에서 '+location.origin+'/agent 를 열어 피클 역할만 확인해 줘. 업무를 선택하거나 제출하지 마.':
          k==='dots'?'ChatGPT 계정의 이음 플러그인에서 ieum_setup({role:"dots"})만 호출해 줘. 업무 조회나 제출은 하지 마.':
          (k==='muse'?'이음 뮤즈 업무':'이음 듀엣')+' OAuth 커넥터에서 ieum_status만 한 번 호출해 '+k+' 역할을 확인해 줘. 업무 조회나 제출은 하지 마.';
        more=fresh?'<p>시험 시작 후 이 경로로 인증된 접근이 있었습니다. 자동 실행 여부는 별도로 시험하세요.</p>':
          `<p>${r.renew?'다음 호출 때 토큰 갱신이 필요합니다. ':''}${name(k)}에 아래 문구를 보내세요. 기존 앱의 새 접근도 감지합니다.</p>
          <div class="prose" id="probe-text">${h(prompt)}</div>${action('시험 문구 복사','clip','copy','light','data-target="probe-text"')}`;
      } else more='<p>'+(fresh?'예약용 주소에 인증된 요청이 도착했습니다. 실제 예약 실행 여부는 앱 기록에서 확인하세요.':timed?'앱의 5분 예약과 인증 오류를 확인하세요.':'기존 일정을 그대로 두고 다음 요청을 기다립니다. 수동 연결 시험은 집계하지 않습니다.')+'</p>';
    }else{
      const running=test&&test.until_at>r.now;
      const failed=test?.status==='failed' && test.outcome!=='invalid_response';
      watch=running&&!test.seen&&!failed;
      label=test?.status==='matched'?'HTTP 200 · 동일 시험 요청 조회 확인':test?.seen?'시험 요청 조회 확인':failed?'전달 실패':test?.status==='accepted'?'앱 접수 확인 · 조회 미확인':
        test?.outcome==='invalid_response'?'HTTP 200 · 접수 미확인':running?'전달 확인 중':test?'시험 종료 · 조회 미확인':r.ready?'시험 가능':'설정 확인 필요';
      tone=test?.seen?'ac-good':failed||!r.ready?'ac-bad':'';
      detail=test?'최근 시험 '+when(test.started)+' · '+(test.seen?'조회 '+when(test.seen):running?'5분간 확인':'종료'):'아직 시험 기록이 없습니다.';
      more=!r.ready?'<p>'+(r.enabled?(k==='dots'?'업무를 포함하는 계정 MCP Events 구독을 확인하세요.':'Claude Code 루틴의 API 트리거 연결을 확인하세요.'):'운영 설정에서 자동 점검을 확인하세요.')+'</p>':
        running?'<p>같은 시험을 다시 보내지 않습니다. 앱 접수와 이음 조회를 구분해 표시합니다.</p>':
        '<p>시험용 요청을 1건 보냅니다. 앱의 구독 사용량이 소모될 수 있으며 시험 기록이 남습니다. 업무함에 표시되지 않고 결과 제출은 차단됩니다. 대기 요청이 있으면 시험을 보류합니다.</p>'+btn('시험 신호 보내기','probe-send');
    }
    root.innerHTML=`<strong>${h(title)}</strong><p role="status"><span class="ac-badge ${tone}">${h(label)}</span></p>
      <small>${h(detail)}</small>${more}
      <p class="ops-muted">${watch?'15초마다 확인 · '+stamp(test?.until_at||expires)+'까지':'확인 시각 '+stamp(r.now)} · 한국 시간</p>
      ${btn('결과 새로고침','probe-read')}`;
    if(watch)p.timer=setTimeout(()=>readProbe(p),15000);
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
    if (!snapshot && !['access','tracking','toggle'].includes(op)) return;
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
    if (op === 'rest-confirm') return confirmRest(k);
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
    if (['access','tracking'].includes(op) && mode === 'operations') {
      openRole(k);
      const panel = $((op === 'access' ? '#ops-connection-' : '#ops-tracking-') + k);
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
  return { page, enter, reset, input, refresh, click, openRole, updatePaths, accessHelp: k => routes[k][1] };
})();
