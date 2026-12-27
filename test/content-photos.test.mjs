// 사진 여러 장: 순서, 늦게 온 사진, 다시 그리기, 되돌린 뒤. 모두 수준 기준이 생기기 전에 시작한 글(old, 기획이 나오면 바로 그리는 순서)이다. 글이 확정된 뒤에 그리는 새 순서는 content-quality.test.mjs, 저절로 올라가면 안 되는 글은 content-guard.test.mjs에 있다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { NIGHT, at, cutList, cuts3, jpeg, off, pass, post, posted, stage } from './content-guard-fixture.mjs';

const nums = (s, id) => s.shown().map((x) => s.cells(id).findIndex((d) => d.file_id === x) + 1);

test('순서 · 1번을 다시 그리는 사이 3번이 오면, 끝에는 1·2·3 순서여야 한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  const one = await s.photo('dots', id, jpeg(), 1);
  await s.photo('dots', id, jpeg(), 2);
  await s.write('muse', id);
  assert.deepEqual(nums(s, id), [1, 2]);
  f.go(35);
  await f.cron();
  await s.see('duet', id, one, 'fix', '손가락이 여섯 개');
  f.go(1);
  await s.photo('dots', id, jpeg(), 3);
  await f.cron();
  f.go(1);
  await s.photo('dots', id, jpeg(), 1);
  await f.cron();
  assert.deepEqual(nums(s, id), [1, 2, 3]);
});

test('순서 · 내가 바꾼 순서(3·2·1)에서 두 장을 다시 그려도 그 자리에 붙어야 한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'], mode: 'review' }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) await s.photo('dots', id, jpeg(), n);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  let [p] = (await s.overview()).posts;
  await s.content({ action: 'save', id: p.id, version: p.version, texts: { all: post }, channels: ['instagram'], ai_label: true, images: [...p.images].reverse().map((x) => ({ id: x.id, alt: '' })) });
  assert.deepEqual(nums(s, id), [3, 2, 1]);
  [p] = (await s.overview()).posts;
  await s.content({ action: 'photo', id: p.id, image: p.images[0].id, feedback: '밝게' });
  await s.content({ action: 'photo', id: p.id, image: p.images[2].id, feedback: '밝게' });
  f.go(1);
  await s.photo('dots', id, jpeg(), 1);
  await s.photo('dots', id, jpeg(), 3);
  await f.cron();
  assert.deepEqual(nums(s, id), [3, 2, 1]);
});

test('순서 · 두 장을 다시 부탁했을 때 한 장만 먼저 와도, 아직 안 온 장이 승인 화면에서 말없이 사라지지 않아야 한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'], mode: 'review' }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) await s.photo('dots', id, jpeg(), n);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  const [p] = (await s.overview()).posts;
  await s.content({ action: 'photo', id: p.id, image: p.images[0].id, feedback: '밝게' });
  await s.content({ action: 'photo', id: p.id, image: p.images[1].id, feedback: '밝게' });
  f.go(1);
  await s.photo('dots', id, jpeg(), 2);
  await f.cron();
  const [q] = (await s.overview()).posts;
  assert.ok(q.images.length === 3 || /1번|1장|다시 그리/.test(q.note ?? ''), '보이는 사진 ' + q.images.length + '장, 안내: ' + q.note);
});

test('순서 · 한 장을 다시 부탁한 뒤 글도 고쳐 달라고 하면, 그 장은 (옛 그림이든 새 그림이든) 남아야 한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'], mode: 'review' }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) await s.photo('dots', id, jpeg(), n);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  let [p] = (await s.overview()).posts;
  await s.content({ action: 'photo', id: p.id, image: p.images[1].id, feedback: '밝게' });
  await f.cron();
  assert.ok(s.asked().some(([r]) => r === 'dots'));
  [p] = (await s.overview()).posts;
  const { job_id } = await s.content({ action: 'revise', id: p.id, version: p.version, feedback: '첫 문장을 짧게' });
  await f.cron();
  const still = s.asked().some(([r]) => r === 'dots');
  await s.write('muse', job_id, '소금빵이 나왔습니다. 4,500원입니다.');
  await s.submit('pickle', job_id, '확인했습니다.');
  f.go(5);
  await f.cron();
  assert.deepEqual([s.shown().length, still], [3, true], '[남은 사진 수, 다시 그리기 부탁이 살아 있는지]');
});

