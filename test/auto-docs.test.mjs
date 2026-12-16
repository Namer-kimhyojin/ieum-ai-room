import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { execFileSync } from 'node:child_process';
import { crc32, inflateSync } from 'node:zlib';

const src = [
  'shared/documents',
  'shared/notice',
  'shared/hangul',
  'shared/presentation',
  'shared/poster',
  'shared/auto-docs',
  'worker/extract',
]
  .map((file) => readFileSync(file + '.js', 'utf8'))
  .join('\n;\n');
const { autoDocument, extractFileText } = runInNewContext(
  src + '\n;({autoDocument,extractFileText})',
  { Uint8Array, TextEncoder, TextDecoder, DataView },
  { codeGeneration: { strings: false, wasm: false } },
);
const sample = Object.freeze({
  scope: 'debate',
  id: 42,
  title: '마을 강좌 <시간> & 선택',
  text: '요약\n평일 저녁과 토요일 오전을 비교했습니다.\n합의 사항\n한 번 진행합니다.\n이견\n야간 이동 부담\n미결 사항\n대관료 미정\n권고안\n오전 10시를 검토합니다.\n=SUM(1,2)\n<문안> & 기호 🗓',
  secret: '사적인 업무 지시',
  source: '공유 전 원문',
  files: [{ name: '보안 파일' }],
});
const office = ['hwpx', 'docx', 'xlsx', 'pptx'];
const inspect = String.raw`
import io,json,sys,zipfile
from xml.etree import ElementTree as ET
z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
assert z.testzip() is None and len(z.namelist())==len(set(z.namelist()))
content=[]
for name in z.namelist():
  raw=z.read(name).decode('utf8')
  for private in ('사적인 업무 지시','공유 전 원문','보안 파일','TargetMode="External"','운영계획서','참가 안내문','세부 예산'):
    assert private not in raw, (name,private)
  if name.endswith(('.xml','.rels','.rdf','.hpf')):
    root=ET.fromstring(raw)
    for x in root.iter():
      assert x.tag.split('}')[-1]!='f', 'unexpected spreadsheet formula'
    if name.startswith('ppt/slides/slide') or name in ('word/document.xml','xl/worksheets/sheet1.xml','Contents/section0.xml'):
      content.append(''.join(root.itertext()))
if 'mimetype' in z.namelist():
  assert z.namelist()[0]=='mimetype' and z.read('mimetype')==b'application/hwp+zip'
  assert z.getinfo('mimetype').compress_type==0 and 'Preview/PrvText.txt' in z.namelist()
print(json.dumps(content,ensure_ascii=False))
`;
function parts(b) {
  assert.ok(b instanceof Uint8Array);
  return JSON.parse(execFileSync('python3', ['-c', inspect], { input: b, maxBuffer: 4 * 1024 * 1024 }));
}

test('보고서 · 한글과 오피스 문서 네 종류에 원문과 구분을 표시하고 미검토 취합본을 명시한다', async () => {
  for (const format of office) {
    const bytes = await autoDocument(sample, format);
    const text = parts(bytes).join('');
    assert.ok(text.includes('토론 #42 · 최종 보고'), format);
    for (const row of [sample.title, ...sample.text.split('\n')])
      assert.ok(text.includes(row), format + ' ' + row);
    assert.deepEqual(bytes, await autoDocument({ ...sample, source: '승인되지 않은 변경' }, format));
    const draft = await autoDocument({ ...sample, kind: 'draft', scope: 'job' }, format);
    const draftText = parts(draft).join('');
    assert.ok(draftText.includes('업무 #42 · 자동 취합본 · 검토 전'), format);
    assert.doesNotMatch(Buffer.from(draft).toString('utf8'), /최종 보고/);
  }
});

test('보고서 · 6만 자가 넘는 공백 없는 한국어가 여러 쪽과 셀에 나뉘어도 끝까지 남는다', async () => {
  const big = {
    ...sample,
    title: '발표 검토 '.repeat(40),
    kind: 'draft',
    scope: 'job',
    text: '기준\n' + '근'.repeat(60000) + '마지막문구',
  };
  for (const format of office) {
    const bytes = await autoDocument(big, format);
    assert.ok(bytes.length < 8 * 1024 * 1024, format);
    if (format === 'docx') assert.ok(bytes.length < 500000);
    const body = parts(bytes);
    if (format === 'pptx') assert.ok(body.length > 2);
    const text = body.join('');
    assert.equal(text.split('근').length - 1, 60000, format);
    assert.ok(text.includes('마지막문구'), format);
  }
});

