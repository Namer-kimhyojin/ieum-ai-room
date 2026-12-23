//! 코드 연결(여러 역할 한 번에). 서버 규약:
//! - POST /api/v1/pair/start {"roles":["dots","duet"],"mcp":true,"host":"DESKTOP-ABC"}
//!   → {"device","code":"XXXX-XXXX","roles","mcp","expires_in","interval","approve"}
//!   (새 서버는 "role" 키가 섞이면 400. 예전 서버가 400을 주면 역할 하나·MCP 없음일 때만
//!   {"role":"dots"} 하나만 담아 한 번 다시 보냄)
//! - POST /api/v1/pair/poll {"device"} → {"status":"pending"} | 404 {"status":"expired"}
//!   | {"status":"approved","keys":[{"role","token":"irp_…","mcp_key":"ieum_…"(선택)}], "role","token"(예전 형식)}
//!
//! 받은 키는 OS 자격 증명 저장소에만 저장하고 화면·로그에 표시하지 않는다.

use crate::config::Role;
use crate::gate;
use crate::secrets::{check_key_format, is_mcp_key, KeyCheck, KeyKind, SecretStore};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

/// 연결 요청
#[derive(Debug, Clone, PartialEq)]
pub struct StartRequest {
    pub roles: Vec<Role>,
    pub mcp: bool,
    pub host: String,
}

impl StartRequest {
    pub fn body(&self) -> Value {
        let roles: Vec<&str> = self.roles.iter().map(|r| r.as_str()).collect();
        let mut v = json!({ "roles": roles, "mcp": self.mcp });
        if !self.host.is_empty() {
            v["host"] = Value::String(self.host.clone());
        }
        v
    }

    /// 예전 서버용 본문 {"role":"dots"} (역할 하나·MCP 없음일 때만)
    pub fn legacy_body(&self) -> Option<Value> {
        (self.roles.len() == 1 && !self.mcp).then(|| json!({ "role": self.roles[0].as_str() }))
    }
}

/// 연결 시작 응답
#[derive(Debug, Clone, PartialEq)]
pub struct StartResponse {
    pub device: String,
    pub code: String,
    pub roles: Vec<Role>,
    pub mcp: bool,
    pub expires_in: u64,
    pub interval: u64,
    pub approve: Option<String>,
}

pub fn parse_start(v: &Value, requested: &[Role]) -> Result<StartResponse, String> {
    let s = |k: &str| v.get(k).and_then(Value::as_str).map(str::to_string);
    let device = s("device").filter(|d| !d.is_empty() && d.len() <= 256).ok_or("연결 요청 실패: device 없음")?;
    let code = s("code")
        .filter(|c| !c.is_empty() && c.len() <= 32 && c.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'))
        .ok_or("연결 요청 실패: 확인 코드 없음")?;
    let roles = match v.get("roles").and_then(Value::as_array) {
        Some(a) => a
            .iter()
            .filter_map(|r| r.as_str().and_then(|x| Role::parse(x).ok()))
            .collect(),
        None => match s("role").and_then(|r| Role::parse(&r).ok()) {
            Some(r) => vec![r],
            None => requested.to_vec(),
        },
    };
    Ok(StartResponse {
        device,
        code,
        roles,
        mcp: v.get("mcp").and_then(Value::as_bool).unwrap_or(false),
        expires_in: v.get("expires_in").and_then(Value::as_u64).unwrap_or(600).clamp(30, 3600),
        interval: v.get("interval").and_then(Value::as_u64).unwrap_or(3).clamp(1, 30),
        approve: s("approve"),
    })
}

/// 승인된 역할 키. Debug에는 값을 표시하지 않는다.
#[derive(Clone, PartialEq, Eq)]
pub struct PairKey {
    pub role: Role,
    pub token: String,
    pub mcp_key: Option<String>,
}

impl std::fmt::Debug for PairKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "PairKey {{ role: {}, token: <숨김>, mcp_key: {} }}",
            self.role,
            if self.mcp_key.is_some() { "<숨김>" } else { "없음" }
        )
    }
}

