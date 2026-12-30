// 자세한 안내(/guide/detail, ui/help.js): 한 번에 한 주제, 옛 주소 이동, 쉬운 말, 빠진 사실 없음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const read = (p) => readFileSync(p, 'utf8');
const GUIDE = JSON.parse(read('shared/guide.json'));
const src = ['rich', 'content', 'guide', 'help', 'automation', 'pause', 'app'].map((n) => read('ui/' + n + '.js')).join('\n;\n');
const topics = ['overview', 'install', 'connect', 'workflow', 'debate', 'content', 'schedule', 'live', 'security', 'help'];
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
// ChatGPT Sites용 설치본에서도 이 시험을 돌린다. 그 묶음은 공개 범위 같은 글 몇 줄을 바꿔 담는다(skills/ieum-install/scripts/install.py).
const personal = existsSync('ieum-install.json');

// 실제 묶음과 같은 순서로 붙여 /guide/detail을 그린다. 주제 칸(.hp-topic)은 켜고 끄는 것만 흉내 낸다.
async function open(hash = '', sites = false, access = false) {
  const nodes = new Map(), on = {}, scrolls = [], requests = [];
  const node = (s) => {
    if (!nodes.has(s)) nodes.set(s, { id: s.replace('#', ''), innerHTML: '', textContent: '', attrs: {}, addEventListener() {}, focus() {},
      setAttribute(k, v) { this.attrs[k] = String(v); }, removeAttribute(k) { delete this.attrs[k]; }, scrollIntoView() { scrolls.push(s); } });
    return nodes.get(s);
  };
  const sections = topics.map((id) => ({ id, hidden: id === 'overview' ? false : 'until-found', querySelector: () => null }));
  const ctx = {
    URL, URLSearchParams, crypto,
    location: Object.assign(new URL('https://example.test/guide/detail' + hash)),
    history: { replaceState(_, __, url) { ctx.location = new URL(url, ctx.location); } },
    document: { title: '', querySelector: node, querySelectorAll: (s) => (s === '.hp-topic' ? sections : []), addEventListener() {} },
    window: { addEventListener(k, fn) { (on[k] ??= []).push(fn); }, scrollTo: () => scrolls.push('top') },
    setTimeout() {}, clearTimeout() {}, setInterval() {}, fetch: async (u) => { requests.push(u); throw Error('요청 없음'); },
  };
  await runInNewContext('const PERSONAL_INSTALL = ' + sites + ',ACCESS_LOGIN = ' + access + ',GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';' +
    'const liveHub = { reset() {} }, autonomy = { reset() {} };' + src, ctx);
  const html = node('#root').innerHTML;
  return {
    ctx, html, node, scrolls, requests, sections,
    shown: () => sections.filter((x) => x.hidden === false || x.hidden === null).map((x) => x.id),
    go(next) { ctx.location = new URL('https://example.test/guide/detail' + next); for (const fn of on.hashchange) fn(); },
    topic(id) { const at = html.indexOf('<section class="hp-topic" id="' + id + '"'); assert.ok(at >= 0, id); const next = html.indexOf('<section class="hp-topic"', at + 5); return html.slice(at, next < 0 ? html.indexOf('</main>') : next); },
  };
}
// 태그만 뺀 글. 여러 줄 글은 줄마다 나눠 그리므로 원문과 견줄 때는 태그를 뺀다.
const bare = (html) => html.replace(/<[^>]+>/g, '');
// 접힌 곳을 모두 뺀, 바로 보이는 글. 접힘 안에 접힘이 있어 안쪽부터 지운다.
// 어려운 말. 바로 보이는 글과 쉬운 접힘에는 없어야 하고, 주제 맨 아래 ‘개발자용’ 칸에만 둔다.
const hard = /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|배정|취합|조회/;
const devAt = (html) => html.indexOf('<details class="fold hp-dev">');
const easyPart = (html) => (devAt(html) < 0 ? html : html.slice(0, devAt(html)));
// 화면의 이름을 그대로 옮긴 ‘…’와 “…”, 비서에게 보낼 글(.prose)은 고쳐 쓸 수 없어 뺀다.
// 메타 화면을 그린 계정 연결 순서(.guide-extra)도 메타의 단추 이름을 그대로 쓰므로 뺀다.
const ours = (html) => html.replace(/<div [^>]*class="prose"[^>]*>[\s\S]*?<\/div>/g, '').replace(/<details class="guide-extra">[\s\S]*?<\/details>/g, '');
const plain = (html) => ours(html).replace(/‘[^’]*’|“[^”]*”/g, '');
const visible = (html) => { for (let last = ''; last !== html;) { last = html; html = html.replace(/<details(?:(?!<details)[\s\S])*?<\/details>/g, ''); } return text(html); };

