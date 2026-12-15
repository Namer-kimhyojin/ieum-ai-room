import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const src = ['documents', 'compose', 'hangul', 'presentation']
  .map((name) => readFileSync(new URL('../shared/' + name + '.js', import.meta.url), 'utf8'))
  .join('\n');
const { makeDocx, makeHangul, makePresentation, composeExample } = runInNewContext(
  src + '\n;({makeDocx,makeHangul,makePresentation,composeExample})',
  { TextEncoder, TextDecoder, Uint8Array, DataView },
);
const cli = fileURLToPath(new URL('../scripts/check-roundtrip.py', import.meta.url));

function fixture(t, ext, original) {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-local-reopen-'));
  t.after(() => rmSync(dir, { force: true, recursive: true }));
  const a = join(dir, 'PRIVATE-original.' + ext),
    b = join(dir, 'PRIVATE-resaved.' + ext),
    file = join(dir, 'PRIVATE-changes.json');
  writeFileSync(a, original);
  return (updated, changes, status) => {
    writeFileSync(b, updated);
    const args = ['-I', '-B', cli, a, b];
    if (changes) {
      writeFileSync(file, JSON.stringify(changes));
      args.push('--changes', file);
    }
    const r = spawnSync('python3', args, { encoding: 'utf8' });
    assert.equal(r.status, status, r.stdout);
    assert.equal(r.stderr, '');
    assert.doesNotMatch(r.stdout, /PRIVATE|시민회관|강사료|3,000,000|14:00/);
    const result = JSON.parse(r.stdout);
    assert.equal(result.native_application_verified, false);
    assert.equal(result.visual_layout_checked, false);
    return result;
  };
}

// Resaving commonly changes compression and XML formatting, not editable values.
const repack = (bytes, edits = []) =>
  execFileSync(
    'python3',
    [
      '-I',
      '-B',
      '-c',
      String.raw`
import io,zipfile,sys,json
out=io.BytesIO()
edits=json.loads(sys.argv[1])
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as src,zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
 for path in src.namelist():
  data=src.read(path)
  for name,old,new in edits:
   if name==path:
    assert old.encode() in data
    data=data.replace(old.encode(),new.encode(),1)
  z.writestr(path,data)
sys.stdout.buffer.write(out.getvalue())`,
      JSON.stringify(edits),
    ],
    { input: bytes },
  );

for (const [ext, make, part, before, after, cell] of [
  ['docx', makeDocx, 'word/document.xml', '2027-03-20  14:00', '2027-03-20  15:00', [1, 3, 2]],
  ['hwpx', makeHangul, 'Contents/section0.xml', '강사료', '강의료', [3, 2, 1]],
  ['pptx', makePresentation, 'ppt/slides/slide4.xml', '강사료', '강의료', [1, 2, 1]],
]) {
  test(ext + ' local checks detect unexpected body or table changes and honor explicit edits', (t) => {
    const data = make(composeExample());
    const compare = fixture(t, ext, data);
    assert.equal(compare(repack(data), null, 0).status, 'match');
    const edits = [[part, before, after]];
    if (ext === 'pptx') edits.push(['ppt/slides/slide1.xml', '시민 AI 교육', '지역 AI 교육']);
    const result = compare(repack(data, edits), null, 1);
    assert.equal(result.changed_table_cells, 1);
    assert.equal(result.changed_body_parts, ext === 'pptx' ? 1 : 0);
    const changes = [{ before, after, cell }];
    if (ext === 'pptx') changes.push({ before: '시민 AI 교육', after: '지역 AI 교육' });
    assert.equal(compare(repack(data, edits), changes, 0).expected_edits, changes.length);
    edits.push([part, '3,000,000', '4,000,000']);
    assert.equal(compare(repack(data, edits), changes, 1).status, 'mismatch');
  });
}

test('invalid or ambiguous local input never counts as a completed review', (t) => {
  const data = makeDocx(composeExample());
  const compare = fixture(t, 'docx', data);
  assert.equal(compare('not a document', null, 2).status, 'unverified');
  assert.equal(compare(data, [{ before: '3,000,000', after: '4,000,000' }], 2).status, 'unverified');
  assert.equal(compare(data, [{ before: '', after: 'PRIVATE' }], 2).status, 'unverified');
});
