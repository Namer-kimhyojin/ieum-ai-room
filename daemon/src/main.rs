//! ieum-connect 명령줄 진입점

use clap::{Parser, Subcommand};
use ieum_connect::api::{Client, Endpoint};
use ieum_connect::clis::{self, Cli as AgentCli};
use ieum_connect::config::{self, Config, Role};
use ieum_connect::gui::setup_flow::restart_tray_after_close;
use ieum_connect::install::{self, Ask, InstallResult, ToolEnv};
use ieum_connect::lock;
use ieum_connect::logger::{Logger, DEFAULT_MAX_BYTES, LOG_FILE};
use ieum_connect::pair::{self, StartRequest};
use ieum_connect::schedule;
use ieum_connect::secrets::{
    check_key_format_kind, normalize_key_input, KeyCheck, KeyKind, KeyringStore, SecretStore,
};
use ieum_connect::service::Service;
use ieum_connect::setup::{self, SetupEnv, SetupOptions};
use ieum_connect::state::{read_state, StateStore, STATE_FILE};
use std::io::{IsTerminal, Read};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::Ordering;
use std::sync::Arc;

#[derive(Parser)]
#[command(
    name = "ieum-connect",
    version,
    about = "이음 AI 협업실 통합 PC 연결 도구 (pickle·duet·muse·dots 공통)",
    long_about = "역할마다 이음 서버를 조회하고, 업무가 있을 때만 그 역할의 로컬 AI 에이전트 CLI를 한 번 실행합니다.\n키는 OS 자격 증명 저장소에만 저장하고 설정 파일·로그·명령줄에는 남기지 않습니다.\n기본 정책: 이음은 PC 없이 협업실의 앱 연결(REST API·각 앱 기본 기능)로 동작하며, 이 도구는 편의용 선택 사항입니다."
)]
struct Cli {
    /// 설정 파일 경로 (기본: %APPDATA%\ieum-connect\config.toml)
    #[arg(long, global = true, value_name = "PATH")]
    config: Option<PathBuf>,
    /// 생략하면 설정 마법사(setup) 실행 (exe 더블클릭)
    #[command(subcommand)]
    cmd: Option<Cmd>,
}

#[derive(Subcommand)]
enum Cmd {
    /// 설정 마법사: 주소 → CLI 확인 → 역할 선택 → 코드 연결 → MCP 등록 → 확인 → 자동 실행
    Setup {
        /// 협업실 주소 (예: https://내협업실.workers.dev)
        #[arg(long)]
        origin: Option<String>,
        /// 사용할 역할 (예: dots,duet). 생략하면 묻거나(--yes면 전체)
        #[arg(long, value_delimiter = ',')]
        roles: Option<Vec<Role>>,
        /// 묻지 않고 기본값으로 진행
        #[arg(long, short = 'y')]
        yes: bool,
        /// 역할별 CLI 지정 (예: --cli dots=codex,gemini=agy). 생략하면 기존 설정이나 기본 CLI
        #[arg(long, value_delimiter = ',', value_parser = setup::parse_cli_choice)]
        cli: Vec<(Role, ieum_connect::clis::Cli)>,
        /// 자동 실행 등록·트레이 시작 건너뛰기
        #[arg(long)]
        skip_autostart: bool,
    },
    /// 주석이 달린 예시 설정 파일 만들기 (이미 있으면 덮어쓰지 않음)
    Init {
        /// 협업실 주소 (예: https://내사이트.chatgpt.site). 생략하면 예시 주소
        #[arg(long)]
        origin: Option<String>,
    },
    /// 키 관리: REST 조회 키(irp_…)·역할 MCP 키(ieum_…, --mcp) (OS 자격 증명 저장소)
    Key {
        #[command(subcommand)]
        op: KeyOp,
    },
    /// 코드 연결: 표시된 확인 코드를 협업 운영에 입력하면 키를 받아 저장 (복사 불필요)
    /// 예: pair dots · pair dots duet --mcp · pair (설정의 활성 역할 전체)
    Pair {
        /// 역할들 (pickle, duet, muse, dots, gemini, grok). 생략하면 설정의 활성 역할
        roles: Vec<Role>,
        /// 역할 MCP 키도 함께 받기 (이전 MCP 키는 새 키로 바뀜)
        #[arg(long)]
        mcp: bool,
    },
    /// 연결 시험: 역할별 /check 1회 호출 (에이전트 실행 안 함)
    Check {
        /// 특정 역할만 (pickle, duet, muse, dots, gemini, grok)
        role: Option<Role>,
    },
    /// 상주 실행: 활성 역할마다 조회하고 업무가 있을 때만 에이전트 실행
    Run {
        /// 콘솔 창을 닫고 백그라운드로 실행 (로그온 작업용)
        #[arg(long)]
        background: bool,
    },
    /// 설정·키 유무·마지막 조회/실행 상태 보기
    Status,
    /// AI CLI(claude·codex·agy·gemini·grok·muse) 설치·로그인. 생략하면 안내 모드 (예: cli status · cli install codex · cli login codex)
    Cli {
        #[command(subcommand)]
        op: Option<CliOp>,
    },
    /// 로그온 시 자동 실행 등록: 트레이(ieum-connect-tray.exe), 없으면 상주 실행 (관리자 권한 불필요)
    Install,
    /// 자동 실행 등록 해제 (작업 스케줄러·HKCU Run 모두)
    Uninstall,
    /// (내부용) Antigravity CLI가 띄우는 역할 MCP 중계: 표준 입출력 ↔ 이음 /bridge. 키는 실행 환경 변수로만 받음
    #[command(hide = true)]
    McpStdio {
        role: Role,
        #[arg(long)]
        origin: String,
    },
}

