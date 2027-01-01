// 협업실 화면의 글과 움직임: 같은 화면에서 말이 어긋나지 않는지, 바로 가는 주소와 창의 초점이 제자리로 가는지.
// 묶은 화면 코드(/app.js)를 브라우저 없이 돌려 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext, runInContext } from 'node:vm';
import { fixture, worker, account, owner } from './project-fixture.mjs';

const site = 'https://projects.example';
const job = { request_id: 'j1', title: '시민 강연 안내문', source: '1월 14일 14시, 가온홀 2층', roles: ['duet', 'dots'] };

// 컴퓨터가 바쁘면 늦게 뜬다. 횟수가 아니라 화면이 바뀔 때까지(길어도 3초) 기다린다.
async function until(ready) {
  for (const end = performance.now() + 3000; !ready() && performance.now() < end;) await new Promise((r) => setImmediate(r));
}
async function screen(f, { path = '/room#jobs', headers = account(owner), personal = false, state, fail, agent, hidden = false } = {}) {
  // ChatGPT Sites 설치본에서 돌려도 같은 결과가 나오게, 어느 쪽 협업실인지 늘 정해 준다.
  const js = (await (await worker.fetch(new Request(site + '/app.js'), {})).text()).replace(/const PERSONAL_INSTALL = \w+/, 'const PERSONAL_INSTALL = ' + personal);
  const nodes = new Map(), seen = [], replaced = [], handlers = [];
  const node = (s) => {
    if (!nodes.has(s)) nodes.set(s, {
      innerHTML: '', outerHTML: '', open: false, disabled: false, dataset: {},
      showModal() { this.open = true; }, close() { this.open = false; }, setAttribute() {}, removeAttribute() {}, addEventListener() {},
      focus() { ctx.document.activeElement = this; }, scrollIntoView() { seen.push(s); }, replaceChildren() {}, querySelector: node,
    });
    return nodes.get(s);
  };
  const body = { append() {} };
  const ctx = {
    document: { hidden, querySelector: node, querySelectorAll: () => [], addEventListener: (type, fn, capture) => handlers.push({ type, fn, capture }), getElementById: () => null, body, activeElement: body },
    location: new URL(path, site), URL, URLSearchParams, TextEncoder, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto, AbortController, Response,
    window: { addEventListener() {}, scrollTo() {} }, navigator: agent ? { userAgent: agent } : {},
    history: { replaceState(_, __, url) { replaced.push(url); ctx.location = new URL(url, ctx.location); } },
    fetch: async (url, o) => {
      if (fail && url === '/api/state') return Response.json({ error: fail[1], ...fail[2] }, { status: fail[0] });
      const r = await worker.fetch(new Request(new URL(url, site), { ...o, headers: { ...o?.headers, Origin: site, ...headers } }), f.env);
      return state && url === '/api/state' ? Response.json(state(await r.json())) : r;
    },
  };
  await runInNewContext(js, ctx);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  // 뒤에 있던 탭을 앞으로 가져온다.
  const show = async (ready = () => node('#modal').open) => {
    ctx.document.hidden = false;
    for (const h of handlers) if (h.type === 'visibilitychange') h.fn();
    await until(ready);
  };
  return { ctx, node, seen, replaced, handlers, show, html: (s = '#root') => node(s).innerHTML,
    run: (code) => runInContext(code, ctx),
    click: (action, value, id, extra = {}) => ctx.click({ dataset: { action, value, id, ...extra } }) };
}
const words = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
const connected = async (f, role) => {
  const { key } = await f.api('/api/key', { role });
  await f.client(role, '/bridge', 'ieum_checkin', { Authorization: 'Bearer ' + key })({});
};

test('바로 가는 주소 · #operations-ways는 자세한 설정·기록을 펴고 비서별 자동 실행까지 내려간다', async (t) => {
  const ui = await screen(fixture(t), { path: '/room#operations-ways' });
  assert.equal(ui.run('mode'), 'operations');
  assert.equal(ui.ctx.operationSection(), 'connect');
  assert.deepEqual(ui.replaced, ['/room#operations']);
  assert.equal(ui.run('expandedPanels.has("ops-more")'), true);
  assert.ok(ui.seen.includes('#ops-ways'), String(ui.seen));
  // 로그인이 먼저 필요하면, 로그인하고 돌아와도 같은 자리로 온다.
  assert.match((await screen(fixture(t), { path: '/room#operations-ways', fail: [401, '로그인하세요.'] })).ctx.roomLogin(), /%23operations-ways$/);
  // 비서 연결을 그냥 열 때는 접힌 그대로, 맨 위에서 시작한다.
  const plain = await screen(fixture(t), { path: '/room#operations' });
  assert.equal(plain.run('expandedPanels.has("ops-more")'), false);
  assert.ok(!plain.seen.includes('#ops-ways'));
});

