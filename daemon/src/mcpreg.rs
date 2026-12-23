//! 역할 MCP 서버 등록 (Claude Code·Codex·Gemini). 키는 설정 파일·명령줄에 넣지 않고
//! 환경 변수 참조(IEUM_<역할>_MCP_KEY)만 등록한다. 실제 키는 ieum-connect가 그 역할 에이전트를
//! 실행할 때 자식 환경에만 넣는다.
//!
//! - codex:  `codex mcp add ieum_<역할> --url <origin>/bridge --bearer-token-env-var IEUM_<역할>_MCP_KEY`
//! - claude: `claude mcp add --transport http --scope user ieum-<역할> <origin>/bridge --header "Authorization: Bearer ${IEUM_<역할>_MCP_KEY}"`
//!   (Claude Code는 헤더의 ${VAR}를 연결 시점에 풀고, 설정 파일에는 참조 그대로 둔다)
//! - gemini: ~/.gemini/settings.json의 mcpServers에 직접 병합
//!   (`gemini mcp add`는 저장할 때 기존 항목의 ${VAR}를 실제 값으로 풀어 써서 키가 파일에 남을 수 있으므로 쓰지 않음)
//!
//! ChatGPT Sites 협업실은 문 앞에서 사이트 출입 열쇠를 확인하므로 AI 도구가 직접 접속할 수 없다.
//! 그때는 모든 도구에 중계(`ieum-connect mcp-stdio <역할> --origin <주소>`)를 등록하고,
//! 열쇠는 중계가 OS 자격 증명 저장소에서 읽어 붙인다(에이전트에는 넘기지 않음).

use crate::clis::Cli;
use crate::config::Role;
use crate::secrets::mcp_env_var;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

/// 역할 MCP 주소 (Bearer 키 방식)
pub fn bridge_url(origin: &str) -> String {
    format!("{}/bridge", origin.trim_end_matches('/'))
}

/// OAuth 방식 MCP 주소 (codex mcp login 등으로 이미 연결한 경우)
pub fn oauth_url(origin: &str) -> String {
    format!("{}/mcp", origin.trim_end_matches('/'))
}

/// 헤더에 넣을 환경 변수 참조 (값 아님)
pub fn auth_header_ref(role: Role) -> String {
    format!("Bearer ${{{}}}", mcp_env_var(role))
}

/// 기존 등록 상태
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Entry {
    /// 없음 → 등록 필요
    Missing,
    /// <origin>/bridge + IEUM_<역할>_MCP_KEY 참조 → 그대로, MCP 키 필요
    EnvRef,
    /// <origin>/mcp (OAuth 로그인) → 그대로, MCP 키 불필요
    OAuth,
    /// <origin>/bridge + 다른 인증(직접 넣은 키 등) → 그대로, MCP 키 불필요
    Literal,
    /// <origin>/bridge인데 인증 정보가 비었거나 깨짐 → 고쳐야 함
    Broken(String),
    /// 같은 이름이 다른 주소를 가리킴 → 건드리지 않음
    Conflict(String),
}

impl Entry {
    /// ieum-connect가 이 역할 MCP 키를 자식 환경에 넣어야 동작하는가
    pub fn needs_key(&self) -> bool {
        matches!(self, Entry::Missing | Entry::EnvRef | Entry::Broken(_))
    }

    pub fn describe(&self) -> String {
        match self {
            Entry::Missing => "등록 안 됨".into(),
            Entry::EnvRef => "등록됨 (키는 연결 도구가 실행 시에만 전달)".into(),
            Entry::OAuth => "OAuth 연결 유지 (MCP 키 불필요)".into(),
            Entry::Literal => "기존 등록 유지 (직접 넣은 인증 사용)".into(),
            Entry::Broken(m) => format!("등록이 깨짐: {m}"),
            Entry::Conflict(u) => format!("같은 이름이 다른 주소({u})를 가리킴 · 그대로 둠"),
        }
    }
}

/// 중계로 등록해야 하는 협업실인가 (ChatGPT Sites)
pub fn relayed(origin: &str) -> bool {
    crate::gate::sites(origin)
}

fn relay_exe() -> String {
    crate::mcpstdio::proxy_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_else(|_| "ieum-connect".into())
}

/// 중계 인자: mcp-stdio <역할> --origin <주소>
pub fn relay_args(role: Role, origin: &str) -> Vec<String> {
    ["mcp-stdio", role.as_str(), "--origin", origin.trim_end_matches('/')].map(String::from).to_vec()
}

/// 환경 변수 참조 (값 아님)
fn env_ref(role: Role) -> String {
    format!("${{{}}}", mcp_env_var(role))
}

