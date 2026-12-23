//! Windows 알림 영역(트레이) 아이콘 + 상주 실행. `ieum-connect-tray.exe`가 부른다.
//! - `run`과 같은 작업자(Service)를 이 프로세스 안에서 돌린다 (단일 실행 잠금 공유)
//! - 메뉴: 상태 보기 · 지금 확인 · 일시 중지/다시 시작 · 로그 폴더 열기 · 협업실 열기 · CLI 설치·로그인 · 설정 마법사 다시 실행 · 종료
//! - 협업실 원격 관리(일시 중지·지금 확인·연결 해제)는 Service의 보고 스레드가 처리하고 여기서는 표시만 한다
//! - 설정 파일이 바뀌면(마법사 재실행 등) 자동으로 다시 읽는다
//!
//! Win32(windows-sys)만 쓰며 창은 보이지 않는다.

use crate::config::{self, Config, Role};
use crate::gui::notify::{self as gnotify, Balloon, Notifier};
use crate::gui::window::{self as gwin, GuiWindow};
use crate::gui::{bridge::UiCommand, manage::{self, ToolJob}, model::{activity, status_view}, setup_flow, STATUS_HTML};
use crate::update;
use crate::state::State;
use crate::lock::{self, InstanceLock};
use crate::logger::{Logger, DEFAULT_MAX_BYTES, LOG_FILE};
use crate::secrets::KeyringStore;
use crate::{clis::Cli, gate, install, merge, remote, schedule};
use crate::service::Service;
use crate::state::{StateStore, STATE_FILE};
use crate::trayinfo::{self, Look, Snapshot};
use std::cell::RefCell;
use std::rc::Rc;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Instant, SystemTime};
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::Shell::{
    Shell_NotifyIconW, NIF_ICON, NIF_INFO, NIF_MESSAGE, NIF_TIP, NIIF_INFO, NIIF_WARNING, NIM_ADD, NIM_DELETE, NIM_MODIFY,
    NOTIFYICONDATAW,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreateIconFromResourceEx, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyIcon,
    DestroyMenu, DestroyWindow, DispatchMessageW, GetCursorPos, GetMessageW, GetSystemMetrics, MessageBoxW,
    PostMessageW, PostQuitMessage, RegisterClassW, RegisterWindowMessageW, SetForegroundWindow, SetTimer,
    TrackPopupMenu, TranslateMessage, HICON, LR_DEFAULTCOLOR, MB_ICONINFORMATION, MB_ICONWARNING, MB_OK,
    MB_SETFOREGROUND, MB_TOPMOST, MF_GRAYED, MF_SEPARATOR, MF_STRING, MSG, SM_CXSMICON, TPM_NONOTIFY,
    TPM_RETURNCMD, TPM_RIGHTBUTTON, WM_APP, WM_DESTROY, WM_LBUTTONDBLCLK, WM_LBUTTONUP, WM_NULL,
    WM_RBUTTONUP, WM_TIMER, WNDCLASSW, WS_OVERLAPPED,
};

const WM_TRAY: u32 = WM_APP + 1;
const TIMER_ID: usize = 1;
const TIMER_MS: u32 = 2000;
/// 다른 실행 중 프로세스가 잠금을 쥐고 있을 때 다시 시도하는 간격
const RETRY_SECS: u64 = 30;

const ID_STATUS: usize = 1;
const ID_CHECK: usize = 2;
const ID_PAUSE: usize = 3;
const ID_LOGS: usize = 4;
const ID_ROOM: usize = 5;
const ID_SETUP: usize = 6;
const ID_EXIT: usize = 7;
const ID_CLI: usize = 8;
const ID_UPDATE: usize = 9;

/// 업데이트 확인 스레드가 찾은 최신 버전 (트레이 스레드가 tick에서 읽음)
static LATEST: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);
static CHECKING: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// 실행 도구 설치·업데이트·로그인은 한 번에 하나만
static TOOL_BUSY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

struct App {
    config_path: PathBuf,
    custom_config: bool,
    logger: Arc<Logger>,
    state: Arc<StateStore>,
    cfg: Option<Config>,
    cfg_mtime: Option<SystemTime>,
    service: Option<Service>,
    daemon_lock: Option<InstanceLock>,
    paused: bool,
    error: Option<String>,
    last_try: Option<Instant>,
    hwnd: HWND,
    icons: [HICON; 4],
    shown: Option<(Look, String)>,
    /// 알림 영역에 아이콘이 등록됐는가 (로그온 직후 탐색기가 늦게 뜨면 실패할 수 있어 다시 시도)
    icon_added: bool,
    taskbar_created: u32,
    /// 상태 창 (하나만)
    status_win: Option<GuiWindow>,
    /// 상태 창이 준비되면 열 탭 (트레이 메뉴 'AI 실행 도구 관리')
    open_tab: Option<&'static str>,
    notifier: Notifier,
    /// 알림 비교용 직전 상태
    last_state: Option<State>,
    /// 협업실에 올라온 새 버전
    update: Option<String>,
    update_checked: Option<Instant>,
    update_notified: Option<String>,
}

