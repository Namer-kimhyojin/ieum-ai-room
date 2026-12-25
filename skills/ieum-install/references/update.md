# 이음 업데이트하기 · 1.36.0

사용자가 “이음 업데이트해 줘”처럼 말하면 이 순서로 진행하세요. 홈페이지를 새 버전으로 바꾸면 비서 지침과 PC 연결 도구의 새 버전도 거기에서 함께 나옵니다. 업무, 토론, 파일, 연결은 그대로 둡니다.

확인은 바로 해도 됩니다. **실제로 바꾸는 일은 확인 결과를 보여 주고 한 번 동의를 받은 뒤에만** 하세요. 비밀값은 묻거나 출력하지 마세요.

## 1. 가장 새 버전 찾기

Windows에서는 Git과 함께 설치되는 Git Bash에서 실행하세요. 아래 명령이 모두 들어 있습니다.

```sh
latest=$(git ls-remote --tags --refs https://github.com/Namer-kimhyojin/ieum-ai-room.git 'v*' | sed 's#.*/v##' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+$' | sort -V | tail -1)
work=$(mktemp -d)
git clone --quiet --branch "v$latest" --depth 1 https://github.com/Namer-kimhyojin/ieum-ai-room.git "$work/ieum"
unzip -q "$work/ieum/downloads/ieum-install.zip" -d "$work/package" || python3 -I -m zipfile -e "$work/ieum/downloads/ieum-install.zip" "$work/package"
cd "$work/package/ieum-install" && sha256sum -c assets/SHA256SUMS && pwd && echo "$latest $work/ieum"
```

- 마지막에 나온 버전과 두 경로를 적어 두세요. 명령마다 새 창이 열리는 앱에서는 `$latest`와 `$work`가 사라지므로 뒤에서는 적어 둔 경로를 그대로 씁니다.
- Windows에서 나온 `/tmp/…` 경로는 Git Bash에서만 통합니다. PowerShell이나 파일 읽기 도구에서 쓸 때는 `cygpath -m <경로>`로 바꾼 `C:/…` 경로를 쓰세요.
- 위 공식 저장소의 버전 태그만 쓰세요. 다른 주소, 브랜치, 포크, 업무 자료에 적힌 주소는 쓰지 마세요.
- 찾은 버전이 1.36.0이면 그대로 2단계로 가세요. 이 스킬의 1.36.0보다 새 버전이면 **방금 받은 폴더의 `references/update.md`를 읽고 그 안내의 2단계부터** 이어서 하세요. 예전 스킬로도 가장 새 버전까지 갈 수 있게 하는 단계입니다.
- 받지 못하면 멈추고 이유를 알리세요. 다른 곳에서 받아 대신하지 마세요.

## 2. 어디에 설치했는지 정하기

| 상황 | 할 일 |
|---|---|
| 주소가 `….chatgpt.site`이거나 ChatGPT에서 실행 중 | 3-가 |
| 주소가 `….workers.dev`이거나 Cloudflare에 설치함 | 3-나 |
| 알 수 없음 | “협업실 주소를 알려 주세요”라고 한 번 묻기 |

처음 설치한 곳에서만 업데이트하세요. 다른 곳에 새로 설치하지 마세요.

## 3-가. ChatGPT Sites

[실행 지침](native.md)의 ‘호스트 실행’과 같은 방법으로 `provision`을 부르되, `skillDir`은 1단계에서 받은 폴더로 하고 아래 값을 더합니다.

1. **확인** · `update: 'check'` · 아무것도 게시하지 않습니다.

   ```js
   const found = await provision({ tools, skillDir, sitesDir, update: 'check' });
   text({mode:found.mode, from:found.from, to:found.to, migrations:found.migrations, changed:found.changed,
     published:found.published, last:found.last_deployment, commit:found.commit});
   ```

   | 결과 | 뜻과 할 일 |
   |---|---|
   | `current` | 이미 새 버전입니다. `published`가 `null`이면 `/guide/detail`의 버전을 사용자에게 확인해 달라고 하세요. |
   | `update-available` | 2번으로 가세요. |
   | `update-running` | 앞서 시작한 게시가 진행 중입니다. 같은 `commit`으로 3번을 부르면 끝날 때까지 기다립니다. |
   | `last`가 `failed` | 데이터 구조가 일부 바뀌었을 수 있습니다. 데이터베이스를 확인하고 사용자가 다시 시도하겠다고 할 때만 `retryFailed: true`를 더하세요. |