/// 중계 서버 항목: 실행 파일·인자·환경 변수 참조
pub fn relay_server(role: Role, origin: &str) -> Value {
    json!({ "command": relay_exe(), "args": relay_args(role, origin), "env": { mcp_env_var(role): env_ref(role) } })
}

/// 중계로 써야 하는 협업실의 기존 항목 분류. None이면 주소로 분류한다.
/// `env_in_entry`: 키 참조가 항목 안에 있어야 하는 도구인가 (Codex는 실행할 때 이름만 넘긴다)
fn by_relay(s: &Value, role: Role, origin: &str, env_in_entry: bool) -> Option<Entry> {
    if !relayed(origin) {
        return None;
    }
    let url = s.get("httpUrl").or_else(|| s.get("url")).and_then(Value::as_str);
    if url.is_some_and(|u| same_url(u, &bridge_url(origin))) {
        return Some(Entry::Broken("ChatGPT Sites에는 직접 접속할 수 없음".into()));
    }
    let args: Vec<&str> = s.get("args")?.as_array()?.iter().filter_map(Value::as_str).collect();
    let ["mcp-stdio", r, "--origin", o] = args[..] else { return None };
    if !same_url(o, origin) {
        return Some(Entry::Conflict(o.chars().take(120).collect()));
    }
    let exe = s.get("command").and_then(Value::as_str).unwrap_or("");
    if r != role.as_str() || (exe != relay_exe() && !Path::new(exe).is_file()) {
        return Some(Entry::Broken("연결 도구 위치나 비서가 다름".into()));
    }
    if !env_in_entry {
        return Some(Entry::EnvRef);
    }
    Some(match s.get("env").and_then(|e| e.get(mcp_env_var(role))).and_then(Value::as_str).map(str::trim) {
        Some(v) if v == env_ref(role) => Entry::EnvRef,
        Some(v) if !v.is_empty() => Entry::Literal,
        _ => Entry::Broken("키 환경 변수가 지정되지 않음".into()),
    })
}

fn same_url(a: &str, b: &str) -> bool {
    a.trim().trim_end_matches('/').eq_ignore_ascii_case(b.trim().trim_end_matches('/'))
}

/// 주소로 1차 분류 (None이면 같은 bridge 주소 → 인증 확인 필요)
fn by_url(url: Option<&str>, origin: &str) -> Option<Entry> {
    match url {
        None => Some(Entry::Missing),
        Some(u) if u.trim().is_empty() => Some(Entry::Conflict("주소 없음".into())),
        Some(u) if same_url(u, &bridge_url(origin)) => None,
        Some(u) if same_url(u, &oauth_url(origin)) => Some(Entry::OAuth),
        Some(u) => Some(Entry::Conflict(u.chars().take(120).collect())),
    }
}

/// Authorization 헤더 값으로 분류
fn by_auth_header(value: Option<&str>, role: Role) -> Entry {
    let var = mcp_env_var(role);
    match value.map(str::trim) {
        Some(v) if v.contains(&format!("${{{var}}}")) || v.ends_with(&format!("${var}")) => Entry::EnvRef,
        Some(v) => {
            let token = v.strip_prefix("Bearer").map(str::trim).unwrap_or(v);
            if token.is_empty() {
                Entry::Broken("Authorization 헤더가 비어 있음".into())
            } else {
                Entry::Literal
            }
        }
        None => Entry::Broken("인증 헤더 없음".into()),
    }
}

/// `codex mcp list --json` 출력에서 ieum_<역할> 상태
pub fn classify_codex(list_json: &str, role: Role, origin: &str) -> Entry {
    let name = Cli::Codex.mcp_server_name(role);
    let Some(arr) = parse_json_array(list_json) else {
        return Entry::Missing;
    };
    let Some(item) = arr.iter().find(|s| s.get("name").and_then(Value::as_str) == Some(name.as_str())) else {
        return Entry::Missing;
    };
    let t = item.get("transport").cloned().unwrap_or(Value::Null);
    if let Some(e) = by_relay(&t, role, origin, false) {
        return e;
    }
    if let Some(e) = by_url(t.get("url").and_then(Value::as_str).or(Some("")), origin) {
        return e;
    }
    match t.get("bearer_token_env_var").and_then(Value::as_str) {
        Some(v) if v == mcp_env_var(role) => Entry::EnvRef,
        Some(_) => Entry::Literal,
        None => {
            let has_header = |k: &str| {
                t.get(k)
                    .and_then(Value::as_object)
                    .map(|m| m.keys().any(|h| h.eq_ignore_ascii_case("authorization")))
                    .unwrap_or(false)
            };
            if has_header("http_headers") || has_header("env_http_headers") {
                Entry::Literal
            } else {
                Entry::Broken("Bearer 키 환경 변수가 지정되지 않음".into())
            }
        }
    }
}

