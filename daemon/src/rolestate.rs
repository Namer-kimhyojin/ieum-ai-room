//! 비서 상태 하나로 통일: PC 창에 보이는 값과 협업실에 보고하는 값이 같은 함수에서 나온다.
//! 낱말은 협업실(worker/devices.js deviceStates · ui/automation.js pcWord)과 같다.

use crate::api::ROLE_OFF_PREFIX;
use crate::config::Role;
use crate::gui::model::{cut, mask_keys, ROW_TEXT_MAX};
use crate::state::{RoleState, State};

/// 협업실이 정한 실행 방식이 PC가 아닐 때의 말. PC가 맡거나 정하지 않았으면 None
pub fn other_runner(st: &RoleState) -> Option<&'static str> {
    match st.runner.as_deref() {
        Some("app") => Some("앱 예약으로"),
        Some("server") => Some("서버 자동 실행으로"),
        _ => None,
    }
}

/// 협업실이 이 역할(또는 전체)을 일시 중지했는가
pub fn remote_paused(state: &State, role: Role) -> bool {
    state.remote_paused.iter().any(|p| p == "*" || p == role.as_str())
}

/// (상태, 전체 문구). 상태: ok 조회 중 · busy 작업 중 · hold 대기 · error 오류 · off 꺼짐 · paused 일시 중지 · rest 쉼
pub fn role_state(st: &RoleState, paused: bool, busy: bool) -> (&'static str, String) {
    let problem = st.stopped.as_ref().or(st.last_error.as_ref()).map(|e| mask_keys(e));
    match problem {
        Some(p) if p.starts_with(ROLE_OFF_PREFIX) => ("off", p),
        Some(p) if st.stopped.is_some() => ("error", p),
        _ if paused => ("paused", "일시 중지".into()),
        _ if busy => ("busy", "작업 처리 중".into()),
        _ if st.room_paused => ("rest", "협업실이 일시정지 중이라 쉽니다".into()),
        _ if other_runner(st).is_some() => {
            ("rest", format!("협업실에서 {} 정해 이 PC는 쉽니다", other_runner(st).unwrap_or_default()))
        }
        problem => {
            if let Some(h) = &st.hold {
                ("hold", mask_keys(h))
            } else if let Some(p) = problem {
                ("error", p)
            } else {
                ("ok", "조회 중".into())
            }
        }
    }
}

/// 협업실에 보고할 값 {"state","text"} (80자 이내, 키 모양은 가림)
pub fn report(st: &RoleState, paused: bool, busy: bool) -> serde_json::Value {
    let (state, text) = role_state(st, paused, busy);
    serde_json::json!({ "state": state, "text": cut(&text, ROW_TEXT_MAX) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_rule_for_window_and_room() {
        let keyless = RoleState { stopped: Some("키 없음 · '다시 연결'로 협업실 승인을 받으세요".into()), ..Default::default() };
        assert_eq!(role_state(&keyless, true, false).0, "error", "키가 없으면 일시 중지보다 먼저 알린다");
        assert_eq!(role_state(&RoleState::default(), false, false), ("ok", "조회 중".to_string()));
        assert_eq!(role_state(&RoleState::default(), true, false).0, "paused");
        assert_eq!(role_state(&RoleState::default(), false, true).0, "busy");
        let rest = RoleState { runner: Some("server".into()), last_error: Some("HTTP 503".into()), ..Default::default() };
        assert_eq!(role_state(&rest, false, false).0, "rest");
        let room = RoleState { room_paused: true, ..Default::default() };
        assert_eq!(role_state(&room, false, false), ("rest", "협업실이 일시정지 중이라 쉽니다".to_string()));
        assert!(role_state(&rest, false, false).1.contains("서버 자동 실행"));
        let pc = RoleState { runner: Some("pc".into()), hold: Some("사용 한도".into()), last_error: Some("사용 한도".into()), ..Default::default() };
        assert_eq!(role_state(&pc, false, false).0, "hold");
    }

    #[test]
    fn report_is_short_and_has_no_keys() {
        let st = RoleState { last_error: Some(format!("irp_{} {}", "a".repeat(40), "가".repeat(200))), ..Default::default() };
        let v = report(&st, false, false);
        let text = v["text"].as_str().unwrap();
        assert!(text.chars().count() <= 80 && text.contains("•••") && !text.contains("aaaa"));
    }
}
