// Browser + Worker, using shared/documents.js. The slide grid is in points.
// Only authored fields are used. In particular, the request, sources and
// recipients are not part of the downloadable presentation.
function makePresentation(d, reportSlides = null) {
  const budget = reportSlides ? null : ieumOfficeBudget(d);
  for (const key of reportSlides ? [] : [
    'title',
    'place',
    'date',
    'time',
    'registration',
    'purpose',
    'audience',
    'schedule',
    'preparation',
    'manager',
  ]) {
    if (typeof d[key] !== 'string' || !d[key].trim())
      throw Error('발표 자료에 필요한 행사 정보와 운영계획을 입력하세요.');
  }
  const esc = ieumOfficeEscape;
  const num = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const capacity = num(d.capacity) + '명';
  const date = d.date + '   ' + d.time;
  const version = Number.isSafeInteger(d.version) && d.version > 0 ? d.version : 1;
  const ink = '10343B',
    teal = '007466',
    mint = '8AE9CD',
    gold = 'FFBE62';
  const white = 'FFFFFF',
    pale = 'E2F6EF',
    muted = '48676A',
    line = 'C5DAD6';
  const emu = (pt) => Math.round(pt * 12700);
  const xy = (x, y, w, h) => `<a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/>`;
  const fill = (value) => `<a:solidFill><a:srgbClr val="${value}"/></a:solidFill>`;
  const fonts = '<a:latin typeface="Arial"/><a:ea typeface="맑은 고딕"/><a:cs typeface="Arial"/>';
  const lead = (size) => Math.ceil(size * 1.38);
  const flat = (text) =>
    String(text ?? '')
      .trim()
      .replace(/[\r\n\t]+/g, ' ');

  // DrawingML has no portable font metrics. Reserve a full em for Hangul,
  // estimate Latin advances conservatively and wrap before paginating. Keep
  // combining marks, variation selectors and joined emoji on the same line.
  function wrapped(text, width, size) {
    const lines = [];
    // Decomposed Korean from clipboard/file names must never be split
    // between the initial consonant, vowel and final consonant.
    for (const paragraph of String(text ?? '')
      .normalize('NFC')
      .replaceAll('\t', '  ')
      .split(/\r\n?|\n/)) {
      const glyphs = [];
      for (const char of paragraph.trim()) {
        const last = glyphs.at(-1);
        if (last && (/^[\p{Mark}\u200d\u{1f3fb}-\u{1f3ff}]$/u.test(char) || last.text.endsWith('\u200d'))) {
          last.text += char;
          continue;
        }
        const em = /[ iIl.,!|]/.test(char)
          ? 0.39
          : /[0-9a-z]/.test(char) && !/[mw]/.test(char)
            ? 0.64
            : /[A-Z]/.test(char) && !/[MW]/.test(char)
              ? 0.8
              : 1.05;
        glyphs.push({ text: char, width: em * size });
      }
      for (let i = 0; i < glyphs.length; ) {
        let j = i,
          advance = 0,
          space = -1;
        while (j < glyphs.length && advance + glyphs[j].width <= width - 5) {
          advance += glyphs[j].width;
          if (glyphs[j].text === ' ') space = j;
          j++;
        }
        if (j < glyphs.length && space - i >= (j - i) * 0.54) j = space + 1;
        j = Math.max(i + 1, j);
        const value = glyphs.slice(i, j).map((g) => g.text).join('');
        if (value.trim()) lines.push(reportSlides ? value : value.trim());
        i = j;
      }
    }
    return lines.length ? lines : [''];
  }

  // Minimize page count first, then distribute spare room evenly so a short
  // final page does not contain just one isolated item.
  function pages(rows, limit) {
    const costs = [{ count: 0, slack: 0 }];
    for (let end = 1; end <= rows.length; end++) {
      let room = limit;
      for (let i = end - 1; i >= 0; i--) {
        room -= rows[i].height;
        if (room < 0) break;
        const count = costs[i].count + 1,
          slack = costs[i].slack + room * room;
        const best = costs[end];
        if (!best || count < best.count || (count === best.count && slack < best.slack))
          costs[end] = { count, slack, start: i };
      }
      if (!costs[end]) throw Error('발표 자료 한 페이지에 담기 어려운 항목이 있습니다.');
    }
    const out = [];
    for (let end = rows.length; end > 0; end = costs[end].start) out.push(rows.slice(costs[end].start, end));
    return out.reverse();
  }
  function chunks(lines, limit) {
    const length = Math.ceil(lines.length / Math.ceil(lines.length / limit));
    const out = [];
    for (let i = 0; i < lines.length; i += length) out.push(lines.slice(i, i + length));
    return out;
  }
  function paragraphs(values, size, color, bold, align) {
    return (Array.isArray(values) ? values : [values])
      .map(
        (value) =>
          `<a:p><a:pPr algn="${align}"><a:lnSpc><a:spcPts val="${lead(size) * 100}"/></a:lnSpc>` +
          '<a:spcBef><a:spcPts val="0"/></a:spcBef><a:spcAft><a:spcPts val="0"/></a:spcAft><a:buNone/></a:pPr>' +
          `<a:r><a:rPr lang="ko-KR" sz="${size * 100}" b="${bold ? 1 : 0}">${fill(color)}${fonts}</a:rPr>` +
          `<a:t>${esc(value)}</a:t></a:r></a:p>`,
      )
      .join('');
  }

  const slides = [];
  let slide, id;
  function begin(name, bg = white) {
    slide = { name, bg, shapes: [] };
    slides.push(slide);
    id = 1;
  }
  function shape(name, x, y, w, h, paint, tx = '', geometry = 'rect') {
    const geom = geometry.startsWith('<')
      ? geometry
      : `<a:prstGeom prst="${geometry}"><a:avLst/></a:prstGeom>`;
    slide.shapes.push(
      `<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="${esc(name)}"/><p:cNvSpPr${tx ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr>` +
        `<p:spPr><a:xfrm>${xy(x, y, w, h)}</a:xfrm>${geom}${paint}<a:ln><a:noFill/></a:ln></p:spPr>${tx}</p:sp>`,
    );
  }
  function text(name, x, y, w, h, value, size = 18, color = ink, bold = false, align = 'l') {
    shape(
      name,
      x,
      y,
      w,
      h,
      '<a:noFill/>',
      '<p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" anchor="ctr"><a:normAutofit/></a:bodyPr><a:lstStyle/>' +
        paragraphs(value, size, color, bold, align) +
        '</p:txBody>',
    );
  }
  const rect = (x, y, w, h, c) => shape('구분선', x, y, w, h, fill(c));
  const dot = (x, y, w, c) => shape('원', x, y, w, w, fill(c), '', 'ellipse');
  // Editable quarter-rings. Rotate the control points, keeping the shape's
  // bounding box exact even when opened by a different drawing engine.
  function arc(x, y, w, c, rotation) {
    function pt(a, b) {
      for (let i = 0; i < rotation; i++) [a, b] = [100 - b, a];
      return `<a:pt x="${a}" y="${b}"/>`;
    }
    shape(
      '연결 고리',
      x,
      y,
      w,
      w,
      fill(c),
      '',
      '<a:custGeom><a:avLst/><a:gdLst/><a:ahLst/><a:cxnLst/><a:rect l="0" t="0" r="r" b="b"/>' +
        '<a:pathLst><a:path w="100" h="100"><a:moveTo>' +
        pt(0, 0) +
        '</a:moveTo>' +
        '<a:cubicBezTo>' +
        pt(55, 0) +
        pt(100, 45) +
        pt(100, 100) +
        '</a:cubicBezTo>' +
        '<a:lnTo>' +
        pt(50, 100) +
        '</a:lnTo><a:cubicBezTo>' +
        pt(50, 72) +
        pt(28, 50) +
        pt(0, 50) +
        '</a:cubicBezTo><a:close/></a:path></a:pathLst></a:custGeom>',
    );
  }
  function ribbon(x, y, w, dark) {
    arc(x, y, w, dark ? mint : teal, 3);
    arc(x + w, y, w, dark ? mint : teal, 0);
    arc(x + w, y + w, w, gold, 1);
    arc(x, y + w, w, dark ? '18887C' : ink, 3);
    arc(x, y + 2 * w, w, dark ? '18887C' : ink, 2);
    arc(x + w, y + 2 * w, w, dark ? mint : teal, 1);
  }
  function header(label, index, count, narrow = false) {
    begin(label);
    rect(48, 37, 32, 5, teal);
    text('장 제목', 48, 47, narrow ? 400 : 600, 51, label, 32, ink, true);
    if (count > 1)
      text('이어지는 장', narrow ? 475 : 760, 53, 145, 36, `${index + 1} / ${count}`, 15, muted, false, 'r');
  }
  function footer(narrow = false) {
    const end = narrow ? 620 : 912;
    rect(48, 484, end - 48, 1, line);
    text('자료 구분', 48, 491, 260, 30, '운영계획   /   v' + version, 13, muted, true);
    text('쪽 번호', end - 80, 491, 80, 30, String(slides.length).padStart(2, '0'), 14, teal, true, 'r');
  }
  function cover() {
    begin('운영계획', ink);
    ribbon(610, 45, 150, true);
    rect(52, 56, 36, 6, mint);
    text('자료 구분', 52, 72, 450, 40, '운영계획', 21, mint, true);
    let size = 56,
      title;
    for (; size >= 20; size -= 2) {
      title = wrapped(flat(d.title), 526, size);
      if (title.length * lead(size) <= 240) break;
    }
    if (size < 20) throw Error('발표 자료의 행사명을 줄여 주세요.');
    text('행사명', 49, 123, 533, 247, title, size, white, true);
    text('행사 일시', 52, 408, 520, 40, date, 23, white, true);
    const place = wrapped(flat(d.place), 520, 18);
    if (place.length === 1) text('행사 장소', 52, 449, 520, 36, place, 18, mint);
  }
  function section(label, data, last = false) {
    const rows = data.flatMap(([name, value, size]) => {
      const lines = wrapped(value, 567, size);
      return chunks(lines, Math.floor(292 / lead(size))).map((part, i) => ({
        name: name + (i ? ' · 계속' : ''),
        part,
        size,
        height: 49 + lead(size) * part.length,
      }));
    });
    const groups = pages(rows, 355);
    groups.forEach((group, i) => {
      header(label, i, groups.length, true);
      rect(668, 0, 292, 540, last ? pale : ink);
      ribbon(744, 39, 70, !last);
      const fg = last ? ink : white,
        accent = last ? teal : mint;
      text('정원 표시', 716, 263, 189, 30, '정원', 16, accent, true);
      text('정원', 714, 296, 219, 65, capacity, d.capacity > 9999 ? 36 : 44, fg, true);
      rect(716, 383, 192, 1, last ? 'B6D9CF' : '41666B');
      text('날짜', 716, 404, 205, 37, d.date, 21, fg, true);
      text('시작 시각', 716, 442, 188, 40, d.time, 23, fg, true);
      const used = group.reduce((n, r) => n + r.height, 0);
      const gap = Math.min(42, (355 - used) / (group.length + 1));
      let top = 109 + gap;
      for (const row of group) {
        text('항목', 49, top, 560, 26, row.name, 15, teal, true);
        text(row.name, 48, top + 30, 572, row.height - 47, row.part, row.size, ink, row.size >= 23);
        top += row.height + gap;
      }
      footer(true);
    });
  }

  function schedule() {
    const rows = [];
    let sequence = 0;
    for (const source of d.schedule.split(/\r\n?|\n/)) {
      const entry = source.trim();
      if (!entry) continue;
      const m = /^(\d{1,2}:\d{2}(?:\s*[-~–—]\s*\d{1,2}:\d{2})?)\s+(.+)$/.exec(entry);
      sequence++;
      const stamp = m ? m[1].replaceAll(/\s/g, '') : String(sequence).padStart(2, '0');
      const parts = chunks(wrapped(m ? m[2] : entry, 674, 20), 10);
      for (const [i, part] of parts.entries())
        rows.push({ time: i ? '계속' : stamp, part, height: 18 + part.length * lead(20) });
    }
    const prep = [
      ['준비 사항', d.preparation],
      ['담당', d.manager],
    ].map(([name, v]) => ({ name, part: wrapped(v, 675, 17) }));
    const extra = prep.reduce((n, r) => n + 10 + lead(17) * r.part.length, 34);
    const used = rows.reduce((n, r) => n + r.height, 0);
    const combine = used + extra <= 355;
    const groups = pages(rows, 355);
    groups.forEach((group, i) => {
      header(combine ? '운영 순서와 준비 사항' : '운영 순서', i, groups.length);
      const body = group.reduce((n, r) => n + r.height, 0);
      const gap = Math.min(38, (355 - body - (combine ? extra : 0)) / group.length);
      let y = 112;
      const height = body + gap * group.length,
        first = group[0],
        end = group.at(-1);
      const start = y + (first.height + gap) / 2;
      if (group.length > 1) rect(198, start, 2, height - (first.height + end.height) / 2 - gap, line);
      for (const row of group) {
        const h = row.height + gap;
        dot(192, y + h / 2 - 7, 14, teal);
        text('시간 또는 순서', 48, y, 130, h, row.time, row.time.length > 7 ? 17 : 23, teal, true);
        text('진행 내용', 227, y, 685, h, row.part, 20, ink, true);
        y += h;
      }
      if (combine) {
        y = 473 - extra;
        rect(48, y, 864, 1, line);
        y += 17;
        for (const row of prep) {
          const h = 10 + lead(17) * row.part.length;
          text('항목', 48, y, 132, h, row.name, 16, teal, true);
          text(row.name, 227, y, 685, h, row.part, 17);
          y += h;
        }
      }
      footer();
    });
    if (!combine)
      section('운영 준비', [
        ['준비 사항', d.preparation, 20],
        ['담당', d.manager, 20],
      ]);
  }

  // A native DrawingML table lets users edit cells, insert rows and resize
  // columns in Impress/PowerPoint. Amounts describe the saved input version.
  function expenses() {
    const widths = [233, 101, 160, 177, 193];
    const size = 15;
    const rows = d.items.map((item) => {
      const cells = [
        flat(item.name),
        num(item.quantity),
        flat(item.unit),
        num(item.price),
        num(item.quantity * item.price),
      ].map((v, i) => wrapped(v, widths[i] - 22, size));
      return { cells, height: Math.max(42, 18 + lead(size) * Math.max(...cells.map((c) => c.length))) };
    });
    const groups = pages(rows, 232);
    groups.forEach((group, index) => {
      header('세부 예산', index, groups.length);
      const totals = [
        ['예산 한도', d.budget],
        ['합계', budget.total],
        budget.excess ? ['초과액', budget.excess] : ['잔액', budget.balance],
        ['1인당 금액', budget.perPerson],
      ];
      totals.forEach(([k, n], i) => {
        const x = 48 + i * 218,
          value = num(n) + '원';
        text('금액 구분', x, 110, 207, 26, k, 15, muted, true);
        text(k, x, 136, 207, 43, value, value.length > 13 ? 19 : 23, i === 1 ? teal : ink, true);
      });
      const head = { cells: ['항목', '수량', '단위', '단가 (원)', '금액 (원)'], height: 41 };
      const table = [head, ...group],
        totalHeight = table.reduce((n, r) => n + r.height, 0);
      const cell = (lines, j, i) => {
        const color = i === 0 ? white : j === 4 ? teal : ink;
        const bg = i === 0 ? ink : i % 2 ? 'F0F7F5' : 'FFFFFF';
        const border = ['L', 'R', 'T', 'B']
          .map((side) => `<a:ln${side} w="0"><a:noFill/></a:ln${side}>`)
          .join('');
        const align = j === 0 ? 'l' : j === 2 ? 'ctr' : 'r';
        return (
          '<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>' +
          paragraphs(lines, size, color, i === 0 || j === 4, align) +
          '</a:txBody>' +
          `<a:tcPr marL="127000" marR="127000" marT="25400" marB="25400" anchor="ctr">${border}${fill(bg)}</a:tcPr></a:tc>`
        );
      };
      const grid = widths.map((w) => `<a:gridCol w="${emu(w)}"/>`).join('');
      const body = table
        .map((r, i) => `<a:tr h="${emu(r.height)}">${r.cells.map((v, j) => cell(v, j, i)).join('')}</a:tr>`)
        .join('');
      slide.shapes.push(
        `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++id}" name="세부 예산표"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>` +
          `<p:xfrm>${xy(48, 194, 864, totalHeight)}</p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
          `<a:tbl><a:tblPr firstRow="1"/><a:tblGrid>${grid}</a:tblGrid>${body}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`,
      );
      rect(48, 194 + totalHeight, 864, 1, line);
      footer();
    });
  }
  if (reportSlides) {
    reportSlides({ begin, text, rect, ribbon, wrapped, lead, pages, chunks, ink, teal, gold, mint, white, muted, line });
    return ieumPresentationPackage(slides, ink, teal, mint, gold, fonts);
  }
  cover();
  section('행사 개요', [
    ['목적', d.purpose, 24],
    ['대상', d.audience, 20],
    ['장소', d.place, 20],
  ]);
  schedule();
  expenses();
  const info = [['신청 방법', d.registration, 24]];
  if (d.notice?.trim()) info.push(['참가자 안내', d.notice, 20]);
  info.push(['장소', d.place, 20]);
  section('참가 안내', info, true);
  return ieumPresentationPackage(slides, ink, teal, mint, gold, fonts);
}

// A single blank master/layout pair keeps every drawing and table on its
// own slide, selectable without editing the master. All links are internal.
function ieumPresentationPackage(slides, ink, teal, mint, gold, fonts) {
  const ns = 'http://schemas.openxmlformats.org/';
  const rel = ns + 'officeDocument/2006/relationships';
  const namespaces = `xmlns:a="${ns}drawingml/2006/main" xmlns:p="${ns}presentationml/2006/main" xmlns:r="${rel}"`;
  const files = [],
    types = [];
  const encoder = new TextEncoder();
  function part(name, body, type) {
    files.push({
      name,
      data: encoder.encode('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body),
    });
    if (type)
      types.push(
        `<Override PartName="/${name}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`,
      );
  }
  function relationships(path, links) {
    const xml = links
      .map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${rel}/${type}" Target="${target}"/>`)
      .join('');
    part(path, `<Relationships xmlns="${ns}package/2006/relationships">${xml}</Relationships>`);
  }
  const tree =
    '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>' +
    '<p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
  const bare = '<p:cSld>' + tree + '</p:spTree></p:cSld>';
  const scheme = '<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>';
  const deck = 'presentationml.';
  relationships('_rels/.rels', [['officeDocument', 'ppt/presentation.xml']]);
  const ids = slides.map((s, i) => `<p:sldId id="${i + 256}" r:id="rId${i + 2}"/>`).join('');
  part(
    'ppt/presentation.xml',
    `<p:presentation ${namespaces}>` +
      '<p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst>' +
      `<p:sldIdLst>${ids}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000" type="screen16x9"/>` +
      '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>',
    deck + 'presentation.main',
  );
  relationships('ppt/_rels/presentation.xml.rels', [
    ['slideMaster', 'slideMasters/slideMaster1.xml'],
    ...slides.map((s, i) => ['slide', `slides/slide${i + 1}.xml`]),
  ]);
  part(
    'ppt/slideMasters/slideMaster1.xml',
    `<p:sldMaster ${namespaces}>${bare}` +
      '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>' +
      '<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>',
    deck + 'slideMaster',
  );
  relationships('ppt/slideMasters/_rels/slideMaster1.xml.rels', [
    ['slideLayout', '../slideLayouts/slideLayout1.xml'],
    ['theme', '../theme/theme1.xml'],
  ]);
  part(
    'ppt/slideLayouts/slideLayout1.xml',
    `<p:sldLayout ${namespaces} type="blank" preserve="1">${bare}${scheme}</p:sldLayout>`,
    deck + 'slideLayout',
  );
  relationships('ppt/slideLayouts/_rels/slideLayout1.xml.rels', [
    ['slideMaster', '../slideMasters/slideMaster1.xml'],
  ]);
  const colors = {
    dk1: ink,
    lt1: 'FFFFFF',
    dk2: '174F59',
    lt2: 'E2F6EF',
    accent1: teal,
    accent2: gold,
    accent3: mint,
    accent4: '237E98',
    accent5: 'D77156',
    accent6: '52677A',
    hlink: '00699C',
    folHlink: '7A5294',
  };
  const palette = Object.entries(colors)
    .map(([key, val]) => `<a:${key}><a:srgbClr val="${val}"/></a:${key}>`)
    .join('');
  const themeFonts = fonts + '<a:font script="Hang" typeface="맑은 고딕"/>';
  const solid = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>';
  const stroke = [6350, 12700, 19050]
    .map((n) => `<a:ln w="${n}">${solid}<a:prstDash val="solid"/></a:ln>`)
    .join('');
  part(
    'ppt/theme/theme1.xml',
    `<a:theme xmlns:a="${ns}drawingml/2006/main" name="이음"><a:themeElements>` +
      `<a:clrScheme name="이음">${palette}</a:clrScheme><a:fontScheme name="이음"><a:majorFont>${themeFonts}</a:majorFont>` +
      `<a:minorFont>${themeFonts}</a:minorFont></a:fontScheme><a:fmtScheme name="이음"><a:fillStyleLst>${solid.repeat(3)}</a:fillStyleLst>` +
      `<a:lnStyleLst>${stroke}</a:lnStyleLst><a:effectStyleLst>${'<a:effectStyle><a:effectLst/></a:effectStyle>'.repeat(3)}</a:effectStyleLst>` +
      `<a:bgFillStyleLst>${solid.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`,
    'theme',
  );
  slides.forEach((s, i) => {
    part(
      `ppt/slides/slide${i + 1}.xml`,
      `<p:sld ${namespaces}><p:cSld name="${s.name}">` +
        `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="${s.bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>` +
        tree +
        s.shapes.join('') +
        '</p:spTree></p:cSld>' +
        scheme +
        '</p:sld>',
      deck + 'slide',
    );
    relationships(`ppt/slides/_rels/slide${i + 1}.xml.rels`, [
      ['slideLayout', '../slideLayouts/slideLayout1.xml'],
    ]);
  });
  part(
    '[Content_Types].xml',
    `<Types xmlns="${ns}package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      types.join('') +
      '</Types>',
  );
  return makeZip(files);
}
