# ieum-connect — 이음 통합 PC 연결 도구 (Windows)

> **기본 정책**: 이음은 피클 중심 협업이며 기본은 REST API·각 앱 기본 기능으로 **PC 없이** 동작합니다. 이 PC 연결 도구는 편의를 위한 **선택 사항**입니다.

- 다섯 역할(피클 `pickle` · 듀엣 `duet` · 뮤즈 `muse` · 닷츠 `dots` · 제미나이 `gemini`)에 **같은 방식** 적용
- 역할마다: 서버 조회 → 업무 있을 때만 → 그 역할의 AI CLI(claude · codex · gemini) **1회 실행** → 이음 MCP 도구로 한 건 처리
- 설치 마법사 + 작업 표시줄 트레이, 키는 Windows 자격 증명에만 보관

```
[ieum-connect-tray]  (작업 표시줄 아이콘, 로그온 시 자동 시작)
  ├─ pickle 스레드: GET /api/v1/pickle/poll → 업무 있음 → gemini -p "<지시문>"
  ├─ duet   스레드: GET /api/v1/duet/poll   → 업무 있음 → claude -p "<지시문>"
  ├─ muse   스레드: GET /api/v1/muse/poll   → 업무 있음 → gemini -p "<지시문>"
  └─ dots   스레드: GET /api/v1/dots/poll   → 업무 있음 → codex exec "<지시문>"
```

---

## 1. 빠른 시작 (3단계)

```powershell
# ① PowerShell에서 (주소는 내 협업실로)
irm https://내협업실.workers.dev/connect.ps1 | iex
```

| 순서 | 화면 | 할 일 |
|---|---|---|
| ① 비서 고르기 | 설치 → 연결 창이 열림 · 여섯 비서 중 하나 고르기 · 여러 비서와 다른 AI는 `자세히 고르기` | 비서 하나 누르기 → `연결하기` · 피클은 앱에서 일하므로 앱 연결을 먼저 권함 |
| ② 협업실 승인 | `K7QM-3XPA` 큰 글씨 + 남은 시간 · 협업실이 코드가 채워진 채 열림(0.12.0) | 두 화면의 코드가 같으면 협업실에서 `연결 승인` (만료되면 `새 코드 받기`) |
| ③ 완료 | 비서별 ✓/✗와 고치기 버튼 · 작업 표시줄에 이음 아이콘 | `닫기` (로그온 때마다 자동 시작) · `비서 더 연결하기`로 하나씩 추가, 먼저 연결한 비서는 그대로 |

- **ChatGPT Sites 협업실**: 협업 운영 → PC 연결·관리의 명령으로 설치 → 창이 `사이트 출입 열쇠`를 물음 → 창의 문구를 ChatGPT에 붙여 넣어 받은 값을 입력
  - 열쇠는 Windows 자격 증명 관리자에 저장하고 그 협업실 주소로만 `OAI-Sites-Authorization` 머리글에 실어 보냄 · 다른 곳으로 넘기는 응답(리디렉션)은 따라가지 않음
  - 비서 CLI에는 협업실 주소 대신 `ieum-connect.exe`가 중계하는 MCP로 등록 (CLI는 이 머리글을 보낼 수 없음)
  - 바꾸기: 상태 창 → 설정 → `사이트 출입 열쇠`
- 창을 띄울 수 없는 PC(WebView2 없음)는 예전처럼 콘솔 마법사가 대신 열림
- 이미 받은 exe가 있으면: `ieum-connect-tray.exe --setup` = 연결 창, `ieum-connect.exe` 더블클릭 = 콘솔 마법사
- 다시 설정(역할 추가·CLI 변경·키 재발급): 트레이 메뉴 → `비서 연결 다시 하기`
- 연결 창을 중간에 닫으면 기존 설정으로 트레이가 다시 시작됨

## 2. 설정 마법사 (`ieum-connect setup`)

| 단계 | 하는 일 | 예 |
|---|---|---|
| ① 주소 | 협업실 주소 (https만) | `https://내협업실.workers.dev` |
| ② CLI 확인 | PATH에서 claude · codex · gemini 찾기, 버전 표시 | `codex 있음 0.172.0` |
| ③ 역할·CLI | 사용할 역할, 역할별 CLI 선택 · 기본 CLI가 없으면 **설치 제안** · 로그인 확인 | `Codex CLI가 없습니다. 지금 설치할까요? (npm install -g @openai/codex) [Y/n]` |
| ④ 설정 저장 | `config.toml` 병합 (주석·사용자 값 유지, 바뀌면 `.bak` 백업) | `뮤즈 → codex (기존 명령 유지)` |
| ⑤ 코드 연결 | 확인 코드 1개로 선택한 역할 전체 + 연결 키(MCP 키) 발급 | `TEST-2345` 입력 → 승인 |
| ⑥ MCP 등록 | 역할별 이음 MCP 서버를 CLI에 등록 (키 대신 환경 변수 참조) | `codex ieum_dots: 등록함` |
| ⑦ 연결 확인 | 역할별 `/check` | `dots 정상 · codex · 대기 업무 없음` |
| ⑧ 자동 실행 | 로그온 시 트레이 시작 등록 + 지금 시작 | 작업 스케줄러, 거부되면 HKCU Run |
| ⑨ 요약 | 역할 · CLI · 조회 · MCP 표 + 확인할 것 | `확인할 것 1개: …` |

```powershell
ieum-connect setup                                   # 묻는 방식
ieum-connect setup --origin https://내협업실.workers.dev --roles dots,duet --yes   # 묻지 않고 기본값
ieum-connect setup --skip-autostart                  # 자동 실행 등록·트레이 시작 생략
```

- 첫 화면 안내: `PC 연결 도구는 선택 사항입니다 · PC 없이도 협업실의 앱 연결로 사용할 수 있습니다`
- 역할 입력 예: `dots,duet` · `닷츠,듀엣` · `전체`
- 설치를 거절하면 설치된 다른 CLI로 대신 (예: `닷츠(dots): codex가 없어 설치된 claude로 대신합니다`)
- `--yes`: 설치는 자동 동의, 로그인 창은 열지 않고 명령만 안내 (사람이 브라우저에서 로그인해야 하므로)
- 설치 창 (0.8.0): 고른 도구가 없으면 **설치 → 로그인 창 → 코드 연결**까지 한 번에. `다음` 대신 `준비하고 연결`이 보이고, 무엇을 설치·로그인할지 먼저 알림
  - 로그인(인증)이 안 끝나면 완료로 표시하지 않고 `로그인` 버튼을 보여 줌
  - 예: `연결하기 전에 준비합니다 · 설치: Codex · 로그인 창 열기: Codex`
