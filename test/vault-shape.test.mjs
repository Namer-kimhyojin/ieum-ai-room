// 옵시디언 글의 체계(shared/vault-shape.js): 분야, 다섯 제목, 글끼리의 연결, 첫 화면과 분야 모음.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const ctx = {};
runInNewContext(['vault-note', 'vault-shape'].map((n) => readFileSync('shared/' + n + '.js', 'utf8')).join('\n') + '\nthis.v={vaultNote,vaultKnowledge,knowledgeDirective,shapeTail,shapeField,shapeParts,shapeHome,shapeUsed};', ctx);
const { vaultNote, vaultKnowledge, knowledgeDirective, shapeTail, shapeField, shapeParts, shapeHome, shapeUsed } = ctx.v;
const plain = (x) => JSON.parse(JSON.stringify(x));
const job = (more = {}) => ({ id: 5, title: '포항시 주요 현황 조사', source: '인구와 산업', created_at: 1798383600, closed_at: null, parent_id: null, followup_id: null, results: {}, final: null, via: {}, ...more });
const note = (j, more = {}) => vaultNote(j, { room: 'C', origin: 'https://room.example', jobs: [j], ...more }).text;
// 제목(##)마다 그 아래 글
const part = (text, title) => text.split(/\n(?=## )/).find((p) => p.startsWith('## ' + title + '\n'))?.split('\n').slice(2).join('\n').trim();

test('분야 · 내가 고른 것, 콘텐츠, 피클이 적은 것, 제목으로 짐작한 것 순서로 정한다', () => {
  const said = job({ final: '세 비서 모두 냄\n\n분야: AI 기술\n꼬리표: 영상, #3D 코드, 영상' });
  assert.equal(shapeField(said, { 5: '내 분야' }), '내 분야');
  assert.equal(shapeField(said, {}), 'AI 기술');
  assert.equal(shapeField(job({ title: '콘텐츠 · 12. 29. (화) 09:00 게시', final: '분야: AI 기술' })), '콘텐츠');
  assert.deepEqual(['포항시 주요 현황 조사', '[시험] 시민 강연 안내 준비', 'AI 영상 도구 비교', 'SNS게시물 게재', '테스트', '사진 정리'].map((title) => shapeField(job({ title }))),
    ['지역·정책', '행사·강연', 'AI 기술', '콘텐츠', '기타', '기타']);
  assert.deepEqual(plain(shapeTail(said.final)), { text: '세 비서 모두 냄', field: 'AI 기술', tags: ['영상', '3D-코드'] });
  assert.deepEqual(plain(shapeTail('끝\n**분야**: 지역·정책 · 꼬리표: 포항, 인구')), { text: '끝', field: '지역·정책', tags: ['포항', '인구'] });
  // 글 가운데의 ‘분야:’는 본문이다
  assert.deepEqual(plain(shapeTail('분야: 셋으로 나눔\n본문')), { text: '분야: 셋으로 나눔\n본문', field: '', tags: [] });
  assert.equal(shapeField(job({ final: "끝\n분야: [[가/나]] '다'" })), '가 나 다', '글 이름에 못 쓰는 글자는 뺀다');
});

test('나누기 · 비서가 쓴 제목을 다섯 칸에 맞추고, 모르는 제목은 버리지 않는다', () => {
  const p = shapeParts('### 요약\n인구가 줄었다\n\n# 조사\n본문\n## 근거와 출처\n### 통계\n- https://a.example\n## 확인이 필요한 것\n- 발행일\n```\n## 남은 결정\n```\n**남은 결정**\n없음\n## 덧붙임\n끝');
  assert.equal(p.결론, '인구가 줄었다');
  assert.equal(p.근거, '### 통계\n- https://a.example');
  assert.equal(p.확인, '- 발행일\n```\n## 남은 결정\n```', '글 상자 안의 제목은 제목이 아니다');
  assert.equal(p.결정, '', '없음은 비운다');
  assert.equal(p.rest, '# 조사\n본문\n\n## 덧붙임\n끝');
});

test('글 모양 · 결론부터 남은 결정까지 다섯 제목이 언제나 같은 차례이고, 비서 답 원문은 접힌다', () => {
  const text = note(job({
    results: { duet: '### 요약\n인구 49만 명\n\n## 인구\n표\n\n## 근거와 출처\n- https://stat.example/a\n\n## 확인이 필요한 것\n- 발행일', dots: '맞음. https://b.example/x).' },
    final: '### 결론\n인구는 줄고 산업은 그대로\n### 확인 필요\n- 수출액\n### 남은 결정\n- 발표 날짜\n\n분야: 지역·정책\n꼬리표: 포항, 인구',
  }));
  assert.deepEqual([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['결론', '핵심 내용', '근거와 출처', '확인 필요', '남은 결정', '이어진 글', '원문']);
  assert.equal(part(text, '결론'), '인구는 줄고 산업은 그대로');
  assert.equal(part(text, '핵심 내용'), '**듀엣**\n\n인구 49만 명\n\n**닷츠**\n\n요약 없이 낸 답입니다. 아래 원문을 펼쳐 보세요.');
  assert.equal(part(text, '근거와 출처'), '**듀엣**\n\n- https://stat.example/a\n\n**닷츠** 답에 나온 주소\n\n- https://b.example/x');
  assert.equal(part(text, '확인 필요'), '- 수출액\n\n**듀엣**\n\n- 발행일');
  assert.equal(part(text, '남은 결정'), '- 발표 날짜');
  assert.match(text, /\n> \[!quote\]- 듀엣 답 원문\n> ##### 요약\n> 인구 49만 명\n>\n> #### 인구\n/);
  assert.match(text, /\n> \[!note\]- 처음 맡긴 글\n> 인구와 산업\n$/);
  assert.match(text, /\n분야: "지역·정책"\ntags: \["포항", "인구"\]\n확인필요: true\n/);
  assert.doesNotMatch(text.split('---')[2], /분야: 지역|꼬리표:/, '분야 줄은 머리말로 옮긴다');
});

test('글 모양 · 옛 업무도 다섯 제목을 갖고, 적지 않은 칸은 그렇다고 적는다', () => {
  const text = note(job({ results: { duet: '제목 없이 쓴 답' }, final: '모두 확인함' }));
  assert.equal(part(text, '결론'), '모두 확인함');
  assert.equal(part(text, '남은 결정'), '적어 둔 것이 없습니다.');
  assert.match(text, /\n확인필요: false\n/);
  assert.equal(part(note(job()), '결론'), '아직 최종 보고가 없습니다.');
});

test('글 모양 · 결과 문서가 있으면 그것이 핵심 내용이고, 이음이 대신 마감한 보고에서 되풀이하지 않는다', () => {
  const doc = { from: 'written', role: 'muse', file_id: 30, text: '# 정리\n인구 49만' };
  const text = note(job({ results: { duet: '### 요약\n요약글' }, final: '이음이 대신 마감했습니다.\n\n# 정리\n인구 49만', via: { final: '이음 대신 마감 · 뮤즈 정리' } }), { extra: { files: [], doc } });
  assert.equal(part(text, '결론'), '이음이 대신 마감했습니다.');
  assert.match(part(text, '핵심 내용'), /^정리: 뮤즈 · 이음 파일 #30\n\n### 정리\n인구 49만$/);
  assert.equal(text.split('인구 49만').length, 2);
  // 문서에 다섯 제목이 있으면 같은 칸에 나눠 들어간다
  const cut = note(job({ final: '### 결론\n모두 냄' }), { extra: { files: [], doc: { ...doc, text: '# 결론\n인구 감소\n## 핵심 내용\n표\n## 근거와 출처\n통계청\n## 확인 필요\n없음\n## 남은 결정\n- 날짜' } } });
  assert.equal(part(cut, '결론'), '모두 냄\n\n**결과 문서**\n\n인구 감소');
  assert.match(part(cut, '핵심 내용'), /#30\n\n표$/);
  assert.equal(part(cut, '근거와 출처'), '**결과 문서**\n\n통계청');
  assert.equal(part(cut, '확인 필요'), '적어 둔 것이 없습니다.');
  assert.equal(part(cut, '남은 결정'), '**결과 문서**\n\n- 날짜');
});

test('콘텐츠 · 올릴 글은 문안 그대로 두고 빈 제목을 만들지 않는다', () => {
  const text = note(job({ title: '콘텐츠 · 12. 29. (화) 09:00 게시', results: { muse: '문안' }, final: '사진 한 장 확인' }), { extra: { files: [], posts: [{ name: '쓰레드', text: '한 줄', done: true }] } });
  assert.deepEqual([...text.matchAll(/^## (.+)$/gm)].map((m) => m[1]), ['결론', '올릴 글', '이어진 글', '원문']);
  assert.match(text, /### 쓰레드 · 올린 글\n\n```text\n한 줄\n```/);
});

test('접은 글 · 글 상자와 표가 접힌 칸 밖으로 나오지 않는다', () => {
  const text = note(job({ results: { duet: '앞\n```\n코드\n\n끝\n```\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<% x %>' } }));
  const folded = text.split('> [!quote]- 듀엣 답 원문\n')[1].split('\n\n')[0];
  assert.ok(folded.split('\n').every((l) => l.startsWith('>')), folded);
  assert.match(folded, /> \| 1 \| 2 \|/);
  assert.doesNotMatch(folded, /<%/);
});

test('글 모양 · 요약 뒤에 제목 없이 긴 답이 이어지면 첫 문단만 핵심 내용에 넣는다', () => {
  const text = note(job({ results: { duet: '### 요약\n짧은 요약\n\n' + '긴 답 '.repeat(300) } }));
  assert.equal(part(text, '핵심 내용'), '**듀엣**\n\n짧은 요약');
});

const study = () => job({ id: 12, title: '지식 노트 · 지역 축제 지원 제도', brief: { request: knowledgeDirective() }, results: { duet: '### 요약\n국비 공모\n\n# 국비\n본문\n\n## 확인이 필요한 것\n- 금액\n\n꼬리표: 축제, 포항' }, final: '하나 냄\n\n분야: 지역·정책' });
test('연결 · 분야 모음과 첫 화면으로 이어지고, 꼬리표가 같은 업무와 지식 노트가 서로 이어진다', () => {
  const a = job({ final: '끝\n꼬리표: 포항, 인구' }), b = job({ id: 6, title: '포항 관광 정리', final: '끝\n꼬리표: 포항, 인구' }), c = job({ id: 7, title: '다른 일', final: '끝\n꼬리표: 요리' }), jobs = [a, b, c, study()];
  const links = part(note(a, { jobs }), '이어진 글');
  assert.match(links, /^- 분야: \[\[이음\/분야\/지역·정책\|지역·정책\]\]\n- 첫 화면: \[\[이음\/이음 홈\|이음 홈\]\]\n/);
  assert.match(links, /- 꼬리표가 같은 글: \[\[C-업무-0006 포항 관광 정리\|포항 관광 정리\]\] \(포항, 인구\)\n- 꼬리표가 같은 글: \[\[C-지식-0012 목차\|지역 축제 지원 제도\]\] \(포항\)$/);
  assert.doesNotMatch(links, /다른 일/);
  // 지식 노트의 업무 글은 목차와 겹치므로 표에 넣지 않고 목차로 잇는다
  assert.match(note(study(), { jobs }), /\n종류: 지식 노트 업무\n[\s\S]*- 목차: \[\[C-지식-0012 목차\|지역 축제 지원 제도\]\]/);
  const k = vaultKnowledge(study(), { room: 'C', origin: 'https://room.example', jobs });
  assert.match(k.notes[0].text, /\n분야: "지역·정책"\ntags: \["지식노트", "축제", "포항"\]\n확인필요: true\n/);
  assert.match(k.index.text, /\n분야: "지역·정책"\ntags: \["지식노트", "축제", "포항"\]\n확인필요: true\n/);
  assert.match(k.index.text, /## 이어진 글\n\n- 분야: \[\[이음\/분야\/지역·정책\|지역·정책\]\][\s\S]*꼬리표가 같은 글: \[\[C-업무-0005 포항시 주요 현황 조사/);
  assert.doesNotMatch(k.index.text, /\n분야: 지역·정책\n/, '피클의 정리에는 분야 줄이 남지 않는다');
});

test('첫 화면 · 분야마다 모음 글이 하나씩 생기고, 표는 옵시디언이 스스로 채운다', () => {
  const jobs = [job(), job({ id: 6, title: '사진 정리' }), study()];
  assert.deepEqual(plain(shapeUsed(jobs, { 6: '내 취미' })), ['지역·정책', '내 취미']);
  const { home, hubs } = shapeHome(jobs, { 6: '내 취미' });
  assert.equal(home.path, '이음/이음 홈.md');
  assert.deepEqual(plain(hubs.map((x) => x.path)), ['이음/분야/지역·정책.md', '이음/분야/내 취미.md']);
  assert.match(home.text, /- \[\[이음\/분야\/지역·정책\|지역·정책\]\]\n- \[\[이음\/분야\/내 취미\|내 취미\]\]\n/);
  assert.match(hubs[0].text, /```base\nfilters:\n  and:\n    - 'file\.inFolder\("이음"\)'\n    - 'note\["분야"\] == "지역·정책"'\n/);
  assert.equal((home.text.match(/^```base$/gm) || []).length, 3);
  // 업무가 늘어도 같은 분야면 글이 그대로라 다시 보내지 않아도 된다
  assert.deepEqual(plain(shapeHome([...jobs, job({ id: 9 })], { 6: '내 취미' })), plain({ home, hubs }));
});
