//! 설치 창 (Windows): 화면 명령을 받아 뒤 스레드에서 설치하고 진행을 화면으로 보낸다.
use super::{moving_from, restart_tray_after_close, SetupJob};
use crate::clis::{cli_of_command, Cli};
use crate::config::{self, Role};
use crate::gui::bridge::{choices, UiCommand};
use crate::gui::manage::{self, LineWriter, ToolJob};
use crate::gui::model::{fix_for, setup_rows};
use crate::gui::window::{self, post_from_thread, GuiWindow};
use crate::gui::SETUP_HTML;
use crate::install::{self, ToolEnv, ToolStatus};
use crate::secrets::KeyringStore;
use crate::setup::{self, Io, SetupEnv, SetupEvent, SetupOptions};
use crate::{gate, lock, merge, pair, schedule, update};
use serde_json::json;
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DispatchMessageW, FindWindowW, GetMessageW, PostQuitMessage, SetForegroundWindow, ShowWindow, TranslateMessage,
    MSG, SW_RESTORE,
};

const TITLE: &str = "이음 PC 연결 도구 · 설치";
const SETUP_LOCK: &str = "ieum-connect-setup.lock";

struct Ctx {
    /// 협업실 주소. 모르면 비어 있고, 창이 먼저 묻는다
    origin: String,
    /// 붙여 넣은 주소를 확인한 결과 (뒤 스레드가 적고 다음 명령에서 읽는다)
    found: Arc<Mutex<Option<String>>>,
    config_path: PathBuf,
    custom: Option<PathBuf>,
    roles: Vec<Role>,
    cli: BTreeMap<Role, Cli>,
    picked: Vec<Role>,
    status: Arc<Mutex<Option<ToolStatus>>>,
    job: Option<SetupJob>,
    tool_busy: Arc<AtomicBool>,
    /// 사이트 출입 확인 번호. 주소를 바꾸면 늘려서, 앞 주소를 확인하던 늦은 답을 버린다
    site_turn: Arc<AtomicUsize>,
    /// 마지막 확인 코드의 승인 화면 주소 (코드가 들어 있어 손으로 적지 않아도 됨)
    approve: Arc<Mutex<Option<String>>>,
    /// 창이 준비되면 누르지 않아도 연결을 시작한다 (한 번만)
    auto: Option<serde_json::Value>,
    closing: bool,
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 트레이 exe가 곧 이 프로그램이므로, 트레이가 없으면 자기 자신을 평소 모드로 띄운다
fn start_tray_now(exe: &Path, config_path: &Path, custom: Option<&Path>) -> Result<String, String> {
    if lock::is_held(&config::sibling(config_path, crate::tray_lock_file())) {
        // 키만 새로 받은 경우 설정 파일 내용이 같아 트레이가 모르므로 직접 알린다
        config::signal_reload(config_path);
        return Ok("트레이가 이미 실행 중입니다 · 새 설정·키를 몇 초 안에 다시 읽음".into());
    }
    let mut cmd = std::process::Command::new(exe);
    if let Some(c) = custom {
        cmd.arg("--config").arg(c);
    }
    cmd.stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| "트레이를 시작했습니다".to_string())
        .map_err(|e| format!("트레이 시작 실패: {e}"))
}

fn send_rows(hwnd: isize, status: &ToolStatus, cli: &BTreeMap<Role, Cli>, picked: &[Role]) {
    let picked: Vec<&str> = picked.iter().map(|r| r.as_str()).collect();
    post_from_thread(hwnd, "rows", &json!({ "rows": setup_rows(status, cli), "picked": picked }));
}

fn busy(hwnd: isize, text: &str) {
    post_from_thread(hwnd, "busy", &json!({ "text": text }));
}

