// Cloudflare 업데이트 도구: 확인(check)은 아무것도 바꾸지 않고, 올리기(apply)는
// 빌드 → 되돌릴 지점 → 데이터 구조 → 배포 → 확인 순서로만 진행한다. wrangler와 네트워크는 대역을 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { update } from '../scripts/update-cloudflare.mjs';

const origin = 'https://ieum.example.workers.dev';
const template = readFileSync('wrangler.toml', 'utf8');
const id = (c) => [8, 4, 4, 4, 12].map((n) => c.repeat(n)).join('-');

function setup({ live = '1.20.0', dbs = ['ieum', 'ieum-files', 'other'], pending = { ieum: ['0048_next.sql'], 'ieum-files': [] },
  fail = null, login = '/login?next=%2Froom', legacy = false, stuck = false, workers = true, oldConfig = null, bindings = [] } = {}) {
  const log = [], files = {};
  let version = live;
  const sh = async (cmd, env = {}) => {
    log.push(cmd.join(' '));
    if (fail && cmd.join(' ').startsWith(fail)) return { code: 1, out: 'boom ' + id('d') };
    const [a, b, c, d] = cmd;
    if (a === 'build') return { code: 0, out: 'ok' };
    if (a === 'd1' && b === 'list') return { code: 0, out: JSON.stringify(dbs.map((name, i) => ({ name, uuid: id('abc'[i % 3]) }))) };
    if (a === 'deployments') return workers ? { code: 0, out: JSON.stringify([{ versions: [{ version_id: id('e'), percentage: 100 }] }]) } : { code: 1, out: 'not found' };
    // 지금 사이트에 걸린 연결. 이름과 종류만 쓴다
    if (a === 'versions') {
      assert.deepEqual([b, c, d], ['view', id('e'), '--name']);
      return bindings ? { code: 0, out: 'note\n' + JSON.stringify({ id: id('e'), resources: { bindings: [{ name: 'DB', type: 'd1' }, ...(dbs.includes('ieum-files') ? [{ name: 'FILES', type: 'd1' }] : []), { name: 'AI', type: 'ai' },
        { name: 'IEUM_AUTH', type: 'plain_text' }, { name: 'IEUM_SETUP_HASH', type: 'secret_text' }, { name: 'ASSETS', type: 'assets' }, ...bindings] } }) } : { code: 1, out: 'boom' };
    }
    if (a === 'd1' && c === 'list')
      return { code: 0, out: pending[d].length ? '┌──┐\n' + pending[d].map((n) => '│ ' + n + ' │').join('\n') : '✅ No migrations to apply!' };
    if (a === 'd1' && b === 'time-travel') return { code: 0, out: JSON.stringify({ bookmark: 'mark-' + d }) };
    if (a === 'd1' && c === 'apply') { pending[d] = []; return { code: 0, out: 'done' }; }
    if (a === 'deploy') {
      assert.equal(env.IEUM_ORIGIN, origin);
      if (!stuck) version = '1.36.0';
      return { code: 0, out: 'Deployed' };
    }
    throw Error('unexpected ' + cmd.join(' '));
  };
  const get = async (url) => {
    const path = new URL(url).pathname;
    if (path === '/connect/version') return Response.json({ version: '0.8.0', ...(legacy ? {} : { room: version }) });
    if (path === '/app.js') return new Response('const GUIDE = {"version":"' + version + '"};');
    if (path === '/room') return new Response(null, { status: 302, headers: { location: login } });
    if (path === '/.well-known/oauth-authorization-server') return Response.json({ issuer: origin });
    throw Error('unexpected ' + path);
  };
  const run = (step, extra = {}) => update({ step, origin, version: '1.36.0', template, sh, get, oldConfig,
    write: (name, body) => { files[name] = body; }, wait: async () => {}, now: () => '2026-12-21T00:00:00Z', ...extra });
  return { run, log, files };
}
const changes = (log) => log.filter((x) => /apply|deploy(?!ments)/.test(x));

