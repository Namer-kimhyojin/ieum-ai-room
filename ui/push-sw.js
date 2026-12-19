// 이음 휴대폰 알림 서비스 워커: 내용 없는 알림을 받으면 마지막 알림 문구를 가져와 보여 주고, 누르면 협업 운영을 연다.
// 예: '이음 · 새 요청 2건' / '그록 1건, 뮤즈 1건 · 해당 앱에서 “이음 업무 확인해줘”라고 보내세요.'
self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let note = { title: '이음', body: '새 요청이 있습니다.' };
    try {
      const r = await fetch('/api/pushpeek', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' });
      if (r.ok) note = await r.json();
    } catch {
      // 로그인이 끊겼으면 기본 문구만 보여 준다.
    }
    await self.registration.showNotification(note.title || '이음', { body: note.body || '', tag: 'ieum', renotify: true, data: { url: '/room#operations' } });
  })());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(event.notification.data?.url || '/room'));
});
