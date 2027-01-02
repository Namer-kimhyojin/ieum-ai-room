//! 역할별 마지막 조회·실행 기록(state.json). 비밀값은 저장하지 않는다.

use crate::config::Role;
use crate::timefmt::now_kst;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const STATE_FILE: &str = "state.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct RoleState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_poll_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_poll_result: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_target: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_run_result: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stopped: Option<String>,
    /// 실행 보류 사유 (사용 한도·로그인 필요·연속 실패). 조회는 계속한다
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hold: Option<String>,
    /// 마지막으로 실행한 도구 (예: "Claude Code · 대신 실행")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub engine: Option<String>,
    /// 협업실이 정한 실행 방식 (app | server | pc). 정하지 않았으면 None
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub runner: Option<String>,
    /// 협업실에 저장된 PC 조회 간격(초). 정하지 않았으면 None
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub room_interval: Option<u64>,
    /// 협업실이 일시정지 중이라 쉬는가
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub room_paused: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct State {
    #[serde(default)]
    pub roles: BTreeMap<String, RoleState>,
    /// 협업실(원격 관리)이 일시 중지한 역할. "*"는 전체
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remote_paused: Vec<String>,
    /// 처리했지만 협업실에 아직 알리지 못한 명령 id (다시 시작·재연결 뒤 첫 보고에 보냄)
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remote_acks: Vec<String>,
    /// 이미 처리한 명령 id (최근 200개). 서버가 다시 보내도 다시 실행하지 않는다
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub remote_seen: Vec<String>,
    /// 트레이·status에 보일 알림 (예: "협업실에서 연결을 해제했습니다")
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notice: Option<String>,
    /// 알림과 관련된 역할. 이 역할들이 다시 정상 조회되면 알림을 지운다
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notice_roles: Vec<String>,
}

pub struct StateStore {
    path: PathBuf,
    inner: Mutex<State>,
    /// 지금 에이전트를 실행 중인 역할 (파일에 저장하지 않음, 트레이 표시용)
    /// 비서마다 지금 일하는 사람 수
    busy: Mutex<std::collections::BTreeMap<Role, usize>>,
}

impl State {
    /// 화면에 보일 알림. 어느 비서 이야기인지 앞에 붙인다 (예: "닷츠 · 협업실에서 연결을 해제했습니다")
    pub fn notice_line(&self) -> Option<String> {
        let text = self.notice.as_deref()?;
        let names: Vec<&str> =
            Role::ALL.iter().filter(|r| self.notice_roles.iter().any(|x| x == r.as_str())).map(|r| r.label()).collect();
        Some(if names.is_empty() { text.to_string() } else { format!("{} · {text}", names.join("·")) })
    }
}

impl StateStore {
    pub fn load(path: PathBuf) -> Self {
        let st = read_state(&path).unwrap_or_default();
        StateStore {
            path,
            inner: Mutex::new(st),
            busy: Mutex::new(Default::default()),
        }
    }

    /// 에이전트 실행 시작·끝 표시
    pub fn set_busy(&self, role: Role, on: bool) {
        let mut g = match self.busy.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        };
        let n = g.entry(role).or_insert(0);
        *n = if on { *n + 1 } else { n.saturating_sub(1) };
        g.retain(|_, n| *n > 0);
    }

    /// 지금 실행 중인 역할
    pub fn busy_roles(&self) -> Vec<Role> {
        match self.busy.lock() {
            Ok(g) => g.keys().copied().collect(),
            Err(p) => p.into_inner().keys().copied().collect(),
        }
    }

    pub fn snapshot(&self) -> State {
        self.inner.lock().map(|g| g.clone()).unwrap_or_default()
    }

    /// 역할 기록 갱신 후 파일에 저장(임시 파일 → 이름 바꾸기).
    /// 잠금을 쥔 채로 써서 여러 역할 스레드가 같은 임시 파일에 동시에 쓰지 않게 하고,
    /// 마지막으로 저장된 파일이 항상 최신 상태가 되게 한다.
    pub fn update(&self, role: Role, f: impl FnOnce(&mut RoleState)) {
        let mut g = match self.inner.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        };
        f(g.roles.entry(role.as_str().to_string()).or_default());
        let _ = write_state(&self.path, &g);
    }

    /// 역할과 무관한 기록(원격 일시 중지·알림) 갱신. f가 true를 돌려줄 때만 파일에 저장한다.
    pub fn update_global(&self, f: impl FnOnce(&mut State) -> bool) {
        let mut g = match self.inner.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        };
        if f(&mut g) {
            let _ = write_state(&self.path, &g);
        }
    }

    /// 알림을 남긴다 (관련 역할 목록은 합친다)
    pub fn set_notice(&self, text: &str, roles: &[Role]) {
        self.update_global(|st| {
            st.notice = Some(text.to_string());
            for r in roles {
                if !st.notice_roles.iter().any(|x| x == r.as_str()) {
                    st.notice_roles.push(r.as_str().to_string());
                }
            }
            true
        });
    }

    /// 역할이 다시 정상 조회되면 그 역할을 알림에서 빼고, 남은 역할이 없으면 알림을 지운다
    pub fn clear_notice_for(&self, role: Role) {
        self.update_global(|st| {
            let before = st.notice_roles.len();
            st.notice_roles.retain(|r| r != role.as_str());
            if st.notice_roles.len() == before {
                return false;
            }
            if st.notice_roles.is_empty() {
                st.notice = None;
            }
            true
        });
    }

    /// 협업실 일시 중지를 PC에서 푼다 (트레이 '다시 시작'). 바뀌었으면 true
    pub fn clear_remote_pause(&self) -> bool {
        let mut changed = false;
        self.update_global(|st| {
            changed = !st.remote_paused.is_empty();
            st.remote_paused.clear();
            changed
        });
        changed
    }

    pub fn record_poll(&self, role: Role, result: &str) {
        self.update(role, |s| {
            s.last_poll_at = Some(now_kst());
            s.last_poll_result = Some(result.to_string());
        });
    }
}

