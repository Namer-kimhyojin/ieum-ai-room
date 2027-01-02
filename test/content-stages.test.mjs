// 콘텐츠 네 단계(worker/content-stages.js): 배정 · 순서 · 시간 · 사진 · 검수 · 되돌리기, 게시 1시간 전 결정.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { app, metaServer } from './meta-fixture.mjs';
import { ONE, off, room } from './manage-fixture.mjs';
import { account, everyStep, origin, owner, worker } from './project-fixture.mjs';

const read = (name) => readFileSync(name, 'utf8');
const names = ['contentTeam', 'contentOrderFit', 'contentPainters', 'contentLookers', 'contentWait', 'contentPlanWait', 'contentCheckRead', 'contentHelper', 'contentCutsRead', 'contentPhotoFit'];
const rules = new Function('workers', 'roleNames', 'stamp', read('worker/manager.js') + '\n' + read('worker/content-stages.js') + '\n' + read('worker/content-level.js') + '\nreturn {' + names.join(',') + '};')(
  ['duet', 'muse', 'dots', 'gemini', 'grok'], { duet: '듀엣', muse: '뮤즈', dots: '닷츠', gemini: '제미나이', grok: '그록' }, () => 1_800_000_000);
const view = (linked, more = {}) => ({ off: [], linked, reach: {}, seen: {}, silent: [], cloud: false, cloud_rests: 0, ...more });
const cloud = { cloud: true, reach: { dots: 'server' } };

test('배정 · 세 명은 모두 다르게, 두 명이면 한 명이 기획과 글, 한 명이면 검수를 비우고, 없으면 까닭을 남긴다', () => {
  const team = (...a) => { const { why, ...x } = rules.contentTeam(view(...a)); return x; };
  assert.deepEqual(team(['duet', 'muse', 'dots']), { plan: 'duet', write: 'muse', check: 'dots', order: ['duet', 'muse', 'dots'] });
  assert.deepEqual(team(['duet', 'muse', 'dots', 'gemini', 'grok']), { plan: 'gemini', write: 'muse', check: 'dots', order: ['gemini', 'muse', 'dots'] });
  assert.deepEqual(team(['duet', 'muse']), { plan: 'muse', write: 'muse', check: 'duet', order: ['muse', 'duet'] });
  assert.deepEqual(team(['duet']), { plan: 'duet', write: 'duet', check: null, order: ['duet'] });
  assert.match(rules.contentTeam(view([])).why, /비서를 한 명 이상/);
  // 서버가 돌리는 닷츠는 검수만 한다
  assert.deepEqual(team(['muse'], cloud), { plan: 'muse', write: 'muse', check: 'dots', order: ['muse', 'dots'] });
  assert.match(rules.contentTeam(view([], cloud)).why, /글을 쓸 비서/);
  // 뮤즈가 꺼졌으면 다음 비서가 쓰고, 답이 없던 비서는 뒤로 간다
  assert.equal(team(['duet', 'muse', 'dots'], { off: ['muse'] }).write, 'duet');
  assert.equal(team(['duet', 'muse', 'dots'], { silent: ['muse'] }).write, 'duet');
  assert.equal(team(['duet', 'muse', 'dots'], { seen: { duet: 1_799_999_000 } }).write, 'duet', '24시간 안에 온 비서 먼저');
});

test('순서 · 피클이 어떤 순서로 내도 검수는 글 뒤에 온다', () => {
  const all = view(['duet', 'muse', 'dots']), fit = (picked, order, v = all) => rules.contentOrderFit(v, picked, order);
  assert.deepEqual(fit(['dots', 'duet', 'muse'], ['dots', 'duet', 'muse']).order, ['duet', 'muse', 'dots']);
  assert.deepEqual(fit(['dots', 'duet', 'muse']).order, ['duet', 'muse', 'dots']);
  assert.deepEqual(fit(['duet', 'muse'], ['duet', 'muse']).order, ['duet', 'muse', 'dots'], '검수가 없으면 붙인다');
  assert.deepEqual(fit(['duet', 'muse'], ['duet', 'muse'], view(['duet', 'muse'])), { plan: 'muse', write: 'muse', check: 'duet', order: ['muse', 'duet'], why: null });
  assert.deepEqual(fit(['duet', 'muse', 'dots', 'gemini', 'grok'], null, view(['duet', 'muse', 'dots', 'gemini', 'grok'])).order, ['gemini', 'muse', 'dots'], '순서를 안 적으면 한 명씩만');
  assert.deepEqual(fit(['muse'], null).order, ['muse', 'dots']);
  assert.deepEqual(fit(['muse', 'dots', 'duet'], ['muse', 'duet', 'dots']).order, ['duet', 'muse', 'dots']);
  assert.deepEqual(fit(['dots'], null, view(['muse'], cloud)).order, ['muse', 'dots'], '서버 닷츠만 골랐으면 글 담당을 붙인다');
});

test('사진 담당 · 그려 본 비서 먼저, 듀엣과 서버 닷츠는 빼고, 그린 비서는 자기 사진을 보지 않는다', () => {
  const all = ['duet', 'muse', 'dots', 'gemini', 'grok'];
  assert.deepEqual(rules.contentPainters(view(all)), ['dots', 'gemini', 'grok', 'muse']);
  assert.deepEqual(rules.contentPainters(view(all), ['grok']), ['grok', 'dots', 'gemini', 'muse']);
  assert.deepEqual(rules.contentPainters(view(all, cloud), [], ['gemini']), ['grok', 'muse']);
  assert.deepEqual(rules.contentPainters(view(['duet'])), []);
  // 요즘 오지 않는 비서는 지난번에 그렸더라도 지금 오는 비서 뒤에 둔다. 모두 오지 않으면 순서 그대로다.
  assert.deepEqual(rules.contentPainters(view(all, { reach: { gemini: 'pc', grok: 'pc', muse: 'phone' } }), ['muse']), ['gemini', 'grok', 'muse', 'dots']);
  assert.deepEqual(rules.contentPainters(view(all, { reach: { muse: 'app', gemini: 'pc' } }), ['muse'])[0], 'muse');
  const team = { plan: 'duet', write: 'muse', check: 'dots' };
  assert.deepEqual(rules.contentLookers(view(['duet', 'muse', 'dots']), team, 'dots'), ['duet', 'muse']);
  assert.deepEqual(rules.contentLookers(view(['duet', 'muse', 'dots'], { dots_site: true }), team, 'muse'), ['duet']);
  assert.deepEqual(rules.contentLookers(view(['muse']), { plan: 'muse', write: 'muse' }, 'muse'), []);
});

test('시간 · 24시간 전 시작이면 4시간, 4시간·3단계면 1시간, 게시 시각이 없으면 2시간', () => {
  const D = 1_800_000_000, hours = (h, left) => rules.contentWait({ since: D - h * 3600, deadline: D, left }).T / 60;
  assert.deepEqual([hours(23, 3), hours(4, 3), hours(0.5, 1), hours(-1, 1)], [240, 60, 30, 30]);
  const free = rules.contentWait({ since: D });
  assert.deepEqual([free.T, free.nudges.map((x) => x - D), free.hand - D], [7200, [3600], 7200]);
  assert.deepEqual(rules.contentWait({ since: D - 23 * 3600, deadline: D, left: 3 }).nudges.map((x) => (x - D) / 60 + 23 * 60), [150, 180], '넘기기 90분·60분 전에 부른다');
  assert.deepEqual([rules.contentPlanWait(D, null), rules.contentPlanWait(D, D + 86400), rules.contentPlanWait(D, D + 7200), rules.contentPlanWait(D, D)], [3600, 3600, 600, 600]);
});

test('검수 답 · 첫 줄만 합격이면 합격이 아니고, 고칠 것과 미확인을 가려 읽는다', () => {
  const r = rules.contentCheckRead;
  assert.equal(r('합격').ok, false);
  const good = r('합격\n가격 4,500원 | 일치 | 원문 둘째 줄\n올릴 글만 있음 | 일치 | 안내 문장 없음');
  assert.deepEqual(good, { ok: true, pass: true, fact: true, fix: false, rows: 2, unknown: [], clean: true });
  assert.equal(r('**합격**\n\n| 항목 | 결과 | 근거 |\n|---|---|---|\n| 날짜 | 일치 | 원문 |').ok, true);
  const half = r('합격\n가격 4,500원 | 미확인 | 원문에 없음');
  assert.deepEqual([half.ok, half.unknown, half.clean], [true, ['가격 4,500원 · 원문에 없음'], false]);
  for (const text of ['고칠 것\n날짜 | 고칠 것 | 14일', '합격\n날짜 | 고칠 것 | 14일', '불합격\n날짜 | 일치 | -']) assert.deepEqual([r(text).ok, r(text).fix], [false, true], text);
  for (const text of ['', null, '합격이 아닙니다\n날짜 | 일치 | 원문', '잘 썼습니다', '확인했습니다. 합격입니다.\n날짜: 일치']) assert.equal(r(text).ok, false, String(text));
});

