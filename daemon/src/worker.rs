//! 역할 하나의 조회·실행 반복. 여섯 역할 모두 같은 방식이다.
//! poll → (업무 있음) → 지시문 생성 → 에이전트 CLI 1회 실행 → 대기

use crate::api::{decide, Client, Endpoint, PollError, Work};
use crate::command::{
    build_argv, foreign_mcp_key_vars, resolve_program, run_child_limit, truncate_chars, ChildOutcome,
    ChildSpec, SecretEnv, Vars, OUTPUT_CAPTURE_BYTES, OUTPUT_LOG_CHARS,
};
use crate::clis::{self, apply_codex_env_guard};
use crate::config::{Role, RoleConfig};
use crate::logger::{error_excerpt, Logger};
use crate::agentfail;
use crate::clis::Cli;
use crate::engine::{self, Engine};
use crate::pictures;
use crate::policy::{line_interval, poll_interval, Backoff, Dedupe, AFTER_RUN_SECS};
use crate::prompt::build_prompt;
use crate::remote::{Control, RunOutcome, RunSummary};
use crate::secrets::{mcp_env_var, KeyKind, SecretStore};
use crate::state::StateStore;
use crate::timefmt::now_kst;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime};

/// 역할 작업자들이 함께 쓰는 환경
#[derive(Clone)]
pub struct WorkerEnv {
    pub origin: String,
    pub logger: Arc<Logger>,
    pub state: Arc<StateStore>,
    pub secrets: Arc<dyn SecretStore>,
    pub shutdown: Arc<AtomicBool>,
    /// 에이전트 기본 실행 폴더의 상위 (역할별 하위 폴더 생성)
    pub work_root: PathBuf,
}

/// 한 번의 반복 결과
#[derive(Debug)]
pub enum Step {
    /// 할 일 없음, 다음 조회까지 대기
    Idle(Duration),
    /// 에이전트 실행함 (실행 실패 시 outcome=None)
    Ran {
        next: Duration,
        outcome: Option<ChildOutcome>,
    },
    /// 10분 안에 같은 요청을 실행했으므로 건너뜀
    Deduped(Duration),
    /// 일시 오류, 재시도 대기
    Backoff(Duration),
    /// 이 역할 중지
    Stop(String),
}

impl Step {
    pub fn wait(&self) -> Option<Duration> {
        match self {
            Step::Idle(d) | Step::Deduped(d) | Step::Backoff(d) => Some(*d),
            Step::Ran { next, .. } => Some(*next),
            Step::Stop(_) => None,
        }
    }
}

/// 에이전트가 실패했을 때 로그에 남길 출력 끝부분 글자 수 (전체 출력은 남기지 않음)
pub const ERROR_EXCERPT_CHARS: usize = 400;

/// 키 오류(401)로 멈추기 전 새 키를 기다리는 시간.
/// 코드 연결·마법사 재실행 때 서버는 승인 순간 키를 바꾸고 PC는 몇 초 뒤 새 키를 저장하므로,
/// 그 사이 조회가 401을 받아도 새 키가 들어오면 이어서 실행한다.
pub const KEY_GRACE: Duration = Duration::from_secs(20);

/// 키 비교용 지문 (메모리에만, 값 자체는 보관하지 않음)
fn key_fingerprint(key: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut h = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut h);
    h.finish()
}

