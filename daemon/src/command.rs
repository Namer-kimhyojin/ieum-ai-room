//! 에이전트 CLI 실행: 자리표시자 치환(argv 원소 안에서만), 실행 파일 찾기, 제한 시간, 출력 수집.
//! 셸을 거치지 않는다. Windows의 .cmd/.bat 셈(shim)은 Rust 표준 라이브러리의 안전한
//! 배치 인자 이스케이프(cmd.exe /c 경유)를 사용하며, 이때 줄바꿈은 공백으로 바꾼다.

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

/// 로그에 남길 출력 최대 글자 수
pub const OUTPUT_LOG_CHARS: usize = 4000;
/// 메모리에 모을 출력 최대 바이트 (나머지는 읽고 버림)
pub const OUTPUT_CAPTURE_BYTES: usize = 256 * 1024;
/// 자식 종료 뒤 출력 수집 스레드를 기다리는 최대 시간.
/// 손자 프로세스가 파이프를 물고 있어도 이 시간 뒤에는 모은 출력만 쓰고 넘어간다.
pub const OUTPUT_GRACE: Duration = Duration::from_secs(5);

/// 자리표시자 값
#[derive(Debug, Clone, Default)]
pub struct Vars {
    pub prompt: String,
    pub role: String,
    pub scope: String,
    pub id: String,
    pub action: String,
}

impl Vars {
    fn lookup(&self, name: &str) -> Option<&str> {
        match name {
            "prompt" => Some(&self.prompt),
            "role" => Some(&self.role),
            "scope" => Some(&self.scope),
            "id" => Some(&self.id),
            "action" => Some(&self.action),
            _ => None,
        }
    }
}

