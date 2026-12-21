# 내 Cloudflare에 설치하기 · 1.21.0

사용자가 이음 협업실을 Cloudflare에 설치하거나 이어서 설치해 달라고 하면 아래 순서대로 진행한다. 설명만 요청하면 실행하지 말고 순서만 안내한다.

## 원칙

- 스킬 ZIP의 `assets/source.json`은 ChatGPT Sites 전용이다. `wrangler.toml`이 없으므로 여기서는 쓰지 않는다.
- 소스는 GitHub 저장소의 **고정 태그 `v1.21.0`**만 받는다. 다른 브랜치·최신 커밋·포크를 쓰지 않는다.
- 비밀값(API 토큰, 설정 코드, AUD, 암호화 키, 비밀번호)을 **대화로 받거나 출력하지 않는다**. 사용자가 직접 `wrangler secret put` 등을 실행하게 한다.
- Cloudflare 계정에 자원을 만들기 전에 만들 목록(D1 `ieum`, D1 `ieum-files`, Worker `ieum`)을 보여 주고 한 번 확인받는다.
- 이미 있는 자원은 다시 만들지 않고 재사용한다. 삭제·덮어쓰기는 하지 않는다.
- 각 단계의 실제 출력으로 확인한 것만 완료로 보고한다.
- Windows에서는 모든 빌드·배포 명령 앞에 `PYTHONUTF8=1`을 설정한다.
- 문서·보고의 주소 예시는 `https://ieum.내계정.workers.dev`처럼 쓴다. 다른 사람의 주소를 예시로 쓰지 않는다.

## 1. 소스 받기와 준비 확인

1. 새로 설치하면 빈 폴더에서 고정 태그를 받는다.

   ```sh
   git clone --branch v1.21.0 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git ieum
   cd ieum
   ```

   - 이미 받은 폴더가 있으면(`wrangler.toml`과 `worker/access-auth.js`가 함께 있는 폴더) 그 폴더에서 `git describe --tags`가 `v1.21.0`인지 확인한다. 다르면 사용자에게 알리고 새 폴더에 다시 받는다.
2. 도구 확인: `node -v`(24 이상), `python3 --version` 또는 `python --version`(3.9 이상), `git --version`.
3. `npm ci`로 의존성을 설치한다.
4. `npx wrangler whoami`로 로그인 상태를 확인한다. 로그인이 안 되어 있으면 사용자에게 터미널에서 `npx wrangler login`을 직접 실행해 달라고 하고 기다린다.

## 2. 저장소 만들기 (확인 후)

1. `npx wrangler d1 list --json`에서 이름이 `ieum`인 DB를 찾는다. 없으면 `npx wrangler d1 create ieum`.
2. 해당 `uuid`를 `wrangler.toml`의 `DB` 바인딩 `database_id`에 넣는다 (`REPLACE_WITH_D1_DATABASE_ID` 교체).
3. 같은 방법으로 파일 DB `ieum-files`를 찾거나 만들고, `uuid`를 **`FILES` 바인딩**의 `REPLACE_WITH_FILES_DATABASE_ID` 자리에 넣는다.
   - 파일은 R2 대신 이 D1에 저장한다(카드 등록 불필요, 무료 DB당 500MB).
4. 스키마를 적용한다. 이미 적용된 마이그레이션은 건너뛴다.

   ```sh
   npx wrangler d1 migrations apply ieum --remote
   npx wrangler d1 migrations apply ieum-files --remote
   ```

   - `drizzle/` 폴더의 마지막 번호까지 적용됐는지 출력으로 확인한다.

## 3. 배포와 주소 고정

1. `IEUM_ORIGIN=first npx wrangler deploy`로 첫 배포를 한다 (PowerShell은 `$env:IEUM_ORIGIN="first"`). 출력에서 `https://….workers.dev` 주소를 찾는다.
2. 같은 주소로 다시 빌드·배포한다: `IEUM_ORIGIN=<주소> npx wrangler deploy` (PowerShell은 `$env:IEUM_ORIGIN="<주소>"`).
3. 주소를 사용자에게 알리고, 이후 배포에도 같은 `IEUM_ORIGIN`을 `wrangler deploy` 명령에 넣어야 한다고 안내한다. 빠지면 배포가 멈춘다.
4. 빌드가 `downloads/*.zip`, `ui/skill.zip`을 다시 만들 수 있다. 정상이다.
5. 확인 주소 예: `<주소>/.well-known/oauth-authorization-server`의 `issuer`가 협업실 주소인지 본다.

## 4. 소유자 로그인 (설정 코드 + 패스키)

