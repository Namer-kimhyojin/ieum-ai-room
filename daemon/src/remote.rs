//! 원격 관리: 협업실에 이 PC의 상태를 보고하고, 협업실이 보낸 명령을 처리한다.
//!
//! 계약 (서버 쪽은 별도 구현. 서버가 404/405면 조용히 끔):
//! - POST <origin>/api/v1/device/report, Authorization: Bearer <활성 역할 하나의 REST 조회 키 irp_…>
//! - 본문 {"device","host","version","roles","cli","status","paused","runs","acked"}
//!   status: 역할별 {"state","text"} · PC 창에 보이는 값 그대로 (rolestate.rs)
//!   runs: 아직 보내지 않은 최근 실행 요약 최대 20건 (역할·시각·결과·초, 실패면 이유 낱말. 작업 내용·출력·키 없음)
//! - 응답 {"commands":[{"id","type":"pause|resume|check_now|disconnect","roles":[…]?}]}
//!   "runners": 역할별 {"runner","interval"} (협업실에서 정한 실행 방식·조회 간격)
//!   처리한 명령 id는 다음 보고의 acked에 넣는다.
//!
//! 명령은 이 PC의 동작을 멈추거나(일시 중지·연결 해제) 다시 켜는(다시 시작·지금 확인) 것뿐이며,
//! 서버가 임의 명령을 실행시키는 통로는 없다.

use crate::api::DISCONNECTED_MSG;
use crate::config::Role;
use crate::gate;
use crate::logger::Logger;
use crate::policy::Backoff;
use crate::secrets::{KeyKind, SecretStore};
use crate::state::StateStore;
use crate::timefmt::now_iso_utc;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// 기기 ID 파일 (설정 폴더 안, 비밀 아님)
pub const DEVICE_ID_FILE: &str = "device-id";
/// 보고 최소 간격
pub const REPORT_MIN_GAP: Duration = Duration::from_secs(60);
/// 조회가 없어도(전체 일시 중지 등) 이 간격마다 보고 (다시 시작 명령을 받기 위해)
pub const REPORT_FALLBACK: Duration = Duration::from_secs(300);
/// 서버가 원격 관리를 지원하지 않을 때(404/405) 다시 확인하기까지
pub const UNSUPPORTED_RETRY: Duration = Duration::from_secs(12 * 3600);
/// 한 번에 보내는 실행 요약 최대 건수
pub const MAX_RUNS: usize = 20;
/// 협업실이 연결을 해제했을 때 표시
pub const DISCONNECTED_BY_ROOM: &str = "협업실에서 연결을 해제했습니다";
/// 응답 본문 최대 크기
const MAX_RESPONSE_BYTES: u64 = 64 * 1024;
/// 기억하는 처리 완료 명령 id 최대 개수
const MAX_SEEN: usize = 200;

/// 무작위 128비트 hex (32자). 운영체제가 씨앗을 준 해시 키 + 시각·프로세스 번호를 섞는다.
pub fn new_device_id() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let part = |salt: u64| {
        let mut h = RandomState::new().build_hasher();
        h.write_u128(nanos);
        h.write_u32(std::process::id());
        h.write_u64(salt);
        h.finish()
    };
    format!("{:016x}{:016x}", part(1), part(2))
}

pub fn valid_device_id(s: &str) -> bool {
    s.len() == 32 && s.chars().all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
}

/// 설정 폴더의 기기 ID를 읽고, 없거나 형식이 틀리면 새로 만들어 저장한다.
pub fn device_id(config_dir: &Path) -> String {
    let path = config_dir.join(DEVICE_ID_FILE);
    if let Ok(t) = std::fs::read_to_string(&path) {
        let t = t.trim();
        if valid_device_id(t) {
            return t.to_string();
        }
    }
    let id = new_device_id();
    let _ = std::fs::create_dir_all(config_dir);
    let _ = std::fs::write(&path, format!("{id}\n"));
    id
}

/// 실행 결과 분류
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RunOutcome {
    Ok,
    Error,
    Timeout,
    Skipped,
}

impl RunOutcome {
    pub fn as_str(self) -> &'static str {
        match self {
            RunOutcome::Ok => "ok",
            RunOutcome::Error => "error",
            RunOutcome::Timeout => "timeout",
            RunOutcome::Skipped => "skipped",
        }
    }
}

/// 실행 요약 한 건 (작업 내용·출력·키 없음)
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct RunSummary {
    pub role: String,
    pub at: String,
    pub outcome: String,
    pub seconds: u64,
    /// 실패 이유 낱말 (login·quota·unsupported·start·stopped·unknown). 오류 문장은 보내지 않는다
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<&'static str>,
}

impl RunSummary {
    pub fn now(role: Role, outcome: RunOutcome, seconds: u64) -> Self {
        RunSummary {
            role: role.as_str().to_string(),
            at: now_iso_utc(),
            outcome: outcome.as_str().to_string(),
            seconds,
            reason: None,
        }
    }