// ── 실제 협업실 흐름: 빌드한 Worker, 메모리 DB, 가짜 시계, 가짜 메타 서버 ─────────────────
const jpeg = (width = 1080, height = 1350, size = 400) => {
  const b = Buffer.alloc(size);
  Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108', 'hex').copy(b);
  b.writeUInt16BE(height, 25);
  b.writeUInt16BE(width, 27);
  return b;
};
const about = { about: '동네 빵집. 매일 아침 구운 빵을 소개합니다.', audience: '근처 주민', tone: '다정하고 짧게', avoid: '과장', topics: '소금빵, 식빵' };
const post = '오늘 구운 소금빵을 소개합니다. 가격은 4,500원입니다.';
// 검수가 꼭 답할 수준 줄(worker/content-level.js contentLevelNames)
const level = '\n구체적인 사실 | 일치 | 가격이 있음\n비교나 판단 | 일치 | 다른 빵과 견줌\n바로 해 볼 것 | 일치 | 오늘 들르기\n사진 줄 | 일치 | 글과 같음';
// 글 담당이 글과 함께 내는 사진 줄 n장. 제목 1개와 정보 4개씩
const shotLines = (n, from = 1) => ['하나', '둘', '셋', '넷', '다섯'].slice(0, n).map((x, i) => `사진 | ${i + from} | 소금빵 ${x} / 겉은 바삭 @ 왼쪽 쟁반 / 속은 촉촉 @ 오른쪽 접시 / 소금은 위에 / 가격은 4,500원 @ 계산대 | 창가의 빵집 ${x}`).join('\n');
const pass = '합격\n가격 4,500원 | 일치 | 원문 둘째 줄\n올릴 글만 있음 | 일치 | 안내 문장 없음' + level;
// old: 수준 기준이 생기기 전에 시작한 글(옛 순서 그대로 끝난다) · roles 연결할 비서 · at 게시까지 남은 분(없으면 게시 시각 없음) · mode 승인 방식. 시계는 13:00에서 시작한다.
async function stage(t, { roles = ['duet', 'muse', 'dots'], channels = ['threads'], mode = 'auto', start = ONE, old = false } = {}) {
  const f = room(t, { start }), meta = metaServer(), rest = globalThis.fetch;
  globalThis.fetch = async (url, init) => (/^https:\/\/(api|graph)\./.test(String(url)) ? meta.fetch(url, init) : rest(url, init));
  t.after(() => { globalThis.fetch = rest; });
  f.env.IEUM_EVENTS_KEY = 'ab'.repeat(32);
  await f.ready;
  const s = { f, meta: meta.state, keys: {} };
  s.key = async (role) => (s.keys[role] ||= (await f.api('/api/key', { role })).key);
  const bearer = async (role) => ({ Authorization: 'Bearer ' + (await s.key(role)) });
  s.as = async (role, tool, args, denied) => f.client(role, '/bridge', tool, await bearer(role))(args, denied);
  s.no = async (role, tool, args, status = 409) => f.denied('/api/v2/tools/' + tool, args, await bearer(role), status);
  for (const role of roles) await s.key(role);
  s.content = (data) => f.api('/api/content', data);
  for (const channel of channels) {
    await s.content({ action: 'account', op: 'client', channel, ...app });
    const p = new URL((await s.content({ action: 'account', op: 'start', channel })).url).searchParams;
    await worker.fetch(new Request(p.get('redirect_uri') + '?state=' + p.get('state') + '&code=good-code', { headers: account(owner) }), f.env);
    const { pages: [page] } = await s.content({ action: 'account', op: 'pages', channel });
    await s.content({ action: 'account', op: 'page', channel, page: page.id });
  }
  await s.content({ action: 'rule', ...about, channels, mode });
  s.start = async (more = {}) => {
    const { id } = await s.content({ action: 'start', request_id: crypto.randomUUID(), topic: '소금빵', ...more });
    if (old) f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.std')");
    return id;
  };
  s.assign = async (more = {}) => {
    const { plans } = await f.api('/api/pickleplan', { action: 'list' }), plan = plans.findLast((p) => !p.job_id && p.status !== 'cancelled');
    return (await s.as('pickle', 'ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: roles.filter((r) => r !== 'pickle'), ...more })).id;
  };
  // 새 콘텐츠를 시작하고 피클이 나눈다. at 게시까지 남은 분
  s.make = async (at = null, more) => { await s.start(at === null ? {} : { publish_at: f.now() + at * 60 }); return s.assign(more); };
  s.submit = (role, id, text, more = {}) => s.as(role, role === 'pickle' ? 'ieum_finalize' : 'ieum_submit', { id, version: f.flow(id).version, text, ...more });
  // 사진이 있는 글이면 글 담당이 사진 줄(cuts)도 함께 낸다.
  s.write = async (role, id, text = post, cuts = channels.includes('instagram') ? shotLines(1) : null) => { await s.as(role, 'ieum_post', { op: 'upload', id, text }); return s.submit(role, id, text, cuts && !old ? { handoff: cuts } : {}); };
  s.back = (role, id, target, text = '더 짧게') => s.submit(role, id, text, { action: 'return', target });
  s.get = async (role, id) => { const r = await s.as(role, 'ieum_get', { id }); return r.job ?? r; };
  s.todo = async (role) => (await s.as(role, 'ieum_checkin', {})).deliverables ?? [];
  s.photoOf = (id) => ({ ...f.sql.prepare("SELECT * FROM ieum_deliverable WHERE job_id=? AND kind='image'").get(id) });
  // 사진 칸 모두. n은 사진 번호(1부터)
  s.cells = (id) => f.sql.prepare("SELECT * FROM ieum_deliverable WHERE job_id=? AND kind='image' ORDER BY position").all(id).map((r) => ({ ...r }));
  s.sendPhoto = async (role, id, bytes = jpeg(), n = 1) => worker.fetch(new Request(origin + '/api/v1/files/upload?' + new URLSearchParams({ deliverable: s.cells(id)[n - 1].id, name: 'card.jpg' }), { method: 'POST', headers: await bearer(role), body: bytes }), f.env);
  s.photo = async (role, id, bytes = jpeg(), n = 1) => {
    const r = await s.sendPhoto(role, id, bytes, n);
    assert.equal(r.status, 200, await r.clone().text());
    return f.sql.prepare('SELECT max(file_id) AS id FROM ieum_file').get().id;
  };
  // 연 다음 확인을 남긴다
  s.see = async (role, id, file_id, result = 'ok', text = '창가의 소금빵, 글자 없음') => { await s.as(role, 'ieum_post', { op: 'image', id, file_id }); return s.as(role, 'ieum_post', { op: 'look', id, file_id, result, text }); };
  s.shown = () => f.sql.prepare('SELECT file_id FROM ieum_post_image ORDER BY post_id DESC,position').all().map((x) => x.file_id);
  s.overview = () => s.content({ action: 'overview' });
  s.row = () => ({ ...f.sql.prepare('SELECT * FROM ieum_post ORDER BY id DESC').get() });
  s.body = () => JSON.parse(f.sql.prepare('SELECT body FROM ieum_content ORDER BY id DESC').get().body);
  // 지금 부르고 있는 콘텐츠 사진 요청: [비서, ref]
  s.asked = () => f.sql.prepare("SELECT role,ref FROM ieum_attention WHERE scope='job' AND kind='job' AND done IS NULL AND ref IS NOT NULL ORDER BY role").all().map((r) => [r.role, r.ref]);
  // 분마다가 아니라 5분 점검처럼 지나간다.
  s.wait = async (minutes) => { for (let left = minutes; left > 0; left -= 5) { f.go(Math.min(5, left)); await f.cron(); } };
  return s;
}

test('흐름 · 기획 → 글 → 검수 → 피클 확인으로 가고, 단계마다 할 일이 다르며, 올린 글은 한 번만 게시된다', async (t) => {
  const s = await stage(t), id = await s.make(24 * 60), { f } = s;
  assert.deepEqual([f.flow(id).sequence, f.flow(id).team], [['duet', 'muse', 'dots', 'pickle'], { plan: 'duet', write: 'muse', check: 'dots' }]);
  assert.equal(s.body().v, 2);
  const plan = (await s.get('duet', id)).brief.task;
  assert.match(plan, /기획을 맡았습니다[\s\S]*웹에서 직접 열어 본 것만/);
  await s.as('duet', 'ieum_submit', { id, version: 1, text: '기획: 소금빵 가격과 시간' }); // 넘길 글을 안 적어도 낸 글이 넘어간다
  const write = (await s.get('muse', id));
  assert.match(write.brief.task, /글을 맡았습니다[\s\S]*ieum_post/);
  assert.deepEqual(write.flow.inputs.map((x) => [x.stage, x.text]), [['기획', '기획: 소금빵 가격과 시간']]);
  await s.no('duet', 'ieum_post', { op: 'upload', id, text: '듀엣이 고친 글' });
  await s.no('pickle', 'ieum_post', { op: 'upload', id, text: '피클이 고친 글' });
  await s.write('muse', id);
  const check = (await s.get('dots', id));
  assert.match(check.brief.task, /검수를 맡았습니다[\s\S]*구체적인 사실 · 비교나 판단 · 바로 해 볼 것[\s\S]*항목 \| 일치·고칠 것·미확인 \| 근거/);
  assert.deepEqual(check.flow.inputs.map((x) => [x.stage, x.text]), [['글', post], ['기획', '기획: 소금빵 가격과 시간']]);
  assert.deepEqual((await s.overview()).contents[0].steps.map((x) => x.label + ':' + x.state), ['배정:done', '기획:done', '글:done', '검수:now', '확인:next']);
  assert.deepEqual([(await s.overview()).contents[0].stage, (await s.overview()).contents[0].fixed], ['write', false], '글과 검수는 한 단계(작성/검수)다');
  await s.submit('dots', id, pass);
  assert.equal(f.flow(id).active, 'pickle');
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  assert.equal(s.row().status, 'scheduled');
  f.at(24 * 60 + 1);
  for (let i = 0; i < 4; i++) await f.cron();
  assert.deepEqual(s.meta.posts.map((x) => x.text), [post]);
});

test('흐름 · 뮤즈가 꺼져 있어도 다른 비서가 쓰고, 글을 쓸 비서가 없으면 만들지 않고 까닭을 알린다', async (t) => {
  const s = await stage(t);
  await off(s.f, 'muse');
  const id = await s.make(24 * 60, { roles: ['duet', 'dots'] });
  assert.deepEqual(s.f.flow(id).team, { plan: 'duet', write: 'duet', check: 'dots' });
  await s.write('duet', id);
  await s.submit('dots', id, pass);
  assert.equal(s.f.flow(id).active, 'pickle');
  const none = await stage(t, { roles: ['pickle'] });
  assert.match(await none.f.denied('/api/content', { action: 'start', request_id: 'x', topic: '소금빵' }, undefined, 409), /비서를 한 명 이상/);
  assert.equal(none.f.sql.prepare('SELECT (SELECT count(*) FROM ieum_content)+(SELECT count(*) FROM ieum_plan_request) AS n').get().n, 0);
});

test('검수 · 고칠 것이면 글 담당에게 한 번 돌려보내고, 두 번째는 내 승인으로 넘긴다', async (t) => {
  const s = await stage(t), id = await s.make(24 * 60), { f } = s, bad = '고칠 것\n가격 | 고칠 것 | 원문은 4,000원';
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  const told = await s.submit('dots', id, bad);
  assert.match(told.message, /뮤즈에게 돌려보냈습니다/);
  let flow = f.flow(id);
  assert.deepEqual([flow.active, flow.back, f.row(id).muse, f.row(id).dots, s.row().author], ['muse', { check: 1 }, null, null, 'draft']);
  assert.match(flow.feedback, /4,000원/);
  assert.ok(flow.archive.some((a) => a.role === 'dots' && a.text === bad), '검수 글도 남는다');
  assert.equal((await s.overview()).contents[0].steps.find((x) => x.role === 'muse').label, '수정');
  assert.deepEqual([(await s.overview()).contents[0].stage, (await s.overview()).contents[0].fixed], ['fix', true]);
  assert.match((await s.get('muse', id)).brief.task, /고칠 점/);
  await s.write('muse', id, '가격은 4,000원입니다.');
  await s.submit('dots', id, bad);
  flow = f.flow(id);
  assert.deepEqual([flow.active, s.row().status, !!s.body().sent], ['pickle', 'review', true]);
  assert.match(s.row().note, /고칠 점이 남았습니다. 가격: 원문은 4,000원/);
});

test('되돌리기 · 피클은 두 번까지, 검수에게만 되돌리면 글은 그대로다', async (t) => {
  const s = await stage(t), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.back('pickle', id, 'dots', '날짜도 확인');
  assert.deepEqual([f.flow(id).active, s.row().author, s.row().status, f.row(id).muse, f.row(id).dots], ['dots', 'muse', 'uploaded', post, null]);
  await s.submit('dots', id, pass);
  await s.back('pickle', id, 'muse');
  assert.deepEqual([s.row().author, f.row(id).dots], ['draft', null], '되돌리면 합격도 사라진다');
  await s.write('muse', id, '짧은 글');
  await s.submit('dots', id, pass);
  const { version } = f.flow(id), out = await s.back('pickle', id, 'muse', '첫 문장이 약함');
  assert.match(out.message, /사용자에게 넘겼습니다/);
  assert.deepEqual([f.flow(id).version, f.flow(id).active, s.row().status, s.row().author], [version, 'pickle', 'review', 'muse']);
  assert.match(s.row().note, /첫 문장이 약함/);
});

test('사진 · 기획이 나온 뒤 그릴 비서만 불러 올리게 하고, 글이나 거절이 오면 바로 다음 비서에게 넘긴다', async (t) => {
  const s = await stage(t, { old: true, roles: ['duet', 'muse', 'gemini', 'grok', 'dots'], channels: ['instagram'] }), id = await s.make(24 * 60), { f } = s;
  assert.deepEqual([f.flow(id).team, s.photoOf(id).role], [{ plan: 'gemini', write: 'muse', check: 'dots' }, 'dots']);
  await f.cron();
  assert.deepEqual(s.asked(), [], '기획이 나오기 전에는 부탁하지 않는다');
  assert.equal((await s.todo('dots')).length, 0);
  await s.submit('gemini', id, '기획: 창가의 소금빵');
  await f.cron();
  assert.deepEqual(s.asked(), [['dots', s.photoOf(id).id]], '검수 차례 전에 사진부터 부탁한다');
  const seen = (await s.get('dots', id));
  assert.deepEqual([seen.brief.action, seen.brief.plan], ['photo', '기획: 창가의 소금빵']);
  assert.match(seen.brief.task, /사진 1장/);
  assert.doesNotMatch(JSON.stringify(seen.brief), /프롬프트 3안/);
  const passed = await s.as('dots', 'ieum_files', { op: 'submit', id, deliverable_id: s.photoOf(id).id, fallback_text: '못 만듭니다', reason: '그림 기능 없음' });
  assert.match(passed.message, /제미나이에게 맡겼습니다/);
  assert.deepEqual([s.photoOf(id).role, s.asked().map((x) => x[0])], ['gemini', ['gemini']]);
  // 그록은 순서에 없지만, 맡으면 업무를 열고 사진을 올린다. 글은 못 고친다.
  await s.as('gemini', 'ieum_files', { op: 'submit', id, deliverable_id: s.photoOf(id).id, fallback_text: '프롬프트: 따뜻한 빵' });
  assert.equal(s.photoOf(id).role, 'grok');
  assert.equal((await s.get('grok', id)).brief.action, 'photo');
  assert.match(await s.no('grok', 'ieum_post', { op: 'upload', id, text: '그록 글' }), /사진만/);
  await s.no('grok', 'ieum_submit', { id, version: f.flow(id).version, text: '글' }, 403);
  const file = await s.photo('grok', id);
  await f.cron();
  // 이제 그리지 않은 비서가 사진을 본다. 검수 담당(닷츠)이 아니라 기획 담당(제미나이)이 먼저다.
  assert.deepEqual([s.photoOf(id).status, s.asked()], ['submitted', [['gemini', file]]]);
  const look = (await s.get('gemini', id)).brief;
  assert.deepEqual([look.action, look.look.file_id], ['photo', file]);
  assert.equal((await s.as('gemini', 'ieum_checkin', {})).needs_attention ?? true, true);
  assert.equal(f.flow(id).active, 'muse', '글 차례는 그대로다');
});

test('사진 · 시간이 다 되면 한 번 부른 뒤 넘기고, 그릴 비서가 없으면 나에게 부탁한다. 피클의 할 일은 아니다', async (t) => {
  const s = await stage(t, { old: true, roles: ['duet', 'muse', 'dots'], channels: ['instagram'] }), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  await s.wait(125);
  assert.deepEqual([f.log('image_call').length, f.log('image').length, s.asked().length], [1, 0, 1]);
  await s.wait(125);
  assert.deepEqual([f.log('image').map((x) => [x.role, x.target]), s.photoOf(id).role], [[['dots', 'muse']], 'muse']);
  await off(f, 'muse');
  await f.cron();
  assert.equal(s.photoOf(id).role, 'pickle');
  assert.deepEqual(s.asked(), []);
  assert.deepEqual((await s.overview()).contents[0].photos[0].ask, true);
  assert.equal((await s.todo('pickle')).length, 0);
  const alone = await stage(t, { old: true, roles: ['duet'], channels: ['instagram'] }), one = await alone.make(24 * 60);
  assert.deepEqual([alone.photoOf(one).role, alone.f.flow(one).photo_at], ['pickle', alone.f.now()], '기획과 글을 한 비서가 맡으면 처음부터 부탁한다');
});

test('시간 · 24시간 글은 넘기기 90분·60분 전에 두 번 부르고 넘긴다. 점검이 많아도 시간은 줄지 않는다', async (t) => {
  const s = await stage(t, { roles: ['gemini', 'duet', 'muse', 'dots'] }), id = await s.make(24 * 60), { f } = s;
  await f.phone(['gemini', 'duet', 'muse', 'dots']);
  await s.wait(145);
  assert.equal(f.log().length, 0);
  await s.wait(10);
  assert.equal(f.log().length, 1);
  await s.wait(30);
  assert.equal(f.log().length, 2);
  await s.wait(50);
  assert.deepEqual([f.log('hand').length, f.flow(id).active], [0, 'gemini']);
  await s.wait(10);
  assert.deepEqual([f.log('hand').map((x) => [x.role, x.target]), f.flow(id).team.plan], [[['gemini', 'duet']], 'duet']);
});

test('시간 · 게시까지 5시간이면 한 단계에 한 시간, 올려 두고 제출만 안 한 글은 그 글로 다음 단계로 간다', async (t) => {
  const s = await stage(t), id = await s.make(5 * 60), { f } = s;
  await f.phone(['duet', 'muse', 'dots']);
  await s.submit('duet', id, '기획');
  await s.as('muse', 'ieum_post', { op: 'upload', id, text: post });
  await s.wait(45);
  assert.deepEqual([f.flow(id).active, f.row(id).muse, f.log('hand').length], ['dots', post, 0]);
  // 되돌린 옛 글은 제출로 치지 않는다
  await s.submit('dots', id, '고칠 것\n가격 | 고칠 것 | 4,000원');
  await s.wait(45);
  assert.deepEqual([f.flow(id).active, f.row(id).muse], ['muse', null]);
});

test('이어 쓰기 · 글을 쓸 비서가 더 없으면 기획한 비서가 쓰고, 기획 글은 검수에게 그대로 간다', async (t) => {
  const s = await stage(t, { roles: ['gemini', 'muse', 'dots'] }), id = await s.make(24 * 60), { f } = s;
  await f.phone(['gemini', 'muse', 'dots']);
  assert.deepEqual(f.flow(id).sequence, ['gemini', 'muse', 'dots', 'pickle']);
  await s.submit('gemini', id, '기획 글');
  await off(f, 'muse');
  let flow = f.flow(id);
  assert.deepEqual([flow.active, flow.sequence, flow.team, flow.plan, f.row(id).gemini], ['gemini', ['gemini', 'dots', 'pickle'], { plan: 'gemini', write: 'gemini', check: 'dots' }, '기획 글', null]);
  assert.deepEqual([JSON.parse(f.log('hand')[0].body).mode, flow.archive.at(-1).text], ['again', '기획 글']);
  assert.match((await s.get('gemini', id)).brief.task, /할 일: 글을 맡았습니다/);
  assert.deepEqual((await s.get('gemini', id)).flow.inputs.map((x) => [x.stage, x.text]), [['기획', '기획 글']]);
  await s.write('gemini', id);
  assert.deepEqual((await s.get('dots', id)).flow.inputs.map((x) => [x.stage, x.text]), [['글', post], ['기획', '기획 글']]);
  // 검수할 비서가 늦고 더 없으면 건너뛰어 피클이 확인한다
  await s.wait(16 * 60);
  flow = f.flow(id);
  assert.deepEqual([flow.active, flow.sequence, flow.team.check], ['pickle', ['gemini', 'pickle'], null]);
  assert.equal(JSON.parse(f.log('hand').at(-1).body).mode, 'skip');
});

test('이어 쓰기 · 두 명뿐일 때 글 담당이 빠지면 검수 비서가 글을 쓰고, 검수 자리는 비운다', async (t) => {
  const s = await stage(t, { roles: ['muse', 'dots'] }), id = await s.make(24 * 60), { f } = s;
  await off(f, 'muse');
  const flow = f.flow(id);
  assert.deepEqual([flow.active, flow.sequence, flow.team], ['dots', ['dots', 'pickle'], { plan: 'dots', write: 'dots', check: null }]);
  assert.match((await s.get('dots', id)).brief.task, /기획과 글을 함께/);
  await s.write('dots', id);
  assert.equal(f.flow(id).active, 'pickle');
});

test('대신 배정 · 피클이 안 오면 이음이 콘텐츠도 나눠 맡기고, 급한 글은 더 일찍 나눈다', async (t) => {
  const s = await stage(t), { f } = s;
  await s.start({ publish_at: f.now() + 24 * 3600 });
  await s.wait(55);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 0);
  await s.wait(10);
  const id = f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id;
  assert.deepEqual([f.flow(id).sequence, f.flow(id).team, s.f.sql.prepare('SELECT job_id FROM ieum_content').get().job_id], [['duet', 'muse', 'dots', 'pickle'], { plan: 'duet', write: 'muse', check: 'dots' }, id]);
  await s.start({ publish_at: f.now() + 2 * 3600 });
  await s.wait(15);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 2, '두 시간 뒤 글은 10분만 기다린다');
});

