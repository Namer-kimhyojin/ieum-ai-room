// 깃허브 주소만 받은 AI가 저장소 첫 화면에서 설치·업데이트 안내까지 끊기지 않고 가는지 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { posix } from 'node:path';

const read = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const REPO = 'https://github.com/Namer-kimhyojin/ieum-ai-room';
const links = (path) => [...read(path).matchAll(/\]\((?!https?:|mailto:|#)([^)#\s]+)(?:#[^)]*)?\)/g)]
  .map(([, to]) => posix.normalize(posix.join(posix.dirname(path), to)));

test('the repository front page tells an AI where the installation steps are', () => {
  const readme = read('README.md');
  const section = readme.slice(readme.indexOf('## 설치하기'), readme.indexOf('## 어떤 설명이 필요한가요'));
  // 사람이 그대로 복사할 한 문장: 저장소 주소와 부탁
  assert.ok(section.includes('```text\n' + REPO + ' 이음 설치해 줘.\n```'), section);
  // 첫 화면만 읽은 AI도 바로 갈 수 있게 두 파일을 모두 잇는다
  for (const to of ['AGENTS.md', 'skills/ieum-install/SKILL.md']) assert.ok(section.includes('](' + to + ')'), to);
  // 채팅만 되는 AI에 보내면 안 된다는 것을 사람도 안다
  assert.match(section, /채팅만/);
});

test('AGENTS.md only points: which request goes to which guide', () => {
  const guide = read('AGENTS.md');
  for (const to of ['skills/ieum-install/SKILL.md', 'skills/ieum-install/references/update.md', 'docs/development.md'])
    assert.ok(guide.includes('](' + to + ')'), to);
  // 절차를 베끼면 두 벌이 되어 어긋난다
  assert.doesNotMatch(guide, /```|wrangler|git clone|winget|npm |install-cloudflare\.mjs/);
  assert.doesNotMatch(guide, /\d+\.\d+\.\d+/, '버전 번호를 적으면 다음 버전에서 틀린다');
  assert.ok(guide.length < 3000, '짧아야 끝까지 읽는다: ' + guide.length);
  // 설치할 수 없는 곳에서는 설치한 척하지 않는다
  assert.match(guide, /명령을 실행할 수 없/);
  assert.ok(guide.includes('https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd'));
  // 본인이 할 일과 비밀값
  for (const word of ['가입', '로그인', '지문', '승인', '비밀번호', '설정 코드']) assert.ok(guide.includes(word), word);
  // Claude Code는 CLAUDE.md를 읽는다. 같은 내용을 두 번 적지 않고 불러온다.
  assert.match(read('CLAUDE.md'), /^@AGENTS\.md$/m);
});

test('every guide an AI can reach from the front page exists in the repository', () => {
  const seen = new Set(), queue = ['AGENTS.md'];
  while (queue.length) {
    const path = queue.shift();
    if (seen.has(path)) continue;
    seen.add(path);
    assert.ok(existsSync(path), '없는 파일: ' + path);
    // 설치·업데이트 안내와 거기서 이어지는 글만 따라간다
    if (/^(?:AGENTS\.md|skills\/[\w./-]+\.md)$/.test(path))
      for (const to of links(path)) {
        assert.ok(existsSync(to), path + ' → ' + to);
        queue.push(to);
      }
  }
  for (const path of ['cloudflare', 'sites', 'native', 'update', 'connect'].map((n) => 'skills/ieum-install/references/' + n + '.md'))
    assert.ok(seen.has(path), path);
  assert.ok(seen.has('skills/ieum/references/connect.md'), '연결 안내 원본');
});

test('the skill works when it is read from the repository and by any AI that can run commands', () => {
  const skill = read('skills/ieum-install/SKILL.md');
  assert.match(skill, /저장소에서 바로 읽/);
  // Claude Code가 아니어도 내 컴퓨터에서 명령을 실행하면 묻지 않고 Cloudflare로 간다
  assert.match(skill, /\| 말하지 않았고 내 컴퓨터에서 명령을 실행할 수 있음[^|]*\| 내 Cloudflare \|/);
  // 실행할 수 없으면 멈추고 설치 파일을 알려 준다
  assert.ok(skill.includes('downloads/ieum-install.cmd'));
});

// 설명서와 비서 지침이 협업실 화면에 없는 이름이나 길을 가리키지 않는지 본다.
const all = (dir, end) => readdirSync(dir).filter((name) => name.endsWith(end)).map((name) => dir + '/' + name);
const docs = ['README.md', ...all('docs', '.md'), ...all('docs/reference', '.md'), ...all('website/pages', '.html'),
  ...all('skills/ieum-install/references', '.md'), ...['pickle', 'muse'].map((role) => 'skills/ieum-' + role + '/SKILL.md'), 'ui/prompts.json'];
const screen = all('ui', '.js').map(read).join('\n');

// [옛 이름이나 빠진 길, 지금 화면에 있는 이름]
const names = [
  [/새 기기 추가(?:\*\*|<\/b>)?(?: →|를 누르)/, '휴대폰 추가 (QR)'],
  [/모두 끊기/, '모든 비서 연결 끊기'],
  [/보안 → 연결 한눈에 보기/, '연결된 비서'],
  [/협업 운영(?:(?!자세한 설정·기록).)*→ \**비서별 자동 실행/, '자세한 설정·기록'],
  [/→ MCP 설정|의 ‘MCP 설정’/, '연결 키 설정'],
  [/뮤즈 요청 복사/, '뮤즈에게 보낼 글 복사'],
  [/역할 배분해 등록/, '비서 정해 등록'],
  [/문안 작성과 자동 게시/, null],
];
for (const [old, now] of names)
  test('설명서 이름 · ' + (now || '뮤즈가 마음대로 올리는 것처럼 읽히는 말이 없다'), () => {
    if (now) assert.ok(screen.includes(now), '화면에 없는 이름: ' + now);
    const found = docs.flatMap((path) => read(path).split('\n').flatMap((line, i) => (old.test(line) ? [path + ':' + (i + 1)] : [])));
    assert.deepEqual(found, []);
  });

test('새 업무 그림의 설명이 지금 새 업무 화면의 이름과 같다', () => {
  const page = screen.slice(screen.indexOf('function jobPage()'), screen.indexOf('function reportReviewDialog('));
  const labels = ['무엇을 부탁할까요', '비서가 알아야 할 내용', '요청 사항', '피클에게 맡기기'];
  const readme = read('README.md').match(/!\[([^\]]+)\]\(website\/img\/new\.webp\)/)[1];
  const guide = read('website/pages/user-guide.html'), alt = guide.match(/\{\{shot:new\|([^|]+)\|/)[1];
  // 화면은 메인 비서 이름으로 단추 글을 만든다(처음에는 피클). 예) 듀엣이 메인이면 ‘듀엣(메인)에게 맡기기’
  const shown = (name) => name.replace('피클에게 맡기기', "mainName() + '에게 맡기기'");
  for (const name of labels) for (const text of [page, readme, alt]) assert.ok(text.includes(text === page ? shown(name) : name), name + ' · ' + text.slice(0, 80));
  // 그림의 번호 ①②③과 아래 설명의 번호가 같은 칸을 가리킨다
  const legend = [...guide.match(/<ol class="legend">(.*?)<\/ol>/s)[1].matchAll(/<b>(.*?)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(legend, labels.slice(0, 3));
  assert.doesNotMatch(guide, /예전 화면/);
});

// 최신 설명서 두 곳(자세한 사용법과 쉬운 쪽)은 지금 화면의 길과 낱말만 쓴다. 낱말의 기준은 docs/user-guide.md 끝의 ‘낱말 풀이’다.
// 비서 지침·서버 글·자세한 문서까지는 바로 아래 시험이 본다. README.md의 지난 ‘바뀐 점’과 CHANGELOG.md는 기록이라 그대로 둔다.
test('사용 설명서 · 맡기는 길은 작업실의 한 줄부터이고, 낱말이 화면과 같다', () => {
  const guide = read('docs/user-guide.md'), easy = read('website/pages/user-guide.html');
  // 옛 이름: 협의(→ 의논), 받는 모양(→ 결과 문서), 업무함의 ‘새 업무’ 단추, ‘새 토론’ 단추, ‘새 콘텐츠 맡기기’, ‘문서 제작’, ‘AI 토론방’, 일감 판의 ‘하는 중·검토’, 지식 노트의 ‘다 쓴 글’
  const old = /협의|받는 모양|업무함 → 새 업무|새 업무(?:의|에서) |새 업무 (?:창|화면)|새 토론|새 콘텐츠 맡기기|문서 제작|토론방|\*\*하는 중\*\*|\*\*검토\*\*|\*\*다 쓴 글\*\*|실시간 협업/;
  // 낱말 풀이의 ‘이렇게는 쓰지 않습니다’ 칸은 옛 이름을 일부러 적으므로 뺀다
  for (const [path, text] of [['docs/user-guide.md', guide.slice(0, guide.indexOf('\n## 낱말 풀이'))], ['website/pages/user-guide.html', easy]])
    assert.deepEqual(text.split('\n').flatMap((line, i) => (old.test(line) ? [path + ':' + (i + 1)] : [])), []);
  // 화면에 있는 이름
  for (const name of ['무엇을 맡길까요', '의논부터', '결과 문서', '기다리는 시간', '자세히 맡기기', '함께 의논하기', '자세히 의논하기', '문서 파일 만들기', '콘텐츠 자세히 맡기기', '지식 창고로 넘기기', '일감 판', '결과물 선반'])
    assert.ok(screen.includes(name) && guide.includes(name), name);
  // 쉬운 쪽: 한 줄로 맡기기 → 일감 → 결과물 → 옵시디언
  const order = ['<b>무엇을 맡길까요</b>', '<b>맡기기</b>', '<b>시작</b>', '<b>일감</b>', '결과물 선반', '<b>지식 창고로 넘기기</b>', '옵시디언 폴더', '<b>자세히 맡기기</b>'];
  const at = order.map((s) => easy.indexOf(s));
  assert.ok(at.every((n) => n >= 0), order.filter((_, i) => at[i] < 0).join(' · ') + ' 없음');
  assert.deepEqual(at, [...at].sort((a, b) => a - b), '차례가 맞지 않음');
  for (const name of ['함께 의논하기', '자세히 의논하기', '문서 파일 만들기']) assert.ok(easy.includes('<b>' + name + '</b>'), name);
  // 일감 판과 업무함의 상태 말은 한 벌이다
  assert.match(guide, /\*\*받음\*\*\(메인이 나눌 차례\) → \*\*진행 중\*\* → \*\*확인 필요\*\*/);
  assert.match(screen, /got: '받음', doing: '진행 중', check: '확인 필요', done: '완료'/);
  // 한마디 창과 자세히 맡기기의 기다리는 시간은 같은 네 가지다
  assert.match(screen, /const askWaits = \[\[30, '30분'\], \[120, '2시간'\], \[360, '6시간'\], \[1440, '하루'\]\];/);
  // 낱말 풀이: 헷갈리기 쉬운 말과 저장소 이름 넷의 뜻을 한곳에 적는다
  const words = guide.slice(guide.indexOf('\n## 낱말 풀이'));
  assert.ok(guide.includes('\n## 낱말 풀이'), '낱말 풀이 절');
  for (const name of ['작업실', '한마디 창', '자세히 맡기기', '일감', '업무', '업무함', '일감 판', '의논', '의논방', '결과 문서', '문서 파일 만들기', '결과물 선반', '지식 창고', '옵시디언 보관함', '파일 보관함', '공동 자료실', '메인'])
    assert.match(words, new RegExp('^\\| \\*\\*' + name + '\\*\\* \\|', 'm'), name);
  for (const s of ['받음', '진행 중', '확인 필요', '완료']) assert.ok(words.includes('**' + s + '**'), s);
});

// 화면·비서 지침·서버 글·지금 쓰는 설명은 같은 이름을 쓴다: 의논방(← AI 토론방), 문서 파일 만들기(← 문서 제작), 자세히 의논하기(← ‘새 토론’)
test('옛 이름 · 화면과 비서 지침, 서버가 보내는 글, 지금 쓰는 설명에 남아 있지 않다', () => {
  const files = (dir, ext) => readdirSync(dir).filter((f) => ext.test(f)).map((f) => dir + '/' + f);
  const list = [
    ...files('ui', /\.(?:js|css|html|json)$/), ...files('worker', /\.js$/), 'shared/guide.json',
    ...readdirSync('skills', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => 'skills/' + d.name + '/SKILL.md'),
    'skills/ieum/references/connect.md', ...files('skills/ieum-install/references', /\.md$/),
    'docs/user-guide.md', 'docs/architecture.md', ...files('docs/reference', /\.md$/), ...files('website/pages', /\.html$/),
  ];
  // 일부러 적는 곳: 낱말 풀이의 옛 이름 칸, 지침 맨 위의 바뀐 점, 1.50.0 업데이트 기록, 예전 주소로 온 사람을 받는 자리(<a id>), 옛 자리를 밝힌 주석
  const kept = (path, line) => (path === 'docs/user-guide.md' && /^\| \*\*(?:자세히 의논하기|문서 파일 만들기|의논방)\*\* \|/.test(line))
    || (/^skills\/ieum-\w+\/SKILL\.md$/.test(path) && /^- .*\(예전 /.test(line))
    || (path === 'docs/reference/cloudflare.md' && line.startsWith('1.49.0 → 1.50.0')) || /^<a id="[^"]*"><\/a>$/.test(line) || /^\s*\/\/ .*예전 /.test(line);
  // ‘새 토론’은 화면 이름일 때만 옛 이름이다. ‘새 토론 기록’, ‘새 토론은 action=create에’처럼 새로 여는 토론은 그대로 쓴다
  const old = /토론방|문서 제작|[‘']새 토론[’']|새 토론 화면|새 토론 →|→ 새 토론/;
  assert.deepEqual(list.flatMap((path) => read(path).split('\n').flatMap((line, i) => (old.test(line) && !kept(path, line) ? [path + ':' + (i + 1)] : []))), []);
});