    pub fn because(mut self, reason: Option<&'static str>) -> Self {
        self.reason = reason;
        self
    }
}

#[derive(Debug, Default)]
struct Inner {
    paused_all: bool,
    paused: BTreeSet<Role>,
    check: BTreeSet<Role>,
    halted: BTreeMap<Role, String>,
    runs: VecDeque<RunSummary>,
    report_due: bool,
    /// 사용자가 이 PC에서 일시 중지함 → 끝나기 전에 협업실에도 알린다
    pausing: bool,
    /// 역할 → 마지막으로 실행한 CLI (대신 실행 포함). 보고의 cli를 덮어씀
    engines: BTreeMap<String, String>,
    /// 잠자는 연결이 붙어 있는가 (line.rs)
    line: bool,
}

/// 역할 작업자와 보고 스레드가 함께 쓰는 제어판 (메모리)
#[derive(Debug, Default)]
pub struct Control {
    inner: Mutex<Inner>,
}

impl Control {
    fn lock(&self) -> std::sync::MutexGuard<'_, Inner> {
        match self.inner.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        }
    }

    /// 저장된 원격 일시 중지 목록("*" = 전체)에서 시작
    pub fn from_paused_list(list: &[String]) -> Control {
        let c = Control::default();
        {
            let mut g = c.lock();
            for s in list {
                if s == "*" {
                    g.paused_all = true;
                } else if let Ok(r) = Role::parse(s) {
                    g.paused.insert(r);
                }
            }
        }
        c
    }

    /// 저장용 일시 중지 목록
    pub fn paused_list(&self) -> Vec<String> {
        let g = self.lock();
        if g.paused_all {
            return vec!["*".into()];
        }
        g.paused.iter().map(|r| r.as_str().to_string()).collect()
    }

    pub fn is_paused(&self, role: Role) -> bool {
        let g = self.lock();
        g.paused_all || g.paused.contains(&role)
    }

    pub fn all_paused(&self) -> bool {
        self.lock().paused_all
    }

    /// 일시 중지/다시 시작. roles=None이면 전체
    pub fn set_paused(&self, roles: Option<&[Role]>, on: bool) {
        let mut g = self.lock();
        match (roles, on) {
            (None, true) => g.paused_all = true,
            (None, false) => {
                g.paused_all = false;
                g.paused.clear();
            }
            (Some(rs), true) => g.paused.extend(rs.iter().copied()),
            (Some(rs), false) => {
                if g.paused_all {
                    g.paused_all = false;
                    g.paused = Role::ALL.into_iter().collect();
                }
                for r in rs {
                    g.paused.remove(r);
                }
            }
        }
    }

    /// 지금 확인 요청. roles=None이면 전체
    pub fn request_check(&self, roles: Option<&[Role]>) {
        let mut g = self.lock();
        match roles {
            None => g.check.extend(Role::ALL),
            Some(rs) => g.check.extend(rs.iter().copied()),
        }
    }

    /// 잠자는 연결이 붙음/끊김
    pub fn set_line(&self, on: bool) {
        self.lock().line = on;
    }

    pub fn line_on(&self) -> bool {
        self.lock().line
    }

    /// 이 역할에 지금 확인 요청이 있으면 꺼내고 true
    pub fn take_check(&self, role: Role) -> bool {
        self.lock().check.remove(&role)
    }

    /// 역할 중지 (연결 해제·키 거부)
    pub fn halt(&self, role: Role, why: &str) {
        self.lock().halted.insert(role, why.to_string());
    }

    pub fn halted(&self, role: Role) -> Option<String> {
        self.lock().halted.get(&role).cloned()
    }

    /// 이 역할을 실제로 실행한 CLI 기록 (예: 닷츠를 claude가 대신 실행)
    pub fn set_engine(&self, role: Role, cli: &str) {
        self.lock().engines.insert(role.as_str().to_string(), cli.to_string());
    }

    pub fn engines(&self) -> BTreeMap<String, String> {
        self.lock().engines.clone()
    }

    pub fn record_run(&self, s: RunSummary) {
        let mut g = self.lock();
        g.runs.push_back(s);
        while g.runs.len() > MAX_RUNS {
            g.runs.pop_front();
        }
    }

    /// 보낼 실행 요약 꺼내기 (최대 20건)
    pub fn take_runs(&self) -> Vec<RunSummary> {
        self.lock().runs.drain(..).collect()
    }

    /// 보내지 못한 요약을 앞쪽에 되돌린다 (새 요약 우선, 최대 20건)
    pub fn restore_runs(&self, runs: Vec<RunSummary>) {
        let mut g = self.lock();
        for s in runs.into_iter().rev() {
            g.runs.push_front(s);
        }
        while g.runs.len() > MAX_RUNS {
            g.runs.pop_front();
        }
    }

    /// 조회했으니 보고할 때가 됨
    /// PC에서 일시 중지: 멈추면서 '일시 중지'를 한 번 보고하게 한다
    pub fn set_pausing(&self) {
        self.lock().pausing = true;
    }

    pub fn pausing(&self) -> bool {
        self.lock().pausing
    }

    pub fn mark_report_due(&self) {
        self.lock().report_due = true;
    }

    pub fn take_report_due(&self) -> bool {
        std::mem::take(&mut self.lock().report_due)
    }
}