/// argv 원소 하나 안에서 {prompt},{role},{scope},{id},{action}을 한 번에 치환한다.
/// 치환된 값은 다시 해석하지 않으며(값 속 {role} 등은 그대로), 원소를 나누지 않는다.
pub fn substitute(arg: &str, vars: &Vars) -> String {
    let mut out = String::with_capacity(arg.len());
    let mut rest = arg;
    while let Some(start) = rest.find('{') {
        out.push_str(&rest[..start]);
        let after = &rest[start + 1..];
        match after.find('}') {
            Some(end) => {
                let name = &after[..end];
                match vars.lookup(name) {
                    Some(v) => {
                        out.push_str(v);
                        rest = &after[end + 1..];
                    }
                    None => {
                        out.push('{');
                        rest = after;
                    }
                }
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }
    out.push_str(rest);
    out
}

/// command 배열을 치환해 (프로그램, 인자들)로 만든다. 프로그램(첫 원소)은 치환하지 않는다.
pub fn build_argv(command: &[String], vars: &Vars) -> Result<(String, Vec<String>), String> {
    let (prog, args) = command
        .split_first()
        .ok_or_else(|| "command가 비어 있습니다".to_string())?;
    Ok((
        prog.clone(),
        args.iter().map(|a| substitute(a, vars)).collect(),
    ))
}

/// Windows에서 셸 없이 실행 가능한 확장자
const RUNNABLE_EXTS: [&str; 4] = [".com", ".exe", ".bat", ".cmd"];

pub fn is_batch(path: &Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .as_deref(),
        Some("bat") | Some("cmd")
    )
}

/// 실행 파일 찾기. path_dirs/pathext를 인자로 받아 시험 가능하게 한다.
/// - 경로 구분자가 있으면 그 경로(확장자 없으면 PATHEXT 순서로 보완)
/// - 없으면 PATH 폴더를 순서대로 검색
/// - Windows에서는 .com/.exe/.bat/.cmd만 허용(.ps1/.js/.vbs 등은 거부)
pub fn resolve_program_in(
    program: &str,
    path_dirs: &[PathBuf],
    pathext: &str,
    windows: bool,
) -> Result<PathBuf, String> {
    let exts: Vec<String> = if windows {
        let mut v: Vec<String> = pathext
            .split(';')
            .map(|e| e.trim().to_ascii_lowercase())
            .filter(|e| RUNNABLE_EXTS.contains(&e.as_str()))
            .collect();
        if v.is_empty() {
            v = RUNNABLE_EXTS.iter().map(|s| s.to_string()).collect();
        }
        v
    } else {
        Vec::new()
    };
    let p = Path::new(program);
    let has_ext = p.extension().is_some();
    let candidates = |base: &Path| -> Vec<PathBuf> {
        let mut c = Vec::new();
        if windows {
            if has_ext {
                let ext = format!(
                    ".{}",
                    base.extension()
                        .and_then(|e| e.to_str())
                        .unwrap_or("")
                        .to_ascii_lowercase()
                );
                if RUNNABLE_EXTS.contains(&ext.as_str()) {
                    c.push(base.to_path_buf());
                }
            } else {
                for e in &exts {
                    let mut s = base.as_os_str().to_os_string();
                    s.push(e);
                    c.push(PathBuf::from(s));
                }
            }
        } else {
            c.push(base.to_path_buf());
        }
        c
    };
    let is_file = |c: &Path| c.is_file();
    if p.components().count() > 1 || p.is_absolute() {
        for c in candidates(p) {
            if is_file(&c) {
                return Ok(c);
            }
        }
        if windows && has_ext && !is_batch(p) {
            let ext = p.extension().and_then(|e| e.to_str()).unwrap_or("");
            if !RUNNABLE_EXTS.contains(&format!(".{}", ext.to_ascii_lowercase()).as_str()) {
                return Err(format!(
                    "실행할 수 없는 형식입니다: {program} (.exe/.cmd/.bat/.com만 지원)"
                ));
            }
        }
        return Err(format!("실행 파일을 찾을 수 없습니다: {program}"));
    }
    for dir in path_dirs {
        for c in candidates(&dir.join(p)) {
            if is_file(&c) {
                return Ok(c);
            }
        }
    }
    Err(format!(
        "PATH에서 '{program}'을 찾을 수 없습니다. 설치 여부를 확인하거나 command[0]에 전체 경로를 쓰세요."
    ))
}

/// 현재 환경(PATH, PATHEXT)으로 실행 파일 찾기
pub fn resolve_program(program: &str) -> Result<PathBuf, String> {
    let dirs: Vec<PathBuf> = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect())
        .unwrap_or_default();
    let pathext = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
    resolve_program_in(program, &dirs, &pathext, cfg!(windows)).or_else(|e| {
        // 이미 떠 있는 트레이는 방금 설치한 CLI의 폴더를 PATH에서 모르므로 알려진 설치 폴더도 본다
        if crate::clis::Cli::parse(program).is_some() {
            resolve_program_in(program, &crate::clis::known_dirs(), &pathext, cfg!(windows)).map_err(|_| e)
        } else {
            Err(e)
        }
    })
}

/// 자식 환경에 넣을 비밀 변수 (이 역할의 MCP 키 등). Debug 출력에 값을 남기지 않는다.
#[derive(Clone, Default, PartialEq, Eq)]
pub struct SecretEnv(pub Vec<(String, String)>);

impl std::fmt::Debug for SecretEnv {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_list()
            .entries(self.0.iter().map(|(k, _)| format!("{k}=<숨김>")))
            .finish()
    }
}

/// 실행 명세
#[derive(Debug, Clone)]
pub struct ChildSpec {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    /// Some이면 표준입력으로 전달
    pub stdin: Option<String>,
    /// 자식 환경에서 지울 변수 이름 (다른 역할의 MCP 키 등)
    pub env_remove: Vec<String>,
    /// 자식 환경에 넣을 변수 (이 역할의 MCP 키만)
    pub env_set: SecretEnv,
}

