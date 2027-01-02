// 콘텐츠 발행: 피클이 나누고 → 비서들이 조사·기획하고 → 뮤즈가 올리고 → 피클 확인 → 내 승인 → 이음 서버가 게시.
// 실제 Worker와 표를 그대로 쓰고, 게시는 가짜 메타 서버(meta-fixture)로만 보낸다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { account, everyStep, fixture, moved, origin, other, overlap, owner, worker } from './project-fixture.mjs';
import { app, metaServer } from './meta-fixture.mjs';

const jpeg = (width = 1080, height = 1350, size = 400) => {
  const b = Buffer.alloc(size);
  Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0001108', 'hex').copy(b);
  b.writeUInt16BE(height, 25);
  b.writeUInt16BE(width, 27);
  return b;
};
const png = (width = 1080, height = 1080) => {
  const b = Buffer.alloc(120, 7);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
};
const about = { about: '동네 빵집. 매일 아침 구운 빵을 소개합니다.', audience: '근처 주민', tone: '다정하고 짧게', avoid: '과장', topics: '소금빵, 식빵' };
const text = '오늘 구운 소금빵을 소개합니다. #소금빵';
const checked = '합격\n표현 | 일치 | 계정 소개와 맞음\n올릴 글만 있음 | 일치 | 안내 문장 없음\n구체적인 사실 | 일치 | 오늘 구움\n비교나 판단 | 일치 | 겉과 속을 견줌\n바로 해 볼 것 | 일치 | 오늘 들르기\n사진 줄 | 일치 | 글과 같음'; // 검수 비서의 답
const shots = '사진 | 1 | 오늘의 소금빵 / 겉은 바삭 / 속은 촉촉 / 소금은 위에 / 아침에 구움 | 나무 쟁반 위의 소금빵'; // 글 담당이 글과 함께 내는 사진 줄

async function setup(t, { roles = ['duet', 'dots', 'muse', 'pickle'], channels = ['instagram', 'threads', 'facebook'], rule = {}, key = true } = {}) {
  const f = fixture(t), meta = metaServer(), block = globalThis.fetch;
  globalThis.fetch = meta.fetch;
  t.after(() => { globalThis.fetch = block; });
  if (key) f.env.IEUM_EVENTS_KEY = 'ab'.repeat(32);
  const keys = {};
  for (const role of roles) keys[role] = (await f.api('/api/key', { role })).key;
  const bearer = (role) => ({ Authorization: 'Bearer ' + keys[role] });
  const as = (role, tool) => f.client(role, '/bridge', tool, bearer(role));
  const content = (data) => f.api('/api/content', data);
  // 수준 기준이 생기기 전에 시작한 글. 사진을 글보다 먼저 부탁하는 옛 순서로 끝난다.
  const early = async (data) => { const made = await content(data); f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.std') WHERE job_id IS NULL"); return made; };
  const refuse = (data, status = 409, who) => f.denied('/api/content', data, who, status);
  const connect = async (channel) => {
    await content({ action: 'account', op: 'client', channel, ...app });
    const { url } = await content({ action: 'account', op: 'start', channel });
    const p = new URL(url).searchParams;
    const r = await worker.fetch(new Request(p.get('redirect_uri') + '?state=' + p.get('state') + '&code=good-code', { headers: account(owner) }), f.env);
    assert.equal(r.status, 303);
    // 처음 연결은 계정이 하나뿐이어도 확인을 받는다.
    assert.match(r.headers.get('location'), /social=choose/);
    const { pages: [page] } = await content({ action: 'account', op: 'pages', channel });
    await content({ action: 'account', op: 'page', channel, page: page.id });
  };
  if (key) for (const c of channels) await connect(c);
  if (rule) await content({ action: 'rule', ...about, channels, ...rule });
  const tick = () => worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
  const overview = () => content({ action: 'overview' });
  const flowOf = async (id) => (await f.api('/api/state')).jobs.find((j) => j.id === id).flow;
  // 피클이 배정 요청을 읽고 업무를 만든다.
  // old: 앞 버전에서 시작해 진행 중인 콘텐츠(v 없음, 조사 → 기획 → 뮤즈)로 바꿔 놓고 나눈다.
  const assign = async ({ old = false, ...extra } = {}) => {
    if (old) f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.v','$.std') WHERE job_id IS NULL");
    const plan = (await as('pickle', 'ieum_checkin')({})).plans?.[0] ?? (await f.api('/api/pickleplan', { action: 'list' })).plans[0];
    const made = await as('pickle', 'ieum_create')({ plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['dots', 'duet', 'muse'], ...extra });
    return { plan, id: made.id };
  };
  const step = async (role, id, body) => as(role, role === 'pickle' ? 'ieum_finalize' : 'ieum_submit')({ id, version: (await flowOf(id)).version, ...(role === 'muse' ? { handoff: shots } : {}), ...body });
  const check = (id) => step('dots', id, { text: checked }); // 글이 오면 닷츠가 검수한다
  // 업무에 사진 한 장 올리기(담당 비서의 결과물)
  const picture = async (role, bytes, name = 'card.jpg') => {
    const d = f.sql.prepare("SELECT id FROM ieum_deliverable WHERE role=? AND kind='image' ORDER BY id DESC").get(role);
    const r = await worker.fetch(new Request(origin + '/api/v1/files/upload?' + new URLSearchParams({ deliverable: d.id, name }), { method: 'POST', headers: bearer(role), body: bytes }), f.env);
    assert.equal(r.status, 200, await r.clone().text());
    return (await r.json()).file?.file_id ?? f.sql.prepare('SELECT max(file_id) AS id FROM ieum_file').get().id;
  };
  // 내 승인을 기다리는 데까지 한 번에
  const toReview = async ({ upload = {}, photo = jpeg(), old = false, answer = checked } = {}) => {
    const early = !JSON.parse(f.sql.prepare('SELECT body FROM ieum_content ORDER BY id DESC').get().body).std;
    const { id } = await assign({ old });
    if (old) await step('dots', id, { text: '조사: 소금빵은 겉이 바삭합니다.', handoff: '핵심: 겉이 바삭' });
    await step('duet', id, { text: '기획: 첫 문장은 오늘, 마지막은 영업시간', handoff: '구성: 오늘 → 빵 → 영업시간' });
    const paint = async () => photo && picture('dots', photo, photo[0] === 0x89 ? 'card.png' : 'card.jpg');
    if (old || early) await paint();
    if (upload) await as('muse', 'ieum_post')({ op: 'upload', id, text, ...upload });
    await step('muse', id, { text });
    if (!old && (await step('dots', id, { text: answer })).again) await step('dots', id, { text: answer }); // 줄이 빠진 검수 답은 한 번 돌아온다
    if (!old && !early) await paint(); // 그림은 글이 확정된 뒤에 그린다(worker/content-level.js contentLock)
    await as('pickle', 'ieum_post')({ op: 'get', id });
    await step('pickle', id, { text: '사실과 표현을 확인했습니다.' });
    await tick();
    return id;
  };
  const image = (query, body, who = owner, headers = { Origin: origin }) =>
    worker.fetch(new Request(origin + '/api/content/image?' + new URLSearchParams(query), { method: body ? 'POST' : 'GET', headers: { ...headers, ...account(who) }, body }), f.env);
  // 어떤 저장 문장이 실행되기 바로 앞에 다른 일을 한 번 끼워 넣는다(동시에 겹치는 순간을 만든다).
  const between = (sql, work) => {
    const db = f.env.DB;
    f.env.DB = new Proxy(db, { get: (o, k) => k !== 'prepare' ? (typeof o[k] === 'function' ? o[k].bind(o) : o[k]) : (text) => {
      if (sql.test(text.trim())) { f.env.DB = db; work(); }
      return o.prepare(text);
    } });
  };
  return { f, between, meta: meta.state, long: meta.long, as, content, refuse, connect, tick, overview, early, assign, step, check, picture, toReview, flowOf, image, bearer };
}
const start = (changes = {}) => ({ action: 'start', request_id: crypto.randomUUID(), topic: '소금빵 새로 나온 날', ...changes });

test('콘텐츠 · 옛 방식 · 피클 배정 → 조사 → 기획 → 뮤즈 업로드 → 피클 확인 → 내 승인 → 한 번만 게시', async (t) => {
  // 앞 버전에서 시작한 콘텐츠다. 순서와 이름, 뮤즈가 마지막에 올리는 방식이 그대로여야 한다. 새 방식은 test/content-stages.test.mjs가 본다.
  const s = await setup(t);
  await s.content(start());
  let now = (await s.overview()).contents[0];
  assert.deepEqual(now.steps, [{ role: 'pickle', state: 'now', label: '배정' }]);

  // 피클에게 가는 요청에는 계정 소개와 올릴 곳 규칙, 순서가 들어 있다.
  const plan = (await s.f.api('/api/pickleplan', { action: 'list' })).plans[0];
  assert.match(plan.source, /동네 빵집[\s\S]*다정하고 짧게[\s\S]*인스타그램: 사진 1~10장/);
  assert.match(plan.directive, /주제와 사실 → 글과 그림[\s\S]*사용자가 승인한 뒤/);
  const { id } = await s.assign({ old: true });
  const order = (await s.flowOf(id)).sequence;
  assert.deepEqual(order, ['dots', 'duet', 'muse', 'pickle'], '순서를 안 적으면 조사 → 기획 → 뮤즈');

  // 뮤즈는 자기 차례가 되어야 올릴 수 있다.
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text }, true);
  for (const role of order.slice(0, 2)) await s.step(role, id, { text: role + ' 결과와 출처', handoff: role + ' 요약' });
  const file = await s.picture('dots', jpeg());
  now = (await s.overview()).contents[0];
  assert.deepEqual(now.steps.map((x) => x.label + ':' + x.state), ['배정:done', '조사·기획:done', '조사·기획:done', '글 업로드:now', '확인:next']);

  const seen = await s.as('muse', 'ieum_post')({ op: 'get', id });
  assert.deepEqual(seen.images.map((x) => [x.file_id, x.by]), [[file, 'dots']]);
  assert.match(seen.publish, /사용자가 승인한 뒤[\s\S]*직접 게시하지 마세요/);
  const shown = await s.f.api('/bridge', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_post', arguments: { op: 'image', id, file_id: file } } }, s.bearer('muse'));
  assert.ok(shown.result.content.some((x) => x.type === 'image' && x.mimeType === 'image/jpeg'), '뮤즈가 사진을 볼 수 있다');
  const up = await s.as('muse', 'ieum_post')({ op: 'upload', id, text, threads: '소금빵 나왔어요', alt: '갓 구운 소금빵' });
  assert.match(up.next, /ieum_submit/);
  assert.equal(up.post.ai_label, true, 'AI가 만든 사진에는 표시가 붙는다');
  await s.step('muse', id, { text });

  await s.tick();
  assert.equal((await s.overview()).posts.length, 0, '피클이 확인하기 전에는 승인 목록에 없다');
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'get', id })).post.texts.threads, '소금빵 나왔어요');
  await s.step('pickle', id, { text: '확인했습니다.' });
  await s.tick();
  const { posts, contents } = await s.overview();
  assert.equal(contents.length, 0);
  assert.deepEqual([posts[0].status, posts[0].images.length, posts[0].images[0].alt], ['review', 1, '갓 구운 소금빵']);
  const home = await s.f.api('/api/state');
  assert.deepEqual([home.care, home.content_waiting], [[], { review: 1, problem: 0 }], '같은 글을 업무함에서 한 번 더 확인하게 하지 않는다');
  assert.deepEqual(home.posting, { [id]: 'review' }, '승인을 기다리는 글의 업무는 게재에만 놓는다');
  await s.tick();
  assert.equal(s.meta.posts.length, 0, '내가 승인하기 전에는 아무것도 올라가지 않는다');

  s.meta.fetchImage = async (url) => {
    // 메타가 로그인 없이 그림을 가져간다.
    const r = await worker.fetch(new Request(url), s.f.env);
    assert.deepEqual([r.status, r.headers.get('content-type'), r.headers.get('x-robots-tag')], [200, 'image/jpeg', 'noindex, nofollow']);
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), jpeg());
    s.opened = url;
  };
  await s.content({ action: 'approve', id: posts[0].id, version: posts[0].version });
  for (let i = 0; i < 6; i++) await s.tick();
  assert.deepEqual(s.meta.posts.map((x) => [x.channel, x.text, x.ai]).sort(), [['facebook', text, true], ['instagram', text, true], ['threads', '소금빵 나왔어요', true]]);
  assert.ok(s.opened);
  const done = (await s.overview()).posts[0];
  assert.equal(done.status, 'done');
  assert.ok(done.targets.every((x) => x.status === 'done' && /^https:\/\//.test(x.url)));
  assert.ok((await s.f.api('/api/state')).jobs.find((j) => j.id === id).closed_at, '업무도 완료로 닫힌다');
  // 이 업무에는 결과보고 문서를 따로 맡기지 않는다.
  assert.equal(s.f.sql.prepare("SELECT count(*) AS n FROM ieum_deliverable WHERE kind<>'image'").get().n, 0);
});

test('콘텐츠 · 옛 방식 · 피클은 뮤즈를 빼거나 마지막이 아닌 자리에 둘 수 없다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const plan = (await s.f.api('/api/pickleplan', { action: 'list' })).plans[0];
  s.f.sql.exec("UPDATE ieum_content SET body=json_remove(body,'$.v')");
  const base = { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source };
  await s.as('pickle', 'ieum_create')({ ...base, roles: ['dots', 'duet'] }, true);
  await s.as('pickle', 'ieum_create')({ ...base, roles: ['dots', 'muse'], order: ['muse', 'dots'] }, true);
  const made = await s.as('pickle', 'ieum_create')({ ...base, roles: ['dots', 'duet', 'muse'], order: ['duet', 'dots', 'muse'] });
  assert.deepEqual((await s.flowOf(made.id)).sequence, ['duet', 'dots', 'muse', 'pickle']);
  // 다른 업무에는 이 도구를 쓸 수 없고, 다른 비서에게는 도구가 없다.
  const plain = await s.f.api('/api/jobs', { request_id: 'plain', title: '일반 업무', source: '내용', roles: ['muse'], workflow: 'sequential' });
  await s.as('muse', 'ieum_post')({ op: 'get', id: plain.id }, true);
  await s.as('dots', 'ieum_post')({ op: 'get', id: made.id }, true);
});

test('콘텐츠 · 시작 전에 필요한 것을 알려 주고, 같은 요청은 한 번만 만든다', async (t) => {
  const s = await setup(t, { roles: ['pickle'], channels: ['threads'], rule: null });
  assert.match(await s.refuse(start()), /계정 소개/);
  assert.match(await s.refuse({ action: 'rule', about: '', channels: ['threads'] }, 400), /계정 소개/);
  assert.match(await s.refuse({ action: 'rule', ...about, channels: [] }, 400), /올릴 곳/);
  await s.content({ action: 'rule', ...about, channels: ['threads'] });
  assert.deepEqual((await s.overview()).missing, ['muse']);
  assert.match(await s.refuse(start()), /비서를 한 명 이상 연결/);
  await s.f.api('/api/key', { role: 'duet' }); // 뮤즈가 없어도 글을 쓸 비서가 있으면 시작한다
  assert.deepEqual((await s.overview()).missing, []);
  const one = start(), first = await s.content(one);
  assert.equal((await s.content(one)).id, first.id);
  assert.equal(s.f.sql.prepare('SELECT count(*) AS n FROM ieum_plan_request').get().n, 1);
  // 그만두면 배정 요청도 거둔다.
  await s.content({ action: 'drop', id: first.id });
  assert.equal((await s.overview()).contents.length, 0);
  assert.equal((await s.f.api('/api/pickleplan', { action: 'list' })).plans.filter((p) => p.status !== 'cancelled').length, 0);
  assert.match(await s.refuse({ action: 'drop', id: first.id }, 404), /이미/);
});

test('콘텐츠 · 이 글만 내 승인을 받게 맡길 수 있다. 승인 없이 올리기는 저장한 설정으로만 켠다', async (t) => {
  const s = await setup(t, { rule: { mode: 'auto' } });
  const body = (id) => JSON.parse(s.f.sql.prepare('SELECT body FROM ieum_content WHERE id=?').get(id).body);
  assert.equal(body((await s.content(start())).id).mode, 'auto', '고르지 않으면 저장해 둔 설정대로');
  assert.equal(body((await s.content(start({ mode: 'review' }))).id).mode, 'review');
  assert.equal((await s.overview()).rule.mode, 'auto', '설정은 바뀌지 않는다');
  assert.match(await s.refuse(start({ mode: 'now' }), 400), /승인 방식/);
  // 승인 없이 올리기는 요청으로 켤 수 없다(저장한 설정이 ‘내 승인 뒤’면 그대로)
  const strict = await setup(t, { rule: { mode: 'review' } });
  assert.equal(JSON.parse(strict.f.sql.prepare('SELECT body FROM ieum_content WHERE id=?').get((await strict.content(start({ mode: 'auto' }))).id).body).mode, 'review');
  // 초안은 언제나 내 승인을 기다린다
  assert.equal(body((await s.content(start({ draft: true, mode: 'auto' }))).id).mode, 'review');
});

test('콘텐츠 · 뮤즈가 글만 제출해도 이어지고, 되돌리면 새로 제출한 글로 바뀐다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const { id } = await s.assign({ roles: ['muse'] });
  await s.step('muse', id, { text: '첫 글' });
  await s.check(id);
  await s.tick();
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'get', id })).post.texts.all, '첫 글');
  await s.step('pickle', id, { action: 'return', target: 'muse', text: '더 짧게' });
  await s.step('muse', id, { text: '고친 글' });
  await s.check(id);
  await s.tick();
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  const [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.texts.all, post.images.length, post.ai_label], ['review', '고친 글', 0, false]);
  assert.match(post.note, /뮤즈가 제출한 글/);
});

test('콘텐츠 · 긴 글을 내도 공동 자료실에 ‘답변.md’를 만들지 않는다. 올릴 글은 그대로다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const { id } = await s.assign({ roles: ['muse'] });
  const long = '포항 축제 소식을 자세히 전합니다. '.repeat(40).trim();
  assert.ok([...long].length > 600);
  await s.step('muse', id, { text: long });
  assert.deepEqual(s.f.sql.prepare("SELECT name FROM ieum_file WHERE upload_id LIKE 'answer:%'").all(), []);
  await s.check(id);
  await s.tick();
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'get', id })).post.texts.all, long);
  // 앞 버전에서 시작한 콘텐츠(조사 → 기획 → 뮤즈)의 긴 조사 결과도 남기지 않는다
  const o = await setup(t, { channels: ['threads'] });
  await o.content(start());
  const old = await o.assign({ old: true });
  await o.step('dots', old.id, { text: long, handoff: '조사 요약' });
  assert.equal(o.f.sql.prepare('SELECT dots FROM ieum_job WHERE id=?').get(old.id).dots, long);
  assert.deepEqual(o.f.sql.prepare("SELECT name FROM ieum_file WHERE upload_id LIKE 'answer:%'").all(), []);
});

