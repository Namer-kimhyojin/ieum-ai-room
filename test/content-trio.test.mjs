// 세 단계의 콘텐츠(std.ed=3): 주제와 사실 → 글과 그림(한 비서) → 올리기. 짧게 기다리고, 글과 그림의 숫자를 주제의 사실과 맞춰 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NIGHT, jpeg, stage, view } from './content-guard-fixture.mjs';
import { origin, worker } from './project-fixture.mjs';
const read = (name) => readFileSync(name, 'utf8'), NOW = 1_800_000_000;
const names = ['contentTrioTeam', 'contentPainters', 'contentPoster', 'contentTrioMiss', 'contentFlowTake', 'contentFlowTask'];
const w = new Function('workers', 'roleNames', 'stamp', 'contentLimits', 'contentCount', 'socialKinds', ['manager', 'content-stages', 'content-level', 'content-flow'].map((x) => read('worker/' + x + '.js')).join('\n') + '\nreturn {' + names.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }, () => NOW, {}, (c, t) => [...t].length, {});
const all = ['duet', 'muse', 'dots', 'gemini', 'grok'], pc = (...list) => Object.fromEntries(list.map((r) => [r, 'pc']));
const now = (...list) => Object.fromEntries(list.map((r) => [r, NOW - 60]));

test('담당 · 주제는 제미나이, 글과 그림은 닷츠 한 명, 검수 비서는 없다', () => {
  const t = w.contentTrioTeam(view(all, { reach: pc(...all), seen: now(...all) }));
  assert.deepEqual([t.plan, t.write, t.check, t.order], ['gemini', 'dots', null, ['gemini', 'dots']]);
});
test('담당 · 요즘 답이 없거나 하루 넘게 안 온 비서는 처음부터 뒤로 간다', () => {
  assert.equal(w.contentTrioTeam(view(all, { reach: pc(...all), seen: now(...all), silent: ['dots'] })).write, 'gemini', '듀엣은 그림을 나를 새 PC 도구가 있을 때만 앞선다');
  assert.equal(w.contentTrioTeam(view(all, { reach: pc(...all), seen: now('duet', 'grok') })).order.join(), 'duet,grok');
});
test('담당 · 그림을 못 그린다고 한 비서는 하루 동안 제작을 뒤로 미루고, 한 명뿐이면 혼자 다 한다', () => {
  const v = { reach: pc(...all), seen: now(...all), tools: { duet: [0, 14, 0] } };
  assert.equal(w.contentTrioTeam(view(all, { ...v, no_draw: ['dots'] })).write, 'duet');
  const one = w.contentTrioTeam(view(['muse'], { reach: { muse: 'app' }, seen: now('muse') }));
  assert.deepEqual([one.plan, one.write, one.order], ['muse', 'muse', ['muse']]);
});
test('그림 · 새 PC 도구에 있는 듀엣은 그릴 수 있고, 하루 안에 못 그린다고 한 비서에게는 묻지 않는다', () => {
  const v = view(all, { reach: pc(...all), seen: now(...all) });
  assert.ok(!w.contentPainters(v).includes('duet'));
  assert.ok(w.contentPainters({ ...v, tools: { duet: [0, 14, 0] } }).includes('duet'));
  assert.ok(!w.contentPainters({ ...v, no_draw: ['dots'] }).includes('dots'));
});
test('올리기 · 뮤즈가 요즘 오고 그림을 그린 비서가 아닐 때만 마지막으로 본다', () => {
  const v = view(all, { reach: { ...pc(...all), muse: 'app' }, seen: now(...all) });
  assert.equal(w.contentPoster(v, 'dots'), 'muse');
  assert.equal(w.contentPoster(v, 'muse'), null);
  assert.equal(w.contentPoster({ ...v, silent: ['muse'] }, 'dots'), null);
  assert.equal(w.contentPoster(view(all, { reach: pc('dots') }), 'dots'), null);
});

