//! AI 에이전트 CLI(claude·codex·agy·gemini·grok·muse) 설치·로그인 도우미.
//!
//! 확인한 사실(2026-12, 추측 아님):
//! - npm 패키지: `npm view <패키지> name version`
//!   claude → @anthropic-ai/claude-code (Node 18+), codex → @openai/codex (Node 16+),
//!   gemini → @google/gemini-cli (Node 20+)
//! - Node.js 설치: nodejs.org 공식 압축본을 내 계정 폴더에(관리자 확인·약관 질문 없음, shared/node-install.ps1), 안 되면
//!   `winget install -e --id OpenJS.NodeJS.LTS` (`winget show --id OpenJS.NodeJS.LTS -e`로 확인)
//! - 로그인 명령(--help로 확인):
//!   codex → `codex login` / 상태 `codex login status` ("Not logged in"이면 종료 코드 1)
//!   claude → `claude auth login` / 상태 `claude auth status --json` ({"loggedIn": true|false})
//!   gemini → 로그인 명령 없음, 첫 실행(`gemini`)에서 인증. 상태 명령도 없어 ~/.gemini/oauth_creds.json·API 키 변수로 추정
//!   agy → npm이 아니라 구글 공식 PowerShell 스크립트로 설치(`irm https://antigravity.google/cli/install.ps1 | iex`,
//!   %LOCALAPPDATA%\agy\bin). 로그인 `agy login` / 상태 `agy login --status` (로그인됨 0, 아니면 1)
//!   grok → xAI 공식 스크립트, ~/.grok/bin. 로그인 `grok login`. 상태 명령이 없어 ~/.grok/auth.json이 비었는지만 본다(값은 쓰지 않음)
//!   muse → Meta 공식 스크립트, %LOCALAPPDATA%\Programs\muse. 로그인 명령이 없어 `muse` 첫 화면에서 로그인
//!
//! 전역 설치·로그인은 항목마다 동의를 받은 뒤에만 실행한다. 프로그램은 주어진 PATH 폴더에서만 찾는다(시험은 가짜 .cmd).

use crate::clis::{self, parse_version, Cli, Detected};
use crate::command::{foreign_mcp_key_vars, resolve_program_in, run_capture};
use std::io::{BufRead, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 로그인 창 실행 함수 (프로그램, 인자) → 정상 종료 여부
pub type LoginFn<'a> = dyn Fn(&Path, &[String]) -> Result<bool, String> + 'a;

/// Node.js winget 패키지 ID
pub const NODE_WINGET_ID: &str = "OpenJS.NodeJS.LTS";
/// winget이 없을 때 안내 주소
pub const NODE_URL: &str = "https://nodejs.org";
/// 짧은 확인 명령 제한 시간
const QUICK: Duration = Duration::from_secs(20);
/// 출력을 모아 실행하는 설치 명령 제한 시간 (시험·숨김 실행)
const INSTALL_TIMEOUT: Duration = Duration::from_secs(20 * 60);

pub fn npm_package(cli: Cli) -> &'static str {
    match cli {
        Cli::Claude => "@anthropic-ai/claude-code",
        Cli::Codex => "@openai/codex",
        // npm 패키지가 아님 (install_text·ensure_cli가 따로 처리)
        Cli::Antigravity | Cli::Grok | Cli::Muse => "",
        Cli::Gemini => "@google/gemini-cli",
    }
}

/// 패키지가 요구하는 Node.js 최소 주 버전 (package.json engines)
pub fn min_node_major(cli: Cli) -> u32 {
    match cli {
        Cli::Claude => 18,
        Cli::Codex => 16,
        Cli::Antigravity | Cli::Grok | Cli::Muse => 0,
        Cli::Gemini => 20,
    }
}

pub fn install_args(cli: Cli) -> Vec<String> {
    vec!["install".into(), "-g".into(), npm_package(cli).into()]
}

/// 화면에 보일 설치 명령 (예: npm install -g @openai/codex)
pub fn install_text(cli: Cli) -> String {
    if let Some(script) = cli.install_script() {
        return script.into();
    }
    format!("npm {}", install_args(cli).join(" "))
}

pub fn winget_node_args() -> Vec<String> {
    // 처음 쓰는 PC에서는 winget이 스토어 약관을 묻는데 창 화면에서는 답할 수 없다(0x8a150042)
    // → 스토어 원본을 빼고 답을 미리 붙인다
    ["install", "-e", "--id", NODE_WINGET_ID, "--source", "winget", "--accept-source-agreements", "--accept-package-agreements"]
        .map(String::from)
        .to_vec()
}

/// Node.js 공식 배포 주소
pub const NODE_DIST_URL: &str = "https://nodejs.org/dist";
const NODE_SCRIPT: &str = include_str!("../../shared/node-install.ps1");

/// 공식 압축본으로 Node.js를 dest에 설치하는 PowerShell 인자. user_path: 내 계정 PATH에도 더한다
pub fn node_zip_args(base: &str, dest: &Path, user_path: bool) -> Vec<String> {
    let q = |s: &str| format!("'{}'", s.replace('\'', "''"));
    let dest = q(&dest.to_string_lossy());
    let path = if user_path { format!("Add-IeumUserPath @({dest}, (Join-Path $env:APPDATA 'npm'))") } else { String::new() };
    let script = format!(
        "[Console]::OutputEncoding = [Text.Encoding]::UTF8\n{NODE_SCRIPT}\ntry {{ Install-IeumNode {} {dest}; {path} }} catch {{ Write-Output $_.Exception.Message; exit 1 }}",
        q(base)
    );
    ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script].map(String::from).to_vec()
}

/// 이 도구가 Node.js를 두는 폴더 (%LOCALAPPDATA%\Programs\ieum-node)
pub fn own_node_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|l| PathBuf::from(l).join("Programs").join("ieum-node"))
}

pub fn winget_node_text() -> String {
    format!("winget {}", winget_node_args().join(" "))
}

/// 로그인 상태 추정
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Login {
    Yes,
    No,
    /// 확인할 방법이 없거나 결과를 해석하지 못함
    Unknown,
}

impl Login {
    pub fn label(self) -> &'static str {
        match self {
            Login::Yes => "로그인됨",
            Login::No => "로그인 필요",
            Login::Unknown => "확인 불가",
        }
    }
}

/// `claude --help`에 auth 하위 명령이 있는가 (없으면 예전 버전: 첫 실행 로그인)
pub fn claude_has_auth(help: Option<&str>) -> bool {
    help.map(|h| h.lines().any(|l| {
        let t = l.trim_start();
        t == "auth" || t.starts_with("auth ") || t.starts_with("auth\t")
    }))
    .unwrap_or(true)
}

