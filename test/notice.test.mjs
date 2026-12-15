import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// No Worker bundle or network access is needed for these fixtures.
const read = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const source = read('shared/notice.js') + '\nmakeNoticePdf';
const make = runInNewContext(source, { TextEncoder });
const extract = runInNewContext(read('worker/extract.js') + '\nextractFileText', {
  TextEncoder,
  TextDecoder,
  Uint8Array,
});
const example = Object.freeze({
  title: '시민 AI 교육',
  date: '2027-03-20',
  time: '14:00',
  place: '시민회관',
  capacity: 100,
  registration: '현장 접수',
  notice: '교육 시작 10분 전까지 접수대에서 이름을 확인하고 교재를 받아 주세요.',
  request: '내부 요청',
  manager: '비공개 담당자',
  budget: 3000000,
  sources: { title: '내부 자료' },
});

function checkStructure(data) {
  const raw = new TextDecoder().decode(data);
  assert.match(raw.slice(0, 9), /^%PDF-1\.[4-7]\n$/);
  assert.ok(!/[^\x0a\x20-\x7e]/.test(raw));
  assert.ok(!/\/JavaScript|\/OpenAction|\/URI|\/XFA|\/Launch|\/EmbeddedFile/.test(raw));
  const end = /startxref\n(\d+)\n%%EOF\n$/.exec(raw);
  const xref = raw.slice(+end[1]).split('\n');
  assert.equal(xref[0], 'xref');
  const count = Number(xref[1].split(' ')[1]);
  assert.equal(xref[count + 2], 'trailer');
  for (let id = 1; id < count; id++) {
    const offset = Number(xref[id + 2].slice(0, 10));
    assert.ok(raw.startsWith(id + ' 0 obj\n', offset), 'object offset ' + id);
  }
  for (const m of raw.matchAll(/\/Length (\d+) >>\nstream\n/g)) {
    assert.ok(raw.startsWith('\nendstream\n', m.index + m[0].length + +m[1]), 'stream length');
  }
  const pages = Number(/\/Type \/Pages \/Count (\d+)/.exec(raw)[1]);
  assert.equal([...raw.matchAll(/\/MediaBox \[0 0 595\.28 841\.89\]/g)].length, pages);
  assert.ok(raw.includes('/Subtype /Type3') && raw.includes('/CharProcs'));
  assert.match(raw, /\/ViewerPreferences << \/PrintScaling \/None >>/);
  assert.equal([...raw.matchAll(/\/Type \/Font /g)].length, [...raw.matchAll(/\/ToUnicode /g)].length);
  for (const [, x, y] of raw.matchAll(/BT 1 0 0 1 ([\d.]+) ([\d.]+) Tm/g)) {
    assert.ok(+x >= 48 && +x <= 515 && +y >= 34 && +y < 826, 'A4 text origin out of bounds');
  }
  return pages;
}
async function content(data) {
  const { text, notice, truncated } = await extract('참가안내문.pdf', data);
  assert.equal(notice, '');
  assert.equal(truncated, false);
  return text;
}
function joined(text) {
  return text.replace(/^참가 안내문$|^\d{2} \/ \d{2}$/gm, '').replace(/\s/g, '');
}
test('A4 participant PDF is deterministic with or without browser globals and contains only participant data', async () => {
  const web = runInNewContext(source, { TextEncoder, window: {}, document: {} });
  const data = make(example);
  assert.ok(data instanceof Uint8Array);
  assert.ok(data.length < 128 * 1024);
  assert.deepEqual(data, web({ ...example }));
  assert.deepEqual(data, make({ ...example, budget: 999, request: '다른 요청', sources: {}, manager: '' }));
  assert.equal(checkStructure(data), 1);
  const text = await content(data);
  for (const part of [
    '참가 안내문',
    example.title,
    '2027-03-20 14:00',
    example.place,
    '100명',
    example.registration,
  ])
    assert.ok(text.includes(part), part);
  assert.ok(joined(text).includes(joined(example.notice)));
  assert.doesNotMatch(text, /내부|비공개|3000000|3,000,000/);
  assert.notDeepEqual(data, make({ ...example, capacity: 120 }));
});

test('long Korean event names and approved symbols survive extraction, escaping and page breaks', async () => {
  const repeat = (s, n) => s.repeat(n).slice(0, n);
  const d = {
    ...example,
    title: repeat('「우리 동네」 AI·참여 교육 〈실습〉 & (나눔) ', 90),
    place: repeat('주민센터 3층, 한글 강의실 [A/B] ', 120),
    registration: repeat('① 현장 접수 ② 신청서 확인 ③ 명찰 받기 ', 180),
    notice: repeat(
      '※ “안녕하세요” ◇ 1명 × ₩20,000 → 100% + 무료! ☎ 1234\n✓ ‘특강’ ★ ⑳ Café ♥ ～ ㆍ ￦ ［안내］ ▲ <A> #1\n',
      800,
    ),
  };
  const data = make(d);
  assert.ok(checkStructure(data) > 1);
  const text = joined(await content(data));
  for (const k of ['title', 'place', 'registration', 'notice']) assert.ok(text.includes(joined(d[k])), k);
});

test('all 11,172 modern Hangul syllables round trip across font subsets', async () => {
  for (let start = 0; start < 11172; start += 800) {
    const notice = Array.from({ length: Math.min(800, 11172 - start) }, (_, i) =>
      String.fromCharCode(0xac00 + start + i),
    ).join('');
    const data = make({ ...example, notice });
    assert.ok(data.length < 1024 * 1024);
    assert.ok(joined(await content(data)).includes(notice), 'Hangul offset ' + start);
  }
});

test('explicit line breaks in long fact fields cannot place text off the sheet', async () => {
  const data = make({
    ...example,
    title: '제\n'.repeat(40) + '목',
    place: '제\n'.repeat(50) + '관',
    registration: '접수\n'.repeat(54) + '마감',
  });
  assert.ok(checkStructure(data) > 3);
  assert.ok(joined(await content(data)).includes('접수'.repeat(54) + '마감'));
});

test('PDF control syntax stays literal and unsupported glyphs trigger a clear correction', async () => {
  const notice = '(참가) \\ ) Tj ET endstream /OpenAction /JavaScript <23> % %%EOF';
  const data = make({ ...example, notice });
  checkStructure(data);
  assert.ok(joined(await content(data)).includes(joined(notice)));
  assert.throws(() => make({ ...example, title: '참가 안내 🚀' }), /지원하지 않는 문자.*U\+1F680/);
  assert.throws(() => make({ ...example, notice: '문안\u0000' }), /지원하지 않는 문자/);
});