test('콘텐츠 · 고칠 점을 보내면 뮤즈가 다시 올리고 피클이 다시 확인한다', async (t) => {
  const s = await setup(t);
  await s.content(start());
  const id = await s.toReview();
  const [post] = (await s.overview()).posts;
  assert.match(await s.refuse({ action: 'revise', id: post.id, version: post.version, feedback: ' ' }, 400), /고칠 점/);
  const { job_id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback: '첫 문장을 더 짧게' });
  assert.notEqual(job_id, id);
  assert.equal((await s.overview()).posts.length, 0);
  assert.equal((await s.overview()).contents[0].job_id, job_id);
  await s.refuse({ action: 'approve', id: post.id, version: post.version }, 409);
  const got = await s.as('muse', 'ieum_post')({ op: 'get', id: job_id });
  assert.equal(got.post.texts.all, text, '지금 올라온 글을 볼 수 있다');
  assert.equal(got.images.length, 1, '앞 업무의 사진도 쓸 수 있다');
  await s.as('muse', 'ieum_post')({ op: 'upload', id: job_id, text: '소금빵 나왔습니다.' });
  await s.step('muse', job_id, { text: '소금빵 나왔습니다.' });
  await s.step('pickle', job_id, { text: '확인' });
  await s.tick();
  const again = (await s.overview()).posts[0];
  assert.deepEqual([again.id, again.status, again.texts.all, again.images.length], [post.id, 'review', '소금빵 나왔습니다.', 1]);
  assert.ok(again.version > post.version);
});

test('콘텐츠 · 정한 시각에만 게시하고, 멈추거나 협업실을 쉬면 올리지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const real = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: real });
  const later = Math.floor(real / 1000) + 3 * 3600;
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: later });
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.publish_at], ['scheduled', later]);
  t.mock.timers.setTime((later - 60) * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  // 멈추면 다시 승인 대기가 된다.
  await s.content({ action: 'hold', id: post.id });
  t.mock.timers.setTime((later + 60) * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  [post] = (await s.overview()).posts;
  assert.equal(post.status, 'review');
  await s.f.api('/api/roompause', { action: 'pause', until: 'manual' });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  assert.equal(s.meta.posts.length, 0, '일시정지 중에는 올리지 않는다');
  await s.f.api('/api/roompause', { action: 'resume' });
  await s.tick();
  assert.equal(s.meta.posts.length, 1, '다시 시작하면 이어서 올린다');
  await s.refuse({ action: 'hold', id: post.id }, 409);
  await s.refuse({ action: 'remove', id: post.id }, 409);
});

test('콘텐츠 · 하루 넘게 지난 예약은 뒤늦게 올리지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  let [post] = (await s.overview()).posts;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const at = Math.floor(Date.now() / 1000) + 3600;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: at });
  t.mock.timers.setTime((at + 2 * 86400) * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets[0].status], ['failed', 'failed']);
  assert.match(post.targets[0].error, /하루 넘게/);
  await s.content({ action: 'retry', id: post.id, channel: 'threads' });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 다른 점검이 올리는 중이면 기다리고, 그 점검이 4분 넘게 답이 없을 때만 이어받는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const [post] = (await s.overview()).posts, now = Math.floor(Date.now() / 1000);
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: now + 3600 });
  const lock = (until) => s.f.sql.prepare("UPDATE ieum_post_target SET status='working',next_at=0,lock_until=? WHERE post_id=?").run(until, post.id);
  s.f.sql.prepare('UPDATE ieum_post SET publish_at=? WHERE id=?').run(now - 1, post.id);
  // 두 점검이 같은 글을 동시에 골랐을 때: 고른 뒤 다른 점검이 먼저 맡으면 물러난다.
  lock(now - 1);
  s.between(/^UPDATE ieum_post_target SET status='working'/, () => lock(now + 200));
  await s.tick();
  assert.equal(s.meta.posts.length, 0, '맡은 점검이 따로 있으면 올리지 않는다');
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  lock(now - 1);
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 멈추기·버리기와 게시가 같은 순간에 겹쳐도, 멈춘 글이 올라가지 않고 올라가는 글은 멈췄다고 하지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  let [post] = (await s.overview()).posts;
  const now = Math.floor(Date.now() / 1000), row = () => s.f.sql.prepare('SELECT status FROM ieum_post WHERE id=?').get(post.id).status;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: now + 3600 });
  // 게시 점검이 먼저 맡은 경우: 멈추기와 버리기는 거절된다.
  for (const [action, sql] of [['hold', /^UPDATE ieum_post SET status='review'/], ['remove', /^UPDATE ieum_post SET status='cancelled'/]]) {
    s.between(sql, () => s.f.sql.prepare("UPDATE ieum_post_target SET status='working',lock_until=? WHERE post_id=?").run(now + 200, post.id));
    await s.refuse({ action, id: post.id }, 409);
    assert.equal(row(), 'scheduled', action);
    s.f.sql.prepare("UPDATE ieum_post_target SET status='wait',lock_until=NULL WHERE post_id=?").run(post.id);
  }
  assert.equal((await s.f.api('/api/state')).jobs[0].closed_at ?? null, null, '거절했으면 업무도 닫지 않는다');
  // 멈추기가 먼저인 경우: 이미 고른 점검도 올리지 않는다.
  s.f.sql.prepare('UPDATE ieum_post SET publish_at=? WHERE id=?').run(now - 1, post.id);
  s.f.sql.prepare('UPDATE ieum_post_target SET next_at=0 WHERE post_id=?').run(post.id);
  s.between(/^UPDATE ieum_post_target SET status='working'/, () => s.f.sql.prepare("UPDATE ieum_post SET status='review' WHERE id=?").run(post.id));
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
});

test('콘텐츠 · 점검이 겹쳐도 한 번만 올리고, 한 곳이 실패해도 나머지는 올린다', async (t) => {
  const s = await setup(t);
  await s.content(start());
  await s.toReview();
  const [post] = (await s.overview()).posts;
  s.meta.fail.push({ on: /\/threads$/, error: { code: 100, error_user_msg: '글이 규칙에 맞지 않습니다' } });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  for (let i = 0; i < 4; i++) await Promise.all([s.tick(), s.tick(), s.tick()]);
  assert.deepEqual(s.meta.posts.map((x) => x.channel).sort(), ['facebook', 'instagram']);
  let now = (await s.overview()).posts[0];
  const bad = now.targets.find((x) => x.channel === 'threads');
  assert.deepEqual([now.status, bad.status], ['done', 'failed']);
  assert.match(bad.error, /규칙에 맞지 않습니다/);
  assert.equal((await s.f.api('/api/state')).content_waiting.problem, 1);
  await s.content({ action: 'retry', id: post.id, channel: 'threads' });
  await s.tick();
  now = (await s.overview()).posts[0];
  assert.ok(now.targets.every((x) => x.status === 'done'));
  assert.equal(s.meta.posts.length, 3);
  assert.equal((await s.f.api('/api/state')).content_waiting, null);
});

test('콘텐츠 · 못 올린 곳은 그만둘 수 있고, 남은 곳이 없으면 콘텐츠도 끝난다', async (t) => {
  const s = await setup(t);
  await s.content(start());
  const job = await s.toReview();
  let [post] = (await s.overview()).posts;
  s.meta.fail.push({ on: /\/threads$/, error: { code: 100 } });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  for (let i = 0; i < 4; i++) await s.tick();
  await s.refuse({ action: 'skip', id: post.id, channel: 'instagram' }, 409);
  await s.content({ action: 'skip', id: post.id, channel: 'threads' });
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets.map((x) => x.channel).sort()], ['done', ['facebook', 'instagram']]);
  const state = await s.f.api('/api/state');
  assert.equal(state.content_waiting, null);
  assert.ok(state.jobs.find((j) => j.id === job).closed_at);
  await s.refuse({ action: 'retry', id: post.id, channel: 'threads' }, 409);

  // 사진 준비까지 끝난 뒤 막힌 글도 버릴 수 있다.
  const one = await setup(t, { channels: ['instagram'] });
  await one.content(start());
  const only = await one.toReview();
  [post] = (await one.overview()).posts;
  one.meta.fail.push({ on: /media_publish$/, error: { code: 100 } });
  await one.content({ action: 'approve', id: post.id, version: post.version });
  for (let i = 0; i < 3; i++) await one.tick();
  [post] = (await one.overview()).posts;
  assert.deepEqual([post.status, post.targets[0].status], ['failed', 'failed']);
  await one.content({ action: 'skip', id: post.id, channel: 'instagram' });
  assert.deepEqual((await one.overview()).posts, []);
  const after = await one.f.api('/api/state');
  assert.equal(after.content_waiting, null);
  assert.ok(after.jobs.find((j) => j.id === only).closed_at);
  await one.tick();
  assert.equal(one.meta.posts.length, 0);
});

test('콘텐츠 · 답을 잃은 게시는 다시 확인하고, 모르면 나에게 묻는다', async (t) => {
  const s = await setup(t, { channels: ['facebook'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const [post] = (await s.overview()).posts;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  s.meta.fail.push({ on: /feed$/, lost: true });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  // 메타 목록에서도 찾을 수 없으면 올렸는지 묻는다.
  const kept = s.meta.posts.splice(0);
  t.mock.timers.tick(3600 * 1000);
  await s.tick();
  let now = (await s.overview()).posts[0];
  assert.equal(now.targets[0].status, 'check');
  assert.equal(s.meta.posts.length, 0, '모르는 채로 다시 올리지 않는다');
  s.meta.posts.push(...kept);
  await s.content({ action: 'resolve', id: post.id, channel: 'facebook', posted: true });
  now = (await s.overview()).posts[0];
  assert.deepEqual([now.status, now.targets[0].status], ['done', 'done']);
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 계정이 끊기면 멈추고, 다시 연결하면 이어서 올릴 수 있다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'account', op: 'off', channel: 'threads' });
  assert.match(await s.refuse({ action: 'approve', id: post.id, version: post.version }), /쓰레드 계정을 먼저 연결/);
  await s.connect('threads');
  s.meta.fail.push({ on: /\/threads$/, error: { code: 190 } });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  const view = await s.overview();
  assert.equal(view.posts[0].targets[0].status, 'failed');
  assert.match(view.accounts.find((a) => a.channel === 'threads').problem, /다시 연결/);
  await s.content({ action: 'account', op: 'paste', channel: 'threads', token: s.long('pasted') });
  await s.content({ action: 'retry', id: post.id, channel: 'threads' });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 승인 없이 올리기는 문제가 없을 때만 저절로 올린다', async (t) => {
  const s = await setup(t, { channels: ['instagram'], rule: { mode: 'auto' } });
  await s.content(start());
  await s.toReview();
  for (let i = 0; i < 3; i++) await s.tick();
  assert.equal(s.meta.posts.length, 1);
  // 인스타그램이 받지 않는 세로로 긴 사진이면 나에게 묻는다.
  await s.content(start());
  await s.toReview({ photo: jpeg(1080, 1920), old: true }); // 새 방식은 받을 때 거절한다(test/content-stages.test.mjs)
  for (let i = 0; i < 3; i++) await s.tick();
  assert.equal(s.meta.posts.length, 1);
  const [post] = (await s.overview()).posts;
  assert.equal(post.status, 'review');
  assert.equal(post.checks.instagram.convert, true);
  assert.match(post.note, /저절로 올리지 않았습니다/);
  // 화면이 jpg로 바꿔 올리면 승인할 수 있다.
  await s.refuse({ action: 'approve', id: post.id, version: post.version }, 409);
  const r = await s.image({ post: post.id, version: post.version, replace: post.images[0].id }, jpeg());
  assert.equal(r.status, 200);
  await s.content({ action: 'approve', id: post.id, version: (await r.json()).version });
  await s.tick();
  assert.equal(s.meta.posts.length, 2);
});

test('콘텐츠 · 내 사진으로 직접 쓰고 고쳐서 올린다', async (t) => {
  const s = await setup(t, { roles: [], channels: ['instagram', 'threads'], rule: null });
  let { id, version } = await s.content({ action: 'save', texts: { all: '직접 쓴 글' }, channels: ['instagram'], ai_label: false });
  assert.match(await s.refuse({ action: 'approve', id, version }), /사진이 한 장은/);
  for (const size of [[1000, 1000], [800, 1000]]) ({ version } = await (await s.image({ post: id, version }, jpeg(...size))).json());
  // 다른 사람·다른 출처·엉뚱한 파일은 막는다.
  assert.equal((await s.image({ post: id, version }, jpeg(), other)).status, 404);
  assert.equal((await s.image({ post: id, version }, jpeg(), owner, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await s.image({ post: id, version }, Buffer.from('<svg onload=alert(1)>'.repeat(9)))).status, 415);
  let [post] = (await s.overview()).posts;
  const [a, b] = post.images;
  assert.equal((await s.image({ id: a.id })).status, 200);
  assert.equal((await s.image({ id: a.id }, undefined, other)).status, 404);
  // 순서를 바꾸고 한 장을 뺀다.
  const before = s.f.objects.size;
  ({ version } = await s.content({ action: 'save', id, version, texts: { all: '고친 글' }, channels: ['instagram', 'threads'], ai_label: false, images: [{ id: b.id, alt: '빵' }, { id: a.id }] }));
  [post] = (await s.overview()).posts;
  assert.deepEqual(post.images.map((x) => x.id), [b.id, a.id]);
  ({ version } = await s.content({ action: 'save', id, version, texts: { all: '고친 글' }, channels: ['instagram', 'threads'], ai_label: false, images: [{ id: b.id, alt: '빵' }] }));
  assert.equal(s.f.objects.size, before - 1, '뺀 내 사진은 저장소에서도 지운다');
  await s.refuse({ action: 'save', id, version: version - 1, texts: { all: '늦은 저장' }, channels: ['threads'], ai_label: false }, 409);
  await s.content({ action: 'approve', id, version });
  for (let i = 0; i < 3; i++) await s.tick();
  assert.deepEqual(s.meta.posts.map((x) => [x.channel, x.text, x.ai]).sort(), [['instagram', '고친 글', false], ['threads', '고친 글', false]]);
});

test('콘텐츠 · 메타가 가져가는 사진 주소는 게시할 때만 열리고 추측할 수 없다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.content(start());
  await s.toReview();
  const open = (name) => worker.fetch(new Request(origin + '/api/v1/post-image/' + name), s.f.env);
  assert.equal((await open('check')).status, 200);
  assert.equal((await open('a'.repeat(40) + '.jpg')).status, 404);
  assert.equal(s.f.sql.prepare('SELECT count(public_key) AS n FROM ieum_post_image').get().n, 0, '승인 전에는 주소가 없다');
  const [post] = (await s.overview()).posts;
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  const { public_key: key, public_until: until } = s.f.sql.prepare('SELECT * FROM ieum_post_image').get();
  assert.ok(until <= Date.now() / 1000 + 7201);
  assert.equal((await open(key + '.jpg')).status, 200);
  s.f.sql.exec('UPDATE ieum_post_image SET public_until=1');
  assert.equal((await open(key + '.jpg')).status, 404);
});

test('콘텐츠 · 정한 요일마다 한 건씩 만들고, 쌓이면 쉰다', async (t) => {
  // 2026-12-28(월) 00:00 한국 시간
  const monday = Date.UTC(2026, 11, 27, 15) / 1000;
  t.mock.timers.enable({ apis: ['Date'], now: (monday - 86400) * 1000 });
  const s = await setup(t, { channels: ['threads'], rule: { repeat: { days: [1, 4], time: '09:00', lead: 24 } } });
  assert.equal((await s.overview()).rule.next_at, monday + 9 * 3600);
  await s.tick();
  assert.equal((await s.overview()).contents.length, 0, '아직 24시간 전이 아니다');
  t.mock.timers.setTime((monday - 86400 + 9 * 3600 + 60) * 1000);
  await Promise.all([s.tick(), s.tick()]);
  let view = await s.overview();
  assert.deepEqual([view.contents.length, view.contents[0].publish_at], [1, monday + 9 * 3600]);
  assert.equal(view.rule.next_at, monday + 3 * 86400 + 9 * 3600, '다음은 목요일');
  for (const n of [3, 7, 10]) { t.mock.timers.setTime((monday + (n - 1) * 86400 + 10 * 3600) * 1000); await s.tick(); }
  view = await s.overview();
  assert.equal(view.contents.length, 3);
  assert.match(view.rule.problem, /3건/);
  // 끄면 더 만들지 않는다.
  await s.content({ action: 'rule', ...about, channels: ['threads'] });
  assert.equal((await s.overview()).rule.next_at, null);
});

test('콘텐츠 · 글자 수와 사진 규칙을 곳마다 검사한다', async (t) => {
  const s = await setup(t);
  await s.content(start());
  const { id } = await s.assign({ roles: ['muse'] });
  const upload = (extra, rejected) => s.as('muse', 'ieum_post')({ op: 'upload', id, text, ...extra }, rejected);
  await upload({ threads: '가'.repeat(501) }, true);
  await upload({ threads: '😀'.repeat(126) }, true); // 이모지 하나는 4자로 센다
  await upload({ instagram: Array.from({ length: 31 }, (_, i) => '#태그' + i).join(' ') }, true);
  await upload({ file_ids: [999] }, true);
  await upload({ text: '' }, true);
  const ok = await upload({ threads: '😀'.repeat(125) });
  assert.deepEqual(ok.post.checks.instagram.problems, ['사진이 한 장은 있어야 합니다.']);
  assert.deepEqual(ok.post.checks.threads, { problems: [], convert: false });
});

test('콘텐츠 · 다른 사람과 비서는 내 발행안과 계정을 보거나 바꿀 수 없다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const [post] = (await s.overview()).posts;
  await s.refuse({ action: 'approve', id: post.id, version: post.version }, 404, account(other));
  const theirs = await s.f.api('/api/content', { action: 'overview' }, account(other));
  assert.deepEqual([theirs.posts.length, theirs.contents.length, theirs.rule, theirs.accounts.some((a) => a.connected)], [0, 0, null, false]);
  const muse = await s.f.browser('muse');
  await s.f.denied('/role-api/content', { action: 'overview' }, muse);
  assert.doesNotMatch(JSON.stringify(await s.overview()), /x{40}|abcdef0123456789/);
});

test('콘텐츠 · 새 표가 없는 협업실에서도 업무는 그대로 돌아간다', async (t) => {
  const f = fixture(t);
  for (const name of ['ieum_social', 'ieum_content_rule', 'ieum_content', 'ieum_post', 'ieum_post_image', 'ieum_post_target']) f.sql.exec('DROP TABLE ' + name);
  await f.api('/api/jobs', { request_id: 'plain', title: '일반 업무', source: '내용', roles: ['muse'] });
  await f.api('/api/pickleplan', { action: 'create', request_id: 'p', title: '배정', source: '내용', roles: ['muse', 'duet'], consent: true });
  assert.equal((await f.api('/api/state')).jobs.length, 1);
  await worker.scheduled({ cron: '*/5 * * * *' }, f.env, null);
});

