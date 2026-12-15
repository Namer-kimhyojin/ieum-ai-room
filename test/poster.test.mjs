import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { crc32, inflateSync } from 'node:zlib';

const sources = ['notice', 'poster', 'documents', 'compose']
  .map((name) => readFileSync(new URL('../shared/' + name + '.js', import.meta.url), 'utf8'))
  .join('\n');
const api =
  '({makePoster,posterIssues,posterLayout,composeExample,composeBundle,checkCompose,makeNoticePdf})';
const worker = runInNewContext(
  sources + '\n;' + api,
  { TextEncoder, TextDecoder, Uint8Array, crypto: globalThis.crypto },
  { codeGeneration: { strings: false, wasm: false } },
);
// Separate JS context, same code as the browser script. No access to a host canvas.
const client = await import(
  'data:text/javascript;base64,' + Buffer.from(sources + '\nexport default ' + api).toString('base64')
);
const { makePoster, posterIssues, posterLayout, composeExample, composeBundle, checkCompose, makeNoticePdf } =
  client.default;
const example = Object.freeze({ ...composeExample(), formats: ['png'] });
const digest = (data) => createHash('sha256').update(data).digest('hex');

// Check the PNG with an independent decoder, including each chunk's CRC and
// zlib's Adler-32 checksum. Participant content must be drawn in pixels only.
function decode(bytes) {
  assert.ok(bytes instanceof Uint8Array && bytes.length < 8 * 1024 * 1024);
  const data = Buffer.from(bytes);
  assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const chunks = {};
  let p = 8;
  while (p < data.length) {
    const n = data.readUInt32BE(p);
    const type = data.toString('ascii', p + 4, p + 8);
    assert.ok(n <= data.length - p - 12 && !Object.hasOwn(chunks, type));
    const chunk = data.subarray(p + 4, p + 8 + n);
    assert.equal(data.readUInt32BE(p + 8 + n), crc32(chunk), type + ' CRC');
    chunks[type] = chunk.subarray(4);
    p += n + 12;
  }
  assert.equal(p, data.length);
  assert.deepEqual(Object.keys(chunks), ['IHDR', 'PLTE', 'IDAT', 'IEND']);
  assert.equal(chunks.IEND.length, 0);
  assert.equal(chunks.IHDR.readUInt32BE(0), 1080);
  assert.equal(chunks.IHDR.readUInt32BE(4), 1350);
  assert.deepEqual([...chunks.IHDR.subarray(8)], [8, 3, 0, 0, 0]);
  assert.equal(chunks.PLTE.length % 3, 0);
  const count = chunks.PLTE.length / 3;
  assert.ok(count >= 16 && count <= 256);
  const pixels = inflateSync(chunks.IDAT, { maxOutputLength: 1350 * 1081 });
  assert.equal(pixels.length, 1350 * 1081);
  for (let y = 0; y < 1350; y++) {
    const row = y * 1081;
    assert.equal(pixels[row], 0);
    for (let x = 1; x <= 1080; x++) if (pixels[row + x] >= count) assert.fail('undefined palette entry');
  }
  return pixels;
}

test('poster is byte identical in two JS contexts and excludes internal assignment and budget information', () => {
  const bytes = makePoster(example);
  const raw = decode(bytes);
  const other = worker.makePoster({
    ...example,
    budget: 0,
    manager: '내부 담당자',
    request: '비공개 지시',
    sources: {},
    items: [],
  });
  assert.equal(digest(other), digest(bytes));
  for (const [start, end] of [
    [105, 246],
    [850, 910],
    [964, 1008],
    [1045, 1113],
    [1160, 1240],
  ]) {
    assert.ok(raw.subarray(start * 1081, end * 1081).includes(1), 'expected dark text near y=' + start);
  }
});

