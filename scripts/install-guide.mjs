// 공개 설명서 사이트(GitHub Pages)에 올리는 협업실 설치 파일.
//   downloads/ieum-install.cmd  더블클릭하는 파일. 영문만 쓴다(한글 Windows의 cmd는 UTF-8을 읽지 못한다).
//   install.txt                 실제 설치 문구(PowerShell). Node.js와 소스를 준비하고 scripts/install-cloudflare.mjs를 실행한다.
// 관리자 권한, Git, 파이썬, winget을 쓰지 않는다. 받는 곳은 nodejs.org와 GitHub뿐이다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { guide } from './connect-guide.mjs';

const root = new URL('../', import.meta.url);
const repo = 'https://github.com/Namer-kimhyojin/ieum-ai-room';

export const installBatch = () => ['@echo off', 'title IEUM room installer', 'echo IEUM - please wait...',
  '"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoProfile -Command "irm \'' + guide + '/install.txt\' | iex"',
  'if errorlevel 1 echo Failed. Check the internet connection and run this file again.', 'echo.', 'pause', ''].join('\r\n');

export function installScript(version, source = `${repo}/archive/refs/tags/v${version}.zip`, nodeBase = 'https://nodejs.org/dist') {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw Error('버전 형식이 다릅니다: ' + version);
  const lib = readFileSync(new URL('shared/node-install.ps1', root), 'utf8').trimEnd();
  return `# 이음 협업실 설치 ${version} · 내 Cloudflare 계정에 만듭니다
# 사용법: irm ${guide}/install.txt | iex
& {
  if ($ExecutionContext.SessionState.LanguageMode -ne 'FullLanguage') {
    Write-Host '프로그램 설치를 막아 둔 PC입니다 (회사·학교 PC에서 흔합니다). 다른 PC에서 이 파일을 여세요.' -ForegroundColor Yellow
    return
  }
  if ([Environment]::OSVersion.Version.Major -lt 10 -or -not [Environment]::Is64BitOperatingSystem) {
    Write-Host 'Windows 10·11(64비트)에서만 됩니다. 다른 PC에서 이 파일을 여세요.' -ForegroundColor Yellow
    return
  }
${lib}
  function Test-RoomNode([string]$exe) {
    if (-not $exe -or -not (Test-Path -LiteralPath $exe) -or -not (Test-Path -LiteralPath (Join-Path (Split-Path $exe) 'npx.cmd'))) { return $false }
    # 배포 도구(workerd)는 Windows에서 x64용만 있다. ARM PC에서도 x64용 Node.js로 돌린다
    try { return [bool]((& $exe -p 'process.version + process.arch') -match '^v(\\d+)\\..*x64$' -and [int]$Matches[1] -ge 24) } catch { return $false }
  }
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  try {
    Write-Host '이음 협업실 설치 ${version}'
    Write-Host '준비물을 확인합니다. 처음이면 2~3분 걸립니다.'
    $programs = Join-Path $env:LOCALAPPDATA 'Programs'
    $arm = ($env:PROCESSOR_ARCHITEW6432 + $env:PROCESSOR_ARCHITECTURE) -match 'ARM64'
    $own = Join-Path $programs $(if ($arm) { 'ieum-node-x64' } else { 'ieum-node' })
    $node = @(@(Get-Command node.exe -All -ErrorAction SilentlyContinue | ForEach-Object { $_.Source }) + (Join-Path $env:ProgramFiles 'nodejs\\node.exe') + (Join-Path $own 'node.exe') |
      Where-Object { Test-RoomNode $_ })[0]
    if (-not $node) {
      $null = New-Item -ItemType Directory -Force -Path $programs
      Install-IeumNode '${nodeBase}' $own 'x64' | ForEach-Object { Write-Host ('  ' + $_) }
      $node = Join-Path $own 'node.exe'
    }
    $root = Join-Path $env:USERPROFILE 'ieum'
    $dir = Join-Path $root '${version}'
    if (-not (Test-Path -LiteralPath (Join-Path $dir 'scripts\\install-cloudflare.mjs'))) {
      if (Test-Path -LiteralPath $dir) { throw ('같은 이름의 다른 폴더가 있습니다. 이름을 바꾸고 다시 여세요: ' + $dir) }
      Write-Host '  이음 ${version} 내려받는 중'
      $work = Join-Path $root 'new-${version}'
      if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
      $null = New-Item -ItemType Directory -Force -Path $work
      try {
        [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
        $got = $false
        foreach ($wait in 0, 2, 5) {
          if ($wait) { Start-Sleep -Seconds $wait }
          try { (New-Object Net.WebClient).DownloadFile('${source}', (Join-Path $work 'source.zip')); $got = $true; break } catch { }
        }
        if (-not $got) { throw '이음을 내려받지 못했습니다. 인터넷 연결을 확인하세요.' }
        # 한글 사용자 이름이 든 경로를 tar에 넘기지 않도록 폴더로 들어가서 푼다
        Push-Location -LiteralPath $work
        try { & (Join-Path $env:SystemRoot 'System32\\tar.exe') -xf source.zip } finally { Pop-Location }
        $new = Join-Path $work 'ieum-ai-room-${version}'
        if (-not (Test-Path -LiteralPath (Join-Path $new 'scripts\\install-cloudflare.mjs')) -or
          ([IO.File]::ReadAllText((Join-Path $new 'package.json')) | ConvertFrom-Json).version -ne '${version}') { throw '내려받은 파일이 온전하지 않습니다.' }
        Move-Item -LiteralPath $new -Destination $dir
      } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
    }
    $env:IEUM_INSTALLER = '1'
    $env:Path = (Split-Path $node) + ';' + $env:Path
    # 질문이 바로 보이도록 이 창을 그대로 넘긴다. -Wait는 새로 열린 브라우저까지 기다리므로 쓰지 않는다
    $run = Start-Process -FilePath $node -ArgumentList 'scripts/install-cloudflare.mjs' -WorkingDirectory $dir -NoNewWindow -PassThru
    $null = $run.Handle
    $run.WaitForExit()
    $note = Join-Path $root 'ieum-room.json'
    if ($run.ExitCode -in 0, 10 -and (Test-Path -LiteralPath $note)) {
      $room = [IO.File]::ReadAllText($note) | ConvertFrom-Json
      if ($room.done -and $room.origin) {
        [IO.File]::WriteAllText((Join-Path ([Environment]::GetFolderPath('Desktop')) '이음 협업실.url'), "[InternetShortcut]\`r\`nURL=" + $room.origin + "/room\`r\`n")
        Write-Host '바탕화면에 이음 협업실 바로 가기를 만들었습니다.'
        if ($run.ExitCode -eq 10) {
          Write-Host ''
          Write-Host '마지막으로 이 PC에 있는 AI(Claude, ChatGPT, 구글 등)를 찾아 한꺼번에 연결합니다.'
          if ((Read-Host '지금 연결하려면 Enter, 나중에 하려면 n을 누르고 Enter') -notmatch '^\s*[nNㅜ]') {
            Invoke-Expression (Invoke-RestMethod -Uri ($room.origin + '/connect.ps1?for=all'))
          }
        }
      }
    }
  } catch {
    Write-Host ''
    Write-Host ('멈췄습니다: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host '이 파일을 다시 열면 이어서 합니다.'
  }
}
`.replace(/\r?\n/g, '\r\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  process.stdout.write(JSON.stringify({ 'install.txt': installScript(version), 'downloads/ieum-install.cmd': installBatch() }));
}