- 다시 실행해도 안전: 연결된 역할은 코드 연결 생략, 등록된 MCP는 다시 등록 안 함, OAuth 등록은 그대로 둠
- 더블클릭으로 연 창은 끝에 `Enter를 누르면 닫힙니다`에서 멈춤

## 3. 역할별 CLI (기본값)

| 역할 | 기본 CLI | 실행 명령 (마법사가 자동 작성) |
|---|---|---|
| 피클 `pickle` | agy | `agy -p {prompt} --no-server --settings <설정폴더>\agy-settings-pickle.json` |
| 듀엣 `duet` | claude | `claude -p {prompt} --allowedTools mcp__ieum-duet --strict-mcp-config --mcp-config <설정폴더>\claude-mcp-duet.json` |
| 뮤즈 `muse` | agy | `agy … agy-settings-muse.json` |
| 닷츠 `dots` | codex | `codex exec --skip-git-repo-check --ephemeral -s read-only {prompt}` |
| 제미나이 `gemini` | agy | `agy … agy-settings-gemini.json` (Antigravity CLI · 개인 구글 계정) |
| 그록 `grok` | claude | `claude … mcp__ieum-grok …` (Claude Code가 그록 역할로 실행) |
| 그록·뮤즈 본래 도구 (고르거나 이미 설치돼 있을 때) | grok · muse | 아래 5-0-5 |

- 본래 AI: 듀엣=Claude Code · 닷츠=Codex · 제미나이=Antigravity/Gemini. 그록=Grok Build(유료) · 뮤즈=Muse Code(유료). 그 밖의 조합은 고른 AI가 역할 지침만 받아 **대신 답함** (0.7.2부터 설치 창에 표시, 예: `뮤즈 대신 Codex가 답합니다`)
- 기본 CLI가 없으면 설치 제안 → 거절하면 (agy 대신 gemini 먼저) claude → codex → agy → gemini 순서로 있는 것 사용
- Gemini CLI(API 키)로 쓰던 명령 `gemini … -p {prompt}`도 그대로 동작
- 옵션은 설치된 버전의 `--help`로 확인해 지원하는 것만 넣음 (예: 오래된 codex면 `--ephemeral` 생략)
- 기존 명령을 직접 고친 역할은 같은 CLI를 고르면 **그대로 유지**

### 3-1. CLI 설치·로그인 (`ieum-connect cli`)

| 명령 | 하는 일 |
|---|---|
| `ieum-connect cli status` | claude·codex·agy·gemini·grok·muse·Node.js·npm·winget 설치 여부·버전·로그인 추정 |
| `ieum-connect cli install codex` | 동의 후 `npm install -g @openai/codex` (Node.js 없으면 먼저 설치) |
| `ieum-connect cli login codex` | 새 창에서 로그인, 창이 닫힐 때까지 기다린 뒤 다시 확인 |
| `ieum-connect cli` | 안내 모드: 상태 표 → 이 PC 역할이 쓰는 CLI만 설치·로그인 제안 (트레이 `CLI 설치·로그인`) |

| CLI | 설치 (npm, 확인한 패키지) | Node.js | 로그인 | 로그인 확인 |
|---|---|---|---|---|
| claude | `npm install -g @anthropic-ai/claude-code` | 18+ | `claude auth login` | `claude auth status --json` |
| codex | `npm install -g @openai/codex` | 16+ | `codex login` | `codex login status` |
| agy | npm 아님 · `irm https://antigravity.google/cli/install.ps1 \| iex` (구글 공식, SHA512 확인) → `%LOCALAPPDATA%\agy\bin` | 불필요 | `agy login` (브라우저 구글 로그인) | `agy login --status` |
| gemini | `npm install -g @google/gemini-cli` | 20+ | `ieum-connect cli gemini-key` (API 키) | `~\.gemini\.env`·`GEMINI_API_KEY` (추정) |
| grok | npm 아님 · `irm https://x.ai/cli/unified/install.ps1 \| iex` (xAI 공식) → `%USERPROFILE%\.grok\bin` | 불필요 | `grok login` (유료 구독) | `~\.grok\auth.json`에 내용이 있는지·`XAI_API_KEY` (추정) |
| muse | npm 아님 · `irm https://dev.meta.ai/install.ps1 \| iex` (Meta 공식) → `%LOCALAPPDATA%\Programs\muse` | 불필요 | `muse` 첫 화면 (유료 구독) | `META_API_KEY`·로그인 파일 · 못 찾으면 `확인 불가` |

- 항목마다 동의 질문 `[Y/n]` (Enter = 예, `n` = 아니오). `--yes`면 자동 동의
- Node.js 없음 → 자동 설치 (`shared/node-install.ps1`)
  - ① nodejs.org 공식 압축본(최신 LTS)을 받아 SHA-256을 확인하고 `%LOCALAPPDATA%\Programs\ieum-node`에 설치 · 관리자 확인과 약관 질문 없음
  - ② 안 되면 `winget install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements` (이 선택 항목이 없으면 처음 쓰는 PC에서 `0x8a150042`로 멈춤)
  - ③ 둘 다 안 되면 `https://nodejs.org` 안내
- WebView2 없음 → 창을 열 때 Microsoft 공식 설치 파일의 서명을 확인하고 설치 · 안 되면 콘솔 마법사로 대신
- Visual C++ 부품은 실행 파일 안에 들어 있음 (`.cargo/config.toml`의 `crt-static`)
- 설치 후 `npm prefix -g` 폴더를 지금 창의 PATH에 바로 추가 (새 창을 열 필요 없음)
- claude는 공식 설치 스크립트(`irm https://claude.ai/install.ps1 | iex`)로 직접 설치해도 됨

## 4. MCP 연결 (마법사가 자동 처리)

| CLI | 서버 이름 | 등록 방식 | 저장되는 값 |
|---|---|---|---|
| codex | `ieum_<역할>` | `codex mcp add ieum_dots --url <주소>/bridge --bearer-token-env-var IEUM_DOTS_MCP_KEY` | 변수 **이름**만 |
| claude | `ieum-<역할>` | `claude mcp add --transport http --scope user ieum-duet <주소>/bridge --header "Authorization: Bearer ${IEUM_DUET_MCP_KEY}"` | `${…}` 참조만 |
| gemini | `ieum-<역할>` | `~\.gemini\settings.json` 직접 병합 (백업 `.bak`) | `${…}` 참조만 |
| agy | `ieum-<역할>` | 실행 폴더 `.agents\mcp_config.json`에 stdio 서버 `ieum-connect mcp-stdio <역할> --origin <주소>` (실행 때마다 확인) | 프로그램 경로·주소만 |
| grok | `ieum-<역할>` | `~\.grok\config.toml`의 `[mcp_servers.ieum-<역할>]` 병합 (백업 `.bak`, 실행 때마다 확인) | `${…}` 참조만 |
| muse | `ieum-<역할>` | `~\.config\muse\settings.json`의 `mcp_servers` 병합 (백업 `.bak`, 실행 때마다 확인) | `${…}` 참조만 |