pub fn read_state(path: &Path) -> Option<State> {
    let text = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_state(path: &Path, st: &State) -> std::io::Result<()> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d)?;
    }
    let tmp = path.with_extension("json.tmp");
    let text = serde_json::to_string_pretty(st).map_err(std::io::Error::other)?;
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn persist_and_reload() {
        let d = std::env::temp_dir().join(format!("ieum-connect-state-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join(STATE_FILE);
        let s = StateStore::load(p.clone());
        s.record_poll(Role::Dots, "needs_attention=false");
        s.update(Role::Dots, |r| r.last_run_result = Some("성공".into()));
        let back = read_state(&p).unwrap();
        let r = &back.roles["dots"];
        assert_eq!(r.last_poll_result.as_deref(), Some("needs_attention=false"));
        assert_eq!(r.last_run_result.as_deref(), Some("성공"));
        assert!(!std::fs::read_to_string(&p).unwrap().contains("irp_"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn notice_clears_when_roles_recover() {
        let d = std::env::temp_dir().join(format!("ieum-connect-state-notice-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join(STATE_FILE);
        // 예전 형식 파일도 읽힘
        std::fs::create_dir_all(&d).unwrap();
        std::fs::write(&p, r#"{"roles":{"dots":{"last_poll_result":"x"}}}"#).unwrap();
        let s = StateStore::load(p.clone());
        assert_eq!(s.snapshot().roles["dots"].last_poll_result.as_deref(), Some("x"));
        s.set_notice("협업실에서 연결을 해제했습니다", &[Role::Dots, Role::Duet]);
        assert_eq!(s.snapshot().notice_line().as_deref(), Some("듀엣·닷츠 · 협업실에서 연결을 해제했습니다"));
        s.clear_notice_for(Role::Muse);
        assert!(read_state(&p).unwrap().notice.is_some());
        s.clear_notice_for(Role::Dots);
        assert!(s.snapshot().notice.is_some());
        assert_eq!(s.snapshot().notice_line().as_deref(), Some("듀엣 · 협업실에서 연결을 해제했습니다"));
        s.clear_notice_for(Role::Duet);
        assert_eq!(s.snapshot().notice_line(), None);
        let back = read_state(&p).unwrap();
        assert_eq!(back.notice, None);
        assert!(back.notice_roles.is_empty());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn remote_pause_can_be_cleared_on_pc() {
        let d = std::env::temp_dir().join(format!("ieum-connect-state-rp-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join(STATE_FILE);
        let s = StateStore::load(p.clone());
        assert!(!s.clear_remote_pause(), "없으면 바뀐 것 없음");
        s.update_global(|st| {
            st.remote_paused = vec!["*".into()];
            st.remote_acks = vec!["c1".into()];
            true
        });
        assert!(s.clear_remote_pause());
        let back = read_state(&p).unwrap();
        assert!(back.remote_paused.is_empty());
        assert_eq!(back.remote_acks, ["c1"], "처리 기록은 그대로");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn concurrent_updates_keep_valid_latest_file() {
        let d = std::env::temp_dir().join(format!("ieum-connect-state-mt-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join(STATE_FILE);
        let s = std::sync::Arc::new(StateStore::load(p.clone()));
        let handles: Vec<_> = Role::ALL
            .iter()
            .map(|&r| {
                let s = s.clone();
                std::thread::spawn(move || {
                    for i in 0..50 {
                        s.record_poll(r, &format!("n={i}"));
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        // 파일은 깨지지 않고 메모리의 마지막 상태와 같아야 함
        let back = read_state(&p).expect("state.json이 올바른 JSON이어야 함");
        assert_eq!(back, s.snapshot());
        for r in Role::ALL {
            assert_eq!(back.roles[r.as_str()].last_poll_result.as_deref(), Some("n=49"));
        }
        let _ = std::fs::remove_dir_all(&d);
    }
}
