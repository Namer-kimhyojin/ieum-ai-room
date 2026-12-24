// 콘텐츠: 피클이 나눠 맡기고 → 비서들이 조사·기획하고 → 뮤즈가 글을 올리면 → 내가 승인한 글만 이음이 게시한다.
// 화면 셋  #content 발행 · #content-rule 자동 설정 · #content-accounts 계정 연결
// 단추는 data-ct 속성만 쓰고 app.js의 data-action 처리와 섞지 않는다(ui/care.js와 같은 방식).
let contentView = null, contentTimer, contentPhotos = null, contentFocus = '', contentLetters = null;
let contentRuleDraft = null; // 저장하지 않은 자동 설정
let contentSaves = 0; // 이 화면에서 글을 저장한 횟수
let contentOld = false; // 저장이나 사진 올리기 뒤 새로 읽지 못해, 보이는 글이 서버와 다를 수 있다
const contentDrafts = new Map(); // 글 번호 → 저장하기 전에 고친 내용
const contentTurns = new Map(); // 글 번호 → 그 글에 하고 있는 일
const contentSending = new Map(); // 글 번호 → 올리고 있는 사진. 예) '1/3'
const contentLocks = new Map(); // 글 번호 → 잠근 까닭(approve 발행, revise-send 고칠 점 보내기)
const contentSeen = new Map(); // 업무 번호 → 피클 전용 화면에서 읽은 글
const contentNew = { topic: '', at: '', channels: null, request: null };
const contentShort = { instagram: '인스타그램', threads: '쓰레드', facebook: '페이스북' };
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
const contentLength = (channel, text) => channel === 'threads'
  ? [...text].reduce((n, c) => n + (/\p{Extended_Pictographic}/u.test(c) ? new TextEncoder().encode(c).length : 1), 0) : [...text].length;