test('안전 · ChatGPT 사이트의 도구 목록은 그대로고, 검수 전에는 피클 없이 저절로 확인 처리하지 않는다', async (t) => {
  const s = await stage(t), id = await s.make(24 * 60), { f } = s;
  const { result: { tools } } = await f.api('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.ok(!tools.some((x) => x.name === 'ieum_post'));
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.wait(60);
  assert.deepEqual([f.row(id).final, s.row().status, s.meta.posts.length], [null, 'uploaded', 0]);
});

test('검수 · 서버가 돌리는 닷츠는 검수만 맡고 올릴 글부터 읽는다. 자료가 길어 잘리면 미확인으로 남긴다', async (t) => {
  const s = await stage(t, { roles: ['muse'] }), { f } = s, asked = [];
  f.env.AI = { run: async (model, input) => { asked.push(input.messages); return { choices: [{ message: { content: pass } }] }; } };
  await f.api('/api/dotscloud', { action: 'set', enabled: true });
  const id = await s.make(24 * 60);
  assert.deepEqual(f.flow(id).team, { plan: 'muse', write: 'muse', check: 'dots' });
  f.sql.prepare('UPDATE ieum_job SET source=source||? WHERE id=?').run('가'.repeat(24000), id);
  await s.write('muse', id);
  await s.wait(10);
  assert.equal(asked.length, 1);
  assert.match(asked[0][0].content, /첫 줄에 ‘합격’/);
  assert.ok(asked[0][1].content.indexOf(post) < 200, '올릴 글이 맨 앞에 있다');
  assert.equal(f.flow(id).active, 'pickle');
  assert.deepEqual(rules.contentCheckRead(f.row(id).dots).unknown, ['전체 자료 · 자료가 길어 뒤를 보지 못함']);
});

// ── 게시 1시간 전 결정 ─────────────────────────────────────────
const NIGHT = ONE - 4 * 3600 - 86400; // 전날 09:00
// 매일 09시 게시분을 전날 09시에 시작해, 검수까지 끝낸 글. at 분: 0 = 전날 09시, 1440 = 게시 시각
async function checked(t, { answer = pass, more = {}, repeat = null, write = null } = {}) {
  const s = await stage(t, { start: NIGHT, ...more }), id = await s.make(24 * 60), { f } = s, { team } = f.flow(id);
  if (repeat) await s.content({ action: 'rule', ...about, channels: more.channels ?? ['threads'], mode: 'auto', repeat });
  if (team.plan !== team.write) await s.submit(team.plan, id, '기획');
  await (write ?? (() => s.write(team.write, id)))(s, id);
  if (answer && (await s.submit(team.check, id, answer)).again) await s.submit(team.check, id, answer); // 줄이 빠진 검수 답은 한 번 돌아온다
  return { s, id, f };
}
const every = { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', lead: 24 };
const at = async (s, minutes) => { s.f.at(minutes); await s.f.cron(); };
// 내가 자료실에 올린 사진
async function ownPhoto(s, id, bytes = jpeg()) {
  const files = (data) => s.f.api('/api/files', data);
  const { upload_id } = await files({ op: 'begin', id, name: 'mine.jpg', size: bytes.length, roles: ['duet', 'muse'], kind: 'source' });
  await files({ op: 'chunk', upload_id, index: 0, data: bytes.toString('base64') });
  await files({ op: 'finish', upload_id });
  return { file_id: s.f.sql.prepare("SELECT max(file_id) AS id FROM ieum_file WHERE kind='source'").get().id };
}
const posted = (s) => s.meta.posts.map((x) => x.text);

test('결정 · 피클이 안 와도 게시 1시간 전에 이음이 예약해 정한 시각에 한 번 올리고, 업무도 닫는다', async (t) => {
  const { s, id, f } = await checked(t);
  await at(s, 23 * 60 - 1);
  assert.equal(s.row().status, 'uploaded', '61분 전에는 기다린다');
  await at(s, 23 * 60 + 1);
  assert.deepEqual([s.row().status, s.row().approved_by, s.row().publish_at], ['scheduled', 'ieum', NIGHT + 86400]);
  await Promise.all([f.cron(), f.cron()]);
  assert.deepEqual(posted(s), []);
  await at(s, 24 * 60 + 1);
  await f.cron();
  assert.deepEqual(posted(s), [post]);
  const job = f.row(id);
  assert.deepEqual([job.final, job.final_via, !!job.closed_at, f.flow(id).active], ['이음이 마감했습니다. 검수: 닷츠 합격, 피클 확인 없음', '이음', true, null]);
  assert.equal((await s.overview()).posts[0].status, 'done');
  assert.deepEqual((await s.overview()).posts[0].team, { write: 'muse', check: 'dots', passed: true }, '누가 쓰고 검수했는지 화면에 적는다');
});

test('결정 · 5분 점검이 없어도 요청만으로 같은 때에 예약하고 올린다', async (t) => {
  const { s, f } = await checked(t);
  for (const m of [23 * 60 + 1, 24 * 60 + 1, 24 * 60 + 3]) { f.at(m); await s.as('duet', 'ieum_checkin', {}); }
  assert.deepEqual(posted(s), [post]);
});

test('결정 · 검수를 통과하지 못한 글은 저절로 올라가지 않고, 까닭과 함께 내 승인을 기다린다', async (t) => {
  for (const [answer, why] of [
    ['합격\n가격 4,500원 | 미확인 | 원문에 없음\n올릴 글만 있음 | 일치 | 없음', /^저절로 올리지 않았습니다. 가격 4,500원의 근거를 찾지 못했습니다.$/],
    ['합격', /합격 여부를 확인하지 못했습니다/], ['잘 썼습니다.', /합격 여부/], [null, /검수가 아직 끝나지 않았습니다/],
  ]) {
    const { s } = await checked(t, { answer });
    await at(s, 23 * 60 + 1);
    assert.equal(s.row().status, 'review', String(answer));
    assert.match(s.row().note, why);
    const { version } = s.row();
    for (const m of [23 * 60 + 6, 24 * 60 + 1, 24 * 60 + 6]) await at(s, m);
    assert.deepEqual([posted(s), s.row().status, s.row().version], [[], 'review', version]);
  }
  // 두 명뿐이라 검수할 비서가 없던 글, 글만 내고 안내 문장을 확인하지 않은 글
  const one = await checked(t, { more: { roles: ['duet'] }, answer: null });
  await at(one.s, 23 * 60 + 1);
  assert.match(one.s.row().note, /검수할 비서가 없었습니다/);
  const only = await checked(t, { answer: '합격\n가격 | 일치 | 원문' + level, write: (s, id) => s.submit('muse', id, post) });
  await at(only.s, 23 * 60 + 1);
  assert.match(only.s.row().note, /안내 문장/);
  const clean = await checked(t, { write: (s, id) => s.submit('muse', id, post) });
  await at(clean.s, 23 * 60 + 1);
  assert.equal(clean.s.row().status, 'scheduled');
});

test('결정 · 내 승인으로 간 글도 피클이 보고 확인하면 정한 시각에 올라간다', async (t) => {
  const { s, id } = await checked(t, { answer: '합격\n가격 | 미확인 | -' + level });
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'review');
  s.f.at(23 * 60 + 20);
  assert.deepEqual(Object.keys((await s.f.api('/role-api/state', undefined, await s.f.browser('pickle'))).content_posts), [String(id)], '피클 화면에도 보인다');
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '가격을 사용자에게 확인했습니다.');
  await s.f.cron();
  assert.deepEqual([s.row().status, s.row().approved_by], ['scheduled', 'pickle']);
  await at(s, 24 * 60 + 1);
  assert.deepEqual(posted(s), [post]);
  // 보지 않고 보고만 했으면 내 승인에 남는다
  const blind = await checked(t, { answer: '합격\n가격 | 미확인 | -' + level });
  await at(blind.s, 23 * 60 + 1);
  await blind.s.submit('pickle', blind.id, '확인');
  await at(blind.s, 24 * 60 + 1);
  assert.deepEqual([posted(blind.s), blind.s.row().status], [[], 'review']);
});