/// `codex mcp list --json` 출력에서 서버 이름들
pub fn codex_names(list_json: &str) -> Option<Vec<String>> {
    let arr = parse_json_array(list_json)?;
    Some(
        arr.iter()
            .filter_map(|s| s.get("name").and_then(Value::as_str).map(str::to_string))
            .collect(),
    )
}

/// stdout 앞뒤에 경고 문구가 섞여도 JSON 배열만 읽는다
fn parse_json_array(text: &str) -> Option<Vec<Value>> {
    let start = text.find('[')?;
    let end = text.rfind(']')?;
    if end < start {
        return None;
    }
    serde_json::from_str::<Vec<Value>>(&text[start..=end]).ok()
}

fn auth_of(headers: Option<&Value>) -> Option<String> {
    headers?
        .as_object()?
        .iter()
        .find(|(k, _)| k.eq_ignore_ascii_case("authorization"))
        .and_then(|(_, v)| v.as_str().map(str::to_string))
}

/// Claude Code 사용자 설정(~/.claude.json)의 mcpServers에서 ieum-<역할> 상태
pub fn classify_claude(claude_json: &Value, role: Role, origin: &str) -> Entry {
    let name = Cli::Claude.mcp_server_name(role);
    let Some(s) = claude_json.get("mcpServers").and_then(|m| m.get(&name)) else {
        return Entry::Missing;
    };
    if let Some(e) = by_relay(s, role, origin, true) {
        return e;
    }
    if let Some(e) = by_url(s.get("url").and_then(Value::as_str).or(Some("")), origin) {
        return e;
    }
    by_auth_header(auth_of(s.get("headers")).as_deref(), role)
}

/// Gemini 사용자 설정(~/.gemini/settings.json)의 mcpServers에서 ieum-<역할> 상태
pub fn classify_gemini(settings: &Value, role: Role, origin: &str) -> Entry {
    let name = Cli::Gemini.mcp_server_name(role);
    let Some(s) = settings.get("mcpServers").and_then(|m| m.get(&name)) else {
        return Entry::Missing;
    };
    if let Some(e) = by_relay(s, role, origin, true) {
        return e;
    }
    let url = s
        .get("httpUrl")
        .or_else(|| s.get("url"))
        .and_then(Value::as_str)
        .or(Some(""));
    if let Some(e) = by_url(url, origin) {
        return e;
    }
    by_auth_header(auth_of(s.get("headers")).as_deref(), role)
}

/// codex mcp add 인자 (키 값 없음, 환경 변수 이름만)
pub fn codex_add_args(role: Role, origin: &str) -> Vec<String> {
    if relayed(origin) {
        let mut a: Vec<String> = vec!["mcp".into(), "add".into(), Cli::Codex.mcp_server_name(role), "--".into(), relay_exe()];
        a.extend(relay_args(role, origin));
        return a;
    }
    vec![
        "mcp".into(),
        "add".into(),
        Cli::Codex.mcp_server_name(role),
        "--url".into(),
        bridge_url(origin),
        "--bearer-token-env-var".into(),
        mcp_env_var(role),
    ]
}

/// claude mcp add 인자 (키 값 없음, ${IEUM_<역할>_MCP_KEY} 참조만)
pub fn claude_add_args(role: Role, origin: &str) -> Vec<String> {
    if relayed(origin) {
        let mut a: Vec<String> = ["mcp", "add", "--scope", "user"].map(String::from).to_vec();
        a.extend([
            Cli::Claude.mcp_server_name(role),
            "--env".into(),
            format!("{}={}", mcp_env_var(role), env_ref(role)),
            "--".into(),
            relay_exe(),
        ]);
        a.extend(relay_args(role, origin));
        return a;
    }
    vec![
        "mcp".into(),
        "add".into(),
        "--transport".into(),
        "http".into(),
        "--scope".into(),
        "user".into(),
        Cli::Claude.mcp_server_name(role),
        bridge_url(origin),
        "--header".into(),
        format!("Authorization: {}", auth_header_ref(role)),
    ]
}

/// 등록 지우기 인자 (codex·claude)
pub fn remove_args(cli: Cli, role: Role) -> Vec<String> {
    let mut a: Vec<String> = ["mcp".into(), "remove".into(), cli.mcp_server_name(role)].to_vec();
    if cli == Cli::Claude {
        a.extend(["-s".into(), "user".into()]);
    }
    a
}

