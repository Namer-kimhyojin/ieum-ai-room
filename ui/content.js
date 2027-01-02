// 콘텐츠: 이음이 나눠 맡기고 → 비서가 주제와 사실, 글과 그림을 만들면 → 내가 승인한 글(승인 없이 올리기면 준비가 끝난 글)을 이음이 게시한다.
// 화면 셋  #content 올릴 글 · #content-rule 자동 설정 · #content-accounts 계정 연결
// 단추는 data-ct 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다(ui/care.js와 같은 방식).
let contentView = null, contentTimer, contentPhotos = null, contentFocus = '', contentLetters = null;
let contentRuleDraft = null; // 저장하지 않은 자동 설정
let contentSaves = 0; // 이 화면에서 글을 저장한 횟수
let contentOld = false; // 저장이나 사진 올리기 뒤 새로 읽지 못해, 보이는 글이 서버와 다를 수 있다
const contentDrafts = new Map(); // 글 번호 → 저장하기 전에 고친 내용
const contentTurns = new Map(); // 글 번호 → 그 글에 하고 있는 일
const contentSending = new Map(); // 글 번호 → 올리고 있는 사진. 예) '1/3'
const contentLocks = new Map(); // 글 번호 → 잠근 까닭(approve 승인, revise-send 고칠 점 보내기)
const contentSeen = new Map(); // 업무 번호 → 피클 전용 화면에서 읽은 글
const contentNew = { topic: '', at: '', channels: null, request: null, goal: 'post', shape: 'one', cards: '5' };
const contentShort = { instagram: '인스타그램', threads: '쓰레드', facebook: '페이스북', x: 'X' };
const contentWeek = ['일', '월', '화', '수', '목', '금', '토'];
const contentNow = () => contentView?.now ?? now();
const contentButton = (label, what, kind = 'light', attrs = '') => `<button type="button" class="${kind}" data-ct="${what}" ${attrs}>${label}</button>`;

function contentSection() {
  return { '#content-accounts': 'accounts', '#content-rule': 'rule' }[location.hash] || 'posts';
}
// <input type="datetime-local">은 보는 사람의 시간대로 적는다.
const contentLocal = (t) => {
  const d = new Date(t * 1000);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const contentStamp = (value) => (value ? Math.floor(new Date(value).getTime() / 1000) : null);
const contentDay = (t, timeZone) => new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(t * 1000));
// 서버(worker/content.js contentCount)와 같은 셈: 쓰레드는 그림 글자를 바이트로 센다.
// X는 한글과 이모지를 2자, 주소를 23자로 센다.
const contentWeigh = (text) => [...new Intl.Segmenter('ko', { granularity: 'grapheme' }).segment(text.normalize('NFC').replace(/https?:\/\/\S+/gi, 'x'.repeat(23)))].reduce((n, { segment }) =>
  n + (/\p{Extended_Pictographic}/u.test(segment) ? 2 : [...segment].reduce((m, c) => { const p = c.codePointAt(0); return m + (p <= 4351 || (p >= 8192 && p <= 8205) || (p >= 8208 && p <= 8223) || (p >= 8242 && p <= 8247) ? 1 : 2); }, 0)), 0);
const contentLength = (channel, text) => channel === 'x' ? contentWeigh(text) : channel === 'threads'
  ? [...text].reduce((n, c) => n + (/\p{Extended_Pictographic}/u.test(c) ? new TextEncoder().encode(c).length : 1), 0) : [...text].length;

// ── 고치는 중인 글 ───────────────────────────────────────────
function contentDraft(p) {
  const old = contentDrafts.get(p.id);
  if (old?.version === p.version) return old;
  // 고치는 사이 다른 곳(비서, 다른 기기, 늦게 온 사진)에서 바뀌었으면 쓰던 글을 두고 알려 준다.
  if (old?.dirty) return Object.assign(old, { version: p.version, moved: true, moves: old.moves + 1 });
  const d = {
    version: p.version,
    texts: { ...p.texts },
    split: contentChannelsOf(p.texts).length > 0,
    channels: [...p.channels],
    ai: p.ai_label,
    alts: Object.fromEntries(p.images.map((x) => [x.id, x.alt || ''])),
    // 정해 둔 시각이 이미 지났으면 비워 둔다. 단추에 '승인하고 지금 올리기'라고 보인다.
    at: old?.timed ? old.at : p.publish_at && p.publish_at > contentNow() + 60 ? contentLocal(p.publish_at) : '',
    timed: !!old?.timed,
    feedback: old?.feedback ?? '', // 비서에게 보낼 고칠 점
    look: old?.look ?? p.channels[0], // 휴대폰 모습으로 보고 있는 곳
    asking: !!old?.asking,
    redo: old?.redo ?? 0, // 다시 그려 달라고 할 사진 번호
    redoText: old?.redoText ?? '',
    dirty: false,
    moved: false,
    moves: 0, // 고치는 동안 다른 곳에서 바뀐 횟수
  };
  contentDrafts.set(p.id, d);
  return d;
}
const contentChannelsOf = (texts) => Object.keys(contentShort).filter((c) => texts[c] !== undefined);
const contentTextFor = (d, c) => String((d.split ? d.texts[c] : undefined) ?? d.texts.all ?? '');
const contentTexts = (d) => d.split ? Object.fromEntries(d.channels.map((c) => [c, contentTextFor(d, c)])) : { all: d.texts.all ?? '' };
const contentTitle = (title) => h(title.replace(/^콘텐츠 · /, ''));
const contentPost = (id) => contentView?.posts.find((p) => p.id === id);
const contentNamesOf = (list) => list.map((c) => contentShort[c]).join('·');
const contentAlt = (d, x) => d.alts[x.id] ?? x.alt ?? '';
// 서버에 저장되면 화면이 들고 있는 글의 버전도 함께 올린다. 그래야 그사이 더 쓴 글이 남는다.
function contentSaved(id, d, version) {
  contentSaves++;
  d.version = version;
  const p = contentPost(id);
  if (p) p.version = version;
}
// 한 글에 하는 일은 누른 순서대로 하나씩 한다. 예) 저장이 끝나기 전에 승인해도 저장한 글이 올라간다.
// strict: 앞의 일이 실패하면 하지 않는다. 예) 사진 빼기가 실패했는데 승인하면 뺀 사진이 올라간다.
function contentTurn(id, work, strict = false) {
  const turn = (contentTurns.get(id) ?? Promise.resolve()).then(work, (e) => {
    if (strict) throw Error('앞에서 누른 일이 실패해 멈췄습니다. 글을 확인하고 다시 누르세요. (' + e.message + ')');
    return work();
  });
  contentTurns.set(id, turn);
  const done = () => { if (contentTurns.get(id) === turn) contentTurns.delete(id); };
  turn.then(done, done);
  return turn;
}

// ── 올릴 글 ──────────────────────────────────────────────────
// 덩어리 하나: 제목과 건수, 한 줄 설명, 내용
const contentGroup = (title, cards, note = '', cls = '', show = cards.length) => cards.length
  ? `<section class="ct-group ${cls}"><h2 class="section-title">${title} <small>${cards.length}건</small></h2>${note ? `<p class="ct-lead">${note}</p>` : ''}${cards.slice(0, show).join('')}${cards.length > show
    ? `<details class="fold ct-old" data-fold="old"><summary>지난 글 ${cards.length - show}건 더 보기</summary>${cards.slice(show).join('')}</details>` : ''}</section>` : '';
function contentTodo(v) {
  const who = v.missing.length ? v.missing.map((k) => names[k]).join('·') : '비서';
  const steps = [
    ['올릴 계정 연결하기', '인스타그램·쓰레드·페이스북·X 중 한 곳이면 됩니다', v.accounts.some((a) => a.connected), '#content-accounts', '연결하기'],
    ['소개 적기', '어떤 가게인지, 어떤 말투로 쓸지 비서들에게 알려 줍니다', !!v.rule, '#content-rule', '적기'],
    [who + ' 연결하기', '비서 한 명이면 시작합니다. 둘이면 서로 글을 봐 줍니다', !v.missing.length, '#connect-' + (v.missing[0] || 'muse'), '연결하기'],
  ];
  const left = steps.filter((s) => !s[2]).length, first = steps.findIndex((s) => !s[2]);
  if (!left) return '';
  return `<section class="pane ct-todo"><h2>시작 준비 <small>${left}가지 남음</small></h2><ol>${steps.map(([label, why, ok, to, act], i) =>
    `<li class="${ok ? 'is-done' : ''}">${ok ? icon('check') : `<i>${i + 1}</i>`}<span><b>${label}</b><small>${why}</small></span>${ok ? '<small>끝남</small>' : `<a class="${i === first ? 'ct-open' : 'inline-link'}" href="${to}">${act}</a>`}</li>`).join('')}</ol></section>`;
}
// 아직 만든 글이 없을 때만: 누가 어떤 차례로 하는지. 가운데 비서는 이음이 연결 상태를 보고 정하므로 예라고 적는다.
const contentHow = (v) => (v.posts.length || v.contents.length ? '' : `<section class="ct-group"><h2 class="section-title">이렇게 만들어집니다</h2>${threadLine([
  { role: 'owner', title: '나', note: '주제 적기' }, { role: 'gemini', title: names.gemini, note: '예: 주제와 사실' }, { role: 'dots', title: names.dots, note: '예: 글과 그림' },
  ...(v.rule?.mode === 'auto' ? [] : [{ role: 'owner', title: '나', note: '보고 승인하기' }]), { role: 'muse', title: names.muse, note: '올리기' }], '콘텐츠를 만드는 차례')}</section>`);
const contentPicks = (list, chosen, name) => `<div class="ct-picks" role="group" aria-label="올릴 곳">${list.map((a) =>
  `<label class="ct-pick"><input type="checkbox" name="${name}" value="${a.channel}" ${chosen.includes(a.channel) ? 'checked' : ''}><span>${contentShort[a.channel]}</span></label>`).join('')}</div>`;
const contentChoose = (name, label, items, now) => `<div class="ct-picks" role="radiogroup" aria-label="${label}">${items.map(([value, text]) =>
  `<label class="ct-pick"><input type="radio" name="${name}" value="${value}" ${value === now ? 'checked' : ''}><span>${text}</span></label>`).join('')}</div>`;
// 긴 까닭은 앞부분만 보이고 나머지는 접는다. 검수의 지적이 통째로 올 수 있다. 예) ‘저절로 올리지 않았습니다. 검수에서 …’ [모두 보기]
function contentBrief(text, key) {
  const all = [...String(text)];
  if (all.length <= 120) return `<p class="ct-warn">${h(text)}</p>`;
  const cut = all.slice(0, 110).join(''), at = cut.lastIndexOf(' ');
  return `<div class="ct-warn"><p>${h(at > 60 ? cut.slice(0, at) : cut)}…</p><details class="ct-rest" data-fold="${key}"><summary>모두 보기</summary><p>${h(text)}</p></details></div>`;
}
const contentOwn = (v) => (v.accounts.some((a) => a.connected) ? contentButton('비서 없이 직접 쓰기', 'write', 'flat') : '');
function contentAsk(v) {
  if (!v.rule || v.missing.length) return contentOwn(v) && `<p class="ct-own">올릴 글이 이미 있나요? ${contentOwn(v)}</p>`;
  const chosen = contentNew.channels ?? v.rule.channels, auto = v.rule.mode === 'auto', draft = contentNew.goal === 'draft', cards = contentNew.shape === 'cards';
  // 이미 만든 글이 있으면 그 글이 먼저다. 맡기는 칸은 접어 두되, 적던 것이 있으면 펼쳐 둔다
  const old = v.posts.length || v.contents.length, began = contentNew.topic || contentNew.at || contentNew.channels || draft || cards;
  const wrap = (form) => (old ? `<details class="fold pane ct-ask-fold" data-fold="ask" ${began ? 'open' : ''}><summary>콘텐츠 자세히 맡기기</summary>${form}</details>` : form);
  return wrap(`<form class="${old ? '' : 'pane '}ct-ask" data-ct-form="start">${old ? '' : '<h2>콘텐츠 자세히 맡기기</h2>'}
    ${auto ? `<p class="ct-warn ct-if-post" ${draft ? 'hidden' : ''}>승인 없이 올리기가 켜져 있습니다. 준비가 끝난 글은 정한 시각에 올라갑니다. <a class="inline-link" href="#content-rule">바꾸기</a></p>` : ''}
    <label class="ct-field"><span>무엇을 올릴까요 <small>비워 두면 비서들이 정합니다</small></span>
      <textarea name="topic" rows="2" maxlength="500" placeholder="예: 이번 주 새로 나온 소금빵">${h(contentNew.topic)}</textarea></label>
    <div class="ct-row"><div class="ct-field"><span>어디까지 할까요</span>${contentChoose('goal', '어디까지 할까요', [['post', '올리기까지'], ['draft', '초안만']], draft ? 'draft' : 'post')}
        <small class="ct-if-draft" ${draft ? '' : 'hidden'}>다 되면 ‘초안’에 남습니다. 저절로 올라가지 않습니다.</small></div>
      <div class="ct-field"><span>모양</span>${contentChoose('shape', '모양', [['one', '보통 글'], ['cards', '카드뉴스']], cards ? 'cards' : 'one')}
        <label class="ct-if-cards" ${cards ? '' : 'hidden'}>사진 1장에 소식 1건, 모두 <select name="cards" aria-label="소식 수">${contentOptions(Array.from({ length: 9 }, (_, i) => [String(i + 2), i + 2 + '건']), contentNew.cards)}</select></label></div></div>
    <div class="ct-row"><div class="ct-field"><span>올릴 곳</span>${contentPicks(v.accounts, chosen, 'channels')}</div>
      <label class="ct-field ct-if-post" ${draft ? 'hidden' : ''}><span>올릴 시각 <small>${auto ? '비워 두면 다 되는 대로 올립니다' : '비워 두면 승인할 때 정합니다'}</small></span><input type="datetime-local" name="at" value="${h(contentNew.at)}"></label></div>
    <div class="actions"><button class="${v.posts.some((p) => p.status === 'review' && !p.draft) ? 'light' : 'primary'}">비서들에게 맡기기</button>${contentOwn(v)}</div></form>`);
}
// 서버가 주는 차례 이름(worker/content.js contentSteps)을 쉬운 말로. [차례 이름, 하고 있을 때]
const contentStepSay = { 배정: ['나눠 맡기기', '일을 나누는 중'], '조사·기획': ['조사·기획', '조사·기획 하는 중'], '글 업로드': ['글 쓰기', '글 쓰는 중'], 확인: ['마지막 확인', '확인하는 중'],
  기획: ['기획', '기획하는 중'], '기획·글': ['기획·글 쓰기', '기획하고 글 쓰는 중'], 글: ['글 쓰기', '글 쓰는 중'], 수정: ['고치기', '글 고치는 중'], 검수: ['검수', '검수하는 중'],
  '주제와 사실': ['주제와 사실', '정하는 중'], '글과 그림': ['글과 그림', '만드는 중'], '주제·글·그림': ['주제와 글, 그림', '만드는 중'] };
// 콘텐츠의 단계(서버 worker/content-stages.js contentStageState). 글이 확정된 뒤 그림을 그리는 콘텐츠(draws)에만 그림 단계가 있고, 앞 버전에서 시작한 콘텐츠에는 줄이 없다.
const contentStages = { plan: '기획/구성', write: '작성/검수', fix: '피드백/수정', photo: '그림', post: '게재' };
const contentTrioStages = { plan: '주제와 사실', make: '글과 그림', post: '올리기' }; // 새 콘텐츠의 세 단계. 칸마다 맡은 비서를 적는다
function contentStageBar(c) {
  if (!c.stage) return '';
  if (c.trio) {
    const list = Object.keys(contentTrioStages), now = list.indexOf(c.stage);
    return `<ol class="ct-stages is-trio" aria-label="만드는 단계">${list.map((k, i) => `<li${i < now ? ' class="is-done"' : i === now ? ' class="is-now" aria-current="step"' : ''}><i aria-hidden="true">${i < now ? icon('check') : i + 1}</i><span>${contentTrioStages[k]}<small>${names[c.who?.[k]] ?? '이음'}</small></span></li>`).join('')}</ol>${contentTurnSay(c)}`;
  }
  const keys = Object.keys(contentStages).filter((k) => k !== 'photo' || c.draws), at = keys.indexOf(c.stage);
  return `<ol class="ct-stages" aria-label="만드는 단계">${keys.map((k, i) => `<li${i < at ? ' class="is-done"' : i === at ? ' class="is-now" aria-current="step"' : ''}><i aria-hidden="true">${i < at ? icon('check') : i + 1}</i><span>${contentStages[k]}${k === 'fix' && i < at && !c.fixed ? '<small>고칠 것 없었음</small>' : ''}</span></li>`).join('')}</ol>`;
}
// 기다리는 시각 한 줄. 예) '닷츠가 14:15까지 열지 않으면 듀엣에게 넘길 예정입니다' · 이미 열었으면 '닷츠가 열어 보고 일하는 중입니다'
function contentTurnSay(c) {
  const t = c.turn;
  if (!t || !names[t.role] || c.why) return '';
  const who = contentDoes(names[t.role]), clock = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Seoul' }).format(new Date(t.hand * 1000));
  return `<p class="ct-turn">${t.open ? who + ' 열어 보고 일하는 중입니다' : !t.to ? names[t.role] + '의 답을 기다립니다. 지금 이어받을 다른 비서는 없습니다' : t.hand <= now() ? who + ' 아직 열지 않아 곧 ' + names[t.to] + '에게 넘깁니다' : `${who} ${clock}까지 열지 않으면 ${names[t.to]}에게 넘길 예정입니다`}</p>`;
}
const contentStepState = { done: ' · 끝남', now: ' · 하는 중', blocked: ' · 멈춤', stopped: ' · 취소됨' };
const contentDoes = (name) => name + ((name.charCodeAt(name.length - 1) - 0xac00) % 28 > 0 ? '이' : '가'); // 피클이 · 닷츠가
// 이음이 확정된 글로 만든 그림 지시문. 접어 두고, 펼치면 전문과 [복사]가 있다. list: [{ cut, prompt }]
const contentPrompts = (key, list) => (list.length ? `<details class="fold ct-prompts" data-fold="prompt-${key}"><summary>그림 지시문 ${list.length > 1 ? list.length + '개 ' : ''}보기</summary>${list.map((x) =>
  `<div class="ct-prompt">${list.length > 1 ? `<b>${x.cut}번 사진</b>` : ''}<pre>${h(x.prompt)}</pre>${contentButton('복사', 'copy-prompt', 'light', `aria-label="${x.cut}번 그림 지시문 복사"`)}</div>`).join('')}</details>` : '');
