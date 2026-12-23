import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

// Exercise only the local bundle, even when its configured origin is a real site.
globalThis.fetch = async () => {
  throw new Error('Unexpected network request');
};
const { default: worker } = await import('../dist/server/index.js');
const read = (path) => readFileSync(path, 'utf8');
const personal = existsSync('ieum-install.json');
const installation = personal ? JSON.parse(read('ieum-install.json')) : null;
// Keep this comparison independent of the installer's source URL replacement.
const publicHost = ['ieum','example','invalid'].join('.');
const origin = personal ? installation.origin : 'https://ieum.example.invalid';
const profiles = [
  ['', 'ieum.duet'],
  ['/muse', 'ieum.muse.status'],
  ['/muse-work', 'ieum.muse.work'],
];

async function request(path, status = 200, options) {
  const response = await worker.fetch(new Request(origin + path, options), {});
  assert.equal(response.status, status, path);
  return response;
}

const listJobs = {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({
    jsonrpc: '2.0',
    id: 1,
    method: 'tools/call',
    params: { name: 'ieum_list', arguments: {} },
  }),
};

test('hosting settings and the bundled worker match the installation', () => {
  const url = new URL(origin);
  assert.equal(url.protocol, 'https:');
  assert.equal(url.origin, origin);
  if (personal) {
    assert.notEqual(url.hostname, publicHost);
    assert.ok(installation.project_id?.trim());
  }
  for (const path of ['.openai/hosting.json', 'dist/.openai/hosting.json']) {
    const settings = JSON.parse(read(path));
    assert.equal(settings.d1, 'DB', path);
    assert.equal(settings.r2, 'BUCKET', path);
    assert.ok(!JSON.stringify(settings).includes('GOOGLE_DRIVE_'), 'Drive must remain optional');
    assert.ok(settings.capabilities.includes('mcp'), path);
    if (personal) assert.ok(settings.project_id === installation.project_id, path + ' project_id mismatch');
  }
  const bundle = read('dist/server/index.js');
  assert.ok(bundle.includes(origin));
  for (const file of ['worker/files.js', 'worker/extract.js', 'worker/drive.js'])
    assert.ok(bundle.includes(read(file)), 'missing worker module ' + file);
  if (personal) assert.ok(!bundle.includes(publicHost), 'public host left in the personal worker');
});

test('a fresh install can serve the UI and all role instructions without Drive secrets', async () => {
  await request('/room');
  const app = await (await request('/app.js')).text();
  if (existsSync('ui/files.js')) {
    assert.ok(app.includes(read('ui/files.js')));
    assert.ok(app.indexOf(read('ui/files.js')) > app.indexOf(read('ui/app.js')));
  }
  for (const role of ['pickle', 'duet', 'muse', 'dots']) {
    const path = 'ieum-' + role + '/SKILL.md';
    const guide = 'ieum-' + role + '/references/connect.md';
    const skill = await archive('/skills/ieum-' + role + '.zip', [path, guide]);
    assert.deepEqual(Object.keys(skill).filter((name) => !name.endsWith('/agents/openai.yaml')), [path, guide]);
    // The download adds a first-connection step above the instructions the room itself serves.
    const source = read('skills/' + path);
    assert.ok(skill[path].endsWith(source.slice(source.indexOf('\n---\n') + 5)), 'stale role skill ' + role);
    if (personal) assert.ok(skill[guide].includes(origin + '/mcp') && !skill[guide].includes('{내 협업실 주소}'), guide);
  }
});

// Read the served ZIP in memory with the same Python standard library used at build time.
async function archive(path, textFiles = []) {
  const response = await request(path);
  assert.match(response.headers.get('content-type'), /^application\/zip\b/);
  const script = `
import io, json, sys, zipfile
with zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
    assert archive.testzip() is None
    print(json.dumps({name: archive.read(name).decode() if name in sys.argv[1:] else None
                      for name in archive.namelist()}))
`;
  return JSON.parse(
    execFileSync('python3', ['-X', 'utf8', '-I', '-B', '-c', script, ...textFiles], {
      input: Buffer.from(await response.arrayBuffer()),
      maxBuffer: 16 * 1024 * 1024,
    }),
  );
}

