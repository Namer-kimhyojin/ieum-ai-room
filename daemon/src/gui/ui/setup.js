// 설치 창: ① 비서 고르기 → ② 협업실 승인 → ③ 완료
(function () {
  let page = 1, rows = [], timer = null, left = 0, results = [], doneOk = null, initial = null, failText = '', warnings = [], waiting = false, warned = false;
  const STEP_TEXT = { 4: '설정 저장', 5: '협업실과 연결', 6: '실행 도구에 이음 등록', 7: '연결 확인', 8: '자동 실행 등록', 9: '정리' };

  function show(n) {
    page = n;
    for (const i of [1, 2, 3]) {
      $('#p' + i).classList.toggle('hidden', i !== n);
      $('#s' + i).className = i === n ? 'on' : i < n ? 'done' : '';
    }
    const next = $('#next');
    next.textContent = n === 3 ? '닫기' : '다음';
    next.classList.toggle('hidden', n === 2);
    $('#cancel').classList.toggle('hidden', n === 3);
    refreshNext();
  }

  // 고른 비서의 도구 중 로그인이 안 된 것 (있으면 한 번 알리고, 다시 누르면 진행)
  function needLogin() {
    const on = new Set(picked());
    return [...new Set(rows.filter((r) => on.has(r.role) && r.installed && r.login === 'need').map((r) => CLI[r.cli]))];
  }

  function picked() {
    return [...document.querySelectorAll('#rows input[type=checkbox]')].filter((c) => c.checked).map((c) => c.dataset.role);
  }
  function refreshNext() {
    const next = $('#next');
    if (page === 1) {
      next.disabled = picked().length === 0 || rows.length === 0;
      warned = false;
      next.textContent = '다음';
    }
    else next.disabled = false;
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
      box.checked = first ? (initial && initial.length ? initial.includes(r.role) : true) : keep.has(r.role);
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
    $('#result').textContent = failText || (doneOk ? '연결을 마쳤습니다. 트레이 아이콘에서 상태를 볼 수 있습니다.' : '일부 비서는 확인이 필요합니다. 줄 옆의 안내대로 고친 뒤 다시 실행하세요.');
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

  ieum.on('rows', (d) => { rows = d.rows || []; if (initial === null) initial = d.picked || []; renderRows(); });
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
      if (e.n === 3 && !left) $('#left').textContent = '실행 도구 확인 중… 로그인 창이 열리면 로그인을 마치세요';
      if (e.n === 5 && !left) $('#left').textContent = '확인 코드를 받는 중…';
      progress(e.n);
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
  ieum.on('results_fix', (d) => {
    for (const r of results) r.fix = (d.fix || {})[r.role];
    if (page === 3) renderResults();
  });

  $('#next').addEventListener('click', () => {
    if (page === 1) {
      const need = needLogin();
      if (need.length && !warned) {
        warned = true;
        $('#busy').textContent = `${need.join(', ')} 로그인이 필요합니다. 로그인하지 않으면 연결은 되지만 일을 처리하지 못합니다.`;
        $('#next').textContent = '그대로 계속';
        return;
      }
      results = [];
      warnings = [];
      failText = '';
      send({ cmd: 'choose', roles: picked(), cli: clis() });
      send({ cmd: 'start' });
      show(2);
      progress(4);
    } else if (page === 3) send({ cmd: 'close' });
  });
  $('#cancel').addEventListener('click', () => send({ cmd: 'close' }));
  $('#open-room').addEventListener('click', () => send({ cmd: 'open_room' }));
  $('#new-code').addEventListener('click', () => restart('new_code'));
  $('#again').addEventListener('click', () => { show(1); send({ cmd: 'detect' }); });
  $('#console').addEventListener('click', () => send({ cmd: 'console' }));
  show(1);
})();
