//! Windows 로그온 자동 실행 등록/해제. 사용자가 install/uninstall/setup을 실행할 때만 동작한다.
//! 먼저 작업 스케줄러(현재 사용자, /RL LIMITED), 거부되면 HKCU Run. 관리자 권한 불필요.
//! 트레이(ieum-connect-tray.exe)가 있으면 트레이를, 없으면 콘솔 exe의 `run --background`를 등록한다.

use std::path::Path;
use std::process::Command;

pub const TASK_NAME: &str = "ieum-connect";

/// 작업이 실행할 명령줄 (/TR 값): 콘솔 exe 상주 실행
pub fn task_command(exe: &Path, config: Option<&Path>) -> String {
    let mut s = format!("\"{}\" run --background", exe.display());
    if let Some(c) = config {
        s.push_str(&format!(" --config \"{}\"", c.display()));
    }
    s
}

/// 트레이 실행 명령줄 (창 없는 GUI exe라 로그온 때 콘솔 창이 뜨지 않음)
pub fn tray_command(tray: &Path, config: Option<&Path>) -> String {
    let mut s = format!("\"{}\"", tray.display());
    if let Some(c) = config {
        s.push_str(&format!(" --config \"{}\"", c.display()));
    }
    s
}

/// 같은 폴더의 트레이 exe 경로 (ieum-connect.exe 옆 ieum-connect-tray.exe)
pub fn tray_exe_beside(exe: &Path) -> std::path::PathBuf {
    let name = if cfg!(windows) { "ieum-connect-tray.exe" } else { "ieum-connect-tray" };
    exe.with_file_name(name)
}

/// HKCU Run의 기존 ieum-connect 값이 ieum-connect 실행 파일을 가리키는가 (그럴 때만 바꾸거나 지움)
pub fn points_to_ieum_connect(value: &str) -> bool {
    let v = value.to_ascii_lowercase();
    v.contains("ieum-connect") && v.contains(".exe")
}

/// `reg query <Run> /v ieum-connect` 출력에서 값 데이터
pub fn parse_reg_query_value(out: &str) -> Option<String> {
    for line in out.lines() {
        let t = line.trim();
        if !t.to_ascii_lowercase().starts_with(&TASK_NAME.to_ascii_lowercase()) {
            continue;
        }
        if let Some(i) = t.find("REG_SZ") {
            return Some(t[i + "REG_SZ".len()..].trim().to_string());
        }
        if let Some(i) = t.find("REG_EXPAND_SZ") {
            return Some(t[i + "REG_EXPAND_SZ".len()..].trim().to_string());
        }
    }
    None
}

/// schtasks /Create 인자 (시험 가능하도록 분리)
pub fn create_args(tr: &str, user: Option<&str>) -> Vec<String> {
    let mut v: Vec<String> = [
        "/Create", "/TN", TASK_NAME, "/TR", tr, "/SC", "ONLOGON", "/RL", "LIMITED", "/F",
    ]
    .iter()
    .map(|s| s.to_string())
    .collect();
    if let Some(u) = user {
        v.extend(["/RU".to_string(), u.to_string(), "/IT".to_string()]);
    }
    v
}

pub fn delete_args() -> Vec<String> {
    ["/Delete", "/TN", TASK_NAME, "/F"]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

fn current_user() -> Option<String> {
    let user = std::env::var("USERNAME").ok()?;
    match std::env::var("USERDOMAIN") {
        Ok(d) if !d.is_empty() => Some(format!("{d}\\{user}")),
        _ => Some(user),
    }
}

fn run_schtasks(args: &[String]) -> Result<String, String> {
    if !cfg!(windows) {
        return Err("install/uninstall은 Windows에서만 지원합니다".into());
    }
    let mut cmd = Command::new("schtasks");
    cmd.args(args);
    no_window(&mut cmd);
    let out = cmd.output().map_err(|e| format!("schtasks 실행 실패: {e}"))?;
    let text = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    )
    .trim()
    .to_string();
    if out.status.success() {
        Ok(text)
    } else {
        Err(format!(
            "schtasks 실패(코드 {:?}): {text}",
            out.status.code()
        ))
    }
}

pub const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

/// reg add 인자: 현재 사용자 시작 프로그램(관리자 권한 불필요)
pub fn run_key_add_args(tr: &str) -> Vec<String> {
    ["add", RUN_KEY, "/v", TASK_NAME, "/t", "REG_SZ", "/d", tr, "/f"]
        .iter()
        .map(|s| s.to_string())
        .collect()
}

fn run_reg(args: &[String]) -> Result<String, String> {
    let mut cmd = Command::new("reg");
    cmd.args(args);
    no_window(&mut cmd);
    let out = cmd.output().map_err(|e| format!("reg 실행 실패: {e}"))?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(format!("reg 실패(코드 {:?})", out.status.code()))
    }
}

/// 트레이(GUI 프로그램)에서 불러도 콘솔 창이 깜박이지 않게
fn no_window(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000);
    }
    #[cfg(not(windows))]
    let _ = cmd;
}

/// 현재 HKCU Run의 ieum-connect 값
fn current_run_value() -> Option<String> {
    let args: Vec<String> = ["query", RUN_KEY, "/v", TASK_NAME].iter().map(|s| s.to_string()).collect();
    run_reg(&args).ok().and_then(|o| parse_reg_query_value(&o))
}

/// 콘솔 exe 상주 실행 등록 (예전 방식)
pub fn install(exe: &Path, config: Option<&Path>) -> Result<String, String> {
    install_command(&task_command(exe, config))
}