test('순서 · 기획을 고치며 2번 줄만 다시 적으면 1번 장면은 그대로여야 한다', async (t) => {
  const s = await stage(t, { old: true, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.back('muse', id, 'duet', '2번 사진 장면을 바꿔 주세요');
  await s.submit('duet', id, '기획: 2번 사진만 고침\n사진 | 2 | 없음 | 접시에 담은 빵');
  const cells = JSON.parse(f.row(id).deliverables).map((d) => [d.cut, d.shot]);
  assert.deepEqual(cells, [[1, '나무 쟁반 위 소금빵 3개'], [2, '접시에 담은 빵'], [3, '가게 창가']]);
});

test('순서 · 기획을 세 장에서 한 장으로 줄이면 사진도 한 장만 부탁해야 한다', async (t) => {
  const s = await stage(t, { old: true, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.back('muse', id, 'duet', '사진은 한 장이면 됩니다');
  await s.submit('duet', id, '기획: 한 장으로\n사진 | 1 | 없음 | 접시에 담은 빵');
  await f.cron();
  assert.match((await s.get('dots', id)).brief.task, /사진 1장을/);
});

// 승인 화면까지 온 세 장짜리 글(검토 뒤 올리기)
async function review(t, more = {}) {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'], mode: 'review', ...more }), { f } = s, id = await s.make(24 * 60), files = [];
  await s.submit(f.flow(id).team.plan, id, cuts3);
  for (const n of [1, 2, 3]) files.push(await s.photo('dots', id, jpeg(), n));
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  return { s, f, id, files, p: (await s.overview()).posts[0] };
}

test('사진 · 게시까지 하루가 남았는데 피클이 먼저 보고해도, 세 장 가운데 한 장만 온 글을 그대로 예약하지 않는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.photo('dots', id, jpeg(), 1);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  f.go(30);
  const late = [];
  for (const n of [2, 3]) late.push(await s.photo('dots', id, jpeg(), n));
  await f.cron();
  assert.equal(s.row().status, 'uploaded', '아직 아무도 새 사진을 보지 않았다');
  for (const x of [s.cells(id)[0].file_id, ...late]) await s.see('duet', id, x);
  await f.cron();
  assert.equal(s.row().status, 'scheduled', s.row().note);
  await at(s, 24 * 60 + 1);
  for (let i = 0; i < 4; i++) await f.cron();
  assert.deepEqual([posted(s).length, s.meta.posts[0]?.images?.length], [1, 3], '30분 뒤에 온 2·3번 사진까지 올라가야 한다. 상태 ' + s.row().status);
});

test('사진 · 내가 승인해 예약한 글에 사진을 더 올리면, 들어가지 않는다고 바로 알려 준다', async (t) => {
  const { s, f, id, files, p } = await review(t);
  await s.content({ action: 'approve', id: p.id, version: p.version, publish_at: f.now() + 3600 });
  assert.match(await s.ownCell(id, 2, jpeg(1080, 1350, 500), 409), /멈추고 고치기/);
  assert.deepEqual([s.shown(), s.row().status, s.cells(id)[1].file_id], [files, 'scheduled', files[1]]);
  await s.content({ action: 'hold', id: p.id });
  await s.ownCell(id, 2);
  await f.cron();
  assert.equal(s.shown()[1], s.cells(id)[1].file_id);
});

test('사진 · 내가 승인해 예약한 글의 사진을 업무 화면에서 고쳐 달라고 하면, 먼저 멈추라고 알려 준다', async (t) => {
  const { s, f, id, p } = await review(t), revise = () => f.api('/api/deliverables', { action: 'revise', deliverable_id: s.cells(id)[1].id, reason: '밝게' });
  await s.content({ action: 'approve', id: p.id, version: p.version, publish_at: f.now() + 3600 });
  await revise().then(() => assert.fail('받아 주면 옛 사진이 그대로 올라간다'), (e) => assert.match(String(e), /멈추고 고치기/));
  await s.content({ action: 'hold', id: p.id });
  await revise();
  assert.equal((await s.overview()).posts[0].images[1].redo, 'dots');
});

test('사진 · 다시 부탁한 사진을 그릴 비서가 아무도 없으면 승인 화면에서 알 수 있다', async (t) => {
  const { s, f, id, p } = await review(t);
  await s.content({ action: 'photo', id: p.id, image: p.images[1].id, feedback: '밝게' });
  await s.as('dots', 'ieum_files', { op: 'submit', id, deliverable_id: s.cells(id)[1].id, fallback_text: '못 만듭니다', reason: '그림 한도' });
  assert.equal(s.cells(id)[1].role, 'muse');
  await s.as('muse', 'ieum_files', { op: 'submit', id, deliverable_id: s.cells(id)[1].id, fallback_text: '못 만듭니다', reason: '그림 기능 없음' });
  await f.cron();
  assert.equal(s.cells(id)[1].role, 'pickle');
  const view = await s.overview(), x = view.posts[0], img = x.images[1];
  assert.deepEqual([img.alone, img.redo ?? null], [true, null], JSON.stringify(img));
  await s.content({ action: 'approve', id: x.id, version: x.version }).then(() => assert.fail('그대로 승인됐다'), (e) => assert.match(String(e), /다시 그릴 비서가 없/));
});

test('사진 · 앞 사진은 다시 그리는 중이어도, 그릴 비서가 없는 사진이 있으면 그것부터 알린다', async (t) => {
  const { s, f, id, p } = await review(t), draw = (n) => s.content({ action: 'photo', id: p.id, image: p.images[n].id, feedback: '밝게' });
  await draw(0); await draw(2);
  f.sql.prepare("UPDATE ieum_deliverable SET role='pickle' WHERE id=?").run(s.cells(id)[2].id);
  await s.content({ action: 'approve', id: p.id, version: (await s.overview()).posts[0].version }).then(() => assert.fail('그대로 승인됐다'), (e) => assert.match(String(e), /사진 3[^]*다시 그릴 비서가 없/));
});

test('사진 · 세 장이 모두 고칠 것이어도 그릴 비서는 한 번만 부른다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s;
  await f.dots();
  const id = await s.make(24 * 60), files = [];
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) files.push(await s.photo('dots', id, jpeg(), n));
  await f.cron();
  const before = f.sent.dots, rows = () => f.sql.prepare("SELECT count(*) AS n FROM ieum_attention WHERE role='dots' AND kind='job' AND ref IS NOT NULL").get().n, had = rows();
  for (const x of files) { await s.see('duet', id, x, 'fix', '글자가 깨짐'); f.go(1); }
  await f.cron();
  f.go(5);
  await f.cron();
  assert.deepEqual([f.sent.dots - before, rows() - had], [1, 1], '[보낸 알림, 새로 만든 요청]');
});

test('사진 · 사진을 모두 확인한 비서에게 같은 사진을 또 확인하라고 하지 않는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  const files = [];
  for (const n of [1, 2, 3]) files.push(await s.photo('dots', id, jpeg(), n));
  for (const x of files) await s.see('duet', id, x);
  await f.cron();
  const { brief } = await s.get('duet', id);
  assert.doesNotMatch(brief.task, /사진 3장을 확인해 주세요/);
});

