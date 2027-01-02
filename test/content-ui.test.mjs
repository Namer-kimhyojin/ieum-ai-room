// 콘텐츠 화면: 무엇이 보이고, 단추가 무엇을 보내는지. 브라우저 대신 글자로 확인한다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const now = 1766534400;
const limits = { instagram: { text: 2200, hint: '사진 1~10장' }, threads: { text: 500, hint: '글 500자 이하' }, facebook: { text: 5000, hint: '글 5,000자 이하' }, x: { text: 280, hint: '글 한글 140자 이하' } };
const names = { pickle: '피클', duet: '듀엣', muse: '뮤즈', dots: '닷츠', owner: '관리자' };
const account = (channel, extra = {}) => ({ channel, name: { instagram: '인스타그램', threads: '쓰레드', facebook: '페이스북 페이지', x: 'X' }[channel], account: 'bakery', connected: true, problem: null,
  choose: false, pick: channel === 'facebook', pending: false, client: true, paste: !['facebook', 'x'].includes(channel), token: true, redirect_uri: 'https://room.example/api/social/' + channel + '/callback', ...(channel === 'facebook' ? { page: '555' } : {}), ...extra });
const good = { problems: [], convert: false };
const post = (extra = {}) => ({ id: 5, content_id: 2, job_id: 9, title: '콘텐츠 · 소금빵', status: 'review', author: 'muse', version: 3, texts: { all: '오늘 구운 소금빵' }, channels: ['instagram', 'threads'],
  images: [{ id: 71, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null }], ai_label: true, note: null, checked: '확인했습니다.',
  checks: { instagram: good, threads: good, facebook: good }, publish_at: null, approved_by: null, targets: [], ...extra });
const target = (channel, status, extra = {}) => ({ channel, status, url: null, error: null, done_at: null, next_at: now, reaction: null, ...extra });
const rule = { about: '동네 빵집', audience: '', tone: '', avoid: '', topics: '', channels: ['instagram', 'threads'], mode: 'review', repeat: null, next_at: null, problem: null };
const view = (extra = {}) => ({ now, accounts: ['instagram', 'threads', 'facebook', 'x'].map((c) => account(c)), key_ready: true, limits, rule, missing: [], contents: [], posts: [], ...extra });

const box = (first = {}, broken = false) => {
  const data = { ...first }, no = () => { throw Error('저장소를 쓸 수 없음'); };
  return { data, getItem: broken ? no : (k) => data[k] ?? null, setItem: broken ? no : (k, x) => { data[k] = String(x); } };
};
const shared = readFileSync('ui/app.js', 'utf8').match(/function (?:pageHead|threadLine)\([^]*?\n}/g).join('\n') + '\n'; // 제목 줄과 이음 줄은 진짜 것을 쓴다
function screen(v, { hash = '#content', replies = {}, state = {}, owner = true, memo = null, blocked = false } = {}) {
  const calls = [], toasts = [], went = [], errors = [], copied = [], on = {};
  const localStorage = box(memo ? { 'ieum-connect': JSON.stringify({ t: now, ...memo }) } : {}, blocked);
  const ctx = {
    DEMO: false, mode: 'content', state, names, console, Intl, Date, Math, Number, URLSearchParams, TextEncoder, crypto: { randomUUID: () => 'req-1' },
    location: { origin: 'https://room.example', hash, pathname: '/room', search: '', assign: (u) => went.push(u) }, history: { replaceState() {} },
    isOwner: () => owner, now: () => now, icon: (n) => `<svg data-icon="${n}"></svg>`, avatar: (r) => `<i class="avatar ${r}"></i>`,
    h: (s) => String(s ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;'),
    api: async (path, body) => {
      calls.push(JSON.parse(JSON.stringify(body)));
      const reply = replies[body.op ?? body.action];
      if (typeof reply === 'function') return reply(body);
      return body.action === 'overview' ? v : reply ?? { ok: true, version: 4 };
    },
    toast: (s) => toasts.push(s), error: (s) => errors.push(s), localStorage, navigator: { clipboard: { writeText: async (x) => { copied.push(x); } } }, setTimeout: () => 0, clearTimeout() {}, fetch: async () => ({ ok: true, json: async () => ({ ok: true }) }),
    document: { hidden: false, activeElement: null, addEventListener: (k, f) => { (on[k] ??= []).push(f); }, getElementById: () => null, querySelector: () => null },
  };
  runInNewContext(shared + readFileSync('ui/rich.js', 'utf8') + readFileSync('ui/content.js', 'utf8') + `\nthis.ui={contentPage,contentPaint,contentHint,contentGuide,contentClick,contentApprove,contentDraft,contentLength,contentLoad,contentStamp,contentLocal,contentWait,contentInput,contentFiles,contentSubmit,contentPost,contentSay,contentUploaded,contentPhotoFor,contentUnsaved,contentEnter,contentPath,contentSteps,contentKind,contentWrong,contentMe,contentMemo};
    contentJpeg = async (blob) => blob;
    this.ui.contentRuleTry=(x)=>{contentRuleDraft=x};this.set=(v)=>{contentView=v};this.setPhotos=(x)=>{contentPhotos=x};this.at=()=>contentWalk;`, ctx);
  ctx.set(v);
  const press = (what, data = {}) => ctx.ui.contentClick(button(what, data));
  const send = (fields, dataset = { ctForm: 'walk' }) => {
    ctx.FormData = class { get(k) { return fields[k] ?? null; } };
    return ctx.ui.contentSubmit({ dataset, reset() {} });
  };
  const memory = () => JSON.parse(localStorage.data['ieum-connect'] ?? '{}');
  return { ctx, calls, toasts, went, errors, copied, on, press, send, memory, page: () => ctx.ui.contentPage(), ...ctx.ui };
}
const button = (what, data = {}, id = 5) => ({ dataset: { ct: what, ...data }, textContent: what, closest: (s) => (s === '[data-post]' ? { dataset: { post: String(id) } } : null) });

test('콘텐츠 화면 · 준비가 덜 되면 할 일만 보여 주고, 끝나면 맡기기 칸을 보여 준다', () => {
  const first = screen(view({ accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, { connected: false })), rule: null, missing: ['muse'] })).page();
  assert.match(first, /시작 준비[\s\S]*올릴 계정 연결하기[\s\S]*#content-accounts[\s\S]*소개 적기[\s\S]*#content-rule[\s\S]*뮤즈 연결하기[\s\S]*#connect-muse/);
  assert.doesNotMatch(first, /비서들에게 맡기기/);
  const ready = screen(view()).page();
  assert.doesNotMatch(ready, /시작 준비/);
  assert.match(ready, /data-ct-form="start"[\s\S]*비서들에게 맡기기/);
});

