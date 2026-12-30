// 업무함 화면: 무엇이 먼저 보이고 무엇이 접혀 있는지. 묶은 화면 코드(/app.js)를 브라우저 없이 돌려 글자로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const personal = existsSync('ieum-install.json');
const job = { request_id: 'j1', title: '시민 강연 안내문', source: '1월 14일 14시, 가온홀 2층', roles: ['duet', 'dots'] };
// 콘텐츠 업무가 비서에게 보내는 고정 지시문. 서버 코드에서 그대로 꺼내, 문구가 바뀌면 이 시험이 먼저 알린다.
const directive = new Function('contentNames', readFileSync('worker/content.js', 'utf8').match(/const contentDirective = [\s\S]*?\.join\('\\n'\);/)[0] +
  '\nreturn contentDirective;')((list) => list.join('·'))(['인스타그램', '쓰레드', '페이스북 페이지'], 'review');
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');

async function screen(f, { path = '/room', headers = account(owner) } = {}) {
  const js = await (await worker.fetch(new Request(site + '/app.js'), {})).text();
  const nodes = new Map();
  const querySelector = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: '', open: false, disabled: false, showModal() { this.open = true; }, close() { this.open = false; }, setAttribute() {}, removeAttribute() {}, addEventListener() {}, focus() {}, querySelector });
    return nodes.get(s);
  };
  const ctx = {
    document: { querySelector, querySelectorAll: () => [], addEventListener() {}, getElementById: () => null },
    location: new URL(path, site), URLSearchParams, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto,
    window: { addEventListener() {}, scrollTo() {} }, history: { replaceState() {} },
    fetch: (url, o) => worker.fetch(new Request(site + url, { ...o, headers: { ...o.headers, Origin: site, ...headers } }), f.env),
  };
  await runInNewContext(js, ctx);
  const html = (s = '#root') => querySelector(s).innerHTML;
  return { ctx, html, click: (action, value, id, extra = {}) => ctx.click({ dataset: { action, value, id, ...extra } }) };
}
// 접힌 곳을 뺀, 처음부터 눈에 보이는 글. 접은 줄의 제목(summary)은 보이는 것으로 친다.
function seen(html) {
  let out = '', shut = 0;
  const open = [];
  for (const part of html.split(/(<\/?details\b[^>]*>|<\/summary>)/)) {
    if (/^<details/.test(part)) { open.push({ closed: !/\sopen\b/.test(part), counted: false }); }
    else if (part === '</summary>') { const d = open.at(-1); if (d?.closed && !d.counted) { d.counted = true; shut++; } }
    else if (part === '</details>') { if (open.pop()?.counted) shut--; }
    else if (!shut) out += part;
  }
  return out;
}
const words = (html) => seen(html).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

test('업무함 · 제목은 하나, 설명은 한 줄이고 자세한 설명은 안내로 보낸다', async (t) => {
  const f = fixture(t);
  await f.api('/api/jobs', job);
  const html = (await screen(f)).html();
  assert.equal(html.match(/<h1/g).length, 1);
  assert.match(html, /<div class="page-title"><h1>업무함<\/h1><p>[^<]{5,60}<\/p>/);
  // 기본 입구는 작업실의 한마디 창이다. 업무함의 단추는 ‘자세히 맡기기’라는 옅은 보조 단추다
  assert.match(html, /class="page-actions"><button type="button" class="light" data-action="handoff"[^>]*>(?:<svg[\s\S]*?<\/svg>)?자세히 맡기기<\/button>/);
  assert.match(html, /<h1>업무함<\/h1><p>[^<]*작업실에서 한 줄로 맡깁니다<\/p>/);
  assert.doesNotMatch(html, /새 업무<\/button>/);
  assert.doesNotMatch(html, /내 협업실|요청 사항을 먼저 반영해/);
});

