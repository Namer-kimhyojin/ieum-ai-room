// Exercise the two shared scripts without Node globals. Python's standard
// library is an independent ZIP/XML reader for tests, never a runtime dependency.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const src = ['shared/documents', 'shared/hangul', 'shared/compose', 'worker/extract']
  .map((name) => readFileSync(new URL('../' + name + '.js', import.meta.url), 'utf8'))
  .join('\n');
const { makeHangul, composeExample, extractFileText } = runInNewContext(
  src + '\n;({makeHangul,composeExample,extractFileText})',
  { TextEncoder, TextDecoder, Uint8Array, DataView },
  { codeGeneration: { strings: false, wasm: false } },
);

const inspector = String.raw`
import io, sys, json, zipfile
from xml.etree import ElementTree as ET
z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))
names = z.namelist()
assert z.testzip() is None and len(names)==len(set(names))
assert names[0]=='mimetype' and z.getinfo('mimetype').compress_type==zipfile.ZIP_STORED
assert z.read('mimetype') == b'application/hwp+zip'
assert set(names) == {'mimetype','version.xml','Contents/header.xml','Contents/section0.xml',
    'Preview/PrvText.txt','settings.xml','Contents/content.hpf','META-INF/container.rdf',
    'META-INF/container.xml','META-INF/manifest.xml'}
x = {n:ET.fromstring(z.read(n)) for n in names if n.endswith(('.xml','.hpf','.rdf'))}
h = '{http://www.hancom.co.kr/hwpml/2011/head}'
s = '{http://www.hancom.co.kr/hwpml/2011/section}'
p = '{http://www.hancom.co.kr/hwpml/2011/paragraph}'
o = '{http://www.idpf.org/2007/opf/}'
assert x['version.xml'].get('tagetApplication')=='WORDPROCESSOR'
paths = [r.attrib['full-path'] for r in x['META-INF/container.xml'].findall('.//{*}rootfile')]
assert paths[0]=='Contents/content.hpf' and set(paths).issubset(names)
opf = x[paths[0]]
items = opf.findall('.//'+o+'item')
refs = {i.attrib['id']:i.attrib['href'] for i in items}
assert len(refs)==len(items) and set(refs.values()).issubset(names)
spine = [refs[r.attrib['idref']] for r in opf.findall('.//'+o+'itemref')]
assert spine==['Contents/header.xml','Contents/section0.xml']
head,sec = (x[n] for n in spine)
assert head.tag==h+'head' and head.get('secCnt')=='1' and sec.tag==s+'sec'
for group in head.find(h+'refList'):
    assert int(group.attrib['itemCnt'])==len(group)
for name in ('charPr','paraPr','borderFill','style'):
    ids = {e.attrib['id'] for e in head.iter(h+name)}
    for root in (head,sec):
        assert all(e.get(name+'IDRef') in ids for e in root.iter() if name+'IDRef' in e.attrib)
paragraphs = list(sec.iter(p+'p'))
assert len(set(e.attrib['id'] for e in paragraphs))==len(paragraphs)
props = sec.find('.//'+p+'secPr')
for part in ('grid','startNum','visibility','pagePr'): assert props.find(p+part) is not None
page = props.find(p+'pagePr')
margin = page.find(p+'margin')
available = int(page.attrib['width']) - int(margin.attrib['left']) - int(margin.attrib['right'])
assert page.attrib['landscape']=='WIDELY' and int(page.attrib['height'])>int(page.attrib['width'])
assert sec.find('.//'+p+'footer//'+p+'autoNum').get('numType')=='PAGE'
tables = list(sec.iter(p+'tbl'))
assert len(tables)==3 and len({t.get('id') for t in tables})==3
assert not list(sec.iter(p+'pic'))
rows = []
for table in tables:
    width = int(table.find(p+'sz').attrib['width'])
    assert table.get('lock')=='0' and 0<width<=available
    assert len(table.findall(p+'tr'))==int(table.attrib['rowCnt'])
    data = []
    table_height = 0
    for ri, row in enumerate(table.findall(p+'tr')):
        texts=[]
        col=0
        extent=0
        heights=set()
        for cell in row.findall(p+'tc'):
            assert cell.get('protect')=='0' and cell.get('editable')=='1'
            addr=cell.find(p+'cellAddr')
            assert int(addr.attrib['rowAddr'])==ri and int(addr.attrib['colAddr'])==col
            col+=int(cell.find(p+'cellSpan').attrib['colSpan'])
            size=cell.find(p+'cellSz')
            extent+=int(size.attrib['width'])
            heights.add(int(size.attrib['height']))
            sub=cell.find(p+'subList')
            assert sub.find(p+'p') is not None
            texts.append(''.join(node.text or '' for node in sub.iter(p+'t')))
        assert col==int(table.attrib['colCnt']) and extent==width and len(heights)==1
        table_height+=heights.pop()
        data.append(texts)
    assert table_height==int(table.find(p+'sz').attrib['height'])
    rows.append(data)
budget = tables[2]
assert budget.get('repeatHeader')=='1' and budget.get('pageBreak')=='CELL'
assert budget.find(p+'pos').get('treatAsChar')=='0'
assert all(c.get('header')=='1' for c in budget.find(p+'tr'))
if sys.argv[1]=='edit':
    # Change only ordinary text nodes in existing editable cells.
    tables[0].findall(p+'tr')[1][0].find('.//'+p+'t').text='결재 담당자'
    tables[2].findall(p+'tr')[1][0].find('.//'+p+'t').text='수정한 예산 항목'
    out=io.BytesIO()
    with zipfile.ZipFile(out,'w') as edited:
        for name in names:
            edited.writestr(name,ET.tostring(sec,encoding='utf-8') if name==spine[1] else z.read(name))
    sys.stdout.buffer.write(out.getvalue())
else:
    print(json.dumps(rows))
`;
function inspect(bytes, mode = 'read') {
  const result = execFileSync('python3', ['-X', 'utf8', '-I', '-B', '-c', inspector, mode], {
    input: bytes,
    maxBuffer: 5 * 1024 * 1024,
  });
  return mode === 'edit' ? result : JSON.parse(result);
}
async function extract(bytes) {
  const result = await extractFileText('운영계획서.hwpx', bytes);
  assert.equal(result.notice, '');
  assert.equal(result.truncated, false);
  return result.text;
}

