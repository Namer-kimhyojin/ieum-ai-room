// 긴 일 화면(일감 → 긴 일, #course): 하루에 끝나지 않는 일을 회차로 이어 가는 모습과 손잡이. 맡기는 곳은 작업실의 한마디 창 하나다.
// 서버는 worker/course.js, 협업 방식은 shared/course-ways.js. 세 축(지식 쌓기 · SNS 게재 · 이어 가는 일)의 제안도 여기서 한다.
const courseAxis = { pile: '지식 쌓기', post: 'SNS 게재', report: '이어 가는 일' };
// 지금 협업실의 모습에서 세 축마다 하나씩 제안한다. 비서를 부르지 않고 화면이 고르므로 토큰을 쓰지 않는다.
// room = { jobs 업무 목록(새것부터), kept 지식 창고에 넣은 글 수, courses 이미 이어 가는 일 }
// 예) 지식 창고에 글 4건 → { end: 'post', text: '매주 월·목 지식 창고에 쌓은 글로 SNS 글을 8편 연재해 줘', why: '지식 창고의 글 4건을 …' }
function courseIdeas({ jobs = [], kept = 0, courses = [] } = {}) {
  const busy = new Set(courses.map((c) => c.axis)), clean = (t) => [...String(t || '').replace(/^\s*(?:지식 노트|지식|콘텐츠 초안|콘텐츠)\s*·\s*/, '').replace(/\s*·\s*\d+회차$/, '').replace(/[‘’'"]/g, '').trim()].slice(0, 30).join('');
  // 날짜나 요일이 박힌 일은 그날로 끝나는 일이라 이어 가자고 하지 않는다. 예) ‘토요일 강연 안내문 써 줘’
  const once = (t) => /[월화수목금토일]요일|\d+\s*월\s*\d+\s*일|\d+\.\s*\d+\.|오늘|내일|모레|초대장/.test(t);
  const study = jobs.find((j) => j.final && knowledgeJob(j)), last = jobs.find((j) => j.final && !knowledgeJob(j) && !/^(?:콘텐츠 초안|콘텐츠|지식)\s*·|회차$/.test(j.title) && !once(j.title));
  const field = study && clean(study.title), work = last && clean(last.title);
  return [
    { end: 'pile', text: '매주 ' + (field || '지원사업') + ' 새 소식을 조사해 쌓아 줘', why: field ? '최근에 쌓은 ‘' + field + '’에 새 소식을 덧붙입니다' : '한 분야를 정해 매주 조금씩 쌓으면 다음 일의 자료가 됩니다' },
    { end: 'post', text: kept ? '매주 월·목 지식 창고에 쌓은 글로 SNS 글을 8편 연재해 줘' : '매주 월·목 우리 일 이야기를 SNS에 8편 연재해 줘', why: kept ? '지식 창고의 글 ' + kept + '건을 꺼내 씁니다. 조사를 다시 하지 않아 토큰을 아낍니다' : '겹치지 않는 이야기를 차례로 풀어 갑니다' },
    { end: 'report', text: work ? '매주 ‘' + work + '’ 일을 이어서 한 걸음씩 진행해 줘' : '매주 월요일 지원사업 공고에서 바뀐 것을 살펴봐 줘', why: work ? '끝난 결과 위에 덧붙여 결과물을 키웁니다' : '비서 한 명이 바뀐 것만 짧게 알립니다' },
  ].map((x) => ({ ...x, way: courseWays[x.end][courseSuggest(x.text, x.end)], every: courseEvery(courseRepeat(x.text, x.end)), turns: courseTurns(x.text, courseRepeat(x.text, x.end)), on: busy.has(x.end) }));
}
// 지금 어떤가 한 줄. 예) 3회차를 하고 있습니다 · 다음 회차는 1월 18일 (월) 09:00
const courseWhen = (t) => new Date(t * 1000).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function courseSay(c) {
  if (c.status === 'done') return c.done + '회를 마쳤습니다';
  if (c.now) return c.now.n + '회차' + (c.now.state === 'review' ? '의 글이 내 승인을 기다립니다' : c.now.state === 'booked' ? '의 글이 올라갈 차례를 기다립니다' : '를 하고 있습니다');
  if (c.status === 'hold') return '쉬고 있습니다';
  return c.next_at ? c.n + 1 + '회차를 ' + courseWhen(c.next_at) + (c.axis === 'post' ? '에 올립니다' : '에 시작합니다') : '다음 회차를 기다립니다';
}
// 작업실에 놓는 짧은 줄(state.courses). 이어 가는 일이 없으면 그리지 않는다
function courseStrip() {
  const list = state?.courses || [];
  if (!list.length) return '';
  const row = (c) => `<li><a href="#course"><span class="co-axis co-${c.axis}">${courseAxis[c.axis]}</span><b>${h(c.title)}</b><small>${c.status === 'hold' ? '쉬는 중' : c.n ? c.n + '회차 하는 중' : c.next_at ? courseWhen(c.next_at) : ''}</small>${courseDots(c.done, c.turns, !!c.n)}</a></li>`;
  return `<section class="co-strip" aria-label="이어 가는 일"><h2>이어 가는 일 <small>${list.length}</small></h2><ul>${list.slice(0, 3).map(row).join('')}</ul></section>`;
}
// 회차를 점으로. 24회가 넘으면 숫자만 적는다
const courseDots = (done, turns, now) => `<span class="co-run"><span class="co-dots" aria-hidden="true">${turns <= 24 ? Array.from({ length: turns }, (_, i) => `<i${i < done ? ' class="is-done"' : i === done && now ? ' class="is-now"' : ''}></i>`).join('') : ''}</span><small>${done}/${turns}회</small></span>`;
// 지금 할 일: 쉬면서 나를 기다리거나 시작하지 못한 긴 일
function courseHint() {
  const bad = (state?.courses || []).filter((c) => c.problem);
  return bad.length ? todoRow('긴 일이 멈춰 있습니다', h(bad[0].title) + ' · ' + h(bad[0].problem), '<a class="todo-go" href="#course">긴 일 보기</a>') : '';
}
const course = (() => {
  let rows = null, daily = null, bad = '', busy = false, sure = 0, edit = null, tell = {}, telling = 0;
  const here = () => mode === 'course';
  const op = (label, value, id = '', cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="course-op" data-value="${value}" data-id="${id}"${busy ? ' disabled' : ''}${more}>${label}</button>`;
  const chip = (label, value, id, on) => op(label, value, id, 'ask-chip', ` aria-pressed="${on}"`);
  const take = (v) => { if (v?.courses) { rows = v.courses; if ('daily' in v) daily = v.daily; } };
  async function load() {
    try { take(await api('course', { action: 'overview' })); bad = ''; } catch (e) { bad = e.message; }
    if (here()) render();
  }
  // 아직 이어 가지 않는 축만 펼쳐 권하고, 이미 하고 있는 축의 제안은 접어 둔다
  function ideas() {
    const list = courseIdeas({ jobs: [...state.jobs].sort((a, b) => b.id - a.id), kept: state.shelf?.kept?.length || 0, courses: (rows || []).filter((c) => c.status !== 'done') });
    const item = (x) => `<li><p><span class="co-axis co-${x.end}">${courseAxis[x.end]}</span>${x.on ? '<small>이미 이어 가는 일이 있습니다</small>' : ''}</p><h3>${h(x.text)}</h3><p class="co-why"><b>${x.way.name}</b><span>${h(x.why)}</span></p><p class="co-fact">${x.every} · ${x.turns}회 · 회차마다 비서 ${x.way.cost}명쯤</p>${op('이대로 짜 보기', 'idea', list.indexOf(x))}</li>`, fresh = list.filter((x) => !x.on), rest = list.filter((x) => x.on);
    return `<section class="co-ideas" aria-label="이렇게 이어 가면 어때요">${fresh.length ? `<h2>이렇게 이어 가면 어때요</h2><ul>${fresh.map(item).join('')}</ul>` : ''}` +
      (rest.length ? `<details class="co-more"><summary>다른 제안 ${rest.length}건</summary><ul>${rest.map(item).join('')}</ul></details>` : '') + `</section>`;
  }
  const editor = (c) => `<div class="co-edit" role="group" aria-label="바꾸기"><div class="ask-line"><span>요일</span>${[1, 2, 3, 4, 5, 6, 0].map((d) => chip(courseDays[d], 'day', d, edit.days.includes(d))).join('')}</div>` +
    `<label>시각 <input id="co-time" type="time" value="${edit.time}"></label><label>모두 <input id="co-turns" type="number" min="2" max="60" value="${edit.turns}"> 회</label>` +
    `<label class="co-wide">목표<textarea id="co-aim" rows="3" maxlength="2000">${h(edit.aim)}</textarea></label><div class="co-acts">${op('그만두기', 'edit', c.id, 'flat')}${op('저장', 'save', c.id, 'primary')}</div></div>`;
  const log = (c) => (c.log.length ? `<details class="co-log"><summary>지난 회차 ${c.log.length}건</summary><ol>${c.log.map((x) => `<li${x.ok ? '' : ' class="is-lost"'}><b>${x.n}회차</b><small>${x.at ? courseWhen(x.at) : ''}</small><p>${h(x.brief || '')}</p>${x.job ? op('결과 보기', 'result', x.job, 'flat', ` aria-label="${x.n}회차 결과 보기"`) : ''}</li>`).join('')}</ol></details>` : '');
  function card(c) {
    const on = c.status !== 'done', see = c.now ? (c.axis === 'post' ? '<a class="inline-link" href="#content">콘텐츠에서 보기</a>' : c.now.job ? op('업무 열기', 'job', c.now.job, 'flat') : '') : '';
    return `<li class="co-card co-is-${c.status}"><div class="co-head"><p><span class="co-axis co-${c.axis}">${courseAxis[c.axis]}</span><small>${courseWays[c.axis][c.way].name} · ${courseEvery(c.repeat)}${c.review ? ' · 내 승인 뒤' : ''}</small></p>${courseDots(c.done, c.turns, !!c.now)}</div>` +
      `<h3>${h(c.title)}</h3><p class="co-now">${courseSay(c)} ${see}</p>` + (c.problem ? `<p class="of-warn" role="status">${h(c.problem)}</p>` : '') +
      (on && c.next ? `<p class="co-next"><b>다음 할 일</b>${h(c.next)}</p>` : '') +
      (on && (telling === c.id || (tell[c.id] ?? c.tell)) ? `<div class="co-tell"><input id="co-tell-${c.id}" type="text" maxlength="500" autocomplete="off" aria-label="다음 회차에 부탁할 것" placeholder="다음 회차에 부탁할 것이 있으면 적으세요" value="${h(tell[c.id] ?? c.tell ?? '')}">${op('부탁 넣기', 'tell', c.id)}</div>` : '') +
      (edit?.id === c.id ? editor(c) : on ? `<div class="co-acts">${sure === c.id ? `<span>여기서 끝낼까요? 쌓인 결과는 그대로 남습니다</span>${op('그대로 두기', 'keep', c.id, 'flat')}${op('끝내기', 'finish', c.id, 'primary')}`
        : `${c.now ? '' : op('지금 한 회차', 'now', c.id)}${tell[c.id] ?? c.tell ? '' : op('부탁하기', 'tell-open', c.id, 'light', ` aria-expanded="${telling === c.id}"`)}${c.status === 'hold' ? op('이어서 하기', 'resume', c.id, 'primary') : op('쉬기', 'hold', c.id, 'flat')}${op('바꾸기', 'edit', c.id, 'flat')}${op('여기서 끝내기', 'ask-end', c.id, 'flat')}`}</div>` : '') + log(c) + `</li>`;
  }
  function page() {
    const live = (rows || []).filter((c) => c.status !== 'done'), past = (rows || []).filter((c) => c.status === 'done');
    return `<div class="co-page" id="course">` + pageHead('긴 일', '하루에 끝나지 않는 일을 회차로 나눠, 끝날 때까지 이어 갑니다', op('긴 일 맡기기', 'new', '', 'primary')) +
      (bad ? `<p class="ask-bad" role="alert">${h(bad)}</p>` : '') +
      (daily ? `<p class="co-daily"><span class="co-axis co-post">SNS 게재</span>정기 발행이 ${courseEvery(daily)}에 따로 돌고 있습니다 <a class="inline-link" href="#content-rule">설정 보기</a></p>` : '') +
      (rows === null ? '<p class="of-none">읽는 중입니다</p>' : live.length ? `<ul class="co-list">${live.map(card).join('')}</ul>` : '<p class="of-none">이어 가는 일이 없습니다. 아래에서 하나를 골라 시작해 보세요</p>') +
      ideas() + (past.length ? `<details class="co-past"><summary>끝난 긴 일 ${past.length}건</summary><ul class="co-list">${past.map(card).join('')}</ul></details>` : '') + `</div>`;
  }
  const toAsk = (words, set) => ask.open(words, set);
  async function send(body, said) {
    busy = true;
    render();
    try { take(await api('course', body)); bad = ''; if (said) toast(said); return true; } catch (e) { bad = e.message; return false; } finally { busy = false; if (here()) render(); }
  }
  function input(el) {
    const m = /^co-tell-(\d+)$/.exec(el?.id || '');
    if (m) tell[m[1]] = el.value;
    else if (edit && el?.id === 'co-time') edit.time = el.value;
    else if (edit && el?.id === 'co-turns') edit.turns = Number(el.value);
    else if (edit && el?.id === 'co-aim') edit.aim = el.value;
  }
  async function click(btn) {
    const { value, id } = btn.dataset, n = Number(id), c = (rows || []).find((x) => x.id === n);
    if (value === 'new') return toAsk();
    if (value === 'idea') { const x = courseIdeas({ jobs: [...state.jobs].sort((a, b) => b.id - a.id), kept: state.shelf?.kept?.length || 0 })[n]; return toAsk(x.text, { end: x.end, long: true }); }
    if (value === 'job') { pick = n; mobileDetail = true; history.replaceState(null, '', location.pathname + '#jobs'); return switchBoard('jobs'); }
    // 지난 회차의 결과: 결과물 화면에서 그 글을 연다(ui/results.js)
    if (value === 'result') return results.click({ dataset: { value: 'goto', id } });
    if (value === 'day') { const d = n, next = edit.days.includes(d) ? edit.days.filter((x) => x !== d) : [...edit.days, d].sort(); if (next.length) edit.days = next; return render(); }
    if (value === 'edit') { edit = edit?.id === n ? null : { id: n, days: [...c.repeat.days], time: c.repeat.time, turns: c.turns, aim: c.aim }; return render(); }
    if (value === 'tell-open') { telling = telling === n ? 0 : n; render(); return document.querySelector('#co-tell-' + n)?.focus?.(); }
    if (value === 'ask-end' || value === 'keep') { sure = value === 'keep' ? 0 : n; return render(); }
    if (value === 'save') { const { days, time, turns, aim } = edit; if (await send({ action: 'edit', id: n, repeat: { days, time }, turns, aim }, '바꿨습니다.')) { edit = null; if (here()) render(); } return; }
    if (value === 'tell') { if (await send({ action: 'tell', id: n, text: tell[n] ?? c.tell ?? '' }, '다음 회차에 전합니다.')) { delete tell[n]; telling = 0; if (here()) render(); } return; }
    sure = 0;
    const said = { now: '한 회차를 시작했습니다.', hold: '쉽니다. 하던 회차는 마저 끝냅니다.', resume: '이어서 합니다.', finish: '긴 일을 끝냈습니다.' }[value];
    if (said) { await send({ action: value, id: n }, said); }
  }
  function reset() { rows = null; daily = null; bad = ''; busy = false; sure = 0; edit = null; tell = {}; telling = 0; }
  return { page, enter: load, load, click, input, reset };
})();
