// 공개 화면(첫 화면·로그인·비서 입장·체험판 띠·개인정보)에서 무엇이 먼저 보이고 무엇이 접히는지. 브라우저 대신 글자로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { readFileSync } from 'node:fs';

const { default: worker } = await import('../dist/server/index.js');
const site = 'https://ieum.example.invalid';
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// 접힌 것과 숨긴 복사 문구를 뺀, 바로 보이는 글
const visible = (html) => text(html.replace(/<details[\s\S]*?<\/details>/g, ' ').replace(/<(\w+)[^>]* hidden[^>]*>[\s\S]*?<\/\1>/g, ' '));
const size = (s) => s.replace(/\s/g, '').length;
const links = (html) => [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map((m) => m[1]);
const jargon = /REST|MCP|OAuth|API|폴링|트리거|웹훅|토큰|커넥터|엔드포인트|D1|Worker|전용 브라우저/;

async function screen(route, { personal = false, access = false, base = site, fetch = async () => Response.json({ error: '로그인하세요.' }, { status: 401 }) } = {}) {
  const js = (await (await worker.fetch(new Request(site + '/app.js'), {})).text())
    .replace(/const PERSONAL_INSTALL = (?:true|false)/, 'const PERSONAL_INSTALL = ' + personal)
    .replace('const ACCESS_LOGIN = false', 'const ACCESS_LOGIN = ' + access);
  const nodes = new Map(), requests = [], clicks = [], reloads = [];
  const node = (s) => {
    if (!nodes.has(s)) nodes.set(s, { innerHTML: '', open: false, showModal() { this.open = true; }, close() { this.open = false; }, setAttribute() {}, removeAttribute() {}, addEventListener() {}, focus() {}, querySelector: node });
    return nodes.get(s);
  };
  const ctx = {
    document: { querySelector: node, querySelectorAll: () => [], addEventListener(type, fn) { if (type === 'click') clicks.push(fn); }, getElementById: () => null, body: { append() {} } },
    location: Object.assign(new URL(route, base), { reload() { reloads.push(this.hash); } }), URLSearchParams, TextEncoder, setTimeout() {}, clearTimeout() {}, setInterval() {}, crypto,
    window: { addEventListener() {}, scrollTo() {} }, history: { replaceState(_, __, url) { if (url) ctx.location.href = new URL(url, ctx.location).href; } }, navigator: {},
    fetch: async (path, opts) => { requests.push(path); return fetch(path, opts); },
  };
  await runInNewContext(js, ctx);
  await new Promise((r) => setTimeout(r, 5));
  // 로그인 단추를 누른다. 누른 순간의 주소와, 막았으면(링크로 가지 않음) stopped
  const enter = () => {
    const a = { dataset: { login: '' }, target: /<a class="cta" data-login[^>]* target="(\w+)"/.exec(node('#root').innerHTML)?.[1], href: '' };
    let stopped = false;
    for (const fn of clicks) fn({ target: { closest: (s) => (s === 'a[data-login]' ? a : null) }, preventDefault() { stopped = true; } });
    return { href: a.href, stopped };
  };
  return { ctx, requests, reloads, enter, html: (s = '#root') => node(s).innerHTML };
}

test('첫 화면 · 무엇을 하는 곳인지와 두 단추가 맨 앞에 있고, 어려운 말이 없다', async () => {
  const { html, requests } = await screen('/');
  const page = html(), main = page.slice(page.indexOf('<main'), page.indexOf('</main>'));
  assert.equal([...page.matchAll(/<h1/g)].length, 1);
  const first = text(main).slice(0, 170);
  assert.match(first, /여러 AI에게[\s\S]*하나로[\s\S]*내 협업실 열기 예시로 체험하기/);
  assert.deepEqual(links(main).slice(0, 2), ['/room', '/demo']);
  assert.doesNotMatch(visible(main), jargon);
  assert.ok(size(visible(main)) < 1300, '바로 보이는 글자 ' + size(visible(main)));
  // 큰 단추(보라색)는 덩어리마다 하나
  for (const part of main.split(/<section/).slice(1)) assert.ok([...part.matchAll(/class="cta/g)].length <= 1, text(part).slice(0, 60));
  assert.doesNotMatch(main, / style=|<img|<script/);
  const ids = [...page.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(requests, []);
});

// 컴퓨터에서 첫 화면을 열고 휴대폰 카메라로 찍으면 그 협업실이 열린다. 누구나 보는 화면이라 QR에는 주소만 담는다.
const qrSvg = runInNewContext(readFileSync(new URL('../ui/qr.js', import.meta.url), 'utf8') + ';qrSvg', { TextEncoder });
const qrBox = (html) => /<figure class="home-qr">[\s\S]*?<\/figure>/.exec(html)?.[0] || '';

test('첫 화면 · 휴대폰으로 여는 QR: 지금 보고 있는 협업실 주소만 담고, 두 단추 바로 뒤에 둔다', async () => {
  for (const base of [site, 'https://room.example.test']) {
    const main = (await screen('/', { base })).html(), box = qrBox(main);
    assert.ok(box.includes(qrSvg(base + '/room')), base);
    assert.ok(main.indexOf('class="home-acts"') < main.indexOf('class="home-qr"') && main.indexOf('class="home-qr"') < main.indexOf('class="home-story"'));
  }
  const box = qrBox((await screen('/?next=x#uses')).html());
  assert.ok(box.includes(qrSvg(site + '/room')), '주소 뒤에 붙은 글은 담지 않는다');
  assert.match(text(box), /휴대폰으로 열기[\s\S]*카메라로 찍으면[\s\S]*처음 쓰는 휴대폰/);
  assert.deepEqual(links(box), ['/room#operations-security-login']);
  assert.doesNotMatch(text(box), jargon);
});

test('첫 화면 · QR: ChatGPT Sites 설치본은 ChatGPT 로그인으로 안내하고, 주소가 너무 길면 자리를 비운다', async () => {
  const personal = qrBox((await screen('/', { personal: true })).html());
  assert.ok(personal.includes(qrSvg(site + '/room')));
  assert.match(text(personal), /ChatGPT 계정으로 로그인/);
  assert.deepEqual(links(personal), []);
  // Cloudflare Access로 로그인하는 협업실에는 휴대폰을 미리 추가하는 단추가 없다
  const access = qrBox((await screen('/', { access: true })).html());
  assert.match(text(access), /처음이면 휴대폰에서 한 번 로그인/);
  assert.deepEqual(links(access), []);
  const long = (await screen('/', { base: 'https://' + 'a'.repeat(60) + '.' + 'b'.repeat(60) + '.example.test' })).html();
  assert.equal(qrBox(long), '');
  assert.match(text(long), /내 협업실 열기/);
});

test('첫 화면 · QR은 휴대폰 그림 안에 담고, 카메라가 읽도록 흰 바탕에 진한 색과 충분한 크기를 지킨다', async () => {
  const box = qrBox((await screen('/')).html());
  // 글이 먼저, 그림은 뒤. 그림 속 링크 모양은 눌리지 않으므로 읽어 주지 않는다
  assert.ok(box.indexOf('<figcaption>') < box.indexOf('class="hq-phone"'));
  assert.match(box, /<div class="hq-phone"><div class="hq-view"><svg [\s\S]*<\/svg><\/div><i aria-hidden="true"><b><svg [\s\S]*?<\/svg><\/b>내 협업실<\/i><\/div>/);
  const css = await (await worker.fetch(new Request(site + '/style.css'), {})).text();
  const px = Number(/\.hq-view svg \{[^}]*width: (\d+)px/.exec(css)?.[1]);
  assert.ok(px >= 148, 'QR 크기 ' + px);
  const ink = /\.hq-view path \+ path \{ fill: #([0-9a-f]{6}); \}/.exec(css)?.[1];
  const light = ink.match(/../g).map((x) => parseInt(x, 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  assert.ok(1.05 / (0.05 + 0.2126 * light[0] + 0.7152 * light[1] + 0.0722 * light[2]) > 10, ink);
});

test('첫 화면 · QR은 휴대폰으로 볼 때만 숨기고, 창을 반으로 줄인 컴퓨터에는 남긴다', async () => {
  const css = await (await worker.fetch(new Request(site + '/style.css'), {})).text();
  const part = (head) => { const at = css.indexOf(head); assert.ok(at > 0, head); return css.slice(at, css.indexOf('\n}', at)); };
  const hide = /\.home-top > \.home-qr \{ display: none; \}/;
  assert.match(part('@media (pointer: coarse) {\n  .home-top'), hide);
  assert.match(part('@container public (max-width: 480px)'), hide);
  assert.doesNotMatch(part('@container public (max-width: 700px)'), hide);
  // 오래된 브라우저에서도 두 칸이 맞게 나뉘도록 :has에 기대지 않는다
  assert.doesNotMatch(css, /\.home-top:has/);
  assert.match((await screen('/')).html(), /<section class="home-top has-qr">/);
  assert.match((await screen('/', { base: 'https://' + 'a'.repeat(60) + '.' + 'b'.repeat(60) + '.example.test' })).html(), /<section class="home-top">/);
});

test('사용 안내 · 휴대폰으로 여는 방법에 첫 화면의 QR을 알려 준다', async () => {
  const page = (await screen('/guide')).html();
  assert.match(text(page), /휴대폰으로도 되나요\?[\s\S]{0,120}QR[\s\S]{0,40}카메라[\s\S]{0,80}처음 쓰는 휴대폰/);
  assert.match(text((await screen('/guide', { personal: true })).html()), /휴대폰으로도 되나요\?[\s\S]{0,160}처음이면 휴대폰에서 ChatGPT 계정으로 로그인/);
  assert.match(text((await screen('/guide', { access: true })).html()), /휴대폰으로도 되나요\?[\s\S]{0,160}처음이면 휴대폰에서 한 번 로그인/);
});

test('첫 화면 · 이음 줄: 나 → 피클 → 듀엣·뮤즈·닷츠 → 피클, 끝에는 결과물과 최종 보고', async () => {
  const main = (await screen('/')).html();
  const from = main.indexOf('class="home-story"'), story = main.slice(from, main.indexOf('</figure>', from));
  const faces = [...story.matchAll(/class="avatar (\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(faces.slice(0, 6), ['owner', 'pickle', 'duet', 'muse', 'dots', 'pickle']);
  assert.match(text(story), /토요일 강연 안내문 만들어 줘[\s\S]*피클 최종 보고 예시[\s\S]*오후 3시[\s\S]*오후 2시[\s\S]*정해 주세요/);
});

test('첫 화면 · 할 수 있는 일 네 가지와 여섯 비서, 자세한 안내로 가는 길', async () => {
  const main = (await screen('/')).html();
  const uses = main.slice(main.indexOf('id="uses"'), main.indexOf('id="team"'));
  assert.equal([...uses.matchAll(/<h3/g)].length, 4);
  for (const word of ['일 맡기기', '토론', '문서', '인스타그램', '쓰레드', '페이스북', '승인']) assert.ok(text(uses).includes(word), word);
  const team = main.slice(main.indexOf('id="team"'), main.indexOf('id="install"'));
  for (const [role, app] of [['pickle', 'Pickle'], ['duet', 'Claude'], ['muse', 'Meta AI'], ['dots', 'ChatGPT'], ['gemini', 'Gemini'], ['grok', 'Grok']]) {
    assert.ok(team.includes('href="/guide/detail#' + role + '"'), role);
    assert.ok(text(team).includes(app), app);
  }
  // 일을 시작하는 방법(REST 조회 등)은 접힌 곳에만 둔다
  assert.match(text(team), /REST 조회 · 매일 예약/);
  assert.doesNotMatch(visible(team), jargon);
  const to = links(main);
  for (const key of ['connect', 'workflow', 'debate', 'production', 'content', 'schedule', 'help', 'download', 'install']) assert.ok(to.includes('/guide/detail#' + key), key);
  assert.ok(to.length <= 34, '링크 수 ' + to.length); // QR 곁의 ‘휴대폰 먼저 추가’까지
});

test('첫 화면 · 내 협업실 만들기: Cloudflare와 ChatGPT Sites, 받을 파일과 그대로 보낼 문구', async () => {
  const main = (await screen('/')).html();
  const install = main.slice(main.indexOf('id="install"'), main.indexOf('id="ask"'));
  assert.ok(install.includes('href="/ieum-install.zip" download') && install.includes('href="/skill.zip" download'));
  assert.ok(install.includes('downloads/ieum-install.cmd'));
  assert.match(install, /id="install-request"[^>]*>이음을 Cloudflare에 설치해 줘\.</);
  assert.match(install, /data-target="install-request"[\s\S]*?설치 요청 문구 복사/);
  assert.match(install, /id="install-request-sites"[^>]*>이음을 내 ChatGPT Sites에 설치해 줘</);
  assert.match(install, /data-target="install-request-sites"/);
  // 지어낸 약속이 없다: 무료 요금제와 카드, 다른 AI 연결 제한은 안내서와 같은 사실
  assert.match(text(install), /무료 요금제[\s\S]*카드/);
  assert.match(text(install), /다른 AI[\s\S]*막힐 수/);
  assert.match(text(install), /@이음을 선택합니다/);
  assert.match(text(install), /대화 안에서 업무 현황판을 보고 첨부한 파일을 이음에 올릴 수 있습니다/);
});

test('첫 화면 · ChatGPT Sites 설치본은 설치 안내 대신 내 협업실로 이끈다', async () => {
  const main = (await screen('/', { personal: true })).html();
  const install = main.slice(main.indexOf('id="install"'), main.indexOf('id="ask"'));
  assert.match(text(install), /내 협업실이 설치되어 있습니다/);
  assert.ok(links(install).includes('/room') && links(install).includes('/guide/detail#connect') && install.includes('/skill.zip'));
  // 이 설치본에는 ZIP이 없고, 지문 로그인도 Cloudflare도 쓰지 않는다
  assert.ok(!main.includes('"/ieum-install.zip"') && !main.includes('install-request'));
  assert.doesNotMatch(text(main), /Cloudflare|지문|패스키/);
  assert.match(text(main), /ChatGPT 계정/);
});

test('공개 화면 · 위에는 세 가지만, 비서 입장은 아래 줄에', async () => {
  for (const route of ['/', '/guide', '/guide/detail', '/privacy']) {
    const page = (await screen(route)).html();
    const top = page.slice(0, page.indexOf('</header>')), foot = page.slice(page.indexOf('<footer'));
    assert.match(text(top), /사용 안내 체험하기 내 협업실$/, route);
    assert.deepEqual(links(top), ['/', '/guide', '/demo', '/room'], route);
    for (const to of ['/guide', '/guide/detail', '/privacy', '/agent']) assert.ok(links(foot).includes(to), route + ' → ' + to);
  }
  assert.match((await screen('/guide')).html(), /<header[\s\S]*href="\/guide" aria-current="page"[\s\S]*<\/header>/);
});

test('비서 입장 · 실수로 온 사람에게 돌아갈 곳을 먼저 보여 주고, 코드 칸은 접어 둔다', async () => {
  const { html } = await screen('/agent');
  const page = html();
  assert.equal(links(page.slice(page.indexOf('<h1')))[0], '/room');
  assert.doesNotMatch(visible(page), jargon);
  // AI 비서가 읽을 한 줄은 접지 않는다
  assert.match(visible(page), /AI 비서[\s\S]*연결 링크/);
  assert.match(page, /<details[\s\S]*<form id="login">[\s\S]*type="password" name="code"[\s\S]*maxlength="256"[\s\S]*<\/details>/);
  assert.match(page, /class="error" role="alert"/);
});

test('비서 입장 · 승인을 기다리는 동안 확인 번호와 할 일을 순서로 보여 준다', async () => {
  const { ctx, html } = await screen('/agent');
  ctx.waitForDecision({ role: 'dots', mark: '482913', until: 1766534400 });
  const page = html();
  assert.match(page, /class="match" dir="ltr">482913</);
  assert.match(page, /class="thread"[\s\S]*aria-current="step"/);
  assert.match(text(page), /닷츠[\s\S]*번호[\s\S]*승인/);
  assert.match(page, /data-action="poll"/);
  assert.doesNotMatch(text(page), jargon);
});

test('로그인 · 할 일은 단추 하나, 안 될 때는 접어 둔 안내', async () => {
  const { html } = await screen('/room');
  const page = html();
  assert.equal([...page.matchAll(/class="cta/g)].length, 1);
  assert.match(page, /class="cta" data-login href="\/login\?next=%2Froom" target="_top">로그인하고 이어 하기</);
  assert.match(page, /<details class="fold">[\s\S]*‘로그인하고 이어 하기’를 누른 다음 ‘새 기기 추가/);
  assert.match(page, /class="error"/);
});

test('로그인 단추 · 패스키 설치는 하던 단계의 주소를 이어 준다', async () => {
  for (const hash of ['#connect-pickle-key-tabc123', '#operations', '#operations-security', '#content', '#debate', '#compose']) {
    const s = await screen('/room' + hash);
    assert.ok(s.html().includes('href="/login?next=' + encodeURIComponent('/room' + hash) + '"'), hash);
  }
  // 모르는 꼬리는 넘겨 주지 않는다
  for (const bad of ['#nowhere', '#connect-<b>', '#//evil.example']) assert.match((await screen('/room' + bad)).html(), /href="\/login\?next=%2Froom(?:%23operations)?"/, bad);
  // 화면을 불러온 때가 아니라 누르는 때의 자리로 돌아온다
  const s = await screen('/room#operations');
  s.ctx.location.hash = '#debate';
  assert.deepEqual(s.enter(), { href: '/login?next=%2Froom%23debate', stopped: false });
  assert.deepEqual(s.reloads, []);
});

test('로그인 단추 · Access는 지문이라고 하지 않고 다시 열기를 준다', async () => {
  const asked = [], s = await screen('/room#connect-dots', { access: true, fetch: async (path, opts) => { asked.push(opts); return Response.json({ error: '로그인하세요.' }, { status: 401 }); } });
  const page = s.html();
  assert.match(page, /class="cta" data-login href="\/room#connect-dots" target="_top">다시 열기</);
  assert.match(text(page), /회사 로그인 창이 열립니다\. 로그인하면 하던 단계가 이어집니다/);
  assert.doesNotMatch(text(page), /지문|얼굴|PIN|패스키|설정 코드|휴대폰 추가/);
  // 같은 주소의 # 뒤만 다른 링크는 화면을 새로 열지 않으므로 새로 고친다
  assert.equal(s.enter().stopped, true);
  assert.deepEqual(s.reloads, ['#connect-dots']);
  // 옛 주소로 와서 주소가 바뀐 뒤여도, 청한 자리로 돌아온다
  const old = await screen('/room#operations-pickle-key', { access: true });
  assert.equal(old.ctx.location.hash, '#operations');
  old.enter();
  assert.deepEqual(old.reloads, ['#operations-pickle-key']);
  // 로그인이 끝나면 Access가 다른 사이트로 돌리지 않고 401로 답하게 부탁한다. 그래야 이 화면이 나온다
  assert.equal(asked[0].headers['X-Requested-With'], 'XMLHttpRequest');
  const other = [];
  await screen('/room', { fetch: async (path, opts) => { other.push(opts); return Response.json({}, { status: 401 }); } });
  assert.equal(other[0].headers['X-Requested-With'], undefined);
});

test('로그인 단추 · Sites는 지금 주소 그대로다', async () => {
  const s = await screen('/room#connect-dots', { personal: true }), page = s.html();
  assert.match(page, /class="cta" data-login href="\/signin-with-chatgpt\?return_to=%2Froom%23connect-dots" target="_top">ChatGPT로 로그인</);
  assert.match(text(page), /내 ChatGPT 계정으로 로그인하세요/);
  assert.doesNotMatch(text(page), /지문|패스키/);
  assert.deepEqual([s.enter().stopped, s.reloads], [false, []]);
});

test('본인 확인 창 · 큰 단추가 먼저, 휴대폰과 취소는 그다음', async () => {
  const { ctx } = await screen('/');
  const box = ctx.stepUpHtml('approve', false);
  const order = [...box.matchAll(/data-step="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(order, ['go', 'phone', 'cancel']);
  assert.match(box, /class="primary" data-step="go"/);
  assert.match(text(box), /5분 동안 다시 묻지 않습니다/);
});

test('체험판 띠 · 예시라는 것과 역할 바꾸기만 짧게', async () => {
  const page = (await screen('/demo')).html();
  const band = page.slice(page.indexOf('<aside'), page.indexOf('</aside>'));
  assert.match(band, /<select id="switch">/);
  assert.match(band, /data-action="reset"/);
  assert.match(text(band), /예시 화면[\s\S]*실제 AI/);
  assert.ok(size(text(band).replace(/관리자[\s\S]*그록/, '')) < 60, text(band));
});

test('로그인 주소(/login) · 큰 단추 하나, 휴대폰 QR, 나머지는 접기. 줄 안 꾸밈·스크립트 없음', async () => {
  const get = async (path) => (await worker.fetch(new Request(site + path), { IEUM_AUTH: 'passkey' })).text();
  const page = await get('/login'), css = await get('/login.css');
  assert.doesNotMatch(page, / style=|<style|<script(?! src="\/login\.js" defer>)|onclick=/);
  assert.equal([...page.matchAll(/<h1/g)].length, 1);
  const part = (id) => page.slice(page.indexOf('<section id="' + id + '"'), page.indexOf('</section>', page.indexOf('<section id="' + id + '"')));
  for (const id of ['signin', 'setup']) {
    const front = part(id).replace(/<details[\s\S]*?<\/details>/g, '');
    assert.equal([...front.matchAll(/<button type="button" id=/g)].length, 1, id + ' 큰 단추');
    assert.ok(part(id).includes('<details'), id + ' 접기');
    assert.ok(size(text(front)) < 150, id + ' ' + size(text(front)));
  }
  // 새 화면 기준의 색과 글꼴
  for (const token of ['#1b2332', '#5a6578', '#4a49c9', 'Malgun Gothic']) assert.ok(css.includes(token), token);
  assert.match(css, /prefers-reduced-motion|:focus-visible/);
});
