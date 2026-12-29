//! 잠자는 연결 · 끝에서 끝까지 (평소엔 건너뜀).
//! 내 PC에서 띄운 연습용 협업실(wrangler dev)에 진짜 선을 걸고, 업무를 만들면 몇 초 안에 깨어나는지 본다.
//!   IEUM_LINE_ORIGIN=http://127.0.0.1:8799 cargo test --test line_live -- --ignored --nocapture
//! 연습용 협업실은 로그인 대신 소유자 표시 헤더를 믿는다(개발용 빌드). 운영 주소에는 쓰지 않는다.

use ieum_connect::api::{Client, Endpoint};
use ieum_connect::config::Role;
use ieum_connect::line::Line;
use ieum_connect::logger::Logger;
use ieum_connect::remote::Control;
use ieum_connect::secrets::MemoryStore;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

const DEVICE: &str = "0123456789abcdef0123456789abcdef";

fn owner(origin: &str, path: &str, body: Value) -> Value {
    let r = ureq::post(&format!("{origin}{path}"))
        .set("oai-authenticated-user-id", "e2e-owner")
        .set("Origin", origin)
        .set("Content-Type", "application/json")
        .send_string(&body.to_string());
    match r {
        Ok(r) => serde_json::from_str(&r.into_string().unwrap()).unwrap(),
        Err(ureq::Error::Status(c, r)) => panic!("{path} → HTTP {c} {}", r.into_string().unwrap_or_default()),
        Err(e) => panic!("{path} → {e}"),
    }
}

