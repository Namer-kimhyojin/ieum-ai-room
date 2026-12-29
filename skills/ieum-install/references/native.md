# ChatGPT Sites에서 개인 설치 실행하기

## 준비

현재 계정으로 Sites를 만들고 비공개 배포할 수 있는 환경이 필요합니다. Node.js 24 이상, npm, Git, Python 3.9 이상이 필요합니다. 내 PC에서 실행하는데 빠진 것이 있으면 무엇을 설치할지 한 번 묻고, 동의하면 `winget install -e --id <이름> --source winget --accept-source-agreements --accept-package-agreements`로 설치하세요. 이름은 `OpenJS.NodeJS.LTS`, `Git.Git`, `Python.Python.3.13`입니다. 일반 웹 채팅만 지원하는 환경에서는 실행되지 않습니다.

설치 ZIP의 `ieum-install` 디렉터리 또는 이 저장소 전체의 `skills/ieum-install` 디렉터리를 사용합니다. 원본 저장소에서는 `downloads/ieum-install.zip`도 필요합니다. 스킬이 읽기 전용 자료로만 보이면 호스트가 제공하는 해당 리소스를 파일로 복원하세요. 동봉 리소스에 접근할 수 없는 경우 이 프로젝트의 고정 버전을 임시 디렉터리에 받아도 됩니다.

```sh
work=$(mktemp -d)
git clone --quiet --branch v1.48.2 --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git "$work/ieum"
python3 -m zipfile -e "$work/ieum/downloads/ieum-install.zip" "$work/package"
cd "$work/package/ieum-install" && sha256sum -c assets/SHA256SUMS && pwd
```

신뢰할 수 있는 배포본의 스크립트를 검토한 뒤에만 실행하세요. ZIP을 직접 가져온 경우에도 압축을 푼 스킬 디렉터리에서 `sha256sum -c assets/SHA256SUMS`를 확인하세요. 파일 경로는 절대경로로 지정하세요. 비밀값은 로그, 파일, 셸 명령, 대화로 출력하지 마세요.

## 호스트 실행

Sites 네이티브 도구와 `exec_command`, `write_stdin`이 함께 제공되는 도구 실행 셀에서 실행합니다. 서버나 브라우저에 설치하는 자바스크립트가 아닙니다. 호스트가 모듈을 직접 읽을 수 있으면 `import {provision} from './scripts/provision.mjs'`로 불러옵니다. 코드 셀에서만 도구를 묶을 수 있는 경우 다음 예시를 사용하세요. `skillDir`은 위에서 확인한 경로(마지막에 `pwd`가 보여 준 곳, 그 안에 `scripts`가 있음)로, `sitesDir`은 실행 환경의 Sites 전용 작업 영역(예: `/workspace/sites`)으로 지정하세요. 공식 `site-workflow.mjs`가 설치된 환경에서는 `workflowPath`에 그 절대경로를 전달하세요. 제공되지 않으면 내장 Git 방식이 사용됩니다.

```js
const skillDir = '/absolute/path/to/ieum-install';
const sitesDir = '/workspace/sites';
const workflowPath = null;
const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
const src = await tools.exec_command({
  cmd: "cat " + quote(skillDir + "/scripts/provision.mjs"), max_output_tokens: 12000
});
if (src.exit_code !== 0) throw Error("설치 스크립트 확인 필요");
const provision = eval("(\n" + src.output.replace(/^export /m, "") + "\n)");
const result = await provision({
  tools, skillDir, sitesDir, workflowPath,
  progress: e => {
    if (e.stage === "registered") store("ieumInstallProject", e.project_id);
    if (e.stage === "deploying") store("ieumInstallDeployment", e.deployment_id);
  }
});
store("ieumInstallResult", result);
text({mode:result.mode,room:result.room,guide:result.guide,agents:result.agents,
  skill:result.skill,mcp:result.mcp,schema:result.schema_verified,
  connection:result.connection,plugin_id:result.plugin_id});
```

한 번에 하나의 설치만 실행하세요. 중단된 설치는 같은 계정의 소유 목록을 확인하고 위 호출에 `resumeId`로 확인한 프로젝트 ID를 지정해 이어갑니다. 호스트가 `store`를 제공하지 않으면 해당 호스트의 비공개 작업 상태를 사용하세요. 도구의 실제 이름이 다르면 호스트가 주는 동일 기능을 연결하세요. 신규 설치를 위해 유료 모델 API나 별도 OAuth 키를 만들 필요가 없습니다.

## 단계별 실행과 복구

