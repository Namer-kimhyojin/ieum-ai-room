//! ChatGPT Sites 문 시험: 127.0.0.1 가짜 사이트가 출입 열쇠 없는 요청을 문 앞에서 막는다.
//! 실제 자격 증명 저장소·운영 서버는 건드리지 않는다 (gate::remember는 메모리에만 둔다).
use ieum_connect::api::{Client, Endpoint, PollError};
use ieum_connect::config::Role;
use ieum_connect::gate;
use ieum_connect::pair::{PairClient, StartRequest};
use ieum_connect::remote::{push_disconnect, push_interval};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::TcpListener;
use std::sync::{Arc, Mutex};

const KEY: &str = "site-key-0123456789";
const ROOM: &str = "irp_0123456789abcdef0123456789abcdef01234567";
type Seen = Arc<Mutex<Vec<(String, HashMap<String, String>)>>>;

/// 열쇠가 맞으면 협업실(room), 아니면 로그인 화면으로 돌려보내는 가짜 사이트
fn site(gate_status: u16, room: fn(&str) -> (u16, String)) -> (String, Seen) {
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", l.local_addr().unwrap());
    let seen: Seen = Arc::default();
    let s2 = seen.clone();
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let mut r = BufReader::new(s.try_clone().unwrap());
            let mut first = String::new();
            if r.read_line(&mut first).unwrap_or(0) == 0 {
                continue;
            }
            let mut h = HashMap::new();
            loop {
                let mut line = String::new();
                if r.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                    break;
                }
                if let Some((k, v)) = line.split_once(':') {
                    h.insert(k.to_ascii_lowercase(), v.trim().to_string());
                }
            }
            let mut body = vec![0; h.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0)];
            let _ = r.read_exact(&mut body);
            let path = first.split(' ').nth(1).unwrap_or("").to_string();
            let ok = h.get("oai-sites-authorization").map(String::as_str) == Some(&format!("Bearer {KEY}"));
            let (code, extra, text) = if ok {
                let (c, b) = room(&path);
                (c, "X-Ieum: 1\r\nContent-Type: application/json", b)
            } else {
                (gate_status, "Location: https://login.example.invalid/\r\nContent-Type: text/html", "<html>sign in</html>".into())
            };
            s2.lock().unwrap().push((path, h));
            let _ = write!(&s, "HTTP/1.1 {code} X\r\n{extra}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{text}", text.len());
        }
    });
    (origin, seen)
}

fn room(path: &str) -> (u16, String) {
    match path {
        "/api/v1/dots/check" => (200, r#"{"role":"dots","needs_attention":false,"next":null,"revision":"r"}"#.into()),
        "/api/v1/device/interval" | "/api/v1/device/disconnect" | "/connect/version" => (200, "{}".into()),
        "/api/v1/pair/start" => (400, r#"{"error":"역할을 확인하세요."}"#.into()),
        _ => (404, "{}".into()),
    }
}

#[test]
fn every_request_carries_the_site_key_beside_the_room_key() {
    let (o, seen) = site(302, room);
    gate::remember(&o, KEY);
    gate::check(&o).unwrap();
    Client::new(&o).fetch(Role::Dots, Endpoint::Check, ROOM).unwrap();
    assert!(push_interval(&o, ROOM, Role::Dots, 300).unwrap());
    assert!(push_disconnect(&o, ROOM, Role::Dots, "device").unwrap());
    let e = PairClient::new(&o).start(&StartRequest { roles: vec![Role::Dots], mcp: true, host: "PC".into() }).unwrap_err();
    assert!(e.contains("역할을 확인하세요"), "협업실의 답은 그대로: {e}");
    let seen = seen.lock().unwrap();
    assert_eq!(seen.len(), 5);
    for (path, h) in seen.iter() {
        assert_eq!(h["oai-sites-authorization"], format!("Bearer {KEY}"), "{path}");
        assert!(h.get("authorization").is_none_or(|a| a == &format!("Bearer {ROOM}")), "협업실 키 자리는 그대로");
    }
    assert!(!seen[0].1.contains_key("authorization"), "문 확인에는 협업실 키를 보내지 않음");
}

#[test]
fn wrong_site_key_is_not_mistaken_for_a_revoked_room_key() {
    // 문이 어떤 상태로 막아도(302·401·403·404) 협업실 키가 끊긴 것으로 보고 멈추지 않는다
    for code in [302, 401, 403, 404, 200] {
        let (o, _) = site(code, room);
        gate::remember(&o, "wrong-key-0123456789");
        let e = Client::new(&o).fetch(Role::Dots, Endpoint::Check, ROOM).unwrap_err();
        assert!(matches!(e, PollError::Gate), "{code}: {e}");
        assert!(!e.is_fatal() && e.to_string().starts_with(gate::BLOCKED_PREFIX));
        assert!(gate::check(&o).unwrap_err().starts_with(gate::BLOCKED_PREFIX));
        for r in [push_interval(&o, ROOM, Role::Dots, 300), push_disconnect(&o, ROOM, Role::Dots, "d")] {
            assert!(r.unwrap_err().contains(gate::BLOCKED_PREFIX), "{code}");
        }
        let e = PairClient::new(&o).start(&StartRequest { roles: vec![Role::Dots], mcp: false, host: "PC".into() }).unwrap_err();
        assert!(e.contains(gate::BLOCKED_PREFIX), "{code}: {e}");
    }
}

#[test]
fn ordinary_rooms_never_see_the_header() {
    let (o, seen) = site(200, room);
    let _ = Client::new(&o).fetch(Role::Dots, Endpoint::Check, ROOM);
    assert!(!seen.lock().unwrap()[0].1.contains_key("oai-sites-authorization"));
}

#[test]
fn new_key_is_saved_only_after_it_opens_the_door() {
    #[derive(Default)]
    struct Mem(Mutex<HashMap<String, String>>);
    impl gate::Slots for Mem {
        fn read(&self, n: &str) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().get(n).cloned())
        }
        fn write(&self, n: &str, v: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(n.into(), v.into());
            Ok(())
        }
        fn remove(&self, n: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(n);
            Ok(())
        }
    }
    let (o, _) = site(401, room);
    let m = Mem::default();
    gate::save_checked(&m, &o, KEY).unwrap();
    assert_eq!(gate::get(&m, &o).unwrap().as_deref(), Some(KEY));
    let e = gate::save_checked(&m, &o, "wrong-key-0123456789").unwrap_err();
    assert!(e.contains("들어갈 수 없습니다") && !e.contains("wrong-key"), "{e}");
    assert_eq!(gate::get(&m, &o).unwrap().as_deref(), Some(KEY), "맞던 열쇠는 그대로");
}

