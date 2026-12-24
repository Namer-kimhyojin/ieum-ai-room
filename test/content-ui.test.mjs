// 콘텐츠 화면: 무엇이 보이고, 단추가 무엇을 보내는지. 브라우저 대신 글자로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const now = 1766534400;
const limits = { instagram: { text: 2200, hint: '사진 1~10장' }, threads: { text: 500, hint: '글 500자 이하' }, facebook: { text: 5000, hint: '글 5,000자 이하' } };
const names = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', owner: '관리자' };
const account = (channel, extra = {}) => ({ channel, name: { instagram: '인스타그램', threads: '쓰레드', facebook: '페이스북 페이지' }[channel], account: 'bakery', connected: true, problem: null,
  choose: false, pick: channel === 'facebook', pending: false, client: true, paste: channel !== 'facebook', token: true, redirect_uri: 'https://room.example/api/social/' + channel + '/callback', ...extra });
const good = { problems: [], convert: false };
const post = (extra = {}) => ({ id: 5, content_id: 2, job_id: 9, title: '콘텐츠 · 소금빵', status: 'review', author: 'muse', version: 3, texts: { all: '오늘 구운 소금빵' }, channels: ['instagram', 'threads'],
  images: [{ id: 71, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null }], ai_label: true, note: null, checked: '확인했습니다.',
  checks: { instagram: good, threads: good, facebook: good }, publish_at: null, approved_by: null, targets: [], ...extra });
const target = (channel, status, extra = {}) => ({ channel, status, url: null, error: null, done_at: null, next_at: now, reaction: null, ...extra });
const rule = { about: '동네 빵집', audience: '', tone: '', avoid: '', topics: '', channels: ['instagram', 'threads'], mode: 'review', repeat: null, next_at: null, problem: null };
const view = (extra = {}) => ({ now, accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c)), key_ready: true, limits, rule, missing: [], contents: [], posts: [], ...extra });

function screen(v, { hash = '#content', replies = {}, state = {}, owner = true } = {}) {
  const calls = [], toasts = [], went = [];
  const ctx = {
    DEMO: false, mode: 'content', state, names, console, Intl, Date, Math, Number, URLSearchParams, TextEncoder, crypto: { randomUUID: () => 'req-1' },
    location: { hash, pathname: '/room', search: '', assign: (u) => went.push(u) }, history: { replaceState() {} },
    isOwner: () => owner, now: () => now, icon: (n) => `<svg data-icon="${n}"></svg>`, avatar: (r) => `<i class="avatar ${r}"></i>`,
    h: (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    api: async (path, body) => {
      calls.push(JSON.parse(JSON.stringify(body)));
      const reply = replies[body.op ?? body.action];
      if (typeof reply === 'function') return reply(body);
      return body.action === 'overview' ? v : reply ?? { ok: true, version: 4 };
    },
    toast: (s) => toasts.push(s), error() {}, setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    document: { hidden: false, activeElement: null, getElementById: () => null, querySelector: () => null },
  };
  runInNewContext(readFileSync('ui/rich.js', 'utf8') + readFileSync('ui/content.js', 'utf8') + `\nthis.ui={contentPage,contentPaint,contentHint,contentGuide,contentClick,contentApprove,contentDraft,contentLength,contentLoad,contentStamp,contentLocal,contentWait,contentInput,contentFiles,contentSubmit,contentPost,contentSay,contentUploaded,contentUnsaved,contentEnter};
    contentJpeg = async (blob) => blob;
    this.set=(v)=>{contentView=v};`, ctx);
  ctx.set(v);
  return { ctx, calls, toasts, went, page: () => ctx.ui.contentPage(), ...ctx.ui };
}
const button = (what, data = {}, id = 5) => ({ dataset: { ct: what, ...data }, textContent: what, closest: (s) => (s === '[data-post]' ? { dataset: { post: String(id) } } : null) });

test('콘텐츠 화면 · 준비가 덜 되면 할 일만 보여 주고, 끝나면 맡기기 칸을 보여 준다', () => {
  const first = screen(view({ accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, { connected: false })), rule: null, missing: ['muse'] })).page();
  assert.match(first, /시작 준비[\s\S]*게시 계정 연결[\s\S]*#content-accounts[\s\S]*계정 소개와 말투 적기[\s\S]*뮤즈 연결[\s\S]*#operations-muse/);
  assert.doesNotMatch(first, /피클에게 맡기기/);
  const ready = screen(view()).page();
  assert.doesNotMatch(ready, /시작 준비/);
  assert.match(ready, /data-ct-form="start"[\s\S]*피클에게 맡기기/);
});

test('콘텐츠 화면 · 만드는 중인 글은 누구 차례인지 보인다', () => {
  const html = screen(view({ contents: [{ id: 2, title: '콘텐츠 · 식빵', job_id: 9, channels: ['threads'], mode: 'review', publish_at: null, stopped: false,
    steps: [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'dots', state: 'now', label: '조사·기획' }, { role: 'muse', state: 'next', label: '글 업로드' }, { role: 'pickle', state: 'next', label: '확인' }] }] })).page();
  assert.match(html, /<h3>식빵<\/h3>/);
  assert.match(html, /is-done[^]*피클[^]*배정[^]*is-now[^]*닷츠[^]*진행 중[^]*뮤즈[^]*글 업로드[^]*확인[^]*<b>나<\/b><span>승인/);
});