test('HWPX contains an editable approval block, confirmed facts and a native itemized budget', async () => {
  const input = composeExample();
  const original = structuredClone(input);
  const bytes = makeHangul(input);
  assert.ok(bytes instanceof Uint8Array);
  assert.deepEqual(bytes, makeHangul(input));
  assert.deepEqual(structuredClone(input), original);
  const [signatures, facts, budget] = inspect(bytes);
  assert.deepEqual(signatures, [
    ['기안', '검토', '결재'],
    ['', '', ''],
  ]);
  assert.deepEqual(facts, [
    ['일시', input.date + ' ' + input.time, '장소', input.place],
    ['정원', input.capacity + '명', '예산 한도', '3,000,000원'],
    ['신청 방법', input.registration],
  ]);
  assert.equal(budget.length, input.items.length + 2);
  assert.deepEqual(budget[1], ['강사료', '2', '회', '600,000', '1,200,000']);
  assert.deepEqual(budget.at(-1), ['합계', '3,000,000']);
  const body = await extract(bytes);
  for (const field of ['title', 'purpose', 'audience', 'schedule', 'preparation', 'manager'])
    assert.ok(body.includes(input[field]), field);
  assert.match(body, /예산 잔액\s+0원/);
});

test('HWPX preserves Korean and XML-sensitive text and excludes private instructions and sources', async () => {
  const input = {
    ...composeExample(),
    title: '학교 & 마을 <수업> 🎨',
    manager: '담당 "나" \u0001',
    schedule: '입장\r\n</hp:t><hp:pic/>\n마침',
    request: '내부 전용 지시',
    sources: { title: '확인용 출처' },
    notice: '별도 공지 원고',
  };
  const bytes = makeHangul(input);
  inspect(bytes);
  const body = await extract(bytes);
  assert.ok(body.includes(input.title));
  assert.ok(body.includes('입장\n</hp:t><hp:pic/>\n마침'));
  assert.ok(body.includes('담당 "나"'));
  assert.doesNotMatch(Buffer.from(bytes).toString('utf8'), /내부 전용 지시|확인용 출처|별도 공지 원고/);
  const changed = await extract(inspect(bytes, 'edit'));
  assert.ok(changed.includes('결재 담당자') && changed.includes('수정한 예산 항목'));
  assert.doesNotMatch(changed, /강사료/);
  assert.ok(changed.includes(input.title));
});

test('multi-page HWPX budgets retain the full 30 rows, large amounts and a repeatable header', async () => {
  const items = Array.from({ length: 30 }, (_, i) => ({
    name: '항목' + (i + 1) + '가'.repeat(36),
    quantity: 1,
    unit: '명',
    price: i ? 0 : 999999999998,
  }));
  const bytes = makeHangul({ ...composeExample(), budget: 999999999999, items });
  const rows = inspect(bytes)[2];
  assert.equal(rows.length, 32);
  assert.equal(rows[30][0], items[29].name);
  assert.deepEqual(rows[31], ['합계', '999,999,999,998']);
  assert.match(await extract(bytes), /예산 잔액\s+1원/);
});

test('a heavily multiline address and registration keep every line with breakable cells', () => {
  const input = {
    ...composeExample(),
    place: '장\n'.repeat(58) + '끝장소',
    registration: '접\r'.repeat(84) + '끝접수',
  };
  const bytes = makeHangul(input);
  const facts = inspect(bytes)[1];
  const end = facts.findIndex((row) => row[0] === '정원');
  assert.equal(
    facts
      .slice(0, end)
      .map((row) => row.at(-1))
      .join(''),
    input.place.replaceAll('\n', ''),
  );
  assert.equal(
    facts
      .slice(end + 1)
      .map((row) => row.at(-1))
      .join(''),
    input.registration.replaceAll('\r', ''),
  );
  const table = Buffer.from(bytes)
    .toString('utf8')
    .match(/<hp:tbl .*?<\/hp:tbl>/gs)[1];
  assert.match(table, /pageBreak="CELL"/);
  assert.match(table, /treatAsChar="0"/);
  for (const [, height] of table.matchAll(/<hp:cellSz width="\d+" height="(\d+)"/g))
    assert.ok(+height < 54000);
});
