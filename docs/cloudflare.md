# Cloudflare 설치 자세히

## 어느 방법으로 할까요

| 내 상황 | 방법 | 준비물 |
|---|---|---|
| Windows 10·11 | [설치 파일](https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd)을 받아 두 번 클릭 | Cloudflare 계정 |
| 맥, 또는 AI에게 맡기고 싶음 | AI 앱에 저장소 주소와 한 줄 보내기 | Cloudflare 계정, AI 앱 |
| 휴대폰만 있음 | 설치할 때 한 번은 컴퓨터가 필요합니다 | 설치한 뒤에는 휴대폰만으로 씁니다 |

Cloudflare 계정은 [가입 페이지](https://dash.cloudflare.com/sign-up)에서 이메일로 만듭니다. 무료이고 카드와 도메인은 필요 없습니다.

## 설치 파일로 설치하기

| 순서 | 창이 하는 일 | 내가 할 일 |
|---|---|---|
| 1 | 필요한 프로그램과 이음을 받습니다 | 파란 창이 나오면 **추가 정보 → 실행** |
| 2 | 로그인 화면을 엽니다 | 로그인하고 **Allow** 누르기 |
| 3 | 한 단어로 된 주소 세 개를 보여 줍니다 | Enter 또는 2, 3. 원하는 영어 한 단어를 적어도 됩니다. |
| 4 | 저장소와 협업실을 만들고 지문 등록 화면을 엽니다 | **패스키 등록** 누르기. 코드는 이미 들어 있습니다. |
| 5 | 이 컴퓨터에 있는 AI를 찾습니다 | Enter → 두 화면의 코드가 같으면 **연결 승인** |

- 같은 파일을 다시 열면 상황에 맞게 이어집니다. 예: 멈춘 설치는 이어서, 옛 버전이면 바꿀지 묻기, 로그인할 기기가 없으면 **1**을 눌러 새 지문 등록하기.
- 이미 있는 협업실과 자료는 지우거나 덮어쓰지 않습니다.
- 받는 곳은 `nodejs.org`, `npmjs.org`, GitHub뿐입니다. 관리자 권한은 쓰지 않습니다. 이음은 `내 사용자 폴더\ieum`에 놓입니다.
- 파일이 안 열리면 PowerShell 창에 `irm https://namer-kimhyojin.github.io/ieum-ai-room/install.txt | iex`를 붙여 넣으세요.
- 주소 이름은 Cloudflare 계정에 하나입니다. 이미 쓰는 이름이 있으면 그 이름으로 만듭니다. 이미 만든 협업실의 주소는 바뀌지 않습니다.
- 관리자가 프로그램 실행을 막은 회사·학교 컴퓨터에서는 할 수 없습니다.

> 새로 만든 Cloudflare 계정으로 처음부터 끝까지 해 보는 시험과 ARM 컴퓨터 시험은 아직 하지 못했습니다. 멈추면 창에 나온 글과 `ieum-install.log`를 확인하세요.

## AI에게 맡길 때 준비할 것

| 준비물 | 왜 필요한가요 | 알아둘 점 |
|---|---|---|
| AI 앱 | 설치를 대신해 줍니다 | Claude 사용자는 [Claude Code](https://claude.com/claude-code), Gemini 사용자는 Google의 [Antigravity](https://antigravity.google/)를 설치하고 로그인해 둡니다. |
| Node.js 24 이상, Git | 설치할 때 쓰는 프로그램입니다 | 미리 설치하지 않아도 됩니다. 빠진 것은 AI가 한 번 묻고 설치합니다. |

**AI 앱에 보낼 문장**

```text
https://github.com/Namer-kimhyojin/ieum-ai-room 이음 설치해 줘.
```

- 내 컴퓨터에서 명령을 실행하는 AI 앱에 보내세요. 웹 채팅이나 클라우드에서 도는 AI는 로그인 창과 지문 등록 화면을 내 컴퓨터에 열지 못해 설치할 수 없습니다.
- AI가 설명만 하면 “저장소의 AGENTS.md를 읽고 그대로 설치해 줘”라고 말하세요. 그래도 안 되면 아래처럼 설치 스킬을 넣으세요.

> 저장소 주소만 주고 새 계정에 끝까지 설치해 보는 시험은 아직 하지 못했습니다.

**설치 스킬을 넣는 위치 (주소로 안 될 때)**

[설치 스킬](../downloads/ieum-install.zip)의 압축을 풀어 나온 `ieum-install` 폴더를 아래에 넣고 “이음을 Cloudflare에 설치해 줘”라고 말합니다.

| 사용자 | Windows | 맥 |
|---|---|---|
| Claude | `C:\Users\내 이름\.claude\skills\` | `~/.claude/skills/` |
| Gemini | `C:\Users\내 이름\.agents\skills\` | `~/.agents/skills/` |

> Gemini의 위치는 Google 공식 안내를 따랐습니다. Antigravity로 끝까지 설치해 보는 시험은 아직 하지 못했습니다. 스킬을 알아듣지 못하면 “ieum-install 폴더의 SKILL.md를 읽고 따라 해 줘”라고 말하세요.

## AI가 설치하는 동안 내가 할 일

나머지는 AI가 합니다. 아래 네 가지만 직접 하세요.

1. **로그인**: Cloudflare 로그인 창이 뜨면 가입한 계정으로 로그인합니다.
2. **확인**: 내 계정에 무엇을 만들지 목록을 보여 줍니다. 보고 동의하세요.
3. **주소 이름**: 처음 쓰는 계정이면 한 단어 이름을 정합니다. 예: `내계정`으로 정하면 `https://ieum.내계정.workers.dev`가 됩니다.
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
- 휴대폰을 추가하거나 바꿨다면: 이미 로그인한 기기가 있으면 설정 코드가 필요 없습니다. 그 기기에서 **협업 운영 → 보안 → 내 로그인 → 휴대폰 추가 (QR)**를 누르고, 화면의 QR을 휴대폰 카메라로 찍으세요.
- 컴퓨터를 추가한다면: 새 컴퓨터에서 **휴대폰 QR로 로그인**한 뒤 **협업 운영 → 보안 → 내 로그인 → 이 기기 추가**를 누르세요. 다음부터는 그 컴퓨터의 지문이나 PIN으로 로그인합니다.
- 로그인한 기기가 하나도 없으면 설치 파일을 다시 열고 **1**을 누르세요. 새 지문을 등록하는 화면이 열립니다. 새 버전으로 바꿀지 먼저 물으면 **y**를 누르고, 그다음 **1**을 누르세요. AI로 설치했다면 “이음 설정 코드를 새로 만들어 줘”라고 말하세요.
- 지문이나 PIN이 없는 PC에서는 **휴대폰 QR로 로그인**을 누르세요. 휴대폰에 이음 패스키가 있어야 하고, PC와 휴대폰 모두 블루투스와 인터넷이 켜져 있어야 합니다.
- 휴대폰에서 바로 쓸 때는 QR이 필요 없습니다. PC에서 **휴대폰 QR로 등록**을 한 번 해 두면, 휴대폰으로 주소를 열고 지문이나 얼굴로 바로 로그인합니다. 자주 쓰면 브라우저 메뉴에서 **홈 화면에 추가**하세요.
- 기기를 바꿔도 업무와 파일은 그대로입니다.
- 기기를 잃어버렸다면 다른 기기에서 **협업 운영 → 보안 → 내 로그인**을 여세요. **로그인한 기기**에서 그 기기의 **끊기**를 누르고, **패스키**에서 그 기기의 **삭제**를 두 번 누릅니다.
  - 비서 앱이나 PC 연결 도구도 그 기기에 있었다면 맨 아래 **모든 비서 연결 끊기**까지 누르세요.
  - 로그인할 기기가 하나도 없으면 설치 파일을 다시 열고 **1**을 누른 뒤, 등록 화면에서 **패스키를 잃어버렸어요**를 켜고 등록하세요.

## 새 버전으로 바꾸기

새 버전이 나오면 협업실 맨 위에 알림이 뜹니다. [설치 파일](https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd)을 새로 받아 두 번 클릭하고 **y**를 누르세요. 협업실 주소를 물으면 지금 쓰는 주소를 붙여 넣습니다. AI로 설치했다면 이렇게 말해도 됩니다.

```text
이음 업데이트해 줘.
```

Cloudflare 설정을 직접 바꿔 쓰는 협업실(예: 파일을 R2에 보관)은 설치 파일과 GitHub 자동 업데이트가 바꾸지 않고 멈춥니다. 그 설정을 지키려면 위 문구로 AI에게 맡기세요.

| 무엇이 | 어떻게 바뀌나요 |
|---|---|
| 홈페이지 | 지금 버전과 새 버전을 보여 주고, 동의하면 바꿉니다. 바꾸기 전에 되돌릴 지점을 기록합니다. |
| 비서 스킬 | 다시 설치하지 않아도 됩니다. 연결된 비서가 접속할 때 새 지침을 받습니다. |
| PC 연결 도구 | 홈페이지가 바뀌면 알림이 뜹니다. **업데이트**를 누릅니다. |

- 1.21.0까지의 설치 스킬을 쓰고 있다면 [새 설치 스킬](../downloads/ieum-install.zip)로 한 번만 바꾸세요. 그다음부터는 스킬이 가장 새 버전을 스스로 찾습니다.
- 저절로 바뀌길 원하면 바로 아래 ‘저절로 바뀌게 하기’를 보세요.

업무, 토론, 파일, 비서 연결은 그대로 남습니다. 업데이트할 때는 **지금 쓰는 협업실 주소**를 꼭 그대로 써야 합니다. 주소가 바뀌면 비서 연결이 모두 끊깁니다.

## 저절로 바뀌게 하기

Cloudflare에 설치한 경우에만 됩니다. ChatGPT Sites 설치본은 ChatGPT 안에서만 바꿀 수 있어 쓸 수 없습니다. 아래 둘 중 하나만 고르세요.

| | 내 PC가 바꾸기 (쉬움) | GitHub가 바꾸기 |
|---|---|---|
| 준비 | 설치 파일을 열고 **y** 한 번 | 비공개 저장소와 비밀값 3개 |
| 언제 | PC가 켜진 날 하루 한 번 | 매일 새벽 3시 17분, PC가 꺼져 있어도 |
| 쓸 수 있는 곳 | Windows | 어디서나 |

### 내 PC가 바꾸기

[설치 파일](https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd)을 새로 받아 두 번 클릭하세요. 이미 설치한 사람도 같은 파일을 한 번만 열면 됩니다. 이렇게 물으면 **y**를 누릅니다.

```text
새 버전이 나오면 저절로 바꿀까요?
```

- **언제 바뀌나요**: 새 버전을 찾은 다음 날 바꿉니다. 예: 월요일에 찾으면 화요일. 그 사이에 고친 버전이 다시 나오면 고친 것으로 바꿉니다.
- **잘못되면**: 바꾼 뒤 협업실이 열리지 않으면 앞 버전으로 스스로 되돌립니다. 업무와 파일은 그대로입니다.
- **끄거나 되돌리려면**: 설치 파일을 다시 열고 번호를 누릅니다. **2**는 앞 버전으로 되돌리기, **3**은 자동 업데이트 끄기입니다. 새 버전이 나와 있으면 바꿀지부터 묻습니다. 바꾸지 않겠다고 하면 끌지, 되돌릴지 이어서 묻습니다.
- **되돌리면 연결은**: 새 버전에서 연결한 PC와 앱도 되도록 이어 씁니다. 한 비서를 PC와 앱에 함께 연결했다면 한쪽은 다시 연결해야 할 수 있습니다. 예: 피클을 PC와 피클 앱에 모두 연결했다면, 되돌린 뒤 피클 앱의 조회 키를 다시 만들어 넣으세요.
- **알림**: 바꿨을 때, 로그인이 끝났을 때처럼 알아야 할 일이 있을 때만 Windows 알림이 뜹니다. 지난 기록은 `내 폴더\ieum\auto-update.log`에 있습니다.
- 이 PC에 저장된 Cloudflare 로그인을 씁니다. 토큰을 만들거나 붙여 넣을 일이 없습니다. 여럿이 쓰는 PC에서는 켜지 마세요.
- 이미 있는 자료 구조를 바꾸는 버전은 기다립니다. 알림이 뜨면 설치 파일을 새로 받아 직접 바꾸세요.

AI로 설치했다면 “이음 자동 업데이트를 이 PC에 켜 줘”라고 말해도 됩니다.

### GitHub로 자동 업데이트하기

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

설치 파일과 AI를 모두 쓰지 않을 때만 필요합니다. Node.js 24 이상과 Git이 있어야 합니다.

**짧은 방법**: 설치 파일과 같은 순서로 묻고 만듭니다. 맥에서도 같은 명령이지만 아직 시험하지 못했습니다.

```sh
git clone --branch v1.34.1 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git
cd ieum-ai-room
node scripts/install-cloudflare.mjs
```

아래는 하나씩 직접 하는 방법입니다. Windows PowerShell 기준입니다.

**1. 받아서 로그인하기**

```powershell
git clone --branch v1.34.1 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git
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
