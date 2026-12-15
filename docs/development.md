# 개발 및 운영 가이드

[이음 홈](../README.md) · [빠른 시작](user-guide.md) · [아키텍처](architecture.md)

## 공개 범위와 버전

이 저장소의 기준은 2026년 12월 15일 공개된 **ChatGPT Sites 버전 12**입니다. 이 번호는 사이트 배포 순번입니다. `package.json`의 패키지 버전은 `1.0.0`이며, `private: true`는 npm 패키지로 잘못 발행하는 것을 막는 옵션입니다.

공개본에는 애플리케이션 코드, 스키마와 마이그레이션, 가상 데이터 기반 시험, 사용 자료가 포함됩니다. 운영 DB의 행, 연결 키, 세션, 실제 인증 토큰, 이전 저장소의 Git 이력은 포함하지 않았습니다. [호스팅 설정](../.openai/hosting.json)의 `YOUR_SITES_PROJECT_ID`는 새 환경에서 채울 예시값입니다.

## 로컬에서 검증하기

빌드 확인 환경은 Node.js 24, npm 11, Python 3.12입니다. Node.js의 `node:sqlite`를 사용합니다. Python에서 사용하는 모듈은 표준 라이브러리에 포함됩니다.

```sh
node --version
npm --version
python3 --version
npm ci --ignore-scripts
npm run build
npm test
python3 scripts/materials.py --check
```

`npm run build`를 먼저 실행하세요. 테스트가 빌드된 Worker를 가져옵니다. `npm test`는 외부 앱에 작업을 보내지 않으며 운영 연결도 필요하지 않습니다. 앱을 모두 닫은 상태에서의 실제 예약 실행은 각 앱의 실행 기록과 별도로 대조해야 합니다.

| 확인 대상 | 실행 명령 |
|---|---|
| 웹 화면, 공개 자료와 계정별 권한 | `node --test test/ieum.test.mjs` |
| 듀엣 OAuth와 갱신 | `node --test test/duet-oauth.test.mjs` |
| 뮤즈 시험·업무 연결 및 승인 범위 | `node --test test/muse-trial.test.mjs` |
| 순차 처리, 반려, 중복 제출과 재시도 | `node --test test/workflow.test.mjs` |

