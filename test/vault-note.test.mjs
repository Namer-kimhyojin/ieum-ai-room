// 업무 하나를 옵시디언 글 하나로(shared/vault-note.js). 같은 업무는 언제 만들어도 같은 글이고, 비서 글이 옵시디언에서 명령으로 돌지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ctx = {};
runInNewContext(readFileSync('shared/vault-note.js', 'utf8') + readFileSync('shared/vault-shape.js', 'utf8') + '\nthis.v={vaultNote,vaultText,vaultName,vaultLinks,vaultMentions,vaultKnowledge,knowledgeJob,knowledgeDirective,vaultTalk};', ctx);
const { vaultNote, vaultText, vaultName, vaultLinks, vaultMentions, vaultKnowledge, knowledgeJob, knowledgeDirective, vaultTalk } = ctx.v;
const plain = (x) => JSON.parse(JSON.stringify(x));
const job = (more = {}) => ({
  id: 8, title: '시민 강연 정리', source: '12월 20일 14시', created_at: 1798383600, closed_at: null, parent_id: null, followup_id: null, lifecycle: 'awaiting_review',
  results: { duet: '# 결론\n좌석 40석', muse: null }, final: '## 결론\n장소 확정', via: { created: '관리자 화면', duet: 'MCP', final: 'MCP · KIM-PC' }, ...more,
});
const note = (j = job(), more = {}) => vaultNote(j, { room: 'C', origin: 'https://room.example', jobs: [j], ...more });

test('파일 이름 · 협업실 표시와 네 자리 번호 뒤에 제목을 쓰고, 이름에 못 쓰는 글자는 뺀다', () => {
  assert.equal(note().path, '이음/업무/C-업무-0008 시민 강연 정리.md');
  assert.equal(vaultName({ id: 12345, title: 'a/b\\c:d*e?f"g<h>i|j#k^l[m]n%o' }, 'S'), 'S-업무-12345 a b c d e f g h i j k l m n o');
  assert.equal(vaultName({ id: 1, title: '예산 1.5배 확정.' }, 'C'), 'C-업무-0001 예산 1·5배 확정');
  assert.equal(vaultName({ id: 1, title: '..//' }, 'C'), 'C-업무-0001 제목 없음');
  assert.equal([...vaultName({ id: 1, title: '가'.repeat(39) + '😀나' }, 'C')].length, 'C-업무-0001 '.length + 40, '글자 가운데를 자르지 않는다');
});

test('글의 머리 · 이음이 아는 값만 적고, 제목의 따옴표와 줄바꿈이 다른 칸을 만들지 못한다', () => {
  const { text } = note(job({ title: '그는 "됐다"고\n상태: 완료 \\ 끝', closed_at: 1798470000, lifecycle: 'closed' }));
  const head = text.split('\n---\n')[0].split('\n');
  assert.deepEqual(head, ['---', '번호: 8', '종류: 업무', '협업실: "C"', '제목: "그는 \\"됐다\\"고 상태: 완료 \\\\ 끝"', '상태: 완료', '담당: ["듀엣", "뮤즈"]', '취합: "피클"', '분야: "기타"', '확인필요: false',
    '등록일: 2026-12-28', '완료일: 2026-12-29', '이음에서열기: "https://room.example/room#job-8"', '규약: 1']);
});

test('상태 · 다섯 가지로 적는다', () => {
  const of = (more) => /^상태: (.+)$/m.exec(note(job(more)).text)[1];
  assert.deepEqual([of({ lifecycle: 'active', final: null }), of({}), of({ lifecycle: 'followup', followup_id: 9 }), of({ lifecycle: 'closed', closed_at: 1 }), of({ lifecycle: 'closed', closed_at: 1, final: null })],
    ['진행 중', '확인할 차례', '수정으로 이어짐', '완료', '중단']);
});

