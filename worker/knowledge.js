// 지식 창고: 결과물 선반에서 넘긴 업무의 최종 보고·끝난 의논의 결론과 내가 고른 옵시디언 글을 쌓아 두고, 새 업무에 가까운 글을 붙여 준다.
// 끝난 업무와 끝난 의논은 저절로 들어오지 않는다. 관리자가 넘긴 것만 들어오고(keep), 넘기지 않고 지운 것(drop)은 off=2인 빈 줄로 자리만 남긴다.
// source: 'job' 업무(ref 업무 번호) · 'debate' 의논(ref 의논 번호) · 'vault' 옵시디언에서 읽어 온 글(ref 글 경로). 표는 0055 그대로 쓴다.
// 지식 노트만은 쌓으려고 쓴 글이라 다 쓰면 저절로 들어온다(knowledgeSync). 지우면 다시 들어오지 않는다.
// 찾기는 낱말이 겹치는 정도로 한다(무료). 뜻으로 찾는 방식은 비용이 들 수 있어 쓰지 않는다.
// 예) 새 업무 '가을 축제 홍보 문구' → 지난 업무 '봄 축제 홍보 문구'의 '홍보 문구' 대목을 붙임
const knowledgeMax = { notes: 50, text: 60000, path: 300, vault: 2000, query: 200, attach: 3, find: 5, part: 1200, show: 600 };
const knowledgeNone = { count: 0, used: 0, points: 0 };
const knowledgeNote = '이음 지식 창고에서 이 업무와 가까운 글을 골랐습니다. 먼저 읽고 이미 아는 내용은 다시 조사하지 마세요. 쓴 내용은 결과에 “이음 지식 #번호”로 밝히고, 날짜가 지난 내용은 새 자료로 다시 확인하세요.';
const knowledgeMore = '전체 읽기: ieum_read {"scope":"knowledge","action":"get","id":<번호>} · 더 찾기: ieum_read {"scope":"knowledge","action":"search","query":"낱말"}';
// 점수: 쓰는 글 1건에 10점, 새 업무에 붙인 1번에 2점.
const knowledgeSummary = (db, owner) => contentSafe(async () => {
  const r = await first(db, `SELECT (SELECT COUNT(*) FROM ieum_knowledge WHERE owner=? AND off=0) AS count,
    (SELECT COUNT(*) FROM ieum_knowledge_use WHERE owner=? AND note_id>0) AS used`, owner, owner);
  return { count: r.count, used: r.used, points: r.count * 10 + r.used * 2 };
}, knowledgeNone);
// 지식 노트: 요청 사항이 이 말로 시작하는 업무(shared/vault-note.js knowledgeMark). 쌓으려고 쓴 글이라 다 쓰면 넘기지 않아도 들어온다.
const knowledgeStudy = '지식 노트 규칙 (ieum_knowledge)';
const knowledgeStudySql = (j) => `substr(coalesce(${j}.directive,''),1,${knowledgeStudy.length})='${knowledgeStudy}'`;
// 지식 창고에 담을 글. 보통 업무는 최종 보고, 지식 노트는 메인의 정리 뒤에 비서마다 쓴 글을 붙인다(조사한 내용은 거기 있다).
// 예) 지식 노트 #12 → '국비·지방비 두 영역을 정리했습니다.\n\n## 듀엣의 글\n\n### 요약 …'
const knowledgeBodySql = (j) => `substr(${j}.final||CASE WHEN ${knowledgeStudySql(j)} THEN ${workers.map((r) =>
  `CASE WHEN ${j}.${r} IS NOT NULL AND length(trim(${j}.${r}))>0 THEN char(10)||char(10)||'## ${roleNames[r]}의 글'||char(10)||char(10)||${j}.${r} ELSE '' END`).join('||')} ELSE '' END,1,${knowledgeMax.text})`;