pub struct RoleWorker {
    role: Role,
    rc: RoleConfig,
    client: Client,
    env: WorkerEnv,
    dedupe: Dedupe,
    backoff: Backoff,
    last_server_interval: Option<u64>,
    /// 위 값이 협업실에서 사용자가 정한 간격인가
    room_interval: bool,
    /// 잠자는 연결이 붙어 있는 동안 쓸 간격 (협업실이 마지막 조회에서 알려 준 값)
    line_seconds: Option<u64>,
    /// 키 오류로 멈춘 키의 지문 (새 키가 들어오면 이어서 실행)
    rejected_key: Option<u64>,
    key_grace: Duration,
    /// 협업실 원격 관리(일시 중지·지금 확인·연결 해제)와 실행 요약
    control: Arc<Control>,
    /// 실행 보류 (끝나는 때, 사유): 사용 한도·로그인 필요·연속 실패
    hold: Option<(Instant, String)>,
    hold_logged: bool,
    /// 연속 실행 실패 횟수 (성공하면 0)
    fail_streak: u32,
    /// '지금 확인'으로 깨어남 → 보류를 풀고 바로 다시 시도
    checked: std::cell::Cell<bool>,
    /// 실행 도구가 모두 막혔다는 안내 (같은 안내는 한 번만)
    blocked_logged: Option<String>,
}

impl RoleWorker {
    pub fn new(role: Role, rc: RoleConfig, env: WorkerEnv) -> Self {
        RoleWorker {
            role,
            client: Client::new(&env.origin),
            rc,
            env,
            dedupe: Dedupe::default(),
            hold: None,
            hold_logged: false,
            fail_streak: 0,
            checked: std::cell::Cell::new(false),
            blocked_logged: None,
            backoff: Backoff::new(),
            last_server_interval: None,
            room_interval: false,
            line_seconds: None,
            rejected_key: None,
            key_grace: KEY_GRACE,
            control: Arc::new(Control::default()),
        }
    }

    /// 여러 작업자·보고 스레드가 함께 쓰는 제어판 연결
    pub fn with_control(mut self, control: Arc<Control>) -> Self {
        self.control = control;
        self
    }

    /// 시험용: 키 교체 유예 시간 바꾸기
    pub fn with_key_grace(mut self, d: Duration) -> Self {
        self.key_grace = d;
        self
    }

    /// 시험용: 중복 방지 창 바꾸기
    pub fn with_dedupe(mut self, d: Dedupe) -> Self {
        self.dedupe = d;
        self
    }

    fn log(&self, msg: &str) {
        self.env.logger.log(self.role.as_str(), msg);
    }

    fn stop(&self, reason: String) -> Step {
        self.log(&format!("중지: {reason}"));
        self.env
            .state
            .update(self.role, |s| s.stopped = Some(reason.clone()));
        Step::Stop(reason)
    }

    /// 실행 결과로 보류 여부 결정: 다시 해도 소용없는 실패는 사유에 맞춰, 그 밖의 실패는 연속 횟수에 맞춰
    fn after_run(&mut self, outcome: Option<&ChildOutcome>, eng: &Engine, work_key: &str) {
        if outcome.is_some_and(|o| o.success) {
            self.fail_streak = 0;
            if self.hold.is_some() {
                self.clear_hold();
            }
            return;
        }
        if outcome.is_some_and(|o| o.interrupted) {
            return;
        }
        let now = crate::timefmt::unix_now();
        // 다시 해도 소용없는 실패(사용 한도·로그인·지원 종료)는 그 CLI를 모든 역할에서 보류하고 다음 도구로 넘긴다
        if let Some(b) = outcome.and_then(|o| agentfail::classify(&format!("{}\n{}", o.stderr, o.stdout), now)) {
            let (secs, why) = agentfail::hold_plan(&b, eng.cli, now);
            engine::hold(&eng.key(self.role), secs, &why);
            let next = engine::pick(self.role, &self.engines()).ok().map(|e| e.label());
            let msg = match &next {
                Some(n) => format!("{} 보류 · {why} → 다음은 {n}가 대신 실행", eng.label()),
                None => format!("{} 보류 · {why}", eng.label()),
            };
            self.log(&format!("실행 도구 {msg}"));
            if next.is_some() {
                // 같은 요청을 10분 기다리지 않고 다음 조회에서 바로 이어받는다
                self.dedupe.forget(work_key);
            }
            self.env.state.update(self.role, |s| s.last_error = Some(msg.clone()));
            return;
        }
        self.fail_streak += 1;
        let plan = agentfail::streak_hold(self.fail_streak);
        if let Some((secs, why)) = plan {
            self.log(&format!("실행 보류: {why}"));
            self.hold = Some((Instant::now() + Duration::from_secs(secs), why.clone()));
            self.hold_logged = true;
            self.env.state.update(self.role, |s| {
                s.hold = Some(why.clone());
                s.last_error = Some(why.clone());
            });
        }
    }

