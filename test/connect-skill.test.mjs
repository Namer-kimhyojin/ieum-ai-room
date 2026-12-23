import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { writeFileSync } from 'node:fs';
import { roomSkills } from '../scripts/room-skills.mjs';

// 스킬을 넣은 앱이 이음 연결(MCP)까지 이어서 추가하거나 안내하는지 확인한다.
const roles = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
const room = 'https://ieum.example.workers.dev';
const blank = '{내 협업실 주소}';
const env = { ...process.env, PYTHONUTF8: '1' };
const read = (path) => readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
const unzip = (path) => JSON.parse(execFileSync('python3', ['-I', '-B', '-X', 'utf8', '-c',
  'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n:z.read(n).decode() for n in z.namelist() if not n.endswith((".zip",".json"))}))', path],
{ env, maxBuffer: 32 * 1024 * 1024 }));
const materials = (...args) => spawnSync('python3', ['-B', 'scripts/materials.py', ...args], { env, encoding: 'utf8' });

function personalised(t) {
  const out = mkdtempSync(join(tmpdir(), 'ieum-skills-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const run = materials('--origin', room, '--out', out);
  assert.equal(run.status, 0, run.stderr);
  return out;
}

test('every downloaded skill carries the connection guide without a fixed address', () => {
  const guide = read('skills/ieum/references/connect.md');
  assert.ok(guide.includes(blank + '/mcp') && !/https:\/\/ieum\.(?!내계정)/.test(guide));
  for (const role of roles) {
    const name = 'ieum-' + role;
    const zip = unzip('downloads/' + name + '.zip');
    assert.equal(zip[name + '/references/connect.md'], guide, name);
    const [head, body] = read('skills/' + name + '/SKILL.md').split(/(?<=^---\n[\s\S]*?\n---\n)/);
    const packed = zip[name + '/SKILL.md'];
    assert.ok(packed.startsWith('---\nname: ' + name + '\ndescription: "'), name);
    assert.ok(packed.endsWith(body) && packed.length > head.length + body.length, 'role instructions changed: ' + name);
    assert.ok(packed.includes('](references/connect.md)') && packed.includes('이음 연결'), name);
  }
  const usage = unzip('ui/skill.zip');
  assert.equal(usage['ieum/references/connect.md'], guide);
  assert.ok(usage['ieum/SKILL.md'].includes('](references/connect.md)'));
});

test('skills downloaded from a room already contain that room address', (t) => {
  const before = readFileSync('downloads/ieum-duet.zip');
  const out = personalised(t);
  for (const name of ['ieum', ...roles.map((r) => 'ieum-' + r)]) {
    const zip = unzip(join(out, name + '.zip'));
    const guide = zip[name + '/references/connect.md'];
    assert.ok(guide.includes('claude mcp add --transport http --scope user ieum ' + room + '/mcp'), name);
    assert.ok(guide.includes('codex mcp add ieum --url ' + room + '/mcp'), name);
    assert.ok(guide.includes('agy mcp add ieum ' + room + '/mcp'), name);
    assert.ok(guide.includes('grok mcp add --transport http ieum ' + room + '/mcp'), name);
    for (const [file, text] of Object.entries(zip))
      assert.ok(!text.includes(blank) && !text.includes('ieum.example.invalid'), file);
  }
  // Codex reads this file and offers to install the missing connection by itself.
  for (const name of ['ieum', 'ieum-dots']) {
    const yaml = unzip(join(out, name + '.zip'))[name + '/agents/openai.yaml'];
    assert.match(yaml, /dependencies:\n {2}tools:\n {4}- type: "mcp"\n {6}value: "ieum"/);
    assert.ok(yaml.includes('transport: "streamable_http"') && yaml.includes('url: "' + room + '/mcp"'), name);
  }
  assert.deepEqual(readFileSync('downloads/ieum-duet.zip'), before, 'the public ZIP must stay neutral');
});

test('파이썬 없이 채운 협업실 스킬은 파이썬이 만든 것과 내용이 같다', (t) => {
  const out = personalised(t);
  const packs = roomSkills(JSON.parse(read('downloads/room-skills.json')), room);
  assert.deepEqual(Object.keys(packs).sort(), ['ieum', ...roles.map((r) => 'ieum-' + r)].sort());
  for (const [name, data] of Object.entries(packs)) {
    const file = join(out, name + '-js.zip');
    writeFileSync(file, data);
    assert.deepEqual(unzip(file), unzip(join(out, name + '.zip')), name);
  }
  for (const bad of ['http://ieum.example.workers.dev', room + '/', room + '?a=1', '']) assert.throws(() => roomSkills({}, bad), /주소/, bad);
});

test('only a plain https room address may be written into skills', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'ieum-skills-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  for (const bad of ['http://ieum.example.workers.dev', room + '/room', room + '/', 'https://user@ieum.example.workers.dev',
    room + '?a=1', 'https://a b.example', 'https://x.example";y', ''])
    assert.notEqual(materials('--origin', bad, '--out', out).status, 0, bad);
  assert.notEqual(materials('--origin', room).status, 0, 'never overwrite the public ZIPs with a room address');
});

test('installation connects the current app only after the address and passkey exist', () => {
  const zip = unzip('downloads/ieum-install.zip');
  assert.equal(zip['ieum-install/references/connect.md'], read('skills/ieum/references/connect.md'));
  const steps = zip['ieum-install/references/cloudflare.md'];
  const at = (text) => { const i = steps.indexOf(text); assert.ok(i > 0, text); return i; };
  assert.ok(at('## 3. 배포와 주소 고정') < at('## 4. 소유자 로그인'));
  assert.ok(at('## 4. 소유자 로그인') < at('](connect.md)'));
  assert.ok(at('](connect.md)') < at('결과 보고'));
});

test('the guide asks first and never handles secrets', () => {
  const guide = read('skills/ieum/references/connect.md');
  for (const rule of ['동의', '이미', '대신 승인하지', '키', '지문'])
    assert.ok(guide.includes(rule), rule);
  assert.ok(!/--header|Bearer|mcp remove/.test(guide));
});

test('connected assistants keep receiving their unchanged role instructions', async () => {
  for (const role of roles) assert.ok(!read('skills/ieum-' + role + '/SKILL.md').includes('connect.md'), role);
});

test('a Cloudflare build serves skills with its own address and leaves the public ZIPs alone', { timeout: 120_000 }, () => {
  const build = read('scripts/build.mjs');
  assert.match(build, /roomSkills\(JSON\.parse\(read\('downloads\/room-skills\.json'\)\), originInput\)/);
  assert.ok(build.includes("mySkills?.[name] || fs.readFileSync('downloads/' + name + '.zip')"));
  assert.ok(build.includes("mySkills?.ieum || fs.readFileSync('ui/skill.zip')"));
});
