//! 설치 프로그램 `ieum-connect-setup.exe` (Windows): 두 실행 파일을 안에 담고 있다가 내 계정 폴더에 풀고 연결 창을 연다.
//! 관리자 권한·PowerShell·인터넷 내려받기 없이 설치된다. 협업실의 설치 명령(connect.ps1)과 같은 자리에 같은 파일을 둔다.
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// 설치 폴더: %LOCALAPPDATA%\Programs\ieum-connect
pub fn install_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").filter(|v| !v.is_empty()).map(|p| Path::new(&p).join("Programs").join("ieum-connect"))
}

/// 실행 파일에 적힌 버전. 파일이 없거나 버전 정보가 없으면(0.11.2 앞) None
#[cfg(windows)]
pub fn file_version(path: &Path) -> Option<(u32, u32, u32)> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW, VS_FIXEDFILEINFO};
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: 0으로 끝나는 경로와 물어본 크기만큼의 버퍼를 넘기고, 돌려받은 위치는 그 버퍼가 살아 있는 동안만 읽는다
    unsafe {
        let mut info = vec![0u8; GetFileVersionInfoSizeW(name.as_ptr(), std::ptr::null_mut()) as usize];
        let (mut at, mut len) = (std::ptr::null_mut(), 0u32);
        let found = !info.is_empty()
            && GetFileVersionInfoW(name.as_ptr(), 0, info.len() as u32, info.as_mut_ptr().cast()) != 0
            && VerQueryValueW(info.as_ptr().cast(), [b'\\' as u16, 0].as_ptr(), &mut at, &mut len) != 0
            && len as usize >= std::mem::size_of::<VS_FIXEDFILEINFO>();
        found.then(|| {
            let v = at.cast::<VS_FIXEDFILEINFO>().read_unaligned();
            (v.dwFileVersionMS >> 16, v.dwFileVersionMS & 0xffff, v.dwFileVersionLS >> 16)
        })
    }
}

const TRAY: &str = "ieum-connect-tray.exe";

fn at(dir: &Path, name: &str, kind: &str) -> PathBuf {
    match kind {
        "old" => dir.join(format!("{name}.{}.old", std::process::id())),
        _ => dir.join(format!("{name}.{kind}")),
    }
}

/// 백신이 새 파일을 살피는 동안에는 이름을 바꿀 수 없다. 2초까지 다시 해 본다
fn rename(from: &Path, to: &Path) -> std::io::Result<()> {
    for _ in 0..9 {
        if std::fs::rename(from, to).is_ok() {
            return Ok(());
        }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
    std::fs::rename(from, to)
}

/// 앞 설치가 남긴 파일 지우기. 아직 실행 중인 옛 파일은 지워지지 않고 다음 설치 때 지운다
fn clean(dir: &Path) {
    for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if f.path().extension().is_some_and(|x| x == "old" || x == "download") {
            let _ = std::fs::remove_file(f.path());
        }
    }
}

/// 지난번에 되돌리지 못한 앞 버전(.keep)을 제자리에 돌려놓는다. 바꾸다 꺼져서 자리가 비었으면 .old를 쓴다
fn recover(dir: &Path, files: &[(&str, &[u8])]) {
    for (name, _) in files {
        let (target, keep) = (dir.join(name), at(dir, name, "keep"));
        if keep.exists() {
            let _ = std::fs::remove_file(&target);
        }
        if target.exists() {
            continue;
        }
        let left = |f: &std::fs::DirEntry| f.file_name().to_str().is_some_and(|n| n.starts_with(&format!("{name}.")) && n.ends_with(".old"));
        let old = if keep.exists() { Some(keep) } else { std::fs::read_dir(dir).into_iter().flatten().flatten().find(left).map(|f| f.path()) };
        if let Some(old) = old {
            let _ = rename(&old, &target);
        }
    }
}

/// 새 파일을 옆에 써 둔다. 쓰던 도구를 끄기 전에 하므로, 자리가 모자라거나 막히면 아무것도 바뀌지 않는다
fn stage(dir: &Path, files: &[(&str, &[u8])]) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| format!("설치 폴더를 만들지 못했습니다: {e}"))?;
    clean(dir);
    files.iter().try_for_each(|(name, body)| std::fs::write(at(dir, name, "download"), body).map_err(|e| format!("파일을 쓰지 못했습니다: {e}")))
}