/// 로그인 명령 인자와 안내 한 줄
pub fn login_args(cli: Cli, help: Option<&str>) -> (Vec<String>, &'static str) {
    match cli {
        Cli::Codex => (vec!["login".into()], "브라우저에서 로그인을 마치면 창이 저절로 닫힙니다"),
        Cli::Claude if claude_has_auth(help) => (
            vec!["auth".into(), "login".into()],
            "브라우저에서 로그인을 마치면 창이 저절로 닫힙니다",
        ),
        Cli::Claude => (Vec::new(), "로그인을 마친 뒤 /exit 를 입력해 창을 닫으세요"),
        Cli::Antigravity => (vec!["login".into()], "브라우저에서 구글 계정으로 로그인을 마치면 창이 저절로 닫힙니다"),
        Cli::Grok => (vec!["login".into()], "브라우저에서 SuperGrok·X Premium+ 구독 계정으로 로그인하세요 (유료)"),
        Cli::Muse => (Vec::new(), "Muse Code를 구독한 메타 계정으로 로그인한 뒤 창을 닫으세요 (유료)"),
        Cli::Gemini => (
            vec!["cli".into(), "gemini-key".into()],
            "aistudio.google.com/apikey에서 만든 무료 API 키를 붙여 넣으세요 (구글 개인 로그인은 지원 종료)",
        ),
    }
}

/// 화면에 보일 로그인 명령 (예: codex login, gemini)
pub fn login_text(cli: Cli, help: Option<&str>) -> String {
    if cli == Cli::Gemini {
        return "ieum-connect cli gemini-key".into();
    }
    let (args, _) = login_args(cli, help);
    std::iter::once(cli.name().to_string()).chain(args).collect::<Vec<_>>().join(" ")
}

/// 로그인 상태 확인 명령 인자 (없으면 None)
pub fn login_status_args(cli: Cli, help: Option<&str>) -> Option<Vec<String>> {
    match cli {
        Cli::Codex => Some(vec!["login".into(), "status".into()]),
        Cli::Claude if claude_has_auth(help) => Some(vec!["auth".into(), "status".into(), "--json".into()]),
        Cli::Antigravity => Some(vec!["login".into(), "--status".into()]),
        Cli::Claude | Cli::Gemini | Cli::Grok | Cli::Muse => None,
    }
}

/// 상태 명령 결과 해석
/// - codex: "Not logged in" → No, 성공 + "Logged in" → Yes
/// - claude: JSON {"loggedIn": bool}
pub fn parse_login_status(cli: Cli, ok: bool, stdout: &str, stderr: &str) -> Login {
    let text = format!("{stdout}\n{stderr}");
    match cli {
        Cli::Codex => {
            if text.contains("Not logged in") {
                Login::No
            } else if ok && text.contains("Logged in") {
                Login::Yes
            } else {
                Login::Unknown
            }
        }
        Cli::Claude => {
            let start = stdout.find('{');
            let end = stdout.rfind('}');
            if let (Some(a), Some(b)) = (start, end) {
                if let Ok(v) = serde_json::from_str::<serde_json::Value>(&stdout[a..=b]) {
                    if let Some(b) = v.get("loggedIn").and_then(|x| x.as_bool()) {
                        return if b { Login::Yes } else { Login::No };
                    }
                }
            }
            if text.contains("Not logged in") {
                Login::No
            } else {
                Login::Unknown
            }
        }
        // 로그인됨이면 종료 코드 0 ("Signed in as …"), 아니면 1
        Cli::Antigravity => {
            if ok && text.contains("Signed in") {
                Login::Yes
            } else if ok {
                Login::Unknown
            } else {
                Login::No
            }
        }
        Cli::Gemini | Cli::Grok | Cli::Muse => Login::Unknown,
    }
}

/// JSON 파일의 `at` 위치에 비어 있지 않은 객체가 있는가 (로그인 파일 확인용. 값은 읽어 내지 않음)
fn json_has_entries(path: &Path, at: &str) -> Option<bool> {
    let text = std::fs::read_to_string(path).ok()?;
    let v: serde_json::Value = serde_json::from_str(text.trim_start_matches('\u{feff}')).ok()?;
    Some(v.pointer(at).and_then(|x| x.as_object()).is_some_and(|o| !o.is_empty()))
}

/// Grok 로그인 추정: `grok login`이 쓰는 auth.json에 내용이 있거나 XAI_API_KEY가 있으면 로그인됨
pub fn grok_login_guess(grok_dir: &Path, has_env: &dyn Fn(&str) -> bool) -> Login {
    if json_has_entries(&grok_dir.join("auth.json"), "") == Some(true) || has_env("XAI_API_KEY") {
        Login::Yes
    } else {
        Login::No
    }
}

/// Muse 로그인 추정: 저장 위치가 공식 설명서에 없어, 찾지 못하면 '필요'가 아니라 '확인 불가'
pub fn muse_login_guess(muse_dir: &Path, has_env: &dyn Fn(&str) -> bool) -> Login {
    if json_has_entries(&muse_dir.join("auth.json"), "/providers/meta") == Some(true) || has_env("META_API_KEY") {
        Login::Yes
    } else {
        Login::Unknown
    }
}

/// Gemini 인증 방식 (~/.gemini/settings.json의 security.auth.selectedType)
pub fn gemini_auth_type(gemini_dir: &Path) -> Option<String> {
    let text = std::fs::read_to_string(gemini_dir.join("settings.json")).ok()?;
    let v: serde_json::Value = serde_json::from_str(&text).ok()?;
    v.pointer("/security/auth/selectedType").and_then(|x| x.as_str()).map(String::from)
}

/// ~/.gemini/.env에 GEMINI_API_KEY 값이 있는지 (Gemini CLI가 실행 때 읽는 파일)
pub fn gemini_env_has_key(gemini_dir: &Path) -> bool {
    std::fs::read_to_string(gemini_dir.join(".env"))
        .map(|t| t.lines().any(|l| l.trim().strip_prefix("GEMINI_API_KEY=").is_some_and(|v| !v.trim().trim_matches('"').is_empty())))
        .unwrap_or(false)
}

/// Gemini API 키 저장: ~/.gemini/.env의 GEMINI_API_KEY를 바꾸고(다른 줄은 그대로)
/// settings.json 인증 방식을 gemini-api-key로 (다른 설정·MCP 서버는 그대로)
pub fn save_gemini_key(gemini_dir: &Path, key: &str) -> Result<(), String> {
    std::fs::create_dir_all(gemini_dir).map_err(|e| format!("{}: {e}", gemini_dir.display()))?;
    let env_path = gemini_dir.join(".env");
    let old = std::fs::read_to_string(&env_path).unwrap_or_default();
    let mut lines: Vec<String> = old.lines().filter(|l| !l.trim().starts_with("GEMINI_API_KEY=")).map(String::from).collect();
    lines.push(format!("GEMINI_API_KEY={key}"));
    std::fs::write(&env_path, lines.join("\n") + "\n").map_err(|e| format!("{}: {e}", env_path.display()))?;
    let set_path = gemini_dir.join("settings.json");
    let mut v: serde_json::Value = std::fs::read_to_string(&set_path)
        .ok()
        .and_then(|t| serde_json::from_str(&t).ok())
        .unwrap_or_else(|| serde_json::json!({}));
    let obj = v.as_object_mut().ok_or_else(|| format!("{} 형식이 JSON 객체가 아닙니다", set_path.display()))?;
    let sec = obj.entry("security").or_insert_with(|| serde_json::json!({}));
    if !sec.is_object() {
        *sec = serde_json::json!({});
    }
    let auth = sec.as_object_mut().unwrap().entry("auth").or_insert_with(|| serde_json::json!({}));
    if !auth.is_object() {
        *auth = serde_json::json!({});
    }
    auth["selectedType"] = serde_json::json!("gemini-api-key");
    let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;
    std::fs::write(&set_path, text + "\n").map_err(|e| format!("{}: {e}", set_path.display()))
}