#[derive(Subcommand)]
enum CliOp {
    /// 설치 여부·버전·로그인 상태 (claude·codex·agy·gemini·grok·muse·node·npm·winget)
    Status,
    /// CLI 설치: npm install -g <패키지> (Node.js가 없으면 winget 설치 제안) · agy·grok·muse는 각 회사의 공식 설치 스크립트. 항목마다 동의를 묻습니다
    Install {
        /// claude, codex, agy, gemini
        name: String,
        /// 묻지 않고 동의
        #[arg(long, short = 'y')]
        yes: bool,
    },
    /// 새 창에서 로그인 (codex login · claude auth login · agy login · gemini는 API 키 등록)
    Login {
        /// claude, codex, agy, gemini
        name: String,
    },
    /// Gemini API 키 등록 (숨김 입력 → ~/.gemini/.env · 인증 방식 API 키로)
    GeminiKey,
}

#[derive(Subcommand)]
enum KeyOp {
    /// 키 저장: 숨김 입력 또는 파이프 입력 (예: Get-Clipboard | ieum-connect key set dots)
    Set {
        role: Role,
        /// 클립보드에서 키를 읽어 저장 (화면·기록에 표시하지 않음)
        #[arg(long)]
        clipboard: bool,
        /// REST 조회 키 대신 역할 MCP 키(ieum_…) 저장
        #[arg(long)]
        mcp: bool,
    },
    /// 키 삭제
    #[command(alias = "del")]
    Clear {
        role: Role,
        /// 역할 MCP 키 삭제
        #[arg(long)]
        mcp: bool,
    },
    /// 역할별 키 유무만 표시 (값은 표시하지 않음)
    Status,
}

/// Korean messages are UTF-8; switch the console code page so cp949 consoles show them correctly.
#[cfg(windows)]
fn utf8_console() {
    #[link(name = "kernel32")]
    extern "system" {
        fn SetConsoleOutputCP(id: u32) -> i32;
        fn SetConsoleCP(id: u32) -> i32;
    }
    // SAFETY: plain Win32 calls with a constant code page; failure is harmless.
    unsafe {
        SetConsoleOutputCP(65001);
        SetConsoleCP(65001);
    }
}
#[cfg(not(windows))]
fn utf8_console() {}

/// 이 프로세스를 위해 새로 열린 콘솔인가 (탐색기에서 더블클릭). 기존 터미널에서 실행하면 false.
#[cfg(windows)]
fn own_console() -> bool {
    #[link(name = "kernel32")]
    extern "system" {
        fn GetConsoleProcessList(list: *mut u32, count: u32) -> u32;
    }
    let mut ids = [0u32; 4];
    // SAFETY: 길이를 알려 준 버퍼에 프로세스 ID를 받는다.
    let n = unsafe { GetConsoleProcessList(ids.as_mut_ptr(), ids.len() as u32) };
    n == 1
}
#[cfg(not(windows))]
fn own_console() -> bool {
    false
}

fn main() -> ExitCode {
    ieum_connect::command::forget_ps_modules();
    utf8_console();
    let cli = Cli::parse();
    let custom_config = cli.config.clone();
    let config_path = cli.config.unwrap_or_else(config::default_config_path);
    let cmd = cli.cmd.unwrap_or(Cmd::Setup {
        origin: None,
        roles: None,
        yes: false,
        cli: Vec::new(),
        skip_autostart: false,
    });
    if let Cmd::Setup { origin, roles, yes, cli, skip_autostart } = cmd {
        let r = cmd_setup(&config_path, custom_config.as_deref(), origin, roles, yes, cli, skip_autostart);
        if let Err(e) = &r {
            eprintln!("오류: {e}");
        }
        // 더블클릭으로 연 창(이 프로세스만 쓰는 콘솔)이 바로 닫히지 않게
        if !yes {
            wait_enter_if_own_console();
        }
        return match r {
            Ok(true) => ExitCode::SUCCESS,
            _ => ExitCode::FAILURE,
        };
    }
    let result = match cmd {
        Cmd::Setup { .. } => unreachable!(),
        Cmd::Init { origin } => cmd_init(&config_path, origin.as_deref()),
        Cmd::Key { op } => cmd_key(op),
        Cmd::Pair { roles, mcp } => cmd_pair(&config_path, roles, mcp),
        Cmd::Check { role } => cmd_check(&config_path, role),
        Cmd::Run { background } => cmd_run(&config_path, background),
        Cmd::Status => cmd_status(&config_path),
        Cmd::Cli { op } => {
            let guide = op.is_none();
            let r = cmd_cli(&config_path, op);
            if let Err(e) = &r {
                eprintln!("오류: {e}");
            }
            if guide {
                wait_enter_if_own_console();
            }
            return if r.is_ok() { ExitCode::SUCCESS } else { ExitCode::FAILURE };
        }
        Cmd::Install => cmd_install(custom_config.as_deref()),
        Cmd::McpStdio { role, origin } => ieum_connect::mcpstdio::run(role, &origin),
        Cmd::Uninstall => schedule::uninstall().map(|m| {
            println!("자동 실행 작업을 해제했습니다. {m}");
        }),
    };
    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("오류: {e}");
            ExitCode::FAILURE
        }
    }
}

