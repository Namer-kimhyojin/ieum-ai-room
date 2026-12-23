//! CLI 설치·로그인 시험 (Windows 전용: 가짜 npm/winget/node/codex는 .cmd 셈)
//! - 실제 npm·winget·로그인은 실행하지 않는다 (프로그램은 시험 폴더에서만 찾음)
//! - 프로세스 PATH·사용자 설정도 건드리지 않는다 (live = false)
#![cfg(windows)]

use ieum_connect::clis::{Cli, Detected};
use ieum_connect::install::{self, Ask, InstallHooks, InstallResult, Login, LoginFn, ToolEnv};
use std::path::{Path, PathBuf};

fn temp_dir(tag: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("ieum-connect-cli-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

fn no_login(_: &Path, _: &[String]) -> Result<bool, String> {
    Err("시험: 로그인 창 없음".into())
}

fn no_env(_: &str) -> bool {
    false
}

fn env_with<'a>(dirs: Vec<PathBuf>, node_dirs: Vec<PathBuf>, gemini_dir: PathBuf, login: &'a LoginFn<'a>) -> ToolEnv<'a> {
    InstallHooks { live: false, progress: None, node_dirs, open_login: login, has_env: &no_env }.tool_env(dirs, ".COM;.EXE;.BAT;.CMD".into(), gemini_dir)
}

/// 가짜 codex: 버전·도움말, login status는 로그인 표시 파일이 있으면 로그인됨, login은 표시 파일 만들기
fn codex_script() -> String {
    "@echo off\r\n\
echo %*>>\"%~dp0codex.log\"\r\n\
if \"%~1\"==\"--version\" (echo codex-cli 0.179.0& exit /b 0)\r\n\
if \"%~1\"==\"--help\" (echo   --skip-git-repo-check  --ephemeral& exit /b 0)\r\n\
if \"%~2\"==\"--help\" (echo   --skip-git-repo-check  --ephemeral& exit /b 0)\r\n\
if \"%~1 %~2\"==\"login status\" goto st\r\n\
if \"%~1\"==\"login\" (echo ok>\"%~dp0logged-in\"& exit /b 0)\r\n\
exit /b 1\r\n\
:st\r\n\
if exist \"%~dp0logged-in\" (echo Logged in using ChatGPT& exit /b 0)\r\n\
echo Not logged in 1>&2\r\n\
exit /b 1\r\n"
        .to_string()
}

/// 가짜 npm: 호출 기록, --version, prefix -g → global 폴더, install -g <패키지> → stash의 셈을 global로 복사
fn fake_npm(bin: &Path, global: &Path, stash: &Path) {
    let mut s = format!(
        "@echo off\r\n\
echo %*>>\"%~dp0npm.log\"\r\n\
if \"%~1\"==\"--version\" (echo 10.9.0& exit /b 0)\r\n\
if \"%~1 %~2\"==\"prefix -g\" (echo {g}& exit /b 0)\r\n\
if not \"%~1 %~2\"==\"install -g\" exit /b 1\r\n",
        g = global.display()
    );
    for (pkg, name) in [("@openai/codex", "codex"), ("@google/gemini-cli", "gemini"), ("@anthropic-ai/claude-code", "claude")] {
        s.push_str(&format!(
            "if \"%~3\"==\"{pkg}\" (copy /y \"{st}\\{name}.cmd\" \"{g}\\{name}.cmd\" >nul& exit /b 0)\r\n",
            st = stash.display(),
            g = global.display()
        ));
    }
    s.push_str("exit /b 1\r\n");
    std::fs::write(bin.join("npm.cmd"), s).unwrap();
}

fn fake_node(dir: &Path, version: &str) {
    std::fs::write(dir.join("node.cmd"), format!("@echo off\r\necho {version}\r\n")).unwrap();
}

fn ask_with(input: &str) -> (Vec<u8>, std::io::Cursor<Vec<u8>>) {
    (Vec::new(), std::io::Cursor::new(input.as_bytes().to_vec()))
}

#[test]
fn install_asks_and_respects_decline() {
    let d = temp_dir("decline");
    let (bin, global, stash) = (d.join("bin"), d.join("global"), d.join("stash"));
    for p in [&bin, &global, &stash] {
        std::fs::create_dir_all(p).unwrap();
    }
    std::fs::write(stash.join("codex.cmd"), codex_script()).unwrap();
    fake_npm(&bin, &global, &stash);
    fake_node(&bin, "v22.1.0");
    let mut env = env_with(vec![bin.clone()], vec![], d.join("gem"), &no_login);

    // 거절 → npm 설치 실행 안 함
    let (mut out, mut input) = ask_with("n\n");
    let r = install::ensure_cli(Cli::Codex, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: false });
    assert_eq!(r, InstallResult::Declined);
    let text = String::from_utf8(out).unwrap();
    assert!(text.contains("Codex CLI가 없습니다. 지금 설치할까요? (npm install -g @openai/codex) [Y/n]: "), "{text}");
    let npm_log = std::fs::read_to_string(bin.join("npm.log")).unwrap_or_default();
    assert!(!npm_log.contains("install"), "{npm_log}");

    // Enter(동의) → npm install -g → npm prefix -g 폴더를 PATH에 더해 찾음
    let (mut out, mut input) = ask_with("\n");
    let r = install::ensure_cli(Cli::Codex, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: false });
    assert_eq!(r, InstallResult::Installed(global.join("codex.cmd")), "{}", String::from_utf8_lossy(&out));
    assert_eq!(env.path_dirs[0], global, "새 전역 폴더가 PATH 맨 앞");
    let npm_log = std::fs::read_to_string(bin.join("npm.log")).unwrap();
    assert!(npm_log.contains("install -g @openai/codex") && npm_log.contains("prefix -g"), "{npm_log}");

    // 이미 있으면 묻지 않음
    let (mut out, mut input) = ask_with("");
    let r = install::ensure_cli(Cli::Codex, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: false });
    assert_eq!(r, InstallResult::Present(global.join("codex.cmd")));
    assert!(out.is_empty());
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn installs_node_with_winget_when_missing() {
    let d = temp_dir("winget");
    let (bin, nodedir, global, stash) = (d.join("bin"), d.join("nodejs"), d.join("global"), d.join("stash"));
    for p in [&bin, &nodedir, &global, &stash] {
        std::fs::create_dir_all(p).unwrap();
    }
    std::fs::write(stash.join("gemini.cmd"), "@echo off\r\necho 0.74.1\r\n").unwrap();
    // winget install → nodejs 폴더에 node·npm 셈 만들기
    let npm_stash = d.join("npm-stash");
    std::fs::create_dir_all(&npm_stash).unwrap();
    fake_npm(&npm_stash, &global, &stash);
    fake_node(&npm_stash, "v24.0.0");
    std::fs::write(
        bin.join("winget.cmd"),
        format!(
            "@echo off\r\necho %*>>\"%~dp0winget.log\"\r\nif not \"%~1\"==\"install\" exit /b 1\r\ncopy /y \"{s}\\npm.cmd\" \"{n}\\npm.cmd\" >nul\r\ncopy /y \"{s}\\node.cmd\" \"{n}\\node.cmd\" >nul\r\nexit /b 0\r\n",
            s = npm_stash.display(),
            n = nodedir.display()
        ),
    )
    .unwrap();
    let mut env = env_with(vec![bin.clone()], vec![nodedir.clone()], d.join("gem"), &no_login);
    let (mut out, mut input) = ask_with("\n\n");
    let r = install::ensure_cli(Cli::Gemini, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: false });
    let text = String::from_utf8(out).unwrap();
    assert_eq!(r, InstallResult::Installed(global.join("gemini.cmd")), "{text}");
    assert!(text.contains("Gemini CLI가 없습니다. 지금 설치할까요? (npm install -g @google/gemini-cli) [Y/n]"), "{text}");
    assert!(text.contains("Node.js(npm)가 없습니다. 먼저 설치할까요? (winget install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements) [Y/n]"), "{text}");
    let wl = std::fs::read_to_string(bin.join("winget.log")).unwrap();
    assert_eq!(wl.trim(), "install -e --id OpenJS.NodeJS.LTS --source winget --accept-source-agreements --accept-package-agreements");
    assert!(env.path_dirs.contains(&nodedir));
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn no_node_no_winget_only_guides() {
    let d = temp_dir("nonode");
    let mut env = env_with(vec![d.join("empty")], vec![], d.join("gem"), &no_login);
    let (mut out, mut input) = ask_with("");
    // --yes여도 npm·winget이 없으면 안내만
    let r = install::ensure_cli(Cli::Claude, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: true });
    assert!(matches!(r, InstallResult::Failed(_)), "{r:?}");
    let text = String::from_utf8(out).unwrap();
    assert!(text.contains("Claude Code가 없습니다. 지금 설치할까요? (npm install -g @anthropic-ai/claude-code) [Y/n]: Y  (자동)"), "{text}");
    assert!(text.contains("https://nodejs.org"), "{text}");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn old_node_asks_for_update_first() {
    let d = temp_dir("oldnode");
    let (bin, global, stash) = (d.join("bin"), d.join("global"), d.join("stash"));
    for p in [&bin, &global, &stash] {
        std::fs::create_dir_all(p).unwrap();
    }
    fake_npm(&bin, &global, &stash);
    fake_node(&bin, "v18.20.0");
    let mut env = env_with(vec![bin.clone()], vec![], d.join("gem"), &no_login);
    // 설치 동의 → Node 20 필요 안내, winget 없음 → 실패 (npm install은 하지 않음)
    let (mut out, mut input) = ask_with("\n");
    let r = install::ensure_cli(Cli::Gemini, &mut env, &mut Ask { out: &mut out, input: &mut input, yes: false });
    assert!(matches!(r, InstallResult::Failed(_)), "{r:?}");
    let npm_log = std::fs::read_to_string(bin.join("npm.log")).unwrap_or_default();
    assert!(!npm_log.contains("install"), "{npm_log}");
    let _ = std::fs::remove_dir_all(&d);
}

