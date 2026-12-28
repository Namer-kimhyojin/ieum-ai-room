// 다시 낸 자료의 달라진 곳: 견주는 계산, 볼 수 있는 비서, 비서 도구, 화면. 외부 접속 없이 메모리에서만 돈다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction, runInNewContext } from 'node:vm';
import { fixture, account, owner } from './project-fixture.mjs';

const read = (path) => readFileSync(path, 'utf8');
const { textChanges } = compileFunction(read('worker/files.js') + '\nreturn { textChanges };', ['tool'])();
const lines = (r) => r.changes.flatMap((c) => c.lines);
const only = (r, sign) => lines(r).filter((x) => x.startsWith(sign)).map((x) => x.slice(2));

test('달라진 곳 · 더함, 뺌, 바뀜을 나누어 세고 앞뒤 두 줄만 함께 준다', () => {
  const old = ['제목', 'ㄱ', 'ㄴ', 'ㄷ', '| 1 | 소금빵 | 4,500원 | 확인 불가 |', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅅ', 'ㅇ', 'ㅈ', '지울 줄', 'ㅊ'];
  const now = old.with(4, '| 1 | 소금빵 | 4,800원 | 확인 불가 |').filter((x) => x !== '지울 줄').concat('새 줄 하나', '새 줄 둘');
  const r = textChanges(old.join('\n'), now.join('\r\n') + '\n');
  assert.deepEqual([r.added, r.removed, r.changed, r.truncated], [2, 1, 1, false]);
  assert.deepEqual(r.lines, { before: 13, after: 14 });
  assert.deepEqual(r.changes[0], { before: 3, after: 3, lines: ['  ㄴ', '  ㄷ', '- | 1 | 소금빵 | 4,500원 | 확인 불가 |', '+ | 1 | 소금빵 | 4,800원 | 확인 불가 |', '  ㄹ', '  ㅁ'] });
  assert.deepEqual(r.changes[1], { before: 10, after: 10, lines: ['  ㅇ', '  ㅈ', '- 지울 줄', '  ㅊ', '+ 새 줄 하나', '+ 새 줄 둘'] });
  const same = textChanges('가\n나', '가\r\n나\n');
  assert.deepEqual([same.added, same.removed, same.changed, same.changes], [0, 0, 0, []]);
  assert.deepEqual(only(textChanges('가\n나', '가\n새\n나'), '+'), ['새']);
  assert.deepEqual(textChanges('초판', '다시 쓴 글').changed, 1);
});

test('달라진 곳 · 긴 줄은 바뀐 자리 둘레만, 많이 달라지면 앞부분만 주고 잘렸다고 알린다', () => {
  const body = '가나다 '.repeat(5000);
  const long = textChanges(body + '4,500원' + body, body + '4,800원' + body);
  assert.equal(long.changed, 1);
  assert.equal(long.truncated, false);
  assert.ok(JSON.stringify(long).length < 1000 && /4,800원|800원/.test(only(long, '+')[0]) && only(long, '+')[0].startsWith('…'));
  const all = textChanges(Array.from({ length: 3000 }, (_, i) => '옛 문장 ' + i * 7).join('\n'), Array.from({ length: 3000 }, (_, i) => 'new line ' + i * 3).join('\n'));
  assert.equal(all.truncated, true);
  assert.equal(all.removed + all.changed, 3000);
  assert.equal(all.added + all.changed, 3000);
  assert.ok(JSON.stringify(all).length < 30000);
  // 더해진 긴 문단의 뒤를 줄였으면 잘렸다고 알리되, 뒤의 달라진 곳은 계속 준다.
  const wide = textChanges('가\n나\n다\n라\n마\n바\n사', '가\n' + '새 문단 '.repeat(500) + '\n나\n다\n라\n마\n바\n사\n끝');
  assert.equal(wide.truncated, true);
  assert.equal(only(wide, '+').at(-1), '끝');
  // 그림 글자를 반으로 자르지 않는다.
  const faces = textChanges('🙂'.repeat(900) + 'a', '🙂'.repeat(900) + 'b' + '🙂'.repeat(900));
  assert.ok(lines(faces).every((x) => x.isWellFormed()));
});

test('달라진 곳 · 견준 결과대로 고치면 새 글이 되고, 가장 느린 경우도 짧게 끝난다', () => {
  let seed = 7;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const apply = (old, r) => {
    const out = [], src = old.split('\n');
    let at = 0;
    for (const c of r.changes) {
      while (at < c.before - 1) out.push(src[at++]);
      assert.equal(out.length, c.after - 1);
      for (const x of c.lines) {
        if (x[0] !== '+') assert.equal(src[at++], x.slice(2));
        if (x[0] !== '-') out.push(x.slice(2));
      }
    }
    return out.concat(src.slice(at)).join('\n');
  };
  for (let i = 0; i < 400; i++) {
    const old = Array.from({ length: 1 + pick(40) }, () => 'x' + pick(12)), now = old.flatMap((x) => (pick(5) ? [x] : pick(2) ? [] : ['y' + pick(9), x]));
    if (!now.length) now.push('z');
    assert.equal(apply(old.join('\n'), textChanges(old.join('\n'), now.join('\n'))), now.join('\n'));
  }
  const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join('\n');
  const worst = {
    '한 글자 줄 3만 개, 두 가지': [many(30000, () => 'ab'[pick(2)]), many(30000, () => 'ab'[pick(2)])],
    '빈 줄 6만 개': ['\n'.repeat(59999), '\n'.repeat(40000) + 'x' + '\n'.repeat(19000)],
    '줄 5천 개 순서 뒤집기': [many(5000, (i) => '줄 ' + i), many(5000, (i) => '줄 ' + (4999 - i))],
    '줄 1만 개 모두 다름': [many(10000, (i) => 'a' + i), many(10000, (i) => 'b' + i)],
    '여덟 가지 줄 섞기': [many(20000, () => 'k' + pick(8)), many(20000, () => 'k' + pick(8))],
    '4백 줄씩 새로 씀': [many(4000, (i) => (i % 401 ? '옛 말 ' + i * 7 + ' 하나 둘' : '기둥' + i)), many(4000, (i) => (i % 401 ? '새 글 ' + i * 11 + ' 셋 넷' : '기둥' + i))],
    '세 줄마다 고침': [many(6000, (i) => '항목 ' + i), many(6000, (i) => '항목 ' + i + (i % 3 ? '' : ' 고침'))],
    '긴 한 줄': ['가 '.repeat(30000), '나 ' + '가 '.repeat(29999)],
  };
  for (const [name, [old, now]] of Object.entries(worst)) {
    // 다른 시험과 함께 돌 때 흔들리지 않게, 걸린 시각이 아니라 실제로 계산한 시간을 잰다.
    const took = Math.min(...Array.from({ length: 5 }, () => { const t = process.cpuUsage(); textChanges(old, now); const c = process.cpuUsage(t); return (c.user + c.system) / 1000; }));
    assert.ok(took < 100, name + ' ' + took + 'ms');
  }
});

async function room(t, roles = ['duet', 'muse', 'dots']) {
  const f = fixture(t);
  const id = (await f.api('/api/jobs', { request_id: 'changes-1', title: '근거표', source: '원문', roles })).id;
  const as = async (role) => {
    const { key } = await f.api('/api/key', { role }), bearer = { Authorization: 'Bearer ' + key };
    return (tool, args, bad) => f.client(role, '/bridge', tool, bearer)(args, bad);
  };
  const mine = (args) => f.api('/api/files', args);
  const seen = () => f.sql.prepare('SELECT file_id,role FROM ieum_file_read ORDER BY file_id,role').all().map((x) => x.file_id + x.role);
  return { ...f, id, as, mine, seen };
}
const table = (price) => ['# 근거표', '', '| 항목 | 값 | 근거 |', '|---|---|---|', '| 값 | ' + price + ' | 안내문 2쪽 |', '| 시각 | 9시 | 안내문 1쪽 |', '', '끝'].join('\n');

test('달라진 곳 · 비서는 고친 판만 보고 앞 판과 견주며, 그것만으로는 자료를 읽은 것이 되지 않는다', async (t) => {
  const f = await room(t), duet = await f.as('duet'), dots = await f.as('dots');
  const put = (text, more) => duet('ieum_files', { op: 'write', id: f.id, name: '근거표.md', kind: 'result', roles: ['dots', 'pickle'], text, ...more });
  const one = (await put(table('4,500원'))).file, two = (await put(table('4,800원') + '\n덧붙임', { previous_id: one.file_id })).file;
  const three = (await put(table('4,800원') + '\n덧붙임 둘', { previous_id: two.file_id })).file;
  const { files } = await dots('ieum_files', { op: 'list', id: f.id });
  assert.deepEqual(files.map((x) => [x.file_id, x.previous_id, !!x.diff_hint]), [[three.file_id, two.file_id, true], [two.file_id, one.file_id, true], [one.file_id, null, false]]);
  assert.match(files[0].diff_hint, new RegExp(`ieum_files\\)에 \\{"op":"diff","file_id":${three.file_id}\\}`));
  assert.match(files[0].diff_hint, new RegExp(`ieum_read\\)면 \\{"scope":"job_files","action":"file_diff","file_id":${three.file_id}\\}`));
  const r = await dots('ieum_files', { op: 'diff', file_id: two.file_id });
  assert.equal(r.comparable, true);
  assert.deepEqual([r.file.file_id, r.file.version, r.against.file_id, r.against.version], [two.file_id, 2, one.file_id, 1]);
  assert.deepEqual([r.added, r.removed, r.changed], [1, 0, 1]);
  assert.ok(lines(r).includes('- | 값 | 4,500원 | 안내문 2쪽 |') && lines(r).includes('+ | 값 | 4,800원 | 안내문 2쪽 |') && lines(r).includes('+ 덧붙임'));
  const far = await dots('ieum_read', { scope: 'job_files', action: 'file_diff', file_id: three.file_id, against: one.file_id });
  assert.equal(far.against.file_id, one.file_id);
  assert.deepEqual([far.added, far.changed], [1, 1]);
  assert.match(far.reminder, /읽은 것으로 .*않습니다/);
  assert.deepEqual(f.seen(), []);
  await dots('ieum_files', { op: 'text', file_id: three.file_id });
  assert.deepEqual(f.seen(), [three.file_id + 'dots']);
  // 업무를 열면 가장 새 판과 보는 방법이 함께 온다.
  for (const [tool, args, pick] of [['ieum_get', { id: f.id }, (x) => x], ['ieum_next', {}, (x) => x.job]]) {
    const { revised_files } = pick(await dots(tool, args)) ?? {};
    if (tool === 'ieum_get' || revised_files)
      assert.deepEqual(revised_files.map(({ diff_hint, ...x }) => [x, /"op":"diff"/.test(diff_hint)]), [[{ file_id: three.file_id, name: '근거표.md', version: 3, previous_id: two.file_id }, true]]);
  }
  assert.equal((await f.mine({ op: 'diff', file_id: two.file_id })).changed, 1);
  await dots('ieum_read', { action: 'file_diff', id: 1, file_id: two.file_id }, true);
  await dots('ieum_files', { op: 'diff', file_id: two.file_id, against: 'x' }, true);
});

test('달라진 곳 · 앞 판을 볼 수 없으면 앞 판의 글도, 달라진 줄 수도 새지 않는다', async (t) => {
  const f = await room(t), duet = await f.as('duet'), dots = await f.as('dots');
  // 내가 올린 자료만 고른 비서에게 보인다. 비서가 올린 자료는 같은 업무의 담당 모두가 읽는다.
  const one = (await f.mine({ op: 'write', id: f.id, name: '비밀 이름.md', kind: 'result', roles: ['pickle'], text: '비밀 단가 7,777원\n공통' })).file;
  const two = (await f.mine({ op: 'write', id: f.id, name: '공개.md', kind: 'result', roles: ['dots'], text: '공통\n공개', previous_id: one.file_id })).file;
  const row = (await dots('ieum_files', { op: 'list', id: f.id })).files[0];
  assert.equal(row.file_id, two.file_id);
  assert.equal(row.diff_hint, undefined);
  assert.equal((await dots('ieum_get', { id: f.id })).revised_files, undefined);
  const replies = [];
  for (const against of [undefined, one.file_id]) replies.push(await dots('ieum_files', { op: 'diff', file_id: two.file_id, ...(against ? { against } : {}) }));
  // 볼 수 없는 번호와 없는 번호의 답이 같다.
  replies.push(await dots('ieum_files', { op: 'diff', file_id: two.file_id, against: 999 }));
  for (const r of replies) {
    assert.equal(r.comparable, false);
    assert.doesNotMatch(JSON.stringify(r), /비밀|7,777|changes|added|removed/);
  }
  assert.equal(replies[1].notice.replace(String(one.file_id), '#'), replies[2].notice.replace('999', '#'));
  await dots('ieum_files', { op: 'diff', file_id: one.file_id }, true);
  await f.denied('/api/files', { op: 'diff', file_id: two.file_id }, account('unrelated-owner'));
  assert.equal((await f.mine({ op: 'diff', file_id: two.file_id })).comparable, true);
});

test('달라진 곳 · 사진, 첫 판, 글이 같은 판은 까닭을 알린다', async (t) => {
  const f = await room(t);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const image = async (more = {}) => {
    const { upload_id } = await f.mine({ op: 'begin', id: f.id, name: '표.png', size: png.length, kind: 'source', roles: ['dots'], ...more });
    await f.mine({ op: 'chunk', upload_id, index: 0, data: png.toString('base64') });
    return (await f.mine({ op: 'finish', upload_id })).file;
  };
  const a = await image(), b = await image({ previous_id: a.file_id });
  const pictures = await f.mine({ op: 'diff', file_id: b.file_id });
  assert.equal(pictures.comparable, false);
  assert.match(pictures.notice, /견줄 수 없/);
  assert.equal((await f.mine({ op: 'list', id: f.id })).files[0].diff_hint, undefined);
  const write = async (text, more = {}) => (await f.mine({ op: 'write', id: f.id, name: '글.md', kind: 'source', roles: ['dots'], text, ...more })).file;
  const c = await write('가\n나');
  assert.match((await f.mine({ op: 'diff', file_id: c.file_id })).notice, /첫 판/);
  const d = await write('가\r\n나\n', { previous_id: c.file_id }), same = await f.mine({ op: 'diff', file_id: d.file_id });
  assert.equal(same.comparable, true);
  assert.deepEqual(same.changes, []);
  assert.match(same.notice, /글은 같습니다/);
  // 뽑은 글이 6만 자에서 잘린 자료는 끝부분을 믿지 말라고 알린다.
  const e = await write('가\n'.repeat(29000)), row = f.sql.prepare('SELECT object_key FROM ieum_file WHERE file_id=?').get(e.file_id);
  f.objects.set(row.object_key + '.text', Buffer.from(JSON.stringify({ text: '가\n나', truncated: true })));
  assert.match((await f.mine({ op: 'diff', file_id: e.file_id, against: d.file_id })).notice, /60,000자/);
});

// 화면: 실제 ui/files.js를 가짜 창에서 돌린다.
function screen(files, reply) {
  const calls = [], modal = { open: true };
  let html = '';
  const ctx = { DEMO: false, role: 'owner', mode: 'jobs', pick: 1, agentView: false, state: {}, modal, names: { owner: '관리자', duet: '듀엣', pickle: '피클', dots: '닷츠' }, labels: ['pickle', 'duet', 'dots'],
    isOwner: () => true, readOnlyMuse: () => false, job: () => ({ id: 1, title: '근거표' }), ready: () => false, flowCanWrite: () => false, time: String, icon: () => '', error() {}, $: () => null,
    h: (v) => String(v ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    action: (label, event, symbol, cls, extra = '') => '<button data-action="' + event + '" ' + extra + '>' + label + '</button>',
    dialog: (title, body) => { html = body; },
    api: async (path, body) => { calls.push(body); return body.op === 'list' ? { files, roles: ['duet', 'dots'], can_upload: false } : reply(body); } };
  runInNewContext(read('ui/files.js'), ctx);
  const press = (dataset) => ctx.handleFileAction({ dataset });
  return { calls, press, html: () => html, ctx };
}
const row = (file_id, version, previous_id, more = {}) => ({ file_id, id: 1, name: '근거표.md', mime: 'text/markdown', size: 9, author: 'duet', kind: 'result', version, previous_id, roles: [], created_at: 1, has_text: true, notice: '', ...more });

test('달라진 곳 화면 · 고친 자료에 몇 판인지와 단추가 있고, 더함·뺌을 글자로도 적으며 자료 속 태그를 실행하지 않는다', async () => {
  const files = [row(9, 3, 7, { diff_hint: 'x' }), row(7, 2, 5, { diff_hint: 'x' }), row(5, 1, null)];
  const w = screen(files, () => ({ comparable: true, file: { file_id: 9, version: 3 }, against: { file_id: 7, version: 2 }, added: 1, removed: 1, changed: 1, truncated: false, notice: '',
    lines: { before: 60, after: 60 }, changes: [{ before: 31, after: 31, lines: ['  앞 <b>줄</b>', '- 값 4,500원', '+ 값 4,800원', '- <script>alert(1)</script>', '  가운데', '+ '] }] }));
  await w.press({ value: 'open' });
  assert.match(w.html(), />3판</);
  assert.match(w.html(), />2판</);
  assert.doesNotMatch(w.html(), />1판</);
  assert.equal(w.html().split('>달라진 곳<').length - 1, 2);
  await w.press({ value: 'diff', id: '9' });
  assert.deepEqual({ ...w.calls.at(-1) }, { op: 'diff', file_id: 9 });
  const html = w.html();
  assert.match(html, /2판 → 3판/);
  assert.match(html, /더함 1줄[\s\S]*뺌 1줄[\s\S]*바뀜 1줄/);
  assert.equal(html.split('<b>더함</b>').length - 1, 2);
  assert.equal(html.split('<b>뺌</b>').length - 1, 2);
  assert.match(html, /<mark>5<\/mark>[\s\S]*<mark>8<\/mark>/);
  assert.match(html, /같은 줄 30개/);
  assert.match(html, /같은 줄 26개/);
  assert.match(html, /빈 줄/);
  assert.ok(html.includes('&lt;script&gt;') && !/<script|앞 <b>/.test(html));
  assert.doesNotMatch(html, /diff<|against</i);
  await w.press({ value: 'diff', id: '9', against: '5' });
  assert.deepEqual({ ...w.calls.at(-1) }, { op: 'diff', file_id: 9, against: 5 });
});

test('달라진 곳 화면 · 견줄 수 없거나 글이 같으면 까닭만 보여 준다', async () => {
  const files = [row(7, 2, 5, { diff_hint: 'x' }), row(5, 1, null)];
  const w = screen(files, () => ({ comparable: false, file: { file_id: 7, version: 2 }, notice: '견줄 수 없습니다 <i>' }));
  await w.press({ value: 'open' });
  await w.press({ value: 'diff', id: '7' });
  assert.match(w.html(), /견줄 수 없습니다 &lt;i&gt;/);
  assert.doesNotMatch(w.html(), /더함|class="fc-line/);
});