test('보고서 · PDF는 내장 한글 글꼴과 검색 가능한 여러 쪽을 제공하고 특수 기호를 구분한다', async () => {
  for (const kind of ['draft', 'final']) {
    const bytes = await autoDocument(
      { ...sample, kind, text: sample.text + '\n' + '매우 긴 문단입니다. '.repeat(400) + '끝문장' },
      'pdf',
    );
    assert.ok(bytes instanceof Uint8Array);
    const pdf = Buffer.from(bytes).toString('ascii');
    assert.match(pdf, /^%PDF-1.7/);
    assert.match(pdf, /\/ToUnicode/);
    assert.ok((pdf.match(/\/Type \/Page /g) || []).length > 1);
    assert.doesNotMatch(pdf, /\/JavaScript|\/OpenAction|\/Launch|\/URI/);
    const content = await extractFileText('보고서.pdf', bytes);
    const t = content.text.replaceAll(/\s/g, '');
    assert.ok(t.includes(kind === 'draft' ? '자동취합본·검토전' : '최종보고'));
    assert.ok(t.includes('[U+1F5D3]'));
    assert.ok(t.includes('끝문장'));
    assert.doesNotMatch(t, /사적인업무지시|공유전원문|대관료확정|참가안내문/);
  }
});

function png(bytes) {
  const b = Buffer.from(bytes);
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const data = [];
  for (let i = 8; i < b.length; ) {
    const length = b.readUInt32BE(i),
      name = b.toString('ascii', i + 4, i + 8);
    assert.ok(['IHDR', 'IDAT', 'PLTE', 'IEND'].includes(name));
    assert.equal(crc32(b.subarray(i + 4, i + 8 + length)), b.readUInt32BE(i + 8 + length));
    if (name === 'IDAT') data.push(b.subarray(i + 8, i + 8 + length));
    i += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  assert.equal(b.readUInt32BE(16), 1080);
  assert.equal(b.readUInt32BE(20), 1350);
  assert.equal(raw.length, 1081 * 1350);
  return raw;
}

test('보고서 · PNG 미리보기는 실제 본문과 초안 표시를 그리고 긴 원문에 안내 문구를 붙인다', async () => {
  const make = async (patch) => png(await autoDocument({ ...sample, ...patch }, 'png'));
  const final = await make({}),
    draft = await make({ kind: 'draft' });
  assert.notDeepEqual(final.subarray(0, 1081 * 120), draft.subarray(0, 1081 * 120));
  const long = await make({ text: '내용'.repeat(1100) });
  assert.notDeepEqual(final.subarray(1081 * 360, 1081 * 1080), long.subarray(1081 * 360, 1081 * 1080));
  assert.notDeepEqual(final.subarray(1081 * 1230), long.subarray(1081 * 1230));
});

test('보고서 · 누락된 원본, 잘못된 번호·구분과 지원하지 않는 출력 형식을 거부한다', async () => {
  for (const patch of [
    { scope: 'agent' },
    { kind: 'unknown' },
    { id: 0 },
    { id: 2.5 },
    { title: ' ' },
    { text: '' },
    { text: '제목\u0000' },
    { text: '가'.repeat(64001) },
  ]) {
    await assert.rejects(autoDocument({ ...sample, ...patch }, 'docx'));
  }
  await assert.rejects(autoDocument(sample, 'exe'));
});

test('보고서 · 짧은 문단 3만 줄은 한도를 지키며 저장하고 초과하면 원문을 자르지 않는다', async () => {
  const bytes = await autoDocument({ ...sample, text: '가\n'.repeat(32000) }, 'docx');
  assert.ok(bytes.length <= 500000);
  assert.equal(parts(bytes).join('').split('가').length - 1, 32000);
  await assert.rejects(autoDocument({ ...sample, text: '&\n'.repeat(32000) }, 'docx'), /500,000/);
});