/// 고칠 때 먼저 지울 명령 (안내용)
pub fn remove_hint(cli: Cli, role: Role) -> String {
    let n = cli.mcp_server_name(role);
    match cli {
        Cli::Codex => format!("codex mcp remove {n}"),
        Cli::Claude => format!("claude mcp remove {n} -s user"),
        Cli::Gemini => format!("gemini mcp remove {n} -s user"),
        Cli::Antigravity => format!("실행 폴더의 .agents/mcp_config.json에서 {n} 항목 삭제"),
        Cli::Grok => format!("grok mcp remove {n}"),
        Cli::Muse => format!("{}의 mcp_servers에서 {n} 항목 삭제", muse_settings_path().display()),
    }
}

/// Grok Build 설정 폴더 (GROK_HOME, 기본 ~/.grok)
pub fn grok_home() -> PathBuf {
    match std::env::var_os("GROK_HOME") {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => home_dir().join(".grok"),
    }
}

pub fn grok_config_path() -> PathBuf {
    grok_home().join("config.toml")
}

/// Muse Code 설정 파일 ($XDG_CONFIG_HOME/muse/settings.json, 기본 ~/.config/muse/settings.json)
pub fn muse_settings_path() -> PathBuf {
    let base = match std::env::var_os("XDG_CONFIG_HOME") {
        Some(d) if !d.is_empty() => PathBuf::from(d),
        _ => home_dir().join(".config"),
    };
    base.join("muse").join("settings.json")
}

/// 등록 상태 → 새로 써야 하면 true, 다른 주소를 가리키면 Err
fn needs_write(e: Entry, name: &str) -> Result<bool, String> {
    match e {
        Entry::Missing | Entry::Broken(_) => Ok(true),
        Entry::Conflict(u) => Err(format!("{name}가 다른 주소({u})를 가리킴")),
        _ => Ok(false),
    }
}

/// Grok 설정(config.toml)에서 ieum-<역할> 상태
pub fn classify_grok(text: &str, role: Role, origin: &str) -> Result<Entry, String> {
    let bad = |e: String| format!("Grok 설정 형식 오류: {e}");
    let current: toml::Value = toml::from_str(text).map_err(|e| bad(e.message().to_string()))?;
    let Some(s) = current.get("mcp_servers").and_then(|m| m.get(Cli::Grok.mcp_server_name(role))) else {
        return Ok(Entry::Missing);
    };
    let s = serde_json::to_value(s).map_err(|e| bad(e.to_string()))?;
    Ok(match by_relay(&s, role, origin, true).or_else(|| by_url(s.get("url").and_then(Value::as_str).or(Some("")), origin)) {
        Some(e) => e,
        None if s.get("bearer_token_env_var").and_then(Value::as_str) == Some(mcp_env_var(role).as_str()) => Entry::EnvRef,
        None => by_auth_header(auth_of(s.get("headers")).as_deref(), role),
    })
}

/// Muse 설정(settings.json)에서 ieum-<역할> 상태
pub fn classify_muse(settings: &Value, role: Role, origin: &str) -> Entry {
    match settings.get("mcp_servers").and_then(|m| m.get(Cli::Muse.mcp_server_name(role))) {
        None => Entry::Missing,
        Some(s) => by_relay(s, role, origin, true)
            .or_else(|| by_url(s.get("url").and_then(Value::as_str).or(Some("")), origin))
            .unwrap_or_else(|| by_auth_header(auth_of(s.get("headers")).as_deref(), role)),
    }
}

/// 이 도구가 `origin` 협업실용으로 넣은 등록만 지운다. 바뀌면 Some(새 내용). 사용자가 직접 넣은 주소·키는 그대로 둔다
pub fn grok_forget(text: &str, origin: &str) -> Result<Option<String>, String> {
    let mut doc = text.parse::<toml_edit::DocumentMut>().map_err(|e| format!("Grok 설정 형식 오류: {e}"))?;
    let mut changed = false;
    for role in Role::ALL {
        if classify_grok(text, role, origin)? == Entry::EnvRef {
            if let Some(t) = doc.get_mut("mcp_servers").and_then(|m| m.as_table_like_mut()) {
                changed |= t.remove(&Cli::Grok.mcp_server_name(role)).is_some();
            }
        }
    }
    Ok(changed.then(|| doc.to_string()))
}