/// 협업실 명령
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Command {
    Pause(Option<Vec<Role>>),
    Resume(Option<Vec<Role>>),
    CheckNow(Option<Vec<Role>>),
    Disconnect(Option<Vec<Role>>),
    /// 모르는 종류·잘못된 역할: 실행하지 않고 처리됨으로만 알림
    Ignored(String),
}

fn valid_command_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':'))
}

/// 서버가 보낸 문자열을 로그에 남길 때: 제어 문자(줄바꿈 등)를 빼고 max글자까지만
fn log_safe(s: &str, max: usize) -> String {
    let clean: String = s.chars().filter(|c| !c.is_control()).collect();
    if clean.chars().count() > max {
        let mut t: String = clean.chars().take(max).collect();
        t.push('…');
        t
    } else {
        clean
    }
}

/// 응답 본문 해석. 형식이 틀린 항목(id 없음 등)은 버린다.
pub fn parse_commands(body: &str) -> Vec<(String, Command)> {
    let Ok(v) = serde_json::from_str::<Value>(body) else {
        return Vec::new();
    };
    let Some(list) = v.get("commands").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for c in list.iter().take(50) {
        let Some(id) = c.get("id").and_then(Value::as_str).filter(|i| valid_command_id(i)) else {
            continue;
        };
        let kind = c.get("type").and_then(Value::as_str).unwrap_or("");
        let roles: Result<Option<Vec<Role>>, String> = match c.get("roles") {
            None | Some(Value::Null) => Ok(None),
            Some(Value::Array(a)) => a
                .iter()
                .map(|r| r.as_str().ok_or_else(|| "역할 형식".to_string()).and_then(Role::parse))
                .collect::<Result<Vec<_>, _>>()
                .map(Some),
            Some(_) => Err("roles 형식".into()),
        };
        let cmd = match (kind, roles) {
            (_, Err(e)) => Command::Ignored(format!("{}: {}", log_safe(kind, 32), log_safe(&e, 48))),
            ("pause", Ok(r)) => Command::Pause(r),
            ("resume", Ok(r)) => Command::Resume(r),
            ("check_now", Ok(r)) => Command::CheckNow(r),
            ("disconnect", Ok(r)) => Command::Disconnect(r),
            (other, Ok(_)) => Command::Ignored(log_safe(other, 32)),
        };
        out.push((id.to_string(), cmd));
    }
    out
}

/// 응답의 runners: 역할 → (실행 방식, 조회 간격). 옛 서버면 None
pub fn parse_runners(body: &str) -> Option<Vec<(Role, Option<String>, Option<u64>)>> {
    let v: Value = serde_json::from_str(body).ok()?;
    let map = v.get("runners")?.as_object()?;
    Some(
        map.iter()
            .filter_map(|(k, v)| {
                let runner = v.get("runner").and_then(Value::as_str).filter(|r| ["app", "server", "pc"].contains(r));
                Some((Role::parse(k).ok()?, runner.map(String::from), v.get("interval").and_then(Value::as_u64)))
            })
            .collect(),
    )
}

/// 조회 간격을 협업실에 저장 (그 역할의 조회 키로). Ok(false): 이 기능이 없는 옛 협업실
pub fn push_interval(origin: &str, key: &str, role: Role, seconds: u64) -> Result<bool, String> {
    let agent = crate::agent(15).redirects(0).build();
    let r = gate::pass(agent.post(&format!("{}/api/v1/device/interval", origin.trim_end_matches('/'))), origin)
        .set("Authorization", &format!("Bearer {key}"))
        .set("Content-Type", "application/json")
        .send_string(&json!({ "role": role.as_str(), "seconds": seconds }).to_string());
    match r {
        Ok(r) | Err(ureq::Error::Status(_, r)) if gate::blocked(origin, &r) => {
            Err(format!("확인 간격을 저장하지 못했습니다 · {}", gate::BLOCKED_MSG))
        }
        Ok(r) if r.status() == 200 => Ok(true),
        Err(ureq::Error::Status(404 | 405, _)) => Ok(false),
        Err(ureq::Error::Status(401, _)) => Err(format!("확인 간격을 저장하지 못했습니다 · {DISCONNECTED_MSG}")),
        Ok(r) | Err(ureq::Error::Status(_, r)) => Err(format!("확인 간격을 저장하지 못했습니다 · HTTP {}", r.status())),
        Err(ureq::Error::Transport(t)) => Err(format!("확인 간격을 저장하지 못했습니다 · 네트워크 오류: {}", t.kind())),
    }
}

