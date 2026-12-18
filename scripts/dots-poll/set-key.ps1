# 닷츠 REST 조회 키 등록 (직접 실행하세요)
# 키는 화면에 표시되지 않고, 이 PC 사용자 계정에서만 풀 수 있게 암호화(DPAPI)해 key.dat에 저장합니다.
$ErrorActionPreference = 'Stop'
$Here = Split-Path -Parent $MyInvocation.MyCommand.Path
$secure = Read-Host '협업 운영에서 발급한 닷츠 조회 키(irp_…)를 붙여 넣고 Enter' -AsSecureString
if ($secure.Length -lt 10) { Write-Host '키가 비어 있습니다. 다시 실행하세요.'; exit 1 }
$secure | ConvertFrom-SecureString | Set-Content (Join-Path $Here 'key.dat') -Encoding ASCII
Write-Host '저장했습니다. 시험 조회를 실행합니다…'
& (Join-Path $Here 'dots-poll.ps1') -Check