test('app, setup guide and usage skill point to the same role endpoints', async () => {
  const app = await (await request('/app.js')).text();
  const setup = await (await request('/setup.md')).text();
  const files = ['ieum/SKILL.md', 'ieum/references/setup.md', 'ieum/agents/openai.yaml'];
  const skill = await archive('/skill.zip', files);
  assert.ok(setup === skill['ieum/references/setup.md'], 'setup guide differs from the archived copy');
  for (const file of files) {
    // An installed room adds its own address to openai.yaml so that Codex can offer the connection.
    const added = personal && file.endsWith('.yaml');
    assert.ok(added ? skill[file].startsWith(read('skills/' + file).trimEnd()) && skill[file].includes(origin + '/mcp') : skill[file] === read('skills/' + file), 'missing or stale ' + file);
    if (personal) assert.ok(!skill[file].includes(publicHost), file);
  }
  for (const text of [app, setup, skill['ieum/SKILL.md']]) {
    const address = text === setup && origin.endsWith('.invalid') ? '{내 협업실 주소}' : origin;
    for (const [prefix] of profiles)
      assert.ok(text.includes(address + prefix + '/bridge'), prefix + '/bridge');
    if (personal) assert.ok(!text.includes(publicHost));
  }
});

test('only the public site distributes the installation skill', async () => {
  if (personal) {
    await request('/ieum-install.zip', 404);
  } else {
    const source = 'ieum-install/assets/source.json';
    const installer = await archive('/ieum-install.zip', [source]);
    assert.ok('ieum-install/SKILL.md' in installer);
    const tree = JSON.parse(installer[source]);
    for (const file of ['drizzle/0010_shared_files.sql', 'worker/files.js', 'worker/extract.js', 'worker/drive.js',
                        'test/files.test.mjs', 'test/extract.test.mjs', 'test/drive.test.mjs'])
      assert.ok(tree[file]?.length, file);
    assert.equal('ui/files.js' in tree, existsSync('ui/files.js'));
    assert.equal(JSON.parse(tree['package.json']).version, JSON.parse(read('package.json')).version);
    for (const file of Object.keys(tree))
      assert.ok(!/(^|\/)(?:\.openai|\.git|\.env[^/]*|\.dev\.vars[^/]*|ieum-install\.json|installer-host\.test\.mjs|backups?|downloads)(?:\/|$)|\.(?:bak|zip|sqlite3?|pem|key)$/i.test(file),
        'unexpected path in portable source');
    assert.ok(!/https:\/\/[a-z\d.-]+\.chatgpt(?:-team)?\.site|appgprj_[a-z\d_-]{16,}/i.test(installer[source]),
      'portable source contains a configured site');
  }
});

test('anonymous visitors cannot read jobs through the site or account MCP', async () => {
  await request('/api/state', 401);
  const { result } = await (await request('/mcp', 200, listJobs)).json();
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /로그인/);
});

for (const [prefix, scope] of profiles) {
  test(scope + ' requires authorization and advertises the installed OAuth endpoints', async () => {
    const bridge = prefix + '/bridge';
    const resourcePath = '/.well-known/oauth-protected-resource' + bridge;
    const denied = await request(bridge, 401, listJobs);
    const challenge = denied.headers.get('www-authenticate');
    assert.ok(challenge.includes('resource_metadata="' + origin + resourcePath + '"'));
    assert.ok(challenge.includes('scope="' + scope + '"'));

    const resource = await (await request(resourcePath)).json();
    assert.equal(resource.resource, origin + bridge);
    assert.deepEqual(resource.authorization_servers, [origin + prefix]);
    assert.deepEqual(resource.scopes_supported, [scope]);

    const server = await (await request('/.well-known/oauth-authorization-server' + prefix)).json();
    const base = origin + (prefix || '/oauth');
    assert.equal(server.issuer, origin + prefix);
    assert.equal(server.authorization_endpoint, base + '/authorize');
    assert.equal(server.token_endpoint, base + '/token');
    assert.equal(server.revocation_endpoint, base + '/revoke');
    if (prefix) assert.equal(server.registration_endpoint, base + '/register');
    assert.deepEqual(server.code_challenge_methods_supported, ['S256']);
    assert.ok(server.scopes_supported.includes(scope));
  });
}