test('자세한 안내 · 한 번에 한 주제만 보이고, 나머지는 브라우저 찾기로 찾힌다', async () => {
  const f = await open();
  assert.deepEqual(f.shown(), ['overview']);
  assert.equal((f.html.match(/<section class="hp-topic"/g) || []).length, topics.length);
  for (const id of topics.slice(1)) assert.match(f.html, new RegExp('<section class="hp-topic" id="' + id + '"[^>]* hidden="until-found"'));
  assert.doesNotMatch(f.topic('overview').slice(0, 200), /hidden/);
  // 왼쪽 메뉴 · 휴대폰의 주제 고르기는 같은 목록 하나를 쓴다.
  const menu = f.html.slice(f.html.indexOf('<nav id="hp-menu"'), f.html.indexOf('</nav>', f.html.indexOf('<nav id="hp-menu"')));
  assert.deepEqual([...menu.matchAll(/href="#([a-z]+)"/g)].map((m) => m[1]), topics);
  assert.match(f.html, /무엇이 궁금하세요\?/);
  assert.match(f.html, /aria-controls="hp-menu"[^>]*aria-expanded="false"|aria-expanded="false"[^>]*aria-controls="hp-menu"/);
  assert.deepEqual(f.requests, []);
});

test('자세한 안내 · 예전 주소가 모두 맞는 주제를 열고 그 자리로 간다', async () => {
  const places = {
    '': 'overview', '#overview': 'overview', '#install': 'install', '#install-cloudflare': 'install', '#install-sites': 'install', '#download': 'install',
    '#connect': 'connect', '#prompts': 'connect', '#pickle': 'connect', '#duet': 'connect', '#muse': 'connect', '#dots': 'connect', '#gemini': 'connect', '#grok': 'connect',
    '#guide-flow-dots': 'connect', '#workflow': 'workflow', '#debate': 'debate', '#production': 'debate', '#content': 'content',
    '#schedule': 'schedule', '#pc': 'schedule', '#automation': 'schedule', '#live': 'live', '#security': 'security', '#help': 'help', '#없는자리': 'overview',
  };
  for (const [hash, topic] of Object.entries(places)) {
    const f = await open(hash);
    assert.deepEqual(f.shown(), [topic], hash);
    // 주제 주소는 맨 위로, 안쪽 자리는 그 자리로 옮긴다.
    const inner = hash.slice(1) && !topics.includes(hash.slice(1)) && topic !== 'overview' && hash !== '#automation';
    if (inner) assert.ok(f.scrolls.some((s) => s.startsWith('#')), hash + ' 자리로 이동');
    else assert.deepEqual([...new Set(f.scrolls)], ['top'], hash + ' 맨 위로');
    assert.match(f.ctx.document.title, /자세한 안내/);
  }
  const f = await open('#content');
  f.go('#help');
  assert.deepEqual(f.shown(), ['help']);
  f.go('#duet');
  assert.deepEqual(f.shown(), ['connect']);
  assert.match(f.node('#prompts').innerHTML, /듀엣/);
  // 협업실의 ‘운영 설정’과 활동 기록이 보내는 #automation은 어려운 칸이 아니라 쉬운 첫 화면을 연다.
  assert.ok(!f.html.includes('id="automation"'));
  // 비서 이름과 설정 순서 주소는 그 비서의 쉬운 순서로 간다.
  const flow = await open('#guide-flow-dots');
  assert.deepEqual([...new Set(flow.scrolls)], ['#prompts']);
  // 같은 이름표가 남아 있으면 브라우저가 ‘개발자용’을 스스로 펴고 그리로 간다.
  assert.ok(!flow.node('#prompts').innerHTML.includes('id="guide-flow-dots"'));
  // 옛 자리의 이름표가 화면에 실제로 있다.
  const all = f.html + f.node('#prompts').innerHTML;
  for (const id of ['install-cloudflare', 'install-sites', 'download', 'prompts', 'production', 'pc']) assert.ok(all.includes('id="' + id + '"'), id);
});

