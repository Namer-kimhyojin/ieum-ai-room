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
            include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../ui/qr.js")),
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
        // 제목 표시줄은 화면 안에: 끌기·최소화·닫기를 창 명령으로 보낸다
        for page in [SETUP_HTML, STATUS_HTML] {
            assert!(page.contains("class=\"titlebar\"") || page.contains("'titlebar'"), "제목 표시줄");
            assert!(page.contains("cmd: 'window', act: 'drag'") && page.contains("winButton('minimize'") && page.contains("winButton('close'"));
        }
        // 설치 창은 비서 하나를 고르는 카드로 시작하고, 끝나면 다른 비서를 더할 수 있다
        assert!(SETUP_HTML.contains("어떤 비서를 연결할까요?") && SETUP_HTML.contains("비서 더 연결하기") && SETUP_HTML.contains("pickOnly"));
        // 비서를 맡은 것·다른 곳에서 실행·안 쓰는 것으로 나눠 보여 주고, 처음이면 안내부터
        assert!(STATUS_HTML.contains("id=\"welcome\"") && STATUS_HTML.contains("id=\"elsewhere\"") && STATUS_HTML.contains("id=\"unused\""));
    }
}
