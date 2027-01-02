//! 통합 시험: 127.0.0.1의 가짜 이음 서버 + 가짜 에이전트(이 시험 실행 파일 자신)
//! - needs_attention=false면 실행 안 함
//! - true면 정확히 1회 실행
//! - 같은 요청은 중복 방지로 다시 실행 안 함
//! - 401이면 그 역할 중지 ("키 확인 필요")
//!
//! 실제 자격 증명 저장소와 운영 서버는 건드리지 않는다.

use ieum_connect::config::{Role, RoleConfig};
use ieum_connect::logger::Logger;
use ieum_connect::policy::Dedupe;
use ieum_connect::remote::Control;
use ieum_connect::secrets::{KeyKind, MemoryStore, SecretStore};
use ieum_connect::state::StateStore;
use ieum_connect::worker::{RoleWorker, Step, WorkerEnv};
use std::io::{BufRead, BufReader, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use std::time::Duration;

const TEST_KEY: &str = "irp_0123456789abcdef0123456789abcdef01234567";
const FAKE_OUT_PREFIX: &str = "FAKEOUT=";
const FAKE_SLEEP_PREFIX: &str = "FAKESLEEPMS=";
const FAKE_EXPECT_PREFIX: &str = "FAKEEXPECT=";
const FAKE_FAIL: &str = "FAKEFAIL";
const FAKE_QUOTA: &str = "FAKEQUOTA";
/// 가짜 에이전트가 실패할 때 stderr에 찍는 키 모양 문자열 (로그에서 가려져야 함)
const LEAKY_KEY: &str = "irp_9999888877776666555544443333222211110000";

/// 가짜 에이전트: 부모 시험이 이 실행 파일을 다시 띄울 때만 동작한다(평소엔 ignore).
/// 인자 중 FAKEOUT=<경로>에 실행 기록 한 줄을 덧붙인다.
#[test]
#[ignore]
fn fake_agent_child() {
    let args: Vec<String> = std::env::args().collect();
    let Some(out) = args
        .iter()
        .find_map(|a| a.strip_prefix(FAKE_OUT_PREFIX).map(PathBuf::from))
    else {
        return;
    };
    let prompt = args.last().cloned().unwrap_or_default();
    if args.iter().any(|a| a == FAKE_QUOTA) {
        let _ = std::io::stderr().write_all("ERROR: You've hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 22nd, 2099 2:29 PM.\n".as_bytes());
        let _ = std::io::stderr().flush();
        std::process::exit(1);
    }
    if args.iter().any(|a| a == FAKE_FAIL) {
        // 실패: 긴 출력 끝에 키 모양 문자열 (로그 보호 시험)
        // 시험 하네스의 출력 가로채기를 피해 실제 핸들에 직접 쓴다
        let _ = std::io::stdout().write_all("stdout 작업 내용: 비밀 계획서 본문\n".as_bytes());
        let _ = std::io::stderr().write_all(format!("{}\nauth failed for {LEAKY_KEY}\n마지막 줄\n", "x".repeat(2000)).as_bytes());
        let _ = std::io::stdout().flush();
        let _ = std::io::stderr().flush();
        std::process::exit(3);
    }
    if let Some(ms) = args
        .iter()
        .find_map(|a| a.strip_prefix(FAKE_SLEEP_PREFIX).and_then(|v| v.parse::<u64>().ok()))
    {
        std::thread::sleep(std::time::Duration::from_millis(ms));
    }
    // 역할별 MCP 키 환경 변수가 보이는지(값은 기록하지 않음)
    let seen = |name: &str| u8::from(std::env::var_os(name).is_some());
    let keys = format!(
        "dots_key={} muse_key={} pickle_key={} duet_key={} extra_key={}",
        seen("IEUM_DOTS_MCP_KEY"),
        seen("IEUM_MUSE_MCP_KEY"),
        seen("IEUM_PICKLE_MCP_KEY"),
        seen("IEUM_DUET_MCP_KEY"),
        seen("IEUM_ITEXTRA_MCP_KEY"),
    );
    // FAKEEXPECT=<변수>:<값> → 그 변수 값이 정확히 같은지 (시험용 가짜 값)
    let expect = args
        .iter()
        .find_map(|a| a.strip_prefix(FAKE_EXPECT_PREFIX))
        .map(|e| {
            let (name, want) = e.split_once(':').unwrap_or((e, ""));
            format!(" expect={}", u8::from(std::env::var(name).ok().as_deref() == Some(want)))
        })
        .unwrap_or_default();
    let keys = format!("{keys}{expect}");
    let mut f = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(out)
        .unwrap();
    // 한 실행 = 한 줄. 프롬프트의 줄바꿈은 \n으로 표시해 한 원소였는지 확인할 수 있게 한다.
    writeln!(
        f,
        "argc={} {keys} prompt={}",
        args.len(),
        prompt.replace('\r', "\\r").replace('\n', "\\n")
    )
    .unwrap();
}

#[derive(Clone)]
struct Reply {
    status: u16,
    body: String,
}

struct MockServer {
    origin: String,
    reply: Arc<Mutex<Reply>>,
    requests: Arc<Mutex<Vec<String>>>,
}

impl MockServer {
    fn start() -> MockServer {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let reply = Arc::new(Mutex::new(Reply {
            status: 200,
            body: "{}".into(),
        }));
        let requests = Arc::new(Mutex::new(Vec::new()));
        let (r2, q2) = (reply.clone(), requests.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                handle(stream, &r2, &q2);
            }
        });
        MockServer {
            origin,
            reply,
            requests,
        }
    }

    fn set(&self, status: u16, body: &str) {
        *self.reply.lock().unwrap() = Reply {
            status,
            body: body.to_string(),
        };
    }

    fn requests(&self) -> Vec<String> {
        self.requests.lock().unwrap().clone()
    }
}