    fn clear_hold(&mut self) {
        self.hold = None;
        self.hold_logged = false;
        self.env.state.update(self.role, |s| s.hold = None);
    }

    fn interval(&self) -> Duration {
        // 협업실에서 정한 간격이 이 PC 설정보다 우선 (두 화면이 같은 값을 쓴다)
        let base = poll_interval(self.rc.interval_seconds.filter(|_| !self.room_interval), self.last_server_interval);
        // 잠자는 연결이 붙어 있으면 일이 생길 때 바로 알게 되므로, 그동안은 협업실이 알려 준 긴 간격으로만 확인한다
        line_interval(base, self.line_seconds.filter(|_| self.control.line_on()))
    }

    /// 쉬는 비서의 간격: 선이 붙어 있으면 협업실이 알려 준 때(다시 일하게 되면 선으로 부른다), 아니면 길어도 5분
    fn rest_interval(&self) -> Duration {
        match self.line_seconds.filter(|_| self.control.line_on()) {
            Some(l) => Duration::from_secs(l.clamp(60, 1800)),
            None => self.interval().min(Duration::from_secs(300)),
        }
    }

    /// 조회 1회와 필요 시 실행 1회
    pub fn step(&mut self) -> Step {
        let role = self.role;
        let key = match self.env.secrets.get(role) {
            Ok(Some(k)) => k,
            Ok(None) => {
                return self.stop("키 없음 · '다시 연결'로 협업실 승인을 받으세요".into())
            }
            Err(e) => {
                let d = self.backoff.fail();
                self.log(&format!("키 저장소 오류: {e} · {}초 뒤 재시도", d.as_secs()));
                return Step::Backoff(d);
            }
        };
        let result = self.client.fetch_lined(role, Endpoint::Poll, &key, self.control.line_on());
        let fingerprint = key_fingerprint(&key);
        drop(key);
        let resp = match result {
            Ok(r) => r,
            Err(PollError::RoleOff) => {
                // 사용자가 꺼 둔 비서: 오류로 세지 않고 다음 주기에 다시 확인한다.
                let msg = PollError::RoleOff.to_string();
                self.log(&msg);
                self.env.state.update(role, |s| {
                    s.last_poll_at = Some(now_kst());
                    s.last_error = Some(msg.clone());
                });
                return Step::Idle(self.interval());
            }
            Err(e) if e.is_fatal() => {
                self.rejected_key = Some(fingerprint);
                self.env
                    .state
                    .update(role, |s| s.last_error = Some(e.to_string()));
                return self.stop(e.to_string());
            }
            Err(e) => {
                let d = self.backoff.fail();
                let msg = format!(
                    "{e} · 연속 실패 {}회 · {}초 뒤 재시도",
                    self.backoff.failures(),
                    d.as_secs()
                );
                self.log(&msg);
                self.env.state.update(role, |s| {
                    s.last_poll_at = Some(now_kst());
                    s.last_error = Some(msg.clone());
                });
                return Step::Backoff(d);
            }
        };
        self.backoff.reset();
        self.env.state.clear_notice_for(role);
        self.last_server_interval = resp.poll_after_seconds;
        self.line_seconds = resp.line_seconds;
        let resting = resp.resting == Some(true);
        let paused = resp.paused == Some(true);
        self.room_interval = resp.interval_set == Some(true);
        self.env.state.update(role, |s| {
            s.room_paused = paused;
            // 일시정지 답에 실행 방식·간격이 없으면(1.30.0까지) 아는 값을 지우지 않는다.
            // 지우면 상태 보고가 '바뀜'으로 알고 1분마다 다시 확인시킨다
            if !paused || resp.interval_set.is_some() {
                s.runner = resp.runner.clone();
                s.room_interval = resp.poll_after_seconds.filter(|_| resp.interval_set == Some(true));
            }
        });
        if resting {
            // 앱이나 서버가 이 비서를 맡음: 실행하지 않고, 바뀌었는지 보려고 확인만 이어간다
            self.log(if paused { "쉼 · 협업실이 일시정지 중입니다" } else { "쉼 · 협업실에서 다른 실행 방식을 골랐습니다" });
            self.clear_hold();
            self.env.state.update(role, |s| s.last_error = None);
            self.env.state.record_poll(role, "쉼");
            return Step::Idle(self.rest_interval());
        }
        let summary = resp.summary();
        self.log(&format!("조회: {summary}"));
        self.env.state.record_poll(role, &summary);
        let work = decide(&resp);
        let Some(key) = work.dedupe_key() else {
            return Step::Idle(self.interval());
        };
        if self.checked.replace(false) {
            let keys: Vec<String> = self.engines().iter().map(|e| e.key(role)).collect();
            engine::release(&keys);
            if self.hold.is_some() || self.blocked_logged.is_some() {
                self.log("지금 확인 · 실행 보류를 풀고 다시 시도");
                self.clear_hold();
                self.blocked_logged = None;
            }
        }
        if let Some((until, why)) = self.hold.clone() {
            if Instant::now() < until {
                if !self.hold_logged {
                    self.log(&format!("보류: {} · {why}", work.describe()));
                    self.hold_logged = true;
                }
                return Step::Idle(self.interval());
            }
            self.log("실행 보류 시간이 지나 다시 시도");
            self.clear_hold();
        }
        let engines = self.engines();
        let eng = match engine::pick(role, &engines) {
            Ok(e) => e.clone(),
            Err(why) => {
                let msg = format!("실행 도구 모두 대기 · {why}");
                if self.blocked_logged.as_deref() != Some(msg.as_str()) {
                    self.log(&format!("보류: {} · {msg}", work.describe()));
                    self.blocked_logged = Some(msg.clone());
                    self.env.state.update(role, |s| {
                        s.hold = Some(msg.clone());
                        s.last_error = Some(msg.clone());
                    });
                }
                return Step::Idle(self.interval());
            }
        };
        if self.blocked_logged.take().is_some() {
            self.env.state.update(role, |s| s.hold = None);
        }
        let now = Instant::now();
        if let Some(left) = self.dedupe.remaining(&key, now) {
            self.log(&format!(
                "건너뜀: {} · 10분 안에 이미 실행함 ({}초 뒤 다시 확인 가능)",
                work.describe(),
                left.as_secs()
            ));
            self.control.record_run(RunSummary::now(role, RunOutcome::Skipped, 0));
            return Step::Deduped(self.interval());
        }
        self.dedupe.try_claim(&key, now);
        let outcome = self.execute(&work, &eng);
        let (kind, secs) = match &outcome {
            None => (RunOutcome::Error, 0),
            Some(o) if o.timed_out => (RunOutcome::Timeout, o.elapsed.as_secs()),
            Some(o) if o.success => (RunOutcome::Ok, o.elapsed.as_secs()),
            Some(o) => (RunOutcome::Error, o.elapsed.as_secs()),
        };
        // 실패 이유는 정한 낱말로만 보낸다 (오류 문장은 이 PC 기록에만)
        let reason = match &outcome {
            None => Some("start"),
            Some(o) if o.success || o.timed_out => None,
            Some(o) if o.interrupted => Some("stopped"),
            Some(o) => Some(
                agentfail::classify(&format!("{}\n{}", o.stderr, o.stdout), crate::timefmt::unix_now())
                    .map_or("unknown", |b| b.code()),
            ),
        };
        self.control.record_run(RunSummary::now(role, kind, secs).because(reason));
        // 창은 실행이 끝난 시각부터 센다(실행이 창보다 길어도 끝나자마자 재실행하지 않음).
        // after_run보다 먼저 기록해야, 다른 도구가 이어받을 때 지운 기록이 되살아나지 않는다
        self.dedupe.mark(&key, Instant::now());
        self.after_run(outcome.as_ref(), &eng, &key);
        Step::Ran {
            next: Duration::from_secs(AFTER_RUN_SECS).min(self.interval()),
            outcome,
        }
    }

