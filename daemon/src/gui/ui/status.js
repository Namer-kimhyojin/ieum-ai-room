// 상태 창: 비서 카드 + 활동 기록. 프로그램이 2초마다 'status'를, 요청하면 'logs'를 보냄
(function () {
  const WORD = { ok: '조회 중', busy: '작업 중', off: '꺼짐', error: '오류', hold: '대기', paused: '일시 중지', none: '안 씀' };
  let paused = false, tab = 'roles', logTimer = null, lastLogs = '';

  function badge(state) {
    return el('span', 'badge ' + state, WORD[state] || state);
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
    if (r.state === 'none') return li;
    const facts = el('dl', 'facts');
    const fact = (k, v, cls) => {
      if (!v) return;
      facts.append(el('dt', null, k));
      const d = el('dd', cls || null, v);
      d.title = v;
      facts.append(d);
    };
    fact('최근 확인', r.last || '아직 없음');
    fact('최근 처리', r.run || '아직 없음', r.run_failed ? 'bad' : null);
    li.append(facts);
    if (['error', 'off', 'hold'].includes(r.state)) {
      const p = el('p', 'problem', r.text);
      p.title = r.full;
      li.append(p);
    }
    const fb = fixButton(r.fix);
    if (fb) {
      const act = el('div', 'act');
      act.append(fb);
      li.append(act);
    }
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
    const list = $('#cards');
    // 쓰는 비서를 먼저, 안 쓰는 비서는 뒤로
    const rows = [...v.rows].sort((a, b) => (a.state === 'none') - (b.state === 'none'));
    list.replaceChildren(...rows.map(card));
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

  function show(next) {
    tab = next;
    for (const t of ['roles', 'logs']) {
      $('#tab-' + t).setAttribute('aria-selected', String(t === next));
      $('#page-' + t).classList.toggle('hidden', t !== next);
    }
    clearInterval(logTimer);
    if (next === 'logs') {
      askLogs();
      logTimer = setInterval(askLogs, 5000);
    }
  }

  $('#tab-roles').addEventListener('click', () => show('roles'));
  $('#tab-logs').addEventListener('click', () => show('logs'));
  $('#polls').addEventListener('change', askLogs);
  $('#logs-refresh').addEventListener('click', askLogs);
  $('#update-go').addEventListener('click', () => {
    $('#update-go').disabled = true;
    send({ cmd: 'update' });
    setTimeout(() => { $('#update-go').disabled = false; }, 15000);
  });
  $('#pause').addEventListener('click', () => send({ cmd: paused ? 'resume' : 'pause' }));
  $('#logs').addEventListener('click', () => send({ cmd: 'open_logs' }));
  $('#room').addEventListener('click', () => send({ cmd: 'open_room' }));
  const check = () => {
    if ($('#check').disabled) return;
    send({ cmd: 'check_now' });
    $('#foot').textContent = '지금 확인을 요청했습니다';
  };
  $('#check').addEventListener('click', check);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F5') check();
    if (e.ctrlKey && (e.key === '1' || e.key === '2')) show(e.key === '1' ? 'roles' : 'logs');
  });
})();
