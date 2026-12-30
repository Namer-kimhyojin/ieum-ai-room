# Cloudflare에 이음 설치하기

> ChatGPT Sites 없이 내 Cloudflare 계정에 이음을 올립니다. 현재 버전 **1.50.1** · [설계안](../design-cloudflare-unified.md)

> **기본 정책** · 이음은 피클 중심 협업입니다. 기본은 REST API와 각 앱의 기본 기능으로 **PC 없이** 동작합니다. PC 연결 도구는 편의를 위한 **선택 사항**입니다.

## 설치 세 가지

| 방법 | 언제 | 시작 |
|---|---|---|
| 설치 파일 (추천) | Windows 10·11 | [ieum-install.cmd](https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd) 두 번 클릭 → `scripts/install-cloudflare.mjs`가 1~5단계를 대신함 |
| 스킬로 설치 | Claude Code가 있을 때 | [ieum-install.zip](../../downloads/ieum-install.zip) 추가 → `이음을 Cloudflare에 설치해 줘.` |
| 직접 설치 | 명령을 직접 실행할 때 | 아래 1~5단계 |

## 이 단계에서 되는 것과 안 되는 것

| 구분 | 내용 |
|---|---|
| 됨 | 소유자 웹 화면 `/room`: 업무, 토론, 문서 제작, 공동 자료실, 협업 운영 |
| 됨 | 피클 브라우저 연결(`/agent`), 듀엣 Claude OAuth, **앱 연결 `/mcp`(OAuth·역할 선택, 닷츠 포함)**, 연결 키 `/bridge`, REST v2 |
| 됨 | 서버 자동 실행(5분 Cron): 듀엣 루틴 호출, 닷츠 클라우드 실행(Workers AI) · 협업 운영에서 역할별 켜기 |
| 선택 | PC 연결 도구(ieum-connect): Windows PC에서 CLI 실행 · 없어도 모든 기능 동작 |

## 준비

