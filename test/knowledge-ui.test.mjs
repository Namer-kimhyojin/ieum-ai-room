// 지식 창고(화면): 원탁 옆의 점수 칸과, 글 목록·찾기·옵시디언 글 읽어 오기 창(ui/knowledge.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const pure = () => {
  const ctx = { TextEncoder, document: { addEventListener() {} } };
  runInNewContext(readFileSync('ui/knowledge.js', 'utf8') + ';this.level=knowledgeLevel;this.pick=knowledgePick;this.pack=knowledgePack;this.codeDir=knowledgeCodeDir;', ctx);
  return ctx;
};
const battery = '# 이차전지 특화단지 현황\n\n## 기업\n\n양극재 생산 기업이 블루밸리 산업단지에 모여 있습니다.';

test('점수 · 100점마다 한 단계 오른다', () => {
  const { level } = pure();
  assert.deepEqual({ ...level(0) }, { level: 1, into: 0, next: 100 });
  assert.deepEqual({ ...level(320) }, { level: 4, into: 20, next: 80 });
});

test('고르기 · 글만 남기고 숨김 폴더, 프로그램 폴더, 글이 아닌 파일, 너무 긴 글, 이음이 내보낸 글은 뺀다', () => {
  const { pick } = pure();
  const got = pick([{ path: '보관함/.obsidian/app.json', size: 10 }, { path: '보관함/사진.png', size: 10 }, { path: '보관함/이음/업무/5 강연.md', size: 10 },
    { path: '보관함/긴 글.md', size: 300000 }, { path: '보관함/포항/이차전지.md', size: 900 }, { path: '메모.txt', size: 20 }, { path: '보관함/.trash/옛 글.md', size: 5 },
    { path: '보관함/교재/web-landing/node_modules/cross-spawn/README.md', size: 900 }, { path: '보관함/교재/web-landing/node_modules/csstype/index.js', size: 900 }, { path: '보관함/실습/venv/Lib/site-packages/pip/LICENSE.txt', size: 900 }]);
  assert.deepEqual([...got.take], [4, 5]);
  assert.deepEqual({ ...got.skipped }, { hidden: 2, code: 3, other: 1, big: 1, own: 1 });
  // 폴더 이름이 비슷할 뿐인 글은 남긴다.
  assert.deepEqual([...pick([{ path: '보관함/node_modules 정리법.md', size: 10 }, { path: '보관함/venv 쓰는 법/메모.md', size: 10 }]).take], [0, 1]);
});

test('고르기 · 연결된 폴더를 훑을 때 들어가지 않을 폴더', () => {
  const { codeDir } = pure();
  assert.deepEqual(['node_modules', 'site-packages', '__pycache__', 'venv', '포항', 'node_modules 정리법'].map((x) => codeDir(x)), [true, true, true, true, false, false]);
});

test('나눠 보내기 · 한 번에 50건, 35만 바이트를 넘지 않게 묶는다', () => {
  const { pack } = pure();
  const small = Array.from({ length: 120 }, (_, i) => ({ path: i + '.md', text: '가' }));
  assert.deepEqual([...pack(small)].map((p) => p.length), [50, 50, 20]);
  const big = Array.from({ length: 5 }, (_, i) => ({ path: i + '.md', text: '가'.repeat(50000) }));
  const packs = [...pack(big)];
  assert.deepEqual(packs.map((p) => p.length), [2, 2, 1]);
  for (const p of packs) assert.ok(new TextEncoder().encode(JSON.stringify(p)).length < 400000);
});

async function screen(f) {
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  const nodes = new Map(), saved = new Map(), log = { toasts: [] };
  const node = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: '', textContent: '', open: false, disabled: false, hidden: false, value: '', dataset: {}, style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false }, showModal() { this.open = true; }, close() { this.open = false; },
      setAttribute() {}, removeAttribute() {}, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [], focus() {}, scrollIntoView() {}, closest: () => null, append() {}, remove() {} });
    return nodes.get(s);
  };
  const ctx = {
    document: { querySelector: node, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null, createElement: () => node('made'), hidden: false, activeElement: null },
    location: new URL('/room#office', site), URLSearchParams, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto, Blob, TextEncoder, URL, FormData,
    localStorage: { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v), removeItem: (k) => saved.delete(k) },
    navigator: { clipboard: { writeText: async () => {} }, userAgent: 'Windows NT 10.0' },
    window: { addEventListener() {}, scrollTo() {}, getSelection: () => null }, history: { replaceState() {} },
    fetch: (url, o = {}) => worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...account(owner) } }), f.env),
  };
  await runInNewContext('this.know=()=>knowledge;' + js, ctx);
  const html = (s = '#root') => node(s).innerHTML;
  const settle = async (ok) => { for (let i = 0; i < 100 && !ok(); i++) await new Promise((r) => setTimeout(r, 10)); };
  await settle(() => html().includes('of-know'));
  return { ctx, html, log, settle, click: (value, id) => ctx.click({ dataset: { action: 'knowledge-op', value, id } }) };
}
const part = (html, cls) => html.split('<section class="' + cls + '"')[1]?.split('</section>')[0] || '';
const words = (html) => html.replace(/<[^>]+>/g, ' ');
const hard = /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회|HTTP|JSON|RAG/;

