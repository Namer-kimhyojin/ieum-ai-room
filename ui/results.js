// 결과물(화면): 결과물 선반과 지식 창고.
// 결과물 선반 — 끝난 일의 최종 결과물을 확인하고, 남길 것은 지식 창고로 넘기고 필요 없는 것은 지운다.
// 지식 창고 — 넘긴 글과 옵시디언 연결을 확인하고, 글을 지우거나 비서가 참고할지 정한다.
// 결과물 하나를 열면 — 비서들이 주고받은 일을 대화방처럼 차례로 보이고, 최종 결과물은 옵시디언 글(md)로 보인다.
// 넘긴 글만 비서가 새 업무에서 읽고, 옵시디언 폴더에도 넘긴 글만 들어간다(worker/knowledge.js).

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
// 결과물 선반: 최종 보고가 나왔고, 아직 넘기지도 지우지도 않은 업무. 새 것부터.
// 예) resultsShelf([{ id: 7, title: '안내문', results: { duet: '끝' }, final: '토요일 2시', result_files: { final: 24 } }], [], [])
//   → [{ n: 7, kind: '업무', title: '안내문', who: ['duet'], text: '토요일 2시', wait: false, files: [{ id: 24, label: '최종 파일' }] }]
function resultsShelf(jobs, notes, gone, q = '') {
  const seen = new Set([...(notes || []).filter((x) => x.source === 'job').map((x) => Number(x.ref)), ...(gone || []).map((x) => Number(x.job))]);
  return (jobs || []).filter((j) => j.final && !j.delivery_test && !seen.has(j.id)).map((j) => {
    const [kind, title] = resultsKind(j.title), who = Object.keys(j.results || {});
    const files = Object.entries(j.result_files || {}).sort(([a], [b]) => (b === 'final') - (a === 'final'))
      .map(([k, id]) => ({ id, label: k === 'final' ? '최종 파일' : (names[k] || k) + ' 파일' }));
    return { n: j.id, kind, title, who, at: j.created_at || 0, text: resultsLine(j.final), wait: j.lifecycle === 'awaiting_review', files,
      hay: [title, j.final, '#' + j.id, ...who.map((k) => names[k] || k)].join(' ') };
  }).filter((r) => resultsHas(r.hay, q)).sort((a, b) => b.at - a.at || b.n - a.n);
}
// 지식 창고의 글: 선반에서 넘긴 업무의 보고와, 옵시디언에서 읽어 온 글.
// 예) resultsStore([{ id: 3, source: 'job', ref: '7', title: '안내문', from: '업무 #7', used: 2, off: false }])
//   → [{ id: 3, job: 7, kind: '업무', title: '안내문', from: '업무 #7', used: 2, off: false }]
function resultsStore(notes, q = '') {
  return (notes || []).map((x) => {
    const mine = x.source === 'job', [kind, title] = mine ? resultsKind(x.title) : ['옵시디언', x.title];
    return { id: x.id, job: mine ? Number(x.ref) : null, kind, title, from: x.from || '', used: x.used || 0, off: !!x.off, at: x.at || 0 };
  }).filter((r) => resultsHas(r.title + ' ' + r.from + (r.job ? ' #' + r.job : ''), q));
}
// 대화방: 한 업무에서 오간 말을 차례대로. 나(부탁) → 메인(나눠 맡김) → 비서들(결과) → 메인(최종 보고)
// 예) resultsTalk({ source: '안내문 써 줘', brief: { assignments: [{ role: 'duet', task: '초안' }] }, results: { duet: '초안입니다' }, final: '보고' })
//   → [{ who: 'owner', kind: '부탁', text: '안내문 써 줘' }, { who: 'main', kind: '나눠 맡김', tasks: [{ role: 'duet', task: '초안' }] }, { who: 'duet', kind: '결과', text: '초안입니다' }, { who: 'main', kind: '최종 보고', text: '보고' }]
function resultsTalk(j) {
  const out = [], asked = String(j?.source ?? '').trim(), roles = Object.keys(j?.results || {});
  if (asked) out.push({ who: 'owner', kind: '부탁', text: asked });
  const tasks = (j?.brief?.assignments || []).filter((a) => roles.includes(a.role) && String(a.task || '').trim()).map((a) => ({ role: a.role, task: String(a.task).trim() }));
  if (tasks.length) out.push({ who: 'main', kind: '나눠 맡김', tasks });
  for (const k of roles) if (j.results[k]) out.push({ who: k, kind: '결과', text: j.results[k] });
  if (j?.final) out.push({ who: 'main', kind: '최종 보고', text: j.final });
  return out;
}
const results = (() => {
  let notes = [], gone = [], sum = null, loaded = false, tab = 'shelf', find = '', waiting = null, open = null, md = null;
  // 정리: 여러 건을 골라 한꺼번에 넘기거나 지운다. 선반에서는 업무 번호, 지식 창고에서는 글 번호를 담는다.
  const chosen = new Set(), old = 30 * 86400;
  const n = (x) => Number(x).toLocaleString('ko-KR');
  const op = (label, value, id = '', cls = 'light', more = '') => `<button type="button" class="${cls}" data-action="results-op" data-value="${value}"${id === '' ? '' : ` data-id="${id}"`}${more}>${label}</button>`;
  const here = () => mode === 'office' && location.hash === '#results';
  const keptIds = () => new Set(notes.filter((x) => x.source === 'job').map((x) => Number(x.ref)));
  const kept = (id) => keptIds().has(Number(id));
  async function load() {
    const got = await api('knowledge', { action: 'list' });
    if (!got) return false;
    notes = got.notes || [];
    gone = got.gone || [];
    sum = got.summary;
    loaded = true;
    return true;
  }
  // 옵시디언에 넣기 전에(ui/vault.js) 무엇을 넘겼는지 알아야 한다. 한 번만 읽고, 읽는 중이면 함께 기다린다.
  const ready = () => (loaded ? Promise.resolve(true) : (waiting ||= load().finally(() => { waiting = null; })));
  const shelfRows = (q = find) => resultsShelf(state.jobs, notes, gone, q), storeRows = (q = find) => resultsStore(notes, q);
  const disk = () => (typeof vaultDisk === 'undefined' ? 'none' : vaultDisk);
  const stamp = (r) => '#' + String(r.n).padStart(3, '0') + (r.at ? ' · ' + time(r.at) : '') + (r.who.length ? ' · ' + r.who.map((k) => names[k] || k).join('·') : '');
  const tick = (id, title) => `<input type="checkbox" class="rs-tick" data-res-pick="${id}" aria-label="${h(title)} 고르기"${chosen.has(id) ? ' checked' : ''}>`;
  // 정리 줄: 고르는 지름길과, 고른 것에 할 일
  function bulk() {
    const store = tab === 'store', rows = store ? storeRows() : shelfRows(), ids = rows.map((r) => (store ? r.id : r.n));
    const picked = ids.filter((id) => chosen.has(id)).length;
    const aged = store ? rows.filter((r) => !r.used).length : rows.filter((r) => r.at && now() - r.at > old).length;
    const quick = op(picked === ids.length ? '고르기 풀기' : '모두 고르기', 'pick-all', '', 'flat') +
      (aged ? op(store ? `쓰인 적 없는 글 ${n(aged)}건 고르기` : `30일 넘은 것 ${n(aged)}건 고르기`, 'pick-old', '', 'flat') : '');
    const acts = picked ? `<b>고른 ${n(picked)}건</b>` + (store ? '' : op('지식 창고로 넘기기', 'keep-picked', '', 'primary')) + op('지우기', store ? 'remove-picked' : 'drop-picked')
      : store ? '<span>정리할 글을 고르세요</span>' : op('모두 넘기기', 'keep-all');
    return `<div class="rs-quick"><span>${find ? '찾은 ' : ''}${n(rows.length)}건</span>${quick}</div><div class="rs-acts">${acts}</div>`;
  }
  const rebulk = () => { const box = document.querySelector('#rs-bulk'); if (box) box.innerHTML = bulk(); };
  function choose(id, on) {
    if (on) chosen.add(id); else chosen.delete(id);
    rebulk();
  }
  function shelfView() {
    const rows = shelfRows(), all = find ? shelfRows('').length : rows.length;
    const row = (r) => `<li class="rs-row">${tick(r.n, r.title)}<div class="rs-main"><p class="rs-meta"><span class="of-kind">${r.kind}</span><small>${h(stamp(r))}</small></p>` +
      `<h3>${h(r.title)}</h3>${r.text ? `<p class="rs-text">${h(r.text)}</p>` : ''}</div>` +
      `<div class="rs-acts">${op('확인', 'view', r.n)}${r.files.slice(0, 2).map((f) => op(h(f.label), 'file', r.n, 'light', ` data-file="${Number(f.id)}"`)).join('')}` +
      `${op('지식 창고로 넘기기', 'keep', r.n, 'primary')}${op('지우기', 'drop', r.n, 'flat')}</div></li>`;
    const lost = gone.length ? `<details class="rs-gone"><summary>지운 결과물 ${n(gone.length)}건</summary><ul>${gone.map((g) => `<li><span>${h(resultsKind(g.title)[1])}</span>${op('되돌리기', 'restore', g.job, 'flat')}</li>`).join('')}</ul></details>` : '';
    return `<section class="rs-sec" aria-label="결과물 선반"><p class="rs-how">끝난 일이 여기에 놓입니다. 남길 것은 <b>지식 창고로 넘기고</b>, 필요 없는 것은 지우세요. 넘긴 글만 비서들이 다음 일에 참고합니다.</p>` +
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
    const send = (r) => (r.job && disk() !== 'on' && disk() !== 'none' && typeof vaultCan === 'function' && vaultCan() && state.jobs.some((j) => j.id === r.job) ? vaultButton('옵시디언으로 보내기', 'send', r.job) : '');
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
  const openJob = () => (open ? state.jobs.find((j) => j.id === open) : null);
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
  function detailView(j) {
    const [kind, title] = resultsKind(j.title), who = Object.keys(j.results || {}), has = kept(j.id);
    return `<section class="rs-detail" aria-label="${h(title)}"><div class="rs-detail-head">${op('목록으로', 'back', '', 'flat')}<div><p class="rs-meta"><span class="of-kind">${kind}</span>` +
      `${has ? '<span class="state is-ok">지식 창고에 있음</span>' : ''}<small>${h(stamp({ n: j.id, at: j.created_at, who }))}</small></p><h2>${h(title)}</h2></div>` +
      `<div class="rs-acts">${has ? '' : op('지식 창고로 넘기기', 'keep', j.id, 'primary') + op('지우기', 'drop', j.id, 'flat')}${op('업무함에서 열기', 'open', j.id, 'flat')}</div></div>` +
      `<div class="rs-two">${talkView(j)}${mdView(j)}</div></section>`;
  }
  const body = () => { const j = openJob(); return j ? detailView(j) : tab === 'store' ? storeView() : shelfView(); };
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
  const tabs = () => `<div class="rs-tabs" role="group" aria-label="보기">` + [['shelf', '결과물 선반', shelfRows('').length], ['store', '지식 창고', notes.length]]
    .map(([k, name, count]) => `<button type="button" data-action="results-op" data-value="tab" data-id="${k}" aria-pressed="${tab === k}">${name} <small>${n(count)}</small></button>`).join('') + `</div>`;
  function page() {
    const head = `<div class="of-page rs-page" id="office">` +
      pageHead('결과물', '끝난 일을 확인하고, 남길 것은 지식 창고로 넘깁니다', '<button type="button" class="light" data-action="office-op" data-value="close">작업실로 돌아가기</button>');
    if (openJob()) return head + `<div id="rs-body">${body()}</div></div>`;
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
  const show = (to) => { tab = to === 'store' ? 'store' : 'shelf'; find = ''; open = null; md = null; chosen.clear(); };
  const sure = (title, text, yes, id) => dialog(title, `${text}<div class="actions"><button type="button" class="light" data-action="close">그대로 두기</button>${op('지우기', yes, id, 'primary')}</div>`);
  async function after(text) {
    chosen.clear();
    if (modal.open) modal.close();
    await load();
    if (text) toast(text);
    if (here()) render();
    // 연결해 둔 옵시디언 폴더에는 넘긴 글이 저절로 들어간다
    if (typeof vaultDiskSync === 'function') vaultDiskSync();
  }
  async function click(btn) {
    const { value, id } = btn.dataset, num = Number(id);
    try {
      if (value === 'tab') { show(id); return render(); }
      if (value === 'back') chosen.clear();
      if (value === 'back') { open = null; md = null; return render(); }
      if (value === 'view') {
        open = num;
        md = null;
        render();
        return void loadNote(num);
      }
      if (value === 'obsidian') {
        const j = state.jobs.find((x) => x.id === num), path = (md?.id === num ? md : vaultMake(j)).path.replace(/\.md$/, '');
        return void (location.href = 'obsidian://open?vault=' + encodeURIComponent(vaultDir?.name || '') + '&file=' + encodeURIComponent(path));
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
      if (value === 'pick-all' || value === 'pick-old') {
        const store = tab === 'store', rows = store ? storeRows() : shelfRows(), key = (r) => (store ? r.id : r.n);
        const want = value === 'pick-all' ? rows : rows.filter((r) => (store ? !r.used : r.at && now() - r.at > old));
        const all = want.length > 0 && want.every((r) => chosen.has(key(r)));
        chosen.clear();
        if (!all) want.forEach((r) => chosen.add(key(r)));
        return render();
      }
      if (value === 'drop-picked' || value === 'remove-picked') {
        const store = value === 'remove-picked', count = (store ? storeRows() : shelfRows()).filter((r) => chosen.has(store ? r.id : r.n)).length;
        if (!count) return;
        return sure(store ? '지식 창고에서 지우기' : '결과물 지우기', store
          ? `<p>고른 <b>${n(count)}건</b>을 지식 창고에서 지웁니다. 이음에 넣어 둔 글이 지워지고, 비서들이 더는 참고하지 않습니다.</p><p class="of-tip">업무 기록은 일감의 업무함에 남습니다. 옵시디언에 이미 넣은 글은 그대로 있습니다.</p>`
          : `<p>고른 <b>${n(count)}건</b>을 결과물 선반에서 지웁니다. 지식 창고에 넣지 않으며, 비서들이 다음 일에 참고하지 않습니다.</p><p class="of-tip">업무 기록은 일감의 업무함에 남고, 아래 ‘지운 결과물’에서 되돌릴 수 있습니다.</p>`,
          store ? 'remove-picked-yes' : 'drop-picked-yes', '');
      }
      if (value === 'drop-picked-yes') {
        const jobs = shelfRows().filter((r) => chosen.has(r.n)).slice(0, 50).map((r) => r.n);
        const got = jobs.length && (await api('knowledge', { action: 'drop', jobs }));
        return got ? await after(`결과물 선반에서 ${n(got.dropped)}건을 지웠습니다.`) : undefined;
      }
      if (value === 'remove-picked-yes') {
        const ids = storeRows().filter((r) => chosen.has(r.id)).slice(0, 50).map((r) => r.id);
        const got = ids.length && (await api('knowledge', { action: 'remove', ids }));
        return got ? await after(`지식 창고에서 ${n(got.removed)}건을 지웠습니다.`) : undefined;
      }
      if (value === 'keep' || value === 'keep-all' || value === 'keep-picked') {
        const jobs = value === 'keep' ? [num] : shelfRows().filter((r) => value === 'keep-all' || chosen.has(r.n)).slice(0, 50).map((r) => r.n);
        if (!jobs.length) return;
        const got = await api('knowledge', { action: 'keep', jobs });
        if (!got) return;
        return await after(got.kept ? `지식 창고로 ${n(got.kept)}건을 넘겼습니다.` : '넘긴 글이 없습니다.');
      }
      if (value === 'drop') {
        const r = shelfRows('').find((x) => x.n === num);
        return sure('결과물 지우기', `<p><b>${h(r?.title || '이 결과물')}</b>을(를) 결과물 선반에서 지웁니다. 지식 창고에 넣지 않으며, 비서들이 다음 일에 참고하지 않습니다.</p>` +
          `<p class="of-tip">업무 기록은 일감의 업무함에 남고, 아래 ‘지운 결과물’에서 되돌릴 수 있습니다.</p>`, 'drop-yes', num);
      }
      if (value === 'drop-yes') {
        if (!(await api('knowledge', { action: 'drop', job: num }))) return;
        if (open === num) { open = null; md = null; }
        return await after('결과물 선반에서 지웠습니다.');
      }
      if (value === 'restore') return (await api('knowledge', { action: 'restore', job: num })) && (await after('결과물 선반으로 되돌렸습니다.'));
      if (value === 'read') {
        // 업무에서 온 글은 대화와 옵시디언 글을 함께 보인다
        const mine = storeRows('').find((x) => x.id === num)?.job;
        if (mine && state.jobs.some((j) => j.id === mine)) return click({ dataset: { value: 'view', id: String(mine) } });
        const got = await api('knowledge', { action: 'get', id: num });
        if (!got) return;
        return dialog(h(got.title), `<div class="kn"><p class="of-none">${h(got.from)}${got.off ? ' · 비서가 참고하지 않는 글' : ''}</p><pre class="kn-text">${h(got.text)}</pre>` +
          `<div class="actions"><button type="button" class="light" data-action="close">닫기</button></div></div>`);
      }
      if (value === 'remove') {
        const r = storeRows('').find((x) => x.id === num);
        return sure('지식 창고에서 지우기', `<p><b>${h(r?.title || '이 글')}</b>을(를) 지식 창고에서 지웁니다. 이음에 넣어 둔 글이 지워지고, 비서들이 더는 참고하지 않습니다.</p>` +
          `<p class="of-tip">${r?.job ? '업무 기록은 일감의 업무함에 남습니다. ' : ''}옵시디언에 이미 넣은 글은 그대로 있으니, 필요하면 옵시디언에서 지우세요.</p>`, 'remove-yes', num);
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
  const reset = () => { notes = []; gone = []; sum = null; loaded = false; tab = 'shelf'; find = ''; open = null; md = null; };
  return { page, load, ready, kept, link: linkView, isLoaded: () => loaded, input, click, use, choose, show, redraw, reset, count: () => shelfRows('').length };
})();
document.addEventListener('change', (e) => {
  const el = e?.target;
  if (el?.matches?.('[data-res-use]')) results.use(Number(el.dataset.resUse), el.checked);
  if (el?.matches?.('[data-res-pick]')) results.choose(Number(el.dataset.resPick), el.checked);
});
