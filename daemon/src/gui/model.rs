//! 창 화면에 보낼 자료. 순수 함수라 시험 가능하고, 키 값은 절대 담지 않는다.

use crate::api::{DISCONNECTED_MSG, ROLE_OFF_PREFIX};
use crate::clis::{cli_of_command, first_cli, Cli};
use crate::config::{Config, Role};
use crate::install::{Login, ToolStatus};
use crate::rolestate::{remote_paused, role_state};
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
    /// ok | busy | hold | off | error | paused | rest | none
    pub state: &'static str,
    /// 한 줄 (80자 이내)
    pub text: String,
    /// 전체 문구 (툴팁)
    pub full: String,
    /// 최근 확인 "12:05"
    pub last: Option<String>,
    /// 실행 도구 이름 "Claude" (설정에서 읽힐 때만)
    pub cli: Option<String>,
    /// 최근 처리 "업무 #6 · 성공 · 12:07"
    pub run: Option<String>,
    /// 최근 처리가 실패했는가
    pub run_failed: bool,
    pub fix: Fix,
    /// 조회 간격(초)
    pub every: Option<u64>,
}

/// 활동 기록 한 줄 (최신이 먼저)
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct LogLine {
    /// "12-20 11:41"
    pub at: String,
    /// "gemini" · "tray" 등
    pub scope: String,
    pub label: String,
    pub text: String,
    /// ok | run | warn | bad | info
    pub tone: &'static str,
}

#[derive(Debug, Clone, Serialize)]
pub struct StatusView {
    /// "비서 5명 중 4명 정상"
    pub title: String,
    /// ok | busy | error | paused (트레이 아이콘 색과 같음)
    pub look: &'static str,
    pub rows: Vec<RoleRow>,
    pub paused: bool,
    pub notice: Option<String>,
    /// 가장 최근 조회 "11:47" (오늘이 아니면 "12-18 16:09")
    pub latest: Option<String>,
    /// 이 프로그램 버전 "0.4.0"
    pub version: &'static str,
    /// 협업실에 올라온 새 버전 (있을 때만)
    pub update: Option<String>,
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
    /// 고른 실행 도구가 그 비서 자신의 AI인가 (아니면 역할만 맡아 대신 답함)
    pub native: bool,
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

pub fn cut(s: &str, max: usize) -> String {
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
    } else if error.contains(crate::gate::BLOCKED_PREFIX) || error.contains(DISCONNECTED_MSG) || error.contains("연결을 해제했습니다") || error.starts_with("키 없음") || error.contains("HTTP 401") || error.contains("HTTP 403") {
        Fix::Reconnect
    } else if error.contains("찾을 수 없습니다") {
        cli.map(Fix::InstallCli).unwrap_or(Fix::None)
    } else if error.contains("로그인") {
        cli.map(Fix::Login).unwrap_or(Fix::None)
    } else {
        Fix::None
    }
}