test('콘텐츠 화면 · 만드는 중인 글은 누구 차례인지 보인다', () => {
  const html = screen(view({ contents: [{ id: 2, title: '콘텐츠 · 식빵', job_id: 9, channels: ['threads'], mode: 'review', publish_at: null, stopped: false,
    steps: [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'dots', state: 'now', label: '조사·기획' }, { role: 'muse', state: 'next', label: '글 업로드' }, { role: 'pickle', state: 'next', label: '확인' }] }] })).page();
  assert.match(html, /<h3>식빵<\/h3>/);
  assert.match(html, /class="state is-now">닷츠가 조사·기획 하는 중</, '누가 하고 있는지 한 줄로 먼저 말한다');
  assert.match(html, /<ol class="thread"[^]*class="done"[^]*피클[^]*나눠 맡기기 · 끝남[^]*class="now" aria-current="step"[^]*닷츠[^]*조사·기획 · 하는 중[^]*뮤즈[^]*글 쓰기[^]*피클[^]*마지막 확인[^]*<b>나<\/b><small>보고 승인하기/);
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
    ['off', { sure: '한 번 더 누르면 해제', channel: 'threads' }, { action: 'account', channel: 'threads', op: 'off' }],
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
  assert.match(html, /프로페셔널 계정만 됩니다[\s\S]*연결하기[\s\S]*직접 넣기[\s\S]*name="token" type="password"/);
  assert.match(html, /공개 계정만 됩니다[\s\S]*Threads 앱 ID[\s\S]*https:\/\/room\.example\/api\/social\/threads\/callback/);
  assert.match(html, /페이지 확인하기/);
  assert.match(html, /href="\/guide\/detail#content"/);
  // 자세한 안내에 ‘글 올리기’ 주제가 있다. 화면 모양은 help-page.test.mjs, 첫 화면의 안내 바로가기는 home-ui.test.mjs가 본다.
  const help = readFileSync('ui/help.js', 'utf8');
  assert.match(help, /\['content', '글 올리기'/);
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
  assert.equal(r.page().match(/<textarea[^>]*>합친 뒤 고친 글</g).length, 2, '합친 뒤에 고쳤으면 고친 글을 쓴다');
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
  assert.equal(screen(view({ accounts }), { hash: '#content-accounts' }).page().match(/다시 연결하기<\/button>/g).length, 2);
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

test('콘텐츠 화면 · 승인할 글에서 검수 결과 전문을 접어 두고 보여 주며, 글자는 그대로 막는다', () => {
  const html = screen(view({ posts: [post({ proof_by: 'dots', proof: '합격\n<img src=x onerror=alert(1)> | 미확인 | 원문에 없음' })] })).page();
  assert.match(html, /닷츠의 검수 결과/);
  assert.match(html, /만든 과정 보기/);
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!screen(view({ posts: [post()] })).page().includes('검수 결과</summary>'));
});
test('콘텐츠 화면 · 피클의 확인은 표와 목록을 모양대로, 길면 잘렸다고 보여 준다', () => {
  const html = screen(view({ posts: [post({ checked: '## 확인 결과\n- **가격** 확인\n' + '가'.repeat(700) })] })).page();
  assert.match(html, /<h4>확인 결과<\/h4><ul><li><b>가격<\/b> 확인<\/li><\/ul>/);
  assert.match(html, /가…/);
  assert.match(readFileSync('worker/content.js', 'utf8'), /substr\(j\.final,1,601\)/);
  assert.match(readFileSync('ui/content.js', 'utf8'), /다음에 올릴 날: \$\{contentDay\(r\.next_at, 'Asia\/Seoul'\)\}/);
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
  assert.match(html, /올라온 글[\s\S]*인스타그램[\s\S]*기본 글[\s\S]*쓰레드[\s\S]*&lt;b&gt;짧은&lt;\/b&gt; 글[\s\S]*글이 600자입니다/);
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
  assert.match(during, /올리는 중/);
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
  assert.doesNotMatch(body.innerHTML, / inert|올리는 중/);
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

test('콘텐츠 화면 · ‘직접 넣기’는 지금까지의 칸을 그대로 받고, 구성 ID는 적었을 때만 보낸다', async () => {
  const off = { connected: false, client: false }, s = screen(view({ accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, off)) }), { hash: '#content-accounts', replies: { start: { url: 'https://www.facebook.com/x' } } });
  const [insta, threads, facebook] = s.page().split('data-account="').slice(1);
  assert.match(insta, /<details class="ct-direct" ><summary>직접 넣기 \(익숙한 분만\)[\s\S]*name="token"[\s\S]*다른 계정이 먼저 골라져 있을 수 있으니[\s\S]*name="config_id"/);
  assert.match(facebook, /name="config_id"/);
  assert.doesNotMatch(threads, /config_id/);
  assert.match(threads, /name="client_id"[\s\S]*name="token"/);
  for (const [config, sent] of [['777777', { config_id: '777777' }], ['', {}]]) {
    s.calls.length = 0;
    await s.send({ client_id: '123456', client_secret: 'f'.repeat(32), config_id: config }, { ctForm: 'client', channel: 'instagram' });
    assert.deepEqual(s.calls[0], { action: 'account', op: 'client', channel: 'instagram', client_id: '123456', client_secret: 'f'.repeat(32), ...sent });
  }
  assert.equal(s.went.at(-1), 'https://www.facebook.com/x');
});

test('콘텐츠 화면 · 연결된 곳은 그 카드에서 다른 계정으로 바꾸고, 토큰을 넣은 뒤 확인 전이면 묻는다', async () => {
  const list = [account('instagram', { pick: true }), account('threads', { pick: false }), account('facebook', { pick: true })];
  const boxes = {}, two = [{ id: '11', name: 'bakery' }, { id: '22', name: '<b>둘' }];
  const s = screen(view({ accounts: list }), { hash: '#content-accounts', replies: { pages: { pages: two } } });
  const [insta, threads, facebook] = s.page().split('data-account="').slice(1);
  assert.match(insta, /다른 계정으로 바꾸기[\s\S]*id="ct-pages-instagram"/);
  assert.match(facebook, /다른 페이지로 바꾸기[\s\S]*id="ct-pages-facebook"/);
  assert.doesNotMatch(threads, /ct-pages/);
  s.ctx.document.getElementById = (id) => (id.startsWith('ct-pages-') ? (boxes[id] ??= { innerHTML: '' }) : null);
  await s.press('pages', { channel: 'instagram' });
  assert.deepEqual(s.calls[0], { action: 'account', channel: 'instagram', op: 'pages' });
  assert.match(boxes['ct-pages-instagram'].innerHTML, /data-channel="instagram"[^>]*data-page="11"[\s\S]*&lt;b&gt;둘/);
  assert.doesNotMatch(boxes['ct-pages-instagram'].innerHTML, /business_tools/);
  await s.press('pages', { channel: 'facebook' });
  assert.match(boxes['ct-pages-facebook'].innerHTML, /허용하지 않으려던 페이지가 보이면[\s\S]*‘비즈니스 통합’[\s\S]*facebook\.com\/settings\/\?tab=business_tools[\s\S]*다시 로그인/);
  s.calls.length = 0;
  await s.press('page', { channel: 'instagram', page: '22' });
  assert.deepEqual(s.calls[0], { action: 'account', channel: 'instagram', op: 'page', page: '22' });
  assert.match(s.toasts.at(-1), /올릴 계정을 정했습니다/);
  // 토큰을 넣었는데 확인 전이면 연결됐다고 하지 않고 바로 묻는다.
  const wait = [account('instagram', { connected: false, choose: true, pick: true }), ...list.slice(1)];
  const p = screen(view({ accounts: wait }), { hash: '#content-accounts', replies: { paste: { ok: true, channels: wait }, pages: { pages: two } } });
  await p.send({ token: 'secret' }, { ctForm: 'paste', channel: 'instagram' });
  assert.deepEqual(p.calls.map((x) => x.op ?? x.action), ['paste', 'pages']);
  assert.match(p.page(), /올릴 계정을 하나 고르세요/);
  assert.deepEqual(p.toasts, []);
  // 예전 앱으로 연결한 계정에는 바꾸기 단추가 없다.
  assert.doesNotMatch(screen(view({ accounts: [account('instagram', { pick: false })] }), { hash: '#content-accounts' }).page(), /ct-pages/);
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

test('콘텐츠 화면 · 앱만 저장해 둔 인스타그램도 처음부터 안내하고, 다시 로그인은 ‘직접 넣기’에 둔다', () => {
  const card = (extra) => screen(view({ accounts: [account('instagram', { account: null, connected: false, ...extra })] }), { hash: '#content-accounts' }).page();
  const saved = card({ client: true });
  assert.match(saved, /walk-open[^>]*>연결하기[\s\S]*<details class="ct-direct" >[\s\S]*data-ct="login"[\s\S]*구성 ID 없이 저장한 새 메타 앱은 ‘다시 로그인’만으로 연결되지 않습니다[\s\S]*저장한 앱 지우기/);
  assert.doesNotMatch(card({ client: true, choose: true, pick: true }), /구성 ID 없이 저장한|ct-direct|저장한 앱 지우기/);
  assert.doesNotMatch(card({ client: false }), /구성 ID 없이 저장한|저장한 앱 지우기/);
});

test('콘텐츠 화면 · 끊긴 예전 인스타그램은 다시 로그인과 토큰 칸을 보여 준다', () => {
  const card = (extra) => screen(view({ accounts: [account('instagram', { problem: '연결이 끊겼습니다.', expires_at: now + 9, ...extra })] }), { hash: '#content-accounts' }).page();
  const old = card({ client: true });
  assert.match(old, /다시 연결 필요[\s\S]*class="primary" data-ct="login"[^>]*>다시 로그인[\s\S]*<details class="ct-direct" open>[\s\S]*name="token"/);
  assert.doesNotMatch(old, /walk-open/, '예전 앱에는 통합 로그인 화면이 없다');
  assert.equal(filled(old), 1);
  const bare = card({ client: false });
  assert.doesNotMatch(bare, /data-ct="login"/);
  assert.match(bare, /name="token"[\s\S]*<button class="primary">연결하기/);
  assert.equal(filled(bare), 1);
  // 새 방식(만료일 없음)은 안내로 보낸다.
  assert.match(card({ expires_at: null }), /data-ct="walk-open"[^>]*>다시 연결하기/);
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
    this.cards = v.split('<section class="ct-account').slice(1).map((x) => ({ dataset: { account: /data-account="(\w+)"/.exec(x)[1], state: /data-state="(\w+)"/.exec(x)?.[1] },
      list: [...x.matchAll(/<details([^>]*)>/g)].map((m) => ({ open: / open/.test(m[1]) })), querySelectorAll() { return this.list; } }));
  }, get innerHTML() { return this.html; }, querySelectorAll(q) { return q === '.ct-account' ? this.cards : []; }, querySelector(q) { return this.cards.find((c) => q === `[data-account="${c.dataset.account}"]`) ?? null; } };
  const s = screen(view(), { hash: '#content-accounts' });
  s.ctx.document.getElementById = (id) => (id === 'ct-body' ? el : { textContent: '' });
  const show = (extra) => { s.ctx.set(view({ accounts: [account('instagram', extra)] })); s.contentPaint(); return el.cards[0].list.map((x) => x.open); };
  assert.deepEqual(show({ problem: '연결이 끊겼습니다.', expires_at: now }), [true, false], '예전 방식이 끊기면 다시 로그인할 칸이 보인다');
  assert.deepEqual(show({ connected: false, account: null }), [false, false], '연결을 해제하면 새 안내로 시작한다');
  el.cards[0].list[1].open = true;
  assert.deepEqual(show({ connected: false, account: null, pending: true }), [false, true], '로그인을 기다리는 동안 펼친 칸이 접히지 않는다');
});

// ── 계정 연결 따라 하기 ───────────────────────────────────────
const filled = (html) => (html.match(/class="(?:easy-link )?primary"/g) ?? []).length;
const APP = '123456789012345', SECRET = 'ab'.repeat(16), TOKEN = 'EAA' + 'x'.repeat(60);
const fresh = (channel, extra = {}) => ['instagram', 'threads', 'facebook', 'x'].map((c) => account(c, c === channel ? { connected: false, account: null, client: false, ...extra } : {}));
const walk = (channel, { extra = {}, at, app = APP, me = {}, ...more } = {}) => screen(view({ accounts: fresh(channel, extra) }), { hash: '#content-accounts', memo: { app, me, at: at ? { [channel]: at } : {} }, ...more });
const heading = (html) => /<h3[^>]*>([^<]*)</.exec(html)?.[1];

test('계정 연결 · 단계 문구는 짧고 갈 곳이 있다', () => {
  const { contentPath, contentSteps } = screen(view()), all = Object.keys(contentSteps);
  assert.equal(all.length, 28);
  // 시크릿 코드가 이미 있을 때의 모습도 같은 규칙을 지킨다.
  const shapes = Object.entries(contentSteps).flatMap(([name, s]) => [[name, s], ...(s.have ? [[name + ' · 이미 있음', { ...s, ...s.have }]] : [])]);
  for (const [name, s] of shapes) {
    assert.ok(s.title.length <= 20 && s.do.length <= 3 && s.next && s.ok && s.mock.length, name);
    for (const t of [...s.do, s.note, s.stop, s.ok, s.other?.[2], ...s.help.map((x) => x[1])].filter(Boolean)) assert.ok(t.length <= 75, name + ' · ' + t);
    assert.ok(s.help.length >= 1 && s.help.length <= 3, name);
    for (const to of [...s.help.map((x) => x[2]), s.skip?.[1], s.other?.[1]].filter(Boolean)) assert.ok(/^(https:\/\/|\{app\}\/)/.test(to) || all.includes(to), name + ' → ' + to);
  }
  for (const list of Object.values(contentPath)) for (const x of list) assert.ok(all.includes(x), x);
  assert.deepEqual([...contentPath.instagram], ['app', 'address', 'ig-perm', 'ig-invite', 'ig-accept', 'ig-config', 'ig-return', 'ig-keys', 'ig-login']);
  for (const [channel, path] of Object.entries(contentPath)) assert.match(contentSteps[path.at(-1)].next, /로그인$/, channel + ' · 마지막은 로그인 단추다');
});

test('계정 연결 · 처음 시작하면 앱 만들기부터 하나씩 나오고, 색칠한 단추는 하나다', async () => {
  const s = walk('instagram', { app: '', replies: { app: { ok: true, app: null } } });
  assert.match(s.page(), /한 번에 하나씩 따라 하면 됩니다[\s\S]*토큰과 앱 시크릿은 이음에 잠가서/);
  await s.press('walk-open', { channel: 'instagram' });
  let html = s.page();
  assert.equal(heading(html), '메타 앱 만들기');
  assert.match(html, /aria-label="9단계 중 1단계"/);
  assert.doesNotMatch(html, /data-account=/, '안내 하나만 보인다');
  assert.match(html, /<a class="easy-link primary" href="https:\/\/developers\.facebook\.com\/apps\/creation\/" target="_blank" rel="noopener noreferrer"/);
  await s.send({});
  assert.equal(heading(s.page()), '앱 주소 붙여 넣기');
  await s.send({ app: `https://developers.facebook.com/apps/${APP}/dashboard/?business_id=1` });
  html = s.page();
  assert.equal(heading(html), '글쓰기 권한 더하기');
  assert.match(html, new RegExp(`href="https://developers\\.facebook\\.com/apps/${APP}/use_cases/customize/permissions/`));
  assert.deepEqual(s.memory(), { app: APP, me: {}, at: { instagram: 'ig-perm' }, open: 'instagram', t: now });
  // 모든 단계에서 색칠한 단추는 하나, 여는 링크는 data-ct 없이 새 탭으로 연다.
  for (const [channel, path] of Object.entries(s.contentPath)) for (const step of path) {
    const one = walk(channel, { at: step, extra: { client: true, login: true }, app: ['app', 'address'].includes(step) ? '' : APP });
    await one.press('walk-open', { channel });
    const page = one.page();
    assert.match(page, new RegExp(`data-walk="${step}"`));
    assert.equal(filled(page), 1, step);
    assert.doesNotMatch(page, /\{app\}|\{me\}|undefined|<a [^>]*data-ct/);
    for (const a of page.match(/<a class="easy-link[^>]*>/g) ?? []) assert.match(a, /target="_blank" rel="noopener noreferrer"/);
  }
});

test('계정 연결 · 토큰 단계는 메타를 열기 전에 두 단추와 검토 화면을 보여 준다', async () => {
  const s = walk('instagram', { at: 'ig-token', me: { instagram: 'my_shop' } });
  await s.press('walk-open', { channel: 'instagram' });
  const html = s.page(), link = html.indexOf('토큰 화면 열기');
  for (const t of ['Instagram으로 계속하기', '누르지 않기', '공유할 항목 검토하기', '@my_shop 하나만 있음', '멈춤:']) assert.ok(html.indexOf(t) > 0 && html.indexOf(t) < link, t);
  assert.match(html, /메타 탭은 닫지 마세요/);
  assert.match(html, /role="img" aria-label="그림\. 1\. 토큰 화면: 1\. 앱 구성 · 마지막에 만든 것이 선택됨 \(확인\), 2\. 액세스 토큰 생성 · 더 보기 \(누르기\), @my_shop · 토큰 생성 \(누르기\)/);
});

test('계정 연결 · 그림은 적을 칸과 비울 칸, 복사할 글자를 ‘누르기’와 구분한다', async () => {
  const { contentSteps } = screen(view());
  const picture = async (channel, step) => {
    const s = walk(channel, { at: step, extra: { client: true }, app: ['app', 'address'].includes(step) ? '' : APP, me: { [channel]: 'my_shop' } });
    await s.press('walk-open', { channel });
    return /role="img" aria-label="(그림[^"]*)"/.exec(s.page())[1];
  };
  assert.match(await picture('instagram', 'app'), /앱 이름 \(넣기\), 다음 \(누르기\)/);
  assert.match(await picture('instagram', 'address'), /apps\/1234… \(복사하기\)/);
  assert.match(await picture('instagram', 'ig-invite'), /테스터 \(누르지 않기\), Instagram 테스터 \(누르기\), @my_shop \(넣기\)/);
  assert.match(await picture('instagram', 'ig-config'), /ieum \(넣기\)/);
  assert.match(await picture('threads', 'th-return'), /리디렉션 콜백 URL \(넣기\), 제거 콜백 URL \(비워 두기\)/);
  assert.match(await picture('threads', 'th-keys'), /Threads 앱 ID \(복사하기\)/);
  // 글자를 적는 칸에는 늘 무엇을 할지 붙는다.
  for (const [name, x] of Object.entries(contentSteps)) for (const [, rows] of x.mock) for (const [kind, text, mark] of rows) if (kind === 'field') assert.ok(mark, name + ': ' + text);
});

test('계정 연결 · 사용 안내에는 그림이, 물어볼 말에는 그림 내용과 조심할 것이 글로 들어간다', async () => {
  const guide = screen(view()).contentGuide();
  // 세 곳이 똑같이 하는 ‘메타 앱 만들기’는 한 번만, 단계마다 그림이 하나씩 있다.
  assert.equal(guide.split('이음 칸에 붙여 넣으세요').length - 1, 1);
  assert.equal(guide.split('class="ct-mock"').length, guide.split('<ul>').length);
  assert.doesNotMatch(guide, /그림 내용 →/);
  const ask = async (step) => {
    const s = walk('instagram', { at: step, app: step === 'app' ? '' : APP, me: { instagram: 'my_shop' } });
    await s.press('walk-open', { channel: 'instagram' });
    await s.press('walk-copy', { copy: 'ask' });
    return s.copied[0];
  };
  for (const [step, words] of [['app', ['Threads API 액세스', '회사 비즈니스 (누르지 않기)']], ['ig-config', ['시스템 사용자 액세스 토큰', '만료 60일 (누르지 않기)', '만료 안 함 (누르기)']]])
    for (const x of words) { assert.ok((await ask(step)).includes(x), x); assert.ok(guide.includes(x), x); }
  const token = await ask('ig-token');
  assert.match(token, /조심할 것: 다른 계정이 보이면 저장하지 말고/);
  assert.doesNotMatch(token, /my_shop|\{me\}|undefined/, '내 아이디는 넣지 않는다');
});

test('계정 연결 · 권한이 빠져 다시 왔으면 구성을 새로 만들고 새 것을 고르라고 한다', async () => {
  const s = screen(view({ accounts: [account('instagram')] }), { hash: '#content-accounts', memo: { app: APP }, replies: { check: { ok: true, why: 'write', left: null } } });
  await s.press('walk-check', { channel: 'instagram' });
  await s.press('walk-to', { step: 'ig-perm' });
  await s.send({});
  assert.equal(heading(s.page()), '로그인 구성 만들기');
  assert.match(s.page(), /전에 만든 구성에는 이 권한이 없습니다\. 새로 만드세요/);
  assert.doesNotMatch(s.page(), /전에 만들었습니다/, '옛 구성으로 건너뛰지 않는다');
  await s.send({});
  assert.equal(heading(s.page()), '돌아올 주소 넣기', '토큰으로 연결했던 사람은 로그인할 준비를 한 번 한다');
  await s.send({});
  assert.equal(heading(s.page()), '구성 ID와 시크릿 넣기');
  assert.match(s.page(), /방금 만든 구성의 번호를 넣으세요/);
  // 로그인으로 연결했던 사람은 돌아올 주소를 다시 넣지 않는다.
  const had = screen(view({ accounts: [account('instagram', { login: true })] }), { hash: '#content-accounts', memo: { app: APP }, replies: { check: { ok: true, why: 'write', left: null }, app: { ok: true, app: APP, apps: [APP] } } });
  await had.press('walk-check', { channel: 'instagram' });
  await had.press('walk-to', { step: 'ig-perm' });
  await had.send({});
  await had.send({});
  assert.equal(heading(had.page()), '구성 ID 넣기');
  assert.doesNotMatch(had.page(), /전에 넣었습니다|name="secret"/, '옛 구성으로 건너뛰지 않고, 시크릿은 묻지 않는다');
  // 처음 하는 사람에게는 보이지 않는다.
  const first = walk('instagram', { at: 'ig-config' });
  await first.press('walk-open', { channel: 'instagram' });
  assert.match(first.page(), /전에 만들었습니다/);
  assert.doesNotMatch(first.page(), /새로 만드세요/);
});

test('계정 연결 · 도움말 단추는 어디로 가는지 보이고, 빠진 이용 사례의 이름을 말한다', async () => {
  for (const [channel, step, name] of [['instagram', 'ig-perm', 'Instagram에서 메시지 및 콘텐츠 관리'], ['threads', 'th-perm', 'Threads API 액세스'], ['facebook', 'fb-perm', '페이지의 모든 부분 관리']]) {
    const s = walk(channel, { at: step });
    await s.press('walk-open', { channel });
    assert.ok(s.page().includes(`‘${name}’`), step);
  }
  const s = walk('threads', { at: 'th-invite' });
  await s.press('walk-open', { channel: 'threads' });
  assert.match(s.page(), /‘대기 중’이 보이면 수락이 남았습니다[\s\S]*data-ct="walk-to" data-step="th-return"[^>]*>‘돌아올 주소 넣기’로 가기</);
  assert.match(s.page(), /메타 탭은 닫지 마세요/, '수락한 뒤 새로 고칠 화면을 닫으라고 하지 않는다');
});

test('계정 연결 · 끝 화면은 다른 메뉴에 다녀오면 닫히고, 보는 동안에는 남는다', async () => {
  const s = screen(view({ accounts: [account('threads', { account: 'my_shop' })] }), { hash: '#content-accounts', replies: { check: { ok: true, why: null, left: 97 } } });
  await s.press('walk-check', { channel: 'threads' });
  await s.contentEnter();
  assert.match(s.page(), /@my_shop 연결 끝!/, '보고 있는 화면은 그대로 둔다');
  s.ctx.location.hash = '#content';
  await s.contentEnter();
  s.ctx.location.hash = '#content-accounts';
  await s.contentEnter();
  assert.doesNotMatch(s.page(), /연결 끝!/);
  assert.match(s.page(), /data-account="threads"/);
});

test('계정 연결 · 예전 인스타그램 앱에서 ‘아니요’를 누르면 그 앱에 없는 토큰 화면으로 보내지 않는다', async () => {
  const off = [account('instagram', { connected: false, account: null, client: true })];
  const s = walk('instagram', { extra: { choose: true, client: true, expires_at: now + 9 }, replies: { pages: { pages: [{ id: '1', name: 'company' }] }, off: { ok: true, channels: off } } });
  await s.press('walk-open', { channel: 'instagram' });
  await s.press('walk-no');
  assert.match(s.page(), /data-account="instagram"/);
  assert.match(s.errors.at(-1), /인스타그램에서 내 계정으로 바꾼 뒤 ‘직접 넣기’에서 다시 연결하세요/);
  assert.deepEqual([s.memory().open, s.memory().at], [null, {}]);
});

test('계정 연결 · 채워진 칸은 골라 두어, 붙여 넣으면 옛 값이 바뀐다', async () => {
  const s = walk('instagram', { at: 'ig-config' }), did = [];
  const input = { focus: () => did.push('focus'), select: () => did.push('select') };
  s.ctx.document.querySelector = (k) => (k === '.ct-walk' ? { querySelector: (q) => (q === 'form input' ? input : null) } : null);
  await s.press('walk-to', { step: 'address' });
  await s.press('walk-open', { channel: 'instagram' });
  assert.deepEqual(did.slice(0, 2), ['focus', 'select']);
});

test('계정 연결 · 로그인 답이 오기 전에 나가면 메타로 넘어가지 않는다', async () => {
  let free;
  const s = walk('threads', { at: 'th-login', extra: { client: true }, replies: { start: () => new Promise((r) => { free = r; }) } });
  await s.press('walk-open', { channel: 'threads' });
  const going = s.send({});
  await s.press('walk-exit');
  free({ url: 'https://threads.com/oauth' });
  await going;
  assert.deepEqual(s.went, []);
});

test('계정 연결 · 점검 중에 나가도 끊긴 것을 알면 카드에 바로 보인다', async () => {
  let free;
  const el = { innerHTML: '', contains: () => false, querySelector: () => null, querySelectorAll: () => [] };
  const s = screen(view({ accounts: [account('threads')] }), { hash: '#content-accounts', replies: { check: () => new Promise((r) => { free = r; }) } });
  s.ctx.document.getElementById = (id) => (id === 'ct-body' ? el : { textContent: '' });
  const going = s.press('walk-check', { channel: 'threads' });
  await s.press('walk-exit');
  assert.match(el.innerHTML, /연결됨/);
  free({ ok: true, why: 'link', left: null, channels: [account('threads', { problem: '연결이 끊겼습니다.' })] });
  await going;
  assert.match(el.innerHTML, /다시 연결 필요/);
});

test('계정 연결 · 페이스북 설정은 첫 화면으로 열리므로 누를 메뉴까지 알려 준다', () => {
  const { contentSteps } = screen(view()), help = contentSteps['fb-login'].help.find((x) => String(x[2]).includes('business_tools'));
  assert.match(help[1], /‘비즈니스 통합’/);
});

test('계정 연결 · 앱 번호를 모르면 한 번 묻고, 그래도 없으면 주소를 받은 뒤 하던 단계로 간다', async () => {
  const s = walk('instagram', { at: 'ig-token', app: '', replies: { app: { ok: true, app: null } } });
  await s.press('walk-open', { channel: 'instagram' });
  assert.deepEqual(s.calls.map((x) => x.op), ['app']);
  assert.equal(heading(s.page()), '앱 주소 붙여 넣기');
  assert.equal(s.memory().at.instagram, 'ig-token', '다시 열어도 하던 단계를 기억한다');
  await s.send({ app: APP });
  assert.equal(heading(s.page()), '토큰 만들기');
  const known = walk('instagram', { app: '', replies: { app: { ok: true, app: APP } } });
  await known.press('walk-open', { channel: 'instagram' });
  assert.equal(heading(known.page()), '글쓰기 권한 더하기', '저장된 앱이 있으면 앱 만들기를 건너뛴다');
  // 옛 서버처럼 답이 없거나 틀려도 멈추지 않는다.
  for (const app of [() => { throw Error('요청을 처리할 수 없습니다.'); }, { ok: true }, { ok: true, app: 'x"><b>' }]) {
    const odd = walk('threads', { app: '', at: 'th-perm', replies: { app } });
    await odd.press('walk-open', { channel: 'threads' });
    assert.equal(heading(odd.page()), '앱 주소 붙여 넣기');
  }
});

test('계정 연결 · 잘못 넣은 값은 보내지 않고 무엇이 틀렸는지 알린다', async () => {
  const cases = {
    address: [[{ app: 'https://developers.facebook.com/apps/' }, /앱을 누르기 전 주소/], [{ app: SECRET }, /이건 비밀 값입니다/], [{ app: TOKEN }, /이건 비밀 값입니다/], [{ app: '' }, /주소를 붙여 넣으세요/]],
    'ig-invite': [[{ me: '내 가게' }, /아이디를 다시 보세요\. 예: my_shop/], [{ me: '' }, /아이디를 다시 보세요/]],
    'th-keys': [[{ 'th-id': APP, secret: SECRET }, /이건 그냥 ‘앱 ID’입니다/], [{ 'th-id': 'abc', secret: SECRET }, /Threads 앱 ID는 숫자입니다/], [{ 'th-id': '998877665544', secret: '••••••••' }, /점만 복사됐습니다/],
      [{ 'th-id': '998877665544', secret: '1234567890' }, /이건 번호입니다/], [{ 'th-id': '998877665544', secret: 'ab12' }, /32글자입니다\. 지금은 4글자/], [{ 'th-id': '998877665544', secret: 'z'.repeat(32) }, /숫자와 a~f/], [{ 'th-id': '998877665544', secret: '' }, /시크릿 코드를 붙여 넣으세요/]],
    'fb-secret': [[{ secret: '●●●●●●●●' }, /점만 복사됐습니다/], [{ secret: APP }, /이건 번호입니다/]],
    'ig-keys': [[{ config: APP, secret: SECRET }, /이건 ‘앱 ID’입니다/], [{ config: SECRET, secret: SECRET }, /이건 번호가 아닙니다/], [{ config: '', secret: SECRET }, /구성 ID는 숫자입니다/], [{ config: '998877665544', secret: '••••••••' }, /점만 복사됐습니다/]],
    'ig-paste': [[{ token: APP }, /이건 번호입니다\. ‘토큰 생성됨’/], [{ token: SECRET }, /이건 시크릿 코드입니다/], [{ token: '안녕' }, /토큰이 아닙니다/], [{ token: 'https://developers.facebook.com/apps/' + APP }, /토큰이 아닙니다/], [{ token: '' }, /토큰을 붙여 넣으세요/]],
  };
  for (const [step, list] of Object.entries(cases)) for (const [fields, why] of list) {
    const channel = { t: 'threads', f: 'facebook' }[step[0]] ?? 'instagram', s = walk(channel, { at: step, app: step === 'address' ? '' : APP });
    await s.press('walk-open', { channel });
    s.calls.length = 0;
    await assert.rejects(s.send(fields), why, step);
    assert.deepEqual(s.calls, [], step + ' · 보내지 않는다');
    assert.match(s.page(), new RegExp(`data-walk="${step}"`));
  }
  const s = screen(view());
  for (const [raw, me] of [['@My_Shop', 'my_shop'], [' https://www.instagram.com/my_shop/?hl=ko ', 'my_shop'], ['threads.com/@my.shop', 'my.shop'], ['my shop', 'myshop'], ['한글', '']]) assert.equal(s.contentMe(raw), me);
});

test('계정 연결 · 앱 저장과 로그인은 단계마다 맞는 값만 보낸다', async () => {
  const s = walk('threads', { at: 'th-keys', replies: { start: { url: 'https://threads.net/x' } } });
  await s.press('walk-open', { channel: 'threads' });
  assert.match(s.page(), /지문이나 PIN을 물으면 확인하세요/);
  await s.send({ 'th-id': '998877665544', secret: SECRET });
  assert.deepEqual(s.calls, [{ action: 'account', op: 'client', channel: 'threads', client_id: '998877665544', client_secret: SECRET }]);
  assert.equal(heading(s.page()), '쓰레드로 로그인하기');
  await s.send({});
  await s.send({}); // 두 번 눌러도 로그인은 하나만 시작한다
  assert.deepEqual(s.calls.slice(1), [{ action: 'account', op: 'start', channel: 'threads' }]);
  assert.deepEqual(s.went, ['https://threads.net/x']);
  assert.equal(s.memory().at.threads, 'th-login');
  const f = walk('facebook', { at: 'fb-secret' });
  await f.press('walk-open', { channel: 'facebook' });
  await f.send({ secret: SECRET });
  assert.deepEqual(f.calls, [{ action: 'account', op: 'client', channel: 'facebook', client_id: APP, client_secret: SECRET }]);
  assert.equal(heading(f.page()), '내 페이지만 고르기');
  // 저장한 앱을 지웠으면 로그인 단계로 바로 가지 않는다.
  const gone = walk('threads', { at: 'th-login' });
  assert.match(gone.page(), /하는 중 7\/8/);
  await gone.press('walk-open', { channel: 'threads' });
  assert.equal(heading(gone.page()), 'Threads 번호 두 개 넣기');
  assert.doesNotMatch(gone.page(), /전에 넣었습니다/);
  // 저장해 둔 앱이 있으면 다시 넣지 않아도 된다.
  const had = walk('facebook', { at: 'fb-secret', extra: { client: true } });
  await had.press('walk-open', { channel: 'facebook' });
  assert.match(had.page(), /전에 넣었습니다/);
  await had.press('walk-next');
  assert.equal(heading(had.page()), '내 페이지만 고르기');
});

test('계정 연결 · 처음 넣은 토큰은 어느 계정인지 묻고, 적은 아이디와 다르면 멈춘다', async () => {
  const asked = async (me, pages, channel = 'instagram', extra = {}) => {
    const s = walk(channel, { extra: { choose: true, pick: true, client: true, ...extra }, me: me ? { [channel]: me } : {}, replies: { pages: { ok: true, pages }, off: { ok: true, channels: fresh(channel, { client: true }) }, page: { ok: true, channels: [account(channel, { account: pages[0]?.name })] }, check: { ok: true, why: null, left: 98 } } });
    await s.press('walk-open', { channel });
    return s;
  };
  const A = { id: '11', name: 'my_shop' }, B = { id: '22', name: 'bakery' };
  let s = await asked('my_shop', [A]);
  assert.deepEqual(s.calls, [{ action: 'account', channel: 'instagram', op: 'pages' }], '들어올 때 한 번만 읽는다');
  assert.match(s.page(), /이 계정이 맞나요\?[\s\S]*@my_shop[\s\S]*적어 둔 아이디와 같습니다[\s\S]*class="primary" data-ct="walk-yes"[^>]*data-page="11"[^>]*>네, 맞습니다[\s\S]*아니요/);
  assert.match(s.page(), /href="https:\/\/www\.instagram\.com\/my_shop\/"/);
  await s.press('walk-yes', { page: '11' });
  assert.deepEqual(s.calls.slice(1), [{ action: 'account', channel: 'instagram', op: 'page', page: '11' }, { action: 'account', channel: 'instagram', op: 'check' }]);
  assert.match(s.page(), /@my_shop 연결 끝!/);
  assert.deepEqual([s.memory().at, s.memory().open], [{}, null]);
  s = await asked('', [B]);
  assert.doesNotMatch(s.page(), /적어 둔/);
  await s.press('walk-yes', { page: '22' });
  assert.equal(s.memory().me.instagram, 'bakery', '확인한 이름을 다음에 쓴다');
  s = await asked('my_shop', [B]);
  assert.match(s.page(), /잠깐, 다른 계정입니다[\s\S]*온 계정[\s\S]*@bakery[\s\S]*적어 둔 계정[\s\S]*@my_shop[\s\S]*회사 계정이 골라졌을 수 있습니다/);
  assert.match(s.page(), /class="primary" data-ct="walk-no"[^>]*>내 계정으로 다시 하기[\s\S]*class="light" data-ct="walk-yes"[^>]*>@bakery에 올리는 것이 맞습니다/);
  assert.equal(filled(s.page()), 1);
  s.calls.length = 0;
  await s.press('walk-no');
  assert.deepEqual(s.calls, [{ action: 'account', channel: 'instagram', op: 'off' }], '저장한 앱은 지우지 않는다');
  assert.equal(heading(s.page()), '토큰 만들기');
  assert.match(s.page(), /이번에는 ‘Instagram으로 계속하기’를 누르세요/);
  s = await asked('my_shop', [B, A]);
  assert.match(s.page(), /올릴 계정을 하나 고르세요[\s\S]*@my_shop[\s\S]*적어 둔 아이디[\s\S]*@bakery/);
  assert.equal(filled(s.page()), 1);
  s = await asked('', [{ id: '7', name: '우리 <빵집>' }], 'facebook');
  assert.match(s.page(), /이 페이지가 맞나요\?[\s\S]*우리 &lt;빵집&gt;[\s\S]*허용하지 않으려던 페이지/);
  assert.doesNotMatch(s.page(), /@우리|프로필 열어 보기/);
  await s.press('walk-no');
  assert.match(s.page(), /이번에는 내 페이지에만 체크하세요[\s\S]*내 페이지만 고르기/);
  s = await asked('', [{ id: '5', name: '123456' }], 'threads');
  assert.doesNotMatch(s.page(), /프로필 열어 보기/);
  await s.press('walk-no');
  assert.match(s.page(), /쓰레드에서 내 계정으로 바꾼 뒤[\s\S]*쓰레드로 로그인하기/);
  // 목록이 오지 않으면 다시 확인할 수 있다.
  s = await asked('', []);
  assert.match(s.page(), /data-ct="walk-open"[^>]*>다시 확인/);
});

test('계정 연결 · 확인 전 연결 해제는 저장한 앱을 지우지 않는다', async () => {
  for (const [extra, sent] of [[{ connected: false, choose: true }, {}], [{ connected: false }, { forget: true }], [{}, {}]]) {
    const s = screen(view({ accounts: [account('threads', extra)] }), { hash: '#content-accounts' }), b = button('off', { channel: 'threads' }, 0);
    await s.contentClick(b);
    assert.deepEqual(s.calls[0], { action: 'account', channel: 'threads', op: 'off', ...sent });
  }
});

test('계정 연결 · 기기에 토큰·시크릿을 남기지 않고, 물어볼 말에 번호·아이디·주소가 없다', async () => {
  const s = walk('threads', { at: 'th-invite', replies: { start: { url: 'x' } } });
  await s.press('walk-open', { channel: 'threads' });
  await s.send({ me: '@My_Shop' });
  assert.equal(s.memory().me.threads, 'my_shop');
  for (const step of ['th-accept', 'th-return']) { assert.match(s.page(), new RegExp(step)); await s.send({}); }
  await s.send({ 'th-id': '998877665544', secret: SECRET });
  await s.send({});
  const i = walk('instagram', { at: 'ig-paste', replies: { paste: { ok: true, channels: fresh('instagram', { choose: true }) }, pages: { pages: [] } } });
  await i.press('walk-open', { channel: 'instagram' });
  await i.send({ token: TOKEN });
  assert.equal(i.calls[0].token, TOKEN);
  const kept = JSON.stringify([s.ctx.localStorage.data, i.ctx.localStorage.data]);
  for (const x of [TOKEN, SECRET, '998877665544']) assert.ok(!kept.includes(x));
  // 비밀 값이 보이는 단계에는 물어볼 말이 없다.
  for (const [channel, path] of Object.entries(s.contentPath)) for (const step of path) {
    const one = walk(channel, { at: step, extra: { client: true, login: true }, me: { instagram: 'my_shop', threads: 'my_shop' }, app: ['app', 'address'].includes(step) ? '' : APP });
    await one.press('walk-open', { channel });
    assert.equal(/data-copy="ask"/.test(one.page()), !one.contentSteps[step].secret, step);
    if (one.contentSteps[step].secret) { assert.doesNotMatch(one.page().replace(/type="password"/g, ''), /name="(?:token|secret|x-secret)"[^>]* value=/); continue; }
    await one.press('walk-copy', { copy: 'ask' });
    assert.match(one.copied[0], /단계야\.\n내가 할 일: [\s\S]*대신 누르거나 로그인하지 마/);
    assert.doesNotMatch(one.copied[0], new RegExp(`${APP}|my_shop|room\\.example|\\{`), step);
  }
});

test('계정 연결 · 복사가 막히면 직접 고르라고 하고, 아이디는 정리해서 복사한다', async () => {
  const s = walk('instagram', { at: 'ig-invite' }), typed = { value: ' https://instagram.com/My_Shop/ ' };
  await s.press('walk-open', { channel: 'instagram' });
  s.ctx.document.querySelector = (k) => (k.includes('[name="me"]') ? typed : null);
  await s.press('walk-copy', { copy: 'me' });
  assert.deepEqual([s.copied, typed.value, s.memory().me.instagram], [['my_shop'], 'my_shop', 'my_shop']);
  assert.match(s.toasts[0], /복사했습니다/);
  s.ctx.navigator = {};
  await assert.rejects(s.press('walk-copy', { copy: 'me' }), /복사하지 못했습니다\. 글자를 직접 선택해/);
  const r = walk('threads', { at: 'th-return' });
  await r.press('walk-open', { channel: 'threads' });
  assert.match(r.page(), /<code>https:\/\/room\.example\/api\/social\/threads\/callback<\/code>/);
  await r.press('walk-copy', { copy: 'back' });
  assert.deepEqual(r.copied, ['https://room.example/api/social/threads/callback']);
  const p = walk('instagram', { at: 'ig-perm' });
  await p.press('walk-open', { channel: 'instagram' });
  await p.press('walk-copy', { copy: '1' });
  assert.deepEqual(p.copied, ['instagram_content_publish']);
});

test('계정 연결 · 카드는 상태마다 맞는 말과 단추를 보여 준다', () => {
  const card = (channel, extra, more = {}) => walk(channel, { extra, ...more }).page().split(`data-account="${channel}"`)[1].split('</section>')[0].split('<details class="ct-direct"')[0];
  const none = card('instagram');
  assert.match(none, /연결 전[\s\S]*프로페셔널 계정만 됩니다[\s\S]*class="primary" data-ct="walk-open"[^>]*>연결하기/);
  assert.match(card('threads'), /공개 계정만 됩니다/);
  assert.match(card('facebook'), /개인 프로필은 안 됩니다/);
  assert.match(card('instagram', {}, { at: 'ig-invite' }), /하는 중 4\/9[\s\S]*하던 곳부터 이어서 할 수 있습니다[\s\S]*이어서 하기[\s\S]*data-ct="walk-restart"[^>]*>처음부터/);
  assert.match(card('threads', { choose: true, client: true }), /확인 필요[\s\S]*아직 글이 올라가지 않습니다[\s\S]*계정 확인하기[\s\S]*연결 해제/);
  assert.match(card('facebook', { choose: true }), /페이지 확인하기/);
  assert.match(card('threads', { client: true, pending: true }), /로그인 기다리는 중[\s\S]*로그인 창을 닫았으면 다시 누르세요[\s\S]*data-ct="walk-login"[^>]*>다시 로그인/);
  const on = card('instagram', { connected: true, account: 'my_shop', pick: true });
  assert.match(on, /data-sure="한 번 더 누르면 해제"/);
  assert.match(on, /연결됨[\s\S]*@my_shop[\s\S]*data-ct="walk-check"[^>]*>올릴 준비 확인[\s\S]*다른 계정으로 바꾸기[\s\S]*연결 해제/);
  assert.doesNotMatch(on, /primary/);
  assert.match(card('threads', { connected: true, account: 'my_shop', problem: '연결이 끊겼습니다.', client: true }), /다시 연결 필요[\s\S]*연결이 끊겼습니다\.[\s\S]*data-ct="walk-open"[^>]*>다시 연결하기[\s\S]*연결 해제/);
  // 세 곳이 모두 남아 있어도 색칠한 단추는 먼저 할 곳 하나다.
  const all = screen(view({ accounts: ['instagram', 'threads', 'facebook'].map((c) => account(c, { connected: false, client: false, choose: c === 'facebook' })) }), { hash: '#content-accounts' }).page();
  assert.equal(filled(all), 1);
  assert.match(all, /class="primary" data-ct="walk-open" data-channel="facebook"/);
});

test('계정 연결 · 처음부터는 하던 자리만 지우고, 앞 단계와 도움말은 하던 곳으로 돌아온다', async () => {
  const s = walk('instagram', { at: 'ig-config', me: { instagram: 'my_shop' } });
  await s.press('walk-restart', { channel: 'instagram' });
  assert.equal(heading(s.page()), '글쓰기 권한 더하기');
  assert.deepEqual([s.memory().app, s.memory().me.instagram], [APP, 'my_shop']);
  await s.press('walk-back');
  assert.match(s.page(), new RegExp(`name="app" value="${APP}"`), '앱 번호를 고칠 수 있다');
  await s.press('walk-exit');
  assert.match(s.page(), /하는 중 2\/9/);
  assert.equal(s.memory().open, null);
  const t = walk('instagram', { at: 'ig-token' });
  await t.press('walk-open', { channel: 'instagram' });
  await t.press('walk-to', { step: 'ig-accept' });
  assert.equal(heading(t.page()), '인스타그램에서 수락하기');
  await t.send({});
  assert.equal(heading(t.page()), '토큰 만들기', '끝낸 단계를 다시 하지 않는다');
  await t.send({});
  assert.equal(heading(t.page()), '토큰 붙여 넣기');
  assert.deepEqual(t.calls, []);
});

test('계정 연결 · 점검 결과마다 맞는 말과 단추를 보여 준다', async () => {
  const done = async (channel, check, { photos = null, extra = {}, others = {}, ...more } = {}) => {
    const accounts = ['instagram', 'threads', 'facebook'].map((c) => account(c, c === channel ? { account: 'my_shop', ...extra } : others));
    const s = screen(view({ accounts }), { hash: '#content-accounts', memo: { app: APP }, replies: { check }, ...more });
    if (photos === false) { s.ctx.fetch = async () => ({ ok: false }); await s.contentEnter(); }
    await s.press('walk-check', { channel });
    return s;
  };
  let html = (await done('instagram', { ok: true, why: null, left: 97 }, { others: { connected: false, account: null } })).page();
  assert.match(html, /@my_shop 연결 끝![\s\S]*확인한 것은 모두 괜찮습니다\. 글은 올리지 않았습니다[\s\S]*지금부터 97건을 더 올릴 수 있습니다[\s\S]*class="primary" data-ct="walk-exit"[^>]*>끝내기[\s\S]*data-ct="walk-open" data-channel="threads"[^>]*>쓰레드 연결하기[\s\S]*로그아웃한 창에서도/);
  assert.equal(filled(html), 1);
  assert.doesNotMatch((await done('threads', { ok: true, why: null })).page(), /건을 더|undefined|null/);
  assert.match((await done('instagram', { ok: true, why: null }, { photos: false })).page(), /연결됐지만 사진을 보낼 수 없습니다[\s\S]*인스타그램은 사진이 꼭 필요합니다/);
  assert.match((await done('threads', { ok: true, why: null }, { photos: false })).page(), /@my_shop 연결 끝![\s\S]*글만은 올릴 수 있습니다/);
  assert.doesNotMatch((await done('facebook', { ok: true, why: null }, { photos: false })).page(), /글만은 올릴 수/, '페이스북은 사진을 직접 보낸다');
  const broken = [account('threads', { account: 'my_shop', problem: '연결이 끊겼습니다.' })];
  let s = await done('threads', { ok: true, why: 'link', left: null, channels: broken });
  assert.match(s.page(), /연결이 끊겼습니다[\s\S]*앞에서 한 준비는 그대로입니다[\s\S]*class="primary"[^>]*>다시 연결하기/);
  await s.press('walk-to', { step: 'th-login' });
  assert.equal(heading(s.page()), '쓰레드로 로그인하기');
  s = await done('instagram', { ok: true, why: 'write', left: null });
  assert.match(s.page(), /글쓰기 권한이 빠져 있습니다[\s\S]*class="primary" data-ct="walk-to" data-step="ig-perm"[^>]*>권한 더하러 가기/);
  await s.press('walk-to', { step: 'ig-perm' });
  await s.send({});
  assert.equal(heading(s.page()), '로그인 구성 만들기');
  assert.match((await done('threads', { ok: true, why: 'full', left: 0 })).page(), /오늘 올릴 수 있는 수를 다 썼습니다[\s\S]*하루 뒤에[\s\S]*끝내기/);
  for (const reply of [{ ok: true, why: 'busy', left: null }, { ok: true }, () => { throw TypeError('Failed to fetch'); }])
    assert.match((await done('threads', reply)).page(), /지금은 확인하지 못했습니다[\s\S]*class="primary" data-ct="walk-check"[^>]*>다시 확인/);
  html = (await done('facebook', { ok: true, why: null, left: null })).page();
  assert.match(html, />my_shop 연결 끝![\s\S]*다른 사람에게도 보이나요\?[\s\S]*나에게만 보일 수 있습니다[\s\S]*data-ct="fb-hidden"/);
  assert.doesNotMatch(html, /앱 아이콘/);
  // 기다리는 동안에도 확인 중이라고 말한다.
  let free;
  const w = screen(view({ accounts: [account('threads')] }), { hash: '#content-accounts', replies: { check: () => new Promise((r) => { free = r; }) } });
  const going = w.press('walk-check', { channel: 'threads' });
  assert.match(w.page(), /role="status"[^>]*>글을 올리지 않고 확인하고 있습니다/);
  await w.press('walk-exit');
  free({ ok: true, why: null });
  await going;
  assert.doesNotMatch(w.page(), /연결 끝/, '나간 뒤에 온 답은 화면을 바꾸지 않는다');
});

test('쓰레드 로그인 · 쓰레드 창은 켜진 계정 하나만 보여 주므로, 로그인 단추 앞에서 계정을 고르게 한다', async () => {
  const s = walk('threads', { at: 'th-login', extra: { client: true } });
  await s.press('walk-open', { channel: 'threads' });
  const page = s.page();
  assert.equal(heading(page), '쓰레드로 로그인하기');
  // 단추보다 먼저, 접혀 있지 않게 보인다
  assert.match(page, /<div class="ct-whose"><b>계정 고르기<\/b>[\s\S]*쓰레드 창에는 이 브라우저에 켜져 있는 계정 하나만 나옵니다[\s\S]*<button class="primary">쓰레드로 로그인/);
  assert.match(page, /‘프로필 전환’이 보이면 내 계정을 고르고, 없으면 ‘로그아웃’을 누르세요/);
  assert.match(page, /로그인 화면이 나오면 내 계정으로 로그인하세요/);
  assert.match(page, /<a class="easy-link light" href="https:\/\/www\.threads\.com\/" target="_blank" rel="noopener noreferrer" >쓰레드에서 계정 바꾸기 ↗<\/a>/);
  // 다른 곳의 단계에는 나오지 않는다
  const f = walk('facebook', { at: 'fb-secret' });
  await f.press('walk-open', { channel: 'facebook' });
  assert.doesNotMatch(f.page(), /계정 고르기/);
});

test('계정 연결 · 로그인하고 돌아오면 그 자리에서 이어 간다', async () => {
  const back = async (channel, social, extra = {}) => {
    const s = walk(channel, { extra: { client: true, ...extra }, replies: { pages: { pages: [{ id: '1', name: 'my_shop' }] }, check: { ok: true, why: null } } });
    s.ctx.location.search = '?social=' + social + '&channel=' + channel;
    await s.contentEnter();
    return s;
  };
  assert.match((await back('threads', 'connected', { connected: true, account: 'my_shop' })).page(), /@my_shop 연결 끝!/);
  assert.match((await back('facebook', 'choose', { choose: true })).page(), /이 페이지가 맞나요/);
  assert.match((await back('instagram', 'choose', { choose: true })).page(), /이 계정이 맞나요/);
  for (const [social, said] of [['cancelled', /로그인을 멈췄습니다\. 다른 계정이 보였다면 아래 ‘계정 고르기’대로 바꾼 뒤 다시 누르세요/], ['late', /로그인 시간이 지났습니다/], ['failed', /돌아올 주소와 시크릿 코드를 다시 넣으세요/]]) {
    const s = await back('threads', social);
    assert.equal(heading(s.page()), '쓰레드로 로그인하기');
    assert.match(s.page(), said);
  }
  assert.match((await back('facebook', 'nopage')).page(), /올릴 수 있는 페이지가 오지 않았습니다[\s\S]*내 페이지만 고르기/);
  for (const [channel, social, said] of [['threads', 'other', /다른 계정으로 로그인했습니다\. 쓰던 연결은 그대로/], ['threads', 'kept', /예약한 글이나 확인할 글이 남아 있어/], ['instagram', 'nopage', /공유한 인스타그램 계정이 없습니다/], ['instagram', 'failed', /구성 ID/], ['instagram', 'late', /로그인 시간이 지났습니다/]]) {
    const s = await back(channel, social, { connected: true });
    assert.match(s.errors.at(-1), said);
    assert.match(s.page(), /data-account=/);
  }
  const odd = await back('threads', '<b>');
  assert.deepEqual(odd.errors, []);
  assert.match(odd.page(), /data-account=/);
});

test('계정 연결 · 새로 고쳐도 하던 안내가 열리고, 저장소를 못 쓰거나 값이 깨져도 따라 할 수 있다', async () => {
  const s = screen(view({ accounts: fresh('instagram') }), { hash: '#content-accounts', memo: { app: APP, at: { instagram: 'ig-accept' }, open: 'instagram' } });
  await s.contentEnter();
  assert.equal(heading(s.page()), '인스타그램에서 수락하기');
  const done = screen(view(), { hash: '#content-accounts', memo: { app: APP, open: 'instagram' } });
  await done.contentEnter();
  assert.match(done.page(), /data-account=/, '이미 연결됐으면 안내를 열지 않는다');
  const b = walk('instagram', { blocked: true });
  await b.press('walk-open', { channel: 'instagram' });
  await b.send({});
  await b.send({ app: APP });
  assert.match(b.page(), new RegExp(`apps/${APP}/use_cases`), '저장소가 막혀도 이번 화면에서는 기억한다');
  for (const memo of [{ app: '"><script>', at: { instagram: 'th-login', threads: 'nope' }, me: { instagram: '<b>' }, open: '__proto__' }, { app: APP, at: { instagram: 'ig-token' }, t: now - 31 * 86400 }, { at: null, me: 3 }]) {
    const x = screen(view({ accounts: fresh('instagram') }), { hash: '#content-accounts', memo });
    assert.deepEqual(JSON.parse(JSON.stringify(x.contentMemo())), { app: '', me: {}, at: {}, open: null });
    assert.match(x.page(), /data-ct="walk-open"[^>]*>연결하기/);
  }
  // 연결된 다른 곳의 이름을 미리 채운다.
  const pre = walk('threads', { at: 'th-invite' });
  await pre.press('walk-open', { channel: 'threads' });
  assert.match(pre.page(), /name="me" value="bakery"/);
});

test('계정 연결 · 다른 계정이라 거절되면 그 단계에 남고, 저장한 뒤 답이 짧아도 이어 간다', async () => {
  const s = walk('instagram', { at: 'ig-paste', replies: { paste: () => { throw Error('지금은 @my_shop에 연결돼 있습니다.'); } } });
  await s.press('walk-open', { channel: 'instagram' });
  await assert.rejects(s.send({ token: TOKEN }), /지금은 @my_shop/);
  assert.equal(heading(s.page()), '토큰 붙여 넣기');
  const v = view({ accounts: fresh('instagram', { choose: true }) }), t = screen(v, { hash: '#content-accounts', memo: { app: APP, at: { instagram: 'ig-paste' } }, replies: { paste: { ok: true }, pages: { ok: true, pages: [{ id: '1', name: 'my_shop' }] } } });
  v.accounts[0].choose = false;
  await t.press('walk-open', { channel: 'instagram' });
  t.ctx.set({ ...v });
  t.ctx.api = ((real) => async (path, body) => (body.action === 'overview' ? view({ accounts: fresh('instagram', { choose: true }) }) : real(path, body)))(t.ctx.api);
  await t.send({ token: TOKEN });
  assert.match(t.page(), /이 계정이 맞나요/);
});

test('계정 연결 · 오류는 안내 안에 적고, 두 번 누른 것은 다음 단계까지 넘기지 않는다', async () => {
  const slot = { textContent: '' }, s = walk('threads', { at: 'th-perm' }), at = () => s.ctx.at()?.step;
  let clock = 1000;
  s.ctx.Date = class extends Date { static now() { return clock; } };
  s.ctx.document.querySelector = (k) => (k === '.ct-walk-error' ? slot : null);
  const click = async (what, data = {}) => {
    const b = { disabled: false, dataset: { ct: what, ...data }, closest: (q) => (q === '[data-ct]' || q === '#ct-body' || (q === '.ct-walk' && s.ctx.at()) ? b : null) };
    for (const f of s.on.click) f({ target: b, preventDefault() {} });
    await new Promise((r) => setImmediate(r));
  };
  await click('walk-open', { channel: 'threads' });
  await click('walk-next');
  assert.equal(at(), 'th-perm', '방금 바뀐 화면은 잠깐 누르지 않은 것으로 본다');
  clock += 1000;
  await click('walk-next');
  assert.equal(at(), 'th-invite');
  clock += 1000;
  s.ctx.navigator = {};
  await click('walk-copy', { copy: 'ask' });
  assert.match(slot.textContent, /복사하지 못했습니다/);
  assert.deepEqual(s.errors.filter(Boolean), [], '화면 맨 위에는 적지 않는다');
});

test('계정 연결 · 다시 그려도 적던 값·펼친 도움말·오류·초점이 남고, 다음 단계에는 옮기지 않는다', async () => {
  const s = walk('threads', { at: 'th-keys', extra: { client: true } });
  // 칸과 접는 칸만 흉내 내는 작은 화면
  const el = { list: [], walk: null, focus() {}, contains: (x) => el.list.includes(x), querySelectorAll: (q) => (q.includes('.ct-walk input') ? el.list : []),
    querySelector: (q) => (q === '.ct-walk' ? el.walk : el.list.find((x) => q === x.key) ?? null), set innerHTML(html) {
      const form = { hasAttribute: (k) => ['data-ct-form', 'data-channel'].includes(k), getAttribute: (k) => (k === 'data-channel' ? 'threads' : 'walk') };
      this.list = [...html.matchAll(/<input name="([\w-]+)"/g)].map(([, name]) => ({ tagName: 'INPUT', key: `[data-ct-form="walk"][data-channel="threads"] [name="${name}"]`, value: '', hasAttribute: (k) => k === 'name', getAttribute: () => name, closest: () => form, focus() { s.ctx.document.activeElement = this; } }));
      const parts = { '.easy-help': { open: false }, '.ct-walk-error': { textContent: '' } };
      this.walk = { dataset: { walk: /data-walk="([\w-]+)"/.exec(html)?.[1] }, parts, querySelector: (q) => parts[q] ?? null };
    } };
  s.ctx.CSS = { escape: String };
  s.ctx.document.getElementById = (id) => (id === 'ct-body' ? el : { textContent: '' });
  await s.press('walk-open', { channel: 'threads' });
  assert.deepEqual(el.list.map((x) => x.key.match(/name="([\w-]+)"\]$/)[1]), ['th-id', 'secret']);
  el.list[1].value = SECRET;
  el.walk.parts['.easy-help'].open = true;
  el.walk.parts['.ct-walk-error'].textContent = '서로 맞지 않습니다.';
  s.ctx.document.activeElement = el.list[0];
  s.contentPaint();
  assert.deepEqual([el.list[1].value, el.walk.parts['.easy-help'].open, el.walk.parts['.ct-walk-error'].textContent], [SECRET, true, '서로 맞지 않습니다.']);
  assert.equal(s.ctx.document.activeElement, el.list[0]);
  await s.press('walk-next');
  assert.equal(el.walk.dataset.walk, 'th-login');
  assert.deepEqual([el.list.length, el.walk.parts['.easy-help'].open, el.walk.parts['.ct-walk-error'].textContent], [0, false, '']);
  assert.ok(!JSON.stringify(s.ctx.localStorage.data).includes(SECRET));
  const src = readFileSync('ui/content.js', 'utf8');
  for (const k of ['data-step', 'data-page', 'data-copy']) assert.match(src.match(/function contentKey[^]*?\n}/)[0], new RegExp(`'${k}'`));
  // 기기에 남기는 것은 하던 연결과, 보인다고 답한 페이지 번호뿐이다.
  assert.deepEqual(src.match(/localStorage\.setItem\('[\w-]+', [^;]+;/g), ["localStorage.setItem('ieum-connect', JSON.stringify(x));", "localStorage.setItem('ieum-fb-seen', page);"]);
});

// ── 새 모습: 무엇을 먼저 보여 주고 무엇을 접는지 ─────────────────
const before = (html, ...list) => { let at = -1; for (const x of list) { const i = html.indexOf(x, at + 1); assert.ok(i > at, x + ' 차례'); at = i; } };
const making = (extra = {}) => ({ id: 2, title: '콘텐츠 · 식빵', job_id: 9, channels: ['threads'], mode: 'review', publish_at: null, stopped: false,
  steps: [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'dots', state: 'now', label: '조사·기획' }], ...extra });