test('The synthetic ZIP is produced by both runtimes and never reads an owner account', async () => {
  const actual = await request('/examples/education.zip?ignored=untrusted');
  assert.equal(actual.headers.get('content-type'), 'application/zip');
  const program = ['compose', 'documents', 'notice'].map(k=>read('shared/'+k+'.js')).join('\n;\n');
  const local = await Function(program+'\nreturn composeBundle(composeExample())')();
  assert.deepEqual(local.map(x=>x.format),['docx','xlsx','pdf','zip']);
  assert.deepEqual(new Uint8Array(await actual.arrayBuffer()),local.at(-1).data);
  assert.equal((await worker.fetch(new Request(origin+'/examples/education.zip',{method:'POST'}),{})).status,404);
});

// Sites installer: the packaged tree must carry everything the current build reads, every migration and
// the shipped tests' inputs, and it must build as a personal Site without network access or node_modules.
const migrationName = /^\d{4}_[a-z0-9_]+\.sql$/;
const breakpoint = '--> statement-breakpoint';

function buildInputs() {
  const src = read('scripts/build.mjs');
  const files = new Set();
  for (const [, path] of src.matchAll(/\bread(?:FileSync)?\('([^']+)'\s*[,)]/g)) files.add(path);
  for (const [, list, before, after] of src.matchAll(/\[([^\]]+)\]\.map\(\(?name\)?\s*=>\s*read\('([^']+)'\s*\+\s*name\s*\+\s*'([^']+)'\)\)/g))
    for (const [, name] of list.matchAll(/'([^']+)'/g)) files.add(before + name + after);
  if (/'skills\/' \+ name \+ '\/SKILL\.md'/.test(src))
    for (const role of ['pickle', 'duet', 'muse', 'dots']) files.add('skills/ieum-' + role + '/SKILL.md');
  return files;
}