- **Cloudflare 회원가입이 먼저** · [가입 페이지](https://dash.cloudflare.com/sign-up)에서 이메일·비밀번호로 가입하고 확인 메일의 링크 누르기 (무료 요금제 가능, 카드 등록·도메인 불필요 · 계정이 있으면 건너뛰기)
- Node.js 24 이상, Git · Python은 배포 파일을 새로 만드는 개발자만 필요(1.31.0부터 없으면 저장소에 든 파일을 그대로 씀)
- Windows에서는 빌드 전에 `PYTHONUTF8=1` 설정 (한글 파일 인코딩 오류 방지)

## 1. 저장소 받기와 로그인

```sh
git clone --branch v1.50.1 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git
cd ieum-ai-room
npm ci
npx wrangler login
```

- 로그인 창이 뜨면 위에서 가입한 Cloudflare 계정으로 로그인
- 처음 배포할 때 `workers.dev`에 쓸 이름을 물으면 원하는 영문 이름을 입력. 예: `내계정` → `https://ieum.내계정.workers.dev`

## 2. 저장소(D1 2개) 만들기

```sh
npx wrangler d1 create ieum          # 업무 DB → REPLACE_WITH_D1_DATABASE_ID 자리에
npx wrangler d1 create ieum-files    # 파일 DB → REPLACE_WITH_FILES_DATABASE_ID 자리에
npx wrangler d1 migrations apply ieum --remote
npx wrangler d1 migrations apply ieum-files --remote
```

- 파일은 R2 대신 파일 전용 D1(`FILES`)에 512KiB 조각으로 저장 → **카드 등록 없이 무료 요금제로 사용 가능**
- 무료 한도: DB 하나당 500MB, 계정 전체 5GB. 파일 DB가 차면 업로드가 실패하므로 오래된 자료를 정리하거나 유료 요금제(DB당 10GB)로 전환
- R2를 쓰고 싶으면 `wrangler.toml`의 `FILES` 블록 대신 `[[r2_buckets]] binding = "BUCKET"`을 넣으면 그대로 동작

## 3. 첫 배포로 주소 확인

```sh
IEUM_ORIGIN=first npx wrangler deploy
```

- PowerShell: `$env:IEUM_ORIGIN="first"; npx wrangler deploy`
- `first`는 주소를 아직 모르는 첫 배포에만 씀 · `v1.17.0` 이하 소스에서는 `first` 없이 `npx wrangler deploy`
- 출력 예: `https://ieum.내계정.workers.dev`
- 이 주소가 협업실 주소. OAuth와 Drive 콜백에 들어가므로 바로 다시 빌드해야 함

```sh
IEUM_ORIGIN=https://ieum.내계정.workers.dev npx wrangler deploy
```

- PowerShell: `$env:IEUM_ORIGIN="https://ieum.내계정.workers.dev"; npx wrangler deploy`
- 이후 배포할 때마다 같은 `IEUM_ORIGIN`을 지정. 빠지면 배포가 멈추고 사이트는 바뀌지 않음(`v1.17.0` 이하는 멈추지 않고 앱 연결이 모두 404가 됨)
- 주소는 `wrangler deploy` 명령에 넣기. `npm run build`에만 넣으면 배포 때 다시 빌드하면서 빠짐

## 4. 소유자 로그인 (내장 · 설정 코드 + 패스키)

```sh
npx wrangler d1 migrations apply ieum --remote   # 로그인 테이블 포함
node scripts/setup-code.mjs                      # 설정 코드 발급
```

- `ieum-setup-code.txt`에 한 번만 쓰는 설정 코드가 저장됨 (Cloudflare에는 코드의 해시만 등록)
- 브라우저로 `https://{내 협업실}/room` → 로그인 화면 → 설정 코드 입력 → **패스키 등록**(지문·얼굴·PIN·휴대폰)
- 이후 로그인: "패스키로 로그인" 한 번
- PC에 지문·PIN이 없으면 **휴대폰 QR로 등록·로그인**(두 기기 모두 블루투스와 인터넷 필요, Chrome·Edge 128 이상 권장)
- 새 기기 추가(로그인한 기기가 있을 때): 협업 운영 → 보안 → 내 로그인 → `휴대폰 추가 (QR)` 또는 `이 기기 추가` · 설정 코드 없이 본인 확인(지문/PIN) 후 등록, 그 세션에만 묶인 5분짜리 요청
- 로그인한 기기가 없거나 패스키 분실: `node scripts/setup-code.mjs` 다시 실행 → 새 코드로 등록 (기존 업무함 그대로)
- 업데이트 방법 안내: 협업 운영 → 업데이트 탭 (`#operations-update`)
- 로그인 유지: 14일 동안 쓰지 않으면 끝남, 최대 90일. 로그아웃 / 모든 기기 로그아웃은 보안 탭(`/room#operations-security`)
- 대시보드 설정, 카드 등록, 비밀값 직접 입력 **필요 없음**

### 선택 · Cloudflare Access로 로그인

- `wrangler.toml`에서 `IEUM_AUTH = "access"`로 바꾸고 아래를 설정
- Zero Trust → Access → Self-hosted 앱: 소유자 페이지(`/room*`, `/api/*`, `/oauth/authorize` 등)는 Allow, 외부 AI 경로(`/mcp`, `/bridge`, `/oauth/token`, `/agent`, `/role-api/*` 등)는 Bypass
- `npx wrangler secret put ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `IEUM_OWNER_EMAIL`
- 이음은 Access JWT의 서명·발급자·AUD·만료·이메일을 검증하고, 외부에서 넣은 로그인 헤더는 항상 지움
- 협업실을 쓰다가 Access 로그인이 끝나면 `다시 열기`가 나옴 → 누르면 회사 로그인 창 → 로그인하면 하던 단계로 돌아옴. 화면이 보내는 요청에 `X-Requested-With: XMLHttpRequest`를 넣어 Access가 401로 답하게 함

## 5. 확인

- 패스키 등록 후 빈 업무함이 보이면 성공
- 로그인 없이 `/room` → `/login` 으로 이동, `/api/state` → `401 소유자 계정으로 로그인하세요.`

## 6. 비서 연결

| 비서 | 권장 연결 (1개) | 입력 예 |
|---|---|---|
| 피클 | 전용 브라우저 `/agent` | 협업 운영 → 피클 → 연결 시작 → 피클 화면의 6자리 번호 직접 입력 → 승인 |
| 듀엣 | Claude 맞춤 커넥터 `/bridge` (OAuth) | claude.ai → 설정 → 커넥터 → 맞춤 커넥터 추가 → `https://{내 협업실}/bridge` |
| 뮤즈 | 앱 연결 `/mcp` (OAuth, 역할 선택) | 앱의 커넥터 추가 → `https://{내 협업실}/mcp` → 이음 승인 화면에서 ‘뮤즈’ |
| 닷츠 | 앱 연결 `/mcp` (OAuth, 역할 선택) | PC 웹에서 `chatgpt.com/plugins` → ＋ → Add custom MCP server → `https://{내 협업실}/mcp` · OAuth → Create as a plugin → 설치 → ‘닷츠’ |
| 제미나이 | 앱 연결 `/mcp` (OAuth, 역할 선택) | 웹 Gemini → 설정 → 연결된 앱(Connected Apps·Connectors) → 맞춤 앱(Custom apps·+ Custom) → `https://{내 협업실}/mcp` → ‘제미나이’ · 메뉴가 없으면 PC 연결 도구(Antigravity CLI) |
| 그록 | 앱 연결 `/mcp` (OAuth, 역할 선택) | Grok → 커넥터 → 새 커넥터 → 맞춤(Custom) → `https://{내 협업실}/mcp` → ‘그록’ · 유료 요금제 |

- 나머지 방식(연결 키 `/bridge`, Meta 전용 OAuth, 브라우저)은 협업 운영의 ‘다른 연결 방식 (고급)’에 있습니다.
- 같은 역할로 새 앱을 승인하면 이전 연결은 끊깁니다. 해제: 협업 운영 → 비서 카드 ‘세부 설정·기록’ → ① 이음 연결 → 앱 연결 ‘해제’ (전체 목록: 보안 → 연결된 비서)
- MCP를 못 쓰는 환경(GPT Actions, 스크립트, 루틴)은 REST v2를 씁니다. 같은 토큰·같은 도구입니다.

```sh
# 연결 키(협업 운영 → 자세한 설정·기록 → 비서 세부 설정·기록 → 다른 연결 방식 (고급) → 연결 키 설정) 또는 앱 연결 토큰
# 닷츠의 앱 연결 토큰은 ieum_checkin 대신 ieum_checkin_dots
curl -X POST https://{내 협업실}/api/v2/tools/ieum_checkin \
  -H "Authorization: Bearer $IEUM_KEY" -H "Content-Type: application/json" -d '{}'
```

- 도구 목록: `GET /api/v2/tools` · OpenAPI(GPT Actions 가져오기용): `GET /api/v2/openapi.json?role=dots&auth=key` (`auth=key`를 붙이면 연결 키로 되는 도구만 나옴)
- 도구는 모두 `POST`로 부릅니다. 넣을 것이 없으면 본문은 `{}`입니다. 요청 하나는 50만 바이트까지입니다. 예) 토론 자료 `file_add`는 파일 350 KB, 한글 15만 자까지