fn handle(mut stream: TcpStream, reply: &Mutex<Reply>, log: &Mutex<Vec<String>>) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut head = Vec::new();
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        if line == "\r\n" || line == "\n" {
            break;
        }
        head.push(line.trim_end().to_string());
    }
    log.lock().unwrap().push(head.join("\n"));
    let r = reply.lock().unwrap().clone();
    let reason = match r.status {
        200 => "OK",
        401 => "Unauthorized",
        _ => "Other",
    };
    let resp = format!(
        "HTTP/1.1 {} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        r.status,
        r.body.len(),
        r.body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn temp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ieum-connect-it-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn fake_command(out: &Path) -> Vec<String> {
    let exe = std::env::current_exe().unwrap();
    vec![
        exe.to_string_lossy().into_owned(),
        "fake_agent_child".into(),
        "--exact".into(),
        "--ignored".into(),
        "--test-threads=1".into(),
        "--quiet".into(),
        format!("{FAKE_OUT_PREFIX}{}", out.display()),
        "{prompt}".into(),
    ]
}

fn worker(role: Role, origin: &str, dir: &Path, out: &Path) -> RoleWorker {
    worker_with(role, origin, dir, fake_command(out))
}

fn worker_with(role: Role, origin: &str, dir: &Path, command: Vec<String>) -> RoleWorker {
    let env = WorkerEnv {
        origin: origin.to_string(),
        logger: Arc::new(Logger::new(dir.join("test.log"), 5 * 1024 * 1024, false)),
        state: Arc::new(StateStore::load(dir.join("state.json"))),
        secrets: Arc::new(MemoryStore::with(role, TEST_KEY)),
        shutdown: Arc::new(AtomicBool::new(false)),
        work_root: dir.join("work"),
    };
    let rc = RoleConfig {
        enabled: true,
        interval_seconds: None,
        command,
        timeout_seconds: 120,
        stdin_prompt: false,
        workdir: None,
        fallback: false,
    };
    RoleWorker::new(role, rc, env)
}

fn runs(out: &Path) -> Vec<String> {
    std::fs::read_to_string(out)
        .map(|s| s.lines().map(|l| l.to_string()).collect())
        .unwrap_or_default()
}

const IDLE: &str = r#"{"role":"dots","checked_at":1734500000000,"poll_after_seconds":3600,"needs_attention":false,"scheduled":true,"ready":0,"mentions":0,"signals":0,"truncated":false,"next":null,"revision":"rev1"}"#;
const BUSY: &str = r#"{"role":"dots","checked_at":1734500000000,"poll_after_seconds":3600,"needs_attention":true,"scheduled":true,"ready":1,"mentions":0,"signals":1,"truncated":false,"next":{"scope":"job","id":7},"revision":"rev1"}"#;

/// 협업실이 다른 방식을 고르면 할 일이 있어도 실행하지 않고, 간격은 협업실 값을 PC 설정보다 먼저 쓴다
#[test]
fn resting_role_never_runs_and_room_interval_wins() {
    let server = MockServer::start();
    let dir = temp_dir("rest");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    server.set(200, &BUSY.replace("\"needs_attention\":true", "\"needs_attention\":true,\"resting\":true,\"runner\":\"server\""));
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 300), "{s:?}");
    assert!(runs(&out).is_empty());
    server.set(200, &IDLE.replace("3600", "60").replace("\"ready\"", "\"runner\":\"pc\",\"interval_set\":true,\"ready\""));
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 60), "{s:?}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// 쉬는 비서도 선이 붙어 있으면 협업실이 알려 준 때에만 확인한다(다시 일하게 되면 협업실이 선으로 부른다). 선이 끊기면 5분
#[test]
fn resting_role_waits_for_the_line_and_falls_back_to_five_minutes() {
    let server = MockServer::start();
    let dir = temp_dir("restline");
    let out = dir.join("runs.txt");
    let control = Arc::new(Control::default());
    let mut w = worker(Role::Dots, &server.origin, &dir, &out).with_control(control.clone());
    let resting = |line: u64| BUSY.replace("\"needs_attention\":true", &format!("\"needs_attention\":true,\"resting\":true,\"runner\":\"app\",\"line_seconds\":{line}"));
    control.set_line(true);
    server.set(200, &resting(1800));
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 1800), "{s:?}");
    // 정한 때까지 멈춘 협업실은 풀리는 때에 맞춰 준다. 원래 간격(1시간)으로 늘리지 않는다
    server.set(200, &resting(600));
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 600), "{s:?}");
    control.set_line(false);
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 300), "{s:?}");
    assert!(runs(&out).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

/// 잠자는 연결이 붙어 있으면 조회에 표시를 달고 협업실이 알려 준 30분 간격을 쓴다. 끊기면 표시도 간격도 돌아간다
#[test]
fn line_marks_the_poll_and_stretches_the_wait_only_while_it_is_up() {
    let server = MockServer::start();
    let dir = temp_dir("line");
    let out = dir.join("runs.txt");
    let control = Arc::new(Control::default());
    let mut w = worker(Role::Dots, &server.origin, &dir, &out).with_control(control.clone());
    let ten = IDLE.replace("3600", "600").replace("\"ready\"", "\"runner\":\"pc\",\"interval_set\":true,\"ready\"");
    let lined = ten.replace("\"ready\"", "\"line_seconds\":1800,\"ready\"");
    let marked = |n: usize| server.requests()[n].to_lowercase().contains("x-ieum-line: 1");
    // 선이 없을 때: 표시 없이 조회하고 정한 간격(10분)
    server.set(200, &ten);
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 600), "{s:?}");
    assert!(!marked(0));
    // 선이 붙음: 표시를 달고, 협업실이 준 30분을 쓴다
    control.set_line(true);
    server.set(200, &lined);
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 1800), "{s:?}");
    assert!(marked(1));
    // 협업실이 간격을 주지 않으면(이 PC가 맡은 비서가 아님) 늘리지 않는다
    server.set(200, &ten);
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 600), "{s:?}");
    // 선이 끊김: 표시 없이 조회하고, 답에 30분이 남아 있어도 쓰지 않는다
    control.set_line(false);
    server.set(200, &lined);
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 600), "{s:?}");
    assert!(!marked(3));
    assert!(runs(&out).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

/// 설정한 뒤 사용자가 Codex에서 다른 비서 연결을 지워도 닷츠는 실행된다
/// (등록되지 않은 이름을 끄라고 하면 Codex가 "invalid transport"로 시작하지 못함)
#[cfg(windows)]
#[test]
fn codex_run_drops_switches_for_removed_servers() {
    let server = MockServer::start();
    let dir = temp_dir("codexlist");
    let out = dir.join("args.txt");
    std::fs::write(dir.join("list.json"), r#"[{"name":"ieum_dots"},{"name":"ieum_duet"}]"#).unwrap();
    std::fs::write(dir.join("codex.cmd"), "@echo off\r\nif \"%~1\"==\"mcp\" (type \"%~dp0list.json\" & exit /b 0)\r\necho %*>>\"%~dp0args.txt\"\r\n").unwrap();
    let command = [dir.join("codex.cmd").to_str().unwrap(), "exec", "-c", "mcp_servers.ieum_gemini.enabled=false", "-c", "mcp_servers.ieum_duet.enabled=false", "{prompt}"].map(String::from).to_vec();
    let mut w = worker_with(Role::Dots, &server.origin, &dir, command);
    server.set(200, BUSY);
    assert!(matches!(w.step(), Step::Ran { .. }));
    let args = String::from_utf8_lossy(&std::fs::read(&out).unwrap()).into_owned();
    assert!(args.contains("mcp_servers.ieum_duet.enabled=false") && !args.contains("ieum_gemini"), "{args}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// 협업실 일시정지: 실행하지 않고, 정해 둔 실행 방식·간격을 지우지 않는다.
/// (지우면 상태 보고 때마다 '바뀜'으로 보여 1분마다 다시 확인하게 된다)
#[test]
fn paused_room_keeps_the_chosen_runner_and_interval() {
    let server = MockServer::start();
    let dir = temp_dir("pause");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    server.set(200, &IDLE.replace("3600", "600").replace("\"ready\"", "\"runner\":\"pc\",\"interval_set\":true,\"ready\""));
    w.step();
    let state = || -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(dir.join("state.json")).unwrap()).unwrap() };
    server.set(200, &BUSY.replace("3600", "300").replace("\"ready\"", "\"resting\":true,\"paused\":true,\"since\":1,\"until\":null,\"ready\""));
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 300), "{s:?}");
    assert!(runs(&out).is_empty());
    let st = state();
    let dots = &st["roles"]["dots"];
    assert_eq!((&dots["runner"], &dots["room_interval"], &dots["room_paused"]), (&"pc".into(), &600.into(), &true.into()), "{dots}");
    server.set(200, IDLE);
    w.step();
    assert!(state()["roles"]["dots"].get("room_paused").is_none(), "다시 시작하면 표시도 사라짐");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn poll_run_dedupe_and_unauthorized() {
    let server = MockServer::start();
    let dir = temp_dir("flow");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);

    // 1) 업무 없음 → 실행 안 함, 서버 권장 간격(3600초) 대기
    server.set(200, IDLE);
    let s = w.step();
    assert!(matches!(s, Step::Idle(d) if d.as_secs() == 3600), "{s:?}");
    assert!(runs(&out).is_empty());

    // 요청 형식: GET /api/v1/dots/poll, Bearer 키, 쿼리 없음
    let reqs = server.requests();
    let first = &reqs[0];
    assert!(first.starts_with("GET /api/v1/dots/poll HTTP/1.1"), "{first}");
    assert!(
        first
            .lines()
            .any(|l| l.eq_ignore_ascii_case(&format!("authorization: Bearer {TEST_KEY}"))),
        "{first}"
    );
    assert!(!first.lines().next().unwrap().contains('?'));

    // 2) 업무 있음 → 정확히 1회 실행
    server.set(200, BUSY);
    let s = w.step();
    match &s {
        Step::Ran { outcome, .. } => {
            let o = outcome.as_ref().expect("실행 결과");
            assert!(o.success, "{o:?}");
        }
        other => panic!("실행되어야 함: {other:?}"),
    }
    let r = runs(&out);
    assert_eq!(r.len(), 1, "{r:?}");
    // 프롬프트(줄바꿈 포함)가 argv 한 원소로 전달됨: argc = 프로그램 + 인자 7개
    assert!(r[0].starts_with("argc=8 "), "{}", r[0]);
    assert!(r[0].contains("job #7 한 건만"), "{}", r[0]);
    assert!(r[0].contains("\\n"), "줄바꿈이 한 원소 안에 있어야 함");
    assert!(!r[0].contains(TEST_KEY), "키가 에이전트에 전달되면 안 됨");

    // 3) 같은 요청이 계속 보여도 10분 안에는 다시 실행 안 함
    let s = w.step();
    assert!(matches!(s, Step::Deduped(_)), "{s:?}");
    assert_eq!(runs(&out).len(), 1);

    // 4) 401 → 역할 중지, "키 확인 필요"
    server.set(401, r#"{"error":"이 역할의 REST 조회 키를 확인하세요."}"#);
    let s = w.step();
    match s {
        Step::Stop(reason) => assert!(reason.contains("다시 연결"), "{reason}"),
        other => panic!("중지되어야 함: {other:?}"),
    }
    assert_eq!(runs(&out).len(), 1);

    // 로그·상태 파일에 키가 남지 않음
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(log.contains("다시 연결"));
    assert!(!log.contains(TEST_KEY));
    let state = std::fs::read_to_string(dir.join("state.json")).unwrap();
    assert!(!state.contains(TEST_KEY));
    assert!(state.contains("stopped"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn role_mismatch_stops_without_running() {
    let server = MockServer::start();
    let dir = temp_dir("mismatch");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    server.set(200, &BUSY.replace("\"role\":\"dots\"", "\"role\":\"muse\""));
    match w.step() {
        Step::Stop(reason) => assert!(reason.contains("역할 불일치"), "{reason}"),
        other => panic!("중지되어야 함: {other:?}"),
    }
    assert!(runs(&out).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn server_error_backs_off_then_recovers() {
    let server = MockServer::start();
    let dir = temp_dir("backoff");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    server.set(503, "{}");
    assert!(matches!(w.step(), Step::Backoff(d) if d.as_secs() == 60));
    assert!(matches!(w.step(), Step::Backoff(d) if d.as_secs() == 120));
    // 리디렉션은 따라가지 않고 오류로 처리
    server.set(302, "{}");
    assert!(matches!(w.step(), Step::Backoff(d) if d.as_secs() == 240));
    server.set(200, IDLE);
    assert!(matches!(w.step(), Step::Idle(_)));
    server.set(503, "{}");
    assert!(matches!(w.step(), Step::Backoff(d) if d.as_secs() == 60));
    assert!(runs(&out).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn missing_key_stops_role() {
    let server = MockServer::start();
    let dir = temp_dir("nokey");
    let out = dir.join("runs.txt");
    let mut w = {
        let env = WorkerEnv {
            origin: server.origin.clone(),
            logger: Arc::new(Logger::new(dir.join("test.log"), 1 << 20, false)),
            state: Arc::new(StateStore::load(dir.join("state.json"))),
            secrets: Arc::new(MemoryStore::new()),
            shutdown: Arc::new(AtomicBool::new(false)),
            work_root: dir.join("work"),
        };
        RoleWorker::new(
            Role::Duet,
            RoleConfig {
                enabled: true,
                interval_seconds: Some(120),
                command: fake_command(&out),
                timeout_seconds: 60,
                stdin_prompt: false,
                workdir: None,
                fallback: false,
            },
            env,
        )
    };
    match w.step() {
        Step::Stop(reason) => assert!(reason.starts_with("키 없음"), "{reason}"),
        other => panic!("{other:?}"),
    }
    assert!(server.requests().is_empty(), "키 없으면 서버 호출 안 함");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn guidance_only_runs_once_per_revision() {
    let server = MockServer::start();
    let dir = temp_dir("guidance");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    let g = r#"{"role":"dots","poll_after_seconds":300,"needs_attention":true,"guidance_update":true,"ready":0,"mentions":0,"signals":0,"next":null,"revision":"rev2"}"#;
    server.set(200, g);
    assert!(matches!(w.step(), Step::Ran { .. }));
    assert!(matches!(w.step(), Step::Deduped(_)));
    let r = runs(&out);
    assert_eq!(r.len(), 1);
    assert!(r[0].contains("지침만 갱신"), "{}", r[0]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// 다른 역할의 MCP 키 환경 변수는 이 역할 에이전트에 전달되지 않는다.
/// (데몬 프로세스에는 세 역할 키가 모두 있어도 닷츠 자식에는 닷츠 키만)
#[test]
fn child_sees_only_own_role_mcp_key() {
    std::env::set_var("IEUM_DOTS_MCP_KEY", "it-dots-placeholder");
    std::env::set_var("IEUM_MUSE_MCP_KEY", "it-muse-placeholder");
    std::env::set_var("IEUM_PICKLE_MCP_KEY", "it-pickle-placeholder");
    std::env::set_var("IEUM_DUET_MCP_KEY", "it-duet-placeholder");
    std::env::set_var("IEUM_ITEXTRA_MCP_KEY", "it-extra-placeholder");
    let server = MockServer::start();
    let dir = temp_dir("envkeys");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    server.set(200, BUSY);
    assert!(matches!(w.step(), Step::Ran { .. }));
    let r = runs(&out);
    assert_eq!(r.len(), 1, "{r:?}");
    assert!(r[0].contains("dots_key=1"), "자기 역할 키는 전달: {}", r[0]);
    for other in ["muse_key=0", "pickle_key=0", "duet_key=0", "extra_key=0"] {
        assert!(r[0].contains(other), "{other} 기대: {}", r[0]);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// 실행이 중복 방지 창보다 오래 걸려도, 끝난 직후 같은 항목을 다시 실행하지 않는다.
#[test]
fn long_run_does_not_rerun_right_after_finish() {
    let server = MockServer::start();
    let dir = temp_dir("longrun");
    let out = dir.join("runs.txt");
    let env = WorkerEnv {
        origin: server.origin.clone(),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1 << 20, false)),
        state: Arc::new(StateStore::load(dir.join("state.json"))),
        secrets: Arc::new(MemoryStore::with(Role::Dots, TEST_KEY)),
        shutdown: Arc::new(AtomicBool::new(false)),
        work_root: dir.join("work"),
    };
    let mut command = fake_command(&out);
    // 창(1.5초)보다 긴 2.5초 실행
    let last = command.len() - 1;
    command.insert(last, format!("{FAKE_SLEEP_PREFIX}2500"));
    let rc = RoleConfig {
        enabled: true,
        interval_seconds: None,
        command,
        timeout_seconds: 120,
        stdin_prompt: false,
        workdir: None,
        fallback: false,
    };
    let mut w = RoleWorker::new(Role::Dots, rc, env).with_dedupe(Dedupe::new(Duration::from_millis(1500)));
    server.set(200, BUSY);
    match w.step() {
        Step::Ran { outcome, .. } => assert!(outcome.expect("실행 결과").success),
        other => panic!("실행되어야 함: {other:?}"),
    }
    // 끝나자마자 다시 조회: 창은 완료 시각부터 세므로 건너뜀
    assert!(matches!(w.step(), Step::Deduped(_)));
    assert_eq!(runs(&out).len(), 1);
    // 창이 지나고도 서버가 계속 알리면 다시 실행
    std::thread::sleep(Duration::from_millis(1700));
    assert!(matches!(w.step(), Step::Ran { .. }));
    assert_eq!(runs(&out).len(), 2);
    let _ = std::fs::remove_dir_all(&dir);
}

/// 자격 증명 저장소의 역할 MCP 키는 그 역할 에이전트에만 IEUM_<역할>_MCP_KEY로 들어간다.
/// (다른 역할 MCP 키는 저장소에 있어도 넣지 않고, 프로세스 환경에 있어도 지운다)
#[test]
fn stored_mcp_key_is_injected_only_for_own_role() {
    let server = MockServer::start();
    let dir = temp_dir("mcpinject");
    let out = dir.join("runs.txt");
    let muse_key = format!("ieum_{}", "1c".repeat(40));
    let dots_key = format!("ieum_{}", "2d".repeat(40));
    let store = MemoryStore::with(Role::Muse, TEST_KEY);
    store.set_kind(Role::Muse, KeyKind::Mcp, &muse_key).unwrap();
    store.set_kind(Role::Dots, KeyKind::Mcp, &dots_key).unwrap();
    let env = WorkerEnv {
        origin: server.origin.clone(),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1 << 20, false)),
        state: Arc::new(StateStore::load(dir.join("state.json"))),
        secrets: Arc::new(store),
        shutdown: Arc::new(AtomicBool::new(false)),
        work_root: dir.join("work"),
    };
    let mut command = fake_command(&out);
    let last = command.len() - 1;
    command.insert(last, format!("{FAKE_EXPECT_PREFIX}IEUM_MUSE_MCP_KEY:{muse_key}"));
    let rc = RoleConfig {
        enabled: true,
        interval_seconds: None,
        command,
        timeout_seconds: 120,
        stdin_prompt: false,
        workdir: None,
        fallback: false,
    };
    let mut w = RoleWorker::new(Role::Muse, rc, env);
    server.set(200, &BUSY.replace("\"role\":\"dots\"", "\"role\":\"muse\""));
    assert!(matches!(w.step(), Step::Ran { .. }));
    let r = runs(&out);
    assert_eq!(r.len(), 1, "{r:?}");
    assert!(r[0].contains("muse_key=1"), "{}", r[0]);
    assert!(r[0].contains("expect=1"), "저장소의 뮤즈 키가 그대로 전달: {}", r[0]);
    assert!(r[0].contains("dots_key=0"), "닷츠 키는 전달 안 됨: {}", r[0]);
    // 로그·상태에 MCP 키 없음
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(!log.contains(&muse_key) && !log.contains(&dots_key));
    let state = std::fs::read_to_string(dir.join("state.json")).unwrap();
    assert!(!state.contains(&muse_key));
    let _ = std::fs::remove_dir_all(&dir);
}

fn stopped(state: &StateStore) -> Option<String> {
    state.snapshot().roles.get("dots").and_then(|r| r.stopped.clone())
}

/// 키 교체 공백: 서버가 키를 바꾼 직후 옛 키로 401을 받아도,
/// 유예 시간 안에 새 키가 저장되면 역할을 멈추지 않고 새 키로 이어서 조회한다.
#[test]
fn unauthorized_waits_for_rotated_key() {
    let server = MockServer::start();
    let dir = temp_dir("rotate");
    let out = dir.join("runs.txt");
    let store = Arc::new(MemoryStore::with(Role::Dots, TEST_KEY));
    let state = Arc::new(StateStore::load(dir.join("state.json")));
    let shutdown = Arc::new(AtomicBool::new(false));
    let make = |grace: Duration| {
        let env = WorkerEnv {
            origin: server.origin.clone(),
            logger: Arc::new(Logger::new(dir.join("test.log"), 5 * 1024 * 1024, false)),
            state: state.clone(),
            secrets: store.clone(),
            shutdown: shutdown.clone(),
            work_root: dir.join("work"),
        };
        let rc = RoleConfig {
            enabled: true,
            interval_seconds: None,
            command: fake_command(&out),
            timeout_seconds: 120,
            stdin_prompt: false,
            workdir: None,
            fallback: false,
        };
        RoleWorker::new(Role::Dots, rc, env).with_key_grace(grace)
    };

    // 1) 새 키가 들어오면 이어서 실행
    server.set(401, r#"{"error":"key"}"#);
    let w = make(Duration::from_secs(10));
    let h = std::thread::spawn(move || w.run_loop());
    std::thread::sleep(Duration::from_millis(800));
    assert!(stopped(&state).is_some(), "401로 일단 중지 표시");
    let new_key = "irp_fedcba9876543210fedcba9876543210fedcba98";
    server.set(200, IDLE);
    store.set(Role::Dots, new_key).unwrap();
    let mut resumed = false;
    for _ in 0..40 {
        std::thread::sleep(Duration::from_millis(100));
        if server
            .requests()
            .iter()
            .any(|r| r.lines().any(|l| l.eq_ignore_ascii_case(&format!("authorization: Bearer {new_key}"))))
        {
            resumed = true;
            break;
        }
    }
    assert!(resumed, "새 키로 다시 조회해야 함");
    std::thread::sleep(Duration::from_millis(200));
    assert!(stopped(&state).is_none(), "중지 표시 해제");
    shutdown.store(true, std::sync::atomic::Ordering::SeqCst);
    h.join().unwrap();

    // 2) 키가 그대로면 유예 뒤 중지 (작업자 종료)
    shutdown.store(false, std::sync::atomic::Ordering::SeqCst);
    server.set(401, r#"{"error":"key"}"#);
    let w = make(Duration::from_millis(600));
    let t = std::time::Instant::now();
    w.run_loop();
    assert!(t.elapsed() < Duration::from_secs(5));
    assert!(stopped(&state).unwrap_or_default().contains("다시 연결"));
    let _ = std::fs::remove_dir_all(&dir);
}

/// 로그 보호: 성공하면 결과 한 줄만, 실패하면 끝 400자만(키는 [키 삭제됨]), 에이전트 출력 전체는 남기지 않음
#[test]
fn agent_output_is_not_logged_in_full() {
    let server = MockServer::start();
    let dir = temp_dir("logguard");
    let out = dir.join("runs.txt");
    let mut w = worker(Role::Dots, &server.origin, &dir, &out);
    server.set(200, BUSY);
    assert!(matches!(w.step(), Step::Ran { .. }));
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(log.contains("결과: job #7 · 완료") && log.contains("종료 코드 0"), "{log}");
    assert!(!log.contains("stdout:") && !log.contains("running 1 test") && !log.contains("오류 출력"), "{log}");

    // 실패하는 에이전트
    let dir2 = temp_dir("logguard2");
    let env = WorkerEnv {
        origin: server.origin.clone(),
        logger: Arc::new(Logger::new(dir2.join("test.log"), 1 << 20, false)),
        state: Arc::new(StateStore::load(dir2.join("state.json"))),
        secrets: Arc::new(MemoryStore::with(Role::Dots, TEST_KEY)),
        shutdown: Arc::new(AtomicBool::new(false)),
        work_root: dir2.join("work"),
    };
    let mut command = fake_command(&dir2.join("runs.txt"));
    let last = command.len() - 1;
    command.insert(last, FAKE_FAIL.into());
    let rc = RoleConfig { enabled: true, interval_seconds: None, command, timeout_seconds: 120, stdin_prompt: false, workdir: None, fallback: false };
    let mut w2 = RoleWorker::new(Role::Dots, rc, env);
    match w2.step() {
        Step::Ran { outcome: Some(o), .. } => assert!(!o.success && o.exit_code == Some(3), "{o:?}"),
        other => panic!("{other:?}"),
    }
    let log = std::fs::read_to_string(dir2.join("test.log")).unwrap();
    assert!(log.contains("실패(코드 3)") && log.contains("종료 코드 3"), "{log}");
    let line = log.lines().find(|l| l.contains("오류 출력 끝부분:")).expect("오류 끝부분 한 줄");
    let tail = line.split("오류 출력 끝부분: ").nth(1).unwrap();
    assert!(tail.chars().count() <= 401, "{}", tail.chars().count());
    assert!(tail.contains("[키 삭제됨]") && tail.ends_with("마지막 줄"), "{tail}");
    assert!(!log.contains(LEAKY_KEY) && !log.contains("99998888"), "키 조각 없음");
    assert!(!log.contains("비밀 계획서"), "작업 내용(stdout) 남기지 않음");
    assert!(!log.contains(&"x".repeat(500)), "출력 전체를 남기지 않음");
    let _ = std::fs::remove_dir_all(&dir);
    let _ = std::fs::remove_dir_all(&dir2);
}

fn polls(server: &MockServer) -> usize {
    server.requests().iter().filter(|r| r.starts_with("GET /api/v1/dots/poll")).count()
}

fn wait_until(mut f: impl FnMut() -> bool, ms: u64) -> bool {
    let end = std::time::Instant::now() + Duration::from_millis(ms);
    while std::time::Instant::now() < end {
        if f() {
            return true;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    f()
}

/// 협업실 명령이 작업자에 반영된다: 지금 확인 → 바로 조회, 일시 중지 → 조회 안 함, 다시 시작 → 조회, 연결 해제 → 중지
#[test]
fn worker_follows_remote_commands() {
    let server = MockServer::start();
    let dir = temp_dir("remotecmd");
    let out = dir.join("runs.txt");
    let control = Arc::new(Control::default());
    let shutdown = Arc::new(AtomicBool::new(false));
    let state = Arc::new(StateStore::load(dir.join("state.json")));
    let env = WorkerEnv {
        origin: server.origin.clone(),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1 << 20, false)),
        state: state.clone(),
        secrets: Arc::new(MemoryStore::with(Role::Dots, TEST_KEY)),
        shutdown: shutdown.clone(),
        work_root: dir.join("work"),
    };
    let rc = RoleConfig { enabled: true, interval_seconds: None, command: fake_command(&out), timeout_seconds: 120, stdin_prompt: false, workdir: None, fallback: false };
    server.set(200, IDLE); // 다음 조회는 3600초 뒤
    let w = RoleWorker::new(Role::Dots, rc, env).with_control(control.clone());
    let h = std::thread::spawn(move || w.run_loop());
    assert!(wait_until(|| polls(&server) == 1, 3000));
    // 서버가 요청을 센 뒤에도 답을 처리하는 데 잠깐 걸린다
    assert!(wait_until(|| control.take_report_due(), 3000), "조회 뒤 보고 예약");

    // 지금 확인 → 3600초를 기다리지 않고 바로 조회
    control.request_check(Some(&[Role::Dots]));
    assert!(wait_until(|| polls(&server) == 2, 3000), "지금 확인");

    // 일시 중지 → 지금 확인을 눌러도 조회 안 함
    control.set_paused(None, true);
    let logged = |s: &str| std::fs::read_to_string(dir.join("test.log")).unwrap_or_default().contains(s);
    assert!(wait_until(|| logged("협업실 요청으로 일시 중지"), 5000), "일시 중지");
    control.request_check(None);
    std::thread::sleep(Duration::from_millis(1000));
    assert_eq!(polls(&server), 2, "일시 중지 중 조회 안 함");

    // 다시 시작 → 한 번 조회 (두 번 아님)
    control.set_paused(None, false);
    control.request_check(None);
    assert!(wait_until(|| polls(&server) == 3, 7000), "다시 시작 후 조회");
    std::thread::sleep(Duration::from_millis(800));
    assert_eq!(polls(&server), 3);

    // 연결 해제 → 작업자 끝, 상태에 이유
    control.halt(Role::Dots, "협업실에서 연결을 해제했습니다");
    assert!(wait_until(|| h.is_finished(), 3000), "연결 해제로 종료");
    h.join().unwrap();
    assert_eq!(
        state.snapshot().roles["dots"].stopped.as_deref(),
        Some("협업실에서 연결을 해제했습니다")
    );
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(log.contains("협업실 요청으로 일시 중지") && log.contains("협업실 요청으로 다시 시작"), "{log}");
    assert!(runs(&out).is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

/// 다시 해도 소용없는 실패(사용 한도)는 다른 업무가 와도 실행하지 않고 보류, '지금 확인'은 따로 시험
/// 그 밖의 실패는 연속 2회부터 보류
#[test]
fn quota_and_repeated_failures_hold_runs() {
    let server = MockServer::start();
    // 보류는 PC 전체에서 공유되므로(같은 CLI) 다른 시험과 겹치지 않게 그록 역할로 시험
    let busy = BUSY.replace(r#""role":"dots""#, r#""role":"grok""#);
    let job8 = busy.replace(r#""id":7"#, r#""id":8"#);
    for (flag, word) in [(FAKE_QUOTA, "사용 한도 · 12-22 14:29까지 실행 보류"), (FAKE_FAIL, "연속 실패 2회 · 30분 뒤 다시 시도")] {
        // 앞 반복의 실행 도구 보류(PC 전체 공유)를 지운다
        ieum_connect::engine::release(&["role:grok".to_string()]);
        let dir = temp_dir(&format!("hold-{flag}"));
        let env = WorkerEnv {
            origin: server.origin.clone(),
            logger: Arc::new(Logger::new(dir.join("test.log"), 1 << 20, false)),
            state: Arc::new(StateStore::load(dir.join("state.json"))),
            secrets: Arc::new(MemoryStore::with(Role::Grok, TEST_KEY)),
            shutdown: Arc::new(AtomicBool::new(false)),
            work_root: dir.join("work"),
        };
        let state = env.state.clone();
        let mut command = fake_command(&dir.join("runs.txt"));
        let last = command.len() - 1;
        command.insert(last, flag.into());
        let rc = RoleConfig { enabled: true, interval_seconds: None, command, timeout_seconds: 120, stdin_prompt: false, workdir: None, fallback: false };
        let control = Arc::new(ieum_connect::remote::Control::default());
        let mut w = RoleWorker::new(Role::Grok, rc, env).with_control(control.clone());
        server.set(200, &busy);
        assert!(matches!(w.step(), Step::Ran { .. }));
        // 협업실에는 오류 문장 대신 이유 낱말만 보낸다
        let sent = control.take_runs();
        assert_eq!((sent[0].outcome.as_str(), sent[0].reason), ("error", Some(if flag == FAKE_FAIL { "unknown" } else { "quota" })));
        if flag == FAKE_FAIL {
            // 한 번 실패는 보류 없음 → 다른 업무는 바로 실행, 두 번째 실패에서 보류
            assert!(state.snapshot().roles["grok"].hold.is_none());
            server.set(200, &job8);
            assert!(matches!(w.step(), Step::Ran { .. }));
        }
        // 새 업무가 와도 실행하지 않음 (조회만). 사용 한도는 실행 도구 보류 → 다른 도구가 없어 '모두 대기'
        server.set(200, &busy.replace(r#""id":7"#, r#""id":9"#));
        assert!(matches!(w.step(), Step::Idle(_)));
        assert!(matches!(w.step(), Step::Idle(_)));
        let hold = state.snapshot().roles["grok"].hold.clone().unwrap_or_default();
        assert!(hold.contains(word), "{hold}");
        let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
        let runs = log.matches("실행: job").count();
        assert_eq!(runs, if flag == FAKE_FAIL { 2 } else { 1 }, "{log}");
        assert_eq!(log.matches("보류: ").count(), 1, "보류 안내는 한 번만: {log}");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// 할 일 목록과 인원수를 담은 답. 예) crowd(3, &[7, 8]) → 3명이 7번과 8번을 나눠 한다
fn crowd(crew: u64, ids: &[u64]) -> String {
    let queue: Vec<String> = ids.iter().map(|n| format!(r#"{{"scope":"job","id":{n}}}"#)).collect();
    BUSY.replace(r#""id":7"#, &format!(r#""id":{}"#, ids[0]))
        .replace("\"needs_attention\":true", &format!("\"needs_attention\":true,\"crew\":{crew},\"queue\":[{}]", queue.join(",")))
}
fn slow(out: &Path, ms: u64) -> Vec<String> {
    let mut command = fake_command(out);
    command.insert(command.len() - 1, format!("{FAKE_SLEEP_PREFIX}{ms}"));
    command
}
fn did(out: &Path) -> Vec<String> {
    let mut all: Vec<String> = runs(out).iter().filter_map(|l| Some(l.split("대상: ").nth(1)?.split("\\n").next()?.to_string())).collect();
    all.sort();
    all
}

/// 한 비서를 여러 명 띄우면 서로 다른 일을 동시에 하고, 조회는 대표 한 명만 하며, 실행 폴더는 사람마다 따로다
#[test]
fn a_crew_does_different_items_at_the_same_time() {
    let server = MockServer::start();
    let dir = temp_dir("crew");
    let out = dir.join("runs.txt");
    let mut w = worker_with(Role::Dots, &server.origin, &dir, slow(&out, 2000));
    server.set(200, &crowd(3, &[7, 8, 9, 7]));
    let began = std::time::Instant::now();
    assert!(matches!(w.step(), Step::Ran { .. }));
    assert!(began.elapsed() < Duration::from_millis(5500), "차례로 했다: {:?}", began.elapsed());
    assert_eq!(did(&out), ["job #7", "job #8", "job #9"]);
    assert_eq!(server.requests().len(), 1);
    for name in ["dots", "dots-2", "dots-3"] {
        assert!(dir.join("work").join(name).is_dir(), "{name}");
    }
    // 방금 한 일만 남았으면 다시 하지 않는다
    assert!(matches!(w.step(), Step::Deduped(_)));
    let _ = std::fs::remove_dir_all(&dir);
}

/// 같은 번호라도 차례가 바뀌어 다시 온 일(나눈 비서에게 합치기로 돌아온 업무)은 10분을 기다리지 않는다
#[test]
fn a_new_turn_of_the_same_item_runs_at_once() {
    let server = MockServer::start();
    let dir = temp_dir("crewturn");
    let out = dir.join("runs.txt");
    let mut w = worker_with(Role::Dots, &server.origin, &dir, fake_command(&out));
    let turn = |n: u64| crowd(3, &[7]).replace(r#"{"scope":"job","id":7}"#, &format!(r#"{{"scope":"job","id":7,"turn":"{n}"}}"#));
    server.set(200, &turn(1));
    assert!(matches!(w.step(), Step::Ran { .. }));
    assert!(matches!(w.step(), Step::Deduped(_)));
    server.set(200, &turn(4));
    assert!(matches!(w.step(), Step::Ran { .. }));
    assert_eq!(did(&out), ["job #7", "job #7"]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// 인원이 1이면 전처럼 조회 한 번에 하나만 한다. 방금 한 일이 아직 맨 앞이어도 다음 조회에서 그다음 일로 넘어간다
#[test]
fn a_crew_of_one_does_one_item_per_poll() {
    let server = MockServer::start();
    let dir = temp_dir("crewone");
    let out = dir.join("runs.txt");
    let mut w = worker_with(Role::Dots, &server.origin, &dir, fake_command(&out));
    server.set(200, &crowd(1, &[7, 8]));
    w.step();
    assert_eq!(did(&out), ["job #7"]);
    w.step();
    assert_eq!(did(&out), ["job #7", "job #8"]);
    assert!(!dir.join("work").join("dots-2").exists());
    let _ = std::fs::remove_dir_all(&dir);
}

/// 한 사람이 오래 일하는 동안 손이 빈 사람은 새로 온 일을 물어봐서 한다. 하고 있는 일은 다시 집지 않는다
#[test]
fn a_free_hand_picks_up_new_work_while_another_is_busy() {
    let server = MockServer::start();
    let dir = temp_dir("crewmore");
    let out = dir.join("runs.txt");
    let mut w = worker_with(Role::Dots, &server.origin, &dir, slow(&out, 2500)).with_refill(Duration::from_millis(600));
    server.set(200, &crowd(2, &[7]));
    let origin = server.reply.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(900));
        origin.lock().unwrap().body = crowd(2, &[7, 12]);
    });
    w.step();
    assert_eq!(did(&out), ["job #12", "job #7"]);
    let _ = std::fs::remove_dir_all(&dir);
}

/// 사용 한도에 걸리면 남은 일을 새로 시작하지 않는다
#[test]
fn a_crew_stops_starting_work_when_the_limit_is_hit() {
    let server = MockServer::start();
    let dir = temp_dir("crewquota");
    let out = dir.join("runs.txt");
    let mut command = fake_command(&out);
    command.insert(command.len() - 1, FAKE_QUOTA.into());
    // 보류는 PC 전체에서 공유되므로 다른 시험이 쓰지 않는 역할로
    let mut w = worker_with(Role::Gemini, &server.origin, &dir, command);
    server.set(200, &crowd(2, &[7, 8, 9, 10, 11]).replace("\"role\":\"dots\"", "\"role\":\"gemini\""));
    w.step();
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(log.matches("실행: job").count() <= 2, "{log}");
    let _ = std::fs::remove_dir_all(&dir);
}