thread_local! {
    static APP: RefCell<Option<App>> = const { RefCell::new(None) };
    /// 상태 창을 만드는 중 (WebView2 생성 중에도 메시지가 돌아 더블클릭이 중복으로 들어옴)
    static OPENING: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

fn with_app<R>(f: impl FnOnce(&mut App) -> R) -> Option<R> {
    APP.with(|a| a.try_borrow_mut().ok().and_then(|mut g| g.as_mut().map(f)))
}

fn mtime(p: &Path) -> Option<SystemTime> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

impl App {
    fn log(&self, msg: &str) {
        self.logger.log("tray", msg);
    }

    /// 설정을 읽고 잠금을 얻은 뒤 작업자 시작
    fn start(&mut self) {
        self.last_try = Some(Instant::now());
        self.cfg_mtime = mtime(&self.config_path);
        crate::clis::extend_process_path();
        let cfg = match config::load_config(&self.config_path) {
            Ok(c) => c,
            Err(e) => {
                self.cfg = None;
                self.error = Some(format!("설정 오류 · 설정 마법사를 다시 실행하세요 ({e})"));
                return;
            }
        };
        if self.daemon_lock.is_none() {
            match lock::acquire(&config::sibling(&self.config_path, lock::LOCK_FILE)) {
                Ok(l) => self.daemon_lock = Some(l),
                Err(_) => {
                    self.cfg = Some(cfg);
                    self.error = Some("다른 ieum-connect가 실행 중 · 그 프로그램이 끝나면 자동으로 이어받음".into());
                    return;
                }
            }
        }
        // 비서를 모두 끊은 상태는 오류가 아니다 (협업실이 끊었으면 아래에서 그 알림을 보인다)
        if cfg.enabled_roles().is_empty() && self.state.snapshot().notice.is_none() {
            self.cfg = Some(cfg);
            self.error = None;
            return;
        }
        match Service::start(
            &cfg,
            &self.config_path,
            self.logger.clone(),
            self.state.clone(),
            Arc::new(KeyringStore),
        ) {
            Ok(s) => {
                self.service = Some(s);
                self.error = None;
            }
            // 협업실이 모든 역할 연결을 해제한 경우 등: 알림을 우선 표시
            Err(e) => self.error = Some(self.state.snapshot().notice_line().unwrap_or(e)),
        }
        self.cfg = Some(cfg);
    }

    /// 사용자가 일시 중지: 협업실에도 알리고 멈춘다
    fn pause(&mut self) {
        self.paused = true;
        if let Some(s) = &self.service {
            s.control().set_pausing();
        }
        self.stop();
    }

    /// 작업자 정지 (실행 중인 에이전트도 정리). 잠금은 놓는다.
    fn stop(&mut self) {
        if let Some(s) = self.service.take() {
            s.stop();
        }
        self.daemon_lock = None;
    }

    /// 협업실 일시 중지 풀기: state.json 기록을 지우고, 실행 중인 작업자에도 바로 반영
    fn resume_remote_pause(&mut self) {
        if !self.state.clear_remote_pause() {
            return;
        }
        if let Some(s) = &self.service {
            let c = s.control();
            c.set_paused(None, false);
            c.request_check(None);
        }
        self.log("다시 시작 (협업실 일시 중지 해제)");
    }

    fn restart(&mut self, why: &str) {
        self.log(why);
        self.stop();
        if !self.paused {
            self.start();
        }
        self.refresh();
    }

    fn snapshot(&self) -> Snapshot {
        Snapshot {
            paused: self.paused,
            error: self.error.clone(),
            roles: self.service.as_ref().map(|s| s.roles().to_vec()).unwrap_or_default(),
            busy: self.state.busy_roles(),
            state: self.state.snapshot(),
            update: self.update.clone(),
        }
    }

    /// 주기 점검: 설정 변경 반영, 실패 시 재시도, 아이콘·툴팁 갱신
    fn tick(&mut self) {
        if !self.paused {
            let changed = mtime(&self.config_path) != self.cfg_mtime;
            if changed {
                self.restart("설정 파일 변경 감지 · 다시 읽음");
                return;
            }
            let due = self.last_try.map(|t| t.elapsed().as_secs() >= RETRY_SECS).unwrap_or(true);
            if self.service.is_none() && due {
                self.start();
            }
            if self.service.as_ref().map(|s| s.all_finished()).unwrap_or(false) && self.error.is_none() {
                self.error = Some("모든 역할이 중지됨 · 상태 보기에서 이유 확인".into());
            }
        }
        self.check_update();
        self.refresh();
        self.notify_changes();
        self.push_status();
    }

    /// 새 버전 확인: 시작 직후 한 번, 그 뒤 6시간마다 (네트워크는 별도 스레드)
    fn check_update(&mut self) {
        if let Ok(g) = LATEST.lock() {
            if g.is_some() && *g != self.update {
                self.update = g.clone();
            }
        }
        if let Some(v) = self.update.clone().filter(|v| update::newer(v, update::CURRENT)) {
            if self.update_notified.as_deref() != Some(v.as_str()) && self.icon_added {
                self.update_notified = Some(v.clone());
                self.log(&format!("새 버전 {v} 있음 (지금 {})", update::CURRENT));
                balloon(self.hwnd, &Balloon {
                    key: "update".into(),
                    title: format!("이음 PC 연결 도구 {v}"),
                    body: "새 버전이 있습니다 · 상태 보기에서 업데이트를 누르세요".into(),
                    warn: false,
                });
            }
        }
        let due = self.update_checked.map(|t| t.elapsed().as_secs() >= update::CHECK_EVERY_SECS).unwrap_or(true);
        let Some(origin) = self.origin() else { return };
        if !due || CHECKING.swap(true, std::sync::atomic::Ordering::SeqCst) {
            return;
        }
        self.update_checked = Some(Instant::now());
        let logger = self.logger.clone();
        std::thread::spawn(move || {
            match update::fetch_latest(&origin) {
                Ok(v) => {
                    if let Ok(mut g) = LATEST.lock() {
                        *g = v;
                    }
                }
                Err(e) => logger.log("tray", &format!("업데이트 확인 · {e}")),
            }
            CHECKING.store(false, std::sync::atomic::Ordering::SeqCst);
        });
    }

    /// 업데이트 실행: PowerShell 창에서 내려받기·검증·교체 후 트레이를 다시 켬 (이 프로세스는 스크립트가 멈춤)
    fn run_update(&mut self) -> &'static str {
        let Some(origin) = self.origin() else { return "협업실 주소가 없어 업데이트할 수 없습니다" };
        let Some((prog, args)) = update::update_command(&origin) else { return "협업실 주소가 올바르지 않습니다" };
        if !self.state.busy_roles().is_empty() {
            return "에이전트가 작업을 처리하는 중입니다 · 끝난 뒤 다시 누르세요";
        }
        self.log(&format!("업데이트 시작 · {} → {}", update::CURRENT, self.update.clone().unwrap_or_default()));
        let args: Vec<&str> = args.iter().map(String::as_str).collect();
        spawn_detached(&prog, &args, true);
        "업데이트 창을 열었습니다 · 끝나면 트레이가 다시 켜집니다"
    }

    /// 활동 기록 (로그 파일 끝 64KB)
    fn activity(&self, polls: bool) -> Vec<crate::gui::model::LogLine> {
        use std::io::{Read, Seek, SeekFrom};
        let Ok(mut f) = std::fs::File::open(self.logger.path()) else { return Vec::new() };
        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
        let _ = f.seek(SeekFrom::Start(len.saturating_sub(64 * 1024)));
        let mut buf = Vec::new();
        let _ = f.read_to_end(&mut buf);
        activity(&String::from_utf8_lossy(&buf), 60, !polls)
    }

    /// 새 오류·끝난 작업을 풍선 알림으로 (같은 알림은 10분에 한 번)
    fn notify_changes(&mut self) {
        let now = self.state.snapshot();
        if let Some(prev) = &self.last_state {
            for b in gnotify::balloons(prev, &now) {
                if self.icon_added && self.notifier.should_show(&b.key, Instant::now()) {
                    balloon(self.hwnd, &b);
                }
            }
        }
        self.last_state = Some(now);
    }

    /// 상태 창이 열려 있으면 최신 상태 보내기
    fn push_status(&mut self) {
        match self.status_win {
            Some(w) if w.is_open() => w.send("status", &status_view(&self.snapshot(), self.cfg.as_ref())),
            Some(_) => self.status_win = None,
            None => {}
        }
    }

    fn refresh(&mut self) {
        let (look, tip) = trayinfo::look_and_tip(&self.snapshot());
        if self.icon_added && self.shown.as_ref() == Some(&(look, tip.clone())) {
            return;
        }
        let icon = self.icons[look.index()];
        if self.icon_added {
            self.icon_added = notify(self.hwnd, NIM_MODIFY, icon, &tip);
        }
        if !self.icon_added {
            self.icon_added = notify(self.hwnd, NIM_ADD, icon, &tip);
            if self.icon_added {
                self.log(&format!("알림 영역 아이콘 표시 · {tip}"));
            }
        }
        self.shown = Some((look, tip));
    }

    fn origin(&self) -> Option<String> {
        self.cfg.as_ref().map(|c| c.origin.clone()).or_else(|| {
            std::fs::read_to_string(&self.config_path)
                .ok()
                .and_then(|t| crate::merge::read_origin(&t))
        })
    }
}