fn swap(dir: &Path, files: &[(&str, &[u8])]) -> Result<(), String> {
    for (name, _) in files {
        let target = dir.join(name);
        if target.exists() {
            rename(&target, &at(dir, name, "old")).map_err(|e| format!("쓰던 파일을 바꾸지 못했습니다: {e}"))?;
        }
        rename(&at(dir, name, "download"), &target).map_err(|e| format!("새 파일로 바꾸지 못했습니다: {e}"))?;
    }
    Ok(())
}

/// 바꾼 파일을 모두 앞 버전으로 되돌린다. 하나라도 되돌리지 못하면 앞 버전을 .keep으로 남기고 false.
/// .keep이 이미 있으면 그것이 앞 버전이고 .old는 지난번에 막힌 파일이므로 덮어쓰지 않는다
fn restore(dir: &Path, files: &[(&str, &[u8])]) -> bool {
    let mut all = true;
    for (name, _) in files {
        let (target, old) = (dir.join(name), at(dir, name, "old"));
        if old.exists() {
            let _ = std::fs::remove_file(&target);
            if rename(&old, &target).is_err() {
                let keep = at(dir, name, "keep");
                if !keep.exists() {
                    let _ = rename(&old, &keep);
                }
                all = false;
            }
        }
    }
    all
}

fn hidden(program: &Path, args: &[&str]) -> Command {
    let mut c = Command::new(program);
    c.args(args).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    c
}

/// 이 폴더 안에서 켜진 연결 도구만 끈다. 다른 곳에서 켠 같은 이름의 프로그램은 건드리지 않는다
#[cfg(windows)]
pub fn stop_in(dir: &Path) -> usize {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
        PROCESS_TERMINATE,
    };
    let mut inside = dir.to_string_lossy().to_lowercase();
    inside.push('\\');
    let mut stopped = 0;
    // SAFETY: 연 핸들은 모두 닫고, 버퍼 길이는 실제 크기로 넘긴다
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == INVALID_HANDLE_VALUE {
            return 0;
        }
        let mut e: PROCESSENTRY32W = std::mem::zeroed();
        e.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snap, &mut e) != 0;
        while more {
            let p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, 0, e.th32ProcessID);
            if !p.is_null() {
                let mut path = [0u16; 1024];
                let mut len = path.len() as u32;
                if QueryFullProcessImageNameW(p, 0, path.as_mut_ptr(), &mut len) != 0
                    && String::from_utf16_lossy(&path[..len as usize]).to_lowercase().starts_with(&inside)
                    && TerminateProcess(p, 0) != 0
                {
                    WaitForSingleObject(p, 10_000);
                    stopped += 1;
                }
                CloseHandle(p);
            }
            more = Process32NextW(snap, &mut e) != 0;
        }
        CloseHandle(snap);
    }
    stopped
}

/// 켜져 있던 연결 도구를 끄고, 풀고, 연결 창을 연다
pub fn install(files: &[(&str, &[u8])]) -> Result<(), String> {
    let dir = install_dir().ok_or("내 계정 폴더를 찾지 못했습니다")?;
    let lock = std::env::temp_dir().join("ieum-connect-setup.lock");
    let busy = || say("이미 설치하고 있습니다. 잠시 기다리면 연결 창이 열립니다.");
    one_at_a_time(&lock, busy, || install_in(&dir, files, &|program, args| hidden(program, args).spawn().map(|_| ())))
}

/// 두 번 눌러 둘이 함께 돌면 서로의 파일을 지운다. 먼저 연 것만 설치하고 나머지는 알리고 끝낸다
fn one_at_a_time(lock: &Path, busy: impl FnOnce(), work: impl FnOnce() -> Result<(), String>) -> Result<(), String> {
    let held = crate::lock::acquire(lock);
    if held.is_err() && crate::lock::is_held(lock) {
        busy();
        return Ok(());
    }
    work()
}