#[test]
fn login_flow_and_status_table() {
    let d = temp_dir("login");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("codex.cmd"), codex_script()).unwrap();
    // 로그인 창 대신 같은 명령을 바로 실행 (가짜 codex login이 표시 파일을 만듦)
    let launched = std::cell::RefCell::new(Vec::<String>::new());
    let run_login = |p: &Path, args: &[String]| -> Result<bool, String> {
        launched.borrow_mut().push(format!("{} {}", p.file_name().unwrap().to_string_lossy(), args.join(" ")));
        let st = std::process::Command::new(p).args(args).status().map_err(|e| e.to_string())?;
        Ok(st.success())
    };
    let env = env_with(vec![bin.clone()], vec![], d.join("gem"), &run_login);

    // cli status: codex 있음·로그인 필요, 나머지 없음 → 설치 안내
    let st = install::status(&env);
    assert_eq!(st.cli(Cli::Codex).unwrap().login, Login::No);
    let table = install::format_status(&st);
    assert!(table.contains("codex    있음  0.179.0    로그인 필요 → ieum-connect cli login codex"), "{table}");
    assert!(table.contains("claude   없음") && table.contains("ieum-connect cli install claude"), "{table}");
    assert!(table.contains("Node.js  없음"), "{table}");

    let det = st.cli(Cli::Codex).unwrap().detected.clone();
    // --yes: 사람이 로그인해야 하므로 창을 열지 않고 안내만
    let (mut out, mut input) = ask_with("");
    let r = install::ensure_login(Cli::Codex, &det, &env, &mut Ask { out: &mut out, input: &mut input, yes: true }, false);
    assert_eq!(r, Login::No);
    assert!(String::from_utf8(out).unwrap().contains("codex login"));
    assert!(launched.borrow().is_empty());
    // 거절
    let (mut out, mut input) = ask_with("n\n");
    assert_eq!(install::ensure_login(Cli::Codex, &det, &env, &mut Ask { out: &mut out, input: &mut input, yes: false }, false), Login::No);
    assert!(launched.borrow().is_empty());
    // 동의 → 'codex login' 실행 후 다시 확인 → 로그인됨
    let (mut out, mut input) = ask_with("\n");
    let r = install::ensure_login(Cli::Codex, &det, &env, &mut Ask { out: &mut out, input: &mut input, yes: false }, false);
    let text = String::from_utf8(out).unwrap();
    assert_eq!(r, Login::Yes, "{text}");
    assert!(text.contains("Codex CLI 로그인이 필요합니다. 로그인 창을 열까요? (codex login) [Y/n]"), "{text}");
    assert_eq!(launched.borrow().as_slice(), ["codex.cmd login"]);
    // 이미 로그인됨 → 묻지 않음
    let (mut out, mut input) = ask_with("");
    assert_eq!(install::ensure_login(Cli::Codex, &det, &env, &mut Ask { out: &mut out, input: &mut input, yes: false }, false), Login::Yes);
    assert_eq!(launched.borrow().len(), 1);
    // 설치 안 된 CLI
    let (mut out, mut input) = ask_with("");
    let none = Detected::default();
    assert_eq!(install::ensure_login(Cli::Gemini, &none, &env, &mut Ask { out: &mut out, input: &mut input, yes: false }, true), Login::Unknown);
    assert!(String::from_utf8(out).unwrap().contains("ieum-connect cli install gemini"));
    let _ = std::fs::remove_dir_all(&d);
}