- 연결 키(MCP 키, `ieum_…`): Windows 자격 증명에 저장 → 연결 도구가 **그 역할 에이전트 실행 때만** `IEUM_<역할>_MCP_KEY`로 전달
  - 예: 닷츠 실행 → 자식 환경에 `IEUM_DOTS_MCP_KEY`만, 다른 역할 키는 지움
  - 설정 파일·명령줄·로그에는 키 없음
- 이미 OAuth(`<주소>/mcp`)로 등록된 역할은 그대로 사용, MCP 키 필요 없음
- 한 PC에 여러 역할: 자기 역할 서버만 쓰도록 자동 제한
  - codex: `-c mcp_servers.ieum_<다른 역할>.enabled=false` (등록된 이름만 추가)
  - claude: `--strict-mcp-config --mcp-config claude-mcp-<역할>.json` (그 역할 서버 하나만 로드, 헤더는 `${IEUM_<역할>_MCP_KEY}` 참조) + `--allowedTools mcp__ieum-<역할>`
    - 예외: OAuth·직접 넣은 키로 등록된 역할, `--strict-mcp-config` 없는 옛 버전 → `--allowedTools`로만 제한
  - gemini: `--allowed-mcp-server-names ieum-<역할>` + 정책 파일(`gemini-policy-<역할>.toml`: 셸·파일 쓰기·웹 요청 거부)
- 코드 연결에서 연결 키(MCP 키)를 받으면 그 역할의 **PC에서 쓰던 연결 키만 새 키로 바뀜** · 앱에 직접 넣은 키는 그대로
  - MCP 키가 꼭 필요한 역할만 MCP 키를 함께 요청, 조회 키만 필요한 역할(OAuth·직접 넣은 키·이미 키 있음)은 따로 연결
    - 예: 닷츠 MCP 키 필요 + 듀엣 조회 키만 만료 → 확인 코드 2번 (`[dots] MCP 포함` → `[duet] 조회 키만`), 듀엣 MCP 키는 그대로
- 터미널에서 직접 `claude`/`gemini`를 열면 `ieum-*` 서버가 "연결 실패"로 보일 수 있음 → 정상 (키는 연결 도구 실행 때만 전달)

## 5. 트레이 (`ieum-connect-tray.exe`)

- 아이콘 색: 초록 = 정상 · 파랑 = 에이전트 실행 중 · 빨강 = 확인 필요 · 회색 = 일시 중지
- 마우스 올리면: `이음 연결 · 3개 역할 · 최근 확인 02:25`
- **왼쪽 클릭 = 상태 창** (0.4.0) · 오른쪽 클릭 = 메뉴 · 0.7.0부터 명령을 치지 않고 창에서 모두 처리
  - 0.10.0: 실행이 실패하면 이유를 낱말로 협업실에 보고 → 협업 운영의 연결된 PC에 ‘제미나이 실행 실패 · 로그인 필요’와 고치는 법이 보임
  - 0.9.0: 윈도우 기본 제목 줄 대신 창 안 제목 줄(이음 표시·최소화·닫기) · 빈 곳을 끌면 창이 움직임 · 작업 표시줄·Alt+Tab에 이음 아이콘 (0.11.2부터 실행 파일에도 아이콘·이름)
  - 맨 위 요약: `비서 3명 정상` · `비서 2명 중 1명 정상` · `일시 중지 중` · `이 PC가 맡은 비서 없음`
  - 묶음: `이 PC가 맡은 비서`(카드) · `다른 곳에서 일하는 비서`(한 줄, `이 PC에 맡기기`) · `안 쓰는 비서`(`+ 피클` 같은 단추 → 그 비서만 연결)
  - 맡은 비서가 없으면 카드 대신 안내: `비서 고르기 → 협업실에서 승인 → 끝` + `비서 연결하기`
  - `비서` 탭: 비서마다 카드 한 장 · 상태(조회 중·작업 중·대기·오류·꺼짐·일시 중지·쉼·안 씀, 협업실과 같은 낱말) · 실행 도구 · 최근 확인 · 최근 처리 · 고치기 버튼(`다시 연결`·`협업실 열기`)
    - 예: `닷츠 · Codex CLI · 오류 · 최근 처리 토론 #2 · 실패(코드 1) · 12-18 16:08`
    - 오늘이 아닌 시각은 날짜를 붙여 표시
    - `연결하기`·`다시 설정`: 그 비서만 CLI 설치 → 로그인 → 이음 등록 → 시험을 차례로 실행
    - `쉼`: 협업실에서 다른 방식(앱·서버)을 골라 이 PC는 그 비서의 일을 받지 않음 · 방식 바꾸기는 협업실에서
  - `실행 도구` 탭 (0.7.0): Claude Code·Codex·Antigravity·Gemini·Grok Build·Muse Code·Node.js 설치·로그인·업데이트 (`설치`를 누르면 로그인 창까지 이어짐)
  - `설정` 탭 (0.7.0): 비서별 사용·확인 간격·제한 시간·대신 실행 / 자동 시작·협업실 주소·업데이트 확인·설정 파일
    - 확인 간격은 협업실에 저장 → 두 화면이 같은 값 (옛 협업실이면 이 PC의 `interval_seconds`에만 저장)
  - `활동 기록` 탭: 로그 끝부분 60줄을 최신순으로 (실행·결과·건너뜀·오류를 색으로 구분) · 5초마다 갱신 · 반복 조회 줄은 기본으로 숨김
  - 아래: `일시 중지`·`로그 폴더`·`협업실 열기`·`지금 확인`(F5) · `Ctrl+1`~`Ctrl+4` = 탭 전환
  - 화면은 Windows 밝은/어두운 테마를 따름
- 알림: 비서에 새 오류가 생기거나 작업을 끝내면 풍선 알림 (`이음 · 닷츠 오류`, `이음 · 듀엣 처리 완료`) · 같은 알림은 10분에 한 번

