//! 주소가 여럿인 서버(GitHub Pages는 4개)에서 앞 주소가 답하지 않아도 다음 주소로 넘어가는지 (외부 접속 없음).
//! 2026-12-23: 4개 중 2개가 응답하지 않아 업데이트 확인이 15초 뒤 'timed out reading response'로 실패했다.
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener};
use std::time::{Duration, Instant};

#[test]
fn skips_addresses_that_do_not_answer() {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let good = server.local_addr().unwrap();
    std::thread::spawn(move || {
        for s in server.incoming() {
            let mut s = s.unwrap();
            let _ = s.read(&mut [0; 1024]);
            let _ = s.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok");
        }
    });
    // 문서용으로 비워 둔 주소라 아무도 답하지 않는다
    let dead: [SocketAddr; 2] = ["192.0.2.1:9".parse().unwrap(), "198.51.100.1:9".parse().unwrap()];
    let agent = ieum_connect::agent(15).resolver(move |_: &str| Ok(vec![dead[0], dead[1], good])).build();
    let t = Instant::now();
    let body = agent.get("http://ieum.test/").call().map(|r| r.into_string().unwrap());
    assert_eq!(body.map_err(|e| e.to_string()).as_deref(), Ok("ok"));
    assert!(t.elapsed() < Duration::from_secs(10), "{:?}", t.elapsed());
}
