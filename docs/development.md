# 개발 및 운영 가이드

[개인 설치](installation.md) · [AI별 연결](connections.md) · [첫 업무 실습](user-guide.md) · [아키텍처](architecture.md)

## 공개 범위와 버전

현재 설치 스킬 릴리스는 **1.2.0**입니다. 기존 사이트 배포 순번 12에 해당하는 코드는 `sites-v12` 태그에 보관합니다. `package.json`의 `private: true`는 npm 패키지 발행을 막는 옵션입니다. 사이트의 공개 범위는 ChatGPT Sites에서 별도로 관리합니다.

공개본에는 애플리케이션 코드, 스키마와 마이그레이션, 가상 데이터 기반 시험, 사용 자료가 포함됩니다. 운영 DB의 행, 연결 키, 세션, 실제 인증 토큰, 이전 저장소의 Git 이력은 포함하지 않았습니다. `.openai/hosting.json`의 `YOUR_SITES_PROJECT_ID`는 새 환경에서 채울 예시값입니다.

## 계정별 설치와 복구

[설치 스킬 ZIP](../downloads/ieum-install.zip)을 가져와 `$ieum-install`을 호출하면 현재 ChatGPT 계정의 Sites에서 설치를 진행합니다. 스킬 가져오기, 사이트 생성·배포 권한, Git과 아래 빌드 도구를 실행할 환경이 필요합니다. 본인 사이트를 설치하려는 사용자는 [설치 안내](installation.md)를 따르세요.

| 단계 | 확인할 내용 |
|---|---|
| 기존 설치 찾기 | `list_sites`에서 현재 사용자가 소유한 사이트를 조회합니다. 설명의 `ieum-personal/v1` 표식과 `ieum-personal-`로 시작하는 주소 식별자를 확인합니다. 개인화한 프로젝트의 설치 정보는 `ieum-install.json`에 기록합니다. 제목만으로 설치 대상을 결정하지 않습니다. |
| 첫 설치 | ‘이음 · 내 AI 협업실’이라는 비공개 사이트를 생성합니다. 주소에는 `ieum-personal-` 뒤에 임의의 문자열을 붙입니다. 전용 D1을 `DB`에, 비공개 R2를 `BUCKET`에 연결하고 계정용 MCP 도구를 구성합니다. |
| 완료한 설치 재실행 | 기존 개인 주소를 다시 사용합니다. 새 사이트 생성, 업무 데이터 초기화, 개인 설정 덮어쓰기를 피합니다. |
| 중단된 설치 복구 | 기존 프로젝트의 배포 상태와 설치 표식을 대조합니다. 후보가 여러 개이면 사용자가 지정한 주소와 소유권을 확인한 뒤 이어갑니다. 로그나 공개 저장소에 사용자 식별 정보나 자격 증명을 남기지 마세요. |

개인 설치에는 공개 전환이나 다른 계정의 업무·연결·예약 이관이 포함되지 않습니다. 본인이 새 사이트에 로그인하고 앱별 권한을 부여해야 합니다. 사이트가 비공개일 때 외부 브라우저와 OAuth 클라이언트의 접근이 제한될 수 있습니다. 접근 실패를 이유로 사이트를 공개하거나 인증 검사를 해제하지 마세요.

## 로컬에서 검증하기

기존 사이트 버전 12의 검증 환경은 Node.js 24, npm 11, Python 3.12입니다. 아래 명령은 현재 공개 저장소 루트에서 실행하세요. 테스트는 Node.js의 `node:sqlite`를 사용합니다.

```sh
git --version
node --version
npm --version
python3 --version
npm ci --ignore-scripts
npm run build
npm test
python3 scripts/materials.py --check
python3 scripts/package-installer.py --check
```

`npm run build`를 먼저 실행하세요. 테스트가 빌드된 Worker를 가져옵니다. `npm test`는 외부 앱에 작업을 보내지 않으며 운영 연결도 필요하지 않습니다. 앱을 모두 닫은 상태에서의 실제 예약 실행은 각 앱의 실행 기록과 별도로 대조해야 합니다.

