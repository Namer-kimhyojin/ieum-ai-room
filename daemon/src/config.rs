//! 설정 파일(TOML) 읽기와 검증. 설정에는 비밀값을 넣지 않는다.

use serde::Deserialize;
use std::collections::BTreeMap;
use std::fmt;
use std::path::{Path, PathBuf};

pub const DEFAULT_ORIGIN: &str = "https://ieum.example.invalid";
pub const MIN_INTERVAL_SECS: u64 = 60;
pub const DEFAULT_TIMEOUT_SECS: u64 = 900;
pub const MIN_TIMEOUT_SECS: u64 = 30;
pub const MAX_TIMEOUT_SECS: u64 = 4 * 3600;

/// 이음 역할 6종. 그 외 역할은 거부한다.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Role {
    Pickle,
    Duet,
    Muse,
    Dots,
    Gemini,
    Grok,
}

impl Role {
    pub const ALL: [Role; 6] = [Role::Pickle, Role::Duet, Role::Muse, Role::Dots, Role::Gemini, Role::Grok];

    pub fn as_str(self) -> &'static str {
        match self {
            Role::Pickle => "pickle",
            Role::Duet => "duet",
            Role::Muse => "muse",
            Role::Dots => "dots",
            Role::Gemini => "gemini",
            Role::Grok => "grok",
        }
    }

    /// 한국어 표시 이름
    pub fn label(self) -> &'static str {
        match self {
            Role::Pickle => "피클",
            Role::Duet => "듀엣",
            Role::Muse => "뮤즈",
            Role::Dots => "닷츠",
            Role::Gemini => "제미나이",
            Role::Grok => "그록",
        }
    }

    pub fn parse(s: &str) -> Result<Role, String> {
        match s.trim().to_ascii_lowercase().as_str() {
            "pickle" => Ok(Role::Pickle),
            "duet" => Ok(Role::Duet),
            "muse" => Ok(Role::Muse),
            "dots" => Ok(Role::Dots),
            "gemini" => Ok(Role::Gemini),
            "grok" => Ok(Role::Grok),
            other => Err(format!(
                "알 수 없는 역할 '{other}' (허용: pickle, duet, muse, dots, gemini, grok)"
            )),
        }
    }
}