test('T44 checks the actual Korean lines and stops instead of clipping any field', () => {
  const d = {
    ...example,
    title: '봄'.repeat(40),
    place: '관'.repeat(48),
    registration: '신'.repeat(72),
    notice: '삶'.repeat(180),
    capacity: 999999,
  };
  const layout = posterLayout(d);
  assert.deepEqual(layout.errors, []);
  for (const [key, label, length, lines] of [
    ['title', '행사명', 40, 3],
    ['place', '장소', 48, 3],
    ['registration', '접수 방법', 72, 4],
    ['notice', '문안', 180, 7],
  ]) {
    assert.equal(layout[key].lines.join(''), d[key]);
    assert.ok(layout[key].lines.length <= lines);
    assert.throws(() => makePoster({ ...d, [key]: d[key] + '가' }), new RegExp(label + '.*' + length + '자'));
    assert.throws(
      () => makePoster({ ...d, [key]: '줄\n'.repeat(lines) + '끝' }),
      new RegExp(label + '.*' + lines + '줄'),
    );
  }
  const raw = decode(makePoster(d));
  const bottom = raw.subarray(1320 * 1081);
  assert.ok(
    bottom.every((i) => i === 0),
    'text reaches bottom edge',
  );
  assert.throws(() => makePoster({ ...d, title: '교육 🚀' }), /지원하지 않는 문자.*U\+1F680.*행사명/);
});

test('T44 capacity contradictions stop the PNG bundle and a changed capacity changes the actual poster pixels', async () => {
  const d = { ...example, notice: '정원은 120명입니다.' };
  assert.ok(checkCompose(d).errors.some((e) => e.includes('120명') && e.includes('100명')));
  await assert.rejects(composeBundle(d), /정원.*120명/);
  const a = decode(makePoster(example));
  const b = decode(makePoster({ ...example, capacity: 120 }));
  assert.ok(a.subarray(846 * 1081, 913 * 1081).compare(b.subarray(846 * 1081, 913 * 1081)) !== 0);
  const files = await composeBundle({ ...d, capacity: 120 }, 3);
  assert.deepEqual(
    files.map((f) => f.format),
    ['png', 'zip'],
  );
  assert.equal(files[0].sha256, digest(files[0].data));
  decode(files[0].data);
});

test('Korean punctuation and the full printable ASCII range render without platform fonts', () => {
  const d = {
    ...example,
    title: '한글 & AI 「배움」',
    place: '시민회관 3층 (B) / C-1',
    registration: '① 예약 ② 현장 접수 ☎ 000-1234',
    notice:
      '※ 학부모·청소년 행사 12:00~13:30 ✓★ → 100%\n' +
      Array.from({ length: 94 }, (_, i) => String.fromCharCode(i + 33)).join(''),
  };
  assert.deepEqual(posterIssues(d), []);
  decode(makePoster(d));
});

test('the only change in the reference PDF is the print-size preference and derived offsets', () => {
  const fixture = {
    title: '시민 AI 교육',
    date: '2027-03-20',
    time: '14:00',
    place: '시민회관',
    capacity: 100,
    registration: '현장 접수',
    notice:
      '교육 시작 10분 전까지 접수대에서 이름을 확인하고 교재를 받아 주세요. 실습에는 개인 정보를 사용하지 않습니다.',
  };
  const pref = ' /ViewerPreferences << /PrintScaling /None >>';
  const pdf = Buffer.from(makeNoticePdf(fixture)).toString('ascii');
  assert.ok(pdf.includes(pref));
  const normalized = pdf
    .replace(pref, '')
    .replace(/^(\d{10}) 00000 n /gm, (line, offset) =>
      Number(offset) < pdf.indexOf(pref)
        ? line
        : String(Number(offset) - pref.length).padStart(10, '0') + ' 00000 n ',
    )
    .replace(/startxref\n(\d+)\n/, (_, offset) => 'startxref\n' + (Number(offset) - pref.length) + '\n');
  assert.equal(digest(normalized), '4d56cb9d38c5e57452d672c6dbe40d4185d49a4d2b941775088dec6baeb8d8cc');
});