| 확인 대상 | 실행 명령 |
|---|---|
| 웹 화면, 공개 자료와 계정별 권한 | `node --test test/ieum.test.mjs` |
| 듀엣 OAuth와 갱신 | `node --test test/duet-oauth.test.mjs` |
| 공동 자료실, 전송과 버전 권한 | `node --test test/files.test.mjs` |
| 문서 내용 추출 | `node --test test/extract.test.mjs` |
| Google Drive 연동 | `node --test test/drive.test.mjs` |
| 뮤즈 시험·업무 연결 및 승인 범위 | `node --test test/muse-trial.test.mjs` |
| 순차 처리, 반려, 중복 제출과 재시도 | `node --test test/workflow.test.mjs` |
| 배포용 템플릿과 개인 설치본의 구분 | `node --test test/installation.test.mjs` |
| 개인 설치 생성·중단 복구와 중복 방지 | `node --test test/installer-host.test.mjs` |

`npm run build`는 배포 파일을 만듭니다. 저장소에 상시 실행용 `npm start` 명령은 없습니다. 협업 예제의 입력과 결과는 [첫 업무 실습](user-guide.md)에서 확인할 수 있습니다.

### 뮤즈 일반 업무의 제출 동작 확인

가상 자료로 뮤즈에게 배정한 기존 일반 업무와 새 일반 업무를 각각 확인하세요. `automatic=false`인 업무는 뮤즈의 `ieum_next`가 반환하지 않아야 합니다. 사용자가 지정한 번호로 `ieum_get({id})`을 호출해 미제출 상태를 확인한 뒤 해당 초안을 승인받습니다.

- 뮤즈 역할로 미배정 업무에 접근하거나 `reviewed:true` 없이 문안을 제출하면 거부돼야 합니다.
- `ieum_submit({id,text,reviewed:true})`로 승인 문안을 제출하고 다시 조회해 `results.muse`와 문안을 비교합니다. 같은 내용의 재요청은 결과를 중복 저장하지 않고, 다른 내용으로 덮어쓰면 충돌해야 합니다.
- 이음은 앱이 전달한 `reviewed` 값을 검증합니다. 뮤즈 대화를 조회하지 않으므로 실제 승인과 수정 후 재승인 절차는 뮤즈 대화에서도 별도로 확인하세요. 소유자의 **검토 후 등록** 경로도 확인합니다.

### 역할별 지침과 보고 절차 확인

1. `/room#agents`에서 네 역할을 확인하세요. 승인한 `/agent` 화면을 갱신해 `state.skill`을 확인하고, 역할별 원본·ZIP·MCP로 전달되는 지침이 같은지 대조하세요. 다른 역할로 바꿔 호출할 수 없는지, 뮤즈 시험용 연결은 상태 조회만 허용하는지 확인하세요.
2. 피클에게 가상 자료를 맡겨 담당 자동 추천과 명시 지정, 기본 병렬과 선택한 순차 방식을 구분하세요. `receipt`에 업무 번호·담당·순서가 맞는지 확인합니다. 역할별로 `job.brief`와 공유 가능한 자료만 보이는지 검사합니다.
3. 기존 일반 업무와 새 업무에 담당자 결과를 모두 제출하세요. 소유자와 피클의 `report`, 저장된 `final`이 유지되는지 확인하세요. 취합 요청과 취소가 해당 건의 피클 조회에만 영향을 주고 일반 업무의 `automatic` 값이 유지돼야 합니다.
4. 피클이 `ieum_finalize`로 저장한 뒤 재조회한 `final`을 대조하세요. 이미 보고한 업무가 다음 조회에 다시 나오지 않아야 합니다. 소유자 외에는 `/api/review`나 `ieum_review`로 완료 또는 수정을 결정할 수 없어야 합니다.
5. 별개의 보고에서 완료 확정과 수정 요청을 각각 시험하세요. 수정 요청을 반복하거나 동시에 보내도 한 보고에 새 번호가 하나만 연결돼야 합니다. 새 담당이 받는 원문과 `job.feedback`에 이전 보고와 비공개 결과가 섞이지 않는지, 새 보고에서 다시 수정을 요청할 수 있는지 확인하세요.

## 변경 위치

