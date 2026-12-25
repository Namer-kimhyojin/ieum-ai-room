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
    <div class="todo-actions">${careCall(c)}${careButtons[c.kind](c).map(([label, what, main]) =>
      `<button type="button" class="${main ? 'light' : 'flat'}" data-care="${what}" data-id="${c.id}" aria-label="#${c.id} ${label}">${label}</button>`).join('')}</div></li>`;
}
// 피클 차례에서 멈춘 업무에는 피클을 부르는 길을 함께 둔다. 연결하지 않았으면 같은 주소가 연결 화면을 연다(ui/automation.js fromPc)
// ChatGPT Sites에서는 부르는 화면이 없고 같은 주소가 피클 고치기를 연다. 단추에도 그렇게 적는다
const careCall = (c) => {
  if (c.kind === 'review' || !(c.kind === 'report' || c.roles?.includes('pickle'))) return '';
  const text = typeof personalSite !== 'undefined' && personalSite ? '피클 고치기' : '피클 부르기';
  return `<a class="todo-go" href="#connect-pickle-wake" aria-label="#${c.id} ${text}">${text}</a>`;
};
// 업무함에서 바로 고치는 비서 연결. 급한 것 두 줄까지: 번호를 기다림 → 끊김 → 60일 쉬어 끊긴 피클. 누르면 그 단계가 바로 열린다
function careLinks() {
  if (DEMO || !isOwner()) return '';
  const on = (state.agents || []).filter((a) => names[a.role] && !(state.role_off || []).includes(a.role));
  const who = (k) => names[k] + ((names[k].charCodeAt(names[k].length - 1) - 0xac00) % 28 ? '이' : '가');
  const ended = (a) => typeof automationCenter !== 'undefined' && automationCenter.ended?.(a);
  const row = (a, title, note, text) => todoRow(title, note, `<a class="todo-go" href="#connect-${a.role}">${text}</a>`);
  const rows = [
    ...on.filter((a) => a.pair?.waiting).map((a) => row(a, who(a.role) + ' 번호를 기다립니다', '그 비서 화면에 나온 숫자 6자리를 적으면 연결됩니다.', '번호 적고 승인')),
    ...on.filter((a) => !a.pair?.waiting && !a.idle_at && ended(a)).map((a) => row(a, who(a.role) + ' 끊겼습니다', '다시 연결하면 이어서 일합니다.', names[a.role] + ' 다시 연결')),
    ...on.filter((a) => !a.pair?.waiting && a.idle_at && ended(a)).map((a) => row(a, who(a.role) + ' 60일 쉬어 끊겼습니다', '오래 쓰지 않아 저절로 끊긴 것입니다.', names[a.role] + ' 다시 연결')),
  ];
  // 두 줄까지만 보이고, 더 있으면 있다고 말한다
  return rows.slice(0, 2).join('') + (rows.length > 2 ? todoRow('그 밖에 ' + (rows.length - 2) + '명 더', '연결을 확인할 비서입니다.', '<a class="todo-go" href="#operations">비서 연결 보기</a>') : '');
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
