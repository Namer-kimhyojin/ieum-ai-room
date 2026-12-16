// Only the report or attributed draft, its public label and its title enter the file.
// This module has no storage or network access. The caller verifies ownership
// and the source state before providing this deliberately narrow projection.
async function autoDocument({ title, text, scope, id, kind = 'final' } = {}, format) {
  if (
    !['final', 'draft'].includes(kind) ||
    !['job', 'debate'].includes(scope) ||
    !Number.isSafeInteger(id) ||
    id < 1
  )
    throw Error('보고서의 종류와 번호를 확인하세요.');
  const clean = (s, limit) => {
    if (
      typeof s !== 'string' ||
      !s.trim() ||
      s.length > limit ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(s)
    )
      throw Error('제목과 보고서 내용을 확인하세요.');
    return s.trim().replace(/\r\n?/g, '\n').normalize('NFC');
  };
  const status = kind === 'draft' ? '자동 취합본 · 검토 전' : '최종 보고';
  const d = {
    status,
    title: clean(title, 300).replace(/\s+/g, ' '),
    label: (scope === 'job' ? '업무' : '토론') + ' #' + id + ' · ' + status,
    rows: clean(text, 64000)
      .split('\n')
      .map((line) => {
        const value = line.trim();
        const heading =
          value.length <= 65 &&
          /^(?:#{1,5}\s+.+|\[.+\]|\*\*.+\*\*|(?:요약|합의 사항|합의|이견|미결 사항|권고안|(?:피클|듀엣|뮤즈|닷츠) · .+|결론|남은 결정|최종 문안|바로잡은 사실)[:：]?)$/.test(
            value,
          );
        return { value: line.replaceAll('\t', '    '), heading };
      })
      .filter((row) => row.value.trim()),
  };
  switch (format) {
    case 'hwpx':
      return makeHangul(
        d,
        (prose) => prose(d.label, 2) + d.rows.map((r) => prose(r.value, r.heading ? 2 : 0)).join(''),
      );
    case 'docx':
      return reportWord(d);
    case 'xlsx':
      return reportSheet(d);
    case 'pptx':
      return makePresentation(d, (canvas) => reportSlides(d, canvas));
    case 'pdf':
      return makeNoticePdf(d, (canvas) => reportPdf(d, canvas));
    case 'png':
      return makePoster(d, (canvas) => reportPreview(d, canvas));
    default:
      throw Error('지원하는 보고서 형식을 선택하세요.');
  }
}