도구 셀을 사용할 수 없으면 같은 흐름을 개별 네이티브 도구로 수행하세요. 입력 및 검증 조건은 `scripts/provision.mjs`를 따릅니다.

1. `list_sites`로 현재 소유 목록의 모든 페이지를 확인합니다. 설명에 `[ieum-personal/v1]`이 있고 슬러그가 한 단어(예: `ieum`, `haru`)이거나, `ieum-`과 낱말·숫자 세 자리이거나, 예전 방식인 `ieum-personal-`과 12자리 소문자 16진수인 설치를 찾습니다. 같은 이름, 비슷한 미완성 설치 또는 후보가 여러 개이면 새로 만들지 말고 소유자와 대상부터 확인합니다.
2. 신규 설치인 경우 `python3 scripts/install.py preflight`의 결과를 확인합니다. `create_site`에는 그 title과 `slugs`의 첫 이름(`ieum`), `[ieum-personal/v1] 피클·듀엣·뮤즈·닷츠·제미나이·그록을 연결하는 독립된 개인 협업실` 설명과 `creation_intent=user_requested`를 사용합니다. 이미 쓰는 주소라는 답이면 소유 목록에 새 사이트가 없는지 확인한 뒤 `slugs`의 다음 이름으로 다시 만듭니다. 이름을 길게 지어내지 마세요. ID를 즉시 기록합니다. `get_site`로 소유자, 비공개 상태와 개별 공유 없음, HTTPS 예상 주소, 대상 프로젝트를 확인합니다. 개인 협업실과 MCP가 이미 배포되어 있으면 다시 배포하지 않습니다. 게시 전에는 MCP 연결 정보 요청을 끄고 소유자 한 명만 허용된 상태인지 확인합니다. 중단된 버전은 `list_site_versions`와 `get_deployment_status`로 먼저 확인합니다.
3. 예상 주소를 받지 못하면 `provision`은 동일 프로젝트에서 주소를 먼저 확보합니다. `--origin pending`과 별도 `-address` 작업 폴더로 준비 문구만 있는 첫 버전을 비공개 배포하고 성공 결과의 실제 주소를 사용합니다. 원격 첫 커밋이 이 스킬의 초기 파일과 일치할 때만 이어서 완성본을 올립니다. 기존 작업이나 초안을 덮어쓰지 마세요. 사이트가 하나인데 버전이 두 개 생길 수 있습니다.
4. `python3 scripts/install.py prepare --directory "$SITE_DIR" --origin "$EXPECTED_URL" --project-id "$SITE_ID"`를 새 전용 디렉터리에 실행합니다. 주소 확인용 임시 버전은 저장소를 연결하지 않습니다. 완성본에서 생성한 소스와 테스트 결과, D1 `DB`·R2 `BUCKET`·`mcp`가 포함된 매니페스트, 배포 tar를 확인합니다. 다른 디렉터리나 수정된 설치본을 덮어쓰지 마세요.
5. Sites가 제공한 해당 프로젝트의 소스 자격 정보를 메모리로만 전달합니다. 공식 소스 도우미가 있으면 도우미의 비공개 stdin으로 전달합니다. 없으면 위 prepare 명령에서 `prepare`를 `push`로 바꾸고, 에코가 꺼졌다는 준비 신호가 나온 후에만 자격 정보 객체를 비공개 stdin으로 전달합니다. 안전한 입력을 지원하지 않으면 중단합니다. 반환된 커밋과 원격을 대조합니다.
6. 소유권과 버전을 다시 확인합니다. 정확히 같은 ID, 커밋과 배포 tar로 `save_version_and_deploy_private`를 사용합니다. 분리된 도구만 제공되면 `save_site_version` 후 `deploy_private_site_version`을 사용합니다. `pending`, `building`, `publishing` 동안에만 상태를 조회합니다. 실패 원인을 확인하기 전에 중복 생성·저장하지 마세요.
7. `succeeded`와 실제 URL을 확인하고 `get_site`의 `include_mcp_connection=true`로 해당 주소의 `/mcp`를 확인합니다. `read_database_overview`에서 DB와 업무·연결·OAuth 테이블, `ieum_file`, `ieum_upload`, `ieum_drive`, `ieum_project`, `ieum_revision`, `ieum_event`, `ieum_approval`, `ieum_artifact`, `ieum_project_check`, `ieum_step_read`, `ieum_debate`, `ieum_debate_file`, `ieum_checkin`, `ieum_connect_client`, `ieum_connect_grant`, `ieum_dots_cloud`, `ieum_plan_request`, `ieum_connect_pair`의 존재를 확인합니다. `ieum_connect_pair`가 없으면 `drizzle/0035_connect_pair.sql`까지 적용되지 않은 것입니다. 완성본은 `drizzle/0000`부터 최신 번호까지 빠짐없이 번호순으로 담고 `drizzle/meta/_journal.json`에 같은 순서로 적습니다. 기존 자료와 인증 정보는 읽지 마세요. DB 스키마 확인만으로 R2 파일 전송이나 Google 인증이 완료됐다고 안내하지 마세요.

