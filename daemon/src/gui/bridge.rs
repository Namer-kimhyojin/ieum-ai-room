//! 화면 ↔ 프로그램 메시지. 화면이 보내는 명령은 검사한 뒤에만 쓰고,
//! 프로그램이 보내는 자료는 스크립트 안전 문자열로 바꾼다.
use crate::clis::Cli;
use crate::config::Role;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// 화면이 보낼 수 있는 메시지 최대 길이
pub const MAX_MESSAGE: usize = 2048;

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
    OpenLogs,
    /// 새 버전으로 업데이트 (협업실의 /connect.ps1?update=1)
    Update,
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
        UiCommand::Login { cli } | UiCommand::Install { cli } => {
            Cli::parse(cli).ok_or_else(|| format!("알 수 없는 실행 도구: {cli}"))?;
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
        assert_eq!(parse_command(r#"{"cmd":"login","cli":"claude"}"#).unwrap(), UiCommand::Login { cli: "claude".into() });
    }

    #[test]
    fn rejects_bad_commands() {
        for raw in [
            r#"{"cmd":"choose","roles":["owner"],"cli":{}}"#.to_string(),
            r#"{"cmd":"choose","roles":["muse"],"cli":{"muse":"bash"}}"#.to_string(),
            r#"{"cmd":"rm"}"#.to_string(),
            r#"{"cmd":"install","cli":"powershell"}"#.to_string(),
            format!(r#"{{"cmd":"choose","roles":["{}"],"cli":{{}}}}"#, "a".repeat(3000)),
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
