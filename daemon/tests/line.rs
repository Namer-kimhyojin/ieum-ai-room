//! 잠자는 연결 시험: 127.0.0.1의 가짜 협업실에 선을 걸고, 신호가 오면 그 비서만 깨우는지 본다.
//! 실제 자격 증명 저장소와 운영 서버는 건드리지 않는다.

use ieum_connect::config::Role;
use ieum_connect::line::Line;
use ieum_connect::logger::Logger;
use ieum_connect::remote::Control;
use ieum_connect::secrets::MemoryStore;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tungstenite::handshake::server::{Request, Response};
use tungstenite::Message;

const TEST_KEY: &str = "irp_0123456789abcdef0123456789abcdef01234567";
const DEVICE: &str = "0123456789abcdef0123456789abcdef";

fn temp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ieum-line-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn line(origin: &str, dir: &std::path::Path, roles: &[Role]) -> (Line, Arc<Control>, Arc<AtomicBool>) {
    let control = Arc::new(Control::default());
    let shutdown = Arc::new(AtomicBool::new(false));
    let l = Line {
        origin: origin.to_string(),
        device: DEVICE.into(),
        roles: roles.to_vec(),
        secrets: Arc::new(MemoryStore::with(roles[0], TEST_KEY)),
        logger: Arc::new(Logger::new(dir.join("test.log"), 1024 * 1024, false)),
        control: control.clone(),
        shutdown: shutdown.clone(),
    };
    (l, control, shutdown)
}

