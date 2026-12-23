//! 설정 마법사 (`ieum-connect setup`, 또는 exe 더블클릭).
//! ① 주소 ② CLI 확인 ③ 역할·CLI 선택(없는 CLI 설치·로그인 제안) ④ 설정 저장 ⑤ 코드 연결 ⑥ MCP 등록 ⑦ 연결 확인 ⑧ 자동 실행 ⑨ 요약
//! 모든 단계는 다시 실행해도 안전하다(이미 된 것은 건너뜀, 사용자 값 유지).
//! 전역 설치(npm·winget)와 로그인 창은 항목마다 동의를 받은 뒤에만 실행한다(--yes면 자동 동의, 로그인 창은 열지 않음).

use crate::api::{Client, Endpoint, PollError};
use crate::clis::{self, cli_of_command, default_cli, first_cli, Cli, Detected};
use crate::gate;
use crate::config::{self, Role, DEFAULT_ORIGIN};
use crate::install::{self, Ask, InstallHooks, InstallResult};
use crate::mcpreg::{self, Entry};
use crate::merge::{self, RolePlan};
use crate::pair::{self, StartRequest, StartResponse};
use crate::secrets::{KeyKind, SecretStore};
use std::collections::BTreeMap;
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 마법사 옵션
#[derive(Debug, Clone)]
pub struct SetupOptions {
    pub config_path: PathBuf,
    pub origin: Option<String>,
    pub roles: Option<Vec<Role>>,
    /// 묻지 않고 기본값으로 진행
    pub yes: bool,
    /// yes여도 로그인이 필요하면 로그인 창을 연다 (사람이 보고 있는 창 화면)
    pub open_login: bool,
    pub skip_autostart: bool,
    /// 역할별 실행 도구 지정 (창 화면에서 고른 값). 비어 있으면 기존 설정·기본값
    pub cli: BTreeMap<Role, Cli>,
}

/// 설치 진행 신호 (창 화면 갱신용). 키 값은 절대 담지 않는다.
#[derive(Debug, Clone, PartialEq, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SetupEvent {
    /// 단계 시작 (1~9)
    Step { n: u8, title: String },
    /// 실행 도구 준비 중 (설치·로그인)
    Prepare { text: String },
    /// 확인 코드 표시
    PairCode { code: String, expires_in: u64 },
    /// 확인 코드 만료·시간 초과
    PairExpired,
    /// 역할별 연결 확인 결과
    Role { role: Role, ok: bool, detail: String },
    /// 끝 (ok: 모든 역할 연결 확인)
    Done { ok: bool },
}

impl serde::Serialize for Role {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_str(self.as_str())
    }
}

fn no_events(_: SetupEvent) {}
fn not_cancelled() -> bool {
    false
}

/// 바깥 세계와의 접점 (시험에서 바꿔 끼움)
pub struct SetupEnv<'a> {
    pub secrets: &'a dyn SecretStore,
    pub path_dirs: Vec<PathBuf>,
    pub pathext: String,
    pub claude_json: PathBuf,
    pub gemini_settings: PathBuf,
    pub grok_config: PathBuf,
    pub muse_settings: PathBuf,
    pub host: String,
    pub open_url: &'a dyn Fn(&str),
    pub autostart: &'a dyn Fn() -> Result<String, String>,
    pub start_tray: &'a dyn Fn() -> Result<String, String>,
    /// 승인 대기 최대 시간 (None = 서버 만료 시간)
    pub pair_wait: Option<Duration>,
    /// CLI 설치·로그인 (시험에서는 가짜 npm/winget·로그인 창)
    pub install: InstallHooks<'a>,
    /// 사이트 출입 열쇠(ChatGPT Sites)를 화면에 보이지 않게 묻기. None이면 물을 수 없음(창·자동 실행)
    pub ask_site_key: &'a dyn Fn() -> Option<String>,
    /// 사이트 출입 열쇠를 저장할 곳
    pub site_slots: &'a dyn gate::Slots,
    /// 진행 신호 받기 (콘솔은 무시)
    pub events: &'a dyn Fn(SetupEvent),
    /// 참이면 다음 단계 전·승인 대기 중에 멈춤 (창을 닫았을 때)
    pub cancelled: &'a dyn Fn() -> bool,
}

impl<'a> SetupEnv<'a> {
    /// 현재 프로세스 환경(PATH, PATHEXT, 홈 폴더) 기준
    pub fn from_process(
        secrets: &'a dyn SecretStore,
        open_url: &'a dyn Fn(&str),
        autostart: &'a dyn Fn() -> Result<String, String>,
        start_tray: &'a dyn Fn() -> Result<String, String>,
    ) -> Self {
        SetupEnv {
            secrets,
            path_dirs: clis::process_path_dirs(),
            pathext: std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()),
            claude_json: mcpreg::claude_json_path(),
            gemini_settings: mcpreg::gemini_settings_path(),
            grok_config: mcpreg::grok_config_path(),
            muse_settings: mcpreg::muse_settings_path(),
            host: pair::host_name(),
            open_url,
            autostart,
            start_tray,
            pair_wait: None,
            install: InstallHooks::from_process(),
            ask_site_key: &no_site_key,
            site_slots: &gate::KeyringSlots,
            events: &no_events,
            cancelled: &not_cancelled,
        }
    }
}

/// PC 연결 도구 기본 정책 한 줄 (마법사 첫 화면)
pub const OPTIONAL_NOTICE: &str = "PC 연결 도구는 선택 사항입니다 · PC 없이도 협업실의 앱 연결로 사용할 수 있습니다";

/// 입출력
pub struct Io<'a> {
    pub out: &'a mut dyn Write,
    pub input: &'a mut dyn BufRead,
}

/// 역할별 결과
#[derive(Debug, Clone)]
pub struct RoleResult {
    pub role: Role,
    pub cli: Cli,
    pub mcp: Entry,
    pub mcp_key: bool,
    pub check_ok: bool,
    pub check: String,
}

#[derive(Debug, Clone, Default)]
pub struct SetupReport {
    pub origin: String,
    pub roles: Vec<RoleResult>,
    pub warnings: Vec<String>,
}

impl SetupReport {
    pub fn ok(&self) -> bool {
        !self.roles.is_empty() && self.roles.iter().all(|r| r.check_ok)
    }
}

macro_rules! say {
    ($io:expr) => {{ let _ = writeln!($io.out); }};
    ($io:expr, $($t:tt)*) => {{ let _ = writeln!($io.out, $($t)*); }};
}

fn ask(io: &mut Io, yes: bool, prompt: &str, default: &str) -> String {
    if yes {
        let _ = writeln!(io.out, "{prompt}{default}  (자동)");
        return default.to_string();
    }
    let _ = write!(io.out, "{prompt}");
    let _ = io.out.flush();
    let mut line = String::new();
    match io.input.read_line(&mut line) {
        Ok(0) | Err(_) => default.to_string(),
        Ok(_) => {
            let t = line.trim();
            if t.is_empty() {
                default.to_string()
            } else {
                t.to_string()
            }
        }
    }
}