/// Google에 키를 한 번 확인(모델 목록 1개, 키는 주소가 아니라 머리글로)한 뒤 저장. 돌려주는 값은 안내 문구
pub fn check_and_save_gemini_key(gemini_dir: &Path, raw: &str) -> Result<String, String> {
    let key = raw.trim().trim_matches('"');
    if key.len() < 20 || key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err("키 모양이 아닙니다(공백·짧음) · 저장하지 않았습니다".into());
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(15)).user_agent(crate::USER_AGENT).build();
    let note = match agent
        .get("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1")
        .set("x-goog-api-key", key)
        .call()
    {
        Ok(_) => "키를 확인하고 저장했습니다",
        Err(ureq::Error::Status(code, _)) if [400, 401, 403].contains(&code) => {
            return Err(format!("Google이 키를 거부했습니다 (HTTP {code}) · 저장하지 않았습니다 · 키를 다시 복사해 보세요"));
        }
        Err(_) => "Google에 연결하지 못해 확인 없이 저장했습니다",
    };
    save_gemini_key(gemini_dir, key)?;
    Ok(note.into())
}

/// Gemini 로그인 추정
/// - 인증 방식이 oauth-personal(구글 개인 로그인)이면 지원 종료라 로그인 안 됨으로 본다
/// - API 키(환경 변수·~/.gemini/.env)나 OAuth 자격 파일(Vertex 등)이 있으면 로그인됨
pub fn gemini_login_guess(gemini_dir: &Path, has_env: &dyn Fn(&str) -> bool) -> Login {
    if gemini_auth_type(gemini_dir).as_deref() == Some("oauth-personal") {
        return Login::No;
    }
    if gemini_dir.join("oauth_creds.json").is_file()
        || gemini_env_has_key(gemini_dir)
        || ["GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI"].iter().any(|v| has_env(v))
    {
        Login::Yes
    } else {
        Login::No
    }
}

fn env_set(name: &str) -> bool {
    std::env::var_os(name).map(|v| !v.is_empty()).unwrap_or(false)
}

/// "v20.11.1" → 20
pub fn node_major(version: &str) -> Option<u32> {
    version.trim().trim_start_matches('v').split('.').next()?.parse().ok()
}

/// 새 콘솔 창에서 로그인 명령을 실행하고 끝날 때까지 기다린다 (실제 사용)
pub fn open_login_window(program: &Path, args: &[String]) -> Result<bool, String> {
    let mut cmd = std::process::Command::new(program);
    cmd.args(args);
    for name in foreign_mcp_key_vars("", std::env::vars_os().filter_map(|(k, _)| k.into_string().ok())) {
        cmd.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        cmd.creation_flags(CREATE_NEW_CONSOLE);
    }
    cmd.status()
        .map(|s| s.success())
        .map_err(|e| format!("로그인 창을 열지 못했습니다: {e}"))
}

/// 바깥 세계와의 접점 (시험에서 바꿔 끼움)
pub struct ToolEnv<'a> {
    /// 프로그램을 찾을 폴더 (PATH)
    pub path_dirs: Vec<PathBuf>,
    pub pathext: String,
    /// Gemini 설정 폴더 (~/.gemini)
    pub gemini_dir: PathBuf,
    /// Node.js 폴더. 첫 칸에 공식 압축본을 풀고, winget 설치 뒤에는 모두 PATH에 더한다
    pub node_dirs: Vec<PathBuf>,
    /// true: 설치 출력을 화면에 그대로 보이고, 새 PATH를 이 프로세스 환경에도 반영 (실제 사용)
    /// false: 출력을 모아 결과만 표시, 프로세스 환경은 건드리지 않음 (시험)
    pub live: bool,
    /// 있으면 설치 창(콘솔)을 띄우지 않고 출력 한 줄마다 부른다 (창 화면의 진행 기록)
    pub progress: Option<&'a dyn Fn(&str)>,
    /// 로그인 창 실행 (새 콘솔, 끝날 때까지 대기)
    pub open_login: &'a LoginFn<'a>,
    /// 환경 변수 확인 (Gemini API 키 추정용)
    pub has_env: &'a dyn Fn(&str) -> bool,
}

/// 설치·로그인에서 바깥 세계와 닿는 부분 (마법사 SetupEnv에 넣어 시험에서 바꿔 끼움)
pub struct InstallHooks<'a> {
    /// true: 설치 출력을 화면에 그대로, 새 PATH를 이 프로세스에도 반영 (실제 사용)
    pub live: bool,
    /// 있으면 설치 출력을 콘솔 대신 여기로 (창 화면)
    pub progress: Option<&'a dyn Fn(&str)>,
    /// Node.js 폴더 (실제: 첫 칸 own_node_dir, 다음 %ProgramFiles%\nodejs)
    pub node_dirs: Vec<PathBuf>,
    /// 로그인 창 실행 (새 콘솔, 끝날 때까지 대기)
    pub open_login: &'a LoginFn<'a>,
    /// 환경 변수 확인 (Gemini API 키 추정용)
    pub has_env: &'a dyn Fn(&str) -> bool,
}

impl InstallHooks<'static> {
    /// 실제 사용: 화면 출력, %ProgramFiles%\nodejs, 새 콘솔 로그인 창, 프로세스 환경 변수
    pub fn from_process() -> Self {
        InstallHooks {
            live: true,
            progress: None,
            node_dirs: own_node_dir()
                .into_iter()
                .chain(["ProgramFiles", "ProgramW6432"].iter().filter_map(std::env::var_os).map(|pf| PathBuf::from(pf).join("nodejs")))
                .collect(),
            open_login: &open_login_window,
            has_env: &env_set,
        }
    }
}

impl<'a> InstallHooks<'a> {
    pub fn tool_env(&self, path_dirs: Vec<PathBuf>, pathext: String, gemini_dir: PathBuf) -> ToolEnv<'a> {
        ToolEnv {
            path_dirs,
            pathext,
            gemini_dir,
            node_dirs: self.node_dirs.clone(),
            live: self.live,
            progress: self.progress,
            open_login: self.open_login,
            has_env: self.has_env,
        }
    }
}

