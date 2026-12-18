//! 역할별 키 저장소(REST 조회 키 irp_…, 역할 MCP 키 ieum_…). 실제 키는 OS 자격 증명 저장소에만 둔다.
//! 시험에서는 MemoryStore를 써서 실제 저장소를 건드리지 않는다.

use crate::config::Role;
use std::collections::HashMap;
use std::sync::Mutex;

pub const SERVICE: &str = "ieum-connect";

/// 키 종류
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum KeyKind {
    /// REST 조회 키 (irp_…), 저장소 사용자 이름 = 역할
    Rest,
    /// 역할 MCP 키 (ieum_…), 저장소 사용자 이름 = 역할-mcp
    Mcp,
}

impl KeyKind {
    /// 자격 증명 저장소 항목 이름 (예: dots, dots-mcp)
    pub fn entry_user(self, role: Role) -> String {
        match self {
            KeyKind::Rest => role.as_str().to_string(),
            KeyKind::Mcp => format!("{}-mcp", role.as_str()),
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            KeyKind::Rest => "REST 조회 키",
            KeyKind::Mcp => "MCP 키",
        }
    }
}

/// 역할 MCP 키를 에이전트 자식 프로세스에만 넘길 때 쓰는 환경 변수 이름 (예: IEUM_DOTS_MCP_KEY)
pub fn mcp_env_var(role: Role) -> String {
    format!("IEUM_{}_MCP_KEY", role.as_str().to_ascii_uppercase())
}

/// 키 저장소 추상화. get/set/clear는 REST 조회 키.
pub trait SecretStore: Send + Sync {
    fn get_kind(&self, role: Role, kind: KeyKind) -> Result<Option<String>, String>;
    fn set_kind(&self, role: Role, kind: KeyKind, key: &str) -> Result<(), String>;
    /// 지웠으면 true, 원래 없었으면 false
    fn clear_kind(&self, role: Role, kind: KeyKind) -> Result<bool, String>;

    fn get(&self, role: Role) -> Result<Option<String>, String> {
        self.get_kind(role, KeyKind::Rest)
    }
    fn set(&self, role: Role, key: &str) -> Result<(), String> {
        self.set_kind(role, KeyKind::Rest, key)
    }
    fn clear(&self, role: Role) -> Result<bool, String> {
        self.clear_kind(role, KeyKind::Rest)
    }
}

/// OS 자격 증명 저장소(Windows 자격 증명 관리자 등). service="ieum-connect", user=역할 또는 역할-mcp
pub struct KeyringStore;

impl KeyringStore {
    fn entry(role: Role, kind: KeyKind) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, &kind.entry_user(role))
            .map_err(|e| format!("자격 증명 저장소 열기 실패: {}", describe(&e)))
    }
}

/// keyring 오류를 키 값 없이 설명한다.
fn describe(e: &keyring::Error) -> String {
    match e {
        keyring::Error::NoEntry => "항목 없음".into(),
        keyring::Error::PlatformFailure(_) => "OS 저장소 오류".into(),
        keyring::Error::NoStorageAccess(_) => "저장소 접근 불가".into(),
        keyring::Error::BadEncoding(_) => "저장된 값 인코딩 오류".into(),
        keyring::Error::TooLong(..) => "값이 너무 김".into(),
        keyring::Error::Invalid(..) => "잘못된 항목 속성".into(),
        keyring::Error::Ambiguous(_) => "같은 이름의 항목이 여러 개".into(),
        _ => "알 수 없는 저장소 오류".into(),
    }
}

impl SecretStore for KeyringStore {
    fn get_kind(&self, role: Role, kind: KeyKind) -> Result<Option<String>, String> {
        match Self::entry(role, kind)?.get_password() {
            Ok(k) => Ok(Some(k)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("키 읽기 실패: {}", describe(&e))),
        }
    }
    fn set_kind(&self, role: Role, kind: KeyKind, key: &str) -> Result<(), String> {
        Self::entry(role, kind)?
            .set_password(key)
            .map_err(|e| format!("키 저장 실패: {}", describe(&e)))
    }
    fn clear_kind(&self, role: Role, kind: KeyKind) -> Result<bool, String> {
        match Self::entry(role, kind)?.delete_credential() {
            Ok(()) => Ok(true),
            Err(keyring::Error::NoEntry) => Ok(false),
            Err(e) => Err(format!("키 삭제 실패: {}", describe(&e))),
        }
    }
}

/// 메모리 저장소 (시험용)
#[derive(Default)]
pub struct MemoryStore {
    map: Mutex<HashMap<(Role, KeyKind), String>>,
}

impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn with(role: Role, key: &str) -> Self {
        let s = Self::new();
        s.set(role, key).unwrap();
        s
    }
}

impl SecretStore for MemoryStore {
    fn get_kind(&self, role: Role, kind: KeyKind) -> Result<Option<String>, String> {
        Ok(self.map.lock().unwrap().get(&(role, kind)).cloned())
    }
    fn set_kind(&self, role: Role, kind: KeyKind, key: &str) -> Result<(), String> {
        self.map.lock().unwrap().insert((role, kind), key.to_string());
        Ok(())
    }
    fn clear_kind(&self, role: Role, kind: KeyKind) -> Result<bool, String> {
        Ok(self.map.lock().unwrap().remove(&(role, kind)).is_some())
    }
}