test('자세한 안내 · 주제마다 질문, 한 줄 답, 그림, 바로 가는 단추 하나가 있고 짧다', async () => {
  const f = await open();
  for (const id of topics) {
    const html = f.topic(id), seen = visible(html);
    assert.equal((html.match(/<h1>/g) || []).length, 1, id + ' 제목은 하나');
    assert.match(html, /<h1>[^<]+\?<\/h1><p>[^<]+<\/p>/, id + ' 질문과 한 줄 답');
    assert.match(html, /<figure|class="thread"/, id + ' 그림');
    const open = html.replace(/<details[\s\S]*<\/details>/, '');
    assert.equal((open.match(/class="cta"/g) || []).length, id === 'connect' ? 0 : 1, id + ' 큰 단추 하나');
    assert.doesNotMatch(html.replace(/<div class="hp-role"[\s\S]*/, ''), /class="cta"[\s\S]*class="cta"/, id + ' 접힘을 펴도 진한 단추는 하나');
    assert.ok(seen.replace(/\s/g, '').length < 1100, id + ' 보이는 글자 ' + seen.replace(/\s/g, '').length);
    assert.doesNotMatch(seen, hard, id);
    assert.doesNotMatch(html, / style=|<script|<img/, id);
  }
  // 비서 연결의 큰 단추는 고른 비서의 연결 화면으로 바로 간다.
  for (const k of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) {
    f.go('#' + k);
    const role = f.node('#prompts').innerHTML;
    assert.equal((role.match(/class="cta"/g) || []).length, 1, k);
    assert.ok(role.includes('class="cta" href="/room#connect-' + k + '"'), k);
    for (const s of GUIDE.easy.roles[k].steps) assert.ok(role.includes(esc(s.title)), k + ' ' + s.title);
  }
});

test('자세한 안내 · 글 올리기: 순서, 세 곳의 다른 점, 꼭 알 일을 그림과 짧은 글로 보여 준다', async () => {
  const f = await open('#content');
  const html = f.topic('content'), seen = visible(html);
  const order = ['주제 적기', '일 나누기', '기획', '글 쓰기', '검수', '확인', '승인', '올리기'];
  let at = html.indexOf('class="thread"');
  for (const t of order) { const next = html.indexOf(t, at); assert.ok(next > at, t + ' 순서'); at = next; }
  assert.equal((html.match(/class="hp-phone"/g) || []).length, 3, '휴대폰 그림 셋');
  for (const t of ['인스타그램', '쓰레드', '페이스북 페이지', '2,200자', '500자', '5,000자', '사진 1장 이상', '해시태그 30개', '사진 없이도', '10장',
    '내가 승인한 뒤 올리기', '승인 없이 올리기', '영상·릴스·스토리', 'AI로 만듦', '올릴 준비 확인', '하루 넘게']) assert.ok(seen.includes(t), t);
  assert.match(seen, /고치거나 지우/);
  assert.match(html, /확인 필요/);
  // 한도는 실제 코드 값과 같다.
  const worker = read('worker/content.js');
  for (const n of ['2200', '500', '5000']) assert.match(worker, new RegExp('\\b' + n + '\\b'));
  // 계정 연결 순서는 콘텐츠 화면의 것을 접어서 그대로 쓴다.
  assert.match(html, /인스타그램 연결하기[\s\S]*쓰레드 연결하기[\s\S]*페이스북 연결하기/);
  assert.match(html, /href="\/room#content"/);
  assert.match(html, /href="\/room#content-accounts"/);
  // ChatGPT Sites에 만든 협업실은 저절로 못 깨어나고, 비공개면 사진을 못 올린다.
  const site = (await open('#content', true)).topic('content');
  assert.match(visible(site), /정한 시각에 저절로 깨어나지 못합니다/);
  assert.match(html + site, /비공개[\s\S]{0,40}인스타그램[\s\S]{0,40}사진/);
});

