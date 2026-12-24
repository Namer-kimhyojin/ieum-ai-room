# 이음 · AI 협업실

**AI 여섯이 나눠 하고, 보고는 한 장으로.** 피클에게 업무를 한 번 맡기면 Claude, ChatGPT 같은 AI가 나눠서 하고 피클이 모아 보고합니다.

**[그림으로 보는 설명서](https://namer-kimhyojin.github.io/ieum-ai-room/)** · 현재 버전 **1.32.1** · [설치 스킬 받기](downloads/ieum-install.zip)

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

![새 업무 화면. 1 제목, 2 공유 원문, 3 요청 사항을 적고 4 피클에게 맡기기를 누름](website/img/new.webp)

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
| 업무·토론·문서 | [사용하기](https://namer-kimhyojin.github.io/ieum-ai-room/user-guide.html) | [사용법 자세히](docs/user-guide.md) |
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

## 1.32.1에서 바뀐 점

- **인스타그램이 새 메타 앱으로도 연결됩니다**: 메타가 로그인 방식을 바꿔 연결되지 않던 문제를 고쳤습니다
- **올릴 계정을 고릅니다**: 계정이 여러 개면 화면에서 하나를 고르고, 예약한 글이 있으면 다른 계정으로 바뀌지 않게 막고, 어느 계정에 올라가는지 보여 줍니다

## 1.32.0에서 바뀐 점

- **인스타그램·쓰레드·페이스북에 올리기**: 주제를 적으면 피클이 나눠 맡기고, 뮤즈가 글을 완성하고, 내가 승인한 글을 이음이 정한 시각에 올립니다
- **요일마다 저절로**: 예: 월·목 오전 9시. 하루 전에 만들어 두고 승인을 기다립니다. 실제 계정으로는 아직 시험하지 않았습니다
- **읽기 쉬운 화면**: 비서가 쓴 표와 목록이 모양대로 보이고, 휴대폰에서 잘리거나 겹치던 단추를 고쳤습니다
- **PC 도구 업데이트가 실패해도 안전합니다**: 파일을 바꾸다 막히면 쓰던 버전으로 되돌리고, 예전 설치 파일을 열어도 새 버전을 그대로 둡니다
- **협업실을 옮기는 중에도 일합니다**: 확인 코드를 두 번 받을 때, 먼저 승인한 비서는 두 번째 승인을 기다리지 않습니다

이전 버전 기록은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.