fn notify(hwnd: HWND, msg: u32, icon: HICON, tip: &str) -> bool {
    // SAFETY: 모든 필드를 초기화한 구조체를 Shell_NotifyIconW에 넘긴다.
    unsafe {
        let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        nid.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        nid.uCallbackMessage = WM_TRAY;
        nid.hIcon = icon;
        let w: Vec<u16> = tip.encode_utf16().take(127).collect();
        nid.szTip[..w.len()].copy_from_slice(&w);
        Shell_NotifyIconW(msg, &nid) != 0
    }
}

fn remove_icon(hwnd: HWND) {
    // SAFETY: 같은 hWnd/uID로 등록한 아이콘을 지운다.
    unsafe {
        let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        Shell_NotifyIconW(NIM_DELETE, &nid);
    }
}

/// 풍선 알림 (알림 센터에 남음)
fn balloon(hwnd: HWND, b: &Balloon) {
    // SAFETY: 모든 필드를 초기화한 구조체, 문자열은 배열 크기 안에서 자른다.
    unsafe {
        let mut nid: NOTIFYICONDATAW = std::mem::zeroed();
        nid.cbSize = std::mem::size_of::<NOTIFYICONDATAW>() as u32;
        nid.hWnd = hwnd;
        nid.uID = 1;
        nid.uFlags = NIF_INFO;
        nid.dwInfoFlags = if b.warn { NIIF_WARNING } else { NIIF_INFO };
        let t: Vec<u16> = b.title.encode_utf16().take(63).collect();
        nid.szInfoTitle[..t.len()].copy_from_slice(&t);
        let m: Vec<u16> = b.body.encode_utf16().take(255).collect();
        nid.szInfo[..m.len()].copy_from_slice(&m);
        Shell_NotifyIconW(NIM_MODIFY, &nid);
    }
}

