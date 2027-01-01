// 쉬운 사용 안내(/guide)와 개인정보 처리 안내(/privacy): 분량, 쉬운 말, 예전 주소 이동, 실제 코드 값과의 일치.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const { default: worker } = await import('../dist/server/index.js');
const site = 'https://ieum.example.invalid';
const read = (p) => readFileSync(p, 'utf8');
function pages(personalSite = false, accessLogin = false) {
  const names = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
  return runInNewContext(read('ui/guide.js') + ';easyGuide', {
    personalSite, accessLogin, names, icon: (k) => `<svg data-icon="${k}"></svg>`, avatar: (k) => `<span class="avatar ${k}"></span>`,
  });
}
const text = (html) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const visible = (html) => text(html.replace(/<details[\s\S]*?<\/details>/g, ''));
const size = (s) => s.replace(/\s/g, '').length;

test('쉬운 안내 · 바로 보이는 글은 짧고, 전문 용어가 없다', () => {
  const html = pages().easy();
  assert.ok(size(visible(html)) < 1900, '보이는 글자 ' + size(visible(html)));
  // 기존 안내는 12,000자가 넘었다. 펼친 내용까지 모두 더해도 3,000자 안쪽으로 유지한다.
  assert.ok(size(text(html)) < 3000, '전체 글자 ' + size(text(html)));
  for (const s of [html, pages().privacy()])
    assert.doesNotMatch(text(s), /REST|MCP|OAuth|API|폴링|트리거|토큰|커넥터|CLI|D1|Worker|엔드포인트|해시/);
  for (const id of ['how', 'start', 'team', 'auto', 'safe', 'personal', 'faq']) assert.ok(html.includes(`id="${id}"`), id);
  for (const m of html.matchAll(/href="#([a-z]+)"/g)) assert.ok(html.includes(`id="${m[1]}"`), m[1]);
  assert.ok(html.includes('href="/privacy"') && html.includes('href="/guide/detail"'));
});