test('one installation skill covers Cloudflare and ChatGPT Sites', { skip: personal }, async () => {
  const { version } = JSON.parse(read('package.json'));
  const prefix = 'ieum-install/';
  const zip = await archive('/ieum-install.zip', ['SKILL.md', 'references/cloudflare.md', 'references/sites.md',
    'references/native.md', 'references/update.md', 'scripts/install.py'].map((name) => prefix + name));
  const [main, cloudflare, sites, native] = ['SKILL.md', 'references/cloudflare.md', 'references/sites.md', 'references/native.md']
    .map((name) => (assert.ok(zip[prefix + name], 'missing ' + name), zip[prefix + name]));
  // The entry file only chooses a target; each target has its own steps.
  assert.match(main, /^---\nname: ieum-install\n/);
  for (const link of ['references/cloudflare.md', 'references/sites.md']) assert.ok(main.includes('](' + link + ')'), link);
  assert.match(main, /어디에 설치할지/);
  assert.match(cloudflare, /wrangler deploy/);
  assert.match(sites, /provision\.mjs/);
  // Sites 안내는 ChatGPT 전용 기능을 켜는 순서와 비밀값을 사용자가 직접 넣는다는 점을 담는다.
  for (const word of ['Install → Connect', 'ieum_board', 'ieum_upload_dots', 'Create schedule', '이벤트 설정 문구', '스스로 만들'])
    assert.ok(sites.includes(word), word);
  assert.match(native, /plugin_id[\s\S]*사용자가 누릅니다/);
  // 설치한 AI가 연결을 먼저 시험하고, 안 될 때만 설치 화면을 띄우며, 예약은 겹치지 않게 제안한다.
  for (const word of ['ieum_board', 'suggest_plugins', 'plugin_ids', 'offer_site_schedule', 'create_schedule', 'automations'])
    assert.ok(native.includes(word), word);
  // 업데이트 안내: 가장 새 태그를 찾고, 새 버전의 안내로 넘어가며, 바꾸기 전에 확인을 받는다.
  const update = zip[prefix + 'references/update.md'];
  assert.ok(main.includes('](references/update.md)') && /업데이트/.test(main.split('---')[1]));
  for (const word of ['git ls-remote --tags', 'sha256sum -c', "update: 'check'", "update: 'apply'", 'approvedCommit', 'replaceSource',
    'wrangler d1 time-travel info', '/connect/version', 'connect.ps1?update=1', '되돌'])
    assert.ok(update.includes(word), word);
  // Every relative link inside the package resolves inside the package.
  for (const [dir, body] of [['', main], ['references/', cloudflare], ['references/', sites], ['references/', native], ['references/', update]])
    for (const [, target] of body.matchAll(/\]\((?!https?:|#)([^)#]+)(?:#[^)]*)?\)/g))
      assert.ok(posix.normalize(prefix + dir + target) in zip, 'broken link ' + target);
  // Both targets install the same release.
  const tags = [...(cloudflare + native).matchAll(/--branch v([\d.]+) /g)].map((m) => m[1]);
  assert.ok(tags.length >= 2 && tags.every((t) => t === version), String(tags));
  assert.ok(zip[prefix + 'scripts/install.py'].includes("VERSION = '" + version + "'"));
  for (const text of [main, cloudflare, sites]) assert.ok(text.includes(version) && !text.includes('ieum-install-cf'));
});

test('the former Cloudflare skill address serves the merged skill', { skip: personal }, async () => {
  const [merged, former] = await Promise.all(['/ieum-install.zip', '/skills/ieum-install-cf.zip'].map((path) => request(path)));
  assert.match(former.headers.get('content-disposition'), /filename="ieum-install\.zip"/);
  assert.deepEqual(Buffer.from(await former.arrayBuffer()), Buffer.from(await merged.arrayBuffer()));
  for (const old of ['skills/ieum-install-cf', 'downloads/ieum-install-cf.zip', 'downloads/claude/ieum-install-cf.zip'])
    assert.ok(!existsSync(old), old);
});

// Hosting files are written by the installer; the rest are generated by scripts/materials.py or the packager.
const notInTemplate = new Set(['.openai/hosting.json', 'wrangler.toml', 'ieum-install.json', 'ui/skill.zip',
  'skills/ieum/references/setup.md', 'downloads/ieum-install.zip', 'downloads/room-skills.json']);

// Read only by the source-checkout tests above, which a personal Site skips.
const sourceOnly = new Set(['scripts/package-installer.py', 'skills/ieum-install/scripts/provision.mjs']);

function unpackInstaller(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-sites-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  execFileSync('python3', ['-B', '-c', 'import sys, zipfile; zipfile.ZipFile(sys.argv[1]).extractall(sys.argv[2])',
    'downloads/ieum-install.zip', dir], { env: { ...process.env, PYTHONUTF8: '1' } });
  const skill = join(dir, 'ieum-install');
  return { dir, skill, tree: JSON.parse(readFileSync(join(skill, 'assets/source.json'), 'utf8')) };
}

test('Sites installer ships every file the current build and its tests read', { skip: personal }, (t) => {
  const { tree } = unpackInstaller(t);
  const inputs = buildInputs();
  assert.ok(inputs.size > 70, 'build.mjs inputs not recognised: ' + inputs.size);
  for (const file of ['worker/connect.js', 'worker/access-auth.js', 'worker/passkey.js', 'worker/login-page.js',
    'worker/plan.js', 'worker/rest-v2.js', 'worker/dots-cloud.js', 'worker/d1-bucket.js', 'ui/pulse.js'])
    assert.ok(inputs.has(file), 'expected build input ' + file);
  for (const file of inputs) {
    if (notInTemplate.has(file)) continue;
    assert.ok(existsSync(file), 'build reads a missing file ' + file);
    assert.ok(file in tree, 'Sites template misses build input ' + file);
  }
  // Every repository test is either shipped or deliberately kept out (Cloudflare or repository only).
  const repoOnly = [...read('scripts/package-installer.py').match(/REPO_ONLY_TESTS = \(([^)]*)\)/)[1]
    .matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(repoOnly.includes('test/installer-host.test.mjs'));
  for (const name of readdirSync('test').filter((n) => n.endsWith('.test.mjs')).map((n) => 'test/' + n))
    assert.ok((name in tree) !== repoOnly.includes(name), 'decide whether to ship ' + name);
  // Shipped tests only import and read packaged, built or installer-written files.
  for (const [name, body] of Object.entries(tree)) {
    if (!name.startsWith('test/')) continue;
    for (const [, rel] of body.matchAll(/(?:from|import\()\s*'(\.{1,2}\/[^']+)'/g)) {
      const path = posix.normalize(posix.join(posix.dirname(name), rel));
      assert.ok(path in tree || path.startsWith('dist/'), name + ' imports ' + path);
    }
    for (const [, path] of body.matchAll(/\b(?:readFileSync|read|existsSync)\('([\w./-]+\.[a-z]+)'\s*[,)]/g))
      assert.ok(path in tree || path.startsWith('dist/') || notInTemplate.has(path) || sourceOnly.has(path),
        name + ' reads ' + path);
  }
  for (const file of Object.keys(tree))
    assert.ok(!/^(?:wrangler\.toml|daemon\/|node_modules\/|dist\/|scripts\/dots-poll\/|website\/|docs\/)/.test(file), file);
});

test('Sites installer ships every migration in order and each statement runs on its own', { skip: personal }, (t) => {
  const { tree } = unpackInstaller(t);
  // Every .sql wrangler would apply, not only well-named ones: a misnamed migration must fail here.
  const repo = readdirSync('drizzle').filter((n) => n.toLowerCase().endsWith('.sql')).sort();
  repo.forEach((n) => assert.match(n, migrationName));
  const shipped = Object.keys(tree).filter((n) => n.startsWith('drizzle/') && n.endsWith('.sql')).map((n) => n.slice(8)).sort();
  assert.deepEqual(shipped, repo);
  shipped.forEach((name, index) => assert.equal(Number(name.slice(0, 4)), index, 'gap before ' + name));
  assert.ok(shipped.includes('0035_connect_pair.sql'));
  const journal = JSON.parse(tree['drizzle/meta/_journal.json']).entries;
  assert.deepEqual(journal.map((e) => [e.idx, e.tag + '.sql']), shipped.map((n, i) => [i, n]));
  assert.ok(journal.every((e, i) => i === 0 || e.when > journal[i - 1].when));
  // A runner that applies one statement per breakpoint (as drizzle does) must build the full schema.
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const name of shipped) {
    const body = tree['drizzle/' + name];
    const plain = (text) => text.replaceAll('\r\n', '\n').split('\n').filter((line) => line !== breakpoint).join('\n').trim();
    assert.equal(plain(body), plain(read('drizzle/' + name)), 'only breakpoints may be added to ' + name);
    for (const chunk of body.split(breakpoint)) {
      const code = chunk.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n').trim();
      if (!code) continue;
      assert.equal(code.split(';').length, 2, name + ' has more than one statement per breakpoint');
      db.prepare(code).run();
    }
  }
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name));
  for (const table of ['ieum_job', 'ieum_rest_native', 'ieum_connect_client', 'ieum_connect_grant', 'ieum_dots_cloud',
    'ieum_plan_request', 'ieum_connect_pair'])
    assert.ok(tables.has(table), table);
  const jobColumns = db.prepare('PRAGMA table_info(ieum_job)').all().map((c) => c.name);
  assert.ok(jobColumns.includes('directive') && jobColumns.includes('tasks'));
  // The installer's own check accepts this tree.
  const provision = read('skills/ieum-install/scripts/provision.mjs');
  for (const table of ['ieum_plan_request', 'ieum_connect_pair']) assert.ok(provision.includes("'" + table + "'"), table);
});

