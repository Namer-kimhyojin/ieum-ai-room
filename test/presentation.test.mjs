import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { runInNewContext } from 'node:vm';
import { crc32 } from 'node:zlib';

// Load only browser/Worker code. No DOM, platform fonts or network required.
const source = ['documents', 'compose', 'presentation']
  .map((name) => readFileSync(new URL('../shared/' + name + '.js', import.meta.url), 'utf8'))
  .join('\n');
const { makePresentation, composeExample } = runInNewContext(
  source + '\n;({makePresentation,composeExample})',
  { TextEncoder, Uint8Array, DataView },
  { codeGeneration: { strings: false, wasm: false } },
);
function deck(data) {
  assert.ok(data instanceof Uint8Array);
  assert.ok(data.length < 8 * 1024 * 1024);
  const buf = Buffer.from(data),
    parts = new Map();
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    assert.equal(buf.readUInt16LE(at + 8), 0);
    const pathEnd = at + 30 + buf.readUInt16LE(at + 26);
    const name = buf.toString('utf8', at + 30, pathEnd);
    const start = pathEnd + buf.readUInt16LE(at + 28);
    const end = start + buf.readUInt32LE(at + 18);
    assert.equal(crc32(buf.subarray(start, end)), buf.readUInt32LE(at + 14));
    assert.equal(parts.has(name), false);
    parts.set(name, buf.toString('utf8', start, end));
    at = end;
  }
  assert.equal(buf.readUInt32LE(at), 0x02014b50);
  const slides = [];
  for (const [key, xml] of parts) {
    assert.doesNotMatch(xml, /TargetMode="External"|<p:pic\b|<p:oleObj\b|<a:hlinkClick\b/);
    if (key.endsWith('.rels')) {
      const folder = posix.dirname(posix.dirname(key));
      for (const [, target] of xml.matchAll(/ Target="([^"]+)"/g))
        assert.ok(parts.has(posix.join(folder, target)), key + ' → ' + target);
    }
    if (!/^ppt\/slides\/slide\d+\.xml$/.test(key)) continue;
    slides.push(xml);
    const ids = [...xml.matchAll(/<p:cNvPr id="(\d+)"/g)].map((m) => m[1]);
    assert.equal(ids.length, new Set(ids).size);
    for (const [, x, y, w, h] of xml.matchAll(
      /<a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/g,
    )) {
      assert.ok(
        +x >= 0 && +y >= 0 && +x + +w <= 12192000 && +y + +h <= 6858000,
        key + ' contains a shape outside the slide',
      );
    }
  }
  const main = parts.get('ppt/presentation.xml');
  assert.match(main, /<p:sldSz cx="12192000" cy="6858000" type="screen16x9"/);
  assert.equal((main.match(/<p:sldId /g) || []).length, slides.length);
  return { slides, parts };
}
const content = (xml) =>
  [...xml.matchAll(/<a:t>(.*?)<\/a:t>/gs)]
    .map((m) => m[1])
    .join('')
    .replace(/\s/g, '');

test('PPTX uses editable Korean text, a native budget table and internal master/layout links', () => {
  const d = { ...composeExample(), version: 4 };
  const data = makePresentation(d);
  assert.deepEqual(makePresentation(d), data);
  const { slides, parts } = deck(data);
  assert.equal(slides.length, 5);
  assert.ok(parts.has('ppt/slideMasters/slideMaster1.xml'));
  assert.ok(parts.has('ppt/slideLayouts/slideLayout1.xml'));
  assert.ok(parts.has('ppt/theme/theme1.xml'));
  assert.match(slides[0], /name="행사명"/);
  const text = content(slides.join(''));
  for (const key of [
    'title',
    'date',
    'time',
    'place',
    'purpose',
    'audience',
    'registration',
    'preparation',
    'manager',
    'notice',
  ])
    assert.ok(text.includes(d[key].replace(/\s/g, '')), key);
  for (const line of d.schedule.split('\n')) assert.ok(text.includes(line.replace(/\s/g, '')));
  assert.ok(text.includes('100명') && text.includes('v4'));
  const budget = slides.find((s) => s.includes('<a:tbl>'));
  assert.equal(budget.match(/<a:gridCol /g).length, 5);
  assert.equal(budget.match(/<a:tr /g).length, 5);
  assert.ok(content(budget).includes('교재비100부8,000800,000'));
  assert.ok(content(budget).includes('합계3,000,000원잔액0원1인당금액30,000원'));
});