const easyOf = (ui) => /<section class="easy[\s\S]*?<\/section>/.exec(ui.run('automationCenter.page()'))?.[0] || '';

test('바로 가는 주소 · #operations-pickle-key는 피클의 새 키 화면을 바로 연다', async (t) => {
  const ui = await screen(fixture(t), { path: '/room#operations-pickle-key' });
  assert.equal(ui.run('mode'), 'operations');
  assert.deepEqual(ui.replaced, ['/room#operations']);
  await until(() => /새 키 넣기/.test(easyOf(ui)));
  assert.match(easyOf(ui), /피클 새 키 넣기[\s\S]*새 조회 키 만들기/);
  assert.notEqual(ui.node('#modal').open, true, '확인을 누르기 전에는 만들지 않는다');
  // 로그인이 먼저 필요하면, 로그인하고 돌아와도 같은 자리로 온다. 새 키 화면이 열린 뒤에는 하던 단계(브라우저가 기억함)로 온다.
  assert.match((await screen(fixture(t), { path: '/room#operations-pickle-key', fail: [401, '로그인하세요.'] })).ctx.roomLogin(), /%23operations-pickle-key$/);
  assert.match(ui.ctx.roomLogin(), /%23operations$/);
  const plain = await screen(fixture(t), { path: '/room#operations-pickle' });
  assert.doesNotMatch(easyOf(plain), /새 키 넣기/);
});

test('바로 가는 주소 · 뒤에 있는 탭으로 열어도 앞으로 가져오면 새 키 화면이 뜬다', async (t) => {
  // 예) 피클이 알려 준 주소를 새 탭으로 열어 두고 나중에 봄
  const ui = await screen(fixture(t), { path: '/room#operations-pickle-key', hidden: true });
  assert.doesNotMatch(easyOf(ui), /새 키 넣기/);
  await ui.show(() => /새 키 넣기/.test(easyOf(ui)));
  assert.match(easyOf(ui), /피클 새 키 넣기/);
});

test('휴대폰에서 만들기 · 컴퓨터에서는 찍으면 휴대폰에서 같은 화면이 열리는 QR이 먼저이고, 휴대폰에서 만들면 복사한 뒤 넣을 차례가 나온다', async (t) => {
  // 피클 앱은 휴대폰에 있는데 노트북에서 키를 만들면 옮길 길이 없었다. 키를 옮기지 않고 휴대폰에서 만든다.
  const f = fixture(t), pc = await screen(f, { path: '/room#operations-pickle' });
  await pc.click('automation-op', 'rest-issue', undefined, { role: 'pickle' });
  assert.notEqual(pc.node('#modal').open, true);
  assert.match(words(easyOf(pc)), /피클을 쓰는 휴대폰으로 찍으세요 키는 휴대폰에서 만듭니다/);
  assert.match(easyOf(pc), /class="to-phone easy-scan"/);
  // 휴대폰에서는 QR 없이 바로 만든다. 서버가 실제로 만든 키는 그 칸에만 있다
  const phone = await screen(f, { path: '/room#operations-pickle-key', agent: 'Mozilla/5.0 (Linux; Android 14) Mobile' });
  await until(() => /새 키 넣기/.test(easyOf(phone)));
  assert.doesNotMatch(easyOf(phone), /to-phone/);
  await phone.click('automation-op', 'easy-issue', undefined, { role: 'pickle' });
  assert.match(phone.node('#bridge-key').value, /^irp_/);
  assert.doesNotMatch(phone.html('#modal'), /irp_|to-phone|휴대폰에서 새로 만들면/);
  assert.match(easyOf(phone), /피클 앱에 새 키 넣기/);
  assert.doesNotMatch(easyOf(phone), /irp_|들어왔습니다/);
  // 만든 사실은 노트북에도 보인다. 앱이 그 키로 들어와야 끝난다
  await pc.click('automation-op', 'refresh');
  assert.match(easyOf(pc), /새 키를 만들었습니다/);
  const res = await worker.fetch(new Request(site + '/api/v1/pickle/check', { headers: { Authorization: 'Bearer ' + phone.node('#bridge-key').value } }), f.env);
  assert.equal(res.status, 200);
  await pc.click('automation-op', 'refresh');
  assert.match(easyOf(pc), /새 키로 들어왔습니다/);
  // 듀엣·제미나이와 끊는 창은 지금의 창이고 QR이 없다
  for (const [op, role, said] of [['rest-issue', 'duet', /새 키 만들기/], ['rest-issue', 'gemini', /새 키 만들기/], ['rest-revoke', 'pickle', /해제 확인/]]) {
    pc.node('#modal').close();
    await pc.click('automation-op', op, undefined, { role });
    assert.match(pc.html('#modal'), said, role);
    assert.doesNotMatch(pc.html('#modal'), /to-phone/, role);
  }
});

