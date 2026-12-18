//! 설정 폴더의 로그 파일(ieum-connect.log).
//! - 약 5MB가 넘으면 .old로 한 번 돌린다 (순환 1개)
//! - 30일이 지난 .old는 지운다 (시작할 때와 하루 한 번)
//! - 모든 줄에서 키처럼 보이는 문자열(ieum_…, irp_…, iga_…, sk-…)을 [키 삭제됨]으로 가린다
//!   (URL 인코딩 "%20irp_…"·JSON 이스케이프 "\nieum_…" 뒤, 글자에 붙은 이음 16진수 키 포함)
//!
//! 키 값은 호출부에서도 넘기지 않는다. 가림은 에이전트 출력 등에 섞여 들어온 경우를 위한 이중 장치다.

use crate::timefmt::{now_kst, unix_now};
use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

pub const LOG_FILE: &str = "ieum-connect.log";
pub const DEFAULT_MAX_BYTES: u64 = 5 * 1024 * 1024;
/// 이보다 오래된 .old 로그는 지운다
pub const OLD_LOG_MAX_AGE: Duration = Duration::from_secs(30 * 24 * 3600);
/// .old 정리 점검 간격
const PRUNE_EVERY_SECS: i64 = 24 * 3600;

/// 가림 표시
pub const REDACTED: &str = "[키 삭제됨]";
/// 가릴 키 접두어 (대소문자 구분: 실제 키는 소문자 접두어)
const SECRET_PREFIXES: [&str; 4] = ["ieum_", "irp_", "iga_", "sk-"];
/// 접두어 뒤에 이만큼 이상 이어져야 키로 본다 (예: ieum_dots 같은 서버 이름은 그대로)
const MIN_SECRET_TAIL: usize = 16;

fn is_token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'-'
}

/// 키 앞자리로 볼 수 있는가: 문자열 처음, 영문·숫자가 아닌 글자 뒤,
/// 또는 이스케이프 뒤 (URL 인코딩 "%20irp_…", JSON "\nieum_…")
fn at_key_start(bytes: &[u8], i: usize) -> bool {
    if i == 0 || !is_token_byte(bytes[i - 1]) {
        return true;
    }
    let url_escape = i >= 3 && bytes[i - 3] == b'%' && bytes[i - 2].is_ascii_hexdigit() && bytes[i - 1].is_ascii_hexdigit();
    let backslash_escape = i >= 2 && bytes[i - 2] == b'\\' && bytes[i - 1].is_ascii_alphanumeric();
    url_escape || backslash_escape
}

/// 이음 키 형식(irp_·ieum_·iga_ + 소문자 16진수 32자 이상)은 앞 글자와 관계없이 키로 본다
const HEX_KEY_PREFIXES: [&str; 3] = ["ieum_", "irp_", "iga_"];
const MIN_HEX_TAIL: usize = 32;

fn hex_key_tail(bytes: &[u8], i: usize) -> Option<usize> {
    let p = HEX_KEY_PREFIXES.iter().find(|p| bytes[i..].starts_with(p.as_bytes()))?;
    let start = i + p.len();
    let mut j = start;
    while j < bytes.len() && matches!(bytes[j], b'0'..=b'9' | b'a'..=b'f') {
        j += 1;
    }
    (j - start >= MIN_HEX_TAIL).then_some(j)
}

/// 키처럼 보이는 문자열을 [키 삭제됨]으로 바꾼다.
/// 예: "Bearer irp_0123…(40자)" → "Bearer [키 삭제됨]", "ieum_dots" → 그대로
pub fn redact_secrets(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut i = 0;
    while i < bytes.len() {
        if let Some(j) = hex_key_tail(bytes, i) {
            // 16진수 뒤에 이어진 토큰 글자까지 함께 가린다
            let mut j = j;
            while j < bytes.len() && is_token_byte(bytes[j]) {
                j += 1;
            }
            out.push_str(REDACTED);
            i = j;
            continue;
        }
        if at_key_start(bytes, i) {
            if let Some(p) = SECRET_PREFIXES.iter().find(|p| bytes[i..].starts_with(p.as_bytes())) {
                let start = i + p.len();
                let mut j = start;
                while j < bytes.len() && is_token_byte(bytes[j]) {
                    j += 1;
                }
                if j - start >= MIN_SECRET_TAIL {
                    out.push_str(REDACTED);
                    i = j;
                    continue;
                }
            }
        }
        // 접두어는 ASCII라 여기서 i는 항상 글자 경계
        let ch = s[i..].chars().next().unwrap_or('\u{fffd}');
        out.push(ch);
        i += ch.len_utf8().max(1);
    }
    out
}

