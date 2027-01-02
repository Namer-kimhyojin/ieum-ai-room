// 분야의 읽기 규칙: 비서가 낸 글에서 질문과 확인된 사실을 꺼내고, 내가 적은 말에서 분야를 알아듣는다. 서버(worker/field.js)와 화면(ui/field.js·ui/ask.js)이 함께 쓴다.
const fieldPlain = (s) => String(s ?? '').replace(/^\s*(?:[-*•]\s+|\d{1,3}[.)]\s+)/, '').replace(/\*\*|`/g, '').trim();
const fieldCells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(fieldPlain);
const fieldCut = (s, n) => [...s].slice(0, n).join('');
// 첫 화면 주소는 원문이 아니다. 예) https://example.com/ → '' · https://example.com/news/1 → 그대로
function fieldLink(cell) {
  const m = /https?:\/\/[^\s)|>\]]+/.exec(cell || '');
  try { const u = new URL(m[0]); return u.search || u.pathname.replace(/\/+(?:index\.html?)?$|^\/(?:ko|en|kr)\/?$/i, '') ? m[0] : ''; } catch { return ''; }
}
const fieldPart = (text, head) => {
  const lines = String(text || '').split('\n'), at = lines.findIndex((l) => /^\s*(?:#{1,6}\s|\*\*)/.test(l) && head.test(l));
  if (at < 0) return null;
  const end = lines.findIndex((l, i) => i > at && /^\s*#{1,6}\s/.test(l));
  return lines.slice(at + 1, end < 0 ? lines.length : end);
};
// 사실 줄 ‘- 사실 | 원문 주소 | 발행일 | 확인’. 원문 글의 주소, 연·월까지의 날짜, ‘확인’이 모두 있어야 확인된 사실이다. 하나라도 빠지면 loose(글에 쓰지 않는다)
function fieldFacts(text) {
  const sure = [], loose = [];
  for (const line of fieldPart(text, /사실|출처|근거/) ?? String(text || '').split('\n')) {
    if (!line.includes('|') || /^[\s|:-]+$/.test(line)) continue;
    const cells = fieldCells(line), fact = fieldCut(cells[0], 300);
    if (!fact || cells.length < 2 || /^(?:사실|번호|항목)$/.test(fact)) continue;
    const rest = cells.slice(1), at = rest.findIndex((c) => /https?:\/\//.test(c)), url = at < 0 ? '' : fieldLink(rest[at]);
    const date = rest.filter((_, i) => i !== at).map((c) => /20\d\d\s*(?:[-./]|년)\s*\d{1,2}(?:\s*(?:[-./]|월)\s*\d{1,2}(?!\d))?\s*[월일]?/.exec(c)?.[0].trim()).find(Boolean) || '';
    const said = rest.filter((_, i) => i !== at).join(' ');
    if (url && date && /확인/.test(said) && !/미확인|확인\s*(?:필요|못|안|불가|전)/.test(said)) sure.push({ fact, url, date }); else loose.push(fact);
  }
  return { sure: sure.slice(0, 12), loose: loose.slice(0, 12) };
}
const fieldSame = (s) => String(s).replace(/[\s?？.,·‘’“”'"()]/g, '').toLowerCase();
// 질문 지도 ‘질문 | 왜 중요한가’. 예) '- 비용은 얼마나 드나 | 시작을 정한다' → { text: '비용은 얼마나 드나', why: '시작을 정한다' }
function fieldMapRead(text, max = 24) {
  const out = [], seen = new Set();
  for (const line of String(text || '').split('\n')) {
    if (!line.includes('|') || /^[\s|:-]+$/.test(line)) continue;
    const cells = fieldCells(line).filter((c, i) => c && !(i === 0 && /^\d+$/.test(c))), q = cells[0] || '', key = fieldSame(q);
    if ([...q].length < 5 || [...q].length > 160 || /^질문/.test(q) && /왜|까닭|이유/.test(cells[1] || '') || seen.has(key)) continue;
    seen.add(key);
    out.push({ text: q, why: fieldCut(cells[1] || '', 200) });
  }
  return out.slice(0, max);
}
// 답 끝의 ‘## 새 질문’. 셋까지
const fieldNews = (text) => (fieldPart(text, /새\s*질문/) ?? []).filter((l) => !/^\s*(?:분야|꼬리표)\s*[:：]/.test(l)).map((l) => fieldPlain(l).split('|')[0].trim()).filter((l) => [...l].length >= 5 && [...l].length <= 160 && !/^없(?:음|습니다)/.test(l)).slice(0, 3);
// 비서를 부르기 전에 깔아 두는 질문. 지도가 오면 바뀐다.
const fieldBase = (name) => [
  ['‘' + name + '’의 뜻: 한마디로 무엇이고, 비슷한 것과 무엇이 다른가', '다른 질문의 바탕이 됩니다'],
  ['최근 1년 사이 무엇이 달라졌나(날짜와 숫자로)', '지금 이야기할 까닭이 됩니다'],
  ['실제로 쓴 곳에서는 무엇이 얼마나 좋아졌나', '사례와 수치가 글의 힘이 됩니다'],
  ['돈과 시간은 얼마나 드나', '읽는 사람이 가장 먼저 묻습니다'],
  ['처음 하는 사람이 오늘 바로 할 수 있는 첫걸음은 무엇인가', '따라 할 것이 있어야 저장합니다'],
  ['흔한 실패는 무엇이고 어떻게 막나', '경험자만 아는 이야기가 됩니다'],
  ['지켜야 할 법과 규정, 안전 기준은 무엇인가', '틀리면 안 되는 부분입니다'],
  ['앞으로 1년 안에 정해진 일정과 바뀔 것은 무엇인가', '미리 준비할 것을 알려 줍니다'],
].map(([text, why]) => ({ text, why }));
// 쌓아서 올려 달라는 말인가. 예) ‘…을 깊이 쌓아서 SNS에 올려 줘’ → true · ‘조사해서 쌓아 줘’ → false
const fieldSaid = (text) => /쌓/.test(text) && /SNS|에스엔에스|인스타|쓰레드|스레드|페이스북|페북|게재|연재|(?:글|포스팅)[을를]?\s*(?:써|쓰|올)|올려|올리/i.test(text);
// 그 말에서 분야 이름만. 예) ‘빵 굽기에 대한 심도 있는 지식을 쌓고 …’ → ‘빵 굽기’
const fieldName = (text) => fieldCut(String(text || '').replace(/\s+/g, ' ').trim().split(/\s*(?:심도\s*있|깊이|깊은|깊게|꾸준히|매주|매일|지식|정보|자료|쌓)/)[0].replace(/\s*(?:분야)?(?:에\s*(?:대한|대해서?|관한|관해서?)|의|을|를|은|는)?\s*$/, '').trim(), 60);