/// 조회 결과
#[derive(Debug, Clone, PartialEq)]
pub enum PollStatus {
    Pending,
    Expired,
    Approved(Vec<PairKey>),
}

/// 조회 응답 해석. 요청하지 않은 역할·형식이 틀린 키는 거부한다.
pub fn parse_poll(v: &Value, requested: &[Role]) -> Result<PollStatus, String> {
    match v.get("status").and_then(Value::as_str) {
        Some("pending") | None => return Ok(PollStatus::Pending),
        Some("expired") => return Ok(PollStatus::Expired),
        Some("approved") => {}
        Some(other) => return Err(format!("알 수 없는 연결 상태: {}", other.chars().take(20).collect::<String>())),
    }
    let mut raw: Vec<(String, String, Option<String>)> = Vec::new();
    if let Some(keys) = v.get("keys").and_then(Value::as_array) {
        for k in keys {
            let role = k.get("role").and_then(Value::as_str).unwrap_or("").to_string();
            let token = k.get("token").and_then(Value::as_str).unwrap_or("").to_string();
            let mcp = k.get("mcp_key").and_then(Value::as_str).map(str::to_string);
            raw.push((role, token, mcp));
        }
    } else {
        // 예전 서버: 역할 하나
        let role = v.get("role").and_then(Value::as_str).unwrap_or("").to_string();
        let token = v.get("token").and_then(Value::as_str).unwrap_or("").to_string();
        raw.push((role, token, None));
    }
    let mut out: Vec<PairKey> = Vec::new();
    for (role, token, mcp) in raw {
        let role = Role::parse(&role).map_err(|_| "승인 응답의 역할을 알 수 없습니다".to_string())?;
        if !requested.contains(&role) {
            return Err(format!("요청하지 않은 역할({role})이 승인되었습니다. 다시 시도하세요"));
        }
        if !token.starts_with("irp_") || matches!(check_key_format(&token), KeyCheck::Reject(_)) {
            return Err(format!("{}({role}) 조회 키 형식이 올바르지 않습니다", role.label()));
        }
        let mcp_key = match mcp {
            Some(k) if is_mcp_key(&k) => Some(k),
            Some(_) => return Err(format!("{}({role}) MCP 키 형식이 올바르지 않습니다", role.label())),
            None => None,
        };
        if out.iter().any(|k| k.role == role) {
            continue;
        }
        out.push(PairKey { role, token, mcp_key });
    }
    if out.is_empty() {
        return Err("승인 응답에 키가 없습니다".into());
    }
    Ok(PollStatus::Approved(out))
}

/// 이 PC 이름 (표시용, 64자 이내, 영숫자·-·_·.만)
pub fn host_name() -> String {
    let raw = std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_default();
    sanitize_host(&raw)
}

pub fn sanitize_host(raw: &str) -> String {
    raw.chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .take(64)
        .collect()
}

/// 연결 API 클라이언트 (리디렉션 미허용)
pub struct PairClient {
    agent: ureq::Agent,
    origin: String,
}

impl PairClient {
    pub fn new(origin: &str) -> Self {
        PairClient {
            agent: ureq::AgentBuilder::new()
                .redirects(0)
                .timeout_connect(Duration::from_secs(15))
                .timeout(Duration::from_secs(30))
                .user_agent(crate::USER_AGENT)
                .build(),
            origin: origin.trim_end_matches('/').to_string(),
        }
    }

    fn post(&self, path: &str, body: &Value) -> Result<Value, String> {
        self.post_status(path, body).map_err(|(_, e)| e)
    }

