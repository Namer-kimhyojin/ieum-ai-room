# 설계안 · Cloudflare 이전과 연결 통합

> 상태: 초안 · 기준 버전 1.11.0 · 작성 2026-12-17 · 현재 1.12.0에서 P0·서버 자동 실행 반영
> P0 구현: `worker/access-auth.js`, `wrangler.toml`, 설치 안내 [cloudflare.md](reference/cloudflare.md)

## 1. 목표

- **어느 AI든 같은 방법으로 연결**: 비서마다 다른 주소·키·인증을 없앰
- **기능 손실 없음**: 업무·토론·파일·자율 협업·보고서 기능을 그대로 유지
- **ChatGPT Sites 의존 제거**: Claude Code 등 어디서든 설치 가능
- 원칙
  - 서버 로직(`worker/*.js`)은 고치지 않고 **입구(인증·라우팅)만 바꿈**
  - 옛 연결은 유예 기간 동안 계속 동작

## 2. 바뀌는 점 한눈에

| 항목 | 현재 (1.11.0) | 변경 후 |
|---|---|---|
| 호스팅 | ChatGPT Sites | Cloudflare Workers (D1·R2 그대로) |
| 소유자 로그인 | Sites가 넣는 `oai-authenticated-user-id` | Cloudflare Access (이메일 인증) |
| 비서 진입 경로 | 7개: `/mcp`, `/bridge`, `/muse/bridge`, `/muse-work/bridge`, `/role-api`, `/api/v1`, 브라우저 페어링 | **3개**: `/mcp`, `/api/v2`, `/agent`(브라우저) |
| 비서 인증 | 6종: 계정, 역할 키, 듀엣 OAuth, 뮤즈 시험 OAuth, 뮤즈 업무 OAuth, REST 키 | **2종**: 역할 OAuth 토큰, 브라우저 세션 |
| 비서 연결 절차 | 비서마다 2~4단계, 방식이 모두 다름 | **모든 비서가 같은 3단계** |
| 서버 자체 예약 | 없음 (외부 예약에 의존) | Cron Trigger로 5분마다 점검 |
| 설치 | `$ieum-install` (ChatGPT 전용) | Claude Code 스킬 + `wrangler deploy` |

## 3. 전체 구조

```text
                         ┌──────────── Cloudflare Access ────────────┐
소유자 브라우저 ─────────▶ │ /room  /api/*  /oauth/authorize(승인 화면) │
                         └───────────────────────────────────────────┘
듀엣(Claude 커넥터) ─┐
닷츠(ChatGPT 커넥터) ─┼─ OAuth 토큰 ─▶ /mcp      ─┐
뮤즈(MCP 지원 앱) ───┘                           ├─▶ invokeRole(역할 권한 검사) ─▶ D1 · R2
스크립트·루틴·GPT Actions ─ 같은 토큰 ─▶ /api/v2 ─┤
피클(전용 브라우저) ─ 브라우저 세션 ─▶ /agent ────┘
                                   Cron(5분) ─▶ ieum_cycle ─▶ 듀엣 트리거 · 닷츠 이벤트
```

## 4. 구성요소 설계

### 4.1 호스팅 · Cloudflare Workers

- 런타임이 같아 코드 변경 없이 올라감 (`env.DB`, `env.BUCKET`를 그대로 사용)
- 추가 파일: `wrangler.toml`

```toml
name = "ieum"
main = "dist/server/index.js"        # build.mjs 결과물
compatibility_date = "2026-12-01"

[[d1_databases]]
binding = "DB"
database_name = "ieum"
migrations_dir = "drizzle"

[[r2_buckets]]
binding = "BUCKET"
bucket_name = "ieum-files"

[triggers]
crons = ["*/5 * * * *"]

[vars]
IEUM_AUTH = "access"                 # "sites"면 기존 ChatGPT Sites 방식
```

- 비밀값: `wrangler secret put` 명령으로 등록
  - 예: `GOOGLE_DRIVE_TOKEN_KEY`, `IEUM_EVENTS_KEY`, `ACCESS_AUD`
- `scripts/build.mjs`: `.openai/hosting.json`이 없어도 빌드되도록 분기 추가
- 비용: 개인 협업실 규모는 무료 요금제 범위 (Workers·D1·R2·Access 50명)

### 4.2 소유자 로그인 · Cloudflare Access

- `viewer()`(`worker/index.js:38`)만 교체

