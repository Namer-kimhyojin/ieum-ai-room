//! 잠자는 연결(선). 협업실에 웹소켓 하나를 걸어 두고, "일 왔어요" 신호가 오면 그 비서를 바로 조회한다.
//! - 집 PC는 밖에서 먼저 부를 수 없다. 그래서 PC가 선을 걸고 협업실은 그 선으로 알리기만 한다.
//! - 선으로 오는 것은 비서 이름과 시각뿐이다. 업무 내용은 예전처럼 조회로 받는다.
//!   예) `{"t":"work","roles":{"duet":1798500000}}` → 듀엣을 바로 조회 · `{"t":"report"}` → 곧 상태 보고
//! - 선이 붙어 있는 동안은 협업실이 알려 준 간격(30분)으로만 확인한다. 선이 끊기면 정한 간격으로 돌아간다.
//! - 선 자리가 없는 협업실(옛 버전, ChatGPT Sites)은 404로 답한다. 그러면 12시간 뒤에 다시 물어본다.

use crate::config::Role;
use crate::gate;
use crate::logger::Logger;
use crate::remote::Control;
use crate::secrets::SecretStore;
use crate::worker::sleep_interruptible;
use std::collections::BTreeMap;
use std::io::ErrorKind;
use std::net::{TcpStream, ToSocketAddrs};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tungstenite::client::IntoClientRequest;
use tungstenite::http::HeaderValue;
use tungstenite::stream::MaybeTlsStream;
use tungstenite::{Error as WsError, HandshakeError, Message};

/// 살아 있는지 묻는 간격. 협업실은 이 물음에 선 자리를 깨우지 않고 답한다(요금에 들어가지 않음)
const PING_EVERY: Duration = Duration::from_secs(45);
/// 이 시간 동안 아무 답이 없으면 끊긴 것으로 본다
const DEAD_AFTER: Duration = Duration::from_secs(110);
/// 다시 걸기까지 기다리는 시간: 5초에서 시작해 실패할 때마다 두 배, 최대 5분
const RETRY_MIN: Duration = Duration::from_secs(5);
const RETRY_MAX: Duration = Duration::from_secs(300);
/// 이만큼 붙어 있었으면 멀쩡한 선이 끊긴 것으로 보고 곧 다시 건다
const STEADY_AFTER: Duration = Duration::from_secs(60);
/// 선 자리가 없는 협업실에 다시 물어보는 간격
const UNSUPPORTED_RETRY: Duration = Duration::from_secs(12 * 3600);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(20);
/// 선에서 한 번 기다리는 시간. 이 간격으로 종료 신호와 핑 차례를 본다
const READ_TICK: Duration = Duration::from_secs(1);
/// 협업실이 보낼 수 있는 신호의 최대 길이
const SIGNAL_MAX: usize = 2048;

/// 선을 거는 주소의 경로
pub const LINE_PATH: &str = "/api/v1/device/line";

/// 선으로 온 신호
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Signal {
    /// 비서별 가장 새 요청의 시각(초)
    Work(Vec<(Role, u64)>),
    /// 협업실이 PC에 명령을 보냄 → 곧 상태를 보고하고 받아 간다
    Report,
    /// 모르는 신호(새 버전의 협업실). 무시한다
    Unknown,
}

/// 신호 한 줄 읽기. 모르는 비서 이름과 이상한 값은 버린다
pub fn parse_signal(text: &str) -> Signal {
    if text.len() > SIGNAL_MAX {
        return Signal::Unknown;
    }
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return Signal::Unknown };
    match v.get("t").and_then(|t| t.as_str()) {
        Some("report") => Signal::Report,
        Some("work") => {
            let Some(roles) = v.get("roles").and_then(|r| r.as_object()) else { return Signal::Unknown };
            let work: Vec<(Role, u64)> = roles
                .iter()
                .filter_map(|(k, at)| Some((Role::parse(k).ok()?, at.as_u64().filter(|n| *n > 0)?)))
                .collect();
            if work.is_empty() {
                Signal::Unknown
            } else {
                Signal::Work(work)
            }
        }
        _ => Signal::Unknown,
    }
}

