// 휴대폰 알림 설정: 협업 운영 머리줄 '휴대폰 알림' 버튼이 연다. 이 기기에서 켜기·끄기, 알림 받을 비서, 시험 알림.
// 이음이 깨울 수 없는 비서(기본: 피클·뮤즈·제미나이·그록)에게 새 요청이 생기면 이 기기로 알림이 온다.
// 버튼은 data-push 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다.
const pushRoleNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const pushSupported = () =>
  typeof navigator !== 'undefined' && 'serviceWorker' in navigator && typeof window !== 'undefined' && 'PushManager' in window && 'Notification' in window;
const pushB64ToBytes = (s) => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
};
async function pushCurrent() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription() : null;
}
// 알림 받는 기기 목록. 예: 'Windows PC · Chrome 계열 · 12. 21. 10:37 등록 · 최근 알림 12. 21. 20:16 [알림 끄기]'
const pushEsc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const pushTime = (t) => new Date(t * 1000).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
function pushDeviceName(s) {
  const app = /apple/.test(s.host) ? 'Safari' : /mozilla/.test(s.host) ? 'Firefox' : /windows/.test(s.host) ? 'Edge' : 'Chrome 계열';
  const label = (s.label || '이름 없는 기기').replace(/^Windows\b/, 'Windows PC');
  return label.includes('·') ? label : label + ' · ' + app;
}
function pushDevicesHtml(subs, mine) {
  const phone = subs.some((s) => /Android|iPhone|iPad|iOS/i.test(s.label || ''));
  return `<section class="od-part"><h3>알림 받는 기기 ${subs.length}대</h3>
    ${subs.length ? `<ul class="od-list">${subs.map((s) => `<li><div><b>${pushEsc(pushDeviceName(s))}</b>${s === mine ? ' <span class="sec-tag">이 기기</span>' : ''}
      <small>${s.roles.map((r) => pushRoleNames[r]).join('·')} · ${s.last_ok ? '최근 알림 ' + pushTime(s.last_ok) : '받은 알림 없음'}</small>${
        s.stopped ? `<small class="od-stop">알림 멈춤 · ${s === mine ? '시험 알림을 눌러 다시 켜세요' : '그 기기에서 시험 알림을 누르면 다시 켜집니다'}</small>` : ''}</div>
      ${s === mine ? '' : `<button type="button" class="light" data-push="remove" data-id="${pushEsc(s.id)}" aria-label="${pushEsc(pushDeviceName(s))} 알림 끄기">끄기</button>`}</li>`).join('')}</ul>` : ''}
    ${phone ? '' : '<p class="od-tip"><b>휴대폰은 아직 등록되지 않았습니다.</b> 휴대폰에서 협업실에 로그인 → 협업 운영 → 휴대폰 알림 → ‘알림 켜기’를 누르세요.</p>'}
  </section>`;
}
// 작업실 한 줄: 알림이 다섯 번 거절당해 멈춘 기기가 있을 때만 보인다. n은 서버가 사용량 답에 실어 준 수(push_stopped).
// 예) pushStoppedLine(1) → ‘휴대폰 알림이 꺼져 있습니다 · 새 요청이 와도 알림이 가지 않습니다 [다시 켜기]’
function pushStoppedLine(n) {
  if (!(n > 0)) return '';
  return `<p class="of-push-stop" role="status"><span><b>휴대폰 알림이 꺼져 있습니다</b> 새 요청이 와도 알림이 가지 않습니다${n > 1 ? ' · 기기 ' + n + '대' : ''}</span>` +
    `<button type="button" class="light" data-push="resume">다시 켜기</button></p>`;
}
// ‘다시 켜기’: 서버가 멈춘 기기마다 알림을 하나 보내 본다. 이 기기가 그래도 멈춰 있으면(브라우저가 예전 알림 주소를 더 받지 않음)
// 알림 주소를 새로 받아 같은 비서로 다시 등록한다. 다른 기기가 남았으면 그 기기에서 누르라고 알린다.
async function pushResume() {
  const out = await api('push', { action: 'resume' });
  if (!out) return;
  let left = out.stopped;
  const sub = left ? await pushCurrent().catch(() => null) : null, mine = sub && out.left.find((s) => sub.endpoint.endsWith(s.id));
  if (mine && Notification.permission === 'granted') {
    const key = await api('push', { action: 'key' });
    if (!key) return;
    await api('push', { action: 'unsubscribe', endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => {});
    const reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const fresh = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushB64ToBytes(key.public_key) });
    if (await api('push', { action: 'subscribe', endpoint: fresh.endpoint, roles: mine.roles, label: navigator.userAgentData?.platform || '' })) left--;
  }
  // 이 기기의 브라우저가 알림을 막아 두었으면 새로 받을 수 없다. 어디를 누를지 알려 준다
  if (mine && left > 0 && Notification.permission !== 'granted') toast('이 기기의 브라우저가 알림을 막고 있습니다. 주소창 왼쪽 자물쇠에서 알림을 ‘허용’으로 바꾼 뒤 ‘다시 켜기’를 누르세요.');
  else toast(left > 0 ? '아직 알림이 꺼진 기기가 ' + left + '대 있습니다. 그 휴대폰에서 협업실을 열고 ‘다시 켜기’를 누르세요.' : '휴대폰 알림을 다시 켰습니다.');
  // 작업실의 한 줄을 새 상태로 다시 그린다
  if (typeof office !== 'undefined' && typeof mode !== 'undefined' && mode === 'office') await office.enter();
}
async function pushOpen() {
  dialog('휴대폰 알림', '<div id="push-panel" class="od" aria-busy="true"><p class="od-lead">알림 설정을 읽고 있습니다.</p></div>');
  const [list, sub] = await Promise.all([api('push', { action: 'list' }), pushCurrent().catch(() => null)]);
  const panel = document.getElementById('push-panel');
  if (!panel || !list) return;
  const mine = sub && list.subs.find((s) => sub.endpoint.endsWith(s.id));
  const chosen = mine ? mine.roles : list.default_roles;
  const roles = Object.keys(pushRoleNames)
    .map((r) => `<label class="od-pick"><input type="checkbox" name="push-role" value="${r}" ${chosen.includes(r) ? 'checked' : ''}>${avatar(r)}<span>${pushRoleNames[r]}</span></label>`)
    .join('');
  panel.outerHTML = `<div id="push-panel" class="od">
    <p class="od-lead">비서에게 새 요청이 오면 알려 줍니다. 알림을 받고 그 비서 앱에 “이음 업무 확인해줘”라고 보내면 됩니다.</p>
    ${pushSupported() ? '' : '<p class="od-tip warn" role="alert">이 브라우저는 웹 알림을 지원하지 않습니다. 휴대폰은 Android Chrome, iPhone은 Safari에서 ‘홈 화면에 추가’한 뒤 그 아이콘으로 열어 켜세요.</p>'}
    <div class="od-state${mine ? ' on' : ''}"><div><b>이 기기 · 알림 ${mine ? '켜짐' : '꺼짐'}</b>
      <small id="push-status" role="status" aria-live="polite">${mine ? (mine.last_ok ? '최근 전달 ' + pushTime(mine.last_ok) : '아직 받은 알림 없음') : '아래에서 비서를 고르고 켜세요.'}</small></div>
      ${mine ? '<div class="od-state-actions"><button type="button" class="light" data-push="test">시험 알림</button><button type="button" class="light" data-push="off">끄기</button></div>' : ''}</div>
    <fieldset class="od-picks"><legend>알림 받을 비서</legend>${roles}</fieldset>
    ${pushDevicesHtml(list.subs, mine)}
    <details class="fold od-more"><summary>어떤 비서를 고르면 좋나요?</summary>
      <p>이음이 직접 깨우지 못하는 비서를 고르세요. 보통 <b>피클·뮤즈·제미나이·그록</b>입니다. 듀엣과 닷츠는 이음이 직접 깨우도록 연결했다면 꺼 두어도 됩니다.</p>
      <p>알림은 비서가 저절로 받아 가게 맡긴 업무, 토론 차례, 지목 댓글이 생길 때 옵니다. 알림을 켜면 앱의 예약 간격을 1시간 이상으로 늘려도 급한 요청을 놓치지 않습니다.</p></details>
    <div class="od-foot"><button type="button" class="light" data-action="close">닫기</button>${mine
      ? '<button type="button" class="primary" data-push="save">저장</button>'
      : `<button type="button" class="primary" data-push="on" ${pushSupported() ? '' : 'disabled'}>알림 켜기</button>`}</div>
  </div>`;
}
async function pushClick(b) {
  const what = b.dataset.push;
  if (what === 'resume') return pushResume();
  const status = (t) => {
    const el = document.getElementById('push-status');
    if (el) el.textContent = t;
  };
  if (what === 'remove') {
    if (!(await api('push', { action: 'remove', id: b.dataset.id }))) return;
    toast('그 기기의 알림을 껐습니다.');
    return pushOpen();
  }
  const roles = [...document.querySelectorAll('input[name="push-role"]:checked')].map((x) => x.value);
  if (what === 'open') return pushOpen();
  if (['on', 'save'].includes(what) && !roles.length) return status('알림 받을 비서를 하나 이상 고르세요.');
  if (what === 'on') {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return status('브라우저에서 알림이 차단되어 있습니다. 주소창의 사이트 설정에서 알림을 허용한 뒤 다시 누르세요.');
    const key = await api('push', { action: 'key' });
    if (!key) return;
    const reg = await navigator.serviceWorker.register('/push-sw.js', { scope: '/' });
    await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ||
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: pushB64ToBytes(key.public_key) }));
    if (!(await api('push', { action: 'subscribe', endpoint: sub.endpoint, roles, label: navigator.userAgentData?.platform || '' }))) return;
    toast('이 기기에서 휴대폰 알림을 켰습니다.');
    return pushOpen();
  }
  const sub = await pushCurrent();
  if (!sub) return pushOpen();
  if (what === 'save') {
    if (await api('push', { action: 'subscribe', endpoint: sub.endpoint, roles })) status('저장했습니다 · ' + roles.map((r) => pushRoleNames[r]).join('·'));
  } else if (what === 'test') {
    const out = await api('push', { action: 'test', endpoint: sub.endpoint });
    if (out) status(out.ok ? '시험 알림을 보냈습니다. 몇 초 안에 이 기기에 떠야 합니다.' : '보내지 못했습니다. 잠시 뒤 다시 시도하세요.');
  } else if (what === 'off') {
    await api('push', { action: 'unsubscribe', endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => {});
    toast('이 기기의 휴대폰 알림을 껐습니다.');
    return pushOpen();
  }
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', async (e) => {
    const b = e?.target?.closest?.('[data-push]');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.disabled = true;
    try {
      await pushClick(b);
    } catch (err) {
      error(err.message);
    } finally {
      b.disabled = false;
    }
  });
}
