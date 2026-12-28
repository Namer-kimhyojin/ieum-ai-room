// 원탁: 비서들이 한 탁자에 둘러앉아 일하고 의논하는 모습을 실제 기록으로 그린다.
// 자리 — table: 탁자에 앉음 · rest: 꺼 두어 쉬는 중 · door: 아직 연결하지 않음
// 모습 — talk: 말할 차례 · work: 맡은 일 하는 중 · listen: 의논 듣는 중 · idle: 기다림 · lost: 연결 끊김 · rest · out
// 예) 듀엣이 의논 ‘봄 행사 날짜’에서 말할 차례 → { k: 'duet', place: 'table', mood: 'talk', say: '말할 차례 · 봄 행사 날짜' }
function officeView(board, rooms, probe) {
  const off = board?.role_off || [];
  const jobs = (board?.jobs || []).filter((j) => !j.final);
  const open = (rooms || []).filter((d) => d.status === 'open');
  const closing = (rooms || []).filter((d) => d.status === 'report');
  return labels.map((k) => {
    const a = (board?.agents || []).find((x) => x.role === k) || { role: k };
    const mine = jobs.filter((j) => {
      const keys = Object.keys(j.results || {});
      // 피클은 모두 낸 일을 정리해 보고한다
      if (k === 'pickle') return keys.length > 0 && keys.every((r) => j.results[r]);
      if (!keys.includes(k) || j.results[k]) return false;
      return j.flow ? j.flow.active === k : true;
    });
    const turn = open.find((d) => d.participants.includes(k) && (d.parallel ? (d.pending || []).includes(k) : d.turn === k));
    const heard = open.find((d) => d.participants.includes(k));
    const wrap = k === 'pickle' ? closing[0] : null;
    const row = (place, mood, say) => ({ k, place, mood, say, jobs: mine.length, job: mine[0]?.id ?? null, room: (turn || heard || wrap)?.id ?? null });
    if (off.includes(k)) return row('rest', 'rest', '쉬는 중');
    if (probe.lost(a)) return row('table', 'lost', '연결이 끊겼어요');
    if (!probe.linked(a)) return row('door', 'out', turn || mine.length ? '불렀지만 아직 안 왔어요' : '아직 안 왔어요');
    if (turn) return row('table', 'talk', '말할 차례 · ' + turn.title);
    if (mine.length) return row('table', 'work', mine[0].title + (k === 'pickle' ? ' 보고 정리 중' : ' 하는 중'));
    if (wrap) return row('table', 'work', wrap.title + ' 의논 정리 중');
    if (heard) return row('table', 'listen', '의견 듣는 중 · ' + heard.title);
    return row('table', 'idle', '기다리는 중');
  });
}
// 함께 의논하기: 진행자 없이 모두 같은 자격으로 한꺼번에 말하고(parallel), 합의한 것과 남은 차이를 찾는다(consensus).
// 피클은 말하는 차례 없이 기록과 보고를 맡는다. 예) roles ['dots','duet'], rounds 2 → participants ['pickle','duet','dots']
function officeTalk({ title, goal, roles, rounds }) {
  const crew = labels.filter((k) => k !== 'pickle' && (roles || []).includes(k));
  if (!crew.length) throw Error('함께 의논할 비서를 한 명 이상 고르세요.');
  const topic = String(title || '').trim();
  return { action: 'create', title: topic, goal: String(goal || '').trim() || topic, participants: ['pickle', ...crew], roles: {}, options: [],
    mode: 'consensus', rounds: [1, 2, 3].includes(rounds) ? rounds : 2, moderated: false, parallel: true, consent: true };
}
const office = (() => {
  let rooms = [], picked = null, turn = 0, timer = null;
  const col = { pickle: ['#43b092', '#2c8f75'], duet: ['#ee8c66', '#c9633c'], muse: ['#b583e2', '#8f55c2'], dots: ['#66a1ea', '#3f7fcf'], gemini: ['#edc64f', '#b98f14'], grok: ['#66758a', '#475366'] };
  const eyes = (y, c = '#1a2436', d = 10) => `<g class="of-lid" fill="${c}"><ellipse cx="${-d}" cy="${y}" rx="3.4" ry="4.4"/><ellipse cx="${d}" cy="${y}" rx="3.4" ry="4.4"/></g>` +
    `<path class="of-shut" d="M${-d - 5} ${y}q5 4 10 0M${d - 5} ${y}q5 4 10 0" fill="none" stroke="${c}" stroke-width="2.4" stroke-linecap="round"/>` +
    `<path class="of-mouth" d="M-5 ${y + 9}q5 5 10 0z" fill="${c}"/>`;
  const shape = {
    pickle: ([a, b]) => `<rect x="-24" y="-94" width="48" height="82" rx="24" fill="${a}"/><g fill="${b}"><circle cx="-13" cy="-76" r="2.6"/><circle cx="12" cy="-82" r="2.6"/><circle cx="15" cy="-34" r="2.6"/><circle cx="-14" cy="-28" r="2.6"/><circle cx="1" cy="-24" r="2.2"/></g>${eyes(-60)}`,
    duet: ([a, b]) => `<g fill="${b}">${[[-21, 14], [-9, 24], [3, 18], [15, 28]].map(([x, h]) => `<rect class="of-bar" x="${x}" y="${-66 - h}" width="8" height="${h + 8}" rx="4"/>`).join('')}</g><rect x="-28" y="-68" width="56" height="56" rx="20" fill="${a}"/>${eyes(-44)}`,
    muse: ([a, b]) => `<path d="M0-74c-8-14-26-16-26-3s18 11 26 3c8 8 26 10 26-3S8-88 0-74Z" fill="none" stroke="${b}" stroke-width="7" stroke-linejoin="round"/><ellipse cx="0" cy="-41" rx="28" ry="30" fill="${a}"/>${eyes(-46)}`,
    dots: ([a, b]) => `<g fill="${b}"><circle cx="-20" cy="-74" r="14"/><circle cx="20" cy="-74" r="14"/></g><circle cx="0" cy="-42" r="30" fill="${a}"/>${eyes(-46)}`,
    gemini: ([a]) => `<path d="M0-92Q8-60 37-50 8-40 0-15-8-40-37-50-8-60 0-92Z" fill="${a}" stroke="${a}" stroke-width="15" stroke-linejoin="round"/>${eyes(-53, '#1a2436', 9)}`,
    grok: ([a, b]) => `<path d="M-24-86h12l6-10 9 18 6-8h15" fill="none" stroke="${b}" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round"/><rect x="-30" y="-76" width="60" height="62" rx="15" fill="${a}"/><rect x="-22" y="-66" width="44" height="34" rx="9" fill="#26303f"/>${eyes(-53, '#fff')}`,
  };
  // 캐릭터 그림. 팔·눈·입은 모습(of-work, of-talk …)에 따라 CSS가 움직인다.
  const figure = (k) => {
    const c = col[k];
    return `<svg class="of-fig" viewBox="-48 -116 96 120" aria-hidden="true" focusable="false"><g class="of-body">` +
      `<g stroke="${c[1]}" stroke-width="7" stroke-linecap="round" fill="none"><path class="of-arm of-l" d="M-27-40l-7 14"/><path class="of-arm of-r" d="M27-40l7 14"/></g>${shape[k](c)}</g>` +
      `<g class="of-zz" fill="#637083" font-size="17" font-weight="700"><text x="26" y="-84">z</text><text x="34" y="-96">z</text></g>` +
      `<g class="of-mark"><circle cx="32" cy="-98" r="13" fill="#c8372d"/><text x="32" y="-92" text-anchor="middle" font-size="17" font-weight="800" fill="#fff">!</text></g></svg>`;
  };
  const stamps = (o) => Object.entries(o || {}).some(([k, v]) => /^last_/.test(k) && v);
  // 운영 화면 자료를 아직 읽지 않았을 때도 그릴 수 있게, 판정이 안 되면 아니라고 본다
  const safe = (f) => { try { return !!f(); } catch { return false; } };
  const probe = {
    linked: (a) => safe(() => automationCenter.linked(a)) || stamps(a.monitor) || stamps(a.production) || stamps(a.activity),
    lost: (a) => safe(() => automationCenter.ended(a)),
  };
  const view = () => officeView(state, rooms, probe);
  const op = (label, value, id = '', cls = 'light') => `<button type="button" class="${cls}" data-action="office-op" data-value="${value}"${id === '' ? '' : ` data-id="${id}"`}>${label}</button>`;
  const seat = (r, n = 0, i = 0) => `<button type="button" class="of-seat of-${r.mood}${r.place === 'table' ? ` of-n${n} of-i${i}` : ''}" data-action="office-op" data-value="pick" data-id="${r.k}"` +
    ` aria-label="${names[r.k]}, ${h(r.say)}" aria-pressed="${picked === r.k}">${figure(r.k)}<b>${names[r.k]}${r.k === 'pickle' ? '<small>기록</small>' : ''}</b><span class="of-say">${h(r.say)}</span></button>`;
  const side = (cls, title, rows, empty) => `<section class="${cls}" aria-label="${title}"><h2>${title}</h2>${rows.length ? `<div class="of-row">${rows.map((r) => seat(r)).join('')}</div>` : `<p class="of-none">${empty}</p>`}</section>`;
  function card(r) {
    const k = r.k, acts = [];
    if (r.mood === 'out') acts.push(op('연결하기', 'connect', k, 'primary'));
    if (r.mood === 'lost') acts.push(op('다시 잇기', 'connect', k, 'primary'));
    if (r.mood === 'rest') acts.push(op('깨우기', 'wake', k, 'primary'));
    if (r.place === 'table' && k !== 'pickle') acts.push(op('일 맡기기', 'job', k, r.mood === 'lost' ? 'light' : 'primary'), op('불러서 의논하기', 'talk', k));
    if (r.room) acts.push(op('의논 보기', 'room'));
    if (r.job) acts.push(op('맡은 일 보기', 'open', r.job));
    if (r.mood !== 'rest' && state.role_switchable?.includes(k)) acts.push(op('쉬게 하기', 'rest', k));
    return `<aside class="of-card" aria-label="${names[k]}"><div class="of-card-head">${avatar(k)}<div><h2>${names[k]}</h2><p>${h(r.say)}</p>${r.jobs ? '<p>맡은 일 ' + r.jobs + '건</p>' : ''}</div>` +
      `<button type="button" class="icon" data-action="office-op" data-value="close" aria-label="닫기">${icon('close')}</button></div>` +
      (k === 'pickle' ? '<p class="of-tip">피클은 기록과 보고를 맡아 늘 자리를 지킵니다</p>' : '') +
      `<div class="of-acts">${acts.join('')}</div></aside>`;
  }
  // 탁자 위: 지금 의논하는 주제와 하고 있는 일
  function top() {
    const live = rooms.filter((d) => d.status === 'open' || d.status === 'report');
    const jobs = (state.jobs || []).filter((j) => !j.final);
    const line = (kind, title, who, value, id) => `<li><span class="of-kind">${kind}</span><b>${h(title)}</b><span class="of-who">${who.map((k) => avatar(k)).join('')}</span>${op('열기', value, id, 'flat')}</li>`;
    return `<section class="of-top" aria-label="탁자 위"><h2>탁자 위</h2>` +
      (live.length || jobs.length
        ? `<ul>${live.slice(0, 4).map((d) => line(d.status === 'report' ? '정리' : '의논', d.title, d.participants, 'room', '')).join('')}` +
          `${jobs.slice(0, 4).map((j) => line('일', j.title, Object.keys(j.results || {}), 'open', j.id)).join('')}</ul>` +
          (live.length + jobs.length > 8 ? '<p class="of-none">더 있는 것은 업무함과 AI 토론방에서 봅니다</p>' : '')
        : '<p class="of-none">지금은 비어 있습니다. 일을 맡기거나 함께 의논해 보세요</p>') + '</section>';
  }
  function page() {
    if (!state?.agents) return '';
    const rows = view(), at = rows.filter((r) => r.place === 'table'), sel = rows.find((r) => r.k === picked);
    const count = (m) => at.filter((r) => r.mood === m).length;
    const live = rooms.filter((d) => d.status === 'open').length;
    const note = `둘러앉은 비서 ${at.length}명 · 일하는 중 ${count('work')}명 · 의논 ${live}건` + (count('lost') ? ` · 도움 필요 ${count('lost')}명` : '');
    return `<div class="of-page" id="office">` +
      pageHead('원탁', note, op('함께 의논하기', 'talk', '', 'primary') + op('일 맡기기', 'job', '', 'light')) +
      `<div class="of-wrap"><div class="of-stage${live ? ' of-live' : ''}" role="group" aria-label="원탁에 둘러앉은 비서">` +
      `<div class="of-table"><b>${live ? '의논 ' + live + '건' : at.length ? '원탁' : '빈 자리'}</b><span>${live ? '서로 의견을 주고받는 중' : at.length ? '모두 같은 자격으로 앉습니다' : '비서를 연결하면 여기 앉습니다'}</span></div>` +
      at.map((r, i) => seat(r, at.length, i)).join('') + `</div>` +
      `<div class="of-side">${sel ? card(sel) : ''}${top()}` +
      side('of-rest', '쉬는 자리', rows.filter((r) => r.place === 'rest'), '쉬는 비서가 없습니다') +
      side('of-door', '문 밖', rows.filter((r) => r.place === 'door'), '모두 들어와 있습니다') + `</div></div></div>`;
  }
  const here = () => mode === 'office' && isOwner() && !DEMO;
  async function refresh(quiet = false) {
    if (!here()) return;
    const n = ++turn;
    try {
      const [board, list] = await Promise.all([quiet ? api('state') : null, api('debate', { action: 'list' })]);
      if (n !== turn || !here()) return;
      const before = JSON.stringify([view(), rooms.length]);
      if (board?.role === 'owner') state = board;
      if (list?.rooms) rooms = list.rooms;
      // 창을 열어 둔 동안이나 달라진 것이 없을 때는 다시 그리지 않는다
      if (!(quiet && (modal.open || before === JSON.stringify([view(), rooms.length])))) render();
    } catch (e) {
      if (!quiet) toast('원탁을 새로 읽지 못했습니다. ' + e.message);
    }
  }
  function watch() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!here()) return;
      if (!document.hidden) await refresh(true);
      watch();
    }, 20000);
  }
  async function enter() {
    watch();
    await refresh();
  }
  function talkForm(only) {
    const rows = view(), off = state.role_off || [];
    const seated = rows.filter((r) => r.place === 'table' && r.k !== 'pickle').map((r) => r.k);
    // 자리에 있는 비서 모두와, 불러서 의논하려고 고른 비서
    const on = only ? [...seated, only] : seated;
    dialog('함께 의논하기', `<form id="office-talk">
      <p class="of-how">진행자 없이 모두 같은 자격으로 말합니다. 먼저 저마다 의견을 내고, 서로의 의견을 보고 고친 뒤, 뜻이 모인 것과 남은 차이를 피클이 정리해 알려 드립니다.</p>
      <label>무엇을 의논할까요<input type="text" name="title" required maxlength="120" placeholder="예: 봄 행사를 평일 저녁에 할까, 토요일 오후에 할까"></label>
      <label>비서가 알아야 할 내용 <small>안 적어도 됩니다</small><textarea name="goal" rows="3" maxlength="2000" placeholder="예: 직장인과 학생이 많이 오게 하고 싶습니다"></textarea></label>
      <fieldset><legend>둘러앉을 비서</legend>${workers.map((k) => `<label class="choice"><input type="checkbox" name="roles" value="${k}"${on.includes(k) && !off.includes(k) ? ' checked' : ''}${off.includes(k) ? ' disabled' : ''}>${avatar(k)}<b>${names[k]}</b>` +
        `<small>${off.includes(k) ? '쉬는 중' : seated.includes(k) ? '자리에 있음' : '아직 안 옴'}</small></label>`).join('')}</fieldset>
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
  const go = (to, hash) => {
    history.replaceState(null, '', location.pathname + hash);
    switchBoard(to);
  };
  async function click(btn) {
    const { value, id } = btn.dataset;
    if (value === 'pick') picked = picked === id ? null : id;
    else if (value === 'close') picked = null;
    else if (value === 'rest' || value === 'wake') return power(id, value === 'wake');
    else if (value === 'talk') return talkForm(id);
    else if (value === 'connect') return void (location.hash = '#connect-' + id);
    else if (value === 'room') return go('debate', '#debate');
    else if (value === 'open') {
      pick = Number(id);
      mobileDetail = true;
      return go('jobs', '');
    } else if (value === 'job') {
      go('jobs', '');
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
    picked = null;
    turn++;
  }
  return { page, enter, refresh, click, submit, reset };
})();