test('확인 · 지금 버전, 새 버전, 적용할 데이터 구조를 알려 주고 아무것도 바꾸지 않는다', async () => {
  const f = setup();
  const r = await f.run('check');
  assert.deepEqual(r, { mode: 'update-available', from: '1.20.0', to: '1.36.0', worker: 'ieum', url: origin,
    migrations: { ieum: ['0048_next.sql'], 'ieum-files': [] }, custom: [] });
  assert.deepEqual(changes(f.log), []);
  assert.doesNotMatch(JSON.stringify(r), /aaaaaaaa/);
  assert.equal((await setup({ live: '1.36.0', pending: { ieum: [], 'ieum-files': [] } }).run('check')).mode, 'current');
  // 버전만 같고 데이터 구조가 빠졌으면 아직 끝난 것이 아니다.
  assert.equal((await setup({ live: '1.36.0' }).run('check')).mode, 'update-available');
  assert.equal((await setup({ legacy: true }).run('check')).from, '1.20.0');
});

test('올리기 · 빌드와 되돌릴 지점이 먼저, 그다음 데이터 구조와 배포, 마지막에 실제 버전 확인', async () => {
  const f = setup();
  const r = await f.run('apply', { approvedFrom: '1.20.0' });
  assert.equal(r.mode, 'updated');
  const at = (x) => f.log.findIndex((l) => l.startsWith(x));
  assert.ok(at('build') < at('d1 time-travel info ieum') && at('d1 time-travel') < at('d1 migrations apply ieum') && at('d1 migrations apply') < at('deploy --'), f.log.join('\n'));
  assert.ok(!f.log.some((l) => l.startsWith('d1 migrations apply ieum-files')), '적용할 것이 없으면 건너뛴다');
  assert.match(f.files['wrangler.toml'], new RegExp('binding = "DB"[\\s\\S]*?' + id('a') + '[\\s\\S]*?binding = "FILES"[\\s\\S]*?' + id('b')));
  assert.doesNotMatch(f.files['wrangler.toml'], /REPLACE_WITH/);
  const receipt = JSON.parse(f.files['ieum-update.json']);
  assert.deepEqual(receipt, { at: '2026-12-21T00:00:00Z', from: '1.20.0', to: '1.36.0', worker: 'ieum', previous_version_id: id('e'),
    bookmarks: { ieum: 'mark-ieum', 'ieum-files': 'mark-ieum-files' } });
});

test('올리기 · 동의한 버전이 아니거나 이미 더 새 버전이면 멈춘다', async () => {
  for (const [opt, extra, error] of [
    [{}, {}, /동의/], [{}, { approvedFrom: '1.19.0' }, /다시 확인/], [{ live: '9.0.0' }, { approvedFrom: '9.0.0' }, /더 새 버전/],
  ]) {
    const f = setup(opt);
    await assert.rejects(f.run('apply', extra), error);
    assert.deepEqual(changes(f.log), []);
  }
  const same = setup({ live: '1.36.0', pending: { ieum: [], 'ieum-files': [] } });
  assert.equal((await same.run('apply', { approvedFrom: '1.36.0' })).mode, 'current');
  assert.deepEqual(changes(same.log), []);
});

test('다른 계정·다른 설치를 건드리지 않는다', async () => {
  for (const [opt, extra, error] of [
    [{ dbs: ['ieum-files'] }, {}, /ieum.*찾지 못/],
    [{ dbs: ['ieum', 'ieum', 'ieum-files'] }, {}, /여러 개/],
    [{ workers: false }, {}, /Worker/],
    [{ login: 'https://team.cloudflareaccess.com/' }, {}, /--config/],
    [{}, { origin: 'https://room.example.com' }, /--config/],
    // Worker 이름을 바꿔 설치한 협업실: 맞는 계정에 로그인했으므로 계정을 의심하게 하지 않는다
    [{ workers: false }, { origin: 'https://ieum-home.example.workers.dev' }, /다른 Worker 이름[\s\S]*--config/],
    [{}, { origin: 'http://ieum.example.workers.dev' }, /https/],
    [{}, { origin: origin + '/room' }, /https/],
  ]) {
    const f = setup(opt);
    await assert.rejects(f.run('check', extra), error);
    assert.deepEqual(changes(f.log), []);
  }
});

