// This file is concatenated into the Worker. The input always remains the caller's
// original file. No external resources, embedded code or document macros are run.
async function extractFileText(name, bytes) {
  const max = 60000,
    MiB = 1024 * 1024;
  const format = String(name).split('.').pop().toLowerCase();
  let text = '',
    truncated = false,
    warning = '',
    remaining = 12 * MiB,
    blocks = 0;
  const stop = {};
  function check(ok) {
    if (!ok) throw Error('Invalid document');
  }
  function budget(size) {
    if (size < 0 || size > 4 * MiB || size > remaining) throw stop;
    remaining -= size;
  }
  function add(value) {
    if (!value) return;
    const n = max - text.length;
    text += value.slice(0, n);
    if (value.length > n) {
      if (/[\uD800-\uDBFF]$/.test(text)) text = text.slice(0, -1);
      truncated = true;
      throw stop;
    }
  }
  const utf8 = new TextDecoder();
  function plain(data, strict = false) {
    if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder('utf-16le').decode(data);
    if (data[0] === 0xfe && data[1] === 0xff) return new TextDecoder('utf-16be').decode(data);
    if (!strict) return utf8.decode(data);
    check(!data.includes(0));
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(data);
    } catch {
      return new TextDecoder('euc-kr', { fatal: true }).decode(data);
    }
  }

  // ZIP entries are raw RFC 1951 blocks. Older Workers expose only zlib-framed
  // "deflate". Decode into exactly the declared, previously bounded output.
  function inflateRaw(src, size) {
    const out = new Uint8Array(size);
    let pos = 0,
      bits = 0,
      held = 0,
      written = 0;
    function read(n) {
      while (held < n) {
        check(pos < src.length);
        bits |= src[pos++] << held;
        held += 8;
      }
      const value = bits & ((1 << n) - 1);
      bits >>>= n;
      held -= n;
      return value;
    }
    function tree(lengths) {
      const count = new Uint16Array(16),
        symbols = [],
        first = [],
        offset = [];
      for (const n of lengths) if (n) count[n]++;
      let code = 0;
      for (let n = 1; n <= 15; n++) {
        first[n] = code;
        offset[n] = symbols.length;
        check(code + count[n] <= 1 << n);
        for (let i = 0; i < lengths.length; i++) if (lengths[i] === n) symbols.push(i);
        code = (code + count[n]) << 1;
      }
      return () => {
        let key = 0;
        for (let n = 1; n <= 15; n++) {
          key = key * 2 + read(1);
          const index = key - first[n];
          if (index >= 0 && index < count[n]) return symbols[offset[n] + index];
        }
        throw Error('Invalid code');
      };
    }
    let last, fixed;
    do {
      if (++blocks > 4096) throw stop;
      last = read(1);
      const type = read(2);
      if (!type) {
        read(held % 8);
        const length = read(16);
        check((length ^ read(16)) === 65535 && written + length <= size && pos + length <= src.length);
        out.set(src.subarray(pos, pos + length), written);
        pos += length;
        written += length;
        continue;
      }
      let literal, distance;
      if (type === 1) {
        fixed ??= [
          tree(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))),
          tree(Array(32).fill(5)),
        ];
        [literal, distance] = fixed;
      } else {
        check(type === 2);
        const a = read(5) + 257,
          b = read(5) + 1,
          c = read(4) + 4;
        check(a <= 286 && b <= 32);
        const order = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
        const sizes = Array(19).fill(0);
        for (let i = 0; i < c; i++) sizes[order[i]] = read(3);
        const next = tree(sizes),
          lengths = [];
        while (lengths.length < a + b) {
          const n = next();
          if (n < 16) lengths.push(n);
          else {
            check(n !== 16 || lengths.length);
            const times = n === 16 ? read(2) + 3 : n === 17 ? read(3) + 3 : read(7) + 11;
            const value = n === 16 ? lengths[lengths.length - 1] : 0;
            for (let i = 0; i < times; i++) lengths.push(value);
          }
        }
        check(lengths.length === a + b && lengths[256]);
        literal = tree(lengths.slice(0, a));
        distance = tree(lengths.slice(a));
      }
      for (;;) {
        const s = literal();
        if (s === 256) break;
        check(written < size && s <= 285);
        if (s < 256) {
          out[written++] = s;
          continue;
        }
        const lenCode = s - 257,
          extra = (lenCode >> 2) - 1;
        const len =
          s === 285 ? 258 : lenCode < 8 ? lenCode + 3 : ((4 + (lenCode & 3)) << extra) + 3 + read(extra);
        const d = distance(),
          shift = (d >> 1) - 1;
        check(d < 30 && written + len <= size);
        const back = d < 4 ? d + 1 : ((2 + (d & 1)) << shift) + 1 + read(shift);
        check(back <= written);
        for (let i = 0; i < len; i++) {
          out[written] = out[written - back];
          written++;
        }
      }
    } while (!last);
    check(written === size && pos === src.length);
    return out;
  }

  // Read only the declared text-bearing parts. No archive paths are materialized.
  function office() {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = (p) => view.getUint16(p, true),
      u32 = (p) => view.getUint32(p, true);
    let p = bytes.length - 22;
    while (p >= 0 && p >= bytes.length - 65557 && u32(p) !== 0x06054b50) p--;
    check(p >= 0 && u32(p) === 0x06054b50 && p + 22 + u16(p + 20) === bytes.length);
    const count = u16(p + 10),
      end = p;
    if (count > 4096) throw stop;
    const selectors = {
      docx: /^word\/document\.xml$/,
      pptx: /^ppt\/slides\/slide(\d+)\.xml$/,
      hwpx: /^Contents\/section(\d+)\.xml$/i,
      xlsx: /^xl\/(?:sharedStrings|worksheets\/sheet(\d+))\.xml$/,
    };
    const parts = [],
      names = new Set();
    p = u32(p + 16);
    for (let i = 0; i < count; i++) {
      check(u32(p) === 0x02014b50);
      const length = u16(p + 28);
      const match =
        length < 128 && utf8.decode(bytes.subarray(p + 46, p + 46 + length)).match(selectors[format]);
      if (match) {
        check(!(u16(p + 8) & 1) && !names.has(match[0]));
        names.add(match[0]);
        parts.push({
          order: Number(match[1] || 0),
          shared: match[0] === 'xl/sharedStrings.xml',
          name: match[0],
          method: u16(p + 10),
          size: u32(p + 24),
          packed: u32(p + 20),
          crc: u32(p + 16),
          offset: u32(p + 42),
        });
      }
      p += 46 + length + u16(p + 30) + u16(p + 32);
      check(p <= end);
    }
    check(parts.length);
    if (parts.length > 512) throw stop;
    const shared = [];
    const table = Uint32Array.from({ length: 256 }, (_, v) => {
      for (let k = 0; k < 8; k++) v = (v >>> 1) ^ (v & 1 ? 0xedb88320 : 0);
      return v;
    });
    for (const part of parts.sort((a, b) => Number(b.shared) - Number(a.shared) || a.order - b.order)) {
      const { offset: off, packed, method, size } = part;
      check(u32(off) === 0x04034b50 && u16(off + 8) === method && !(u16(off + 6) & 1));
      check(utf8.decode(bytes.subarray(off + 30, off + 30 + u16(off + 26))) === part.name);
      const start = off + 30 + u16(off + 26) + u16(off + 28);
      check(start + packed <= end && (method === 8 || (method === 0 && packed === size)));
      budget(size);
      const src = bytes.subarray(start, start + packed);
      const data = method === 0 ? src : inflateRaw(src, size);
      let crc = -1;
      for (const b of data) crc = table[(crc ^ b) & 255] ^ (crc >>> 8);
      check(~crc >>> 0 === part.crc);
      readXml(plain(data), shared, part.shared);
      if (!part.shared && text && !text.endsWith('\n')) add('\n');
    }
  }

  function unescapeXml(value) {
    const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
    return value.replace(/&(amp|lt|gt|quot|apos|#\d{1,7}|#x[\da-fA-F]{1,6});/g, (_, code) => {
      if (named[code]) return named[code];
      const n = code[1] === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    });
  }
  function readXml(xml, shared, dictionary) {
    check(!/<!DOCTYPE|<!ENTITY/i.test(xml));
    const sheet = format === 'xlsx';
    let capture = '',
      field = '',
      formula = '',
      type = '',
      column = 0,
      nextColumn = 0;
    // Sticky parsing aborts on malformed input instead of rescanning a long
    // unterminated tag or comment starting at each subsequent '<'.
    const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<(?!!)[^<>]*>|[^<]+/y;
    while (token.lastIndex < xml.length) {
      const [s] = token.exec(xml);
      if (s[0] !== '<' || s.startsWith('<![CDATA[')) {
        if (!capture) continue;
        const v = s[0] === '<' ? s.slice(9, -3) : unescapeXml(s);
        if (!sheet) add(v);
        else if (capture === 'f') formula += v;
        else field += v;
        continue;
      }
      const tag = /^<(\/?)(?:[\w.-]+:)?([\w.-]+)/.exec(s);
      if (!tag) continue;
      const key = tag[2];
      if (!tag[1]) {
        if (key === 't' || (sheet && (key === 'v' || key === 'f'))) capture = key;
        if (!sheet && ['tab', 'br', 'cr', 'lineBreak'].includes(key)) add(key === 'tab' ? '\t' : '\n');
        if (sheet && key === 'c') {
          type = /\bt=["'](\w+)["']/.exec(s)?.[1] || '';
          field = formula = '';
          const col = /\br=["']([A-Z]{1,3})\d+["']/.exec(s)?.[1];
          nextColumn = col ? [...col].reduce((v, ch) => v * 26 + ch.charCodeAt(0) - 64, 0) : column + 1;
        }
        if (!s.endsWith('/>')) continue;
      }
      if (key === capture) capture = '';
      if (!sheet && key === 'p') add('\n');
      if (sheet && key === 'si') {
        if (shared.length >= 100000) throw stop;
        shared.push(field);
        field = '';
      }
      if (sheet && key === 'c' && !dictionary) {
        const value = type === 's' ? shared[Number(field)] : field || (formula ? '=' + formula : '');
        add('\t'.repeat(Math.max(0, nextColumn - Math.max(1, column))));
        add(value || '');
        column = nextColumn;
      }
      if (sheet && key === 'row') {
        add('\n');
        column = 0;
      }
    }
  }

  // Keep byte offsets exact even where a single-byte character set such as
  // Windows-1252 would remap punctuation in an embedded PDF character code.
  function binary(data) {
    let s = '';
    for (let i = 0; i < data.length; i += 8192) s += String.fromCharCode(...data.subarray(i, i + 8192));
    return s;
  }
  function ascii85(data) {
    const dst = new Uint8Array(Math.min(data.length * 4, 4 * MiB));
    let i = 0,
      value = 0,
      n = 0;
    function flush() {
      const count = n;
      while (n++ < 5) value = value * 85 + 84;
      check(value <= 0xffffffff && i + count - 1 <= dst.length);
      for (let j = 1; j < count; j++) dst[i++] = value >>> (32 - 8 * j);
      value = n = 0;
    }
    for (const b of data) {
      if (b === 126) break;
      if (b <= 32) continue;
      if (b === 122 && !n) {
        check(i + 4 <= dst.length);
        i += 4;
        continue;
      }
      check(b >= 33 && b <= 117);
      value = value * 85 + b - 33;
      if (++n === 5) flush();
    }
    if (n) flush();
    return dst.subarray(0, i);
  }
  async function pdfInflate(data) {
    // Feed compressed input in small chunks so a single native write cannot
    // expand a whole untrusted stream before the output limit is checked.
    let p = 0;
    const input = new ReadableStream({
      pull(controller) {
        if (p >= data.length) return controller.close();
        controller.enqueue(data.subarray(p, p + 2048));
        p += 2048;
      },
    });
    const reader = input.pipeThrough(new DecompressionStream('deflate')).getReader();
    let result = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        budget(value.length);
        if (result.length + value.length > 4 * MiB) throw stop;
        result += binary(value);
      }
    } finally {
      await reader.cancel().catch(() => {});
    }
    return result;
  }
  function fromHex(hex) {
    return hex.replace(/(..?)/g, (pair) => String.fromCharCode(parseInt(pair.padEnd(2, '0'), 16)));
  }
  function utf16(raw) {
    let s = '';
    for (let i = 0; i + 1 < raw.length; i += 2)
      s += String.fromCharCode(raw.charCodeAt(i) * 256 + raw.charCodeAt(i + 1));
    return s.replace(/^\ufeff/, '');
  }
  let mapped = 0;
  function cmap(data) {
    const codes = new Map(),
      widths = new Set();
    const blocks = /beginbf(char|range)\b/g;
    for (let match; (match = blocks.exec(data)); ) {
      const endBlock = data.indexOf('endbf' + match[1], blocks.lastIndex);
      check(endBlock >= blocks.lastIndex);
      const entries = [];
      for (const [v] of data.slice(blocks.lastIndex, endBlock).matchAll(/<[A-Fa-f0-9]{1,128}>|\[|\]/g)) {
        if (entries.length >= 150000) throw stop;
        entries.push(v);
      }
      blocks.lastIndex = endBlock + 5 + match[1].length;
      const get = () => entries[index++].slice(1, -1);
      let index = 0;
      while (index < entries.length) {
        const key = get(),
          start = parseInt(key, 16);
        const end = match[1] === 'range' ? parseInt(get(), 16) : start;
        check(key.length <= 8 && !(key.length % 2) && end >= start);
        widths.add(key.length / 2);
        const array = entries[index] === '[';
        if (array) index++;
        const base = array ? '' : get();
        for (let n = start; n <= end; n++) {
          if (++mapped > 65000) throw stop;
          const dest = array
            ? get()
            : n === start
              ? base
              : base.slice(0, -4) + (parseInt(base.slice(-4), 16) + n - start).toString(16).padStart(4, '0');
          codes.set(fromHex(n.toString(16).padStart(key.length, '0')), utf16(fromHex(dest)));
        }
        if (array) check(entries[index++] === ']');
      }
    }
    return { codes, widths: [...widths].sort((a, b) => b - a) };
  }
  const pdfWarning = 'PDF의 일부 글꼴이나 레이아웃을 읽지 못했습니다. 원본을 확인하세요.';
  function decode(raw, font) {
    if (raw.startsWith('\xfe\xff') || font?.unicode) return utf16(raw);
    if (font?.map?.codes.size) {
      const { codes, widths } = font.map;
      let value = '';
      for (let i = 0; i < raw.length; ) {
        const width = widths.find((n) => i + n <= raw.length && codes.has(raw.slice(i, i + n)));
        if (width) {
          value += codes.get(raw.slice(i, i + width));
          i += width;
        } else {
          warning = pdfWarning;
          i += widths[widths.length - 1];
        }
        if (value.length > max) break;
      }
      return value;
    }
    if (font?.cid) {
      warning = pdfWarning;
      return '';
    }
    return raw;
  }

  // Parse strings, arrays and a small set of text positioning operators.
  // In particular, never treat a literal parenthesis or source text as code.
  function textOperators(source, fonts) {
    const lexer =
      /%[^\n\r]*|\/[^\s<>{}\[\]()%/]+|\(|<<|>>|<[\dA-Fa-f\s]*>|[a-zA-Z]+\*?|['"]|[-+.\d]+|[\[\]]/g;
    let inText = false,
      font,
      pending = '',
      label = '',
      number = 0,
      lastY = null;
    const line = () => {
      if (text && text[text.length - 1] !== '\n') add('\n');
    };
    for (let m; (m = lexer.exec(source)); ) {
      const token = m[0];
      if (token[0] === '%') continue;
      if (token[0] === '(') {
        let level = 1,
          raw = '';
        while (lexer.lastIndex < source.length && level) {
          let ch = source[lexer.lastIndex++];
          if (ch === '\\') {
            ch = source[lexer.lastIndex++];
            if (ch === '\n') continue;
            if (ch === '\r') {
              if (source[lexer.lastIndex] === '\n') lexer.lastIndex++;
              continue;
            }
            if (/[0-7]/.test(ch)) {
              while (ch.length < 3 && /[0-7]/.test(source[lexer.lastIndex])) ch += source[lexer.lastIndex++];
              ch = String.fromCharCode(parseInt(ch, 8) & 255);
            } else ch = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[ch] || ch;
          } else if (ch === '(') level++;
          else if (ch === ')' && --level === 0) break;
          raw += ch;
          if (raw.length > 512 * 1024) throw stop;
        }
        if (inText && pending.length <= max) pending += decode(raw, font);
      } else if (token[0] === '<' && token !== '<<') {
        if (token.length > 1024 * 1024) throw stop;
        if (inText && pending.length <= max)
          pending += decode(fromHex(token.slice(1, -1).replace(/\s/g, '')), font);
      } else if (token[0] === '/') label = token.slice(1);
      else if (token === 'BT') {
        inText = true;
        pending = '';
        lastY = null;
      } else if (!inText) continue;
      else if (token === 'ET') {
        line();
        inText = false;
      } else if (token === 'Tf') font = fonts.get(label);
      else if (token === 'Tj' || token === 'TJ' || token === "'" || token === '"') {
        if (token === "'" || token === '"') line();
        add(pending);
        pending = '';
      } else if (token === 'T*' || ((token === 'Td' || token === 'TD') && number !== 0)) line();
      else if (token === 'Tm') {
        if (lastY !== null && number !== lastY) line();
        lastY = number;
      } else if (Number.isFinite(+token)) {
        number = +token;
        if (pending && number < -200 && pending.length <= max) pending += ' ';
      }
    }
  }

  async function pdf() {
    const raw = binary(bytes);
    check(raw.slice(0, 1024).includes('%PDF-'));
    if (/\/Encrypt\b/.test(raw)) {
      warning = '암호가 설정된 PDF입니다. 암호를 해제한 사본이 필요합니다.';
      return;
    }
    const objects = new Map();
    const objectStart = /(\d{1,10})\s+\d{1,6}\s+obj\b/g;
    for (let match; (match = objectStart.exec(raw)); ) {
      const pos = objectStart.lastIndex;
      let end = raw.indexOf('endobj', pos);
      if (end < 0) break;
      const body = raw.slice(pos, end);
      const header = /\bstream(?:\r\n|\r|\n)/.exec(body);
      const item = { dict: header ? body.slice(0, header.index) : body };
      if (header) {
        const start = pos + header.index + header[0].length;
        const len = /\/Length\s+(\d+)(?:\s+(\d+)\s+R)?/.exec(item.dict);
        let finish = len && !len[2] ? start + Number(len[1]) : -1;
        if (finish < start || !/^\s*endstream/.test(raw.slice(finish, finish + 32))) {
          finish = raw.indexOf('endstream', start);
          check(finish >= start);
          if (raw[finish - 1] === '\n') finish--;
          if (raw[finish - 1] === '\r') finish--;
        }
        end = raw.indexOf('endobj', finish);
        check(end >= finish);
        item.stream = bytes.subarray(start, finish);
      }
      if (objects.size >= 8192 || item.dict.length > 512 * 1024) throw stop;
      objects.set(Number(match[1]), item);
      objectStart.lastIndex = end + 6;
    }
    async function stream(item) {
      if (!item?.stream) return '';
      if (item.content !== undefined) return item.content;
      let data = item.stream;
      if (/\/ASCII85Decode\b/.test(item.dict)) data = ascii85(data);
      if (/\/FlateDecode\b/.test(item.dict)) item.content = await pdfInflate(data);
      else if (!/\/Filter\b/.test(item.dict) || /\/ASCII85Decode\b/.test(item.dict)) {
        budget(data.length);
        item.content = binary(data);
      } else {
        warning = pdfWarning;
        item.content = '';
      }
      return item.content;
    }
    for (const item of objects.values()) {
      if (!item.stream || !/\/Type\s*\/ObjStm\b/.test(item.dict)) continue;
      const content = await stream(item);
      const first = Number(/\/First\s+(\d+)/.exec(item.dict)?.[1]);
      check(Number.isInteger(first) && first > 0 && first <= content.length);
      const pairs = content.slice(0, first).trim().split(/\s+/, 16385);
      if (pairs.length > 16384 || objects.size + pairs.length / 2 > 8192) throw stop;
      for (let i = 0; i + 1 < pairs.length; i += 2) {
        const begin = first + Number(pairs[i + 1]);
        const end = i + 3 < pairs.length ? first + Number(pairs[i + 3]) : content.length;
        check(begin >= first && begin <= end && end <= content.length);
        objects.set(Number(pairs[i]), { dict: content.slice(begin, end) });
      }
    }
    const ref = (str, key) => Number(new RegExp('/' + key + '\\s+(\\d+)\\s+\\d+\\s+R').exec(str)?.[1]);
    const maps = new Map();
    let work = 24 * MiB;
    function charge(s) {
      work -= s.length + 32;
      if (work < 0) throw stop;
      return s;
    }
    function dict(id) {
      return charge(objects.get(id)?.dict || '');
    }
    async function fontsFor(page) {
      const fonts = new Map();
      let source = page;
      for (let i = 0; i < 16 && !/\/Resources\b/.test(source) && ref(source, 'Parent'); i++)
        source = dict(ref(source, 'Parent'));
      source = dict(ref(source, 'Resources')) || source;
      source = dict(ref(source, 'Font')) || source;
      for (const m of source.matchAll(/\/([^\s<>{}\[\]()%/]{1,128})\s+(\d+)\s+\d+\s+R/g)) {
        const font = dict(+m[2]),
          id = ref(font, 'ToUnicode');
        if (!font) continue;
        if (id && !maps.has(id)) maps.set(id, cmap(await stream(objects.get(id))));
        fonts.set(m[1], {
          map: maps.get(id),
          unicode: !id && /\/UniKS-(?:UCS2|UTF16)/.test(font),
          cid: /\/Identity-[HV]\b/.test(font),
        });
      }
      return fonts;
    }
    // A PDF may store page objects out of display order, including unused pages
    // left behind by an edit. Prefer the catalog's reachable page tree.
    const pages = [],
      visited = new Set();
    function visit(id, depth) {
      if (depth > 48 || pages.length >= 512) throw stop;
      check(!visited.has(id));
      visited.add(id);
      const page = dict(id);
      if (/\/Type\s*\/Page\b/.test(page)) {
        pages.push(objects.get(id));
        return;
      }
      const kids = /\/Kids\s*\[([^\]]*)\]/.exec(page)?.[1] || dict(ref(page, 'Kids'));
      for (const m of kids.matchAll(/(\d{1,10})\s+\d{1,6}\s+R/g)) visit(Number(m[1]), depth + 1);
    }
    let catalog;
    for (const item of objects.values()) if (/\/Type\s*\/Catalog\b/.test(item.dict)) catalog = item;
    const root = catalog && ref(catalog.dict, 'Pages');
    if (root) visit(root, 0);
    else
      for (const item of objects.values()) {
        if (/\/Type\s*\/Page\b/.test(item.dict)) pages.push(item);
      }
    if (pages.length > 512) throw stop;
    for (const item of pages) {
      const fonts = await fontsFor(item.dict);
      let refs = /\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/.exec(item.dict)?.[1] || '';
      const list = objects.get(parseInt(refs, 10));
      if (list && !list.stream) refs = charge(list.dict);
      for (const m of refs.matchAll(/(\d{1,10})\s+\d{1,6}\s+R/g)) {
        const part = objects.get(Number(m[1]));
        if (part?.stream && !/\/Subtype\s*\/Image/.test(part.dict))
          textOperators(charge(await stream(part)), fonts);
      }
    }
    if (!root && !pages.length) {
      for (const item of objects.values()) {
        if (item.stream && !/\/(?:Type|Subtype|Length1)\b/.test(item.dict))
          textOperators(charge(await stream(item)), new Map());
      }
    }
  }

  try {
    if (!bytes?.length) return { text: '', truncated: false, notice: '빈 파일입니다.' };
    if (bytes.length > 8 * MiB) throw stop;
    if (['docx', 'pptx', 'xlsx', 'hwpx'].includes(format)) office();
    else if (format === 'pdf') await pdf();
    else if (
      /^(txt|text|md|markdown|csv|tsv|json|jsonl|ndjson|log|xml|html?|css|js|mjs|cjs|ts|jsx|tsx|py|ya?ml|sql|ini|toml|java|go|rs|rb|sh|c|cpp|h|hpp|php|r|srt|vtt)$/.test(
        format,
      )
    )
      add(plain(bytes, true));
    else warning = '텍스트 추출을 지원하지 않는 형식입니다. 원본 파일을 확인하세요.';
  } catch (e) {
    if (e === stop) {
      warning = truncated
        ? '텍스트가 길어 앞 60,000자까지만 표시합니다.'
        : '문서 처리 한도에 도달했습니다. 원본 파일을 확인하세요.';
      truncated = true;
    } else
      warning = '파일 형식 또는 압축·인코딩 문제로 텍스트를 온전히 읽지 못했습니다. 원본 파일을 확인하세요.';
  }
  text = text
    .replace(/\r\n?/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .trimEnd();
  if (!text.trim() && !warning)
    warning =
      format === 'pdf'
        ? '읽을 수 있는 텍스트가 없습니다. 스캔 PDF는 문자 인식(OCR)이 필요합니다.'
        : '문서에서 읽을 수 있는 텍스트를 찾지 못했습니다. 원본 파일을 확인하세요.';
  return { text, truncated, notice: warning };
}