test('업데이트 · 내 PC가 바꾸기를 켠 사람에게 안 된다고 말하지 않는다', async (t) => {
  const f = fixture(t);
  const page = (await screen(f, { path: '/room#operations-update' })).html();
  const check = page.split('data-panel="up-check"')[1];
  assert.doesNotMatch(page, /GitHub 자동 업데이트를 준비한 Cloudflare 설치본뿐/);
  assert.match(check, /저절로 바뀌게 하기[\s\S]*내 PC[\s\S]*GitHub/);
  assert.doesNotMatch(page, /새 버전 \d+\.\d+\.\d+이 있습니다”/, '옛 번호를 예로 들지 않는다');
  assert.match(page, /그대로 남는 것<\/b>[^<]*저장해 둔 열쇠/);
  assert.doesNotMatch(page, /비밀값/);
  // 새 버전이 나와 있으면 번호 대신 끌지 바로 묻는다(scripts/install-cloudflare.mjs).
  assert.match(page, /끄려면 설치 파일을 다시 열고 <b>3<\/b>을 누르세요\. “자동 업데이트도 끌까요\?”가 나오면 <b>y<\/b>를 누르세요/);
  const sites = (await screen(f, { path: '/room#operations-update', personal: true })).html().split('data-panel="up-check"')[1];
  assert.match(sites, /ChatGPT Sites[^<]*저절로 바뀌지 않습니다/);
});

test('데이터베이스 업데이트 필요 띠 · 설치 파일을 다시 열라는 말이 먼저, 명령은 접어 둔다', async (t) => {
  const f = fixture(t);
  const ui = await screen(f, { state: (s) => ({ ...s, db_pending: ['0044_grok_role.sql'] }) });
  const band = ui.run('dbPendingBanner()');
  assert.match(band, /<b>데이터베이스 업데이트 필요<\/b>/);
  const [shown, folded] = band.split('<details');
  assert.match(words(shown), /Windows PC에서 이음 설치 파일을 다시 두 번 클릭하고 y 를 누르세요/, '휴대폰으로 보는 사람도 어디서 할지 안다');
  assert.match(shown, /href="https:\/\/namer-kimhyojin\.github\.io\/ieum-ai-room\/downloads\/ieum-install\.cmd"[^>]*>설치 파일 받기</);
  assert.doesNotMatch(shown, /npx|wrangler|0044/);
  assert.doesNotMatch(shown, /구조 변경/);
  assert.match(band, /<details class="jb-more"/, '접힘 표시는 다른 접는 칸과 같은 꺾쇠');
  assert.match(folded, /<summary>개발자용[\s\S]*npx wrangler d1 migrations apply ieum --remote[\s\S]*0044_grok_role/);
  // ChatGPT에 만든 협업실은 설치 파일이 없다. 업데이트 화면으로 보낸다.
  const sites = await screen(f, { personal: true, state: (s) => ({ ...s, db_pending: ['0044_grok_role.sql'] }) });
  assert.doesNotMatch(sites.run('dbPendingBanner()'), /ieum-install\.cmd/);
  assert.match(sites.run('dbPendingBanner()'), /href="#operations-update"/);
});

test('비서 연결 · 연결한 비서가 하나도 없으면 정책 요약을 숨기고, 생기면 보인다', async (t) => {
  const f = fixture(t);
  const head = (ui) => /<button[^>]*id="ops-policy"[^>]*>/.exec(ui.html())[0];
  assert.match(head(await screen(f, { path: '/room#operations' })), / hidden/);
  await connected(f, 'duet');
  const ui = await screen(f, { path: '/room#operations' });
  assert.doesNotMatch(head(ui), / hidden/);
  // 화면을 연 채로 연결이 끊기거나 생겨도 따라간다.
  ui.run('state.agents = state.agents.map((a) => ({ role: a.role })); paintOperationPolicy()');
  assert.equal(ui.node('#ops-policy').hidden, true);
});

