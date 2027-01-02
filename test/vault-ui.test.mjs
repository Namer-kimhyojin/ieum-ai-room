// 업무함에서 글 속까지 찾기, 이어진 업무, 옵시디언으로 보내기, 전체 받기(ui/vault.js). 묶은 화면 코드를 브라우저 없이 돌린다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const sign = existsSync('ieum-install.json') ? 'S' : 'C';
async function screen(f, { path = '/room', headers = account(owner), clipboard = 'item', globals = {} } = {}) {
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  let heard;
  const nodes = new Map(), saved = new Map(), log = { copied: [], opened: [], files: [], toasts: [], replaced: [], calls: [] }, blobs = [];
  const querySelector = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: '', open: false, disabled: false, showModal() { this.open = true; }, close() { this.open = false; }, setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] });
    return nodes.get(s);
  };
  const location = new URL(path, site);
  Object.defineProperty(location, 'href', { set: (to) => log.opened.push(to), get: () => site + path });
  let blocked = clipboard === 'none';
  const ctx = {
    document: { querySelector, querySelectorAll: () => [], addEventListener(type, fn) { if (type === 'click' && String(fn).includes('data-vault')) heard = fn; }, getElementById: () => null, createElement: () => ({ click() { log.files.push({ name: this.download, blob: blobs.at(-1) }); } }) },
    location, URLSearchParams, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto, Blob, TextEncoder,
    URL: Object.assign(function (...a) { return new URL(...a); }, { createObjectURL: (b) => (blobs.push(b), 'blob:x'), revokeObjectURL() {} }),
    localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) },
    ...(clipboard === 'item' ? { ClipboardItem: class { constructor(x) { this.x = x; } } } : {}),
    navigator: { clipboard: {
      write: async ([item]) => { log.started = log.calls.includes('/api/vault') ? 'late' : 'now'; log.copied.push(await (await item.x['text/plain']).text()); },
      writeText: async (s) => { if (blocked) throw Error('막힘'); log.copied.push(s); },
    } },
    window: { addEventListener() {}, scrollTo() {} }, history: { replaceState: (a, b, to) => log.replaced.push(to) },
    ...globals,
    fetch: (url, o) => { log.calls.push(url); return worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...headers } }), f.env); },
  };
  await runInNewContext('this.look=(id)=>{pick=id;mobileDetail=true;draw();};this.find=(s)=>{term=s;draw();};this.now=()=>({pick,mode,mobileDetail});this.go=(m)=>{mode=m;draw();};this.notesReady=()=>notes.ready();this.resultsPage=()=>results.page();' + js, ctx);
  const said = ctx.toast;
  ctx.toast = (s) => { log.toasts.push(s); said(s); };
  const html = (s = '#root') => querySelector(s).innerHTML;
  const press = async (what, id) => { const b = { dataset: { vault: what, id }, innerHTML: '' }; await ctx.vaultClick(b); };
  const tap = (what, id) => { const b = { dataset: { vault: what, id }, innerHTML: '' }; return heard({ target: { closest: (s) => (s === '[data-vault]' ? b : null) } }); };
  return { ctx, html, log, press, tap, saved, node: querySelector, click: (action, value, id) => ctx.click({ dataset: { action, value, id } }) };
}
const base = { source: '12월 20일 14시, 가온홀 2층', roles: ['duet'] };
let n = 0;
const add = (f, more = {}) => f.api('/api/jobs', { request_id: 'v' + ++n, title: '시민 강연 정리', ...base, ...more });
const listed = (ui) => [...ui.html('#list').matchAll(/data-id="(\d+)"/g)].map((m) => Number(m[1]));

test('찾기 · 맡긴 글, 비서 결과, 최종 보고 속까지 찾고 어디서 찾았는지 한 줄로 보인다', async (t) => {
  const f = fixture(t), one = await add(f), two = await add(f, { title: '예산 점검', source: '참가비 무료' });
  await f.api('/api/result', { id: two.id, role: 'duet', text: '**대관료**가 <오래된> 값입니다' });
  await f.api('/api/final', { id: two.id, text: '## 결론\n교재비를 줄입니다' });
  const ui = await screen(f), hit = () => ui.html('#list').match(/<span class="job-hit">(.*?)<\/span>/)?.[1];
  const find = (s) => { ui.ctx.find(s); return listed(ui); };
  assert.deepEqual(find('가온홀'), [one.id]);
  assert.match(hit(), /<b>처음 맡긴 글<\/b> 12월 20일 14시, <mark>가온홀<\/mark> 2층/);
  assert.deepEqual(find('오래된'), [two.id]);
  assert.match(hit(), /<b>듀엣 결과<\/b> 대관료가 &lt;<mark>오래된<\/mark>&gt; 값입니다/);
  assert.deepEqual(find('교재비'), [two.id]);
  assert.match(hit(), /<b>최종 보고<\/b>/);
  assert.deepEqual(find('예산 교재비'), [two.id], '떨어진 두 낱말은 둘 다 있는 업무를 찾는다');
  assert.deepEqual(find('예산'), [two.id]);
  assert.equal(hit(), undefined, '제목으로 찾았으면 줄을 더하지 않는다');
  assert.deepEqual(find('없는 말'), []);
  // 번호는 예전처럼 그 업무만
  for (const s of [String(two.id), '#' + two.id, '업무 ' + two.id]) assert.deepEqual(find(s), [two.id], s);
  assert.deepEqual(find('14'), [one.id], '없는 번호면 글에서 찾는다');
  assert.deepEqual(find('#14'), []);
});