/// 상태 창 자료
pub fn status_view(snap: &Snapshot, cfg: Option<&Config>) -> StatusView {
    let (look, _) = look_and_tip(snap);
    let today = crate::timefmt::now_kst();
    let rows: Vec<RoleRow> = Role::ALL
        .iter()
        .map(|&role| {
            let st = snap.state.roles.get(role.as_str()).cloned().unwrap_or_default();
            let running = snap.roles.contains(&role);
            let cli = cfg.and_then(|c| c.roles.get(&role)).and_then(|rc| cli_of_command(&rc.command));
            let (state, full) = if !running {
                ("none", "이 PC에서 쓰지 않음".to_string())
            } else {
                // 협업실에 보고하는 값과 같은 규칙
                role_state(&st, snap.paused || remote_paused(&snap.state, role), snap.busy.contains(&role))
            };
            let fix = match state {
                "off" | "error" | "hold" => fix_for(&full, cli),
                "rest" => Fix::OpenRoom,
                _ => Fix::None,
            };
            let run = st.last_run_target.as_deref().map(|t| {
                let target = target_word(t);
                let result = st.last_run_result.as_deref().unwrap_or("기록 없음");
                let at = st.last_run_at.as_deref().and_then(|t| when(t, &today)).map(|h| format!(" · {h}")).unwrap_or_default();
                cut(&mask_keys(&format!("{target} · {result}{at}")), ROW_TEXT_MAX)
            });
            let run_failed = st.last_run_result.as_deref().is_some_and(|r| r.contains("실패"));
            RoleRow {
                role: role.as_str(),
                label: role.label(),
                state,
                text: cut(&full, ROW_TEXT_MAX),
                full,
                last: st.last_poll_at.as_deref().and_then(|t| when(t, &today)),
                // 실제로 실행한 도구(대신 실행 포함)가 있으면 그것, 없으면 설정한 도구
                cli: st.engine.clone().filter(|_| running).or_else(|| {
                    cli.filter(|_| running).map(|c| {
                        if crate::clis::is_native(role, c) {
                            c.product().to_string()
                        } else {
                            format!("{} · 대신 실행", c.product())
                        }
                    })
                }),
                run,
                run_failed,
                fix,
                every: running.then(|| every_seconds(role, &st, cfg)),
            }
        })
        .collect();
    let on = rows.iter().filter(|r| matches!(r.state, "ok" | "busy")).count();
    StatusView {
        // 이 PC에서 쓰는 비서 중 몇 명이 정상인지 (예: 듀엣·제미나이를 쓰고 하나가 오류면 '비서 2명 중 1명 정상')
        title: if rows.iter().all(|r| r.state == "none") {
            "이 PC에 연결한 비서 없음".to_string()
        } else { match rows.iter().filter(|r| !matches!(r.state, "none" | "rest")).count() {
            0 => "이 PC가 맡은 비서 없음".to_string(),
            used if rows.iter().filter(|r| r.state == "paused").count() == used => "일시 중지 중".to_string(),
            used if on == used => format!("비서 {used}명 정상"),
            used => format!("비서 {used}명 중 {on}명 정상"),
        } },
        look: look_name(look),
        rows,
        // 트레이 메뉴와 같은 기준: 협업실 일시 중지도 '다시 시작'으로 풀 수 있게
        paused: snap.paused || !snap.state.remote_paused.is_empty(),
        notice: snap.state.notice_line().as_deref().map(mask_keys),
        latest: snap
            .roles
            .iter()
            .filter_map(|r| snap.state.roles.get(r.as_str()))
            .filter_map(|s| s.last_poll_at.clone())
            .max()
            .and_then(|t| when(&t, &today)),
        version: crate::update::CURRENT,
        update: snap.update.clone().filter(|v| crate::update::newer(v, crate::update::CURRENT)),
    }
}

/// 실제로 쓰는 조회 간격: 협업실에서 정한 값 → 이 PC 설정 → 기본(닷츠 1시간, 그 밖 5분)
pub fn every_seconds(role: Role, st: &crate::state::RoleState, cfg: Option<&Config>) -> u64 {
    st.room_interval
        .or_else(|| cfg.and_then(|c| c.roles.get(&role)).and_then(|rc| rc.interval_seconds))
        .unwrap_or(if role == Role::Dots { 3600 } else { 300 })
}

/// 오늘이면 "11:47", 다른 날이면 "12-18 16:09" (today는 now_kst() 형식)
pub fn when(t: &str, today: &str) -> Option<String> {
    let h = hhmm(t)?;
    if t.get(..10).is_some() && t.get(..10) == today.get(..10) {
        Some(h)
    } else {
        Some(format!("{} {h}", t.get(5..10)?))
    }
}

/// "job #6" → "업무 #6", "debate #2" → "토론 #2"
fn target_word(t: &str) -> String {
    if let Some(n) = t.strip_prefix("job ") {
        format!("업무 {n}")
    } else if let Some(n) = t.strip_prefix("debate ") {
        format!("토론 {n}")
    } else if let Some(n) = t.strip_prefix("project ") {
        format!("문서 파일 만들기 {n}")
    } else {
        t.to_string()
    }
}

fn scope_label(scope: &str) -> String {
    match Role::parse(scope) {
        Ok(r) => r.label().to_string(),
        Err(_) => match scope {
            "tray" => "트레이".into(),
            "remote" => "협업실".into(),
            "setup" => "연결".into(),
            other => other.to_string(),
        },
    }
}

fn tone_of(text: &str) -> &'static str {
    if text.contains("실패") || text.contains("오류") || text.contains("HTTP 4") || text.contains("HTTP 5") {
        "bad"
    } else if text.starts_with("실행:") {
        "run"
    } else if text.starts_with("결과:") {
        "ok"
    } else if text.starts_with("건너뜀") || text.contains("중지") || text.contains("꺼짐") {
        "warn"
    } else {
        "info"
    }
}