/// 협업실 주소 → 선 주소. 예) https://room.example → wss://room.example/api/v1/device/line
pub fn line_url(origin: &str) -> Option<String> {
    let o = origin.trim_end_matches('/');
    let (scheme, rest) = if let Some(r) = o.strip_prefix("https://") {
        ("wss", r)
    } else if let Some(r) = o.strip_prefix("http://") {
        ("ws", r)
    } else {
        return None;
    };
    (!rest.is_empty() && !rest.contains('/')).then(|| format!("{scheme}://{rest}{LINE_PATH}"))
}

/// 선 주소 → 연결할 곳 (호스트, 포트)
fn host_port(url: &str) -> Option<(String, u16)> {
    let (secure, rest) = match url.strip_prefix("wss://") {
        Some(r) => (true, r),
        None => (false, url.strip_prefix("ws://")?),
    };
    let authority = rest.split('/').next()?;
    let default = if secure { 443 } else { 80 };
    // [::1]:8787 같은 IPv6 주소
    if let Some(v6) = authority.strip_prefix('[') {
        let (host, tail) = v6.split_once(']')?;
        let port = match tail.strip_prefix(':') {
            Some(p) => p.parse().ok()?,
            None => default,
        };
        return Some((host.to_string(), port));
    }
    match authority.rsplit_once(':') {
        Some((h, p)) => Some((h.to_string(), p.parse().ok()?)),
        None => Some((authority.to_string(), default)),
    }
}

/// 이미 깨운 요청은 다시 깨우지 않는다. 협업실은 같은 요청을 여러 번 알릴 수 있다
#[derive(Debug, Default)]
pub struct Seen(BTreeMap<Role, u64>);

impl Seen {
    /// 이 PC가 맡은 비서 가운데, 전에 본 것보다 새 요청이 있는 비서
    pub fn fresh(&mut self, work: &[(Role, u64)], mine: &[Role]) -> Vec<Role> {
        let mut out = Vec::new();
        for &(role, at) in work {
            if !mine.contains(&role) || self.0.get(&role).is_some_and(|seen| *seen >= at) {
                continue;
            }
            self.0.insert(role, at);
            out.push(role);
        }
        out
    }
}

/// 다시 걸기까지 기다릴 시간과 그다음 차례의 시간. up: 붙어 있던 시간(못 붙었으면 None)
fn retry_wait(wait: Duration, up: Option<Duration>) -> (Duration, Duration) {
    let now = match up {
        Some(lasted) if lasted >= STEADY_AFTER => RETRY_MIN,
        _ => wait,
    };
    (now, (now * 2).min(RETRY_MAX))
}

/// 선 한 번이 끝난 까닭
#[derive(Debug, PartialEq, Eq)]
enum End {
    Shutdown,
    /// 협업실에 선 자리가 없음
    Unsupported,
    /// 끊김. up: 한 번은 붙었는가
    Lost { up: bool, why: String },
}

/// 걸 때 협업실이 거절한 답 → 까닭. 404·405·426·501은 선 자리가 없는 협업실이다
fn refused(status: u16) -> End {
    match status {
        404 | 405 | 426 | 501 => End::Unsupported,
        401 => End::Lost { up: false, why: "조회 키를 확인하지 못했습니다".into() },
        c => End::Lost { up: false, why: format!("HTTP {c}") },
    }
}

/// 잠자는 연결을 맡는 일꾼 (스레드 하나)
pub struct Line {
    pub origin: String,
    pub device: String,
    /// 이 PC가 맡은 비서
    pub roles: Vec<Role>,
    pub secrets: Arc<dyn SecretStore>,
    pub logger: Arc<Logger>,
    pub control: Arc<Control>,
    pub shutdown: Arc<AtomicBool>,
}

