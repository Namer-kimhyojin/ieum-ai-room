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
  window.LABEL = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
  window.CLI = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };
  // 고치기 버튼: 오류 줄 옆에 붙음
  window.fixButton = (fix) => {
    if (!fix || fix.fix === 'none') return null;
    const name = { reconnect: '다시 연결', open_room: '협업실 열기', install_cli: '설치', login: '로그인' }[fix.fix];
    const b = el('button', 'small', name);
    b.addEventListener('click', () => {
      if (fix.fix === 'install_cli') send({ cmd: 'install', cli: fix.cli });
      else if (fix.fix === 'login') send({ cmd: 'login', cli: fix.cli });
      else if (fix.fix === 'open_room') send({ cmd: 'open_room' });
      else if (!(window.beforeReconnect && window.beforeReconnect())) send({ cmd: 'reconnect' });
    });
    return b;
  };
  document.addEventListener('contextmenu', (e) => e.preventDefault());
  document.addEventListener('keydown', (e) => { if (e.key === 'F5' || (e.ctrlKey && e.key === 'r')) e.preventDefault(); });
  window.addEventListener('load', () => send({ cmd: 'ready' }));
})();