/// 협업실에 연결 끊기를 알려 이 조회 키를 폐기한다. Ok(false): 이 기능이 없는 옛 협업실
pub fn push_disconnect(origin: &str, key: &str, role: Role, device: &str) -> Result<bool, String> {
    let agent = crate::agent(10).redirects(0).build();
    let r = gate::pass(agent.post(&format!("{}/api/v1/device/disconnect", origin.trim_end_matches('/'))), origin)
        .set("Authorization", &format!("Bearer {key}"))
        .set("Content-Type", "application/json")
        .send_string(&json!({ "role": role.as_str(), "device": device }).to_string());
    match r {
        Ok(r) | Err(ureq::Error::Status(_, r)) if gate::blocked(origin, &r) => Err(gate::BLOCKED_MSG.into()),
        // 401: 협업실에서 이미 끊긴 키
        Ok(r) if r.status() == 200 => Ok(true),
        Err(ureq::Error::Status(401, _)) => Ok(true),
        Err(ureq::Error::Status(404 | 405, _)) => Ok(false),
        Ok(r) | Err(ureq::Error::Status(_, r)) => Err(format!("HTTP {}", r.status())),
        Err(ureq::Error::Transport(t)) => Err(format!("네트워크 오류: {}", t.kind())),
    }
}

/// 설정 파일에서 역할들의 enabled를 false로 (주석·다른 값 유지)
pub fn disable_roles_in_config(config_path: &Path, roles: &[Role]) -> Result<bool, String> {
    let text = std::fs::read_to_string(config_path).map_err(|e| format!("설정 읽기 실패: {e}"))?;
    let mut doc = text
        .parse::<toml_edit::DocumentMut>()
        .map_err(|e| format!("설정 파일 TOML 형식 오류: {e}"))?;
    let mut changed = false;
    if let Some(t) = doc.get_mut("roles").and_then(toml_edit::Item::as_table_like_mut) {
        let keys: Vec<String> = t.iter().map(|(k, _)| k.to_string()).collect();
        for k in keys {
            let Ok(r) = Role::parse(&k) else { continue };
            if !roles.contains(&r) {
                continue;
            }
            if let Some(rt) = t.get_mut(&k).and_then(toml_edit::Item::as_table_like_mut) {
                if rt.get("enabled").and_then(|v| v.as_bool()) != Some(false) {
                    rt.insert("enabled", toml_edit::value(false));
                    changed = true;
                }
            }
        }
    }
    if changed {
        crate::merge::write_atomic(config_path, &doc.to_string())?;
    }
    Ok(changed)
}

/// 명령 처리에 필요한 것
pub struct CommandCtx<'a> {
    pub control: &'a Control,
    pub secrets: &'a dyn SecretStore,
    pub state: &'a StateStore,
    pub logger: &'a Logger,
    pub config_path: &'a Path,
    /// 이 PC에서 실행 중인 역할
    pub roles: &'a [Role],
}

impl CommandCtx<'_> {
    fn log(&self, msg: &str) {
        self.logger.log("remote", msg);
    }

    fn targets(&self, roles: &Option<Vec<Role>>) -> Vec<Role> {
        match roles {
            None => self.roles.to_vec(),
            Some(rs) => rs.iter().copied().filter(|r| self.roles.contains(r)).collect(),
        }
    }

    fn names(roles: &[Role]) -> String {
        roles.iter().map(|r| r.label()).collect::<Vec<_>>().join(", ")
    }

    fn save_pause(&self) {
        let list = self.control.paused_list();
        self.state.update_global(|st| {
            if st.remote_paused == list {
                return false;
            }
            st.remote_paused = list;
            true
        });
    }

    /// 연결 해제: 그 역할 키(조회·MCP) 삭제, 작업자 중지, 설정에서 비활성, 알림
    fn disconnect(&self, roles: &[Role]) {
        for &r in roles {
            let _ = self.secrets.clear_kind(r, KeyKind::Rest);
            let _ = self.secrets.clear_kind(r, KeyKind::Mcp);
            self.control.halt(r, DISCONNECTED_BY_ROOM);
            self.state.update(r, |s| s.stopped = Some(DISCONNECTED_BY_ROOM.to_string()));
        }
        if let Err(e) = disable_roles_in_config(self.config_path, roles) {
            self.log(&format!("설정에서 역할 끄기 실패: {e}"));
        }
        self.state.set_notice(DISCONNECTED_BY_ROOM, roles);
        self.log(&format!("{DISCONNECTED_BY_ROOM} · {} · 키 삭제·역할 비활성", Self::names(roles)));
    }

    /// 명령 하나 처리
    pub fn apply(&self, cmd: &Command) {
        match cmd {
            Command::Pause(rs) => {
                self.control.set_paused(rs.as_deref(), true);
                self.save_pause();
                self.log(&format!("협업실 요청: 일시 중지 ({})", rs.as_ref().map(|r| Self::names(r)).unwrap_or_else(|| "전체".into())));
            }
            Command::Resume(rs) => {
                self.control.set_paused(rs.as_deref(), false);
                self.save_pause();
                self.control.request_check(rs.as_deref());
                self.log(&format!("협업실 요청: 다시 시작 ({})", rs.as_ref().map(|r| Self::names(r)).unwrap_or_else(|| "전체".into())));
            }
            Command::CheckNow(rs) => {
                self.control.request_check(rs.as_deref());
                self.log(&format!("협업실 요청: 지금 확인 ({})", rs.as_ref().map(|r| Self::names(r)).unwrap_or_else(|| "전체".into())));
            }
            Command::Disconnect(rs) => {
                let t = self.targets(rs);
                if t.is_empty() {
                    self.log("협업실 요청: 연결 해제 · 이 PC에 해당 역할 없음");
                } else {
                    self.disconnect(&t);
                }
            }
            Command::Ignored(what) => self.log(&format!("알 수 없는 협업실 명령 무시: {what}")),
        }
    }
}

