//! Node.js 자동 설치 시험 (Windows 전용). 실제 PowerShell로 돌리되 내려받는 곳은 127.0.0.1의 가짜 nodejs.org다.
//! 실제 설치 폴더·사용자 PATH·winget은 건드리지 않는다.
#![cfg(windows)]
use ieum_connect::install::{self, Ask, InstallHooks};
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::process::Command;

fn temp(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ieum-node-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn sha256(p: &Path) -> String {
    let o = Command::new("certutil").args(["-hashfile", p.to_str().unwrap(), "SHA256"]).output().unwrap();
    String::from_utf8_lossy(&o.stdout).lines().map(|l| l.replace(' ', "")).find(|l| l.len() == 64 && l.chars().all(|c| c.is_ascii_hexdigit())).unwrap()
}

/// 가짜 nodejs.org: v31은 장기 지원판이 아니고 v30.1.2가 최신 장기 지원판
fn site(d: &Path, sum: Option<&str>) -> String {
    let arch = if std::env::var("PROCESSOR_ARCHITECTURE").unwrap().contains("ARM64") { "arm64" } else { "x64" };
    let name = format!("node-v30.1.2-win-{arch}");
    let src = d.join("src").join(&name);
    std::fs::create_dir_all(src.join("node_modules/npm")).unwrap();
    std::fs::write(src.join("node.exe"), "fake").unwrap();
    std::fs::write(src.join("npm.cmd"), "@echo off\r\n").unwrap();
    let zip = d.join("node.zip");
    let tar = Path::new(&std::env::var("SystemRoot").unwrap()).join("System32/tar.exe");
    assert!(Command::new(tar).args(["-a", "-cf"]).arg(&zip).arg("-C").arg(d.join("src")).arg(&name).status().unwrap().success());
    let sum = sum.map(String::from).unwrap_or_else(|| sha256(&zip));
    let index = r#"[{"version":"v31.0.0","files":["win-x64-zip"],"lts":false},
{"version":"v30.1.2","files":["win-x64-zip"],"lts":"Name"},{"version":"v28.0.0","files":[],"lts":"Old"}]"#;
    let sums = format!("{}  node-v30.1.2-linux-x64.tar.gz\n{sum}  {name}.zip\n", "0".repeat(64));
    let body = std::fs::read(&zip).unwrap();
    let l = TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", l.local_addr().unwrap());
    std::thread::spawn(move || {
        for s in l.incoming().flatten() {
            let mut r = BufReader::new(s.try_clone().unwrap());
            let mut first = String::new();
            let _ = r.read_line(&mut first);
            loop {
                let mut h = String::new();
                if r.read_line(&mut h).unwrap_or(0) == 0 || h.trim().is_empty() {
                    break;
                }
            }
            let path = first.split(' ').nth(1).unwrap_or("").to_string();
            let (code, b): (u16, &[u8]) = match path.as_str() {
                "/index.json" => (200, index.as_bytes()),
                "/v30.1.2/SHASUMS256.txt" => (200, sums.as_bytes()),
                p if p == format!("/v30.1.2/{name}.zip") => (200, &body),
                _ => (404, b""),
            };
            let mut s = s;
            let _ = write!(s, "HTTP/1.1 {code} X\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", b.len());
            let _ = s.write_all(b);
        }
    });
    base
}

fn run(base: &str, dest: &Path, appdata: &Path) -> (bool, String) {
    let o = Command::new("powershell").args(install::node_zip_args(base, dest, false)).env("APPDATA", appdata).output().unwrap();
    (o.status.success(), String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr))
}