test('결정 · 되돌린 글은 예약되지 않고, 예약한 뒤에 되돌리면 예약이 풀린다. 피클이 문제를 알린 글도 기다린다', async (t) => {
  const a = await checked(t);
  a.f.at(22 * 60 + 50);
  await a.s.back('pickle', a.id, 'muse');
  await at(a.s, 23 * 60 + 1);
  assert.deepEqual([a.s.row().status, a.s.row().author, a.s.body().wait], ['uploaded', 'draft', 'text']);
  const b = await checked(t);
  await at(b.s, 23 * 60 + 1);
  assert.equal(b.s.row().status, 'scheduled');
  b.f.at(23 * 60 + 30);
  await b.s.back('pickle', b.id, 'muse');
  for (const m of [23 * 60 + 31, 24 * 60 + 1]) await at(b.s, m);
  assert.deepEqual([b.s.row().status, posted(b.s)], ['uploaded', []]);
  const c = await checked(t);
  await c.s.submit('pickle', c.id, '가격을 확인해야 합니다', { action: 'issue' });
  await at(c.s, 23 * 60 + 1);
  assert.deepEqual([c.s.row().status, posted(c.s)], ['review', []]);
  assert.match(c.s.row().note, /문제를 알렸습니다/);
});

test('결정 · 되돌림과 예약, 내 승인과 예약이 어느 순간에 겹쳐도 한쪽만 남는다', async (t) => {
  const { s, id, f } = await checked(t);
  f.at(23 * 60 + 1);
  const { version } = f.flow(id), key = { Authorization: 'Bearer ' + (await s.key('pickle')) };
  const back = () => f.api('/api/v2/tools/ieum_finalize', { id, version, action: 'return', target: 'muse', text: '더 짧게' }, key);
  const cron = () => f.cron();
  const sql = /ieum_(job|post|content)/;
  const never = (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    assert.deepEqual([f.flow(id).active, s.row().status, s.row().author, f.sql.prepare('SELECT count(*) AS n FROM ieum_post_target').get().n], ['muse', 'uploaded', 'draft', 0]);
  };
  assert.ok(await everyStep(f, cron, back, never, sql) > 3);
  assert.ok(await everyStep(f, back, cron, never, sql) > 3);
  // 12시로 승인하는 순간
  const p = s.row(), noon = f.now() + 4 * 3600;
  s.f.sql.prepare("UPDATE ieum_post SET status='review' WHERE id=?").run(p.id);
  s.f.sql.prepare("UPDATE ieum_content SET body=json_set(body,'$.sent',1)").run();
  const approve = () => s.content({ action: 'approve', id: p.id, version: p.version, publish_at: noon });
  const mine = (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    assert.deepEqual([s.row().status, s.row().approved_by, s.row().publish_at, s.body().mine], ['scheduled', 'owner', noon, 1]);
  };
  assert.ok(await everyStep(f, cron, approve, mine, sql) > 3);
  assert.ok(await everyStep(f, approve, cron, mine, sql) > 3);
  // 내가 승인한 글은 피클이 되돌리지 못한다
  await approve();
  assert.match(await s.no('pickle', 'ieum_finalize', { id, version: f.flow(id).version, action: 'return', target: 'muse', text: '짧게' }), /사용자가 직접 고치거나 승인한 글/);
  assert.equal(s.row().status, 'scheduled');
});