test('사진 · 기획을 고쳐 장면이 바뀌면, 옛 장면의 사진을 그대로 쓰지 않는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) await s.photo('dots', id, jpeg(), n);
  await s.back('muse', id, 'duet', '소금빵이 아니라 크루아상입니다');
  await s.submit('duet', id, '기획\n사진 | 1 | 크루아상 | 크루아상 3개\n사진 | 2 | 없음 | 크루아상 단면\n사진 | 3 | 없음 | 가게 문');
  await f.cron();
  assert.deepEqual(s.cells(id).map((d) => d.status), ['revision', 'revision', 'revision'], JSON.stringify(JSON.parse(f.row(id).deliverables).map((d) => d.shot)));
});

test('사진 · 다시 그리는 중인 사진이 있는데 승인하면, 고쳐 달라고 한 옛 사진이 그대로 나가지 않는다(또는 알려 준다)', async (t) => {
  const { s, f, p } = await review(t);
  await s.content({ action: 'photo', id: p.id, image: p.images[1].id, feedback: '손가락이 여섯 개' });
  const [q] = (await s.overview()).posts;
  assert.equal(q.images[1].redo, 'dots');
  const said = await s.content({ action: 'approve', id: q.id, version: q.version }).then(() => null, (e) => String(e));
  assert.match(said ?? '', /사진 2.*다시 그리는 중/);
  for (let i = 0; i < 4; i++) { f.go(2); await f.cron(); }
  assert.deepEqual(posted(s), []);
  // 그래도 올리겠다고 하면 옛 사진으로 올라간다.
  await s.content({ action: 'approve', id: q.id, version: s.row().version, as_is: true });
  for (let i = 0; i < 4; i++) { f.go(2); await f.cron(); }
  assert.deepEqual([posted(s).length, s.meta.posts[0].images.length], [1, 3]);
});

