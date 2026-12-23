//! 사이트 출입 열쇠: ChatGPT Sites에 설치한 협업실의 문을 지나는 열쇠.
//!
//! 비공개 사이트는 ChatGPT가 문 앞에서 로그인을 확인하므로, 사람이 아닌 이 프로그램은 협업실에 닿지 못한다.
//! 소유자가 ChatGPT에서 만든 사이트 전용 열쇠(Sign in with ChatGPT bypass token)를
//! `OAI-Sites-Authorization` 헤더로 보내면 지나간다. 협업실 키(Authorization)와는 다른 것이다.
//!
//! - 열쇠는 OS 자격 증명 저장소에만 둔다. 설정 파일·명령줄·로그·에이전트 환경 변수에 넣지 않는다.
//! - 열쇠를 넣은 바로 그 협업실 주소로만 보낸다(리디렉션도 따라가지 않는다).

use crate::secrets::SERVICE;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const HEADER: &str = "OAI-Sites-Authorization";
/// 협업실이 모든 답에 붙이는 표시. 이 표시가 없으면 문 앞에서 막힌 답이다 (worker/index.js head)
pub const ROOM_MARK: &str = "X-Ieum";
/// 막혔을 때 문구의 앞부분 (고치기 버튼도 이 문구로 고른다)
pub const BLOCKED_PREFIX: &str = "사이트 출입 열쇠 확인 필요";
pub const BLOCKED_MSG: &str = "사이트 출입 열쇠 확인 필요 · '다시 연결'에서 새 열쇠를 넣으세요 (협업실이 1.30.0보다 옛 버전이면 먼저 업데이트)";

/// 저장된 열쇠를 다시 읽는 간격 (설치 창에서 바꾼 열쇠를 트레이가 곧 따라오게)
const CACHE: Duration = Duration::from_secs(20);
/// Windows 자격 증명 한 칸은 2560바이트(UTF-16 1280자)까지 → 나눠 담는다
const PART: usize = 1000;
const MAX_PARTS: usize = 8;

/// ChatGPT Sites 주소인가 (예: https://ieum-personal-0123456789ab.chatgpt.site)
pub fn sites(origin: &str) -> bool {
    let Some(host) = origin.trim_end_matches('/').strip_prefix("https://") else { return false };
    [".chatgpt.site", ".chatgpt-team.site"].iter().any(|s| host.strip_suffix(s).is_some_and(|h| !h.is_empty()))
        && host.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-'))
}

/// 붙여 넣은 값 정리·검사. 헤더째 붙여도 된다 (예: `OAI-Sites-Authorization: Bearer abc…`)
pub fn clean(raw: &str) -> Result<String, String> {
    let mut t = raw.trim().trim_matches(|c| matches!(c, '"' | '\'' | '`')).trim();
    for p in [HEADER, "Bearer"] {
        if t.get(..p.len()).is_some_and(|h| h.eq_ignore_ascii_case(p)) {
            t = t[p.len()..].trim_start_matches(':').trim();
        }
    }
    if t.is_empty() {
        return Err("열쇠가 비어 있습니다".into());
    }
    if t.starts_with("irp_") || t.starts_with("ieum_") {
        return Err("이 값은 협업실 키입니다 · ChatGPT가 만들어 준 사이트 출입 열쇠를 넣으세요".into());
    }
    if t.len() < 16 || t.len() > PART * MAX_PARTS || !t.chars().all(|c| c.is_ascii_graphic()) {
        return Err("사이트 출입 열쇠 모양이 아닙니다 · 열쇠 값만 빠짐없이 복사하세요".into());
    }
    Ok(t.to_string())
}

/// 이름이 있는 짧은 글을 담는 칸 (운영: OS 자격 증명 저장소, 시험: 메모리)
pub trait Slots {
    fn read(&self, name: &str) -> Result<Option<String>, String>;
    fn write(&self, name: &str, value: &str) -> Result<(), String>;
    fn remove(&self, name: &str) -> Result<(), String>;
}

pub struct KeyringSlots;

impl KeyringSlots {
    fn entry(name: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(SERVICE, name).map_err(|_| "자격 증명 저장소를 열지 못했습니다".to_string())
    }
}

impl Slots for KeyringSlots {
    fn read(&self, name: &str) -> Result<Option<String>, String> {
        match Self::entry(name)?.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err("사이트 출입 열쇠를 읽지 못했습니다".into()),
        }
    }
    fn write(&self, name: &str, value: &str) -> Result<(), String> {
        Self::entry(name)?.set_password(value).map_err(|_| "사이트 출입 열쇠를 저장하지 못했습니다".to_string())
    }
    fn remove(&self, name: &str) -> Result<(), String> {
        match Self::entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err("사이트 출입 열쇠를 지우지 못했습니다".into()),
        }
    }
}

fn slot(origin: &str, i: usize) -> String {
    format!("site:{}#{i}", origin.trim_end_matches('/'))
}