/// 어디서 실패하든 두 파일을 함께 되돌리고, 껐던 도구는 다시 켠다
fn install_in(dir: &Path, files: &[(&str, &[u8])], open: &dyn Fn(&Path, &[&str]) -> std::io::Result<()>) -> Result<(), String> {
    let tray = dir.join(TRAY);
    let start = || {
        open(&tray, &["--setup"]).map_err(|_| {
            "이 PC가 프로그램 실행을 막았습니다 (백신이나 회사·학교 PC 설정).\n다른 PC에서 하거나, 협업실의 ‘비서 연결하기’에서 PC 없이 쓰는 방법을 고르세요.".to_string()
        })
    };
    recover(dir, files);
    // 예전에 받아 둔 설치 파일이면 더 새 버전을 덮어쓰지 않는다. 쓰던 도구도 끄지 않고 연결 창만 연다
    if files.iter().all(|(name, _)| file_version(&dir.join(name)) > crate::update::parse(crate::update::CURRENT)) {
        return start();
    }
    let mut stopped = 0;
    let done = stage(dir, files).and_then(|()| {
        stopped = stop_in(dir);
        swap(dir, files)?;
        start()
    });
    let kept = done.is_err() && files.iter().any(|(name, _)| at(dir, name, "old").exists());
    let back = done.is_ok() || restore(dir, files);
    if done.is_err() {
        if stopped > 0 && tray.is_file() {
            let _ = open(&tray, &[]);
        }
    }
    // 되돌리지 못했으면 앞 버전이 마지막 남은 것이므로 지우지 않는다
    if back {
        clean(dir);
    }
    if done.is_ok() {
        files.iter().for_each(|(name, _)| drop(std::fs::remove_file(at(dir, name, "keep"))));
    }
    done.map_err(|e| match (kept, back) {
        (true, true) => format!("{e}\n쓰던 버전은 그대로 두었습니다."),
        (true, false) => format!("{e}\n쓰던 버전으로 되돌리지 못했습니다. 컴퓨터를 껐다 켠 뒤 이 설치 파일을 다시 여세요."),
        _ => e,
    })
}