    /// 실패 시 (HTTP 상태 코드, 안내 문구)
    fn post_status(&self, path: &str, body: &Value) -> Result<Value, (Option<u16>, String)> {
        let url = format!("{}{path}", self.origin);
        let parse = |r: ureq::Response| -> Option<Value> {
            r.into_string().ok().and_then(|t| serde_json::from_str(&t).ok())
        };
        match gate::pass(self.agent.post(&url), &self.origin)
            .set("Content-Type", "application/json")
            .send_string(&body.to_string())
        {
            Ok(r) | Err(ureq::Error::Status(_, r)) if gate::blocked(&self.origin, &r) => Err((None, gate::BLOCKED_MSG.into())),
            Ok(r) => parse(r).ok_or_else(|| (None, "응답 해석 실패".to_string())),
            Err(ureq::Error::Status(404, _)) => Ok(json!({"status": "expired"})),
            Err(ureq::Error::Status(code, r)) => {
                let msg = parse(r)
                    .and_then(|v| v.get("error").and_then(|e| e.as_str()).map(|s| s.chars().take(200).collect::<String>()))
                    .unwrap_or_default();
                Err((Some(code), format!("서버 오류 {code} {msg}").trim().to_string()))
            }
            Err(e) => Err((None, format!("서버에 연결하지 못했습니다: {}", e.kind()))),
        }
    }

    pub fn start(&self, req: &StartRequest) -> Result<StartResponse, String> {
        let v = match self.post_status("/api/v1/pair/start", &req.body()) {
            Ok(v) => v,
            // 예전 서버는 {"role"} 하나만 받는다 → 역할 하나·MCP 없음이면 그 형식으로 한 번 더
            Err((Some(400), e)) => match req.legacy_body() {
                Some(old) => self.post("/api/v1/pair/start", &old).map_err(|e2| format!("{e2} (새 형식: {e})"))?,
                None => return Err(e),
            },
            Err((_, e)) => return Err(e),
        };
        if v.get("status").and_then(Value::as_str) == Some("expired") {
            return Err("이 협업실은 코드 연결을 지원하지 않습니다(404). 협업실을 최신 버전으로 업데이트하세요".into());
        }
        parse_start(&v, &req.roles)
    }

    /// 조회 1회. 바깥 Err = 네트워크·서버 오류(재시도), 안쪽 Err = 응답 내용 오류(중단)
    pub fn poll(&self, device: &str, requested: &[Role]) -> Result<Result<PollStatus, String>, String> {
        let v = self.post("/api/v1/pair/poll", &json!({ "device": device }))?;
        Ok(parse_poll(&v, requested))
    }
}

/// 연결 결과
#[derive(Debug, Clone, PartialEq)]
pub struct PairOutcome {
    /// 키를 저장한 역할과 MCP 키 저장 여부
    pub stored: Vec<(Role, bool)>,
    /// 요청했지만 승인되지 않은 역할
    pub missing: Vec<Role>,
}

/// 받은 키를 저장한다 (REST 키는 항상, MCP 키는 받았을 때만)
pub fn store_keys(store: &dyn SecretStore, keys: &[PairKey]) -> Result<Vec<(Role, bool)>, String> {
    let mut out = Vec::new();
    for k in keys {
        store.set_kind(k.role, KeyKind::Rest, &k.token)?;
        let mcp = match &k.mcp_key {
            Some(m) => {
                store.set_kind(k.role, KeyKind::Mcp, m)?;
                true
            }
            None => false,
        };
        out.push((k.role, mcp));
    }
    Ok(out)
}

/// 확인 코드 만료 (서버가 expired로 답함)
pub const PAIR_EXPIRED: &str = "확인 코드가 만료됐습니다. 다시 실행하세요";
/// 기다리는 시간 안에 승인되지 않음
pub const PAIR_TIMEOUT: &str = "시간 안에 승인되지 않았습니다. 다시 실행하세요";
/// 사용자가 창을 닫아 취소함
pub const PAIR_CANCELLED: &str = "설치를 취소했습니다";

