//! Windows 창 + WebView2(wry). 화면은 exe에 내장한 HTML만 띄우고 외부 주소로는 이동하지 않는다.
//! 모든 함수는 창을 만든 스레드(트레이 메시지 루프)에서 부른다. 다른 스레드는 `post_from_thread`만 쓴다.
//! 제목 표시줄은 화면(HTML) 안에 그린다. 윈도우 제목 줄만 없애고 테두리·그림자·창 맞춤은 그대로 둔다.
#![cfg(windows)]

use super::bridge::{parse_command, to_script, UiCommand};
use raw_window_handle::{HandleError, HasWindowHandle, RawWindowHandle, Win32WindowHandle, WindowHandle};
use serde::Serialize;
use std::cell::RefCell;
use std::collections::HashMap;
use std::num::NonZeroIsize;
use std::path::PathBuf;
use std::rc::Rc;
use std::sync::Mutex;
use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use std::sync::OnceLock;
use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
use windows_sys::Win32::UI::HiDpi::GetDpiForSystem;
use windows_sys::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CreateIconFromResourceEx, CreateWindowExW, DefWindowProcW, DestroyWindow, GetSystemMetrics, IsWindow,
    LoadCursorW, MessageBoxW, PostMessageW, RegisterClassW, SendMessageW, SetForegroundWindow, SetWindowPos, ShowWindow,
    CS_HREDRAW, CS_VREDRAW, HTCAPTION, ICON_BIG, ICON_SMALL, IDC_ARROW, IDOK, LR_DEFAULTCOLOR,
    MB_ICONINFORMATION, MB_OKCANCEL, MB_SETFOREGROUND, NCCALCSIZE_PARAMS,
    SM_CXICON, SM_CXSCREEN, SM_CXSMICON, SM_CYSCREEN, SWP_FRAMECHANGED, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
    SW_MINIMIZE, SW_RESTORE, SW_SHOW, WM_APP, WM_CLOSE, WM_DESTROY, WM_NCCALCSIZE, WM_NCLBUTTONDOWN, WM_SETICON,
    WNDCLASSW, WS_CAPTION, WS_MINIMIZEBOX, WS_OVERLAPPED, WS_SYSMENU, WS_THICKFRAME,
};

/// 다른 스레드가 보낸 스크립트를 창 스레드에서 실행하라는 신호
const WM_APP_SCRIPT: u32 = WM_APP + 2;
const CLASS: &str = "IeumConnectGui";

type OnCmd = Rc<RefCell<Box<dyn FnMut(UiCommand)>>>;

struct Inner {
    webview: wry::WebView,
    on_cmd: OnCmd,
    _context: Box<wry::WebContext>,
}

thread_local! {
    static WINDOWS: RefCell<HashMap<isize, Rc<Inner>>> = RefCell::new(HashMap::new());
}

/// 다른 스레드에서 보낸 (창, 스크립트)
static QUEUE: Mutex<Vec<(isize, String)>> = Mutex::new(Vec::new());

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// 열린 창 손잡이 (값만 들고 있으므로 복사해도 됨)
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GuiWindow {
    hwnd: isize,
}

struct Host(isize);

impl HasWindowHandle for Host {
    fn window_handle(&self) -> Result<WindowHandle<'_>, HandleError> {
        let h = NonZeroIsize::new(self.0).ok_or(HandleError::Unavailable)?;
        let raw = RawWindowHandle::Win32(Win32WindowHandle::new(h));
        // SAFETY: 이 창은 Host보다 오래 산다 (build 동안만 빌려 씀).
        Ok(unsafe { WindowHandle::borrow_raw(raw) })
    }
}

/// WebView 데이터 폴더 (설치 폴더를 어지럽히지 않도록 사용자 폴더 아래)
fn data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|d| PathBuf::from(d).join("ieum-connect").join("webview"))
}