test('콘텐츠 화면 · 제목 줄은 다른 화면과 같고, 안쪽 메뉴는 쉬운 말이며 주소는 그대로다', () => {
  for (const [hash, label] of [['#content', '올릴 글'], ['#content-rule', '자동 설정'], ['#content-accounts', '계정 연결']]) {
    const html = screen(view(), { hash }).page();
    assert.match(html, /<div class="page-head"><div class="page-title"><h1>콘텐츠<\/h1><p><span id="ct-say">주제만 적으면/);
    assert.equal(html.match(/<h1/g).length, 1);
    for (const [to, name] of [['', '올릴 글'], ['-rule', '자동 설정'], ['-accounts', '계정 연결']])
      assert.match(html, new RegExp(`<a href="#content${to}"${name === label ? ' aria-current="page"' : ' '}>${name}</a>`));
  }
  assert.doesNotMatch(readFileSync('ui/content.css', 'utf8'), /\.ct \{[^}]*max-width|border-left: 4px/, '본문 폭과 시작선을 따로 두지 않는다');
});

test('콘텐츠 화면 · 할 일 → 만드는 중 → 맡기기 → 예약 → 올린 글, 승인할 글이 없으면 맡기기가 먼저다', () => {
  const posts = [post(), post({ id: 6, title: '예약 글', status: 'scheduled', publish_at: now + 7200, targets: [target('threads', 'wait', { next_at: now + 7200 })] }), post({ id: 7, title: '지난 글', status: 'done', targets: [target('threads', 'done')] })];
  before(screen(view({ posts, contents: [making()] })).page(), '승인 기다리는 글', '비서들이 만드는 중', '콘텐츠 자세히 맡기기', '예약한 글', '올린 글');
  before(screen(view({ posts: posts.slice(1), contents: [making()] })).page(), '콘텐츠 자세히 맡기기', '비서들이 만드는 중', '예약한 글', '올린 글');
  const broken = post({ id: 8, status: 'failed', targets: [target('threads', 'failed')] });
  before(screen(view({ posts: [broken, ...posts], contents: [making()] })).page(), '확인이 필요한 글', '승인 기다리는 글', '비서들이 만드는 중', '콘텐츠 자세히 맡기기');
  // 처음이면 누가 어떤 차례로 하는지 그림으로 보여 준다.
  assert.match(screen(view()).page(), /이렇게 만들어집니다[\s\S]*<ol class="thread"[\s\S]*주제 적기[\s\S]*주제와 사실[\s\S]*글과 그림[\s\S]*보고 승인하기[\s\S]*올리기/);
  assert.doesNotMatch(screen(view({ contents: [making()] })).page(), /이렇게 만들어집니다/);
});