test('콘텐츠 화면 · 올릴 곳마다 상태에 맞는 단추만 보인다', () => {
  const html = (targets, status = 'failed') => screen(view({ posts: [post({ status, targets })] })).page();
  const mixed = html([target('facebook', 'done', { url: 'https://facebook.com/1' }), target('instagram', 'failed', { error: '연결이 끊겼습니다.' }), target('threads', 'check')], 'done');
  assert.match(mixed, /확인이 필요한 글/);
  assert.match(mixed, /href="https:\/\/facebook\.com\/1"[^>]*rel="noopener noreferrer"/);
  assert.match(mixed, /data-ct="retry" data-channel="instagram"/);
  assert.match(mixed, /data-ct="skip" data-channel="instagram" data-sure/);
  assert.match(mixed, /data-ct="posted" data-channel="threads"[\s\S]*data-ct="missing" data-channel="threads"/);
  assert.doesNotMatch(mixed, /data-ct="remove"/, '한 곳이라도 올라갔으면 통째로 버릴 수 없다');
  const all = html([target('instagram', 'failed')]);
  assert.match(all, /data-ct="remove"/);
  assert.doesNotMatch(all, /data-ct="skip"/);
  const booked = html([target('instagram', 'wait', { next_at: now + 9000 })], 'scheduled');
  assert.match(booked, /data-ct="hold"/);
  assert.doesNotMatch(booked, /data-ct="(retry|remove|skip|posted)"/);
  assert.doesNotMatch(html([target('instagram', 'working')], 'scheduled'), /data-ct="hold"/);
});

test('콘텐츠 화면 · 비서와 메타가 보낸 글은 화면을 바꾸지 못한다', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const html = screen(view({ posts: [
    post({ title: bad, note: bad, checked: bad, texts: { all: '</textarea>' + bad } }),
    post({ id: 6, title: bad, status: 'done', texts: { all: bad }, targets: [target('threads', 'done', { url: 'javascript:alert(1)' }), target('instagram', 'failed', { error: bad })] }),
  ], accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, { account: bad, problem: bad })) })).page();
  assert.doesNotMatch(html, /<img src=x|javascript:/);
  assert.match(html, /&lt;img src=x/);
  const accounts = screen(view({ accounts: [account('instagram', { account: bad, problem: bad })] }), { hash: '#content-accounts' }).page();
  assert.doesNotMatch(accounts, /<img src=x/);
});

test('콘텐츠 화면 · 고친 글은 저장한 뒤 그 버전으로 승인하고, 지난 시각은 막는다', async () => {
  const p = post(), s = screen(view({ posts: [p] }));
  const d = s.contentDraft(p);
  await s.contentApprove(p, d);
  assert.deepEqual(s.calls, [{ action: 'approve', id: 5, version: 3 }], '고치지 않았으면 저장 없이 승인한다');
  s.calls.length = 0;
  Object.assign(d, { dirty: true, at: s.contentLocal(now + 7200) });
  d.texts.all = '고친 글';
  await s.contentApprove(p, d);
  assert.deepEqual(s.calls.map((x) => [x.action, x.version]), [['save', 3], ['approve', 4]]);
  assert.equal(s.calls[0].texts.all, '고친 글');
  assert.equal(s.calls[1].publish_at, now + 7200);
  s.calls.length = 0;
  d.at = s.contentLocal(now - 7200);
  await assert.rejects(() => s.contentApprove(p, d), /지난 시각/);
  assert.deepEqual(s.calls, []);
});

test('콘텐츠 화면 · 되돌릴 수 없는 단추는 두 번 눌러야 하고, 맞는 요청을 보낸다', async () => {
  for (const [what, data, sent] of [
    ['remove', { sure: '정말 버리기' }, { action: 'remove', id: 5 }],
    ['skip', { sure: '정말 올리지 않기', channel: 'threads' }, { action: 'skip', id: 5, channel: 'threads' }],
    ['off', { sure: '정말 해제', channel: 'threads' }, { action: 'account', channel: 'threads', op: 'off' }],
    ['retry', { channel: 'threads' }, { action: 'retry', id: 5, channel: 'threads' }],
    ['posted', { channel: 'threads' }, { action: 'resolve', id: 5, channel: 'threads', posted: true }],
    ['missing', { channel: 'threads' }, { action: 'resolve', id: 5, channel: 'threads', posted: false }],
    ['hold', {}, { action: 'hold', id: 5 }],
  ]) {
    const s = screen(view({ posts: [post({ status: 'done', targets: [target('threads', 'failed')] })] })), b = button(what, data);
    await s.contentClick(b);
    if (data.sure) {
      assert.deepEqual(s.calls, [], what + '은 한 번 더 묻는다');
      assert.equal(b.textContent, data.sure);
      await s.contentClick(b);
    }
    assert.deepEqual(s.calls[0], sent);
    assert.equal(s.calls.at(-1).action, 'overview', '끝나면 새로 읽는다');
  }
});

test('콘텐츠 화면 · 쓰레드 글자 수는 서버와 똑같이 센다', async () => {
  const server = readFileSync('worker/content.js', 'utf8'), at = server.indexOf('const contentCount =');
  const count = runInNewContext(server.slice(at, server.indexOf('const contentTextOf', at)) + ';contentCount', { TextEncoder });
  const { contentLength } = screen(view());
  for (const s of ['안녕하세요', '빵 😀🥐', '👨‍👩‍👧 가족', 'https://a.kr #빵', ''])
    for (const c of ['instagram', 'threads', 'facebook']) assert.equal(contentLength(c, s), count(c, s), c + ' ' + s);
  assert.equal(contentLength('threads', '😀'), 4);
});

test('콘텐츠 화면 · 계정마다 준비와 돌아올 주소를 보여 주고, 안내 주소가 실제로 있다', () => {
  const html = screen(view({ accounts: [account('instagram', { connected: false, client: false }), account('threads', { connected: false, client: false }), account('facebook', { connected: false, choose: true })] }), { hash: '#content-accounts' }).page();
  assert.match(html, /프로페셔널 계정[\s\S]*토큰 생성[\s\S]*name="token" type="password"/);
  assert.match(html, /Threads 앱 ID[\s\S]*https:\/\/room\.example\/api\/social\/threads\/callback/);
  assert.match(html, /페이지에만 올릴 수 있습니다[\s\S]*올릴 페이지 고르기/);
  assert.match(html, /href="\/guide\/detail#content"/);
  const app = readFileSync('ui/app.js', 'utf8');
  assert.match(app, /<section class="start-guide" id="content">/);
  assert.match(app, /\['content', '콘텐츠'\]/);
  assert.match(screen(view()).contentGuide(), /인스타그램 연결하기[\s\S]*쓰레드 연결하기[\s\S]*페이스북 연결하기/);
  assert.match(screen(view({ key_ready: false }), { hash: '#content-accounts' }).page(), /암호화 열쇠가 아직 없습니다/);
});