`npm run build`는 배포 파일을 만듭니다. 저장소에 상시 실행용 `npm start` 명령은 없습니다. 화면만 살펴보려면 [공개 체험판](https://ieum-ai-room.kimhj.chatgpt.site/demo)을 이용할 수 있습니다.

## 변경 위치

| 변경할 내용 | 원본 |
|---|---|
| 웹 화면, 입력 폼과 연결 관리 | [ui/app.js](../ui/app.js), [ui/style.css](../ui/style.css), [ui/index.html](../ui/index.html) |
| 담당자 추천 규칙 | [shared/classify.js](../shared/classify.js) |
| 단계 변경, 검토 자료 공개 범위와 재시도 | [worker/workflow.js](../worker/workflow.js) |
| 웹 요청과 소유자용 MCP | [worker/index.js](../worker/index.js) |
| 역할별 MCP와 OAuth | [worker/bridge.js](../worker/bridge.js), [worker/oauth.js](../worker/oauth.js), [worker/muse.js](../worker/muse.js) |
| DB 스키마와 마이그레이션 | [db/schema.ts](../db/schema.ts), [drizzle](../drizzle/) |
| 사용 안내 원본과 각 앱에 보낼 문구 | [shared/guide.json](../shared/guide.json), [ui/prompts.json](../ui/prompts.json) |
| 스킬과 설치 화면 정보 | [SKILL.md](../skills/ieum/SKILL.md), [openai.yaml](../skills/ieum/agents/openai.yaml) |

### 사용 자료와 스킬 수정

[빌드 스크립트](../scripts/build.mjs)는 [자료 생성기](../scripts/materials.py)를 호출합니다. 생성기가 안내 원본과 앱별 문구를 읽어 `skills/ieum/references/setup.md`를 만들고, 이 파일과 스킬 지침·표시 설정을 `ui/skill.zip`에 묶습니다. 두 파일은 저장소에 함께 들어갑니다.

1. 먼저 원본 문구나 스킬 파일을 수정합니다.
2. `npm run build` 후 `npm test`와 `python3 scripts/materials.py --check`를 실행합니다.
3. `git status --short`에서 원본과 생성 파일을 함께 확인하세요. ZIP의 생성 환경이 달라지면 압축 결과가 바뀔 수 있습니다.

### DB 스키마 수정

[Drizzle 설정](../drizzle.config.ts)은 SQLite 방언을 사용합니다. 스키마를 바꿀 때만 `npm run db:generate`를 실행하고 새 SQL과 `drizzle/meta`의 차이를 검토하세요. 이미 적용한 마이그레이션 파일은 보존하세요. 새 환경에서는 빈 데이터베이스에 번호순으로 적용해 테스트합니다. 운영 환경에서는 백업과 복구 방법을 확인한 뒤 아직 적용하지 않은 변경만 반영하세요.

## 별도 환경 배포 전 확인

이음은 ChatGPT Sites가 제공하는 로그인 정보와 Worker의 DB 바인딩을 사용합니다. GitHub에 복사해도 별도 서비스가 자동으로 실행되지는 않습니다.

1. **호스팅과 DB**　새 프로젝트에서 발급한 프로젝트 ID를 사용하고 `DB` 바인딩을 독립된 D1 호환 DB에 연결합니다. `mcp` 기능을 지원하는지 확인합니다.
2. **로그인 신뢰 경계**　소유자 확인은 호스팅 계층에서 인증 후 전달한 `oai-authenticated-user-id`에 의존합니다. 다른 환경에서는 외부 요청의 사용자 식별 헤더를 제거하고 서버가 검증한 사용자 정보로 설정해야 합니다. 신뢰할 수 있는 인증 계층을 마련하기 전에는 소유자 API를 공개하지 마세요.
3. **서비스 주소**　공개본의 OAuth 발급자와 앱별 안내는 현재 서비스 주소에 맞춰져 있습니다. 새 도메인으로 바꿀 때는 아래 명령으로 관련 파일을 확인하세요. Worker의 발급자, 웹 주소, 안내 원본, 스킬과 테스트를 일치시키고 자료를 다시 생성합니다.
4. **OAuth 연결**　듀엣과 뮤즈의 리소스 주소, 인증 메타데이터와 콜백을 검토합니다. 클라이언트가 공식적으로 지정한 콜백만 사용하세요. 뮤즈의 시험 권한과 업무 권한은 별도로 승인합니다. 새 서비스에는 해당 환경 전용 연결을 설정하세요.
5. **빌드와 배포**　`npm run build`와 테스트를 통과한 뒤 `dist/.openai/hosting.json`, `dist/server/index.js`와 `dist/drizzle/`을 호스팅 환경에 맞게 사용하세요. 공개 저장소에는 실제 운영 자격 증명을 커밋하지 마세요.

```sh
git grep -nF 'ieum-ai-room.kimhj.chatgpt.site' -- worker ui shared scripts skills test
```

## 운영 점검

- 로그아웃한 상태에서 첫 화면과 안내서를 열고, 협업실에서 로그인을 요구하는지 확인하세요.
- 소유자별로 업무와 연결 목록이 분리되는지 가상 자료로 점검합니다. 화면 캡처나 오류 보고에 업무 원문·연결 코드·인증 링크를 포함하지 마세요.
- 듀엣과 뮤즈는 승인 기록과 도구 호출 시각을 각각 확인합니다. 닷츠의 계정 도구 기록은 같은 계정의 ChatGPT 호출도 포함하므로 앱별 예약 실행 여부는 해당 앱에서 확인합니다.
- 업무 번호, 차례, 문안 승인, 결과 제출 시각, 최종 보고를 차례로 대조하세요. 지연과 중단, 재시도는 [상태 처리 설명](architecture.md)을 참고하세요.
- 앱 권한을 철회할 때는 해당 연결 방식과 앱에 저장한 반복 일정을 각각 확인하세요. 스킬 삭제만으로 기존 연결과 일정이 해제되지는 않습니다.
