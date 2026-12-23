# Node.js 자동 설치: nodejs.org 공식 압축본을 내 계정 폴더에 푼다 (관리자 확인·약관 질문·winget 필요 없음).
# PC 연결 도구(daemon/src/install.rs)와 설치 명령(worker/rest-poll.js)이 이 파일 하나를 같이 쓴다.
function Install-IeumNode([string]$base, [string]$dest, [string]$arch) {
  $ErrorActionPreference = 'Stop'
  [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072
  $web = New-Object Net.WebClient
  if (-not $arch) { $arch = if (($env:PROCESSOR_ARCHITEW6432 + $env:PROCESSOR_ARCHITECTURE) -match 'ARM64') { 'arm64' } else { 'x64' } }
  # 목록은 최신 버전이 먼저다. lts가 이름이면 장기 지원판, false면 아니다
  $found = [regex]::Match($web.DownloadString($base + '/index.json'), '"version":"(v\d+\.\d+\.\d+)"[^{}]*"lts":"')
  if (-not $found.Success) { throw 'Node.js 버전 목록을 읽지 못했습니다' }
  $version = $found.Groups[1].Value
  $name = 'node-' + $version + '-win-' + $arch
  $sum = [regex]::Match($web.DownloadString($base + '/' + $version + '/SHASUMS256.txt'), '(?m)^([0-9a-f]{64})  ' + [regex]::Escape($name + '.zip') + '\s*$')
  if (-not $sum.Success) { throw 'Node.js 확인 값(SHA-256)을 읽지 못했습니다' }
  $work = $dest + '.new'
  if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
  $null = New-Item -ItemType Directory -Force -Path $work
  try {
    Write-Output ('Node.js ' + $version + ' 내려받는 중 (약 35MB)')
    $zip = Join-Path $work 'node.zip'
    $web.DownloadFile($base + '/' + $version + '/' + $name + '.zip', $zip)
    $sha = [Security.Cryptography.SHA256]::Create()
    $file = [IO.File]::OpenRead($zip)
    try { $got = [BitConverter]::ToString($sha.ComputeHash($file)).Replace('-', '').ToLower() } finally { $file.Close() }
    if ($got -ne $sum.Groups[1].Value) { throw '내려받은 Node.js가 공식 파일과 다릅니다' }
    Write-Output 'Node.js 푸는 중'
    & (Join-Path $env:SystemRoot 'System32\tar.exe') -xf $zip -C $work
    $new = Join-Path $work $name
    if (-not (Test-Path -LiteralPath (Join-Path $new 'npm.cmd')) -or -not (Test-Path -LiteralPath (Join-Path $new 'node.exe'))) { throw 'Node.js 압축을 풀지 못했습니다' }
    # npm으로 설치하는 도구는 공식 설치판과 같은 폴더(%APPDATA%\npm)에 둔다
    [IO.File]::WriteAllText((Join-Path $new 'node_modules\npm\npmrc'), 'prefix=${APPDATA}\npm')
    $null = New-Item -ItemType Directory -Force -Path (Join-Path $env:APPDATA 'npm')
    $old = $dest + '.old'
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force }
    if (Test-Path -LiteralPath $dest) { Move-Item -LiteralPath $dest -Destination $old }
    try { Move-Item -LiteralPath $new -Destination $dest }
    catch { if (Test-Path -LiteralPath $old) { Move-Item -LiteralPath $old -Destination $dest }; throw }
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Recurse -Force -ErrorAction SilentlyContinue }
  } finally { Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue }
  Write-Output ('Node.js ' + $version + ' 설치됨')
}
# 새로 여는 창에서도 찾도록 내 계정 PATH 끝에 더한다 (있던 값과 %변수%는 그대로)
function Add-IeumUserPath([string[]]$dirs, [string]$at = 'Environment') {
  $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($at, $true)
  try {
    $old = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    $have = @($old -split ';' | ForEach-Object { [Environment]::ExpandEnvironmentVariables($_).TrimEnd('\') })
    $add = @($dirs | Where-Object { $have -notcontains $_.TrimEnd('\') })
    if (-not $add.Count) { return }
    $key.SetValue('Path', ((@($old.TrimEnd(';')) + $add) -ne '' -join ';'), 'ExpandString')
  } finally { $key.Close() }
  # 바뀐 것을 Windows에 알린다 (없는 이름을 지우면 알림만 나간다)
  [Environment]::SetEnvironmentVariable('IEUM_PATH_CHANGED', $null, 'User')
}
