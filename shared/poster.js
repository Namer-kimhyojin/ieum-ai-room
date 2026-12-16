// Both the browser and Worker rasterize original vector paths. No platform
// fonts, image library, OS settings or external assets enter the output.
function posterLayout(d, glyphsOnly = false) {
  const face = noticeTypeface('홍보물 PNG');
  const errors = [],
    cache = new Map();
  // Latin strokes on a 14-unit cap-height grid. A slash separates subpaths.
  const letters = {
    A: '0 14 5 0 10 14/2 9 8 9',
    B: '0 0 0 14 6 14 C11 14 11 7 6 7 0 7/0 0 5 0 C10 0 10 7 5 7',
    C: '10 3 C8 -2 0 -1 0 6 0 8 C0 15 8 16 10 11',
    D: '0 0 0 14 4 14 C12 14 12 0 4 0 0 0',
    E: '9 0 0 0 0 14 9 14/0 7 7 7',
    F: '9 0 0 0 0 14/0 7 7 7',
    G: '10 3 C8 -2 0 -1 0 6 0 8 C0 14 6 15 10 12 10 8 6 8',
    H: '0 0 0 14/10 0 10 14/0 7 10 7',
    I: '0 0 0 14',
    J: '8 0 8 10 C8 15 1 16 0 11',
    K: '0 0 0 14/9 0 0 9/4 5 10 14',
    L: '0 0 0 14 8 14',
    M: '0 14 0 0 6 10 12 0 12 14',
    N: '0 14 0 0 10 14 10 0',
    O: '0 6 C0 -2 10 -2 10 6 10 8 C10 16 0 16 0 8 0 6',
    P: '0 14 0 0 5 0 C11 0 11 8 5 8 0 8',
    Q: '0 6 C0 -2 10 -2 10 6 10 8 C10 16 0 16 0 8 0 6/7 10 11 15',
    R: '0 14 0 0 5 0 C11 0 11 8 5 8 0 8/5 8 10 14',
    S: '9 2 C7 -1 0 -1 0 3 C0 8 9 5 9 10 C9 15 2 15 0 12',
    T: '0 0 10 0/5 0 5 14',
    U: '0 0 0 9 C0 16 10 16 10 9 10 0',
    V: '0 0 5 14 10 0',
    W: '0 0 3 14 7 2 11 14 14 0',
    X: '0 0 10 14/10 0 0 14',
    Y: '0 0 5 8 10 0/5 8 5 14',
    Z: '0 0 9 0 0 14 9 14',
    a: '1 5 C4 3 8 4 8 7 8 14/8 8 C-4 7 -1 18 8 12',
    b: '0 0 0 14/0 9 C0 2 8 2 8 9 C8 16 0 16 0 9',
    c: '8 6 C5 2 0 4 0 9 C0 14 5 16 8 12',
    d: '8 0 8 14/8 9 C8 2 0 2 0 9 C0 16 8 16 8 9',
    e: '0 9 8 9 C8 2 0 2 0 9 C0 14 5 15 8 13',
    f: '6 0 C3 -1 2 1 2 3 2 14/0 5 5 5',
    g: '8 4 8 14 C8 19 3 19 1 17/8 9 C8 2 0 2 0 9 C0 15 8 15 8 9',
    h: '0 0 0 14/0 9 C0 3 8 2 8 8 8 14',
    i: '0 0 0 .2/0 4 0 14',
    j: '2 0 2 .2/2 4 2 15 C2 18 1 18 0 18',
    k: '0 0 0 14/7 4 0 11/3 8 8 14',
    l: '0 0 0 14',
    m: '0 4 0 14/0 8 C0 3 6 3 6 8 6 14/6 8 C6 3 12 3 12 8 12 14',
    n: '0 4 0 14/0 9 C0 3 8 2 8 8 8 14',
    o: '0 9 C0 2 8 2 8 9 C8 16 0 16 0 9',
    p: '0 4 0 18/0 9 C0 2 8 2 8 9 C8 16 0 16 0 9',
    q: '8 4 8 18/8 9 C8 2 0 2 0 9 C0 16 8 16 8 9',
    r: '0 4 0 14/0 9 C0 6 2 4 5 4',
    s: '7 5 C0 1 -3 8 4 9 C11 10 7 17 0 13',
    t: '2 1 2 11 C2 14 4 14 6 14/0 5 5 5',
    u: '0 4 0 10 C0 16 8 15 8 9/8 4 8 14',
    v: '0 4 4 14 8 4',
    w: '0 4 3 14 6 5 9 14 12 4',
    x: '0 4 8 14/8 4 0 14',
    y: '0 4 4 14/8 4 3 16 C2 18 1 18 0 18',
    z: '0 4 7 4 0 14 7 14',
    0: '0 6 C0 -2 9 -2 9 6 9 8 C9 16 0 16 0 8 0 6',
    1: '1 3 5 0 5 14',
    2: '0 4 C0 -2 9 -1 9 4 C9 7 6 8 0 14 9 14',
    3: '0 2 C2 -1 9 -1 9 3 C9 6 6 7 3 7 C6 7 9 7 9 11 C9 15 2 15 0 12',
    4: '7 14 7 0 0 10 10 10',
    5: '8 0 1 0 0 7 C6 3 9 6 9 10 C9 14 3 16 0 12',
    6: '8 1 C5 -2 0 1 0 7 0 10 C0 16 9 16 9 10 C9 4 0 4 0 10',
    7: '0 0 9 0 3 14',
    8: '4.5 7 C-1 7 -1 0 4.5 0 C10 0 10 7 4.5 7 C-1.5 7 -1.5 14 4.5 14 C10.5 14 10.5 7 4.5 7',
    9: '1 13 C4 16 9 13 9 7 9 4 C9 -2 0 -2 0 4 C0 10 9 10 9 4',
    '-': '0 8 6 8',
    '+': '0 8 8 8/4 4 4 12',
    '=': '0 5 8 5/0 10 8 10',
    _: '0 16 9 16',
    '!': '0 0 0 9/0 13 0 13.4',
    '?': '0 3 C1 -2 8 -1 8 3 C8 6 4 6 4 9/4 13 4 13.4',
    '.': '0 13 0 13.4',
    ',': '0 16 1 13',
    ':': '0 5 0 5.4/0 12 0 12.4',
    ';': '1 5 1 5.4/0 16 1 13',
    '(': '4 -1 C-1 2 -1 12 4 16',
    ')': '0 -1 C5 2 5 12 0 16',
    '[': '4 -1 0 -1 0 16 4 16',
    ']': '0 -1 4 -1 4 16 0 16',
    '{': '5 -1 C1 -1 5 8 0 8 C5 8 1 16 5 16',
    '}': '0 -1 C4 -1 0 8 5 8 C0 8 4 16 0 16',
    '/': '0 15 7 -1',
    '\\': '0 -1 7 15',
    '|': '0 -1 0 16',
    '<': '7 2 0 7 7 12',
    '>': '0 2 7 7 0 12',
    '~': '0 8 C3 2 6 12 9 6',
    '#': '0 5 11 5/0 10 11 10/4 0 2 14/9 0 7 14',
    '%': '0 14 11 0/2 0 C-1 0 -1 5 2 5 C5 5 5 0 2 0/9 9 C6 9 6 14 9 14 C12 14 12 9 9 9',
    '&': '12 14 3 5 C-2 -2 12 -2 7 4 1 9 C-2 14 5 16 8 12 12 7',
    '@': '13 12 C1 20 -5 4 5 0 C16 -4 18 11 11 10 11 4/11 7 C11 2 5 2 5 7 C5 12 11 11 11 7',
    '*': '0 2 7 6/7 2 0 6/3.5 0 3.5 8',
    '^': '0 5 4 0 8 5',
    $: '8 2 C1 -3 -4 5 4 7 C13 9 8 17 0 12/4 -2 4 16',
    "'": '0 0 0 3',
    '"': '0 0 0 3/4 0 4 3',
    '\x60': '0 0 2 2',
  };

  function item(c, bold) {
    const id = +bold + c;
    if (cache.has(id)) return cache.get(id);
    const strokes = [];
    let width;
    if (c === ' ') width = 340;
    else if (letters[c]) {
      let max = 0;
      for (const p of letters[c].split('/')) {
        const commands = [],
          coords = p.replaceAll('C', 'C ').split(' ');
        for (let i = 0; i < coords.length; ) {
          const curve = coords[i] === 'C';
          if (curve) i++;
          const segment = [];
          for (let k = 0; k < (curve ? 3 : 1); k++) {
            const x = Number(coords[i++]),
              y = Number(coords[i++]);
            max = Math.max(max, x);
            segment.push(100 + x * 50, 111 + y * 50);
          }
          commands.push(segment);
        }
        strokes.push({ points: commands, pen: bold ? 98 : 76 });
      }
      width = /[0-9]/.test(c) ? 675 : 211 + max * 50;
    } else {
      width = face.advance(c, bold);
      // Interpret only the path operators emitted by our own typeface.
      // User data is never interpreted as drawing instructions.
      const tokens = face.glyph(c, bold, width).split('1 j\n')[1].trim().split(/\s+/);
      let args = [],
        pen = 0,
        points = [];
      for (const token of tokens) {
        if (!token) continue;
        if (Number.isFinite(+token)) {
          args.push(+token);
          continue;
        }
        if (token === 'w') pen = args[0];
        else if (token === 're') {
          const [x, y, w, h] = args;
          points = [
            [x, 800 - y],
            [x + w, 800 - y],
            [x + w, 800 - y - h],
            [x, 800 - y - h],
            [x, 800 - y],
          ];
        } else if (token === 'm' || token === 'l' || token === 'c') {
          for (let i = 1; i < args.length; i += 2) args[i] = 800 - args[i];
          points.push(args);
        } else if (token === 'S' || token === 's' || token === 'f') {
          if (token === 's') points.push(points[0]);
          strokes.push({ points, pen: token === 'f' ? 0 : pen });
          points = [];
        } else throw Error('PNG 글자 모양을 읽을 수 없습니다.');
        args = [];
      }
    }
    const result = { width, strokes };
    cache.set(id, result);
    return result;
  }

  function wrap(value, size, span, bold) {
    const lines = [];
    for (const paragraph of value
      .replace(/\r\n?/g, '\n')
      .replaceAll('\t', '    ')
      .normalize('NFC')
      .split('\n')) {
      const chars = Array.from(paragraph);
      if (!chars.length) lines.push('');
      for (let i = 0; i < chars.length; ) {
        let length = 0,
          end = i,
          word = i;
        for (; end < chars.length; end++) {
          length += item(chars[end], bold).width;
          if (length * size > span * 1000) break;
          if (chars[end] === ' ') word = end + 1;
        }
        if (end < chars.length) {
          if (word - i > (end - i) * 0.72) end = word;
          else if (
            ')]}）］〉》」』】,.:;?!。，、”’'.includes(chars[end]) ||
            '([{（［〈《「『【“‘'.includes(chars[end - 1])
          )
            end--;
          // Avoid leaving the last word alone on a line. Only move a word
          // boundary when the entire remaining phrase still fits one line.
          if (chars.length - end < (end - i) * 0.36) {
            const space = chars.indexOf(' ', Math.floor((i + chars.length) / 2));
            if (space >= i && space + 1 < end) {
              const rest = chars.slice(space + 1).reduce((sum, c) => sum + item(c, bold).width, 0);
              if (rest * size <= span * 1000) end = space + 1;
            }
          }
        }
        end = Math.max(i + 1, end);
        lines.push(chars.slice(i, end).join(''));
        i = end;
      }
    }
    return lines;
  }

  if (glyphsOnly) return { item, wrap, errors };
  const fields = [
    ['title', '행사명', 40, 3, 936, true],
    ['place', '장소', 48, 3, 742, true],
    ['registration', '접수 방법', 72, 4, 742, true],
    ['notice', '문안', 180, 7, 936, false],
  ];
  for (const [key, label, count] of fields) {
    const value = d[key];
    if (typeof value !== 'string' || !value.trim())
      errors.push('PNG 홍보물의 ' + label + ' 항목을 입력해 주세요.');
    else if (value.length > count)
      errors.push('PNG 홍보물의 ' + label + ' 항목을 공백 포함 ' + count + '자 이내로 줄여 주세요.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(d.time))
    errors.push('PNG 홍보물에 넣을 날짜와 시각을 확인해 주세요.');
  if (!Number.isSafeInteger(d.capacity) || d.capacity < 1 || d.capacity > 999999)
    errors.push('PNG 홍보물의 정원을 1~999999명으로 입력해 주세요.');
  if (errors.length) return { errors };
  const plans = [
    { body: 34, value: 42, gap: 42, row: 100, outer: 54 },
    { body: 32, value: 38, gap: 34, row: 91, outer: 47 },
    { body: 29, value: 35, gap: 27, row: 80, outer: 40 },
    { body: 26, value: 31, gap: 24, row: 73, outer: 33 },
  ];
  for (const [i, opt] of plans.entries()) {
    const result = { ...opt, item, errors };
    for (const [key, label, count, limit, width, bold] of fields) {
      const sizes =
        key === 'title'
          ? [148, 134, 120, 110, 100, 90, 80, 72, 64, 58, 52]
          : [key === 'notice' ? opt.body : opt.value];
      let data;
      try {
        for (const size of sizes) {
          const lines = wrap(d[key], size, width, bold);
          const leading = Math.round(size * (key === 'title' ? 1.2 : key === 'notice' ? 1.47 : 1.32));
          data = { lines, size, bold, leading, height: lines.length * leading };
          if (lines.length <= limit && data.height <= (key === 'title' ? 286 : Infinity)) break;
        }
      } catch (e) {
        errors.push(e.message + ' ' + label + ' 항목을 확인해 주세요.');
        return { errors };
      }
      if (data.lines.length > limit) {
        if (i === plans.length - 1)
          errors.push(
            'PNG 홍보물의 ' +
              label +
              ' 항목에는 자동 줄바꿈을 포함해 ' +
              limit +
              '줄까지 들어갑니다. 글이나 줄바꿈을 줄여 주세요.',
          );
        break;
      }
      result[key] = data;
    }
    if (!result.notice) continue;
    const body =
      opt.outer * 2 +
      opt.row +
      result.place.height +
      result.registration.height +
      opt.gap * 3 +
      result.notice.height;
    result.split = 1350 - body;
    result.art = 112 + result.title.height;
    if (result.split - result.art >= (i === plans.length - 1 ? 200 : 270)) return result;
  }
  if (!errors.length)
    errors.push('PNG 홍보물 한 장에 모두 들어가지 않습니다. 줄바꿈이나 문안 분량을 줄여 주세요.');
  return { errors };
}
function posterIssues(d) {
  return posterLayout(d).errors;
}

// Small scanline rasterizer. Coordinates are in final poster pixels.
// A three-by-three grid keeps intersections and small Hangul strokes sharp.
function makePoster(d, reportPreview = null) {
  const plan = posterLayout(d, !!reportPreview);
  if (plan.errors.length) throw Error(plan.errors.join(' '));
  const W = 1080,
    H = 1350,
    S = 3,
    stride = W * S,
    pixels = new Uint8Array(stride * H * S);
  const colors = [0xfff9e9, 0x093a38, 0x096854, 0x48b796, 0xc9efd9, 0xff6949, 0xffcd4d, 0xb2cdc0, 0x176983];
  const [cream, ink, green, leaf, sky, orange, yellow, rule, blue] = colors.map((_, i) => i);
  function rectangle(x, y, w, h, color) {
    const left = Math.max(0, Math.round(x * S)),
      right = Math.min(stride, Math.round((x + w) * S));
    const end = Math.min(H * S, Math.round((y + h) * S));
    for (let i = Math.max(0, Math.round(y * S)); i < end; i++)
      pixels.fill(color, i * stride + left, i * stride + right);
  }
  function circle(x, y, r, color) {
    const a = x * S,
      b = y * S,
      r2 = r * r * S * S;
    const end = Math.min(H * S, Math.ceil(b + r * S - 0.5));
    for (let i = Math.max(0, Math.ceil(b - r * S - 0.5)); i < end; i++) {
      const dy = i + 0.5 - b;
      const dx = Math.sqrt(Math.max(0, r2 - dy * dy));
      const start = Math.max(0, Math.round(a - dx)),
        stop = Math.min(stride, Math.round(a + dx));
      if (start < stop) pixels.fill(color, i * stride + start, i * stride + stop);
    }
  }
  function polygon(points, color) {
    let low = H * S,
      high = 0;
    const edges = [];
    for (let i = 0, k = points.length - 2; i < points.length; k = i, i += 2) {
      const x = points[k] * S,
        y = points[k + 1] * S,
        dx = points[i] * S - x,
        dy = points[i + 1] * S - y;
      if (!dy) continue;
      const start = Math.ceil(Math.min(y, y + dy) - 0.5),
        stop = Math.ceil(Math.max(y, y + dy) - 0.5);
      if (start >= stop) continue;
      edges.push(start, stop, x, y, dx / dy);
      low = Math.min(low, start);
      high = Math.max(high, stop);
    }
    const xs = [];
    high = Math.min(high, H * S);
    for (let j = Math.max(low, 0); j < high; j++) {
      xs.length = 0;
      for (let t = 0; t < edges.length; t += 5) {
        if (j < edges[t] || j >= edges[t + 1]) continue;
        const val = Math.round(edges[t + 2] + (j + 0.5 - edges[t + 3]) * edges[t + 4]);
        let pos = xs.length;
        while (pos && xs[pos - 1] > val) {
          xs[pos] = xs[pos - 1];
          pos--;
        }
        xs[pos] = val;
      }
      for (let t = 0; t + 1 < xs.length; t += 2) {
        const a = Math.max(0, xs[t]),
          b = Math.min(stride, xs[t + 1]);
        if (a < b) pixels.fill(color, j * stride + a, j * stride + b);
      }
    }
  }
  function line(x, y, r, b, weight, color, cap) {
    const radius = weight * 0.5;
    if (x === r || y === b) {
      const e = cap ? radius : 0;
      if (x === r) rectangle(x - radius, Math.min(y, b) - e, weight, Math.abs(b - y) + 2 * e, color);
      else rectangle(Math.min(x, r) - e, y - radius, Math.abs(r - x) + 2 * e, weight, color);
      return;
    }
    const dx = r - x,
      dy = b - y,
      scale = radius / Math.sqrt(dx * dx + dy * dy),
      a = dx * scale,
      k = dy * scale;
    if (cap) {
      x -= a;
      y -= k;
      r += a;
      b += k;
    }
    polygon([x - k, y + a, r - k, b + a, r + k, b - a, x + k, y - a], color);
  }
  function flatten(path, x, y, sx, sy, n) {
    const xy = [];
    for (const p of path) {
      if (p.length === 2) {
        xy.push(x + p[0] * sx, y + p[1] * sy);
      } else {
        const ax = xy[xy.length - 2],
          ay = xy[xy.length - 1];
        for (let i = 1; i <= n; i++) {
          const t = i / n,
            u = 1 - t;
          const a = u * u * u,
            b = 3 * t * u * u,
            c = 3 * t * t * u,
            f = t * t * t;
          xy.push(
            a * ax + (1 - a) * x + (b * p[0] + c * p[2] + f * p[4]) * sx,
            a * ay + (1 - a) * y + (b * p[1] + c * p[3] + f * p[5]) * sy,
          );
        }
      }
    }
    return xy;
  }
  function path(stroke, color, x, y, sx, sy, weight = 0, n = 8) {
    const points = flatten(stroke, x, y, sx, sy, n);
    if (!weight) return polygon(points, color);
    // Square Hangul stems and rounded junctions on curved outlines.
    let square = stroke.length === points.length / 2;
    if (square && points.length > 4)
      for (let i = 2; i < points.length; i += 2)
        if (points[i - 2] !== points[i] && points[i - 1] !== points[i + 1]) square = false;
    const closed = points[0] === points[points.length - 2] && points[1] === points[points.length - 1];
    for (let i = 2; i < points.length; i += 2) {
      const a = points[i - 2],
        b = points[i - 1],
        c = points[i],
        k = points[i + 1];
      line(a, b, c, k, weight, color, square);
      if (!square && (i > 2 || closed)) circle(a, b, weight / 2, color);
    }
  }
  function text(value, x, y, size, color, bold = true) {
    const scale = size / 1000;
    for (const c of value) {
      const item = plan.item(c, bold);
      for (const stroke of item.strokes)
        path(stroke.points, color, x, y, scale, scale, stroke.pen * scale, size >= 75 ? 20 : 10);
      x += item.width * scale;
    }
    if (x > 1014) throw Error('PNG 홍보물의 줄이 너무 깁니다. 해당 항목을 줄여 주세요.');
  }
  function block(field, x, y, color) {
    for (let i = 0; i < field.lines.length; i++)
      text(field.lines[i], x, y + i * field.leading, field.size, color, field.bold);
  }

  if (reportPreview) {
    reportPreview({ text, rectangle, circle, wrap: plan.wrap, ink, green, cream, leaf, sky, orange, yellow, rule });
    return posterPng(pixels, W, H, colors);
  }
  const { split, art, gap, outer, row, body, value, place, registration, notice } = plan;
  rectangle(0, 0, W, split, sky);
  // Heading and a small geometric mark above the illustrated landscape.
  for (let i = 0; i < 3; i++)
    rectangle(73 + 16 * i, 50 - (i === 1 ? 10 : 0), 10, i === 1 ? 42 : 32, [ink, green, orange][i]);
  text('참가 안내', 135, 47, 36, green);
  rectangle(315, 64, 687, 2, green);
  block(plan.title, 72, 112, ink);

  // An open book among hills, a distant sun and birds. The flexible middle
  // band absorbs different heading and caption lengths without trimming text.
  const stretch = (split - art) / 400;
  const area = (color, ...points) => path(points, color, 0, art, 1, stretch, 0, 26);
  const arc = (color, w, ...points) => path(points, color, 0, art, 1, stretch, w, 21);
  const dot = (color, x, y, r) => circle(x, art + stretch * y, r * Math.min(1, stretch), color);
  dot(orange, 806, 154, 128);
  for (const [x, y, r] of [
    [155, 98, 9],
    [108, 120, 5],
    [625, 40, 6],
    [651, 46, 3],
  ])
    dot(green, x, y, r);
  for (const [x, y] of [
    [367, 46],
    [470, 83],
    [265, 108],
  ]) {
    arc(
      ink,
      6,
      [x - 33, y],
      [x - 18, y - 2, x - 9, y + 4, x, y + 16],
      [x + 9, y + 4, x + 18, y - 2, x + 33, y],
    );
  }
  area(leaf, [0, 111], [228, 52, 378, 358, 669, 202], [873, 91, 916, 256, 1080, 96], [1080, 400], [0, 400]);
  area(blue, [0, 193], [214, 298, 287, 62, 521, 192], [712, 301, 817, 202, 1080, 163], [1080, 400], [0, 400]);
  area(
    green,
    [0, 151],
    [182, 125, 326, 342, 550, 256],
    [791, 165, 914, 148, 1080, 232],
    [1080, 400],
    [0, 400],
  );
  for (const i of [0, 1, 2]) {
    const t = i * 19;
    arc(leaf, 2, [0, 195 + t], [179, 204 + t, 221, 322 + t, 405, 313 + t]);
    arc(leaf, 2, [684, 298 + t], [790, 238 + t, 947, 214 + t, 1080, 268 + t]);
  }
  area(ink, [0, 286], [233, 362, 341, 222, 554, 299], [768, 370, 941, 299, 1080, 265], [1080, 400], [0, 400]);
  // Horizontal, mirrored leaf pairs frame the open pages.
  for (const sign of [-1, 1]) {
    const branch = (color, ...points) => path(points, color, 540, art, sign, stretch, 0, 21);
    const stem = (color, w, ...points) => path(points, color, 540, art, sign, stretch, w, 16);
    const offset = sign === -1 ? 0 : 24;
    branch(
      leaf,
      [299, 355],
      [297, 282, 342, 207 + offset, 440, 178 + offset],
      [420, 271, 356, 305, 299, 355],
    );
    branch(yellow, [307, 346], [355, 285, 442, 264, 483, 298], [447, 348, 369, 351, 307, 346]);
    branch(orange, [289, 345], [261, 271, 265, 209, 314, 183], [339, 248, 312, 287, 289, 345]);
    stem(ink, 3, [292, 359], [315, 300, 361, 251 + offset, 405, 213 + offset]);
    stem(ink, 3, [297, 353], [342, 325, 383, 311, 439, 306]);
    stem(ink, 3, [287, 364], [291, 318, 295, 262, 303, 216]);
    dot(yellow, 540 + sign * 380, 149 + offset, 8);
    dot(cream, 540 + sign * 466, 245, 5);
  }
  // Cover, binding and facing pages.
  area(
    orange,
    [234, 273],
    [405, 251],
    [540, 308],
    [675, 251],
    [846, 273],
    [776, 354],
    [567, 354],
    [555, 367, 525, 367, 513, 354],
    [304, 354],
  );
  for (const sign of [-1, 1]) {
    const sheet = (color, ...points) => path(points, color, 540, art, sign, stretch, 0, 22);
    sheet(yellow, [0, 351], [72, 304, 158, 324, 228, 337], [291, 260], [164, 236, 83, 234, 0, 295]);
    sheet(cream, [0, 351], [58, 292, 175, 298, 227, 323], [270, 229], [146, 191, 67, 223, 0, 290]);
    sheet(sky, [0, 351], [64, 279, 158, 277, 218, 302], [255, 211], [146, 171, 78, 200, 0, 274]);
    sheet(cream, [0, 351], [73, 249, 163, 260, 211, 271], [232, 149], [150, 122, 48, 152, 0, 224]);
    for (let j = 0; j < 4; j++) {
      const k = j * 19;
      path(
        [
          [44, 225 + k],
          [92, 184 + k, 136, 175 + k, 193, 181 + k],
        ],
        leaf,
        540,
        art,
        sign,
        stretch,
        3,
        17,
      );
    }
  }
  // The bottom block is kept separate from the illustration. Each line was
  // measured with the same glyph advances that are used to paint it here.
  const label = Math.min(32, body);
  const left = 72,
    indent = 266;
  let y = split + outer;
  function rowText(title, field) {
    const middle = y + field.height / 2;
    text(title, left, middle - label / 2, label, green);
    block(field, indent, y + (field.leading - field.size) / 2, ink);
    y += field.height + gap / 2;
    rectangle(left, y, 936, 2, rule);
    y += gap / 2;
  }
  const dateSize = Math.min(value, 41);
  text('일시', left, y + dateSize / 2 - label / 2, label, green);
  text(d.date + ' ' + d.time, indent, y, dateSize, ink);
  const capSize = d.capacity >= 100000 ? Math.min(36, dateSize) : dateSize;
  text('정원', 739, y + dateSize / 2 - label / 2, label, green);
  text(d.capacity + '명', 827, y + (dateSize - capSize) / 2, capSize, ink);
  y += row - gap / 2;
  rectangle(left, y, 936, 2, rule);
  y += gap / 2;
  rowText('장소', place);
  rowText('접수 방법', registration);
  y += gap * 0.25;
  block(notice, left, y, ink);
  return posterPng(pixels, W, H, colors);
}

// Indexed PNG. The base colors and antialias shades fit in a small palette.
// Nearest-color fallback only affects intersections of three or more colors.
function posterPng(pixels, w, h, colors) {
  const palette = colors.slice(),
    shades = new Map();
  const stride = w * 3,
    raw = new Uint8Array((w + 1) * h);
  function shade(p) {
    let r = 0,
      g = 0,
      b = 0;
    for (let k = 0; k < 3; k++) {
      for (let j = 0; j < 3; j++) {
        const c = colors[pixels[p + j]];
        r += c >>> 16;
        g += (c >>> 8) & 255;
        b += c & 255;
      }
      p += stride;
    }
    r = Math.round(r / 9);
    g = Math.round(g / 9);
    b = Math.round(b / 9);
    const rgb = (r << 16) | (g << 8) | b;
    if (shades.has(rgb)) return shades.get(rgb);
    let index = palette.length;
    if (index < 256) palette.push(rgb);
    else {
      let best = Infinity;
      for (let k = 0; k < palette.length; k++) {
        const c = palette[k],
          dist = (r - (c >>> 16)) ** 2 + (g - ((c >>> 8) & 255)) ** 2 + (b - (c & 255)) ** 2;
        if (dist < best) {
          index = k;
          best = dist;
        }
      }
    }
    shades.set(rgb, index);
    return index;
  }
  let out = 0;
  for (let y = 0; y < h; y++) {
    out++; // filter type 0
    for (let x = 0, p = y * stride * 3; x < w; x++, p += 3) {
      const a = pixels[p],
        q = p + stride,
        t = q + stride;
      raw[out++] =
        pixels[p + 1] === a &&
        pixels[p + 2] === a &&
        pixels[q] === a &&
        pixels[q + 1] === a &&
        pixels[q + 2] === a &&
        pixels[t] === a &&
        pixels[t + 1] === a &&
        pixels[t + 2] === a
          ? a
          : shade(p);
    }
  }

  // RFC 1951 fixed Huffman block. Repeated flat-color runs only need distance
  // one. No platform compression heuristics, timestamps or hidden text chunks.
  const stream = [0x78, 1],
    codes = [];
  for (let n = 0; n <= 285; n++) {
    let v = n < 144 ? n + 48 : n < 256 ? n + 256 : n < 280 ? n - 256 : n - 88;
    const size = n < 144 ? 8 : n < 256 ? 9 : n < 280 ? 7 : 8;
    let r = 0;
    for (let j = 0; j < size; j++) {
      r = r * 2 + (v & 1);
      v >>>= 1;
    }
    codes.push([r, size]);
  }
  let bits = 0,
    used = 0;
  function put(v, n) {
    bits |= v << used;
    used += n;
    while (used >= 8) {
      stream.push(bits & 255);
      bits >>>= 8;
      used -= 8;
    }
  }
  const lengths = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195,
    227, 258,
  ];
  put(3, 3);
  let a = 1,
    b = 0;
  for (let i = 0; i < raw.length; ) {
    const val = raw[i];
    let n = 1;
    while (i + n < raw.length && raw[i + n] === val && n < 259) n++;
    b = (b + n * a + ((n * (n + 1)) / 2) * val) % 65521;
    a = (a + n * val) % 65521;
    i += n;
    const code = codes[val];
    put(code[0], code[1]);
    if (n < 4) {
      for (let k = 1; k < n; k++) put(code[0], code[1]);
    } else {
      const size = n - 1;
      let j = lengths.length - 1;
      while (size < lengths[j]) j--;
      const match = codes[257 + j];
      put(match[0], match[1]);
      const extra = j < 8 || j === 28 ? 0 : (j >> 2) - 1;
      put(size - lengths[j], extra + 5); // zero distance code
    }
  }
  put(0, 7); // end of block
  if (used) stream.push(bits & 255);
  stream.push(b >>> 8, b & 255, a >>> 8, a & 255);

  const crc = Uint32Array.from({ length: 256 }, (_, v) => {
    for (let j = 0; j < 8; j++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
    return v >>> 0;
  });
  const result = new Uint8Array(8 + 4 * 12 + 13 + 3 * palette.length + stream.length);
  const view = new DataView(result.buffer);
  result.set([137, 80, 78, 71, 13, 10, 26, 10]);
  let at = 8;
  function chunk(name, data) {
    view.setUint32(at, data.length);
    at += 4;
    const from = at;
    for (let i = 0; i < 4; i++) result[at++] = name.charCodeAt(i);
    result.set(data, at);
    at += data.length;
    let sum = 0xffffffff;
    for (let i = from; i < at; i++) sum = crc[(sum ^ result[i]) & 255] ^ (sum >>> 8);
    view.setUint32(at, ~sum);
    at += 4;
  }
  chunk('IHDR', [0, 0, w >>> 8, w & 255, 0, 0, h >>> 8, h & 255, 8, 3, 0, 0, 0]);
  chunk(
    'PLTE',
    palette.flatMap((rgb) => [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255]),
  );
  chunk('IDAT', stream);
  chunk('IEND', []);
  return result;
}
