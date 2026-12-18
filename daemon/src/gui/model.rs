//! 창 화면에 보낼 자료. 순수 함수라 시험 가능하고, 키 값은 절대 담지 않는다.

use crate::api::{DISCONNECTED_MSG, ROLE_OFF_PREFIX};
use crate::clis::{cli_of_command, preferred_cli, Cli};
use crate::config::{Config, Role};
use crate::install::{Login, ToolStatus};
use crate::trayinfo::{hhmm, look_and_tip, Look, Snapshot};
use serde::Serialize;
use std::collections::BTreeMap;

/// 상태 줄 최대 글자 수
pub const ROW_TEXT_MAX: usize = 80;

/// 오류 옆에 붙는 고치기 버튼
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "fix", content = "cli", rename_all = "snake_case")]
pub enum Fix {
    /// 키 만료·해제 → 설치 창 ② (확인 코드 다시 받기)
    Reconnect,
    /// 협업실에서 꺼 둠 → 협업실 열기
    OpenRoom,
    /// 실행 도구 없음 → 설치 창 ①에서 설치
    InstallCli(Cli),
    /// 실행 도구 로그인 필요
    Login(Cli),
    None,
}

impl Serialize for Cli {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.name())
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct RoleRow {
    pub role: &'static str,
    pub label: &'static str,
    /// ok | busy | off | error | paused | none
    pub state: &'static str,
    /// 한 줄 (80자 이내)
    pub text: String,
    /// 전체 문구 (툴팁)
    pub full: String,
    /// 최근 확인 "12:05"
    pub last: Option<String>,
    pub fix: Fix,
}

#[derive(Debug, Clone, Serialize)]
pub struct StatusView {
    /// "조회 중 4/5"
    pub title: String,
    /// ok | busy | error | paused (트레이 아이콘 색과 같음)
    pub look: &'static str,
    pub rows: Vec<RoleRow>,
    pub paused: bool,
    pub notice: Option<String>,
}

/// 설치 창 ① 비서 한 줄
#[derive(Debug, Clone, Serialize)]
pub struct SetupRow {
    pub role: &'static str,
    pub label: &'static str,
    pub cli: &'static str,
    pub installed: bool,
    /// ok | need | unknown
    pub login: &'static str,
    pub fix: Fix,
}

fn look_name(l: Look) -> &'static str {
    match l {
        Look::Ok => "ok",
        Look::Busy => "busy",
        Look::Error => "error",
        Look::Paused => "paused",
    }
}

/// 키 모양(irp_/ieum_ + 영숫자 20자 이상)을 ••• 로 가린다
pub fn mask_keys(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while !rest.is_empty() {
        let hit = ["irp_", "ieum_"].iter().filter_map(|p| rest.find(p).map(|i| (i, p.len()))).min();
        let Some((i, plen)) = hit else {
            out.push_str(rest);
            break;
        };
        let tail = &rest[i + plen..];
        let run = tail.chars().take_while(|c| c.is_ascii_alphanumeric()).count();
        out.push_str(&rest[..i]);
        if run >= 20 {
            out.push_str("•••");
            rest = &tail[run..];
        } else {
            out.push_str(&rest[i..i + plen]);
            rest = tail;
        }
    }
    out
}

fn cut(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let mut t: String = s.chars().take(max - 1).collect();
    t.push('…');
    t
}

/// 오류 문구 → 고치기 버튼
pub fn fix_for(error: &str, cli: Option<Cli>) -> Fix {
    if error.starts_with(ROLE_OFF_PREFIX) {
        Fix::OpenRoom
    } else if error.contains(DISCONNECTED_MSG) || error.starts_with("키 없음") || error.contains("HTTP 401") || error.contains("HTTP 403") {
        Fix::Reconnect
    } else if error.contains("찾을 수 없습니다") {
        cli.map(Fix::InstallCli).unwrap_or(Fix::None)
    } else {
        Fix::None
    }
}