test('콘텐츠 화면 · 만드는 중에 멈추거나 취소되면 그렇게 말하고, 나누기 전에도 다음 차례를 보여 준다', () => {
  const html = (extra) => screen(view({ contents: [making(extra)] })).page();
  assert.match(html({ steps: [{ role: 'pickle', state: 'now', label: '배정' }], job_id: null }), /class="state is-now">피클이 일을 나누는 중</);
  assert.match(html({ steps: [{ role: 'pickle', state: 'now', label: '배정' }], job_id: null }), /<b>피클<\/b><small>마지막 확인[^]*<b>나<\/b>/);
  assert.match(html({ steps: [{ role: 'pickle', state: 'stopped', label: '배정' }] }), /class="state is-bad">취소됨/);
  assert.match(html({ steps: [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'duet', state: 'blocked', label: '조사·기획' }] }), /class="state is-bad">듀엣 차례에서 멈춤/);
  assert.match(html({ mode: 'auto' }), /<b>나<\/b><small>올라간 글 보기/);
  assert.match(html({}), /data-ct="job"[^>]*data-id="9"[\s\S]*data-ct="drop"[^>]*data-sure="정말 그만두기"/);
});

test('승인할 글 · 휴대폰 모습이 먼저, 고치기는 접혀 있고, 단추는 올린다고 말한다', () => {
  const html = screen(view({ posts: [post({ texts: { instagram: '인스타 <b>글</b> #소금빵', threads: '쓰레드 글' }, images: [71, 72].map((id) => ({ id, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null })) })] })).page();
  before(html, 'class="ct-look"', '인스타 &lt;b&gt;글&lt;/b&gt;', 'class="ct-checks"', '승인하고 지금 올리기', '<details class="fold ct-edit"', '<textarea rows="5" data-ct-field="text"', 'data-ct="save"');
  assert.match(html, /<details class="fold ct-edit" data-fold="edit-5" ?>/, '고칠 것이 없으면 접어 둔다');
  assert.match(html, /data-ct="look" data-channel="instagram" aria-pressed="true"[\s\S]*data-ct="look" data-channel="threads" aria-pressed="false"/);
  assert.match(html, /올릴 곳마다 글이 다릅니다/, '다른 글이 있다는 것을 숨기지 않는다');
  assert.match(html, /class="ct-tag">#소금빵</);
  assert.doesNotMatch(screen(view({ posts: [post()] })).page(), /올릴 곳마다 글이 다릅니다/);
  assert.match(screen(view({ posts: [post()] })).page(), /‘AI로 만듦’ 표시가 함께 붙습니다/);
});

test('승인할 글 · 미리보기를 바꾸면 그곳에 올라갈 글과 순서가 보인다', async () => {
  const r = room({ first: post({ texts: { instagram: '인스타 글', threads: '쓰레드 글' } }) });
  const look = () => r.page().match(/<div class="ct-look">[^]*?<div class="ct-decide">/)[0];
  assert.match(look(), /<img[^]*인스타 글/, '인스타그램은 사진이 먼저');
  await r.press('look', { channel: 'threads' });
  assert.match(look(), /쓰레드 글[^]*<img/, '쓰레드는 글이 먼저');
  assert.doesNotMatch(look(), /인스타 글|‘AI로 만듦’/, '쓰레드에는 AI 표시를 보내지 않는다');
  assert.deepEqual(r.calls.filter((x) => x.action !== 'overview'), [], '보기만 바꾼 것은 서버에 보내지 않는다');
  // 고치는 칸에 쓰면 그곳의 모습이 바로 바뀐다.
  r.type('고친 인스타 글', 'text', { dataset: { ctField: 'text', channel: 'instagram' } });
  assert.match(look(), /고친 인스타 글/);
});

test('승인할 글 · 올릴 곳마다 준비됐는지 한 줄로 보이고, 고쳐야 하면 고치기가 펼쳐진다', () => {
  const rows = (p, accounts) => screen(view({ posts: [post(p)], ...(accounts ? { accounts } : {}) })).page().match(/<ul class="ct-checks">[^]*?<\/ul>/)[0].split('<li').slice(1);
  const [insta, threads, facebook] = rows({});
  assert.match(insta, /value="instagram" checked[\s\S]*인스타그램[\s\S]*@bakery[\s\S]*9 \/ 2,200자 · 사진 1장[\s\S]*class="state is-ok">준비됨/);
  assert.match(threads, /9 \/ 500자/);
  assert.match(facebook, /value="facebook" >[\s\S]*올리지 않음/);
  assert.doesNotMatch(facebook, /준비됨|0 \/|<em>/);
  assert.match(rows({ images: [], checks: { instagram: { problems: ['사진이 한 장은 있어야 합니다.'] }, threads: good, facebook: good } })[0], /class="state is-bad">고칠 것 있음[\s\S]*<em>사진이 한 장은 있어야 합니다\./);
  const off = rows({}, ['instagram', 'threads', 'facebook'].map((c) => account(c, c === 'threads' ? { connected: false, account: null } : {})))[1];
  assert.match(off, /class="state is-bad">고칠 것 있음[\s\S]*계정을 먼저 연결하세요[\s\S]*href="#content-accounts"/);
  const open = (p) => /<details class="fold ct-edit" data-fold="edit-5" open>/.test(screen(view({ posts: [post(p)] })).page());
  assert.equal(open({}), false);
  assert.equal(open({ texts: { all: '가'.repeat(501) } }), true, '글이 길면 펼친다');
  assert.equal(open({ texts: { all: '' }, images: [], job_id: null }), true, '직접 쓰기로 만든 빈 글은 바로 쓸 수 있다');
  // 사진이 꼭 필요한 곳을 보고 있으면 사진 넣기가 그 자리에 하나만 있다.
  const need = screen(view({ posts: [post({ images: [] })] })).page();
  assert.equal(need.match(/data-ct-file/g).length, 1);
  before(need, 'class="ct-look"', 'data-ct-file', 'class="ct-checks"');
});

test('올린 글 · 다섯 건까지만 펼치고 나머지는 접는다', () => {
  const list = Array.from({ length: 8 }, (_, i) => post({ id: 20 + i, title: '글 ' + i, status: 'done', targets: [target('threads', 'done')] }));
  const html = screen(view({ posts: list })).page();
  before(html, '올린 글 <small>8건', 'data-post="24"', '<details class="fold ct-old" data-fold="old"', '지난 글 3건 더 보기', 'data-post="25"');
  assert.doesNotMatch(screen(view({ posts: list.slice(0, 5) })).page(), /더 보기/);
});

test('자동 설정 · 우리 가게와 올리는 방식을 나누고, 고른 결과를 한 문장으로 보여 준다', () => {
  const say = (extra) => /<b class="ct-rule-say"[^>]*>([^<]*)</.exec(screen(view({ rule: { ...rule, ...extra } }), { hash: '#content-rule' }).page())[1];
  const repeat = { days: [1, 4], time: '09:00', lead: 24 };
  assert.equal(say({ mode: 'auto', repeat }), '매주 월·목 오전 9시, 승인 없이 인스타그램·쓰레드에 올립니다.');
  assert.equal(say({ repeat: { ...repeat, days: [0, 6], time: '18:30' } }), '매주 토·일 오후 6시 30분, 내가 승인한 글만 인스타그램·쓰레드에 올립니다.');
  assert.equal(say({ mode: 'auto', repeat: { days: [0, 1, 2, 3, 4, 5, 6], time: '12:00', lead: 6 }, channels: ['facebook'] }), '매일 낮 12시, 승인 없이 페이스북에 올립니다.');
  assert.equal(say({}), '내가 맡길 때만 만들고, 승인한 글만 인스타그램·쓰레드에 올립니다.');
  assert.equal(say({ mode: 'auto' }), '내가 맡길 때만 만들고, 승인 없이 인스타그램·쓰레드에 올립니다.');
  assert.equal(say({ channels: [] }), '올릴 곳을 하나 이상 고르세요.');
  assert.equal(say({ repeat: { ...repeat, days: [] } }), '올릴 요일을 하나 이상 고르세요.');
  assert.equal(say({ repeat: { ...repeat, time: '' } }), '올릴 시각을 고르세요.');
  const html = screen(view(), { hash: '#content-rule' }).page();
  before(html, '우리 가게', 'name="about"', 'name="avoid"', '올리는 방식', 'name="channels"', 'name="mode"', 'name="repeat"', 'ct-rule-say', '<button class="primary">저장');
  // 고르는 동안에도 문장이 따라 바뀐다.
  const s = screen(view(), { hash: '#content-rule' }), parts = {}, values = { about: '소개', mode: 'auto', repeat: 'on', time: '09:00', lead: '24' };
  s.ctx.FormData = class { get(k) { return values[k] ?? null; } getAll(k) { return k === 'days' ? ['1', '4'] : ['instagram', 'threads']; } };
  s.contentInput({ name: 'mode', form: { dataset: { ctForm: 'rule' }, querySelector: (q) => (parts[q] ??= {}) }, closest: () => null });
  assert.equal(parts['.ct-rule-say'].textContent, '매주 월·목 오전 9시, 승인 없이 인스타그램·쓰레드에 올립니다.');
  assert.equal(parts['.ct-unsaved'].textContent, '아직 저장하지 않았습니다');
});

test('계정 연결 · 몇 곳이 연결됐는지 먼저 말하고, 연결된 곳은 접어 두고 안 된 곳은 연결하기만 보인다', () => {
  const html = screen(view({ accounts: [account('instagram'), account('threads', { connected: false, account: null }), account('facebook', { connected: false, account: null })] }), { hash: '#content-accounts' }).page();
  assert.match(html, /3곳 중 1곳 연결됨/);
  const [insta, threads, facebook] = html.split('data-account="').slice(1);
  assert.match(insta, /연결됨[\s\S]*@bakery[\s\S]*<details class="ct-more"[^>]*><summary[^>]*>관리<\/summary>[\s\S]*올릴 준비 확인[\s\S]*연결 해제/);
  assert.match(threads, /class="primary" data-ct="walk-open"[^>]*>연결하기/);
  assert.match(facebook, /class="light" data-ct="walk-open"[^>]*>연결하기/);
  assert.match(screen(view(), { hash: '#content-accounts' }).page(), /모두 연결됐습니다/);
  assert.doesNotMatch(screen(view(), { hash: '#content-accounts' }).page(), /한 번에 하나씩 따라 하면/);
  const none = screen(view({ accounts: ['instagram', 'threads', 'facebook'].map((x) => account(x, { connected: false, account: null })) }), { hash: '#content-accounts' }).page();
  assert.match(none, /아직 연결된 곳이 없습니다/);
  assert.doesNotMatch(none, /0곳/);
  // 끊긴 곳은 숨기지 않는다.
  const cut = screen(view({ accounts: [account('threads', { problem: '연결이 끊겼습니다.' })] }), { hash: '#content-accounts' }).page();
  assert.match(cut, /1곳 중 0곳 연결됨[\s\S]*다시 연결 필요/);
  assert.doesNotMatch(cut, /ct-more/);
});

test('콘텐츠 화면 · 어려운 말(발행·게시·배정)이 보이지 않고, 서버가 말하는 메뉴 이름도 같다', () => {
  const posts = [post(), post({ id: 6, status: 'scheduled', publish_at: now + 7200, targets: [target('threads', 'wait', { next_at: now + 7200 })] }), post({ id: 8, status: 'failed', targets: [target('threads', 'failed')] })];
  for (const hash of ['#content', '#content-rule', '#content-accounts']) for (const mode of ['review', 'auto'])
    assert.doesNotMatch(screen(view({ posts, contents: [staged()], rule: { ...rule, mode, repeat: { days: [1], time: '09:00', lead: 24 }, next_at: now + 9000 } }), { hash }).page(), /발행|게시|배정|업로드/, hash);
  assert.doesNotMatch(readFileSync('worker/social.js', 'utf8'), /‘발행’/);
  assert.match(screen(view()).contentGuide(), /계정 연결에서 ‘연결하기’를 누르면/);
});

// ── 네 단계 콘텐츠 ─────────────────────────────────────────────
const staged = (extra = {}) => ({ id: 2, title: '콘텐츠 · 식빵', job_id: 9, channels: ['instagram'], mode: 'auto', publish_at: now + 3000, stopped: false,
  steps: [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'duet', state: 'done', label: '기획' }, { role: 'muse', state: 'done', label: '글' }, { role: 'dots', state: 'now', label: '검수' }, { role: 'pickle', state: 'next', label: '확인' }], ...extra });

