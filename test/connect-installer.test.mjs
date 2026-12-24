// PC 연결 도구 설치: `irm <origin>/connect.ps1 | iex` 한 줄 설치 스크립트와 협업 운영의 코드 입력 상자.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { fixture, origin, worker } from './project-fixture.mjs';

const read = (path) => readFileSync(path, 'utf8');
const downloads = 'dist/public/downloads';
const sums = existsSync(downloads + '/ieum-connect.sha256')
  ? read(downloads + '/ieum-connect.sha256').trim().split('\n').map((line) => line.split('  '))
  : null;
// 실행 파일 없이 만든 협업실(대부분, 설치 묶음 포함)은 GitHub에 올린 파일을 쓴다.
const release = JSON.parse(read('shared/connect-release.json'));
const served = sums ?? Object.entries(release.files).map(([name, sum]) => [sum, name]);
// The installer script builder alone, without the rest of the Worker.
const connectScript = new Function('NODE_INSTALL', read('worker/rest-poll.js') + '\n;return connectScript;')(read('shared/node-install.ps1'));
const secret = /(?:ieum_|irp_|iga_|ia_)[a-f0-9]{20,}|Authorization|Bearer/i;

test('connect.ps1 · 로그인 없이 받으며, 이 협업실 주소와 실행 파일 해시만 담는다', async (t) => {
  const f = fixture(t);
  // ChatGPT Sites(IEUM_AUTH 없음)는 정적 내려받기가 없어 항상 안내 스크립트.
  for (const [env, ready] of [[f.env, false], [{ ...f.env, IEUM_AUTH: 'passkey' }, true], [{ ...f.env, IEUM_AUTH: 'access' }, true]]) {
    const r = await worker.fetch(new Request(origin + '/connect.ps1'), env);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'text/plain; charset=utf-8');
    assert.equal(r.headers.get('cache-control'), 'no-store');
    const body = await r.text();
    assert.ok(body.includes('irm ' + origin + '/connect.ps1 | iex'));
    assert.doesNotMatch(body, secret);
    // 관리자 권한, 다른 프로그램 실행, 창 닫기(exit)는 없다.
    assert.doesNotMatch(body, /RunAs|Set-ExecutionPolicy|\bexit\b|iex\s*\(|Invoke-Expression/i);
    if (!ready) {
      assert.match(body, /실행 파일이 아직 배포되지 않았습니다/);
      assert.doesNotMatch(body, /Invoke-WebRequest|Start-Process/);
      continue;
    }
    assert.ok(body.includes("$origin = '" + origin + "'"));
    for (const [sum, name] of served) {
      assert.match(sum, /^[a-f0-9]{64}$/);
      if (sums) assert.equal(createHash('sha256').update(readFileSync(join(downloads, name))).digest('hex'), sum);
      assert.ok(body.includes("@{ Name = '" + name + "'; Sha256 = '" + sum + "' }"), name);
    }
    assert.match(body, /Tls12/);
    if (sums) assert.match(body, /Invoke-WebRequest -UseBasicParsing -Uri \(\$origin \+ '\/downloads\/' \+ \$f\.Name\)/);
    else assert.ok(body.includes('https://github.com/Namer-kimhyojin/ieum-ai-room/releases/download/' + release.tag + '/'));
    assert.match(body, /Join-Path \$env:LOCALAPPDATA 'Programs\\ieum-connect'/);
    assert.match(body, /Get-FileHash -Algorithm SHA256/);
    assert.match(body, /SHA256 불일치/);
    assert.match(body, /Unblock-File/);
    // 켜는 것은 방금 설치한 도구뿐이다: 켜지는지 확인, 트레이 다시 켜기, 되돌린 뒤 다시 켜기, 연결 창
    assert.deepEqual([...body.matchAll(/Start-Process (.+?)(?= -ArgumentList| \}|\r)/g)].map((m) => m[1]),
      ["-FilePath (Join-Path $dir 'ieum-connect.exe')", '-FilePath $tray', '-FilePath $tray', '-FilePath $run']);
    // 설치 프로그램이 되돌리려고 남긴 앞 버전(.keep)도 지운다. 남으면 다음 설치 때 새 버전 자리에 들어간다
    assert.match(body, /Extension -in '\.old', '\.keep' \} \| Remove-Item/);
    // 트레이 exe가 있으면 설치 창(--setup), 없으면 콘솔 마법사
    assert.match(body, /\$tray = Join-Path \$dir 'ieum-connect-tray\.exe'/);
    assert.match(body, /if \(Test-Path -LiteralPath \$tray\) \{ \$run = \$tray; \$runArgs = @\('--setup', '--origin', \$origin\) \}/);
    assert.match(body, /else \{ \$run = Join-Path \$dir 'ieum-connect\.exe'; \$runArgs = @\('setup', '--origin', \$origin\) \}/);
    assert.match(body, /Start-Process -FilePath \$run -ArgumentList \$runArgs/);
  }
  // ChatGPT Sites는 내려받기가 없으므로 화면에도 설치 명령을 보이지 않는다.
  const rest = (await f.api('/api/automation', { action: 'overview' })).rest;
  assert.equal(rest.length, 6);
  assert.ok(rest.every((r) => r.connect_ready === false));
  // 앱 경로는 그대로 Worker가 처리한다.
  assert.equal((await worker.fetch(new Request(origin + '/connect.ps1', { method: 'POST' }), f.env)).status, 404);
});

