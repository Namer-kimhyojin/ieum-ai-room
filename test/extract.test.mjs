// In-process fixtures only. The deployed Worker has no Node imports.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { constants, crc32, deflateRawSync, deflateSync } from 'node:zlib';

const source = readFileSync(new URL('../worker/extract.js', import.meta.url), 'utf8');
const { extractFileText: extract } = await import(
  'data:text/javascript;base64,' + Buffer.from(source + '\nexport {extractFileText};').toString('base64')
);
const ok = (text) => ({ text, truncated: false, notice: '' });

// The ZIP contains only the XML parts needed by each fixture. Exercise raw
// stored, fixed-Huffman and dynamic-Huffman blocks against Node's encoder.
function archive(files, options = {}) {
  const chunks = [],
    directory = [];
  let offset = 0;
  for (const [entry, text] of Object.entries(files)) {
    const name = Buffer.from(entry),
      data = Buffer.from(text);
    const encoded = options.store ? data : deflateRawSync(data, options);
    const local = Buffer.alloc(30),
      central = Buffer.alloc(46);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(options.store ? 0 : 8, 8);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(encoded.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4, 30);
    central.writeUInt32LE(offset, 42);
    chunks.push(local, name, encoded);
    directory.push(central, name);
    offset += local.length + name.length + encoded.length;
  }
  const end = Buffer.alloc(22),
    index = Buffer.concat(directory);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(directory.length / 2, 8);
  end.writeUInt16LE(directory.length / 2, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, index, end]);
}

test('UTF-8, UTF-16, CSV and code are inert text; long output stops before splitting an emoji', async () => {
  const value = '가,나\t한글\n=3+3';
  for (const ext of [
    'txt',
    'csv',
    'tsv',
    'md',
    'json',
    'xml',
    'html',
    'css',
    'js',
    'py',
    'yaml',
    'yml',
    'sql',
  ])
    assert.deepEqual(await extract('문서.' + ext, Buffer.from('\ufeff' + value)), ok(value));
  assert.deepEqual(await extract('자료.txt', Buffer.from('\ufeff' + value, 'utf16le')), ok(value));
  const long = await extract('긴 글.md', Buffer.from('가'.repeat(59999) + '🌏끝'));
  assert.equal(long.text, '가'.repeat(59999));
  assert.equal(long.truncated, true);
  assert.match(long.notice, /60,000/);
});

test('DOCX reconstructs runs, entities and paragraphs without reading metadata or unrelated parts', async () => {
  const p = '<w:p><w:r><w:t>내일 </w:t></w:r><w:r><w:t>행사 &amp; &#xB0A0;씨</w:t></w:r></w:p>';
  const files = {
    'word/document.xml': '<w:document>' + p.repeat(1000) + '</w:document>',
    'word/comments.xml': '<w:t>숨긴 메모</w:t>',
    'word/media/image1.jpg': '이미지',
  };
  for (const opts of [{ store: true }, { level: 0 }, { strategy: constants.Z_FIXED }, { level: 9 }]) {
    const zip = archive(files, opts);
    const untouched = Buffer.from(zip);
    assert.deepEqual(await extract('보고서.DOCX', zip), ok(Array(1000).fill('내일 행사 & 날씨').join('\n')));
    assert.deepEqual(zip, untouched);
  }
});

test('HWPX sections and PPTX slides use numeric order, preserving Korean text and explicit breaks', async () => {
  const hwpx = archive({
    'Contents/section10.xml': '<hp:p><hp:t>맺음말</hp:t></hp:p>',
    'Contents/section2.xml': '<hp:p><hp:t>첫째<hp:lineBreak/>둘째</hp:t></hp:p>',
    'Preview/PrvText.txt': '중복',
  });
  assert.deepEqual(await extract('보고.hwpx', hwpx), ok('첫째\n둘째\n맺음말'));
  const pptx = archive({
    'ppt/slides/slide10.xml': '<a:p><a:r><a:t>마지막</a:t></a:r></a:p>',
    'ppt/slides/slide2.xml': '<a:p><a:r><a:t>제목</a:t></a:r></a:p>',
    'ppt/notesSlides/notesSlide2.xml': '<a:t>발표자 메모</a:t>',
  });
  assert.deepEqual(await extract('발표.pptx', pptx), ok('제목\n마지막'));
});