/// 설치 창을 별도 프로세스로 열기 (이미 열려 있으면 그 창이 앞으로 옴)
fn open_setup_window(role: Option<Role>, new_origin: Option<String>) {
    let Some((origin, custom, cfg)) = with_app(|a| (new_origin.or_else(|| a.origin()), a.custom_config, a.config_path.clone())) else {
        return;
    };
    let Ok(me) = std::env::current_exe() else { return };
    let cfg_s = cfg.display().to_string();
    let mut args = vec!["--setup"];
    if let Some(o) = origin.as_deref() {
        args.extend(["--origin", o]);
    }
    if custom {
        args.extend(["--config", cfg_s.as_str()]);
    }
    if let Some(r) = role {
        args.extend(["--role", r.as_str()]);
    }
    spawn_detached(&me.display().to_string(), &args, false);
}

/// 상태 창 명령 처리 (트레이 메뉴와 같은 동작)
fn on_status_cmd(from: isize, cmd: UiCommand) {
    let Some(hwnd) = with_app(|a| a.hwnd) else { return };
    match cmd {
        UiCommand::Ready => {
            with_app(|a| {
                a.push_status();
                if let (Some(w), Some(t)) = (a.status_win, a.open_tab.take()) {
                    w.send("tab", &t);
                }
            });
        }
        UiCommand::CheckNow => {
            let busy = with_app(|a| !a.state.busy_roles().is_empty()).unwrap_or(false);
            let text = if busy {
                "에이전트가 작업을 처리하는 중입니다 · 끝난 뒤 다시 누르세요"
            } else {
                with_app(|a| a.restart("지금 확인 요청"));
                "지금 확인했습니다"
            };
            with_app(|a| {
                if let Some(w) = a.status_win {
                    w.send("busy", &serde_json::json!({ "text": text }));
                }
                a.push_status();
            });
        }
        // 화면 버튼은 뜻이 정해져 있어 뒤집지 않고 그대로 처리
        UiCommand::Pause => {
            with_app(|a| {
                if !a.paused {
                    a.log("일시 중지 (상태 창)");
                    a.pause();
                }
                a.refresh();
                a.push_status();
            });
        }
        UiCommand::Resume => {
            with_app(|a| {
                a.resume_remote_pause();
                if a.paused {
                    a.paused = false;
                    a.log("다시 시작 (상태 창)");
                    a.start();
                }
                a.refresh();
                a.push_status();
            });
        }
        UiCommand::OpenRoom => on_command(hwnd, ID_ROOM),
        UiCommand::OpenLogs => on_command(hwnd, ID_LOGS),
        UiCommand::Update => {
            with_app(|a| {
                let text = a.run_update();
                if let Some(w) = a.status_win {
                    w.send("busy", &serde_json::json!({ "text": text }));
                }
            });
        }
        UiCommand::Logs { polls } => {
            with_app(|a| {
                let lines = a.activity(polls);
                if let Some(w) = a.status_win {
                    w.send("logs", &lines);
                }
            });
        }
        UiCommand::Reconnect => open_setup_window(None, None),
        UiCommand::SetupRole { role } => open_setup_window(Role::parse(&role).ok(), None),
        UiCommand::ChangeOrigin { origin } => open_setup_window(None, config::validate_origin(&origin).ok()),
        UiCommand::Close => {
            // 닫힌 그 창일 때만 비움
            with_app(|a| {
                if a.status_win.map(|w| w.hwnd()) == Some(from) {
                    a.status_win = None;
                }
            });
        }
        other => manage_cmd(from, other),
    }
}