/// 시작 → (코드 표시 콜백) → 승인될 때까지 조회 → 저장.
/// `max_wait`: 기다릴 최대 시간 (None이면 서버 expires_in)
pub fn pair_and_store(
    origin: &str,
    req: &StartRequest,
    store: &dyn SecretStore,
    on_code: &mut dyn FnMut(&StartResponse),
    max_wait: Option<Duration>,
) -> Result<PairOutcome, String> {
    pair_and_store_until(origin, req, store, on_code, max_wait, &|| false)
}

/// `pair_and_store`와 같고, 기다리는 동안 `cancelled()`가 참이면 PAIR_CANCELLED로 멈춘다.
pub fn pair_and_store_until(
    origin: &str,
    req: &StartRequest,
    store: &dyn SecretStore,
    on_code: &mut dyn FnMut(&StartResponse),
    max_wait: Option<Duration>,
    cancelled: &dyn Fn() -> bool,
) -> Result<PairOutcome, String> {
    let client = PairClient::new(origin);
    let start = client.start(req)?;
    on_code(&start);
    let wait = max_wait.unwrap_or(Duration::from_secs(start.expires_in));
    let until = Instant::now() + wait;
    let mut errors = 0;
    while Instant::now() < until {
        // 1초씩 나눠 자며 취소를 확인한다
        for _ in 0..start.interval.max(1) {
            if cancelled() {
                return Err(PAIR_CANCELLED.into());
            }
            std::thread::sleep(Duration::from_secs(1));
        }
        match client.poll(&start.device, &req.roles) {
            Ok(Ok(PollStatus::Pending)) => errors = 0,
            Ok(Ok(PollStatus::Expired)) => return Err(PAIR_EXPIRED.into()),
            Ok(Ok(PollStatus::Approved(keys))) => {
                let stored = store_keys(store, &keys)?;
                let missing = req
                    .roles
                    .iter()
                    .copied()
                    .filter(|r| !stored.iter().any(|(s, _)| s == r))
                    .collect();
                return Ok(PairOutcome { stored, missing });
            }
            // 승인 응답 자체가 잘못됨: 서버는 키를 한 번만 주므로 재시도하지 않음
            Ok(Err(e)) => return Err(e),
            Err(e) => {
                errors += 1;
                if errors >= 20 {
                    return Err(e);
                }
            }
        }
    }
    Err(PAIR_TIMEOUT.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tok(c: char) -> String {
        format!("irp_{}", c.to_string().repeat(40))
    }

    #[test]
    fn start_body_shapes() {
        let multi = StartRequest { roles: vec![Role::Dots, Role::Duet], mcp: true, host: "PC-1".into() };
        assert_eq!(multi.body(), json!({"roles":["dots","duet"],"mcp":true,"host":"PC-1"}));
        assert_eq!(multi.legacy_body(), None);
        // 역할 하나·MCP 없음: 새 형식만 (새 서버는 role이 섞이면 400), 예전 서버용 본문은 따로
        let single = StartRequest { roles: vec![Role::Dots], mcp: false, host: "PC-1".into() };
        assert_eq!(single.body(), json!({"roles":["dots"],"mcp":false,"host":"PC-1"}));
        assert!(single.body().get("role").is_none());
        assert_eq!(single.legacy_body(), Some(json!({"role":"dots"})));
        let single_mcp = StartRequest { roles: vec![Role::Dots], mcp: true, host: String::new() };
        assert_eq!(single_mcp.body(), json!({"roles":["dots"],"mcp":true}));
        assert_eq!(single_mcp.legacy_body(), None);
    }

    #[test]
    fn start_response_parsing() {
        let v = json!({"device":"ab".repeat(40),"code":"ABCD-EFGH","roles":["dots","duet"],"mcp":true,"expires_in":600,"interval":3,"approve":"https://x.dev/room#operations"});
        let r = parse_start(&v, &[Role::Dots, Role::Duet]).unwrap();
        assert_eq!(r.code, "ABCD-EFGH");
        assert_eq!(r.roles, vec![Role::Dots, Role::Duet]);
        assert!(r.mcp);
        assert_eq!((r.expires_in, r.interval), (600, 3));
        // 예전 서버 응답 (role 하나, mcp 없음)
        let old = json!({"device":"d","code":"WXYZ-2345","role":"dots","expires_in":600,"interval":3});
        let r = parse_start(&old, &[Role::Dots]).unwrap();
        assert_eq!(r.roles, vec![Role::Dots]);
        assert!(!r.mcp);
        assert!(parse_start(&json!({"code":"A"}), &[]).is_err());
        assert!(parse_start(&json!({"device":"d","code":"A B"}), &[]).is_err());
    }

    #[test]
    fn poll_parsing_multi_and_legacy() {
        let req = [Role::Dots, Role::Duet];
        assert_eq!(parse_poll(&json!({"status":"pending"}), &req).unwrap(), PollStatus::Pending);
        assert_eq!(parse_poll(&json!({"status":"expired"}), &req).unwrap(), PollStatus::Expired);
        let mcp = format!("ieum_{}", "0a".repeat(40));
        let v = json!({"status":"approved","keys":[
            {"role":"dots","token":tok('a'),"mcp_key":mcp},
            {"role":"duet","token":tok('b')}
        ],"role":"dots","token":tok('a')});
        match parse_poll(&v, &req).unwrap() {
            PollStatus::Approved(k) => {
                assert_eq!(k.len(), 2);
                assert_eq!(k[0].role, Role::Dots);
                assert_eq!(k[0].mcp_key.as_deref(), Some(mcp.as_str()));
                assert_eq!(k[1].mcp_key, None);
                // Debug에 키 값 없음
                let dbg = format!("{k:?}");
                assert!(!dbg.contains("irp_") && !dbg.contains("ieum_0a"), "{dbg}");
            }
            other => panic!("{other:?}"),
        }
        // 예전 형식
        let legacy = json!({"status":"approved","role":"dots","token":tok('c')});
        match parse_poll(&legacy, &[Role::Dots]).unwrap() {
            PollStatus::Approved(k) => assert_eq!(k, vec![PairKey { role: Role::Dots, token: tok('c'), mcp_key: None }]),
            other => panic!("{other:?}"),
        }
        // 요청 안 한 역할·형식 오류 거부
        assert!(parse_poll(&json!({"status":"approved","keys":[{"role":"muse","token":tok('a')}]}), &req).is_err());
        assert!(parse_poll(&json!({"status":"approved","keys":[{"role":"dots","token":"nope"}]}), &req).is_err());
        assert!(parse_poll(&json!({"status":"approved","keys":[{"role":"dots","token":tok('a'),"mcp_key":"ieum_short"}]}), &req).is_err());
        assert!(parse_poll(&json!({"status":"approved","keys":[]}), &req).is_err());
    }

    #[test]
    fn stores_rest_and_mcp_keys() {
        let store = crate::secrets::MemoryStore::new();
        let mcp = format!("ieum_{}", "0b".repeat(40));
        let r = store_keys(
            &store,
            &[
                PairKey { role: Role::Dots, token: tok('a'), mcp_key: Some(mcp.clone()) },
                PairKey { role: Role::Muse, token: tok('b'), mcp_key: None },
            ],
        )
        .unwrap();
        assert_eq!(r, vec![(Role::Dots, true), (Role::Muse, false)]);
        assert_eq!(store.get(Role::Dots).unwrap(), Some(tok('a')));
        assert_eq!(store.get_kind(Role::Dots, KeyKind::Mcp).unwrap(), Some(mcp));
        assert_eq!(store.get_kind(Role::Muse, KeyKind::Mcp).unwrap(), None);
    }

    #[test]
    fn host_is_sanitized() {
        assert_eq!(sanitize_host("DESKTOP-ABC 1\"<>"), "DESKTOP-ABC1");
        assert_eq!(sanitize_host(&"a".repeat(100)).len(), 64);
    }
}
