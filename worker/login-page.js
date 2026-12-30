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
<main>
  <a class="brand" href="/" aria-label="이음 첫 화면"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" aria-hidden="true"><g transform="rotate(-38 12 12)"><path d="M14 6H9a6 6 0 0 0 0 12h1m0-6h4m0-6h1a6 6 0 1 1 0 12h-5"/><path d="M9 12h6"/></g></svg><b>이음</b></a>
  <div class="card">
  <h1>내 협업실</h1>
  <p class="lead" id="lead">로그인 상태를 확인하는 중입니다.</p>
  <button type="button" class="second" id="recheck" hidden>지금 다시 확인</button>
  <section id="signin" hidden>
    <button type="button" id="signin-button">패스키로 로그인</button>
    <p class="hint">이 기기의 지문, 얼굴, PIN으로 확인합니다.</p>
    <div id="phone-signin" hidden>
      <button type="button" class="second" id="signin-phone">휴대폰 QR로 로그인</button>
      <p class="hint">컴퓨터와 휴대폰의 블루투스와 인터넷을 켜 두세요.</p>
    </div>
    <details>
      <summary>로그인이 안 되나요?</summary>
      <ul>
        <li id="phone-first" hidden><b>이 휴대폰이 처음이면</b> 컴퓨터의 QR 아래 ‘이 휴대폰이 처음이에요’를 누르세요. 그 단추가 없으면 로그인된 컴퓨터에서 협업 운영 → 보안 → 내 로그인 → ‘휴대폰 추가 (QR)’를 누르세요. 설정 코드는 없어도 됩니다.</li>
        <li>지문이나 얼굴을 등록한 컴퓨터, 휴대폰에서 여세요.</li>
        <li id="qr-help">휴대폰 QR은 화면에 뜬 QR을 휴대폰 카메라로 찍으면 됩니다.</li>
        <li>처음 쓰는 기기라면 아래에서 먼저 추가하세요.</li>
      </ul>
      <button type="button" class="link" id="show-setup">새 기기 추가 · 설정 코드 사용</button>
    </details>
  </section>
  <section id="setup" hidden>
    <label for="code">설정 코드</label>
    <input id="code" autocomplete="one-time-code" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX">
    <label class="check" id="reset-row" hidden><input type="checkbox" id="reset"> 패스키를 잃어버렸어요 · 기존 패스키·로그인 모두 끊기</label>
    <p class="hint" id="reset-hint" hidden>켜면 이 기기만 남습니다. 예: 잃어버린 휴대폰도 더는 들어오지 못합니다.</p>
    <button type="button" id="setup-button">패스키 등록</button>
    <div id="phone-setup" hidden>
      <button type="button" class="second" id="setup-phone">휴대폰 QR로 등록</button>
    </div>
    <details>
      <summary>코드가 없으면</summary>
      <p><b>Windows 컴퓨터</b>에서 이음 설치 파일을 다시 열고 <b>1</b>을 누르세요. 코드가 들어간 등록 화면이 저절로 열립니다. 새 버전으로 바꿀지 먼저 물으면 <b>y</b>를 누르고, 다 바뀐 뒤 1을 누르세요.</p>
      <a class="get" href="https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd" rel="noopener noreferrer">설치 파일 받기 · Windows</a>
      <p><b>AI로 설치했다면</b> 그 AI에게 “이음 설정 코드를 새로 만들어 줘”라고 말하세요. 설치 폴더에 새 <b>ieum-setup-code.txt</b> 파일이 생깁니다.</p>
      <p>코드는 24시간 안에 한 번만 쓸 수 있습니다. 예전 코드는 쓸 수 없습니다.</p>
    </details>
    <details>
      <summary>등록이 안 되나요?</summary>
      <ul>
        <li><b>다른 기기에 로그인돼 있으면</b> 코드 없이 됩니다. 새 휴대폰은 로그인된 컴퓨터에서 협업 운영 → 보안 → 내 로그인 → ‘휴대폰 추가 (QR)’를 누르세요.</li>
        <li><b>새 컴퓨터는</b> 등록한 휴대폰으로 ‘휴대폰 QR로 로그인’을 한 뒤 협업 운영 → 보안 → 내 로그인 → ‘이 기기 추가’를 누르세요.</li>
        <li id="qr-setup-help"><b>PC에 지문이나 PIN이 없으면</b> ‘휴대폰 QR로 등록’을 누르고, QR을 휴대폰 카메라로 찍으세요. 둘 다 블루투스와 인터넷이 켜져 있어야 합니다.</li>
      </ul>
    </details>
    <button type="button" class="link" id="show-signin" hidden>로그인으로 돌아가기</button>
  </section>
  <p class="message" id="message" role="status" aria-live="polite"></p>
  </div>