impl fmt::Display for Role {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl std::str::FromStr for Role {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        Role::parse(s)
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawConfig {
    origin: Option<String>,
    #[serde(default)]
    roles: BTreeMap<String, RawRole>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct RawRole {
    #[serde(default)]
    enabled: bool,
    interval_seconds: Option<u64>,
    #[serde(default)]
    command: Vec<String>,
    timeout_seconds: Option<u64>,
    #[serde(default)]
    stdin_prompt: bool,
    workdir: Option<PathBuf>,
    /// 이 CLI를 쓸 수 없으면(없음·사용 한도·로그인) 설치된 다른 CLI가 대신 실행 (기본 true)
    fallback: Option<bool>,
}

/// 검증된 역할 설정
#[derive(Debug, Clone, PartialEq)]
pub struct RoleConfig {
    pub enabled: bool,
    /// None이면 서버의 poll_after_seconds를 따른다. Some이면 60초 이상.
    pub interval_seconds: Option<u64>,
    /// argv 배열. 셸을 거치지 않는다. command[0]은 실행 파일.
    pub command: Vec<String>,
    pub timeout_seconds: u64,
    /// true면 프롬프트를 argv 대신 표준입력으로 전달한다.
    pub stdin_prompt: bool,
    pub workdir: Option<PathBuf>,
    /// 대신 실행 허용 (기본 true): 이 CLI가 막히면 설치된 다른 CLI가 이 역할로 처리
    pub fallback: bool,
}

/// 검증된 전체 설정
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    /// 끝 슬래시를 뺀 origin (예: https://ieum.example.invalid)
    pub origin: String,
    pub roles: BTreeMap<Role, RoleConfig>,
}

impl Config {
    pub fn enabled_roles(&self) -> Vec<Role> {
        self.roles
            .iter()
            .filter(|(_, rc)| rc.enabled)
            .map(|(r, _)| *r)
            .collect()
    }
}

/// 문자열에서 설정을 읽고 검증한다.
pub fn parse_config(text: &str) -> Result<Config, String> {
    let raw: RawConfig = toml::from_str(text).map_err(|e| format!("설정 파일 형식 오류: {e}"))?;
    let origin = validate_origin(raw.origin.as_deref().unwrap_or(DEFAULT_ORIGIN))?;
    let mut roles = BTreeMap::new();
    for (name, rr) in raw.roles {
        let role = Role::parse(&name)?;
        let rc = validate_role(role, rr)?;
        if roles.insert(role, rc).is_some() {
            return Err(format!(
                "역할 '{role}'이 두 번 정의되었습니다 ([roles.{name}]). 대소문자만 다른 표는 같은 역할입니다 — 하나만 남기세요."
            ));
        }
    }
    Ok(Config { origin, roles })
}

pub fn load_config(path: &Path) -> Result<Config, String> {
    let text = std::fs::read_to_string(path).map_err(|e| {
        format!(
            "설정 파일을 읽지 못했습니다: {} ({e}). 'ieum-connect init'으로 예시 설정을 만드세요.",
            path.display()
        )
    })?;
    parse_config(&text)
}

fn validate_role(role: Role, rr: RawRole) -> Result<RoleConfig, String> {
    let ctx = |m: String| format!("[roles.{role}] {m}");
    if let Some(iv) = rr.interval_seconds {
        if iv < MIN_INTERVAL_SECS {
            return Err(ctx(format!(
                "interval_seconds는 {MIN_INTERVAL_SECS} 이상이어야 합니다 (현재 {iv})"
            )));
        }
    }
    let timeout = rr.timeout_seconds.unwrap_or(DEFAULT_TIMEOUT_SECS);
    if !(MIN_TIMEOUT_SECS..=MAX_TIMEOUT_SECS).contains(&timeout) {
        return Err(ctx(format!(
            "timeout_seconds는 {MIN_TIMEOUT_SECS}~{MAX_TIMEOUT_SECS} 사이여야 합니다 (현재 {timeout})"
        )));
    }
    for a in &rr.command {
        if looks_like_secret(a) {
            return Err(ctx(
                "command에 키처럼 보이는 값(irp_…/Bearer …)이 있습니다. 키는 'ieum-connect key set'으로 OS 자격 증명 저장소에만 넣으세요."
                    .into(),
            ));
        }
        if a.contains('\0') {
            return Err(ctx("command 인자에 NUL 문자가 있습니다".into()));
        }
    }
    if rr.enabled {
        if rr.command.is_empty() || rr.command[0].trim().is_empty() {
            return Err(ctx("enabled=true이면 command가 필요합니다 (예: [\"codex\", \"exec\", \"{prompt}\"])".into()));
        }
        if rr.command[0].contains('{') {
            return Err(ctx("command[0](실행 파일)에는 자리표시자를 쓸 수 없습니다".into()));
        }
        let has_prompt = rr.command.iter().skip(1).any(|a| a.contains("{prompt}"));
        if !has_prompt && !rr.stdin_prompt {
            return Err(ctx(
                "command 인자에 {prompt}가 없습니다. {prompt}를 넣거나 stdin_prompt = true로 설정하세요."
                    .into(),
            ));
        }
    }
    Ok(RoleConfig {
        enabled: rr.enabled,
        interval_seconds: rr.interval_seconds,
        command: rr.command,
        timeout_seconds: timeout,
        stdin_prompt: rr.stdin_prompt,
        workdir: rr.workdir,
        fallback: rr.fallback.unwrap_or(true),
    })
}

/// 키 형식처럼 보이는 값을 설정에서 거부하기 위한 간단한 검사
fn looks_like_secret(s: &str) -> bool {
    let lower = s.to_ascii_lowercase();
    lower.contains("irp_") || lower.contains("bearer ")
}

/// origin 검증: https만 허용(로컬 시험용 127.0.0.1/localhost/[::1]은 http 허용).
/// 경로·쿼리·사용자 정보는 허용하지 않는다.
pub fn validate_origin(origin: &str) -> Result<String, String> {
    let o = origin.trim().trim_end_matches('/');
    let (scheme, rest) = o
        .split_once("://")
        .ok_or_else(|| format!("origin 형식 오류: {o}"))?;
    let host_port = rest;
    if host_port.is_empty()
        || host_port.contains('/')
        || host_port.contains('?')
        || host_port.contains('#')
        || host_port.contains('@')
        || host_port.contains(char::is_whitespace)
    {
        return Err(format!(
            "origin에는 경로·쿼리·사용자 정보를 넣지 마세요 (예: {DEFAULT_ORIGIN}): {o}"
        ));
    }
    let host = if host_port.starts_with('[') {
        host_port
            .split(']')
            .next()
            .map(|h| format!("{h}]"))
            .unwrap_or_default()
    } else {
        host_port.split(':').next().unwrap_or("").to_string()
    };
    let loopback = matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]");
    match scheme {
        "https" => {}
        "http" if loopback => {}
        _ => {
            return Err(format!(
                "origin은 https://만 허용합니다 (로컬 시험 주소 제외): {o}"
            ))
        }
    }
    if !host_port
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | ':' | '[' | ']'))
    {
        return Err(format!("origin 호스트 형식 오류: {o}"));
    }
    Ok(format!("{scheme}://{host_port}"))
}