test('업무함 · 승인할 글이 있을 때만 소유자에게 알린다', () => {
  const hint = (content_waiting, owner = true) => screen(view(), { state: { content_waiting }, owner }).contentHint();
  assert.match(hint({ review: 2, problem: 1 }), /승인할 글 2건 · 확인이 필요한 글 1건[\s\S]*href="#content"/);
  assert.doesNotMatch(hint({ review: 0, problem: 1 }), /승인할 글/);
  assert.equal(hint(null), '');
  assert.equal(hint({ review: 1, problem: 0 }, false), '');
});

// 버전을 실제 서버처럼 따지는 작은 서버. 저장·사진·승인이 옛 버전으로 오면 거절한다.
function room({ first = post({ texts: { all: '처음 글' } }), refuse = [] } = {}) {
  const server = { post: JSON.parse(JSON.stringify(first)), published: null, before: null, serial: 100 };
  const fresh = (version) => { if (version !== server.post.version) throw Error('그사이 글이 바뀌었습니다.'); };
  const copy = () => view({ posts: [JSON.parse(JSON.stringify(server.post))] });
  const s = screen(copy(), { replies: {
    overview: copy,
    save: async (b) => {
      fresh(b.version);
      await server.before?.();
      Object.assign(server.post, { texts: b.texts, channels: b.channels, version: server.post.version + 1,
        images: b.images.map((x) => ({ ...server.post.images.find((i) => i.id === x.id), alt: x.alt })) });
      return { ok: true, version: server.post.version };
    },
    approve: (b) => {
      fresh(b.version);
      if (refuse.length) throw Error(refuse.shift());
      server.published = { texts: server.post.texts, images: server.post.images.length };
      server.post.status = 'scheduled';
      return { ok: true };
    },
  } });
  s.ctx.fetch = async (url, opts) => {
    if (!opts?.method) return { ok: true, blob: async () => 'blob' };
    const p = new URL(url, 'https://room.example').searchParams;
    fresh(Number(p.get('version')));
    await server.before?.();
    const old = server.post.images.findIndex((x) => x.id === Number(p.get('replace')));
    const image = { id: ++server.serial, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: server.post.images[old]?.alt ?? null };
    if (old >= 0) server.post.images[old] = image; else server.post.images.push(image);
    server.post.version++;
    return { ok: true, json: async () => ({ ok: true, version: server.post.version }) };
  };
  const card = { dataset: { post: '5' }, querySelector: () => ({}), querySelectorAll: () => [] };
  const type = (value, field = 'text', extra = {}) => s.contentInput({ name: '', value, dataset: { ctField: field, channel: 'all', ...extra.dataset }, closest: () => card, ...extra });
  const press = (what, data) => s.contentClick(button(what, data));
  const files = (n) => s.contentFiles({ files: Array(n).fill('사진'), closest: () => card });
  return { ...s, server, type, press, files, draft: () => s.contentDraft(s.contentPost(5)) };
}

test('콘텐츠 화면 · 발행이 거절돼도 고친 글과 사진 설명이 남고, 고쳐서 다시 누르면 올라간다', async () => {
  const r = room({ refuse: ['쓰레드: 글이 600자입니다.', '계정을 먼저 연결하세요.'],
    first: post({ texts: { all: '처음 글' }, images: [{ id: 71, mime: 'image/png', size: 1000, width: 900, height: 1600, alt: '바삭한 소금빵' }] }) });
  r.type('너무 긴 글');
  await assert.rejects(r.press('approve'), /600자/);
  assert.equal(r.draft().texts.all, '너무 긴 글');
  r.type('줄인 글');
  await assert.rejects(r.press('approve'), /연결/);
  assert.match(r.page(), /value="바삭한 소금빵"/, '사진을 바꿔 올려도 설명은 그대로 보인다');
  await r.press('save');
  await r.press('approve');
  assert.deepEqual([r.server.published.texts.all, r.server.post.images[0].alt], ['줄인 글', '바삭한 소금빵']);
});

test('콘텐츠 화면 · 사진을 올리는 동안 쓴 글은 사라지지 않고, 다 올라간 뒤에 발행한다', async () => {
  const r = room();
  let n = 0;
  r.server.before = async () => { if (n === 2) return; r.type('사진 올리며 쓴 글 ' + ++n); assert.match(r.page(), /사진 올리는 중 \d\/2/); assert.match(r.page(), /data-ct="approve" disabled/); };
  const sending = r.files(2), publishing = r.press('approve');
  await sending;
  await publishing;
  assert.deepEqual([r.server.published.texts.all, r.server.published.images], ['사진 올리며 쓴 글 2', 3]);
  assert.doesNotMatch(r.page(), /사진 올리는 중/);
});

test('콘텐츠 화면 · 저장하는 사이에 더 쓴 글도 발행할 때 빠지지 않는다', async () => {
  const r = room();
  r.type('소금빵 3,000원');
  r.server.before = () => r.type('소금빵 3,000원 (품절)');
  await r.press('save');
  r.server.before = null;
  assert.equal(r.draft().texts.all, '소금빵 3,000원 (품절)');
  await r.press('approve');
  assert.equal(r.server.published.texts.all, '소금빵 3,000원 (품절)');
});

test('콘텐츠 화면 · 고치는 사이 다른 곳에서 바뀌면 내 글을 두고 알려 주며, 바뀐 글로 바꿀 수도 있다', async () => {
  const r = room();
  r.type('내가 고친 글');
  Object.assign(r.server.post, { version: 9, texts: { all: '뮤즈가 다시 올린 글' } });
  await r.contentLoad();
  assert.match(r.page(), /그사이 글이나 사진이 바뀌었습니다[\s\S]*내가 고친 글/);
  await r.press('reset');
  assert.match(r.page(), /뮤즈가 다시 올린 글/);
  assert.doesNotMatch(r.page(), /그사이 글이나|내가 고친 글/);
  // 저절로 새로 읽었지만 쓰는 중이라 다시 그리지 않았으면, 보지 못한 글이 승인되지 않는다.
  Object.assign(r.server.post, { version: 10, texts: { all: '아직 못 본 글' } });
  const area = { tagName: 'TEXTAREA', closest: () => ({ contains: () => true }) };
  r.ctx.document.activeElement = area;
  await r.contentLoad(true);
  await assert.rejects(r.press('approve'), /그사이 글이 바뀌었습니다/);
  assert.equal(r.server.published, null);
});

