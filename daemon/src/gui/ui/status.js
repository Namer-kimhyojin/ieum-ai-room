// 상태 창: 비서 카드 · 실행 도구 · 설정 · 활동 기록. 프로그램이 2초마다 'status'를, 요청하면 'logs'를 보냄
(function () {
  const WORD = { ok: '조회 중', busy: '작업 중', off: '꺼짐', error: '오류', hold: '대기', paused: '일시 중지', rest: '쉼', none: '안 씀' };
  const RUNNER = { app: '앱 예약', server: '서버 자동 실행', pc: '이 PC' };
  let linked = [], paused = false, tab = 'roles', logTimer = null, lastLogs = '';

  function badge(state) {
    return el('span', 'badge ' + state, WORD[state] || state);
  }

  // 연결 끊기: 비서 하나(role) 또는 이 PC 전체(role 없음)
  function askForget(role, names, resting) {
    const who = names.join('·');
    askSure({
      title: role ? `${who} 연결을 끊을까요?` : '이 PC의 연결을 모두 끊을까요?',
      notes: [
        `이 PC에 저장된 ${who} 키를 지우고 협업실에도 반영합니다.`,
        resting ? '앱 예약·서버 자동 실행 설정은 그대로입니다. 단, 같은 조회 키를 앱에도 넣었다면 그 앱도 끊깁니다.' : '이 PC가 맡던 비서는 협업실에서 다른 실행 방식을 고를 때까지 새 업무를 확인하지 않습니다.',
        '업무·토론·파일은 그대로 남습니다. 다시 쓰려면 ‘연결하기’로 승인을 받습니다.',
      ],
      yes: role ? '연결 끊기' : '모두 끊기',
      onYes: () => {
        said(who + ' 연결을 끊는 중…');
        send(role ? { cmd: 'forget', role } : { cmd: 'forget_all' });
      },
    });
  }

  // 이 비서의 설치 창 열기 (그 비서만 고른 상태)
  function openSetup(r) {
    send({ cmd: 'setup_role', role: r.role });
    $('#foot').textContent = r.label + ' 설정 창을 엽니다';
  }

  // 다른 곳(앱 예약·서버)에서 일하는 비서: 한 줄로
  function awayRow(r) {
    const li = el('li', 'row away');
    li.dataset.role = r.role;
    const face = el('span', 'face', r.label.slice(0, 1));
    const who = el('div', 'who');
    who.append(el('b', null, r.label), el('span', 'muted', r.text));
    who.title = r.full || r.text;
    const act = el('div', 'side');
    const cut = el('button', 'small quiet', '연결 끊기');
    cut.setAttribute('aria-label', r.label + ' 연결 끊기');
    cut.addEventListener('click', () => askForget(r.role, [r.label], true));
    const take = el('button', 'small', '이 PC에 맡기기');
    take.addEventListener('click', () => openSetup(r));
    act.append(cut, take);
    li.append(face, who, act);
    return li;
  }

  // 안 쓰는 비서: 누르면 그 비서만 고른 설치 창
  function addButton(r) {
    const b = el('button', 'small add', '+ ' + r.label);
    b.dataset.role = r.role;
    b.setAttribute('aria-label', r.label + ' 연결하기');
    b.addEventListener('click', () => openSetup(r));
    return b;
  }

  function card(r) {
    const li = el('li', 'card ' + r.state);
    li.dataset.role = r.role;
    const top = el('div', 'top');
    const face = el('span', 'face', r.label.slice(0, 1));
    const who = el('div', 'who');
    who.append(el('b', null, r.label), el('span', 'muted', r.cli || (r.state === 'none' ? '이 PC에서 쓰지 않음' : '실행 도구 미확인')));
    top.append(face, who, badge(r.state));
    li.append(top);
    const setup = () => openSetup(r);
    const setupButton = (text) => {
      const b = el('button', 'small', text);
      b.title = 'CLI 설치 · 로그인 · 이음 등록 · 시험을 차례로 실행';
      b.addEventListener('click', setup);
      return b;
    };
    if (r.state === 'none') {
      const act = el('div', 'act');
      act.append(setupButton('연결하기'));
      li.append(act);
      return li;
    }
    const facts = el('dl', 'facts');
    const fact = (k, v, cls) => {
      if (!v) return;
      facts.append(el('dt', null, k));
      const d = el('dd', cls || null, v);
      d.title = v;
      facts.append(d);
    };
    if (r.state !== 'rest') fact('확인 간격', every(r.every) + '마다');
    fact('최근 확인', r.last || '아직 없음');
    fact('최근 처리', r.run || '아직 없음', r.run_failed ? 'bad' : null);
    li.append(facts);
    if (['error', 'off', 'hold', 'rest'].includes(r.state)) {
      const p = el('p', 'problem', r.text);
      p.title = r.full;
      li.append(p);
    }
    const fb = fixButton(r.fix, setup);
    const act = el('div', 'act');
    const cut = el('button', 'small quiet', '연결 끊기');
    cut.setAttribute('aria-label', r.label + ' 연결 끊기');
    cut.addEventListener('click', () => askForget(r.role, [r.label], r.state === 'rest'));
    act.append(cut);
    if (fb) act.append(fb);
    if (!fb || r.fix.fix === 'open_room') act.append(setupButton('다시 설정'));
    li.append(act);
    return li;
  }

  ieum.on('status', (v) => {
    $('#title').textContent = v.title;
    $('#look').className = 'dot big ' + v.look;
    $('#sub').textContent = [v.latest ? '최근 확인 ' + v.latest : '아직 확인 기록 없음', 'v' + v.version].join(' · ');
    paused = !!v.paused;
    $('#pause').textContent = paused ? '다시 시작' : '일시 중지';
    $('#check').disabled = paused;
    const up = $('#update');
    up.classList.toggle('hidden', !v.update);
    if (v.update) $('#update-text').textContent = `새 버전 ${v.update}이 있습니다 (지금 ${v.version}). 설정과 승인은 그대로 둡니다.`;
    const n = $('#notice');
    n.classList.toggle('hidden', !v.notice);
    n.textContent = v.notice || '';
    // 세 묶음: 이 PC가 맡은 비서(카드) · 다른 곳에서 일하는 비서(한 줄) · 안 쓰는 비서(단추)
    const mine = v.rows.filter((r) => !['rest', 'none'].includes(r.state));
    const away = v.rows.filter((r) => r.state === 'rest');
    const unused = v.rows.filter((r) => r.state === 'none');
    // 2초마다 다시 그리므로 초점을 같은 비서의 같은 버튼으로 되돌린다
    const page = $('#page-roles');
    const at = document.activeElement, li = at && at.closest('#page-roles [data-role]');
    const spot = li && [li.dataset.role, li.parentElement.id, [...li.querySelectorAll('button')].indexOf(at)];
    $('#welcome').classList.toggle('hidden', mine.length > 0);
    $('#welcome-title').textContent = away.length ? '이 PC가 맡은 비서가 없습니다' : '이 PC에서 일할 비서를 정하세요';
    $('#welcome-text').textContent = away.length
      ? `${away.map((r) => r.label).join('·')}는 협업실 앱이나 서버에서 일하고 있습니다. 이 PC의 AI 프로그램으로 맡기려면 연결하세요.`
      : '비서를 고르면 PC가 켜져 있는 동안 협업실의 새 업무를 확인하고, 이 PC의 AI 프로그램으로 처리합니다.';
    $('#mine-title').classList.toggle('hidden', !mine.length);
    $('#cards').replaceChildren(...mine.map(card));
    $('#elsewhere-title').classList.toggle('hidden', !away.length);
    $('#elsewhere').replaceChildren(...away.map(awayRow));
    $('#elsewhere').classList.toggle('hidden', !away.length);
    const spare = $('#unused');
    spare.classList.toggle('hidden', !unused.length);
    spare.replaceChildren(el('span', 'muted', '안 쓰는 비서'), ...unused.map(addButton));
    if (spot) {
      const t = page.querySelector(`#${spot[1]} [data-role="${spot[0]}"]`);
      const b = spot[2] < 0 ? t : t?.querySelectorAll('button')[spot[2]];
      if (b) b.focus({ preventScroll: true });
    }
    linked = v.rows.filter((r) => r.state !== 'none');
    $('#cut-all').classList.toggle('hidden', !linked.length);
    $('#cut-all-text').textContent = `이 PC에 연결된 비서 ${linked.length}명`;
  });

  ieum.on('busy', (d) => { $('#foot').textContent = (d && d.text) || ''; });

  ieum.on('logs', (lines) => {
    const key = JSON.stringify(lines);
    if (key === lastLogs) return;
    lastLogs = key;
    const list = $('#log');
    if (!lines.length) {
      list.replaceChildren(el('li', 'wait', '아직 기록이 없습니다'));
      return;
    }
    list.replaceChildren(...lines.map((l) => {
      const li = el('li', 'line ' + l.tone);
      li.append(el('span', 'time', l.at), el('span', 'who ' + l.scope, l.label), el('span', 'text', l.text));
      li.title = l.text;
      return li;
    }));
  });

  function askLogs() { send({ cmd: 'logs', polls: $('#polls').checked }); }

  // ── 실행 도구 ──
  const button = (text, fn, cls) => {
    const b = el('button', cls || 'small', text);
    b.type = 'button';
    b.addEventListener('click', fn);
    return b;
  };
  let toolBusy = false, tools = null;

  function toolRow(t) {
    const li = el('li', 'row');
    const who = el('div', 'who');
    const about = t.installed ? [t.version && 'v' + t.version, PAID.includes(t.id) && '유료', t.used.length ? t.used.join('·') + ' 사용' : t.id === 'node' ? '도구 설치에 필요' : '쓰는 비서 없음'] : ['설치 안 됨', PAID.includes(t.id) && '유료 구독이나 API 키 필요'];
    who.append(el('b', null, t.name), el('span', 'muted', about.filter(Boolean).join(' · ')));
    who.title = t.path || '';
    const chip = !t.installed ? el('span', 'chip bad', '설치 필요')
      : t.login === 'need' ? el('span', 'chip bad', '로그인 필요')
      : t.login === 'ok' ? el('span', 'chip ok', '준비됨') : el('span', 'chip', '설치됨');
    const side = el('span', 'side');
    if (t.id === 'node') side.append(button(t.installed ? '업데이트' : '설치', () => send({ cmd: 'install_node' })));
    else if (!t.installed) side.append(button('설치', () => send({ cmd: 'install', cli: t.id })));
    else {
      side.append(button(t.id === 'gemini' ? 'API 키' : t.login === 'ok' ? '계정 바꾸기' : '로그인', () => login(t.id)));
      side.append(button('업데이트', () => send({ cmd: 'upgrade', cli: t.id })));
    }
    for (const b of side.children) b.disabled = toolBusy;
    li.append(who, chip, side);
    return li;
  }
  function drawTools() { if (tools) $('#tools').replaceChildren(...tools.map(toolRow)); }
  function toolSaid(text, ok) {
    $('#tool-said').textContent = text;
    $('#tool-said').className = 'said ' + (ok === undefined ? '' : ok ? 'ok' : 'bad');
  }
  ieum.on('tools', (v) => { tools = v; drawTools(); });
  ieum.on('tool_start', (text) => {
    toolBusy = true;
    show('tools');
    drawTools();
    toolSaid(text);
    $('#tool-term').replaceChildren();
    $('#tool-term').classList.add('hidden');
  });
  ieum.on('tool_log', (l) => { $('#tool-term').classList.remove('hidden'); addLog($('#tool-term'), l); });
  ieum.on('tool_end', (d) => { toolBusy = false; drawTools(); toolSaid(d.text, d.ok); });

  // ── 설정 ──
  const EVERY = [[60, '1분'], [180, '3분'], [300, '5분'], [600, '10분'], [900, '15분'], [1800, '30분'], [3600, '1시간'], [10800, '3시간']];
  const LIMIT = [[300, '5분'], [900, '15분'], [1800, '30분'], [3600, '1시간'], [7200, '2시간']];
  const every = (s) => (EVERY.find(([v]) => v === s) || [0, s % 60 ? s + '초' : s / 60 + '분'])[1];
  const checks = {};

  function choose(list, value, name) {
    const s = el('select');
    s.name = name;
    const all = list.some(([v]) => v === value) ? list : [...list, [value, every(value)]];
    for (const [v, t] of all) {
      const o = el('option', null, t);
      o.value = v;
      o.selected = v === value;
      s.append(o);
    }
    return s;
  }

  function setRow(r) {
    const li = el('li');
    li.dataset.role = r.role;
    const d = el('details', 'set');
    const sum = el('summary');
    const keys = r.key === null ? '키 확인 불가' : r.key ? '키 있음' : '키 없음';
    sum.append(el('b', null, r.label), el('span', 'muted', r.configured
      ? (r.enabled && r.runner && r.runner !== 'pc'
        ? ['이 PC는 쉼', RUNNER[r.runner] + '이 맡음', keys]
        : [r.enabled ? '사용' : '꺼짐', r.cli || '직접 지정한 명령', '확인 ' + every(r.interval_seconds) + '마다', keys]).join(' · ')
      : '이 PC에 연결하지 않음'));
    d.append(sum);
    const setup = button(r.configured ? '다시 설정' : '연결하기', () => send({ cmd: 'setup_role', role: r.role }));
    setup.title = '실행 도구 바꾸기 · 협업실 승인 · 이음 등록';
    const acts = el('div', 'side wrap');
    if (r.configured) {
      const f = el('form', 'fields');
      const box = (name, on, text) => {
        const l = el('label', 'check'), c = el('input');
        c.type = 'checkbox';
        c.name = name;
        c.checked = on;
        l.append(c, text);
        return l;
      };
      const field = (text, node) => { const l = el('label', 'field', text); l.append(node); return l; };
      f.append(
        box('enabled', r.enabled, '이 비서 사용'),
        box('fallback', r.fallback, '이 도구가 막히면 다른 도구로 대신 실행'),
        field('확인 간격', choose(EVERY, r.interval_seconds, 'every')),
        field('한 작업 제한 시간', choose(LIMIT, r.timeout_seconds, 'limit')),
      );
      const who = el('p', 'muted wide', r.runner && r.runner !== 'pc'
        ? `지금은 ${RUNNER[r.runner]}이 맡아 이 PC는 쉽니다. `
        : '확인 간격은 협업실과 같은 값입니다. 여기서 바꾸면 협업실에도 바뀝니다. ');
      who.append(button('협업실에서 실행 방식 바꾸기', () => send({ cmd: 'open_room' }), 'link'));
      f.append(who);
      const save = el('button', 'primary small', '저장');
      f.append(save);
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        send({
          cmd: 'save_role', role: r.role, enabled: f.enabled.checked, fallback: f.fallback.checked,
          interval_seconds: Number(f.every.value), timeout_seconds: Number(f.limit.value),
        });
      });
      d.append(f);
      acts.append(button('연결 시험', () => { said(r.label + ' 연결 시험 중…'); send({ cmd: 'check_role', role: r.role }); }));
    }
    acts.append(setup, button('키 직접 넣기', () => askSecret({
      title: r.label + ' 키', note: '협업실에서 발급한 키를 붙여 넣습니다. Windows 자격 증명 관리자에만 저장합니다.',
      kinds: [['rest', '조회 키'], ['mcp', 'MCP 키']],
      onSave: (key, kind) => send({ cmd: 'set_key', role: r.role, mcp: kind === 'mcp', key }),
    })));
    if (r.key || r.mcp) {
      acts.append(button('연결 끊기', () => askForget(r.role, [r.label], !r.enabled || (r.runner && r.runner !== 'pc')), 'small danger'));
    }
    d.append(acts);
    const c = checks[r.role];
    if (c) d.append(el('p', 'said ' + (c.ok ? 'ok' : 'bad'), c.text));
    li.append(d);
    return li;
  }

  let settings = null;
  function drawSettings() {
    if (!settings) return;
    const open = new Set([...document.querySelectorAll('#sets details[open]')].map((d) => d.parentElement.dataset.role));
    $('#sets').replaceChildren(...settings.roles.map(setRow));
    for (const li of document.querySelectorAll('#sets > li')) $('details', li).open = open.has(li.dataset.role);
    $('#autostart').checked = settings.autostart;
    $('#origin').value = settings.origin;
    $('#site-line').classList.toggle('hidden', settings.site_key === null);
    $('#site-state').textContent = settings.site_key ? '저장됨 · ChatGPT에 있는 협업실에 들어갈 때 씁니다' : '없음 · 넣어야 협업실에 들어갑니다';
    $('#site-change').textContent = settings.site_key ? '바꾸기' : '넣기';
    $('#version').textContent = 'v' + settings.version;
    $('#config-path').textContent = settings.config_path;
    if (settings.error) said(settings.error, false);
  }
  function said(text, ok) {
    $('#foot').textContent = text;
    $('#foot').title = text;
    $('#foot').className = 'grow ' + (ok === false ? 'bad' : '');
  }
  ieum.on('settings', (v) => { settings = v; drawSettings(); });
  ieum.on('said', (d) => { said(d.text, d.ok); if (tab === 'tools') toolSaid(d.text, d.ok); });
  ieum.on('checked', (d) => { checks[d.role] = d; said(`${LABEL[d.role]} · ${d.text}`, d.ok); drawSettings(); });
  ieum.on('tab', (t) => show(t));
  $('#tools-refresh').addEventListener('click', () => { toolSaid('다시 찾는 중…'); send({ cmd: 'tools' }); setTimeout(() => { if (!toolBusy) toolSaid(''); }, 4000); });
  $('#autostart').addEventListener('change', (e) => send({ cmd: 'autostart', on: e.target.checked }));
  $('#origin-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const origin = $('#origin').value.trim();
    if (settings && origin.replace(/\/+$/, '') === settings.origin) return said('지금 쓰는 주소와 같습니다');
    said('설치 창에서 새 협업실의 승인을 받으면 주소가 바뀝니다');
    send({ cmd: 'change_origin', origin });
  });
  $('#site-change').addEventListener('click', () => askSecret({
    title: '사이트 출입 열쇠', note: 'ChatGPT가 만들어 준 열쇠를 붙여 넣습니다. 맞는지 확인한 뒤 Windows 자격 증명 관리자에만 저장합니다. 만드는 문구는 비서 → 다시 연결 창에 있습니다.',
    page: 'ChatGPT 열기', onPage: () => send({ cmd: 'open_chatgpt' }), onSave: (key) => send({ cmd: 'site_key', key }),
  }));
  $('#check-update').addEventListener('click', () => { said('새 버전 확인 중…'); send({ cmd: 'check_update' }); });
  $('#open-config').addEventListener('click', () => send({ cmd: 'open_config' }));

  const TABS = ['roles', 'tools', 'settings', 'logs'];
  function show(next) {
    if (!TABS.includes(next)) return;
    const moved = tab !== next;
    tab = next;
    for (const t of TABS) {
      $('#tab-' + t).setAttribute('aria-selected', String(t === next));
      $('#page-' + t).classList.toggle('hidden', t !== next);
    }
    clearInterval(logTimer);
    if (next === 'logs') {
      askLogs();
      logTimer = setInterval(askLogs, 5000);
    }
    if (moved && next === 'tools') send({ cmd: 'tools' });
    if (moved && next === 'settings') send({ cmd: 'settings' });
  }

  for (const t of TABS) $('#tab-' + t).addEventListener('click', () => show(t));
  $('#polls').addEventListener('change', askLogs);
  $('#logs-refresh').addEventListener('click', askLogs);
  $('#update-go').addEventListener('click', () => {
    $('#update-go').disabled = true;
    send({ cmd: 'update' });
    setTimeout(() => { $('#update-go').disabled = false; }, 15000);
  });
  $('#cut-all-go').addEventListener('click', () => askForget(null, linked.map((r) => r.label), linked.every((r) => r.state === 'rest')));
  $('#pause').addEventListener('click', () => send({ cmd: paused ? 'resume' : 'pause' }));
  $('#logs').addEventListener('click', () => send({ cmd: 'open_logs' }));
  $('#room').addEventListener('click', () => send({ cmd: 'open_room' }));
  $('#welcome-go').addEventListener('click', () => send({ cmd: 'reconnect' }));
  const check = () => {
    if ($('#check').disabled) return;
    send({ cmd: 'check_now' });
    $('#foot').textContent = '지금 확인을 요청했습니다';
  };
  $('#check').addEventListener('click', check);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5') check();
    if (e.ctrlKey && TABS[e.key - 1]) show(TABS[e.key - 1]);
  });
})();