    /// 실행 후보 (설정 명령 → 대신 실행 CLI). 설정 명령의 실행 파일이 없으면 그 도구는 1시간 건너뜀
    fn engines(&self) -> Vec<Engine> {
        let role = self.role;
        let config_dir = self.env.work_root.parent().map(|p| p.to_path_buf()).unwrap_or_default();
        let installed = |c: Cli| resolve_program(c.name()).is_ok();
        let list = engine::plan(role, &self.rc, &config_dir, &installed);
        if self.rc.fallback && list.len() > 1 {
            let first = &list[0];
            let missing = first.command.first().map(|p| resolve_program(p).is_err()).unwrap_or(true);
            if missing && engine::held(&first.key(role)).is_none() {
                engine::hold(&first.key(role), 3600, "이 PC에 설치되어 있지 않음");
            }
        }
        list
    }

    /// 이 실행이 그림을 맡을 수 있는 업무인가 (맞으면 업무 번호)
    fn picture_job(&self, work: &Work) -> Option<u64> {
        match work {
            Work::Item { scope, id, .. } if scope == "job" && self.role != Role::Pickle => u64::try_from(*id).ok(),
            _ => None,
        }
    }

    fn child_spec(&self, work: &Work, eng: &Engine, tag: &str) -> Result<ChildSpec, String> {
        let mut prompt = build_prompt(self.role, work);
        if self.picture_job(work).is_some() {
            prompt.push_str(&pictures::note(eng.cli, tag));
        }
        if eng.substitute(self.role) {
            prompt.push_str(&crate::prompt::substitute_note(self.role, &eng.label()));
        }
        let (scope, id, action) = match work {
            Work::Item { scope, id, action } => {
                (scope.clone(), id.to_string(), action.clone().unwrap_or_default())
            }
            Work::Guidance { .. } => ("guidance".into(), String::new(), String::new()),
            Work::General { action } => (String::new(), String::new(), action.clone().unwrap_or_default()),
            Work::Idle => (String::new(), String::new(), String::new()),
        };
        let vars = Vars {
            prompt: if self.rc.stdin_prompt {
                String::new()
            } else {
                prompt.clone()
            },
            role: self.role.as_str().into(),
            scope,
            id,
            action,
        };
        // codex 하위 셸이 IEUM_* 환경 변수(역할 MCP 키)를 보지 못하게 (실행 때만, 설정은 그대로)
        let command = engine::fit_codex(eng.command.clone(), self.role, &self.env.origin)?;
        let command = clis::apply_codex_relay_env(&apply_codex_env_guard(&command), self.role, &self.env.origin);
        let (prog, args) = build_argv(&command, &vars)?;
        let program = resolve_program(&prog)?;
        let cwd = self
            .rc
            .workdir
            .clone()
            .unwrap_or_else(|| self.env.work_root.join(self.role.as_str()));
        std::fs::create_dir_all(&cwd)
            .map_err(|e| format!("실행 폴더 생성 실패 {}: {e}", cwd.display()))?;
        // Antigravity: 실행 폴더 .agents/mcp_config.json에 이 역할 MCP 중계(ieum-connect mcp-stdio <역할>)
        if eng.cli == Some(Cli::Antigravity) {
            let exe = crate::mcpstdio::proxy_exe().map_err(|e| format!("MCP 중계 프로그램: {e}"))?;
            if clis::agy_workspace_upsert(&cwd, self.role, &exe, &self.env.origin)? {
                self.log(&format!("Antigravity 작업 폴더에 {} 연결함", Cli::Antigravity.mcp_server_name(self.role)));
            }
        }
        // 이 역할의 MCP 키(있으면)만 IEUM_<역할>_MCP_KEY로 자식 환경에 넣는다. 값은 로그에 남기지 않는다.
        let mut env_set = Vec::new();
        match self.env.secrets.get_kind(self.role, KeyKind::Mcp) {
            Ok(Some(k)) => env_set.push((mcp_env_var(self.role), k)),
            Ok(None) => {}
            Err(e) => self.log(&format!("MCP 키 읽기 실패: {e} · 키 없이 실행")),
        }
        if let Some(cli) = eng.cli {
            env_set.extend(cli.run_env().iter().map(|(k, v)| (k.to_string(), v.to_string())));
        }
        Ok(ChildSpec {
            program,
            args,
            cwd,
            stdin: self.rc.stdin_prompt.then_some(prompt),
            // 다른 역할의 MCP 키는 이 역할 에이전트에 넘기지 않는다
            env_remove: foreign_mcp_key_vars(
                self.role.as_str(),
                std::env::vars_os().filter_map(|(k, _)| k.into_string().ok()),
            ),
            env_set: SecretEnv(env_set),
        }
        .sanitize_for_batch())
    }