fn until(what: &str, secs: u64, mut ok: impl FnMut() -> bool) -> Duration {
    let start = Instant::now();
    while !ok() {
        assert!(start.elapsed() < Duration::from_secs(secs), "기다렸지만 일어나지 않음: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
    start.elapsed()
}

fn request_id(n: u32) -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();
    format!("{:08x}-{:04x}-4{:03x}-8{:03x}-{:012x}", (t >> 32) as u32, n & 0xffff, n & 0xfff, (t >> 8) as u32 & 0xfff, t as u64 & 0xffff_ffff_ffff)
}

#[test]
#[ignore]
fn a_new_job_wakes_the_pc_within_seconds() {
    let Ok(origin) = std::env::var("IEUM_LINE_ORIGIN") else { return };
    assert!(origin.starts_with("http://127.0.0.1:") || origin.starts_with("http://localhost:"), "연습용 주소에만 씁니다");
    // 연습용 저장소는 비어 있어야 한다(듀엣 조회 키가 아직 없음)
    let key = owner(&origin, "/api/rest", json!({"action": "issue", "role": "duet", "revision": null}))["token"].as_str().unwrap().to_string();
    owner(&origin, "/api/runnerset", json!({"role": "duet", "runner": "pc", "pc_interval": 600}));

    let dir = std::env::temp_dir().join(format!("ieum-line-live-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let control = Arc::new(Control::default());
    let shutdown = Arc::new(AtomicBool::new(false));
    let line = Line {
        origin: origin.clone(),
        device: DEVICE.into(),
        roles: vec![Role::Duet],
        secrets: Arc::new(MemoryStore::with(Role::Duet, &key)),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1024 * 1024, false)),
        control: control.clone(),
        shutdown: shutdown.clone(),
    };
    let t = std::thread::spawn(move || line.run_loop());
    let took = until("선 켜짐", 15, || control.line_on());
    println!("선이 걸리기까지 {} ms", took.as_millis());
    until("붙은 직후 확인", 5, || control.take_check(Role::Duet));

    // 선을 건 채 조회: 협업실이 30분 간격을 알려 주고, 화면 자료에도 선이 붙은 것으로 나온다
    let client = Client::new(&origin);
    let lined = client.fetch_lined(Role::Duet, Endpoint::Poll, &key, true).unwrap();
    assert_eq!((lined.poll_after_seconds, lined.line_seconds), (Some(600), Some(1800)));
    let view = owner(&origin, "/api/autorun", json!({}));
    assert_eq!(view["runners"]["duet"]["pc_line"], json!(true), "{}", view["runners"]["duet"]);
    println!("협업실 화면 문구: {}", view["roles"]["duet"]["note"].as_str().unwrap_or(""));

    // 업무를 만든다 → 선으로 알림이 와서 듀엣이 깨어난다
    let made = Instant::now();
    let job = owner(&origin, "/api/jobs", json!({"request_id": request_id(1), "title": "잠자는 연결 시험", "source": "가상 자료", "roles": ["duet"], "dispatch": true}));
    assert!(job["id"].as_u64().is_some(), "{job}");
    until("업무 알림으로 깨어남", 10, || control.take_check(Role::Duet));
    println!("업무를 만든 뒤 PC가 깨어나기까지 {} ms", made.elapsed().as_millis());
    // 깨어난 PC가 조회하면 실제로 할 일이 있다
    let work = client.fetch_lined(Role::Duet, Endpoint::Poll, &key, true).unwrap();
    assert!(work.needs_attention, "{work:?}");

    // 선 없이 조회하면 곧바로 정한 간격으로 돌아간다
    let plain = client.fetch_lined(Role::Duet, Endpoint::Poll, &key, false).unwrap();
    assert_eq!(plain.line_seconds, None);
    assert_eq!(owner(&origin, "/api/autorun", json!({}))["runners"]["duet"]["pc_line"], json!(false));

    shutdown.store(true, Ordering::SeqCst);
    t.join().unwrap();
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(log.contains("잠자는 연결 켜짐") && log.contains("새 일 알림 · 듀엣"), "{log}");
    let _ = std::fs::remove_dir_all(&dir);
}

/// 보안 연결(wss)로 실제 협업실까지 닿는가 (평소엔 건너뜀). 선 자리가 없는 버전의 협업실은 404로 답한다.
///   IEUM_LINE_TLS_ORIGIN=https://내-협업실 cargo test --test line_live tls -- --ignored --nocapture
/// 가짜 키만 보낸다. 그 경로가 없는 협업실은 키를 보지 않고 404로 답한다.
#[test]
#[ignore]
fn tls_reaches_a_room_that_has_no_line_yet() {
    let Ok(origin) = std::env::var("IEUM_LINE_TLS_ORIGIN") else { return };
    assert!(origin.starts_with("https://"));
    let dir = std::env::temp_dir().join(format!("ieum-line-tls-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let control = Arc::new(Control::default());
    let shutdown = Arc::new(AtomicBool::new(false));
    let line = Line {
        origin,
        device: DEVICE.into(),
        roles: vec![Role::Duet],
        secrets: Arc::new(MemoryStore::with(Role::Duet, "irp_0000000000000000000000000000000000000000")),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1024 * 1024, false)),
        control: control.clone(),
        shutdown: shutdown.clone(),
    };
    let t = std::thread::spawn(move || line.run_loop());
    let took = until("협업실의 답", 30, || std::fs::read_to_string(dir.join("test.log")).unwrap_or_default().contains("잠자는 연결"));
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    println!("보안 연결로 답을 받기까지 {} ms · {}", took.as_millis(), log.lines().last().unwrap_or("").split("] ").last().unwrap_or(""));
    assert!(log.contains("잠자는 연결이 없어"), "{log}");
    assert!(!control.line_on());
    shutdown.store(true, Ordering::SeqCst);
    t.join().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}

/// 조용한 선이 끊기지 않는가 (평소엔 건너뜀). 2분 넘게 신호가 없어도 핑·퐁으로 살아 있고, 그 뒤 온 업무 알림에 깨어난다.
#[test]
#[ignore]
fn a_quiet_line_stays_up_and_still_wakes() {
    let Ok(origin) = std::env::var("IEUM_LINE_ORIGIN") else { return };
    assert!(origin.starts_with("http://127.0.0.1:") || origin.starts_with("http://localhost:"), "연습용 주소에만 씁니다");
    let key = owner(&origin, "/api/rest", json!({"action": "issue", "role": "muse", "revision": null}))["token"].as_str().unwrap().to_string();
    let dir = std::env::temp_dir().join(format!("ieum-line-quiet-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let control = Arc::new(Control::default());
    let shutdown = Arc::new(AtomicBool::new(false));
    let line = Line {
        origin: origin.clone(),
        device: DEVICE.into(),
        roles: vec![Role::Muse],
        secrets: Arc::new(MemoryStore::with(Role::Muse, &key)),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1024 * 1024, false)),
        control: control.clone(),
        shutdown: shutdown.clone(),
    };
    let t = std::thread::spawn(move || line.run_loop());
    until("선 켜짐", 15, || control.line_on());
    until("붙은 직후 확인", 5, || control.take_check(Role::Muse));
    // 답이 없으면 110초에 끊긴 것으로 본다. 그보다 오래 조용히 둔다
    std::thread::sleep(Duration::from_secs(135));
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(control.line_on() && !log.contains("끊김"), "{log}");
    let made = Instant::now();
    owner(&origin, "/api/jobs", json!({"request_id": request_id(2), "title": "조용한 선 시험", "source": "가상 자료", "roles": ["muse"], "dispatch": true}));
    until("업무 알림으로 깨어남", 10, || control.take_check(Role::Muse));
    println!("135초 조용한 뒤 업무를 만들고 깨어나기까지 {} ms", made.elapsed().as_millis());
    shutdown.store(true, Ordering::SeqCst);
    t.join().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}
