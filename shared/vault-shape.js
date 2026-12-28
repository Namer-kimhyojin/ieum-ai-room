// 옵시디언 글의 체계. 글을 만드는 일은 shared/vault-note.js가 하고, 여기서는 분야·다섯 제목·연결·첫 화면을 정한다.
// 비서와 피클은 글 끝에 ‘분야: AI 기술’, ‘꼬리표: 영상, 3D’를 적기만 하면 된다. 저장 칸이 따로 없어 어느 길로 내도 같다.
// 예) 업무 5 → 분야 ‘지역·정책’ · 결론 → 핵심 내용 → 근거와 출처 → 확인 필요 → 남은 결정 · 비서 답 원문은 접음

// ── 분야와 꼬리표 ──
const shapeFields = ['AI 기술', '지역·정책', '행사·강연', '콘텐츠', '기타'];
// 피클이 적지 않은 지난 업무는 제목으로 짐작한다. 틀리면 내가 업무 화면에서 고른다.
const shapeGuess = [['콘텐츠', /콘텐츠|SNS|게시물|카드뉴스|인스타|쓰레드/i], ['행사·강연', /행사|축제|강연|세미나|포럼|설명회|전시/],
  ['AI 기술', /\bAI\b|인공지능|챗봇|GPT|클로드|제미나이/i], ['지역·정책', /정책|제도|지원|현황|통계|예산|조례|[가-힣]{2}(?:시|군|구|도) /]];