/// 키 형식 검사 결과
#[derive(Debug, PartialEq, Eq)]
pub enum KeyCheck {
    Ok,
    /// 저장은 하되 경고
    Warn(&'static str),
    /// 저장 거부
    Reject(&'static str),
}

/// 키 형식 검사. 서버 형식은 irp_ + 소문자 16진수 40자.
pub fn check_key_format(key: &str) -> KeyCheck {
    if key.is_empty() {
        return KeyCheck::Reject("키가 비어 있습니다");
    }
    if key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return KeyCheck::Reject("키에 공백·줄바꿈이 있습니다");
    }
    if !key.is_ascii() {
        return KeyCheck::Reject("키에 ASCII가 아닌 문자가 있습니다");
    }
    if !key.starts_with("irp_") {
        return KeyCheck::Warn("REST 조회 키는 보통 irp_로 시작합니다. MCP 키를 넣지 않았는지 확인하세요");
    }
    let body = &key[4..];
    if body.len() != 40 || !body.chars().all(|c| matches!(c, '0'..='9' | 'a'..='f')) {
        return KeyCheck::Warn("irp_ 뒤가 16진수 40자가 아닙니다. 복사가 잘렸는지 확인하세요");
    }
    KeyCheck::Ok
}

/// 역할 MCP 키 형식: ieum_ + 소문자 16진수 80자 (서버 bridgeIdentity와 같은 규칙)
pub fn is_mcp_key(key: &str) -> bool {
    key.len() == 85
        && key.starts_with("ieum_")
        && key[5..].chars().all(|c| matches!(c, '0'..='9' | 'a'..='f'))
}

/// 종류별 키 형식 검사
pub fn check_key_format_kind(key: &str, kind: KeyKind) -> KeyCheck {
    match kind {
        KeyKind::Rest => check_key_format(key),
        KeyKind::Mcp => {
            if key.is_empty() {
                KeyCheck::Reject("키가 비어 있습니다")
            } else if key.chars().any(|c| c.is_whitespace() || c.is_control()) || !key.is_ascii() {
                KeyCheck::Reject("키에 공백·줄바꿈·비ASCII 문자가 있습니다")
            } else if key.starts_with("irp_") {
                KeyCheck::Reject("irp_ 키는 REST 조회 키입니다. MCP 키(ieum_…)를 넣으세요")
            } else if !is_mcp_key(key) {
                KeyCheck::Warn("MCP 키는 보통 ieum_ + 16진수 80자입니다. 복사가 잘렸는지 확인하세요")
            } else {
                KeyCheck::Ok
            }
        }
    }
}

/// 입력값 앞뒤 공백 제거와 'Bearer ' 접두어 제거
pub fn normalize_key_input(input: &str) -> String {
    let t = input.trim();
    let t = t
        .strip_prefix("Bearer ")
        .or_else(|| t.strip_prefix("bearer "))
        .unwrap_or(t);
    t.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn memory_store_roundtrip() {
        let s = MemoryStore::new();
        assert_eq!(s.get(Role::Dots).unwrap(), None);
        s.set(Role::Dots, "irp_x").unwrap();
        assert_eq!(s.get(Role::Dots).unwrap().as_deref(), Some("irp_x"));
        assert_eq!(s.get(Role::Muse).unwrap(), None);
        assert!(s.clear(Role::Dots).unwrap());
        assert!(!s.clear(Role::Dots).unwrap());
    }

    #[test]
    fn key_format() {
        let good = format!("irp_{}", "a1".repeat(20));
        assert_eq!(check_key_format(&good), KeyCheck::Ok);
        assert!(matches!(check_key_format("irp_short"), KeyCheck::Warn(_)));
        assert!(matches!(check_key_format("imk_abc"), KeyCheck::Warn(_)));
        assert!(matches!(check_key_format(""), KeyCheck::Reject(_)));
        assert!(matches!(check_key_format("irp_a b"), KeyCheck::Reject(_)));
    }

    #[test]
    fn memory_store_kinds_are_separate() {
        let s = MemoryStore::with(Role::Dots, "irp_x");
        assert_eq!(s.get_kind(Role::Dots, KeyKind::Mcp).unwrap(), None);
        s.set_kind(Role::Dots, KeyKind::Mcp, "ieum_y").unwrap();
        assert_eq!(s.get(Role::Dots).unwrap().as_deref(), Some("irp_x"));
        assert_eq!(s.get_kind(Role::Dots, KeyKind::Mcp).unwrap().as_deref(), Some("ieum_y"));
        assert!(s.clear_kind(Role::Dots, KeyKind::Mcp).unwrap());
        assert_eq!(s.get(Role::Dots).unwrap().as_deref(), Some("irp_x"));
        assert_eq!(KeyKind::Mcp.entry_user(Role::Muse), "muse-mcp");
        assert_eq!(KeyKind::Rest.entry_user(Role::Muse), "muse");
        assert_eq!(mcp_env_var(Role::Pickle), "IEUM_PICKLE_MCP_KEY");
    }

    #[test]
    fn mcp_key_format() {
        let good = format!("ieum_{}", "0f".repeat(40));
        assert!(is_mcp_key(&good));
        assert_eq!(check_key_format_kind(&good, KeyKind::Mcp), KeyCheck::Ok);
        assert!(!is_mcp_key("ieum_abc"));
        assert!(matches!(check_key_format_kind("ieum_abc", KeyKind::Mcp), KeyCheck::Warn(_)));
        assert!(matches!(check_key_format_kind("irp_abc", KeyKind::Mcp), KeyCheck::Reject(_)));
        assert!(!is_mcp_key(&format!("ieum_{}", "0F".repeat(40))));
    }

    #[test]
    fn normalize() {
        assert_eq!(normalize_key_input("  Bearer irp_abc \r\n"), "irp_abc");
        assert_eq!(normalize_key_input("irp_abc\n"), "irp_abc");
    }
}