test('사진 · 예약한 뒤에 온 사진은 [멈추고 고치기]를 누르면 붙는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  const one = await s.photo('dots', id, jpeg(), 1);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  f.go(40);
  await f.cron();
  await s.see('duet', id, one);
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'scheduled');
  f.go(5);
  assert.equal((await s.sendPhoto('dots', id, jpeg(), 2)).status, 200);
  f.go(5);
  await s.content({ action: 'hold', id: s.row().id });
  await f.cron();
  assert.equal(s.shown().length, 2);
});

test('사진 · 사진 설명 하나를 세 장에 똑같이 붙이지 않는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) await s.photo('dots', id, jpeg(), n);
  await s.as('muse', 'ieum_post', { op: 'upload', id, text: post, alt: '나무 쟁반 위 소금빵 3개' });
  const alts = f.sql.prepare('SELECT alt FROM ieum_post_image ORDER BY position').all().map((x) => x.alt);
  assert.ok(new Set(alts).size > 1, JSON.stringify(alts));
});

async function ready(t, channel, n = 3) {
  const s = await stage(t, { old: true, start: NIGHT, channels: [...new Set(['instagram', channel])] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cutList(n));
  for (let i = 1; i <= n; i++) await s.see('duet', id, await s.photo('dots', id, jpeg(), i));
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'scheduled', s.row().note);
  return { s, f, id };
}
for (const [channel, on] of [['instagram', /\/media$/], ['threads', /\/threads$/], ['facebook', /\/photos$/]])
  test('게시 · ' + channel + ': 두 번째 사진에서 한 번 실패해도 끝에는 다섯 장이 한 번만 올라간다', async (t) => {
    const { s, f } = await ready(t, channel, 5);
    let n = 0;
    const real = globalThis.fetch;
    globalThis.fetch = async (url, init) => (on.test(new URL(String(url)).pathname) && ++n === 2 ? new Response('{"error":{"code":2,"message":"temporary"}}', { status: 500 }) : real(url, init));
    t.after(() => { globalThis.fetch = real; });
    await at(s, 24 * 60 + 1);
    for (let i = 0; i < 6; i++) { f.go(3); await f.cron(); }
    assert.ok(n >= 2, '실패를 넣지 못했다');
    const mine = s.meta.posts.filter((x) => x.channel === channel);
    assert.deepEqual([mine.length, mine[0]?.images?.length], [1, 5]);
  });

