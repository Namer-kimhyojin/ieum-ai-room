// 새 판(std.ed 2·3)의 콘텐츠: 끊기지 않고 올리는 흐름.
// 지금 판(3, 세 단계): 주제와 사실(한 비서) → 글과 그림(한 비서가 같은 문구로) → 올리기(뮤즈가 오면 마지막으로 보고, 안 와도 이음이 정한 시각에).
//   검수 비서 대신 이음이 글과 그림의 숫자·날짜를 주제의 사실과 맞춰 본다(contentTrioMiss). 아래는 앞 판(2)의 순서이고, 만들던 글만 그대로 끝난다.
// 기획(원문 발췌) → 글과 사진 줄 → 검수가 직접 고침 → 그림(글의 핵심을 담은 정보 그림) → 게시. 피클을 부르지 않고 이음이 이어 간다.
// 예) 검수가 ‘바꾸기 | 9곳 | 8곳’을 냄 → 이음이 글과 사진 줄의 9곳을 8곳으로 바꿈 → 글 담당에게 돌아가지 않고 바로 그림으로
// 판이 없는 글(1.53.0 전에 시작한 글)은 worker/content-stages.js와 content-level.js의 앞 순서 그대로 끝난다.
//   flow.polish 검수가 고친 것 { n 바꾼 수, missed 글에서 못 찾은 말, note 남긴 말 } · flow.news.note 소식 줄에서 아쉬운 점(막지 않음)
const contentFlowGrace = 7200; // 올릴 때가 됐는데 사진이 한 장도 없으면 두 시간까지 더 기다리고, 그 뒤에는 글만 올릴 수 있는 곳에 올린다
const contentFlowInfos = 3; // 그림 한 장에 꼭 담을 정보의 수(제목 빼고). 모자라면 올릴 글에서 채운다

// ── 기획과 글을 받을 때 ──────────────────────────────────────────
// 누리집 첫 화면인가. 예) https://example.com/ → 맞음, https://example.com/news/1 → 아님
const contentHome = (url) => { try { const u = new URL(url); return !u.search && !u.pathname.replace(/\/+(?:index\.html?)?$|^\/(?:ko|en|kr)\/?$/i, ''); } catch { return false; } };
// 사진 줄을 합친다. 일부 번호만 다시 냈으면 그 번호만 바꾼다.
function contentCutsJoin(old, said, most) {
  if (!said || !old || said.every((c, i) => c.at === i + 1)) return said ?? old ?? null;
  return [...old.filter((c) => !said.some((x) => x.at === c.at)), ...said].sort((a, b) => a.at - b.at).slice(0, most).map((c, i) => ({ ...c, n: i + 1 }));
}
// 같은 비서에게 다시 맡길 까닭 한 줄, 없으면 null. 다시 맡기는 것은 꼭 필요한 것만 한 번씩이다(소식 줄, 검수할 비서가 없을 때의 사진 줄).
function contentFlowTake(f, role, { text, handoff = '', photo, now, source = '' }) {
  const { plan, write, check } = f.team, both = plan === write && role === write, { cards = 0 } = f.std, most = cards || contentCutMax, out = [];
  if (role === check && role !== write) return null; // 검수는 다시 묻지 않는다. 낸 답에서 쓸 수 있는 것만 쓴다
  const draft = role === plan || both ? String(text ?? '') + '\n' + String(handoff ?? '') : '';
  const again = (what, why) => { if (!why || f.tries?.[what]) return; f.tries = { ...f.tries, [what]: 1 }; out.push(why); };
  if (draft && !f.std.style) f.style = contentStyleRead(draft) || f.style || '';
  if (draft && contentNewsMust(f.std) && !(both && f.news && !f.news.why && !f.news.note)) {
    const n = contentNewsRead(draft, f.std.news, now, cards), today = contentToday(now), list = n.list ?? [n];
    // 막는 것은 날짜를 알고도 오래됐거나 앞날일 때뿐이다. 나머지는 한 번 다시 묻고, 그래도 남으면 적어 두고 이어 간다.
    const hard = list.some((x) => { const d = contentDayRead(x.date); return d !== null && (d > today || today - d > f.std.news); }), home = !n.why && list.find((x) => contentHome(x.url));
    const why = n.why ?? (home ? '소식의 주소가 누리집 첫 화면입니다(' + home.url + '). 그 소식이 실린 글의 주소를 적으세요' : null);
    f.news = { ...n, why: hard ? n.why : null, ...(why && !hard ? { note: why } : {}) };
    again('news', why && why + '. ' + (both ? '제출할 때 handoff에 ' : '') + '최근 ' + f.std.news + '일 안의 소식' + (cards ? ' ' + cards + '건을 ‘소식 번호 | 날짜 | 원문 주소 | 무엇이 새로운가’ 줄로 모두' : ' 하나를 ‘소식 | 날짜 | 원문 주소 | 무엇이 새로운가’ 줄로') + ' 다시 적으세요');
  }
  if (role === write && photo) {
    const said = contentCutsRead(handoff, most) ?? contentCutsRead(text, most), cuts = contentCutsJoin(f.shots?.cuts, said, most) ?? contentCutsRead(f.plan ?? f.packets?.[plan], most);
    f.shots = { cuts, at: now };
    // 검수할 비서가 있으면 그 비서가 채우므로 돌려보내지 않는다.
    if (!check && !cuts) again('shots', '사진 줄이 없습니다. 제출할 때 handoff에 ‘사진 | 번호 | 들어갈 글 | 장면’을 적으세요');
  }
  if (role === write && contentTrio(f)) {
    // 혼자 다 맡은 비서가 적은 사실. 다시 낼 때 사진 줄만 적었으면 앞서 적은 사실을 그대로 둔다.
    if (both && String(handoff ?? '').trim() && (!f.plan || contentTrioFact.test(handoff))) f.plan = [...String(handoff)].slice(0, 8000).join('');
    const miss = contentTrioMiss(f, text, f.shots?.cuts ?? [], source, now);
    if (miss.length) f.miss = miss.slice(0, 5);
    else delete f.miss;
    again('figures', miss.length && contentMissSay(f.miss) + ' 사실에 적힌 대로 고치거나 빼고, 글과 그림 문구를 똑같이 맞춰 다시 내세요');
  }
  return out.length ? out.join('. ') + '.' : null;
}

