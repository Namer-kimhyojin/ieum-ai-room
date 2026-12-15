// Shared by the browser and Worker. Fixed ZIP metadata keeps regenerated files
// byte-identical for the same content, independent of locale and time zone.
function makeZip(entries) {
  const encoder = new TextEncoder();
  if (!Array.isArray(entries) || entries.length >= 65535) throw Error('압축할 파일 수를 확인하세요.');
  const table = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
    return n;
  });
  const paths = new Set();
  let size = 22;
  const files = entries.map(({ name, data }) => {
    if (
      typeof name !== 'string' ||
      !name ||
      name.length > 65535 ||
      /[\\:\x00-\x1f\x7f]/.test(name) ||
      name.split('/').some((part) => !part || part === '.' || part === '..') ||
      !ArrayBuffer.isView(data) ||
      Object.prototype.toString.call(data) !== '[object Uint8Array]'
    )
      throw Error('파일 이름 또는 내용을 확인하세요.');
    const normalized = name.normalize('NFC').toLowerCase();
    if (paths.has(normalized)) throw Error('압축본에 같은 파일 이름이 있습니다.');
    paths.add(normalized);
    const path = encoder.encode(name);
    size += 76 + 2 * path.length + data.length;
    if (path.length > 65535 || size >= 0xffffffff) throw Error('압축본의 크기 한도를 넘었습니다.');
    let crc = 0xffffffff;
    for (const n of data) crc = (crc >>> 8) ^ table[(crc ^ n) & 255];
    return { path, data, crc: ~crc };
  });
  const bytes = new Uint8Array(size),
    view = new DataView(bytes.buffer);
  let pos = 0;
  function u16(n) {
    view.setUint16(pos, n, true);
    pos += 2;
  }
  function u32(n) {
    view.setUint32(pos, n, true);
    pos += 4;
  }
  function put(data) {
    bytes.set(data, pos);
    pos += data.length;
  }
  function header(file) {
    u16(20);
    u16(0x0800); // UTF-8
    u16(0);
    u16(0);
    u16(33); // Stored, 1980-01-01
    u32(file.crc);
    u32(file.data.length);
    u32(file.data.length);
    u16(file.path.length);
    u16(0);
  }
  for (const f of files) {
    f.offset = pos;
    u32(0x04034b50);
    header(f);
    put(f.path);
    put(f.data);
  }
  const central = pos;
  for (const f of files) {
    u32(0x02014b50);
    u16(20);
    header(f);
    u16(0);
    u16(0);
    u16(0);
    u32(0);
    u32(f.offset);
    put(f.path);
  }
  const length = pos - central;
  u32(0x06054b50);
  u16(0);
  u16(0);
  u16(files.length);
  u16(files.length);
  u32(length);
  u32(central);
  u16(0);
  return bytes;
}