test('예전 폴더에서 직접 바꾼 설정은 보여 주고, 합친 설정 파일을 받아야 올린다', async () => {
  const mine = template.replace('REPLACE_WITH_D1_DATABASE_ID', id('a')).replace('REPLACE_WITH_FILES_DATABASE_ID', id('b'));
  assert.deepEqual((await setup({ oldConfig: mine }).run('check')).custom, []);
  const f = setup({ oldConfig: mine + '\nroutes = [{ pattern = "room.example.com", custom_domain = true }]\n' });
  assert.deepEqual((await f.run('check')).custom, ['routes = [{ pattern = "room.example.com", custom_domain = true }]']);
  await assert.rejects(f.run('apply', { approvedFrom: '1.20.0' }), /--config/);
  assert.deepEqual(changes(f.log), []);
  const config = mine.replace('name = "ieum"', 'name = "my-room"');
  const g = setup({ oldConfig: mine + '\nroutes = []\n' });
  const r = await g.run('apply', { approvedFrom: '1.20.0', config });
  assert.equal(r.worker, 'my-room');
  assert.equal(g.files['wrangler.toml'], config);
  await assert.rejects(setup().run('check', { config: template }), /database_id/);
  await assert.rejects(setup().run('check', { config: mine.replace('name = "ieum"', 'name = "ieum & calc"') }), /Worker 이름/);
});

test('사이트에 직접 더한 연결(R2, 넣은 값)은 예전 폴더가 없어도 찾아내고, 빠진 채로 올리지 않는다', async () => {
  const bindings = [{ name: 'BUCKET', type: 'r2_bucket' }, { name: 'IEUM_COMPOSE_DISABLED', type: 'plain_text' }];
  const f = setup({ bindings });
  assert.deepEqual((await f.run('check')).custom, ['BUCKET', 'IEUM_COMPOSE_DISABLED']);
  await assert.rejects(f.run('apply', { approvedFrom: '1.20.0' }), /BUCKET, IEUM_COMPOSE_DISABLED[\s\S]*--config/);
  assert.deepEqual(changes(f.log), []);
  // 합친 설정 파일에 모두 있어야 올린다. 설명 줄에 적힌 이름은 세지 않는다
  const mine = template.replace('REPLACE_WITH_D1_DATABASE_ID', id('a')).replace('REPLACE_WITH_FILES_DATABASE_ID', id('b'));
  const half = mine + '\n[[r2_buckets]]\nbinding = "BUCKET"\nbucket_name = "ieum-files"\n# IEUM_COMPOSE_DISABLED = "yes"\n';
  const g = setup({ bindings });
  assert.deepEqual((await g.run('check', { config: half })).custom, ['IEUM_COMPOSE_DISABLED']);
  await assert.rejects(g.run('apply', { approvedFrom: '1.20.0', config: half }), /IEUM_COMPOSE_DISABLED/);
  assert.deepEqual(changes(g.log), []);
  const full = half.replace('IEUM_AUTH = "passkey"', 'IEUM_AUTH = "passkey"\nIEUM_COMPOSE_DISABLED = "yes"');
  assert.equal((await g.run('apply', { approvedFrom: '1.20.0', config: full })).mode, 'updated');
  // R2를 쓰고 파일 저장소(ieum-files)가 없는 협업실: 없는 저장소를 찾다 멈추지 않고, 직접 바꾼 설정을 알린다
  const r2 = (more) => setup({ bindings: [bindings[0]], dbs: ['ieum'], pending: { ieum: ['0048_next.sql'] }, ...more });
  const seen = await r2().run('check');
  assert.deepEqual([seen.mode, seen.custom, seen.migrations], ['update-available', ['BUCKET'], { ieum: ['0048_next.sql'] }]);
  const no = r2();
  await assert.rejects(no.run('apply', { approvedFrom: '1.20.0' }), /BUCKET[\s\S]*--config/);
  assert.deepEqual(changes(no.log), []);
  assert.equal((await r2({ live: '1.36.0', pending: { ieum: [] } }).run('check')).mode, 'current', '이미 새 버전이면 그렇게 알린다');
  // 안내대로 FILES 대신 BUCKET을 넣은 파일로 올릴 수 있다
  const only = mine.replace(/\[\[d1_databases\]\]\nbinding = "FILES"[\s\S]*?\n\n/, '[[r2_buckets]]\nbinding = "BUCKET"\nbucket_name = "ieum-files"\n\n');
  assert.doesNotMatch(only, /^binding = "FILES"/m);
  const done = r2();
  assert.deepEqual((await done.run('check', { config: only })).custom, []);
  assert.equal((await done.run('apply', { approvedFrom: '1.20.0', config: only })).mode, 'updated');
  assert.ok(!done.log.some((l) => l.startsWith('d1') && l.includes('ieum-files')), done.log.join('\n'));
  // 연결 목록을 읽지 못하면 올리지 않는다
  await assert.rejects(setup({ bindings: null }).run('check'), /연결 목록/);
});