#[test]
fn installs_the_newest_lts_without_admin_or_questions() {
    let d = temp("ok");
    let base = site(&d, None);
    let dest = d.join("한글 폴더").join("ieum-node");
    let (ok, text) = run(&base, &dest, &d.join("roaming"));
    assert!(ok, "{text}");
    assert!(text.contains("Node.js v30.1.2 설치됨"), "글자가 깨지지 않음: {text}");
    assert!(dest.join("node.exe").is_file() && dest.join("npm.cmd").is_file());
    assert_eq!(std::fs::read_to_string(dest.join("node_modules/npm/npmrc")).unwrap(), "prefix=${APPDATA}\\npm");
    assert!(d.join("roaming/npm").is_dir());
    // 다시 하면 새것으로 바뀌고 찌꺼기가 남지 않음
    std::fs::write(dest.join("old.txt"), "x").unwrap();
    assert!(run(&base, &dest, &d.join("roaming")).0);
    assert!(!dest.join("old.txt").exists());
    let left: Vec<_> = std::fs::read_dir(dest.parent().unwrap()).unwrap().flatten().map(|e| e.file_name()).collect();
    assert_eq!(left, ["ieum-node"]);
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn a_changed_download_is_refused_and_the_old_copy_stays() {
    let d = temp("bad");
    let base = site(&d, Some(&"a".repeat(64)));
    let dest = d.join("ieum-node");
    std::fs::create_dir_all(&dest).unwrap();
    std::fs::write(dest.join("node.exe"), "old").unwrap();
    let (ok, text) = run(&base, &dest, &d.join("roaming"));
    assert!(!ok && text.contains("공식 파일과 다릅니다"), "{text}");
    assert_eq!(std::fs::read_to_string(dest.join("node.exe")).unwrap(), "old");
    assert!(!d.join("ieum-node.new").exists());
    let _ = std::fs::remove_dir_all(&d);
}

/// 압축본을 먼저, 안 되면 winget (약관 질문에 멈추지 않게 답을 미리 붙인다)
#[test]
fn falls_back_to_winget_without_a_prompt() {
    let d = temp("fallback");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // 실행할 수 없는 powershell: 첫 방법이 실패한 셈
    std::fs::write(bin.join("powershell.exe"), "x").unwrap();
    std::fs::write(bin.join("winget.cmd"), "@echo off\r\necho %*>>\"%~dp0order.log\"\r\necho @echo off>\"%~dp0npm.cmd\"\r\nexit /b 0\r\n").unwrap();
    let hooks = InstallHooks { live: false, progress: None, node_dirs: vec![d.join("ieum-node")], open_login: &|_, _| Err("시험".into()), has_env: &|_| false };
    let mut env = hooks.tool_env(vec![bin.clone()], ".COM;.EXE;.BAT;.CMD".into(), d.join("gem"));
    let (mut out, mut input) = (Vec::new(), std::io::empty());
    install::ensure_node(&mut env, &mut Ask { out: &mut out, input: &mut input, yes: true }).unwrap();
    let log = std::fs::read_to_string(bin.join("order.log")).unwrap();
    let lines: Vec<_> = log.lines().collect();
    let text = String::from_utf8(out).unwrap();
    assert!(text.contains("https://nodejs.org 공식 파일") && text.contains("실행 실패"), "압축본을 먼저 해 봄: {text}");
    assert_eq!(lines, ["install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements"]);
    let _ = std::fs::remove_dir_all(&d);
}

/// npm으로 설치한 도구는 있는데 Node.js가 없으면(지웠거나 옮김) Node.js만 채운다
#[test]
fn a_tool_that_lost_its_node_gets_node_back() {
    let d = temp("lost");
    let bin = d.join("bin");
    std::fs::create_dir_all(bin.join("node_modules")).unwrap();
    std::fs::write(bin.join("codex.cmd"), "@echo off\r\n").unwrap();
    std::fs::write(bin.join("winget.cmd"), "@echo off\r\necho @echo off>\"%~dp0npm.cmd\"\r\necho @echo off>\"%~dp0node.cmd\"\r\n").unwrap();
    let hooks = InstallHooks { live: false, progress: None, node_dirs: vec![], open_login: &|_, _| Err("시험".into()), has_env: &|_| false };
    let mut env = hooks.tool_env(vec![bin.clone()], ".COM;.EXE;.BAT;.CMD".into(), d.join("gem"));
    let (mut out, mut input) = (Vec::new(), std::io::empty());
    let r = install::ensure_cli(ieum_connect::clis::Cli::Codex, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: true });
    assert!(matches!(r, install::InstallResult::Present(_)), "{r:?}");
    assert!(bin.join("node.cmd").is_file());
    let _ = std::fs::remove_dir_all(&d);
}

/// 사용자 PATH: 있던 값과 %변수%는 그대로, 없는 폴더만 한 번 더한다 (시험용 레지스트리 자리에서)
#[test]
fn user_path_keeps_what_was_there() {
    let key = format!("Software\\ieum-connect-test-{}", std::process::id());
    let fns = include_str!("../../shared/node-install.ps1");
    let script = format!(
        "{fns}\n$k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('{key}'); $k.SetValue('Path', '%USERPROFILE%\\bin;C:\\keep;', 'ExpandString')\n\
         1..2 | ForEach-Object {{ Add-IeumUserPath @('C:\\new a', ($env:USERPROFILE + '\\bin\\')) '{key}' }}\n\
         Write-Output $k.GetValue('Path', '', 'DoNotExpandEnvironmentNames'); Write-Output $k.GetValueKind('Path'); $k.Close(); [Microsoft.Win32.Registry]::CurrentUser.DeleteSubKey('{key}')"
    );
    let o = Command::new("powershell").args(["-NoProfile", "-Command", &script]).output().unwrap();
    let text = String::from_utf8_lossy(&o.stdout).into_owned() + &String::from_utf8_lossy(&o.stderr);
    assert_eq!(text.lines().collect::<Vec<_>>(), ["%USERPROFILE%\\bin;C:\\keep;C:\\new a", "ExpandString"]);
}

/// 다른 방법으로 이미 설치한 Node.js는 winget으로만 바꾼다. 새 버전이 없어 실패해도 한 벌 더 설치하지 않는다
#[test]
fn an_existing_node_never_gets_a_second_copy() {
    let d = temp("twice");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("node.cmd"), "@echo off\r\necho v24.0.0\r\n").unwrap();
    std::fs::write(bin.join("powershell.exe"), "x").unwrap();
    std::fs::write(bin.join("winget.cmd"), "@echo off\r\necho no newer version\r\nexit /b 1\r\n").unwrap();
    let hooks = InstallHooks { live: false, progress: None, node_dirs: vec![d.join("ieum-node")], open_login: &|_, _| Err("시험".into()), has_env: &|_| false };
    let mut env = hooks.tool_env(vec![bin.clone()], ".COM;.EXE;.BAT;.CMD".into(), d.join("gem"));
    let (mut out, mut input) = (Vec::new(), std::io::empty());
    let e = install::ensure_node(&mut env, &mut Ask { out: &mut out, input: &mut input, yes: true }).unwrap_err();
    assert!(e.contains("새 버전이 없거나") && !e.contains("실행 실패"), "압축본은 해 보지 않음: {e}");
    let _ = std::fs::remove_dir_all(&d);
}
