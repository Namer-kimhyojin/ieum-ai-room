// 상태 창: 비서 다섯 줄 + 고치기 버튼. 프로그램이 2초마다 'status'를 보냄
(function () {
  const WORD = { ok: '조회 중', busy: '작업 중', off: '꺼짐', error: '오류', paused: '일시 중지', none: '이 PC에서 안 씀' };
  let paused = false;

  ieum.on('status', (v) => {
    $('#title').textContent = v.title;
    $('#look').className = 'dot ' + v.look;
    paused = !!v.paused;
    $('#pause').textContent = paused ? '다시 시작' : '일시 중지';
    $('#check').disabled = paused;
    const n = $('#notice');
    n.classList.toggle('hidden', !v.notice);
    n.textContent = v.notice || '';
    const list = $('#rows');
    list.textContent = '';
    for (const r of v.rows) {
      const li = el('li', 'row ' + r.state);
      li.append(el('span', 'dot ' + r.state), el('span', 'name', r.label));
      const text = ['ok', 'busy', 'none'].includes(r.state) ? WORD[r.state] : r.state === 'off' ? r.text : `${WORD[r.state]} · ${r.text}`;
      const note = el('span', 'note', text);
      note.title = r.full;
      li.append(note);
      const side = el('span', 'side');
      if (r.last) side.append(el('span', 'muted', r.last));
      const fb = fixButton(r.fix);
      if (fb) side.append(fb);
      li.append(side);
      list.appendChild(li);
    }
  });
  ieum.on('busy', (d) => { $('#foot').textContent = (d && d.text) || ''; });

  $('#pause').addEventListener('click', () => send({ cmd: paused ? 'resume' : 'pause' }));
  $('#logs').addEventListener('click', () => send({ cmd: 'open_logs' }));
  $('#room').addEventListener('click', () => send({ cmd: 'open_room' }));
  $('#check').addEventListener('click', () => {
    send({ cmd: 'check_now' });
    $('#foot').textContent = '지금 확인을 요청했습니다';
  });
})();