    fn execute(&self, work: &Work, eng: &Engine) -> Option<ChildOutcome> {
        let role = self.role;
        let target = work.describe();
        // 대신 실행하는 CLI가 이 역할 MCP 서버를 쓰게 준비 (키는 환경 변수 참조만)
        let mut eng = eng.clone();
        // Antigravity·Grok·Muse는 원래 명령이어도 실행 때마다 MCP 등록을 확인
        if let Some(cli) = eng.cli.filter(|c| !eng.primary || c.registers_at_run()) {
            let config_dir = self.env.work_root.parent().map(|p| p.to_path_buf()).unwrap_or_default();
            match engine::prepare(cli, role, &self.env.origin, &config_dir, &eng.command) {
                Ok((command, added)) => {
                    eng.command = command;
                    if added {
                        self.log(&format!("실행 준비 · {} {} 연결함", cli.name(), cli.mcp_server_name(role)));
                    }
                }
                Err(e) => {
                    let why = format!("MCP 등록 실패 · {e}");
                    self.log(&format!("실행 도구 {} 보류 · {why}", eng.label()));
                    engine::hold(&eng.key(role), 6 * 3600, &why);
                    return None;
                }
            }
        }
        let shown = if eng.substitute(role) { format!("{} · 대신 실행", eng.label()) } else { eng.label() };
        self.control.set_engine(role, eng.cli.map(|c| c.name()).unwrap_or("custom"));
        self.env.state.update(role, |s| s.engine = Some(shown.clone()));
        let eng = &eng;
        let (tag, since) = (pictures::tag(), SystemTime::now() - Duration::from_secs(2));
        let spec = match self.child_spec(work, eng, &tag) {
            Ok(s) => s,
            Err(e) => {
                let msg = format!("실행 준비 실패: {e}");
                self.log(&msg);
                self.env.state.update(role, |s| {
                    s.last_run_at = Some(now_kst());
                    s.last_run_target = Some(target.clone());
                    s.last_run_result = Some("실행 실패".into());
                    s.last_error = Some(msg.clone());
                });
                return None;
            }
        };
        self.log(&format!(
            "실행: {target} · {} (제한 {}초){}",
            spec.program.display(),
            self.rc.timeout_seconds,
            if eng.substitute(role) && !eng.primary { format!(" · 대신 실행 {}", eng.label()) } else { String::new() }
        ));
        self.env.state.set_busy(role, true);
        let res = run_child_limit(
            &spec,
            Duration::from_secs(self.rc.timeout_seconds),
            &self.env.shutdown,
            OUTPUT_CAPTURE_BYTES,
        )
        .map(|mut out| {
            // 비서가 만든 그림이 있으면 그 비서의 칸에 올린 뒤, 출력은 끝부분만 남긴다
            if let (Some(job), Some((_, key))) = (self.picture_job(work), spec.env_set.0.iter().find(|(k, _)| *k == mcp_env_var(role))) {
                for line in pictures::carry(&self.env.origin, role, job, key, eng.cli, &out, &tag, since) {
                    self.log(&line);
                }
            }
            out.stdout = truncate_chars(&out.stdout, OUTPUT_LOG_CHARS);
            out.stderr = truncate_chars(&out.stderr, OUTPUT_LOG_CHARS);
            out
        });
        self.env.state.set_busy(role, false);
        if is_gemini(&spec.program) {
            // Gemini가 설정을 다시 저장하며 헤더의 ${IEUM_…} 참조를 실제 키로 풀어 쓴 경우 되돌린다
            let injected: Vec<(Role, &str)> = spec.env_set.0.iter().map(|(_, v)| (role, v.as_str())).collect();
            match crate::mcpreg::scrub_gemini_settings(&crate::mcpreg::gemini_settings_path(), &injected) {
                Ok(0) => {}
                Ok(n) => self.log(&format!("Gemini 설정에 풀려 저장된 MCP 키 {n}개를 환경 변수 참조로 되돌림")),
                Err(e) => self.log(&format!("Gemini 설정 점검 실패: {e}")),
            }
        }
        match res {
            Ok(out) => {
                let verdict = if out.timed_out {
                    format!("시간 초과({}초)로 강제 종료", self.rc.timeout_seconds)
                } else if out.interrupted {
                    "종료 요청으로 중단".to_string()
                } else if out.success {
                    "완료".to_string()
                } else {
                    out.exit_code.map(|c| format!("실패(코드 {c})")).unwrap_or_else(|| "실패(강제 종료)".into())
                };
                // 출력 전체는 남기지 않는다: 결과 한 줄 + 실패일 때만 끝 400자(키 가림)
                self.log(&format!(
                    "결과: {target} · {verdict} · {}초 · 종료 코드 {}",
                    out.elapsed.as_secs(),
                    out.exit_code.map(|c| c.to_string()).unwrap_or_else(|| "-".into())
                ));
                if !out.success {
                    let tail = error_excerpt(&out.stderr, &out.stdout, ERROR_EXCERPT_CHARS);
                    if !tail.is_empty() {
                        self.log(&format!("오류 출력 끝부분: {tail}"));
                    }
                }
                self.env.state.update(role, |s| {
                    s.last_run_at = Some(now_kst());
                    s.last_run_target = Some(target.clone());
                    s.last_run_result = Some(verdict.clone());
                    if out.success {
                        s.last_error = None;
                    } else {
                        s.last_error = Some(verdict.clone());
                    }
                });
                Some(out)
            }
            Err(e) => {
                self.log(&format!("실행 실패: {e}"));
                self.env.state.update(role, |s| {
                    s.last_run_at = Some(now_kst());
                    s.last_run_target = Some(target.clone());
                    s.last_run_result = Some("실행 실패".into());
                    s.last_error = Some(e.clone());
                });
                None
            }
        }
    }

