//! 이음 PC 연결 도구 트레이 (Windows 전용, 콘솔 창 없음).
//! 로그온 시 자동 실행되며 `ieum-connect run`과 같은 조회·실행을 이 프로세스 안에서 한다.
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    std::process::exit(ieum_connect::tray::main());
}

#[cfg(not(windows))]
fn main() {
    eprintln!("트레이는 Windows에서만 지원합니다. 대신 'ieum-connect run'을 쓰세요.");
    std::process::exit(2);
}