/// 실행 도구 탭·설정 탭 명령. 오래 걸리는 일은 뒤 스레드에서 하고 결과만 화면으로 보낸다
fn manage_cmd(win: isize, cmd: UiCommand) {
    use std::sync::atomic::Ordering::SeqCst;
    let Some((path, custom, working, cfg, state)) =
        with_app(|a| (a.config_path.clone(), a.custom_config, !a.state.busy_roles().is_empty(), a.cfg.clone(), a.state.clone()))
    else {
        return;
    };
    let say = move |ok: bool, text: &str| gwin::post_from_thread(win, "said", &serde_json::json!({ "ok": ok, "text": text }));
    let settings = {
        let (path, state) = (path.clone(), state.clone());
        move || gwin::post_from_thread(win, "settings", &manage::settings_view(&path, &KeyringStore, schedule::registered(), &state.snapshot()))
    };
    // 설정·키가 바뀌면 작업자를 다시 시작하므로, 에이전트가 일하는 중에는 바꾸지 않는다
    let changes = matches!(
        cmd,
        UiCommand::SaveRole { .. } | UiCommand::Forget { .. } | UiCommand::ForgetAll | UiCommand::SetKey { .. } | UiCommand::SiteKey { .. } | UiCommand::Upgrade { .. } | UiCommand::Install { .. }
    );
    if working && changes {
        return say(false, "에이전트가 작업을 처리하는 중입니다 · 끝난 뒤 다시 누르세요");
    }
    let tool = |job: ToolJob| {
        if TOOL_BUSY.swap(true, SeqCst) {
            return say(false, "다른 설치·로그인이 진행 중입니다");
        }
        gwin::post_from_thread(win, "tool_start", &job.text());
        let cfg = cfg.clone();
        std::thread::spawn(move || {
            let (st, r) = manage::run_tool(job, &|l| gwin::post_from_thread(win, "tool_log", &l));
            TOOL_BUSY.store(false, SeqCst);
            gwin::post_from_thread(win, "tools", &manage::tools_view(&st, cfg.as_ref()));
            let ok = r.is_ok();
            let text = r.unwrap_or_else(|e| e);
            gwin::post_from_thread(win, "tool_end", &serde_json::json!({ "ok": ok, "text": text }));
        });
    };
    // 연결 끊기 (None = 이 PC의 비서 모두). 협업실에 알리는 동안 창이 멈추지 않게 뒤 스레드에서
    let forget = |role: Option<Role>| {
        let (path, state, settings) = (path.clone(), state.clone(), settings.clone());
        let origin = cfg.as_ref().map(|c| c.origin.clone());
        let logger = with_app(|a| a.logger.clone());
        std::thread::spawn(move || {
            let roles = role.map(|r| vec![r]).unwrap_or_else(|| manage::connected(&path, &KeyringStore));
            let device = remote::device_id(path.parent().unwrap_or(Path::new(".")));
            let r = manage::forget(&path, &KeyringStore, &state, &roles, &|r, key| match &origin {
                Some(o) => remote::push_disconnect(o, key, r, &device),
                None => Ok(false),
            });
            // 모두 끊으면 사이트 출입 열쇠도 이 PC에서 지운다 (협업실에 알린 뒤)
            if let (None, Some(o)) = (role, origin.as_deref().filter(|o| gate::gated(o))) {
                if let Err(e) = gate::clear(&gate::KeyringSlots, o) {
                    say(false, &e);
                }
            }
            config::signal_reload(&path);
            let text = r.as_ref().unwrap_or_else(|e| e);
            if let Some(l) = logger {
                l.log("tray", text);
            }
            say(r.is_ok(), text);
            settings();
        });
    };
    // 결과 안내 → 새 설정 값 → (바뀌었으면) 다시 읽기
    let finish = |r: Result<String, String>| {
        if r.is_ok() {
            config::signal_reload(&path);
        }
        say(r.is_ok(), r.as_ref().unwrap_or_else(|e| e));
        std::thread::spawn(settings.clone());
    };
    match cmd {
        UiCommand::Tools => {
            std::thread::spawn(move || {
                let st = install::status(&install::ToolEnv::from_process());
                gwin::post_from_thread(win, "tools", &manage::tools_view(&st, cfg.as_ref()));
            });
        }
        UiCommand::Install { cli } => {
            if let Some(c) = Cli::parse(&cli) {
                tool(ToolJob::Install(c));
            }
        }
        UiCommand::Upgrade { cli } => {
            if let Some(c) = Cli::parse(&cli) {
                tool(ToolJob::Upgrade(c));
            }
        }
        UiCommand::Login { cli } => {
            if let Some(c) = Cli::parse(&cli) {
                tool(ToolJob::Login(c));
            }
        }
        UiCommand::InstallNode => tool(ToolJob::Node),
        UiCommand::OpenKeyPage => open_url(manage::GEMINI_KEY_PAGE),
        UiCommand::GeminiKey { key } => {
            say(true, "Gemini API 키 확인 중…");
            std::thread::spawn(move || {
                let r = install::check_and_save_gemini_key(&manage::gemini_dir(), &key.0);
                say(r.is_ok(), r.as_ref().unwrap_or_else(|e| e));
                let st = install::status(&install::ToolEnv::from_process());
                gwin::post_from_thread(win, "tools", &manage::tools_view(&st, cfg.as_ref()));
            });
        }
        UiCommand::Settings => {
            std::thread::spawn(settings);
        }
        UiCommand::SaveRole { role, enabled, interval_seconds, timeout_seconds, fallback } => {
            let Ok(role) = Role::parse(&role) else { return };
            let e = merge::RoleEdit { role, enabled, interval_seconds, timeout_seconds, fallback };
            // 조회 간격은 협업실에 저장하므로 통신이 끝날 때까지 뒤 스레드에서
            std::thread::spawn(move || {
                let r = manage::save_role(&path, &KeyringStore, &state, e);
                if r.is_ok() {
                    config::signal_reload(&path);
                }
                say(r.is_ok(), r.as_ref().unwrap_or_else(|e| e));
                settings();
            });
        }
        UiCommand::Forget { role } => {
            if let Ok(r) = Role::parse(&role) {
                forget(Some(r));
            }
        }
        UiCommand::ForgetAll => forget(None),
        UiCommand::SetKey { role, mcp, key } => {
            if let Ok(r) = Role::parse(&role) {
                finish(manage::save_key(&KeyringStore, r, mcp, &key.0));
            }
        }
        UiCommand::OpenChatgpt => open_url("https://chatgpt.com/"),
        UiCommand::SiteKey { key } => {
            let Some(origin) = cfg.map(|c| c.origin.clone()).filter(|o| gate::gated(o)) else { return };
            say(true, "사이트 출입 열쇠 확인 중…");
            std::thread::spawn(move || {
                let r = gate::save_checked(&gate::KeyringSlots, &origin, &key.0);
                if r.is_ok() {
                    config::signal_reload(&path);
                }
                say(r.is_ok(), r.as_ref().map(|_| "사이트 출입 열쇠를 저장했습니다").unwrap_or_else(|e| e));
                settings();
            });
        }
        UiCommand::CheckRole { role } => {
            let (Ok(r), Some(cfg)) = (Role::parse(&role), cfg) else { return };
            std::thread::spawn(move || {
                let (ok, text) = manage::check_role(&cfg.origin, &KeyringStore, r);
                gwin::post_from_thread(win, "checked", &serde_json::json!({ "role": r.as_str(), "ok": ok, "text": text }));
            });
        }
        UiCommand::Autostart { on } => {
            std::thread::spawn(move || {
                let r = if on {
                    std::env::current_exe()
                        .map_err(|e| e.to_string())
                        .and_then(|exe| schedule::install_tray(&exe, custom.then_some(path.as_path())))
                        .map(|_| "PC를 켜면 자동으로 시작합니다")
                } else {
                    schedule::uninstall().map(|_| "자동 시작을 껐습니다 · 지금 실행 중인 것은 그대로입니다")
                };
                say(r.is_ok(), r.as_ref().map(|s| *s).unwrap_or_else(|e| e.as_str()));
                settings();
            });
        }
        UiCommand::CheckUpdate => {
            let origin = cfg.map(|c| c.origin).unwrap_or_else(|| config::DEFAULT_ORIGIN.into());
            std::thread::spawn(move || match update::fetch_latest(&origin) {
                Ok(v) => {
                    let new = v.clone().filter(|v| update::newer(v, update::CURRENT));
                    if let Ok(mut g) = LATEST.lock() {
                        *g = v;
                    }
                    match new {
                        Some(v) => say(true, &format!("새 버전 {v}이 있습니다 · 위의 '지금 업데이트'를 누르세요")),
                        None => say(true, &format!("최신 버전입니다 (v{})", update::CURRENT)),
                    }
                }
                Err(e) => say(false, &format!("업데이트 확인 실패 · {e}")),
            });
        }
        UiCommand::OpenConfig => spawn_detached("notepad.exe", &[&path.display().to_string()], false),
        _ => {}
    }
}

