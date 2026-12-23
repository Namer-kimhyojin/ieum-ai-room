// 비서가 보낸 글에서 제목(##)·목록(-)·굵게(**)·표(|)를 기호 대신 모양으로 보여 준다.
// 글자는 모두 h()를 거치고 아래에 적은 태그만 붙인다. 주소는 누를 수 있게 만들지 않는다.
// 예) rich('## 결론\n- 8시') → <h4>결론</h4><ul><li>8시</li></ul>
// 굵게는 낱말이 시작하는 자리에서만 연다. 가린 이름(홍**)과 각주 표시(10,000원**)를 지우지 않는다.
const richLine = (s) => h(s).replace(/(?<![\p{L}\p{N}*])\*\*(?=[^\s*,.)])([^*\n]*[^\s*])\*\*(?!\*)/gu, '<b>$1</b>').replace(/(`{1,3})([^`\n]+)\1/g, '<code>$2</code>');
const richCells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((x) => x.trim());
// 표의 구분선인가: 머리줄과 칸 수가 같고 30칸까지만. 넘으면 글로 둔다(짧은 글로 큰 표를 만들어 화면을 멈추게 하지 못하게).
const richRule = (line = '', head) => {
  if (!line.includes('|') || line.length > 1000) return false;
  const cells = richCells(line);
  return cells.length <= 30 && cells.every((x) => /^:?-+:?$/.test(x)) && richCells(head).length === cells.length;
};
function rich(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n'), out = [];
  let words = [], items = [];
  const flush = () => {
    if (words.length) out.push('<p>' + richLine(words.join('\n')) + '</p>');
    if (items.length) out.push('<ul>' + items.join('') + '</ul>');
    words = [];
    items = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = /^\s*```([^`]*)$/.exec(line))) {
      flush();
      // 여는 줄의 언어 이름(js, bash)은 빼고, 다른 말이 적혀 있으면 함께 보여 준다. 닫는 줄 뒤의 말은 다음 줄로 넘긴다.
      const from = i + 1, first = /^\s*[\w+-]*\s*$/.test(m[1]) ? [] : [m[1].trim()];
      while (++i < lines.length && !/^\s*```/.test(lines[i]));
      out.push('<pre>' + h([...first, ...lines.slice(from, i)].join('\n')) + '</pre>');
      const rest = (lines[i] ?? '').replace(/^\s*```\s*/, '');
      if (rest) lines[i--] = rest;
    } else if (!line.trim()) flush();
    else if ((m = /^\s{0,3}#{1,6}\s+(.+)$/.exec(line))) {
      flush();
      out.push('<h4>' + richLine(m[1]) + '</h4>');
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      flush();
      out.push('<hr>');
    } else if (line.includes('|') && richRule(lines[i + 1], line)) {
      flush();
      const head = richCells(line), from = i;
      for (i += 2; i < lines.length && lines[i].includes('|') && lines[i].trim(); i++);
      const body = lines.slice(from + 2, i--);
      if (body.length * head.length > 6000) {
        out.push('<pre>' + h(lines.slice(from, i + 1).join('\n')) + '</pre>');
        continue;
      }
      // 칸이 남으면 마지막 칸에 이어 붙이고, 모자라면 빈칸으로 둔다.
      const rows = body.map(richCells).map((cells) => head.map((_, k) => (k === head.length - 1 ? cells.slice(k).join(' | ') : cells[k] ?? '')));
      const row = (cells, tag) => '<tr>' + cells.map((c) => `<${tag}>${richLine(c)}</${tag}>`).join('') + '</tr>';
      out.push('<div class="rich-table"><table><thead>' + row(head, 'th') + '</thead><tbody>' + rows.map((r) => row(r, 'td')).join('') + '</tbody></table></div>');
    } else if ((m = /^(\s*)[-*•]\s+(.+)$/.exec(line))) {
      if (words.length) flush();
      items.push(`<li${m[1].length > 1 ? ' class="in"' : ''}>${richLine(m[2])}</li>`);
    } else {
      if (items.length) flush();
      words.push(line);
    }
  }
  flush();
  return out.join('');
}
// 복사 단추(data-target)는 data-copy에 둔 원래 글을 복사한다.
const richBox = (text, id = '') => `<div class="prose rich"${id ? ` id="${id}" data-copy="${h(text)}"` : ''}>${rich(text)}</div>`;
