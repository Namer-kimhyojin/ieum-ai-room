// 화면을 새로 그려도 키보드로 보던 자리를 지킨다. 새로 그리기 전에 focusSpot으로 기억하고 뒤에 focusBack으로 돌아간다.
// 이름(id)이 없는 단추는 담긴 값과 어느 일의 것인지로 찾는다. 예) 활동 기록의 ‘듀엣 · 토론 #1’ 줄에 있는 ‘열기’
const focusables = 'a[href], button, summary, input, select, textarea, [tabindex]';
const focusKey = (el) => {
  const { index, ...data } = el.dataset; // index는 새로 그릴 때마다 바뀌는 차례
  return JSON.stringify([el.id, el.tagName, data, el.getAttribute('aria-label'), el.closest('[data-event]')?.dataset.event, el.parentElement?.dataset.panel]);
};
const focusSame = (box, key) => [...box.querySelectorAll(focusables)].filter((x) => focusKey(x) === key);
function focusSpot(box, el = document.activeElement) {
  if (!el || el === box || !box?.contains?.(el)) return null;
  const key = focusKey(el);
  return { key, at: focusSame(box, key).indexOf(el) };
}
function focusBack(box, spot) {
  const same = box && spot ? focusSame(box, spot.key) : [], el = same[spot?.at] || same[0];
  el?.focus({ preventScroll: true });
  return !!el;
}

// 새로 그려도 적던 확인 번호를 지킨다. 새로 그리기 전에 부르고, 돌려받은 함수를 뒤에 부른다.
// 같은 요청의 칸에만 되돌린다. 요청이 바뀌었으면 앞의 번호는 맞지 않으므로 비운다
function markKeep() {
  const typed = labels.map((k) => '#pair-mark-' + k).flatMap((id) => { const el = $(id); return el?.value && el.dataset?.ticket ? [[id, el.value, el.dataset.ticket]] : []; });
  return () => { for (const [id, value, ticket] of typed) { const el = $(id); if (el && !el.value && el.dataset?.ticket === ticket) el.value = value; } };
}

// 보낼 글 하나와 단추. 어느 비서, 어느 길이든 이것을 함께 쓴다. 옅은 ‘복사’는 늘 남긴다.
// 여는 주소가 있으면 ‘메시지 복사하고 Claude 열기’, 휴대폰의 피클처럼 없으면 ‘피클에게 보내기’(공유 창), 둘 다 안 되면 복사만.
// text가 null이면 글은 이미 화면에 있는 것이다(id로 찾는다). 예) 피클에게 보낼 연결 글(ui/app.js pairBox)
const handheld = () => typeof navigator !== 'undefined' && (/Android|iPhone|iPad|Mobile/.test(navigator.userAgent || '') || (/Macintosh/.test(navigator.userAgent || '') && navigator.maxTouchPoints > 1));
const canShare = () => handheld() && typeof navigator.share === 'function';
const sendShown = new Set(); // 복사가 막혀 펼쳐 둔 글. 다시 그려도 펼친 채로 둔다
const sendHow = (where = '아래') => (handheld() ? '길게 눌러 복사하세요' : where + ' 글을 골라 Ctrl+C로 복사하세요');
// quiet: 옆에 더 먼저 누를 단추가 있을 때. 옅게 그린다
function sendButtons(id, text, { what = '메시지', app = '', url = '', to = '', label = to + '에게 보내기', quiet = false } = {}) {
  const shown = sendShown.has(id), strong = quiet ? 'light' : 'primary';
  const main = url ? `<a class="easy-link ${strong}" id="${id}-open" href="${h(url)}" target="_blank" rel="noopener noreferrer"${shown ? '' : ` data-send="open" data-target="${id}"`}>${shown ? '' : what + ' 복사하고 '}${h(app)} 열기 ↗</a>`
    : to && canShare() ? `<button type="button" class="${strong}" id="${id}-share" data-send="share" data-target="${id}" data-to="${h(to)}">${h(label)}</button>` : '';
  return main + (main ? action('복사', 'clip', 'copy', 'light', `id="${id}-btn" data-target="${id}" aria-label="${what} 복사"`) : action(what + ' 복사', 'clip', 'copy', strong, `id="${id}-btn" data-target="${id}"`)) +
    `<small class="send-how" id="${id}-how"${shown ? '' : ' hidden'}>${sendHow(text === null ? '위' : '아래')}</small>` +
    (text === null ? '' : `<span class="send-text" id="${id}"${shown ? '' : ' hidden'}>${h(text)}</span>`);
}
// 누른 순간 바로 끝나는 복사. 복사를 기다렸다가 앱을 열면 휴대폰이 새 창을 막는다
function copyNow(text) {
  const box = document.createElement('textarea'), before = document.activeElement;
  Object.assign(box, { value: text, readOnly: true, className: 'copy-now' });
  document.body.append(box);
  let ok = false;
  try {
    box.select();
    box.setSelectionRange(0, text.length);
    ok = document.execCommand('copy');
  } catch {}
  box.remove();
  before?.focus?.({ preventScroll: true });
  return ok;
}
function sendReveal(id) {
  sendShown.add(id);
  const el = $('#' + id), how = $('#' + id + '-how');
  if (how) how.hidden = false;
  if (!el) return;
  el.hidden = false;
  const fold = el.closest?.('details'); // 접어 둔 글은 펴야 고를 수 있다
  if (fold) fold.open = true;
  getSelection()?.selectAllChildren(el);
}
// ui/app.js가 [data-send]를 누르면 바로 부른다(기다리는 일 없이).
function sendClick(e, b) {
  const { send, target: id, to } = b.dataset, text = $('#' + id)?.textContent || '';
  if (send === 'open') {
    if (text && copyNow(text)) return toast('복사했습니다. 열린 앱에 붙여 넣으세요.');
    // 못 복사했으면 앱을 열지 않는다. 글을 펼쳐 직접 복사하게 하고, 다음에는 열기만 한다
    e.preventDefault();
    sendReveal(id);
    b.textContent = b.textContent.replace(/^.*복사하고 /, '');
    delete b.dataset.send;
    return toast('복사하지 못했습니다. ' + sendHow());
  }
  if (send !== 'share') return;
  // 공유 창을 닫은 것은 실패가 아니고, 앱을 고른 것도 보낸 것은 아니다. 왔는지는 이음 기록으로만 안다
  navigator.share({ text }).then(() => toast(`보낸 뒤 ${to}의 답을 기다립니다`), (err) => {
    if (['AbortError', 'InvalidStateError'].includes(err?.name)) return;
    sendReveal(id);
    toast('공유 창을 열지 못했습니다. ‘복사’를 누르세요.');
  });
}

