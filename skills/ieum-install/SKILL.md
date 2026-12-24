---
name: ieum-install
description: "이음 AI 협업실을 내 계정에 설치하거나 중단된 설치를 이어갈 때 사용합니다. 내 Cloudflare(Worker·D1·패스키 로그인) 또는 내 ChatGPT Sites 중 한 곳에 설치하고, 이미 설치한 이음을 최신 버전으로 업데이트합니다. 예: ‘이음 업데이트해 줘’, ‘이음을 Cloudflare에 설치해 줘’, ‘이음을 내 ChatGPT에 설치해 줘’. 이용 방법 질문과 업무 처리에는 실행하지 않습니다."
---

# 이음 설치 1.34.0

설치 설명만 요청하면 실행하지 말고 순서만 안내하세요. 설치를 요청하면 먼저 어디에 설치할지 정하고, 그곳의 안내 하나만 읽어 끝까지 따르세요.

이 파일을 스킬로 넣지 않고 GitHub 저장소에서 바로 읽고 있어도 똑같이 하면 됩니다.

## 0. 여기서 할 수 있는지 보기

명령을 실행할 수 없는 채팅이거나 사용자의 컴퓨터가 아닌 곳(클라우드 작업 공간)이고 ChatGPT Sites 도구도 없으면 설치할 수 없습니다. 설치한 척하지 말고 사용자의 컴퓨터에 맞는 줄을 안내한 뒤 멈추세요. 어떤 컴퓨터인지 모르면 두 줄을 모두 알려 주세요.

- Windows: [설치 파일](https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd)을 받아 두 번 클릭하기. Cloudflare 가입부터 지문 등록까지 창이 차례로 안내하고, AI가 필요 없습니다. 이미 설치한 사람도 새로 받은 같은 파일로 새 버전으로 바꾸고, 저절로 바뀌게 할 수 있습니다.
- 맥: 내 컴퓨터에서 명령을 실행하는 AI 앱(예: Claude Code, Antigravity)에 이 문장을 그대로 보내기. `https://github.com/Namer-kimhyojin/ieum-ai-room 이음 설치해 줘.`

## 1. 어디에 설치할지 정하기

위에서부터 먼저 맞는 줄을 따르세요.

| 상황 | 설치할 곳 | 읽을 안내 |
|---|---|---|
| 사용자가 Cloudflare를 말함 · 예: ‘이음을 Cloudflare에 설치해 줘’ | 내 Cloudflare | [Cloudflare 설치](references/cloudflare.md) |
| 사용자가 ChatGPT나 Sites를 말함 · 예: ‘내 ChatGPT 계정에 설치해 줘’ | 내 ChatGPT Sites | [ChatGPT Sites 설치](references/sites.md) |
| 업데이트 · 예: ‘이음 업데이트해 줘’, ‘이음 자동 업데이트를 이 PC에 켜 줘’ | 처음 설치한 곳 | [업데이트](references/update.md) |
| 이어서 설치 | 처음 설치한 곳 | 그곳의 안내 |
| 말하지 않았고 ChatGPT에서 실행 중이며 Sites 도구가 있음 | 내 ChatGPT Sites | [ChatGPT Sites 설치](references/sites.md) |
| 말하지 않았고 내 컴퓨터에서 명령을 실행할 수 있음 · 예: Claude Code, Antigravity | 내 Cloudflare | [Cloudflare 설치](references/cloudflare.md) |
| 그 밖에 분명하지 않음 | 한 번 묻기 | 답에 맞는 안내 |

물을 때는 이렇게 짧게 물으세요.

> 이음을 어디에 설치할까요?
> - Cloudflare (추천): 무료 요금제, 지문·PIN 로그인, 서버 자동 실행 됨
> - ChatGPT Sites: ChatGPT 계정 로그인, 서버 자동 실행 안 됨

## 2. 공통 규칙

- 정한 곳에 필요한 도구나 권한이 없으면 멈추고 무엇이 없는지 알리세요. 묻지 않고 다른 곳으로 바꿔 설치하지 마세요.
- 두 안내의 순서와 파일을 섞지 마세요. Cloudflare는 GitHub 고정 태그 `v1.34.0`을, ChatGPT Sites는 이 스킬에 든 `assets/source.json`을 씁니다.
- 저장소에서 읽고 있으면 `assets` 폴더가 없습니다. ChatGPT Sites에 설치할 때만 [실행 지침](references/native.md#준비)대로 ZIP을 풀어 쓰세요. Cloudflare 설치에는 필요 없습니다.
- 이미 설치된 것이 있으면 새로 만들지 말고 이어서 진행하세요. 기존 업무와 파일을 지우거나 덮어쓰지 마세요.
- 비밀번호, API 키, 토큰, 설정 코드를 대화로 받거나 출력하지 마세요.
- 실제로 확인한 것만 완료로 보고하고, 끝나지 않은 단계와 이유를 함께 알리세요.