function reportWord(d) {
  const ns = 'http://schemas.openxmlformats.org/';
  const w = ns + 'wordprocessingml/2006/main';
  const styles = [
    ['Normal', '본문', 22, '17343B', 0, 110],
    ['Kicker', '보고 구분', 20, '007466', 0, 80],
    ['Title', '제목', 40, '10343B', 0, 360],
    ['Heading1', '제목 1', 27, '007466', 260, 105],
    ['Footer', '바닥글', 18, '48676A', 0, 0],
  ]
    .map(
      ([id, name, size, color, before, after]) =>
        `<w:style w:type="paragraph" w:styleId="${id}"${id === 'Normal' ? ' w:default="1"' : ''}><w:name w:val="${name}"/>` +
        (id === 'Normal' ? '' : '<w:basedOn w:val="Normal"/>') +
        '<w:next w:val="Normal"/><w:qFormat/><w:pPr>' +
        (['Heading1', 'Title', 'Kicker'].includes(id) ? '<w:keepNext/>' : '') +
        (id === 'Title'
          ? '<w:pBdr><w:bottom w:val="single" w:sz="12" w:space="12" w:color="007466"/></w:pBdr>'
          : '') +
        `<w:spacing w:before="${before}" w:after="${after}" w:line="360" w:lineRule="auto"/>` +
        (id === 'Heading1' ? '<w:outlineLvl w:val="0"/>' : '') +
        '</w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="맑은 고딕"/>' +
        (id === 'Normal' || id === 'Footer' ? '' : '<w:b/>') +
        `<w:color w:val="${color}"/><w:sz w:val="${size}"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/></w:rPr></w:style>`,
    )
    .join('');
  const paragraph = (style, value) =>
    `<w:p><w:pPr><w:pStyle w:val="${style}"/></w:pPr><w:r><w:t xml:space="preserve">${ieumOfficeEscape(value)}</w:t></w:r></w:p>`;
  // Keep unusually fragmented reports within the server's uncompressed
  // document budget. Each break is an actual Word break, never a lost line.
  const blocks = [];
  if (d.rows.length > 900) {
    for (let i = 0; i < d.rows.length; i += 256) {
      const runs = d.rows
        .slice(i, i + 256)
        .map((r) => '<t>' + ieumOfficeEscape(r.value).replaceAll('&quot;', '"') + '</t>')
        .join('<br/>');
      blocks.push('<p><r xml:space="preserve">' + runs + '</r></p>');
    }
  } else {
    for (const row of d.rows) {
      // Split long unbroken runs into editable paragraphs before editor limits.
      const parts = row.value.match(/[\s\S]{1,12000}/gu);
      for (const part of parts) blocks.push(paragraph(row.heading ? 'Heading1' : 'Normal', part));
    }
  }
  const body = paragraph('Kicker', d.label) + paragraph('Title', d.title) + blocks.join('');
  const xml =
    `<w:document xmlns="${w}" xmlns:w="${w}" xmlns:r="${ns}officeDocument/2006/relationships"><w:body>${body}` +
    '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1110" w:right="1240" w:bottom="1280" w:left="1240" w:header="510" w:footer="670" w:gutter="0"/></w:sectPr></w:body></w:document>';
  const footer =
    `<w:ftr xmlns:w="${w}"><w:p><w:pPr><w:pStyle w:val="Footer"/><w:tabs><w:tab w:val="right" w:pos="9400"/></w:tabs></w:pPr>` +
    `<w:r><w:t>${d.label}</w:t><w:tab/></w:r><w:fldSimple w:instr="PAGE"/><w:r><w:t xml:space="preserve"> / </w:t></w:r><w:fldSimple w:instr="NUMPAGES"/></w:p></w:ftr>`;
  const output = ieumOfficePackage('word', [
    ['document.xml', 'officeDocument', 'wordprocessingml.document.main', xml],
    ['styles.xml', 'styles', 'wordprocessingml.styles', `<w:styles xmlns:w="${w}">${styles}</w:styles>`],
    ['footer1.xml', 'footer', 'wordprocessingml.footer', footer],
  ]);
  if (output.length > 500000)
    throw Error('DOCX가 자동 저장 한도인 500,000바이트를 넘었습니다. 원문은 그대로 유지됩니다.');
  return output;
}

