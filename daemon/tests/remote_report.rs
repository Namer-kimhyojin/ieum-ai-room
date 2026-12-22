//! 원격 관리 보고 시험: 127.0.0.1 가짜 서버 + 메모리 키 저장소 + 임시 설정 폴더
//! - 본문 형식 (키·작업 내용·출력 없음)
//! - 명령 처리: pause / resume / check_now / disconnect, acked
//! - 404/405면 조용히 끔, 401이면 그 역할 중지 + 백오프, 403은 일시 오류(역할 유지)
//! - 처리 기록(acked·처리한 id)은 다시 시작해도 유지
//!
//! 실제 자격 증명 저장소·운영 서버·사용자 설정은 건드리지 않는다.

use ieum_connect::api::DISCONNECTED_MSG;
use ieum_connect::config::{parse_config, Role};
use ieum_connect::logger::Logger;
use ieum_connect::remote::{Control, Reporter, ReportOutcome, RunOutcome, RunSummary, DISCONNECTED_BY_ROOM};
use ieum_connect::secrets::{KeyKind, MemoryStore, SecretStore};
use ieum_connect::state::StateStore;
use serde_json::Value;
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

const DOTS_KEY: &str = "irp_0123456789abcdef0123456789abcdef01234567";
const DUET_KEY: &str = "irp_fedcba9876543210fedcba9876543210fedcba98";

#[derive(Clone)]
struct Seen {
    path: String,
    auth: String,
    body: Value,
}

struct Mock {
    origin: String,
    reply: Arc<Mutex<(u16, String)>>,
    seen: Arc<Mutex<Vec<Seen>>>,
}

impl Mock {
    fn start() -> Mock {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let reply = Arc::new(Mutex::new((200u16, r#"{"commands":[]}"#.to_string())));
        let seen = Arc::new(Mutex::new(Vec::new()));
        let (r2, s2) = (reply.clone(), seen.clone());
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { continue };
                handle(stream, &r2, &s2);
            }
        });
        Mock { origin, reply, seen }
    }

    fn set(&self, status: u16, body: &str) {
        *self.reply.lock().unwrap() = (status, body.to_string());
    }

    fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }
}

fn handle(stream: TcpStream, reply: &Mutex<(u16, String)>, seen: &Mutex<Vec<Seen>>) {
    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut first = String::new();
    if reader.read_line(&mut first).unwrap_or(0) == 0 {
        return;
    }
    let (mut len, mut auth) = (0usize, String::new());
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
    let path = first.split_whitespace().take(2).collect::<Vec<_>>().join(" ");
    seen.lock().unwrap().push(Seen { path, auth, body: serde_json::from_slice(&body).unwrap_or(Value::Null) });
    let (status, text) = reply.lock().unwrap().clone();
    let resp = format!(
        "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}",
        text.len()
    );
    let mut stream = stream;
    let _ = stream.write_all(resp.as_bytes());
}

fn temp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ieum-connect-remote-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

struct Rig {
    dir: PathBuf,
    store: Arc<MemoryStore>,
    state: Arc<StateStore>,
    control: Arc<Control>,
    shutdown: Arc<AtomicBool>,
    config: PathBuf,
}

fn rig(tag: &str) -> Rig {
    let dir = temp_dir(tag);
    let config = dir.join("config.toml");
    std::fs::write(
        &config,
        "# 내 메모\norigin = \"https://x.dev\"\n[roles.dots]\nenabled = true\ncommand = [\"codex\", \"exec\", \"{prompt}\"]\n[roles.duet]\nenabled = true\ncommand = [\"claude\", \"-p\", \"{prompt}\"]\n",
    )
    .unwrap();
    let store = Arc::new(MemoryStore::with(Role::Dots, DOTS_KEY));
    store.set(Role::Duet, DUET_KEY).unwrap();
    store.set_kind(Role::Duet, KeyKind::Mcp, &format!("ieum_{}", "5".repeat(80))).unwrap();
    Rig {
        state: Arc::new(StateStore::load(dir.join("state.json"))),
        control: Arc::new(Control::default()),
        shutdown: Arc::new(AtomicBool::new(false)),
        store,
        config,
        dir,
    }
}