fn until(what: &str, mut ok: impl FnMut() -> bool) {
    let end = Instant::now() + Duration::from_secs(10);
    while !ok() {
        assert!(Instant::now() < end, "기다렸지만 일어나지 않음: {what}");
        std::thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn work_signal_wakes_only_that_role_and_a_closed_line_falls_back() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let (seen_tx, seen_rx) = mpsc::channel::<(String, String, String, String)>();
    let (say_tx, say_rx) = mpsc::channel::<Option<&'static str>>();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut ws = tungstenite::accept_hdr(stream, |req: &Request, res: Response| {
            let h = |n: &str| req.headers().get(n).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
            let _ = seen_tx.send((req.uri().path().to_string(), h("authorization"), h("x-ieum-device"), h("user-agent")));
            Ok(res)
        })
        .unwrap();
        // None이 오면 선을 닫는다
        while let Ok(Some(text)) = say_rx.recv() {
            ws.send(Message::text(text)).unwrap();
        }
        let _ = ws.close(None);
        let _ = ws.flush();
    });
    let dir = temp_dir("work");
    let (l, control, shutdown) = line(&origin, &dir, &[Role::Dots, Role::Duet]);
    let t = std::thread::spawn(move || l.run_loop());

    let (path, auth, device, agent) = seen_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(path, "/api/v1/device/line");
    assert_eq!(auth, format!("Bearer {TEST_KEY}"));
    assert_eq!(device, DEVICE);
    assert!(agent.starts_with("ieum-connect/"), "{agent}");
    // 붙으면 선이 켜지고, 그사이 놓친 일이 없는지 맡은 비서를 한 번씩 확인시킨다
    until("선 켜짐", || control.line_on());
    until("붙은 직후 확인", || control.take_check(Role::Dots) && control.take_check(Role::Duet));
    assert!(!control.take_check(Role::Muse));

    // 듀엣 일 알림 → 듀엣만 깨운다. 이 PC가 맡지 않은 뮤즈는 깨우지 않는다
    say_tx.send(Some(r#"{"t":"work","roles":{"duet":1798500000,"muse":1798500000}}"#)).unwrap();
    until("듀엣 깨움", || control.take_check(Role::Duet));
    assert!(!control.take_check(Role::Dots) && !control.take_check(Role::Muse));
    // 같은 알림이 또 와도 다시 깨우지 않는다. 모르는 신호는 무시한다. 명령 알림은 상태 보고를 당긴다
    let _ = control.take_report_due();
    say_tx.send(Some(r#"{"t":"work","roles":{"duet":1798500000}}"#)).unwrap();
    say_tx.send(Some(r#"{"t":"run","cmd":"x"}"#)).unwrap();
    say_tx.send(Some(r#"{"t":"report"}"#)).unwrap();
    until("상태 보고 당김", || control.take_report_due());
    assert!(!control.take_check(Role::Duet));

    // 협업실이 선을 닫으면 선이 꺼진다 (정한 간격으로 돌아간다)
    say_tx.send(None).unwrap();
    until("선 꺼짐", || !control.line_on());
    let log = std::fs::read_to_string(dir.join("test.log")).unwrap();
    assert!(log.contains("잠자는 연결 켜짐") && log.contains("새 일 알림 · 듀엣") && log.contains("잠자는 연결 끊김"), "{log}");
    assert!(!log.contains(TEST_KEY), "기록에 키가 남으면 안 된다");

    shutdown.store(true, Ordering::SeqCst);
    t.join().unwrap();
    let _ = std::fs::remove_dir_all(&dir);
}

/// 선이 붙어 있는 채로 종료해도 곧 끝난다 (PC 도구를 끄거나 다시 시작할 때 붙잡지 않는다)
#[test]
fn shutdown_closes_an_open_line_quickly() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let (closed_tx, closed_rx) = mpsc::channel::<bool>();
    std::thread::spawn(move || {
        let (stream, _) = listener.accept().unwrap();
        let mut ws = tungstenite::accept(stream).unwrap();
        // 선을 열어 둔 채 PC가 닫기를 기다린다
        loop {
            match ws.read() {
                Ok(Message::Close(_)) | Err(_) => break,
                Ok(_) => {}
            }
        }
        let _ = closed_tx.send(true);
    });
    let dir = temp_dir("stop");
    let (l, control, shutdown) = line(&origin, &dir, &[Role::Dots]);
    let t = std::thread::spawn(move || l.run_loop());
    until("선 켜짐", || control.line_on());
    let at = Instant::now();
    shutdown.store(true, Ordering::SeqCst);
    t.join().unwrap();
    assert!(at.elapsed() < Duration::from_secs(3), "종료에 {:?} 걸림", at.elapsed());
    assert!(!control.line_on());
    assert!(closed_rx.recv_timeout(Duration::from_secs(5)).unwrap(), "협업실 쪽에도 닫혔다고 알린다");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn a_room_without_a_line_is_left_alone_and_polling_goes_on() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let (hit_tx, hit_rx) = mpsc::channel::<()>();
    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { continue };
            let mut buf = [0u8; 2048];
            let _ = stream.read(&mut buf);
            let body = r#"{"error":"경로를 확인하세요."}"#;
            let _ = write!(stream, "HTTP/1.1 404 Not Found\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
            let _ = hit_tx.send(());
        }
    });
    let dir = temp_dir("none");
    let (l, control, shutdown) = line(&origin, &dir, &[Role::Dots]);
    let t = std::thread::spawn(move || l.run_loop());
    hit_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    until("없다는 기록", || std::fs::read_to_string(dir.join("test.log")).unwrap_or_default().contains("잠자는 연결이 없어"));
    assert!(!control.line_on());
    assert!(!control.take_check(Role::Dots), "선이 없으면 따로 깨우지 않는다");
    // 12시간 뒤에나 다시 물어본다: 그사이 다시 걸지 않는다
    assert!(hit_rx.recv_timeout(Duration::from_millis(1500)).is_err());
    // 종료 신호에는 곧 끝난다
    let at = Instant::now();
    shutdown.store(true, Ordering::SeqCst);
    t.join().unwrap();
    assert!(at.elapsed() < Duration::from_secs(3));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn chatgpt_sites_rooms_are_never_dialed() {
    let dir = temp_dir("sites");
    let (l, control, _) = line("https://my-room.chatgpt.site", &dir, &[Role::Dots]);
    // 바로 끝난다 (네트워크를 쓰지 않음)
    l.run_loop();
    assert!(!control.line_on());
    let _ = std::fs::remove_dir_all(&dir);
}