/// 보고 1회 결과
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReportOutcome {
    /// 보냄 (받은 명령 수)
    Sent(usize),
    /// 서버가 원격 관리를 지원하지 않음 (404/405) → 조용히 끔
    Unsupported,
    /// 이 역할 키가 거부됨 (401만. 403은 방화벽·권한 문제일 수 있어 일시 오류로 본다)
    Unauthorized(Role),
    /// 쓸 수 있는 키 없음
    NoKey,
    /// 일시 오류 (재시도)
    Failed(String),
}

/// 보고 스레드
pub struct Reporter {
    pub origin: String,
    pub device: String,
    pub host: String,
    /// 이 PC에서 실행 중인 역할
    pub roles: Vec<Role>,
    /// 역할 → CLI 이름 (claude/codex/gemini/custom)
    pub cli: BTreeMap<String, String>,
    pub secrets: Arc<dyn SecretStore>,
    pub state: Arc<StateStore>,
    pub logger: Arc<Logger>,
    pub control: Arc<Control>,
    pub shutdown: Arc<AtomicBool>,
    pub config_path: PathBuf,
    /// 키 교체 유예 (401 직후 새 키가 저장되면 중지하지 않음)
    pub key_grace: Duration,
    agent: ureq::Agent,
    pending_acks: Vec<String>,
    seen: VecDeque<String>,
    backoff: Backoff,
    rejected: BTreeSet<Role>,
}