test('비서 설정의 글 · 조사가 맞고, 단추 이름은 화면에 있는 그대로 부른다', async (t) => {
  const f = fixture(t);
  await f.api('/api/jobs', { ...job, roles: ['muse'] });
  const ui = await screen(f);
  for (const [k, name] of Object.entries({ pickle: '피클', duet: '듀엣', muse: '뮤즈', grok: '그록' }))
    assert.match(ui.run(`appConnection(${JSON.stringify(k)}, {})`), new RegExp('이음 승인 화면에서 ‘' + name + '’ 역할을 고르세요'));
  const muse = ui.run('museWorkInstructions()');
  assert.match(muse, /업무함에서 <b>뮤즈에게 보낼 글 복사<\/b>/);
  assert.doesNotMatch(muse, /뮤즈 요청 복사/);
});

test('나를 부르는 이름 · 협업실 화면은 관리자나 나로 부르고, 새 휴대폰은 보안의 내 로그인으로 보낸다', async (t) => {
  const f = fixture(t);
  const out = await screen(f, { headers: {} });
  assert.match(words(out.html()), /협업 운영 → 보안 → 내 로그인 → 휴대폰 추가 \(QR\)/);
  assert.doesNotMatch(out.html(), /주인|소유자/);
  const ui = await screen(f);
  await ui.click('owner-logoutall');
  assert.match(ui.html('#modal'), /내 로그인을 끝냅니다/);
  assert.doesNotMatch(ui.html('#modal'), /소유자/);
  const code = readFileSync('ui/app.js', 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /소유자|협업실 주인|주인이|주인 한 사람/);
  assert.doesNotMatch(readFileSync('ui/debate-report.js', 'utf8'), /소유자/);
});

test('새 업무 · 피클이 순서를 정하면 순서표를 숨기고, 등록할 때 보내는 값은 그대로다', async (t) => {
  const ui = await screen(fixture(t));
  await ui.click('handoff');
  assert.match(ui.html(), /<div id="plan-order-field" hidden>/);
  const field = { hidden: false };
  const shown = (flow, order = '') => {
    ui.ctx.jobChoices({
      querySelector: (s) => (s === '#plan-order-field' ? field : null),
      querySelectorAll: () => ['duet', 'dots'].map((value) => ({ value, checked: true })),
      elements: { plan_workflow: { value: flow }, plan_order: { value: order } },
    });
    return !field.hidden;
  };
  assert.deepEqual([shown(''), shown('parallel'), shown('sequential')], [false, false, true]);
  // 순서를 직접 정한 뒤 ‘피클이 정함’으로 바꾸면 그 순서도 함께 보내므로 계속 보여 준다.
  assert.deepEqual([shown('', 'dots,duet'), shown('parallel', 'dots,duet')], [true, false]);
});

test('새 업무 · 연결하지 않은 비서는 고르는 곳에서도 연결 안 됨이라고 알린다', async (t) => {
  const f = fixture(t);
  await connected(f, 'duet');
  const ui = await screen(f);
  const note = (k) => new RegExp('<span class="avatar ' + k + '"[\\s\\S]*?<small>([^<]*)</small>').exec(ui.html().split('class="jb-people"')[1])[1];
  for (const direct of [true, false]) {
    await ui.ctx.openJobForm(direct);
    assert.doesNotMatch(note('duet'), /연결 안 됨/);
    for (const k of ['muse', 'dots', 'gemini', 'grok']) assert.match(note(k), / · 연결\u00a0안\u00a0됨$/, k + ': 휴대폰에서 말이 두 줄로 갈라지지 않는다');
  }
  assert.match(ui.html(), /name="roles" value="dots" checked/, '표시만 붙이고 고른 값은 그대로 둔다');
});

test('체험판 · 큰 단추와 화면 이름이 실제 협업실과 같은 ‘자세히 맡기기’다', async (t) => {
  const ui = await screen(fixture(t), { path: '/demo', headers: {} });
  assert.match(ui.html(), /class="page-actions"><button[^>]*data-action="new"[\s\S]*?자세히 맡기기<\/button>/);
  assert.doesNotMatch(ui.html(), /자료 등록/);
  await ui.click('new');
  assert.match(ui.html(), /<h1>자세히 맡기기<\/h1>/);
});

