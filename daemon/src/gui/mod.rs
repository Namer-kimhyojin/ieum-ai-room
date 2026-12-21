//! 창 화면(설치 창·상태 창). 화면 자료(model)와 메시지(bridge)는 모든 OS에서 시험하고,
//! 실제 창(window)은 Windows에서만 만든다.
pub mod model;

macro_rules! page {
    ($title:literal, $body:literal, $js:literal) => {
        concat!(
            "<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><title>",
            $title,
            "</title><style>",
            include_str!("ui/style.css"),
            "</style></head><body>",
            include_str!($body),
            "<script>",
            include_str!("ui/app.js"),
            include_str!($js),
            "</script></body></html>"
        )
    };
}

/// 설치 창 (① 비서 고르기 ② 협업실 승인 ③ 완료)
pub const SETUP_HTML: &str = page!("이음 PC 연결 도구 · 설치", "ui/setup.html", "ui/setup.js");
/// 상태 창
pub const STATUS_HTML: &str = page!("이음 PC 연결 도구", "ui/status.html", "ui/status.js");
pub mod bridge;
pub mod manage;
pub mod notify;
pub mod setup_flow;
#[cfg(windows)]
pub mod window;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_are_self_contained() {
        for page in [SETUP_HTML, STATUS_HTML] {
            assert!(page.starts_with("<!doctype html>"));
            assert!(page.contains("window.ieum"));
            // 외부 파일·주소를 불러오지 않고, 인라인 style 속성도 쓰지 않는다
            assert!(!page.contains("src=\"http") && !page.contains("href=\"http") && !page.contains(" style=\""), "외부 참조");
        }
        assert!(SETUP_HTML.contains("① 비서 고르기") && SETUP_HTML.contains("ieum.on('event'"));
        assert!(STATUS_HTML.contains("지금 확인") && STATUS_HTML.contains("ieum.on('status'"));
    }
}