test('로그인 방식이 지금과 다른 설정은 올리지 않는다', async () => {
  // Cloudflare Access 로그인 협업실에서 기본 설정(passkey)을 복사해 만든 파일. 올리면 소유자가 못 들어간다
  const bindings = [{ name: 'IEUM_AUTH', type: 'plain_text', text: 'access' }];
  const config = template.replace('REPLACE_WITH_D1_DATABASE_ID', id('a')).replace('REPLACE_WITH_FILES_DATABASE_ID', id('b'));
  const f = setup({ bindings });
  assert.deepEqual((await f.run('check', { config })).custom, ['IEUM_AUTH']);
  await assert.rejects(f.run('apply', { config, approvedFrom: '1.20.0' }), /IEUM_AUTH/);
  assert.deepEqual(changes(f.log), []);
  const same = config.replace('IEUM_AUTH = "passkey"', 'IEUM_AUTH = "access"');
  assert.deepEqual((await f.run('check', { config: same })).custom, []);
});

test('내 도메인 협업실 · 이미 새 버전이면 바꿀 것이 없다고 알린다', async () => {
  const own = 'https://room.example.com';
  assert.equal((await setup({ live: '1.36.0' }).run('check', { origin: own })).mode, 'current');
  await assert.rejects(setup({ live: '1.30.0' }).run('check', { origin: own }), /--config/);
  await assert.rejects(setup({ live: '1.36.0', login: 'https://team.cloudflareaccess.com/' }).run('check', { origin: own }), /--config/);
  // 이름을 바꾼 Worker의 설정 파일에 기본 이름이 남아 있으면 계정만 의심하지 않게 한다
  const config = template.replace('REPLACE_WITH_D1_DATABASE_ID', id('a')).replace('REPLACE_WITH_FILES_DATABASE_ID', id('b'));
  await assert.rejects(setup({ workers: false }).run('check', { config }), /name/);
});

test('안내 · 합친 설정 파일에서 로그인 방식과 Worker 이름을 지금 것으로 맞추게 한다', () => {
  const guide = readFileSync('skills/ieum-install/references/update.md', 'utf8');
  assert.match(guide, /IEUM_AUTH/);
  assert.match(guide, /`name`[^\n]*--name ieum/);
  for (const p of ['skills/ieum-install/references/cloudflare.md', 'docs/reference/cloudflare.md'])
    assert.doesNotMatch(readFileSync(p, 'utf8'), /`ieum-files`가 없던[^\n]*먼저/, p);
});

test('실행 · 배포 도구는 이 저장소에 들어 있지 않으므로 npx로 부른다', () => {
  const source = readFileSync('scripts/update-cloudflare.mjs', 'utf8');
  assert.match(source, /npx --yes wrangler/);
  assert.doesNotMatch(source, /node_modules\/wrangler/);
});

test('실패 · 빌드가 안 되면 데이터는 그대로, 배포가 안 되면 되돌릴 지점을 알려 준다', async () => {
  const build = setup({ fail: 'build' });
  await assert.rejects(build.run('apply', { approvedFrom: '1.20.0' }), /빌드[\s\S]*바뀌지 않았습니다/);
  assert.deepEqual(changes(build.log), []);
  const migrate = setup({ fail: 'd1 migrations apply' });
  await assert.rejects(migrate.run('apply', { approvedFrom: '1.20.0' }), /데이터 구조[\s\S]*ieum-update\.json/);
  assert.ok(!migrate.log.some((l) => l.startsWith('deploy --')));
  const deploy = setup({ fail: 'deploy --' });
  await assert.rejects(deploy.run('apply', { approvedFrom: '1.20.0' }), (e) => /배포[\s\S]*ieum-update\.json/.test(e.message) && !e.message.includes(id('d')));
  assert.ok(deploy.files['ieum-update.json']);
  await assert.rejects(setup({ stuck: true }).run('apply', { approvedFrom: '1.20.0' }), /1\.20\.0/);
});