test('본문 · 결론이 먼저이고 처음 맡긴 글이 마지막이며, 비서의 제목은 두 단계 내린다', () => {
  const { text } = note(job(), { ask: '표로 정리', extra: { files: [{ file_id: 31, name: '일정.pdf' }], doc: { from: 'written', role: 'muse', file_id: 30, text: '# 정리\n| a | b |\n|---|---|\n| 1 | 2 |' } } });
  const order = ['여기서 고친 내용은 이음에 반영되지 않고', '## 결론', '장소 확정', '## 핵심 내용', '정리: 뮤즈', '### 정리', '| a | b |', '## 파일', '#31 일정.pdf', '## 원문', '듀엣 답 원문', '> ### 결론', '좌석 40석', '표로 정리', '처음 맡긴 글', '12월 20일 14시'];
  let at = -1;
  for (const s of order) { const n = text.indexOf(s, at + 1); assert.ok(n > at, s + '\n' + text); at = n; }
  assert.doesNotMatch(text, /뮤즈 답 원문/, '아직 내지 않은 비서는 칸을 만들지 않는다');
  assert.equal(note().text, note().text);
});

test('본문 · 자동으로 모은 보고는 같은 글을 되풀이하지 않고, 뽑은 글과 뽑지 못한 문서는 그렇다고 적는다', () => {
  const auto = note(job({ final: '이음 자동 취합 · 좌석 40석', via: { final: '이음 자동 취합' } })).text;
  assert.doesNotMatch(auto, /이음 자동 취합 · 좌석/);
  assert.match(auto, /^취합: "이음"$/m);
  assert.match(auto, /비서 결과를 그대로 모은 보고입니다/);
  assert.match(note(job(), { extra: { files: [], doc: { from: 'file', role: 'muse', file_id: 30, text: '정원 40명' } } }).text, /표 모양이 깨질 수 있습니다[\s\S]*정원 40명/);
  assert.match(note(job(), { extra: { files: [], doc: { from: 'none', role: 'muse', file_id: 30 } } }).text, /## 핵심 내용\n\n이음 파일 #30/);
});

test('본문 · 원문을 확인하지 못한 결과는 옵시디언에서도 그렇게 보인다', () => {
  const { text } = note(job({ held: ['duet'] }));
  assert.equal(text.match(/외부 원문 확인 보류/g).length, 2, '확인 필요와 그 비서의 원문에');
});

test('콘텐츠 · 글을 채널마다 글 상자에 넣고, 올렸는지를 적는다', () => {
  const { text } = note(job(), { extra: { files: [], posts: [{ name: '인스타그램', text: '#식빵 냉동 ``` 끝', done: false }, { name: '쓰레드', text: '한 줄', done: true }] } });
  assert.match(text, /### 인스타그램 · 아직 올리지 않은 글\n\n````text\n#식빵 냉동 ``` 끝\n````\n\n### 쓰레드 · 올린 글\n\n```text\n한 줄\n```/);
});

test('빼는 것 · 접속 키, 연결 방법, PC 이름은 글에 없다', () => {
  const { text } = note(job({ results: { duet: '키는 ieum_' + 'a1'.repeat(24) + ' 입니다' } }));
  assert.doesNotMatch(text, /ieum_a1|KIM-PC|MCP|관리자 화면/);
  assert.match(text, /\(접속 키 지움\)/);
});

// ── 비서 글이 옵시디언에서 명령·꼬리표·연결로 바뀌지 않게 ──
test('안전 · 명령으로 도는 글은 어디에 숨어 있어도 돌지 않는다', () => {
  for (const s of ['<% tp.file.delete() %>', '\\<% x %>', '`<% x %>`', '```\n<% x %>\n```', '> ```js\n<%* x %>', '    <% x %>', '[<% x %>](https://a.example)', '[a](https://a.example/<%x%>)', 'https://a.example/<%x%>', '`` ` <% x `` %>', '| <% x %> |'])
    assert.doesNotMatch(vaultText(s), /<%/, s);
  for (const s of ['```dataviewjs\ndv.x()\n```', '~~~dataviewjs\nx\n~~~', '> ```dataviewjs\n> x\n> ```', '- ```dataviewjs\n  x\n  ```', '```` dataviewjs\nx\n````', '```js\n```dataviewjs\nx\n```', '```\na\n``` \n```dataviewjs\nx', '````\n```\n````\n```dataviewjs\nx\n```'])
    for (const line of vaultText(s).split('\n').filter((l) => /^\s*(`{3,}|~{3,})/.test(l))) assert.match(line, /^`{3,}(text)?$|dataviewjs$/, s);
  // 우리가 연 상자 밖에 여는 줄이 생기지 않는다.
  const opens = (md) => { let fence = '', out = []; for (const l of md.split('\n')) { const m = /^(`{3,}|~{3,})(.*)$/.exec(l); if (!fence && m) { fence = m[1]; out.push(m[2]); } else if (fence && l === fence) fence = ''; } assert.equal(fence, '', '닫히지 않은 상자'); return out; };
  for (const s of ['```js\n```dataviewjs\nx\n```', '````\n```\n````\n```dataviewjs\nx\n```', '~~~\n```dataviewjs\nx', '> ```\n> a\n밖\n```dataviewjs\nx\n```'])
    assert.ok(opens(vaultText(s)).every((x) => x === 'text'), s + '\n=>\n' + vaultText(s));
  for (const s of ['`= this.file.name`', '`$= dv.x()`', '`` = 1``', '줄 끝 `\n= 1` 끝']) assert.doesNotMatch(vaultText(s).replace(/\\`/g, ''), /`/, s);
});

test('안전 · 꼬리표, 안쪽 연결, HTML, 바깥 그림, 다른 앱 주소는 글자로 남는다', () => {
  const is = (a, b) => assert.equal(vaultText(a), b);
  is('#낱말 과 가격#1', '\\#낱말 과 가격\\#1');
  is('[[비밀 노트]] ![[그림]]', '\\[\\[비밀 노트]] !\\[\\[그림]]');
  is('\\[[x]]', '\\[\\[x]]');
  is('\\\\[[x]]', '\\\\\\[\\[x]]');
  is('<iframe src=x>', '&lt;iframe src=x>');
  is('칸<br>둘', '칸<br>둘');
  is('![표](https://a.example/a.png)', '그림: [표](https://a.example/a.png)');
  is('[열기](obsidian://open?vault=x)', '열기 (obsidian://open?vault=x)');
  is('[열기](javascript:alert(1))', '열기 (javascript:alert(1))');
  is('[가]: obsidian://x', '\\[가]: obsidian://x');
  is('- [ ] 할 일', '- \\[ ] 할 일');
  is('> [!danger] 가짜', '> \\[!danger] 가짜');
  is('%%숨김%% $식$ ^id', '\\%\\%숨김\\%\\% \\$식\\$ \\^id');
});

test('안전 · 표의 칸, 주소 뒤, 홀로 있는 <br> 줄로도 빠져나오지 못한다', () => {
  const is = (a, b) => assert.equal(vaultText(a), b);
  // 표는 코드보다 먼저 | 로 칸을 나눈다. | 가 든 코드는 글로 푼다.
  is('| `` x | `$= app.x` | y `` |', '| \\`\\` x | \\`\\$= app.x\\` | y \\`\\` |');
  is('| `x | <img src="https://e.example/t.png"> | y` |', '| \\`x | &lt;img src="https://e.example/t.png"> | y\\` |');
  is('`x | ![[비밀]] #꼬리표 | y`', '\\`x | !\\[\\[비밀]] \\#꼬리표 | y\\`');
  is('[a](https://a.example/|x)', '[a](https://a.example/%7Cx)');
  // 주소 뒤에 붙은 그림
  is('https://a.example![p](https://e.example/t.png)', 'https://a.example그림: [p](https://e.example/t.png)');
  is('https://a.example![[p]]', 'https://a.example!\\[\\[p]]');
  is('**https://a.example/#t**#낱말 https://a.example/&lt;#낱말', '**https://a.example/#t**\\#낱말 https://a.example/&lt;\\#낱말');
  is('https://a.example/%$ https://a.example/%EA%B0%80~~#낱말', 'https://a.example/%25%24 https://a.example/%EA%B0%80~~\\#낱말');
  is('https://a.example/?a=$b#c#d', 'https://a.example/?a=%24b#c%23d');
  // <br>만 있는 줄은 그 뒤를 모두 HTML로 만든다.
  is('<br>\n**굵게** 1#', '**굵게** 1\\#');
  is('가\n\n<br>\n`<img src=x>`', '가\n\n\n`<img src=x>`');
  is('> <br/>\n> 나', '> \n> 나');
  is('| 가<br>나 |', '| 가<br>나 |');
  for (const n of [2, 3, 4, 5]) assert.doesNotMatch(vaultText('https://a.example/' + '%'.repeat(n) + ' [a](https://a.example/' + '%'.repeat(n) + ')'), /%%/);
  assert.match(note(job({ title: '[[[비밀]]' })).text, /^제목: "\[ \[ \[비밀]]"$/m);
});

test('모양 · 표, 목록, 굵은 글씨, 바깥 연결은 그대로다', () => {
  const same = '- 하나\n  - 둘\n\n1. 셋\n\n| 가 | 나 |\n| :-- | --: |\n| **1** | `x` |\n\n> 인용\n\n[근거](https://a.example/b_c?d=1#e) https://b.example/x_y#z';
  assert.equal(vaultText(same), same);
  assert.equal(vaultText('글\n| 가 | 나 |\n|---|---|\n| 1 | 2 |'), '글\n\n| 가 | 나 |\n|---|---|\n| 1 | 2 |', '표 앞을 띄운다');
  const dash = '| 가 | 나 |\n|---|---|\n| 1 | 2 |\n| - | - |';
  assert.equal(vaultText(dash), dash, '빈칸을 -로 적은 줄에서 표가 끊기지 않는다');
  assert.equal(vaultText('# 가 ##  \n# 나#'), '# 가\n# 나\\#');
  assert.equal(vaultText('결론\n---\n끝'), '결론\n\n---\n끝', '밑줄 때문에 앞줄이 제목이 되지 않는다');
  assert.equal(vaultText('# 가\n###### 나', 2), '### 가\n###### 나');
  assert.equal(vaultText('```js\nlet a = "#x";\n```'), '```text\nlet a = "#x";\n```');
});

test('이어진 업무 · 이전·고친 업무가 먼저이고, 글에 나온 업무는 번호를 분명히 쓴 것만', () => {
  assert.deepEqual(plain(vaultMentions('업무 7과 업무 #6을 이었습니다. 업무 3건, 업무 2가지, 업무 4개, 업무 5명, #1, 주요업무 1, 업무 10일')), [7, 6]);
  assert.deepEqual(plain(vaultMentions('업무 1 시민 강연을 이어서, 업무 2 회의록, 업무 #3 일정표, 업무 4 종료 뒤, 업무 #5 개선안, 업무 6 시간, 업무 7 건은, 업무 8차')), [1, 2, 3, 4, 5]);
  assert.deepEqual(plain(vaultMentions('업무 1. 조사\n- 업무 2) 정리\n업무 #3: 확인')), [3], '번호 매긴 목록은 뺀다');
  const jobs = [job({ id: 5, title: '이전' }), job({ id: 6, title: '참고 [가]' }), job({ id: 9, title: '고침' })];
  const j = job({ parent_id: 5, followup_id: 9, source: '업무 #6과 업무 #5, 업무 #77, 업무 #8 참고' });
  assert.deepEqual(plain(vaultLinks(j, [...jobs, j])).map((x) => [x.id, x.why]), [[5, '이전 업무'], [9, '고친 업무'], [6, '글에 나온 업무']]);
  assert.match(note(j, { jobs: [...jobs, j] }).text, /- 첫 화면: .+\n- 이전 업무: \[\[C-업무-0005 이전\|업무 5]]\n- 고친 업무: \[\[C-업무-0009 고침\|업무 9]]\n- 글에 나온 업무: \[\[C-업무-0006 참고 가\|업무 6]]/);
});

test('긴 글 · 기호만 잔뜩 든 글도 금방 끝난다', () => {
  const from = Date.now();
  for (const s of ['`'.repeat(60000), '['.repeat(60000), '[a]('.repeat(15000), '\\'.repeat(60000), '` '.repeat(30000), '<%'.repeat(30000), '![['.repeat(20000), '``a` '.repeat(12000), '> '.repeat(30000), '업무 '.repeat(20000), '# a' + ' '.repeat(60000) + 'x', '# a ' + '#'.repeat(60000) + 'x', 'a\n' + ' '.repeat(60000) + 'x', 'a|\n' + '- '.repeat(30000) + 'x', '<br>'.repeat(15000) + 'x']) { vaultText(s); vaultMentions(s); }
  assert.ok(Date.now() - from < 3000, String(Date.now() - from));
});

// ── 지식 노트 ──
const study = (more = {}) => job({
  id: 12, title: '지식 노트 · 지역 축제 지원 제도', source: '주제: 지역 축제 지원 제도', final: '영역 둘을 모았습니다. 빠진 영역: 민간 후원',
  brief: { request: knowledgeDirective(), assignments: [{ role: 'duet', task: '국비 지원 제도를 조사' }, { role: 'dots', task: '지방비 지원 제도를 조사' }] },
  results: {
    duet: '### 요약\n국비는 문화체육관광부 공모가 중심입니다.\n\n# 국비 지원 제도\n## 핵심 내용\n- 공모는 1월에 납니다 #급함\n## 근거와 출처\n- https://example.com/a (2026-11-02)\n## 확인이 필요한 것\n- 2027년 예산\n\n꼬리표: 축제, 국비 지원, #공모',
    dots: '지방비는 도와 시가 나눠 냅니다.',
    muse: null,
  }, ...more,
});

test('지식 노트 · 비서마다 글 하나와 목차 글 하나가 한 폴더에 생기고 서로 이어진다', () => {
  const { index, notes } = vaultKnowledge(study(), { room: 'C', origin: 'https://ieum.example' });
  assert.deepEqual(plain(notes.map((n) => [n.role, n.path])), [
    ['duet', '이음/지식/지역 축제 지원 제도/C-지식-0012 듀엣 국비 지원 제도.md'],
    ['dots', '이음/지식/지역 축제 지원 제도/C-지식-0012 닷츠 지방비 지원 제도를 조사.md'],
  ]);
  assert.equal(index.path, '이음/지식/지역 축제 지원 제도/C-지식-0012 목차.md');
  const [duet, dots] = notes;
  assert.match(duet.text, /^---\n번호: 12\n종류: 지식 노트\n협업실: "C"\n주제: "지역 축제 지원 제도"\n영역: "국비 지원 제도"\n비서: "듀엣"\n분야: "행사·강연"\ntags: \["지식노트", "축제", "국비-지원", "공모"\]\n확인필요: true\n등록일: \d{4}-\d\d-\d\d\n이음에서열기: "https:\/\/ieum\.example\/room#job-12"\n규약: 1\n---\n/);
  // 비서 글은 한 단계 내려 넣고, 꼬리표 줄은 머리말로 옮긴다. 본문의 #은 꼬리표로 읽히지 않는다
  assert.match(duet.text, /\n# 국비 지원 제도\n\n## 요약\n\n국비는 문화체육관광부 공모가 중심입니다\.\n/);
  assert.match(duet.text, /### 핵심 내용\n- 공모는 1월에 납니다 \\#급함\n### 근거와 출처\n/);
  assert.doesNotMatch(duet.text, /꼬리표:/);
  assert.match(duet.text, /## 이어진 글\n\n- 목차: \[\[C-지식-0012 목차\|지역 축제 지원 제도\]\]\n- 분야: \[\[이음\/분야\/행사·강연\|행사·강연\]\]\n$/);
  // 제목을 적지 않은 글은 피클이 맡긴 글의 첫 줄이 영역 이름이다
  assert.match(dots.text, /\n영역: "지방비 지원 제도를 조사"\n비서: "닷츠"\n분야: "행사·강연"\ntags: \["지식노트"\]\n/);
  assert.match(index.text, /^---\n번호: 12\n종류: 지식 노트 목차\n/);
  assert.match(index.text, /## 영역별 글\n\n- \[\[C-지식-0012 듀엣 국비 지원 제도\|듀엣 · 국비 지원 제도\]\] — 국비는 문화체육관광부 공모가 중심입니다\.\n- \[\[C-지식-0012 닷츠 지방비 지원 제도를 조사\|닷츠 · 지방비 지원 제도를 조사\]\] — 지방비는 도와 시가 나눠 냅니다\.\n/);
  assert.match(index.text, /## 피클의 정리\n\n영역 둘을 모았습니다/);
  assert.match(index.text, /## 처음 맡긴 글\n\n주제: 지역 축제 지원 제도\n$/);
  // 같은 업무면 언제나 같은 글
  assert.deepEqual(plain(vaultKnowledge(study(), { room: 'C', origin: 'https://ieum.example' })), plain({ index, notes }));
});

test('지식 노트 · 규칙이 붙은 업무만 지식 노트이고, 이름에 못 쓰는 글자와 접속 키는 빠진다', () => {
  assert.equal(knowledgeJob(study()), true);
  assert.equal(knowledgeJob(job()), false);
  assert.equal(knowledgeJob(job({ brief: { request: '지식 노트처럼 써 주세요' } })), false);
  assert.ok(knowledgeDirective().length <= 2000, '요청 사항은 2,000자까지');
  const { index, notes } = vaultKnowledge(study({ title: '지식 노트 · 축제/지원: [[제도]] #1', results: { duet: '# 국비: 지원/제도 [[x]]\n키 ieum_' + 'a'.repeat(20) } }), { room: 'S', origin: 'https://ieum.example' });
  assert.equal(index.path, '이음/지식/축제 지원 제도 1/S-지식-0012 목차.md');
  assert.equal(notes[0].path, '이음/지식/축제 지원 제도 1/S-지식-0012 듀엣 국비 지원 제도 x.md');
  assert.doesNotMatch(notes[0].text, /ieum_a/);
  // 아직 아무도 내지 않았으면 목차만 있다
  const none = vaultKnowledge(study({ results: { duet: null }, final: null }), { room: 'C', origin: 'https://ieum.example' });
  assert.equal(none.notes.length, 0);
  assert.match(none.index.text, /## 영역별 글\n\n아직 낸 글이 없습니다\./);
});

test('의논 · 넘긴 의논의 결론은 이음/의논 폴더의 글 하나가 되고, 결론 속 글자가 옵시디언에서 명령이나 꼬리표로 읽히지 않는다', () => {
  const talk = { id: 3, title: '봄 행사: 날짜/시간 [[정하기]]', at: 1798383600, text: '## 추천안과 다음 조치\n\n토요일 오후 2시 #확정 [[다른 글]]\n\n## 토론 요약\n\n<% tp.file.delete() %> 두 안을 견줬습니다.' };
  const note = vaultTalk(talk, { room: 'C', origin: 'https://room.example' });
  assert.equal(note.path, '이음/의논/C-의논-0003 봄 행사 날짜 시간 정하기.md');
  assert.deepEqual(note.text.split('\n---\n')[0].split('\n'), ['---', '번호: 3', '종류: 의논', '협업실: "C"', '제목: "봄 행사: 날짜/시간 [ [정하기]]"', '끝난날: 2026-12-28', '이음에서열기: "https://room.example/room#debate"', '규약: 1']);
  assert.match(note.text, /\n\n> \[!info\] 이음에서 보낸 글\n> 여기서 고친 내용은 이음에 반영되지 않고, 다시 보내면 지워집니다\.\n\n## 추천안과 다음 조치\n\n토요일 오후 2시 \\#확정 /);
  assert.doesNotMatch(note.text, /\[\[다른 글\]\]|<% tp/, '안쪽 연결과 명령은 글자로 바꾼다');
  assert.match(note.text, /## 토론 요약\n\n/);
  assert.deepEqual(plain(vaultTalk(talk, { room: 'C', origin: 'https://room.example' })), plain(note), '같은 의논이면 언제나 같은 글');
  assert.equal(vaultTalk({ id: 12, title: '..', text: '' }, { room: 'S', origin: '' }).path, '이음/의논/S-의논-0012 제목 없음.md');
});