const facts = '주제 | AI 비서 고르기\n소식 | 2027-01-14 | https://example.com/news/1 | 예약까지 해 줌\n사실 | 가는 12월 10일에 나왔다 | https://example.com/news/1\n사실 | 가는 9곳과 이어진다 | https://example.com/news/1\n사실 | 나는 5곳과 이어진다 | https://example.com/news/1';
const flow = (more = {}) => ({ sequence: ['gemini', 'dots', 'pickle'], active: 'dots', team: { plan: 'gemini', write: 'dots', check: null }, std: { ed: 3, news: 3, given: false }, packets: { gemini: facts }, ...more });
const good = '새 비서 둘이 나왔습니다. 가는 12월 10일에 나와 9곳과 이어집니다. 나는 5곳입니다.', line = (t) => '사진 | 1 | ' + t + ' / 가: 9곳 연결 / 나: 5곳 연결 / 결제는 내가 승인 | 종이 마을';
test('대조 · 사실에 없는 숫자와, 글에 없는 그림의 숫자를 찾는다', () => {
  assert.deepEqual(w.contentTrioMiss(flow(), good, [{ line: '새 비서 둘 / 가: 9곳 연결' }], '', NOW), []);
  assert.deepEqual(w.contentTrioMiss(flow(), good.replace('9곳', '8곳'), [], '', NOW), ['8곳'].map((x) => x.replace('곳', '')));
  assert.deepEqual(w.contentTrioMiss(flow(), good, [{ line: '새 비서 / 가: 12월 17일 출시' }], '', NOW), ['12월 17일']);
  assert.deepEqual(w.contentTrioMiss(flow(), good + ' 가격은 4,500원', [], '가격은 4,500원', NOW), [], '원문에 있으면 괜찮다');
});
test('대조 · 한 번 돌려보내고, 그래도 다르면 남겨 두어 나에게 묻는다', () => {
  const f = flow(), bad = good.replace('9곳', '8곳'), more = { handoff: line('새 비서 둘').replace('9곳', '8곳'), photo: true, now: NOW, source: '' };
  assert.match(w.contentFlowTake(f, 'dots', { text: bad, ...more }), /‘8’.*사실/);
  assert.equal(w.contentFlowTake(f, 'dots', { text: bad, ...more }), null);
  assert.deepEqual(f.miss, ['8']);
  assert.equal(w.contentFlowTake(f, 'dots', { text: good, ...more, handoff: line('새 비서 둘') }), null);
  assert.equal(f.miss, undefined);
});
test('대조 · 자기가 낸 사진 줄은 사실로 치지 않고, 다시 낸 글이 앞서 적은 사실을 지우지 않는다', () => {
  const solo = () => flow({ sequence: ['dots', 'pickle'], team: { plan: 'dots', write: 'dots', check: null }, packets: {} }), o = { photo: true, now: NOW, source: '' };
  const bad = good.replace('9곳', '8곳'), cut = line('새 비서 둘').replace('9곳', '8곳'), a = solo();
  assert.match(w.contentFlowTake(a, 'dots', { text: bad, handoff: facts + '\n' + cut, ...o }), /‘8’/);
  assert.equal(w.contentFlowTake(a, 'dots', { text: good, handoff: line('새 비서 둘'), ...o }), null);
  assert.equal(a.miss, undefined, '사진 줄만 다시 내도 앞의 사실과 견준다');
});
test('대조 · 비교하는 글에 흔한 말은 걸리지 않고, 권하는 문장의 틀린 날짜는 걸린다', () => {
  const miss = (x) => w.contentTrioMiss(flow(), x, [], '', NOW);
  for (const x of ['두 회사의 비서를 견줬습니다.', '가는 9곳, 나는 5곳으로 4곳 차이입니다.', '거의 두 배입니다.', '이틀 전에 나온 소식입니다.', '2026년 12월 10일에 나왔습니다.', '오늘 10분만 써 보세요.', '200자로 줄여 달라고 해 보세요.'])
    assert.deepEqual(miss(x), [], x);
  assert.deepEqual(miss('12월 17일에 나오니 써 보세요.'), ['12월 17일']);
  assert.deepEqual(miss('가는 나보다 3곳 더 많습니다.'), ['3'], '계산이 틀리면 걸린다');
  assert.deepEqual(miss('세 배입니다.'), ['세']);
});
test('할 일 · 주제 담당은 사실을 적고, 제작 담당은 그림 문구를 먼저 정해 글과 그림을 같이 만든다', () => {
  const plan = w.contentFlowTask(flow({ active: 'gemini', packets: {} }), 'gemini', 1, true), make = w.contentFlowTask(flow(), 'dots', 1, true);
  assert.match(plan, /사실 \| /);
  assert.match(make, /그림에 넣을 문구부터/);
  assert.match(make, /첫 문장/);
  assert.ok([...plan].length < 900 && [...make].length < 1200, [[...plan].length, [...make].length].join());
});