| 메뉴 | 하는 일 |
|---|---|
| 새 버전 0.x.y로 업데이트 | 새 버전이 있을 때만 맨 위에 보임 · 아래 5-2 |
| 상태 보기 | 상태 창 열기 (왼쪽 클릭과 같음) |
| 지금 확인 | 모든 역할 즉시 조회 (실행 중이면 거절) |
| 일시 중지 / 다시 시작 | 조회 멈춤·재개 · 협업실에서 일시 중지된 상태면 `다시 시작`으로 PC에서 바로 풂 |
| 로그 폴더 열기 | 설정 폴더 (로그·설정) |
| 협업실 열기 | `<주소>/room#operations` |
| CLI 설치·로그인 | 새 창에서 `ieum-connect cli` (상태 표 → 필요한 것만 동의 후 설치·로그인) |
| 비서 연결 다시 하기 | 연결 창 (① 비서 고르기부터) |
| 종료 | 실행 중 에이전트 정리 후 종료 |

- 설정 파일이 바뀌면 자동으로 다시 읽음 (마법사 재실행 후 따로 재시작 불필요)
- 한 번에 하나만 실행 (두 번째 실행은 조용히 종료)
- 협업실 원격 관리 표시: `이음 연결 · 협업실에서 일시 중지됨` (회색) · `이음 연결 · 협업실에서 연결을 해제했습니다`

### 5-0. 새 버전 알림과 업데이트 (0.4.0)

- 트레이가 시작 직후 한 번, 그 뒤 6시간마다 `GET <주소>/connect/version`을 확인 (공개 주소 · 키를 보내지 않음 · 협업실 DB를 읽지 않음)
- 새 버전이 있으면: 풍선 알림 한 번 + 상태 창 위 띠 `새 버전 0.4.1이 있습니다 (지금 0.4.0)` + 트레이 메뉴 맨 위 `새 버전 0.4.1로 업데이트`
- ChatGPT Sites 협업실은 공개 설명서 사이트의 `connect.json`·`connect.txt`를 사용 · 주소 여러 개 중 답하지 않는 것은 건너뜀 (0.11.2)
- `지금 업데이트` = PowerShell 창에서 `irm <주소>/connect.ps1?update=1 | iex`
  - 처음 설치와 같은 내려받기 → SHA-256 검증 → 교체, 끝나면 설치 창 없이 트레이만 다시 켬
  - 파일을 바꾸지 못하거나 새 도구가 막히면 두 파일을 함께 쓰던 버전으로 되돌리고 다시 켬 (0.12.1)
  - 더 새 버전이 설치되어 있으면 바꾸지 않음 · 예: 0.13.0을 쓰는데 0.12.1 설치 파일을 열면 연결 창만 열림 (0.12.1)
  - 일부러 예전 버전을 쓰려면 `%LOCALAPPDATA%\Programs\ieum-connect` 폴더를 지우고 설치 (설정·키는 다른 곳에 있어 그대로)
  - 설정·키·협업실 승인은 그대로 (확인 코드를 다시 받지 않음)
  - 에이전트가 작업 중이면 거절 → 끝난 뒤 다시 누름
- 수동 업데이트도 같음: PowerShell에서 `irm <주소>/connect.ps1 | iex` (이때는 연결 창이 열림)

### 5-0-1. 실행 보류 (같은 실패를 10분마다 되풀이하지 않음, 0.4.0)

- 에이전트가 실패하면 오류 출력을 보고 다시 해도 소용없는 실패인지 가림 → 그동안은 조회만 하고 실행하지 않음
- 상태 창 카드: 노란 `대기` + 사유 · 트레이 풍선 한 번

| 실패 | 예 (오류 출력) | 보류 |
|---|---|---|
| 사용 한도 | Codex `try again at Dec 22nd, 2026 2:29 PM` · Claude `limit reached ∙ resets 3pm` · Gemini `retry in 34s` | 적힌 시각까지 (`사용 한도 · 12-22 14:29까지 실행 보류`) · 시각이 없으면 1시간 |
| 로그인 필요 | `Not logged in` · `Invalid API key` · `Please run /login` | 6시간 · 카드에 `로그인` 버튼 |
| 지원 종료 | Gemini `This client is no longer supported … please migrate` | 6시간 · 카드에 `로그인` 버튼(→ API 키 등록) |
| 그 밖의 실패 | 업무 처리 중 오류 | 연속 2회 30분 · 3회 1시간 · 4회부터 3시간 |

- 바로 다시 시도: 상태 창 `지금 확인`(F5) · 협업실 `지금 확인` · 설정 변경 · 트레이 재시작
- 한 번 성공하면 보류·연속 실패 횟수 초기화

### 5-0-3. 대신 실행 (원래 CLI가 막혀도 업무가 멈추지 않음, 0.5.0)

- 원래 CLI가 **사용 한도·로그인·지원 종료**로 막히거나 **설치되어 있지 않으면**, 이 PC에 설치된 다른 CLI가 그 역할로 실행
- 순서: 설정한 명령 → 그 역할 자체 CLI → Claude Code → Codex CLI → Antigravity CLI → Gemini CLI (설치된 것만, 겹치면 건너뜀)
  - 제미나이: Antigravity CLI → Gemini CLI(API 키) → Claude Code → Codex CLI
- 막힌 CLI는 **PC 전체에서 보류** → 다른 역할도 그 CLI를 건너뜀 (예: Codex 한도면 닷츠·뮤즈 모두 Claude Code로)
- 대신 실행할 CLI에 그 역할 MCP 서버가 없으면 먼저 연결 (키는 파일에 쓰지 않고 `${IEUM_<역할>_MCP_KEY}` 참조만)
  - Claude Code: 설정 폴더 `claude-mcp-<역할>.json`만 읽게 격리 · Codex·Gemini: `ieum_<역할>`/`ieum-<역할>` 등록
- 표시: 상태 창 카드 `Claude Code · 대신 실행` · 로그 `실행 도구 Codex CLI 보류 · 사용 한도 … → 다음은 Claude Code가 대신 실행` · 협업실 PC 목록의 실행 CLI · 결과 본문 첫 줄 `[대신 실행 · Claude Code]`
- 모두 막히면 `실행 도구 모두 대기 · Codex CLI: 사용 한도 … · Claude Code: 로그인 필요` → 조회만 계속
- 역할의 성격(역할 헌장·관점)은 그대로: 대신 실행하는 AI도 `checkin`으로 그 역할 지침을 받아 처리
- 끄기: 역할 설정에 `fallback = false` → 원래 명령만 사용 (예: 닷츠는 꼭 Codex로)

| 예 | 원래 | 대신 실행 |
|---|---|---|
| 닷츠, Codex 사용 한도 | Codex CLI | Claude Code → (없으면) Antigravity CLI |
| 제미나이, 예전 설정(Gemini CLI 개인 로그인 종료) | Gemini CLI | Antigravity CLI → Claude Code → Codex CLI |
| 제미나이, Antigravity 주간 한도 | Antigravity CLI | Gemini CLI(API 키) → Claude Code → Codex CLI |
| 그록, Grok Build 한도 | Grok Build | Claude Code → Codex CLI → Antigravity CLI |

