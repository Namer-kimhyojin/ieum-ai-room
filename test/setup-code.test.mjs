// scripts/setup-code.mjs with a stand-in for `npx wrangler`. Nothing leaves this computer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const script = path.resolve('scripts/setup-code.mjs');
function run(t, { names = [], listFails = false, args = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ieum-setup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const log = path.join(dir, 'log.jsonl');
  fs.writeFileSync(path.join(dir, 'stub.mjs'), `import fs from 'node:fs';
const args = process.argv.slice(2).filter((x) => x !== '--yes');
if (args[2] === 'list') {
  if (${listFails}) process.exit(1);
  console.log(JSON.stringify(${JSON.stringify(names)}.map((name) => ({ name, type: 'secret_text' }))));
} else fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ name: args[3], value: fs.readFileSync(0, 'utf8') }) + '\\n');`);
  fs.writeFileSync(path.join(dir, 'npx.cmd'), '@node "%~dp0stub.mjs" %*\r\n');
  fs.writeFileSync(path.join(dir, 'npx'), '#!/bin/sh\nexec node "$(dirname "$0")/stub.mjs" "$@"\n', { mode: 0o755 });
  const key = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH');
  const r = spawnSync(process.execPath, [script, ...args], {
    cwd: dir, encoding: 'utf8', env: { ...process.env, [key]: dir + path.delimiter + process.env[key] },
  });
  assert.equal(r.status, 0, r.stderr);
  const put = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse) : [];
  return { put, out: r.stdout + r.stderr, file: path.join(dir, 'ieum-setup-code.txt') };
}

test('새로 설치하면 설정 코드와 함께 파일 보관함용 암호화 열쇠를 만들고, 값은 보여 주지 않는다', (t) => {
  const { put, out, file } = run(t);
  assert.deepEqual(put.map((x) => x.name), ['IEUM_SETUP_HASH', 'IEUM_EVENTS_KEY']);
  assert.match(put[1].value, /^[a-f0-9]{64}$/);
  assert.ok(!out.includes(put[1].value) && !fs.readFileSync(file, 'utf8').includes(put[1].value));
});
test('열쇠가 이미 있거나 목록을 못 읽으면 덮어쓰지 않는다', (t) => {
  for (const o of [{ names: ['IEUM_EVENTS_KEY'] }, { names: ['GOOGLE_DRIVE_TOKEN_KEY'] }, { listFails: true }])
    assert.deepEqual(run(t, o).put.map((x) => x.name), ['IEUM_SETUP_HASH']);
});
test('--key-only는 설정 코드를 새로 만들지 않는다', (t) => {
  const { put, file } = run(t, { args: ['--key-only'] });
  assert.deepEqual(put.map((x) => x.name), ['IEUM_EVENTS_KEY']);
  assert.ok(!fs.existsSync(file));
});