/// 기본 설정 폴더: Windows는 %APPDATA%\ieum-connect, 그 외는 $XDG_CONFIG_HOME 또는 ~/.config/ieum-connect
pub fn default_config_dir() -> PathBuf {
    if cfg!(windows) {
        if let Some(a) = std::env::var_os("APPDATA") {
            return PathBuf::from(a).join("ieum-connect");
        }
    }
    if let Some(x) = std::env::var_os("XDG_CONFIG_HOME") {
        return PathBuf::from(x).join("ieum-connect");
    }
    if let Some(h) = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")) {
        return PathBuf::from(h).join(".config").join("ieum-connect");
    }
    PathBuf::from(".").join("ieum-connect")
}

pub fn default_config_path() -> PathBuf {
    default_config_dir().join("config.toml")
}

/// 설정 파일과 같은 폴더의 부속 파일 경로
/// 실행 중인 트레이에 "설정을 다시 읽어라" 신호: 내용은 두고 수정 시각만 지금으로 (트레이는 수정 시각 변화를 보고 다시 시작)
pub fn signal_reload(config_path: &Path) -> bool {
    std::fs::File::options()
        .write(true)
        .open(config_path)
        .and_then(|f| f.set_modified(std::time::SystemTime::now()))
        .is_ok()
}

pub fn sibling(config_path: &Path, name: &str) -> PathBuf {
    config_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("."))
        .join(name)
}

/// 'init'이 쓰는 주석 포함 예시 설정. 비밀값은 없다.
pub const EXAMPLE_CONFIG: &str = r#"# ieum-connect 설정 파일 (비밀값 금지: 키는 'ieum-connect key set <역할>'로 OS 자격 증명 저장소에 저장)
#
# 동작: 역할마다 {origin}/api/v1/<역할>/poll 조회 → 업무가 있을 때만 command를 한 번 실행
# 자리표시자(각 argv 원소 안에서만 치환, 셸 미사용):
#   {prompt} 실행 지시문 · {role} 역할 · {scope} 대상 종류 · {id} 대상 번호 · {action} assign/finalize
# interval_seconds: 생략하면 서버 권장값(poll_after_seconds). 지정하면 그 값(최소 60초)
# timeout_seconds: 에이전트 1회 실행 제한 시간(기본 900초). 넘기면 강제 종료
# stdin_prompt = true: 프롬프트를 표준입력으로 전달(이때 command에 "-" 등 CLI 규칙에 맞춰 지정)
# workdir: 에이전트 실행 폴더(생략 시 설정 폴더\work\<역할>)

origin = "https://ieum.example.invalid"

# 닷츠·뮤즈·피클: Codex CLI ('codex mcp add'로 역할별 MCP 서버 ieum_dots/ieum_muse/ieum_pickle 등록)
# 한 PC에 두 역할 이상 MCP 서버를 등록했다면 각 command의 "-c" 두 줄 주석을 풀어 다른 역할 도구를 끔
#   (등록하지 않은 서버 이름을 넣으면 Codex가 'invalid transport'로 시작하지 못하므로 등록한 것만)
# 다른 역할의 MCP 키 환경 변수(IEUM_<역할>_MCP_KEY)는 ieum-connect가 자식 환경에서 자동으로 지움

[roles.dots]
enabled = false
# interval_seconds = 300
command = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
           # "-c", "mcp_servers.ieum_muse.enabled=false",
           # "-c", "mcp_servers.ieum_pickle.enabled=false",
           "{prompt}"]
timeout_seconds = 900

[roles.muse]
enabled = false
command = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
           # "-c", "mcp_servers.ieum_dots.enabled=false",
           # "-c", "mcp_servers.ieum_pickle.enabled=false",
           "{prompt}"]
