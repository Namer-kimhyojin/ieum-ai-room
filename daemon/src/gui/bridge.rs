//! 화면 ↔ 프로그램 메시지. 화면이 보내는 명령은 검사한 뒤에만 쓰고,
//! 프로그램이 보내는 자료는 스크립트 안전 문자열로 바꾼다.
use crate::clis::Cli;
use crate::config::Role;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 화면이 보낼 수 있는 메시지 최대 길이
pub const MAX_MESSAGE: usize = 12_000; // 사이트 출입 열쇠(최대 8000자)가 들어갈 만큼

/// 화면에서 받은 비밀값 (디버그 출력에 값이 나오지 않게)
#[derive(Clone, PartialEq, Eq, Deserialize)]
#[serde(transparent)]
pub struct Secret(pub String);

impl std::fmt::Debug for Secret {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("•••")
    }
}

/// 화면이 보내는 명령
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case", deny_unknown_fields)]
pub enum UiCommand {
    /// 화면 준비됨 → 첫 자료 보내기
    Ready,
    /// 실행 도구 다시 찾기
    Detect,
    /// ① 고른 비서와 실행 도구
    Choose { roles: Vec<String>, cli: BTreeMap<String, String> },
    /// 협업실 주소를 모를 때 붙여 넣은 주소
    Room { url: String },
    /// ② 연결 시작 (확인 코드 받기)
    Start,
    /// 만료된 코드 대신 새 코드
    NewCode,
    Login { cli: String },
    Install { cli: String },
    OpenRoom,
    CheckNow,
    Pause,
    Resume,
    Reconnect,
    /// 실행 도구 탭: 상태 보내기 · 최신 버전으로 · Node.js 설치
    Tools,
    Upgrade { cli: String },
    InstallNode,
    /// Gemini API 키 확인·저장, 키 만드는 곳 열기
    GeminiKey { key: Secret },
    OpenKeyPage,
    /// 설정 탭: 자료 보내기 · 역할 값 저장 · 연결 시험 · 이 PC 연결 끊기(키 삭제) · 키 직접 넣기
    Settings,
    SaveRole {
        role: String,
        enabled: bool,
        #[serde(default)]
        interval_seconds: Option<u64>,
        timeout_seconds: u64,
        fallback: bool,
    },
    CheckRole { role: String },
    Forget { role: String },
    /// 이 PC에 연결된 비서를 모두 끊기
    ForgetAll,
    SetKey { role: String, mcp: bool, key: Secret },
    /// ChatGPT Sites 협업실의 사이트 출입 열쇠 확인·저장
    SiteKey { key: Secret },
    /// 열쇠를 만들러 ChatGPT 열기
    OpenChatgpt,
    /// 로그온 자동 실행 켜기·끄기
    Autostart { on: bool },
    /// 협업실 주소 바꾸기 → 그 주소로 설치 창
    ChangeOrigin { origin: String },
    CheckUpdate,
    OpenConfig,
    /// 상태 창 비서 카드의 '연결하기·다시 설정' → 그 비서만 고른 설치 창
    SetupRole { role: String },
    /// 설치 창 ③의 '콘솔로 다시 실행' → 진행이 모두 보이는 콘솔 마법사
    Console,
    OpenLogs,
    /// 새 버전으로 업데이트 (협업실의 /connect.ps1?update=1)
    Update,
    /// 창 안 제목 표시줄: drag(끌어 옮기기) · minimize · close
    Window { act: String },
    /// 활동 기록 보내기 (polls=true면 반복 조회 줄도 포함)
    Logs {
        #[serde(default)]
        polls: bool,
    },
    Close,
}

/// 화면 메시지 해석·검사 (모르는 명령·역할·실행 도구는 거절)
pub fn parse_command(raw: &str) -> Result<UiCommand, String> {
    if raw.len() > MAX_MESSAGE {
        return Err("메시지가 너무 깁니다".into());
    }
    let c: UiCommand = serde_json::from_str(raw).map_err(|e| format!("알 수 없는 메시지: {e}"))?;
    match &c {
        UiCommand::Choose { .. } => {
            choices(&c)?;
        }
        UiCommand::Login { cli } | UiCommand::Install { cli } | UiCommand::Upgrade { cli } => {
            Cli::parse(cli).ok_or_else(|| format!("알 수 없는 실행 도구: {cli}"))?;
        }
        UiCommand::Window { act } => {
            if !["drag", "minimize", "close"].contains(&act.as_str()) {
                return Err(format!("알 수 없는 창 동작: {act}"));
            }
        }
        UiCommand::ChangeOrigin { origin } => {
            crate::config::validate_origin(origin)?;
        }
        UiCommand::SetupRole { role }
        | UiCommand::SaveRole { role, .. }
        | UiCommand::CheckRole { role }
        | UiCommand::Forget { role }
        | UiCommand::SetKey { role, .. } => {
            Role::parse(role)?;
        }
        _ => {}
    }
    Ok(c)
}

/// Choose 명령 → (역할 목록(정해진 순서), 역할별 실행 도구)
pub fn choices(c: &UiCommand) -> Result<(Vec<Role>, BTreeMap<Role, Cli>), String> {
    let UiCommand::Choose { roles, cli } = c else {
        return Err("고르기 명령이 아닙니다".into());
    };
    let mut picked = Vec::new();
    for r in roles {
        picked.push(Role::parse(r)?);
    }
    let roles: Vec<Role> = Role::ALL.into_iter().filter(|r| picked.contains(r)).collect();
    let mut map = BTreeMap::new();
    for (r, c) in cli {
        let role = Role::parse(r)?;
        let tool = Cli::parse(c).ok_or_else(|| format!("알 수 없는 실행 도구: {c}"))?;
        map.insert(role, tool);
    }
    Ok((roles, map))
}