test('결정 · 내가 고친 글은 비서가 덮거나 이음이 올리지 못한다', async (t) => {
  const { s, id, f } = await checked(t, { answer: null });
  await at(s, 23 * 60 + 1);
  const p = s.row();
  await s.content({ action: 'save', id: p.id, version: p.version, texts: { all: '내가 고친 글' }, channels: ['threads'], ai_label: false });
  // 검수가 늦게 ‘고칠 것’을 내도 글 담당에게 돌려보내지 않는다
  await s.submit('dots', id, '고칠 것\n가격 | 고칠 것 | 4,000원');
  assert.deepEqual([f.flow(id).active, s.row().status], ['pickle', 'review']);
  assert.match(await s.no('muse', 'ieum_post', { op: 'upload', id, text: '늦은 글' }), /사용자가 직접/);
  await at(s, 24 * 60 + 1);
  assert.deepEqual([posted(s), JSON.parse(s.row().texts).all, s.row().status], [[], '내가 고친 글', 'review']);
  // 피클이 확인하지 않은 글에도 고쳐 달라고 할 수 있다
  const { job_id } = await s.content({ action: 'revise', id: s.row().id, version: s.row().version, feedback: '더 짧게' });
  assert.ok(job_id > id);
  assert.match(f.row(id).final, /피클 확인 없이/);
  assert.equal(s.body().mine, undefined);
  await s.write('muse', job_id, '짧은 글');
  assert.equal(s.row().author, 'muse');
});

test('직접 쓰기 · 글이 없으면 내가 써서 올릴 수 있고, 늦게 온 비서의 글은 들어오지 않는다', async (t) => {
  const s = await stage(t, { start: NIGHT }), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  await at(s, 23 * 60 + 1);
  const [c] = (await s.overview()).contents;
  assert.deepEqual([c.late, s.body().wait], [true, 'text']);
  assert.deepEqual((await f.api('/api/state')).content_waiting, { review: 0, problem: 0, ask: 1 });
  const { id: p } = await s.content({ action: 'write', id: c.id });
  await s.no('muse', 'ieum_post', { op: 'upload', id, text: '늦은 글' });
  const { version } = await s.content({ action: 'save', id: p, version: s.row().version, texts: { all: '내가 쓴 글' }, channels: ['threads'], ai_label: false });
  await s.content({ action: 'approve', id: p, version, publish_at: null });
  for (let i = 0; i < 3; i++) await f.cron();
  assert.deepEqual([posted(s), !!f.row(id).closed_at], [['내가 쓴 글'], true]);
  await s.f.denied('/api/content', { action: 'write', id: c.id }, undefined, 409);
});

test('사진 · 인스타그램 글에 사진이 없으면 미루고 부탁하고, 대신 올리면 저절로 이어 간다. 다음 글은 막지 않는다', async (t) => {
  const { s, id, f } = await checked(t, { more: { roles: ['duet'], channels: ['instagram', 'threads'] }, answer: null });
  // 검수 비서가 없으면 내가 확인한다. 여기서는 검수한 비서가 있는 것으로 둔다.
  assert.equal(f.flow(id).team.check, null);
  const two = await checked(t, { more: { roles: ['duet', 'muse'], channels: ['instagram', 'threads'] } });
  await off(two.f, 'muse');
  await at(two.s, 23 * 60 + 1);
  assert.deepEqual([two.s.body().wait, two.s.row().status, (await two.s.overview()).contents[0].photos[0].ask], ['photo', 'uploaded', true]);
  await at(two.s, 24 * 60 + 1);
  assert.deepEqual(posted(two.s), []);
  // 다음 글 셈에서 빠진다
  two.f.sql.prepare('UPDATE ieum_content_rule SET next_at=?,body=json_set(body,\'$.repeat\',json(?))').run(two.f.now() + 86400, JSON.stringify(every));
  two.f.sql.exec("INSERT INTO ieum_content(owner,request_id,title,body,created_at) VALUES('" + owner + "','x1','대기','{}',1),('" + owner + "','x2','대기','{}',1)");
  await off(two.f, 'muse', true);
  await two.f.cron();
  assert.equal(two.f.sql.prepare("SELECT count(*) AS n FROM ieum_content WHERE request_id LIKE 'content-%'").get().n, 1);
  // 자료실에 올린 사진을 이 칸에 붙인다(대신 올리기)
  const { file_id } = await ownPhoto(two.s, two.id);
  await two.f.api('/api/deliverables', { action: 'proxy', id: two.id, deliverable_id: two.s.photoOf(two.id).id, file_id });
  await two.f.cron();
  const row = two.f.sql.prepare('SELECT * FROM ieum_post ORDER BY id LIMIT 1').get();
  assert.deepEqual([row.status, row.approved_by, new Set(posted(two.s)).size, two.f.sql.prepare('SELECT count(*) AS n FROM ieum_post_image WHERE post_id=?').get(row.id).n], ['done', 'ieum', 1, 1], '한 시간 안이면 바로 올린다');
  // 쓰레드에만 올리면 사진이 없어도 그대로 간다
  const threads = await checked(t);
  await at(threads.s, 23 * 60 + 1);
  assert.equal(threads.s.row().status, 'scheduled');
});

