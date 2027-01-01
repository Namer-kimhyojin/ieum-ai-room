// 협업 방식 모음: 일을 적으면 어떤 비서들이 어떤 차례로 할지 이음이 추천한다. 화면(ui/ask.js·ui/course.js)과 서버(worker/course.js)가 함께 쓴다.
// 일의 끝 셋이 곧 세 축이다 — pile 지식 쌓기 · post SNS 게재 · report 이어 가는 업무
// how 한 줄 설명 · why 추천하는 까닭 · fit 이런 말이 있으면 추천 · seats 차례대로 맡을 자리 [[앉을 수 있는 비서(잘하는 차례), 하는 일, 지시], …]
// seats가 없으면 메인이 나눈다. cost는 한 회차에 일하는 비서 수(토큰을 얼마나 쓰는지 견줄 때)
const courseWays = {
  pile: {
    split: { name: '나눠 모으기', how: '메인이 영역을 나누고, 비서마다 다른 영역을 조사해 글을 하나씩 씁니다', why: '넓은 주제를 겹치지 않게 빨리 모읍니다', cost: 3 },
    deepen: { name: '깊이 파기', how: '한 명이 자료를 찾고, 한 명이 확인하며 한 편으로 씁니다', why: '한 주제를 정확하게 쌓고, 비서를 둘만 씁니다', cost: 2, fit: /깊이|원리|제도|법령|규정|공부|기초|자세히|개념/,
      seats: [[['gemini', 'dots', 'grok', 'duet', 'muse'], '자료 찾기', '이번 회차 주제의 원문 자료를 3건에서 5건까지 찾아, 사실마다 주소와 발행일을 적어 주세요. 글로 꾸미지 말고 목록으로 냅니다.'],
        [['duet', 'muse', 'grok', 'dots', 'gemini'], '확인하고 쓰기', '앞 비서가 찾은 자료를 원문과 맞춰 보고, 지식 노트 한 편으로 씁니다. ## 요약(5줄 이내) → ## 핵심 내용 → ## 근거와 출처 차례입니다.']] },
  },
  post: {
    series: { name: '이어지는 글', how: '회차마다 다른 이야기를 골라 글과 그림을 만들고, 정한 시각에 올립니다', why: '앞에서 다룬 것과 겹치지 않게 차례로 풀어 갑니다', cost: 3 },
    digest: { name: '지식에서 꺼내 쓰기', how: '지식 창고에 쌓인 글을 한 편씩 꺼내 글과 그림으로 만들어 올립니다', why: '이미 확인한 자료를 써서 조사를 다시 하지 않습니다', cost: 2, fit: /지식|쌓(?:은|인|아\s*둔)|창고|노트|자료로/ },
  },
  report: {
    relay: { name: '이어달리기', how: '한 명이 초안을 쓰고, 다음 비서가 빠진 것과 틀린 것을 고쳐 완성합니다', why: '회차마다 앞 결과 위에 덧붙여 결과물이 자랍니다', cost: 2,
      seats: [[['duet', 'muse', 'gemini', 'grok', 'dots'], '초안 쓰기', '지난 회차에 이어 이번에 할 일을 진행하고 결과물을 씁니다. 지난 결과를 다시 쓰지 말고 새로 더한 것만 씁니다.'],
        [['dots', 'grok', 'gemini', 'muse', 'duet'], '고쳐 완성하기', '앞 비서의 글에서 빠진 것과 틀린 것을 바로 고쳐 완성본을 냅니다. 지적만 적어 돌려보내지 않습니다.']] },
    watch: { name: '살펴보기', how: '비서 한 명이 바뀐 것만 확인해 짧게 알립니다', why: '비서를 한 명만 써서 토큰을 가장 적게 씁니다', cost: 1, fit: /살펴|지켜|모니터|점검|변화|바뀌|바뀐|새로\s*나온|동향|감시|확인해/,
      seats: [[['gemini', 'dots', 'grok', 'duet', 'muse'], '바뀐 것 확인', '지난 회차 뒤에 바뀌거나 새로 나온 것만 확인해 적습니다. 바뀐 것이 없으면 ‘바뀐 것 없음’ 한 줄만 냅니다.']] },
    share: { name: '나눠 하기', how: '메인이 일을 나누고, 비서마다 다른 부분을 맡습니다', why: '부분이 여럿인 큰 일을 한꺼번에 진행합니다', cost: 3, fit: /여러|부분|분야별|각각|나눠/ },
  },
};
const courseDays = ['일', '월', '화', '수', '목', '금', '토'];
// 여러 날 이어지는 일로 적었나. 예) ‘매주 지원사업 소식을 쌓아 줘’ → true · ‘토요일 강연 안내문’ → false
const courseLong = (text) => /매일|매주|매달|매월|평일마다|날마다|(?:요일|주|달)마다|주\s?\d\s?[회번]|꾸준히|계속(?:해서)?\s|연재|시리즈|장기|(?:[\d한두세네]+\s?(?:주|달|개월)|석\s?달)\s*(?:동안|간)|정기적?으로/.test(String(text || '') + ' ');
// 적은 말에서 주기를 읽는다. 예) ‘매주 월·목 오후 2시’ → { days: [1, 4], time: '14:00' } · 말이 없으면 매주 월요일 09:00
function courseRepeat(text, axis = 'report') {
  const t = String(text || ''), all = [0, 1, 2, 3, 4, 5, 6], found = new Set();
  // ‘매주’ 바로 뒤에 이어진 요일과, ‘요일’이 붙은 말만 요일로 본다. 예) ‘매주 수집해’의 ‘수’는 요일이 아니다
  for (let rest = /매주(.*)/s.exec(t)?.[1] ?? '', m; (m = /^[\s·,]*([일월화수목금토])(?:요일)?(?:과|와|에|마다)?(?=$|[\s·,])/.exec(rest)); rest = rest.slice(m[0].length)) found.add(courseDays.indexOf(m[1]));
  if (/매주|마다/.test(t)) for (const m of t.matchAll(/([일월화수목금토])요일/g)) found.add(courseDays.indexOf(m[1]));
  const said = [...found].sort();
  const n = Number(/주\s?(\d)\s?[회번]/.exec(t)?.[1] || 0);
  const days = /매일|날마다/.test(t) ? all : /평일/.test(t) ? [1, 2, 3, 4, 5] : said.length ? said : n ? { 1: [1], 2: [1, 4], 3: [1, 3, 5], 4: [1, 2, 4, 5], 5: [1, 2, 3, 4, 5], 6: [1, 2, 3, 4, 5, 6] }[n] || all : axis === 'post' ? [1, 4] : [1];
  const clock = /(오전|오후|아침|저녁|밤)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|\s*(반))?/.exec(t);
  let hour = clock ? Number(clock[2]) : 9;
  if (clock && /오후|저녁|밤/.test(clock[1] || '') && hour < 12) hour += 12;
  const minute = clock?.[4] ? 30 : Number(clock?.[3] || 0);
  return { days, time: hour < 24 && minute < 60 ? String(hour).padStart(2, '0') + ':' + String(minute).padStart(2, '0') : '09:00' };
}
// 몇 회까지 할지. 예) ‘8회’·‘열 편 연재’ 대신 숫자만 읽는다 · ‘두 달 동안’ + 주 1번 → 8 · 말이 없으면 8
function courseTurns(text, repeat) {
  const t = String(text || ''), n = Number(/(?<!주\s?)(\d{1,2})\s?(?:회차|회|편|번)(?!째)/.exec(t)?.[1] || 0);
  if (n >= 2) return Math.min(n, 60);
  const word = { 한: 1, 두: 2, 세: 3, 석: 3, 네: 4, 넉: 4 }, span = /(\d{1,2}|한|두|세|석|네|넉)\s?(주|달|개월)\s*(?:동안|간)?/.exec(t.replace(/매주|매달|주\s?\d\s?[회번]/g, ''));
  const weeks = span ? (word[span[1]] || Number(span[1])) * (span[2] === '주' ? 1 : 4) : 0;
  return weeks ? Math.max(2, Math.min(60, weeks * repeat.days.length)) : 8;
}
// 적은 말에 맞는 협업 방식을 고른다. 예) courseSuggest('매주 바뀐 공고를 살펴봐 줘', 'report') → 'watch'
const courseSuggest = (text, axis) => Object.keys(courseWays[axis]).find((k) => courseWays[axis][k].fit?.test(String(text || ''))) || Object.keys(courseWays[axis])[0];
// 자리마다 비서를 앉힌다. 한 명이 두 자리에 앉지 않고, 모자라면 있는 만큼만 한다.
// 예) courseSeats(courseWays.report.relay, ['dots', 'duet']) → [{ role: 'duet', does: '초안 쓰기', task: … }, { role: 'dots', … }]
function courseSeats(way, able) {
  const used = [];
  return (way.seats || []).flatMap(([order, does, task]) => {
    const role = order.find((r) => able.includes(r) && !used.includes(r));
    if (!role) return [];
    used.push(role);
    return [{ role, does, task }];
  });
}
// 주기를 한 줄로. 예) { days: [1, 4], time: '09:00' } → 매주 월·목 09:00
const courseEvery = (r) => (r.days.length === 7 ? '매일' : r.days.join() === '1,2,3,4,5' ? '평일' : '매주 ' + [1, 2, 3, 4, 5, 6, 0].filter((d) => r.days.includes(d)).map((d) => courseDays[d]).join('·')) + ' ' + r.time;