// ── 고치는 중인 글 ───────────────────────────────────────────
function contentDraft(p) {
  const old = contentDrafts.get(p.id);
  if (old?.version === p.version) return old;
  // 고치는 사이 다른 곳(뮤즈, 다른 기기, 늦게 온 사진)에서 바뀌었으면 쓰던 글을 두고 알려 준다.
  if (old?.dirty) return Object.assign(old, { version: p.version, moved: true, moves: old.moves + 1 });
  const d = {
    version: p.version,
    texts: { ...p.texts },
    split: contentChannelsOf(p.texts).length > 0,
    channels: [...p.channels],
    ai: p.ai_label,
    alts: Object.fromEntries(p.images.map((x) => [x.id, x.alt || ''])),
    // 정해 둔 시각이 이미 지났으면 비워 둔다. 단추에 '지금 발행'이라고 보인다.
    at: old?.timed ? old.at : p.publish_at && p.publish_at > contentNow() + 60 ? contentLocal(p.publish_at) : '',
    timed: !!old?.timed,
    feedback: old?.feedback ?? '', // 뮤즈에게 보낼 고칠 점
    asking: !!old?.asking,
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
const contentAlt = (d, x) => d.alts[x.id] ?? x.alt ?? '';
// 서버에 저장되면 화면이 들고 있는 글의 버전도 함께 올린다. 그래야 그사이 더 쓴 글이 남는다.
function contentSaved(id, d, version) {
  contentSaves++;
  d.version = version;
  const p = contentPost(id);
  if (p) p.version = version;
}
// 한 글에 하는 일은 누른 순서대로 하나씩 한다. 예) 저장이 끝나기 전에 발행을 눌러도 저장한 글이 올라간다.
// strict: 앞의 일이 실패하면 하지 않는다. 예) 사진 빼기가 실패했는데 발행하면 뺀 사진이 올라간다.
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

// ── 발행 화면 ────────────────────────────────────────────────
function contentTodo(v) {
  const steps = [
    ['게시 계정 연결', v.accounts.some((a) => a.connected), '#content-accounts', '연결하기'],
    ['계정 소개와 말투 적기', !!v.rule, '#content-rule', '적기'],
    [(v.missing.length ? v.missing : ['pickle', 'muse']).map((k) => names[k]).join('·') + ' 연결', !v.missing.length, '#operations-' + (v.missing[0] || 'muse'), '연결하기'],
  ];
  if (steps.every((s) => s[1])) return '';
  return `<section class="ct-card ct-todo"><h2>시작 준비</h2><ol>${steps.map(([label, ok, to, act]) =>
    `<li class="${ok ? 'is-done' : ''}">${ok ? icon('check') : '<i></i>'}<span>${label}</span>${ok ? '<small>끝남</small>' : `<a class="inline-link" href="${to}">${act}</a>`}</li>`).join('')}</ol></section>`;
}
const contentPicks = (list, chosen, name) => `<div class="ct-picks" role="group" aria-label="올릴 곳">${list.map((a) =>
  `<label class="ct-pick"><input type="checkbox" name="${name}" value="${a.channel}" ${chosen.includes(a.channel) ? 'checked' : ''}><span>${contentShort[a.channel]}</span></label>`).join('')}</div>`;
function contentAsk(v) {
  if (!v.rule || v.missing.length) return '';
  const chosen = contentNew.channels ?? v.rule.channels, auto = v.rule.mode === 'auto';
  return `<form class="ct-card ct-ask" data-ct-form="start"><h2>새 콘텐츠 맡기기</h2>
    ${auto ? '<p class="ct-warn">승인 없이 올리기가 켜져 있습니다. 피클이 확인하면 바로 올라갑니다. <a class="inline-link" href="#content-rule">바꾸기</a></p>' : ''}
    <label class="ct-field"><span>주제 <small>비워 두면 비서들이 정합니다</small></span>
      <textarea name="topic" rows="2" maxlength="500" placeholder="예: 이번 주 새로 나온 소금빵">${h(contentNew.topic)}</textarea></label>
    <div class="ct-row"><div class="ct-field"><span>올릴 곳</span>${contentPicks(v.accounts, chosen, 'channels')}</div>
      <label class="ct-field"><span>게시할 시각 <small>${auto ? '비워 두면 확인이 끝나는 대로 올립니다' : '비워 두면 승인할 때 정합니다'}</small></span><input type="datetime-local" name="at" value="${h(contentNew.at)}"></label></div>
    <div class="actions"><button class="primary">피클에게 맡기기</button></div></form>`;
}
const contentStepText = { done: '끝남', now: '진행 중', next: '대기', blocked: '멈춤', stopped: '취소됨' };
function contentMaking(c) {
  return `<article class="ct-card ct-making"><div class="ct-title"><h3>${contentTitle(c.title)}</h3><small>${contentNamesOf(c.channels)}${c.publish_at ? ' · ' + contentDay(c.publish_at) + ' 게시 예정' : ''}${c.mode === 'auto' ? ' · 승인 없이 게시' : ''}</small></div>
    <ol class="ct-steps">${c.steps.map((s) => `<li class="is-${s.state}">${avatar(s.role)}<b>${names[s.role]}</b><span>${s.label}</span><small>${contentStepText[s.state]}</small></li>`).join('')}
      <li class="is-next">${avatar('owner')}<b>나</b><span>${c.mode === 'auto' ? '저절로 게시' : '승인'}</span><small>대기</small></li></ol>
    <div class="actions">${c.job_id ? contentButton('업무 보기', 'job', 'light', `data-id="${c.job_id}"`) : ''}${contentButton('그만두기', 'drop', 'flat', `data-id="${c.id}" data-sure="정말 그만두기"`)}</div></article>`;
}
const contentNamesOf = (list) => list.map((c) => contentShort[c]).join('·');
// 올릴 곳마다 글자 수와 고칠 것. 글을 고치는 동안에도 이 부분만 다시 그린다.
function contentChecks(p, d) {
  return d.channels.map((c) => {
    const text = contentTextFor(d, c).trim(), n = contentLength(c, text), max = contentView.limits[c].text;
    const a = contentView.accounts.find((x) => x.channel === c);
    const bad = [];
    if (a.choose) bad.push(`올릴 ${c === 'facebook' ? '페이지를' : '계정을'} 먼저 고르세요.`);
    else if (!a.connected || a.problem) bad.push('계정을 먼저 연결하세요.');
    if (n > max) bad.push(n - max + '자를 줄이세요.');
    if (!text && !p.images.length) bad.push('글이나 사진이 필요합니다.');
    // 글자 수 말고 서버가 알려 준 것(해시태그·링크·사진 수)은 저장된 글 기준으로 보여 준다.
    if (!d.dirty) bad.push(...(p.checks[c]?.problems || []).filter((x) => !/글이 [\d,]+자|글이나 사진/.test(x)));
    else if (c === 'instagram' && !p.images.length) bad.push('사진이 한 장은 있어야 합니다.');
    return `<li class="${bad.length ? 'is-bad' : ''}"><b>${contentShort[c]}</b><span>${n.toLocaleString('ko-KR')} / ${max.toLocaleString('ko-KR')}자</span>${bad.length ? `<em>${h(bad.join(' '))}</em>` : ''}</li>`;
  }).join('');
}
// 승인할 때 화면이 바꿔 올릴 사진이 있으면 미리 알린다.
function contentFixes(p, d) {
  const n = p.images.filter((x) => contentBad(x, d.channels)).length;
  return n ? `<small>사진 ${n}장은 올릴 때 크기와 형식을 맞춥니다. 비율이 맞지 않으면 자르지 않고 흰 여백을 넣습니다.</small>` : '';
}
const contentGoLabel = (d) => (d.at ? contentDay(contentStamp(d.at)) + '에 발행' : '지금 발행');
function contentEditor(p) {
  const d = contentDraft(p), off = contentSending.has(p.id) ? 'disabled' : '', lock = contentLocks.get(p.id), area = (c, label) => `<label class="ct-field"><span>${label}</span><textarea rows="${c === 'all' ? 7 : 5}" data-ct-field="text" data-channel="${c}">${h(c === 'all' ? d.texts.all ?? '' : contentTextFor(d, c))}</textarea></label>`;
  return `<article class="ct-card ct-post" data-post="${p.id}"${lock ? ' inert' : ''}><div class="ct-title"><h3>${contentTitle(p.title)}</h3>${p.job_id ? contentButton('조사·기획 보기', 'job', 'flat', `data-id="${p.job_id}"`) : ''}</div>
    ${d.moved ? `<p class="ct-warn">그사이 글이나 사진이 바뀌었습니다. 아래는 고치던 글이고, 저장하면 이 글로 바뀝니다. ${contentButton('바뀐 글 불러오기', 'reset', 'flat')}</p>` : ''}
    ${p.note ? `<p class="ct-warn">${h(p.note)}</p>` : ''}${p.checked ? `<div class="ct-note">${avatar('pickle')}<div class="rich">${rich(p.checked.length > 600 ? p.checked.slice(0, 600) + '…' : p.checked)}</div></div>` : ''}
    <div class="ct-photos">${p.images.map((x, i) => `<figure><img src="/api/content/image?id=${x.id}" alt="${h(x.alt || '올릴 사진 ' + (i + 1))}" loading="lazy" width="${x.width}" height="${x.height}">
        <figcaption>${i ? contentButton('앞으로', 'photo-first', 'flat', `data-image="${x.id}" ${off}`) : '<small>첫 사진</small>'}${contentButton('빼기', 'photo-drop', 'flat', `data-image="${x.id}" aria-label="사진 ${i + 1} 빼기" ${off}`)}</figcaption>
        <input type="text" data-ct-field="alt" data-image="${x.id}" maxlength="1000" value="${h(contentAlt(d, x))}" placeholder="사진 설명(선택)" aria-label="사진 ${i + 1} 설명"></figure>`).join('')}
      ${p.images.length < 10 ? `<label class="ct-add">${icon('plus')}<span role="status">${contentAdding(p.id)}</span><input type="file" accept="image/*" multiple data-ct-file ${off}></label>` : ''}</div>${contentFixes(p, d)}
    ${d.split ? d.channels.map((c) => area(c, contentShort[c] + ' 글')).join('') : area('all', '글')}
    <label class="ct-check"><input type="checkbox" data-ct-field="split" ${d.split ? 'checked' : ''}> 올릴 곳마다 글을 다르게 쓰기</label>
    <div class="ct-field"><span>올릴 곳</span>${contentPicks(contentView.accounts, d.channels, 'post-channels')}</div>
    <ul class="ct-checks">${contentChecks(p, d)}</ul>
    <label class="ct-check"><input type="checkbox" data-ct-field="ai" ${d.ai ? 'checked' : ''}> ‘AI로 만듦’ 표시 붙이기 <small>AI가 만든 사진을 쓰면 켜 두세요</small></label>
    <div class="ct-go"><label class="ct-field"><span>게시할 시각 <small>비우면 지금</small></span><input type="datetime-local" data-ct-field="at" value="${h(d.at)}"></label>
      <div class="actions">${contentButton('버리기', 'remove', 'flat', 'data-sure="정말 버리기" ' + off)}${p.job_id ? contentButton('뮤즈에게 고쳐 달라기', 'revise', 'light', off) : ''}${contentButton('저장', 'save', 'light', off)}${contentButton(lock === 'approve' ? '발행하는 중' : contentGoLabel(d), 'approve', 'primary', off)}</div></div>
    <div class="ct-revise" ${d.asking ? '' : 'hidden'}><label class="ct-field"><span>고칠 점</span><textarea rows="2" maxlength="1000" data-ct-field="feedback" placeholder="예: 첫 문장을 더 짧게, 영업시간을 넣어 주세요">${h(d.feedback)}</textarea></label>
      <div class="actions">${contentButton(lock === 'revise-send' ? '보내는 중' : '보내기', 'revise-send', 'primary', off)}</div></div></article>`;
}
const contentAdding = (id) => (contentSending.has(id) ? '사진 올리는 중 ' + contentSending.get(id) : '사진 넣기');
// 5분 점검이 없는 설치본(ChatGPT Sites)은 누가 열거나 조회할 때만 예약을 이어 간다.
const contentLate = () => (typeof personalSite !== 'undefined' && personalSite
  ? '<p class="ct-lead">이 협업실은 정한 시각에 저절로 깨어나지 못합니다. 그 시각 뒤에 협업실을 열거나 비서가 조회하면 올라갑니다. 하루가 지나면 올리지 않습니다.</p>' : '');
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
  return `<ul class="ct-targets">${p.targets.map((t) => {
    const link = t.status === 'done' && /^https:\/\//.test(t.url || '') ? `<a class="inline-link" href="${h(t.url)}" target="_blank" rel="noopener noreferrer">글 보기 ↗</a>` : '';
    const label = t.status === 'wait' && t.next_at > contentNow() + 90 ? contentDay(t.next_at) : contentTargetText[t.status];
    const r = t.reaction, seen = r ? [r.views !== undefined && '조회 ' + r.views, '좋아요 ' + r.likes, '댓글 ' + r.comments].filter(Boolean).join(' · ') : '';
    const at = `data-channel="${t.channel}"`;
    const who = t.status === 'done' ? '' : contentWhere(t.channel), asked = t.status === 'check';
    return `<li class="is-${t.status}"><b>${contentShort[t.channel]}</b>${who && !asked ? `<small>${who}</small>` : ''}<span class="ct-state">${label}</span>${link}${seen ? `<small>${seen}</small>` : ''}
      ${t.error && t.status !== 'done' ? `<p>${h(t.error)}</p>` : ''}
      ${t.status === 'failed' ? contentButton('다시 시도', 'retry', 'light', at) + (p.targets.every((x) => x.status === 'failed') ? '' : skip(at)) : ''}
      ${t.status === 'wait' && some ? skip(at) : ''}
      ${asked ? contentButton('올라가 있음', 'posted', 'light', at) + contentButton('안 올라감 · 다시 올리기', 'missing', 'flat', at) + (who ? `<small>다시 올리면 ${who}에 올라갑니다</small>` : '') : ''}</li>`;
  }).join('')}</ul>`;
}
function contentSent(p) {
  const text = contentTextFor({ split: true, texts: p.texts }, p.channels[0]), going = p.targets.some((t) => t.status !== 'wait');
  return `<article class="ct-card ct-sent" data-post="${p.id}">${p.images[0] ? `<img src="/api/content/image?id=${p.images[0].id}" alt="" loading="lazy" width="72" height="72">` : ''}
    <div><div class="ct-title"><h3>${contentTitle(p.title)}</h3><small>${p.publish_at ? contentDay(p.publish_at) : ''}${p.approved_by === 'pickle' ? ' · 승인 없이 게시' : ''}</small></div>
      <p class="ct-text">${h(text)}</p>${contentTargets(p)}
      ${p.status === 'scheduled' && !going ? `<div class="actions">${contentButton('멈추고 고치기', 'hold')}</div>` : ''}
      ${p.status === 'failed' && p.targets.every((t) => t.status === 'failed') ? `<div class="actions">${contentButton('고치기', 'hold')}${contentButton('버리기', 'remove', 'flat', 'data-sure="정말 버리기"')}</div>` : ''}</div></article>`;
}
function contentPosts(v) {
  const has = (p) => p.targets.some((t) => ['failed', 'check'].includes(t.status));
  const groups = [
    ['확인이 필요한 글', v.posts.filter((p) => p.status !== 'review' && has(p)).map(contentSent)],
    ['승인 기다림', v.posts.filter((p) => p.status === 'review').map(contentEditor)],
    ['만드는 중', v.contents.map(contentMaking)],
    ['예약', v.posts.filter((p) => p.status === 'scheduled' && !has(p)).map(contentSent)],
    ['올린 글', v.posts.filter((p) => p.status === 'done' && !has(p)).map(contentSent)],
  ].filter(([, list]) => list.length);
  const draw = (list) => list.map(([title, cards]) => `<section class="ct-group"><h2>${title} <small>${cards.length}건</small></h2>${cards.join('')}</section>`).join('');
  // 내가 할 일이 먼저, 새로 맡기기는 그다음
  const mine = groups.filter(([title]) => ['확인이 필요한 글', '승인 기다림'].includes(title));
  return contentTodo(v) + contentWarn(v) + contentLate() + draw(mine) + contentAsk(v) +
    (v.accounts.some((a) => a.connected) ? `<p class="ct-own">비서 없이 올릴 글이 있나요? ${contentButton('직접 쓰기', 'write', 'flat')}</p>` : '') +
    draw(groups.filter((g) => !mine.includes(g)));
}
function contentWarn(v) {
  const broken = v.accounts.filter((a) => a.connected && a.problem).map((a) => a.name);
  return (broken.length ? `<p class="ct-warn">${broken.join('·')} 연결이 끊겼습니다. <a class="inline-link" href="#content-accounts">다시 연결하기</a></p>` : '') +
    (v.rule?.problem ? `<p class="ct-warn">${h(v.rule.problem)}</p>` : '') +
    (contentPhotos === false && v.accounts.some((a) => a.connected && a.channel !== 'facebook')
      ? '<p class="ct-warn">이 협업실은 로그인한 사람만 열 수 있어, 인스타그램·쓰레드가 사진을 가져가지 못합니다. 쓰레드 글과 페이스북은 올릴 수 있습니다.</p>' : '');
}

// ── 자동 설정 ────────────────────────────────────────────────
function contentRulePage(v) {
  const r = { ...(v.rule || { about: '', audience: '', tone: '', avoid: '', topics: '', channels: v.accounts.filter((a) => a.connected).map((a) => a.channel), mode: 'review', repeat: null }), ...contentRuleDraft };
  const rep = r.rep || r.repeat || { days: [1, 4], time: '09:00', lead: 24 };
  const line = (name, label, hint, rows, max) => `<label class="ct-field"><span>${label}</span><textarea name="${name}" rows="${rows}" maxlength="${max}" placeholder="${hint}">${h(r[name])}</textarea></label>`;
  return `<form class="ct-card ct-rule" data-ct-form="rule"><h2>비서들이 참고할 내용</h2>
    ${line('about', '계정 소개', '예: 포항의 동네 빵집입니다. 매일 아침 구운 빵과 가게 소식을 전합니다.', 3, 1000)}
    <div class="ct-row">${line('audience', '읽는 사람', '예: 근처에 사는 20~40대', 2, 300)}${line('tone', '말투', '예: 다정하고 짧게, 존댓말', 2, 300)}</div>
    ${line('topics', '다룰 주제', '예: 새 메뉴, 빵 굽는 과정, 단골 이야기', 3, 1500)}
    ${line('avoid', '피할 것', '예: 다른 가게와 비교, 과장된 표현, 확인 안 된 가격', 2, 500)}
    <div class="ct-field"><span>올릴 곳</span>${contentPicks(v.accounts, r.channels, 'channels')}</div>
    <h2>올리는 방법</h2>
    <div class="ct-modes" role="radiogroup" aria-label="올리는 방법">
      <label><input type="radio" name="mode" value="review" ${r.mode === 'auto' ? '' : 'checked'}><span><b>내가 승인한 뒤 올리기</b><small>글과 사진을 보고 누른 것만 올라갑니다</small></span></label>
      <label><input type="radio" name="mode" value="auto" ${r.mode === 'auto' ? 'checked' : ''}><span><b>승인 없이 올리기</b><small>피클이 확인하면 바로 올라갑니다. 올린 글은 이음에서 지울 수 없습니다</small></span></label></div>
    <h2>정한 요일에 저절로 만들기</h2>
    <label class="ct-check"><input type="checkbox" name="repeat" ${r.repeat ? 'checked' : ''}> 요일마다 한 건씩 만들기</label>
    <div class="ct-repeat" ${r.repeat ? '' : 'hidden'}><div class="ct-picks ct-week" role="group" aria-label="올릴 요일">${contentWeek.map((d, i) =>
      `<label class="ct-pick"><input type="checkbox" name="days" value="${i}" ${rep.days.includes(i) ? 'checked' : ''}><span>${d}</span></label>`).join('')}</div>
      <div class="ct-row"><label class="ct-field"><span>올릴 시각 <small>한국 시간</small></span><input type="time" name="time" value="${h(rep.time)}"></label>
        <label class="ct-field"><span>만들기 시작</span><select name="lead">${[[6, '6시간 전'], [12, '12시간 전'], [24, '하루 전'], [48, '이틀 전']].map(([n, t]) => `<option value="${n}" ${rep.lead === n ? 'selected' : ''}>${t}</option>`).join('')}</select></label></div>${contentLate()}
      ${r.next_at && !contentRuleDraft ? `<p>다음 게시: ${contentDay(r.next_at, 'Asia/Seoul')} (한국 시간)</p>` : ''}</div>
    <div class="actions">${contentRuleDraft ? '<small>아직 저장하지 않았습니다</small>' : ''}<button class="primary">저장</button></div></form>`;
}
// 자동 설정 칸에 적은 그대로. 저장하기 전에 다른 탭에 다녀와도 남게 들고 있는다.
function contentRuleOf(form) {
  const f = new FormData(form), text = (k) => String(f.get(k) ?? '');
  const rep = { days: f.getAll('days').map(Number), time: text('time'), lead: Number(f.get('lead')) };
  return { ...Object.fromEntries(['about', 'audience', 'tone', 'avoid', 'topics'].map((k) => [k, text(k)])), channels: f.getAll('channels'), mode: text('mode'), repeat: f.get('repeat') ? rep : null, rep };
}

// ── 계정 연결 ────────────────────────────────────────────────
const contentMeta = '<a class="inline-link" href="https://developers.facebook.com/apps/" target="_blank" rel="noopener noreferrer">메타 개발자 화면 ↗</a>';
const contentHow = {
  instagram: ['프로페셔널 계정(비즈니스·크리에이터)만 됩니다. 인스타그램 앱 → 설정에서 무료로 바꿀 수 있습니다.',
    [contentMeta + '에서 앱을 만들고 이용 사례로 ‘Instagram에서 메시지 및 콘텐츠 관리’를 고릅니다.', '이용 사례의 ‘맞춤 설정’ → ‘API setup with Unified login’(통합 로그인)에서 <b>새로운 구성 만들기</b> → ‘템플릿으로 만들기’를 누릅니다. 만든 뒤 보이는 구성 ID는 로그인으로 연결할 때만 씁니다.', '앱 역할에서 내 계정을 Instagram 테스터로 추가하고, 인스타그램 웹사이트의 설정 → 웹사이트 권한 → 앱 및 웹사이트에서 초대를 수락합니다.', '앞의 통합 로그인 화면으로 돌아와 ‘액세스 토큰 생성’에서 내 계정을 추가하고 <b>토큰 생성</b>을 누릅니다. 토큰은 한 번만 보이니 바로 복사해 아래에 붙여 넣습니다.']],
  threads: ['공개 계정이 필요합니다.',
    [contentMeta + '에서 앱을 만들고 이용 사례로 Threads API를 고릅니다.', '‘맞춤 설정’에서 threads_content_publish와 threads_manage_insights 권한을 추가합니다.', '‘돌아올 주소’를 앱의 리디렉션 주소 칸에 넣습니다.', '앱 역할에 내 계정을 Threads 테스터로 넣고, 쓰레드 설정 → 계정 → 웹사이트 권한에서 수락합니다.', '<b>Threads 앱 ID</b>와 시크릿 코드를 아래에 넣고 로그인합니다.']],
  facebook: ['페이지에만 올릴 수 있습니다. 개인 프로필은 메타가 허용하지 않습니다.',
    [contentMeta + '에서 앱을 만들고 이용 사례로 페이지 관리를 고릅니다.', '‘맞춤 설정’에서 pages_manage_posts와 pages_read_engagement 권한을 추가합니다.', '‘돌아올 주소’를 ‘비즈니스용 Facebook 로그인’ → 설정의 리디렉션 주소 칸에 넣습니다.', '앱 ID와 시크릿 코드를 아래에 넣고 로그인합니다.', '앱을 <b>라이브</b>로 바꿉니다. 앱 아이콘과 개인정보처리방침·데이터 삭제 안내 주소가 필요합니다. 개발 중이면 올린 글이 나에게만 보입니다.']],
};
// 사용 안내에도 같은 순서를 보여 준다.
const contentGuide = () => Object.entries(contentHow).map(([k, [need, steps]]) =>
  `<details class="guide-extra"><summary>${contentShort[k]} 연결하기</summary><p>${need}</p><ol>${steps.map((s) =>
    `<li>${s.replace('아래에', '콘텐츠 → 계정 연결 화면에').replace('‘돌아올 주소’를', '콘텐츠 → 계정 연결 화면에 적힌 ‘돌아올 주소’를')}</li>`).join('')}</ol></details>`).join('');
function contentAccount(a) {
  const [need, steps] = contentHow[a.channel], place = a.channel === 'facebook' ? '페이지' : '계정';
  const state = a.problem ? ['다시 연결 필요', 'is-bad'] : a.connected ? ['연결됨', 'is-on'] : a.choose ? [place + ' 고르기', ''] : a.pending ? ['로그인 기다리는 중', ''] : ['연결 전', ''];
  const login = `<form data-ct-form="client" data-channel="${a.channel}" class="ct-login">${a.channel === 'instagram' ? '<p>인스타그램 계정이 내 비즈니스 포트폴리오에 들어 있어야 고를 수 있습니다. 로그인 창에 다른 계정이 먼저 골라져 있을 수 있으니 계정 이름을 꼭 확인하세요. ‘돌아올 주소’는 통합 로그인 화면의 ‘새 리디렉션 URL 등록’에 넣습니다.</p>' : ''}<div class="ct-row"><label class="ct-field"><span>${a.channel === 'threads' ? 'Threads 앱 ID' : '앱 ID'}</span><input name="client_id" inputmode="numeric" autocomplete="off" spellcheck="false"></label>
      <label class="ct-field"><span>앱 시크릿 코드</span><input name="client_secret" type="password" autocomplete="off" spellcheck="false"></label></div>
      ${a.channel === 'threads' ? '' : `<label class="ct-field"><span>구성 ID${a.channel === 'facebook' ? ' (없으면 비워 두세요)' : ''}</span><input name="config_id" inputmode="numeric" autocomplete="off" spellcheck="false"></label>`}
      ${a.channel === 'instagram' ? '<p>예전 방식(Instagram 로그인)으로 만든 앱이면 Instagram 앱 ID를 적고 구성 ID는 비워 두세요.</p>' : ''}
      <div class="ct-copy"><span>돌아올 주소</span><code id="ct-return-${a.channel}">${h(a.redirect_uri)}</code>${contentButton('복사', 'copy-return', 'light', `data-channel="${a.channel}"`)}</div>
      <div class="actions"><button class="${a.paste && a.channel === 'instagram' ? 'light' : 'primary'}">저장하고 로그인</button></div></form>`;
  const paste = `<form data-ct-form="paste" data-channel="${a.channel}" class="ct-paste"><label class="ct-field"><span>토큰</span><input name="token" type="password" autocomplete="off" spellcheck="false" placeholder="메타 화면에서 만든 토큰"></label>
      <div class="actions"><button class="${a.channel === 'instagram' ? 'primary' : 'light'}">연결하기</button></div></form>`;
  const ways = a.channel === 'instagram' ? paste + `<details><summary>앱 ID로 로그인해서 연결하기</summary>${login}</details>`
    : login + (a.paste ? `<details><summary>토큰이 이미 있나요?</summary>${paste}</details>` : '');
  const open = !a.connected || a.problem, saved = a.channel === 'instagram' && a.client && !a.connected && !a.choose;
  const left = (list, status) => contentView.posts.filter((p) => (!status || p.status === status) && p.targets.some((t) => t.channel === a.channel && list.includes(t.status))).length;
  const booked = left(['wait', 'working'], 'scheduled'), asked = left(['check']);
  return `<section class="ct-card ct-account" data-account="${a.channel}" data-state="${[a.connected, a.choose, a.problem, a.client].map((x) => Number(!!x)).join('')}"><div class="ct-title"><h2>${a.name}</h2><span class="ct-badge ${state[1]}">${state[0]}</span></div>
    ${a.connected ? `<p class="ct-who"><b>${a.channel === 'facebook' ? '' : '@'}${h(a.account)}</b>${a.problem ? ' · ' + h(a.problem) : ''}</p>` : `<p>${need}</p>`}
    ${booked ? `<p>예약한 글 ${booked}건${a.connected ? `이 이 ${place}에` : a.choose ? `이 지금 고르는 ${place}에` : `은 새로 연결하는 ${place}에`} 올라갑니다. 아니면 <a class="inline-link" href="#content">발행</a>에서 먼저 멈추세요.</p>` : ''}${asked ? `<p>올라갔는지 확인할 글이 ${asked}건 있습니다. <a class="inline-link" href="#content">발행</a>에서 답해 주세요.</p>` : ''}
    ${a.pick ? `<div class="ct-pages" id="ct-pages-${a.channel}">${contentButton(a.choose ? `올릴 ${place} 고르기` : `다른 ${place === '계정' ? '계정으로' : '페이지로'} 바꾸기`, 'pages', a.choose ? 'primary' : 'light', `data-channel="${a.channel}"`)}</div>` : ''}
    ${open ? (a.client ? `<div class="actions">${contentButton('다시 로그인', 'login', 'primary', `data-channel="${a.channel}"`)}</div>${saved ? '<p>구성 ID 없이 저장한 새 메타 앱은 ‘다시 로그인’만으로 연결되지 않습니다. 아래에서 토큰을 붙여 넣거나, 구성 ID까지 넣고 저장하세요.</p>' : ''}` : '') +
      `<details class="ct-how" ${saved || !(a.client || a.choose) ? 'open' : ''}><summary>연결 방법</summary><ol>${steps.map((s) => `<li>${s}</li>`).join('')}</ol>${ways}</details>` : ''}
    ${a.connected || a.choose || a.client ? `<div class="actions">${contentButton(a.connected || a.choose ? '연결 해제' : '저장한 앱 지우기', 'off', 'flat', `data-channel="${a.channel}" data-sure="정말 ${a.connected || a.choose ? '해제' : '지우기'}"`)}</div>` : ''}</section>`;
}
function contentAccounts(v) {
  return contentWarn({ ...v, rule: null, accounts: v.accounts.map((a) => ({ ...a, problem: null })) }) +
    (v.key_ready ? '' : '<p class="ct-warn">토큰을 잠가 둘 암호화 열쇠가 아직 없습니다. <a class="inline-link" href="#operations-storage">파일 보관함</a>에 준비 방법이 있습니다.</p>') +
    `<p class="ct-lead">토큰과 앱 시크릿은 이음에 잠가서 보관하고, 비서에게는 주지 않습니다. 자세한 순서는 <a class="inline-link" href="/guide/detail#content">안내</a>에 있습니다.</p>
    <div class="ct-accounts">${v.accounts.map(contentAccount).join('')}</div>`;
}

// ── 그리기와 새로 읽기 ─────────────────────────────────────────
function contentBody() {
  const v = contentView;
  if (!v) return '<p class="ct-lead">불러오는 중입니다.</p>';
  return { posts: contentPosts, rule: contentRulePage, accounts: contentAccounts }[contentSection()](v);
}
// 설정을 읽기 전에는 누가 승인하는지 말하지 않는다.
const contentSay = (v) => '피클이 비서들에게 나눠 맡기고, 뮤즈가 글을 올립니다.' + (v ? ` 게시는 ${v.rule?.mode === 'auto' ? '피클이 확인한 뒤' : '내가 승인한 뒤'} 이음이 합니다.` : '');
function contentPage() {
  const here = contentSection(), tabs = { posts: ['', '발행'], rule: ['-rule', '자동 설정'], accounts: ['-accounts', '계정 연결'] };
  return `<div class="ct"><div class="ct-head"><h1>콘텐츠</h1><p id="ct-say">${contentSay(contentView)}</p></div>
    <nav class="ct-nav" aria-label="콘텐츠 메뉴">${Object.entries(tabs).map(([k, [to, label]]) => `<a href="#content${to}" ${k === here ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    <p class="error" role="alert"></p><div id="ct-body" tabindex="-1">${contentBody()}</div></div>`;
}
const contentReturns = {
  connected: (n) => n + ' 계정을 연결했습니다.',
  choose: (n) => (n === '페이스북' ? '올릴 페이지를 고르세요.' : '올릴 계정을 고르세요.'),
  nopage: (n) => (n === '페이스북' ? '글을 올릴 수 있는 페이스북 페이지가 없습니다. 페이지를 만들거나, 로그인할 때 페이지를 함께 선택하세요.'
    : '공유한 인스타그램 계정이 없습니다. 프로페셔널 계정인지 확인하고, 로그인할 때 올릴 계정을 함께 고르세요.'),
  cancelled: () => '로그인을 취소했습니다.',
  kept: () => '예약한 글이나 확인할 글이 남아 있어 다른 계정으로 바꾸지 않았습니다. 쓰던 계정으로 다시 로그인하거나, ‘발행’에서 그 글을 먼저 정리하세요.',
  failed: (n) => n + ' 연결을 마치지 못했습니다. 앱 ID·시크릿' + (n === '인스타그램' ? '·구성 ID와' : '과') + ' 돌아올 주소를 확인하고 다시 하세요.',
};
async function contentEnter() {
  await contentLoad(false, true);
  const p = new URLSearchParams(location.search), said = contentReturns[p.get('social')], name = contentShort[p.get('channel')];
  if (said && name) {
    history.replaceState(null, '', location.pathname + location.hash);
    if (['connected', 'choose'].includes(p.get('social'))) toast(said(name));
    else error(said(name));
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
  const typed = [...el.querySelectorAll('.ct-login input, .ct-paste input')].filter((x) => x.value).map((x) => [contentKey(x), x.value]);
  // 연결 상태가 바뀐 카드의 펼침은 옮기지 않는다. 새 상태에 맞게 펼쳐진 안내가 도로 접힌다.
  const folds = [...el.querySelectorAll('.ct-account')].map((a) => [`[data-account="${a.dataset.account}"]`, a.dataset.state, [...a.querySelectorAll('details')].map((x) => x.open)]);
  el.innerHTML = contentBody();
  for (const [k, value] of typed) { const x = el.querySelector(k); if (x) x.value = value; }
  for (const [k, state, open] of folds) { const card = el.querySelector(k); if (card?.dataset.state === state) card.querySelectorAll('details').forEach((x, i) => { x.open = open[i]; }); }
  document.getElementById('ct-say').textContent = contentSay(contentView);
  if (!key) return;
  // 누르던 자리로 돌아간다. 그 단추가 없어졌으면 목록 처음으로 간다(키보드와 화면 읽기).
  const next = el.querySelector(key) || el;
  next.focus({ preventScroll: true });
  if (caret && next !== el) next.setSelectionRange(...caret);
}
// 다시 그린 뒤에도 같은 칸을 찾을 수 있는 이름
function contentKey(at) {
  const box = at.closest('[data-post],[data-ct-form],[data-account]'), pick = (el, keys) => keys.filter((k) => el.hasAttribute(k)).map((k) => `[${k}="${CSS.escape(el.getAttribute(k))}"]`).join('');
  const own = pick(at, ['data-ct', 'data-ct-field', 'data-ct-file', 'data-channel', 'data-image', 'data-id', 'name', ...(at.type === 'checkbox' || at.type === 'radio' ? ['value'] : [])]);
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
  const ok = await api('content', { action: 'approve', id: p.id, version: d.version, ...(at ? { publish_at: at } : {}) });
  if (ok) toast(at ? contentDay(at) + '에 올립니다.' : '지금 올리고 있습니다.');
}
async function contentClick(b) {
  const what = b.dataset.ct, channel = b.dataset.channel, card = b.closest('[data-post]'), id = Number(card?.dataset.post);
  const act = (body) => api('content', body);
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
  if (what === 'revise') {
    const box = card.querySelector('.ct-revise');
    box.hidden = !box.hidden;
    contentDraft(contentPost(id)).asking = !box.hidden;
    if (!box.hidden) box.querySelector('textarea').focus();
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
      document.getElementById('ct-pages-' + channel).innerHTML = r.pages.map((x) => contentButton(h(x.name), 'page', 'light', `data-channel="${channel}" data-page="${h(x.id)}"`)).join('');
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
    'revise-send': async () => {
      if (!d.feedback.trim()) throw Error('고칠 점을 적어 주세요. 예: 첫 문장을 더 짧게');
      if (d.dirty && !(await contentSave(post, d))) return;
      if (!(await act({ action: 'revise', id: post.id, version: d.version, feedback: d.feedback }))) return;
      contentDrafts.delete(post.id);
      toast('뮤즈에게 고칠 점을 보냈습니다.');
    },
    retry: () => act({ action: 'retry', id: post.id, channel }),
    skip: () => act({ action: 'skip', id: post.id, channel }),
    posted: () => act({ action: 'resolve', id: post.id, channel, posted: true }),
    missing: () => act({ action: 'resolve', id: post.id, channel, posted: false }),
    'photo-drop': () => contentSave(post, d, post.images.filter((x) => x.id !== Number(b.dataset.image))),
    'photo-first': () => {
      const list = [...post.images], i = list.findIndex((x) => x.id === Number(b.dataset.image));
      if (i < 1) return;
      [list[i - 1], list[i]] = [list[i], list[i - 1]];
      return contentSave(post, d, list);
    },
    off: () => act({ action: 'account', channel, op: 'off', ...(contentView.accounts.find((a) => a.channel === channel).token === false || !contentView.accounts.find((a) => a.channel === channel).connected ? { forget: true } : {}) }),
  };
  const last = ['approve', 'revise-send'].includes(what), edits = last || ['save', 'photo-drop', 'photo-first'].includes(what);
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
  if (bad) throw /failed to fetch|networkerror|load failed/i.test(bad.message) ? Error('인터넷 연결이 끊겨 확인하지 못했습니다. 연결을 확인하고 다시 누르세요.') : bad;
}
async function contentSubmit(form) {
  let choose = false;
  const f = new FormData(form), text = (k) => String(f.get(k) ?? '').trim(), channel = form.dataset.channel;
  if (form.dataset.ctForm === 'start') {
    const at = contentStamp(contentNew.at);
    if (at && at < now()) throw Error('지난 시각입니다. 앞으로 올 시각을 고르세요.');
    if (!f.getAll('channels').length) throw Error('올릴 곳을 하나 이상 고르세요.');
    // 두 번 눌러도 한 건만 만들어지게 같은 번호로 보낸다.
    contentNew.request ??= crypto.randomUUID();
    const sent = { ...contentNew };
    const r = await api('content', { action: 'start', request_id: contentNew.request, topic: text('topic'), channels: f.getAll('channels'), ...(at ? { publish_at: at } : {}) });
    if (!r) return;
    // 보내는 사이에 새로 적은 것은 남긴다.
    for (const [k, empty] of Object.entries({ topic: '', at: '', channels: null, request: null })) if (contentNew[k] === sent[k]) contentNew[k] = empty;
    toast(contentView.rule?.mode === 'auto' ? '피클에게 맡겼습니다. 피클이 확인하면 승인 없이 올라갑니다.' : '피클에게 맡겼습니다. 글이 준비되면 여기에서 승인하세요.');
  } else if (form.dataset.ctForm === 'rule') {
    const sent = contentRuleDraft, { rep, repeat, ...rule } = contentRuleOf(form);
    const r = await api('content', { action: 'rule', ...rule, ...(repeat ? { repeat } : {}) });
    if (!r) return;
    if (contentRuleDraft === sent) contentRuleDraft = null;
    toast('저장했습니다.');
  } else if (form.dataset.ctForm === 'paste') {
    const r = await api('content', { action: 'account', op: 'paste', channel, token: text('token') });
    if (!r) return;
    // 쓴 토큰은 화면에 남기지 않는다. 그사이 다시 그려졌으면 새 칸에 옮겨 담겨 있다.
    for (const x of [form, document.querySelector(`[data-ct-form="paste"][data-channel="${channel}"]`)]) x?.reset?.();
    choose = !!r.channels?.find((x) => x.channel === channel)?.choose;
    toast(contentReturns[choose ? 'choose' : 'connected'](contentShort[channel]));
  } else {
    if (!(await api('content', { action: 'account', op: 'client', channel, client_id: text('client_id'), client_secret: text('client_secret'), ...(text('config_id') ? { config_id: text('config_id') } : {}) }))) return;
    const r = await api('content', { action: 'account', op: 'start', channel });
    if (r) location.assign(r.url);
    return;
  }
  await contentLoad();
  // 고르기 단추는 카드 위쪽에 있어 토큰 칸에서는 안 보일 수 있다.
  if (choose) document.getElementById('ct-pages-' + channel)?.scrollIntoView({ block: 'center' });
}
// 글을 고치는 동안에는 글자 수와 단추 이름만 바꾼다.
function contentInput(el) {
  if (el.form?.dataset.ctForm === 'start') {
    if (el.name === 'channels') contentNew.channels = [...el.form.querySelectorAll('[name="channels"]:checked')].map((x) => x.value);
    else contentNew[el.name] = el.value;
    return;
  }
  if (el.form?.dataset.ctForm === 'rule') {
    if (el.name === 'repeat') el.form.querySelector('.ct-repeat').hidden = !el.checked;
    contentRuleDraft = contentRuleOf(el.form);
    return;
  }
  const box = el.closest('[data-post]'), post = contentPost(Number(box?.dataset.post));
  if (!post || post.status !== 'review') return;
  const d = contentDraft(post), field = el.name === 'post-channels' ? 'channels' : el.dataset.ctField;
  if (!field) return;
  if (field === 'feedback') { d.feedback = el.value; return; }
  if (field === 'at') Object.assign(d, { at: el.value, timed: true });
  else d.dirty = true;
  if (field === 'text') d.texts[el.dataset.channel] = el.value;
  if (field === 'alt') d.alts[el.dataset.image] = el.value;
  if (field === 'ai') d.ai = el.checked;
  if (field === 'channels') {
    d.channels = Object.keys(contentShort).filter((c) => (c === el.value ? el.checked : d.channels.includes(c)));
    if (d.split) return contentPaint();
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
  box.querySelector('.ct-checks').innerHTML = contentChecks(post, d);
  box.querySelector('[data-ct="approve"]').textContent = contentGoLabel(d);
}
async function contentFiles(el) {
  const card = el.closest('[data-post]'), id = Number(card.dataset.post), picked = [...el.files];
  // 다 올라가기 전에 발행하면 사진이 빠진다. 끝날 때까지 이 글의 단추를 잠그고, 글은 계속 쓸 수 있게 둔다.
  const show = (text) => {
    contentSending.set(id, text);
    const now = document.querySelector(`[data-post="${id}"]`);
    if (!now) return;
    now.querySelectorAll('.ct-go button, .ct-revise button, .ct-photos button, [data-ct-file]').forEach((b) => { b.disabled = true; });
    const label = now.querySelector('.ct-add span');
    if (label) label.textContent = contentAdding(id);
  };
  const files = picked.slice(0, 10 - contentPost(id).images.length);
  show('1/' + files.length);
  await contentTurn(id, () => contentThen(async () => {
    try {
      for (const [i, file] of files.entries()) {
        show(i + 1 + '/' + files.length);
        const d = contentDraft(contentPost(id));
        await contentSend(id, d, await contentJpeg(file, d.channels.includes('instagram')));
      }
    } finally {
      contentSending.delete(id);
    }
  }));
  if (picked.length > files.length) throw Error('사진은 10장까지라 ' + (picked.length - files.length) + '장은 넣지 않았습니다.');
}
const contentUnsaved = () => !!contentRuleDraft || contentSending.size > 0 || [...contentDrafts].some(([id, d]) => d.dirty && contentPost(id)?.status === 'review');
// 피클 전용 화면의 업무 안: 최종 보고 전에 뮤즈가 올린 글과 사진을 본다.
// 이 화면은 업무를 저절로 고르고 저절로 새로 읽는다. 그래서 단추를 눌렀을 때만 글을 읽는다(읽으면 '본 글'이 된다).
const contentAsking = new Set();
function contentUploaded(j) {
  const now = state?.content_posts?.[j.id];
  if (!now) return '';
  const p = contentSeen.get(j.id), fresh = p?.version >= now.version && p.mode === now.mode;
  return `<section class="followup-note ct-uploaded"><h3>뮤즈가 올린 글</h3><div data-ct-uploaded="${j.id}">${fresh ? contentUploadedBody(j.id, p) : contentButton('올라온 글 보기', 'post-see', 'light', `data-id="${j.id}"`)}</div></section>`;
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
  return `<section class="storage-hint ct-hint" aria-label="콘텐츠 알림">${icon('send')}<div><b>${[w.review && '승인할 글 ' + w.review + '건', w.problem && '확인이 필요한 글 ' + w.problem + '건'].filter(Boolean).join(' · ')}</b></div>
    <div class="actions"><a class="ct-open" href="#content">콘텐츠 열기</a></div></section>`;
}
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  const guard = async (el, work) => {
    if (el.disabled) return;
    contentFocus = document.activeElement === el ? contentKey(el) : '';
    el.disabled = true;
    // 콘텐츠 화면에만 오류 자리가 있다. 다른 화면에서는 빈 알림이 뜬다.
    if (mode === 'content') error('');
    try { await work(); } catch (e) { error(e.message); } finally { el.disabled = false; contentFocus = ''; }
  };
  document.addEventListener('click', (e) => {
    const b = e?.target?.closest?.('[data-ct]');
    if (!b) return;
    e.preventDefault();
    guard(b, () => contentClick(b));
  });
  document.addEventListener('submit', (e) => {
    const form = e?.target?.closest?.('[data-ct-form]');
    if (!form) return;
    e.preventDefault();
    guard(form.querySelector('button:not([type="button"])'), () => contentSubmit(form));
  });
  document.addEventListener('input', (e) => { if (mode === 'content' && e?.target?.closest?.('.ct') && e.target.type !== 'file') contentInput(e.target); });
  document.addEventListener('change', (e) => { if (e?.target?.matches?.('[data-ct-file]')) guard(e.target, () => contentFiles(e.target)); });
  document.addEventListener('compositionstart', (e) => { if (e?.target?.closest?.('#ct-body')) contentLetters = 'typing'; });
  document.addEventListener('compositionend', () => {
    const paint = contentLetters === 'paint';
    contentLetters = null;
    // 마지막 글자가 input으로 담긴 다음에 그린다.
    if (paint) setTimeout(contentPaint);
  });
  if (typeof window !== 'undefined') window.addEventListener?.('beforeunload', (e) => { if (contentUnsaved()) e.preventDefault(); });
}
