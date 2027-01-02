// 분야 화면(지식 → 결과물의 ‘분야’ 칸, #field): 내 분야를 질문으로 펼쳐 쌓고, 쌓은 답으로 SNS 글을 쓰는 모습과 손잡이. 서버는 worker/field.js
const fieldDay = (t) => new Date(t * 1000).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric' });
const fieldDoing = { map: '질문 지도를 그리고 있습니다', ask: '질문 하나를 파고 있습니다', check: '낡은 답을 다시 확인하고 있습니다' };
// 작업실에 놓는 줄(state.fields). 분야가 없으면 무엇을 할 수 있는지 한 줄만 보인다
function fieldStrip() {
  const list = state?.fields;
  if (!list) return '';
  if (!list.length) return `<p class="fd-none"><span><b>내 분야</b> 한 분야를 정하면 매주 깊이 쌓고, 쌓은 것으로 SNS 글을 씁니다</span><a class="inline-link" href="#field">분야 정하기</a></p>`;
  const row = (f) => `<li><a href="#field"><span class="co-axis co-pile">내 분야</span><b>${h(f.name)}</b><small>${f.status === 'hold' ? '쉬는 중' : f.doing ? fieldDoing[f.doing] : f.next_at ? courseWhen(f.next_at) : ''}</small><span class="co-run"><small>답 ${f.done}/${f.asks}</small></span></a></li>`;
  return `<section class="co-strip" aria-label="내 분야"><h2>내 분야 <small>${list.length}</small></h2><ul>${list.slice(0, 3).map(row).join('')}</ul></section>`;
}
// 지금 할 일: 분야가 멈춰 있을 때만
function fieldHint() {
  const bad = (state?.fields || []).filter((f) => f.problem);
  return bad.length ? todoRow('분야 쌓기가 멈춰 있습니다', h(bad[0].name) + ' · ' + h(bad[0].problem), '<a class="todo-go" href="#field">분야 보기</a>') : '';
}
const field = (() => {
  const blank = () => ({ name: '', aim: '', days: [1, 3, 5], time: '10:00' }), show = 5;
  let rows = null, posting = null, bad = '', busy = false, form = null, sure = 0, edit = null, request = null, seeing = 0, said = {};
  const here = () => mode === 'field';
  const op = (label, value, id = '', cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="field-op" data-value="${value}" data-id="${id}"${busy ? ' disabled' : ''}${more}>${label}</button>`;
  const take = (v) => { if (v?.pending) { rows = null; throw new Error('업데이트가 덜 끝나 아직 분야를 쓸 수 없습니다. 저장소 표를 더한 뒤 새로고침하세요.'); } if (v?.fields) { rows = v.fields; posting = v.posting; if (typeof state !== 'undefined' && state) state.fields = rows.filter((f) => f.status !== 'done').map((f) => ({ id: f.id, name: f.name, status: f.status, problem: f.problem, next_at: f.next_at, doing: f.now?.kind ?? null, asks: f.asks.length, done: f.asks.filter((a) => a.state === 'done').length })); } };
  async function read() {
    try { take(await api('field', { action: 'overview' })); bad = ''; } catch (e) { bad = e.message; }
    if (here()) render();
  }
  const when = (d) => `<div class="ask-line" role="group" aria-label="쌓는 요일"><span>쌓는 요일</span>${[1, 2, 3, 4, 5, 6, 0].map((x) => op(courseDays[x], 'day', x, 'ask-chip', ` aria-pressed="${d.days.includes(x)}"`)).join('')}</div><label class="fd-time">시각 <input id="fd-time" type="time" value="${d.time}"></label>`;
  const fields = (d) => `<label for="fd-name">분야<input id="fd-name" type="text" maxlength="60" autocomplete="off" placeholder="예: AI 에이전트를 업무에 쓰기" value="${h(d.name)}"></label><p class="fd-tip">좁힐수록 깊어집니다. ‘AI’보다 ‘AI 에이전트를 업무에 쓰기’가 좋습니다</p>` +
    `<label for="fd-aim">누구에게 무엇을 알려 주고 싶나요 <small>선택</small><textarea id="fd-aim" rows="2" maxlength="1000" placeholder="예: 작은 회사 직장인이 바로 따라 할 수 있는 방법">${h(d.aim)}</textarea></label>${when(d)}`;
  const maker = () => `<section class="fd-form" aria-label="분야 정하기"><h2>어떤 분야를 깊이 쌓을까요</h2>${fields(form)}` +
    `<ol class="fd-steps"><li>비서가 답해야 할 질문 20개쯤을 펼칩니다</li><li>정한 요일마다 질문 하나를 원문까지 확인해 답합니다</li><li>정기 발행이 그 답을 꺼내 SNS 글로 씁니다</li></ol>` +
    `<div class="co-acts">${rows?.length ? op('그만두기', 'form-close', '', 'flat') : ''}${op(busy ? '시작하는 중' : '이 분야로 시작', 'start', '', 'primary')}</div></section>`;
  const cite = (a) => `확인된 사실 ${a.facts}개` + (a.loose ? ` · 확인 못 함 ${a.loose}개` : '') + (a.checked_at ? ` · ${fieldDay(a.checked_at)} 확인` : '');
  const seen = (a) => (a.posts ? `글 ${a.posts}편` + (a.reaction ? ' · ' + [a.reaction.views && '조회 ' + a.reaction.views.toLocaleString('ko-KR'), '좋아요 ' + a.reaction.likes, '댓글 ' + a.reaction.comments].filter(Boolean).join(' · ') : '') : '아직 글로 쓰지 않음');
  function answer(a, on) {
    const mine = said[a.id] ?? a.view ?? '', open = seeing === a.id;
    return `<li class="fd-ans"><h4>${h(a.text)}</h4><p class="fd-meta"><span>${cite(a)}</span><span>${seen(a)}</span></p>` +
      (open ? `<div class="co-tell"><input id="fd-view-${a.id}" type="text" maxlength="300" autocomplete="off" aria-label="내 관점 한 줄" placeholder="예: 나는 회의록부터 맡겨 봤는데 30분이 줄었다" value="${h(mine)}">${op('저장', 'view', a.id)}</div>` : a.view ? `<p class="fd-mine"><b>내 관점</b> ${h(a.view)}</p>` : '') +
      `<div class="fd-acts">${a.job ? op('읽기', 'read', a.job, 'flat') : ''}${on && !open ? op(a.view ? '관점 고치기' : '내 관점 넣기', 'view-open', a.id, 'flat') : ''}${a.note ? op('SNS 글로 만들기', 'post', a.note, 'flat') : ''}</div></li>`;
  }
  const ask = (a, on) => `<li><p><b>${h(a.text)}</b>${a.kind === 'hit' ? '<span class="fd-tag">반응이 좋던 주제</span>' : a.kind === 'mine' ? '<span class="fd-tag">내 질문</span>' : ''}</p>${a.why && a.kind !== 'mine' ? `<small>${h(a.why)}</small>` : ''}` +
    (a.state === 'doing' ? '<span class="fd-now">조사하는 중</span>' : on ? `<div class="fd-acts">${op(a.state === 'thin' ? '다시 찾기' : '먼저 하기', 'first', a.id, 'flat', ` aria-label="${h(a.text).replaceAll('"', '&quot;')} ${a.state === 'thin' ? '다시 찾기' : '먼저 하기'}"`)}${op('빼기', 'drop', a.id, 'flat', ` aria-label="${h(a.text).replaceAll('"', '&quot;')} 빼기"`)}</div>` : '') + `</li>`;
  function link(f, done) {
    const say = (t, a) => `<p class="fd-link">${t} <a class="inline-link" href="#content-rule">${a}</a></p>`;
    if (!posting) return say('계정 소개와 올릴 곳을 저장하면 쌓은 답으로 글을 씁니다.', '콘텐츠 설정 열기');
    if (!posting.repeat) return say('정기 발행이 꺼져 있어 지금은 쌓기만 합니다.', '정기 발행 켜기');
    const left = done.filter((a) => !a.posts).length;
    return say(`글은 정기 발행이 ${courseEvery(posting.repeat)}에 올립니다. ` + (left ? `아직 쓰지 않은 답 ${left}개부터 꺼내 씁니다.` : '쓸 답이 없는 날에는 이 분야의 새 소식으로 씁니다.'), '설정 보기');
  }
  function card(f) {
    const on = f.status !== 'done', by = (s) => f.asks.filter((a) => a.state === s), done = by('done').sort((a, b) => b.checked_at - a.checked_at), open = [...by('doing'), ...by('open')], thin = by('thin'), posts = done.reduce((s, a) => s + a.posts, 0);
    const now = f.now ? (fieldDoing[f.now.kind] || fieldDoing.ask) : f.status === 'hold' ? '쉬고 있습니다' : f.status === 'done' ? '끝냈습니다' : f.next_at ? '다음 질문은 ' + courseWhen(f.next_at) + '에 팝니다' : '';
    return `<li class="co-card co-is-${f.status}"><div class="co-head"><h2 class="fd-name">${h(f.name)}</h2><span class="fd-count"><b>답 ${done.length}</b> / 질문 ${f.asks.length}</span></div>` +
      `<progress class="fd-bar" max="${Math.max(1, f.asks.length)}" value="${done.length}" aria-label="답한 질문"></progress>` +
      `<p class="co-now">${now}${f.repeat && on ? ` <small>· ${courseEvery(f.repeat)}</small>` : ''}</p>` + (f.problem ? `<p class="of-warn" role="status">${h(f.problem)}</p>` : '') + (on ? link(f, done) : '') +
      (edit?.id === f.id ? `<div class="fd-form" role="group" aria-label="분야 바꾸기">${fields(edit)}<div class="co-acts">${op('그만두기', 'edit', f.id, 'flat')}${op('저장', 'save', f.id, 'primary')}</div></div>`
        : on ? `<div class="co-acts">${sure === f.id ? `<span>여기서 끝낼까요? 쌓은 답은 지식 창고에 그대로 남습니다</span>${op('그대로 두기', 'keep', f.id, 'flat')}${op('끝내기', 'finish', f.id, 'primary')}`
          : `${f.now ? '' : op('지금 하나 더', 'now', f.id)}${f.status === 'hold' ? op('이어서 하기', 'resume', f.id, 'primary') : op('쉬기', 'hold', f.id, 'flat')}${op('바꾸기', 'edit', f.id, 'flat')}${op('끝내기', 'ask-end', f.id, 'flat')}`}</div>` : '') +
      `<section class="fd-part" aria-label="쌓은 답"><h3>쌓은 답 <small>${done.length}개 · 글 ${posts}편</small></h3>${done.length ? `<ul class="fd-list">${done.slice(0, show).map((a) => answer(a, on)).join('')}</ul>` + (done.length > show ? `<details class="co-more"><summary>쌓은 답 ${done.length - show}개 더 보기</summary><ul class="fd-list">${done.slice(show).map((a) => answer(a, on)).join('')}</ul></details>` : '') : '<p class="of-none">아직 없습니다. 첫 답은 지도가 그려지면 바로 시작합니다</p>'}</section>` +
      (on ? `<section class="fd-part" aria-label="남은 질문"><h3>남은 질문 <small>${open.length}개</small></h3><ol class="fd-asks">${open.slice(0, show).map((a) => ask(a, on)).join('')}</ol>` + (open.length > show ? `<details class="co-more"><summary>남은 질문 ${open.length - show}개 더 보기</summary><ol class="fd-asks" start="${show + 1}">${open.slice(show).map((a) => ask(a, on)).join('')}</ol></details>` : '') +
        `<div class="co-tell"><input id="fd-add-${f.id}" type="text" maxlength="160" autocomplete="off" aria-label="궁금한 것 더하기" placeholder="궁금한 것을 더하면 그것부터 팝니다" value="${h(said['add' + f.id] ?? '')}">${op('더하기', 'add', f.id)}</div></section>` : '') +
      (thin.length ? `<details class="co-more"><summary>원문을 찾지 못한 질문 ${thin.length}개 · 글에는 쓰지 않습니다</summary><ul class="fd-asks">${thin.map((a) => ask(a, on)).join('')}</ul></details>` : '') + `</li>`;
  }
  function page() {
    const live = (rows || []).filter((f) => f.status !== 'done'), past = (rows || []).filter((f) => f.status === 'done');
    return `<div class="co-page" id="field">` + pageHead('분야', '한 분야를 질문으로 펼쳐 깊이 쌓고, 쌓은 답으로 SNS 글을 씁니다', live.length && !form ? op('분야 더하기', 'new') : '') + `<div class="rs-top">${results.tabs('field')}</div>` +
      (bad ? `<p class="ask-bad" role="alert">${h(bad)}</p>` : '') + (rows === null ? (bad ? '' : '<p class="of-none">읽는 중입니다</p>') : (form ? maker() : '') + (live.length ? `<ul class="co-list">${live.map(card).join('')}</ul>` : '')) +
      (past.length ? `<details class="co-past"><summary>끝낸 분야 ${past.length}건</summary><ul class="co-list">${past.map(card).join('')}</ul></details>` : '') + `</div>`;
  }
  // 분야가 하나도 없으면 바로 적을 수 있게 칸을 열어 둔다
  const ready = () => { if (rows && !rows.some((f) => f.status !== 'done') && !form) form = blank(); };
  async function enter() { ready(); await read(); if (!form && rows && !rows.some((f) => f.status !== 'done')) { ready(); if (here()) render(); } }
  async function send(body, words) {
    busy = true;
    render();
    try { take(await api('field', body)); bad = ''; if (words) toast(words); return true; } catch (e) { bad = e.message; return false; } finally { busy = false; if (here()) render(); }
  }
  function input(el) {
    const id = el?.id || '', d = edit || form, m = /^fd-view-(\d+)$/.exec(id), a = /^fd-add-(\d+)$/.exec(id);
    if (m) said[m[1]] = el.value;
    else if (a) said['add' + a[1]] = el.value;
    else if (d && ['fd-name', 'fd-aim', 'fd-time'].includes(id)) d[id.slice(3)] = el.value;
  }
  async function click(btn) {
    const { value, id } = btn.dataset, n = Number(id), f = (rows || []).find((x) => x.id === n), d = edit || form;
    if (value === 'new') { form = blank(); edit = null; render(); return document.querySelector('#fd-name')?.focus?.(); }
    if (value === 'form-close') { form = null; bad = ''; return render(); }
    if (value === 'day') { const next = d.days.includes(n) ? d.days.filter((x) => x !== n) : [...d.days, n].sort(); if (next.length) d.days = next; return render(); }
    if (value === 'start') {
      if (!form.name.trim()) { bad = '분야 이름을 적어 주세요.'; render(); return document.querySelector('#fd-name')?.focus?.(); }
      const { name, aim, days, time } = form;
      request ||= 'field-' + crypto.randomUUID();
      if (await send({ action: 'create', request_id: request, name: name.trim(), ...(aim.trim() ? { aim: aim.trim() } : {}), repeat: { days, time } }, '시작했습니다. 먼저 질문 지도를 그립니다.')) { form = null; request = null; if (here()) render(); }
      return;
    }
    if (value === 'edit') { edit = edit?.id === n ? null : { id: n, name: f.name, aim: f.aim || '', days: [...f.repeat.days], time: f.repeat.time }; form = null; return render(); }
    if (value === 'save') { const { name, aim, days, time } = edit; if (await send({ action: 'edit', id: n, name: name.trim(), aim: aim.trim(), repeat: { days, time } }, '바꿨습니다.')) { edit = null; if (here()) render(); } return; }
    if (value === 'ask-end' || value === 'keep') { sure = value === 'keep' ? 0 : n; return render(); }
    if (value === 'view-open') { seeing = n; render(); return document.querySelector('#fd-view-' + n)?.focus?.(); }
    if (value === 'view') { if (await send({ action: 'view', ask: n, text: said[n] ?? (rows || []).flatMap((x) => x.asks).find((x) => x.id === n)?.view ?? '' }, '다음 글에 넣습니다.')) { delete said[n]; seeing = 0; if (here()) render(); } return; }
    if (value === 'add') { const text = (said['add' + n] || '').trim(); if (text && (await send({ action: 'add', id: n, text }, '이 질문부터 팝니다.'))) { delete said['add' + n]; if (here()) render(); } return; }
    if (value === 'first' || value === 'drop') return void (await send({ action: value, ask: n }, value === 'first' ? '이 질문부터 팝니다.' : '뺐습니다.'));
    // 화면을 연 뒤에 끝난 업무는 목록에 아직 없으므로 먼저 받는다
    if (value === 'read' && !state.jobs?.some((j) => j.id === n) && typeof load === 'function') await load();
    if (value === 'read') return results.click({ dataset: { value: 'goto', id } });
    if (value === 'post') return results.click({ dataset: { value: 'next-post', id: 'note-' + id } });
    sure = 0;
    const words = { now: '질문 하나를 더 시작했습니다.', hold: '쉽니다. 하던 질문은 마저 끝냅니다.', resume: '이어서 합니다.', finish: '분야를 끝냈습니다.' }[value];
    if (words) await send({ action: value, id: n }, words);
  }
  // 다른 화면에서 분야 이름을 채워 연다(ui/ask.js). 예) field.open('빵 굽기')
  function open(name = '') {
    form = { ...blank(), name };
    edit = null;
    bad = '';
    history.replaceState(null, '', location.pathname + '#field');
    switchBoard('field');
  }
  function reset() { rows = null; posting = null; bad = ''; busy = false; form = null; sure = 0; edit = null; request = null; seeing = 0; said = {}; }
  return { page, enter, load: enter, click, input, open, reset };
})();
