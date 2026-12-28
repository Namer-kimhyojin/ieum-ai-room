// 업무함에서 글 속까지 찾기, 이어진 업무, 옵시디언으로 보내기, 전체 받기(ui/vault.js). 묶은 화면 코드를 브라우저 없이 돌린다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const sign = existsSync('ieum-install.json') ? 'S' : 'C';
async function screen(f, { path = '/room', headers = account(owner), clipboard = 'item' } = {}) {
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
    fetch: (url, o) => { log.calls.push(url); return worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...headers } }), f.env); },
  };
  await runInNewContext('this.look=(id)=>{pick=id;mobileDetail=true;draw();};this.find=(s)=>{term=s;draw();};this.now=()=>({pick,mode,mobileDetail});' + js, ctx);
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
  assert.match(ui.log.copied[0], new RegExp('^---\n번호: ' + id + '\n[\\s\\S]*## 처음 맡긴 글\n\n12월 20일 14시, 가온홀 2층\n$'));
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
  assert.equal(bytes.readUInt16LE(bytes.length - 12), 12);
  assert.ok(bytes.includes(Buffer.from('이음/업무/' + sign + '-업무-0012 ')));
});