/// 알림 창 하나
#[cfg(windows)]
pub fn say(text: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONWARNING};
    let wide = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
    // SAFETY: 0으로 끝나는 문자열 두 개만 넘긴다
    unsafe { MessageBoxW(std::ptr::null_mut(), wide(text).as_ptr(), wide("이음 PC 연결 도구 설치").as_ptr(), MB_ICONWARNING) };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stops_only_programs_in_that_folder() {
        let dir = std::env::temp_dir().join(format!("ieum-stop-{}", std::process::id()));
        let (mine, other) = (dir.join("앱"), dir.join("앱 2"));
        let timeout = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("PING.EXE");
        let run = |d: &Path| {
            std::fs::create_dir_all(d).unwrap();
            std::fs::copy(&timeout, d.join("ieum-connect-tray.exe")).unwrap();
            hidden(&d.join("ieum-connect-tray.exe"), &["-n", "60", "127.0.0.1"]).spawn().unwrap()
        };
        let (mut a, mut b) = (run(&mine), run(&other));
        let n = stop_in(&mine);
        let (gone, alive) = (a.wait().is_ok(), b.try_wait().unwrap().is_none());
        b.kill().unwrap();
        b.wait().unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!((n, gone, alive), (1, true, true));
    }

    #[test]
    fn a_second_installer_waits_for_the_first() {
        let lock = std::env::temp_dir().join(format!("ieum-setup-{}.lock", std::process::id()));
        let told = std::cell::Cell::new(0);
        let busy = || told.set(told.get() + 1);
        one_at_a_time(&lock, busy, || {
            one_at_a_time(&lock, busy, || panic!("먼저 연 설치가 끝나지 않았다"))?;
            assert_eq!(told.get(), 1);
            Err("첫 설치의 결과".into())
        })
        .unwrap_err();
        let ran = std::cell::Cell::new(false);
        one_at_a_time(&lock, busy, || Ok(ran.set(true))).unwrap();
        assert_eq!((told.get(), ran.get()), (1, true), "앞 설치가 끝나면 다시 설치할 수 있다");
        std::fs::remove_file(&lock).unwrap();
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut left: Vec<_> = std::fs::read_dir(dir).unwrap().map(|f| f.unwrap().file_name().into_string().unwrap()).collect();
        left.sort();
        left
    }

    #[test]
    fn places_and_replaces_files() {
        let dir = std::env::temp_dir().join(format!("ieum-bundle-{}", std::process::id()));
        let read = |n: &str| std::fs::read(dir.join(n)).unwrap();
        let opened = std::cell::Cell::new(0);
        let put = |files: &[(&str, &[u8])]| {
            install_in(&dir, files, &|_, _| {
                opened.set(opened.get() + 1);
                Ok(())
            })
            .unwrap()
        };
        put(&[("a.exe", b"1"), ("b.exe", b"2")]);
        std::fs::write(dir.join("설정.toml"), "그대로").unwrap();
        // 쓰는 중인 파일(지울 수 없음)이 있어도 새 파일로 바뀐다
        let busy = std::fs::File::open(dir.join("a.exe")).unwrap();
        put(&[("a.exe", b"3"), ("b.exe", b"4")]);
        drop(busy);
        assert_eq!((read("a.exe"), read("b.exe")), (b"3".to_vec(), b"4".to_vec()));
        put(&[("a.exe", b"5")]);
        assert_eq!(names(&dir), ["a.exe", "b.exe", "설정.toml"], "찌꺼기를 남기지 않고 다른 파일은 건드리지 않음");
        assert_eq!(opened.get(), 3);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 예전에 받아 둔 설치 파일을 열어도 새 버전을 덮어쓰지 않고, 쓰던 도구를 끄지 않은 채 연결 창만 연다
    #[test]
    fn an_older_installer_keeps_the_newer_version() {
        let dir = std::env::temp_dir().join(format!("ieum-bundle-newer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // 버전 정보가 이음보다 큰(10.x) 실제 프로그램
        let ping = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("PING.EXE");
        let newer = std::fs::read(&ping).unwrap();
        let (tray, exe) = (dir.join(TRAY), dir.join("ieum-connect.exe"));
        std::fs::copy(&ping, &tray).unwrap();
        std::fs::copy(&ping, &exe).unwrap();
        let files: [(&str, &[u8]); 2] = [("ieum-connect.exe", b"old"), (TRAY, b"old")];
        let calls = std::cell::RefCell::new(Vec::new());
        let open = |_: &Path, args: &[&str]| {
            calls.borrow_mut().push(args.join(" "));
            Ok(())
        };
        let mut running = hidden(&tray, &["-n", "60", "127.0.0.1"]).spawn().unwrap();
        install_in(&dir, &files, &open).unwrap();
        let alive = running.try_wait().unwrap().is_none();
        running.kill().unwrap();
        running.wait().unwrap();
        assert!(alive, "쓰던 도구를 끄지 않음");
        assert_eq!(*calls.borrow(), ["--setup"]);
        assert_eq!((std::fs::read(&tray).unwrap() == newer, std::fs::read(&exe).unwrap() == newer), (true, true));
        assert_eq!(names(&dir), [TRAY, "ieum-connect.exe"]);
        // 한쪽만 새 버전이거나 하나가 없으면 두 파일을 같은 버전으로 맞춘다
        for broken in [Some("앞 버전"), None] {
            std::fs::copy(&ping, &exe).unwrap();
            match broken {
                Some(t) => std::fs::write(&tray, t).unwrap(),
                None => std::fs::remove_file(&tray).unwrap(),
            }
            install_in(&dir, &files, &open).unwrap();
            assert_eq!((std::fs::read(&tray).unwrap(), std::fs::read(&exe).unwrap()), (b"old".to_vec(), b"old".to_vec()));
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 두 파일 중 하나만 바뀐 채로 남지 않는다. 쓰던 도구를 껐으면 다시 켠다
    #[test]
    fn a_failed_install_leaves_the_old_version_running() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("ieum-bundle-back-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let ping = PathBuf::from(std::env::var_os("SystemRoot").unwrap()).join("System32").join("PING.EXE");
        let before = std::fs::read(&ping).unwrap();
        let tray = dir.join(TRAY);
        std::fs::copy(&ping, &tray).unwrap();
        std::fs::write(dir.join("ieum-connect.exe"), "앞 버전").unwrap();
        let files: [(&str, &[u8]); 2] = [(TRAY, b"new"), ("ieum-connect.exe", b"new")];
        let calls = std::cell::RefCell::new(Vec::new());
        let blocked = |_: &Path, args: &[&str]| {
            calls.borrow_mut().push(args.join(" "));
            if args.is_empty() { Ok(()) } else { Err(std::io::Error::other("막힘")) }
        };
        let mut running = hidden(&tray, &["-n", "60", "127.0.0.1"]).spawn().unwrap();
        // 새 프로그램을 백신이 막은 경우
        let e = install_in(&dir, &files, &blocked).unwrap_err();
        running.wait().unwrap();
        assert!(e.contains("막았습니다") && e.contains("쓰던 버전"), "{e}");
        assert_eq!(*calls.borrow(), ["--setup", ""], "쓰던 도구를 다시 켬");
        assert_eq!(std::fs::read(&tray).unwrap(), before);
        // 두 번째 파일을 바꿀 수 없는 경우: 첫 번째 파일도 되돌린다
        let lock = std::fs::OpenOptions::new().read(true).share_mode(0).open(dir.join("ieum-connect.exe")).unwrap();
        calls.borrow_mut().clear();
        assert!(install_in(&dir, &files, &blocked).is_err());
        drop(lock);
        assert!(calls.borrow().is_empty(), "켜져 있지 않았으면 켜지 않음");
        assert_eq!(std::fs::read(&tray).unwrap(), before);
        assert_eq!(std::fs::read_to_string(dir.join("ieum-connect.exe")).unwrap(), "앞 버전");
        assert_eq!(names(&dir), [TRAY, "ieum-connect.exe"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// 백신이 새 파일을 붙잡아 되돌릴 수 없으면 앞 버전을 지우지 않고, 다음 설치 때 제자리에 돌려놓는다
    #[test]
    fn a_failed_restore_keeps_the_old_file_for_next_time() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("ieum-bundle-held-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join(TRAY), "앞 버전").unwrap();
        let files: [(&str, &[u8]); 1] = [(TRAY, b"new")];
        let held = std::cell::RefCell::new(None);
        let e = install_in(&dir, &files, &|tray, _| {
            *held.borrow_mut() = Some(std::fs::OpenOptions::new().read(true).share_mode(1).open(tray)?);
            Err(std::io::Error::other("막힘"))
        })
        .unwrap_err();
        assert!(!e.contains("그대로") && e.contains("다시"), "{e}");
        assert_eq!(names(&dir).len(), 2, "앞 버전을 지우지 않음");
        // 막힌 새 파일이 그 자리에 남은 채 다시 설치했는데 또 막힌 경우: 막힌 파일이 아니라 앞 버전이 돌아온다
        held.borrow_mut().take();
        let e = install_in(&dir, &files, &|_, _| Err(std::io::Error::other("막힘"))).unwrap_err();
        assert!(e.contains("쓰던 버전은 그대로"), "{e}");
        assert_eq!(std::fs::read_to_string(dir.join(TRAY)).unwrap(), "앞 버전");
        assert_eq!(names(&dir), [TRAY]);
        // 앞 버전이 이미 따로 남아 있는데 또 되돌리지 못하면, 막힌 파일로 덮어쓰지 않는다
        std::fs::write(at(&dir, TRAY, "keep"), "앞 버전").unwrap();
        std::fs::write(dir.join(TRAY), "막힌 파일 2").unwrap();
        std::fs::write(at(&dir, TRAY, "old"), "막힌 파일 1").unwrap();
        let holding = std::fs::OpenOptions::new().read(true).share_mode(1).open(dir.join(TRAY)).unwrap();
        assert!(!restore(&dir, &files));
        drop(holding);
        assert_eq!(std::fs::read_to_string(at(&dir, TRAY, "keep")).unwrap(), "앞 버전");
        install_in(&dir, &files, &|_, _| Err(std::io::Error::other("막힘"))).unwrap_err();
        assert_eq!((names(&dir), std::fs::read_to_string(dir.join(TRAY)).unwrap()), (vec![TRAY.to_string()], "앞 버전".to_string()));
        // 파일을 바꾸는 도중 컴퓨터가 꺼져 자리가 빈 경우
        std::fs::rename(dir.join(TRAY), dir.join(format!("{TRAY}.1.old"))).unwrap();
        install_in(&dir, &files, &|_, _| Err(std::io::Error::other("막힘"))).unwrap_err();
        assert_eq!(std::fs::read_to_string(dir.join(TRAY)).unwrap(), "앞 버전");
        // 성공하면 남겨 둔 것이 없다
        std::fs::write(dir.join(format!("{TRAY}.keep")), "앞 버전").unwrap();
        install_in(&dir, &files, &|_, _| Ok(())).unwrap();
        assert_eq!((names(&dir), std::fs::read(dir.join(TRAY)).unwrap()), (vec![TRAY.to_string()], b"new".to_vec()));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