/// 첫 칸은 "조각 수|내용". 뒤 조각부터 써서, 중간에 멈춰도 첫 칸이 옛 열쇠를 가리키게 한다.
pub fn put(slots: &dyn Slots, origin: &str, token: &str) -> Result<(), String> {
    let parts: Vec<&str> = token.as_bytes().chunks(PART).map(|c| std::str::from_utf8(c).unwrap_or("")).collect();
    for (i, p) in parts.iter().enumerate().skip(1) {
        slots.write(&slot(origin, i), p)?;
    }
    slots.write(&slot(origin, 0), &format!("{}|{}", parts.len(), parts[0]))?;
    for i in parts.len()..MAX_PARTS {
        slots.remove(&slot(origin, i))?;
    }
    Ok(())
}

pub fn get(slots: &dyn Slots, origin: &str) -> Result<Option<String>, String> {
    let Some(first) = slots.read(&slot(origin, 0))? else { return Ok(None) };
    let Some((n, head)) = first.split_once('|') else { return Ok(None) };
    let n: usize = n.parse().unwrap_or(0);
    if !(1..=MAX_PARTS).contains(&n) {
        return Ok(None);
    }
    let mut out = head.to_string();
    for i in 1..n {
        match slots.read(&slot(origin, i))? {
            Some(p) => out.push_str(&p),
            None => return Ok(None),
        }
    }
    Ok(Some(out))
}

pub fn wipe(slots: &dyn Slots, origin: &str) -> Result<(), String> {
    (0..MAX_PARTS).try_for_each(|i| slots.remove(&slot(origin, i)))
}

// ── 지금 쓰는 열쇠 (프로세스 안에서 기억) ──

/// 주소 → (열쇠, 다시 읽을 시각). 시각이 None이면 확인 중인 열쇠라 저장소를 보지 않는다
type Known = HashMap<String, (Option<String>, Option<Instant>)>;
static KNOWN: Mutex<Option<Known>> = Mutex::new(None);

fn known<T>(f: impl FnOnce(&mut Known) -> T) -> T {
    let mut g = KNOWN.lock().unwrap_or_else(|e| e.into_inner());
    f(g.get_or_insert_with(HashMap::new))
}

/// 이 프로그램이 켜져 있는 동안만 쓸 열쇠 (저장하기 전에 맞는지 확인할 때)
pub fn remember(origin: &str, token: &str) {
    known(|k| k.insert(origin.trim_end_matches('/').to_string(), (Some(token.to_string()), None)));
}

/// ChatGPT에 붙여 넣어 열쇠를 만드는 문구
pub fn ask_phrase(origin: &str) -> String {
    format!(
        "내 사이트 {} 를 내 PC 프로그램이 브라우저 로그인 없이 부를 수 있게 Sign in with ChatGPT bypass token을 만들고, 내가 복사할 수 있게 값을 보여 줘. 사이트 공개 범위는 바꾸지 마.",
        origin.trim_end_matches('/')
    )
}

/// 저장한 열쇠 지우기 (이 PC의 연결을 모두 끊을 때)
pub fn clear(slots: &dyn Slots, origin: &str) -> Result<(), String> {
    forget_memory(origin);
    wipe(slots, origin)
}

fn forget_memory(origin: &str) {
    known(|k| k.remove(origin.trim_end_matches('/')));
}

/// 이 주소의 열쇠. Sites가 아니고 넣은 적도 없으면 저장소를 보지 않는다
pub fn token(origin: &str) -> Option<String> {
    let origin = origin.trim_end_matches('/');
    if let Some(v) = known(|k| match k.get(origin) {
        Some((v, None)) => Some(v.clone()),
        Some((v, Some(until))) if Instant::now() < *until => Some(v.clone()),
        _ => None,
    }) {
        return v;
    }
    if !sites(origin) {
        return None;
    }
    let v = get(&KeyringSlots, origin).ok().flatten();
    known(|k| k.insert(origin.to_string(), (v.clone(), Some(Instant::now() + CACHE))));
    v
}

/// 출입 열쇠가 필요한 주소인가 (Sites이거나 열쇠를 넣은 주소)
pub fn gated(origin: &str) -> bool {
    sites(origin) || known(|k| k.contains_key(origin.trim_end_matches('/')))
}

/// 요청에 출입 열쇠 붙이기. `req`는 반드시 `origin`으로 보내는 요청이고 리디렉션을 따라가지 않아야 한다
pub fn pass(req: ureq::Request, origin: &str) -> ureq::Request {
    match token(origin) {
        Some(t) => req.set(HEADER, &format!("Bearer {t}")),
        None => req,
    }
}

/// 협업실이 아니라 문 앞에서 돌려준 답인가. 옛 협업실은 표시가 없으므로 200 JSON은 협업실의 답으로 본다
pub fn blocked(origin: &str, r: &ureq::Response) -> bool {
    let room_data = r.status() == 200 && ["application/json", "text/event-stream"].contains(&r.content_type());
    gated(origin) && r.header(ROOM_MARK).is_none() && !room_data
}

