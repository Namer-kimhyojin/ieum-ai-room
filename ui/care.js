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
  returned: (c) => careBack(c.returned),
};
// 같은 비서가 같은 앞 비서에게 두 번 되돌린 업무(서버 worker/workflow.js flowReturned). 예: '두 번 되돌려짐 · 닷츠 → 제미나이 · 까닭: 원문을 볼 수 없음'
const careBack = (p) => (p.count > 2 ? p.count + '번' : '두 번') + ' 되돌려짐 · ' + names[p.from] + ' → ' + names[p.target] + (p.reason ? ' · 까닭: ' + (p.reason.length > 80 ? p.reason.slice(0, 80) + '…' : p.reason) : '');
// 늦은 비서의 마지막 접속과 까닭 한 줄(서버 worker/care.js careSigns). 예: '제미나이 · 마지막 접속 오늘 09:14 · 연결이 끊김'
const careSmall = (text) => `<small class="care-sign">${h(text)}</small>`;
const careNotes = (c) => (c?.returned && c.kind !== 'returned' ? careSmall(careBack(c.returned)) : '') + (c?.signs || []).map((s) => careSmall(s.note)).join('');
// 끊긴 비서는 그 자리에서 다시 연결한다. 피클은 피클 부르기 단추가 따로 있다.
const careFix = (c) => (isOwner() ? (c?.signs || []).filter((s) => s.why === 'cut' && s.role !== 'pickle').slice(0, 1)
  .map((s) => `<a class="todo-go" href="#connect-${s.role}" aria-label="#${c.id} ${names[s.role]} 다시 연결">${names[s.role]} 다시 연결</a>`).join('') : '');
