// 챙길 업무: 업무함 맨 위 ‘지금 할 일’에서 저절로 끝나지 않을 업무만 모아 보여 준다(서버 worker/care.js가 고른다).
// 예: '#4 안내문 · 듀엣 결과 없음 · 5일째 [다시 맡기기] [닫기]'
// 단추는 data-care 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다(ui/pause.js와 같은 방식).
const careShown = 3;
const careWho = (c) => c.roles.map((k) => names[k]).join('·');
const careDays = (c) => (c.days ? ' · ' + c.days + '일째' : '');
const careText = {
  waiting: (c) => careWho(c) + ' 결과 없음' + careDays(c),
  late: (c) => careWho(c) + ' 단계가 늦어짐' + careDays(c),
  blocked: (c) => careWho(c) + ' 단계에서 멈춤' + careDays(c),
  report: (c) => '결과는 모두 모였고 피클의 최종 보고가 없음' + careDays(c),
  collect: () => '결과가 모두 모임 · 피클에게 보고를 요청하세요',
  review: () => '최종 보고 도착 · 확인하고 완료해 주세요',
};
// [단추 이름, 하는 일, 강조]
const careButtons = {
  waiting: (c) => [[c.asked ? '다시 맡기기' : '자동으로 맡기기', 'ask', true], ['닫기', 'close']],
  late: () => [['다시 맡기기', 'retry', true], ['닫기', 'close']],
  blocked: () => [['다시 맡기기', 'retry', true], ['닫기', 'close']],
  report: () => [['업무 열기', 'open'], ['닫기', 'close']],
  collect: () => [['보고 요청', 'collect', true], ['닫기', 'close']],
  review: () => [['보고 확인', 'open', true]],
};
function careRow(c) {
  const known = careText[c.kind];
  if (!known) return '';
  return `<li class="todo care-${c.kind}"><button type="button" class="todo-text" data-care="open" data-id="${c.id}"><small>#${String(c.id).padStart(3, '0')}</small> <b>${h(c.title)}</b>
      <span>${h(known(c))}</span></button>
    <div class="todo-actions">${careButtons[c.kind](c).map(([label, what, main]) =>
      `<button type="button" class="${main ? 'light' : 'flat'}" data-care="${what}" data-id="${c.id}" aria-label="#${c.id} ${label}">${label}</button>`).join('')}</div></li>`;
}
// ‘지금 할 일’(app.js todoBand)에 들어가는 줄들. 세 건이 넘으면 나머지는 접는다.
function careBand() {
  const list = !DEMO && isOwner() && Array.isArray(state?.care) ? state.care : [];
  if (!list.length) return '';
  const more = list.slice(careShown);
  return list.slice(0, careShown).map(careRow).join('') +
    (more.length ? `<li class="todo-more"><details><summary>${more.length}건 더 보기</summary><ul>${more.map(careRow).join('')}</ul></details></li>` : '');
}
// 끝내지 않고 닫은 업무의 안내와 다시 열기, 진행 중인 업무의 닫기 단추(업무 상세).
function careDetail(j) {
  if (DEMO || !isOwner() || j.final || j.delivery_test) return '';
  return careShut(j)
    ? `<section class="band jb-next" aria-label="지금"><div class="jb-next-text"><small>지금</small><h3>끝내지 않고 닫음${j.closed_at ? ' · ' + time(j.closed_at) : ''}</h3>
      <p>비서에게 더 맡기지 않습니다. 받은 결과는 그대로 있습니다.</p></div>
      <div class="actions"><button type="button" class="light" data-care="reopen" data-id="${j.id}">다시 열기</button></div></section>`
    : `<div class="care-close"><button type="button" class="flat" data-care="close" data-id="${j.id}">끝내지 않고 닫기</button></div>`;
}
async function careClick(what, id) {
  const c = (state.care || []).find((x) => x.id === id);
  if (what === 'open') {
    pick = id;
    term = '';
    filter = '전체';
    mobileDetail = true;
    render();
    document.getElementById('detail')?.scrollIntoView?.({ block: 'start' });
    return;
  }
  const calls = {
    ask: () => ['dispatch', { id, previous: c.previous, confirm: true }],
    retry: () => ['flow', { id, action: 'retry', version: c.version }],
    collect: () => ['reportrequest', { id, requested: true }],
    close: () => ['review', { id, action: 'close' }],
    reopen: () => ['review', { id, action: 'reopen' }],
  };
  const done = {
    ask: () => careWho(c) + '에게 맡겼습니다. 결과가 모두 오면 피클이 보고합니다.',
    retry: () => careWho(c) + ' 단계를 다시 맡겼습니다.',
    collect: () => '피클에게 최종 보고를 요청했습니다.',
    close: () => '#' + id + ' 업무를 닫았습니다. 업무를 열면 다시 열 수 있습니다.',
    reopen: () => '#' + id + ' 업무를 다시 열었습니다.',
  };
  if (!calls[what] || (['ask', 'retry', 'collect'].includes(what) && !c)) throw Error('업무 상태가 바뀌었습니다. 새로고침하세요.');
  if (!(await api(...calls[what]()))) return;
  const text = done[what]();
  await load();
  toast(text);
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  document.addEventListener('click', async (e) => {
    const b = e?.target?.closest?.('[data-care]');
    if (!b || b.disabled) return;
    e.preventDefault();
    b.disabled = true;
    try {
      await careClick(b.dataset.care, Number(b.dataset.id));
    } catch (err) {
      error(err.message);
    } finally {
      b.disabled = false;
    }
  });
}