test('콘텐츠 화면 · 기획·글·검수·확인 차례를 쉬운 말로 보여 준다', () => {
  const html = screen(view({ contents: [staged()] })).page();
  assert.match(html, /닷츠가 검수하는 중/);
  assert.match(html, /기획 · 끝남[^]*글 쓰기 · 끝남[^]*검수 · 하는 중[^]*마지막 확인/);
  const at = (label) => screen(view({ contents: [staged({ steps: [{ role: 'duet', state: 'now', label }] })] })).page();
  assert.match(at('수정'), /듀엣이 글 고치는 중/);
  assert.match(at('기획·글'), /듀엣이 기획하고 글 쓰는 중/);
  assert.match(at('기획'), /듀엣이 기획하는 중/);
});

test('콘텐츠 화면 · 새 콘텐츠는 세 칸에 맡은 비서를 적고, 몇 시까지 답이 없으면 누구에게 넘기는지 알려 준다', () => {
  const trio = (extra = {}) => staged({ trio: true, light: true, draws: true, stage: 'make', who: { plan: 'muse', make: 'dots', post: 'muse' }, turn: { role: 'dots', hand: now + 900, to: 'duet' },
    steps: [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'muse', state: 'done', label: '주제와 사실' }, { role: 'dots', state: 'now', label: '글과 그림' }, { role: 'pickle', state: 'next', label: '확인' }], ...extra });
  const page = (extra) => screen(view({ contents: [trio(extra)] })).page(), html = page();
  assert.match(html, /class="state is-now">글과 그림 · 닷츠가 만드는 중</);
  assert.match(html, /<li class="is-done">[^]*주제와 사실<small>뮤즈[^]*<li class="is-now" aria-current="step">[^]*글과 그림<small>닷츠[^]*<li>[^]*올리기<small>뮤즈/);
  assert.match(html, /닷츠가 \d\d:\d\d까지 열지 않으면 듀엣에게 넘길 예정입니다/);
  assert.doesNotMatch(html, /class="thread"|검수/, '같은 차례를 두 번 그리지 않는다');
  assert.match(page({ turn: { role: 'dots', hand: now - 60, to: 'duet' } }), /아직 열지 않아 곧 듀엣에게 넘깁니다/);
  assert.match(page({ turn: { role: 'dots', hand: now - 60, open: true } }), /닷츠가 열어 보고 일하는 중입니다/);
  assert.doesNotMatch(page({ turn: { role: 'dots', hand: now + 900 } }), /넘길 예정|일하는 중입니다/, '이을 비서가 없으면 넘긴다고 하지 않는다');
  assert.match(page({ stage: 'post', turn: undefined, steps: [{ role: 'dots', state: 'done', label: '글과 그림' }, { role: 'pickle', state: 'now', label: '확인' }] }), /올릴 준비를 하는 중/);
  assert.match(screen(view({ posts: [post({ team: { plan: 'muse', write: 'dots', check: null, trio: true, passed: true } })] })).page(), /뮤즈가 주제를 정하고 닷츠가 글과 그림을 만듦 · 글과 그림 문구의 숫자·날짜 맞음/);
  assert.match(screen(view({ posts: [post({ team: { plan: 'dots', write: 'dots', check: null, trio: true, passed: false } })] })).page(), /닷츠가 주제와 글, 그림을 만듦 · 숫자나 날짜를 확인해 주세요/);
});

