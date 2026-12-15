// Exercise the same standalone script used by both builds. No server or network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { crc32 } from 'node:zlib';

const source = readFileSync(new URL('../shared/documents.js', import.meta.url), 'utf8');
const { makeDocx, makeXlsx, makeZip } = runInNewContext(
  source + '\n;({makeDocx,makeXlsx,makeZip})',
  { TextEncoder, Uint8Array, DataView },
  { codeGeneration: { strings: false, wasm: false } },
);
const input = {
  title: '시민 AI 교육 & 실습',
  date: '2027-03-20',
  time: '14:00',
  place: '시민회관',
  capacity: 100,
  budget: 3000000,
  registration: '현장 접수',
  purpose: 'AI 도구를 사용하고 응답을 검토한다.',
  audience: '시민',
  manager: '시민교육팀',
  schedule: '14:00  환영 인사\n14:15  AI 활용 실습',
  preparation: '좌석 배치\n교재 확인',
  request: '비공개 업무 지시',
  notice: '별도 안내문 원고',
  sources: { title: '내부 출처' },
  version: 4,
  items: [
    { name: '강사료', unit: '회', quantity: 2, price: 600000 },
    { name: '대관료', unit: '회', quantity: 1, price: 600000 },
    { name: '교재비', unit: '부', quantity: 100, price: 8000 },
    { name: '운영비', unit: '식', quantity: 1, price: 400000 },
  ],
};

// Check both ZIP directories and independently verify each stored entry's CRC.
function unpack(data) {
  assert.ok(data instanceof Uint8Array);
  const b = Buffer.from(data);
  const e = b.length - 22;
  assert.equal(b.readUInt32LE(e), 0x06054b50);
  let cursor = b.readUInt32LE(e + 16);
  assert.equal(cursor + b.readUInt32LE(e + 12), e);
  const parts = new Map();
  for (let i = 0; i < b.readUInt16LE(e + 10); i++) {
    assert.equal(b.readUInt32LE(cursor), 0x02014b50);
    const off = b.readUInt32LE(cursor + 42);
    assert.equal(b.readUInt32LE(off), 0x04034b50);
    assert.equal(b.readUInt16LE(off + 6), 0x800);
    assert.equal(b.readUInt16LE(off + 8), 0);
    const len = b.readUInt16LE(cursor + 28);
    const name = b.toString('utf8', cursor + 46, cursor + 46 + len);
    assert.equal(b.toString('utf8', off + 30, off + 30 + len), name);
    const start = off + 30 + len + b.readUInt16LE(off + 28);
    const body = b.subarray(start, start + b.readUInt32LE(cursor + 24));
    assert.equal(crc32(body), b.readUInt32LE(off + 14));
    assert.equal(crc32(body), b.readUInt32LE(cursor + 16));
    assert.equal(parts.has(name), false);
    parts.set(name, body);
    cursor += 46 + len + b.readUInt16LE(cursor + 30) + b.readUInt16LE(cursor + 32);
  }
  assert.equal(cursor, e);
  return parts;
}
function xmlParts(data) {
  const out = Object.fromEntries([...unpack(data)].map(([name, bytes]) => [name, bytes.toString('utf8')]));
  for (const xml of Object.values(out)) {
    assert.doesNotMatch(xml, /비공개 업무 지시|별도 안내문 원고|내부 출처|TargetMode="External"/);
  }
  return out;
}
function sheet(d) {
  const files = xmlParts(makeXlsx(d));
  assert.match(files['xl/workbook.xml'], /calcMode="auto" fullCalcOnLoad="1"/);
  assert.match(files['xl/_rels/workbook.xml.rels'], /Target="worksheets\/sheet1.xml"/);
  const xml = files['xl/worksheets/sheet1.xml'];
  const cells = Object.fromEntries(
    [...xml.matchAll(/<c r="([A-Z]+\d+)"[^>]*>(.*?)<\/c>/gs)].map(([raw, id, body]) => [
      id,
      { raw, formula: body.match(/<f>(.+?)<\/f>/)?.[1], value: body.match(/<v>(.+?)<\/v>/)?.[1] },
    ]),
  );
  return { cells, xml };
}

test('ZIP preserves Korean names and bytes without path traversal or duplicate entries', () => {
  const entries = [
    { name: '교육/예산표.xlsx', data: makeXlsx(input) },
    { name: '교육/계획.docx', data: makeDocx(input) },
    { name: '목록.json', data: Buffer.from('{"버전":4}') },
  ];
  const zip = makeZip(entries);
  assert.deepEqual(zip, makeZip(entries));
  const parts = unpack(zip);
  for (const { name, data } of entries) assert.deepEqual(parts.get(name), Buffer.from(data));
  for (const name of ['/etc', 'a/../b', 'a\\b', './a', 'C:/a', '\0', ''])
    assert.throws(() => makeZip([{ name, data: Buffer.alloc(0) }]));
  assert.throws(() => makeZip([...entries, entries[0]]));
});