impl Reporter {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        origin: &str,
        device: String,
        roles: Vec<Role>,
        cli: BTreeMap<String, String>,
        secrets: Arc<dyn SecretStore>,
        state: Arc<StateStore>,
        logger: Arc<Logger>,
        control: Arc<Control>,
        shutdown: Arc<AtomicBool>,
        config_path: PathBuf,
    ) -> Self {
        // 지난 실행에서 처리한 명령 (협업실에 아직 못 알린 것 포함). 다시 시작·재연결해도 다시 실행하지 않는다
        let saved = state.snapshot();
        let mut pending_acks = saved.remote_acks;
        pending_acks.truncate(MAX_SEEN);
        let mut seen: VecDeque<String> = saved.remote_seen.into_iter().collect();
        while seen.len() > MAX_SEEN {
            seen.pop_front();
        }
        Reporter {
            origin: origin.trim_end_matches('/').to_string(),
            device,
            host: crate::pair::host_name(),
            roles,
            cli,
            secrets,
            state,
            logger,
            control,
            shutdown,
            config_path,
            key_grace: crate::worker::KEY_GRACE,
            agent: ureq::AgentBuilder::new()
                .redirects(0)
                .timeout_connect(Duration::from_secs(15))
                .timeout(Duration::from_secs(30))
                .user_agent(crate::USER_AGENT)
                .build(),
            pending_acks,
            seen,
            backoff: Backoff::new(),
            rejected: BTreeSet::new(),
        }
    }

    pub fn url(&self) -> String {
        format!("{}/api/v1/device/report", self.origin)
    }

    pub fn pending_acks(&self) -> &[String] {
        &self.pending_acks
    }

    fn log(&self, msg: &str) {
        self.logger.log("remote", msg);
    }

    /// 보고 본문 (키·작업 내용·출력 없음)
    pub fn body(&self, runs: &[RunSummary], acked: &[String]) -> Value {
        // 역할별 CLI: 설정값 위에 실제로 실행한 도구(대신 실행 포함)를 덮어씀
        let mut cli = self.cli.clone();
        cli.extend(self.control.engines());
        let (state, busy) = (self.state.snapshot(), self.state.busy_roles());
        let pausing = self.control.pausing();
        let status: BTreeMap<&str, Value> = self
            .roles
            .iter()
            .map(|r| {
                let st = state.roles.get(r.as_str()).cloned().unwrap_or_default();
                let paused = pausing || self.control.is_paused(*r);
                (r.as_str(), crate::rolestate::report(&st, paused, busy.contains(r)))
            })
            .collect();
        json!({
            "device": self.device,
            "host": self.host,
            "version": env!("CARGO_PKG_VERSION"),
            "roles": self.roles.iter().map(|r| r.as_str()).collect::<Vec<_>>(),
            "cli": cli,
            "status": status,
            "paused": pausing || self.control.all_paused(),
            "runs": runs,
            "acked": acked,
        })
    }

    /// 보고에 쓸 역할과 키 (중지·거부되지 않은 역할 중 키가 있는 첫 역할)
    fn pick_key(&self) -> Option<(Role, String)> {
        self.roles
            .iter()
            .filter(|r| !self.rejected.contains(r) && self.control.halted(**r).is_none())
            .find_map(|&r| self.secrets.get(r).ok().flatten().map(|k| (r, k)))
    }

    /// 보고 1회와 받은 명령 처리
    pub fn report_once(&mut self) -> ReportOutcome {
        let Some((role, key)) = self.pick_key() else {
            return ReportOutcome::NoKey;
        };
        let runs = self.control.take_runs();
        let acked = self.pending_acks.clone();
        let body = self.body(&runs, &acked).to_string();
        let auth = format!("Bearer {key}");
        drop(key);
        let result = gate::pass(self.agent.post(&self.url()), &self.origin)
            .set("Authorization", &auth)
            .set("Content-Type", "application/json")
            .set("Accept", "application/json")
            .send_string(&body);
        drop(auth);
        let resp = match result {
            Ok(r) | Err(ureq::Error::Status(_, r)) if gate::blocked(&self.origin, &r) => {
                self.control.restore_runs(runs);
                return ReportOutcome::Failed(gate::BLOCKED_MSG.into());
            }
            Ok(r) => r,
            Err(ureq::Error::Status(404, _)) | Err(ureq::Error::Status(405, _)) => return ReportOutcome::Unsupported,
            Err(ureq::Error::Status(401, _)) => {
                self.control.restore_runs(runs);
                return ReportOutcome::Unauthorized(role);
            }
            Err(ureq::Error::Status(c, _)) => {
                self.control.restore_runs(runs);
                return ReportOutcome::Failed(format!("HTTP {c}"));
            }
            Err(ureq::Error::Transport(t)) => {
                self.control.restore_runs(runs);
                return ReportOutcome::Failed(format!("네트워크 오류: {}", t.kind()));
            }
        };
        if !(200..300).contains(&resp.status()) {
            self.control.restore_runs(runs);
            return ReportOutcome::Failed(format!("HTTP {}", resp.status()));
        }
        let mut text = String::new();
        use std::io::Read;
        let _ = resp.into_reader().take(MAX_RESPONSE_BYTES).read_to_string(&mut text);
        // 보낸 acked는 서버가 받았으므로 비운다
        self.pending_acks.retain(|a| !acked.contains(a));
        self.apply_runners(&text);
        let mut disconnected = false;
        let cmds = parse_commands(&text);
        let n = cmds.len();
        let ctx = CommandCtx {
            control: &self.control,
            secrets: self.secrets.as_ref(),
            state: &self.state,
            logger: &self.logger,
            config_path: &self.config_path,
            roles: &self.roles,
        };
        for (id, cmd) in cmds {
            // 이미 처리한 명령(서버가 acked를 받기 전 다시 보낸 것)은 다시 실행하지 않는다
            if !self.seen.contains(&id) {
                ctx.apply(&cmd);
                disconnected |= matches!(cmd, Command::Disconnect(_));
                self.seen.push_back(id.clone());
                while self.seen.len() > MAX_SEEN {
                    self.seen.pop_front();
                }
            }
            if !self.pending_acks.contains(&id) && self.pending_acks.len() < MAX_SEEN {
                self.pending_acks.push(id);
            }
        }
        // 처리 기록을 state.json에 저장: 보고 스레드가 끝나도(연결 해제 → 다시 시작 등)
        // 다음 시작의 첫 보고에서 acked를 보내고, 같은 명령을 다시 실행하지 않는다
        self.save_acks();
        if disconnected {
            // 남은 역할 키로 다음 보고(최소 간격 뒤)에 바로 acked를 보낸다
            self.control.mark_report_due();
        }
        ReportOutcome::Sent(n)
    }

    /// 협업실에서 실행 방식·간격을 바꿨으면 기록하고 그 역할을 바로 다시 확인하게 한다
    fn apply_runners(&self, body: &str) {
        for (role, runner, interval) in parse_runners(body).unwrap_or_default() {
            if !self.roles.contains(&role) {
                continue;
            }
            let old = self.state.snapshot().roles.get(role.as_str()).cloned().unwrap_or_default();
            if old.runner == runner && old.room_interval == interval {
                continue;
            }
            self.state.update(role, |s| {
                s.runner = runner;
                s.room_interval = interval;
            });
            self.log(&format!("{} 실행 방식·확인 간격이 협업실에서 바뀜", role.label()));
            self.control.request_check(Some(&[role]));
        }
    }

    fn save_acks(&self) {
        let acks = self.pending_acks.clone();
        let seen: Vec<String> = self.seen.iter().cloned().collect();
        self.state.update_global(|st| {
            if st.remote_acks == acks && st.remote_seen == seen {
                return false;
            }
            st.remote_acks = acks;
            st.remote_seen = seen;
            true
        });
    }

    /// 401 뒤: 유예 시간 안에 새 키가 저장되면 계속, 아니면 그 역할 중지
    fn handle_unauthorized(&mut self, role: Role, rejected_key: Option<u64>) {
        let until = Instant::now() + self.key_grace;
        loop {
            if let Ok(Some(k)) = self.secrets.get(role) {
                if Some(fingerprint(&k)) != rejected_key {
                    self.log(&format!("{}({role}) 새 조회 키 감지 · 보고 계속", role.label()));
                    return;
                }
            }
            if Instant::now() >= until {
                break;
            }
            if crate::worker::sleep_interruptible(Duration::from_millis(200), &self.shutdown) {
                return; // 종료 중에는 중지 표시를 남기지 않음
            }
        }
        self.rejected.insert(role);
        self.control.halt(role, DISCONNECTED_MSG);
        self.state.update(role, |s| s.stopped = Some(DISCONNECTED_MSG.to_string()));
        self.state.set_notice(DISCONNECTED_MSG, &[role]);
        self.log(&format!("{}({role}) {DISCONNECTED_MSG} (보고 HTTP 401)", role.label()));
    }

    /// 종료 요청까지 반복. 조회마다(최소 60초 간격), 조회가 없어도 5분마다 보고한다.
    pub fn run_loop(mut self) {
        let mut pending = true;
        let mut last: Option<Instant> = None;
        let mut next_allowed = Instant::now();
        loop {
            if crate::worker::sleep_interruptible(Duration::from_millis(500), &self.shutdown) {
                break;
            }
            pending |= self.control.take_report_due();
            let now = Instant::now();
            if now < next_allowed {
                continue;
            }
            let since = last.map(|t| now.duration_since(t));
            let gap_ok = since.map(|s| s >= REPORT_MIN_GAP).unwrap_or(true);
            let fallback = since.map(|s| s >= REPORT_FALLBACK).unwrap_or(true);
            if !((pending && gap_ok) || fallback) {
                continue;
            }
            pending = false;
            last = Some(now);
            let key_fp = self.pick_key().map(|(_, k)| fingerprint(&k));
            match self.report_once() {
                ReportOutcome::Sent(n) => {
                    self.backoff.reset();
                    if n > 0 {
                        self.log(&format!("협업실 명령 {n}건 처리"));
                    }
                }
                ReportOutcome::Unsupported => {
                    next_allowed = now + UNSUPPORTED_RETRY;
                    self.log("협업실이 원격 관리를 지원하지 않아 보고를 끔 (12시간 뒤 다시 확인)");
                }
                ReportOutcome::Unauthorized(role) => {
                    self.handle_unauthorized(role, key_fp);
                    next_allowed = Instant::now() + self.backoff.fail();
                }
                ReportOutcome::NoKey => {}
                ReportOutcome::Failed(e) => {
                    let d = self.backoff.fail();
                    next_allowed = now + d;
                    self.log(&format!("상태 보고 실패: {e} · {}초 뒤 재시도", d.as_secs()));
                }
            }
        }
        // PC에서 일시 중지: 협업실에도 바로 '일시 중지'로 보이게 한 번 알린다 (멈추는 일을 붙잡지 않도록 따로)
        if self.control.pausing() {
            std::thread::spawn(move || self.report_once());
        }
    }
}