test('찾기 · 피클 화면에서도 자기가 볼 수 있는 글 속을 찾는다', async (t) => {
  const f = fixture(t), { id } = await add(f), ui = await screen(f, { path: '/agent', headers: await f.browser('pickle') });
  ui.ctx.find('가온홀');
  assert.deepEqual(listed(ui), [id]);
  assert.doesNotMatch(ui.html(), /data-vault/, '보내기와 전체 받기는 관리자만');
  assert.doesNotMatch(ui.html('#detail'), /data-vault/);
});

test('이어진 업무 · 글에 적힌 업무 번호로 바로 가고, 적히지 않은 업무로는 가지 않는다', async (t) => {
  const f = fixture(t), one = await add(f, { title: '첫 <업무>' }), two = await add(f, { title: '둘째', source: '업무 #' + one.id + '을 이어서, 업무 3건' }), three = await add(f, { title: '셋째' });
  const ui = await screen(f);
  ui.ctx.look(two.id);
  assert.match(ui.html('#detail'), new RegExp('이어진 업무[\\s\\S]*data-value="' + one.id + '"[\\s\\S]*글에 나온 업무 #00' + one.id + '</small> <b>첫 &lt;업무&gt;'));
  assert.doesNotMatch(ui.html('#detail'), new RegExp('data-action="related" data-value="' + three.id));
  await ui.click('related', String(three.id));
  assert.equal(ui.ctx.now().pick, two.id);
  await ui.click('related', String(one.id));
  assert.equal(ui.ctx.now().pick, one.id);
  assert.doesNotMatch(ui.html('#detail'), /이어진 업무/);
});

test('바로 가기 주소 · #job-번호로 열면 그 업무가 열리고, 없는 번호는 알려 준다', async (t) => {
  const f = fixture(t), one = await add(f);
  await add(f, { title: '둘째' });
  const ui = await screen(f, { path: '/room#job-' + one.id });
  assert.deepEqual({ ...ui.ctx.now() }, { pick: one.id, mode: 'jobs', mobileDetail: true });
  assert.ok(ui.log.replaced.includes('/room'), '연 뒤에는 주소에서 지운다');
  const lost = await screen(f, { path: '/room#job-99' });
  assert.match(lost.node('#notice').textContent, /#99 업무를 찾을 수 없습니다/);
  // 로그인하고 돌아와도 이어진다.
  assert.match(readFileSync('worker/login-page.js', 'utf8'), /\(\?:connect\|operations\|content\|job\)-/);
});

test('보내기 · 누르는 즉시 복사를 시작하고, 복사가 끝난 뒤 옵시디언을 연다', async (t) => {
  const f = fixture(t), { id } = await add(f), ui = await screen(f);
  ui.ctx.look(id);
  assert.match(ui.html('#detail'), /data-vault="send"[^>]*>옵시디언으로 보내기/);
  await ui.press('send', id);
  assert.equal(ui.log.copied.length, 1);
  assert.match(ui.log.copied[0], new RegExp('^---\n번호: ' + id + '\n[\\s\\S]*처음 맡긴 글\n> 12월 20일 14시, 가온홀 2층\n$'));
  const [to] = ui.log.opened;
  assert.equal(decodeURIComponent(to), 'obsidian://new?file=이음/업무/' + sign + '-업무-' + String(id).padStart(4, '0') + ' 시민 강연 정리&clipboard=true');
  assert.match(ui.html('#detail'), /class="vault-help"[\s\S]*data-vault="copy"[\s\S]*data-vault="file"/);
});

test('다시 보내기 · 고친 내용이 지워진다고 먼저 묻고, 그러라고 할 때만 덮어쓴다', async (t) => {
  const f = fixture(t), { id } = await add(f), ui = await screen(f);
  await ui.press('send', id);
  await ui.press('send', id);
  assert.equal(ui.log.opened.length, 1, '묻기만 하고 아직 보내지 않는다');
  assert.match(ui.html('#modal'), /옵시디언에서 고친 내용이 지워집니다[\s\S]*data-vault="again"/);
  await ui.press('again', id);
  assert.match(ui.log.opened[1], /&clipboard=true&overwrite=true$/);
  assert.equal(ui.node('#modal').open, false);
});

test('보내기 · 복사가 막히면 옵시디언을 열지 않고 파일로 받게 한다', async (t) => {
  const f = fixture(t), { id } = await add(f), ui = await screen(f, { clipboard: 'none' });
  await ui.press('send', id);
  assert.deepEqual(ui.log.opened, []);
  assert.match(ui.node('#notice').textContent, /파일로 받기/);
  assert.equal(ui.saved.has('ieum-vault-sent'), false);
  await ui.press('file', id);
  assert.equal(ui.log.files[0].name, sign + '-업무-' + String(id).padStart(4, '0') + ' 시민 강연 정리.md');
  assert.match(await ui.log.files[0].blob.text(), /^---\n번호/);
});

test('보내기 · 로그인이 풀렸거나 인터넷이 끊기면 영어 오류 대신 까닭을 보이고 옵시디언을 열지 않는다', async (t) => {
  const f = fixture(t), { id } = await add(f);
  for (const [reply, says] of [[async () => new Response('{"error":"로그인이 필요합니다."}', { status: 401 }), /^(?!.*[A-Za-z]{4})/], [async () => { throw new TypeError('Failed to fetch'); }, /인터넷 연결을 확인하고/]]) {
    const ui = await screen(f), real = ui.ctx.fetch;
    ui.ctx.fetch = (url, o) => (url === '/api/vault' ? reply() : real(url, o));
    await ui.tap('send', id);
    assert.match(String(ui.node('#root .error').textContent ?? ''), says);
    assert.deepEqual(ui.log.opened, []);
    assert.equal(ui.saved.has('ieum-vault-sent'), false);
  }
});

test('전체 받기 · 업무마다 글 하나로 압축 파일 하나를 만들고, 열 건씩 나눠 부른다', async (t) => {
  const f = fixture(t);
  for (let i = 0; i < 12; i++) await add(f, { title: '업무 ' + i });
  f.sql.prepare('UPDATE ieum_job SET created_at=created_at-100*86400 WHERE id<=2').run();
  const ui = await screen(f);
  assert.match(ui.html(), /class="board-foot"[\s\S]*data-vault="all"/);
  await ui.press('all');
  assert.match(ui.html('#modal'), /<option value="all">전체 · 12건<[\s\S]*<option value="quarter">최근 석 달 · 10건</);
  ui.node('#vault-range').value = 'all';
  await ui.press('zip');
  assert.equal(ui.log.calls.filter((x) => x === '/api/vault').length, 2);
  const [{ name, blob }] = ui.log.files, bytes = Buffer.from(await blob.arrayBuffer());
  assert.match(name, new RegExp('^이음-업무-' + sign + '-\\d{4}-\\d\\d-\\d\\d\\.zip$'));
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 14, '업무 열둘 + 첫 화면 + 분야 모음');
  assert.ok(bytes.includes(Buffer.from('이음/이음 홈.md')));
  assert.ok(bytes.includes(Buffer.from('이음/업무/' + sign + '-업무-0012 ')));
});

