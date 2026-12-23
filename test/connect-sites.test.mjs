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
const poll = (mode) => new Function('authMode', 'connectFiles', 'oauthIssuer',
  readFileSync('worker/rest-poll.js', 'utf8') + '\n;return { connectCommand };')(mode, { 'ieum-connect.exe': 'a'.repeat(64) }, site);

test('배포 목록 · 두 실행 파일의 버전·태그·해시가 있고 PC 도구 버전과 같다', () => {
  assert.equal(release.version, readFileSync('daemon/Cargo.toml', 'utf8').match(/^version = "([^"]+)"/m)[1]);
  assert.equal(release.tag, 'pc-v' + release.version, '협업실 버전 태그(v1.2.3)와 섞이지 않음');
  assert.deepEqual(Object.keys(release.files), ['ieum-connect.exe', 'ieum-connect-tray.exe']);
  for (const sum of Object.values(release.files)) assert.match(sum, /^[a-f0-9]{64}$/);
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
    for (const bad of ['', 'http://a.chatgpt.site', 'https://evil.example', "https://a.chatgpt.site'; calc", 'https://a.chatgpt.site.evil.example', 'https://a.chatgpt.site/x']) {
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