test('사진 확인 · 그리지 않은 비서가 사진을 열어 본 뒤에만 남기고, 확인된 사진만 저절로 올라간다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  const file = await s.photo('dots', id);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await f.cron();
  assert.deepEqual(s.asked(), [['duet', file]], '이미 글을 낸 듀엣도 사진을 보러 불린다');
  const look = (more) => ({ op: 'look', id, file_id: file, result: 'ok', text: '창가의 소금빵, 글자 없음', ...more });
  assert.match(await s.no('dots', 'ieum_post', look()), /직접 만든 사진/);
  assert.match(await s.no('duet', 'ieum_post', look()), /먼저 열어/);
  await s.as('duet', 'ieum_post', { op: 'image', id, file_id: file });
  await s.no('duet', 'ieum_post', look({ text: ' ' }), 400);
  // 쉬는 동안에도 본 결과는 받는다
  await f.pause();
  assert.deepEqual((await s.as('duet', 'ieum_post', look())).left, 0);
  await f.resume();
  await f.cron();
  assert.deepEqual(s.asked(), []);
  await at(s, 23 * 60 + 1);
  assert.deepEqual([s.row().status, s.row().approved_by], ['scheduled', 'ieum']);
});

test('사진 확인 · 고칠 것이면 다시 그리게 하고, 새 사진을 또 본다. 확인하지 못한 사진은 내 승인으로 간다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  const first = await s.photo('dots', id);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  const see = async (file_id, result) => { await s.as('duet', 'ieum_post', { op: 'image', id, file_id }); return s.as('duet', 'ieum_post', { op: 'look', id, file_id, result, text: result === 'fix' ? '손가락이 여섯 개' : '좋음' }); };
  await see(first, 'fix');
  assert.equal(s.photoOf(id).status, 'revision');
  await f.cron();
  assert.deepEqual(s.asked(), [['dots', s.photoOf(id).id]], '그린 비서를 다시 부른다');
  f.go(1);
  const second = await s.photo('dots', id);
  await f.cron();
  assert.deepEqual(s.asked(), [['duet', second]]);
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'review');
  assert.match(s.row().note, /사진을 확인한 비서가 없습니다/);
  await see(second, 'ok');
  await f.cron();
  assert.equal(s.row().status, 'scheduled', '확인이 오면 다시 판단한다');
  assert.deepEqual(f.sql.prepare('SELECT file_id FROM ieum_post_image').all().map((x) => x.file_id), [second]);
});

test('사진 확인 · 볼 비서가 안 오면 한 번 더 부르고 다음 비서에게 사진을 넘긴다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  const file = await s.photo('dots', id);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await f.cron();
  await s.wait(245);
  assert.deepEqual([f.log('look_call').length, f.log('look').map((x) => [x.role, x.target]), s.asked()], [1, [['duet', 'muse']], [['muse', file]]]);
  await s.as('muse', 'ieum_post', { op: 'image', id, file_id: file });
  await s.as('muse', 'ieum_post', { op: 'look', id, file_id: file, result: 'ok', text: '좋음' });
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'scheduled');
});

test('늦은 글 · 새벽 2시에 끝나면, 매일 09시 설정이면 내가 정하고 반복이 없으면 09시에 올린다', async (t) => {
  for (const [repeat, status] of [[every, 'review'], [null, 'scheduled']]) {
    const { s, id, f } = await checked(t, { answer: null, repeat });
    f.sql.prepare("UPDATE ieum_content SET body=json_set(body,'$.publish_at',?)").run(NIGHT + 11 * 3600); // 전날 20시 글
    if (repeat) f.sql.prepare('UPDATE ieum_content_rule SET next_at=?').run(NIGHT + 86400);
    await at(s, 11 * 60);
    f.at(17 * 60); // 새벽 2시
    await s.submit('dots', id, pass);
    await f.cron();
    assert.equal(s.row().status, status);
    if (status === 'scheduled') assert.equal(s.row().publish_at, NIGHT + 86400);
    else assert.match(s.row().note, /시각이 겹치거나 가깝습니다/);
  }
});

test('늦은 글 · 쉬었다가 하루 뒤에 열어도 어제 글과 오늘 글이 잇달아 올라가지 않는다', async (t) => {
  const { s, f } = await checked(t, { repeat: every });
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'scheduled');
  await at(s, 47 * 60 + 50); // 다음 날 08:50에 처음 다시 돈다
  await f.cron();
  assert.deepEqual([posted(s), s.row().status], [[], 'review']);
  assert.match(s.row().note, /정한 시각에 올리지 못해/);
});

test('결정 · 쉬는 동안에는 예약하지 않고 사진 확인은 받는다. 끄면 이음의 예약도 내 승인으로 돌아온다', async (t) => {
  const { s, f } = await checked(t);
  await f.pause();
  await at(s, 23 * 60 + 1);
  assert.equal(s.row().status, 'uploaded');
  await f.resume();
  await at(s, 23 * 60 + 6);
  assert.equal(s.row().status, 'scheduled');
  await s.content({ action: 'rule', ...about, channels: ['threads'], mode: 'review' });
  assert.equal(s.row().status, 'review');
  await at(s, 24 * 60 + 1);
  assert.deepEqual([posted(s), f.sql.prepare("SELECT count(*) AS n FROM ieum_post WHERE status='scheduled'").get().n], [[], 0]);
});

test('결정 · 게시 시각이 없는 글은 검수가 끝나고 3시간 뒤 내 승인으로 온다', async (t) => {
  const s = await stage(t), id = await s.make(), { f } = s;
  await s.submit('duet', id, '기획');
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.wait(175);
  assert.equal(s.row().status, 'uploaded');
  await s.wait(10);
  assert.equal(s.row().status, 'review');
  assert.match(s.row().note, /게시할 시각이 없습니다/);
});

test('매일 · 피클이 한 번도 안 와도 5일 동안 09시 글이 하루도 빠지지 않고 하나씩 올라간다', async (t) => {
  const s = await stage(t, { start: NIGHT - 3600 }), { f } = s;
  await s.content({ action: 'rule', ...about, channels: ['threads'], mode: 'auto', repeat: every });
  const seen = [];
  for (let m = 30; m < 6 * 24 * 60 + 90; m += 30) {
    await at(s, m);
    for (const j of f.sql.prepare("SELECT id,flow FROM ieum_job WHERE final IS NULL AND closed_at IS NULL AND flow IS NOT NULL").all()) {
      const { active, team } = JSON.parse(j.flow);
      if (active === 'pickle' || !active) continue;
      if (active === team.write) await s.write(active, j.id, '글 ' + j.id);
      else await s.submit(active, j.id, active === team.check ? pass : '기획');
    }
    if (s.meta.posts.length > seen.length) seen.push(m);
  }
  assert.deepEqual(seen.length, s.meta.posts.length);
  assert.deepEqual(seen.slice(0, 5).map((m) => (m - 60) % 1440), [0, 0, 0, 0, 0], '모두 09시에');
  assert.deepEqual([seen.length >= 5, new Set(posted(s)).size === seen.length], [true, true]);
});

test('알림 · 이대로면 못 올라갈 글은 전날 저녁 8시에 한 번만 알린다', async (t) => {
  const { s, f } = await checked(t, { more: { channels: ['instagram'], roles: ['duet', 'dots'] } });
  await f.phone(['duet']);
  await off(f, 'dots');
  await at(s, 10 * 60 + 55); // 19:55
  const before = f.sent.phone;
  await at(s, 11 * 60 + 5); // 20:05
  await at(s, 11 * 60 + 10);
  const { title, body } = f.note();
  assert.match(title + body, /못 올리는 글[\s\S]*09:00 게시분: 사진 1장이 필요합니다/);
  assert.equal(f.sent.phone - before, 1);
});

test('결정 · 검수가 끝까지 ‘고칠 것’이라고 한 글은 피클이 보고해도 저절로 올라가지 않는다', async (t) => {
  const bad = '고칠 것\n가격 | 고칠 것 | 4,000원이어야 함', { s, id, f } = await checked(t, { answer: bad });
  assert.equal(f.flow(id).active, 'muse', '한 번은 글 담당에게 돌아간다');
  await s.write('muse', id, '고친 글');
  await s.submit('dots', id, bad);
  assert.equal(f.flow(id).active, 'pickle');
  await s.as('pickle', 'ieum_post', { op: 'get', id });
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  assert.equal(s.row().status, 'review');
  assert.match(s.row().note, /^저절로 올리지 않았습니다. 검수에서 고칠 점이 남았습니다/);
  await at(s, 24 * 60 + 1);
  assert.deepEqual(posted(s), []);
});