test('the packaged tree builds as a personal ChatGPT Site without network or node_modules', { skip: personal, timeout: 180000 }, (t) => {
  const { dir, skill } = unpackInstaller(t);
  // Assembled at run time so the packaged copy of this test carries no Site identifier.
  const slug = 'ieum-personal-' + '0123456789ab';
  const site = 'https://' + slug + '.chatgpt' + '.site';
  const project = 'appgprj_' + 'sitesbuildcheck01';
  const root = join(dir, 'sites', slug);
  const env = { ...process.env, PYTHONUTF8: '1', PYTHONDONTWRITEBYTECODE: '1' };
  for (const key of ['IEUM_ORIGIN', 'IEUM_ACCESS_SECONDS', 'NODE_PATH']) delete env[key];
  const materialize = `
import sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import install
install.materialize(Path(sys.argv[2]), sys.argv[3], sys.argv[4])
`;
  execFileSync('python3', ['-B', '-c', materialize, join(skill, 'scripts'), root, project, site], { env });
  assert.ok(!existsSync(join(root, 'node_modules')) && !existsSync(join(root, 'wrangler.toml')));
  execFileSync(process.execPath, ['scripts/build.mjs'], { cwd: root, env, stdio: 'pipe' });
  const at = (p) => readFileSync(join(root, p), 'utf8');
  const worker = at('dist/server/index.js');
  assert.ok(worker.includes(site) && !worker.includes(publicHost), 'personal origin applied');
  assert.ok(worker.includes('const installerZip=null;'), 'a personal Site does not redistribute the installer');
  for (const file of ['worker/connect.js', 'worker/plan.js', 'worker/rest-v2.js', 'worker/dots-cloud.js'])
    assert.ok(worker.includes(at(file).slice(0, 200)), file + ' bundled');
  assert.deepEqual(JSON.parse(at('dist/.openai/hosting.json')), { project_id: project, d1: 'DB', r2: 'BUCKET', capabilities: ['mcp'] });
  const deployed = readdirSync(join(root, 'dist/drizzle')).filter((n) => migrationName.test(n)).sort();
  assert.deepEqual(deployed, readdirSync('drizzle').filter((n) => migrationName.test(n)).sort());
  // Sites runtime: no IEUM_AUTH, no Workers AI, no cron. Sign-in comes from the Sites headers.
  const probe = `
const { default: w } = await import(process.argv[1]);
const env = { DB: null, BUCKET: null };
const anon = await w.fetch(new Request(process.argv[2] + '/api/state'), env, {});
const login = await w.fetch(new Request(process.argv[2] + '/login'), env, {});
console.log(JSON.stringify({ anon: anon.status, login: login.status, scheduled: typeof w.scheduled }));
`;
  const out = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', probe,
    'file:///' + join(root, 'dist/server/index.js').replaceAll('\\', '/'), site], { env, encoding: 'utf8' }));
  assert.equal(out.anon, 401);
  assert.notEqual(out.login, 302, 'Sites mode must not redirect to the passkey sign-in');
  assert.equal(out.scheduled, 'function');
  // 설치 스킬은 이 폴더에서 담긴 시험을 모두 돌리고, 하나라도 실패하면 게시하지 않는다. 여기서 먼저 같은 방법으로 돌려 본다.
  const shipped = readdirSync(join(root, 'test')).filter((n) => n.endsWith('.test.mjs')).map((n) => 'test/' + n);
  assert.ok(shipped.length > 50);
  const { NODE_TEST_CONTEXT, ...clean } = env;
  const ran = spawnSync(process.execPath, ['--test', ...shipped], { cwd: root, env: clean, encoding: 'utf8', maxBuffer: 1e8 });
  assert.equal(ran.status, 0, ran.stdout.split('\n').filter((l) => /^\s*(✖|not ok)/.test(l)).slice(0, 12).join('\n'));
});