fn step(io: &mut Io, n: &str, title: &str) {
    say!(io);
    say!(io, "{n} {title}");
}

/// 역할 목록 해석: "dots,duet", "닷츠 듀엣", "전체"/"all"
pub fn parse_roles(s: &str) -> Result<Vec<Role>, String> {
    let t = s.trim();
    if t.eq_ignore_ascii_case("all") || t == "전체" {
        return Ok(Role::ALL.to_vec());
    }
    let mut out = Vec::new();
    for part in t.split([',', ' ', ';']).map(str::trim).filter(|p| !p.is_empty()) {
        let r = match part {
            "피클" => Role::Pickle,
            "듀엣" => Role::Duet,
            "뮤즈" => Role::Muse,
            "닷츠" => Role::Dots,
            other => Role::parse(other)?,
        };
        if !out.contains(&r) {
            out.push(r);
        }
    }
    if out.is_empty() {
        return Err("역할을 하나 이상 고르세요 (예: dots,duet)".into());
    }
    Ok(out)
}

/// `--cli` 값 하나: 역할=CLI (예: dots=codex)
pub fn parse_cli_choice(s: &str) -> Result<(Role, Cli), String> {
    let (r, c) = s.split_once('=').ok_or_else(|| "역할=CLI 형식으로 적으세요 (예: dots=codex)".to_string())?;
    let cli = Cli::parse(c.trim()).ok_or_else(|| format!("알 수 없는 CLI: {c} (claude·codex·agy·gemini·grok·muse)"))?;
    Ok((Role::parse(r.trim())?, cli))
}

/// 묻기 전에 골라 두는 비서: 이 PC에서 쓰던 비서, 없으면 피클을 뺀 모두.
/// 피클은 앱에서 일하는 것이 기본이라, 협업실에서 PC에 맡긴 때만 골라 둔다.
pub fn default_roles(existing: &[(Role, bool, Option<Vec<String>>)], pickle_on_pc: bool) -> Vec<Role> {
    let used = used_roles(existing, pickle_on_pc);
    if used.is_empty() {
        return Role::ALL.into_iter().filter(|r| *r != Role::Pickle).collect();
    }
    used
}

/// 이 PC에 이미 연결해 쓰는 비서. 설치 창은 처음이면 아무도 고르지 않고 사용자가 하나를 고르게 한다.
pub fn used_roles(existing: &[(Role, bool, Option<Vec<String>>)], pickle_on_pc: bool) -> Vec<Role> {
    let on = |r: &Role| existing.iter().any(|(k, enabled, _)| k == r && *enabled);
    Role::ALL.into_iter().filter(|r| on(r) && (*r != Role::Pickle || pickle_on_pc)).collect()
}

/// 협업실에서 피클의 실행 방식을 PC로 골랐는지 (마지막 확인 때 받은 값)
pub fn pickle_on_pc(config_path: &Path) -> bool {
    crate::state::read_state(&crate::config::sibling(config_path, crate::state::STATE_FILE))
        .unwrap_or_default()
        .roles
        .get(Role::Pickle.as_str())
        .is_some_and(|r| r.runner.as_deref() == Some("pc"))
}

fn roles_text(roles: &[Role]) -> String {
    roles.iter().map(|r| r.as_str()).collect::<Vec<_>>().join(",")
}

/// 사용자 환경 변수로 이미 IEUM_<역할>_MCP_KEY를 두고 쓰는 경우 (예전 설치 방식)
fn env_has_mcp_key(role: Role) -> bool {
    std::env::var_os(crate::secrets::mcp_env_var(role))
        .map(|v| !v.is_empty())
        .unwrap_or(false)
}

/// 코드 연결 묶음. 승인 때 MCP 키를 새로 받으면 그 역할의 이전 MCP 키가 바뀌므로,
/// MCP 키가 꼭 필요한 역할만 mcp=true로 묶고 조회 키만 필요한 역할(OAuth 등록·직접 넣은 키·
/// 이미 키 있음)은 mcp=false로 따로 연결한다.
/// 입력: (역할, MCP 키 필요) → 출력: [(역할들, mcp)]
/// 예: [(dots,true),(duet,false)] → [([dots],true), ([duet],false)]
pub fn pair_rounds(need: &[(Role, bool)]) -> Vec<(Vec<Role>, bool)> {
    let pick = |want: bool| -> Vec<Role> { need.iter().filter(|(_, m)| *m == want).map(|(r, _)| *r).collect() };
    let mut out = Vec::new();
    for want in [true, false] {
        let roles = pick(want);
        if !roles.is_empty() {
            out.push((roles, want));
        }
    }
    out
}

/// CLI 보조 명령 실행 (60초 제한)
fn run_cli(path: &Path, args: &[String]) -> Result<(bool, String, String), String> {
    crate::command::run_capture(path, args, Duration::from_secs(60))
}

fn codex_list(path: &Path) -> Result<String, String> {
    let (ok, out, err) = run_cli(path, &["mcp".into(), "list".into(), "--json".into()])?;
    if ok && mcpreg::codex_names(&out).is_some() {
        Ok(out)
    } else {
        Err(format!("codex mcp list 실패: {}", first_line(&err)))
    }
}

/// ② CLI 표
fn print_cli_table(io: &mut Io, detected: &[(Cli, Detected)]) {
    say!(io, "  {:<8} {:<6} {:<12} 위치", "CLI", "상태", "버전");
    for (cli, d) in detected {
        let (state, place) = match (&d.path, d.ps1_only) {
            (Some(p), _) => ("있음", p.display().to_string()),
            (None, true) => ("사용불가", format!(".ps1만 있음 → 다시 설치: {}", cli.install_hint())),
            (None, false) => ("없음", format!("설치: {}", cli.install_hint())),
        };
        say!(
            io,
            "  {:<8} {:<6} {:<12} {place}",
            cli.name(),
            state,
            d.version.as_deref().unwrap_or("-")
        );
    }
}

fn available_of(detected: &[(Cli, Detected)]) -> Vec<Cli> {
    detected.iter().filter(|(_, d)| d.available()).map(|(c, _)| *c).collect()
}

fn first_line(s: &str) -> String {
    s.lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with("WARNING"))
        .unwrap_or("")
        .chars()
        .take(160)
        .collect()
}

/// 마법사 실행
pub fn run_setup(opts: &SetupOptions, env: &SetupEnv, io: &mut Io) -> Result<SetupReport, String> {
    let r = run_steps(opts, env, io);
    (env.events)(SetupEvent::Done { ok: r.as_ref().map(|r| r.ok()).unwrap_or(false) });
    r
}

