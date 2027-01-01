// 3D 현황판: 작업실 전체를 화면 가득 3D로 보인다. 비서가 일하고 걸어 다니고 의논하는 모습을 한눈에 보고, 눌러서 그 자리에서 다룬다.
// 보이는 상태는 모두 작업실(ui/office.js)이 읽어 둔 기록이다. 서버에 따로 묻지 않아 저장소 읽기가 늘지 않는다.
// 자리: x는 오른쪽, z는 앞쪽, y는 위. 마루는 x -9.5~11.5, z -8~8이고 문 밖 마당은 그 왼쪽이다.
const stageDesks = [[-6.8, -2.1], [-3.3, -2.1], [0.2, -2.1], [-6.8, 2.5], [-3.3, 2.5], [0.2, 2.5]];
const stageTable = [6.8, 0.2];
// 지나갈 수 없는 곳 [왼쪽, 오른쪽, 뒤, 앞]: 책상 · 모임 탁자 · 벽 쪽 가구 · 왼쪽 울타리(문 자리만 열려 있다)
const stageBlocks = [...stageDesks.map(([x, z]) => [x - 1.2, x + 1.2, z - 0.5, z + 0.5]), [stageTable[0] - 1.3, stageTable[0] + 1.3, stageTable[1] - 1.3, stageTable[1] + 1.3],
  [-9.6, 11.6, -8.4, -6.9], [-9.9, -9.1, -8, 3.4], [-9.9, -9.1, 5.8, 8]];