test('분야 · 피클이 적은 분야가 골라져 있고, 내가 바꾸면 그대로 남아 글에 들어간다', async (t) => {
  const f = fixture(t), { id } = await add(f), ui = await screen(f);
  ui.ctx.look(id);
  assert.match(ui.html('#detail'), /data-vault-field="\d+">[\s\S]*<option selected>행사·강연<\/option>[\s\S]*직접 적기/);
  await ui.ctx.vaultFieldSet(id, '+');
  assert.match(ui.html('#modal'), /id="vault-field-name"[\s\S]*data-vault="field"/);
  ui.node('#vault-field-name').value = ' 독서 모임 ';
  await ui.press('field', id);
  assert.match(ui.html('#detail'), /<option selected>독서 모임<\/option>[\s\S]*피클이 정한 대로/);
  await ui.press('send', id);
  assert.match(ui.log.copied[0], /\n분야: "독서 모임"\n[\s\S]*\[\[이음\/분야\/독서 모임\|독서 모임\]\]/);
  const again = await screen(f);
  again.ctx.look(id);
  assert.match(again.html('#detail'), /<option selected>독서 모임/, '다른 기기에서도 같다');
  await again.ctx.vaultFieldSet(id, '-');
  assert.match(again.html('#detail'), /<option selected>행사·강연/);
});

test('첫 화면 · 이음 홈과 분야 모음을 하나씩 보내거나 한꺼번에 받고, 업무를 보낸 뒤 아직 없는 것만 권한다', async (t) => {
  const f = fixture(t), { id } = await add(f), ui = await screen(f);
  assert.match(ui.html(), /data-vault="home"[^>]*>옵시디언 첫 화면/);
  ui.ctx.look(id);
  await ui.press('send', id);
  assert.match(ui.html('#detail'), /data-note="이음 홈"[\s\S]*data-note="행사·강연"[^>]*>행사·강연 모음 보내기/);
  await ui.ctx.vaultClick({ dataset: { vault: 'home-send', note: '이음 홈' }, innerHTML: '' });
  assert.equal(decodeURIComponent(ui.log.opened.at(-1)), 'obsidian://new?file=이음/이음 홈&clipboard=true&overwrite=true');
  assert.match(ui.log.copied.at(-1), /# 이음 홈[\s\S]*```base/);
  assert.doesNotMatch(ui.html('#detail'), /data-note="이음 홈"/);
  await ui.press('home');
  assert.match(ui.html('#modal'), /이음 홈<small>[^<]*이 기기에서 보냄[\s\S]*행사·강연<small>[\s\S]*data-vault="home-zip"/);
  await ui.press('home-zip');
  const bytes = Buffer.from(await ui.log.files.at(-1).blob.arrayBuffer());
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 2);
  assert.ok(bytes.includes(Buffer.from('이음/분야/행사·강연.md')));
  assert.doesNotMatch(ui.html('#detail').split('vault-help')[1] ?? '', /모음 보내기/);
});