test('콘텐츠 · 승인할 글·올린 글·못 올린 글은 낮에 한 번씩만 휴대폰으로 알린다', async (t) => {
  // 한국 시간 2026-12-29 오전 8시
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 23) });
  const s = await setup(t, { channels: ['threads'] });
  s.f.sql.prepare("INSERT INTO ieum_push_sub(owner,endpoint_hash,endpoint,roles,label,created,fails) VALUES(?,'h','https://fcm.googleapis.com/x','[\"pickle\"]','',1,0)").run(owner);
  await s.f.api('/api/push', { action: 'key' });
  const sent = [], real = globalThis.fetch;
  // 피클에게 가는 배정 알림은 빼고, 콘텐츠 알림만 모은다.
  const note = () => { const n = s.f.sql.prepare('SELECT title,body FROM ieum_push_note').get(); if (/글/.test(n?.title)) sent.push(n); };
  globalThis.fetch = async (url, opts) => (String(url).startsWith('https://fcm.') ? (note(), new Response(null, { status: 201 })) : real(url, opts));
  await s.content(start());
  await s.toReview({ photo: null });
  assert.equal(sent.length, 0, '아침 9시 전에는 보내지 않는다');
  t.mock.timers.tick(2 * 3600 * 1000);
  await s.tick();
  await s.tick();
  assert.deepEqual(sent.map((x) => x.title), ['이음 · 승인할 글이 있습니다']);
  assert.match(sent[0].body, /콘텐츠 · 소금빵[\s\S]*콘텐츠에서 확인하세요/);
  let [post] = (await s.overview()).posts;
  s.meta.fail.push({ on: /\/threads$/, error: { code: 100 } });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  await s.tick();
  assert.deepEqual(sent.map((x) => x.title).slice(1), ['이음 · 올리지 못한 글이 있습니다']);
  assert.match(sent[1].body, /쓰레드/);
  // 고쳐서 다시 승인한 글이 또 거절되면 다시 알린다.
  t.mock.timers.tick(60 * 1000);
  await s.content({ action: 'hold', id: post.id });
  [post] = (await s.overview()).posts;
  s.meta.fail.push({ on: /\/threads$/, error: { code: 100 } });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  await s.tick();
  assert.deepEqual(sent.map((x) => x.title).slice(2), ['이음 · 올리지 못한 글이 있습니다']);
  await s.content({ action: 'retry', id: post.id, channel: 'threads' });
  await s.tick();
  await s.tick();
  assert.deepEqual(sent.map((x) => x.title).slice(3), ['이음 · 글을 올렸습니다']);
});

test('콘텐츠 · 메타 연결이 끊기면 낮에 한 번만 휴대폰으로 알리고, 다시 연결했다가 또 끊기면 다시 알린다', async (t) => {
  // 한국 시간 2026-12-29 오전 8시
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 23) });
  const s = await setup(t, { channels: ['threads'], rule: null });
  await s.f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/abcdefghijkl', roles: ['muse'] });
  const sent = [], real = globalThis.fetch;
  let answer = 201;
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://fcm.')) return real(url, opts);
    sent.push(s.f.sql.prepare('SELECT title,body FROM ieum_push_note').get());
    return new Response(null, { status: answer });
  };
  // 60일 동안 열쇠를 한 번도 늘리지 못해 만료된다.
  const broken = () => s.f.sql.prepare("UPDATE ieum_social SET refreshed_at=1,expires_at=2 WHERE channel='threads'").run();
  broken();
  s.meta.fail.push({ on: /refresh_access_token$/, status: 500, body: 'x' });
  await s.tick();
  assert.match((await s.overview()).accounts.find((a) => a.channel === 'threads').problem, /다시 연결/);
  assert.equal(sent.length, 0, '아침 9시 전에는 보내지 않는다');
  t.mock.timers.tick(3600 * 1000);
  answer = 503;
  await s.tick();
  answer = 201;
  t.mock.timers.tick(300 * 1000);
  await s.tick();
  assert.equal(sent.length, 2, '닿지 못한 알림은 다음 점검에서 다시 보낸다');
  assert.equal(sent[1].title, '이음 · 게시 계정 연결이 끊겼습니다');
  assert.match(sent[1].body, /^쓰레드\. 콘텐츠에서 확인하세요/);
  for (let i = 0; i < 4; i++) { t.mock.timers.tick(3600 * 1000); await s.tick(); }
  assert.equal(sent.length, 2, '같은 끊김은 한 번만');
  await s.content({ action: 'account', op: 'paste', channel: 'threads', token: s.long('pasted') });
  await s.tick();
  assert.equal(sent.length, 2);
  broken();
  s.meta.fail.push({ on: /refresh_access_token$/, error: { code: 190 } });
  await s.tick();
  await s.tick();
  assert.equal(sent.length, 3);
  // 그대로 두면 한 달이 넘어도, 그사이 다른 알림이 가도 같은 끊김은 다시 알리지 않는다.
  s.f.sql.prepare("UPDATE ieum_social SET refreshed_at=9e9 WHERE channel='threads'").run();
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(10 * 86400 * 1000);
    const { id } = await s.f.api('/api/jobs', { request_id: crypto.randomUUID(), title: '새 업무 ' + i, source: '원문', roles: ['muse'] });
    await s.f.api('/api/dispatch', { id, confirm: true });
    await s.tick();
    await s.tick();
    // 닫지 않으면 열흘 뒤에 늦은 일로 다시 부르는 알림(worker/manager.js)이 섞인다.
    await s.f.api('/api/review', { id, action: 'close' });
  }
  assert.equal(sent.filter((x) => /새 요청/.test(x.title)).length, 5, '새 업무는 알린다');
  assert.equal(sent.filter((x) => /연결이 끊겼습니다/.test(x.title)).length, 3);
});

test('콘텐츠 · 여러 알림을 한 번에 보내도 끊긴 계정만 끊겼다고 말한다', async (t) => {
  // 한국 시간 오전 8시에 하나는 올라가고 하나는 끊긴다. 9시에 함께 알린다.
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2026, 11, 28, 23) });
  const s = await setup(t, { channels: ['threads', 'facebook'], rule: null });
  await s.f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/abcdefghijkl', roles: ['grok'] });
  const sent = [], real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://fcm.')) return real(url, opts);
    sent.push(s.f.sql.prepare('SELECT title,body FROM ieum_push_note').get());
    return new Response(null, { status: 201 });
  };
  const made = await s.content({ action: 'save', texts: { all: text }, channels: ['facebook'], ai_label: false });
  await s.content({ action: 'approve', id: made.id, version: made.version });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
  s.f.sql.prepare("UPDATE ieum_social SET problem='끊김' WHERE channel='threads'").run();
  t.mock.timers.tick(3600 * 1000);
  await s.tick();
  assert.deepEqual({ ...sent[0] }, { title: '이음 · 게시 계정 연결이 끊겼습니다', body: '쓰레드 외 1건. 콘텐츠에서 확인하세요.' });
});

test('콘텐츠 · 뮤즈가 글만 제출하면 승인 없이 올리기여도 내가 확인한다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await s.content(start());
  await s.toReview({ photo: null, upload: null, answer: '합격\n표현 | 일치 | 소개와 맞음' });
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  assert.equal((await s.overview()).posts[0].status, 'review');
  // 검수가 ‘올릴 글만 있음’까지 확인했으면 저절로 올라간다.
  const clean = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await clean.content(start());
  await clean.toReview({ photo: null, upload: null });
  await clean.tick();
  assert.equal(clean.meta.posts.length, 1);
});

test('콘텐츠 · 하루 한도에 걸리면 한 시간 뒤 다시 하고, 열쇠는 매주 늘리고, 반응은 하루 뒤 읽는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const [post] = (await s.overview()).posts;
  s.meta.fail.push({ on: /\/threads$/, error: { code: 9, error_subcode: 2207042 } });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  assert.match((await s.overview()).posts[0].targets[0].error, /하루에 올릴 수 있는 수/);
  t.mock.timers.tick(3601 * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
  const calls = (on) => s.meta.requests.filter((r) => on.test(r.path)).length;
  await s.tick();
  assert.deepEqual([calls(/insights/), calls(/refresh/)], [0, 0]);
  t.mock.timers.tick(25 * 3600 * 1000);
  for (let i = 0; i < 3; i++) await s.tick();
  assert.equal(calls(/insights/), 1);
  assert.deepEqual((await s.overview()).posts[0].targets[0].reaction, { views: 120, likes: 7, comments: 1 });
  t.mock.timers.tick(7 * 86400 * 1000);
  for (let i = 0; i < 4; i++) await s.tick();
  assert.deepEqual([calls(/insights/), calls(/refresh/)], [2, 1]);
  // 다음 콘텐츠를 만들 때 비서들이 지난 반응을 참고한다.
  await s.content(start());
  assert.match((await s.f.api('/api/pickleplan', { action: 'list' })).plans[0].source, /\[최근 올린 글과 반응\][\s\S]*쓰레드 “오늘 구운[\s\S]*조회 120 · 좋아요 7 · 댓글 1/);
});

test('콘텐츠 · 사용자가 준 실제 사진만 쓰면 AI 표시를 뺄 수 있고, 비서가 만든 사진이 섞이면 뺄 수 없다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.early(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'] });
  const mine = Buffer.from(jpeg());
  const files = (data) => s.f.api('/api/files', data);
  const { upload_id } = await files({ op: 'begin', id, name: 'mine.jpg', size: mine.length, roles: ['muse'], kind: 'source' });
  await files({ op: 'chunk', upload_id, index: 0, data: mine.toString('base64') });
  await files({ op: 'finish', upload_id });
  const own = s.f.sql.prepare("SELECT file_id FROM ieum_file WHERE kind='source'").get();
  assert.ok(own, '내 사진이 업무에 있다');
  const made = await s.picture('dots', jpeg());
  const post = s.as('muse', 'ieum_post');
  assert.equal((await post({ op: 'upload', id, text, file_ids: [own.file_id], real_photo: true })).post.ai_label, false);
  assert.equal((await post({ op: 'upload', id, text, file_ids: [own.file_id] })).post.ai_label, true);
  assert.equal((await post({ op: 'upload', id, text, file_ids: [own.file_id, made], real_photo: true })).post.ai_label, true);
  // 업무 파일은 발행안에서 빼도 지우지 않는다.
  const objects = s.f.objects.size;
  await post({ op: 'upload', id, text, file_ids: [made] });
  assert.equal(s.f.objects.size, objects);
});

test('콘텐츠 · 계정 연결과 승인 없이 올리기는 본인 확인(패스키)을 거친다', () => {
  const when = compileFunction(/const ownerStepUpWhen = [\s\S]*?;\n/.exec(readFileSync('worker/security.js', 'utf8'))[0] + 'return ownerStepUpWhen;')();
  const need = (data) => !!when('content', data);
  for (const op of ['paste', 'client', 'start']) assert.ok(need({ action: 'account', op }), op);
  assert.ok(need({ action: 'rule', mode: 'auto' }));
  for (const op of ['off', 'pages', 'page', 'app', 'check']) assert.equal(need({ action: 'account', op }), false, op);
  assert.deepEqual([{ action: 'overview' }, { action: 'account', op: 'off' }, { action: 'rule', mode: 'review' }, { action: 'approve' }].map(need), [false, false, false, false]);
});

test('콘텐츠 · 승인 없이 올리기를 끄면 만드는 중이던 글과 예약된 글도 내 승인을 기다린다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  const later = Math.floor(Date.now() / 1000) + 3 * 3600, off = () => s.content({ action: 'rule', ...about, channels: ['threads'], mode: 'review' });
  // 피클이 이미 예약한 글
  await s.content(start({ publish_at: later }));
  await s.toReview({ photo: null });
  let [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.approved_by], ['scheduled', 'pickle']);
  // 아직 만드는 글
  await s.content(start({ topic: '식빵' }));
  const { id } = await s.assign({ roles: ['dots', 'muse'] });
  await off();
  const old = post;
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.id, post.status, post.targets.length], [old.id, 'review', 0]);
  assert.match(post.note, /승인 없이 올리기를 꺼서/);
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  await s.check(id);
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  assert.deepEqual((await s.overview()).posts.map((p) => p.status), ['review', 'review']);
  // 내가 직접 승인해 둔 예약은 그대로 둔다.
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: later });
  await off();
  assert.equal((await s.overview()).posts.find((p) => p.id === post.id).status, 'scheduled');
});

test('콘텐츠 · 멈추거나 고쳐 달라고 한 글은 다시 만들어도 저절로 올라가지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await s.content(start({ publish_at: Math.floor(Date.now() / 1000) + 3 * 3600 }));
  await s.toReview({ photo: null });
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'hold', id: post.id });
  [post] = (await s.overview()).posts;
  const { job_id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback: '짧게' });
  await s.as('muse', 'ieum_post')({ op: 'upload', id: job_id, text: '짧은 글' });
  await s.step('muse', job_id, { text: '짧은 글' });
  await s.step('pickle', job_id, { text: '확인' });
  await s.tick();
  assert.equal((await s.overview()).posts[0].status, 'review');
});

test('콘텐츠 · 업무함에서 수정을 요청하면 예약을 풀고, 이미 올린 글이면 콘텐츠와 따로 이어진다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const id = await s.toReview({ photo: null }), fix = (job) => s.f.api('/api/review', { id: job, action: 'followup', feedback: '가격이 틀렸습니다', roles: ['muse'], workflow: 'sequential' });
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: Math.floor(Date.now() / 1000) + 3600 });
  const next = (await fix(id)).followup_id;
  assert.equal((await s.overview()).posts.length, 0, '고치기 전 글은 예약에서 빠진다');
  assert.equal(s.f.sql.prepare('SELECT count(*) AS n FROM ieum_post_target').get().n, 0);
  await s.as('muse', 'ieum_post')({ op: 'upload', id: next, text: '고친 가격' });
  await s.step('muse', next, { text: '고친 가격' });
  await s.step('pickle', next, { text: '확인' });
  await s.tick();
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.texts.all], ['review', '고친 가격']);
  // 올리는 중이거나 올린 글은 되돌리지 않는다.
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: Math.floor(Date.now() / 1000) + 3600 });
  s.f.sql.prepare("UPDATE ieum_post_target SET status='working',lock_until=?").run(Math.floor(Date.now() / 1000) + 200);
  const plain = (await fix(next)).followup_id;
  assert.equal(s.f.sql.prepare('SELECT status FROM ieum_post').get().status, 'scheduled');
  await assert.rejects(s.as('muse', 'ieum_post')({ op: 'get', id: plain }), /콘텐츠 업무가 아닙니다/);
});

test('콘텐츠 · 승인 없이 올리기라도 피클이 보지 못한 사진이 붙으면, 다른 비서의 확인을 기다렸다가 없으면 내가 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await setup(t, { channels: ['instagram'], rule: { mode: 'auto' } });
  await s.content(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'] });
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  await s.check(id);
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'get', id })).post.images.length, 0);
  await s.picture('dots', jpeg());
  await s.step('pickle', id, { text: '사진은 아직 없습니다.' });
  await s.tick();
  await s.tick();
  assert.deepEqual([s.meta.posts.length, (await s.overview()).posts.length], [0, 0]);
  t.mock.timers.tick(10900 * 1000);
  await s.tick();
  const [post] = (await s.overview()).posts;
  assert.deepEqual([s.meta.posts.length, post.status, post.images.length], [0, 'review', 1]);
  assert.match(post.note, /사진을 확인한 비서가 없습니다/);
});

test('콘텐츠 · 뮤즈에게 공유하지 않은 내 사진은 보이지도 올라가지도 않는다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.content(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'] });
  const mine = Buffer.from(jpeg()), files = (data) => s.f.api('/api/files', data);
  const { upload_id } = await files({ op: 'begin', id, name: '영수증.jpg', size: mine.length, roles: ['dots'], kind: 'source' });
  await files({ op: 'chunk', upload_id, index: 0, data: mine.toString('base64') });
  await files({ op: 'finish', upload_id });
  const own = s.f.sql.prepare("SELECT file_id FROM ieum_file WHERE kind='source'").get().file_id;
  const muse = s.as('muse', 'ieum_post');
  assert.deepEqual((await muse({ op: 'get', id })).images, []);
  await assert.rejects(muse({ op: 'image', id, file_id: own }), /사진 번호/);
  await assert.rejects(muse({ op: 'upload', id, text, file_ids: [own] }), /사진 번호/);
  await files({ op: 'share', file_id: own, roles: ['muse'] });
  assert.equal((await muse({ op: 'get', id })).images.length, 1);
});

test('콘텐츠 · 승인 여부는 저장한 설정만 따르고, 계정을 연결하거나 바꾸면 보안 기록에 남는다', async (t) => {
  const s = await setup(t, { channels: ['threads', 'facebook'] });
  await s.content(start({ mode: 'auto' }));
  assert.equal(JSON.parse(s.f.sql.prepare('SELECT body FROM ieum_content').get().body).mode, 'review');
  const logs = () => s.f.sql.prepare("SELECT event,detail FROM ieum_security_log WHERE event LIKE 'social%'").all();
  assert.deepEqual(logs().map((x) => [x.event, JSON.parse(x.detail).channel]), [['social_on', 'threads'], ['social_on', 'facebook']]);
  // 확인 전에는 아직 올릴 수 없으니 적지 않고, 계정을 확인하면 적는다. 보기만 하는 일은 적지 않는다.
  const use = (data) => s.content({ action: 'account', channel: 'threads', ...data });
  await use({ op: 'check' });
  await use({ op: 'app' });
  await use({ op: 'off' });
  await use({ op: 'paste', token: s.long('pasted') });
  const { pages: [page] } = await use({ op: 'pages' });
  assert.deepEqual(logs().slice(2).map((x) => x.event), ['social_off']);
  await use({ op: 'page', page: page.id });
  await use({ op: 'paste', token: s.long('pasted') });
  assert.deepEqual(logs().slice(2).map((x) => x.event), ['social_off', 'social_on', 'social_on'], '같은 계정은 묻지 않고 바로 적는다');
});

const latest = (s) => s.f.sql.prepare('SELECT max(file_id) AS id FROM ieum_file').get().id;
const redo = async (s) => {
  const d = s.f.sql.prepare("SELECT id FROM ieum_deliverable WHERE kind='image' ORDER BY id DESC").get().id;
  await s.f.api('/api/deliverables', { action: 'revise', deliverable_id: d, reason: '가격이 틀렸습니다' });
};
test('콘텐츠 · 고쳐 달라고 한 사진은 새 사진이 대신하고, 옛 사진은 올라가지 않는다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.early(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'] });
  const muse = s.as('muse', 'ieum_post'), files = (r) => r.post.images.map((x) => x.file_id);
  await s.picture('dots', jpeg());
  const first = latest(s);
  assert.deepEqual(files(await muse({ op: 'upload', id, text })), [first]);
  await redo(s);
  assert.deepEqual((await muse({ op: 'get', id })).images, [], '거절한 사진은 고를 수 없다');
  await s.picture('dots', jpeg(1080, 1080));
  const second = latest(s);
  // 뮤즈가 다시 올리지 않아도 새 사진으로 바뀌고, 다시 올려도 옛 사진이 돌아오지 않는다.
  await s.tick();
  assert.deepEqual(files(await muse({ op: 'get', id })), [second]);
  assert.deepEqual(files(await muse({ op: 'upload', id, text })), [second]);
  await s.step('muse', id, { text });
  await s.check(id);
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  // 승인을 기다리는 동안 다시 만들어도 같다. 화면이 비율을 맞춰 둔 옛 사진은 보관소에서도 지운다.
  let [post] = (await s.overview()).posts;
  const stored = () => [...s.f.objects.keys()].filter((k) => k.startsWith('content/')).length;
  assert.equal((await s.image({ post: post.id, version: post.version, replace: post.images[0].id }, jpeg(1080, 1100))).status, 200);
  assert.equal(stored(), 1);
  await redo(s);
  await s.picture('dots', jpeg(1080, 1200));
  await s.tick();
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.images.length, post.images[0].height, stored()], ['review', 1, 1200, 0]);
});

test('콘텐츠 · 최종 보고 뒤에 온 사진도 승인 전이면 붙고, 내가 뺀 사진은 되살아나지 않는다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.content(start());
  await s.toReview({ photo: null });
  let [post] = (await s.overview()).posts;
  assert.equal(post.images.length, 0);
  await s.picture('dots', jpeg());
  await s.tick();
  [post] = (await s.overview()).posts;
  assert.equal(post.images.length, 1);
  assert.match(post.note, /사진이 도착/);
  s.f.sql.exec('UPDATE ieum_deliverable SET updated_at=updated_at-10; UPDATE ieum_file SET created_at=created_at-10');
  await s.content({ action: 'save', id: post.id, version: post.version, texts: post.texts, channels: post.channels, ai_label: true, images: [] });
  await s.tick();
  assert.equal((await s.overview()).posts[0].images.length, 0);
});