test('사진 · 앞 버전으로 되돌린 사이에 온 사진도, 새 버전으로 다시 올리면 붙는다', async (t) => {
  // 1.36.0은 붙일 수 없는 사진이면 글의 시각만 뒤로 옮긴다. 그 흔적을 그대로 만든다.
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'], mode: 'review' }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.photo('dots', id, jpeg(), 1);
  await s.write('muse', id);
  for (const n of [2, 3]) await s.photo('dots', id, jpeg(), n);
  f.sql.prepare('UPDATE ieum_post SET updated_at=?').run(f.now() + 600);
  f.go(5);
  await f.cron();
  assert.deepEqual(nums(s, id), [1, 2, 3]);
});

test('사진 · 내가 뺀 사진은 되살아나지 않고, 그 뒤에 다시 그린 사진만 붙는다', async (t) => {
  const { s, f, id, p } = await review(t);
  await s.content({ action: 'save', id: p.id, version: p.version, texts: { all: post }, channels: ['instagram'], ai_label: true, images: p.images.filter((x, i) => i !== 1).map((x) => ({ id: x.id, alt: '' })) });
  for (let i = 0; i < 3; i++) { f.go(5); await f.cron(); await s.overview(); }
  assert.deepEqual(nums(s, id), [1, 3]);
});

test('사진 · 다시 그리는 중인 사진이 있으면 저절로 올라가지 않고, 새 사진이 와서 확인되면 올라간다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60), files = [];
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) files.push(await s.photo('dots', id, jpeg(), n));
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.see('duet', id, files[0]);
  await s.see('duet', id, files[1], 'fix', '손가락이 여섯 개');
  await s.see('duet', id, files[2]);
  await at(s, 23 * 60 + 1);
  assert.deepEqual([s.row().status, s.shown()], ['review', files]);
  assert.match(s.row().note, /2번 사진을 다시 그리는 중/);
  f.go(5);
  const fresh = await s.photo('dots', id, jpeg(), 2);
  await f.cron();
  await s.see('duet', id, fresh);
  await f.cron();
  assert.deepEqual([s.row().status, s.shown()], ['scheduled', [files[0], fresh, files[2]]], s.row().note);
  await at(s, 24 * 60 + 1);
  for (let i = 0; i < 4; i++) await f.cron();
  assert.equal(posted(s).length, 1);
});

test('사진 · 피클이 먼저 보고한 글은 기다리다가, 끝내 안 온 사진은 빼고 게시 1시간 전에 예약한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.photo('dots', id, jpeg(), 1);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다.');
  await at(s, 22 * 60);
  assert.equal(s.row().status, 'uploaded');
  await at(s, 23 * 60 + 1);
  assert.deepEqual([s.row().status, s.shown().length], ['scheduled', 1], s.row().note);
});

test('사진 · 피클이 본 뒤에 온 사진을 아무도 확인하지 않았으면 내 승인을 기다린다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.photo('dots', id, jpeg(), 1);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다.');
  for (const n of [2, 3]) await s.photo('dots', id, jpeg(), n);
  await f.cron();
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'review');
  await at(s, 24 * 60 + 5);
  assert.deepEqual(posted(s), []);
});

test('사진 · 기획을 줄여도 이미 온 사진은 남기고, 아직 안 온 칸만 거둔다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  const two = await s.photo('dots', id, jpeg(), 2);
  await s.back('muse', id, 'duet', '두 장이면 됩니다');
  await s.submit('duet', id, '기획\n사진 | 1 | 오늘의 소금빵 | 나무 쟁반 위 소금빵 3개\n사진 | 2 | 없음 | 자른 단면');
  assert.deepEqual(s.cells(id).map((d) => [d.status, d.file_id]), [['requested', null], ['submitted', two]]);
  assert.equal(JSON.parse(f.row(id).deliverables).filter((d) => d.photo).length, 2);
});