test('창 · 제목이 창 이름으로 이어지고, 내용이 바뀌어 초점을 잃으면 닫기 단추로 옮긴다', async (t) => {
  assert.match(readFileSync('ui/index.html', 'utf8'), /<dialog id="modal" aria-labelledby="modal-title">/);
  const ui = await screen(fixture(t)), modal = ui.node('#modal'), { document } = ui.ctx;
  let inside = false;
  modal.contains = () => inside;
  ui.ctx.dialog('공동 자료실', '<p>불러오는 중</p>');
  assert.match(modal.innerHTML, /<h2 id="modal-title">공동 자료실<\/h2>/);
  assert.equal(document.activeElement, document.body, '처음 열 때는 브라우저가 옮긴다');
  ui.ctx.dialog('공동 자료실', '<p>목록</p>');
  assert.equal(document.activeElement, ui.node('.dialog-head button'));
  // 창 안에 이미 초점이 있으면 건드리지 않는다.
  inside = true;
  document.activeElement = document.body;
  ui.ctx.dialog('공동 자료실', '<p>다음</p>');
  assert.equal(document.activeElement, document.body);
  // 위에 겹쳐 뜨는 본인 확인 창도 이름이 있다.
  const box = { names: {}, setAttribute(k, v) { this.names[k] = v; }, showModal() { this.open = true; } };
  document.createElement = () => box;
  ui.ctx.stepUp();
  assert.equal(box.open, true);
  assert.match(box.innerHTML, /<h2 id="stepup-title">본인 확인이 필요합니다<\/h2>/);
  assert.equal(box.names['aria-labelledby'], 'stepup-title');
});

test('창 · 닫으면 연 단추로 돌아가고, 그사이 새로 그려졌으면 같은 단추를 찾는다', async (t) => {
  const ui = await screen(fixture(t)), { document } = ui.ctx, modal = ui.node('#modal');
  const press = (b, box = null) => { for (const x of ui.handlers) if (x.type === 'click' && x.capture) x.fn({ target: { closest: (s) => (s === 'dialog' ? box : b) } }); };
  const button = (isConnected) => ({ tagName: 'BUTTON', isConnected, attributes: [{ name: 'class', value: 'primary' }, { name: 'data-storage', value: 'onedrive' }], focus() { document.activeElement = this; } });
  const kept = button(true);
  press(kept);
  modal.open = false;
  ui.ctx.returnFocus();
  assert.equal(document.activeElement, kept);
  const gone = button(false);
  document.activeElement = document.body;
  press(gone);
  ui.ctx.returnFocus();
  assert.equal(document.activeElement, ui.node('button[data-storage="onedrive"]'));
  // 닫은 뒤 다른 곳에 초점이 있으면 뺏지 않는다.
  const other = {};
  document.activeElement = other;
  ui.ctx.returnFocus();
  assert.equal(document.activeElement, other);
  // 창 안에서 누른 단추는 돌아갈 곳이 아니다. 예: 연결 끊기 → 본인 확인 창의 ‘지문/PIN으로 확인’ → 결과 창
  press(kept);
  press(gone, { id: 'stepup' });
  document.activeElement = document.body;
  ui.ctx.returnFocus();
  assert.equal(document.activeElement, kept);
});