test('콘텐츠 화면 · 네 단계 가운데 어디인지와 실제 담당을 보여 주고, 맡지 않은 비서 이름은 나오지 않는다', () => {
  const steps = (write, check) => [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'dots', state: 'done', label: '기획' }, { role: 'duet', state: write, label: '글' }, { role: 'dots', state: check, label: '검수' }, { role: 'pickle', state: 'next', label: '확인' }];
  const page = (extra, more) => screen(view({ contents: [staged({ steps: steps('now', 'next'), stage: 'write', fixed: false, ...extra })], ...more })).page();
  const html = page();
  assert.match(html, /class="state is-now">작성\/검수 · 듀엣이 글 쓰는 중</);
  assert.match(html, /class="ct-stages"[^]*<li class="is-done">[^]*기획\/구성[^]*<li class="is-now" aria-current="step">[^]*작성\/검수[^]*<li>[^]*피드백\/수정[^]*<li>[^]*게재/);
  assert.match(page({ stage: 'fix', fixed: true, steps: [{ role: 'duet', state: 'now', label: '수정' }] }), /피드백\/수정 · 듀엣이 글 고치는 중/);
  assert.match(page({ stage: 'post' }), /피드백\/수정<small>고칠 것 없었음/);
  assert.match(page({ steps: steps('blocked', 'next'), why: '원문에 <가격>이 없습니다' }), /듀엣 차례에서 멈춤[^]*멈춘 까닭: 원문에 &lt;가격&gt;이 없습니다/);
  // 앞 버전에서 시작한 콘텐츠에는 네 단계 줄이 없다.
  assert.doesNotMatch(screen(view({ contents: [staged()] })).page(), /ct-stages/);
  const written = post({ author: 'duet', team: { write: 'duet', check: 'dots', passed: true } }), all = html + screen(view({ posts: [written] })).page();
  assert.doesNotMatch(all, /뮤즈/, '글 담당이 듀엣이면 뮤즈라고 적지 않는다');
  assert.match(all, /듀엣이 쓰고 닷츠가 검수함/);
  assert.match(screen(view({ posts: [post({ team: { write: 'duet', check: 'dots', passed: false } })] })).page(), /닷츠의 검수에서 확인할 것이 남았습니다/);
  assert.match(screen(view({ posts: [post({ team: { write: 'duet', check: null, passed: false } })] })).page(), /듀엣이 씀 · 검수한 비서 없음/);
});

test('콘텐츠 화면 · 사진 부탁은 올릴 자리와 구상을 보여 주고, 올린 사진을 담당 대신 붙인다', async () => {
  const photo = { id: 33, cut: 1, role: 'pickle', status: 'requested', ask: true, line: '', shot: '' }, plan = { photo_plan: '창가의 <b>소금빵</b>' };
  const s = screen(view({ contents: [staged({ photos: [photo], ...plan })] })), html = s.page(), sent = [];
  assert.match(html, /사진 1장이 필요합니다/);
  assert.match(html, /<details[^>]*>[^]*사진 구상[^]*창가의 &lt;b&gt;소금빵/);
  assert.match(html, /type="file" accept="image\/\*" data-ct-photo data-id="9" data-deliverable="33"/);
  // 피클이 보고한 뒤에도 올라가도록 자료실을 거치지 않고 결과물 자리에 바로 올린다
  s.ctx.fetch = async (url, opts) => { sent.push([opts.method, url]); return { ok: true, json: async () => ({ ok: true }) }; };
  await s.contentPhotoFor({ dataset: { id: '9', deliverable: '33' }, files: [new Blob(['123456'])] });
  assert.deepEqual(sent, [['POST', '/api/v1/files/upload?' + new URLSearchParams({ deliverable: 33, id: 9, name: '올릴 사진.jpg' })]]);
  assert.deepEqual(s.calls.filter((c) => c.action !== 'overview'), []);
  // 비서가 만드는 중이면 조르지 않는다
  const busy = screen(view({ contents: [staged({ photos: [{ ...photo, role: 'dots', ask: false }], ...plan })] })).page();
  assert.doesNotMatch(busy, /사진 1장이 필요합니다|data-ct-photo/);
  assert.match(busy, /사진은 닷츠가 만드는 중/);
});

test('콘텐츠 화면 · 사진 여러 장을 부탁하면 번호와 들어갈 글, 장면을 적고 한 장씩 올릴 자리를 준다', () => {
  const cell = (cut, extra) => ({ id: 30 + cut, cut, role: 'pickle', status: 'requested', ask: true, line: '', shot: '자른 <단면>', ...extra });
  const html = screen(view({ contents: [staged({ photos: [cell(1, { status: 'submitted', ask: false }), cell(2, { line: '매일 9시' }), cell(3)], photo_plan: '기획' })] })).page();
  assert.match(html, /사진 2장이 필요합니다[^]*한 장만 올려도 이어 갑니다/);
  assert.match(html, /2번 사진[^]*자른 &lt;단면&gt;[^]*들어갈 글: 매일 9시[^]*data-deliverable="32"[^]*3번 사진[^]*data-deliverable="33"/);
  assert.doesNotMatch(html, /들어갈 글: 없음/);
  assert.doesNotMatch(html, /1번 사진|data-deliverable="31"/, '이미 온 사진은 다시 부탁하지 않는다');
  const busy = screen(view({ contents: [staged({ photos: [cell(1, { role: 'dots', status: 'submitted', ask: false }), cell(2, { role: 'dots', ask: false }), cell(3, { role: 'dots', ask: false })] })] })).page();
  assert.match(busy, /사진은 닷츠가 만드는 중\(3장 중 1장 도착\)/);
});

test('콘텐츠 화면 · 승인할 때 비서가 사진에서 본 것을 보여 주고, 한 장만 다시 그려 달라고 할 수 있다', async () => {
  const image = (id, extra) => ({ id, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null, by: 'dots', ...extra });
  const images = [image(71, { seen: '쟁반 위 <소금빵> 3개', seen_by: 'duet', again: true }), image(72, { redo: 'dots' }), image(73, { by: 'owner' }), image(74, { seen: '글자가 깨짐', seen_by: 'duet', fix: true })];
  const s = screen(view({ posts: [post({ images })] })), html = s.page();
  assert.match(html, /사진 1[^]*쟁반 위 &lt;소금빵&gt; 3개[^]*듀엣이 봄[^]*data-ct="photo-ask"[^>]*data-image="71"/);
  assert.match(html, /사진 2[^]*닷츠가 다시 그리는 중/);
  assert.match(html, /사진 3[^]*내가 넣은 사진/);
  assert.match(html, /사진 4[^]*고칠 점: 글자가 깨짐/);
  assert.equal(html.match(/data-ct="photo-ask"/g).length, 1, '다시 부탁할 수 있는 사진에만 단추를 준다');
  await s.press('photo-ask', { image: '71' });
  assert.match(s.page(), /data-ct-field="redo"[^]*data-ct="photo-redo"[^>]*data-image="71"/);
  await assert.rejects(s.press('photo-redo', { image: '71' }), /고칠 점을 적어 주세요/);
  s.contentInput({ value: '더 밝게', dataset: { ctField: 'redo' }, closest: () => ({ dataset: { post: '5' } }) });
  await s.press('photo-redo', { image: '71' });
  assert.deepEqual(s.calls.find((c) => c.action === 'photo'), { action: 'photo', id: 5, image: 71, feedback: '더 밝게' });
  assert.match(s.toasts.join(), /사진 1장을 다시 부탁했습니다/);
  assert.doesNotMatch(screen(view({ posts: [post()] })).page(), /비서가 본 사진/, '적을 것이 없으면 자리도 없다');
});

test('콘텐츠 화면 · 글이 없는 채 게시 시각이 다가오면 직접 쓰기와 그만두기를 준다', async () => {
  const s = screen(view({ contents: [staged({ late: true })] }), { replies: { write: { ok: true, id: 12 } } });
  assert.match(s.page(), /글이 아직 없습니다[^]*직접 쓰기[^]*그만두기/);
  await s.press('take', { id: '2' });
  assert.deepEqual(s.calls[0], { action: 'write', id: 2 });
  assert.doesNotMatch(screen(view({ contents: [staged()] })).page(), /data-ct="take"/);
});

test('콘텐츠 화면 · 고치기 전 사진이 남아 있으면 승인할 때 한 번 더 묻고, 그릴 비서가 없는 사진은 그 자리에 올리게 한다', async () => {
  const image = (id, extra) => ({ id, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350, alt: null, by: 'dots', ...extra });
  const s = screen(view({ posts: [post({ images: [image(71), image(72, { redo: 'dots' }), image(73, { alone: true })] })] })), html = s.page();
  assert.match(html, /사진 2, 3번은 아직 고치기 전 사진입니다\.[^]*data-ct="approve"[^>]*data-sure="고치기 전 사진으로 올리기"/);
  assert.match(html, /사진 3<\/b>\s*<span class="is-bad">다시 그릴 비서가 없습니다\. 새 사진을 올려 주세요<\/span>/);
  assert.match(html, /data-image="73" aria-label="사진 3 바꿔 올리기" data-ct-file/);
  await s.press('approve');
  assert.equal(s.calls.find((c) => c.action === 'approve').as_is, true);
  const fine = screen(view({ posts: [post({ images: [image(71)] })] }));
  assert.doesNotMatch(fine.page(), /고치기 전 사진/);
  await fine.press('approve');
  assert.equal('as_is' in fine.calls.find((c) => c.action === 'approve'), false);
  // 고른 사진 한 장만 그 자리에 바꿔 넣는다
  const r = room({ first: post({ images: [{ id: 71, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350 }, { id: 72, mime: 'image/jpeg', size: 1000, width: 1080, height: 1350 }] }) });
  await r.contentFiles({ dataset: { image: '71' }, files: ['가', '나'], closest: () => ({ dataset: { post: '5' }, querySelector: () => ({}), querySelectorAll: () => [] }) });
  assert.deepEqual([r.server.post.images.length, r.server.post.images[1].id, r.server.post.images[0].id === 71], [2, 72, false]);
});

test('콘텐츠 화면 · 피클 없이 이음이 올린 글은 그렇다고 적고, 맡기기 칸은 언제 올라가는지 알려 준다', () => {
  const html = (approved_by) => screen(view({ posts: [post({ status: 'done', approved_by, targets: [target('threads', 'done')] })] })).page();
  assert.match(html('ieum'), /승인 없이 올림/);
  assert.doesNotMatch(html('ieum') + html('pickle'), /피클 확인 없음/);
  const auto = { rule: { ...rule, mode: 'auto' } };
  assert.match(screen(view(auto)).page(), /준비가 끝난 글은 정한 시각에 올라갑니다/);
  assert.match(screen(view(auto), { hash: '#content-rule' }).page(), /멈춘 글만 나에게 먼저 묻습니다/);
  assert.match(screen(view({}), { state: { content_waiting: { review: 0, problem: 0, ask: 2 } } }).contentHint(), /사진이나 글이 필요한 콘텐츠 2건/);
});

// ── 수준 기준과 그림 순서 ───────────────────────────────────────
const cells = (extra) => [1, 2].map((cut) => ({ id: 30 + cut, cut, role: 'dots', status: 'requested', ask: false, line: '제목', shot: '빵집', prompt: `${cut}번 지시문 <b>`, ...extra }));
const drawn = (extra = {}) => staged({ stage: 'photo', draws: true, fixed: false, steps: [{ role: 'dots', state: 'done', label: '검수' }, { role: 'pickle', state: 'now', label: '확인' }], ...extra });

test('콘텐츠 화면 · 새 기준의 글은 게재 앞에 그림 단계가 있고, 완성된 그림 지시문을 펼쳐 복사한다', async () => {
  const s = screen(view({ contents: [drawn({ photos: cells() })] })), html = s.page();
  assert.match(html, /피드백\/수정[^]*<li class="is-now" aria-current="step">[^]*그림[^]*<li>[^]*게재/);
  assert.match(html, /class="state is-now">그림 · 닷츠가 그리는 중</);
  assert.match(html, /그림을 기다리는 중/);
  assert.match(html, /<details[^>]*><summary>그림 지시문 2개 보기[^]*1번 지시문 &lt;b&gt;[^]*data-ct="copy-prompt"[^]*2번 지시문/);
  await s.contentClick({ dataset: { ct: 'copy-prompt' }, closest: (x) => (x === '.ct-prompt' ? { querySelector: () => ({ textContent: '1번 지시문' }) } : null) });
  assert.deepEqual(s.copied, ['1번 지시문']);
  // 옛 순서로 만들던 글에는 그림 단계가 없다.
  assert.doesNotMatch(screen(view({ contents: [drawn({ draws: undefined, stage: 'write' })] })).page(), /<span>그림<\/span>/);
});

