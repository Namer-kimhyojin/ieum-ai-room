// 협업실 일시정지: 협업 운영 머리줄 '일시정지' 단추가 여는 창과, 모든 화면 맨 위의 안내 띠.
// 예: '일시정지 중 · 내일 09:00에 다시 시작 [지금 다시 시작]'
// 단추는 data-pause 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다(ui/push.js와 같은 방식).
const pauseUntil = {
  manual: () => null,
  hour: (now) => now + 3600,
  morning: (now) => (Math.floor(now / 86400) + 1) * 86400, // 다음 한국 시간 오전 9시 = UTC 0시
};
const pauseNow = () => Math.floor(Date.now() / 1000);
// 한국 시간으로 짧게. 예: '오늘 15:20' · '내일 09:00' · '12월 25일 09:00'
function pauseWhen(t, now = pauseNow()) {
  const k = new Date((t + 32400) * 1000);
  const days = Math.floor((t + 32400) / 86400) - Math.floor((now + 32400) / 86400);
  const day = days === 0 ? '오늘' : days === 1 ? '내일' : k.getUTCMonth() + 1 + '월 ' + k.getUTCDate() + '일';
  return day + ' ' + String(k.getUTCHours()).padStart(2, '0') + ':' + String(k.getUTCMinutes()).padStart(2, '0');
}
// 멈춘 상태면 그 값, 아니면 null. 정한 시각이 지났으면 새로 고치기 전에도 풀린 것으로 본다.
function pauseState(now = pauseNow()) {
  const p = isOwner() ? state?.pause : null;
  return p?.paused && !(p.until && p.until <= now) ? p : null;
}
const pauseResumeText = (p, now) => (p.until ? pauseWhen(p.until, now) + '에 다시 시작' : '직접 다시 시작할 때까지');
function pauseBanner() {
  const p = pauseState();
  if (!p) return '';
  return `<section class="pause-band" role="status">${icon('pause')}<div><b>일시정지 중 · ${pauseResumeText(p)}</b>
    <small>비서들이 새 일을 하지 않습니다. 새 업무는 적어 둘 수 있고, 다시 시작하면 이어서 처리합니다.</small></div>
    <button type="button" class="primary" data-pause="resume">지금 다시 시작</button></section>`;
}
const pauseButton = () =>
  `<button type="button" class="light${pauseState() ? ' is-paused' : ''}" data-pause="open">${icon('pause')}${pauseState() ? '일시정지 중' : '일시정지'}</button>`;
function pauseDialogHtml(p, now = pauseNow()) {
  const morning = pauseUntil.morning(now);
  const picked = !p?.paused || !p.until ? 'manual' : p.until % 86400 === 0 ? 'morning' : 'hour';
  const choice = (key, title, when) => `<label class="od-choice"><input type="radio" name="pause-until" value="${key}"${key === picked ? ' checked' : ''}>
      <span><b>${title}</b><small>${when}</small></span></label>`;
  return `<div class="od" id="pause-panel">
    <p class="od-lead">${p?.paused ? `<b>${pauseResumeText(p, now)}</b>${p.until ? '합니다' : ' 멈춥니다'}. 시각만 바꿀 수도 있습니다.` : '비서들이 새 일을 시작하지 않습니다. 이음 때문에 쓰는 AI 사용량도 멈춥니다.'}</p>
    <fieldset class="od-choices"><legend>언제 다시 시작할까요?</legend>
      ${choice('manual', '직접 다시 시작', '누를 때까지')}
      ${choice('hour', '1시간 뒤', pauseWhen(pauseUntil.hour(now), now))}
      ${choice('morning', '아침 9시', pauseWhen(morning, now))}
    </fieldset>
    <dl class="od-facts">
      <div><dt>멈춥니다</dt><dd>이음이 비서를 부르는 일(듀엣 부르기·닷츠 클라우드 실행), 모든 비서의 업무와 토론, 휴대폰 알림</dd></div>
      <div><dt>그대로</dt><dd>업무·토론·파일·연결. 이미 하던 일의 결과(파일 올리기, 피클의 최종 보고 포함)는 받고, 멈춘 만큼 기한을 미룹니다.</dd></div>
    </dl>
    <details class="fold od-more"><summary>앱에 만든 예약까지 멈추려면</summary>
      <p>앱의 예약은 이음이 끌 수 없습니다. 예약 시각이 되면 앱이 잠깐 켜져 ‘일시정지 중’이라는 답만 받고 끝나므로 사용량이 조금 듭니다. 이것까지 없애려면 앱에서 끄세요.</p>
      <ul><li><b>ChatGPT·Gemini·Grok</b> 앱의 예약 작업 목록에서 이음 작업 끄기</li>
        <li><b>Claude</b> <a class="inline-link" href="https://claude.ai/code/routines" target="_blank" rel="noopener noreferrer">루틴 목록 ↗</a>에서 시간 예약이 있는 이음 루틴 끄기</li>
        <li><b>PC 연결 도구</b> 끄지 않아도 됩니다. 할 일이 있는지만 묻고 AI는 실행하지 않습니다.</li></ul>
    </details>
    <div class="od-foot">${p?.paused
      ? '<button type="button" class="light" data-pause="set">시각 바꾸기</button><button type="button" class="primary" data-pause="resume">지금 다시 시작</button>'
      : '<button type="button" class="light" data-action="close">취소</button><button type="button" class="primary" data-pause="set">일시정지</button>'}</div>
  </div>`;
}
async function pauseClick(what) {
  if (what === 'open') return dialog('협업실 일시정지', pauseDialogHtml(pauseState() || { paused: false }));
  const until = document.querySelector('input[name="pause-until"]:checked')?.value || 'manual';
  const out = await api('roompause', what === 'set' ? { action: 'pause', until } : { action: 'resume' });
  if (!out) return;
  state.pause = out;
  if (modal.open) modal.close();
  toast(out.paused ? '일시정지했습니다 · ' + pauseResumeText(out) : '다시 시작했습니다. 밀린 일부터 이어서 합니다.');
  await load();
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', async (e) => {
    const b = e?.target?.closest?.('[data-pause]');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.disabled = true;
    try {
      await pauseClick(b.dataset.pause);
    } catch (err) {
      error(err.message);
    } finally {
      b.disabled = false;
    }
  });
}
