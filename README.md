# 이음 · AI 협업실

피클에게 맡긴 일을 듀엣·뮤즈·닷츠가 나누어 처리하고, 피클이 최종 보고를 남길 때까지 한곳에서 확인하는 웹 서비스입니다. 이 저장소에는 **ChatGPT Sites 배포 버전 12**의 소스와 사용자·개발자 문서가 담겨 있습니다.

[이음 열기](https://ieum-ai-room.kimhj.chatgpt.site/) · [체험판](https://ieum-ai-room.kimhj.chatgpt.site/demo) · [빠른 시작](docs/user-guide.md) · [앱별 설정 문구](https://ieum-ai-room.kimhj.chatgpt.site/guide#connect)

## 한 건이 처리되는 과정

시민 강연 안내문에 적힌 시간과 정원이 확정 자료와 다르다고 가정해 보세요. **피클에 맡기기**에서 원문과 전단 내용을 입력하고 **순차 협업**을 선택하면 다음 순서로 검토할 수 있습니다.

| 단계 | 담당 | 이음에 남는 내용 |
|---|---|---|
| 배정 | 피클 | 공유 원문, 업무 번호와 담당자 |
| 기획 | 듀엣 | 장소·좌석·접수 준비 사항과 다음 담당에게 전달할 자료 |
| 문안 | 뮤즈 | 사용자가 확인하고 승인한 안내문 |
| 검토 | 닷츠 | 전단의 오후 3시를 오후 2시로, 정원 50명을 40명으로 고치는 근거 |
| 보고 | 피클 | 수정한 내용과 아직 정해지지 않은 접수 링크를 구분한 최종 보고 |

필요한 담당만 선택할 수 있습니다. 이전 단계로 반려하면 해당 단계부터 다시 검토하며, 이전 결과는 최신 취합본에서 제외합니다. 각자 원문을 독립적으로 검토하려면 순차 협업을 끄세요.

**처음 둘러볼 때는 [체험판](https://ieum-ai-room.kimhj.chatgpt.site/demo)을 이용하세요.** 새로고침하면 예시가 초기화됩니다. [내 협업실](https://ieum-ai-room.kimhj.chatgpt.site/room)은 ChatGPT 계정별로 업무를 저장합니다.

## 연결과 자동 실행

| 앱 | 권장 연결 방법 | 확인할 사항 |
|---|---|---|
| [피클](https://ieum-ai-room.kimhj.chatgpt.site/guide#pickle) | 전용 브라우저 | 협업실에서 역할과 6자리 확인 번호 대조 |
| [듀엣](https://ieum-ai-room.kimhj.chatgpt.site/guide#duet) | Claude 맞춤 커넥터와 OAuth | `ieum_status`에서 듀엣 역할 확인 |
| [뮤즈](https://ieum-ai-room.kimhj.chatgpt.site/guide#muse) | 업무용 OAuth | `trial=false` 확인 후 초안과 수정본을 문안마다 승인 |
| [닷츠](https://ieum-ai-room.kimhj.chatgpt.site/guide#dots) | ChatGPT 계정의 이음 플러그인 | 닷츠 전용 조회·제출 도구 사용 |

이음은 업무를 보관하고 다음 담당에게 보여 줍니다. 각 앱이 **직접 요청 또는 앱에 등록된 예약**으로 업무를 확인해야 다음 단계가 시작됩니다. 최종 보고는 피클이 이음에 저장하고 피클 대화에도 남기도록 안내합니다. 이음 자체는 별도 모델 API를 호출하지 않으며, 각 앱의 이용 조건·사용량·도구 승인 정책이 적용됩니다.

## 설명 자료

| 필요한 정보 | 문서 |
|---|---|
| 처음 연결해 예시 한 건 처리하기 | [사용자 빠른 시작](docs/user-guide.md) |
| 앱별로 복사할 지침, 반복 실행과 오류 대응 | [전체 사용 안내서](skills/ieum/references/setup.md) |
| 스킬 설치와 동작 원칙 | [스킬 ZIP](ui/skill.zip) · [스킬 지침](skills/ieum/SKILL.md) |
| 요청 흐름도, 역할별 권한, 데이터 모델과 재시도 | [아키텍처](docs/architecture.md) |
| 빌드, 테스트, 별도 환경 배포와 운영 점검 | [개발·운영 가이드](docs/development.md) |

## 소스 확인하기

Node.js 24, npm, Python 3 환경에서 아래 명령을 실행하세요. 저장소 루트에서 실행하면 됩니다.

```sh
npm ci --ignore-scripts
npm run build
npm test
python3 scripts/materials.py --check
```

빌드는 웹 화면과 MCP 처리 코드를 `dist/server/index.js`에 묶고 안내서와 스킬 ZIP을 생성합니다. 테스트는 메모리 SQLite와 모의 요청으로 동작합니다. 버전 12에서는 66개 테스트를 통과했습니다.

**별도 배포 전 확인**　운영 프로젝트 ID는 예시값으로 교체했습니다. 별도 호스팅에는 본인의 프로젝트와 데이터베이스, 신뢰할 수 있는 로그인 처리, 도메인에 맞는 OAuth 설정이 필요합니다. [배포 전 점검 항목](docs/development.md)을 먼저 확인하세요.
