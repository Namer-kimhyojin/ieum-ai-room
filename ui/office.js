// 작업실: 비서마다 지금 하는 일과 오늘 한 일을 실제 기록으로 보인다. 움직이는 모습은 3D 현황판(ui/stage.js)이 같은 기록으로 그린다.
// 자리 — meet: 모임 탁자(의논 중) · bench: 책상 · rest: 꺼 두어 쉬는 중 · door: 아직 연결하지 않음
// 모습 — talk: 말할 차례 · work: 맡은 일 하는 중 · listen: 의논 듣는 중 · idle: 기다림 · lost: 연결 끊김 · rest · out
// tag는 이름 아래 짧은 말, note는 말풍선에 넣을 말(하는 일이나 의논 주제)
// 예) 듀엣이 의논 ‘봄 행사 날짜’에서 말할 차례 → { k: 'duet', place: 'meet', mood: 'talk', say: '말할 차례 · 봄 행사 날짜', tag: '말할 차례', note: '봄 행사 날짜' }
// due(업무 번호들, 비서)는 그 비서의 가장 이른 기한(ui/care.js dueTag). 일하는 비서 자리에만 적는다. 예) { text: '15:00까지', late: false }
// 메인 비서(board.main)는 자기 일에 더해 모아서 보고하는 일과 의논 정리를 맡는다(main: true). 기록의 'pickle' 자리가 그 비서의 자리다.
// 다른 비서가 메인이면 피클은 쉬는 자리로 간다(lead: 메인을 맡은 비서). 예) main 'duet' → 피클 { place: 'rest', say: '쉬는 중 · 메인은 듀엣', lead: 'duet' }
function officeView(board, rooms, probe, due) {
  const off = board?.role_off || [];
  // 값이 없거나 모르는 이름, 꺼 둔 비서이면 피클이 메인이다
  const main = workers.includes(board?.main) && !off.includes(board.main) ? board.main : 'pickle';
  const gather = (j) => { const keys = Object.keys(j.results || {}); return keys.length > 0 && keys.every((r) => j.results[r]); };
  // 끝내지 않고 닫은 일은 누구의 할 일도 아니다
  const jobs = (board?.jobs || []).filter((j) => !j.final && j.lifecycle !== 'closed');
  const open = (rooms || []).filter((d) => d.status === 'open');
  const closing = (rooms || []).filter((d) => d.status === 'report');
  return labels.map((k) => {
    const a = (board?.agents || []).find((x) => x.role === k) || { role: k };
    const lead = k === main, spare = k === 'pickle' && !lead;
    // 앉은 자리: 메인은 기록의 'pickle' 자리도 함께 맡고, 쉬는 피클은 맡은 자리가 없다
    const seats = spare ? [] : lead && k !== 'pickle' ? [k, 'pickle'] : [k];
    const mine = spare ? [] : jobs.filter((j) => {
      // 메인은 모두 낸 일을 정리해 보고한다
      if (lead && gather(j)) return true;
      const keys = Object.keys(j.results || {});
      if (k === 'pickle' || !keys.includes(k) || j.results[k]) return false;
      return j.flow ? j.flow.active === k : true;
    });
    const turn = open.find((d) => seats.some((s) => d.participants.includes(s) && (d.parallel ? (d.pending || []).includes(s) : d.turn === s)));
    const heard = open.find((d) => seats.some((s) => d.participants.includes(s)));
    const wrap = lead ? closing[0] : null;
    const row = (place, mood, say, tag, note = '') => ({ k, place, mood, say, tag, note, jobs: mine.length, job: mine[0]?.id ?? null, room: (turn || heard || wrap)?.id ?? null, ...(lead ? { main: true } : {}) });
    if (spare) return { ...row('rest', 'rest', '쉬는 중 · 메인은 ' + names[main], '쉬는 중'), lead: main };
    if (off.includes(k)) return row('rest', 'rest', '쉬는 중', '쉬는 중');
    if (probe.lost(a)) return row('bench', 'lost', '연결이 끊겼어요', '연결 끊김', '도와주세요');
    if (!probe.linked(a)) return row('door', 'out', turn || mine.length ? '불렀지만 아직 안 왔어요' : '아직 안 왔어요', '아직 안 옴');
    if (turn) return row('meet', 'talk', '말할 차례 · ' + turn.title, '말할 차례', turn.title);
    if (mine.length) {
      const by = due ? due(mine.map((j) => j.id), k) : null;
      const report = lead && gather(mine[0]);
      return { ...row('bench', 'work', mine[0].title + (report ? ' 보고 정리 중' : ' 하는 중'), report ? '정리하는 중' : '일하는 중', mine[0].title), ...(by ? { due: by.text, late: !!by.late } : {}) };
    }
    if (wrap) return row('meet', 'work', wrap.title + ' 의논 정리 중', '정리하는 중', wrap.title);
    if (heard) return row('meet', 'listen', '의견 듣는 중 · ' + heard.title, '듣는 중', heard.title);
    return row('bench', 'idle', '기다리는 중', '기다리는 중');
  });
}
// 얼마 전인지. 예) officeAgo(1000, 700) → '5분 전' · 모르면 ''
// 지켜보는 동안 서버에 무엇을 물을지. 화면이 가려졌거나 자리를 비웠으면(ui/app.js ownerAway) 묻지 않고,
// 무거운 전체 조회(state)는 1분에 한 번만 한다. 그사이에는 의논에서 오간 말만 본다.
// 예) 작업실을 밤새 열어 두면 예전엔 20초마다 전체 조회(하루 4,320번) → 10분 뒤 멈추고, 보는 동안에도 1분에 한 번
// 절약 모드(저장소 하루 한도의 80% 이상, worker/storage.js)에서는 전체 조회를 5분에 한 번만 한다.
function officeWatch(now, { hidden, away, stateAt, saving }) {
  if (hidden || away) return null;
  return { state: now - stateAt >= (saving ? 300000 : 60000) };
}
// 저장소 알림. 평소에는 몇 %인지만 작게 보이고, 절약 모드이거나 5분 점검이 20분 넘게 멈췄으면 까닭과 풀리는 때를 말한다.
// 예) { percent: 82, saving: true } → “저장소를 오늘 82% 썼습니다. … 5분에 한 번만 새로 읽습니다 … 오전 9시(한국 시각)에 새로 시작합니다.”
function officeStorage(storage, now) {
  const out = { chip: null, warn: [] };
  if (!storage) return out;
  if (storage.percent != null) out.chip = '오늘 저장소 ' + storage.percent + '%';
  if (storage.saving)
    out.warn.push(`저장소를 오늘 ${storage.percent}% 썼습니다. 하루 한도를 넘지 않도록 화면을 5분에 한 번만 새로 읽습니다. 맡긴 일은 그대로 진행되고, ${storage.resets}에 새로 시작합니다.`);
  const beat = storage.beat, idle = beat ? Math.floor((now - beat.at) / 60) : 0;
  if (beat && idle >= 20)
    out.warn.push(`정해진 시간 일을 살피는 5분 점검이 ${idle}분째 멈춰 있습니다.` + (beat.note === 'storage_limit' ? ` 저장소가 쉬는 중이라 그렇습니다. ${storage.resets}에 저절로 다시 돕니다.` : ' 30분이 넘어가면 협업 운영의 업데이트 화면에서 서버 상태를 확인하세요.'));
  return out;
}
// 협업 운영 → 활동 기록에 적는 한 줄. 예) 오늘 저장소 12% 사용 · 오전 9시(한국 시각)에 새로 시작 · 마지막 5분 점검 3분 전
function officeStoreLine(storage, now) {
  if (!storage) return '';
  return [storage.percent != null && `오늘 저장소 ${storage.percent}% 사용 · ${storage.resets}에 새로 시작`, storage.beat && '마지막 5분 점검 ' + officeAgo(now, storage.beat.at)].filter(Boolean).join(' · ');
}
function officeAgo(now, at) {
  if (!at) return '';
  const d = Math.max(0, now - at);
  return d < 60 ? '방금' : d < 3600 ? Math.floor(d / 60) + '분 전' : d < 86400 ? Math.floor(d / 3600) + '시간 전' : Math.floor(d / 86400) + '일 전';
}
// 작업 현황: 비서마다 지금 하는 일과 어디까지 왔는지, 오늘·7일 동안 한 양(낸 결과와 의논에서 한 말), 마지막으로 들른 때.
// rows는 officeView가 낸 줄, use는 사용량(/api/usage), now는 지금(초). 사용량을 아직 못 읽었으면 한 양은 null(0건으로 적지 않는다).
// 예) 안내문(2명 중 1명 냄)을 하는 듀엣, 오늘 3건 → { k: 'duet', mood: 'work', state: '일하는 중', doing: '안내문', open: 'job-7', step: '2명 중 1명 냄', today: 3, week: 6, days: [0,1,0,0,2,0,3], seen: '5분 전' }
function officeCrew(rows, board, use, now) {
  return rows.map((r) => {
    const j = r.mood === 'work' && r.job != null ? (board?.jobs || []).find((x) => x.id === r.job) : null, u = use?.roles?.find((x) => x.role === r.k);
    let step = '';
    if (j) {
      const keys = Object.keys(j.results || {}), sent = keys.filter((k) => j.results[k]).length, line = j.flow ? (j.flow.sequence || []).filter((k) => workers.includes(k)) : null;
      step = keys.length && sent === keys.length ? '모두 냄 · 보고 정리' : line ? (line.includes(j.flow.active) ? line.length + '단계 가운데 ' + (line.indexOf(j.flow.active) + 1) + '번째' : '') : keys.length + '명 중 ' + sent + '명 냄';
    }
    const days = use ? Array.from({ length: 7 }, (_, i) => Number(u?.work?.[i]) || 0) : null;
    const open = j ? 'job-' + j.id : ['talk', 'listen', 'work'].includes(r.mood) && r.room != null ? 'room-' + r.room : '';
    return { k: r.k, ...(r.main ? { main: true } : {}), mood: r.mood, state: r.tag, doing: ['work', 'talk', 'listen'].includes(r.mood) ? r.note || '' : '', ...(open ? { open } : {}), step,
      today: days ? days[6] : null, week: days ? days.reduce((a, b) => a + b, 0) : null, days, seen: officeAgo(now, u?.last_check) };
  });
}
// 말풍선: 의논에서 오간 말을 최근 네 마디까지 짧게 보인다. 알림 글은 빼고, 말하는 비서가 바뀔 때마다 좌우를 바꾼다.
// 예) 듀엣 → 닷츠 → 닷츠 → 그록 = 왼쪽, 오른쪽, 오른쪽, 왼쪽
function officeChat(room, max = 4) {
  const said = (room?.messages || []).filter((m) => labels.includes(m.role) && m.kind !== 'system' && String(m.text || '').trim()).slice(-max);
  let side = 'r', last = null;
  return said.map((m) => {
    if (m.role !== last) side = side === 'l' ? 'r' : 'l';
    last = m.role;
    const text = [...String(m.text).replace(/[*`_~]+/g, '').replace(/[#>|]+/g, ' ').replace(/\s+/g, ' ').trim()];
    return { id: m.id, k: m.role, side, text: text.length > 90 ? text.slice(0, 90).join('') + '…' : text.join('') };
  });
}
// 몸짓: 가만히 있는 비서가 가끔 하는 동작. 모습마다 할 수 있는 동작이 다르고, 말하는 중이거나 끊긴 비서는 하지 않는다.
// 예) officeAct('idle', 0) → 'hop', officeAct('rest', 5) → 'turn', officeAct('talk', 1) → null
const officeActs = { idle: ['hop', 'wave', 'look', 'stretch', 'note', 'spin'], listen: ['nodding', 'look', 'note'], work: ['think', 'spark', 'look'], rest: ['turn'], out: ['peek'] };
function officeAct(mood, roll) {
  const list = officeActs[mood];
  return list ? list[roll % list.length] : null;
}
// 반응: 새로 읽은 기록이 앞과 달라졌을 때 그 비서가 하는 동작.
// hi 문 밖에서 들어옴 · stretch 쉬다가 깨어남 · done 맡은 일이 줄어듦 · new 맡은 일이 늘어남 · speak 의논에서 새로 말함
function officeReact(before, after, heard, said) {
  const out = {}, old = new Map((before || []).map((r) => [r.k, r])), known = new Set((heard || []).map((m) => m.id));
  if (!old.size) return out;
  const spoke = new Set((said || []).filter((m) => !known.has(m.id) && m.kind !== 'system').map((m) => m.role));
  for (const a of after) {
    const b = old.get(a.k);
    if (!b) continue;
    const act = b.place === 'door' && ['bench', 'meet'].includes(a.place) ? 'hi'
      : b.mood === 'rest' && a.mood !== 'rest' ? 'stretch'
        : a.jobs < b.jobs && !['lost', 'rest', 'out'].includes(a.mood) ? 'done'
          : a.jobs > b.jobs ? 'new'
            : spoke.has(a.k) ? 'speak' : null;
    if (act) out[a.k] = act;
  }
  return out;
}
// 모두 부르기: 문 밖에 있거나 연결이 끊긴 비서. 꺼 둔 비서는 부르지 않는다. 예) 듀엣 끊김, 그록 문 밖 → ['duet', 'grok']
const officeCall = (rows) => rows.filter((r) => r.mood === 'out' || r.mood === 'lost').map((r) => r.k);
// 받침에 맞춘 조사. 예) officeJosa('듀엣', '이', '가') → 듀엣이 · officeJosa('뮤즈', '을', '를') → 뮤즈를
const officeJosa = (word, a, b) => word + ((word.charCodeAt(word.length - 1) - 0xac00) % 28 ? a : b);
// 함께 의논하기: 진행자 없이 모두 같은 자격으로 한꺼번에 말하고(parallel), 합의한 것과 남은 차이를 찾는다(consensus).
// 피클은 말하는 차례 없이 기록과 보고를 맡는다. 예) roles ['dots','duet'], rounds 2 → participants ['pickle','duet','dots']
function officeTalk({ title, goal, roles, rounds }) {
  const crew = labels.filter((k) => k !== 'pickle' && (roles || []).includes(k));
  if (!crew.length) throw Error('함께 의논할 비서를 한 명 이상 고르세요.');
  const topic = String(title || '').trim();
  return { action: 'create', title: topic, goal: String(goal || '').trim() || topic, participants: ['pickle', ...crew], roles: {}, options: [],
    mode: 'consensus', rounds: [1, 2, 3].includes(rounds) ? rounds : 2, moderated: false, parallel: true, consent: true };
}
// 일감 판: 일이 어디까지 왔는지 나눈다. got 받음(메인이 나눌 차례) · doing 진행 중 · check 확인 필요(보고 정리, 내가 확인) · done 완료(결과물 선반)
// 상태 말은 업무함의 묶음(ui/app.js draw: 진행 중 · 확인 필요 · 완료)과 같은 한 벌을 쓴다(docs/user-guide.md의 ‘낱말 풀이’)
// 예) 닷츠만 결과를 낸 ‘안내문’ → doing { id: 'job-1', kind: '업무', title: '안내문', who: ['duet', 'dots'], note: '2명 중 1명 냄' }
// 게재에서 내 승인이나 올릴 때를 기다리는 글(board.posting)은 게재에서 끝내므로 확인 필요에 두지 않는다
const officePosting = { review: '게재에서 승인 기다림', scheduled: '올릴 때를 기다림', failed: '올리지 못함' };
function officeFlow(board, rooms) {
  const out = { got: [], doing: [], check: [], done: [] };
  const kind = (t) => (/^콘텐츠 · /.test(t || '') ? '콘텐츠' : '업무'), name = (t) => String(t || '').replace(/^콘텐츠 · /, '');
  for (const p of board?.plans || []) if (p.status === 'pending') out.got.push({ id: 'plan-' + p.id, n: p.id, kind: kind(p.title), title: name(p.title), who: [], note: '나눌 차례' });
  for (const j of board?.jobs || []) {
    const who = Object.keys(j.results || {}), sent = who.filter((k) => j.results[k]).length;
    const it = (note) => ({ id: 'job-' + j.id, n: j.id, kind: kind(j.title), title: name(j.title), who, note });
    if (j.final && board.posting?.[j.id]) out.doing.push(it(officePosting[board.posting[j.id]]));
    else if (j.final) (j.lifecycle === 'awaiting_review' ? out.check : out.done).push(it(j.lifecycle === 'awaiting_review' ? '확인해 주세요' : '끝남'));
    else if (j.lifecycle === 'closed') continue;
    else if (j.flow ? j.flow.active === 'pickle' : who.length > 0 && sent === who.length) out.check.push(it('보고 정리 중'));
    else out.doing.push(it(j.flow && names[j.flow.active] ? names[j.flow.active] + ' 차례' : who.length + '명 중 ' + sent + '명 냄'));
  }
  for (const d of rooms || []) {
    const it = (note) => ({ id: 'room-' + d.id, n: d.id, kind: '의논', title: d.title, who: (d.participants || []).filter((k) => k !== 'pickle'), note });
    if (d.status === 'open') out.doing.push(it('의논 중'));
    else if (d.status === 'report') out.check.push(it('정리 중'));
    else if (d.status === 'final') out.done.push(it('끝남'));
  }
  for (const list of Object.values(out)) list.sort((a, b) => b.n - a.n);
  return out;
}
// 걸어 다니기: 비서가 n번째 차례에 다녀올 곳. null이면 제자리에 있는다. 보이는 모습일 뿐이고 실제 상태는 이름 아래 글이다.
// to 갈 곳(일감 카드 job-번호 · board 일감 판 · know 책장 · done 결과물 선반) · act 닿아서 하는 몸짓 · get 들고 오는 것(paper 일감 · book 자료)
// 예) 12번 일을 하는 듀엣 → 일감 카드에서 일감을 들고 옴 → 제자리 → 책장에서 자료를 들고 옴 → 제자리
function officeTrip(r, world, n) {
  if (r.place !== 'bench') return null;
  const stops = r.mood === 'work' && r.job != null
    ? [{ to: 'job-' + r.job, act: 'job', get: 'paper' }, null, ...(world?.books ? [{ to: 'know', act: 'book', get: 'book' }, null] : [])]
    : r.mood === 'idle'
      ? [world?.board ? { to: 'board', act: 'board' } : null, null, world?.books ? { to: 'know', act: 'book' } : null, null, world?.done ? { to: 'done', act: 'shelf' } : null, null]
      : [null];
  return stops[(Math.max(1, n) - 1) % stops.length];
}
const office = (() => {
  let rooms = [], said = [], picked = null, turn = 0, timer = null, use = null, stateAt = 0, useAt = 0;
  const stamps = (o) => Object.entries(o || {}).some(([k, v]) => /^last_/.test(k) && v);
  // 운영 화면 자료를 아직 읽지 않았을 때도 그릴 수 있게, 판정이 안 되면 아니라고 본다
  const safe = (f) => { try { return !!f(); } catch { return false; } };
  const probe = {
    linked: (a) => safe(() => automationCenter.linked(a)) || stamps(a.monitor) || stamps(a.production) || stamps(a.activity),
    lost: (a) => safe(() => automationCenter.ended(a)),
  };
  const view = () => officeView(state, rooms, probe, typeof dueTag === 'function' ? dueTag : null), rows = () => (state?.agents ? view() : []);
  const op = (label, value, id = '', cls = 'light') => `<button type="button" class="${cls}" data-action="office-op" data-value="${value}"${id === '' ? '' : ` data-id="${id}"`}>${label}</button>`;
  const liveRoom = () => rooms.filter((d) => d.status === 'open' || d.status === 'report').sort((a, b) => b.id - a.id)[0];
  // 모두 부르기: 누르면 아직 안 왔거나 끊긴 비서를 차례로 연결한다(ui/easy.js). 한 명뿐이면 그 비서 이름으로
  function callBox(rows) {
    const list = officeCall(rows);
    if (!list.length) return '';
    return `<div class="of-call">${op(list.length > 1 ? '모두 부르기' : names[list[0]] + ' 부르기', 'call', '', 'primary')}` +
      `<p>${list.length > 1 ? list.length + '명을 차례로 연결합니다. 한 명이 들어오면 저절로 다음으로 넘어갑니다' : '연결 화면을 엽니다. 들어오면 여기에 나타납니다'}</p></div>`;
  }
  // 의논에서 오간 말(최근 네 마디). 그 의논의 카드에 함께 보인다
  function chat() {
    const lines = officeChat({ messages: said });
    return lines.length ? `<ol class="of-chat" aria-label="오간 말">${lines.map((x) => `<li class="of-${x.side}">${avatar(x.k)}<p><b>${names[x.k]}</b>${h(x.text)}</p></li>`).join('')}</ol>`
      : '<p class="of-none">아직 나온 의견이 없습니다. 비서들이 차례가 오면 의견을 냅니다</p>';
  }
  const flow = () => officeFlow(state, rooms);
  const colNames = { got: '받음', doing: '진행 중', check: '확인 필요', done: '완료' };
  const shut = () => `<button type="button" class="icon" data-action="office-op" data-value="close" aria-label="닫기">${icon('close')}</button>`;
  const openOp = (it, label = '열기', cls = 'flat') => op(label, it.id.startsWith('room-') ? 'room' : it.id.startsWith('plan-') ? 'jobs' : 'open', it.n, cls);
  // 놓인 것을 눌렀을 때의 카드: 일감 하나
  function thing(id, f) {
    const at = Object.keys(colNames).find((key) => f[key].some((x) => x.id === id)), it = at && f[at].find((x) => x.id === id);
    if (!it) return '';
    const j = id.startsWith('job-') ? (state.jobs || []).find((x) => x.id === it.n) : null;
    const doing = (k) => (j ? (j.results?.[k] ? '냄' : j.flow && j.flow.active !== k ? '차례 기다림' : '하는 중') : at === 'done' ? '끝남' : '함께함');
    const main = rows().find((r) => r.main)?.k || 'pickle';
    return `<aside class="of-card" aria-label="${h(it.title)}"><div class="of-card-head"><span class="of-kind">${it.kind}</span><div><h2>${h(it.title)}</h2><p>${h(it.note)}</p></div>${shut()}</div>` +
      `<ol class="of-track" aria-label="어디까지 왔나">${Object.entries(colNames).map(([key, name]) => `<li${key === at ? ' aria-current="step"' : ''}>${name}</li>`).join('')}</ol>` +
      (it.who.length ? `<ul class="of-list">${it.who.map((k) => `<li>${avatar(k)}<b>${names[k]}</b><small>${doing(k)}</small></li>`).join('')}</ul>`
        : `<p class="of-tip">${officeJosa(names[main], '이', '가')} 알맞은 비서에게 나눠 맡길 차례입니다</p>`) +
      (liveRoom() && id === 'room-' + liveRoom().id ? chat() : '') +
      `<div class="of-acts">${openOp(it, it.kind === '의논' ? '의논 보기' : id.startsWith('plan-') ? '업무함에서 보기' : '업무 열기', 'primary')}</div></aside>`;
  }
  function card(r) {
    const k = r.k, acts = [];
    if (r.mood === 'out') acts.push(op('연결하기', 'connect', k, 'primary'));
    if (r.mood === 'lost') acts.push(op('다시 잇기', 'connect', k, 'primary'));
    if (r.mood === 'rest' && !r.lead) acts.push(op('깨우기', 'wake', k, 'primary'));
    if (r.lead) acts.push(op('다시 메인으로 삼기', 'main', 'pickle', 'primary'));
    if (['bench', 'meet'].includes(r.place) && k !== 'pickle') acts.push(op('일 맡기기', 'job', k, r.mood === 'lost' ? 'light' : 'primary'), op('불러서 의논하기', 'talk', k));
    if (r.room) acts.push(op('의논 보기', 'room'));
    if (r.job) acts.push(op('맡은 일 보기', 'open', r.job));
    // 메인 바꾸기: 들어와 있고 켜진 비서에게 맡길 수 있고, 맡은 비서는 피클에게 돌려줄 수 있다
    if (k !== 'pickle' && r.main) acts.push(op('피클에게 돌려주기', 'main', 'pickle'));
    else if (k !== 'pickle' && ['bench', 'meet'].includes(r.place) && r.mood !== 'lost') acts.push(op('메인으로 삼기', 'main', k));
    if (r.mood !== 'rest' && state.role_switchable?.includes(k)) acts.push(op('쉬게 하기', 'rest', k));
    // 메뉴를 줄이며 멀어진 것: 이 비서의 지침과 연결 설정
    acts.push(op('지침 보기', 'skill', k), op('연결 설정', 'setup', k));
    const count = crewCount(crewList([r])[0]);
    const tip = r.lead ? '일 나누기와 모아서 보고는 ' + officeJosa(names[r.lead], '이', '가') + ' 합니다'
      : k === 'pickle' ? '피클은 기록과 보고를 맡아 늘 자리를 지킵니다'
      : r.main ? '메인 비서입니다. 일 나누기와 모아서 보고를 맡습니다' : '';
    return `<aside class="of-card" aria-label="${names[k]}"><div class="of-card-head">${avatar(k)}<div><h2>${names[k]}</h2><p>${h(r.say)}</p>${r.due ? '<p>' + (r.late ? '기한이 지났습니다' : '기한 ' + h(r.due)) + '</p>' : ''}${r.jobs ? '<p>맡은 일 ' + r.jobs + '건</p>' : ''}${count ? '<p>' + count + '</p>' : ''}</div>` +
      `${shut()}</div>` +
      (tip ? '<p class="of-tip">' + tip + '</p>' : '') +
      // 늦은 일이 있으면 여기서 바로 넘기거나 다시 부른다(ui/care.js)
      (typeof careFor === 'function' ? careFor(k) : '') +
      `<div class="of-acts">${acts.join('')}</div></aside>`;
  }
  // 작업 현황 판: 누가 무엇을 하고 오늘 얼마나 했는지 한 줄씩. 사용량은 1분에 한 번만 다시 읽는다
  async function loadUse() {
    const got = await api('usage', {}).catch(() => null);
    if (got?.roles) { use = got; useAt = Date.now(); }
  }
  const useMark = () => JSON.stringify((use?.roles || []).map((r) => [r.work, r.last_check]));
  const crewList = (rows) => officeCrew(rows, state, use, Math.floor(Date.now() / 1000));
  const crewCount = (c) => (c.today == null ? '' : `오늘 ${c.today}건 · 7일 ${c.week}건` + (c.seen ? ` · ${c.seen} 다녀감` : ''));
  function crew(rows) {
    // 고른 비서나 일감의 카드는 그 줄 바로 아래에 펼친다. 목록에 없는 일감이면 맨 아래에
    const list = crewList(rows), at = picked && (list.find((c) => c.k === picked) || list.find((c) => c.open === picked))?.k, detail = side(), total = use ? list.reduce((s, c) => s + c.today, 0) : null;
    const row = (c) => {
      const r = rows.find((x) => x.k === c.k), due = r?.due ? `<span class="of-due${r.late ? ' of-late' : ''}">${h(r.due)}</span>` : '';
      const what = !c.doing ? '<span class="of-crew-none">맡은 일 없음</span>'
        : c.open ? `<button type="button" class="of-crew-job" data-action="office-op" data-value="thing" data-id="${c.open}">${h(c.doing)}</button>` : `<span class="of-crew-job">${h(c.doing)}</span>`;
      return `<li class="of-crew-row of-crew-${c.mood}" data-crew="${c.k}"><button type="button" class="of-crew-who" data-action="office-op" data-value="pick" data-id="${c.k}" aria-label="${names[c.k]} 자세히">${avatar(c.k)}<b>${names[c.k]}</b>${c.main ? '<small class="of-main">메인</small>' : ''}</button>` +
        `<span class="of-crew-state">${h(c.state)}</span><span class="of-crew-what">${what}${c.step || due ? `<small>${[h(c.step), due].filter(Boolean).join(' · ')}</small>` : ''}</span>` +
        `<span class="of-crew-count">${c.today == null ? '<small>읽는 중</small>' : `<span><b>오늘 ${c.today}건</b><small>7일 ${c.week}건</small></span>${usageBars(c.days)}`}</span>` +
        `<small class="of-crew-seen">${c.seen ? c.seen + ' 다녀감' : ''}</small></li>` + (at === c.k && detail ? `<li class="of-side">${detail}</li>` : '');
    };
    return `<section class="of-crew" aria-label="비서별 작업 현황"><div class="of-crew-head"><h2>오늘 한 일${total == null ? '' : ` <small>모두 ${total}건</small>`}</h2>` +
      `<p>비서가 낸 결과와 의논에서 한 말을 셉니다. 막대는 최근 7일입니다</p></div>` +
      // 아직 오지 않은 비서는 적을 것이 없으니 아래에 한 줄로 모은다
      `${list.some((c) => c.mood !== 'out') ? `<ul>${list.filter((c) => c.mood !== 'out').map(row).join('')}</ul>` : ''}${list.some((c) => c.mood === 'out') ? `<ul class="of-crew-away" aria-label="아직 오지 않은 비서">${list.filter((c) => c.mood === 'out').map(row).join('')}</ul>` : ''}${!at && detail ? `<div class="of-side">${detail}</div>` : ''}${callBox(rows)}</section>`;
  }
  // 바로 가기: 메뉴를 넷으로 줄이며 두 번 눌러야 닿게 된 것들을 첫 화면에서 한 번에 연다
  const quickLinks = [['#operations-skills', '비서 지침'], ['#operations', '비서 연결'], ['#operations-ways', 'PC 연결 도구'], ['#operations-activity', '활동 기록'],
    ['#operations-storage', '파일 보관함'], ['#operations-security', '보안'], ['#operations-update', '업데이트'], ['/guide', '사용 안내']];
  const storeNote = () => officeStorage(state?.storage, Math.floor(Date.now() / 1000));
  const storeWarn = () => storeNote().warn.map((w) => `<p class="of-warn" role="status">${h(w)}</p>`).join('');
  const quick = () => `<nav class="of-quick" aria-label="바로 가기"><b>바로 가기</b>${quickLinks.map(([to, name]) => `<a href="${to}">${name}</a>`).join('')}${typeof pauseButton === 'function' ? pauseButton() : ''}</nav>`;
  function page() {
    if (!state?.agents) return '';
    // 결과물 메뉴: 작업실 대신 결과물 선반과 지식 창고를 그린다(ui/results.js)
    if (picked === 'done' && typeof results !== 'undefined') return results.page();
    const rows = view(), f = flow();
    const count = (m) => rows.filter((r) => r.mood === m).length;
    const live = rooms.filter((d) => d.status === 'open').length;
    const note = `일하는 중 ${count('work')}명 · 의논 ${live}건` + (count('rest') ? ` · 쉬는 중 ${count('rest')}명` : '') + (count('lost') ? ` · 도움 필요 ${count('lost')}명` : '') + (f.got.length ? ` · 받은 일 ${f.got.length}건` : '') + (f.check.length ? ` · 확인 필요 ${f.check.length}건` : '');
    return `<div class="of-page" id="office">` +
      pageHead('작업실', note, '<button type="button" class="light" data-action="stage-op" data-value="open">3D 현황판</button>' + op('함께 의논하기', 'talk') + op('자세히 맡기기', 'job')) + (typeof ask === 'undefined' ? '' : ask.box()) + (typeof todoBand === 'function' ? todoBand() : '') + (typeof manageBand === 'function' ? manageBand() : '') +
      // 휴대폰 알림이 멈춰 있으면 한 줄과 ‘다시 켜기’ 단추(ui/push.js). 멈춘 수는 사용량 답에 함께 온다
      (typeof pushStoppedLine === 'function' ? pushStoppedLine(use?.push_stopped) : '') + storeWarn() + quick() + (typeof fieldStrip === 'function' ? fieldStrip() : '') + (typeof courseStrip === 'function' ? courseStrip() : '') + crew(rows) + (typeof vaultFoot === 'function' ? vaultFoot() : '') + `</div>`;
  }
  // 고른 비서나 일감의 카드. 3D 현황판(ui/stage.js)도 같은 것을 쓴다
  const side = () => { const sel = picked && view().find((r) => r.k === picked); return sel ? card(sel) : picked && picked !== 'done' ? thing(picked, flow()) : ''; };
  const here = () => mode === 'office' && isOwner() && !DEMO;
  async function refresh(quiet = false, full = true) {
    if (!here()) return;
    const n = ++turn;
    try {
      if (quiet && full) stateAt = Date.now();
      const [board, list] = await Promise.all([quiet && full ? api('state') : null, api('debate', { action: 'list' })]);
      if (n !== turn || !here()) return;
      const before = JSON.stringify([view(), rooms.length, said.length]) + useMark();
      if (Date.now() - useAt > 60000) await loadUse();
      if (board?.role === 'owner') state = board;
      if (list?.rooms) rooms = list.rooms;
      // 기한(ui/care.js)도 함께 맞춘다. 달라진 것이 없으면 서버에 묻지 않는다
      const due = typeof dueSync === 'function' ? dueSync().catch(() => false) : null;
      // 말풍선: 지금 열린 의논에서 오간 말
      const d = liveRoom(), got = d ? await api('debate', { action: 'get', id: d.id }).catch(() => null) : null;
      await due;
      if (n !== turn || !here()) return;
      said = got?.messages || [];
      // 창을 열어 둔 동안이나 달라진 것이 없을 때는 다시 그리지 않는다
      if (quiet && (modal.open || before === JSON.stringify([view(), rooms.length, said.length]) + useMark())) return;
      render();
    } catch (e) {
      if (!quiet) toast('작업실을 새로 읽지 못했습니다. ' + e.message);
    }
  }
  function watch() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!here()) return;
      const ask = officeWatch(Date.now(), { hidden: document.hidden, away: typeof ownerAway === 'function' && ownerAway(), stateAt, saving: !!state?.storage?.saving });
      if (ask) await refresh(true, ask.state);
      watch();
    }, 20000);
  }
  async function enter() {
    watch();
    // 결과물 메뉴로 왔으면 결과물 화면을 열고, 작업실로 돌아왔으면 닫는다
    if (location.hash === '#results') picked = 'done';
    else if (picked === 'done') picked = null;
    await Promise.all([refresh(), loadUse(), knowledge.load(), picked === 'done' && typeof results !== 'undefined' ? results.load().catch(() => false) : null]);
    if (here() && !modal.open) render();
  }
  function talkForm(only) {
    const rows = view(), off = state.role_off || [], lead = rows.find((r) => r.main)?.k || 'pickle';
    const seated = rows.filter((r) => ['bench', 'meet'].includes(r.place) && r.k !== 'pickle').map((r) => r.k);
    // 자리에 있는 비서 모두와, 불러서 의논하려고 고른 비서
    const on = only ? [...seated, only] : seated;
    dialog('함께 의논하기', `<form id="office-talk">
      <p class="of-how">진행자 없이 모두 같은 자격으로 말합니다. 먼저 저마다 의견을 내고, 서로의 의견을 보고 고친 뒤, 뜻이 모인 것과 남은 차이를 ${officeJosa(names[lead], '이', '가')} 정리해 알려 드립니다.</p>
      <label>무엇을 의논할까요<input type="text" name="title" required maxlength="120" placeholder="예: 봄 행사를 평일 저녁에 할까, 토요일 오후에 할까"></label>
      <label>비서가 알아야 할 내용 <small>안 적어도 됩니다</small><textarea name="goal" rows="3" maxlength="2000" placeholder="예: 직장인과 학생이 많이 오게 하고 싶습니다"></textarea></label>
      <fieldset><legend>함께 의논할 비서</legend>${workers.map((k) => `<label class="choice"><input type="checkbox" name="roles" value="${k}"${on.includes(k) && !off.includes(k) ? ' checked' : ''}${off.includes(k) ? ' disabled' : ''}>${avatar(k)}<b>${names[k]}</b>` +
        `<small>${off.includes(k) ? '쉬는 중' : seated.includes(k) ? '작업실에 있음' : '아직 안 옴'}</small></label>`).join('')}</fieldset>
      <fieldset class="of-rounds"><legend>의견을 주고받는 횟수</legend>${[1, 2, 3].map((n) => `<label class="choice"><input type="radio" name="rounds" value="${n}"${n === 2 ? ' checked' : ''}>${n}번</label>`).join('')}</fieldset>
      <p class="of-how">고른 비서들이 적은 내용을 함께 봅니다.</p>
      <div class="actions"><button class="primary">의논 시작</button></div></form>`);
  }
  async function submit(form) {
    const data = new FormData(form);
    try {
      const body = officeTalk({ title: data.get('title'), goal: data.get('goal'), roles: data.getAll('roles'), rounds: Number(data.get('rounds')) });
      const made = await api('debate', { ...body, request_id: crypto.randomUUID?.() || String(Date.now()) });
      if (!made) return;
      modal.close();
      toast('의논을 열었습니다. 비서들이 차례가 오면 의견을 냅니다.');
      await refresh();
    } catch (e) {
      error(e.message);
    }
  }
  async function power(k, on) {
    const out = await api('roleswitch', { action: 'set', role: k, enabled: on });
    if (!out) return;
    state.role_off = out.off;
    const d = out.dropped || {};
    const it = names[k] + ((names[k].charCodeAt(names[k].length - 1) - 0xac00) % 28 ? '을' : '를');
    toast(on ? it + ' 깨웠습니다. 새 일과 새 의논부터 다시 함께합니다.'
      : it + ' 쉬게 했습니다.' + (d.handed ? ' 하던 일 ' + d.handed + '건은 다른 비서에게 넘겼습니다.' : ''));
    picked = null;
    await load();
  }
  // 메인 바꾸기: 한 번 묻고 바꾼다. 예) 듀엣을 메인 비서로 삼을까요?
  function mainAsk(k) {
    if (!labels.includes(k)) return;
    const now = view().find((r) => r.main)?.k || 'pickle', back = k === 'pickle';
    const note = back ? (now === 'pickle' ? '' : ' ' + officeJosa(names[now], '은', '는') + ' 맡은 일을 그대로 합니다.') : ' 피클은 쉽니다.';
    dialog(officeJosa(names[k], '을', '를') + (back ? ' 다시' : '') + ' 메인 비서로 삼을까요?',
      `<p>일 나누기와 모아서 보고를 ${back ? '다시 ' : ''}${officeJosa(names[k], '이', '가')} 합니다.${note}</p>` +
      `<div class="actions">${op('취소', 'main-no')}${op(back ? '다시 메인으로 삼기' : '메인으로 삼기', 'main-yes', k, 'primary')}</div>`);
  }
  async function mainSet(k) {
    if (!labels.includes(k)) return;
    try {
      const out = await api('main', { role: k });
      if (!out) return;
      state.main = out.main || k;
      if (modal.open) modal.close();
      toast(out.message || officeJosa(names[k], '을', '를') + ' 메인 비서로 삼았습니다.');
      picked = null;
      await load();
    } catch (e) {
      error(e.message);
    }
  }
  const go = (to, hash) => {
    history.replaceState(null, '', location.pathname + hash);
    switchBoard(to);
  };
  async function click(btn) {
    const { value, id } = btn.dataset;
    if (value === 'pick' || value === 'thing' || value === 'close') {
      picked = value === 'close' || picked === id ? null : id;
      // 선반을 열면 주소와 메뉴도 ‘결과물’이 되고, 닫으면 ‘작업실’로 돌아온다
      const spot = picked === 'done' ? '#results' : '#office';
      if (location.hash !== spot) {
        history.replaceState(null, '', location.pathname + spot);
        render();
        // 결과물 화면은 지식 창고에 무엇을 넘겼는지 읽은 뒤 한 번 더 그린다
        if (picked === 'done' && typeof results !== 'undefined') {
          results.show('shelf');
          await results.load().catch(() => false);
          render();
        }
        return;
      }
    }
    else if (value === 'jobs') return go('jobs', '#jobs');
    else if (value === 'store') {
      // 지식 창고 칸에서: 결과물 화면의 지식 창고 쪽을 연다
      results.show('store');
      picked = 'done';
      history.replaceState(null, '', location.pathname + '#results');
      render();
      await results.load().catch(() => false);
      return render();
    }
    else if (value === 'rest' || value === 'wake') return power(id, value === 'wake');
    else if (value === 'main') return mainAsk(id);
    else if (value === 'main-no') return void modal.close();
    else if (value === 'main-yes') return mainSet(id);
    else if (value === 'talk') return talkForm(id);
    else if (value === 'connect') return void (location.hash = '#connect-' + id);
    else if (value === 'skill') return void (location.hash = '#operations-skills');
    else if (value === 'setup') return void (location.hash = '#operations-' + id);
    else if (value === 'call') {
      const roles = officeCall(view());
      if (!roles.length) return;
      return void (location.hash = '#connect-' + ((typeof automationCenter !== 'undefined' && automationCenter.call?.(roles)) || roles[0]));
    }
    else if (value === 'room') {
      go('debate', '#debate');
      // 번호를 알면 그 의논을 바로 연다
      if (id && typeof openDebateFromBoard === 'function') await openDebateFromBoard(Number(id));
      return;
    }
    else if (value === 'open') {
      pick = Number(id);
      mobileDetail = true;
      return go('jobs', '#jobs');
    } else if (value === 'job') {
      go('jobs', '#jobs');
      showJobForm();
      // 고른 비서만 미리 표시한다. 다른 비서는 사용자가 더 고를 수 있다.
      if (id) for (const el of document.querySelectorAll('#new [name="roles"]')) el.checked = el.value === id;
      return;
    }
    render();
  }
  function reset() {
    clearTimeout(timer);
    rooms = [];
    said = [];
    picked = null;
    turn++;
  }
  // rooms: 읽어 둔 의논 목록. 결과물 선반이 끝난 의논을 놓을 때 쓴다(ui/results.js). 서버에 따로 묻지 않는다.
  return { page, enter, refresh, click, submit, reset, rows, rooms: () => rooms, side, flow, said: () => said, picked: () => picked, talks: () => officeChat({ messages: said }, 1) };
})();
