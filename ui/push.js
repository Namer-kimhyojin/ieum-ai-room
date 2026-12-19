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
async function pushOpen() {
  dialog('휴대폰 알림', '<div id="push-panel" aria-busy="true"><p>알림 설정을 불러오는 중…</p></div>');
  const [list, sub] = await Promise.all([api('push', { action: 'list' }), pushCurrent().catch(() => null)]);
  const panel = document.getElementById('push-panel');
  if (!panel || !list) return;
  const mine = sub && list.subs.find((s) => sub.endpoint.endsWith(s.id));
  const chosen = mine ? mine.roles : list.default_roles;
  const roles = Object.keys(pushRoleNames)
    .map((r) => `<label class="push-role"><input type="checkbox" name="push-role" value="${r}" ${chosen.includes(r) ? 'checked' : ''}> ${pushRoleNames[r]}</label>`)
    .join('');
  const others = list.subs.filter((s) => s !== mine);
  panel.outerHTML = `<div id="push-panel" class="push-panel">
    <p>이음이 직접 깨울 수 없는 비서에게 새 요청(자동 실행으로 보낸 업무, 토론 차례, 지목 댓글)이 생기면 이 기기로 알림을 보냅니다. 알림을 누르면 협업 운영이 열리고, 그 비서 앱에서 “이음 업무 확인해줘”라고 보내면 됩니다.</p>
    <p class="push-note">예: 예약 확인 간격을 1시간으로 늘려도, 급한 그록 요청은 알림으로 바로 알 수 있습니다. 듀엣(루틴 호출)·닷츠(이벤트 구독)는 이음이 직접 깨우므로 보통 끄셔도 됩니다.</p>
    ${pushSupported() ? '' : '<p class="push-warn" role="alert">이 브라우저는 웹 알림을 지원하지 않습니다. 휴대폰은 Android Chrome, iPhone은 Safari에서 ‘홈 화면에 추가’한 뒤 그 아이콘으로 열어 켜세요.</p>'}
    <fieldset class="push-roles"><legend>알림 받을 비서</legend>${roles}</fieldset>
    <div class="actions">
      ${mine
        ? '<button type="button" class="primary" data-push="save">저장</button><button type="button" class="light" data-push="test">시험 알림 보내기</button><button type="button" class="flat" data-push="off">이 기기 알림 끄기</button>'
        : `<button type="button" class="primary" data-push="on" ${pushSupported() ? '' : 'disabled'}>이 기기에서 알림 켜기</button>`}
    </div>
    <p class="push-status" id="push-status" role="status" aria-live="polite">${mine ? '이 기기: 알림 켜짐' + (mine.last_ok ? ' · 최근 전달 ' + new Date(mine.last_ok * 1000).toLocaleString('ko-KR') : '') : '이 기기: 알림 꺼짐'}</p>
    ${others.length ? `<p class="push-note">다른 기기 ${others.length}대도 알림을 받고 있습니다. (${others.map((s) => s.roles.map((r) => pushRoleNames[r]).join('·')).join(' / ')})</p>` : ''}
  </div>`;
}
async function pushClick(b) {
  const what = b.dataset.push;
  const status = (t) => {
    const el = document.getElementById('push-status');
    if (el) el.textContent = t;
  };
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