test('XLSX resolves shared rich text, inline strings, blank cells and cached values without executing formulas', async () => {
  const zip = archive({
    'xl/worksheets/sheet2.xml': '<row><c t="inlineStr"><is><t>완료</t></is></c></row>',
    'xl/worksheets/sheet1.xml': '<row><c r="A1" t="s"><v>0</v></c><c r="C1"><f>1+1</f><v>2</v></c></row>',
    'xl/sharedStrings.xml': '<sst><si><r><t>참여</t></r><r><t> 인원</t></r></si></sst>',
  });
  assert.deepEqual(await extract('자료.xlsx', zip), ok('참여 인원\t\t2\n완료'));
});

// Minimal page objects to exercise PDF text operators and ToUnicode ranges
// independently of renderer-specific object numbering or compressed offsets.
function pdf(content, cmap = '') {
  const stream = (s) => {
    const encoded = deflateSync(Buffer.from(s, 'latin1'));
    return (
      '<< /Length ' +
      encoded.length +
      ' /Filter /FlateDecode >>\nstream\n' +
      encoded.toString('latin1') +
      '\nendstream'
    );
  };
  return Buffer.from(
    [
      '%PDF-1.7',
      '1 0 obj << /Type /Page /Resources 2 0 R /Contents [4 0 R] >> endobj',
      '2 0 obj << /Font << /F0 3 0 R >> >> endobj',
      '3 0 obj << /Type /Font ' + (cmap ? '/Encoding /Identity-H /ToUnicode 5 0 R' : '') + ' >> endobj',
      '4 0 obj ' + stream(content) + ' endobj',
      '5 0 obj ' + stream(cmap) + ' endobj',
      '%%EOF',
    ].join('\n'),
    'latin1',
  );
}

test('PDF Flate streams decode Korean bfchar and both forms of bfrange, with multi-glyph and literal text', async () => {
  const map =
    '1 beginbfchar <0001> <D55CAE00> endbfchar\n2 beginbfrange <0002> <0003> <AC00> <0004> <0005> [<B098> <B2E4>] endbfrange';
  const doc = pdf('BT /F0 14 Tf [<0001> -300 <00020003>] TJ T* <00040005> Tj ET', map);
  assert.deepEqual(await extract('안내.pdf', doc), ok('한글 가각\n나다'));
  const text = pdf('BT /F0 12 Tf (hello \\(A\\)\\040world) Tj T* [(one) -250 (two)] TJ ET');
  assert.deepEqual(await extract('test.pdf', text), ok('hello (A) world\none two'));
});

test('PDF page order follows the active page tree and excludes unreferenced text streams', async () => {
  const pages = ['unused', 'second', 'first'];
  const objects = pages.flatMap((text, i) => [
    3 + i + ' 0 obj << /Type /Page /Contents ' + (6 + i) + ' 0 R >> endobj',
    6 + i + ' 0 obj << >>\nstream\nBT (' + text + ') Tj ET\nendstream\nendobj',
  ]);
  const doc = Buffer.from(
    [
      '%PDF-1.7',
      '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
      '2 0 obj << /Type /Pages /Kids [5 0 R 4 0 R] /Count 2 >> endobj',
      ...objects,
      '%%EOF',
    ].join('\n'),
  );
  assert.deepEqual(await extract('order.pdf', doc), ok('first\nsecond'));
});