test('PC 도구 업데이트 · 버전 조회는 공개·DB 없이, 업데이트 스크립트는 설치 창 없이 트레이만 다시 켠다', async (t) => {
  const f = fixture(t);
  const env = { ...f.env, IEUM_AUTH: 'passkey' };
  const r = await worker.fetch(new Request(origin + '/connect/version'), env);
  assert.equal(r.status, 200);
  const v = await r.json();
  assert.match(v.version, /^\d+\.\d+\.\d+$/);
  if (!sums) assert.equal(v.version, release.version);
  for (const [sum, name] of served) assert.equal(v.files[name], sum);
  assert.doesNotMatch(JSON.stringify(v), secret);
  // ChatGPT Sites는 내려받기가 없으니 버전도 없다
  assert.equal((await (await worker.fetch(new Request(origin + '/connect/version'), f.env)).json()).version, null);
  const sha = 'b'.repeat(64);
  const files = { 'ieum-connect.exe': sha, 'ieum-connect-tray.exe': sha };
  const up = connectScript('https://ieum.example.workers.dev', files, true);
  assert.match(up, /PC 연결 도구 업데이트/);
  assert.match(up, /SHA256 불일치/);
  assert.match(up, /if \(-not \$hadTray\) \{ Start-Process -FilePath \$tray \}/);
  assert.doesNotMatch(up, /--setup/);
  assert.match(connectScript('https://ieum.example.workers.dev', files), /'--setup'/);
});