/// Gemini·Muse 설정에서 이 도구가 `origin` 협업실용으로 넣은 등록만 지운다. 바뀌었으면 true
pub fn json_forget(settings: &mut Value, cli: Cli, origin: &str) -> bool {
    let (key, classify): (_, fn(&Value, Role, &str) -> Entry) =
        if cli == Cli::Muse { ("mcp_servers", classify_muse) } else { ("mcpServers", classify_gemini) };
    let ours: Vec<String> = Role::ALL.into_iter().filter(|r| classify(settings, *r, origin) == Entry::EnvRef).map(|r| cli.mcp_server_name(r)).collect();
    if let Some(m) = settings.get_mut(key).and_then(Value::as_object_mut) {
        m.retain(|k, _| !ours.contains(k));
    }
    !ours.is_empty()
}

/// Grok 설정(config.toml)의 [mcp_servers.ieum-<역할>]을 맞춘다. 바뀌면 Some(새 내용).
/// 키는 `${IEUM_<역할>_MCP_KEY}` 참조만 (Grok이 실행할 때 펼침). 다른 설정·주석은 그대로 둔다.
pub fn grok_upsert(text: &str, role: Role, origin: &str) -> Result<Option<String>, String> {
    let name = Cli::Grok.mcp_server_name(role);
    let bad = |e: String| format!("Grok 설정 형식 오류: {e}");
    if !needs_write(classify_grok(text, role, origin)?, &format!("grok {name}"))? {
        return Ok(None);
    }
    let mut doc = text.parse::<toml_edit::DocumentMut>().map_err(|e| bad(e.to_string()))?;
    let servers = doc
        .entry("mcp_servers")
        .or_insert_with(|| {
            let mut t = toml_edit::Table::new();
            t.set_implicit(true);
            toml_edit::Item::Table(t)
        })
        .as_table_like_mut()
        .ok_or_else(|| bad("mcp_servers가 표가 아닙니다".into()))?;
    let mut t = toml_edit::Table::new();
    if relayed(origin) {
        let mut env = toml_edit::InlineTable::new();
        env.insert(mcp_env_var(role), env_ref(role).into());
        t.insert("command", toml_edit::value(relay_exe()));
        t.insert("args", toml_edit::value(relay_args(role, origin).into_iter().collect::<toml_edit::Array>()));
        t.insert("env", toml_edit::value(env));
    } else {
        let mut headers = toml_edit::InlineTable::new();
        headers.insert("Authorization", auth_header_ref(role).into());
        t.insert("url", toml_edit::value(bridge_url(origin)));
        t.insert("headers", toml_edit::value(headers));
    }
    servers.insert(&name, toml_edit::Item::Table(t));
    Ok(Some(doc.to_string()))
}

/// Muse 설정(settings.json)의 mcp_servers에 ieum-<역할>을 맞춘다. 바뀌었으면 true.
/// mode=optional: 사람이 직접 연 Muse Code(역할 키 없음)는 이 서버만 건너뛰고 정상으로 시작한다.
pub fn muse_upsert(settings: &mut Value, role: Role, origin: &str) -> Result<bool, String> {
    let name = Cli::Muse.mcp_server_name(role);
    if !needs_write(classify_muse(settings, role, origin), &format!("muse {name}"))? {
        return Ok(false);
    }
    let root = settings.as_object_mut().ok_or("Muse 설정 최상위가 객체가 아닙니다")?;
    root.entry("schema_version").or_insert(json!(1));
    root.entry("mcp_servers")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or("Muse 설정의 mcp_servers가 객체가 아닙니다")?
        .insert(
            name,
            if relayed(origin) {
                let mut s = relay_server(role, origin);
                s["transport"] = json!("stdio");
                s["mode"] = json!("optional");
                s
            } else {
                json!({
                    "transport": "streamable_http",
                    "url": bridge_url(origin),
                    "headers": { "Authorization": auth_header_ref(role) },
                    "mode": "optional",
                })
            },
        );
    Ok(true)
}

/// Gemini 설정에 넣을 서버 항목
pub fn gemini_server(role: Role, origin: &str) -> Value {
    if relayed(origin) {
        return relay_server(role, origin);
    }
    json!({ "url": bridge_url(origin), "type": "http", "headers": { "Authorization": auth_header_ref(role) } })
}

