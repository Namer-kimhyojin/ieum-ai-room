# 닷츠 5분 조회를 이 PC에 설치하고 작업 스케줄러에 등록합니다.
# 예: .\install.ps1 -Origin https://ieum.example.workers.dev
param(
  [Parameter(Mandatory)][string]$Origin,
  [string]$McpServer = 'ieum-dots',
  [string]$Target = (Join-Path $env:USERPROFILE '.ieum\dots'),
  [int]$Minutes = 5
)
$ErrorActionPreference = 'Stop'
$Src = Split-Path -Parent $MyInvocation.MyCommand.Path
$codex = (Get-Command codex.cmd -ErrorAction Stop).Source
New-Item $Target -ItemType Directory -Force | Out-Null

# Windows PowerShell 5.1이 한글을 바르게 읽도록 UTF-8(BOM)으로 복사
$bom = New-Object System.Text.UTF8Encoding $true
foreach ($f in 'dots-poll.ps1', 'set-key.ps1') {
  [IO.File]::WriteAllText((Join-Path $Target $f), [IO.File]::ReadAllText((Join-Path $Src $f)), $bom)
}
Copy-Item (Join-Path $Src 'run-hidden.vbs') $Target -Force
@{ origin = $Origin.TrimEnd('/'); mcp_server = $McpServer; codex = $codex } |
  ConvertTo-Json | Set-Content (Join-Path $Target 'config.json') -Encoding UTF8

$action  = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ('"' + (Join-Path $Target 'run-hidden.vbs') + '"')
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes $Minutes)
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable `
  -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'Ieum Dots Poll' -Description '이음 닷츠 5분 REST 조회 · 업무가 있을 때만 Codex 실행' `
  -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Write-Host "설치: $Target · 작업 스케줄러 'Ieum Dots Poll' (${Minutes}분 간격)"
