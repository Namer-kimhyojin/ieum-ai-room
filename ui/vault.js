// 업무함에서 글 속까지 찾기, 이어진 업무, 옵시디언으로 보내기, 전체 받기.
// 글은 shared/vault-note.js가, 분야와 첫 화면은 shared/vault-shape.js가 만들고, 화면에 없는 것(정리한 문서의 원문, 파일 이름, 올린 글)은 서버 worker/vault.js가 준다.
// 단추는 data-vault 속성만 쓴다(ui/care.js와 같은 방식).

// ── 찾기 ──
// 어디서 찾았는지 한 줄로 보여 준다. 예) ‘가온홀’ → 듀엣 결과 · …장소는 가온홀 2층이고…
const vaultLower = (s) => String(s ?? '').normalize('NFC').toLowerCase();
const vaultSeen = new WeakMap();
function vaultFields(j) {
  // 체험판은 업무를 그 자리에서 고치므로 기억해 두지 않는다.
  if (DEMO || !vaultSeen.has(j)) vaultSeen.set(j, [
    ['최종 보고', j.final], ...Object.entries(j.results).map(([k, text]) => [names[k] + ' 결과', text]),
    ['처음 맡긴 글', j.source], ['요청 사항', ownWords(j.brief?.request)], ['고쳐 달라고 한 내용', j.feedback],
    ...(j.deliverables || []).map((d) => [d.label + ' 대신 낸 글', d.fallback_text]),
  ].filter(([, text]) => text).map(([where, text]) => ({ where, text: String(text).normalize('NFC'), low: vaultLower(text) })));
  return vaultSeen.get(j);
}
function vaultSnip({ where, text, low }, word) {
  // 소문자로 바꾸면 길이가 달라지는 글자가 드물게 있다. 그때는 앞부분을 보인다.
  const at = low.length === text.length ? low.indexOf(word) : -1, flat = (s, start) => ((start ? '\n' : '') + s).replace(/\*\*|`/g, '').replace(/\n\s*(?:#{1,6}|[-*>])\s+/g, ' ').replace(/[\s|]+/g, ' ');
  if (at < 0) return { where, before: flat(text.slice(0, 60), true).trimStart(), word: '', after: '' };
  const from = Math.max(0, at - 14), end = at + word.length;
  return { where, before: from ? '…' + flat(text.slice(from, at)) : flat(text.slice(from, at), true).trimStart(), word: text.slice(at, end), after: flat(text.slice(end, end + 48)) + (end + 48 < text.length ? '…' : '') };
}
// 못 찾으면 null. 제목이나 번호로 찾았으면 {}, 글 속에서 찾았으면 { where, before, word, after }
function vaultFind(j, term, jobs = state.jobs) {
  const q = vaultLower(term).trim(), title = vaultLower(j.title);
  if (!q || title.includes(q)) return {};
  const number = /^#?(\d+)$/.exec(q)?.[1] ?? /^업무 ?#?(\d+)$/.exec(q)?.[1];
  if (number && Number(number) === j.id) return {};
  // 있는 업무의 번호를 적었으면 그 업무만 찾는다. 글마다 있는 숫자까지 찾지 않는다.
  if (number && (q[0] === '#' || jobs.some((x) => x.id === Number(number)))) return null;
  const fields = vaultFields(j), whole = fields.find((f) => f.low.includes(q));
  if (whole) return vaultSnip(whole, q);
  const words = q.split(/\s+/);
  if (words.length < 2 || !words.every((w) => title.includes(w) || fields.some((f) => f.low.includes(w)))) return null;
  const word = words.find((w) => !title.includes(w));
  return word ? vaultSnip(fields.find((f) => f.low.includes(word)), word) : {};
}
const vaultHit = (hit) => (hit?.where ? `<span class="job-hit"><b>${h(hit.where)}</b> ${h(hit.before)}${hit.word ? '<mark>' + h(hit.word) + '</mark>' : ''}${h(hit.after)}</span>` : '');

// ── 이어진 업무 ──
// 이전 업무와 고치는 중인 업무의 단추는 위쪽 칸에 이미 있다. 여기에는 나머지만 둔다.
function vaultLinked(j) {
  if (!canPost()) return '';
  const list = vaultLinks(j, state.jobs).filter((x) => x.why !== '이전 업무' && !(x.why === '고친 업무' && j.lifecycle === 'followup'));
  return list.length ? `<section class="jb-links"><h3>이어진 업무</h3><ul>${list.map((x) =>
    `<li><button type="button" class="flat" data-action="related" data-value="${x.id}"><small>${x.why} #${String(x.id).padStart(3, '0')}</small> <b>${h(x.title)}</b></button></li>`).join('')}</ul></section>` : '';
}
// 주소 끝의 #job-8로 그 업무를 바로 연다. 연 뒤에는 주소에서 지워, 새로 고쳐도 다른 업무를 가로채지 않는다.
const jobHash = /^#job-(\d{1,9})$/;
function vaultOpen(jobs) {
  const id = Number(jobHash.exec(location.hash)?.[1]);
  if (!id || DEMO) return;
  history.replaceState(null, '', location.pathname + location.search);
  if (!jobs.some((j) => j.id === id)) return toast('#' + id + ' 업무를 찾을 수 없습니다.');
  pick = id;
  term = '';
  filter = '전체';
  mobileDetail = true;
}

// ── 옵시디언으로 보내기 ──
const vaultRoom = () => (personalSite ? 'S' : 'C');
const vaultCan = () => isOwner() && !DEMO && !agentView;
const vaultPick = () => state.note_fields || {}; // 내가 고른 분야
const vaultMake = (j, extra) => vaultNote(j, { room: vaultRoom(), origin: location.origin, jobs: state.jobs, fields: vaultPick(), ask: ownWords(j.brief?.request), extra });
async function vaultLoad(ids) {
  const got = await api('vault', { ids });
  if (!got) throw Error(''); // 로그인이 풀렸다. 로그인 화면이 이미 떴으니 말을 더하지 않는다
  return new Map(got.items.map((x) => [x.id, x]));
}
const vaultGet = async (j) => vaultMake(j, (await vaultLoad([j.id])).get(j.id));
// 이 기기에서 보냈거나 파일로 받은 업무 번호. 다시 보낼 때 먼저 묻는 데만 쓴다.
const vaultKey = 'ieum-vault-sent';
function vaultSent(id, add) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(vaultKey)) || []; } catch {}
  if (!add) return list.includes(id);
  try { localStorage.setItem(vaultKey, JSON.stringify([...new Set(list.concat(id))])); } catch {}
}
let vaultShown = null; // 보낸 뒤 도움말을 보일 업무 번호
const vaultButton = (label, what, id, cls = 'light', note = '') => `<button type="button" class="${cls}" data-vault="${what}"${id ? ` data-id="${id}"` : ''}${note ? ` data-note="${h(note)}"` : ''}>${label}</button>`;
const vaultSend = (j) => (vaultCan() && !vaultAuto(j) ? vaultButton('옵시디언으로 보내기', 'send', j.id) : '');
function vaultHelp(j) {
  if (!vaultCan() || vaultShown !== j.id) return '';
  return `<section class="vault-help" role="status"><p><b>옵시디언이 열리면 새 글로 들어갑니다.</b> 열리지 않으면 아래 단추로 옮기세요.</p>
    <div class="row">${vaultButton('글 복사', 'copy', j.id)}${vaultButton('파일로 받기', 'file', j.id)}</div>
    ${vaultLack(shapeField(j, vaultPick()))}
    ${vaultDiskCan() && vaultDisk === 'off' ? `<p class="vault-lack">이 컴퓨터에서는 폴더를 한 번만 연결하면 누르지 않아도 들어갑니다.</p><div class="row">${vaultButton('옵시디언 폴더 연결', 'link')}</div>` : ''}
    <small>다른 기기에서 이미 보낸 업무라면 옵시디언에 같은 글이 하나 더 생길 수 있습니다.</small></section>`;
}
// ── 분야 고르기 ──
// 피클이 최종 보고에 적은 분야(없으면 제목으로 짐작한 것)가 먼저 골라져 있다. 바꾸면 내가 고른 것이 앞선다.
function vaultField(j) {
  if (!vaultCan()) return '';
  const now = shapeField(j, vaultPick()), list = [...new Set([...shapeFields, ...shapeUsed(state.jobs, vaultPick())])];
  return `<p class="vault-field"><label>옵시디언 분야 <select data-vault-field="${j.id}">${list.map((f) => `<option${f === now ? ' selected' : ''}>${h(f)}</option>`).join('')}<option value="+">직접 적기…</option>${vaultPick()[j.id] ? '<option value="-">피클이 정한 대로</option>' : ''}</select></label>${vaultAuto(j) ? '<span>옵시디언 폴더에 저절로 들어갑니다</span>' : vaultDisk === 'on' && j.final ? '<span>지식 창고로 넘긴 업무만 옵시디언 폴더에 저절로 들어갑니다. 이 글만 넣으려면 ‘옵시디언으로 보내기’를 누르세요</span>' : ''}</p>`;
}
async function vaultFieldSet(id, name) {
  if (name === '+') return dialog('분야 직접 적기', `<label class="jb-field"><b>분야 이름</b><input id="vault-field-name" maxlength="20" placeholder="예) 독서 모임"></label>
    <p class="vault-note">옵시디언에 이 이름의 모음 글이 생깁니다. 20자까지 적을 수 있습니다.</p>
    <div class="actions">${closeText('그만두기')}${vaultButton('이 분야로 정하기', 'field', id, 'primary')}</div>`);
  const got = await api('vault', { field: { id, name: name === '-' ? '' : name } });
  if (!got) return;
  state.note_fields = got.note_fields;
  if (modal.open) modal.close();
  if (mode === 'jobs' && !jobForm) draw();
  toast('분야를 ‘' + shapeField(state.jobs.find((x) => x.id === id), vaultPick()) + '’로 정했습니다.' + (vaultDisk === 'on' ? '' : vaultSent(id) ? ' 옵시디언에도 바꾸려면 다시 보내세요.' : ''));
  vaultDiskSync();
}
// ── 첫 화면과 분야 모음 ──
// 한 번만 보내면 표는 옵시디언이 채운다. 이 기기에서 보낸 것을 적어 두고, 아직 없는 것만 업무를 보낸 뒤에 권한다.
const vaultHubKey = 'ieum-vault-hub', vaultHomeName = '이음 홈';
function vaultHubs(add = []) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(vaultHubKey)) || []; } catch {}
  if (add.length) try { localStorage.setItem(vaultHubKey, JSON.stringify([...new Set(list.concat(add))])); } catch {}
  return list;
}
function vaultLack(field) {
  const had = vaultHubs(), lack = [vaultHomeName, field].filter((x) => !had.includes(x));
  return lack.length ? `<p class="vault-lack">처음 한 번만 보내면 업무가 저절로 모이는 글입니다.</p><div class="row">${lack.map((x) => vaultButton(h(x === vaultHomeName ? x : x + ' 모음') + ' 보내기', 'home-send', 0, 'light', x)).join('')}</div>` : '';
}
function vaultHomeDialog() {
  const { hubs } = shapeHome(state.jobs, vaultPick()), had = vaultHubs();
  const row = (x, what) => `<li><span>${h(x)}<small>${what}${had.includes(x) ? ' · 이 기기에서 보냄' : ''}</small></span>${vaultButton('보내기', 'home-send', 0, 'light', x)}</li>`;
  dialog('옵시디언 첫 화면', `<p>한 번만 보내 두면 됩니다. 그 뒤로 보내는 업무는 옵시디언이 표에 저절로 모읍니다.</p>
    <ul class="vault-notes">${row(vaultHomeName, '모든 업무와 확인이 필요한 것')}${hubs.map((x) => row(x.field, '이 분야의 업무와 지식 노트')).join('')}</ul>
    <p class="vault-note">표는 옵시디언 최신판에서 보입니다. 이 글들에 직접 적은 메모는 다시 보내면 지워집니다.</p>
    <div class="actions">${closeText('닫기')}${vaultButton('압축 파일로 모두 받기', 'home-zip', 0, 'primary')}</div>`);
}
// 누른 바로 그때 복사를 시작해야 한다. 글은 서버에서 받는 중이라도 된다(아이폰은 기다렸다 복사하면 막는다).
async function vaultCopy(making) {
  const text = making.then((x) => x.text);
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then((s) => new Blob([s], { type: 'text/plain' })) })]);
      return;
    } catch { await text; } // 글을 못 만든 것이면 그 까닭을 알린다
  }
  await navigator.clipboard.writeText(await text);
}
function vaultSave(name, data, type) {
  const link = document.createElement('a'), url = URL.createObjectURL(new Blob([data], { type }));
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const vaultLink = (path, again) => 'obsidian://new?file=' + encodeURIComponent(path.replace(/\.md$/, '')) + '&clipboard=true' + (again ? '&overwrite=true' : '');
async function vaultPush(j, again) {
  const making = vaultGet(j);
  making.catch(() => {});
  let copied = true;
  try { await vaultCopy(making); } catch { copied = false; }
  const { path } = await making;
  vaultShown = j.id;
  // 복사하지 못했으면 옵시디언을 열지 않는다. 다른 글이 들어가거나 빈 글이 덮어쓴다.
  if (copied) {
    vaultSent(j.id, true);
    location.href = vaultLink(path, again);
  }
  if (modal.open) modal.close();
  if (mode === 'jobs' && !jobForm) draw();
  if (!copied) toast('글을 복사하지 못했습니다. ‘파일로 받기’를 눌러 주세요.');
}

// ── 전체 받기 ──
const vaultRanges = { all: '전체', month: '최근 한 달', quarter: '최근 석 달', year: '올해' };
function vaultPicked(range, now = Date.now()) {
  const day = 86400, t = now / 1000, from = { month: t - 31 * day, quarter: t - 92 * day, year: Date.UTC(new Date(now + 9 * 3600_000).getUTCFullYear(), 0, 1) / 1000 - 9 * 3600 }[range] ?? 0;
  return state.jobs.filter((j) => j.created_at >= from);
}
function vaultDialog() {
  dialog('업무 전체 받기', `<p>업무마다 글 하나, 첫 화면과 분야 모음을 압축 파일 하나로 받습니다. 압축을 풀어 나온 <b>이음</b> 폴더를 옵시디언 보관함에 넣으세요. 컴퓨터에서 하는 것이 쉽습니다.</p>
    <label class="jb-field"><b>기간</b><select id="vault-range">${Object.entries(vaultRanges).map(([k, label]) => `<option value="${k}">${label} · ${vaultPicked(k).length}건</option>`).join('')}</select></label>
    <p class="vault-note">같은 이름의 글이 있으면 바꿔 넣을 때 옵시디언에서 고친 내용이 지워집니다. 첨부 파일은 이름만 들어갑니다.</p>
    <div class="actions">${vaultButton('압축 파일 받기', 'zip', 0, 'primary')}</div>`);
}
let vaultBusy = false;
async function vaultZip(range, say) {
  const jobs = vaultPicked(range), notes = [];
  if (!jobs.length) throw Error('이 기간에 등록한 업무가 없습니다.');
  for (let i = 0; i < jobs.length; i += 10) {
    say(i + ' / ' + jobs.length + '건 만드는 중');
    const some = jobs.slice(i, i + 10), extra = await vaultLoad(some.map((j) => j.id));
    for (const j of some) {
      notes.push(vaultMake(j, extra.get(j.id)));
      // 지식 노트는 비서마다의 글과 목차도 함께 넣는다
      if (knowledgeJob(j)) { const k = vaultStudy(j); notes.push(k.index, ...k.notes); }
    }
  }
  const { home, hubs } = shapeHome(state.jobs, vaultPick());
  notes.push(home, ...hubs);
  const encoder = new TextEncoder(), today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
  return { name: '이음-업무-' + vaultRoom() + '-' + today + '.zip', ids: jobs.map((j) => j.id), data: makeZip(notes.map(({ path, text }) => ({ name: path, data: encoder.encode(text) }))) };
}
async function vaultClick(b) {
  const what = b.dataset.vault, j = state.jobs.find((x) => x.id === Number(b.dataset.id));
  if (what === 'all') return vaultDialog();
  if (what === 'zip') {
    const made = await vaultZip($('#vault-range').value, (s) => (b.textContent = s));
    vaultSave(made.name, made.data, 'application/zip');
    vaultSent(made.ids, true);
    vaultHubs([vaultHomeName, ...shapeUsed(state.jobs, vaultPick())]);
    modal.close();
    return toast(made.ids.length + '건을 압축 파일로 받았습니다.');
  }
  if (what === 'link' || what === 'link-sure') return vaultDiskPick(what === 'link-sure');
  if (what === 'relink') return vaultDiskAllow();
  if (what === 'unlink') return vaultDiskOff();
  if (what === 'home') return vaultHomeDialog();
  if (what === 'home-send') {
    const made = shapeHome(state.jobs, vaultPick()), note = b.dataset.note === vaultHomeName ? made.home : made.hubs.find((x) => x.field === b.dataset.note);
    if (!note) throw Error('그 글을 찾을 수 없습니다. 새로고침하세요.');
    try { await vaultCopy(Promise.resolve(note)); } catch { return toast('글을 복사하지 못했습니다. 업무함 아래 ‘옵시디언 첫 화면’에서 압축 파일로 받아 주세요.'); }
    vaultHubs([b.dataset.note]);
    location.href = vaultLink(note.path, true);
    if (modal.open) vaultHomeDialog(); else if (mode === 'jobs' && !jobForm) draw();
    return;
  }
  if (what === 'home-zip') {
    const { home, hubs } = shapeHome(state.jobs, vaultPick()), encoder = new TextEncoder();
    vaultSave('이음-첫 화면.zip', makeZip([home, ...hubs].map(({ path, text }) => ({ name: path, data: encoder.encode(text) }))), 'application/zip');
    vaultHubs([vaultHomeName, ...hubs.map((x) => x.field)]);
    if (modal.open) modal.close();
    if (mode === 'jobs' && !jobForm) draw();
    return toast('글 ' + (hubs.length + 1) + '개를 압축 파일로 받았습니다. 압축을 풀어 나온 이음 폴더를 옵시디언 보관함에 넣으세요.');
  }
  // 넘긴 의논의 결론 하나를 옵시디언으로. data-id는 지식 창고의 글 번호, data-note는 의논 번호다. 같은 이름의 글은 새 글로 바꾼다(이음의 글이 원본)
  if (what === 'talk-send') {
    const making = vaultTalkGet(Number(b.dataset.id), Number(b.dataset.note));
    making.catch(() => {});
    try { await vaultCopy(making); } catch { await making; return toast('글을 복사하지 못했습니다. 지식 창고에서 ‘보기’로 열어 복사해 주세요.'); }
    location.href = vaultLink((await making).path, true);
    return;
  }
  if (!j) throw Error('업무를 찾을 수 없습니다. 새로고침하세요.');
  if (what === 'field') {
    const name = $('#vault-field-name').value.trim();
    if (!name) throw Error('분야 이름을 적어 주세요.');
    return vaultFieldSet(j.id, name);
  }
  if (what === 'know') return knowledgeDialog(j);
  if (what === 'know-send') {
    const made = vaultStudy(j), note = b.dataset.note === 'index' ? made.index : made.notes.find((n) => n.role === b.dataset.note);
    if (!note) throw Error('그 글을 찾을 수 없습니다. 새로고침하세요.');
    try { await vaultCopy(Promise.resolve(note)); } catch { return toast('글을 복사하지 못했습니다. ‘압축 파일로 모두 받기’를 눌러 주세요.'); }
    // 같은 이름의 글은 새 글로 바꾼다. 이음의 글이 원본이다.
    location.href = vaultLink(note.path, true);
    return;
  }
  if (what === 'know-zip') {
    const made = vaultStudy(j), encoder = new TextEncoder();
    vaultSave('이음-지식-' + vaultRoom() + '-' + String(j.id).padStart(4, '0') + '.zip', makeZip([made.index, ...made.notes].map(({ path, text }) => ({ name: path, data: encoder.encode(text) }))), 'application/zip');
    if (modal.open) modal.close();
    return toast('글 ' + (made.notes.length + 1) + '개를 압축 파일로 받았습니다. 압축을 풀어 나온 이음 폴더를 옵시디언 보관함에 넣으세요.');
  }
  if (what === 'send' && vaultSent(j.id)) {
    return dialog('다시 보낼까요?', `<p>이미 보냈거나 파일로 받은 업무입니다. 다시 보내면 <b>옵시디언에서 고친 내용이 지워집니다.</b></p>
      <div class="actions">${closeText('그만두기')}${vaultButton('다시 보내기', 'again', j.id, 'primary')}</div>`);
  }
  if (what === 'send' || what === 'again') return vaultPush(j, what === 'again');
  if (what === 'copy') {
    await vaultCopy(vaultGet(j));
    return toast('글을 복사했습니다. 옵시디언의 새 글에 붙여 넣으세요.');
  }
  if (what === 'file') {
    const { path, text } = await vaultGet(j);
    vaultSave(path.split('/').at(-1), text, 'text/markdown');
    vaultSent(j.id, true);
    toast('파일로 받았습니다. 옵시디언 보관함에 넣으세요.');
  }
}
// 넘긴 의논의 결론을 옵시디언 글로 만든다. 본문은 지식 창고에 넣어 둔 글이다(shared/vault-note.js vaultTalk).
// 예) vaultTalkGet(12, 3) → { path: '이음/의논/C-의논-0003 봄 행사 날짜.md', text: '---\n번호: 3…' }
async function vaultTalkGet(noteId, room) {
  const got = await api('knowledge', { action: 'get', id: noteId });
  if (!got) throw Error(''); // 로그인이 풀렸다. 로그인 화면이 이미 떴으니 말을 더하지 않는다
  return vaultTalk({ id: room, title: got.title, text: got.text, at: got.at }, { room: vaultRoom(), origin: location.origin });
}
// ── 옵시디언 폴더에 저절로 넣기 ──
// 컴퓨터의 크롬·엣지에서 보관함 폴더를 한 번 고르면, 이 화면이 열려 있는 동안 지식 창고로 넘긴 업무와 그 지식 노트, 넘긴 의논의 결론, 첫 화면, 분야 모음을 그 폴더에 넣는다.
// 고른 폴더와 넣은 글의 지문은 이 브라우저에만 남는다(IndexedDB). 서버로 가지 않는다. 휴대폰과 다른 브라우저는 위의 단추를 그대로 쓴다.
// 읽기: vaultKeep(key) · 쓰기: vaultKeep(key, value) · 지우기: vaultKeep(key, null)
const vaultKeep = (key, value) => new Promise((ok, no) => {
  const open = indexedDB.open('ieum-vault', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('kv');
  open.onerror = () => no(open.error);
  open.onsuccess = () => {
    const db = open.result, t = db.transaction('kv', value === undefined ? 'readonly' : 'readwrite'), s = t.objectStore('kv');
    const r = value === undefined ? s.get(key) : value === null ? s.delete(key) : s.put(value, key);
    t.oncomplete = () => { db.close(); ok(r.result); };
    t.onerror = t.onabort = () => { db.close(); no(t.error); };
  };
});
// off: 연결 안 함 · on: 넣는 중 · ask: 브라우저의 허락이 풀림
let vaultDisk = 'off', vaultDir = null, vaultDirAsked = null, vaultDone = {}, vaultDiskRun = null, vaultDiskLook = null, vaultDiskSaid = '';
const vaultAside = '바꾸기 전 글 (이음)'; // 이음 폴더 밖에 둔다. 안에 두면 옵시디언 표에 한 번 더 나온다
const vaultDiskCan = () => vaultCan() && typeof showDirectoryPicker === 'function' && typeof indexedDB !== 'undefined';
// 옵시디언 폴더에는 결과물 선반에서 지식 창고로 넘긴 업무만 저절로 들어간다(ui/results.js). 무엇을 넘겼는지 읽기 전에는 넣지 않는다.
const vaultKept = (j) => typeof results === 'undefined' || (results.isLoaded() && results.kept(j.id));
const vaultAuto = (j) => vaultDisk === 'on' && Boolean(j.final) && vaultKept(j);
// 아래쪽 안내 줄은 목록과 따로 그린다.
function vaultRedraw() {
  const foot = document.querySelector('#vault-foot');
  if (foot) foot.innerHTML = vaultFootText();
  if (mode === 'jobs' && !jobForm) draw();
  if (typeof results !== 'undefined') results.redraw();
}
function vaultMark(s) {
  let a = 5381, b = 52711;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = (a * 33) ^ c; b = (b * 33) ^ c; }
  return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36) + '.' + s.length.toString(36);
}
async function vaultSpot(path, make) {
  const parts = path.split('/');
  let dir = vaultDir;
  for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: make });
  return [dir, parts.at(-1)];
}
// 없으면 null
async function vaultRead(path) {
  try { const [dir, name] = await vaultSpot(path, false); return await (await (await dir.getFileHandle(name)).getFile()).text(); } catch (x) { if (x.name === 'NotFoundError') return null; throw x; }
}
async function vaultWrite(path, text) {
  const [dir, name] = await vaultSpot(path, true), w = await (await dir.getFileHandle(name, { create: true })).createWritable();
  await w.write(text);
  await w.close();
}
async function vaultDiskDo() {
  let wrote = 0, kept = 0;
  try {
    // 넣을 때마다 무엇을 넘겼는지 다시 읽는다(다른 기기에서 넘겼을 수 있다). 모르면 아무것도 넣지 않는다
    if (typeof results !== 'undefined' && !(await results.load().catch(() => false))) return 0;
    const jobs = state.jobs.filter((j) => j.final && vaultKept(j)), notes = [];
    // 화면에 있는 것만으로 만든 글이 그대로면 서버에 묻지 않는다.
    const stale = jobs.map((j) => ({ j, sig: vaultMark(vaultMake(j).text) })).filter((x) => vaultDone['job-' + x.j.id]?.sig !== x.sig);
    for (let i = 0; i < stale.length; i += 10) {
      const some = stale.slice(i, i + 10), extra = await vaultLoad(some.map((x) => x.j.id));
      for (const { j, sig } of some) notes.push({ key: 'job-' + j.id, sig, ...vaultMake(j, extra.get(j.id)) });
    }
    for (const j of jobs.filter(knowledgeJob)) { const k = vaultStudy(j); notes.push({ key: 'know-' + j.id, ...k.index }, ...k.notes.map((n) => ({ key: 'know-' + j.id + '-' + n.role, ...n }))); }
    // 넘긴 의논의 결론: 끝난 의논은 바뀌지 않으므로 아직 넣지 않은 것만 서버에서 읽는다. 예) 의논 3 → 이음/의논/C-의논-0003 봄 행사 날짜.md
    for (const t of typeof results !== 'undefined' ? results.keptTalks() : []) {
      const key = 'room-' + t.room, sig = t.id + '.' + t.title;
      if (vaultDone[key]?.sig !== sig) notes.push({ key, sig, ...(await vaultTalkGet(t.id, t.room)) });
    }
    const { home, hubs } = shapeHome(jobs, vaultPick()); // 넣은 업무의 분야만
    notes.push({ key: 'home', ...home }, ...hubs.map((x) => ({ key: 'hub-' + x.field, ...x })));
    const today = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10);
    for (const n of notes) {
      const was = vaultDone[n.key], mark = vaultMark(n.text);
      if (was?.mark === mark && was.path === n.path) { if (n.sig) was.sig = n.sig; continue; }
      const old = await vaultRead(n.path);
      // 우리가 넣은 그대로가 아니면 옵시디언에서 고친 글이다. 지우지 않고 따로 둔다.
      if (old !== null && old !== n.text && (!was || was.path !== n.path || vaultMark(old) !== was.mark)) {
        await vaultWrite(vaultAside + '/' + n.path.split('/').at(-1).replace(/\.md$/, '') + ' · ' + today + '.md', old);
        kept++;
      }
      if (old !== n.text) { await vaultWrite(n.path, n.text); wrote++; }
      // 제목이 바뀌어 이름이 달라졌으면, 우리가 넣은 그대로인 옛 글만 지운다.
      if (was && was.path !== n.path) try { if (vaultMark((await vaultRead(was.path)) ?? '') === was.mark) { const [dir, name] = await vaultSpot(was.path, false); await dir.removeEntry(name); } } catch {}
      vaultDone[n.key] = { path: n.path, mark, ...(n.sig ? { sig: n.sig } : {}) };
    }
    vaultDiskSaid = '';
    if (wrote) toast('옵시디언 폴더에 글 ' + wrote + '개를 넣었습니다.' + (kept ? ' 옵시디언에서 고친 글 ' + kept + '개는 ‘' + vaultAside + '’ 폴더에 따로 두었습니다.' : ''));
  } catch (x) {
    if (x.name === 'NotAllowedError' || x.name === 'SecurityError') { vaultDisk = 'ask'; vaultRedraw(); }
    else if (x.message && x.message !== vaultDiskSaid) toast('옵시디언 폴더에 넣지 못했습니다. ' + (x.name === 'NotFoundError' ? '폴더를 찾을 수 없습니다. 연결을 끊고 다시 연결해 주세요.' : x.name === 'TypeError' ? whyNot(x) : x.message));
    vaultDiskSaid = x.message || '';
  }
  if (vaultDir) await vaultKeep('done', vaultDone).catch(() => {});
  return wrote;
}
// 넣는 중이면 그 일이 끝나기를 함께 기다린다.
function vaultDiskSync() {
  if (vaultDisk !== 'on' || !vaultCan()) return Promise.resolve(0);
  return (vaultDiskRun ||= vaultDiskDo().finally(() => { vaultDiskRun = null; }));
}
// 화면이 자료를 새로 받을 때마다 부른다. 처음 한 번은 지난번에 고른 폴더를 찾는다.
async function vaultDiskWake() {
  try {
    if (vaultDiskCan()) await (vaultDiskLook ||= (async () => {
      const dir = await vaultKeep('dir');
      if (!dir || vaultDisk !== 'off') return;
      const done = (await vaultKeep('done')) || {}, allowed = (await dir.queryPermission({ mode: 'readwrite' })) === 'granted';
      if (vaultDisk !== 'off') return; // 기다리는 사이에 새로 연결했다
      vaultDir = dir;
      vaultDone = done;
      vaultDisk = allowed ? 'on' : 'ask';
      vaultRedraw();
    })());
    await vaultDiskSync();
  } catch {}
}
async function vaultDiskPick(sure) {
  let dir = sure ? vaultDirAsked : null;
  if (!dir) {
    try { dir = await showDirectoryPicker({ id: 'ieum-vault', mode: 'readwrite' }); } catch (x) { if (x.name === 'AbortError') return; throw x; }
    if (!(await dir.getDirectoryHandle('.obsidian').then(() => true, () => false))) {
      vaultDirAsked = dir;
      return dialog('옵시디언 보관함이 맞나요?', `<p>고른 폴더 <b>${h(dir.name)}</b>에는 옵시디언 설정이 보이지 않습니다. 옵시디언에서 한 번도 열지 않은 폴더일 수 있습니다.</p>
        <p class="vault-note">그대로 두면 이 폴더 안에 <b>이음</b> 폴더를 만들어 글을 넣습니다.</p>
        <div class="actions">${vaultButton('다시 고르기', 'link')}${vaultButton('이 폴더에 넣기', 'link-sure', 0, 'primary')}</div>`);
    }
  }
  vaultDirAsked = null;
  vaultDir = dir;
  vaultDone = {};
  vaultDisk = 'on';
  await vaultKeep('dir', dir);
  await vaultKeep('done', {});
  if (modal.open) modal.close();
  vaultRedraw();
  if (!(await vaultDiskSync()) && vaultDisk === 'on' && !vaultDiskSaid) toast('연결했습니다. 지식 창고로 넘긴 업무부터 저절로 들어갑니다.');
}
async function vaultDiskAllow() {
  if ((await vaultDir.requestPermission({ mode: 'readwrite' })) !== 'granted') return toast('허락하지 않아 그대로 두었습니다.');
  vaultDisk = 'on';
  vaultRedraw();
  await vaultDiskSync();
}
async function vaultDiskOff() {
  vaultDisk = 'off';
  vaultDir = null;
  vaultDone = {};
  await vaultKeep('dir', null);
  await vaultKeep('done', null);
  vaultRedraw();
  toast('연결을 끊었습니다. 옵시디언에 넣은 글은 그대로 있습니다.');
}
const vaultFoot = () => `<div id="vault-foot">${vaultFootText()}</div>`;
function vaultFootText() {
  if (!vaultCan() || !state.jobs.length) return '';
  if (vaultDisk === 'on') return `<p class="board-foot"><b>옵시디언 폴더 ‘${h(vaultDir.name)}’에 저절로 넣고 있습니다.</b> 지식 창고로 넘긴 업무와 첫 화면, 분야 모음이 들어갑니다. ${vaultButton('연결 끊기', 'unlink')}</p>`;
  if (vaultDisk === 'ask') return `<p class="board-foot"><b>옵시디언 폴더 연결을 다시 허락해 주세요.</b> 브라우저가 물으면 ‘방문할 때마다 허용’ 쪽을 고르세요. 다음부터 묻지 않습니다. ${vaultButton('다시 잇기', 'relink', 0, 'primary')} ${vaultButton('연결 끊기', 'unlink')}</p>`;
  return `<p class="board-foot">${vaultDiskCan() ? `옵시디언 보관함 폴더를 한 번만 고르면, 지식 창고로 넘긴 업무가 저절로 들어갑니다. ${vaultButton('옵시디언 폴더 연결', 'link', 0, 'primary')} ` : '지난 업무를 옵시디언에 한꺼번에 옮길 수 있습니다. '}${vaultButton('전체 받기', 'all')} ${vaultButton('옵시디언 첫 화면', 'home')}</p>`;
}
// ── 지식 노트 ──
// 만들기: 지식 노트 화면(ui/notes.js)에서 주제 한 줄 → 메인에게 나눠 맡기는 요청. 받기: 업무에서 비서마다의 글과 목차를 옵시디언으로(shared/vault-note.js vaultKnowledge)
const vaultStudy = (j) => vaultKnowledge(j, { room: vaultRoom(), origin: location.origin, jobs: state.jobs, fields: vaultPick() });
const vaultKnow = (j) => (vaultCan() && knowledgeJob(j) ? vaultButton('지식 노트 받기', 'know', j.id) : '');
function knowledgeDialog(j) {
  const { notes } = vaultStudy(j);
  const row = (label, key) => `<li><span>${h(label)}</span><button type="button" class="light" data-vault="know-send" data-id="${j.id}" data-note="${key}">옵시디언으로 보내기</button></li>`;
  dialog('지식 노트 받기', `<p>비서마다 글 하나, 그 글들을 잇는 목차 글 하나입니다. 한꺼번에 옮기려면 압축 파일로 받아 <b>이음</b> 폴더를 옵시디언 보관함에 넣으세요.</p>
    <ul class="vault-notes">${row('목차', 'index')}${notes.map((n) => row(names[n.role] + ' · ' + n.area, n.role)).join('')}</ul>
    ${notes.length ? '' : '<p class="vault-note">아직 글을 낸 비서가 없습니다. 지금은 목차만 받을 수 있습니다.</p>'}
    <p class="vault-note">옵시디언에 같은 이름의 글이 있으면 새 글로 바뀝니다.</p>
    <div class="actions">${closeText('닫기')}<button type="button" class="primary" data-vault="know-zip" data-id="${j.id}">압축 파일로 모두 받기</button></div>`);
}
let knowledgeDraft = { topic: '', note: '' }, knowledgeReq = '';
function knowledgeCard() {
  if (!vaultCan()) return '';
  return `<section class="pane kn-card" aria-labelledby="kn-title"><h2 id="kn-title">지식 노트 만들기</h2>
    <p>주제를 한 줄 적으면 ${officeJosa(mainName(), '이', '가')} 비서마다 조사할 영역을 나눠 맡기고, 비서마다 옵시디언 글을 하나씩 씁니다. 지식 노트는 다 쓰면 지식 창고에 저절로 들어가고, 연결해 둔 옵시디언 폴더에도 들어갑니다. 다른 일은 결과물 선반에서 넘긴 것만 들어갑니다.</p>
    <form id="knowledge"><label class="jb-field"><b>주제</b><input name="topic" maxlength="120" required placeholder="예) 2027년 지역 축제 지원 제도" value="${h(knowledgeDraft.topic)}"></label>
      <label class="jb-field"><b>꼭 다룰 것 <small>선택</small></b><textarea name="note" rows="2" maxlength="2000" placeholder="예) 경북 위주로, 신청 기한과 지원 금액">${h(knowledgeDraft.note)}</textarea></label>
      <p class="kn-who">쓰는 비서: ${workers.filter((k) => !(state.role_off || []).includes(k)).map((k) => names[k]).join('·') || '켜 둔 비서가 없습니다'}</p>
      <div class="actions"><button type="submit" class="primary">지식 노트 만들기</button></div></form></section>`;
}
const knowledgeInput = (el) => { if (el.name in knowledgeDraft) knowledgeDraft[el.name] = el.value; };
async function knowledgeStart(topic, note) {
  topic = String(topic ?? '').replace(/\s+/g, ' ').trim();
  note = String(note ?? '').trim();
  if (!topic) throw Error('주제를 적어 주세요.');
  const roles = workers.filter((k) => !(state.role_off || []).includes(k));
  if (!roles.length) throw Error('켜 둔 비서가 없습니다. 협업 운영 → 비서 연결에서 비서를 켜 주세요.');
  knowledgeReq ||= 'kn-' + (crypto.randomUUID?.() || String(Date.now()));
  const res = await api('pickleplan', { action: 'create', request_id: knowledgeReq, title: '지식 노트 · ' + topic, source: '주제: ' + topic + (note ? '\n\n꼭 다룰 것:\n' + note : ''),
    directive: knowledgeDirective(), roles, roles_locked: false, workflow: 'parallel', dispatch: true, refine: true });
  if (!res) return;
  knowledgeDraft = { topic: '', note: '' };
  knowledgeReq = '';
  await load();
  // 맡긴 글이 ‘진행 중’에 바로 보이게 지식 노트 화면에 머문다
  if (mode === 'notes') render();
  else { history.replaceState(null, '', location.pathname + '#notes'); switchBoard('notes'); }
  toast(mainName() + '에게 맡겼습니다. 다음 확인 때 비서마다 영역을 나눠 맡깁니다.');
}
document.addEventListener('change', async (e) => {
  const s = e.target.closest?.('[data-vault-field]');
  if (!s) return;
  const id = Number(s.dataset.vaultField), name = s.value;
  try { if (name === '+' && mode === 'jobs' && !jobForm) draw(); await vaultFieldSet(id, name); } catch (x) { draw(); if (x.message) error(x.name === 'TypeError' ? whyNot(x) : x.message); }
});
const closeText = (label) => `<button type="button" class="light" data-action="close">${label}</button>`;
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-vault]');
  if (!b || vaultBusy) return;
  const label = b.innerHTML;
  vaultBusy = b.disabled = true;
  try {
    await vaultClick(b);
  } catch (x) {
    // 인터넷이 끊기면 브라우저가 영어로 알린다.
    if (x.message) error(x.name === 'TypeError' ? whyNot(x) : x.message);
  } finally {
    vaultBusy = b.disabled = false;
    b.innerHTML = label;
  }
});
