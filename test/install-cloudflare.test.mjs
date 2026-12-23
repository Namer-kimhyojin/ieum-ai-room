// 협업실 설치 파일: 빈 계정에서 끝까지, 중간에 멈췄다 이어서, 이미 있는 협업실은 업데이트만. wrangler·네트워크·브라우저는 대역을 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanOrigin, install, shortNames } from '../scripts/install-cloudflare.mjs';

const origin = 'https://ieum.hong.workers.dev';
const template = readFileSync('wrangler.toml', 'utf8');
const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const uuid = (c) => [8, 4, 4, 4, 12].map((n) => c.repeat(n)).join('-');
const me = [{ id: 'acc-1', name: '내 계정' }];

function pc({ login = true, accounts = me, dbs = [], worker = null, subdomain = true, state = null, answers = [], failAt = null, verify = false, api = true, passkey = true, old = true, bindings = [], prefer } = {}) {
  const log = [], opened = [], asked = [], said = [], files = {};
  let signed = login, live = worker, token = api, registered = subdomain, kept = state, pending = old;
  const sh = async (cmd, env = {}) => {
    const c = cmd.join(' ');
    log.push(c + (env.IEUM_ORIGIN ? ' @' + env.IEUM_ORIGIN : ''));
    if (c === '--version') return { code: failAt === c ? 1 : 0, out: '4.177.0', err: '' };
    if (c !== 'whoami --json') assert.equal(env.CLOUDFLARE_ACCOUNT_ID, 'acc-1', c);
    if (failAt && c.startsWith(failAt)) return { code: 1, out: '', err: verify ? 'You need to verify your email address' : 'boom' };
    if (c === 'whoami --json') return signed ? { code: 0, out: 'note\n' + JSON.stringify({ loggedIn: true, accounts }), err: '' } : { code: 1, out: '{"loggedIn":false}', err: '' };
    if (cmd[0] === 'deployments') return live ? { code: 0, out: '[{"versions":[{"version_id":"v"}]}]', err: '' } : { code: 1, out: '', err: 'This Worker does not exist on your account. [code: 10007]' };
    if (cmd[0] === 'versions') return bindings ? { code: 0, out: JSON.stringify({ resources: { bindings: [{ type: 'd1', name: 'DB' }, { type: 'secret_text', name: 'IEUM_SETUP_HASH' }, { type: 'plain_text', name: 'IEUM_AUTH' }, ...bindings] } }), err: '' } : { code: 1, out: '', err: 'boom' };
    if (c === 'd1 list --json') return { code: 0, out: JSON.stringify(dbs.map((name, i) => ({ name, uuid: uuid('abc'[i]) }))), err: '' };
    if (cmd[1] === 'create') { dbs.push(cmd[2]); return { code: 0, out: 'ok', err: '' }; }
    if (cmd[1] === 'migrations' && cmd[2] === 'list') return { code: 0, out: pending ? '0050_next.sql' : 'No migrations to apply', err: '' };
    if (cmd[1] === 'migrations') { pending = false; return { code: 0, out: 'done', err: '' }; }
    if (cmd[1] === 'time-travel') return { code: 0, out: '{"bookmark":"m"}', err: '' };
    if (c === 'build') return { code: 0, out: '', err: '' };
    if (cmd[0] === 'deploy') {
      if (!registered) return { code: 1, out: '', err: 'You need to register a workers.dev subdomain before publishing to workers.dev' };
      live = version;
      return { code: 0, out: 'Uploaded ieum\nDeployed ieum triggers\n  ' + origin + '\n', err: '' };
    }
    throw Error('unexpected ' + c);
  };
  const get = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/connect/version') return Response.json({ room: live });
    if (path === '/auth/status') return Response.json({ registered: passkey, signed_in: false });
    if (path === '/room') return new Response(null, { status: 302, headers: { location: '/login?next=%2Froom' } });
    return Response.json({ issuer: origin });
  };
  const ask = async (q) => { asked.push(q); const a = answers.shift(); return a === undefined ? '' : a; };
  const cloudflare = async (method, path, body) => {
    if (!token) return { ok: false };
    if (method === 'PUT') { registered = body.subdomain; log.push('address ' + body.subdomain); return { ok: true, result: body }; }
    if (path.includes('/subdomains/')) return { ok: false, code: /taken/.test(path) ? 10031 : 10032 };
    return registered ? { ok: true, result: { subdomain: registered === true ? 'hong' : registered } } : { ok: false, code: 10007 };
  };
  const go = () => install({ version, template, sh, get, api: cloudflare, prefer, names: () => ['taken1', 'haru', 'sol', 'taken2', 'dal', 'bom', 'bom33'],
    talk: async (cmd) => { log.push('talk ' + cmd.join(' ')); if (cmd[0] === 'login') signed = true; return 0; },
    ask,
    open: async (u) => { opened.push(u); if (u.includes('/onboarding')) registered = true; },
    write: (n, b) => { files[n] = b; }, readCode: () => 'ABCD-EFGH-JKLM-NPQR-STUV',
    load: () => kept, save: (o) => { kept = o; }, wait: async () => {}, say: (n, t) => said.push(t), now: () => '2026-12-23T00:00:00Z' });
  return { go, log, opened, asked, said, files, kept: () => kept, fix: () => { failAt = null; } };
}