</main>
</body>
</html>`;

// 색·글자·간격은 ui/shell.css와 같은 값을 쓴다(이 화면은 /style.css를 부르지 않는다).
const loginStyle = `
:root{--text:#1b2332;--muted:#5a6578;--line:#e3e6ec;--primary:#4a49c9;--soft:#f6f7f9;--shade:#f1f1fd}
*{box-sizing:border-box}
[hidden]{display:none!important}
body{margin:0;background:#fff;color:var(--text);word-break:keep-all;letter-spacing:-.02em;
  font:16px/1.6 Pretendard,"Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif}
main{width:min(440px,100% - 32px);margin:clamp(32px,11vh,112px) auto 64px}
.brand{display:inline-flex;align-items:center;gap:9px;min-height:44px;color:inherit;font-size:22px;text-decoration:none}
.brand svg{width:33px;height:33px;padding:3px;border-radius:11px;background:var(--primary);color:#fff}
.card{margin-top:16px;padding:32px;border:1px solid var(--line);border-radius:14px}
h1{margin:0;font-size:24px;line-height:1.35;letter-spacing:-.035em}
p{margin:0}
.lead{margin:8px 0 24px;color:var(--muted)}
label{display:block;margin-bottom:6px;font-weight:600}
input{width:100%;min-height:52px;margin-bottom:12px;padding:0 14px;border:1px solid #858fa1;border-radius:10px;color:inherit;font:inherit;letter-spacing:.03em}
input::placeholder{color:var(--muted)}
button{width:100%;min-height:52px;padding:8px 16px;border:1px solid var(--primary);border-radius:10px;background:var(--primary);color:#fff;font:inherit;font-size:17px;font-weight:600;letter-spacing:inherit;cursor:pointer}
button:hover{background:#3d3cb0}
#recheck{margin-top:0}
button.second{min-height:48px;margin-top:20px;border-color:#cfd5e0;background:#fff;color:var(--text);font-size:16px}
#setup button.second{margin-top:12px}
button.second:hover{background:var(--soft)}
button.link{width:auto;min-height:44px;padding:0;border:0;background:none;color:var(--primary);font-size:16px;text-decoration:underline;text-underline-offset:4px}
button:disabled{opacity:.6;cursor:wait}
:focus-visible{outline:3px solid #a3a2ee;outline-offset:2px}
.hint{margin-top:8px;color:var(--muted);font-size:14px}
label.check{display:flex;align-items:flex-start;gap:10px;margin:0 0 4px;padding:8px 0;font-weight:500}
label.check input{flex:none;width:20px;min-height:20px;height:20px;margin:3px 0 0;accent-color:var(--primary)}
#reset-hint{margin:0 0 16px 30px}
details{border-top:1px solid var(--line)}
details:first-of-type{margin-top:24px}
summary{display:flex;align-items:center;min-height:52px;font-weight:600;cursor:pointer;list-style:none}
summary::-webkit-details-marker{display:none}
summary::after{content:"";width:8px;height:8px;margin:-4px 6px 0 auto;border:solid #8a94a5;border-width:0 2px 2px 0;transform:rotate(45deg)}
[open]>summary::after{margin-top:4px;transform:rotate(225deg)}
details :is(p,li){color:var(--muted);font-size:15px}
details b{color:var(--text);font-weight:600}
details p,details ul{margin:0 0 12px}
.get{display:inline-flex;align-items:center;min-height:44px;margin:-8px 0 8px;color:var(--primary);font-size:15px;text-underline-offset:4px}
ul{display:grid;gap:8px;padding-left:20px}
.message{margin-top:16px;padding:12px 14px;border-radius:10px;background:#fdf0ef;color:#9b2a1f;font-size:15px}
.message.ok{background:#e6f5ee;color:#14583f}
.message:empty{margin:0;padding:0}
@media (max-width:560px){main{margin-top:24px}.card{padding:24px 20px}}
`;

const loginScript = `
(() => {
  const $ = (id) => document.getElementById(id);
  // 이 협업실 안의 주소만 따라간다. 다른 사이트 주소가 붙어 오면 업무함으로 보낸다.
  const inside = (to) => { try { return to.startsWith('/') && new URL(to, location.origin).origin === location.origin ? to : '/room'; } catch { return '/room'; } };
  const next = inside(new URLSearchParams(location.search).get('next') || '/room');
  const bytes = (s) => Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
  const text = (b) => { let s = ''; for (const v of new Uint8Array(b)) s += String.fromCharCode(v); return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, ''); };
  const say = (msg, ok) => { $('message').textContent = msg || ''; $('message').className = ok ? 'message ok' : 'message'; };
  async function post(path, body) {
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(data.error || '잠시 후 다시 시도하세요.'), { rest: r.status === 503 && data.code === 'storage_limit' });
    return data;
  }
  const busy = (on) => { for (const id of ['signin-button', 'signin-phone', 'setup-button', 'setup-phone']) $(id).disabled = on; };
  // 휴대폰 QR: 브라우저의 표준 패스키 창을 QR부터 열도록 부탁한다. QR은 브라우저가 만든다.
  const byPhone = (k) => Object.assign(k, { hints: ['hybrid'], allowCredentials: k.allowCredentials.map((c) => ({ ...c, transports: ['hybrid'] })) });
  const onPhone = navigator.userAgentData?.mobile ?? /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  $('phone-signin').hidden = $('phone-setup').hidden = $('qr-help').hidden = $('qr-setup-help').hidden = onPhone;
  $('phone-first').hidden = !onPhone;
  // 비서 연결 화면의 QR로 왔으면(#connect-…) 그 QR 바로 아래에 휴대폰을 등록하는 단추가 있다. 첫 화면의 QR에는 없다
  const addPhone = location.hash.startsWith('#connect-') ? '컴퓨터의 QR 아래 ‘이 휴대폰이 처음이에요’' : '로그인된 컴퓨터에서 협업 운영 → 보안 → 내 로그인 → ‘휴대폰 추가 (QR)’';
  const problem = (e, phone, what) =>
    e.name === 'NotAllowedError' ? (phone ? 'QR 확인이 끝나지 않았습니다. PC와 휴대폰의 블루투스와 인터넷이 켜져 있는지 보고 다시 누르세요.' +
      (what === '로그인' ? ' 휴대폰에 패스키가 없다고 나오면, 로그인된 컴퓨터에서 협업 운영 → 보안 → 내 로그인 → ‘휴대폰 추가 (QR)’를 먼저 누르세요.' : '') : what + '을 취소했거나 시간이 지났습니다. 다시 시도하세요.' +
      (what === '로그인' && onPhone ? ' 이 휴대폰이 처음이면, ' + addPhone + '를 먼저 누르세요.' : ''))
      : e.name === 'InvalidStateError' ? '이 기기는 이미 등록했습니다. 로그인하세요.' : e.message;
  // 설치 파일이 여는 주소에는 설정 코드가 # 뒤에 있다(서버로 보내지 않는 자리). 칸에 넣고 주소에서는 지운다.
  const given = (/^#code=([A-Z0-9]{4}(?:-[A-Z0-9]{4}){4})$/.exec(location.hash) || [])[1];
  if (given) { $('code').value = given; history.replaceState(null, '', location.pathname + location.search); }
  // setup: show the setup-code form. registered: a passkey exists, so this adds a device.
  function show(registered, setup = !registered || !!given) {
    $('signin').hidden = setup;
    $('setup').hidden = !setup;
    $('reset-row').hidden = !registered;
    $('reset-hint').hidden = !registered;
    $('show-signin').hidden = !registered;
    $('lead').textContent = !setup
      ? '관리자만 들어갈 수 있습니다. 등록한 패스키로 로그인하세요.'
      : registered
        ? '새 기기를 추가합니다. 설정 코드로 패스키를 등록하세요.'
        : given
          ? '설정 코드는 넣어 두었습니다. ‘패스키 등록’을 누르고 지문이나 PIN으로 확인하세요.'
          : '처음 한 번, 설정 코드로 패스키를 등록하세요.';
  }
  // 주소 뒤에 붙은 할 일(#connect-dots, #operations-pc-ABCD2345)과 보던 화면(#operations)은 서버가 볼 수 없으므로 여기서 이어 준다.
  // 연결하던 중에 새로 고치면 #operations로 돌아가야 브라우저가 기억한 단계가 열린다
  const task = /^#(?:operations|content|debate|compose|(?:connect|operations|content|job)-[A-Za-z0-9-]{1,40})$/.test(location.hash) ? location.hash : '';
  const done = (to) => { say('로그인했습니다. 이동합니다.', true); to = to || next; location.replace(to.includes('#') ? to : to + task); };
  async function register(phone) {
    const code = $('code').value.trim();
    if (!code) return say('설정 코드를 넣으세요.');
    const reset = !$('reset-row').hidden && $('reset').checked;
    if (reset && !confirm('이 기기만 남기고 다른 패스키와 로그인을 모두 끊습니다. 계속할까요?')) return;
    busy(true); say('');
    try {
      const { id, publicKey } = await post('/auth/register/options', { code });
      publicKey.challenge = bytes(publicKey.challenge);
      publicKey.user.id = bytes(publicKey.user.id);
      publicKey.excludeCredentials = publicKey.excludeCredentials.map((c) => ({ ...c, id: bytes(c.id) }));
      if (phone) {
        publicKey.hints = ['hybrid'];
        publicKey.authenticatorSelection = { ...publicKey.authenticatorSelection, authenticatorAttachment: 'cross-platform' };
      }
      const cred = await navigator.credentials.create({ publicKey });
      const result = await post('/auth/register/verify', {
        id, code, next, reset,
        phone: cred.authenticatorAttachment === 'cross-platform' && !!cred.response.getTransports?.().includes('hybrid'),
        credential: { id: cred.id, clientDataJSON: text(cred.response.clientDataJSON), attestationObject: text(cred.response.attestationObject) },
      });
      done(result.next);
    } catch (e) {
      say(problem(e, phone, '등록'));
    } finally { busy(false); }
  }
  async function signin(phone) {
    busy(true); say('');
    try {
      const { id, publicKey } = await post('/auth/login/options');
      publicKey.challenge = bytes(publicKey.challenge);
      publicKey.allowCredentials = publicKey.allowCredentials.map((c) => ({ ...c, id: bytes(c.id) }));
      if (phone) byPhone(publicKey);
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
      say(problem(e, phone, '로그인'));
    } finally { busy(false); }
  }
  $('setup-button').addEventListener('click', () => register());
  $('setup-phone').addEventListener('click', () => register(true));
  $('code').addEventListener('keydown', (e) => { if (e.key === 'Enter') register(); });
  $('signin-button').addEventListener('click', () => signin());
  $('signin-phone').addEventListener('click', () => signin(true));
  $('show-setup').addEventListener('click', () => { say(''); show(true, true); });
  $('show-signin').addEventListener('click', () => { say(''); show(true, false); });
  if (!window.PublicKeyCredential) { say('이 브라우저는 패스키를 지원하지 않습니다. 최신 Chrome, Edge, Safari를 사용하세요.'); }
  // 로그인 상태를 묻는다. 저장소가 쉬는 중(하루 한도)이면 ‘확인하는 중’에 머물지 않고 까닭과 풀리는 때를 말한다.
  // 5분마다 스스로 다시 묻고, ‘지금 다시 확인’을 누르면 바로 묻는다. 풀리면 보던 곳으로 간다(로그인돼 있었다면).
  // 예) 한도 넘은 날 → ‘저장소가 쉬는 중입니다. 오전 9시(한국 시각)에 저절로 다시 열립니다. …’ [지금 다시 확인]
  let again;
  async function check() {
    clearTimeout(again);
    $('recheck').disabled = true;
    try {
      const s = await post('/auth/status');
      $('recheck').hidden = true;
      say('');
      if (s.signed_in) done(); else show(s.registered);
    } catch (e) {
      $('signin').hidden = $('setup').hidden = true;
      $('recheck').hidden = false;
      $('lead').textContent = e.rest
        ? '저장소가 쉬는 중입니다. 오전 9시(한국 시각)에 저절로 다시 열립니다. 업무와 파일은 그대로이고, 다시 등록하거나 설정을 바꿀 필요는 없습니다.'
        : '로그인 상태를 확인하지 못했습니다.';
      say(e.rest ? '' : e.message);
      if (e.rest) again = setTimeout(check, 300000);
    } finally { $('recheck').disabled = false; }
  }
  $('recheck').addEventListener('click', check);
  check();
})();
`;
