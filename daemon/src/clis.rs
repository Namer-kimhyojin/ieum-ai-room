//! 로컬 AI 에이전트 CLI(claude, codex, agy, gemini, grok, muse) 찾기와 역할별 실행 명령 템플릿.
//!
//! 템플릿은 각 CLI의 --help로 확인한 플래그만 쓴다(2026-12 기준 claude 2.1, codex-cli 0.172, gemini 0.71).
//! - claude: `-p {prompt} --allowedTools mcp__ieum-<역할>` → 그 역할 MCP 도구만 승인 없이 허용
//! - codex:  `exec --skip-git-repo-check --ephemeral -s read-only [-c mcp_servers.<다른 역할>.enabled=false…] {prompt}`
//! - gemini: `--skip-trust --allowed-mcp-server-names ieum-<역할> --policy <정책 파일> -p {prompt}`
//!   (정책 파일: 그 역할 MCP 도구만 allow, 다른 MCP·셸·파일 쓰기·웹 가져오기는 deny)
//! - agy(Antigravity CLI 1.6): `-p {prompt} --no-server --settings <권한 파일>`
//!   (권한 파일: mcp(ieum-<역할>/*)만 allow, 셸·파일 쓰기·웹은 deny. 역할 MCP는 실행 폴더의
//!   .agents/mcp_config.json에 `ieum-connect mcp-stdio <역할>`로 등록 → 키는 파일에 쓰지 않음)
//! - grok(xAI Grok Build): `-p {prompt} --permission-mode dontAsk --allow MCPTool(ieum-<역할>__*) --deny Bash …`
//!   → 그 역할 MCP 도구만 승인, 셸·파일 쓰기·웹은 거부 (공식 설명서 headless-mode·permissions 기준)
//! - muse(Meta Muse Code): `exec --no-session-log --approval-mode never --sandbox-network restricted {prompt}`
//!   → 도구별 허용 목록이 없어 샌드박스(실행 폴더 안, 외부 통신 없음)로 제한 (공식 설명서 permissions 기준)
//!
//! grok·muse는 유료(구독 또는 쓴 만큼 내는 API 키)라서 다른 역할을 자동으로 대신하지 않는다 → [`Cli::FALLBACK`]

use crate::command::{resolve_program_in, run_capture};
use crate::config::Role;
use std::path::{Path, PathBuf};
use std::time::Duration;

/// 지원 CLI
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Cli {
    Claude,
    Codex,
    /// Google Antigravity CLI (agy). 개인 구글 계정으로 쓰는 Gemini CLI 후속
    Antigravity,
    Gemini,
    /// xAI Grok Build (grok). SuperGrok·X Premium+ 구독 또는 API 키
    Grok,
    /// Meta Muse Code (muse). 구독 또는 API 키
    Muse,
}

impl Cli {
    /// 지원하는 도구 (화면 표시 순서)
    pub const ALL: [Cli; 6] = [Cli::Claude, Cli::Codex, Cli::Antigravity, Cli::Gemini, Cli::Grok, Cli::Muse];

    /// 다른 역할을 대신할 수 있는 도구와 순서. 유료인 grok·muse는 사용자가 직접 고른 역할에서만 쓴다.
    pub const FALLBACK: [Cli; 4] = [Cli::Claude, Cli::Codex, Cli::Antigravity, Cli::Gemini];

    pub fn name(self) -> &'static str {
        match self {
            Cli::Claude => "claude",
            Cli::Codex => "codex",
            Cli::Antigravity => "agy",
            Cli::Gemini => "gemini",
            Cli::Grok => "grok",
            Cli::Muse => "muse",
        }
    }

    pub fn product(self) -> &'static str {
        match self {
            Cli::Claude => "Claude Code",
            Cli::Codex => "Codex CLI",
            Cli::Antigravity => "Antigravity CLI",
            Cli::Gemini => "Gemini CLI",
            Cli::Grok => "Grok Build",
            Cli::Muse => "Muse Code",
        }
    }

    /// npm이 아니라 만든 회사의 공식 PowerShell 스크립트로 설치하는 도구면 그 명령
    pub fn install_script(self) -> Option<&'static str> {
        match self {
            Cli::Antigravity => Some(ANTIGRAVITY_INSTALL),
            Cli::Grok => Some(GROK_INSTALL),
            Cli::Muse => Some(MUSE_INSTALL),
            Cli::Claude | Cli::Codex | Cli::Gemini => None,
        }
    }

    /// 실행할 때마다 역할 MCP 등록을 확인하는 도구 (setup은 등록하지 않음)
    pub fn registers_at_run(self) -> bool {
        matches!(self, Cli::Antigravity | Cli::Grok | Cli::Muse)
    }

    /// 자식 환경에 더할 설정 (비밀 아님)
    pub fn run_env(self) -> &'static [(&'static str, &'static str)] {
        match self {
            // 사용자의 Claude·Cursor MCP 서버와 훅을 끌어다 쓰지 않게
            Cli::Grok => &[
                ("GROK_CLAUDE_MCPS_ENABLED", "0"),
                ("GROK_CURSOR_MCPS_ENABLED", "0"),
                ("GROK_CLAUDE_HOOKS_ENABLED", "0"),
                ("GROK_CURSOR_HOOKS_ENABLED", "0"),
            ],
            // 웹 검색·웹 가져오기 끔
            Cli::Muse => &[("MUSE_ENABLE_WEB_TOOLS", "0")],
            _ => &[],
        }
    }

    /// 설치 안내 한 줄 (npm 패키지 이름은 `npm view <패키지> name version`으로 확인, 2026-12)
    pub fn install_hint(self) -> &'static str {
        match self {
            Cli::Claude => "npm install -g @anthropic-ai/claude-code",
            Cli::Codex => "npm install -g @openai/codex",
            Cli::Antigravity => ANTIGRAVITY_INSTALL,
            Cli::Gemini => "npm install -g @google/gemini-cli",
            Cli::Grok => GROK_INSTALL,
            Cli::Muse => MUSE_INSTALL,
        }
    }

    pub fn parse(s: &str) -> Option<Cli> {
        match s.trim().to_ascii_lowercase().as_str() {
            "claude" => Some(Cli::Claude),
            "codex" => Some(Cli::Codex),
            "agy" | "antigravity" => Some(Cli::Antigravity),
            "gemini" => Some(Cli::Gemini),
            "grok" => Some(Cli::Grok),
            "muse" => Some(Cli::Muse),
            _ => None,
        }
    }

    /// 역할 MCP 서버 이름: Claude·Gemini는 ieum-<역할>, Codex는 ieum_<역할> (Codex 이름 규칙 [a-z0-9_])
    pub fn mcp_server_name(self, role: Role) -> String {
        match self {
            Cli::Codex => format!("ieum_{}", role.as_str()),
            _ => format!("ieum-{}", role.as_str()),
        }
    }

    /// 이 CLI의 --help 확인용 인자
    fn help_args(self) -> Vec<String> {
        match self {
            Cli::Codex | Cli::Muse => vec!["exec".into(), "--help".into()],
            _ => vec!["--help".into()],
        }
    }
}