test('콘텐츠 화면 · 그릴 비서가 없으면 지시문을 복사해 다른 그림 앱에서 그린 뒤 올리게 하고, 모두 올려야 이어 간다고 말한다', () => {
  const html = screen(view({ contents: [drawn({ photos: cells({ ask: true, role: 'pickle' }) })] })).page();
  assert.match(html, /사진 2장이 필요합니다[^]*지시문을 복사해[^]*모두 올리면 저절로 이어 갑니다/);
  assert.match(html, /1번 지시문[^]*data-ct="copy-prompt"/);
  assert.match(html, /그림 · 사진이 필요합니다/);
  assert.doesNotMatch(html, /한 장만 올려도|들어갈 글: 제목/);
});

test('콘텐츠 화면 · 승인 화면에서 소식의 날짜와 원문, 기준마다 맞는지, 그림 지시문을 볼 수 있다', () => {
  const level = { news: { date: '2026-12-25', url: 'https://example.com/a?x=1&y=2', what: '예약 <기능>' }, rows: [{ name: '구체적인 사실', ok: true }, { name: '비교나 판단', ok: false }, { name: '바로 해 볼 것', ok: null }] };
  const html = screen(view({ posts: [post({ level, prompts: [{ cut: 1, prompt: '그림 지시문 하나' }], note: '저절로 올리지 않았습니다. 소식이 3일보다 오래됐습니다.' })] })).page();
  assert.match(html, /소식이 3일보다 오래됐습니다/);
  assert.match(html, /12월 25일 소식<\/b> 예약 &lt;기능&gt;[^]*href="https:\/\/example\.com\/a\?x=1&amp;y=2"[^>]*rel="noopener noreferrer"/);
  assert.match(html, /구체적인 사실<\/span>[^]*?있음[^]*비교나 판단<\/span>[^]*?모자람[^]*바로 해 볼 것<\/span>[^]*?답 없음/);
  assert.match(html, /그림 지시문 보기[^]*그림 지시문 하나/);
  assert.doesNotMatch(screen(view({ posts: [post({ level: { news: { ...level.news, url: 'javascript:alert(1)' }, rows: [] } })] })).page(), /javascript:/);
  assert.doesNotMatch(screen(view({ posts: [post()] })).page(), /글의 수준|그림 지시문/);
});

test('콘텐츠 화면 · 그림이 아직 없는 글은 이 글로 그리게 하고, 그리는 중이면 몇 장 왔는지 알린다', async () => {
  const p = post({ images: [], undrawn: true, level: { rows: [] } }), s = screen(view({ posts: [p] })), html = s.page();
  assert.match(html, /아직 그림을 부탁하지 않았습니다[^]*data-ct="save"[^>]*>이 글로 그림 그리기/);
  await s.press('save');
  assert.equal(s.calls[0].action, 'save');
  assert.doesNotMatch(screen(view({ posts: [post({ undrawn: true, level: { rows: [] } })] })).page(), /이 글로 그림 그리기/, '내가 사진을 넣었으면 묻지 않는다');
  assert.match(screen(view({ posts: [post({ prompts: [1, 2, 3].map((cut) => ({ cut, prompt: 'x' })) })] })).page(), /그림 3장 가운데 1장이 왔습니다/);
  const prompts = [1, 2, 3].map((cut) => ({ cut, prompt: 'x' })), at = Date.parse('2027-01-01T19:08:00+09:00') / 1000, wait = (role, images = []) => screen(view({ posts: [post({ images, prompts, draw: { role, at } })] })).page();
  assert.match(wait('muse'), /뮤즈에게 [^<]*19:08[^<]*그림 3장을 부탁했습니다/);
  assert.match(wait('pickle'), /그림을 그릴 비서가 없습니다/);
  assert.doesNotMatch(wait('pickle'), /오면 여기에 붙습니다/);
});

test('콘텐츠 화면 · 자동 설정에서 소식 나이와 사진 화풍을 고르고, 고르지 않았으면 지금 값을 보여 준다', async () => {
  const at = (extra) => screen(view({ rule: { ...rule, news: null, style: '', news_now: 3, news_auto: 3, ...extra } }), { hash: '#content-rule' });
  const html = at().page();
  assert.match(html, /name="news"[^]*<option value="" selected>주제에 맞추기 \(지금은 최근 3일\)[^]*<option value="3" >최근 3일[^]*최근 7일[^]*최근 30일[^]*<option value="0" >상관없음/);
  assert.match(at({ news_now: 0, news_auto: 0 }).page(), /주제에 맞추기 \(지금은 상관없음\)/);
  const typing = at();
  typing.ctx.ui.contentRuleTry({ topics: '동네 꽃 이야기' });
  assert.match(typing.page(), />주제에 맞추기</, '주제를 고치는 중이면 저장하기 전의 값을 단정하지 않는다');
  assert.match(at({ news: 7, news_now: 7 }).page(), /<option value="7" selected>/);
  assert.match(html, /name="look"[^]*<option value="" selected>비서에게 맡기기[^]*종이 공예[^]*그림책 수채[^]*잡지 삽화[^]*직접 적기/);
  assert.match(at({ style: '파란 색연필' }).page(), /<option value="own" selected>[^]*name="style"[^>]*value="파란 색연필"/);
  assert.match(at({ style: '종이 공예' }).page(), /<option value="종이 공예" selected>/);
  const s = at(), send = async (news, look, style) => { s.calls.length = 0; s.ctx.FormData = class { get(k) { return { news, look, style, mode: 'auto', time: '09:00', lead: '24' }[k] ?? null; } getAll() { return []; } }; await s.contentSubmit({ dataset: { ctForm: 'rule' } }); return s.calls.find((x) => x.action === 'rule'); };
  assert.deepEqual(((x) => [x.news, x.style])(await send('', '', '남은 글')), [null, '']);
  assert.deepEqual(((x) => [x.news, x.style])(await send('0', '종이 공예', '')), [0, '종이 공예']);
  assert.deepEqual(((x) => [x.news, x.style])(await send('7', 'own', ' 파란 색연필 ')), [7, ' 파란 색연필 ']);
});

// ── 페이스북 페이지와 앱 공개 ───────────────────────────────────
const fbView = (extra = {}, more = {}) => view({ accounts: [account('instagram'), account('threads'), account('facebook', { account: '동네 <빵집>', page: '100200300', connected_at: now - 9000, ...extra })], ...more });
const cardOf = (s) => s.page().split('data-account="facebook"')[1];

test('페이스북 · 카드에 개인 프로필이 아니라 어느 페이지에 올라가는지와 페이지 여는 길이 있고, 보인다고 답하면 다시 묻지 않는다', async () => {
  const s = screen(fbView(), { hash: '#content-accounts', memo: { app: APP } }), html = cardOf(s);
  assert.match(html, /개인 프로필이 아니라 페이지 ‘동네 &lt;빵집&gt;’에 올라갑니다[^]*href="https:\/\/www\.facebook\.com\/100200300" target="_blank" rel="noopener noreferrer"[^>]*>페이지 열기/);
  assert.match(html, /다른 사람에게도 보이나요\?[^]*나에게만 보일 수 있습니다[^]*data-ct="fb-seen"[^>]*>보여요[^]*data-ct="fb-hidden"[^>]*>안 보여요/);
  assert.equal(s.page().split('다른 사람에게도 보이나요?').length, 2, '페이스북에만 묻는다');
  await s.press('fb-seen');
  assert.doesNotMatch(cardOf(s), /다른 사람에게도/);
  assert.match(cardOf(s), /페이지 열기/);
  // 다른 페이지로 바꾸면 다시 묻고, 저장소를 못 써도 이 화면에서는 기억한다.
  s.ctx.set(fbView({ page: '999' }));
  assert.match(cardOf(s), /다른 사람에게도 보이나요/);
  const no = screen(fbView(), { hash: '#content-accounts', blocked: true });
  await no.press('fb-seen');
  assert.doesNotMatch(cardOf(no), /다른 사람에게도/);
  // 연결 전이거나 페이지 번호가 이상하면 주소를 만들지 않는다.
  for (const page of [null, undefined, '1/../x', 'javascript:1']) assert.doesNotMatch(cardOf(screen(fbView({ page }), { hash: '#content-accounts' })), /페이지 열기/);
});

test('페이스북 · 가장 최근에 올린 페이스북 글 하나에만 어느 페이지인지와 보이는지 묻는 줄이 있다', async () => {
  const sent = (id, channel, done_at = now - 60) => post({ id, title: '콘텐츠 · ' + id, status: 'done', channels: [channel], targets: [target(channel, 'done', { url: 'https://example.com/' + id, done_at })] });
  const s = screen(fbView({}, { posts: [sent(3, 'facebook'), sent(2, 'facebook', now - 4000), sent(1, 'threads')] })), html = s.page();
  assert.equal(html.split('다른 사람에게도 보이나요?').length, 2);
  assert.match(html.split('data-post="3"')[1].split('data-post="2"')[0], /페이지 ‘동네 &lt;빵집&gt;’에 올라갔습니다[^]*페이지 열기[^]*다른 사람에게도/);
  // 그 뒤에 페이지를 바꿨으면 이름을 단정하지 않는다.
  assert.doesNotMatch(screen(fbView({ connected_at: now - 10 }, { posts: [sent(3, 'facebook')] })).page(), /동네 &lt;빵집&gt;’에 올라갔습니다/);
  assert.doesNotMatch(screen(fbView({}, { posts: [sent(1, 'threads')] })).page(), /다른 사람에게도/);
  await s.press('fb-seen');
  assert.doesNotMatch(s.page(), /다른 사람에게도/);
});