test('DOCX uses editable Korean paragraphs, a schedule table, budget totals and a page footer', () => {
  const files = xmlParts(makeDocx(input));
  const doc = files['word/document.xml'];
  assert.match(files['_rels/.rels'], /Target="word\/document.xml"/);
  assert.match(files['word/_rels/document.xml.rels'], /Target="footer1.xml"/);
  assert.match(files['word/footer1.xml'], /w:instr="PAGE"/);
  assert.equal((doc.match(/<w:tbl>/g) || []).length, 3);
  assert.match(doc, /w:pgSz w:w="11906" w:h="16838"/);
  for (const word of [
    '운영계획서',
    '버전 4',
    '시민 AI 교육 &amp; 실습',
    input.place,
    input.date,
    input.time,
    input.registration,
    input.manager,
    input.purpose,
    input.audience,
    '100명',
    '14:15',
    'AI 활용 실습',
    '교재 확인',
    '3,000,000원',
    '30,000원',
  ])
    assert.ok(doc.includes(word), word);
  assert.doesNotMatch(doc, /w:drawing|altChunk|w:documentProtection/);
  const special = xmlParts(
    makeDocx({ ...input, title: '<한글> & "자료"'.repeat(7), schedule: '인사\n토론' }),
  )['word/document.xml'];
  assert.ok(special.includes('&lt;한글&gt; &amp; &quot;자료&quot;'.repeat(7)));
  assert.ok(special.includes('토론'));
});

test('XLSX has editable numeric inputs and recalculating totals, balance, excess and per-person costs', () => {
  const { cells: c, xml } = sheet(input);
  assert.match(xml, /버전 4/);
  assert.match(xml, /시민 AI 교육 &amp; 실습/);
  assert.ok(xml.includes(input.date) && xml.includes(input.time) && xml.includes(input.place));
  assert.match(xml, /sqref="B6 C9:C12"/);
  assert.match(xml, /sqref="E6 D9:D12"/);
  assert.match(xml, /conditionalFormatting sqref="E14"/);
  assert.match(xml, /conditionalFormatting sqref="E15"/);
  assert.ok(xml.includes('<formula>$E$15&gt;0</formula>'));
  for (const [ref, value] of Object.entries({ B6: 100, E6: 3000000, C11: 100, D11: 8000 })) {
    assert.match(c[ref].raw, /t="n"/);
    assert.equal(c[ref].formula, undefined);
    assert.equal(+c[ref].value, value);
  }
  for (const [ref, formula, value] of [
    ['E9', 'C9*D9', 1200000],
    ['E10', 'C10*D10', 600000],
    ['E11', 'C11*D11', 800000],
    ['E12', 'C12*D12', 400000],
    ['E13', 'SUM(E9:E12)', 3000000],
    ['E14', '$E$6-E13', 0],
    ['E15', 'MAX(0,-E14)', 0],
    ['E16', 'IF($B$6&gt;0,ROUND(E13/$B$6,0),0)', 30000],
  ]) {
    assert.equal(c[ref].formula, formula, ref);
    assert.equal(+c[ref].value, value, ref);
  }
  assert.equal(c.B15.value, '한도 이내');
});

test('100 to 101 copies produces an 8,000 won overrun and returning to 100 removes it', () => {
  const baseline = makeXlsx(input);
  const d = structuredClone(input);
  d.items[2].quantity = 101;
  const { cells: c } = sheet(d);
  assert.deepEqual(
    [c.E11, c.E13, c.E14, c.E15, c.E16].map((v) => +v.value),
    [808000, 3008000, -8000, 8000, 30080],
  );
  assert.equal(c.B15.value, '한도 초과');
  assert.match(xmlParts(makeDocx(d))['word/document.xml'], /8,000원 초과/);
  d.items[2].quantity = 100;
  assert.deepEqual(makeXlsx(d), baseline);
});

test('user strings including spreadsheet expressions stay literal; amount references follow the number of items', () => {
  const d = {
    ...input,
    title: '=1+1',
    place: '@SUM(A1)',
    items: [{ name: '=2+2</t><f>7</f>', unit: '+1', quantity: 3, price: 1 }],
  };
  const { cells: c } = sheet(d);
  for (const id of ['A2', 'B4', 'A9', 'B9']) {
    assert.match(c[id].raw, /t="inlineStr"/);
    assert.equal(c[id].formula, undefined);
  }
  assert.match(c.A9.raw, /&lt;f&gt;7&lt;\/f&gt;/);
  assert.equal(c.E10.formula, 'SUM(E9:E9)');
  assert.equal(+c.E11.value, 2999997);
  const many = sheet({ ...d, items: Array(30).fill(d.items[0]) }).cells;
  assert.equal(many.E39.formula, 'SUM(E9:E38)');
  assert.equal(+many.E39.value, 90);
});

test('both templates reject invalid counts, fractional won, unsafe amounts and totals above the budget field limit', () => {
  const item = input.items[0];
  for (const make of [makeDocx, makeXlsx]) {
    for (const bad of [
      { items: [] },
      { items: Array(31).fill(item) },
      { capacity: 0 },
      { capacity: 1000000 },
      { budget: -1 },
      ...[
        { quantity: 0 },
        { price: -1 },
        { quantity: 1.5 },
        { price: '=1' },
        { price: 1.5 },
        { price: 999999999999 },
      ].map((change) => ({ items: [{ ...item, ...change }] })),
    ]) {
      assert.throws(() => make({ ...input, ...bad }));
    }
    assert.ok(make({ ...input, budget: 0, items: [{ ...item, price: 0 }] }).length);
  }
});

test('Word schedules accept pasted CR line endings and tall cells can flow over a page', () => {
  const xml = xmlParts(
    makeDocx({
      ...input,
      schedule: '입장\r교육\r정리',
      place: '가\n'.repeat(55) + '마지막',
    }),
  )['word/document.xml'];
  const [facts, schedule] = xml.match(/<w:tbl>.*?<\/w:tbl>/gs);
  assert.equal(schedule.match(/<w:tr>/g).length, 4);
  const tall = facts.match(/<w:tr>.*?<\/w:tr>/gs).find((r) => r.includes('마지막'));
  assert.equal(tall.match(/<w:br\/>/g).length, 55);
  assert.doesNotMatch(tall, /w:cantSplit/);
  assert.match(schedule, /w:tblHeader/);
});