impl std::fmt::Display for Cli {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.name())
    }
}

/// Antigravity CLI 설치 명령 (구글 공식 스크립트, 내려받은 파일을 SHA512로 확인함. 2026-12 확인)
pub const ANTIGRAVITY_INSTALL: &str = "irm https://antigravity.google/cli/install.ps1 | iex";

/// Grok Build 설치 명령 (xAI 공식 스크립트, SHA-256·서명 확인. 2026-12 확인)
pub const GROK_INSTALL: &str = "irm https://x.ai/cli/unified/install.ps1 | iex";

/// Muse Code 설치 명령 (Meta 공식 스크립트, 2026-12 확인)
pub const MUSE_INSTALL: &str = "irm https://dev.meta.ai/install.ps1 | iex";

/// 역할별 기본 CLI: 듀엣→claude, 닷츠→codex, 피클·뮤즈·제미나이→agy(Antigravity), 그록→claude.
/// 그록·뮤즈의 자체 CLI는 유료라서 설치돼 있을 때만 먼저 쓴다 → [`first_cli`]
pub fn preferred_cli(role: Role) -> Cli {
    match role {
        Role::Duet | Role::Grok => Cli::Claude,
        Role::Dots => Cli::Codex,
        Role::Pickle | Role::Muse | Role::Gemini => Cli::Antigravity,
    }
}

/// 처음 고를 CLI: 이 PC에 그 역할의 자체 CLI가 있으면 그것, 없으면 [`preferred_cli`]
pub fn first_cli(role: Role, installed: impl Fn(Cli) -> bool) -> Cli {
    native_cli(role).filter(|c| installed(*c)).unwrap_or_else(|| preferred_cli(role))
}

/// 그 역할 AI의 자체 CLI (듀엣=Claude Code, 닷츠=Codex, 제미나이=Antigravity CLI, 그록=Grok Build, 뮤즈=Muse Code).
/// 제미나이는 Gemini CLI(API 키)도 자체 CLI로 본다 → [`is_native`].
/// 피클은 자체 CLI가 없어 PC에서는 늘 다른 AI가 대신 실행한다.
pub fn native_cli(role: Role) -> Option<Cli> {
    match role {
        Role::Duet => Some(Cli::Claude),
        Role::Dots => Some(Cli::Codex),
        Role::Gemini => Some(Cli::Antigravity),
        Role::Grok => Some(Cli::Grok),
        Role::Muse => Some(Cli::Muse),
        Role::Pickle => None,
    }
}

/// 이 CLI가 그 역할 AI 자신인가 (제미나이는 Antigravity CLI·Gemini CLI 모두)
pub fn is_native(role: Role, cli: Cli) -> bool {
    native_cli(role) == Some(cli) || (role == Role::Gemini && cli == Cli::Gemini)
}

/// 프로세스 PATH 폴더 + 알려진 설치 폴더 (설치 직후 이미 떠 있는 트레이는 새 PATH를 모름)
pub fn process_path_dirs() -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    for d in known_dirs() {
        if !v.contains(&d) {
            v.push(d);
        }
    }
    v
}

/// 이 프로세스 PATH 끝에 알려진 설치 폴더를 더한다.
/// 트레이가 떠 있는 동안 설치한 CLI와 Node.js를 다시 시작하지 않고 쓰게 한다.
pub fn extend_process_path() {
    if let Ok(p) = std::env::join_paths(process_path_dirs()) {
        std::env::set_var("PATH", p);
    }
}

/// 알려진 설치 폴더 (PATH에 아직 없을 때: 설치 직후 이미 떠 있는 트레이 등)
pub fn known_dirs() -> Vec<PathBuf> {
    let mut v = Vec::new();
    if cfg!(windows) {
        if let Some(l) = std::env::var_os("LOCALAPPDATA") {
            let l = PathBuf::from(l);
            v.push(l.join("agy").join("bin"));
            v.push(l.join("Programs").join("muse"));
            v.push(l.join("Programs").join("ieum-node"));
        }
        v.push(crate::mcpreg::grok_home().join("bin"));
        // npm 전역 도구와 그 도구가 부르는 Node.js, Claude Code 공식 설치 폴더
        for (var, sub) in [("APPDATA", "npm"), ("ProgramFiles", "nodejs"), ("USERPROFILE", ".local\\bin")] {
            if let Some(d) = std::env::var_os(var) {
                v.push(PathBuf::from(d).join(sub));
            }
        }
    } else if let Some(h) = std::env::var_os("HOME") {
        v.push(PathBuf::from(h).join(".local").join("bin"));
    }
    v
}

/// Antigravity 역할 권한 파일 이름 (설정 폴더 안)
pub fn agy_settings_file(role: Role) -> String {
    format!("agy-settings-{}.json", role.as_str())
}

/// Antigravity 권한: 이 역할 MCP 도구만 승인 없이 허용, 셸·파일 쓰기·웹 읽기·브라우저 열기는 거부.
/// 그 밖의 도구(다른 MCP 서버 등)는 검토 요청 → -p 실행에서는 승인할 수 없어 실행되지 않음(soft-deny).
pub fn agy_settings_json(role: Role) -> String {
    let v = serde_json::json!({
        "toolPermission": "request-review",
        "permissions": {
            "allow": [format!("mcp({}/*)", Cli::Antigravity.mcp_server_name(role))],
            "deny": ["command(*)", "write_file(*)", "read_url(*)", "execute_url(*)"]
        }
    });
    serde_json::to_string_pretty(&v).unwrap_or_default() + "\n"
}