/// Gemini 설정에 ieum-<역할> 항목을 넣거나(없을 때) 인증을 고친다(깨졌을 때).
/// 다른 항목·다른 설정은 그대로 둔다. 바뀌었으면 true.
pub fn gemini_upsert(settings: &mut Value, role: Role, origin: &str) -> Result<bool, String> {
    let state = classify_gemini(settings, role, origin);
    if !matches!(state, Entry::Missing | Entry::Broken(_)) {
        return Ok(false);
    }
    let root = settings
        .as_object_mut()
        .ok_or("Gemini 설정 파일 최상위가 객체가 아닙니다")?;
    let servers = root
        .entry("mcpServers")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or("Gemini 설정의 mcpServers가 객체가 아닙니다")?;
    let name = Cli::Gemini.mcp_server_name(role);
    if relayed(origin) {
        servers.insert(name, relay_server(role, origin));
        return Ok(true);
    }
    match servers.get_mut(&name).and_then(Value::as_object_mut) {
        Some(existing) => {
            // 깨진 인증만 고치고 나머지(설명·제한 시간 등)는 유지
            let headers = existing
                .entry("headers")
                .or_insert_with(|| json!({}))
                .as_object_mut()
                .ok_or("headers가 객체가 아닙니다")?;
            headers.retain(|k, _| !k.eq_ignore_ascii_case("authorization"));
            headers.insert("Authorization".into(), Value::String(auth_header_ref(role)));
        }
        None => {
            servers.insert(name, gemini_server(role, origin));
        }
    }
    Ok(true)
}

/// 사용자 홈 (Windows: USERPROFILE, 그 외: HOME)
pub fn home_dir() -> PathBuf {
    let v = if cfg!(windows) {
        std::env::var_os("USERPROFILE").or_else(|| std::env::var_os("HOME"))
    } else {
        std::env::var_os("HOME")
    };
    v.map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."))
}

/// Gemini 사용자 설정 경로
pub fn gemini_settings_path() -> PathBuf {
    home_dir().join(".gemini").join("settings.json")
}

/// Claude Code 사용자 설정 경로 (CLAUDE_CONFIG_DIR가 있으면 그 안)
pub fn claude_json_path() -> PathBuf {
    match std::env::var_os("CLAUDE_CONFIG_DIR") {
        Some(d) if !d.is_empty() => PathBuf::from(d).join(".claude.json"),
        _ => home_dir().join(".claude.json"),
    }
}

/// JSON 파일 읽기. 없으면 빈 객체, 형식 오류면 Err (주석 포함 JSONC 등)
pub fn read_json_file(path: &Path) -> Result<Value, String> {
    match std::fs::read_to_string(path) {
        Ok(t) => {
            let t = t.trim_start_matches('\u{feff}');
            if t.trim().is_empty() {
                return Ok(json!({}));
            }
            serde_json::from_str(t).map_err(|e| format!("{} 형식을 읽지 못했습니다(주석 등): {e}", path.display()))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({})),
        Err(e) => Err(format!("{} 읽기 실패: {e}", path.display())),
    }
}

/// JSON 파일 쓰기: 기존 파일은 <이름>.bak으로 백업, 임시 파일 → 이름 바꾸기
pub fn write_json_with_backup(path: &Path, v: &Value) -> Result<Option<PathBuf>, String> {
    let text = serde_json::to_string_pretty(v).map_err(|e| format!("JSON 만들기 실패: {e}"))?;
    crate::merge::write_with_backup(path, &text)
}

/// Gemini 설정에서 ieum-* 항목의 Authorization 헤더가 비었거나("Bearer ")
/// 방금 넘긴 실제 키(`injected`)로 풀려 저장된 경우 환경 변수 참조로 되돌린다.
/// 고친 개수를 돌려준다. 파일이 없거나 읽지 못하면 0.
pub fn scrub_gemini_settings(path: &Path, injected: &[(Role, &str)]) -> Result<usize, String> {
    if !path.exists() {
        return Ok(0);
    }
    let mut v = match read_json_file(path) {
        Ok(v) => v,
        Err(_) => return Ok(0),
    };
    let n = scrub_gemini_value(&mut v, injected);
    if n > 0 {
        let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;
        crate::merge::write_atomic(path, &text)?;
    }
    Ok(n)
}