/// 단계 시작: 취소됐으면 멈추고, 아니면 제목 출력과 진행 신호
fn begin(io: &mut Io, env: &SetupEnv, n: u8, title: &str) -> Result<(), String> {
    if (env.cancelled)() {
        return Err(pair::PAIR_CANCELLED.into());
    }
    announce(io, env, n, title);
    Ok(())
}

fn announce(io: &mut Io, env: &SetupEnv, n: u8, title: &str) {
    const MARK: [&str; 9] = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨"];
    step(io, MARK[(n - 1) as usize], title);
    (env.events)(SetupEvent::Step { n, title: title.to_string() });
}

fn no_site_key() -> Option<String> {
    None
}

/// ChatGPT Sites 협업실: 문을 지날 열쇠가 있는지 확인하고, 없으면 물어서 저장한다
fn site_gate(env: &SetupEnv, io: &mut Io, origin: &str) -> Result<(), String> {
    let Err(mut why) = gate::check(origin) else {
        say!(io, "  사이트 출입 열쇠 확인됨");
        return Ok(());
    };
    for _ in 0..3 {
        if !why.starts_with(gate::BLOCKED_PREFIX) {
            return Err(why);
        }
        say!(io, "  이 협업실은 ChatGPT Sites에 있어 사이트 출입 열쇠가 필요합니다");
        say!(io, "  1) ChatGPT에 아래 문구를 붙여 넣어 열쇠를 받으세요");
        say!(io, "     {}", gate::ask_phrase(origin));
        say!(io, "  2) 받은 열쇠를 여기에 붙여 넣으세요 (화면에 표시되지 않음, Windows 자격 증명 관리자에만 저장)");
        let Some(key) = (env.ask_site_key)() else { return Err(why) };
        match gate::save_checked(env.site_slots, origin, &key) {
            Ok(()) => {
                say!(io, "  사이트 출입 열쇠를 저장했습니다");
                return Ok(());
            }
            Err(e) => say!(io, "  {e}"),
        }
        why = gate::BLOCKED_MSG.into();
    }
    Err(why)
}

fn save_config(io: &mut Io, path: &Path, before: Option<&str>, text: &str) -> Result<(), String> {
    match merge::write_with_backup(path, text)? {
        Some(b) => say!(io, "  저장: {} (이전 설정 백업: {})", path.display(), b.display()),
        None if before == Some(text) => say!(io, "  변경 없음: {}", path.display()),
        None => say!(io, "  저장: {}", path.display()),
    }
    Ok(())
}

/// 협업실을 옮길 때: 이 도구가 앞 협업실용으로 넣은 등록을 모두 지운다. 대신 실행할 때 쓰는 등록도 함께 지워야
/// 새 협업실에서 막히지 않는다. 사용자가 직접 넣은 주소와 키는 그대로 둔다. (지운 것은 실행할 때 새 주소로 다시 들어간다)
/// 돌려주는 값은 지우지 못한 곳의 이유
fn forget_room(io: &mut Io, env: &SetupEnv, old: &str, codex: Option<(&Path, &str)>, claude: Option<(&Path, &serde_json::Value)>, gemini: Option<&mut serde_json::Value>) -> Vec<String> {
    let mut remove = |cli: Cli, path: &Path, ours: &dyn Fn(Role) -> bool| {
        for role in Role::ALL.into_iter().filter(|r| ours(*r)) {
            say!(io, "  {:<7} {cli} {}: 앞 협업실 등록을 지움", role.as_str(), cli.mcp_server_name(role));
            let _ = run_cli(path, &mcpreg::remove_args(cli, role));
        }
    };
    if let Some((path, list)) = codex {
        remove(Cli::Codex, path, &|r| mcpreg::classify_codex(list, r, old) == Entry::EnvRef);
    }
    if let Some((path, json)) = claude {
        remove(Cli::Claude, path, &|r| mcpreg::classify_claude(json, r, old) == Entry::EnvRef);
    }
    let grok = std::fs::read_to_string(&env.grok_config).map_or(Ok(None), |t| mcpreg::grok_forget(&t, old)).and_then(|new| match new {
        Some(t) => merge::write_with_backup(&env.grok_config, &t).map(|_| ()),
        None => Ok(()),
    });
    let muse = mcpreg::read_json_file(&env.muse_settings).and_then(|mut v| match mcpreg::json_forget(&mut v, Cli::Muse, old) {
        true => mcpreg::write_json_with_backup(&env.muse_settings, &v).map(|_| ()),
        false => Ok(()),
    });
    let gemini = match gemini.and_then(|v| mcpreg::json_forget(v, Cli::Gemini, old).then_some(v)) {
        Some(v) => mcpreg::write_json_with_backup(&env.gemini_settings, v).map(|_| ()),
        None => Ok(()),
    };
    [grok, muse, gemini].into_iter().filter_map(Result::err).collect()
}

