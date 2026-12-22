// 화면 공통: 프로그램과 주고받기. 프로그램 → ieum.recv({kind, data}), 화면 → send({cmd, ...})
(function () {
  const handlers = {};
  window.ieum = {
    on(kind, fn) { handlers[kind] = fn; },
    recv(msg) { const f = msg && handlers[msg.kind]; if (f) f(msg.data); },
  };
  window.send = (obj) => { if (window.ipc) window.ipc.postMessage(JSON.stringify(obj)); };
  window.$ = (sel, root) => (root || document).querySelector(sel);
  window.el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  };
  // 창 안 제목 표시줄: 이음 표시 · 창 이름 · 최소화 · 닫기. 버튼이 아닌 빈 곳([data-drag])을 끌면 창이 움직인다.
  const bar = el('div', 'titlebar');
  bar.dataset.drag = '';
  const mark = el('span', 'mark');
  mark.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11.5"/><circle class="ring" cx="9.2" cy="12" r="4.6"/><circle class="ring" cx="14.8" cy="12" r="4.6"/></svg>';
  const name = el('span', 'name', document.title);
  const winButton = (act, label, path) => {
    const b = el('button', 'win ' + act);
    b.type = 'button';
    b.setAttribute('aria-label', label);
    b.title = label;
    b.innerHTML = '<svg viewBox="0 0 10 10" aria-hidden="true"><path d="' + path + '"/></svg>';
    b.addEventListener('click', () => send({ cmd: 'window', act }));
    return b;
  };
  bar.append(mark, name, el('span', 'grow'), winButton('minimize', '최소화', 'M1 5.5h8'), winButton('close', '닫기', 'M1 1l8 8M9 1l-8 8'));
  document.body.prepend(bar);
  document.addEventListener('mousedown', (e) => {
    if (e.button !== 0 || !e.target.closest('[data-drag]')) return;
    if (e.target.closest('button, a, input, select, textarea, label, summary, [role="tab"]')) return;
    e.preventDefault();
    send({ cmd: 'window', act: 'drag' });
  });
  window.LABEL = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
  window.CLI = { claude: 'Claude', codex: 'Codex', agy: 'Antigravity', gemini: 'Gemini', grok: 'Grok Build', muse: 'Muse Code' };
  // 구독이나 쓴 만큼 내는 API 키가 있어야 하는 도구
  window.PAID = ['grok', 'muse'];
  // 고치기 버튼: 오류 줄 옆에 붙음
  // setup: 상태 창에서 '다시 연결'은 그 비서만 고른 설치 창으로
  window.fixButton = (fix, setup) => {
    if (!fix || fix.fix === 'none') return null;
    const name = { reconnect: '다시 연결', open_room: '협업실 열기', install_cli: '설치', login: '로그인' }[fix.fix];
    const b = el('button', 'small', name);
    b.addEventListener('click', () => {
      if (fix.fix === 'install_cli') send({ cmd: 'install', cli: fix.cli });
      else if (fix.fix === 'login') login(fix.cli);
      else if (fix.fix === 'open_room') send({ cmd: 'open_room' });
      else if (setup) setup();
      else if (!(window.beforeReconnect && window.beforeReconnect())) send({ cmd: 'reconnect' });
    });
    return b;
  };
  // 로그인: Gemini CLI는 로그인 대신 API 키를 이 창에서 받는다. 나머지는 그 회사 로그인 창이 열린다
  window.login = (cli) => {
    if (cli !== 'gemini') return send({ cmd: 'login', cli });
    askSecret({
      title: 'Gemini API 키', note: '구글 개인 로그인은 지원이 끝나 API 키를 씁니다. 키는 이 PC에만 저장합니다.',
      page: '키 만들기', onPage: () => send({ cmd: 'open_key_page' }), onSave: (key) => send({ cmd: 'gemini_key', key }),
    });
  };
  // 키 입력 창 (값은 화면에 보이지 않고, 저장·취소하면 바로 지움)
  window.askSecret = ({ title, note, page, onPage, kinds, onSave }) => {
    const d = el('dialog', 'ask');
    const f = el('form');
    const input = el('input');
    input.type = 'password';
    input.autocomplete = 'off';
    input.required = true;
    const label = el('label', null, '키');
    label.append(input);
    f.append(el('h2', null, title), el('p', 'muted', note));
    let kind = null;
    if (kinds) {
      kind = el('select');
      for (const [v, t] of kinds) { const o = el('option', null, t); o.value = v; kind.append(o); }
      const kl = el('label', null, '종류');
      kl.append(kind);
      f.append(kl);
    }
    f.append(label);
    const row = el('div', 'side end');
    const btn = (t, cls, fn) => { const b = el('button', cls, t); b.type = 'button'; b.addEventListener('click', fn); return b; };
    if (page) row.append(btn(page, null, onPage), el('span', 'grow'));
    const save = el('button', 'primary', '저장');
    row.append(btn('취소', null, () => d.close()), save);
    f.append(row);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const v = input.value.trim();
      if (!v) return;
      onSave(v, kind && kind.value);
      d.close();
    });
    d.addEventListener('close', () => { input.value = ''; d.remove(); });
    d.append(f);
    document.body.append(d);
    d.showModal();
    input.focus();
  };
  // 확인 창: 되돌릴 수 없는 일 앞에. 처음 초점은 '취소'에 둔다
  window.askSure = ({ title, notes, yes, onYes }) => {
    const d = el('dialog', 'ask');
    const h = el('h2', null, title);
    h.id = 'ask-title';
    d.setAttribute('aria-labelledby', h.id);
    const list = el('ul', 'notes');
    for (const n of notes) list.append(el('li', null, n));
    const row = el('div', 'side end');
    const no = el('button', null, '취소'), go = el('button', 'stop', yes);
    no.addEventListener('click', () => d.close());
    go.addEventListener('click', () => { d.close(); onYes(); });
    row.append(no, go);
    d.addEventListener('close', () => d.remove());
    d.append(h, list, row);
    document.body.append(d);
    d.showModal();
    no.focus();
  };
  // 진행 기록 (최근 300줄, 맨 아래로 따라감)
  window.addLog = (box, line) => {
    box.append(el('div', null, line));
    while (box.childElementCount > 300) box.firstElementChild.remove();
    box.scrollTop = box.scrollHeight;
  };
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('keydown', (e) => { if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) e.preventDefault(); });
  window.addEventListener('load', () => send({ cmd: 'ready' }));
})();