test('콘텐츠 · 승인 없이 올리기는 피클이 마지막 글을 실제로 본 뒤에만 하고, 전용 화면에도 올라온 글이 보인다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  const make = async (topic, look) => {
    await s.content(start({ topic }));
    const { id } = await s.assign({ roles: ['dots', 'muse'] });
    await s.as('muse', 'ieum_post')({ op: 'upload', id, text, threads: topic + ' 9,900원', note: '가격 확인 필요' });
    await s.step('muse', id, { text });
    // 뮤즈가 남긴 말까지 검수가 풀어 준 글이다. 남은 것은 피클이 글을 보았는지뿐이다.
    await s.step('dots', id, { text: checked + '\n남긴 말 | 일치 | 원문에서 가격을 확인함' });
    await look(id);
    await s.step('pickle', id, { text: '확인' });
    await s.tick();
    await s.tick();
  };
  const pickle = await s.f.browser('pickle'), board = () => s.f.api('/role-api/state', undefined, pickle);
  await make('안 봄', async (id) => {
    // 목록만 부르거나 화면을 켜 두기만 한 것은 글을 본 것이 아니다.
    await s.as('pickle', 'ieum_list')({});
    assert.deepEqual((await board()).content_posts[id], { version: 1, mode: 'auto' });
  });
  assert.equal(s.meta.posts.length, 0);
  assert.match((await s.overview()).posts[0].note, /피클이 마지막 글과 사진을 보지 않고/);
  await make('화면', async (id) => {
    const r = await s.f.api('/role-api/rpc', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ieum_post', arguments: { op: 'get', id } } }, pickle);
    const shown = JSON.parse(r.result.content[0].text).post;
    assert.equal(shown.version, (await board()).content_posts[id].version);
    assert.deepEqual([shown.texts.threads, shown.note], ['화면 9,900원', '가격 확인 필요']);
  });
  assert.deepEqual(s.meta.posts.map((p) => p.channel), ['threads']);
});

test('콘텐츠 · 업무함의 수정 요청도 뮤즈가 마지막에 다시 올리고, 완료를 확정했어도 고쳐 달라고 할 수 있다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const id = await s.toReview({ photo: null });
  // 기본값(병렬)으로 닷츠에게만 보내도 닷츠 → 뮤즈 순서가 된다.
  const next = (await s.f.api('/api/review', { id, action: 'followup', feedback: '사실 확인', roles: ['dots'] })).followup_id;
  assert.deepEqual((await s.flowOf(next)).sequence, ['dots', 'muse', 'pickle']);
  await s.step('dots', next, { text: '확인함', handoff: '요약' });
  await s.as('muse', 'ieum_post')({ op: 'upload', id: next, text: '고친 글' });
  await s.step('muse', next, { text: '고친 글' });
  await s.step('pickle', next, { text: '확인' });
  await s.tick();
  let [post] = (await s.overview()).posts;
  assert.equal(post.texts.all, '고친 글');
  await s.f.api('/api/review', { id: next, action: 'confirm' });
  const { job_id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback: '짧게' });
  assert.ok(job_id > next);
});

test('콘텐츠 · 뮤즈를 꺼도 올라온 글은 남아 내 확인을 기다리고, 글이 없으면 챙길 업무로 알린다', async (t) => {
  // 이어 쓸 다른 비서가 없을 때다. 있으면 그 비서가 이어 쓴다(test/content-stages.test.mjs).
  const s = await setup(t, { roles: ['muse', 'pickle'], channels: ['threads'], rule: { mode: 'auto' } });
  const make = async (upload) => {
    await s.content(start({ topic: upload ? '글 있음' : '글 없음' }));
    const { id } = await s.assign({ roles: ['muse'] });
    if (upload) await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
    await s.f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: false });
    await s.as('pickle', 'ieum_post')({ op: 'get', id });
    await s.step('pickle', id, { text: '확인' });
    await s.tick();
    await s.f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled: true });
    return id;
  };
  await make(true);
  const [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.texts.all, s.meta.posts.length], ['review', text, 0]);
  assert.match(post.note, /뮤즈가 빠져/);
  const id = await make(false);
  assert.ok((await s.f.api('/api/state')).care.some((c) => c.id === id && c.kind === 'review'));
});

test('콘텐츠 · 일시정지 중에 완료를 확정해도 올릴 글은 사라지지 않고, 배정을 다시 보내도 콘텐츠가 옛 업무로 돌아가지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const { id, plan } = await s.assign({ roles: ['dots', 'muse'] });
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  await s.check(id);
  await s.step('pickle', id, { text: '확인' });
  s.f.sql.prepare("UPDATE ieum_post SET status='uploaded'").run();
  await s.f.api('/api/review', { id, action: 'confirm' });
  await s.tick();
  const [post] = (await s.overview()).posts;
  assert.equal(post?.status, 'review');
  const { job_id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback: '짧게' });
  await s.as('pickle', 'ieum_create')({ plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['dots', 'muse'] }).catch(() => {});
  assert.equal(s.f.sql.prepare('SELECT job_id FROM ieum_content').get().job_id, job_id);
});

test('콘텐츠 · 피클은 사진 말고 자료 조사 결과물도 더해 외부 검색을 맡길 수 있다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.content(start());
  const image = { kind: 'image', format: 'jpg', role: 'dots' }, research = { kind: 'research', format: 'md', role: 'dots' };
  await assert.rejects(s.assign({ roles: ['dots', 'muse'], deliverables: [image, { kind: 'image', format: 'jpg', role: 'dots' }] }), /사용자가 정한 결과물/);
  const { id } = await s.assign({ roles: ['dots', 'muse'], deliverables: [image, research] });
  assert.deepEqual(s.f.sql.prepare('SELECT kind FROM ieum_deliverable WHERE job_id=? ORDER BY position').all(id).map((x) => x.kind), ['image', 'research']);
});

// 승인까지. 승인하면 바로 올리기 시작하므로 메타가 거절할 일(fail)은 그 전에 정해 둔다. 시계는 시험이 돌린다.
const approved = async (t, s, { photo = null, fail = [], at = null } = {}) => {
  await s.content(start());
  await s.toReview({ photo });
  const [post] = (await s.overview()).posts;
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  s.meta.fail.push(...fail);
  await s.content({ action: 'approve', id: post.id, version: post.version, ...(at ? { publish_at: Math.floor(Date.now() / 1000) + at } : {}) });
  return post;
};
for (const [channel, publish, look] of [['instagram', /media_publish$/, /\/v27\.0\/\d+$/], ['threads', /threads_publish$/, /\/v1\.0\/\d+$/], ['facebook', /feed$/, /published_posts$/]])
  test('콘텐츠 · 답을 잃고 확인도 못 하면 ‘확인 필요’로 두고 같은 글을 두 번 올리지 않는다 · ' + channel, async (t) => {
    const s = await setup(t, { channels: [channel] });
    // 올린 뒤로는 상태를 물어도 계속 답이 없다.
    const real = globalThis.fetch;
    globalThis.fetch = (address, opts) => {
      if (s.meta.posts.length && look.test(new URL(address).pathname)) throw new TypeError('fetch failed');
      return real(address, opts);
    };
    const post = await approved(t, s, { photo: channel === 'instagram' ? jpeg() : null, fail: [{ on: publish, lost: true }] });
    for (let i = 0; i < 8; i++) { await s.tick(); t.mock.timers.tick(1000 * 1000); }
    globalThis.fetch = real;
    const [now] = (await s.overview()).posts;
    assert.equal(now.targets[0].status, 'check');
    await s.refuse({ action: 'retry', id: post.id, channel });
    await s.refuse({ action: 'hold', id: post.id });
    assert.equal(s.meta.posts.length, 1);
    await s.content({ action: 'resolve', id: post.id, channel, posted: true });
    for (let i = 0; i < 3; i++) await s.tick();
    assert.equal(s.meta.posts.length, 1);
  });

test('콘텐츠 · 답을 잃은 다음 계정이 끊겨도 ‘확인 필요’가 되고, 안 올라갔다고 하면 새로 올린다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  const post = await approved(t, s, { fail: [{ on: /threads_publish$/, network: true }] });
  s.meta.fail.push({ on: /\/v1\.0\/\d+$/, error: { code: 190 } });
  t.mock.timers.tick(120 * 1000);
  await s.tick();
  assert.equal((await s.overview()).posts[0].targets[0].status, 'check');
  await s.content({ action: 'account', op: 'paste', channel: 'threads', token: s.long('pasted') });
  await s.content({ action: 'resolve', id: post.id, channel: 'threads', posted: false });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 페이스북이 처리하고도 ‘잠시 오류’라고 답하면 다시 보내지 않고 페이지에서 찾는다', async (t) => {
  const s = await setup(t, { channels: ['facebook'] });
  await approved(t, s, { fail: [{ on: /feed$/, lost: true, error: { code: 2, is_transient: true, message: 'unexpected' } }] });
  for (let i = 0; i < 4; i++) { await s.tick(); t.mock.timers.tick(100 * 1000); }
  assert.equal(s.meta.posts.length, 1);
  assert.equal((await s.overview()).posts[0].status, 'done');
});

// 메타는 '서버 오류, 다시 하세요'를 400과 음수 번호(-1, -2)로 주기도 하고, 200에 읽을 수 없는 본문을 주기도 한다.
const hiccups = [
  ['-1', { error: { code: -1, error_subcode: 2207001, message: 'Instagram server error. Try again.' } }],
  ['-2', { error: { code: -2, error_subcode: 2207003, message: 'It takes too long to download the media.' } }],
  ['읽을 수 없는 답', { body: '<html>oops</html>' }],
  ['빈 답', { body: '' }],
];
for (const [channel, make, publish] of [['instagram', /\/media$/, /media_publish$/], ['threads', /\/threads$/, /threads_publish$/], ['facebook', null, /feed$/]])
  test('콘텐츠 · 메타가 잠깐의 오류를 음수 번호나 읽을 수 없는 답으로 줘도 저절로 다시 하고, 이미 올라간 글은 두 번 올리지 않는다 · ' + channel, async (t) => {
    for (const [name, reply] of hiccups) {
      const s = await setup(t, { channels: [channel] });
      // 준비하다가 한 번(페이스북은 준비가 없다), 글을 올린 뒤 답을 잃으며 한 번
      await approved(t, s, { photo: channel === 'instagram' ? jpeg() : null, fail: [...(make ? [{ on: make, method: 'POST', ...reply }] : []), { on: publish, lost: true, ...reply }] });
      for (let i = 0; i < 4; i++) { t.mock.timers.tick(1000 * 1000); await s.tick(); }
      const [now] = (await s.overview()).posts;
      assert.deepEqual([now.targets[0].status, s.meta.posts.length, s.meta.fail.length], ['done', 1, 0], name + ' · ' + now.targets[0].error);
      t.mock.timers.reset();
    }
  });

test('콘텐츠 · 답을 잃은 뒤 다시 보낸 게시를 메타가 거절해도, 앞에서 올라갔을 수 있으니 새로 올리지 않는다', async (t) => {
  for (const [error, status] of [[{ code: 9, error_subcode: 2207042 }, 'done'], [{ code: 24, error_subcode: 2207008, message: 'expired' }, 'check'], [{ code: 24, error_subcode: 2207020, message: 'expired' }, 'check']]) {
    const s = await setup(t, { channels: ['threads'] });
    // 글은 올라갔는데 답을 잃었고, 준비 상자의 상태도 늦게 바뀐다.
    await approved(t, s, { fail: [{ on: /threads_publish$/, lost: true }, { on: /threads_publish$/, error }] });
    const [box] = s.meta.boxes.values();
    box.status = 'FINISHED';
    t.mock.timers.tick(100 * 1000);
    await s.tick();
    box.status = 'PUBLISHED';
    for (let i = 0; i < 3; i++) { t.mock.timers.tick(3700 * 1000); await s.tick(); }
    assert.deepEqual([(await s.overview()).posts[0].targets[0].status, s.meta.posts.length], [status, 1], String(error.error_subcode));
    t.mock.timers.reset();
  }
});

test('콘텐츠 · 하루 한도로 기다린 횟수는 오류 횟수에 넣지 않고, 어느 쪽도 끝없이 되풀이하지 않는다', async (t) => {
  const limit = { on: /\/threads$/, error: { code: 9, error_subcode: 2207042 } }, oops = { on: /\/threads$/, status: 500, body: 'x' };
  const run = async (fail, times) => {
    const s = await setup(t, { channels: ['threads'] });
    await approved(t, s, { fail });
    for (let i = 0; i < times; i++) { t.mock.timers.tick(3700 * 1000); await s.tick(); }
    t.mock.timers.reset();
    return { left: s.meta.fail.length, posts: s.meta.posts.length, status: (await s.overview()).posts[0].targets[0].status };
  };
  // 네 번 기다린 글도 처음 난 오류는 다시 해 보고, 오류가 먼저였어도 한도는 그대로 기다린다.
  assert.deepEqual(await run([limit, limit, limit, limit, oops, oops], 8), { left: 0, posts: 1, status: 'done' });
  assert.deepEqual(await run([oops, limit, limit, limit, limit, limit, oops], 9), { left: 0, posts: 1, status: 'done' });
  // 오류 네 번, 한도 열두 번이면 그만둔다.
  assert.deepEqual(await run([limit, oops, limit, oops, oops, oops, oops], 9), { left: 1, posts: 0, status: 'failed' });
  assert.deepEqual(await run(Array(13).fill(limit), 14), { left: 1, posts: 0, status: 'failed' });
});

test('콘텐츠 · 만드는 중에 그만두면 그사이 예약된 글도 올라가지 않고, 이미 올리는 중이면 알려 준다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  const at = Math.floor(Date.now() / 1000) + 7200;
  await s.content(start({ publish_at: at }));
  await s.toReview({ photo: null });
  const [post] = (await s.overview()).posts;
  assert.equal(post.status, 'scheduled');
  s.f.sql.prepare("UPDATE ieum_post_target SET status='working'").run();
  assert.match(await s.refuse({ action: 'drop', id: post.content_id }), /이미 올리고/);
  assert.equal(s.f.sql.prepare('SELECT cancelled_at FROM ieum_content').get().cancelled_at, null);
  s.f.sql.prepare("UPDATE ieum_post_target SET status='wait'").run();
  await s.content({ action: 'drop', id: post.content_id });
  t.mock.timers.enable({ apis: ['Date'], now: (at + 60) * 1000 });
  await s.tick();
  assert.deepEqual([s.meta.posts.length, s.f.sql.prepare('SELECT status FROM ieum_post').get().status], [0, 'cancelled']);
});

test('콘텐츠 · 메타가 거절한 글은 승인 전으로 되돌려 고치고 새 시각으로 다시 승인할 수 있다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await approved(t, s, { fail: [{ on: /threads_publish$/, error: { code: 100, error_user_msg: '금지된 링크' } }] });
  let [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets[0].status], ['failed', 'failed']);
  await s.content({ action: 'hold', id: post.id });
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets.length], ['review', 0]);
  const saved = await s.content({ action: 'save', id: post.id, version: post.version, texts: { all: '고친 글' }, channels: post.channels, ai_label: false });
  await s.content({ action: 'approve', id: post.id, version: saved.version });
  await s.tick();
  assert.deepEqual(s.meta.posts.map((p) => p.text), ['고친 글']);
});

test('콘텐츠 · 하루 한도로 기다리는 글은 올라가지 않았으니 멈출 수 있고, 다른 곳에 올린 뒤라도 남은 곳은 그만둘 수 있다', async (t) => {
  const s = await setup(t, { channels: ['threads', 'facebook'] });
  const limit = () => ({ on: /threads_publish$/, error: { code: 9, error_subcode: 2207042 } });
  const post = await approved(t, s, { at: 3600, fail: [limit()] });
  s.f.sql.prepare("UPDATE ieum_post_target SET next_at=next_at+30 WHERE channel='facebook'").run();
  t.mock.timers.tick(3610 * 1000);
  await s.tick();
  const waiting = (await s.overview()).posts[0].targets.find((x) => x.channel === 'threads');
  assert.deepEqual([waiting.status, s.meta.posts.length], ['wait', 0]);
  assert.match(waiting.error, /하루에 올릴 수 있는 수/);
  await s.content({ action: 'hold', id: post.id });
  const [held] = (await s.overview()).posts;
  s.meta.fail.push(limit());
  await s.content({ action: 'approve', id: post.id, version: held.version });
  for (let i = 0; i < 3; i++) await s.tick();
  assert.deepEqual(s.meta.posts.map((p) => p.channel), ['facebook']);
  await s.refuse({ action: 'hold', id: post.id });
  await s.content({ action: 'skip', id: post.id, channel: 'threads' });
  t.mock.timers.tick(3700 * 1000);
  await s.tick();
  assert.deepEqual([s.meta.posts.length, (await s.overview()).posts[0].status], [1, 'done']);
});

test('콘텐츠 · 두 점검이 겹쳐도 사진 주소는 하나만 쓴다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await approved(t, s, { photo: jpeg(), at: 600 });
  t.mock.timers.tick(700 * 1000);
  const key = 'a'.repeat(40);
  s.between(/^UPDATE ieum_post_image SET public_key/, () => s.f.sql.prepare('UPDATE ieum_post_image SET public_key=?').run(key));
  await s.tick();
  assert.match(s.meta.posts[0].images[0], new RegExp(key));
  assert.equal(s.f.sql.prepare('SELECT public_key FROM ieum_post_image').get().public_key, key);
});

test('콘텐츠 · 뮤즈가 일부러 뺀 사진은 서버가 다시 붙이지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await s.early(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'], deliverables: [{ kind: 'image', format: 'jpg', role: 'dots' }] });
  await s.picture('dots', jpeg());
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text, file_ids: [] });
  await s.step('muse', id, { text });
  await s.check(id);
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'get', id })).post.images.length, 0);
  await s.step('pickle', id, { text: '글만 올립니다' });
  await s.tick();
  assert.deepEqual(s.meta.posts.map((p) => p.images.length), [0]);
});

test('콘텐츠 · 저장이 중간에 끊겨 예약만 남은 글은 내 확인으로 돌아오고, 올린 글은 끝낸 것으로 정리된다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  const post = await approved(t, s, { at: 600 });
  s.f.sql.prepare('DELETE FROM ieum_post_target').run();
  await s.tick();
  let [now] = (await s.overview()).posts;
  assert.equal(now.status, 'review');
  await s.content({ action: 'approve', id: post.id, version: now.version, publish_at: Math.floor(Date.now() / 1000) + 600 });
  s.f.sql.prepare("UPDATE ieum_post_target SET status='done',done_at=1").run();
  await s.tick();
  [now] = (await s.overview()).posts;
  assert.equal(now.status, 'done');
  assert.ok(s.f.sql.prepare('SELECT closed_at FROM ieum_job').get().closed_at);
  assert.equal(s.meta.posts.length, 0);
});