/// 이음 보라색 아이콘 (크기별로 한 번만 만들어 프로그램이 끝날 때까지 쓴다)
fn brand_icon(metric: i32) -> isize {
    static BIG: OnceLock<isize> = OnceLock::new();
    static SMALL: OnceLock<isize> = OnceLock::new();
    let cell = if metric == SM_CXICON { &BIG } else { &SMALL };
    *cell.get_or_init(|| {
        // SAFETY: 아이콘 자료는 icon_resource_rgb가 만든 올바른 DIB 형식이다.
        unsafe {
            let size = GetSystemMetrics(metric).clamp(16, 256) as u32;
            let bits = crate::trayinfo::icon_resource_rgb(size, crate::trayinfo::BRAND);
            CreateIconFromResourceEx(bits.as_ptr(), bits.len() as u32, 1, 0x0003_0000, size as i32, size as i32, LR_DEFAULTCOLOR)
                as isize
        }
    })
}

/// 화면 제목 표시줄의 동작 (bridge가 drag·minimize·close만 통과시킨다)
fn window_act(hwnd: HWND, act: &str) {
    // SAFETY: 살아 있는 창이 아니면 실패할 뿐이다.
    unsafe {
        match act {
            // 화면을 누른 채로 창 제목 줄을 누른 것처럼 넘겨 윈도우가 끌기·창 맞춤을 처리한다
            "drag" => {
                ReleaseCapture();
                SendMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION as WPARAM, 0);
            }
            "minimize" => {
                ShowWindow(hwnd, SW_MINIMIZE);
            }
            "close" => {
                PostMessageW(hwnd, WM_CLOSE, 0, 0);
            }
            _ => {}
        }
    }
}

fn register_class() {
    let class = wide(CLASS);
    let wc = WNDCLASSW {
        style: CS_HREDRAW | CS_VREDRAW,
        lpfnWndProc: Some(wndproc),
        cbClsExtra: 0,
        cbWndExtra: 0,
        // SAFETY: 현재 모듈 핸들과 기본 화살표 커서.
        hInstance: unsafe { GetModuleHandleW(std::ptr::null()) },
        hIcon: std::ptr::null_mut(),
        hCursor: unsafe { LoadCursorW(std::ptr::null_mut(), IDC_ARROW) },
        hbrBackground: std::ptr::null_mut(),
        lpszMenuName: std::ptr::null(),
        lpszClassName: class.as_ptr(),
    };
    // SAFETY: 구조체 필드를 모두 채웠다. 두 번째 등록 실패는 무시해도 된다(이미 있음).
    unsafe { RegisterClassW(&wc) };
}

/// Microsoft 공식 설치 파일(약 2MB). 서명을 확인한 뒤 내 계정에 조용히 설치한다 (관리자 확인 없음).
const WEBVIEW_SCRIPT: &str = "$ErrorActionPreference = 'Stop'\n\
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor 3072\n\
    $exe = Join-Path $env:TEMP ('ieum-webview2-' + [Guid]::NewGuid() + '.exe')\n\
    try {\n\
      (New-Object Net.WebClient).DownloadFile('https://go.microsoft.com/fwlink/p/?LinkId=2124703', $exe)\n\
      $sign = Get-AuthenticodeSignature -LiteralPath $exe\n\
      if ($sign.Status -ne 'Valid' -or $sign.SignerCertificate.Subject -notmatch 'O=Microsoft Corporation') { exit 1 }\n\
      $run = Start-Process -FilePath $exe -ArgumentList '/silent', '/install' -Wait -PassThru\n\
      exit $run.ExitCode\n\
    } finally { Remove-Item -LiteralPath $exe -Force -ErrorAction SilentlyContinue }";