/// 실행 도구를 다시 찾아 목록 보내기 (몇 초 걸릴 수 있어 뒤 스레드)
fn detect(ctx: &Ctx, hwnd: isize) {
    let (cache, cli, picked) = (ctx.status.clone(), ctx.cli.clone(), ctx.picked.clone());
    let existing = existing_choices(&ctx.config_path).0;
    let text = std::fs::read_to_string(&ctx.config_path).unwrap_or_default();
    // 다른 협업실에 연결된 비서는 이 협업실에서는 아직 연결 전이다. 옮길지 먼저 묻는다
    let moving = moving_from(&text, &ctx.origin, &existing);
    post_from_thread(hwnd, "move", &moving.as_ref().map(|(from, roles)| json!({ "from": from, "roles": roles.iter().map(|r| r.as_str()).collect::<Vec<_>>() })));
    let have: Vec<&str> = if moving.is_some() { Vec::new() } else { existing.iter().map(|r| r.as_str()).collect() };
    post_from_thread(hwnd, "have", &have);
    std::thread::spawn(move || {
        let st = install::status(&ToolEnv::from_process());
        send_rows(hwnd, &st, &cli, &picked);
        if let Ok(mut c) = cache.lock() {
            *c = Some(st);
        }
    });
}

/// 붙여 넣은 협업실 주소 확인. 맞으면 적어 두고 화면이 다음으로 넘어가게 한다
fn find_room(ctx: &Ctx, hwnd: isize, text: &str) {
    let Some(origin) = update::origin_from(text) else {
        return post_from_thread(hwnd, "room", &json!({ "state": "need", "text": "주소를 알아보지 못했습니다. 협업실을 연 브라우저의 주소를 그대로 복사해 붙여 넣으세요" }));
    };
    post_from_thread(hwnd, "room", &json!({ "state": "checking" }));
    let found = ctx.found.clone();
    std::thread::spawn(move || match update::find_room(&origin) {
        Ok(()) => {
            if let Ok(mut f) = found.lock() {
                *f = Some(origin);
            }
            post_from_thread(hwnd, "room", &json!({ "state": "ok" }));
        }
        Err(e) => post_from_thread(hwnd, "room", &json!({ "state": "need", "text": e })),
    });
}

/// ChatGPT Sites 협업실이면 문을 지날 수 있는지 확인해 열쇠 칸을 보이거나 감춘다
fn check_site(ctx: &Ctx, hwnd: isize) {
    let origin = ctx.origin.clone();
    if !gate::gated(&origin) {
        ctx.site_turn.fetch_add(1, Ordering::SeqCst);
        return post_from_thread(hwnd, "site", &json!({ "state": "ok" }));
    }
    post_from_thread(hwnd, "site", &json!({ "state": "checking", "phrase": gate::ask_phrase(&origin) }));
    answer_site(ctx, hwnd, move || gate::check(&origin).map_err(|e| if e.starts_with(gate::BLOCKED_PREFIX) { String::new() } else { e }));
}

/// 뒤 스레드에서 확인하고, 그사이 주소가 바뀌지 않았을 때만 화면에 알린다
fn answer_site(ctx: &Ctx, hwnd: isize, check: impl FnOnce() -> Result<(), String> + Send + 'static) {
    let turn = ctx.site_turn.clone();
    let mine = turn.fetch_add(1, Ordering::SeqCst) + 1;
    std::thread::spawn(move || {
        let v = match check() {
            Ok(()) => json!({ "state": "ok" }),
            Err(e) => json!({ "state": "need", "text": e }),
        };
        if turn.load(Ordering::SeqCst) == mine {
            post_from_thread(hwnd, "site", &v);
        }
    });
}

fn log_line(hwnd: isize, line: &str) {
    post_from_thread(hwnd, "log", &line);
}

/// 실행 도구 설치·로그인 (설치 출력은 창의 진행 기록에, 끝나면 목록 갱신)
fn tool_action(ctx: &Ctx, hwnd: isize, job: ToolJob) {
    if ctx.tool_busy.swap(true, Ordering::SeqCst) {
        return;
    }
    let (flag, cache, map, picked) = (ctx.tool_busy.clone(), ctx.status.clone(), ctx.cli.clone(), ctx.picked.clone());
    busy(hwnd, &job.text());
    std::thread::spawn(move || {
        let (st, result) = manage::run_tool(job, &|l| log_line(hwnd, l));
        send_rows(hwnd, &st, &map, &picked);
        if let Ok(mut c) = cache.lock() {
            *c = Some(st);
        }
        busy(hwnd, &result.unwrap_or_else(|e| e));
        flag.store(false, Ordering::SeqCst);
    });
}