test('피클이 나눌 업무 · 콘텐츠 지시문은 한 줄로 풀고 원문은 접어서 그대로 둔다', async (t) => {
  const f = fixture(t);
  const plan = { action: 'create', title: '콘텐츠 · 식빵 보관법', source: '[주제] 식빵', directive, roles: ['duet', 'muse', 'dots'], workflow: 'sequential' };
  await f.api('/api/pickleplan', { ...plan, request_id: 'p1' });
  await f.api('/api/pickleplan', { ...plan, request_id: 'p2', title: '여름 행사 안내', source: '7월 5일', directive: '결과는 <표>로 정리해 줘', workflow: null });
  const ui = await screen(f), html = ui.html();
  assert.match(words(html), /콘텐츠 · 식빵 보관법[\s\S]*인스타그램·쓰레드·페이스북에 올릴 글/);
  assert.doesNotMatch(words(html), /ieum_|upload|배정 대기/);
  assert.match(html, /<summary>비서에게 보낸 글 보기<\/summary>/);
  assert.ok(html.includes(esc(directive)), '비서가 받는 글은 한 글자도 바꾸지 않는다');
  assert.match(seen(html), /결과는 &lt;표&gt;로 정리해 줘/, '내가 쓴 짧은 요청은 그대로 보인다');
  assert.equal([...html.matchAll(/data-action="plan-cancel"/g)].length, 2);
  // 피클 화면에서는 지시문이 펼쳐져 있고, 나눠 맡기는 단추가 있다.
  const lead = await screen(f, { path: '/agent', headers: await f.browser('pickle') });
  assert.ok(seen(lead.html()).includes(esc(directive)));
  assert.match(lead.html(), /data-action="plan-assign"/);
});

test('지금 할 일 · 승인할 글, 챙길 업무, 늦는 비서를 한 묶음에 같은 모양으로 보이고, 없으면 자리도 없다', async (t) => {
  const f = fixture(t);
  await f.api('/api/key', { role: 'duet' });
  await f.client('duet', '/bridge', 'ieum_checkin', { Authorization: 'Bearer ' + (await f.api('/api/key', { role: 'duet' })).key })({});
  await f.api('/api/jobs', job);
  const ui = await screen(f);
  assert.doesNotMatch(ui.html(), /지금 할 일/);
  assert.equal(ui.ctx.todoBand(), '');
  f.sql.prepare('UPDATE ieum_job SET created_at=created_at-400000').run();
  await ui.click('refresh');
  const html = ui.html();
  assert.equal([...html.matchAll(/aria-label="지금 할 일"/g)].length, 1);
  assert.match(html, /지금 할 일 <small>1<\/small>[\s\S]*<li class="todo care-waiting">[\s\S]*#001[\s\S]*data-care="ask"/);
});

test('지금 할 일 · 파일 보관함 안내는 ‘나중에’를 누르면 줄이 사라지고, 다른 할 일은 남는다', async (t) => {
  const f = fixture(t), ui = await screen(f);
  assert.match(ui.html(), personal ? /지금 할 일 <small>1<\/small>/ : /지금 할 일 <small>2<\/small>/);
  assert.match(ui.html(), /<li class="todo storage-hint">/);
  const saved = new Map();
  ui.ctx.localStorage = { getItem: (k) => saved.get(k) ?? null, setItem: (k, v) => saved.set(k, v) };
  await ui.ctx.storageClick('later');
  if (personal) assert.doesNotMatch(ui.html(), /aria-label="지금 할 일"/);
  else assert.match(ui.html(), /지금 할 일 <small>1<\/small>/);
  assert.doesNotMatch(ui.html(), /storage-hint/);
});

test('비서가 하나도 연결되지 않은 새 협업실은 설치 방식에 맞는 시작 화면을 보여 준다', async (t) => {
  const f = fixture(t);
  const html = (await screen(f)).html();
  if (personal) {
    assert.match(html, /id="chatgpt-start"/);
    assert.match(html, /data-target="chatgpt-start-prompt"/);
    assert.match(words(html), /연결 확인 문구 복사[\s\S]*첫 업무 쓰기/);
    assert.doesNotMatch(words(html), /비서를 먼저 연결하세요/);
    return;
  }
  assert.match(html, /지금 할 일[\s\S]*<li class="todo[^"]*">[\s\S]*비서[\s\S]*href="#operations"/);
  assert.match(words(html), /아직 맡긴 일이 없습니다/);
  assert.match(html, /class="thread"/);
});

test('상태 단추 · 확인 필요가 있을 때만 눈에 띄게 표시한다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', { ...job, roles: ['dots'] });
  const ui = await screen(f);
  assert.equal([...ui.html('#tabs').matchAll(/data-action="filter"/g)].length, 4);
  assert.doesNotMatch(ui.html('#tabs'), /stage-alert/);
  await f.api('/api/result', { id, role: 'dots', text: '대조 결과' });
  await ui.click('refresh');
  assert.match(ui.html('#tabs'), /stage-alert[^>]*data-value="확인 필요"/);
});