## 게시한 뒤 연결하기

배포가 `succeeded`이면 사용자가 메뉴를 찾아다니지 않도록 아래 순서로 이어 갑니다. 게시할 때 사이트의 플러그인이 자동으로 생기고, 이미 연결되어 있을 수도 있습니다. 별도 앱, MCP 주소, 키, OAuth 설정은 만들지 마세요.

**연결까지 끝내야 설치가 끝난 것입니다.** `provision`이 플러그인이 생길 때까지 기다렸다가 연결을 확인하고, 필요하면 설치 화면을 띄웁니다. 결과 `connection`에 따라 이어 가세요.

| `connection` | 뜻 | 할 일 |
|---|---|---|
| `verified` | 이 협업실의 도구가 답함 | 연결 끝. 3번으로 |
| `offered` | 설치 화면을 띄움 | 사용자에게 Install → Connect를 누르라고 하고, 누른 뒤 1번으로 시험 |
| `installed` | 이미 설치됨 | 새 대화에서 1번으로 시험하도록 안내 |
| `manual` | 이 셀에 연결 도구가 없음 | 2번을 직접 실행 |
| `pending` | 플러그인이 아직 없음 | 잠시 뒤 `get_site`(`include_mcp_connection=true`)로 `plugin_id`를 다시 확인하고 2번으로. 다시 게시하지 않음 |

1. **먼저 시험하기** · 이음 도구가 보이면 읽기만 하는 `ieum_board`를 한 번 부릅니다. 결과의 `room`이 이 사이트의 `/room` 주소면 연결이 끝난 것입니다. 다른 주소면 다른 협업실이 답한 것이므로 2번으로 갑니다. 업무를 만들거나 제출하지 마세요.
2. **안 보일 때만 설치 화면 띄우기** · `result.plugin_id`로 `plugin_management.suggest_plugins`를 `{"plugin_ids": ["<result.plugin_id>"]}`로 부릅니다. `connection`이 `offered`면 이미 띄웠으므로 다시 띄우지 않습니다. Install과 Connect는 사용자가 누릅니다.
   - ‘Already installed’가 나오면 새 대화에서 다시 시험합니다.
   - 이 도구가 없으면 플러그인 → Personal → Created by you → 이음 → Install → Connect를 안내합니다.
3. **새 업무 알림 켜기 (기본)** · 새로 설치할 때 연결을 확인한 대화에서 이어서 합니다. 사용자가 따로 부탁하지 않아도 설치의 한 단계로 하고, 켰다고 한 줄로 알립니다. 싫다고 하면 하지 않습니다. 협업실의 ‘연결 확인 문구’만 받은 대화에서는 연결만 확인합니다.
   - `ieum_setup({role:"dots"})`의 `chatgpt.events.ready`가 `true`인지 봅니다.
   - 이 대화가 MCP Events 구독을 지원하면 닷츠 대상 `ieum.attention`을 `ttlMs=null`로 한 번 구독합니다. 이미 활성 구독이 있으면 그대로 씁니다. 결과가 불명확하면 다시 만들지 않습니다.
   - 구독 도구가 이 대화에 없으면 `/room#operations`에서 **닷츠**를 누르고 **메시지 복사** → ChatGPT 새 대화에서 @이음을 고른 뒤 보내라고 안내합니다. 켜졌다고 말하지 않습니다.
   - 구독만 합니다. 업무를 열거나 제출하지 않습니다.
4. **사이트 예약** · 사용자가 예약이나 예약 제안을 요청했고 연결이 확인된 경우에 진행합니다. `get_site`로 이 사이트의 `automations`를 봅니다.
   - 값이 없거나 `null`이면 겹치는지 알 수 없으므로 만들지도 제안하지도 않습니다.
   - 같은 일을 하는 예약이 있으면 그대로 둡니다. 멈춰 있어도 사용자가 부탁하기 전에는 다시 켜지 않습니다.
   - 빈 목록이고 사용자가 제안을 요청했다면 `offer_site_schedule`로 **한 번만** 제안합니다. 문구는 `ieum_setup`의 `chatgpt.schedule.text`를 그대로, 간격은 1시간, 시간대는 사용자의 것으로 합니다. 사용자가 단추로 수락하면 예약이 생기므로 `create_schedule`을 또 부르지 않습니다.
   - 빈 목록이고 사용자가 예약 생성을 요청했다면 `create_schedule`을 씁니다. 부르기 직전에 `automations`를 다시 확인합니다.
   - 예약이 저장된 것과 실제로 돈 것은 다릅니다. 첫 실행 뒤 `/room#operations`의 닷츠 기록을 보라고 알립니다.