```js
async function viewer(req, env) {
  if (env.IEUM_AUTH === 'sites') {                       // 기존 설치 호환
    const id = req.headers.get('oai-authenticated-user-id');
    ensure(id, 401, 'ChatGPT로 로그인하세요.');
    return { role: 'owner', owner: id };
  }
  const jwt = req.headers.get('Cf-Access-Jwt-Assertion');
  const claims = await verifyAccessJwt(jwt, env);        // 서명·aud·만료 검증 필수
  ensure(claims?.email === env.IEUM_OWNER_EMAIL, 401, '소유자 계정으로 로그인하세요.');
  return { role: 'owner', owner: 'cf:' + claims.sub };
}
```

- 주의
  - **헤더 값을 그대로 믿으면 안 됨**: Access 예외 경로로 들어온 요청은 헤더를 위조할 수 있음. 반드시 JWT 서명을 검증
  - 현재 `viewer()`는 동기 함수. 호출하는 곳 전부(4개 파일, 12곳)를 `await`로 바꿔야 함
- 경로별 Access 정책

| 경로 | Access | 이유 |
|---|---|---|
| `/room`, `/api/*`, `/oauth/authorize`, `/oauth/consent` | 적용 | 소유자만 접근 |
| `/mcp`, `/api/v2/*`, `/oauth/token`, `/oauth/revoke`, `/oauth/register`, `/.well-known/*` | **예외** | 외부 AI가 토큰으로 접근 |
| `/agent`, `/role-api/*` | 예외 | 피클 브라우저는 자체 세션으로 인증 |
| `/`, `/guide`, `/skills/*.zip` | 예외 | 공개 설명서 |

### 4.3 통합 연결 · `/mcp` 하나 + 역할 선택 OAuth

- 지금 따로 있는 OAuth 3종(듀엣, 뮤즈 시험, 뮤즈 업무)을 **하나의 OAuth 서버**로 합침
  - 기반 코드: 뮤즈 업무 OAuth(`worker/muse.js`). 동적 클라이언트 등록(DCR)을 이미 지원함
  - 추가: Claude의 클라이언트 메타데이터 문서(CIMD) 방식. 듀엣 OAuth의 `claude-client.json` 검증 로직을 가져옴
- **승인 화면에서 역할 선택**
  - 예: "Claude가 이음 연결을 요청합니다 → 역할: [듀엣 ▼] → 승인"
  - 발급된 토큰은 `(owner, role)`에 묶임. 토큰 자체가 역할을 뜻함
  - 한 역할에 연결은 1개만 허용. 새로 승인하면 이전 토큰은 폐기
- `/mcp` 처리 순서
  1. `Authorization: Bearer` 토큰 → `(owner, role)` 확인
  2. `roleTools(role)`로 도구 목록 제공 → `invokeRole`로 실행 (기존 함수 그대로)
  3. 닷츠 역할이면 `events/*`(MCP Events)도 허용
- 소유자용 도구(`ieum_cycle`, `ieum_setup` 등)
  - 역할 선택지에 **관리자**를 추가해 같은 `/mcp`로 제공
  - 예: claude.ai에서 "이음에 업무 등록해 줘"

### 4.4 REST 미러 · `/api/v2`

- MCP를 쓰지 못하는 실행 환경용. **같은 토큰, 같은 도구**를 씀
  - 예: Claude Code 루틴, 스크립트, ChatGPT GPT Actions
- 형식: `POST /api/v2/tools/{도구명}`, 본문은 도구 입력 JSON

```sh
curl -X POST https://ieum.example.workers.dev/api/v2/tools/ieum_checkin \
  -H "Authorization: Bearer $IEUM_TOKEN" -H "Content-Type: application/json" -d '{}'
```

- 구현: `invokeRole`을 부르는 얇은 어댑터 (약 50줄)
- `GET /api/v2/openapi.json`: `roleTools`에서 자동 생성해 GPT Actions에 그대로 등록
- 이미지 응답: MCP의 `type:'image'`는 REST에서 `{mime, base64}`로 바꿔 전달
- 기존 `/api/v1/{role}/check·poll`은 같은 토큰으로도 동작하게 하고, 별도 REST 키는 폐지

### 4.5 피클 · 브라우저 방식 유지

- 지금처럼 `/agent` 화면과 `/role-api/*`(쿠키 세션)를 그대로 씀
- 피클 앱이 원격 MCP를 지원하면 4.3 방식으로 옮길 수 있음 (선택)

### 4.6 깨우기 · 서버 예약 + 앱별 알림