fn cmd_init(path: &Path, origin: Option<&str>) -> Result<(), String> {
    let text = match origin {
        Some(o) => {
            let o = o.trim().trim_end_matches('/');
            let ok = o.starts_with("https://") && !o[8..].is_empty() && !o[8..].contains(['/', '?', '#', '"', ' ']);
            if !ok {
                return Err("--origin은 https://주소 형식이어야 합니다 (경로 없이)".into());
            }
            config::EXAMPLE_CONFIG.replacen("origin = \"https://ieum.example.invalid\"", &format!("origin = \"{o}\""), 1)
        }
        None => config::EXAMPLE_CONFIG.to_string(),
    };
    if path.exists() {
        println!("설정 파일이 이미 있습니다(덮어쓰지 않음): {}", path.display());
        return Ok(());
    }
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(|e| format!("폴더 생성 실패: {e}"))?;
    }
    // create_new: 경합 중에도 기존 파일을 덮어쓰지 않음
    use std::io::Write;
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| format!("설정 파일 생성 실패: {e}"))?;
    f.write_all(text.as_bytes())
        .map_err(|e| format!("설정 파일 쓰기 실패: {e}"))?;
    println!("예시 설정을 만들었습니다: {}", path.display());
    println!("다음 단계:");
    println!("  1) 사용할 역할의 enabled = true, command 확인");
    println!("  2) ieum-connect pair <역할>  (협업 운영에 확인 코드 입력)");
    println!("  3) ieum-connect check");
    Ok(())
}

/// 이 프로세스 전용 콘솔(더블클릭·트레이에서 연 창)이면 바로 닫히지 않게 Enter를 기다린다
fn wait_enter_if_own_console() {
    if std::io::stdin().is_terminal() && own_console() {
        print!("\nEnter를 누르면 닫힙니다");
        use std::io::Write;
        let _ = std::io::stdout().flush();
        let mut s = String::new();
        let _ = std::io::stdin().read_line(&mut s);
    }
}

fn parse_agent_cli(name: &str) -> Result<AgentCli, String> {
    AgentCli::parse(name).ok_or_else(|| format!("알 수 없는 CLI '{name}' (claude, codex, agy, gemini, grok, muse 중 하나)"))
}

/// `ieum-connect cli …`
fn cmd_cli(config_path: &Path, op: Option<CliOp>) -> Result<(), String> {
    let mut env = ToolEnv::from_process();
    let stdin = std::io::stdin();
    let mut input = stdin.lock();
    let mut out = std::io::stdout();
    let detect = |env: &ToolEnv, cli: AgentCli| {
        clis::detect_all(&env.path_dirs, &env.pathext)
            .into_iter()
            .find(|(c, _)| *c == cli)
            .map(|(_, d)| d)
            .unwrap_or_default()
    };
    match op {
        Some(CliOp::Status) => {
            print!("{}", install::format_status(&install::status(&env)));
            Ok(())
        }
        Some(CliOp::Install { name, yes }) => {
            let cli = parse_agent_cli(&name)?;
            let mut ask = Ask { out: &mut out, input: &mut input, yes };
            match install::ensure_cli(cli, &mut env, &mut ask) {
                InstallResult::Present(p) => {
                    ask.say(&format!("  이미 설치되어 있습니다: {}", p.display()));
                }
                InstallResult::Installed(_) => {}
                InstallResult::Declined => {
                    ask.say(&format!("  설치하지 않았습니다 · 직접 설치: {}", install::install_text(cli)));
                    return Ok(());
                }
                InstallResult::Failed(m) => return Err(m),
            }
            let d = detect(&env, cli);
            install::ensure_login(cli, &d, &env, &mut ask, false);
            Ok(())
        }
        Some(CliOp::GeminiKey) => cmd_gemini_key(),
        Some(CliOp::Login { name }) => {
            let cli = parse_agent_cli(&name)?;
            let d = detect(&env, cli);
            if d.path.is_none() {
                return Err(format!("{}가 설치되어 있지 않습니다 → ieum-connect cli install {cli}", cli.name()));
            }
            let mut ask = Ask { out: &mut out, input: &mut input, yes: false };
            install::ensure_login(cli, &d, &env, &mut ask, true);
            Ok(())
        }
        None => {
            println!("이음 PC 연결 도구 · CLI 설치·로그인 안내");
            println!("{}", ieum_connect::setup::OPTIONAL_NOTICE);
            println!();
            let st = install::status(&env);
            print!("{}", install::format_status(&st));
            // 설정의 활성 역할이 쓰는 CLI만 설치·로그인 제안
            let needed: Vec<AgentCli> = match config::load_config(config_path) {
                Ok(c) => {
                    let mut v: Vec<AgentCli> = c
                        .enabled_roles()
                        .iter()
                        .filter_map(|r| clis::cli_of_command(&c.roles[r].command))
                        .collect();
                    v.sort();
                    v.dedup();
                    v
                }
                Err(_) => Vec::new(),
            };
            println!();
            if needed.is_empty() {
                println!("설정된 역할이 없습니다 → 설정 마법사(ieum-connect setup)에서 역할을 고르면 필요한 CLI 설치를 도와드립니다");
                return Ok(());
            }
            println!(
                "이 PC의 역할이 쓰는 CLI: {}",
                needed.iter().map(|c| c.name()).collect::<Vec<_>>().join(", ")
            );
            let mut ask = Ask { out: &mut out, input: &mut input, yes: false };
            for cli in needed {
                match install::ensure_cli(cli, &mut env, &mut ask) {
                    InstallResult::Present(_) | InstallResult::Installed(_) => {
                        let d = detect(&env, cli);
                        install::ensure_login(cli, &d, &env, &mut ask, false);
                    }
                    InstallResult::Declined => ask.say(&format!("  나중에: ieum-connect cli install {cli}")),
                    InstallResult::Failed(m) => ask.say(&format!("  {m}")),
                }
            }
            println!("\n완료 · 상태 다시 보기: ieum-connect cli status");
            Ok(())
        }
    }
}