나머지 순서와 문구는 [Sites 설치 안내](sites.md)의 ‘ChatGPT 전용 기능 켜기’를 따르세요. 새 업무 알림에 쓰는 열쇠는 이음이 스스로 만들므로 따로 넣지 않습니다. 비밀값은 `.openai/hosting.json`이나 소스에 넣지 마세요.

## 사이트 출입 열쇠 만들기

사용자가 PC 연결 도구의 설치 창에서 복사한 문구로 부탁할 때만 만듭니다. 비공개 사이트에 PC 프로그램이 들어올 때 쓰는 열쇠(Sites bypass token)이며, 사이트 공개 범위는 바꾸지 않습니다.

- 부탁한 주소가 이 계정이 소유한 이음 사이트인지 먼저 확인합니다.
- 새로 만들면 앞 열쇠를 못 쓰게 됩니다. 다른 PC에 이미 넣은 열쇠가 있는지 묻고, 있으면 그 PC에도 새 열쇠를 넣어야 한다고 알린 뒤 만듭니다.
- 열쇠는 사용자에게 한 번만 보여 주고 PC 설치 창에만 넣게 하세요. 파일, 소스, 로그, 협업실, 업무 댓글에 적지 마세요.
- 열쇠를 만드는 도구가 없으면 그대로 알리고 공개 범위를 바꾸는 방법으로 대신하지 마세요.

## Google Drive

설치를 마칠 때 “구글 드라이브나 원드라이브를 지금 연결할까요? 나중에 해도 됩니다.”라고 한 번 묻고, 원하면 `/room#operations-storage`(파일 보관함)에서 화면의 순서를 따르게 하세요. 원드라이브는 개인 계정만 되며 리디렉션 URI는 `/api/onedrive/callback`입니다.

문서와 이미지를 이음에 직접 올리는 기능은 Google 계정 없이도 작동합니다. 관리자는 Drive 연결 없이도 공유 주소를 추가할 수 있습니다. 이음 안의 공유 대상과 Google의 원본 열람 권한은 따로 관리하세요. Google Drive는 설치를 마친 뒤 사용자가 별도로 요청하면 연결하세요.

- Google Cloud에서 Drive API를 사용 설정하고 웹 애플리케이션용 OAuth 클라이언트를 만듭니다. 설치된 협업실의 실제 HTTPS 주소 뒤에 `/api/drive/callback`을 붙여 승인된 리디렉션 URI로 등록하세요.
- 닷츠 알림용 열쇠는 이음이 스스로 만들지만 Drive에는 쓰지 않습니다. `IEUM_EVENTS_KEY`를 이미 넣었다면 키를 더 만들지 않아도 됩니다. 없으면 해당 사이트의 Worker 비밀 설정에 사용자가 `IEUM_EVENTS_KEY`나 `GOOGLE_DRIVE_TOKEN_KEY`를 등록합니다. 설치본마다 안전하게 생성한 무작위 32바이트를 16진수 64자로 저장하세요. 키를 바꾸면 기존 연결의 인증 정보를 읽을 수 없어 다시 설정하고 승인해야 합니다.
- 공통 OAuth 클라이언트를 쓰려면 같은 비밀 설정에 `GOOGLE_DRIVE_CLIENT_ID`와 `GOOGLE_DRIVE_CLIENT_SECRET`을 함께 등록합니다. 공통 설정이 없으면 관리자가 공동 자료실의 **Google Drive → Google OAuth 최초 설정**에서 자신의 클라이언트 ID와 보안 비밀번호를 직접 입력할 수 있습니다.
- 비밀값을 스킬, 설치 ZIP, 소스, 배포 매니페스트, 채팅이나 로그에 넣지 마세요. 비밀 설정 기능이 없으면 Drive를 미연결로 두고 직접 업로드를 안내하세요.
- 소유자가 `drive.file` 범위를 승인한 뒤 이 앱이 만들었거나 접근을 허용받은 파일을 선택합니다. 가져온 파일의 수신자는 별도로 지정하세요. 내보내기는 내 Drive에 새 사본을 만듭니다. 양쪽에서 자동으로 변경 사항을 동기화하지 않습니다.