test('자세한 안내 · 원래 있던 사실, 복사 문구, 내려받기, 바깥 링크가 접힌 곳에 모두 남아 있다', async () => {
  const f = await open();
  const lines = [...GUIDE.start, GUIDE.intro, ...GUIDE.modes.flat(), ...GUIDE.workflow.flat(), GUIDE.example, ...GUIDE.connectOrder.flat(), GUIDE.timing,
    ...GUIDE.schedule.flatMap((x) => [x[1], x[3], x[4]]), GUIDE.check, GUIDE.limits, ...GUIDE.faq.flat(), GUIDE.key, GUIDE.browser, GUIDE.exercise,
    ...GUIDE.install, ...GUIDE.installWays.flatMap((w) => [w.title, w.badge, ...w.points]), ...GUIDE.pcTool.flat(), ...GUIDE.security.flat(), GUIDE.privacy];
  const body = bare(f.html);
  for (const s of lines) assert.ok(body.includes(esc(s)) || f.html.includes(esc(s)), s.slice(0, 60));
  for (const s of ['href="/ieum-install.zip" download', 'href="/skill.zip" download', 'href="/setup.md" download', 'href="/examples/education.zip" download',
    'href="/examples/education-all.zip" download', 'href="/demo"', 'href="/room#debate"', 'href="/room#compose"', 'href="/room#operations"', 'href="/room#operations-activity"',
    'href="/room#operations-security"', 'href="/room#operations-skills"', 'https://ai.meta.com/muse/', 'data-target="install-request"', 'data-target="guide-example"', 'data-target="bridge-url"',
    'https://example.test/bridge', '이음을 Cloudflare에 설치해 줘.']) assert.ok(f.html.includes(s), s);
  for (const k of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) assert.ok(f.html.includes('/skills/ieum-' + k + '.zip'), k);
  const ids = [...f.html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, '이름표는 겹치지 않는다');
  for (const [, id] of f.html.matchAll(/data-target="([^"]+)"/g)) assert.ok(ids.includes(id), id);
  // 화면 안 링크는 모두 갈 곳이 있다.
  const all = f.html + f.node('#prompts').innerHTML;
  for (const [, id] of all.matchAll(/href="(?:\/guide\/detail)?#([\w-]+)"/g)) assert.ok(all.includes('id="' + id + '"') || GUIDE.easy.roles[id], id);
});

test('자세한 안내 · ‘안 될 때’는 먼저 해 볼 일과 증상 묶음으로 나눈다', async () => {
  const html = (await open('#help')).topic('help'), seen = visible(html);
  assert.match(seen, /조치 필요/);
  assert.ok(seen.includes(GUIDE.easy.say));
  assert.match(seen, /답이 와요[\s\S]*답이 없어요/);
  for (const t of ['로그인이 안 돼요', '비서가 연결되지 않아요', '비서가 일을 안 해요', '토론이 멈췄어요', '파일이 말썽이에요', '글이 안 올라가요'])
    assert.ok(html.includes('<summary>') && new RegExp('<summary>[^\\n]*' + t).test(html), t);
});

test('자세한 안내 · 로그인이 안 될 때의 답은 그 협업실의 로그인 방법만 말하고, 실제 단추 이름을 쓴다', async () => {
  const part = async (sites, access) => { const seen = text((await open('#help', sites, access)).topic('help')); return seen.slice(seen.indexOf('로그인이 안 돼요'), seen.indexOf('비서가 연결되지 않아요')); };
  const app = read('ui/app.js'), easy = read('ui/easy.js');
  if (!personal) {
    const passkey = await part(false, false);
    assert.match(passkey, /‘이 휴대폰이 처음이에요’/);
    assert.ok(easy.includes('>이 휴대폰이 처음이에요</button>'));
    assert.match(passkey, /‘로그인하고 이어 하기’/);
    const access = await part(false, true);
    assert.match(access, /‘다시 열기’/);
    assert.doesNotMatch(access, /지문|패스키|처음이에요|QR로 등록/);
  }
  for (const name of ['로그인하고 이어 하기', '다시 열기', 'ChatGPT로 로그인']) assert.ok(app.includes("'" + name + "'"), name);
  const site = await part(true, false);
  assert.match(site, /‘ChatGPT로 로그인’/);
  assert.doesNotMatch(site, /지문|패스키|처음이에요|다시 열기/);
  // 승인만 끝난 때의 글이 도움말에도 있다
  assert.match(text((await open('#help', personal)).topic('help')), /‘승인했습니다’/);
});

