# Cloudflare 설치 자세히

## 설치 전에 준비할 것

| 준비물 | 왜 필요한가요 | 알아둘 점 |
|---|---|---|
| Cloudflare 계정 | 이음이 설치되는 내 공간입니다 | [가입 페이지](https://dash.cloudflare.com/sign-up)에서 이메일로 가입합니다. 무료이고 카드와 도메인은 필요 없습니다. |
| AI 앱 | 설치를 대신해 줍니다 | Claude 사용자는 [Claude Code](https://claude.com/claude-code), Gemini 사용자는 Google의 [Antigravity](https://antigravity.google/)를 설치하고 로그인해 둡니다. |
| Node.js 24 이상, Python 3.9 이상, Git | 설치할 때 쓰는 프로그램입니다 | 미리 설치하지 않아도 됩니다. 빠진 것은 AI가 한 번 묻고 설치합니다. |

**설치 스킬을 넣는 위치**

| 사용자 | Windows | 맥 |
|---|---|---|
| Claude | `C:\Users\내 이름\.claude\skills\` | `~/.claude/skills/` |
| Gemini | `C:\Users\내 이름\.agents\skills\` | `~/.agents/skills/` |

> Gemini의 위치는 Google 공식 안내를 따랐습니다. Antigravity로 끝까지 설치해 보는 시험은 아직 하지 못했습니다. 스킬을 알아듣지 못하면 “ieum-install 폴더의 SKILL.md를 읽고 따라 해 줘”라고 말하세요.

## 설치 중에 내가 직접 할 일

나머지는 AI가 합니다. 아래 네 가지만 직접 하세요.

1. **로그인**: Cloudflare 로그인 창이 뜨면 가입한 계정으로 로그인합니다.
2. **확인**: 내 계정에 무엇을 만들지 목록을 보여 줍니다. 보고 동의하세요.
3. **주소 이름**: 처음 쓰는 계정이면 주소에 쓸 이름을 물을 수 있습니다. 예: `내계정`으로 정하면 `https://ieum.내계정.workers.dev`가 됩니다.
4. **지문 등록**: 협업실을 열고 설정 코드를 넣은 뒤 지문, 얼굴, PIN 중 하나를 등록합니다. PC에 셋 다 없으면 **휴대폰 QR로 등록**을 누르고 휴대폰 카메라로 QR을 찍으세요.

지문 등록까지 끝나면 AI가 “지금 쓰는 이 앱에 이음을 연결할까요?”라고 묻습니다. 좋다고 하면 주소를 직접 추가하고 승인 화면을 엽니다. 역할을 고르고 **연결 승인**만 누르세요.

> 설정 코드는 설치 폴더의 `ieum-setup-code.txt`에 있습니다. 한 번만 쓸 수 있고, 다른 사람이나 AI 대화에 보내면 안 됩니다.

### 구글 드라이브·원드라이브도 바로 연결하기 (선택)

지문을 등록하고 빈 업무함이 보이면 **연결하기**를 누르세요. 나중에 **협업 운영 → 파일 보관함**에서 해도 됩니다. 순서는 [드라이브 연결하기](user-guide.md#구글-드라이브원드라이브-연결하기)에 있습니다.

- 필요한 암호화 열쇠는 설정 코드를 만들 때 함께 등록됩니다. 값은 화면에 나오지 않습니다.
- 예전에 설치해서 **먼저 암호화 열쇠가 필요합니다**가 보이면 `node scripts/setup-code.mjs --key-only`를 한 번 실행하세요. 이미 열쇠가 있으면 바꾸지 않습니다.

## 내 계정에 생기는 것

| 이름 | 하는 일 | 무료 한도 |
|---|---|---|
| `ieum` 협업실 | 내가 여는 화면입니다 | 하루 요청 10만 건 |
| `ieum` 저장소 | 업무와 토론을 보관합니다 | 500MB |
| `ieum-files` 저장소 | 올린 파일을 보관합니다 | 500MB. 가득 차면 새 파일을 올릴 수 없으니 지난 자료를 지우세요. |

Cloudflare 화면에서 이 셋을 지우면 업무와 파일도 사라집니다.

## 로그인과 새 기기

- 14일 동안 쓰지 않으면 다시 로그인해야 합니다. 계속 써도 90일마다 한 번은 다시 로그인합니다.
- 휴대폰을 추가하거나 바꿨다면: 이미 로그인한 기기가 있으면 설정 코드가 필요 없습니다. 그 기기에서 **협업 운영 → 보안 → 새 기기 추가 → 휴대폰 추가 (QR)**를 누르고, 화면의 QR을 휴대폰 카메라로 찍으세요.
- 로그인한 기기가 하나도 없을 때만 설치할 때 쓴 AI에게 “이음 설정 코드를 새로 만들어 줘”라고 말하세요. 새 코드로 그 기기를 등록하면 됩니다.
- 지문이나 PIN이 없는 PC에서는 **휴대폰 QR로 로그인**을 누르세요. 휴대폰에 이음 패스키가 있어야 하고, PC와 휴대폰 모두 블루투스와 인터넷이 켜져 있어야 합니다.
- 휴대폰에서 바로 쓸 때는 QR이 필요 없습니다. PC에서 **휴대폰 QR로 등록**을 한 번 해 두면, 휴대폰으로 주소를 열고 지문이나 얼굴로 바로 로그인합니다. 자주 쓰면 브라우저 메뉴에서 **홈 화면에 추가**하세요.
- 기기를 바꿔도 업무와 파일은 그대로입니다.
- 기기를 잃어버렸다면 **협업 운영 → 보안**에서 그 기기의 로그인을 끊으세요.

## 새 버전으로 바꾸기

새 버전이 나오면 협업실 맨 위에 알림이 뜹니다. 방법은 **협업 운영 → 업데이트** 탭에도 있습니다. **업데이트 문구 복사**를 눌러 설치할 때 쓴 AI에게 붙여 넣으면 됩니다. 알림을 기다리지 않고 이렇게 말해도 됩니다.

```text
이음 업데이트해 줘.
```

| 무엇이 | 어떻게 바뀌나요 |
|---|---|
| 홈페이지 | AI가 지금 버전과 새 버전을 보여 주고, 동의하면 바꿉니다. 바꾸기 전에 되돌릴 지점을 기록합니다. |
| 비서 스킬 | 다시 설치하지 않아도 됩니다. 연결된 비서가 접속할 때 새 지침을 받습니다. |
| PC 연결 도구 | 홈페이지가 바뀌면 알림이 뜹니다. **업데이트**를 누릅니다. |

- 1.21.0까지의 설치 스킬을 쓰고 있다면 [새 설치 스킬](../downloads/ieum-install.zip)로 한 번만 바꾸세요. 그다음부터는 스킬이 가장 새 버전을 스스로 찾습니다.
- 저절로 바뀌지는 않습니다. 저절로 바뀌길 원하면 아래 ‘GitHub로 자동 업데이트하기’를 켜세요.

업무, 토론, 파일, 비서 연결은 그대로 남습니다. 업데이트할 때는 **지금 쓰는 협업실 주소**를 꼭 그대로 써야 합니다. 주소가 바뀌면 비서 연결이 모두 끊깁니다.

## GitHub로 자동 업데이트하기

Cloudflare에 설치한 경우에만 됩니다. ChatGPT Sites 설치본은 ChatGPT 안에서만 바꿀 수 있어 쓸 수 없습니다.

매일 한국 시간 새벽 3시 17분에 내 GitHub가 공식 저장소의 가장 새 버전을 확인합니다. 새 버전이 있으면 내 Cloudflare에 바로 올립니다. 처음 한 번만 아래처럼 준비하세요.

| 할 일 | 예시 |
|---|---|
| 1. 비공개 저장소 만들기 | GitHub → New repository → 이름 `my-ieum-update` → **Private** |
| 2. 파일 하나 올리기 | [ieum-update.yml](../downloads/ieum-update.yml)을 받아 내용을 복사 → 저장소의 Add file → Create new file → 이름 칸에 `.github/workflows/ieum-update.yml` → 붙여 넣고 Commit |
| 3. Cloudflare API 토큰 만들기 | Cloudflare → 내 프로필 → API 토큰 → 토큰 만들기 → **Cloudflare Workers 편집**(Edit Cloudflare Workers) 템플릿 → 권한에 **계정 · D1 · 편집** 추가 → 계정은 내 계정만 |
| 4. 비밀값 3개 넣기 | 저장소 Settings → Secrets and variables → Actions → New repository secret에 `CLOUDFLARE_API_TOKEN`(3번 토큰), `CLOUDFLARE_ACCOUNT_ID`(Cloudflare 첫 화면의 계정 ID), `IEUM_ORIGIN`(예: `https://ieum.내계정.workers.dev`) |
| 5. 시험하기 | Actions → 이음 자동 업데이트 → Run workflow → `check` → 초록 체크와 “이미 최신 버전입니다”가 보이면 끝 |

- 새 표만 추가하는 버전도 저절로 바뀝니다. 기존 자료는 건드리지 않습니다. 예: 1.27.0의 ‘일시정지’ 표
- 이미 있는 표를 바꾸는 버전은 기다립니다. Actions → 이음 자동 업데이트 → Run workflow → `update`를 고르면 바뀝니다.
- 그것까지 자동으로 하려면 Settings → Secrets and variables → Actions → Variables에 `IEUM_AUTO_MIGRATE` = `yes`를 넣으세요.
- 실패하면 GitHub가 메일로 알려 줍니다. 사이트는 그대로이거나 이전 버전입니다. 되돌릴 지점은 그 실행의 `ieum-update` 파일에 30일 동안 남습니다.
- **공개 저장소는 쓰지 마세요.** 실행 기록에 설치 정보가 보일 수 있습니다.
- 비공개 저장소 Actions의 무료 한도(한 달 2,000분) 안에서 한 번에 몇 분만 씁니다.
- 토큰은 대화창에 붙여 넣지 말고 GitHub 비밀값에만 넣으세요.
- 공식 저장소의 새 버전이 확인 없이 내 Cloudflare에 올라갑니다. 직접 확인하고 바꾸고 싶다면 켜지 마세요.

## 명령어로 직접 설치하기

AI 앱 없이 설치할 때만 필요합니다. Windows PowerShell 기준입니다.

**1. 받아서 로그인하기**

```powershell
git clone --branch v1.30.1 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git
cd ieum-ai-room
$env:PYTHONUTF8="1"
npm ci
npx wrangler login
```

**2. 저장소 만들기**

```powershell
npx wrangler d1 create ieum
npx wrangler d1 create ieum-files
```

나온 번호(`database_id`) 두 개를 `wrangler.toml`의 `REPLACE_WITH_D1_DATABASE_ID`와 `REPLACE_WITH_FILES_DATABASE_ID` 자리에 차례로 넣습니다.

```powershell
npx wrangler d1 migrations apply ieum --remote
npx wrangler d1 migrations apply ieum-files --remote
```

**3. 두 번 올리기**

처음에는 주소를 알아내려고 올리고, 두 번째에는 그 주소를 넣어 올립니다.

```powershell
$env:IEUM_ORIGIN="first"; npx wrangler deploy
$env:IEUM_ORIGIN="https://ieum.내계정.workers.dev"; npx wrangler deploy
```

**4. 지문 등록하기**

```powershell
node scripts/setup-code.mjs
```

`https://ieum.내계정.workers.dev/room`을 열고 `ieum-setup-code.txt`의 코드를 넣으면 등록 화면이 나옵니다.
