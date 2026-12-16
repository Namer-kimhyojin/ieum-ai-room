// Self-contained OWPML writer for the HWPX 1.5 Hancom namespace family.
// Inputs have passed checkCompose. Only public plan fields enter the document.
// Native paragraphs, cell lists and a page counter remain editable. There are
// no cached line positions, external resources, macros or prefilled signatures.
function makeHangul(d, reportBody = null) {
  const base = 'http://www.hancom.co.kr/hwpml/2011/';
  const extensions = 'http://www.hancom.co.kr/hwpml/2016/';
  // Hancom readers expect the complete compatibility namespace set on each
  // document root, even when a particular extension is absent from the text.
  const namespaces = Object.entries({
    ha: base + 'app',
    hp: base + 'paragraph',
    hs: base + 'section',
    hh: base + 'head',
    hc: base + 'core',
    hm: base + 'master-page',
    hhs: base + 'history',
    hp10: extensions + 'paragraph',
    hwpunitchar: extensions + 'HwpUnitChar',
    ooxmlchart: extensions + 'ooxmlchart',
    hpf: 'http://www.hancom.co.kr/schema/2011/hpf',
    opf: 'http://www.idpf.org/2007/opf/',
    epub: 'http://www.idpf.org/2007/ops',
    dc: 'http://purl.org/dc/elements/1.1/',
    config: 'urn:oasis:names:tc:opendocument:xmlns:config:1.0',
  })
    .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
    .join(' ');
  const encoder = new TextEncoder();
  const clean = (v) => String(v ?? '').replace(/[\0-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]/gu, '');
  const escape = (v) =>
    clean(v)
      .replaceAll('&', '&amp;')
      .replaceAll('<', '&lt;')
      .replaceAll('>', '&gt;')
      .replaceAll('"', '&quot;');
  const lines = (v) => clean(v).split(/\r\n?|\n/);
  const amount = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const title = reportBody ? d.title : d.title + ' 운영계획서';
  const sideNames = ['left', 'right', 'top', 'bottom'];
  const scripts = ['hangul', 'latin', 'hanja', 'japanese', 'other', 'symbol', 'user'];
  const fonts = scripts.map(
    (s) =>
      `<hh:fontface lang="${s.toUpperCase()}" fontCnt="1"><hh:font id="0" face="함초롬돋움" type="TTF" isEmbedded="0"/></hh:fontface>`,
  );
  const ink = '#203546',
    accent = '#125566';
  // Border fill IDs are one-based. Character and paragraph definitions start at zero.
  const fills = [null, '#FFFFFF', '#E6F1F3', accent].map(
    (color, i) =>
      `<hh:borderFill id="${i + 1}" threeD="0" shadow="0" centerLine="NONE" breakCellSeparateLine="0">` +
      sideNames
        .map((s) => `<hh:${s}Border type="${i ? 'SOLID' : 'NONE'}" width="0.12 mm" color="#93ACB6"/>`)
        .join('') +
      (color
        ? `<hc:fillBrush><hc:winBrush faceColor="${color}" hatchColor="#FFFFFF" alpha="0"/></hc:fillBrush>`
        : '') +
      '</hh:borderFill>',
  );
  const charSizes = [1100, 1850, 1300, 1000, 1000, 1000, 900];
  const chars = charSizes.map((size, i) => {
    const color = i === 5 ? '#FFFFFF' : [1, 2, 4].includes(i) ? accent : ink;
    const measures = { fontRef: 0, ratio: 100, spacing: 0, relSz: 100, offset: 0 };
    return (
      `<hh:charPr id="${i}" height="${size}" textColor="${color}" shadeColor="none" useFontSpace="0" useKerning="0" symMark="NONE" borderFillIDRef="1">` +
      Object.entries(measures)
        .map(([name, v]) => `<hh:${name} ${scripts.map((lang) => `${lang}="${v}"`).join(' ')}/>`)
        .join('') +
      ([1, 2, 4, 5].includes(i) ? '<hh:bold/>' : '') +
      '</hh:charPr>'
    );
  });
  // Body, title, heading, then left/center/right table paragraphs.
  const paras = [
    ['LEFT', 150, 0, 160],
    ['CENTER', 135, 0, 520],
    ['LEFT', 140, 720, 250],
    ['LEFT', 125, 0, 0],
    ['CENTER', 125, 0, 0],
    ['RIGHT', 125, 0, 0],
  ].map(([align, spacing, before, after], i) => {
    const margins = { intent: 0, left: 0, right: 0, prev: before, next: after };
    // New readers use HWPUNIT directly. Older readers store twice the value.
    const spacingRule = (multiplier) =>
      '<hh:margin>' +
      Object.entries(margins)
        .map(([key, value]) => `<hc:${key} value="${value * multiplier}" unit="HWPUNIT"/>`)
        .join('') +
      `</hh:margin><hh:lineSpacing type="PERCENT" value="${spacing}" unit="HWPUNIT"/>`;
    return (
      `<hh:paraPr id="${i}" tabPrIDRef="0" condense="0" fontLineHeight="0" snapToGrid="0" suppressLineNumbers="0" checked="0">` +
      `<hh:align horizontal="${align}" vertical="BASELINE"/><hh:heading type="NONE" idRef="0" level="0"/>` +
      `<hh:breakSetting breakLatinWord="BREAK_WORD" breakNonLatinWord="BREAK_WORD" widowOrphan="0" keepWithNext="${i === 1 || i === 2 ? 1 : 0}" keepLines="0" pageBreakBefore="0" lineWrap="BREAK"/>` +
      '<hh:autoSpacing eAsianEng="0" eAsianNum="0"/>' +
      `<hp:switch><hp:case hp:required-namespace="${extensions}HwpUnitChar">${spacingRule(1)}</hp:case>` +
      `<hp:default>${spacingRule(2)}</hp:default></hp:switch>` +
      '<hh:border borderFillIDRef="1" offsetLeft="0" offsetRight="0" offsetTop="0" offsetBottom="0" connect="0" ignoreMargin="0"/></hh:paraPr>'
    );
  });
  const list = (tag, elements) => `<hh:${tag} itemCnt="${elements.length}">${elements.join('')}</hh:${tag}>`;
  const header =
    `<hh:head ${namespaces} version="1.5" secCnt="1">` +
    '<hh:beginNum page="1" footnote="1" endnote="1" pic="1" tbl="1" equation="1"/><hh:refList>' +
    list('fontfaces', fonts) +
    list('borderFills', fills) +
    list('charProperties', chars) +
    list('tabProperties', ['<hh:tabPr id="0" autoTabLeft="0" autoTabRight="0"/>']) +
    list('paraProperties', paras) +
    list('styles', [
      '<hh:style id="0" type="PARA" name="바탕글" engName="Normal" paraPrIDRef="0" charPrIDRef="0" nextStyleIDRef="0" langID="1042" lockForm="0"/>',
    ]) +
    '</hh:refList><hh:compatibleDocument targetProgram="HWP201X"><hh:layoutCompatibility/></hh:compatibleDocument>' +
    '<hh:trackchangeConfig flags="0"/></hh:head>';

  const preview = [];
  let pid = 0,
    listID = 1,
    objectID = 1;
  function paragraph(style, runs, id = pid++) {
    return `<hp:p id="${id}" paraPrIDRef="${style}" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${runs}</hp:p>`;
  }
  const run = (style, body) => `<hp:run charPrIDRef="${style}">${body}</hp:run>`;
  const text = (value, style = 0) => run(style, `<hp:t>${escape(value)}</hp:t>`);
  const subList = (blocks) =>
    `<hp:subList id="${listID++}" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0">${blocks}</hp:subList>`;
  function prose(value, style = 0, label = '') {
    preview.push(label + value);
    return lines(value)
      .map((line, index) => paragraph(style, (!index && label ? text(label, 4) : '') + text(line, style)))
      .join('');
  }
  // Reserve paragraph zero for the section properties and the title. Number
  // the footer paragraph separately so the editor can refer to each paragraph.
  const sectionPr =
    '<hp:secPr id="0" textDirection="HORIZONTAL" spaceColumns="0" tabStop="8000" tabStopVal="4000" tabStopUnit="HWPUNIT" masterPageCnt="0">' +
    '<hp:startNum pageStartsOn="BOTH" page="0" pic="0" tbl="0" equation="0"/>' +
    '<hp:grid lineGrid="0" charGrid="0" wonggojiFormat="0"/>' +
    '<hp:visibility hideFirstHeader="0" hideFirstFooter="0" hideFirstMasterPage="0" border="SHOW_ALL" fill="SHOW_ALL" hideFirstPageNum="0" hideFirstEmptyLine="0" showLineNumber="0"/>' +
    '<hp:pagePr landscape="WIDELY" width="59528" height="84186" gutterType="LEFT_ONLY">' +
    '<hp:margin header="2551" footer="2551" left="5669" right="5669" top="3969" bottom="3969" gutter="0"/>' +
    '</hp:pagePr></hp:secPr>' +
    '<hp:ctrl><hp:colPr id="0" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl>';
  const counter =
    '<hp:ctrl><hp:autoNum num="1" numType="PAGE"><hp:autoNumFormat type="DIGIT" supscript="0"/></hp:autoNum></hp:ctrl>';
  const titleID = pid++;
  const footer =
    '<hp:ctrl><hp:footer id="0" applyPageType="BOTH">' +
    subList(paragraph(4, run(6, counter))) +
    '</hp:footer></hp:ctrl>';
  const opening = paragraph(1, run(0, sectionPr + footer) + text(title, 1), titleID);
  preview.push(title);

  // The same widths drive the native table, merged cells and wrapped row
  // minima. Each paragraph in a multiline cell remains independently editable.
  const padding = 'left="350" right="350" top="280" bottom="280"';
  const cell = (value, align = 3, fill = 2, span = 1) => ({ value, align, fill, span });
  const label = (v) => cell(v, 4, 3);
  const columns = (...values) => values.map((v) => cell(v, 4, 4));
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  function table(widths, rows, { sign = false, head = false } = {}) {
    const width = sum(widths);
    let height = 0;
    const id = objectID++;
    const body = rows
      .map((row, rowIndex) => {
        preview.push(row.map((c) => c.value).join('\t'));
        let column = 0;
        let rowHeight = sign && rowIndex === 1 ? 4050 : 1980;
        const cells = row.map(({ value, align, fill, span }) => {
          const start = column;
          column += span;
          const w = sum(widths.slice(start, column));
          const strings = lines(value);
          let wraps = 0;
          for (const line of strings) {
            let units = 0;
            for (const ch of line) units += ch.codePointAt(0) < 128 ? 600 : 1050;
            wraps += Math.max(1, Math.ceil(units / (w - 700)));
          }
          rowHeight = Math.max(rowHeight, wraps * 1330 + 560);
          const ps = strings.map((s) => paragraph(align, text(s, fill + 1))).join('');
          return { start, span, w, fill, ps };
        });
        height += rowHeight;
        return (
          '<hp:tr>' +
          cells
            .map(
              ({ start, span, w, fill, ps }) =>
                `<hp:tc name="" header="${head && !rowIndex ? 1 : 0}" hasMargin="1" protect="0" editable="1" dirty="0" borderFillIDRef="${fill}">` +
                subList(ps) +
                `<hp:cellAddr colAddr="${start}" rowAddr="${rowIndex}"/><hp:cellSpan colSpan="${span}" rowSpan="1"/>` +
                `<hp:cellSz width="${w}" height="${rowHeight}"/><hp:cellMargin ${padding}/></hp:tc>`,
            )
            .join('') +
          '</hp:tr>'
        );
      })
      .join('');
    // An inline table cannot flow across pages in Hangul. Allow tall
    // overview tables to split at cell boundaries like the budget table.
    const flowing = head || height > 54000;
    const control =
      `<hp:tbl id="${id}" zOrder="${id - 1}" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" pageBreak="${sign ? 'NONE' : 'CELL'}" repeatHeader="${head ? 1 : 0}" rowCnt="${rows.length}" colCnt="${widths.length}" cellSpacing="0" borderFillIDRef="2" noAdjust="0">` +
      `<hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>` +
      `<hp:pos treatAsChar="${flowing ? 0 : 1}" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
      '<hp:outMargin left="0" right="0" top="0" bottom="0"/>' +
      `<hp:inMargin ${padding}/>${body}</hp:tbl>`;
    return paragraph(sign ? 5 : 3, run(3, control + '<hp:t/>'));
  }

  // Preserve every authored line, but never put more than 18 forced
  // breaks in one cell. A full page is about 71k HWP units with our margins.
  function continuation(value) {
    const content = lines(value);
    const parts = [];
    for (let i = 0; i < content.length; i += 18) parts.push(content.slice(i, i + 18).join('\n'));
    return parts;
  }
  const [where, ...more] = continuation(d.place);
  const registration = continuation(d.registration);
  const totals = reportBody ? [] : d.items.map((item) => item.quantity * item.price);
  const total = sum(totals);
  const section = reportBody
    ? `<hs:sec ${namespaces}>` + opening + reportBody(prose) + '</hs:sec>'
    : `<hs:sec ${namespaces}>` +
    opening +
    table([8400, 8400, 8400], [columns('기안', '검토', '결재'), [cell('', 4), cell('', 4), cell('', 4)]], {
      sign: true,
    }) +
    prose('1. 추진 개요', 2) +
    prose(d.purpose) +
    prose(d.audience, 0, '참여 대상  ') +
    table(
      [6600, 17400, 6600, 17400],
      [
        [label('일시'), cell(d.date + ' ' + d.time), label('장소'), cell(where)],
        ...more.map((piece) => [label('장소 계속'), cell(piece, 3, 2, 3)]),
        [label('정원'), cell(d.capacity + '명'), label('예산 한도'), cell(amount(d.budget) + '원')],
        ...registration.map((piece, i) => [label(i ? '신청 방법 계속' : '신청 방법'), cell(piece, 3, 2, 3)]),
      ],
    ) +
    prose('2. 운영 순서', 2) +
    prose(d.schedule) +
    prose('3. 준비 사항과 담당', 2) +
    prose(d.preparation) +
    prose(d.manager, 0, '담당  ') +
    prose('4. 세부 예산', 2) +
    table(
      [14600, 6200, 4800, 11200, 11200],
      [
        columns('항목', '수량', '단위', '단가(원)', '금액(원)'),
        ...d.items.map((item, i) => [
          cell(item.name),
          cell(item.quantity, 5),
          cell(item.unit, 4),
          cell(amount(item.price), 5),
          cell(amount(totals[i]), 5),
        ]),
        [cell('합계', 4, 3, 4), cell(amount(total), 5, 3)],
      ],
      { head: true },
    ) +
    prose(amount(d.budget - total) + '원', 0, '예산 잔액  ') +
    '</hs:sec>';

  const content =
    '<opf:package xmlns:opf="http://www.idpf.org/2007/opf/" version="" unique-identifier="" id="">' +
    `<opf:metadata><opf:title>${escape(title)}</opf:title><opf:language>ko</opf:language></opf:metadata>` +
    '<opf:manifest><opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>' +
    '<opf:item id="section0" href="Contents/section0.xml" media-type="application/xml"/>' +
    '<opf:item id="settings" href="settings.xml" media-type="application/xml"/></opf:manifest>' +
    '<opf:spine><opf:itemref idref="header" linear="yes"/><opf:itemref idref="section0" linear="yes"/></opf:spine></opf:package>';
  const container =
    '<ocf:container xmlns:ocf="urn:oasis:names:tc:opendocument:xmlns:container"><ocf:rootfiles>' +
    '<ocf:rootfile full-path="Contents/content.hpf" media-type="application/hwpml-package+xml"/>' +
    '<ocf:rootfile full-path="Preview/PrvText.txt" media-type="text/plain"/>' +
    '<ocf:rootfile full-path="META-INF/container.rdf" media-type="application/rdf+xml"/></ocf:rootfiles></ocf:container>';
  const pkg = 'http://www.hancom.co.kr/hwpml/2016/meta/pkg#';
  const rdf =
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:pkg="${pkg}">` +
    `<rdf:Description rdf:about=""><rdf:type rdf:resource="${pkg}Document"/>` +
    '<pkg:hasPart rdf:resource="Contents/header.xml"/><pkg:hasPart rdf:resource="Contents/section0.xml"/></rdf:Description>' +
    `<rdf:Description rdf:about="Contents/header.xml"><rdf:type rdf:resource="${pkg}HeaderFile"/></rdf:Description>` +
    `<rdf:Description rdf:about="Contents/section0.xml"><rdf:type rdf:resource="${pkg}SectionFile"/></rdf:Description></rdf:RDF>`;
  // 'tagetApplication' is the spelling used in Hancom's version.xml.
  const version = `<hv:HCFVersion xmlns:hv="${base}version" tagetApplication="WORDPROCESSOR" major="5" minor="1" micro="1" buildNumber="0" os="1" xmlVersion="1.5" application="이음" appVersion="1.6.0"/>`;
  const settings = `<ha:HWPApplicationSetting xmlns:ha="${base}app"><ha:CaretPosition listIDRef="0" paraIDRef="0" pos="0"/></ha:HWPApplicationSetting>`;
  const entry = (name, value) => ({ name, data: encoder.encode(value) });
  const xml = (name, value) => entry(name, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + value);
  return makeZip([
    entry('mimetype', 'application/hwp+zip'),
    xml('version.xml', version),
    xml('Contents/header.xml', header),
    xml('Contents/section0.xml', section),
    xml('Contents/content.hpf', content),
    xml('settings.xml', settings),
    entry('Preview/PrvText.txt', clean(preview.join('\r\n'))),
    xml('META-INF/container.xml', container),
    xml('META-INF/container.rdf', rdf),
    xml(
      'META-INF/manifest.xml',
      '<odf:manifest xmlns:odf="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>',
    ),
  ]);
}