test('자세한 안내 · 개발자 내용은 주제 맨 아래 ‘개발자용’ 칸 하나에만 있고, 나머지 접힌 글은 쉬운 말로 짧다', async () => {
  for (const sites of personal ? [true] : [false, true]) {
    const f = await open('', sites);
    const parts = [...topics.filter((id) => id !== 'connect').map((id) => [id, f.topic(id)])];
    for (const k of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) { f.go('#' + k); parts.push([k, f.node('#prompts').innerHTML]); }
    for (const [id, html] of parts) {
      const count = html.split('<details class="fold hp-dev">').length - 1;
      assert.equal(count, id === 'content' ? 0 : 1, id + ' 개발자용 칸');
      if (count) {
        assert.match(html.slice(devAt(html), devAt(html) + 400), /<summary>[^\n]*개발자용[^\n]*몰라도/, id);
        // 개발자용 뒤에는 ‘다음 주제’ 말고 아무것도 없다.
        assert.equal(text(html.slice(html.lastIndexOf('</details>')).replace(/<nav class="hp-next"[\s\S]*?<\/nav>/, '')), '', id + ' 맨 아래');
      }
      const easy = easyPart(html);
      // Claude·Gemini·Grok·뮤즈 앱의 메뉴 이름이 ‘커넥터’라 연결 순서에서는 그대로 쓴다.
      assert.doesNotMatch(text(plain(easy)).replaceAll('커넥터', topics.includes(id) ? '커넥터' : ''), hard, id);
      assert.doesNotMatch(ours(easy), /ieum_|HTTP|JSON|Bearer|PowerShell|CIMD|비밀값|소유자|주인|라운드|발언 방식/, id);
      // 한 줄이 길면 읽다가 놓친다. 긴 글은 줄을 나눈다.
      for (const [, body] of ours(easy).matchAll(/<(?:p|dd|li)(?: [^>]*)?>((?:(?!<(?:p|dd|li|ul|ol|dl|div)[ >])[\s\S])*?)<\/(?:p|dd|li)>/g))
        for (const line of body.split('\n')) assert.ok(text(line).length <= 190, id + ' 긴 줄 ' + text(line).length + ' · ' + text(line).slice(0, 60));
    }
  }
});

test('자세한 안내 · 같은 설명을 두 번 싣지 않는다', async () => {
  const f = await open();
  for (const [title, body] of [...GUIDE.workflow, ...GUIDE.faq, ...GUIDE.security, ...GUIDE.pcTool]) {
    assert.equal(bare(f.html).split(esc(body)).length - 1, 1, title);
    assert.ok(f.html.includes(esc(title)), title);
  }
});

test('자세한 안내 · 스스로 일하게 하기: 실제 화면의 길과 이름을 쓴다', async () => {
  const f = await open('#automation');
  const html = f.topic('schedule'), seen = visible(html);
  // 비서를 누르면 연결 순서가 나온다. 앱·서버·PC는 맨 아래 ‘자세한 설정·기록’ 안에 있다.
  const path = ['‘자세한 설정·기록’', '비서별 자동 실행', '활동 기록'];
  path.reduce((from, t) => { const i = seen.indexOf(t, from); assert.ok(i >= from, t); return i; }, seen.indexOf('이렇게 정하세요'));
  assert.match(html, /class="cta" href="\/room#operations-ways"/);
  for (const t of ['앱 · AI 앱이 스스로', '서버 · 이음이 대신', 'PC · 내 컴퓨터가']) assert.ok(seen.includes(t), t);
  // 하루 한 번 시간표는 이른 시각부터.
  const times = [...html.matchAll(/<time>(\d\d:\d\d)<\/time>/g)].map((m) => m[1]);
  assert.equal(times.length, 6);
  assert.deepEqual(times, [...times].sort());
});