- 서버: `scheduled()` 핸들러 추가 → 5분마다 `ieum_cycle({scheduled:true})` 실행
  - 지금의 "사이트 연결 예약(선택 사항)"을 기본 기능으로 바꿈
  - 대기 요청 정리, 재시도, 취합본 생성을 서버가 직접 처리
- 비서 깨우기 (선택, 연결과는 별개)

| 비서 | 기본 | 앱이 지원하면 |
|---|---|---|
| 듀엣 | 5분 조회 | Claude Code 루틴 API 트리거 (기존 기능) |
| 닷츠 | 5분 조회 | MCP Events (기존 기능) |
| 피클·뮤즈 | 5분 조회 | — |

## 5. 비서 연결 절차 (변경 후)

**모든 비서 공통 3단계**

1. 앱의 커넥터 추가 화면에 `https://{내 협업실}/mcp` 입력
2. 이음 승인 화면에서 역할을 골라 승인
3. 협업 운영 → 지침 복사 → 앱에 한 번 보내기

**앱별 입력 위치 예시**

| 비서 | 입력 위치 |
|---|---|
| 듀엣 (Claude) | claude.ai → 설정 → 커넥터 → 맞춤 커넥터 추가 |
| 닷츠 (ChatGPT) | ChatGPT → 설정 → 앱·커넥터 → 개발자 모드 → 커넥터 만들기 |
| 뮤즈 | 해당 앱의 원격 MCP 추가 화면 |
| 피클 | `/agent` 브라우저 승인 (지금과 같음) |

## 6. 데이터 변경

- 마이그레이션 `0029_unified_grant.sql`
  - `ieum_grant` 테이블 추가: `owner, role, client_id, token_hash, refresh_hash, created, last_used, revoked`
  - 기존 `ieum_duet_oauth`, `ieum_muse_work`는 유예 기간 동안 읽기만 하고, 이후 삭제
- ChatGPT Sites에서 옮겨 오는 경우
  - 소유자 ID가 바뀜 (`oai-...` → `cf:...`). `owner` 열 전체를 새 ID로 바꾸는 일회성 스크립트가 필요
  - Sites D1을 내보내는 방법은 **확인 필요** (§9)

## 7. 이행 계획

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| P0 | Cloudflare 배포 가능화: `wrangler.toml`, 빌드 분기, `viewer()` 교체(Sites 호환 모드 유지) | 새 Cloudflare 사이트에서 `/room` 로그인 후 업무 등록, 기존 테스트 통과 |
| P1 | 통합 OAuth + `/mcp` 역할 토큰 | Claude 맞춤 커넥터로 듀엣 연결 → `ieum_checkin` 성공 |
| P2 | `/api/v2` REST 미러 + OpenAPI | curl로 `ieum_checkin`·`ieum_submit` 성공, MCP와 결과 같음 |
| P3 | Cron 핸들러, 깨우기 정리 | 5분마다 `last_scheduled` 갱신 |
| P4 | Claude Code 설치 스킬, 문서·지침 6종 갱신, 옛 경로 유예(예: 60일) 후 제거 | 빈 계정에서 스킬 한 번으로 설치 완료 |

- P0~P1만 해도 "Claude에서 설치하고 Claude로 연결"이 가능함

## 8. 위험과 대응

| 위험 | 대응 |
|---|---|
| Access 예외 경로에서 소유자 헤더 위조 | JWT 서명 검증, 예외 경로에서는 `viewer()` 호출 금지 |
| 토큰 하나로 역할이 결정되므로 유출 시 해당 역할 권한 노출 | 짧은 접근 토큰(1시간), 회전형 갱신 토큰, 협업 운영에서 즉시 폐기 |
| 기존 사용자 재연결 부담 | 옛 경로 유예, 협업 운영에 "새 방식으로 다시 연결" 안내 표시 |
| `viewer()` 비동기화로 인한 누락 | 호출 지점 전수 변경 + 테스트(`node --test`)로 확인 |
| 서버 Cron 실행으로 사용량 증가 | 대기 요청이 없으면 즉시 종료, 실행 기록을 `ieum_cycle`에 남김 |

## 9. 확인 필요 사항

- 피클·뮤즈가 어떤 앱인지, 원격 MCP와 OAuth를 지원하는지
- ChatGPT 개발자 모드 커넥터에서 MCP Events 구독이 되는지 (지금은 Sites 계정 플러그인에서만 확인됨)
- ChatGPT Sites의 D1·R2 자료를 내보낼 수 있는지 (기존 업무를 옮길 경우)
- Access를 쓰지 않는 사용자를 위한 내장 로그인(예: 이메일 링크)이 필요한지
