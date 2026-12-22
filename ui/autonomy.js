// Owner controls are loaded on demand. Reading a panel never starts a run.
var autonomy = (() => {
  const formats = ['docx', 'hwpx', 'xlsx', 'pptx', 'pdf', 'png'];
  const delays = [15, 30, 60, 120];
  const phases = {
    accepted: '접수', working: '진행', submitted: '제출', reported: '보고 등록',
    returned: '반려', closed: '종료', compiled: '취합', reviewed: '검토',
  };
  const channels = {
    mcp: 'MCP', oauth: 'OAuth', account: '앱 연결(/mcp)', browser: '브라우저',
    owner: '관리자', system: '이음', auto: '자동 처리', manual: '직접 점검',
    scheduled: '서버 예약', webhook: '이벤트 수신', event: '변경 후 점검', request: '요청 시 점검',
  };
  const settings = {
    enabled: ['자율 협업 사용', '끄면 아래 기능과 듀엣 호출이 함께 멈춥니다. 닷츠 구독과 앱의 예약은 그대로입니다.'],
    compile: ['결과 취합', '비서들의 결과가 모두 모이면 원문 그대로 묶습니다.'],
    documents: ['보고서 파일 제공', '보고서가 준비되면 원하는 형식의 파일로 내려받습니다.'],
    escalate: ['지연 알림', '대기 시간이 지난 요청을 활동·보고서에 긴급으로 표시합니다.'],
    auto_finalize: ['이음 자동 취합 보고 허용', '피클이 제때 보고하지 않으면 취합본을 내부 보고로 등록합니다.'],
  };
  // 결과물(결과보고 문서)을 만드는 비서. 최종 보고는 두 곳 모두 피클이 한다.
  const makers = {
    job_maker: ['업무함', 'agent', '새 업무를 만들 때 먼저 골라 둘 담당'],
    debate_maker: ['토론방', 'pickle', '다른 비서를 고르면 결론 뒤 문서 업무가 생깁니다'],
  };
  const makerText = v => v === 'pickle' ? '피클이 직접' : v === 'agent' ? '다른 비서 (자동 추천)' : names[v];
  // 예: '결과물 담당 업무함=다른 비서 (자동 추천), 토론방=피클이 직접'
  const makerLine = (p) => '결과물 담당 ' + Object.keys(makers).map(k=>makers[k][0]+'='+makerText(makerOf(p,k))).join(', ');
  const makerOf = (p, k) => p?.[k] || makers[k][1];
  let identity, snapshot, expanded, notice, issue, pending, current;
  let sequence = 0, viewId = 0;
  const allowed = () => !DEMO && !!role && isOwner();
  // 협업 운영에서는 탭과 상관없이 늘 불러온다(머리줄 정책 요약·운영 설정·활동·보고서가 함께 쓴다).
  const wanted = () => expanded || mode === 'operations';
  const panelOpen = (id) => typeof expandedPanels !== 'undefined' && expandedPanels.has(id);
  const runOutcome = { ok: '처리', error: '오류', timeout: '시간 초과', skipped: '건너뜀', idle: '대기 없음' };
  const key = () => role + '/' + (state?.compose_workspace || '');
  const active = () => allowed() && identity === key() && ['automation', 'operations'].includes(mode);
  const valid = (scope, id) => ['job','debate'].includes(scope) && Number.isSafeInteger(id) && id > 0;
  const ref = (scope, id) => (scope === 'job' ? '업무' : '토론') + ' #' + id;
  const count = n => Number.isFinite(n) && n >= 0 ? n.toLocaleString('ko-KR') : '—';
  const date = t => Number.isFinite(t) && t > 0 ? time(t) : '기록 없음';
  const source = via => Object.hasOwn(channels, via) ? channels[via] : '기타';
  const label = k => labels.includes(k) || k === 'owner' ? names[k] : k === 'system' ? '이음 자동 취합' : '이음';
  const btn = (text, op, symbol='', style='light', extra='') =>
    action(h(text),'autonomy',symbol,style,`data-auto="${op}" ${extra}`);
  const badge = (text, tone='') => `<span class="au-badge ${tone}">${h(text)}</span>`;
  const waitText = n => delays.includes(n) ? n+'분' : '미설정';
  const elapsed = n => !(Number.isFinite(n) && n >= 0) ? '—' :
    n < 60 ? Math.round(n)+'초' : n < 3600 ? Math.floor(n/60)+'분' : Math.floor(n/3600)+'시간 '+Math.floor(n/60)%60+'분';
  const list = arr => Array.isArray(arr) ? arr : [];
  const pair = (left,right) => count(left) + ' / ' + count(right);
  function reset() {
    sequence++;
    viewId++;
    identity = snapshot = current = pending = null;
    expanded = false;
    reportFilter = 'all';
    notice = issue = '';
  }
  function ensure() {
    if (identity !== key()) {
      reset();
      identity = key();
    }
  }
  function item(scope,id) {
    if (!allowed() || !valid(scope,id)) return '';
    return btn('진행·보고서', 'detail', 'paper', 'light', `data-scope="${scope}" data-id="${id}" aria-label="${ref(scope,id)} 진행·보고서"`);
  }

  function metrics(data, heading = true) {
    if (!data) return '';
    const j = data.jobs || {}, r = data.recovery || {};
    const totals = [
      ['자동 업무', count(j.automatic)], ['업무 보고 대기', count(j.ready)],
      ['보고 등록', count(j.reported)], ['종료', count(j.closed)],
      ['사용자 개입 업무', count(j.interventions)],
      ['순차 업무 자동 재시도 후 제출', pair(r.recovered, r.attempted)],
    ];
    const d = data.debates;
    if (d) totals.push(['전체 토론',count(d.total)],['진행 중',count(d.open)],['토론 보고 대기',count(d.ready)],
      ['토론 보고 등록',count(d.reported)],['일시정지·중단',count(d.halted)]);
    const ratios = [
      ['최근 통합 조회', a=>date(a.integrated)],
      ['투표한 토론', a=>count(a.voted)],
      ['자동 업무 배정·접수·제출', a=>[a.assigned,a.accepted,a.submitted].map(count).join(' · ')],
      ['접수 → 제출 평균', a=>elapsed(a.average_seconds)],
      ['예약 표시 / 종료된 구간', a=>pair(a.scheduled,a.expected)],
      ['발언한 토론 / 초대된 토론', a=>pair(a.spoken,a.debates)],
      ['전달 / 공유 파일', a=>pair(a.received,a.files)],
    ];
    return `<section class="au-section">
      ${heading ? '<h3>담당별 기록</h3>' : ''}
      <dl class="au-totals">${totals.map(([title,n])=>`<div><dt>${title}</dt><dd>${n}</dd></div>`).join('')}</dl>
      <div class="au-roles">${list(data.roles).filter(a=>labels.includes(a.role)).map(a=>`<article>
        <b>${avatar(a.role)}${label(a.role)}</b>
        <dl>${ratios.map(([title,fn])=>`<div><dt>${title}</dt><dd>${fn(a)}</dd></div>`).join('')}</dl>
      </article>`).join('')}</div>
      <small>피클의 제출은 보고 등록을 뜻합니다. 예약 표시는 최근 종료된 정기 통합 조회의 최대 3개 구간이 기준입니다. REST 조회와 이벤트 수신은 별도입니다. ‘—’는 판단할 기록이 부족한 항목입니다.</small>
      <small>파일은 업무와 토론에서 현재 공유 중인 최신 버전만 집계합니다. 링크는 제외합니다. 전달 기록은 내용 검토를 보장하지 않습니다.</small>
    </section>`;
  }
  function cycleCounts(c) {
    return `보고 대기 ${count(c.ready)} · 취합 ${count(c.compiled)} · 자동 보고 ${count(c.finalized)}${Number.isInteger(c.recovered) ? ' · 재개 '+count(c.recovered) : ''} · 실패 ${count(c.failed)}`;
  }
  function cycles(data) {
    const rows = list(data);
    const latest = Math.max(0,...rows.filter(c=>c.via==='scheduled').map(c=>c.at));
    return `<section class="au-section">
      <div class="au-line"><h3>최근 처리</h3>
      ${badge(latest ? '최근 서버 예약 · '+date(latest) : '최근 서버 예약 기록 없음',latest ? 'ok' : '')}</div>
      ${rows.length ? `<ol class="au-ledger">${rows.map(c=>`<li>
        <time>${date(c.at)}</time><b>${source(c.via)}</b>
        <span class="${c.failed ? 'au-warn' : ''}">${cycleCounts(c)}</span>
      </li>`).join('')}</ol>` : '<p>아직 서버 점검 기록이 없습니다.</p>'}
      <small>서버 점검 시각과 각 앱의 실행 시각은 다를 수 있습니다. 무인 실행 여부는 각 앱의 실행 내역에서 확인하세요.</small>
    </section>`;
  }
  // 활동·보고서 > 서버 실행 기록: 서버 점검(cycle)과 서버 자동 실행(autorun_log)을 시간순 한 목록으로.
  // 예: '14:05 서버 점검 · 서버 예약 · … 실패 1' · '14:05 듀엣 자동 실행 · 오류 · HTTP 401'
  function serverLog(data) {
    const runs = typeof automationCenter !== 'undefined' ? automationCenter.autorunLog?.() || [] : [];
    const rows = [
      ...list(data).filter(c=>Number.isFinite(c?.at)).map(c=>({at:c.at,warn:c.failed>0,title:'서버 점검 · '+source(c.via),text:cycleCounts(c)})),
      ...runs.filter(e=>Number.isFinite(e?.at)).map(e=>({at:e.at,warn:['error','timeout'].includes(e.outcome),
        title:label(e.role)+' 자동 실행',text:(runOutcome[e.outcome]||'기록')+(e.detail?' · '+e.detail:'')})),
    ].sort((a,b)=>b.at-a.at).slice(0,40);
    return `<section class="au-section">
      ${rows.length ? `<ol class="au-ledger">${rows.map(r=>`<li>
        <time>${date(r.at)}</time><b>${h(r.title)}</b>
        <span class="${r.warn ? 'au-warn' : ''}">${h(r.text)}</span>
      </li>`).join('')}</ol>` : '<p>아직 서버 실행 기록이 없습니다.</p>'}
      <small>서버 점검 시각과 각 앱의 실행 시각은 다를 수 있습니다. 무인 실행 여부는 각 앱의 실행 내역에서 확인하세요.</small>
    </section>`;
  }
  function fold(id, title, caption, body) {
    return `<details class="ac-card ac-padding au-fold" data-panel="${id}" id="${id}" ${panelOpen(id) ? 'open' : ''}>
      <summary><h2>${title}</h2>${caption}</summary>${body}</details>`;
  }
  // 협업 운영 > 활동·보고서 아래쪽: 담당별 기록(접힘) → 서버 실행 기록(접힘). 운영 설정은 머리줄 '운영 설정' 대화상자로.
  function opsBody() {
    const cycles = list(snapshot?.cycles);
    const latest = Math.max(0,...cycles.filter(c=>c.via==='scheduled').map(c=>c.at));
    const failed = cycles.filter(c=>c.failed>0).length;
    return `<div class="au-area" id="au-body">
      ${notice ? `<div class="au-info" role="status">${h(notice)}</div>` : ''}
      ${issue ? `<div class="au-alert" role="alert">${h(issue)}</div>` : ''}
      ${!snapshot?.policy ? (!issue ? '<p role="status">자율 협업 기록을 불러오는 중입니다.</p>' : '') :
        fold('au-metrics','담당별 기록',`<small>${date(snapshot.metrics?.as_of)} 기준 · 접수·제출·발언·파일 전달</small>`,metrics(snapshot.metrics,false)) +
        fold('au-server-log','서버 실행 기록',`${badge(latest ? '최근 서버 예약 · '+date(latest) : '최근 서버 예약 기록 없음',latest ? 'ok' : '')}${failed ? badge('실패 포함 '+count(failed)+'건','warn') : ''}`,serverLog(snapshot.cycles))}
    </div>`;
  }
  function routes(claude={},dots={}) {
    const connected = claude.connected === true;
    const ready = claude.ready === true;
    const accountActive = dots.account?.active ?? (dots.active === 0 ? 0 : null);
    const dotsStatus = dots.ready === false ? '전달 서버 준비 필요'
      : dots.ready === true && Number.isSafeInteger(accountActive)
        ? accountActive > 0 ? '활성 구독 '+count(accountActive)+'건' : '설정 대기'
        : '상태 확인 불가';
    return `<section class="au-section">
      <div class="au-line"><h3>외부 앱 호출</h3><a class="inline-link" href="/room#live">실시간 협업 열기</a></div>
      <div class="au-channels">
      <div id="au-duet" tabindex="-1"><div class="au-line"><b>${avatar('duet')}듀엣 · Claude Code</b>
       ${badge(!ready ? '서버 설정 필요' : connected ? '호출 연결됨' : '호출 미연결', ready && connected ? 'ok' : '')}</div>
       <p>접수 ${count(claude.accepted)} · 세션 미확인 후 동일 요청 조회 ${count(claude.matched || 0)} · 대기 ${count(claude.pending)} · 실패 ${count(claude.failed)}</p>
       <small>최근 호출 시도 · ${date(claude.last_attempt)}</small>
       ${connected ? btn('연결 확인 방법','review','check','light') + btn('듀엣 호출 해제','disconnect','','flat') : ready ? btn('듀엣 호출 연결','connect','link') : ''}
      </div>
      <div><div class="au-line"><b>${avatar('dots')}닷츠 · 이벤트</b>
       ${badge(dotsStatus,dots.ready && accountActive > 0 ? 'ok' : '')}</div>
       <p>실시간 협업에서 앱 연결 구독과 이음의 전달 기록을 확인하세요.</p>
       <small>피클과 뮤즈는 5분 REST 조회에서 각 비서의 조회 기록을 확인하세요.</small>
      </div></div>
      <small>도구 연결만으로 외부 앱이 자동 실행되지는 않습니다. 호출 접수 후 실제 제출은 아래 기록에서 확인하세요.</small>
    </section>`;
  }
  function duetControls(status) {
    const c = status || {};
    return `<div id="au-duet" class="ops-duet">
      <h3>Claude Code 호출</h3>
      <dl class="ac-log"><div><dt>최근 호출 시도</dt><dd>${date(c.last_attempt)}</dd></div>
        <div><dt>접수 · 대기 · 실패</dt><dd>${count(c.accepted)} · ${count(c.pending)} · ${count(c.failed)}</dd></div></dl>
      ${c.last_outcome ? '<p>최근 전달 결과 · '+h(c.last_outcome === 'http_200_seen' ? 'HTTP 200 · 동일 배정 조회 확인 '+date(c.last_matched_check) : c.last_outcome === 'http_200_unverified' ? 'HTTP 200 · 세션 응답 미확인' : c.last_outcome === 'accepted' ? '접수 완료' : c.last_outcome === 'failed' ? '이전 실패 · 사유 기록 없음' : c.last_outcome)+'</p>' : ''}
      ${c.last_outcome?.startsWith('http_200_') ? '<small>세션 번호 미확인 후 5분 안에 동일 요청 조회 '+count(c.matched || 0)+'건. 접수·실패 합계에서 제외합니다.</small>' : ''}
      ${typeof c.enabled === 'boolean' ? `<p class="au-line">자율 협업: ${c.enabled ? '켬' : '끔 · 듀엣 호출 멈춤'} ${action('운영 설정','opssettings','','flat')}</p>` : ''}
      <div class="au-actions">${c.ready ? c.connected
        ? btn('호출 확인 방법', 'review', 'check') + btn('호출 해제', 'disconnect', '', 'flat')
        : btn('호출 연결', 'connect', 'link', 'primary') : ''}</div>
    </div>`;
  }
  let reportFilter = 'all';
  function reports(data) {
    const all = list(data).filter(i=>valid(i.scope,i.id));
    const groups = {all:'전체', job:'업무', debate:'토론', reported:'보고 등록'};
    const rows = all.filter(i=>reportFilter==='all'||i.scope===reportFilter||(reportFilter==='reported'&&i.reported));
    return `<section class="au-section"><div class="au-line"><h3>업무·토론별 보고서</h3>
       <div class="au-actions">${Object.entries(groups).map(([k,title])=>btn(title,'filter','',reportFilter===k?'primary':'light',`data-group="${k}" aria-pressed="${reportFilter===k}"`)).join('')}</div></div>
       <small>보고 대기 우선 · 최근 최대 60건에 필터를 적용합니다. 일반 업무는 취합 요청이나 최종 보고가 있는 경우 포함됩니다.</small>
      ${rows.length ? `<ul class="au-items">${rows.map(i=>`<li>
        <div><small>${ref(i.scope,i.id)} · ${h(i.status)}</small><b>${h(i.title)}</b>
        ${i.reason ? `<small>${h(i.reason)}</small>` : ''}</div>
        <div class="au-actions">${badge(i.reported ? '보고 등록' : i.compiled ? '취합본' : '보고 전', i.reported ? 'ok' : '')}
          ${item(i.scope,i.id)}</div>
      </li>`).join('')}</ul>` : '<p>표시할 업무나 토론이 없습니다.</p>'}
    </section>`;
  }
  function body() {
    const p = snapshot?.policy;
    return `<div class="au-area" id="au-body" ${expanded ? '' : 'hidden'}>
      <div class="au-line"><p><b>자율 협업·보고서</b> · ${date(snapshot?.metrics?.as_of)} <a class="inline-link" href="/guide/detail#automation">사용 안내</a></p>
        ${btn('새로고침','refresh','refresh','flat')}</div>
      ${notice ? `<div class="au-info" role="status">${h(notice)}</div>` : ''}
      ${issue ? `<div class="au-alert" role="alert">${h(issue)}</div>` : ''}
      ${!p ? (!issue ? '<p role="status">자율 협업 기록을 불러오는 중입니다.</p>' : '') :
        `<div class="au-policy">
        <div><div class="au-actions">
          ${badge(p.enabled ? '자율 협업 사용' : '자율 협업 끔',p.enabled ? 'ok' : '')}
          ${badge(p.enabled && p.auto_finalize ? '이음 자동 취합 보고 · '+waitText(p.delay)+' 대기' : '자동 보고 끔')}
        </div><small>${['compile','documents','escalate'].map(k=>settings[k][0]+' '+(p[k]?'켬':'끔')).join(' · ')}<br>결과물 담당 · ${Object.keys(makers).map(k=>makers[k][0]+' '+makerText(makerOf(p,k))).join(' · ')}</small></div>
        <div class="au-actions">${btn('운영 설정','settings') }${btn('지금 점검','run','check','primary')}</div></div>
        ${routes(snapshot.claude||{},snapshot.dots||{})}
        ${metrics(snapshot.metrics)}${reports(snapshot.items)}${cycles(snapshot.cycles)}`}
    </div>`;
  }
  function panel() {
    if (!allowed()) return '';
    ensure();
    if (mode === 'operations') return `<section id="au-panel" class="au-ops">${opsBody()}</section>`;
    return `<section id="au-panel" class="ac-card">
      ${action(`<span>${icon('pulse')}자율 협업·보고서</span><span>${expanded ? '접기' : '열기'}</span>`,
        'autonomy','','au-heading',`data-auto="toggle" aria-expanded="${expanded}" aria-controls="au-body"`)}
      ${expanded ? body() : '<div id="au-body" hidden></div>'}
    </section>`;
  }
  function draw() {
    if (!active()) return;
    const container = $('#au-panel');
    if (container) container.outerHTML = panel();
    if (typeof paintOperationPolicy === 'function') paintOperationPolicy();
  }
  async function enter(forRoute = false) {
    if (!active() || (!wanted() && !forRoute) || pending || modal.open || document.hidden) return;
    const token = ++sequence;
    try {
      const result = await api('autonomy',{action:'overview'});
      if (!active() || (!wanted() && !forRoute) || token !== sequence || modal.open) return;
      if (!result?.policy) throw Error();
      snapshot = result;
      issue = '';
    } catch {
      if (!active() || (!wanted() && !forRoute) || token !== sequence || modal.open) return;
      issue = '최신 기록을 확인하지 못했습니다. 새로고침으로 다시 확인하세요.';
    }
    if (token === sequence) draw();
  }

  // A dialog is valid only in its original role, workspace and screen.
  function show(kind,title,html,extra={}) {
    sequence++;
    const view = current = { kind, source:mode, owner:identity, token:++viewId, ...extra };
    dialog(title, `<section class="au-view${kind === 'settings' ? ' od' : ''}" id="au-view-${view.token}">${html}</section>`);
    return view;
  }
  function showing(view) {
    return !!view && allowed() && current === view && identity === key() && view.owner === identity &&
      modal.open && mode === view.source && !!$('#au-view-'+view.token);
  }
  const foot = (op, text) => `<div class="au-actions au-foot">${action('취소','close') }${btn(text,op,'','primary')}</div>`;
  function policyDialog(p) {
    const field = k => `<label class="au-setting od-row">
      <span><b>${settings[k][0]}</b><small>${settings[k][1]}</small></span>
      <input type="checkbox" class="od-switch" role="switch" id="au-${k}" ${p[k] ? 'checked' : ''}></label>`;
    const maker = k => `<label class="od-row"><span><b>${makers[k][0]}</b><small>${makers[k][2]}</small></span>
          <select id="au-${k}">${[...new Set([makers[k][1],'agent','pickle',...labels.filter(r=>r!=='pickle')])].map(v=>`<option value="${v}" ${v===makerOf(p,k)?'selected':''}>${h(makerText(v))}</option>`).join('')}</select>
        </label>`;
    // 운영 설정 = 운영 모드(바로 적용) + 자율 협업 정책(설정 저장). 자율 협업 주 스위치는 듀엣 스위치와 따로 둔다.
    const modeBox = mode === 'operations' && typeof liveHub !== 'undefined' && liveHub.modeControls ? liveHub.modeControls() : '';
    show('settings','운영 설정',`
      ${modeBox ? `<section class="od-part au-settings-mode">${modeBox}</section>` : ''}
      <section class="od-part"><h3>자율 협업 정책</h3>
        ${field('enabled')}
        <div class="od-sub">${['compile','documents','escalate'].map(field).join('')}</div>
        <p class="od-tip">듀엣 5분 점검 = 자율 협업 + 서버 자동 실행 둘 다 켬. 하나라도 끄면 듀엣을 부르지 않습니다. <a class="inline-link" href="/guide/detail#automation">사용 안내</a></p>
      </section>
      <section class="od-part"><h3>결과물 담당</h3>
        ${Object.keys(makers).map(maker).join('')}
        <details class="od-more"><summary>담당은 어떻게 정해지나요?</summary><ul>
          <li>여기서는 결과보고 <b>문서를 만들 비서</b>만 정합니다. 최종 보고는 언제나 피클이 합니다.</li>
          <li>자동 추천은 그 업무에 배정되고 연결된 비서 중에서 고릅니다. 아무도 없으면 피클이 정리합니다.</li>
          <li>업무마다 담당과 형식(docx·html·txt)을 바꿀 수 있습니다. 직접 고른 비서는 배정하지 않아도 맡습니다.</li>
          <li>문서 담당은 다른 비서의 결과도 봅니다. 결과가 모인 뒤 2시간 안에 문서가 없으면 피클이 문서 없이 보고할 수 있습니다.</li>
          <li>이미 등록한 업무는 바뀌지 않습니다.</li></ul></details>
      </section>
      <section class="od-part"><h3>자동 취합 보고</h3>
        ${field('auto_finalize')}
        <label class="od-row"><span><b>보고 전 대기 시간</b><small>지연 알림도 이 시간을 씁니다</small></span>
          <select id="au-delay">${delays.map(n=>`<option value="${n}" ${n===p.delay?'selected':''}>${n}분</option>`).join('')}</select>
        </label>
        <details class="od-more"><summary>어떤 업무가 해당되나요?</summary><ul>
          <li>파일과 미해결 지목 댓글이 없는 내부용 자동 병렬 업무만 해당됩니다. 후속 업무와 토론은 빠집니다.</li>
          <li>‘이음 자동 취합’으로 표시해 피클의 직접 보고와 구분합니다. 업무 종료는 관리자가 결정합니다.</li></ul></details>
      </section>
      ${foot('save','설정 저장').replace('au-foot"','au-foot od-foot"')}`);
  }
  function runDialog(p) {
    show('run','지금 점검할까요?',`<p>현재 운영 설정에 따라 대기 요청과 취합 상태를 점검합니다.</p>
      ${p.enabled && p.auto_finalize ? `<div class="au-alert">대기 시간 ${waitText(p.delay)}이 지난 적격 업무는 이음 자동 취합 보고가 등록될 수 있습니다.</div>` : ''}
      <small>연결한 외부 앱으로 요청이 전달되면 해당 앱의 사용량이 차감될 수 있습니다. 비서가 접수하거나 제출했는지 진행 기록에서 확인하세요.</small>
      ${foot('start','점검 실행')}`);
  }
  const routinesUrl = 'https://claude.ai/code/routines';
  const triggerGuide = 'https://code.claude.com/docs/en/routines#add-an-api-trigger';
  const routinesLink = () => `<a class="light au-external" href="${routinesUrl}" target="_blank" rel="noopener noreferrer">Claude Code 루틴 열기 ↗</a>`;
  function copySetupText(id, value, label) {
    return value ? `${action(label,'clip','copy','light',`data-target="${id}"`)}<div class="au-text" id="${id}" hidden>${h(value)}</div>` : '';
  }
  function connectionDialog() {
    const prompt = typeof PROMPTS === 'undefined' ? {} : PROMPTS.duet || {};
    const connectorUrl = new URL('/bridge', location.origin).href;
    show('connect','듀엣 호출 연결',`
      <ol class="au-setup">
        <li>
          <h3>Claude Code에서 이음 루틴 준비</h3>
          <p><b>이음 듀엣</b> 루틴을 열거나 만들고, 루틴의 커넥터에 기존 <b>이음</b>을 추가하세요. 처음에는 아래 조회 시험 문구를 루틴 지침에 넣으세요.</p>
          <div class="au-actions">
            ${routinesLink()}
            ${copySetupText('au-duet-test-prompt', prompt.routineCheck, '조회 시험 문구 복사')}
          </div>
          <details class="au-setup-help"><summary>이음 커넥터 주소</summary>
            <code id="au-duet-bridge">${h(connectorUrl)}</code>
            ${action('주소 복사','clip','copy','light','data-target="au-duet-bridge"')}
          </details>
        </li>
        <li>
          <h3>API 트리거 만들고 두 값 붙여넣기</h3>
          <p>루틴의 <b>Trigger → + → API</b>에서 <b>Fire URL</b>을 복사하고, <b>Generate token</b>에서 같은 루틴의 <b>API Token</b>을 받으세요. 토큰은 발급 화면에서 한 번 표시됩니다.</p>
          <div class="au-fields">
            <label for="au-url"><b>Fire URL</b><small id="au-url-help">Claude Code가 발급한 <code>/fire</code> 주소 전체</small></label>
            <input type="url" id="au-url" aria-describedby="au-url-help au-url-error" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="https://api.anthropic.com/…/fire">
            <strong class="au-field-error" id="au-url-error" role="alert" hidden></strong>
            <label for="au-token"><b>API Token</b><small id="au-token-help">같은 루틴의 전용 토큰 · 이 칸에만 입력</small></label>
            <input type="password" id="au-token" aria-describedby="au-token-help au-token-error" autocomplete="off" autocapitalize="none" spellcheck="false">
            <strong class="au-field-error" id="au-token-error" role="alert" hidden></strong>
          </div>
          <a class="inline-link" href="${triggerGuide}" target="_blank" rel="noopener noreferrer">Claude Code 공식 설정 안내 ↗</a>
        </li>
        <li>
          <h3>연결 승인</h3>
          ${snapshot?.policy?.enabled === false ? '<p class="au-alert">연결 후 이음의 <b>협업 운영 → 운영 설정 → 자율 협업 사용</b>을 켜야 요청이 전달됩니다.</p>' : ''}
          <label class="au-setting au-consent"><input type="checkbox" id="au-approved" aria-describedby="au-approval-error">
            <span>Claude Code의 유료 추가 사용이 꺼져 있음을 확인했습니다. Claude 구독 사용량으로 이 루틴의 호출을 허용합니다.</span>
          </label>
          <strong class="au-field-error" id="au-approval-error" role="alert" hidden></strong>
          <small>연결을 저장한 뒤 새 듀엣 요청으로 조회를 시험할 수 있습니다.</small>
        </li>
      </ol>
      ${foot('enable','연결 승인')}`);
  }
  function connectionReviewDialog() {
    const prompt = typeof PROMPTS === 'undefined' ? {} : PROMPTS.duet || {};
    show('review','듀엣 호출 확인',`
      <ol class="au-setup">
        <li>
          <h3>새 요청 한 건으로 시험</h3>
          <p>루틴에 조회 시험 문구를 적용한 뒤, 듀엣을 새 자동 업무에 배정하거나 토론에서 듀엣 차례를 만드세요.</p>
          ${snapshot?.policy?.enabled === false ? '<p class="au-alert">시험 전에 이음의 <b>협업 운영 → 운영 설정 → 자율 협업 사용</b>을 켜세요.</p>' : ''}
          <div class="au-actions">${routinesLink()}${copySetupText('au-duet-review-prompt', prompt.routineCheck, '조회 시험 문구 복사')}</div>
        </li>
        <li>
          <h3>실행 기록 확인</h3>
          <p>이음의 외부 앱 호출에서 <b>접수</b>가 늘었는지 보고, Claude Code의 루틴 실행 기록에서 <b>duet 역할과 통합 조회 성공</b>을 확인하세요.</p>
        </li>
        <li>
          <h3>업무 지침 적용</h3>
          <p>시험이 성공하면 같은 루틴의 지침을 실제 업무 처리 문구로 바꾸세요.</p>
          ${copySetupText('au-duet-work-prompt', prompt.routineWork, '업무 처리 문구 복사')}
        </li>
      </ol>
      <div class="au-actions au-foot">${action('닫기','close','','primary')}</div>`);
  }
  function confirmDisconnect() {
    show('disconnect','듀엣 호출을 해제할까요?',`<p>이음의 새 루틴 호출을 중단합니다. 기존 업무 연결과 앱 예약, 이미 접수된 실행은 유지됩니다.</p>
      ${foot('disable','해제 확인')}`);
  }
  function detailBody(d) {
    const rows = list(d.log);
    return `<div class="au-section">
      <div class="au-line"><h3>${h(d.title)}</h3>${badge(d.status)}</div>
      ${d.reason ? `<p>${h(d.reason)}</p>` : ''}
      ${d.text ? `<h3>${d.reported?'등록된 보고':d.compiled?'취합본':'현재 내용'}</h3><div class="au-text">${h(d.text)}</div>` : '<p>아직 표시할 보고서 내용이 없습니다.</p>'}
      <h3>보고서 파일</h3>
      ${d.documents ? `<div class="au-actions">${formats.map(f=>btn(f.toUpperCase(),'download','download','light',`data-format="${f}"`)).join('')}</div>` :
        '<small>현재 내려받을 파일이 없습니다. 보고서 상태와 운영 설정을 확인하세요.</small>'}
      <h3>진행 기록</h3>
      ${rows.length ? `<ol class="au-ledger">${rows.map(r=>`<li>
        <time>${date(r.at)}</time>
        <b>${r.via==='system'?'이음 자동 취합':label(r.role)} · ${Object.hasOwn(phases,r.stage) ? phases[r.stage] : '상태 변경'}</b>
        <span>${source(r.via)}</span></li>`).join('')}</ol>` : '<small>진행 기록이 없습니다.</small>'}
      <small>한국 시간 기준입니다. 이음 자동 취합은 서버에서 모은 결과입니다.</small>
    </div>`;
  }
  async function detail(scope,id) {
    if (!valid(scope,id) || modal.open) return;
    const view = show('detail',ref(scope,id)+' 진행·보고서','<p role="status">진행 기록을 확인하고 있습니다.</p>',{scope,id});
    const content = $('#au-view-'+view.token);
    try {
      const d = await api('autonomy',{action:'detail',scope,id});
      if (!showing(view)) return;
      if (!d || d.scope!==scope || d.id!==id) throw Error();
      content.innerHTML = detailBody(d);
      view.available = !!d.documents;
    } catch {
      if (showing(view)) content.innerHTML = '<p role="alert">기록을 불러올 수 없습니다. 창을 닫고 다시 시도하세요.</p>';
    }
  }
  function policyBody() {
    const policy = Object.fromEntries(Object.keys(settings).map(k=>[k, $('#au-'+k).checked===true]));
    policy.delay = Number($('#au-delay').value);
    for (const k of Object.keys(makers)) policy[k] = $('#au-'+k).value || makerOf(snapshot?.policy,k);
    if (!delays.includes(policy.delay)) {
      error('보고 전 대기 시간을 선택하세요.');
      return;
    }
    if (policy.auto_finalize && !policy.compile) {
      error('자동 취합 보고를 사용하려면 결과 취합도 선택하세요.');
      return;
    }
    return { action:'policy', policy, confirm:true };
  }
  function connectionBody() {
    const urlField = $('#au-url'), tokenField = $('#au-token'), approval = $('#au-approved');
    const url = urlField.value.trim(), token = tokenField.value.trim();
    const issues = [
      [urlField, '#au-url-error', /^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/trig_[A-Za-z0-9_-]{8,128}\/fire$/.test(url)
        ? '' : 'Fire URL을 확인하세요. Claude Code 루틴에서 발급한 /fire 주소 전체를 붙여 넣으세요.'],
      [tokenField, '#au-token-error', /^sk-ant-oat01-[A-Za-z0-9_-]{16,512}$/.test(token)
        ? '' : '같은 루틴의 API Token을 붙여 넣으세요.'],
      [approval, '#au-approval-error', approval.checked
        ? '' : '유료 추가 사용 설정을 확인하고 호출을 허용하세요.'],
    ];
    for (const [field, id, message] of issues) {
      field.setAttribute('aria-invalid', String(!!message));
      const feedback = $(id);
      feedback.textContent = message;
      feedback.hidden = !message;
    }
    const invalid = issues.find(([, , message]) => message);
    if (invalid) {
      invalid[0].focus();
      return;
    }
    // Keep both values while correcting the form. Clear them before any
    // network request and let the dialog lifecycle dispose of their fields.
    urlField.value = tokenField.value = '';
    approval.checked = false;
    return { action:'claude', op:'connect', url, token, confirm:true };
  }
  async function commit(view,body) {
    if (!body || !active() || !showing(view) || pending) return;
    pending = view;
    const node = $('#au-view-'+view.token);
    node.inert = true;
    error('');
    try {
      const response = await api('autonomy', body);
      if (!showing(view)) return;
      if (!response?.ok && !(body.action==='run' && response?.failed > 0)) throw Error();
      if (body.action === 'run') {
        notice = (response.failed ? '일부 처리 실패 · ' : '점검 결과 · ')+cycleCounts(response);
        if (mode === 'operations') toast(notice);
      }
      else if (body.action === 'policy') notice = '자율 협업 운영 설정을 저장했습니다.';
      else notice = body.op==='connect' ? '듀엣 호출을 연결했습니다. 새 요청부터 적용됩니다.' : '듀엣 호출을 해제했습니다.';
      snapshot = null;
      current = null;
      modal.close();
      draw();
    } catch {
      // Do not replay a write or surface credential-bearing network errors.
      if (showing(view)) error(body.action==='claude'
        ? '연결 상태를 확인할 수 없습니다. 창을 닫고 새로고침으로 먼저 확인하세요.'
        : '처리 여부를 확인할 수 없습니다. 창을 닫고 새로고침으로 확인하세요.');
      return;
    } finally {
      node.inert = false;
      if (pending===view) pending = null;
    }
    await enter(mode === 'operations' && body.action === 'claude');
    if (mode === 'operations' && active()) await automationCenter.refresh();
    // '지금 점검'은 누락·전달 점검(요청 큐 재점검)도 함께 한다. 최근 요청 목록도 새로 읽는다.
    if (mode === 'operations' && active() && body.action === 'run' && typeof liveHub !== 'undefined') await liveHub.refresh?.();
    if (body.action === 'claude' && body.op === 'connect' && active() && !modal.open) connectionReviewDialog();
  }
  async function click(button) {
    if (!allowed() || pending) return;
    ensure();
    const {auto:op,scope,id,format} = button.dataset;
    if (op==='detail') return detail(scope,Number(id));
    const view = current;
    if (op==='download' && showing(view) && view.kind==='detail' && view.available && formats.includes(format)) {
      pending = view;
      error('');
      try {
        await downloadAutonomy(view.scope,view.id,format);
      } catch {
        if (showing(view)) error('파일을 내려받지 못했습니다. 최신 보고서와 이용 권한을 확인하세요.');
      } finally {
        if (pending === view) pending = null;
      }
      return;
    }
    if (!active()) return;
    if (modal.open) {
      if (!showing(view)) return;
      if (op==='save' && view.kind==='settings') return commit(view,policyBody());
      if (op==='start' && view.kind==='run') return commit(view,{action:'run'});
      if (op==='enable' && view.kind==='connect') return commit(view,connectionBody());
      if (op==='disable' && view.kind==='disconnect') return commit(view,{action:'claude',op:'disconnect',confirm:true});
      return;
    }
    if (op==='filter' && expanded && ['all','job','debate','reported'].includes(button.dataset.group)) {
      reportFilter = button.dataset.group;
      draw();
      $('#au-panel [aria-pressed="true"]')?.focus?.({preventScroll:true});
      return;
    }
    if (op==='toggle') {
      expanded = !expanded;
      sequence++;
      draw();
      $('#au-panel [data-auto="toggle"]')?.focus({preventScroll:true});
      if (expanded) await enter();
      return;
    }
    const routeAction = mode === 'operations' && ['connect', 'review', 'disconnect'].includes(op);
    if (!wanted() && !routeAction) return;
    if (routeAction) await enter(true);
    if (op==='refresh') {
      notice = '';
      return enter();
    }
    if (!snapshot || issue) {
      error('새로고침으로 최신 상태를 먼저 확인하세요.');
      return;
    }
    if (op==='settings') return policyDialog(snapshot.policy);
    if (op==='run' && typeof pauseState === 'function' && pauseState()) return error('협업실이 일시정지 중입니다. 다시 시작한 뒤 점검하세요.');
    if (op==='run') return runDialog(snapshot.policy);
    if (op==='connect' && snapshot.claude?.ready && !snapshot.claude.connected) return connectionDialog();
    if (op==='review' && snapshot.claude?.connected) return connectionReviewDialog();
    if (op==='disconnect' && snapshot.claude?.connected) return confirmDisconnect();
  }
  async function openDuet() {
    if (!active() || pending || modal.open) return;
    if (!expanded) {
      expanded = true;
      draw();
    }
    await enter();
    if (!active() || !expanded || modal.open) return;
    if (!issue && snapshot?.claude?.ready && !snapshot.claude.connected) return connectionDialog();
    const node = $('#au-duet') || $('#au-panel [data-auto="toggle"]');
    node?.focus({preventScroll:true});
    node?.scrollIntoView({block:'center'});
  }
  // 머리줄 '운영 설정' 버튼·활동 탭 모드 칩·'조치 필요' 띠가 연다.
  async function openSettings() {
    if (!active() || pending || modal.open) return;
    await enter(true);
    if (!active() || modal.open) return;
    if (!snapshot?.policy) {
      error('운영 설정을 불러오지 못했습니다. 새로고침한 뒤 다시 여세요.');
      return;
    }
    policyDialog(snapshot.policy);
  }
  const policy = () => (allowed() && identity === key() ? snapshot?.policy || null : null);
  // 통합 업무 목록의 '보고 등록' 필터와 행 표시. 예: reportOf('job', 9) → { reported: true, compiled: true }
  function reportOf(scope, id) {
    if (!allowed() || identity !== key()) return null;
    const row = list(snapshot?.items).find((i) => i.scope === scope && i.id === id);
    return row ? { reported: !!row.reported, compiled: !!row.compiled } : null;
  }
  return { panel, item, enter, reset, click, openDuet, duetControls, openSettings, policy, makerLine, reportOf, redraw: draw };
})();