/// 상태 창 자료
pub fn status_view(snap: &Snapshot, cfg: Option<&Config>) -> StatusView {
    let (look, _) = look_and_tip(snap);
    let remote_all = snap.state.remote_paused.iter().any(|p| p == "*");
    let rows: Vec<RoleRow> = Role::ALL
        .iter()
        .map(|&role| {
            let st = snap.state.roles.get(role.as_str()).cloned().unwrap_or_default();
            let running = snap.roles.contains(&role);
            let cli = cfg.and_then(|c| c.roles.get(&role)).and_then(|rc| cli_of_command(&rc.command));
            let problem = st.stopped.clone().or_else(|| st.last_error.clone()).map(|e| mask_keys(&e));
            let remote = remote_all || snap.state.remote_paused.iter().any(|p| p == role.as_str());
            let (state, full) = if !running {
                ("none", "이 PC에서 쓰지 않음".to_string())
            } else if problem.as_deref().is_some_and(|p| p.starts_with(ROLE_OFF_PREFIX)) {
                ("off", problem.clone().unwrap_or_default())
            } else if st.stopped.is_some() {
                ("error", problem.clone().unwrap_or_default())
            } else if snap.paused || remote {
                ("paused", "일시 중지".to_string())
            } else if snap.busy.contains(&role) {
                ("busy", "작업 처리 중".to_string())
            } else if let Some(p) = &problem {
                ("error", p.clone())
            } else {
                ("ok", "조회 중".to_string())
            };
            let fix = match state {
                "off" | "error" => fix_for(&full, cli),
                _ => Fix::None,
            };
            RoleRow {
                role: role.as_str(),
                label: role.label(),
                state,
                text: cut(&full, ROW_TEXT_MAX),
                full,
                last: st.last_poll_at.as_deref().and_then(hhmm),
                fix,
            }
        })
        .collect();
    let on = rows.iter().filter(|r| matches!(r.state, "ok" | "busy")).count();
    StatusView {
        title: format!("조회 중 {on}/{}", Role::ALL.len()),
        look: look_name(look),
        rows,
        // 트레이 메뉴와 같은 기준: 협업실 일시 중지도 '다시 시작'으로 풀 수 있게
        paused: snap.paused || !snap.state.remote_paused.is_empty(),
        notice: snap.state.notice.as_deref().map(mask_keys),
    }
}

