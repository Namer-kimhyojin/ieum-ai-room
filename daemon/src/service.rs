//! 역할 작업자 묶음 시작·정지. `run` 명령과 트레이가 같은 코드를 쓴다.

use crate::clis::cli_of_command;
use crate::config::{Config, Role};
use crate::line::Line;
use crate::logger::Logger;
use crate::remote::{self, Control, Reporter};
use crate::secrets::SecretStore;
use crate::state::StateStore;
use crate::worker::{RoleWorker, WorkerEnv};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread::JoinHandle;

/// 실행 중인 역할 작업자들
pub struct Service {
    shutdown: Arc<AtomicBool>,
    handles: Vec<JoinHandle<()>>,
    /// 원격 관리 보고 스레드 (역할 작업자가 모두 끝나면 함께 끝냄)
    reporter: Option<JoinHandle<()>>,
    /// 잠자는 연결 스레드 (일이 생기면 협업실이 이 선으로 알린다)
    line: Option<JoinHandle<()>>,
    roles: Vec<Role>,
    control: Arc<Control>,
}

impl Service {
    /// 활성 역할마다 작업자 스레드를 띄운다. 활성 역할이 없으면 오류.
    pub fn start(
        cfg: &Config,
        config_path: &Path,
        logger: Arc<Logger>,
        state: Arc<StateStore>,
        secrets: Arc<dyn SecretStore>,
    ) -> Result<Service, String> {
        let roles = cfg.enabled_roles();
        if roles.is_empty() {
            return Err("활성(enabled = true) 역할이 없습니다. 'ieum-connect setup'으로 역할을 고르세요.".into());
        }
        let shutdown = Arc::new(AtomicBool::new(false));
        // 협업실 원격 일시 중지는 다시 시작해도 유지
        let control = Arc::new(Control::from_paused_list(&state.snapshot().remote_paused));
        let env = WorkerEnv {
            origin: cfg.origin.clone(),
            logger: logger.clone(),
            state: state.clone(),
            secrets: secrets.clone(),
            shutdown: shutdown.clone(),
            work_root: work_root(config_path),
        };
        logger.log(
            "main",
            &format!(
                "시작 v{} · 서버 {} · 역할 {} · 설정 {}",
                env!("CARGO_PKG_VERSION"),
                cfg.origin,
                roles.iter().map(|r| r.as_str()).collect::<Vec<_>>().join(", "),
                config_path.display()
            ),
        );
        let mut handles = Vec::new();
        for &role in &roles {
            let rc = cfg.roles[&role].clone();
            let worker = RoleWorker::new(role, rc, env.clone()).with_control(control.clone());
            match std::thread::Builder::new()
                .name(format!("role-{role}"))
                .spawn(move || worker.run_loop())
            {
                Ok(h) => handles.push(h),
                Err(e) => {
                    shutdown.store(true, Ordering::SeqCst);
                    for h in handles {
                        let _ = h.join();
                    }
                    return Err(format!("스레드 시작 실패: {e}"));
                }
            }
        }
        // 원격 관리 보고 (서버가 지원하지 않으면 조용히 꺼짐)
        let cli: std::collections::BTreeMap<String, String> = roles
            .iter()
            .map(|r| {
                let name = cli_of_command(&cfg.roles[r].command)
                    .map(|c| c.name().to_string())
                    .unwrap_or_else(|| "custom".into());
                (r.as_str().to_string(), name)
            })
            .collect();
        let config_dir = config_path.parent().map(Path::to_path_buf).unwrap_or_else(|| PathBuf::from("."));
        let device = remote::device_id(&config_dir);
        let line = Line {
            origin: cfg.origin.clone(),
            device: device.clone(),
            roles: roles.clone(),
            secrets: secrets.clone(),
            logger: logger.clone(),
            control: control.clone(),
            shutdown: shutdown.clone(),
        };
        let reporter = Reporter::new(
            &cfg.origin,
            device,
            roles.clone(),
            cli,
            secrets,
            state,
            logger,
            control.clone(),
            shutdown.clone(),
            config_path.to_path_buf(),
        );
        let reporter = match std::thread::Builder::new()
            .name("remote-report".into())
            .spawn(move || reporter.run_loop())
        {
            Ok(h) => Some(h),
            Err(e) => {
                env.logger.log("main", &format!("상태 보고 스레드 시작 실패: {e}"));
                None
            }
        };
        // 잠자는 연결은 덤이다: 못 띄워도 정한 간격으로 확인한다
        let line = match std::thread::Builder::new().name("line".into()).spawn(move || line.run_loop()) {
            Ok(h) => Some(h),
            Err(e) => {
                env.logger.log("main", &format!("잠자는 연결 스레드 시작 실패: {e}"));
                None
            }
        };
        Ok(Service {
            shutdown,
            handles,
            reporter,
            line,
            roles,
            control,
        })
    }

    pub fn roles(&self) -> &[Role] {
        &self.roles
    }

    /// 협업실 원격 제어판 (일시 중지 상태 등)
    pub fn control(&self) -> Arc<Control> {
        self.control.clone()
    }

    /// 종료 신호 (Ctrl+C 처리기 등에서 사용)
    pub fn shutdown_flag(&self) -> Arc<AtomicBool> {
        self.shutdown.clone()
    }

    /// 모든 역할 작업자가 끝날 때까지 기다린다 (종료 신호는 보내지 않음). 그 뒤 보고 스레드도 끝낸다.
    pub fn wait(self) {
        for h in self.handles {
            let _ = h.join();
        }
        self.shutdown.store(true, Ordering::SeqCst);
        if let Some(h) = self.reporter {
            let _ = h.join();
        }
        // 선은 1초 안에 닫힌다. 걸던 중이면(최대 35초) 기다리지 않고 둔다: 종료를 붙잡지 않게
        if let Some(h) = self.line {
            for _ in 0..20 {
                if h.is_finished() {
                    let _ = h.join();
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }

    /// 종료 신호를 보내고 끝날 때까지 기다린다. 실행 중인 에이전트는 정리된다.
    pub fn stop(self) {
        self.shutdown.store(true, Ordering::SeqCst);
        self.wait();
    }

    /// 모든 역할 작업자가 이미 끝났는가 (예: 모든 역할이 키 오류로 중지). 보고 스레드는 세지 않는다.
    pub fn all_finished(&self) -> bool {
        self.handles.iter().all(|h| h.is_finished())
    }
}

/// 에이전트 기본 실행 폴더의 상위
pub fn work_root(config_path: &Path) -> PathBuf {
    crate::config::sibling(config_path, "work")
}