test('페이스북 · 안 보인다고 하면 앱을 공개하는 길을 한 단계씩 보여 주고, 메타에 넣을 주소와 앱 그림을 준다', async () => {
  const s = screen(fbView(), { hash: '#content-accounts', memo: { app: APP } });
  await s.press('fb-hidden');
  let html = s.page();
  assert.equal(heading(html), '메타에 안내 주소 넣기');
  assert.match(html, /aria-label="3단계 중 1단계"/);
  assert.match(html, new RegExp(`href="https://developers\\.facebook\\.com/apps/${APP}/settings/basic/"`));
  assert.match(html, /개인정보처리방침 URL[^]*<code>https:\/\/room\.example\/privacy<\/code>[^]*데이터 삭제 안내 URL[^]*<code>https:\/\/room\.example\/privacy#erase<\/code>/);
  assert.match(html, /꼭 필요한 것은[^<]*하나/);
  assert.match(html, /시크릿 코드[^<]*‘보기’는 누르지 마세요/);
  assert.match(html, /Save changes[^]*변경 저장됨/);
  assert.match(html, /data-ct="fb-icon"[^>]*>앱 그림 내려받기/);
  assert.equal(filled(html), 1);
  await s.press('walk-copy', { copy: 'mine0' });
  await s.press('walk-copy', { copy: 'mine1' });
  assert.deepEqual(s.copied, ['https://room.example/privacy', 'https://room.example/privacy#erase']);
  await s.press('walk-copy', { copy: 'ask' });
  assert.doesNotMatch(s.copied[2], /room\.example|100200300/);
  await s.send({});
  html = s.page();
  assert.equal(heading(html), '메타 앱 게시하기');
  assert.match(html, new RegExp(`href="https://developers\\.facebook\\.com/apps/${APP}/go_live/"`));
  for (const x of ['모든 필수 앱 설정이 완료되었습니다', '게시', '앱이 게시되었습니다', '완료', '모드: 라이브됨', '게시 취소']) assert.ok(html.includes(x), x);
  await s.press('walk-back');
  assert.equal(heading(s.page()), '메타에 안내 주소 넣기');
  await s.send({});
  await s.send({});
  assert.equal(heading(s.page()), '다른 사람에게도 보이는지 보기');
  assert.match(s.page(), /href="https:\/\/www\.facebook\.com\/100200300"/);
  assert.deepEqual(s.memory().at ?? {}, {}, '연결하던 단계로 남기지 않는다');
  await s.send({});
  assert.match(cardOf(s), /페이지 열기/);
  assert.doesNotMatch(cardOf(s), /다른 사람에게도/);
  assert.ok(s.calls.every((x) => x.action !== 'account' || x.op === 'app'), '메타에는 아무것도 보내지 않는다');
});

test('페이스북 · 앱 번호를 모르면 주소부터 받고, 로그인해야 열리는 협업실이면 메타가 주소를 못 읽을 수 있다고 알린다', async () => {
  const s = screen(fbView(), { hash: '#content-accounts', replies: { app: { ok: true, app: null } } });
  await s.press('fb-hidden');
  assert.equal(heading(s.page()), '앱 주소 붙여 넣기');
  await s.send({ app: APP });
  assert.equal(heading(s.page()), '메타에 안내 주소 넣기');
  assert.doesNotMatch(s.page(), /로그인한 사람만/);
  s.ctx.setPhotos(false);
  assert.match(s.page(), /로그인한 사람만 열 수 있어[^<]*메타가 이 주소를 읽지 못할 수 있습니다/);
});

test('초안 · 승인 대기와 따로 묶고, 승인 단추 대신 [올리기 준비]만 있다', async () => {
  const draft = post({ id: 6, draft: true, title: '콘텐츠 · 초안 글' }), s = screen(view({ posts: [draft, post()], contents: [] })), html = s.page();
  const at = (x) => { const i = html.indexOf(x); assert.ok(i >= 0, x); return i; };
  assert.ok(at('승인 기다리는 글') < at('data-post="5"') && at('data-post="5"') < at('>초안 ') && at('>초안 ') < at('data-post="6"'));
  const own = html.slice(at('data-post="6"'));
  assert.match(own, /data-ct="ready"[^>]*>올리기 준비/);
  assert.doesNotMatch(own, /data-ct="approve"|올릴 시각/);
  assert.match(own, /승인하기 전에는 올라가지 않습니다/);
  const one = screen(view({ posts: [post({ draft: true })] }));
  await one.press('ready');
  assert.deepEqual(one.calls.filter((c) => c.action === 'ready'), [{ action: 'ready', id: 5 }]);
  assert.match(one.toasts.join(), /승인 기다리는 글로 옮겼습니다/);
});
test('콘텐츠 자세히 맡기기 · 초안만과 카드뉴스를 고를 수 있고, 고르지 않으면 보내는 것이 전과 같다', async () => {
  const s = screen(view()), html = s.page();
  assert.match(html, /name="goal" value="post" checked[^]*name="goal" value="draft" (?!checked)[^]*name="shape" value="one" checked/);
  assert.match(html, /class="ct-if-cards" hidden>사진 1장에 소식 1건/);
  const start = async (fields) => {
    s.ctx.FormData = class { get(k) { return fields[k] ?? null; } getAll() { return ['threads']; } };
    await s.contentSubmit({ dataset: { ctForm: 'start' } });
    return s.calls.filter((c) => c.action === 'start').at(-1);
  };
  const same = { action: 'start', request_id: 'req-1', topic: '소금빵', channels: ['threads'] };
  assert.deepEqual(await start({ topic: '소금빵', goal: 'post', shape: 'one', cards: '5' }), same);
  assert.deepEqual(await start({ topic: '소금빵', goal: 'draft', shape: 'cards', cards: '7' }), { ...same, draft: true, cards: 7 });
  assert.match(s.toasts.at(-1), /‘초안’에 남습니다/);
});
test('카드뉴스 · 만드는 중에는 장수와 초안인지 보이고, 글의 수준에는 소식이 건마다 한 줄이다', () => {
  assert.match(screen(view({ contents: [making({ cards: 5, draft: true })] })).page(), /카드뉴스 5장 · 초안만/);
  const list = [{ date: '2026-12-25', url: 'https://example.com/1', what: '첫째 <소식>' }, { date: '2026-12-26', url: 'https://example.com/2', what: '둘째 소식' }];
  const html = screen(view({ posts: [post({ level: { news: { ...list[0], list }, rows: [], why: '사진 줄이 모자랐습니다.' } })] })).page();
  assert.match(html, /1\. 12월 25일 소식<\/b> 첫째 &lt;소식&gt;[^]*2\. 12월 26일 소식<\/b> 둘째 소식/);
  assert.match(html, /사진 줄이 모자랐습니다/);
});

// ── 인스타그램 로그인 단추 ─────────────────────────────────────
const CONFIG = '998877665544332';

test('인스타그램 로그인 · 처음 연결은 돌아올 주소와 번호 두 개를 넣고 로그인 단추로 끝난다', async () => {
  const s = walk('instagram', { at: 'ig-config', replies: { start: { url: 'https://www.facebook.com/dialog' } } });
  await s.press('walk-open', { channel: 'instagram' });
  await s.send({});
  assert.equal(heading(s.page()), '돌아올 주소 넣기');
  assert.match(s.page(), /<code>https:\/\/room\.example\/api\/social\/instagram\/callback<\/code>/);
  assert.match(s.page(), /business-login\/settings\//);
  await s.send({});
  assert.equal(heading(s.page()), '구성 ID와 시크릿 넣기');
  assert.match(s.page(), /name="config"[\s\S]*name="secret"[^>]*type="password"/);
  s.calls.length = 0;
  await s.send({ config: CONFIG, secret: SECRET });
  assert.deepEqual(s.calls, [{ action: 'account', op: 'client', channel: 'instagram', client_id: APP, client_secret: SECRET, config_id: CONFIG }]);
  const page = s.page();
  assert.equal(heading(page), 'Instagram으로 로그인하기');
  assert.match(page, /9 \/ 9[\s\S]*<button class="primary">Instagram으로 로그인<\/button>/);
  assert.equal(filled(page), 1);
  await s.send({});
  assert.deepEqual(s.calls.slice(1), [{ action: 'account', op: 'start', channel: 'instagram' }]);
  assert.deepEqual(s.went, ['https://www.facebook.com/dialog']);
  assert.equal(s.memory().at.instagram, 'ig-login');
  for (const x of [SECRET, CONFIG]) assert.ok(!JSON.stringify(s.ctx.localStorage.data).includes(x));
});

test('인스타그램 로그인 · 같은 앱의 시크릿이 이음에 있으면 구성 번호만 묻고, 다른 앱이면 묻는다', async () => {
  const start = async (apps, more = {}) => {
    const s = walk('instagram', { at: 'ig-keys', replies: { app: { ok: true, app: apps[0] ?? null, apps }, ...more } });
    await s.press('walk-open', { channel: 'instagram' });
    return s;
  };
  const s = await start([APP]);
  assert.equal(heading(s.page()), '구성 ID 넣기');
  assert.match(s.page(), /앱 시크릿 코드는 이미 이음에 있어 다시 묻지 않습니다/);
  assert.doesNotMatch(s.page(), /name="secret"/);
  assert.equal(filled(s.page()), 1);
  await s.send({ config: CONFIG });
  assert.deepEqual(s.calls.at(-1), { action: 'account', op: 'client', channel: 'instagram', client_id: APP, config_id: CONFIG }, '시크릿 자리를 비워 보내면 이음이 가진 것을 쓴다');
  assert.equal(heading(s.page()), 'Instagram으로 로그인하기');
  for (const apps of [['555555555555'], []]) assert.match((await start(apps)).page(), /name="secret"/);
  // 저장된 시크릿이 바뀌었으면 그 자리에서 새로 받는다.
  const old = await start([APP], { client: () => { throw Error('이음에 있던 앱 시크릿 코드가 맞지 않습니다.'); } });
  await assert.rejects(old.send({ config: CONFIG }), /맞지 않습니다/);
  assert.match(old.page(), /name="config"[\s\S]*name="secret"/);
  // 인스타그램에 넣어 둔 시크릿은 페이스북에서도 다시 묻지 않는다.
  const f = screen(view({ accounts: [account('instagram', { login: true }), account('facebook', { connected: false, account: null, client: false })] }), { hash: '#content-accounts', memo: { app: APP, at: { facebook: 'fb-secret' } }, replies: { app: { ok: true, app: APP, apps: [APP] } } });
  await f.press('walk-open', { channel: 'facebook' });
  assert.doesNotMatch(f.page(), /name="secret"/);
  assert.match(f.page(), /<button class="primary">저장된 것으로 계속/);
  await f.send({});
  assert.deepEqual(f.calls.at(-1), { action: 'account', op: 'client', channel: 'facebook', client_id: APP });
  assert.equal(heading(f.page()), '내 페이지만 고르기');
});

test('인스타그램 로그인 · 끊기면 카드의 단추 하나로 바로 로그인하고, 준비가 없으면 필요한 단계부터 한다', async () => {
  const broken = { problem: '연결이 끊겼습니다.', pick: true };
  const make = (extra) => screen(view({ accounts: [account('instagram', { ...broken, ...extra })] }), { hash: '#content-accounts', memo: { app: APP }, replies: { start: { url: 'https://www.facebook.com/dialog' }, check: { ok: true, why: 'link', left: null } } });
  const s = make({ login: true });
  assert.match(s.page(), /‘Instagram으로 계속하기’를 누르세요[\s\S]*class="primary" data-ct="walk-login" data-channel="instagram"[^>]*>다시 로그인/);
  assert.equal(filled(s.page()), 1);
  await s.press('walk-login', { channel: 'instagram' });
  assert.deepEqual(s.calls, [{ action: 'account', channel: 'instagram', op: 'start' }]);
  assert.deepEqual(s.went, ['https://www.facebook.com/dialog']);
  // 점검에서 끊긴 것을 알았을 때도 같다.
  const c = make({ login: true });
  await c.press('walk-check', { channel: 'instagram' });
  assert.match(c.page(), /연결이 끊겼습니다[\s\S]*class="primary" data-ct="walk-login"[^>]*>Instagram으로 다시 로그인/);
  // 토큰으로 연결했던 계정: 권한과 구성은 있으니 돌아올 주소부터 한다.
  const t = make({ client: false });
  await t.press('walk-open', { channel: 'instagram' });
  assert.equal(heading(t.page()), '돌아올 주소 넣기');
  // 해제한 뒤에도 저장한 앱이 있으면 로그인 단계로 바로 간다.
  const off = walk('instagram', { extra: { client: true, login: true } });
  await off.press('walk-open', { channel: 'instagram' });
  assert.equal(heading(off.page()), 'Instagram으로 로그인하기');
});

test('인스타그램 로그인 · 토큰으로 잘 쓰던 계정에는 다시 연결하라고 하지 않는다', async () => {
  for (const extra of [{ client: false, login: false, pick: true }, { client: false, login: false, expires_at: now + 9 }]) {
    const s = screen(view({ accounts: [account('instagram', extra), account('threads'), account('facebook')] }), { hash: '#content-accounts', memo: { app: APP } });
    await s.contentEnter();
    assert.match(s.page(), /모두 연결됐습니다/);
    assert.doesNotMatch(s.page(), /다시 연결|다시 로그인|구성 ID/);
    assert.deepEqual(s.calls.map((x) => x.op ?? x.action), ['overview']);
  }
});

test('인스타그램 로그인 · 안 되면 토큰으로 연결하는 길이 남아 있고, 하던 토큰 단계도 이어진다', async () => {
  const s = walk('instagram', { at: 'ig-login', extra: { client: true, login: true }, replies: { paste: { ok: true, channels: fresh('instagram', { choose: true, client: true, login: true }) }, pages: { pages: [{ id: '1', name: 'my_shop' }] }, page: { ok: true, channels: [account('instagram')] }, check: { ok: true, why: null } } });
  await s.press('walk-open', { channel: 'instagram' });
  assert.match(s.page(), /로그인이 안 되면<\/summary>[\s\S]*data-step="ig-token"[^>]*>토큰으로 연결하기/);
  await s.press('walk-to', { step: 'ig-token' });
  assert.equal(heading(s.page()), '토큰 만들기');
  assert.match(s.page(), /1 \/ 2/);
  await s.press('walk-back');
  assert.equal(heading(s.page()), 'Instagram으로 로그인하기');
  await s.press('walk-to', { step: 'ig-token' });
  await s.send({});
  await s.send({ token: TOKEN });
  await s.press('walk-yes', { page: '1' });
  assert.match(s.page(), /연결 끝![\s\S]*‘토큰 생성됨’ 상자는 이제/);
  // 업데이트 전에 토큰 단계까지 간 사람
  const mid = walk('instagram', { at: 'ig-token' });
  assert.match(mid.page(), /하는 중 1\/2/);
  await mid.press('walk-open', { channel: 'instagram' });
  assert.equal(heading(mid.page()), '토큰 만들기');
  // 로그인에서 실패하고 돌아오면 로그인 단추 앞에 까닭이 보인다. 메타의 토큰 상자 이야기는 하지 않는다.
  for (const [social, said] of [['failed', /돌아올 주소와 시크릿 코드·구성 ID/], ['nopage', /공유한 인스타그램 계정이 없습니다/], ['cancelled', /로그인을 멈췄습니다/], ['late', /로그인 시간이 지났습니다/]]) {
    const b = walk('instagram', { extra: { client: true, login: true } });
    b.ctx.location.search = '?social=' + social + '&channel=instagram';
    await b.contentEnter();
    assert.equal(heading(b.page()), 'Instagram으로 로그인하기');
    assert.match(b.page(), said);
  }
  const done = walk('instagram', { extra: { connected: true, account: 'my_shop', client: true, login: true }, replies: { check: { ok: true, why: null } } });
  done.ctx.location.search = '?social=connected&channel=instagram';
  await done.contentEnter();
  assert.match(done.page(), /@my_shop 연결 끝!/);
  assert.doesNotMatch(done.page(), /토큰 생성됨/);
});

// ── X ───────────────────────────────────────────────────────────
const XID = 'bWFrZS1pdC11cC1mb3ItdGVzdA', XSECRET = 'made-up-secret_for-tests-only-0123456789ABCDEF';
test('X 연결 · 앱 만들기 → 주소 → 번호 두 개 → 로그인으로 가고, 받은 값을 그대로 한 번만 보낸다', async () => {
  const s = walk('x', { at: 'x-app', app: '', extra: { connected: false, client: false }, replies: { app: { ok: true, channels: fresh('x', { client: true, connected: false }) }, start: { url: 'https://x.com/i/oauth2/authorize?x=1' } } });
  await s.press('walk-open', { channel: 'x' });
  assert.equal(heading(s.page()), 'X 개발자 앱 만들기');
  assert.match(s.page(), /요금을 받습니다/, '돈이 드는 것을 첫 단계에서 말한다');
  await s.send({});
  assert.match(s.page(), /<code>https:\/\/room\.example\/api\/social\/x\/callback<\/code>/);
  await s.send({});
  assert.equal(heading(s.page()), '번호 두 개 넣기');
  assert.match(s.page(), /name="x-secret"[^>]*|type="password"/);
  await assert.rejects(s.send({ 'x-id': 'short', 'x-secret': XSECRET }), /Client ID가 아닙니다/);
  assert.equal(s.calls.filter((c) => c.client_id).length, 0, '모양이 틀리면 보내지 않는다');
  await s.send({ 'x-id': ' ' + XID + ' ', 'x-secret': XSECRET });
  const sent = s.calls.filter((c) => c.client_id);
  assert.equal(sent.length, 1);
  assert.deepEqual([sent[0].client_id, sent[0].client_secret, sent[0].channel], [XID, XSECRET, 'x']);
  assert.ok(!JSON.stringify(s.ctx.localStorage.data).includes(XSECRET));
  assert.equal(heading(s.page()), 'X로 로그인하기');
  await s.send({});
  assert.deepEqual(s.went, ['https://x.com/i/oauth2/authorize?x=1']);
});
test('X 글 · 한글은 두 자, 주소는 23자로 세고, 넘치면 한글로 몇 자를 줄일지 말한다', () => {
  const s = screen(view());
  assert.equal(s.contentLength('x', '가나다 abc'), 10);
  assert.equal(s.contentLength('x', 'https://example.com/' + 'a'.repeat(80)), 23);
  assert.equal(s.contentLength('x', '🍞👨‍👩‍👧'), 4);
  const bad = screen(view({ posts: [post({ channels: ['x'], texts: { all: '가'.repeat(150) }, checks: { x: { problems: ['길어요'] } } })] })).page();
  assert.match(bad, /X/);
});
test('새 판의 글은 마지막 확인 없이 지금 하는 일만 보이고, 검수에서 고친 곳을 알려 준다', () => {
  const steps = [{ role: 'pickle', state: 'done', label: '배정' }, { role: 'duet', state: 'done', label: '기획' }, { role: 'muse', state: 'now', label: '글' }, { role: 'pickle', state: 'next', label: '확인' }];
  const html = screen(view({ contents: [{ id: 2, title: '콘텐츠 · 식빵', job_id: 9, channels: ['threads'], mode: 'auto', publish_at: null, stopped: false, light: true, draws: true, stage: 'write', steps }] })).page();
  const line = html.split('<ol class="thread"')[1].split('</ol>')[0];
  assert.doesNotMatch(line, /피클|마지막 확인/);
  assert.match(line, /듀엣[^]*뮤즈[^]*그림[^]*나/);
  const late = screen(view({ contents: [{ id: 2, title: '콘텐츠 · 식빵', job_id: 9, channels: ['threads'], mode: 'auto', publish_at: null, stopped: false, light: true, draws: true, stage: 'photo', photos: [{ id: 1, cut: 1, role: 'dots', status: 'requested', ask: false }], steps: steps.map((s) => ({ ...s, state: s.label === '확인' ? 'now' : 'done' })) }] })).page();
  assert.match(late, /닷츠가 그리는 중/);
  assert.doesNotMatch(late.split('<ol class="thread"')[1].split('</ol>')[0], /피클/);
});

test('콘텐츠 화면 · 검수가 지적한 것은 단추 하나로 고쳐 달라고 하고, 자주 쓰는 말은 눌러서 적는다', async () => {
  const level = { rows: [{ name: '구체적인 사실', ok: true }, { name: '비교나 판단', ok: false }], why: '소식이 3일보다 오래됐습니다' };
  const s = screen(view({ posts: [post({ level })] }));
  assert.match(s.page(), /data-ct="revise-level"[^>]*>지적한 것 고쳐 달라기</);
  await s.press('revise-level');
  const sent = s.calls.find((c) => c.action === 'revise');
  assert.deepEqual([sent.id, sent.version], [5, 3]);
  assert.match(sent.feedback, /소식이 3일보다 오래됐습니다[\s\S]*‘비교나 판단’이 모자랍니다/);
  assert.doesNotMatch(sent.feedback, /구체적인 사실/);
  // 지적이 없으면 단추도 없다. 직접 쓴 글도 마찬가지다
  for (const p of [post(), post({ level: { rows: [{ name: '구체적인 사실', ok: true }] } }), post({ level, job_id: null })]) assert.doesNotMatch(screen(view({ posts: [p] })).page(), /revise-level/);
  const w = screen(view({ posts: [post()] }));
  w.page();
  await w.press('word', { say: '더 짧게' });
  await w.press('word', { say: '쉬운 말로' });
  await w.press('word', { say: '더 짧게' });
  assert.match(w.page(), /data-ct-field="feedback"[^>]*>더 짧게, 쉬운 말로<\/textarea>/);
  assert.match(w.page(), /<div class="ct-revise"\s*>/);
});

test('콘텐츠 화면 · 긴 까닭은 앞부분만 보이고 나머지는 접으며, 올린 글이 있으면 자세히 맡기기도 접는다', () => {
  const long = '저절로 올리지 않았습니다. 검수에서 고칠 것이 남았습니다: ' + '첫 문장이 길고 숫자의 출처가 없습니다. '.repeat(8);
  const html = screen(view({ posts: [post({ note: long })] })).page();
  assert.match(html, /<p>저절로 올리지 않았습니다\. 검수에서[^<]{20,120}…<\/p><details class="ct-rest" data-fold="note-5"><summary>모두 보기<\/summary>/);
  assert.match(screen(view({ posts: [post({ note: '짧은 까닭입니다.' })] })).page(), /<p class="ct-warn">짧은 까닭입니다\.<\/p>/);
  assert.match(html, /<details class="fold pane ct-ask-fold" data-fold="ask" ><summary>콘텐츠 자세히 맡기기<\/summary>[\s\S]*data-ct-form="start"/);
  assert.doesNotMatch(screen(view()).page(), /ct-ask-fold/, '아직 아무 글도 없으면 펼쳐 둔다');
});

test('지금 할 일 · 그림을 그릴 비서가 없으면 몇 건이 막혔는지와 푸는 길을 알린다', () => {
  const hint = (content_waiting) => screen(view(), { state: { content_waiting } }).contentHint();
  const html = hint({ review: 3, problem: 0, draw: 2 });
  assert.match(html, /승인할 글 3건/);
  assert.match(html, /2건은 그림을 그릴 비서가 없어 사진이 비어 있습니다/);
  assert.match(html, /href="#operations">비서 연결 보기</);
  assert.doesNotMatch(hint({ review: 3, problem: 0 }), /그릴 비서|#operations/);
});