test('콘텐츠 화면 · 글을 나눴다 합쳤다 해도 곳마다 쓴 글이 남고, 고칠 점도 사라지지 않는다', () => {
  const r = room({ first: post({ texts: { instagram: '긴 글', threads: '짧은 글' } }) });
  const split = (checked) => r.type('', 'split', { checked });
  split(false);
  split(true);
  assert.match(r.page(), />긴 글<[\s\S]*>짧은 글</);
  const own = room({ first: post({ texts: { all: '함께 쓰는 글', instagram: '인스타 글' }, channels: ['instagram', 'facebook'] }) });
  for (const on of [false, true]) own.type('', 'split', { checked: on });
  assert.match(own.page(), />인스타 글<[\s\S]*>함께 쓰는 글</, '따로 쓴 글이 없던 곳은 함께 쓰는 글이 남는다');
  split(false);
  r.type('합친 뒤 고친 글');
  split(true);
  assert.equal(r.page().match(/>합친 뒤 고친 글</g).length, 2, '합친 뒤에 고쳤으면 고친 글을 쓴다');
  r.type('첫 문장을 짧게', 'feedback');
  r.draft().asking = true;
  assert.match(r.page(), /<div class="ct-revise"\s*>[\s\S]*첫 문장을 짧게/);
});

test('콘텐츠 화면 · 거절된 글은 고칠 수 있고, 다른 곳에 올린 뒤에도 기다리는 곳은 그만둘 수 있다', () => {
  const html = (targets, status) => screen(view({ posts: [post({ status, targets })] })).page();
  assert.match(html([target('threads', 'failed', { error: '금지된 링크' })], 'failed'), /data-ct="hold"[^>]*>고치기/);
  assert.doesNotMatch(html([target('threads', 'failed'), target('instagram', 'done')], 'done'), /data-ct="hold"/);
  assert.match(html([target('instagram', 'done'), target('threads', 'wait', { next_at: now + 3600 })], 'scheduled'), /data-ct="skip" data-channel="threads" data-sure/);
  assert.doesNotMatch(html([target('threads', 'wait')], 'scheduled'), /data-ct="skip"/);
});

test('콘텐츠 화면 · 승인 없이 올리기를 켜 두면 승인한다고 말하지 않는다', async () => {
  const s = screen(view({ rule: { ...rule, mode: 'auto' } })), html = s.page();
  assert.match(html, /승인 없이 올리기가 켜져/);
  assert.doesNotMatch(html, /내가 승인한 뒤|승인할 때 정합니다/);
  s.ctx.FormData = class { get(k) { return k === 'topic' ? '식빵' : null; } getAll() { return ['threads']; } };
  await s.contentSubmit({ dataset: { ctForm: 'start' } });
  assert.match(s.toasts[0], /승인 없이/);
  assert.doesNotMatch(s.contentSay(null), /승인/, '설정을 읽기 전에는 말하지 않는다');
  assert.match(s.contentSay(view()), /내가 승인한 뒤/);
});

test('콘텐츠 화면 · 끊긴 연결은 다시 로그인하고, 저장하지 않은 자동 설정은 다른 탭에 다녀와도 남는다', async () => {
  const accounts = [account('threads', { problem: '연결이 끊겼습니다.' }), account('facebook', { problem: '연결이 끊겼습니다.' })];
  assert.equal(screen(view({ accounts }), { hash: '#content-accounts' }).page().match(/data-ct="login"/g).length, 2);
  const s = screen(view(), { hash: '#content-rule' });
  const values = { about: '새로 쓴 소개', audience: '', tone: '', avoid: '', topics: '', mode: 'auto', repeat: 'on', time: '18:30', lead: '6' };
  s.ctx.FormData = class { get(k) { return values[k] ?? null; } getAll(k) { return k === 'days' ? ['2'] : ['facebook']; } };
  s.contentInput({ name: 'about', form: { dataset: { ctForm: 'rule' }, querySelector: () => ({}) }, closest: () => null });
  let html = s.page();
  assert.match(html, />새로 쓴 소개<[\s\S]*value="facebook" checked[\s\S]*value="auto" checked[\s\S]*value="2" checked[\s\S]*value="18:30"[\s\S]*value="6" selected/);
  assert.match(html, /아직 저장하지 않았습니다/);
  await s.contentSubmit({ dataset: { ctForm: 'rule' } });
  assert.deepEqual(s.calls[0].repeat, { days: [2], time: '18:30', lead: 6 });
  html = s.page();
  assert.doesNotMatch(html, /아직 저장하지 않았습니다|새로 쓴 소개/);
});

test('콘텐츠 화면 · 피클의 확인은 표와 목록을 모양대로, 길면 잘렸다고 보여 준다', () => {
  const html = screen(view({ posts: [post({ checked: '## 확인 결과\n- **가격** 확인\n' + '가'.repeat(700) })] })).page();
  assert.match(html, /<h4>확인 결과<\/h4><ul><li><b>가격<\/b> 확인<\/li><\/ul>/);
  assert.match(html, /가…/);
  assert.match(readFileSync('worker/content.js', 'utf8'), /substr\(j\.final,1,601\)/);
  assert.match(readFileSync('ui/content.js', 'utf8'), /다음 게시: \$\{contentDay\(r\.next_at, 'Asia\/Seoul'\)\}/);
});

test('사용 안내의 연결 순서는 그 화면에 없는 칸을 가리키지 않는다', () => {
  const guide = screen(view()).contentGuide();
  assert.doesNotMatch(guide, /아래에/);
  assert.match(guide, /콘텐츠 → 계정 연결/);
});