impl Line {
    fn log(&self, msg: &str) {
        self.logger.log("line", msg);
    }

    /// 선을 걸 때 쓸 조회 키 (멈춘 비서의 키는 쓰지 않는다)
    fn pick_key(&self) -> Option<String> {
        self.roles
            .iter()
            .filter(|r| self.control.halted(**r).is_none())
            .find_map(|&r| self.secrets.get(r).ok().flatten())
    }

    /// 끝날 때까지 선을 걸어 두고, 끊기면 다시 건다
    pub fn run_loop(self) {
        // ChatGPT Sites에는 선 자리가 없다. 문 앞에서 막히므로 걸어 보지도 않는다
        if gate::sites(&self.origin) {
            return;
        }
        let Some(url) = line_url(&self.origin) else { return };
        let mut seen = Seen::default();
        let mut wait = RETRY_MIN;
        let mut told_unsupported = false;
        loop {
            if self.shutdown.load(Ordering::SeqCst) {
                break;
            }
            let Some(key) = self.pick_key() else {
                if sleep_interruptible(Duration::from_secs(30), &self.shutdown) {
                    break;
                }
                continue;
            };
            let started = Instant::now();
            let end = self.session(&url, key, &mut seen);
            // 선이 없는 동안은 정한 간격으로 확인한다
            self.control.set_line(false);
            let pause = match end {
                End::Shutdown => break,
                End::Unsupported => {
                    if !told_unsupported {
                        self.log("이 협업실에는 잠자는 연결이 없어 정한 간격으로 확인합니다 (12시간 뒤 다시 확인)");
                        told_unsupported = true;
                    }
                    UNSUPPORTED_RETRY
                }
                End::Lost { up, why } => {
                    if up {
                        self.log(&format!("잠자는 연결 끊김 · {why} · 정한 간격으로 확인하며 다시 겁니다"));
                    }
                    let (now, next) = retry_wait(wait, up.then(|| started.elapsed()));
                    wait = next;
                    now
                }
            };
            if sleep_interruptible(pause, &self.shutdown) {
                break;
            }
        }
        self.control.set_line(false);
    }