test('콘텐츠 · 승인 없이 올리기여도 업무함에서 고쳐 달라고 한 글은 내가 확인하고, 새로 만든 사진이 앞 사진을 대신한다', async (t) => {
  const s = await setup(t, { channels: ['instagram'], rule: { mode: 'auto' } });
  await s.content(start({ publish_at: Math.floor(Date.now() / 1000) + 7200 }));
  const id = await s.toReview();
  assert.equal((await s.overview()).posts[0].status, 'scheduled');
  const next = (await s.f.api('/api/review', { id, action: 'followup', feedback: '사진 다시', roles: ['dots'] })).followup_id;
  await s.step('dots', next, { text: '다시 만듦', handoff: '요약' });
  // 이어진 업무에는 결과물 칸이 없어 닷츠가 업무 파일로 올린다.
  const old = s.f.sql.prepare('SELECT * FROM ieum_file ORDER BY file_id DESC').get();
  const row = { ...old, file_id: old.file_id + 1, job_id: next, upload_id: 'again-1', name: 'new.jpg' };
  s.f.sql.prepare(`INSERT INTO ieum_file(${Object.keys(row).join(',')}) VALUES(${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row));
  const put = await s.as('muse', 'ieum_post')({ op: 'upload', id: next, text: '고친 글' });
  assert.deepEqual(put.post.images.map((x) => x.file_id), [row.file_id]);
  await s.step('muse', next, { text: '고친 글' });
  await s.as('pickle', 'ieum_post')({ op: 'get', id: next });
  await s.step('pickle', next, { text: '확인' });
  await s.tick();
  assert.equal((await s.overview()).posts[0].status, 'review');
});

test('콘텐츠 · 피클이 글을 볼 때 방금 온 사진까지 붙여 보여 주어, 다시 묻지 않고 올린다', async (t) => {
  const s = await setup(t, { channels: ['instagram'], rule: { mode: 'auto' } });
  await s.content(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'] });
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  await s.check(id);
  await s.picture('dots', jpeg());
  const seen = await s.as('pickle', 'ieum_post')({ op: 'get', id });
  assert.equal(seen.post.images.length, 1);
  assert.deepEqual(seen.post.checks.instagram.problems, []);
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 승인하는 바로 그 순간에 글이 바뀌면 예약하지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const [post] = (await s.overview()).posts;
  // 버전을 확인한 뒤, 예약을 적기 바로 전에 다른 기기가 글을 고친 경우
  s.between(/^UPDATE ieum_post SET status='scheduled'/, () => s.f.sql.prepare('UPDATE ieum_post SET version=version+1 WHERE id=?').run(post.id));
  await assert.rejects(s.content({ action: 'approve', id: post.id, version: post.version }), /그사이 글이 바뀌었습니다/);
  await s.tick();
  assert.equal(s.meta.posts.length, 0);
  assert.equal((await s.overview()).posts[0].status, 'review');
});

test('콘텐츠 · 이미 보낸 곳은 답을 기다리는 동안 올리지 않기로 바꿀 수 없다', async (t) => {
  const s = await setup(t, { channels: ['threads', 'facebook'] });
  const post = await approved(t, s, { at: 7200 });
  const set = (channel, status, container) => s.f.sql.prepare('UPDATE ieum_post_target SET status=?,container=? WHERE post_id=? AND channel=?').run(status, container, post.id, channel);
  set('facebook', 'done', null);
  set('threads', 'wait', 'sent:77');
  await assert.rejects(s.content({ action: 'skip', id: post.id, channel: 'threads' }));
  assert.equal(s.f.sql.prepare("SELECT count(*) AS n FROM ieum_post_target WHERE post_id=? AND channel='threads'").get(post.id).n, 1);
  set('threads', 'wait', null);
  await s.content({ action: 'skip', id: post.id, channel: 'threads' });
  assert.equal(s.f.sql.prepare("SELECT count(*) AS n FROM ieum_post_target WHERE post_id=? AND channel='threads'").get(post.id).n, 0);
});

test('콘텐츠 · 피클에게 공유하지 않은 내 사진은 피클에게 열어 주지 않고, 그 글은 승인 없이 올리기여도 내가 확인한다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  const files = (data) => s.f.api('/api/files', data), look = (id) => s.as('pickle', 'ieum_post')({ op: 'get', id });
  const make = async (topic, roles) => {
    await s.content(start({ topic }));
    const { id } = await s.assign({ roles: ['dots', 'muse'] }), bytes = jpeg();
    const { upload_id } = await files({ op: 'begin', id, name: 'mine.jpg', size: bytes.length, roles, kind: 'source' });
    await files({ op: 'chunk', upload_id, index: 0, data: bytes.toString('base64') });
    await files({ op: 'finish', upload_id });
    const mine = s.f.sql.prepare("SELECT max(file_id) AS id FROM ieum_file WHERE kind='source'").get().id;
    await s.as('muse', 'ieum_post')({ op: 'upload', id, text: topic, file_ids: [mine], real_photo: true });
    await s.step('muse', id, { text: topic });
    await s.check(id);
    return { id, mine };
  };
  const end = async (id) => { await s.step('pickle', id, { text: '확인' }); await s.tick(); await s.tick(); };
  const { id, mine } = await make('뮤즈만', ['muse']);
  const got = await look(id);
  assert.deepEqual([got.images, got.post.images.map((x) => [x.file_id, x.locked])], [[], [[mine, true]]]);
  await s.as('pickle', 'ieum_post')({ op: 'image', id, file_id: mine }, true);
  // 새 방식에서 피클은 글을 고치지 않는다. 되돌려 글 담당이 고치게 한다.
  await s.as('pickle', 'ieum_post')({ op: 'upload', id, text: '오타 고침' }, true);
  await look(id);
  await end(id);
  assert.equal(s.meta.posts.length, 0);
  const [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.images.length], ['review', 1]);
  assert.match(post.note, /피클에게 공유하지 않은 사진/);
  const both = await make('둘 다', ['muse', 'pickle']);
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'image', id: both.id, file_id: both.mine })).file.file_id, both.mine);
  assert.equal((await look(both.id)).post.images[0].locked, undefined);
  await end(both.id);
  assert.deepEqual(s.meta.posts.map((p) => [p.text, p.images.length]), [['둘 다', 1]]);
});

test('콘텐츠 · 승인 화면에서 내가 넣은 사진은 뮤즈가 다시 올려도 그대로 남는다', async (t) => {
  const s = await setup(t);
  await s.content(start());
  const id = await s.toReview();
  let [post] = (await s.overview()).posts;
  // 화면에서 하듯이 내 사진을 넣고 AI 사진을 뺀다.
  let { version } = await (await s.image({ post: post.id, version: post.version }, jpeg(1000, 1000))).json();
  [post] = (await s.overview()).posts;
  ({ version } = await s.content({ action: 'save', id: post.id, version, texts: post.texts, channels: post.channels, ai_label: false, images: [{ id: post.images[1].id }] }));
  await s.content({ action: 'revise', id: post.id, version, feedback: '첫 문장을 더 짧게' });
  const next = (await s.f.api('/api/state')).jobs.find((j) => j.parent_id === id).id;
  const made = (await s.as('muse', 'ieum_post')({ op: 'get', id: next })).images[0].file_id;
  const up = await s.as('muse', 'ieum_post')({ op: 'upload', id: next, text: '짧은 글', file_ids: [made] });
  const mine = () => [...s.f.objects.keys()].filter((k) => k.startsWith('content/')).length;
  assert.match(up.photos_kept, /사용자가 직접 넣은 사진/);
  assert.deepEqual([up.post.images.map((x) => [x.file_id, x.by, x.width]), mine()], [[[null, 'owner', 1000]], 1]);
  assert.equal(up.post.texts.all, '짧은 글');
  // 사진 없이 올리겠다고 해도(빈 목록) 내 사진은 지우지 않는다.
  const none = await s.as('muse', 'ieum_post')({ op: 'upload', id: next, text: '더 짧은 글', file_ids: [] });
  assert.match(none.photos_kept, /사용자가 직접 넣은 사진/);
  assert.deepEqual([none.post.images.length, mine()], [1, 1]);
});

for (const [name, error] of [['잠시 뒤 다시 하라는 답', { code: 4 }], ['이미 올렸다는 거절', { code: 100, message: 'already published' }]])
  test('콘텐츠 · 답을 잃은 쓰레드 글이 올라가 있으면, 다시 물은 답이 거절이어도 두 번 올리지 않는다 · ' + name, async (t) => {
    const s = await setup(t, { channels: ['threads'] });
    await approved(t, s, { fail: [{ on: /threads_publish$/, lost: true }] });
    s.meta.fail.push({ on: /threads_publish$/, error });
    for (let i = 0; i < 6; i++) { t.mock.timers.tick(3700 * 1000); await s.tick(); }
    assert.equal(s.meta.posts.length, 1);
    assert.equal((await s.overview()).posts[0].targets[0].status, 'done');
  });

test('콘텐츠 · 고쳐 달라고 두 번 해도 사진이 남고, 새로 낸 사진은 앞의 모든 사진을 대신한다', async (t) => {
  const s = await setup(t);
  await s.content(start());
  await s.toReview();
  const again = async (feedback) => {
    const [post] = (await s.overview()).posts;
    const { job_id: id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback });
    const { images } = await s.as('muse', 'ieum_post')({ op: 'get', id });
    await s.as('muse', 'ieum_post')({ op: 'upload', id, text: feedback });
    await s.step('muse', id, { text: feedback });
    await s.step('pickle', id, { text: '확인' });
    await s.tick();
    return { id, images: images.map((x) => x.file_id), now: (await s.overview()).posts[0] };
  };
  const first = (await s.overview()).posts[0].images.length, one = await again('더 짧게'), two = await again('더 다정하게');
  assert.deepEqual([first, one.now.images.length, two.now.images.length], [1, 1, 1]);
  assert.deepEqual(two.images, one.images, '첫 업무의 사진을 두 번째 수정에서도 고를 수 있다');
  assert.equal(two.now.texts.all, '더 다정하게');
  // 두 번째 수정 업무에서 같은 비서가 새 사진을 내면, 세 번째 수정에서는 그 사진만 남는다.
  const { object_key, sha256, ...file } = s.f.sql.prepare('SELECT * FROM ieum_file WHERE file_id=?').get(one.images[0]);
  const copy = { ...file, object_key, ...(sha256 === undefined ? {} : { sha256 }), file_id: file.file_id + 1, job_id: two.id, upload_id: 'copy' }, names = Object.keys(copy);
  s.f.sql.prepare(`INSERT INTO ieum_file(${names}) VALUES(${names.map(() => '?')})`).run(...Object.values(copy));
  assert.deepEqual((await again('더 밝게')).images, [copy.file_id]);
});

test('콘텐츠 · 옛 화면에서 누른 다시 시도는 거절하고, 새로 정한 시각도 바꾸지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await approved(t, s, { fail: [{ on: /threads_publish$/, error: { code: 100 } }] });
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'hold', id: post.id });
  [post] = (await s.overview()).posts;
  const at = Math.floor(Date.now() / 1000) + 3 * 86400;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: at });
  await s.refuse({ action: 'retry', id: post.id, channel: 'threads' });
  await s.refuse({ action: 'resolve', id: post.id, channel: 'threads', posted: true });
  assert.equal((await s.overview()).posts[0].publish_at, at);
  t.mock.timers.tick((3 * 86400 + 60) * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});

test('콘텐츠 · 올리지 않기로 한 곳은 멈추고 고쳐서 다시 승인해도 올라가지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads', 'facebook'] });
  await approved(t, s, { fail: [{ on: /feed$/, error: { code: 100 } }, { on: /threads_publish$/, error: { code: 4 } }] });
  for (let i = 0; i < 2; i++) await s.tick();
  let [post] = (await s.overview()).posts;
  assert.deepEqual(Object.fromEntries(post.targets.map((x) => [x.channel, x.status])), { threads: 'wait', facebook: 'failed' });
  await s.content({ action: 'skip', id: post.id, channel: 'facebook' });
  await s.content({ action: 'hold', id: post.id });
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.channels], ['review', ['threads']]);
  await s.content({ action: 'approve', id: post.id, version: post.version });
  for (let i = 0; i < 3; i++) await s.tick();
  assert.deepEqual(s.meta.posts.map((p) => p.channel), ['threads']);
});

test('콘텐츠 · 승인 없이 올리기를 끄는 순간과 점검이 겹쳐도 내가 못 본 글은 올라가지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await s.content(start());
  s.between(/^UPDATE ieum_post SET status='scheduled'/, () => s.f.sql.prepare("UPDATE ieum_content SET body=json_set(body,'$.mode','review')").run());
  await s.toReview({ photo: null });
  for (let i = 0; i < 3; i++) await s.tick();
  assert.equal(s.meta.posts.length, 0);
  assert.equal((await s.overview()).posts[0].status, 'review');
});

test('콘텐츠 · 승인할 때 비율을 맞춘 AI 사진은 내 사진으로 치지 않아, 다시 만든 사진이 대신한다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  await s.content(start());
  const job = await s.toReview({ photo: jpeg(1000, 1500), old: true });
  let [post] = (await s.overview()).posts;
  const stored = () => [...s.f.objects.keys()].filter((k) => k.startsWith('content/')).length;
  assert.equal((await s.image({ post: post.id, version: post.version, replace: post.images[0].id }, jpeg(1200, 1500))).status, 200);
  assert.equal(stored(), 1);
  const { followup_id: id } = await s.f.api('/api/review', { id: job, action: 'followup', feedback: '사진이 어두워요', roles: ['dots', 'muse'], workflow: 'sequential' });
  const old = s.f.sql.prepare("SELECT * FROM ieum_file WHERE kind='result'").get(), copy = { ...old, file_id: old.file_id + 1, job_id: id, upload_id: 'again' }, names = Object.keys(copy);
  s.f.sql.prepare(`INSERT INTO ieum_file(${names}) VALUES(${names.map(() => '?')})`).run(...Object.values(copy));
  await s.step('dots', id, { text: '다시 만든 사진', handoff: '새 사진' });
  const up = await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  assert.equal(up.photos_kept, undefined);
  assert.deepEqual(up.post.images.map((x) => x.file_id), [copy.file_id]);
  assert.equal(stored(), 0, '비율을 맞춘 옛 사진은 보관소에서도 지운다');
  assert.ok(s.f.objects.size > 0, '업무 파일은 지우지 않는다');
});

test('콘텐츠 · 1MB가 넘어 피클이 볼 수 없는 사진은 승인 없이 올리기여도 내가 확인한다', async (t) => {
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await s.content(start());
  const { id } = await s.assign({ old: true, roles: ['dots', 'muse'], deliverables: [{ kind: 'image', format: 'jpg', role: 'dots' }] });
  await s.step('dots', id, { text: '사진을 만들었습니다.', handoff: '사진' });
  await s.picture('dots', jpeg(1080, 1350, 1024 * 1024 + 1));
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  const got = await s.as('pickle', 'ieum_post')({ op: 'get', id });
  assert.equal(got.post.images[0].locked, true);
  assert.match(got.photos_locked, /1MB/);
  await s.step('pickle', id, { text: '확인' });
  for (let i = 0; i < 3; i++) await s.tick();
  assert.equal(s.meta.posts.length, 0);
  const [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.images.length], ['review', 1]);
  assert.match(post.note, /1MB/);
});

test('콘텐츠 · 일부러 뺀 사진은 글만 다시 올려도 되살아나지 않고, 뒤에 온 사진만 붙는다', async (t) => {
  // 뮤즈가 사진 없이 올린 글의 오타를 피클이 고친 경우
  const auto = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  await auto.content(start());
  const { id } = await auto.assign({ old: true, roles: ['dots', 'muse'], deliverables: [{ kind: 'image', format: 'jpg', role: 'dots' }] });
  await auto.step('dots', id, { text: '조사', handoff: '요약' });
  await auto.picture('dots', jpeg());
  auto.f.sql.exec('UPDATE ieum_file SET created_at=created_at-10');
  await auto.as('muse', 'ieum_post')({ op: 'upload', id, text, file_ids: [] });
  await auto.step('muse', id, { text });
  assert.deepEqual((await auto.as('pickle', 'ieum_post')({ op: 'upload', id, text: '오타 고침' })).post.images, []);
  await auto.as('pickle', 'ieum_post')({ op: 'get', id });
  await auto.step('pickle', id, { text: '확인' });
  for (let i = 0; i < 3; i++) await auto.tick();
  assert.deepEqual(auto.meta.posts.map((p) => [p.text, p.images.length]), [['오타 고침', 0]]);
  // 내가 승인 화면에서 사진을 뺀 뒤 글만 고쳐 달라고 한 경우
  const s = await setup(t);
  await s.content(start());
  await s.toReview();
  s.f.sql.exec('UPDATE ieum_file SET created_at=created_at-10');
  s.f.sql.exec('UPDATE ieum_deliverable SET updated_at=updated_at-10');
  const [post] = (await s.overview()).posts;
  const { version } = await s.content({ action: 'save', id: post.id, version: post.version, texts: post.texts, channels: post.channels, ai_label: false, images: [] });
  const { job_id } = await s.content({ action: 'revise', id: post.id, version, feedback: '첫 문장만 짧게' });
  const up = await s.as('muse', 'ieum_post')({ op: 'upload', id: job_id, text: '짧은 글' });
  assert.deepEqual([up.post.images, up.post.ai_label], [[], false]);
});

test('콘텐츠 · 새 메타 앱의 인스타그램도 승인하면 끝까지 올라가고 반응을 읽는다', async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  // 예전 앱으로 연결해 둔 계정을 새 앱의 토큰으로 바꾼다.
  await s.content({ action: 'account', op: 'paste', channel: 'instagram', token: s.long('suat') });
  await s.content(start());
  await s.toReview();
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const [post] = (await s.overview()).posts, from = s.meta.requests.length;
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  assert.deepEqual(s.meta.posts.map((x) => [x.channel, x.images.length]), [['instagram', 1]]);
  t.mock.timers.tick(25 * 3600 * 1000);
  for (let i = 0; i < 3; i++) await s.tick();
  assert.deepEqual((await s.overview()).posts[0].targets[0].reaction, { likes: 12, comments: 3 });
  assert.deepEqual([...new Set(s.meta.requests.slice(from).map((r) => r.host))], ['https://graph.facebook.com']);
});

// 계정이 두 개 공유된 새 방식 토큰을 쓰는 협업실
const twoAccounts = async (t) => {
  const s = await setup(t, { channels: ['instagram'] });
  s.meta.shared.push({ id: '17841400000000055', username: 'event' });
  const use = (data) => ({ action: 'account', channel: 'instagram', ...data });
  const [first] = s.meta.shared;
  const insta = async () => (await s.overview()).accounts.find((a) => a.channel === 'instagram');
  const ready = async () => {
    await s.content(start());
    await s.toReview();
    return (await s.overview()).posts.find((p) => p.status === 'review');
  };
  const due = (id) => s.f.sql.prepare('UPDATE ieum_post SET publish_at=? WHERE id=?').run(Math.floor(Date.now() / 1000) - 1, id) &&
    s.f.sql.prepare('UPDATE ieum_post_target SET next_at=0 WHERE post_id=?').run(id);
  const later = () => Math.floor(Date.now() / 1000) + 3600;
  return { s, use, first, insta, ready, due, later };
};

test('콘텐츠 · 예약한 글이 있으면 올릴 계정을 바꾸지 못해, 승인한 글이 다른 계정에 올라가지 않는다', async (t) => {
  const { s, use, first, insta, ready, due, later } = await twoAccounts(t);
  await s.content(use({ op: 'paste', token: s.long('suat') }));
  await s.content(use({ op: 'page', page: first.id }));
  const post = await ready();
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: later() });
  assert.match(await s.refuse(use({ op: 'page', page: '17841400000000055' })), /예약한 글 1건이 bakery 계정에 올라갈 예정/);
  assert.equal((await insta()).account, 'bakery');
  await s.content(use({ op: 'page', page: first.id }));
  due(post.id);
  await s.tick();
  assert.deepEqual(s.meta.posts.map((x) => x.account), [first.id]);
  // 다 올라간 뒤에는 바꿀 수 있다.
  await s.content(use({ op: 'page', page: '17841400000000055' }));
  assert.equal((await insta()).account, 'event');
});

test('콘텐츠 · 계정을 고르기 전에 예약 시각이 되어도, 고르고 나면 다시 승인할 수 있다', async (t) => {
  const { s, use, first, insta, ready, due, later } = await twoAccounts(t);
  const post = await ready();
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: later() });
  // 연결을 해제하고 새로 연결하면 쓰던 계정을 모르므로 다시 고른다.
  await s.content(use({ op: 'off' }));
  await s.content(use({ op: 'paste', token: s.long('suat') }));
  assert.equal((await insta()).choose, true);
  assert.match(await s.refuse({ action: 'approve', id: post.id, version: post.version }), /인스타그램에 올릴 계정을 먼저 고르세요/);
  due(post.id);
  await s.tick();
  const [target] = (await s.overview()).posts[0].targets;
  assert.equal(target.status, 'failed');
  assert.match(target.error, /올릴 계정을 먼저 고르세요/);
  await s.content(use({ op: 'page', page: first.id }));
  assert.deepEqual([(await insta()).connected, (await insta()).problem ?? null], [true, null]);
  await s.content({ action: 'retry', id: post.id, channel: 'instagram' });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
  const next = await ready();
  await s.content({ action: 'approve', id: next.id, version: next.version, publish_at: later() });
});

test('콘텐츠 · 예약한 글이 있으면 다시 연결할 때도 다른 계정으로 넘어가지 않는다', async (t) => {
  const { s, use, first, insta, ready, due, later } = await twoAccounts(t);
  const company = s.meta.shared.pop(), paste = use({ op: 'paste', token: s.long('suat') });
  await s.content(use({ op: 'off' }));
  await s.content(use({ op: 'client', ...app, config_id: '1190000000000000' }));
  await s.content(paste);
  await s.content(use({ op: 'page', page: first.id }));
  const post = await ready();
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: later() });
  // ① 새 토큰에 다른 계정만 있다.
  s.meta.shared.splice(0, 9, company);
  assert.match(await s.refuse(paste), /예약한 글 1건이 bakery 계정에 올라갈 예정/);
  // ② 다른 계정만 있는 토큰이 여러 개를 담고 있어도 같다.
  s.meta.shared.push({ id: '17841400000000066', username: 'third' });
  await s.refuse(paste);
  assert.deepEqual([(await insta()).connected, (await insta()).account], [true, 'bakery']);
  // ③ 로그인 창에서 다른 계정을 골랐다.
  s.meta.shared.splice(0, 9, company);
  const login = async () => {
    const p = new URL((await s.content(use({ op: 'start' }))).url).searchParams;
    const r = await worker.fetch(new Request(p.get('redirect_uri') + '?state=' + p.get('state') + '&code=good-code', { headers: account(owner) }), s.f.env);
    return new URL(r.headers.get('location')).searchParams.get('social');
  };
  assert.equal(await login(), 'kept');
  assert.deepEqual([(await insta()).account, (await insta()).pending], ['bakery', false]);
  // ④ 쓰던 계정이 함께 있으면 다시 고르지 않아도 그 계정을 이어 쓴다.
  s.meta.shared.splice(0, 9, company, first);
  await s.content(paste);
  assert.deepEqual([(await insta()).connected, (await insta()).account], [true, 'bakery']);
  assert.equal(await login(), 'connected');
  due(post.id);
  await s.tick();
  assert.deepEqual(s.meta.posts.map((x) => x.account), [first.id]);
  // ⑤ 예약이 없어도 정상 연결은 그대로 둔다. 연결을 해제하면 다른 계정으로 바꿀 수 있다.
  s.meta.shared.splice(0, 9, company);
  assert.equal(await login(), 'other');
  assert.match(await s.refuse(paste), /지금은 @bakery에 연결돼 있습니다/);
  assert.deepEqual([(await insta()).connected, (await insta()).account, (await insta()).pending], [true, 'bakery', false]);
  await s.content(use({ op: 'off' }));
  assert.equal(await login(), 'choose');
  await s.content(use({ op: 'page', page: company.id }));
  assert.equal((await insta()).account, 'event');
});

test('콘텐츠 · 올라갔는지 모르는 글이 있으면 다른 계정으로 바꾸지 않고, 어느 계정을 볼지 알려 준다', async (t) => {
  const { s, use, first, insta, ready } = await twoAccounts(t);
  const company = s.meta.shared.pop(), paste = use({ op: 'paste', token: s.long('suat') });
  const target = async () => (await s.overview()).posts[0].targets[0];
  const again = async () => { s.f.sql.exec('UPDATE ieum_post_target SET next_at=0'); await s.tick(); };
  const lose = async () => {
    const post = await ready();
    s.meta.fail.push({ on: /media_publish/, lost: true });
    await s.content({ action: 'approve', id: post.id, version: post.version });
    await s.tick();
    return post;
  };
  await s.content(paste);
  // ① 글은 올라갔지만 답을 잃고, 다시 확인하기 전에 연결이 끊겼다.
  const post = await lose();
  s.meta.dead.add(s.long('suat'));
  await again();
  assert.equal((await target()).status, 'check');
  assert.match((await target()).error, /인스타그램 @bakery에 올라갔는지 열어 보고 알려 주세요/);
  s.meta.dead.clear();
  s.meta.shared.splice(0, 9, company);
  const why = await s.refuse(paste);
  assert.match(why, /올라갔는지 확인할 글이 1건 있습니다/);
  assert.doesNotMatch(why, /예약한 글/);
  assert.equal((await insta()).account, 'bakery');
  await s.content({ action: 'resolve', id: post.id, channel: 'instagram', posted: true });
  await s.content(paste);
  assert.equal((await insta()).choose, true, '끊긴 뒤에 온 다른 계정은 확인을 받는다');
  await s.content(use({ op: 'page', page: company.id }));
  assert.equal((await insta()).account, 'event');
  // ② 답을 잃은 채 연결을 해제하면, 새 계정으로 확인하거나 올리지 않고 보낸 계정의 이름으로 묻는다.
  const clear = () => {
    s.f.sql.exec('DELETE FROM ieum_post_target');
    s.f.sql.exec("UPDATE ieum_post SET status='cancelled'");
    s.meta.posts.length = 0;
  };
  const asks = async (label) => {
    assert.equal((await target()).status, 'check', label);
    assert.match((await target()).error, /@event에 올라갔는지/, label);
    assert.equal((await s.overview()).posts[0].status, 'failed', label);
    assert.deepEqual(s.meta.posts.map((x) => x.account), [company.id], label);
  };
  // 서버가 보내다 멈췄으면 '올리는 중'으로 남아 있다.
  for (const state of ['wait', 'working']) {
    clear();
    s.meta.shared.splice(0, 9, company);
    await s.content(use({ op: 'off' }));
    await s.content(paste);
    await s.content(use({ op: 'page', page: company.id }));
    await lose();
    s.f.sql.prepare('UPDATE ieum_post_target SET status=?').run(state);
    await s.content(use({ op: 'off' }));
    s.meta.shared.splice(0, 9, first);
    await s.content(paste);
    await s.content(use({ op: 'page', page: first.id }));
    s.f.sql.exec('UPDATE ieum_post_target SET lock_until=NULL');
    await again();
    await asks(state);
  }
  // ③ 사진을 준비하는 사이에 다른 계정으로 바뀌었다. 지금 계정이 아니라 보낸 계정을 묻는다.
  clear();
  s.meta.shared.splice(0, 9, company);
  await s.content(use({ op: 'off' }));
  await s.content(paste);
  await s.content(use({ op: 'page', page: company.id }));
  s.between(/^UPDATE ieum_post_target SET container=/, () => s.f.sql.prepare('UPDATE ieum_social SET account_id=?,account_name=?').run(first.id, first.username));
  await lose();
  await again();
  await asks('바뀐 계정');
});

test('콘텐츠 · 올라갔는지 모르는 글이 있으면 페이스북 페이지를 바꾸지 않고, 오래되어도 목록에 남긴다', async (t) => {
  const s = await setup(t, { channels: ['facebook'] });
  s.meta.pages.push({ id: '100000000000002', name: '행사 페이지', access_token: s.long('page2'), tasks: ['CREATE_CONTENT'] });
  // 다시 로그인하면 쓰던 페이지를 그대로 쓰고, 새 페이지가 목록에 더해진다.
  const p = new URL((await s.content({ action: 'account', op: 'start', channel: 'facebook' })).url).searchParams;
  await worker.fetch(new Request(p.get('redirect_uri') + '?state=' + p.get('state') + '&code=good-code', { headers: account(owner) }), s.f.env);
  const name = (await s.overview()).accounts.find((a) => a.channel === 'facebook').account;
  await s.content(start());
  await s.toReview({ photo: null });
  const [post] = (await s.overview()).posts;
  s.meta.fail.push({ on: /\/feed/, network: true });
  await s.content({ action: 'approve', id: post.id, version: post.version });
  await s.tick();
  s.f.sql.exec('UPDATE ieum_post_target SET next_at=0');
  await s.tick();
  const [now] = (await s.overview()).posts;
  assert.equal(now.targets[0].status, 'check');
  assert.ok(now.targets[0].error.includes(`페이스북 ‘${name}’ 페이지에 올라갔는지`), now.targets[0].error);
  assert.match(await s.refuse({ action: 'account', channel: 'facebook', op: 'page', page: '100000000000002' }), /올라갔는지 확인할 글이 1건/);
  // 다른 곳에는 올라가 ‘올린 글’이 된 뒤 예약이나 올린 글이 많이 쌓여도, 답할 글은 목록에서 사라지지 않는다.
  s.f.sql.exec("UPDATE ieum_post SET status='done'");
  for (const status of ['done', 'scheduled']) {
    for (let i = 0; i < 31; i++) s.f.sql.prepare("INSERT INTO ieum_post(owner,author,status,texts,channels,created_at,updated_at) SELECT owner,'owner',?,'{}','[\"facebook\"]',1,1 FROM ieum_post WHERE id=?").run(status, post.id);
    assert.ok((await s.overview()).posts.some((p) => p.id === post.id), status);
  }
});

test('콘텐츠 · 비서를 끄거나 차례가 끝나는 순간에 올린 글은 저장하지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  const posts = () => s.f.sql.prepare('SELECT id,version,author,texts FROM ieum_post ORDER BY id').all().map((p) => ({ ...p }));
  const off = (enabled) => s.f.api('/api/roleswitch', { action: 'set', role: 'muse', enabled });
  const refused = (role, args) => s.f.denied('/api/v2/tools/ieum_post', { op: 'upload', ...args }, s.bearer(role), 409);
  const make = async () => {
    await s.content(start());
    const { id } = await s.assign({ old: true, roles: ['dots', 'muse'] });
    await s.step('dots', id, { text: '조사', handoff: '요약' });
    return id;
  };
  // 처음 올리는 글: 저장 직전에 뮤즈를 끄면 발행안이 생기지 않는다.
  const one = await make();
  overlap(s.f.env.DB, /^INSERT INTO ieum_post\(/, () => off(false));
  assert.equal(await refused('muse', { id: one, text }), moved);
  assert.deepEqual(posts(), []);
  await off(true);

  // 다시 올리는 글: 올라와 있던 글과 버전이 그대로다.
  const two = await make();
  await s.as('muse', 'ieum_post')({ op: 'upload', id: two, text });
  const before = posts();
  overlap(s.f.env.DB, /^UPDATE ieum_post SET texts=/, () => off(false));
  assert.equal(await refused('muse', { id: two, text: '늦은 글' }), moved);
  assert.deepEqual(posts(), before);
  assert.equal((await s.flowOf(two)).active, 'pickle');

  // 피클이 고치는 사이 업무가 닫히거나 최종 보고가 저장돼도 같다.
  const late = async (work) => {
    overlap(s.f.env.DB, /^UPDATE ieum_post SET texts=/, work);
    assert.equal(await refused('pickle', { id: two, text: '늦은 고침' }), moved);
    assert.deepEqual(posts(), before);
  };
  await late(() => s.f.api('/api/review', { id: two, action: 'close' }));
  await s.f.api('/api/review', { id: two, action: 'reopen' });
  await late(() => s.step('pickle', two, { text: '확인' }));
});

// ── 콘텐츠 바탕: 글 담당 · 함께 저장 · 다시 읽기 · 다시 시작 ─────────────
const team = { plan: 'dots', write: 'duet', check: 'muse' };
// 담당표를 골라 업무를 만든다. 예) 닷츠 → 뮤즈 → 듀엣(글)
const teamed = async (s) => {
  await s.content(start());
  const { id } = await s.assign();
  s.f.sql.prepare("UPDATE ieum_job SET flow=json_set(flow,'$.active','dots','$.since.role','dots','$.sequence',json(?),'$.team',json(?)) WHERE id=?")
    .run(JSON.stringify(['dots', 'muse', 'duet', 'pickle']), JSON.stringify(team), id);
  return id;
};
const jobRow = (s, id) => {
  const j = s.f.sql.prepare('SELECT * FROM ieum_job WHERE id=?').get(id);
  return { ...j, roles: JSON.parse(j.roles), flow: JSON.parse(j.flow) };
};
// 보관소가 잠시 사진을 못 읽게 한다. down이면 읽기가 실패하고, reads는 사진을 읽으려 한 횟수.
// 사진을 올리면 이음이 곧바로 한 번 점검해 붙이므로, 못 붙인 채로 두려면 올리기 전에 down을 켠다.
const flaky = (s) => {
  const bucket = s.f.env.BUCKET, state = { reads: 0, down: false };
  s.f.env.BUCKET = { ...bucket, get: async (key, opts) => {
    if (!key.startsWith('system/')) {
      state.reads++;
      if (state.down) throw Error('storage is busy');
    }
    return bucket.get(key, opts);
  } };
  return state;
};
const turn = (s, role, enabled) => s.f.api('/api/roleswitch', { action: 'set', role, enabled });

test('콘텐츠 · 담당표가 있으면 그 글 담당의 글이 발행안이 되고, 고쳐 달라고 해도 같은 담당표로 이어진다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  const id = await teamed(s);
  await s.step('dots', id, { text: '기획', handoff: '구성' });
  await s.step('muse', id, { text: '뮤즈가 본 것', handoff: '뮤즈가 본 것' });
  assert.deepEqual((await s.overview()).contents[0].steps.map((x) => x.role + ':' + x.label), ['pickle:배정', 'dots:기획', 'muse:검수', 'duet:글', 'pickle:확인']);
  await s.tick();
  assert.equal(s.f.sql.prepare('SELECT count(*) AS n FROM ieum_post').get().n, 0, '글 담당이 아닌 뮤즈의 글로는 발행안을 만들지 않는다');
  await s.step('duet', id, { text: '듀엣이 쓴 글' });
  await s.tick();
  assert.equal((await s.as('pickle', 'ieum_post')({ op: 'get', id })).post.texts.all, '듀엣이 쓴 글');
  assert.deepEqual((await s.f.api('/role-api/state', undefined, await s.f.browser('pickle'))).content_posts, { [id]: { version: 1, mode: 'review' } });
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  let [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.texts.all], ['review', '듀엣이 쓴 글']);
  assert.match(post.note, /^듀엣이 제출한 글/);

  // 글 담당이 켜져 있는지만 본다. 뮤즈가 꺼져 있어도 듀엣에게 고쳐 달라고 할 수 있다.
  await turn(s, 'duet', false);
  assert.match(await s.refuse({ action: 'revise', id: post.id, version: post.version, feedback: '짧게' }), /듀엣/);
  await turn(s, 'duet', true);
  await turn(s, 'muse', false);
  const { job_id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback: '짧게' });
  let job = jobRow(s, job_id);
  assert.deepEqual([job.roles, job.flow.sequence, job.flow.team], [['duet'], ['duet', 'pickle'], team]);
  await s.step('duet', job_id, { text: '듀엣이 고친 글' });
  await s.step('pickle', job_id, { text: '확인' });
  await s.tick();
  [post] = (await s.overview()).posts;
  assert.equal(post.texts.all, '듀엣이 고친 글');
  // 업무함에서 닷츠에게만 요청해도 글 담당이 마지막이고, 담당표도 이어진다.
  const next = (await s.f.api('/api/review', { id: job_id, action: 'followup', feedback: '사실 확인', roles: ['dots'] })).followup_id;
  job = jobRow(s, next);
  assert.deepEqual([job.flow.sequence, job.flow.team], [['dots', 'duet', 'pickle'], team]);
});

test('콘텐츠 · 글 담당이 빠지면 그 이름으로 알리고, 담당표가 없으면 지금처럼 뮤즈가 글 담당이다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  const id = await teamed(s);
  await s.step('dots', id, { text: '기획', handoff: '구성' });
  await s.step('muse', id, { text: '뮤즈가 본 것', handoff: '뮤즈가 본 것' });
  await s.step('duet', id, { text: '듀엣이 쓴 글' });
  await s.tick();
  s.f.sql.prepare('UPDATE ieum_job SET duet=NULL WHERE id=?').run(id);
  s.f.sql.prepare("UPDATE ieum_job SET final='확인' WHERE id=?").run(id);
  await s.tick();
  assert.match((await s.overview()).posts[0].note, /^듀엣이 빠져 마지막 글을 다시 보지 못했습니다/);
  // 담당표가 없는 업무를 고쳐 달라고 하면 새 업무에도 담당표가 없다.
  await s.content(start());
  const plain = await s.toReview({ photo: null, old: true });
  const post = (await s.overview()).posts.find((p) => p.job_id === plain);
  const { job_id } = await s.content({ action: 'revise', id: post.id, version: post.version, feedback: '짧게' });
  const { flow } = jobRow(s, job_id);
  assert.deepEqual([flow.sequence, 'team' in flow, 'deadline' in flow], [['muse', 'pickle'], false, false]);
});

test('콘텐츠 · 저장하다 끊겨도 글과 사진은 함께 바뀌거나 함께 그대로다', async (t) => {
  const s = await setup(t, { channels: ['threads'] }), { sql } = s.f, store = flaky(s);
  const look = () => ({
    posts: sql.prepare('SELECT id,version,author,status,texts FROM ieum_post').all().map((x) => ({ ...x })),
    images: sql.prepare('SELECT post_id,position,file_id,height,alt FROM ieum_post_image ORDER BY post_id,position,id').all().map((x) => ({ ...x })),
  });
  // 사진 줄을 쓰다가, 또는 글 번호를 올리다가 끊긴다. 어느 쪽이든 앞의 모습 그대로여야 한다. 다시 하면 둘 다 바뀐다.
  const cut = async (work, check) => {
    const before = look();
    for (const [table, when] of [['ieum_post_image', 'INSERT'], ['ieum_post_image', 'UPDATE'], ['ieum_post_image', 'DELETE'], ['ieum_post', 'UPDATE']]) {
      sql.exec(`CREATE TRIGGER cut BEFORE ${when} ON ${table} BEGIN SELECT RAISE(ABORT,'cut'); END`);
      let stopped;
      try { stopped = await work(); } finally { sql.exec('DROP TRIGGER cut'); }
      // 이 문장을 쓰지 않는 저장이면 끊기지 않고 끝난다. 그때는 둘 다 바뀌어 있어야 한다.
      if (look().posts[0]?.version !== before.posts[0]?.version) return check(look(), before);
      assert.deepEqual(look(), before, table + ' ' + when + ' ' + stopped);
    }
    await work();
    check(look(), before);
  };
  const call = (args) => s.f.request('/api/v2/tools/ieum_post', args, s.bearer('muse')).then((r) => r.status);
  await s.early(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'], deliverables: [{ kind: 'image', format: 'jpg', role: 'dots' }] });
  const one = await s.picture('dots', jpeg());
  // 처음 올리기: 빈 자리만 남지 않는다.
  await cut(() => call({ op: 'upload', id, text, alt: '소금빵' }), (now) => {
    assert.deepEqual([now.posts.length, now.posts[0].version, now.posts[0].author], [1, 1, 'muse']);
    assert.deepEqual(now.images.map((x) => [x.file_id, x.alt]), [[one, '소금빵']]);
  });
  // 다시 올리기
  await cut(() => call({ op: 'upload', id, text: '사진 없는 글', file_ids: [] }), (now, before) => {
    assert.equal(now.posts[0].version, before.posts[0].version + 1);
    assert.deepEqual([now.images, JSON.parse(now.posts[0].texts).all], [[], '사진 없는 글']);
  });
  await cut(() => call({ op: 'upload', id, text, file_ids: [one] }), (now) => assert.deepEqual(now.images.map((x) => x.file_id), [one]));
  // 사진이 새것으로 바뀌기(이음의 점검)
  await redo(s);
  store.down = true;
  const two = await s.picture('dots', jpeg(1080, 1080));
  store.down = false;
  await cut(() => s.tick(), (now, before) => {
    assert.equal(now.posts[0].version, before.posts[0].version + 1);
    assert.deepEqual(now.images.map((x) => x.file_id), [two]);
  });
  await s.step('muse', id, { text });
  await s.check(id);
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  // 내 사진 올리기와 내가 고친 글
  const post = () => s.overview().then((v) => v.posts[0]);
  let p = await post();
  await cut(() => s.image({ post: p.id, version: p.version }, jpeg(1080, 1200)).then((r) => r.status), (now) => assert.deepEqual(now.images.map((x) => x.height), [1080, 1200]));
  p = await post();
  await cut(() => s.image({ post: p.id, version: p.version, replace: p.images[0].id }, jpeg(1080, 1100)).then((r) => r.status),
    (now) => assert.deepEqual(now.images.map((x) => [x.file_id, x.height, x.position]), [[two, 1100, 0], [null, 1200, 1]]));
  p = await post();
  const mine = { action: 'save', id: p.id, version: p.version, texts: { all: '내가 고친 글' }, channels: ['threads'], ai_label: true };
  await cut(() => s.f.request('/api/content', { ...mine, images: [{ id: p.images[1].id, alt: '매장' }, { id: p.images[0].id }] }).then((r) => r.status), (now, before) => {
    assert.equal(now.posts[0].version, before.posts[0].version + 1);
    assert.deepEqual(now.images.map((x) => [x.height, x.alt, x.position]), [[1200, '매장', 0], [1100, null, 1]]);
  });
  p = await post();
  await cut(() => s.f.request('/api/content', { ...mine, version: p.version, images: [{ id: p.images[0].id, alt: '매장' }] }).then((r) => r.status), (now) => assert.deepEqual(now.images.map((x) => x.height), [1200]));
});

test('콘텐츠 · 두 점검이 겹쳐 같은 사진을 붙여도 한 벌만 남고, 그사이 바뀐 글에는 붙이지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] }), store = flaky(s);
  await s.early(start());
  const { id } = await s.assign({ roles: ['dots', 'muse'], deliverables: [{ kind: 'image', format: 'jpg', role: 'dots' }] });
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  store.down = true;
  await s.picture('dots', jpeg());
  store.down = false;
  const rows = () => s.f.sql.prepare('SELECT position,file_id FROM ieum_post_image').all().length;
  // 한 점검이 사진 줄을 쓰기 바로 앞에 다른 점검이 끝까지 돈다.
  let ran = 0;
  overlap(s.f.env.DB, /^INSERT INTO ieum_post_image/, async () => { ran++; await s.tick(); });
  await s.tick();
  assert.deepEqual([ran, rows(), s.f.sql.prepare('SELECT version FROM ieum_post').get().version], [1, 1, 2]);
  await s.tick();
  assert.equal(rows(), 1);
  // 처음 올리는 순간이 겹쳐도 발행안은 하나, 사진은 한 벌이다.
  s.f.sql.exec("DELETE FROM ieum_post; DELETE FROM ieum_post_image; UPDATE ieum_content SET body=json_remove(body,'$.cuts')");
  overlap(s.f.env.DB, /^INSERT INTO ieum_post_image/, () => s.as('muse', 'ieum_post')({ op: 'upload', id, text: '먼저 올린 글' }));
  await s.f.denied('/api/v2/tools/ieum_post', { op: 'upload', id, text: '나중 글' }, s.bearer('muse'), 409);
  assert.deepEqual([rows(), s.f.sql.prepare('SELECT texts,version FROM ieum_post').all().map((x) => [JSON.parse(x.texts).all, x.version])], [1, [['먼저 올린 글', 1]]]);
});

const photoJob = async (s, old = false) => {
  await s.early(start());
  const { id } = await s.assign({ old, roles: ['dots', 'muse'], deliverables: [{ kind: 'image', format: 'jpg', role: 'dots' }] });
  if (old) await s.step('dots', id, { text: '조사', handoff: '요약' });
  return id;
};
// 마지막 발행안에 붙은 사진
const onPost = (s) => s.f.sql.prepare('SELECT file_id FROM ieum_post_image WHERE post_id=(SELECT max(id) FROM ieum_post) ORDER BY position').all().map((x) => x.file_id);

test('콘텐츠 · 사진을 한 번 못 읽어도 다음 점검에서 붙고, 그사이 내가 글을 고쳐도 잃지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await setup(t, { channels: ['threads'] });
  const id = await photoJob(s), store = flaky(s), minutes = (n) => t.mock.timers.tick(n * 60 * 1000);
  const file = await s.picture('dots', jpeg());
  minutes(1);
  // 글을 올리는 순간에 못 읽음 → 글은 저장되고, 사진은 다음 점검에서 붙는다.
  store.down = true;
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  assert.deepEqual(onPost(s), []);
  minutes(5);
  await s.tick();
  assert.deepEqual(onPost(s), [], '아직 못 읽는다');
  store.down = false;
  minutes(5);
  await s.tick();
  assert.deepEqual(onPost(s), [file]);
  // 다시 만든 사진을 못 읽는 동안에는 앞 사진을 그대로 두고, 읽히면 바꾼다.
  await redo(s);
  store.down = true;
  const again = await s.picture('dots', jpeg(1080, 1080));
  minutes(5);
  await s.tick();
  assert.deepEqual(onPost(s), [file]);
  store.down = false;
  minutes(5);
  await s.tick();
  assert.deepEqual(onPost(s), [again]);

  // 내 승인으로 넘어온 뒤에도, 내가 글을 고친 뒤에도 붙는다.
  const next = await photoJob(s);
  await s.as('muse', 'ieum_post')({ op: 'upload', id: next, text });
  await s.step('muse', next, { text });
  await s.check(next);
  store.down = true;
  const late = await s.picture('dots', jpeg());
  minutes(5);
  await s.step('pickle', next, { text: '확인' });
  await s.tick();
  const post = (await s.overview()).posts.find((p) => p.job_id === next);
  assert.deepEqual([post.status, post.images.length], ['review', 0]);
  minutes(5);
  await s.content({ action: 'save', id: post.id, version: post.version, texts: { all: '내가 고친 글' }, channels: ['threads'], ai_label: false, images: [] });
  minutes(5);
  store.down = false;
  await s.tick();
  const done = (await s.overview()).posts.find((p) => p.id === post.id);
  assert.deepEqual([onPost(s), done.texts.all, done.ai_label], [[late], '내가 고친 글', true]);
  assert.match(done.note, /사진이 도착/);
});

test('콘텐츠 · 사진이 아닌 파일은 다시 보지 않고, 못 읽는 사진은 하루까지만 다시 읽는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await setup(t, { channels: ['threads'] });
  const id = await photoJob(s);
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  t.mock.timers.tick(60 * 1000);
  // 이름은 jpg지만 사진이 아닌 파일
  const store = flaky(s);
  store.down = true;
  const file = await s.picture('dots', jpeg()), { object_key: key } = s.f.sql.prepare('SELECT object_key FROM ieum_file WHERE file_id=?').get(file);
  s.f.objects.set(key, Buffer.from('사진이 아닙니다. 그림을 만들지 못했습니다.'));
  Object.assign(store, { reads: 0, down: false });
  await s.tick();
  assert.equal(store.reads, 1);
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(300 * 1000); await s.tick(); }
  assert.deepEqual([store.reads, onPost(s)], [1, []]);

  // 읽지 못하는 사진: 하루 동안은 점검마다 다시 읽고, 그 뒤에는 그만둔다.
  await redo(s);
  store.down = true;
  await s.picture('dots', jpeg());
  store.reads = 0;
  for (let i = 0; i < 4; i++) { t.mock.timers.tick(6 * 3600 * 1000 - 1000); await s.tick(); }
  assert.equal(store.reads, 4);
  t.mock.timers.tick(3600 * 1000);
  await s.tick();
  assert.equal(store.reads, 5);
  store.down = false;
  for (let i = 0; i < 3; i++) { t.mock.timers.tick(300 * 1000); await s.tick(); }
  assert.deepEqual([store.reads, onPost(s)], [5, []]);
});

test('콘텐츠 · 승인 없이 올리기여도 아직 못 읽은 사진이 있으면 사진 없이 올리지 않고 내가 확인한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await setup(t, { channels: ['threads'], rule: { mode: 'auto' } });
  const id = await photoJob(s), store = flaky(s);
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  await s.check(id);
  t.mock.timers.tick(60 * 1000);
  store.down = true;
  await s.picture('dots', jpeg());
  await s.as('pickle', 'ieum_post')({ op: 'get', id });
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  let [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, s.meta.posts.length], ['review', 0]);
  assert.match(post.note, /아직 읽지 못한 사진/);
  store.down = false;
  t.mock.timers.tick(300 * 1000);
  await s.tick();
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.images.length, s.meta.posts.length], ['review', 1, 0]);
});

// 2026-12-28(월) 09:00 한국 시간 글을 하루 전부터 만든다.
const slot = Date.UTC(2026, 11, 28) / 1000, day = 86400;
const repeat = { days: [0, 1, 2, 3, 4, 5, 6], time: '09:00', lead: 24 };
// 휴대폰 알림을 켜고, 글을 시작하지 못했다는 알림만 모은다.
const phone = async (s) => {
  await s.f.api('/api/push', { action: 'subscribe', endpoint: 'https://fcm.googleapis.com/fcm/send/abcdefghijkl', roles: ['grok'] });
  const sent = [], real = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (!String(url).startsWith('https://fcm.')) return real(url, opts);
    sent.push({ ...s.f.sql.prepare('SELECT title,body FROM ieum_push_note').get() });
    return new Response(null, { status: 201 });
  };
  return () => sent.filter((x) => /시작하지 못했습니다/.test(x.title));
};

test('콘텐츠 · 글을 시작하지 못하면 풀리는 대로 같은 시각의 글을 하나만 만들고, 이유는 낮에 한 번만 알린다', async (t) => {
  const at = (seconds) => t.mock.timers.setTime((slot + seconds) * 1000);
  t.mock.timers.enable({ apis: ['Date'], now: (slot - 2 * day - 3600) * 1000 });
  const s = await setup(t, { roles: ['pickle'], channels: ['threads'], rule: { repeat } }), told = await phone(s);
  const made = () => s.f.sql.prepare("SELECT json_extract(body,'$.publish_at') AS at FROM ieum_content ORDER BY id").all().map((x) => x.at);
  // 바로 앞 날 글은 여기서 보지 않는다.
  s.f.sql.prepare('UPDATE ieum_content_rule SET next_at=?').run(slot);
  // 연결된 비서가 없다. 밤에는 알리지 않는다.
  s.f.sql.prepare("UPDATE ieum_content_rule SET body=json_set(body,'$.repeat.lead',48)").run();
  at(-day - 6 * 3600);
  await s.tick();
  let { rule } = await s.overview();
  assert.deepEqual([made(), rule.next_at, told().length], [[], slot, 0]);
  assert.match(rule.problem, /09:00 게시분: .*비서가 없습니다/);
  at(-day + 60);
  for (let i = 0; i < 3; i++) { await s.tick(); t.mock.timers.tick(300 * 1000); }
  assert.equal(told().length, 1);
  assert.match(told()[0].body, /09:00 게시분: .*비서가 없습니다[\s\S]*다시/);
  // 비서를 연결하면 다음 점검에서 같은 시각의 글이 하나만 생긴다.
  await s.f.api('/api/key', { role: 'muse' });
  await Promise.all([s.tick(), s.tick()]);
  await s.tick();
  ({ rule } = await s.overview());
  assert.deepEqual([made(), rule.problem, rule.next_at], [[slot, slot + day], null, slot + 2 * day], '이어서 다음 날 글도 하나');
  assert.deepEqual([s.f.sql.prepare('SELECT count(*) AS n FROM ieum_plan_request').get().n, told().length], [2, 1]);
});

test('콘텐츠 · 쌓인 글 3건으로 쉬던 글도 하나를 치우면 이어서 만들고, 그사이 설정을 바꿨으면 바꾼 설정을 따른다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: (slot - day - 3600) * 1000 });
  const s = await setup(t, { channels: ['threads'], rule: { repeat } });
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await s.content(start())).id);
  t.mock.timers.setTime((slot - day + 60) * 1000);
  await s.tick();
  let view = await s.overview();
  assert.deepEqual([view.contents.length, view.rule.next_at], [3, slot]);
  assert.match(view.rule.problem, /3건/);
  await s.content({ action: 'drop', id: ids[0] });
  await s.tick();
  await s.tick();
  view = await s.overview();
  assert.deepEqual([view.contents.length, view.contents.filter((c) => c.publish_at === slot).length, view.rule.problem, view.rule.next_at], [3, 1, null, slot + day]);

  // 실패를 적으려는 순간 내가 반복을 끄면 꺼진 그대로다.
  t.mock.timers.setTime((slot + 60) * 1000);
  s.between(/^SELECT count\(\*\) AS n,/, () => s.f.sql.prepare("UPDATE ieum_content_rule SET body=json_set(body,'$.repeat',NULL),next_at=NULL,problem=NULL").run());
  await s.tick();
  assert.deepEqual([(await s.overview()).rule.next_at, (await s.overview()).rule.problem], [null, null]);
});

test('콘텐츠 · 게시 3시간 전이 지나면 그 글은 그만두고, 알림은 처음부터 끝까지 한 번이다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: (slot - day - 3600) * 1000 });
  const s = await setup(t, { roles: ['pickle'], channels: ['threads'], rule: { repeat } }), told = await phone(s);
  const go = async (seconds) => { t.mock.timers.setTime((slot + seconds) * 1000); await s.tick(); return (await s.overview()).rule; };
  for (const left of [day - 60, day / 2, 4 * 3600]) assert.equal((await go(-left)).next_at, slot, '3시간 전까지는 이번 차례');
  assert.equal(told().length, 1);
  let rule = await go(-3 * 3600 + 60);
  assert.equal(rule.next_at, slot + day);
  assert.match(rule.problem, /09:00 게시분: /, '이유는 남는다');
  await s.f.api('/api/key', { role: 'muse' });
  rule = await go(-2 * 3600);
  await go(-60);
  assert.equal((await s.overview()).contents.length, 0, '늦게 풀려도 이번 글은 만들지 않는다');
  assert.equal(told().length, 1);
  // 다음 날 글은 제때 새로 시작한다.
  rule = await go(60);
  const { contents } = await s.overview();
  assert.deepEqual([contents.map((c) => c.publish_at), rule.problem, told().length], [[slot + day], null, 1]);
});

test('콘텐츠 · 배정 요청까지 적고 끊긴 글도 다시 시작하면 하나로 이어진다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: (slot - day - 3600) * 1000 });
  const s = await setup(t, { channels: ['threads'], rule: { repeat } });
  t.mock.timers.setTime((slot - day + 60) * 1000);
  s.between(/^SELECT \* FROM ieum_plan_request WHERE owner=\? AND request_id=\?/, () => { throw Error('database is busy'); });
  await s.tick();
  assert.match((await s.overview()).rule.problem, /만들지 못했습니다/);
  await s.tick();
  const { contents, rule } = await s.overview();
  assert.deepEqual([contents.map((c) => c.publish_at), rule.problem], [[slot], null]);
  assert.equal(s.f.sql.prepare('SELECT count(*) AS n FROM ieum_plan_request').get().n, 1);
});

test('콘텐츠 · 비서가 적어 보낸 담당표와 마감은 업무에 저장하지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const plan = (await s.f.api('/api/pickleplan', { action: 'list' })).plans[0];
  const { id } = await s.f.api('/role-api/jobs', { plan_id: plan.id, request_id: plan.request_id, roles: ['dots', 'muse'], team, deadline: 1 }, await s.f.browser('pickle'));
  const { flow } = jobRow(s, id);
  // 이음이 정한 담당표만 남는다.
  assert.deepEqual([flow.sequence, flow.team, 'deadline' in flow], [['muse', 'dots', 'pickle'], { plan: 'muse', write: 'muse', check: 'dots' }, false]);
});

// ── 겹치는 순간: 어느 자리에 끼워 넣어도 사람이 쓴 글과 담당이 어긋나지 않는다 ─────────────
const lastPost = (s) => {
  const p = s.f.sql.prepare('SELECT * FROM ieum_post ORDER BY id DESC LIMIT 1').get();
  return p && { id: p.id, status: p.status, author: p.author, version: p.version, text: JSON.parse(p.texts).all };
};
const lastContent = (s) => s.f.sql.prepare('SELECT * FROM ieum_content ORDER BY id DESC LIMIT 1').get();
const lastJob = (s) => s.f.sql.prepare('SELECT max(id) AS id FROM ieum_job').get().id;
// 끝나지도 닫히지도 않은 업무 가운데, 꺼진 비서를 기다리는 것
const stuck = (s) => s.f.sql.prepare('SELECT * FROM ieum_job WHERE final IS NULL AND closed_at IS NULL').all()
  .filter((j) => s.f.sql.prepare('SELECT role FROM ieum_role_switch WHERE enabled=0').all().some(({ role }) => JSON.parse(j.roles).includes(role) && !j[role])).map((j) => j.id);
const refusedOr = (x, pattern = /409/) => { if (x instanceof Error) assert.match(x.message, pattern); return !(x instanceof Error); };

test('콘텐츠 · 고쳐 달라고 하는 순간 점검이 돌아도 내가 고친 글이 옛 글로 돌아가지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const id = await s.toReview({ photo: null }), mine = '내가 직접 고친 글';
  const { id: post, version } = (await s.overview()).posts[0];
  await s.content({ action: 'save', id: post, version, texts: { all: mine }, channels: ['threads'], ai_label: false });
  const asks = {
    '고쳐 달라기': () => s.content({ action: 'revise', id: post, version: version + 1, feedback: '더 짧게' }),
    '업무함의 수정 요청': () => s.f.api('/api/review', { id, action: 'followup', feedback: '더 짧게', roles: ['muse'] }),
  };
  const check = async (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    const child = lastJob(s), now = lastPost(s);
    assert.ok(child > id);
    assert.deepEqual([now.text, now.author, now.status, lastContent(s).job_id], [mine, 'draft', 'uploaded', child]);
    // 뮤즈가 도구로 올리지 않고 제출만 해도 새 글이 승인할 글이 된다.
    if (r.nth % 5 !== 1) return;
    await s.step('muse', child, { text: '뮤즈가 새로 낸 글' });
    await s.step('pickle', child, { text: '확인' });
    await s.tick();
    assert.deepEqual([lastPost(s).text, lastPost(s).status], ['뮤즈가 새로 낸 글', 'review']);
  };
  for (const ask of Object.values(asks)) {
    assert.ok(await everyStep(s.f, ask, s.tick, check) > 5);
    assert.ok(await everyStep(s.f, s.tick, ask, check) > 3);
  }
});

test('콘텐츠 · 제출만 한 글로 발행안을 만드는 순간 피클이 고치거나 되돌리면 그쪽을 따른다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const { id } = await s.assign({ old: true, roles: ['muse'] });
  await s.step('muse', id, { text: '뮤즈가 제출한 글' });
  s.f.sql.exec('DELETE FROM ieum_post'); // 제출은 했고 발행안은 아직 없는 때
  const { version } = await s.flowOf(id), fixed = '피클이 바로잡은 글';
  // 피클이 바로잡은 글: 성공했다고 답했으면 그 글이 남는다. 이음이 먼저 만들었으면 거절해 알린다.
  const fix = () => s.f.api('/api/v2/tools/ieum_post', { op: 'upload', id, text: fixed }, s.bearer('pickle'));
  const kept = (said) => assert.deepEqual([lastPost(s).text, lastPost(s).author], refusedOr(said) ? [fixed, 'pickle'] : ['뮤즈가 제출한 글', 'submitted']);
  assert.ok(await everyStep(s.f, s.tick, fix, (r) => kept(r.other)) > 3);
  assert.ok(await everyStep(s.f, fix, s.tick, (r) => kept(r.act)) > 3);
  // 되돌리기: 다시 제출한 글이 승인할 글이 된다.
  const back = () => s.f.api('/api/v2/tools/ieum_finalize', { id, version, action: 'return', target: 'muse', text: '더 짧게' }, s.bearer('pickle'));
  const again = async (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    assert.ok(!lastPost(s) || lastPost(s).author === 'draft', '되돌린 글은 다시 쓸 글이다');
    if (r.nth % 4 !== 1) return;
    await s.step('muse', id, { text: '다시 쓴 글' });
    await s.step('pickle', id, { text: '확인' });
    await s.tick();
    assert.deepEqual([lastPost(s).text, lastPost(s).status], ['다시 쓴 글', 'review']);
  };
  assert.ok(await everyStep(s.f, s.tick, back, again) > 3);
  assert.ok(await everyStep(s.f, back, s.tick, again) > 3);
});

test('콘텐츠 · 되돌리는 순간 다시 올린 글은 되돌린 글로 표시하지 않고, 고치는 중인 글은 승인할 글로 보이지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const { id } = await s.assign({ roles: ['muse'] });
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  await s.step('muse', id, { text });
  await s.check(id);
  const { version } = await s.flowOf(id);
  const back = () => s.f.api('/api/v2/tools/ieum_finalize', { id, version, action: 'return', target: 'muse', text: '더 짧게' }, s.bearer('pickle'));
  const upload = () => s.f.api('/api/v2/tools/ieum_post', { op: 'upload', id, text: '다시 올린 글' }, s.bearer('muse'));
  const check = ({ act, other }, first = act, second = other) => {
    if (first instanceof Error) throw first;
    assert.deepEqual([lastPost(s).text, lastPost(s).author], refusedOr(second) ? ['다시 올린 글', 'muse'] : [text, 'draft']);
  };
  assert.ok(await everyStep(s.f, back, upload, check) > 3);
  assert.ok(await everyStep(s.f, upload, back, (r) => check(r, r.other, r.act)) > 0);

  // 피클이 보고한 뒤 점검이 ‘승인할 글’로 넘기는 순간 업무함에서 수정을 요청한다.
  await s.step('pickle', id, { text: '확인' });
  s.f.sql.exec("UPDATE ieum_post SET status='uploaded'");
  const ask = () => s.f.api('/api/review', { id, action: 'followup', feedback: '더 짧게', roles: ['muse'] });
  const fixing = (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    assert.deepEqual([lastPost(s).status, lastPost(s).author, lastContent(s).job_id], ['uploaded', 'draft', lastJob(s)]);
  };
  assert.ok(await everyStep(s.f, s.tick, ask, fixing) > 3);
  assert.ok(await everyStep(s.f, ask, s.tick, fixing) > 3);
});

test('콘텐츠 · 글을 고쳐 올리는 순간 사진만 붙었으면 거절하지 않고 새 글과 사진을 함께 남긴다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  const id = await photoJob(s, true), store = flaky(s), upload = (role, words) => s.f.api('/api/v2/tools/ieum_post', { op: 'upload', id, text: words }, s.bearer(role));
  await upload('muse', '첫 글');
  store.down = true;
  const file = await s.picture('dots', jpeg());
  store.down = false;
  const both = (role) => async (r) => {
    for (const x of [r.act, r.other]) if (x instanceof Error) throw x;
    await s.tick();
    assert.deepEqual([lastPost(s).text, lastPost(s).author, onPost(s)], ['고친 글', role, [file]]);
  };
  for (const role of ['muse', 'pickle']) {
    if (role === 'pickle') await s.step('muse', id, { text: '첫 글' }), s.f.sql.exec('DELETE FROM ieum_post_image'), s.f.sql.exec('UPDATE ieum_post SET updated_at=created_at');
    const act = () => upload(role, '고친 글');
    assert.deepEqual(onPost(s), [], '사진은 아직 붙지 않았다');
    assert.ok(await everyStep(s.f, act, s.tick, both(role)) > 5);
    assert.ok(await everyStep(s.f, s.tick, act, both(role)) > 5);
  }
  // 글이 바뀐 것이면 지금처럼 거절한다.
  overlap(s.f.env.DB, /^UPDATE ieum_post SET texts=/, () => upload('pickle', '먼저 고친 글'));
  assert.match(await s.f.denied('/api/v2/tools/ieum_post', { op: 'upload', id, text: '나중에 고친 글' }, s.bearer('pickle'), 409), /방금 다른 곳에서/);
  assert.equal(lastPost(s).text, '먼저 고친 글');
});

test('콘텐츠 · 못 읽은 사진을 내가 결과물에서 확인해도 다음 점검에서 붙고, 내가 뺀 사진은 확인해도 되살아나지 않는다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const s = await setup(t, { channels: ['threads'] });
  const id = await photoJob(s), store = flaky(s), minutes = (n) => t.mock.timers.tick(n * 60 * 1000);
  const confirm = () => s.f.api('/api/deliverables', { action: 'confirm', deliverable_id: s.f.sql.prepare("SELECT max(id) AS id FROM ieum_deliverable WHERE kind='image'").get().id });
  await s.as('muse', 'ieum_post')({ op: 'upload', id, text });
  minutes(1);
  store.down = true;
  const file = await s.picture('dots', jpeg());
  await confirm();
  minutes(5);
  await s.tick();
  assert.deepEqual(onPost(s), []);
  store.down = false;
  for (let i = 0; i < 3; i++) { minutes(5); await s.tick(); }
  assert.deepEqual([onPost(s), lastPost(s).version], [[file], 2], '한 번만 붙는다');
  await s.step('muse', id, { text });
  await s.check(id);
  await s.step('pickle', id, { text: '확인' });
  await s.tick();
  const [post] = (await s.overview()).posts;
  await s.content({ action: 'save', id: post.id, version: post.version, texts: { all: text }, channels: ['threads'], ai_label: false, images: [] });
  minutes(5);
  await confirm();
  for (let i = 0; i < 2; i++) { minutes(5); await s.tick(); }
  assert.deepEqual(onPost(s), []);
});

test('콘텐츠 · 고쳐 달라고 하는 순간 뮤즈를 꺼도 꺼진 뮤즈를 기다리는 업무가 남지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const id = await s.toReview({ photo: null }), { id: post, version } = (await s.overview()).posts[0];
  const ask = () => s.content({ action: 'revise', id: post, version, feedback: '더 짧게' }), off = () => turn(s, 'muse', false);
  const check = (r, asked = r.act, turned = r.other) => {
    if (turned instanceof Error) throw turned;
    assert.deepEqual(stuck(s), []);
    // 새 업무가 생겼으면 콘텐츠도 그 업무를 가리키고, 거절했으면 글은 승인할 글 그대로다.
    if (refusedOr(asked, /뮤즈/)) assert.deepEqual([lastContent(s).job_id, lastPost(s).status], [asked.job_id, 'uploaded']);
    else assert.deepEqual([lastJob(s), lastContent(s).job_id, lastPost(s).status, lastPost(s).text], [id, id, 'review', text]);
  };
  assert.ok(await everyStep(s.f, ask, off, check) > 5);
  assert.ok(await everyStep(s.f, off, ask, (r) => check(r, r.other, r.act)) > 3);
});

test('콘텐츠 · 피클이 배정하는 순간 그만둬도 열린 업무가 남지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const { id } = lastContent(s), open = () => s.f.sql.prepare('SELECT id FROM ieum_job WHERE closed_at IS NULL').all();
  const { plans: [plan] } = await s.f.api('/api/pickleplan', { action: 'list' });
  const assign = () => s.f.api('/api/v2/tools/ieum_create', { plan_id: plan.id, request_id: plan.request_id, title: plan.title, source: plan.source, roles: ['dots', 'muse'] }, s.bearer('pickle'));
  const drop = () => s.content({ action: 'drop', id });
  const check = (r, made = r.act, dropped = r.other) => {
    if (dropped instanceof Error) throw dropped;
    refusedOr(made, /취소한 배정 요청|찾을 수 없/);
    assert.ok(lastContent(s).cancelled_at);
    assert.deepEqual(open(), []);
  };
  assert.ok(await everyStep(s.f, assign, drop, check) > 5);
  assert.ok(await everyStep(s.f, drop, assign, (r) => check(r, r.other, r.act)) > 1);
});

test('콘텐츠 · 고쳐 달라고 하는 순간 그 글을 버리거나 그만둬도 주인 없는 업무가 남지 않는다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  const id = await s.toReview({ photo: null }), { id: post, version, content_id } = (await s.overview()).posts[0];
  const ask = () => s.content({ action: 'revise', id: post, version, feedback: '더 짧게' });
  const waits = () => s.f.sql.prepare('SELECT id FROM ieum_job WHERE final IS NULL AND closed_at IS NULL').all();
  // 버리기는 고치는 중인 글에는 쓸 수 없다(거절되면 새 업무가 콘텐츠와 이어져 있다).
  for (const action of ['drop', 'remove']) {
    const gone = () => s.content({ action, id: action === 'drop' ? content_id : post });
    const check = (r, asked = r.act, dropped = r.other) => {
      refusedOr(asked);
      if (refusedOr(dropped)) assert.deepEqual([waits(), lastPost(s).status, !!lastContent(s).cancelled_at], [[], 'cancelled', true]);
      else assert.deepEqual([lastContent(s).job_id, lastPost(s).status, lastContent(s).cancelled_at], [asked.job_id, 'uploaded', null]);
      assert.ok(lastJob(s) === id || lastContent(s).job_id === lastJob(s));
      // 버리면서 닫은 업무를 거절한 요청이 다시 열어 두지 않는다.
      if (action === 'remove' && refusedOr(dropped)) assert.equal(s.f.sql.prepare('SELECT count(*) AS n FROM ieum_job WHERE closed_at IS NULL').get().n, 0);
    };
    assert.ok(await everyStep(s.f, ask, gone, check) > 5);
    assert.ok(await everyStep(s.f, gone, ask, (r) => check(r, r.other, r.act)) > 1);
  }
});

// ── 요일 글: 다시 해 보는 중인 글을 잃지 않는다 ──────────────────────────
const slots = (s) => s.f.sql.prepare("SELECT json_extract(body,'$.publish_at') AS at FROM ieum_content WHERE cancelled_at IS NULL AND request_id LIKE 'content-%' ORDER BY 1").all().map((x) => x.at);

test('콘텐츠 · 다시 해 보는 중에 말투만 고쳐 저장해도 그 요일 글과 이유가 남고, 요일이나 시각을 바꾸면 새로 정한다', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: (slot - day - 3600) * 1000 });
  const s = await setup(t, { roles: ['muse', 'pickle'], channels: ['threads'], rule: { repeat } }), save = (changes) => s.content({ action: 'rule', ...about, channels: ['threads'], repeat, ...changes });
  const rule = async () => { const { rule: r } = await s.overview(); return [r.next_at, r.problem && /게시분: .*비서가 없습니다/.test(r.problem)]; };
  await turn(s, 'muse', false);
  t.mock.timers.setTime((slot - day + 60) * 1000);
  await s.tick();
  assert.deepEqual(await rule(), [slot, true]);
  await save({ tone: '담백하게' });
  assert.deepEqual(await rule(), [slot, true]);
  // 시작을 해 보는 순간 말투를 저장해도 같다.
  s.between(/^SELECT count\(\*\) AS n,/, () => s.f.sql.prepare("UPDATE ieum_content_rule SET body=json_set(body,'$.tone','더 담백하게')").run());
  await s.tick();
  assert.deepEqual(await rule(), [slot, true]);
  await turn(s, 'muse', true);
  await s.tick();
  assert.deepEqual([slots(s), await rule()], [[slot], [slot + day, null]]);
  await save({ repeat: { ...repeat, time: '10:00' } });
  assert.deepEqual(await rule(), [slot + 3600, null]);
  // 이미 넘어간 글의 이유는 지금처럼 저장하면 지워진다.
  s.f.sql.prepare('UPDATE ieum_content_rule SET problem=?').run('12. 1. (화) 09:00 게시분: 뮤즈가 꺼져 있습니다.');
  await save({ repeat: { ...repeat, time: '10:00' }, tone: '짧게' });
  assert.equal((await rule())[1], null);
  await save({ repeat: null });
  assert.deepEqual(await rule(), [null, null]);
});

test('콘텐츠 · 두 점검이 이틀치 글을 하나씩 잡고 함께 실패해도 풀리면 이틀치가 모두 생긴다', async (t) => {
  for (const order of [[0, 1], [1, 0]]) {
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ['Date'], now: (slot - 3 * day) * 1000 });
    const s = await setup(t, { roles: ['muse', 'pickle'], channels: ['threads'], rule: { repeat: { ...repeat, lead: 48 } } });
    s.f.sql.prepare('UPDATE ieum_content_rule SET next_at=?').run(slot);
    await turn(s, 'muse', false);
    t.mock.timers.setTime((slot - day + 60) * 1000);
    // 두 점검을 ‘기다리는 콘텐츠 세기’에서 멈춘다. 앞은 월요일, 뒤는 화요일 글을 잡고 있다.
    const db = s.f.env.DB, { prepare } = db, waits = [], until = async (n) => { while (waits.length < n) await new Promise((go) => setImmediate(go)); };
    db.prepare = (sql) => !/^SELECT count\(\*\) AS n,/.test(sql.trim()) ? prepare(sql)
      : { bind: (...args) => ({ first: () => new Promise((go) => waits.push(() => go(prepare(sql).bind(...args).first()))) }) };
    const ticks = [s.tick()];
    await until(1);
    ticks.push(s.tick());
    await until(2);
    db.prepare = prepare;
    for (const i of order) { waits[i](); await ticks[i]; }
    const { rule } = await s.overview();
    assert.equal(rule.next_at, slot);
    assert.ok(rule.problem.startsWith('12. 28.'), '가장 앞선 글의 이유를 보여 준다: ' + rule.problem);
    await turn(s, 'muse', true);
    for (let i = 0; i < 3; i++) await s.tick();
    assert.deepEqual(slots(s), [slot, slot + day], order.join());
  }
});

test('콘텐츠 · 배정 요청까지 보내고 끊긴 글은 기다리는 글이 2건이든 3건이든 자기를 세지 않고 이어 간다', async (t) => {
  for (const waiting of [2, 3]) {
    t.mock.timers.reset();
    t.mock.timers.enable({ apis: ['Date'], now: (slot - day - 3600) * 1000 });
    const s = await setup(t, { channels: ['threads'], rule: { repeat } });
    for (let i = 0; i < 2; i++) await s.content(start());
    t.mock.timers.setTime((slot - day + 60) * 1000);
    s.between(/^SELECT \* FROM ieum_plan_request WHERE owner=\? AND request_id=\?/, () => { throw Error('database is busy'); });
    await s.tick();
    assert.match((await s.overview()).rule.problem, /만들지 못했습니다/);
    if (waiting === 3) await s.content(start());
    await s.tick();
    const { rule } = await s.overview();
    assert.deepEqual([slots(s), rule.problem, rule.next_at], [[slot], null, slot + day]);
  }
});

// 저장소 하루 한도를 흉내 낸다: 올리려고 글을 읽는 문장에만 한도 오류를 낸다(다른 문장은 그대로 된다).
// 예) const down = storageRests(t, s); await down(() => s.tick());
function storageRests(t, s) {
  const db = s.f.env.DB, prepare = db.prepare;
  let on = false;
  db.prepare = (query) => {
    if (on && /^SELECT \* FROM ieum_post WHERE id=\?$/.test(query.trim())) throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit. Upgrade to a paid plan or wait until tomorrow (midnight UTC) to continue.");
    return prepare.call(db, query);
  };
  t.after(() => { db.prepare = prepare; });
  return async (work) => { on = true; try { return await work(); } finally { on = false; } };
}

test('콘텐츠 · 저장소가 쉬어 올리지 못한 것은 게시 실패로 세지 않고, 저장소가 열리면 이어서 올린다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const real = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: real });
  const at = Math.floor(real / 1000) + 3600;
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: at });
  const down = storageRests(t, s);
  // 네 번 실패하면 ‘올리지 못함’이 되던 자리. 여섯 번 걸려도 기다리는 글로 남는다.
  for (let i = 1; i <= 6; i++) {
    t.mock.timers.setTime((at + i * 1800) * 1000);
    await down(() => s.tick());
  }
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets[0].status], ['scheduled', 'wait']);
  assert.match(post.targets[0].error, /저장소가 쉬는 중/);
  assert.doesNotMatch(post.targets[0].error, /D1_ERROR|exceeded/);
  assert.equal(s.f.sql.prepare('SELECT attempts FROM ieum_post_target WHERE post_id=?').get(post.id).attempts, 0, '실패 횟수에 넣지 않는다');
  assert.equal(s.meta.posts.length, 0);
  t.mock.timers.setTime((at + 7 * 1800) * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 1, '저장소가 열리면 올린다');
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets[0].status], ['done', 'done']);
});

test('콘텐츠 · 저장소가 쉬어 하루 넘게 밀린 글은 저절로 늦게 올리지 않고, 까닭과 ‘지금 올리기’를 알려 준다', async (t) => {
  const s = await setup(t, { channels: ['threads'] });
  await s.content(start());
  await s.toReview({ photo: null });
  const real = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now: real });
  const at = Math.floor(real / 1000) + 3600;
  let [post] = (await s.overview()).posts;
  await s.content({ action: 'approve', id: post.id, version: post.version, publish_at: at });
  const down = storageRests(t, s);
  t.mock.timers.setTime((at + 60) * 1000);
  await down(() => s.tick());
  t.mock.timers.setTime((at + 2 * 86400) * 1000);
  await s.tick();
  assert.equal(s.meta.posts.length, 0, '하루 넘게 지난 글은 저절로 올리지 않는다');
  [post] = (await s.overview()).posts;
  assert.deepEqual([post.status, post.targets[0].status], ['failed', 'failed']);
  assert.match(post.targets[0].error, /저장소가 쉬어서.*하루 넘게.*지금 올리기/);
  await s.content({ action: 'retry', id: post.id, channel: 'threads' });
  await s.tick();
  assert.equal(s.meta.posts.length, 1);
});