function ieumOfficeEscape(value) {
  return String(value ?? '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// The first part is the main document. All other parts are internal resources,
// referenced from that part in array order. User text never enters a path.
function ieumOfficePackage(folder, parts) {
  const ns = 'http://schemas.openxmlformats.org/';
  const encoder = new TextEncoder();
  const xml = (name, body) => ({
    name,
    data: encoder.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body),
  });
  const rels = (items) =>
    '<Relationships xmlns="' +
    ns +
    'package/2006/relationships">' +
    items
      .map(
        ([name, type], i) =>
          '<Relationship Id="rId' +
          (i + 1) +
          '" Type="' +
          ns +
          'officeDocument/2006/relationships/' +
          type +
          '" Target="' +
          name +
          '"/>',
      )
      .join('') +
    '</Relationships>';
  const root = parts[0][0];
  return makeZip([
    xml(
      '[Content_Types].xml',
      '<Types xmlns="' +
        ns +
        'package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        parts
          .map(
            ([name, , type]) =>
              '<Override PartName="/' +
              folder +
              '/' +
              name +
              '" ContentType="application/vnd.openxmlformats-officedocument.' +
              type +
              '+xml"/>',
          )
          .join('') +
        '</Types>',
    ),
    xml('_rels/.rels', rels([[folder + '/' + root, 'officeDocument']])),
    xml(folder + '/_rels/' + root + '.rels', rels(parts.slice(1))),
    ...parts.map(([name, , , body]) => xml(folder + '/' + name, body)),
  ]);
}

// Keep money in integer won, within the precision of Excel's numeric cells.
function ieumOfficeBudget(d) {
  const max = 999999999999;
  function number(n, min, limit) {
    if (!Number.isSafeInteger(n) || n < min || n > limit)
      throw Error('정원, 예산 한도와 항목별 수량 및 단가를 확인하세요.');
    return n;
  }
  number(d.capacity, 1, 999999);
  number(d.budget, 0, max);
  if (!Array.isArray(d.items) || !d.items.length || d.items.length > 30)
    throw Error('예산 항목은 1개에서 30개까지 입력하세요.');
  let total = 0;
  for (const item of d.items) {
    total += number(item.quantity, 1, 999999) * number(item.price, 0, max);
    if (!Number.isSafeInteger(total) || total > max) throw Error('계획 금액의 계산 범위를 넘었습니다.');
  }
  const balance = d.budget - total;
  return { total, balance, excess: Math.max(0, -balance), perPerson: Math.round(total / d.capacity) };
}

function makeDocx(d) {
  const budget = ieumOfficeBudget(d);
  const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const ink = '152F42',
    green = '086C60',
    muted = '496275';
  const width = 9524;
  const styles =
    '<w:styles xmlns:w="' +
    w +
    '">' +
    '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="맑은 고딕"/>' +
    '<w:color w:val="' +
    ink +
    '"/><w:sz w:val="21"/><w:lang w:val="ko-KR" w:eastAsia="ko-KR"/>' +
    '</w:rPr></w:rPrDefault></w:docDefaults>' +
    '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr>' +
    '<w:widowControl/><w:spacing w:before="0" w:after="0" w:line="290" w:lineRule="auto"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:keepNext/><w:spacing w:before="115" w:after="90"/></w:pPr></w:style>' +
    '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:qFormat/>' +
    '<w:pPr><w:keepNext/><w:spacing w:before="250" w:after="95"/><w:outlineLvl w:val="0"/></w:pPr></w:style></w:styles>';
  const run = (value, size = 21, color = ink, bold = false) =>
    '<w:r><w:rPr>' +
    (bold ? '<w:b/>' : '') +
    '<w:color w:val="' +
    color +
    '"/><w:sz w:val="' +
    size +
    '"/></w:rPr>' +
    '<w:t xml:space="preserve">' +
    ieumOfficeEscape(value).replace(/\r\n?|\n/g, '</w:t><w:br/><w:t xml:space="preserve">') +
    '</w:t></w:r>';
  const para = (runs, props = '') => '<w:p><w:pPr>' + props + '</w:pPr>' + runs + '</w:p>';
  const rule = (edge) =>
    '<w:pBdr><w:' + edge + ' w:val="single" w:sz="8" w:space="6" w:color="9BC9BE"/></w:pBdr>';
  const tabs = '<w:tabs><w:tab w:val="right" w:pos="' + width + '"/></w:tabs>';
  const tab = '<w:r><w:tab/></w:r>';
  const section = (n, title) =>
    para(run('0' + n + '   ', 23, green, true) + run(title, 26, ink, true), '<w:pStyle w:val="Heading1"/>');
  function table(widths, rows, header = false) {
    const cells = (row, i) => {
      let col = 0;
      const first = header && !i;
      return (
        '<w:tr><w:trPr>' +
        // A short pasted value can still contain an entire page of hard
        // breaks. Let Word split tall rows instead of clipping the last line.
        (row.every(({ value }) => String(value).length < 150 && String(value).split(/\r\n?|\n/).length <= 18)
          ? '<w:cantSplit/>'
          : '') +
        (first ? '<w:tblHeader/>' : '') +
        '</w:trPr>' +
        row
          .map(({ value, label = false, span = 1, center = false, alert = false }) => {
            const cellWidth = widths.slice(col, col + span).reduce((a, b) => a + b, 0);
            col += span;
            const fill = first ? ink : alert ? 'FFEBE7' : label ? 'E6F3F0' : i % 2 ? 'F5F8F9' : 'FFFFFF';
            const color = first ? 'FFFFFF' : alert ? 'A73223' : label ? green : ink;
            return (
              '<w:tc><w:tcPr><w:tcW w:w="' +
              cellWidth +
              '" w:type="dxa"/>' +
              (span > 1 ? '<w:gridSpan w:val="' + span + '"/>' : '') +
              '<w:shd w:val="clear" w:fill="' +
              fill +
              '"/><w:vAlign w:val="center"/></w:tcPr>' +
              para(
                run(value, first ? 19 : 21, color, label || first || alert),
                center || label ? '<w:jc w:val="center"/>' : '',
              ) +
              '</w:tc>'
            );
          })
          .join('') +
        '</w:tr>'
      );
    };
    return (
      '<w:tbl><w:tblPr><w:tblW w:w="' +
      width +
      '" w:type="dxa"/>' +
      '<w:tblBorders>' +
      ['top', 'bottom', 'insideH']
        .map((k) => '<w:' + k + ' w:val="single" w:sz="4" w:color="CFDFE1"/>')
        .join('') +
      '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar>' +
      ['top', 'left', 'bottom', 'right']
        .map((k) => '<w:' + k + ' w:w="' + (['left', 'right'].includes(k) ? 130 : 70) + '" w:type="dxa"/>')
        .join('') +
      '</w:tblCellMar></w:tblPr><w:tblGrid>' +
      widths.map((n) => '<w:gridCol w:w="' + n + '"/>').join('') +
      '</w:tblGrid>' +
      rows.map(cells).join('') +
      '</w:tbl>'
    );
  }
  const label = (value) => ({ value, label: true });
  const full = (key, value) => [label(key), { value, span: 3 }];
  const lines = (value) =>
    String(value || '')
      .split(/\r\n?|\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  const schedule = lines(d.schedule).map((line) => {
    const time = /^(\d{1,2}:\d{2}(?:\s*[-~–—]\s*\d{1,2}:\d{2})?)\s+(.+)$/.exec(line);
    return time ? [time[1], time[2]] : ['', line];
  });
  const timed = schedule.some(([time]) => time);
  const footer =
    '<w:ftr xmlns:w="' +
    w +
    '">' +
    para(
      run('운영계획서', 17, muted) +
        tab +
        '<w:fldSimple w:instr="PAGE">' +
        run('1', 17, muted) +
        '</w:fldSimple>',
      rule('top') + tabs,
    ) +
    '</w:ftr>';
  const body = [
    para(
      run('운영계획서', 22, green, true) + tab + run('버전 ' + (d.version || 1), 18, muted),
      '<w:keepNext/>' + rule('bottom') + tabs + '<w:spacing w:after="100"/>',
    ),
    para(run(d.title, d.title.length > 48 ? 34 : 42, ink, true), '<w:pStyle w:val="Title"/>'),
    section(1, '운영 개요'),
    table(
      [1390, 3900, 1150, 3084],
      [
        full('목적', d.purpose),
        full('대상', d.audience),
        [label('일시'), { value: d.date + '  ' + d.time }, label('정원'), { value: num(d.capacity) + '명' }],
        full('장소', d.place),
        full('접수 방법', d.registration),
        full('담당', d.manager),
      ],
    ),
    section(2, '운영 순서'),
    table(
      [2180, 7344],
      [
        [{ value: timed ? '시간' : '순서', center: true }, { value: '진행 내용' }],
        ...schedule.map(([time, body], i) => [
          { value: timed ? time : String(i + 1), center: true },
          { value: body },
        ]),
      ],
      true,
    ),
    section(3, '준비사항'),
    ...lines(d.preparation).map((line) =>
      para(
        run('□   ', 21, green, true) + run(line),
        '<w:spacing w:after="55"/><w:ind w:left="360" w:hanging="360"/>',
      ),
    ),
    section(4, '예산 요약'),
    table(
      [2381, 2381, 2381, 2381],
      [
        ['예산 한도', '계획 금액', '잔액', '1인당 금액'].map((value) => ({ value, center: true })),
        [d.budget, budget.total, budget.balance, budget.perPerson].map((n) => ({
          value: num(n) + '원',
          center: true,
          alert: n < 0,
        })),
      ],
      true,
    ),
    budget.excess
      ? para(
          run('예산 한도를 ' + num(budget.excess) + '원 초과했습니다.', 21, 'A73223', true),
          '<w:spacing w:before="100"/>',
        )
      : '',
  ].join('');
  const documentXml =
    '<w:document xmlns:w="' +
    w +
    '" xmlns:r="' +
    rel +
    '"><w:body>' +
    body +
    '<w:sectPr><w:footerReference w:type="default" r:id="rId2"/><w:pgSz w:w="11906" w:h="16838"/>' +
    '<w:pgMar w:top="1080" w:right="1191" w:bottom="1190" w:left="1191" w:header="540" w:footer="630" w:gutter="0"/>' +
    '</w:sectPr></w:body></w:document>';
  return ieumOfficePackage('word', [
    ['document.xml', 'officeDocument', 'wordprocessingml.document.main', documentXml],
    ['styles.xml', 'styles', 'wordprocessingml.styles', styles],
    ['footer1.xml', 'footer', 'wordprocessingml.footer', footer],
  ]);
}

// All references below come from fixed coordinates or bounded row indices.
// User-supplied strings are always inlineStr, even if they start with =, + or @.
function makeXlsx(d) {
  const { total, balance, excess, perPerson } = ieumOfficeBudget(d);
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const fonts = [
    [11, '19394A'],
    [11, 'FFFFFF', true],
    [17, '133147', true],
    [10, '496275'],
    [11, '086C60', true],
    [11, '155CA1', true],
    [12, '133147', true],
    [10, '0C6057', true],
  ];
  const fills = ['153448', 'EDF4F4', 'E7F2FF', 'F5F8FA', 'DBF2EB', '0A6A60'];
  const formats = ['#,##0;[Red]-#,##0;0', '#,##0"원";[Red]-#,##0"원";0"원"', '#,##0"명"'];
  const styles = [];
  function style(font, fill, align = 'left', num = 0, border = 0) {
    const index = styles.length;
    styles.push(
      '<xf numFmtId="' +
        num +
        '" fontId="' +
        font +
        '" fillId="' +
        fill +
        '" borderId="' +
        border +
        '" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyNumberFormat="1" applyAlignment="1">' +
        '<alignment horizontal="' +
        align +
        '" vertical="center" wrapText="1"' +
        (align === 'center' ? '' : ' indent="1"') +
        '/></xf>',
    );
    return index;
  }
  style(0, 0);
  const tag = style(1, 7),
    title = style(2, 0),
    label = style(4, 3),
    normal = style(0, 5),
    people = style(5, 4, 'right', 166),
    limit = style(5, 4, 'right', 165),
    note = style(3, 0),
    head = style(1, 2, 'center'),
    item = style(0, 0, 'left', 0, 1),
    unit = style(0, 0, 'center', 0, 1),
    count = style(5, 4, 'right', 164, 1),
    amount = style(6, 5, 'right', 164, 1),
    totalLabel = style(1, 7),
    totalMoney = style(1, 7, 'right', 165),
    sumLabel = style(4, 3, 'left', 0, 1),
    sumMoney = style(6, 5, 'right', 165, 1),
    status = style(7, 6, 'center');
  const stylesXml =
    '<styleSheet xmlns="' +
    ns +
    '"><numFmts count="' +
    formats.length +
    '">' +
    formats
      .map((code, i) => '<numFmt numFmtId="' + (i + 164) + '" formatCode="' + ieumOfficeEscape(code) + '"/>')
      .join('') +
    '</numFmts><fonts count="' +
    fonts.length +
    '">' +
    fonts
      .map(
        ([size, color, bold]) =>
          '<font>' +
          (bold ? '<b/>' : '') +
          '<sz val="' +
          size +
          '"/><color rgb="FF' +
          color +
          '"/><name val="맑은 고딕"/><family val="2"/></font>',
      )
      .join('') +
    '</fonts><fills count="' +
    (fills.length + 2) +
    '"><fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    fills
      .map(
        (color) =>
          '<fill><patternFill patternType="solid"><fgColor rgb="FF' +
          color +
          '"/><bgColor indexed="64"/></patternFill></fill>',
      )
      .join('') +
    '</fills><borders count="2"><border/><border><bottom style="thin"><color rgb="FFD1E0E5"/></bottom></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="' +
    styles.length +
    '">' +
    styles.join('') +
    '</cellXfs>' +
    '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
    '<dxfs count="1"><dxf><font><b/><color rgb="FFA82312"/></font><fill><patternFill patternType="solid">' +
    '<fgColor rgb="FFFFE5DF"/><bgColor rgb="FFFFE5DF"/></patternFill></fill></dxf></dxfs></styleSheet>';
  const rows = [],
    merges = [];
  const valueXml = (v) => ieumOfficeEscape(v).replace(/_x([\da-fA-F]{4})_/g, '_x005F_x$1_');
  function cell(ref, s, v, formula) {
    const numeric = typeof v === 'number';
    const t = numeric ? 'n' : formula ? 'str' : 'inlineStr';
    return (
      '<c r="' +
      ref +
      '" s="' +
      s +
      '" t="' +
      t +
      '">' +
      (formula ? '<f>' + ieumOfficeEscape(formula) + '</f>' : '') +
      (numeric || formula
        ? '<v>' + valueXml(v) + '</v>'
        : '<is><t xml:space="preserve">' + valueXml(v) + '</t></is>') +
      '</c>'
    );
  }
  function group(from, to, i, s, v, formula) {
    merges.push(from + i + ':' + to + i);
    return cell(from + i, s, v, formula);
  }
  let headerHeight = 0;
  function row(i, height, ...cells) {
    const points = Math.min(405, height);
    if (i <= 8) headerHeight += points;
    rows.push('<row r="' + i + '" ht="' + points + '" customHeight="1">' + cells.join('') + '</row>');
  }
  function lines(text, width) {
    return String(text)
      .split(/\r\n?|\n/)
      .reduce((n, line) => n + Math.max(1, Math.ceil(Array.from(line).length / width)), 0);
  }
  row(1, 27, group('A', 'E', 1, tag, '세부 예산표    /    버전 ' + (d.version || 1)));
  row(2, 18 + 30 * lines(d.title, 29), group('A', 'E', 2, title, d.title));
  for (const [i, key, val] of [
    [3, '일시', d.date + '  ' + d.time],
    [4, '장소', d.place],
    [5, '접수 방법', d.registration],
  ]) {
    row(
      i,
      Math.min(405, 13 + 17 * lines(val, 31)),
      cell('A' + i, label, key),
      group('B', 'E', i, normal, val),
    );
  }
  row(
    6,
    32,
    cell('A6', label, '정원'),
    group('B', 'C', 6, people, d.capacity),
    cell('D6', label, '예산 한도'),
    cell('E6', limit, d.budget),
  );
  row(
    7,
    29,
    group('A', 'E', 7, note, '파란색 숫자를 수정하면 금액과 잔액이 다시 계산됩니다. 금액 단위는 원입니다.'),
  );
  row(8, 28, ...['항목', '단위', '수량', '단가', '금액'].map((v, i) => cell('ABCDE'[i] + 8, head, v)));
  const first = 9;
  d.items.forEach((entry, idx) => {
    const r = first + idx;
    const height = Math.min(405, 14 + 17 * Math.max(lines(entry.name, 11), lines(entry.unit, 4)));
    row(
      r,
      height,
      cell('A' + r, item, entry.name),
      cell('B' + r, unit, entry.unit),
      cell('C' + r, count, entry.quantity),
      cell('D' + r, count, entry.price),
      cell('E' + r, amount, entry.quantity * entry.price, 'C' + r + '*D' + r),
    );
  });
  const sum = first + d.items.length,
    last = sum - 1,
    diff = sum + 1,
    over = sum + 2,
    each = sum + 3;
  row(
    sum,
    33,
    group('A', 'D', sum, totalLabel, '계획 금액 합계'),
    cell('E' + sum, totalMoney, total, 'SUM(E' + first + ':E' + last + ')'),
  );
  row(diff, 30, group('A', 'D', diff, sumLabel, '잔액'), cell('E' + diff, sumMoney, balance, '$E$6-E' + sum));
  row(
    over,
    30,
    cell('A' + over, sumLabel, '초과액'),
    group(
      'B',
      'D',
      over,
      status,
      excess ? '한도 초과' : '한도 이내',
      'IF(E' + over + '>0,"한도 초과","한도 이내")',
    ),
    cell('E' + over, sumMoney, excess, 'MAX(0,-E' + diff + ')'),
  );
  row(
    each,
    30,
    group('A', 'D', each, sumLabel, '1인당 금액    /    정원 기준, 원 단위 반올림'),
    cell('E' + each, sumMoney, perPerson, 'IF($B$6>0,ROUND(E' + sum + '/$B$6,0),0)'),
  );
  const rule = (ref, op, i) =>
    '<conditionalFormatting sqref="' +
    ref +
    '"><cfRule type="cellIs" dxfId="0" priority="' +
    i +
    '" operator="' +
    op +
    '"><formula>0</formula></cfRule></conditionalFormatting>';
  const validation = (range, min, max) =>
    '<dataValidation type="whole" operator="between" allowBlank="0" errorStyle="stop" showErrorMessage="1" ' +
    'errorTitle="입력값 확인" error="' +
    min +
    ' 이상 ' +
    max +
    ' 이하의 정수를 입력하세요." sqref="' +
    range +
    '"><formula1>' +
    min +
    '</formula1><formula2>' +
    max +
    '</formula2></dataValidation>';
  const frozen = headerHeight > 280 ? 1 : 8;
  const sheet =
    '<worksheet xmlns="' +
    ns +
    '"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    '<dimension ref="A1:E' +
    each +
    '"/><sheetViews><sheetView showGridLines="0" workbookViewId="0">' +
    '<pane ySplit="' +
    frozen +
    '" topLeftCell="A' +
    (frozen + 1) +
    '" activePane="bottomLeft" state="frozen"/>' +
    '<selection pane="bottomLeft" activeCell="C9" sqref="C9"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="21"/><cols>' +
    [29, 12, 13, 21, 25]
      .map((w, i) => '<col min="' + (i + 1) + '" max="' + (i + 1) + '" width="' + w + '" customWidth="1"/>')
      .join('') +
    '</cols><sheetData>' +
    rows.join('') +
    '</sheetData><mergeCells count="' +
    merges.length +
    '">' +
    merges.map((ref) => '<mergeCell ref="' + ref + '"/>').join('') +
    '</mergeCells>' +
    rule('E' + diff, 'lessThan', 1) +
    rule('E' + over, 'greaterThan', 2) +
    '<conditionalFormatting sqref="B' +
    over +
    ':D' +
    over +
    '"><cfRule type="expression" dxfId="0" priority="3">' +
    '<formula>$E$' +
    over +
    '&gt;0</formula></cfRule></conditionalFormatting>' +
    '<dataValidations count="2">' +
    validation('B6 C9:C' + last, 1, 999999) +
    validation('E6 D9:D' + last, 0, 999999999999) +
    '</dataValidations>' +
    '<printOptions horizontalCentered="1"/><pageMargins left="0.42" right="0.42" top="0.52" bottom="0.62" header="0.25" footer="0.27"/>' +
    '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>' +
    '<headerFooter><oddFooter>&amp;L세부 예산표&amp;R&amp;P / &amp;N</oddFooter></headerFooter></worksheet>';
  const workbook =
    '<workbook xmlns="' +
    ns +
    '" xmlns:r="' +
    rel +
    '">' +
    '<bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="예산표" sheetId="1" r:id="rId1"/></sheets>' +
    '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">예산표!$A$1:$E$' +
    each +
    '</definedName>' +
    '<definedName name="_xlnm.Print_Titles" localSheetId="0">예산표!$8:$8</definedName></definedNames>' +
    '<calcPr calcId="191029" calcMode="auto" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>';
  return ieumOfficePackage('xl', [
    ['workbook.xml', 'officeDocument', 'spreadsheetml.sheet.main', workbook],
    ['worksheets/sheet1.xml', 'worksheet', 'spreadsheetml.worksheet', sheet],
    ['styles.xml', 'styles', 'spreadsheetml.styles', stylesXml],
  ]);
}
