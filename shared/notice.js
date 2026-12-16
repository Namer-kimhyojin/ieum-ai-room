// Both the A4 PDF and PNG poster use the same original, self-contained
// Hangul outlines. In a PDF each syllable is one searchable Type 3 glyph.
function noticeTypeface(format = '참가 안내문 PDF') {
  const initials = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ';
  const vowels = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  const finals = ' ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ';
  const pairs = {
    ㄲ: 'ㄱㄱ',
    ㄳ: 'ㄱㅅ',
    ㄵ: 'ㄴㅈ',
    ㄶ: 'ㄴㅎ',
    ㄸ: 'ㄷㄷ',
    ㄺ: 'ㄹㄱ',
    ㄻ: 'ㄹㅁ',
    ㄼ: 'ㄹㅂ',
    ㄽ: 'ㄹㅅ',
    ㄾ: 'ㄹㅌ',
    ㄿ: 'ㄹㅍ',
    ㅀ: 'ㄹㅎ',
    ㅃ: 'ㅂㅂ',
    ㅄ: 'ㅂㅅ',
    ㅆ: 'ㅅㅅ',
    ㅉ: 'ㅈㅈ',
  };
  // The 1,000-unit design grid has its origin at the top, baseline at 800.
  function glyph(char, bold, width) {
    const weight = bold ? 93 : 68;
    let out = width + ' 0 0 -170 ' + width + ' 850 d1\n2 J 1 j\n';
    const point = (x, y) => Math.round(x) + ' ' + Math.round(800 - y);
    const pen = (w) => {
      out += Math.round(w) + ' w\n';
    };
    function line(...p) {
      for (let i = 0; i < p.length; i += 2) out += point(p[i], p[i + 1]) + (i ? ' l ' : ' m ');
      out += 'S\n';
    }
    function oval(x, y, w, h, fill = false) {
      const a = w * 0.552285,
        b = h * 0.552285;
      out +=
        point(x + w, y) +
        ' m ' +
        point(x + w, y + b) +
        ' ' +
        point(x + a, y + h) +
        ' ' +
        point(x, y + h) +
        ' c ' +
        point(x - a, y + h) +
        ' ' +
        point(x - w, y + b) +
        ' ' +
        point(x - w, y) +
        ' c ' +
        point(x - w, y - b) +
        ' ' +
        point(x - a, y - h) +
        ' ' +
        point(x, y - h) +
        ' c ' +
        point(x + a, y - h) +
        ' ' +
        point(x + w, y - b) +
        ' ' +
        point(x + w, y) +
        ' c ' +
        (fill ? 'f' : 'S') +
        '\n';
    }
    function consonant(c, x, y, r, b) {
      const w = r - x,
        h = b - y,
        mid = x + w / 2,
        cy = y + h / 2;
      if (pairs[c]) {
        const gap = Math.min(74, w * 0.14);
        consonant(pairs[c][0], x, y, mid - gap, b);
        consonant(pairs[c][1], mid + gap, y, r, b);
        return;
      }
      const bar = (z) => line(x, z, r, z);
      const stem = (p) => line(p, y, p, b);
      const thin = 'ㅊㅎ'.includes(c) ? 0.19 : 'ㅂㅌㄹㅍ'.includes(c) ? 0.31 : 0.42;
      const narrow = 'ㄱㄴㄷ'.includes(c) ? 0.56 : 'ㅂㅅㅈ'.includes(c) ? 0.39 : 0.32;
      pen(Math.min(weight, w * narrow, h * thin));
      switch (c) {
        case 'ㄱ':
          line(x, y, r, y, r, b);
          break;
        case 'ㄴ':
          line(x, y, x, b, r, b);
          break;
        case 'ㄷ':
          line(r, y, x, y, x, b, r, b);
          break;
        case 'ㄹ':
          line(x, y, r, y, r, cy, x, cy, x, b, r, b);
          break;
        case 'ㅁ':
          line(x, y, r, y, r, b, x, b, x, y);
          break;
        case 'ㅂ':
          line(x, y, x, b, r, b, r, y);
          bar(cy);
          break;
        case 'ㅇ':
          oval(mid, cy, w / 2, h / 2);
          break;
        case 'ㅊ':
          line(x + w * 0.27, y, r - w * 0.27, y);
          y += h * 0.27;
        // fall through
        case 'ㅈ':
          bar(y);
        // fall through
        case 'ㅅ': {
          const fork = y + (b - y) * 0.31;
          out +=
            point(mid, y) +
            ' m ' +
            point(mid, fork) +
            ' ' +
            point(mid, y + (b - y) * 0.59) +
            ' ' +
            point(x, b) +
            ' c S\n';
          out +=
            point(mid, fork) +
            ' m ' +
            point(mid + w * 0.09, y + (b - y) * 0.62) +
            ' ' +
            point(r - w * 0.2, b - (b - y) * 0.1) +
            ' ' +
            point(r, b) +
            ' c S\n';
          break;
        }
        case 'ㅋ':
          line(x, y, r, y, r, b);
          bar(cy);
          break;
        case 'ㅌ':
          line(r, y, x, y, x, b, r, b);
          bar(cy);
          break;
        case 'ㅍ':
          bar(y);
          bar(b);
          stem(x + w * 0.2);
          stem(r - w * 0.2);
          break;
        case 'ㅎ':
          line(x + w * 0.27, y, r - w * 0.27, y);
          bar(y + h * 0.28);
          oval(mid, y + h * 0.77, w * 0.395, h * 0.23);
          break;
      }
    }
    function hangul(initial, v, tail) {
      const h = tail ? 501 : 840;
      const horizontal = 'ㅗㅛㅜㅠㅡ'.includes(v);
      const complex = 'ㅘㅙㅚㅝㅞㅟㅢ'.includes(v);
      const side = { ㅘ: 'ㅏ', ㅙ: 'ㅐ', ㅚ: 'ㅣ', ㅝ: 'ㅓ', ㅞ: 'ㅔ', ㅟ: 'ㅣ', ㅢ: 'ㅣ' }[v] || v;
      const left = 'ㅓㅔㅕㅖ'.includes(side);
      const twin = 'ㅐㅒㅔㅖ'.includes(side);
      const right = 'ㅏㅐㅑㅒ'.includes(side);
      const spine = twin ? (right ? 600 : 694) : right ? 719 : 826;
      const edge = horizontal ? 890 : spine - (left ? 265 : 155);
      if (horizontal || complex) {
        const base = { ㅘ: 'ㅗ', ㅙ: 'ㅗ', ㅚ: 'ㅗ', ㅝ: 'ㅜ', ㅞ: 'ㅜ', ㅟ: 'ㅜ', ㅢ: 'ㅡ' }[v] || v;
        const up = base === 'ㅗ' || base === 'ㅛ';
        const end = base === 'ㅡ' ? h * 0.62 : up ? h * 0.54 : h * 0.56;
        const x = 92,
          inset = (edge - x) * 0.105,
          mid = (x + edge) / 2;
        if (initial) consonant(initial, x + inset, tail ? 69 : 100, edge - inset, end);
        const y = up ? h * 0.99 : base === 'ㅡ' ? h * 0.95 : h * 0.79;
        const tip = up ? h * 0.775 : h * 1.075;
        pen(Math.min(weight, tail ? 76 : weight));
        line(x, y, edge, y);
        if (base === 'ㅜ' || base === 'ㅗ') line(mid, y, mid, tip);
        if (base === 'ㅛ' || base === 'ㅠ')
          for (const k of [-1, 1]) line(mid + k * 132, y, mid + k * 132, tip);
      } else if (initial) {
        consonant(initial, pairs[initial] ? 88 : 116, tail ? 84 : 143, edge, tail ? 430 : 677);
      }
      if (!horizontal) {
        const top = 45,
          p = initial ? spine : twin ? 394 : 506;
        const height = tail ? 513 : 865,
          mid = (top + height) * 0.47;
        pen(weight);
        line(p, top, p, height);
        if (twin) line(p + (right ? 251 : 201), top, p + (right ? 251 : 201), height);
        if (left || right) {
          const tip = p + (left ? -126 : twin ? 113 : 171);
          if ('ㅑㅒㅕㅖ'.includes(side)) for (const k of [-1, 1]) line(p, mid + k * 91, tip, mid + k * 91);
          else line(p, mid, tip, mid);
        }
      }
      if (tail) consonant(tail, 196, 628, 810, 869);
    }
    const code = char.charCodeAt(0) - 0xac00;
    if (code >= 0 && code < 11172)
      hangul(initials[Math.floor(code / 588)], vowels[Math.floor(code / 28) % 21], finals[code % 28].trim());
    else if (initials.includes(char) || finals.includes(char)) consonant(char, 168, 150, 832, 745);
    else if (vowels.includes(char)) hangul('', char, '');
    else {
      pen(weight * 0.85);
      const dot = (x, y, r) => oval(x, y, r, r, true);
      if (char >= '㉠' && char <= '㉭') {
        pen(53);
        oval(500, 425, 409, 409);
        consonant('ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ'[char.charCodeAt(0) - 0x3260], 297, 239, 703, 611);
        return out;
      }
      // Circled numbers are common in registration instructions and agendas.
      if (char >= '①' && char <= '⑳') {
        const digits = String(char.charCodeAt(0) - 0x245f);
        pen(53);
        oval(500, 425, 409, 409);
        const bars = [
          [0, 0, 1, 0],
          [1, 0, 1, 1],
          [1, 1, 1, 2],
          [0, 2, 1, 2],
          [0, 1, 0, 2],
          [0, 0, 0, 1],
          [0, 1, 1, 1],
        ];
        [...digits].forEach((digit, i) => {
          const x = digits.length === 1 ? 375 : 258 + i * 279,
            w = digits.length === 1 ? 250 : 205;
          if (digit === '1') line(x + w * 0.12, 319, x + w * 0.6, 233, x + w * 0.6, 620);
          else
            for (const k of [
              '012345',
              '',
              '01643',
              '01623',
              '5612',
              '05623',
              '056234',
              '012',
              '0123456',
              '012356',
            ][digit]) {
              const [u, v, t, s] = bars[k];
              line(x + w * u, 233 + v * 194, x + w * t, 233 + s * 194);
            }
        });
        return out;
      }
      switch (char) {
        case '·':
        case 'ㆍ':
        case '•':
          dot(width / 2, 446, char === '•' ? 120 : 72);
          break;
        case '…':
          for (const x of [190, 500, 810]) dot(x, 446, 53);
          break;
        case '–':
        case '—':
        case '−':
        case '－':
          line(92, 446, width - 92, 446);
          break;
        case '：':
          dot(225, 285, 60);
          dot(225, 669, 60);
          break;
        case '！':
          line(225, 96, 225, 533);
          dot(225, 746, 62);
          break;
        case '＋':
          line(130, 441, 870, 441);
          line(500, 71, 500, 811);
          break;
        case '±':
          line(180, 349, 820, 349);
          line(500, 80, 500, 620);
          line(180, 780, 820, 780);
          break;
        case '÷':
          line(150, 440, 850, 440);
          dot(500, 173, 69);
          dot(500, 707, 69);
          break;
        case '／':
          line(143, 851, 857, 58);
          break;
        case '〜':
        case '～':
          out += '105 335 m 339 751 639 -51 895 365 c S\n';
          break;
        case '（':
          out += '436 752 m 143 545 143 150 436 -56 c S\n';
          break;
        case '）':
          out += '120 752 m 413 545 413 150 120 -56 c S\n';
          break;
        case '［':
        case '］': {
          const x = char === '［' ? 176 : 364,
            t = width - x;
          line(t, 75, x, 75, x, 827, t, 827);
          break;
        }
        case '‘':
        case '“':
        case '’':
        case '”':
          for (const x of width < 480 ? [155] : [155, 390]) {
            const up = '‘“'.includes(char);
            dot(x, up ? 214 : 119, 55);
            line(x, up ? 208 : 132, x + (up ? 53 : -53), up ? 70 : 270);
          }
          break;
        case '×':
        case '※':
          line(224, 160, 776, 712);
          line(224, 712, 776, 160);
          if (char === '※')
            for (const [x, y] of [
              [500, 142],
              [500, 730],
              [187, 436],
              [813, 436],
            ])
              dot(x, y, 66);
          break;
        case '✓':
        case '✔':
          line(149, 454, 365, 701, 843, 153);
          break;
        case '○':
        case '●':
        case '◎':
          oval(500, 428, 326, 326, char === '●');
          if (char === '◎') oval(500, 428, 178, 178);
          break;
        case '◇':
        case '◆':
          out += '500 737 m 872 360 l 500 -17 l 128 360 l ' + (char === '◆' ? 'f' : 's') + '\n';
          break;
        case '♥':
        case '♡':
          out +=
            '500 555 m 720 923 1062 541 810 296 c 500 -2 l 190 296 l -62 541 280 923 500 555 c ' +
            (char === '♥' ? 'f' : 's') +
            '\n';
          break;
        case '☐':
        case '☑':
          out += '124 -3 752 752 re S\n';
          if (char === '☑') line(263, 458, 433, 620, 726, 246);
          break;
        case '☎':
        case '☏':
          out +=
            '65 454 m 41 790 959 790 935 454 c 722 421 l 701 548 l 299 548 l 278 421 l ' +
            (char === '☎' ? 'f' : 's') +
            '\n';
          line(194, 745, 194, 660, 365, 414, 635, 414, 806, 660, 806, 745, 194, 745);
          oval(500, 579, 84, 84);
          break;
        case '°':
          oval(215, 190, 121, 121);
          break;
        case '℃':
        case '℉':
          oval(179, 166, 100, 100);
          if (char === '℃') out += '891 576 m 812 765 377 766 377 367 c 377 -32 810 -23 891 161 c S\n';
          else {
            line(880, 118, 400, 118, 400, 761);
            line(400, 432, 808, 432);
          }
          break;
        case '㎡':
          line(117, 396, 117, 774);
          out +=
            '117 289 m 117 479 396 479 396 289 c 396 26 l S 396 289 m 396 479 675 479 675 289 c 675 26 l S\n';
          pen(47);
          out += '707 650 m 707 756 907 756 907 650 c 907 575 798 533 708 427 c 910 427 l S\n';
          break;
        case '□':
        case '■':
          out += '172 43 656 656 re ' + (char === '■' ? 'f' : 'S') + '\n';
          break;
        case '▲':
        case '△':
        case '▶':
        case '▷':
        case '▼':
        case '▽':
          out +=
            ('▶▷'.includes(char)
              ? '212 714 m 836 363 l 212 12 l '
              : '▲△'.includes(char)
                ? '500 695 m 850 64 l 150 64 l '
                : '500 35 m 850 671 l 150 671 l ') +
            ('▲▼▶'.includes(char) ? 'f' : 's') +
            '\n';
          break;
        case '★':
        case '☆':
          out +=
            '500 746 m 603 478 l 897 471 l 665 288 l 744 9 l 500 166 l 256 9 l 335 288 l 103 471 l 397 478 l ' +
            (char === '★' ? 'f' : 's') +
            '\n';
          break;
        case '←':
        case '→':
        case '↔': {
          line(120, 430, 880, 430);
          if (char !== '←') line(664, 199, 884, 430, 664, 661);
          if (char !== '→') line(336, 199, 116, 430, 336, 661);
          break;
        }
        case '↑':
        case '↓':
        case '↕':
          line(500, 72, 500, 824);
          if (char !== '↓') line(260, 288, 500, 72, 740, 288);
          if (char !== '↑') line(260, 608, 500, 824, 740, 608);
          break;
        case '⇒':
          line(134, 347, 736, 347);
          line(134, 557, 736, 557);
          line(600, 171, 882, 452, 600, 733);
          break;
        case '₩':
        case '￦':
          line(114, 112, 316, 754, 500, 201, 684, 754, 886, 112);
          line(92, 388, 908, 388);
          line(92, 543, 908, 543);
          break;
        case '〈':
        case '〉':
        case '《':
        case '》':
        case '「':
        case '」':
        case '『':
        case '』':
        case '【':
        case '】': {
          const open = '〈《「『【'.includes(char);
          const direction = open ? 1 : -1;
          const x = open ? 173 : width - 173;
          if ('〈〉《》'.includes(char)) {
            for (const n of '《》'.includes(char) ? [0, 196] : [0]) {
              const k = x + n * direction;
              line(k + direction * 203, 64, k, 454, k + direction * 203, 844);
            }
          } else {
            if ('【】'.includes(char)) pen(140);
            for (const n of '『』'.includes(char) ? [0, 132] : [0]) {
              const k = x + n * direction,
                y = open ? 73 + n : 830 - n;
              line(k + direction * 259, y, k, y, k, y + direction * ('【】'.includes(char) ? 742 : 514));
            }
          }
          break;
        }
        case '，':
        case '、':
          line(99, 598, 275, 784);
          break;
        case '。':
          oval(177, 708, 97, 97);
          break;
        case '　':
        case '\u00a0':
          break;
        default:
          throw new Error(
            format +
              '에서 지원하지 않는 문자입니다. ' +
              char +
              ' (U+' +
              char.codePointAt(0).toString(16).toUpperCase() +
              ')',
          );
      }
    }
    return out;
  }
  // Helvetica's public PDF Base-14 advances, indexed by WinAnsi code 32..126.
  // prettier-ignore
  const widths = [
    [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584],
    [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584],
  ];
  function advance(c, bold) {
    if (c >= ' ' && c <= '~') return widths[+bold][c.charCodeAt(0) - 32];
    if ('·ㆍ‘’\u00a0'.includes(c)) return 355;
    if ('•°、。，〈〉：！'.includes(c)) return 490;
    if ('“”（）［］'.includes(c)) return 556;
    if ('–《》「」『』【】'.includes(c)) return 665;
    return 1000;
  }
  return { glyph, advance };
}