/// 창 화면의 연결 준비: 로그인이 필요하면 묻지 않고 창을 열고, 상태를 모르는 도구는 방금 설치했을 때만 연다
#[test]
fn window_setup_opens_login_when_needed() {
    let d = temp_dir("finish");
    let bin = d.join("bin");
    std::fs::create_dir_all(&bin).unwrap();
    std::fs::write(bin.join("codex.cmd"), codex_script()).unwrap();
    std::fs::write(bin.join("muse.cmd"), "@echo off\r\necho 1.2.3\r\n").unwrap();
    let launched = std::cell::RefCell::new(Vec::<String>::new());
    let run_login = |p: &Path, args: &[String]| -> Result<bool, String> {
        launched.borrow_mut().push(format!("{} {}", p.file_stem().unwrap().to_string_lossy(), args.join(" ")).trim().to_string());
        let st = std::process::Command::new(p).args(args).status().map_err(|e| e.to_string())?;
        Ok(st.success())
    };
    let env = env_with(vec![bin.clone()], vec![], d.join("gem"), &run_login);
    let st = install::status(&env);
    let run = |cli: Cli, open: bool, fresh: bool| {
        let det = st.cli(cli).unwrap().detected.clone();
        let (mut out, mut input) = ask_with("");
        install::finish_login(cli, &det, &env, &mut Ask { out: &mut out, input: &mut input, yes: true }, open, fresh)
    };
    assert_eq!(run(Cli::Codex, false, true), Login::No, "콘솔 --yes는 창을 열지 않음");
    assert_eq!(run(Cli::Muse, true, false), Login::Unknown, "쓰던 도구는 다시 로그인시키지 않음");
    assert!(launched.borrow().is_empty());
    assert_eq!(run(Cli::Codex, true, false), Login::Yes);
    assert_eq!(run(Cli::Codex, true, true), Login::Yes, "이미 로그인됐으면 열지 않음");
    run(Cli::Muse, true, true);
    assert_eq!(launched.borrow().as_slice(), ["codex login", "muse"]);
    let _ = std::fs::remove_dir_all(&d);
}

