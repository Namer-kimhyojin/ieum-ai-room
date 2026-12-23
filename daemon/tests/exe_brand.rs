//! 실행 파일 자체에 이음 아이콘과 이름이 들어 있는지. 없으면 작업 표시줄에 Windows 기본 그림이 나온다.
#![cfg(windows)]
use windows_sys::Win32::UI::Shell::ExtractIconExW;

#[test]
fn both_programs_carry_icon_and_name() {
    for exe in [env!("CARGO_BIN_EXE_ieum-connect"), env!("CARGO_BIN_EXE_ieum-connect-tray")] {
        let path: Vec<u16> = exe.encode_utf16().chain([0]).collect();
        // SAFETY: 0으로 끝나는 경로, 개수만 묻는다.
        let n = unsafe { ExtractIconExW(path.as_ptr(), -1, std::ptr::null_mut(), std::ptr::null_mut(), 0) };
        assert_eq!(n, 1, "{exe} 아이콘");
        let bytes = std::fs::read(exe).unwrap();
        let name: Vec<u8> = "이음 PC 연결 도구\0".encode_utf16().flat_map(u16::to_le_bytes).collect();
        assert!(bytes.windows(name.len()).any(|w| w == name), "{exe} 이름");
        // 설치 프로그램과 설치 명령이 이 값으로 더 새 버전인지 가린다
        assert_eq!(ieum_connect::bundle::file_version(exe.as_ref()), ieum_connect::update::parse(env!("CARGO_PKG_VERSION")), "{exe} 버전");
    }
}