1. `node scripts/setup-code.mjs`를 실행한다. 설정 코드는 프로젝트 폴더의 `ieum-setup-code.txt`에만 저장되고, Cloudflare에는 해시(`IEUM_SETUP_HASH`)만 등록된다. **파일을 읽거나 코드를 대화에 출력하지 않는다.**
2. 사용자에게 안내한다: 브라우저로 `<주소>/room` → 로그인 화면 → `ieum-setup-code.txt`의 코드 입력 → 패스키 등록(지문·PIN) → 등록 후 파일 삭제.
3. 새 기기 추가·패스키 분실 때는 같은 명령으로 새 코드를 발급한다. 기존 업무함은 유지된다.
4. 사용자가 Cloudflare Access를 원하면 `IEUM_AUTH = "access"`로 바꾸고 `docs/cloudflare.md`의 선택 항목을 안내한다.

## 5. 확인

- `curl -s -o /dev/null -w "%{http_code}" <주소>/` → 200
- `curl -s <주소>/api/state` → 401 `소유자 계정으로 로그인하세요.`
- `curl -s -o /dev/null -w "%{redirect_url}" <주소>/room` → `<주소>/login?next=%2Froom`
- 사용자에게 패스키 등록 후 빈 업무함이 보이는지 확인해 달라고 한다.

## 6. 지금 쓰는 앱에 이음 연결

주소가 정해지고 사용자가 빈 업무함을 확인한 뒤에만 한다. 지문 등록 전에는 승인할 수 없다.

1. [이음 연결하기](connect.md)를 읽고, 안내의 `{내 협업실 주소}`를 3단계에서 확인한 주소로 바꿔 쓴다.
2. 이렇게 묻는다: “설치가 끝났습니다. 지금 쓰는 이 앱에 이음을 연결할까요?” 원하지 않으면 건너뛴다.
3. 동의하면 지금 실행 중인 앱의 추가 명령을 실행하고 로그인 창을 연다. 역할 선택과 승인은 사용자가 한다.
4. 다른 비서도 연결하고 싶은지 묻고, 고른 비서의 순서만 주소를 채워 안내한다. 한꺼번에 모두 보여 주지 않는다.
5. 스킬이 필요한 앱에는 `<주소>/skills/ieum-{역할}.zip`을 받게 한다. 이 파일에는 주소가 이미 들어 있다.

## 7. 결과 보고

- 협업실 주소와 `/room`, `/guide`, `/room#operations`, `/room#security` 링크
- 만든 자원: D1 `ieum`·`ieum-files` 이름과 ID, Worker 이름, 설치한 태그 `v1.21.0`
- 끝나지 않은 단계(패스키 등록, 브라우저 확인)와 이유
- 연결 결과: 지금 쓰는 앱의 추가·승인 여부, 남은 비서
- 비서 연결: 기본은 PC 없이 앱 연결로 동작
  - 피클 `/agent` 전용 브라우저, 듀엣 Claude 맞춤 커넥터 `<주소>/bridge`, 뮤즈·닷츠는 앱 커넥터에 `<주소>/mcp` → 이음 승인 화면에서 역할 선택
  - MCP가 없는 환경은 REST `<주소>/api/v2/tools/{도구}`(같은 토큰)
- 자동 실행: 협업 운영 → 비서별 자동 실행에서 비서마다 하나만 고름 · 앱(추천) / 서버(듀엣 루틴·닷츠 클라우드) / PC(선택 · Windows PC 필요)
- 보안 안내: 중요한 작업은 지문 재확인, 로그인 14일 미사용·90일 최대, 보안 화면에서 세션·패스키·기록 확인, 문제 시 ‘모두 끊기’
- 선택: Google Drive(`GOOGLE_DRIVE_TOKEN_KEY`), 닷츠 이벤트(`IEUM_EVENTS_KEY`) 비밀값은 필요할 때 사용자가 직접 등록

## 이어서 설치

중단된 경우 1단계부터 다시 확인한다. 각 단계는 이미 있는 자원을 찾아 재사용하므로 같은 순서로 다시 실행해도 중복으로 만들지 않는다.

## 기존 설치 업데이트 (1.11.x · 1.12.x · 1.13.x · 1.14.x · 1.15.x · 1.16.x · 1.17.0 · 1.18.0 · 1.19.0 · 1.20.0 → 1.21.0)

1. 새 폴더에 `git clone --branch v1.21.0 --depth 1 …`로 받고, 기존 `wrangler.toml`의 `database_id` 두 개와 Worker 이름을 그대로 옮긴다.
2. `ieum-files`(FILES 바인딩)가 없던 설치는 2단계 3번대로 만든다.
3. 0037 이후 마이그레이션을 적용한다: 보안 강화(0037), 로그인 세션·패스키(0038), MCP 키 유예(0039), 연결된 PC(0040)와 그 뒤 번호. 1.18.0에서 오면 `0047_plan_report`(열 1개 추가)뿐이다. 1.19.0이나 1.20.0에서 오면 새 마이그레이션이 없다.

   ```sh
   npx wrangler d1 migrations apply ieum --remote
   ```

4. 같은 `IEUM_ORIGIN`으로 다시 배포한다. 업무·토론·파일은 그대로다.
5. 사용자에게 알린다: 다음 로그인부터 14일·90일 규칙 적용, 중요한 작업은 지문 재확인, 비서 브라우저 승인은 비서 화면의 6자리 번호를 직접 입력.