// ── 이음이 숫자를 맞춰 본다(세 단계) ─────────────────────────────────
// 글의 숫자·날짜는 주제의 사실이나 내가 준 원문에, 그림 문구의 숫자는 글에 있어야 한다. 어긋난 것들을 돌려준다. 예) 사실 ‘9곳’, 글 ‘8곳’ → ['8']
// 사실이 아니라 글을 쓰며 나오는 수는 보지 않는다: 몇 가지인지 센 수, ‘두 회사’, ‘이틀 전’, 해 보라고 권하는 문장의 수(‘오늘 10분만 써 보세요’. 날짜는 본다).
// 사실의 두 수를 견준 차이와 배수도 맞으면 보지 않는다. 예) 9곳과 5곳 → ‘4곳 차이’, ‘거의 두 배’
const contentTrioFact = /^[\s>*\-•|]*\**(?:사실|소식)\**[\s\d]*[|:：]/m, contentTrioShot = /^[\s>*\-•|]*\**(?:사진|그림)\**[\s\d]*[|:：].*$/gm;
function contentCounted(text, known) {
  const firm = [], dates = [], own = [...new Set(contentFigures(known).filter((x) => x.key[0] === 'n').map((x) => +x.key.slice(1)))], pair = (ok) => own.some((a) => own.some((b) => a > b && b > 0 && ok(a, b)));
  for (const x of String(text ?? '').split(/(?<=[.!?。])\s+|\n+|\s+\/\s+/)) (/세요|십시오|봅시다|볼까요|해 ?보기/.test(x) ? dates : firm).push(x);
  return { dates: dates.join('\n'), firm: firm.join('\n').replace(/(\d),(?=\d{3}(?!\d))/g, '$1')
    .replace(/(?:\d{1,2}|한|두|세|네|다섯|여섯|일곱|여덟|아홉|열)\s*(?:가지|단계|번째|줄)/g, ' ')
    .replace(/(?<![가-힣])(?:두|세|네)\s*(?:회사|비서|서비스|제품|도구|앱|기능|기업|업체|팀|사람|편|종)|(?<![가-힣])(?:이틀|사흘|나흘)\s*(?:전|뒤)/g, ' ')
    .replace(/(\d+(?:\.\d+)?)(\s*[가-힣%]{0,4}\s*(?:차이|더 |많|적))/g, (all, n, rest) => (pair((a, b) => Math.abs(a - b - n) < 1e-9) ? rest : all))
    .replace(/(?<![가-힣\d.])(\d+(?:\.\d+)?|두|세|네|다섯)(\s*배(?!송|포|경|치|우|워|달|터))/g, (all, n, rest) => (pair((a, b) => Math.abs(a / b - ({ 두: 2, 세: 3, 네: 4, 다섯: 5 }[n] ?? +n)) <= 0.25) ? ' ' : all)) };
}
const contentTrioGiven = (source) => String(source ?? '').split('[올릴 곳 규칙]')[0].replace(/^\[만들 것\].*$/m, '');
function contentTrioMiss(f, text, cuts, source, now) {
  // 아는 것: 내가 준 원문, 주제의 사실(글을 쓴 비서의 사진 줄은 사실이 아니다), 내가 고쳐 달라며 적은 말
  const known = [contentTrioGiven(source), ...[f.plan, f.packets?.[f.team.plan]].map((x) => String(x ?? '').replace(contentTrioShot, '')), ...(f.history ?? []).filter((e) => e.role === 'owner' && e.reason).map((e) => e.reason)].join('\n');
  // 사실에 연도가 없어도 요즘의 연도는 적을 수 있다
  const near = [...contentYears(f, now), ...contentYears(null, now)], set = (x) => { const keys = contentFigureSet(x); for (const y of near) keys.add('y' + y); return keys; }, shots = cuts.map((c) => contentShotItems(c.line).map((x) => x.text).join(' / ')).join(' / ');
  const miss = (said, keys) => { const { firm, dates } = contentCounted(said, known); return [...contentFigureMiss(firm, keys), ...contentFigureMiss(dates, keys).filter((x) => /월|^\d+\/\d+$/.test(x))]; };
  return [...new Set([...miss(text, set(known)), ...miss(shots, set(text))])];
}
const contentMissSay = (miss) => '글이나 그림 문구의 ‘' + miss.join('’, ‘') + '’이(가) 주제에서 확인한 사실과 맞지 않습니다.';

