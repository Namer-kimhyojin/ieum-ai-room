# 이음 · AI 협업실

**AI 여섯이 나눠 하고, 보고는 한 장으로.** 피클에게 업무를 한 번 맡기면 Claude, ChatGPT 같은 AI가 나눠서 하고 피클이 모아 보고합니다.

**[그림으로 보는 설명서](https://namer-kimhyojin.github.io/ieum-ai-room/)** · 현재 버전 **1.30.0** · [설치 스킬 받기](downloads/ieum-install.zip)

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
2. PC에 AI 앱을 준비합니다. Claude 사용자는 Claude Code, Gemini 사용자는 [Antigravity](https://antigravity.google/)입니다. Node.js 24 이상, Python 3.9 이상, Git도 필요합니다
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

## 1.30.0에서 바뀐 점

- **PC 연결 도구 0.11.0**: ChatGPT Sites 협업실에서도 쓸 수 있습니다. Cloudflare 협업실은 쓰는 방법이 그대로입니다
- **PC 연결 도구 설치**(ChatGPT Sites 설치): 협업 운영 → PC 연결·관리의 명령으로 설치하고, 처음 한 번 사이트 출입 열쇠를 넣습니다
- **ChatGPT 연결까지 이어서**(ChatGPT Sites 설치): 설치가 끝나면 이음 플러그인 설치 화면을 띄웁니다. Install → Connect만 누르면 됩니다
- 실제 ChatGPT Sites 계정으로는 아직 시험하지 않았습니다(ChatGPT Sites 설치)

이전 버전 기록은 [CHANGELOG.md](CHANGELOG.md)에 있습니다.