| 변경할 내용 | 원본 |
|---|---|
| 웹 화면, 입력 폼과 연결 관리 | `ui/app.js`, `ui/style.css`, `ui/index.html` |
| 공동 자료실 화면과 파일 처리 | `ui/files.js`, `worker/files.js` |
| 문서 내용 추출과 Google Drive 연동 | `worker/extract.js`, `worker/drive.js` |
| 담당자 추천 규칙 | `shared/classify.js` |
| 단계 변경, 검토 자료 공개 범위와 재시도 | `worker/workflow.js` |
| 웹 요청과 소유자용 MCP | `worker/index.js` |
| 역할별 MCP와 OAuth | `worker/bridge.js`, `worker/oauth.js`, `worker/muse.js` |
| DB 스키마와 마이그레이션 | `db/schema.ts`, `drizzle/` |
| 사용 안내 원본과 각 앱에 보낼 문구 | `shared/guide.json`, `ui/prompts.json` |
| 설치 스킬 지침과 설치 처리 | `skills/ieum-install/SKILL.md`, `skills/ieum-install/scripts/install.py`, `skills/ieum-install/scripts/provision.mjs` |
| 설치 스킬 배포 파일 생성 | `scripts/package-installer.py` |
| 기존 협업실 사용 스킬과 표시 정보 | `skills/ieum/SKILL.md`, `skills/ieum/agents/openai.yaml` |
| 앱별 지침 원본 | `skills/ieum-pickle/SKILL.md`, `skills/ieum-duet/SKILL.md`, `skills/ieum-muse/SKILL.md`, `skills/ieum-dots/SKILL.md` |

### 설치·사용·역할별 스킬 배포

스킬마다 목적과 배포 경로가 다릅니다.

| 파일 | 원본과 용도 |
|---|---|
| `downloads/ieum-install.zip` | 설치 지침·실행 파일과 배포용 소스 묶음 `assets/source.json`, 검증용 `assets/SHA256SUMS`를 담습니다. 저장소와 GitHub Pages에서 같은 릴리스 파일을 제공합니다. |
| `downloads/ieum-{role}.zip` | 역할마다 하나의 ZIP으로 배포합니다. `{role}`은 `pickle`, `duet`, `muse`, `dots`입니다. 이음에서도 `/skills/ieum-{role}.zip` 경로로 받을 수 있습니다. |
| `ui/skill.zip` | `skills/ieum/`의 업무 지침과 안내서를 묶습니다. 개인 배포본의 `/skill.zip`과 `/setup.md`가 해당 개인 주소를 가리키는지 확인하세요. |

`scripts/build.mjs`는 공개 저장소에서 설치 ZIP을 생성합니다. 개인 설치본에서는 `ieum-install.json`의 프로젝트 ID, 설치 표식, 사이트 주소를 확인하고 설치 ZIP 생성은 건너뜁니다. 두 환경 모두 `scripts/materials.py`가 안내 원본과 앱별 문구를 읽어 `skills/ieum/references/setup.md`를 만들고, 이 파일과 스킬 지침·표시 설정을 `ui/skill.zip`에 묶습니다.

1. 먼저 원본 문구나 스킬 파일을 수정합니다.
2. 공개 저장소에서 위 검증 명령으로 빌드, 테스트, 생성 파일 검사를 실행하세요. 설치 ZIP만 다시 만들려면 `python3 scripts/package-installer.py`를 사용합니다.
3. `git status --short`에서 원본과 생성 파일을 함께 확인하세요. ZIP의 생성 환경이 달라지면 압축 결과가 바뀔 수 있습니다.

### DB 스키마 수정

`drizzle.config.ts`는 SQLite 방언을 사용합니다. 스키마를 바꿀 때만 `npm run db:generate`를 실행하고 새 SQL과 `drizzle/meta`의 차이를 검토하세요. 이미 적용한 마이그레이션 파일은 보존하세요. 새 환경에서는 빈 데이터베이스에 번호순으로 적용해 테스트합니다. 운영 환경에서는 백업과 복구 방법을 확인한 뒤 아직 적용하지 않은 변경만 반영하세요.

## 1.2.0의 저장소와 전송 한도

