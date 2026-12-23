//! 더블클릭 설치 프로그램. 앞서 만든 두 실행 파일을 담으므로 배포할 때만 만든다:
//!   cargo build --release  →  cargo build --release --features bundle --bin ieum-connect-setup
#![cfg_attr(windows, windows_subsystem = "windows")]

const FILES: [(&str, &[u8]); 2] = [
    ("ieum-connect.exe", include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/target/release/ieum-connect.exe"))),
    ("ieum-connect-tray.exe", include_bytes!(concat!(env!("CARGO_MANIFEST_DIR"), "/target/release/ieum-connect-tray.exe"))),
];

fn main() {
    if let Err(e) = ieum_connect::bundle::install(&FILES) {
        ieum_connect::bundle::say(&format!("설치하지 못했습니다.\n\n{e}"));
        std::process::exit(1);
    }
}