// 비서가 못 만든 사진 한 장을 내가 대신 올리는 자리. 구상은 기획 비서가 적은 글이다.
const contentPhotoSending = new Set();
// 여러 장이면 번호와 장면을 적은 칸이 그 수만큼 있다. 예) '2번 사진 · 자른 단면 · 들어갈 글: 매일 9시'
const contentPhotoAsk = (c) => {
  const list = c.photos.filter((p) => p.ask), many = c.photos.length > 1;
  const pick = (p) => { const busy = contentPhotoSending.has(p.id); return `<label class="ct-add">${icon('plus')}<span role="status">${busy ? '올리는 중' : '사진 올리기'}</span><input type="file" accept="image/*" data-ct-photo data-id="${c.job_id}" data-deliverable="${p.id}" ${many ? `aria-label="${p.cut}번 사진 올리기" ` : ''}${busy ? 'disabled' : ''}></label>`; };
  const drawn = list.some((p) => p.prompt);
  return `<div class="ct-ask-photo"><p><b>사진 ${list.length}장이 필요합니다</b> ${drawn ? '그림 지시문을 복사해 쓰시는 그림 앱에 붙여 넣고, 나온 그림을 올려 주세요. ' + (list.length > 1 ? '모두 올리면 저절로 이어 갑니다.' : '올리면 저절로 이어 갑니다.') : list.length > 1 ? '한 장만 올려도 이어 갑니다. 마지막으로 올린 뒤 10분은 나머지를 기다립니다.' : '올리면 저절로 이어 갑니다.'}</p>
    ${many || list[0].shot ? `<ul class="ct-cuts">${list.map((p) => `<li><div><b>${p.cut}번 사진</b>${p.shot ? `<span>${h(p.shot)}</span>` : ''}${p.line && !p.prompt ? `<small>들어갈 글: ${h(p.line)}</small>` : ''}${p.prompt ? contentPrompts(p.id, [p]) : ''}</div>${pick(p)}</li>`).join('')}</ul>` : ''}
    ${c.photo_plan ? `<details class="fold" data-fold="plan-${c.id}"><summary>사진 구상 보기</summary><div class="rich">${rich(c.photo_plan)}</div></details>` : ''}
    ${many || list[0].shot ? '' : pick(list[0])}</div>`;
};
// 비서가 만들고 있는 사진 한마디. 예) ' · 사진은 닷츠가 만드는 중(3장 중 1장 도착)'
const contentPainting = (c) => {
  const list = c.photos ?? [], left = list.filter((p) => !p.ask && names[p.role] && ['requested', 'accepted', 'revision'].includes(p.status)), came = list.filter((p) => ['submitted', 'confirmed'].includes(p.status)).length;
  return left.length ? ' · 사진은 ' + contentDoes(names[left[0].role]) + (c.draws ? ' 그리는 중' : ' 만드는 중') + (list.length > 1 ? `(${list.length}장 중 ${came}장 도착)` : '') : '';
};
// 그림 단계에서 지금 하는 일. 예) '닷츠가 그리는 중'
const contentDrawing = (c) => {
  const list = c.photos ?? [], left = list.find((p) => !p.ask && names[p.role] && ['requested', 'accepted', 'revision'].includes(p.status));
  return list.some((p) => p.ask) ? '사진이 필요합니다' : left ? contentDoes(names[left.role]) + ' 그리는 중' : '비서가 사진을 보는 중';
};
function contentMaking(c) {
  // 나누기 전이라도 피클이 마지막에 확인하는 것은 정해져 있다. 새 판(light)에는 그 확인이 없다.
  const steps = !c.light && c.steps.length === 1 && c.steps[0].state === 'now' ? [...c.steps, { role: 'pickle', state: 'next', label: '확인' }] : c.steps;
  const asks = c.photos?.some((p) => p.ask), at = steps.find((s) => ['now', 'blocked', 'stopped'].includes(s.state)), say = (s) => contentStepSay[s.label] ?? [s.label, s.label + ' 하는 중'];
  // 새 판에서 피클 차례는 나누기와 게시를 기다리는 자리일 뿐이라 그리지 않는다. 그림은 그리는 비서를 보여 준다.
  const painter = (c.photos ?? []).find((p) => !p.ask && names[p.role])?.role, chain = !c.light ? steps : [...steps.filter((s) => s.role !== 'pickle'), ...(c.draws ? [{ role: painter ?? 'logo', label: '그림', state: c.stage === 'photo' ? 'now' : c.stage === 'post' ? 'done' : 'next' }] : [])];
  const [tone, text] = !at ? ['', '마무리하는 중'] : c.light && at.role === 'pickle' && at.state === 'now' && c.stage !== 'photo' ? ['is-now', c.trio && c.stage === 'make' ? '글과 그림 · ' + contentDrawing(c) : c.stage ? '올릴 준비를 하는 중' : '이음이 나눠 맡기는 중'] : at.state === 'now' ? ['is-now', (c.stage ? (c.trio ? contentTrioStages : contentStages)[c.stage] + ' · ' : '') + (c.stage === 'photo' ? contentDrawing(c) : contentDoes(names[at.role]) + ' ' + say(at)[1])] : ['is-bad', at.state === 'stopped' ? '취소됨' : names[at.role] + ' 차례에서 멈춤'];
  return `<article class="pane ct-making"><div class="ct-title"><h3>${contentTitle(c.title)}</h3><span class="state ${tone}">${text}</span>
      <small>${contentNamesOf(c.channels)}${c.publish_at ? ' · ' + contentDay(c.publish_at) + '에 올릴 예정' : ''}${c.cards ? ' · 카드뉴스 ' + c.cards + '장' : ''}${c.draft ? ' · 초안만' : c.mode === 'auto' ? ' · 승인 없이 올림' : ''}${contentPainting(c)}</small></div>
    ${contentStageBar(c)}
    ${c.late || asks || c.why ? `<div class="ct-need">${c.why ? `<p class="ct-warn">멈춘 까닭: ${h(c.why)}</p>` : ''}${c.late ? '<p class="ct-warn">올릴 시각이 가까운데 글이 아직 없습니다. 직접 쓰거나 그만둘 수 있습니다.</p>' : ''}${asks ? contentPhotoAsk(c) : ''}</div>` : ''}${asks ? '' : contentPrompts(c.id, (c.photos ?? []).filter((p) => p.prompt))}
    ${c.trio ? '' : threadLine([...chain.map((s) => ({ role: s.role, title: names[s.role] ?? '그림', note: s.label === '그림' ? '그림' + (contentStepState[s.state] ?? '') : c.stage === 'photo' && s === at ? '그림을 기다리는 중' : h(say(s)[0]) + (contentStepState[s.state] ?? ''), state: s.state === 'next' ? '' : s.state })),
      { role: 'owner', title: '나', note: c.draft ? '초안 보기' : c.mode === 'auto' ? '올라간 글 보기' : '보고 승인하기' }], '만드는 차례')}
    <div class="actions">${c.late ? contentButton('직접 쓰기', 'take', 'primary', `data-id="${c.id}"`) : ''}${c.job_id ? contentButton('자세히 보기', 'job', 'light', `data-id="${c.job_id}"`) : ''}${contentButton('그만두기', 'drop', 'flat', `data-id="${c.id}" data-sure="정말 그만두기"`)}</div></article>`;
}
// 올릴 곳마다 한 줄: 고르기 · 글자 수와 사진 · 준비됐는지. 글을 고치는 동안에도 이 부분만 다시 그린다.
function contentIssues(p, d, a) {
  const c = a.channel, text = contentTextFor(d, c).trim(), n = contentLength(c, text), max = contentView.limits[c].text, bad = [];
  if (a.choose) bad.push(`올릴 ${c === 'facebook' ? '페이지를' : '계정을'} 먼저 고르세요.`);
  else if (!a.connected || a.problem) bad.push('계정을 먼저 연결하세요.');
  const link = bad.length ? ` <a class="inline-link" href="#content-accounts">${a.choose ? '고르기' : '연결하기'}</a>` : '';
  if (n > max) bad.push(c === 'x' ? '한글 ' + Math.ceil((n - max) / 2) + '자쯤 줄이세요.' : n - max + '자를 줄이세요.');
  if (!text && !p.images.length) bad.push('글이나 사진이 필요합니다.');
  // 글자 수 말고 서버가 알려 준 것(해시태그·링크·사진 수)은 저장된 글 기준으로 보여 준다.
  if (!d.dirty) bad.push(...(p.checks[c]?.problems || []).filter((x) => !/글이 [\d,]+자|글이나 사진/.test(x)));
  else if (c === 'instagram' && !p.images.length) bad.push('사진이 한 장은 있어야 합니다.');
  return { bad, link, count: `${n.toLocaleString('ko-KR')} / ${max.toLocaleString('ko-KR')}자${c === 'x' ? '(한글은 2자)' : ''} · 사진 ${p.images.length}장` };
}
function contentChecks(p, d) {
  return contentView.accounts.map((a) => {
    const on = d.channels.includes(a.channel), { bad, link, count } = contentIssues(p, d, a);
    return `<li class="${!on ? 'is-off' : bad.length ? 'is-bad' : 'is-ok'}"><label><input type="checkbox" name="post-channels" value="${a.channel}" ${on ? 'checked' : ''}><span><b>${contentShort[a.channel]}</b>${a.connected ? `<small>${contentWhere(a.channel)}</small>` : ''}</span></label>
      ${on ? `<small class="ct-count">${count}</small><span class="state ${bad.length ? 'is-bad' : 'is-ok'}">${bad.length ? '고칠 것 있음' : '준비됨'}</span>${bad.length ? `<em>${h(bad.join(' '))}${link}</em>` : ''}` : '<small class="ct-count">올리지 않음</small>'}</li>`;
  }).join('');
}
// 승인할 때 화면이 바꿔 올릴 사진이 있으면 미리 알린다.
function contentFixes(p, d) {
  const n = p.images.filter((x) => contentBad(x, d.channels)).length;
  return n ? `<small>사진 ${n}장은 올릴 때 크기와 형식을 맞춥니다. 비율이 맞지 않으면 자르지 않고 흰 여백을 넣습니다.</small>` : '';
}
const contentAdding = (id) => (contentSending.has(id) ? '사진 올리는 중 ' + contentSending.get(id) : '사진 넣기');
// x: 이 사진의 자리에 바꿔 넣는다. 예) 다시 그릴 비서가 없는 사진
const contentAdd = (p, x = null, i = 0) => `<label class="ct-add">${icon('plus')}<span role="status">${x && !contentSending.has(p.id) ? '사진 올리기' : contentAdding(p.id)}</span><input type="file" accept="image/*" ${x ? `data-image="${x.id}" aria-label="사진 ${i + 1} 바꿔 올리기"` : 'multiple'} data-ct-file ${contentSending.has(p.id) ? 'disabled' : ''}></label>`;
// 휴대폰에서 보일 모습. 인스타그램은 사진이 먼저, 쓰레드와 페이스북은 글이 먼저다.
const contentLookAt = (d) => (d.channels.includes(d.look) ? d.look : d.channels[0]);
const contentAddsHere = (p, d) => !p.images.length && contentLookAt(d) === 'instagram';
const contentSaid = (d, c) => contentTextFor(d, c).trim().split(/(#[\p{L}\p{N}_]+)/u).map((x, i) => (i % 2 ? `<span class="ct-tag">${h(x)}</span>` : h(x))).join('') || '<span class="ct-blank">여기에 글이 보입니다</span>';
function contentLook(p, d) {
  const c = contentLookAt(d);
  if (!c) return '<p class="ct-look-note">올릴 곳을 하나 이상 고르세요.</p>';
  const a = contentLinked(c), who = a?.connected ? h(a.account) : c === 'facebook' ? '내 페이지' : '내 계정', many = p.images.length > 1;
  // 인스타그램 비율을 벗어난 사진은 올릴 때처럼 흰 여백으로 보인다.
  const shape = (x) => (c !== 'instagram' || contentFits(x.width, x.height) ? '' : x.width / x.height < 0.8 ? 'is-tall' : 'is-wide');
  const photos = p.images.length ? `<div class="ct-shots" ${many ? `role="group" tabindex="0" aria-label="사진 ${p.images.length}장, 옆으로 밀어 보기"` : ''}>${p.images.map((x, i) =>
    `<img class="${shape(x)}" src="/api/content/image?id=${x.id}" alt="${h(contentAlt(d, x) || '올릴 사진 ' + (i + 1))}" loading="lazy" width="${x.width}" height="${x.height}">`).join('')}</div>${many ? `<small class="ct-many">사진 ${p.images.length}장 · 옆으로 밀어 보세요</small>` : ''}`
    : contentAddsHere(p, d) ? contentAdd(p) : '';
  const said = `<p class="ct-said">${contentSaid(d, c)}</p>`;
  const differ = new Set(d.channels.map((x) => contentTextFor(d, x).trim())).size > 1;
  return `${d.channels.length > 1 ? `<div class="ct-tabs" role="group" aria-label="어디에 올라갈 모습인지">${d.channels.map((x) => contentButton(contentShort[x], 'look', '', `data-channel="${x}" aria-pressed="${x === c}"`)).join('')}</div>`
    : `<p class="ct-look-note"><b>${contentShort[c]}</b>에 올라갈 모습</p>`}
    <div class="ct-phone-view is-${c}"><div class="ct-by"><i aria-hidden="true">${h([...(a?.account ?? '나')][0] ?? '')}</i><b>${who}</b></div>${c === 'instagram' ? photos + said : said + photos}</div>
    ${differ ? '<p class="ct-look-note">올릴 곳마다 글이 다릅니다. 이름을 눌러 하나씩 보세요.</p>' : ''}${d.ai && c !== 'threads' && (c !== 'x' || p.images.length) ? '<p class="ct-look-note">‘AI로 만듦’ 표시가 함께 붙습니다.</p>' : ''}${contentFixes(p, d)}
    <small>간단히 그린 모습입니다. 실제 앱과 조금 다를 수 있습니다.</small>`;
}
// 피클의 확인이 짧으면 그대로, 길면 접어 둔다.
function contentSeenBy(p) {
  if (!p.checked) return '';
  const text = rich(p.checked.length > 600 ? p.checked.slice(0, 600) + '…' : p.checked);
  return p.checked.length > 90 || p.checked.includes('\n') ? `<details class="fold ct-seen-by" data-fold="seen-${p.id}"><summary>${avatar('pickle')}피클이 확인한 내용</summary><div class="rich">${text}</div></details>`
    : `<div class="ct-note">${avatar('pickle')}<div class="rich">${text}</div></div>`;
}
// 사진마다 비서가 본 것 한 줄. 다시 그려 달라고 할 수 있는 사진에는 단추를 준다. 적을 것이 없으면 자리도 없다.
function contentSaw(p, d, off) {
  if (!p.images.some((x) => x.seen || x.again || x.redo || x.alone)) return '';
  const row = (x, i) => `<li><img src="/api/content/image?id=${x.id}" alt="" loading="lazy" width="${x.width}" height="${x.height}"><div><b>사진 ${i + 1}</b>
      <span${x.fix || x.alone ? ' class="is-bad"' : ''}>${x.redo ? contentDoes(names[x.redo]) + ' 다시 그리는 중' : x.alone ? '다시 그릴 비서가 없습니다. 새 사진을 올려 주세요' : x.seen ? (x.fix ? '고칠 점: ' : '') + h(x.seen) : x.by === 'owner' ? '내가 넣은 사진' : '아직 본 비서가 없습니다'}</span>${x.seen && !x.redo && !x.alone ? `<small>${contentDoes(names[x.seen_by] ?? '비서')} 봄</small>` : ''}</div>
      ${x.alone ? contentAdd(p, x, i) : ''}${x.again && d.redo !== x.id ? contentButton('다시 그리기', 'photo-ask', 'flat', `data-image="${x.id}" aria-label="사진 ${i + 1} 다시 그리기" ${off}`) : ''}
      ${d.redo === x.id ? `<div class="ct-redo"><label class="ct-field"><span>사진 ${i + 1}에서 고칠 점</span><input type="text" maxlength="300" data-ct-field="redo" value="${h(d.redoText)}" placeholder="예: 조금 더 밝게"></label>
        <div class="actions">${contentButton('부탁하기', 'photo-redo', 'primary', `data-image="${x.id}" ${off}`)}${contentButton('닫기', 'photo-ask', 'flat', `data-image="${x.id}"`)}</div></div>` : ''}</li>`;
  return `<h4>비서가 본 사진</h4><ul class="ct-saw">${p.images.map(row).join('')}</ul>`;
}
// 누가 쓰고 검수했는지 한 줄. 예) '듀엣이 쓰고 닷츠가 검수함'
function contentMadeBy(p) {
  const t = p.team;
  if (!t || !names[t.write]) return '';
  const who = contentDoes(names[t.write]);
  if (t.trio) return `<p class="ct-by-line">${t.plan && t.plan !== t.write && names[t.plan] ? contentDoes(names[t.plan]) + ' 주제를 정하고 ' + who + ' 글과 그림을 만듦' : who + ' 주제와 글, 그림을 만듦'} · ${t.passed ? '글과 그림 문구의 숫자·날짜 맞음' : '숫자나 날짜를 확인해 주세요'}</p>`;
  return `<p class="ct-by-line">${!t.check ? who + ' 씀 · 검수한 비서 없음' : t.passed ? who + ' 쓰고 ' + contentDoes(names[t.check]) + ' 검수함' : who + ' 씀 · ' + names[t.check] + (t.passed === null ? '의 검수가 아직 끝나지 않았습니다' : '의 검수에서 확인할 것이 남았습니다')}</p>`;
}
// 검수 결과 전문. 접어 두고, 누르면 어느 비서가 무엇을 확인했는지 보인다.
const contentProof = (p) => (p.proof ? `<details class="fold ct-seen-by" data-fold="proof-${p.id}"><summary>${avatar(p.proof_by)}${names[p.proof_by] ?? '비서'}의 검수 결과</summary><div class="rich">${rich(p.proof)}</div></details>` : '');
// 검수가 지적한 것. 비서에게 그대로 전할 글로 묶는다. 지적이 없으면 ''
// 예) { why: '소식이 3일보다 오래됐습니다', rows: [{ name: '비교나 판단', ok: false }] } → '- 소식이 3일보다 오래됐습니다\n- ‘비교나 판단’이 모자랍니다'
function contentLacks(p) {
  const v = p.level ?? {}, list = [v.why, ...(v.rows ?? []).filter((x) => x.ok === false).map((x) => `‘${x.name}’${contentDoes(x.name).slice(-1)} 모자랍니다`)].filter(Boolean);
  return list.map((x) => '- ' + x).join('\n');
}
const contentWords = ['더 짧게', '쉬운 말로', '첫 문장을 눈에 띄게', '최신 소식으로', '숫자와 출처를 넣어서'];
// 이 글이 기준에 맞는지. 검수한 비서의 답을 그대로 옮긴다. 예) '12월 25일 소식 · 원문 보기' · '비교나 판단 모자람'
function contentLevel(p) {
  const v = p.level;
  if (!v || !(v.news || v.polish || v.note || v.rows.length)) return '';
  // 카드뉴스는 소식마다 한 줄이다. 사진 k번이 소식 k번을 다룬다.
  const list = v.news?.list, say = (x, i) => {
    const [, m, d] = /^\d{4}-(\d\d)-(\d\d)$/.exec(x.date ?? '') ?? [], link = /^https?:\/\//.test(x.url ?? '');
    return `<p class="ct-news"><b>${list ? i + 1 + '. ' : ''}${m ? `${+m}월 ${+d}일 소식` : '소식'}</b> ${h(x.what ?? '')}${link ? ` <a class="inline-link" href="${h(x.url)}" target="_blank" rel="noopener noreferrer">원문 보기 ↗</a>` : ''}</p>`;
  };
  const done = v.polish ? [v.polish.n && v.polish.n + '곳을 고침', v.polish.note].filter(Boolean).map(h).join(' · ') : '';
  return `<h4>글의 수준</h4>${v.why ? contentBrief(v.why, 'why-' + p.id) : ''}${done ? `<p>검수: ${done}</p>` : ''}${v.note ? `<p>${h(v.note)}</p>` : ''}${v.news ? (list ?? [v.news]).map(say).join('') : ''}
    <ul class="ct-level">${v.rows.map((x) => `<li><span>${h(x.name)}</span><b class="${x.ok ? 'is-ok' : 'is-bad'}">${x.ok ? '있음' : x.ok === false ? '모자람' : '답 없음'}</b></li>`).join('')}</ul>`;
}
// 그림이 아직 없으면 까닭을 적는다: 부탁하기 전(단추로 바로 부탁) · 그리는 중(누구에게 언제) · 그릴 비서가 없음
const contentUndrawn = (p, off) => { const all = p.prompts?.length ?? 0, came = p.images.length;
  return p.undrawn && !came ? `<div class="ct-undrawn"><p>아직 그림을 부탁하지 않았습니다. 글이 다 되면 이음이 저절로 부탁합니다. 바로 그리게 하려면 누르세요.</p>${contentButton('이 글로 그림 그리기', 'save', 'light', off)}</div>`
    : all <= came ? '' : `<p class="ct-undrawn">${p.draw?.role === 'pickle' ? `그림을 그릴 비서가 없습니다. 닷츠·제미나이·그록·뮤즈 가운데 하나를 연결하거나, 아래 지시문으로 직접 그려 넣어 주세요.`
      : `${p.draw && !came ? `${h(names[p.draw.role] ?? '비서')}에게 ${contentDay(p.draw.at)}에 그림 ${all}장을 부탁했습니다. 아직 오지 않았습니다.` : `그림 ${all}장 가운데 ${came}장이 왔습니다.`} 오면 여기에 붙습니다. 아래 지시문으로 직접 그려 넣어도 됩니다.`}</p>`; };
const contentGoLabel = (d) => (d.at ? '승인하고 ' + contentDay(contentStamp(d.at)) + '에 올리기' : '승인하고 지금 올리기');
function contentEditor(p) {
  const d = contentDraft(p), still = p.images.flatMap((x, i) => (x.redo || x.alone ? [i + 1] : [])), off = contentSending.has(p.id) ? 'disabled' : '', lock = contentLocks.get(p.id), area = (c, label) => `<label class="ct-field"><span>${label}</span><textarea rows="${c === 'all' ? 7 : 5}" data-ct-field="text" data-channel="${c}">${h(c === 'all' ? d.texts.all ?? '' : contentTextFor(d, c))}</textarea></label>`;
  // 고치던 글, 빈 글, 너무 긴 글이면 고치는 칸을 펼쳐 둔다.
  const open = d.dirty || d.channels.some((c) => { const text = contentTextFor(d, c).trim(); return !text || contentLength(c, text) > contentView.limits[c].text; });
  return `<article class="ct-post" data-post="${p.id}"${lock ? ' inert' : ''}><div class="ct-title"><h3>${contentTitle(p.title)}</h3>${p.job_id ? contentButton('만든 과정 보기', 'job', 'flat', `data-id="${p.job_id}"`) : ''}</div>
    ${d.moved ? `<p class="ct-warn">그사이 글이나 사진이 바뀌었습니다. 아래는 고치던 글이고, 저장하면 이 글로 바뀝니다. ${contentButton('바뀐 글 불러오기', 'reset', 'flat')}</p>` : ''}
    ${p.note ? contentBrief(p.note, 'note-' + p.id) : ''}
    <div class="ct-desk"><div class="ct-look">${contentLook(p, d)}</div>
    <div class="ct-decide">${contentMadeBy(p)}${contentLevel(p)}${contentSeenBy(p)}${contentProof(p)}${contentSaw(p, d, off)}${contentUndrawn(p, off)}${contentPrompts('post-' + p.id, p.prompts ?? [])}
      <h4>올릴 곳</h4><ul class="ct-checks">${contentChecks(p, d)}</ul>
      ${p.draft ? '' : `<label class="ct-field ct-when"><span>올릴 시각 <small>비우면 바로 올립니다</small></span><input type="datetime-local" data-ct-field="at" value="${h(d.at)}"></label>`}
      <div class="ct-go">${still.length && !p.draft ? `<p class="ct-warn">사진 ${still.join(', ')}번은 아직 고치기 전 사진입니다.</p>` : ''}${p.draft ? contentButton('올리기 준비', 'ready', 'primary', off) + '<small>누르면 ‘승인 기다리는 글’로 갑니다. 승인하기 전에는 올라가지 않습니다.</small>' : contentButton(lock === 'approve' ? '올리는 중' : contentGoLabel(d), 'approve', 'primary', (still.length ? 'data-sure="고치기 전 사진으로 올리기" ' : '') + off)}
        <div class="actions">${p.job_id && contentLacks(p) ? contentButton(lock === 'revise-level' ? '보내는 중' : '지적한 것 고쳐 달라기', 'revise-level', 'light', off) : ''}${p.job_id ? contentButton('비서에게 고쳐 달라기', 'revise', 'light', off) : ''}${contentButton('버리기', 'remove', 'flat', 'data-sure="정말 버리기" ' + off)}</div></div>
      <div class="ct-revise" ${d.asking ? '' : 'hidden'}><label class="ct-field"><span>고칠 점</span><textarea rows="2" maxlength="1000" data-ct-field="feedback" placeholder="예: 첫 문장을 더 짧게, 영업시간을 넣어 주세요">${h(d.feedback)}</textarea></label>
        <div class="ct-words" role="group" aria-label="자주 쓰는 말">${contentWords.map((w) => contentButton(w, 'word', 'ask-chip', `data-say="${w}"`)).join('')}</div>
        <div class="actions">${contentButton(lock === 'revise-send' ? '보내는 중' : '보내기', 'revise-send', 'primary', off)}</div></div>
      <details class="fold ct-edit" data-fold="edit-${p.id}" ${open ? 'open' : ''}><summary>글과 사진 직접 고치기</summary>
        ${d.split ? d.channels.map((c) => area(c, contentShort[c] + ' 글')).join('') : area('all', '글')}
        <label class="ct-check"><input type="checkbox" data-ct-field="split" ${d.split ? 'checked' : ''}> 올릴 곳마다 글을 다르게 쓰기</label>
        <div class="ct-photos">${p.images.map((x, i) => `<figure><img src="/api/content/image?id=${x.id}" alt="${h(x.alt || '올릴 사진 ' + (i + 1))}" loading="lazy" width="${x.width}" height="${x.height}">
          <figcaption>${i ? contentButton('앞으로', 'photo-first', 'flat', `data-image="${x.id}" ${off}`) : '<small>첫 사진</small>'}${contentButton('빼기', 'photo-drop', 'flat', `data-image="${x.id}" aria-label="사진 ${i + 1} 빼기" ${off}`)}</figcaption>
          <input type="text" data-ct-field="alt" data-image="${x.id}" maxlength="1000" value="${h(contentAlt(d, x))}" placeholder="사진 설명(선택)" aria-label="사진 ${i + 1} 설명"></figure>`).join('')}
        ${p.images.length < 10 && !contentAddsHere(p, d) ? contentAdd(p) : ''}</div>
        <label class="ct-check"><input type="checkbox" data-ct-field="ai" ${d.ai ? 'checked' : ''}> ‘AI로 만듦’ 표시 붙이기 <small>AI가 만든 사진을 쓰면 켜 두세요</small></label>
        <div class="actions">${contentButton('저장', 'save', 'light', off)}<small>저장하지 않고 승인해도 고친 글이 올라갑니다</small></div></details></div></div></article>`;
}
// 5분 점검이 없는 설치본(ChatGPT Sites)은 누가 열거나 조회할 때만 예약을 이어 간다.
const contentLate = () => (typeof personalSite !== 'undefined' && personalSite
  ? '<p class="ct-lead">이 협업실은 정한 시각에 저절로 깨어나지 못합니다. 그 시각 뒤에 협업실을 열거나 비서가 확인하면 올라갑니다. 하루가 지나면 올리지 않습니다.</p>' : '');
const contentTargetText = { wait: '곧 올림', working: '올리는 중', done: '올림', failed: '올리지 못함', check: '확인 필요' };
// 글이 올라갈 계정의 이름. 아직 올라가지 않은 글에만 붙인다.
function contentWhere(channel) {
  const a = contentView?.accounts.find((x) => x.channel === channel);
  return a?.connected ? (channel === 'facebook' ? '' : '@') + h(a.account) : '';
}
function contentTargets(p) {
  // 다른 곳이 먼저 끝났으면, 아직 기다리는 곳만 따로 그만둘 수 있다.
  const some = p.targets.some((t) => ['done', 'failed', 'check'].includes(t.status));
  const skip = (at) => contentButton('올리지 않기', 'skip', 'flat', at + ' data-sure="정말 올리지 않기"');
  const order = Object.keys(contentShort), all = p.targets.every((t) => t.status === 'done');
  return `<ul class="ct-targets">${[...p.targets].sort((a, b) => order.indexOf(a.channel) - order.indexOf(b.channel)).map((t) => {
    const link = t.status === 'done' && /^https:\/\//.test(t.url || '') ? `<a class="inline-link" href="${h(t.url)}" target="_blank" rel="noopener noreferrer">글 보기 ↗</a>` : '';
    // 정한 시각은 제목 줄에 있다. 그보다 늦게 다시 해 보는 곳만 시각을 적는다.
    const label = t.status === 'wait' && t.next_at > contentNow() + 90 ? (t.next_at === p.publish_at ? '예약됨' : contentDay(t.next_at)) : contentTargetText[t.status];
    const tone = { working: 'is-now', done: 'is-ok', failed: 'is-bad', check: 'is-bad' }[t.status] ?? '';
    const r = t.reaction, seen = r ? [r.views !== undefined && '조회 ' + r.views, '좋아요 ' + r.likes, '댓글 ' + r.comments].filter(Boolean).join(' · ') : '';
    const at = `data-channel="${t.channel}"`;
    // 저장소가 쉬어서 하루 넘게 밀린 글은 저절로 늦게 올리지 않는다(worker/content.js). 단추 이름을 할 일 그대로 ‘지금 올리기’로 보인다
    const again = /^저장소가 쉬어서/.test(t.error || '') ? '지금 올리기' : '다시 시도';
    const who = t.status === 'done' ? '' : contentWhere(t.channel), asked = t.status === 'check';
    return `<li class="is-${t.status}"><b>${contentShort[t.channel]}</b>${who && !asked ? `<small>${who}</small>` : ''}${all && link ? '' : `<span class="state ${tone}">${label}</span>`}${link}${seen ? `<small>${seen}</small>` : ''}
      ${t.error && t.status !== 'done' ? `<p>${h(t.error)}</p>` : ''}
      ${t.status === 'failed' ? contentButton(again, 'retry', 'light', at) + (p.targets.every((x) => x.status === 'failed') ? '' : skip(at)) : ''}
      ${t.status === 'wait' && some ? skip(at) : ''}
      ${asked ? contentButton('올라가 있음', 'posted', 'light', at) + contentButton('안 올라감 · 다시 올리기', 'missing', 'flat', at) + (who ? `<small>다시 올리면 ${who}에 올라갑니다</small>` : '') : ''}</li>`;
  }).join('')}</ul>`;
}
// 가장 최근에 올린 페이스북 글에만 붙인다. 그 뒤에 페이지를 바꿨으면 이름은 적지 않는다.
function contentFbSent(p) {
  const a = contentLinked('facebook'), all = contentView.posts.flatMap((x) => x.targets.filter((t) => t.channel === 'facebook' && t.status === 'done').map((t) => [t.done_at ?? 0, x.id])).sort((x, y) => y[0] - x[0] || y[1] - x[1]);
  if (!a?.connected || a.problem || all[0]?.[1] !== p.id) return '';
  return all[0][0] >= (a.connected_at ?? 0) ? `<p class="ct-fb-where">페이스북은 개인 프로필이 아니라 페이지 ‘${h(a.account)}’에 올라갔습니다.${contentFbOpen(a)}</p>${contentFbAsk(a)}` : '';
}
function contentSent(p) {
  const text = contentTextFor({ split: true, texts: p.texts }, p.channels[0]), going = p.targets.some((t) => t.status !== 'wait');
  return `<article class="ct-sent" data-post="${p.id}">${p.images[0] ? `<img src="/api/content/image?id=${p.images[0].id}" alt="" loading="lazy" width="72" height="72">` : `<span class="ct-sent-none">${icon('note')}</span>`}
    <div><div class="ct-title"><h3>${contentTitle(p.title)}</h3><small>${p.publish_at ? contentDay(p.publish_at) : ''}${{ pickle: ' · 승인 없이 올림', ieum: ' · 승인 없이 올림' }[p.approved_by] ?? ''}</small></div>
      <p class="ct-text">${h(text)}</p>${contentTargets(p)}${contentFbSent(p)}
      ${p.status === 'scheduled' && !going ? `<div class="actions">${contentButton('멈추고 고치기', 'hold')}</div>` : ''}
      ${p.status === 'failed' && p.targets.every((t) => t.status === 'failed') ? `<div class="actions">${contentButton('고치기', 'hold')}${contentButton('버리기', 'remove', 'flat', 'data-sure="정말 버리기"')}</div>` : ''}</div></article>`;
}
function contentPosts(v) {
  const has = (p) => p.targets.some((t) => ['failed', 'check'].includes(t.status));
  const sent = v.posts.filter((p) => p.status === 'done' && !has(p)).map(contentSent), review = v.posts.filter((p) => p.status === 'review' && !p.draft).map(contentEditor), drafts = v.posts.filter((p) => p.draft).map(contentEditor);
  const making = contentGroup('비서들이 만드는 중', v.contents.map(contentMaking)), ask = contentAsk(v);
  // 내가 할 일이 먼저. 승인할 글이 있으면 새로 맡기기는 만드는 중 다음으로 미룬다.
  return contentTodo(v) + contentWarn(v) + contentLate() +
    contentGroup('확인이 필요한 글', v.posts.filter((p) => p.status !== 'review' && has(p)).map(contentSent), '올리지 못한 곳이 있습니다. 어떻게 할지 골라 주세요.', 'ct-list') +
    contentGroup('승인 기다리는 글', review, '아래 모습대로 올라갑니다. 괜찮으면 승인하세요.') +
    (review.length ? making + ask : ask + making) + contentHow(v) +
    contentGroup('초안', drafts, '저절로 올라가지 않습니다. 올리려면 [올리기 준비]를 누르세요.') +
    contentGroup('예약한 글', v.posts.filter((p) => p.status === 'scheduled' && !has(p)).map(contentSent), '', 'ct-list') +
    contentGroup('올린 글', sent, '', 'ct-list', 5);
}
function contentWarn(v) {
  const broken = v.accounts.filter((a) => a.connected && a.problem).map((a) => a.name);
  return (broken.length ? `<p class="ct-warn">${broken.join('·')} 연결이 끊겼습니다. <a class="inline-link" href="#content-accounts">다시 연결하기</a></p>` : '') +
    (v.rule?.problem ? `<p class="ct-warn">${h(v.rule.problem)}</p>` : '') +
    (contentPhotos === false && v.accounts.some((a) => a.connected && !['facebook', 'x'].includes(a.channel))
      ? '<p class="ct-warn">이 협업실은 로그인한 사람만 열 수 있어, 인스타그램·쓰레드가 사진을 가져가지 못합니다. 쓰레드 글과 페이스북, X는 올릴 수 있습니다.</p>' : '');
}

// ── 자동 설정 ────────────────────────────────────────────────
const contentClock = (time) => {
  const [hour, minute] = time.split(':').map(Number);
  return (hour === 12 ? '낮 12시' : hour < 12 ? `오전 ${hour}시` : `오후 ${hour - 12}시`) + (minute ? ` ${minute}분` : '');
};
// 고른 것을 한 문장으로. 예: 매주 월·목 오전 9시, 승인 없이 인스타그램·쓰레드에 올립니다.
function contentRuleSay(r) {
  const how = r.mode === 'auto' ? '승인 없이 ' : '승인한 글만 ', to = contentNamesOf(r.channels) + '에 올립니다.';
  if (!r.channels.length) return '올릴 곳을 하나 이상 고르세요.';
  if (!r.repeat) return '내가 맡길 때만 만들고, ' + how + to;
  if (!r.repeat.days.length) return '올릴 요일을 하나 이상 고르세요.';
  if (!/^\d\d:\d\d$/.test(r.repeat.time)) return '올릴 시각을 고르세요.';
  const days = [1, 2, 3, 4, 5, 6, 0].filter((d) => r.repeat.days.includes(d)).map((d) => contentWeek[d]).join('·');
  return `${r.repeat.days.length === 7 ? '매일' : '매주 ' + days} ${contentClock(r.repeat.time)}, ${r.mode === 'auto' ? '' : '내가 '}${how}${to}`;
}
// 소식 나이와 사진 화풍(서버 worker/content-level.js contentNewsDays · contentStyles)
const contentNewsSay = { 3: '최근 3일', 7: '최근 7일', 30: '최근 30일', 0: '상관없음' };
const contentStyleNames = ['종이 공예', '그림책 수채', '잡지 삽화'];
const contentOptions = (list, now) => list.map(([value, label]) => `<option value="${value}" ${value === now ? 'selected' : ''}>${label}</option>`).join('');
function contentRulePage(v) {
  const r = { ...(v.rule || { about: '', audience: '', tone: '', avoid: '', topics: '', channels: v.accounts.filter((a) => a.connected).map((a) => a.channel), mode: 'review', repeat: null }), ...contentRuleDraft };
  const rep = r.rep || r.repeat || { days: [1, 4], time: '09:00', lead: 24 };
  const line = (name, label, hint, rows, max) => `<label class="ct-field"><span>${label}</span><textarea name="${name}" rows="${rows}" maxlength="${max}" placeholder="${hint}">${h(r[name])}</textarea></label>`;
  // 고르지 않았으면 이음이 주제와 소개를 보고 정한다. 저장한 그대로일 때만 지금 값을 함께 보인다.
  const auto = v.rule?.news_auto !== undefined && ['about', 'topics'].every((k) => r[k] === v.rule[k]) ? ` (지금은 ${contentNewsSay[v.rule.news_auto]})` : '', news = r.news === null || r.news === undefined ? '' : String(r.news), style = r.style ?? '', look = r.look ?? (!style ? '' : contentStyleNames.includes(style) ? style : 'own');
  return `<form class="ct-rule" data-ct-form="rule"><section class="pane"><h2>우리 가게</h2><p class="ct-lead">비서들이 글을 쓸 때마다 읽습니다. 가게가 아니어도 됩니다.</p>
    ${line('about', '소개', '예: 포항의 동네 빵집입니다. 매일 아침 구운 빵과 가게 소식을 전합니다.', 3, 1000)}
    ${line('audience', '누가 읽나요', '예: 근처에 사는 20~40대', 1, 300)}${line('tone', '말투', '예: 다정하고 짧게, 존댓말', 1, 300)}
    ${line('topics', '다룰 주제', '예: 새 메뉴, 빵 굽는 과정, 단골 이야기', 2, 1500)}
    ${line('avoid', '피할 것', '예: 다른 가게와 비교, 과장된 표현, 확인 안 된 가격', 1, 500)}
    <label class="ct-field"><span>다룰 소식 <small>이보다 오래된 소식은 먼저 묻습니다</small></span><select name="news">${contentOptions([['', '주제에 맞추기' + auto], ...[3, 7, 30, 0].map((n) => [String(n), contentNewsSay[n]])], news)}</select></label>
      <label class="ct-field"><span>사진 화풍 <small>한 글의 사진은 모두 같게</small></span><select name="look">${contentOptions([['', '비서에게 맡기기'], ...contentStyleNames.map((x) => [x, x]), ['own', '직접 적기']], look)}</select></label>
    <label class="ct-field ct-own-style" ${look === 'own' ? '' : 'hidden'}><span>내가 정한 화풍</span><input type="text" name="style" maxlength="200" value="${h(contentStyleNames.includes(style) ? '' : style)}" placeholder="예: 파란 색연필로 그린 여행 수첩, 크림색 종이 배경"></label></section>
    <section class="pane"><h2>올리는 방식</h2>
    <div class="ct-field"><span>올릴 곳</span>${contentPicks(v.accounts, r.channels, 'channels')}</div>
    <div class="ct-field"><span>누가 확인하나요</span><div class="ct-modes" role="radiogroup" aria-label="누가 확인하나요">
      <label><input type="radio" name="mode" value="review" ${r.mode === 'auto' ? '' : 'checked'}><span><b>내가 승인한 뒤 올리기</b><small>글과 사진을 보고 누른 것만 올라갑니다</small></span></label>
      <label><input type="radio" name="mode" value="auto" ${r.mode === 'auto' ? 'checked' : ''}><span><b>승인 없이 올리기</b><small>검수 비서가 틀린 곳을 바로 고치고, 정한 시각에 올립니다. 내용을 믿기 어렵다고 멈춘 글만 나에게 먼저 묻습니다. 올린 글은 이음에서 지울 수 없습니다</small></span></label></div></div>
    <div class="ct-field"><span>언제 만드나요</span><label class="ct-check"><input type="checkbox" name="repeat" ${r.repeat ? 'checked' : ''}> 정한 요일마다 저절로 한 건씩 만들기</label></div>
    <div class="ct-repeat" ${r.repeat ? '' : 'hidden'}><div class="ct-field"><span>올릴 요일</span><div class="ct-picks ct-week" role="group" aria-label="올릴 요일">${contentWeek.map((d, i) =>
      `<label class="ct-pick"><input type="checkbox" name="days" value="${i}" ${rep.days.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div></div>
      <div class="ct-row"><label class="ct-field"><span>올릴 시각 <small>한국 시간</small></span><input type="time" name="time" value="${h(rep.time)}"></label>
        <label class="ct-field"><span>만들기 시작</span><select name="lead">${[[6, '6시간 전'], [12, '12시간 전'], [24, '하루 전'], [48, '이틀 전']].map(([n, t]) => `<option value="${n}" ${rep.lead === n ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>${contentLate()}
      ${r.next_at && !contentRuleDraft ? `<p class="ct-next">다음에 올릴 날: ${contentDay(r.next_at, 'Asia/Seoul')} (한국 시간)</p>` : ''}</div></section>
    <div class="band is-todo ct-save"><p><small>고른 대로 하면</small><b class="ct-rule-say" aria-live="polite">${contentRuleSay(r)}</b></p><small class="ct-unsaved">${contentRuleDraft ? '아직 저장하지 않았습니다' : ''}</small><button class="primary">저장</button></div></form>`;
}
// 자동 설정 칸에 적은 그대로. 저장하기 전에 다른 탭에 다녀와도 남게 들고 있는다.
function contentRuleOf(form) {
  const f = new FormData(form), text = (k) => String(f.get(k) ?? '');
  const rep = { days: f.getAll('days').map(Number), time: text('time'), lead: Number(f.get('lead')) };
  const look = text('look');
  return { ...Object.fromEntries(['about', 'audience', 'tone', 'avoid', 'topics'].map((k) => [k, text(k)])), news: text('news') === '' ? null : Number(text('news')), look, style: look === 'own' ? text('style') : look, channels: f.getAll('channels'), mode: text('mode'), repeat: f.get('repeat') ? rep : null, rep };
}

// ── 계정 연결 ────────────────────────────────────────────────
// 한 화면에 할 일 하나. 메타 화면의 이름이나 주소가 바뀌면 여기 contentSteps만 고친다.
const contentPath = {
  instagram: ['app', 'address', 'ig-perm', 'ig-invite', 'ig-accept', 'ig-config', 'ig-return', 'ig-keys', 'ig-login'],
  threads: ['app', 'address', 'th-perm', 'th-invite', 'th-accept', 'th-return', 'th-keys', 'th-login'],
  facebook: ['app', 'address', 'fb-perm', 'fb-return', 'fb-secret', 'fb-login'],
  x: ['x-app', 'x-auth', 'x-keys', 'x-login'],
};
// 올린 페이스북 글이 다른 사람에게 안 보일 때: 메타 앱을 게시하는 길. 연결을 마친 뒤에만 쓴다.
const contentLive = ['fb-live-url', 'fb-live-go', 'fb-live-see'];
// 인스타그램 로그인이 안 될 때의 다른 길: 메타 화면에서 토큰을 만들어 붙여 넣는다.
const contentToken = ['ig-token', 'ig-paste'];
const contentPathOf = (channel, step) => (contentLive.includes(step) ? contentLive : contentToken.includes(step) ? contentToken : contentPath[channel]);
// 앞 단계와 도움말로 오갈 때의 차례. 토큰 길은 로그인 다음에 온다.
const contentOrder = (channel, step) => (contentLive.includes(step) ? contentLive : channel === 'instagram' ? [...contentPath.instagram, ...contentToken] : contentPath[channel]);
const contentUsecase = (name) => ['화면이 비었거나 오류가 나요', `‘이용 사례 추가’ → ‘콘텐츠 관리’ → ‘${name}’ → ‘저장’ → ‘앱에 추가’를 누르세요.`, '{app}/use_cases/'];
// 페이스북 화면에서 로그인하는 두 곳(페이스북·인스타그램)은 같은 칸에 저마다 다른 주소를 넣는다.
const contentReturnStep = { title: '돌아올 주소 넣기', back: true,
  do: ['이음에서 ‘주소 복사’를 누르세요', '메타의 ‘유효한 OAuth 리디렉션 URI’에 붙여 넣고 Enter를 누르세요', '맨 아래 ‘변경 사항 저장’을 누르세요'],
  open: ['페이스북 로그인 설정 열기', '{app}/business-login/settings/'], next: '저장했습니다',
  mock: [['설정', [['field', '유효한 OAuth 리디렉션 URI', 'hit'], ['field', 'JavaScript SDK에 허용된 도메인', 'no'], ['button', '변경 사항 저장', 'hit']]]],
  ok: '저장한 뒤에도 주소가 칸 안에 남아 있습니다.',
  help: [['비슷한 칸이 많아요', '이름이 ‘유효한 OAuth 리디렉션 URI’인 칸 하나에만 넣으세요. ‘검사기’는 아닙니다.'], ['저장했는데 사라졌어요', '붙여 넣고 Enter를 누른 다음 저장하세요.']] };
const contentUnified = '{app}/use_cases/customize/Unified-Login-API-Setup/?use_case_enum=INSTAGRAM_BUSINESS';
// have: 같은 메타 앱의 시크릿 코드가 이미 이음에 있을 때의 모습. 시크릿은 묻지 않는다.
const contentSteps = {
  app: { title: '메타 앱 만들기',
    do: ['앱 이름을 적고 다음으로 넘어가세요. 예: 내 이음', '이용 사례에서 그림의 3개에 체크하세요', '비즈니스는 내 이름이 적힌 것을 고르고, 끝까지 넘어가세요'],
    note: '계정 주인인 어른이 함께 하세요. 앱은 하나만 만들어 세 곳에 같이 씁니다.',
    open: ['앱 만들기 화면 열기', 'https://developers.facebook.com/apps/creation/'], next: '만들었습니다', skip: ['앱이 이미 있습니다', 'address'],
    mock: [['앱 상세 정보', [['field', '앱 이름', 'hit'], ['button', '다음', 'hit']]],
      ['이용 사례', [['check', 'Instagram에서 메시지 및 콘텐츠 관리', 'hit'], ['check', 'Threads API 액세스', 'hit'], ['check', '페이지의 모든 부분 관리', 'hit']]],
      ['비즈니스', [['radio', '내 이름이 적힌 비즈니스', 'hit'], ['radio', '회사 비즈니스', 'no']]]],
    ok: '내 앱 이름이 적힌 화면이 열립니다.',
    help: [['가입하라고 해요', '메타 개발자 가입이 먼저입니다. 전화번호와 이메일 확인을 마치고 다시 여세요.'], ['이용 사례 3개가 안 보여요', '왼쪽에서 ‘콘텐츠 관리’를 누르세요. 처음에는 추천만 보입니다.'], ['비즈니스가 없어요', '그 자리에서 내 이름으로 만드세요. 비즈니스 없이 만들면 인스타그램 토큰 화면이 안 나옵니다.']] },
  address: { title: '앱 주소 붙여 넣기',
    do: ['‘내 앱’ 목록에서 내 앱을 누르세요', '맨 위 주소창의 주소를 모두 복사하세요', '이음 칸에 붙여 넣으세요'],
    open: ['내 앱 목록 열기', 'https://developers.facebook.com/apps/'], next: '다음', fields: [['app', '앱 주소']],
    mock: [['주소창', [['field', 'developers.facebook.com/apps/1234…', 'hit', '복사하기']]]],
    ok: '다음 단계부터 메타 화면이 바로 열립니다.',
    help: [['앱이 여러 개예요', '이음에 쓰려고 만든 앱을 누르세요.'], ['주소를 못 복사하겠어요', '앱 화면에 보이는 ‘앱 ID’ 숫자만 넣어도 됩니다.']] },

  'ig-perm': { title: '글쓰기 권한 더하기',
    do: ['‘instagram_basic’ 줄의 ‘추가’를 누르세요', '‘instagram_content_publish’ 줄의 ‘추가’를 누르세요'], words: ['instagram_basic', 'instagram_content_publish'],
    open: ['권한 화면 열기', '{app}/use_cases/customize/permissions/?use_case_enum=INSTAGRAM_BUSINESS'], next: '둘 다 ‘옵션’으로 보입니다',
    mock: [['권한 및 기능', [['row', 'instagram_basic · 추가', 'hit'], ['row', 'instagram_business_basic · 추가', 'no'], ['row', 'instagram_content_publish · 추가', 'hit']]]],
    ok: '두 줄의 ‘추가’가 ‘옵션’으로 바뀝니다.',
    help: [['비슷한 이름이 많아요', '이름에 ‘business’가 든 줄은 아닙니다. 이름을 복사해 Ctrl+F로 찾으세요.'], ['처음부터 ‘옵션’이에요', '이미 된 것입니다. 다음으로 가세요.'], contentUsecase('Instagram에서 메시지 및 콘텐츠 관리')] },
  'ig-invite': { title: '나를 테스터로 초대하기',
    do: ['이음 칸에 내 아이디를 적고 ‘복사’를 누르세요', '메타에서 ‘사람 추가’ → ‘Instagram 테스터’를 고르세요', '아이디를 붙여 넣고 내 계정을 골라 ‘추가’를 누르세요'],
    note: '프로페셔널 계정만 됩니다. 휴대폰 인스타그램의 설정에서 무료로 바꿀 수 있습니다.',
    open: ['역할 화면 열기', '{app}/roles/roles/'], next: '‘대기 중’이 보입니다', fields: [['me', '내 인스타그램 아이디']],
    mock: [['사람 추가', [['radio', '테스터', 'no'], ['radio', 'Instagram 테스터', 'hit'], ['field', '{me}', 'hit'], ['button', '추가', 'hit']]]],
    ok: '내 아이디 옆에 ‘대기 중’이 보입니다.',
    help: [['‘Instagram 테스터’가 없어요', '창을 맨 아래까지 내리세요. 그냥 ‘테스터’는 아닙니다.'], ['비슷한 아이디가 여러 개예요', '사진을 보고 고르세요. 밑줄(_) 하나만 달라도 남의 계정입니다.'], ['내 아이디가 이미 있어요', '‘대기 중’이 보이면 수락이 남았습니다. 위의 단추로 넘어가세요. 안 보이면 수락까지 끝났으니 아래로 가세요.', 'ig-config']] },
  'ig-accept': { title: '인스타그램에서 수락하기',
    do: ['‘테스터 초대’를 누르세요', '끝이 ‘-IG’인 내 앱 이름을 찾아 ‘수락’을 누르세요'],
    open: ['인스타그램 초대 화면 열기', 'https://www.instagram.com/accounts/manage_access/'], next: '수락했습니다',
    mock: [['앱 및 웹사이트', [['tab', '테스터 초대', 'hit'], ['text', '내 앱 이름-IG'], ['button', '거절', 'no'], ['button', '수락', 'hit']]]],
    ok: '앱 이름 옆에 ‘승인함’이라는 글자가 보입니다.',
    help: [['초대가 없어요', '다른 계정으로 열린 것일 수 있습니다. 내 계정으로 바꾸고 다시 여세요.'], ['‘거절’을 눌렀어요', '초대를 한 번 더 보내세요.', 'ig-invite'], ['수락했는데 연결이 안 됐어요', '수락은 준비입니다. 마지막 단계까지 해야 이음에 연결됩니다.']] },
  'ig-config': { title: '로그인 구성 만들기',
    do: ['그림의 1부터 6까지 똑같이 고르세요', '한 화면을 마칠 때마다 다음으로 넘어가세요', '마지막에 ‘만들기’를 누르세요'],
    open: ['구성 만들기 화면 열기', '{app}/create-login-configuration/'], next: '만들었습니다', skip: ['전에 만들었습니다', 'ig-return'],
    mock: [['이름', [['field', 'ieum', 'hit']]], ['로그인 버전', [['radio', '일반', 'hit']]], ['Products', [['text', '아무것도 고르지 않기', 'look']]],
      ['액세스 토큰', [['radio', '시스템 사용자 액세스 토큰', 'hit'], ['radio', '만료 60일', 'no'], ['radio', '만료 안 함', 'hit']]], ['자산', [['check', 'Instagram 계정', 'hit']]],
      ['권한', [['check', 'instagram_basic', 'hit'], ['check', 'instagram_content_publish', 'hit'], ['button', '만들기', 'hit']]]],
    ok: '새 구성과 ‘구성 ID’가 보입니다. 이 번호는 조금 뒤에 이음에 넣습니다.',
    help: [['권한 두 개가 목록에 없어요', '앞에서 추가한 권한만 나옵니다. 권한부터 다시 하세요.', 'ig-perm'], ['잘못 고르고 만들었어요', '하나 더 만드세요. 이음에는 새로 만든 것의 ‘구성 ID’를 넣으면 됩니다.']] },
  'ig-return': { ...contentReturnStep, keep: true,
    help: [...contentReturnStep.help, ['저장했는데 로그인에서 주소가 틀렸대요', '통합 로그인 화면의 ‘새 리디렉션 URL 등록’에도 같은 주소를 넣으세요.', contentUnified]] },
  'ig-keys': { title: '구성 ID와 시크릿 넣기', secret: true,
    do: ['방금 그 탭의 왼쪽 메뉴에서 ‘구성’을 누르고, ‘구성 ID’를 복사해 넣으세요', '아래 단추로 앱 기본 설정을 열고, ‘앱 시크릿 코드’ 옆 ‘보기’를 누르세요', '나온 글자를 복사해 넣으세요'],
    note: '한 번만 넣으면 됩니다. 다음부터는 로그인 단추만 누릅니다.',
    open: ['앱 기본 설정 열기', '{app}/settings/basic/'], next: '저장하고 다음', fields: [['config', '구성 ID'], ['secret', '앱 시크릿 코드']],
    mock: [['비즈니스용 Facebook 로그인 → 구성', [['row', '구성 ID', 'hit', '복사하기']]], ['기본 설정', [['row', '앱 시크릿 코드 · 보기', 'hit'], ['row', 'Threads 앱 시크릿 코드 · 보기', 'no']]]],
    ok: '이음이 앱과 짝이 맞는지 확인하고 다음으로 넘어갑니다.',
    help: [['구성 ID가 어디 있는지 모르겠어요', '메타 앱의 왼쪽 메뉴에서 ‘비즈니스용 Facebook 로그인’ → ‘구성’에 있습니다.', '{app}/business-login/settings/'], ['만든 구성이 없어요', '구성부터 만드세요.', 'ig-config'], ['시크릿 코드가 두 개예요', '위쪽 ‘앱 시크릿 코드’입니다. ‘Threads’가 붙은 것은 쓰레드용입니다.']],
    have: { title: '구성 ID 넣기', secret: false,
      do: ['왼쪽 메뉴에서 ‘구성’을 누르세요', '만들어 둔 구성의 ‘구성 ID’를 복사해 이음 칸에 넣으세요'],
      note: '앱 시크릿 코드는 이미 이음에 있어 다시 묻지 않습니다.',
      open: ['페이스북 로그인 설정 열기', '{app}/business-login/settings/'], fields: [['config', '구성 ID']],
      mock: [['비즈니스용 Facebook 로그인 → 구성', [['row', '구성 ID', 'hit', '복사하기']]]],
      help: [['만든 구성이 없어요', '구성부터 만드세요.', 'ig-config'], ['번호가 여러 개예요', '구성이 여러 개면 마지막에 만든 것을 쓰세요. ‘앱 ID’는 다른 번호입니다.']] } },
  'ig-login': { title: 'Instagram으로 로그인하기',
    do: ['‘Instagram으로 로그인’을 누르세요', '메타 화면에서 ‘Instagram으로 계속하기’를 누르세요', '내 계정 하나만 보이면 ‘저장’을 누르세요. 이음으로 저절로 돌아옵니다'],
    stop: '다른 계정이 보이면 저장하지 말고 이음으로 돌아오세요. 인스타그램에서 내 계정으로 바꾼 뒤 다시 누르세요.',
    next: 'Instagram으로 로그인', other: ['토큰으로 연결하기', 'ig-token', '메타 화면에서 토큰을 만들어 붙여 넣어도 연결됩니다.'],
    mock: [['메타 화면', [['button', '내 이름(으)로 계속하기', 'no'], ['button', 'Instagram으로 계속하기', 'hit']]], ['공유할 항목 검토하기', [['row', '{me} 하나만 있음', 'look'], ['button', '저장', 'hit']]]],
    ok: '이음이 어느 계정인지 보여 주고, 맞는지 묻습니다.',
    help: [['다른 계정이 보여요', '저장하지 말고, 인스타그램에서 내 계정으로 바꾼 뒤 다시 누르세요.', 'https://www.instagram.com/'], ['주소가 잘못됐다는 화면이 나와요', '돌아올 주소가 저장되지 않은 것입니다.', 'ig-return'], ['구성이 없다거나 잘못됐대요', '‘구성 ID’를 다시 복사해 넣으세요.', 'ig-keys']] },
  // 여기부터 두 단계는 로그인이 안 될 때만 쓴다.
  'ig-token': { title: '토큰 만들기', keep: true,
    do: ['‘2. 액세스 토큰 생성’을 펼치고, 내 아이디 줄의 ‘토큰 생성’을 누르세요', '새 창에서 ‘Instagram으로 계속하기’를 누르세요', '내 계정 하나만 보이면 ‘저장’을 누르세요'],
    note: '열기 전에 그림 3개를 먼저 보세요. 토큰은 이음이 글을 올릴 때 쓰는 열쇠입니다.',
    stop: '다른 계정이 보이면 저장하지 말고 창을 닫으세요. 인스타그램에서 내 계정으로 바꾼 뒤 ‘토큰 생성’을 다시 누르세요.',
    open: ['토큰 화면 열기', contentUnified], next: '‘토큰 생성됨’이 보입니다',
    mock: [['토큰 화면', [['row', '1. 앱 구성 · 마지막에 만든 것이 선택됨', 'look'], ['row', '2. 액세스 토큰 생성 · 더 보기', 'hit'], ['row', '{me} · 토큰 생성', 'hit']]], ['새로 뜬 창', [['button', '내 이름(으)로 계속하기', 'no'], ['button', 'Instagram으로 계속하기', 'hit']]],
      ['공유할 항목 검토하기', [['row', '{me} 하나만 있음', 'look'], ['button', '저장', 'hit']]]],
    ok: '‘토큰 생성됨’이라고 적힌 상자가 뜹니다. 이 상자와 탭은 닫지 마세요.',
    help: [['‘토큰 생성’이 안 보여요', '왼쪽에서 ‘API setup with Unified login’을 누르고 2번 칸을 펼치세요. 표는 오른쪽으로 밀 수 있습니다.'], ['눌러도 창이 안 떠요', '안 쓰는 탭을 닫고 다시 누르세요. 주소창 끝에 팝업 차단 표시가 있으면 눌러서 허용하세요.'], ['내 아이디가 표에 없어요', '초대를 아직 수락하지 않은 것입니다.', 'ig-accept']] },
  'ig-paste': { title: '토큰 붙여 넣기', keep: true, secret: true,
    do: ['‘토큰 생성됨’ 상자에서 ‘이해합니다’에 체크하고 ‘복사’를 누르세요', '이음 칸에 붙여 넣고 ‘연결하기’를 누르세요'],
    next: '연결하기', fields: [['token', '토큰']],
    mock: [['토큰 생성됨', [['check', '이해합니다', 'hit'], ['button', '복사', 'hit']]]],
    ok: '이음이 어느 계정인지 보여 주고, 맞는지 묻습니다.',
    help: [['‘복사’가 안 눌려요', '바로 위 ‘이해합니다’에 먼저 체크하세요.'], ['상자를 닫아 버렸어요', '토큰은 한 번만 보입니다. ‘토큰 생성’부터 다시 하세요.', 'ig-token'], ['상자의 이름이 이상해요', '그 이름은 믿지 마세요. 이음이 보여 주는 이름이 진짜입니다.']] },

  'th-perm': { title: '글쓰기 권한 더하기',
    do: ['‘threads_content_publish’ 줄의 ‘추가’를 누르세요', '‘threads_manage_insights’ 줄의 ‘추가’를 누르세요'], words: ['threads_content_publish', 'threads_manage_insights'],
    open: ['권한 화면 열기', '{app}/use_cases/customize/permissions/?use_case_enum=THREADS_API'], next: '둘 다 ‘옵션’으로 보입니다',
    mock: [['권한 및 기능', [['row', 'threads_content_publish · 추가', 'hit'], ['row', 'threads_manage_insights · 추가', 'hit']]]],
    ok: '두 줄의 ‘추가’가 ‘옵션’으로 바뀝니다.',
    help: [['비슷한 이름이 많아요', '이름을 복사해 Ctrl+F로 찾으세요. 나머지는 그대로 두세요.'], ['처음부터 ‘옵션’이에요', '이미 된 것입니다. 다음으로 가세요.'], contentUsecase('Threads API 액세스')] },
  'th-invite': { title: '나를 테스터로 초대하기', keep: true,
    do: ['이음 칸에 내 아이디를 적고 ‘복사’를 누르세요', '메타에서 ‘사람 추가’ → 맨 아래 ‘Threads 테스터’를 고르세요', '아이디를 붙여 넣고 내 계정을 골라 ‘추가’를 누르세요'],
    note: '공개 계정만 됩니다. 2027년 3월 22일부터는 18세 이상이어야 합니다.',
    open: ['역할 화면 열기', '{app}/roles/roles/'], next: '‘대기 중’이 보입니다', fields: [['me', '내 쓰레드 아이디']],
    mock: [['사람 추가', [['radio', '테스터', 'no'], ['radio', 'Threads 테스터', 'hit'], ['field', '{me}', 'hit'], ['button', '추가', 'hit']]]],
    ok: '‘Threads 테스터’ 줄에 ‘대기 중’이 보입니다.',
    help: [['‘Threads 테스터’가 없어요', '창 맨 아래 ‘추가 역할’에 있습니다. 그냥 ‘테스터’는 아닙니다.'], ['비슷한 아이디가 여러 개예요', '사진을 보고 고르세요. 밑줄(_) 하나만 달라도 남의 계정입니다.'], ['내 아이디가 이미 있어요', '‘대기 중’이 보이면 수락이 남았습니다. 위의 단추로 넘어가세요. 안 보이면 수락까지 끝났으니 아래로 가세요.', 'th-return']] },
  'th-accept': { title: '쓰레드에서 수락하기',
    do: ['‘초대’를 누르세요', '내 앱 이름 옆의 ‘수락’을 누르세요'],
    open: ['쓰레드 초대 화면 열기', 'https://www.threads.com/settings/website_permissions/'], next: '수락했습니다',
    mock: [['웹사이트 권한', [['tab', '초대', 'hit'], ['text', '내 앱 이름'], ['button', '거절', 'no'], ['button', '수락', 'hit']]]],
    ok: '메타 역할 화면을 새로 고치면 ‘대기 중’이 사라져 있습니다.',
    help: [['초대가 없어요', '위쪽 ‘초대’를 한 번 더 누르세요. 그래도 없으면 다른 계정으로 열린 것입니다.'], ['‘거절’을 눌렀어요', '초대를 한 번 더 보내세요.', 'th-invite'], ['공개 계정인지 모르겠어요', '쓰레드 설정에서 ‘비공개 프로필’이 꺼져 있으면 공개입니다.']] },
  'th-return': { title: '돌아올 주소 넣기', keep: true, back: true,
    do: ['이음에서 ‘주소 복사’를 누르세요', '메타의 ‘리디렉션 콜백 URL’에 붙여 넣고 Enter를 누르세요', '‘저장’을 누르세요'],
    open: ['쓰레드 설정 열기', '{app}/use_cases/customize/settings/?use_case_enum=THREADS_API'], next: '저장했습니다',
    mock: [['설정', [['field', '리디렉션 콜백 URL', 'hit'], ['field', '제거 콜백 URL', 'no'], ['field', '삭제 콜백 URL', 'no'], ['button', '저장', 'hit']]]],
    ok: '주소에 ×표가 붙고 ‘변경 저장됨’이 보입니다.',
    help: [['×표가 안 생겨요', '붙여 넣은 다음 Enter를 누르세요.'], ['비슷한 칸이 세 개예요', '‘리디렉션 콜백 URL’에만 넣으세요. 나머지는 비워 둡니다.']] },
  'th-keys': { title: 'Threads 번호 두 개 넣기', secret: true,
    do: ['같은 화면의 ‘Threads 앱 ID’를 복사해 넣으세요', '‘Threads 앱 시크릿 코드’ 옆 ‘보기’를 누르고 복사해 넣으세요'],
    open: ['쓰레드 설정 열기', '{app}/use_cases/customize/settings/?use_case_enum=THREADS_API'], next: '저장하고 다음', fields: [['th-id', 'Threads 앱 ID'], ['secret', 'Threads 앱 시크릿 코드']],
    mock: [['설정', [['row', 'Threads 앱 ID', 'hit', '복사하기'], ['row', 'Threads 앱 시크릿 코드 · 보기', 'hit']]]],
    ok: '이음이 두 값의 짝을 확인하고 다음으로 넘어갑니다.',
    help: [['점으로만 보여요', '‘보기’를 먼저 누르세요. 비밀번호를 물으면 메타 화면에만 넣으세요.'], ['짝이 안 맞는대요', '이름에 ‘Threads’가 붙은 두 값인지 보세요. 그냥 ‘앱 ID’는 다른 번호입니다.']] },
  'th-login': { title: '쓰레드로 로그인하기',
    do: ['‘쓰레드로 로그인’을 누르세요', '열린 화면의 계정이 내 계정인지 보세요', '맞으면 허락하세요. 이음으로 저절로 돌아옵니다'],
    next: '쓰레드로 로그인',
    // 쓰레드 로그인 창에는 계정을 고르는 칸이 없고, 메타도 그런 값을 주지 않는다. 그래서 가기 전에 여기서 고르게 한다.
    pick: { say: '쓰레드 창에는 이 브라우저에 켜져 있는 계정 하나만 나옵니다. 회사 계정처럼 다른 계정이 켜져 있으면 먼저 바꾸세요.',
      do: ['‘쓰레드에서 계정 바꾸기’를 누르세요', '≡(더 보기)에서 ‘프로필 전환’이 보이면 내 계정을 고르고, 없으면 ‘로그아웃’을 누르세요', '이 창으로 돌아와 ‘쓰레드로 로그인’을 누르세요. 로그인 화면이 나오면 내 계정으로 로그인하세요'],
      open: ['쓰레드에서 계정 바꾸기', 'https://www.threads.com/'] },
    mock: [['쓰레드 화면', [['row', '{me}', 'look']]]],
    ok: '이음이 어느 계정인지 보여 주고, 맞는지 묻습니다.',
    help: [['다른 계정이 보여요', '허락하지 말고, 위 ‘계정 고르기’대로 쓰레드에서 내 계정으로 바꾼 뒤 다시 누르세요.', 'https://www.threads.com/'], ['주소가 잘못됐다는 화면이 나와요', '돌아올 주소가 저장되지 않은 것입니다.', 'th-return']] },

  'fb-perm': { title: '글쓰기 권한 더하기',
    do: ['‘pages_manage_posts’ 줄의 ‘추가’를 누르세요', '‘pages_read_engagement’ 줄의 ‘추가’를 누르세요'], words: ['pages_manage_posts', 'pages_read_engagement'],
    open: ['권한 화면 열기', '{app}/use_cases/customize/permissions/?use_case_enum=PAGES_API'], next: '둘 다 ‘옵션’으로 보입니다',
    mock: [['권한 및 기능', [['row', 'pages_manage_posts · 추가', 'hit'], ['row', 'pages_read_engagement · 추가', 'hit']]]],
    ok: '두 줄의 ‘추가’가 ‘옵션’으로 바뀝니다.',
    help: [['눌렀는데 그대로예요', '다른 곳에도 추가된다는 창이 떠 있는지 보고, 확인하세요.'], ['비슷한 이름이 많아요', '이름을 복사해 Ctrl+F로 찾으세요. 나머지는 그대로 두세요.'], contentUsecase('페이지의 모든 부분 관리')] },
  'fb-return': contentReturnStep,
  'fb-secret': { title: '앱 시크릿 코드 넣기', secret: true,
    do: ['맨 위 ‘앱 시크릿 코드’ 옆 ‘보기’를 누르세요', '나온 글자를 복사해 이음 칸에 넣으세요'],
    open: ['앱 기본 설정 열기', '{app}/settings/basic/'], next: '저장하고 다음', fields: [['secret', '앱 시크릿 코드']],
    mock: [['기본 설정', [['row', '앱 시크릿 코드 · 보기', 'hit'], ['row', 'Threads 앱 시크릿 코드 · 보기', 'no']]]],
    ok: '이음이 앱과 짝이 맞는지 확인하고 다음으로 넘어갑니다.',
    help: [['점으로만 보여요', '‘보기’를 먼저 누르세요. 비밀번호를 물으면 메타 화면에만 넣으세요.'], ['시크릿 코드가 두 개예요', '위쪽 ‘앱 시크릿 코드’입니다. ‘Threads’가 붙은 것은 쓰레드용입니다.']],
    have: { title: '시크릿은 이미 있습니다', secret: false,
      do: ['‘저장된 것으로 계속’을 누르세요'], open: null, next: '저장된 것으로 계속', fields: [],
      mock: [['이음', [['text', '앱 시크릿 코드 · 이음에 있음', 'look']]]],
      help: [['앱을 새로 만들었어요', '앱 주소부터 다시 넣으세요. 그러면 새 시크릿 코드를 묻습니다.', 'address']] } },
  'fb-login': { title: '내 페이지만 고르기',
    do: ['‘페이스북으로 로그인’을 누르고, 처음 화면에서 ‘계속’을 누르세요', '‘현재 페이지에만 옵트 인’을 고르세요', '내 페이지에만 체크하고 끝까지 넘어가세요'],
    note: '로그인하기 전에 그림을 먼저 보세요. 처음에는 모든 페이지가 골라져 있습니다.',
    next: '페이스북으로 로그인',
    mock: [['페이지 선택', [['radio', '모든 현재 및 향후 페이지에 옵트 인', 'no'], ['radio', '현재 페이지에만 옵트 인', 'hit'], ['check', '내 페이지', 'hit'], ['check', '회사 페이지', 'no']]]],
    ok: '이음이 페이지 이름을 보여 주고, 맞는지 묻습니다.',
    help: [['내 페이지가 없어요', '개인 프로필에는 올릴 수 없습니다. 페이스북에서 페이지를 먼저 만드세요.'], ['페이지 고르는 화면이 안 나와요', '전에 고른 것이 남아 있습니다. 페이스북 설정의 ‘비즈니스 통합’에서 내 앱의 ‘보기 및 수정하기’를 누르세요.', 'https://www.facebook.com/settings/?tab=business_tools'], ['주소가 잘못됐다는 화면이 나와요', '돌아올 주소가 저장되지 않은 것입니다.', 'fb-return']] },

  // X 공식 문서(docs.x.com, 2027년 1월)에 적힌 이름이다. 실제 화면은 아직 열어 보지 못했다.
  'x-app': { title: 'X 개발자 앱 만들기', keep: true,
    do: ['글을 올릴 X 계정으로 들어가 개발자 가입을 마치세요', '‘Apps’에서 새 앱을 만드세요. 이름 예: 내 이음', '‘Credits’에서 쓸 만큼만 충전하세요'],
    note: 'X는 글마다 요금을 받습니다. 2027년 1월 기준 0.015달러, 주소가 든 글은 0.2달러입니다.',
    open: ['X 개발자 화면 열기', 'https://console.x.com/'], next: '만들었습니다', skip: ['앱이 이미 있습니다', 'x-auth'],
    mock: [['Apps', [['button', 'Create App', 'hit'], ['field', '앱 이름', 'hit']]], ['Credits', [['button', '충전', 'hit'], ['text', '자동 충전은 꺼 두기', 'look']]]],
    ok: '앱 목록에 방금 만든 앱이 보입니다.',
    help: [['얼마를 충전하나요', '하루 한 건이면 한 달에 0.5달러쯤입니다. 금액과 결제는 직접 정하세요.'], ['영어로만 나와요', '브라우저의 번역을 켜도 됩니다. 단추 자리는 같습니다.'], ['다른 계정으로 들어갔어요', 'X에서 내 계정으로 바꾼 뒤 다시 여세요.', 'https://x.com/']] },
  'x-auth': { title: '글쓰기 허락과 돌아올 주소 정하기', keep: true, back: true,
    do: ['‘User authentication settings → Set up’에서 ‘Read and write’와 ‘Web App’을 고르세요', '이음에서 ‘주소 복사’를 누르고 ‘Callback URI’에 붙여 넣으세요', '‘Website URL’에 내 블로그나 X 프로필 주소를 적고 저장하세요'],
    open: ['X 개발자 화면 열기', 'https://console.x.com/'], next: '저장했습니다',
    mock: [['App permissions', [['radio', 'Read', 'no'], ['radio', 'Read and write', 'hit'], ['radio', 'Read and write and Direct message', 'no']]], ['Type of App', [['radio', 'Native App', 'no'], ['radio', 'Web App, Automated App or Bot', 'hit']]],
      ['App info', [['field', 'Callback URI / Redirect URL', 'hit'], ['field', 'Website URL', 'hit'], ['button', 'Save', 'hit']]]],
    ok: '‘Client ID’와 ‘Client Secret’이 보입니다. 이 창은 닫지 마세요.',
    help: [['‘Set up’이 안 보여요', '앱 이름을 먼저 누르세요. 이미 정했으면 ‘Edit’로 보입니다.'], ['주소를 안 받아요', '빈칸 없이 그대로 붙여 넣었는지 보세요. 한 글자만 달라도 로그인이 안 됩니다.']] },
  'x-keys': { title: '번호 두 개 넣기', secret: true, keep: true,
    do: ['‘Client ID’를 복사해 넣으세요', '‘Client Secret’을 복사해 넣으세요'],
    note: '한 번만 넣으면 됩니다. 다음부터는 로그인 단추만 누릅니다.',
    open: ['X 개발자 화면 열기', 'https://console.x.com/'], next: '저장하고 다음', fields: [['x-id', 'Client ID'], ['x-secret', 'Client Secret']],
    mock: [['OAuth 2.0 Client ID and Client Secret', [['row', 'Client ID', 'hit', '복사하기'], ['row', 'Client Secret', 'hit', '복사하기'], ['row', 'API Key · Bearer Token', 'no']]]],
    ok: '다음 단계로 넘어갑니다. 두 값이 맞는지는 로그인할 때 확인됩니다.',
    help: [['창을 닫아 버렸어요', 'Client Secret은 한 번만 보입니다. 앱의 ‘Keys and tokens’에서 새로 만들어 넣으세요.'], ['비슷한 값이 많아요', '이름이 ‘Client ID’, ‘Client Secret’인 것만 씁니다. ‘API Key’와 ‘Bearer Token’은 아닙니다.']] },
  'x-login': { title: 'X로 로그인하기',
    do: ['‘X로 로그인’을 누르세요', '열린 화면의 계정이 내 계정인지 보세요', '맞으면 허락하세요. 이음으로 저절로 돌아옵니다'],
    stop: '다른 계정이 보이면 허락하지 말고 이음으로 돌아오세요. X에서 내 계정으로 바꾼 뒤 다시 누르세요.',
    next: 'X로 로그인',
    mock: [['X 화면', [['row', '{me}', 'look'], ['button', 'Authorize app', 'hit']]]],
    ok: '이음이 어느 계정인지 보여 주고, 맞는지 묻습니다.',
    help: [['문제가 생겼다는 화면이 나와요', '돌아올 주소나 권한이 저장되지 않은 것입니다.', 'x-auth'], ['돌아왔는데 연결이 안 됐어요', 'Client ID와 Client Secret을 다시 복사해 넣으세요.', 'x-keys'], ['다른 계정이 보여요', 'X에서 내 계정으로 바꾼 뒤 다시 누르세요.', 'https://x.com/']] },

  // 2026년 12월에 실제 메타 화면에서 확인한 이름이다. 약관이나 심사는 묻지 않았다.
  'fb-live-url': { title: '메타에 안내 주소 넣기', icon: true,
    do: ['‘개인정보처리방침 URL’ 칸에 이음이 주는 첫 주소를 붙여 넣으세요', '칸 밖을 한 번 누르세요', '화면 맨 밑에 나온 ‘Save changes’를 누르세요'],
    note: '꼭 필요한 것은 개인정보처리방침 주소 하나입니다. ‘앱 시크릿 코드’ 옆의 ‘보기’는 누르지 마세요.',
    mine: [['개인정보처리방침 URL', '/privacy'], ['데이터 삭제 안내 URL (넣으면 좋음)', '/privacy#erase']],
    open: ['앱 기본 설정 열기', '{app}/settings/basic/'], next: '저장했습니다',
    mock: [['앱 설정 → 기본 설정', [['row', '앱 시크릿 코드 · 보기', 'no'], ['field', '개인정보처리방침 URL', 'hit'], ['button', 'Save changes', 'hit']]]],
    ok: '‘변경 저장됨’이라고 나옵니다.',
    help: [['저장 단추가 안 보여요', '칸 밖의 빈 곳을 누르면 맨 아래에 나옵니다. 한국어 화면에서도 이 단추는 영어로 ‘Save changes’입니다.'],
      ['데이터 삭제 주소는 어디에 넣나요', '‘사용자 데이터 삭제’ 목록에서 ‘데이터 삭제 안내 URL’을 고르고 붙여 넣으세요. 비워 두어도 게시됩니다.'],
      ['앱 아이콘도 넣어야 하나요', '비워 두어도 됩니다. JPG·GIF·PNG, 5MB 이하만 됩니다. 이음 그림을 내려받아 넣어도 됩니다.']] },
  'fb-live-go': { title: '메타 앱 게시하기',
    do: ['‘모든 필수 앱 설정이 완료되었습니다’가 보이는지 보세요', '오른쪽 아래의 ‘게시’를 누르세요', '‘앱이 게시되었습니다’ 창에서 ‘완료’를 누르세요'],
    open: ['게시 화면 열기', '{app}/go_live/'], next: '게시했습니다',
    mock: [['게시', [['text', '모든 필수 앱 설정이 완료되었습니다', 'look'], ['button', '게시', 'hit']]], ['새로 뜬 창', [['text', '앱이 게시되었습니다', 'look'], ['button', '완료', 'hit']]]],
    ok: '앱 목록의 내 앱에 ‘모드: 라이브됨’이 보입니다.',
    help: [['‘게시’가 안 눌려요', '개인정보처리방침 주소가 아직 저장되지 않은 것입니다.', 'fb-live-url'], ['되돌리고 싶어요', '같은 자리의 ‘게시 취소’를 누르세요.'], ['다른 것을 더 물어봐요', '2026년 12월에는 묻지 않았습니다. 메타가 바뀐 것일 수 있으니 읽어 보고 직접 정하세요.']] },
  'fb-live-see': { title: '다른 사람에게도 보이는지 보기',
    do: ['‘내 페이지 열기’의 주소를 로그아웃한 창(시크릿 창)에서 여세요', '이음이 올린 글이 있는지 보세요'],
    open: ['내 페이지 열기', '{page}'], next: '보여요',
    mock: [['로그아웃한 창', [['text', '내 페이지'], ['row', '이음이 올린 글', 'look']]]],
    ok: '로그인하지 않아도 글이 보입니다.',
    help: [['아직 안 보여요', '앱 목록에 ‘모드: 라이브됨’이 보이는지 확인하세요. 아니면 게시를 다시 하세요.', 'fb-live-go'], ['페이지가 안 열려요', '페이스북에서 페이지가 공개로 되어 있는지 보세요.']] },
};
const contentNeed = { instagram: '프로페셔널 계정만 됩니다.', threads: '공개 계정만 됩니다.', facebook: '페이지에만 올릴 수 있습니다. 개인 프로필은 안 됩니다.', x: '글을 올릴 때마다 X에 요금을 조금 냅니다.' };
// 그림의 표시. 글자를 적는 칸은 ‘누르기’ 대신 ‘넣기’라고 한다.
const contentMark = (kind, m, say) => say || (kind === 'field' && { hit: '넣기', no: '비워 두기' }[m]) || { hit: '누르기', no: '누르지 않기', look: '확인' }[m];
// 지금 보여 줄 단계. 시크릿 코드가 이미 있으면 묻지 않는 모습으로 바꾼다.
const contentStep = (step) => (contentSteps[step].have && contentApps?.includes(contentMemo().app) ? { ...contentSteps[step], ...contentSteps[step].have } : contentSteps[step]);
const contentPanel = (panels, title, i) => (panels.length > 1 ? i + 1 + '. ' : '') + title;
const contentMockText = (panels) => panels.map(([title, rows], i) => contentPanel(panels, title, i) + ': ' + rows.map(([kind, text, m, say]) => text + (m ? ' (' + contentMark(kind, m, say) + ')' : '')).join(', ')).join('. ');
// 그림이 없는 곳(비서에게 물어볼 말)에서는 그림 내용을 글로 붙인다.
const contentDo = (s) => s.do.join('. ') + '.' + (s.do.some((x) => x.includes('그림')) ? ' 그림 내용 → ' + contentMockText(s.mock) + '.' : '');
// 사용 안내에도 같은 순서를 그림과 함께 보여 준다. 메타 세 곳이 똑같이 하는 앱 만들기는 한 번만 적는다.
const contentGuide = () => {
  const both = contentPath.instagram.filter((k) => ['threads', 'facebook'].map((c) => contentPath[c]).every((path) => path.includes(k)));
  const part = (title, need, steps) => `<details class="guide-extra"><summary>${title}</summary>${need ? `<p>${need}</p>` : ''}<ol class="hp-walk">${steps.map((k) =>
    `<li><b>${h(contentSteps[k].title)}</b><ul>${contentSteps[k].do.map((x) => `<li>${h(x)}</li>`).join('')}</ul>${contentMock(contentSteps[k].mock)}</li>`).join('')}</ol></details>`;
  return '<p>콘텐츠 → 계정 연결에서 ‘연결하기’를 누르면 아래 그림이 하나씩 나옵니다. 간단히 그린 것이라 실제 화면과 글자가 조금 다를 수 있습니다.</p>' +
    part('먼저 한 번만 · 메타 앱 만들기', '인스타그램·쓰레드·페이스북에 같이 씁니다. X는 따로 만듭니다.', both) +
    Object.entries(contentPath).map(([c, path]) => part(contentShort[c] + ' 연결하기', contentNeed[c], path.filter((k) => !both.includes(k)))).join('') +
    part('인스타그램 로그인이 안 될 때', '토큰을 만들어 붙여 넣어도 연결됩니다.', contentToken) +
    part('페이스북 글이 나에게만 보일 때', '메타 앱을 공개하면 다른 사람에게도 보입니다. 연결을 마친 뒤에 하세요.', contentLive);
};
// 메타 화면을 간단히 그린 그림. 표시마다 글자를 붙여 색만으로 구분하지 않는다. 메타 로고와 캡처는 쓰지 않는다.
const contentMock = (panels, me) => {
  const t = (s) => h(s.replaceAll('{me}', me ? '@' + me : '내 계정'));
  return `<div class="ct-mock" role="img" aria-label="그림. ${t(contentMockText(panels))}">${panels.map(([title, rows], i) => `<div class="m-panel"><b class="m-title">${t(contentPanel(panels, title, i))}</b>${rows.map(([kind, text, m, say]) =>
    `<div class="m-item m-${kind}${m ? ' is-' + m : ''}"><span>${t(text)}</span>${m ? `<em>${contentMark(kind, m, say)}</em>` : ''}</div>`).join('')}</div>`).join('')}</div><small>간단히 그린 그림입니다. 실제 화면과 글자가 조금 다를 수 있습니다.</small>`;
};
// 붙여 넣은 것이 무엇인지 모양만 보고 가린다. 판정은 메타가 한다.
const contentKind = (raw) => {
  const s = String(raw).trim(), app = /developers\.facebook\.com\/apps\/(\d{5,32})/.exec(s)?.[1];
  if (app) return ['app', app];
  if (/^\d{5,32}$/.test(s)) return ['number', s];
  if (/^[\da-f]{32}$/i.test(s)) return ['secret', s];
  if (/^[•●∙*·.]{4,}$/.test(s)) return ['dots', ''];
  if (/^https?:\/\//.test(s)) return ['url', s];
  if (/^[A-Za-z0-9_|.-]{40,4096}$/.test(s)) return ['token', s];
  return ['other', s];
};
function contentWrong(want, [kind, value], app) {
  if (want === 'x-id') return /^[\w-]{15,80}$/.test(value) ? '' : value ? 'Client ID가 아닙니다. 다시 복사하세요.' : 'Client ID를 붙여 넣으세요.';
  if (want === 'x-secret') return /^[\w-]{30,120}$/.test(value) ? '' : value ? 'Client Secret이 아닙니다. 가려진 점이나 빈칸이 섞이지 않았는지 보세요.' : 'Client Secret을 붙여 넣으세요.';
  if (want === 'app') return ['app', 'number'].includes(kind) ? '' : ['secret', 'token', 'dots'].includes(kind) ? '이건 비밀 값입니다. 여기에는 주소창의 주소를 넣으세요.'
    : !value ? '주소를 붙여 넣으세요.' : '앱을 누르기 전 주소입니다. 내 앱을 누른 다음 주소를 복사하세요.';
  if (want === 'config') return kind !== 'number' ? (['secret', 'dots', 'token'].includes(kind) ? '이건 번호가 아닙니다. ‘구성 ID’를 복사하세요.' : '구성 ID는 숫자입니다.') : value === app ? '이건 ‘앱 ID’입니다. ‘구성 ID’를 복사하세요.' : '';
  if (want === 'th-id') return kind !== 'number' ? 'Threads 앱 ID는 숫자입니다.' : value === app ? '이건 그냥 ‘앱 ID’입니다. ‘Threads 앱 ID’를 복사하세요.' : '';
  if (want === 'secret') return kind === 'secret' ? '' : kind === 'dots' ? '점만 복사됐습니다. ‘보기’를 먼저 누르세요.' : kind === 'number' ? '이건 번호입니다. ‘시크릿 코드’ 옆의 ‘보기’를 누르세요.'
    : !value ? '시크릿 코드를 붙여 넣으세요.' : value.length === 32 ? '시크릿 코드는 숫자와 a~f로 된 32글자입니다. 다시 복사하세요.' : `시크릿 코드는 32글자입니다. 지금은 ${value.length}글자입니다.`;
  if (want === 'token') return kind === 'token' ? '' : kind === 'number' ? '이건 번호입니다. ‘토큰 생성됨’ 상자에서 ‘복사’를 누르세요.' : kind === 'secret' ? '이건 시크릿 코드입니다. 토큰은 훨씬 깁니다.'
    : kind === 'other' && !value ? '토큰을 붙여 넣으세요.' : '토큰이 아닙니다. ‘토큰 생성됨’ 상자에서 ‘복사’를 다시 누르세요.';
  return '';
}
// 프로필 주소나 @를 붙여 넣어도 아이디만 남긴다. 예: https://www.instagram.com/My_Shop/ → my_shop
function contentMe(raw) {
  const s = String(raw ?? '').replace(/[\s\u200b-\u200f\u2060]+/g, '').replace(/^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram\.com|threads\.(?:com|net)|x\.com|twitter\.com)\//i, '').replace(/^@/, '').split(/[/?#]/)[0].toLowerCase();
  return /^[a-z0-9._]{1,30}$/.test(s) ? s : '';
}

// 이 기기에 30일 동안 남기는 것: 앱 번호, 내 아이디, 하던 단계. 토큰·시크릿·Threads 앱 ID는 절대 넣지 않는다.
let contentKept = null; // 저장소를 쓸 수 없을 때만 이 화면에서 기억한다
function contentMemo() {
  let x = contentKept;
  try { x ??= JSON.parse(localStorage.getItem('ieum-connect')); } catch {}
  if (!x || typeof x !== 'object' || !(now() - x.t < 30 * 86400)) x = {};
  const only = (list, ok) => Object.fromEntries(Object.keys(contentPath).filter((c) => typeof list?.[c] === 'string' && ok(c, list[c])).map((c) => [c, list[c]]));
  return { app: /^\d{5,32}$/.test(x.app) ? String(x.app) : '', me: only(x.me, (c, v) => contentMe(v) === v), at: only(x.at, (c, v) => contentOrder(c).includes(v)), open: Object.keys(contentPath).includes(x.open) ? x.open : null };
}
function contentRemember(change) {
  const { app, me, at, open } = { ...contentMemo(), ...change }, x = { app, me, at, open, t: now() };
  try { localStorage.setItem('ieum-connect', JSON.stringify(x)); contentKept = null; } catch { contentKept = x; }
}
const contentRememberAt = (channel, step, open) => contentRemember({ at: { ...contentMemo().at, [channel]: step }, open });

// 하고 있는 안내. 옮길 때마다 새로 만들어, 늦게 온 답이 지금 화면을 바꾸지 않게 한다.
let contentWalk = null; // { channel, view: 'step'|'confirm'|'done', step, next: 다음에 갈 단계들, say, later, pages, check, bad, fresh }
let contentWalkTime = 0; // 안내 화면이 바뀐 때
let contentGoing = 0; // 메타 로그인으로 떠난 때
let contentApps = null; // 시크릿 코드가 이음에 있는 메타 앱의 번호들. 아직 묻지 않았으면 null
let contentPasted = false; // 이 화면에서 토큰을 붙여 넣었다
const contentLinked = (channel) => contentView?.accounts.find((a) => a.channel === channel);
// 로그인 단추 하나로 이을 수 있는지. 인스타그램은 저장한 앱에 구성 번호까지 있어야 한다.
const contentReady = (a) => !!(a?.channel === 'instagram' ? a.login : a?.client);
// 다시 연결할 때 갈 단계. 저장한 앱이 있으면 로그인만 하면 된다. 토큰으로 연결했던 인스타그램은 권한과 구성이 이미 있다.
const contentAgain = (a) => contentPath[a.channel].at(contentReady(a) ? -1 : a.channel === 'x' ? 0 : a.channel === 'instagram' ? -3 : 2);
const contentOldWay = (a) => a.channel === 'instagram' && !!a.expires_at && !contentReady(a); // 예전 앱에는 통합 로그인 화면이 없다
function contentWalkFirst(a) {
  const path = contentPath[a.channel], at = contentMemo().at[a.channel];
  if (a.choose) return 'confirm';
  if (a.problem) return contentAgain(a);
  if (at) return at.endsWith('-login') && !contentReady(a) ? path.at(-2) : at;
  return contentReady(a) ? path.at(-1) : path[0];
}
// 이음에 있는 메타 앱의 번호를 한 번만 묻는다. 시크릿 코드는 오지 않는다.
async function contentAppsAsk(channel) {
  if (contentApps) return;
  const r = await api('content', { action: 'account', channel, op: 'app' }).catch(() => null);
  if (!r) return;
  contentApps = (Array.isArray(r.apps) ? r.apps : []).map(String);
  if (!contentMemo().app && /^\d{5,32}$/.test(r.app)) contentRemember({ app: String(r.app) });
}
// 메타 바로가기에 쓸 앱 번호. 기기에 없을 때만 서버에 묻는다.
async function contentApp(channel) {
  if (!contentMemo().app) await contentAppsAsk(channel);
  return contentMemo().app;
}
function contentWalkShow() {
  contentPaint();
  const box = document.querySelector('.ct-walk');
  const at = box?.querySelector('form input') || box?.querySelector('h3');
  at?.focus({ preventScroll: true });
  at?.select?.(); // 채워진 칸에 붙여 넣으면 옛 값이 바뀌게 한다
  box?.scrollIntoView?.({ block: 'start' });
}
function contentWalkSet(w) {
  contentWalk = { next: [], ...w };
  contentWalkTime = Date.now();
  contentWalkShow();
  return contentWalk;
}
// anew: 권한이 빠져 구성부터 새로 만들러 가는 길
async function contentWalkGo(channel, step, { next = [], say = '', anew = false } = {}) {
  const w = contentWalk;
  let later = '';
  if (step.endsWith('-login') && !contentReady(contentLinked(channel))) step = contentPath[channel].at(-2);
  // 앱 번호가 있어야 여는 화면이면 주소부터 받고, 하려던 단계로 간다.
  if (contentSteps[step].open?.[1].startsWith('{app}') && !(await contentApp(channel))) [step, next, say, later] = ['address', [step, ...next], '', say];
  // 다른 곳을 연결할 때 넣은 시크릿 코드가 있으면 다시 묻지 않는다.
  if (contentSteps[step].have && contentView.accounts.some((a) => !['threads', 'x'].includes(a.channel) && contentReady(a))) await contentAppsAsk(channel);
  if (contentWalk !== w) return;
  const at = (['app', 'address'].includes(step) && next[0]) || step;
  if (!contentLive.includes(at)) contentRememberAt(channel, at, channel);
  contentWalkSet({ channel, view: 'step', step, next, say, later, anew });
}
function contentWalkNext(w) {
  const path = contentPathOf(w.channel, w.step), next = [...w.next], on = path[path.indexOf(w.step) + 1];
  // 로그인해 본 적이 있으면 돌아올 주소는 이미 들어 있다.
  const step = w.step === 'app' ? 'address' : next.shift() ?? (on === 'ig-return' && contentReady(contentLinked(w.channel)) ? 'ig-keys' : on);
  if (step) return contentWalkGo(w.channel, step, { next, say: w.later, anew: w.anew });
}
async function contentWalkOpen(channel, restart = false) {
  const a = contentLinked(channel), w = contentWalk;
  if (!a) return;
  let step = restart && !a.choose ? contentPath[channel][0] : contentWalkFirst(a);
  if (step === 'confirm') return contentConfirm(channel);
  // 앱 번호를 알면 앱 만들기와 주소는 건너뛴다.
  if (['app', 'address'].includes(step) && (await contentApp(channel))) step = contentPath[channel][2];
  if (contentWalk === w) return contentWalkGo(channel, step);
}
// 서버가 준 새 상태를 쓴다. 주지 않으면 새로 읽는다.
async function contentTake(r) {
  if (!Array.isArray(r?.channels)) return contentLoad().catch(() => {});
  contentSaves++; // 읽고 있던 옛 답은 버린다
  contentView = { ...contentView, accounts: r.channels };
}
async function contentConfirm(channel) {
  const a = contentLinked(channel);
  if (a?.connected && !a.choose) return contentDone(channel, true);
  contentRemember({ open: channel });
  const w = contentWalkSet({ channel, view: 'confirm' });
  try {
    const r = await api('content', { action: 'account', channel, op: 'pages' });
    w.pages = Array.isArray(r?.pages) ? r.pages : [];
  } catch (e) {
    Object.assign(w, { pages: [], bad: contentPlain(e).message });
  }
  if (contentWalk === w) contentWalkShow();
}
// 글을 올리지 않고 올릴 준비만 본다. fresh: 방금 연결했다
async function contentDone(channel, fresh = false) {
  contentRememberAt(channel, undefined, null);
  const w = contentWalkSet({ channel, view: 'done', fresh });
  let r = null;
  try { r = await api('content', { action: 'account', channel, op: 'check' }); } catch (e) { w.bad = contentPlain(e).message; }
  if (Array.isArray(r?.channels) || r?.why === 'link') await contentTake(r);
  if (channel === 'facebook') await contentApp(channel);
  w.check = { why: r && (r.why === null || ['link', 'write', 'full'].includes(r.why)) ? r.why : 'busy', left: Number.isInteger(r?.left) ? r.left : null };
  if (contentWalk === w) contentWalkShow();
  else contentPaint(); // 나간 뒤에 끊긴 것을 알았으면 카드에 보인다
}
async function contentWalkLogin(channel) {
  // 메타로 넘어가는 중에 또 누르면 앞의 로그인이 쓸모없어진다.
  if (Date.now() - contentGoing < 4000) return;
  contentRememberAt(channel, contentPath[channel].at(-1), channel);
  contentGoing = Date.now();
  const w = contentWalk;
  let r = null;
  try { r = await api('content', { action: 'account', channel, op: 'start' }); } finally { if (!r?.url || contentWalk !== w) contentGoing = 0; }
  if (r?.url && contentWalk === w) location.assign(r.url);
}
const contentAskText = (channel, s) => `이음에서 ${contentShort[channel]} 연결을 하다가 막혔어. 지금은 ‘${s.title}’ 단계야.
내가 할 일: ${contentDo(s)}${s.stop ? '\n조심할 것: ' + s.stop : ''}
이렇게 보이면 성공: ${s.ok}
지금 보이는 화면이 무엇인지 물어보고, 다음에 누를 곳을 하나만 알려 줘.
대신 누르거나 로그인하지 마. 토큰, 시크릿 코드, 비밀번호는 묻지 마.`.replaceAll('{me}', '내 계정');
const contentRoom = (channel) => /^https?:\/\/[^/]+/.exec(contentLinked(channel).redirect_uri)[0]; // 이 협업실의 주소
async function contentWalkCopy(w, what) {
  const s = contentStep(w.step);
  let text = what === 'back' ? contentLinked(w.channel).redirect_uri : what.startsWith('mine') ? contentRoom(w.channel) + s.mine[what.slice(4)][1] : what === 'ask' ? contentAskText(w.channel, s) : s.words?.[what];
  if (what === 'me') {
    const box = document.querySelector('.ct-walk [name="me"]');
    text = contentMeOf(w.channel, box?.value);
    if (box) box.value = text;
  }
  try { await navigator.clipboard.writeText(text); } catch { throw Error('복사하지 못했습니다. 글자를 직접 선택해 복사하세요.'); }
  toast('복사했습니다.');
}
function contentMeOf(channel, raw) {
  const me = contentMe(raw);
  if (!me) throw Object.assign(Error('아이디를 다시 보세요. 예: my_shop'), { field: 'me' });
  contentRemember({ me: { ...contentMemo().me, [channel]: me } });
  return me;
}
// 옛 구성으로 토큰을 만들면 더한 권한이 들어가지 않는다.
const contentAnew = { 'ig-config': '전에 만든 구성에는 이 권한이 없습니다. 새로 만드세요.', 'ig-keys': '방금 만든 구성의 번호를 넣으세요.', 'ig-token': '1번 칸에서 방금 만든 구성을 고르세요.' };
const contentRetry = { instagram: '이번에는 ‘Instagram으로 계속하기’를 누르세요. 내 이름이 적힌 단추는 다른 계정으로 갈 수 있습니다.', threads: '쓰레드에서 내 계정으로 바꾼 뒤 다시 로그인하세요.', facebook: '이번에는 내 페이지에만 체크하세요.', x: 'X에서 내 계정으로 바꾼 뒤 다시 로그인하세요.' };
async function contentWalkClick(b) {
  const w = contentWalk, what = b.dataset.ct.slice(5), channel = b.dataset.channel ?? w?.channel;
  if (what === 'open' || what === 'restart') return contentWalkOpen(channel, what === 'restart');
  if (what === 'check') return contentDone(channel, w?.fresh);
  if (what === 'login') return contentWalkLogin(channel);
  if (!w) return;
  if (what === 'exit') {
    contentWalk = null;
    contentWalkTime = Date.now();
    contentRemember({ open: null });
    contentPaint();
    const card = document.querySelector(`[data-account="${channel}"]`);
    card?.scrollIntoView?.({ block: 'nearest' });
    card?.querySelector('summary, button')?.focus({ preventScroll: true });
    return;
  }
  const path = contentOrder(channel, w.step);
  if (what === 'next') return contentWalkNext(w);
  if (what === 'back') {
    const to = path[path.indexOf(w.step) - 1];
    return to && contentWalkGo(channel, to, { next: to === 'app' ? w.next : [], anew: w.anew });
  }
  if (what === 'to') {
    // 도움말로 앞 단계에 다녀오면 하던 단계로 돌아온다. 끝낸 단계를 다시 하지 않게 한다.
    const step = b.dataset.step, back = w.view === 'step' && path.indexOf(step) < path.indexOf(w.step);
    const next = w.view === 'done' ? (w.check?.why === 'write' && (channel === 'instagram' || contentLinked(channel)?.client) ? [{ instagram: 'ig-config', threads: 'th-login', facebook: 'fb-login', x: 'x-login' }[channel]] : []) : back ? [w.step, ...w.next] : w.step === 'app' ? w.next : [];
    return path.includes(step) && contentWalkGo(channel, step, { next, anew: w.anew || (w.view === 'done' && w.check?.why === 'write') });
  }
  if (what === 'copy') return contentWalkCopy(w, b.dataset.copy);
  if (what === 'yes') {
    const page = b.dataset.page, name = contentMe(w.pages?.find((x) => String(x.id) === page)?.name);
    const r = await api('content', { action: 'account', channel, op: 'page', page });
    if (!r) return;
    if (name && channel !== 'facebook') contentRemember({ me: { ...contentMemo().me, [channel]: name } });
    await contentTake(r);
    return contentWalk === w ? contentDone(channel, true) : contentPaint();
  }
  if (what === 'no') {
    const old = contentOldWay(contentLinked(channel)); // 해제하면 예전 앱인지 알 수 없다
    const r = await api('content', { action: 'account', channel, op: 'off' }); // 저장한 앱은 남긴다
    if (!r) return;
    await contentTake(r);
    if (contentWalk === w && old) {
      contentWalk = null;
      contentWalkTime = Date.now();
      contentRemember({ open: null });
      contentPaint();
      const direct = document.querySelector(`[data-account="${channel}"] .ct-direct`);
      if (direct) direct.open = true;
      return error('인스타그램에서 내 계정으로 바꾼 뒤 ‘직접 넣기’에서 다시 연결하세요.');
    }
    // 저장한 앱 없이 온 인스타그램은 토큰을 붙여 넣은 것이다. 하던 길에서 다시 한다.
    const linked = contentLinked(channel);
    return contentWalk === w ? contentWalkGo(channel, channel === 'instagram' && !contentReady(linked) ? 'ig-token' : contentAgain(linked), { say: contentRetry[channel] }) : contentPaint();
  }
}
const contentKeySteps = ['th-keys', 'fb-secret', 'ig-keys', 'x-keys']; // 메타나 X의 앱을 저장하는 단계
// 단계 화면에서 다음 단추나 Enter를 눌렀을 때
async function contentWalkSubmit(form, text) {
  const w = contentWalk, { channel, step } = w ?? {}, s = contentSteps[step] && contentStep(step), app = contentMemo().app, got = {};
  if (!s) return;
  form.querySelectorAll?.('[aria-invalid]').forEach((x) => x.removeAttribute('aria-invalid'));
  for (const [name] of s.fields ?? []) {
    if (name === 'me') { got.me = contentMeOf(channel, text('me')); continue; }
    const kind = name.startsWith('x-') ? ['plain', String(text(name)).trim()] : contentKind(text(name)), wrong = contentWrong(name, kind, app), field = form.querySelector?.(`[name="${name}"]`);
    // 주소 칸은 글자가 그대로 보인다. 비밀 값이 들어왔으면 지운다.
    if (wrong && name === 'app' && ['secret', 'token'].includes(kind[0]) && field) field.value = '';
    if (wrong) throw Object.assign(Error(wrong), { field: name });
    got[name] = kind[1];
  }
  if (step.endsWith('-login')) return contentWalkLogin(channel);
  if (step === contentLive.at(-1)) {
    contentFbAnswer();
    contentWalk = null;
    contentWalkTime = Date.now();
    contentPaint();
    return toast('확인했습니다. 다시 묻지 않습니다.');
  }
  if (got.app) contentRemember({ app: got.app });
  // 쓴 비밀 값은 화면에 남기지 않는다. 그사이 다시 그려졌으면 새 칸에 옮겨 담겨 있다.
  const wipe = () => { for (const x of [form, document.querySelector(`[data-ct-form="walk"][data-channel="${channel}"]`)]) x?.reset?.(); };
  if (contentKeySteps.includes(step)) {
    const secret = got.secret ?? got['x-secret'], sent = { client_id: got['x-id'] ?? got['th-id'] ?? app, ...(secret ? { client_secret: secret } : {}), ...(got.config ? { config_id: got.config } : {}) };
    try {
      if (!(await api('content', { action: 'account', op: 'client', channel, ...sent }))) return;
    } catch (e) {
      // 이음에 있던 시크릿 코드를 쓸 수 없으면 새로 받는다. 적은 구성 번호는 그대로 둔다.
      if (!secret && /시크릿 코드/.test(e.message)) {
        contentApps = (contentApps ?? []).filter((x) => x !== app);
        if (contentWalk === w) contentPaint();
      }
      throw e;
    }
    wipe();
    if (!['threads', 'x'].includes(channel)) contentApps?.push(app);
    const a = contentLinked(channel);
    if (a) Object.assign(a, { client: true, login: true });
  }
  if (got.token) {
    const r = await api('content', { action: 'account', op: 'paste', channel, token: got.token });
    if (!r) return;
    wipe();
    contentPasted = true;
    await contentTake(r);
    if (contentWalk !== w) return contentPaint();
    return contentLinked(channel)?.choose ? contentConfirm(channel) : contentDone(channel, true);
  }
  if (contentWalk === w) return contentWalkNext(w);
}
// 오류는 누른 자리 옆에 적는다. 안내가 이미 닫혔으면 화면 맨 위에 적는다.
function contentWalkOops(e) {
  const slot = document.querySelector('.ct-walk-error'), field = e.field && document.querySelector(`.ct-walk [name="${e.field}"]`);
  if (!slot) return false;
  slot.textContent = contentPlain(e).message;
  if (e.message) slot.scrollIntoView?.({ block: 'nearest' });
  field?.setAttribute?.('aria-invalid', 'true');
  field?.focus?.({ preventScroll: true });
  return true;
}

const contentOut = (text, url, kind = 'light', attrs = '') => `<a class="easy-link ${kind}" href="${h(url)}" target="_blank" rel="noopener noreferrer" ${attrs}>${h(text)} ↗</a>`;
function contentUrl(url) {
  const app = contentMemo().app, home = 'https://developers.facebook.com/apps/';
  if (url === '{page}') return contentFbUrl(contentLinked('facebook')) || 'https://www.facebook.com/';
  return url.startsWith('{app}') ? (app ? home + app + url.slice(5) : home) : url;
}
// 페이스북은 개인 프로필이 아니라 페이지에 올라간다. 어느 페이지인지와, 다른 사람에게도 보이는지 묻는 줄.
// 이음은 보이는지 알 수 없다. [보여요]라고 답한 페이지는 이 기기에 적어 두고 다시 묻지 않는다.
let contentFbKept = null; // 저장소를 쓸 수 없을 때만 이 화면에서 기억한다
const contentFbUrl = (a) => (/^\d{1,32}$/.test(a?.page ?? '') ? 'https://www.facebook.com/' + a.page : '');
function contentFbSeen(a) {
  let said = contentFbKept;
  try { said ??= localStorage.getItem('ieum-fb-seen'); } catch {}
  return said === String(a.page);
}
function contentFbAnswer() {
  const page = String(contentLinked('facebook')?.page);
  try { localStorage.setItem('ieum-fb-seen', page); contentFbKept = null; } catch { contentFbKept = page; }
}
const contentFbOpen = (a) => (contentFbUrl(a) ? ` <a class="inline-link" href="${contentFbUrl(a)}" target="_blank" rel="noopener noreferrer">페이지 열기 ↗</a>` : '');
const contentFbAsk = (a) => (!contentFbUrl(a) || contentFbSeen(a) ? '' : `<div class="ct-fb"><p><b>다른 사람에게도 보이나요?</b> 로그아웃한 창에서 페이지를 열어 보세요. 메타 앱을 공개하기 전에는 올린 글이 나에게만 보일 수 있습니다.</p>
    <div class="actions">${contentButton('보여요', 'fb-seen')}${contentButton('안 보여요', 'fb-hidden')}</div></div>`);
const contentWalkBox = (w, id, body) => `<section class="pane easy ct-walk" data-walk="${id}" aria-labelledby="ct-walk-title"><div class="easy-head"><h2 id="ct-walk-title">${contentLive.includes(w.step) ? '페이스북 글 공개하기' : contentShort[w.channel] + ' 연결하기'}</h2>${contentButton('나가기', 'walk-exit', 'flat')}</div>
    ${body}</section>`;
const contentSlot = (text = '') => `<p class="error ct-walk-error" id="ct-walk-error" role="alert">${h(text)}</p>`;
const contentField = ([name, label], value) => {
  const kind = { token: 'type="password"', secret: 'type="password"', 'x-secret': 'type="password"', 'th-id': 'inputmode="numeric"', config: 'inputmode="numeric"' }[name] ?? 'type="text" autocapitalize="none"';
  return `<div class="ct-fill"><label class="ct-field"><span>${label}</span><input name="${name}" ${value ? `value="${h(value)}"` : ''} ${kind} autocomplete="off" spellcheck="false" aria-describedby="ct-walk-error"></label>${name === 'me' ? contentButton('복사', 'walk-copy', 'light', 'data-copy="me" aria-label="아이디 복사"') : ''}</div>`;
};
function contentStepPage(a, w) {
  const c = w.channel, path = contentPathOf(c, w.step), at = path.indexOf(w.step), s = contentStep(w.step), memo = contentMemo();
  const other = contentLinked({ instagram: 'threads', threads: 'instagram' }[c]), me = memo.me[c] ?? (other?.connected ? contentMe(other.account) : '');
  const say = w.say || (w.anew && contentAnew[w.step]) || '', skip = w.anew && w.step === 'ig-config' ? null : s.skip;
  const tab = w.step === 'ig-paste' ? '메타 탭은 이음에 연결된 뒤에 닫으세요.' : !s.open ? '' : s.keep ? (c === 'x' ? 'X 개발자' : '메타') + ' 탭은 닫지 마세요. 다음에도 씁니다.' : '새 탭이 열립니다. 다 하면 그 탭은 닫고 여기로 돌아오세요.';
  const go = (to, q) => (!to ? '' : contentSteps[to] ? contentButton(`‘${h(contentSteps[to].title)}’로 가기`, 'walk-to', 'light', `data-step="${to}"`) : contentOut('열기', contentUrl(to), 'light', `aria-label="열기: ${h(q)}"`));
  return contentWalkBox(w, w.step, `<div class="easy-bar" role="img" aria-label="${path.length}단계 중 ${at + 1}단계">${path.map((_, i) => `<i class="${i <= at ? 'on' : ''}"></i>`).join('')}<span>${at + 1} / ${path.length}</span></div>
    ${say ? `<p class="easy-alert" id="ct-walk-say">${h(say)}</p>` : ''}
    <h3 id="ct-walk-step" tabindex="-1" ${say ? 'aria-describedby="ct-walk-say"' : ''}>${h(s.title)}</h3>
    ${s.note ? `<p class="easy-note">${h(s.note)}</p>` : ''}
    <ol class="easy-do">${s.do.map((x) => `<li>${h(x)}</li>`).join('')}</ol>
    ${s.stop ? `<p class="easy-alert is-stop"><b>멈춤:</b> ${h(s.stop)}</p>` : ''}
    ${contentMock(s.mock, memo.me[c])}
    ${(s.words ?? []).map((x, i) => `<div class="ct-copy"><code>${h(x)}</code>${contentButton('복사', 'walk-copy', 'light', `data-copy="${i}" aria-label="${h(x)} 복사"`)}</div>`).join('')}
    ${s.mine && contentPhotos === false ? '<p class="easy-alert">이 협업실은 로그인한 사람만 열 수 있어, 메타가 이 주소를 읽지 못할 수 있습니다.</p>' : ''}
    ${(s.mine ?? []).map(([name, x], i) => `<div class="ct-copy"><span>${h(name)}</span><code>${h(contentRoom(c) + x)}</code>${contentButton('복사', 'walk-copy', 'light', `data-copy="mine${i}" aria-label="${h(name)} 복사"`)}</div>`).join('')}
    ${s.icon ? `<div class="ct-copy"><span>앱 아이콘 (넣으면 좋음)</span>${contentButton('앱 그림 내려받기', 'fb-icon')}</div>` : ''}
    ${s.pick ? `<div class="ct-whose"><b>계정 고르기</b><p>${h(s.pick.say)}</p><ol>${s.pick.do.map((x) => `<li>${h(x)}</li>`).join('')}</ol>${contentOut(s.pick.open[0], s.pick.open[1])}</div>` : ''}
    ${s.back ? `<div class="ct-copy"><code>${h(a.redirect_uri)}</code>${contentButton('주소 복사', 'walk-copy', 'light', 'data-copy="back"')}</div>` : ''}
    <form data-ct-form="walk" data-channel="${c}" aria-labelledby="ct-walk-step">${(s.fields ?? []).map((f) => contentField(f, { app: memo.app, me }[f[0]])).join('')}
      ${['fb-secret', 'ig-keys'].includes(w.step) && memo.app ? `<p class="ct-app">앱 ID ${memo.app}에 저장합니다. ${contentButton('앱 바꾸기', 'walk-to', 'flat', 'data-step="address"')}</p>` : ''}
      ${s.secret ? '<p>지문이나 PIN을 물으면 확인하세요.</p>' : ''}
      ${contentSlot()}
      <div class="easy-row">${s.open ? contentOut(s.open[0], contentUrl(s.open[1]), 'primary') : ''}<button class="${s.open ? 'light' : 'primary'}">${h(s.next)}</button>
        ${skip ? contentButton(h(skip[0]), 'walk-to', 'flat', `data-step="${skip[1]}"`) : ''}${contentReady(a) && !w.anew && contentKeySteps.includes(w.step) ? contentButton('전에 넣었습니다', 'walk-next', 'flat') : ''}${at || contentToken.includes(w.step) ? contentButton('앞 단계', 'walk-back', 'flat') : ''}</div></form>
    <p class="easy-alert ok"><b>이렇게 보이면 성공:</b> ${h(s.ok)}</p>
    ${tab ? `<p><small>${tab}</small></p>` : ''}
    <details class="easy-help"><summary>화면이 달라요</summary><dl>${s.help.map(([q, x, to]) => `<div><dt>${h(q)}</dt><dd>${h(x)}</dd>${to ? `<dd>${go(to, q)}</dd>` : ''}</div>`).join('')}</dl>
      ${s.secret ? '' : contentButton('비서에게 물어볼 말 복사', 'walk-copy', 'light', 'data-copy="ask"') + '<p><small>토큰이나 시크릿 코드가 보이는 사진은 보내지 마세요.</small></p>'}</details>
    ${s.other ? `<details class="easy-help"><summary>로그인이 안 되면</summary><p>${h(s.other[2])}</p>${contentButton(s.other[0], 'walk-to', 'light', `data-step="${s.other[1]}"`)}</details>` : ''}`);
}
// 회사 페이지까지 허용했을 때 빼는 방법
const contentDrop = () => `<p class="ct-drop">허용하지 않으려던 페이지가 보이면, 페이스북 설정의 ‘비즈니스 통합’에서 내 앱의 ‘보기 및 수정하기’를 눌러 뺀 뒤 다시 로그인하세요.</p>
    <div class="easy-row">${contentOut('페이스북 설정 열기', 'https://www.facebook.com/settings/?tab=business_tools')}${contentButton('다시 로그인', 'walk-login', 'light', 'data-channel="facebook"')}</div>`;
const contentLeft = (channel, list, status) => contentView.posts.filter((p) => (!status || p.status === status) && p.targets.some((t) => t.channel === channel && list.includes(t.status))).length;
function contentConfirmPage(w) {
  const c = w.channel, fb = c === 'facebook', what = fb ? '페이지' : '계정', me = fb ? '' : contentMemo().me[c] ?? '', booked = contentLeft(c, ['wait', 'working'], 'scheduled');
  const box = (title, body, row) => contentWalkBox(w, 'confirm', `<h3 tabindex="-1">${title}</h3>${body}
    ${booked && w.pages?.length ? `<p class="easy-alert">예약한 글 ${booked}건이 여기서 고른 ${what}에 올라갑니다.</p>` : ''}${contentSlot(w.bad)}${row}${fb && w.pages?.length ? contentDrop() : ''}`);
  if (!w.pages) return box(`${what} 확인`, '<p role="status">어느 ' + (fb ? '페이지' : '계정') + '인지 읽고 있습니다.</p>', '');
  if (!w.pages.length) return box(`${what === '계정' ? '계정을' : '페이지를'} 읽지 못했습니다`, '<p>아직 아무 글도 올라가지 않았습니다.</p>', `<div class="easy-row">${contentButton('다시 확인', 'walk-open', 'primary')}${contentButton('다시 연결하기', 'walk-no', 'light')}</div>`);
  const mine = (x) => !!me && contentMe(x.name) === me, name = (x) => (fb ? '' : '@') + h(x.name ?? x.id);
  const see = (x) => (fb || !contentMe(x.name) || /^\d+$/.test(x.name) ? '' : `<a class="inline-link" href="${h({ threads: 'https://www.threads.com/@', instagram: 'https://www.instagram.com/', x: 'https://x.com/' }[c] + encodeURIComponent(x.name) + (c === 'instagram' ? '/' : ''))}" target="_blank" rel="noopener noreferrer" aria-label="${name(x)} 프로필 열어 보기">프로필 열어 보기 ↗</a>`);
  const yes = (x, label, kind) => contentButton(label, 'walk-yes', kind, `data-page="${h(x.id)}"`);
  if (w.pages.length > 1) {
    const list = [...w.pages].sort((x, y) => mine(y) - mine(x));
    return box(`올릴 ${what === '계정' ? '계정을' : '페이지를'} 하나 고르세요`, `<ul class="ct-choose">${list.map((x) => `<li>${yes(x, name(x), mine(x) ? 'primary' : 'light')}${mine(x) ? '<b>적어 둔 아이디</b>' : ''}${see(x)}</li>`).join('')}</ul>`,
      fb ? '' : `<div class="easy-row">${contentButton('내 계정이 없습니다', 'walk-no', 'flat')}</div>`);
  }
  const x = w.pages[0];
  if (me && !mine(x)) return box('잠깐, 다른 계정입니다', `<dl class="ct-who2"><div><dt>온 계정</dt><dd>${name(x)}</dd></div><div><dt>적어 둔 계정</dt><dd>@${h(me)}</dd></div></dl>${see(x)}
    <p class="easy-alert">함께 관리하는 회사 계정이 골라졌을 수 있습니다. 아직 아무 글도 올라가지 않았습니다.</p>`,
    `<div class="easy-row">${contentButton('내 계정으로 다시 하기', 'walk-no', 'primary')}${yes(x, name(x) + '에 올리는 것이 맞습니다', 'light')}</div>`);
  return box(`이 ${what === '계정' ? '계정이' : '페이지가'} 맞나요?`, `<p class="ct-big">${name(x)}</p>${see(x)}${me ? '<p>적어 둔 아이디와 같습니다.</p>' : ''}`,
    `<div class="easy-row">${yes(x, '네, 맞습니다', 'primary')}${contentButton('아니요', 'walk-no', 'light')}</div>`);
}
function contentDonePage(a, w) {
  const c = w.channel, who = (c === 'facebook' ? '' : '@') + h(a.account ?? ''), page = (title, body, row = '', after = '') => contentWalkBox(w, 'done', `<h3 tabindex="-1">${title}</h3>${body}${contentSlot(w.bad)}<div class="easy-row">${row}</div>${after}`);
  if (!w.check) return page('올릴 준비 확인', '<p role="status">글을 올리지 않고 확인하고 있습니다.</p>');
  const { why, left } = w.check, end = contentButton('끝내기', 'walk-exit', 'primary'), rest = contentView.accounts.find((x) => !x.connected && x.channel !== c);
  const more = rest ? contentButton(contentShort[rest.channel] + ' 연결하기', 'walk-open', 'light', `data-channel="${rest.channel}"`) : '';
  const after = `<p><small>첫 글은 로그아웃한 창에서도 보이는지 한 번 확인하세요.</small></p>
    ${c === 'facebook' ? `<p>개인 프로필이 아니라 이 페이지에 올라갑니다.${contentFbOpen(a)}</p>` + contentFbAsk(a) : ''}
    ${contentPasted && c === 'instagram' && w.fresh && why !== 'link' ? '<p><small>메타의 ‘토큰 생성됨’ 상자는 이제 ‘완료’를 눌러 닫아도 됩니다.</small></p>' : ''}`;
  const to = (step, label) => contentButton(label, 'walk-to', 'primary', `data-step="${step}"`);
  if (why === 'link') return page('연결이 끊겼습니다', '<p>다시 연결하면 됩니다. 앞에서 한 준비는 그대로입니다.</p>', contentOldWay(a) ? contentButton('다시 연결하기', 'walk-exit', 'primary') : c === 'instagram' && contentReady(a) ? contentButton('Instagram으로 다시 로그인', 'walk-login', 'primary') : to(contentAgain(a), '다시 연결하기'), after);
  if (why === 'write') return page('글쓰기 권한이 빠져 있습니다', '<p>권한을 더한 뒤 한 번 더 연결하세요.</p>', contentOldWay(a) ? end : to(c === 'x' ? 'x-auth' : contentPath[c][2], '권한 더하러 가기'), after);
  if (why === 'full') return page('오늘 올릴 수 있는 수를 다 썼습니다', '<p>연결은 그대로입니다. 하루 뒤에 다시 올릴 수 있습니다.</p>', end, after);
  if (why === 'busy') return page('지금은 확인하지 못했습니다', '<p>연결은 그대로입니다. 조금 뒤 다시 확인하세요.</p>', contentButton('다시 확인', 'walk-check', 'primary'), after);
  if (contentPhotos === false && !['facebook', 'x'].includes(c)) return page(c === 'instagram' ? '연결됐지만 사진을 보낼 수 없습니다' : who + ' 연결 끝!',
    `<p class="easy-alert">이 협업실은 로그인한 사람만 열 수 있어 메타가 사진을 가져가지 못합니다. ${c === 'instagram' ? '인스타그램은 사진이 꼭 필요합니다.' : '글만은 올릴 수 있습니다.'}</p>`, end + more, after);
  return page(who + ' 연결 끝!', `<p>확인한 것은 모두 괜찮습니다. 글은 올리지 않았습니다.${left === null ? '' : ` 지금부터 ${left}건을 더 올릴 수 있습니다.`}</p>`, end + more, after);
}

// 익숙한 사람과 예전 앱을 위한 칸
function contentDirect(a, open, main) {
  const insta = a.channel === 'instagram', x = a.channel === 'x';
  const login = `<form data-ct-form="client" data-channel="${a.channel}" class="ct-login">${insta ? '<p>인스타그램 계정이 내 비즈니스 포트폴리오에 들어 있어야 고를 수 있습니다. 로그인 창에 다른 계정이 먼저 골라져 있을 수 있으니 계정 이름을 꼭 확인하세요. ‘돌아올 주소’는 통합 로그인 화면의 ‘새 리디렉션 URL 등록’에 넣습니다.</p>' : ''}<div class="ct-row"><label class="ct-field"><span>${x ? 'Client ID' : a.channel === 'threads' ? 'Threads 앱 ID' : '앱 ID'}</span><input name="client_id" ${x ? '' : 'inputmode="numeric"'} autocomplete="off" spellcheck="false"></label>
      <label class="ct-field"><span>${x ? 'Client Secret' : '앱 시크릿 코드'}</span><input name="client_secret" type="password" autocomplete="off" spellcheck="false"></label></div>
      ${x || a.channel === 'threads' ? '' : `<label class="ct-field"><span>구성 ID${a.channel === 'facebook' ? ' (없으면 비워 두세요)' : ''}</span><input name="config_id" inputmode="numeric" autocomplete="off" spellcheck="false"></label>`}
      ${insta ? '<p>예전 방식(Instagram 로그인)으로 만든 앱이면 Instagram 앱 ID를 적고 구성 ID는 비워 두세요.</p>' : ''}
      <div class="ct-copy"><span>돌아올 주소</span><code id="ct-return-${a.channel}">${h(a.redirect_uri)}</code>${contentButton('복사', 'copy-return', 'light', `data-channel="${a.channel}"`)}</div>
      <div class="actions"><button class="light">저장하고 로그인</button></div></form>`;
  const paste = `<form data-ct-form="paste" data-channel="${a.channel}" class="ct-paste"><label class="ct-field"><span>토큰</span><input name="token" type="password" autocomplete="off" spellcheck="false" placeholder="메타 화면에서 만든 토큰"></label>
      <div class="actions"><button class="${main && open && !a.client ? 'primary' : 'light'}">연결하기</button></div></form>`;
  const again = insta && a.client && !a.login && !open ? `<div class="actions">${contentButton('다시 로그인', 'login', 'light', 'data-channel="instagram"')}</div>${a.connected ? '' : '<p>구성 ID 없이 저장한 새 메타 앱은 ‘다시 로그인’만으로 연결되지 않습니다. 토큰을 붙여 넣거나, 구성 ID까지 넣고 저장하세요.</p>'}` : '';
  return `<details class="ct-direct" ${open ? 'open' : ''}><summary>직접 넣기 (익숙한 분만)</summary>${again}${insta ? paste + `<details><summary>앱 ID로 로그인해서 연결하기</summary>${login}</details>`
    : login + (a.paste ? `<details><summary>토큰이 이미 있나요?</summary>${paste}</details>` : '')}
    ${a.client && !a.connected ? `<div class="actions">${contentButton('저장한 앱 지우기', 'off', 'flat', `data-channel="${a.channel}" data-sure="정말 지우기"`)}</div>` : ''}</details>`;
}
function contentAccount(a, main) {
  const c = a.channel, place = c === 'facebook' ? '페이지' : '계정', old = !!a.problem && contentOldWay(a) && !a.choose;
  const step = a.connected || a.choose || !contentMemo().at[c] ? '' : contentWalkFirst(a), path = contentPathOf(c, step), at = path.indexOf(step) + 1;
  const one = c === 'instagram' && a.login; // 저장한 앱이 있어 카드에서 바로 로그인한다
  // 색칠한 단추는 먼저 할 곳 하나에만 둔다.
  const act = (label, what, kind = main ? 'primary' : 'light') => contentButton(label, what, kind, `data-channel="${c}" aria-label="${contentShort[c]} ${label}"`);
  const off = contentButton('연결 해제', 'off', 'flat', `data-channel="${c}" data-sure="한 번 더 누르면 해제"`); // 누르면 이 글자로 바뀌므로 따로 이름을 붙이지 않는다
  const [badge, tone, text, buttons] = a.choose ? ['확인 필요', 'is-wait', '아직 글이 올라가지 않습니다.', act(place + ' 확인하기', 'walk-open') + off]
    : a.problem ? ['다시 연결 필요', 'is-bad', '', (old ? (a.client ? act('다시 로그인', 'login') : '') : one ? act('다시 로그인', 'walk-login') : act('다시 연결하기', 'walk-open')) + off]
      : a.connected ? ['연결됨', 'is-ok', '', act('올릴 준비 확인', 'walk-check', 'light') + (a.pick ? act(`다른 ${place === '계정' ? '계정으로' : '페이지로'} 바꾸기`, 'pages', 'light') : '') + off]
        : a.pending ? ['로그인 기다리는 중', 'is-wait', '로그인 창을 닫았으면 다시 누르세요.', act('다시 로그인', c === 'instagram' && !one ? 'login' : 'walk-login')]
          : at ? [`하는 중 ${at}/${path.length}`, 'is-now', '하던 곳부터 이어서 할 수 있습니다.', act('이어서 하기', 'walk-open') + act('처음부터', 'walk-restart', 'flat')]
            : ['연결 전', '', contentNeed[c], act('연결하기', 'walk-open')];
  const booked = contentLeft(c, ['wait', 'working'], 'scheduled'), asked = contentLeft(c, ['check']), live = a.connected && !a.problem && !a.choose;
  const pages = a.pick && live ? `<div class="ct-pages" id="ct-pages-${c}" aria-live="polite"></div>` : '';
  // 잘 이어진 곳은 짧게 한 줄. 확인하거나 바꾸는 단추는 접어 둔다.
  return `<section class="ct-account" data-account="${c}" data-state="${[a.connected, a.choose, a.problem, a.client].map((x) => Number(!!x)).join('')}"><div class="ct-title">${live ? icon('check') : '<i></i>'}<h3>${a.name}</h3><span class="state ${tone}">${badge}</span></div>
    ${a.connected ? `<p class="ct-who"><b>${c === 'facebook' ? '' : '@'}${h(a.account)}</b>${a.problem ? ' · ' + h(a.problem) : ''}</p>` : `<p>${a.problem ? h(a.problem) + ' ' : ''}${text}</p>`}
    ${c === 'facebook' && live ? `<p>개인 프로필이 아니라 페이지 ‘${h(a.account)}’에 올라갑니다.${contentFbOpen(a)}</p>${contentFbAsk(a)}` : ''}
    ${one && a.problem && !a.choose ? '<p>메타 화면이 열리면 ‘Instagram으로 계속하기’를 누르세요. 이음으로 저절로 돌아옵니다.</p>' : ''}
    ${booked ? `<p>예약한 글 ${booked}건${a.connected ? `이 이 ${place}에` : a.choose ? `이 지금 고르는 ${place}에` : `은 새로 연결하는 ${place}에`} 올라갑니다. 아니면 <a class="inline-link" href="#content">올릴 글</a>에서 먼저 멈추세요.</p>` : ''}${asked ? `<p>올라갔는지 확인할 글이 ${asked}건 있습니다. <a class="inline-link" href="#content">올릴 글</a>에서 답해 주세요.</p>` : ''}
    ${live ? `<details class="ct-more"><summary aria-label="${contentShort[c]} 관리">관리</summary><div class="actions">${buttons}</div>${pages}</details>` : `<div class="actions">${buttons}</div>${a.choose ? '' : contentDirect(a, old, main)}`}</section>`;
}
// 먼저 할 곳: 확인 → 끊긴 곳 → 로그인하던 곳 → 하던 곳 → 처음 할 곳
function contentFirstPlace(list) {
  const todo = list.filter((a) => !a.connected || a.problem), at = contentMemo().at;
  return (todo.find((a) => a.choose) || todo.find((a) => a.problem) || todo.find((a) => a.pending) || todo.find((a) => at[a.channel]) || todo[0])?.channel;
}
function contentAccounts(v) {
  const w = contentWalk, a = w && contentLinked(w.channel), first = contentFirstPlace(v.accounts), on = v.accounts.filter((x) => x.connected && !x.problem && !x.choose).length;
  return contentWarn({ ...v, rule: null, accounts: v.accounts.map((a) => ({ ...a, problem: null })) }) +
    (v.key_ready ? '' : '<p class="ct-warn">토큰을 잠가 둘 암호화 열쇠가 아직 없습니다. <a class="inline-link" href="#operations-storage">파일 보관함</a>에 준비 방법이 있습니다.</p>') +
    (a ? (w.view === 'step' ? contentStepPage(a, w) : w.view === 'confirm' ? contentConfirmPage(w) : contentDonePage(a, w))
      : `<h2 class="section-title">${on === v.accounts.length ? '모두 연결됐습니다' : on || v.accounts.some((x) => x.connected) ? `${v.accounts.length}곳 중 ${on}곳 연결됨` : '아직 연결된 곳이 없습니다'}</h2>
    ${first ? '<p class="ct-lead">한 번에 하나씩 따라 하면 됩니다. 중간에 멈춰도 하던 곳부터 이어집니다.<span class="ct-phone"> 메타 화면은 컴퓨터에서 하는 것이 쉽습니다.</span></p>' : ''}
    <div class="ct-accounts">${v.accounts.map((x) => contentAccount(x, x.channel === first)).join('')}</div>
    <p class="ct-safe">${icon('lock')}<span>토큰과 앱 시크릿은 이음에 잠가서 보관하고, 비서에게는 주지 않습니다. 자세한 순서는 <a class="inline-link" href="/guide/detail#content">안내</a>에 있습니다.</span></p>`);
}

// ── 그리기와 새로 읽기 ─────────────────────────────────────────
function contentBody() {
  const v = contentView;
  if (!v) return '<p class="ct-lead">불러오는 중입니다.</p>';
  return { posts: contentPosts, rule: contentRulePage, accounts: contentAccounts }[contentSection()](v);
}
// 설정을 읽기 전에는 누가 승인하는지 말하지 않는다.
const contentSay = (v) => '주제만 적으면 비서들이 글과 사진을 준비하고, ' + (v ? (v.rule?.mode === 'auto' ? '숫자와 날짜를 맞춰 본 뒤 ' : '내가 승인한 뒤 ') : '') + '이음이 인스타그램·쓰레드·페이스북·X에 올립니다.';
function contentPage() {
  const here = contentSection(), tabs = { posts: ['', '올릴 글'], rule: ['-rule', '자동 설정'], accounts: ['-accounts', '계정 연결'] };
  return `<div class="ct">${pageHead('콘텐츠', `<span id="ct-say">${contentSay(contentView)}</span>`)}
    <nav class="ct-nav" aria-label="콘텐츠 메뉴">${Object.entries(tabs).map(([k, [to, label]]) => `<a href="#content${to}" ${k === here ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <p class="error" role="alert"></p><div id="ct-body" tabindex="-1">${contentBody()}</div></div>`;
}
// 메타 로그인에서 돌아왔을 때의 말. connected는 끝 화면, choose는 확인 화면으로 바로 간다.
const contentReturns = {
  nopage: (n) => (n === '페이스북' ? '올릴 수 있는 페이지가 오지 않았습니다. 로그인 창에서 내 페이지에 체크했는지 보세요.'
    : '공유한 인스타그램 계정이 없습니다. 프로페셔널 계정인지 확인하고, 로그인할 때 올릴 계정을 함께 고르세요.'),
  cancelled: (n) => (n === '쓰레드' ? '로그인을 멈췄습니다. 다른 계정이 보였다면 아래 ‘계정 고르기’대로 바꾼 뒤 다시 누르세요.' : '로그인을 멈췄습니다. 다시 하려면 단추를 누르세요.'),
  late: () => '로그인 시간이 지났습니다. 단추를 한 번 더 누르세요.',
  other: () => '다른 계정으로 로그인했습니다. 쓰던 연결은 그대로 두었습니다. 바꾸려면 ‘연결 해제’를 먼저 누르세요.',
  kept: () => '예약한 글이나 확인할 글이 남아 있어 다른 계정으로 바꾸지 않았습니다. 쓰던 계정으로 다시 로그인하거나, ‘올릴 글’에서 그 글을 먼저 정리하세요.',
  failed: (n) => (n === '인스타그램' ? n + ' 연결을 마치지 못했습니다. 한 번 더 해 보고, 또 안 되면 돌아올 주소와 시크릿 코드·구성 ID를 다시 넣으세요.'
    : '연결을 마치지 못했습니다. 한 번 더 해 보고, 또 안 되면 돌아올 주소와 시크릿 코드를 다시 넣으세요.'),
};
async function contentEnter() {
  if (contentWalk?.view === 'done' && contentSection() !== 'accounts') contentWalk = null; // 다녀오면 옛 점검 결과를 보이지 않는다
  await contentLoad(false, true);
  if (!contentView) return;
  const p = new URLSearchParams(location.search), social = p.get('social'), channel = p.get('channel'), name = Object.hasOwn(contentShort, channel) && contentShort[channel];
  const said = Object.hasOwn(contentReturns, social) && contentReturns[social];
  if (name && (said || ['connected', 'choose'].includes(social))) {
    history.replaceState(null, '', location.pathname + location.hash);
    if (social === 'connected') await contentDone(channel, true);
    else if (social === 'choose') await contentConfirm(channel);
    else if ((channel !== 'instagram' || contentReady(contentLinked(channel))) && !['other', 'kept'].includes(social)) await contentWalkGo(channel, contentPath[channel].at(-1), { say: said(name) });
    else {
      contentWalk = null;
      contentRemember({ open: null });
      contentPaint();
      error(said(name));
    }
  } else if (!contentWalk && contentSection() === 'accounts') {
    // 새로 고쳤거나 메타에서 뒤로 돌아왔으면 하던 안내를 다시 연다.
    const open = contentLinked(contentMemo().open);
    if (open && (!open.connected || open.problem) && !contentOldWay(open)) await contentWalkOpen(open.channel);
  }
  if (contentPhotos === null) {
    // 메타가 로그인 없이 사진을 가져갈 수 있는 협업실인지 본다. 비공개 ChatGPT Sites는 막힌다.
    contentPhotos = await fetch('/api/v1/post-image/check', { credentials: 'omit', cache: 'no-store', redirect: 'manual' }).then((r) => r.ok && r.json()).then((x) => x?.ok === true, () => false);
    if (!contentPhotos) contentPaint();
  }
}
function contentPaint() {
  const el = mode === 'content' ? document.getElementById('ct-body') : null;
  if (!el) return;
  // 한글을 조합하는 중에 칸을 바꾸면 쓰던 글자가 사라진다. 끝난 뒤에 그린다.
  if (contentLetters) { contentLetters = 'paint'; return; }
  const at = document.activeElement, inside = at && at !== el && el.contains(at), key = inside ? contentKey(at) : contentFocus;
  const caret = inside && /^(?:TEXTAREA|INPUT)$/.test(at.tagName) && typeof at.selectionStart === 'number' ? [at.selectionStart, at.selectionEnd] : null;
  // 계정 화면에 적던 토큰과 앱 번호, 펼쳐 둔 안내는 옮겨 담는다. 비밀 값이라 화면 밖에는 두지 않는다.
  const typed = [...el.querySelectorAll('.ct-login input, .ct-paste input, .ct-walk input')].filter((x) => x.value || x.closest('.ct-walk')).map((x) => [contentKey(x), x.value]);
  // 연결 상태가 바뀐 카드의 펼침은 옮기지 않는다. 새 상태에 맞게 펼쳐진 안내가 도로 접힌다.
  const folds = [...el.querySelectorAll('.ct-account')].map((a) => [`[data-account="${a.dataset.account}"]`, a.dataset.state, [...a.querySelectorAll('details')].map((x) => x.open)]);
  const opened = [...el.querySelectorAll('[data-fold]')].map((x) => [`[data-fold="${x.dataset.fold}"]`, x.open]);
  const old = el.querySelector('.ct-walk');
  el.innerHTML = contentBody();
  // 같은 단계를 다시 그렸으면 펼친 도움말과 오류 글도 그대로 둔다.
  const walk = old && el.querySelector('.ct-walk');
  if (walk && walk.dataset.walk === old.dataset.walk) {
    const [was, is] = [old, walk].map((x) => [x.querySelector('.easy-help'), x.querySelector('.ct-walk-error')]);
    if (was[0]?.open && is[0]) is[0].open = true;
    if (is[1] && !is[1].textContent) is[1].textContent = was[1]?.textContent ?? '';
  }
  for (const [k, value] of typed) { const x = el.querySelector(k); if (x) x.value = value; }
  for (const [k, state, open] of folds) { const card = el.querySelector(k); if (card?.dataset.state === state) card.querySelectorAll('details').forEach((x, i) => { x.open = open[i]; }); }
  for (const [k, open] of opened) { const x = el.querySelector(k); if (x) x.open = open; }
  document.getElementById('ct-say').textContent = contentSay(contentView);
  if (!key) return;
  // 누르던 자리로 돌아간다. 그 단추가 없어졌으면 목록 처음으로 간다(키보드와 화면 읽기).
  const next = el.querySelector(key) || el;
  next.focus({ preventScroll: true });
  if (caret && next !== el) next.setSelectionRange(...caret);
}
// 다시 그린 뒤에도 같은 칸을 찾을 수 있는 이름
function contentKey(at) {
  if (at.matches?.('.ct-walk h3')) return '.ct-walk h3';
  const box = at.closest('[data-post],[data-ct-form],[data-account]'), pick = (el, keys) => keys.filter((k) => el.hasAttribute(k)).map((k) => `[${k}="${CSS.escape(el.getAttribute(k))}"]`).join('');
  const own = pick(at, ['data-ct', 'data-ct-field', 'data-ct-file', 'data-channel', 'data-image', 'data-id', 'data-step', 'data-page', 'data-copy', 'name', ...(at.type === 'checkbox' || at.type === 'radio' ? ['value'] : [])]);
  return own && (box && box !== at ? pick(box, ['data-post', 'data-ct-form', 'data-account', 'data-channel']) + ' ' : '') + own;
}
// quiet: 저절로 읽기. entering: 방금 그린 화면에 들어온 것이라, 같은 내용이면 다시 그리지 않는다.
async function contentLoad(quiet = false, entering = false) {
  clearTimeout(contentTimer);
  const saves = contentSaves, data = await api('content', { action: 'overview' });
  if (!data || mode !== 'content') return;
  // 읽는 사이에 저장했으면 저장하기 전의 답일 수 있다. 버리고 다시 읽는다.
  if (saves !== contentSaves) return contentLoad(quiet, entering);
  const strip = (v) => JSON.stringify({ ...v, now: 0 });
  const same = contentView && strip(contentView) === strip(data), posts = contentSection() === 'posts';
  // 저절로 새로 읽을 때는 쓰고 있는 칸을 건드리지 않는다. 화면에 보이지 않은 새 글이 승인되지 않게, 읽은 것도 쓰지 않는다.
  const busy = quiet && document.activeElement?.closest?.('#ct-body')?.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName);
  if (busy && posts && !same) return contentWait();
  contentView = data;
  contentOld = false;
  if (quiet ? !same && posts : !same || !entering) contentPaint();
  contentWait();
}
// 올리는 중이면 10초, 비서들이 만드는 중이면 1분마다 본다.
function contentWait() {
  const v = contentView, soon = v.posts.some((p) => p.status === 'scheduled' && p.targets.some((t) => ['wait', 'working'].includes(t.status) && t.next_at <= v.now + 120));
  if (!soon && !v.contents.length && !v.posts.some((p) => p.status === 'scheduled')) return;
  contentTimer = setTimeout(() => {
    if (mode !== 'content') return;
    if (document.hidden) return contentWait();
    contentLoad(true).catch(() => contentWait());
  }, soon ? 10000 : 60000);
}

// ── 사진 ─────────────────────────────────────────────────────
// 다시 그려서 jpg로 만든다. 촬영 위치 같은 숨은 정보도 이때 사라진다.
// 인스타그램 비율(세로 4:5 ~ 가로 1.91:1)을 벗어나면 잘라 내지 않고 흰 여백을 넣는다.
const contentFits = (w, height) => w / height >= 0.8 && w / height <= 1.91;
async function contentJpeg(blob, fit) {
  const image = await createImageBitmap(blob).catch(() => { throw Error('사진을 열 수 없습니다. jpg나 png로 바꿔 주세요.'); });
  let scale = Math.min(1, 1440 / image.width, 1800 / image.height);
  for (let quality = 0.9; ; quality -= 0.15, scale *= 0.85) {
    const w = Math.max(1, Math.round(image.width * scale)), ht = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = fit ? Math.max(w, Math.ceil(ht * 0.8)) : w;
    canvas.height = fit ? Math.max(ht, Math.ceil(w / 1.91)) : ht;
    const g = canvas.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(image, Math.round((canvas.width - w) / 2), Math.round((canvas.height - ht) / 2), w, ht);
    const out = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality));
    if (!out) throw Error('사진을 바꾸지 못했습니다. 더 작은 사진을 고르세요.');
    if (out.size <= 4 * 1024 * 1024 || quality < 0.5) return out;
  }
}
async function contentSend(id, d, blob, replace) {
  const r = await fetch('/api/content/image?' + new URLSearchParams({ post: id, version: d.version, ...(replace ? { replace } : {}) }), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw Error(data.error || '사진을 올리지 못했습니다.');
  contentSaved(id, d, data.version);
}
const contentBad = (x, channels) => x.mime !== 'image/jpeg' || x.size > 4 * 1024 * 1024 || (channels.includes('instagram') && !contentFits(x.width, x.height));

// ── 누르기 ───────────────────────────────────────────────────
async function contentSave(p, d, images) {
  if (!d.channels.length) throw Error('올릴 곳을 하나 이상 고르세요.');
  const list = (images || p.images).map((x) => ({ id: x.id, alt: contentAlt(d, x) || null }));
  // 저장하는 사이에 더 쓰면 다시 '고친 글'이 된다.
  d.dirty = false;
  let r;
  try {
    r = await api('content', { action: 'save', id: p.id, version: d.version, texts: contentTexts(d), channels: d.channels, ai_label: d.ai, images: list });
  } finally {
    if (!r) d.dirty = true;
  }
  if (!r) return false;
  d.moved = false;
  contentSaved(p.id, d, r.version);
  return true;
}
async function contentApprove(p, d) {
  const at = contentStamp(d.at);
  if (at && at < now() - 60) throw Error('지난 시각입니다. 지금 올리려면 게시할 시각을 비우세요.');
  if (d.dirty && !(await contentSave(p, d))) return;
  for (const x of p.images.filter((x) => contentBad(x, d.channels))) {
    const blob = await fetch('/api/content/image?id=' + x.id).then((r) => (r.ok ? r.blob() : Promise.reject(Error('사진을 읽지 못했습니다.'))));
    await contentSend(p.id, d, await contentJpeg(blob, d.channels.includes('instagram')), x.id);
  }
  const ok = await api('content', { action: 'approve', id: p.id, version: d.version, ...(p.images.some((x) => x.redo || x.alone) ? { as_is: true } : {}), ...(at ? { publish_at: at } : {}) });
  if (ok) toast(at ? contentDay(at) + '에 올립니다.' : '지금 올리고 있습니다.');
}
// 메타 앱의 아이콘 칸에 넣을 이음 그림(png 1024). website/icon.svg와 같은 모양을 이 화면에서 그린다.
async function contentIconSave() {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="1024" height="1024"><rect width="64" height="64" fill="#4a49c9"/><g transform="rotate(-38 32 32) translate(8 8) scale(2)" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 6H9a6 6 0 0 0 0 12h1m0-6h4m0-6h1a6 6 0 1 1 0 12h-5M9 12h6"/></g></svg>';
  const img = new Image(), canvas = document.createElement('canvas');
  img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
  await img.decode();
  canvas.width = canvas.height = 1024;
  canvas.getContext('2d').drawImage(img, 0, 0, 1024, 1024);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png')), link = document.createElement('a');
  if (!blob) throw Error('그림을 만들지 못했습니다. 아이콘은 비워 두어도 됩니다.');
  link.href = URL.createObjectURL(blob);
  link.download = 'ieum-app-icon.png';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
  toast('앱 그림을 내려받았습니다.');
}
async function contentClick(b) {
  const what = b.dataset.ct, channel = b.dataset.channel, card = b.closest('[data-post]'), id = Number(card?.dataset.post);
  const act = (body) => api('content', body);
  if (what.startsWith('walk-')) return contentWalkClick(b);
  if (b.dataset.sure && !b.dataset.asked) {
    // 되돌릴 수 없는 일은 한 번 더 눌러야 한다.
    const label = b.textContent;
    b.dataset.asked = '1';
    b.textContent = b.dataset.sure;
    setTimeout(() => { delete b.dataset.asked; b.textContent = label; }, 4000);
    return;
  }
  if (what === 'write') {
    const made = await act({ action: 'save', texts: { all: '' }, channels: contentView.accounts.filter((a) => a.connected).map((a) => a.channel), ai_label: false });
    if (!made) return;
    await contentLoad();
    document.querySelector(`[data-post="${made.id}"] textarea`)?.focus();
    return;
  }
  if (what === 'take') {
    // 비서 대신 내가 쓴다. 업무는 닫히고 승인 기다리는 글로 옮겨 온다.
    const made = await act({ action: 'write', id: Number(b.dataset.id) });
    if (!made) return;
    await contentLoad();
    document.querySelector(`[data-post="${made.id}"] textarea`)?.focus();
    return;
  }
  if (what === 'job') {
    history.replaceState(null, '', location.pathname);
    pick = Number(b.dataset.id);
    term = '';
    filter = '전체';
    mode = 'jobs';
    mobileDetail = true;
    await load();
    return;
  }
  if (what === 'copy-return') {
    await navigator.clipboard.writeText(document.getElementById('ct-return-' + channel).textContent);
    toast('돌아올 주소를 복사했습니다.');
    return;
  }
  if (what === 'fb-seen') {
    contentFbAnswer();
    contentPaint();
    toast('확인했습니다. 다시 묻지 않습니다.');
    return;
  }
  if (what === 'fb-hidden') {
    if (contentSection() !== 'accounts') location.hash = '#content-accounts';
    return contentWalkGo('facebook', contentLive[0]);
  }
  if (what === 'fb-icon') return contentIconSave();
  if (what === 'copy-prompt') {
    try { await navigator.clipboard.writeText(b.closest('.ct-prompt').querySelector('pre').textContent); } catch { throw Error('복사하지 못했습니다. 글자를 직접 선택해 복사하세요.'); }
    toast('그림 지시문을 복사했습니다.');
    return;
  }
  if (what === 'revise') {
    const box = card.querySelector('.ct-revise');
    box.hidden = !box.hidden;
    contentDraft(contentPost(id)).asking = !box.hidden;
    if (!box.hidden) box.querySelector('textarea').focus();
    return;
  }
  if (what === 'word') {
    // 자주 쓰는 말을 고칠 점에 붙인다. 이미 적은 말은 겹쳐 적지 않는다
    const d = contentDraft(contentPost(id)), say = b.dataset.say;
    d.asking = true;
    if (!d.feedback.includes(say)) d.feedback = [d.feedback.trim().replace(/,$/, ''), say].filter(Boolean).join(', ');
    contentPaint();
    return;
  }
  if (what === 'photo-ask') {
    const d = contentDraft(contentPost(id)), image = Number(b.dataset.image);
    d.redo = d.redo === image ? 0 : image;
    contentPaint();
    return;
  }
  if (what === 'look') {
    contentDraft(contentPost(id)).look = channel;
    contentPaint();
    return;
  }
  if (what === 'reset') {
    contentDrafts.delete(id);
    contentPaint();
    return;
  }
  if (what === 'photo-see') return contentSee(b);
  if (what === 'post-see') return contentAskPost(Number(b.dataset.id));
  if (what === 'pages' || what === 'page') {
    const r = await act({ action: 'account', channel, op: what, ...(what === 'page' ? { page: b.dataset.page } : {}) });
    if (r && what === 'pages')
      document.getElementById('ct-pages-' + channel).innerHTML = (r.pages ?? []).map((x) => contentButton(h(x.name), 'page', 'light', `data-channel="${channel}" data-page="${h(x.id)}"`)).join('') + (channel === 'facebook' ? contentDrop() : '');
    if (r && what === 'page') { toast(channel === 'facebook' ? '올릴 페이지를 정했습니다.' : '올릴 계정을 정했습니다.'); await contentLoad(); }
    return;
  }
  if (what === 'login') {
    const r = await act({ action: 'account', channel, op: 'start' });
    if (r) location.assign(r.url);
    return;
  }
  let post, d;
  const shown = contentPost(id), seen = shown?.status === 'review' ? contentDraft(shown) : null, moves = seen?.moves;
  const calls = {
    drop: () => act({ action: 'drop', id: Number(b.dataset.id) }),
    remove: async () => { if (await act({ action: 'remove', id: post.id })) contentDrafts.delete(post.id); },
    hold: () => act({ action: 'hold', id: post.id }),
    save: () => contentSave(post, d).then((ok) => ok && toast('저장했습니다.')),
    approve: () => contentApprove(post, d),
    ready: async () => {
      if (d.dirty && !(await contentSave(post, d))) return;
      if (await act({ action: 'ready', id: post.id })) toast('승인 기다리는 글로 옮겼습니다.');
    },
    'revise-level': () => {
      // 적어 둔 고칠 점이 있으면 앞에 그대로 두고, 지적한 것은 남는 만큼 붙인다. 보내지 못해 다시 눌러도 겹치지 않는다
      const mine = d.feedback.trim(), told = '검수에서 지적한 것을 고쳐 주세요.\n' + contentLacks(post);
      if (!mine.includes(told.slice(0, 40))) d.feedback = (mine ? mine + '\n' : '') + told.slice(0, Math.max(0, 999 - mine.length));
      return calls['revise-send']();
    },
    'revise-send': async () => {
      if (!d.feedback.trim()) throw Error('고칠 점을 적어 주세요. 예: 첫 문장을 더 짧게');
      if (d.dirty && !(await contentSave(post, d))) return;
      if (!(await act({ action: 'revise', id: post.id, version: d.version, feedback: d.feedback }))) return;
      contentDrafts.delete(post.id);
      toast('비서에게 고칠 점을 보냈습니다.');
    },
    retry: () => act({ action: 'retry', id: post.id, channel }),
    skip: () => act({ action: 'skip', id: post.id, channel }),
    posted: () => act({ action: 'resolve', id: post.id, channel, posted: true }),
    missing: () => act({ action: 'resolve', id: post.id, channel, posted: false }),
    'photo-drop': () => contentSave(post, d, post.images.filter((x) => x.id !== Number(b.dataset.image))),
    'photo-redo': async () => {
      if (!d.redoText.trim()) throw Error('고칠 점을 적어 주세요. 예: 조금 더 밝게');
      if (!(await act({ action: 'photo', id: post.id, image: Number(b.dataset.image), feedback: d.redoText }))) return;
      Object.assign(d, { redo: 0, redoText: '' });
      toast('사진 1장을 다시 부탁했습니다. 오면 그 자리에 바꿔 붙입니다.');
    },
    'photo-first': () => {
      const list = [...post.images], i = list.findIndex((x) => x.id === Number(b.dataset.image));
      if (i < 1) return;
      [list[i - 1], list[i]] = [list[i], list[i - 1]];
      return contentSave(post, d, list);
    },
    off: () => {
      contentApps = null; // 저장한 앱을 지웠을 수 있으니 다음에 다시 묻는다
      return act({ action: 'account', channel, op: 'off', ...(contentLinked(channel).connected || contentLinked(channel).choose ? {} : { forget: true }) }); // 확인 전 연결을 해제해도 저장한 앱은 남긴다
    },
  };
  const last = ['approve', 'revise-send', 'revise-level'].includes(what), edits = last || ['save', 'photo-drop', 'photo-first'].includes(what);
  const run = async () => {
    // 새로 읽지 못한 채 다시 그린 화면이면 먼저 읽는다. 못 본 사진이 있으면 그것을 보여 주고 멈춘다.
    if (contentOld && edits) {
      const photos = () => contentPost(id)?.images.map((x) => x.id).join(), had = photos();
      await contentThen(() => {});
      if (photos() !== had) throw Error('그사이 글이 바뀌었습니다. 바뀐 내용을 확인하고 다시 누르세요.');
    }
    // 앞의 일이 끝난 뒤의 글로 한다. 누를 때 보이던 글이 아니면(내가 아니라 다른 곳에서 바뀌었으면) 하지 않는다.
    post = contentPost(id);
    d = post?.status === 'review' ? contentDraft(post) : null;
    if (id && (!post || (edits && (!d || d !== seen || d.moves !== moves)))) throw Error('그사이 글이 바뀌었습니다. 바뀐 내용을 확인하고 다시 누르세요.');
    // 올리기로 한 뒤에는 끝날 때까지 그 글을 더 고치지 못하게 잠근다.
    if (last) {
      contentLocks.set(id, what);
      contentPaint();
    }
    await contentThen(async () => { try { await calls[what](); } finally { contentLocks.delete(id); } });
  };
  await (id ? contentTurn(id, run, last) : run());
}
// 거절당했어도 새로 읽는다. 그사이 저장되거나 바뀐 것이 있을 수 있다.
const contentPlain = (e) => (/failed to fetch|networkerror|load failed/i.test(e.message) ? Error('인터넷 연결이 끊겨 확인하지 못했습니다. 연결을 확인하고 다시 누르세요.') : e);
async function contentThen(work) {
  let bad = null;
  try { await work(); } catch (e) { bad = e; }
  try { await contentLoad(); } catch (e) {
    // 새로 읽지도 못했으면 들고 있는 글로 다시 그려 잠근 단추를 풀고, 읽힐 때까지 10초마다 다시 읽는다.
    bad ??= e;
    contentOld = true;
    contentPaint();
    const again = () => {
      clearTimeout(contentTimer);
      contentTimer = setTimeout(() => { if (mode === 'content') contentLoad(true).catch(again); }, 10000);
    };
    again();
  }
  if (bad) throw contentPlain(bad);
}
async function contentSubmit(form) {
  const f = new FormData(form), text = (k) => String(f.get(k) ?? '').trim(), channel = form.dataset.channel;
  if (form.dataset.ctForm === 'walk') return contentWalkSubmit(form, text);
  if (form.dataset.ctForm === 'start') {
    const draft = text('goal') === 'draft', at = draft ? null : contentStamp(contentNew.at), cards = text('shape') === 'cards' ? Number(text('cards')) : 0;
    if (at && at < now()) throw Error('지난 시각입니다. 앞으로 올 시각을 고르세요.');
    if (!f.getAll('channels').length) throw Error('올릴 곳을 하나 이상 고르세요.');
    // 두 번 눌러도 한 건만 만들어지게 같은 번호로 보낸다.
    contentNew.request ??= crypto.randomUUID();
    const sent = { ...contentNew };
    const r = await api('content', { action: 'start', request_id: contentNew.request, topic: text('topic'), channels: f.getAll('channels'), ...(at ? { publish_at: at } : {}), ...(draft ? { draft: true } : {}), ...(cards ? { cards } : {}) });
    if (!r) return;
    // 보내는 사이에 새로 적은 것은 남긴다.
    for (const [k, empty] of Object.entries({ topic: '', at: '', channels: null, request: null, goal: 'post', shape: 'one' })) if (contentNew[k] === sent[k]) contentNew[k] = empty;
    toast(draft ? '맡겼습니다. 다 되면 ‘초안’에 남습니다.' : contentView.rule?.mode === 'auto' ? '맡겼습니다. 글과 그림이 다 되면 승인 없이 올라갑니다.' : '맡겼습니다. 글이 준비되면 여기에서 승인하세요.');
  } else if (form.dataset.ctForm === 'rule') {
    const sent = contentRuleDraft, { rep, repeat, look, ...rule } = contentRuleOf(form);
    const r = await api('content', { action: 'rule', ...rule, ...(repeat ? { repeat } : {}) });
    if (!r) return;
    if (contentRuleDraft === sent) contentRuleDraft = null;
    toast('저장했습니다.');
  } else if (form.dataset.ctForm === 'paste') {
    const r = await api('content', { action: 'account', op: 'paste', channel, token: text('token') });
    if (!r) return;
    // 쓴 토큰은 화면에 남기지 않는다. 그사이 다시 그려졌으면 새 칸에 옮겨 담겨 있다.
    for (const x of [form, document.querySelector(`[data-ct-form="paste"][data-channel="${channel}"]`)]) x?.reset?.();
    if (r.channels?.find((x) => x.channel === channel)?.choose) {
      await contentTake(r);
      return contentConfirm(channel);
    }
    toast(contentShort[channel] + ' 계정을 연결했습니다.');
  } else {
    if (!(await api('content', { action: 'account', op: 'client', channel, client_id: text('client_id'), client_secret: text('client_secret'), ...(text('config_id') ? { config_id: text('config_id') } : {}) }))) return;
    const r = await api('content', { action: 'account', op: 'start', channel });
    if (r) location.assign(r.url);
    return;
  }
  await contentLoad();
}
// 글을 고치는 동안에는 미리보기, 글자 수, 단추 이름만 바꾼다.
function contentInput(el) {
  if (el.form?.dataset.ctForm === 'start') {
    if (el.name === 'channels') contentNew.channels = [...el.form.querySelectorAll('[name="channels"]:checked')].map((x) => x.value);
    else contentNew[el.name] = el.value;
    if (el.name === 'goal') for (const x of el.form.querySelectorAll('.ct-if-post, .ct-if-draft')) x.hidden = x.classList.contains('ct-if-draft') !== (el.value === 'draft');
    if (el.name === 'shape') el.form.querySelector('.ct-if-cards').hidden = el.value !== 'cards';
    return;
  }
  if (el.form?.dataset.ctForm === 'rule') {
    if (el.name === 'repeat') el.form.querySelector('.ct-repeat').hidden = !el.checked;
    if (el.name === 'look') el.form.querySelector('.ct-own-style').hidden = el.value !== 'own';
    contentRuleDraft = contentRuleOf(el.form);
    el.form.querySelector('.ct-rule-say').textContent = contentRuleSay(contentRuleDraft);
    el.form.querySelector('.ct-unsaved').textContent = '아직 저장하지 않았습니다';
    return;
  }
  const box = el.closest('[data-post]'), post = contentPost(Number(box?.dataset.post));
  if (!post || post.status !== 'review') return;
  const d = contentDraft(post), field = el.name === 'post-channels' ? 'channels' : el.dataset.ctField;
  if (!field) return;
  if (field === 'feedback') { d.feedback = el.value; return; }
  if (field === 'redo') { d.redoText = el.value; return; }
  if (field === 'at') Object.assign(d, { at: el.value, timed: true });
  else d.dirty = true;
  if (field === 'text') d.texts[el.dataset.channel] = el.value;
  if (field === 'alt') d.alts[el.dataset.image] = el.value;
  if (field === 'ai') d.ai = el.checked;
  if (field === 'channels') {
    d.channels = Object.keys(contentShort).filter((c) => (c === el.value ? el.checked : d.channels.includes(c)));
    return contentPaint();
  }
  if (field === 'split') {
    // 켜면 지금 글을 나눠 담고, 끄면 첫 곳의 글로 합친다. 합친 뒤 고치지 않고 다시 켜면 곳마다 쓴 글이 돌아온다.
    if (el.checked) for (const c of Object.keys(contentShort)) d.texts[c] = (d.texts.all === d.merged ? d.texts[c] : undefined) ?? d.texts.all ?? '';
    else {
      for (const c of Object.keys(contentShort)) d.texts[c] = contentTextFor(d, c);
      d.merged = d.texts.all = contentTextFor(d, d.channels[0]);
    }
    d.split = el.checked;
    return contentPaint();
  }
  const turn = field === 'text' && el.dataset.channel !== 'all' && contentLookAt(d) !== el.dataset.channel;
  if (turn) d.look = el.dataset.channel;
  if (turn || field === 'ai') box.querySelector('.ct-look').innerHTML = contentLook(post, d);
  else if (field === 'text' && contentLookAt(d)) box.querySelector('.ct-said').innerHTML = contentSaid(d, contentLookAt(d));
  box.querySelector('.ct-checks').innerHTML = contentChecks(post, d);
  box.querySelector('[data-ct="approve"]').textContent = contentGoLabel(d);
}
async function contentFiles(el) {
  // swap: 이 사진의 자리에 한 장만 바꿔 넣는다. 없으면 고른 사진을 모두 뒤에 붙인다
  const card = el.closest('[data-post]'), id = Number(card.dataset.post), swap = Number(el.dataset?.image) || null, picked = [...el.files].slice(0, swap ? 1 : undefined);
  // 다 올라가기 전에 승인하면 사진이 빠진다. 끝날 때까지 이 글의 단추를 잠그고, 글은 계속 쓸 수 있게 둔다.
  const show = (text) => {
    contentSending.set(id, text);
    const now = document.querySelector(`[data-post="${id}"]`);
    if (!now) return;
    now.querySelectorAll('.ct-go button, .ct-revise button, .ct-edit button, [data-ct-file]').forEach((b) => { b.disabled = true; });
    const label = now.querySelector('.ct-add span');
    if (label) label.textContent = contentAdding(id);
  };
  const files = picked.slice(0, swap ? 1 : 10 - contentPost(id).images.length);
  show('1/' + files.length);
  await contentTurn(id, () => contentThen(async () => {
    try {
      for (const [i, file] of files.entries()) {
        show(i + 1 + '/' + files.length);
        const d = contentDraft(contentPost(id));
        await contentSend(id, d, await contentJpeg(file, d.channels.includes('instagram')), swap);
      }
    } finally {
      contentSending.delete(id);
    }
  }));
  if (picked.length > files.length) throw Error('사진은 10장까지라 ' + (picked.length - files.length) + '장은 넣지 않았습니다.');
}
// 부탁받은 사진 한 장을 그 업무의 사진 칸에 올린다.
async function contentPhotoFor(el) {
  const id = Number(el.dataset.id), deliverable_id = Number(el.dataset.deliverable), [file] = el.files;
  if (!file || contentPhotoSending.has(deliverable_id)) return;
  contentPhotoSending.add(deliverable_id);
  contentPaint();
  await contentThen(async () => {
    try {
      // 피클이 이미 보고한 업무의 자료실은 닫혀 있으므로, 결과물 자리에 바로 올린다.
      const r = await fetch('/api/v1/files/upload?' + new URLSearchParams({ deliverable: deliverable_id, id, name: '올릴 사진.jpg' }), { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: await contentJpeg(file, true) });
      if (!r.ok) throw Error((await r.json().catch(() => ({}))).error || '사진을 올리지 못했습니다.');
      toast('사진을 올렸습니다.');
    } finally {
      contentPhotoSending.delete(deliverable_id);
    }
  });
}
const contentUnsaved = () => !!contentRuleDraft || contentSending.size > 0 || contentPhotoSending.size > 0 || [...contentDrafts].some(([id, d]) => d.dirty && contentPost(id)?.status === 'review');
// 피클 전용 화면의 업무 안: 최종 보고 전에 비서가 올린 글과 사진을 본다.
// 이 화면은 업무를 저절로 고르고 저절로 새로 읽는다. 그래서 단추를 눌렀을 때만 글을 읽는다(읽으면 '본 글'이 된다).
const contentAsking = new Set();
function contentUploaded(j) {
  const now = state?.content_posts?.[j.id];
  if (!now) return '';
  const p = contentSeen.get(j.id), fresh = p?.version >= now.version && p.mode === now.mode;
  return `<section class="followup-note ct-uploaded"><h3>올라온 글</h3><div data-ct-uploaded="${j.id}">${fresh ? contentUploadedBody(j.id, p) : contentButton('올라온 글 보기', 'post-see', 'light', `data-id="${j.id}"`)}</div></section>`;
}
async function contentAskPost(id) {
  if (contentAsking.has(id)) return;
  contentAsking.add(id);
  let html;
  try {
    const { post } = await agentCall('ieum_post', { op: 'get', id });
    contentSeen.set(id, post);
    html = contentUploadedBody(id, post);
  } catch (e) {
    html = `<p class="ct-warn">글을 읽지 못했습니다. ${h(e.message)}</p>${contentButton('다시 보기', 'post-see', 'light', `data-id="${id}"`)}`;
  } finally {
    contentAsking.delete(id);
  }
  const box = document.querySelector(`[data-ct-uploaded="${id}"]`);
  if (box) box.innerHTML = html;
}
function contentUploadedBody(id, p) {
  return `${p.mode === 'auto' ? `<p>승인 없이 올리는 콘텐츠입니다. ${p.images.some((x) => x.locked) ? '볼 수 없는 사진이 있어 최종 보고 뒤 관리자가 확인합니다.' : '최종 보고를 저장하면 바로 올라갑니다.'}</p>` : ''}${p.note ? `<p>${h(p.note)}</p>` : ''}
    ${Object.entries(p.checks).map(([c, check]) => `<h4>${contentShort[c]}</h4><div class="prose">${h(p.texts[c] ?? p.texts.all ?? '')}</div>${check.problems.length ? `<p class="ct-warn">${h(check.problems.join(' '))}</p>` : ''}`).join('')}
    <div class="ct-seen">${p.images.map((x, i) => (x.locked ? `<small>사진 ${i + 1}: 볼 수 없는 사진(공유하지 않았거나 1MB 초과)</small>` : x.file_id ? contentButton('사진 ' + (i + 1) + ' 보기', 'photo-see', 'light', `data-id="${id}" data-image="${x.file_id}"`) : `<small>사진 ${i + 1}: 관리자가 직접 넣은 사진</small>`)).join('')}</div>`;
}
// 사진은 누를 때 읽어 단추 자리에 보여 준다.
async function contentSee(b) {
  const r = await api('rpc', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_post', arguments: { op: 'image', id: Number(b.dataset.id), file_id: Number(b.dataset.image) } } });
  const list = r?.result?.content ?? [], x = list.find((c) => c.type === 'image');
  if (r?.result?.isError || !x || !/^image\/(?:jpeg|png|gif|webp)$/.test(x.mimeType) || !/^[\w+/=]+$/.test(x.data)) throw Error(list[0]?.text || '사진을 열지 못했습니다.');
  const picture = document.createElement('img');
  picture.src = `data:${x.mimeType};base64,${x.data}`;
  picture.alt = b.textContent.replace(' 보기', '');
  b.replaceWith(picture);
}
// 업무함 맨 위: 승인할 글이나 올리지 못한 글이 있을 때만
function contentHint() {
  const w = !DEMO && isOwner() ? state?.content_waiting : null;
  if (!w) return '';
  return `<li class="todo ct-hint"><div class="todo-text"><b>${[w.review && '승인할 글 ' + w.review + '건', w.ask && '사진이나 글이 필요한 콘텐츠 ' + w.ask + '건', w.problem && '확인이 필요한 글 ' + w.problem + '건'].filter(Boolean).join(' · ')}</b>
    <span>${w.review ? '글과 사진을 보고 승인하면 올라갑니다.' : w.ask ? '사진을 올리거나 글을 직접 쓸 수 있습니다.' : '올리지 못한 까닭을 확인하세요.'}${w.draw ? ` 이 가운데 ${w.draw}건은 그림을 그릴 비서가 없어 사진이 비어 있습니다. 비서를 연결하거나 사진을 직접 넣어 주세요(인스타그램은 사진이 있어야 올라갑니다).` : ''}</span></div><div class="todo-actions"><a class="todo-go" href="#content">콘텐츠 열기</a>${w.draw ? '<a class="todo-go" href="#operations">비서 연결 보기</a>' : ''}</div></li>`;
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const guard = async (el, work) => {
    if (el.disabled) return;
    const walk = !!el.closest?.('.ct-walk');
    contentFocus = document.activeElement === el ? contentKey(el) : '';
    el.disabled = true;
    // 콘텐츠 화면에만 오류 자리가 있다. 다른 화면에서는 빈 알림이 뜬다.
    if (mode === 'content') error('');
    if (walk) contentWalkOops(Error(''));
    try { await work(); } catch (e) { if (!walk || !contentWalkOops(e)) error(e.message); } finally { el.disabled = false; contentFocus = ''; }
    // 잠그는 동안 초점이 빠졌으면 누르던 단추로 돌려준다(키보드).
    if (walk && el.isConnected && document.activeElement === document.body) el.focus({ preventScroll: true });
  };
  // 안내가 방금 바뀌었으면 두 번 누르기의 둘째 누름이다. 새 화면의 단추로 세지 않는다.
  const early = (e) => Date.now() - contentWalkTime < 400 && !!e?.target?.closest?.('#ct-body');
  document.addEventListener('click', (e) => {
    const b = e?.target?.closest?.('[data-ct]');
    if (early(e)) return e.preventDefault();
    if (!b) return;
    e.preventDefault();
    guard(b, () => contentClick(b));
  });
  document.addEventListener('submit', (e) => {
    const form = e?.target?.closest?.('[data-ct-form]');
    if (!form) return;
    e.preventDefault();
    if (early(e) || (contentLetters && form.dataset.ctForm === 'walk')) return;
    guard(form.querySelector('button:not([type="button"])'), () => contentSubmit(form));
  });
  document.addEventListener('input', (e) => { if (mode === 'content' && e?.target?.closest?.('.ct') && e.target.type !== 'file') contentInput(e.target); });
  document.addEventListener('change', (e) => { if (e?.target?.matches?.('[data-ct-file]')) guard(e.target, () => contentFiles(e.target)); else if (e?.target?.matches?.('[data-ct-photo]')) guard(e.target, () => contentPhotoFor(e.target)); });
  document.addEventListener('compositionstart', (e) => { if (e?.target?.closest?.('#ct-body')) contentLetters = 'typing'; });
  document.addEventListener('compositionend', () => {
    const paint = contentLetters === 'paint';
    contentLetters = null;
    // 마지막 글자가 input으로 담긴 다음에 그린다.
    if (paint) setTimeout(contentPaint);
  });
  if (typeof window !== 'undefined') window.addEventListener?.('beforeunload', (e) => { if (contentUnsaved()) e.preventDefault(); });
}