test('원탁 · 지식 창고 칸에 점수와 글 수를 보이고, 글이 없으면 어떻게 쌓이는지 알린다', async (t) => {
  const f = fixture(t), empty = await screen(f);
  assert.match(part(empty.html(), 'of-know'), /아직 넘긴 글이 없습니다/);
  assert.match(part(empty.html(), 'of-know'), /data-action="office-op" data-value="store"/, '지식 창고 열기는 결과물 화면의 지식 창고로 간다');
  await f.api('/api/knowledge', { action: 'import', consent: true, notes: [{ path: '이차전지.md', text: battery }] });
  const ui = await screen(f), card = part(ui.html(), 'of-know');
  assert.match(card, /<b>10<\/b>점/);
  assert.match(card, /1단계/);
  assert.match(card, /<progress max="100" value="10"/);
  assert.match(words(card), /글 1건 · 새 업무에 쓰임 0번/);
  assert.doesNotMatch(words(card), hard, '쉬운 말만 쓴다');
});

test('지식 창고 창 · 쌓인 글, 찾아보기, 옵시디언 글 읽어 오기가 한 창에 있고, 글마다 쓰기를 끌 수 있다', async (t) => {
  const f = fixture(t);
  await f.api('/api/knowledge', { action: 'import', consent: true, notes: [{ path: '포항/이차전지.md', text: battery }] });
  const ui = await screen(f);
  await ui.click('open');
  await ui.settle(() => ui.html('#modal').includes('kn-list'));
  const win = ui.html('#modal');
  assert.match(win, /지식 창고/);
  assert.match(win, /<form id="know-find"/);
  assert.match(win, /이차전지 특화단지 현황/);
  assert.match(win, /type="checkbox" data-know="use" data-id="\d+" checked/);
  assert.match(win, /type="file" webkitdirectory multiple data-know="pick"/);
  assert.match(win, /type="file" multiple accept="[^"]*\.md[^"]*" data-know="pick"/);
  assert.match(words(win), /AI 비서들이 업무를 할 때 읽/, '누가 읽게 되는지 알린다');
  assert.doesNotMatch(words(win), hard, '쉬운 말만 쓴다');
  assert.doesNotMatch(win, / style="/, '꾸밈은 CSS로만 한다');
  // 찾아보기
  await ui.ctx.know().find({ q: '양극재 기업' });
  assert.match(ui.html('#modal'), /찾은 글 1건/);
  assert.match(ui.html('#modal'), /블루밸리 산업단지/);
  await ui.ctx.know().find({ q: '우주 망원경' });
  assert.match(ui.html('#modal'), /낱말이 겹치는 글이 없습니다/);
  // 쓰기 끄기
  const id = Number(/data-know="use" data-id="(\d+)"/.exec(win)[1]);
  await ui.ctx.know().use(id, false);
  assert.match(ui.html('#modal'), new RegExp('data-know="use" data-id="' + id + '">'), '끈 글은 표시가 풀린다');
  assert.match(part(ui.html(), 'of-know'), /아직 넘긴 글이 없습니다/, '원탁의 점수도 바로 바뀐다');
  // 읽어 보기
  await ui.click('read', String(id));
  await ui.settle(() => ui.html('#modal').includes('kn-text'));
  assert.match(ui.html('#modal'), /양극재 생산 기업이/);
});

test('읽어 오기 · 고른 글을 보여 주고, 동의한 뒤에만 보내며, 표시를 푼 글은 보내지 않는다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  const file = (path, text) => ({ name: path.split('/').pop(), webkitRelativePath: path, size: text.length * 3, text: async () => text });
  await ui.click('open');
  await ui.ctx.know().picked([file('보관함/포항/이차전지.md', battery), file('보관함/일기.md', '# 일기\n\n오늘은 비가 왔다.'), file('보관함/.obsidian/app.json', '{}'), file('보관함/이음/업무/1.md', '# 지난 업무')]);
  const ask = ui.html('#modal');
  assert.match(ask, /<form id="know-import"/);
  assert.match(ask, /<b>2<\/b>건을 읽어 옵니다/);
  assert.match(ask, /보관함\/포항\/이차전지\.md/);
  assert.match(words(ask), /뺀 것: 이음이 내보낸 글 1건, 숨김 폴더의 파일 1개/);
  assert.match(words(ask), /바깥 회사의 AI 서비스/);
  assert.match(ask, /동의하고 읽어 오기/);
  assert.deepEqual((await f.api('/api/knowledge', { action: 'list' })).notes, [], '고르기만 해서는 보내지 않는다');
  // '일기'의 표시를 풀고 보낸다.
  await ui.ctx.know().send(['0']);
  await ui.settle(() => ui.html('#modal').includes('know-find'));
  const { notes, summary } = await f.api('/api/knowledge', { action: 'list' });
  assert.deepEqual(notes.map((n) => n.ref), ['보관함/포항/이차전지.md']);
  assert.deepEqual(summary, { count: 1, used: 0, points: 10 });
  assert.match(ui.html('#modal'), /이차전지 특화단지 현황/);
  assert.match(part(ui.html(), 'of-know'), /<b>10<\/b>점/);
});