test('쉬운 안내 · 예전 주소는 자세한 안내의 같은 자리로, 새 주소는 그대로', () => {
  const g = pages();
  for (const k of ['duet', 'muse', 'dots', 'connect', 'schedule', 'security', 'install', 'automation', 'content', 'guide-flow-pickle'])
    assert.equal(g.movedTo('#' + k), '/guide/detail#' + k);
  for (const k of ['', '#start', '#safe', '#personal', '#faq', '#javascript:alert(1)']) assert.equal(g.movedTo(k), null);
  // 쉬운 안내가 가리키는 자세한 안내의 자리가 실제로 있다.
  const spots = runInNewContext('const labels=["pickle","duet","muse","dots","gemini","grok"];' + read('ui/help.js') + ';({ spot: helpSpot })', {});
  for (const m of (g.easy() + g.privacy()).matchAll(/\/guide\/detail#([a-z]+)/g)) assert.ok(spots.spot('#' + m[1]).known, m[1]);
});

test('공개 페이지 · 로그인 없이 열리고 외부 자료와 줄 안 스타일이 없다', async () => {
  for (const path of ['/guide', '/guide/detail', '/privacy']) {
    const r = await worker.fetch(new Request(site + path), {});
    assert.equal(r.status, 200, path);
    assert.match(r.headers.get('content-type'), /text\/html/);
  }
  const g = pages();
  assert.doesNotMatch(g.easy() + g.privacy(), / style=|<script|<img/);
});

test('개인정보 안내 · 보관 기간이 실제 코드와 같다', () => {
  const html = text(pages().privacy());
  assert.match(read('worker/passkey.js'), /ownerIdle = 14 \* 86400/);
  assert.match(read('worker/passkey.js'), /ownerMaxAge = 90 \* 86400/);
  assert.match(html, /14일 동안 쓰지 않으면 끝나고, 길어도 90일/);
  assert.match(read('worker/security.js'), /securityKeep = 90 \* 86400/);
  assert.match(html, /알아볼 수 없게 바꾼 인터넷 주소 낯선 접속을 알아차리려고 90일/);
  assert.match(read('worker/devices.js'), /deviceRunDays = 30 \* 86400/);
  assert.match(html, /실행 기록은 30일/);
  // 알림은 빈 본문으로 보낸다.
  assert.match(read('worker/push.js'), /'Content-Length': '0'/);
  assert.match(html, /업무 내용은 넣지 않습니다/);
  // SNS 연결: 저장하는 것, 보내는 것, 끊는 법이 실제 동작과 같다.
  assert.match(html, /인스타그램·쓰레드·페이스북·X 연결[^]*계정 이름과 잠근 접속 열쇠[^]*연결을 해제할 때까지/);
  assert.match(html, /메타 \(인스타그램·쓰레드·페이스북\) 직접 연결했을 때만/);
  assert.match(html, /X 직접 연결했을 때만/);
  assert.match(html, /인스타그램·쓰레드·페이스북·X 끊기 ‘콘텐츠 → 계정 연결’에서 ‘연결 해제’를 두 번[^]*저장한 앱 지우기[^]*이미 올라간 글은 남습니다/);
  assert.match(read('worker/social.js'), /UPDATE ieum_social SET token_box=NULL,account_id=NULL,account_name=NULL[^]*client_box=NULL/);
  assert.match(read('ui/content.js'), /'연결 해제', 'off'[^]*data-sure="한 번 더 누르면 해제"/);
  assert.match(read('ui/content.js'), /'저장한 앱 지우기', 'off'/);
  // 메타의 ‘데이터 삭제 안내’에 넣는 주소가 이 자리다.
  assert.match(pages().privacy(), /<section id="erase"/);
  assert.match(read('ui/content.js'), /'\/privacy#erase'/);
  // 지울 수 없는 것을 숨기지 않는다. 업무를 지우는 기능이 생기면 이 안내도 고친다.
  assert.doesNotMatch(read('worker/index.js') + read('worker/workflow.js') + read('worker/projects.js'), /DELETE FROM ieum_job\b/);
  assert.match(html, /업무 글과 업무 파일 지우기 아직 화면에 지우는 버튼이 없습니다/);
});

test('개인정보 안내 · 설치한 곳에 맞는 이름을 쓴다', () => {
  assert.match(pages().privacy(), /Cloudflare/);
  const sites = pages(true);
  assert.match(sites.privacy(), /ChatGPT Sites/);
  assert.doesNotMatch(sites.privacy() + sites.easy(), /Cloudflare|지문으로 로그인/);
});

test('쉬운 안내 · 화면에 있는 이름 그대로 부르고, 끊는 길이 실제 화면과 같다', () => {
  const g = pages(), easy = text(g.easy()), mine = text(g.privacy());
  assert.ok(easy.includes('Meta AI') && !easy.includes('Meta Muse'));
  assert.doesNotMatch(easy + mine, /주인|소유자|‘모두 끊기’/);
  assert.ok(easy.includes('‘모든 비서 연결 끊기’') && easy.includes('패스키도 삭제'));
  assert.match(mine, /AI 하나만 끊기 ‘협업 운영 → 보안’에서 그 비서의 ‘끊기’를 두 번/);
  assert.match(mine, /AI 연결을 모두 끊기 ‘협업 운영 → 보안’에서 ‘모든 비서 연결 끊기’/);
  // 사진 주소가 잠시 열리는 것과, 연결을 끊은 뒤에도 남을 수 있는 것을 숨기지 않는다.
  assert.match(mine, /사진 주소가 두 시간쯤 열립니다/);
  assert.match(mine, /그 글의 안내에는 계정 이름이 남을 수 있습니다/);
  assert.match(readFileSync('worker/content.js', 'utf8'), /until = stamp\(\) \+ 7200/);
  // 앱·서버·PC를 고르는 곳으로 바로 간다.
  assert.ok(g.easy().includes('href="/room#operations-ways"') && easy.includes('‘자세한 설정·기록’'));
  for (const t of ['앱 · AI 앱이 스스로', '서버 · 이음이 대신', 'PC · 내 컴퓨터가']) assert.ok(easy.includes(t), t);
  // ChatGPT에 만든 협업실에는 패스키와 로그인 기록이 없다.
  assert.doesNotMatch(text(pages(true).easy()).slice(text(pages(true).easy()).indexOf('이 세 가지만')), /패스키도 삭제/);
});

test('쉬운 안내 · 맡기는 길은 한마디 창 → 일감 → 결과물 선반 → 옵시디언이고, 화면에 있는 이름만 쓴다', () => {
  const html = pages().easy(), easy = text(html);
  // 예전 화면(업무함의 ‘새 업무’ 단추)을 가르치지 않는다
  assert.doesNotMatch(easy, /새 업무|새 토론|문서 제작|토론방/);
  // 차례: 작업실에서 한 줄 → 일감에서 지켜보기 → 결과물 선반에서 넘기기 → 옵시디언
  const order = ['‘무엇을 맡길까요’', '‘맡기기’', '‘시작’', '‘일감’', '결과물 선반', '‘지식 창고로 넘기기’', '옵시디언 폴더'];
  const at = order.map((s) => easy.indexOf(s));
  assert.ok(at.every((n) => n >= 0), order.filter((_, i) => at[i] < 0).join(' · ') + ' 없음');
  assert.deepEqual(at, [...at].sort((a, b) => a - b), '차례가 맞지 않음');
  // 안내가 부르는 이름은 실제 화면의 글자와 같다
  const ask = read('ui/ask.js'), office = read('ui/office.js'), results = read('ui/results.js'), app = read('ui/app.js');
  assert.ok(ask.includes('<label for="ask-text">무엇을 맡길까요</label>') && ask.includes("'맡기기'") && ask.includes("'시작'"));
  assert.ok(app.includes("top('jobs', '일감'") && app.includes("top('results', '지식'"));
  assert.ok(read('ui/results.js').includes("['shelf', '결과물 선반'") && results.includes("op('지식 창고로 넘기기'"));
  for (const [name, src] of [['자세히 맡기기', office], ['함께 의논하기', office], ['내가 고르기', app], ['자세히 의논하기', read('ui/debate.js')], ['문서 파일 만들기', read('ui/notes.js')]])
    assert.ok(easy.includes('‘' + name + '’') && src.includes(name), name);
  // 업무함의 상태 말도 화면과 같다
  for (const s of ['진행 중', '확인 필요', '완료']) assert.ok(easy.includes('‘' + s + '’') && app.includes("'" + s + "'"), s);
  // 작은 화면 그림의 단추도 실제 이름이다
  assert.match(html, /class="eg-mini-button">맡기기<\/span>/);
  assert.match(html, /class="eg-mini-button">[^<]*(?:<svg[^>]*><\/svg>)? ?지식 창고로 넘기기<\/span>/);
});
