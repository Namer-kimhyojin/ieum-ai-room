//! 그림 나르기 통합 시험: 127.0.0.1의 가짜 이음 서버 + 실제 Edge(있을 때만). 운영 서버와 실제 키는 쓰지 않는다.
#![cfg(windows)]

use ieum_connect::command::ChildOutcome;
use ieum_connect::config::Role;
use ieum_connect::pictures;
use image::GenericImageView;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime};

type Log = Arc<Mutex<Vec<(String, String, Vec<u8>)>>>;

/// GET이면 cells를, POST면 200을 준다. (첫 줄, 인증 줄, 본문)을 적어 둔다.
fn server(status: u16, cells: &'static str) -> (String, Log) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let log: Log = Arc::default();
    let kept = log.clone();
    std::thread::spawn(move || {
        for s in listener.incoming().flatten() {
            let mut r = BufReader::new(s.try_clone().unwrap());
            let (mut first, mut auth, mut size) = (String::new(), String::new(), 0usize);
            r.read_line(&mut first).unwrap();
            loop {
                let mut l = String::new();
                r.read_line(&mut l).unwrap();
                let low = l.to_ascii_lowercase();
                if low.starts_with("authorization:") {
                    auth = l.trim().to_string();
                }
                if let Some(n) = low.strip_prefix("content-length:") {
                    size = n.trim().parse().unwrap();
                }
                if l.trim().is_empty() {
                    break;
                }
            }
            let mut body = vec![0; size];
            r.read_exact(&mut body).unwrap();
            let text = if first.starts_with("GET") { cells } else { "{\"ok\":true}" };
            kept.lock().unwrap().push((first.trim().to_string(), auth, body));
            let mut s = s;
            let _ = write!(s, "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
        }
    });
    (origin, log)
}

fn answer(stdout: &str) -> ChildOutcome {
    ChildOutcome { exit_code: Some(0), success: true, timed_out: false, interrupted: false, elapsed: Duration::ZERO, stdout: stdout.into(), stderr: String::new() }
}

#[test]
fn html_card_becomes_a_photo_and_cannot_read_this_pc() {
    if pictures::edge().is_none() {
        return;
    }
    // 이 PC의 그림을 몰래 넣으려는 카드: 막혀서 바탕색만 남아야 한다
    let dir = std::env::temp_dir().join(format!("ieum-pictures-it-{}", pictures::tag()));
    std::fs::create_dir_all(&dir).unwrap();
    image::RgbImage::from_pixel(600, 600, image::Rgb([255, 0, 0])).save(dir.join("secret.png")).unwrap();
    let url = format!("file:///{}", dir.join("secret.png").display().to_string().replace('\\', "/"));
    let (origin, log) = server(200, r#"{"role":"duet","pictures":[{"id":41,"job":30,"cut":1}]}"#);
    let text = format!(
        "제출했습니다.\n```html\n<title>41</title><style>@import url({url});body{{background:#1040c0 url({url})}}</style><body onload=\"document.body.style.background='#00ff00'\"><img src=\"{url}\" style=\"position:absolute;left:0;top:0;width:600px;height:600px\">\
<script>document.body.style.background='#00ff00'</script><p style=\"position:absolute;top:900px;color:#fff;font-size:90px\">메일 정리</p><div style=\"position:absolute;left:0;top:1300px;width:1080px;height:50px;background:#ffc000\"></div></body>\n```"
    );
    let lines = pictures::carry(&origin, Role::Duet, 30, "ieum_test", None, &answer(&text), "ab12", SystemTime::now());
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(lines.len() == 1 && lines[0].starts_with("그림 올림"), "{lines:?}");
    let log = log.lock().unwrap();
    assert_eq!(log[0].0, "GET /api/v1/files/upload HTTP/1.1");
    assert_eq!(log[1].0, "POST /api/v1/files/upload?deliverable=41&name=card-1.jpg HTTP/1.1");
    assert!(log.iter().all(|(_, auth, _)| auth.ends_with("Bearer ieum_test")));
    let card = image::load_from_memory(&log[1].2).unwrap();
    assert_eq!(card.dimensions(), (pictures::WIDTH, pictures::HEIGHT));
    let p = card.get_pixel(540, 300);
    assert!(p[0] < 60 && p[1] < 100 && p[2] > 150, "바탕색 그대로여야 한다: {p:?}");
    assert!((900..1050).any(|y| (0..400).any(|x| card.get_pixel(x, y)[0] > 200)), "한글 글자가 그려진다");
    for (x, y) in [(20, 1310), (540, 1345), (1070, 1345)] {
        let p = card.get_pixel(x, y);
        assert!(p[0] > 200 && p[1] > 150 && p[2] < 90, "맨 아래와 오른쪽 끝까지 잘리지 않는다: {x},{y} {p:?}");
    }
}

#[test]
fn old_room_or_pickle_or_no_cell_uploads_nothing() {
    let card = answer("```html\n<b>가</b>\n```");
    let (origin, log) = server(405, "{}");
    assert!(pictures::carry(&origin, Role::Duet, 30, "ieum_test", None, &card, "ab12", SystemTime::now()).is_empty());
    assert_eq!(log.lock().unwrap().len(), 1);
    let (origin, log) = server(200, r#"{"role":"duet","pictures":[]}"#);
    assert!(pictures::carry(&origin, Role::Duet, 30, "ieum_test", None, &card, "ab12", SystemTime::now()).is_empty());
    assert!(pictures::carry(&origin, Role::Pickle, 30, "ieum_test", None, &card, "ab12", SystemTime::now()).is_empty());
    assert!(pictures::carry(&origin, Role::Duet, 30, "ieum_test", None, &answer("글만"), "ab12", SystemTime::now()).is_empty());
    assert_eq!(log.lock().unwrap().len(), 1);
}