test('업무 자세히 · 제목 → 다음에 할 일 → 이음 줄 → 결과 순서이고, 기술 말과 기록은 접는다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', { ...job, roles: ['duet'], workflow: 'sequential', directive: '표로 정리해 줘' });
  const { key } = await f.api('/api/key', { role: 'duet' });
  await f.client('duet', '/bridge', 'ieum_submit', { Authorization: 'Bearer ' + key })({ id, version: 1, text: '듀엣 결과 글' });
  const ui = await screen(f);
  let html = ui.html('#detail');
  const order = (list, where) => { let at = -1; for (const s of list) { const n = where.indexOf(s, at + 1); assert.ok(n > at, s); at = n; } };
  order(['시민 강연 안내문', '표로 정리해 줘', 'class="band jb-next', 'class="thread"', '듀엣 결과 글', '부탁한 내용', '비서에게 보낸 글 보기', '처리 기록'], html);
  assert.equal([...html.matchAll(/<h2/g)].length, 1);
  assert.doesNotMatch(words(html), /MCP|버전 \d|접수|직접 등록|자동 협업|ieum_/);
  assert.match(html, /<details class="fold jb-record[\s\S]*MCP[\s\S]*버전 2/, '사실은 지우지 않고 접은 곳에 남긴다');
  // 이음 줄: 듀엣은 끝났고 피클 차례다.
  assert.match(html, /<li class="done"><span class="avatar duet">[\s\S]*<li class="now" aria-current="step"><span class="avatar pickle">/);
  await f.api('/api/final', { id, version: 2, text: '최종 보고 글' });
  await ui.click('refresh');
  html = ui.html('#detail');
  order(['class="band jb-next is-todo"', 'data-value="confirm"', 'class="thread"', '최종 보고 글', '듀엣 결과 글', '부탁한 내용'], html);
  assert.match(words(html), /최종 보고 글/);
  assert.doesNotMatch(words(html), /듀엣 결과 글/, '최종 보고가 오면 비서별 결과는 접는다');
});

test('업무 자세히 · 콘텐츠 업무의 지시문은 접고, 비서가 볼 때는 펼쳐 둔다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', { ...job, roles: ['muse'], directive });
  const mine = (await screen(f)).html('#detail');
  assert.match(words(mine), /인스타그램·쓰레드·페이스북에 올릴 글/);
  assert.doesNotMatch(words(mine), /ieum_post/);
  assert.ok(mine.includes(esc(directive)));
  const muse = await screen(f, { path: '/agent', headers: await f.browser('muse') });
  await muse.click('select', undefined, String(id));
  assert.ok(seen(muse.html('#detail')).includes(esc(directive)));
  assert.ok(seen(muse.html('#detail')).includes(job.source));
});

test('새 업무 · 무엇을 부탁할지부터 묻고, 고르는 것은 피클에게 맡기기를 기본으로 접는다', async (t) => {
  const f = fixture(t);
  await f.api('/api/jobs', job);
  const ui = await screen(f);
  await ui.click('handoff');
  const html = ui.html(), shown = seen(html);
  assert.equal(html.match(/<h1/g).length, 1);
  const at = (s) => { const n = html.indexOf(s); assert.ok(n > 0, s); return n; };
  assert.ok(at('무엇을 부탁할까요') < at('name="title"') && at('name="title"') < at('name="source"') && at('name="source"') < at('name="directive"') && at('name="directive"') < at('name="assign_mode"'));
  assert.match(html, /name="assign_mode" value="pickle" checked[\s\S]{0,80}피클에게 맡기기[\s\S]{0,40}추천/);
  // 접어 둔 칸도 폼에는 그대로 들어 있다(이름을 바꾸면 등록이 달라진다).
  for (const name of ['roles', 'roles_locked', 'plan_workflow', 'plan_order', 'report_role', 'report_format']) {
    assert.ok(html.includes('name="' + name + '"'), name);
    assert.ok(!shown.includes('name="' + name + '"'), name + '은 접혀 있어야 한다');
  }
  assert.match(shown, /함께할 비서[\s\S]*일하는 순서[\s\S]*결과 문서/);
  // 내가 고르기: 비서 고르기는 보이고, 나머지는 접는다.
  await ui.ctx.openJobForm(false);
  const direct = seen(ui.html());
  assert.match(direct, /name="roles" value="duet"/);
  assert.match(direct, /name="dispatch"/);
  for (const name of ['workflow', 'order', 'delay_minutes', 'report_role', 'task_duet']) {
    assert.ok(ui.html().includes('name="' + name + '"'), name);
    assert.ok(!direct.includes('name="' + name + '"'), name + '은 접혀 있어야 한다');
  }
});

