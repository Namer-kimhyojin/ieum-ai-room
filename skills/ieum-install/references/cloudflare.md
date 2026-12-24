# 내 Cloudflare에 설치하기 · 1.34.0

사용자가 이음 협업실을 Cloudflare에 설치하거나 이어서 설치해 달라고 하면 아래 순서대로 진행한다. 설명만 요청하면 실행하지 말고 순서만 안내한다.

## 원칙

- 스킬 ZIP의 `assets/source.json`은 ChatGPT Sites 전용이다. `wrangler.toml`이 없으므로 여기서는 쓰지 않는다.
- 소스는 GitHub 저장소의 **고정 태그 `v1.34.0`**만 받는다. 다른 브랜치·최신 커밋·포크를 쓰지 않는다.
- 비밀값(API 토큰, 설정 코드, AUD, 암호화 키, 비밀번호)을 **대화로 받거나 출력하지 않는다**. 사용자가 직접 `wrangler secret put` 등을 실행하게 한다.
- Cloudflare 계정에 자원을 만들기 전에 만들 목록(D1 `ieum`, D1 `ieum-files`, Worker `ieum`)을 보여 주고 한 번 확인받는다.
- 이미 있는 자원은 다시 만들지 않고 재사용한다. 삭제·덮어쓰기는 하지 않는다.
- 각 단계의 실제 출력으로 확인한 것만 완료로 보고한다.
- 아래 명령은 맥과 Git Bash 기준이다. PowerShell에서는 `이름=값 명령`을 `$env:이름="값"; 명령`으로, `curl`을 `curl.exe`로, `/dev/null`을 `NUL`로 바꿔 쓴다.
- 문서·보고의 주소 예시는 `https://ieum.내계정.workers.dev`처럼 쓴다. 다른 사람의 주소를 예시로 쓰지 않는다.

## 0. 필요한 프로그램 자동 설치

`node -v`(24 이상), `git --version`으로 확인한다. 모두 있으면 바로 1단계로 간다. Python은 필요 없다.

1. 빠진 것과 6단계에서 설치할 것을 모아 한 번만 묻는다. PC 연결 도구는 Windows에서만 묻는다. 예: “Node.js와 Git이 없어 설치하겠습니다. 끝나면 PC 연결 도구도 설치합니다. 각 프로그램의 사용 약관에 동의하고 진행할까요? PC 연결 도구가 필요 없으면 빼 드립니다.”
2. 동의하면 **빠진 것만** 설치한다. 사용자가 사이트에서 직접 내려받게 하지 않는다. Windows 확인 창이 뜨면 ‘예’를 누르게 한다.

   ```sh
   winget install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements
   winget install -e --id Git.Git --source winget --accept-source-agreements --accept-package-agreements
   ```

   - 뒤에 붙은 선택 항목을 빼지 않는다. 빼면 처음 쓰는 PC에서 약관 질문에 멈춘다(`0x8a150042`).
   - `winget`이 없으면 https://nodejs.org, https://git-scm.com 의 공식 설치 파일을 안내한다.
   - 맥은 Homebrew가 있으면 `brew install node git`, 없으면 위 공식 사이트를 안내한다.
3. 설치했는데 명령을 찾지 못하면 지금 창이 새 위치를 모르는 것이다. 새 셸에서 다시 확인하고, 그래도 없으면 AI 앱을 껐다 켠 뒤 “이음 설치 이어서 해 줘”라고 말하게 한다.

## 1. 소스 받기와 준비 확인

1. 새로 설치하면 다른 프로젝트 안이 아닌 곳(예: 사용자 폴더)에서 고정 태그를 새 폴더 `ieum`으로 받는다.

   ```sh
   git clone --branch v1.34.0 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git ieum
   cd ieum
   ```

   - 이미 받은 폴더가 있으면(`wrangler.toml`과 `worker/access-auth.js`가 함께 있는 폴더) 그 폴더에서 `git describe --tags`가 `v1.34.0`인지 확인한다. 다르거나 태그가 없다고 나오면(예: 안내를 읽으려고 `main`을 받은 폴더) 그 폴더는 그대로 두고 새 폴더에 다시 받는다.
2. 0단계의 프로그램이 모두 확인됐는지 본다.

### 한 번에 설치하기 (먼저 이 방법으로)