/// 연결 시작 (확인 코드 받기부터 끝까지). 앞 작업이 있으면 취소하고 끝난 뒤 시작
fn start_job(ctx: &mut Ctx, hwnd: isize) {
    if ctx.roles.is_empty() {
        return;
    }
    let opts = SetupOptions {
        config_path: ctx.config_path.clone(),
        origin: Some(ctx.origin.clone()),
        roles: Some(ctx.roles.clone()),
        yes: true,
        open_login: true,
        skip_autostart: false,
        cli: ctx.cli.clone(),
    };
    let (custom, approve) = (ctx.custom.clone(), ctx.approve.clone());
    let Ok(exe) = std::env::current_exe() else {
        busy(hwnd, "실행 파일 위치를 알 수 없습니다");
        return;
    };
    ctx.job = Some(SetupJob::spawn(ctx.job.take(), move |cancelled| {
        let store = KeyringStore;
        let open = |u: &str| {
            if u.contains("/room#operations") {
                if let Ok(mut a) = approve.lock() {
                    *a = Some(u.to_string());
                }
            }
            post_from_thread(hwnd, "approve", &json!({ "url": u }));
            crate::tray::open_url(u);
        };
        let autostart = || schedule::install_tray(&exe, custom.as_deref());
        let start_tray = || start_tray_now(&exe, &opts.config_path, custom.as_deref());
        let results: Mutex<Vec<(Role, bool, String)>> = Mutex::new(Vec::new());
        let events = |e: SetupEvent| {
            if let SetupEvent::Role { role, ok, detail } = &e {
                if let Ok(mut r) = results.lock() {
                    r.push((*role, *ok, detail.clone()));
                }
            }
            post_from_thread(hwnd, "event", &e);
        };
        let mut env = SetupEnv::from_process(&store, &open, &autostart, &start_tray);
        env.events = &events;
        env.cancelled = cancelled;
        let progress = |l: &str| log_line(hwnd, l);
        env.install.progress = Some(&progress);
        let (mut out, mut input) = (LineWriter::new(progress), std::io::empty());
        let mut io = Io { out: &mut out, input: &mut input };
        let r = setup::run_setup(&opts, &env, &mut io);
        let fixes: BTreeMap<&str, _> = results
            .lock()
            .map(|v| {
                v.iter()
                    .filter(|(_, ok, _)| !ok)
                    .map(|(role, _, d)| (role.as_str(), fix_for(d, opts.cli.get(role).copied())))
                    .collect()
            })
            .unwrap_or_default();
        post_from_thread(hwnd, "results_fix", &json!({ "fix": fixes }));
        if let Ok(rep) = &r {
            post_from_thread(hwnd, "warnings", &rep.warnings);
        }
        if let Err(e) = r {
            if ![pair::PAIR_CANCELLED, pair::PAIR_EXPIRED, pair::PAIR_TIMEOUT].contains(&e.as_str()) {
                post_from_thread(hwnd, "failed", &json!({ "text": e }));
            }
        }
    }));
}

