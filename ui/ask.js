// 한마디 창: 작업실 맨 위에서 한 줄로 적으면 일 종류를 가려 계획을 보이고, ‘시작’을 누르면 그 종류의 길로 맡긴다.
// 종류 — job 업무(업무함) · talk 의논(AI 토론방) · doc 문서(차례대로 하고 결과 문서로 받기) · content 콘텐츠(콘텐츠 화면)
// 예) ‘3월 운영 보고서 만들어 줘’ → 문서 · 닷츠 자료 확인 → 듀엣 초안 쓰기 → 뮤즈 글 다듬기 → 피클 문서로 묶어 보고
const askKinds = { job: '업무', talk: '의논', doc: '문서', content: '콘텐츠' };
// 의논이 먼저다. 예) ‘인스타 글을 어떻게 쓸지 의논해 줘’ → talk
function askKind(text) {
  const t = String(text || '');
  if (/의논|토론|상의|논의|회의(?:하|해|를\s*(?:하|해|열))|의견을?\s*(?:모아|들어|나눠)/.test(t)) return 'talk';
  if (/보고서|계획서|기획서|제안서|문서(?:로|를|\s*(?:만들|작성|정리))/.test(t)) return 'doc';
  if (/인스타|쓰레드|스레드|페이스북|SNS|카드\s?뉴스|게시물|게시글|포스팅|홍보\s*글|올릴\s*글/i.test(t)) return 'content';
  return 'job';
}
// 문서를 만드는 차례와 비서마다 할 일
const askDocOrder = ['gemini', 'dots', 'duet', 'grok', 'muse'];
const askDocDoes = { gemini: '자료 찾기', dots: '자료 확인', duet: '초안 쓰기', grok: '빠진 것 찾기', muse: '글 다듬기' };
const askDocTask = {
  gemini: '이 문서에 쓸 자료를 찾아 출처와 함께 정리해 주세요.',
  dots: '원문과 자료의 사실과 숫자를 확인하고 틀린 곳을 알려 주세요.',
  duet: '앞 단계 결과를 바탕으로 문서의 차례를 잡고 초안을 써 주세요.',
  grok: '초안에서 빠진 것과 다르게 볼 점을 찾아 주세요.',
  muse: '초안을 읽기 쉽게 다듬어 주세요.',
};
// 계획 짜기. room = { main 메인 비서, on 켜 둔 비서, here 작업실에 들어와 있는 비서, suggest(글) 글에 맞는 비서 }
// pick은 사용자가 계획 카드에서 바꾼 것 { kind, who, post }
function askPlan(raw, room, pick = {}) {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if ([...text].length < 2) throw Error('무엇을 맡길지 한 줄로 적어 주세요.');
  const on = workers.filter((k) => (room.on || []).includes(k));
  if (!on.length) throw Error('켜 둔 비서가 없습니다. 쉬는 비서를 먼저 깨워 주세요.');
  const kind = Object.hasOwn(askKinds, pick.kind) ? pick.kind : askKind(text), main = room.main || 'pickle';
  const chosen = Array.isArray(pick.who) ? on.filter((k) => pick.who.includes(k)) : null;
  const plan = { kind, text, title: [...text].slice(0, kind === 'talk' ? 120 : 160).join(''), who: [], pickable: kind === 'content' ? [] : on, lead: false, post: false, cards: 0, note: '' };
  if (kind === 'job') {
    plan.who = chosen || (room.suggest ? room.suggest(text) : []).filter((k) => on.includes(k));
    plan.who = on.filter((k) => plan.who.includes(k));
    plan.lead = !plan.who.length;
    plan.steps = plan.lead
      ? [{ k: main, does: '알맞은 비서 고르기' }, { k: null, does: '맡은 일 하기' }, { k: main, does: '모아서 보고' }]
      : [...plan.who.map((k) => ({ k, does: '맡은 일 하기' })), { k: main, does: '모아서 보고' }];
    plan.note = plan.lead ? '비서를 고르지 않으면 ' + names[main] + askJosa(names[main], '이', '가') + ' 알맞은 비서에게 나눠 맡깁니다' : '';
  } else if (kind === 'talk') {
    const here = on.filter((k) => (room.here || []).includes(k));
    plan.who = chosen || (here.length ? here : on);
    if (!plan.who.length) throw Error('함께 의논할 비서를 한 명 이상 고르세요.');
    plan.steps = [...plan.who.map((k) => ({ k, does: '의견 내기' })), { k: main, does: '정리해 알리기' }];
    plan.note = '모두 같은 자격으로 두 번씩 의견을 주고받습니다';
  } else if (kind === 'doc') {
    const base = ['dots', 'duet', 'muse'].filter((k) => on.includes(k)), want = chosen || (base.length ? base : on.slice(0, 1));
    plan.who = askDocOrder.filter((k) => want.includes(k));
    if (!plan.who.length) throw Error('문서를 만들 비서를 한 명 이상 고르세요.');
    plan.steps = [...plan.who.map((k) => ({ k, does: askDocDoes[k] })), { k: main, does: '문서로 묶어 보고' }];
    plan.note = plan.who.length > 1 ? '차례대로 합니다. 한 단계에 2시간까지 기다립니다' : '';
  } else {
    plan.post = typeof pick.post === 'boolean' ? pick.post : /올려|올리[고는자]|게시해|게시까지|게시하|포스팅해|발행/.test(text);
    plan.cards = /카드\s?뉴스/.test(text) ? 5 : 0;
    plan.steps = [{ k: main, does: '기획' }, { k: null, does: '작성' }, { k: null, does: '검수' }, { k: null, does: plan.post ? '수정하고 게시' : '수정' }];
    plan.note = plan.post ? '검수를 통과하면 콘텐츠 화면에 정해 둔 대로 올라갑니다' : '초안만 만듭니다. 저절로 올라가지 않습니다';
  }
  return plan;
}
// 받침에 맞춘 조사만. 예) askJosa('듀엣', '이', '가') → 이
const askJosa = (word, a, b) => ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? a : b);
// 서버에 보낼 것. 종류마다 지금 있는 길을 그대로 쓴다. 예) 의논 → { path: 'debate', body: { action: 'create', … } }
function askSend(plan, request) {
  const { kind, title, text, who } = plan;
  if (kind === 'talk') return { path: 'debate', body: { ...officeTalk({ title, goal: text === title ? '' : text, roles: who, rounds: 2 }), request_id: request } };
  if (kind === 'content') return { path: 'content', body: { action: 'start', request_id: request, topic: [...text].slice(0, 500).join(''), ...(plan.post ? {} : { draft: true }), ...(plan.cards ? { cards: plan.cards } : {}) } };
  if (kind === 'job' && plan.lead) return { path: 'pickleplan', body: { action: 'create', request_id: request, title, source: text, roles: plan.pickable, roles_locked: false, dispatch: true } };
  if (kind === 'job') return { path: 'jobs', body: { title, source: text, roles: who, request_id: request, dispatch: true } };
  const many = who.length > 1;
  return { path: 'jobs', body: { title, source: text, roles: who, request_id: request,
    ...(many ? { workflow: 'sequential', order: who, delay_minutes: 120 } : { dispatch: true }),
    tasks: Object.fromEntries(who.map((k) => [k, askDocTask[k]])), report: { role: 'agent', format: 'docx' } } };
}
// 맡긴 뒤 알림. 예) 업무 → ‘맡겼습니다. 닷츠가 일을 시작합니다.’
function askDone(plan) {
  const list = plan.who.map((k) => names[k]).join('·'), main = names[plan.steps[plan.steps.length - 1].k] || '피클';
  if (plan.kind === 'talk') return '의논을 열었습니다. ' + list + askJosa(list, '이', '가') + ' 차례가 오면 의견을 냅니다.';
  if (plan.kind === 'content') return '맡겼습니다. ' + (plan.post ? '글이 준비되면 콘텐츠 화면에서 볼 수 있습니다.' : '다 되면 콘텐츠 화면의 초안에 남습니다.');
  if (plan.kind === 'doc') return '맡겼습니다. ' + names[plan.who[0]] + '부터 차례로 하고, 다 되면 문서로 받습니다.';
  return plan.lead ? '맡겼습니다. ' + main + askJosa(main, '이', '가') + ' 알맞은 비서에게 나눠 맡깁니다.' : '맡겼습니다. ' + list + askJosa(list, '이', '가') + ' 일을 시작합니다.';
}
const ask = (() => {
  let text = '', plan = null, pick = {}, bad = '', busy = false, request = null;
  const samples = ['토요일 강연 안내문 써 줘', '봄 행사 날짜를 의논해 줘', '3월 운영 보고서 만들어 줘', '봄 축제 홍보 글 써 줘'];
  const op = (label, value, id = '', cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="ask-op" data-value="${value}"${id === '' ? '' : ` data-id="${id}"`}${more}>${label}</button>`;
  const chip = (label, value, id, on) => op(label, value, id, 'ask-chip', ` aria-pressed="${on}"`);
  // 지금 방의 모습: 메인, 켜 둔 비서, 들어와 있는 비서
  function room() {
    const off = state?.role_off || [], rows = typeof office !== 'undefined' ? office.rows() : [];
    // 맡길 수 있는 비서: 켜 두었고 한 번이라도 들어온 비서. 문 밖에 있는(연결한 적 없는) 비서에게 맡기면 일이 멈춘다
    const out = rows.filter((r) => r.place === 'door').map((r) => r.k);
    const awake = workers.filter((k) => !off.includes(k)), able = awake.filter((k) => !out.includes(k));
    return { main: typeof mainRole === 'function' ? mainRole() : 'pickle', on: able.length ? able : awake,
      here: rows.filter((r) => ['bench', 'meet'].includes(r.place) && r.mood !== 'lost').map((r) => r.k),
      suggest: (t) => (typeof suggestRoles === 'function' ? suggestRoles(t, t) : []) };
  }
  function draft() {
    try {
      plan = askPlan(text, room(), pick);
      bad = '';
    } catch (e) {
      // 종류를 바꿔 비서가 맞지 않게 됐으면 고른 비서를 풀고 다시 짠다
      if (pick.who) { delete pick.who; return draft(); }
      plan = null;
      bad = e.message;
    }
  }
  const step = (s) => `<li>${s.k ? avatar(s.k) : '<span class="ask-any" aria-hidden="true"></span>'}<b>${s.k ? names[s.k] : '알맞은 비서'}</b><small>${s.does}</small></li>`;
  function card() {
    if (!plan) return '';
    const who = plan.pickable.length
      ? `<div class="ask-line" role="group" aria-label="함께할 비서"><span>함께할 비서</span>${plan.pickable.map((k) => chip(names[k], 'who', k, plan.who.includes(k))).join('')}</div>` : '';
    const post = plan.kind === 'content'
      ? `<div class="ask-line" role="group" aria-label="어디까지 할까요"><span>어디까지</span>${chip('초안만', 'post', 'no', !plan.post)}${chip('게시까지', 'post', 'yes', plan.post)}</div>` : '';
    return `<div class="ask-plan" role="group" aria-label="이렇게 진행합니다"><h2>이렇게 진행합니다</h2>` +
      `<div class="ask-line" role="group" aria-label="일 종류"><span>일 종류</span>${Object.entries(askKinds).map(([k, name]) => chip(name, 'kind', k, plan.kind === k)).join('')}</div>` +
      `<ol class="ask-steps" aria-label="차례">${plan.steps.map(step).join('')}</ol>${who}${post}` +
      (plan.note ? `<p class="ask-note">${plan.note}</p>` : '') +
      `<div class="ask-acts">${op('그만두기', 'drop')}${op(busy ? '맡기는 중' : '시작', 'start', '', 'primary', busy ? ' disabled' : '')}</div></div>`;
  }
  function box() {
    return `<section class="ask" aria-label="한마디로 맡기기"><form id="ask"><label for="ask-text">무엇을 맡길까요</label>` +
      `<div class="ask-row"><input id="ask-text" name="text" type="text" maxlength="500" autocomplete="off" value="${h(text)}" placeholder="예: 토요일 강연 안내문 써 줘">` +
      `<button class="primary">${plan ? '다시 짜기' : '맡기기'}</button></div></form>` +
      `<p class="ask-bad" role="alert">${h(bad)}</p>` +
      (plan ? card() : `<p class="ask-eg"><span>이렇게 적어 보세요</span>${samples.map((s, i) => op(s, 'sample', i, 'ask-chip')).join('')}</p>`) + `</section>`;
  }
  // 다시 그려도 적던 자리와 커서를 지킨다
  function keep() {
    const el = document.activeElement;
    if (el?.id !== 'ask-text') return null;
    const at = [el.selectionStart, el.selectionEnd];
    return () => {
      const now = document.querySelector('#ask-text');
      if (!now?.focus) return;
      now.focus({ preventScroll: true });
      try { now.setSelectionRange(at[0], at[1]); } catch {}
    };
  }
  const input = (el) => { if (el?.id === 'ask-text') text = el.value; };
  function make(form) {
    text = String(new FormData(form).get('text') || '');
    pick = {};
    request = null;
    draft();
    render();
  }
  async function start() {
    if (!plan || busy) return;
    busy = true;
    render();
    try {
      request ??= crypto.randomUUID?.() || String(Date.now());
      const sent = askSend(plan, request), out = await api(sent.path, sent.body);
      if (!out) return;
      toast(askDone(plan));
      text = '';
      plan = null;
      pick = {};
      request = null;
      busy = false;
      await load();
    } catch (e) {
      bad = e.message;
    } finally {
      if (busy) { busy = false; render(); }
    }
  }
  async function click(btn) {
    const { value, id } = btn.dataset;
    if (value === 'start') return start();
    if (value === 'drop') { plan = null; pick = {}; bad = ''; request = null; }
    else if (value === 'sample') { text = samples[Number(id)] || ''; pick = {}; request = null; draft(); }
    else if (plan) {
      if (value === 'kind') pick = { kind: id };
      else if (value === 'post') pick.post = id === 'yes';
      else if (value === 'who') pick.who = plan.who.includes(id) ? plan.who.filter((k) => k !== id) : [...plan.who, id];
      request = null;
      const before = plan;
      draft();
      // 한 명도 남지 않게는 못 뺀다(업무는 메인이 고르게 된다)
      if (!plan) { plan = before; pick.who = before.who; }
    }
    render();
  }
  function reset() { text = ''; plan = null; pick = {}; bad = ''; busy = false; request = null; }
  return { box, keep, input, make, click, reset };
})();
