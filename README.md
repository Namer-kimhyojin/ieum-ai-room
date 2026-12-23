# 이음 · AI 협업실

**AI 여섯이 나눠 하고, 보고는 한 장으로.** 피클에게 업무를 한 번 맡기면 Claude, ChatGPT 같은 AI가 나눠서 하고 피클이 모아 보고합니다.

**[그림으로 보는 설명서](https://namer-kimhyojin.github.io/ieum-ai-room/)** · 현재 버전 **1.30.1** · [설치 스킬 받기](downloads/ieum-install.zip)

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

Claude·Gemini 사용자는 Cloudflare에 설치합니다.

1. [Cloudflare에 회원가입](https://dash.cloudflare.com/sign-up)합니다. 무료이고 카드 등록은 필요 없습니다. 이미 계정이 있으면 건너뛰세요
2. PC에 AI 앱을 준비합니다. Claude 사용자는 Claude Code, Gemini 사용자는 [Antigravity](https://antigravity.google/)입니다. Node.js 24 이상, Python 3.9 이상, Git도 쓰는데, 없으면 AI가 한 번 묻고 설치합니다
3. [설치 스킬](downloads/ieum-install.zip)의 압축을 풀어 `ieum-install` 폴더를 넣습니다. Claude 사용자는 `C:\Users\내 이름\.claude\skills\`, Gemini 사용자는 `C:\Users\내 이름\.agents\skills\`입니다
4. AI 앱에 아래 문장을 보냅니다. 로그인 창이 뜨면 1번에서 만든 계정으로 로그인하세요

```text
이음을 Cloudflare에 설치해 줘.
```

ChatGPT 사용자는 같은 스킬로 [ChatGPT에 설치](https://namer-kimhyojin.github.io/ieum-ai-room/installation.html)할 수 있습니다.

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

## 1.30.1에서 바뀐 점

- **필요한 프로그램 자동 설치**: PC 연결 도구와 설치 AI가 Node.js 같은 프로그램을 챙겨 설치합니다. 처음 쓰는 PC에서 `0x8a150042`로 멈추던 오류를 고쳤습니다
- **뮤즈·그록 설치 오류**: PowerShell 7을 쓰는 PC에서 `CommandNotFoundException`으로 멈추던 오류를 고쳤습니다. 실패하면 이유를 보여 줍니다
- **닷츠(PC 도구)**: 일시정지 중 1분마다 되풀이하던 확인을 정한 간격으로 돌리고, Codex에서 다른 비서 연결을 지워도 멈추지 않습니다
- **닷츠(ChatGPT Sites)**: 다시 ChatGPT 로그인만으로 연결되게 했습니다. 새 업무 알림(MCP 이벤트)도 비밀값 없이 처음부터 켜져 있습니다
- **AI 토론방**: 토론 방식과 어긋나던 ‘발언 순서’ 선택을 없앴습니다. 차례대로 발언하면 참여자 목록 순서를 따릅니다

이전 버전 기록은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.