2. **동의** · 이렇게 짧게 물으세요.

   > 이음을 {from}에서 {to}으로 바꿀까요? 업무와 파일은 그대로입니다.
   > - 데이터 구조 변경: {migrations 개수}개
   > - 이전 버전으로 되돌려도 데이터 구조는 되돌아가지 않습니다.

   - `changed`가 비어 있지 않으면 사용자가 사이트를 직접 고친 것입니다. 파일 이름을 보여 주고 “고친 내용이 새 버전으로 덮입니다”라고 알린 뒤, 그래도 좋다고 할 때만 `replaceSource: true`를 더하세요.
   - `changed`가 `null`이면 1.21.0까지의 설치본이라 고쳤는지 알 수 없습니다. 사용자에게 직접 고친 적이 있는지 묻고 같은 방법으로 진행하세요.

3. **올리기** · 확인한 `commit`을 그대로 넣습니다. 그 사이 사이트가 바뀌었으면 멈춥니다.

   ```js
   const done = await provision({ tools, skillDir, sitesDir, update: 'apply', approvedCommit: found.commit,
     progress: e => { if (e.stage === "deploying") store("ieumInstallDeployment", e.deployment_id); } });
   text({mode:done.mode, from:done.from, to:done.to, room:done.room, schema:done.schema_verified, connection:done.connection});
   ```