function reportSheet(d) {
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  // Inline strings are text even when an authored line starts with '=' or '@'.
  const cell = (ref, style, value) =>
    `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${ieumOfficeEscape(value).replace(/_x([a-f0-9]{4})_/gi, '_x005F_x$1_')}</t></is></c>`;
  const rows = [];
  function add(height, ...cells) {
    const n = rows.length + 1;
    rows.push(
      `<row r="${n}" ht="${height}" customHeight="1">` +
        cells.map(([s, v], i) => cell('ABC'[i] + n, s, v)).join('') +
        '</row>',
    );
  }
  const units = (c) => (c.codePointAt(0) < 128 ? 1 : 2);
  const width = (v) => Array.from(v).reduce((n, c) => n + units(c), 0);
  add(27, [1, d.label]);
  add(15 + 24 * Math.ceil(width(d.title) / 71), [2, d.title]);
  add(26, [1, '순서'], [1, '구분'], [1, '보고 내용']);
  for (const [index, row] of d.rows.entries()) {
    let part = '',
      used = 0,
      continuation = false;
    const finish = () => {
      const s = row.heading ? 3 : index % 2 ? 4 : 0;
      add(
        13 + 18 * Math.ceil(used / 66),
        [s, String(index + 1)],
        [s, continuation ? '계속' : row.heading ? '항목' : '본문'],
        [s, part],
      );
      part = '';
      used = 0;
      continuation = true;
    };
    // Split well below Excel's 409 pt row height and 32,767 character limits.
    for (const c of row.value) {
      if (used + units(c) > 840) finish();
      part += c;
      used += units(c);
    }
    if (part) finish();
  }
  const end = rows.length;
  const sheet =
    `<worksheet xmlns="${ns}"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:C${end}"/>` +
    '<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="3" topLeftCell="A4" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<cols><col min="1" max="1" width="9" customWidth="1"/><col min="2" max="2" width="13" customWidth="1"/><col min="3" max="3" width="83" customWidth="1"/></cols>' +
    `<sheetData>${rows.join('')}</sheetData><autoFilter ref="A3:C${end}"/><mergeCells count="2"><mergeCell ref="A1:C1"/><mergeCell ref="A2:C2"/></mergeCells>` +
    '<pageMargins left="0.4" right="0.4" top="0.55" bottom="0.55" header="0.25" footer="0.25"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>' +
    '<headerFooter><oddFooter>&amp;L이음&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>';
  const workbook =
    `<workbook xmlns="${ns}" xmlns:r="${rel}"><bookViews><workbookView/></bookViews><sheets><sheet name="${d.status}" sheetId="1" r:id="rId1"/></sheets>` +
    `<definedNames><definedName name="_xlnm.Print_Titles" localSheetId="0">'${d.status}'!$1:$3</definedName></definedNames></workbook>`;
  const fonts = [
    [11, '17343B'],
    [11, 'FFFFFF'],
    [15, '10343B'],
    [11, '007466'],
  ]
    .map(
      ([size, color], i) =>
        `<font>${i ? '<b/>' : ''}<sz val="${size}"/><color rgb="FF${color}"/><name val="맑은 고딕"/></font>`,
    )
    .join('');
  const fills = ['10343B', 'DBF2ED', 'F1F7F6']
    .map(
      (c) =>
        `<fill><patternFill patternType="solid"><fgColor rgb="FF${c}"/><bgColor indexed="64"/></patternFill></fill>`,
    )
    .join('');
  const styles = [
    [0, 0],
    [1, 2],
    [2, 0],
    [3, 3],
    [0, 4],
  ]
    .map(
      ([font, fill]) =>
        `<xf numFmtId="0" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" horizontal="left" wrapText="1" indent="1"/></xf>`,
    )
    .join('');
  const styleXml =
    `<styleSheet xmlns="${ns}"><fonts count="4">${fonts}</fonts><fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills}</fills>` +
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    `<cellXfs count="5">${styles}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  return ieumOfficePackage('xl', [
    ['workbook.xml', 'officeDocument', 'spreadsheetml.sheet.main', workbook],
    ['worksheets/sheet1.xml', 'worksheet', 'spreadsheetml.worksheet', sheet],
    ['styles.xml', 'styles', 'spreadsheetml.styles', styleXml],
  ]);
}

function reportSlides(
  d,
  { begin, text, rect, ribbon, wrapped, lead, pages, chunks, ink, teal, gold, mint, white, muted, line },
) {
  begin(d.status, ink);
  ribbon(700, 93, 114, true);
  rect(53, 58, 48, 6, mint);
  text('문서 구분', 53, 72, 610, 40, d.label, 20, mint, true);
  let size = 46,
    title;
  for (; size >= 14; size -= 2) {
    title = wrapped(d.title, 604, size);
    if (lead(size) * title.length <= 298) break;
  }
  text('보고서 제목', 50, 120, 610, 308, title, Math.max(size, 14), white, true);
  text('작성 공간', 53, 456, 410, 38, '이음 AI 협업실', 16, mint);

  const items = d.rows.flatMap((r) => {
    const size = r.heading ? 22 : 19;
    return chunks(wrapped(r.value, 792, size), 11).map((lines) => ({
      size,
      lines,
      heading: r.heading,
      height: lead(size) * lines.length + 13,
    }));
  });
  // Keep a heading with at least the start of its paragraph, if both fit.
  const groups = [];
  for (let i = 0; i < items.length; i++) {
    const block = [items[i]];
    if (items[i].heading && items[i + 1] && items[i].height + items[i + 1].height <= 370)
      block.push(items[++i]);
    groups.push({ block, height: block.reduce((sum, r) => sum + r.height, 0) });
  }
  const parts = pages(groups, 370);
  for (const [index, group] of parts.entries()) {
    begin(d.status + ' ' + (index + 1));
    rect(48, 39, 34, 6, teal);
    text('보고 구분', 48, 49, 700, 44, d.label, 23, ink, true);
    text('쪽 번호', 740, 52, 170, 40, index + 1 + ' / ' + parts.length, 15, muted, false, 'r');
    rect(48, 97, 864, 1, line);
    let y = 109;
    for (const { block } of group) {
      for (const r of block) {
        rect(50, y + 12, 8, r.heading ? 17 : 8, r.heading ? gold : teal);
        text(
          r.heading ? '항목' : '보고 내용',
          81,
          y,
          821,
          r.height - 7,
          r.lines,
          r.size,
          r.heading ? teal : ink,
          r.heading,
        );
        y += r.height;
      }
    }
    rect(48, 489, 864, 1, line);
    text('표시', 48, 495, 310, 26, '이음 AI 협업실', 13, muted);
    rect(741, 503, 171, 5, line);
    rect(741, 503, (171 * (index + 1)) / parts.length, 5, teal);
  }
}

// The embedded display font covers modern Hangul and common punctuation.
// Show the code point of other glyphs rather than deleting them. Editable
// formats always retain their Unicode text.
function reportDisplay() {
  const face = noticeTypeface();
  const cache = new Map();
  return (value) =>
    Array.from(value, (c) => {
      if (/^[ -~가-힣]$/.test(c)) return c;
      if (!cache.has(c)) {
        try {
          face.glyph(c, false, face.advance(c, false));
          cache.set(c, c);
        } catch {
          cache.set(c, '[U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0') + ']');
        }
      }
      return cache.get(c);
    }).join('');
}

function reportPdf(d, { text, rect, wrap, newPage, ink, teal, light }) {
  const display = reportDisplay();
  let y = 99;
  const room = (height) => {
    if (y + height > 769) {
      newPage();
      y = 99;
    }
  };
  const title = display(d.title);
  const size = title.length > 60 ? 20 : 25;
  for (const line of wrap(title, size, 495, true)) {
    room(34);
    text(line, 48, y + size * 0.86, size, true);
    y += size * 1.36;
  }
  rect(48, y + 6, 499, 1, light);
  y += 25;
  for (const row of d.rows) {
    const size = row.heading ? 14 : 11.5;
    const step = row.heading ? 23 : 19;
    const lines = wrap(display(row.value), size, 491, row.heading);
    room(row.heading ? 58 : Math.min(lines.length, 2) * step);
    if (row.heading) y += 8;
    for (const line of lines) {
      room(step);
      text(line, 49, y + size, size, row.heading, row.heading ? teal : ink);
      y += step;
    }
    y += 5;
  }
}

function reportPreview(
  d,
  { text, rectangle, circle, wrap, ink, green, cream, leaf, sky, orange, yellow, rule },
) {
  const display = reportDisplay();
  rectangle(0, 0, 1080, 1350, cream);
  rectangle(0, 0, 1080, 126, ink);
  rectangle(0, 126, 1080, 8, leaf);
  rectangle(67, 54, 9, 25, leaf);
  rectangle(83, 42, 9, 37, sky);
  rectangle(99, 60, 9, 19, orange);
  let labelSize = 33;
  while (labelSize > 17 && wrap(d.label, labelSize, 647, true).length > 1) labelSize--;
  text(d.label, 137, 45 + (33 - labelSize) / 2, labelSize, cream);
  text('미리보기', 834, 47, 30, sky);
  let y = 191,
    clipped = false;
  const title = display(d.title);
  const titleSize = title.length > 60 ? 42 : title.length > 30 ? 49 : 58;
  const titleLines = wrap(title, titleSize, 923, true);
  for (const [i, line] of titleLines.entries()) {
    if (i === 4) {
      clipped = true;
      break;
    }
    text(line, 70, y, titleSize, ink);
    y += Math.ceil(titleSize * 1.27);
  }
  y += 18;
  rectangle(72, y, 936, 3, rule);
  y += 42;
  body: for (const row of d.rows) {
    const size = row.heading ? 35 : 31;
    const lines = wrap(display(row.value.slice(0, 1500)), size, 890, row.heading);
    if (row.heading) y += 10;
    for (const [i, line] of lines.entries()) {
      if (y + size > 1174) {
        clipped = true;
        break body;
      }
      if (!i) circle(81, y + size * 0.48, row.heading ? 9 : 5, row.heading ? orange : leaf);
      text(line, 108, y, size, row.heading ? green : ink, row.heading);
      y += Math.ceil(size * 1.47);
    }
    if (row.value.length > 1500) {
      clipped = true;
      break;
    }
    y += 13;
  }
  rectangle(72, 1223, 936, 2, rule);
  rectangle(72, 1260, 11, 32, clipped ? orange : green);
  text(
    clipped ? '보고서 일부입니다. 전문은 문서 파일에서 확인하세요.' : '이음 AI 협업실',
    104,
    1262,
    27,
    green,
  );
}