/// 상태 창 열기 (열려 있으면 앞으로). 창을 못 띄우면 기존 메시지 상자
fn show_status(hwnd: HWND) {
    let open = with_app(|a| a.status_win.filter(|w| w.is_open())).flatten();
    if let Some(w) = open {
        w.focus();
        if let Some(t) = with_app(|a| a.open_tab.take()).flatten() {
            w.send("tab", &t);
        }
        return;
    }
    if OPENING.with(|o| o.replace(true)) {
        return;
    }
    // 창 만들기는 메시지를 돌리므로 with_app 밖에서
    let me: Rc<std::cell::Cell<isize>> = Rc::default();
    let me2 = me.clone();
    let opened = gwin::open("이음 PC 연결 도구", STATUS_HTML, (820, 660), Box::new(move |cmd| on_status_cmd(me2.get(), cmd)));
    OPENING.with(|o| o.set(false));
    match opened {
        Ok(w) => {
            me.set(w.hwnd());
            with_app(|a| {
                a.status_win = Some(w);
                a.push_status();
            });
        }
        Err(e) => {
            with_app(|a| a.log(&format!("상태 창 열기 실패 · {e}")));
            status_box(hwnd);
        }
    }
}

fn status_box(hwnd: HWND) {
    let text = with_app(|a| {
        trayinfo::status_text(
            &a.snapshot(),
            a.cfg.as_ref(),
            &a.config_path.display().to_string(),
            &a.logger.path().display().to_string(),
        )
    });
    if let Some(t) = text {
        message_box(hwnd, &t, false);
    }
}

fn make_icon(look: Look) -> HICON {
    // SAFETY: 아이콘 자료는 icon_resource가 만든 올바른 DIB 형식이다.
    unsafe {
        let size = GetSystemMetrics(SM_CXSMICON).clamp(16, 64) as u32;
        let bits = trayinfo::icon_resource(size, look);
        CreateIconFromResourceEx(
            bits.as_ptr(),
            bits.len() as u32,
            1,
            0x0003_0000,
            size as i32,
            size as i32,
            LR_DEFAULTCOLOR,
        )
    }
}