test('피클 전용 화면 · 업무를 열면 뮤즈가 올린 글을 서버에서 읽어 와 사진, 고칠 것과 함께 보여 준다', async () => {
  const post = { version: 2, status: 'uploaded', texts: { all: '기본 글', threads: '<b>짧은</b> 글' }, images: [{ file_id: 31, width: 1080, height: 1350, alt: null }, { file_id: null, by: 'owner' }, { file_id: 32, locked: true }], ai_label: true,
    note: '가격 확인 필요', checks: { instagram: { problems: [] }, threads: { problems: ['글이 600자입니다.'] } }, mode: 'auto' };
  const s = screen(view(), { state: { content_posts: { 9: { version: 2, mode: 'auto' } } } }), asked = [];
  s.ctx.agentCall = async (name, args) => { asked.push([name, args.op, args.id]); return { post }; };
  // 화면이 저절로 그려진 것만으로는 읽지 않는다. 눌러야 읽고, 그때 ‘본 글’이 된다.
  assert.match(s.contentUploaded({ id: 9 }), /data-ct="post-see" data-id="9"[^>]*>올라온 글 보기/);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(asked, []);
  await s.contentClick(button('post-see', { id: '9' }));
  const html = s.contentUploaded({ id: 9 });
  assert.deepEqual(asked, [['ieum_post', 'get', 9]], '같은 글은 한 번만 읽는다');
  assert.match(html, /뮤즈가 올린 글[\s\S]*인스타그램[\s\S]*기본 글[\s\S]*쓰레드[\s\S]*&lt;b&gt;짧은&lt;\/b&gt; 글[\s\S]*글이 600자입니다/);
  assert.match(html, /data-ct="photo-see"[^>]*data-image="31"[\s\S]*관리자가 직접 넣은 사진[\s\S]*사진 3: 볼 수 없는 사진\(공유하지 않았거나 1MB 초과\)/);
  assert.doesNotMatch(html, /class="error"/, '고칠 것은 단추를 눌러도 지워지지 않는 자리에 적는다');
  assert.match(html, /가격 확인 필요/);
  assert.match(html, /승인 없이/);
  for (const now of [{ version: 3, mode: 'auto' }, { version: 2, mode: 'review' }]) {
    s.ctx.state.content_posts[9] = now;
    assert.match(s.contentUploaded({ id: 9 }), /올라온 글 보기/, '글이나 올리는 방식이 바뀌면 옛 글과 옛 안내를 보여 주지 않는다');
  }
  assert.equal(asked.length, 1);
  assert.equal(s.contentUploaded({ id: 8 }), '');
  assert.equal(screen(view()).contentUploaded({ id: 9 }), '');
  assert.match(readFileSync('ui/app.js', 'utf8'), /contentUploaded\(j\)/);
});

test('콘텐츠 화면 · 앞에서 누른 일이 실패하면 이어서 누른 발행은 멈추고, 못 본 내용은 올리지 않는다', async () => {
  const two = post({ texts: { all: '글' }, images: [71, 72].map((id) => ({ id, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null })) });
  // 사진 빼기가 실패했는데 발행이 이어진 경우
  let r = room({ first: two });
  let once = true;
  r.server.before = () => { if (once) { once = false; throw Error('연결 끊김'); } };
  const drop = r.press('photo-drop', { image: '72' }), go = r.press('approve');
  await assert.rejects(drop, /연결 끊김/);
  await assert.rejects(go, /앞에서 누른 일이 실패/);
  assert.equal(r.server.published, null);
  await r.press('approve');
  assert.ok(r.server.published, '확인하고 다시 누르면 올라간다');
  // 저장을 누른 순간 이미 다른 곳에서 사진이 붙어 있던 경우
  r = room({ first: two });
  r.type('고친 글');
  Object.assign(r.server.post, { version: 4, images: [...r.server.post.images, { id: 99, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null }] });
  const save = r.press('save'), next = r.press('approve');
  await assert.rejects(save, /바뀌었습니다/);
  await assert.rejects(next, /앞에서 누른 일이 실패/);
  assert.equal(r.server.published, null);
  // 저장은 됐지만 바로 뒤에 남이 바꾼 경우
  r = room({ first: two });
  r.type('고친 글');
  const overview = r.ctx.api;
  let moved = false;
  r.ctx.api = async (path, body) => {
    if (body.action === 'overview' && !moved) { moved = true; Object.assign(r.server.post, { version: r.server.post.version + 1, texts: { all: '못 본 글' } }); }
    return overview(path, body);
  };
  const saved = r.press('save'), last = r.press('approve');
  await saved;
  await assert.rejects(last, /그사이 글이 바뀌었습니다/);
  assert.equal(r.server.published, null);
});

test('콘텐츠 화면 · 발행하는 동안 그 글을 잠그고, 연결이 끊겨도 다시 누를 수 있다', async () => {
  const r = room();
  r.type('1차 고침');
  let during = '';
  const real = r.ctx.api;
  r.ctx.api = async (path, body) => { if (body.action === 'approve') during = r.page(); return real(path, body); };
  const save = r.press('save'), go = r.press('approve');
  await save;
  await go;
  assert.match(during, /data-post="5" inert/, '저장이 화면을 다시 그린 뒤에도 잠겨 있다');
  assert.match(during, /발행하는 중/);
  const off = room(), waits = [];
  off.ctx.setTimeout = (work, ms) => { waits.push(ms); return 1; };
  off.type('고친 글');
  // 화면에 실제로 다시 그린 것을 본다.
  const body = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null, contains: () => false };
  off.ctx.document.getElementById = (id) => (id === 'ct-body' ? body : { textContent: '' });
  const back = off.ctx.api;
  off.ctx.api = async () => { throw TypeError('Failed to fetch'); };
  await assert.rejects(off.press('approve'), /인터넷 연결이 끊겨/);
  assert.match(body.innerHTML, /고친 글/);
  assert.doesNotMatch(body.innerHTML, / inert|발행하는 중/);
  assert.deepEqual(waits, [10000], '잠시 뒤 저절로 다시 읽는다');
  off.ctx.fetch = async () => { throw TypeError('Failed to fetch'); };
  await assert.rejects(off.files(1), /인터넷 연결이 끊겨/);
  assert.doesNotMatch(off.page(), /사진 올리는 중|data-ct="approve" disabled/);
  off.ctx.api = back;
  await off.press('approve');
  assert.equal(off.server.published.texts.all, '고친 글');
});