/// 뒤쪽 max글자만 남긴다 (앞을 잘랐으면 "…"로 시작)
pub fn tail_chars(s: &str, max: usize) -> String {
    let s = s.trim();
    let n = s.chars().count();
    if n <= max {
        return s.to_string();
    }
    let tail: String = s.chars().skip(n - max).collect();
    format!("…{tail}")
}

/// 에이전트 실패 시 로그에 남길 출력 끝부분: 키를 먼저 가린 뒤(잘린 키 조각이 남지 않게) 마지막 max글자, 줄바꿈은 " | "
pub fn error_excerpt(stderr: &str, stdout: &str, max: usize) -> String {
    let src = if stderr.trim().is_empty() { stdout } else { stderr };
    let clean = redact_secrets(src);
    let one_line: String = clean
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect::<Vec<_>>()
        .join(" | ");
    tail_chars(&one_line, max)
}

pub struct Logger {
    path: PathBuf,
    max_bytes: u64,
    file: Mutex<Option<File>>,
    echo: AtomicBool,
    last_prune: AtomicI64,
}

impl Logger {
    pub fn new(path: PathBuf, max_bytes: u64, echo: bool) -> Self {
        let lg = Logger {
            path,
            max_bytes,
            file: Mutex::new(None),
            echo: AtomicBool::new(echo),
            last_prune: AtomicI64::new(unix_now()),
        };
        lg.prune_old(OLD_LOG_MAX_AGE);
        lg
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn set_echo(&self, on: bool) {
        self.echo.store(on, Ordering::SeqCst);
    }

    fn old_path(&self) -> PathBuf {
        let mut old = self.path.clone().into_os_string();
        old.push(".old");
        PathBuf::from(old)
    }

    /// 수정한 지 max_age가 지난 .old 로그를 지운다. 지웠으면 true.
    pub fn prune_old(&self, max_age: Duration) -> bool {
        let old = self.old_path();
        let Ok(modified) = std::fs::metadata(&old).and_then(|m| m.modified()) else {
            return false;
        };
        let age = SystemTime::now().duration_since(modified).unwrap_or_default();
        age >= max_age && std::fs::remove_file(&old).is_ok()
    }

    fn open(&self) -> Option<File> {
        if let Some(dir) = self.path.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        OpenOptions::new()
            .create(true)
            .append(true)
            .open(&self.path)
            .ok()
    }

    fn rotate_if_needed(&self, slot: &mut Option<File>) {
        let now = unix_now();
        if now - self.last_prune.load(Ordering::Relaxed) >= PRUNE_EVERY_SECS {
            self.last_prune.store(now, Ordering::Relaxed);
            self.prune_old(OLD_LOG_MAX_AGE);
        }
        let size = std::fs::metadata(&self.path).map(|m| m.len()).unwrap_or(0);
        if size < self.max_bytes {
            return;
        }
        *slot = None; // 파일 닫기
        let old = self.old_path();
        let _ = std::fs::remove_file(&old);
        let _ = std::fs::rename(&self.path, &old);
    }

    /// 한 줄 기록: "[시각] [범위] 메시지" (키처럼 보이는 문자열은 가림)
    pub fn log(&self, scope: &str, msg: &str) {
        let line = format!("[{}] [{scope}] {}", now_kst(), redact_secrets(msg));
        if self.echo.load(Ordering::SeqCst) {
            // 콘솔이 없을 때 실패해도 무시 (eprintln!은 실패 시 패닉)
            let _ = writeln!(std::io::stderr(), "{line}");
        }
        let mut slot = match self.file.lock() {
            Ok(g) => g,
            Err(p) => p.into_inner(),
        };
        self.rotate_if_needed(&mut slot);
        if slot.is_none() {
            *slot = self.open();
        }
        if let Some(f) = slot.as_mut() {
            let _ = writeln!(f, "{line}");
            let _ = f.flush();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotates_with_one_old() {
        let d = std::env::temp_dir().join(format!("ieum-connect-log-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join(LOG_FILE);
        let lg = Logger::new(p.clone(), 200, false);
        for i in 0..30 {
            lg.log("dots", &format!("line {i} 한글"));
        }
        assert!(p.exists());
        let old = d.join(format!("{LOG_FILE}.old"));
        assert!(old.exists());
        assert!(std::fs::metadata(&p).unwrap().len() < 400);
        let text = std::fs::read_to_string(&p).unwrap();
        assert!(text.contains("KST] [dots] line 29"));
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn redacts_key_like_strings_only() {
        let irp = format!("irp_{}", "0a".repeat(20));
        let mcp = format!("ieum_{}", "7f".repeat(40));
        let iga = format!("iga_{}", "x1".repeat(12));
        let sk = format!("sk-proj-{}", "Ab9_".repeat(8));
        let text = format!("Bearer {irp}\nkey={mcp} \"{iga}\" ({sk}) ieum_dots irp_short task-list-very-long-name-here");
        let r = redact_secrets(&text);
        for k in [&irp, &mcp, &iga, &sk] {
            assert!(!r.contains(k.as_str()), "{r}");
        }
        assert_eq!(r.matches(REDACTED).count(), 4, "{r}");
        // 짧은 이름·단어 중간의 sk-는 그대로
        assert!(r.contains("ieum_dots") && r.contains("irp_short") && r.contains("task-list-very-long-name-here"), "{r}");
        // 환경 변수 이름(대문자)은 그대로
        assert_eq!(redact_secrets("IEUM_DOTS_MCP_KEY_ABCDEFGHIJKLMNOP"), "IEUM_DOTS_MCP_KEY_ABCDEFGHIJKLMNOP");
        assert_eq!(redact_secrets("한글 앞 irp_0123456789abcdef0123 뒤"), "한글 앞 [키 삭제됨] 뒤");
    }

    #[test]
    fn redacts_escaped_and_glued_keys() {
        let irp = format!("irp_{}", "0a".repeat(20));
        let mcp = format!("ieum_{}", "ab12".repeat(10));
        // URL 인코딩: 키 바로 앞이 '0'
        let r = redact_secrets(&format!("Authorization%3A%20Bearer%20{irp}&x=1"));
        assert_eq!(r, "Authorization%3A%20Bearer%20[키 삭제됨]&x=1");
        // JSON 이스케이프: 키 바로 앞이 'n'
        let r = redact_secrets(&format!("\"fail\\n{mcp}\\tend\""));
        assert_eq!(r, "\"fail\\n[키 삭제됨]\\tend\"");
        // 영문 바로 뒤에 붙어도 이음 키 형식이면 가림
        let r = redact_secrets(&format!("token{irp}"));
        assert_eq!(r, "token[키 삭제됨]");
        // 이스케이프 뒤 sk- 키
        let sk = format!("sk-proj-{}", "Ab9_".repeat(8));
        assert_eq!(redact_secrets(&format!("%20{sk}")), "%20[키 삭제됨]");
        // 평범한 단어는 그대로
        for t in ["ask-me-anything-long-text-here", "\\nieum_dots", "%20irp_short", "airp_notakeyatall_word"] {
            assert_eq!(redact_secrets(t), t);
        }
    }

    #[test]
    fn excerpt_masks_before_cutting() {
        // 키가 잘림 경계에 걸려도 조각이 남지 않는다
        let key = format!("irp_{}", "9".repeat(40));
        let stderr = format!("{}\nerror: auth {key}\nlast line", "x".repeat(1000));
        let e = error_excerpt(&stderr, "", 30);
        assert!(!e.contains("9999"), "{e}");
        assert!(e.ends_with("last line") && e.starts_with('…'), "{e}");
        assert!(e.chars().count() <= 31);
        // stderr가 비면 stdout
        assert_eq!(error_excerpt("  ", "out a\nout b", 400), "out a | out b");
        assert_eq!(tail_chars("가나다라", 2), "…다라");
    }

    #[test]
    fn logger_masks_and_prunes_old() {
        let d = std::env::temp_dir().join(format!("ieum-connect-log-prune-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join(LOG_FILE);
        let old = d.join(format!("{LOG_FILE}.old"));
        std::fs::write(&old, "old").unwrap();
        let f = std::fs::OpenOptions::new().write(true).open(&old).unwrap();
        f.set_modified(SystemTime::now() - Duration::from_secs(31 * 24 * 3600)).unwrap();
        drop(f);
        let lg = Logger::new(p.clone(), 1 << 20, false);
        assert!(!old.exists(), "30일 지난 .old는 시작할 때 지움");
        // 최근 .old는 유지
        std::fs::write(&old, "new").unwrap();
        assert!(!lg.prune_old(OLD_LOG_MAX_AGE));
        assert!(old.exists());
        lg.log("dots", &format!("출력: irp_{}", "1".repeat(40)));
        let text = std::fs::read_to_string(&p).unwrap();
        assert!(text.contains("출력: [키 삭제됨]") && !text.contains("1111"), "{text}");
        let _ = std::fs::remove_dir_all(&d);
    }
}