`drizzle/0010_shared_files.sql`의 변경 사항과 D1 `DB`, 비공개 R2 `BUCKET` 바인딩을 함께 확인하세요. 기존 설치를 직접 갱신한다면 종전 DB를 유지하고 누락된 마이그레이션만 적용합니다. 버킷을 공개하지 마세요. 소유자와 역할별로 파일 목록·읽기·새 버전·수신 범위 변경과 최종 보고 후 추가 제한을 점검하세요.

뮤즈 업무 OAuth의 MCP 요청 본문 한도가 16 KiB에서 512 KiB로 늘었습니다. 이는 전송 요청 한 건의 한도입니다. 파일당 한도는 8 MiB입니다. `begin`이 반환하는 `chunk_size`에 맞춰 조각을 보내고 `finish` 후 `submit` 또는 본문 제출을 한 번만 요청하세요. 승인과 파일별 접근 권한은 그대로 적용됩니다.

## Google Drive 직접 연결 설정

주소만 등록하거나 파일을 직접 업로드할 때는 Google OAuth가 필요 없습니다. **소유자가 Drive에서 가져오거나 Drive로 복사하려는 경우에만** 다음 항목을 설정하세요.

1. Google Cloud 프로젝트에서 Drive API를 사용 설정합니다. OAuth 동의 화면과 앱 사용자를 설정하고 필요한 경우 테스트 사용자를 등록합니다.
2. **웹 애플리케이션** 유형으로 OAuth 클라이언트를 만듭니다. 승인된 리디렉션 URI는 `{내 협업실 주소}/api/drive/callback`입니다. 기본 주소에 경로를 한 번만 붙여 정확히 일치시키세요.
3. 배포 환경의 서버 비밀값 저장소에 `GOOGLE_DRIVE_TOKEN_KEY`를 설정합니다. 암호학적으로 안전한 난수 32바이트를 16진수 64자리로 표현한 값입니다. 기존 암호화 데이터를 다시 읽으려면 같은 키가 필요합니다.
4. 아래 한 가지 방식으로 OAuth 앱을 설정합니다. 서버 비밀값 설정이 지원되지 않는 환경에서는 링크 등록 또는 수동 업로드·다운로드를 사용하세요.
5. 소유자 계정으로 자료실에서 **Google Drive**를 열고 `drive.file` 범위를 확인해 승인합니다. 가상 자료로 가져오기, 수신자 지정, 내 드라이브로 사본 전송과 연결 해제를 확인하세요.

| 방식 | 필요한 설정 |
|---|---|
| 공용 OAuth 앱 | 서버 비밀값에 `GOOGLE_DRIVE_CLIENT_ID`와 `GOOGLE_DRIVE_CLIENT_SECRET`을 함께 설정합니다. 사용자별 Google 권한은 각 소유자가 별도로 승인합니다. |
| 개인 OAuth 앱 | 서버에 `GOOGLE_DRIVE_TOKEN_KEY`만 설정한 환경에서는 각 소유자가 이음의 개인 앱 설정에 본인의 웹 클라이언트 ID와 비밀값을 직접 입력합니다. 개인 비밀값은 암호화해 저장하고 다시 표시하지 않습니다. |

비밀값과 토큰을 대화, 업무 원문, 클라이언트 코드, ZIP, 저장소, 화면 캡처나 로그에 남기지 마세요. 인증 대기 중이거나 연결된 개인 앱의 설정을 바꾸려면 먼저 연결을 해제해야 합니다. 이미 전송한 사본은 해제 뒤에도 남습니다. Google 쪽 철회가 실패했다면 계정에서도 접근 권한을 제거하세요.

## 직접 배포할 때 확인할 사항

아래 항목은 설치 스킬을 개발하거나 다른 호스팅 환경에 직접 배포할 때 확인합니다. 이음은 ChatGPT Sites가 제공하는 로그인 정보와 Worker의 DB 바인딩을 사용합니다.