### 5-0-4. Antigravity CLI (`agy`, 0.6.0)

- Gemini CLI의 개인 구글 로그인이 끝나 구글이 안내하는 후속 도구. 개인 구글 계정으로 무료(주간 한도) 사용
- 설치·로그인: `ieum-connect cli install agy` → `ieum-connect cli login agy` (또는 상태 창 `설치`·`로그인`)
  - 안티그래비티 앱을 쓰고 있으면 같은 계정으로 이미 로그인되어 있음 (`agy login --status`로 확인)
- 실행: `agy -p {prompt} --no-server --settings <설정폴더>\agy-settings-<역할>.json`
  - `--no-server`: 사람이 띄운 공유 서버에 붙지 않고 따로 실행 (역할 키가 그 실행에만 전달되게)
  - 권한 파일: `mcp(ieum-<역할>/*)`만 허용 · 셸 `command(*)`·파일 쓰기 `write_file(*)`·웹 `read_url(*)`·`execute_url(*)` 거부 · 그 밖은 검토 요청(-p 실행에서는 실행 안 됨)
- MCP 키를 파일에 쓰지 않는 방법: agy는 원격 MCP 헤더의 `${VAR}`를 풀지 않음(1.6.1에서 확인) → 원격 대신 stdio 중계
  - 실행 폴더 `.agents\mcp_config.json`: `{"ieum-gemini": {"command": "…\\ieum-connect.exe", "args": ["mcp-stdio", "gemini", "--origin", "<주소>"]}}`
  - agy가 띄운 `ieum-connect mcp-stdio`가 실행 환경의 `IEUM_GEMINI_MCP_KEY`로 `<주소>/bridge`에 전달 → 키는 메모리에만
  - 키가 없으면(사람이 직접 띄운 agy 등) 연결하지 않고 오류만 돌려줌
- 막힘 판별: `authentication required`·`secret keyring is locked` → 로그인 필요 · `weekly limit` 등 → 사용 한도

### 5-0-5. Grok Build (`grok`) · Muse Code (`muse`) (0.8.0)

- 둘 다 **유료** (구독 또는 쓴 만큼 내는 API 키) → 직접 고르거나 이미 설치돼 있을 때만 자기 역할에서 사용. 다른 비서를 자동으로 대신하지 않음
- 고르기: 설치 창 ①에서 그록 → `Grok Build`, 뮤즈 → `Muse Code` · 콘솔: `ieum-connect setup --roles grok --cli grok=grok`
- grok: `grok -p {prompt} --permission-mode dontAsk --allow MCPTool(ieum-grok__*) --deny Bash --deny Edit --deny Write --deny WebFetch …`
  - 이 역할의 이음 도구만 허용 · 셸·파일 수정·웹 가져오기 거부 · Claude·Cursor의 MCP·훅은 읽지 않게 끔
- muse: `muse exec --no-session-log --approval-mode never --sandbox-network restricted {prompt}`
  - 도구별 허용 목록이 없어 샌드박스(실행 폴더 안, 외부 통신 없음)로 제한 · 웹 도구 끔(`MUSE_ENABLE_WEB_TOOLS=0`)
- 공식 설명서를 보고 맞춘 값이며, 실제 유료 계정으로는 아직 시험하지 않음

### 5-0-6. 비서가 만든 그림 올리기 (0.14.0)

- 콘텐츠의 그림을 맡은 비서가 이 PC에서 일하면, 실행이 끝난 뒤 도구가 그림을 찾아 협업실에 대신 올림. 비서에게 셸·파일 권한을 더 주지 않음

| 도구 | 그림을 만드는 법 | 찾는 곳 |
|---|---|---|
| Codex CLI | 그림 생성 기능 | `~/.codex/generated_images/<이번 실행 번호>/`만 |
| Antigravity CLI | 그림 생성 기능 | 이번 실행에서 정해 준 이름 `ieum_<표>_<결과물 번호>`인 파일만 |
| 그 밖 (Claude Code 등) | 글자와 도형으로 된 html 카드 | 마지막 답의 html 블록 → Edge로 찍음 |

- 올리기 전에 먼저 물음: `GET /api/v1/files/upload` → 그 비서가 지금 낼 칸만 옴 · 칸이 없거나 옛 협업실(405)이면 아무것도 하지 않음
- 어느 칸인지 확실할 때만 올림: 칸과 그림이 하나씩이거나, 번호를 적었을 때
- 크기: 1080×1350 jpg, 1MB 이하 · 비율이 다르면 자르지 않고 가장자리 색으로 채움
- 카드를 찍을 때: 바깥 주소·스크립트·이 PC의 파일을 모두 막고, 빈 임시 프로필로 열었다가 지움
- 실행 전에 있던 그림과 다른 실행의 그림은 올리지 않음

### 5-0-7. 같은 비서를 여러 명 쓰기 (0.15.0)

- 협업실이 기다리는 일을 여러 건 알려 주면 일마다 한 명씩 띄움 · 예: 닷츠에게 온 일 3건 → 닷츠 3명이 한 건씩
- 비서마다 몇 명까지인지는 협업실의 **운영 설정 → 한 비서를 동시에 몇 명까지**를 따름(피클·뮤즈는 1명) · 이 PC 전체로는 6명까지
- 겹치지 않게: 같은 번호는 한 명만 맡고, 나눈 몫은 협업실에서 먼저 집은 한 명만 함
- 자리마다 실행 폴더가 따로 있음(`dots`, `dots-2`, …)
- 1명으로 하면 0.14.0과 똑같이 움직임 · 옛 협업실(1.58.0까지)에서도 한 명씩

### 5-0-2. Gemini CLI 로그인 (API 키)

- Gemini CLI의 구글 개인 로그인(`oauth-personal`)은 지원 종료 → `This client is no longer supported for Gemini Code Assist for individuals`
- 개인 구글 계정이면 Antigravity CLI(5-0-4)를 쓰세요. Gemini CLI를 계속 쓰려면 무료 API 키: `ieum-connect cli gemini-key` (상태 창 `로그인` 버튼도 같음)
  1. 브라우저에서 `aistudio.google.com/apikey` → API 키 만들기
  2. 창에 붙여 넣기 (화면에 보이지 않음) → Google에 한 번 확인(HTTP 400·401·403이면 저장 안 함)
  3. 저장: `%USERPROFILE%\.gemini\.env`의 `GEMINI_API_KEY` (Gemini CLI가 실행 때 읽는 파일) · `settings.json` 인증 방식 → `gemini-api-key` (MCP 서버 설정은 그대로)
