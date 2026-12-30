// 지식 창고(화면): 점수 칸과, 글 목록·찾아보기·옵시디언 글 읽어 오기 창. 쌓고 찾는 규칙은 worker/knowledge.js.
// 예) 지식 320점 · 4단계 → 쓰는 글 30건(300점) + 새 업무에 쓰임 10번(20점)
const knowledgeLevel = (points) => ({ level: Math.floor(points / 100) + 1, into: points % 100, next: 100 - (points % 100) });
// 이음이 옵시디언으로 내보낸 글이 든 폴더. 이미 업무 글로 쌓여 있어 다시 읽어 오지 않는다.
const knowledgeOwn = ['이음', '바꾸기 전 글 (이음)'];
// 프로그램이 내려받아 둔 부품 폴더. 남이 쓴 안내 글이 수백 건씩 들어 있어 내 글을 밀어낸다.
// 예) 보관함/교재/web-landing/node_modules/cross-spawn/README.md → 읽어 오지 않는다
const knowledgeCode = ['node_modules', 'bower_components', 'site-packages', 'dist-packages', '__pycache__', 'venv'];
const knowledgeCodeDir = (name) => knowledgeCode.includes(String(name).toLowerCase());
// 고른 파일 가운데 읽어 올 글만 남긴다: 숨김 폴더(.obsidian 등), 프로그램 폴더(node_modules 등), 글이 아닌 파일, 너무 긴 글, 이음이 내보낸 글은 뺀다.
// 예) ['보관함/.obsidian/app.json', '보관함/포항/이차전지.md'] → take [1], skipped.hidden 1
function knowledgePick(files) {
  const take = [], skipped = { hidden: 0, code: 0, other: 0, big: 0, own: 0 };
  files.forEach((f, i) => {
    const parts = String(f.path).split('/');
    if (parts.some((p) => p.startsWith('.'))) skipped.hidden++;
    else if (parts.slice(0, -1).some(knowledgeCodeDir)) skipped.code++;
    else if (!/\.(md|markdown|txt)$/i.test(f.path)) skipped.other++;
    else if (parts.slice(0, -1).some((p) => knowledgeOwn.includes(p))) skipped.own++;
    else if (f.size > 240000) skipped.big++;
    else take.push(i);
  });
  return { take, skipped };
}
// 서버는 한 번에 50건, 50만 바이트까지 받는다. 넉넉히 35만 바이트씩 묶는다.
function knowledgePack(notes, room = 350000, max = 50) {
  const packs = [];
  let cur = [], size = 0;
  for (const n of notes) {
    const bytes = new TextEncoder().encode(JSON.stringify(n)).length;
    if (cur.length && (cur.length === max || size + bytes > room)) { packs.push(cur); cur = []; size = 0; }
    cur.push(n);
    size += bytes;
  }
  if (cur.length) packs.push(cur);
  return packs;
}
const knowledge = (() => {
  // shown: list 목록 · pick 읽어 올 글 확인 · read 글 하나 읽기
  let sum = null, notes = [], shown = 'list', query = '', results = null, files = [], skipped = null, reading = null, busy = '';
  const n = (x) => Number(x).toLocaleString('ko-KR');
  const act = (label, value, id = '', cls = 'light') => `<button type="button" class="${cls}" data-action="knowledge-op" data-value="${value}"${id !== '' ? ` data-id="${id}"` : ''}>${label}</button>`;
  const kind = (source) => `<span class="of-kind">${source === 'job' ? '업무' : source === 'debate' ? '의논' : '옵시디언'}</span>`;
  const summary = () => sum;
  // 작업실 옆 칸
  function card() {
    if (!sum) return '';
    const lv = knowledgeLevel(sum.points);
    return `<section class="of-know" aria-label="지식 창고" data-spot="know"><h2>지식 창고</h2>` +
      (sum.count || sum.points
        ? `<div class="of-books" aria-hidden="true">${'<i></i>'.repeat(Math.min(14, sum.count))}</div><p class="of-know-pts"><b>${n(sum.points)}</b>점<span>${lv.level}단계</span></p><progress max="100" value="${lv.into}" aria-label="다음 단계까지 ${lv.next}점"></progress>` +
          `<p class="of-none">글 ${n(sum.count)}건 · 새 업무에 쓰임 ${n(sum.used)}번</p>`
        : '<p class="of-none">아직 넘긴 글이 없습니다. 결과물 선반에서 남길 것을 넘기면 여기에 쌓입니다</p>') +
      `<div class="of-acts"><button type="button" class="light" data-action="office-op" data-value="store">지식 창고 열기</button></div></section>`;
  }
  async function load() {
    try {
      const got = await api('knowledge', { action: 'summary' });
      if (got?.summary) sum = got.summary;
    } catch {
      // 지식 창고를 못 읽어도 작업실은 그대로 보인다
    }
  }
  function bringView() {
    const linked = typeof vaultDisk !== 'undefined' && vaultDisk === 'on' && vaultDir;
    return `<p class="of-how">옵시디언 보관함에서 고른 글을 이음에 쌓습니다. 쌓인 글은 연결된 AI 비서들이 업무를 할 때 읽으니, 개인 정보나 비밀이 든 글은 빼고 고르세요.</p>` +
      `<div class="kn-bring">${linked ? act('연결된 옵시디언 폴더에서 읽기', 'linked', '', 'primary') : ''}` +
      `<label class="kn-file ${linked ? 'light' : 'primary'}">폴더 고르기<input type="file" webkitdirectory multiple data-know="pick"></label>` +
      `<label class="kn-file light">글 파일 고르기<input type="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain" data-know="pick"></label></div>` +
      `<p class="of-none">휴대폰에서는 ‘글 파일 고르기’를 쓰세요</p>`;
  }
  function listView() {
    const lv = knowledgeLevel(sum.points);
    const row = (x) => `<li${x.off ? ' class="kn-off"' : ''}>${kind(x.source)}<div><b>${h(x.title)}</b><small>${h(x.from)}${x.used ? ' · 새 업무에 ' + x.used + '번 쓰임' : ''}</small></div>` +
      `<label class="kn-use"><input type="checkbox" data-know="use" data-id="${x.id}"${x.off ? '' : ' checked'}>쓰기</label>${act('보기', 'read', x.id, 'flat')}${x.source === 'vault' ? act('지우기', 'remove', x.id, 'flat') : ''}</li>`;
    const hit = (x) => `<li>${kind(x.from.startsWith('업무') ? 'job' : x.from.startsWith('의논') ? 'debate' : 'vault')}<div><b>${h(x.title)}</b>${x.part ? `<small>${h(x.part)}</small>` : ''}<p>${h(x.text)}</p></div>${act('보기', 'read', x.id, 'flat')}</li>`;
    return `<div class="kn"><p class="kn-pts"><b>${n(sum.points)}</b>점 · ${lv.level}단계 <small>다음 단계까지 ${lv.next}점 · 글 1건에 10점, 새 업무에 쓰일 때마다 2점</small></p>` +
      `<p class="of-how">결과물 선반에서 넘긴 글이 여기에 쌓입니다. 새 업무가 생기면 이음이 가까운 글을 골라 비서에게 먼저 읽힙니다.</p>` +
      `<form id="know-find" class="kn-find"><label>찾아보기<input type="search" name="q" maxlength="200" value="${h(query)}" placeholder="예: 봄 축제 홍보"></label><button class="light">찾기</button></form>` +
      (results ? `<h3>찾은 글 ${results.length}건</h3>` + (results.length ? `<ul class="kn-list">${results.map(hit).join('')}</ul>` : '<p class="of-none">낱말이 겹치는 글이 없습니다. 다른 낱말로 찾아보세요</p>') : '') +
      `<h3>옵시디언 글 읽어 오기</h3>${bringView()}` +
      `<h3>쌓인 글 ${n(notes.length)}건</h3>` + (notes.length ? `<ul class="kn-list">${notes.map(row).join('')}</ul>` : '<p class="of-none">아직 없습니다</p>') + `</div>`;
  }
  function pickView() {
    const s = skipped, left = [s.own && `이음이 내보낸 글 ${s.own}건`, s.big && `너무 긴 글 ${s.big}건`, s.other && `글이 아닌 파일 ${s.other}개`, s.hidden && `숨김 폴더의 파일 ${s.hidden}개`, s.code && `프로그램 폴더(node_modules 등)의 파일 ${s.code}개`, s.over && `한 번에 500건까지라 남긴 글 ${s.over}건`].filter(Boolean);
    return `<form id="know-import" class="kn"><p class="kn-pts"><b>${n(files.length)}</b>건을 읽어 옵니다</p>` +
      (left.length ? `<p class="of-none">뺀 것: ${left.join(', ')}</p>` : '') +
      (files.length ? `<ul class="kn-list kn-pick">${files.map((f, i) => `<li><label class="choice"><input type="checkbox" name="keep" value="${i}" checked><b>${h(f.path)}</b></label></li>`).join('')}</ul>` : '<p class="of-none">읽어 올 글이 없습니다. .md나 .txt 글이 든 폴더를 골라 주세요</p>') +
      `<p class="kn-warn">읽어 온 글은 연결된 AI 비서(바깥 회사의 AI 서비스)가 업무를 할 때 읽습니다. 개인 정보나 비밀이 든 글은 표시를 풀어 주세요.</p>` +
      `<p class="kn-state" role="status">${h(busy)}</p>` +
      `<div class="actions">${act('돌아가기', 'back')}<button class="primary"${files.length ? '' : ' disabled'}>동의하고 읽어 오기</button></div></form>`;
  }
  const readView = () => `<div class="kn"><p class="of-none">${h(reading.from)}${reading.off ? ' · 쓰지 않는 글' : ''}</p><h3>${h(reading.title)}</h3><pre class="kn-text">${h(reading.text)}</pre><div class="actions">${act('돌아가기', 'back')}</div></div>`;
  const draw = () => dialog('지식 창고', shown === 'pick' ? pickView() : shown === 'read' ? readView() : listView());
  async function open() {
    const got = await api('knowledge', { action: 'list' });
    if (!got) return;
    sum = got.summary;
    notes = got.notes;
    shown = 'list';
    files = [];
    busy = '';
    draw();
    if (mode === 'office') render();
  }
  async function find(form) {
    query = String(form.q?.value ?? form.q ?? '').trim();
    try {
      results = query ? (await api('knowledge', { action: 'search', query }))?.results || [] : null;
      draw();
    } catch (e) {
      error(e.message);
    }
  }
  async function use(id, on) {
    try {
      const got = await api('knowledge', { action: 'set', id, off: !on });
      if (!got) return;
      sum = got.summary;
      const note = notes.find((x) => x.id === id);
      if (note) note.off = !on;
      draw();
      if (mode === 'office') render();
    } catch (e) {
      error(e.message);
    }
  }
  // 고른 파일(폴더 고르기·글 파일 고르기·연결된 폴더) → 읽어 올 글 확인
  function picked(list) {
    const all = list.map((f) => ({ path: f.path || f.webkitRelativePath || f.name, size: f.size ?? 0, read: f.read || (() => f.text()) }));
    const got = knowledgePick(all), take = got.take.map((i) => all[i]);
    files = take.slice(0, 500);
    skipped = { ...got.skipped, over: take.length - files.length };
    shown = 'pick';
    busy = '';
    draw();
  }
  // 연결해 둔 옵시디언 폴더(ui/vault.js)를 처음부터 훑는다.
  async function linkedFiles() {
    const out = [];
    const walk = async (dir, base) => {
      for await (const [name, item] of dir.entries()) {
        if (out.length >= 3000) return;
        const path = base ? base + '/' + name : name;
        if (item.kind === 'directory') { if (!name.startsWith('.') && !knowledgeCodeDir(name)) await walk(item, path); } else out.push({ path, size: 0, read: async () => (await item.getFile()).text() });
      }
    };
    await walk(vaultDir, '');
    return out;
  }
  const say = (text) => {
    busy = text;
    const el = document.querySelector('.kn-state');
    if (el) el.textContent = text;
  };
  // 표시한 글만 읽어서 나눠 보낸다. keep: 표시가 남은 글의 차례
  async function send(keep) {
    const chosen = keep.map((i) => files[Number(i)]).filter(Boolean);
    if (!chosen.length) return error('읽어 올 글을 하나 이상 표시하세요.');
    try {
      const ready = [];
      let long = 0;
      for (const [i, f] of chosen.entries()) {
        say(`글을 읽는 중 ${i + 1}/${chosen.length}`);
        const text = await f.read();
        if (text.length > 60000) long++; else ready.push({ path: f.path, text });
      }
      const total = { added: 0, updated: 0, skipped: long };
      let sent = 0;
      for (const pack of knowledgePack(ready)) {
        say(`이음에 쌓는 중 ${sent}/${ready.length}`);
        const got = await api('knowledge', { action: 'import', consent: true, notes: pack });
        if (!got) return;
        for (const k of Object.keys(total)) total[k] += got[k];
        sent += pack.length;
      }
      toast(`글 ${n(total.added + total.updated)}건을 읽어 왔습니다(새 글 ${n(total.added)}건, 고친 글 ${n(total.updated)}건` + (total.skipped ? `, 비었거나 너무 길어 뺀 글 ${n(total.skipped)}건` : '') + ').');
      await open();
    } catch (e) {
      say('');
      error(e.message);
    }
  }
  const submit = (form) => (form.id === 'know-find' ? find(form) : send(new FormData(form).getAll('keep')));
  async function click(btn) {
    const { value, id } = btn.dataset;
    try {
      if (value === 'open') return await open();
      if (value === 'back') { shown = 'list'; files = []; return draw(); }
      if (value === 'linked') return picked(await linkedFiles());
      const got = await api('knowledge', { action: value === 'remove' ? 'remove' : 'get', id: Number(id) });
      if (!got) return;
      if (value === 'remove') { toast('글을 지웠습니다.'); return await open(); }
      reading = got;
      shown = 'read';
      draw();
    } catch (e) {
      error(e.message);
    }
  }
  return { card, load, open, find, use, picked, send, submit, click, summary };
})();
document.addEventListener('change', (e) => {
  const el = e?.target;
  if (!el?.matches) return;
  if (el.matches('[data-know="pick"]')) knowledge.picked([...el.files]);
  else if (el.matches('[data-know="use"]')) knowledge.use(Number(el.dataset.id), el.checked);
});