test('사진 · 챙긴 기록 표(0053)가 아직 없어도 세 장짜리 글이 끝까지 가고 한 번만 올라간다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s;
  f.sql.exec('DROP TABLE ieum_manage');
  const id = await s.make(24 * 60);
  await s.submit(f.flow(id).team?.plan ?? 'duet', id, cuts3);
  await f.cron();
  assert.ok(s.asked().some(([r]) => r === 'dots'), '그릴 비서를 부른다');
  for (const n of [1, 2, 3]) await s.see('duet', id, await s.photo('dots', id, jpeg(), n));
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await f.api('/api/state');
  await s.overview();
  await at(s, 23 * 60 + 1);
  await at(s, 24 * 60 + 1);
  for (let i = 0; i < 4; i++) await f.cron();
  assert.deepEqual(s.meta.posts.map((x) => x.images?.length), [3]);
});

test('사진 · 챙긴 기록 표(0053)가 없을 때 못 만든다고 하면 서버 오류 대신 나에게 부탁한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s;
  f.sql.exec('DROP TABLE ieum_manage');
  const id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  const out = await s.as('dots', 'ieum_files', { op: 'submit', id, deliverable_id: s.cells(id)[0].id, fallback_text: '못 만듭니다', reason: '한도' });
  assert.equal(out.passed, true);
  assert.deepEqual(s.cells(id).map((d) => d.role), ['pickle', 'pickle', 'pickle']);
  assert.equal((await s.overview()).contents[0].photos.filter((x) => x.ask).length, 3);
});

test('사진 · 사진마다 새로 볼 비서가 달라도, 저마다 맡은 때부터 시간을 센다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, roles: ['duet', 'muse', 'dots', 'gemini'], channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60, { roles: ['duet', 'muse', 'dots'] });
  await s.submit(f.flow(id).team.plan, id, cutList(2));
  for (const n of [1, 2]) await s.photo('dots', id, jpeg(), n);
  // 1번은 닷츠가, 2번은 제미나이가 그렸고 둘 다 듀엣이 보기로 했다
  const spec = JSON.parse(f.row(id).deliverables).map((d) => ({ ...d, look: 'duet', ...(d.cut === 2 ? { role: 'gemini' } : {}) }));
  f.sql.prepare('UPDATE ieum_job SET deliverables=? WHERE id=?').run(JSON.stringify(spec), id);
  f.sql.exec("UPDATE ieum_deliverable SET role='gemini' WHERE position=1; UPDATE ieum_file SET author='gemini' WHERE file_id=(SELECT file_id FROM ieum_deliverable WHERE position=1)");
  await s.wait(180);
  await off(f, 'duet');
  await f.cron();
  const looks = () => JSON.parse(f.row(id).deliverables).map((d) => d.look), now = looks();
  assert.ok(!now.includes('duet') && now[0] !== now[1], JSON.stringify(now));
  await s.wait(20);
  assert.deepEqual(looks(), now, '맡자마자 늦은 것으로 보고 또 넘기지 않는다');
});

test('사진 · 사진 구상에는 사진 줄을 빼고 기획 글만 보인다', async (t) => {
  const s = await stage(t, { old: true, channels: ['instagram'] }), id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3 + '\n끝에 영업시간 넣기');
  const [c] = (await s.overview()).contents;
  assert.equal(c.photo_plan, '기획: 소금빵 소개\n끝에 영업시간 넣기');
  assert.deepEqual(c.photos.map((x) => x.line), ['오늘의 소금빵', '', '매일 아침 9시']);
});