test('콘텐츠 화면 · 자동 설정을 저장하는 동안 쓴 글은 남고, 버린 글은 나갈 때 묻지 않는다', async () => {
  const s = screen(view(), { hash: '#content-rule', replies: { rule: () => { write('새 메뉴 이야기'); return { ok: true }; } } });
  const values = { about: '소개', audience: '', tone: '', avoid: '', topics: '', mode: 'review' };
  s.ctx.FormData = class { get(k) { return values[k] ?? null; } getAll() { return ['threads']; } };
  const write = (topics) => { values.topics = topics; s.contentInput({ name: 'topics', form: { dataset: { ctForm: 'rule' }, querySelector: () => ({}) }, closest: () => null }); };
  write('');
  await s.contentSubmit({ dataset: { ctForm: 'rule' } });
  assert.match(s.page(), /새 메뉴 이야기/);
  assert.match(s.page(), /아직 저장하지 않았습니다/);
  const r = room();
  r.type('버릴 글');
  assert.equal(r.contentUnsaved(), true);
  r.ctx.api = async (path, body) => (body.action === 'overview' ? view() : { ok: true });
  await r.press('remove');
  assert.equal(r.contentUnsaved(), false);
  // 다른 기기에서 버린 글도 마찬가지다.
  const o = room();
  o.type('다른 기기에서 버릴 글');
  o.ctx.api = async () => view();
  await o.contentLoad(true);
  assert.equal(o.contentUnsaved(), false);
});

test('콘텐츠 화면 · 저절로 깨어나지 못하는 설치본에는 예약이 늦을 수 있다고 알린다', () => {
  const s = screen(view());
  assert.doesNotMatch(s.page(), /정한 시각에 저절로 깨어나지/);
  s.ctx.personalSite = true;
  assert.match(s.page(), /정한 시각에 저절로 깨어나지[\s\S]*하루가 지나면/);
});

test('콘텐츠 화면 · 연결에 쓴 토큰은 성공하면 칸에서 지우고, 실패하면 남긴다', async () => {
  for (const [reply, left] of [[{ ok: true }, 0], [() => { throw Error('토큰이 틀렸습니다.'); }, 2]]) {
    const s = screen(view(), { hash: '#content-accounts', replies: { paste: reply } }), kept = new Set(['old', 'new']);
    const form = (n) => ({ dataset: { ctForm: 'paste', channel: 'threads' }, reset: () => kept.delete(n) });
    s.ctx.FormData = class { get() { return 'secret'; } };
    // 보내는 사이에 화면이 다시 그려져 칸이 새것으로 바뀐 경우까지 본다.
    s.ctx.document.querySelector = (k) => (/paste.*threads/.test(k) ? form('new') : null);
    await s.contentSubmit(form('old')).catch(() => {});
    assert.equal(kept.size, left);
  }
});

test('콘텐츠 화면 · 사진은 올라갔는데 새로 읽지 못했으면, 못 본 사진을 함께 발행하지 않는다', async () => {
  const r = room(), later = [];
  r.ctx.setTimeout = (work, ms) => { later.push([work, ms]); return later.length; };
  const real = r.ctx.api;
  let off = true;
  r.ctx.api = async (path, body) => { if (off && body.action === 'overview') throw TypeError('Failed to fetch'); return real(path, body); };
  await assert.rejects(r.files(1), /인터넷 연결이 끊겨/);
  assert.equal(r.server.post.images.length, 2);
  // 여전히 끊겨 있으면 발행하지 않는다.
  await assert.rejects(r.press('approve'), /인터넷 연결이 끊겨/);
  assert.equal(r.server.published, null);
  // 끊긴 동안에는 성공할 때까지 10초마다 다시 읽는다.
  const before = later.length;
  await later.at(-1)[0]();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual([later.length > before, later.at(-1)[1]], [true, 10000]);
  // 연결이 돌아오면 바뀐 사진을 먼저 보여 주고, 다시 누르면 올린다.
  off = false;
  await assert.rejects(r.press('approve'), /그사이 글이 바뀌었습니다/);
  assert.equal(r.server.published, null);
  assert.equal(r.contentPost(5).images.length, 2);
  await r.press('approve');
  assert.equal(r.server.published.images, 2);
});

test('콘텐츠 화면 · 저절로 읽던 답이 저장보다 늦게 와도 저장한 글이 옛 글로 돌아가지 않고, 이어 누른 발행도 된다', async () => {
  const r = room(), real = r.ctx.api, body = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null, contains: () => false };
  r.ctx.document.getElementById = (id) => (id === 'ct-body' ? body : { textContent: '' });
  let free, count = 0;
  r.ctx.api = async (path, body) => {
    const data = await real(path, body);
    if (body.action !== 'overview') return data;
    // 저절로 읽은 답은 저장이 끝난 바로 뒤, 저장 뒤의 새 답보다 먼저 도착한다.
    if (++count === 1) await new Promise((done) => { free = done; });
    else if (count === 2) { free(); await new Promise((r) => setImmediate(r)); }
    return data;
  };
  const quiet = r.contentLoad(true);
  await new Promise((r) => setImmediate(r));
  r.type('고친 글');
  const save = r.press('save'), go = r.press('approve');
  await quiet;
  await save;
  await go;
  assert.equal(r.server.published.texts.all, '고친 글');
});

test('피클 전용 화면 · 단추를 눌러도 빈 알림이 뜨지 않는다', () => {
  assert.match(readFileSync('ui/content.js', 'utf8'), /if \(mode === 'content'\) error\(''\);/);
});