impl<'a> ToolEnv<'a> {
    /// 현재 프로세스 환경 기준
    pub fn from_process() -> ToolEnv<'static> {
        InstallHooks::from_process().tool_env(
            clis::process_path_dirs(),
            std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into()),
            crate::mcpreg::gemini_settings_path()
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_default(),
        )
    }

    pub fn find(&self, name: &str) -> Option<PathBuf> {
        resolve_program_in(name, &self.path_dirs, &self.pathext, cfg!(windows)).ok()
    }

    /// PATH 맨 앞에 폴더 추가 (이미 있으면 그대로). live면 이 프로세스 PATH에도 반영해
    /// 이후 실행하는 트레이·에이전트가 새 CLI를 찾게 한다.
    pub fn add_path_dir(&mut self, dir: &Path) {
        let same = |p: &PathBuf| {
            p.as_os_str().to_string_lossy().trim_end_matches(['\\', '/']).eq_ignore_ascii_case(
                dir.as_os_str().to_string_lossy().trim_end_matches(['\\', '/']),
            )
        };
        if self.path_dirs.iter().any(same) {
            return;
        }
        self.path_dirs.insert(0, dir.to_path_buf());
        if self.live {
            if let Ok(joined) = std::env::join_paths(&self.path_dirs) {
                std::env::set_var("PATH", joined);
            }
        }
    }

    /// 설치 명령 실행. live면 화면에 그대로 (사용자가 진행 상황·동의 질문을 봄), 아니면 출력을 모음
    fn run_install(&self, program: &Path, args: &[String]) -> Result<(bool, String), String> {
        if let Some(progress) = self.progress {
            run_lines(program, args, progress)
        } else if self.live {
            let mut cmd = std::process::Command::new(program);
            cmd.args(args);
            for name in foreign_mcp_key_vars("", std::env::vars_os().filter_map(|(k, _)| k.into_string().ok())) {
                cmd.env_remove(name);
            }
            let st = cmd.status().map_err(|e| format!("실행 실패 {}: {e}", program.display()))?;
            Ok((st.success(), st.code().map(|c| format!("종료 코드 {c}")).unwrap_or_default()))
        } else {
            let (ok, out, err) = run_capture(program, args, INSTALL_TIMEOUT)?;
            let lines: Vec<String> = format!("{out}\n{err}").lines().map(clean_line).filter(|l| !l.is_empty()).collect();
            Ok((ok, fail_reason(&lines)))
        }
    }

    fn version_of(&self, program: &Path) -> Option<String> {
        let (_, out, err) = run_capture(program, &["--version".to_string()], QUICK).ok()?;
        parse_version(&out).or_else(|| parse_version(&err))
    }
}

/// 콘솔 창 없이 실행하면서 출력 한 줄마다 progress를 부른다. (성공 여부, 실패 때 마지막 줄)
fn run_lines(program: &Path, args: &[String], progress: &dyn Fn(&str)) -> Result<(bool, String), String> {
    use std::io::Read;
    use std::process::Stdio;
    let mut cmd = std::process::Command::new(program);
    cmd.args(args).stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped());
    for name in foreign_mcp_key_vars("", std::env::vars_os().filter_map(|(k, _)| k.into_string().ok())) {
        cmd.env_remove(name);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| format!("실행 실패 {}: {e}", program.display()))?;
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let pipes: [Option<Box<dyn Read + Send>>; 2] = [
        child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
        child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>),
    ];
    for mut p in pipes.into_iter().flatten() {
        let tx = tx.clone();
        std::thread::spawn(move || {
            let (mut buf, mut line) = ([0u8; 4096], Vec::new());
            while let Ok(n) = p.read(&mut buf) {
                if n == 0 {
                    break;
                }
                for &b in &buf[..n] {
                    // 진행 막대는 줄바꿈 없이 \r로 덮어쓰므로 둘 다 줄 끝으로 본다
                    if b == b'\n' || b == b'\r' {
                        let _ = tx.send(String::from_utf8_lossy(&line).into_owned());
                        line.clear();
                    } else {
                        line.push(b);
                    }
                }
            }
            let _ = tx.send(String::from_utf8_lossy(&line).into_owned());
        });
    }
    drop(tx);
    let mut lines: Vec<String> = Vec::new();
    for l in rx {
        let l = clean_line(&l);
        // 회전 표시·진행 막대만 있는 줄은 뺀다
        if lines.last() != Some(&l) && l.chars().any(char::is_alphanumeric) {
            progress(&l);
            if lines.len() == 40 {
                lines.remove(0);
            }
            lines.push(l);
        }
    }
    let st = child.wait().map_err(|e| format!("실행 결과 확인 실패: {e}"))?;
    Ok((st.success(), fail_reason(&lines)))
}

/// 화면에 보여 줄 한 줄. PowerShell 오류는 끝이 "+ FullyQualifiedErrorId : …"라 까닭을 알 수 없으므로
/// "위치 줄:… / At line:…" 바로 앞의 설명을 쓴다. 그 밖에는 마지막 줄
fn fail_reason(lines: &[String]) -> String {
    let at = lines.iter().rposition(|l| l.starts_with("위치 ") || l.starts_with("At "));
    let ps = lines.last().is_some_and(|l| l.starts_with("+ FullyQualifiedErrorId"));
    let text = match at.filter(|&i| ps && i > 0) {
        // 긴 설명은 여러 줄로 나뉜다: "명령 : 설명"이 시작하는 줄까지 최대 4줄
        Some(i) => {
            let from = (i.saturating_sub(4)..i).rev().find(|&k| lines[k].contains(" : ")).unwrap_or(i - 1);
            let all = lines[from..i].join(" ");
            // 첫 문장이면 충분하다 ("이름이 정확한지 확인하고…"는 PowerShell의 상투 문구)
            all.find("다. ").map(|e| all[..e + "다.".len()].to_string()).unwrap_or(all)
        }
        None => lines.last().cloned().unwrap_or_default(),
    };
    text.chars().take(240).collect()
}

/// 터미널 색·커서 코드를 빼고 200자까지
fn clean_line(l: &str) -> String {
    let mut out = String::new();
    let mut it = l.chars().peekable();
    while let Some(c) = it.next() {
        if c == '\u{1b}' {
            if it.next_if_eq(&'[').is_some() {
                while it.next().is_some_and(|c| !('@'..='~').contains(&c)) {}
            }
        } else if !c.is_control() {
            out.push(c);
        }
    }
    out.trim().chars().take(200).collect()
}

/// 입출력과 동의 방식
pub struct Ask<'a> {
    pub out: &'a mut dyn Write,
    pub input: &'a mut dyn BufRead,
    /// 묻지 않고 동의 (--yes)
    pub yes: bool,
}

impl Ask<'_> {
    pub fn say(&mut self, text: &str) {
        let _ = writeln!(self.out, "{text}");
    }

    /// "[Y/n]" 질문. Enter·y·예 → 동의, n·아니오 → 거절, 입력 끝(EOF) → 거절. yes면 묻지 않고 동의.
    pub fn confirm(&mut self, question: &str) -> bool {
        if self.yes {
            let _ = writeln!(self.out, "{question} [Y/n]: Y  (자동)");
            return true;
        }
        let _ = write!(self.out, "{question} [Y/n]: ");
        let _ = self.out.flush();
        let mut line = String::new();
        match self.input.read_line(&mut line) {
            Ok(0) | Err(_) => {
                let _ = writeln!(self.out);
                false
            }
            Ok(_) => is_yes(&line),
        }
    }
}