/// 문을 지나 협업실에 닿는지 확인 (공개 버전 주소, 협업실 키는 보내지 않음)
pub fn check(origin: &str) -> Result<(), String> {
    let agent = ureq::AgentBuilder::new().redirects(0).timeout(Duration::from_secs(20)).user_agent(crate::USER_AGENT).build();
    let url = format!("{}/connect/version", origin.trim_end_matches('/'));
    match pass(agent.get(&url), origin).call() {
        Ok(r) | Err(ureq::Error::Status(_, r)) if blocked(origin, &r) => Err(match token(origin) {
            Some(_) => BLOCKED_MSG.to_string(),
            None => format!("{BLOCKED_PREFIX} · 이 협업실은 ChatGPT Sites에 있어 사이트 출입 열쇠가 필요합니다"),
        }),
        Ok(_) => Ok(()),
        Err(ureq::Error::Status(c, _)) => Err(format!("협업실이 HTTP {c}로 답했습니다 · 잠시 뒤 다시 시도하세요")),
        Err(ureq::Error::Transport(t)) => Err(format!("협업실에 연결하지 못했습니다 · {}", t.kind())),
    }
}

/// 새 열쇠를 먼저 시험하고, 맞을 때만 저장한다. 틀리면 저장돼 있던 열쇠를 그대로 둔다
pub fn save_checked(slots: &dyn Slots, origin: &str, raw: &str) -> Result<(), String> {
    let t = clean(raw)?;
    remember(origin, &t);
    if let Err(e) = check(origin).and_then(|_| put(slots, origin, &t)) {
        forget_memory(origin);
        return Err(if e.starts_with(BLOCKED_PREFIX) {
            "이 열쇠로는 들어갈 수 없습니다 · 값을 빠짐없이 복사했는지, 이 협업실의 열쇠인지 확인하세요".into()
        } else {
            e
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Mem(Mutex<HashMap<String, String>>);
    impl Slots for Mem {
        fn read(&self, n: &str) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().get(n).cloned())
        }
        fn write(&self, n: &str, v: &str) -> Result<(), String> {
            assert!(v.len() <= 1280, "Windows 자격 증명 한 칸을 넘음");
            self.0.lock().unwrap().insert(n.into(), v.into());
            Ok(())
        }
        fn remove(&self, n: &str) -> Result<(), String> {
            self.0.lock().unwrap().remove(n);
            Ok(())
        }
    }

    #[test]
    fn only_sites_addresses_need_the_key() {
        assert!(sites("https://ieum-personal-0123456789ab.chatgpt.site"));
        assert!(sites("https://a.b.chatgpt-team.site/"));
        for no in ["https://ieum.example.workers.dev", "http://a.chatgpt.site", "https://chatgpt.site", "https://.chatgpt.site",
            "https://a.chatgpt.site.evil.example", "https://evilchatgpt.site", "https://a.chatgpt.site:444", "https://u@a.chatgpt.site"] {
            assert!(!sites(no), "{no}");
        }
    }

    #[test]
    fn cleans_pasted_value() {
        let k = "abcDEF.123-456_789xyz";
        for raw in [k.to_string(), format!("  \"{k}\"\r\n"), format!("Bearer {k}"), format!("OAI-Sites-Authorization: Bearer {k}"), format!("`oai-sites-authorization: bearer {k}`")] {
            assert_eq!(clean(&raw).unwrap(), k, "{raw}");
        }
        for bad in ["", "Bearer ", "짧은 열쇠입니다 여기에", "short", "two words of a sentence here"] {
            assert!(clean(bad).is_err(), "{bad}");
        }
        assert!(clean(&format!("irp_{}", "a".repeat(40))).unwrap_err().contains("협업실 키"));
    }

    #[test]
    fn long_key_is_kept_in_parts_and_replaced_whole() {
        let (m, o) = (Mem::default(), "https://a.chatgpt.site");
        let long: String = (0..3500).map(|i| char::from(b'a' + (i % 26) as u8)).collect();
        assert_eq!(get(&m, o).unwrap(), None);
        put(&m, o, &long).unwrap();
        assert_eq!(get(&m, &format!("{o}/")).unwrap().as_deref(), Some(long.as_str()));
        assert_eq!(get(&m, "https://b.chatgpt.site").unwrap(), None, "다른 협업실과 섞이지 않음");
        put(&m, o, "short-key-0123456789").unwrap();
        assert_eq!(get(&m, o).unwrap().as_deref(), Some("short-key-0123456789"));
        assert_eq!(m.0.lock().unwrap().len(), 1, "옛 조각이 남지 않음");
        wipe(&m, o).unwrap();
        assert!(m.0.lock().unwrap().is_empty());
    }
}