// ── 검수가 직접 고친다 ───────────────────────────────────────────
// 검수 답을 읽는다: { swaps [{ from, to }], stop 올리면 안 되는 까닭, redo 옛 모양의 ‘고칠 것’(글 담당에게 한 번 돌려보냄), cuts 다시 적은 사진 줄, note 남긴 말 }
// 예) 바꾸기 | 9곳 | 8곳 · 빼기 | 세계 최초 · 사진 | 2 | … | … · 멈춤 | 원문에 없는 출시 소식임
function contentPolishRead(text) {
  const swaps = [], said = String(text ?? ''), bare = (s) => s.trim().replace(/^[“"‘']([\s\S]+)[”"’']$/, '$1').replace(/\\n/g, '\n');
  let stop = null;
  for (const raw of said.split(/\r?\n/)) {
    const cells = contentBars(raw).replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').replace(/^\s*\||\|\s*$/g, '').split('|').map((c) => c.trim()), head = cells[0].replace(/\*\*|`/g, '').trim(), from = bare(cells[1] ?? '');
    if (/^(?:바꾸기|고치기)$/.test(head) && cells.length > 2 && from) swaps.push({ from, to: bare(cells.slice(2).join(' | ')) });
    else if (/^빼기$/.test(head) && from) swaps.push({ from, to: '' });
    else if (/^멈춤(?:\s*[:：].*)?$/.test(head)) {
      const why = (cells.slice(1).join(' ') || head.replace(/^멈춤\s*[:：]?\s*/, '')).trim();
      if (!/^(?:없음|없습니다|해당 ?없음|아님|[-–.])*$/.test(why) || (!why && cells.length === 1)) stop ??= [...(why || '검수한 비서가 올리지 말라고 했습니다.')].slice(0, 300).join('');
    }
  }
  const fix = contentCheckRead(said).fix, note = fix ? contentCheckWhy(said) : '';
  return { swaps, stop, redo: fix && !swaps.length && !stop, cuts: contentCutsRead(said, 10), note };
}
// 앞 순서의 코드(contentCheckOf)가 읽는 모양. 새 판에서는 ‘멈춤’만 막는다.
const contentPolished = (text) => { const { stop, swaps } = contentPolishRead(text); return { ok: !stop, pass: true, fact: true, fix: false, rows: swaps.length, unknown: [], clean: true, stop }; };
// 글에서 그 말을 모두 바꾼다. 못 찾거나 글이 비면 null. 숫자는 앞뒤 자리까지 맞을 때만: ‘9곳’은 ‘19곳’ 안에서 바꾸지 않는다.
function contentSwap(text, { from, to }) {
  if ([...from].length < 2 || from === to) return null;
  const find = new RegExp((/^\d/.test(from) ? '(?<![\\d.,])' : '') + from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + (/\d$/.test(from) ? '(?!\\d|[.,]\\d)' : ''), 'g');
  if (!find.test(text)) return null;
  const next = text.replace(find, () => to), out = to ? next : next.replace(/[ \t]{2,}/g, ' ').replace(/ +(?=[.,!?\n])/g, '').replace(/\n{3,}/g, '\n\n').trim();
  return out.trim() ? out : null;
}
// 검수 답을 글(올릴 곳마다)과 사진 줄에 옮긴다. 저장은 하지 않는다: { texts 바뀐 글, 안 바뀌었으면 null, cuts, n, missed }
function contentPolishOn(polish, texts, channels, cuts, most) {
  const next = { ...texts }, missed = [];
  let n = 0, shots = cuts;
  const over = (key, a, b) => channels.some((c) => (key === c || (key === 'all' && !next[c])) && contentCount(c, b) > contentLimits[c].text && contentCount(c, b) > contentCount(c, a));
  for (const swap of polish.swaps) {
    let hit = false;
    for (const key of Object.keys(next)) {
      const to = next[key] && contentSwap(next[key], swap);
      if (to && !over(key, next[key], to)) { next[key] = to; hit = true; }
    }
    shots = shots?.map((c) => { const line = contentSwap(c.line, swap); if (line === null) return c; hit = true; return { ...c, line }; });
    if (hit) n++;
    else missed.push([...swap.from].slice(0, 60).join(''));
  }
  return { texts: n && JSON.stringify(next) !== JSON.stringify(texts) ? next : null, cuts: contentCutsJoin(shots, polish.cuts, most), n, missed };
}
// 검수가 낸 답을 단계와 함께 저장할 준비. flow를 고치고, 같은 묶음에서 실행할 문장들을 만드는 함수를 돌려준다(worker/workflow.js takeStep).
async function contentPolishStep(db, row, f, polish, now) {
  const content = await contentOfJob(db, row.owner, row.id), body = JSON.parse(content?.body ?? '{}'), post = content && await first(db, "SELECT * FROM ieum_post WHERE content_id=? AND status IN ('uploaded','review') AND author<>'draft'", content.id);
  // 내가 손댄 글은 비서가 바꾸지 않는다.
  const own = !!body.mine, done = post && !own ? contentPolishOn(polish, JSON.parse(post.texts), JSON.parse(post.channels), f.shots?.cuts, f.std.cards || contentCutMax) : { texts: null, cuts: f.shots?.cuts, n: 0, missed: [] };
  if (done.cuts && contentPhoto(row)) f.shots = { cuts: done.cuts, at: now };
  if (done.texts) f.packets[f.team.write] = contentPostText(done.texts);
  f.polish = { n: done.n, ...(done.missed.length ? { missed: done.missed.slice(0, 5) } : {}), ...(polish.note ? { note: polish.note } : {}) };
  const why = polish.stop && (body.mode === 'auto' ? '저절로 올리지 않았습니다. ' : '') + '검수에서 멈췄습니다: ' + polish.stop;
  return (when, args) => [
    ...(done.texts ? [q(db, `UPDATE ieum_post SET texts=?,version=version+1 WHERE id=? AND version=? AND status IN ('uploaded','review') AND ${when}`, JSON.stringify(done.texts), post.id, post.version, ...args)] : []),
    ...(why && !own ? contentToMeSql(db, row.owner, row.id, why, { stop: why, when, args }) : []),
  ];
}

// ── 그림에 담을 내용 ────────────────────────────────────────────
// 올릴 글에서 그림에 적을 짧은 정보를 뽑는다. 숫자가 든 말을 먼저, 글에 나온 차례대로. 예) ['12월 10일에 나온 가는 9곳과 이어집니다', …]
function contentFacts(text, most, skip = []) {
  const flat = (s) => s.replace(/[\s.,!?·:]/g, ''), seen = skip.map(flat);
  const all = String(text ?? '').split(/\n+|(?<=[.!?。])\s+/).filter((x) => !/^\s*(?:출처|참고|링크)\s*[:：]/.test(x)).map((x) => x.replace(/https?:\/\/\S+|[#＃@]\S+/g, '').replace(/^[\s\-*•·▶✅🔹\d.)]*(?=[가-힣A-Za-z“‘"'(])|[\s.。]+$/gu, (m) => (/\d/.test(m) && !/^[\s\d.)]*[.)]\s/.test(m) ? m : '')).trim())
    .flatMap((x) => ([...x].length > 36 ? x.split(/(?<=[가-힣]),\s+|(?<=(?:하고|지만|는데|으며|면서)) /) : [x])).map((x) => x.replace(/^[\s,]+|[\s,]+$/g, ''))
    .map((x) => ([...x].length <= 40 ? x : x.split(' ').reduce((s, w) => ([...s, ...w].length < 36 ? (s ? s + ' ' : '') + w : s), ''))).filter((x) => [...x].length >= 5);
  const list = all.map((x, i) => ({ x, i })).filter(({ x }, i) => !seen.some((s) => s.includes(flat(x)) || flat(x).includes(s)) && all.findIndex((y) => flat(y) === flat(x)) === i);
  return [...list.filter(({ x }) => contentFigures(x).some((y) => !y.soft)), ...list.filter(({ x }) => !contentFigures(x).some((y) => !y.soft))].slice(0, Math.max(0, most)).sort((a, b) => a.i - b.i).map(({ x }) => x.replace(/\s\/\s/g, ' · ').replace(/\|/g, ' '));
}
// 내용이 빠진 그림을 만들지 않는다: 사진 줄이 없거나 정보가 모자라면 올릴 글에서 제목과 정보를 채운다.
function contentShotFill(cuts, texts, news = []) {
  const text = texts.instagram || texts.all || Object.values(texts).find(Boolean) || '', gist = contentGist(texts).replace(/[.。]+$/, ''), used = [];
  return (cuts?.length ? cuts : [{ n: 1, at: 1, line: '', shot: '' }]).map((c) => {
    const [title, ...facts] = contentShotItems(c.line), head = title ?? { text: [...(news[c.n - 1]?.what || gist)].slice(0, 40).join(''), at: '' };
    if (facts.length < contentFlowInfos) facts.push(...contentFacts(text, 5 - facts.length, [head.text, ...facts.map((x) => x.text), ...used]).map((x) => ({ text: x, at: '' })));
    used.push(...facts.map((x) => x.text));
    return { ...c, line: contentShotLine([head, ...facts]) };
  });
}
const contentSourceLine = (text) => { const s = /^\s*(출처\s*[:：]\s*\S.*)$/m.exec(text)?.[1].replace(/https?:\/\/\S+/g, '').replace(/[\s,·]+$/, '').trim() ?? ''; return [...s].length > 4 && [...s].length <= 50 ? s : ''; };
// 확정된 글로 만든 그림 지시문. 정보마다 ‘글 + 그 뜻을 보여 주는 그림’을 짝지어, 글을 읽지 않아도 내용이 전해지는 정보 그림으로 만든다.
function contentFlowPrompt({ n, total, items, shot, style, gist, source = '', version }) {
  const [title, ...facts] = items, side = (x) => /^([^:：]{1,12})[:：]\s/.exec(x.text)?.[1], sides = [...new Set(facts.map(side).filter(Boolean))], pair = sides.length === 2 && facts.filter(side).length >= 2;
  const steps = !pair && facts.filter((x) => /^(?:\d+\s*(?:단계|[.)])|먼저|다음|마지막)/.test(x.text)).length >= 2;
  const form = pair ? '좌우 비교. ‘' + sides[0] + '’ 칸은 왼쪽, ‘' + sides[1] + '’ 칸은 오른쪽에 같은 높이로 마주 놓고, 나머지 정보는 그 아래에 가로로 놓는다.'
    : steps ? '순서도. 1칸부터 차례로 내려가며 칸 사이를 화살표나 길로 잇는다.' : '위에서 아래로 읽는 정보 칸 ' + facts.length + '개. 숫자와 날짜는 다른 글자보다 두 배 크게 쓴다.';
  return ['[그림 지시문] ' + n + '번 사진 · 모두 ' + total + '장 · 확정된 글 ' + version + '판으로 만듦',
    '1. 쓰임: SNS에 올리는 정보 그림 1장. 세로 4:5(1080×1350), jpg, 1MB 이하. 글을 읽지 않고 이 그림만 봐도 내용을 알 수 있어야 한다.',
    '2. 전하는 것: ' + gist,
    '3. 짜임: ' + form,
    '   제목 띠(맨 위, 그림 높이의 5분의 1, 가장 크게) “' + title.text + '”',
    ...facts.map((x, i) => '   정보 ' + (i + 1) + '칸 “' + x.text + '” + 그 옆에 그림: ' + (x.at || '이 말의 뜻을 바로 알 수 있는 사물 하나')),
    ...(source ? ['   맨 아래 작은 글씨 “' + source + '”'] : []),
    '4. 장면과 배경: ' + (shot || '정보 칸들이 한 장면 안에 자연스럽게 놓이게 한다') + '. 글은 간판·종이쪽지·표지판처럼 장면 속 사물에 얹고, 흰 바탕에 글자만 놓거나 글자 없이 풍경만 그리지 않는다.',
    '5. 화풍·빛·색(' + (total > 1 ? total + '장 모두 똑같이' : '그대로') + '): ' + style,
    '6. 글자: 따옴표 안의 한글을 한 글자도 바꾸지 말고 한 번씩만 쓴다. 따옴표는 그리지 않는다. 휴대폰에서 읽히게 굵고 또렷하게, 바탕과 밝기가 크게 다르게, 정보 글자는 그림 높이의 3% 이상.',
    '7. 넣지 않을 것: 위에 없는 글자와 숫자, 뜻 없는 가짜 글씨, 회사 로고와 상표, 실제 사람의 얼굴, 실제 앱 화면을 흉내 낸 그림, 워터마크.'].join('\n');
}

// 짧게만 올릴 수 있는 곳(X 한글 140자, 쓰레드 500자)의 글이 길면 앞에서부터 문장 단위로 줄여 그곳 글로 둔다. 비서에게 되묻지 않는다.
function contentFit(texts, channels) {
  const out = { ...texts };
  for (const c of channels.filter((x) => ['x', 'threads'].includes(x))) {
    const text = contentTextOf(out, c), max = contentLimits[c].text, own = c === 'x' && !out.x;
    if (!text || (contentCount(c, text) <= max && !(own && /https?:\/\//.test(text)))) continue;
    // X 글을 따로 쓰지 않았으면 비용이 드는 주소와 출처 줄은 뺀다.
    const plain = own ? text.replace(/^\s*(?:출처|참고|링크)\s*[:：].*$/gm, '').replace(/https?:\/\/\S+/g, '').replace(/[ \t]{2,}/g, ' ').replace(/\n{2,}/g, '\n').trim() : text;
    let short = '';
    for (const part of plain.split(/(?<=[.!?…])(?=\s)|(?=\n)/)) { if (contentCount(c, (short + part).trim()) > max) break; short += part; }
    if (!short.trim()) for (const word of plain.split(/(?=\s)/)) { if (contentCount(c, short + word + '…') > max) { short += '…'; break; } short += word; }
    if (!short.trim() || contentCount(c, short) > max) { short = ''; for (const x of plain) { if (contentCount(c, short + x + '…') > max) break; short += x; } short += '…'; }
    out[c] = short.trim();
  }
  return out;
}
// 새 판의 글에만 쓴다. row: 콘텐츠 줄(body)
const contentFitted = (row, texts) => { const body = JSON.parse(row?.body ?? '{}'); return body.std?.ed >= 2 ? contentFit(texts, body.channels) : texts; };

// ── 할 일 ──────────────────────────────────────────────────────
// 담당마다 꼭 필요한 것만 짧게 적는다. 읽고 쓰는 양이 줄고, 오가는 횟수도 줄어든다.
const contentFlowShots = ({ cards } = {}) => [
  '사진 줄(handoff): 한 장에 한 줄 ‘사진 | 번호 | 제목 / 정보 / 정보 / 정보 | 장면’. ' + (cards ? cards + '장, 사진 k번은 소식 k번.' : '1~3장. 1번에는 글 전체의 핵심을 담으세요.'),
  '- 그림만 봐도 글의 내용이 전해져야 합니다. 정보는 4~6개, 저마다 20자 안팎이고, 숫자·날짜·이름·비교를 올릴 글과 똑같이 적으세요.',
  '- 정보마다 ‘ @ ’ 뒤에 함께 그릴 사물을 적으세요.',
  '예) 사진 | 1 | AI 비서, 어디에 맡길까? / 가: 12월 10일 출시 @ 달력 / 가: 9곳 연결 @ 가게 아홉 채 / 나: 12월 16일 출시 @ 달력 / 나: 5곳 연결 @ 건물 다섯 채 / 결제는 내가 승인 @ 계산대 | 길을 사이에 둔 종이 마을',
].join('\n');
function contentFlowPlan({ std }, photo, role) {
  const today = contentToday(stamp()), day = (d) => new Date(d * 86400000).toISOString().slice(0, 10), { news, cards } = std, span = '최근 ' + news + '일(' + day(today - news) + '~' + day(today) + ', 한국 날짜)';
  return ['기억으로 쓰지 말고 웹에서 직접 연 것과 원문(source)에 있는 것만 적으세요. ' + contentTrust,
    '① ' + (std.cite ? '원문(source)의 ‘확인된 사실’로 풀 이야기 하나' : !news ? '읽는 사람에게 쓸모 있는 이야기 하나' : std.given && !cards ? '정해진 주제에서 ' + span + ' 소식, 없으면 가장 최근에 확인되는 사실' : span + ' 소식 가운데 읽는 사람에게 가장 쓸모 있는 ' + (cards ? cards + '건' : '하나')) + '을 고르세요. 최근 올린 글, 만드는 중인 글과 겹치면 빼세요.',
    ...(news ? ['② 소식 줄 · ' + (std.given && !cards ? '소식을 찾았으면 ' : '') + (cards ? '소식마다 한 줄씩 ‘소식 번호 | 날짜 | 원문 주소 | 무엇이 새로운가’' : '‘소식 | 날짜 | 원문 주소 | 무엇이 새로운가’ 한 줄') + '. 날짜는 연도까지, 주소는 첫 화면이 아니라 그 소식이 실린 글. 예) 소식' + (cards ? ' 1' : '') + ' | 2026-12-25 | https://example.com/news/1 | 예약까지 해 주는 기능이 나옴'] : []),
    '③ 원문 발췌 · ' + (cards ? '소식마다 ' : '') + '날짜·숫자·이름이 든 문장 ' + (cards ? '2~3개' : '4~6개') + '를 원문 그대로 짧게. 글과 검수는 이 발췌만 보고 일합니다.',
    '④ 핵심 한 문장, 비교나 판단 하나, 읽는 사람이 바로 해 볼 것 하나. 글은 쓰지 마세요.',
    ...(role === 'grok' ? ['⑤ X에서 이 소식에 사람들이 실제로 보인 반응을 한두 줄로(추정은 추정이라고).'] : []),
    ...(photo && !std.style ? [contentStyleAsk] : [])].join('\n');
}
function contentFlowWrite(flow, id, photo) {
  const { std } = flow, fix = contentFixIn(flow);
  return [(fix && fix + '반영해 ') + '전문가가 쓴 글을 완성하세요. 말투는 설정대로, 사실은 기획의 발췌에 있는 것만 씁니다.',
    std.cards ? '- 첫 문장에 무엇을 알게 되는지, 이어서 소식 ' + std.cards + '건을 번호 순서대로 두세 문장씩(언제 무엇이 나왔고 무엇이 달라지는지)' : '- 첫 문장에 새로운 점과 결론, 이어서 날짜·숫자·이름이 든 사실 3개쯤',
    '- 비교나 판단 하나(‘저는 이렇게 봅니다’처럼), 오늘 바로 해 볼 것 하나' + (std.news || std.cite ? ', 끝에 ‘출처: 발표한 곳, 날짜’ 한 줄' : ''),
    '- 뻔한 말로 채우지 말고, 겪지 않은 일을 겪은 것처럼 쓰지 마세요.',
    '올리기: ieum_post {"op":"upload","id":' + id + ',"text":"…"} → 같은 글을 ieum_submit으로 제출' + (photo ? '(handoff에 사진 줄)' : '') + '. 곳마다 다르게 쓰려면 instagram·threads·facebook·x 칸을 쓰세요. 쓰레드는 500자, X는 한글 140자에 주소 없이. 길면 이음이 앞부분만 씁니다.',
    ...(photo ? [contentFlowShots(std)] : [])].join('\n');
}
function contentFlowCheck(flow, photo) {
  return ['글 담당에게 돌려보내지 말고, 고칠 곳은 직접 고쳐 주세요. 이음이 적은 대로 글을 바꾸고 바로 그림으로 넘어갑니다. 웹을 열지 않아도 됩니다. ' + contentTrust,
    '올릴 글(flow.inputs의 첫째)을 기획의 발췌와 맞춰 보고, 첫 줄에 ‘합격’, 그 아래에 필요한 줄만 적으세요. 고칠 것이 없으면 ‘합격’ 한 줄이면 됩니다.',
    '바꾸기 | 글에 있는 말 그대로 | 고친 말  ← 날짜·숫자·이름이 발췌와 다르거나, 뻔하거나 어색한 문장',
    '빼기 | 글에 있는 말 그대로  ← 발췌에 없는 숫자나 주장, 글에 섞인 안내 문장',
    ...(photo ? ['사진 | 번호 | 제목 / 정보 / 정보 / 정보 | 장면  ← 사진 줄이 없거나, 정보가 4개보다 적거나, 글과 다를 때 그 번호를 다시'] : []),
    '멈춤 | 까닭  ← 소식 자체가 지어낸 것이거나 누군가에게 해가 될 때만. 아쉬운 점은 멈춤이 아닙니다.',
    '예) 합격 (줄바꿈) 바꾸기 | 12월 17일 출시 | 12월 16일 출시 (줄바꿈) 빼기 | 세계 최초로'].join('\n');
}
// 세 단계의 첫 일: 주제 하나와 꼭 넣을 사실, 원문 주소. 글은 쓰지 않는다.
function contentTrioPlan({ std }, photo, role) {
  const lines = contentFlowPlan({ std }, photo, role).split('\n').filter((x) => !/^[③④]/.test(x));
  lines.splice(2 + Number(!!std.news), 0, '③ 사실 줄 · ' + (std.cards ? '소식마다 2~3개' : '꼭 넣을 것 3~5개') + '를 한 줄에 하나씩 ‘사실 | 날짜·숫자·이름이 든 문장 | 원문 주소’. 직접 연 원문에 있는 것만 적으세요. 이음이 글과 그림의 숫자를 이 줄과 맞춰 봅니다.',
    '④ 비교나 판단 하나와 읽는 사람이 바로 해 볼 것 하나. 글과 그림은 다음 비서가 만드니 쓰지 마세요.',
    '⑤ 글 지시서 · 만드는 비서가 그대로 따를 네 줄: ‘읽는 사람 | 지금 겪는 문제’, ‘각도 | 흔한 글과 다르게 말할 것 하나’, ‘그림 | 한눈에 보여 줄 비교나 순서’, ‘빼기 | 쓰지 말 뻔한 말’. 이 주제에만 맞게 적으세요.');
  return lines.join('\n');
}
// 세 단계의 둘째 일: 그림에 넣을 문구를 먼저 정하고, 같은 문구로 글과 그림을 만든다.
function contentTrioMake(flow, id, photo) {
  const { std } = flow, fix = contentFixIn(flow);
  return [(fix && fix + '반영해 ') + (photo ? '글과 그림을 함께 만드세요. 그림에 넣을 문구부터 정하고, 같은 문구로 글을 씁니다.' : '전문가가 쓴 글을 완성하세요.') + ' 말투는 설정대로, 숫자·날짜·이름은 사실 줄에 있는 것만 그대로 씁니다. 글 지시서의 네 줄(읽는 사람·각도·그림·빼기)을 모두 지키세요.',
    ...(photo ? ['① ' + contentFlowShots(std)] : []),
    (photo ? '② 글: 1번 그림의 제목이 첫 문장' : '글: 첫 문장에 새로운 점과 결론') + (std.cards ? ', 이어서 소식 ' + std.cards + '건을 번호 순서대로 두세 문장씩' : ', 이어서 ' + (photo ? '그림의 정보를 같은 숫자로 풀고' : '사실 3개쯤을 풀고')) + ', 비교나 판단 하나, 오늘 해 볼 것 하나' + (std.news || std.cite ? ', 끝에 ‘출처: 발표한 곳, 날짜’ 한 줄' : '') + '. 뻔한 말과 겪지 않은 경험담은 빼세요.',
    (photo ? '③ ' : '') + '내기: ieum_post {"op":"upload","id":' + id + ',"text":"…"} → 같은 글을 ieum_submit으로 제출' + (photo ? '(handoff에 사진 줄). 제출하면 그림 지시문이 답으로 옵니다. 쉬지 말고 이어서 그림까지 만들어 내세요' : '') + '. 쓰레드는 500자, X는 한글 140자. 길면 이음이 앞부분만 씁니다.'].join('\n');
}
function contentFlowTask(flow, role, id, photo) {
  const stage = contentStageOf(flow, role), both = stage === 'write' && flow.team.plan === role && !flow.plan && !flow.std.more, redo = contentFixIn(flow);
  if (contentTrio(flow)) return stage === 'plan' ? '주제와 사실을 맡았습니다. ' + (redo && redo + '먼저 보세요. ') + contentTrioPlan(flow, photo, role)
    : both ? '주제부터 ' + (photo ? '글과 그림까지' : '글까지') + ' 모두 맡았습니다. 아래대로 주제와 사실을 정해 handoff에 적고(4,000자까지) 이어서 만드세요.\n' + contentTrioPlan(flow, photo, role) + '\n\n' + contentTrioMake(flow, id, photo) : (photo ? '글과 그림을 맡았습니다. ' : '글을 맡았습니다. ') + contentTrioMake(flow, id, photo);
  if (stage === 'plan') return '기획을 맡았습니다. ' + (redo && redo + '먼저 보세요. ') + contentFlowPlan(flow, photo, role);
  if (stage === 'write') return both ? '기획과 글을 함께 맡았습니다. 아래대로 기획해 handoff에 적고(4,000자까지), 이어서 글을 쓰세요.\n' + contentFlowPlan(flow, photo, role) + '\n\n' + contentFlowWrite(flow, id, photo) : '글을 맡았습니다. ' + contentFlowWrite(flow, id, photo);
  return '검수를 맡았습니다. ' + contentFlowCheck(flow, photo);
}

// ── 올릴 때 ────────────────────────────────────────────────────
// 올릴 곳마다 지금 올릴 수 없는 까닭. 없으면 빈 것. 예) { instagram: '사진이 제때 오지 않아 …' }. 한 곳이 안 돼도 나머지는 올린다.
async function contentReadyEach(db, owner, post, images) {
  const accounts = await socialList(db, owner), texts = JSON.parse(post.texts), out = {};
  for (const c of JSON.parse(post.channels)) {
    const a = accounts.find((x) => x.channel === c), check = contentCheck(c, contentTextOf(texts, c), images), name = a?.name ?? socialKinds[c].name;
    const why = a?.choose ? socialPickText(c) : !a?.connected || a.problem ? name + ' 계정을 먼저 연결하세요.'
      : c === 'instagram' && !images.length ? '사진이 오지 않아 인스타그램에는 올리지 못했습니다.' : check.problems.length ? check.problems.map((p) => name + ': ' + p).join(' ') : check.convert ? name + ': 사진을 올릴 수 있는 형식으로 바꿔야 합니다.' : null;
    if (why) out[c] = why;
  }
  return out;
}
// 늦은 글을 올릴 때. 낮(9~21시)이고 다른 글과 3시간 넘게 떨어진 가장 이른 때. 하루 안에 없으면 null
function contentFlowAt(at, others, now) {
  if (at && now <= at + 3600) return Math.max(now, at);
  for (let h = 0; h < 30; h++) {
    const t = h ? (Math.floor(now / 3600) + h) * 3600 : now, hour = Math.floor(((t + 32400) % 86400) / 3600);
    if (hour >= 9 && hour < 21 && !others.some((o) => Math.abs(o - t) < contentApart)) return t;
  }
  return null;
}
// 이 업무의 사진 칸들(고쳐 달라고 해서 이어진 업무면 앞 업무의 칸까지)
const contentFlowCells = (db, owner, job) => all(db, `SELECT d.role,d.file_id,d.uploaded_by,d.updated_at,d.status IN ('requested','accepted','revision') AS open FROM ieum_deliverable d JOIN ieum_job j ON j.owner=d.owner AND j.id=d.job_id WHERE d.owner=? AND d.job_id IN (${contentChain}) AND ${contentCellSql('j', 'd')}`, owner, owner, job, owner);
// 지금 이 글을 어떻게 할지(contentJudge와 같은 답). none은 아직 비서들이 일하는 중이라 둘 것이 없음
// 글과 사진이 다 되면 게시 시각까지 기다리지 않고 바로 예약한다. 나머지는 게시 시각에 온 만큼으로 올린다.
async function contentFlowJudge(env, owner, row, post) {
  const db = env.DB, body = JSON.parse(row.body), flow = JSON.parse(row.flow), now = stamp(), auto = contentAuto(body), at = body.publish_at ?? null, none = { do: 'none' };
  if (!post || post.author === 'draft') return at && at - contentLead <= now ? { do: 'wait', what: 'text' } : none;
  if (body.stop) return { do: 'ask', why: body.stop };
  const ask = (why, stop = false) => ({ do: 'ask', why: (auto ? '저절로 올리지 않았습니다. ' : '') + why, stop });
  if (flow.blocked && !flow.retry_at) return ask(contentProblem(flow));
  if (flow.blocked || (flow.active && flow.active !== 'pickle')) return at && at <= now ? ask(contentWho(flow.active) + ' 아직 일하고 있습니다. 끝나면 저절로 올라갑니다.') : none;
  const no = contentAgainst(row, body, post, 'ieum');
  if (no) return ask(no);
  const { post: fresh, later } = await contentRefresh(env, owner, post, row.job_id, flow.team.write);
  post = fresh || post;
  const images = await contentImages(db, post.id), cells = await contentFlowCells(db, owner, row.job_id), open = cells.filter((d) => d.open), mine = open.length > 0 && open.every((d) => d.role === 'pickle');
  const end = at ?? flow.updated_at + contentPassive, last = end + (images.length || (mine && !later) ? 0 : contentTrio(flow) ? 1800 : contentFlowGrace), filled = Math.max(0, ...cells.filter((d) => d.uploaded_by === 'owner').map((d) => d.updated_at));
  if ((open.length || later) && now < last) return mine ? { do: 'wait', what: 'photo', post } : none;
  if (open.length && filled > now - 600) return none; // 내가 사진을 올리는 중이면 나머지를 기다린다
  // 뮤즈가 남긴 고칠 점이 있으면 멈추고, 시각을 정하지 않은 글은 뮤즈가 볼 15분을 준다.
  if (contentTrio(flow)) {
    const bad = await contentPhotoAgainst(db, owner, row.job_id, body, images, 'ieum');
    if (bad) return ask(bad);
    if (!at && auto && contentCells(row).some((d) => d.look) && images.some((x) => x.file_id && !body.look?.['f' + x.file_id]) && now < Math.max(0, ...cells.map((d) => d.updated_at)) + 900) return none;
  }
  const channels = JSON.parse(post.channels);
  if (!images.length && channels.every((c) => c === 'instagram')) return { do: 'wait', what: 'photo', post };
  if (!auto) return ask(body.draft ? '초안이 다 됐습니다. 글을 확인하세요.' : '글' + (images.length ? '과 사진이' : '이') + ' 다 됐습니다. 확인하고 승인하세요.');
  if (at && at < now - contentDay) return ask('정한 시각이 하루 넘게 지났습니다.', true);
  const why = await contentReadyEach(db, owner, post, images);
  if (channels.every((c) => why[c])) return ask([...new Set(Object.values(why))].join(' '));
  const when = contentFlowAt(at, await contentOthers(db, owner, row.id), now), stale = when && contentNewsStale(flow, when);
  if (stale) return ask(stale);
  return when ? { do: 'schedule', at: when, post, version: flow.version } : ask('다른 글과 시각이 가깝습니다. 올릴 시각을 정해 주세요.', true);
}
// 결정할 것이 있을 수 있는 새 판의 글: 비서들의 일이 끝났거나, 게시 1시간 전이 지났거나, 막힌 글
const contentFlowDueSql = () => `SELECT c.id,c.body,c.job_id,j.flow,j.final,j.deliverables,${workers.map((r) => 'j.' + r).join(',')},p.id AS post_id FROM ieum_content c JOIN ieum_job j ON j.owner=c.owner AND j.id=c.job_id LEFT JOIN ieum_post p ON p.content_id=c.id
  WHERE c.owner=?1 AND c.cancelled_at IS NULL AND json_extract(c.body,'$.std.ed')>=2 AND json_extract(c.body,'$.mine') IS NULL AND j.closed_at IS NULL AND json_extract(j.flow,'$.team.write') IS NOT NULL
  AND (p.id IS NULL OR p.status IN ('uploaded','review')) AND (json_extract(j.flow,'$.active') IS NULL OR json_extract(j.flow,'$.active')='pickle' OR coalesce(json_extract(j.flow,'$.blocked'),0) OR json_extract(c.body,'$.publish_at')-${contentLead}<=?2)
  AND NOT (json_extract(c.body,'$.stop') IS NOT NULL AND p.status IS 'review') AND NOT (p.status IS 'review' AND coalesce(json_extract(c.body,'$.publish_at'),?2)<?2-${contentDay})
  AND NOT (json_extract(c.body,'$.wait') IS 'text' AND coalesce(p.author,'draft')='draft')
  ORDER BY p.status IS 'review',coalesce(json_extract(c.body,'$.publish_at'),0) LIMIT 5`;