function makeNoticePdf(d, reportPages = null) {
  const { glyph, advance } = noticeTypeface();
  const objects = ['', '']; // catalog and page tree
  const object = (data) => objects.push(data) + ' 0 R';
  const stream = (data) => object('<< /Length ' + data.length + ' >>\nstream\n' + data + '\nendstream');
  const hex = (n, digits = 2) => n.toString(16).padStart(digits, '0').toUpperCase();
  const fonts = [];
  const glyphs = new Map();
  function letter(c, bold) {
    const key = +bold + c;
    if (glyphs.has(key)) return glyphs.get(key);
    // Leave one em for non-ASCII WinAnsi letters to avoid depending on a
    // reader's exact accent metrics. Keep symbols with custom shapes separate.
    const latin =
      (c >= ' ' && c <= '~') || (c >= '¡' && c <= 'ý' && !['·', '°', '×', '÷', '±', '\u00ad'].includes(c));
    let font = fonts.find((f) => f.bold === bold && f.latin === latin && f.chars.length < 220);
    if (!font) {
      font = { bold, latin, chars: [], name: 'F' + fonts.length };
      fonts.push(font);
    }
    const val = { font: font.name, code: hex(latin ? c.charCodeAt(0) : 33 + font.chars.length) };
    font.chars.push({ char: c, code: val.code });
    glyphs.set(key, val);
    return val;
  }
  function fontObject({ name, latin, bold, chars }) {
    let map =
      '/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n' +
      '/CMapName /Ieum' +
      name +
      ' def\n/CMapType 2 def\n1 begincodespacerange\n<00> <FF>\nendcodespacerange\n';
    for (let i = 0; i < chars.length; i += 100) {
      const part = chars.slice(i, i + 100);
      map += part.length + ' beginbfchar\n';
      for (const { char, code } of part) map += '<' + code + '> <' + hex(char.charCodeAt(0), 4) + '>\n';
      map += 'endbfchar\n';
    }
    const unicode = stream(map + 'endcmap\nCMapName currentdict /CMap defineresource pop\nend\nend');
    const dict = '<< /Type /Font /ToUnicode ' + unicode;
    if (latin)
      return object(
        dict +
          ' /Subtype /Type1 /BaseFont /Helvetica' +
          (bold ? '-Bold' : '') +
          ' /Encoding /WinAnsiEncoding >>',
      );
    const procs = [],
      names = [],
      sizes = [];
    for (const { char, code } of chars) {
      const width = advance(char, bold),
        name = '/g' + code;
      procs.push(name + ' ' + stream(glyph(char, bold, width)));
      names.push(name);
      sizes.push(width);
    }
    return object(
      dict +
        ' /Subtype /Type3 /Name /' +
        name +
        ' /FontBBox [0 -170 1000 850] ' +
        '/FontMatrix [0.001 0 0 0.001 0 0] /Resources << >> /CharProcs << ' +
        procs.join(' ') +
        ' >> ' +
        '/FirstChar 33 /LastChar ' +
        (32 + chars.length) +
        ' /Widths [' +
        sizes.join(' ') +
        '] ' +
        '/Encoding << /Type /Encoding /Differences [33 ' +
        names.join(' ') +
        '] >> >>',
    );
  }

  // Keep word boundaries when possible and break long Hangul or URL runs
  // between glyphs. Full-width punctuation should not start a fresh line.
  function wrap(value, size, width, bold = false) {
    const lines = [];
    for (const paragraph of value
      .replace(/\r\n?/g, '\n')
      .replace(/\t/g, '    ')
      .normalize('NFC')
      .split('\n')) {
      const chars = Array.from(paragraph);
      if (!chars.length) lines.push('');
      for (let i = 0; i < chars.length; ) {
        let total = 0,
          j = i,
          space = i;
        for (; j < chars.length; j++) {
          total += (advance(chars[j], bold) * size) / 1000;
          if (total > width) break;
          if (chars[j] === ' ') space = j + 1;
        }
        if (j < chars.length) {
          if (space - i > (j - i) * 0.58) j = space;
          else if (
            ')]}）］〉》」』】,.:;?!。，、”’'.includes(chars[j]) ||
            '([{（［〈《「『【“‘'.includes(chars[j - 1])
          )
            j--;
        }
        j = Math.max(i + 1, j);
        lines.push(chars.slice(i, j).join(''));
        i = j;
      }
    }
    return lines;
  }

  const ink = '0.043 0.157 0.219',
    teal = '0.008 0.392 0.361',
    light = '0.793 0.856 0.861';
  const pages = [];
  let page = '',
    y = 0;
  const num = (n) => Math.round(n * 100) / 100;
  function text(value, x, top, size, bold = false, color = ink) {
    if (!value) return;
    let active = '',
      run = '';
    page += 'q ' + color + ' rg ' + color + ' RG BT 1 0 0 1 ' + num(x) + ' ' + num(842 - top) + ' Tm ';
    for (const c of value) {
      const { font, code } = letter(c, bold);
      if (font !== active) {
        if (run) page += '<' + run + '> Tj ';
        page += '/' + font + ' ' + size + ' Tf ';
        run = '';
        active = font;
      }
      run += code;
    }
    page += '<' + run + '> Tj ET Q\n';
  }
  function rect(x, top, w, h, color) {
    page += color + ' rg ' + num(x) + ' ' + num(842 - top - h) + ' ' + num(w) + ' ' + num(h) + ' re f\n';
  }
  // A sun rising over a valley. Everything, including the header mark, is vector.
  function landscape(top, h) {
    page +=
      'q 1 0 0 ' +
      num(h / 100) +
      ' 48 ' +
      num(842 - top - h) +
      ' cm 0 0 499 100 re W n\n' +
      '0.864 0.946 0.932 rg 0 0 499 100 re f\n' +
      '0.992 0.556 0.338 rg 391 48 m 391 72 371 92 347 92 c 323 92 303 72 303 48 c 303 24 323 4 347 4 c 371 4 391 24 391 48 c f\n' +
      '0.294 0.745 0.642 rg 0 87 m 145 92 134 10 248 41 c 357 74 394 13 499 46 c 499 0 l 0 0 l f\n' +
      '0.019 0.481 0.442 rg 0 53 m 135 -25 142 85 296 41 c 403 9 411 88 499 76 c 499 0 l 0 0 l f\n' +
      '0.055 0.243 0.298 rg 0 21 m 108 53 144 -4 243 15 c 343 38 370 0 499 42 c 499 0 l 0 0 l f\n' +
      '1 1 1 RG 2 w 1 J 77 69 m 84 70 88 68 93 62 c 98 68 103 70 110 69 c S ' +
      '118 54 m 123 55 125 53 129 50 c 131 53 134 55 139 54 c S Q\n';
  }
  function newPage() {
    if (page) pages.push(page);
    page = '';
    rect(48, 44, 5, 15, teal);
    rect(56, 40, 5, 19, '0.294 0.745 0.642');
    rect(64, 49, 5, 10, '0.992 0.556 0.338');
    text(reportPages ? d.label : '참가 안내문', 81, 57, 14, true, teal);
    rect(48, 74, 499, 1, ink);
    y = 97;
    if (!reportPages && pages.length >= 40) throw new Error('안내문 분량을 줄여 주세요.');
  }
  newPage();
  if (reportPages) {
    reportPages({ text, rect, wrap, newPage, ink, teal, light });
  } else {
    let titleSize = 37,
      titleLines;
    for (const size of [37, 33, 29, 26, 23, 21]) {
      titleSize = size;
      titleLines = wrap(d.title, size, 499, true);
      if (titleLines.length <= 2 || (size <= 26 && titleLines.length <= 3)) break;
    }
    for (const title of titleLines) {
      if (y + titleSize * 1.32 > 764) newPage();
      text(title, 48, y + titleSize * 0.85, titleSize, true);
      y += titleSize * 1.32;
    }
    y += 12;
    if (titleLines.length <= 3) {
      landscape(y, 100);
      y += 128;
    }
    const facts = [
      ['일시', d.date + ' ' + d.time],
      ['장소', d.place],
      ['정원', d.capacity + '명'],
      ['접수 방법', d.registration],
    ];
    for (const [label, value] of facts) {
      const lines = wrap(value, 16, 388, true);
      // A pasted address or registration procedure may include explicit line
      // breaks. Keep the row together unless it is taller than one whole page.
      for (let start = 0; start < lines.length; start += 26) {
        const part = lines.slice(start, start + 26);
        const height = 54 + (part.length - 1) * 25;
        if (y + height > 776) newPage();
        rect(48, y, 499, 0.85, light);
        if (!start) text(label, 51, y + 32, 13, true, teal);
        for (const [i, line] of part.entries()) text(line, 154, y + 33 + i * 25, 16, true);
        y += height;
      }
    }
    rect(48, y, 499, 0.85, light);
    if (d.notice) {
      const lines = wrap(d.notice, 14, 479);
      y += 33;
      if (y + 38 + Math.min(lines.length, 3) * 24 > 776) newPage();
      rect(48, y, 4, 16, '0.992 0.42 0.224');
      text('안내 사항', 61, y + 13, 15, true, ink);
      y += 33;
      for (const line of lines) {
        if (y + 23 > 776) newPage();
        text(line, 49, y + 13, 14);
        y += 24;
      }
    }
  }
  pages.push(page);
  for (const [i, body] of pages.entries()) {
    page = body;
    rect(48, 788, 499, 0.7, light);
    text(
      String(i + 1).padStart(2, '0') + ' / ' + String(pages.length).padStart(2, '0'),
      515,
      807,
      10,
      true,
      teal,
    );
    pages[i] = page;
  }
  const resources = object(
    '<< /Font << ' + fonts.map((f) => '/' + f.name + ' ' + fontObject(f)).join(' ') + ' >> >>',
  );
  const ids = pages.map((body) =>
    object(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.28 841.89] /Resources ' +
        resources +
        ' /Contents ' +
        stream(body) +
        ' >>',
    ),
  );
  // A4 and the safe margin are authored in points. Readers that honor
  // PrintScaling can print them at actual size without a second fit-to-page.
  objects[0] = '<< /Type /Catalog /Pages 2 0 R /Lang (ko-KR) /ViewerPreferences << /PrintScaling /None >> >>';
  objects[1] = '<< /Type /Pages /Count ' + ids.length + ' /Kids [' + ids.join(' ') + '] >>';
  // All bytes up to and including the trailer are ASCII. User-supplied text
  // can only enter a hexadecimal string or a generated glyph outline.
  let pdf = '%PDF-1.7\n',
    xref = 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for (const [i, obj] of objects.entries()) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += i + 1 + ' 0 obj\n' + obj + '\nendobj\n';
  }
  return new TextEncoder().encode(
    pdf +
      xref +
      'trailer\n<< /Size ' +
      (objects.length + 1) +
      ' /Root 1 0 R >>\nstartxref\n' +
      pdf.length +
      '\n%%EOF\n',
  );
}