/// 트레이 등록
pub fn install_tray(tray: &Path, config: Option<&Path>) -> Result<String, String> {
    install_command(&tray_command(tray, config))
}

/// 명령줄 하나를 로그온 자동 실행으로 등록
pub fn install_command(tr: &str) -> Result<String, String> {
    let tr = tr.to_string();
    if tr.chars().count() > 261 {
        return Err(format!(
            "작업 명령줄이 261자를 넘습니다({}자). 실행 파일을 짧은 경로로 옮기세요.",
            tr.chars().count()
        ));
    }
    let existing = current_run_value();
    match run_schtasks(&create_args(&tr, current_user().as_deref())) {
        Ok(m) => {
            // 예전에 HKCU Run에 등록한 ieum-connect가 있으면 두 번 뜨지 않게 지운다
            if existing.as_deref().map(points_to_ieum_connect).unwrap_or(false) {
                let _ = run_reg(&run_key_delete_args());
            }
            Ok(format!("작업 스케줄러에 로그온 작업을 등록했습니다. {m}"))
        }
        // Logon tasks need admin on many PCs; the per-user Run key does not.
        Err(task_err) => {
            if let Some(v) = &existing {
                if !points_to_ieum_connect(v) {
                    return Err(format!(
                        "{task_err} / 시작 프로그램에 같은 이름(ieum-connect)의 다른 항목이 있어 바꾸지 않았습니다: {v}"
                    ));
                }
            }
            run_reg(&run_key_add_args(&tr))
                .map(|_| "작업 스케줄러 등록이 거부되어 현재 사용자 시작 프로그램(HKCU Run)에 등록했습니다. 다음 로그인부터 자동 실행됩니다.".to_string())
                .map_err(|e| format!("{task_err} / 시작 프로그램 등록도 실패: {e}"))
        }
    }
}

fn run_key_delete_args() -> Vec<String> {
    ["delete", RUN_KEY, "/v", TASK_NAME, "/f"].iter().map(|s| s.to_string()).collect()
}

/// 로그온 자동 실행이 등록돼 있는가 (작업 스케줄러 또는 시작 프로그램)
pub fn registered() -> bool {
    let query: Vec<String> = ["/Query", "/TN", TASK_NAME].iter().map(|s| s.to_string()).collect();
    run_schtasks(&query).is_ok() || current_run_value().as_deref().is_some_and(points_to_ieum_connect)
}

pub fn uninstall() -> Result<String, String> {
    let task = run_schtasks(&delete_args());
    // 다른 프로그램이 같은 이름을 쓰면 지우지 않는다
    let reg = match current_run_value() {
        Some(v) if !points_to_ieum_connect(&v) => Err("다른 항목".to_string()),
        _ => run_reg(&run_key_delete_args()),
    };
    match (task, reg) {
        (Err(a), Err(_)) => Err(format!("등록된 자동 실행이 없습니다 ({a})")),
        _ => Ok("자동 실행 등록을 해제했습니다.".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn run_key_args_keep_command_as_one_value() {
        let tr = r#""C:\x y\ieum-connect.exe" run --background"#;
        let a = run_key_add_args(tr);
        assert_eq!(a[7], tr);
        assert!(a.contains(&"/f".to_string()));
    }

    #[test]
    fn tray_command_and_run_value_rules() {
        let tray = PathBuf::from(r"C:\Users\me\AppData\Local\Programs\ieum-connect\ieum-connect-tray.exe");
        assert_eq!(
            tray_command(&tray, None),
            r#""C:\Users\me\AppData\Local\Programs\ieum-connect\ieum-connect-tray.exe""#
        );
        assert!(tray_command(&tray, Some(Path::new(r"D:\c.toml"))).ends_with(r#" --config "D:\c.toml""#));
        assert_eq!(
            tray_exe_beside(Path::new(r"C:\x\ieum-connect.exe")).file_name().unwrap().to_string_lossy(),
            if cfg!(windows) { "ieum-connect-tray.exe" } else { "ieum-connect-tray" }
        );
        assert!(points_to_ieum_connect(r#""C:\Users\me\.ieum-connect\ieum-connect.exe" run --background"#));
        assert!(points_to_ieum_connect(r#""C:\P\IEUM-CONNECT-TRAY.EXE""#));
        assert!(!points_to_ieum_connect(r#""C:\Other\tool.exe""#));
        let out = "\r\nHKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Run\r\n    ieum-connect    REG_SZ    \"C:\\a b\\ieum-connect.exe\" run --background\r\n\r\n";
        assert_eq!(
            parse_reg_query_value(out).as_deref(),
            Some(r#""C:\a b\ieum-connect.exe" run --background"#)
        );
        assert_eq!(parse_reg_query_value("오류: 지정된 레지스트리 키 또는 값을 찾을 수 없습니다."), None);
    }

    #[test]
    fn builds_logon_task_args() {
        let exe = PathBuf::from(r"C:\Tools\ieum-connect.exe");
        let tr = task_command(&exe, None);
        assert_eq!(tr, r#""C:\Tools\ieum-connect.exe" run --background"#);
        let args = create_args(&tr, Some(r"PC\me"));
        let joined = args.join(" ");
        assert!(joined.contains("/SC ONLOGON"));
        assert!(joined.contains("/RL LIMITED"));
        assert!(joined.contains(r"/RU PC\me /IT"));
        assert!(!joined.contains("HIGHEST"));
        let cfg = PathBuf::from(r"D:\x y\config.toml");
        assert!(task_command(&exe, Some(&cfg)).ends_with(r#"--config "D:\x y\config.toml""#));
        assert_eq!(delete_args().join(" "), "/Delete /TN ieum-connect /F");
    }
}