// 비서 연결하기: 비서 하나를 고르면 할 일이 한 화면에 하나씩 나온다. 이음이 도착을 확인하면 저절로 다음으로 넘어간다.
// 방법은 늘 하나만 보여 주고, ‘안 돼요’를 열었을 때만 다음 방법을 보여 준다. 문구는 shared/guide.json의 easy.
// 예: 닷츠 → 1 ChatGPT에 이음 넣기 → 2 메시지 보내기 → 끝
// 이미 연결한 비서를 고칠 때도 같은 화면을 쓴다(easy.fix). 새 키(key): 1 새 키 만들기 → 2 앱에 넣기 → 끝 · 부르기(wake): 한 단계
// 피클 고치기(fix): 글 하나를 보내면 끝. 로그인이 풀려 있었을 때만 번호 승인이 끼어든다
const connectEasy = (x) => {
  const E = GUIDE.easy, A = E.auto, store = 'ieum-easy';
  // since: 이 뒤의 기록만 셈(다시 연결할 때), ended: 끝난 방법, who: 한꺼번에 연결한 비서들
  // local: 할 일이 다른 기기에 있는 단계를 이 기기에서 하기로 함, unread: 서버 기록을 읽지 못해 시작하지 못함, added: 방금 휴대폰을 등록함
  let k = null, way = null, passed = {}, since = 0, code = '', ended = '', who = [], local = false, unread = false, added = false;
  // wrote: 이번 연결에서 비서에게 보낼 글을 만든 적이 있음(하루)과 그 글의 기한. 글의 주소는 기억하지 않는다 · writing: 지금 저절로 만드는 중
  let wrote = null, writing = false;
  // why: 새 키를 만들지 못한 까닭(서버가 말한 그대로), lost: 만들어졌지만 받지 못한 키의 시각. 그 키는 앱에 넣을 수 없다
  let why = '', lost = 0;
  // re: 앱에 이미 넣어 둔 이음을 다시 연결하는 중(1). 앱 목록에 이음이 없다고 하면 처음 연결하는 글을 보여 준다(2)
  let re = 0;
  // key: 이 기기에서 다룬 새 키 { at: 만든 시각, how: 'shown' 보여 줌 | 'copied' 복사함 | 'put' 앱에 넣었다고 함 }. 키는 기억하지 않는다
  // keyRev: 방금 만든 키의 판 번호(기억 칸에는 적지 않음). 다시 읽으면 짐작한 시각을 서버가 적은 시각으로 맞춘다
  let key = null, keyRev = '';
  // later: 2단계(자동 실행)를 나중에 하기로 한 비서와 그때. 다시 누를 때까지 조르지 않는다
  let later = {};
  // swap: 연결 키로 쓰는 비서의 2단계 화면에서 ‘앱 연결로 바꾸기’를 누른 비서. 그때부터는 연결 단계를 보여 준다
  let swap = '';
  // 모두 부르기: 작업실(ui/office.js)에서 시작해 밖에 있는 비서를 차례로 연결한다. 한 명이 들어오면 다음 비서의 화면으로 저절로 넘어간다.
  // call: { roles: 부를 비서(차례대로), skip: 건너뛴 비서, at: 시작한 때, end: 끝난 때 }. 하루가 지나면 버린다
  // 예) 듀엣·닷츠·그록을 부름 → 듀엣 연결 화면 → 듀엣이 들어옴 → 닷츠 연결 화면 → … → ‘모두 들어왔습니다’
  let call = null, callRead = false;
  const callKey = 'ieum-call';
  // 다른 창에 다녀오거나 새로 고쳐도 하던 단계에서 이어 간다(하루). 끝난 비서는 첫 화면으로 돌아간다.
  let restored = false;
  function restore() {
    if (restored || !x.ready()) return;
    restored = true;
    try {
      const s = JSON.parse(localStorage.getItem(store)) || {};
      wrote = s.wrote || null;
      lost = s.lost || 0;
      key = s.key || null;
      later = s.later || {};
      if (!known(s.k) || x.now() - s.at > 86400) return;
      ({ k, way = null, passed = {}, since = 0, ended = '', who = [], local = false, re = 0, swap = '' } = s);
      if (shut() || over()) home();
    } catch {}
  }
  // ‘all’은 이 컴퓨터에서 쓰는 비서 전부. PC 연결 도구 하나로 한 번에 연결한다
  const known = (r) => r === 'all' || labels.includes(r);
  const site = () => typeof personalSite !== 'undefined' && personalSite;
  const waysOf = (r) => r === 'all' ? ['pc'] : E.order[site() ? 'site' : 'room'][r];
  const spec = (r) => r === 'all' ? { app: '' } : ({ ...E.roles[r], ...((site() && E.roles[r].site) || {}) });
  // 새 키·부르기는 연결 방법(waysOf)이 아니다. 넣으면 ‘연결됨’ 판정이 흐려진다
  const wayNow = () => (waysOf(k).includes(way) || E.fix[way] ? way : waysOf(k)[0]);
  const stepsOf = (r, w) => (w === 'pc' ? E.pc.steps : E.fix[w]?.steps || spec(r).steps);
  const save = () => { try { localStorage.setItem(store, JSON.stringify({ k, way, passed, since, ended, who, local, re, wrote, lost, key, later, swap, at: x.now() })); } catch {} };
  const newest = (...t) => Math.max(0, ...t.map((v) => v || 0));

  const pairOf = (r) => { const p = x.pair(); return p && (r === 'all' || p.roles.includes(r)) ? p : null; };
  // 번호를 적어 브라우저를 승인하는 비서인가(피클)
  const byMark = (r) => r !== 'all' && !!spec(r).steps[0].pair;
  const mine = (r) => k === 'all' || r === k;
  // 컴퓨터에 연결된 비서. 협업실이 일시정지했거나 자동 실행을 앱·서버에 두어 컴퓨터가 쉬는 것(resting)도 연결된 것이다
  const onPc = (r) => x.onPc(r) || x.resting(r);
  // 다시 연결할 때는 이번에 새 열쇠가 나간 것만 센다
  const paired = (r, from = since) => onPc(r) && (from && mine(r) ? x.keyAt(r) >= from : true);
  const joined = () => labels.filter((r) => paired(r));
  // 꺼 둔 비서. 단계를 해도 이음이 받지 않으므로 켜기부터 한다. 컴퓨터가 청한 승인을 보고 있을 때는 그것이 먼저다
  const shut = () => !!k && k !== 'all' && x.off(k) && !pairOf(k);
  // 단계마다 이음에 남은 실제 기록으로 끝났는지 본다. ‘처음부터’를 누르면 그 뒤의 기록만 센다.
  function doneOf(r, id, from = since) {
    if (id === 'approve') return r === 'all' ? joined().length > 0 : paired(r, from);
    if (id === 'install') return doneOf(r, 'approve', from) || (r === k && !!(pairOf(r) || code));
    const f = x.facts(r), c = f.conn || {}, late = (t) => (r === k && from ? t >= from : true);
    const called = newest(f.test, c.app?.last_tool_call, c.oauth?.last_tool_call, c.muse_oauth_work?.last_tool_call), again = r === k && !!from;
    // 번호로 승인하는 비서: 보낸 글이 살아 있거나 번호를 기다리는 동안은 끝이 아니다. 다시 연결할 때는 승인한 때만 센다.
    // 지금 쓰던 브라우저가 다녀간 것은 승인이 아니다
    if (id === 'connect' && byMark(r)) return f.access.ok && !(r === k && x.pairAt(r)) && late(newest(c.app?.authorized_at, approvedAt(c)));
    // 다시 연결할 때는 새로 승인한 것만 센다. 옛 연결이 예약대로 다녀간 것은 새 연결이 아니다
    if (id === 'connect') return f.access.ok && late(newest(c.app?.authorized_at, c.oauth?.authorized_at, c.muse_oauth_work?.authorized_at, ...(again ? [] : [c.last_seen, called])));
    // 앱이 승인만 받아 갔으면 비서가 그 승인으로 들어올 때까지 기다린다
    if (['message', 'say'].includes(id) && taken(r)) return false;
    // 승인하기 전에 온 시험은 새로 승인한 브라우저의 것이 아니다
    // 다시 연결하며 ‘했어요’를 눌렀으면 그 뒤에 들어온 것만 센다
    const told = again ? passed['app:' + spec(r).steps[0].id] || 0 : 0;
    if (id === 'message') return !!f.test && late(f.test) && f.test >= told && !(byMark(r) && (again || !c.last_seen) && f.test < approvedAt(c));
    if (id === 'say') return !!called && late(called) && called >= told;
    if (id === 'plugin') return !again && !!f.test;
    // 새 키: 키를 만든 때와, 그 키로 들어온 때. 쉬는 중(일시정지·다른 방식이 맡음)에 들어온 것(grace)도 들어온 것이다
    if (id === 'newkey') return !!f.row.app?.issued_at && late(f.row.app.issued_at);
    if (id === 'paste') return doneOf(r, 'newkey', from) && byNewKey(r) >= f.row.app.issued_at;
    if (id === 'wake') return !!visited(r) && late(visited(r));
    // 고치기: 승인했거나(2단계로), 키 없이 들어왔거나(끝)
    if (id === 'repair') return doneOf(r, 'came', from) || (!x.pairAt(r) && !!approvedAt(c) && late(approvedAt(c)));
    if (id === 'came') return cameKeyless(r, from) > 0;
    return false;
  }
  // 전용 브라우저를 승인한 때(worker/index.js connections). 비서가 아직 들어오지 않았어도 있다.
  // 마지막으로 들어온 때보다 뒤이면 승인이 아니라 쉬는 중에 다녀간 때이므로 세지 않는다
  const approvedAt = (c) => (c.connected && !(c.last_seen && c.last_seen < c.browser_approved) && c.browser_approved) || 0;
  // 앱이 승인을 받아 가기만 하고 비서는 아직 그 승인으로 들어오지 않았으면 그 시각. 예전에 다녀간 기록으로 연결됐다고 하지 않는다.
  // 승인이 여럿이면 하나라도 쓰고 있으면 된다. 번호로 승인한 브라우저를 쓰는 피클은 그 브라우저로 들어온다
  function taken(r) {
    const f = x.facts(r), c = f.conn || {};
    const live = c.connected && byMark(r) ? [] : [c.app, c.oauth, c.muse_oauth_work].filter((g) => g?.authorized_at && !(g.access_expired && !g.refresh_available));
    const at = newest(...live.map((g) => g.authorized_at));
    // 뮤즈는 할 일이 있는지 묻기만 해도(asked) 그 승인으로 들어온 것이다. 도구를 부른 때에는 적히지 않는다
    return f.app >= at || live.some((g) => g.last_tool_call >= g.authorized_at || (g === c.muse_oauth_work && f.asked >= g.authorized_at)) ? 0 : at;
  }
  // 오늘이면 시각만, 어제부터는 날짜도. 예) 04:31 · 12. 17. 23:10
  const when = (t) => (x.day(t).slice(0, -5) === x.day(x.now()).slice(0, -5) ? x.clock(t) : x.day(t));
  const tookNote = (t) => `승인했습니다 · ${when(t)}. 이제 메시지를 보내세요`;
  // 전용 브라우저에서 누른 ‘연결 시험’의 때. 보낸 글을 만든 뒤, 승인했으면 승인한 뒤의 것만 센다.
  // 키로 들어온 다른 앱이나 예약 조회는 세지 않고, 번호를 기다리는 동안은 끝이 아니다
  function cameKeyless(r, from = since) {
    const f = x.facts(r), t = f.row.native?.last_test || 0, made = wroteNow() ? wrote.until - 900 : 0;
    return !x.asking(r) && t >= newest(from, made, approvedAt(f.conn || {})) ? t : 0;
  }
  const byNewKey = (r) => { const a = x.facts(r).row.app || {}; return newest(a.last_test, a.last_poll, a.grace); };
  function called(r) {
    const f = x.facts(r), c = f.conn || {};
    return newest(f.access.at, f.test, f.poll, c.app?.last_tool_call, c.oauth?.last_tool_call, c.muse_oauth_work?.last_tool_call);
  }
  // 이 비서가 마지막으로 이음에 들어온 때
  const visited = (r) => newest(called(r), x.facts(r).conn?.last_seen, byNewKey(r));
  // 기록으로 가릴 수 없는 1단계(앱이 옛 승인을 그대로 씀)는 다시 연결할 때 ‘했어요’로 넘어간다. 끝은 그 뒤에 들어온 기록이다
  const allDone = (r, w, from = since) => stepsOf(r, w).every((s, i) => doneOf(r, s.id, from) || (!i && w === 'app' && r === k && !!from && !!passed['app:' + s.id]));
  const linked = (r) => (since && r === k ? false : waysOf(r).some((w) => allDone(r, w)));
  // 끝난 방법(app·pc). 한 번 끝난 안내는 나중에 컴퓨터를 꺼도 ‘마무리하는 중’으로 돌아가지 않는다
  function over() {
    if (!k) return '';
    if (k !== 'all' && byMark(k)) follow(x.pairAt(k));
    const now = allDone(k, wayNow()) ? wayNow() : since ? '' : waysOf(k).find((v) => allDone(k, v)) || '';
    const all = now && k === 'all' ? labels.filter((r) => who.includes(r) || paired(r)) : who;
    if (now === 'fix' && now !== ended) dropLetter(k);
    if ((now && now !== ended) || all.length !== who.length) { ended = now; who = all; save(); }
    return ended;
  }
  // 보낸 연결 글이 살아 있는 동안 화면을 그 연결에 맞춘다. 이미 연결된 비서의 ‘끝났습니다’를 열어 두었어도 번호 요청이 오면 번호 칸으로 돌아간다.
  // 그 글을 만든 때(기한 15분 전)부터 센다. 취소되거나 시간이 지나도 옛 연결로 끝났다고 하지 않는다
  function follow(p) {
    // 고치기는 끝난 뒤에 번호 요청이 왔을 때만 돌아간다. 살아 있는 글은 아래에서 스스로 취소한다
    if (p && wayNow() === 'fix') { if (ended && x.asking(k)) { fresh(); save(); } return ended ? undefined : noteWrote(p); }
    if (!p || E.fix[wayNow()]) return;
    const app = waysOf(k)[0];
    if (ended || !since) {
      if (wayNow() !== app && !x.asking(k)) return;
      // 연결을 끝낸 적이 있는 피클이면 고치던 중이다. 처음 연결 화면으로 되돌리면 시험이 와도 끝나지 않는다
      if (ended || x.facts(k).access.ok) { fresh(); way = x.facts(k).access.ok && doneOf(k, 'message', 0) ? 'fix' : app; since = p.until - 900; save(); }
    }
    if ([app, 'fix'].includes(wayNow())) noteWrote(p);
  }
  // 고치기가 끝나 쓸 일이 없어진 연결 글을 취소한다. 다른 기기가 먼저 취소했으면 그대로 둔다
  function dropLetter(r) {
    const p = x.pairAt(r);
    if (!p || x.asking(r)) return;
    api('deny', { role: r, ticket: p.ticket }).then(() => { const a = state?.agents?.find((v) => v.role === r); if (a?.pair?.ticket === p.ticket) a.pair = null; }, () => {});
  }
  // 앱에 이음을 넣은 적이 있는가(before 앞의 승인). 있으면 앱 목록에 이음이 있으니 주소를 또 넣지 않는다
  function hadApp(r, before) {
    const c = (r !== 'all' && x.facts(r).conn) || {};
    return [c.app, c.oauth, c.muse_oauth_work].some((o) => o?.authorized_at && o.authorized_at < before) || !!(c.account_setup || c.account);
  }
  const relinks = (s) => re === 1 && s.id === 'connect' && !s.pair;
  const fresh = () => { passed = {}; ended = ''; who = []; };
  const home = () => { k = null; code = why = swap = ''; since = re = 0; local = unread = added = false; sendShown.clear(); fresh(); };
  // 마지막으로 이음에 들어온 때. 예) 방금 확인 · 20분 전 확인 · 3일 전 확인
  function seen(r, last = 0) {
    const at = newest(last, x.seen(r), called(r));
    const m = Math.floor((x.now() - at) / 60);
    return !at ? '' : ' · ' + (m < 5 ? '방금' : m < 60 ? m + '분 전' : m < 1440 ? Math.floor(m / 60) + '시간 전' : Math.floor(m / 1440) + '일 전') + ' 확인';
  }
  // 한 줄 상태 · 색 · 단추 이름. 단추 이름이 비면 누를 것이 없는 줄이다
  function status(r) {
    if (x.off(r)) return ['꺼 둠', '', ''];
    // 연결은 됐지만 스스로 일하게 하는 2단계가 남았으면 그것을 알린다. 예) 닷츠 · 연결됨 · 2단계 남음 → [2단계 설정]
    if (waysOf(r).some((w) => allDone(r, w, 0))) return autoLeft(r) ? [A.left, 'ok', A.go] : ['연결됨' + seen(r), 'ok', '보기'];
    // 앱 승인이 끝났어도 연결 키로 잘 쓰고 있으면 고칠 것이 없다
    if (x.byKey(r)) return autoLeft(r) ? [A.keyLeft, 'by-key', A.go] : ['연결 키로 쓰는 중' + seen(r, x.keySeen(r)), 'by-key', '연결 바꾸기'];
    if (x.facts(r).access.bad) return ['끊겼습니다', 'bad', '다시 연결'];
    if (x.pcAway(r)) return ['컴퓨터가 꺼져 있어요', 'mid', '방법 보기'];
    if (x.pcError(r)) return ['컴퓨터에서 확인해 주세요', 'bad', '방법 보기'];
    // 상태를 다 받기 전에는 연결이 풀린 것처럼 말하지 않는다
    if (!x.checked()) return [x.failed() ? '지금은 알 수 없음' : '확인하는 중', '', ''];
    return x.facts(r).access.ok ? [taken(r) ? '승인했습니다 · 메시지를 보낼 차례' : '거의 다 했어요', 'mid', '이어서 하기'] : ['연결 전', '', '연결하기'];
  }
  // 목록에서 빨갛게 보이는 비서. 맨 위 띠(ui/automation.js)가 이것을 그대로 써서 둘이 반대로 말하지 않는다
  function trouble(r) {
    const [title, tone, act] = status(r), wrong = x.pcError(r);
    if (tone !== 'bad') return null;
    return x.facts(r).access.bad ? { kind: 'relink', title, act, note: '앱에서 받은 승인이 끝났습니다. 다시 연결하면 이어서 일합니다.' }
      : { kind: 'computer', title, act, note: x.pcHost(r) + ' · ' + wrong };
  }

  // 이 비서의 컴퓨터가 꺼져서 멈춘 줄인가. 앱으로도 연결돼 있으면 아니다
  const offPc = (r) => !!x.pcAway(r) && status(r)[1] === 'mid';

  const say = (text, id, value, style) => value ? action(text, 'clip', 'copy', style, `id="${id}-btn" data-target="${id}"`) + `<span id="${id}" hidden>${h(value)}</span>` : '';
  const link = (text, url, style = 'light') => `<a class="easy-link ${style}" href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(text)} ↗</a>`;
  const appName = (r = k) => (spec(r).app || '').replace(/ \(.*/, '').replace(/ 앱$/, '');
  // 안내 글의 빈자리. 예) ‘{비서} 부르기’ → ‘피클 부르기’, ‘{비서가} 왔습니다’ → ‘뮤즈가 왔습니다’
  const fill = (t, r = k) => t.replaceAll('{비서}', name(r)).replaceAll('{비서가}', x.withSubject(r)).replaceAll('{앱}', appName(r)).replaceAll('{목록}', spec(r).list || '앱 목록').replaceAll('{키 앱}', spec(r).phone ? name(r) + ' 앱' : '키를 넣어 둔 앱').replaceAll('{키 칸}', E.fix.key.place[r] || E.fix.key.place.other).replaceAll('{시험 주소}', location.origin + '/api/v1/' + r + '/check');
  // 보낼 글에는 할 일과 주소만 넣는다. 키는 사용자가 앱의 보안 설정에 직접 넣는다
  // 부르기: 키로 들어오는 앱(피클·뮤즈)이면 키 자리가 적힌 글을 보낸다. 앱의 다른 길로 들어온 때가 더 나중이면 그 길의 글
  const wakeWords = () => { const p = PROMPTS[k] || {}, key = byNewKey(k); return (p.wakeKey && key && key >= newest(x.facts(k).access.at, x.facts(k).conn?.last_seen) ? p.wakeKey : p.wake) || E.say; };
  const words = (what) => what === 'wake' ? wakeWords() : what === 'say' ? E.say : what === 'key' ? fill(E.fix.key.say) : what === 'approved' ? PROMPTS[k].approved : PROMPTS[k]?.easy || PROMPTS[k]?.recommended || E.say;
  // 닷츠·그록의 조회 키는 대화 앱이 아니라 키를 넣어 둔 다른 앱이 쓴다. 그 앱은 알 수 없으니 복사만 준다
  const send = (what) => sendButtons('easy-msg', words(what), what === 'key' && !spec(k).phone ? {} : { app: appName(), url: spec(k).chat, to: name(k), ...(what === 'approved' ? { label: E.fix.fix.tell } : {}) });
  const toComputer = (style) => navigator.share ? command('컴퓨터로 주소 보내기', 'easy-share', '', style, 'id="easy-share"') : say('컴퓨터에서 열 주소 복사', 'easy-link', here(), style);

  // 비서에게 보낼 연결 글을 이번에 만든 적이 있는가. 새로 만들면 앞의 글은 못 쓰게 되므로(worker/index.js managePair) 저절로는 한 번만 만든다
  const wroteNow = () => wrote?.id === k + ':' + since && x.now() - wrote.at < 86400;
  const noteWrote = (p) => { if (!wroteNow() || wrote.until !== p.until) { wrote = { id: k + ':' + since, at: x.now(), until: p.until }; save(); } };
  function pairButtons() {
    const box = x.pairBox(k, wayNow() === 'fix' ? 'repair' : 'entry');
    if (box) return box;
    if (writing) return `<p class="easy-note" role="status">${name(k)}에게 보낼 메시지를 만드는 중</p>`;
    return action(wroteNow() ? '새 메시지 만들기' : E.fix[wayNow()]?.start || '연결 시작', 'start', 'link', 'primary', `id="easy-start" data-value="${k}"`);
  }
  // 보낸 글이 승인 없이 없어졌으면 까닭을 말한다. 노트북에는 QR 위에 보인다
  const goneNote = (s) => !s.pair || writing || x.pairAt(k) || !wroteNow() ? ''
    : `<p class="easy-alert" role="status"><b>${x.now() < wrote.until ? '앞에 보낸 메시지는 취소됐습니다' : '시간이 지났습니다'}</b>${away(s) ? '<br>휴대폰에서 ‘새 메시지 만들기’를 누르세요.' : ''}</p>`;
  // 새 키: 만들었지만 아직 그 키로 들어온 적이 없는 키의 시각. 하루가 지났으면 ‘방금 만든 키’라고 하지 않는다
  function justMade(r) {
    const a = x.facts(r).row.app, at = a?.issued_at;
    return at && at !== lost && !(a.expires_at <= x.now()) && x.now() - at < 86400 && byNewKey(r) < at ? at : 0;
  }
  const keptKey = (made) => `<p class="easy-note">${when(made)}에 만든 키로 아직 들어온 적이 없습니다.</p>
      <div class="easy-row">${command('방금 만든 키를 넣었어요', 'easy-kept', '', 'primary', 'id="easy-kept"')}</div>`;
  const makeKey = (style, text = '새 키 만들기') => command(text, 'easy-issue', 'lock', style, `id="easy-issue" data-role="${k}"`);
  // 지금 앱에 넣을 키를 이 기기가 어떻게 했는지. 빈 값이면 이 기기에는 없는 키다(다른 기기에서 만들었거나, 만드는 중에 화면을 떠남)
  function holding() {
    const a = x.facts(k).row.app || {};
    if (key && keyRev && a.revision === keyRev && key.at !== a.issued_at) { key.at = a.issued_at; save(); }
    return !key || key.at !== a.issued_at ? '' : key.how === 'shown' && x.keyOpen() ? 'copied' : key.how;
  }
  // 앱에 넣는 단계인데 이 기기에 그 키가 없으면 붙여 넣으라고 하지 않는다
  function keyGap(s) {
    const how = s.id === 'paste' && holding(), put = (style) => command('키를 앱에 넣었어요', 'easy-kept', '', style, 'id="easy-kept"');
    return how === 'shown' ? `<p class="easy-alert" role="status"><b>키를 복사하지 않았습니다</b><br>새 키를 다시 만들고 ‘키 복사’를 누르세요.</p>
      <div class="easy-row">${makeKey('primary', '새 키 다시 만들기')}${put('light')}</div>`
      : how === '' ? `<p class="easy-alert" role="status"><b>${when(x.facts(k).row.app?.issued_at)}에 만든 새 키가 이 기기에는 없습니다</b><br>그 키를 앱에 넣었으면 그대로 이어 가고, 없으면 다시 만드세요. 다시 만들면 앞 키는 멈춥니다.</p>
      <div class="easy-row">${put('primary')}${makeKey('light', '새 키 다시 만들기')}</div>` : '';
  }
  // 키를 아직 앱에 넣지 않았다. 메시지를 복사하면 방금 복사한 키가 지워지므로 넣은 뒤에 준다
  const unput = (s) => s.id === 'paste' && holding() === 'copied';
  // 복사한 키가 지워졌거나 모를 때 나갈 길
  const remake = (s) => (s.id === 'paste' ? `<div class="easy-row"><small>복사한 키가 없으면 다시 만드세요. 앞 키는 멈춥니다</small>${makeKey('flat', '새 키 다시 만들기')}</div>` : '');
  const keyless = () => (wayNow() === 'key' ? command(E.fix.key.other, 'easy-way', '', 'flat', `id="easy-other" data-way="${wayFor(k, 'fix')}"`) : '');
  // 고치기 화면의 맨 아래. 피클이 키를 꼭 달라고 할 때만 누른다
  const onlyKey = () => (wayFor(k, 'key') !== 'key' ? '' : `<p class="easy-note">${h(E.fix.fix.only)}</p>
      <div class="easy-row">${command('새 키로 바꾸기', 'easy-fix', 'lock', 'flat', `data-role="${k}" data-fix="key"`)}</div>`);
  // 번호를 적을 차례에는 번호 칸이 할 일을 말하므로 비운다
  const todo = (s) => (s.issue && justMade(k) ? [] : s.id === 'paste' ? (unput(s) ? s.do.slice(0, -1) : s.do.slice(-1)) : relinks(s) ? E.relink.do.map((t) => fill(t)) : !s.pair ? (s.share && canShare() ? s.share : s.do)
    : x.asking(k) || writing ? [] : x.pairBox(k) ? (canShare() ? s.share : s.send) : wroteNow() ? s.again : s.do);
  function buttons(s) {
    if (s.pair) return pairButtons();
    if (unput(s)) {
      const url = spec(k).phone && spec(k).chat;
      return (url ? link(appName() + ' 열기', url, 'primary') : '') + command('키를 앱에 넣었어요', 'easy-kept', '', url ? 'light' : 'primary', 'id="easy-kept"');
    }
    if (s.issue) return justMade(k) ? makeKey('light') + '<small>앞 키는 멈춥니다</small>' : makeKey('primary');
    if (s.download) return x.notWindows() ? toComputer('primary') : `<a class="easy-link primary" id="easy-file" href="/connect.cmd?for=${k}" download="ieum-connect-${k}.cmd">설치 파일 받기</a>`;
    if (relinks(s)) return link(appName() + ' 열기', s.open, 'primary');
    // 이름과 주소를 채워서 여는 창(처음 연결에만). 다시 연결에 쓰면 이음이 두 개 생긴다. 주소 말고는 담지 않는다
    if (s.fill) {
      const url = location.origin + '/' + s.copy;
      return link(s.fill, s.open + '?modal=add-custom-connector&connectorName=' + encodeURIComponent('이음') + '&connectorUrl=' + encodeURIComponent(url), 'primary') + say('주소 복사', 'easy-url', url, 'light');
    }
    if (s.copy === 'mcp' || s.copy === 'bridge') return sendButtons('easy-url', location.origin + '/' + s.copy, { what: '주소', app: appName(), url: s.open });
    return s.copy ? send(s.copy) : s.open ? link(appName() + ' 열기', s.open, 'primary') : '';
  }
  function extra(s) {
    if (s.id === 'wake') return `<p class="easy-note">${h(E.fix.wake.cost)}</p>`;
    if (s.issue) {
      const held = x.facts(k).row.app, made = justMade(k);
      return made ? keptKey(made) : held && !(held.expires_at <= x.now()) ? '<p class="easy-note"><b>지금 쓰던 키는 멈춥니다</b></p>' : '';
    }
    if (s.id === 'install') {
      const pc = x.pcs();
      if (x.notWindows()) return `<p class="easy-alert"><b>Windows 컴퓨터에서 이 주소를 여세요.</b> 하던 단계가 그대로 나옵니다.<br>
        <strong class="easy-address" id="easy-here">${h(here().replace('https://', ''))}</strong><br>지금 보고 있는 기기에는 설치할 수 없습니다.</p>`;
      return (pc.length ? `<p class="easy-note"><b>${h(pc.join(', '))}</b>에는 이미 설치돼 있습니다. 그 컴퓨터에 연결하려면 받지 말고, 그 컴퓨터의 이음 창에서 ${k === 'all' ? '비서를 더하세요' : `‘+ ${name(k)}’ 단추를 누르세요`}.</p>` : '') +
        `<p class="easy-need"><b>준비물</b> ${h(E.pc.need)}${k === 'all' ? `<br>${h(E.all.none)}` : ', ' + h(E.pc.tools[k])}</p>`;
    }
    if (['message', 'say'].includes(s.id)) {
      const t = taken(k);
      return t >= (since || 1) ? `<p class="easy-alert ok" role="status"><b>${tookNote(t)}</b></p>` : '';
    }
    // 다시 연결하는 동안 옛 연결이 다녀갔으면 그렇게만 말한다
    if (s.id === 'connect' && since && !s.pair) return called(k) >= since ? `<p class="easy-note">지금 연결도 잘 됩니다 · ${when(called(k))}에 들어왔습니다</p>` : '';
    const wrong = s.id === 'approve' && (k === 'all' ? labels.filter((r) => x.keyAt(r) >= since) : [k]).map((r) => x.pcError(r, passed['pc:approved'] || 0)).find(Boolean);
    if (s.id === 'approve') return pairOf(k) ? x.approveBox() : wrong ? `<p class="easy-alert"><b>컴퓨터에서 한 번 더 확인해 주세요</b><br>${h(wrong)}</p>`
      : passed['pc:approved'] ? '<p class="easy-alert ok"><b>승인했습니다. 컴퓨터가 마무리하는 중입니다</b><br>컴퓨터 창에 로그인하라고 나오면 로그인하세요.</p>' : '';
    return '';
  }
  function helpBox(s) {
    const w = wayNow(), other = w === 'fix' ? '' : E.fix[w] ? wayFor(k, 'fix') : waysOf(k).find((v) => v !== w);
    const more = s.id === 'install' ? (x.notWindows() ? '' : '<a class="easy-link light" id="easy-setup" href="/connect-setup.exe" download="ieum-connect-setup.exe">설치 프로그램 받기</a>' + say('협업실 주소 복사', 'easy-origin', location.origin, 'light'))
      : s.id === 'approve' ? x.codeField() : s.ask ? say('부탁 문구 복사', 'easy-ask', GUIDE.chatgptSite.plugin.ask, 'light') : '';
    return `<details class="easy-help" data-panel="easy-help" ${expandedPanels.has('easy-help') ? 'open' : ''}><summary>안 돼요</summary>
      <dl>${(relinks(s) ? E.relink.help : s.help).map(([q, a]) => `<div><dt>${h(q)}</dt><dd>${h(fill(a))}</dd></div>`).join('')}</dl>
      <div class="easy-row">${more}${other && wayNow() !== 'key' ? command(E.fix[wayNow()]?.other || '다른 방법으로 하기 · ' + E.ways[other], 'easy-way', '', 'light', `id="easy-other" data-way="${other}"`) : ''}</div></details>`;
  }
  const name = (r) => (r === 'all' ? E.all.name : names[r]);
  // 되는 계정이 한정된 길은 첫 화면에서 갈림길을 크게 보인다. 예) 제미나이 맞춤 앱은 미국·영어 계정만
  const gate = (w, at, s) => {
    const g = at === 0 && w === 'app' && !relinks(s) && spec(k).gate, other = g && waysOf(k).find((v) => v !== w);
    return g ? `<div class="easy-gate" role="note"><b>${h(g[0])}</b><p>${h(g[1])}</p>${other ? `<div class="easy-row">${command(E.ways[other], 'easy-way', '', 'light', `id="easy-gate-way" data-way="${other}"`)}</div>` : ''}</div>` : '';
  };
  // 다시 연결하는데 컴퓨터에 열쇠가 이미 있으면 설치 창이 코드 없이 끝난다. 숨기지 않고 순서 위에 알린다
  const already = (s) => s.id === 'approve' && !pairOf(k) && !passed['pc:approved'] && since && labels.some((r) => mine(r) && onPc(r))
    ? `<div class="easy-gate ok" role="note"><b>${h(E.already[0])}</b><p>${h(E.already[1])}</p><div class="easy-row">${command(E.already[2], 'easy-already', '', 'light', 'id="easy-already"')}</div></div>` : '';
  // 이 컴퓨터 안 주소(연습용·개발용)는 AI 앱이 들어오지 못한다. 예) http://127.0.0.1:8816
  const inner = (w) => ['app', 'key'].includes(w) && /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/.test(location.hostname)
    ? `<p class="easy-alert" role="alert"><b>${h(E.inner[0])}</b><br>${h(E.inner[1])}</p>` : '';
  // 다른 기기에서 같은 단계를 여는 주소. 예) (협업실 주소)/room#connect-dots, 다른 방법을 골랐으면 #connect-dots-pc
  // 시작한 시각이 있으면 함께 붙여 두 기기가 같은 때부터 센다. 예) #connect-pickle-key-tt7eqsw. 비서·할 일·시각 말고는 담지 않는다
  const here = () => {
    const at = since ? since.toString(36) : '';
    return location.origin + '/room#connect-' + k + (wayNow() === waysOf(k)[0] ? '' : '-' + wayNow()) + (/^[0-9a-z]{6,7}$/.test(at) ? '-t' + at : '');
  };
  const command = x.command_;
  const back = (text) => command(text, 'easy-home', '', 'flat', 'id="easy-home"');

  // 할 일이 어느 기기에 있는지. first: 휴대폰 앱(피클) · no: 컴퓨터 웹에만 메뉴가 있음(듀엣·닷츠의 이음 넣기) · app: 앱이 휴대폰에 있는 비서만 first
  const place = (s) => (s.phone === 'app' ? (spec(k).phone ? 'first' : '') : s.phone || '');
  // 휴대폰 카메라로 찍는 그림과 로그인 안내. 그림에는 주소만 있다
  const scan = (title, text) => `${qrSvg(here())}<div>${title ? `<b>${title}</b>` : ''}<p>${text} ${h(x.phoneNote())}</p></div>${
    // 로그인 화면(worker/login-page.js)이 ‘컴퓨터의 QR 아래’라고 부르는 자리라 QR 옆이 아니라 아래에 둔다
    x.passkey() ? `<div class="easy-first"><p>이 휴대폰으로 이음에 들어온 적이 없으면 먼저 누르세요</p>
      <button type="button" class="light" id="easy-phone-add" data-sec="passkey-add" data-phone="1" data-stay="1">이 휴대폰이 처음이에요</button>${
      added ? '<p class="easy-alert ok" role="status">등록했습니다. 위 QR을 다시 찍으세요</p>' : ''}</div>` : ''}`;
  // 컴퓨터가 없을 때 이음 서버에 맡기는 길. 비용을 먼저 말하고, 누르면 그 자리에서 맡긴 결과를 보인다. 쓸 수 없는 협업실이면 까닭만 말한다
  function byServer() {
    const S = spec(k).server, v = S && !site() ? x.server(k) : null;
    if (!v) return '';
    if (v.on) return `<p class="easy-alert ok" id="easy-served" role="status" tabindex="-1"><b>${h(S.on)}</b><br>${h(v.last?.last_run ? '마지막 실행 ' + when(v.last.last_run) + ' · ' + (v.last.last_result || '') : S.first)}</p>`;
    return v.ok ? `<p class="easy-note">${h(S.cost)}</p><div class="easy-row">${command('이음 서버에 맡기기', 'easy-server', '', 'flat', `id="easy-server" data-role="${k}"`)}</div>${why ? `<p class="easy-alert" role="alert">${h(why)}</p>` : ''}`
      : `<p class="easy-note">${h(S.none)}</p>`;
  }
  // 할 일이 다른 기기에 있으면 그 기기로 보내는 화면. 번호를 적을 차례면 어느 기기에서든 바로 적는다
  function away(s) {
    if (local || (s.pair && x.asking(k))) return '';
    if (place(s) === 'no' && x.onPhone()) return `<p class="easy-note"><b>이 단계는 컴퓨터에서 합니다.</b> 아래 단추로 주소를 보내고, 컴퓨터에서 그 주소를 여세요.</p>
      <div class="easy-row">${toComputer('primary')}${command('이 휴대폰에서 하기', 'easy-here', '', 'light', 'id="easy-local"')}</div>${
      byServer()}`;
    if (place(s) !== 'first' || x.onPhone() || !qrSvg(here())) return '';
    // 새 키: 만든 키가 있으면 그것부터. 휴대폰에서 만들었으면 그 사실과 시각만 말하고 보낼 일은 휴대폰에 맡긴다
    const made = s.issue && justMade(k), done = s.id === 'paste' && x.facts(k).row.app;
    return `${made ? keptKey(made) : done ? `<p class="easy-alert ok"><b>새 키를 만들었습니다 · ${when(done.issued_at)}</b></p>` : ''}
      <div class="to-phone easy-scan">${scan(h(x.withObject(k)) + ' 쓰는 휴대폰으로 찍으세요', h(s.scan || '카메라로 찍으면 이 단계가 휴대폰에서 열립니다.'))}</div>
      <div class="easy-row">${command(handheld() ? '이 기기에서 하기' : s.here || '이 컴퓨터에서 하기', 'easy-here', '', s.issue ? 'flat' : 'light', 'id="easy-local"')}${keyless()}</div>`;
  }
  // 아무 기기에서나 할 수 있는 단계에는 다른 기기로 옮기는 길을 옅게 남긴다
  function elsewhere(s, w) {
    if (w === 'pc') return '';
    if (x.onPhone()) return place(s) === 'first' ? '' : `<div class="easy-row">${toComputer('flat')}</div>`;
    return place(s) === 'no' || !qrSvg(here()) ? '' : `<details class="easy-phone" data-panel="easy-phone" ${expandedPanels.has('easy-phone') ? 'open' : ''}><summary>휴대폰에서 이어 하기</summary>
      <div>${scan('', '휴대폰 카메라로 찍으면 이 단계가 열립니다.')}</div></details>`;
  }

  // 첫 화면: 여섯 비서의 지금 상태가 먼저, 비서마다 단추 하나. 한꺼번에 연결은 남은 비서가 있을 때만 아래에 선택지로 둔다.
  function picker() {
    // 고칠 비서가 맨 위
    const rows = labels.map((r) => [r, ...status(r)]).sort((a, b) => (b[2] === 'bad') - (a[2] === 'bad')), used = rows.filter(([r]) => !x.off(r)), on = used.filter((v) => ['ok', 'by-key'].includes(v[2])).length;
    // 진한 단추는 문제가 있는 첫 비서 하나에만
    const first = used.find((v) => v[2] === 'bad')?.[0], sure = x.checked();
    const tap = ' 앱에서 안 되는 비서가 있으면 그 줄을 누르세요.';
    const count = ['', '한', '두', '세', '네', '다섯', '여섯'][used.length];
    return `<div class="easy-top"><h2 id="easy-title">${h(E.title)}</h2>
        <p>${on === used.length ? `${count} 비서가 모두 연결돼 있습니다.${on ? tap : ''}` : !sure ? (x.failed() ? '연결이 풀렸다는 뜻이 아닙니다. 위 ‘새로고침’을 누르면 다시 확인합니다.' : '잠시만 기다리면 비서마다 지금 상태가 나옵니다.')
          : on ? `${count} 비서 중 ${on}명이 연결돼 있습니다. 나머지도 하나씩 연결하면 됩니다.${tap}` : h(E.intro)}</p></div>
      <ul class="easy-picks">${rows.map(([r, text, tone, act]) => {
        // 좁은 화면에서 ‘13시간 전 확인’은 한 덩어리로 다음 줄에 간다
        const who = `${avatar(r)}<span class="easy-who"><b>${name(r)}</b><small>${h(spec(r).app)}</small></span><em>${text.replace(/ · .+$/, (at) => ' · ' + at.slice(3).replaceAll(' ', '&nbsp;'))}</em>`;
        // 켜고 끄는 스위치는 줄마다 단추 옆에 둔다. 자세한 설정을 열지 않아도 된다
        return '<li>' + (x.off(r) ? `<div class="easy-pick is-off" id="easy-pick-${r}">${who}${x.toggle(r)}</div>`
          : (!act ? `<div class="easy-pick" id="easy-pick-${r}">${who}</div>`
          : `<button type="button" class="easy-pick ${tone}" id="easy-pick-${r}" data-action="automation-op" data-value="easy-pick" data-role="${r}">
          ${who}<span class="easy-go${r === first ? ' primary' : ''}">${act}</span></button>`) + x.toggle(r)) + '</li>';
      }).join('')}</ul>
      ${on === used.length || !sure ? '' : `<button type="button" class="easy-all" id="easy-pick-all" data-action="automation-op" data-value="easy-pick" data-role="all">
        <span><b>${h(E.all.title)}</b><small>${site() ? '' : '선택 · '}${h(E.all.note)}</small></span><span class="easy-go">방법 보기</span></button>`}`;
  }
  // ── 2단계 · 자동 실행 ──
  // 1단계(이음 연결)가 끝난 화면에 이어서 나온다. 끝은 비서 카드의 ‘자동 실행’과 같은 기록으로 가린다(ui/automation.js의 auto)
  // 예) 닷츠: ‘예약이 있어요’ → ChatGPT 예약이 처음 이음을 확인하면 ✓ · 듀엣: ‘호출 연결 창 열기’ → 연결되면 ✓
  const autoNow = (r) => (r && r !== 'all' && A?.roles[r] && x.auto?.(r)) || null;
  // 컴퓨터나 이음 서버가 맡았으면 2단계는 그쪽 일이다. 꺼 둔 비서와 나중에 하기로 한 비서도 조르지 않는다
  // 대화로 부르기만 해도 되는 비서(제미나이·그록)는 예약이 멈췄을 때만 알린다
  const autoOpen = (r) => { const a = autoNow(r); return !!a && (a.state === 'bad' || (a.state !== 'done' && !A.roles[r].optional)) && !['pc', 'cloud'].includes(a.via) && !x.off(r); };
  const autoLeft = (r) => autoOpen(r) && !later[r];
  // 연결 키로 쓰는 비서는 연결 단계를 다시 밟지 않는다. 남은 2단계만 보여 주고, 앱 연결로 바꾸는 길은 단추 하나로 둔다
  const keyed = () => !!k && k !== 'all' && !way && !since && swap !== k && x.byKey(k) && !waysOf(k).some((w) => allDone(k, w, 0)) && autoOpen(k);
  const keyDone = () => `<div class="easy-done" role="status"><span class="easy-check" aria-hidden="true">✓</span><h3>${x.withTopic(k)} ${h(A.keyed)}</h3></div>
      ${autoBox()}<div class="easy-row">${command(A.swap, 'easy-swap', '', 'flat', 'id="easy-swap"')}${command('자세한 설정', 'toggle', '', 'flat', `data-role="${k}"`)}</div>`;
  // 지금 할 단계: 예약이 멈췄으면 예약을 보는 단계, 아니면 설정 순서의 지금 단계에 맞는 것
  const autoStep = (r, a) => { const list = A.roles[r].steps; return (a.state === 'bad' && list.find((s) => s.send && !s.quiet)) || list.find((s) => s.ids.includes(a.step)) || list.at(-1); };
  function autoBox() {
    const a = autoNow(k);
    if (!a || ['pc', 'cloud'].includes(a.via) || x.roomPaused()) return '';
    const head = `<b>${h(A.name)}</b>`;
    if (a.state === 'done') return `<p class="easy-auto ok" id="easy-auto">✓ ${head} ${h(a.label)}</p>`;
    if (a.state !== 'bad' && A.roles[k].optional) return '';
    if (later[k]) return `<div class="easy-auto" id="easy-auto"><p>${head} ${h(A.skipped)}</p><div class="easy-row">${command(A.resume, 'easy-auto', '', 'light', 'id="easy-auto-on"')}</div></div>`;
    const s = autoStep(k, a), text = PROMPTS[k]?.easy || PROMPTS[k]?.recommended || E.say;
    const row = (s.dialog ? command(s.dialog, 'method', 'link', 'primary', `id="easy-auto-open" data-role="${k}"`) : '')
      + (s.fix ? command(s.button, 'easy-fix', '', 'primary', `id="easy-auto-key" data-role="${k}" data-fix="${s.fix}"`) : '')
      + (s.next ? command(s.next, 'easy-auto-next', '', 'primary', 'id="easy-auto-next"') : '')
      + (s.send ? sendButtons('easy-auto-msg', text, { what: A.ask, app: appName(), url: spec(k).chat, to: name(k), label: name(k) + '에게 예약 부탁하기', quiet: !!(s.next || s.quiet) }) : '');
    const other = (A.roles[k].pc !== false && waysOf(k).includes('pc') ? command(A.pc, 'easy-fresh', '', 'flat', `id="easy-auto-pc" data-way="pc" title="${h(A.pcNote)}"`) : '')
      + command(A.later, 'easy-auto-later', '', 'flat', 'id="easy-auto-later"');
    return `<div class="easy-auto" id="easy-auto"><p>${head} ${h(fill(A.lead))}</p>
      ${a.state === 'bad' ? `<p class="easy-alert">${h(A.stopped)}</p>` : ''}
      <h3 id="easy-auto-step">${h(fill(s.title))}</h3>
      <ol class="easy-do">${s.do.map((t) => `<li>${h(fill(t))}</li>`).join('')}</ol>
      <div class="easy-row">${row}</div>${s.wait ? `<p class="easy-wait" role="status">${h(fill(s.wait))}</p>` : ''}
      <div class="easy-row easy-auto-other">${other}</div></div>`;
  }
  function finish() {
    const fixed = E.fix[ended];
    // 고치기의 끝. 들어온 기록의 시각까지만 말하고, 예약이 고쳐졌다고 하지 않는다
    if (fixed) return `<div class="easy-done" role="status"><span class="easy-check" aria-hidden="true">✓</span><h3>${h(fill(fixed.done))} · ${when(ended === 'key' ? byNewKey(k) : ended === 'fix' ? x.facts(k).row.native?.last_test : visited(k))}</h3><p>${h(ended === 'key' && keyRests() ? E.rests : fixed.later || E.later)}</p></div>
      <div class="easy-row">${autoLeft(k) ? command(A.resume, 'easy-auto', '', 'primary', 'id="easy-auto-on"') : ''}${back('비서 목록 보기')}${command('자세한 설정', 'toggle', '', 'flat', `data-role="${k}"`)}${fixed.again ? again(fixed.again, ended, 'flat') : ''}</div>${ended === 'fix' ? onlyKey() : ''}`;
    // 고른 방법이 아니라 실제로 끝난 방법의 안내를 보여 준다
    const pc = ended === 'pc', rest = pc && (k === 'all' ? who : [k]).every(x.resting);
    const alerts = k === 'dots' && !pc ? x.alerts() : null, deaf = k === 'duet' && !pc && x.duetRefused();
    // 듀엣을 다시 승인하면 자동으로 부르기의 등록이 지워진다(worker/claude-wake.js claudeWakeRow)
    // 전에 부르던 듀엣에게만 다시 켜라고 한다. 처음이면 아래의 옅은 단추로 충분하다
    const asleep = k === 'duet' && !pc && !!re && !x.waking() && x.wokeBefore();
    return `<div class="easy-done" role="status"><span class="easy-check" aria-hidden="true">✓</span><h3>${k === 'all' ? who.map(name).join('·') : name(k)} 연결이 끝났습니다</h3>
      <p>${x.roomPaused() ? (pc ? '지금은 협업실이 일시정지 중이라 컴퓨터도 쉽니다. 다시 시작하면 일합니다.' : '지금은 협업실이 일시정지 중입니다. 다시 시작하면 일합니다.') : rest ? '자동 실행은 지금 고른 방식(앱·서버)이 맡고 컴퓨터는 쉽니다. 바꾸려면 아래 ‘자세한 설정·기록 → 비서별 자동 실행’에서 PC를 고르세요.' : pc ? `업무를 맡기면 컴퓨터가 알아서 처리합니다. 컴퓨터가 켜져 있어야 합니다.` : `${h(spec(k).app)} 대화에 “${h(E.say)}”라고 보내면 맡은 일을 합니다.`}</p>
      ${alerts?.ready ? `<p class="easy-alert ${alerts.active ? 'ok' : ''}">${alerts.active ? '✓ 새 업무 알림이 켜져 있습니다. 업무가 생기면 닷츠가 바로 시작합니다.'
        : '새 업무 알림이 아직 꺼져 있습니다. 메시지를 한 번 더 보내 보세요.<br>계정에 따라 안 켜질 수 있습니다. 안 켜져도 메시지를 보내면 일합니다.'}</p>` : ''}${asleep ? `<p class="easy-alert">${h(E.relink.wake)}</p>` : ''}${deaf ? '<p class="easy-alert"><b>혼자 일하지 않아요</b><br>Claude가 듀엣 열쇠를 거절했습니다. 열쇠를 새로 넣으면 다시 저절로 부릅니다.</p>' : ''}</div>
      <div class="easy-row">${x.roomPaused() ? resume('primary') : alerts?.ready && !alerts.active && !autoLeft(k) ? send('message') : ''}
        ${asleep ? command('Claude 열쇠 넣기', 'duet-key', 'lock', x.roomPaused() ? 'light' : 'primary', 'data-role="duet"') : ''}${deaf ? command('Claude 열쇠 넣기', 'duet-key', 'lock', x.roomPaused() ? 'light' : 'primary', 'data-role="duet"') : ''}${back('다른 비서 연결하기')}
        ${k === 'grok' ? '<a class="easy-link light" href="#content-accounts">X 계정 연결하기</a>' : ''}${k === 'all' ? '' : command('자세한 설정', 'toggle', '', 'flat', `data-role="${k}"`)}</div>${k === 'grok' ? '<p class="easy-note">그록은 X용 짧은 글을 쓰고, 올리는 일은 이음이 합니다. X 계정은 ‘콘텐츠 → 계정 연결’에서 한 번만 연결하세요.</p>' : ''}${k === 'all' || pc || asleep || deaf ? '' : autoBox()}${mend(pc)}`;
  }
  // 이음에는 연결돼 있는데 앱에서 안 될 때 누르는 단추. 까닭을 고르게 하지 않고 겪은 일로 적는다
  function mend(pc) {
    const app = !pc && k !== 'all', key = app && spec(k).phone && !byMark(k) && wayFor(k, 'key') === 'key';
    const fix = (text, way) => command(text, 'easy-fix', '', 'light', `data-role="${k}" data-fix="${way}"`);
    return `<div class="easy-row" id="easy-mend">${app && byMark(k) ? fix(name(k) + '이 안 돼요 · 고치기', 'fix')
      : command((key ? '앱에서 이음이 안 돼요 · ' : '') + '다시 연결', 'easy-redo', '', 'light', 'id="easy-redo"') + (key ? fix('키가 안 맞는다고 해요 · 새 키로 바꾸기', 'key') : '')}</div>`;
  }
  // 새 키로 들어왔지만 지금은 앱이 쉬는가(일시정지·꺼 둠·PC나 서버가 맡음). 쉬는 중에 들어온 기록은 grace에만 남는다
  function keyRests() {
    const a = x.facts(k).row.app || {};
    return x.appRests(k) || (a.grace || 0) > newest(a.last_test, a.last_poll);
  }
  // 새 키·부르기를 새로 시작하는 단추. ui/automation.js가 먼저 서버 시각을 다시 읽는다
  const again = (text, fix, style) => command(text, 'easy-fix', '', style, `id="easy-again" data-role="${k}" data-fix="${fix}"${unread && since ? ` data-at="${since}"` : ''}`);
  const stepAt = () => (over() ? -1 : stepsOf(k, wayNow()).findIndex((s, i, all) => !doneOf(k, s.id) && !(passed[wayNow() + ':' + s.id] && i < all.length - 1)));
  // 이미 컴퓨터로 연결한 비서인데 지금 일하지 않으면 그 컴퓨터에서 할 일만 보인다. 새로 연결하는 단계는 누른 사람에게만 보인다
  function pcCard() {
    if (k === 'all' || since) return '';
    const away = x.pcAway(k), wrong = away ? '' : x.pcError(k);
    if (!away && !wrong) return '';
    return `<p class="easy-alert"><b>${name(k)} · ${h(away || x.pcHost(k))}에 연결돼 있습니다</b><br>${away ? '지금은 그 컴퓨터가 꺼져 있습니다. 켜면 다시 일합니다.' : h(wrong)}</p>
      <ol class="easy-do">${x.pcSteps(k).map((t) => `<li>${h(t)}</li>`).join('')}</ol>
      <div class="easy-row">${away ? command('도구가 없어요', 'easy-fresh', '', 'light', 'data-way="pc"') : ''}${waysOf(k)[0] === 'app' ? command('앱으로 연결하기', 'easy-fresh', '', 'flat', 'data-way="app"') : ''}</div>`;
  }
  const stepNow = () => (k && !unread && !shut() ? stepsOf(k, wayNow())[stepAt()] : null);
  // 비서에게 보낼 연결 글이나 번호 칸을 여기에 그리고 있는가
  const pairing = (r) => { const s = r === k && stepNow(); return !!s?.pair && !away(s) && !!x.pairBox(k); };
  // 협업실을 다시 시작하는 단추(ui/pause.js가 받는다)
  const resume = (style) => `<button type="button" class="${style}" data-pause="resume">지금 다시 시작</button>`;
  function wizard() {
    const off = shut(), at = off ? 0 : stepAt(), w = wayNow(), steps = stepsOf(k, w), fix = E.fix[w]; // stepAt이 번호 요청을 보고 길을 바꿀 수 있어 먼저 부른다
    const head = `<div class="easy-head">${k === 'all' ? '' : avatar(k)}<h2 id="easy-title">${fix || re ? h(fill((fix || E.relink).title)) : name(k) + ' 연결하기'}</h2>${at < 0 && !unread ? '' : back('다른 비서 고르기')}</div>`;
    if (unread) return head + `<p class="easy-alert" role="alert">${h(E.unread)}</p><div class="easy-row">${again('다시 누르기', w, 'primary')}</div>`;
    if (off) return head + `<p class="easy-alert" role="status"><b>${x.withTopic(k)} 꺼 두었습니다</b><br>켜면 이 자리에서 이어서 합니다.</p><div class="easy-row">${command(name(k) + ' 켜기', 'easy-on', '', 'primary', `id="easy-on" data-role="${k}"`)}</div>${why ? `<p class="easy-alert" role="alert">${h(why)}</p>` : ''}`;
    if (keyed()) return head + keyDone();
    if (at < 0) return head + finish();
    const stuck = at === 0 && !fix && !pairOf(k) && pcCard();
    if (stuck) return head + stuck;
    // 일시정지 중에는 비서가 들어와도 적히지 않는다. 보내 봐야 끝나지 않으므로 다시 시작하는 일만 남긴다
    const s = steps[at], halted = ['message', 'say', 'wake', 'came'].includes(s.id) && x.roomPaused() && `<p class="easy-alert" role="status"><b>${h(s.id === 'wake' ? fix.paused[0] : '협업실이 일시정지 중입니다')}</b><br>${h(s.id === 'wake' ? fix.paused[1] : '다시 시작한 뒤 메시지를 보내세요.')}</p>
      <div class="easy-row">${resume('primary')}</div>`;
    const far = halted || away(s) || keyGap(s), list = far ? [] : todo(s), wait = halted ? '' : s.pair && x.asking(k) ? s.mark + (x.passkey() ? '. 지문이나 PIN을 한 번 더 묻습니다' : '') : s.wait;
    // 새 키·부르기·번호 승인은 기록으로만 넘어간다. ‘했어요’를 두지 않는다
    const row = (far ? '' : buttons(s)) +
      (s.next || (since && !fix && !s.pair && at < steps.length - 1) ? command(s.next || '했어요', 'easy-next', '', s.copy || s.download || s.open ? 'light' : 'primary', `id="easy-next" data-step="${s.id}"`) : '') +
      (at ? command('앞 단계', 'easy-back', '', 'flat', `id="easy-back" data-step="${steps[at - 1].id}"`) : '') + (far ? '' : keyless() + (relinks(s) ? command(E.relink.none, 'easy-unlisted', '', 'flat', 'id="easy-unlisted"') : ''));
    return head + `<div class="easy-bar" role="img" aria-label="${steps.length}단계 중 ${at + 1}단계">${steps.map((_, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('')}<span>${at + 1} / ${steps.length}</span></div>
      ${w === 'fix' && !halted && x.roomPaused() ? `<p class="easy-alert">${h(fix.paused)}</p><div class="easy-row">${resume('light')}</div>` : ''}
      ${k !== 'all' && w === 'pc' && waysOf(k)[0] === 'pc' && at === 0 ? `<p class="easy-note">${h(E.siteWhy)}</p>` : ''}
      <h3 id="easy-step" tabindex="-1">${h(fill(relinks(s) ? E.relink.step : s.title))}</h3>
      ${inner(w)}${already(s)}${gate(w, at, s) || (at === 0 && w === 'app' && !relinks(s) ? `<p class="easy-need"><b>준비물</b> ${h(spec(k).need)}</p>` : '')}${
        at === 0 && ['app', 'key'].includes(w) && spec(k).nokey ? `<p class="easy-note">${h(spec(k).nokey)}</p>` : ''}
      ${far || (s.id === 'approve' && (pairOf(k) || passed['pc:approved'])) || (s.download && x.notWindows()) || !list.length ? '' : `<ol class="easy-do">${list.map((t) => `<li>${h(fill(t))}</li>`).join('')}</ol>`}${goneNote(s)}${far || extra(s)}
      ${row ? `<div class="easy-row">${row}</div>` : ''}${far ? '' : remake(s)}${why ? `<p class="easy-alert" role="alert">${h(why)}</p>` : ''}
      ${wait ? `<p class="easy-wait" role="status">${h(x.asleep() ? E.asleep : fill(wait))}</p>` : ''}${far ? '' : elsewhere(s, w)}${helpBox(s)}${w === 'fix' ? onlyKey() : ''}`;
  }
  // ── 모두 부르기 ──
  const callSave = () => { try { if (call) localStorage.setItem(callKey, JSON.stringify(call)); else localStorage.removeItem(callKey); } catch {} };
  // 새로 고쳐도 이어 간다. 서버 시각을 알기 전에는 읽지 않는다(하루가 지났는지 알 수 없다)
  function callLoad() {
    if (callRead || !x.ready()) return;
    callRead = true;
    try {
      const c = JSON.parse(localStorage.getItem(callKey));
      const list = Array.isArray(c?.roles) ? labels.filter((r) => c.roles.includes(r)) : [];
      if (list.length && x.now() - c.at < 86400) call = { roles: list, skip: labels.filter((r) => (c.skip || []).includes(r)), at: c.at, end: c.end || 0 };
    } catch {}
  }
  // 이미 들어와 있는 비서. 지금 연결하는 비서는 이번 연결이 끝나야 들어온 것이다.
  // 새로 연결하는 중(since)이 아니면 연결 키 같은 다른 길로 들어온 것도 센다
  const callIn = (r) => (r === k && (since || over()) ? !!over() : ['ok', 'by-key'].includes(status(r)[1]));
  // 아직 부를 비서. 건너뛴 비서와 꺼 둔 비서는 뺀다
  const callLeft = () => call.roles.filter((r) => !call.skip.includes(r) && !x.off(r) && !callIn(r));
  const callEnd = () => { call.end = x.now(); callSave(); if (k) home(); save(); return 'end'; };
  // 연결 화면 맨 위의 줄: 부른 비서들이 차례로 서 있고, 들어온 비서·지금 연결하는 비서·기다리는 비서를 가린다
  function callStrip() {
    callLoad();
    if (!call) return '';
    const left = call.end ? [] : callLeft(), now = k && left.includes(k) ? k : '';
    const row = (r) => (call.skip.includes(r) ? ['is-skip', '건너뜀'] : x.off(r) ? ['is-skip', '꺼 둠'] : callIn(r) ? ['is-in', '들어옴'] : r === now ? ['is-now', '연결하는 중'] : ['', '기다리는 중']);
    const rows = call.roles.map((r) => [r, ...row(r)]), all = rows.length, came = rows.filter((v) => v[1] === 'is-in').length;
    const stop = (text) => command(text, 'easy-call-stop', '', 'flat', 'id="easy-call-stop"');
    const [say, acts] = call.end
      ? [came === all ? '모두 들어왔습니다' : `${all}명 중 ${came}명이 들어왔습니다. 남은 비서는 아래 목록에서 연결할 수 있습니다`,
        command('작업실로 가기', 'easy-call-office', '', 'primary', 'id="easy-call-office"') + stop('닫기')]
      : now ? [`${x.withSubject(now)} 들어오면 저절로 다음 비서로 넘어갑니다`, command('건너뛰기', 'easy-call-skip', '', 'flat', 'id="easy-call-skip"') + stop('그만하기')]
        : ['잠시 멈췄습니다. 이어서 부르면 남은 비서의 연결 화면이 열립니다', command('이어서 부르기', 'easy-call-go', '', 'primary', 'id="easy-call-go"') + stop('그만하기')];
    return `<div class="easy-call" id="easy-call" role="group" aria-label="모두 부르기"><p class="easy-call-head"><b>모두 부르기</b>${call.end ? '' : `<span>${all}명 중 ${came}명 들어옴</span>`}</p>
      <ol class="easy-call-line">${rows.map(([r, cls, text]) => `<li${cls ? ` class="${cls}"` : ''}${r === now ? ' aria-current="step"' : ''}>${avatar(r)}<b>${name(r)}</b><em>${text}</em></li>`).join('')}</ol>
      <div class="easy-call-foot"><p role="status">${say}</p><div class="easy-row">${acts}</div></div></div>`;
  }
  const html = () => `<section class="easy ${k ? 'pane' : 'is-list'}" id="ops-easy" aria-labelledby="easy-title">${callStrip()}${k ? wizard() : picker()}</section>`;

  let drawn = '';
  const page = () => (restore(), (drawn = html()));
  // 단계와 연결 요청(보냄·도착·승인·만료)만 뽑은 것. 남은 시간처럼 작은 글만 바뀌었으면 같다
  const sign = (t) => (t.match(/<h[23][^>]*>[^<]*|id="(?:pair-mark-|msg-|easy-start|easy-issue|easy-kept)[^"]*"|data-ticket="[^"]*"/g) || []).join();
  const numbered = (t) => t.includes('id="pair-mark-');
  // 기록이 바뀐 때만 다시 그린다. 번호를 적고 있으면 건드리지 않고, 글을 고르는 중이면 할 일이 바뀐 때만 그린다.
  // 할 일이 바뀌어 카드를 맨 위로 올릴 때면 true. 위의 띠까지 다시 그린 뒤에 올린다(ui/automation.js toTop)
  function repaint(force) {
    const el = $('#ops-easy'), next = html();
    if (!el || (!force && (next === drawn || (sign(next) === sign(drawn) && window.getSelection?.()?.toString())))) return false;
    const focus = document.activeElement, id = el.contains?.(focus) ? focus.id : '';
    // 적던 칸의 요청이 없어졌으면(다른 기기에서 승인·취소, 15분 지남) 그 칸은 쓸모가 없으니 다시 그린다
    const ticket = focus?.dataset?.ticket;
    if (!force && id && /^(INPUT|SELECT|TEXTAREA)$/.test(focus.tagName) && (!ticket || next.includes(`data-ticket="${ticket}"`))) return false;
    const moved = /<h3[^>]*>[^<]*/.exec(next)?.[0] !== /<h3[^>]*>[^<]*/.exec(drawn)?.[0], fresh = numbered(next) && !numbered(drawn);
    const keep = markKeep();
    el.outerHTML = drawn = next;
    keep();
    if (moved || force) (k ? $('#easy-step') || $('#easy-home') : $('#' + /id="(easy-pick-[a-z]+)"/.exec(next)?.[1]))?.focus?.({ preventScroll: !force || !!k });
    else if (id) $('#' + id)?.focus?.({ preventScroll: true });
    return !!k && (!!force || moved || fresh);
  }
  // 새 키·부르기를 청했을 때 실제로 열 길. 빈 글이면 앱에 키를 넣을 곳이 없는 비서라 지금의 키 칸으로 간다(ui/automation.js openEasy)
  // Sites에는 다른 앱이 키로 들어오지 못하므로 다시 연결하는 길로, 아직 연결하지 않은 비서는 연결 화면으로 간다
  // sure: 사람이 새 키를 만들겠다고 한 때(자세한 설정의 단추, 401 안내의 주소). 연결한 적이 없어도 새 키 화면을 연다
  function wayFor(r, w, sure = false) {
    if (!E.fix[w]) return w;
    // 피클 고치기: 다른 비서와 아직 연결하지 않은 피클은 연결하는 길로 간다
    const mendWay = r !== 'all' && byMark(r) && joinedOnce(r) ? 'fix' : waysOf(r)[0];
    if (w === 'fix') return mendWay;
    if (w === 'key' && !site() && ['duet', 'gemini'].includes(r)) return '';
    return r === 'all' || site() || !(sure || joinedOnce(r)) ? mendWay : w;
  }
  function joinedOnce(r) {
    const f = x.facts(r);
    return f.access.ok || f.access.bad || !!f.test || !!f.row.revision || !!f.row.app || !!f.row.stale?.length || x.byKey(r) || onPc(r);
  }
  // at: 다른 기기에서 시작한 시각이거나 방금 읽은 서버 시각. 이 뒤에 온 기록만 센다
  function open(r, w = null, at = 0, sure = false) {
    restored = true;
    const fix = !!E.fix[w], first = fix && !(sure || joinedOnce(r));
    if (w) w = wayFor(r, w, sure);
    home();
    // ‘다시 연결’ 줄을 눌렀으면 지난 기록으로 끝났다고 하지 않는다
    k = r; since = first ? 0 : at || (r === 'all' || fix || (!w && status(r)[2] === '다시 연결') ? x.now() : 0);
    way = w || waysOf(k).find((v) => allDone(k, v)) || null;
    // 앱으로 이미 연결했거나 그 컴퓨터가 꺼져 있어도 PC를 골라 열었으면 PC 단계부터 보여 준다. 예) #connect-grok-pc
    if (w && !since && !allDone(k, w) && (linked(k) || (w === 'pc' && k !== 'all' && (x.pcAway(k) || x.pcError(k))))) since = x.now();
    // 만들어졌지만 받지 못한 키로는 이어 갈 수 없다. 새로 만드는 단계부터 연다
    if (way === 'key' && lost && x.facts(r).row.app?.issued_at === lost && since <= lost) since = lost + 1;
    re = since && wayNow() === 'app' && hadApp(k, since) ? 1 : 0;
    expandedPanels.delete('easy-help');
    save();
  }
  function click(op, btn) {
    const w = k && wayNow(), step = btn.dataset.step;
    added = false;
    why = '';
    if (op === 'easy-pick' && known(btn.dataset.role)) open(btn.dataset.role);
    else if (!k) return false;
    else if (op === 'easy-share') { navigator.share({ title: E.title, url: here() }).catch(() => {}); return false; }
    else if (op === 'easy-home') home();
    else if (op === 'easy-here') local = true;
    else if (op === 'easy-unlisted') re = 2;
    else if (op === 'easy-fresh' && waysOf(k).includes(btn.dataset.way)) { fresh(); since = x.now(); way = btn.dataset.way; re = way === 'app' && hadApp(k, since) ? 1 : 0; }
    else if (op === 'easy-way' && (waysOf(k).includes(btn.dataset.way) || btn.dataset.way === wayFor(k, 'fix'))) {
      // ‘키 없이 연결하기’·‘다시 연결하기’는 지금부터 새로 연결하는 것이다. 지금까지의 연결은 세지 않는다
      if (E.fix[w]) { fresh(); since = x.now(); re = btn.dataset.way === 'app' && hadApp(k, since) ? 1 : 0; }
      way = btn.dataset.way; expandedPanels.delete('easy-help');
    }
    // 만들어 둔 키를 앱에 넣었다고 한다. 2단계로 갈 뿐이고, 끝은 그 키로 들어온 기록이다
    else if (op === 'easy-kept') {
      const at = x.facts(k).row.app?.issued_at;
      since = justMade(k) || since;
      if (at) key = { at, how: 'put' };
    }
    else if (op === 'easy-next') { passed[w + ':' + step] = x.now(); expandedPanels.delete('easy-help'); }
    // 2단계: 예약이 있다고 했다(끝은 예약이 이음을 확인한 기록이다) · 나중에 하기 · 이어서 하기
    else if (op === 'easy-auto-next') x.check(k);
    else if (op === 'easy-auto-later') later[k] = x.now();
    else if (op === 'easy-swap') swap = k;
    else if (op === 'easy-auto') { delete later[k]; if (E.fix[w]) { way = null; ended = ''; since = re = 0; } }
    else if (op === 'easy-back') {
      // 이미 기록으로 끝난 단계로 돌아가면 그 뒤의 기록만 센다
      delete passed[w + ':' + step];
      delete passed['pc:approved'];
      code = '';
      if (step === 'install') x.dropPair();
      if (step === 'connect' && hadApp(k, Infinity)) re = 1;
      if (doneOf(k, step)) since = step === 'newkey' ? newest(x.now(), x.facts(k).row.app.issued_at + 1) : x.now();
    }
    // 이 컴퓨터가 이미 일하고 있으면 새 승인을 기다리지 않는다
    else if (op === 'easy-already') { since = 0; way = 'pc'; }
    else if (op === 'easy-redo') { fresh(); code = ''; since = x.now(); re = 1; }
    save();
    return repaint(true);
  }
  return {
    page, repaint, click, open, wayFor, trouble, away: offPc,
    // 연결은 끝났고 2단계(자동 실행)가 남은 비서인가. 비서 카드의 ‘2단계 설정하기’가 이 화면을 연다
    autoLeft: (r) => (restore(), autoLeft(r) && (waysOf(r).some((w) => allDone(r, w, 0)) || x.byKey(r))),
    fixing: (w) => !!E.fix[w],
    // 모두 부르기를 시작한다. 부를 첫 비서를 돌려준다(없으면 빈 글)
    callStart(roles) {
      const list = labels.filter((r) => roles.includes(r) && !x.off(r));
      callRead = true;
      call = list.length ? { roles: list, skip: [], at: x.now(), end: 0 } : null;
      callSave();
      return list[0] || '';
    },
    // 새로 읽은 뒤: 지금 연결하던 비서가 들어왔으면 [다음 비서, 들어온 비서], 남은 비서가 없으면 ['end', 들어온 비서]. 그대로면 null
    callNext() {
      callLoad();
      if (!call || call.end || !x.checked() || !k || !call.roles.includes(k) || !callIn(k)) return null;
      const came = k, left = callLeft();
      return [left[0] || callEnd(), came];
    },
    // 건너뛰기(skip)·이어서 부르기: 다음에 열 비서. 남은 비서가 없으면 'end'
    callMove(skip) {
      callLoad();
      if (!call || call.end) return '';
      const cur = k && call.roles.includes(k) ? k : callLeft()[0];
      if (skip && cur && !call.skip.includes(cur)) call.skip.push(cur);
      const left = callLeft();
      if (!left.length) return callEnd();
      callSave();
      return left[0];
    },
    callStop() { callRead = true; call = null; callSave(); },
    // 새 키·부르기를 시작하려는데 서버 기록을 읽지 못했다. 아무것도 시작하지 않고 다시 누르게 한다.
    // 기억해 두지도 않는다: 새로 고치면 기준 시각이 없어 옛 기록으로 끝났다고 할 수 있다
    stop(r, w, at = 0) { home(); restored = true; save(); k = r; way = w; since = at; unread = true; },
    unstop() { if (unread) home(); },
    // QR 옆에서 휴대폰을 등록했다(ui/security.js). 옮겨 가지 않고 같은 QR을 다시 찍게 한다
    phoneAdded() { added = true; repaint(); },
    // 이 비서의 일을 지금 이 카드에서 하고 있는가. ‘조치 필요’에 같은 줄과 단추를 또 두지 않는다
    doing: (r) => (restore(), r === k && !unread && !shut() && !over()),
    busy: () => (restore(), !!k),
    // 도착을 기다리는 중이면 화면을 자주 확인한다
    waiting: () => !!k && !unread && !shut() && !over(),
    approving: () => !!k && !shut() && wayNow() === 'pc' && !over(),
    // 피클에게 보낼 글이나 번호 칸을 여기에 그리고 있으면 아래 세부 설정에는 또 만들지 않는다
    pairing,
    // 번호 칸이 여기에 실제로 있는가. ‘조치 필요’의 승인 단추가 이 칸으로 데려온다
    marking: (r) => (restore(), pairing(r) && x.asking(r)),
    // 이 비서의 새 키 화면을 열어 둔 채 아직 끝나지 않았다. ‘조치 필요’에 같은 말을 또 하지 않는다
    keying: (r) => (restore(), r === k && !unread && !shut() && wayNow() === 'key' && !over()),
    // 새 키를 보여 줬다 · 복사했다. 만들어졌지만 이 기기가 받지 못한 키인가
    showed(at, revision) { key = { at, how: 'shown' }; keyRev = revision; save(); },
    copied() { if (key) { key.how = 'copied'; save(); } },
    missed: (at) => !!at && at === lost,
    // QR 주소로 연 기기에서 보낼 글을 저절로 만들어도 되는가: 이 기기에서 할 단계이고, 요청이 없고, 이번 연결에서 만든 적이 없을 때
    mayWrite(r) { const s = r === k && x.ready() && stepNow(); return !!s?.pair && !away(s) && !x.pairBox(k) && !wroteNow(); },
    writing(on, made) { writing = on; if (made) noteWrote(made); repaint(); },
    // 번호로 승인하는 비서를 새로 연결하는 단추이면 그 비서(‘보기’·‘이어서 하기’는 아님). 휴대폰에서는 이때 보낼 글을 미리 만든다(ui/automation.js)
    begins(op, r, to) {
      if (op === 'easy-pick') return labels.includes(r) && byMark(r) && ['연결하기', '다시 연결'].includes(status(r)[2]) ? r : '';
      return op === 'easy-way' && k && byMark(k) && E.fix[wayNow()] && [waysOf(k)[0], 'fix'].includes(to) ? k : '';
    },
    // 앞에 만든 글은 이미 못 쓰므로 한 번 더 만들어도 된다. 살아 있는 글이 있으면 만들지 않는다(mayWrite)
    anew() { wrote = null; },
    // 새 키를 만들지 못한 까닭을 단추 아래에 남긴다. 만들어졌는데 받지 못했으면 1단계에 머문다
    say(text, at = 0) { why = text; if (at) { lost = at; since = at + 1; save(); } repaint(); },
    from: () => since,
    keyAsk: (r) => fill(E.fix.key.say, r),
    // 이 뒤로 어느 길로든 이음에 들어온 적이 있는가
    came: (r, at) => visited(r) >= at || onPc(r),
    // 피클이 이 뒤로 키 없이(전용 브라우저의 연결 시험) 들어온 적이 있는가. 있으면 안 쓴 새 키를 넣으라고 하지 않는다
    keyless: (r, at) => byMark(r) && (x.facts(r).row.native?.last_test || 0) >= at,
    lastVisit: (r) => visited(r),
    approved() { if (k && wayNow() === 'pc') { passed['pc:approved'] = x.now(); save(); } },
    // PC 창이 연 주소의 코드. 예: #operations-pc-ABCD2345 · at: 컴퓨터가 코드를 만든 서버 시각(이 컴퓨터의 시계는 틀릴 수 있다)
    fromPc(roles, plain, at) { open(roles.length > 1 ? 'all' : roles[0], 'pc'); since = at || x.now(); code = plain; passed['pc:install'] = 1; save(); },
  };
};