test('콘텐츠 화면 · 인스타그램은 새 메타 앱 순서로 안내하고 구성 ID를 받는다', async () => {
  const off = { connected: false, client: false }, s = screen(view({ accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, off)) }), { hash: '#content-accounts', replies: { start: { url: 'https://www.facebook.com/x' } } });
  const [insta, threads, facebook] = s.page().split('data-account="').slice(1);
  // 메타 화면에 실제로 적힌 이름을 쓴다.
  assert.match(insta, /이용 사례[\s\S]*API setup with Unified login[\s\S]*새로운 구성 만들기[\s\S]*템플릿으로 만들기[\s\S]*구성 ID[\s\S]*Instagram 테스터[\s\S]*토큰 생성[\s\S]*name="token"[\s\S]*name="config_id"/);
  // 로그인 창에는 함께 관리하는 회사 계정이 먼저 골라져 있을 수 있다.
  assert.match(insta, /다른 계정이 먼저 골라져 있을 수 있으니[\s\S]*구성 ID/);
  assert.doesNotMatch(insta, /Instagram 로그인을 통한 API 설정/);
  assert.match(facebook, /name="config_id"/);
  assert.doesNotMatch(threads, /config_id/);
  // 적은 구성 ID만 보낸다.
  for (const [config, sent] of [['777777', { config_id: '777777' }], ['', {}]]) {
    s.calls.length = 0;
    s.ctx.FormData = class { get(k) { return { client_id: '123456', client_secret: 'f'.repeat(32), config_id: config }[k]; } };
    await s.contentSubmit({ dataset: { ctForm: 'client', channel: 'instagram' } });
    assert.deepEqual(s.calls[0], { action: 'account', op: 'client', channel: 'instagram', client_id: '123456', client_secret: 'f'.repeat(32), ...sent });
  }
  assert.equal(s.went.at(-1), 'https://www.facebook.com/x');
});

test('콘텐츠 화면 · 인스타그램 계정이 여러 개면 그 카드에서 고르고, 페이스북 카드와 섞이지 않는다', async () => {
  const two = [account('instagram', { connected: false, choose: true, pick: true }), account('threads', { pick: false }), account('facebook', { pick: true })];
  const seen = [], boxes = {}, s = screen(view({ accounts: two }), { hash: '#content-accounts', replies: { pages: { pages: [{ id: '11', name: 'bakery' }, { id: '22', name: '<b>둘' }] } } });
  const [insta, threads, facebook] = s.page().split('data-account="').slice(1);
  assert.match(insta, /계정 고르기[\s\S]*id="ct-pages-instagram"[\s\S]*올릴 계정 고르기/);
  assert.match(facebook, /id="ct-pages-facebook"[\s\S]*다른 페이지로 바꾸기/);
  assert.doesNotMatch(threads, /ct-pages/);
  s.ctx.document.getElementById = (id) => (id.startsWith('ct-pages-') ? (boxes[id] ??= { innerHTML: '', scrollIntoView: () => seen.push(id) }) : null);
  await s.contentClick(button('pages', { channel: 'instagram' }));
  assert.deepEqual(s.calls[0], { action: 'account', channel: 'instagram', op: 'pages' });
  assert.match(boxes['ct-pages-instagram'].innerHTML, /data-channel="instagram"[^>]*data-page="11"[\s\S]*&lt;b&gt;둘/);
  s.calls.length = 0;
  await s.contentClick(button('page', { channel: 'instagram', page: '22' }));
  assert.deepEqual(s.calls[0], { action: 'account', channel: 'instagram', op: 'page', page: '22' });
  assert.match(s.toasts.at(-1), /올릴 계정을 정했습니다/);
  // 토큰을 넣었는데 계정이 여러 개면 연결됐다고 하지 않는다.
  s.ctx.FormData = class { get() { return 'secret'; } };
  s.ctx.api = async (path, body) => (body.op === 'paste' ? { ok: true, channels: two } : view({ accounts: two }));
  await s.contentSubmit({ dataset: { ctForm: 'paste', channel: 'instagram' }, reset() {} });
  assert.match(s.toasts.at(-1), /올릴 계정을 고르세요/);
  assert.deepEqual(seen, ['ct-pages-instagram'], '고르기 단추가 화면 밖에 있으면 그리로 옮긴다');
  assert.match(screen(view({ accounts: [account('instagram', { pick: true })] }), { hash: '#content-accounts' }).page(), /다른 계정으로 바꾸기/);
  // 예전 앱으로 연결한 계정에는 바꾸기 단추가 없다.
  assert.doesNotMatch(screen(view({ accounts: [account('instagram', { pick: false })] }), { hash: '#content-accounts' }).page(), /ct-pages/);
});

test('콘텐츠 화면 · 로그인하고 돌아왔을 때 인스타그램과 페이스북에 맞는 말을 한다', async () => {
  const said = async (channel, social) => {
    const out = [], s = screen(view(), { hash: '#content-accounts' });
    s.ctx.location.search = '?social=' + social + '&channel=' + channel;
    s.ctx.toast = (x) => out.push(x);
    s.ctx.error = (x) => out.push(x);
    await s.contentEnter();
    return out[0];
  };
  assert.match(await said('instagram', 'nopage'), /공유한 인스타그램 계정이 없습니다/);
  assert.match(await said('instagram', 'choose'), /올릴 계정/);
  assert.match(await said('instagram', 'failed'), /구성 ID/);
  assert.doesNotMatch(await said('threads', 'failed'), /구성/);
  assert.match(await said('instagram', 'kept'), /예약한 글이나 확인할 글이 남아 있어 다른 계정으로 바꾸지 않았습니다/);
  assert.match(await said('facebook', 'nopage'), /페이스북 페이지가 없습니다/);
  assert.match(await said('facebook', 'choose'), /올릴 페이지/);
});

