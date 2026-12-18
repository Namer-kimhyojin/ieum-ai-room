//! 단일 실행 잠금: 설정 폴더의 ieum-connect.lock에 OS 파일 잠금을 건다.
//! 프로세스가 비정상 종료돼도 OS가 잠금을 풀어 주므로 오래된 잠금 문제가 없다.

use std::fs::{File, OpenOptions, TryLockError};
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

pub const LOCK_FILE: &str = "ieum-connect.lock";

/// 잠금을 쥔 동안 유지되는 핸들. drop 시 해제.
#[derive(Debug)]
pub struct InstanceLock {
    _file: File,
    path: PathBuf,
}

impl InstanceLock {
    pub fn path(&self) -> &Path {
        &self.path
    }
}

pub fn acquire(path: &Path) -> Result<InstanceLock, String> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(|e| format!("폴더 생성 실패: {e}"))?;
    }
    let mut f = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path)
        .map_err(|e| format!("잠금 파일 열기 실패 {}: {e}", path.display()))?;
    match f.try_lock() {
        Ok(()) => {}
        Err(TryLockError::WouldBlock) => {
            let holder = read_holder(path).unwrap_or_else(|| "?".into());
            return Err(format!(
                "이미 실행 중입니다 (PID {holder}). 중복 실행하지 않습니다."
            ));
        }
        Err(TryLockError::Error(e)) => return Err(format!("잠금 실패: {e}")),
    }
    let _ = f.set_len(0);
    let _ = f.seek(SeekFrom::Start(0));
    let _ = write!(f, "{}", std::process::id());
    let _ = f.flush();
    Ok(InstanceLock {
        _file: f,
        path: path.to_path_buf(),
    })
}

/// 다른 프로세스가 잠금을 쥐고 있는지 확인 (status 표시용)
pub fn is_held(path: &Path) -> bool {
    if !path.exists() {
        return false;
    }
    match OpenOptions::new().read(true).write(true).open(path) {
        Ok(f) => match f.try_lock() {
            Ok(()) => {
                let _ = f.unlock();
                false
            }
            Err(TryLockError::WouldBlock) => true,
            Err(_) => false,
        },
        Err(_) => false,
    }
}

fn read_holder(path: &Path) -> Option<String> {
    // Windows에서 잠긴 영역은 읽을 수 없을 수 있으므로 실패를 허용한다.
    let mut s = String::new();
    File::open(path).ok()?.read_to_string(&mut s).ok()?;
    let t = s.trim().to_string();
    (!t.is_empty()).then_some(t)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn second_lock_fails_until_released() {
        let d = std::env::temp_dir().join(format!("ieum-connect-lock-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join(LOCK_FILE);
        let first = acquire(&p).unwrap();
        assert!(acquire(&p).is_err());
        assert!(is_held(&p));
        drop(first);
        assert!(!is_held(&p));
        let again = acquire(&p).unwrap();
        drop(again);
        let _ = std::fs::remove_dir_all(&d);
    }
}
