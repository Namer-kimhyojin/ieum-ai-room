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

// 비서 연결하기: 비서 하나를 고르면 할 일이 한 화면에 하나씩 나온다. 이음이 도착을 확인하면 저절로 다음으로 넘어간다.
// 방법은 늘 하나만 보여 주고, ‘안 돼요’를 열었을 때만 다음 방법을 보여 준다. 문구는 shared/guide.json의 easy.
// 예: 닷츠 → 1 ChatGPT에 이음 넣기 → 2 메시지 보내기 → 끝
const connectEasy = (x) => {
  const E = GUIDE.easy, store = 'ieum-easy';
  // since: 이 뒤의 기록만 셈(다시 연결할 때), ended: 끝난 방법, who: 한꺼번에 연결한 비서들
  let k = null, way = null, passed = {}, since = 0, code = '', ended = '', who = [];
  // 다른 창에 다녀오거나 새로 고쳐도 하던 단계에서 이어 간다(하루). 끝난 비서는 첫 화면으로 돌아간다.
  let restored = false;
  function restore() {
    if (restored || !x.ready()) return;
    restored = true;
    try {
      const s = JSON.parse(localStorage.getItem(store)) || {};
      if (!known(s.k) || x.now() - s.at > 86400) return;
      ({ k, way = null, passed = {}, since = 0, ended = '', who = [] } = s);
      if (over()) home();
    } catch {}
  }
  // ‘all’은 이 컴퓨터에서 쓰는 비서 전부. PC 연결 도구 하나로 한 번에 연결한다
  const known = (r) => r === 'all' || labels.includes(r);
  const site = () => typeof personalSite !== 'undefined' && personalSite;
  const waysOf = (r) => r === 'all' ? ['pc'] : E.order[site() ? 'site' : 'room'][r];
  const spec = (r) => r === 'all' ? { app: '' } : ({ ...E.roles[r], ...((site() && E.roles[r].site) || {}) });
  const wayNow = () => (waysOf(k).includes(way) ? way : waysOf(k)[0]);
  const stepsOf = (r, w) => (w === 'pc' ? E.pc.steps : spec(r).steps);
  const save = () => { try { localStorage.setItem(store, JSON.stringify({ k, way, passed, since, ended, who, at: x.now() })); } catch {} };
  const newest = (...t) => Math.max(0, ...t.map((v) => v || 0));

  const pairOf = (r) => { const p = x.pair(); return p && (r === 'all' || p.roles.includes(r)) ? p : null; };
  const mine = (r) => k === 'all' || r === k;
  // 컴퓨터에 연결된 비서. 협업실이 일시정지했거나 자동 실행을 앱·서버에 두어 컴퓨터가 쉬는 것(resting)도 연결된 것이다
  const onPc = (r) => x.onPc(r) || x.resting(r);
  // 다시 연결할 때는 이번에 새 열쇠가 나간 것만 센다
  const paired = (r, from = since) => onPc(r) && (from && mine(r) ? x.keyAt(r) >= from : true);
  const joined = () => labels.filter((r) => paired(r));
  // 단계마다 이음에 남은 실제 기록으로 끝났는지 본다. ‘처음부터’를 누르면 그 뒤의 기록만 센다.
  function doneOf(r, id, from = since) {
    if (id === 'approve') return r === 'all' ? joined().length > 0 : paired(r, from);
    if (id === 'install') return doneOf(r, 'approve', from) || (r === k && !!(pairOf(r) || code));
    const f = x.facts(r), c = f.conn || {}, late = (t) => (r === k && from ? t >= from : true);
    const called = newest(f.test, c.app?.last_tool_call, c.oauth?.last_tool_call, c.muse_oauth_work?.last_tool_call);
    if (id === 'connect') return f.access.ok && late(newest(c.app?.authorized_at, c.oauth?.authorized_at, c.muse_oauth_work?.authorized_at, c.last_seen, called));
    if (id === 'message') return !!f.test && late(f.test);
    if (id === 'say') return !!called && late(called);
    if (id === 'plugin') return !!f.test && late(f.test);
    return false;
  }
  const allDone = (r, w, from = since) => stepsOf(r, w).every((s) => doneOf(r, s.id, from));
  const linked = (r) => (since && r === k ? false : waysOf(r).some((w) => allDone(r, w)));
  // 끝난 방법(app·pc). 한 번 끝난 안내는 나중에 컴퓨터를 꺼도 ‘마무리하는 중’으로 돌아가지 않는다
  function over() {
    if (!k) return '';
    const now = allDone(k, wayNow()) ? wayNow() : since ? '' : waysOf(k).find((v) => allDone(k, v)) || '';
    const all = now && k === 'all' ? labels.filter((r) => who.includes(r) || paired(r)) : who;
    if ((now && now !== ended) || all.length !== who.length) { ended = now; who = all; save(); }
    return ended;
  }
  const fresh = () => { passed = {}; ended = ''; who = []; };
  const home = () => { k = null; code = ''; since = 0; fresh(); };
  // 마지막으로 이음에 들어온 때. 예) 방금 확인 · 20분 전 확인 · 3일 전 확인
  function seen(r, last = 0) {
    const f = x.facts(r), c = f.conn || {}, at = newest(last, x.seen(r), f.access.at, f.test, f.poll, c.app?.last_tool_call, c.oauth?.last_tool_call, c.muse_oauth_work?.last_tool_call);
    const m = Math.floor((x.now() - at) / 60);
    return !at ? '' : ' · ' + (m < 5 ? '방금' : m < 60 ? m + '분 전' : m < 1440 ? Math.floor(m / 60) + '시간 전' : Math.floor(m / 1440) + '일 전') + ' 확인';
  }
  // 한 줄 상태 · 색 · 단추 이름. 단추 이름이 비면 누를 것이 없는 줄이다
  function status(r) {
    if (x.off(r)) return ['꺼 둠', '', ''];
    if (waysOf(r).some((w) => allDone(r, w, 0))) return ['연결됨' + seen(r), 'ok', '보기'];
    // 앱 승인이 끝났어도 연결 키로 잘 쓰고 있으면 고칠 것이 없다
    if (x.byKey(r)) return ['연결 키로 쓰는 중' + seen(r, x.keySeen(r)), 'by-key', '연결 바꾸기'];
    if (x.facts(r).access.bad) return ['다시 연결해야 해요', 'bad', '다시 연결'];
    if (x.pcAway(r)) return ['컴퓨터가 꺼져 있어요', 'mid', '방법 보기'];
    if (x.pcError(r)) return ['컴퓨터에서 확인해 주세요', 'bad', '방법 보기'];
    // 상태를 다 받기 전에는 연결이 풀린 것처럼 말하지 않는다
    if (!x.checked()) return [x.failed() ? '지금은 알 수 없음' : '확인하는 중', '', ''];
    return x.facts(r).access.ok ? ['거의 다 했어요', 'mid', '이어서 하기'] : ['연결 전', '', '연결하기'];
  }
  // 목록에서 빨갛게 보이는 비서. 맨 위 띠(ui/automation.js)가 이것을 그대로 써서 둘이 반대로 말하지 않는다
  function trouble(r) {
    const [title, tone, act] = status(r), wrong = x.pcError(r);
    if (tone !== 'bad') return null;
    return x.facts(r).access.bad ? { kind: 'relink', title, act, note: '앱에서 받은 승인이 끝났습니다. 다시 연결하면 이어서 일합니다.' }
      : { kind: 'computer', title, act, note: x.pcHost(r) + ' · ' + wrong };
  }

  // 이 비서의 컴퓨터가 꺼져서 멈춘 줄인가. 앱으로도 연결돼 있으면 아니다
  const away = (r) => !!x.pcAway(r) && status(r)[1] === 'mid';

  const say = (text, id, value, style) => value ? action(text, 'clip', 'copy', style, `id="${id}-btn" data-target="${id}"`) + `<span id="${id}" hidden>${h(value)}</span>` : '';
  const link = (text, url, style = 'light') => `<a class="easy-link ${style}" href="${h(url)}" target="_blank" rel="noopener noreferrer">${h(text)} ↗</a>`;
  const message = () => PROMPTS[k]?.easy || PROMPTS[k]?.recommended || E.say;

  function buttons(s) {
    const app = spec(k).app.replace(/ \(.*/, '').replace(/ 앱$/, '');
    if (s.pair) return x.pairBox(k) || action('연결 시작', 'start', 'link', 'primary', `id="easy-start" data-value="${k}"`);
    if (s.download) return x.notWindows() ? (navigator.share ? command('컴퓨터로 주소 보내기', 'easy-share', '', 'primary', 'id="easy-share"') : say('주소 복사', 'easy-link', here(), 'primary')) : `<a class="easy-link primary" id="easy-file" href="/connect.cmd?for=${k}" download="ieum-connect-${k}.cmd">설치 파일 받기</a>`;
    return (s.copy === 'mcp' || s.copy === 'bridge' ? say('주소 복사', 'easy-url', location.origin + '/' + s.copy, 'primary')
      : s.copy ? say('메시지 복사', 'easy-msg', s.copy === 'say' ? E.say : message(), 'primary') : '') +
      (s.open ? link(app + ' 열기', s.open, s.copy ? 'light' : 'primary') : '');
  }
  function extra(s) {
    if (s.id === 'install') {
      const pc = x.pcs();
      if (x.notWindows()) return `<p class="easy-alert"><b>Windows 컴퓨터에서 이 주소를 여세요.</b> 하던 단계가 그대로 나옵니다.<br>
        <strong class="easy-address" id="easy-here">${h(here().replace('https://', ''))}</strong><br>지금 보고 있는 기기에는 설치할 수 없습니다.</p>`;
      return (pc.length ? `<p class="easy-note"><b>${h(pc.join(', '))}</b>에는 이미 설치돼 있습니다. 그 컴퓨터에 연결하려면 받지 말고, 그 컴퓨터의 이음 창에서 ${k === 'all' ? '비서를 더하세요' : `‘+ ${name(k)}’ 단추를 누르세요`}.</p>` : '') +
        `<p class="easy-need"><b>준비물</b> ${h(E.pc.need)}${k === 'all' ? `<br>${h(E.all.none)}` : ', ' + h(E.pc.tools[k])}</p>`;
    }
    const wrong = s.id === 'approve' && (k === 'all' ? labels.filter((r) => x.keyAt(r) >= since) : [k]).map((r) => x.pcError(r, passed['pc:approved'] || 0)).find(Boolean);
    if (s.id === 'approve') return pairOf(k) ? x.approveBox() : wrong ? `<p class="easy-alert"><b>컴퓨터에서 한 번 더 확인해 주세요</b><br>${h(wrong)}</p>`
      : passed['pc:approved'] ? '<p class="easy-alert ok"><b>승인했습니다. 컴퓨터가 마무리하는 중입니다</b><br>컴퓨터 창에 로그인하라고 나오면 로그인하세요.</p>' : '';
    return '';
  }
  function helpBox(s) {
    const other = waysOf(k).find((w) => w !== wayNow());
    const more = s.id === 'install' ? (x.notWindows() ? '' : '<a class="easy-link light" id="easy-setup" href="/connect-setup.exe" download="ieum-connect-setup.exe">설치 프로그램 받기</a>' + say('협업실 주소 복사', 'easy-origin', location.origin, 'light'))
      : s.id === 'approve' ? (since && labels.some((r) => mine(r) && onPc(r)) ? command('컴퓨터 창에 ‘이미 연결됨’이라고 나와요', 'easy-already', '', 'light', 'id="easy-already"') : '') + x.codeField() : s.ask ? say('부탁 문구 복사', 'easy-ask', GUIDE.chatgptSite.plugin.ask, 'light') : '';
    return `<details class="easy-help" data-panel="easy-help" ${expandedPanels.has('easy-help') ? 'open' : ''}><summary>안 돼요</summary>
      <dl>${s.help.map(([q, a]) => `<div><dt>${h(q)}</dt><dd>${h(a)}</dd></div>`).join('')}</dl>
      <div class="easy-row">${more}${other ? command('다른 방법으로 하기 · ' + E.ways[other], 'easy-way', '', 'light', `id="easy-other" data-way="${other}"`) : ''}</div></details>`;
  }
  const name = (r) => (r === 'all' ? E.all.name : names[r]);
  // 다른 기기에서 같은 단계를 여는 주소. 예) (협업실 주소)/room#connect-dots, 다른 방법을 골랐으면 #connect-dots-pc
  const here = () => location.origin + '/room#connect-' + k + (wayNow() === waysOf(k)[0] ? '' : '-' + wayNow());
  const command = x.command_;
  const back = (text) => command(text, 'easy-home', '', 'flat', 'id="easy-home"');

  // 컴퓨터에서 보고 있고 할 일이 휴대폰 앱에 있으면 그림을 찍어 이어 간다
  const phone = (w) => w !== 'app' || x.onPhone() ? '' : `<details class="easy-phone" data-panel="easy-phone" ${expandedPanels.has('easy-phone') ? 'open' : ''}><summary>휴대폰에서 이어 하기</summary>
      <div>${qrSvg(here())}<p>휴대폰 카메라로 찍으면 이 단계가 열립니다. 처음이면 휴대폰에서 한 번 로그인하세요.</p></div></details>`;

  // 첫 화면: 여섯 비서의 지금 상태가 먼저, 비서마다 단추 하나. 한꺼번에 연결은 남은 비서가 있을 때만 아래에 선택지로 둔다.
  function picker() {
    const rows = labels.map((r) => [r, ...status(r)]), used = rows.filter(([r]) => !x.off(r)), on = used.filter((v) => ['ok', 'by-key'].includes(v[2])).length;
    // 진한 단추는 문제가 있는 첫 비서 하나에만
    const first = used.find((v) => v[2] === 'bad')?.[0], sure = x.checked();
    const count = ['', '한', '두', '세', '네', '다섯', '여섯'][used.length];
    return `<div class="easy-top"><h2 id="easy-title">${h(E.title)}</h2>
        <p>${on === used.length ? `${count} 비서가 모두 연결돼 있습니다.` : !sure ? (x.failed() ? '연결이 풀렸다는 뜻이 아닙니다. 위 ‘새로고침’을 누르면 다시 확인합니다.' : '잠시만 기다리면 비서마다 지금 상태가 나옵니다.')
          : on ? `${count} 비서 중 ${on}명이 연결돼 있습니다. 나머지도 하나씩 연결하면 됩니다.` : h(E.intro)}</p></div>
      <ul class="easy-picks">${rows.map(([r, text, tone, act]) => {
        // 좁은 화면에서 ‘13시간 전 확인’은 한 덩어리로 다음 줄에 간다
        const who = `${avatar(r)}<span class="easy-who"><b>${name(r)}</b><small>${h(spec(r).app)}</small></span><em>${text.replace(/ · .+$/, (at) => ' · ' + at.slice(3).replaceAll(' ', '&nbsp;'))}</em>`;
        return '<li>' + (x.off(r) ? `<div class="easy-pick is-off" id="easy-pick-${r}">${who}${x.toggle(r)}</div>`
          : !act ? `<div class="easy-pick" id="easy-pick-${r}">${who}</div>`
          : `<button type="button" class="easy-pick ${tone}" id="easy-pick-${r}" data-action="automation-op" data-value="easy-pick" data-role="${r}">
          ${who}<span class="easy-go${r === first ? ' primary' : ''}">${act}</span></button>`) + '</li>';
      }).join('')}</ul>
      ${on === used.length || !sure ? '' : `<button type="button" class="easy-all" id="easy-pick-all" data-action="automation-op" data-value="easy-pick" data-role="all">
        <span><b>${h(E.all.title)}</b><small>${site() ? '' : '선택 · '}${h(E.all.note)}</small></span><span class="easy-go">방법 보기</span></button>`}`;
  }
  function finish() {
    // 고른 방법이 아니라 실제로 끝난 방법의 안내를 보여 준다
    const pc = ended === 'pc', rest = pc && (k === 'all' ? who : [k]).every(x.resting);
    const alerts = k === 'dots' && !pc ? x.alerts() : null;
    return `<div class="easy-done" role="status"><span class="easy-check" aria-hidden="true">✓</span><h3>${k === 'all' ? who.map(name).join('·') : name(k)} 연결이 끝났습니다</h3>
      <p>${rest && x.roomPaused() ? '지금은 협업실이 일시정지 중이라 컴퓨터도 쉽니다. 오른쪽 위 ‘일시정지 중’에서 다시 시작하면 일합니다.' : rest ? '자동 실행은 지금 고른 방식(앱·서버)이 맡고 컴퓨터는 쉽니다. 바꾸려면 아래 ‘자세한 설정·기록 → 비서별 자동 실행’에서 PC를 고르세요.' : pc ? `업무를 맡기면 컴퓨터가 알아서 처리합니다. 컴퓨터가 켜져 있어야 합니다.` : `${h(spec(k).app)} 대화에 “${h(E.say)}”라고 보내면 맡은 일을 합니다.`}</p>
      ${alerts?.ready ? `<p class="easy-alert ${alerts.active ? 'ok' : ''}">${alerts.active ? '✓ 새 업무 알림이 켜져 있습니다. 업무가 생기면 닷츠가 바로 시작합니다.'
        : '새 업무 알림이 아직 꺼져 있습니다. 메시지를 한 번 더 보내면 켜집니다.'}</p>` : ''}</div>
      <div class="easy-row">${alerts?.ready && !alerts.active ? say('메시지 복사', 'easy-msg', message(), 'primary') : ''}
        ${back('다른 비서 연결하기')}${!pc && ['duet', 'muse'].includes(k) ? command('혼자서도 일하게 하기 (선택)', 'flow', '', 'flat', `data-role="${k}"`) : ''}
        ${k === 'all' ? '' : command('자세한 설정', 'toggle', '', 'flat', `data-role="${k}"`)}${command('처음부터 다시', 'easy-redo', '', 'flat', 'id="easy-redo"')}</div>`;
  }
  const stepAt = () => (over() ? -1 : stepsOf(k, wayNow()).findIndex((s, i, all) => !doneOf(k, s.id) && !(passed[wayNow() + ':' + s.id] && i < all.length - 1)));
  // 이미 컴퓨터로 연결한 비서인데 지금 일하지 않는 까닭
  function pcNote() {
    if (k === 'all' || since) return '';
    const away = x.pcAway(k), wrong = away ? '' : x.pcError(k);
    return away ? `<p class="easy-alert"><b>${name(k)} · ${h(away)}에 연결돼 있습니다</b><br>지금은 그 컴퓨터가 꺼져 있습니다. 켜면 다시 일합니다. 새로 연결하려면 아래대로 하세요.</p>`
      : wrong ? `<p class="easy-alert"><b>${name(k)} · ${h(x.pcHost(k))}에서 확인해 주세요</b><br>${h(wrong)}<br>새로 연결하려면 아래대로 하세요.</p>` : '';
  }
  function wizard() {
    const w = wayNow(), steps = stepsOf(k, w), at = stepAt();
    const head = `<div class="easy-head">${k === 'all' ? '' : avatar(k)}<h2 id="easy-title">${name(k)} 연결하기</h2>${at < 0 ? '' : back('다른 비서 고르기')}</div>`;
    if (at < 0) return head + finish();
    const s = steps[at];
    return head + `<div class="easy-bar" role="img" aria-label="${steps.length}단계 중 ${at + 1}단계">${steps.map((_, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('')}<span>${at + 1} / ${steps.length}</span></div>
      ${at === 0 ? pcNote() : ''}
      ${k !== 'all' && w === 'pc' && waysOf(k)[0] === 'pc' && at === 0 ? `<p class="easy-note">${h(E.siteWhy)}</p>` : ''}
      <h3 id="easy-step" tabindex="-1">${h(s.title)}</h3>
      ${at === 0 && w === 'app' ? `<p class="easy-need"><b>준비물</b> ${h(spec(k).need)}</p>` : ''}
      ${(s.id === 'approve' && (pairOf(k) || passed['pc:approved'])) || (s.download && x.notWindows()) ? '' : `<ol class="easy-do">${s.do.map((t) => `<li>${h(t)}</li>`).join('')}</ol>`}${extra(s)}
      <div class="easy-row">${buttons(s)}${s.next || (since && at < steps.length - 1) ? command(s.next || '했어요', 'easy-next', '', s.pair || s.copy || s.download || s.open ? 'light' : 'primary', `id="easy-next" data-step="${s.id}"`) : ''}
        ${at ? command('앞 단계', 'easy-back', '', 'flat', `id="easy-back" data-step="${steps[at - 1].id}"`) : ''}</div>
      ${s.wait ? `<p class="easy-wait" role="status">${h(s.wait)}</p>` : ''}${phone(w)}${helpBox(s)}`;
  }
  const html = () => `<section class="easy ${k ? 'pane' : 'is-list'}" id="ops-easy" aria-labelledby="easy-title">${k ? wizard() : picker()}</section>`;

  let drawn = '';
  const page = () => (restore(), (drawn = html()));
  // 기록이 바뀐 때만 다시 그린다. 번호를 적고 있거나 글을 고르는 중이면 건드리지 않는다.
  function repaint(force) {
    const el = $('#ops-easy'), next = html();
    if (!el || (!force && (next === drawn || window.getSelection?.()?.toString()))) return;
    const focus = document.activeElement, id = el.contains?.(focus) ? focus.id : '';
    if (!force && id && /^(INPUT|SELECT|TEXTAREA)$/.test(focus.tagName)) return;
    const moved = /<h3[^>]*>[^<]*/.exec(next)?.[0] !== /<h3[^>]*>[^<]*/.exec(drawn)?.[0];
    el.outerHTML = drawn = next;
    if (moved || force) (k ? $('#easy-step') || $('#easy-home') : $('#easy-pick-pickle'))?.focus?.({ preventScroll: !force });
    else if (id) $('#' + id)?.focus?.({ preventScroll: true });
  }
  function open(r, w = null) {
    restored = true;
    k = r; fresh(); since = r === 'all' ? x.now() : 0;
    way = w || waysOf(k).find((v) => allDone(k, v)) || null;
    // 앱으로 이미 연결했어도 PC를 골라 열었으면 PC 단계부터 보여 준다. 예) #connect-grok-pc
    if (w && !allDone(k, w) && linked(k)) since = x.now();
    expandedPanels.delete('easy-help');
    save();
  }
  function click(op, btn) {
    const w = k && wayNow(), step = btn.dataset.step;
    if (op === 'easy-pick' && known(btn.dataset.role)) open(btn.dataset.role);
    else if (!k) return;
    else if (op === 'easy-share') { navigator.share({ title: E.title, url: here() }).catch(() => {}); return; }
    else if (op === 'easy-home') home();
    else if (op === 'easy-way' && waysOf(k).includes(btn.dataset.way)) { way = btn.dataset.way; expandedPanels.delete('easy-help'); }
    else if (op === 'easy-next') { passed[w + ':' + step] = 1; expandedPanels.delete('easy-help'); }
    else if (op === 'easy-back') {
      // 이미 기록으로 끝난 단계로 돌아가면 그 뒤의 기록만 센다
      delete passed[w + ':' + step];
      delete passed['pc:approved'];
      code = '';
      if (step === 'install') x.dropPair();
      if (doneOf(k, step)) since = x.now();
    }
    // 이 컴퓨터가 이미 일하고 있으면 새 승인을 기다리지 않는다
    else if (op === 'easy-already') { since = 0; way = 'pc'; }
    else if (op === 'easy-redo') { fresh(); code = ''; since = x.now(); }
    save();
    repaint(true);
  }
  return {
    page, repaint, click, open, trouble, away,
    // 도착을 기다리는 중이면 화면을 자주 확인한다
    waiting: () => !!k && !over(),
    approving: () => !!k && wayNow() === 'pc' && !over(),
    // 피클의 6자리 번호를 여기에서 받고 있으면 아래 세부 설정에는 칸을 또 만들지 않는다
    marking: (r) => !!k && r === k && !!stepsOf(k, wayNow())[stepAt()]?.pair && !!x.pairBox(k),
    approved() { if (k && wayNow() === 'pc') { passed['pc:approved'] = x.now(); save(); } },
    // PC 창이 연 주소의 코드. 예: #operations-pc-ABCD2345 · at: 컴퓨터가 코드를 만든 서버 시각(이 컴퓨터의 시계는 틀릴 수 있다)
    fromPc(roles, plain, at) { open(roles.length > 1 ? 'all' : roles[0], 'pc'); since = at || x.now(); code = plain; passed['pc:install'] = 1; save(); },
  };
};