/// 마법사 실행. Ok(true) = 모든 역할 연결 확인됨
/// Gemini API 키 등록. 키는 화면·로그에 표시하지 않고 Gemini CLI가 읽는 ~/.gemini/.env에만 저장한다.
fn cmd_gemini_key() -> Result<(), String> {
    const URL: &str = "https://aistudio.google.com/apikey";
    println!("이음 PC 연결 도구 · Gemini API 키 등록");
    println!("  Gemini CLI의 구글 개인 로그인은 지원이 끝나 API 키가 필요합니다 (무료 사용량 있음).");
    println!("  1) 브라우저에서 {URL} → 'API 키 만들기'");
    println!("  2) 만든 키를 복사해 아래에 붙여 넣고 Enter (입력은 화면에 보이지 않음)");
    #[cfg(windows)]
    let _ = std::process::Command::new("explorer").arg(URL).spawn();
    let pause = || {
        println!("\nEnter를 누르면 창을 닫습니다.");
        let mut s = String::new();
        let _ = std::io::stdin().read_line(&mut s);
    };
    let key = rpassword::prompt_password("  API 키: ").map_err(|e| format!("입력 실패: {e}"))?;
    let key = key.trim().trim_matches('"').to_string();
    if key.is_empty() {
        println!("  키를 입력하지 않아 저장하지 않았습니다.");
        pause();
        return Ok(());
    }
    let dir = ieum_connect::mcpreg::gemini_settings_path().parent().map(|p| p.to_path_buf()).ok_or("Gemini 설정 폴더를 찾지 못했습니다")?;
    let saved = ieum_connect::install::check_and_save_gemini_key(&dir, &key);
    drop(key);
    match saved {
        Ok(note) => println!("  {note}"),
        Err(e) => {
            println!("  {e}");
            pause();
            return Err(e);
        }
    }
    println!("  저장: {}\\.env (Gemini CLI가 실행 때 읽음) · 인증 방식을 API 키로 바꿈", dir.display());
    println!("  트레이 상태 창에서 '지금 확인'을 누르면 바로 다시 실행합니다.");
    pause();
    Ok(())
}

fn cmd_setup(
    config_path: &Path,
    custom_config: Option<&Path>,
    origin: Option<String>,
    roles: Option<Vec<Role>>,
    yes: bool,
    cli: Vec<(Role, ieum_connect::clis::Cli)>,
    skip_autostart: bool,
) -> Result<bool, String> {
    let exe = std::env::current_exe().map_err(|e| format!("실행 파일 경로 확인 실패: {e}"))?;
    let cfg_abs: Option<PathBuf> = match custom_config {
        Some(p) => {
            if let Some(d) = p.parent().filter(|d| !d.as_os_str().is_empty()) {
                let _ = std::fs::create_dir_all(d);
            }
            let abs = if p.is_absolute() {
                p.to_path_buf()
            } else {
                std::env::current_dir().map(|d| d.join(p)).unwrap_or_else(|_| p.to_path_buf())
            };
            Some(abs)
        }
        None => None,
    };
    let config_path_abs = cfg_abs.clone().unwrap_or_else(|| config_path.to_path_buf());
    let store = KeyringStore;
    let open_url = |url: &str| open_in_browser(url);
    let autostart = || -> Result<String, String> {
        let tray = schedule::tray_exe_beside(&exe);
        if tray.is_file() {
            schedule::install_tray(&tray, cfg_abs.as_deref())
        } else {
            schedule::install(&exe, cfg_abs.as_deref())
                .map(|m| format!("{m} (트레이 exe가 없어 콘솔 상주 실행으로 등록)"))
        }
    };
    let start_tray = || start_tray_now(&exe, &config_path_abs, cfg_abs.as_deref());
    let mut env = SetupEnv::from_process(&store, &open_url, &autostart, &start_tray);
    let site_key = || {
        std::io::stdin()
            .is_terminal()
            .then(|| rpassword::prompt_password("  사이트 출입 열쇠: ").ok())
            .flatten()
            .filter(|k| !k.trim().is_empty())
    };
    env.ask_site_key = &site_key;
    let opts = SetupOptions {
        config_path: config_path_abs.clone(),
        origin,
        roles,
        yes,
        open_login: false,
        skip_autostart,
        cli: cli.into_iter().collect(),
    };
    // 표준 입력을 잡고 있지 않는다 (열쇠를 숨겨서 물을 때 함께 쓰므로)
    let mut input = std::io::BufReader::with_capacity(1, std::io::stdin());
    let mut out = std::io::stdout();
    let mut io = setup::Io {
        out: &mut out,
        input: &mut input,
    };
    let had_config = config_path_abs.is_file();
    let done = setup::run_setup(&opts, &env, &mut io);
    // 설치 명령이 멈춘 트레이를 다시 켠다. 중간에 멈춰도 쓰던 연결은 계속 동작한다 (설치 창과 같은 규칙)
    if done.is_err() && !skip_autostart && restart_tray_after_close(had_config, config_path_abs.is_file()) {
        let _ = start_tray();
    }
    Ok(done?.ok())
}