fn on_cmd(ctx: &Rc<RefCell<Ctx>>, win: &Rc<Cell<Option<GuiWindow>>>, cmd: UiCommand) {
    let Some(w) = win.get() else { return };
    let hwnd = w.hwnd();
    let Ok(mut c) = ctx.try_borrow_mut() else { return };
    if let Some(o) = c.found.lock().ok().and_then(|mut f| f.take()) {
        c.origin = o;
    }
    match cmd {
        UiCommand::Room { url } => {
            c.site_turn.fetch_add(1, Ordering::SeqCst);
            find_room(&c, hwnd, &url)
        }
        UiCommand::Ready | UiCommand::Detect => {
            if let Some(a) = c.auto.take() {
                post_from_thread(hwnd, "auto", &a);
            }
            detect(&c, hwnd);
            if c.origin.is_empty() {
                post_from_thread(hwnd, "room", &json!({ "state": "need" }));
            } else {
                check_site(&c, hwnd);
            }
        }
        UiCommand::OpenChatgpt => crate::tray::open_url("https://chatgpt.com/"),
        UiCommand::SiteKey { key } => {
            let origin = c.origin.clone();
            post_from_thread(hwnd, "site", &json!({ "state": "checking" }));
            answer_site(&c, hwnd, move || gate::save_checked(&gate::KeyringSlots, &origin, &key.0));
        }
        UiCommand::Choose { .. } => {
            if let Ok((roles, map)) = choices(&cmd) {
                let changed = map != c.cli;
                c.roles = roles.clone();
                c.picked = roles;
                c.cli.extend(map);
                if changed {
                    if let Some(st) = c.status.lock().ok().and_then(|s| s.clone()) {
                        send_rows(hwnd, &st, &c.cli, &c.picked);
                    }
                }
            }
        }
        UiCommand::Start | UiCommand::NewCode | UiCommand::Reconnect => start_job(&mut c, hwnd),
        UiCommand::Install { cli } => {
            if let Some(t) = Cli::parse(&cli) {
                tool_action(&c, hwnd, ToolJob::Install(t));
            }
        }
        UiCommand::Login { cli } => {
            if let Some(t) = Cli::parse(&cli) {
                tool_action(&c, hwnd, ToolJob::Login(t));
            }
        }
        UiCommand::OpenKeyPage => crate::tray::open_url(manage::GEMINI_KEY_PAGE),
        UiCommand::GeminiKey { key } => {
            let (cache, cli, picked) = (c.status.clone(), c.cli.clone(), c.picked.clone());
            busy(hwnd, "Gemini API 키 확인 중…");
            std::thread::spawn(move || {
                let r = install::check_and_save_gemini_key(&manage::gemini_dir(), &key.0);
                let st = install::status(&ToolEnv::from_process());
                send_rows(hwnd, &st, &cli, &picked);
                if let Ok(mut c) = cache.lock() {
                    *c = Some(st);
                }
                busy(hwnd, &r.unwrap_or_else(|e| e));
            });
        }
        UiCommand::Console => {
            if c.job.as_ref().is_some_and(|j| j.is_running()) {
                return;
            }
            if open_console(&console_args(&c.origin, &c.roles, &c.cli), c.custom.as_deref()) != 0 {
                busy(hwnd, "ieum-connect.exe를 찾을 수 없습니다 · 협업실에서 다시 설치하세요");
            }
        }
        UiCommand::OpenRoom => {
            let url = c.approve.lock().ok().and_then(|a| a.clone());
            crate::tray::open_url(&url.unwrap_or_else(|| format!("{}/room#operations", c.origin)));
        }
        UiCommand::Close => {
            if !c.closing {
                c.closing = true;
                if let Some(j) = &c.job {
                    j.cancel();
                }
                w.close();
                // SAFETY: 이 스레드의 메시지 반복을 끝낸다.
                unsafe { PostQuitMessage(0) };
            }
        }
        _ => {}
    }
}

/// 처음 화면에 보일 선택: 기존 설정의 역할·실행 도구
fn existing_choices(config_path: &Path) -> (Vec<Role>, BTreeMap<Role, Cli>) {
    let text = std::fs::read_to_string(config_path).unwrap_or_default();
    let existing = merge::read_roles(&text);
    let picked = crate::setup::used_roles(&existing, crate::setup::pickle_on_pc(config_path));
    let mut map = BTreeMap::new();
    for (role, _, cmd) in existing {
        if let Some(c) = cmd.as_deref().and_then(cli_of_command) {
            map.insert(role, c);
        }
    }
    (picked, map)
}

/// 콘솔 마법사 인자. 고른 비서·실행 도구가 없으면 마법사가 묻는다
fn console_args(origin: &str, roles: &[Role], cli: &BTreeMap<Role, Cli>) -> Vec<String> {
    let mut args = vec!["setup".to_string()];
    if !origin.is_empty() {
        args.extend(["--origin".into(), origin.into()]);
    }
    if !roles.is_empty() {
        args.push("--roles".into());
        args.push(roles.iter().map(|r| r.as_str()).collect::<Vec<_>>().join(","));
        let picks: Vec<String> = roles.iter().filter_map(|r| cli.get(r).map(|c| format!("{}={}", r.as_str(), c.name()))).collect();
        if !picks.is_empty() {
            args.push("--cli".into());
            args.push(picks.join(","));
        }
    }
    args
}

