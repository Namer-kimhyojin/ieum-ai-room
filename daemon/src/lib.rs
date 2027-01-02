//! ieum-connect: 이음 AI 협업실 통합 PC 연결 도구.
//!
//! 여섯 역할(pickle, duet, muse, dots, gemini, grok)에 같은 방식을 적용한다.
//! 역할마다 서버를 조회하고, 업무가 있을 때만 그 역할의 로컬 AI 에이전트 CLI를 한 번 실행한다.
//!
//! 기본 정책: 이음은 피클 중심 협업이며 기본은 REST API·각 앱 기본 기능으로 PC 없이 동작한다.
//! 이 PC 연결 도구는 편의를 위한 선택 사항이다.

pub mod agentfail;
pub mod api;
#[cfg(windows)]
pub mod bundle;
pub mod clis;
pub mod command;
pub mod config;
pub mod engine;
pub mod gate;
pub mod gui;
pub mod iconart;
pub mod install;
pub mod line;
pub mod lock;
pub mod logger;
pub mod mcpreg;
pub mod mcpstdio;
pub mod merge;
pub mod pair;
pub mod pictures;
pub mod policy;
pub mod prompt;
pub mod remote;
pub mod rolestate;
pub mod schedule;
pub mod secrets;
pub mod service;
pub mod setup;
pub mod state;
pub mod timefmt;
#[cfg(windows)]
pub mod tray;
pub mod trayinfo;
pub mod update;
pub mod worker;

pub use config::Role;

/// 에이전트 이름과 버전 (User-Agent 등에 사용)
pub const USER_AGENT: &str = concat!("ieum-connect/", env!("CARGO_PKG_VERSION"));

/// 짧은 요청에 쓰는 접속 설정. 연결은 전체 시간의 절반 안에 끝낸다.
/// ureq는 주소마다 남은 연결 시간의 절반을 쓰므로, 앞 주소가 답하지 않아도 다음 주소를 써 볼 시간이 남는다.
pub fn agent(seconds: u64) -> ureq::AgentBuilder {
    use std::time::Duration;
    ureq::AgentBuilder::new().timeout_connect(Duration::from_secs(seconds) / 2).timeout(Duration::from_secs(seconds)).user_agent(USER_AGENT)
}

/// 트레이 단일 실행 잠금 파일 이름 (설정 폴더 안)
pub fn tray_lock_file() -> &'static str {
    "ieum-connect-tray.lock"
}