/// 기본 브라우저로 열기 (셸 미사용)
fn open_in_browser(url: &str) {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return;
    }
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("rundll32.exe")
            .args(["url.dll,FileProtocolHandler", url])
            .stdin(std::process::Stdio::null())
            .spawn();
    }
    #[cfg(not(windows))]
    {
        let _ = std::process::Command::new("xdg-open").arg(url).spawn();
    }
}

/// 트레이(없으면 콘솔 상주 실행)를 지금 시작
fn start_tray_now(exe: &Path, config_path: &Path, custom: Option<&Path>) -> Result<String, String> {
    if lock::is_held(&config::sibling(config_path, ieum_connect::tray_lock_file())) {
        // 키만 새로 받은 경우 설정 파일 내용이 같아 트레이가 모르므로 직접 알린다
        config::signal_reload(config_path);
        return Ok("트레이가 이미 실행 중입니다 · 새 설정·키를 몇 초 안에 다시 읽음".into());
    }
    let other = lock::is_held(&config::sibling(config_path, lock::LOCK_FILE));
    let tray = schedule::tray_exe_beside(exe);
    let mut cmd = if tray.is_file() {
        std::process::Command::new(&tray)
    } else {
        let mut c = std::process::Command::new(exe);
        c.args(["run", "--background"]);
        c
    };
    if let Some(c) = custom {
        cmd.arg("--config").arg(c);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    }
    cmd.spawn().map_err(|e| format!("시작 실패: {e}"))?;
    let what = if tray.is_file() { "트레이" } else { "상주 실행" };
    if other {
        Ok(format!(
            "{what}를 시작했습니다. 이미 실행 중인 ieum-connect가 있어 그 프로그램이 끝나면 이어받습니다 (작업 관리자에서 기존 ieum-connect.exe 종료 또는 재로그인)"
        ))
    } else {
        Ok(format!("{what}를 시작했습니다 · 작업 표시줄 오른쪽 아래 이음 아이콘 확인"))
    }
}

/// Reads the Windows clipboard through PowerShell and keeps only the first irp_ token.
fn read_clipboard_key(kind: KeyKind) -> Result<String, String> {
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", "Get-Clipboard -Raw"])
        .stdin(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .output()
        .map_err(|e| format!("클립보드를 읽지 못했습니다: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let prefix = key_prefix(kind);
    let key = pick_key(&text, prefix).ok_or_else(|| format!("클립보드에 {prefix}로 시작하는 키가 없습니다. 이음에서 '키 복사'를 다시 누르세요"))?;
    // 키를 읽었으면 클립보드를 비워 다른 프로그램에 붙여넣어지지 않게 한다
    if clear_clipboard() {
        println!("클립보드를 비웠습니다 (키가 다른 곳에 붙여넣어지지 않게)");
    } else {
        eprintln!("경고: 클립보드를 비우지 못했습니다 · 다른 내용을 한 번 복사해 키를 덮어쓰세요");
    }
    Ok(key)
}

/// Windows 클립보드 비우기 (다른 프로그램이 잡고 있으면 잠시 다시 시도)
#[cfg(windows)]
fn clear_clipboard() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn OpenClipboard(owner: *mut std::ffi::c_void) -> i32;
        fn EmptyClipboard() -> i32;
        fn CloseClipboard() -> i32;
    }
    for _ in 0..10 {
        // SAFETY: 인자 없는 Win32 클립보드 호출. 연 경우에만 비우고 닫는다.
        unsafe {
            if OpenClipboard(std::ptr::null_mut()) != 0 {
                let ok = EmptyClipboard() != 0;
                CloseClipboard();
                return ok;
            }
        }
        std::thread::sleep(std::time::Duration::from_millis(50));
    }
    false
}
#[cfg(not(windows))]
fn clear_clipboard() -> bool {
    false
}

fn key_prefix(kind: KeyKind) -> &'static str {
    match kind {
        KeyKind::Rest => "irp_",
        KeyKind::Mcp => "ieum_",
    }
}

/// First whitespace-separated token that starts with the prefix.
fn pick_key(text: &str, prefix: &str) -> Option<String> {
    text.split_whitespace()
        .map(|t| t.trim_matches(|c: char| c == '"' || c == '\'' || c == '`'))
        .find(|t| t.starts_with(prefix))
        .map(str::to_string)
}

fn read_key_input(role: Role, kind: KeyKind) -> Result<String, String> {
    let stdin = std::io::stdin();
    if stdin.is_terminal() {
        rpassword::prompt_password(format!(
            "{}({}) {}({}…)를 붙여넣고 Enter (화면에 표시되지 않음): ",
            role.label(),
            role,
            kind.label(),
            key_prefix(kind)
        ))
        .map_err(|e| format!("입력 실패: {e}"))
    } else {
        let mut s = String::new();
        stdin
            .lock()
            .take(4096)
            .read_to_string(&mut s)
            .map_err(|e| format!("표준입력 읽기 실패: {e}"))?;
        Ok(s.lines().next().unwrap_or("").to_string())
    }
}