const shapeName = (s) => vaultClean(String(s ?? '').replace(/['`]+/g, ' '), 20);
const shapeSaid = /^\s*(?:[-*]\s+)?(?:\*\*)?(분야|꼬리표)(?:\*\*)?\s*[:：]\s*(?:\*\*)?\s*(.+?)\s*$/;
// 글 끝의 분야·꼬리표 줄을 떼어 낸다. 글 가운데의 같은 말은 본문이다.
function shapeTail(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n').flatMap((l) => (shapeSaid.test(l) ? l.split(/\s*[·|]\s*(?=(?:\*\*)?꼬리표(?:\*\*)?\s*[:：])/) : [l]));
  let field = '', tags = [];
  for (; lines.length; lines.pop()) {
    if (!lines.at(-1).trim()) continue;
    const m = shapeSaid.exec(lines.at(-1));
    if (!m) break;
    if (m[1] === '분야') field = shapeName(m[2]); else tags = vaultTags(m[2]);
  }
  return { text: lines.join('\n'), field, tags };
}
const shapeContent = (job) => /^\s*콘텐츠(?: 초안)?\s*·/.test(job.title ?? '');
// fields: 내가 고른 분야 { 업무 번호: 분야 }
function shapeField(job, fields = {}) {
  return shapeName(fields[job.id]) || (shapeContent(job) && '콘텐츠') || shapeTail(job.final).field || shapeGuess.find(([, re]) => re.test(job.title ?? ''))?.[0] || '기타';
}
const shapeTags = (job) => [...new Set([...shapeTail(job.final).tags, ...(knowledgeJob(job) ? Object.values(job.results || {}).flatMap((r) => knowledgeSplit(r).tags) : [])])];
// 지금 쓰는 분야. 기본 분야가 먼저이고, 내가 적은 분야가 뒤에 온다.
function shapeUsed(jobs, fields = {}) {
  const used = new Set(jobs.map((j) => shapeField(j, fields)));
  return [...shapeFields.filter((f) => used.has(f)), ...[...used].filter((f) => !shapeFields.includes(f)).sort()];
}

// ── 다섯 제목 ──
const shapeKinds = [['결론', /^(?:최종 )?결론$|^(?:핵심 |한 줄 )?요약$/], ['핵심', /^핵심(?: 내용)?$|^주요 내용$/], ['근거', /^근거$|^출처$|^참고 자료$|^근거(?:와|·|,| 및) ?출처$/],
  ['확인', /^확인 ?필요(?: 사항)?$|^확인이 필요한 (?:것|점|내용)$|^확인할 (?:것|점)$|^확인하지 못한 (?:것|점|내용)$|^미확인(?: 사항)?$/],
  ['결정', /^남은 결정$|^(?:사용자가 )?정할 (?:것|점)$|^결정할 (?:것|점)$|^결정 ?필요(?: 사항)?$/]];
const shapeKind = (title) => { const s = title.replace(/\*\*|#+\s*$/g, '').replace(/^\s*\d+[.)]\s*/, '').replace(/\s*[:：]\s*$/, '').trim(); return shapeKinds.find(([, re]) => re.test(s))?.[0]; };
const shapeNone = /^\s*(?:[-*]\s+)?(?:없음|없습니다|해당 없음|특이 ?사항 없음)[.\s]*$/;
// 비서가 쓴 제목을 다섯 칸에 맞춘다. 한 칸은 같거나 더 큰 제목이 나올 때까지다. 모르는 제목의 글은 rest에 남긴다.
function shapeParts(text) {
  const out = { 결론: [], 핵심: [], 근거: [], 확인: [], 결정: [], rest: [] };
  let now = 'rest', depth = 0, fence = '';
  for (const line of String(text ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (mark) fence = !fence ? mark : mark[0] === fence[0] && mark.length >= fence.length ? '' : fence;
    const head = !fence && !mark && (/^\s{0,3}(#{1,6})\s+(.+)$/.exec(line) || (/^\s*\*\*[^*]+\*\*\s*[:：]?\s*$/.test(line) && ['', '######', line]));
    const kind = head && shapeKind(head[2]), level = head ? head[1].length : 0;
    if (kind) { if (out[kind].length) out[kind].push(''); now = kind; depth = level; continue; }
    if (head && level <= depth && line.trimStart()[0] === '#' && now !== 'rest') { now = 'rest'; if (out.rest.length) out.rest.push(''); }
    out[now].push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, lines]) => { const s = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(); return [k, shapeNone.test(s) ? '' : s]; }));
}
// 요약 아래에 제목 없이 전체 답이 이어지면 첫 문단만 요약이다. 전체 답은 원문에 있다.
const shapeShort = (s) => { if (s.length <= 600) return s; const first = s.split(/\n\s*\n/)[0]; return first.length <= 600 ? first : [...first].slice(0, 600).join('') + '…'; };
// 근거 칸이 없는 답은 글에 나온 주소를 모은다.
const shapeUrls = (text) => [...new Set([...vaultKeys(text).matchAll(/https?:\/\/[^\s<>[\]`\\|*"'()]+(?:\([^\s()]*\)[^\s<>[\]`\\|*"'()]*)*/gi)].map((m) => m[0].replace(/[.,;:!?)]+$/, '')))].slice(0, 10);
// 접어 두는 칸. 줄마다 >를 붙여 글 상자와 표도 칸 안에 남는다.
const shapeFold = (kind, title, text) => (text ? '> [!' + kind + ']- ' + title + '\n' + text.split('\n').map((l) => (l ? '> ' + l : '>')).join('\n') : '');

// ── 연결 ──
const shapeHubLink = (field) => '[[이음/분야/' + field + '|' + field + ']]';
const shapeGoal = (job, room) => (knowledgeJob(job) ? { file: room + '-지식-' + String(job.id).padStart(4, '0') + ' 목차', name: vaultClean(knowledgeTopic(job)) || '목차' } : { file: vaultName(job, room), name: vaultClean(job.title) || '업무 ' + job.id });
// 분야 모음과 첫 화면, 꼬리표가 많이 겹치는 글 다섯까지. skip: 이미 이어진 업무 번호
function shapeLinks(job, { room, jobs = [], fields = {}, skip = [] }) {
  const mine = shapeTags(job), near = !mine.length ? [] : jobs.filter((j) => j.id !== job.id && !skip.includes(j.id)).map((j) => ({ j, same: shapeTags(j).filter((t) => mine.includes(t)) }))
    .filter((x) => x.same.length).sort((a, b) => b.same.length - a.same.length || b.j.id - a.j.id).slice(0, 5);
  return { top: ['- 분야: ' + shapeHubLink(shapeField(job, fields)), '- 첫 화면: [[이음/이음 홈|이음 홈]]'],
    near: near.map(({ j, same }) => { const to = shapeGoal(j, room); return '- 꼬리표가 같은 글: [[' + to.file + '|' + to.name + ']] (' + same.join(', ') + ')'; }) };
}

// ── 첫 화면과 분야 모음 ──
// 표는 옵시디언의 기본 표 기능(Bases)이 머리말을 읽어 채운다. 업무가 늘어도 이 글들은 다시 보내지 않아도 된다.
// 한글 이름의 칸은 공식 문서에 적힌 note["…"] 꼴로만 부르고, 표에는 영어 이름의 계산 칸으로 올린다.
function shapeBase(where, views) {
  const cols = { kind: '종류', field: '분야', state: '상태', day: '등록일', check: '확인필요' };
  return '```base\nfilters:\n  and:\n' + ['file.inFolder("이음")', ...where].map((w) => "    - '" + w + "'\n").join('') +
    'formulas:\n' + Object.entries(cols).map(([k, v]) => '  ' + k + ": 'note[\"" + v + "\"]'\n").join('') +
    'properties:\n  file.name:\n    displayName: 글\n' + Object.entries(cols).map(([k, v]) => '  formula.' + k + ':\n    displayName: ' + (k === 'check' ? '확인 필요' : v) + '\n').join('') +
    'views:\n' + views.map((v) => '  - type: table\n    name: ' + v.name + '\n' + (v.only ? "    filters: '" + v.only + "'\n" : '') + '    order:\n      - file.name\n' + v.cols.map((c) => '      - formula.' + c + '\n').join('') +
      (v.group ? '    groupBy:\n      property: formula.' + v.group + '\n      direction: ' + (v.down ? 'DESC' : 'ASC') + '\n' : '')).join('') + '```';
}
function shapeHome(jobs, fields = {}) {
  const used = shapeUsed(jobs, fields), is = (kind) => 'note["종류"] == "' + kind + '"', whole = '(' + is('업무') + ' || ' + is('지식 노트 목차') + ')';
  const page = (path, head, body) => ({ path, text: '---\n' + head.join('\n') + '\n규약: 1\n---\n\n' + body.join('\n\n') + '\n' });
  const info = '> [!info] 이음이 만든 글\n> 표는 글이 늘면 저절로 채워집니다. 표가 보이지 않으면 옵시디언을 최신판으로 올리고, 설정의 코어 플러그인에서 Bases를 켜세요.\n> 여기에 적은 내용은 이 글을 다시 보내면 지워집니다. 내 메모는 새 글에 적으세요.';
  return {
    home: page('이음/이음 홈.md', ['종류: 첫 화면'], [info, '# 이음 홈', '## 분야\n\n' + (used.map((f) => '- ' + shapeHubLink(f)).join('\n') || '아직 업무가 없습니다.'),
      '## 확인이 필요한 것\n\n' + shapeBase([whole, 'note["확인필요"] == true'], [{ name: '확인 필요', cols: ['field', 'state', 'day'] }]),
      '## 모든 업무\n\n' + shapeBase([whole], [{ name: '분야별', cols: ['state', 'day', 'check'], group: 'field' }, { name: '날짜별', cols: ['field', 'state', 'check'], group: 'day', down: true }]),
      '## 지식 노트\n\n' + shapeBase([is('지식 노트 목차')], [{ name: '주제', cols: ['field', 'state', 'day'] }])]),
    hubs: used.map((f) => ({ field: f, ...page('이음/분야/' + f + '.md', ['종류: 분야 모음', '분야: ' + JSON.stringify(f)], [info, '# ' + vaultLine(f), '- 첫 화면: [[이음/이음 홈|이음 홈]]',
      shapeBase(['note["분야"] == "' + f + '"'], [{ name: '업무', only: is('업무'), cols: ['state', 'day', 'check'] }, { name: '지식 노트', only: is('지식 노트') + ' || ' + is('지식 노트 목차'), cols: ['kind', 'day', 'check'] },
        { name: '확인 필요', only: 'note["확인필요"] == true', cols: ['kind', 'state', 'day'] }])]) })),
  };
}