impl ChildSpec {
    /// 배치 파일(.cmd/.bat)이면 인자의 줄바꿈을 공백으로 바꾼다(cmd.exe는 줄바꿈 인자를 안전하게 전달할 수 없음).
    pub fn sanitize_for_batch(mut self) -> Self {
        if is_batch(&self.program) {
            for a in &mut self.args {
                if a.contains(['\r', '\n']) {
                    *a = a.replace("\r\n", " ").replace(['\r', '\n'], " ");
                }
            }
        }
        self
    }
}

#[derive(Debug, Clone)]
pub struct ChildOutcome {
    pub exit_code: Option<i32>,
    pub success: bool,
    pub timed_out: bool,
    pub interrupted: bool,
    pub elapsed: Duration,
    pub stdout: String,
    pub stderr: String,
}

/// 역할 `role`의 자식 환경에서 지울 MCP 키 변수 이름.
/// - 다른 네 역할의 `IEUM_<역할>_MCP_KEY`
/// - 현재 환경에 있는 `IEUM_*_MCP_KEY` 중 이 역할 것이 아닌 모든 변수(대소문자 무시)
pub fn foreign_mcp_key_vars<I, S>(role: &str, current_env_names: I) -> Vec<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let own = format!("IEUM_{}_MCP_KEY", role.to_ascii_uppercase());
    let mut out: Vec<String> = ["pickle", "duet", "muse", "dots", "gemini"]
        .iter()
        .filter(|r| !r.eq_ignore_ascii_case(role))
        .map(|r| format!("IEUM_{}_MCP_KEY", r.to_ascii_uppercase()))
        .collect();
    for name in current_env_names {
        let name = name.as_ref();
        let upper = name.to_ascii_uppercase();
        if upper.starts_with("IEUM_")
            && upper.ends_with("_MCP_KEY")
            && upper != own
            && !out.iter().any(|o| o.eq_ignore_ascii_case(name))
        {
            out.push(name.to_string());
        }
    }
    out
}

/// 출력 수집기: 읽은 만큼 공유 버퍼에 쌓고, 파이프가 닫히면 완료 신호를 보낸다.
struct Collector {
    buf: Arc<Mutex<Vec<u8>>>,
    done: mpsc::Receiver<()>,
}

impl Collector {
    /// 기한까지 완료를 기다린 뒤 모은 출력을 돌려준다. (완료 여부, 출력)
    fn finish(self, deadline: Instant) -> (bool, Vec<u8>) {
        let left = deadline.saturating_duration_since(Instant::now());
        let completed = !matches!(
            self.done.recv_timeout(left),
            Err(mpsc::RecvTimeoutError::Timeout)
        );
        let data = match self.buf.lock() {
            Ok(mut g) => std::mem::take(&mut *g),
            Err(p) => std::mem::take(&mut *p.into_inner()),
        };
        (completed, data)
    }
}

fn drain<R: Read + Send + 'static>(mut r: R) -> Collector {
    let buf = Arc::new(Mutex::new(Vec::new()));
    let (tx, rx) = mpsc::channel();
    let shared = buf.clone();
    thread::spawn(move || {
        let mut chunk = [0u8; 8192];
        loop {
            match r.read(&mut chunk) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if let Ok(mut kept) = shared.lock() {
                        let room = OUTPUT_CAPTURE_BYTES.saturating_sub(kept.len());
                        kept.extend_from_slice(&chunk[..n.min(room)]);
                    }
                }
            }
        }
        let _ = tx.send(());
    });
    Collector { buf, done: rx }
}

/// Windows Job Object: 자식과 그 하위 프로세스 전체를 묶어 한 번에 종료한다.
/// 닫힐 때 남은 프로세스도 종료(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)하므로
/// 데몬이 비정상 종료해도 에이전트 하위 프로세스가 남지 않는다.
#[cfg(windows)]
mod job {
    use std::ffi::c_void;
    use std::os::windows::io::AsRawHandle;

    type Handle = *mut c_void;

    #[repr(C)]
    #[derive(Default)]
    struct BasicLimit {
        per_process_user_time_limit: i64,
        per_job_user_time_limit: i64,
        limit_flags: u32,
        minimum_working_set_size: usize,
        maximum_working_set_size: usize,
        active_process_limit: u32,
        affinity: usize,
        priority_class: u32,
        scheduling_class: u32,
    }

