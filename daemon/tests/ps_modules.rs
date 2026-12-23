//! PowerShell 7 창에서 설치·실행하면 물려받는 PSModulePath 시험 (Windows 전용).
//! 그대로 두면 Windows PowerShell 5.1이 7판 부품을 먼저 찾아 Get-FileHash 등을 못 써서
//! 뮤즈·그록 공식 설치 스크립트가 CommandNotFoundException으로 멈춘다. 실제로 내려받거나 설치하지 않는다.
#![cfg(windows)]
use ieum_connect::install::{InstallHooks, InstallResult};
use std::path::{Path, PathBuf};
use std::process::Command;

fn temp(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ieum-psm-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

/// PowerShell 7.5의 부품 목록과 같은 모양 + Windows 기본 폴더 (7판이 실제로 넘기는 순서).
/// 5.1은 이 목록을 읽고 자기 dll을 불러와 irm·iex는 되지만, 5.1에서 함수인 Get-FileHash는 사라진다
fn seven(d: &Path) -> String {
    let m = d.join("ps7").join("Microsoft.PowerShell.Utility");
    std::fs::create_dir_all(&m).unwrap();
    std::fs::write(
        m.join("Microsoft.PowerShell.Utility.psd1"),
        "@{\r\nModuleVersion='7.0.0.0'\r\nCompatiblePSEditions=@('Core')\r\nPowerShellVersion='3.0'\r\nCmdletsToExport=@('Invoke-Expression','Invoke-RestMethod','Get-FileHash')\r\nFunctionsToExport=@()\r\nNestedModules=@('Microsoft.PowerShell.Commands.Utility.dll')\r\n}\r\n",
    )
    .unwrap();
    format!("{};{}\\System32\\WindowsPowerShell\\v1.0\\Modules", d.join("ps7").display(), std::env::var("SystemRoot").unwrap())
}

/// 실제 프로그램으로: 설치 스크립트를 도는 PowerShell에 7판 부품 목록을 넘기지 않는다
#[test]
fn install_scripts_do_not_inherit_powershell_7_modules() {
    let d = temp("inherit");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    // 진짜 PowerShell로 Get-FileHash만 해 보는 가짜 powershell (받은 설치 명령은 실행하지 않음)
    std::fs::write(
        bin.join("powershell.cmd"),
        "@echo off\r\n\"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe\" -NoProfile -Command \"(Get-FileHash $env:SystemRoot\\win.ini).Algorithm\" > \"%~dp0out.txt\" 2>&1\r\nexit /b 1\r\n",
    )
    .unwrap();
    let out = Command::new(env!("CARGO_BIN_EXE_ieum-connect"))
        .args(["--config", d.join("config.toml").to_str().unwrap(), "cli", "install", "muse", "--yes"])
        .env("PATH", &bin)
        .envs(["LOCALAPPDATA", "APPDATA", "USERPROFILE", "ProgramFiles", "GROK_HOME"].map(|k| (k, d.join("home"))))
        .env("PSModulePath", seven(&d))
        .output()
        .unwrap();
    let got = std::fs::read(bin.join("out.txt")).map(|b| String::from_utf8_lossy(&b).into_owned());
    assert_eq!(got.as_deref().map(str::trim).ok(), Some("SHA256"), "{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    let _ = std::fs::remove_dir_all(&d);
}

/// PowerShell 오류는 마지막 줄(FullyQualifiedErrorId)이 아니라 까닭이 적힌 줄을 보여 준다
#[test]
fn a_failed_script_shows_the_reason_not_the_error_id() {
    let d = temp("reason");
    let real = Path::new(&std::env::var("SystemRoot").unwrap()).join("System32\\WindowsPowerShell\\v1.0");
    let lines = std::cell::RefCell::new(Vec::<String>::new());
    let progress = |l: &str| lines.borrow_mut().push(l.to_string());
    let hooks = InstallHooks { live: false, progress: Some(&progress), node_dirs: vec![], open_login: &|_, _| Err("시험".into()), has_env: &|_| false };
    let mut env = hooks.tool_env(vec![real], ".COM;.EXE;.BAT;.CMD".into(), d.join("gem"));
    let (mut out, mut input) = (Vec::new(), std::io::empty());
    let mut ask = ieum_connect::install::Ask { out: &mut out, input: &mut input, yes: true };
    let r = ieum_connect::install::install_by_script(ieum_connect::clis::Cli::Muse, "\"`$ErrorActionPreference='Stop'; Get-IeumNothing 1\" | iex", &mut env, &mut ask);
    let InstallResult::Failed(m) = r else { panic!("{r:?}") };
    println!("{m}");
    assert!(m.starts_with("Muse Code 설치 실패") && m.contains("Get-IeumNothing"), "{m}");
    assert!(!m.contains("FullyQualifiedErrorId") && !m.contains('\u{fffd}'), "{m}");
    // 공식 스크립트는 실패를 적고도 정상 종료할 때가 있다(그록) → 적힌 까닭을 함께 보여 준다
    let r = ieum_connect::install::install_by_script(ieum_connect::clis::Cli::Grok, "[Console]::Error.WriteLine('install.ps1: could not download')", &mut env, &mut ask);
    assert!(matches!(&r, InstallResult::Failed(m) if m.contains("could not download")), "{r:?}");
    let _ = std::fs::remove_dir_all(&d);
}