fn message_box(hwnd: HWND, text: &str, warn: bool) {
    let t = wide(text);
    let c = wide("이음 PC 연결 도구");
    // SAFETY: 0으로 끝나는 UTF-16 문자열 포인터를 넘긴다.
    unsafe {
        MessageBoxW(
            hwnd,
            t.as_ptr(),
            c.as_ptr(),
            MB_OK | MB_SETFOREGROUND | MB_TOPMOST | if warn { MB_ICONWARNING } else { MB_ICONINFORMATION },
        );
    }
}

fn spawn_detached(program: &str, args: &[&str], new_console: bool) {
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let _ = std::process::Command::new(program)
        .args(args)
        .creation_flags(if new_console { CREATE_NEW_CONSOLE } else { CREATE_NO_WINDOW })
        .stdin(std::process::Stdio::null())
        .spawn();
}

/// 기본 브라우저로 주소 열기 (셸 미사용)
pub fn open_url(url: &str) {
    if url.starts_with("https://") || url.starts_with("http://") {
        spawn_detached("rundll32.exe", &["url.dll,FileProtocolHandler", url], false);
    }
}

fn show_menu(hwnd: HWND) {
    let Some((paused, remote_paused, has_cfg, newer)) = with_app(|a| {
        let newer = a.update.clone().filter(|v| update::newer(v, update::CURRENT));
        (a.paused, !a.state.snapshot().remote_paused.is_empty(), a.origin().is_some(), newer)
    }) else {
        return;
    };
    // SAFETY: 메뉴 핸들은 이 함수 안에서 만들고 지운다.
    let cmd = unsafe {
        let m = CreatePopupMenu();
        let item = |id: usize, text: &str, enabled: bool| {
            let w = wide(text);
            AppendMenuW(m, MF_STRING | if enabled { 0 } else { MF_GRAYED }, id, w.as_ptr());
        };
        if let Some(v) = &newer {
            item(ID_UPDATE, &format!("새 버전 {v}로 업데이트"), true);
            AppendMenuW(m, MF_SEPARATOR, 0, std::ptr::null());
        }
        item(ID_STATUS, "상태 보기", true);
        item(ID_CHECK, "지금 확인", !paused);
        // 협업실에서 일시 중지한 경우에도 PC에서 바로 풀 수 있게 '다시 시작'
        item(ID_PAUSE, if paused || remote_paused { "다시 시작" } else { "일시 중지" }, true);
        AppendMenuW(m, MF_SEPARATOR, 0, std::ptr::null());
        item(ID_LOGS, "로그 폴더 열기", true);
        item(ID_ROOM, "협업실 열기", has_cfg);
        item(ID_CLI, "AI 실행 도구 관리", true);
        item(ID_SETUP, "비서 연결 다시 하기", true);
        AppendMenuW(m, MF_SEPARATOR, 0, std::ptr::null());
        item(ID_EXIT, "종료", true);
        let mut pt = POINT { x: 0, y: 0 };
        GetCursorPos(&mut pt);
        SetForegroundWindow(hwnd);
        let c = TrackPopupMenu(m, TPM_RETURNCMD | TPM_NONOTIFY | TPM_RIGHTBUTTON, pt.x, pt.y, 0, hwnd, std::ptr::null());
        PostMessageW(hwnd, WM_NULL, 0, 0);
        DestroyMenu(m);
        c as usize
    };
    if cmd != 0 {
        on_command(hwnd, cmd);
    }
}

fn on_command(hwnd: HWND, cmd: usize) {
    match cmd {
        ID_STATUS => show_status(hwnd),
        ID_CHECK => {
            let busy = with_app(|a| !a.state.busy_roles().is_empty()).unwrap_or(false);
            if busy {
                message_box(hwnd, "에이전트가 작업을 처리하는 중입니다.\n끝난 뒤 다시 누르세요.", false);
            } else {
                with_app(|a| a.restart("지금 확인 요청"));
            }
        }
        ID_PAUSE => {
            with_app(|a| {
                let remote_paused = !a.state.snapshot().remote_paused.is_empty();
                if !a.paused && remote_paused {
                    // 협업실 일시 중지를 PC에서 풂 (보고가 끊겨 협업실이 다시 시작을 못 보내는 경우 대비)
                    a.resume_remote_pause();
                } else {
                    if !a.paused {
                        a.log("일시 중지");
                        a.pause();
                    } else {
                        a.paused = false;
                        a.log("다시 시작");
                        a.resume_remote_pause();
                        a.start();
                    }
                }
                a.refresh();
            });
        }
        ID_LOGS => {
            if let Some(dir) = with_app(|a| a.config_path.parent().map(Path::to_path_buf).unwrap_or_default()) {
                spawn_detached("explorer.exe", &[&dir.display().to_string()], false);
            }
        }
        ID_ROOM => {
            if let Some(Some(o)) = with_app(|a| a.origin()) {
                open_url(&format!("{o}/room#operations"));
            }
        }
        ID_SETUP => open_setup_window(None, None),
        ID_UPDATE => {
            if let Some(text) = with_app(|a| a.run_update()) {
                if !text.starts_with("업데이트 창") {
                    message_box(hwnd, text, true);
                }
            }
        }
        ID_CLI => {
            with_app(|a| a.open_tab = Some("tools"));
            show_status(hwnd);
        }
        ID_EXIT => {
            with_app(|a| {
                a.log("트레이 종료");
                a.stop();
            });
            // SAFETY: 이 스레드가 만든 창
            unsafe {
                DestroyWindow(hwnd);
            }
        }
        _ => {}
    }
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    match msg {
        WM_TRAY => {
            match lparam as u32 {
                WM_RBUTTONUP => show_menu(hwnd),
                WM_LBUTTONUP | WM_LBUTTONDBLCLK => show_status(hwnd),
                _ => {}
            }
            0
        }
        WM_TIMER => {
            with_app(|a| a.tick());
            0
        }
        WM_DESTROY => {
            remove_icon(hwnd);
            PostQuitMessage(0);
            0
        }
        _ => {
            // 탐색기가 다시 시작되면 아이콘을 다시 등록
            let tb = with_app(|a| a.taskbar_created).unwrap_or(0);
            if tb != 0 && msg == tb {
                with_app(|a| {
                    a.icon_added = false;
                    a.refresh();
                });
                return 0;
            }
            DefWindowProcW(hwnd, msg, wparam, lparam)
        }
    }
}