    /// 종료 요청 또는 중지 사유가 생길 때까지 반복
    pub fn run_loop(mut self) {
        let role = self.role;
        self.env.state.update(role, |s| {
            s.stopped = None;
            s.hold = None;
        });
        self.log("시작");
        let mut paused_logged = false;
        loop {
            if self.env.shutdown.load(Ordering::SeqCst) {
                break;
            }
            // 협업실이 연결을 해제했거나 키가 거부됨
            if let Some(why) = self.control.halted(role) {
                self.stop(why);
                return;
            }
            // 협업실 요청으로 일시 중지: 조회하지 않고 기다림
            if self.control.is_paused(role) {
                if !paused_logged {
                    self.log("협업실 요청으로 일시 중지");
                    paused_logged = true;
                }
                if self.sleep_ctl(Duration::from_secs(5)) {
                    break;
                }
                continue;
            }
            if paused_logged {
                self.log("협업실 요청으로 다시 시작");
                paused_logged = false;
            }
            // 곧 조회하므로 쌓인 지금 확인 요청은 비운다 (다시 시작 직후 두 번 조회하지 않게)
            self.control.take_check(role);
            let step = self.step();
            self.control.mark_report_due();
            match step.wait() {
                None => {
                    // 키 오류: 유예 시간 안에 새 키가 저장되면 이어서 실행
                    match self.rejected_key.take() {
                        Some(fp) if self.wait_new_key(fp) => {
                            self.log("새 조회 키 감지 · 다시 시작");
                            self.env.state.update(role, |s| {
                                s.stopped = None;
                                s.last_error = None;
                            });
                            self.backoff.reset();
                            continue;
                        }
                        _ => return,
                    }
                }
                Some(d) => {
                    if self.sleep_ctl(d) {
                        break;
                    }
                }
            }
        }
        self.log("종료");
    }
}