// 아래 사진 시험의 old는 수준 기준이 생기기 전에 시작한 글이다. 글이 확정된 뒤에 그리는 새 순서는 content-quality.test.mjs가 본다.
// ── 사진 여러 장 ───────────────────────────────────────────────
const cuts3 = '기획: 소금빵 소개\n사진 | 1 | 오늘의 소금빵 | 나무 쟁반 위 소금빵 3개\n사진 | 2 | 없음 | 자른 단면\n사진 | 3 | 매일 아침 9시 | 가게 창가';
const cutList = (n) => '기획\n' + Array.from({ length: n }, (_, i) => `사진 | ${i + 1} | 글 ${i + 1} | 장면 ${i + 1}`).join('\n');

test('사진 여러 장 · 기획의 사진 줄을 읽고, 모양이 틀린 줄은 버리며 다섯 장까지만 쓴다', () => {
  const r = rules.contentCutsRead;
  assert.deepEqual(r(cuts3), [{ n: 1, at: 1, line: '오늘의 소금빵', shot: '나무 쟁반 위 소금빵 3개' }, { n: 2, at: 2, line: '', shot: '자른 단면' }, { n: 3, at: 3, line: '매일 아침 9시', shot: '가게 창가' }]);
  assert.deepEqual(r('| 사진 | 번호 | 들어갈 글 | 장면 |\n|---|---|---|---|\n| 사진 | 2번 | **나** | 둘 |\n- 사진 | 1 | 가 | 하나').map((c) => [c.n, c.line, c.shot]), [[1, '가', '하나'], [2, '나', '둘']], '표와 목록도 읽고 번호순으로 놓는다');
  assert.equal(r(cutList(6)).length, 5);
  assert.deepEqual(r('사진 | 2 | 가 | 하나\n사진 | 5 | 나 | 둘\n사진 | 5 | 겹침 | 셋').map((c) => [c.n, c.at, c.shot]), [[1, 2, '하나'], [2, 5, '둘']], '번호는 1부터 다시 매기고(적힌 번호는 at) 겹친 줄은 버린다');
  for (const text of ['', null, '사진은 세 장이면 좋겠습니다', '사진 | 하나 | 글 | 장면', '사진 | 1 | 글']) assert.equal(r(text), null, String(text));
  const fit = rules.contentPhotoFit;
  assert.equal(fit({ mime: 'image/jpeg', width: 1080, height: 1350 }, 400), null);
  assert.match(fit({ mime: 'image/jpeg', width: 500, height: 1000 }, 400), /세로가 너무 깁니다. 4:5로/);
  assert.match(fit({ mime: 'image/jpeg', width: 2000, height: 1000 }, 400), /가로가 너무 깁니다/);
  assert.match(fit({ mime: 'image/jpeg', width: 1080, height: 1350 }, 1_200_000), /1MB/);
  assert.match(fit(null, 400), /jpg/);
});

test('사진 여러 장 · 기획을 내는 순간 사진 칸이 그 수만큼 생기고, 그릴 비서는 한 번만 불리며, 다시 보내도 한 벌이다', async (t) => {
  const s = await stage(t, { old: true, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  assert.match((await s.get('duet', id)).brief.task, /사진 \| 번호 \| 들어갈 글 \| 장면/);
  const { version } = f.flow(id), body = { id, version, text: cuts3 };
  await Promise.all([s.as('duet', 'ieum_submit', body), s.as('duet', 'ieum_submit', body)]);
  assert.deepEqual(s.cells(id).map((d) => [d.position, d.role, d.status]), [[0, 'dots', 'requested'], [1, 'dots', 'requested'], [2, 'dots', 'requested']]);
  assert.deepEqual(JSON.parse(f.row(id).deliverables).map((d) => [d.cut, d.line, d.shot, d.look]), [[1, '오늘의 소금빵', '나무 쟁반 위 소금빵 3개', 'duet'], [2, '', '자른 단면', 'duet'], [3, '매일 아침 9시', '가게 창가', 'duet']]);
  await Promise.all([f.cron(), f.cron()]);
  assert.deepEqual([s.cells(id).length, s.asked()], [3, [['dots', s.cells(id)[0].id]]], '세 장이어도 한 번만 부른다');
  const { brief } = await s.get('dots', id);
  assert.match(brief.task, /사진 3장[\s\S]*1번[\s\S]*2번[\s\S]*3번/);
  assert.match(brief.deliverables[0].request, /나무 쟁반 위 소금빵 3개/);
  assert.equal(brief.deliverables.length, 3);
  // 여섯 줄이면 다섯 장, 못 읽는 줄이면 한 장
  for (const [text, n] of [[cutList(6), 5], ['기획\n사진 | 첫째 | 장면', 1]]) {
    const more = await s.make(24 * 60);
    await s.submit('duet', more, text);
    assert.equal(s.cells(more).length, n);
  }
});

test('사진 여러 장 · 어떤 순서로 와도 1·2·3 순서로 붙고, 모두 확인되면 저절로 올라간다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60), files = [];
  await s.submit('duet', id, cuts3);
  files[2] = await s.photo('dots', id, jpeg(), 3);
  await s.write('muse', id);
  assert.deepEqual(s.shown(), [files[2]]);
  f.go(1);
  files[0] = await s.photo('dots', id, jpeg(), 1);
  await f.cron();
  f.go(1);
  files[1] = await s.photo('dots', id, jpeg(), 2);
  // 사진이 온 뒤 글을 다시 올려도 아직 못 붙인 사진을 잃지 않는다
  await f.cron();
  assert.deepEqual(s.shown(), files);
  assert.deepEqual(s.asked(), [['duet', Math.max(...files)]], '볼 비서도 한 번에 부른다');
  const { brief } = await s.get('duet', id);
  assert.deepEqual(brief.look.files.map((x) => x.file_id), files);
  await s.submit('dots', id, pass);
  assert.equal((await s.see('duet', id, files[0])).left, 2);
  await at(s, 23 * 60 + 1);
  assert.match(s.row().note, /사진을 확인한 비서가 없습니다/);
  assert.equal((await s.overview()).posts[0].team.passed, true);
  await s.see('duet', id, files[1]);
  await s.see('duet', id, files[2]);
  await f.cron();
  assert.equal(s.row().status, 'scheduled');
  await at(s, 24 * 60 + 1);
  for (let i = 0; i < 4 && !posted(s).length; i++) await at(s, 24 * 60 + 2 + i);
  assert.deepEqual([posted(s).length, s.row().ai_label], [1, 1]);
});

test('사진 여러 장 · 2번만 다시 그리면 1번과 3번은 그대로고, 두 번까지만 다시 부탁한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60), files = [];
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) files.push(await s.photo('dots', id, jpeg(), n));
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  let two = files[1];
  for (const n of [0, 2]) await s.see('duet', id, files[n]);
  for (let i = 0; i < 2; i++) {
    f.go(1);
    await s.see('duet', id, two, 'fix', '손가락이 여섯 개');
    assert.deepEqual(s.cells(id).map((d) => d.status), ['submitted', 'revision', 'submitted']);
    await f.cron();
    assert.deepEqual(s.asked(), [['dots', s.cells(id)[0].id], ['duet', files[2]]].slice(0, s.asked().length));
    assert.equal(s.asked()[0][0], 'dots');
    assert.match((await s.get('dots', id)).brief.task, /사진 1장[\s\S]*2번/);
    f.go(1);
    two = await s.photo('dots', id, jpeg(), 2);
    await f.cron();
    assert.deepEqual(s.shown(), [files[0], two, files[2]]);
  }
  await s.see('duet', id, two, 'fix', '아직도 이상함');
  assert.equal(s.cells(id)[1].status, 'submitted', '세 번째는 내가 정한다');
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 1, '새 업무를 만들지 않는다');
});

test('사진 여러 장 · 세 장 가운데 한 장만 왔으면 그 한 장으로 올리고, 남은 칸은 더 부르지 않는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  const file = await s.photo('dots', id, jpeg(), 2);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  f.go(40);
  await f.cron();
  assert.ok(s.asked().some(([role]) => role === 'duet'), '나머지가 안 와도 온 사진부터 보게 한다');
  await s.see('duet', id, file);
  await at(s, 23 * 60 + 1);
  assert.deepEqual([s.row().status, s.shown()], ['scheduled', [file]]);
  await f.cron();
  assert.deepEqual(s.asked(), []);
});

test('사진 여러 장 · 그리던 비서가 못 하면 남은 칸을 모두 다음 비서에게 넘기고, 형식이 안 맞으면 올릴 때 바로 알린다', async (t) => {
  const s = await stage(t, { old: true, roles: ['duet', 'muse', 'gemini', 'dots'], channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit(f.flow(id).team.plan, id, cuts3);
  const first = await s.photo('dots', id, jpeg(), 1);
  for (const [bytes, why] of [[jpeg(500, 1000), /세로가 너무 깁니다. 4:5로 다시/], [jpeg(1080, 1350, 1_200_000), /1MB/]]) {
    const r = await s.sendPhoto('dots', id, bytes, 2);
    assert.equal(r.status, 400);
    assert.match((await r.json()).error, why);
  }
  const passed = await s.as('dots', 'ieum_files', { op: 'submit', id, deliverable_id: s.cells(id)[1].id, fallback_text: '못 만듭니다', reason: '그림 한도' });
  assert.match(passed.message, /제미나이에게 맡겼습니다/);
  assert.deepEqual(s.cells(id).map((d) => d.role), ['dots', 'gemini', 'gemini']);
  assert.equal(s.cells(id)[0].file_id, first);
  await f.cron();
  assert.ok(s.asked().some(([role, ref]) => role === 'gemini' && ref === s.cells(id)[1].id));
});

test('사진 여러 장 · 기획과 글을 한 비서가 맡으면 한 장, 그릴 비서가 모두 빠지면 번호와 장면을 적어 나에게 부탁한다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, roles: ['duet', 'muse'], channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60, { roles: ['duet', 'muse'] });
  await off(f, 'muse');
  // 기획과 글을 한 비서가 맡았다. 칸은 한 장으로 시작한다.
  assert.equal(s.cells(id).length, 1);
  const two = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), it = await two.make(24 * 60);
  await two.submit('duet', it, cuts3);
  await off(two.f, 'muse');
  await off(two.f, 'dots');
  await two.f.cron();
  assert.deepEqual(two.cells(it).map((d) => d.role), ['pickle', 'pickle', 'pickle']);
  const [c] = (await two.overview()).contents;
  assert.deepEqual(c.photos.map((p) => [p.cut, p.line, p.shot, p.ask]), [[1, '오늘의 소금빵', '나무 쟁반 위 소금빵 3개', true], [2, '', '자른 단면', true], [3, '매일 아침 9시', '가게 창가', true]]);
});