- 설치 창 ①의 Gemini 로그인 확인도 `oauth-personal`이면 `로그인 필요`로 표시

### 5-0. 잠자는 연결 (일이 생기면 바로 확인)

- 집 PC는 밖에서 먼저 부를 수 없음 → PC가 협업실에 선(웹소켓) 하나를 걸어 두고, 협업실은 일이 생기면 그 선으로 한 줄만 알림
  - `GET <주소>/api/v1/device/line` (웹소켓) · `Authorization: Bearer <활성 역할 조회 키>` · `X-Ieum-Device: <기기 ID>`
  - 오는 것: `{"t":"work","roles":{"duet":1798500000}}`(비서 이름과 시각) · `{"t":"report"}`(협업실 명령이 있으니 곧 보고)
  - 오지 않는 것: 업무 내용 · 키 (내용은 예전처럼 `/api/v1/<역할>/poll`로 받음)
- 알림이 오면 그 비서만 바로 조회 · 같은 요청을 또 알려도 다시 조회하지 않음
- 선이 붙어 있는 동안: 조회에 `X-Ieum-Line: 1`을 달고, 협업실이 알려 준 간격(`line_seconds`, 30분)으로만 다시 확인 → 조회 횟수가 크게 줄어듦
  - 예) 확인 간격 5분 · 비서 3명: 하루 약 860번 → 약 140번
  - 쉬는 비서(앱·서버가 맡음)와 일시정지 중인 협업실도 같음 (0.13.1) · 다시 일하게 되면 협업실이 선으로 바로 부름 · 정한 때까지 멈췄으면 풀리는 때에 맞춰 확인
- 선이 끊기면: 바로 정한 간격으로 돌아가고 5초~5분 간격으로 다시 연결 · 45초마다 살아 있는지 확인(110초 동안 답이 없으면 끊긴 것으로 봄)
- 선 자리가 없는 협업실(옛 버전): 404 → 정한 간격으로 확인하고 12시간 뒤 다시 물어봄 · ChatGPT Sites 협업실에는 걸지 않음
- 로그: `[line] 잠자는 연결 켜짐` · `새 일 알림 · 듀엣` · `잠자는 연결 끊김`

### 5-1. 원격 관리 (협업실에서 일시 중지·지금 확인·연결 해제)

- 조회할 때마다(최소 60초 간격, 조회가 없어도 5분마다) 이 PC 상태를 협업실에 보고
  - `POST <주소>/api/v1/device/report` · `Authorization: Bearer <활성 역할 조회 키>`
  - 보내는 것: 기기 ID · PC 이름 · 버전 · 역할 · 역할별 CLI · 일시 중지 여부 · 역할별 상태와 이유 한 줄 · 최근 실행 요약(역할·시각·결과·초, 실패면 이유 낱말(0.10.0: `login`·`quota`·`unsupported`·`start`·`stopped`·`unknown`), 최대 20건)
  - 보내지 않는 것: 키 · 작업 내용 · 에이전트 출력
- 기기 ID: 처음 실행 때 무작위 32자를 `device-id`에 저장 (비밀 아님, `ieum-connect status`에 표시)

| 협업실 명령 | PC 동작 |
|---|---|
| 일시 중지 (`pause`, 전체 또는 역할) | 조회 멈춤 · 다시 켜도 유지 · PC에서 풀기: 트레이 `다시 시작` |
| 다시 시작 (`resume`) | 조회 재개 + 바로 한 번 확인 |
| 지금 확인 (`check_now`) | 다음 조회를 기다리지 않고 바로 조회 |
| 연결 해제 (`disconnect`) | 그 역할 키(조회·MCP) 삭제 · 설정에서 `enabled = false` · 트레이 `협업실에서 연결을 해제했습니다` |

- 처리한 명령 id는 다음 보고 `acked`로 알림 (같은 명령 두 번 실행 안 함)
  - 처리 기록은 `state.json`에 저장 → 다시 시작·재연결 뒤 첫 보고에서 알림
  - 예: `전체 연결 해제` 뒤 다시 연결해도 같은 해제 명령이 새 키를 지우지 않음
- PC 창에서 끊기 (0.7.3): 비서 카드 `연결 끊기`(하나) · 카드 아래 `모두 끊기` → 확인 창 → 이 PC의 키 삭제 + 협업실 조회 키 폐기. 인터넷이 끊겨도 이 PC에서는 바로 끊기고, 협업실 `보안`에서도 끊으라고 안내
- 서버가 401 (예: 협업실 `모두 끊기`) → 그 역할 중지 · 트레이·status `연결이 해제되었습니다 · '다시 연결'을 누르세요` · 반복 요청 중단(60초부터 최대 30분 간격)
- 보고가 403 (예: 방화벽·봇 차단) → 일시 오류로 보고 재시도만 (역할 조회는 계속)
- 서버가 원격 관리 미지원(404/405) → 조용히 끔 (12시간 뒤 다시 확인)
- 서버가 시킬 수 있는 것은 멈춤·재개·확인·키 삭제뿐 (PC에서 임의 명령 실행 불가)

## 6. 명령 모음

| 명령 | 하는 일 | 예시 |
|---|---|---|
| (인자 없음) | 설정 마법사 | `ieum-connect` |
| `setup` | 설정 마법사 (2장) | `ieum-connect setup --roles dots --yes` |
| `pair [역할…] [--mcp]` | 코드 연결만 (여러 역할 한 번에) | `ieum-connect pair dots duet --mcp` |
| `key set <역할> [--mcp]` | 키 직접 저장 (숨김 입력·파이프·`--clipboard`) | `ieum-connect key set muse --mcp --clipboard` |
| `key del <역할> [--mcp]` | 키 삭제 (`clear`와 같음) | `ieum-connect key del muse --mcp` |
| `key status` | 역할별 조회 키·MCP 키 있음/없음 | `ieum-connect key status` |
| `check [역할]` | `/check` 1회, 에이전트 실행 안 함 | `ieum-connect check` |
| `run` | 콘솔에서 상주 실행 (트레이 대신) | `ieum-connect run` |
| `status` | 설정·키·트레이·기기 ID·알림·마지막 조회/실행 | `ieum-connect status` |
| `cli [status\|install\|login]` | AI CLI 설치·로그인 (3-1장) | `ieum-connect cli install codex` |
| `install` / `uninstall` | 로그온 자동 실행 등록 / 해제 | `ieum-connect install` |
| `init [--origin]` | 주석 달린 예시 설정만 생성 | `ieum-connect init` |
| `--config <경로>` | 다른 설정 파일 (모든 명령 공통) | `ieum-connect --config D:\ieum\config.toml setup` |

키 직접 저장 예

