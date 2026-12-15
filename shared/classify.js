// Shipped unchanged to the web client and worker. Explicit instructions and
// manual role choices always take priority over these local recommendations.
function suggestRoles(title, source = '') {
  const label = String(title || '')
    .normalize('NFKC')
    .toLowerCase();
  const body = String(source || '')
    .normalize('NFKC')
    .toLowerCase();
  const rules = [
    [
      'duet',
      /기획|계획|준비|분석|일정|절차|할 일|체크리스트|실행|운영|프로젝트|회의|정리|요약|비교|전략|plan|agenda|checklist|summar/,
    ],
    [
      'muse',
      /홍보|문안|안내문|뉴스레터|게시물|캡션|카피|글쓰기|초대장|포스터|보도자료|초안|콘텐츠|소셜|sns|블로그|광고|카드뉴스|초대 문구|초대글|소개글|copywriting|draft|promotion|caption|invitation/,
    ],
    [
      'dots',
      /검토|점검|검증|확인|팩트|사실|대조|검수|교정|오탈자|오류|불일치|정확|수치|숫자|계산|예산|감사|review|audit|check|verify|validat/,
    ],
  ];
  const matches = (text) => rules.filter(([, re]) => re.test(text)).map(([key]) => key);
  const byTitle = matches(label);
  const found = byTitle.length ? byTitle : matches(body);
  // Tasks with no recognizable purpose get a single planning role.
  return found.length ? found : ['duet'];
}
