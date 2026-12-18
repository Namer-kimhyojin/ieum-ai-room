//! 같은 알림을 10분 안에 다시 띄우지 않는다.
use crate::config::Role;
use crate::state::{RoleState, State};
use std::collections::HashMap;
use std::time::{Duration, Instant};

/// 같은 알림을 다시 띄우지 않는 시간
pub const QUIET: Duration = Duration::from_secs(600);

#[derive(Debug, Default)]
pub struct Notifier {
    last: HashMap<String, Instant>,
}

impl Notifier {
    /// key(예: "dots:error")를 지금 띄워도 되는가. 띄운다고 답하면 그 시각을 기억한다.
    pub fn should_show(&mut self, key: &str, now: Instant) -> bool {
        if let Some(t) = self.last.get(key) {
            if now.saturating_duration_since(*t) < QUIET {
                return false;
            }
        }
        self.last.insert(key.to_string(), now);
        true
    }
}

/// 트레이 풍선 알림 한 건
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Balloon {
    /// 같은 알림 묶음 (Notifier 키)
    pub key: String,
    pub title: String,
    pub body: String,
    pub warn: bool,
}

fn role_problem(st: &RoleState) -> Option<&str> {
    st.stopped
        .as_deref()
        .or(st.last_error.as_deref())
        .filter(|e| !e.starts_with(crate::api::ROLE_OFF_PREFIX))
}

/// 이전 상태와 지금 상태를 비교해 새로 생긴 오류·끝난 작업을 알림으로 만든다
pub fn balloons(before: &State, now: &State) -> Vec<Balloon> {
    let empty = RoleState::default();
    let mut out = Vec::new();
    for role in Role::ALL {
        let b = before.roles.get(role.as_str()).unwrap_or(&empty);
        let n = now.roles.get(role.as_str()).unwrap_or(&empty);
        if let Some(e) = role_problem(n).filter(|e| role_problem(b) != Some(*e)) {
            out.push(Balloon {
                key: format!("error:{}", role.as_str()),
                title: format!("이음 · {} 오류", role.label()),
                body: super::model::mask_keys(&e.chars().take(120).collect::<String>()),
                warn: true,
            });
        }
        if n.last_run_at.is_some() && n.last_run_at != b.last_run_at {
            let target = n.last_run_target.as_deref().unwrap_or("업무");
            let result = n.last_run_result.as_deref().unwrap_or("끝남");
            out.push(Balloon {
                key: format!("run:{}", role.as_str()),
                title: format!("이음 · {} 처리 완료", role.label()),
                body: format!("{target} · {result}").chars().take(120).collect(),
                warn: false,
            });
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_key_waits_ten_minutes() {
        let mut n = Notifier::default();
        let t0 = Instant::now();
        assert!(n.should_show("dots:error", t0));
        assert!(!n.should_show("dots:error", t0 + Duration::from_secs(599)));
        assert!(n.should_show("dots:error", t0 + Duration::from_secs(601)));
        assert!(n.should_show("duet:done", t0 + Duration::from_secs(1)));
    }
}

#[cfg(test)]
mod balloon_tests {
    use super::*;
    use crate::state::{RoleState, State};

    fn with(role: &str, st: RoleState) -> State {
        let mut s = State::default();
        s.roles.insert(role.into(), st);
        s
    }

    #[test]
    fn new_error_and_finished_run_make_balloons() {
        let before = with("dots", RoleState::default());
        let err = with("dots", RoleState { last_error: Some("HTTP 401 · 연결이 해제되었습니다".into()), ..Default::default() });
        let b = balloons(&before, &err);
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].title, "이음 · 닷츠 오류");
        assert!(b[0].warn && b[0].key == "error:dots");
        assert!(balloons(&err, &err).is_empty(), "같은 오류는 다시 알리지 않음");

        let off = with("dots", RoleState { last_error: Some("꺼짐 · 협업실 협업 운영에서 이 비서를 켜면 다시 조회합니다".into()), ..Default::default() });
        assert!(balloons(&before, &off).is_empty(), "꺼 둔 비서는 오류 알림 없음");

        let run = with("duet", RoleState { last_run_at: Some("2026-12-18 12:00".into()), last_run_target: Some("업무 #12".into()), last_run_result: Some("성공".into()), ..Default::default() });
        let b = balloons(&State::default(), &run);
        assert_eq!(b.len(), 1);
        assert_eq!(b[0].title, "이음 · 듀엣 처리 완료");
        assert_eq!(b[0].body, "업무 #12 · 성공");
        assert!(!b[0].warn);
    }
}