/// 동의 입력 해석 (빈 입력 = 동의)
pub fn is_yes(answer: &str) -> bool {
    !matches!(
        answer.trim().to_lowercase().as_str(),
        "n" | "no" | "아니오" | "아니요" | "아니" | "ㄴ"
    )
}

/// CLI 하나의 상태
#[derive(Debug, Clone)]
pub struct CliState {
    pub cli: Cli,
    pub detected: Detected,
    pub login: Login,
}

/// 도구 전체 상태
#[derive(Debug, Clone, Default)]
pub struct ToolStatus {
    pub node: Option<(PathBuf, Option<String>)>,
    pub npm: Option<(PathBuf, Option<String>)>,
    pub winget: Option<PathBuf>,
    pub clis: Vec<CliState>,
}

impl ToolStatus {
    pub fn cli(&self, cli: Cli) -> Option<&CliState> {
        self.clis.iter().find(|c| c.cli == cli)
    }
}

/// 설치된 CLI의 로그인 상태 추정
pub fn login_state(cli: Cli, d: &Detected, env: &ToolEnv) -> Login {
    let Some(path) = &d.path else {
        return Login::Unknown;
    };
    if cli == Cli::Gemini {
        return gemini_login_guess(&env.gemini_dir, env.has_env);
    }
    // 시험에서는 가짜 홈(gemini_dir의 위 폴더)만 본다
    let home = env.gemini_dir.parent().unwrap_or(&env.gemini_dir);
    if cli == Cli::Grok {
        let dir = if env.live { crate::mcpreg::grok_home() } else { home.join(".grok") };
        return grok_login_guess(&dir, env.has_env);
    }
    if cli == Cli::Muse {
        let real = crate::mcpreg::muse_settings_path();
        let dir = if env.live { real.parent().map(Path::to_path_buf).unwrap_or_default() } else { home.join(".config").join("muse") };
        return muse_login_guess(&dir, env.has_env);
    }
    match login_status_args(cli, d.help.as_deref()) {
        Some(args) => match run_capture(path, &args, QUICK) {
            Ok((ok, out, err)) => parse_login_status(cli, ok, &out, &err),
            Err(_) => Login::Unknown,
        },
        None => Login::Unknown,
    }
}

/// node·npm·winget·세 CLI 상태 (설치 여부·버전·로그인 추정)
pub fn status(env: &ToolEnv) -> ToolStatus {
    let detected = clis::detect_all(&env.path_dirs, &env.pathext);
    let tool = |name: &str| env.find(name).map(|p| {
        let v = env.version_of(&p);
        (p, v)
    });
    ToolStatus {
        node: tool("node"),
        npm: tool("npm"),
        winget: env.find("winget"),
        clis: detected
            .into_iter()
            .map(|(cli, d)| {
                let login = login_state(cli, &d, env);
                CliState { cli, detected: d, login }
            })
            .collect(),
    }
}

/// `ieum-connect cli status` 표
pub fn format_status(st: &ToolStatus) -> String {
    let mut s = String::new();
    let line = |name: &str, t: &Option<(PathBuf, Option<String>)>, hint: &str| match t {
        Some((p, v)) => format!("  {name:<8} 있음  {:<10} {}\n", v.as_deref().unwrap_or("-"), p.display()),
        None => format!("  {name:<8} 없음  {:<10} {hint}\n", "-"),
    };
    s.push_str("도구\n");
    s.push_str(&line("Node.js", &st.node, &format!("설치: {}", winget_node_text())));
    s.push_str(&line("npm", &st.npm, "Node.js와 함께 설치됨"));
    s.push_str(&match &st.winget {
        Some(p) => format!("  {:<8} 있음  {:<10} {}\n", "winget", "-", p.display()),
        None => format!("  {:<8} 없음  {:<10} Node.js는 {NODE_URL} 에서 설치\n", "winget", "-"),
    });
    s.push_str("\nAI CLI\n");
    for c in &st.clis {
        let d = &c.detected;
        match &d.path {
            Some(p) => {
                let login = match c.login {
                    Login::Yes => "로그인됨".to_string(),
                    Login::No => format!("로그인 필요 → ieum-connect cli login {}", c.cli),
                    Login::Unknown => format!("로그인 확인 불가 → 필요하면 ieum-connect cli login {}", c.cli),
                };
                s.push_str(&format!(
                    "  {:<8} 있음  {:<10} {login}\n           {}\n",
                    c.cli.name(),
                    d.version.as_deref().unwrap_or("-"),
                    p.display()
                ));
            }
            None => {
                let why = if d.ps1_only { ".ps1만 있음 · " } else { "" };
                s.push_str(&format!(
                    "  {:<8} 없음  {:<10} {why}설치 → ieum-connect cli install {}  ({})\n",
                    c.cli.name(),
                    "-",
                    c.cli,
                    install_text(c.cli)
                ));
            }
        }
    }
    s
}

/// 설치 결과
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum InstallResult {
    /// 이미 있었음
    Present(PathBuf),
    /// 새로 설치함
    Installed(PathBuf),
    /// 사용자가 거절
    Declined,
    Failed(String),
}

impl InstallResult {
    pub fn path(&self) -> Option<&Path> {
        match self {
            InstallResult::Present(p) | InstallResult::Installed(p) => Some(p),
            _ => None,
        }
    }
}

