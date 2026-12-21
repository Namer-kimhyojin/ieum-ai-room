// 새 버전 알림: 공개된 version.json을 뒤에서 확인해 소유자 화면에만 알려 준다. 비서에게는 보내지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const { version } = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const url = 'https://namer-kimhyojin.github.io/ieum-ai-room/version.json';

function load(reply, now = { at: 1e9 }) {
  const calls = [];
  const ctx = { URL, Response, AbortSignal,
    fetch: async (u, init) => { calls.push({ url: String(u), init }); return reply(); } };
  vm.runInNewContext(fs.readFileSync('worker/release.js', 'utf8') +
    '\n;Object.assign(globalThis,{releaseNotice,releaseNewer});', ctx);
  const jobs = [];
  const ask = async () => {
    const env = { defer: (p) => jobs.push(p) };
    const first = ctx.releaseNotice(env, version, now.at);
    await Promise.all(jobs);
    return { first, then: ctx.releaseNotice(env, version, now.at) };
  };
  return { ctx, calls, ask, now };
}
const ok = (body) => () => new Response(typeof body === 'string' ? body : JSON.stringify(body));

test('새 버전 · 화면을 기다리게 하지 않고 뒤에서 확인한 뒤 알려 준다', async () => {
  const f = load(ok({ version: '99.1.0', tag: 'v99.1.0', changes: ['첫째', '둘째'] }));
  const { first, then } = await f.ask();
  assert.equal(first, null);
  assert.deepEqual(JSON.parse(JSON.stringify(then)), { current: version, latest: '99.1.0', changes: ['첫째', '둘째'] });
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0].url, url);
  // 협업실 주소나 계정 정보를 보내지 않는다.
  assert.equal(f.calls[0].init.body, undefined);
  assert.equal(f.calls[0].init.credentials, undefined);
  assert.equal(f.calls[0].init.redirect, 'manual');
  await f.ask();
  assert.equal(f.calls.length, 1, '6시간 동안 다시 묻지 않는다');
  f.now.at += 6 * 3600e3 + 1;
  await f.ask();
  assert.equal(f.calls.length, 2);
});

test('새 버전 · 같은 버전, 낮은 버전, 이상한 응답, 연결 실패는 알리지 않는다', async () => {
  for (const reply of [ok({ version }), ok({ version: '0.1.0' }), ok({ version: '99.0.0<script>' }), ok('not json'),
    ok('x'.repeat(20000)), () => new Response('', { status: 302 }), () => { throw Error('offline'); }]) {
    const f = load(reply);
    assert.equal((await f.ask()).then, null);
    await f.ask();
    assert.equal(f.calls.length, 1, '실패해도 바로 다시 묻지 않는다');
  }
  const long = load(ok({ version: '99.0.0', changes: ['가'.repeat(500), 5, ...Array(9).fill('나')] }));
  const { then } = await long.ask();
  assert.ok(then.changes.length <= 5 && then.changes.every((x) => typeof x === 'string' && x.length <= 160));
  const none = load(ok({ version: '99.0.0' }));
  assert.equal(none.ctx.releaseNotice({}, version, 1), null, '뒤에서 처리할 수 없으면 조회하지 않는다');
  assert.equal(none.calls.length, 0);
});

test('새 버전 · 버전 비교는 숫자로 한다', () => {
  const { releaseNewer } = load(ok({})).ctx;
  for (const [a, b, want] of [['1.10.0', '1.9.9', true], ['1.9.9', '1.10.0', false], ['1.2.3', '1.2.3', false], ['2.0.0', '1.99.99', true]])
    assert.equal(releaseNewer(a, b), want, a + ' > ' + b);
});

test('새 버전 · 상태 조회에서 소유자에게만 붙고, 버전 주소는 로그인 없이 버전만 준다', async () => {
  const src = fs.readFileSync('worker/index.js', 'utf8');
  assert.match(src, /!agent \? \{[^}]*release: releaseNotice\(env, [^)]*\)/);
  const { default: worker } = await import('../dist/server/index.js');
  const body = await (await worker.fetch(new Request('https://room.example/connect/version'), {})).json();
  assert.equal(body.room, version);
});

test('새 버전 · ChatGPT Sites에서만 되는 기능은 Cloudflare 협업실의 알림에 넣지 않는다', async () => {
  const f = load(ok({ version: '99.1.0', changes: ['공통'], sites: ['ChatGPT에서만', 7] }));
  await f.ask();
  const at = (sites) => [...f.ctx.releaseNotice({}, version, f.now.at, sites).changes];
  assert.deepEqual(at(false), ['공통']);
  assert.deepEqual(at(true), ['공통', 'ChatGPT에서만']);
});

test('Cloudflare 화면에는 ChatGPT 전용 기능의 안내 글도 들어 있지 않다', { skip: fs.existsSync('ieum-install.json') }, async () => {
  const { default: worker } = await import('../dist/server/index.js');
  const app = await (await worker.fetch(new Request('https://room.example/app.js'), {})).text();
  const { chatgptSite } = JSON.parse(fs.readFileSync('shared/guide.json', 'utf8'));
  assert.match(app, /const GUIDE = /);
  for (const text of [chatgptSite.intro, chatgptSite.schedule.ask, chatgptSite.screen.do, chatgptSite.events.do])
    assert.ok(!app.includes(JSON.stringify(text).slice(1, -1)), text);
});