/// 콘솔 마법사: 열쇠가 없으면 물어서 확인·저장하고, 물을 수 없으면 이유를 말하고 멈춘다
#[test]
fn wizard_asks_for_the_site_key_before_anything_else() {
    use ieum_connect::install::InstallHooks;
    use ieum_connect::secrets::MemoryStore;
    use ieum_connect::setup::{run_setup, Io, SetupEnv, SetupOptions};
    #[derive(Default)]
    struct Mem(Mutex<HashMap<String, String>>);
    impl gate::Slots for Mem {
        fn read(&self, n: &str) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().get(n).cloned())
        }
        fn write(&self, n: &str, v: &str) -> Result<(), String> {
            self.0.lock().unwrap().insert(n.into(), v.into());
            Ok(())
        }
        fn remove(&self, n: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(n);
            Ok(())
        }
    }
    let dir = std::env::temp_dir().join(format!("ieum-connect-site-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let (store, slots) = (MemoryStore::new(), Mem::default());
    let go = |origin: &str, ask: &dyn Fn() -> Option<String>| {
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
            open_url: &|_| {},
            autostart: &ok,
            start_tray: &ok,
            pair_wait: None,
            install: InstallHooks { live: false, progress: None, node_dirs: vec![], open_login: &|_, _| Err("시험".into()), has_env: &|_| false },
            ask_site_key: ask,
            site_slots: &slots,
            events: &|_| {},
            cancelled: &|| false,
        };
        let opts = SetupOptions {
            config_path: dir.join("config.toml"),
            origin: Some(origin.into()),
            roles: Some(vec![Role::Dots]),
            yes: true,
            open_login: false,
            skip_autostart: true,
            cli: Default::default(),
        };
        let (mut out, mut input) = (Vec::new(), std::io::empty());
        let r = run_setup(&opts, &env, &mut Io { out: &mut out, input: &mut input });
        (r.map(|_| ()), String::from_utf8(out).unwrap())
    };
    let (o, _) = site(302, room);
    gate::remember(&o, "wrong-key-0123456789");
    let (r, out) = go(&o, &|| None);
    assert!(r.unwrap_err().starts_with(gate::BLOCKED_PREFIX));
    assert!(out.contains("bypass token") && out.contains(&o) && !out.contains("②"), "{out}");
    gate::remember(&o, "wrong-key-0123456789");
    let (_, out) = go(&o, &|| Some(format!("Bearer {KEY}")));
    assert!(out.contains("사이트 출입 열쇠를 저장했습니다") && out.contains("②") && !out.contains(KEY), "{out}");
    assert_eq!(gate::get(&slots, &o).unwrap().as_deref(), Some(KEY));
    let _ = std::fs::remove_dir_all(&dir);
}
