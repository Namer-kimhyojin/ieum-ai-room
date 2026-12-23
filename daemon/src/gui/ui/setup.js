// 설치 창: ① 비서 고르기 → ② 협업실 승인 → ③ 완료
(function () {
  let page = 1, rows = [], timer = null, left = 0, results = [], doneOk = null, initial = null, failText = '', warnings = [], waiting = false, site = 'ok', room = 'ok';
  const STEP_TEXT = { 4: '설정 저장', 5: '협업실 승인', 6: '비서에게 이음 알려 주기', 7: '연결 확인', 8: '컴퓨터를 켜면 저절로 시작', 9: '마무리' };
  // 비서마다 무엇으로 로그인하는지. 예) 듀엣 → Claude 계정
  const ACCOUNT = { claude: 'Claude 계정', codex: 'ChatGPT 계정', agy: '구글 계정', gemini: 'Gemini API 키', grok: 'Grok 유료 구독', muse: 'Muse 유료 구독' };
  // move: 이 컴퓨터가 지금 다른 협업실에 연결돼 있을 때 { from, roles }
  let have = new Set(), auto = null, move = null;

  function show(n) {
    page = n;
    for (const i of [1, 2, 3]) {
      $('#p' + i).classList.toggle('hidden', i !== n);
      $('#s' + i).className = i === n ? 'on' : i < n ? 'done' : '';
    }
    const next = $('#next');
    next.textContent = n === 3 ? '닫기' : '연결하기';
    next.classList.toggle('hidden', n === 2);
    $('#cancel').classList.toggle('hidden', n === 3);
    $('#add-more').classList.toggle('hidden', n !== 3);
    refreshNext();
  }

  // 고른 비서의 도구 중 설치·로그인할 것. '다음'을 누르기 전에 무엇을 할지 보여 준다
  function plan() {
    const on = new Set(picked());
    const used = rows.filter((r) => on.has(r.role));
    const names = (list) => [...new Set(list.map((r) => CLI[r.cli]))];
    return {
      install: names(used.filter((r) => !r.installed)),
      login: [...new Set(used.filter((r) => !r.installed || r.login === 'need').map((r) => ACCOUNT[r.cli]))],
      paid: names(used.filter((r) => PAID.includes(r.cli) && r.login !== 'ok')),
    };
  }
  function drawPlan() {
    const p = plan(), box = $('#plan');
    const lines = [];
    if (p.install.length) lines.push(`설치: ${p.install.join(', ')}`);
    if (p.login.length) lines.push(`로그인: ${p.login.join(', ')}`);
    box.classList.toggle('hidden', !lines.length);
    box.textContent = lines.length ? `‘연결하기’를 누르면 알아서 진행합니다 · ${lines.join(' · ')}${p.paid.length ? ` (${p.paid.join(', ')}는 유료)` : ''}` : '';
    return lines.length > 0;
  }

  // 코드를 받기 전(도구 설치·로그인 중)에는 코드 칸과 입력 안내를 감춘다
  function preparing(on) {
    $('#p2').classList.toggle('prep', on);
    $('#code-title').textContent = on ? '프로그램을 준비하고 있습니다' : '협업실 화면에도 이 코드가 보이나요?';
  }

  function picked() {
    return [...document.querySelectorAll('#rows input[type=checkbox]')].filter((c) => c.checked).map((c) => c.dataset.role);
  }
  function refreshNext() {
    const next = $('#next');
    if (page === 1) {
      next.disabled = picked().length === 0 || rows.length === 0 || site !== 'ok' || room !== 'ok';
      drawPlan();
      drawPicks();
      drawReady();
    }
    else next.disabled = false;
  }

  // 비서 카드: 누르면 그 비서 하나만 고른다. 여러 비서는 ‘자세히 고르기’의 체크로 고른다
  function pickOnly(role) {
    for (const c of document.querySelectorAll('#rows input[type=checkbox]')) c.checked = c.dataset.role === role;
    refreshNext();
  }
  // 이 PC에서 바로 되는 비서: 본래 AI가 설치·로그인돼 있고 아직 연결하지 않은 것. 피클은 앱에서 일하는 것이 기본이라 뺀다
  const ready = () => rows.filter((r) => r.native && r.installed && r.login === 'ok' && r.role !== 'pickle' && !have.has(r.role)).map((r) => r.role);
  function drawReady() {
    const list = move ? together(auto?.role ? [auto.role] : ready()) : ready();
    $('#ready').classList.toggle('hidden', !list.length || page !== 1);
    const who = list.map((r) => LABEL[r]).join(', ');
    $('#ready-title').textContent = move ? `이 컴퓨터는 지금 다른 협업실(${move.from.replace('https://', '')})에 연결돼 있습니다` : '이 컴퓨터에서 바로 되는 비서';
    $('#ready-who').textContent = move ? `함께 옮길 비서: ${who}. 옮기면 앞 협업실에서는 일하지 않습니다` : who;
    $('#ready-go').textContent = move ? '이 협업실로 옮기기' : '한 번에 연결하기';
    $('#ready-go').disabled = site !== 'ok' || !rows.length;
    $('#pick-title').textContent = list.length ? '하나만 고르려면' : '어떤 비서를 연결할까요?';
  }
  // 한 컴퓨터는 협업실 하나에만 연결한다. 옮길 때는 쓰던 비서도 함께 옮긴다
  const together = (roles) => [...new Set([...roles, ...(move?.roles || [])])];
  function begin(roles) {
    if (move) roles = together(roles || picked());
    move = auto = null;
    if (roles) for (const c of document.querySelectorAll('#rows input[type=checkbox]')) c.checked = roles.includes(c.dataset.role);
    results = [];
    warnings = [];
    failText = '';
    send({ cmd: 'choose', roles: picked(), cli: clis() });
    send({ cmd: 'start' });
    $('#left').textContent = '실행 도구를 확인하는 중…';
    preparing(true);
    show(2);
    progress(4);
  }
  // 설치 파일이 열어 준 창: 누르지 않아도 바로 시작한다. 할 일은 협업실의 ‘연결 승인’ 하나만 남는다
  function maybeAuto() {
    if (!auto || move || page !== 1 || site !== 'ok' || room !== 'ok' || !rows.length) return;
    const roles = auto.role ? [auto.role] : ready();
    auto = null;
    if (roles.length) begin(roles);
  }
  function drawPicks() {
    if (!rows.length) return;
    const on = picked(), box = $('#picks'), at = document.activeElement?.dataset?.pick;
    box.replaceChildren(...rows.map((r, i) => {
      const b = el('button', 'pick');
      const mine = on.includes(r.role);
      b.type = 'button';
      b.dataset.pick = r.role;
      b.dataset.role = r.role;
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', String(mine));
      b.tabIndex = mine || (!on.length && i === 0) ? 0 : -1;
      const who = el('span', 'who');
      who.append(el('b', null, r.label), el('span', 'muted', r.native ? ACCOUNT[r.cli] : `${ACCOUNT[r.cli]}으로 대신`));
      b.append(el('span', 'face', r.label[0]), who);
      if (have.has(r.role)) b.append(el('span', 'chip ok', '연결됨'));
      b.addEventListener('click', () => pickOnly(r.role));
      return b;
    }));
    if (at) $(`#picks [data-pick="${at}"]`)?.focus();
  }

  function chipFor(r) {
    if (!r.installed) return el('span', 'chip bad', '설치 필요');
    if (r.login === 'need') return el('span', 'chip bad', '로그인 필요');
    if (r.login === 'ok') return el('span', 'chip ok', '준비됨');
    return el('span', 'chip', '설치됨');
  }

  function renderRows() {
    const list = $('#rows');
    const keep = new Set(picked());
    const first = list.querySelector('.wait');
    list.textContent = '';
    for (const r of rows) {
      const li = el('li', 'row');
      const box = el('input');
      box.type = 'checkbox';
      box.dataset.role = r.role;
      box.checked = first ? (initial || []).includes(r.role) : keep.has(r.role);
      box.addEventListener('change', refreshNext);
      const sel = el('select');
      sel.dataset.role = r.role;
      for (const k of Object.keys(CLI)) {
        const o = el('option', null, CLI[k]);
        o.value = k;
        o.selected = k === r.cli;
        sel.appendChild(o);
      }
      sel.addEventListener('change', () => send({ cmd: 'choose', roles: picked(), cli: clis() }));
      const side = el('span', 'side');
      side.append(chipFor(r));
      const fb = fixButton(r.fix);
      if (fb) side.append(fb);
      const name = el('span', 'name', r.label);
      const mid = el('span', 'side');
      mid.append(sel);
      const who = el('span', 'by ' + (r.native ? 'own' : 'sub'), r.native ? '본래 AI' : `${r.label} 대신 ${CLI[r.cli]}가 답합니다`);
      who.title = r.native
        ? `${CLI[r.cli]}는 ${r.label} 자신의 AI입니다`
        : `${CLI[r.cli]}가 ${r.label}의 역할 지침을 받아 답합니다. ${CLI[r.cli]} 사용 한도를 씁니다`;
      mid.append(who);
      li.append(box, name, mid, side);
      list.appendChild(li);
    }
    refreshNext();
  }

  function clis() {
    const out = {};
    for (const s of document.querySelectorAll('#rows select')) out[s.dataset.role] = s.value;
    return out;
  }

  function tick() {
    if (left <= 0) return;
    left -= 1;
    const m = Math.floor(left / 60), s = String(left % 60).padStart(2, '0');
    $('#left').textContent = left > 0 ? `${m}:${s} 안에 승인하세요` : '';
  }

  function progress(n) {
    const ul = $('#progress');
    ul.textContent = '';
    for (const k of Object.keys(STEP_TEXT).map(Number)) {
      ul.appendChild(el('li', k < n ? 'done' : k === n ? 'now' : '', STEP_TEXT[k]));
    }
  }

  function renderResults() {
    $('#result').textContent = failText || (doneOk ? `${results.map((r) => LABEL[r.role] || r.role).join('·')} 연결이 끝났습니다. 이제 컴퓨터가 켜져 있으면 알아서 일합니다.` : '아직 할 일이 남았습니다. 아래 단추를 누르세요.');
    $('#result').className = 'result ' + (doneOk ? 'ok' : 'bad');
    const list = $('#results');
    list.textContent = '';
    for (const r of results) {
      const li = el('li', 'row');
      li.append(el('span', 'mark ' + (r.ok ? 'ok' : 'bad'), r.ok ? '✓' : '✗'), el('span', 'name', LABEL[r.role] || r.role));
      const note = el('span', 'note', r.detail);
      note.title = r.detail;
      li.append(note);
      const side = el('span', 'side');
      const fb = !r.ok && fixButton(r.fix);
      if (fb) side.append(fb);
      li.append(side);
      list.appendChild(li);
    }
    if (!results.length) list.appendChild(el('li', 'wait', '확인한 비서가 없습니다'));
    // 등록 실패 같은 경고는 연결 확인이 성공해도 보여 준다 (예: codex ieum_dots 등록 실패)
    $('#warnings').replaceChildren(...warnings.map((w) => el('li', null, w)));
    const bad = !doneOk || warnings.length > 0;
    $('#retry').classList.toggle('hidden', !bad);
    if (bad) $('#logbox').open = true;
  }

  ieum.on('rows', (d) => { rows = d.rows || []; if (initial === null) initial = d.picked || []; renderRows();
    maybeAuto();
    // 끝 화면에서 로그인을 마치면 그 도구를 쓰는 비서를 모두 정상으로
    if (page !== 3) return;
    const ready = new Set(rows.filter((r) => r.login === 'ok').map((r) => r.role));
    for (const r of results) if (!r.ok && r.fix && r.fix.fix === 'login' && ready.has(r.role)) Object.assign(r, { ok: true, detail: '로그인됨 · 연결 정상' });
    doneOk = !failText && results.length > 0 && results.every((r) => r.ok);
    renderResults();
  });
  ieum.on('auto', (d) => { auto = d || {}; maybeAuto(); });
  ieum.on('move', (d) => { move = d || null; refreshNext(); });
  ieum.on('have', (d) => { have = new Set(d || []); refreshNext(); });
  ieum.on('log', (line) => { $('#logbox').classList.remove('hidden'); addLog($('#term'), line); });
  ieum.on('warnings', (d) => { warnings = d || []; if (page === 3) renderResults(); });
  ieum.on('failed', (d) => { failText = (d && d.text) || ''; if (page === 3) renderResults(); });
  ieum.on('busy', (d) => {
    const t = (d && d.text) || '';
    $('#busy').textContent = t;
    if (page === 2 && t) $('#left').textContent = t;
    if (page === 3 && t) $('#foot').textContent = t;
  });
  // 새 코드·다시 연결: 화면을 ②로 되돌리고, 새 작업이 ①부터 시작할 때까지 앞 작업의 늦은 결과는 버린다
  function restart(cmd) {
    results = [];
    warnings = [];
    failText = '';
    doneOk = null;
    waiting = true;
    left = 0;
    clearInterval(timer);
    $('#code').textContent = '····-····';
    $('#code').classList.remove('expired');
    $('#new-code').classList.add('hidden');
    $('#left').textContent = '새 코드를 받는 중…';
    preparing(false);
    show(2);
    progress(4);
    send({ cmd });
  }
  window.beforeReconnect = () => { restart('reconnect'); return true; };

  ieum.on('event', (e) => {
    if (waiting && e.type === 'step' && e.n === 1) waiting = false;
    if (waiting) return;
    if (e.type === 'step') {
      if (e.n >= 4 && page === 1) show(2);
      preparing(e.n < 5);
      if (e.n === 3 && !left) $('#left').textContent = '실행 도구 확인 중… 로그인 창이 열리면 로그인을 마치세요';
      if (e.n === 5 && !left) $('#left').textContent = '확인 코드를 받는 중…';
      progress(e.n);
    } else if (e.type === 'prepare') {
      $('#left').textContent = e.text;
    } else if (e.type === 'pair_code') {
      $('#code').textContent = e.code;
      $('#code').classList.remove('expired');
      $('#new-code').classList.add('hidden');
      $('#open-room').classList.remove('hidden');
      left = e.expires_in;
      clearInterval(timer);
      timer = setInterval(tick, 1000);
      tick();
    } else if (e.type === 'pair_expired') {
      clearInterval(timer);
      $('#code').classList.add('expired');
      $('#left').textContent = '확인 코드가 만료됐습니다';
      $('#new-code').classList.remove('hidden');
    } else if (e.type === 'role') {
      results.push(e);
    } else if (e.type === 'done') {
      doneOk = e.ok;
      clearInterval(timer);
      if (!$('#code').classList.contains('expired')) { show(3); renderResults(); }
    }
  });
  ieum.on('approve', (d) => {
    const svg = qrSvg(d.url || '');
    $('#phone-qr').innerHTML = svg;
    $('#phone').classList.toggle('hidden', !svg);
  });
  ieum.on('results_fix', (d) => {
    for (const r of results) r.fix = (d.fix || {})[r.role];
    if (page === 3) renderResults();
  });

  // 협업실 주소를 모르면(설치 프로그램을 직접 받아 연 경우) 주소부터 받는다
  function onRoom(d) {
    const asked = room !== 'ok';
    room = d.state;
    $('#room').classList.toggle('hidden', room === 'ok');
    $('#after-room').classList.toggle('hidden', room !== 'ok');
    $('#room-save').disabled = room === 'checking';
    $('#room-said').textContent = room === 'checking' ? '협업실을 찾는 중…' : d.text || '';
    $('#room-said').className = 'said ' + (d.text ? 'bad' : '');
    if (room === 'need') $('#room-value').focus();
    if (room === 'ok' && asked) send({ cmd: 'detect' });
    refreshNext();
  }
  ieum.on('room', onRoom);
  // 주소를 잘못 넣어 엉뚱한 열쇠를 묻는 경우: 주소부터 다시 받는다
  $('#site-room').addEventListener('click', () => {
    site = 'ok';
    $('#site').classList.add('hidden');
    onRoom({ state: 'need' });
  });
  $('#room-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const url = $('#room-value').value.trim();
    if (url) send({ cmd: 'room', url });
  });

  // ChatGPT Sites 협업실: 사이트 출입 열쇠가 맞아야 다음으로 간다
  ieum.on('site', (d) => {
    const saving = site === 'need' && d.state === 'checking';
    site = d.state;
    if (d.phrase) $('#site-phrase').value = d.phrase;
    if (!saving) $('#site').classList.toggle('hidden', site !== 'need');
    $('#site-save').disabled = site === 'checking';
    $('#site-said').textContent = site === 'checking' ? '열쇠 확인 중…' : d.text || '';
    $('#site-said').className = 'said ' + (site === 'need' && d.text ? 'bad' : '');
    if (site === 'ok') $('#site-value').value = '';
    refreshNext();
    maybeAuto();
  });
  $('#site-copy').addEventListener('click', () => {
    $('#site-phrase').select();
    const ok = document.execCommand('copy');
    $('#site-said').className = 'said';
    $('#site-said').textContent = ok ? '복사했습니다 · ChatGPT에 붙여 넣으세요' : '문구를 골라 Ctrl+C로 복사하세요';
  });
  $('#site-open').addEventListener('click', () => send({ cmd: 'open_chatgpt' }));
  $('#site-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const key = $('#site-value').value.trim();
    if (key) send({ cmd: 'site_key', key });
  });

  $('#next').addEventListener('click', () => {
    if (page === 1) begin();
    else if (page === 3) send({ cmd: 'close' });
  });
  // 방향 키로도 비서를 고른다
  $('#picks').addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    const at = rows.findIndex((r) => r.role === document.activeElement?.dataset?.pick);
    if (!step || at < 0) return;
    e.preventDefault();
    const r = rows[(at + step + rows.length) % rows.length];
    pickOnly(r.role);
    $(`#picks [data-pick="${r.role}"]`).focus();
  });
  $('#ready-go').addEventListener('click', () => begin(auto?.role && move ? [auto.role] : ready()));
  $('#add-more').addEventListener('click', () => { pickOnly(null); show(1); send({ cmd: 'detect' }); });
  $('#cancel').addEventListener('click', () => send({ cmd: 'close' }));
  $('#open-room').addEventListener('click', () => send({ cmd: 'open_room' }));
  $('#new-code').addEventListener('click', () => restart('new_code'));
  $('#again').addEventListener('click', () => { show(1); send({ cmd: 'detect' }); });
  $('#console').addEventListener('click', () => send({ cmd: 'console' }));
  show(1);
})();
