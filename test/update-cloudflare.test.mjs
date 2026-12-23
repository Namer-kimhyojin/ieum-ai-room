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
  fail = null, login = '/login?next=%2Froom', legacy = false, stuck = false, workers = true, oldConfig = null } = {}) {
  const log = [], files = {};
  let version = live;
  const sh = async (cmd, env = {}) => {
    log.push(cmd.join(' '));
    if (fail && cmd.join(' ').startsWith(fail)) return { code: 1, out: 'boom ' + id('d') };
    const [a, b, c, d] = cmd;
    if (a === 'build') return { code: 0, out: 'ok' };
    if (a === 'd1' && b === 'list') return { code: 0, out: JSON.stringify(dbs.map((name, i) => ({ name, uuid: id('abc'[i % 3]) }))) };
    if (a === 'deployments') return workers ? { code: 0, out: JSON.stringify([{ versions: [{ version_id: id('e'), percentage: 100 }] }]) } : { code: 1, out: 'not found' };
    if (a === 'd1' && c === 'list')
      return { code: 0, out: pending[d].length ? '┌──┐\n' + pending[d].map((n) => '│ ' + n + ' │').join('\n') : '✅ No migrations to apply!' };
    if (a === 'd1' && b === 'time-travel') return { code: 0, out: JSON.stringify({ bookmark: 'mark-' + d }) };
    if (a === 'd1' && c === 'apply') { pending[d] = []; return { code: 0, out: 'done' }; }
    if (a === 'deploy') {
      assert.equal(env.IEUM_ORIGIN, origin);
      if (!stuck) version = '1.30.2';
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
  const run = (step, extra = {}) => update({ step, origin, version: '1.30.2', template, sh, get, oldConfig,
    write: (name, body) => { files[name] = body; }, wait: async () => {}, now: () => '2026-12-21T00:00:00Z', ...extra });
  return { run, log, files };
}
const changes = (log) => log.filter((x) => /apply|deploy(?!ments)/.test(x));

test('확인 · 지금 버전, 새 버전, 적용할 데이터 구조를 알려 주고 아무것도 바꾸지 않는다', async () => {
  const f = setup();
  const r = await f.run('check');
  assert.deepEqual(r, { mode: 'update-available', from: '1.20.0', to: '1.30.2', worker: 'ieum', url: origin,
    migrations: { ieum: ['0048_next.sql'], 'ieum-files': [] }, custom: [] });
  assert.deepEqual(changes(f.log), []);
  assert.doesNotMatch(JSON.stringify(r), /aaaaaaaa/);
  assert.equal((await setup({ live: '1.30.2', pending: { ieum: [], 'ieum-files': [] } }).run('check')).mode, 'current');
  // 버전만 같고 데이터 구조가 빠졌으면 아직 끝난 것이 아니다.
  assert.equal((await setup({ live: '1.30.2' }).run('check')).mode, 'update-available');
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
  assert.deepEqual(receipt, { at: '2026-12-21T00:00:00Z', from: '1.20.0', to: '1.30.2', worker: 'ieum', previous_version_id: id('e'),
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
  const same = setup({ live: '1.30.2', pending: { ieum: [], 'ieum-files': [] } });
  assert.equal((await same.run('apply', { approvedFrom: '1.30.2' })).mode, 'current');
  assert.deepEqual(changes(same.log), []);
});

test('다른 계정·다른 설치를 건드리지 않는다', async () => {
  for (const [opt, extra, error] of [
    [{ dbs: ['ieum-files'] }, {}, /ieum.*찾지 못/],
    [{ dbs: ['ieum', 'ieum', 'ieum-files'] }, {}, /여러 개/],
    [{ workers: false }, {}, /Worker/],
    [{ login: 'https://team.cloudflareaccess.com/' }, {}, /--config/],
    [{}, { origin: 'https://room.example.com' }, /--config/],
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
