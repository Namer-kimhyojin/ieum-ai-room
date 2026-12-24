// 비서별 사용량: 협업 운영 머리줄 '비서별 사용량' 버튼이 연다. 최근 7일 확인·할 일 있음·처리 수와 권장 조치.
// 손볼 비서(경고 → 권장)를 먼저 보여 준다. 예: 그록 · 확인 168(빈 확인 98%) · 할 일 3 · 처리 2 → '예약 간격을 1시간 이상으로 늘리세요'
const usageNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
function usageBars(daily) {
  const max = Math.max(1, ...daily);
  return `<span class="usage-bars" aria-hidden="true">${daily.map((n) => `<i class="l${n ? Math.max(1, Math.round((n / max) * 5)) : 0}"></i>`).join('')}</span>`;
}
const usageRank = { warn: 0, tip: 1, ok: 2, quiet: 3 };
const usageWhen = (t) => (t ? new Date(t * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
function usagePanelHtml(data) {
  const rows = data.roles.map((r, i) => [r, i]).sort(([a, i], [b, j]) => usageRank[a.advice.level] - usageRank[b.advice.level] || i - j).map(([r]) => r);
  const act = (r) => ['warn', 'tip'].includes(r.advice.level);
  const count = rows.filter(act).length;
  return `<div id="usage-panel" class="od">
    <p class="od-lead"><b>${count ? `손볼 비서 ${count}명` : '손볼 비서가 없습니다'}</b> 최근 7일 동안 비서가 이음에 다녀간 기록입니다.</p>
    <table class="usage-table"><thead><tr><th scope="col">비서</th><th scope="col">확인</th><th scope="col">할 일</th><th scope="col">처리</th></tr></thead>
    ${rows.map((r) => `<tbody class="usage-${r.advice.level}" data-usage-role="${r.role}"><tr><th scope="row"><span class="usage-who">${avatar(r.role)}<span>${usageNames[r.role]}<small>${r.last_check ? usageWhen(r.last_check) : '기록 없음'}</small></span></span></th>
      <td><span class="usage-check">${usageBars(r.daily)}<span>${r.checks}${r.checks && r.idle != null ? `<small>할 일 없음 ${Math.round(r.idle * 100)}%</small>` : ''}</span></span></td><td>${r.ready}</td><td>${r.done}</td></tr>
      ${act(r) ? `<tr class="usage-advice"><td colspan="4"><p>${r.waiting ? `<b>대기 ${r.waiting}건</b> · ` : ''}${h(r.advice.text)}</p>${r.advice.ask ? `<div class="usage-ask"><span>${usageNames[r.role]} 앱에 보낼 말: <q id="usage-ask-${r.role}">${h(r.advice.ask)}</q></span>${action('복사', 'copy', 'copy', 'light', `data-target="usage-ask-${r.role}"`)}</div>` : ''}</td></tr>` : ''}</tbody>`).join('')}
    </table>
    <details class="fold od-more"><summary>숫자 보는 법</summary><ul>
      <li><b>확인</b> 비서가 이음에 들러 할 일을 물어본 횟수. 5분 안에 이어서 물으면 1회입니다. 비서 이름 아래는 마지막으로 들른 시각입니다.</li>
      <li><b>할 일</b> 들렀을 때 할 일이 있던 횟수</li>
      <li><b>처리</b> 낸 결과와 토론에서 한 말의 수</li>
      <li><b>할 일 없음</b> 들렀는데 할 일이 없던 비율. 앱 예약은 확인할 때마다 AI를 쓰므로, 높으면 간격을 늘리세요. PC 도구와 서버는 할 일이 있을 때만 AI를 부르므로 높아도 괜찮습니다.</li></ul></details>
    <div class="od-foot"><button type="button" class="light" data-push="open">휴대폰 알림 설정</button><button type="button" class="primary" data-action="close">닫기</button></div>
  </div>`;
}
async function usageOpen() {
  dialog('비서별 사용량', '<div id="usage-panel" class="od" aria-busy="true"><p class="od-lead">최근 7일 기록을 읽고 있습니다.</p></div>');
  const data = await api('usage', {});
  const panel = document.getElementById('usage-panel');
  if (panel && data) panel.outerHTML = usagePanelHtml(data);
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