fn cmd_key(op: KeyOp) -> Result<(), String> {
    let store = KeyringStore;
    let kind_of = |mcp: bool| if mcp { KeyKind::Mcp } else { KeyKind::Rest };
    match op {
        KeyOp::Set { role, clipboard, mcp } => {
            let kind = kind_of(mcp);
            let raw = if clipboard { read_clipboard_key(kind)? } else { read_key_input(role, kind)? };
            let key = normalize_key_input(&raw);
            match check_key_format_kind(&key, kind) {
                KeyCheck::Reject(m) => return Err(format!("{m}. 저장하지 않았습니다.")),
                KeyCheck::Warn(m) => eprintln!("경고: {m}"),
                KeyCheck::Ok => {}
            }
            store.set_kind(role, kind, &key)?;
            drop(key);
            println!(
                "{}({role}) {}를 OS 자격 증명 저장소에 저장했습니다 (값은 표시하지 않음).",
                role.label(),
                kind.label()
            );
            if mcp {
                println!("이 키는 {}({role}) 에이전트 실행 때만 IEUM_{}_MCP_KEY로 전달됩니다.", role.label(), role.as_str().to_ascii_uppercase());
            } else {
                println!("확인: ieum-connect check {role}");
            }
            Ok(())
        }
        KeyOp::Clear { role, mcp } => {
            let kind = kind_of(mcp);
            if store.clear_kind(role, kind)? {
                println!("{}({role}) {}를 삭제했습니다.", role.label(), kind.label());
            } else {
                println!("{}({role}) {}가 원래 없습니다.", role.label(), kind.label());
            }
            Ok(())
        }
        KeyOp::Status => {
            let show = |r: Result<Option<String>, String>| match r {
                Ok(Some(_)) => "있음".to_string(),
                Ok(None) => "없음".to_string(),
                Err(e) => format!("확인 불가 ({e})"),
            };
            for role in Role::ALL {
                println!(
                    "{:<7} {}  조회 키 {} · MCP 키 {}",
                    role.as_str(),
                    role.label(),
                    show(store.get(role)),
                    show(store.get_kind(role, KeyKind::Mcp))
                );
            }
            Ok(())
        }
    }
}

/// Device-code style pairing: no key passes through the clipboard, chat or screen.
/// 역할 여러 개를 코드 하나로 연결한다.
fn cmd_pair(path: &Path, roles: Vec<Role>, mcp: bool) -> Result<(), String> {
    let cfg = config::load_config(path)?;
    let mut roles = roles;
    roles.dedup();
    if roles.is_empty() {
        roles = cfg.enabled_roles();
    }
    if roles.is_empty() {
        return Err("연결할 역할을 지정하세요 (예: ieum-connect pair dots duet)".into());
    }
    let origin = cfg.origin.trim_end_matches('/').to_string();
    let req = StartRequest {
        roles: roles.clone(),
        mcp,
        host: pair::host_name(),
    };
    let mut on_code = |s: &pair::StartResponse| {
        println!("\n  ==============================");
        println!("     확인 코드:  {}", s.code);
        println!("  ==============================\n");
        println!(
            "이음 협업 운영 → PC 연결 도구에 위 코드를 입력하고 'PC 연결 승인'을 누르세요. 역할: {}{}",
            s.roles.iter().map(|r| format!("{}({r})", r.label())).collect::<Vec<_>>().join(", "),
            if s.mcp { " · MCP 키 함께 발급(이전 MCP 키는 바뀜)" } else { "" }
        );
        println!("주소: {origin}/room#operations  ({}분 안에 승인, 기다리는 중…)", s.expires_in / 60);
    };
    let out = pair::pair_and_store(&origin, &req, &KeyringStore, &mut on_code, None)?;
    for (r, m) in &out.stored {
        println!(
            "승인됨: {}({r}) 조회 키{}를 Windows 자격 증명에 저장했습니다 (값은 표시하지 않음).",
            r.label(),
            if *m { "·MCP 키" } else { "" }
        );
    }
    for r in &out.missing {
        println!("승인 안 됨: {}({r}) · 협업실을 최신 버전으로 업데이트한 뒤 다시 실행하세요", r.label());
    }
    println!("확인: ieum-connect check");
    if out.stored.is_empty() {
        return Err("저장한 키가 없습니다".into());
    }
    Ok(())
}

fn cmd_check(path: &Path, only: Option<Role>) -> Result<(), String> {
    let cfg = config::load_config(path)?;
    let roles: Vec<Role> = match only {
        Some(r) => vec![r],
        None => cfg.roles.keys().copied().collect(),
    };
    if roles.is_empty() {
        return Err("설정에 역할이 없습니다. [roles.<역할>] 표를 추가하세요.".into());
    }
    let store = KeyringStore;
    let client = Client::new(&cfg.origin);
    let mut failed = 0;
    println!("서버: {}", cfg.origin);
    for role in roles {
        let label = format!("{:<7}", role.as_str());
        let key = match store.get(role) {
            Ok(Some(k)) => k,
            Ok(None) => {
                println!("{label} 키 없음 · ieum-connect key set {role}");
                failed += 1;
                continue;
            }
            Err(e) => {
                println!("{label} {e}");
                failed += 1;
                continue;
            }
        };
        let r = client.fetch(role, Endpoint::Check, &key);
        drop(key);
        match r {
            Ok(resp) => {
                let next = resp
                    .next
                    .as_ref()
                    .map(|n| format!("{} #{}", n.scope, n.id))
                    .unwrap_or_else(|| "없음".into());
                println!(
                    "{label} 연결 정상 · needs_attention={} · next={next}{}{} · 권장 간격 {}초",
                    resp.needs_attention,
                    resp.action
                        .as_deref()
                        .map(|a| format!(" · action={a}"))
                        .unwrap_or_default(),
                    if resp.guidance_update() { " · 지침 갱신" } else { "" },
                    resp.poll_after_seconds.unwrap_or(0)
                );
            }
            Err(e) => {
                println!("{label} {e}");
                failed += 1;
            }
        }
    }
    if failed > 0 {
        Err(format!("{failed}개 역할 확인 실패"))
    } else {
        Ok(())
    }
}