const knowledgeDoneSql = (j) => `${j}.final IS NOT NULL AND ${j}.test_until IS NULL AND length(trim(${j}.final))>0`;
// 다 쓴 지식 노트를 넣고, 넘긴 업무의 보고가 고쳐졌으면 글도 고친다. 지운 글(off=2)은 건드리지 않고 다시 넣지도 않는다.
async function knowledgeSync(db, owner) {
  await run(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,at)
    SELECT j.owner,'job',CAST(j.id AS TEXT),j.title,${knowledgeBodySql('j')},j.created_at FROM ieum_job j
    WHERE j.owner=? AND ${knowledgeDoneSql('j')} AND ${knowledgeStudySql('j')} ON CONFLICT(owner,source,ref) DO NOTHING`, owner);
  await run(db, `UPDATE ieum_knowledge SET body=(SELECT ${knowledgeBodySql('j')} FROM ieum_job j WHERE j.owner=ieum_knowledge.owner AND j.id=CAST(ieum_knowledge.ref AS INTEGER))
    WHERE owner=? AND source='job' AND off<2 AND EXISTS (SELECT 1 FROM ieum_job j WHERE j.owner=ieum_knowledge.owner AND j.id=CAST(ieum_knowledge.ref AS INTEGER)
      AND ${knowledgeDoneSql('j')} AND ${knowledgeBodySql('j')}<>ieum_knowledge.body)`, owner);
}
// 업무 번호 하나. 예) knowledgeJobId(12) → 12
const knowledgeJobId = (id) => (ensure(Number.isSafeInteger(id) && id > 0, 400, '업무 번호를 넣으세요.'), id);
// 한꺼번에 다루는 번호 묶음(1~50개). 예) knowledgeMany([3, 7], '넘길 업무를') → [3, 7]
function knowledgeMany(list, what) {
  ensure(Array.isArray(list) && list.length > 0 && list.length <= 50 && list.every((x) => Number.isSafeInteger(x) && x > 0), 400, what + ' 1건에서 50건까지 번호로 고르세요.');
  return list;
}
// 넘기기: 고른 업무의 최종 보고를 지식 창고에 넣는다. 지운 것(off=2)은 되돌리기 전에는 넣지 않는다.
async function knowledgeKeep(db, owner, jobs) {
  knowledgeMany(jobs, '넘길 업무를');
  const rows = await all(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,at)
    SELECT j.owner,'job',CAST(j.id AS TEXT),j.title,${knowledgeBodySql('j')},j.created_at FROM ieum_job j
    WHERE j.owner=? AND j.id IN (SELECT value FROM json_each(?)) AND ${knowledgeDoneSql('j')}
    ON CONFLICT(owner,source,ref) DO UPDATE SET title=excluded.title,body=excluded.body WHERE ieum_knowledge.off<2 RETURNING id`, owner, JSON.stringify(jobs));
  return rows.length;
}
// 선반에서 넘기거나 지우면 내가 본 것이므로 완료 확정도 함께 한다. 같은 일을 업무함에서 한 번 더 누르지 않게.
// 고쳐 달라고 해서 새 업무로 이어진 보고와, 게재에서 승인·예약을 기다리는 글은 닫지 않는다. 예) knowledgeClose(db, 'me', [7, 9]) → [7]
async function knowledgeClose(db, owner, jobs, via = 'owner') {
  const now = stamp(), busy = Object.keys(await contentPosting(db, owner)).map(Number);
  const ids = (await all(db, `UPDATE ieum_job SET closed_at=? WHERE owner=? AND final IS NOT NULL AND closed_at IS NULL AND id IN (SELECT value FROM json_each(?)) AND id NOT IN (SELECT value FROM json_each(?))
    AND NOT EXISTS (SELECT 1 FROM ieum_job c WHERE c.owner=ieum_job.owner AND c.parent_id=ieum_job.id) RETURNING id`, now, owner, JSON.stringify(jobs), JSON.stringify(busy))).map((r) => r.id);
  // 진행 기록은 한 번에 적는다(업무마다 따로 물으면 무료 저장소의 조회 한도를 넘는다). 못 적어도 완료 확정은 그대로다
  if (ids.length) await run(db, "INSERT OR IGNORE INTO ieum_progress(owner,scope,item_id,role,stage,at,via) SELECT ?,'job',value,'owner','closed',?,? FROM json_each(?)", owner, now, via, JSON.stringify(ids)).catch(() => {});
  return ids;
}
// 다음 일의 바탕이 될 글 하나: 업무의 최종 보고(job) · 의논의 결론(room) · 지식 창고의 글(note). 번호만 받고 글은 여기서 꺼낸다.
// 예) knowledgeBase(db, 'me', { job: 7 }) → { from: '업무 #7', title: '지원 조사', body: '…' }
async function knowledgeBase(db, owner, from) {
  const keys = from && typeof from === 'object' && !Array.isArray(from) ? Object.keys(from) : [], n = from?.[keys[0]];
  ensure(keys.length === 1 && ['job', 'room', 'note'].includes(keys[0]) && Number.isSafeInteger(n) && n > 0, 400, '이어 갈 글(from)은 업무(job)·의논(room)·지식 창고 글(note) 가운데 하나를 번호로 고르세요.');
  if (keys[0] === 'room') {
    const d = await first(db, "SELECT body FROM ieum_debate WHERE owner=? AND status='final' AND id=?", owner, n);
    ensure(d, 404, '끝난 의논을 찾을 수 없습니다.');
    const { room } = JSON.parse(d.body);
    return { from: '의논 #' + n, title: room.title, body: knowledgeTalkBody(room) };
  }
  const r = keys[0] === 'job' ? await first(db, 'SELECT title,final AS body FROM ieum_job WHERE owner=? AND id=? AND final IS NOT NULL', owner, n)
    : await first(db, 'SELECT title,body FROM ieum_knowledge WHERE owner=? AND id=? AND off<2', owner, n);
  ensure(r, 404, keys[0] === 'job' ? '끝난 업무를 찾을 수 없습니다.' : '글을 찾을 수 없습니다.');
  return { from: keys[0] === 'job' ? '업무 #' + n : '지식 창고 #' + n, title: r.title, body: r.body };
}
// 끝난 의논의 결론을 글 하나로. 추천안이 먼저 오고, 칸 이름은 의논 방식에 맞춘 것을 쓴다(shared/debate.js).
// 예) { mode: 'free', report: { recommendation: '토요일 2시', summary: '두 안을 견줌' } } → '## 추천안과 다음 조치\n\n토요일 2시\n\n## 토론 요약\n\n두 안을 견줌'
function knowledgeTalkBody(room) {
  const { labels } = debateRules.conclusion(room);
  return ['recommendation', 'summary', 'agreement', 'dissent', 'pending'].filter((k) => String(room.report?.[k] ?? '').trim())
    .map((k) => '## ' + labels[k] + '\n\n' + String(room.report[k]).trim()).join('\n\n').slice(0, knowledgeMax.text);
}
const knowledgeTalkSql = `SELECT id,body,updated FROM ieum_debate WHERE owner=? AND status='final' AND id IN (SELECT value FROM json_each(?))`;
// 의논 넘기기: 피클의 최종 보고가 저장된(끝난) 의논만 넣는다. 지운 것(off=2)은 되돌리기 전에는 넣지 않는다.
async function knowledgeKeepTalks(db, owner, rooms) {
  knowledgeMany(rooms, '넘길 의논을');
  const made = (await all(db, knowledgeTalkSql, owner, JSON.stringify(rooms))).map((r) => ({ r, room: JSON.parse(r.body).room }))
    .map(({ r, room }) => ({ r, room, body: knowledgeTalkBody(room) })).filter((x) => x.body);
  if (!made.length) return 0;
  const done = await db.batch(made.map(({ r, room, body }) => q(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,at) VALUES(?,'debate',?,?,?,?)
    ON CONFLICT(owner,source,ref) DO UPDATE SET title=excluded.title,body=excluded.body WHERE ieum_knowledge.off<2 RETURNING id`, owner, String(r.id), String(room.title).slice(0, 160), body, r.updated)));
  return done.filter((x) => x.results?.length).length;
}
// 넘기지 않고 지우기: 본문 없는 줄(off=2)로 자리만 남겨, 결과물 선반과 지식 창고 어디에도 나오지 않게 한다.
async function knowledgeDrop(db, owner, job) {
  knowledgeJobId(job);
  ensure(await first(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,off,at)
    SELECT owner,'job',CAST(id AS TEXT),title,'',2,created_at FROM ieum_job WHERE owner=? AND id=? AND final IS NOT NULL
    ON CONFLICT(owner,source,ref) DO UPDATE SET body='',off=2 RETURNING id`, owner, job), 404, '끝난 업무를 찾을 수 없습니다.');
}
// 의논도 같은 방식으로 지운다. 끝난 의논만 센다. 예) knowledgeDropTalks(db, 'me', [3, 9]) → 1 (9번은 아직 의논 중)
async function knowledgeDropTalks(db, owner, rooms) {
  knowledgeMany(rooms, '지울 의논을');
  const rows = await all(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,off,at)
    SELECT owner,'debate',CAST(id AS TEXT),substr(coalesce(json_extract(body,'$.room.title'),''),1,160),'',2,updated FROM ieum_debate
    WHERE owner=? AND status='final' AND id IN (SELECT value FROM json_each(?))
    ON CONFLICT(owner,source,ref) DO UPDATE SET body='',off=2 RETURNING id`, owner, JSON.stringify(rooms));
  return rows.length;
}
// 결과물 선반 표시: 넘긴 것(kept)과 지운 것(gone)의 번호만. 화면이 자주 읽는 state에 싣는다(본문·점수는 싣지 않는다).
// 예) 업무 7을 넘기고 의논 3을 지움 → { kept: ['job-7'], gone: ['room-3'] }
const knowledgeShelf = (db, owner) => contentSafe(async () => {
  const rows = await all(db, `SELECT source,ref,off FROM ieum_knowledge WHERE owner=? AND source IN ('job','debate') ORDER BY id`, owner);
  const key = (r) => (r.source === 'job' ? 'job-' : 'room-') + r.ref;
  return { kept: rows.filter((r) => r.off < 2).map(key), gone: rows.filter((r) => r.off === 2).map(key) };
}, { kept: [], gone: [] });
const knowledgeHangul = (w) => /^[가-힣]+$/.test(w);
const knowledgeStop = new Set(['그리고', '하지만', '그래서', '대한', '대해', '위한', '위해', '관련', '정리', '조사', '작성', '업무', '콘텐츠', '게시', '만들기', '확인', '내용', '이번', '오늘', '내일',
  '가지', '어디서', '하나요', '무엇', '어떻게', '있는', '있습니다', '합니다', '입니다', '해줘', '해주세요', 'the', 'and', 'for', 'with', 'from', 'that', 'this']);
const knowledgeTail = /(으로부터|에서는|에게서|으로써|으로서|이라는|에서|에게|으로|부터|까지|처럼|보다|이나|이란|라는|하고|이며|은|는|이|가|을|를|에|의|로|와|과|도|만)$/;
// 낱말: 글자·숫자 덩어리. 한글은 끝의 조사를 떼어 '축제를'과 '축제'를 같은 말로 본다. 숫자만 있거나 흔한 말은 뺀다.
function knowledgeWords(text, max = 12) {
  const out = [];
  for (const raw of String(text).normalize('NFC').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []) {
    const cut = knowledgeHangul(raw) && raw.length >= 3 ? raw.replace(knowledgeTail, '') : raw, w = cut.length >= 2 ? cut : raw;
    if (w.length < 2 || /^\d+$/.test(w) || knowledgeStop.has(w) || knowledgeStop.has(raw) || out.includes(w)) continue;
    out.push(w);
    if (out.length === max) break;
  }
  return out;
}
// 대목: 머리말(#)마다 나눈다. 머리말이 없거나 너무 긴 대목은 문단을 모아 1,200자쯤으로 나눈다.
function knowledgeParts(body) {
  const parts = [];
  let cur = { head: '', lines: [] };
  const close = () => {
    const text = cur.lines.join('\n').trim();
    if (!cur.head && !text) return;
    if (text.length <= knowledgeMax.part * 1.25) return void parts.push({ head: cur.head, text });
    let piece = '';
    for (const para of text.split(/\n{2,}/).flatMap((p) => p.match(new RegExp('[\\s\\S]{1,' + knowledgeMax.part + '}', 'g')) || [])) {
      if (piece && piece.length + para.length > knowledgeMax.part) { parts.push({ head: cur.head, text: piece }); piece = ''; }
      piece += (piece ? '\n\n' : '') + para;
    }
    if (piece) parts.push({ head: cur.head, text: piece });
  };
  for (const line of String(body).split('\n')) {
    const m = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) { close(); cur = { head: m[1], lines: [] }; } else cur.lines.push(line);
  }
  close();
  return parts.length ? parts : [{ head: '', text: '' }];
}
// 낱말 하나가 글에 얼마나 들어 있나: 그대로 있으면 1. 긴 한글 낱말은 두 글자씩 겹친 만큼 절반까지('홍보문구' ↔ '홍보 문구').
function knowledgeHit(text, w) {
  if (text.includes(w)) return 1;
  if (!knowledgeHangul(w) || w.length < 4) return 0;
  let n = 0;
  for (let i = 0; i < w.length - 1; i++) if (text.includes(w.slice(i, i + 2))) n++;
  return (0.5 * n) / (w.length - 1);
}
// 가까운 글 찾기. 후보는 낱말(긴 한글은 앞 두 글자)이 들어 있는 글 60건까지, 순서는 대목마다 드문 낱말이 겹칠수록 앞.
// strict: 새 업무에 붙일 때. 낱말이 둘 이상이면 둘 이상 그대로 겹쳐야 한다(우연히 한 낱말만 같은 글을 붙이지 않음).
async function knowledgeFind(db, owner, query, { limit, min, strict = false }) {
  const words = knowledgeWords(query);
  if (!words.length) return [];
  const terms = [...new Set(words.map((w) => (knowledgeHangul(w) && w.length >= 3 ? w.slice(0, 2) : w)))].slice(0, 10);
  const notes = await all(db, `SELECT id,source,ref,title,body,at FROM ieum_knowledge WHERE owner=? AND off=0
    AND (${terms.map(() => '(title LIKE ? OR body LIKE ?)').join(' OR ')}) ORDER BY at DESC,id DESC LIMIT 60`,
    owner, ...terms.flatMap((w) => ['%' + w + '%', '%' + w + '%']));
  const cells = notes.flatMap((note) => {
    const title = note.title.toLowerCase();
    return knowledgeParts(note.body).map((p, part) => ({ note, part, head: p.head, show: p.text, title, text: (p.head + '\n' + p.text).toLowerCase() }));
  });
  if (!cells.length) return [];
  const weight = Object.fromEntries(words.map((w) => [w, 1 + Math.log(cells.length / Math.max(1, cells.filter((c) => c.text.includes(w)).length))]));
  const total = words.reduce((n, w) => n + weight[w], 0);
  const best = new Map();
  for (const c of cells) {
    const body = words.reduce((n, w) => n + weight[w] * knowledgeHit(c.text, w), 0) / total;
    const head = words.reduce((n, w) => n + weight[w] * knowledgeHit(c.title, w), 0) / total;
    const whole = words.filter((w) => c.text.includes(w) || c.title.includes(w)).length;
    const score = Math.min(1, body + 0.3 * head);
    if (!body || score < min || (strict && words.length > 1 && whole < 2)) continue;
    const seen = best.get(c.note.id);
    if (!seen || score > seen.score) best.set(c.note.id, { ...c, score });
  }
  return [...best.values()].sort((a, b) => b.score - a.score || b.note.at - a.note.at || b.note.id - a.note.id).slice(0, limit);
}
const knowledgeFrom = (n) => (n.source === 'job' ? '업무 #' + n.ref : n.source === 'debate' ? '의논 #' + n.ref : '옵시디언 · ' + n.ref);
const knowledgeCut = (text) => (text.length > knowledgeMax.show ? text.slice(0, knowledgeMax.show) + '…' : text);
const knowledgeView = (x) => ({ id: x.note.id, title: x.note.title, from: knowledgeFrom(x.note), part: x.head, text: knowledgeCut(x.show) });
// 비서가 업무를 열 때: 그 업무에 붙인 글. 처음 열 때 한 번 찾아 적어 두므로 비서가 모두 같은 글을 본다.
// 표(0055)를 아직 만들지 않은 협업실에서는 아무것도 붙이지 않는다.
const knowledgeForJob = (db, owner, job) => contentSafe(async () => {
  // 끝난 업무에는 붙이지 않는다(비서에게 보이는 업무에는 최종 보고가 빠져 있을 수 있어 표에서 확인한다).
  if (!(await first(db, 'SELECT 1 AS y FROM ieum_job WHERE owner=? AND id=? AND final IS NULL', owner, job.id))) return null;
  const post = /^콘텐츠(?: 초안)? · /, again = / · 다시 확인$/.test(job.title); // 콘텐츠에 앞 콘텐츠의 보고서를 붙이지 않는다. 다시 확인하는 답에는 옛 답을 붙이지 않는다
  let rows = again ? [{ note_id: 0 }] : await all(db, 'SELECT note_id,part FROM ieum_knowledge_use WHERE owner=? AND job_id=? ORDER BY rowid', owner, job.id);
  if (!rows.length) {
    await knowledgeSync(db, owner);
    const found = (await knowledgeFind(db, owner, job.title + '\n' + String(job.source || '').slice(0, 600), { limit: knowledgeMax.attach + (post.test(job.title) ? 12 : 1), min: 0.4, strict: true }))
      .filter((x) => !(x.note.source === 'job' && (x.note.ref === String(job.id) || post.test(job.title) && post.test(x.note.title)))).slice(0, knowledgeMax.attach);
    rows = found.length ? found.map((x) => ({ note_id: x.note.id, part: x.part })) : [{ note_id: 0, part: 0 }];
    await db.batch(rows.map((r) => q(db, 'INSERT OR IGNORE INTO ieum_knowledge_use(owner,job_id,note_id,part,at) VALUES(?,?,?,?,?)', owner, job.id, r.note_id, r.part, stamp())));
  }
  const used = rows.filter((r) => r.note_id > 0);
  if (!used.length) return null;
  const notes = await all(db, 'SELECT id,source,ref,title,body FROM ieum_knowledge WHERE owner=? AND off=0 AND id IN (SELECT value FROM json_each(?))', owner, JSON.stringify(used.map((r) => r.note_id)));
  const items = used.flatMap((r) => {
    const note = notes.find((n) => n.id === r.note_id);
    if (!note) return [];
    const parts = knowledgeParts(note.body), p = parts[Math.min(r.part, parts.length - 1)];
    return [knowledgeView({ note, head: p.head, show: p.text })];
  });
  return items.length ? { note: knowledgeNote, items, more: knowledgeMore } : null;
}, null);
const knowledgeKeys = (data, ...keys) => ensure(Object.keys(data).every((k) => k === 'action' || keys.includes(k)), 400, '이 요청에는 ' + ['action', ...keys].join(', ') + '만 넣으세요.');
const knowledgeId = (id) => ensure(Number.isSafeInteger(id) && id > 0, 400, '글 번호(id)를 넣으세요.');
function knowledgeQuery(query) {
  ensure(typeof query === 'string' && query.trim() && [...query].length <= knowledgeMax.query, 400, '찾을 말(query)을 ' + knowledgeMax.query + '자까지 넣으세요.');
  return query;
}
async function knowledgeSearch(db, owner, query) {
  knowledgeQuery(query);
  await knowledgeSync(db, owner);
  return { results: (await knowledgeFind(db, owner, knowledgeQuery(query), { limit: knowledgeMax.find, min: 0.2 })).map((x) => ({ ...knowledgeView(x), score: Math.round(x.score * 100) / 100 })) };
}
async function knowledgeGet(db, owner, id, offset = 0, limit = null) {
  knowledgeId(id);
  const n = await first(db, 'SELECT id,source,ref,title,body,off,at FROM ieum_knowledge WHERE owner=? AND id=? AND off<2', owner, id);
  ensure(n, 404, '글을 찾을 수 없습니다.');
  const end = limit === null ? n.body.length : offset + limit;
  return { id: n.id, title: n.title, from: knowledgeFrom(n), source: n.source, off: !!n.off, at: n.at, text: n.body.slice(offset, end), ...(end < n.body.length ? { more: true, next_offset: end } : {}) };
}
// 비서의 조회 도구(ieum_read, scope=knowledge): 찾기·읽기·최근 목록. 쓰지 않기로 한 글은 주지 않는다.
async function knowledgeRead(db, user, a) {
  const { owner } = user;
  if (a.action === 'search') {
    knowledgeKeys(a, 'query');
    return { ...(await knowledgeSearch(db, owner, a.query)), hint: knowledgeMore };
  }
  if (a.action === 'get') {
    knowledgeKeys(a, 'id', 'offset', 'limit');
    const got = await knowledgeGet(db, owner, a.id, a.offset ?? 0, a.limit ?? 20000);
    ensure(!got.off, 404, '글을 찾을 수 없습니다.');
    const { off, source, ...view } = got;
    return view;
  }
  ensure(a.action === 'list', 400, '지식 창고는 search(query), get(id), list로 봅니다.');
  knowledgeKeys(a);
  await knowledgeSync(db, owner);
  const notes = await all(db, 'SELECT id,source,ref,title,at FROM ieum_knowledge WHERE owner=? AND off=0 ORDER BY at DESC,id DESC LIMIT 30', owner);
  return { notes: notes.map((n) => ({ id: n.id, title: n.title, from: knowledgeFrom(n), at: n.at })), hint: knowledgeMore };
}
// 옵시디언 글 하나: 경로는 고른 폴더 안의 자리(예: '포항/이차전지 현황.md'). 맨 위 속성 묶음(---)은 빼고, 제목은 첫 머리말이나 글 이름.
function knowledgeVaultNote(n) {
  ensure(n && typeof n === 'object' && !Array.isArray(n) && Object.keys(n).every((k) => ['path', 'text'].includes(k)) && typeof n.path === 'string' && typeof n.text === 'string', 400, '글마다 경로(path)와 본문(text)을 넣으세요.');
  const path = n.path.normalize('NFC').trim();
  ensure(path && [...path].length <= knowledgeMax.path && !/[\\\p{C}]/u.test(path) && !path.startsWith('/') && !path.split('/').some((s) => !s.trim() || s === '.' || s === '..') && /\.(md|markdown|txt)$/i.test(path),
    400, '글 경로는 폴더 안의 .md·.txt 글이어야 합니다: ' + path.slice(0, 60));
  ensure(n.text.length <= knowledgeMax.text, 400, '글 하나는 ' + knowledgeMax.text.toLocaleString('ko-KR') + '자까지입니다: ' + path.slice(0, 60));
  const body = n.text.replace(/\r\n?/g, '\n').replace(/^\uFEFF?---\n[\s\S]*?\n---\n?/, '').trim();
  const head = /^#{1,6}\s+(.+?)\s*#*\s*$/m.exec(body.split('\n').slice(0, 20).join('\n'))?.[1];
  const name = path.split('/').pop().replace(/\.[^.]+$/, '');
  return { path, body, title: [...(head || name)].slice(0, 160).join('') };
}
async function knowledgeImport(db, owner, data) {
  knowledgeKeys(data, 'consent', 'notes');
  ensure(data.consent === true, 400, '고른 글을 연결된 AI 비서들이 읽는 데 동의(consent)해야 읽어 옵니다.');
  ensure(Array.isArray(data.notes) && data.notes.length > 0 && data.notes.length <= knowledgeMax.notes, 400, '글(notes)을 한 번에 1~' + knowledgeMax.notes + '개 보내세요.');
  const notes = data.notes.map(knowledgeVaultNote);
  ensure(new Set(notes.map((n) => n.path)).size === notes.length, 400, '같은 글이 두 번 들어 있습니다.');
  const keep = notes.filter((n) => n.body);
  const had = new Set((await all(db, "SELECT ref FROM ieum_knowledge WHERE owner=? AND source='vault' AND ref IN (SELECT value FROM json_each(?))", owner, JSON.stringify(keep.map((n) => n.path)))).map((r) => r.ref));
  const added = keep.filter((n) => !had.has(n.path)).length;
  const { n: now } = await first(db, "SELECT COUNT(*) AS n FROM ieum_knowledge WHERE owner=? AND source='vault'", owner);
  ensure(now + added <= knowledgeMax.vault, 400, '옵시디언 글은 ' + knowledgeMax.vault.toLocaleString('ko-KR') + '건까지 쌓습니다. 쓰지 않는 글을 지운 뒤 다시 읽어 오세요.');
  if (keep.length) await db.batch(keep.map((n) => q(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,at) VALUES(?,'vault',?,?,?,?)
    ON CONFLICT(owner,source,ref) DO UPDATE SET title=excluded.title,body=excluded.body,at=excluded.at`, owner, n.path, n.title, n.body, stamp())));
  return { added, updated: keep.length - added, skipped: notes.length - keep.length, summary: await knowledgeSummary(db, owner) };
}
// POST /api/knowledge (소유자만): summary 점수 · list 목록 · search 찾기 · get 읽기 · import 옵시디언 글 읽어 오기 · set 쓰기/쓰지 않기
// keep 넘기기(jobs·rooms) · drop 넘기지 않고 지우기(job·room·jobs·rooms) · restore 되돌리기(job·room) · remove 지식 창고에서 지우기
async function knowledgeAction(env, owner, data) {
  const db = env.DB;
  ensure(data && typeof data === 'object' && !Array.isArray(data) && typeof data.action === 'string', 400, '할 일(action)을 넣으세요.');
  if (data.action === 'summary') {
    knowledgeKeys(data);
    // 넘긴 업무의 보고가 고쳐졌으면 맞춘다. 표가 아직 없으면 그냥 0점
    await contentSafe(() => knowledgeSync(db, owner), null);
    return { summary: await knowledgeSummary(db, owner) };
  }
  if (data.action === 'list') {
    knowledgeKeys(data);
    return contentSafe(async () => {
      await knowledgeSync(db, owner);
      const notes = await all(db, `SELECT k.id,k.source,k.ref,k.title,k.off,k.at,length(k.body) AS size,
        (SELECT COUNT(*) FROM ieum_knowledge_use u WHERE u.owner=k.owner AND u.note_id=k.id) AS used
        FROM ieum_knowledge k WHERE k.owner=? AND k.off<2 ORDER BY k.at DESC,k.id DESC LIMIT 300`, owner);
      // 지운 결과물: 되돌릴 수 있게 업무 번호와 제목만 준다
      const gone = await all(db, `SELECT source,CAST(ref AS INTEGER) AS n,title,at FROM ieum_knowledge WHERE owner=? AND source IN ('job','debate') AND off=2 ORDER BY at DESC,id DESC LIMIT 300`, owner);
      // 업무는 { job }, 의논은 { room }으로 가른다. 예) { job: 7, title: '안내문', at } · { room: 3, title: '봄 행사 날짜', at }
      return { summary: await knowledgeSummary(db, owner), notes: notes.map((n) => ({ ...n, off: !!n.off, from: knowledgeFrom(n) })),
        gone: gone.map(({ source, n, title, at }) => ({ [source === 'job' ? 'job' : 'room']: n, title, at })) };
    }, { summary: knowledgeNone, notes: [], gone: [] });
  }
  if (data.action === 'search') {
    knowledgeKeys(data, 'query');
    return knowledgeSearch(db, owner, data.query);
  }
  if (data.action === 'get') {
    knowledgeKeys(data, 'id');
    return knowledgeGet(db, owner, data.id);
  }
  if (data.action === 'import') return knowledgeImport(db, owner, data);
  if (data.action === 'set') {
    if ('ids' in data) {
      // 여러 글을 한꺼번에 쓰지 않게(또는 다시 쓰게) 한다. 지우지 않는다. 예) { action: 'set', ids: [3, 4], off: true }
      knowledgeKeys(data, 'ids', 'off');
      ensure(typeof data.off === 'boolean', 400, '쓸지 말지(off)를 true나 false로 넣으세요.');
      const rows = await all(db, 'UPDATE ieum_knowledge SET off=? WHERE owner=? AND off<2 AND id IN (SELECT value FROM json_each(?)) RETURNING id', data.off ? 1 : 0, owner, JSON.stringify(knowledgeMany(data.ids, '바꿀 글을')));
      return { changed: rows.length, summary: await knowledgeSummary(db, owner) };
    }
    knowledgeKeys(data, 'id', 'off');
    knowledgeId(data.id);
    ensure(typeof data.off === 'boolean', 400, '쓰지 않으려면 off에 true, 다시 쓰려면 false를 넣으세요.');
    ensure(await first(db, 'UPDATE ieum_knowledge SET off=? WHERE owner=? AND id=? AND off<2 RETURNING id', data.off ? 1 : 0, owner, data.id), 404, '글을 찾을 수 없습니다.');
    return { summary: await knowledgeSummary(db, owner) };
  }
  if (data.action === 'keep') {
    // 업무(jobs)와 끝난 의논(rooms)을 함께 넘길 수 있다. 예) { action: 'keep', jobs: [7], rooms: [3] } → { kept: 2 }
    knowledgeKeys(data, 'jobs', 'rooms');
    ensure('jobs' in data || 'rooms' in data, 400, '넘길 업무(jobs)나 의논(rooms)을 번호로 고르세요.');
    const kept = ('jobs' in data ? await knowledgeKeep(db, owner, data.jobs) : 0) + ('rooms' in data ? await knowledgeKeepTalks(db, owner, data.rooms) : 0);
    return { kept, ...(data.jobs ? { closed: await knowledgeClose(db, owner, data.jobs) } : {}), summary: await knowledgeSummary(db, owner) };
  }
  if (data.action === 'drop' && ('jobs' in data || 'rooms' in data)) {
    // 정리: 여러 건을 한꺼번에 지운다. 끝난 업무와 끝난 의논만 센다.
    knowledgeKeys(data, 'jobs', 'rooms');
    const jobs = 'jobs' in data ? knowledgeMany(data.jobs, '지울 업무를') : [];
    if ('rooms' in data) knowledgeMany(data.rooms, '지울 의논을');
    const rows = jobs.length ? await all(db, `INSERT INTO ieum_knowledge(owner,source,ref,title,body,off,at)
      SELECT owner,'job',CAST(id AS TEXT),title,'',2,created_at FROM ieum_job WHERE owner=? AND id IN (SELECT value FROM json_each(?)) AND final IS NOT NULL
      ON CONFLICT(owner,source,ref) DO UPDATE SET body='',off=2 RETURNING id`, owner, JSON.stringify(jobs)) : [];
    return { dropped: rows.length + ('rooms' in data ? await knowledgeDropTalks(db, owner, data.rooms) : 0), ...(jobs.length ? { closed: await knowledgeClose(db, owner, jobs) } : {}), summary: await knowledgeSummary(db, owner) };
  }
  if (data.action === 'drop' && 'room' in data) {
    knowledgeKeys(data, 'room');
    ensure(Number.isSafeInteger(data.room) && data.room > 0, 400, '의논 번호를 넣으세요.');
    ensure(await knowledgeDropTalks(db, owner, [data.room]), 404, '끝난 의논을 찾을 수 없습니다.');
    return { summary: await knowledgeSummary(db, owner) };
  }
  if (data.action === 'drop') {
    knowledgeKeys(data, 'job');
    await knowledgeDrop(db, owner, data.job);
    return { closed: await knowledgeClose(db, owner, [data.job]), summary: await knowledgeSummary(db, owner) };
  }
  if (data.action === 'restore') {
    // 업무는 job, 의논은 room 하나만 넣는다. 예) { action: 'restore', room: 3 }
    const talk = 'room' in data, n = talk ? data.room : data.job;
    knowledgeKeys(data, talk ? 'room' : 'job');
    ensure(Number.isSafeInteger(n) && n > 0, 400, talk ? '의논 번호를 넣으세요.' : '업무 번호를 넣으세요.');
    ensure(await first(db, `DELETE FROM ieum_knowledge WHERE owner=? AND source=? AND ref=? AND off=2 RETURNING id`, owner, talk ? 'debate' : 'job', String(n)), 404, '지운 결과물을 찾을 수 없습니다.');
    return { summary: await knowledgeSummary(db, owner) };
  }
  ensure(data.action === 'remove', 400, '할 일(action)은 summary, list, search, get, import, set, keep, drop, restore, remove 가운데 하나입니다.');
  if ('ids' in data) {
    // 정리: 여러 글을 한꺼번에 지운다. 업무·의논에서 온 글은 자리만 남기고, 옵시디언에서 읽어 온 글은 줄째 지운다.
    knowledgeKeys(data, 'ids');
    const ids = JSON.stringify(knowledgeMany(data.ids, '지울 글을'));
    const mine = await all(db, `UPDATE ieum_knowledge SET body='',off=2 WHERE owner=? AND source IN ('job','debate') AND off<2 AND id IN (SELECT value FROM json_each(?)) RETURNING id`, owner, ids);
    const read = await all(db, `DELETE FROM ieum_knowledge WHERE owner=? AND source='vault' AND id IN (SELECT value FROM json_each(?)) RETURNING id`, owner, ids);
    return { removed: mine.length + read.length, summary: await knowledgeSummary(db, owner) };
  }
  knowledgeKeys(data, 'id');
  knowledgeId(data.id);
  const row = await first(db, 'SELECT source FROM ieum_knowledge WHERE owner=? AND id=? AND off<2', owner, data.id);
  ensure(row, 404, '글을 찾을 수 없습니다.');
  // 업무·의논에서 온 글은 본문을 비운 줄로 남겨 결과물 선반에 다시 나오지 않게 하고, 옵시디언에서 읽어 온 글은 줄째 지운다.
  if (row.source !== 'vault') await run(db, `UPDATE ieum_knowledge SET body='',off=2 WHERE owner=? AND id=?`, owner, data.id);
  else await run(db, 'DELETE FROM ieum_knowledge WHERE owner=? AND id=?', owner, data.id);
  return { summary: await knowledgeSummary(db, owner) };
}