// 비서마다 서는 곳. face는 보는 쪽(0이면 앞). 예) 작업대의 듀엣 → { x: -3.3, z: -3.2, face: 0 }
function stagePlaces(rows) {
  const out = {}, same = {};
  for (const r of rows) (same[r.place] ||= []).push(r.k);
  for (const r of rows) {
    const i = same[r.place].indexOf(r.k), n = same[r.place].length, seat = stageDesks[labels.indexOf(r.k)];
    if (r.place === 'meet') {
      // 탁자 뒤쪽으로 둘러앉아 모두 앞을 본다(보는 사람 쪽은 비워 얼굴이 가리지 않게)
      const a = Math.PI + (i - (n - 1) / 2) * Math.min(1.05, 3.9 / Math.max(1, n - 1)), x = stageTable[0] + Math.sin(a) * 2.2, z = stageTable[1] + Math.cos(a) * 2.2;
      out[r.k] = { x, z, face: a + Math.PI };
    } else if (r.place === 'rest') out[r.k] = { x: 4.2 + (i % 3) * 2.3, z: i < 3 ? 5.4 : 7, face: 0.1 * (1 - i % 3) };
    else if (r.place === 'door') out[r.k] = { x: -11.2 - (i % 2) * 2, z: 2.3 + i * 0.95, face: 0.4 };
    else out[r.k] = { x: seat[0], z: seat[1] - 1.15, face: 0 };
  }
  return out;
}
// 걸어가는 길: 가구를 돌아가는 꺾임점들. 바닥을 0.4칸으로 나눠 가까운 길을 찾고, 곧게 갈 수 있는 데는 펴 준다
const stageHit = (x, z, pad = 0.12) => stageBlocks.some(([a, b, c, d]) => x > a - pad && x < b + pad && z > c - pad && z < d + pad);
const stageClear = (a, b) => {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / 0.08));
  for (let i = 1; i < n; i++) if (stageHit(a.x + (b.x - a.x) * i / n, a.z + (b.z - a.z) * i / n, 0.04)) return false;
  return true;
};
function stageRoute(from, to) {
  if (stageClear(from, to)) return [to];
  const s = 0.4, x0 = -14, z0 = -7.6, w = 66, d = 42, id = (p) => Math.round((p.x - x0) / s) + Math.round((p.z - z0) / s) * w, at = (i) => ({ x: x0 + (i % w) * s, z: z0 + Math.floor(i / w) * s });
  const start = id(from), goal = id(to), prev = new Int32Array(w * d).fill(-1), line = [start];
  prev[start] = start;
  for (let n = 0; n < line.length && prev[goal] < 0; n++) {
    const c = line[n], x = c % w;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const i = c + dx + dz * w;
      if (x + dx < 0 || x + dx >= w || i < 0 || i >= w * d || prev[i] >= 0) continue;
      const p = at(i);
      if (i !== goal && stageHit(p.x, p.z) || !stageClear(at(c), p)) continue;
      prev[i] = c; line.push(i);
    }
  }
  if (prev[goal] < 0) return [to];
  const way = [to];
  for (let i = goal; i !== start; i = prev[i]) if (i !== goal) way.unshift(at(i));
  const out = []; let here = from;
  for (let i = 0; i < way.length;) {
    let j = way.length - 1;
    while (j > i && !stageClear(here, way[j])) j--;
    out.push(way[j]); here = way[j]; i = j + 1;
  }
  return out;
}
// 맨 위 요약. 0인 것은 적지 않는다. 예) 일하는 중 2명 · 의논 1건 · 확인 필요 1건
function stageSum(rows, flow, rooms) {
  const n = (m) => rows.filter((r) => r.mood === m).length, talk = (rooms || []).filter((d) => d.status === 'open').length;
  const out = [[n('work'), '일하는 중', '명', 'on'], [talk, '의논', '건', 'on'], [flow.check.length, '확인 필요', '건', 'due'], [n('lost'), '연결 끊김', '명', 'bad'], [n('rest'), '쉬는 중', '명', '']]
    .filter(([c]) => c).map(([c, name, unit, tone]) => ({ text: `${name} ${c}${unit}`, tone }));
  return out.length ? out : [{ text: '하는 일이 없습니다', tone: '' }];
}
// 방금 있었던 일. acts는 officeReact가 낸 반응. 예) { duet: 'done' } → ‘듀엣이 ‘안내문’을 마쳤습니다’
function stageNews(was, now, acts) {
  const old = new Map((was || []).map((r) => [r.k, r]));
  const ends = (s, some, none) => s + ((s.replace(/[’”)\]]+$/, '').charCodeAt(s.replace(/[’”)\]]+$/, '').length - 1) - 0xac00) % 28 > 0 ? some : none);
  return now.flatMap((r) => {
    const b = old.get(r.k), who = ends(names[r.k], '이', '가'), it = (x) => (x ? ends('‘' + x + '’', '을', '를') : '맡은 일을');
    if (!b) return [];
    if (r.mood === 'lost' && b.mood !== 'lost') return [names[r.k] + '의 연결이 끊겼습니다'];
    if (r.mood === 'rest' && b.mood !== 'rest') return [who + ' 쉬러 갔습니다'];
    const text = { hi: who + ' 들어왔습니다', stretch: who + ' 일어났습니다', done: who + ' ' + it(b.note) + ' 마쳤습니다', new: who + ' ' + (r.note ? it(r.note) : '새 일을') + ' 받았습니다', speak: who + ' 의견을 냈습니다' }[acts[r.k]];
    return text ? [text] : [];
  });
}
// 3D 위에 얹는 글과 단추. 비서와 일은 작업실과 같은 단추(office-op)라 누르면 같은 카드가 옆에 열린다
function stageHud({ rows, flow, rooms, side, picked, news, pause, flat, away, full, stopped }) {
  const op = (label, value, cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="stage-op" data-value="${value}"${more}>${label}</button>`;
  const office = (label, value, id, cls, more = '') => `<button type="button" class="${cls}" data-action="office-op" data-value="${value}"${id ? ` data-id="${id}"` : ''}${more}>${label}</button>`;
  const out = officeCall(rows), cols = { got: '받음', doing: '진행 중', check: '확인 필요' };
  const items = Object.entries(cols).flatMap(([key, name]) => flow[key].map((it) => ({ ...it, key, name })));
  return {
    head: `<div class="st-title"><h2>3D 현황판</h2><p class="st-sum">${stageSum(rows, flow, rooms).map((x) => `<span class="st-${x.tone || 'off'}">${x.text}</span>`).join('')}</p></div>` +
      `<div class="st-tools">${out.length ? office(out.length > 1 ? '모두 부르기 ' + out.length : names[out[0]] + ' 부르기', 'call', '', 'light') : ''}${office('함께 의논하기', 'talk', '', 'light')}${pause || ''}` +
      op(full ? '원래 크기' : '화면 가득', 'full', 'light st-full') + op(icon('close'), 'close', 'icon', ' aria-label="현황판 닫기"') + `</div>`,
    crew: `<h3>비서</h3><ul>${rows.map((r) => `<li class="st-${r.mood}">` +
      office(`${avatar(r.k)}<span><b>${names[r.k]}${r.main ? '<small class="of-main">메인</small>' : ''}</b><small>${h(r.due ? r.tag + ' · ' + r.due : r.tag)}${r.note && r.mood !== 'lost' ? ' · ' + h(r.note) : ''}</small></span>`, 'pick', r.k, 'st-row', ` aria-pressed="${picked === r.k}"`) + `</li>`).join('')}</ul>` +
      `<h3>일감 <small>${items.length}</small></h3>` + (items.length ? `<ul>${items.slice(0, 5).map((it) => `<li>` +
        office(`<span><b>${h(it.title)}</b><small>${it.name} · ${h(it.note)}</small></span>`, 'thing', it.id, 'st-row st-' + it.key, ` aria-pressed="${picked === it.id}"`) + `</li>`).join('')}</ul>${items.length > 5 ? `<p class="st-more">외 ${items.length - 5}건</p>` : ''}`
        : '<p class="st-more">맡기면 여기에 놓입니다</p>') +
      (news.length ? `<h3>방금 있었던 일</h3><ol class="st-news">${news.map((n) => `<li><time>${n.at}</time>${h(n.text)}</li>`).join('')}</ol>` : ''),
    side: side || '',
    note: (stopped ? `<p><b>일시정지 중 · ${stopped}</b><button type="button" class="light" data-pause="resume">지금 다시 시작</button></p>` : '') +
      (flat ? '<p>이 기기에서는 3D를 그릴 수 없어 목록으로 보입니다. 확인하고 다루는 것은 그대로 됩니다.</p>' : '') +
      (away ? '<p>10분 동안 만지지 않아 새 소식 읽기를 쉽니다. 화면을 만지면 바로 이어집니다.</p>' : ''),
  };
}
const board3d = (() => {
  let box = null, brush = null, canvas = null, pane = {}, drawn = {}, tags = new Map(), signs = [], actors = new Map(), rows = [], heard = [], news = [], beat = null, frame = null, last = 0, next = 0, lap = {}, turn = 0, wide = true, dirty = true;
  let cam = null, want = null, held = null, fingers = new Map(), hot = null, seen = 0, flow = null, count = { books: 0, done: 0 }, opener = null, chosen = null, follow = false;
  const ink = { pickle: ['#43b092', '#2c8f75'], duet: ['#ee8c66', '#c9633c'], muse: ['#b583e2', '#8f55c2'], dots: ['#66a1ea', '#3f7fcf'], gemini: ['#edc64f', '#c99c1c'], grok: ['#66758a', '#475366'] };
  const home = { yaw: -0.24, pitch: 0.68, x: 0, y: 0.4, z: 0.4, near: 1 };
  const calm = () => typeof matchMedia !== 'function' || matchMedia('(prefers-reduced-motion: reduce)').matches;
  const still = () => calm() || !!(typeof pauseState === 'function' && pauseState());
  const isOpen = () => !!box;
  // 보는 곳과 거리
  const mix = (a, b, t) => { const [p, q] = [sceneColor(a), sceneColor(b)]; return p.map((v, i) => v + (q[i] - v) * t); };
  const free = () => { const w = canvas.clientWidth || 1, c = canvas.clientHeight || 1; return wide ? { w, h: c, l: 288, r: pane.side.textContent ? 344 : 16, t: 76, b: 76 } : { w, h: c, l: 0, r: 0, t: 132, b: Math.round(c * 0.4) }; };
  function lens(c) {
    const f = free(), fw = f.w - f.l - f.r, fh = f.h - f.t - f.b, fov = 0.5, dir = [Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), Math.cos(c.yaw) * Math.cos(c.pitch)];
    // 처음 거리는 방이 남은 자리에 꼭 맞게. 좁은 화면에서는 작업대 쪽만 담고 나머지는 밀어서 본다
    const span = wide ? 13.9 : 7.4, tall = wide ? 8.6 : 6.6, k = Math.tan(fov / 2);
    const far = Math.max(span / (k * fw / f.h), tall / (k * fh / f.h)) * c.near;
    const eye = [c.x + dir[0] * far, c.y + dir[1] * far, c.z + dir[2] * far];
    return { eye, vp: m3.mul(m3.lens(fov, f.w / f.h, 1, 140, (f.l - f.r) / f.w, (f.b - f.t) / f.h), m3.look(eye, [c.x, c.y, c.z])) };
  }
  const begin = () => ({ ...home, ...(wide ? { x: -1.1 } : { x: -3.3, z: -0.4 }) });
  // ── 비서의 움직임 ──
  const spotOf = (to, k) => {
    const d = (labels.indexOf(k) - 2.5) * 0.28;
    return to === 'know' ? { x: 3.4 + d, z: -5.9, face: Math.PI } : to === 'done' ? { x: 8 + d, z: -5.9, face: Math.PI } : { x: -4.4 + d * 4, z: -5.9, face: Math.PI };
  };
  function walk(a, to, then) {
    a.then = then || null; a.goal = to;
    if (still()) { Object.assign(a, { x: to.x, z: to.z, face: to.face, path: [] }); a.then?.(); a.then = null; return; }
    a.path = [...stageRoute({ x: a.x, z: a.z }, to)];
  }
  const does = (a, name, ms) => { a.act = name; a.until = performance.now() + ms; };
  const back = (a) => { a.trip = null; walk(a, a.seat, () => { a.hold = null; }); };
  function visit(a, trip) {
    a.trip = trip; a.hold = trip.carry || null;
    walk(a, spotOf(trip.to, a.k), () => {
      does(a, 'reach', 1500); a.hold = null;
      a.wait = performance.now() + 1700;
      a.take = trip.get || null;
    });
  }
  function move(a, dt, t) {
    if (a.path.length) {
      const p = a.path[0], dx = p.x - a.x, dz = p.z - a.z, d = Math.hypot(dx, dz), step = dt * 2.7;
      if (d <= step) { a.x = p.x; a.z = p.z; a.path.shift(); if (!a.path.length) { const f = a.then; a.then = null; f?.(); } }
      else { a.x += dx / d * step; a.z += dz / d * step; }
      if (d > 0.01) a.turn = Math.atan2(dx, dz);
      a.stride += dt * 11;
    } else a.turn = a.goal?.face ?? a.seat.face;
    let e = (a.turn - a.face) % (2 * Math.PI); if (e > Math.PI) e -= 2 * Math.PI; if (e < -Math.PI) e += 2 * Math.PI;
    a.face += e * Math.min(1, dt * 9);
    if (a.wait && t > a.wait) { a.wait = 0; a.hold = a.take; a.take = null; back(a); }
    if (a.act && t > a.until) a.act = null;
  }
  // 1.6초마다 한 비서씩 다녀온다. 작업실 그림과 같은 차례(officeTrip)를 쓴다
  function wander(t) {
    if (still() || t < next || !rows.length) return;
    next = t + 1600;
    const r = rows[turn++ % rows.length], a = actors.get(r.k), bench = rows.filter((x) => x.place === 'bench').length;
    if (!a || a.path.length || a.trip || office.picked() === r.k) return;
    if ([...actors.values()].filter((x) => x.trip).length < Math.max(1, Math.floor(bench / 2))) {
      const trip = officeTrip(r, { board: flow.got.length + flow.doing.length + flow.check.length, books: count.books, done: count.done }, (lap[r.k] = (lap[r.k] || 0) + 1));
      if (trip) return visit(a, trip);
    }
    const act = officeAct(r.mood, Math.floor(Math.random() * 12));
    if (act) does(a, act, 1500);
  }
  // ── 기록 맞추기: 0.4초마다 작업실이 읽어 둔 것과 견준다(서버에 묻지 않는다) ──
  function sync() {
    if (!box) return;
    if (mode !== 'office' || office.picked() === 'done' || !isOwner()) return close(false);
    const now = office.rows(), said = office.said(), first = !actors.size, seats = stagePlaces(now);
    flow = office.flow();
    count = { books: (typeof knowledge !== 'undefined' && knowledge.summary?.()?.count) || 0, done: typeof results !== 'undefined' ? results.count() : flow.done.length };
    const acts = first ? {} : officeReact(rows, now, heard, said);
    for (const text of stageNews(rows, now, acts)) news = [{ at: new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }), text }, ...news].slice(0, 4);
    for (const r of now) {
      const seat = seats[r.k]; let a = actors.get(r.k);
      if (!a) actors.set(r.k, a = { k: r.k, x: seat.x, z: seat.z, face: seat.face, turn: seat.face, seat, goal: seat, path: [], then: null, trip: null, hold: null, take: null, wait: 0, act: null, until: 0, stride: 0, seed: labels.indexOf(r.k) * 1.7 });
      const moved = Math.hypot(a.seat.x - seat.x, a.seat.z - seat.z) > 0.05;
      a.seat = seat; a.row = r;
      if (moved) { a.wait = 0; a.take = null; back(a); }
      const act = acts[r.k];
      // 일을 마치면 상자를 선반에 가져다 놓고, 새 일을 받으면 일감 판에서 집어 온다
      // 멈춘 그림(일시정지·움직임 줄이기)에서는 제자리에 둔다
      if (!act || still()) continue;
      if (act === 'done' && r.place === 'bench') visit(a, { to: 'done', carry: 'box' });
      else if (act === 'new' && r.place === 'bench') visit(a, { to: 'board', get: 'paper' });
      else does(a, act, 2600);
    }
    rows = now; heard = said; dirty = true;
    const away = typeof ownerAway === 'function' && ownerAway();
    const held = typeof pauseState === 'function' && pauseState();
    const ui = stageHud({ stopped: held ? pauseResumeText(held) : '', rows, flow, rooms: office.rooms(), side: office.side(), picked: office.picked(), news, pause: typeof pauseButton === 'function' ? pauseButton() : '', flat: !brush, away, full: !!document.fullscreenElement });
    for (const [key, html] of Object.entries(ui)) if (drawn[key] !== html) {
      const on = pane[key].contains(document.activeElement) ? document.activeElement.dataset : null, same = on && { action: on.action, value: on.value, id: on.id };
      pane[key].innerHTML = drawn[key] = html;
      // 다시 그려도 누르던 단추에 그대로 머문다
      if (same) [...pane[key].querySelectorAll('button')].find((b) => b.dataset.action === same.action && b.dataset.value === same.value && b.dataset.id === same.id)?.focus({ preventScroll: true });
    }
    box.classList.toggle('st-picked', !!ui.side);
    // 고른 비서에게 다가가고, 카드를 닫으면 처음 자리로 물러난다. 손으로 돌려 본 뒤에는 그대로 둔다
    const sel = office.picked();
    if (sel !== chosen) { if (actors.has(sel)) focus(sel); else if (follow) want = begin(); follow = actors.has(sel); chosen = sel; }
    const say = office.talks().at(-1);
    for (const r of rows) {
      const el = tags.get(r.k); if (!el) continue;
      const html = `<b>${names[r.k]}</b><small>${h(r.tag)}</small>` + (say && say.k === r.k && r.place === 'meet' ? `<span>${h([...say.text].slice(0, 44).join(''))}</span>` : '');
      if (el.last !== html) el.innerHTML = el.last = html;
      el.className = 'st-tag st-' + r.mood + (office.picked() === r.k ? ' st-on' : '');
    }
    if (!frame && brush) paint(performance.now());
  }
  // ── 그리기 ──
  const put = (name, m, x, y, z, size, round, color, o = {}) => brush.add(name, m3.mul(m, m3.at(x, y, z, o.ry, o.rx, o.rz)), size, round, color, o.glow || 0);
  function body(a, t) {
    const r = a.row, mood = r.mood, s = t / 1000 + a.seed, going = a.path.length > 0, quiet = still(), down = mood === 'rest' && !going, act = a.act;
    const fade = mood === 'out' ? 0.5 : mood === 'lost' ? 0.45 : mood === 'rest' ? 0.16 : 0, [c, d] = ink[a.k].map((v) => mix(v, '#c3c8d4', fade));
    const beatUp = quiet ? 0 : going ? Math.abs(Math.sin(a.stride)) * 0.09 : ['hop', 'hi', 'done', 'stretch'].includes(act) ? Math.abs(Math.sin(s * 7)) * 0.24 : mood === 'talk' ? Math.abs(Math.sin(s * 4.4)) * 0.05 : Math.sin(s * 1.9) * 0.018;
    const lean = going ? 0.08 : ['nodding', 'think', 'note'].includes(act) ? 0.1 + Math.sin(s * 5) * 0.08 : mood === 'lost' ? 0.14 : 0, yaw = act === 'look' ? Math.sin(s * 2.4) * 0.6 : act === 'spin' ? s * 6 : 0;
    const m = m3.at(a.x, (down ? -0.06 : 0) + beatUp, a.z, a.face + yaw, lean, going ? Math.sin(a.stride) * 0.05 : 0, 1.24);
    const swing = going ? Math.sin(a.stride) * 0.2 : 0;
    for (const side of [-1, 1]) put('ball', m, side * 0.19, 0.09 - beatUp * 0.6, 0.05 + swing * side, [0.13, 0.09, 0.18], 0.09, d);
    // 팔: 쓰기 · 흔들기 · 들기
    const type = !quiet && !going && mood === 'work' && !a.trip, wave = !quiet && (act === 'hi' || act === 'wave' || act === 'stretch'), up = act === 'reach' || a.hold;
    for (const side of [-1, 1]) {
      const raise = wave && (side > 0 || act === 'stretch') ? 2.5 + Math.sin(s * 11) * 0.25 : up ? 1.35 : type ? 1.0 + Math.sin(s * 15 + side) * 0.2 : mood === 'talk' && !quiet ? 0.7 + Math.sin(s * 5 + side * 2) * 0.5 : 0.15 - swing * side;
      put('ball', m3.mul(m, m3.at(side * 0.5, 0.78, 0.04, 0, -raise, side * 0.22)), 0, -0.19, 0, [0.085, 0.24, 0.085], 0.085, d);
    }
    let eye = [0.17, 0.84, 0.4], look = '#1a2436', glow = 0;
    if (a.k === 'pickle') {
      put('ball', m, 0, 0.82, 0, [0.42, 0.7, 0.38], 0.38, c);
      for (const [x, y, z] of [[-0.26, 1.2, 0.25], [0.2, 1.33, 0.2], [0.3, 0.48, 0.24], [-0.24, 0.4, 0.28], [0.03, 0.3, 0.33], [-0.36, 0.8, 0.14], [0.37, 0.95, 0.1]]) put('orb', m, x, y, z, [0.05, 0.05, 0.05], 0, d);
      eye = [0.15, 0.95, 0.37];
    } else if (a.k === 'duet') {
      put('ball', m, 0, 0.66, 0, [0.48, 0.48, 0.36], 0.18, c);
      for (const [i, x] of [-0.33, -0.11, 0.11, 0.33].entries()) { const y = [0.14, 0.26, 0.2, 0.3][i] * (quiet || !['work', 'talk'].includes(mood) ? 1 : 0.75 + 0.45 * Math.abs(Math.sin(s * 6 + i * 1.3))); put('ball', m, x, 1.1 + y, 0, [0.075, y + 0.06, 0.1], 0.07, d); }
      eye = [0.18, 0.76, 0.36];
    } else if (a.k === 'muse') {
      put('orb', m, 0, 0.68, 0, [0.47, 0.54, 0.4], 0, c);
      for (const side of [-1, 1]) put('orb', m, side * 0.24, 1.3, 0, [0.24, 0.15, 0.09], 0, d, { rz: side * 0.45 });
      put('orb', m, 0, 1.25, 0.03, [0.09, 0.09, 0.09], 0, mix(ink.muse[1], '#1a2436', 0.2));
      eye = [0.16, 0.8, 0.375];
    } else if (a.k === 'dots') {
      put('orb', m, 0, 0.66, 0, [0.5, 0.5, 0.43], 0, c);
      for (const side of [-1, 1]) put('orb', m, side * 0.34, 1.13, -0.03, [0.22, 0.22, 0.2], 0, d);
      eye = [0.17, 0.78, 0.4];
    } else if (a.k === 'gemini') {
      put('star', m, 0, 0.84, 0, [0.72, 0.76, 0.3], 0, c);
      eye = [0.14, 0.9, 0.285];
    } else {
      put('ball', m, 0, 0.68, 0, [0.5, 0.5, 0.37], 0.13, c);
      put('ball', m, 0, 0.8, 0.345, [0.37, 0.26, 0.05], 0.05, '#26303f');
      put('box', m, 0.2, 1.3, 0, [0.02, 0.14, 0.02], 0.02, d); put('orb', m, 0.2, 1.47, 0, [0.07, 0.07, 0.07], 0, mood === 'work' ? '#7fd8b8' : d, { glow: mood === 'work' ? 0.8 : 0 });
      eye = [0.15, 0.84, 0.395]; look = '#ffffff'; glow = 0.9;
    }
    const shut = down || (!quiet && Math.sin(s * 0.9 + a.seed * 3) > 0.985) ? 0.14 : 1;
    for (const side of [-1, 1]) put('orb', m, side * eye[0], eye[1], eye[2], [0.05, 0.072 * shut, 0.035], 0, look, { glow });
    const open = !quiet && mood === 'talk' ? 0.02 + Math.abs(Math.sin(s * 8)) * 0.04 : 0.016;
    put('orb', m, 0, eye[1] - 0.15, eye[2] + 0.005, [0.055, open, 0.03], 0, look, { glow });
    if (a.hold) put(a.hold === 'paper' ? 'box' : 'ball', m, 0, 0.72, 0.6, a.hold === 'paper' ? [0.17, 0.22, 0.02] : a.hold === 'book' ? [0.2, 0.15, 0.06] : [0.22, 0.18, 0.18], 0.03, a.hold === 'paper' ? '#ffffff' : a.hold === 'book' ? '#43b092' : '#d9a86c');
    if (mood === 'lost') { const y = 2.3 + Math.sin(s * 3) * (quiet ? 0 : 0.05); put('ball', m3.at(a.x, 0, a.z, cam.yaw), 0, y + 0.12, 0, [0.07, 0.17, 0.07], 0.07, '#d5453a', { glow: 0.5 }); put('orb', m3.at(a.x, 0, a.z), 0, y - 0.16, 0, [0.075, 0.075, 0.075], 0, '#d5453a', { glow: 0.5 }); }
    if (office.picked() === a.k || hot === a.k) put('can', m3.at(a.x, 0, a.z), 0, 0.05, 0, [0.92, 0.015, 0.92], 0, '#4a49c9', { glow: 0.5 });
  }
  function room() {
    const o = m3.at(), b = (x, y, z, size, round, color, more) => put('box', o, x, y, z, size, round, color, more), can = (x, y, z, size, color) => put('can', o, x, y, z, size, 0, color);
    put('shade', o, 1, -0.62, 0, [22, 0.01, 22], 0, '#ffffff');
    b(1, -0.3, 0, [10.6, 0.3, 8.1], 0.16, '#efe7db'); b(1, -0.5, 0, [10.7, 0.12, 8.2], 0.1, '#c9b79f');
    b(-3.3, 0.02, -0.1, [5.3, 0.03, 4.1], 0.03, '#d3d7f2'); can(stageTable[0], 0.02, stageTable[1], [3, 0.03, 3], '#c9e3d9'); b(6.5, 0.02, 6.1, [3.7, 0.03, 1.6], 0.03, '#f0d3b0');
    // 벽과 왼쪽 울타리, 문
    b(1, 1.5, -7.95, [10.6, 1.62, 0.14], 0.08, '#dde1ee');
    for (const [z, l] of [[-2.3, 5.6], [6.95, 1.1]]) b(-9.5, 0.3, z, [0.09, 0.3, l], 0.06, '#dde1ee');
    for (const z of [3.55, 5.65]) b(-9.5, 1.1, z, [0.12, 1.12, 0.12], 0.06, '#8f9bd9');
    b(-9.5, 2.2, 4.6, [0.13, 0.14, 1.2], 0.08, '#8f9bd9');
    b(-12, -0.34, 4.6, [2.3, 0.26, 3.2], 0.14, '#dfe3ea'); b(-9.9, -0.05, 4.6, [0.5, 0.05, 0.9], 0.03, '#b9c2dc');
    // 일감 판: 받음 · 진행 중 · 확인 필요. 쪽지 하나가 일 하나
    b(-4.4, 1.72, -7.72, [3.9, 1.2, 0.07], 0.05, '#ffffff'); b(-4.4, 1.72, -7.78, [4.02, 1.32, 0.07], 0.06, '#aeb7d6');
    for (const [i, [key, color]] of [['got', '#8f9bd9'], ['doing', '#4a49c9'], ['check', '#e0953a']].entries()) {
      const x = -6.95 + i * 2.55;
      b(x, 2.62, -7.62, [1.12, 0.09, 0.03], 0.03, color);
      for (const [n, it] of flow[key].slice(0, 6).entries()) b(x - 0.58 + (n % 2) * 1.16, 2.22 - Math.floor(n / 2) * 0.52, -7.6, [0.5, 0.2, 0.03], 0.03, color, { glow: office.picked() === it.id || hot === it.id ? 0.9 : 0.15 });
    }
    // 지식 창고와 결과물 선반
    for (const [x, color, inner] of [[3.4, '#a9805a', '#8b6746'], [8, '#aeb7d6', '#8f99bd']]) {
      b(x, 1.35, -7.72, [1.75, 1.35, 0.05], 0.03, inner);
      for (const side of [-1, 1]) b(x + side * 1.72, 1.35, -7.45, [0.06, 1.37, 0.32], 0.03, color);
      for (const y of [0.06, 0.92, 1.78, 2.68]) b(x, y, -7.45, [1.75, 0.05, 0.32], 0.03, color);
    }
    const spine = ['#43b092', '#66a1ea', '#ee8c66', '#edc64f', '#b583e2'];
    for (let i = 0; i < Math.min(33, count.books); i++) b(1.9 + (i % 11) * 0.3, 2.12 - Math.floor(i / 11) * 0.86 + (i % 3) * 0.03, -7.42, [0.11, 0.28 + (i % 3) * 0.03, 0.2], 0.03, spine[(i * 3 + Math.floor(i / 5)) % 5]);
    for (let i = 0; i < Math.min(12, count.done); i++) b(6.75 + (i % 4) * 0.84, 2.1 - Math.floor(i / 4) * 0.86, -7.42, [0.3, 0.25, 0.22], 0.04, '#d9a86c');
    // 책상 여섯: 주인이 일하고 있으면 화면이 켜진다
    for (const [i, [x, z]] of stageDesks.entries()) {
      const k = labels[i], a = actors.get(k), on = a?.row.mood === 'work' && !a.path.length && !a.trip, used = a && a.row.place !== 'door';
      b(x, 0.72, z, [1.15, 0.05, 0.46], 0.05, '#ffffff');
      for (const sx of [-1, 1]) b(x + sx * 1.0, 0.35, z, [0.05, 0.34, 0.36], 0.03, '#c3cade');
      b(x, 0.55, z + 0.4, [1.0, 0.12, 0.03], 0.02, used ? ink[k][0] : '#d3d8e4');
      b(x, 0.785, z - 0.02, [0.3, 0.015, 0.2], 0.012, '#aab2c8');
      put('box', o, x, 0.96, z + 0.2, [0.3, 0.19, 0.014], 0.012, '#c3cade', { rx: 0.2 });
      if (on) put('box', o, x, 0.96, z + 0.18, [0.27, 0.16, 0.014], 0.01, '#9fb4ff', { rx: 0.2, glow: 0.9 });
      if (used) { can(x + 0.72, 0.84, z - 0.05, [0.07, 0.08, 0.07], ink[k][1]); if (a.row.jobs) for (let n = 0; n < Math.min(4, a.row.jobs); n++) b(x - 0.74, 0.785 + n * 0.035, z, [0.18, 0.016, 0.24], 0.012, n % 2 ? '#eef0fb' : '#ffffff', { ry: n * 0.12 }); }
    }
    const [tx, tz] = stageTable, live = rows.some((r) => r.place === 'meet');
    can(tx, 0.72, tz, [1.25, 0.05, 1.25], '#ffffff'); can(tx, 0.36, tz, [0.14, 0.34, 0.14], '#c3cade'); can(tx, 0.05, tz, [0.6, 0.03, 0.6], '#c3cade');
    if (live) put('orb', o, tx, 1.05, tz, [0.17, 0.17, 0.17], 0, '#4a49c9', { glow: 0.7 }); else put('can', o, tx, 0.85, tz, [0.1, 0.1, 0.1], 0, '#43b092');
    for (const [i, c] of ['#e3c19a', '#d5dbee', '#e3c19a'].entries()) put('orb', o, 4.2 + i * 2.3, 0.2, 5.3, [0.78, 0.3, 0.68], 0, c);
    for (const [x, z, s] of [[10.6, -6.6, 1.1], [-8.6, -6.7, 1], [10.7, 7.1, 1], [-8.6, 7.1, 0.85]]) {
      can(x, 0.28 * s, z, [0.3 * s, 0.28 * s, 0.3 * s], '#ffffff');
      for (const [dx, y, dz, r] of [[0, 0.95, 0, 0.42], [0.24, 1.25, 0.1, 0.3], [-0.24, 1.2, -0.08, 0.32], [0, 1.55, 0, 0.26]]) put('orb', o, x + dx * s, y * s, z + dz * s, [r * s, r * s, r * s], 0, y > 1.3 ? '#63b08f' : '#4f9d7e');
    }
  }
  function paint(t) {
    const ratio = Math.min(2, globalThis.devicePixelRatio || 1), w = Math.round(canvas.clientWidth * ratio), c = Math.round(canvas.clientHeight * ratio);
    if (!w || !c) return;
    if (canvas.width !== w || canvas.height !== c) { canvas.width = w; canvas.height = c; }
    const v = lens(cam);
    brush.begin(); room(); for (const a of actors.values()) body(a, t); brush.end(v);
    // 이름표는 글자라서 화면 위에 얹고 자리만 옮긴다
    const pin = (el, x, y, z) => {
      const p = m3.spot(v.vp, x, y, z), W = canvas.clientWidth, H = canvas.clientHeight, off = !p || p[0] < -0.05 || p[0] > 1.05 || p[1] < 0 || p[1] > 1;
      if (el.hidden !== off) el.hidden = off;
      if (!off) el.style.transform = `translate(${(p[0] * W).toFixed(1)}px, ${(p[1] * H).toFixed(1)}px) translate(-50%, -100%)`;
    };
    for (const a of actors.values()) pin(tags.get(a.k), a.x, 2.2, a.z);
    // 탁자에 둘러앉았거나 쉬는 비서가 있으면 그 자리 이름은 비켜 준다(이름표와 겹치지 않게)
    for (const s of signs) if (s.place && rows.some((r) => r.place === s.place)) s.el.hidden = true; else pin(s.el, s.x, s.y, s.z);
    seen = t; dirty = false;
  }
  function loop(t) {
    frame = box ? requestAnimationFrame(loop) : null;
    if (!box) return;
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    let moving = held !== null;
    for (const key of ['yaw', 'pitch', 'x', 'y', 'z', 'near']) { const d = want[key] - cam[key]; if (Math.abs(d) > 0.0005) { cam[key] += calm() ? d : d * Math.min(1, dt * 7); moving = true; } }
    if (!still()) { wander(t); for (const a of actors.values()) move(a, dt, t); }
    // 가만히 볼 때는 초당 30장까지만, 움직임을 줄인 기기와 일시정지 중에는 달라졌을 때만 그린다
    if (moving || dirty || (!still() && t - seen > 31)) paint(t);
  }
  // ── 누르기와 돌려 보기 ──
  function find(x, y) {
    const { vp } = lens(cam), W = canvas.clientWidth, H = canvas.clientHeight; let best = null, near = 44;
    const test = (id, px, py, pz, r) => { const p = m3.spot(vp, px, py, pz); if (!p) return; const d = Math.hypot(p[0] * W - x, p[1] * H - y); if (d < Math.min(near, r)) { near = d; best = id; } };
    for (const a of actors.values()) { test(a.k, a.x, 0.8, a.z, 44); test(a.k, a.x, 1.5, a.z, 36); }
    if (!best) for (const [i, key] of ['got', 'doing', 'check'].entries()) for (const [n, it] of flow[key].slice(0, 6).entries()) test(it.id, -7.53 + i * 2.55 + (n % 2) * 1.16, 2.22 - Math.floor(n / 2) * 0.52, -7.6, 26);
    if (!best) test('store', 3.4, 1.3, -7.4, 60);
    if (!best) test('done', 8, 1.3, -7.4, 60);
    return best;
  }
  const limit = () => { follow = false; want.yaw = Math.max(-1.25, Math.min(1.25, want.yaw)); want.pitch = Math.max(0.18, Math.min(1.35, want.pitch)); want.near = Math.max(0.28, Math.min(1.5, want.near)); want.x = Math.max(-13, Math.min(11, want.x)); want.z = Math.max(-7, Math.min(8, want.z)); };
  function focus(id) {
    const a = actors.get(id);
    if (!a) return;
    Object.assign(want, { x: a.goal?.x ?? a.x, z: a.goal?.z ?? a.z, y: 0.7, near: Math.min(want.near, wide ? 0.5 : 0.62) });
  }
  const choose = async (id) => {
    if (id === 'store') await office.click({ dataset: { value: 'store' } });
    else if (id === 'done') await office.click({ dataset: { value: 'thing', id } });
    else await office.click({ dataset: { value: actors.has(id) ? 'pick' : 'thing', id } });
    sync();
  };
  function hands() {
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture?.(e.pointerId); fingers.set(e.pointerId, [e.clientX, e.clientY]); held = { x: e.clientX, y: e.clientY, far: 0 }; });
    canvas.addEventListener('pointermove', (e) => {
      const was = fingers.get(e.pointerId);
      if (!was) { if (e.pointerType === 'mouse') { const id = find(...at(e)); if (id !== hot) { hot = id; canvas.style.cursor = id ? 'pointer' : 'grab'; dirty = true; } } return; }
      const dx = e.clientX - was[0], dy = e.clientY - was[1], pan = (px, py) => { const k = 0.022 * want.near, c = Math.cos(want.yaw), s = Math.sin(want.yaw); want.x -= (px * c + py * s) * k; want.z -= (py * c - px * s) * k; };
      if (fingers.size > 1) {
        const other = [...fingers].find(([id]) => id !== e.pointerId)[1], a = Math.hypot(was[0] - other[0], was[1] - other[1]), b = Math.hypot(e.clientX - other[0], e.clientY - other[1]);
        want.near *= a / Math.max(20, b); want.yaw -= dx * 0.004; want.pitch += dy * 0.003;
      } else if (e.pointerType === 'touch' || e.shiftKey || e.buttons === 2) pan(dx, dy); // 손가락 하나는 밀기, 둘은 돌리기와 확대
      else { want.yaw -= dx * 0.005; want.pitch += dy * 0.004; }
      fingers.set(e.pointerId, [e.clientX, e.clientY]); held.far += Math.abs(dx) + Math.abs(dy); limit();
    });
    const up = (e) => { if (!fingers.delete(e.pointerId)) return; const tap = held && held.far < 7 && e.type === 'pointerup' && !fingers.size; if (!fingers.size) held = null; if (tap) { const id = find(...at(e)); if (id) choose(id); } };
    canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); want.near *= Math.exp(e.deltaY * 0.001); limit(); }, { passive: false });
    // 그래픽 장치가 잠깐 끊기면(절전 등) 붓을 새로 만든다
    const mine = canvas; // 닫을 때 놓아준 그림의 소식이 새로 연 현황판을 끄지 않게
    canvas.addEventListener('webglcontextlost', (e) => { if (canvas !== mine) return; e.preventDefault(); brush = null; drawn = {}; });
    canvas.addEventListener('webglcontextrestored', () => { if (canvas === mine) { brush = scene3d(canvas); drawn = {}; dirty = true; } });
  }
  function keys(e) {
    if (!box || modal.open || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); return office.picked() ? void office.click({ dataset: { value: 'close' } }).then(sync) : close(); }
    if (e.target?.closest?.('input, textarea')) { if (e.key === 'Enter') { e.preventDefault(); hand(); } return; }
    const go = { ArrowLeft: ['yaw', -0.15], ArrowRight: ['yaw', 0.15], ArrowUp: ['pitch', 0.1], ArrowDown: ['pitch', -0.1], '+': ['near', -0.12], '=': ['near', -0.12], '-': ['near', 0.12] }[e.key];
    if (go) { e.preventDefault(); want[go[0]] += go[1]; limit(); }
  }
  // 아래 한 줄에 적고 맡기면 작업실의 한마디 창이 계획을 보여 준다(ui/ask.js). 계획을 보고 ‘시작’을 누를 때까지 아무 일도 나가지 않는다
  function hand() {
    const words = box.querySelector('.st-ask input')?.value.trim();
    close(false);
    ask.open(words || undefined);
  }
  function open() {
    if (box || mode !== 'office' || DEMO || !isOwner()) return;
    opener = document.activeElement;
    if (office.picked() === 'done') return;
    box = document.createElement('section');
    box.className = 'st'; box.id = 'stage';
    for (const [k, v] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-label', '3D 현황판']]) box.setAttribute(k, v);
    box.innerHTML = '<canvas aria-hidden="true"></canvas><div class="st-tags"></div><header class="st-head"></header><div class="st-crew"></div><div class="st-side"></div><div class="st-note" role="status"></div>' +
      `<div class="st-foot"><div class="st-ask"><input type="text" maxlength="1000" aria-label="맡길 일" placeholder="맡길 일을 적으세요. 예: 봄 행사 안내문 써 줘"><button type="button" class="primary" data-action="stage-op" data-value="ask">맡기기</button></div>` +
      `<div class="st-view" role="group" aria-label="보는 각도">${[['in', '크게'], ['out', '작게'], ['home', '처음 자리']].map(([v, n]) => `<button type="button" class="light" data-action="stage-op" data-value="${v}">${n}</button>`).join('')}</div></div>`;
    document.body.append(box);
    canvas = box.querySelector('canvas');
    for (const k of ['head', 'crew', 'side', 'note']) pane[k] = box.querySelector('.st-' + k);
    const holder = box.querySelector('.st-tags');
    for (const k of labels) {
      const el = document.createElement('button');
      el.type = 'button'; el.tabIndex = -1; Object.assign(el.dataset, { action: 'stage-op', value: 'who', id: k });
      tags.set(k, el); holder.append(el);
    }
    signs = [['일감 판', -4.4, 3.3, -7.7], ['지식 창고', 3.4, 3.1, -7.5], ['결과물 선반', 8, 3.1, -7.5], ['모임 탁자', stageTable[0], 1.35, stageTable[1], 'meet'], ['쉬는 자리', 6.5, 0.7, 7, 'rest'], ['문 밖', -9.5, 2.75, 4.6, 'door']]
      .map(([name, x, y, z, place]) => { const el = document.createElement('span'); el.className = 'st-sign'; el.textContent = name; holder.append(el); return { el, x, y, z, place }; });
    wide = canvas.clientWidth > 820;
    cam = begin(); want = { ...cam };
    brush = scene3d(canvas);
    box.classList.toggle('st-flat', !brush);
    root.inert = true;
    document.documentElement.classList.add('st-open');
    hands();
    addEventListener('keydown', keys, true); addEventListener('resize', fit); document.addEventListener('fullscreenchange', sync);
    sync();
    beat = setInterval(sync, 400);
    if (brush) { last = performance.now(); frame = requestAnimationFrame(loop); }
    box.querySelector('.st-head [data-value="close"]')?.focus({ preventScroll: true });
  }
  const fit = () => { if (!box) return; const was = wide; wide = canvas.clientWidth > 820; if (was !== wide) want = begin(); dirty = true; };
  function close(again = true) {
    if (!box) return;
    clearInterval(beat); cancelAnimationFrame(frame); frame = null;
    removeEventListener('keydown', keys, true); removeEventListener('resize', fit); document.removeEventListener('fullscreenchange', sync);
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    brush?.drop(); box.remove();
    box = brush = canvas = null; pane = {}; drawn = {}; tags = new Map(); signs = []; actors = new Map(); rows = []; heard = []; news = []; lap = {}; fingers = new Map(); held = hot = chosen = null; follow = false;
    root.inert = false;
    document.documentElement.classList.remove('st-open');
    if (again) (opener?.isConnected ? opener : document.querySelector('[data-action="stage-op"][data-value="open"]'))?.focus?.({ preventScroll: true });
  }
  async function click(btn) {
    const { value, id } = btn.dataset;
    if (value === 'open') return open();
    if (!box) return;
    if (value === 'close') return close();
    if (value === 'ask') return hand();
    if (value === 'who') return choose(id);
    if (value === 'full') {
      // 창(묻는 창·알림)이 함께 보이도록 화면 전체를 키운다
      try { await (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()); } catch { toast('이 기기에서는 화면을 더 키울 수 없습니다.'); }
      return sync();
    }
    if (value === 'home') want = begin();
    else { want.near *= value === 'in' ? 0.78 : 1.28; limit(); }
  }
  return { open, close, click, sync, focus, isOpen };
})();