#[cfg(windows)]
fn detach_console() {
    extern "system" {
        fn FreeConsole() -> i32;
    }
    // SAFETY: 인자 없는 Win32 호출. 실패해도 무시한다.
    unsafe {
        FreeConsole();
    }
}

#[cfg(not(windows))]
fn detach_console() {}

fn cmd_run(path: &Path, background: bool) -> Result<(), String> {
    let cfg: Config = config::load_config(path)?;
    if cfg.enabled_roles().is_empty() {
        return Err("활성(enabled = true) 역할이 없습니다. 'ieum-connect setup'으로 역할을 고르세요.".into());
    }
    let lock_path = config::sibling(path, lock::LOCK_FILE);
    let _lock = lock::acquire(&lock_path)?;
    if background {
        detach_console();
    }
    let logger = Arc::new(Logger::new(
        config::sibling(path, LOG_FILE),
        DEFAULT_MAX_BYTES,
        !background,
    ));
    let service = Service::start(
        &cfg,
        path,
        logger.clone(),
        Arc::new(StateStore::load(config::sibling(path, STATE_FILE))),
        Arc::new(KeyringStore),
    )?;
    {
        let s = service.shutdown_flag();
        let lg = logger.clone();
        let _ = ctrlc::set_handler(move || {
            if !s.swap(true, Ordering::SeqCst) {
                lg.log("main", "종료 요청 받음 · 실행 중인 에이전트를 정리하고 끝냅니다");
            }
        });
    }
    service.wait();
    logger.log("main", "모든 역할 종료");
    Ok(())
}

fn cmd_status(path: &Path) -> Result<(), String> {
    println!("설정 파일: {} ({})", path.display(), if path.exists() { "있음" } else { "없음 · ieum-connect init" });
    println!("로그 파일: {}", config::sibling(path, LOG_FILE).display());
    let running = lock::is_held(&config::sibling(path, lock::LOCK_FILE));
    let tray = lock::is_held(&config::sibling(path, ieum_connect::tray_lock_file()));
    println!(
        "상주 실행: {}",
        match (running, tray) {
            (_, true) => "실행 중 (트레이)",
            (true, false) => "실행 중",
            _ => "멈춤 · ieum-connect setup 또는 ieum-connect run",
        }
    );
    let cfg = if path.exists() {
        match config::load_config(path) {
            Ok(c) => Some(c),
            Err(e) => {
                println!("설정 오류: {e}");
                None
            }
        }
    } else {
        None
    };
    if let Some(c) = &cfg {
        println!("서버: {}", c.origin);
    }
    let state = read_state(&config::sibling(path, STATE_FILE)).unwrap_or_default();
    if let Ok(id) = std::fs::read_to_string(config::sibling(path, ieum_connect::remote::DEVICE_ID_FILE)) {
        println!("기기 ID: {} (협업실 원격 관리용, 비밀 아님)", id.trim());
    }
    if let Some(n) = state.notice_line() {
        println!("알림: {n}");
    }
    if !state.remote_paused.is_empty() {
        let who = if state.remote_paused.iter().any(|r| r == "*") {
            "전체".to_string()
        } else {
            state.remote_paused.join(", ")
        };
        println!("협업실에서 일시 중지: {who} (풀기: 협업실에서 다시 시작 · 또는 트레이 메뉴 '다시 시작')");
    }
    let store = KeyringStore;
    for role in Role::ALL {
        let rc = cfg.as_ref().and_then(|c| c.roles.get(&role));
        let setting = match rc {
            None => "설정 없음".to_string(),
            Some(rc) => format!(
                "{} · 간격 {} · 실행 {} · 제한 {}초",
                if rc.enabled { "활성" } else { "비활성" },
                rc.interval_seconds
                    .map(|s| format!("{s}초"))
                    .unwrap_or_else(|| "서버 권장".into()),
                rc.command.first().map(String::as_str).unwrap_or("-"),
                rc.timeout_seconds
            ),
        };
        let has = |r: Result<Option<String>, String>| match r {
            Ok(Some(_)) => "있음",
            Ok(None) => "없음",
            Err(_) => "확인 불가",
        };
        let key = has(store.get(role));
        let mcp = has(store.get_kind(role, KeyKind::Mcp));
        println!("\n[{}] {} · {setting} · 조회 키 {key} · MCP 키 {mcp}", role.as_str(), role.label());
        if let Some(s) = state.roles.get(role.as_str()) {
            if let Some(t) = &s.last_poll_at {
                println!("  마지막 조회: {t} · {}", s.last_poll_result.as_deref().unwrap_or("-"));
            }
            if let Some(t) = &s.last_run_at {
                println!(
                    "  마지막 실행: {t} · {} · {}",
                    s.last_run_target.as_deref().unwrap_or("-"),
                    s.last_run_result.as_deref().unwrap_or("-")
                );
            }
            if let Some(e) = &s.last_error {
                println!("  마지막 오류: {e}");
            }
            if let Some(r) = &s.stopped {
                println!("  중지됨: {r}");
            }
        }
    }
    Ok(())
}

