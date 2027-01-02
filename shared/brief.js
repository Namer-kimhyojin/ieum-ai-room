// 작업 지시서: 짧은 지시를 비서 하나가 상세하게 바꾼 글(worker/refine.js). 내가 한 말 뒤에 붙여 두고, 화면과 이음이 같은 규칙으로 읽는다.
// 예) 소상공인 지원 사업을 정리해 줘
//
//     [작업 지시서 · 듀엣 씀]
//     [목적]
//     처음 신청하는 가게 주인이 무엇부터 낼지 정한다
const briefNames = ['목적', '꼭 담을 것', '자료', '결과 모양', '하지 말 것', '잘됐는지', '짐작한 것', '담당'];
const briefMust = ['목적', '꼭 담을 것', '결과 모양', '하지 말 것', '잘됐는지', '짐작한 것'];
const briefRoles = { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' };
const briefJoin = (said, by, text) => said + '\n\n[작업 지시서 · ' + by + ' 씀]\n' + text;
// 내가 한 말과 지시서로 나눈다. 지시서가 없으면 { said, by: null, text: '' }
function briefSplit(source) {
  const all = String(source ?? ''), at = all.lastIndexOf('\n\n[작업 지시서 · '), m = at < 0 ? null : /^\n\n\[작업 지시서 · ([^\]\n]{1,12}) 씀\]\n([\s\S]+)$/.exec(all.slice(at));
  return m ? { said: all.slice(0, at), by: m[1], text: m[2] } : { said: all, by: null, text: '' };
}
// 비서가 쓴 지시서를 읽는다. 제목은 [목적] · ## 목적 · **[목적]** · 목적: 처럼 달라도 알아본다.
// → { parts 칸마다 쓴 글, missing 빠진 칸, crew [{ role, task }], body 담당을 뺀 지시서 }
function briefRead(text) {
  const any = briefNames.join('|').replaceAll(' ', '\\s*'), boxed = RegExp('^[\\s#*>]*\\[\\s*(' + any + ')\\s*\\][\\s*]*[:：]?\\s*(.*)$'), bare = RegExp('^[\\s#*>]*(' + any + ')[\\s*]*[:：]?[\\s*]*$');
  const parts = {};
  let now = null;
  for (const line of String(text ?? '').replace(/\r/g, '').split('\n')) {
    const m = boxed.exec(line) || bare.exec(line);
    if (m) {
      now = briefNames.find((n) => n.replaceAll(' ', '') === m[1].replace(/\s/g, ''));
      parts[now] = (parts[now] ?? []).concat(m[2] ? [m[2].replace(/\*+$/, '')] : []);
    } else if (now) parts[now].push(line.trimEnd());
  }
  for (const k of Object.keys(parts)) parts[k] = parts[k].join('\n').trim();
  // 담당: ‘제미나이 | 할 일’. 다음 줄에 이어 쓴 것은 앞 비서의 할 일이다
  const crew = [], who = RegExp('^[\\s\\-*•|\\d.)]*(' + Object.entries(briefRoles).flat().join('|') + ')[\\s*]*(?:\\([^)]*\\))?[\\s*]*[|:：]\\s*(.+)$', 'i');
  for (const line of (parts['담당'] ?? '').split('\n')) {
    const m = who.exec(line), role = m && Object.keys(briefRoles).find((k) => k === m[1].toLowerCase() || briefRoles[k] === m[1]);
    if (role && !crew.some((c) => c.role === role)) crew.push({ role, task: m[2].replace(/\s*\|\s*$/, '').trim() });
    else if (!role && line.trim() && crew.length) crew.at(-1).task += '\n' + line.trim();
  }
  return { parts, crew, missing: briefMust.filter((k) => !parts[k]), body: briefNames.filter((k) => k !== '담당' && parts[k]).map((k) => '[' + k + ']\n' + parts[k]).join('\n') };
}
