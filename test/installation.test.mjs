import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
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
    assert.ok(settings.capabilities.includes('mcp'), path);
    if (personal) assert.ok(settings.project_id === installation.project_id, path + ' project_id mismatch');
  }
  const bundle = read('dist/server/index.js');
  assert.ok(bundle.includes(origin));
  if (personal) assert.ok(!bundle.includes(publicHost), 'public host left in the personal worker');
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
    execFileSync('python3', ['-I', '-B', '-c', script, ...textFiles], {
      input: Buffer.from(await response.arrayBuffer()),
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
    assert.ok(skill[file] === read('skills/' + file), 'missing or stale ' + file);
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
    const installer = await archive('/ieum-install.zip');
    assert.ok(Object.keys(installer).some((name) => /(^|\/)SKILL\.md$/.test(name)));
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
