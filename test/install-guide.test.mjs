// 더블클릭 설치 파일(ieum-install.cmd)과 설치 문구(install.txt). 실제 PowerShell로 돌리되 받는 곳은 이 PC의 가짜 파일이다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { installBatch, installScript } from '../scripts/install-guide.mjs';
import { zip } from '../scripts/room-skills.mjs';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));

test('더블클릭 파일은 영문이고 공개 설명서 주소만 연다', () => {
  const cmd = installBatch();
  assert.match(cmd, /^[\x20-\x7e\r\n]+$/, '한글 Windows의 cmd에서 깨지지 않도록 영문만');
  assert.ok(cmd.includes("irm 'https://namer-kimhyojin.github.io/ieum-ai-room/install.txt' | iex"));
  assert.doesNotMatch(cmd, /ExecutionPolicy|RunAs|-Enc/i);
});

test('설치 문구 · 관리자 권한과 숨은 실행 없이, 정해진 두 곳에서만 받는다', () => {
  const s = installScript(version);
  assert.deepEqual([...new Set(s.match(/https:\/\/[a-z0-9.-]+/g))].sort(), ['https://github.com', 'https://namer-kimhyojin.github.io', 'https://nodejs.org']);
  assert.ok(s.includes('/archive/refs/tags/v' + version + '.zip'));
  assert.doesNotMatch(s, /RunAs|Set-ExecutionPolicy|EncodedCommand|CLOUDFLARE_API_TOKEN/i);
  // 둥근 따옴표는 PowerShell 문자열을 끊는다
  assert.doesNotMatch(s, /[‘’‚‛“”„]/);
  assert.throws(() => installScript("1.0.0'; calc"), /버전/);
});

function run(t, { files = {}, user = '홍 길동', code = 0, again = false, input = 'n\r\n' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, user), desktop = join(dir, 'desktop'), top = 'ieum-ai-room-' + version + '/';
  for (const d of [home, desktop, join(home, 'Local')]) mkdirSync(d, { recursive: true });
  const stub = `import { appendFileSync, writeFileSync } from 'node:fs';
appendFileSync('../ran.txt', process.cwd() + '|' + (process.env.IEUM_INSTALLER || '') + '\\n');
writeFileSync('../ieum-room.json', JSON.stringify({ origin: 'https://ieum.haru27.workers.dev', done: true }));
process.exit(${code});`;
  const source = join(dir, 'source.zip');
  writeFileSync(source, zip({ [top + 'package.json']: JSON.stringify({ version }), [top + 'scripts/install-cloudflare.mjs']: stub, ...files }));
  const ps = join(dir, 'run.ps1');
  // 협업실에서 받는 연결 명령만 가짜로 바꾼다
  writeFileSync(ps, '\ufeff' + "function Invoke-RestMethod { param($Uri) \"Write-Host 'CONNECT $Uri'\" }\n" +
    installScript(version, pathToFileURL(source).href, 'https://127.0.0.1:9').replace("[Environment]::GetFolderPath('Desktop')", "'" + desktop + "'"));
  const go = () => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "[Console]::OutputEncoding=[Text.Encoding]::UTF8; & '" + ps + "'"], {
    encoding: 'utf8', input, env: { ...process.env, USERPROFILE: home, LOCALAPPDATA: join(home, 'Local') } });
  const r = go(), second = again ? go() : null;
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : null);
  return { out: r.stdout + r.stderr, second: second && second.stdout + second.stderr, home, ran: read(join(home, 'ieum', 'ran.txt')),
    shortcut: read(join(desktop, '이음 협업실.url')), left: existsSync(join(home, 'ieum', 'new-' + version)) };
}
const win = { skip: process.platform !== 'win32' };

test('한글과 띄어쓰기가 든 사용자 폴더에서도 받아 풀고 실행한 뒤 바로 가기를 만든다', win, (t) => {
  const r = run(t, { again: true });
  assert.equal(r.ran?.trim().split('\n').length, 2, r.out);
  assert.ok(r.ran.startsWith(join(r.home, 'ieum', version) + '|1'), r.ran);
  assert.match(r.shortcut, /URL=https:\/\/ieum\.haru27\.workers\.dev\/room/);
  assert.ok(!r.left && r.out.includes('내려받는 중') && !r.second.includes('내려받는 중'), '두 번째는 다시 받지 않는다');
  assert.doesNotMatch(r.out, /CONNECT/, '새로 설치한 때만 이어서 연결한다');
});

test('새로 설치하고 지문까지 등록하면 이 PC의 AI 연결로 이어진다', win, (t) => {
  assert.match(run(t, { code: 10, input: '\r\n' }).out, /CONNECT https:\/\/ieum\.haru27\.workers\.dev\/connect\.ps1\?for=all/);
  assert.doesNotMatch(run(t, { code: 10, input: 'n\r\n' }).out, /CONNECT/);
});

test('받은 파일이 다른 버전이면 실행하지 않고 정리한다', win, (t) => {
  const r = run(t, { files: { ['ieum-ai-room-' + version + '/package.json']: '{"version":"0.0.1"}' } });
  assert.equal(r.ran, null);
  assert.ok(r.out.includes('온전하지 않습니다') && !r.left && !r.shortcut, r.out);
});