/// muse.cmd는 PowerShell 스크립트를 거쳐 실행된다 → 지시문이 나뉘거나 해석되지 않고 한 원소로 전달된다
#[test]
fn muse_prompt_survives_powershell_shim() {
    let d = temp_dir("museshim");
    std::fs::write(d.join("muse.cmd"), "@echo off\r\npowershell -NoProfile -ExecutionPolicy Bypass -File \"%~dp0launcher.ps1\" %*\r\n").unwrap();
    // 받은 인자를 다시 외부 프로그램(cmd 셈)에 넘겨 기록
    std::fs::write(d.join("real.cmd"), "@echo off\r\n>\"%~dp0args.txt\" echo [%1][%2][%3][%4][%5][%6][%7]\r\n").unwrap();
    std::fs::write(d.join("launcher.ps1"), "& \"$PSScriptRoot\\real.cmd\" @args\r\n").unwrap();
    let cmd = ieum_connect::clis::template(Cli::Muse, ieum_connect::config::Role::Muse, None, &d, &[]);
    let args: Vec<String> = cmd[1..].iter().map(|a| a.replace("{prompt}", "job #3 -p & echo hacked; $env:PATH `x`")).collect();
    let (ok, _, err) = ieum_connect::command::run_capture(&d.join("muse.cmd"), &args, std::time::Duration::from_secs(60)).unwrap();
    assert!(ok, "{err}");
    let got = std::fs::read_to_string(d.join("args.txt")).unwrap();
    assert_eq!(
        got.trim(),
        "[exec][--no-session-log][--approval-mode][never][--sandbox-network][restricted][\"job #3 -p & echo hacked; $env:PATH `x`\"]"
    );
    let _ = std::fs::remove_dir_all(&d);
}

/// codex 하위 셸 차단 인자가 .cmd 셈(cmd.exe 경유)을 거쳐도 한 원소 그대로 전달된다
#[test]
fn codex_env_guard_survives_batch_shim() {
    use ieum_connect::clis::{apply_codex_env_guard, CODEX_SHELL_ENV_GUARD};
    let d = temp_dir("guard");
    std::fs::write(d.join("codex.cmd"), "@echo off\r\n>\"%~dp0args.txt\" echo [%1][%2][%3][%4]\r\n").unwrap();
    let cmd: Vec<String> = ["codex", "exec", "{prompt}"].iter().map(|s| s.to_string()).collect();
    let guarded = apply_codex_env_guard(&cmd);
    assert_eq!(guarded[2..4], ["-c".to_string(), CODEX_SHELL_ENV_GUARD.to_string()]);
    let args: Vec<String> = guarded[1..].iter().map(|a| a.replace("{prompt}", "do job & echo hacked")).collect();
    let (ok, _, _) = ieum_connect::command::run_capture(&d.join("codex.cmd"), &args, std::time::Duration::from_secs(20)).unwrap();
    assert!(ok);
    let got = std::fs::read_to_string(d.join("args.txt")).unwrap();
    // 원소가 나뉘거나 해석되지 않음 (지시문은 따옴표로 감싸져 한 원소)
    assert_eq!(got.trim(), "[exec][-c][\"shell_environment_policy.exclude=['IEUM_*']\"][\"do job & echo hacked\"]");
    let _ = std::fs::remove_dir_all(&d);
}