// 실제로 이어지는지: 시작 → 주제 → 글 → 같은 비서의 그림 → 예약
const day = (t) => new Date((t + 32400) * 1000).toISOString().slice(0, 10);
const planOf = (t) => facts.replace('2027-01-14', day(t - 3600));
const key = (f) => f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id;
const come = (f, ...list) => { for (const r of list) f.sql.prepare('INSERT INTO ieum_rest_native(owner,role,last_poll) VALUES(?,?,?) ON CONFLICT DO UPDATE SET last_poll=excluded.last_poll').run('test-owner', r, f.now()); };
async function begin(t, more = {}) {
  const s = await stage(t, { ed: 3, roles: ['duet', 'muse', 'dots', 'gemini'], channels: ['instagram', 'threads'], start: NIGHT, ...more.stage }), { f } = s;
  await f.cron(); f.go(5);
  come(f, ...(more.come ?? ['duet', 'dots', 'gemini']));
  await s.start({ publish_at: f.now() + (more.in ?? 86400) });
  return { s, f, id: key(f) };
}
test('흐름 · 두 비서가 한 번씩 내면 글과 그림이 모두 된다', async (t) => {
  const { s, f, id } = await begin(t), { team } = f.flow(id);
  assert.deepEqual([team.plan, team.write, team.check, f.flow(id).sequence], ['gemini', 'dots', null, ['gemini', 'dots', 'pickle']]);
  await s.submit('gemini', id, planOf(f.now()));
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: good });
  const r = await s.submit('dots', id, good, { handoff: line('새 비서 둘') });
  assert.deepEqual(s.cells(id).map((c) => [c.role, c.status]), [['dots', 'requested']], '글을 낸 비서가 그림도 맡는다');
  assert.match(r.message, /이어서 그림 1장/);
  assert.equal(r.pictures[0].id, s.cells(id)[0].id);
  assert.match(r.pictures[0].prompt, /새 비서 둘/);
  // PC 연결 도구는 그 비서의 연결 키로 그 비서의 칸만 안다
  assert.deepEqual(await s.pictures('dots'), { role: 'dots', pictures: [{ id: s.cells(id)[0].id, job: id, cut: 1 }] });
  assert.deepEqual((await s.pictures('gemini')).pictures, []);
  assert.equal((await worker.fetch(new Request(origin + '/api/v1/files/upload'), f.env)).status, 405);
  await s.photo('dots', id, jpeg());
  assert.deepEqual((await s.pictures('dots')).pictures, [], '낸 칸은 빠진다');
  f.go(5); await f.cron();
  assert.equal(s.row().status, 'scheduled');
});
test('흐름 · 15분 안에 열지 않으면 요즘 오는 비서에게 넘기고, 연 비서는 기다린다', async (t) => {
  const { s, f, id } = await begin(t);
  await s.submit('gemini', id, planOf(f.now()));
  // 화면에는 누가 맡고, 몇 시까지 답이 없으면 누구에게 넘기는지가 나온다
  const [c] = (await s.overview()).contents, at = f.now();
  assert.deepEqual([c.stage, c.who.plan, c.who.make, c.turn.role, c.turn.hand], ['make', 'gemini', 'dots', 'dots', at + 900]);
  for (let i = 0; i < 4; i++) { await s.wait(5); come(f, 'duet', 'gemini'); }
  assert.notEqual(f.flow(id).active, 'dots', '열지 않은 닷츠에게서 넘어간다');
  assert.equal(f.flow(id).active, c.turn.to, '적어 둔 비서에게 넘어간다');
  const b = await begin(t);
  await b.s.submit('gemini', b.id, planOf(b.f.now()));
  b.f.go(2); await b.s.as('dots', 'ieum_checkin', {}); await b.s.get('dots', b.id);
  const { turn } = (await b.s.overview()).contents[0];
  assert.deepEqual([turn.open, turn.to], [true, undefined]);
  await b.s.wait(30);
  assert.equal(b.f.flow(b.id).active, 'dots', '일하는 중인 닷츠는 그대로 둔다');
});
test('흐름 · 넘길 비서가 없으면 재촉하지 않고 앞 판처럼 기다린다', async (t) => {
  const { s, f, id } = await begin(t, { come: ['gemini'] }), was = f.flow(id).active;
  await s.wait(25);
  assert.equal(f.flow(id).active, was);
});
test('그림 · 10분쯤 답이 없으면 다음 비서에게, 못 그린다고 하면 바로 넘긴다', async (t) => {
  const { s, f, id } = await begin(t, { stage: { roles: ['duet', 'muse', 'dots', 'gemini', 'grok'] }, come: ['duet', 'dots', 'gemini', 'grok'] });
  await s.submit('gemini', id, planOf(f.now()));
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: good });
  await s.submit('dots', id, good, { handoff: line('새 비서 둘') });
  const [cell] = s.cells(id);
  await s.as('dots', 'ieum_files', { op: 'submit', deliverable_id: cell.id, fallback_text: '못 만듭니다', reason: '기능 없음' });
  assert.equal(s.cells(id)[0].role, 'gemini');
  await s.wait(20);
  assert.equal(s.cells(id)[0].role, 'grok');
});
test('대조 · 끝까지 다르면 저절로 올리지 않고 까닭을 묻는다', async (t) => {
  const { s, f, id } = await begin(t), bad = good.replace('9곳', '8곳'), cut = line('새 비서 둘').replace('9곳', '8곳');
  await s.submit('gemini', id, planOf(f.now()));
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: bad });
  assert.equal((await s.submit('dots', id, bad, { handoff: cut })).again, true);
  assert.ok(!(await s.submit('dots', id, bad, { handoff: cut })).again);
  f.go(5); await f.cron();
  assert.equal(s.row().status, 'review');
  assert.match(s.row().note, /‘8’/);
});
test('대조 · 돌려받은 글은 이음이 대신 내지 않는다', async (t) => {
  const { s, f, id } = await begin(t), bad = good.replace('9곳', '8곳');
  await s.submit('gemini', id, planOf(f.now()));
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: bad });
  assert.equal((await s.submit('dots', id, bad, { handoff: line('새 비서 둘') })).again, true);
  come(f, 'dots'); await s.wait(10);
  assert.equal(f.flow(id).active, 'dots', '고쳐 낼 때까지 그대로 둔다');
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: good });
  assert.ok(!(await s.submit('dots', id, good, { handoff: line('새 비서 둘') })).again);
  assert.equal(f.flow(id).miss, undefined);
});
test('대조 · 고쳐 달라고 이어 맡긴 글도 앞에서 확인한 사실과 내 요청을 안다', async (t) => {
  const { s, f, id } = await begin(t, { stage: { mode: 'review' } });
  await s.submit('gemini', id, planOf(f.now()));
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: good });
  await s.submit('dots', id, good, { handoff: line('새 비서 둘') });
  await s.photo('dots', id, jpeg()); f.go(5); await f.cron();
  const { id: post, version } = s.row();
  await s.content({ action: 'revise', id: post, version, feedback: '가격 4,500원도 넣어 줘' });
  const next = key(f), text = good + ' 가격은 4,500원입니다.';
  assert.ok(next > id);
  await s.as('dots', 'ieum_post', { op: 'upload', id: next, text });
  assert.ok(!(await s.submit('dots', next, text, { handoff: line('새 비서 둘') })).again);
  assert.equal(f.flow(next).miss, undefined);
});
test('올리기 · 그림이 끝내 안 오면 인스타그램만 까닭을 남기고 쉬고, 쓰레드에는 글만 올린다', async (t) => {
  const { s, f, id } = await begin(t, { in: 7200 });
  await s.submit('gemini', id, planOf(f.now()));
  await s.as('dots', 'ieum_post', { op: 'upload', id, text: good });
  await s.submit('dots', id, good, { handoff: line('새 비서 둘') });
  await s.wait(6 * 60);
  const at = Object.fromEntries(f.sql.prepare('SELECT channel,status,error FROM ieum_post_target').all().map((x) => [x.channel, x]));
  assert.equal(at.threads?.status, 'done');
  assert.equal(at.instagram.status, 'failed');
  assert.match(at.instagram.error, /사진|그림/);
});
test('올리기 · 뮤즈가 마지막으로 보고 고칠 점을 남기면 멈추고, 오지 않으면 정한 시각에 이음이 올린다', async (t) => {
  const go = async () => {
    const x = await begin(t, { come: ['duet', 'dots', 'gemini', 'muse'] }), { s, f, id } = x;
    await s.submit('gemini', id, planOf(f.now()));
    await s.as('dots', 'ieum_post', { op: 'upload', id, text: good });
    await s.submit('dots', id, good, { handoff: line('새 비서 둘') });
    const file = await s.photo('dots', id, jpeg());
    f.go(5); await f.cron();
    assert.deepEqual(s.asked().filter(([r]) => r === 'muse'), [['muse', file]]);
    assert.equal(s.row().status, 'scheduled');
    return { ...x, file };
  };
  const a = await go();
  await a.s.see('muse', a.id, a.file, 'fix', '제목 글자가 깨짐');
  a.f.go(5); await a.f.cron();
  assert.notEqual(a.s.row().status, 'scheduled');
  assert.equal(a.s.cells(a.id)[0].status, 'revision');
  const b = await go();
  await b.s.wait(24 * 60);
  assert.equal(b.s.meta.posts.length, 2);
});