fn reporter(r: &Rig, origin: &str) -> Reporter {
    let cli: BTreeMap<String, String> = [("dots", "codex"), ("duet", "claude")]
        .iter()
        .map(|(a, b)| (a.to_string(), b.to_string()))
        .collect();
    let mut rep = Reporter::new(
        origin,
        "0123456789abcdef0123456789abcdef".into(),
        vec![Role::Dots, Role::Duet],
        cli,
        r.store.clone(),
        r.state.clone(),
        Arc::new(Logger::new(r.dir.join("test.log"), 1 << 20, false)),
        r.control.clone(),
        r.shutdown.clone(),
        r.config.clone(),
    );
    rep.key_grace = Duration::from_millis(300);
    rep
}

fn log_text(dir: &Path) -> String {
    std::fs::read_to_string(dir.join("test.log")).unwrap_or_default()
}

#[test]
fn report_body_has_status_only() {
    let m = Mock::start();
    let r = rig("body");
    let mut rep = reporter(&r, &m.origin);
    r.control.record_run(RunSummary::now(Role::Dots, RunOutcome::Ok, 12));
    r.control.record_run(RunSummary::now(Role::Dots, RunOutcome::Timeout, 900));
    r.control.record_run(RunSummary::now(Role::Dots, RunOutcome::Error, 2).because(Some("login")));
    assert_eq!(rep.report_once(), ReportOutcome::Sent(0));
    let seen = m.seen();
    assert_eq!(seen.len(), 1);
    assert_eq!(seen[0].path, "POST /api/v1/device/report");
    assert_eq!(seen[0].auth, format!("Bearer {DOTS_KEY}"), "활성 역할 중 첫 역할의 조회 키");
    let b = &seen[0].body;
    let keys: Vec<&str> = b.as_object().unwrap().keys().map(String::as_str).collect();
    assert_eq!(keys, ["device", "host", "version", "roles", "cli", "status", "paused", "runs", "acked"]);
    assert_eq!(b["device"], "0123456789abcdef0123456789abcdef");
    assert_eq!(b["version"], env!("CARGO_PKG_VERSION"));
    assert_eq!(b["roles"], serde_json::json!(["dots", "duet"]));
    assert_eq!(b["cli"], serde_json::json!({"dots": "codex", "duet": "claude"}));
    assert_eq!(b["status"], serde_json::json!({"dots": {"state": "ok", "text": "조회 중"}, "duet": {"state": "ok", "text": "조회 중"}}));
    assert_eq!(b["paused"], false);
    assert_eq!(b["acked"], serde_json::json!([]));
    let runs = b["runs"].as_array().unwrap();
    assert_eq!(runs.len(), 3);
    assert_eq!(runs[2]["reason"], "login");
    for run in &runs[..2] {
        let k: Vec<&str> = run.as_object().unwrap().keys().map(String::as_str).collect();
        assert_eq!(k, ["role", "at", "outcome", "seconds"], "작업 내용·출력 없음");
        assert!(run["at"].as_str().unwrap().ends_with('Z'));
    }
    assert_eq!(runs[1]["outcome"], "timeout");
    let text = b.to_string();
    assert!(!text.contains("irp_") && !text.contains("ieum_"), "본문에 키 없음: {text}");
    // 보낸 요약은 다시 보내지 않음
    rep.report_once();
    assert!(m.seen()[1].body["runs"].as_array().unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&r.dir);
}