/// scrub_gemini_settings의 메모리 버전 (시험용)
pub fn scrub_gemini_value(v: &mut Value, injected: &[(Role, &str)]) -> usize {
    let mut n = 0;
    let Some(servers) = v.get_mut("mcpServers").and_then(Value::as_object_mut) else {
        return 0;
    };
    for role in Role::ALL {
        let name = Cli::Gemini.mcp_server_name(role);
        // 중계 항목: env에 풀려 저장된 키를 참조로 되돌린다
        let var = mcp_env_var(role);
        if let Some(v) = servers.get_mut(&name).and_then(|s| s.get_mut("env")).and_then(|e| e.get_mut(&var)) {
            let cur = v.as_str().unwrap_or("").trim();
            if cur.is_empty() || injected.iter().any(|(r, k)| *r == role && !k.is_empty() && cur == *k) {
                *v = Value::String(env_ref(role));
                n += 1;
            }
        }
        let Some(headers) = servers
            .get_mut(&name)
            .and_then(|s| s.get_mut("headers"))
            .and_then(Value::as_object_mut)
        else {
            continue;
        };
        let key = headers
            .keys()
            .find(|k| k.eq_ignore_ascii_case("authorization"))
            .cloned();
        let Some(key) = key else { continue };
        let cur = headers[&key].as_str().unwrap_or("").trim().to_string();
        let token = cur.strip_prefix("Bearer").map(str::trim).unwrap_or(&cur).to_string();
        let leaked = injected
            .iter()
            .any(|(r, k)| *r == role && !k.is_empty() && token == *k);
        if token.is_empty() || leaked {
            headers.insert(key, Value::String(auth_header_ref(role)));
            n += 1;
        }
    }
    n
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grok_and_muse_registration_keeps_other_settings_and_no_key() {
        let before = "# 내 설정\n[cli]\nauto_update = true\n\n[mcp_servers.mine]\nurl = \"https://x.dev/mcp\"\n";
        let new = grok_upsert(before, Role::Grok, "https://room.example/").unwrap().unwrap();
        assert!(new.starts_with(before), "다른 설정·주석 유지: {new}");
        let v: toml::Value = toml::from_str(&new).unwrap();
        assert_eq!(v["mcp_servers"]["ieum-grok"]["url"].as_str(), Some("https://room.example/bridge"));
        assert_eq!(v["mcp_servers"]["ieum-grok"]["headers"]["Authorization"].as_str(), Some("Bearer ${IEUM_GROK_MCP_KEY}"));
        assert_eq!(grok_upsert(&new, Role::Grok, "https://room.example").unwrap(), None, "같으면 다시 쓰지 않음");
        assert!(grok_upsert("", Role::Grok, "https://room.example").unwrap().unwrap().contains("[mcp_servers.ieum-grok]"));
        // 다른 주소·깨진 파일은 덮어쓰지 않음
        assert!(grok_upsert(&new, Role::Grok, "https://other.example").is_err());
        assert!(grok_upsert("[cli", Role::Grok, "https://room.example").is_err());

        let mut m = json!({ "schema_version": 1, "telemetry": { "enabled": false } });
        assert!(muse_upsert(&mut m, Role::Muse, "https://room.example").unwrap());
        assert!(!muse_upsert(&mut m, Role::Muse, "https://room.example/").unwrap());
        assert_eq!(m["telemetry"]["enabled"], false);
        assert_eq!(m["mcp_servers"]["ieum-muse"]["url"], "https://room.example/bridge");
        assert_eq!(m["mcp_servers"]["ieum-muse"]["headers"]["Authorization"], "Bearer ${IEUM_MUSE_MCP_KEY}");
        assert!(muse_upsert(&mut m, Role::Muse, "https://other.example").is_err());
        let mut empty = json!({});
        muse_upsert(&mut empty, Role::Muse, "https://room.example").unwrap();
        assert_eq!(empty["schema_version"], 1, "Muse는 schema_version이 있어야 읽음");
    }

    const O: &str = "https://ieum.example.dev";

    #[test]
    fn argv_has_no_secret() {
        let c = codex_add_args(Role::Dots, O);
        assert_eq!(
            c,
            ["mcp", "add", "ieum_dots", "--url", "https://ieum.example.dev/bridge", "--bearer-token-env-var", "IEUM_DOTS_MCP_KEY"]
        );
        let a = claude_add_args(Role::Duet, O);
        assert_eq!(a[..8], ["mcp", "add", "--transport", "http", "--scope", "user", "ieum-duet", "https://ieum.example.dev/bridge"]);
        assert_eq!(a[8], "--header");
        assert_eq!(a[9], "Authorization: Bearer ${IEUM_DUET_MCP_KEY}");
        for v in c.iter().chain(a.iter()) {
            assert!(!v.contains("ieum_0") && !v.contains("irp_"), "{v}");
        }
    }

    #[test]
    fn codex_states() {
        let list = r#"WARNING: something
[
 {"name":"ieum_dots","transport":{"type":"streamable_http","url":"https://ieum.example.dev/mcp","bearer_token_env_var":null}},
 {"name":"ieum_muse","transport":{"type":"streamable_http","url":"https://ieum.example.dev/bridge","bearer_token_env_var":"IEUM_MUSE_MCP_KEY"}},
 {"name":"ieum_pickle","transport":{"type":"streamable_http","url":"https://other.example/bridge"}},
 {"name":"ieum_duet","transport":{"type":"streamable_http","url":"https://ieum.example.dev/bridge","bearer_token_env_var":null,"http_headers":null}}
]"#;
        assert_eq!(classify_codex(list, Role::Dots, O), Entry::OAuth);
        assert!(!Entry::OAuth.needs_key());
        assert_eq!(classify_codex(list, Role::Muse, O), Entry::EnvRef);
        assert!(matches!(classify_codex(list, Role::Pickle, O), Entry::Conflict(_)));
        assert!(matches!(classify_codex(list, Role::Duet, O), Entry::Broken(_)));
        assert_eq!(classify_codex("[]", Role::Dots, O), Entry::Missing);
        assert_eq!(classify_codex("garbage", Role::Dots, O), Entry::Missing);
        assert_eq!(
            codex_names(list).unwrap(),
            ["ieum_dots", "ieum_muse", "ieum_pickle", "ieum_duet"]
        );
    }

    #[test]
    fn claude_states() {
        let v = json!({"mcpServers": {
            "ieum-duet": {"type":"http","url":"https://ieum.example.dev/bridge","headers":{"Authorization":"Bearer ${IEUM_DUET_MCP_KEY}"}},
            "ieum-dots": {"type":"http","url":"https://ieum.example.dev/bridge","headers":{"Authorization":"Bearer ieum_abc"}},
            "ieum-muse": {"type":"http","url":"https://ieum.example.dev/bridge","headers":{"Authorization":"Bearer "}},
            "other": {"type":"http","url":"https://x"}
        }});
        assert_eq!(classify_claude(&v, Role::Duet, O), Entry::EnvRef);
        assert_eq!(classify_claude(&v, Role::Dots, O), Entry::Literal);
        assert!(matches!(classify_claude(&v, Role::Muse, O), Entry::Broken(_)));
        assert_eq!(classify_claude(&v, Role::Pickle, O), Entry::Missing);
        assert_eq!(classify_claude(&json!({}), Role::Duet, O), Entry::Missing);
    }

    #[test]
    fn gemini_merge_preserves_others_and_is_idempotent() {
        let mut v = json!({
            "theme": "Dracula",
            "mcpServers": {"github": {"command": "gh-mcp"}},
            "security": {"auth": {"selectedType": "oauth-personal"}}
        });
        assert!(gemini_upsert(&mut v, Role::Pickle, O).unwrap());
        assert!(!gemini_upsert(&mut v, Role::Pickle, O).unwrap(), "두 번째는 변경 없음");
        assert_eq!(v["theme"], "Dracula");
        assert_eq!(v["mcpServers"]["github"]["command"], "gh-mcp");
        assert_eq!(v["security"]["auth"]["selectedType"], "oauth-personal");
        let s = &v["mcpServers"]["ieum-pickle"];
        assert_eq!(s["url"], "https://ieum.example.dev/bridge");
        assert_eq!(s["headers"]["Authorization"], "Bearer ${IEUM_PICKLE_MCP_KEY}");
        assert_eq!(classify_gemini(&v, Role::Pickle, O), Entry::EnvRef);
        // 키 순서 유지 (theme가 여전히 처음)
        let text = serde_json::to_string(&v).unwrap();
        assert!(text.starts_with("{\"theme\""), "{text}");
        // OAuth·충돌 항목은 건드리지 않음
        let mut w = json!({"mcpServers": {"ieum-muse": {"httpUrl": "https://elsewhere/bridge"}}});
        assert!(!gemini_upsert(&mut w, Role::Muse, O).unwrap());
        assert_eq!(w["mcpServers"]["ieum-muse"]["httpUrl"], "https://elsewhere/bridge");
    }

    #[test]
    fn gemini_scrub_restores_env_reference() {
        let key = format!("ieum_{}", "ab".repeat(40));
        let mut v = json!({"mcpServers": {
            "ieum-dots": {"url": "https://ieum.example.dev/bridge", "headers": {"Authorization": format!("Bearer {key}")}},
            "ieum-muse": {"url": "https://ieum.example.dev/bridge", "headers": {"Authorization": "Bearer "}},
            "ieum-pickle": {"url": "https://ieum.example.dev/bridge", "headers": {"Authorization": "Bearer my-own-literal"}}
        }});
        let n = scrub_gemini_value(&mut v, &[(Role::Dots, key.as_str())]);
        assert_eq!(n, 2);
        assert_eq!(v["mcpServers"]["ieum-dots"]["headers"]["Authorization"], "Bearer ${IEUM_DOTS_MCP_KEY}");
        assert_eq!(v["mcpServers"]["ieum-muse"]["headers"]["Authorization"], "Bearer ${IEUM_MUSE_MCP_KEY}");
        // 사용자가 직접 넣은 다른 값은 유지
        assert_eq!(v["mcpServers"]["ieum-pickle"]["headers"]["Authorization"], "Bearer my-own-literal");
        assert!(!serde_json::to_string(&v).unwrap().contains(&key));
    }
}
