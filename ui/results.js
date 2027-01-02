// 결과물(화면): 결과물 선반과 지식 창고.
// 결과물 선반 — 끝난 일의 최종 결과물과 끝난 의논의 결론을 확인하고, 남길 것은 지식 창고로 넘기고 필요 없는 것은 지운다.
// 지식 창고 — 넘긴 글과 옵시디언 연결을 확인하고, 글을 지우거나 비서가 참고할지 정한다.
// 결과물 하나를 열면 — 비서들이 주고받은 일을 대화방처럼 차례로 보이고, 최종 결과물은 옵시디언 글(md)로 보인다.
// 넘긴 글만 비서가 새 업무에서 읽고, 옵시디언 폴더에도 넘긴 글만 들어간다(worker/knowledge.js).
// 지식 노트만은 쌓으려고 쓴 글이라 다 쓰면 넘기지 않아도 지식 창고에 들어간다. 그래서 선반에는 놓지 않는다.
// 선반에 몇 건이 있는지는 여기 한 곳(resultsShelf)에서만 센다. 작업실 선반·메뉴·지금 할 일·결과물 탭이 모두 results.count()를 쓴다.

// 글의 앞부분을 꾸밈 없이 한 줄로. 예) '**토요일 2시** 안내문\n\n- 장소: 시청' → '토요일 2시 안내문 - 장소: 시청'
function resultsLine(text, max = 120) {
  // 제목 줄(## 결론)과 꼬리 줄(분야: · 꼬리표:)은 빼고 본문만 보인다
  const body = String(text ?? '').split('\n').filter((l) => !/^\s*#{1,6}\s/.test(l) && !/^\s*(분야|꼬리표)\s*:/.test(l)).join('\n');
  const plain = [...body.replace(/[*`_~]+/g, '').replace(/[#>|]+/g, ' ').replace(/\s+/g, ' ').trim()];
  return plain.length > max ? plain.slice(0, max).join('') + '…' : plain.join('');
}
// 종류와 보이는 제목. 예) '콘텐츠 · 봄 축제' → ['콘텐츠', '봄 축제']
function resultsKind(title) {
  const t = String(title ?? ''), m = /^(콘텐츠|지식 노트) · /.exec(t);
  return m ? [m[1], t.slice(m[0].length)] : ['업무', t];
}
// 띄어 쓴 말이 모두 들어 있는지. 예) resultsHas('토요일 강연 안내문', '강연  안내문') → true
function resultsHas(hay, q) {
  const low = String(hay).normalize('NFC').toLowerCase();
  return String(q ?? '').normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean).every((w) => low.includes(w));
}
// 선반 표시: 넘긴 것(kept)과 지운 것(gone)의 열쇠. 서버가 state.shelf로 주는 것과 같은 모양을 지식 창고 목록에서 만든다.
// 예) resultsMarks([{ source: 'job', ref: '6' }, { source: 'debate', ref: '5' }], [{ job: 7 }, { room: 6 }]) → { kept: ['job-6', 'room-5'], gone: ['job-7', 'room-6'] }
function resultsMarks(notes, gone) {
  return { kept: (notes || []).filter((x) => x.source === 'job' || x.source === 'debate').map((x) => (x.source === 'job' ? 'job-' : 'room-') + x.ref),
    gone: (gone || []).map((g) => (g.room != null ? 'room-' + g.room : 'job-' + g.job)) };
}
// 결과물 선반: 최종 보고가 나온 업무와 끝난 의논 가운데 아직 넘기지도 지우지도 않은 것. 새 것부터.
// 놓지 않는 것: 수정 요청으로 밀려난 옛 보고(새 업무의 보고가 대신 놓인다), 저절로 지식 창고에 들어가는 지식 노트, 연결 시험.
// k: 고르고 누를 때 쓰는 열쇠(업무는 번호, 의논은 'room-번호') · wait: 아직 완료를 확정하지 않은 보고(확인 전)
// 예) resultsShelf([{ id: 7, title: '안내문', results: { duet: '끝' }, final: '토요일 2시', lifecycle: 'closed' }], [{ id: 3, title: '날짜', status: 'final', participants: ['pickle', 'duet'], result: '토요일' }], { kept: [], gone: [] })
//   → [{ k: 7, n: 7, kind: '업무', title: '안내문', who: ['duet'], text: '토요일 2시', wait: false, files: [] }, { k: 'room-3', n: 3, kind: '의논', title: '날짜', who: ['duet'], text: '토요일', wait: false, files: [] }]
// posting: 게재에서 승인이나 올릴 때를 기다리는 글의 업무(state.posting). 게재에서 끝내므로 선반에는 놓지 않는다
function resultsShelf(jobs, rooms, marks, q = '', posting = null) {
  const seen = new Set([...(marks?.kept || []), ...(marks?.gone || [])]), auto = (j) => typeof knowledgeJob === 'function' && knowledgeJob(j);
  const work = (jobs || []).filter((j) => j.final && !j.delivery_test && j.lifecycle !== 'followup' && !(posting?.[j.id] && !j.closed_at) && !auto(j) && !seen.has('job-' + j.id)).map((j) => {
    const [kind, title] = resultsKind(j.title), who = Object.keys(j.results || {});
    const files = Object.entries(j.result_files || {}).sort(([a], [b]) => (b === 'final') - (a === 'final'))
      .map(([k, id]) => ({ id, label: k === 'final' ? '최종 파일' : (names[k] || k) + ' 파일' }));
    return { k: j.id, n: j.id, kind, title, who, at: j.created_at || 0, text: resultsLine(j.final), wait: j.lifecycle === 'awaiting_review', files,
      hay: [title, j.final, '#' + j.id, ...who.map((k) => names[k] || k)].join(' ') };
  });
  const talks = (rooms || []).filter((d) => d.status === 'final' && !seen.has('room-' + d.id)).map((d) => {
    const who = (d.participants || []).filter((k) => k !== 'pickle');
    return { k: 'room-' + d.id, n: d.id, kind: '의논', title: String(d.title ?? ''), who, at: d.updated || 0, text: resultsLine(d.result), wait: false, files: [],
      hay: [d.title, d.result, '의논 #' + d.id, ...who.map((k) => names[k] || k)].join(' ') };
  });
  return work.concat(talks).filter((r) => resultsHas(r.hay, q)).sort((a, b) => b.at - a.at || b.n - a.n);
}
// 지식 창고의 글: 선반에서 넘긴 업무의 보고·의논의 결론과, 옵시디언에서 읽어 온 글.
// 예) resultsStore([{ id: 3, source: 'job', ref: '7', title: '안내문', from: '업무 #7', used: 2, off: false }])
//   → [{ id: 3, job: 7, kind: '업무', title: '안내문', from: '업무 #7', used: 2, off: false }]
function resultsStore(notes, q = '') {
  return (notes || []).map((x) => {
    const mine = x.source === 'job', talk = x.source === 'debate', [kind, title] = mine ? resultsKind(x.title) : [talk ? '의논' : '옵시디언', x.title];
    return { id: x.id, job: mine ? Number(x.ref) : null, ...(talk ? { room: Number(x.ref) } : {}), kind, title, from: x.from || '', used: x.used || 0, off: !!x.off, at: x.at || 0 };
  }).filter((r) => resultsHas(r.title + ' ' + r.from + (r.job ? ' #' + r.job : ''), q));
}
// 대화방: 한 업무에서 오간 말을 차례대로. 나(부탁) → 메인(나눠 맡김) → 비서들(결과) → 메인(최종 보고)
// 예) resultsTalk({ source: '안내문 써 줘', brief: { assignments: [{ role: 'duet', task: '초안' }] }, results: { duet: '초안입니다' }, final: '보고' })
//   → [{ who: 'owner', kind: '부탁', text: '안내문 써 줘' }, { who: 'main', kind: '나눠 맡김', tasks: [{ role: 'duet', task: '초안' }] }, { who: 'duet', kind: '결과', text: '초안입니다' }, { who: 'main', kind: '최종 보고', text: '보고' }]
function resultsTalk(j) {
  const out = [], split = briefSplit(j?.source), asked = split.said.trim(), by = Object.keys(briefRoles).find((k) => briefRoles[k] === split.by), roles = Object.keys(j?.results || {});
  if (asked) out.push({ who: 'owner', kind: '부탁', text: asked });
  if (split.text && by) out.push({ who: by, kind: '작업 지시서', text: split.text });
  const tasks = (j?.brief?.assignments || []).filter((a) => roles.includes(a.role) && String(a.task || '').trim()).map((a) => ({ role: a.role, task: String(a.task).trim() }));
  if (tasks.length) out.push({ who: 'main', kind: '나눠 맡김', tasks });
  for (const k of roles) if (j.results[k]) out.push({ who: k, kind: '결과', text: j.results[k] });
  if (j?.final) out.push({ who: 'main', kind: '최종 보고', text: j.final });
  return out;
}
const results = (() => {
  let notes = [], gone = [], sum = null, loaded = false, tab = 'shelf', find = '', waiting = null, open = null, md = null;
  // own: 지식 창고 목록에서 뽑은 선반 표시. 서버가 state에 실어 주지 않을 때만 쓴다 · talk: 열어 본 의논 · handed: 방금 넘긴 것(옵시디언 안내)
  let own = null, talk = null, handed = null;
  // 정리: 여러 건을 골라 한꺼번에 넘기거나 지운다. 선반에서는 열쇠(업무 번호·'room-번호'), 지식 창고에서는 글 번호를 담는다.
  const chosen = new Set(), old = 30 * 86400, none = { kept: [], gone: [] };
  const n = (x) => Number(x).toLocaleString('ko-KR');
  const op = (label, value, id = '', cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="results-op" data-value="${value}"${id === '' ? '' : ` data-id="${id}"`}${more}>${label}</button>`;
  const here = () => mode === 'office' && location.hash === '#results';
  // 선반 표시는 state.shelf가 기준이다(서버가 state마다 새로 주고, 여기서 넘기거나 지우면 바로 고쳐 적는다).
  const marks = () => (typeof state !== 'undefined' && state?.shelf) || own || none;
  const kept = (id) => marks().kept.includes('job-' + Number(id));
  // 업무 하나가 어디에 있나. 예) where(7) → 'kept'(지식 창고) · 'gone'(지움) · 'shelf'(결과물 선반) · null(끝나지 않았거나 선반에 놓지 않는 업무)
  function where(id) {
    const key = 'job-' + Number(id), m = marks();
    if (m.kept.includes(key)) return 'kept';
    if (m.gone.includes(key)) return 'gone';
    return resultsShelf(state.jobs, [], m, '', state.posting).some((r) => r.k === Number(id)) ? 'shelf' : null;
  }
  // 서버에 다시 묻지 않고 표시만 고친다. 예) 완료 확정과 함께 넘긴 업무 7 → mark('job-7', 'kept')
  function mark(key, to) {
    const m = marks(), next = { kept: m.kept.filter((k) => k !== key), gone: m.gone.filter((k) => k !== key) };
    if (to === 'kept' || to === 'gone') next[to].push(key);
    own = next;
    if (typeof state !== 'undefined' && state) state.shelf = next;
  }
  async function load() {
    const got = await api('knowledge', { action: 'list' });
    if (!got) return false;
    notes = got.notes || [];
    gone = got.gone || [];
    sum = got.summary;
    own = resultsMarks(notes, gone);
    // 다음 state를 받을 때까지 작업실과 메뉴도 같은 표시를 쓴다
    if (typeof state !== 'undefined' && state) state.shelf = own;
    loaded = true;
    return true;
  }
  // 의논 목록은 작업실이 읽어 둔 것을 쓴다(ui/office.js). 서버에 따로 묻지 않는다.
  const talks = () => (typeof office !== 'undefined' && typeof office.rooms === 'function' ? office.rooms() : []);
  // 옵시디언에 넣기 전에(ui/vault.js) 무엇을 넘겼는지 알아야 한다. 한 번만 읽고, 읽는 중이면 함께 기다린다.
  const ready = () => (loaded ? Promise.resolve(true) : (waiting ||= load().finally(() => { waiting = null; })));
  const shelfRows = (q = find) => resultsShelf(state.jobs, talks(), marks(), q, state.posting), storeRows = (q = find) => resultsStore(notes, q);
  // 번호 묶음을 서버에 보낼 모양으로. 예) pack([7, 'room-3']) → { jobs: [7], rooms: [3] }
  const pack = (keys) => {
    const jobs = keys.filter((k) => typeof k === 'number'), rooms = keys.filter((k) => typeof k === 'string').map((k) => Number(k.slice(5)));
    return { ...(jobs.length ? { jobs } : {}), ...(rooms.length ? { rooms } : {}) };
  };
  // 단추에 적힌 번호를 열쇠로. 예) keyOf('7') → 7 · keyOf('room-3') → 'room-3'
  const keyOf = (id) => (/^room-\d+$/.test(id || '') ? id : Number(id));
  const disk = () => (typeof vaultDisk === 'undefined' ? 'none' : vaultDisk);
  const stamp = (r) => (r.kind === '의논' ? '의논 #' + r.n : '#' + String(r.n).padStart(3, '0')) + (r.at ? ' · ' + time(r.at) : '') + (r.who.length ? ' · ' + r.who.map((k) => names[k] || k).join('·') : '');
  const tick = (id, title) => `<input type="checkbox" class="rs-tick" data-res-pick="${id}" aria-label="${h(title)} 고르기"${chosen.has(id) ? ' checked' : ''}>`;
  // 정리 줄: 고르는 지름길과, 고른 것에 할 일
  function bulk() {
    const store = tab === 'store', rows = store ? storeRows() : shelfRows(), ids = rows.map((r) => (store ? r.id : r.k));
    const picked = ids.filter((id) => chosen.has(id)).length;
    const aged = store ? rows.filter((r) => !r.used).length : rows.filter((r) => r.at && now() - r.at > old).length;
    const read = store ? rows.filter((r) => r.kind === '옵시디언' && !r.off).length : 0; // 예전에 읽어 온 글. 지우지 않고 한꺼번에 빼 둘 수 있다
    const quick = op(picked === ids.length ? '고르기 풀기' : '모두 고르기', 'pick-all', '', 'flat') +
      (aged ? op(store ? `쓰인 적 없는 글 ${n(aged)}건 고르기` : `30일 넘은 것 ${n(aged)}건 고르기`, 'pick-old', '', 'flat') : '') +
      (read ? op(`옵시디언에서 읽어 온 글 ${n(read)}건 고르기`, 'pick-read', '', 'flat') : '');
    const acts = picked ? `<b>고른 ${n(picked)}건</b>` + (store ? op('참고하지 않기', 'rest-picked', '', 'primary') : op('지식 창고로 넘기기', 'keep-picked', '', 'primary')) + op('지우기', store ? 'remove-picked' : 'drop-picked')
      : store ? '<span>정리할 글을 고르세요</span>' : op('모두 넘기기', 'keep-all');
    return `<div class="rs-quick"><span>${find ? '찾은 ' : ''}${n(rows.length)}건</span>${quick}</div><div class="rs-acts">${acts}</div>`;
  }
  const rebulk = () => { const box = document.querySelector('#rs-bulk'); if (box) box.innerHTML = bulk(); };
  function choose(id, on) {
    const key = typeof id === 'string' ? keyOf(id) : id;
    if (on) chosen.add(key); else chosen.delete(key);
    rebulk();
  }
  // 넘긴 뒤 알림: 옵시디언에도 들어갔는지 알리고, 아니면 그 자리에서 넣을 단추를 보인다.
  // 예) 폴더 연결됨 → ‘옵시디언 폴더 ‘보관함’에도 넣었습니다’ · 연결 안 함 → [옵시디언 폴더 연결] · 휴대폰 → [옵시디언으로 보내기]
  // 넣었다는 말은 폴더에 실제로 넣은 기록(ui/vault.js vaultDone)을 보고 한다. 예) 업무 7 → 'job-7', 의논 3 → 'room-3'
  const handPut = () => !!handed && typeof vaultDone !== 'undefined' && handed.keys.every((k) => vaultDone[typeof k === 'number' ? 'job-' + k : k]);
  function handNote() {
    const d = disk();
    return d === 'none' ? '' : d === 'on' ? (handPut() ? `옵시디언 폴더 ‘${vaultDir?.name || ''}’에도 넣었습니다.` : handed?.failed ? '옵시디언 폴더에는 넣지 못했습니다.' : '옵시디언 폴더에도 넣는 중입니다.')
      : d === 'ask' ? '옵시디언 폴더 연결이 풀려 아직 넣지 못했습니다.'
      : '옵시디언에는 아직 넣지 않았습니다.';
  }
  function handView() {
    if (!handed) return '';
    const d = disk(), can = typeof vaultDiskCan === 'function' && vaultDiskCan(), one = handed.keys.length === 1 ? handed.keys[0] : null;
    const job = typeof one === 'number' && state.jobs.some((j) => j.id === one) ? one : null, note = typeof one === 'string' ? notes.find((x) => x.source === 'debate' && 'room-' + x.ref === one) : null;
    // 글 하나만 넘겼으면 그 글을 바로 보낼 수 있다
    const send = job ? vaultButton('옵시디언으로 보내기', 'send', job, can ? 'light' : 'primary') : note ? vaultButton('옵시디언으로 보내기', 'talk-send', note.id, can ? 'light' : 'primary', note.ref) : '';
    const acts = d === 'none' ? '' : d === 'on' ? (handPut() ? (job ? op('옵시디언에서 열기', 'obsidian', job) : '') : handed.failed ? op('옵시디언 연결 보기', 'tab', 'store') : '')
      : d === 'ask' ? vaultButton('다시 잇기', 'relink', 0, 'primary')
      : (can ? vaultButton('옵시디언 폴더 연결', 'link', 0, 'primary') : '') + send + (send ? '' : vaultButton('한꺼번에 받기', 'all'));
    const more = d === 'off' && can ? ' 보관함 폴더를 한 번만 연결하면 넘길 때마다 저절로 들어갑니다.' : d === 'ask' ? ' 브라우저가 물으면 ‘방문할 때마다 허용’ 쪽을 고르세요.' : '';
    return `<div class="rs-said" role="status"><p><b>지식 창고로 ${n(handed.count)}건을 넘겼습니다.</b> ${handed.closed ? '업무도 완료로 정리했습니다. ' : ''}${h(handNote())}${more}</p><div class="rs-acts">${acts}${one !== null ? op('이어서 맡기기', 'next', one) : ''}${op('닫기', 'said-close', '', 'flat')}</div></div>`;
  }
  function shelfView() {
    const rows = shelfRows(), all = find ? shelfRows('').length : rows.length;
    // 확인 전: 아직 완료를 확정하지 않은 보고. 여기서 넘기거나 지우면 완료 확정도 함께 되고, 고쳐 달라고 하려면 업무함으로 간다
    const row = (r) => `<li class="rs-row">${tick(r.k, r.title)}<div class="rs-main"><p class="rs-meta"><span class="of-kind">${r.kind}</span>${r.wait ? '<span class="state is-wait">확인 전</span>' : ''}<small>${h(stamp(r))}</small></p>` +
      `<h3>${h(r.title)}</h3>${r.text ? `<p class="rs-text">${h(r.text)}</p>` : ''}</div>` +
      `<div class="rs-acts">${op('내용 보기', 'view', r.k)}${r.wait ? op('고칠 곳 말하기', 'open', r.k) : ''}${r.files.slice(0, 2).map((f) => op(h(f.label), 'file', r.k, 'light', ` data-file="${Number(f.id)}"`)).join('')}` +
      `${op('지식 창고로 넘기기', 'keep', r.k, 'primary')}${op('지우기', 'drop', r.k, 'flat')}</div></li>`;
    const lost = gone.length ? `<details class="rs-gone"><summary>지운 결과물 ${n(gone.length)}건</summary><ul>${gone.map((g) => `<li><span>${g.room != null ? '의논 · ' : ''}${h(resultsKind(g.title)[1])}</span>${op('되돌리기', 'restore', g.room != null ? 'room-' + g.room : g.job, 'flat')}</li>`).join('')}</ul></details>` : '';
    return `<section class="rs-sec" aria-label="결과물 선반"><p class="rs-how">끝난 일과 끝난 의논이 여기에 놓입니다. 남길 것은 <b>지식 창고로 넘기고</b>, 필요 없는 것은 지우세요. 넘기거나 지우면 완료 확정도 함께 됩니다. 넘긴 글만 비서들이 다음 일에 참고하고 옵시디언에 들어갑니다. 지식 노트만은 다 쓰면 지식 창고에 저절로 들어갑니다.</p>` +
      (rows.length ? `<div class="rs-bulk" id="rs-bulk">${bulk()}</div>` : '') +
      (rows.length ? `<ul class="rs-list">${rows.map(row).join('')}</ul>`
        : `<p class="of-none">${find && all ? '찾는 결과물이 없습니다' : loaded ? '넘길지 정할 결과물이 없습니다. 일이 끝나면 여기에 놓입니다' : '결과물을 불러오는 중입니다'}</p>`) + lost + `</section>`;
  }
  // 지식 창고와 옵시디언의 연결
  function linkView() {
    const d = disk(), can = typeof vaultDiskCan === 'function' && vaultDiskCan();
    const body = d === 'on' ? `<b>옵시디언 폴더 ‘${h(vaultDir?.name || '')}’와 연결되어 있습니다.</b> 지식 창고로 넘긴 글이 저절로 들어갑니다.</p><div class="rs-acts">${vaultButton('연결 끊기', 'unlink')}</div>`
      : d === 'ask' ? `<b>옵시디언 폴더 연결을 다시 허락해 주세요.</b> 브라우저가 물으면 ‘방문할 때마다 허용’ 쪽을 고르세요.</p><div class="rs-acts">${vaultButton('다시 잇기', 'relink', 0, 'primary')}${vaultButton('연결 끊기', 'unlink')}</div>`
      : d === 'none' ? '옵시디언 연결을 쓸 수 없는 화면입니다.</p>'
      : can ? `<b>옵시디언과 아직 연결하지 않았습니다.</b> 보관함 폴더를 한 번만 고르면, 넘긴 글이 저절로 들어갑니다.</p><div class="rs-acts">${vaultButton('옵시디언 폴더 연결', 'link', 0, 'primary')}${vaultButton('한꺼번에 받기', 'all')}</div>`
      : `<b>이 기기에서는 폴더를 연결할 수 없습니다.</b> 글마다 ‘옵시디언으로 보내기’를 누르거나 한꺼번에 받으세요.</p><div class="rs-acts">${vaultButton('한꺼번에 받기', 'all')}</div>`;
    return `<div class="rs-link" role="group" aria-label="옵시디언 연결"><p>${body}</div>`;
  }
  function storeView() {
    const rows = storeRows();
    const can = disk() !== 'on' && disk() !== 'none' && typeof vaultCan === 'function' && vaultCan();
    const send = (r) => (!can ? '' : r.job && state.jobs.some((j) => j.id === r.job) ? vaultButton('옵시디언으로 보내기', 'send', r.job) : r.room ? vaultButton('옵시디언으로 보내기', 'talk-send', r.id, 'light', String(r.room)) : '');
    const row = (r) => `<li class="rs-row${r.off ? ' rs-off' : ''}">${tick(r.id, r.title)}<div class="rs-main"><p class="rs-meta"><span class="of-kind">${r.kind}</span><small>${h(r.from)}${r.at ? ' · ' + time(r.at) : ''}${r.used ? ' · 새 업무에 ' + n(r.used) + '번 쓰임' : ''}</small></p>` +
      `<h3>${h(r.title)}</h3></div><div class="rs-acts"><label class="rs-use"><input type="checkbox" data-res-use="${r.id}"${r.off ? '' : ' checked'}>비서가 참고</label>` +
      `${op('보기', 'read', r.id)}${send(r)}${op('지우기', 'remove', r.id, 'flat')}</div></li>`;
    return `<section class="rs-sec" aria-label="지식 창고">${linkView()}` +
      `<p class="rs-how">글 ${n(notes.length)}건${sum?.used ? ' · 새 업무에 쓰임 ' + n(sum.used) + '번' : ''}. 비서들이 새 일을 시작할 때 가까운 글을 먼저 읽습니다. 참고하지 않게 하려면 표시를 풀고, 필요 없으면 지우세요.</p>` +
      (rows.length ? `<div class="rs-bulk" id="rs-bulk">${bulk()}</div>` : '') +
      (rows.length ? `<ul class="rs-list">${rows.map(row).join('')}</ul>`
        : `<p class="of-none">${find && notes.length ? '찾는 글이 없습니다' : loaded ? '아직 넘긴 글이 없습니다. 결과물 선반에서 남길 것을 넘기세요' : '지식 창고를 불러오는 중입니다'}</p>`) + `</section>`;
  }
  // 결과물 하나: 왼쪽은 비서들의 대화, 오른쪽은 옵시디언 글(md)
  const openJob = () => (typeof open === 'number' ? state.jobs.find((j) => j.id === open) : null);
  function talkView(j) {
    const lead = typeof byMain === 'function' ? byMain('피클', '메인 비서') : '피클';
    const line = (m) => {
      const mine = m.who === 'owner', name = mine ? '나' : m.who === 'main' ? lead : names[m.who] || m.who;
      const said = m.tasks ? `<ul class="rs-tasks">${m.tasks.map((t) => `<li><b>${names[t.role] || t.role}</b> ${h(resultsLine(t.task, 200))}</li>`).join('')}</ul>`
        : mine ? `<div class="prose">${h(resultsLine(m.text, 600))}</div>` : m.kind === '최종 보고' ? richBox(m.text) : answerBox(m.text);
      return `<li class="rs-say${mine ? ' rs-me' : ''}${m.kind === '최종 보고' ? ' rs-end' : ''}">${mine ? '' : avatar(m.who === 'main' ? 'pickle' : m.who)}<div class="rs-bub"><p class="rs-who"><b>${name}</b><small>${m.kind}</small></p>${said}</div></li>`;
    };
    return `<section class="rs-chat" aria-label="비서들의 대화"><h3>비서들의 대화</h3><ol class="rs-talk">${resultsTalk(j).map(line).join('')}</ol></section>`;
  }
  function mdView(j) {
    const note = md?.id === j.id ? md : typeof vaultMake === 'function' ? { id: j.id, ...vaultMake(j) } : null, on = disk() === 'on', has = kept(j.id);
    const where = on ? (has ? `옵시디언 폴더 ‘${h(vaultDir?.name || '')}’에 저절로 들어갑니다.` : `지식 창고로 넘기면 옵시디언 폴더 ‘${h(vaultDir?.name || '')}’에 저절로 들어갑니다.`)
      : '옵시디언으로 보내면 새 글로 열립니다. 폴더를 연결해 두면 넘길 때마다 저절로 들어갑니다.';
    const acts = disk() === 'none' ? '' : (on && has ? op('옵시디언에서 열기', 'obsidian', j.id, 'primary') : on ? '' : vaultButton('옵시디언으로 보내기', 'send', j.id, 'primary')) + vaultButton('md 파일 받기', 'file', j.id) + vaultButton('글 복사', 'copy', j.id);
    return `<section class="rs-md" aria-label="최종 결과물"><h3>최종 결과물 <small>옵시디언 글(md)</small></h3>` +
      (note ? `<p class="rs-path">${h(note.path)}</p><pre class="kn-text" id="rs-md-text">${h(note.text)}</pre>` : '<p class="of-none">글을 만드는 중입니다</p>') +
      `<p class="of-tip">${where}</p><div class="rs-acts">${acts}</div></section>`;
  }
  // 이 결과로 다음 일 맡기기: 작업실의 한마디 창에 이 글을 붙여 연다. 이미 SNS 글이면 ‘SNS 글로 만들기’는 두지 않는다
  const nextView = (id, post = false) => `<div class="rs-next" role="group" aria-label="이 결과로 다음 일"><span>이 결과로 다음 일</span>${op('이어서 맡기기', 'next', id)}${post ? '' : op('SNS 글로 만들기', 'next-post', id)}</div>`;
  function detailView(j) {
    const [kind, title] = resultsKind(j.title), who = Object.keys(j.results || {}), has = kept(j.id);
    return `<section class="rs-detail" aria-label="${h(title)}"><div class="rs-detail-head">${op('목록으로', 'back', '', 'flat')}<div><p class="rs-meta"><span class="of-kind">${kind}</span>` +
      `${has ? '<span class="state is-ok">지식 창고에 있음</span>' : ''}<small>${h(stamp({ n: j.id, at: j.created_at, who }))}</small></p><h2>${h(title)}</h2></div>` +
      `<div class="rs-acts">${has ? '' : op('지식 창고로 넘기기', 'keep', j.id, 'primary') + op('지우기', 'drop', j.id, 'flat')}${op('업무함에서 열기', 'open', j.id, 'flat')}</div></div>` + nextView(j.id, kind === '콘텐츠') +
      `<div class="rs-two">${talkView(j)}${mdView(j)}</div></section>`;
  }
  // 의논 하나: 피클이 정리한 결론을 칸마다 보인다. 오간 말은 의논방에서 본다.
  const openTalk = () => (typeof open === 'string' ? talks().find((d) => 'room-' + d.id === open) || (talk && 'room-' + talk.id === open ? talk : null) : null);
  function talkDetail(d) {
    const key = 'room-' + d.id, has = marks().kept.includes(key), full = talk?.id === d.id ? talk : null, labels = full?.conclusion?.labels || {};
    const who = (d.participants || []).filter((k) => k !== 'pickle');
    const parts = full ? ['recommendation', 'summary', 'agreement', 'dissent', 'pending'].filter((k) => full.report?.[k]).map((k) => `<div class="rs-part"><h4>${h(labels[k] || k)}</h4>${richBox(full.report[k])}</div>`).join('') : '';
    return `<section class="rs-detail" aria-label="${h(d.title)}"><div class="rs-detail-head">${op('목록으로', 'back', '', 'flat')}<div><p class="rs-meta"><span class="of-kind">의논</span>` +
      `${has ? '<span class="state is-ok">지식 창고에 있음</span>' : ''}<small>${h(stamp({ n: d.id, kind: '의논', at: d.updated, who }))}</small></p><h2>${h(d.title)}</h2></div>` +
      `<div class="rs-acts">${has ? '' : op('지식 창고로 넘기기', 'keep', key, 'primary') + op('지우기', 'drop', key, 'flat')}${op('의논 열기', 'room', d.id, 'flat')}</div></div>` + nextView(key) +
      `<section class="rs-md" aria-label="의논의 결론"><h3>의논의 결론</h3>${parts || `<p class="of-none">${full ? '적어 둔 결론이 없습니다' : '결론을 불러오는 중입니다'}</p>`}</section></section>`;
  }
  async function loadTalk(id) {
    try {
      const got = await api('debate', { action: 'get', id });
      if (!got || open !== 'room-' + id) return;
      talk = got;
      if (here()) render();
    } catch {
      // 못 읽으면 제목과 단추만 보인다
    }
  }
  const body = () => { const j = openJob(), d = j ? null : openTalk(); return handView() + (j ? detailView(j) : d ? talkDetail(d) : tab === 'store' ? storeView() : shelfView()); };
  // 서버에만 있는 것(결과 문서, 첨부, 올린 글)까지 넣은 글로 바꿔 보인다
  async function loadNote(id) {
    const j = state.jobs.find((x) => x.id === id);
    if (!j || typeof vaultGet !== 'function') return;
    try {
      const made = await vaultGet(j);
      if (open !== id) return;
      md = { id, ...made };
      const box = document.querySelector('#rs-md-text');
      if (box) box.textContent = made.text;
    } catch {
      // 못 읽으면 화면에 있는 것으로 만든 글을 그대로 둔다
    }
  }
  // 분야 칸은 따로 그리는 화면이다(ui/field.js). 칸 줄만 함께 쓴다
  const tabs = (on = tab) => `<div class="rs-tabs" role="group" aria-label="보기">` + [...(typeof field === 'undefined' ? [] : [['field', '분야', (state.fields || []).length]]), ['shelf', '결과물 선반', shelfRows('').length], ['store', '지식 창고', loaded ? notes.length : marks().kept.length]]
    .map(([k, name, count]) => `<button type="button" data-action="results-op" data-value="tab" data-id="${k}" aria-pressed="${on === k}">${name} <small>${n(count)}</small></button>`).join('') + `</div>`;
  function page() {
    const head = `<div class="of-page rs-page" id="office">` +
      pageHead('결과물', '끝난 일을 확인하고, 남길 것은 지식 창고로 넘깁니다', '<button type="button" class="light" data-action="office-op" data-value="close">작업실로 돌아가기</button>');
    if (openJob() || openTalk()) return head + `<div id="rs-body">${body()}</div></div>`;
    return head +
      `<div class="rs-top">${tabs()}<input id="rs-find" type="search" maxlength="100" autocomplete="off" aria-label="${tab === 'store' ? '지식 창고에서 찾기' : '결과물 찾기'}" placeholder="제목·내용·비서 이름으로 찾기" value="${h(find)}"></div>` +
      `<div id="rs-body">${body()}</div></div>`;
  }
  // 찾는 말을 적는 동안에는 목록만 바꾼다(칸을 다시 그리면 커서가 달아난다)
  function input(el) {
    if (el?.id !== 'rs-find') return;
    find = el.value;
    chosen.clear();
    const box = document.querySelector('#rs-body');
    if (box) box.innerHTML = body();
  }
  const redraw = () => { if (here() && !modal.open) render(); };
  const show = (to) => { tab = to === 'store' ? 'store' : 'shelf'; find = ''; open = null; md = null; talk = null; handed = null; chosen.clear(); };
  const sure = (title, text, yes, id) => dialog(title, `${text}<div class="actions"><button type="button" class="light" data-action="close">그대로 두기</button>${op('지우기', yes, id, 'primary')}</div>`);
  // 결과물 화면이면 그 화면을, 업무함에서 눌렀으면 업무 화면을 다시 그린다
  const paint = () => { if (here()) render(); else if (mode === 'jobs' && typeof draw === 'function' && typeof jobForm !== 'undefined' && !jobForm && !modal.open) draw(); };
  async function after(text, wait = false) {
    chosen.clear();
    if (modal.open) modal.close();
    await load();
    if (text) toast(text);
    paint();
    // 연결해 둔 옵시디언 폴더에는 넘긴 글이 저절로 들어간다
    return typeof vaultDiskSync === 'function' ? (wait ? await vaultDiskSync() : void vaultDiskSync()) : 0;
  }
  // 넘긴 뒤: 넘겼다는 말에 옵시디언에도 들어갔는지를 붙이고, 못 넣었으면 그 자리에 단추를 보인다
  // 함께 완료 확정된 업무를 화면의 목록에도 적는다(서버에 다시 묻지 않는다). 몇 건인지 돌려준다
  function closed(got) {
    const done = new Set(got.closed || []);
    for (const j of state.jobs) if (done.has(j.id)) { j.lifecycle = 'closed'; j.closed_at = now(); }
    if (done.size && Array.isArray(state.care)) state.care = state.care.filter((c) => !(c.kind === 'review' && done.has(c.id)));
    return done.size;
  }
  async function afterKeep(got, keys) {
    if (!got.kept) { handed = null; return void (await after('넘긴 글이 없습니다.')); }
    handed = { count: got.kept, keys, failed: false, closed: closed(got) };
    const on = disk() === 'on';
    await after(`지식 창고로 ${n(got.kept)}건을 넘겼습니다.` + (on || disk() === 'none' ? '' : ' ' + handNote()), on);
    if (!on || !handed) return;
    // 넘기기 전에 돌던 넣기가 끝난 것이면 방금 넘긴 글이 빠져 있다. 한 번 더 넣는다
    if (!handPut() && typeof vaultDiskSync === 'function') await vaultDiskSync();
    if (!handed) return;
    // 허락이 풀리거나 폴더를 못 찾으면 넣지 못했다고 알린다(까닭은 ui/vault.js가 따로 알린다)
    handed.failed = !handPut();
    paint();
  }
  // 이어 갈 글: 업무의 최종 보고 · 의논의 결론 · 지식 창고의 글. 예) base('7') → { ref: { job: 7 }, label: '업무 #7', title: '지원 조사', text: '…' }
  async function base(id) {
    const [, kind, num] = /^(?:(room|note)-)?(\d+)$/.exec(id || '') || [], n = Number(num);
    if (kind === 'room') {
      const d = talk?.id === n ? talk : await api('debate', { action: 'get', id: n }), labels = d?.conclusion?.labels || {};
      return d && { ref: { room: n }, label: '의논 #' + n, title: d.title, text: ['recommendation', 'summary', 'agreement', 'dissent', 'pending'].filter((k) => d.report?.[k]).map((k) => (labels[k] || k) + ': ' + d.report[k]).join('\n\n') };
    }
    if (kind === 'note') {
      const got = await api('knowledge', { action: 'get', id: n });
      return got && { ref: { note: n }, label: '지식 창고', title: got.title, text: got.text };
    }
    const j = state.jobs.find((x) => x.id === n);
    return j?.final ? { ref: { job: n }, label: '업무 #' + n, title: resultsKind(j.title)[1], text: j.final } : null;
  }
  async function click(btn) {
    const { value, id } = btn.dataset, key = keyOf(id), room = typeof key === 'string' ? Number(key.slice(5)) : null, num = room ?? Number(id);
    try {
      if (value === 'tab' && (id === 'field' || !here())) {
        history.replaceState(null, '', location.pathname + (id === 'field' ? '#field' : '#results'));
        if (id !== 'field') show(id);
        return switchBoard(id === 'field' ? 'field' : 'office');
      }
      if (value === 'tab') { show(id); return render(); }
      if (value === 'said-close') { handed = null; return paint(); }
      if (value === 'back') chosen.clear();
      if (value === 'back') { open = null; md = null; talk = null; return render(); }
      if (value === 'view' && room) {
        open = key;
        md = null;
        if (talk?.id !== room) talk = null;
        render();
        return void loadTalk(room);
      }
      if (value === 'view') {
        open = num;
        md = null;
        render();
        return void loadNote(num);
      }
      // 업무 화면의 ‘결과물에서 보기’: 결과물 화면으로 가서 그 글을 연다
      if (value === 'goto') {
        history.replaceState(null, '', location.pathname + '#results');
        show(kept(num) ? 'store' : 'shelf');
        switchBoard('office');
        return click({ dataset: { value: 'view', id: String(num) } });
      }
      if (value === 'obsidian') {
        const j = state.jobs.find((x) => x.id === num), path = (md?.id === num ? md : vaultMake(j)).path.replace(/\.md$/, '');
        return void (location.href = 'obsidian://open?vault=' + encodeURIComponent(vaultDir?.name || '') + '&file=' + encodeURIComponent(path));
      }
      if (value === 'next' || value === 'next-post') {
        const from = await base(id);
        if (!from) return;
        if (modal.open) modal.close();
        handed = null;
        return ask.open(value === 'next' ? '' : `‘${[...from.title.replace(/^지식 · /, '')].slice(0, 60).join('')}’ 내용으로 SNS 글 써 줘`, value === 'next' ? { from } : { from, end: 'post', talk: false, long: false });
      }
      if (value === 'room') {
        history.replaceState(null, '', location.pathname + '#debate');
        switchBoard('debate');
        if (typeof openDebateFromBoard === 'function') await openDebateFromBoard(num);
        return;
      }
      if (value === 'open') {
        pick = num;
        mobileDetail = true;
        history.replaceState(null, '', location.pathname + '#jobs');
        return switchBoard('jobs');
      }
      if (value === 'file') {
        pick = num;
        return await handleFileAction({ dataset: { value: 'locate-file', id: btn.dataset.file } });
      }
      if (value === 'rest-picked') {
        // 한 번에 50건까지 보내므로 나눠 보낸다
        const ids = storeRows().filter((r) => chosen.has(r.id) && !r.off).map((r) => r.id);
        for (let i = 0; i < ids.length; i += 50) if (!(await api('knowledge', { action: 'set', ids: ids.slice(i, i + 50), off: true }))) return;
        return await after(ids.length ? `${n(ids.length)}건을 비서들이 더는 참고하지 않습니다. 글은 그대로 있습니다.` : '이미 참고하지 않는 글입니다.');
      }
      if (['pick-all', 'pick-old', 'pick-read'].includes(value)) {
        const store = tab === 'store', rows = store ? storeRows() : shelfRows(), keyFor = (r) => (store ? r.id : r.k);
        const want = value === 'pick-all' ? rows : value === 'pick-read' ? rows.filter((r) => r.kind === '옵시디언' && !r.off) : rows.filter((r) => (store ? !r.used : r.at && now() - r.at > old));
        const all = want.length > 0 && want.every((r) => chosen.has(keyFor(r)));
        chosen.clear();
        if (!all) want.forEach((r) => chosen.add(keyFor(r)));
        return render();
      }
      if (value === 'drop-picked' || value === 'remove-picked') {
        const store = value === 'remove-picked', count = (store ? storeRows() : shelfRows()).filter((r) => chosen.has(store ? r.id : r.k)).length;
        if (!count) return;
        return sure(store ? '지식 창고에서 지우기' : '결과물 지우기', store
          ? `<p>고른 <b>${n(count)}건</b>을 지식 창고에서 지웁니다. 이음에 넣어 둔 글이 지워지고, 비서들이 더는 참고하지 않습니다.</p><p class="of-tip">업무 기록은 일감의 업무함에 남습니다. 옵시디언에 이미 넣은 글은 그대로 있습니다.</p>`
          : `<p>고른 <b>${n(count)}건</b>을 결과물 선반에서 지웁니다. 지식 창고에 넣지 않으며, 비서들이 다음 일에 참고하지 않습니다.</p><p class="of-tip">업무 기록은 일감의 업무함에, 의논 기록은 의논방에 남고, 아래 ‘지운 결과물’에서 되돌릴 수 있습니다.</p>`,
          store ? 'remove-picked-yes' : 'drop-picked-yes', '');
      }
      if (value === 'drop-picked-yes') {
        const keys = shelfRows().filter((r) => chosen.has(r.k)).slice(0, 50).map((r) => r.k);
        const got = keys.length && (await api('knowledge', { action: 'drop', ...pack(keys) }));
        if (got) closed(got);
        return got ? await after(`결과물 선반에서 ${n(got.dropped)}건을 지웠습니다.`) : undefined;
      }
      if (value === 'remove-picked-yes') {
        const ids = storeRows().filter((r) => chosen.has(r.id)).slice(0, 50).map((r) => r.id);
        const got = ids.length && (await api('knowledge', { action: 'remove', ids }));
        return got ? await after(`지식 창고에서 ${n(got.removed)}건을 지웠습니다.`) : undefined;
      }
      if (value === 'keep' || value === 'keep-all' || value === 'keep-picked') {
        const keys = value === 'keep' ? [key] : shelfRows().filter((r) => value === 'keep-all' || chosen.has(r.k)).slice(0, 50).map((r) => r.k);
        if (!keys.length) return;
        const got = await api('knowledge', { action: 'keep', ...pack(keys) });
        if (!got) return;
        return await afterKeep(got, keys);
      }
      if (value === 'drop') {
        const r = shelfRows('').find((x) => x.k === key);
        return sure('결과물 지우기', `<p><b>${h(r?.title || '이 결과물')}</b>을(를) 결과물 선반에서 지웁니다. 지식 창고에 넣지 않으며, 비서들이 다음 일에 참고하지 않습니다.</p>` +
          `<p class="of-tip">${room ? '의논 기록은 의논방에 남고' : '업무 기록은 일감의 업무함에 남고'}, 아래 ‘지운 결과물’에서 되돌릴 수 있습니다.</p>`, 'drop-yes', key);
      }
      if (value === 'drop-yes') {
        const got = await api('knowledge', { action: 'drop', ...(room ? { room } : { job: num }) });
        if (!got) return;
        closed(got);
        if (open === key) { open = null; md = null; talk = null; }
        return await after('결과물 선반에서 지웠습니다.');
      }
      if (value === 'restore') return (await api('knowledge', { action: 'restore', ...(room ? { room } : { job: num }) })) && (await after('결과물 선반으로 되돌렸습니다.'));
      if (value === 'read') {
        // 업무에서 온 글은 대화와 옵시디언 글을 함께 보인다
        const mine = storeRows('').find((x) => x.id === num)?.job;
        if (mine && state.jobs.some((j) => j.id === mine)) return click({ dataset: { value: 'view', id: String(mine) } });
        const got = await api('knowledge', { action: 'get', id: num });
        if (!got) return;
        return dialog(h(got.title), `<div class="kn"><p class="of-none">${h(got.from)}${got.off ? ' · 비서가 참고하지 않는 글' : ''}</p><pre class="kn-text">${h(got.text)}</pre>` +
          `<div class="actions"><button type="button" class="light" data-action="close">닫기</button>${op('이어서 맡기기', 'next', 'note-' + num)}${op('SNS 글로 만들기', 'next-post', 'note-' + num)}</div></div>`);
      }
      if (value === 'remove') {
        const r = storeRows('').find((x) => x.id === num);
        return sure('지식 창고에서 지우기', `<p><b>${h(r?.title || '이 글')}</b>을(를) 지식 창고에서 지웁니다. 이음에 넣어 둔 글이 지워지고, 비서들이 더는 참고하지 않습니다.</p>` +
          `<p class="of-tip">${r?.job ? '업무 기록은 일감의 업무함에 남습니다. ' : r?.room ? '의논 기록은 의논방에 남습니다. ' : ''}옵시디언에 이미 넣은 글은 그대로 있으니, 필요하면 옵시디언에서 지우세요.</p>`, 'remove-yes', num);
      }
      if (value === 'remove-yes') return (await api('knowledge', { action: 'remove', id: num })) && (await after('지식 창고에서 지웠습니다.'));
    } catch (e) {
      error(e.message);
    }
  }
  // ‘비서가 참고’ 표시를 바꾼다
  async function use(id, on) {
    try {
      if (await api('knowledge', { action: 'set', id, off: !on })) await after('');
    } catch (e) {
      error(e.message);
    }
  }
  const reset = () => { notes = []; gone = []; sum = null; loaded = false; own = null; talk = null; handed = null; tab = 'shelf'; find = ''; open = null; md = null; };
  // 넘긴 의논의 글: 옵시디언 폴더에 넣을 때 쓴다(ui/vault.js). 예) [{ id: 12, room: 3, title: '봄 행사 날짜', at: 1798000000 }]
  const keptTalks = () => notes.filter((x) => x.source === 'debate' && !x.off).map((x) => ({ id: x.id, room: Number(x.ref), title: x.title, at: x.at }));
  // count: 아직 결과물 선반에 있는 건수. 작업실 선반·메뉴·지금 할 일·결과물 탭이 모두 이 수를 쓴다.
  return { page, tabs, load, ready, kept, where, mark, keptTalks, link: linkView, isLoaded: () => loaded, input, click, use, choose, show, redraw, reset, count: () => shelfRows('').length };
})();
document.addEventListener('change', (e) => {
  const el = e?.target;
  if (el?.matches?.('[data-res-use]')) results.use(Number(el.dataset.resUse), el.checked);
  if (el?.matches?.('[data-res-pick]')) results.choose(el.dataset.resPick, el.checked);
});