/// 실행 폴더의 Antigravity 작업 공간 MCP 설정 (.agents/mcp_config.json)에 이 역할 서버를 넣는다.
/// 서버는 `ieum-connect mcp-stdio <역할>` (키는 실행 때 받은 환경 변수로만 → 파일에 없음).
/// 다른 항목은 그대로 둔다. 바뀌었으면 true.
pub fn agy_workspace_upsert(cwd: &Path, role: Role, exe: &Path, origin: &str) -> Result<bool, String> {
    let dir = cwd.join(".agents");
    let path = dir.join("mcp_config.json");
    let mut v: serde_json::Value = match std::fs::read_to_string(&path) {
        Ok(t) => serde_json::from_str(&t).map_err(|e| format!("{} 형식 오류: {e}", path.display()))?,
        Err(_) => serde_json::json!({}),
    };
    let want = serde_json::json!({
        "command": exe.to_string_lossy(),
        "args": ["mcp-stdio", role.as_str(), "--origin", origin.trim_end_matches('/')]
    });
    let servers = v
        .as_object_mut()
        .ok_or_else(|| format!("{} 최상위가 객체가 아닙니다", path.display()))?
        .entry("mcpServers")
        .or_insert_with(|| serde_json::json!({}))
        .as_object_mut()
        .ok_or_else(|| format!("{}의 mcpServers가 객체가 아닙니다", path.display()))?;
    let name = Cli::Antigravity.mcp_server_name(role);
    if servers.get(&name) == Some(&want) {
        return Ok(false);
    }
    servers.insert(name, want);
    std::fs::create_dir_all(&dir).map_err(|e| format!("{}: {e}", dir.display()))?;
    let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())? + "\n";
    std::fs::write(&path, text).map_err(|e| format!("{}: {e}", path.display()))?;
    Ok(true)
}

/// 역할별 기본 CLI. 자체 CLI가 있으면 그것, 없으면 기본 CLI,
/// 그것도 없으면(agy → gemini 먼저) claude, codex, agy, gemini 순서로 설치된 것.
pub fn default_cli(role: Role, available: &[Cli]) -> Option<Cli> {
    let preferred = first_cli(role, |c| available.contains(&c));
    if available.contains(&preferred) {
        return Some(preferred);
    }
    // Antigravity가 없으면 같은 Gemini 계열(Gemini CLI·API 키)을 먼저
    if preferred == Cli::Antigravity && available.contains(&Cli::Gemini) {
        return Some(Cli::Gemini);
    }
    Cli::FALLBACK.into_iter().find(|c| available.contains(c))
}

/// command[0]이 어느 CLI인지 (경로·확장자 무시)
pub fn cli_of_command(command: &[String]) -> Option<Cli> {
    let first = command.first()?;
    let stem = Path::new(first.trim())
        .file_stem()
        .and_then(|s| s.to_str())?
        .to_string();
    Cli::parse(&stem)
}

/// 찾은 CLI 정보
#[derive(Debug, Clone, Default)]
pub struct Detected {
    pub path: Option<PathBuf>,
    /// PowerShell 스크립트(.ps1)만 있고 실행 가능한 셈(.cmd/.exe)은 없음
    pub ps1_only: bool,
    pub version: Option<String>,
    /// --help 출력 (플래그 확인용). None이면 확인 못 함
    pub help: Option<String>,
}

impl Detected {
    pub fn available(&self) -> bool {
        self.path.is_some()
    }

    /// --help에 플래그가 있는가. 확인 못 했으면 있다고 본다.
    pub fn supports(&self, flag: &str) -> bool {
        self.help.as_deref().map(|h| h.contains(flag)).unwrap_or(true)
    }
}

/// 실행 파일 찾기 (Windows: .exe/.cmd 우선, .ps1만 있으면 표시)
pub fn find_cli(cli: Cli, path_dirs: &[PathBuf], pathext: &str, windows: bool) -> (Option<PathBuf>, bool) {
    match resolve_program_in(cli.name(), path_dirs, pathext, windows) {
        Ok(p) => (Some(p), false),
        Err(_) => {
            let ps1 = windows
                && path_dirs
                    .iter()
                    .any(|d| d.join(format!("{}.ps1", cli.name())).is_file());
            (None, ps1)
        }
    }
}

/// `--version` 출력에서 버전 숫자만 (예: "2.1.341 (Claude Code)" → "2.1.341", "codex-cli 0.172.0" → "0.172.0")
pub fn parse_version(text: &str) -> Option<String> {
    for line in text.lines() {
        for tok in line.split(|c: char| c.is_whitespace() || c == '(' || c == ')' || c == ',') {
            let t = tok.trim_start_matches('v');
            let mut parts = t.split('.');
            let ok = t.contains('.')
                && parts.all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
                && t.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false);
            if ok {
                return Some(t.to_string());
            }
        }
    }
    None
}

/// 모든 CLI 찾기 + 버전·도움말 확인 (CLI별 병렬, 각 명령 제한 시간 있음)
pub fn detect_all(path_dirs: &[PathBuf], pathext: &str) -> Vec<(Cli, Detected)> {
    let windows = cfg!(windows);
    let handles: Vec<_> = Cli::ALL
        .into_iter()
        .map(|cli| {
            let dirs = path_dirs.to_vec();
            let pe = pathext.to_string();
            std::thread::spawn(move || {
                let (path, ps1_only) = find_cli(cli, &dirs, &pe, windows);
                let mut d = Detected {
                    path,
                    ps1_only,
                    ..Default::default()
                };
                if let Some(p) = d.path.clone() {
                    let t = Duration::from_secs(20);
                    if let Ok((_, out, err)) = run_capture(&p, &["--version".to_string()], t) {
                        d.version = parse_version(&out).or_else(|| parse_version(&err));
                    }
                    if let Ok((_, out, err)) = run_capture(&p, &cli.help_args(), t) {
                        let text = format!("{out}\n{err}");
                        if text.contains("--") {
                            d.help = Some(text);
                        }
                    }
                }
                (cli, d)
            })
        })
        .collect();
    handles
        .into_iter()
        .zip(Cli::ALL)
        .map(|(h, cli)| h.join().unwrap_or((cli, Detected::default())))
        .collect()
}