    #[repr(C)]
    #[derive(Default)]
    struct IoCounters {
        read_operation_count: u64,
        write_operation_count: u64,
        other_operation_count: u64,
        read_transfer_count: u64,
        write_transfer_count: u64,
        other_transfer_count: u64,
    }

    #[repr(C)]
    #[derive(Default)]
    struct ExtendedLimit {
        basic: BasicLimit,
        io: IoCounters,
        process_memory_limit: usize,
        job_memory_limit: usize,
        peak_process_memory_used: usize,
        peak_job_memory_used: usize,
    }

    const JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS: i32 = 9;
    const JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE: u32 = 0x2000;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateJobObjectW(attrs: *mut c_void, name: *const u16) -> Handle;
        fn SetInformationJobObject(job: Handle, class: i32, info: *const c_void, len: u32)
            -> i32;
        fn AssignProcessToJobObject(job: Handle, process: Handle) -> i32;
        fn TerminateJobObject(job: Handle, exit_code: u32) -> i32;
        fn CloseHandle(h: Handle) -> i32;
    }

    pub struct Job(Handle);

    // 핸들은 이 구조체만 소유하며 Win32 Job 핸들은 스레드 간 사용이 안전하다.
    unsafe impl Send for Job {}

    impl Job {
        /// 자식을 새 Job에 넣는다. 실패하면 None(이때는 taskkill /T로 대신 종료).
        pub fn assign(child: &std::process::Child) -> Option<Job> {
            // SAFETY: 인자는 모두 유효한 포인터/핸들이며 반환 핸들은 Drop에서 닫는다.
            unsafe {
                let h = CreateJobObjectW(std::ptr::null_mut(), std::ptr::null());
                if h.is_null() {
                    return None;
                }
                let job = Job(h);
                let mut info = ExtendedLimit::default();
                info.basic.limit_flags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                let ok = SetInformationJobObject(
                    h,
                    JOB_OBJECT_EXTENDED_LIMIT_INFORMATION_CLASS,
                    &info as *const ExtendedLimit as *const c_void,
                    std::mem::size_of::<ExtendedLimit>() as u32,
                );
                if ok == 0 {
                    return None;
                }
                if AssignProcessToJobObject(h, child.as_raw_handle() as Handle) == 0 {
                    return None;
                }
                Some(job)
            }
        }

        /// Job 안의 모든 프로세스 종료
        pub fn terminate(&self) {
            // SAFETY: self.0은 Drop 전까지 유효한 Job 핸들
            unsafe {
                TerminateJobObject(self.0, 1);
            }
        }
    }

    impl Drop for Job {
        fn drop(&mut self) {
            // SAFETY: 생성 시 얻은 핸들을 한 번만 닫는다(닫히면 남은 프로세스도 종료됨)
            unsafe {
                CloseHandle(self.0);
            }
        }
    }
}

/// 하위 프로세스 묶음. Windows에서는 Job Object, 그 외에는 자식만 다룬다.
struct Tree {
    #[cfg(windows)]
    job: Option<job::Job>,
}

impl Tree {
    fn attach(child: &std::process::Child) -> Tree {
        #[cfg(windows)]
        {
            Tree {
                job: job::Job::assign(child),
            }
        }
        #[cfg(not(windows))]
        {
            let _ = child;
            Tree {}
        }
    }

    /// 자식과 하위 프로세스 전체 종료
    fn kill(&self, child: &mut std::process::Child) {
        #[cfg(windows)]
        {
            match &self.job {
                Some(j) => j.terminate(),
                None => {
                    let _ = Command::new("taskkill")
                        .args(["/PID", &child.id().to_string(), "/T", "/F"])
                        .stdin(Stdio::null())
                        .stdout(Stdio::null())
                        .stderr(Stdio::null())
                        .status();
                }
            }
        }
        let _ = child.kill();
    }