    /// 선 한 번: 걸고, 끊기거나 종료할 때까지 신호를 받는다
    fn session(&self, url: &str, key: String, seen: &mut Seen) -> End {
        let lost = |why: String| End::Lost { up: false, why };
        let Some((host, port)) = host_port(url) else { return End::Unsupported };
        let addrs = match (host.as_str(), port).to_socket_addrs() {
            Ok(a) => a.collect::<Vec<_>>(),
            Err(e) => return lost(format!("주소를 찾지 못함: {}", e.kind())),
        };
        let Some(tcp) = addrs.iter().find_map(|a| TcpStream::connect_timeout(a, CONNECT_TIMEOUT).ok()) else {
            return lost("협업실에 닿지 못함".into());
        };
        let _ = tcp.set_nodelay(true);
        let _ = tcp.set_read_timeout(Some(HANDSHAKE_TIMEOUT));
        let _ = tcp.set_write_timeout(Some(HANDSHAKE_TIMEOUT));
        let Ok(mut req) = url.into_client_request() else { return End::Unsupported };
        {
            let auth = format!("Bearer {key}");
            drop(key);
            let Ok(mut auth) = HeaderValue::from_str(&auth) else { return lost("키 형식 오류".into()) };
            auth.set_sensitive(true);
            let h = req.headers_mut();
            h.insert("Authorization", auth);
            h.insert("User-Agent", HeaderValue::from_static(crate::USER_AGENT));
            if let Ok(d) = HeaderValue::from_str(&self.device) {
                h.insert("X-Ieum-Device", d);
            }
        }
        let mut ws = match tungstenite::client_tls(req, tcp) {
            Ok((ws, _)) => ws,
            Err(HandshakeError::Failure(WsError::Http(r))) => return refused(r.status().as_u16()),
            Err(HandshakeError::Failure(e)) => return lost(brief(&e)),
            Err(HandshakeError::Interrupted(_)) => return lost("협업실이 제때 답하지 않음".into()),
        };
        // 걸린 뒤에는 1초마다 깨어 종료 신호와 핑 차례를 본다.
        // 소켓을 복제해 바꾸면 Windows에서는 원래 소켓에 반영되지 않으므로 선이 쥔 소켓을 직접 바꾼다
        match ws.get_mut() {
            MaybeTlsStream::Plain(s) => {
                let _ = s.set_read_timeout(Some(READ_TICK));
            }
            MaybeTlsStream::Rustls(s) => {
                let _ = s.sock.set_read_timeout(Some(READ_TICK));
            }
            _ => {}
        }
        self.control.set_line(true);
        // 선이 없던 사이에 생긴 일을 놓치지 않게 한 번씩 확인한다. 이 조회로 협업실도 선이 붙은 것을 안다
        self.control.request_check(Some(&self.roles));
        self.log("잠자는 연결 켜짐 · 일이 생기면 바로 확인합니다");
        let up = |why: String| End::Lost { up: true, why };
        let mut last_ping = Instant::now();
        let mut last_frame = Instant::now();
        loop {
            if self.shutdown.load(Ordering::SeqCst) {
                let _ = ws.close(None);
                let _ = ws.flush();
                return End::Shutdown;
            }
            if last_frame.elapsed() >= DEAD_AFTER {
                return up("협업실이 답하지 않음".into());
            }
            if last_ping.elapsed() >= PING_EVERY {
                last_ping = Instant::now();
                if let Err(e) = ws.send(Message::Ping(Default::default())) {
                    return up(brief(&e));
                }
            }
            match ws.read() {
                Ok(Message::Text(text)) => {
                    last_frame = Instant::now();
                    match parse_signal(text.as_str()) {
                        Signal::Work(work) => {
                            let wake = seen.fresh(&work, &self.roles);
                            if !wake.is_empty() {
                                let names: Vec<&str> = wake.iter().map(|r| r.label()).collect();
                                self.log(&format!("새 일 알림 · {} · 바로 확인합니다", names.join(", ")));
                                self.control.request_check(Some(&wake));
                            }
                        }
                        Signal::Report => self.control.mark_report_due(),
                        Signal::Unknown => {}
                    }
                }
                Ok(Message::Close(_)) => return up("협업실이 선을 닫음".into()),
                Ok(_) => last_frame = Instant::now(),
                Err(WsError::Io(e)) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {}
                Err(e) => return up(brief(&e)),
            }
        }
    }
}