// 2026-12-20 장애: 주소 없이 배포되어 OAuth 연결이 모두 404가 됐다. 빈 폴더에서 돌려 검사만 확인한다(실제 빌드는 하지 않음).
test('배포 명령은 IEUM_ORIGIN이 없으면 멈추고, 첫 배포(first)·주소 지정·일반 빌드는 막지 않는다', { skip: personal }, (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'ieum-origin-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (extra) => {
    const env = { ...process.env, ...extra };
    for (const key of ['IEUM_ORIGIN', 'WRANGLER_COMMAND']) if (!(key in extra)) delete env[key];
    return spawnSync(process.execPath, [resolve('scripts/build.mjs')], { cwd, env, encoding: 'utf8' });
  };
  const stopped = /배포를 멈췄습니다/;
  for (const command of ['deploy', 'versions upload'])
    for (const origin of [{}, { IEUM_ORIGIN: ' ' }]) {
      const out = run({ WRANGLER_COMMAND: command, ...origin });
      assert.equal(out.status, 1);
      assert.match(out.stderr, stopped);
      assert.match(out.stderr, /IEUM_ORIGIN=https:/);
    }
  for (const env of [{}, { WRANGLER_COMMAND: 'dev' }, { WRANGLER_COMMAND: 'deploy', IEUM_ORIGIN: 'first' },
    { WRANGLER_COMMAND: 'deploy', IEUM_ORIGIN: 'https://room.example.com' }])
    assert.doesNotMatch(run(env).stderr, stopped, JSON.stringify(env));
});