test('모양 · 고르는 칸의 화살표는 하나이고, 초점 테두리는 진한 보라 하나로 쓴다', () => {
  assert.doesNotMatch(readFileSync('ui/ops.css', 'utf8'), /select[^{}]*\{[^{}]*appearance: auto/);
  for (const name of ['style', 'compose', 'content', 'debate', 'debate-files', 'jobs', 'shell', 'ops', 'automation'])
    assert.doesNotMatch(readFileSync('ui/' + name + '.css', 'utf8'), /outline: ?\dpx solid #(?:9999fa|4a49c966)/, name + '.css');
  assert.match(readFileSync('ui/help.css', 'utf8'), /\.hp-ask > summary::before \{ content: ''/, '자주 묻는 질문도 다른 접는 칸과 같은 꺾쇠');
});

test('처음 열기 · 데이터베이스 업데이트가 필요하면 서버가 알려 준 할 일을 그대로 보여 준다', async (t) => {
  const f = fixture(t);
  const said = (ui) => ui.node('#root .error').textContent ?? '';
  const wait = '데이터베이스 업데이트가 필요합니다. 이음 설치 파일을 다시 열고 y를 누르세요. 업무와 파일은 그대로입니다.';
  assert.equal(said(await screen(f, { fail: [503, wait] })), wait);
  assert.equal(said(await screen(f, { fail: [503, '잠시 뒤 다시 하세요.'] })), '서버에 연결하지 못했습니다. 다시 시도해 주세요.');
  assert.equal(said(await screen(f, { fail: [500, wait] })), '서버에 연결하지 못했습니다. 다시 시도해 주세요.');
});

test('연결 키 창 · 주소와 키 만들기만 보이고, 개발자가 볼 내용은 접어 둔다', async (t) => {
  const f = fixture(t);
  const ui = await screen(f);
  await ui.click('mcpconfig', 'duet');
  const [shown, folded] = ui.html('#modal').split('<details class="jb-more"');
  assert.match(words(shown), /주소 복사/);
  assert.match(words(shown), /키 만들기/);
  assert.doesNotMatch(words(shown), /REST|OpenAPI|curl|Bearer|Streamable|50만 바이트/);
  assert.match(folded, /<summary>개발자용[\s\S]*X-Ieum-Key[\s\S]*id="openapi"[\s\S]*curl -X POST/);
});

test('진한 단추는 하나 · 안 해도 되는 파일 보관함은 옅게, 문서 파일 만들기는 저장만, 승인할 글이 있으면 새로 맡기기는 옅게', async (t) => {
  const f = fixture(t), ui = await screen(f, { path: '/room#operations-storage' });
  ui.run('storageView = { drive: { can_configure: true }, onedrive: { can_configure: true } }');
  const cards = ui.ctx.storageSectionHtml();
  assert.equal([...cards.matchAll(/class="light" data-storage="(?:drive|onedrive)"/g)].length, 2);
  const paper = await screen(f, { path: '/room#compose' });
  assert.deepEqual([...paper.html().matchAll(/class="primary"[^>]*data-value="([\w-]+)"/g)].map((m) => m[1]), ['save']);
  const v = { rule: { mode: 'review', channels: ['instagram'] }, missing: [], accounts: [{ channel: 'instagram', connected: true }], posts: [], contents: [] };
  const ask = (posts) => ui.run(`contentAsk(${JSON.stringify({ ...v, posts })})`);
  assert.match(ask([]), /<button class="primary">비서들에게 맡기기/);
  assert.match(ask([{ status: 'review' }]), /<button class="light">비서들에게 맡기기/);
});

test('모양 · 옅어진 단추도 자리를 그대로 채우고, 휴대폰에서 누를 곳은 44px다', () => {
  const css = (name) => readFileSync('ui/' + name + '.css', 'utf8'), phone = (name, from) => css(name).split(from).at(-1);
  // 승인할 글이 있어 ‘비서들에게 맡기기’가 옅어져도 휴대폰에서는 줄 전체를 채운다.
  const content = phone('content', '@container room (max-width: 640px)');
  assert.match(content, /\.ct-ask :is\(\.primary, \.light\)[^{}]*\{ width: 100%; \}/);
  assert.match(content, /\.ct button:not\(\.icon\) \{ min-height: 44px; \}/);
  // ‘의견 남기기’는 옆의 고르는 칸(44px)과 높이가 같다.
  assert.match(css('debate'), /#discussion \.tk-send button \{ min-height: 44px; \}/);
  assert.match(phone('jobs', '@container room (max-width: 560px)'), /\.detail\) \.row > button, \.job-actions button, \.jb-more > summary \{ min-height: 44px; \}/);
  // 휴대폰 너비 360에서 접힘 표시가 다음 줄로 밀리지 않게 짧게 쓴다.
  assert.match(readFileSync('ui/app.js', 'utf8'), /fold\('up-auto', '저절로 바뀌게 하기', '내 PC 또는 GitHub'/);
});

// ── 저장소가 쉬는 중(무료 저장소의 하루 한도) · 실패 안내 ──
const restSaid = '저장소가 오늘 쓸 수 있는 하루 한도를 넘어 쉬는 중입니다. 오전 9시(한국 시각)에 저절로 다시 열립니다. 다시 연결하거나 설정을 바꿀 필요는 없습니다.';
const rested = () => Response.json({ code: 'storage_limit', error: restSaid }, { status: 503 });
// 화면의 시계를 앞으로 돌린다. 예) later(ui, 301) → 5분 1초 뒤
const later = (ui, seconds) => ui.run(`{ const real = Date.now, ahead = ${seconds * 1000}; Date.now = () => real() + ahead; }`);
const failed = (ui, work) => ui.run(`(${work}).then(() => null, (e) => ({ message: e.message, storage: !!e.storage, status: e.status }))`);

test('저장소가 쉬는 중 · 처음 열 때 걸려도 로그인 화면으로 보내지 않고, 까닭과 풀리는 때를 띠와 화면에 보인다', async (t) => {
  const ui = await screen(fixture(t), { path: '/room#office', fail: [503, restSaid, { code: 'storage_limit' }] });
  const page = words(ui.html()), band = ui.node('#rest');
  assert.match(page, /저장소가 쉬는 중입니다/);
  assert.match(page, /오전 9시\(한국 시각\)에 저절로 다시 열립니다/);
  assert.doesNotMatch(page, /로그인하고 이어 하기|서버에 연결하지 못했습니다|관리자만 들어갈 수 있습니다/);
  assert.equal(band.hidden, false);
  assert.match(words(band.innerHTML), /저장소가 쉬는 중입니다 · 오전 9시\(한국 시각\)에 저절로 다시 열립니다/);
  assert.match(band.innerHTML, /<button type="button"[^>]*data-rest="check"[^>]*>지금 다시 확인<\/button>/);
  assert.doesNotMatch(band.innerHTML + ui.html(), / style="/);
  assert.match(readFileSync('ui/index.html', 'utf8'), /<div id="rest" class="rest-band" role="status" aria-live="polite" hidden><\/div>\s*<div id="root"/);
});

test('저장소가 쉬는 중 · 열린 화면은 그대로 두고, 그동안 서버를 두드리지 않으며, 5분에 한 번만 묻고, 풀리면 띠가 저절로 사라진다', async (t) => {
  const f = fixture(t), ui = await screen(f, { path: '/room#jobs' }), band = ui.node('#rest');
  const before = ui.html(), real = ui.ctx.fetch;
  let asked = 0, down = true;
  ui.ctx.fetch = async (url, o) => { asked++; return down ? rested() : real(url, o); };
  assert.notEqual(band.hidden, false, '평소에는 띠가 없다');
  let e = await failed(ui, 'api("state")');
  assert.deepEqual([e.storage, e.status, asked], [true, 503, 1]);
  assert.match(e.message, /저장소가 쉬는 중.*오전 9시/);
  assert.equal(band.hidden, false);
  assert.equal(ui.html(), before, '보던 화면은 그대로 둔다');
  assert.equal(ui.run('role'), 'owner', '로그인이 풀린 것으로 다루지 않는다');
  // 띠가 선 동안 주기적으로 묻는 것들은 서버에 가지 않고 같은 까닭으로 바로 끝난다.
  for (const ask of ['api("state")', 'api("usage", {})', 'api("debate", { action: "list" })']) assert.equal((await failed(ui, ask)).storage, true, ask);
  ui.node('#notice').textContent = '';
  await ui.run('syncOpenBoard()');
  await ui.run('watchConnections()');
  assert.equal(asked, 1, '5분 안에는 실제로 묻지 않는다');
  assert.equal(ui.node('#notice').textContent, '', '띠가 말하고 있으므로 알림을 또 띄우지 않는다');
  // 5분이 지나면 한 번만 실제로 묻는다. 아직이면 다시 5분을 기다린다.
  later(ui, 301);
  assert.equal((await failed(ui, 'api("state")')).storage, true);
  assert.equal((await failed(ui, 'api("state")')).storage, true);
  assert.equal(asked, 2);
  // 풀리면 답이 오고 띠가 사라진다.
  down = false;
  later(ui, 301);
  assert.equal(await failed(ui, 'api("state")'), null);
  assert.equal(band.hidden, true);
  assert.equal(band.innerHTML, '');
  assert.equal(await failed(ui, 'api("usage", {})'), null, '바로 평소처럼 묻는다');
});

test('저장소가 쉬는 중 · ‘지금 다시 확인’을 누르면 5분을 기다리지 않고 한 번 묻는다', async (t) => {
  const f = fixture(t), ui = await screen(f, { path: '/room#jobs' }), real = ui.ctx.fetch;
  let asked = 0, down = true;
  ui.ctx.fetch = async (url, o) => { asked++; return down ? rested() : real(url, o); };
  await failed(ui, 'api("state")');
  await ui.run('storageRestAsk()');
  assert.equal(asked, 2);
  assert.equal(ui.node('#rest').hidden, false);
  down = false;
  await ui.run('storageRestAsk()');
  assert.equal(ui.node('#rest').hidden, true);
});

test('실패 안내 · 까닭을 알면 까닭과 할 일을 한 줄로 말하고, 모를 때만 ‘다시 시도’ 단추를 보인다', async (t) => {
  const f = fixture(t), ui = await screen(f, { path: '/room#jobs' }), real = ui.ctx.fetch, notice = ui.node('#notice');
  const why = (code) => ui.run(`failWhy(${code})`);
  assert.match(why('Object.assign(Error("x"), { storage: true, status: 503 })'), /저장소가 쉬는 중.*오전 9시/);
  assert.match(why('new TypeError("Failed to fetch")'), /인터넷 연결/);
  assert.equal(why('Object.assign(Error("이 업무는 관리자만 닫을 수 있습니다."), { status: 403 })'), '이 업무는 관리자만 닫을 수 있습니다.');
  assert.equal(why('Object.assign(Error("저장소를 확인한 후 다시 시도하세요."), { status: 503, unknown: true })'), '');
  assert.equal(why('new TypeError("Cannot read properties of null")'), '', '까닭을 지어내지 않는다');
  // 저절로 새로 읽다가 실패: 인터넷이 끊겼으면 그 까닭을 말한다. ‘새로고침하세요’라고 하지 않는다.
  const say = async (answer) => {
    notice.textContent = notice.innerHTML = '';
    ui.run('failSaid.clear()');
    ui.ctx.fetch = answer;
    await ui.run('syncOpenBoard()');
    return [notice.textContent, notice.innerHTML];
  };
  let [text, html] = await say(async () => { throw new TypeError('Failed to fetch'); });
  assert.match(text, /새 소식을 읽지 못했습니다\. 인터넷 연결/);
  assert.doesNotMatch(text + html, /새로고침|data-retry/);
  // 서버가 까닭 없이 실패하면(모르는 까닭) ‘다시 시도’ 단추 하나를 보인다.
  [text, html] = await say(async () => Response.json({ error: '저장소를 확인한 후 다시 시도하세요.' }, { status: 503 }));
  assert.match(text, /새 소식을 읽지 못했습니다/);
  assert.match(html, /<button type="button"[^>]*data-retry[^>]*>다시 시도<\/button>/);
  assert.doesNotMatch(text + html, /새로고침| style="/);
  // 서버가 까닭을 말했으면 그대로 전하고 단추는 붙이지 않는다.
  [text, html] = await say(async () => Response.json({ error: '추가 형식 제작이 중지되어 있습니다.' }, { status: 503 }));
  assert.match(text, /추가 형식 제작이 중지되어 있습니다/);
  assert.doesNotMatch(html, /data-retry/);
  // 같은 말은 1분 안에 되풀이하지 않는다(1분마다 다시 읽는 화면이 같은 알림을 계속 띄우지 않게).
  notice.textContent = '';
  await ui.run('syncOpenBoard()');
  assert.equal(notice.textContent, '');
  ui.ctx.fetch = real;
});

test('실패 안내 · 파일 보관함 상태를 못 읽었을 때 까닭을 알면 까닭을, 모르면 ‘다시 읽기’ 단추를 보인다', async (t) => {
  const ui = await screen(fixture(t), { path: '/room#jobs' });
  const card = (view) => ui.run(`storageView = ${JSON.stringify(view)}; storageCard('drive')`);
  const rest = card({ drive: { failed: true, why: '저장소가 쉬는 중이라 지금은 읽거나 저장할 수 없습니다. 오전 9시(한국 시각)에 저절로 다시 열립니다.' } });
  assert.match(rest, /저장소가 쉬는 중.*오전 9시/);
  assert.doesNotMatch(rest, /새로고침|<button/);
  const unknown = card({ drive: { failed: true } });
  assert.match(unknown, /상태를 읽지 못함/);
  assert.match(unknown, /<button type="button"[^>]*data-storage="reload"[^>]*>다시 읽기<\/button>/);
  assert.doesNotMatch(unknown, /새로고침/);
});

test('콘텐츠 화면 · 저장소가 쉬어서 못 올린 글에는 ‘지금 올리기’ 단추를 보인다', async (t) => {
  const ui = await screen(fixture(t), { path: '/room#jobs' });
  const targets = (error) => ui.run(`contentTargets(${JSON.stringify({ publish_at: 0, targets: [{ channel: 'threads', status: 'failed', error }] })})`);
  const rest = targets('저장소가 쉬어서 정한 시각에 올리지 못했습니다. 하루 넘게 지나 저절로 올리지 않았습니다. ‘지금 올리기’를 누르면 바로 올립니다.');
  assert.match(rest, /저장소가 쉬어서 정한 시각에 올리지 못했습니다/);
  assert.match(rest, /data-value="retry"[^>]*>(?:<svg[\s\S]*?<\/svg>)?지금 올리기<\/button>|>지금 올리기</);
  assert.doesNotMatch(rest, />다시 시도</);
  assert.match(targets('열쇠가 만료되었습니다.'), />다시 시도</);
});