/// 기록에 남길 짧은 까닭 (주소·키가 들어갈 수 있는 긴 설명은 쓰지 않는다)
fn brief(e: &WsError) -> String {
    match e {
        WsError::ConnectionClosed | WsError::AlreadyClosed => "선이 닫힘".into(),
        WsError::Io(e) => format!("네트워크 오류: {}", e.kind()),
        WsError::Tls(_) => "보안 연결 오류".into(),
        WsError::Protocol(_) => "주고받는 형식 오류".into(),
        WsError::Capacity(_) => "너무 긴 신호".into(),
        WsError::Http(r) => format!("HTTP {}", r.status().as_u16()),
        _ => "연결 오류".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn work_signal_lists_roles_and_times() {
        assert_eq!(
            parse_signal(r#"{"t":"work","roles":{"duet":1798500000,"dots":1798500060}}"#),
            Signal::Work(vec![(Role::Duet, 1798500000), (Role::Dots, 1798500060)])
        );
    }

    #[test]
    fn report_signal() {
        assert_eq!(parse_signal(r#"{"t":"report"}"#), Signal::Report);
    }

    #[test]
    fn unknown_roles_and_bad_values_are_dropped() {
        assert_eq!(
            parse_signal(r#"{"t":"work","roles":{"owner":5,"duet":"지금","muse":-1,"grok":7}}"#),
            Signal::Work(vec![(Role::Grok, 7)])
        );
        assert_eq!(parse_signal(r#"{"t":"work","roles":{"owner":5}}"#), Signal::Unknown);
    }

    #[test]
    fn anything_else_is_unknown() {
        for text in ["", "일 왔어요", "[]", r#"{"t":"run","cmd":"x"}"#, r#"{"t":"work"}"#, r#"{"roles":{"duet":1}}"#] {
            assert_eq!(parse_signal(text), Signal::Unknown, "{text}");
        }
    }

    #[test]
    fn line_url_swaps_scheme_only() {
        assert_eq!(line_url("https://room.example").as_deref(), Some("wss://room.example/api/v1/device/line"));
        assert_eq!(line_url("https://room.example/").as_deref(), Some("wss://room.example/api/v1/device/line"));
        assert_eq!(line_url("http://127.0.0.1:8787").as_deref(), Some("ws://127.0.0.1:8787/api/v1/device/line"));
        assert_eq!(line_url("ftp://room.example"), None);
        assert_eq!(line_url("room.example"), None);
    }

    #[test]
    fn host_and_port_come_from_the_line_url() {
        assert_eq!(host_port("wss://room.example/api/v1/device/line"), Some(("room.example".into(), 443)));
        assert_eq!(host_port("ws://127.0.0.1:8787/api/v1/device/line"), Some(("127.0.0.1".into(), 8787)));
        assert_eq!(host_port("ws://[::1]:8787/x"), Some(("::1".into(), 8787)));
        assert_eq!(host_port("https://room.example"), None);
    }

    #[test]
    fn rooms_without_a_line_are_asked_again_much_later() {
        for code in [404, 405, 426, 501] {
            assert_eq!(refused(code), End::Unsupported, "{code}");
        }
        assert!(matches!(refused(401), End::Lost { up: false, .. }));
        assert!(matches!(refused(503), End::Lost { up: false, .. }));
    }

    #[test]
    fn retry_wait_resets_only_after_a_line_that_lasted() {
        let s = Duration::from_secs;
        // 못 붙었으면 두 배씩, 최대 5분
        assert_eq!(retry_wait(s(5), None), (s(5), s(10)));
        assert_eq!(retry_wait(s(160), None), (s(160), s(300)));
        assert_eq!(retry_wait(s(300), None), (s(300), s(300)));
        // 오래 붙어 있다 끊겼으면 5초부터 다시
        assert_eq!(retry_wait(s(300), Some(s(3600))), (s(5), s(10)));
        // 붙자마자 끊기기를 되풀이하면 줄이지 않는다 (5초마다 붙었다 끊겼다 하며 조회를 쏟아내지 않게)
        assert_eq!(retry_wait(s(40), Some(s(2))), (s(40), s(80)));
    }

    #[test]
    fn seen_wakes_only_my_roles_with_newer_work() {
        let mut seen = Seen::default();
        let mine = [Role::Duet, Role::Dots];
        // 처음 온 것은 깨운다. 이 PC가 맡지 않은 비서는 빼고
        assert_eq!(seen.fresh(&[(Role::Duet, 100), (Role::Muse, 100)], &mine), vec![Role::Duet]);
        // 같은 요청을 다시 알리면 깨우지 않는다
        assert_eq!(seen.fresh(&[(Role::Duet, 100)], &mine), Vec::<Role>::new());
        // 더 새 요청이 오면 깨운다
        assert_eq!(seen.fresh(&[(Role::Duet, 160), (Role::Dots, 90)], &mine), vec![Role::Duet, Role::Dots]);
        // 옛 시각으로 되돌아온 알림도 깨우지 않는다
        assert_eq!(seen.fresh(&[(Role::Duet, 120)], &mine), Vec::<Role>::new());
    }
}