// 업무 자세히의 ‘확인 필요’ 칸에 붙는 같은 글(ui/app.js stepHtml)
function careSigns(id) {
  const list = typeof state === 'undefined' || DEMO ? [] : isOwner() ? state?.care : state?.late, c = Array.isArray(list) && list.find((x) => x.id === id);
  if (!c) return '';
  return isOwner() ? (c.kind === 'returned' ? careSmall(careBack(c.returned)) : careNotes(c)) + careFix(c) : c.note ? careSmall(c.note) : '';
}
// [단추 이름, 하는 일, 강조]
// 이음이 챙기는 업무(managed)는 [다시 부르기]: 단계 번호를 바꾸지 않아 일하던 비서가 그대로 낼 수 있다.
const careAgain = ['다시 부르기', 'nudge', true];
const careButtons = {
  waiting: (c) => c.managed ? [careAgain, ['닫기', 'close']] : [[c.asked ? '다시 맡기기' : '자동으로 맡기기', 'ask', true], ['닫기', 'close']],
  late: (c) => [c.managed ? careAgain : ['다시 맡기기', 'retry', true], ['닫기', 'close']],
  blocked: () => [['다시 맡기기', 'retry', true], ['닫기', 'close']],
  report: () => [['업무 열기', 'open'], ['닫기', 'close']],
  collect: () => [['보고 요청', 'collect', true], ['닫기', 'close']],
  review: () => [['보고 확인', 'open', true]],
  returned: () => [['업무 열기', 'open'], ['닫기', 'close']],
};
// 다른 비서에게 넘길지 나에게 묻는 줄(서버 worker/manager.js). 답이 없으면 그대로 기다린다.
// 서버가 auto_at(답을 기다리는 끝)을 주면 그때 이음이 넘긴다고 덧붙인다. 예: '… 듀엣에게 넘길까요? 답이 없으면 18:30에 이음이 넘깁니다.'
// 한 업무에 늦은 비서가 둘이면 한 줄로 묻고, 단추 하나로 모두 처리한다(careClick이 그 업무의 물음을 모두 찾는다).
// 예: '#4 안내문 · 뮤즈·닷츠의 결과가 오지 않음(내가 고른 담당). 듀엣에게 넘길까요? [듀엣에게 넘기기] [계속 기다리기]'
const askWhy = { mine: '(내가 고른 담당)', twice: '(이미 두 번 넘김)' };
const askNames = (list) => [...new Set(list)].map((k) => names[k]).join('·');
const askTo = (list) => askNames(list.map((m) => m.target).filter(Boolean));
const askOf = (id) => (state?.managed || []).filter((m) => m.kind === 'ask' && m.id === id && names[m.role]);
const askText = (list) => {
  const why = new Set(list.map((m) => m.why)), to = askTo(list), slow = askNames(list.filter((m) => m.why === 'slow').map((m) => m.target).filter(Boolean));
  const auto = to ? Math.min(...list.map((m) => m.auto_at).filter(Number.isFinite)) : Infinity;
  return askNames(list.map((m) => m.role)) + '의 결과가 오지 않음' + ((why.size === 1 && askWhy[list[0].why]) || '') + (to ? '. ' + to + '에게 넘길까요?' : ' · 대신 맡을 비서가 없음') + (slow ? ' ' + slow + '도 최근에 답이 없었습니다' : '') +
    (Number.isFinite(auto) ? (slow ? '.' : '') + (dueNow() >= auto ? ' 답이 없어 곧 이음이 넘깁니다.' : ' 답이 없으면 ' + dueClock(auto) + '에 이음이 넘깁니다.') : '');
};
function askRow(list) {
  const [m] = list, to = askTo(list), c = (Array.isArray(state?.care) ? state.care : []).find((x) => x.id === m.id);
  const act = (label, what, main) => `<button type="button" class="${main ? 'light' : 'flat'}" data-care="${what}" data-id="${m.id}" aria-label="#${m.id} ${label}">${label}</button>`;
  return `<li class="todo care-ask"><button type="button" class="todo-text" data-care="open" data-id="${m.id}"><small>#${String(m.id).padStart(3, '0')}</small> <b>${h(m.title)}</b>
      <span>${h(askText(list))}</span>${careNotes(c)}</button>
    <div class="todo-actions">${careFix(c)}${to ? act(to + '에게 넘기기', 'hand', true) : ''}${act('계속 기다리기', 'wait')}</div></li>`;
}
function careRow(c) {
  const known = careText[c.kind];
  if (!known) return '';
  return `<li class="todo care-${c.kind}"><button type="button" class="todo-text" data-care="open" data-id="${c.id}"><small>#${String(c.id).padStart(3, '0')}</small> <b>${h(c.title)}</b>
      <span>${h(known(c))}</span>${careNotes(c)}</button>
    <div class="todo-actions">${careFix(c)}${careCall(c)}${careButtons[c.kind](c).map(([label, what, main]) =>
      `<button type="button" class="${main ? 'light' : 'flat'}" data-care="${what}" data-id="${c.id}" aria-label="#${c.id} ${label}">${label}</button>`).join('')}</div></li>`;
}
// 피클이 오지 않아 이음이 대신 맡기려 했지만 맡기지 못한 배정 요청(서버 worker/manager.js). 풀리면 이음이 이어서 맡긴다.
// 예: '강연 안내문 · 정한 담당 닷츠가 꺼져 있거나 연결되지 않아 기다립니다. … [닷츠 다시 연결]'
const planWhy = {
  off: (m) => '정한 담당 ' + m.roles.slice(0, -1).map((k) => names[k] + '·').join('') + manageEnds(m.roles.at(-1), '이', '가') + ' 꺼져 있거나 연결되지 않아 기다립니다. 켜거나, 맡기기를 취소하고 다시 맡기세요',
  none: () => '맡을 비서가 없어 기다립니다. 비서를 연결하거나 켜면 이음이 나눠 맡깁니다',
  stuck: () => '이음이 나눠 맡기지 못했습니다. 피클을 부르면 피클이 나눕니다',
};
// 단추는 까닭을 바로 푸는 곳으로 간다: 끊긴 비서는 그 비서의 다시 연결, 맡기지 못했으면 피클 부르기, 그 밖에는 비서 연결
function planAsk(m) {
  const off = m.why === 'off' && m.roles?.length, why = off ? 'off' : m.why === 'none' ? 'none' : 'stuck';
  const cut = off && typeof automationCenter !== 'undefined' && m.roles.find((k) => !(state.role_off || []).includes(k) && (state.agents || []).some((a) => a.role === k && automationCenter.ended?.(a)));
  const go = why === 'stuck' ? pickleGo() : `<a class="todo-go" href="#${cut ? 'connect-' + cut : 'operations'}">${cut ? names[cut] + ' 다시 연결' : '비서 연결 보기'}</a>`;
  return `<li class="todo care-ask"><div class="todo-text"><b>${h(m.title)}</b><span>${h(planWhy[why](m))}</span></div>
    <div class="todo-actions">${go}</div></li>`;
}
// 피클 화면의 늦은 일(서버 worker/manager.js manageList). 단추는 최종 보고와 같은 길로 보낸다. 읽기 전용으로 승인된 옛 브라우저에는 단추가 없다.
// 예: '#41 안내문 · 뮤즈의 결과가 늦음 · 1번 부름 [독려] [넘기기]'
function lateRow(m) {
  const act = (label, what, main) => `<button type="button" class="${main ? 'light' : 'flat'}" data-care="${what}" data-id="${m.id}" data-role="${m.role}" aria-label="#${m.id} ${names[m.role]} ${label}">${label}</button>`;
  return `<li class="todo care-late"><button type="button" class="todo-text" data-care="open" data-id="${m.id}"><small>#${String(m.id).padStart(3, '0')}</small> <b>${h(m.title)}</b>
      <span>${h(names[m.role] + '의 결과가 늦음' + (m.nudges ? ' · ' + m.nudges + '번 부름' : '') + (state.legacy_browser ? ' · 이 브라우저는 읽기만 됩니다' : ''))}</span>${m.note ? careSmall(m.note) : ''}</button>
    <div class="todo-actions">${state.legacy_browser ? '<span class="care-again">다시 연결하세요</span>' : act('독려', 'nudge', true) + act('넘기기', 'hand')}</div></li>`;
}
// 피클 차례에서 멈춘 업무에는 피클을 부르는 길을 함께 둔다. 연결하지 않았으면 같은 주소가 연결 화면을 연다(ui/automation.js fromPc)
// ChatGPT Sites에서는 부르는 화면이 없고 같은 주소가 피클 고치기를 연다. 단추에도 그렇게 적는다
const pickleGo = (id) => {
  const text = typeof personalSite !== 'undefined' && personalSite ? '피클 고치기' : '피클 부르기';
  return `<a class="todo-go" href="#connect-pickle-wake"${id ? ` aria-label="#${id} ${text}"` : ''}>${text}</a>`;
};
const careCall = (c) => (c.kind !== 'review' && (c.kind === 'report' || c.roles?.includes('pickle')) ? pickleGo(c.id) : '');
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
// 한 비서 때문에 멈춘 일만. 작업실 카드와 3D 현황판에서 그 비서를 누르면 바로 넘기거나 다시 부를 수 있다(ui/office.js card).
// 예) 뮤즈 카드 → '#4 안내문 · 뮤즈의 결과가 오지 않음. 듀엣에게 넘길까요? [듀엣에게 넘기기] [계속 기다리기]'
function careFor(k) {
  if (DEMO || !isOwner()) return '';
  const asks = [...new Set((state?.managed || []).filter((m) => m.kind === 'ask' && m.id && m.role === k).map((m) => m.id))];
  const late = (Array.isArray(state?.care) ? state.care : []).filter((c) => ['waiting', 'late', 'blocked'].includes(c.kind) && c.roles?.includes(k) && !asks.includes(c.id));
  const rows = [...asks.map((id) => askRow(askOf(id))), ...late.map(careRow)];
  return rows.length ? `<ul class="of-care" aria-label="${names[k]}의 늦은 일">${rows.slice(0, 2).join('')}</ul>` : '';
}
// ‘지금 할 일’(app.js todoBand)에 들어가는 줄들. 세 건이 넘으면 나머지는 접는다.
function careBand() {
  if (DEMO) return '';
  // 늦은 일(late)은 서버가 피클에게만 준다.
  if (!isOwner()) return canPost() ? careFold((Array.isArray(state?.late) ? state.late : []).filter((m) => names[m.role]).map(lateRow)) : '';
  // 묻는 줄이 먼저다. 같은 업무의 늦음 줄은 접는다.
  const asks = (state?.managed || []).filter((m) => m.kind === 'ask' && (m.plan || names[m.role])), asked = new Set(asks.map((m) => m.id).filter(Boolean));
  return careFold([...asks.filter((m) => m.plan).map(planAsk), ...[...asked].map((id) => askRow(askOf(id))), ...(Array.isArray(state?.care) ? state.care : []).filter((c) => !(asked.has(c.id) && ['late', 'waiting'].includes(c.kind))).map(careRow)]);
}
function careFold(rows) {
  const more = rows.slice(careShown);
  return rows.slice(0, careShown).join('') +
    (more.length ? `<li class="todo-more"><details><summary>${more.length}건 더 보기</summary><ul>${more.join('')}</ul></details></li>` : '');
}
// 업무 자세히의 단추. 챙기는 업무가 늦어졌을 때만 [다시 시도] 자리에 놓는다(ui/app.js flowControls).
function careNudge(j) {
  const late = isOwner() && state?.care?.some?.((c) => c.id === j.id && c.managed && c.kind === 'late');
  return late ? `<button type="button" class="primary" data-care="nudge" data-id="${j.id}">다시 부르기</button>` : '';
}
// 이음이 늦은 비서를 다시 부르거나 다른 비서에게 넘긴 일. 최근 세 줄만 보인다(서버 worker/manager.js).
// 예) #041 안내문 · 닷츠가 늦어 듀엣에게 넘겼습니다 · 14:20 [되돌리기]
const manageEnds = (k, some, none) => names[k] + ((names[k].charCodeAt(names[k].length - 1) - 0xac00) % 28 ? some : none);
const manageWhom = (k) => manageEnds(k, '을', '를');
const manageWhy = {
  late: (k) => manageEnds(k, '이', '가') + ' 늦어 ',
  off: (k) => manageEnds(k, '이', '가') + ' 꺼져 있어 ',
  quota: (k) => names[k] + '의 오늘 무료 사용량이 끝나 ',
  // 내가 고른 담당이 늦어 넘길지 물었는데 답이 없어 이음이 넘긴 일. 예) 뮤즈가 늦고 물음에 답이 없어 듀엣에게 넘겼습니다
  quiet: (k) => manageEnds(k, '이', '가') + ' 늦고 물음에 답이 없어 ',
  owner: (k) => '내가 ' + names[k] + '의 일을 ',
  pickle: (k) => '피클이 ' + names[k] + '의 일을 ',
};
const manageWho = { owner: '내가 ', pickle: '피클이 ' };
const assignWhy = { off: ['꺼져 있고', '꺼져 있어'], link: ['연결되지 않고', '연결되지 않아'], slow: ['답이 없고', '답이 없어'] };
const manageText = {
  // 피클이 오지 않아 이음이 대신 나눠 맡긴 업무
  // out은 내가 고른 후보 가운데 자리를 내준 비서와 까닭. 예) '피클이 오지 않고 뮤즈가 연결되지 않아 듀엣에게 맡겼습니다'
  assign: (m) => {
    const out = (m.out || []).filter((x) => names[x.role] && assignWhy[x.why]), who = askNames(m.roles);
    return out.length ? '피클이 오지 않고 ' + out.map((x, i) => manageEnds(x.role, '이', '가') + ' ' + assignWhy[x.why][Number(i === out.length - 1)]).join(' ') + ' ' + who + '에게 맡겼습니다'
      : '피클이 오지 않아 ' + who + '에게 나눠 맡겼습니다';
  },
  // 피클이 최종 보고하러 오지 않아 이음이 정리를 맡기거나 그 문서로 마감한 업무(target은 정리한 비서)
  stand: (m) => '피클이 오지 않아 ' + names[m.target] + '에게 정리를 맡김',
  close: (m) => '피클 대신 마감 · ' + names[m.target] + ' 정리',
  nudge: (m) => (manageWho[m.actor] || '') + manageWhom(m.role) + ' ' + (m.count > 1 ? m.count + '번 ' : '') + '다시 불렀습니다',
  hand: (m) => m.used ? names[m.target] + '에게 넘겼다가 ' + manageEnds(m.role, '이', '가') + ' 늦게 보낸 글을 썼습니다'
    : m.late ? (m.target ? names[m.target] + '에게' : '다음 단계로') + ' 넘긴 뒤 ' + names[m.role] + '의 글이 늦게 왔습니다' + (m.said ? '. “' + m.said + '”' : '')
    : m.undone ? (m.target ? names[m.target] + '에게 ' : '다음 단계로 ') + '넘겼다가 ' + names[m.role] + '에게 되돌렸습니다'
    : (manageWhy[m.why] || manageWhy.late)(m.role) + (m.target ? names[m.target] + '에게' : '다음 단계로') + ' 넘겼습니다',
};
// [되돌리기]는 새 담당이 아직 안 냈을 때만 온다(undo). 옛 담당의 글이 늦게 와 있으면 되돌리면서 그 글을 결과로 쓴다.
function manageButton(m) {
  const [label, what, id] = m.kind === 'hand' ? (m.undo ? [m.late ? '이 글 쓰기' : '되돌리기', 'undo', m.record] : []) : m.waiting ? ['다시 부르기', 'nudge', m.id] : [];
  return what ? `<div class="todo-actions"><button type="button" class="flat" data-care="${what}" data-id="${id}" data-role="${m.role}" aria-label="#${m.id} ${names[m.role]} ${label}">${label}</button></div>` : '';
}
function manageBand() {
  const list = !DEMO && isOwner() && Array.isArray(state?.managed) ? state.managed.filter((m) => manageText[m.kind]) : [];
  if (!list.length) return '';
  return `<section class="managed-band" aria-label="이음이 챙긴 일"><h2>이음이 챙긴 일</h2><ul>${list.slice(0, 3).map((m) => `<li class="managed-item"><button type="button" class="todo-text" data-care="open" data-id="${m.id}"><small>#${String(m.id).padStart(3, '0')}</small> <b>${h(m.title)}</b>
      <span>${h(manageText[m.kind](m) + (m.reason ? ' · ' + m.reason : '') + ' · ' + time(m.at).replaceAll(' ', '\u00a0'))}</span></button>
    ${manageButton(m)}</li>`).join('')}</ul></section>`;
}
// ── 기한 ── 이음이 비서 한 명을 언제까지 기다리고(due), 그래도 없으면 언제 넘기는지(hand). ask는 넘기기 전에 나에게 먼저 묻는다는 뜻(서버 worker/manager.js).
// 예) { id: 7, role: 'muse', since: 1798520400, due: 1798527600, hand: 1798533000, ask: false } → '뮤즈 15:00까지 · 안 오면 16:30쯤 다른 비서에게 넘김'
let dueList = [], dueKey = null, dueBusy = null, dueOff = false;
const dueNow = () => (typeof now === 'function' ? now() : Math.floor(Date.now() / 1000));
// 오늘이면 시각만, 다른 날이면 날짜도 적는다. 예) 15:00 / 12. 30. 09:00
const dueClock = (t, at = dueNow()) => {
  const a = time(t), cut = a.lastIndexOf(' ');
  return cut > 0 && a.slice(0, cut) === time(at).slice(0, cut) ? a.slice(cut + 1) : a;
};
const dueText = (t, at) => {
  const late = at >= t.due, then = t.ask ? '넘길지 물음' : '다른 비서에게 넘김';
  const hand = !t.hand ? '' : at >= t.hand ? '곧 ' + then : (late ? '' : '안 오면 ') + dueClock(t.hand, at) + '쯤 ' + then;
  return names[t.role] + (late ? ' 기한 지남(' + dueClock(t.due, at) + ')' : ' ' + dueClock(t.due, at) + '까지') + (hand ? ' · ' + hand : '');
};
// 그 업무에서 기다리는 비서마다 한 줄
const dueLines = (id, at = dueNow()) => dueList.filter((t) => t.id === id).map((t) => dueText(t, at));
// 업무 자세히 ‘다음에 할 일’에 붙는 줄(ui/app.js stepHtml)
const dueSigns = (id) => dueLines(id).map((s) => careSmall('기한 · ' + s)).join('');
// 가장 이른 기한 하나. 업무 목록과 작업실 자리(ui/office.js)에 쓴다. 예) dueTag([7], 'muse') → { text: '15:00까지', late: false }
function dueTag(ids, role, at = dueNow()) {
  const [first] = dueList.filter((t) => ids.includes(t.id) && (!role || t.role === role)).sort((a, b) => a.due - b.due);
  return !first ? null : at >= first.due ? { text: '기한 지남', late: true } : { text: dueClock(first.due, at) + '까지', late: false };
}
const dueChip = (id) => {
  const d = dueTag([id]);
  return d ? `<span class="job-due${d.late ? ' is-late' : ''}">${d.text}</span>` : '';
};
// 기한을 서버에서 받는다. 관리자 화면에서만, 열린 업무나 챙긴 일이 달라졌을 때만. 기한이 달라졌으면 true(다시 그릴 것).
// 기한을 모르는 옛 서버(400)에는 다시 묻지 않고, 받지 못해도 알리지 않는다. 뒤에서 읽는 일이라 본인 확인 창도 띄우지 않는다(api의 셋째 값).
function dueSync() {
  if (DEMO || dueOff || typeof state === 'undefined' || !state || !isOwner()) {
    dueList = [];
    dueKey = null;
    return Promise.resolve(false);
  }
  const open = (state.jobs || []).filter((j) => !j.final && j.lifecycle !== 'closed');
  const key = JSON.stringify([open.map((j) => [j.id, Object.entries(j.results || {}).map(([k, v]) => k + (v ? 1 : 0)).join(), j.flow?.version, j.flow?.active]), state.managed || []]);
  if (key === dueKey) return dueBusy || Promise.resolve(false);
  dueKey = key;
  const put = (next) => {
    const changed = JSON.stringify(next) !== JSON.stringify(dueList);
    dueList = next;
    return changed;
  };
  if (!open.length) return Promise.resolve(put([]));
  const mine = (dueBusy = api('manage', { action: 'terms' }, true).then(
    (out) => put((Array.isArray(out?.terms) ? out.terms : []).filter((t) => Number.isInteger(t?.id) && names[t.role] && Number.isFinite(t.due))),
    (e) => {
      if (e?.status === 400) dueOff = true;
      else if (dueKey === key) dueKey = null;
      return e?.status === 400 ? put([]) : false;
    },
  ).finally(() => {
    if (dueBusy === mine) dueBusy = null;
  }));
  return mine;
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
// id는 업무 번호. 되돌리기(undo)만 챙긴 일의 기록 번호다. 묻는 줄의 넘기기와 계속 기다리기는 그 업무의 물음을 모두 처리한다.
async function careClick(what, id, target) {
  const c = (state.care || []).find((x) => x.id === id);
  if (what === 'open') {
    pick = id;
    term = '';
    filter = '전체';
    // 작업실의 할 일 줄에서 눌렀으면 업무함으로 옮긴다(옮기지 않으면 작업실만 다시 그려져 아무 일도 안 일어난다)
    if (typeof mode !== 'undefined' && mode !== 'jobs' && typeof switchBoard === 'function') {
      history.replaceState(null, '', location.pathname + '#jobs');
      switchBoard('jobs');
    }
    mobileDetail = true;
    render();
    document.getElementById('detail')?.scrollIntoView?.({ block: 'start' });
    return;
  }
  // 피클 화면은 최종 보고와 같은 길로만 보낸다(ui/app.js api).
  const send = (action, more = {}) => [isOwner() ? 'manage' : 'final', { action, id, ...(target ? { target } : {}), ...more }];
  const calls = {
    ask: () => ['dispatch', { id, previous: c.previous, confirm: true }],
    retry: () => ['flow', { id, action: 'retry', version: c.version }],
    nudge: () => send('nudge'),
    hand: () => send('hand'),
    undo: () => ['manage', { action: 'undo', id }],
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
  const asks = isOwner() && ['hand', 'wait'].includes(what) ? askOf(id).filter((m) => what === 'wait' || m.target) : [];
  if (asks.length) {
    const said = [];
    try {
      for (const m of asks) said.push((await api('manage', what === 'wait' ? { action: 'wait', id: m.record } : { action: 'hand', id, target: m.role, to: m.target }))?.message);
    } finally {
      await load();
    }
    toast([...new Set(said.filter(Boolean))].join(' '));
    return;
  }
  if (!calls[what] || (['ask', 'retry', 'collect'].includes(what) && !c)) throw Error('업무 상태가 바뀌었습니다. 새로고침하세요.');
  const out = await api(...calls[what]());
  if (!out) return;
  const text = done[what]?.() ?? out.message;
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
      await careClick(b.dataset.care, Number(b.dataset.id), b.dataset.role);
    } catch (err) {
      error(err.message);
    } finally {
      b.disabled = false;
    }
  });
}