| 답 | 뜻 | 할 일 |
|---|---|---|
| 200 `ok: true` | 실행됨 | `result` 사용 |
| 200 `ok: false`, `paused: true` | 협업실 일시정지 중 · 저장되지 않음 | 끝내고 다음 예약 때 다시 확인 |
| 400 | 입력이 틀림 · `error`에 칸 이름과 한도 | 그 칸을 고쳐 다시 보내기 |
| 403 `role_off: true` | 사용자가 이 비서를 꺼 둠 | 끝내기 |
| 5xx | 이음 쪽의 일시적인 문제 | 같은 `request_id`로 잠시 뒤 다시 보내기 |

## 7. 자동 실행 · 방식 선택

협업 운영 → 자세한 설정·기록 → **비서별 자동 실행**(`/room#operations-ways`)에서 비서마다 하나만 고릅니다. 고르지 않은 방식은 쉽니다.

- **앱** (추천 · PC 불필요): 각 AI 앱의 예약이 확인. 예: 피클 REST 매일, 뮤즈 REST 5분, 닷츠 ChatGPT 예약 1시간
- **서버** (PC 불필요): 듀엣 Claude 루틴, 닷츠 클라우드 실행 · 확인 간격·지금 실행·최근 기록
- **PC** (선택 · PC 필요): `irm https://ieum.내계정.workers.dev/connect.ps1 | iex` → 코드 하나로 연결 → 연결된 PC에서 지금 확인·일시 중지·연결 해제