// ── 옵시디언 폴더에 저절로 넣기 ──
// 브라우저의 폴더와 저장소를 흉내 낸다. tree의 글자는 파일, 객체는 폴더다.
function folder(name = '내 보관함', tree = { '.obsidian': {} }) {
  const log = { writes: [] }, gone = (n) => Object.assign(Error(n + ' 없음'), { name: 'NotFoundError' });
  const dir = (name, node, at) => ({ kind: 'directory', name,
    async getDirectoryHandle(n, o = {}) { if (typeof node[n] === 'string') throw Object.assign(Error('파일임'), { name: 'TypeMismatchError' }); if (!node[n]) { if (!o.create) throw gone(n); node[n] = {}; } return dir(n, node[n], at + n + '/'); },
    async getFileHandle(n, o = {}) {
      if (typeof node[n] !== 'string') { if (!o.create || node[n]) throw gone(n); node[n] = ''; }
      return { getFile: async () => ({ text: async () => node[n] }), createWritable: async () => { let s = ''; return { write: async (x) => { s += x; }, close: async () => { node[n] = s; log.writes.push(at + n); } }; } };
    },
    async removeEntry(n) { if (!(n in node)) throw gone(n); delete node[n]; },
  });
  const root = Object.assign(dir(name, tree, ''), { state: 'granted', queryPermission: async () => root.state, requestPermission: async () => (root.state = root.answer ?? 'granted') });
  const flat = (node = tree, at = '') => Object.entries(node).flatMap(([k, v]) => (typeof v === 'string' ? [at + k] : flat(v, at + k + '/')));
  return { root, tree, log, files: () => flat().sort(), read: (p) => p.split('/').reduce((n, k) => n?.[k], tree), put: (p, text) => { const parts = p.split('/'); parts.slice(0, -1).reduce((n, k) => n[k], tree)[parts.at(-1)] = text; } };
}
function browserStore(kv = new Map()) {
  const later = (r, name) => queueMicrotask(() => r[name]?.());
  return { kv, open() {
    const open = { result: { close() {}, transaction() { const t = { objectStore: () => ({ get: (k) => ({ result: kv.get(k) }), put: (v, k) => (kv.set(k, v), {}), delete: (k) => (kv.delete(k), {}) }) }; later(t, 'oncomplete'); return t; } } };
    later(open, 'onsuccess');
    return open;
  } };
}
const disk = (pc, store = browserStore()) => ({ globals: { showDirectoryPicker: async () => pc.root, indexedDB: store } });
const finish = async (f, id, text = '### 결론\n좌석 40석\n분야: 행사·강연\n꼬리표: 강연') => { await f.api('/api/result', { id, role: 'duet', text: '듀엣 결과' }); return f.api('/api/final', { id, text }); };
// 끝낸 뒤 결과물 선반에서 지식 창고로 넘긴 업무
const done = async (f, id, text) => { await finish(f, id, text); return f.api('/api/knowledge', { action: 'keep', jobs: [id] }); };