/// Gemini 역할 정책 파일 이름 (설정 폴더 안)
pub fn gemini_policy_file(role: Role) -> String {
    format!("gemini-policy-{}.toml", role.as_str())
}

/// Gemini 정책: 이 역할 MCP 서버 도구만 자동 허용, 다른 MCP 서버·셸·파일 쓰기·웹 가져오기·메모리 저장은 거부.
/// (헤드리스 모드에서 ask_user는 거부로 처리되므로 그 밖의 쓰기 도구도 실행되지 않음)
pub fn gemini_policy_toml(role: Role) -> String {
    let server = Cli::Gemini.mcp_server_name(role);
    format!(
        "# ieum-connect가 만든 Gemini 정책 ({label}·{r} 예약 실행 전용). 수정해도 setup 재실행 시 다시 씀\n\
[[rule]]\nmcpName = \"{server}\"\ntoolName = \"*\"\ndecision = \"allow\"\npriority = 900\n\n\
[[rule]]\nmcpName = \"*\"\ntoolName = \"*\"\ndecision = \"deny\"\npriority = 800\n\n\
[[rule]]\ntoolName = [\"run_shell_command\", \"write_file\", \"replace\", \"web_fetch\", \"save_memory\"]\ndecision = \"deny\"\npriority = 800\n",
        label = role.label(),
        r = role.as_str(),
    )
}

/// Claude 역할 MCP 설정 파일 이름 (설정 폴더 안)
pub fn claude_mcp_file(role: Role) -> String {
    format!("claude-mcp-{}.json", role.as_str())
}

/// Claude 역할 MCP 설정: ieum-<역할> 서버 하나만. 키는 값 대신 ${IEUM_<역할>_MCP_KEY} 참조
/// (Claude Code가 --mcp-config 파일의 헤더에서 환경 변수를 펼침. 작업자는 그 역할 키만 자식에 넘김)
pub fn claude_mcp_json(role: Role, origin: &str) -> String {
    let server = if crate::mcpreg::relayed(origin) {
        let mut s = crate::mcpreg::relay_server(role, origin);
        s["type"] = serde_json::json!("stdio");
        s
    } else {
        serde_json::json!({
            "type": "http",
            "url": crate::mcpreg::bridge_url(origin),
            "headers": { "Authorization": crate::mcpreg::auth_header_ref(role) }
        })
    };
    let v = serde_json::json!({ "mcpServers": { Cli::Claude.mcp_server_name(role): server } });
    serde_json::to_string_pretty(&v).unwrap_or_default() + "\n"
}

/// 이 버전 Claude가 MCP 격리 플래그(--strict-mcp-config, --mcp-config)를 지원하는가
pub fn claude_supports_isolation(detected: Option<&Detected>) -> bool {
    detected.map(|d| d.supports("--strict-mcp-config")).unwrap_or(false)
}

const CLAUDE_STRICT: &str = "--strict-mcp-config";
const CLAUDE_MCP_CONFIG: &str = "--mcp-config";

/// Claude 명령의 역할 MCP 격리 인자를 맞춘다.
/// - `file`이 Some: 끝에 `--strict-mcp-config --mcp-config <file>` (그 역할 서버만 로드, user 범위 ieum-* 무시)
/// - `file`이 None: 이 도구가 넣었던 격리 인자만 뺀다 (OAuth·직접 키 등록 역할은 그 등록을 그대로 씀)
/// - 사용자가 직접 넣은 --mcp-config/--strict-mcp-config가 있으면 더 넣지 않는다. claude 명령이 아니면 그대로.
///
/// 끝에 붙이는 이유: --mcp-config는 값을 여러 개 받으므로 뒤에 {prompt}가 오면 함께 삼킨다.
pub fn apply_claude_isolation(command: &[String], role: Role, file: Option<&Path>) -> Vec<String> {
    if cli_of_command(command) != Some(Cli::Claude) {
        return command.to_vec();
    }
    let ours = |v: &str| Path::new(v).file_name().and_then(|n| n.to_str()) == Some(claude_mcp_file(role).as_str());
    let mut out: Vec<String> = Vec::with_capacity(command.len() + 3);
    let mut i = 0;
    while i < command.len() {
        if command[i] == CLAUDE_STRICT
            && command.get(i + 1).map(String::as_str) == Some(CLAUDE_MCP_CONFIG)
            && command.get(i + 2).map(|v| ours(v)).unwrap_or(false)
        {
            i += 3;
            continue;
        }
        out.push(command[i].clone());
        i += 1;
    }
    let custom = out
        .iter()
        .any(|a| a == CLAUDE_STRICT || a == CLAUDE_MCP_CONFIG || a.starts_with("--mcp-config="));
    if let (Some(f), false) = (file, custom) {
        out.push(CLAUDE_STRICT.into());
        out.push(CLAUDE_MCP_CONFIG.into());
        out.push(f.to_string_lossy().into_owned());
    }
    out
}