/// Node.js 설치 후 PATH 보완. 설치했으면 npm 경로.
/// ① nodejs.org 공식 압축본(질문·관리자 확인 없음) ② 안 되면 winget ③ 둘 다 안 되면 안내.
/// 이미 다른 방법으로 설치한 Node.js가 있으면(업데이트) 두 벌이 되지 않게 winget만 쓴다.
fn install_node(env: &mut ToolEnv, ask: &mut Ask, question: &str) -> Result<Option<PathBuf>, InstallResult> {
    let own = env.node_dirs.first().cloned();
    let foreign = env.find("node").is_some_and(|n| n.parent() != own.as_deref());
    let zip = env.find("powershell").zip(own).filter(|_| !foreign);
    let winget = env.find("winget");
    if zip.is_none() && winget.is_none() {
        ask.say(&format!("  Node.js가 필요합니다 → {NODE_URL} 에서 LTS 버전 설치 후 다시 실행하세요"));
        return Err(InstallResult::Failed(format!("Node.js를 설치할 방법을 찾지 못했습니다 → {NODE_URL} 에서 LTS를 설치하세요")));
    }
    let how = if zip.is_some() { format!("{NODE_URL} 공식 파일") } else { winget_node_text() };
    if !ask.confirm(&format!("  {question} ({how})")) {
        return Err(InstallResult::Declined);
    }
    let zip = zip.map(|(ps, dest)| (ps, node_zip_args(NODE_DIST_URL, &dest, env.live)));
    let winget = winget.map(|w| (w, winget_node_args()));
    let mut why = Vec::new();
    for (program, args) in [zip, winget].into_iter().flatten() {
        match env.run_install(&program, &args) {
            Ok((true, _)) => {
                // 새 PATH는 새 창부터 반영되므로 이 프로세스에 직접 추가 (첫 칸이 맨 앞에 오도록 거꾸로)
                for d in env.node_dirs.clone().iter().rev() {
                    env.add_path_dir(d);
                }
                return Ok(env.find("npm"));
            }
            Ok((false, m)) | Err(m) => {
                ask.say(&format!("  {m}"));
                why.push(m);
            }
        }
    }
    if foreign {
        return Err(InstallResult::Failed(format!("Node.js를 바꾸지 않았습니다 · 새 버전이 없거나 바꾸지 못했습니다 ({})", why.join(" / "))));
    }
    Err(InstallResult::Failed(format!("Node.js 설치 실패 {} → 인터넷 연결을 확인하고 다시 누르거나 {NODE_URL} 에서 LTS를 설치하세요", why.join(" / "))))
}
/// npm 전역 설치 폴더를 PATH에 반영 (`npm prefix -g`, Windows는 그 폴더, 그 밖은 bin)
fn refresh_npm_bin(env: &mut ToolEnv, npm: &Path) {
    let dir = run_capture(npm, &["prefix".to_string(), "-g".to_string()], QUICK)
        .ok()
        .filter(|(ok, _, _)| *ok)
        .and_then(|(_, out, _)| out.lines().map(str::trim).find(|l| !l.is_empty()).map(PathBuf::from));
    // npm prefix 실패 시 Windows 기본 위치 (실제 사용 때만)
    let dir = dir.or_else(|| {
        env.live
            .then(|| std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join("npm")))
            .flatten()
    });
    if let Some(d) = dir {
        let bin = if cfg!(windows) { d } else { d.join("bin") };
        env.add_path_dir(&bin);
    }
}

/// CLI가 없으면 동의를 받아 설치한다 (Node.js가 없으면 winget 설치도 제안).
/// 예: "Codex CLI가 없습니다. 지금 설치할까요? (npm install -g @openai/codex) [Y/n]"
pub fn ensure_cli(cli: Cli, env: &mut ToolEnv, ask: &mut Ask) -> InstallResult {
    if let Some(p) = env.find(cli.name()) {
        // npm으로 설치한 도구는 Node.js가 없으면 켜지지 않는다
        if env.find("node").is_none() && p.with_file_name("node_modules").is_dir() {
            if let Err(r) = install_node(env, ask, &format!("{}에 필요한 Node.js가 없습니다. 설치할까요?", cli.product())) {
                return r;
            }
        }
        return InstallResult::Present(p);
    }
    if !ask.confirm(&format!("  {}가 없습니다. 지금 설치할까요? ({})", cli.product(), install_text(cli))) {
        return InstallResult::Declined;
    }
    install_cli(cli, env, ask)
}

/// Node.js(npm 포함) 설치 또는 최신 LTS로 바꾸기
pub fn ensure_node(env: &mut ToolEnv, ask: &mut Ask) -> Result<(), String> {
    match install_node(env, ask, "Node.js를 설치할까요?") {
        Ok(Some(_)) => Ok(()),
        Ok(None) => Err("Node.js를 설치했지만 npm을 찾지 못했습니다 → PC를 다시 시작한 뒤 확인하세요".into()),
        Err(InstallResult::Failed(m)) => Err(m),
        Err(_) => Err("설치하지 않았습니다".into()),
    }
}

/// 설치된 CLI를 최신 버전으로. npm으로 설치한 것은 npm으로, 아니면 그 CLI의 update 명령으로
/// (npm으로 덮어 설치하면 같은 CLI가 두 벌 생김)
pub fn upgrade_cli(cli: Cli, env: &mut ToolEnv, ask: &mut Ask) -> InstallResult {
    let Some(path) = env.find(cli.name()) else {
        return InstallResult::Failed(format!("{}가 설치되어 있지 않습니다", cli.product()));
    };
    // Muse Code는 update 명령이 없어 공식 설치 스크립트를 다시 실행
    if cli == Cli::Muse || upgrades_by_npm(cli, &path) {
        return install_cli(cli, env, ask);
    }
    match env.run_install(&path, &["update".to_string()]) {
        Ok((true, _)) => InstallResult::Installed(path),
        Ok((false, m)) => InstallResult::Failed(format!("{} update 실패 {m}", cli.name()).trim().to_string()),
        Err(e) => InstallResult::Failed(e),
    }
}

fn upgrades_by_npm(cli: Cli, path: &Path) -> bool {
    cli == Cli::Gemini || (cli.install_script().is_none() && path.with_file_name("node_modules").is_dir())
}

fn install_cli(cli: Cli, env: &mut ToolEnv, ask: &mut Ask) -> InstallResult {
    if let Some(script) = cli.install_script() {
        return install_by_script(cli, script, env, ask);
    }
    // Node.js·npm 준비
    let mut npm = env.find("npm");
    if npm.is_none() {
        match install_node(env, ask, "Node.js(npm)가 없습니다. 먼저 설치할까요?") {
            Ok(p) => npm = p,
            Err(r) => return r,
        }
    }
    let Some(npm) = npm else {
        ask.say("  Node.js를 설치했지만 npm을 찾지 못했습니다 → 창을 닫고 새로 열어 다시 실행하세요");
        return InstallResult::Failed("npm 없음".into());
    };
    if let Some(node) = env.find("node") {
        if let Some(major) = env.version_of(&node).as_deref().and_then(node_major) {
            let need = min_node_major(cli);
            if major < need {
                let q = format!("{}는 Node.js {need} 이상이 필요합니다(현재 {major}). Node.js를 업데이트할까요?", cli.product());
                if let Err(r) = install_node(env, ask, &q) {
                    return r;
                }
            }
        }
    }
    ask.say(&format!("  설치 중: {} (몇 분 걸릴 수 있음)", install_text(cli)));
    match env.run_install(&npm, &install_args(cli)) {
        Ok((true, _)) => {}
        Ok((false, m)) => {
            let msg = format!("{} 실패 {m}", install_text(cli)).trim().to_string();
            ask.say(&format!("  {msg}"));
            return InstallResult::Failed(msg);
        }
        Err(e) => {
            ask.say(&format!("  {e}"));
            return InstallResult::Failed(e);
        }
    }
    refresh_npm_bin(env, &npm);
    match env.find(cli.name()) {
        Some(p) => {
            ask.say(&format!("  설치됨: {}", p.display()));
            InstallResult::Installed(p)
        }
        None => {
            let m = format!("{}를 설치했지만 PATH에서 찾지 못했습니다 → 창을 닫고 새로 열어 다시 실행하세요", cli.name());
            ask.say(&format!("  {m}"));
            InstallResult::Failed(m)
        }
    }
}