- 자세한 사용법: [협업 운영 안내](connections.md#비서별-자동-실행--방식-선택)

## 보안

- 중요한 작업(키 발급, PC·브라우저 연결 승인, 모든 비서 연결 끊기, PC 연결 해제)은 지문 재확인
- 보안 화면: 연결된 비서(하나만 끊기: ‘끊기’ 두 번) · 내 로그인(로그인 세션·패스키) · 보안 기록, 문제 시 **모든 비서 연결 끊기**
- 승인 화면 경고: 메시지로 받은 코드는 입력하지 마세요
- 키와 피클 전용 브라우저는 60일 미사용 시 만료 · 앱 연결은 30일 미사용 시 끊김, 계속 써도 90일마다 재승인
- 앱에 넣는 키와 PC 연결 도구의 키는 따로라서 한쪽을 새로 만들어도 다른 쪽은 그대로 · 키 복사 60초 뒤 클립보드 정리

## 업데이트 (1.11.x · 1.12.x · 1.13.x · 1.14.x · 1.15.x · 1.16.x · 1.17.0 · 1.18.0 · 1.19.0 · 1.20.0 · 1.21.0 · 1.22.0 · 1.23.0 · 1.24.0 · 1.25.0 · 1.26.0 · 1.26.1 · 1.27.0 · 1.27.1 · 1.28.0 · 1.29.0 · 1.30.0 · 1.30.1 · 1.30.2 · 1.31.0 · 1.32.0 · 1.32.1 · 1.33.0 · 1.34.0 · 1.34.1 · 1.34.2 · 1.35.0 · 1.36.0 · 1.37.0 · 1.38.0 · 1.39.0 · 1.40.0 · 1.41.0 · 1.42.0 · 1.43.0 · 1.44.0 · 1.45.0 · 1.45.1 · 1.46.0 · 1.47.0 · 1.48.0 · 1.48.1 · 1.48.2 · 1.49.0 · 1.50.0 → 1.50.1)

```sh
git clone --branch v1.50.1 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git ieum-1.50.1
cd ieum-1.50.1
npm ci
node scripts/update-cloudflare.mjs check --origin https://ieum.내계정.workers.dev                       # 읽기만 함
node scripts/update-cloudflare.mjs apply --origin https://ieum.내계정.workers.dev --approved-from 1.21.0  # 확인한 버전
```

- `check`: 지금 버전, 새 버전, 적용할 마이그레이션, 직접 바꾼 설정을 보여 줌 · 지금 사이트에 더한 연결(R2, `[vars]` 등)은 Cloudflare에서 읽고, 예전 폴더가 있으면 `--from <예전 폴더>`로 바꾼 줄도 찾음
- 직접 더한 설정이 새 설정에 없으면 `apply`, 설치 파일, 자동 업데이트(PC·GitHub) 모두 바꾸지 않고 멈춤 · 이름을 알려 줌
- `apply`: 빌드 → 되돌릴 지점 기록(`ieum-update.json`) → 마이그레이션 → 배포 → 버전·OAuth 확인
- 내 도메인, 다른 Worker 이름, R2, Cloudflare Access를 쓰면 설정을 합친 파일을 `--config`로 넘기기
- 다른 버전으로 내려가거나, 확인한 버전과 지금 버전이 다르면 멈춤
- 되돌리기: `npx wrangler rollback <previous_version_id> --name ieum` · 데이터까지 되돌리면 그 뒤 업무가 사라짐
  - **1.36.0이나 그 앞 버전으로 되돌리기 전에** ‘승인 없이 올리기’를 쓰고 있으면 이 차례로 먼저 끄기 · 앞 버전은 이음이 혼자 예약한 글을 멈추지 못함
    1. 지금 버전의 화면에서 `콘텐츠 → 자동 설정` 열기
    2. ‘내가 승인한 뒤 올리기’를 고르고 저장
    3. `콘텐츠` 첫 화면의 ‘예약한 글’에 내가 승인한 글만 남았는지 보기 · 저절로 예약한 글은 ‘승인 기다리는 글’로 옮겨짐
    4. 그다음 되돌리기 · 이미 되돌렸다면 ‘예약한 글’마다 `멈추고 고치기` 누르기
- 파일을 R2에 두어 `ieum-files`가 없는 설치는 새로 만들지 않고 `BUCKET`을 합친 파일로 올리기
- 업무·토론·파일은 그대로 유지
- PC 자동 업데이트(Windows): 설치 파일의 질문에 `y` 또는 `node scripts/pc-update.mjs on --origin https://ieum.내계정.workers.dev` · 끄기 `off` · 지금 상태 `status` · 앞 버전으로 `undo` · 설치 파일은 더 새 버전이 나와 있을 때도, 바꾸지 않으면 끄기와 되돌리기를 물음
  - 작업 스케줄러 `ieum-update`(현재 사용자, 관리자 권한 없음)가 매일 12:20~13:20 사이에 한 번 `%USERPROFILE%\ieum\auto-update.mjs`를 실행 · 그때 꺼져 있었으면 켜진 뒤 이어서
  - 공개 `version.json`과 협업실 `/connect/version` 비교 → 처음 본 지 20시간이 지나면 태그 묶음을 받아 `github-update.mjs`와 같은 규칙으로 `apply` · 이미 있는 표를 바꾸는 버전과 직접 더한 설정은 기다림
  - 올린 뒤 버전·화면·로그인·OAuth를 확인하고 40초 안에 열리지 않으면 `wrangler rollback` · 되돌린 버전은 건너뜀 · 새 표는 남음
  - 기록 `auto-update.json`·`auto-update.log`(번호는 가림) · 토큰은 wrangler가 보관한 로그인을 그대로 쓰고 읽거나 옮기지 않음
- GitHub 자동 업데이트: [`downloads/ieum-update.yml`](../../downloads/ieum-update.yml)을 내 **비공개** 저장소의 `.github/workflows/`에 두고 비밀값 `CLOUDFLARE_API_TOKEN`(Workers 편집 + D1 편집) · `CLOUDFLARE_ACCOUNT_ID` · `IEUM_ORIGIN` 등록 → 매일 03:17(한국) 공식 저장소의 가장 새 `v*.*.*` 태그로 `scripts/github-update.mjs` 실행 · 예약 실행은 마이그레이션이 없거나 새 표와 그 색인만 만들 때 `apply`, 이미 있는 표를 바꾸면(열 추가 포함) 기다림(Run workflow `update` 또는 변수 `IEUM_AUTO_MIGRATE=yes`) · `ieum-update.json`은 실행 결과 파일로 30일 보관
- 1.50.0 → 1.50.1은 새 마이그레이션 `0057_reads.sql`(저장소 읽기 줄이기: 찾는 길 8개 추가, 자료는 바뀌지 않음)이 있음 · **배포 전에** 같은 순서로 적용 · D1 무료 요금의 하루 읽기 한도(500만 줄)를 넘어 협업실이 멈추던 것을 줄임
- 1.49.0 → 1.50.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 한마디 창에 ‘진행 방식 한 장’, ‘문서 제작’ 자리에 지식 노트, 결과물 선반과 지식 창고, 작업실에 ‘오늘 한 일’ 판이 생김
- 1.48.2 → 1.49.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 한마디 창이 메인 비서에게 일 나누기를 맡기고, 작업실에 ‘바로 가기’ 줄과 옵시디언 연결 줄이 생김
- 1.48.1 → 1.48.2는 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 이미 연결된 컴퓨터에서 다시 연결할 때 ‘코드 맞추기’ 위에 “이미 연결되어 있습니다” 안내가 나옴
- 1.48.0 → 1.48.1은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 제미나이 연결 첫 화면에 ‘되는 계정’ 갈림길과 ‘컴퓨터에 설치해서 연결’ 단추가 생김
- 1.47.0 → 1.48.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 한마디 창이 일 종류 대신 일의 끝(보고·게재·쌓기)과 시작 방법(바로 나누기·협의부터)을 고르게 바뀜 · 쓰던 업무와 연결은 그대로
- 1.46.0 → 1.47.0은 새 마이그레이션 `0056_line.sql`(잠자는 연결: 칸 2개 추가)이 있음 · **배포 전에** 같은 명령으로 적용 · `wrangler.toml`에 선 자리 묶음(`[[durable_objects.bindings]]`의 `LINE`과 `[[migrations]]`의 `v1`)이 새로 생김 → `wrangler.toml`을 직접 고쳐 쓰고 있다면 새 태그의 그 두 묶음을 옮겨 넣기(빠져도 예전처럼 동작하고 PC는 정한 간격으로 확인) · 선 자리는 배포할 때 저절로 생기며 Workers 무료 요금제에서 됨 · 한번 넣은 `[[migrations]]` 묶음은 다음 배포에도 그대로 두기 · PC 연결 도구 0.13.0(쓰던 PC는 트레이 메뉴의 ‘새 버전으로 업데이트’를 눌러 바꿈 · 바꾸기 전에는 정한 간격 그대로) · 쓰던 업무와 연결은 그대로
- 1.45.1 → 1.46.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 협업실 첫 화면이 작업실이 되고(업무함은 `/room#jobs`), 관리자 메뉴가 작업실·일감·결과물·협업 운영으로 줄어듦 · 쓰던 업무와 연결, PC 연결 도구는 그대로
- 1.45.0 → 1.45.1은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 지식 창고가 옵시디언 글을 읽어 올 때 `node_modules` 같은 프로그램 폴더를 건너뜀
- 1.44.0 → 1.45.0은 마이그레이션 없음 · 작업실에서 연결된 비서를 메인으로 삼을 수 있고(피클은 그동안 쉼), 메인을 맡은 비서는 `ieum_main`으로 일 나누기와 최종 보고를 함
- 1.43.0 → 1.44.0은 마이그레이션 없음 · 새 업무에 ‘기다리는 시간’이 생기고, 넘길지 물은 뒤 낮 2시간 동안 답이 없으면 이음이 넘김(운영 설정에서 끌 수 있음) · 쓰던 업무와 연결은 그대로
- 1.42.0 → 1.43.0은 마이그레이션 없음 · 작업실 ‘문 밖’에 ‘모두 부르기’가 생김 · 쓰던 업무와 연결은 그대로
- 1.41.0 → 1.42.0은 새 마이그레이션 `0055_knowledge.sql`(지식 창고 표 두 개 추가)이 있음 · **배포 전에** 같은 명령으로 적용 · 화면 이름이 ‘원탁’에서 ‘작업실’로 바뀜 · 쓰던 업무와 연결은 그대로
- 1.40.0 → 1.41.0은 마이그레이션 없음 · 원탁 화면과 ‘함께 의논하기’가 생김 · 쓰던 업무와 연결은 그대로
- 1.39.0 → 1.40.0은 새 마이그레이션 `0054_note_field`(옵시디언 글의 분야를 고른 기록: 표 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용 · 옵시디언 글 모양·분야·첫 화면과 폴더 연결이 생김 · 쓰던 업무와 연결은 그대로
- 1.38.0 → 1.39.0은 마이그레이션 없음 · 연결 마법사 2단계, 피클 대신 마감, 지식 노트 만들기가 생김 · 쓰던 업무와 연결은 그대로
- 1.37.0 → 1.38.0은 마이그레이션 없음 · 지난 업무 찾기와 옵시디언으로 보내기가 생김 · 쓰던 업무와 연결은 그대로
- 1.36.0 → 1.37.0은 새 마이그레이션 `0053_manage`(늦은 일을 챙긴 기록: 표 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용 · 만들던 콘텐츠와 쓰던 연결은 그대로
- 1.35.0 → 1.36.0은 마이그레이션 없음 · 비서 연결 화면이 QR과 단추로 바뀜 · 쓰던 연결은 그대로
- 1.34.2 → 1.35.0은 새 마이그레이션 `0052_route_test`(창을 닫아도 이어지는 테스트: 표 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용 · 쓰던 연결과 자료는 그대로
- 1.34.1 → 1.34.2는 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 조회 키를 휴대폰에서 바로 만드는 QR, 맞지 않는 키로 들어오는 앱 알림
- 1.34.0 → 1.34.1은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 첫 화면에 휴대폰으로 여는 QR, 로그인 뒤 다른 사이트로 넘어가지 않게 막음
- 1.33.0 → 1.34.0은 새 마이그레이션 `0051_role_key`(비서 키의 앱 자리와 PC 자리: 표 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용 · 지금 쓰는 키는 그대로 됨
  - 설치 파일이나 `undo`로 1.33.0에 되돌리면 1.34.0에서 만든 키를 앞 버전 자리로 옮겨 이어 씀 · 앞 버전은 비서마다 자리가 하나라, 한 비서를 PC와 앱에 함께 연결했으면 조회 키는 PC 것, 연결 키(MCP)는 앱 것이 남고 나머지는 401 → 다시 연결
  - `wrangler rollback`만 하면 키를 옮기지 않음 · 1.34.0에서 만든 PC의 연결 키(MCP)와 앱 조회 키는 401 → 다시 연결
- 1.32.1 → 1.33.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 계정 연결을 한 단계씩 안내 · 이미 연결한 계정은 그대로
- 1.32.0 → 1.32.1은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 새 메타 앱의 인스타그램 연결
- 1.31.0 → 1.32.0은 새 마이그레이션 `0050_content`(콘텐츠 발행: 표 6개 추가)가 있음 · **배포 전에** 같은 명령으로 적용, 기존 데이터는 그대로 · PC 도구 0.12.1은 업데이트 실패 때 되돌리기·예전 버전 막기
- 1.30.2 → 1.31.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · 실행 파일이 없는 설치본도 PC 도구를 GitHub 공식 파일로 설치 · PC 도구 0.12.0은 비서 하나씩 연결
- 1.30.1 → 1.30.2는 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · PC 도구 0.11.2는 업데이트 확인·아이콘·피클 기본값
- 1.30.0 → 1.30.1은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · PC 도구 0.11.1은 필요한 프로그램 자동 설치
- 1.29.0 → 1.30.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · PC 도구 0.11.0은 ChatGPT Sites 협업실 지원
- 1.28.0 → 1.29.0은 새 마이그레이션 `0049_onedrive`(원드라이브 연결: 표 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용, 기존 데이터는 그대로
- 1.27.1 → 1.28.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨 · PC 도구 0.10.0은 이음 아이콘의 ‘업데이트’로 받음
- 1.27.0 → 1.27.1은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨
- 1.26.1 → 1.27.0은 새 마이그레이션 `0048_room_pause`(협업실 일시정지: 표 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용, 기존 데이터는 그대로
- 1.21.0 → 1.22.0 → 1.23.0 → 1.24.0 → 1.25.0 → 1.26.0 → 1.26.1은 마이그레이션 없음
- 1.20.0 → 1.21.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨
- 1.19.0 → 1.20.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨
- 1.18.0 → 1.19.0은 새 마이그레이션 `0047_plan_report`(결과 문서 맡기기: 배정 요청에 열 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용, 기존 데이터는 그대로
- 1.17.0 → 1.18.0은 새 마이그레이션 `0046_role_runner`(비서별 실행 방식: 표 1개·열 1개 추가)가 있음 · **배포 전에** 같은 명령으로 적용, 기존 데이터는 그대로
- 1.14.x · 1.15.x · 1.16.x → 1.17.0은 마이그레이션 없음 · 새 태그로 받아 배포만 하면 됨
- 1.13.x에서 올 때는 새 마이그레이션 `0045_push_usage`(휴대폰 알림·비서별 사용량 표 5개 추가)가 있음 · 같은 명령으로 적용, 기존 데이터는 그대로
- 1.12.x → 1.13.0은 새 마이그레이션 `0044_grok_role`(그록 결과 열 3개 추가)이 있음 · 위 `d1 migrations apply ieum --remote`로 적용, 기존 데이터는 그대로

## 선택 · 파일 보관함(Google Drive·원드라이브), 닷츠 이벤트

- 새 설치: `node scripts/setup-code.mjs`가 `IEUM_EVENTS_KEY`와 `GOOGLE_DRIVE_TOKEN_KEY`가 모두 없을 때만 `IEUM_EVENTS_KEY`를 만들어 등록함 (값은 출력하지 않음)
- 기존 설치: `node scripts/setup-code.mjs --key-only` · 설정 코드는 새로 만들지 않음
- `GOOGLE_DRIVE_TOKEN_KEY`가 있으면 Google 연결은 그 값을 먼저 사용, 없으면 `IEUM_EVENTS_KEY`에서 용도를 나눠 만든 키를 사용
- 두 값을 지우거나 바꾸면 저장된 연결을 읽지 못해 다시 연결해야 함

직접 등록하려면:

```sh
npx wrangler secret put GOOGLE_DRIVE_TOKEN_KEY   # 무작위 32바이트 16진수 64자
npx wrangler secret put IEUM_EVENTS_KEY          # 무작위 32바이트 16진수 64자
```

- 값 만들기 예: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
- Drive OAuth 리디렉션 URI: `https://{내 협업실}/api/drive/callback`
- 원드라이브 리디렉션 URI: `https://{내 협업실}/api/onedrive/callback`

## 기존 ChatGPT Sites 설치

- 바뀐 것 없음. `IEUM_AUTH`가 없으면 기존처럼 ChatGPT 로그인 헤더를 사용
- Sites 자료를 Cloudflare로 옮기는 방법은 아직 정해지지 않음 (설계안 §9)

## 확인 필요

- `workers.dev` 주소에서 Access **경로별 Bypass**가 되는지. 안 되면 Cloudflare에 연결한 내 도메인(예: `ieum.내도메인.com`)을 Worker 사용자 지정 도메인으로 연결해 사용