fn cmd_install(custom_config: Option<&Path>) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| format!("실행 파일 경로 확인 실패: {e}"))?;
    let cfg_abs = match custom_config {
        Some(p) => Some(std::fs::canonicalize(p).map_err(|e| format!("설정 경로 확인 실패: {e}"))?),
        None => None,
    };
    let cfg_abs = cfg_abs.map(|p| strip_verbatim(&p));
    // 트레이 exe가 옆에 있으면 트레이를, 없으면 콘솔 상주 실행을 등록
    let tray = schedule::tray_exe_beside(&exe);
    let (msg, line) = if tray.is_file() {
        (
            schedule::install_tray(&tray, cfg_abs.as_deref())?,
            schedule::tray_command(&tray, cfg_abs.as_deref()),
        )
    } else {
        (
            schedule::install(&exe, cfg_abs.as_deref())?,
            schedule::task_command(&exe, cfg_abs.as_deref()),
        )
    };
    println!("{msg}");
    println!("실행 명령: {line}");
    println!("해제: ieum-connect uninstall");
    Ok(())
}

/// canonicalize가 붙이는 \\?\ 접두어 제거
fn strip_verbatim(p: &Path) -> PathBuf {
    let s = p.to_string_lossy();
    match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => PathBuf::from(rest),
        _ => p.to_path_buf(),
    }
}

#[cfg(test)]
mod key_input_tests {
    use super::pick_key;
    #[test]
    fn picks_first_irp_token() {
        assert_eq!(pick_key("\r\n  \"irp_abc\"\r\nnext", "irp_").as_deref(), Some("irp_abc"));
        assert_eq!(pick_key("no key here", "irp_"), None);
        assert_eq!(pick_key("x 'ieum_ab' irp_c", "ieum_").as_deref(), Some("ieum_ab"));
    }

    #[test]
    fn cli_parses_new_commands() {
        use super::{Cli, Cmd, KeyOp};
        use clap::Parser;
        let c = Cli::try_parse_from(["ieum-connect"]).unwrap();
        assert!(c.cmd.is_none(), "인자 없음 → 마법사");
        let c = Cli::try_parse_from(["ieum-connect", "setup", "--origin", "https://a.dev", "--roles", "dots,duet", "--yes"]).unwrap();
        match c.cmd {
            Some(Cmd::Setup { origin, roles, yes, .. }) => {
                assert_eq!(origin.as_deref(), Some("https://a.dev"));
                assert_eq!(roles.unwrap(), vec![ieum_connect::Role::Dots, ieum_connect::Role::Duet]);
                assert!(yes);
            }
            _ => panic!(),
        }
        // 협업실 배치 파일이 쓰는 형식
        let c = Cli::try_parse_from(["ieum-connect", "setup", "--roles", "dots,gemini", "--cli", "dots=codex,gemini=agy", "--yes"]).unwrap();
        match c.cmd {
            Some(Cmd::Setup { cli, .. }) => assert_eq!(
                cli,
                vec![
                    (ieum_connect::Role::Dots, ieum_connect::clis::Cli::Codex),
                    (ieum_connect::Role::Gemini, ieum_connect::clis::Cli::Antigravity)
                ]
            ),
            _ => panic!(),
        }
        for bad in ["dots", "dots=bash", "owner=codex"] {
            assert!(Cli::try_parse_from(["ieum-connect", "setup", "--cli", bad]).is_err(), "{bad}");
        }
        let c = Cli::try_parse_from(["ieum-connect", "pair", "dots"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Pair { ref roles, mcp: false }) if roles.len() == 1));
        let c = Cli::try_parse_from(["ieum-connect", "pair", "dots", "duet", "--mcp"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Pair { ref roles, mcp: true }) if roles.len() == 2));
        let c = Cli::try_parse_from(["ieum-connect", "key", "del", "dots", "--mcp"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Key { op: KeyOp::Clear { mcp: true, .. } })));
        let c = Cli::try_parse_from(["ieum-connect", "key", "set", "muse", "--mcp"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Key { op: KeyOp::Set { mcp: true, .. } })));
        use super::CliOp;
        let c = Cli::try_parse_from(["ieum-connect", "cli"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Cli { op: None })), "안내 모드");
        let c = Cli::try_parse_from(["ieum-connect", "cli", "status"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Cli { op: Some(CliOp::Status) })));
        let c = Cli::try_parse_from(["ieum-connect", "cli", "install", "codex", "--yes"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Cli { op: Some(CliOp::Install { ref name, yes: true }) }) if name == "codex"));
        let c = Cli::try_parse_from(["ieum-connect", "cli", "login", "gemini"]).unwrap();
        assert!(matches!(c.cmd, Some(Cmd::Cli { op: Some(CliOp::Login { ref name }) }) if name == "gemini"));
        assert!(super::parse_agent_cli("robot").is_err());
    }
}