/// agy·grok·muse: 만든 회사의 공식 설치 스크립트를 PowerShell로 실행
pub fn install_by_script(cli: Cli, script: &str, env: &mut ToolEnv, ask: &mut Ask) -> InstallResult {
    let Some(ps) = env.find("powershell").or_else(|| env.find("pwsh")) else {
        let m = format!("PowerShell을 찾지 못했습니다 → 직접 실행: {script}");
        ask.say(&format!("  {m}"));
        return InstallResult::Failed(m);
    };
    ask.say(&format!("  설치 중: {script}"));
    // 한글 오류 설명이 깨지지 않게 UTF-8로 받는다
    let script = format!("[Console]::OutputEncoding = [Text.Encoding]::UTF8; {script}");
    let args: Vec<String> = ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", &script]
        .iter()
        .map(|s| s.to_string())
        .collect();
    let said = match env.run_install(&ps, &args) {
        Ok((true, m)) => m,
        Ok((false, m)) => {
            let msg = format!("{} 설치 실패 {m}", cli.product()).trim().to_string();
            ask.say(&format!("  {msg}"));
            return InstallResult::Failed(msg);
        }
        Err(e) => {
            ask.say(&format!("  {e}"));
            return InstallResult::Failed(e);
        }
    };
    // 설치 폴더는 새 창부터 PATH에 잡히므로 이 프로세스에 직접 추가 (실제 사용 때만)
    if env.live {
        for d in clis::known_dirs() {
            env.add_path_dir(&d);
        }
    }
    match env.find(cli.name()) {
        Some(p) => {
            ask.say(&format!("  설치됨: {}", p.display()));
            InstallResult::Installed(p)
        }
        None => {
            // 실패를 적고도 정상 종료하는 스크립트가 있어(그록) 마지막에 한 말을 함께 보여 준다
            let said = if said.is_empty() || said.starts_with("종료 코드") { String::new() } else { format!(" · {said}") };
            let m = format!("{} 설치를 끝냈지만 프로그램을 찾지 못했습니다{said} → 창을 닫고 새로 열어 다시 실행하세요", cli.product());
            ask.say(&format!("  {m}"));
            InstallResult::Failed(m)
        }
    }
}

/// 로그인 필요하면 동의를 받아 새 콘솔 창에서 로그인 명령을 실행하고 끝날 때까지 기다린다.
/// - yes(무인 실행)면 창을 열지 않고 명령만 안내 (사람이 브라우저에서 로그인해야 하므로)
/// - always: 이미 로그인돼 있어도 묻지 않고 바로 연다 (`ieum-connect cli login <cli>`)
pub fn ensure_login(cli: Cli, d: &Detected, env: &ToolEnv, ask: &mut Ask, always: bool) -> Login {
    let Some(path) = d.path.clone() else {
        ask.say(&format!("  {}가 설치되어 있지 않습니다 → ieum-connect cli install {cli}", cli.name()));
        return Login::Unknown;
    };
    let before = login_state(cli, d, env);
    let cmd_text = login_text(cli, d.help.as_deref());
    if !always {
        match before {
            Login::Yes => {
                ask.say(&format!("  {:<7} 로그인됨", cli.name()));
                return Login::Yes;
            }
            Login::Unknown => {
                ask.say(&format!("  {:<7} 로그인 확인 불가 → 필요하면: ieum-connect cli login {cli}", cli.name()));
                return Login::Unknown;
            }
            Login::No => {}
        }
        if ask.yes {
            ask.say(&format!("  {:<7} 로그인 필요 → 새 창에서 직접: {cmd_text}  (또는 ieum-connect cli login {cli})", cli.name()));
            return Login::No;
        }
        if !ask.confirm(&format!("  {} 로그인이 필요합니다. 로그인 창을 열까요? ({cmd_text})", cli.product())) {
            ask.say(&format!("  나중에: ieum-connect cli login {cli}"));
            return Login::No;
        }
    } else if before == Login::Yes {
        ask.say(&format!("  {}는 이미 로그인되어 있습니다 · 다른 계정으로 바꾸려면 창에서 다시 로그인하세요", cli.product()));
    }
    let (args, note) = login_args(cli, d.help.as_deref());
    // Gemini는 CLI 대신 이 도구의 API 키 등록 창 (ieum-connect.exe cli gemini-key)
    let path = if cli == Cli::Gemini {
        std::env::current_exe().map(|p| p.with_file_name(if cfg!(windows) { "ieum-connect.exe" } else { "ieum-connect" })).unwrap_or(path)
    } else {
        path
    };
    ask.say(&format!("  새 창에서 '{cmd_text}' 실행 · {note} (창이 닫힐 때까지 기다림)"));
    let _ = ask.out.flush();
    if let Err(e) = (env.open_login)(&path, &args) {
        ask.say(&format!("  {e} → 직접 실행: {cmd_text}"));
        return before;
    }
    let after = login_state(cli, d, env);
    ask.say(&format!("  {:<7} {}", cli.name(), after.label()));
    after
}

