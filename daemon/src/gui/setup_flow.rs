//! 설치 창 흐름: 트레이 exe `--setup` 실행 해석, 뒤 스레드 설치 작업(취소 가능).
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

use crate::config::Role;

/// 트레이 exe 실행 방식
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TrayMode {
    /// 평소: 알림 영역 상주
    Normal,
    /// 설치 창 (`--setup [--origin 주소] [--role 비서]`). role이 있으면 그 비서만 고른 채로 연다
    Setup { origin: Option<String>, role: Option<Role> },
}

/// 트레이 exe 인자 해석 (`--config`는 따로 읽음)
pub fn tray_args(args: &[String]) -> TrayMode {
    if !args.iter().any(|a| a == "--setup") {
        return TrayMode::Normal;
    }
    let (mut origin, mut role) = (None, None);
    let mut it = args.iter();
    while let Some(a) = it.next() {
        if a == "--origin" {
            origin = it.next().cloned();
        } else if let Some(o) = a.strip_prefix("--origin=") {
            origin = Some(o.to_string());
        } else if a == "--role" {
            role = it.next().and_then(|r| Role::parse(r).ok());
        }
    }
    TrayMode::Setup { origin, role }
}

/// 설치 창을 닫은 뒤 트레이를 다시 띄울까: 창을 열 때 이미 설정이 있던 경우만
/// (설치 명령이 기존 트레이를 멈췄을 수 있음). 첫 설치 중에 닫으면 키 없는 트레이를 띄우지 않는다.
pub fn restart_tray_after_close(had_config_at_start: bool, has_config_now: bool) -> bool {
    had_config_at_start && has_config_now
}

/// 뒤 스레드 설치 작업. `cancel()` 하면 다음 단계 전·승인 대기 중에 멈춘다.
pub struct SetupJob {
    cancel: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl SetupJob {
    /// 작업 시작. prev가 있으면 취소하고 끝난 뒤에 시작한다(설정 파일을 함께 쓰지 않도록).
    pub fn spawn(prev: Option<SetupJob>, f: impl FnOnce(&dyn Fn() -> bool) + Send + 'static) -> SetupJob {
        if let Some(p) = &prev {
            p.cancel();
        }
        let cancel = Arc::new(AtomicBool::new(false));
        let flag = cancel.clone();
        let handle = std::thread::spawn(move || {
            if let Some(p) = prev {
                p.join();
            }
            let cancelled = move || flag.load(Ordering::SeqCst);
            f(&cancelled);
        });
        SetupJob { cancel, handle: Some(handle) }
    }

    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
    }

    pub fn is_running(&self) -> bool {
        self.handle.as_ref().is_some_and(|h| !h.is_finished())
    }

    /// 끝날 때까지 기다림
    pub fn join(mut self) {
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

#[cfg(windows)]
pub use self::win::run_setup_window;

#[cfg(windows)]
mod win;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::secrets::MemoryStore;
    use crate::setup::{run_setup, Io, SetupEnv, SetupEvent, SetupOptions};
    use std::sync::{Arc, Mutex};

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn restart_tray_only_when_config_existed_before() {
        assert!(!restart_tray_after_close(false, true), "첫 설치 중 ④ 뒤에 닫음 → 키 없는 트레이를 띄우지 않음");
        assert!(restart_tray_after_close(true, true), "다시 설치하다 닫음 → 멈춘 트레이를 되살림");
        assert!(!restart_tray_after_close(false, false));
        assert!(!restart_tray_after_close(true, false));
    }

    #[test]
    fn tray_args_modes() {
        assert_eq!(tray_args(&s(&["--setup", "--origin", "https://x.dev"])), TrayMode::Setup { origin: Some("https://x.dev".into()), role: None });
        assert_eq!(tray_args(&s(&["--setup", "--origin=https://y.dev", "--config", "c.toml"])), TrayMode::Setup { origin: Some("https://y.dev".into()), role: None });
        assert_eq!(tray_args(&s(&[])), TrayMode::Normal);
        assert_eq!(tray_args(&s(&["--config", "c.toml"])), TrayMode::Normal);
        assert_eq!(tray_args(&s(&["--setup"])), TrayMode::Setup { origin: None, role: None });
        assert_eq!(tray_args(&s(&["--setup", "--role", "dots"])), TrayMode::Setup { origin: None, role: Some(Role::Dots) });
        assert_eq!(tray_args(&s(&["--setup", "--role", "bash"])), TrayMode::Setup { origin: None, role: None }, "모르는 비서는 무시");
    }

    #[test]
    fn setup_job_cancel_stops_before_any_step() {
        let events: Arc<Mutex<Vec<SetupEvent>>> = Arc::default();
        let trays = Arc::new(Mutex::new(0u32));
        let (ev, tr) = (events.clone(), trays.clone());
        let dir = std::env::temp_dir().join(format!("ieum-gui-cancel-{}", std::process::id()));
        let job = SetupJob::spawn(None, move |cancelled| {
            let store = MemoryStore::new();
            let open = |_: &str| {};
            let auto = || Ok(String::new());
            let start = || {
                *tr.lock().unwrap() += 1;
                Ok(String::new())
            };
            let push = |e: SetupEvent| ev.lock().unwrap().push(e);
            let mut env = SetupEnv::from_process(&store, &open, &auto, &start);
            env.events = &push;
            env.cancelled = cancelled;
            let opts = SetupOptions {
                config_path: dir.join("config.toml"),
                origin: Some("https://x.dev".into()),
                roles: None,
                yes: true,
                open_login: false,
                skip_autostart: false,
                cli: Default::default(),
            };
            let (mut out, mut input) = (std::io::sink(), std::io::empty());
            let mut io = Io { out: &mut out, input: &mut input };
            let r = run_setup(&opts, &env, &mut io);
            assert_eq!(r.err().as_deref(), Some(crate::pair::PAIR_CANCELLED));
        });
        job.cancel();
        job.join();
        assert_eq!(*events.lock().unwrap(), vec![SetupEvent::Done { ok: false }]);
        assert_eq!(*trays.lock().unwrap(), 0);
    }

    #[test]
    fn setup_job_waits_for_previous() {
        let order: Arc<Mutex<Vec<u8>>> = Arc::default();
        let (a, b) = (order.clone(), order.clone());
        let first = SetupJob::spawn(None, move |cancelled| {
            while !cancelled() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            a.lock().unwrap().push(1);
        });
        let second = SetupJob::spawn(Some(first), move |_| b.lock().unwrap().push(2));
        second.join();
        assert_eq!(*order.lock().unwrap(), vec![1, 2], "앞 작업을 취소하고 끝난 뒤 시작");
    }
}