1. **호스팅과 DB**　새 프로젝트에서 발급한 프로젝트 ID를 사용하고 `DB`를 독립된 D1 호환 DB에, `BUCKET`을 비공개 R2 저장소에 연결합니다. `mcp` 기능을 지원하는지 확인합니다.
2. **로그인 신뢰 경계**　소유자 확인은 호스팅 계층에서 인증 후 전달한 `oai-authenticated-user-id`에 의존합니다. 다른 환경에서는 외부 요청의 사용자 식별 헤더를 제거하고 서버가 검증한 사용자 정보로 설정해야 합니다. 신뢰할 수 있는 인증 계층을 마련하기 전에는 소유자 API를 공개하지 마세요.
3. **서비스 주소**　개인화된 프로젝트에서 `ieum-install.json`의 `origin`, Worker의 발급자, 웹 주소, 안내 문구와 사용 스킬을 대조하세요. 예를 들어 듀엣의 주소는 `{내 협업실 주소}/bridge`가 되어야 합니다. 배포 대상 주소를 반영한 뒤 자료를 다시 생성하세요.
4. **OAuth 연결**　듀엣과 뮤즈의 리소스 주소, 인증 메타데이터와 콜백을 검토합니다. 클라이언트가 공식적으로 지정한 콜백만 사용하세요. 뮤즈의 시험 권한과 업무 권한은 별도로 승인합니다. 새 서비스에는 해당 환경 전용 연결을 설정하세요.
5. **빌드와 배포**　`npm run build`와 테스트를 통과한 뒤 `dist/.openai/hosting.json`, `dist/server/index.js`와 `dist/drizzle/`을 호스팅 환경에 맞게 사용하세요. 공개 저장소에는 실제 운영 자격 증명을 커밋하지 마세요.

## 운영 점검

- 개인 사이트는 소유자 계정으로 주소와 접근 범위를 확인하고 권한이 없는 계정에서 비공개 콘텐츠가 보이지 않는지 점검하세요.
- 같은 계정에서 설치를 다시 요청해도 주소가 유지되고 본인이 변경한 설정과 기존 업무가 남는지 확인하세요. 별도 계정에서 설치한 사이트는 독립된 주소와 데이터베이스를 가져야 합니다.
- 소유자별로 업무와 연결 목록이 분리되는지 가상 자료로 점검합니다. 화면 캡처나 오류 보고에 업무 원문·연결 코드·인증 링크를 포함하지 마세요.
- 듀엣과 뮤즈는 승인 기록과 도구 호출 시각을 각각 확인합니다. 닷츠의 계정 도구 기록은 같은 계정의 ChatGPT 호출도 포함하므로 앱별 예약 실행 여부는 해당 앱에서 확인합니다.
- 업무 번호, 차례, 문안 승인, 결과 제출 시각, 최종 보고를 차례로 대조하세요. 지연과 중단, 재시도는 [상태 처리 설명](architecture.md)을 참고하세요.
- 앱 권한을 철회할 때는 해당 연결 방식과 앱에 저장한 반복 일정을 각각 확인하세요. 스킬 삭제만으로 기존 연결과 일정이 해제되지는 않습니다.

## GitHub Pages 설명서 관리

설명서 본문은 `docs/*.md`에, 첫 화면과 스타일 및 삽화는 `website/`에 있습니다. Python 3.9 이상과 Pandoc 3.1 이상이 있는 환경에서 다음 명령으로 `dist/pages/`를 생성하세요.

```sh
npm run build
python3 scripts/pages.py
```

생성기는 여섯 문서를 HTML로 변환하고 문서 내부 링크, 그림 파일, 설치 ZIP의 해시와 서버 주소를 검사합니다. `dist/pages/`의 내용만 `gh-pages` 브랜치 루트에 배포합니다. 설치 ZIP과 네 역할의 ZIP은 저장소 `downloads/`의 배포 파일과 동일해야 합니다. Pages에는 DB나 로그인 기능이 없고, 설정 문구를 복사할 때 다른 서비스로 전송하지 않습니다.

Sites가 예상 주소를 곧바로 제공하지 않는 환경에서는 설치 스킬이 같은 비공개 프로젝트에서 준비 화면을 먼저 배포해 주소를 확보합니다. 그 주소로 OAuth 설정과 사용자용 스킬을 생성해 완성본을 배포합니다. 배포 버전은 두 개여도 사이트와 업무 DB는 한 개씩입니다. 재시도 때 준비 화면만 보이면 기존 사이트에서 설치 상태를 확인하세요.