    /// 자식이 끝난 뒤 남은 하위 프로세스 정리 (Job이 있을 때만 가능)
    fn kill_leftovers(&self) {
        #[cfg(windows)]
        if let Some(j) = &self.job {
            j.terminate();
        }
    }
}

/// 자식 프로세스 1회 실행. 제한 시간 초과·종료 요청 시 강제 종료한다.
pub fn run_child(
    spec: &ChildSpec,
    timeout: Duration,
    shutdown: &AtomicBool,
) -> Result<ChildOutcome, String> {
    run_child_limit(spec, timeout, shutdown, OUTPUT_LOG_CHARS)
}

/// 프로그램 시작 때 한 번: 물려받은 PowerShell 부품 목록(PSModulePath)을 버린다.
/// PowerShell 7 창에서 설치·실행하면 7판 목록이 넘어와, 이 도구가 부르는 Windows PowerShell 5.1이
/// Get-FileHash·Get-AuthenticodeSignature를 찾지 못한다(뮤즈·그록 공식 설치 스크립트가 멈춤).
/// 없으면 PowerShell이 자기 판에 맞는 기본값을 스스로 만든다.
pub fn forget_ps_modules() {
    if cfg!(windows) {
        std::env::remove_var("PSModulePath");
    }
}

/// run_child와 같되 출력 보관 글자 수를 지정한다.
pub fn run_child_limit(
    spec: &ChildSpec,
    timeout: Duration,
    shutdown: &AtomicBool,
    max_chars: usize,
) -> Result<ChildOutcome, String> {
    let mut cmd = Command::new(&spec.program);
    for name in &spec.env_remove {
        cmd.env_remove(name);
    }
    for (k, v) in &spec.env_set.0 {
        cmd.env(k, v);
    }
    cmd.args(&spec.args)
        .current_dir(&spec.cwd)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .stdin(if spec.stdin.is_some() {
            Stdio::piped()
        } else {
            Stdio::null()
        });
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let started = Instant::now();
    let mut child = cmd.spawn().map_err(|e| {
        if e.kind() == std::io::ErrorKind::InvalidInput && is_batch(&spec.program) {
            format!(
                "배치 파일 인자를 안전하게 전달할 수 없습니다({e}). stdin_prompt = true 사용 또는 .exe 경로 지정을 권장합니다"
            )
        } else {
            format!("실행 실패 {}: {e}", spec.program.display())
        }
    })?;
    // 하위 프로세스를 띄우기 전에 최대한 빨리 Job에 넣는다
    let tree = Tree::attach(&child);
    if let (Some(text), Some(mut sin)) = (spec.stdin.clone(), child.stdin.take()) {
        thread::spawn(move || {
            let _ = sin.write_all(text.as_bytes());
        });
    }
    let out = child.stdout.take().map(drain);
    let err = child.stderr.take().map(drain);
    let mut timed_out = false;
    let mut interrupted = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break Some(st),
            Ok(None) => {}
            Err(_) => break None,
        }
        if started.elapsed() >= timeout {
            timed_out = true;
            tree.kill(&mut child);
            break child.wait().ok();
        }
        if shutdown.load(Ordering::SeqCst) {
            interrupted = true;
            tree.kill(&mut child);
            break child.wait().ok();
        }
        thread::sleep(Duration::from_millis(100));
    };
    // 정상 종료여도 남은 하위 프로세스(보조 서버 등)는 정리한다
    tree.kill_leftovers();
    // 출력 수집은 유예 시간까지만 기다린다(손자 프로세스가 파이프를 물고 있어도 멈추지 않음)
    let deadline = Instant::now() + OUTPUT_GRACE;
    let (out_done, stdout) = out.map(|c| c.finish(deadline)).unwrap_or((true, Vec::new()));
    let (err_done, stderr) = err.map(|c| c.finish(deadline)).unwrap_or((true, Vec::new()));
    let mut stderr = String::from_utf8_lossy(&stderr).into_owned();
    if !(out_done && err_done) {
        stderr.push_str(
            "\n(출력 수집 유예 초과: 하위 프로세스가 출력 핸들을 유지해 그때까지 모은 출력만 기록)",
        );
    }
    drop(tree);
    let exit_code = status.and_then(|s| s.code());
    Ok(ChildOutcome {
        exit_code,
        success: !timed_out && !interrupted && status.map(|s| s.success()).unwrap_or(false),
        timed_out,
        interrupted,
        elapsed: started.elapsed(),
        stdout: truncate_chars(&String::from_utf8_lossy(&stdout), max_chars),
        stderr: truncate_chars(&stderr, max_chars),
    })
}