test('connect.ps1 · 실행 파일이 없거나 해시·주소가 이상하면 설치 대신 안내만 한다', () => {
  const sha = 'a'.repeat(64);
  const good = connectScript('https://ieum.example.workers.dev', { 'ieum-connect.exe': sha });
  assert.match(good, /Invoke-WebRequest/);
  assert.doesNotMatch(good, /ieum-connect-tray\.exe/);
  const both = connectScript('http://localhost:8787', { 'ieum-connect.exe': sha, 'ieum-connect-tray.exe': 'b'.repeat(64) });
  assert.match(both, /ieum-connect-tray\.exe'; Sha256 = 'b{64}'/);
  for (const [at, files] of [
    ['https://ieum.example.workers.dev', null],
    ['https://ieum.example.workers.dev', {}],
    ['https://ieum.example.workers.dev', { 'ieum-connect-tray.exe': sha }],
    ['https://ieum.example.workers.dev', { 'ieum-connect.exe': 'not-a-hash' }],
    ["https://x.example/'; Remove-Item C:\\", { 'ieum-connect.exe': sha }],
  ]) {
    const body = connectScript(at, files);
    assert.match(body, /실행 파일이 아직 배포되지 않았습니다/);
    assert.doesNotMatch(body, /Invoke-WebRequest|Start-Process|Remove-Item/);
  }
});

test('connect.ps1 · PowerShell 7에서 이어 켜져도 Windows PowerShell이 Get-FileHash를 찾는다', { skip: process.platform !== 'win32' }, () => {
  const sha = 'a'.repeat(64), files = { 'ieum-connect.exe': sha };
  const scripts = [connectScript('https://ieum.example.workers.dev', files, true), connectScript('https://ieum.example.workers.dev', files, false, { role: 'muse', cli: 'muse' }, '0.11.1')];
  const dir = mkdtempSync(join(tmpdir(), 'ieum-ps7-'));
  try {
    // PowerShell 7.5의 부품 목록과 같은 모양: 5.1이 읽으면 irm·iex는 되지만 Get-FileHash만 사라진다
    const seven = join(dir, 'PowerShell', '7', 'Modules'), mod = join(seven, 'Microsoft.PowerShell.Utility');
    mkdirSync(mod, { recursive: true });
    writeFileSync(join(mod, 'Microsoft.PowerShell.Utility.psd1'), "@{ GUID='1DA87E53-152B-403E-98DC-74D7B4D63D59'; ModuleVersion='7.0.0.0'; CompatiblePSEditions=@('Core'); PowerShellVersion='3.0'; CmdletsToExport=@('Invoke-Expression','Invoke-RestMethod','Get-FileHash'); FunctionsToExport=@(); NestedModules=@('Microsoft.PowerShell.Commands.Utility.dll') }");
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => k.toLowerCase() !== 'psmodulepath'));
    env.PSModulePath = seven + ';' + join(process.env.SystemRoot, 'System32\\WindowsPowerShell\\v1.0\\Modules');
    const run = (line) => {
      const body = ('& {\n' + line + '\n(Get-FileHash $env:SystemRoot\\win.ini).Algorithm\npowershell -NoProfile -Command "(Get-FileHash $env:SystemRoot\\win.ini).Algorithm"\n}').replaceAll("'", "''");
      return spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', "'" + body + "' | iex"], { env, encoding: 'utf8', timeout: 60000, windowsHide: true }).stdout.trim();
    };
    assert.equal(run(''), '', '대비가 없으면 실패하는 환경인지 확인');
    for (const body of scripts) {
      const line = body.split('\r\n').find((l) => l.includes('PSModulePath')) || '';
      assert.equal(run(line).replace(/\s+/g, ' '), 'SHA256 SHA256');
      assert.ok(body.indexOf(line) < body.search(/Get-FileHash|powershell -NoProfile/));
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('connect.ps1 · 둥근 따옴표가 없어 PowerShell 작은따옴표 문자열이 끊기지 않는다', () => {
  // PowerShell은 ‘ ’ ‚ ‛ 를 작은따옴표로, “ ” „ 를 큰따옴표로 취급한다.
  const sha = 'a'.repeat(64);
  for (const body of [
    connectScript('https://ieum.example.workers.dev', null),
    connectScript('https://ieum.example.workers.dev', { 'ieum-connect.exe': sha, 'ieum-connect-tray.exe': sha }),
    connectScript('bad origin', null),
  ]) assert.doesNotMatch(body, /[\u2018\u2019\u201a\u201b\u201c\u201d\u201e]/);
  assert.match(connectScript('https://ieum.example.workers.dev', null), /\[앱 자체 방식\]/);
});

test('비서별 배치 파일 · 없는 CLI는 공식 방법으로 설치하고 로그인까지 한 뒤 연결한다', () => {
  const sha = 'a'.repeat(64);
  const made = (role, cli) => connectScript('https://ieum.example.workers.dev', { 'ieum-connect.exe': sha }, false, { role, cli }, '1.0.0');
  for (const [role, cli, install, login] of [
    ['duet', 'claude', 'install -g \'@anthropic-ai/claude-code\'', "@('auth', 'login')"],
    ['dots', 'codex', 'install -g \'@openai/codex\'', "@('login')"],
    ['gemini', 'agy', 'irm https://antigravity.google/cli/install.ps1 | iex', "@('login')"],
    ['grok', 'grok', 'irm https://x.ai/cli/unified/install.ps1 | iex', "@('login')"],
    ['muse', 'muse', 'irm https://dev.meta.ai/install.ps1 | iex', '@()'],
  ]) {
    const body = made(role, cli);
    assert.ok(body.includes(install) && body.includes('& $tool.Source ' + login), cli);
    assert.ok(body.indexOf(install) < body.indexOf('& $tool.Source ' + login) && body.indexOf('② 로그인') < body.indexOf("--cli '" + role + '=' + cli), cli);
    assert.doesNotMatch(body, /undefined|[\u2018\u2019\u201a\u201b\u201c\u201d\u201e]/, cli);
    assert.equal(/\(유료\)/.test(body), cli === 'grok' || cli === 'muse', cli);
    // Node.js: 공식 압축본을 먼저, winget은 약관 질문에 멈추지 않게(0x8a150042) 답을 붙여서만
    const npm = body.includes('install -g');
    assert.equal(body.includes("Install-IeumNode 'https://nodejs.org/dist'"), npm, cli);
    for (const line of body.split(/\r?\n/).filter((l) => l.includes('winget install')))
      assert.match(line, /--source winget --accept-source-agreements --accept-package-agreements/);
    assert.equal(body.includes('winget install'), npm, cli);
    if (process.platform !== 'win32') continue;
    // PowerShell 5.1로 문법만 확인 (실행하지 않음)
    const r = spawnSync('powershell', ['-NoProfile', '-Command',
      '$e=$null; $s=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())); $null=[Management.Automation.Language.Parser]::ParseInput($s,[ref]$null,[ref]$e); $e.Count'],
    { input: Buffer.from(body).toString('base64'), encoding: 'utf8', timeout: 60000, windowsHide: true });
    assert.equal(r.stdout.trim(), '0', cli + r.stderr);
  }
});

// 내려받기와 실행만 가짜로 바꾸고 파일 바꾸기는 실제 PowerShell로 한다. before: 이미 설치된 파일
const ps = process.platform !== 'win32' ? { skip: true } : {};
const both = ['ieum-connect.exe', 'ieum-connect-tray.exe'];
const pair = Object.fromEntries(both.map((n) => [n, 'a'.repeat(64)]));
// 실제 프로그램은 내용 대신 해시로 견준다
const seen = (b) => (b.length > 200 ? createHash('sha256').update(b).digest('hex') : b.toString());
function playInstall(script, before, stub = '', { config = true, ...env } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ieum-swap-')), dir = join(home, 'Programs', 'ieum-connect');
  try {
    mkdirSync(dir, { recursive: true });
    for (const [n, body] of Object.entries(before)) writeFileSync(join(dir, n), body);
    const file = join(home, 'c.ps1');
    mkdirSync(join(home, 'ieum-connect'));
    if (config) writeFileSync(join(home, 'ieum-connect', 'config.toml'), '');
    writeFileSync(file, '\ufeff' + [
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8',
      'Import-Module Microsoft.PowerShell.Utility',
      "$dir0 = Join-Path $env:LOCALAPPDATA 'Programs\\ieum-connect'",
      'function Start-Sleep {}', 'function Stop-Process {}', 'function Wait-Process {}',
      "function Get-FileHash { @{ Hash = 'a' * 64 } }",
      "function Invoke-WebRequest { param([switch]$UseBasicParsing,$Uri,$OutFile) Write-Host ('GET ' + $Uri); [IO.File]::WriteAllText($OutFile, 'new') }",
      "function Start-Process { param($FilePath,$ArgumentList) Write-Host ('RUN ' + (Split-Path -Leaf $FilePath) + ' ' + $ArgumentList + ' <' + (Get-Content -LiteralPath $FilePath -TotalCount 1) + '>') }",
      "function Get-Process { if (Test-Path (Join-Path $dir0 'ieum-connect-tray.exe')) { @{ Path = (Join-Path $dir0 'ieum-connect-tray.exe'); ProcessName = 'ieum-connect-tray' } } }",
      stub, script].join('\n'));
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
      { encoding: 'utf8', timeout: 60000, windowsHide: true, env: { ...process.env, LOCALAPPDATA: home, APPDATA: home, ...env } });
    // 새 프로그램이 켜지는지 보는 실행(--version)은 빼고 적는다
    const runs = (r.stdout.match(/^RUN .*$/gm) || []).map((l) => l.trim()).filter((l) => !l.includes('--version'));
    return { out: r.stdout + r.stderr, runs, files: Object.fromEntries(readdirSync(dir).sort().map((n) => [n, seen(readFileSync(join(dir, n)))])) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
const at = 'https://ieum.example.workers.dev';
// 비서별 설치에서 AI 프로그램 설치·로그인(이 컴퓨터를 건드린다)과 마지막 설정 마법사는 빼고 파일 바꾸기만 본다
const forOne = (files, version) => {
  const src = read('worker/rest-poll.js'), cli = '...(pick ? [...connectCliSteps(pick.cli)] : []),';
  assert.equal(src.split(cli).length, 2);
  const s = new Function('NODE_INSTALL', src.replace(cli, '') + '\n;return connectScript;')('')(at, files, false, { role: 'muse', cli: 'muse' }, version);
  const wizard = /^ {2}& \(Join-Path \$dir 'ieum-connect\.exe'\) setup .*$/m;
  assert.match(s, wizard);
  return s.replace(wizard, "  Write-Host 'RUN setup'");
};
const kinds = () => [
  ['업데이트', connectScript(at, pair, true, null, '0.13.0')],
  ['설치', connectScript(at, pair, false, null, '0.13.0')],
  ['비서별', forOne(pair, '0.13.0')],
  ['설명서', connectScript(null, pair, false, null, '0.13.0', 'https://github.example/pc-v0.13.0/')],
];

test('connect.ps1 · 파일을 바꾸다 실패하면 두 파일 모두 앞 버전으로 되돌리고 도구를 다시 켠다', ps, () => {
  const before = Object.fromEntries(both.map((n) => [n, 'old ' + n]));
  for (const [kind, script] of kinds()) {
    const env = { IEUM_ORIGIN: at };
    // 다른 프로그램이 두 번째 파일을 붙잡고 있어 바꿀 수 없음
    const held = playInstall(script, before, "$held = [IO.File]::Open((Join-Path $dir0 'ieum-connect-tray.exe'), 'Open', 'Read', 'Read')", env);
    assert.deepEqual(held.files, before, kind + '\n' + held.out);
    assert.match(held.out, /설치 실패/, kind);
    assert.match(held.out, /쓰던 버전은 그대로/, kind);
    assert.match(held.out, /설치 실패 · ieum-connect-tray\.exe/, kind);
    assert.deepEqual(held.runs, ['RUN ieum-connect-tray.exe  <old ieum-connect-tray.exe>'], kind + '\n' + held.out);
    // 백신이 새 프로그램 실행을 막음
    const blocked = playInstall(script, before,
      "function Start-Process { param($FilePath,$ArgumentList) $w = [IO.File]::ReadAllText($FilePath); if ($w -eq 'new') { throw 'blocked' }; Write-Host ('RUN ' + $w) }", env);
    assert.deepEqual(blocked.files, before, kind + '\n' + blocked.out);
    assert.match(blocked.out, /설치 실패 · 이 PC가 새 프로그램 실행을 막았습니다/, kind);
    assert.deepEqual(blocked.runs, ['RUN old ieum-connect-tray.exe'], kind + '\n' + blocked.out);
    // 트레이를 꺼 두었어도 새 프로그램이 막히면 되돌린다. 쓰던 버전을 먼저 지우지 않는다
    const off = playInstall(script, before, "function Get-Process {}\nfunction Start-Process { throw 'blocked' }", env);
    assert.deepEqual(off.files, before, kind + '\n' + off.out);
    assert.match(off.out, /실행을 막았습니다[\s\S]*쓰던 버전은 그대로/, kind);
    assert.doesNotMatch(off.out, /설치 완료/, kind);
    // 켜지기는 하는데 바로 끝나 버리는 경우(백신이 끄거나 파일이 상함)도 같다
    const dies = playInstall(script, before, "function Get-Process {}\nfunction Start-Process { @{ ExitCode = 5 } }", env);
    assert.deepEqual(dies.files, before, kind + '\n' + dies.out);
    // 첫 번째 파일이 막히면 그 파일 이름을 알린다
    const first = playInstall(script, before, "$held = [IO.File]::Open((Join-Path $dir0 'ieum-connect.exe'), 'Open', 'Read', 'Read')", env);
    assert.deepEqual(first.files, before, kind + '\n' + first.out);
    assert.match(first.out, /설치 실패 · ieum-connect\.exe/, kind);
    // 잠깐 붙잡혔다 풀리면 그대로 이어서 끝낸다
    const late = playInstall(script, before,
      "$global:held = [IO.File]::Open((Join-Path $dir0 'ieum-connect-tray.exe'), 'Open', 'Read', 'Read')\nfunction Start-Sleep { $global:held.Dispose() }", env);
    assert.deepEqual(late.files, Object.fromEntries(both.map((n) => [n, 'new'])), kind + '\n' + late.out);
    assert.match(late.out, /설치 완료/, kind);
  }
  // 처음 설치하다 실패한 경우에는 '쓰던 버전'이 없다
  for (const stub of ["function Move-Item { throw 'held' }", "function Start-Process { throw 'blocked' }"]) {
    const first = playInstall(kinds()[1][1], {}, stub);
    assert.match(first.out, /설치 실패[\s\S]*PC 없이 쓰는 방법/);
    assert.doesNotMatch(first.out, /쓰던 버전/);
    assert.deepEqual(first.files, {}, '반만 설치된 채로 남지 않음');
  }
  // 처음 설치하다 연결 창이 가려져 설치 파일을 한 번 더 연 경우: 설정이 없으니 오류 표시만 뜨는 트레이를 켜지 않는다
  for (const [kind, script] of kinds().filter(([k]) => k === '설치' || k === '설명서'))
    assert.deepEqual(playInstall(script, before, '', { IEUM_ORIGIN: at, config: false }).runs, ['RUN ieum-connect-tray.exe --setup --origin ' + at + ' <new>'], kind);
});

test('connect.ps1 · 더 새 버전이 설치되어 있으면 예전 버전으로 되돌리지 않는다', ps, () => {
  // PING.EXE: 버전 정보가 이음보다 큰(10.x) 실제 프로그램
  const ping = readFileSync(join(process.env.SystemRoot, 'System32', 'PING.EXE'));
  const newer = Object.fromEntries(both.map((n) => [n, ping])), kept = Object.fromEntries(both.map((n) => [n, seen(ping)]));
  const quiet = "function Start-Process { param($FilePath,$ArgumentList) Write-Host ('RUN ' + (Split-Path -Leaf $FilePath) + ' ' + $ArgumentList) }";
  for (const [kind, script] of kinds()) {
    const r = playInstall(script, newer, quiet, { IEUM_ORIGIN: at });
    assert.deepEqual(r.files, kept, kind + '\n' + r.out);
    assert.doesNotMatch(r.out, /GET|멈추고/, kind);
    assert.match(r.out, /이미 최신 · v10\./, kind);
    assert.match(r.out, /^RUN /m, kind + ': 연결 창은 그대로 연다');
    // 한쪽만 새 버전이면(바꾸다 꺼진 경우) 둘을 같은 버전으로 맞춘다
    const mixed = playInstall(script, { ...newer, 'ieum-connect-tray.exe': 'old' }, quiet, { IEUM_ORIGIN: at });
    assert.deepEqual(mixed.files, Object.fromEntries(both.map((n) => [n, 'new'])), kind + '\n' + mixed.out);
  }
  // 같은 버전: 비서별 설치는 내용까지 같을 때만 건너뛰고, 설치 파일은 고치는 데도 쓰이므로 늘 다시 깐다
  const v = spawnSync('powershell.exe', ['-NoProfile', '-Command', "$v = (Get-Item $env:SystemRoot\\System32\\PING.EXE).VersionInfo; '{0}.{1}.{2}' -f $v.FileMajorPart, $v.FileMinorPart, $v.FileBuildPart"],
    { encoding: 'utf8', timeout: 60000, windowsHide: true }).stdout.trim();
  const one = forOne(pair, v);
  assert.match(playInstall(one, newer, quiet).out, /이미 최신/);
  const other = forOne({ ...pair, 'ieum-connect-tray.exe': 'b'.repeat(64) }, v);
  assert.match(playInstall(other, newer, quiet).out, /GET /);
  assert.match(playInstall(connectScript(at, pair, false, null, v), newer, quiet).out, /GET /);
});

test('정적 내려받기 · setup 마법사가 없는 실행 파일은 배포하지 않는다', () => {
  const build = read('scripts/build.mjs');
  assert.match(build, /\['setup', '--help'\]/);
  assert.match(build, /!connectWizard\(source\)/);
  const exe = join(downloads, 'ieum-connect.exe');
  if (!existsSync(exe) || process.platform !== 'win32') return;
  // 배포본은 `setup --origin`을 받아야 한다(connect.ps1이 그대로 실행). 임시 프로필로 도움말만 확인.
  // 새 PC에 없는 Visual C++ 부품을 찾으면 켜지지 않는다.
  assert.doesNotMatch(readFileSync(exe, 'latin1'), /vcruntime140/i);
  const home = mkdtempSync(join(tmpdir(), 'ieum-connect-test-'));
  try {
    const r = spawnSync(exe, ['setup', '--help'], { encoding: 'utf8', timeout: 20000, windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home } });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /--origin/);
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('정적 내려받기 · dist/public 에는 /downloads/ 파일만 있어 앱 경로를 가리지 않는다', () => {
  if (existsSync('wrangler.toml')) assert.match(read('wrangler.toml'), /^\[assets\]\ndirectory = "dist\/public"$/m);
  if (!existsSync('dist/public')) return;
  const walk = (dir) => readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name).replaceAll('\\', '/')]));
  const files = walk('dist/public');
  assert.ok(files.every((p) => /^dist\/public\/downloads\/ieum-connect(-tray\.exe|\.exe|\.sha256)$/.test(p)), files.join());
  // 내려받기가 있으면 본 실행 파일이 먼저이고, 해시 목록과 파일이 정확히 일치한다(Sites 설치본은 실행 파일 없음).
  if (existsSync('ieum-install.json')) assert.equal(sums, null);
  if (sums) {
    assert.equal(sums[0][1], 'ieum-connect.exe');
    assert.deepEqual(files.filter((p) => p.endsWith('.exe')).map((p) => p.split('/').pop()).sort(), sums.map(([, n]) => n).sort());
  }
});

// --- 협업 운영 화면: PC 한 대에 하나의 코드 입력 상자 ---
const src = [
  'const GUIDE=' + read('shared/guide.json') + ',PROMPTS=' + read('ui/prompts.json') + ';',
  'const liveHub = { reset() {}, page: () => "", enter() {}, dotsControls: () => "", guidanceControls: () => "" }; const autonomy = { panel: () => "", enter() {}, reset() {}, duetControls: () => "" };',
  read('ui/automation.js'),
  read('ui/app.js'),
].join('\n;\n');
const clock = 100_000;
async function room({ ready = true, guide = null } = {}) {
  const agents = ['pickle', 'duet', 'muse', 'dots'].map((role) => ({
    role, connected: true,
    monitor: { interval_minutes: 0, external_confirmed: false, next_check: null, overdue: false, last_check: null, configured_at: null, prompt: '' },
    activity: { last_integrated: null, last_job: null, last_debate: null, cadence: { total: 0, matched: 0, started_at: clock }, history: [] },
  }));
  const rest = ['pickle', 'muse', 'dots', 'duet'].map((role) => ({
    role, url: 'https://example.test/api/v1/' + role + '/poll', prompt: '', polls: role === 'dots' ? 3 : 0,
    revision: role === 'dots' ? 'r1' : null, issued_at: null, last_test: null,
    last_poll: role === 'dots' ? clock - 60 : null, previous_poll: null, last_ready: role === 'dots' ? 0 : null,
    native: { last_poll: null, previous_poll: null, last_test: null, polls: 0, last_ready: null },
    connect_ready: ready, connect_guide: guide,
  }));
  const state = { role: 'owner', jobs: [], agents, compose_workspace: 'a' };
  const calls = [], nodes = new Map(), toasts = [], handlers = {};
  const node = (id) => {
    if (!nodes.has(id))
      nodes.set(id, {
        innerHTML: '', outerHTML: '', dataset: {}, open: false, hidden: true,
        addEventListener() {}, removeAttribute() {}, setAttribute() {}, focus() {}, scrollIntoView() {},
        showModal() { this.open = true; }, close() { this.open = false; },
      });
    return nodes.get(id);
  };
  // 닷츠만 PC 연결 도구로 보고 중인 PC 한 대 (devices 계약: device·host·version·roles·cli·paused·last_seen·country·runs·pending).
  const devices = [{ device: 'a'.repeat(32), host: 'DESKTOP-1', version: '0.3.0', roles: ['dots'], cli: { dots: 'codex' },
    paused: false, last_seen: clock - 60, country: 'KR', runs: [], pending: [] }];
  const b = { calls, node, toasts, devices, peek: { roles: ['pickle', 'dots'], mcp: true, host: 'DESKTOP-<ABC>', created: clock,
    from: { country: 'KR', org: 'Example <Net>', asn: 1, at: clock }, here: { country: 'KR' }, country_mismatch: false } };
  const ctx = {
    crypto, URLSearchParams, Response,
    location: new URL('/room#operations', 'https://example.test'),
    document: {
      querySelector: (s) => (s.includes(':focus') ? null : node(s)),
      querySelectorAll: () => [],
      addEventListener(k, fn) {
        handlers[k] = fn;
      },
    },
    window: { addEventListener() {} },
    setInterval() {}, clearTimeout() {}, setTimeout() {},
    fetch: async (path, options) => {
      if (path === '/api/state') return Response.json(state);
      const body = JSON.parse(options.body);
      calls.push({ path, ...body });
      if (path === '/api/autorun') return Response.json({ roles: {} });
      if (path === '/api/devices') return Response.json({ devices: b.devices || [] });
      if (path === '/api/automation') return Response.json({ agents, now: clock, items: [], rest });
      if (path === '/api/pairpeek')
        return body.code === 'ABCD-2345' ? Response.json(b.peek) : Response.json({ error: '확인 코드가 없거나 만료됐습니다.' }, { status: 404 });
      if (path === '/api/pairconnect') return Response.json({ ok: true, role: body.roles[0], roles: body.roles, mcp: body.mcp });
      throw Error('unexpected ' + path);
    },
  };
  await runInNewContext(src, ctx);
  ctx.toast = (text) => toasts.push(text);
  b.html = () => node('#automation').outerHTML || node('#root').innerHTML;
  b.click = (value, extra = {}) => ctx.click({ dataset: { action: 'automation-op', value, ...extra }, setAttribute() {} });
  b.type = (id, ac, value, extra = {}) => {
    const el = node(id);
    el.dataset = { ac, ...extra };
    el.closest = () => true;
    el.value = value;
    if (typeof value === 'boolean') el.checked = value;
    handlers.input({ target: el });
  };
  return b;
}

test('협업 운영 · 설치 한 줄, PC 전체에 코드 입력 하나, 역할별 상태와 접힌 수동 설정', async () => {
  const b = await room();
  const html = b.html();
  assert.match(html, /id="ops-pc"/);
  assert.ok(html.includes('irm https://example.test/connect.ps1 | iex'));
  assert.match(html, /href="\/downloads\/ieum-connect\.exe"/);
  assert.match(html, /추가 정보 → 실행/);
  // 입력 상자는 하나뿐이고, 역할별 코드 입력란은 없다.
  assert.equal(html.match(/data-ac="paircode"/g).length, 1);
  assert.doesNotMatch(html, /ac-pair-code-(pickle|duet|muse|dots)/);
  // PC 연결 도구는 선택 사항: 비서 카드와 앱 기본 방식 뒤, 맨 끝에 접힌 채로 둔다.
  assert.ok(html.indexOf('id="ops-pc"') > html.indexOf('id="ac-agents"'));
  assert.ok(html.indexOf('id="ops-way-app"') < html.indexOf('id="ops-way-pc"'));
  assert.match(html, /<details class="ops-way" data-way="pc" data-panel="ops-way-pc" id="ops-way-pc" >/);
  for (const k of ['pickle', 'duet', 'muse', 'dots']) assert.match(html, new RegExp('id="ac-pc-role-' + k + '"'));
  assert.match(html, /id="ac-pc-role-dots"[\s\S]*?조회 중/);
  assert.match(html, /id="ac-pc-role-pickle"[\s\S]*?미연결/);
  // 수동 설정은 접혀 있고 계약 B의 이름·주소를 쓴다.
  assert.match(html, /<details class="ops-pc-manual"[^>]*>\s*<summary>직접 설정<\/summary>/);
  assert.ok(html.includes('codex mcp add ieum_dots --url https://example.test/bridge --bearer-token-env-var IEUM_DOTS_MCP_KEY'));
  // 키 값은 설정 파일에 남기지 않고 환경 변수 참조만 등록한다(마법사와 같은 항목).
  assert.ok(html.includes("claude mcp add --transport http --scope user ieum-duet https://example.test/bridge --header &#39;Authorization: Bearer ${IEUM_DUET_MCP_KEY}&#39;"));
  // 뮤즈 기본 도구는 agy: 연결 설정 파일은 PC 연결 도구가 만든다.
  assert.ok(html.includes('ieum-connect setup --roles muse --cli muse=agy'));
  // 그록·뮤즈 본래 도구도 고를 수 있고 유료임을 알린다.
  assert.match(html, /<option value="grok" >Grok Build \(grok · 유료\)<\/option>/);
  assert.match(html, /<option value="muse" >Muse Code \(muse · 유료\)<\/option>/);
  // 하나씩 실행 대신 PC 연결 도구에서 바로 실행하는 방법과 배치 파일을 먼저 보여 준다.
  assert.match(html, /<b>바로 실행<\/b>[\s\S]*?트레이 아이콘/);
  assert.match(html, /href="\/connect\.cmd\?role=dots&amp;cli=codex" download="ieum-connect-dots\.cmd"/);
  assert.ok(html.indexOf('바로 실행</b>') < html.indexOf('명령어 하나씩 실행'));
  assert.doesNotMatch(html, /gemini mcp add --|MCP 키&gt;|Bearer &lt;|Bearer ieum_/);
  assert.match(html, /키 값은 붙여 넣지 않음/);
  assert.ok(html.includes('mcp__ieum-duet'));
  // 예전 PC 도구가 안내하는 경로(역할 카드)에서도 코드 입력 위치를 알려 준다.
  if (html.includes('id="ac-connector-dots"')) assert.match(html, /id="ac-connector-dots"[\s\S]*?② 코드 입력[\s\S]*?PC 연결 도구로 이동/);
});

test('협업 운영 · 실행 파일을 배포하지 않는 협업실은 설치 명령 대신 앱 자체 방식을 안내한다', async () => {
  const b = await room({ ready: false });
  const html = b.html();
  assert.match(html, /id="ops-pc"/);
  assert.doesNotMatch(html, /connect\.ps1|\/downloads\/ieum-connect\.exe|id="ops-pc-install"/);
  assert.match(html, /설치 파일을 준비하지 못했습니다[\s\S]*협업 운영 → 업데이트/);
  assert.match(html, /앱 기본 방식/);
  // 코드 입력과 역할별 상태는 그대로(다른 곳에서 받은 PC 도구도 연결 가능).
  assert.equal(html.match(/data-ac="paircode"/g).length, 1);
});

test('협업 운영 · ChatGPT Sites는 설명서 사이트에서 받는 명령과 출입 열쇠 안내를 보여 준다', async () => {
  const cmd = "$env:IEUM_ORIGIN='https://site.example'; irm 'https://namer-kimhyojin.github.io/ieum-ai-room/connect.txt' | iex";
  const html = (await room({ ready: false, guide: cmd })).html();
  assert.ok(html.includes('id="ops-pc-install">' + cmd.replaceAll("'", '&#39;') + '<'), html.match(/ops-pc-install">[^<]*/)?.[0]);
  assert.match(html, /사이트 출입 열쇠/);
  // AI 도구는 출입 열쇠를 보낼 수 없으므로 직접 등록하는 명령 대신 PC 연결 도구가 등록하게 한다.
  assert.doesNotMatch(html, /mcp add/);
  assert.match(html, /id="ac-cli-dots-mcp">ieum-connect setup --roles dots --cli dots=codex</);
  assert.match(html, /협업실 화면이나 채팅에는 열쇠를 다시 적지 마세요/);
  assert.doesNotMatch(html, /배포하지 않습니다|\/connect\.cmd|\/downloads\/ieum-connect\.exe/);
});

test('협업 운영 · 승인하면 다른 PC의 연결이 끊기는 비서는 체크 칸 옆에 미리 알린다', async () => {
  const b = await room();
  b.peek = { ...b.peek, replaces: [{ role: 'dots', host: 'OFFICE-<PC>' }, { role: 'owner', host: 'X' }] };
  b.type('#ac-pair-code', 'paircode', 'ABCD-2345');
  await b.click('pair-peek');
  const html = b.html();
  assert.match(html, /data-role="dots" checked>\s*닷츠[^]*?승인하면 OFFICE-&lt;PC&gt;의 닷츠 연결은 끊깁니다/);
  assert.equal(html.match(/연결은 끊깁니다/g).length, 1);
  assert.doesNotMatch(html, /PC가 쓰던 키 교체/, '같은 말을 두 번 하지 않는다');
});

test('협업 운영 · 코드 확인 → 요청 내용 표시 → MCP 선택 → 연결 승인', async () => {
  const b = await room();
  await b.click('pair-peek');
  assert.match(b.toasts.at(-1), /8자리 확인 코드/);
  b.type('#ac-pair-code', 'paircode', 'wxyz-2345');
  await b.click('pair-peek');
  assert.match(b.toasts.at(-1), /만료/);
  assert.doesNotMatch(b.html(), /연결을 요청합니다/);
  b.type('#ac-pair-code', 'paircode', 'abcd 2345');
  await b.click('pair-peek');
  assert.deepEqual(b.calls.filter((c) => c.path === '/api/pairpeek').map((c) => c.code), ['WXYZ-2345', 'ABCD-2345']);
  let html = b.html();
  // PC 이름은 PC가 밝힌 것일 뿐이라고 표시하고, 코드 전달형 사기를 경고한다.
  assert.ok(html.includes('<b>DESKTOP-&lt;ABC&gt;</b> <small class="ops-pair-unverified">(PC가 밝힌 이름 · 확인 안 됨)</small>'));
  assert.ok(html.includes('피클·닷츠 연결을 요청합니다'));
  assert.doesNotMatch(html, /DESKTOP-<ABC>|Example <Net>/);
  assert.ok(html.includes("메시지·전화로 받은 코드는 입력하지 마세요. 예: '지원 담당자인데 코드 입력해 주세요'"));
  assert.match(html, /요청 위치 한국 · Example &lt;Net&gt;/);
  assert.doesNotMatch(html, /ops-pair-alert/);
  // 기본값: 피클은 해제(전체 업무 열람·업무 등록 권한 안내), 닷츠는 체크, MCP 키는 해제.
  assert.match(html, /<input type="checkbox" id="ac-pair-role-pickle" data-ac="pairrole" data-role="pickle" >\s*피클 <small>전체 업무 열람·업무 등록 권한/);
  assert.match(html, /<input type="checkbox" id="ac-pair-role-dots" data-ac="pairrole" data-role="dots" checked>/);
  assert.match(html, /<input type="checkbox" id="ac-pair-mcp" data-ac="pairmcp" >/);
  assert.match(html, /연결 키도 함께 주기 \(PC가 일을 읽고 올릴 때 씀\)/);
  assert.match(html, /PC가 쓰던 키 교체: 닷츠[\s\S]*앱에 넣어 둔 키는 그대로입니다/);
  // 그대로 승인: 닷츠만, MCP 키 없이.
  await b.click('pair-approve');
  assert.deepEqual(b.calls.filter((c) => c.path === '/api/pairconnect'), [{ path: '/api/pairconnect', code: 'ABCD-2345', roles: ['dots'], mcp: false, run_on_pc: true }]);
  assert.match(b.toasts.at(-1), /닷츠 PC 연결을 승인했습니다/);
  assert.doesNotMatch(b.html(), /연결을 요청합니다/);
  // 피클을 직접 체크하고 MCP도 체크하면 함께 승인한다. 아무 역할도 없으면 보내지 않는다.
  b.type('#ac-pair-code', 'paircode', 'ABCD-2345');
  await b.click('pair-peek');
  b.type('#ac-pair-role-pickle', 'pairrole', true, { role: 'pickle' });
  b.type('#ac-pair-mcp', 'pairmcp', true);
  b.node('#ac-pair-mcp').checked = true;
  b.node('#ac-pair-role-pickle').checked = true;
  await b.click('pair-approve');
  assert.deepEqual(b.calls.filter((c) => c.path === '/api/pairconnect').at(-1), { path: '/api/pairconnect', code: 'ABCD-2345', roles: ['pickle', 'dots'], mcp: true, run_on_pc: true });
  b.node('#ac-pair-role-pickle').checked = undefined;
  b.node('#ac-pair-mcp').checked = undefined;
  b.type('#ac-pair-code', 'paircode', 'ABCD-2345');
  await b.click('pair-peek');
  b.node('#ac-pair-role-dots').checked = false;
  const before = b.calls.filter((c) => c.path === '/api/pairconnect').length;
  await b.click('pair-approve');
  assert.equal(b.calls.filter((c) => c.path === '/api/pairconnect').length, before);
  assert.match(b.toasts.at(-1), /하나 이상 체크/);
  b.node('#ac-pair-role-dots').checked = undefined;
  await b.click('pair-cancel');
  // 다른 나라에서 온 요청은 빨간 경고: "요청 위치 미국 · 지금 브라우저 한국".
  b.peek = { ...b.peek, from: { country: 'US', org: '', asn: null, at: clock }, country_mismatch: true };
  b.type('#ac-pair-code', 'paircode', 'ABCD-2345');
  await b.click('pair-peek');
  assert.match(b.html(), /class="ops-pair-alert" role="alert"><b>요청 위치 미국 · 지금 브라우저 한국<\/b>/);
  await b.click('pair-cancel');
  // PC가 MCP를 요청하지 않으면 체크 상자 없이 조회 키만 발급한다고 알린다.
  b.peek = { roles: ['muse'], mcp: false, host: '', created: clock };
  b.type('#ac-pair-code', 'paircode', 'ABCD-2345');
  await b.click('pair-peek');
  html = b.html();
  assert.match(html, /이름 없는 PC<\/b>[\s\S]*?뮤즈 연결을 요청합니다/);
  assert.doesNotMatch(html, /id="ac-pair-mcp"/);
  b.node('#ac-pair-mcp').checked = true;
  await b.click('pair-approve');
  assert.equal(b.calls.filter((c) => c.path === '/api/pairconnect').at(-1).mcp, false);
});