test('Korean PDF generated with PyMuPDF and a built-in UniKS font', async () => {
  const data = Buffer.from(
    'JVBERi0xLjcKJcK1wrYKCjEgMCBvYmoKPDwvVHlwZS9DYXRhbG9nL1BhZ2VzIDIgMCBSPj4KZW5kb2JqCgoyIDAgb2JqCjw8L1R5cGUvUGFnZXMvQ291bnQgMS9LaWRzWzQgMCBSXT4+CmVuZG9iagoKMyAwIG9iago8PC9Gb250PDwva29yZWEgNSAwIFI+Pj4+CmVuZG9iagoKNCAwIG9iago8PC9UeXBlL1BhZ2UvTWVkaWFCb3hbMCAwIDU5NSA4NDJdL1JvdGF0ZSAwL1Jlc291cmNlcyAzIDAgUi9QYXJlbnQgMiAwIFIvQ29udGVudHNbOCAwIFJdPj4KZW5kb2JqCgo1IDAgb2JqCjw8L1R5cGUvRm9udC9TdWJ0eXBlL1R5cGUwL0Jhc2VGb250L0RvdHVtL0VuY29kaW5nL1VuaUtTLVVURjE2LUgvRGVzY2VuZGFudEZvbnRzWzYgMCBSXT4+CmVuZG9iagoKNiAwIG9iago8PC9UeXBlL0ZvbnQvU3VidHlwZS9DSURGb250VHlwZTAvQmFzZUZvbnQvRG90dW0vQ0lEU3lzdGVtSW5mbzw8L1JlZ2lzdHJ5KEFkb2JlKS9PcmRlcmluZyhLb3JlYTEpL1N1cHBsZW1lbnQgMj4+L0ZvbnREZXNjcmlwdG9yIDcgMCBSPj4KZW5kb2JqCgo3IDAgb2JqCjw8L1R5cGUvRm9udERlc2NyaXB0b3IvRm9udE5hbWUoRG90dW0pL0ZvbnRCQm94Wy0yMDAgLTIwMCAxMjAwIDEyMDBdL0ZsYWdzIDQvSXRhbGljQW5nbGUgMC9Bc2NlbnQgMTAwMC9EZXNjZW50IC0yMDAvU3RlbVYgODA+PgplbmRvYmoKCjggMCBvYmoKPDwvTGVuZ3RoIDg0L0ZpbHRlci9GbGF0ZURlY29kZT4+CnN0cmVhbQp42uMq5HIK4TJUMABCQwVTAwVzUyOFkFwu/ez8otREBUNjhZA0hWibZHNzk2QgMjAwMkhKMrZINjQEsw0MjA2BGMgwNraLDfHicg3hCuQCADq2E20KZW5kc3RyZWFtCmVuZG9iagoKeHJlZgowIDkKMDAwMDAwMDAwMCA2NTUzNSBmIAowMDAwMDAwMDE2IDAwMDAwIG4gCjAwMDAwMDAwNjIgMDAwMDAgbiAKMDAwMDAwMDExNCAwMDAwMCBuIAowMDAwMDAwMTU2IDAwMDAwIG4gCjAwMDAwMDAyNjMgMDAwMDAgbiAKMDAwMDAwMDM2OSAwMDAwMCBuIAowMDAwMDAwNTIxIDAwMDAwIG4gCjAwMDAwMDA2NjQgMDAwMDAgbiAKCnRyYWlsZXIKPDwvU2l6ZSA5L1Jvb3QgMSAwIFI+PgpzdGFydHhyZWYKODE2CiUlRU9GCg==',
    'base64',
  );
  assert.deepEqual(await extract('문서.pdf', data), ok('이음 문서 123'));
});

test('empty, scanned, unsupported and corrupt files keep their bytes and return an actionable notice', async () => {
  const bad = archive({ 'word/document.xml': '<w:t>수정 전</w:t>' }, { store: true });
  bad[bad.indexOf('<w:t>') + 5] ^= 1;
  for (const [name, file] of [
    ['문서.docx', bad],
    ['압축.xlsx', Buffer.from('PK')],
    ['빈.txt', Buffer.alloc(0)],
    ['원본.hwp', Buffer.from('hwp')],
    ['기타.pdf', Buffer.from('not pdf')],
    ['암호.pdf', Buffer.from('%PDF-1.4\n/Encrypt 2 0 R')],
    ['문서.docx', archive({ 'word/document.xml': '<!DOCTYPE data><w:t>읽지 않음</w:t>' })],
  ]) {
    const before = Buffer.from(file);
    const result = await extract(name, file);
    assert.equal(result.text, '');
    assert.ok(result.notice);
    assert.deepEqual(file, before);
  }
  const scan = await extract('스캔.pdf', pdf('q /Im1 Do Q'));
  assert.equal(scan.text, '');
  assert.match(scan.notice, /OCR/);
});

test('input and decompression budgets bound oversized documents and stop expanding repeated cells', async () => {
  const large = 'x'.repeat(4 * 1024 * 1024 + 1);
  for (const [name, data] of [
    ['large.docx', archive({ 'word/document.xml': large })],
    ['large.pdf', pdf(large)],
    ['large.txt', Buffer.alloc(8 * 1024 * 1024 + 1)],
  ]) {
    const result = await extract(name, data);
    assert.equal(result.text, '');
    assert.equal(result.truncated, true);
    assert.match(result.notice, /한도/);
  }
  const many = archive({
    'xl/sharedStrings.xml': '<si><t>' + '가'.repeat(1000) + '</t></si>',
    'xl/worksheets/sheet1.xml': '<row><c t="s"><v>0</v></c></row>'.repeat(5000),
  });
  const result = await extract('many.xlsx', many);
  assert.equal(result.truncated, true);
  assert.equal(result.text.length, 60000);
});