fn parse_args() -> (PathBuf, bool) {
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        if a == "--config" {
            if let Some(p) = args.next() {
                return (PathBuf::from(p), true);
            }
        } else if let Some(p) = a.strip_prefix("--config=") {
            return (PathBuf::from(p), true);
        }
    }
    (config::default_config_path(), false)
}

/// 트레이 진입점. 종료 코드를 돌려준다.
pub fn main() -> i32 {
    crate::command::forget_ps_modules();
    let (config_path, custom_config) = parse_args();
    gwin::set_dpi_aware();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let setup_flow::TrayMode::Setup { origin, role, auto } = setup_flow::tray_args(&args) {
        return setup_flow::run_setup_window(origin, role, auto, config_path, custom_config);
    }
    // 트레이 중복 실행 방지 (이미 떠 있으면 조용히 끝냄)
    let _tray_lock = match lock::acquire(&config::sibling(&config_path, crate::tray_lock_file())) {
        Ok(l) => l,
        Err(_) => return 0,
    };
    let logger = Arc::new(Logger::new(config::sibling(&config_path, LOG_FILE), DEFAULT_MAX_BYTES, false));
    logger.log("tray", &format!("트레이 시작 v{} · 설정 {}", env!("CARGO_PKG_VERSION"), config_path.display()));
    let state = Arc::new(StateStore::load(config::sibling(&config_path, STATE_FILE)));

    // SAFETY: 표준 Win32 창 클래스 등록과 숨은 창 생성
    let hwnd = unsafe {
        let hinst = GetModuleHandleW(std::ptr::null());
        let class = wide("IeumConnectTray");
        let wc = WNDCLASSW {
            style: 0,
            lpfnWndProc: Some(wndproc),
            cbClsExtra: 0,
            cbWndExtra: 0,
            hInstance: hinst,
            hIcon: std::ptr::null_mut(),
            hCursor: std::ptr::null_mut(),
            hbrBackground: std::ptr::null_mut(),
            lpszMenuName: std::ptr::null(),
            lpszClassName: class.as_ptr(),
        };
        RegisterClassW(&wc);
        let title = wide("이음 PC 연결 도구");
        CreateWindowExW(
            0,
            class.as_ptr(),
            title.as_ptr(),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            hinst,
            std::ptr::null(),
        )
    };
    if hwnd.is_null() {
        logger.log("tray", "창 만들기 실패 · 종료");
        return 1;
    }
    let icons = [make_icon(Look::Ok), make_icon(Look::Busy), make_icon(Look::Error), make_icon(Look::Paused)];
    // SAFETY: 0으로 끝나는 문자열
    let taskbar_created = unsafe { RegisterWindowMessageW(wide("TaskbarCreated").as_ptr()) };
    let mut app = App {
        config_path,
        custom_config,
        logger: logger.clone(),
        state,
        cfg: None,
        cfg_mtime: None,
        service: None,
        daemon_lock: None,
        paused: false,
        error: None,
        last_try: None,
        hwnd,
        icons,
        shown: None,
        icon_added: false,
        taskbar_created,
        status_win: None,
        open_tab: None,
        notifier: Notifier::default(),
        last_state: None,
        update: None,
        update_checked: None,
        update_notified: None,
    };
    app.start();
    app.refresh();
    APP.with(|a| *a.borrow_mut() = Some(app));
    // SAFETY: 이 스레드의 창에 타이머를 걸고 메시지 반복
    unsafe {
        SetTimer(hwnd, TIMER_ID, TIMER_MS, None);
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    APP.with(|a| {
        if let Some(mut app) = a.borrow_mut().take() {
            app.stop();
        }
    });
    for i in icons {
        // SAFETY: make_icon이 만든 아이콘
        unsafe {
            DestroyIcon(i);
        }
    }
    logger.log("tray", "트레이 끝");
    0
}
