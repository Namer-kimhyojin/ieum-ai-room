// ChatGPT Sites 협업실에서 PC 연결 도구 설치: 사이트는 실행 파일을 배포할 수 없고 문 앞에서 로그인을 확인하므로,
// 공개 설명서 사이트의 설치 문구(connect.txt)로 받고 사이트 출입 열쇠로 들어간다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fixture, origin, worker } from './project-fixture.mjs';
import { guide, guideScript, guideVersion } from '../scripts/connect-guide.mjs';

const release = JSON.parse(readFileSync('shared/connect-release.json', 'utf8'));
const site = 'https://ieum-personal-0123456789ab.chatgpt.site';
const poll = (mode, files = { 'ieum-connect.exe': 'a'.repeat(64) }) => new Function('authMode', 'connectFiles', 'oauthIssuer', 'connectRelease', 'head',
  readFileSync('worker/rest-poll.js', 'utf8') + '\n;return { connectCommand, connectReady, connectInstaller, connectBatchFile, connectVersionInfo };')(mode, files, site, release, {});

test('배포 목록 · 두 실행 파일의 버전·태그·해시가 있고 PC 도구 버전과 같다', () => {
  assert.equal(release.version, readFileSync('daemon/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1]);
  assert.equal(release.tag, 'pc-v' + release.version, '협업실 버전 태그(v1.2.3)와 섞이지 않음');
  assert.deepEqual(Object.keys(release.files), ['ieum-connect.exe', 'ieum-connect-tray.exe']);
  for (const sum of [...Object.values(release.files), release.setup]) assert.match(sum, /^[a-f0-9]{64}$/);
});

test('connect.txt · 협업실 주소는 PC 안에서만 쓰고, 검증한 실행 파일만 설치한다', () => {
  const s = guideScript(release);
  assert.ok(s.includes("Invoke-WebRequest -UseBasicParsing -Uri ('https://github.com/Namer-kimhyojin/ieum-ai-room/releases/download/" + release.tag + "/' + $f.Name)"));
  for (const [name, sum] of Object.entries(release.files)) assert.ok(s.includes("@{ Name = '" + name + "'; Sha256 = '" + sum + "' }"));
  assert.match(s, /SHA256 불일치/);
  assert.doesNotMatch(s, /RunAs|Set-ExecutionPolicy|\bexit\b|Invoke-Expression|Authorization|Bearer/i);
  assert.doesNotMatch(s, /[‘’‚‛“”„]/, '둥근 따옴표는 PowerShell 문자열을 끊는다');
  assert.deepEqual(JSON.parse(guideVersion(release)), { version: release.version, files: release.files });
});

test('connect.txt · 이상한 주소면 아무것도 받지 않는다 (실제 PowerShell)', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-guide-'));
  try {
    const file = join(dir, 'connect.ps1');
    // 내려받기·실행을 가짜로 바꿔 어떤 주소로 무엇을 하려는지만 본다
    const stub = "function Invoke-WebRequest { param([switch]$UseBasicParsing,$Uri,$OutFile) Write-Host ('GET ' + $Uri); throw 'stop' }\n" +
      "function Start-Process { Write-Host 'START' }\n";
    writeFileSync(file, '\ufeff' + stub + guideScript(release) + "\nWrite-Host ('left:' + $env:IEUM_ORIGIN)");
    const run = (at) => spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
      { encoding: 'utf8', timeout: 30000, env: { ...process.env, LOCALAPPDATA: dir, IEUM_ORIGIN: at } }).stdout;
    for (const bad of ['', 'http://a.chatgpt.site', 'https://localhost', "https://a.chatgpt.site'; calc", 'https://a.chatgpt.site/x y', 'https://user@evil.example', 'https://a.example:8443']) {
      const out = run(bad);
      assert.doesNotMatch(out, /GET|START/, bad);
    }
    const out = run(site + '/');
    assert.match(out, /GET https:\/\/github\.com\/Namer-kimhyojin\/ieum-ai-room\/releases\/download\/pc-v[\d.]+\/ieum-connect\.exe/);
    assert.doesNotMatch(out, /START/, '받지 못하면 실행하지 않음');
    assert.match(out, /left:\s*$/, '주소를 창에 남기지 않음');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('설치 명령 · Sites는 설명서 사이트에서, Cloudflare는 자기 협업실에서 받는다', () => {
  assert.equal(poll('sites').connectCommand(site), "$env:IEUM_ORIGIN='" + site + "'; irm '" + guide + "/connect.txt' | iex");
  assert.equal(poll('sites').connectCommand('https://room.example'), null, 'Sites 기본 주소가 아니면 안내하지 않음');
  assert.equal(poll('passkey').connectCommand('https://room.example'), 'irm https://room.example/connect.ps1 | iex');
});

test('협업실 표시 · 모든 답에 X-Ieum이 있어 PC 도구가 문 앞에서 막힌 것과 구분한다', async (t) => {
  const f = fixture(t);
  for (const [path, init] of [['/connect/version'], ['/api/v1/dots/poll'], ['/api/v1/pair/start', { method: 'POST', body: '{}' }], ['/bridge', { method: 'POST', body: '{}' }],
    ['/api/state'], ['/no-such-page'], ['/']]) {
    const r = await worker.fetch(new Request(origin + path, init), f.env);
    assert.equal(r.headers.get('x-ieum'), '1', path + ' ' + r.status);
  }
});

// 2026-12-23: 소스에는 실행 파일이 없어, 개발 환경이 없는 사람이 설치한 협업실은 PC 도구가 통째로 빠졌다.
test('실행 파일 없이 만든 협업실 · 공식 배포본을 받아 설치하고 새 버전도 알린다', async () => {
  const room = 'https://room.example.workers.dev', p = poll('passkey', null);
  assert.equal(p.connectReady(), true);
  assert.equal(p.connectCommand(room), 'irm ' + room + '/connect.ps1 | iex');
  const s = await p.connectInstaller(new URL(room + '/connect.ps1')).text();
  assert.ok(s.includes("$origin = '" + room + "'"));
  assert.ok(s.includes("-Uri ('https://github.com/Namer-kimhyojin/ieum-ai-room/releases/download/" + release.tag + "/' + $f.Name)"));
  for (const [name, sum] of Object.entries(release.files)) assert.ok(s.includes("@{ Name = '" + name + "'; Sha256 = '" + sum + "' }"));
  const v = await p.connectVersionInfo().json();
  assert.deepEqual([v.version, v.files], [release.version, release.files]);
  const cmd = await p.connectBatchFile(new URL(room + '/connect.cmd?for=grok')).text();
  assert.ok(cmd.includes(room + '/connect.ps1?for=grok'));
  assert.match(await p.connectInstaller(new URL(room + '/connect.ps1?for=grok')).text(), /'--role', 'grok'/);
  assert.doesNotMatch(await p.connectInstaller(new URL(room + '/connect.ps1?for=calc')).text(), /calc|--role/);
});

test('설치 파일 · ChatGPT Sites도 두 번 클릭하는 파일을 준다', async () => {
  const p = poll('sites', null), r = p.connectBatchFile(new URL(site + '/connect.cmd?for=duet'));
  assert.equal(r.status, 200);
  const s = await r.text();
  assert.match(s, /^[\x09\x0a\x0d\x20-\x7e]+$/);
  assert.ok(s.includes('set "IEUM_ORIGIN=' + site + '"') && s.includes('set "IEUM_ROLE=duet"'));
  assert.ok(s.includes("irm '" + guide + "/connect.txt' | iex"));
  assert.ok(s.includes('%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'));
});

test('설치 명령 · 막힌 PC에는 까닭과 다른 방법을 한국어로 알린다 (실제 PowerShell)', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-blocked-'));
  try {
    const run = (stub, env = {}) => {
      const file = join(dir, 'c.ps1');
      writeFileSync(file, '\ufeff[Console]::OutputEncoding = [Text.Encoding]::UTF8\n' + stub + '\n' + guideScript({ ...release, files: { 'ieum-connect.exe': 'a'.repeat(64), 'ieum-connect-tray.exe': 'a'.repeat(64) } }));
      return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
        { encoding: 'utf8', timeout: 60000, env: { ...process.env, LOCALAPPDATA: dir, IEUM_ORIGIN: site, ...env } }).stdout;
    };
    const down = "Import-Module Microsoft.PowerShell.Utility\nfunction Start-Sleep {}\nfunction Get-FileHash { @{ Hash = 'a' * 64 } }\nfunction Get-Process {}\n";
    // 두 번 끊겨도 세 번째에 받는다. 실행이 막히면 다른 방법을 알린다.
    const out = run(down + "$global:n = 0\nfunction Invoke-WebRequest { param([switch]$UseBasicParsing,$Uri,$OutFile) $global:n++; if ($global:n -lt 3) { throw 'cut' }; Set-Content -LiteralPath $OutFile 'x' }\nfunction Start-Process { throw 'blocked' }", { IEUM_ROLE: 'grok' });
    assert.equal(out.match(/내려받는 중/g).length, 2);
    assert.match(out, /설치 실패 · 이 PC가 새 프로그램 실행을 막았습니다/);
    assert.doesNotMatch(out, /설치 완료/);
    assert.match(out, /PC 없이/);
    const old = run('$ExecutionContext.SessionState.LanguageMode = "ConstrainedLanguage"');
    assert.match(old, /프로그램 설치를 막아 둔 PC/);
    assert.doesNotMatch(old, /내려받는 중/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