/// 짧은 보조 명령(예: `codex --version`, `codex mcp list --json`) 1회 실행.
/// 셸 미사용, 창 없음, 모든 IEUM_*_MCP_KEY는 자식 환경에서 지운다. (성공 여부, stdout, stderr)
pub fn run_capture(
    program: &Path,
    args: &[String],
    timeout: Duration,
) -> Result<(bool, String, String), String> {
    let cwd = std::env::temp_dir();
    let spec = ChildSpec {
        program: program.to_path_buf(),
        args: args.to_vec(),
        cwd,
        stdin: None,
        env_remove: foreign_mcp_key_vars(
            "",
            std::env::vars_os().filter_map(|(k, _)| k.into_string().ok()),
        ),
        env_set: SecretEnv::default(),
    };
    let out = run_child_limit(&spec, timeout, &AtomicBool::new(false), OUTPUT_CAPTURE_BYTES)?;
    if out.timed_out {
        return Err(format!("{}초 안에 끝나지 않음", timeout.as_secs()));
    }
    Ok((out.success, out.stdout, out.stderr))
}

/// 글자 단위로 자르기 (뒤쪽을 남김: 결과 요약은 보통 끝에 있음)
pub fn truncate_chars(s: &str, max: usize) -> String {
    let s = s.trim();
    let n = s.chars().count();
    if n <= max {
        return s.to_string();
    }
    let skip = n - max;
    let tail: String = s.chars().skip(skip).collect();
    format!("…(앞 {skip}자 생략) {tail}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(prompt: &str) -> Vars {
        Vars {
            prompt: prompt.into(),
            role: "dots".into(),
            scope: "job".into(),
            id: "7".into(),
            action: "".into(),
        }
    }

    #[test]
    fn substitutes_inside_elements() {
        let v = vars("P");
        assert_eq!(substitute("{prompt}", &v), "P");
        assert_eq!(substitute("--role={role}", &v), "--role=dots");
        assert_eq!(substitute("{scope}#{id}:{action}", &v), "job#7:");
        assert_eq!(substitute("{unknown} {", &v), "{unknown} {");
        assert_eq!(substitute("{{prompt}}", &v), "{P}");
        assert_eq!(substitute("no placeholders", &v), "no placeholders");
    }

    #[test]
    fn no_shell_injection_one_element() {
        let evil = "a \"quoted\" & del /q * | calc\nnext line; $(rm -rf /) `x` %PATH% {role}";
        let cmd: Vec<String> = ["codex", "exec", "--skip-git-repo-check", "{prompt}"]
            .iter()
            .map(|s| s.to_string())
            .collect();
        let (prog, args) = build_argv(&cmd, &vars(evil)).unwrap();
        assert_eq!(prog, "codex");
        assert_eq!(args.len(), 3);
        // 값은 그대로 한 원소로 들어가며, 값 속 {role}은 다시 치환하지 않는다
        assert_eq!(args[2], evil);
    }

    #[test]
    fn program_is_not_substituted() {
        let cmd = vec!["{prompt}".to_string(), "x".to_string()];
        let (prog, _) = build_argv(&cmd, &vars("evil")).unwrap();
        assert_eq!(prog, "{prompt}");
        assert!(build_argv(&[], &vars("")).is_err());
    }

    #[test]
    fn batch_sanitize_only_for_batch() {
        let spec = ChildSpec {
            program: PathBuf::from("C:/x/codex.cmd"),
            args: vec!["a\r\nb\nc".into()],
            cwd: PathBuf::from("."),
            stdin: None,
            env_remove: Vec::new(),
            env_set: SecretEnv::default(),
        }
        .sanitize_for_batch();
        assert_eq!(spec.args[0], "a b c");
        let spec = ChildSpec {
            program: PathBuf::from("C:/x/codex.exe"),
            args: vec!["a\nb".into()],
            cwd: PathBuf::from("."),
            stdin: None,
            env_remove: Vec::new(),
            env_set: SecretEnv::default(),
        }
        .sanitize_for_batch();
        assert_eq!(spec.args[0], "a\nb");
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!(
            "ieum-connect-unit-{tag}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn resolves_pathext_shims() {
        let d = temp_dir("resolve");
        let a = d.join("a");
        let b = d.join("b");
        std::fs::create_dir_all(&a).unwrap();
        std::fs::create_dir_all(&b).unwrap();
        // a에는 확장자 없는 sh 스크립트와 .ps1만, b에는 .cmd 셈
        std::fs::write(a.join("codex"), "#!/bin/sh").unwrap();
        std::fs::write(a.join("codex.ps1"), "").unwrap();
        std::fs::write(b.join("codex.cmd"), "@echo off").unwrap();
        std::fs::write(b.join("tool.exe"), "").unwrap();
        let dirs = vec![a.clone(), b.clone()];
        let pe = ".COM;.EXE;.BAT;.CMD;.VBS;.JS;.PS1";
        let r = resolve_program_in("codex", &dirs, pe, true).unwrap();
        assert_eq!(r, b.join("codex.cmd"));
        assert!(is_batch(&r));
        assert_eq!(
            resolve_program_in("tool", &dirs, pe, true).unwrap(),
            b.join("tool.exe")
        );
        assert!(resolve_program_in("codex.ps1", &dirs, pe, true).is_err());
        assert!(resolve_program_in("missing", &dirs, pe, true).is_err());
        // 전체 경로
        let full = b.join("codex");
        assert_eq!(
            resolve_program_in(full.to_str().unwrap(), &dirs, pe, true).unwrap(),
            b.join("codex.cmd")
        );
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn truncation() {
        assert_eq!(truncate_chars("abc", 10), "abc");
        let long = "가".repeat(5000);
        let t = truncate_chars(&long, OUTPUT_LOG_CHARS);
        assert!(t.starts_with("…(앞 1000자 생략)"));
        assert!(t.chars().count() < OUTPUT_LOG_CHARS + 30);
    }

    #[cfg(windows)]
    #[test]
    fn child_timeout_kills() {
        let d = temp_dir("timeout");
        let shutdown = AtomicBool::new(false);
        // ping으로 약 10초 대기하는 프로세스를 1초 제한으로 실행
        let spec = ChildSpec {
            program: resolve_program("ping").unwrap(),
            args: vec!["-n".into(), "10".into(), "127.0.0.1".into()],
            cwd: d.clone(),
            stdin: None,
            env_remove: Vec::new(),
            env_set: SecretEnv::default(),
        };
        let out = run_child(&spec, Duration::from_secs(1), &shutdown).unwrap();
        assert!(out.timed_out);
        assert!(!out.success);
        assert!(out.elapsed < Duration::from_secs(8));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[cfg(windows)]
    #[test]
    fn batch_args_are_escaped_not_interpreted() {
        let d = temp_dir("batch");
        let marker = d.join("pwned.txt");
        let script = d.join("echoargs.cmd");
        std::fs::write(&script, "@echo off\r\necho ARG=[%1]\r\n").unwrap();
        let evil = format!("x & echo bad > \"{}\" | more\nline2", marker.display());
        let spec = ChildSpec {
            program: script.clone(),
            args: vec![evil],
            cwd: d.clone(),
            stdin: None,
            env_remove: Vec::new(),
            env_set: SecretEnv::default(),
        }
        .sanitize_for_batch();
        let out = run_child(&spec, Duration::from_secs(20), &AtomicBool::new(false)).unwrap();
        assert!(out.success, "{out:?}");
        assert!(out.stdout.contains("ARG=["), "{}", out.stdout);
        assert!(!marker.exists(), "셸 명령이 실행되면 안 됨");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn foreign_keys_exclude_own_role() {
        let names = ["PATH", "IEUM_DOTS_MCP_KEY", "ieum_muse_mcp_key", "IEUM_EXTRA_MCP_KEY", "IEUM_DOTS_OTHER"];
        let v = foreign_mcp_key_vars("dots", names);
        assert!(!v.iter().any(|n| n.eq_ignore_ascii_case("IEUM_DOTS_MCP_KEY")), "{v:?}");
        for want in ["IEUM_PICKLE_MCP_KEY", "IEUM_DUET_MCP_KEY", "IEUM_MUSE_MCP_KEY", "IEUM_EXTRA_MCP_KEY"] {
            assert!(v.iter().any(|n| n.eq_ignore_ascii_case(want)), "{want} 없음: {v:?}");
        }
        assert!(!v.iter().any(|n| n == "PATH" || n == "IEUM_DOTS_OTHER"));
        // 대소문자만 다른 중복은 넣지 않음
        assert_eq!(
            v.iter().filter(|n| n.eq_ignore_ascii_case("IEUM_MUSE_MCP_KEY")).count(),
            1
        );
    }

    #[cfg(windows)]
    #[test]
    fn child_env_removes_listed_vars() {
        let d = temp_dir("envrm");
        std::env::set_var("IEUM_UNITTEST_REMOVED_MCP_KEY", "secret-should-not-pass");
        std::env::set_var("IEUM_UNITTEST_KEPT_VAR", "kept-value");
        let spec = ChildSpec {
            program: resolve_program("cmd").unwrap(),
            args: vec!["/C".into(), "set".into(), "IEUM_UNITTEST_".into()],
            cwd: d.clone(),
            stdin: None,
            env_remove: vec!["IEUM_UNITTEST_REMOVED_MCP_KEY".into()],
            env_set: SecretEnv(vec![("IEUM_UNITTEST_SET_MCP_KEY".into(), "set-value".into())]),
        };
        let out = run_child(&spec, Duration::from_secs(20), &AtomicBool::new(false)).unwrap();
        assert!(out.stdout.contains("kept-value"), "{out:?}");
        assert!(out.stdout.contains("IEUM_UNITTEST_SET_MCP_KEY=set-value"), "{out:?}");
        assert!(!out.stdout.contains("secret-should-not-pass"), "{out:?}");
        // Debug 출력에는 값이 남지 않음
        assert!(!format!("{spec:?}").contains("set-value"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// 자식은 바로 끝나지만 손자 프로세스가 출력 파이프를 물고 오래 사는 경우.
    /// 손자까지 정리하고 제한 시간 + 유예 안에 돌아와야 한다.
    #[cfg(windows)]
    #[test]
    fn lingering_grandchild_does_not_block() {
        let d = temp_dir("grandchild");
        let script = d.join("spawn_bg.cmd");
        std::fs::write(
            &script,
            "@echo off\r\nstart /b ping -n 30 127.0.0.1\r\necho parent-done\r\n",
        )
        .unwrap();
        let spec = ChildSpec {
            program: script.clone(),
            args: vec![],
            cwd: d.clone(),
            stdin: None,
            env_remove: Vec::new(),
            env_set: SecretEnv::default(),
        };
        let t0 = Instant::now();
        let out = run_child(&spec, Duration::from_secs(3), &AtomicBool::new(false)).unwrap();
        let wall = t0.elapsed();
        assert!(
            wall < Duration::from_secs(3) + OUTPUT_GRACE + Duration::from_secs(2),
            "wall={wall:?} {out:?}"
        );
        assert!(out.stdout.contains("parent-done"), "{out:?}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