test('폴더 연결 · 폴더를 한 번 고르면 지식 창고로 넘긴 업무와 첫 화면, 분야 모음이 저절로 들어가고 다음에 열어도 이어진다', async (t) => {
  const f = fixture(t), one = await add(f), two = await add(f, { title: '예산 점검' }), three = await add(f, { title: '넘기지 않은 일' }), pc = folder(), store = browserStore();
  await done(f, one.id);
  await finish(f, three.id, '### 결론\n넘기지 않음\n분야: 기타 메모');
  assert.doesNotMatch((await screen(f)).html(), /data-vault="link"/, '폴더를 고를 수 없는 브라우저에는 단추가 없다');
  const ui = await screen(f, disk(pc, store));
  assert.match(ui.html(), /data-vault="link"[^>]*>옵시디언 폴더 연결/);
  await ui.press('link');
  const first = `이음/업무/${sign}-업무-0001 시민 강연 정리.md`;
  assert.deepEqual(pc.files(), ['이음/분야/행사·강연.md', first, '이음/이음 홈.md'], '보고가 없는 업무와 넘기지 않은 업무는 넣지 않는다');
  assert.match(pc.read(first), /\n분야: "행사·강연"\n[\s\S]*## 결론\n\n좌석 40석/);
  assert.match(ui.html('#vault-foot'), /내 보관함[^<]*에 저절로 넣고 있습니다[\s\S]*data-vault="unlink"/);
  assert.match(ui.log.toasts.at(-1), /글 3개/);
  ui.ctx.look(one.id);
  assert.doesNotMatch(ui.html('#detail'), /data-vault="send"/);
  assert.match(ui.html('#detail'), /저절로 들어갑니다/);
  ui.ctx.look(two.id);
  assert.match(ui.html('#detail'), /data-vault="send"/, '진행 중인 업무는 손으로 보낼 수 있다');
  ui.ctx.look(three.id);
  assert.match(ui.html('#detail'), /data-vault="send"/, '넘기지 않은 업무도 손으로는 보낼 수 있다');
  // 지식 창고로 넘기면 누르지 않아도 들어간다
  await done(f, two.id, '### 결론\n예산 맞음\n분야: 기타');
  await ui.ctx.load();
  await ui.ctx.vaultDiskSync();
  assert.ok(pc.files().includes(`이음/업무/${sign}-업무-0002 예산 점검.md`));
  assert.ok(pc.files().includes('이음/분야/기타.md'));
  // 바뀐 것이 없으면 다시 쓰지 않는다
  const wrote = pc.log.writes.length;
  await ui.ctx.load();
  await ui.ctx.vaultDiskSync();
  assert.equal(pc.log.writes.length, wrote);
  // 다음에 열어도 이어진다
  const again = await screen(f, disk(pc, store));
  await again.ctx.vaultDiskWake();
  assert.match(again.html('#vault-foot'), /에 저절로 넣고 있습니다/);
  assert.equal(pc.log.writes.length, wrote);
});

// 끝난 의논: 실제 규칙(shared/debate.js)으로 피클의 최종 보고까지 간 방을 표에 넣는다
const talkRules = runInNewContext(readFileSync('shared/debate.js', 'utf8') + '\n;debateRules');
function finalTalk(sql, title) {
  let d = talkRules.create('owner', { title, goal: '알맞은 때를 정하세요.', participants: ['pickle', 'duet', 'dots'], rounds: 1, mode: 'free', options: [] }, 1);
  for (const role of ['duet', 'dots']) d = talkRules.apply(d, d.turn, { action: 'speak', text: role + '의 의견입니다.' }, 2 + d.messages.length);
  d = talkRules.apply(d, 'pickle', { action: 'conclude', summary: '두 안을 견줬습니다.', agreement: '직장인이 오기 쉬워야 합니다.', dissent: '학생은 평일이 낫습니다.', pending: '대관 날짜 확인', recommendation: '토요일 오후 2시에 엽니다.' }, 2 + d.messages.length);
  return Number(sql.prepare('INSERT INTO ieum_debate(owner,participants,turn,status,version,body,request_id,updated) VALUES(?,?,?,?,1,?,?,?)')
    .run(owner, JSON.stringify(d.participants), d.turn ?? null, d.status, JSON.stringify({ room: d }), 'talk-' + title, 1798383600).lastInsertRowid);
}

test('폴더 연결 · 결과물 선반에서 넘기면 그 자리에서 옵시디언 폴더에도 들어갔다고 알리고, 넘긴 의논의 결론도 글로 들어간다', async (t) => {
  const f = fixture(t), one = await add(f), pc = folder(), ui = await screen(f, disk(pc));
  await finish(f, one.id);
  const room = finalTalk(f.sql, '봄 행사 날짜');
  await ui.ctx.load();
  await ui.press('link');
  const first = `이음/업무/${sign}-업무-0001 시민 강연 정리.md`, talk = `이음/의논/${sign}-의논-${String(room).padStart(4, '0')} 봄 행사 날짜.md`;
  assert.equal(pc.files().includes(first), false, '넘기기 전에는 넣지 않는다');
  await ui.click('results-op', 'keep', String(one.id));
  assert.ok(pc.files().includes(first), '넘기면 기다리지 않아도 들어간다');
  assert.match(ui.ctx.resultsPage(), /class="rs-said" role="status"><p><b>지식 창고로 1건을 넘겼습니다\.<\/b> 업무도 완료로 정리했습니다\. 옵시디언 폴더 ‘내 보관함’에도 넣었습니다\./);
  assert.doesNotMatch(ui.ctx.resultsPage().split('rs-said')[1].split('</div></div>')[0], /data-vault="(link|send)"/, '이미 들어갔으면 넣으라는 단추를 보이지 않는다');
  // 의논의 결론
  await ui.click('results-op', 'keep', 'room-' + room);
  assert.ok(pc.files().includes(talk));
  assert.match(pc.read(talk), /^---\n번호: \d+\n종류: 의논\n[\s\S]*## 추천안과 다음 조치\n\n토요일 오후 2시에 엽니다\.\n\n## 토론 요약\n\n두 안을 견줬습니다\./);
  // 바뀐 것이 없으면 다시 쓰지도, 서버에 다시 묻지도 않는다
  const wrote = pc.log.writes.length, asked = ui.log.calls.length;
  await ui.ctx.vaultDiskSync();
  assert.equal(pc.log.writes.length, wrote);
  assert.deepEqual(ui.log.calls.slice(asked), ['/api/knowledge'], '무엇을 넘겼는지만 다시 읽는다');
});

test('보내기 · 폴더를 연결하지 않은 기기에서는 넘긴 의논의 결론을 옵시디언으로 하나씩 보낸다', async (t) => {
  const f = fixture(t), room = finalTalk(f.sql, '봄 행사 날짜'), ui = await screen(f);
  await f.api('/api/knowledge', { action: 'keep', rooms: [room] });
  const note = (await f.api('/api/knowledge', { action: 'list' })).notes[0];
  const b = { dataset: { vault: 'talk-send', id: String(note.id), note: String(room) }, innerHTML: '' };
  await ui.ctx.vaultClick(b);
  assert.match(ui.log.copied[0], /^---\n번호: \d+\n종류: 의논\n[\s\S]*## 추천안과 다음 조치\n\n토요일 오후 2시에 엽니다\./);
  assert.equal(decodeURIComponent(ui.log.opened[0]), 'obsidian://new?file=이음/의논/' + sign + '-의논-' + String(room).padStart(4, '0') + ' 봄 행사 날짜&clipboard=true&overwrite=true');
});

test('폴더 연결 · 옵시디언에서 고친 글은 따로 두고 바꾸고, 분야를 바꾸면 글도 따라 바뀐다', async (t) => {
  const f = fixture(t), { id } = await add(f), pc = folder(), ui = await screen(f, disk(pc));
  await done(f, id);
  await ui.ctx.load();
  await ui.press('link');
  const path = `이음/업무/${sign}-업무-0001 시민 강연 정리.md`;
  pc.put(path, pc.read(path) + '\n내가 적은 메모\n');
  await ui.ctx.vaultFieldSet(id, 'AI 기술');
  await ui.ctx.vaultDiskSync();
  assert.match(pc.read(path), /\n분야: "AI 기술"\n/);
  assert.doesNotMatch(pc.read(path), /내가 적은 메모/);
  const kept = pc.files().filter((p) => p.startsWith('바꾸기 전 글 (이음)/'));
  assert.equal(kept.length, 1);
  assert.match(pc.read(kept[0]), /내가 적은 메모/);
  assert.match(ui.log.toasts.join('\n'), /고친 글 1개는[^\n]*바꾸기 전 글/);
  assert.ok(pc.files().includes('이음/분야/AI 기술.md'));
  // 고치지 않은 글은 따로 두지 않는다
  await ui.ctx.vaultFieldSet(id, '기타');
  await ui.ctx.vaultDiskSync();
  assert.equal(pc.files().filter((p) => p.startsWith('바꾸기 전 글 (이음)/')).length, 1);
  assert.match(pc.read(path), /\n분야: "기타"\n/);
});

test('폴더 연결 · 허락이 풀리면 한 번 눌러 다시 잇고, 보관함이 아닌 폴더는 먼저 묻고, 끊으면 넣지 않는다', async (t) => {
  const f = fixture(t), { id } = await add(f), plain = folder('문서', {}), store = browserStore(), ui = await screen(f, disk(plain, store));
  await done(f, id);
  await ui.ctx.load();
  await ui.press('link');
  assert.match(ui.html('#modal'), /문서[\s\S]*옵시디언 설정이 보이지 않습니다[\s\S]*data-vault="link-sure"/);
  assert.deepEqual(plain.files(), []);
  await ui.press('link-sure');
  assert.equal(plain.files().length, 3);
  // 다음에 열었더니 허락이 풀려 있다
  plain.root.state = 'prompt';
  const again = await screen(f, disk(plain, store));
  await again.ctx.vaultDiskWake();
  assert.match(again.html('#vault-foot'), /다시 허락해 주세요[\s\S]*data-vault="relink"/);
  plain.root.answer = 'denied';
  await again.press('relink');
  assert.match(again.html('#vault-foot'), /data-vault="relink"/);
  plain.root.answer = 'granted';
  await again.press('relink');
  assert.match(again.html('#vault-foot'), /에 저절로 넣고 있습니다/);
  // 끊으면 글은 남고 더 넣지 않는다
  await again.press('unlink');
  assert.match(again.html('#vault-foot'), /data-vault="link"/);
  assert.equal(plain.files().length, 3);
  assert.equal(store.kv.get('dir'), undefined);
  const wrote = plain.log.writes.length;
  await again.ctx.vaultFieldSet(id, '기타');
  await again.ctx.vaultDiskSync();
  assert.equal(plain.log.writes.length, wrote);
});

// ── 지식 노트 만들기 ──
test('지식 노트 · 주제 한 줄로 피클에게 나눠 맡기고, 꺼 둔 비서는 후보에서 뺀다', async (t) => {
  const f = fixture(t);
  await f.api('/api/roleswitch', { action: 'set', role: 'grok', enabled: false });
  const ui = await screen(f);
  assert.match(ui.ctx.knowledgeCard(), /<form id="knowledge"[\s\S]*name="topic"[\s\S]*name="note"[\s\S]*지식 노트 만들기<\/button>/);
  await assert.rejects(ui.ctx.knowledgeStart(' ', ''), /주제를 적어 주세요/);
  await ui.ctx.knowledgeStart('지역 축제 지원 제도', '경북 위주로');
  const { plans } = await f.api('/api/pickleplan', { action: 'list' });
  assert.equal(plans.length, 1);
  const [p] = plans;
  assert.equal(p.title, '지식 노트 · 지역 축제 지원 제도');
  assert.equal(p.source, '주제: 지역 축제 지원 제도\n\n꼭 다룰 것:\n경북 위주로');
  assert.equal(p.directive, ui.ctx.knowledgeDirective());
  assert.deepEqual([...p.roles], ['duet', 'muse', 'dots', 'gemini']);
  assert.equal(p.workflow, 'parallel');
  assert.equal(ui.ctx.now().mode, 'notes', '맡긴 뒤에는 지식 노트 화면의 ‘진행 중’에 보인다');
  assert.match(ui.html().split('aria-label="진행 중"')[1], /지역 축제 지원 제도[\s\S]*영역을 나누는 중/);
  assert.match(ui.node('#notice').textContent, /피클에게 맡겼습니다/);
  // 비서 화면에는 만드는 칸이 없다
  const agent = await screen(f, { path: '/agent', headers: await f.browser('pickle') });
  assert.equal(agent.ctx.knowledgeCard(), '');
});

test('지식 노트 화면 · 문서 제작 자리에 쓰기·진행 중·완료가 차례로 보이고, 예전 문서 제작은 ‘문서 파일 만들기’ 단추 하나로 남는다', async (t) => {
  const f = fixture(t), rules = (await screen(f)).ctx.knowledgeDirective();
  const writing = await f.api('/api/jobs', { request_id: 'n1', title: '지식 노트 · 지역 축제 지원 제도', source: '주제: 지역 축제 지원 제도', roles: ['duet', 'dots'], directive: rules, tasks: { duet: '국비 지원 제도', dots: '지방비 지원 제도' } });
  await f.api('/api/result', { id: writing.id, role: 'duet', text: '### 요약\n국비 공모는 3월\n\n# 국비 지원 제도\n\n## 핵심 내용\n내용' });
  const done = await f.api('/api/jobs', { request_id: 'n2', title: '지식 노트 · 이차전지 동향', source: '주제: 이차전지 동향', roles: ['duet'], directive: rules });
  await f.api('/api/result', { id: done.id, role: 'duet', text: '# 양극재\n\n## 핵심 내용\n내용' });
  await f.api('/api/final', { id: done.id, text: '양극재 한 영역을 정리했습니다.\n분야: 산업' });
  await f.api('/api/pickleplan', { action: 'create', request_id: 'n3', title: '지식 노트 · 탄소중립 정책', source: '주제: 탄소중립 정책', directive: rules, roles: ['duet'], roles_locked: false, workflow: 'parallel', dispatch: true });
  const plain = await add(f); // 지식 노트가 아닌 업무는 이 화면에 나오지 않는다
  const ui = await screen(f);
  ui.ctx.go('notes');
  await ui.ctx.notesReady();
  let html = ui.html();
  assert.match(html, /<h1>지식 노트<\/h1>/);
  assert.match(html, /<form id="knowledge"[\s\S]*name="topic"/);
  assert.match(html, /다 쓰면 지식 창고에 저절로 들어가고/);
  const part = (label) => html.split(`aria-label="${label}"`)[1]?.split('</section>')[0] || '';
  // 진행 중: 메인이 아직 나누지 않은 것과, 비서마다 맡은 영역
  assert.match(part('진행 중'), /탄소중립 정책[\s\S]*영역을 나누는 중/);
  assert.match(part('진행 중'), /지역 축제 지원 제도[\s\S]*듀엣<\/b> 국비 지원 제도[\s\S]*다 씀[\s\S]*닷츠<\/b> 지방비 지원 제도[\s\S]*쓰는 중/);
  assert.doesNotMatch(part('진행 중'), /이차전지|시민 강연/);
  // 완료: 저절로 지식 창고에 들어가 있고, 옵시디언으로 받을 수 있다
  assert.match(part('완료'), /지식 창고에 있음[\s\S]*이차전지 동향/);
  assert.match(part('완료'), new RegExp(`data-vault="know" data-id="${done.id}"`));
  assert.match(part('완료'), new RegExp(`data-action="notes-op" data-value="view" data-id="${done.id}"`));
  assert.doesNotMatch(part('완료'), /지역 축제|시민 강연/);
  assert.match(html, /aria-label="옵시디언 연결"/);
  // 예전 문서 제작(파일 만들기)은 옆 보기로 남는다
  assert.match(html, /<a class="nt-file" href="#compose">문서 파일 만들기<\/a>/);
  assert.match(html, /<a href="#notes" aria-current="page">[\s\S]*?지식 노트<\/span><\/a>/, '일감 메뉴의 ‘문서 제작’ 자리가 ‘지식 노트’다');
  assert.doesNotMatch(html, /문서 제작/);
  ui.ctx.go('compose');
  ui.ctx.render();
  html = ui.html();
  assert.match(html, /<h1>문서 파일 만들기<\/h1>/, '들어가는 단추와 화면 제목이 같은 이름이다');
  assert.doesNotMatch(html, /문서 제작/, '소유자 화면에는 옛 이름이 없다');
  assert.doesNotMatch(html, /<form id="knowledge"/);
  assert.match(html, /<a href="#notes" aria-current="page">/, '문서 파일 만들기에 있어도 지식 노트 칸에 불이 켜진다');
  ui.ctx.go('notes');
  ui.ctx.render();
  // 완료한 글을 열면 결과물 화면에서 대화와 옵시디언 글을 본다
  await ui.click('notes-op', 'view', String(done.id));
  assert.equal(ui.ctx.now().mode, 'office');
  assert.equal(ui.log.replaced.at(-1), '/room#results', '주소가 결과물로 바뀐다(이 시험의 가짜 주소는 따라 바뀌지 않아 화면 내용은 연습 협업실에서 본다)');
  // 비서 화면에는 지식 노트가 없고 문서 파일 만들기만 보인다
  const agent = await screen(f, { path: '/agent', headers: await f.browser('pickle') });
  agent.ctx.go('compose');
  agent.ctx.render();
  assert.match(agent.html(), /data-action="compose" aria-current="page">[\s\S]*?<\/svg>문서 파일 만들기<\/button>/, '비서 화면의 탭');
  assert.match(agent.html(), /data-action="debate" >[\s\S]*?<\/svg>의논방<\/button>/, '비서 화면의 탭');
  assert.doesNotMatch(agent.html(), /문서 제작|토론방/, '비서 화면도 소유자 화면과 같은 이름을 쓴다');
  assert.doesNotMatch(agent.html(), /지식 노트 만들기|href="#notes"/);
  void plain;
});

test('지식 노트 · 업무에서 글을 하나씩 옵시디언으로 보내거나 압축 파일 하나로 받는다', async (t) => {
  const f = fixture(t), rules = (await screen(f)).ctx.knowledgeDirective();
  const { id } = await f.api('/api/jobs', { request_id: 'k1', title: '지식 노트 · 지역 축제 지원 제도', source: '주제: 지역 축제 지원 제도', roles: ['duet', 'dots'], directive: rules, tasks: { duet: '국비 지원 제도', dots: '지방비 지원 제도' } });
  await f.api('/api/result', { id, role: 'duet', text: '### 요약\n국비는 공모가 중심입니다.\n\n# 국비 지원 제도\n## 핵심 내용\n- 공모는 1월\n\n꼬리표: 축제, 국비' });
  await f.api('/api/result', { id, role: 'dots', text: '지방비는 도와 시가 나눠 냅니다.' });
  const plain = await add(f), ui = await screen(f), no = String(id).padStart(4, '0');
  ui.ctx.look(plain.id);
  assert.doesNotMatch(ui.html('#detail'), /data-vault="know"/, '보통 업무에는 없다');
  ui.ctx.look(id);
  assert.match(ui.html('#detail'), /data-vault="know"[^>]*>지식 노트 받기/);
  await ui.press('know', id);
  const box = ui.html('#modal');
  assert.match(box, /목차[\s\S]*data-vault="know-send" data-id="\d+" data-note="index"/);
  assert.match(box, /듀엣 · 국비 지원 제도[\s\S]*data-note="duet"[\s\S]*닷츠 · 지방비 지원 제도[\s\S]*data-note="dots"/);
  assert.match(box, /data-vault="know-zip"[^>]*>압축 파일로 모두 받기/);
  // 하나씩 보내기
  const b = { dataset: { vault: 'know-send', id, note: 'duet' }, innerHTML: '' };
  await ui.ctx.vaultClick(b);
  assert.match(ui.log.copied.at(-1), /^---\n번호: \d+\n종류: 지식 노트\n[\s\S]*영역: "국비 지원 제도"/);
  assert.equal(decodeURIComponent(ui.log.opened.at(-1)), 'obsidian://new?file=이음/지식/지역 축제 지원 제도/' + sign + '-지식-' + no + ' 듀엣 국비 지원 제도&clipboard=true&overwrite=true');
  // 한꺼번에 받기: 목차 하나와 비서 글 둘
  await ui.press('know-zip', id);
  const { name, blob } = ui.log.files.at(-1), bytes = Buffer.from(await blob.arrayBuffer());
  assert.equal(name, '이음-지식-' + sign + '-' + no + '.zip');
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 3);
  for (const part of ['목차', '듀엣 국비 지원 제도', '닷츠 지방비 지원 제도']) assert.ok(bytes.includes(Buffer.from('이음/지식/지역 축제 지원 제도/' + sign + '-지식-' + no + ' ' + part + '.md')), part);
});

test('지식 노트 · 전체 받기에도 비서별 글과 목차가 함께 들어간다', async (t) => {
  const f = fixture(t), rules = (await screen(f)).ctx.knowledgeDirective();
  const { id } = await f.api('/api/jobs', { request_id: 'k2', title: '지식 노트 · 돌봄 정책', source: '주제: 돌봄 정책', roles: ['duet'], directive: rules });
  await f.api('/api/result', { id, role: 'duet', text: '# 노인 돌봄\n내용' });
  const ui = await screen(f);
  await ui.press('all');
  ui.node('#vault-range').value = 'all';
  await ui.press('zip');
  const bytes = Buffer.from(await ui.log.files.at(-1).blob.arrayBuffer()), no = String(id).padStart(4, '0');
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 5, '업무 글 하나 + 목차 + 비서 글 + 첫 화면 + 분야 모음');
  assert.ok(bytes.includes(Buffer.from('이음/지식/돌봄 정책/' + sign + '-지식-' + no + ' 듀엣 노인 돌봄.md')));
});