/// 설치 창 ① 비서 다섯 줄. chosen에 없으면 역할 기본 실행 도구
pub fn setup_rows(status: &ToolStatus, chosen: &BTreeMap<Role, Cli>) -> Vec<SetupRow> {
    Role::ALL
        .iter()
        .map(|&role| {
            let cli = chosen.get(&role).copied().unwrap_or_else(|| preferred_cli(role));
            let st = status.cli(cli);
            let installed = st.is_some_and(|c| c.detected.available());
            let login = match st.map(|c| c.login) {
                Some(Login::Yes) => "ok",
                Some(Login::No) => "need",
                _ => "unknown",
            };
            let fix = if !installed {
                Fix::InstallCli(cli)
            } else if login == "need" {
                Fix::Login(cli)
            } else {
                Fix::None
            };
            SetupRow { role: role.as_str(), label: role.label(), cli: cli.name(), installed, login, fix }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clis::Cli;
    use crate::config::Role;
    use crate::state::RoleState;
    use crate::trayinfo::Snapshot;

    fn snap_with(role: Role, st: RoleState) -> Snapshot {
        let mut s = Snapshot { roles: vec![role], ..Default::default() };
        s.state.roles.insert(role.as_str().to_string(), st);
        s
    }

    #[test]
    fn fix_for_maps_errors() {
        assert_eq!(fix_for("HTTP 401 · 연결이 해제되었습니다 · 마법사로 다시 연결하세요", None), Fix::Reconnect);
        assert_eq!(fix_for("키 없음 · 'ieum-connect key set dots'로 REST 조회 키를 등록하세요", None), Fix::Reconnect);
        assert_eq!(fix_for("꺼짐 · 협업실 협업 운영에서 이 비서를 켜면 다시 조회합니다", None), Fix::OpenRoom);
        assert_eq!(fix_for("PATH에서 'codex'을 찾을 수 없습니다.", Some(Cli::Codex)), Fix::InstallCli(Cli::Codex));
        assert_eq!(fix_for("HTTP 503 서버 오류", None), Fix::None);
    }

    #[test]
    fn remote_pause_shows_resume_button() {
        let mut s = snap_with(Role::Dots, RoleState::default());
        s.state.remote_paused = vec!["*".into()];
        let v = status_view(&s, None);
        assert!(v.paused, "협업실 일시 중지도 일시 중지로 보여 '다시 시작' 버튼");
        assert_eq!(v.rows[3].state, "paused");
    }

    #[test]
    fn status_rows_five_roles_in_order() {
        let v = status_view(&snap_with(Role::Dots, RoleState::default()), None);
        let order: Vec<&str> = v.rows.iter().map(|r| r.role).collect();
        assert_eq!(order, ["pickle", "duet", "muse", "dots", "gemini"]);
        assert_eq!(v.rows[0].state, "none");
        assert_eq!(v.rows[3].state, "ok");
        assert_eq!(v.title, "조회 중 1/5");
    }

    #[test]
    fn status_row_states() {
        let off = RoleState { last_error: Some("꺼짐 · 협업실 협업 운영에서 이 비서를 켜면 다시 조회합니다".into()), ..Default::default() };
        let v = status_view(&snap_with(Role::Gemini, off), None);
        assert_eq!(v.rows[4].state, "off");
        assert_eq!(v.rows[4].fix, Fix::OpenRoom);
        let stopped = RoleState { stopped: Some("HTTP 401 · 연결이 해제되었습니다".into()), ..Default::default() };
        let v = status_view(&snap_with(Role::Duet, stopped), None);
        assert_eq!(v.rows[1].state, "error");
        assert_eq!(v.rows[1].fix, Fix::Reconnect);
        let mut busy = snap_with(Role::Muse, RoleState { last_poll_at: Some("2026-12-18 12:05:01 KST".into()), ..Default::default() });
        busy.busy = vec![Role::Muse];
        let v = status_view(&busy, None);
        assert_eq!(v.rows[2].state, "busy");
        assert_eq!(v.rows[2].last.as_deref(), Some("12:05"));
        assert_eq!(v.look, "busy");
    }

    #[test]
    fn long_error_is_cut_but_kept() {
        let long = "가".repeat(300);
        let v = status_view(&snap_with(Role::Dots, RoleState { last_error: Some(long.clone()), ..Default::default() }), None);
        assert!(v.rows[3].text.chars().count() <= 80);
        assert!(v.rows[3].full.contains(&long));
    }

    #[test]
    fn keys_never_leave() {
        let leak = format!("오류 irp_{} 그리고 ieum_{}", "a".repeat(40), "b".repeat(80));
        let mut s = snap_with(Role::Dots, RoleState { last_error: Some(leak), ..Default::default() });
        s.state.notice = Some(format!("알림 irp_{}", "c".repeat(40)));
        let json = serde_json::to_string(&status_view(&s, None)).unwrap();
        assert!(!json.contains("irp_a") && !json.contains("ieum_b") && !json.contains("irp_c"), "{json}");
        assert!(json.contains("•••"));
    }

    #[test]
    fn setup_rows_show_install_and_login() {
        use crate::clis::Detected;
        use crate::install::{CliState, Login, ToolStatus};
        let det = |p: bool| Detected { path: p.then(|| "x".into()), ps1_only: false, version: None, help: None };
        let st = ToolStatus {
            clis: vec![
                CliState { cli: Cli::Claude, detected: det(true), login: Login::No },
                CliState { cli: Cli::Codex, detected: det(false), login: Login::Unknown },
                CliState { cli: Cli::Gemini, detected: det(true), login: Login::Yes },
            ],
            ..Default::default()
        };
        let chosen = std::collections::BTreeMap::from([(Role::Muse, Cli::Claude)]);
        let rows = setup_rows(&st, &chosen);
        assert_eq!(rows.len(), 5);
        let r = |k: &str| rows.iter().find(|x| x.role == k).unwrap();
        assert_eq!((r("duet").cli, r("duet").installed, r("duet").login), ("claude", true, "need"));
        assert_eq!(r("duet").fix, Fix::Login(Cli::Claude));
        assert_eq!(r("muse").cli, "claude");
        assert_eq!((r("dots").cli, r("dots").installed), ("codex", false));
        assert_eq!(r("dots").fix, Fix::InstallCli(Cli::Codex));
        assert_eq!((r("gemini").login, r("gemini").fix.clone()), ("ok", Fix::None));
    }
}