impl RoleWorker {
    /// 대기. 종료 요청이면 true. 협업실의 지금 확인·일시 중지·연결 해제 요청이 오면 일찍 깬다(false).
    fn sleep_ctl(&self, d: Duration) -> bool {
        let end = Instant::now() + d;
        let paused = self.control.is_paused(self.role);
        let lined = self.control.line_on();
        loop {
            if self.env.shutdown.load(Ordering::SeqCst) {
                return true;
            }
            if self.control.take_check(self.role) {
                if paused {
                    // 일시 중지 중에는 조회하지 않음 (다시 시작 때 확인)
                    continue;
                }
                self.checked.set(true);
                return false;
            }
            if self.control.halted(self.role).is_some() || self.control.is_paused(self.role) != paused {
                return false;
            }
            // 잠자는 연결이 붙거나 끊김: 기다리던 간격이 달라지므로 한 번 조회해 새 간격을 받는다
            if !paused && self.control.line_on() != lined {
                return false;
            }
            let now = Instant::now();
            if now >= end {
                return false;
            }
            std::thread::sleep((end - now).min(Duration::from_millis(250)));
        }
    }

    /// 키 저장소에 `rejected`와 다른 키가 들어올 때까지 최대 key_grace 동안 기다린다.
    fn wait_new_key(&self, rejected: u64) -> bool {
        let until = Instant::now() + self.key_grace;
        loop {
            if let Ok(Some(k)) = self.env.secrets.get(self.role) {
                if key_fingerprint(&k) != rejected {
                    return true;
                }
            }
            if Instant::now() >= until {
                return false;
            }
            if sleep_interruptible(Duration::from_millis(500), &self.env.shutdown) {
                return false;
            }
        }
    }
}

fn is_gemini(program: &std::path::Path) -> bool {
    program
        .file_stem()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("gemini"))
        .unwrap_or(false)
}

/// 종료 요청을 확인하며 잠들기. 종료 요청이 오면 true.
pub fn sleep_interruptible(d: Duration, shutdown: &AtomicBool) -> bool {
    let end = Instant::now() + d;
    loop {
        if shutdown.load(Ordering::SeqCst) {
            return true;
        }
        let now = Instant::now();
        if now >= end {
            return false;
        }
        std::thread::sleep((end - now).min(Duration::from_millis(500)));
    }
}