test('자세한 안내 · 기기를 잃어버렸을 때: 비서 연결, 로그인, 패스키를 모두 끊는 길을 알려 준다', async () => {
  const mine = visible((await open('#security')).topic('security'));
  for (const t of ['‘모든 비서 연결 끊기’', '‘다른 기기 로그인도 끊기’', '‘내 로그인’', '패스키도 삭제', '설치 파일을 다시 열고 1']) assert.ok(mine.includes(t), t);
  for (const t of ['모든 비서 연결 끊기', '다른 기기 로그인도 끊기', '내 로그인']) assert.ok(read('ui/security.js').includes(t), '실제 화면의 이름 ' + t);
  assert.match(read('worker/login-page.js'), /패스키를 잃어버렸어요/);
  const site = visible((await open('#security', true)).topic('security'));
  assert.ok(site.includes('‘모든 비서 연결 끊기’'));
  assert.doesNotMatch(site, /패스키|다른 기기 로그인|내 로그인|설치 파일/);
  // 새 기기는 ‘내 로그인’ 탭에서 넣는다.
  const help = (await open('#help')).topic('help');
  assert.ok(help.includes('협업 운영 → 보안 → 내 로그인 → 휴대폰 추가 (QR)'));
  assert.doesNotMatch(help, /보안 → 새 기기 추가/);
});

test('자세한 안내 · 바뀐 단추 이름을 쓴다', async () => {
  const f = await open();
  let all = f.html;
  for (const k of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) { f.go('#' + k); if (k !== 'muse') all += f.node('#prompts').innerHTML; }
  assert.doesNotMatch(all, /연결 한눈에 보기|뮤즈 요청 복사|→ MCP 설정|역할 배분해 등록/);
  assert.ok(f.topic('content').includes('승인하고 올리기') && f.topic('content').includes('비서에게 고쳐 달라기'));
  assert.match(GUIDE.roles.muse.purpose, /안내문과 홍보 글 쓰기/);
  if (!personal) assert.doesNotMatch(read('shared/guide.json'), /연결 한눈에 보기|뮤즈 요청 복사|→ MCP 설정|발언 방식|라운드|소유자/);
});

test('자세한 안내 · 내가 고른 일: ‘등록하면 비서에게 바로 요청하기’가 켜져 있을 때와 껐을 때를 나눠 적는다', async () => {
  // 실제 화면: 이 칸은 처음부터 켜져 있고, 켜 두면 피클에게 저절로 부탁하므로 ‘피클에게 보고 요청’ 단추가 나오지 않는다.
  const app = read('ui/app.js');
  assert.match(app, /name="dispatch" value="yes" checked><span><b>등록하면 비서에게 바로 요청하기<\/b>/);
  assert.match(app, /j\?\.automatic === false && !j\.flow && !j\.final/);
  assert.ok(app.includes("ask('비서에게 요청하기', 'primary')"));
  const words = Object.fromEntries([...GUIDE.workflow, ...GUIDE.faq]);
  const off = /‘등록하면 비서에게 바로 요청하기’를 (끄고|껐|끈)/;
  for (const t of ['결과 모으기', '모두 냈는데 마지막 보고가 없어요']) {
    const line = words[t].split('\n').find((l) => l.includes('피클에게 보고 요청'));
    assert.match(line, off, t);
  }
  const lost = words['연결했는데 비서가 업무를 못 찾아요'];
  assert.match(lost, off);
  assert.ok(lost.includes('‘비서에게 요청하기’'));
  assert.doesNotMatch(lost, /피클에게 보고 요청/);
  // ‘뮤즈에게 보낼 글 복사’도 그 칸을 끈 업무에만 나온다.
  assert.match(words['내가 직접 고른 일도 뮤즈가 낼 수 있나요?'], off);
  const f = await open('#muse');
  const send = text(f.node('#prompts').innerHTML).match(/번호를 정해 시키기[^]*?저절로 들어갑니다/)[0];
  assert.match(send, off);
  // 개발자용의 업무 방식 설명도 같은 사실을 적는다.
  assert.match(GUIDE.modes.find((m) => m[0] === '일반 업무')[2], off);
});