/// 화면을 그리는 Windows 부품(WebView2)이 없으면 한 번 설치한다. 실패하면 부르는 쪽이 콘솔·메시지 상자로 대신한다.
fn ensure_webview() {
    use std::os::windows::process::CommandExt;
    static TRIED: std::sync::Once = std::sync::Once::new();
    TRIED.call_once(|| {
        if wry::webview_version().is_ok() {
            return;
        }
        let text = wide("화면을 띄우는 데 필요한 Microsoft 부품(WebView2)이 이 PC에 없어 설치합니다.\n\n확인을 누르면 1~2분 뒤 창이 열립니다.");
        let title = wide("이음 PC 연결 도구");
        // SAFETY: 0으로 끝나는 UTF-16 문자열 포인터를 넘긴다.
        let ok = unsafe { MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), MB_OKCANCEL | MB_ICONINFORMATION | MB_SETFOREGROUND) };
        if ok == IDOK {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            let _ = std::process::Command::new("powershell.exe")
                .args(["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", WEBVIEW_SCRIPT])
                .creation_flags(CREATE_NO_WINDOW)
                .status();
        }
    });
}

/// 창을 열고 내장 HTML을 띄운다. size는 96dpi 기준 크기(화면 배율에 맞춰 키움).
/// WebView2를 못 띄우면 Err("WebView2 …")를 돌려준다.
pub fn open(title: &str, html: &str, size: (i32, i32), on_cmd: Box<dyn FnMut(UiCommand)>) -> Result<GuiWindow, String> {
    register_class();
    // SAFETY: 단순 조회.
    let dpi = unsafe { GetDpiForSystem() }.max(96) as i32;
    let (w, h) = (size.0 * dpi / 96, size.1 * dpi / 96);
    let (sw, sh) = unsafe { (GetSystemMetrics(SM_CXSCREEN), GetSystemMetrics(SM_CYSCREEN)) };
    ensure_webview();
    let class = wide(CLASS);
    let title_w = wide(title);
    // SAFETY: 등록한 창 종류로 최상위 창 하나를 만든다.
    let hwnd: HWND = unsafe {
        CreateWindowExW(
            0,
            class.as_ptr(),
            title_w.as_ptr(),
            WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX | WS_THICKFRAME,
            ((sw - w) / 2).max(0),
            ((sh - h) / 2).max(0),
            w,
            h,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            GetModuleHandleW(std::ptr::null()),
            std::ptr::null(),
        )
    };
    if hwnd.is_null() {
        return Err("창을 만들지 못했습니다".into());
    }
    let key = hwnd as isize;
    let on_cmd: OnCmd = Rc::new(RefCell::new(on_cmd));
    let handler = on_cmd.clone();
    let mut context = Box::new(wry::WebContext::new(data_dir()));
    let host = Host(key);
    // SAFETY: 방금 만든 창. 아이콘은 작업 표시줄·Alt+Tab에 보이고, 제목 줄 제거(WM_NCCALCSIZE)를 바로 적용한다.
    unsafe {
        SendMessageW(hwnd, WM_SETICON, ICON_BIG as WPARAM, brand_icon(SM_CXICON));
        SendMessageW(hwnd, WM_SETICON, ICON_SMALL as WPARAM, brand_icon(SM_CXSMICON));
        SetWindowPos(hwnd, std::ptr::null_mut(), 0, 0, 0, 0, SWP_FRAMECHANGED | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER);
    }
    let built = wry::WebViewBuilder::new_with_web_context(&mut context)
        .with_html(html)
        .with_devtools(false)
        .with_navigation_handler(|url| url.starts_with("about:") || url.starts_with("data:"))
        .with_new_window_req_handler(|_, _| wry::NewWindowResponse::Deny)
        .with_ipc_handler(move |req| {
            // 모르는 메시지는 버린다 (화면 쪽 실수가 프로그램 동작이 되지 않도록)
            if let Ok(cmd) = parse_command(req.body()) {
                if let UiCommand::Window { act } = &cmd {
                    window_act(key as HWND, act);
                    return;
                }
                if let Ok(mut f) = handler.try_borrow_mut() {
                    f(cmd);
                }
            }
        })
        .build(&host);
    let webview = match built {
        Ok(w) => w,
        Err(e) => {
            // SAFETY: 방금 만든 창.
            unsafe { DestroyWindow(hwnd) };
            return Err(format!("WebView2를 띄우지 못했습니다: {e}"));
        }
    };
    WINDOWS.with(|m| m.borrow_mut().insert(key, Rc::new(Inner { webview, on_cmd, _context: context })));
    // SAFETY: 살아 있는 창.
    unsafe {
        ShowWindow(hwnd, SW_SHOW);
        SetForegroundWindow(hwnd);
    }
    Ok(GuiWindow { hwnd: key })
}