timeout_seconds = 900

[roles.pickle]
enabled = false
command = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
           # "-c", "mcp_servers.ieum_dots.enabled=false",
           # "-c", "mcp_servers.ieum_muse.enabled=false",
           "{prompt}"]
timeout_seconds = 900

# 듀엣: Claude Code ('claude mcp add'로 ieum-duet MCP 서버를 먼저 등록)
[roles.duet]
enabled = false
command = ["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-duet"]
timeout_seconds = 900
"#;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn example_config_parses() {
        let c = parse_config(EXAMPLE_CONFIG).unwrap();
        assert_eq!(c.origin, DEFAULT_ORIGIN);
        assert_eq!(c.roles.len(), 4);
        assert!(c.enabled_roles().is_empty());
        assert_eq!(c.roles[&Role::Duet].command[0], "claude");
        // 주석 상태에서는 다른 역할 끄기 인자가 들어가지 않음
        assert!(!c.roles[&Role::Dots].command.iter().any(|a| a == "-c"));
    }

    #[test]
    fn example_config_isolation_lines_uncomment() {
        // 주석을 풀면 각 Codex 역할이 다른 두 역할의 MCP 서버를 끄는지 확인
        let text = EXAMPLE_CONFIG.replace("# \"-c\"", "\"-c\"");
        let c = parse_config(&text).unwrap();
        let codex = [
            (Role::Dots, ["ieum_muse", "ieum_pickle"]),
            (Role::Muse, ["ieum_dots", "ieum_pickle"]),
            (Role::Pickle, ["ieum_dots", "ieum_muse"]),
        ];
        for (role, others) in codex {
            let cmd = &c.roles[&role].command;
            assert_eq!(cmd.last().map(String::as_str), Some("{prompt}"), "{role}");
            for o in others {
                let want = format!("mcp_servers.{o}.enabled=false");
                let pos = cmd.iter().position(|a| *a == want);
                assert!(pos.is_some(), "{role}: {want} 없음 {cmd:?}");
                assert_eq!(cmd[pos.unwrap() - 1], "-c");
            }
            let own = format!("mcp_servers.ieum_{role}.enabled=false");
            assert!(!cmd.contains(&own), "{role}: 자기 서버를 끄면 안 됨");
        }
    }

    #[test]
    fn rejects_duplicate_role_case_variants() {
        let e = parse_config(
            "[roles.DOTS]\nenabled = true\ncommand = [\"a\", \"{prompt}\"]\n[roles.dots]\nenabled = false\n",
        )
        .unwrap_err();
        assert!(e.contains("두 번"), "{e}");
    }

    #[test]
    fn full_role_table() {
        let c = parse_config(
            r#"
origin = "https://ieum.example.invalid/"
[roles.dots]
enabled = true
interval_seconds = 300
command = ["codex", "exec", "--skip-git-repo-check", "{prompt}"]
timeout_seconds = 900
"#,
        )
        .unwrap();
        assert_eq!(c.origin, "https://ieum.example.invalid");
        let d = &c.roles[&Role::Dots];
        assert!(d.enabled);
        assert_eq!(d.interval_seconds, Some(300));
        assert_eq!(d.timeout_seconds, 900);
        assert_eq!(c.enabled_roles(), vec![Role::Dots]);
    }

    #[test]
    fn readme_examples_parse() {
        let c = parse_config(
            r#"
[roles.dots]
enabled = true
command = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only",
           "-c", "mcp_servers.ieum_muse.enabled=false",
           "-c", "mcp_servers.ieum_pickle.enabled=false",
           "{prompt}"]
timeout_seconds = 900
[roles.muse]
enabled = true
stdin_prompt = true
command = ["codex", "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-"]
[roles.duet]
enabled = true
command = ["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-duet"]
"#,
        )
        .unwrap();
        assert_eq!(c.enabled_roles().len(), 3);
        assert!(c.roles[&Role::Muse].stdin_prompt);
    }

    #[test]
    fn defaults_apply() {
        let c = parse_config("[roles.muse]\nenabled = true\ncommand = [\"x\", \"{prompt}\"]\n").unwrap();
        assert_eq!(c.origin, DEFAULT_ORIGIN);
        let m = &c.roles[&Role::Muse];
        assert_eq!(m.interval_seconds, None);
        assert_eq!(m.timeout_seconds, DEFAULT_TIMEOUT_SECS);
    }

    #[test]
    fn rejects_unknown_role() {
        let e = parse_config("[roles.robot]\nenabled = true\ncommand = [\"x\", \"{prompt}\"]\n")
            .unwrap_err();
        assert!(e.contains("robot"), "{e}");
    }

    #[test]
    fn rejects_unknown_field_and_secret_field() {
        assert!(parse_config("[roles.dots]\nkey = \"abc\"\n").is_err());
        assert!(parse_config("token = \"abc\"\n").is_err());
    }

    #[test]
    fn rejects_short_interval() {
        let e = parse_config(
            "[roles.dots]\nenabled = true\ninterval_seconds = 59\ncommand = [\"x\", \"{prompt}\"]\n",
        )
        .unwrap_err();
        assert!(e.contains("60"), "{e}");
        assert!(parse_config(
            "[roles.dots]\nenabled = true\ninterval_seconds = 60\ncommand = [\"x\", \"{prompt}\"]\n"
        )
        .is_ok());
    }

    #[test]
    fn rejects_bad_timeout() {
        assert!(parse_config(
            "[roles.dots]\nenabled = true\ntimeout_seconds = 5\ncommand = [\"x\", \"{prompt}\"]\n"
        )
        .is_err());
    }

    #[test]
    fn enabled_role_needs_command_and_prompt() {
        assert!(parse_config("[roles.dots]\nenabled = true\n").is_err());
        assert!(parse_config("[roles.dots]\nenabled = true\ncommand = [\"codex\", \"exec\"]\n").is_err());
        assert!(parse_config(
            "[roles.dots]\nenabled = true\nstdin_prompt = true\ncommand = [\"codex\", \"exec\", \"-\"]\n"
        )
        .is_ok());
        // 비활성 역할은 command 없이도 허용
        assert!(parse_config("[roles.dots]\nenabled = false\n").is_ok());
        // 실행 파일 자리에는 자리표시자 금지
        assert!(parse_config("[roles.dots]\nenabled = true\ncommand = [\"{prompt}\"]\n").is_err());
    }

    #[test]
    fn rejects_secret_in_command() {
        let e = parse_config(
            "[roles.dots]\nenabled = true\ncommand = [\"x\", \"--key\", \"irp_0123\", \"{prompt}\"]\n",
        )
        .unwrap_err();
        assert!(e.contains("key set"), "{e}");
    }

    #[test]
    fn origin_rules() {
        assert_eq!(
            validate_origin("https://a.example.com/").unwrap(),
            "https://a.example.com"
        );
        assert!(validate_origin("http://a.example.com").is_err());
        assert!(validate_origin("https://a.example.com/path").is_err());
        assert!(validate_origin("https://a.example.com?x=1").is_err());
        assert!(validate_origin("https://user@a.example.com").is_err());
        assert!(validate_origin("ftp://a.example.com").is_err());
        assert_eq!(
            validate_origin("http://127.0.0.1:8787").unwrap(),
            "http://127.0.0.1:8787"
        );
        assert!(validate_origin("http://localhost:1").is_ok());
        assert!(validate_origin("http://[::1]:1").is_ok());
    }

    #[test]
    fn role_parse() {
        assert_eq!(Role::parse("DOTS").unwrap(), Role::Dots);
        assert!(Role::parse("admin").is_err());
        for r in Role::ALL {
            assert_eq!(Role::parse(r.as_str()).unwrap(), r);
        }
    }
}

#[cfg(test)]
mod reload_tests {
    use super::*;
    use std::time::{Duration, SystemTime};

    #[test]
    fn signal_reload_bumps_modified_time_without_changing_text() {
        let dir = std::env::temp_dir().join(format!("ieum-reload-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let p = dir.join("config.toml");
        std::fs::write(&p, "origin = \"https://x.dev\"\n").unwrap();
        let old = SystemTime::now() - Duration::from_secs(3600);
        std::fs::File::options().write(true).open(&p).unwrap().set_modified(old).unwrap();
        assert!(signal_reload(&p));
        let now = std::fs::metadata(&p).unwrap().modified().unwrap();
        assert!(now > old + Duration::from_secs(3000), "수정 시각이 지금으로");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "origin = \"https://x.dev\"\n");
        assert!(!signal_reload(&dir.join("없음.toml")), "없는 파일은 만들지 않음");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