test('자세한 안내 · 화면에 있는 이름과 있는 자리만 알려 준다', async () => {
  const words = Object.fromEntries([...GUIDE.workflow, ...GUIDE.faq, ...GUIDE.pcTool]);
  // 활동 기록에는 ‘전달’이 없다. ‘확인’과 ‘오래 기다림’으로 보인다.
  const live = read('ui/live.js'), sent = words['부탁은 갔는데 결과가 안 보여요'];
  assert.doesNotMatch(sent, /‘전달’/);
  for (const t of ['확인', '오래 기다림', '끝냄', '요청 문구 복사']) assert.ok(sent.includes('‘' + t + '’') && live.includes(t), t);
  // 차례 넘기기는 접힌 칸 안에 있고 피클 차례에는 나오지 않는다.
  const debate = read('ui/debate.js'), wait = words['토론을 시작했는데 다음 비서가 답하지 않아요'];
  assert.match(debate, /isOwner\(\) && k !== 'pickle' && d\.status === 'open'/);
  assert.ok(debate.includes('참여자와 역할') && wait.includes('‘참여자와 역할’'));
  assert.match(wait, /피클/);
  // 패스키 ‘삭제’와 연결 ‘끊기’는 두 번 눌러야 하고, 연결은 하나씩 끊는다.
  assert.match(read('ui/security.js'), /what === 'passkey-delete'\) \{\s*if \(!secArmed/);
  assert.match(visible((await open('#security')).topic('security')), /‘삭제’를 두 번 누르세요/);
  assert.match(words['비서 연결을 끊으려면 어떻게 하나요?'], /두 번[^]*연결이 여러 개면 하나씩/);
  // 새 버전이 있으면 설치 파일이 그것부터 묻고, y가 아니면 1이 나오지 않은 채 끝난다.
  assert.match(visible((await open('#security')).topic('security')), /새 버전으로 바꿀지 먼저 물으면 y를 누르세요/);
  // 자동 업데이트를 켜거나 끄는 곳. ‘저절로 바꿀까요?’는 처음 한 번만 묻는다(test/install-cloudflare.test.mjs).
  assert.match(words['새 버전으로는 어떻게 바꾸나요?'], /켜거나 끄려면[^.]*3을 누르세요/);
  // 문서의 사실은 칸마다 확정에 표시한다.
  assert.match(words['문서 만들기'], /‘입력한 값 모두 확정’/);
  assert.ok(read('ui/compose.js').includes('입력한 값 모두 확정'));
});

test('자세한 안내 · ‘자세한 설정·기록’ 안에 있는 것은 그 이름부터 적는다', () => {
  // 협업 운영은 ‘자세한 설정·기록’을 접어 둔 채 열린다. 비서별 세부 설정과 PC 연결·관리는 그 안에 있다.
  assert.match(read('ui/automation.js'), /class="ops-more[^]*?<b>자세한 설정·기록<\/b>/);
  assert.doesNotMatch(read('shared/guide.json'), /협업 운영 → (비서 카드|해당 비서|[^→‘’."]{1,10} 세부 설정·기록|PC 연결·관리)/);
});

test('자세한 안내 · 그림을 만들고 검수하는 것은 비서이고, 이음이 했다고 적지 않는다', async () => {
  const f = await open('#content'), topic = text(f.topic('content'));
  for (const name of ['ui/content.js', 'ui/care.js', 'ui/help.js', 'shared/guide.json', 'docs/user-guide.md'].filter((p) => existsSync(p)))
    assert.doesNotMatch(read(name), /이음 검수|이음이 (?:직접 )?(?:검수|사진을 (?:만들|그)|그림을 (?:만들|그))/, name);
  assert.match(topic, /기획\/구성[^]*작성\/검수[^]*피드백\/수정[^]*게재/);
  assert.match(topic, /검수를 통과했거나 피클이 확인한 글만/);
  assert.doesNotMatch(topic, /뮤즈에게 (?:다시 부탁|고쳐)|뮤즈가 글을 완성/);
});

test('자세한 안내 · 맡기는 길은 작업실의 한 줄 → 일감 → 결과물 선반 → 옵시디언이고, 예전 단추 이름을 쓰지 않는다', async () => {
  const f = await open();
  let all = f.html;
  for (const k of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) { f.go('#' + k); all += f.node('#prompts').innerHTML; }
  // 옛 이름: 업무함의 ‘새 업무’ 단추, ‘새 토론’ 단추, ‘새 콘텐츠 맡기기’, 관리자 화면의 ‘문서 제작’
  const old = /‘새 업무’|새 업무에서|새 업무 →|‘새 토론’|새 토론에서|새 콘텐츠|문서 제작 →|문서 제작은 워드|문서 제작 ·|<b>(?:새 업무|새 토론|문서 제작)<\/b>/;
  assert.doesNotMatch(all, old);
  if (!personal) assert.doesNotMatch(read('shared/guide.json'), old);
  // 한눈에 보기: 협업실 그림은 메뉴 네 갈래를 차례로 보인다
  assert.match(f.topic('overview'), /<b>작업실<\/b>[\s\S]*?<b>일감<\/b>[\s\S]*?<b>결과물<\/b>[\s\S]*?<b>협업 운영<\/b>/);
  const app = read('ui/app.js');
  assert.match(app, /top\('office', '작업실'[\s\S]{0,200}?top\('jobs', '일감'[\s\S]{0,200}?top\('results', '결과물'/); // 줄이 나뉘어도 차례만 본다
  // 일 맡기기: 차례대로
  const work = visible(f.topic('workflow'));
  const order = ['‘맡기기’', '‘시작’', '‘일감’', '‘완료 확정’', '결과물 선반', '‘지식 창고로 넘기기’', '옵시디언 폴더'];
  const at = order.map((s) => work.indexOf(s));
  assert.ok(at.every((n) => n >= 0), order.filter((_, i) => at[i] < 0).join(' · ') + ' 없음');
  assert.deepEqual(at, [...at].sort((a, b) => a - b), '차례가 맞지 않음');
  for (const s of ['진행 중', '확인 필요', '완료']) assert.ok(work.includes('‘' + s + '’'), s);
  // 안내가 부르는 이름은 실제 화면의 글자와 같다
  const ask = read('ui/ask.js'), office = read('ui/office.js'), debate = read('ui/debate.js');
  assert.ok(ask.includes("'맡기기'") && ask.includes("'시작'") && ask.includes('자세한 내용'));
  assert.ok(read('ui/results.js').includes("op('지식 창고로 넘기기'") && office.includes('<h2>결과물 선반</h2>'));
  const words = Object.fromEntries(GUIDE.workflow);
  assert.match(words['피클에게 맡기기'], /^작업실 맨 위에 부탁할 일을 한 줄만 적으면 됩니다/);
  for (const t of ['내가 직접 고르기', '결과 문서']) assert.ok(words[t].includes('‘자세히 맡기기’') && office.includes("op('자세히 맡기기'"), t);
  assert.ok(words['토론 시작하기'].includes('‘자세히 의논하기’') && debate.includes("'자세히 의논하기'"));
  assert.ok(words['토론 이어 가기'].includes('‘문서 파일 만들기로 가져가기’') && debate.includes("op('문서 파일 만들기로 가져가기'"));
  for (const t of ['토론을 문서로 받기', '문서 만들기']) assert.ok(words[t].includes('‘지식 노트 → 문서 파일 만들기 → 불러오기 → '), t);
  assert.ok(read('ui/notes.js').includes('>문서 파일 만들기</a>') && read('ui/compose.js').includes('불러오기'));
  // 토론과 문서: 빠른 길(함께 의논하기)과 자세한 길(자세히 의논하기), 문서 파일 만들기
  const talk = f.topic('debate');
  assert.ok(talk.includes('‘함께 의논하기’') && talk.includes('‘자세히 의논하기’') && office.includes("op('함께 의논하기'"));
  assert.match(talk, /<h2>문서 파일 만들기 · 행사 서류를 한 번에 만듭니다<\/h2>/);
  // 글 올리기: 화면의 제목 그대로
  assert.ok(f.topic('content').includes('‘일감 → 콘텐츠’의 ‘콘텐츠 자세히 맡기기’') && read('ui/content.js').includes('<h2>콘텐츠 자세히 맡기기</h2>'));
});