test('빈 계정 · 가입부터 지문 등록 화면까지 한 번에 간다', async () => {
  const f = pc({ login: false, subdomain: false, answers: ['2', '', 'hong'] });
  assert.deepEqual(await f.go(), { mode: 'installed', origin, registered: true });
  assert.deepEqual(f.opened, ['https://dash.cloudflare.com/sign-up', origin + '/login?next=%2Froom#code=ABCD-EFGH-JKLM-NPQR-STUV']);
  assert.deepEqual(f.log.filter((x) => /create|apply|deploy(?!ments)|talk|address/.test(x)), ['talk login', 'address hong', 'd1 create ieum', 'd1 create ieum-files',
    'd1 migrations apply ieum --remote', 'd1 migrations apply ieum-files --remote', 'deploy @' + origin, 'talk setup-code']);
  assert.ok(f.files['wrangler.toml'].includes(uuid('a')) && f.files['wrangler.toml'].includes(uuid('b')) && !f.files['wrangler.toml'].includes('REPLACE_WITH'));
  assert.equal(f.kept().done, true);
  // 만들기 전에 무엇을 만드는지 보여 주고 기다린다
  assert.ok(f.asked.findIndex((q) => q.includes('1번으로')) > 0 && f.said.some((t) => t.includes('ieum-files') && t.includes('만들 것')));
  // 설정 코드는 화면 글에 나오지 않는다
  assert.doesNotMatch(f.said.join('\n') + f.asked.join('\n'), /ABCD-EFGH/);
});

test('중간에 멈추면 다시 열어 이어서 하고, 만든 것을 또 만들지 않는다', async () => {
  const f = pc({ failAt: 'd1 migrations apply ieum-files' });
  await assert.rejects(f.go(), /이어집니다/);
  f.fix();
  f.log.length = f.asked.length = 0;
  assert.equal((await f.go()).mode, 'installed');
  assert.ok(!f.log.some((x) => x.includes('create')), f.log.join('\n'));
  assert.deepEqual(f.asked, [], '이어서 할 때는 다시 묻지 않는다');
  // 협업실을 올린 뒤 멈춘 경우에도 새로 설치한 것으로 보고 이어 간다
  const g = pc({ worker: version, dbs: ['ieum', 'ieum-files'], state: { account: 'acc-1', version, origin, done: false } });
  assert.equal((await g.go()).mode, 'installed');
  assert.ok(!g.log.includes('deploy @first'));
});

test('이미 쓰는 협업실은 새로 만들지 않고, 동의할 때만 새 버전으로 바꾼다', async () => {
  const no = pc({ worker: '1.30.0', dbs: ['ieum', 'ieum-files'], answers: ['ieum.hong.workers.dev/room#operations', ''] });
  assert.deepEqual(await no.go(), { mode: 'kept', origin });
  assert.ok(!no.log.some((x) => /create|apply|deploy(?!ments)|setup-code/.test(x)), no.log.join('\n'));
  const yes = pc({ worker: '1.30.0', dbs: ['ieum', 'ieum-files'], answers: [origin, 'y'] });
  assert.equal((await yes.go()).mode, 'updated');
  assert.ok(yes.log.some((x) => x.startsWith('d1 time-travel')) && !yes.log.some((x) => /setup-code|create/.test(x)));
  assert.deepEqual(yes.opened, [origin + '/room']);
});