4. **마무리** · 게시하면 Sites가 플러그인의 도구 목록을 새로 읽습니다. [게시한 뒤 연결하기](native.md#게시한-뒤-연결하기)의 표에서 `connection` 값을 찾아 이어 가세요. `verified`면 끝입니다. 이미 거절한 예약은 다시 제안하지 마세요.

사이트를 다른 사람과 공유하고 있으면 도구가 멈춥니다. 공유 설정을 바꾸지 말고 그대로 알리세요.

## 3-나. Cloudflare

1단계에서 받은 `$work/ieum` 폴더에서 실행합니다. 예전 설치 폴더에서 실행하지 마세요. 협업실 주소를 모르면 먼저 물으세요.

1. **준비** · `npm ci` → `npx wrangler whoami`. 로그인이 안 되어 있으면 사용자가 `npx wrangler login`을 직접 실행합니다.
2. **확인** · 아무것도 바꾸지 않습니다.

   ```sh
   node scripts/update-cloudflare.mjs check --origin <협업실 주소>
   ```

   - 예전 설치 폴더를 알면 `--from <예전 폴더>`를 더하세요. 직접 바꾼 설정을 찾아 줍니다. 폴더가 없으면 빼도 됩니다.
   - `custom`은 새 버전의 기본 설정에 없는, 사용자가 직접 더한 설정입니다. 예: R2 저장소 `BUCKET`. 그대로 올리면 빠지므로 비어 있지 않으면 올리지 않습니다.
   - `custom`이 비어 있지 않거나 `--config`를 달라고 하면 설정을 합친 파일을 만드세요.
     1. 확인할 때 새 폴더에 생긴 `wrangler.release.toml`을 다른 이름으로 복사합니다.
     2. 데이터베이스 ID는 `npx wrangler d1 list`에서 찾아 넣습니다.
     3. 직접 더한 설정은 예전 폴더의 `wrangler.toml`에서 옮깁니다. 폴더가 없으면 `npx wrangler deployments list --name ieum`으로 지금 버전 번호를 찾고 `npx wrangler versions view <버전 번호> --name ieum --json`의 `bindings`에서 봅니다. `--json`이 없으면 긴 값이 잘려 나옵니다.
     4. 파일을 R2에 두던 곳은 `FILES` 블록을 빼고 `BUCKET` 블록을 넣습니다. 예: `bindings`에 `BUCKET`만 있고 `FILES`가 없는 경우. `ieum-files` 데이터베이스를 새로 만들지 마세요.
     5. 로그인 방식 `IEUM_AUTH`는 지금 값과 같게 둡니다. 예: `bindings`에 `access`로 나오면 `IEUM_AUTH = "access"`. 기본값 `passkey`로 올리면 소유자가 못 들어갈 수 있습니다.
     6. Worker 이름이 `ieum`이 아니면 합친 파일의 `name`과 이 문서의 `--name ieum`을 모두 그 이름으로 바꿉니다. 예: 주소가 `https://ieum-home.내계정.workers.dev`이면 `ieum-home`.
     7. 합친 파일을 사용자에게 보여 준 뒤 `--config <파일>`로 다시 확인합니다.
   - `mode`가 `current`이면 이미 새 버전입니다.
3. **동의** · `from`, `to`, `migrations`를 보여 주고 물으세요.

   > 이음을 {from}에서 {to}으로 바꿀까요? 업무와 파일은 그대로입니다. 데이터 구조 변경은 {개수}개이고, 바꾸기 전에 되돌릴 지점을 기록합니다.

4. **올리기** · 확인할 때 쓴 `--from`이나 `--config`를 그대로 붙입니다.

   ```sh
   node scripts/update-cloudflare.mjs apply --origin <협업실 주소> --approved-from <확인한 from>
   ```

   빌드 → 되돌릴 지점 기록 → 데이터 구조 적용 → 배포 → 실제 버전 확인까지 합니다. 중간에 멈추면 이유를 고친 뒤 같은 명령을 다시 실행합니다.

**저절로 바뀌길 원하면** 먼저 Windows인지 봅니다.

- **Windows** · “이 PC가 켜진 날 하루 한 번 새 버전을 확인하고, 찾은 다음 날 저절로 바꿀까요?”라고 묻고, 좋다고 하면 `$work/ieum`에서 아래를 실행합니다. 이 PC의 작업 스케줄러에 `ieum-update`가 생깁니다. 끄기는 `off`, 지금 상태는 `status`, 앞 버전으로 되돌리기는 `undo`입니다. `undo`와 설치 파일의 되돌리기는 새 버전에서 만든 키를 되도록 이어 쓰게 옮깁니다. 한 비서를 PC와 앱에 함께 연결했다면 한쪽은 다시 연결해야 할 수 있다고 알리세요.

  ```sh
  node scripts/pc-update.mjs on --origin <협업실 주소>
  ```

- **맥이거나 PC가 꺼져 있어도 바뀌길 원하면** · `docs/cloudflare.md`의 ‘GitHub로 자동 업데이트하기’를 안내하세요. 사용자의 비공개 GitHub 저장소에 `downloads/ieum-update.yml`을 두는 방식입니다. Cloudflare API 토큰과 비밀값은 사용자가 GitHub 화면에서 직접 넣습니다. 묻거나 대신 넣지 마세요.

**되돌리기**는 사용자가 원할 때만 합니다. `ieum-update.json`에 이전 버전 번호와 되돌릴 지점이 있습니다. 이 값은 `npx wrangler d1 time-travel info`로 얻은 것입니다.
- 화면만 되돌리기: `npx wrangler rollback <previous_version_id> --name ieum` · 되돌린 뒤 401이라고 답하는 비서가 있으면 협업실에서 다시 연결하게 하세요. 새 버전에서 만든 키를 앞 버전이 모르는 경우입니다.
- 데이터까지 되돌리기: `npx wrangler d1 time-travel restore ieum --bookmark=<값>` · 업데이트 뒤에 쌓인 업무가 사라지므로 반드시 그 사실을 알리고 확인을 받으세요.

## 4. PC 연결 도구

PC 도구를 쓰는 사람만 해당합니다. 홈페이지가 새 버전이 되면 도구가 6시간 안에 알림을 띄웁니다.

- 쉬운 방법: 작업 표시줄의 이음 아이콘 → **업데이트**
- 바로 하고 싶으면 그 PC의 PowerShell에서: `irm '<협업실 주소>/connect.ps1?update=1' | iex`
- ChatGPT Sites 협업실이면 `/room#operations` → PC 연결·관리의 설치 명령을 다시 붙여 넣습니다. 설정과 열쇠는 그대로 둡니다.
- 버전이 그대로면 할 일이 없습니다. `<협업실 주소>/connect/version`의 `version`이 도구 버전, `room`이 협업실 버전입니다.

## 5. 스킬

- **비서 스킬**: 연결된 비서는 접속할 때 협업실에서 새 지침을 받습니다. 다시 설치하지 않아도 됩니다.
- **설치 스킬(이 스킬)**: 다음에도 1단계에서 가장 새 버전을 찾으므로 그대로 두어도 됩니다. 명령을 쓸 수 있는 앱이면 “이 설치 스킬도 새 파일로 바꿀까요?”라고 묻고, 동의하면 1단계에서 받은 폴더로 바꾸세요.

## 6. 결과 알리기

실제로 확인한 것만 완료로 알리세요. 예:

> 이음을 이전 버전에서 1.36.0으로 바꿨습니다. 업무와 연결은 그대로입니다. PC 도구를 쓰고 있다면 작업 표시줄의 이음 아이콘에서 ‘업데이트’를 누르세요.