/// 협업실과 PC 창이 같은 값: 키 없는 비서는 '조회 중'이 아니라 오류로 보고하고, 협업실의 방식·간격을 받아 적는다
#[test]
fn room_and_window_share_one_state() {
    let m = Mock::start();
    let r = rig("shared");
    r.state.update(Role::Duet, |s| s.stopped = Some("키 없음 · '다시 연결'로 협업실 승인을 받으세요".into()));
    r.control.halt(Role::Duet, "키 없음");
    let mut rep = reporter(&r, &m.origin);
    m.set(200, r#"{"commands":[],"runners":{"dots":{"runner":"server","interval":600},"duet":{"runner":null,"interval":null},"owner":{"runner":"pc"}}}"#);
    rep.report_once();
    assert_eq!(m.seen()[0].body["status"]["duet"]["state"], "error");
    let dots = r.state.snapshot().roles["dots"].clone();
    assert_eq!((dots.runner.as_deref(), dots.room_interval), (Some("server"), Some(600)));
    assert!(r.control.take_check(Role::Dots), "바뀐 비서는 바로 다시 확인");
    assert!(!r.control.take_check(Role::Duet));
    rep.report_once();
    assert_eq!(m.seen()[1].body["status"]["dots"]["state"], "rest");
    assert!(!r.control.take_check(Role::Dots), "그대로면 다시 확인하지 않음");
    // PC에서 일시 중지
    r.control.set_pausing();
    rep.report_once();
    assert_eq!(m.seen()[2].body["paused"], true);
    let _ = std::fs::remove_dir_all(&r.dir);
}

#[test]
fn interval_is_saved_in_the_room() {
    let m = Mock::start();
    m.set(200, r#"{"ok":true}"#);
    assert_eq!(ieum_connect::remote::push_interval(&m.origin, DOTS_KEY, Role::Dots, 600), Ok(true));
    let s = &m.seen()[0];
    assert_eq!((s.path.as_str(), s.body.clone()), ("POST /api/v1/device/interval", serde_json::json!({"role": "dots", "seconds": 600})));
    m.set(404, "{}");
    assert_eq!(ieum_connect::remote::push_interval(&m.origin, DOTS_KEY, Role::Dots, 600), Ok(false), "옛 협업실");
    m.set(401, "{}");
    assert!(ieum_connect::remote::push_interval(&m.origin, DOTS_KEY, Role::Dots, 600).is_err());
}

#[test]
fn commands_are_applied_and_acked() {
    let m = Mock::start();
    let r = rig("cmds");
    let mut rep = reporter(&r, &m.origin);

    // 일시 중지(전체) + 지금 확인(닷츠)
    m.set(200, r#"{"commands":[{"id":"c1","type":"pause"},{"id":"c2","type":"check_now","roles":["dots"]},{"id":"c9","type":"format_disk"}]}"#);
    assert_eq!(rep.report_once(), ReportOutcome::Sent(3));
    assert!(r.control.is_paused(Role::Dots) && r.control.is_paused(Role::Duet));
    assert!(r.control.take_check(Role::Dots));
    assert_eq!(r.state.snapshot().remote_paused, ["*"], "다시 시작해도 유지되게 저장");
    assert_eq!(rep.pending_acks(), ["c1", "c2", "c9"]);

    // 다음 보고: acked 전달, paused=true. 서버가 같은 명령을 다시 보내도 다시 실행하지 않음
    m.set(200, r#"{"commands":[{"id":"c3","type":"resume","roles":["dots"]},{"id":"c1","type":"pause"}]}"#);
    rep.report_once();
    let b = &m.seen()[1].body;
    assert_eq!(b["acked"], serde_json::json!(["c1", "c2", "c9"]));
    assert_eq!(b["paused"], true);
    assert!(!r.control.is_paused(Role::Dots), "c1은 다시 실행 안 됨");
    assert!(r.control.is_paused(Role::Duet));
    assert!(r.control.take_check(Role::Dots), "다시 시작 → 바로 확인");
    assert_eq!(rep.pending_acks(), ["c3", "c1"]);

    // 연결 해제(듀엣): 키 삭제·역할 비활성·알림
    m.set(200, r#"{"commands":[{"id":"c4","type":"disconnect","roles":["duet"]}]}"#);
    rep.report_once();
    assert_eq!(r.store.get(Role::Duet).unwrap(), None);
    assert_eq!(r.store.get_kind(Role::Duet, KeyKind::Mcp).unwrap(), None);
    assert_eq!(r.store.get(Role::Dots).unwrap().as_deref(), Some(DOTS_KEY), "다른 역할 키는 그대로");
    assert_eq!(r.control.halted(Role::Duet).as_deref(), Some(DISCONNECTED_BY_ROOM));
    let text = std::fs::read_to_string(&r.config).unwrap();
    assert!(text.starts_with("# 내 메모"));
    assert_eq!(parse_config(&text).unwrap().enabled_roles(), vec![Role::Dots]);
    let st = r.state.snapshot();
    assert_eq!(st.notice.as_deref(), Some(DISCONNECTED_BY_ROOM));
    assert_eq!(st.roles["duet"].stopped.as_deref(), Some(DISCONNECTED_BY_ROOM));
    // 해제된 역할 키는 보고에 쓰지 않음 (닷츠 키 사용)
    rep.report_once();
    assert_eq!(m.seen().last().unwrap().auth, format!("Bearer {DOTS_KEY}"));
    assert!(!log_text(&r.dir).contains("irp_"), "로그에 키 없음");
    let _ = std::fs::remove_dir_all(&r.dir);
}

#[test]
fn unsupported_server_disables_quietly() {
    for code in [404u16, 405] {
        let m = Mock::start();
        let r = rig(&format!("unsup{code}"));
        m.set(code, r#"{"error":"not found"}"#);
        let mut rep = reporter(&r, &m.origin);
        r.control.record_run(RunSummary::now(Role::Dots, RunOutcome::Ok, 1));
        assert_eq!(rep.report_once(), ReportOutcome::Unsupported);
        // 반복 실행에서도 더 보내지 않음
        let rep = reporter(&r, &m.origin);
        let sd = r.shutdown.clone();
        let h = std::thread::spawn(move || rep.run_loop());
        std::thread::sleep(Duration::from_millis(1500));
        r.control.mark_report_due();
        std::thread::sleep(Duration::from_millis(1200));
        sd.store(true, Ordering::SeqCst);
        h.join().unwrap();
        assert_eq!(m.seen().len(), 2, "첫 보고 1회씩만 (작업자 조회가 있어도 다시 안 보냄)");
        assert!(r.state.snapshot().roles.values().all(|s| s.stopped.is_none()), "역할은 그대로");
        assert!(log_text(&r.dir).contains("원격 관리를 지원하지 않아"));
        let _ = std::fs::remove_dir_all(&r.dir);
    }
}

#[test]
fn unauthorized_stops_role_and_backs_off() {
    let m = Mock::start();
    let r = rig("401");
    m.set(401, r#"{"error":"key"}"#);
    let rep = reporter(&r, &m.origin);
    let sd = r.shutdown.clone();
    let h = std::thread::spawn(move || rep.run_loop());
    // 유예(0.3초) 뒤 닷츠 중지, 그 뒤 백오프(60초)라 몇 초 동안 다시 보내지 않음
    std::thread::sleep(Duration::from_millis(2500));
    r.control.mark_report_due();
    std::thread::sleep(Duration::from_millis(1000));
    sd.store(true, Ordering::SeqCst);
    h.join().unwrap();
    assert_eq!(m.seen().len(), 1, "반복 요청 중단");
    assert_eq!(r.control.halted(Role::Dots).as_deref(), Some(DISCONNECTED_MSG));
    assert!(r.control.halted(Role::Duet).is_none(), "다른 역할은 그대로");
    let st = r.state.snapshot();
    assert_eq!(st.roles["dots"].stopped.as_deref(), Some(DISCONNECTED_MSG));
    assert_eq!(st.notice.as_deref(), Some(DISCONNECTED_MSG));
    assert_eq!(DISCONNECTED_MSG, "연결이 해제되었습니다 · '다시 연결'을 누르세요");
    assert!(!log_text(&r.dir).contains(DOTS_KEY));

    // 유예 안에 새 키가 저장되면(마법사 재연결) 중지하지 않음
    let m2 = Mock::start();
    let r2 = rig("401new");
    m2.set(401, "{}");
    let mut rep2 = reporter(&r2, &m2.origin);
    rep2.key_grace = Duration::from_secs(5);
    let store = r2.store.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(1200));
        store.set(Role::Dots, "irp_1111111111111111111122222222222222222222").unwrap();
    });
    let sd2 = r2.shutdown.clone();
    let h2 = std::thread::spawn(move || rep2.run_loop());
    std::thread::sleep(Duration::from_millis(2500));
    sd2.store(true, Ordering::SeqCst);
    h2.join().unwrap();
    assert!(r2.control.halted(Role::Dots).is_none());
    assert!(r2.state.snapshot().notice.is_none());
    let _ = std::fs::remove_dir_all(&r.dir);
    let _ = std::fs::remove_dir_all(&r2.dir);
}

#[test]
fn disconnect_ack_survives_restart() {
    let m = Mock::start();
    let r = rig("ackpersist");
    let mut rep = reporter(&r, &m.origin);
    // 전체 연결 해제: 키가 모두 지워져 이 실행에서는 acked를 보낼 수 없음
    m.set(200, r#"{"commands":[{"id":"c9","type":"disconnect"}]}"#);
    assert_eq!(rep.report_once(), ReportOutcome::Sent(1));
    assert_eq!(r.store.get(Role::Dots).unwrap(), None);
    assert_eq!(r.store.get(Role::Duet).unwrap(), None);
    assert_eq!(rep.report_once(), ReportOutcome::NoKey);
    drop(rep);
    let st = ieum_connect::state::read_state(&r.dir.join("state.json")).unwrap();
    assert_eq!(st.remote_acks, ["c9"], "처리 기록이 파일에 남음");
    assert_eq!(st.remote_seen, ["c9"]);

    // 마법사로 다시 연결 (새 키) → 새 보고 스레드 (다시 시작)
    let new_key = "irp_2222222222222222222233333333333333333333";
    r.store.set(Role::Dots, new_key).unwrap();
    let state = Arc::new(StateStore::load(r.dir.join("state.json")));
    let control = Arc::new(Control::default());
    let mut rep = Reporter::new(
        &m.origin,
        "0123456789abcdef0123456789abcdef".into(),
        vec![Role::Dots],
        BTreeMap::new(),
        r.store.clone(),
        state.clone(),
        Arc::new(Logger::new(r.dir.join("test.log"), 1 << 20, false)),
        control.clone(),
        r.shutdown.clone(),
        r.config.clone(),
    );
    // 서버가 acked를 받기 전 같은 명령을 다시 보내도 다시 실행하지 않음
    assert_eq!(rep.report_once(), ReportOutcome::Sent(1));
    let last = m.seen().last().unwrap().clone();
    assert_eq!(last.auth, format!("Bearer {new_key}"));
    assert_eq!(last.body["acked"], serde_json::json!(["c9"]), "첫 보고에 acked 전달");
    assert_eq!(r.store.get(Role::Dots).unwrap().as_deref(), Some(new_key), "새 키는 그대로");
    assert!(control.halted(Role::Dots).is_none());
    let _ = std::fs::remove_dir_all(&r.dir);
}

#[test]
fn forbidden_report_does_not_stop_role() {
    let m = Mock::start();
    let r = rig("403");
    m.set(403, r#"{"error":"blocked"}"#);
    let mut rep = reporter(&r, &m.origin);
    r.control.record_run(RunSummary::now(Role::Dots, RunOutcome::Ok, 3));
    assert_eq!(rep.report_once(), ReportOutcome::Failed("HTTP 403".into()));
    assert!(r.control.halted(Role::Dots).is_none() && r.control.halted(Role::Duet).is_none());
    assert_eq!(r.control.take_runs().len(), 1, "실행 요약은 다음 보고로 미룸");
    let st = r.state.snapshot();
    assert!(st.notice.is_none());
    assert!(st.roles.values().all(|s| s.stopped.is_none()));
    let _ = std::fs::remove_dir_all(&r.dir);
}

/// PC 창에서 연결 끊기: 끊을 역할 자신의 키로 알리고, 옛 협업실·통신 오류를 구분한다
#[test]
fn disconnect_tells_the_room_with_its_own_key() {
    use ieum_connect::remote::push_disconnect;
    let m = Mock::start();
    m.set(200, r#"{"ok":true}"#);
    assert_eq!(push_disconnect(&m.origin, DOTS_KEY, Role::Dots, "0123"), Ok(true));
    let seen = m.seen();
    assert_eq!(seen[0].path, "POST /api/v1/device/disconnect");
    assert_eq!(seen[0].auth, format!("Bearer {DOTS_KEY}"));
    assert_eq!(seen[0].body, serde_json::json!({"role": "dots", "device": "0123"}));
    m.set(401, "{}");
    assert_eq!(push_disconnect(&m.origin, DOTS_KEY, Role::Dots, "0123"), Ok(true), "이미 끊긴 키");
    m.set(404, "{}");
    assert_eq!(push_disconnect(&m.origin, DOTS_KEY, Role::Dots, "0123"), Ok(false), "옛 협업실");
    m.set(503, "{}");
    assert!(push_disconnect(&m.origin, DOTS_KEY, Role::Dots, "0123").is_err());
}