test('콘텐츠 화면 · 예약한 글이 어느 계정에 올라가는지 예약 목록과 계정 화면에 보여 준다', () => {
  const booked = post({ status: 'scheduled', publish_at: now + 3600, targets: [target('instagram', 'wait', { next_at: now + 3600 }), target('facebook', 'wait', { next_at: now + 3600 })] });
  const accounts = [account('instagram', { account: 'company' }), account('threads'), account('facebook', { account: '우리 <빵집>' })];
  const list = screen(view({ posts: [booked], accounts })).page();
  assert.match(list, /인스타그램<\/b><small>@company<\/small>/);
  assert.match(list, /페이스북<\/b><small>우리 &lt;빵집&gt;<\/small>/);
  const cards = (v) => Object.fromEntries(screen(view(v), { hash: '#content-accounts' }).page().split('data-account="').slice(1).map((x) => [x.split('"')[0], x]));
  const one = cards({ posts: [booked], accounts });
  assert.match(one.instagram, /예약한 글 1건이 이 계정에 올라갑니다/);
  assert.match(one.facebook, /예약한 글 1건이 이 페이지에 올라갑니다/);
  assert.doesNotMatch(one.threads, /예약한 글/);
  const pick = cards({ posts: [booked], accounts: [account('instagram', { connected: false, account: null, choose: true, pick: true }), account('threads'), account('facebook')] });
  assert.match(pick.instagram, /예약한 글 1건이 지금 고르는 계정에 올라갑니다/);
  // 끝난 글과 연결하지 않은 곳에는 계정 이름을 붙이지 않는다.
  assert.doesNotMatch(screen(view({ posts: [post({ status: 'done', targets: [target('instagram', 'done')] })], accounts })).page(), /@company/);
  const off = cards({ posts: [booked], accounts: [account('instagram', { connected: false, account: null })] }).instagram;
  assert.match(off, /예약한 글 1건은 새로 연결하는 계정에 올라갑니다/);
  assert.doesNotMatch(off, /undefined|null/);
});

test('콘텐츠 화면 · 예전 순서로 앱만 저장해 둔 인스타그램에는 새 연결 순서를 펼쳐 보여 준다', () => {
  const card = (extra) => screen(view({ accounts: [account('instagram', { account: null, connected: false, ...extra })] }), { hash: '#content-accounts' }).page();
  const saved = card({ client: true });
  assert.match(saved, /<details class="ct-how" open>/);
  // 구성 ID까지 저장한 사람은 ‘다시 로그인’만으로 된다. 누구에게나 맞는 말로 한다.
  assert.match(saved, /구성 ID 없이 저장한 새 메타 앱은 ‘다시 로그인’만으로 연결되지 않습니다/);
  assert.doesNotMatch(card({ client: true, choose: true, pick: true }), /구성 ID 없이 저장한|class="ct-how" open/);
  assert.doesNotMatch(card({ client: false }), /구성 ID 없이 저장한/);
});

test('콘텐츠 화면 · 올라갔는지 모르는 글은 다시 올리면 어느 계정에 올라가는지 보여 주고, 계정 화면에도 알린다', () => {
  const asked = post({ status: 'done', targets: [target('threads', 'done'), target('instagram', 'check', { error: '인스타그램 @bakery에 올라갔는지 열어 보고 알려 주세요.' })] });
  const accounts = [account('instagram', { account: 'event' }), account('threads'), account('facebook')];
  const list = screen(view({ posts: [asked], accounts })).page();
  assert.match(list, /@bakery에 올라갔는지[\s\S]*다시 올리면 @event에 올라갑니다/);
  const cards = screen(view({ posts: [asked], accounts }), { hash: '#content-accounts' }).page().split('data-account="');
  assert.match(cards[1], /올라갔는지 확인할 글이 1건 있습니다[\s\S]*href="#content"/);
  assert.doesNotMatch(cards[1], /예약한 글/);
  assert.doesNotMatch(cards[2], /확인할 글/);
  assert.doesNotMatch(screen(view({ posts: [asked], accounts: [account('instagram', { connected: false, account: null })] })).page(), /다시 올리면|undefined|null에/);
});

test('콘텐츠 화면 · 계정을 고르기 전이면 승인할 글에도 연결이 아니라 고르라고 말한다', () => {
  const checks = (channel) => screen(view({ posts: [post({ channels: [channel] })],
    accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, c === channel ? { connected: false, account: null, choose: true } : {})) })).page().match(/<ul class="ct-checks">[^]*?<\/ul>/)[0];
  assert.match(checks('instagram'), /올릴 계정을 먼저 고르세요/);
  assert.match(checks('facebook'), /올릴 페이지를 먼저 고르세요/);
  assert.doesNotMatch(checks('instagram') + checks('facebook'), /연결하세요/);
});

test('콘텐츠 화면 · 연결 상태가 바뀌면 펼친 안내를 새로 정하고, 그대로면 손댄 대로 둔다', () => {
  // details의 open만 흉내 내는 작은 화면
  const el = { html: '', cards: [], contains: () => false, set innerHTML(v) {
    this.html = v;
    this.cards = v.split('<section class="ct-card ct-account"').slice(1).map((x) => ({ dataset: { account: /data-account="(\w+)"/.exec(x)[1], state: /data-state="(\w+)"/.exec(x)?.[1] },
      list: [...x.matchAll(/<details([^>]*)>/g)].map((m) => ({ open: / open/.test(m[1]) })), querySelectorAll() { return this.list; } }));
  }, get innerHTML() { return this.html; }, querySelectorAll(q) { return q === '.ct-account' ? this.cards : []; }, querySelector(q) { return this.cards.find((c) => q === `[data-account="${c.dataset.account}"]`) ?? null; } };
  const s = screen(view(), { hash: '#content-accounts' });
  s.ctx.document.getElementById = (id) => (id === 'ct-body' ? el : { textContent: '' });
  const show = (extra) => { s.ctx.set(view({ accounts: [account('instagram', extra)] })); s.contentPaint(); return el.cards[0].list.map((x) => x.open); };
  assert.deepEqual(show({ problem: '연결이 끊겼습니다.' }), [false, false]);
  assert.deepEqual(show({ connected: false, account: null }), [true, false], '연결을 해제하면 토큰 칸이 보인다');
  el.cards[0].list[1].open = true;
  assert.deepEqual(show({ connected: false, account: null, pending: true }), [true, true], '로그인을 기다리는 동안 펼친 칸이 접히지 않는다');
});