test('이미 새 버전이면 협업실만 열고, 로그인할 기기가 없다고 할 때만 새 설정 코드를 만든다', async () => {
  const state = { account: 'acc-1', version, origin, done: true };
  const open = pc({ worker: version, dbs: ['ieum', 'ieum-files'], state, old: false });
  assert.deepEqual(await open.go(), { mode: 'current', origin });
  assert.ok(!open.log.includes('talk setup-code'));
  assert.deepEqual(open.opened, [origin + '/room']);
  const lost = pc({ worker: version, dbs: ['ieum', 'ieum-files'], state, old: false, answers: ['1'] });
  assert.deepEqual(await lost.go(), { mode: 'device', origin });
  assert.ok(lost.log.includes('talk setup-code') && !lost.log.some((x) => /create|apply|deploy(?!ments)/.test(x)), lost.log.join('\n'));
  assert.deepEqual(lost.opened, [origin + '/login?next=%2Froom#code=ABCD-EFGH-JKLM-NPQR-STUV']);
  assert.doesNotMatch(lost.said.join('\n') + lost.asked.join('\n'), /ABCD-EFGH/);
});

test('지문 등록만 남기고 멈췄으면 다시 열 때 그 단계부터 이어 간다', async () => {
  const f = pc({ worker: version, dbs: ['ieum', 'ieum-files'], state: { account: 'acc-1', version, origin, done: true }, old: false, passkey: false });
  assert.deepEqual(await f.go(), { mode: 'installed', origin, registered: false });
  assert.deepEqual(f.asked, []);
  assert.deepEqual(f.opened, [origin + '/login?next=%2Froom#code=ABCD-EFGH-JKLM-NPQR-STUV']);
  assert.ok(!f.log.some((x) => /create|apply|deploy(?!ments)/.test(x)));
});

test('새 버전으로 바꾼 뒤에도 로그인할 기기가 없으면 1로 새 지문을 등록한다', async () => {
  const f = pc({ worker: '1.30.0', dbs: ['ieum', 'ieum-files'], answers: [origin, 'y', '1'] });
  assert.deepEqual(await f.go(), { mode: 'device', origin });
  assert.ok(f.log.some((x) => x.startsWith('deploy --name ieum @')) && f.said.some((t) => /바꿨습니다/.test(t)));
  assert.deepEqual(f.opened, [origin + '/login?next=%2Froom#code=ABCD-EFGH-JKLM-NPQR-STUV']);
});

test('Cloudflare 설정을 직접 바꿔 쓰는 협업실은 이 파일로 덮어쓰지 않는다', async () => {
  // 예: 파일을 R2에 두거나 [vars]를 직접 넣은 경우. 기본 설정으로 올리면 그 값이 빠진다
  for (const extra of [{ type: 'r2_bucket', name: 'BUCKET' }, { type: 'plain_text', name: 'IEUM_COMPOSE_DISABLED' }]) {
    const f = pc({ worker: '1.30.0', dbs: ['ieum', 'ieum-files'], answers: [origin, 'y'], bindings: [extra] });
    await assert.rejects(f.go(), new RegExp(extra.name + '.*AI에게', 's'));
    assert.ok(!f.log.some((x) => /apply|deploy(?!ments)/.test(x)), f.log.join('\n'));
  }
  // 파일을 R2에 두어 ieum-files 저장소가 없는 협업실도 같은 이유로 알린다(계정 탓으로 말하지 않는다)
  const r2 = pc({ worker: '1.30.0', dbs: ['ieum'], answers: [origin, 'y'], bindings: [{ type: 'r2_bucket', name: 'BUCKET' }] });
  await assert.rejects(r2.go(), /BUCKET.*AI에게/s);
  // 연결을 읽지 못하면 빠지는 것이 있는지 알 수 없으므로 올리지 않는다
  const blind = pc({ worker: '1.30.0', dbs: ['ieum', 'ieum-files'], answers: [origin, 'y'], bindings: null });
  await assert.rejects(blind.go(), /연결 목록/);
  assert.ok(![...r2.log, ...blind.log].some((x) => /apply|deploy(?!ments)/.test(x)));
  // 내 도메인을 붙인 협업실에도 설정 파일 이야기 대신 맡길 말을 알려 준다
  const own = pc({ worker: '1.30.0', dbs: ['ieum', 'ieum-files'], answers: ['https://room.example.com', 'y'] });
  await assert.rejects(own.go(), (e) => /AI에게/.test(e.message) && !/--config/.test(e.message));
  // 이미 새 버전이면 직접 바꾼 설정이 있어도 협업실을 열어 준다
  const now = pc({ worker: version, dbs: ['ieum', 'ieum-files'], answers: [origin], old: false, bindings: [{ type: 'r2_bucket', name: 'BUCKET' }] });
  assert.equal((await now.go()).mode, 'current');
  const nowOwn = pc({ worker: version, dbs: ['ieum', 'ieum-files'], answers: ['https://room.example.com'], old: false });
  assert.equal((await nowOwn.go()).mode, 'current', '내 도메인이어도 같다');
  const nowR2 = pc({ worker: version, dbs: ['ieum'], answers: [origin], old: false, bindings: [{ type: 'r2_bucket', name: 'BUCKET' }] });
  assert.equal((await nowR2.go()).mode, 'current', '파일 저장소가 R2뿐이어도 같다');
});

