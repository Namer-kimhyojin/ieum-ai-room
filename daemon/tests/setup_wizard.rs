//! 설정 마법사 통합 시험 (--yes, Windows 전용: 가짜 CLI는 .cmd 셈)
//! - 127.0.0.1 가짜 이음 서버: 코드 연결(start/poll) + 역할 /check
//! - 가짜 claude/codex/gemini.cmd: --version·--help 출력, mcp add/list 기록
//! - 메모리 키 저장소, 임시 설정·Claude·Gemini 설정 파일
//!
//! 실제 자격 증명 저장소·사용자 CLI 설정·자동 실행 등록은 건드리지 않는다.
#![cfg(windows)]

use ieum_connect::config::{parse_config, Role};
use ieum_connect::install::InstallHooks;
use ieum_connect::secrets::{KeyKind, MemoryStore, SecretStore};
use ieum_connect::clis::Cli;
use ieum_connect::setup::{run_setup, Io, SetupEnv, SetupEvent, SetupOptions};
use std::collections::BTreeMap;
use serde_json::{json, Value};
use std::cell::RefCell;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

fn token(role: &str) -> String {
    let c = match role {
        "pickle" => "a",
        "duet" => "b",
        "muse" => "c",
        "gemini" => "e",
        "grok" => "f",
        _ => "d",
    };
    format!("irp_{}", c.repeat(40))
}

fn mcp_key(role: &str) -> String {
    let c = match role {
        "pickle" => "1",
        "duet" => "2",
        "muse" => "3",
        "gemini" => "5",
        "grok" => "6",
        _ => "4",
    };
    format!("ieum_{}", c.repeat(80))
}

#[derive(Default)]
struct Seen {
    /// 예전 서버 흉내: {"role"} 하나만 받음
    legacy_only: bool,
    /// 승인 대신 만료로 답함
    expire: bool,
    starts: Vec<Value>,
    polls: usize,
    checks: Vec<String>,
}

/// worker/rest-poll.js pairRequest와 같은 검사. 통과하면 역할 목록, 아니면 400 안내
fn pair_request(body: &Value, legacy_only: bool) -> Result<Vec<String>, &'static str> {
    const ROLES: [&str; 6] = ["pickle", "duet", "muse", "dots", "gemini", "grok"];
    let obj = body.as_object().ok_or("요청 형식을 확인하세요.")?;
    if let Some(r) = obj.get("role") {
        let r = r.as_str().filter(|r| ROLES.contains(r) && obj.len() == 1).ok_or("역할을 확인하세요.")?;
        return Ok(vec![r.to_string()]);
    }
    if legacy_only {
        return Err("역할을 확인하세요.");
    }
    if !obj.keys().all(|k| ["roles", "mcp", "host"].contains(&k.as_str())) {
        return Err("요청 형식을 확인하세요.");
    }
    let list = obj.get("roles").and_then(Value::as_array).ok_or("역할을 확인하세요.")?;
    let list: Vec<String> = list.iter().filter_map(|r| r.as_str().map(str::to_string)).collect();
    if list.is_empty() || list.len() > 6 || !list.iter().all(|r| ROLES.contains(&r.as_str())) {
        return Err("역할을 확인하세요.");
    }
    if obj.get("mcp").map(|m| !m.is_boolean()).unwrap_or(false) {
        return Err("mcp 값은 true 또는 false입니다.");
    }
    if obj.get("host").map(|h| !(h.is_null() || h.as_str().map(|x| x.chars().count() <= 64).unwrap_or(false))).unwrap_or(false) {
        return Err("PC 이름은 64자 이내입니다.");
    }
    Ok(list)
}

/// 경로별로 답하는 가짜 이음 서버
struct Server {
    origin: String,
    seen: Arc<Mutex<Seen>>,
}

impl Server {
    fn start() -> Server {
        Self::start_with(false)
    }

    fn start_with(legacy_only: bool) -> Server {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(Mutex::new(Seen { legacy_only, ..Seen::default() }));
        let s2 = seen.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                handle(stream, &s2);
            }
        });
        Server { origin, seen }
    }
}

fn handle(stream: TcpStream, seen: &Mutex<Seen>) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut first = String::new();
    if reader.read_line(&mut first).unwrap_or(0) == 0 {
        return;
    }
    let mut len = 0usize;
    let mut auth = String::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        let lower = line.to_ascii_lowercase();
        if let Some(v) = lower.strip_prefix("content-length:") {
            len = v.trim().parse().unwrap_or(0);
        }
        if lower.starts_with("authorization:") {
            auth = line["authorization:".len()..].trim().to_string();
        }
    }
    let mut body = vec![0u8; len];
    let _ = reader.read_exact(&mut body);
    let body: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
    let mut parts = first.split_whitespace();
    let (method, path) = (parts.next().unwrap_or(""), parts.next().unwrap_or(""));
    let (status, answer) = {
        let mut s = seen.lock().unwrap();
        match (method, path) {
            ("POST", "/api/v1/pair/start") => {
                s.starts.push(body.clone());
                match pair_request(&body, s.legacy_only) {
                    Err(e) => (400, json!({"error": e})),
                    Ok(_) if s.legacy_only => (
                        200,
                        json!({"device": "ab".repeat(40), "code": "OLDS-2345", "role": body["role"], "expires_in": 600, "interval": 1}),
                    ),
                    Ok(roles) => (
                        200,
                        json!({"device": "ab".repeat(40), "code": "TEST-2345", "roles": roles, "mcp": body["mcp"] == json!(true),
                               "expires_in": 600, "interval": 1, "approve": "https://evil.example/phish"}),
                    ),
                }
            }
            ("POST", "/api/v1/pair/poll") => {
                s.polls += 1;
                if s.expire {
                    (200, json!({"status": "expired"}))
                } else if s.polls < 2 {
                    (200, json!({"status": "pending"}))
                } else {
                    let last = s.starts.last().unwrap().clone();
                    let roles: Vec<String> = pair_request(&last, s.legacy_only).unwrap();
                    let mcp = last["mcp"] == json!(true);
                    if s.legacy_only {
                        return reply(stream, 200, json!({"status": "approved", "role": roles[0], "token": token(&roles[0])}));
                    }
                    let keys: Vec<Value> = roles
                        .iter()
                        .map(|r| {
                            let mut k = json!({"role": r, "token": token(r)});
                            if mcp {
                                k["mcp_key"] = json!(mcp_key(r));
                            }
                            k
                        })
                        .collect();
                    (200, json!({"status": "approved", "keys": keys, "role": roles[0], "token": token(&roles[0])}))
                }
            }
            ("GET", p) if p.starts_with("/api/v1/") && p.ends_with("/check") => {
                let role = p.trim_start_matches("/api/v1/").trim_end_matches("/check").to_string();
                s.checks.push(role.clone());
                if auth == format!("Bearer {}", token(&role)) {
                    (200, json!({"role": role, "needs_attention": false, "poll_after_seconds": 300, "next": null}))
                } else {
                    (401, json!({"error": "key"}))
                }
            }
            _ => (404, json!({"error": "not found"})),
        }
    };
    reply(stream, status, answer);
}

fn reply(mut stream: TcpStream, status: u16, answer: Value) {
    let text = answer.to_string();
    let resp = format!(
        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
    let _ = stream.write_all(resp.as_bytes());
}

fn no_login(_: &Path, _: &[String]) -> Result<bool, String> {
    Err("시험: 로그인 창 없음".into())
}

/// 시험 PC에는 Gemini API 키가 있다고 본다 (Gemini CLI 로그인됨)
fn with_gemini_key(name: &str) -> bool {
    name == "GEMINI_API_KEY"
}

/// 시험용 설치 훅: 출력 수집, 프로세스 PATH 그대로, 로그인 창 없음
fn test_hooks(node_dirs: Vec<PathBuf>) -> InstallHooks<'static> {
    InstallHooks { live: false, progress: None, node_dirs, open_login: &no_login, has_env: &with_gemini_key }
}