/// 연결에 쓸 CLI의 로그인 마무리.
/// - open(창 화면): 로그인이 필요하면 묻지 않고 로그인 창을 연다 (화면에서 미리 알렸음)
/// - fresh(방금 설치함): 상태를 확인할 수 없는 도구(예: muse)도 한 번은 로그인 창을 연다
pub fn finish_login(cli: Cli, d: &Detected, env: &ToolEnv, ask: &mut Ask, open: bool, fresh: bool) -> Login {
    let state = login_state(cli, d, env);
    let always = (open && state == Login::No) || (fresh && state == Login::Unknown && (open || !ask.yes));
    ensure_login(cli, d, env, ask, always)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_cleaned_and_streamed() {
        assert_eq!(clean_line("\u{1b}[32madded 1 package\u{1b}[0m "), "added 1 package");
        assert_eq!(clean_line(&"가".repeat(300)).chars().count(), 200);
        let seen = std::cell::RefCell::new(Vec::new());
        let add = |l: &str| seen.borrow_mut().push(l.to_string());
        let (prog, args): (&str, &[&str]) = if cfg!(windows) {
            ("cmd.exe", &["/C", "echo one& echo ---& echo two 1>&2& exit 3"])
        } else {
            ("/bin/sh", &["-c", "echo one; echo ---; echo two >&2; exit 3"])
        };
        let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        let (ok, last) = run_lines(Path::new(prog), &args, &add).unwrap();
        let mut got = seen.into_inner();
        got.sort();
        assert!(!ok && !last.is_empty());
        assert_eq!(got, ["one", "two"], "글자 없는 줄은 뺌");
    }

    #[test]
    fn upgrade_keeps_the_original_install_method() {
        let d = std::env::temp_dir().join(format!("ieum-upg-{}", std::process::id()));
        std::fs::create_dir_all(d.join("npm/node_modules")).unwrap();
        assert!(upgrades_by_npm(Cli::Codex, &d.join("npm/codex.cmd")));
        assert!(!upgrades_by_npm(Cli::Claude, &d.join("bin/claude.exe")), "자체 설치본은 claude update");
        assert!(!upgrades_by_npm(Cli::Antigravity, &d.join("npm/agy.exe")));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn package_and_commands() {
        assert_eq!(install_text(Cli::Codex), "npm install -g @openai/codex");
        assert_eq!(install_text(Cli::Claude), "npm install -g @anthropic-ai/claude-code");
        assert_eq!(install_text(Cli::Gemini), "npm install -g @google/gemini-cli");
        assert!(winget_node_text().starts_with("winget install -e --id OpenJS.NodeJS.LTS --source winget "));
        for c in Cli::ALL {
            assert_eq!(c.install_hint(), install_text(c));
        }
        assert_eq!(node_major("v26.13.0"), Some(26));
        assert_eq!(node_major("18.0.1"), Some(18));
        assert_eq!(node_major("x"), None);
    }

    #[test]
    fn login_command_choice() {
        let new_help = "Commands:\n  auth                                  Manage authentication\n  doctor";
        let old_help = "Options:\n  -p, --print\n  --allowedTools";
        assert_eq!(login_text(Cli::Codex, None), "codex login");
        assert_eq!(login_text(Cli::Claude, Some(new_help)), "claude auth login");
        assert_eq!(login_text(Cli::Claude, Some(old_help)), "claude", "auth 명령 없으면 첫 실행 로그인");
        assert_eq!(login_text(Cli::Gemini, None), "ieum-connect cli gemini-key");
        assert_eq!(login_status_args(Cli::Codex, None).unwrap(), ["login", "status"]);
        assert_eq!(login_status_args(Cli::Claude, Some(new_help)).unwrap(), ["auth", "status", "--json"]);
        assert!(login_status_args(Cli::Claude, Some(old_help)).is_none());
        assert!(login_status_args(Cli::Gemini, None).is_none());
    }

    #[test]
    fn login_status_parsing() {
        assert_eq!(parse_login_status(Cli::Codex, false, "", "WARNING: x\nNot logged in"), Login::No);
        assert_eq!(parse_login_status(Cli::Codex, true, "Logged in using ChatGPT", ""), Login::Yes);
        assert_eq!(parse_login_status(Cli::Codex, false, "", "error"), Login::Unknown);
        let no = "{\n  \"loggedIn\": false,\n  \"authMethod\": \"none\"\n}";
        assert_eq!(parse_login_status(Cli::Claude, false, no, ""), Login::No);
        assert_eq!(parse_login_status(Cli::Claude, true, "{\"loggedIn\": true}", ""), Login::Yes);
        assert_eq!(parse_login_status(Cli::Claude, false, "", "boom"), Login::Unknown);
        let d = std::env::temp_dir().join(format!("ieum-connect-gem-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let none = |_: &str| false;
        // 그록: 로그아웃하면 auth.json이 {} · 뮤즈: 찾지 못하면 확인 불가
        assert_eq!(grok_login_guess(&d, &none), Login::No);
        std::fs::write(d.join("auth.json"), "{}").unwrap();
        assert_eq!(grok_login_guess(&d, &none), Login::No);
        assert_eq!(muse_login_guess(&d, &none), Login::Unknown);
        std::fs::write(d.join("auth.json"), r#"{"providers":{"meta":{"mechanism":"oauth"}}}"#).unwrap();
        assert_eq!((grok_login_guess(&d, &none), muse_login_guess(&d, &none)), (Login::Yes, Login::Yes));
        std::fs::remove_file(d.join("auth.json")).unwrap();
        assert_eq!(grok_login_guess(&d, &|v: &str| v == "XAI_API_KEY"), Login::Yes);
        assert_eq!(gemini_login_guess(&d, &none), Login::No);
        assert_eq!(gemini_login_guess(&d, &|v: &str| v == "GEMINI_API_KEY"), Login::Yes);
        std::fs::write(d.join("oauth_creds.json"), "{}").unwrap();
        assert_eq!(gemini_login_guess(&d, &none), Login::Yes);
        // 구글 개인 로그인(oauth-personal)은 지원 종료 → API 키 등록 전까지 로그인 안 됨
        std::fs::write(d.join("settings.json"), r#"{"security":{"auth":{"selectedType":"oauth-personal"}},"mcpServers":{"ieum-gemini":{"url":"u"}}}"#).unwrap();
        assert_eq!(gemini_login_guess(&d, &none), Login::No);
        std::fs::write(d.join(".env"), "OTHER=1\nGEMINI_API_KEY=old\n").unwrap();
        save_gemini_key(&d, "AIzaTEST").unwrap();
        let env = std::fs::read_to_string(d.join(".env")).unwrap();
        assert_eq!(env, "OTHER=1\nGEMINI_API_KEY=AIzaTEST\n");
        assert_eq!(gemini_auth_type(&d).as_deref(), Some("gemini-api-key"));
        let s = std::fs::read_to_string(d.join("settings.json")).unwrap();
        assert!(s.contains("ieum-gemini"), "MCP 서버 설정 유지: {s}");
        assert_eq!(gemini_login_guess(&d, &none), Login::Yes);
        // 설정 파일이 없어도 만든다
        let e = d.join("new");
        save_gemini_key(&e, "AIzaX").unwrap();
        assert!(gemini_env_has_key(&e) && gemini_auth_type(&e).as_deref() == Some("gemini-api-key"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn consent_answers() {
        for y in ["", "y", "Y", "yes", "예", "  \r\n"] {
            assert!(is_yes(y), "{y:?}");
        }
        for n in ["n", "N", "no", "아니오", "ㄴ"] {
            assert!(!is_yes(n), "{n:?}");
        }
        let mut out = Vec::new();
        let mut input = std::io::Cursor::new(b"n\n\n".to_vec());
        let mut ask = Ask { out: &mut out, input: &mut input, yes: false };
        assert!(!ask.confirm("Q"));
        assert!(ask.confirm("Q"));
        assert!(!ask.confirm("Q"), "입력 끝 → 거절");
        let text = String::from_utf8(out).unwrap();
        assert!(text.contains("Q [Y/n]: "));
    }

    #[test]
    fn status_table_text() {
        let st = ToolStatus {
            node: Some((PathBuf::from(r"C:\nodejs\node.exe"), Some("26.13.0".into()))),
            npm: None,
            winget: None,
            clis: vec![
                CliState {
                    cli: Cli::Codex,
                    detected: Detected { path: Some(PathBuf::from("codex.cmd")), version: Some("0.172.0".into()), ..Default::default() },
                    login: Login::No,
                },
                CliState { cli: Cli::Gemini, detected: Detected::default(), login: Login::Unknown },
            ],
        };
        let t = format_status(&st);
        assert!(t.contains("Node.js  있음  26.13.0"), "{t}");
        assert!(t.contains("npm      없음"), "{t}");
        assert!(t.contains("nodejs.org"), "{t}");
        assert!(t.contains("codex    있음  0.172.0    로그인 필요 → ieum-connect cli login codex"), "{t}");
        assert!(t.contains("gemini   없음") && t.contains("ieum-connect cli install gemini") && t.contains("npm install -g @google/gemini-cli"), "{t}");
    }
}