만들 목록(D1 `ieum`, D1 `ieum-files`, Worker `ieum`)을 보여 주고 동의를 받는다. 이때 원하는 주소 이름이 있는지도 함께 묻는다. 예: “`ieum.이름.workers.dev`의 이름은 저절로 정할까요?” 그다음 받은 `ieum` 폴더에서 아래 한 줄을 실행한다. 로그인, 저장소 두 개, 스키마, 배포, 주소 고정, 설정 코드까지 2~4단계를 모두 대신한다.

```sh
node scripts/install-cloudflare.mjs --yes
```

- 사용자가 할 일은 둘뿐이다: 열린 브라우저에서 로그인하고 Allow 누르기, 마지막에 열린 화면에서 ‘패스키 등록’ 누르기. 설정 코드는 화면에 이미 들어 있다.
- 지문 등록을 10분까지 기다린다. 제한 시간을 15분으로 두고, 앱의 제한이 더 짧으면 뒤에서 실행한 뒤 출력을 읽는다.
- 처음 쓰는 계정은 짧은 주소 이름을 저절로 정한다. 원하는 이름이 있다고 했으면 사용자가 터미널에서 `--yes` 없이 실행해 직접 고르게 한다. 이미 정해진 이름이 있는 계정은 그 이름을 그대로 쓴다.
- 계정이 여러 개면 멈춘다. 쓸 계정을 물어 `CLOUDFLARE_ACCOUNT_ID`에 넣고 다시 실행한다.
- 이미 협업실이 있으면 새로 만들지 않고 멈춘다. [업데이트](update.md)를 따른다.
- 멈추면 앞에서 실행한 것이 끝났는지 본 뒤 같은 명령을 다시 실행한다. 이미 만든 것은 그대로 쓰고 이어서 한다. 두 번 멈추면 `ieum` 폴더의 `ieum-install.log`를 읽고 아래 단계를 하나씩 한다.
- `--yes`로 실행하면 설치 창의 ‘새 버전이 나오면 저절로 바꿀까요?’를 묻지 않는다. Windows면 6단계까지 마친 뒤 대신 묻고, 원하면 [업데이트](update.md)의 ‘저절로 바뀌길 원하면’대로 켠다. 명령은 지금 설치에 쓴 폴더에서 실행한다.
- 끝나면 5단계로 간다.

### 하나씩 할 때의 준비

1. `npm ci`로 의존성을 설치한다.
2. `npx wrangler whoami`로 로그인 상태를 확인한다. 로그인이 안 되어 있으면 사용자에게 터미널에서 `npx wrangler login`을 직접 실행해 달라고 하고 기다린다.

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

1. `node scripts/setup-code.mjs`를 실행한다. 설정 코드는 프로젝트 폴더의 `ieum-setup-code.txt`에만 저장되고, Cloudflare에는 해시(`IEUM_SETUP_HASH`)만 등록된다. **파일을 읽거나 코드를 대화에 출력하지 않는다.** 같은 명령이 파일 보관함(Google Drive·원드라이브)용 암호화 열쇠 `IEUM_EVENTS_KEY`도 없을 때만 등록한다. 값은 출력되지 않으며, 사용자에게 묻지 않는다.
2. 사용자에게 안내한다: 브라우저로 `<주소>/room` → 로그인 화면 → `ieum-setup-code.txt`의 코드 입력 → 패스키 등록(지문·PIN, 둘 다 없으면 ‘휴대폰 QR로 등록’) → 등록 후 파일 삭제.
3. 새 기기 추가: 로그인된 기기가 있으면 코드를 만들지 말고 “그 기기에서 협업 운영 → 보안 → 내 로그인 → 휴대폰 추가 (QR)”를 안내한다. 로그인된 기기가 없거나 패스키를 잃어버렸을 때만 같은 명령으로 새 코드를 발급한다. 기존 업무함은 유지된다.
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
4. 다른 비서도 연결하고 싶은지 묻고, `<주소>/room#operations`에서 그 비서를 누르게 한다. 할 일이 하나씩 나온다. 여섯을 한꺼번에 설명하지 않는다.
5. 스킬이 필요한 앱에는 `<주소>/skills/ieum-{역할}.zip`을 받게 한다. 이 파일에는 주소가 이미 들어 있다.

### PC 연결 도구 설치 (Windows · 0단계에서 동의한 경우)