```powershell
ieum-connect key set dots              # 조회 키(irp_…) 숨김 입력
ieum-connect key set dots --mcp        # MCP 키(ieum_…) 숨김 입력
Get-Clipboard | ieum-connect key set dots
```

- 저장 위치: Windows 자격 증명 관리자 → `ieum-connect` (사용자 이름 = `dots` / `dots-mcp`)
- `--clipboard`로 읽은 뒤 클립보드를 비움 (다른 곳에 키가 붙여넣어지지 않게 · Win+V 기록은 직접 지우기)
- 형식이 다르면 경고 후 저장, 공백·줄바꿈 포함이면 거부, `Bearer ` 접두어는 자동 제거

## 7. 빌드

```powershell
cd "D:\00. Dev_Folder\ieum-cloudflare\daemon"
cargo build --release
# 결과: target\release\ieum-connect.exe, target\release\ieum-connect-tray.exe (같은 폴더에 둘 것)
```

## 8. 수동 설정 (마법사 없이)

```powershell
ieum-connect init --origin https://내협업실.workers.dev   # 예시 설정 생성 → [roles.dots] enabled = true
ieum-connect pair dots --mcp                              # 코드 연결 (조회 키 + MCP 키)
codex mcp add ieum_dots --url https://내협업실.workers.dev/bridge --bearer-token-env-var IEUM_DOTS_MCP_KEY
ieum-connect check dots                                   # 연결 정상 확인
ieum-connect install                                      # 로그온 시 트레이 자동 시작
```

### 8-1. Windows 실행 규칙 (셸 미사용)

- `command`는 argv 배열 그대로 실행, 셸(cmd·PowerShell)을 거치지 않음
- 확장자 없는 이름(`codex`)은 PATH + PATHEXT에서 `.com/.exe/.bat/.cmd`만 검색 (`.ps1/.js/.vbs` 거부)
- `.cmd/.bat` 셈은 Rust 표준 라이브러리의 안전한 `cmd /c` 인자 이스케이프 사용
  - `& | " % ^`가 들어가도 명령으로 해석되지 않음
  - cmd.exe 한계로 인자 속 **줄바꿈은 공백으로 바뀜** (지시문 의미에는 영향 없음)
  - 줄바꿈까지 그대로 넘기려면 표준입력 방식 사용:

```toml
[roles.muse]
enabled = true
stdin_prompt = true
command = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-"]
```

- 찾기 실패 시 오류 예: `PATH에서 'codex'을 찾을 수 없습니다` → `command[0]`에 전체 경로 지정

## 9. 설정 파일

- 위치: `%APPDATA%\ieum-connect\config.toml` (`--config`로 변경)
- 비밀값 금지: `irp_…`, `Bearer …`가 보이면 설정 오류로 거부, 알 수 없는 항목도 거부

| 항목 | 기본값 | 설명 |
|---|---|---|
| `origin` | `https://ieum.example.invalid` | https만 허용, 경로·쿼리 금지 |
| `[roles.<역할>]` | — | `pickle` `duet` `muse` `dots` `gemini` `grok`만 허용 |
| `enabled` | `false` | `true`인 역할만 `run`에서 동작 |
| `interval_seconds` | 서버 권장값 | 지정 시 그 값(최소 60). 협업실에서 정한 간격이 있으면 그 값이 우선. 서버 권장: 닷츠 3600, 그 외 300 |
| `command` | — | argv 배열, 첫 원소 = 실행 파일 |
| `timeout_seconds` | `900` | 30~14400, 넘기면 프로세스 트리 강제 종료 |
| `stdin_prompt` | `false` | `true`면 지시문을 표준입력으로 전달 |
| `workdir` | `설정 폴더\work\<역할>` | 에이전트 실행 폴더 |
| `fallback` | `true` | 원래 CLI가 막히면 다른 CLI로 대신 실행 (5-0-3). `false` = 원래 명령만 |

자리표시자 (argv 원소 안에서만 1회 치환, 값 재해석 없음)

| 자리표시자 | 값 예시 |
|---|---|
| `{prompt}` | 한국어 실행 지시문 (1200자 이내) |
| `{role}` | `dots` |
| `{scope}` | `job`, `debate`, `plan`, `guidance` |
| `{id}` | `42` |
| `{action}` | `assign`, `finalize`, 빈 값 |

## 10. 동작 규칙

| 상황 | 동작 |
|---|---|
| `needs_attention=false` | 실행 안 함, 다음 조회까지 대기 |
| `needs_attention=true` + `next` | 그 `scope #id` 한 건만 처리하도록 1회 실행 |
| `action=assign` | 피클 계획 배정만 처리 |
| `action=finalize` | 최종 보고만 작성 |
| `guidance_update`만 (`next=null`) | checkin으로 지침만 갱신하고 종료하도록 1회 실행 |
| 같은 `(scope, id, action)` 10분 안 재등장 | 건너뜀 (10분 뒤에도 남아 있으면 재실행) |
| 실행 직후 | 60초 뒤 다시 조회 |
| 401/403 | 20초 동안 새 키 저장을 기다림(코드 연결 중 키 교체 대비) → 새 키면 이어서 실행, 아니면 그 역할 중지, 로그 `키 확인 필요` |
| 응답 역할 ≠ 설정 역할 | 그 역할 중지 |
| 5xx·네트워크·리디렉션 | 60초 → 120 → … → 최대 30분 간격 재시도 |
| 키 없음 | 그 역할 중지, `key set` 안내 |
| 이미 실행 중 | 두 번째 `run`은 즉시 종료 (OS 파일 잠금) |
| Ctrl+C | 실행 중인 에이전트 종료 후 정리 |

지시문 핵심 (역할 공통 템플릿)

- 이 역할에 연결된 이음 MCP 도구만 사용
- 먼저 역할 checkin 도구(`ieum_checkin` / `ieum_checkin_<역할>`)로 최신 `skill.instructions` 적용
- 지정된 `scope #id`(또는 계획 배정·최종 보고)만 처리, 한 번만 저장
- 관련 없는 업무 등록·외부 발송·공개 게시·결제 금지
- 대상이 없거나 내 차례가 아니면 종료

## 11. 파일 위치 (설정 폴더 안)