/// 로그 파일 끝부분 → 활동 기록 (최신이 먼저, 최대 max줄). 반복되는 '조회:'는 skip_polls면 뺀다.
pub fn activity(log: &str, max: usize, skip_polls: bool) -> Vec<LogLine> {
    let mut out = Vec::new();
    for line in log.lines().rev() {
        if out.len() >= max {
            break;
        }
        // "[2026-12-20 11:41:31 KST] [gemini] 실행: …"
        let Some(rest) = line.strip_prefix('[') else { continue };
        let Some((ts, rest)) = rest.split_once("] [") else { continue };
        let Some((scope, text)) = rest.split_once("] ") else { continue };
        if skip_polls && text.starts_with("조회:") {
            continue;
        }
        let at = ts.get(5..16).unwrap_or(ts).to_string();
        let text = text.replace("Some(", "(");
        out.push(LogLine {
            at,
            scope: scope.to_string(),
            label: scope_label(scope),
            tone: tone_of(&text),
            text: cut(&mask_keys(&text), 160),
        });
    }
    out
}

/// 설치 창 ① 비서 여섯 줄. chosen에 없으면 역할 기본 실행 도구
pub fn setup_rows(status: &ToolStatus, chosen: &BTreeMap<Role, Cli>) -> Vec<SetupRow> {
    Role::ALL
        .iter()
        .map(|&role| {
            let cli = chosen.get(&role).copied().unwrap_or_else(|| first_cli(role, |c| status.cli(c).is_some_and(|s| s.detected.available())));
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
            SetupRow { role: role.as_str(), label: role.label(), cli: cli.name(), installed, login, native: crate::clis::is_native(role, cli), fix }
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
        assert_eq!(fix_for("HTTP 401 · 연결이 해제되었습니다 · '다시 연결'을 누르세요", None), Fix::Reconnect);
        assert_eq!(fix_for(&format!("{} · 연속 실패 2회", crate::gate::BLOCKED_MSG), None), Fix::Reconnect);
        assert_eq!(fix_for("키 없음 · '다시 연결'로 협업실 승인을 받으세요", None), Fix::Reconnect);
        assert_eq!(fix_for("꺼짐 · 협업실 협업 운영에서 이 비서를 켜면 다시 조회합니다", None), Fix::OpenRoom);
        assert_eq!(fix_for("PATH에서 'codex'을 찾을 수 없습니다.", Some(Cli::Codex)), Fix::InstallCli(Cli::Codex));
        assert_eq!(fix_for("HTTP 503 서버 오류", None), Fix::None);
        assert_eq!(fix_for("Gemini CLI의 구글 개인 로그인 지원 종료 · '로그인'에서 무료 API 키를 등록하세요", Some(Cli::Gemini)), Fix::Login(Cli::Gemini));
        assert_eq!(fix_for("사용 한도 · 12-22 14:29까지 실행 보류 (조회는 계속)", Some(Cli::Codex)), Fix::None);
    }

    #[test]
    fn remote_pause_shows_resume_button() {
        let mut s = snap_with(Role::Dots, RoleState::default());
        s.state.remote_paused = vec!["*".into()];
        let v = status_view(&s, None);
        assert!(v.paused, "협업실 일시 중지도 일시 중지로 보여 '다시 시작' 버튼");
        assert_eq!(v.rows[3].state, "paused");
        assert_eq!(v.title, "일시 중지 중");
    }

    #[test]
    fn status_rows_six_roles_in_order() {
        let v = status_view(&snap_with(Role::Dots, RoleState::default()), None);
        let order: Vec<&str> = v.rows.iter().map(|r| r.role).collect();
        assert_eq!(order, ["pickle", "duet", "muse", "dots", "gemini", "grok"]);
        assert_eq!(v.rows[0].state, "none");
        assert_eq!(v.rows[3].state, "ok");
        assert_eq!(v.title, "비서 1명 정상");
        // 문제가 있는 비서가 있으면 몇 명이 정상인지
        let bad = RoleState { stopped: Some("HTTP 401 · 키 확인 필요".into()), ..Default::default() };
        let mut two = snap_with(Role::Dots, RoleState::default());
        two.roles.push(Role::Duet);
        two.state.roles.insert("duet".into(), bad);
        assert_eq!(status_view(&two, None).title, "비서 2명 중 1명 정상");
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
        assert_eq!(v.rows[2].last.as_deref(), Some("12-18 12:05"));
        assert_eq!(v.look, "busy");
    }

    #[test]
    fn last_run_and_dates() {
        let st = RoleState {
            last_poll_at: Some("2020-01-02 09:05:00 KST".into()),
            last_run_at: Some("2020-01-02 09:04:00 KST".into()),
            last_run_target: Some("job #6".into()),
            last_run_result: Some("실패(코드 1)".into()),
            ..Default::default()
        };
        let v = status_view(&snap_with(Role::Duet, st), None);
        // 오늘이 아니면 날짜를 붙인다
        assert_eq!(v.rows[1].last.as_deref(), Some("01-02 09:05"));
        assert_eq!(v.rows[1].run.as_deref(), Some("업무 #6 · 실패(코드 1) · 01-02 09:04"));
        assert!(v.rows[1].run_failed);
        assert_eq!(v.latest.as_deref(), Some("01-02 09:05"));
        assert_eq!(v.version, crate::update::CURRENT);
        assert_eq!(when("2026-12-20 11:47:00 KST", "2026-12-20 12:00:00 KST").as_deref(), Some("11:47"));
    }

    #[test]
    fn update_shown_only_when_newer() {
        let mut s = snap_with(Role::Dots, RoleState::default());
        s.update = Some("0.0.1".into());
        assert_eq!(status_view(&s, None).update, None);
        s.update = Some("99.0.0".into());
        assert_eq!(status_view(&s, None).update.as_deref(), Some("99.0.0"));
    }

    #[test]
    fn activity_reads_newest_first() {
        let log = format!(
            "[2026-12-20 11:41:31 KST] [gemini] 조회: needs_attention=true · 업무 0\n\
             [2026-12-20 11:41:31 KST] [gemini] 실행: 지침 갱신만 · gemini.cmd\n\
             [2026-12-20 11:41:37 KST] [gemini] 결과: 지침 갱신만 · 실패(코드 Some(1)) · 5초\n\
             깨진 줄\n\
             [2026-12-20 11:42:00 KST] [tray] 오류 irp_{}\n",
            "a".repeat(30)
        );
        let a = activity(&log, 10, true);
        assert_eq!(a.len(), 3, "조회 줄·깨진 줄은 빠짐");
        assert_eq!((a[0].label.as_str(), a[0].tone), ("트레이", "bad"));
        assert!(a[0].text.contains("•••") && !a[0].text.contains("irp_a"));
        assert_eq!((a[1].at.as_str(), a[1].tone, a[1].text.as_str()), ("12-20 11:41", "bad", "결과: 지침 갱신만 · 실패(코드 (1)) · 5초"));
        assert_eq!((a[2].label.as_str(), a[2].tone), ("제미나이", "run"));
        assert_eq!(activity(&log, 10, false).len(), 4);
        assert_eq!(activity(&log, 2, false).len(), 2);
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
                CliState { cli: Cli::Antigravity, detected: det(true), login: Login::Yes },
                CliState { cli: Cli::Gemini, detected: det(true), login: Login::Yes },
            ],
            ..Default::default()
        };
        let chosen = std::collections::BTreeMap::from([(Role::Muse, Cli::Claude)]);
        let rows = setup_rows(&st, &chosen);
        assert_eq!(rows.len(), 6);
        let r = |k: &str| rows.iter().find(|x| x.role == k).unwrap();
        assert_eq!((r("duet").cli, r("duet").installed, r("duet").login), ("claude", true, "need"));
        assert_eq!(r("duet").fix, Fix::Login(Cli::Claude));
        assert_eq!(r("muse").cli, "claude");
        // 본래 AI: 듀엣=Claude, 닷츠=Codex, 제미나이=Antigravity · 뮤즈·피클·그록은 늘 대신 실행
        assert!(r("duet").native && r("dots").native && r("gemini").native);
        assert!(!r("muse").native && !r("pickle").native && !r("grok").native);
        assert_eq!((r("dots").cli, r("dots").installed), ("codex", false));
        assert_eq!(r("dots").fix, Fix::InstallCli(Cli::Codex));
        assert_eq!((r("gemini").cli, r("gemini").login, r("gemini").fix.clone()), ("agy", "ok", Fix::None));
    }
}