/// 새 콘솔 창에서 마법사 실행 (창을 못 띄웠거나, 설치 창에서 실패해 자세히 볼 때)
fn open_console(args: &[String], custom: Option<&Path>) -> i32 {
    let Some(exe) = std::env::current_exe().ok().map(|e| e.with_file_name("ieum-connect.exe")).filter(|p| p.is_file()) else {
        return 1;
    };
    use std::os::windows::process::CommandExt;
    const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
    let mut cmd = std::process::Command::new(exe);
    cmd.args(args);
    if let Some(c) = custom {
        cmd.arg("--config").arg(c);
    }
    match cmd.creation_flags(CREATE_NEW_CONSOLE).spawn() {
        Ok(_) => 0,
        Err(_) => 1,
    }
}

/// 설치 창 실행. 종료 코드를 돌려준다.
pub fn run_setup_window(origin: Option<String>, only: Option<Role>, auto: bool, config_path: PathBuf, custom: bool) -> i32 {
    window::set_dpi_aware();
    let custom = custom.then(|| config_path.clone());
    let origin = origin
        .or_else(|| std::fs::read_to_string(&config_path).ok().and_then(|t| merge::read_origin(&t)))
        .or_else(|| std::env::var_os("USERPROFILE").and_then(|h| update::installed_room(Path::new(&h))))
        .or_else(|| Some(config::DEFAULT_ORIGIN.to_string()))
        .filter(|o| !o.ends_with(".invalid"))
        .unwrap_or_default();
    if let Some(d) = config_path.parent() {
        let _ = std::fs::create_dir_all(d);
    }
    // 설치 창은 하나만: 이미 떠 있으면 앞으로 가져오고 끝냄
    let _lock = match lock::acquire(&config::sibling(&config_path, SETUP_LOCK)) {
        Ok(l) => l,
        Err(_) => {
            let t = wide(TITLE);
            // SAFETY: 0으로 끝나는 문자열, 찾은 창만 앞으로
            unsafe {
                let h = FindWindowW(std::ptr::null(), t.as_ptr());
                if !h.is_null() {
                    ShowWindow(h, SW_RESTORE);
                    SetForegroundWindow(h);
                }
            }
            return 0;
        }
    };
    let had_config = config_path.is_file();
    let (mut picked, cli) = existing_choices(&config_path);
    if let Some(r) = only {
        picked = vec![r];
    }
    let ctx = Rc::new(RefCell::new(Ctx {
        origin: origin.clone(),
        found: Arc::default(),
        config_path,
        custom: custom.clone(),
        roles: picked.clone(),
        cli,
        picked,
        status: Arc::default(),
        job: None,
        tool_busy: Arc::default(),
        site_turn: Arc::default(),
        approve: Arc::default(),
        auto: auto.then(|| json!({ "role": only.map(|r| r.as_str()) })),
        closing: false,
    }));
    let win: Rc<Cell<Option<GuiWindow>>> = Rc::new(Cell::new(None));
    let (c2, w2) = (ctx.clone(), win.clone());
    match window::open(TITLE, SETUP_HTML, (680, 620), Box::new(move |cmd| on_cmd(&c2, &w2, cmd))) {
        Ok(w) => win.set(Some(w)),
        Err(_) => return open_console(&console_args(&origin, only.as_slice(), &BTreeMap::new()), custom.as_deref()),
    }
    // 화면이 'ready'를 보내기 전에 열렸을 수도 있어 한 번 더 찾기
    if let Some(w) = win.get() {
        if let Ok(c) = ctx.try_borrow() {
            detect(&c, w.hwnd());
        }
    }
    // SAFETY: 이 스레드 창들의 메시지 반복
    unsafe {
        let mut msg: MSG = std::mem::zeroed();
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
    }
    // 진행 중인 단계(설정 파일 쓰기 등)가 끝날 때까지 기다림
    let job = ctx.borrow_mut().job.take();
    if let Some(j) = job {
        j.cancel();
        j.join();
    }
    // 설치 명령이 트레이를 멈추고 교체했는데 중간에 닫았다면, 기존 설정으로 트레이를 다시 띄운다
    let c = ctx.borrow();
    if restart_tray_after_close(had_config, c.config_path.is_file()) {
        if let Ok(exe) = std::env::current_exe() {
            let _ = start_tray_now(&exe, &c.config_path, c.custom.as_deref());
        }
    }
    0
}