fn run_steps(opts: &SetupOptions, env: &SetupEnv, io: &mut Io) -> Result<SetupReport, String> {
    let mut report = SetupReport::default();
    let cfg_path = &opts.config_path;
    let cfg_dir = cfg_path.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
    let existing_text = std::fs::read_to_string(cfg_path).ok();

    say!(io, "==============================================");
    say!(io, " 이음 PC 연결 도구 설정 마법사 (v{})", env!("CARGO_PKG_VERSION"));
    say!(io, "==============================================");
    say!(io, "{OPTIONAL_NOTICE}");
    say!(io, "설정 파일: {}", cfg_path.display());

    // ① 주소
    begin(io, env, 1, "협업실 주소")?;
    let existing_origin = existing_text.as_deref().and_then(merge::read_origin);
    let default_origin = opts
        .origin
        .clone()
        .or(existing_origin.clone())
        .or_else(|| std::env::var_os("USERPROFILE").and_then(|h| crate::update::installed_room(Path::new(&h))))
        .or_else(|| Some(DEFAULT_ORIGIN.to_string()))
        // 주소를 모르면 기본값 없이 묻는다
        .filter(|o| !o.ends_with(".invalid"))
        .unwrap_or_default();
    let origin = if let Some(o) = &opts.origin {
        config::validate_origin(o)?
    } else {
        let mut tries = 0;
        loop {
            let question = if default_origin.is_empty() {
                "  협업실을 연 브라우저의 주소를 붙여 넣으세요: ".to_string()
            } else {
                format!("  주소 [Enter={default_origin}]: ")
            };
            let input = ask(io, opts.yes, &question, &default_origin);
            let cleaned = config::validate_origin(&input).or_else(|e| crate::update::origin_from(&input).ok_or(e));
            match cleaned {
                Ok(o) => break o,
                Err(e) => {
                    say!(io, "  {e}");
                    tries += 1;
                    if opts.yes || tries >= 5 {
                        return Err(e);
                    }
                }
            }
        }
    };
    say!(io, "  → {origin}");
    report.origin = origin.clone();
    if gate::gated(&origin) {
        site_gate(env, io, &origin)?;
    }

    // ② CLI 확인
    begin(io, env, 2, "AI 에이전트 CLI 확인 (claude · codex · agy · gemini · grok · muse)")?;
    let gemini_dir = env.gemini_settings.parent().map(Path::to_path_buf).unwrap_or_default();
    let mut tools = env.install.tool_env(env.path_dirs.clone(), env.pathext.clone(), gemini_dir);
    let mut detected = clis::detect_all(&tools.path_dirs, &tools.pathext);
    print_cli_table(io, &detected);
    let mut available = available_of(&detected);
    if available.is_empty() {
        say!(io, "  설치된 AI CLI가 없습니다 → 역할을 고르면 필요한 CLI 설치를 도와드립니다");
    }

    // ③ 역할·CLI 선택 (역할 기본 CLI가 없으면 설치 제안, 거절하면 설치된 다른 CLI로)
    begin(io, env, 3, "역할과 CLI 선택")?;
    let existing_roles = existing_text.as_deref().map(merge::read_roles).unwrap_or_default();
    let roles: Vec<Role> = match &opts.roles {
        Some(r) => r.clone(),
        None => {
            let def = roles_text(&default_roles(&existing_roles, pickle_on_pc(cfg_path)));
            let mut tries = 0;
            loop {
                let s = ask(
                    io,
                    opts.yes,
                    &format!("  사용할 역할 (예: dots,duet) [Enter={def}]: "),
                    &def,
                );
                match parse_roles(&s) {
                    Ok(r) => break r,
                    Err(e) => {
                        say!(io, "  {e}");
                        tries += 1;
                        if tries >= 5 {
                            return Err(e);
                        }
                    }
                }
            }
        }
    };
    let mut offered: Vec<Cli> = Vec::new(); // 이미 설치를 제안한 CLI (거절·실패 포함, 다시 묻지 않음)
    let mut fresh: Vec<Cli> = Vec::new(); // 이번에 새로 설치한 CLI
    let mut choices: Vec<(Role, Cli, bool)> = Vec::new(); // (역할, CLI, 기존 명령 유지)
    for &role in &roles {
        let current = existing_roles
            .iter()
            .find(|(r, _, _)| *r == role)
            .and_then(|(_, _, c)| c.as_deref().and_then(cli_of_command))
            .filter(|c| available.contains(c));
        let picked = opts.cli.get(&role).copied();
        let current = match picked {
            Some(p) if current != Some(p) => None,
            _ => current,
        };
        let want = picked.unwrap_or_else(|| first_cli(role, |c| available.contains(&c)));
        if current.is_none() && !available.contains(&want) && !offered.contains(&want) {
            offered.push(want);
            say!(io, "  {}({role}) 기본 CLI: {}", role.label(), want.product());
            (env.events)(SetupEvent::Prepare { text: format!("{} 설치 중… 몇 분 걸릴 수 있습니다", want.product()) });
            let result = {
                let mut a = Ask { out: &mut *io.out, input: &mut *io.input, yes: opts.yes };
                install::ensure_cli(want, &mut tools, &mut a)
            };
            match result {
                InstallResult::Present(_) | InstallResult::Installed(_) => {
                    fresh.push(want);
                    detected = clis::detect_all(&tools.path_dirs, &tools.pathext);
                    available = available_of(&detected);
                }
                InstallResult::Declined => {}
                InstallResult::Failed(m) => report.warnings.push(format!("{} 설치 실패: {m}", want.name())),
            }
        }
        let Some(def) = current
            .or_else(|| picked.filter(|p| available.contains(p)))
            .or_else(|| default_cli(role, &available))
        else {
            say!(io, "  {}({role}): 쓸 수 있는 CLI가 없어 건너뜀 → ieum-connect cli install {want}", role.label());
            continue;
        };
        if current.is_none() && def != want {
            say!(io, "  {}({role}): {}가 없어 설치된 {def}로 대신합니다 (다른 CLI를 원하면 입력)", role.label(), want.name());
        }
        let avail_text = available.iter().map(|c| c.name()).collect::<Vec<_>>().join("/");
        let keep_note = if current == Some(def) { " · 현재 설정 유지" } else { "" };
        let mut chosen = def;
        for _ in 0..3 {
            let s = ask(
                io,
                opts.yes,
                &format!("  {}({role}) CLI [Enter={def}{keep_note}] ({avail_text}): ", role.label()),
                def.name(),
            );
            match Cli::parse(&s).filter(|c| available.contains(c)) {
                Some(c) => {
                    chosen = c;
                    break;
                }
                None => say!(io, "  설치된 CLI 중에서 고르세요: {avail_text}"),
            }
        }
        choices.push((role, chosen, current == Some(chosen)));
    }
    if choices.is_empty() {
        return Err("설치된 AI CLI가 없습니다. 위 '설치:' 명령으로 하나 이상 설치한 뒤 다시 실행하세요 (또는 ieum-connect cli install codex)".into());
    }
    // 이미 있던 도구라도 Node.js가 빠졌으면 채운다 (있으면 아무것도 하지 않음)
    for cli in choices.iter().map(|c| c.1).collect::<std::collections::BTreeSet<_>>() {
        let mut a = Ask { out: &mut *io.out, input: &mut *io.input, yes: opts.yes };
        if let InstallResult::Failed(m) = install::ensure_cli(cli, &mut tools, &mut a) {
            report.warnings.push(format!("{} 준비 실패: {m}", cli.name()));
        }
    }
    let det = |c: Cli| -> Option<&Detected> { detected.iter().find(|(x, _)| *x == c).map(|(_, d)| d) };
    let cli_path = |c: Cli| -> Option<PathBuf> { det(c).and_then(|d| d.path.clone()) };
    // 로그인 확인 (필요하면 새 창에서 로그인)
    say!(io, "  로그인 확인");
    let mut used: Vec<Cli> = choices.iter().map(|c| c.1).collect();
    used.sort();
    used.dedup();
    let mut logins: BTreeMap<Cli, install::Login> = BTreeMap::new();
    for cli in used {
        if let Some(d) = det(cli) {
            if (env.cancelled)() {
                return Err(pair::PAIR_CANCELLED.into());
            }
            (env.events)(SetupEvent::Prepare { text: format!("{} 로그인 확인 중… 로그인 창이 열리면 로그인을 마치세요", cli.product()) });
            let mut a = Ask { out: &mut *io.out, input: &mut *io.input, yes: opts.yes };
            let state = install::finish_login(cli, d, &tools, &mut a, opts.open_login, fresh.contains(&cli));
            logins.insert(cli, state);
        }
    }

    // ④ 설정 저장
    begin(io, env, 4, "설정 저장")?;
    let mut plans = Vec::new();
    for &(role, cli, keep) in &choices {
        let command = if keep {
            None
        } else {
            Some(clis::template(cli, role, det(cli), &cfg_dir, &[]))
        };
        if cli == Cli::Gemini {
            let p = cfg_dir.join(clis::gemini_policy_file(role));
            merge::write_atomic(&p, &clis::gemini_policy_toml(role))?;
        }
        if cli == Cli::Antigravity {
            let p = cfg_dir.join(clis::agy_settings_file(role));
            merge::write_atomic(&p, &clis::agy_settings_json(role))?;
        }
        plans.push(RolePlan { role, command });
    }
    let merged = merge::merge_config(existing_text.as_deref(), &origin, &plans)?;
    // 다른 협업실에서 옮겨 오는 중이면 승인을 받은 뒤(⑤)에 저장한다. 그 전에 멈추면 앞 협업실이 그대로 동작한다
    let moving = existing_origin.as_deref().filter(|o| !o.trim().trim_end_matches('/').eq_ignore_ascii_case(&origin) && !o.ends_with(".invalid"));
    match moving {
        Some(old) => say!(io, "  승인을 받은 뒤에 저장합니다 (그때까지 앞 협업실 {old} 연결을 그대로 둡니다)"),
        None => save_config(io, cfg_path, existing_text.as_deref(), &merged)?,
    }
    for &(role, cli, keep) in &choices {
        say!(
            io,
            "  {:<7} {} → {cli}{}",
            role.as_str(),
            role.label(),
            if keep { " (기존 명령 유지)" } else { "" }
        );
    }
    if let Err(e) = config::parse_config(&merged) {
        let w = format!("설정 검증 경고: {e}");
        say!(io, "  {w}");
        report.warnings.push(w);
    }

    // MCP 등록 상태 파악 (⑤ MCP 키 필요 여부 판단에 씀)
    let codex_text: Option<Result<String, String>> = choices
        .iter()
        .any(|(_, c, _)| *c == Cli::Codex || moving.is_some())
        .then(|| cli_path(Cli::Codex).ok_or_else(|| "codex 없음".to_string()).and_then(|p| codex_list(&p)));
    let claude_json = mcpreg::read_json_file(&env.claude_json).unwrap_or_else(|_| serde_json::json!({}));
    let mut gemini_json = mcpreg::read_json_file(&env.gemini_settings);
    let inspect = |role: Role, cli: Cli, gem: &Result<serde_json::Value, String>, origin: &str| -> Entry {
        match cli {
            Cli::Codex => match &codex_text {
                Some(Ok(t)) => mcpreg::classify_codex(t, role, origin),
                Some(Err(e)) => Entry::Broken(e.clone()),
                None => Entry::Missing,
            },
            Cli::Claude => mcpreg::classify_claude(&claude_json, role, origin),
            // 실행 때마다 실행 폴더에 `ieum-connect mcp-stdio <역할>`로 등록 (키는 환경 변수로만)
            // Grok·Muse도 실행 때마다 사용자 설정에 참조만 등록 (engine::ensure_mcp)
            Cli::Antigravity | Cli::Grok | Cli::Muse => Entry::EnvRef,
            Cli::Gemini => match gem {
                Ok(v) => mcpreg::classify_gemini(v, role, origin),
                Err(e) => Entry::Broken(e.clone()),
            },
        }
    };
    let states: Vec<(Role, Cli, Entry)> = choices
        .iter()
        .map(|&(r, c, _)| {
            let now = inspect(r, c, &gemini_json, &origin);
            // 협업실을 옮길 때: 이 도구가 앞 협업실용으로 넣은 등록은 지우고 새로 넣는다(forget_room). 사용자가 직접 넣은 주소는 그대로 둔다
            let ours = matches!(now, Entry::Conflict(_)) && moving.is_some_and(|o| inspect(r, c, &gemini_json, o) == Entry::EnvRef);
            (r, c, if ours { Entry::Missing } else { now })
        })
        .collect();

    // ⑤ 코드 연결
    begin(io, env, 5, "협업실과 코드 연결")?;
    let client = Client::new(&origin);
    // (역할, MCP 키 필요). 조회 키만 필요한 역할은 MCP 키를 바꾸지 않도록 따로 연결
    let mut need: Vec<(Role, bool)> = Vec::new();
    for (role, _, entry) in &states {
        // 가진 키를 협업실이 받지 않음: 다른 협업실로 옮겼거나 키가 바뀜 → 함께 받은 MCP 키도 새로 받는다.
        // 옮길 때는 새 협업실이 이 키를 받는다고 답한 경우만 그대로 쓴다. 답이 없으면 승인부터 받는다
        let stored = env.secrets.get(*role).ok().flatten();
        let rejected = stored.as_ref().is_some_and(|k| match client.fetch(*role, Endpoint::Check, k) {
            Ok(_) | Err(PollError::RoleOff) => false,
            Err(PollError::Unauthorized(_)) | Err(PollError::RoleMismatch { .. }) => true,
            Err(_) => moving.is_some(),
        });
        let rest_needed = stored.is_none() || rejected;
        let has_key = matches!(env.secrets.get_kind(*role, KeyKind::Mcp), Ok(Some(_)))
            || env_has_mcp_key(*role);
        let mcp_needed = entry.needs_key() && (!has_key || rejected);
        if rest_needed || mcp_needed {
            need.push((*role, mcp_needed));
        }
    }
    let rounds = pair_rounds(&need);
    if rounds.is_empty() {
        say!(io, "  모든 역할이 이미 연결되어 있습니다 · 건너뜀");
    }
    if rounds.len() > 1 {
        say!(io, "  MCP 키가 필요한 역할과 조회 키만 필요한 역할을 나눠 확인 코드를 두 번 받습니다");
        say!(io, "  (조회 키만 받는 역할의 기존 MCP 키·OAuth 연결은 바꾸지 않음)");
    }
    // 새 협업실의 열쇠를 받는 순간 앞 협업실 열쇠는 없어지므로, 첫 승인 바로 뒤에 설정과 등록을 함께 옮긴다
    let mut waiting = moving;
    let mut new_mcp: Vec<Role> = Vec::new(); // 이번에 MCP 키를 새로 받은 역할
    let gemini_backed_up = moving.is_some_and(|o| Role::ALL.into_iter().any(|r| inspect(r, Cli::Gemini, &gemini_json, o) == Entry::EnvRef));
    let move_room = |io: &mut Io, report: &mut SetupReport, gemini_json: &mut Result<serde_json::Value, String>, old: &str| -> Result<(), String> {
        let (codex, claude) = (cli_path(Cli::Codex), cli_path(Cli::Claude));
        let list = codex_text.as_ref().and_then(|t| t.as_deref().ok());
        for e in forget_room(io, env, old, codex.as_deref().zip(list), claude.as_deref().map(|p| (p, &claude_json)), gemini_json.as_mut().ok()) {
            let w = format!("앞 협업실 등록을 모두 지우지 못했습니다: {e}");
            say!(io, "  {w}");
            report.warnings.push(w);
        }
        save_config(io, cfg_path, existing_text.as_deref(), &merged)?;
        // Claude 전용 설정도 함께 옮긴다. 다음 코드를 기다리는 동안 켜져 있는 트레이가 앞 협업실로 접속하지 않는다
        for role in Role::ALL {
            let p = cfg_dir.join(clis::claude_mcp_file(role));
            if p.is_file() {
                merge::write_atomic(&p, &clis::claude_mcp_json(role, &origin))?;
            }
        }
        Ok(())
    };
    // MCP 서버 등록과 역할별 격리 인자. 열쇠와 상관없으므로 승인을 받은 뒤라면 언제 해도 된다
    let register = |io: &mut Io, report: &mut SetupReport, gemini_json: &mut Result<serde_json::Value, String>| -> Result<Vec<(Role, Cli, Entry)>, String> {
        let mut gemini_changed = false;
        let mut final_states: Vec<(Role, Cli, Entry)> = Vec::new();
        for (role, cli, entry) in &states {
            let name = cli.mcp_server_name(*role);
            let mut now = entry.clone();
            match (cli, entry) {
                (Cli::Codex, Entry::Missing) | (Cli::Claude, Entry::Missing) => {
                    let args = if *cli == Cli::Codex {
                        mcpreg::codex_add_args(*role, &origin)
                    } else {
                        mcpreg::claude_add_args(*role, &origin)
                    };
                    match cli_path(*cli).map(|p| run_cli(&p, &args)) {
                        Some(Ok((true, _, _))) => {
                            say!(io, "  {:<7} {cli} {name}: 등록함", role.as_str());
                            now = Entry::EnvRef;
                        }
                        Some(Ok((false, out, err))) => {
                            let w = format!("{role}: {cli} {name} 등록 실패: {}", first_line(&format!("{err}\n{out}")));
                            say!(io, "  {w}");
                            report.warnings.push(w);
                        }
                        Some(Err(e)) => {
                            let w = format!("{role}: {cli} {name} 등록 실패: {e}");
                            say!(io, "  {w}");
                            report.warnings.push(w);
                        }
                        None => {}
                    }
                }
                (Cli::Gemini, Entry::Missing) | (Cli::Gemini, Entry::Broken(_)) => match gemini_json.as_mut() {
                    Ok(v) => match mcpreg::gemini_upsert(v, *role, &origin) {
                        Ok(changed) => {
                            gemini_changed |= changed;
                            now = Entry::EnvRef;
                            say!(io, "  {:<7} gemini {name}: 등록함", role.as_str());
                        }
                        Err(e) => {
                            let w = format!("{role}: gemini {name} 등록 실패: {e}");
                            say!(io, "  {w}");
                            report.warnings.push(w);
                        }
                    },
                    Err(e) => {
                        let w = format!(
                            "{role}: Gemini 설정을 자동 수정하지 못했습니다({e}). settings.json의 mcpServers에 직접 추가: \"{name}\": {}",
                            mcpreg::gemini_server(*role, &origin)
                        );
                        say!(io, "  {w}");
                        report.warnings.push(w);
                    }
                },
                (_, Entry::Broken(m)) => {
                    let w = format!(
                        "{role}: {cli} {name} 등록이 깨져 있습니다({m}) → '{}' 후 setup 다시 실행",
                        mcpreg::remove_hint(*cli, *role)
                    );
                    say!(io, "  {w}");
                    report.warnings.push(w);
                }
                (_, Entry::Conflict(u)) => {
                    let w = format!(
                        "{role}: {cli} {name}가 다른 주소({u})를 가리켜 그대로 뒀습니다 → 바꾸려면 '{}' 후 setup 다시 실행",
                        mcpreg::remove_hint(*cli, *role)
                    );
                    say!(io, "  {w}");
                    report.warnings.push(w);
                }
                (_, e) => say!(io, "  {:<7} {cli} {name}: {}", role.as_str(), e.describe()),
            }
            final_states.push((*role, *cli, now));
        }
        if gemini_changed {
            if let Ok(v) = &*gemini_json {
                // 옮기면서 이미 백업했으면 그 백업을 덮어쓰지 않는다
                let saved = if gemini_backed_up {
                    serde_json::to_string_pretty(v).map_err(|e| e.to_string()).and_then(|t| merge::write_atomic(&env.gemini_settings, &t)).map(|_| None)
                } else {
                    mcpreg::write_json_with_backup(&env.gemini_settings, v)
                };
                match saved {
                    Ok(Some(b)) => say!(io, "  Gemini 설정 저장: {} (백업 {})", env.gemini_settings.display(), b.display()),
                    Ok(None) => say!(io, "  Gemini 설정 저장: {}", env.gemini_settings.display()),
                    Err(e) => {
                        let w = format!("Gemini 설정 저장 실패: {e}");
                        say!(io, "  {w}");
                        report.warnings.push(w);
                    }
                }
            }
        }
        // Codex: 등록된 다른 역할 서버 끄기 인자를 실제 등록 상태에 맞춤
        if choices.iter().any(|(_, c, _)| *c == Cli::Codex) || existing_roles.iter().any(|(_, _, c)| c.as_deref().and_then(cli_of_command) == Some(Cli::Codex)) {
            if let Some(Ok(list)) = cli_path(Cli::Codex).map(|p| codex_list(&p)) {
                let names = mcpreg::codex_names(&list).unwrap_or_default();
                let text = std::fs::read_to_string(cfg_path).unwrap_or_else(|_| merged.clone());
                if let Some(updated) = merge::update_codex_isolation(&text, &names)? {
                    merge::write_atomic(cfg_path, &updated)?;
                    say!(io, "  codex 명령에 다른 역할 MCP 끄기 인자 반영");
                }
            }
        }
        // Claude: 그 역할 MCP 서버만 로드 (user 범위 다른 ieum-* 서버 차단).
        // 환경 변수 키로 쓰는 역할(needs_key)만 적용. OAuth·직접 키 등록은 그 등록을 그대로 쓰고 --allowedTools로만 제한
        let claude_iso = clis::claude_supports_isolation(det(Cli::Claude));
        let mut claude_wanted: Vec<(Role, Option<PathBuf>)> = Vec::new();
        for (role, cli, entry) in &final_states {
            if *cli != Cli::Claude {
                continue;
            }
            let file = if claude_iso && entry.needs_key() {
                let p = cfg_dir.join(clis::claude_mcp_file(*role));
                match merge::write_atomic(&p, &clis::claude_mcp_json(*role, &origin)) {
                    Ok(()) => Some(p),
                    Err(e) => {
                        let w = format!("{role}: Claude MCP 설정 파일 저장 실패({e}) → 다른 역할 MCP 격리 없이 실행");
                        say!(io, "  {w}");
                        report.warnings.push(w);
                        None
                    }
                }
            } else {
                if !claude_iso {
                    say!(io, "  {:<7} claude: 이 버전은 --strict-mcp-config 없음 → --allowedTools로만 제한 (claude update 권장)", role.as_str());
                } else {
                    say!(io, "  {:<7} claude: 기존 {} 등록을 그대로 씀 → --allowedTools로만 제한", role.as_str(), entry.describe());
                }
                None
            };
            claude_wanted.push((*role, file));
        }
        if !claude_wanted.is_empty() {
            let text = std::fs::read_to_string(cfg_path).unwrap_or_else(|_| merged.clone());
            if let Some(updated) = merge::update_claude_isolation(&text, &claude_wanted)? {
                merge::write_atomic(cfg_path, &updated)?;
                say!(io, "  claude 명령에 역할 MCP 격리 인자 반영 (--strict-mcp-config)");
            }
        }
        Ok(final_states)
    };
    let mut registered = None;
    let mut left = rounds.len();
    for (pair_roles, want_mcp) in rounds {
        left -= 1;
        // 등록하는 사이에 창을 닫았으면 받을 곳이 없는 승인 화면을 더 띄우지 않는다
        if (env.cancelled)() {
            // 이미 옮겼으면 등록(⑥)까지 마치고 멈춘다. 새 설정과 앞 등록이 섞인 채로 남지 않는다
            if moving.is_some() && waiting.is_none() {
                break;
            }
            return Err(pair::PAIR_CANCELLED.into());
        }
        say!(
            io,
            "  연결할 역할: {} · MCP 키 {}",
            pair_roles.iter().map(|r| format!("{}({r})", r.label())).collect::<Vec<_>>().join(", "),
            if want_mcp { "함께 요청" } else { "요청 안 함" }
        );
        let req = StartRequest {
            roles: pair_roles.clone(),
            mcp: want_mcp,
            host: env.host.clone(),
        };
        let approve_default = format!("{origin}/room#operations");
        let mut on_code = |s: &StartResponse| {
            let url = s
                .approve
                .clone()
                .filter(|a| a.starts_with(&format!("{origin}/")))
                .unwrap_or_else(|| approve_default.clone());
            say!(io);
            say!(io, "  ****************************************");
            say!(io, "  *                                      *");
            say!(io, "  *      확인 코드:   {:<19}*", s.code);
            say!(io, "  *                                      *");
            say!(io, "  ****************************************");
            say!(io);
            say!(io, "  1) 브라우저에서 협업실 → 협업 운영 → PC 연결 도구 열기");
            say!(io, "     {url}");
            say!(io, "  2) 위 코드 입력 → 역할 {} 확인", roles_text(&s.roles));
            if s.mcp {
                say!(io, "  3) 'MCP 키 함께 발급' 확인 → 승인 (역할의 이전 MCP 키는 새 키로 바뀜)");
            } else {
                say!(io, "  3) 승인");
            }
            say!(io, "  ({}분 안에 승인, 기다리는 중…)", s.expires_in / 60);
            (env.events)(SetupEvent::PairCode { code: s.code.clone(), expires_in: s.expires_in });
            let _ = io.out.flush();
            (env.open_url)(&url);
        };
        match pair::pair_and_store_until(&origin, &req, env.secrets, &mut on_code, env.pair_wait, env.cancelled) {
            Ok(outcome) => {
                for (r, mcp) in &outcome.stored {
                    say!(
                        io,
                        "  승인됨: {}({r}) 조회 키{} 저장 (Windows 자격 증명, 값 표시 안 함)",
                        r.label(),
                        if *mcp { "·MCP 키" } else { "" }
                    );
                }
                for r in &outcome.missing {
                    let w = format!("{}({r})는 승인되지 않았습니다 → 협업실 업데이트 후 setup 다시 실행", r.label());
                    say!(io, "  {w}");
                    report.warnings.push(w);
                }
                new_mcp.extend(outcome.stored.iter().filter(|(_, mcp)| *mcp).map(|(r, _)| *r));
                if let Some(old) = waiting.take_if(|_| !outcome.stored.is_empty()) {
                    move_room(io, &mut report, &mut gemini_json, old)?;
                }
                // 다음 코드를 기다리는 몇 분 동안에도 승인된 비서는 일을 받는다. 그 전에 등록을 마친다
                if left > 0 && !outcome.stored.is_empty() {
                    registered = Some(register(io, &mut report, &mut gemini_json)?);
                    // 열쇠만 새로 받으면 설정 내용이 그대로여서, 켜져 있는 트레이에 직접 알려야 멈춘 비서가 다시 일한다
                    config::signal_reload(cfg_path);
                }
            }
            Err(e) if e == pair::PAIR_CANCELLED && moving.is_some() && waiting.is_none() => break,
            Err(e) if e == pair::PAIR_CANCELLED => return Err(e),
            Err(e) => {
                if e == pair::PAIR_EXPIRED || e == pair::PAIR_TIMEOUT {
                    (env.events)(SetupEvent::PairExpired);
                }
                // 승인을 받지 못했으면 옮기지 않는다
                if waiting.is_some() {
                    return Err(e);
                }
                let w = format!("코드 연결 실패: {e}");
                say!(io, "  {w}");
                report.warnings.push(w);
            }
        }
    }

    if let Some(old) = waiting {
        if !need.is_empty() {
            return Err("승인된 비서가 없어 옮기지 않았습니다. 앞 협업실 연결은 그대로입니다".into());
        }
        // 새 협업실이 받는 열쇠를 이미 가지고 있음
        move_room(io, &mut report, &mut gemini_json, old)?;
    }
    if moving.is_some() {
        // 앞 협업실의 MCP 키는 새 협업실에서 쓸 수 없다. 남겨 두면 '키 있음'으로 보여 다시 받지 않는다
        for (role, _) in need.iter().filter(|(r, _)| !new_mcp.contains(r)) {
            let _ = env.secrets.clear_kind(*role, KeyKind::Mcp);
        }
    }

    // ⑥ MCP 등록
    const REGISTER: &str = "역할별 MCP 서버 등록 (키는 파일에 쓰지 않고 환경 변수 참조만)";
    match moving {
        Some(_) => announce(io, env, 6, REGISTER),
        None => begin(io, env, 6, REGISTER)?,
    }
    let final_states = match registered {
        Some(done) => {
            say!(io, "  앞에서 이미 등록함");
            done
        }
        None => register(io, &mut report, &mut gemini_json)?,
    };
    for (role, _, entry) in &final_states {
        if entry.needs_key()
            && !matches!(env.secrets.get_kind(*role, KeyKind::Mcp), Ok(Some(_)))
            && !env_has_mcp_key(*role)
        {
            let w = format!(
                "{}({role}) MCP 키 없음 → 협업실 승인 때 'MCP 키 함께 발급'을 켜고 setup 다시 실행 (또는 ieum-connect key set {role} --mcp)",
                role.label()
            );
            say!(io, "  {w}");
            report.warnings.push(w);
        }
    }

    // ⑦ 연결 확인
    begin(io, env, 7, "연결 확인")?;
    for (role, cli, entry) in &final_states {
        let (ok, msg) = match env.secrets.get(*role) {
            Ok(Some(k)) => match client.fetch(*role, Endpoint::Check, &k) {
                Ok(r) => (
                    true,
                    format!(
                        "연결 정상 · {}",
                        if r.needs_attention { "처리할 업무 있음" } else { "대기 업무 없음" }
                    ),
                ),
                Err(e) => (false, e.to_string()),
            },
            Ok(None) => (false, "조회 키 없음 → setup 다시 실행".into()),
            Err(e) => (false, e),
        };
        // 이음과 연결돼도 AI 도구가 인증되지 않았으면 일을 처리하지 못하므로 '확인 필요'
        let (ok, msg) = match logins.get(cli) {
            Some(install::Login::No) if ok => (false, format!("{} 로그인이 필요합니다 · 로그인해야 일을 처리합니다", cli.product())),
            Some(install::Login::Unknown) if ok => (true, format!("{msg} · {} 로그인은 자동 확인 불가", cli.product())),
            _ => (ok, msg),
        };
        let mcp_key = matches!(env.secrets.get_kind(*role, KeyKind::Mcp), Ok(Some(_))) || env_has_mcp_key(*role);
        say!(io, "  {:<7} {} · {cli} · {msg}", role.as_str(), if ok { "정상" } else { "확인 필요" });
        (env.events)(SetupEvent::Role { role: *role, ok, detail: msg.clone() });
        report.roles.push(RoleResult {
            role: *role,
            cli: *cli,
            mcp: entry.clone(),
            mcp_key,
            check_ok: ok,
            check: msg,
        });
    }

    // ⑧ 자동 실행
    begin(io, env, 8, "자동 실행 (로그온 시 트레이 시작)")?;
    if opts.skip_autostart {
        say!(io, "  건너뜀 (--skip-autostart)");
    } else {
        match (env.autostart)() {
            Ok(m) => say!(io, "  {m}"),
            Err(e) => {
                let w = format!("자동 실행 등록 실패: {e}");
                say!(io, "  {w}");
                report.warnings.push(w);
            }
        }
        match (env.start_tray)() {
            Ok(m) => say!(io, "  {m}"),
            Err(e) => {
                let w = format!("트레이 시작 실패: {e}");
                say!(io, "  {w}");
                report.warnings.push(w);
            }
        }
    }

    // ⑨ 요약
    begin(io, env, 9, "요약")?;
    say!(io, "  {:<7} {:<5} {:<7} {:<10} MCP", "역할", "이름", "CLI", "조회");
    for r in &report.roles {
        let mcp = match (&r.mcp, r.mcp_key) {
            (Entry::OAuth, _) => "OAuth".to_string(),
            (Entry::Literal, _) => "기존 등록".to_string(),
            (e, true) if e.needs_key() => "키 있음".to_string(),
            (e, false) if e.needs_key() => "키 없음".to_string(),
            (e, _) => e.describe(),
        };
        say!(
            io,
            "  {:<7} {:<5} {:<7} {:<10} {mcp}",
            r.role.as_str(),
            r.role.label(),
            r.cli.name(),
            if r.check_ok { "정상" } else { "확인 필요" }
        );
    }
    if !report.warnings.is_empty() {
        say!(io);
        say!(io, "  확인할 것 {}개:", report.warnings.len());
        for w in &report.warnings {
            say!(io, "  - {w}");
        }
    }
    say!(io);
    say!(io, "  상태 보기: 작업 표시줄 오른쪽 아래 이음 아이콘 → 상태 보기 (또는 ieum-connect status)");
    say!(io, "  다시 설정: ieum-connect setup  (이미 된 단계는 건너뜀)");
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pickle_is_left_out_unless_this_pc_already_runs_it() {
        use Role::*;
        let row = |r, on| (r, on, None);
        assert_eq!(default_roles(&[], false), vec![Duet, Muse, Dots, Gemini, Grok], "처음 설치: 피클은 앱에서 일한다");
        assert!(used_roles(&[], false).is_empty(), "설치 창: 처음이면 아무도 고르지 않고 사용자가 하나를 고른다");
        assert_eq!(used_roles(&[row(Dots, true), row(Duet, false)], false), vec![Dots], "이미 쓰던 비서만 골라 둔다");
        assert_eq!(default_roles(&[row(Pickle, true), row(Dots, true), row(Duet, false)], false), vec![Dots], "앱이 맡은 피클은 다시 고르지 않는다");
        assert_eq!(default_roles(&[row(Pickle, true), row(Dots, true)], true), vec![Pickle, Dots], "사용자가 PC에 맡긴 피클은 그대로");
        assert_eq!(default_roles(&[row(Pickle, true)], false), vec![Duet, Muse, Dots, Gemini, Grok]);
    }

    #[test]
    fn role_list_parsing() {
        assert_eq!(parse_roles("dots,duet").unwrap(), vec![Role::Dots, Role::Duet]);
        assert_eq!(parse_roles("닷츠 듀엣 dots").unwrap(), vec![Role::Dots, Role::Duet]);
        assert_eq!(parse_roles("전체").unwrap(), Role::ALL.to_vec());
        assert_eq!(parse_roles("ALL").unwrap().len(), 6);
        assert!(parse_roles("robot").is_err());
        assert!(parse_roles(" , ").is_err());
    }

    #[test]
    fn pairing_rounds_rotate_only_needed_mcp_keys() {
        use Role::*;
        assert!(pair_rounds(&[]).is_empty());
        // MCP 필요 없음 → 한 번, mcp=false
        assert_eq!(pair_rounds(&[(Dots, false), (Duet, false)]), vec![(vec![Dots, Duet], false)]);
        // MCP 필요한 역할만 mcp=true, 조회 키만 필요한 역할(OAuth·literal·키 있음)은 따로 mcp=false
        assert_eq!(
            pair_rounds(&[(Dots, true), (Duet, false), (Muse, false), (Pickle, true)]),
            vec![(vec![Dots, Pickle], true), (vec![Duet, Muse], false)]
        );
        assert_eq!(pair_rounds(&[(Pickle, true)]), vec![(vec![Pickle], true)]);
    }

    #[test]
    fn ask_uses_default_on_enter_and_eof() {
        let mut out = Vec::new();
        let mut input = std::io::Cursor::new(b"\ncodex\n".to_vec());
        let mut io = Io { out: &mut out, input: &mut input };
        assert_eq!(ask(&mut io, false, "q: ", "d"), "d");
        assert_eq!(ask(&mut io, false, "q: ", "d"), "codex");
        assert_eq!(ask(&mut io, false, "q: ", "d"), "d", "EOF → 기본값");
        assert_eq!(ask(&mut io, true, "q: ", "y"), "y");
    }
}
