// Owner sign-in page for IEUM_AUTH=passkey. Served as /login, /login.js, /login.css
// (no inline script or style, to keep the site's Content-Security-Policy).
const loginPage = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>이음 · 로그인</title>
<link rel="stylesheet" href="/login.css">
<script src="/login.js" defer></script>
</head>
<body>
<main class="card">
  <h1>이음 AI 협업실</h1>
  <p class="lead" id="lead">로그인 상태를 확인하는 중입니다.</p>
  <section id="signin" hidden>
    <button type="button" id="signin-button">패스키로 로그인</button>
    <p class="hint">지문, 얼굴 인식, PIN 또는 휴대폰으로 확인합니다.</p>
    <button type="button" class="link" id="show-setup">새 기기 추가 · 설정 코드 사용</button>
  </section>
  <section id="setup" hidden>
    <label for="code">설정 코드</label>
    <input id="code" autocomplete="one-time-code" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX">
    <label class="check" id="reset-row" hidden><input type="checkbox" id="reset"> 패스키를 잃어버렸어요 · 기존 패스키·로그인 모두 끊기</label>
    <p class="hint" id="reset-hint" hidden>켜면 이 기기만 남습니다. 예: 잃어버린 휴대폰의 패스키와 다른 PC의 로그인이 모두 끝납니다.</p>
    <button type="button" id="setup-button">패스키 등록</button>
    <p class="hint">설치할 때 받은 <b>ieum-setup-code.txt</b>의 코드를 넣으세요. 한 번만, 발급 후 24시간 안에 쓸 수 있습니다.</p>
  </section>
  <p class="message" id="message" role="status" aria-live="polite"></p>
</main>
</body>
</html>`;

const loginStyle = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f4f4f8;color:#1d1d29;
  font:16px/1.6 system-ui,-apple-system,"Segoe UI","Malgun Gothic",sans-serif}
.card{width:min(420px,calc(100vw - 32px));background:#fff;border:1px solid #e2e2ea;border-radius:14px;padding:32px}
h1{margin:0 0 8px;font-size:22px;color:#4a49c9}
.lead{margin:0 0 24px;color:#55556a}
label{display:block;font-weight:600;margin-bottom:6px}
input{width:100%;padding:12px;border:1px solid #c9c9d6;border-radius:8px;font:inherit;letter-spacing:.05em;margin-bottom:12px}
button{width:100%;padding:12px;border:0;border-radius:8px;background:#4a49c9;color:#fff;font:inherit;font-weight:600;cursor:pointer}
button:disabled{opacity:.6;cursor:wait}
button.link{background:none;color:#4a49c9;padding:8px 0;font-weight:500;text-decoration:underline}
.hint{font-size:14px;color:#6b6b80;margin:10px 0 0}
label.check{display:flex;gap:8px;align-items:flex-start;font-weight:500;margin:0 0 8px}
label.check input{width:auto;margin:5px 0 0}
#reset-hint{margin:0 0 12px}
.message{min-height:1.6em;margin:16px 0 0;font-size:14px;color:#b42318}
.message.ok{color:#18794e}
`;

const loginScript = `
(() => {
  const $ = (id) => document.getElementById(id);
  const next = new URLSearchParams(location.search).get('next') || '/room';
  const bytes = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const text = (b) => { let s = ''; for (const v of new Uint8Array(b)) s += String.fromCharCode(v); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
  const say = (msg, ok) => { $('message').textContent = msg || ''; $('message').className = ok ? 'message ok' : 'message'; };
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || '잠시 후 다시 시도하세요.');
    return data;
  }
  const busy = (button, on) => { button.disabled = on; };
  // setup: show the setup-code form. registered: a passkey exists, so this adds a device.
  function show(registered, setup = !registered) {
    $('signin').hidden = setup;
    $('setup').hidden = !setup;
    $('reset-row').hidden = !registered;
    $('reset-hint').hidden = !registered;
    $('lead').textContent = !setup
      ? '등록한 패스키로 로그인하세요.'
      : registered
        ? '새 기기를 추가합니다. 설정 코드로 패스키를 등록하세요.'
        : '처음 한 번, 설정 코드로 패스키를 등록하세요.';
  }
  const done = (to) => { say('로그인했습니다. 이동합니다.', true); location.replace(to || next); };
  async function register() {
    const button = $('setup-button');
    const code = $('code').value.trim();
    if (!code) return say('설정 코드를 넣으세요.');
    const reset = !$('reset-row').hidden && $('reset').checked;
    if (reset && !confirm('이 기기만 남기고 다른 패스키와 로그인을 모두 끊습니다. 계속할까요?')) return;
    busy(button, true); say('');
    try {
      const { id, publicKey } = await post('/auth/register/options', { code });
      publicKey.challenge = bytes(publicKey.challenge);
      publicKey.user.id = bytes(publicKey.user.id);
      publicKey.excludeCredentials = publicKey.excludeCredentials.map((c) => ({ ...c, id: bytes(c.id) }));
      const cred = await navigator.credentials.create({ publicKey });
      const result = await post('/auth/register/verify', {
        id, code, next, reset,
        credential: { id: cred.id, clientDataJSON: text(cred.response.clientDataJSON), attestationObject: text(cred.response.attestationObject) },
      });
      done(result.next);
    } catch (e) {
      say(e.name === 'NotAllowedError' ? '등록을 취소했거나 시간이 지났습니다. 다시 시도하세요.' : e.message);
    } finally { busy(button, false); }
  }
  async function signin() {
    const button = $('signin-button');
    busy(button, true); say('');
    try {
      const { id, publicKey } = await post('/auth/login/options');
      publicKey.challenge = bytes(publicKey.challenge);
      publicKey.allowCredentials = publicKey.allowCredentials.map((c) => ({ ...c, id: bytes(c.id) }));
      const cred = await navigator.credentials.get({ publicKey });
      const result = await post('/auth/login/verify', {
        id, next,
        credential: {
          id: cred.id,
          clientDataJSON: text(cred.response.clientDataJSON),
          authenticatorData: text(cred.response.authenticatorData),
          signature: text(cred.response.signature),
        },
      });
      done(result.next);
    } catch (e) {
      say(e.name === 'NotAllowedError' ? '로그인을 취소했거나 시간이 지났습니다. 다시 시도하세요.' : e.message);
    } finally { busy(button, false); }
  }
  $('setup-button').addEventListener('click', register);
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') register(); });
  $('signin-button').addEventListener('click', signin);
  $('show-setup').addEventListener('click', () => show(true, true));
  if (!window.PublicKeyCredential) { say('이 브라우저는 패스키를 지원하지 않습니다. 최신 Chrome, Edge, Safari를 사용하세요.'); }
  post('/auth/status').then((s) => (s.signed_in ? done() : show(s.registered))).catch((e) => say(e.message));
})();
`;