fn fingerprint(key: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut h);
    h.finish()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn device_id_is_random_and_persisted() {
        let a = new_device_id();
        let b = new_device_id();
        assert!(valid_device_id(&a) && valid_device_id(&b), "{a} {b}");
        assert_ne!(a, b);
        let d = std::env::temp_dir().join(format!("ieum-connect-dev-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let id = device_id(&d);
        assert_eq!(device_id(&d), id, "다시 읽으면 같은 값");
        std::fs::write(d.join(DEVICE_ID_FILE), "bad").unwrap();
        let id2 = device_id(&d);
        assert!(valid_device_id(&id2) && id2 != id);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn commands_parse_and_validate() {
        let body = r#"{"commands":[
            {"id":"c1","type":"pause"},
            {"id":"c2","type":"resume","roles":["dots"]},
            {"id":"c3","type":"check_now","roles":null},
            {"id":"c4","type":"disconnect","roles":["duet","muse"]},
            {"id":"c5","type":"run_shell","roles":["dots"]},
            {"id":"c6","type":"pause","roles":["robot"]},
            {"type":"pause"},
            {"id":"bad id; rm","type":"pause"}
        ]}"#;
        let c = parse_commands(body);
        assert_eq!(c.len(), 6);
        assert_eq!(c[0], ("c1".into(), Command::Pause(None)));
        assert_eq!(c[1], ("c2".into(), Command::Resume(Some(vec![Role::Dots]))));
        assert_eq!(c[2], ("c3".into(), Command::CheckNow(None)));
        assert_eq!(c[3], ("c4".into(), Command::Disconnect(Some(vec![Role::Duet, Role::Muse]))));
        assert!(matches!(c[4].1, Command::Ignored(_)));
        assert!(matches!(c[5].1, Command::Ignored(_)));
        assert!(parse_commands("not json").is_empty());
        assert!(parse_commands("{}").is_empty());
    }

    #[test]
    fn ignored_commands_are_log_safe() {
        let long = "x".repeat(5000);
        let body = serde_json::json!({"commands":[
            {"id":"c1","type": format!("{long}\n[2026-12-18 10:00:00 KST] [dots] 결과: 완료"),"roles":["x\n가짜 줄"]},
            {"id":"c2","type": format!("zap\r\n{long}")},
        ]})
        .to_string();
        let c = parse_commands(&body);
        assert_eq!(c.len(), 2);
        for (_, cmd) in &c {
            let Command::Ignored(what) = cmd else { panic!("{cmd:?}") };
            assert!(!what.chars().any(char::is_control), "{what:?}");
            assert!(what.chars().count() <= 90, "{}", what.chars().count());
        }
    }

    #[test]
    fn control_pause_check_runs() {
        let c = Control::default();
        c.set_paused(None, true);
        assert!(c.is_paused(Role::Dots) && c.all_paused());
        assert_eq!(c.paused_list(), ["*"]);
        // 전체 중지 중 한 역할만 다시 시작
        c.set_paused(Some(&[Role::Dots]), false);
        assert!(!c.is_paused(Role::Dots) && c.is_paused(Role::Duet) && !c.all_paused());
        c.set_paused(None, false);
        assert!(!c.is_paused(Role::Duet));
        c.set_paused(Some(&[Role::Muse]), true);
        assert_eq!(c.paused_list(), ["muse"]);
        assert!(Control::from_paused_list(&c.paused_list()).is_paused(Role::Muse));
        assert!(Control::from_paused_list(&["*".to_string()]).all_paused());

        c.request_check(Some(&[Role::Dots]));
        assert!(c.take_check(Role::Dots));
        assert!(!c.take_check(Role::Dots), "한 번만");
        assert!(!c.take_check(Role::Duet));

        for i in 0..25 {
            c.record_run(RunSummary::now(Role::Dots, RunOutcome::Ok, i));
        }
        let runs = c.take_runs();
        assert_eq!(runs.len(), MAX_RUNS);
        assert_eq!(runs[0].seconds, 5, "오래된 것부터 버림");
        assert!(c.take_runs().is_empty());
        c.record_run(RunSummary::now(Role::Dots, RunOutcome::Error, 99));
        c.restore_runs(runs);
        let again = c.take_runs();
        assert_eq!(again.len(), MAX_RUNS);
        assert_eq!(again.last().unwrap().seconds, 99, "새 요약 우선");
        assert!(!c.take_report_due());
        c.mark_report_due();
        assert!(c.take_report_due() && !c.take_report_due());
    }

    #[test]
    fn disable_roles_keeps_comments() {
        let d = std::env::temp_dir().join(format!("ieum-connect-disable-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("config.toml");
        std::fs::write(&p, "# 메모\norigin = \"https://x.dev\"\n[roles.dots]\nenabled = true # 켬\ncommand = [\"codex\", \"exec\", \"{prompt}\"]\n[roles.Duet]\nenabled = true\ncommand = [\"claude\", \"-p\", \"{prompt}\"]\n").unwrap();
        assert!(disable_roles_in_config(&p, &[Role::Dots]).unwrap());
        assert!(!disable_roles_in_config(&p, &[Role::Dots]).unwrap(), "이미 꺼짐");
        let text = std::fs::read_to_string(&p).unwrap();
        assert!(text.starts_with("# 메모"));
        let c = crate::config::parse_config(&text).unwrap();
        assert_eq!(c.enabled_roles(), vec![Role::Duet]);
        let _ = std::fs::remove_dir_all(&d);
    }
}