test('계정이 여러 개면 묻고, 메일 확인이 남았으면 그렇게 알린다', async () => {
  const f = pc({ accounts: [{ id: 'acc-9', name: '회사' }, ...me], answers: ['7', '2'] });
  assert.equal((await f.go()).mode, 'installed');
  assert.equal(f.asked.filter((q) => q.includes('번호')).length, 2);
  // AI가 대신 실행할 때(--yes)는 끝없이 묻지 않고 멈춘다. 계정을 미리 알려 주면 그 계정으로 간다
  await assert.rejects(pc({ accounts: [{ id: 'acc-9', name: '회사' }, ...me], answers: [null] }).go(), /CLOUDFLARE_ACCOUNT_ID/);
  const told = pc({ accounts: [{ id: 'acc-9', name: '회사' }, ...me], prefer: 'acc-1' });
  assert.equal((await told.go()).mode, 'installed');
  await assert.rejects(pc({ failAt: 'd1 create', verify: true }).go(), /확인 메일/);
  await assert.rejects(pc({ accounts: [] }).go(), /계정이 없습니다/);
  await assert.rejects(pc({ failAt: '--version' }).go(), /인터넷 연결/);
});

test('주소 · 처음이면 한 단어 이름 셋을 뽑아 주고 Enter면 첫 번째, 이미 쓰는 이름은 다시 묻는다', async () => {
  const f = pc({ subdomain: false, answers: ['taken9', '2'] });
  await f.go().catch(() => {});
  assert.deepEqual(f.said.filter((t) => t.includes('workers.dev')).slice(0, 3).map((t) => t.trim()),
    ['1. https://ieum.haru.workers.dev', '2. https://ieum.sol.workers.dev', '3. https://ieum.dal.workers.dev']);
  assert.ok(f.said.some((t) => t.includes('taken9') && t.includes('쓸 수 없는')) && f.log.includes('address sol'));
  const first = pc({ subdomain: false });
  await first.go().catch(() => {});
  assert.ok(first.log.includes('address haru'));
  // 이미 이름이 있는 계정은 바꾸지 않는다
  const kept = pc();
  assert.equal((await kept.go()).origin, origin);
  assert.ok(!kept.log.some((x) => x.startsWith('address')) && !kept.log.includes('deploy @first'));
  // 한 단어를 먼저 모두 써 보고, 다 쓰는 이름일 때만 숫자가 붙는다
  const all = shortNames(), plain = all.filter((x) => /^[a-z]{3,10}$/.test(x));
  assert.ok(plain.length >= 50 && new Set(all).size === all.length);
  assert.deepEqual(all.slice(0, plain.length), plain);
  for (const x of all.slice(plain.length)) assert.match(x, /^[a-z]{3,10}\d{2}$/);
  assert.notDeepEqual(shortNames().slice(0, 10), all.slice(0, 10), '사람마다 순서가 다르다');
});

test('이름을 물어볼 수 없으면 Cloudflare 화면에서 정하게 하고, 지문 등록이 늦어도 설치는 끝난다', async () => {
  const f = pc({ api: false, subdomain: false, passkey: false });
  assert.deepEqual(await f.go(), { mode: 'installed', origin, registered: false });
  assert.ok(f.opened.includes('https://dash.cloudflare.com/acc-1/workers/onboarding') && f.log.filter((x) => x === 'deploy @first').length === 2);
});

test('주소는 어떻게 붙여 넣어도 알아본다', () => {
  for (const x of [origin, origin + '/', 'ieum.hong.workers.dev', ' ' + origin + '/room#operations ', 'HTTP://ieum.hong.workers.dev/login?next=1'])
    assert.equal(cleanOrigin(x), origin, x);
  for (const x of ['', '이음', 'localhost', 'https://a@ieum.hong.workers.dev']) assert.equal(cleanOrigin(x), null, x);
});