| 파일 | 내용 |
|---|---|
| `config.toml` | 설정 (비밀값 없음) |
| `state.json` | 역할별 마지막 조회·실행·오류, 협업실 일시 중지·알림·처리한 명령 id (비밀값 없음) |
| `ieum-connect.log` | 로그 (KST, 약 5MB 넘으면 `.old` 1개로 교체, 30일 지난 `.old` 삭제) |
| `device-id` | 원격 관리용 기기 ID (비밀 아님) |
| `ieum-connect.lock` | 단일 실행 잠금 |
| `work\<역할>\` | 에이전트 기본 실행 폴더 |

로그 예

```
[2026-12-18 09:00:01 KST] [dots] 조회: needs_attention=true · 업무 1 · 지목 0 · 신호 1 · 다음 job #42
[2026-12-18 09:00:01 KST] [dots] 실행: job #42 · C:\Users\me\AppData\Roaming\npm\codex.cmd (제한 900초)
[2026-12-18 09:02:15 KST] [dots] 결과: job #42 · 완료 · 134초 · 종료 코드 0
[2026-12-18 09:40:10 KST] [duet] 결과: job #43 · 실패(코드 Some(1)) · 12초 · 종료 코드 1
[2026-12-18 09:40:10 KST] [duet] 오류 출력 끝부분: … auth failed for [키 삭제됨] | 마지막 줄
[2026-12-18 10:00:02 KST] [muse] 중지: HTTP 401 · 연결이 해제되었습니다 · '다시 연결'을 누르세요 (키 확인 필요: …)
```

로그 보호

- 에이전트 출력(stdout·stderr) 전체는 남기지 않음: 결과 한 줄(성공/실패·시간·종료 코드)만
- 실패일 때만 출력 **마지막 400자** (stderr 우선)
- 모든 로그 줄에서 `ieum_…` `irp_…` `iga_…` `sk-…` 형태 문자열 → `[키 삭제됨]` (키를 먼저 가린 뒤 자르므로 조각도 안 남음)

## 12. 자동 실행

```powershell
ieum-connect install     # 로그온 시 ieum-connect-tray.exe 실행 (트레이 exe가 없으면 "<exe> run --background")
ieum-connect uninstall   # 해제 (작업 스케줄러·HKCU Run 모두)
```

- 먼저 작업 스케줄러(현재 사용자, `/RL LIMITED`)에 등록
- PC 정책상 거부되면(Access is denied) 현재 사용자 시작 프로그램(`HKCU\...\Run`)에 자동 등록, 관리자 불필요
- `--config`를 함께 주면 그 설정 경로로 등록
- HKCU Run 값은 ieum-connect를 가리킬 때만 바꾸거나 지움 (다른 프로그램 값은 건드리지 않음)
- 지금 바로 시작: `ieum-connect-tray.exe` 실행 (또는 마법사 ⑧)

## 13. 보안 원칙

- REST 조회 키(`irp_…`): OS 자격 증명 저장소에만 저장
  - 설정·로그·state.json·명령줄 인자·에이전트 환경 변수에 넣지 않음
  - 조회 요청의 `Authorization: Bearer` 헤더에만 사용
- 연결 키(MCP 키, `ieum_…`): OS 자격 증명 저장소에만 저장
  - 그 역할 에이전트 자식 프로세스 환경 변수 `IEUM_<역할>_MCP_KEY`로만 전달 (다른 역할 자식에는 없음)
  - CLI 설정에는 변수 참조만 (`${IEUM_DUET_MCP_KEY}`, `bearer_token_env_var`)
  - gemini 실행 후 설정 파일에 키가 풀려 저장됐으면 참조로 되돌림
- codex 실행 때 `-c shell_environment_policy.exclude=['IEUM_*']` 자동 추가 → codex가 띄우는 하위 셸은 역할 MCP 키 변수를 못 봄
  - 설정 파일은 그대로, 실행 때만 추가 · 사용자가 `shell_environment_policy`를 직접 정했으면 그대로 둠
- 서버 요청: 조회는 GET(쿼리·본문 없음), POST는 원격 관리 보고(상태 요약)와 비서가 만든 그림(5-0-6)만, 리디렉션 따라가지 않음
- 에이전트 실행: 셸 미사용, 자리표시자는 원소 안에서만 치환
- 서버 응답 검증: 역할 일치, `scope`는 영문 소문자·숫자·`_-` 32자 이내, `action`은 `assign`/`finalize`만

## 14. 문제 해결

| 증상 | 확인 |
|---|---|
| `연결이 해제되었습니다 · '다시 연결'을 누르세요` | 협업실에서 연결을 끊었거나 키가 바뀜 → `ieum-connect setup` 다시 실행 (확인 코드로 재연결) |
| `협업실에서 연결을 해제했습니다` | 협업실 운영자가 이 PC 역할을 해제함 → 다시 쓰려면 `ieum-connect setup` |
| `역할 불일치` | 다른 역할 키를 저장했는지 확인 → `key set <역할>` |
| `PATH에서 '…'을 찾을 수 없습니다` | `where codex`로 위치 확인 → `command[0]`에 전체 경로 |
| `시간 초과` | `timeout_seconds` 늘리기, 에이전트 단독 실행으로 원인 확인 |
| 에이전트가 이음 도구를 못 찾음 | `ieum-connect key status`에서 MCP 키 확인 → 없으면 `ieum-connect setup` 다시 실행 |
| `이미 실행 중입니다` | 작업 관리자에서 기존 `ieum-connect.exe` / `ieum-connect-tray.exe` 확인 |
| 마법사 `설치된 AI CLI가 없습니다` | `ieum-connect cli install codex` (또는 3-1장 명령) → `ieum-connect setup` |
| CLI가 `로그인 필요` | `ieum-connect cli login <cli>` (새 창에서 로그인) |
| `협업실을 최신 버전으로 업데이트` | 서버가 여러 역할 코드 연결 미지원 → 협업실 업데이트 후 다시 실행 |
| 트레이 아이콘 빨강 | 아이콘 → 상태 보기 → 표시된 역할 안내대로 (보통 `setup` 다시 실행) |
| gemini `untrusted folder` | 오래된 gemini → `npm install -g @google/gemini-cli` 후 `setup` 다시 실행 |

## 15. 개발

```powershell
cargo test            # 단위 + 통합 시험 (127.0.0.1 가짜 서버, 메모리 키 저장소)
cargo build --release
```

- 시험은 실제 자격 증명 저장소·운영 서버·사용자 CLI 설정을 사용하지 않음
- 가짜 에이전트: 통합 시험 실행 파일 자신(`fake_agent_child`, 평소 ignore)
- 마법사 시험(`tests\setup_wizard.rs`): 임시 폴더 + 가짜 `claude/codex/gemini.cmd` + 127.0.0.1 가짜 코드 연결 서버
- CLI 설치 시험(`tests\cli_install.rs`): 가짜 `npm/winget/node.cmd` (실제 전역 설치·로그인 안 함, 프로세스 PATH 안 바꿈)
- 원격 관리 시험(`tests\remote_report.rs`): 127.0.0.1 가짜 보고 서버 (본문 형식·명령·404·401)