impl GuiWindow {
    pub fn hwnd(self) -> isize {
        self.hwnd
    }

    /// 아직 열려 있는가
    pub fn is_open(self) -> bool {
        // SAFETY: 단순 조회.
        WINDOWS.with(|m| m.borrow().contains_key(&self.hwnd)) && unsafe { IsWindow(self.hwnd as HWND) } != 0
    }

    /// 화면으로 자료 보내기: ieum.recv({kind, data})
    pub fn send(self, kind: &str, payload: &impl Serialize) {
        let script = to_script(kind, payload);
        let inner = WINDOWS.with(|m| m.borrow().get(&self.hwnd).cloned());
        if let Some(i) = inner {
            let _ = i.webview.evaluate_script(&script);
        }
    }

    /// 앞으로 가져오기
    pub fn focus(self) {
        // SAFETY: 살아 있는 창이 아니면 무시된다.
        unsafe {
            ShowWindow(self.hwnd as HWND, SW_RESTORE);
            SetForegroundWindow(self.hwnd as HWND);
        }
    }

    /// 닫기 (메시지로 보내 지금 처리 중인 화면 메시지가 끝난 뒤 닫힘)
    pub fn close(self) {
        // SAFETY: 살아 있는 창이 아니면 무시된다.
        unsafe { PostMessageW(self.hwnd as HWND, WM_CLOSE, 0, 0) };
    }
}

/// 다른 스레드에서 화면으로 자료 보내기
pub fn post_from_thread(hwnd: isize, kind: &str, payload: &impl Serialize) {
    let script = to_script(kind, payload);
    if let Ok(mut q) = QUEUE.lock() {
        q.push((hwnd, script));
    }
    // SAFETY: 창이 없으면 실패할 뿐이다.
    unsafe { PostMessageW(hwnd as HWND, WM_APP_SCRIPT, 0, 0) };
}

unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    let key = hwnd as isize;
    match msg {
        WM_APP_SCRIPT => {
            let mine: Vec<String> = match QUEUE.lock() {
                Ok(mut q) => {
                    let (m, rest): (Vec<_>, Vec<_>) = q.drain(..).partition(|(h, _)| *h == key);
                    *q = rest;
                    m.into_iter().map(|(_, s)| s).collect()
                }
                Err(_) => Vec::new(),
            };
            let inner = WINDOWS.with(|m| m.borrow().get(&key).cloned());
            if let Some(i) = inner {
                for s in mine {
                    let _ = i.webview.evaluate_script(&s);
                }
            }
            0
        }
        // 윈도우 제목 줄 자리를 화면에 넘긴다. 왼쪽·오른쪽·아래 테두리(크기 조절)는 그대로 둔다.
        WM_NCCALCSIZE if wparam != 0 => {
            let params = lparam as *mut NCCALCSIZE_PARAMS;
            let top = (*params).rgrc[0].top;
            let r = DefWindowProcW(hwnd, msg, wparam, lparam);
            (*params).rgrc[0].top = top;
            r
        }
        WM_CLOSE => {
            let inner = WINDOWS.with(|m| m.borrow().get(&key).cloned());
            if let Some(i) = inner {
                if let Ok(mut f) = i.on_cmd.try_borrow_mut() {
                    f(UiCommand::Close);
                }
            }
            DestroyWindow(hwnd);
            0
        }
        WM_DESTROY => {
            WINDOWS.with(|m| m.borrow_mut().remove(&key));
            0
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

/// 화면 배율마다 선명하게 (프로세스에 한 번, 창을 만들기 전에)
pub fn set_dpi_aware() {
    use windows_sys::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};
    // SAFETY: 이미 정해졌으면 실패할 뿐이다.
    unsafe { SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2) };
}