test('업무 자세히 · 비서마다 상태가 다른 이음 줄: 문제가 나면 멈춘 곳을, 닫으면 하던 비서가 없다고 보인다', async (t) => {
  const f = fixture(t);
  const { id } = await f.api('/api/jobs', { ...job, workflow: 'sequential' });
  const ui = await screen(f);
  await f.api('/api/flow', { id, version: 1, action: 'issue', reason: '도면 <없음>' });
  await ui.click('refresh');
  const broken = ui.html('#detail');
  assert.match(broken, /class="band jb-next is-warn"[\s\S]*듀엣 단계에서 멈췄습니다[\s\S]*도면 &lt;없음&gt;[\s\S]*data-action="retry"/);
  assert.match(broken, /<li class="now" aria-current="step"><span class="avatar duet">[\s\S]*?멈춤/);
  await f.api('/api/review', { id, action: 'close' });
  await ui.click('refresh');
  const closed = ui.html('#detail');
  assert.match(closed, /끝내지 않고 닫음[\s\S]*data-care="reopen"/);
  assert.doesNotMatch(closed, /aria-current="step"|data-action="retry"/);
});

test('새 업무 · 접은 줄 오른쪽에 지금 고른 값을 적는다', async (t) => {
  const ui = await screen(fixture(t));
  const cells = Object.fromEntries(['people', 'flow'].map((k) => ['#now-' + k, { textContent: '' }]));
  const picked = (list, locked = false, flow = '', order = '') => {
    ui.ctx.jobChoices({
      querySelector: (s) => cells[s] ?? null,
      querySelectorAll: () => ['duet', 'muse', 'dots'].map((value) => ({ value, checked: list.includes(value) })),
      elements: { roles_locked: { checked: locked }, plan_workflow: { value: flow }, plan_order: { value: order } },
    });
    return [cells['#now-people'].textContent, cells['#now-flow'].textContent];
  };
  assert.deepEqual(picked(['duet', 'muse', 'dots']), ['3명 중에서 피클이 고름', '피클이 정함']);
  assert.deepEqual(picked(['duet', 'dots'], true, 'sequential', 'dots,muse,duet'), ['듀엣·닷츠만', '차례대로 · 닷츠 → 듀엣']);
  assert.deepEqual(picked([], false, 'parallel'), ['고른 비서 없음', '동시에 따로']);
});

test('업무 자세히 · 아직 요청하지 않은 업무를 비서가 하는 중이라고 하지 않는다', async (t) => {
  const f = fixture(t);
  await f.api('/api/jobs', job);
  const html = (await screen(f)).html('#detail');
  assert.match(words(html), /비서에게 일을 요청하세요/);
  assert.match(html, /<ol class="thread"[\s\S]*기다리는 중/);
  assert.doesNotMatch(html, /하는 중/);
});

test('비서 화면 · 비서 지침이 부르는 이름은 그대로 두고, 사람에게는 쉬운 말로 보인다', async (t) => {
  const f = fixture(t), guide = readFileSync('ui/prompts.json', 'utf8');
  await f.api('/api/pickleplan', { action: 'create', request_id: 'p1', title: '여름 행사 안내', source: '7월 5일', roles: ['duet'] });
  const { id } = await f.api('/api/jobs', { ...job, roles: ['duet'], workflow: 'sequential' });
  const { key } = await f.api('/api/key', { role: 'duet' });
  await f.client('duet', '/bridge', 'ieum_submit', { Authorization: 'Bearer ' + key })({ id, version: 1, text: '듀엣 결과 글' });
  const lead = (await screen(f, { path: '/agent', headers: await f.browser('pickle') })).html;
  assert.ok(guide.includes('‘이전 단계로 반려’'));
  assert.match(lead('#detail'), /data-action="return"[^>]*>이전 단계로 반려</);
  assert.match(lead(), /피클 배정 대기/);
  assert.match((await screen(f)).html(), /피클이 비서를 정하는 중/);
});

test('자료 등록 · 피클 화면에서는 콘텐츠 초안만·게시까지를 고를 수 있고, 내 화면에는 없다', async (t) => {
  const f = fixture(t), lead = await screen(f, { path: '/agent', headers: await f.browser('pickle') });
  await lead.click('new');
  const html = lead.html();
  assert.match(html, /무엇으로 맡길까요[^]*보통 업무[^]*콘텐츠 초안만[^]*콘텐츠 게시까지/);
  assert.match(html, /name="content_goal" value="" checked/);
  assert.match(html, /id="job-content" hidden/);
  const mine = await screen(f);
  await mine.click('new');
  assert.doesNotMatch(mine.html(), /content_goal/);
});