/// 프로그램 → 화면: `window.ieum&&ieum.recv({kind, data})` (</ 를 <\/ 로 바꿔 스크립트 밖으로 못 나가게)
pub fn to_script(kind: &str, payload: &impl Serialize) -> String {
    let msg = serde_json::json!({ "kind": kind, "data": payload });
    let json = serde_json::to_string(&msg).unwrap_or_else(|_| "null".into()).replace("</", "<\\/");
    format!("window.ieum&&ieum.recv({json})")
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_known_commands() {
        let c = parse_command(r#"{"cmd":"choose","roles":["muse","gemini"],"cli":{"muse":"gemini"}}"#).unwrap();
        assert_eq!(c, UiCommand::Choose { roles: vec!["muse".into(), "gemini".into()], cli: BTreeMap::from([("muse".into(), "gemini".into())]) });
        assert_eq!(parse_command(r#"{"cmd":"check_now"}"#).unwrap(), UiCommand::CheckNow);
        assert_eq!(parse_command(r#"{"cmd":"update"}"#).unwrap(), UiCommand::Update);
        assert_eq!(parse_command(r#"{"cmd":"logs"}"#).unwrap(), UiCommand::Logs { polls: false });
        assert_eq!(parse_command(r#"{"cmd":"logs","polls":true}"#).unwrap(), UiCommand::Logs { polls: true });
        assert_eq!(parse_command(r#"{"cmd":"setup_role","role":"dots"}"#).unwrap(), UiCommand::SetupRole { role: "dots".into() });
        assert_eq!(
            parse_command(r#"{"cmd":"save_role","role":"dots","enabled":true,"interval_seconds":null,"timeout_seconds":900,"fallback":true}"#).unwrap(),
            UiCommand::SaveRole { role: "dots".into(), enabled: true, interval_seconds: None, timeout_seconds: 900, fallback: true }
        );
        let k = parse_command(r#"{"cmd":"gemini_key","key":"SECRETVALUE"}"#).unwrap();
        assert!(!format!("{k:?}").contains("SECRETVALUE"), "키는 디버그 출력에도 나오지 않음");
        let long = "k".repeat(8000);
        assert_eq!(parse_command(&format!(r#"{{"cmd":"site_key","key":"{long}"}}"#)).unwrap(), UiCommand::SiteKey { key: Secret(long) });
        assert_eq!(parse_command(r#"{"cmd":"room","url":"ieum.x.dev/room"}"#).unwrap(), UiCommand::Room { url: "ieum.x.dev/room".into() });
        assert_eq!(parse_command(r#"{"cmd":"forget_all"}"#).unwrap(), UiCommand::ForgetAll);
        assert_eq!(parse_command(r#"{"cmd":"console"}"#).unwrap(), UiCommand::Console);
        assert_eq!(parse_command(r#"{"cmd":"login","cli":"claude"}"#).unwrap(), UiCommand::Login { cli: "claude".into() });
        // 창 안 제목 표시줄: 끌기·최소화·닫기
        for act in ["drag", "minimize", "close"] {
            assert_eq!(parse_command(&format!(r#"{{"cmd":"window","act":"{act}"}}"#)).unwrap(), UiCommand::Window { act: act.into() });
        }
    }

    #[test]
    fn rejects_bad_commands() {
        for raw in [
            r#"{"cmd":"choose","roles":["owner"],"cli":{}}"#.to_string(),
            r#"{"cmd":"choose","roles":["muse"],"cli":{"muse":"bash"}}"#.to_string(),
            r#"{"cmd":"rm"}"#.to_string(),
            r#"{"cmd":"setup_role","role":"--config"}"#.to_string(),
            r#"{"cmd":"install","cli":"powershell"}"#.to_string(),
            r#"{"cmd":"upgrade","cli":"powershell"}"#.to_string(),
            r#"{"cmd":"forget","role":"owner"}"#.to_string(),
            r#"{"cmd":"change_origin","origin":"http://evil.example/x"}"#.to_string(),
            r#"{"cmd":"window","act":"maximize"}"#.to_string(),
            r#"{"cmd":"window"}"#.to_string(),
            format!(r#"{{"cmd":"choose","roles":["{}"],"cli":{{}}}}"#, "a".repeat(MAX_MESSAGE)),
        ] {
            assert!(parse_command(&raw).is_err(), "{raw}");
        }
    }

    #[test]
    fn choices_convert_to_roles() {
        let c = UiCommand::Choose { roles: vec!["gemini".into(), "pickle".into()], cli: BTreeMap::from([("gemini".into(), "codex".into())]) };
        let (roles, cli) = choices(&c).unwrap();
        assert_eq!(roles, vec![Role::Pickle, Role::Gemini]);
        assert_eq!(cli, BTreeMap::from([(Role::Gemini, Cli::Codex)]));
    }

    #[test]
    fn script_is_safe() {
        let s = to_script("status", &json!({"t": "</script><b>"}));
        assert!(!s.contains("</script>"));
        assert!(s.starts_with("window.ieum&&ieum.recv("));
    }
}
