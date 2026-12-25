# 이음 · AI 협업실

**AI 여섯이 나눠 하고, 보고는 한 장으로.** 피클에게 업무를 한 번 맡기면 Claude, ChatGPT 같은 AI가 나눠서 하고 피클이 모아 보고합니다.

**[그림으로 보는 설명서](https://namer-kimhyojin.github.io/ieum-ai-room/)** · 현재 버전 **1.36.0** · [설치 스킬 받기](downloads/ieum-install.zip)

```mermaid
flowchart LR
  A["나<br/>안내문 만들어 줘"] --> B["피클<br/>나눠 줌"]
  B --> C["듀엣 (Claude)<br/>준비할 일 정리"]
  B --> D["뮤즈 (Meta AI)<br/>안내문 쓰기"]
  B --> E["닷츠 (ChatGPT)<br/>시각과 정원 확인"]
  C --> F["피클<br/>한 장으로 보고"]
  D --> F
  E --> F
```

![새 업무 화면. 1 무엇을 부탁할까요, 2 비서가 알아야 할 내용, 3 요청 사항을 적고 맨 아래 피클에게 맡기기를 누름](website/img/new.webp)

## 설치하기

**Windows 컴퓨터라면 파일 하나로 끝납니다.**

1. [Cloudflare에 회원가입](https://dash.cloudflare.com/sign-up)합니다. 무료이고 카드 등록은 필요 없습니다
2. [설치 파일](https://namer-kimhyojin.github.io/ieum-ai-room/downloads/ieum-install.cmd)을 받아 두 번 클릭합니다. 파란 창이 나오면 **추가 정보 → 실행**을 누릅니다
3. 창에 나온 대로 로그인하고 지문을 등록합니다. 컴퓨터에 있는 AI도 이어서 연결합니다

**맥을 쓰거나 AI에게 맡기고 싶다면** 가입한 뒤 아래 문장을 그대로 보냅니다.

```text
https://github.com/Namer-kimhyojin/ieum-ai-room 이음 설치해 줘.
```

- [Claude Code](https://claude.com/claude-code)나 [Antigravity](https://antigravity.google/)처럼 내 컴퓨터에서 명령을 실행하는 AI에게 보내세요. 채팅만 되는 AI는 설치하지 못합니다. ChatGPT는 사이트를 만드는 도구(Sites)가 있을 때만 설치합니다
- 로그인 허용, 만들 것 확인, 지문 등록, 비서 연결 승인은 직접 합니다

> **설치를 부탁받은 AI에게**: 이 요약만 보고 설치하지 마세요. [AGENTS.md](AGENTS.md)를 읽고 [설치 스킬](skills/ieum-install/SKILL.md)의 순서를 그대로 따르세요.

ChatGPT 사용자는 [설치 스킬 ZIP](downloads/ieum-install.zip)으로 [ChatGPT에 설치](https://namer-kimhyojin.github.io/ieum-ai-room/installation.html)할 수 있습니다.

## 어떤 설명이 필요한가요

| 하고 싶은 일 | 쉬운 설명 | 자세한 설명 |
|---|---|---|
| 설치 | [설치하기](https://namer-kimhyojin.github.io/ieum-ai-room/cloudflare.html) | [Cloudflare](docs/cloudflare.md) · [ChatGPT](docs/installation.md) |
| AI 연결 | [비서 연결하기](https://namer-kimhyojin.github.io/ieum-ai-room/connections.html) | [비서 연결 자세히](docs/connections.md) |
| 업무·토론·문서·SNS 올리기 | [사용하기](https://namer-kimhyojin.github.io/ieum-ai-room/user-guide.html) | [사용법 자세히](docs/user-guide.md) |
| 안 될 때 | [문제 해결](https://namer-kimhyojin.github.io/ieum-ai-room/troubleshooting.html) | [문제 해결 자세히](docs/troubleshooting.md) |
| 코드 고치기 | | [구조](docs/architecture.md) · [개발과 운영](docs/development.md) · [모든 조건을 적은 기술 문서](docs/reference) |

## 여섯 비서

| 비서 | 앱 | 맡는 일 | 지침 파일 |
|---|---|---|---|
| 피클 | Pickle | 일을 나눠 주고 마지막에 보고 | [받기](downloads/ieum-pickle.zip) |
| 듀엣 | Claude | 계획과 긴 글 | [받기](downloads/ieum-duet.zip) |
| 뮤즈 | Meta AI | 안내문과 홍보 문구 | [받기](downloads/ieum-muse.zip) |
| 닷츠 | ChatGPT | 사실과 숫자 확인 | [받기](downloads/ieum-dots.zip) |
| 제미나이 | Gemini | 최신 자료와 다른 의견 | [받기](downloads/ieum-gemini.zip) |
| 그록 | Grok | 요즘 반응 살피기 | [받기](downloads/ieum-grok.zip) |

- 여섯을 모두 연결하지 않아도 됩니다. PC를 켜 두지 않아도 됩니다
- 업무와 파일은 내 계정에 저장됩니다. 업무를 맡은 AI 앱은 그 내용을 읽으니 개인정보는 넣지 마세요

## 1.36.0에서 바뀐 점

- **QR과 단추로 연결합니다**: 노트북에 나온 QR을 휴대폰으로 찍으면 하던 단계가 그대로 열립니다. QR에는 비밀 키가 들어 있지 않습니다
- **피클은 키 없이 고칩니다**: ‘피클에게 보내기’를 누르고, 피클이 알려 준 숫자 6개를 적고 ‘승인’하면 끝납니다
- **새 조회 키는 쓸 휴대폰에서 만듭니다**: 노트북에서 휴대폰으로 키를 옮기지 않아도 됩니다
- **‘조치 필요’에서 바로 고칩니다**: 줄마다 ‘듀엣 다시 연결’ 같은 단추가 하나씩 있습니다
- **승인 단추가 하나입니다**: 본인 확인(지문·PIN)은 그대로입니다

## 1.35.0에서 바뀐 점

- **창을 닫아도 테스트가 이어집니다**: 피클 자동 실행 테스트를 시작하고 브라우저를 꺼도, 끝나면 업무함 맨 위와 휴대폰 알림으로 알려 줍니다
- **내가 고친 글을 지킵니다**: ‘고쳐 달라기’를 누르는 순간 자동 점검이 겹쳐도 비서의 옛 글로 되돌아가지 않습니다
- **못 만든 글을 다시 해 봅니다**: 정한 요일의 글을 시작하지 못하면 게시 3시간 전까지 다시 하고, 까닭을 휴대폰으로 알려 줍니다
- **비서를 꺼도 멈추지 않습니다**: 비서를 끄는 순간 다른 비서가 낸 글이 남고, 토론도 다음 비서로 넘어갑니다
- **닫은 업무는 늦은 글을 받지 않습니다**: 비서가 뒤늦게 낸 글이 필요하면 ‘다시 열기’를 누르세요

## 1.34.2에서 바뀐 점

- **조회 키를 휴대폰에서 바로 만듭니다**: 컴퓨터의 키 창에 나온 QR을 휴대폰으로 찍으면 같은 창이 열립니다. 만들어 바로 앱에 붙여 넣으면 됩니다
- **맞지 않는 키를 알려 줍니다**: 피클 같은 앱이 옛 키로 계속 들어오면 ‘조치 필요’에 나옵니다. 피클은 ‘피클 고치기’, 다른 비서는 ‘새 키로 바꾸기’를 누르세요
- **고치면 알림이 사라집니다**: 새 키로 잘 들어오면 멈춘 키 알림이 10분쯤 뒤 저절로 없어집니다
- **첫 화면 QR이 새 모습입니다**: 카메라로 찍는 휴대폰 그림 안에 QR을 넣었습니다

## 1.34.1에서 바뀐 점

- **첫 화면에 QR이 생겼습니다**: 컴퓨터로 이음 첫 화면을 열고 휴대폰 카메라로 찍으면 내 협업실이 열립니다
- **처음 쓰는 휴대폰도 할 일을 알려 줍니다**: 로그인 화면이 로그인된 컴퓨터에서 ‘휴대폰 추가 (QR)’를 먼저 누르라고 안내합니다
- **로그인 뒤에는 협업실 안으로만 갑니다**: 다른 사이트 주소가 붙은 링크로 로그인해도 그 사이트로 넘어가지 않습니다

## 1.34.0에서 바뀐 점

- **화면을 새로 꾸몄습니다**: 메뉴를 왼쪽 한 줄(휴대폰은 아래)로 모으고, 화면마다 지금 할 일을 맨 위에 둡니다. ‘자세한 안내’는 주제 열 개를 그림으로 보여 줍니다
- **PC 연결 도구를 써도 비서 앱의 키가 멈추지 않습니다**: 앱에 넣는 키와 PC의 키를 따로 둡니다. 예: PC를 새로 연결해도 피클 앱에 401 오류가 나지 않습니다
- **저절로 새 버전으로 바꿀 수 있습니다**(Windows): 설치 파일이 물을 때 y를 누르면 하루 한 번 확인해 바꿉니다. 이미 설치했다면 새 설치 파일을 한 번 실행하세요
- **비서 연결이 덜 끊깁니다**: 답을 한 번 놓쳐도 연결이 지워지지 않고, 비서를 꺼 둔 동안 키가 만료되지 않습니다
- **잃어버린 기기를 한 번에 막습니다**: ‘모든 비서 연결 끊기’가 다른 기기 로그인도 함께 끊습니다. 새 표 하나가 생기고 쓰던 자료는 그대로입니다

이전 버전 기록은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.