fn temp_dir(tag: &str) -> PathBuf {
    static N: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let n = N.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let d = std::env::temp_dir().join(format!("ieum-connect-wiz-{tag}-{}-{n}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// 가짜 CLI: 인자를 <이름>.log에 기록, --version/--help 응답, mcp list는 <이름>-list.json 출력
fn fake_cli(bin: &Path, name: &str, version: &str, help: &str) {
    let script = format!(
        "@echo off\r\n\
echo %*>>\"%~dp0{name}.log\"\r\n\
if \"%~1\"==\"--version\" goto ver\r\n\
if \"%~1\"==\"--help\" goto help\r\n\
if \"%~2\"==\"--help\" goto help\r\n\
if \"%~1 %~2\"==\"mcp list\" goto list\r\n\
if \"%~1 %~2\"==\"mcp add\" goto ok\r\n\
if \"%~1 %~2\"==\"mcp remove\" goto ok\r\n\
exit /b 1\r\n\
:ver\r\necho {version}\r\nexit /b 0\r\n\
:help\r\necho {help}\r\nexit /b 0\r\n\
:list\r\ntype \"%~dp0{name}-list.json\"\r\nexit /b 0\r\n\
:ok\r\nexit /b 0\r\n"
    );
    std::fs::write(bin.join(format!("{name}.cmd")), script).unwrap();
}

struct Fixture {
    dir: PathBuf,
    bin: PathBuf,
    cfg: PathBuf,
    claude_json: PathBuf,
    gemini: PathBuf,
}

fn fixture(server: &Server) -> Fixture {
    let dir = temp_dir("yes");
    let bin = dir.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    fake_cli(&bin, "claude", "2.1.341 (Claude Code)", "  --allowedTools, --allowed-tools  --mcp-config  --strict-mcp-config");
    fake_cli(&bin, "codex", "codex-cli 0.172.0", "  --skip-git-repo-check  --ephemeral  -s, --sandbox");
    fake_cli(&bin, "gemini", "0.71.1", "  --skip-trust  --allowed-mcp-server-names  --policy  -p, --prompt");
    // codex에는 닷츠가 OAuth로 이미 연결돼 있음 (키 불필요, 그대로 유지해야 함)
    std::fs::write(
        bin.join("codex-list.json"),
        json!([{"name": "ieum_dots", "enabled": true,
                 "transport": {"type": "streamable_http", "url": format!("{}/mcp", server.origin), "bearer_token_env_var": null}}])
        .to_string(),
    )
    .unwrap();
    let cfg_dir = dir.join("cfg");
    std::fs::create_dir_all(&cfg_dir).unwrap();
    let cfg = cfg_dir.join("config.toml");
    // 기존 설정: 사용자 주석·값, 뮤즈는 codex 사용자 명령
    std::fs::write(
        &cfg,
        "# 내 메모\norigin = \"https://old.example.dev\"\n\n[roles.dots]\nenabled = false\ncommand = [\"codex\", \"exec\", \"{prompt}\"]\ntimeout_seconds = 1234\n\n[roles.muse]\nenabled = true\ncommand = [\"codex\", \"exec\", \"--skip-git-repo-check\", \"-c\", \"model=\\\"o3\\\"\", \"{prompt}\"]\n",
    )
    .unwrap();
    let claude_json = dir.join("claude").join(".claude.json");
    std::fs::create_dir_all(claude_json.parent().unwrap()).unwrap();
    std::fs::write(&claude_json, json!({"mcpServers": {"other": {"type": "http", "url": "https://x"}}}).to_string()).unwrap();
    let gemini = dir.join("gemini").join("settings.json");
    std::fs::create_dir_all(gemini.parent().unwrap()).unwrap();
    std::fs::write(&gemini, json!({"theme": "Dracula", "mcpServers": {"github": {"command": "gh"}}}).to_string()).unwrap();
    Fixture { dir, bin, cfg, claude_json, gemini }
}

fn run(f: &Fixture, server: &Server, store: &MemoryStore, opened: &RefCell<Vec<String>>, autostarts: &RefCell<usize>) -> (bool, String) {
    run_with(f, server, store, opened, autostarts, BTreeMap::new(), &|_| {})
}

fn run_with(
    f: &Fixture,
    server: &Server,
    store: &MemoryStore,
    opened: &RefCell<Vec<String>>,
    autostarts: &RefCell<usize>,
    cli: BTreeMap<Role, Cli>,
    events: &dyn Fn(SetupEvent),
) -> (bool, String) {
    let (r, text) = run_until(f, server, store, opened, autostarts, cli, events, &|| false);
    (r.expect("마법사 성공"), text)
}

/// `cancelled`: 창을 닫았는지
#[allow(clippy::too_many_arguments)]
fn run_until(
    f: &Fixture,
    server: &Server,
    store: &MemoryStore,
    opened: &RefCell<Vec<String>>,
    autostarts: &RefCell<usize>,
    cli: BTreeMap<Role, Cli>,
    events: &dyn Fn(SetupEvent),
    cancelled: &dyn Fn() -> bool,
) -> (Result<bool, String>, String) {
    let open = |u: &str| opened.borrow_mut().push(u.to_string());
    let auto = || {
        *autostarts.borrow_mut() += 1;
        Ok("자동 실행 등록(시험)".to_string())
    };
    let tray = || Ok("트레이 시작(시험)".to_string());
    let env = SetupEnv {
        secrets: store,
        path_dirs: vec![f.bin.clone()],
        pathext: ".COM;.EXE;.BAT;.CMD".into(),
        claude_json: f.claude_json.clone(),
        gemini_settings: f.gemini.clone(),
        grok_config: f.dir.join("grok.toml"),
        muse_settings: f.dir.join("muse.json"),
        host: "TEST-PC".into(),
        open_url: &open,
        autostart: &auto,
        start_tray: &tray,
        pair_wait: Some(Duration::from_secs(30)),
        install: test_hooks(Vec::new()),
        ask_site_key: &|| None,
        site_slots: &ieum_connect::gate::KeyringSlots,
        events,
        cancelled,
    };
    let opts = SetupOptions {
        config_path: f.cfg.clone(),
        origin: Some(server.origin.clone()),
        roles: Some(Role::ALL.to_vec()),
        yes: true,
        open_login: false,
        skip_autostart: false,
        cli,
    };
    let mut out = Vec::new();
    let mut input = std::io::Cursor::new(Vec::new());
    let mut io = Io { out: &mut out, input: &mut input };
    let r = run_setup(&opts, &env, &mut io).map(|report| report.ok());
    let text = String::from_utf8(out).unwrap();
    if std::env::var_os("IEUM_WIZ_SHOW").is_some() {
        eprintln!("{text}");
    }
    (r, text)
}

#[test]
fn wizard_yes_end_to_end_and_rerun() {
    // 개발 PC 사용자 환경 변수에 MCP 키가 있어도 시험 결과가 같도록
    for r in Role::ALL {
        std::env::remove_var(format!("IEUM_{}_MCP_KEY", r.as_str().to_ascii_uppercase()));
    }
    let server = Server::start();
    let f = fixture(&server);
    let store = MemoryStore::new();
    let opened = RefCell::new(Vec::new());
    let autostarts = RefCell::new(0);
    let original_cfg = std::fs::read_to_string(&f.cfg).unwrap();

    let (ok, out) = run(&f, &server, &store, &opened, &autostarts);
    assert!(ok, "모든 역할 연결 확인되어야 함:\n{out}");

    // ② 감지 표
    assert!(out.contains("2.1.341") && out.contains("0.172.0") && out.contains("0.71.1"), "{out}");
    // ⑤ MCP 키가 필요한 세 역할은 mcp=true 한 번, OAuth 닷츠는 조회 키만 mcp=false로 따로
    //    (닷츠 MCP 키를 바꾸지 않음). 본문은 새 형식만 ("role" 섞이면 새 서버가 400)
    {
        let s = server.seen.lock().unwrap();
        assert_eq!(s.starts.len(), 2, "{:?}", s.starts);
        assert_eq!(s.starts[0], json!({"roles": ["pickle", "duet", "muse", "gemini", "grok"], "mcp": true, "host": "TEST-PC"}));
        assert_eq!(s.starts[1], json!({"roles": ["dots"], "mcp": false, "host": "TEST-PC"}));
    }
    assert!(out.contains("TEST-2345") && out.contains("확인 코드를 두 번"), "{out}");
    // 서버가 준 다른 사이트 주소는 열지 않고 협업실 주소만
    let room = format!("{}/room#operations", server.origin);
    assert_eq!(opened.borrow().as_slice(), [room.clone(), room]);
    assert_eq!(*autostarts.borrow(), 1);

    // 키 저장 (REST + MCP)
    for r in Role::ALL {
        assert_eq!(store.get(r).unwrap(), Some(token(r.as_str())), "{r}");
        let want = (r != Role::Dots).then(|| mcp_key(r.as_str()));
        assert_eq!(store.get_kind(r, KeyKind::Mcp).unwrap(), want, "{r}");
    }
    // 화면 출력에 키 없음
    for r in Role::ALL {
        assert!(!out.contains(&token(r.as_str())) && !out.contains(&mcp_key(r.as_str())));
    }

    // ④ 설정: 백업, 주석·사용자 값 유지, 역할별 CLI
    assert_eq!(std::fs::read_to_string(f.cfg.with_file_name("config.toml.bak")).unwrap(), original_cfg);
    let text = std::fs::read_to_string(&f.cfg).unwrap();
    assert!(text.starts_with("# 내 메모"), "{text}");
    let c = parse_config(&text).unwrap();
    assert_eq!(c.origin, server.origin);
    assert_eq!(c.enabled_roles().len(), 6);
    assert_eq!(c.roles[&Role::Dots].timeout_seconds, 1234);
    assert_eq!(c.roles[&Role::Dots].command, ["codex", "exec", "{prompt}"], "기존 codex 명령 유지");
    // 듀엣(claude): 그 역할 MCP 서버만 로드 (user 범위 다른 ieum-* 무시)
    let claude_cfg = f.cfg.with_file_name("claude-mcp-duet.json");
    let duet_cmd = &c.roles[&Role::Duet].command;
    assert_eq!(&duet_cmd[..5], ["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-duet"]);
    assert_eq!(&duet_cmd[5..7], ["--strict-mcp-config", "--mcp-config"]);
    assert_eq!(Path::new(&duet_cmd[7]), claude_cfg);
    let claude_cfg_text = std::fs::read_to_string(&claude_cfg).unwrap();
    let cc: Value = serde_json::from_str(&claude_cfg_text).unwrap();
    assert_eq!(cc["mcpServers"].as_object().unwrap().len(), 1);
    assert_eq!(cc["mcpServers"]["ieum-duet"]["url"], format!("{}/bridge", server.origin));
    assert_eq!(cc["mcpServers"]["ieum-duet"]["headers"]["Authorization"], "Bearer ${IEUM_DUET_MCP_KEY}");
    let pickle = &c.roles[&Role::Pickle].command;
    assert_eq!(pickle[0], "gemini");
    assert!(pickle.windows(2).any(|w| w[0] == "--allowed-mcp-server-names" && w[1] == "ieum-pickle"), "{pickle:?}");
    let policy = f.cfg.with_file_name("gemini-policy-pickle.toml");
    assert!(policy.is_file());
    assert!(pickle.iter().any(|a| Path::new(a) == policy), "{pickle:?}");
    // 뮤즈: 사용자 codex 명령 유지 + 등록된 닷츠 서버 끄기 인자 추가
    let muse = &c.roles[&Role::Muse].command;
    assert!(muse.contains(&"model=\"o3\"".to_string()), "{muse:?}");
    assert!(muse.windows(2).any(|w| w[0] == "-c" && w[1] == "mcp_servers.ieum_dots.enabled=false"), "{muse:?}");
    assert_eq!(muse.last().unwrap(), "{prompt}");

    // ⑥ MCP 등록: 키는 argv·파일 어디에도 없음
    let codex_log = std::fs::read_to_string(f.bin.join("codex.log")).unwrap();
    assert!(
        codex_log.contains(&format!("mcp add ieum_muse --url {}/bridge --bearer-token-env-var IEUM_MUSE_MCP_KEY", server.origin)),
        "{codex_log}"
    );
    assert!(!codex_log.contains("add ieum_dots"), "OAuth 닷츠는 다시 등록하지 않음: {codex_log}");
    let claude_log = std::fs::read_to_string(f.bin.join("claude.log")).unwrap();
    assert!(claude_log.contains("mcp add --transport http --scope user ieum-duet"), "{claude_log}");
    assert!(claude_log.contains("Authorization: Bearer ${IEUM_DUET_MCP_KEY}"), "{claude_log}");
    let gem: Value = serde_json::from_str(&std::fs::read_to_string(&f.gemini).unwrap()).unwrap();
    assert_eq!(gem["theme"], "Dracula");
    assert_eq!(gem["mcpServers"]["github"]["command"], "gh");
    assert_eq!(gem["mcpServers"]["ieum-pickle"]["url"], format!("{}/bridge", server.origin));
    assert_eq!(gem["mcpServers"]["ieum-pickle"]["headers"]["Authorization"], "Bearer ${IEUM_PICKLE_MCP_KEY}");
    assert!(gem["mcpServers"].get("ieum-muse").is_none(), "뮤즈는 codex");
    assert!(f.gemini.with_file_name("settings.json.bak").is_file());
    for file in [&codex_log, &claude_log, &std::fs::read_to_string(&f.gemini).unwrap(), &text, &claude_cfg_text] {
        for r in Role::ALL {
            assert!(!file.contains(&mcp_key(r.as_str())) && !file.contains(&token(r.as_str())));
        }
    }
    // 원래 Claude 설정 파일은 마법사가 직접 고치지 않음
    assert!(std::fs::read_to_string(&f.claude_json).unwrap().contains("\"other\""));

    // ── 다시 실행: 이미 된 단계는 건너뜀 ──
    // (가짜 CLI는 실제로 등록하지 않으므로 등록된 것처럼 목록을 바꿔 둠)
    std::fs::write(
        f.bin.join("codex-list.json"),
        json!([
            {"name": "ieum_dots", "transport": {"type": "streamable_http", "url": format!("{}/mcp", server.origin)}},
            {"name": "ieum_muse", "transport": {"type": "streamable_http", "url": format!("{}/bridge", server.origin), "bearer_token_env_var": "IEUM_MUSE_MCP_KEY"}}
        ])
        .to_string(),
    )
    .unwrap();
    std::fs::write(
        &f.claude_json,
        json!({"mcpServers": {"other": {"type": "http", "url": "https://x"},
               "ieum-duet": {"type": "http", "url": format!("{}/bridge", server.origin), "headers": {"Authorization": "Bearer ${IEUM_DUET_MCP_KEY}"}},
               "ieum-grok": {"type": "http", "url": format!("{}/bridge", server.origin), "headers": {"Authorization": "Bearer ${IEUM_GROK_MCP_KEY}"}}}})
        .to_string(),
    )
    .unwrap();
    let codex_before = std::fs::read_to_string(f.bin.join("codex.log")).unwrap();
    let claude_before = std::fs::read_to_string(f.bin.join("claude.log")).unwrap();
    let (ok2, out2) = run(&f, &server, &store, &opened, &autostarts);
    assert!(ok2, "{out2}");
    assert!(out2.contains("이미 연결되어 있습니다"), "{out2}");
    assert_eq!(server.seen.lock().unwrap().starts.len(), 2, "다시 연결하지 않음");
    let codex_after = std::fs::read_to_string(f.bin.join("codex.log")).unwrap();
    assert!(!codex_after[codex_before.len()..].contains("mcp add"), "다시 등록하지 않음");
    let claude_after = std::fs::read_to_string(f.bin.join("claude.log")).unwrap();
    assert!(!claude_after[claude_before.len()..].contains("mcp add"));
    // 닷츠 codex 명령에 이제 등록된 뮤즈 서버 끄기 인자가 들어감
    let c2 = parse_config(&std::fs::read_to_string(&f.cfg).unwrap()).unwrap();
    assert!(c2.roles[&Role::Dots]
        .command
        .windows(2)
        .any(|w| w[0] == "-c" && w[1] == "mcp_servers.ieum_muse.enabled=false"));
    assert_eq!(c2.roles[&Role::Dots].timeout_seconds, 1234);
    assert_eq!(c2.roles[&Role::Duet].command, *duet_cmd, "격리 인자 한 번만");
    let _ = std::fs::remove_dir_all(&f.dir);
}

/// 다른 협업실로 옮길 때: 앞 협업실의 키로는 새 협업실에 들어갈 수 없으므로 조회 키와 MCP 키를 모두 새로 받고,
/// 이 도구가 앞 협업실용으로 넣어 둔 등록만 새 주소로 바꾼다
#[test]
fn moving_to_another_room_renews_keys_and_registrations() {
    let server = Server::start();
    let f = fixture(&server);
    let store = MemoryStore::new();
    for r in Role::ALL {
        store.set(r, &format!("irp_{}", "9".repeat(40))).unwrap();
        store.set_kind(r, KeyKind::Mcp, &format!("ieum_{}", "9".repeat(80))).unwrap();
    }
    let old = "https://old.example.dev/bridge";
    std::fs::write(
        f.bin.join("codex-list.json"),
        json!([{"name": "ieum_muse", "transport": {"type": "streamable_http", "url": old, "bearer_token_env_var": "IEUM_MUSE_MCP_KEY"}},
               // 듀엣을 Codex가 대신 실행하던 때의 등록
               {"name": "ieum_duet", "transport": {"type": "streamable_http", "url": old, "bearer_token_env_var": "IEUM_DUET_MCP_KEY"}},
               // 사용자가 직접 넣은 다른 주소는 건드리지 않는다
               {"name": "ieum_dots", "transport": {"type": "streamable_http", "url": "https://mine.example.dev/bridge", "bearer_token_env_var": "IEUM_DOTS_MCP_KEY"}}])
        .to_string(),
    )
    .unwrap();
    std::fs::write(
        &f.claude_json,
        json!({"mcpServers": {"ieum-duet": {"type": "http", "url": old, "headers": {"Authorization": "Bearer ${IEUM_DUET_MCP_KEY}"}}}}).to_string(),
    )
    .unwrap();
    std::fs::write(
        &f.gemini,
        json!({"mcpServers": {"ieum-pickle": {"url": old, "headers": {"Authorization": "Bearer ${IEUM_PICKLE_MCP_KEY}"}},
                              "ieum-muse": {"url": old, "headers": {"Authorization": "Bearer ${IEUM_MUSE_MCP_KEY}"}},
                              "ieum-dots": {"url": old, "headers": {"Authorization": "Bearer my-own-key"}}}}).to_string(),
    )
    .unwrap();
    // 그록·뮤즈는 일할 때 등록하므로 앞 협업실 것만 지워 두면 새 주소로 다시 들어간다
    let mine = "# 내 설정\n[mcp_servers.mine]\nurl = \"https://x.dev/mcp\"\n";
    std::fs::write(f.dir.join("grok.toml"), format!("{mine}\n[mcp_servers.ieum-grok]\nurl = \"{old}\"\nheaders = {{ Authorization = \"Bearer ${{IEUM_GROK_MCP_KEY}}\" }}\n")).unwrap();
    std::fs::write(
        f.dir.join("muse.json"),
        json!({"schema_version": 1, "mcp_servers": {"mine": {"url": "https://x.dev/mcp"}, "ieum-muse": {"url": old, "headers": {"Authorization": "Bearer ${IEUM_MUSE_MCP_KEY}"}}}}).to_string(),
    )
    .unwrap();
    let (_, out) = run(&f, &server, &store, &RefCell::new(Vec::new()), &RefCell::new(0));
    for r in [Role::Duet, Role::Muse, Role::Pickle] {
        assert_eq!(store.get(r).unwrap(), Some(token(r.as_str())), "{r}: {out}");
        assert_eq!(store.get_kind(r, KeyKind::Mcp).unwrap(), Some(mcp_key(r.as_str())), "{r}: {out}");
    }
    let codex = std::fs::read_to_string(f.bin.join("codex.log")).unwrap();
    let at = |s: &str| codex.find(s).unwrap_or_else(|| panic!("{s} 없음\n{codex}"));
    assert!(at("mcp remove ieum_muse") < at("mcp add ieum_muse"), "{codex}");
    assert!(!codex.contains("mcp remove ieum_dots") && !codex.contains("mcp add ieum_dots"), "{codex}");
    let claude = std::fs::read_to_string(f.bin.join("claude.log")).unwrap();
    assert!(claude.find("mcp remove ieum-duet -s user").unwrap() < claude.find("mcp add --transport http --scope user ieum-duet").unwrap(), "{claude}");
    let gem = std::fs::read_to_string(&f.gemini).unwrap();
    let bak = std::fs::read_to_string(f.gemini.with_file_name("settings.json.bak")).unwrap();
    assert!(bak.contains("ieum-pickle") && bak.contains("ieum-muse"), "백업은 옮기기 전 내용: {bak}");
    let gem: Value = serde_json::from_str(&gem).unwrap();
    assert_eq!(gem["mcpServers"]["ieum-pickle"]["url"], format!("{}/bridge", server.origin));
    assert_eq!(gem["mcpServers"].get("ieum-muse"), None, "대신 실행하던 때의 등록도 지움");
    assert_eq!(gem["mcpServers"]["ieum-dots"]["url"], old, "직접 넣은 키는 그대로");
    assert!(codex.contains("mcp remove ieum_duet") && !codex.contains("mcp add ieum_duet"), "{codex}");
    assert_eq!(std::fs::read_to_string(f.dir.join("grok.toml")).unwrap().trim_end(), mine.trim_end());
    let muse: Value = serde_json::from_str(&std::fs::read_to_string(f.dir.join("muse.json")).unwrap()).unwrap();
    assert_eq!(muse, json!({"schema_version": 1, "mcp_servers": {"mine": {"url": "https://x.dev/mcp"}}}));
    let _ = std::fs::remove_dir_all(&f.dir);
}

/// 확인 코드를 두 번 받을 때, 두 번째 코드를 기다리는 몇 분 동안에도 이미 승인된 비서가 일할 수 있어야 한다.
/// 앞 협업실 등록은 지웠는데 새 등록이 없으면 그 사이에 맡은 일이 모두 실패한다
#[test]
fn approved_roles_can_work_while_the_second_code_waits() {
    for from in ["https://old.example.dev", "같은 협업실"] {
        let server = Server::start();
        let f = fixture(&server);
        let (moving, room) = (from.starts_with("https"), if from.starts_with("https") { from.to_string() } else { server.origin.clone() });
        let cfg = std::fs::read_to_string(&f.cfg).unwrap().replace("https://old.example.dev", &room);
        std::fs::write(&f.cfg, cfg).unwrap();
        if moving {
            let list = std::fs::read_to_string(f.bin.join("codex-list.json")).unwrap();
            let mut list: Value = serde_json::from_str(&list).unwrap();
            list.as_array_mut().unwrap().push(json!({"name": "ieum_muse", "transport": {"type": "streamable_http", "url": format!("{room}/bridge"), "bearer_token_env_var": "IEUM_MUSE_MCP_KEY"}}));
            std::fs::write(f.bin.join("codex-list.json"), list.to_string()).unwrap();
        }
        let store = MemoryStore::new();
        let read = |p: &Path| std::fs::read_to_string(p).unwrap_or_default();
        // 확인 코드가 뜰 때마다 그 순간의 등록 상태를 적어 둔다
        let seen = RefCell::new(Vec::new());
        let events = |e: SetupEvent| {
            if matches!(e, SetupEvent::PairCode { .. }) {
                seen.borrow_mut().push((read(&f.bin.join("codex.log")), read(&f.bin.join("claude.log")), read(&f.gemini), read(&f.cfg)));
            }
        };
        let (_, out) = run_with(&f, &server, &store, &RefCell::new(Vec::new()), &RefCell::new(0), BTreeMap::new(), &events);
        let seen = seen.into_inner();
        assert_eq!(seen.len(), 2, "{from}: {out}");
        assert!(!seen[0].0.contains("mcp add") && !seen[0].0.contains("mcp remove"), "{from}: 승인 전에는 건드리지 않음: {}", seen[0].0);
        let (codex, claude, gemini, cfg) = &seen[1];
        assert!(codex.contains("mcp add ieum_muse"), "{from}: {codex}");
        assert!(!moving || codex.find("mcp remove ieum_muse").unwrap() < codex.find("mcp add ieum_muse").unwrap(), "{codex}");
        assert!(claude.contains("mcp add --transport http --scope user ieum-duet"), "{from}: {claude}");
        assert!(gemini.contains("ieum-pickle") && gemini.contains(&server.origin), "{from}: {gemini}");
        assert!(cfg.contains(&server.origin) && cfg.contains("--strict-mcp-config"), "{from}: {cfg}");
        // 다 끝난 뒤에 같은 등록을 되풀이하지 않는다
        assert_eq!(read(&f.bin.join("codex.log")).matches("mcp add ieum_muse").count(), 1);
        assert_eq!(read(&f.bin.join("claude.log")).matches("ieum-duet").count(), claude.matches("ieum-duet").count());

        // 열쇠만 새로 받는 경우('끊기' 뒤 다시 연결): 설정 내용이 그대로여도 켜져 있는 트레이가 알아차려야 한다.
        // 트레이는 설정 파일의 수정 시각이 바뀔 때만 멈춘 비서를 다시 시작한다
        let past = std::time::SystemTime::now() - Duration::from_secs(3600);
        std::fs::File::options().write(true).open(&f.cfg).unwrap().set_modified(past).unwrap();
        let (before, stamps) = (read(&f.cfg), RefCell::new(Vec::new()));
        let events = |e: SetupEvent| {
            if matches!(e, SetupEvent::PairCode { .. }) {
                stamps.borrow_mut().push(std::fs::metadata(&f.cfg).unwrap().modified().unwrap() > past + Duration::from_secs(60));
            }
        };
        run_with(&f, &server, &MemoryStore::new(), &RefCell::new(Vec::new()), &RefCell::new(0), BTreeMap::new(), &events);
        assert_eq!(read(&f.cfg), before, "{from}: 설정 내용은 그대로");
        assert_eq!(stamps.into_inner(), [false, true], "{from}");
        let _ = std::fs::remove_dir_all(&f.dir);
    }
}

/// 첫 승인 뒤 등록하는 동안 창을 닫으면, 받을 곳이 없는 두 번째 승인 화면을 띄우지 않는다
#[test]
fn closing_while_registering_asks_for_no_more_codes() {
    let server = Server::start();
    let f = fixture(&server);
    let cfg = std::fs::read_to_string(&f.cfg).unwrap().replace("https://old.example.dev", &server.origin);
    std::fs::write(&f.cfg, cfg).unwrap();
    let (store, opened, codes) = (MemoryStore::new(), RefCell::new(Vec::new()), RefCell::new(0));
    let events = |e: SetupEvent| *codes.borrow_mut() += matches!(e, SetupEvent::PairCode { .. }) as usize;
    let closed = || std::fs::read_to_string(f.bin.join("claude.log")).unwrap_or_default().contains("mcp add");
    let (r, out) = run_until(&f, &server, &store, &opened, &RefCell::new(0), BTreeMap::new(), &events, &closed);
    assert_eq!(r, Err(ieum_connect::pair::PAIR_CANCELLED.to_string()), "{out}");
    assert_eq!((codes.into_inner(), opened.borrow().len()), (1, 1), "{out}");
    assert_eq!(store.get(Role::Duet).unwrap(), Some(token("duet")), "승인받은 비서의 열쇠는 남는다");
    let _ = std::fs::remove_dir_all(&f.dir);
}

/// 옮기다가 승인을 받지 못하면(창을 닫거나 코드가 만료되면) 앞 협업실이 그대로 동작하고, 다음에 다시 옮길 수 있다.
/// 승인을 받은 바로 뒤에 멈추면 앞 협업실 열쇠가 이미 없으므로, 등록까지 새 협업실로 마저 옮기고 멈춘다
#[test]
fn an_unfinished_move_keeps_the_old_room() {
    for when in ["창 닫음", "만료", "승인 뒤 닫음", "새 주소 응답 없음"] {
        let (expired, approved) = (when == "만료", when == "승인 뒤 닫음");
        let server = Server::start();
        let f = fixture(&server);
        let before = std::fs::read_to_string(&f.cfg).unwrap();
        let old = json!({"mcpServers": {"ieum-duet": {"type": "http", "url": "https://old.example.dev/bridge", "headers": {"Authorization": "Bearer ${IEUM_DUET_MCP_KEY}"}}}}).to_string();
        std::fs::write(&f.claude_json, &old).unwrap();
        std::fs::write(&f.gemini, json!({"mcpServers": {"ieum-pickle": {"url": "https://old.example.dev/bridge", "headers": {"Authorization": "Bearer ${IEUM_PICKLE_MCP_KEY}"}}}}).to_string()).unwrap();
        let store = MemoryStore::new();
        for r in [Role::Duet, Role::Dots] {
            store.set(r, "irp_old").unwrap();
            store.set_kind(r, KeyKind::Mcp, "ieum_old").unwrap();
        }
        // 아무도 듣지 않는 주소: 열쇠가 맞는지 알 수 없으므로 옮기지 않는다
        let silent = when == "새 주소 응답 없음";
        let origin = if silent { format!("http://{}", TcpListener::bind("127.0.0.1:0").unwrap().local_addr().unwrap()) } else { server.origin.clone() };
        // 이 도구가 앞 협업실용으로 만들어 둔 Claude 전용 설정
        let own_file = f.cfg.with_file_name("claude-mcp-duet.json");
        std::fs::write(&own_file, &old).unwrap();
        let between = RefCell::new(String::new());
        let asked = std::cell::Cell::new(false);
        let (noop, ok) = (|_: &str| asked.set(true), || Ok(String::new()));
        let events = RefCell::new(Vec::new());
        let env = SetupEnv {
            secrets: &store,
            path_dirs: vec![f.bin.clone()],
            pathext: ".COM;.EXE;.BAT;.CMD".into(),
            claude_json: f.claude_json.clone(),
            gemini_settings: f.gemini.clone(),
            grok_config: f.dir.join("grok.toml"),
            muse_settings: f.dir.join("muse.json"),
            host: "TEST-PC".into(),
            open_url: &noop,
            autostart: &ok,
            start_tray: &ok,
            pair_wait: Some(Duration::from_millis(if expired { 0 } else { 30_000 })),
            install: test_hooks(Vec::new()),
            ask_site_key: &|| None,
            site_slots: &ieum_connect::gate::KeyringSlots,
            events: &|e| events.borrow_mut().push(e),
            // 확인 코드가 나온 뒤 창을 닫음
            cancelled: &|| if approved {
                let moved = store.get(Role::Duet).unwrap() == Some(token("duet"));
                if moved && between.borrow().is_empty() {
                    *between.borrow_mut() = std::fs::read_to_string(&own_file).unwrap();
                }
                moved
            } else { !expired && asked.get() },
        };
        let opts = SetupOptions {
            config_path: f.cfg.clone(),
            origin: Some(origin),
            // 닷츠는 조회 키만 필요하므로 코드를 두 번 받는다
            roles: Some(if approved { vec![Role::Duet, Role::Dots] } else { vec![Role::Duet] }),
            yes: true,
            open_login: false,
            skip_autostart: true,
            cli: BTreeMap::new(),
        };
        let mut out = Vec::new();
        let mut input = std::io::Cursor::new(Vec::new());
        let e = run_setup(&opts, &env, &mut Io { out: &mut out, input: &mut input }).expect_err(when);
        let text = String::from_utf8(out).unwrap();
        let why = if expired { ieum_connect::pair::PAIR_TIMEOUT } else { ieum_connect::pair::PAIR_CANCELLED };
        assert!(silent || e == why, "{e}\n{text}");
        assert_eq!(events.borrow().contains(&SetupEvent::PairExpired), expired);
        if approved {
            let (cfg, gem) = (std::fs::read_to_string(&f.cfg).unwrap(), std::fs::read_to_string(&f.gemini).unwrap());
            assert!(cfg.contains(&server.origin) && cfg.contains("# 내 메모"), "{cfg}");
            assert!(!gem.contains("ieum-pickle"), "{gem}");
            let claude = std::fs::read_to_string(f.bin.join("claude.log")).unwrap();
            assert!(claude.find("mcp remove ieum-duet -s user").unwrap() < claude.find("mcp add --transport http --scope user ieum-duet").expect("새 등록"), "{claude}");
            // 두 번째 코드를 기다리는 동안 켜져 있는 트레이가 Claude를 실행해도 앞 협업실로 가지 않는다
            assert!(between.borrow().contains(&server.origin), "{}", between.borrow());
            assert!(std::fs::read_to_string(&own_file).unwrap().contains(&server.origin));
            assert_eq!(store.get_kind(Role::Duet, KeyKind::Mcp).unwrap(), Some(mcp_key("duet")));
            assert_eq!(store.get_kind(Role::Dots, KeyKind::Mcp).unwrap(), None, "앞 협업실의 MCP 키를 남기지 않는다");
            let _ = std::fs::remove_dir_all(&f.dir);
            continue;
        }
        assert_eq!(std::fs::read_to_string(&f.cfg).unwrap(), before, "{text}");
        assert_eq!(std::fs::read_to_string(&f.claude_json).unwrap(), old);
        assert_eq!(std::fs::read_to_string(&own_file).unwrap(), old);
        assert_eq!(store.get_kind(Role::Duet, KeyKind::Mcp).unwrap().as_deref(), Some("ieum_old"));
        assert!(!std::fs::read_to_string(f.bin.join("claude.log")).unwrap_or_default().contains("mcp "));
        let _ = std::fs::remove_dir_all(&f.dir);
    }
}

#[test]
fn wizard_fails_clearly_without_any_cli() {
    let server = Server::start();
    let dir = temp_dir("nocli");
    let store = MemoryStore::new();
    let noop = |_: &str| {};
    let ok = || Ok(String::new());
    let env = SetupEnv {
        secrets: &store,
        path_dirs: vec![dir.join("empty")],
        pathext: ".COM;.EXE;.BAT;.CMD".into(),
        claude_json: dir.join(".claude.json"),
        gemini_settings: dir.join("settings.json"),
        grok_config: dir.join("grok.toml"),
        muse_settings: dir.join("muse.json"),
        host: "T".into(),
        open_url: &noop,
        autostart: &ok,
        start_tray: &ok,
        pair_wait: Some(Duration::from_secs(5)),
        install: test_hooks(Vec::new()),
        ask_site_key: &|| None,
        site_slots: &ieum_connect::gate::KeyringSlots,
        events: &|_| {},
        cancelled: &|| false,
    };
    let opts = SetupOptions {
        config_path: dir.join("config.toml"),
        origin: Some(server.origin.clone()),
        roles: Some(vec![Role::Dots]),
        yes: true,
        open_login: false,
        skip_autostart: true,
        cli: BTreeMap::new(),
    };
    let mut out = Vec::new();
    let mut input = std::io::Cursor::new(Vec::new());
    let mut io = Io { out: &mut out, input: &mut input };
    let e = run_setup(&opts, &env, &mut io).unwrap_err();
    assert!(e.contains("설치된 AI CLI가 없습니다"), "{e}");
    let text = String::from_utf8(out).unwrap();
    assert!(text.contains("npm install -g @openai/codex"), "설치 안내: {text}");
    // --yes라 설치에 동의했지만 npm·winget이 없으면 Node.js 안내만 (실제 설치 시도 없음)
    assert!(text.contains("Codex CLI가 없습니다. 지금 설치할까요? (npm install -g @openai/codex) [Y/n]: Y"), "{text}");
    assert!(text.contains("https://nodejs.org"), "{text}");
    assert!(text.starts_with("=") && text.contains("PC 연결 도구는 선택 사항입니다 · PC 없이도 협업실의 앱 연결로 사용할 수 있습니다"), "{text}");
    assert!(!dir.join("config.toml").exists(), "설정을 만들지 않음");
    assert!(server.seen.lock().unwrap().starts.is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn wizard_rejects_http_origin() {
    let dir = temp_dir("origin");
    let store = MemoryStore::new();
    let noop = |_: &str| {};
    let ok = || Ok(String::new());
    let env = SetupEnv {
        secrets: &store,
        path_dirs: vec![],
        pathext: ".CMD".into(),
        claude_json: dir.join("c.json"),
        gemini_settings: dir.join("g.json"),
        grok_config: dir.join("grok.toml"),
        muse_settings: dir.join("muse.json"),
        host: "T".into(),
        open_url: &noop,
        autostart: &ok,
        start_tray: &ok,
        pair_wait: None,
        install: test_hooks(Vec::new()),
        ask_site_key: &|| None,
        site_slots: &ieum_connect::gate::KeyringSlots,
        events: &|_| {},
        cancelled: &|| false,
    };
    let opts = SetupOptions {
        config_path: dir.join("config.toml"),
        origin: Some("http://ieum.example.dev".into()),
        roles: None,
        yes: true,
        open_login: false,
        skip_autostart: true,
        cli: BTreeMap::new(),
    };
    let mut out = Vec::new();
    let mut input = std::io::Cursor::new(Vec::new());
    let mut io = Io { out: &mut out, input: &mut input };
    assert!(run_setup(&opts, &env, &mut io).unwrap_err().contains("https"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// 역할 하나·MCP 없음 (`ieum-connect pair dots`): 새 서버엔 새 형식만, 예전 서버가 400이면 {"role"}로 한 번 더
#[test]
fn single_role_pair_new_and_legacy_server() {
    use ieum_connect::pair::{pair_and_store, StartRequest};
    let req = StartRequest { roles: vec![Role::Dots], mcp: false, host: "TEST-PC".into() };

    let server = Server::start();
    let store = MemoryStore::new();
    let out = pair_and_store(&server.origin, &req, &store, &mut |_| {}, Some(Duration::from_secs(20))).unwrap();
    assert_eq!(out.stored, vec![(Role::Dots, false)]);
    assert_eq!(server.seen.lock().unwrap().starts, vec![json!({"roles": ["dots"], "mcp": false, "host": "TEST-PC"})]);
    assert_eq!(store.get(Role::Dots).unwrap(), Some(token("dots")));

    let old = Server::start_with(true);
    let store = MemoryStore::new();
    let out = pair_and_store(&old.origin, &req, &store, &mut |_| {}, Some(Duration::from_secs(20))).unwrap();
    assert_eq!(out.stored, vec![(Role::Dots, false)]);
    assert_eq!(
        old.seen.lock().unwrap().starts,
        vec![json!({"roles": ["dots"], "mcp": false, "host": "TEST-PC"}), json!({"role": "dots"})]
    );
    assert_eq!(store.get(Role::Dots).unwrap(), Some(token("dots")));

    // 예전 서버에 여러 역할: 다시 보내지 않고 400 안내
    let multi = StartRequest { roles: vec![Role::Dots, Role::Duet], mcp: false, host: String::new() };
    let e = pair_and_store(&old.origin, &multi, &MemoryStore::new(), &mut |_| {}, Some(Duration::from_secs(5))).unwrap_err();
    assert!(e.contains("400"), "{e}");
    assert_eq!(old.seen.lock().unwrap().starts.len(), 3);
}

/// 가짜 npm: install -g <패키지> → stash의 셈을 global로 복사, prefix -g → global
fn fake_npm(bin: &Path, global: &Path, stash: &Path) {
    let mut s = format!(
        "@echo off\r\necho %*>>\"%~dp0npm.log\"\r\nif \"%~1\"==\"--version\" (echo 10.9.0& exit /b 0)\r\nif \"%~1 %~2\"==\"prefix -g\" (echo {g}& exit /b 0)\r\nif not \"%~1 %~2\"==\"install -g\" exit /b 1\r\n",
        g = global.display()
    );
    for (pkg, name) in [("@openai/codex", "codex"), ("@google/gemini-cli", "gemini"), ("@anthropic-ai/claude-code", "claude")] {
        s.push_str(&format!(
            "if \"%~3\"==\"{pkg}\" (copy /y \"{st}\\{name}.cmd\" \"{g}\\{name}.cmd\" >nul& exit /b 0)\r\n",
            st = stash.display(),
            g = global.display()
        ));
    }
    s.push_str("exit /b 1\r\n");
    std::fs::write(bin.join("npm.cmd"), s).unwrap();
    std::fs::write(bin.join("node.cmd"), "@echo off\r\necho v22.1.0\r\n").unwrap();
}

/// 역할 하나로 마법사 실행 (설치 시험용)
fn run_one(dir: &Path, path_dirs: Vec<PathBuf>, server: &Server, store: &MemoryStore, yes: bool, input: &str) -> (Result<bool, String>, String) {
    let noop = |_: &str| {};
    let ok = || Ok(String::new());
    let env = SetupEnv {
        secrets: store,
        path_dirs,
        pathext: ".COM;.EXE;.BAT;.CMD".into(),
        claude_json: dir.join(".claude.json"),
        gemini_settings: dir.join("gemini").join("settings.json"),
        grok_config: dir.join("grok.toml"),
        muse_settings: dir.join("muse.json"),
        host: "TEST-PC".into(),
        open_url: &noop,
        autostart: &ok,
        start_tray: &ok,
        pair_wait: Some(Duration::from_secs(30)),
        install: test_hooks(Vec::new()),
        ask_site_key: &|| None,
        site_slots: &ieum_connect::gate::KeyringSlots,
        events: &|_| {},
        cancelled: &|| false,
    };
    let opts = SetupOptions {
        config_path: dir.join("cfg").join("config.toml"),
        origin: Some(server.origin.clone()),
        roles: Some(vec![Role::Dots]),
        yes,
        open_login: false,
        skip_autostart: true,
        cli: BTreeMap::new(),
    };
    let mut out = Vec::new();
    let mut cursor = std::io::Cursor::new(input.as_bytes().to_vec());
    let mut io = Io { out: &mut out, input: &mut cursor };
    let r = run_setup(&opts, &env, &mut io).map(|rep| rep.ok());
    let text = String::from_utf8(out).unwrap();
    if std::env::var_os("IEUM_WIZ_SHOW").is_some() {
        eprintln!("{text}");
    }
    (r, text)
}

/// 닷츠 기본 CLI(codex)가 없을 때 설치를 묻고, 거절하면 설치된 claude로 대신한다 (npm 실행 안 함)
#[test]
fn wizard_decline_install_falls_back_to_installed_cli() {
    for r in Role::ALL {
        std::env::remove_var(format!("IEUM_{}_MCP_KEY", r.as_str().to_ascii_uppercase()));
    }
    let server = Server::start();
    let dir = temp_dir("decline");
    let (bin, global, stash) = (dir.join("bin"), dir.join("global"), dir.join("stash"));
    for p in [&bin, &global, &stash] {
        std::fs::create_dir_all(p).unwrap();
    }
    fake_cli(&bin, "claude", "2.1.341 (Claude Code)", "  --allowedTools  --mcp-config  --strict-mcp-config");
    fake_npm(&bin, &global, &stash);
    let store = MemoryStore::new();
    // 설치 질문 n, CLI 선택 Enter(=claude)
    let (r, text) = run_one(&dir, vec![bin.clone()], &server, &store, false, "n\n\n");
    assert_eq!(r, Ok(true), "{text}");
    assert!(text.contains("Codex CLI가 없습니다. 지금 설치할까요? (npm install -g @openai/codex) [Y/n]: "), "{text}");
    assert!(text.contains("닷츠(dots): codex가 없어 설치된 claude로 대신합니다"), "{text}");
    let npm_log = std::fs::read_to_string(bin.join("npm.log")).unwrap_or_default();
    assert!(!npm_log.contains("install"), "거절하면 설치 안 함: {npm_log}");
    let c = parse_config(&std::fs::read_to_string(dir.join("cfg").join("config.toml")).unwrap()).unwrap();
    assert_eq!(c.roles[&Role::Dots].command[0], "claude");
    let _ = std::fs::remove_dir_all(&dir);
}

/// --yes: 닷츠 기본 CLI(codex)가 없으면 가짜 npm으로 설치하고 그 CLI로 설정·MCP 등록까지 이어간다
#[test]
fn wizard_yes_installs_missing_default_cli() {
    for r in Role::ALL {
        std::env::remove_var(format!("IEUM_{}_MCP_KEY", r.as_str().to_ascii_uppercase()));
    }
    let server = Server::start();
    let dir = temp_dir("autoinstall");
    let (bin, global, stash) = (dir.join("bin"), dir.join("global"), dir.join("stash"));
    for p in [&bin, &global, &stash] {
        std::fs::create_dir_all(p).unwrap();
    }
    fake_cli(&stash, "codex", "codex-cli 0.179.0", "  --skip-git-repo-check  --ephemeral  -s, --sandbox");
    std::fs::write(global.join("codex-list.json"), "[]").unwrap();
    fake_npm(&bin, &global, &stash);
    let store = MemoryStore::new();
    let (r, text) = run_one(&dir, vec![bin.clone()], &server, &store, true, "");
    assert_eq!(r, Ok(true), "{text}");
    let npm_log = std::fs::read_to_string(bin.join("npm.log")).unwrap();
    assert!(npm_log.contains("install -g @openai/codex"), "{npm_log}");
    assert!(text.contains("설치됨:") && text.contains("codex.cmd"), "{text}");
    let c = parse_config(&std::fs::read_to_string(dir.join("cfg").join("config.toml")).unwrap()).unwrap();
    assert_eq!(c.roles[&Role::Dots].command[0], "codex");
    let codex_log = std::fs::read_to_string(global.join("codex.log")).unwrap();
    assert!(codex_log.contains("mcp add ieum_dots"), "{codex_log}");
    // 로그인 확인은 했지만 --yes라 로그인 창은 열지 않음
    assert!(codex_log.contains("login status") && !codex_log.lines().any(|l| l.trim() == "login"), "{codex_log}");
    let _ = std::fs::remove_dir_all(&dir);
}

fn fresh_env_vars() {
    for r in Role::ALL {
        std::env::remove_var(format!("IEUM_{}_MCP_KEY", r.as_str().to_ascii_uppercase()));
    }
}

#[test]
fn wizard_emits_events_in_order() {
    fresh_env_vars();
    let server = Server::start();
    let f = fixture(&server);
    let store = MemoryStore::new();
    let (opened, autostarts) = (RefCell::new(Vec::new()), RefCell::new(0));
    let ev = RefCell::new(Vec::new());
    let push = |e: SetupEvent| ev.borrow_mut().push(e);
    let (ok, out) = run_with(&f, &server, &store, &opened, &autostarts, BTreeMap::new(), &push);
    assert!(ok, "{out}");
    let ev = ev.into_inner();
    let steps: Vec<u8> = ev.iter().filter_map(|e| match e { SetupEvent::Step { n, .. } => Some(*n), _ => None }).collect();
    assert_eq!(steps, vec![1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert!(ev.iter().any(|e| matches!(e, SetupEvent::PairCode { code, .. } if code == "TEST-2345")), "{ev:?}");
    assert_eq!(ev.iter().filter(|e| matches!(e, SetupEvent::Role { .. })).count(), 6);
    assert_eq!(ev.last(), Some(&SetupEvent::Done { ok: true }));
    let all = serde_json::to_string(&ev).unwrap();
    assert!(!all.contains("irp_") && !all.contains("ieum_"), "{all}");
}

#[test]
fn wizard_cli_override() {
    fresh_env_vars();
    let server = Server::start();
    let f = fixture(&server);
    let store = MemoryStore::new();
    let (opened, autostarts) = (RefCell::new(Vec::new()), RefCell::new(0));
    let cli = BTreeMap::from([(Role::Muse, Cli::Gemini)]);
    let (ok, out) = run_with(&f, &server, &store, &opened, &autostarts, cli, &|_| {});
    assert!(ok, "{out}");
    let c = parse_config(&std::fs::read_to_string(&f.cfg).unwrap()).unwrap();
    assert_eq!(c.roles[&Role::Muse].command[0], "gemini");
}

/// 이음과 연결돼도 AI 도구 인증이 안 됐으면 '완료'가 아니다. 창 화면은 로그인 창을 먼저 연다
#[test]
fn wizard_is_not_done_until_the_tool_is_logged_in() {
    fresh_env_vars();
    let server = Server::start();
    let f = fixture(&server);
    let store = MemoryStore::new();
    let ev = RefCell::new(Vec::new());
    let push = |e: SetupEvent| ev.borrow_mut().push(e);
    let opened = RefCell::new(0);
    let give_up = |_: &Path, _: &[String]| -> Result<bool, String> {
        *opened.borrow_mut() += 1;
        Ok(false)
    };
    let env = SetupEnv {
        secrets: &store,
        path_dirs: vec![f.bin.clone()],
        pathext: ".COM;.EXE;.BAT;.CMD".into(),
        claude_json: f.claude_json.clone(),
        gemini_settings: f.gemini.clone(),
        grok_config: f.dir.join("grok.toml"),
        muse_settings: f.dir.join("muse.json"),
        host: "TEST-PC".into(),
        open_url: &|_| {},
        autostart: &|| Ok(String::new()),
        start_tray: &|| Ok(String::new()),
        pair_wait: Some(Duration::from_secs(30)),
        install: InstallHooks { live: false, progress: None, node_dirs: vec![], open_login: &give_up, has_env: &|_| false },
        ask_site_key: &|| None,
        site_slots: &ieum_connect::gate::KeyringSlots,
        events: &push,
        cancelled: &|| false,
    };
    let opts = SetupOptions {
        config_path: f.cfg.clone(),
        origin: Some(server.origin.clone()),
        roles: Some(vec![Role::Gemini]),
        yes: true,
        open_login: true,
        skip_autostart: true,
        cli: BTreeMap::from([(Role::Gemini, Cli::Gemini)]),
    };
    let (mut out, mut input) = (Vec::new(), std::io::empty());
    let rep = run_setup(&opts, &env, &mut Io { out: &mut out, input: &mut input }).unwrap();
    assert_eq!(*opened.borrow(), 1);
    assert!(!rep.ok(), "{}", String::from_utf8_lossy(&out));
    assert!(rep.roles[0].check.contains("Gemini CLI 로그인이 필요합니다"), "{}", rep.roles[0].check);
    let ev = ev.into_inner();
    let at = |f: &dyn Fn(&SetupEvent) -> bool| ev.iter().position(f).unwrap();
    assert!(at(&|e| matches!(e, SetupEvent::Prepare { text } if text.contains("로그인"))) < at(&|e| matches!(e, SetupEvent::PairCode { .. })));
    assert_eq!(ev.last(), Some(&SetupEvent::Done { ok: false }));
}

#[test]
fn wizard_pair_expired_event() {
    fresh_env_vars();
    let server = Server::start();
    server.seen.lock().unwrap().expire = true;
    let f = fixture(&server);
    // 같은 협업실에서 다시 연결하는 경우 (옮기는 경우는 an_unfinished_move_keeps_the_old_room)
    let cfg = std::fs::read_to_string(&f.cfg).unwrap().replace("https://old.example.dev", &server.origin);
    std::fs::write(&f.cfg, cfg).unwrap();
    let store = MemoryStore::new();
    let (opened, autostarts) = (RefCell::new(Vec::new()), RefCell::new(0));
    let ev = RefCell::new(Vec::new());
    let push = |e: SetupEvent| ev.borrow_mut().push(e);
    let (ok, _) = run_with(&f, &server, &store, &opened, &autostarts, BTreeMap::new(), &push);
    assert!(!ok);
    let ev = ev.into_inner();
    // 코드 받기는 최대 두 번(MCP 키 필요 역할 / 조회 키만): 코드마다 만료 신호가 바로 뒤따른다
    let codes = ev.iter().filter(|e| matches!(e, SetupEvent::PairCode { .. })).count();
    assert!(codes >= 1);
    assert_eq!(ev.iter().filter(|e| **e == SetupEvent::PairExpired).count(), codes, "{ev:?}");
    for (i, e) in ev.iter().enumerate() {
        if matches!(e, SetupEvent::PairCode { .. }) {
            assert_eq!(ev[i + 1], SetupEvent::PairExpired);
        }
    }
    assert_eq!(ev.last(), Some(&SetupEvent::Done { ok: false }));
}