test('PPTX escapes XML, keeps authored punctuation and omits private instructions and sources', () => {
  const special = 'A&B <발표> "한글" 🌱';
  const { slides, parts } = deck(
    makePresentation({
      ...composeExample(),
      title: special,
      notice: '</a:t><a:hlinkClick/> & 숫자 10%',
      request: '비공개지시',
      sources: { place: '내부출처' },
    }),
  );
  assert.match(content(slides[0]), /A&amp;B&lt;발표&gt;&quot;한글&quot;🌱/);
  assert.match(content(slides.at(-1)), /&lt;\/a:t&gt;&lt;a:hlinkClick\/&gt;&amp;숫자10%/);
  assert.doesNotMatch([...parts.values()].join(''), /비공개지시|내부출처|가상 교육 예시/);
});

test('long Korean text and 30 line items paginate without losing characters or overflowing the canvas', () => {
  const d = {
    ...composeExample(),
    capacity: 999999,
    budget: 999999999999,
    title: '한'.repeat(90),
    place: '길'.repeat(120),
    purpose: '목'.repeat(800),
    audience: '대'.repeat(800),
    preparation: '준'.repeat(800),
    manager: '팀'.repeat(800),
    registration: '접'.repeat(180),
    notice: '녘'.repeat(800),
    schedule: '09:00 ~ 11:30 ' + '열'.repeat(780),
    items: Array.from({ length: 30 }, (_, i) => ({
      name: '품목' + String(i + 1).padStart(2, '0') + '품'.repeat(36),
      unit: '권'.repeat(8),
      quantity: i ? 999999 : 1,
      price: i ? 0 : 999999999999,
    })),
  };
  const { slides } = deck(makePresentation(d));
  const text = content(slides.join(''));
  assert.equal(content(slides[0]).split('한').length - 1, 90);
  for (const [glyph, n] of [
    ['녘', 800],
    ['권', 8 * 30],
    ['열', 780],
    ['접', 180],
    ['팀', 800],
  ])
    assert.equal(text.split(glyph).length - 1, n, glyph);
  for (const item of d.items) assert.ok(text.includes(item.name), item.name);
  const tables = slides.filter((s) => s.includes('<a:tbl>'));
  assert.ok(tables.length > 1);
  for (const s of tables) {
    assert.match(s, /<a:t>단가 \(원\)<\/a:t>/);
    assert.ok(content(s).includes('합계999,999,999,999원'));
  }
  assert.equal(
    tables.reduce((n, s) => n + s.match(/<a:tr /g).length - 1, 0),
    30,
  );
});

test('missing required fields and invalid money fail before creating a partial presentation', () => {
  for (const bad of [
    { purpose: '' },
    { schedule: ' ' },
    { items: [] },
    { capacity: 0 },
    { budget: 1.5 },
    { items: [{ name: '행', unit: '회', price: 999999999999, quantity: 2 }] },
  ])
    assert.throws(() => makePresentation({ ...composeExample(), ...bad }));
  const { slides } = deck(makePresentation({ ...composeExample(), notice: '' }));
  assert.ok(content(slides.at(-1)).includes('현장접수'));
});

test('Hangul from a decomposed clipboard stays whole at slide and paragraph breaks', () => {
  const title = '한글날'.repeat(10);
  const ready = deck(makePresentation({ ...composeExample(), title: title.normalize('NFD') }));
  assert.ok(content(ready.slides[0]).includes(title));
  assert.equal(
    ready.parts.get('ppt/theme/theme1.xml').match(/<a:font script="Hang" typeface="맑은 고딕"\/>/g).length,
    2,
  );
});