PC가 켜져 있는 동안 새 업무를 스스로 확인해 AI를 실행하는 도구다. PowerShell에서 실행한다.

```powershell
irm <주소>/connect.ps1 | iex
```

- 도구, Node.js, 고른 비서의 AI 프로그램까지 차례로 설치하고 설정 창을 연다. 따로 준비할 것은 없다.
- 사용자가 할 일은 셋뿐이다: 설치 창에서 비서 하나 고르기, AI 로그인, 저절로 열린 협업실에서 같은 코드인지 보고 승인.
- 빼기로 했으면 건너뛴다. 나중에 **협업 운영 → 비서 연결**에서 비서를 누르면 설치할 수 있다.

### 파일 보관함 연결 (선택)

이렇게 묻는다: “구글 드라이브나 원드라이브를 지금 연결할까요? 나중에 해도 됩니다.” 원하면 `<주소>/room#operations-storage`를 열게 하고 화면의 순서를 따르게 한다.

- 앱 등록, 약관 동의, 로그인, 비밀값 입력은 사용자가 직접 한다. 값을 대화로 받지 않는다.
- 원드라이브는 개인 계정만 된다. 앱 이름은 `이음`, 리디렉션 URI는 `<주소>/api/onedrive/callback`이다. Google은 `<주소>/api/drive/callback`이다.
- 화면에 ‘먼저 암호화 열쇠가 필요합니다’가 보이면 `node scripts/setup-code.mjs --key-only`를 실행한다. 이미 있는 열쇠는 바꾸지 않는다.

## 7. 결과 보고

- 협업실 주소와 `/room`, `/guide`, `/room#operations`, `/room#security` 링크
- 만든 자원: D1 `ieum`·`ieum-files` 이름과 ID, Worker 이름, 설치한 태그 `v1.34.0`
- 끝나지 않은 단계(패스키 등록, 브라우저 확인)와 이유
- 연결 결과: 지금 쓰는 앱의 추가·승인 여부, 남은 비서
- 비서 연결: 기본은 PC 없이 앱 연결로 동작
  - 피클 `/agent` 전용 브라우저, 듀엣 Claude 맞춤 커넥터 `<주소>/bridge`, 뮤즈·닷츠는 앱 커넥터에 `<주소>/mcp` → 이음 승인 화면에서 역할 선택
  - MCP가 없는 환경은 REST `<주소>/api/v2/tools/{도구}`(같은 토큰)
- 자동 실행: `<주소>/room#operations-ways`(협업 운영 → 자세한 설정·기록 → 비서별 자동 실행)에서 비서마다 하나만 고름 · 앱(추천) / 서버(듀엣 루틴·닷츠 클라우드) / PC(선택 · Windows PC 필요)
- 보안 안내: 중요한 작업은 지문 재확인, 로그인 14일 미사용·90일 최대, 보안 화면에서 연결된 비서·내 로그인·보안 기록 확인, 문제 시 ‘모든 비서 연결 끊기’
- 선택: 파일 보관함(Google Drive·원드라이브) 연결 여부. 연결하지 않았으면 **협업 운영 → 파일 보관함**에서 언제든 할 수 있다고 알린다

## 이어서 설치

중단된 경우 1단계부터 다시 확인한다. 각 단계는 이미 있는 자원을 찾아 재사용하므로 같은 순서로 다시 실행해도 중복으로 만들지 않는다.

## 기존 설치 업데이트

[업데이트하기](update.md)를 따른다. `scripts/update-cloudflare.mjs`가 확인, 되돌릴 지점 기록, 데이터 구조 적용, 배포, 버전 확인을 차례로 한다. 1.11.x부터 모든 버전에서 1.34.0으로 바로 올릴 수 있다.

- 저절로 바뀌길 원하면 같은 안내의 ‘저절로 바뀌길 원하면’을 따른다. Windows는 이 PC가 켜진 날 하루 한 번 확인한다.
- 파일을 R2에 두어 데이터베이스 `ieum-files`가 없는 설치는 새로 만들지 않는다. R2 설정(`BUCKET`)을 합친 파일로 올린다.
- 사용자에게 알린다: 1.12 이전에서 오면 다음 로그인부터 14일·90일 규칙이 적용되고, 중요한 작업은 지문을 다시 확인한다.
