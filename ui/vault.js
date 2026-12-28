// 업무함에서 글 속까지 찾기, 이어진 업무, 옵시디언으로 보내기, 전체 받기.
// 글은 shared/vault-note.js가 만들고, 화면에 없는 것(정리한 문서의 원문, 파일 이름, 올린 글)은 서버 worker/vault.js가 준다.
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
const vaultMake = (j, extra) => vaultNote(j, { room: vaultRoom(), origin: location.origin, jobs: state.jobs, ask: ownWords(j.brief?.request), extra });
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
const vaultButton = (label, what, id, cls = 'light') => `<button type="button" class="${cls}" data-vault="${what}"${id ? ` data-id="${id}"` : ''}>${label}</button>`;
const vaultSend = (j) => (vaultCan() ? vaultButton('옵시디언으로 보내기', 'send', j.id) : '');
function vaultHelp(j) {
  if (!vaultCan() || vaultShown !== j.id) return '';
  return `<section class="vault-help" role="status"><p><b>옵시디언이 열리면 새 글로 들어갑니다.</b> 열리지 않으면 아래 단추로 옮기세요.</p>
    <div class="row">${vaultButton('글 복사', 'copy', j.id)}${vaultButton('파일로 받기', 'file', j.id)}</div>
    <small>다른 기기에서 이미 보낸 업무라면 옵시디언에 같은 글이 하나 더 생길 수 있습니다.</small></section>`;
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
const vaultFoot = () => (vaultCan() && state.jobs.length ? `<p class="board-foot">지난 업무를 옵시디언에 한꺼번에 옮길 수 있습니다. ${vaultButton('전체 받기', 'all')}</p>` : '');
function vaultDialog() {
  dialog('업무 전체 받기', `<p>업무마다 글 하나로 만들어 압축 파일 하나로 받습니다. 압축을 풀어 나온 <b>이음</b> 폴더를 옵시디언 보관함에 넣으세요. 컴퓨터에서 하는 것이 쉽습니다.</p>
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
    modal.close();
    return toast(made.ids.length + '건을 압축 파일로 받았습니다.');
  }
  if (!j) throw Error('업무를 찾을 수 없습니다. 새로고침하세요.');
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
// ── 지식 노트 ──
// 만들기: 문서 제작 화면에서 주제 한 줄 → 피클에게 나눠 맡기는 요청. 받기: 업무에서 비서마다의 글과 목차를 옵시디언으로(shared/vault-note.js vaultKnowledge)
const vaultStudy = (j) => vaultKnowledge(j, { room: vaultRoom(), origin: location.origin });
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
    <p>주제를 한 줄 적으면 피클이 비서마다 조사할 영역을 나눠 맡기고, 비서마다 옵시디언 글을 하나씩 씁니다. 다 되면 업무에서 <b>지식 노트 받기</b>를 누르세요.</p>
    <form id="knowledge"><label class="jb-field"><b>주제</b><input name="topic" maxlength="120" required placeholder="예) 2027년 지역 축제 지원 제도" value="${h(knowledgeDraft.topic)}"></label>
      <label class="jb-field"><b>꼭 다룰 것 <small>선택</small></b><textarea name="note" rows="2" maxlength="2000" placeholder="예) 경북 위주로, 신청 기한과 지원 금액">${h(knowledgeDraft.note)}</textarea></label>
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
    directive: knowledgeDirective(), roles, roles_locked: false, workflow: 'parallel', dispatch: true });
  if (!res) return;
  knowledgeDraft = { topic: '', note: '' };
  knowledgeReq = '';
  await load();
  switchBoard('jobs');
  toast('피클에게 맡겼습니다. 피클이 다음 확인 때 비서마다 영역을 나눠 맡깁니다.');
}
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
