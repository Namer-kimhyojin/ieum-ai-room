// 정리 본문(글) → 결과보고 문서 파일. 정리 담당이 파일을 만들지 못하는 앱이어도 글만 내면 이음이 만든다.
// 예) tidyDocument({ title: '강연', label: '업무 #3 · 결과보고', text: '## 결론\n- 장소 확정' }, 'html')
// 마크다운은 제목(#)·목록(-, 1.)·표(|)·굵게(**)만 읽고, 그 밖의 표시와 HTML 태그는 글자 그대로 둔다.
// 저장소·네트워크를 쓰지 않는다. 형식은 shared/capabilities.js의 reportFormats.
function tidyBlocks(text) {
  const blocks = [];
  const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  const last = (type) => (blocks.at(-1)?.type === type ? blocks.at(-1) : null);
  let gap = true;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const value = line.trim();
    if (!value || /^(?:```.*|[-*_]{3,})$/.test(value)) {
      gap = true;
      continue;
    }
    const heading = value.match(/^(#{1,6})\s+(.+?)\s*#*$/);
    const item = line.match(/^(\s*)(?:([-*•])|(\d{1,3})[.)])\s+(.+)$/);
    if (heading) blocks.push({ type: 'head', level: Math.min(heading[1].length, 3), text: heading[2] });
    else if (/^\|.+\|$/.test(value)) {
      const table = !gap && last('table');
      if (/^\|[\s:|-]+\|$/.test(value) && value.includes('-')) {
        if (table && table.rows.length === 1) table.head = true;
      } else if (table) table.rows.push(cells(value));
      else blocks.push({ type: 'table', head: false, rows: [cells(value)] });
    } else if (item) {
      const type = item[2] ? 'bullet' : 'number';
      const list = last(type) || blocks[blocks.push({ type, items: [] }) - 1];
      list.items.push({ depth: Math.min(2, Math.floor(item[1].replaceAll('\t', '  ').length / 2)), number: Number(item[3]) || null, text: item[4] });
    } else blocks.push({ type: 'text', text: value });
    gap = false;
  }
  return blocks;
}
// '요약 **핵심** 문장' → [{text:'요약 '},{text:'핵심',bold:true},{text:' 문장'}]
const tidyRuns = (text) => text.split(/(\*\*[^*]+\*\*)/).filter(Boolean)
  .map((part) => (/^\*\*[^*]+\*\*$/.test(part) ? { text: part.slice(2, -2), bold: true } : { text: part }));
const tidyPlain = (text) => tidyRuns(text).map((r) => r.text).join('');

function tidyText(d) {
  const lines = [d.title, d.label, ''];
  for (const b of d.blocks) {
    if (b.type === 'head') lines.push('', '■ ' + tidyPlain(b.text));
    else if (b.type === 'table') lines.push(...b.rows.map((r) => r.map(tidyPlain).join(' | ')));
    else if (b.items) lines.push(...b.items.map((i) => '  '.repeat(i.depth) + (i.number ? i.number + '. ' : '- ') + tidyPlain(i.text)));
    else lines.push(tidyPlain(b.text));
  }
  // 윈도우 메모장에서도 한글과 줄이 깨지지 않게 BOM과 CRLF를 쓴다.
  return new TextEncoder().encode('﻿' + lines.join('\r\n') + '\r\n');
}

function tidyWord(d) {
  const ns = 'http://schemas.openxmlformats.org/';
  const w = ns + 'wordprocessingml/2006/main';
  const width = 9426; // A4 폭에서 좌우 여백을 뺀 값(twip)
  const styles = [
    // 이름, 크기(반 포인트), 색, 앞, 뒤, 개요 수준
    ['Normal', '본문', 22, '17343B', 0, 110],
    ['Kicker', '보고 구분', 20, '007466', 0, 80],
    ['Title', '제목', 40, '10343B', 0, 360],
    ['Heading1', '제목 1', 30, '007466', 280, 120, 0],
    ['Heading2', '제목 2', 27, '007466', 240, 105, 1],
    ['Heading3', '제목 3', 24, '10343B', 200, 90, 2],
    ['Footer', '바닥글', 18, '48676A', 0, 0],
  ].map(([id, name, size, color, before, after, level]) =>
    `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>` +
    (id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>') + '<w:next w:val="Normal"/><w:qFormat/><w:pPr>' +
    (level !== undefined || id === 'Title' || id === 'Kicker' ? '<w:keepNext/>' : '') +
    (id === 'Title' ? '<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="12" w:color="007466"/></w:pBdr>' : '') +
    // 한글과 숫자 사이를 자동으로 띄우지 않는다. 예) ‘2층’이 ‘2 층’으로 보이지 않게
    '<w:autoSpaceDE w:val="0"/><w:autoSpaceDN w:val="0"/>' +
    `<w:spacing w:before="${before}" w:after="${after}" w:line="300" w:lineRule="auto"/>` +
    (level !== undefined ? `<w:outlineLvl w:val="${level}"/>` : '') +
    '</w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="맑은 고딕"/>' +
    (id === 'Normal' || id === 'Footer' ? '' : '<w:b/>') +
    `<w:color w:val="${color}"/><w:sz w:val="${size}"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:style>`).join('');
  const runs = (text, bold) => tidyRuns(text).map((r) =>
    `<w:r>${r.bold || bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${ieumOfficeEscape(r.text)}</w:t></w:r>`).join('');
  const paragraph = (style, text, props = '', bold = false) =>
    `<w:p><w:pPr><w:pStyle w:val="${style}"/>${props}</w:pPr>${runs(text, bold)}</w:p>`;
  const table = (b) => {
    const count = Math.max(...b.rows.map((r) => r.length)), each = Math.floor(width / count);
    const edge = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="9DB8B4"/>`).join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblBorders>${edge}</w:tblBorders><w:tblCellMar><w:left w:w="110" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr>` +
      `<w:tblGrid>${`<w:gridCol w:w="${each}"/>`.repeat(count)}</w:tblGrid>` +
      b.rows.map((row, i) => {
        const head = b.head && i === 0;
        return `<w:tr><w:trPr><w:cantSplit/>${head ? '<w:tblHeader/>' : ''}</w:trPr>` +
          Array.from({ length: count }, (_, c) => `<w:tc><w:tcPr><w:tcW w:w="${each}" w:type="dxa"/>` +
            (head ? '<w:shd w:val="clear" w:color="auto" w:fill="DBF2ED"/>' : '') + '</w:tcPr>' +
            paragraph('Normal', row[c] || '', '<w:spacing w:before="40" w:after="40"/>', head) + '</w:tc>').join('') + '</w:tr>';
      }).join('') + '</w:tbl>' + paragraph('Normal', '');
  };
  const body = d.blocks.map((b) => {
    if (b.type === 'head') return paragraph('Heading' + b.level, b.text);
    if (b.type === 'table') return table(b);
    if (b.items) return b.items.map((i) => paragraph('Normal', (i.number ? i.number + '. ' : '• ') + i.text,
      `<w:spacing w:after="40"/><w:ind w:left="${360 * (i.depth + 1)}" w:hanging="280"/>`)).join('');
    return paragraph('Normal', b.text);
  }).join('');
  const xml = `<w:document xmlns:w="${w}" xmlns:r="${ns}officeDocument/2006/relationships"><w:body>` +
    paragraph('Kicker', d.label) + paragraph('Title', d.title) + body +
    '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1110" w:right="1240" w:bottom="1280" w:left="1240" w:header="510" w:footer="670" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const footer = `<w:ftr xmlns:w="${w}"><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="9400"/></w:tabs></w:pPr>` +
    `<w:r><w:t>${ieumOfficeEscape(d.label)}</w:t><w:tab/></w:r><w:fldSimple w:instr="PAGE"/><w:r><w:t xml:space="preserve"> / </w:t></w:r><w:fldSimple w:instr="NUMPAGES"/></w:p></w:ftr>`;
  return ieumOfficePackage('word', [
    ['document.xml', 'officeDocument', 'wordprocessingml.document.main', xml],
    ['styles.xml', 'styles', 'wordprocessingml.styles', `<w:styles xmlns:w="${w}">${styles}</w:styles>`],
    ['footer1.xml', 'footer', 'wordprocessingml.footer', footer],
  ]);
}

// 내려받아 브라우저로 열면 A4 종이 모양에서 바로 고치고, 인쇄(PDF)하거나 고친 채로 다시 저장할 수 있는 문서.
// 글은 모두 이스케이프하고, 스크립트는 아래 고정된 편집 도구뿐이다.
function tidyHtml(d) {
  const inline = (text) => tidyRuns(text).map((r) => (r.bold ? '<strong>' + ieumOfficeEscape(r.text) + '</strong>' : ieumOfficeEscape(r.text))).join('');
  const item = (i) => `<li${i.depth ? ` class="d${i.depth}"` : ''}${i.number ? ` value="${i.number}"` : ''}>${inline(i.text)}</li>`;
  const body = d.blocks.map((b) => {
    if (b.type === 'head') return `<h${b.level}>${inline(b.text)}</h${b.level}>`;
    if (b.type === 'bullet') return '<ul>' + b.items.map(item).join('') + '</ul>';
    if (b.type === 'number') return '<ol>' + b.items.map(item).join('') + '</ol>';
    if (b.type === 'table') {
      const row = (r, tag) => '<tr>' + r.map((c) => `<${tag}>${inline(c)}</${tag}>`).join('') + '</tr>';
      const rows = b.head ? b.rows.slice(1) : b.rows;
      return '<table>' + (b.head ? '<thead>' + row(b.rows[0], 'th') + '</thead>' : '') + '<tbody>' + rows.map((r) => row(r, 'td')).join('') + '</tbody></table>';
    }
    return `<p>${inline(b.text)}</p>`;
  }).join('\n');
  const title = ieumOfficeEscape(d.title);
  return new TextEncoder().encode(`<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>${tidyStyle}</style></head><body>
<div class="bar"><b>A4 문서 편집</b>
<button type="button" data-act="bold">굵게</button><button type="button" data-act="h2">제목</button><button type="button" data-act="p">본문</button><button type="button" data-act="list">목록</button>
<button type="button" data-act="pages">쪽 다시 나누기</button><button type="button" data-act="save">고친 문서 저장</button><button type="button" data-act="print">인쇄 · PDF</button>
<span id="note" role="status">종이 위의 글을 눌러 바로 고치세요.</span></div>
<main id="doc" contenteditable="true" spellcheck="false" aria-label="문서 본문">
<section class="page"><div class="kicker">${ieumOfficeEscape(d.label)}</div>
<h1 class="title">${title}</h1>
${body}</section></main>
<script>(${tidyEditor})()</script>
</body></html>
`);
}
const tidyStyle = `
@page { size: A4; margin: 20mm 18mm; }
* { box-sizing: border-box; }
body { margin: 0; background: #e4eae9; color: #17343b; font: 11pt/1.7 "맑은 고딕", "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; }
.bar { position: sticky; top: 0; z-index: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 6px; padding: 9px 14px; background: #10343b; color: #fff; font-size: 13px; }
.bar button { min-height: 32px; padding: 4px 11px; border: 1px solid #58777c; border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
.bar button:hover, .bar button:focus-visible { background: #fff; color: #10343b; }
#doc { outline: none; padding: 20px 0 40px; }
.page { width: 210mm; min-height: 297mm; margin: 0 auto 18px; padding: 20mm 18mm; background: #fff; box-shadow: 0 1px 8px #10343b33; overflow-wrap: anywhere; word-break: keep-all; }
.kicker { color: #007466; font-weight: 700; font-size: 10pt; }
h1, h2, h3 { margin: 15pt 0 6pt; line-height: 1.45; break-after: avoid; color: #007466; }
h1 { font-size: 15pt; } h2 { font-size: 13.5pt; } h3 { font-size: 12pt; color: #10343b; }
h1.title { margin: 4pt 0 18pt; padding-bottom: 9pt; border-bottom: 1.5pt solid #007466; color: #10343b; font-size: 20pt; line-height: 1.35; }
p { margin: 0 0 6pt; }
ul, ol { margin: 0 0 8pt; padding-left: 18pt; }
li.d1 { margin-left: 14pt; } li.d2 { margin-left: 28pt; }
table { width: 100%; margin: 4pt 0 10pt; border-collapse: collapse; font-size: 10pt; }
th, td { padding: 4pt 7pt; border: .75pt solid #9db8b4; text-align: left; vertical-align: top; }
th { background: #dbf2ed; } tr { break-inside: avoid; }
@media print {
  body { background: none; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .bar { display: none; } #doc { padding: 0; }
  .page { width: auto; min-height: 0; margin: 0; padding: 0; box-shadow: none; break-after: page; }
  .page:last-child { break-after: auto; }
}
@media screen and (max-width: 800px) { .page { width: 100%; min-height: 0; padding: 24px 18px; } }`;
// 문서 안에서 도는 편집 도구. 바깥 값(문서 글)을 받지 않는 고정된 코드다.
const tidyEditor = `function () {
  var doc = document.getElementById('doc'), note = document.getElementById('note');
  function pages() {
    var blocks = [];
    Array.from(doc.childNodes).forEach(function (n) {
      if (n.classList && n.classList.contains('page')) blocks.push.apply(blocks, Array.from(n.childNodes));
      else if (n.textContent.trim()) blocks.push(n);
    });
    blocks = blocks.filter(function (b) { return b.nodeType === 1 || b.textContent.trim(); });
    doc.textContent = '';
    var wide = window.innerWidth > 800, limit = 297 * 96 / 25.4 + 1, page;
    function add() { page = document.createElement('section'); page.className = 'page'; doc.appendChild(page); }
    add();
    blocks.forEach(function (b) {
      page.appendChild(b);
      if (!wide || page.offsetHeight <= limit || page.childNodes.length < 2) return;
      var before = b.previousSibling, moved = [b];
      if (before && /^H[123]$/.test(before.nodeName) && before !== page.firstChild) moved.unshift(before);
      add();
      moved.forEach(function (m) { page.appendChild(m); });
    });
  }
  function save() {
    var copy = document.documentElement.cloneNode(true);
    copy.querySelector('#note').textContent = '종이 위의 글을 눌러 바로 고치세요.';
    var link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['<!DOCTYPE html>\\n' + copy.outerHTML], { type: 'text/html' }));
    link.download = (document.title || '문서') + '.html';
    link.click();
    note.textContent = '고친 문서를 내려받았습니다.';
  }
  var act = {
    bold: function () { document.execCommand('bold'); },
    h2: function () { document.execCommand('formatBlock', false, 'h2'); },
    p: function () { document.execCommand('formatBlock', false, 'p'); },
    list: function () { document.execCommand('insertUnorderedList'); },
    pages: function () { pages(); note.textContent = doc.children.length + '쪽으로 나눴습니다.'; },
    save: save,
    print: function () { pages(); window.print(); }
  };
  var bar = document.querySelector('.bar');
  bar.addEventListener('mousedown', function (e) { if (e.target.dataset.act) e.preventDefault(); });
  bar.addEventListener('click', function (e) { var run = act[e.target.dataset.act]; if (run) run(); });
  doc.addEventListener('paste', function (e) {
    e.preventDefault();
    document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
  });
  pages();
}`;

function tidyDocument({ title, label, text }, format) {
  const d = { title: String(title).trim().replace(/\s+/g, ' '), label, blocks: tidyBlocks(text) };
  if (format === 'txt') return tidyText(d);
  if (format === 'docx') return tidyWord(d);
  if (format === 'html') return tidyHtml(d);
  throw Error('지원하는 문서 형식을 선택하세요.');
}
