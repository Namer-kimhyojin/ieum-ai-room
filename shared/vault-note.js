// 업무 하나 → 옵시디언 글(md) 하나. 화면에서 쓴다(ui/vault.js). 같은 업무면 언제나 같은 글이 나온다(만든 때를 적지 않는다).
// 비서 글은 정해 둔 모양(제목·목록·표·굵게·바깥 연결·글 상자)만 남기고 나머지는 글자로 바꾼다.
// 옵시디언과 그 플러그인이 꼬리표(#), 안쪽 연결([[ ]]), 명령(<% %>, `= `, dataviewjs)으로 읽지 못하게 한다.
// 예) vaultNote(업무 8, { room: 'C' }) → { path: '이음/업무/C-업무-0008 시민 강연 정리.md', text: '---\n번호: 8…' }
const vaultNames = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const vaultKeys = (s) => String(s ?? '').replace(/\b(?:ieum|irp|iga|igr|ia|imwa)_[A-Za-z0-9_-]{16,}/g, '(접속 키 지움)');

// 이름: 파일 이름과 옵시디언 연결에 못 쓰는 글자를 뺀다. 점은 확장자로 읽힐 수 있어 가운뎃점으로 바꾼다.
const vaultClean = (s, n = 40) => [...vaultKeys(s).normalize('NFC').replace(/[\\/:*?"<>|#^[\]%\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]+/g, ' ')
  .replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '').replace(/\./g, '·')].slice(0, n).join('').trim();
const vaultName = (job, room) => room + '-업무-' + String(job.id).padStart(4, '0') + ' ' + (vaultClean(job.title) || '제목 없음');

// ── 비서 글 다듬기 ──
const vaultCode = (s) => s.replaceAll('<%', '< %');
// 글 상자. 안에 든 ` 묶음보다 길게 열어, 안의 글이 상자를 닫지 못한다.
function vaultBox(text) {
  const mark = '`'.repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return mark + 'text\n' + vaultCode(text) + '\n' + mark;
}
const vaultUrl = (s) => (/^https?:\/\/[^\s<>[\]`\\]+$/i.test(s) ? s : '');
// 주소에 든 글자가 숨김 표시(%%), 수식($), 꼬리표(두 번째 #)로 읽히지 않게 바꾼다. 가리키는 곳은 같다.
const vaultAddress = (s) => { let first = true; return s.replace(/%(?![0-9a-f]{2})|[$#]/gi, (c) => (c === '%' ? '%25' : c === '$' ? '%24' : first ? ((first = false), c) : '%23')); };
function vaultLine(line) {
  let out = '', i = 0;
  const ticks = new Map(); // 길이 → 그 길이의 ` 묶음이 나오는 마지막 자리. 짝이 없는 긴 글을 여러 번 훑지 않는다.
  for (const m of line.matchAll(/`+/g)) ticks.set(m[0].length, m.index);
  const word = /https?:\/\/(?:(?!&(?:lt|#)|~~)[^\s<>[\]`\\|*])+/iy, link = /(!?)\[([^[\]\n]{0,500})\]\(([^\s()]{1,2000}(?:\([^\s()]{0,500}\)[^\s()]{0,500})?)(?:\s+"[^"\n]{0,300}")?\)/y, br = /<br\s?\/?>/iy;
  while (i < line.length) {
    const c = line[i], at = (re) => { re.lastIndex = i; return re.exec(line); };
    let m;
    if (c === '\\') {
      const next = line[i + 1];
      if (next === '<' || !next || !/[!-/:-@[-`{-~]/.test(next)) { out += '\\\\'; i++; } else { out += c + next; i += 2; }
    } else if (c === '`') {
      const run = /`+/y; run.lastIndex = i;
      const mark = run.exec(line)[0];
      let end = -1;
      if (ticks.get(mark.length) > i) for (const x of line.slice(i + mark.length).matchAll(/`+/g)) if (x[0].length === mark.length) { end = i + mark.length + x.index; break; }
      const inside = end < 0 ? '' : line.slice(i + mark.length, end);
      // `= …`와 `$= …`는 플러그인이 셈으로 읽는다. |가 들면 표에서 칸이 먼저 갈려 안의 글이 밖으로 나온다. 상자를 벗겨 글로 둔다.
      if (end < 0 || /^\s*\$?=/.test(inside) || inside.includes('|')) { out += '\\`'.repeat(mark.length); i += mark.length; if (end >= 0) { out += vaultLine(inside) + '\\`'.repeat(mark.length); i = end + mark.length; } }
      else { out += mark + vaultCode(inside) + mark; i = end + mark.length; }
    } else if ((c === '[' || (c === '!' && line[i + 1] === '[')) && (m = at(link))) {
      const url = vaultUrl(m[3]), name = vaultLine(m[2]);
      out += (m[1] ? '그림: ' : '') + (url ? '[' + (name || '연결') + '](' + vaultAddress(url).replaceAll('|', '%7C') + ')' : name + ' (' + vaultLine(m[3]) + ')');
      i = link.lastIndex;
    } else if ((c === 'h' || c === 'H') && (m = at(word))) {
      // 바로 뒤가 [이면 !는 주소가 아니라 그림 표시다.
      const url = line[word.lastIndex] === '[' ? m[0].replace(/!$/, '') : m[0];
      out += vaultAddress(url);
      i += url.length;
    }
    else if (c === '<' && (m = at(br))) { out += '<br>'; i = br.lastIndex; }
    else { out += c === '<' ? '&lt;' : '[#$%^'.includes(c) ? '\\' + c : c; i++; }
  }
  return out;
}
// <br>만 있는 줄은 그 뒤를 모두 HTML로 읽게 한다. 빈 줄로 둔다.
const vaultBreak = (s) => s.replace(/^((?:\s|>|[-*+]\s|\d{1,9}[.)]\s)*)(?:<br>\s*)+$/, '$1');
// 제목 끝의 닫는 # 묶음을 뺀다. 예) '결론 ##' → '결론'
function vaultHeading(s) {
  const line = s.trimEnd();
  let n = line.length;
  while (line[n - 1] === '#') n--;
  return n < line.length && (!n || /\s/.test(line[n - 1])) ? line.slice(0, n).trimEnd() : line;
}
// deep: 제목을 몇 단계 내릴지. 우리 제목(##) 아래에 들어가게 한다. 예) '# 결론', 2 → '### 결론'
function vaultText(text, deep = 0) {
  const lines = vaultKeys(text).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, ' ').trim().split('\n'), out = [];
  const blank = () => { if (out.length && out.at(-1).trim()) out.push(''); };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m = /^((?:\s|>|[-*+]\s|\d{1,9}[.)]\s)*)(`{3,}|~{3,})(.*)$/.exec(line);
    if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
      // 어디에서 열었든 우리 상자로 새로 쓴다. 닫는 줄이 없으면 글 끝까지다.
      const quote = m[1].includes('>'), body = [], close = RegExp('^[\\s>]*' + m[2][0] + '{' + m[2].length + ',}\\s*$');
      while (++i < lines.length && !close.test(lines[i])) {
        if (quote && !/^\s*>/.test(lines[i])) { i--; break; }
        body.push(quote ? lines[i].replace(/^\s*> ?/, '') : lines[i]);
      }
      blank();
      out.push(vaultBox(body.join('\n')), '');
    } else if ((m = /^\s{0,3}(#{1,6})[ \t]+(.*)$/.exec(line))) out.push('#'.repeat(Math.min(6, m[1].length + deep)) + ' ' + vaultLine(vaultHeading(m[2])));
    else if ((m = /^[\s>]*(-+|=+)\s*$/.exec(line)) && !/>/.test(line)) { if (m[1][0] === '-' && m[1].length > 2) { blank(); out.push('---'); } else out.push('\\' + m[1]); }
    else {
      // 다음 줄이 구분선이면 이 줄이 표의 첫 줄이다. 이미 표 안이면(빈칸을 -로 적은 줄) 띄우지 않는다.
      const next = lines[i + 1] || '', rule = /^[\s|:-]+$/.test(next) && next.includes('|') && next.includes('-');
      if (rule && line.includes('|') && !out.at(-1)?.includes('|')) blank();
      out.push(vaultBreak(vaultLine(line)));
    }
  }
  return out.join('\n').trim();
}

// ── 이어진 업무 ──
// ‘업무 8’, ‘업무 #8’만 번호로 읽는다. ‘#8’, ‘업무 3건’, 번호 매긴 목록(업무 1. 조사)은 아니다.
// 띄어 쓴 말은 단위로 끝날 때만 뺀다. 예) ‘업무 3 건’은 빼고 ‘업무 8 시민 강연’은 8로 읽는다.
const vaultUnit = '(?:건|가지|개월|개|명|번째|일|시간|시|월|년|주|단계|차|회|종|배)';
const vaultMention = RegExp('(?<![가-힣])업무 ?(?:#(\\d{1,7})(?!\\d)|(\\d{1,7})(?!\\d|' + vaultUnit + '|\\s' + vaultUnit + '[을를은는이가]?(?![가-힣])|\\s?%))(?!\\s?[.,~:-]\\d)([.):]?)', 'g');
function vaultMentions(text) {
  const out = new Set(), said = String(text ?? '');
  for (const m of said.matchAll(vaultMention)) {
    const list = !m[1] && m[3] && /(?:^|\n)[\s>*#-]*$/.test(said.slice(Math.max(0, m.index - 20), m.index));
    if (!list) out.add(Number(m[1] ?? m[2]));
  }
  return [...out];
}
function vaultLinks(job, jobs) {
  const found = new Map(), byId = new Map(jobs.map((j) => [j.id, j]));
  const add = (id, why) => { if (id !== job.id && byId.has(id) && !found.has(id)) found.set(id, { id, title: byId.get(id).title, why }); };
  add(job.parent_id, '이전 업무');
  add(job.followup_id, '고친 업무');
  for (const text of [job.title, job.source, job.feedback, job.brief?.request, ...Object.values(job.results || {}), job.final]) for (const id of vaultMentions(text)) if (found.size < 12) add(id, '글에 나온 업무');
  return [...found.values()];
}

// ── 글 하나 ──
const vaultDay = (t) => new Date((t + 9 * 3600) * 1000).toISOString().slice(0, 10); // 한국 날짜
const vaultState = (j) => (j.closed_at ? (j.final ? '완료' : '중단') : j.followup_id ? '수정으로 이어짐' : j.final ? '확인할 차례' : '진행 중');
const vaultHeld = (roles) => '> [!warning] 외부 원문 확인 보류\n> ' + roles.map((k) => vaultNames[k]).join('·') + ': 원문을 직접 확인하지 못하고 발췌로 대조한 결과입니다.';
// room 협업실 표시(C·S) · origin 협업실 주소 · jobs 모든 업무(이어진 글) · ask 내가 적은 요청 · extra 서버가 준 것(worker/vault.js)
function vaultNote(job, { room, origin, jobs = [], ask = '', extra = {} }) {
  const auto = job.via?.final === '이음 자동 취합', held = job.held || [], said = (s) => JSON.stringify(vaultKeys(s).replace(/\s+/g, ' ').replaceAll('<%', '< %').replace(/\[(?=\[)/g, '[ ').trim()).replace(/[\u007f-\u009f\u2028\u2029]/g, ' ');
  const roles = Object.keys(job.results || {}), { doc, files = [], posts = [] } = extra;
  const head = ['번호: ' + job.id, '종류: 업무', '협업실: ' + said(room), '제목: ' + said(job.title), '상태: ' + vaultState(job),
    '담당: [' + roles.map((k) => said(vaultNames[k])).join(', ') + ']', ...(job.final ? ['취합: ' + said(auto ? '이음' : '피클')] : []),
    '등록일: ' + vaultDay(job.created_at), ...(job.closed_at ? ['완료일: ' + vaultDay(job.closed_at)] : []), '이음에서열기: ' + said(origin + '/room#job-' + job.id), '규약: 0'];
  const part = (title, ...body) => (body.some(Boolean) ? ['## ' + title, ...body.filter(Boolean)] : []);
  const body = [
    '> [!info] 이음에서 보낸 글\n> 여기서 고친 내용은 이음에 반영되지 않고, 다시 보내면 지워집니다.',
    ...part('최종 보고', job.final && held.length && vaultHeld(held), job.final && (auto ? '비서 결과를 그대로 모은 보고입니다. 내용은 아래 비서별 글에 있습니다.' : vaultText(job.final, 2))),
    ...(doc ? part('결과 문서', doc.from === 'none' ? '이음 파일 #' + doc.file_id + '에 있습니다(' + vaultNames[doc.role] + ' 정리).' : '정리: ' + vaultNames[doc.role] + ' · 이음 파일 #' + doc.file_id,
      doc.from === 'file' && '> [!note] 문서에서 뽑은 글\n> 표 모양이 깨질 수 있습니다. 원래 모양은 이음 파일에서 보세요.', doc.text && vaultText(doc.text, 2)) : []),
    ...(job.deliverables || []).filter((d) => d.fallback_text).flatMap((d) => part('파일 대신 낸 글 · ' + vaultLine(d.label), vaultText(d.fallback_text, 2))),
    ...roles.filter((k) => job.results[k]).flatMap((k) => part(vaultNames[k], held.includes(k) && vaultHeld([k]), vaultText(job.results[k], 2))),
    ...part('올릴 글', ...posts.map((p) => '### ' + vaultLine(p.name) + ' · ' + (p.done ? '올린 글' : '아직 올리지 않은 글') + '\n\n' + vaultBox(vaultKeys(p.text)))),
    ...part('이어진 글', vaultLinks(job, jobs).map((x) => '- ' + x.why + ': [[' + vaultName(x, room) + '|업무 ' + x.id + ']]').join('\n')),
    ...part('파일', files.map((f) => '- #' + f.file_id + ' ' + vaultLine(vaultKeys(f.name))).join('\n').replace(/^- \\?#/gm, '- \\#')),
    ...part('처음 맡긴 글', ask && '**요청 사항**\n\n' + vaultText(ask, 2), job.feedback && '**고쳐 달라고 한 내용**\n\n' + vaultText(job.feedback, 2), vaultText(job.source, 2)),
  ];
  return { path: '이음/업무/' + vaultName(job, room) + '.md', text: '---\n' + head.join('\n') + '\n---\n\n' + body.join('\n\n') + '\n' };
}

// ── 지식 노트 ──
// 주제 하나를 비서마다 영역을 나눠 조사하고, 비서마다 글 하나와 그 글들을 잇는 목차 글 하나로 옮긴다(옵시디언 지식 저장소).
// 아래 규칙이 요청 사항으로 붙은 업무가 지식 노트다. 규칙은 업무와 함께 피클과 담당 비서에게 간다.
// 예) vaultKnowledge(업무 12, { room: 'C' }) → { index: { path: '이음/지식/지역 축제 지원 제도/C-지식-0012 목차.md' }, notes: [{ role: 'duet', path: '…/C-지식-0012 듀엣 국비 지원 제도.md' }] }
const knowledgeMark = '지식 노트 규칙 (ieum_knowledge)';
function knowledgeDirective() {
  return [knowledgeMark,
    '- 피클: 주제를 겹치지 않는 조사 영역으로 나눠 비서마다 하나씩 맡깁니다(tasks에 영역 이름을 먼저 적습니다). 직접 조사하거나 대신 쓰지 않습니다.',
    '- 담당 비서: 맡은 영역만 조사해 글 하나를 씁니다. `### 요약`(5줄 이내) → `# 영역 이름` → `## 핵심 내용` → `## 근거와 출처` → `## 확인이 필요한 것` 순서입니다.',
    '- 사실마다 출처(주소와 발행일)를 답니다. 최신 자료를 먼저 쓰고, 직접 확인하지 못한 것은 ‘확인이 필요한 것’에 적습니다.',
    '- 다른 영역의 내용은 쓰지 않습니다. 글 하나만 읽어도 뜻이 통하게 주어와 기간·단위를 빼지 않습니다.',
    '- 마지막 줄에 `꼬리표: 낱말, 낱말`로 3~5개를 적습니다.',
    '- 피클의 최종 보고: 영역마다 한 줄 요약과 빠진 영역만 적습니다. 본문을 다시 쓰지 않습니다.'].join('\n');
}
const knowledgeJob = (job) => String(job?.brief?.request ?? '').startsWith(knowledgeMark);
const knowledgeTopic = (job) => String(job.title ?? '').replace(/^\s*지식 노트\s*[·:：-]\s*/, '').trim();
const knowledgeTag = /^\s*꼬리표\s*[:：]\s*(.+)$/, knowledgeTitle = /^\s*#\s+(\S.*)$/, knowledgeHead = /^\s*#{1,6}\s/, knowledgeSum = /^\s*#{1,6}\s*(?:핵심\s*)?요약\s*#*\s*$/;
// 비서 글 하나를 나눈다. title 영역 이름(첫 큰 제목) · summary 요약 · body 나머지 · tags 꼬리표
function knowledgeSplit(text) {
  let lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n'), tags = [], title = '', summary = '';
  const last = lines.findLastIndex((l) => knowledgeTag.test(l));
  if (last >= 0) {
    tags = [...new Set(knowledgeTag.exec(lines[last])[1].split(/[,，、]/).map((t) => vaultKeys(t).normalize('NFC').replace(/^[\s#]+/, '').trim().replace(/\s+/g, '-').replace(/[^\p{L}\p{N}_-]/gu, '')).filter(Boolean))].slice(0, 5);
    lines.splice(last, 1);
  }
  const at = lines.findIndex((l) => knowledgeSum.test(l));
  if (at >= 0) {
    const stop = lines.findIndex((l, i) => i > at && knowledgeHead.test(l)), end = stop < 0 ? lines.length : stop;
    summary = lines.slice(at + 1, end).join('\n').trim();
    lines.splice(at, end - at);
  }
  const head = lines.findIndex((l) => knowledgeTitle.test(l));
  if (head >= 0) {
    title = vaultHeading(knowledgeTitle.exec(lines[head])[1]).trim();
    lines.splice(head, 1);
  }
  return { title, summary, body: lines.join('\n').trim(), tags };
}
function vaultKnowledge(job, { room, origin }) {
  const said = (s) => JSON.stringify(vaultKeys(s).replace(/\s+/g, ' ').replaceAll('<%', '< %').replace(/\[(?=\[)/g, '[ ').trim()).replace(/[\u007f-\u009f\u2028\u2029]/g, ' ');
  const topic = knowledgeTopic(job), folder = '이음/지식/' + (vaultClean(topic) || '제목 없음') + '/', stem = room + '-지식-' + String(job.id).padStart(4, '0') + ' ';
  const info = '> [!info] 이음에서 보낸 글\n> 여기서 고친 내용은 이음에 반영되지 않고, 다시 보내면 지워집니다.';
  const tail = ['등록일: ' + vaultDay(job.created_at), '이음에서열기: ' + said(origin + '/room#job-' + job.id), '규약: 0'], held = job.held || [];
  const one = (s) => vaultLine([...vaultKeys(s).replace(/\s+/g, ' ').trim()].slice(0, 120).join(''));
  const notes = Object.keys(job.results || {}).filter((k) => job.results[k]).map((k) => {
    const part = knowledgeSplit(job.results[k]), given = String(job.brief?.assignments?.find((a) => a.role === k)?.task ?? '').split('\n')[0];
    const area = [...(part.title || given.trim() || '조사')].slice(0, 60).join(''), name = stem + vaultNames[k] + ' ' + (vaultClean(area) || '조사');
    const head = ['번호: ' + job.id, '종류: 지식 노트', '협업실: ' + said(room), '주제: ' + said(topic), '영역: ' + said(area), '비서: ' + said(vaultNames[k]),
      'tags: [' + ['지식노트', ...part.tags.filter((t) => t !== '지식노트')].map(said).join(', ') + ']', ...tail];
    const body = [info, held.includes(k) && vaultHeld([k]), '# ' + vaultLine(area), part.summary && '## 요약\n\n' + vaultText(part.summary, 2), part.body && vaultText(part.body, 1),
      '## 이어진 글\n\n- 목차: [[' + stem + '목차|' + (vaultClean(topic) || '목차') + ']]'].filter(Boolean);
    return { role: k, area: vaultClean(area) || '조사', name, path: folder + name + '.md', line: one((part.summary || part.body).split('\n').find((l) => l.trim()) || ''), text: '---\n' + head.join('\n') + '\n---\n\n' + body.join('\n\n') + '\n' };
  });
  const auto = job.via?.final === '이음 자동 취합';
  const head = ['번호: ' + job.id, '종류: 지식 노트 목차', '협업실: ' + said(room), '주제: ' + said(topic), '상태: ' + vaultState(job), '담당: [' + notes.map((n) => said(vaultNames[n.role])).join(', ') + ']', 'tags: ["지식노트"]', ...tail];
  const body = [info, '# ' + vaultLine(topic || '지식 노트'),
    '## 영역별 글\n\n' + (notes.map((n) => '- [[' + n.name + '|' + vaultNames[n.role] + ' · ' + n.area + ']]' + (n.line ? ' — ' + n.line : '')).join('\n') || '아직 낸 글이 없습니다.'),
    job.final && !auto && '## 피클의 정리\n\n' + vaultText(job.final, 2), job.source && '## 처음 맡긴 글\n\n' + vaultText(job.source, 2)].filter(Boolean);
  return { index: { path: folder + stem + '목차.md', text: '---\n' + head.join('\n') + '\n---\n\n' + body.join('\n\n') + '\n' }, notes };
}