test('사진 여러 장 · 내 사진으로 모두 바꾸면 AI 표시가 꺼지고, 같은 배정을 다시 보내도 거절하지 않는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s;
  await s.start({ publish_at: f.now() + 86400 });
  const { plans: [plan] } = await f.api('/api/pickleplan', { action: 'list' }), body = { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['duet', 'muse', 'dots'] };
  const { id } = await s.as('pickle', 'ieum_create', body);
  await s.submit('duet', id, cuts3);
  assert.equal((await s.as('pickle', 'ieum_create', body)).id, id);
  for (const n of [1, 2]) await s.photo('dots', id, jpeg(), n);
  await s.write('muse', id);
  await at(s, 23 * 60 + 1);
  let p = s.row();
  assert.deepEqual([p.status, p.ai_label, s.shown().length], ['review', 1, 2]);
  const key = { Origin: origin }, own = await worker.fetch(new Request(origin + '/api/content/image?post=' + p.id + '&version=' + p.version, { method: 'POST', headers: { ...account(owner), ...key }, body: jpeg() }), f.env);
  assert.equal(own.status, 200);
  p = s.row();
  const mine = f.sql.prepare('SELECT id FROM ieum_post_image WHERE file_id IS NULL').get().id;
  await s.content({ action: 'save', id: p.id, version: p.version, texts: { all: post }, channels: ['instagram'], ai_label: true, images: [{ id: mine, alt: '' }] });
  assert.equal(s.row().ai_label, 0);
  // 그 뒤에 온 비서의 사진은 내 사진 사이에 끼어들지 않는다
  f.go(1);
  await s.photo(s.cells(id)[2].role, id, jpeg(), 3);
  await f.cron();
  assert.equal(s.shown().length, 1);
  // 내가 다시 켜면 그대로 둔다
  await s.content({ action: 'save', id: p.id, version: s.row().version, texts: { all: post }, channels: ['instagram'], ai_label: true });
  assert.equal(s.row().ai_label, 1);
});

test('사진 여러 장 · 승인 화면에서 한 장만 다시 부탁하면 나머지는 그대로고, 새 사진은 같은 자리에 붙는다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'], mode: 'review' }), { f } = s, id = await s.make(24 * 60), files = [];
  await s.submit('duet', id, cuts3);
  for (const n of [1, 2, 3]) files.push(await s.photo('dots', id, jpeg(), n));
  await s.see('duet', id, files[0], 'ok', '나무 쟁반 위 소금빵 3개');
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await s.submit('pickle', id, '확인했습니다.');
  await f.cron();
  let [p] = (await s.overview()).posts;
  assert.deepEqual(p.images.map((x) => [x.by, x.seen ?? null, x.again]), [['dots', '나무 쟁반 위 소금빵 3개', true], ['dots', null, true], ['dots', null, true]]);
  await s.content({ action: 'photo', id: p.id, image: p.images[1].id, feedback: '조금 더 밝게' });
  assert.deepEqual([s.cells(id).map((d) => d.status), s.cells(id)[1].note], [['submitted', 'revision', 'submitted'], '조금 더 밝게']);
  [p] = (await s.overview()).posts;
  assert.equal(p.images[1].redo, 'dots');
  await f.cron();
  assert.ok(s.asked().some(([role]) => role === 'dots'));
  assert.match((await s.get('dots', id)).brief.task, /조금 더 밝게/);
  f.go(1);
  const two = await s.photo('dots', id, jpeg(), 2);
  await f.cron();
  assert.deepEqual([s.shown(), s.row().status], [[files[0], two, files[2]], 'review']);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_job').get().n, 1);
});

test('사진 여러 장 · 부탁받은 사진을 한 장 올리면 10분은 나머지를 기다렸다가, 온 사진만으로 이어 간다', async (t) => {
  const s = await stage(t, { old: true, start: NIGHT, channels: ['instagram'] }), { f } = s, id = await s.make(24 * 60);
  await s.submit('duet', id, cuts3);
  await s.write('muse', id);
  await s.submit('dots', id, pass);
  await at(s, 23 * 60 + 1);
  assert.equal(s.body().wait, 'photo');
  for (const [n, minute] of [[3, 2], [1, 6]]) {
    f.at(23 * 60 + minute);
    const { file_id } = await ownPhoto(s, id);
    await f.api('/api/deliverables', { action: 'proxy', id, deliverable_id: s.cells(id)[n - 1].id, file_id });
    await f.cron();
    assert.equal(s.row().status, 'uploaded', '아직 기다린다');
  }
  const asks = (await s.overview()).contents[0].photos.map((p) => p.ask);
  assert.deepEqual(asks, [false, true, false]);
  await at(s, 23 * 60 + 17);
  assert.deepEqual([s.row().status, s.shown().length, s.row().ai_label], ['scheduled', 2, 0], '내가 올린 사진은 비서 확인과 AI 표시가 필요 없다');
  const cut = JSON.parse(f.row(id).deliverables).map((d) => d.cut), order = s.shown().map((x) => s.cells(id).findIndex((d) => d.file_id === x) + 1);
  assert.deepEqual([cut, order], [[1, 2, 3], [1, 3]]);
});

test('화면 · 합격이라고 적었어도 확인하지 못한 항목이 남았으면 검수를 마쳤다고 적지 않는다', async (t) => {
  const s = await stage(t, { start: NIGHT }), id = await s.make(24 * 60);
  await s.submit('duet', id, '기획: 소금빵');
  await s.write('muse', id);
  await s.submit('dots', id, pass + '\n여는 시각 | 미확인 | 원문에 없음');
  await at(s, 23 * 60 + 1);
  assert.deepEqual([s.row().status, (await s.overview()).posts[0].team], ['review', { write: 'muse', check: 'dots', passed: false }]);
});

test('첫 화면 · 그릴 비서가 없어 사진이 빈 글을 세고, 그 글을 지식 창고로 넘겨도 승인 전에는 완료로 닫지 않는다', async (t) => {
  const s = await stage(t, { roles: ['duet'], channels: ['instagram', 'threads'], mode: 'review' }), id = await s.make(24 * 60), { f } = s;
  await s.submit('duet', id, '기획');
  await s.write('duet', id, post);
  for (let i = 0; i < 26; i++) await s.wait(60);
  const home = async () => f.api('/api/state');
  assert.deepEqual([(await home()).content_waiting, (await home()).posting], [{ review: 1, problem: 0, draw: 1 }, { [id]: 'review' }]);
  await s.submit('pickle', id, '보고합니다.');
  const kept = await f.api('/api/knowledge', { action: 'keep', jobs: [id] });
  assert.deepEqual([kept.kept, kept.closed, f.row(id).closed_at], [1, [], null], '올리거나 그만둘 때 함께 닫힌다');
});

test('이어 쓰기 · 고른 결과물을 서버가 꺼내 바탕 글로 붙이고, 없는 것과 남의 것은 받지 않는다', async (t) => {
  const s = await stage(t), { f } = s;
  const { id } = await f.api('/api/jobs', { title: '지원 조사', source: '조사', roles: ['duet'], request_id: 'base-1' });
  const start = (from) => ({ action: 'start', request_id: crypto.randomUUID(), topic: '지원 조사로 글 써 줘', draft: true, from });
  await f.denied('/api/content', start({ job: id }), undefined, 404);
  await f.api('/api/result', { id, role: 'duet', text: '조사했습니다' });
  await f.api('/api/final', { id, text: '지원 대상은 상시 5명 미만 업체입니다.' });
  await s.content(start({ job: id }));
  const { source } = f.sql.prepare('SELECT source FROM ieum_plan_request ORDER BY id DESC LIMIT 1').get();
  assert.match(source, new RegExp(`\\[업무 #${id}\\] 지원 조사\\n지원 대상은 상시 5명 미만 업체입니다\\.\\n\\[쓰는 법\\]`));
  await f.api('/api/knowledge', { action: 'keep', jobs: [id] });
  const note = (await f.api('/api/knowledge', { action: 'list' })).notes[0].id;
  await s.content(start({ note }));
  for (const [bad, status] of [[{}, 400], [{ job: id, note }, 400], [{ job: '1' }, 400], [null, 400], [{ file: 1 }, 400], [{ room: 999 }, 404], [{ note: 999 }, 404]]) await f.denied('/api/content', start(bad), undefined, status);
  assert.equal(f.sql.prepare('SELECT count(*) AS n FROM ieum_content').get().n, 2, '받지 않은 요청은 아무것도 남기지 않는다');
});