/// 역할·CLI별 실행 명령 (argv). `detected`의 --help로 플래그를 확인해 없는 것은 뺀다.
/// `codex_registered`: Codex에 등록된 MCP 서버 이름들 (다른 역할 서버 끄기용)
pub fn template(
    cli: Cli,
    role: Role,
    detected: Option<&Detected>,
    config_dir: &Path,
    codex_registered: &[String],
) -> Vec<String> {
    let has = |flag: &str| detected.map(|d| d.supports(flag)).unwrap_or(true);
    let s = |v: &str| v.to_string();
    match cli {
        Cli::Claude => vec![
            s("claude"),
            s("-p"),
            s("{prompt}"),
            s("--allowedTools"),
            format!("mcp__{}", cli.mcp_server_name(role)),
        ],
        Cli::Codex => {
            let mut v = vec![s("codex"), s("exec"), s("--skip-git-repo-check")];
            if has("--ephemeral") {
                v.push(s("--ephemeral"));
            }
            v.extend([s("-s"), s("read-only"), s("{prompt}")]);
            apply_codex_isolation(&v, role, codex_registered)
        }
        Cli::Antigravity => {
            let mut v = vec![s("agy"), s("-p"), s("{prompt}")];
            // 사용자가 띄운 공유 서버에 붙으면 그 서버 환경(역할 키 없음)으로 MCP가 실행되므로 따로 실행
            if has("--no-server") {
                v.push(s("--no-server"));
            }
            if has("--settings") {
                v.push(s("--settings"));
                v.push(config_dir.join(agy_settings_file(role)).to_string_lossy().into_owned());
            }
            v
        }
        Cli::Gemini => {
            let mut v = vec![s("gemini")];
            if has("--skip-trust") {
                v.push(s("--skip-trust"));
            }
            v.extend([s("--allowed-mcp-server-names"), cli.mcp_server_name(role)]);
            if has("--policy") {
                v.push(s("--policy"));
                v.push(config_dir.join(gemini_policy_file(role)).to_string_lossy().into_owned());
            }
            v.extend([s("-p"), s("{prompt}")]);
            v
        }
        Cli::Grok => {
            // 지시문은 -p 바로 뒤 (뒤에 두면 하위 명령으로 읽힐 수 있음)
            let mut v = vec![s("grok"), s("-p"), s("{prompt}"), s("--permission-mode"), s("dontAsk")];
            v.extend([s("--allow"), format!("MCPTool({}__*)", cli.mcp_server_name(role))]);
            for tool in ["Bash", "Edit", "Write", "WebFetch"] {
                v.extend([s("--deny"), s(tool)]);
            }
            for flag in ["--disable-web-search", "--no-subagents", "--no-auto-update"] {
                if has(flag) {
                    v.push(s(flag));
                }
            }
            v
        }
        Cli::Muse => {
            // 샌드박스는 끄지 않는다 (--yolo·--disable-sandbox 금지). MCP 호출은 샌드박스 밖에서 실행됨
            let mut v = vec![s("muse"), s("exec")];
            if has("--no-session-log") {
                v.push(s("--no-session-log"));
            }
            v.extend([s("--approval-mode"), s("never"), s("--sandbox-network"), s("restricted"), s("{prompt}")]);
            v
        }
    }
}

fn isolation_value(name: &str) -> String {
    format!("mcp_servers.{name}.enabled=false")
}

/// `-c mcp_servers.ieum_<r>.enabled=false` 꼴의 다른 역할 끄기 인자인가
fn is_isolation_value(v: &str) -> Option<Role> {
    let name = v.strip_prefix("mcp_servers.")?.strip_suffix(".enabled=false")?;
    let r = name.strip_prefix("ieum_")?;
    Role::parse(r).ok()
}

/// Codex 명령의 다른 역할 MCP 끄기 인자를 등록 상태에 맞춘다.
/// - 등록된 ieum_<다른 역할> 서버마다 `-c mcp_servers.<이름>.enabled=false` (등록 안 된 이름은 넣지 않음: Codex가 시작 실패)
/// - codex exec 명령이 아니면 그대로 둔다. 그 밖의 인자는 건드리지 않는다.
pub fn apply_codex_isolation(command: &[String], role: Role, registered: &[String]) -> Vec<String> {
    if cli_of_command(command) != Some(Cli::Codex) || !command.iter().any(|a| a == "exec") {
        return command.to_vec();
    }
    // 기존 끄기 인자 제거
    let mut out: Vec<String> = Vec::with_capacity(command.len());
    let mut i = 0;
    while i < command.len() {
        let a = &command[i];
        if (a == "-c" || a == "--config")
            && command.get(i + 1).and_then(|v| is_isolation_value(v)).is_some()
        {
            i += 2;
            continue;
        }
        out.push(a.clone());
        i += 1;
    }
    let mut wanted: Vec<String> = Role::ALL
        .iter()
        .filter(|&&r| r != role)
        .map(|&r| Cli::Codex.mcp_server_name(r))
        .filter(|n| registered.iter().any(|x| x == n))
        .collect();
    wanted.sort();
    // {prompt} 또는 stdin용 "-" 앞, 없으면 끝에 넣는다
    let pos = out
        .iter()
        .position(|a| a.contains("{prompt}") || a == "-")
        .unwrap_or(out.len());
    let extra: Vec<String> = wanted
        .iter()
        .flat_map(|n| ["-c".to_string(), isolation_value(n)])
        .collect();
    out.splice(pos..pos, extra);
    out
}

/// Codex 하위 셸이 IEUM_* 환경 변수(역할 MCP 키)를 보지 못하게 하는 설정.
/// `codex login status -c ...`로 형식 검증함(잘못된 값이면 Codex가 "Error loading configuration"으로 거부).
/// 작은따옴표 TOML 문자열이라 .cmd 셈을 거쳐도 그대로 전달된다.
pub const CODEX_SHELL_ENV_GUARD: &str = "shell_environment_policy.exclude=['IEUM_*']";

/// codex exec 명령에 하위 셸 환경 변수 차단 인자(-c shell_environment_policy.exclude=['IEUM_*'])를 넣는다.
/// - 실행할 때만 적용(설정 파일은 바꾸지 않음), 이미 있거나 사용자가 shell_environment_policy를 직접 정했으면 그대로
/// - {prompt} 또는 stdin용 "-" 앞, 없으면 끝에 넣는다
pub fn apply_codex_env_guard(command: &[String]) -> Vec<String> {
    if cli_of_command(command) != Some(Cli::Codex) || !command.iter().any(|a| a == "exec") {
        return command.to_vec();
    }
    if command.iter().any(|a| a.starts_with("shell_environment_policy")) {
        return command.to_vec();
    }
    let mut out = command.to_vec();
    let pos = out
        .iter()
        .position(|a| a.contains("{prompt}") || a == "-")
        .unwrap_or(out.len());
    out.splice(pos..pos, ["-c".to_string(), CODEX_SHELL_ENV_GUARD.to_string()]);
    out
}

