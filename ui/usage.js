// 비서별 사용량: 협업 운영 머리줄 '비서별 사용량' 버튼이 연다. 최근 7일 확인 실행·할 일 있음·처리 수와 권장 조치.
// 예: 그록 · 확인 168 · 할 일 있음 3 · 처리 2 · 헛걸음 98% → '예약 간격을 1시간 이상으로 늘리고 휴대폰 알림을 켜세요'
const usageNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
function usageBars(daily) {
  const max = Math.max(1, ...daily);
  return `<span class="usage-bars" aria-hidden="true">${daily.map((n) => `<i class="l${n ? Math.max(1, Math.round((n / max) * 5)) : 0}"></i>`).join('')}</span>`;
}
async function usageOpen() {
  dialog('비서별 사용량', '<div id="usage-panel" aria-busy="true"><p>최근 7일 기록을 불러오는 중…</p></div>');
  const data = await api('usage', {});
  const panel = document.getElementById('usage-panel');
  if (!panel || !data) return;
  const when = (t) => (t ? new Date(t * 1000).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '없음');
  panel.outerHTML = `<div id="usage-panel" class="usage-panel">
    <p class="usage-note">‘확인’은 비서가 이음에 할 일을 물어본 실행 수(5분 안 연속 호출은 1회), ‘할 일 있음’은 그때 처리할 요청이 있던 수, ‘처리’는 결과 제출·발언 수입니다. 이 기능이 들어간 뒤의 기록부터 셉니다.</p>
    <div class="usage-scroll"><table class="usage-table"><thead><tr><th scope="col">비서</th><th scope="col">최근 7일 확인</th><th scope="col">할 일 있음</th><th scope="col">처리</th><th scope="col">헛걸음</th><th scope="col">마지막 확인</th></tr></thead><tbody>
    ${data.roles.map((r) => `<tr class="usage-${r.advice.level}"><th scope="row">${avatar(r.role)} ${usageNames[r.role]}</th>
      <td>${usageBars(r.daily)} ${r.checks}</td><td>${r.ready}</td><td>${r.done}</td><td>${r.idle == null ? '–' : Math.round(r.idle * 100) + '%'}</td><td>${when(r.last_check)}</td></tr>
      <tr class="usage-advice usage-${r.advice.level}"><td colspan="6">${r.waiting ? '대기 ' + r.waiting + '건 · ' : ''}${h(r.advice.text)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="actions"><button type="button" class="light" data-push="open">휴대폰 알림 설정</button></div>
  </div>`;
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', async (e) => {
    const b = e?.target?.closest?.('[data-usage]');
    if (!b || b.disabled) return;
    e.preventDefault();
    try {
      await usageOpen();
    } catch (err) {
      error(err.message);
    }
  });
}