/// ChatGPT Sites 협업실: 중계 서버에 역할 MCP 키가 든 환경 변수의 이름만 넘기게 한다
/// (Codex는 허락한 이름의 환경 변수만 MCP 서버에 넘긴다). 다른 협업실·다른 도구는 그대로.
pub fn apply_codex_relay_env(command: &[String], role: Role, origin: &str) -> Vec<String> {
    let mut out = command.to_vec();
    if !crate::mcpreg::relayed(origin) || cli_of_command(command) != Some(Cli::Codex) || !command.iter().any(|a| a == "exec") {
        return out;
    }
    let key = format!("mcp_servers.{}.env_vars=", Cli::Codex.mcp_server_name(role));
    if !command.iter().any(|a| a.starts_with(&key)) {
        let pos = out.iter().position(|a| a.contains("{prompt}") || a == "-").unwrap_or(out.len());
        out.splice(pos..pos, ["-c".to_string(), format!("{key}[\"{}\"]", crate::secrets::mcp_env_var(role))]);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codex_env_guard_inserted_once_before_prompt() {
        let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let base = v(&["codex", "exec", "-s", "read-only", "{prompt}"]);
        let got = apply_codex_env_guard(&base);
        assert_eq!(got, v(&["codex", "exec", "-s", "read-only", "-c", CODEX_SHELL_ENV_GUARD, "{prompt}"]));
        assert_eq!(apply_codex_env_guard(&got), got, "한 번만");
        // stdin 방식
        assert_eq!(apply_codex_env_guard(&v(&["codex", "exec", "-"])), v(&["codex", "exec", "-c", CODEX_SHELL_ENV_GUARD, "-"]));
        // 사용자가 직접 정한 정책은 존중
        let custom = v(&["codex", "exec", "-c", "shell_environment_policy.inherit=all", "{prompt}"]);
        assert_eq!(apply_codex_env_guard(&custom), custom);
        // codex exec가 아니면 그대로
        for other in [v(&["claude", "-p", "{prompt}"]), v(&["codex", "{prompt}"])] {
            assert_eq!(apply_codex_env_guard(&other), other);
        }
        // 설정 검증(키처럼 보이는 값 아님)을 통과
        crate::config::parse_config(&format!(
            "[roles.dots]\nenabled = true\ncommand = {}\n",
            toml::Value::Array(got.iter().map(|s| toml::Value::String(s.clone())).collect())
        ))
        .unwrap();
    }

    fn d(help: &str) -> Detected {
        Detected {
            path: Some(PathBuf::from("x")),
            help: Some(help.into()),
            ..Default::default()
        }
    }

    #[test]
    fn version_parsing() {
        assert_eq!(parse_version("2.1.341 (Claude Code)\n").as_deref(), Some("2.1.341"));
        assert_eq!(parse_version("codex-cli 0.172.0").as_deref(), Some("0.172.0"));
        assert_eq!(parse_version("0.71.1\r\n").as_deref(), Some("0.71.1"));
        assert_eq!(parse_version("v1.2.3-beta.1").as_deref(), Some("1.2.3-beta.1"));
        assert_eq!(parse_version("no version here"), None);
        assert_eq!(parse_version(""), None);
    }

    #[test]
    fn default_cli_choice_and_fallback() {
        let all = Cli::ALL;
        assert_eq!(default_cli(Role::Duet, &all), Some(Cli::Claude));
        assert_eq!(default_cli(Role::Dots, &all), Some(Cli::Codex));
        assert_eq!(default_cli(Role::Pickle, &all), Some(Cli::Antigravity));
        // 유료인 자체 CLI는 설치돼 있을 때만 먼저
        assert_eq!(default_cli(Role::Muse, &all), Some(Cli::Muse));
        assert_eq!(default_cli(Role::Grok, &all), Some(Cli::Grok));
        assert_eq!(default_cli(Role::Muse, &Cli::FALLBACK), Some(Cli::Antigravity));
        assert_eq!(default_cli(Role::Grok, &Cli::FALLBACK), Some(Cli::Claude));
        assert_eq!(first_cli(Role::Grok, |_| false), Cli::Claude, "없으면 무료로 쓸 수 있는 기본 도구를 제안");
        // 다른 역할을 대신하지 않음
        assert_eq!(default_cli(Role::Duet, &[Cli::Grok, Cli::Muse]), None);
        assert_eq!(default_cli(Role::Gemini, &all), Some(Cli::Antigravity));
        // agy 없음 → claude, codex, gemini 순
        assert_eq!(default_cli(Role::Gemini, &[Cli::Gemini]), Some(Cli::Gemini));
        assert_eq!(default_cli(Role::Muse, &[Cli::Codex, Cli::Claude]), Some(Cli::Claude));
        assert_eq!(default_cli(Role::Pickle, &[Cli::Codex]), Some(Cli::Codex));
        assert_eq!(default_cli(Role::Duet, &[Cli::Gemini]), Some(Cli::Gemini));
        assert_eq!(default_cli(Role::Duet, &[]), None);
    }

    #[test]
    fn command_cli_detection() {
        let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert_eq!(cli_of_command(&v(&["codex", "exec"])), Some(Cli::Codex));
        assert_eq!(cli_of_command(&v(&[r"C:\Users\me\AppData\Roaming\npm\codex.cmd"])), Some(Cli::Codex));
        assert_eq!(cli_of_command(&v(&["Claude.EXE"])), Some(Cli::Claude));
        assert_eq!(cli_of_command(&v(&["python"])), None);
        assert_eq!(cli_of_command(&[]), None);
    }

    #[test]
    fn agy_template_settings_and_workspace() {
        let dir = std::env::temp_dir().join(format!("ieum-agy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let t = template(Cli::Antigravity, Role::Gemini, None, Path::new("C:/cfg"), &[]);
        assert_eq!(&t[..3], &["agy", "-p", "{prompt}"]);
        assert!(t.contains(&"--no-server".to_string()));
        assert!(t.last().unwrap().ends_with("agy-settings-gemini.json"), "{t:?}");
        assert_eq!(cli_of_command(&t), Some(Cli::Antigravity));
        let v: serde_json::Value = serde_json::from_str(&agy_settings_json(Role::Gemini)).unwrap();
        assert_eq!(v["permissions"]["allow"][0], "mcp(ieum-gemini/*)");
        assert!(v["permissions"]["deny"].as_array().unwrap().iter().any(|x| x == "command(*)"));
        // 작업 공간 MCP: 다른 항목은 두고 이 역할 중계만, 키 없음
        std::fs::create_dir_all(dir.join(".agents")).unwrap();
        std::fs::write(dir.join(".agents/mcp_config.json"), r#"{"mcpServers":{"mine":{"command":"x"}}}"#).unwrap();
        let exe = Path::new("C:/p/ieum-connect.exe");
        assert!(agy_workspace_upsert(&dir, Role::Gemini, exe, "https://room.example/").unwrap());
        assert!(!agy_workspace_upsert(&dir, Role::Gemini, exe, "https://room.example").unwrap(), "같으면 다시 쓰지 않음");
        let text = std::fs::read_to_string(dir.join(".agents/mcp_config.json")).unwrap();
        let v: serde_json::Value = serde_json::from_str(&text).unwrap();
        assert_eq!(v["mcpServers"]["mine"]["command"], "x");
        assert_eq!(v["mcpServers"]["ieum-gemini"]["args"], serde_json::json!(["mcp-stdio", "gemini", "--origin", "https://room.example"]));
        assert!(!text.contains("Bearer") && !text.contains("ieum_"), "키·헤더 없음: {text}");
        assert!(is_native(Role::Gemini, Cli::Gemini) && is_native(Role::Gemini, Cli::Antigravity) && !is_native(Role::Dots, Cli::Antigravity));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn grok_and_muse_templates_are_confined() {
        let dir = PathBuf::from(r"C:\cfg");
        let g = template(Cli::Grok, Role::Grok, None, &dir, &[]);
        assert_eq!(&g[..5], ["grok", "-p", "{prompt}", "--permission-mode", "dontAsk"]);
        let i = g.iter().position(|a| a == "--allow").unwrap();
        assert_eq!(g[i + 1], "MCPTool(ieum-grok__*)");
        assert_eq!(g.iter().filter(|a| *a == "--allow").count(), 1, "허용은 이 역할 하나만");
        for t in ["Bash", "Edit", "Write", "WebFetch"] {
            assert!(g.windows(2).any(|w| w[0] == "--deny" && w[1] == t), "{t}");
        }
        assert!(!template(Cli::Grok, Role::Grok, Some(&d("--allow --deny")), &dir, &[]).contains(&"--no-subagents".to_string()));
        let m = template(Cli::Muse, Role::Muse, None, &dir, &[]);
        assert_eq!(m, ["muse", "exec", "--no-session-log", "--approval-mode", "never", "--sandbox-network", "restricted", "{prompt}"]);
        for t in [&g, &m] {
            assert!(!t.iter().any(|a| ["--yolo", "--always-approve", "--disable-sandbox", "--trust"].contains(&a.as_str())));
            crate::config::parse_config(&format!(
                "[roles.grok]\nenabled = true\ncommand = {}\n",
                toml::Value::Array(t.iter().map(|s| toml::Value::String(s.clone())).collect())
            ))
            .unwrap();
        }
        assert!(is_native(Role::Grok, Cli::Grok) && is_native(Role::Muse, Cli::Muse));
        assert!(!is_native(Role::Muse, Cli::Grok) && native_cli(Role::Pickle).is_none());
        assert_eq!(cli_of_command(&["C:/x/grok.exe".to_string()]), Some(Cli::Grok));
        assert_eq!(cli_of_command(&["muse.cmd".to_string()]), Some(Cli::Muse));
    }

    #[test]
    fn server_names() {
        assert_eq!(Cli::Codex.mcp_server_name(Role::Dots), "ieum_dots");
        assert_eq!(Cli::Claude.mcp_server_name(Role::Duet), "ieum-duet");
        assert_eq!(Cli::Gemini.mcp_server_name(Role::Pickle), "ieum-pickle");
    }

    #[test]
    fn templates_per_cli() {
        let dir = PathBuf::from(r"C:\cfg");
        let claude = template(Cli::Claude, Role::Duet, None, &dir, &[]);
        // 기존 듀엣 설정과 같은 형태 ({prompt}는 -p 바로 뒤)
        assert_eq!(claude, ["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-duet"]);
        let codex = template(Cli::Codex, Role::Dots, Some(&d("--ephemeral --skip-git-repo-check")), &dir, &[]);
        assert_eq!(
            codex,
            ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "{prompt}"]
        );
        let old_codex = template(Cli::Codex, Role::Dots, Some(&d("--skip-git-repo-check only")), &dir, &[]);
        assert!(!old_codex.contains(&"--ephemeral".to_string()));
        let gem = template(
            Cli::Gemini,
            Role::Muse,
            Some(&d("--skip-trust --allowed-mcp-server-names --policy -p")),
            &dir,
            &[],
        );
        assert_eq!(gem[0], "gemini");
        assert_eq!(gem[1], "--skip-trust");
        let i = gem.iter().position(|a| a == "--allowed-mcp-server-names").unwrap();
        assert_eq!(gem[i + 1], "ieum-muse");
        let p = gem.iter().position(|a| a == "--policy").unwrap();
        assert!(gem[p + 1].ends_with("gemini-policy-muse.toml"), "{gem:?}");
        // {prompt}는 -p 바로 뒤, 맨 끝 (배열 옵션이 지시문을 먹지 않게)
        assert_eq!(&gem[gem.len() - 2..], ["-p", "{prompt}"]);
        // 키·Bearer는 어디에도 없음
        for t in [&claude, &codex, &gem] {
            assert!(!t.iter().any(|a| a.contains("ieum_0") || a.to_lowercase().contains("bearer")));
            crate::config::parse_config(&format!(
                "[roles.dots]\nenabled = true\ncommand = {}\n",
                toml::Value::Array(t.iter().map(|s| toml::Value::String(s.clone())).collect())
            ))
            .unwrap();
        }
    }

    #[test]
    fn claude_isolation_args_and_config() {
        let dir = PathBuf::from(r"C:\cfg");
        let file = dir.join(claude_mcp_file(Role::Duet));
        let base: Vec<String> = ["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-duet"].map(String::from).to_vec();
        let on = apply_claude_isolation(&base, Role::Duet, Some(&file));
        assert_eq!(&on[..5], &base[..]);
        assert_eq!(&on[5..], ["--strict-mcp-config", "--mcp-config", file.to_str().unwrap()]);
        // 여러 번 적용해도 같음, None이면 원래대로
        assert_eq!(apply_claude_isolation(&on, Role::Duet, Some(&file)), on);
        assert_eq!(apply_claude_isolation(&on, Role::Duet, None), base);
        // 사용자 --mcp-config가 있으면 건드리지 않음
        let custom: Vec<String> = ["claude", "-p", "{prompt}", "--mcp-config", "my.json"].map(String::from).to_vec();
        assert_eq!(apply_claude_isolation(&custom, Role::Duet, Some(&file)), custom);
        // claude가 아니면 그대로
        let codex: Vec<String> = ["codex", "exec", "{prompt}"].map(String::from).to_vec();
        assert_eq!(apply_claude_isolation(&codex, Role::Duet, Some(&file)), codex);
        // 설정 파일: 그 역할 서버 하나, 키 값 없이 환경 변수 참조
        let j: serde_json::Value = serde_json::from_str(&claude_mcp_json(Role::Duet, "https://x.dev/")).unwrap();
        let servers = j["mcpServers"].as_object().unwrap();
        assert_eq!(servers.len(), 1);
        assert_eq!(j["mcpServers"]["ieum-duet"]["url"], "https://x.dev/bridge");
        assert_eq!(j["mcpServers"]["ieum-duet"]["headers"]["Authorization"], "Bearer ${IEUM_DUET_MCP_KEY}");
        // 지원 여부: 도움말 확인
        let d = |h: &str| Detected { help: Some(h.into()), ..Default::default() };
        assert!(claude_supports_isolation(Some(&d("  --strict-mcp-config   Only use MCP servers from --mcp-config"))));
        assert!(!claude_supports_isolation(Some(&d("  --allowedTools"))));
        assert!(!claude_supports_isolation(None));
    }

    #[test]
    fn gemini_policy_allows_only_own_server() {
        let t = gemini_policy_toml(Role::Pickle);
        let v: toml::Value = toml::from_str(&t).unwrap();
        let rules = v["rule"].as_array().unwrap();
        assert_eq!(rules[0]["mcpName"].as_str(), Some("ieum-pickle"));
        assert_eq!(rules[0]["decision"].as_str(), Some("allow"));
        assert_eq!(rules[1]["mcpName"].as_str(), Some("*"));
        assert_eq!(rules[1]["decision"].as_str(), Some("deny"));
        assert!(rules[0]["priority"].as_integer() > rules[1]["priority"].as_integer());
        let denied = rules[2]["toolName"].as_array().unwrap();
        assert!(denied.iter().any(|x| x.as_str() == Some("run_shell_command")));
        assert!(denied.iter().any(|x| x.as_str() == Some("write_file")));
        // 모든 규칙에 toolName이 있어야 Gemini 스키마 검증 통과
        assert!(rules.iter().all(|r| r.get("toolName").is_some()));
    }

    #[test]
    fn codex_isolation_follows_registration() {
        let v = |s: &[&str]| s.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        let base = v(&["codex", "exec", "--skip-git-repo-check", "-s", "read-only", "{prompt}"]);
        let reg = v(&["ieum_dots", "ieum_muse", "github"]);
        let got = apply_codex_isolation(&base, Role::Dots, &reg);
        assert_eq!(
            got,
            v(&["codex", "exec", "--skip-git-repo-check", "-s", "read-only", "-c", "mcp_servers.ieum_muse.enabled=false", "{prompt}"])
        );
        // 등록이 사라진 이름의 끄기 인자는 제거, 새로 등록된 것은 추가 (멱등)
        let reg2 = v(&["ieum_dots", "ieum_pickle"]);
        let got2 = apply_codex_isolation(&got, Role::Dots, &reg2);
        assert_eq!(
            got2,
            v(&["codex", "exec", "--skip-git-repo-check", "-s", "read-only", "-c", "mcp_servers.ieum_pickle.enabled=false", "{prompt}"])
        );
        assert_eq!(apply_codex_isolation(&got2, Role::Dots, &reg2), got2);
        // 다른 -c 인자와 stdin 방식 유지
        let custom = v(&["codex", "exec", "-c", "model=\"o3\"", "-"]);
        let got3 = apply_codex_isolation(&custom, Role::Muse, &reg);
        assert_eq!(got3, v(&["codex", "exec", "-c", "model=\"o3\"", "-c", "mcp_servers.ieum_dots.enabled=false", "-"]));
        // codex가 아니면 그대로
        let claude = v(&["claude", "-p", "{prompt}"]);
        assert_eq!(apply_codex_isolation(&claude, Role::Duet, &reg), claude);
    }

    #[test]
    fn finds_cmd_and_reports_ps1_only() {
        let base = std::env::temp_dir().join(format!("ieum-connect-clis-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);
        let a = base.join("a");
        let b = base.join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        std::fs::write(a.join("gemini.ps1"), "").unwrap();
        std::fs::write(a.join("codex.ps1"), "").unwrap();
        std::fs::write(b.join("codex.cmd"), "@echo off").unwrap();
        let dirs = vec![a.clone(), b.clone()];
        let pe = ".COM;.EXE;.BAT;.CMD;.PS1";
        let (p, ps1) = find_cli(Cli::Codex, &dirs, pe, true);
        assert_eq!(p, Some(b.join("codex.cmd")));
        assert!(!ps1);
        let (p, ps1) = find_cli(Cli::Gemini, &dirs, pe, true);
        assert_eq!(p, None);
        assert!(ps1, ".ps1만 있음을 알려야 함");
        let (p, ps1) = find_cli(Cli::Claude, &dirs, pe, true);
        assert_eq!((p, ps1), (None, false));
        let _ = std::fs::remove_dir_all(&base);
    }
}
