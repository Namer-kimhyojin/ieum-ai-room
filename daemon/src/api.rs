//! 이음 REST 조회 API (GET /api/v1/{role}/check, /poll) 클라이언트와 응답 해석.

use crate::config::Role;
use crate::gate;
use serde::Deserialize;
use std::fmt;
use std::time::Duration;

/// 키가 거부(401/403)되었을 때 트레이·status에 보이는 안내 (협업실에서 '모두 끊기' 등)
pub const DISCONNECTED_MSG: &str = "연결이 해제되었습니다 · '다시 연결'을 누르세요";

/// 사용자가 협업실에서 꺼 둔 비서의 상태 문구 앞머리 (창 화면이 이 값으로 '꺼짐'을 알아본다)
pub const ROLE_OFF_PREFIX: &str = "꺼짐";

/// 조회 종류
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Endpoint {
    /// 연결 시험 (/check)
    Check,
    /// 예약 조회 (/poll)
    Poll,
}

impl Endpoint {
    pub fn path(self) -> &'static str {
        match self {
            Endpoint::Check => "check",
            Endpoint::Poll => "poll",
        }
    }
}

pub fn endpoint_url(origin: &str, role: Role, ep: Endpoint) -> String {
    format!("{}/api/v1/{}/{}", origin.trim_end_matches('/'), role, ep.path())
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct NextItem {
    pub scope: String,
    pub id: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct QueueItem {
    pub scope: String,
    pub id: u64,
    #[serde(default)]
    pub action: Option<String>,
    /// 같은 번호라도 차례가 바뀌면 달라지는 값. 예) 나눈 비서에게 합치기로 다시 온 업무
    #[serde(default)]
    pub turn: Option<String>,
}

/// 서버 응답 (알 수 없는 필드는 무시)
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct PollResponse {
    pub role: String,
    #[serde(default)]
    pub checked_at: serde_json::Value,
    #[serde(default)]
    pub poll_after_seconds: Option<u64>,
    pub needs_attention: bool,
    #[serde(default)]
    pub scheduled: Option<bool>,
    #[serde(default)]
    pub ready: i64,
    #[serde(default)]
    pub mentions: i64,
    #[serde(default)]
    pub signals: i64,
    #[serde(default)]
    pub next: Option<NextItem>,
    #[serde(default)]
    pub action: Option<String>,
    #[serde(default)]
    pub guidance_update: Option<bool>,
    #[serde(default)]
    pub plans: Option<i64>,
    #[serde(default)]
    pub revision: Option<String>,
    /// 겹치지 않는 할 일 목록. 첫 줄은 next와 같다 (1.59.0부터)
    #[serde(default)]
    pub queue: Vec<QueueItem>,
    /// 이 비서를 동시에 몇 명까지 띄우나 (없으면 1)
    #[serde(default)]
    pub crew: Option<u64>,
    /// 협업실이 정한 실행 방식 (app | server | pc)
    #[serde(default)]
    pub runner: Option<String>,
    /// 다른 방식이 맡아 이 PC는 쉬어야 하는가
    #[serde(default)]
    pub resting: Option<bool>,
    /// poll_after_seconds가 사용자가 협업실에서 정한 값인가 (PC 설정보다 우선)
    #[serde(default)]
    pub interval_set: Option<bool>,
    /// 잠자는 연결이 붙어 있는 동안의 확인 간격(초). 선을 건 채 조회했고 이 PC가 맡은 비서일 때만 온다
    #[serde(default)]
    pub line_seconds: Option<u64>,
    /// 협업실 전체가 일시정지 중인가 (resting과 함께 온다)
    #[serde(default)]
    pub paused: Option<bool>,
}

impl PollResponse {
    pub fn guidance_update(&self) -> bool {
        self.guidance_update == Some(true)
    }

    /// 한 줄 요약 (키 없음)
    pub fn summary(&self) -> String {
        let mut s = format!(
            "needs_attention={} · 업무 {} · 지목 {} · 신호 {}",
            self.needs_attention, self.ready, self.mentions, self.signals
        );
        if let Some(p) = self.plans {
            s.push_str(&format!(" · 계획 {p}"));
        }
        match &self.next {
            Some(n) => s.push_str(&format!(" · 다음 {} #{}", n.scope, n.id)),
            None => s.push_str(" · 다음 없음"),
        }
        if let Some(a) = &self.action {
            s.push_str(&format!(" · action={a}"));
        }
        if self.guidance_update() {
            s.push_str(" · 지침 갱신");
        }
        s
    }
}

/// 조회 오류 분류
#[derive(Debug, Clone, PartialEq)]
pub enum PollError {
    /// 401/403: 그 역할 중지 ("키 확인 필요")
    Unauthorized(u16),
    /// 403 + role_off: 사용자가 협업실에서 이 비서를 꺼 둠. 오류가 아니므로 멈추지 않고 다음 주기에 다시 확인한다.
    RoleOff,
    /// 응답 역할 불일치: 그 역할 중지
    RoleMismatch { expected: String, got: String },
    /// 3xx: 리디렉션 거부 (재시도 간격 늘림)
    Redirect(u16),
    /// ChatGPT Sites 문 앞에서 막힘: 사이트 출입 열쇠 문제. 협업실 키는 멀쩡하므로 멈추지 않는다 (재시도 간격 늘림)
    Gate,
    /// 그 외 HTTP 오류 (5xx 등, 재시도 간격 늘림)
    Http(u16),
    /// 네트워크 오류 (재시도 간격 늘림)
    Network(String),
    /// 응답 형식 오류 (재시도 간격 늘림)
    Invalid(String),
}

impl PollError {
    /// 그 역할을 멈춰야 하는 오류인가
    pub fn is_fatal(&self) -> bool {
        matches!(self, PollError::Unauthorized(_) | PollError::RoleMismatch { .. })
    }
}

impl fmt::Display for PollError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            PollError::Unauthorized(c) => write!(
                f,
                "HTTP {c} · {DISCONNECTED_MSG}"
            ),
            PollError::RoleMismatch { expected, got } => write!(
                f,
                "역할 불일치: 설정 역할 {expected}, 응답 역할 {got} · 다른 역할의 키가 저장되었는지 확인하세요"
            ),
            PollError::Redirect(c) => write!(f, "HTTP {c} 리디렉션 거부 · origin 주소를 확인하세요"),
            PollError::RoleOff => write!(f, "{ROLE_OFF_PREFIX} · 협업실 협업 운영에서 이 비서를 켜면 다시 조회합니다"),
            PollError::Gate => f.write_str(gate::BLOCKED_MSG),
            PollError::Http(c) => write!(f, "HTTP {c} 서버 오류"),
            PollError::Network(m) => write!(f, "네트워크 오류: {m}"),
            PollError::Invalid(m) => write!(f, "응답 형식 오류: {m}"),
        }
    }
}

/// 상태 코드 분류 (200 외)
pub fn classify_status(code: u16) -> PollError {
    match code {
        401 | 403 => PollError::Unauthorized(code),
        300..=399 => PollError::Redirect(code),
        _ => PollError::Http(code),
    }
}

/// 403 본문이 '사용자가 꺼 둔 비서' 응답인지. 예) {"error":"닷츠는 사용자가 꺼 두었습니다…","role_off":true}
pub fn role_off_body(body: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("role_off").and_then(|x| x.as_bool()))
        .unwrap_or(false)
}

/// 서버가 준 scope 값이 안전한 짧은 식별자인지 검사
fn valid_scope(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 32
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_' || c == '-')
}

/// 응답 본문 해석과 검증
pub fn parse_response(expected: Role, body: &str) -> Result<PollResponse, PollError> {
    let r: PollResponse =
        serde_json::from_str(body).map_err(|e| PollError::Invalid(format!("JSON 해석 실패: {e}")))?;
    if r.role != expected.as_str() {
        return Err(PollError::RoleMismatch {
            expected: expected.as_str().to_string(),
            got: r.role.chars().take(40).collect(),
        });
    }
    if let Some(n) = &r.next {
        if !valid_scope(&n.scope) {
            return Err(PollError::Invalid(format!(
                "허용되지 않는 scope 값: {}",
                n.scope.chars().take(40).collect::<String>()
            )));
        }
    }
    if let Some(a) = &r.action {
        if a != "assign" && a != "finalize" {
            return Err(PollError::Invalid(format!(
                "알 수 없는 action 값: {}",
                a.chars().take(40).collect::<String>()
            )));
        }
    }
    if let Some(rev) = &r.revision {
        if rev.len() > 128 {
            return Err(PollError::Invalid("revision 값이 너무 깁니다".into()));
        }
    }
    Ok(r)
}

/// 처리할 일 (응답에서 결정)
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Work {
    /// 할 일 없음
    Idle,
    /// next.scope/next.id 한 건 (action: assign/finalize 선택)
    Item {
        scope: String,
        id: u64,
        action: Option<String>,
        turn: Option<String>,
    },
    /// next 없이 지침 갱신만
    Guidance { revision: String },
    /// needs_attention=true인데 next가 없음: 역할의 다음 조회 도구로 확인
    General { action: Option<String> },
}

impl Work {
    /// 중복 방지 키 (scope, id, action, 차례)
    pub fn dedupe_key(&self) -> Option<String> {
        match self {
            Work::Idle => None,
            Work::Item { scope, id, action, turn } => Some(format!(
                "{scope}:{id}:{}{}",
                action.as_deref().unwrap_or(""),
                turn.as_ref().map(|t| format!(":{t}")).unwrap_or_default()
            )),
            Work::Guidance { revision } => Some(format!("guidance:0:{revision}")),
            Work::General { action } => {
                Some(format!("general:0:{}", action.as_deref().unwrap_or("")))
            }
        }
    }

    /// 같은 대상인가 (action은 보지 않는다)
    pub fn same_item(&self, other: &Work) -> bool {
        match (self, other) {
            (Work::Item { scope: a, id: x, .. }, Work::Item { scope: b, id: y, .. }) => a == b && x == y,
            _ => self == other,
        }
    }

    pub fn describe(&self) -> String {
        match self {
            Work::Idle => "대기 없음".into(),
            Work::Item { scope, id, action, .. } => match action {
                Some(a) => format!("{scope} #{id} ({a})"),
                None => format!("{scope} #{id}"),
            },
            Work::Guidance { .. } => "지침 갱신만".into(),
            Work::General { action } => match action {
                Some(a) => format!("다음 요청 확인 ({a})"),
                None => "다음 요청 확인".into(),
            },
        }
    }
}

pub fn decide(r: &PollResponse) -> Work {
    if !r.needs_attention {
        return if r.guidance_update() {
            Work::Guidance {
                revision: r.revision.clone().unwrap_or_default(),
            }
        } else {
            Work::Idle
        };
    }
    if let Some(n) = &r.next {
        return Work::Item {
            scope: n.scope.clone(),
            id: n.id,
            action: r.action.clone(),
            turn: r.queue.iter().find(|q| q.scope == n.scope && q.id == n.id).and_then(|q| q.turn.clone()),
        };
    }
    if r.guidance_update() && r.action.is_none() {
        return Work::Guidance {
            revision: r.revision.clone().unwrap_or_default(),
        };
    }
    Work::General {
        action: r.action.clone(),
    }
}

/// 이번 조회로 할 수 있는 일. 목록(queue)이 있으면 그 차례대로, 없으면(옛 협업실) decide의 한 건
pub fn plan(r: &PollResponse) -> Vec<Work> {
    let first = decide(r);
    if !matches!(first, Work::Item { .. }) {
        return if first == Work::Idle { Vec::new() } else { vec![first] };
    }
    let mut list: Vec<Work> = Vec::new();
    let rest = r.queue.iter().filter(|q| valid_scope(&q.scope) && matches!(q.action.as_deref(), None | Some("assign") | Some("finalize")));
    for w in std::iter::once(first).chain(rest.map(|q| Work::Item { scope: q.scope.clone(), id: q.id, action: q.action.clone(), turn: q.turn.clone() })) {
        // 같은 번호는 한 번만 (action이 달라도 같은 일이다)
        if !list.iter().any(|x| x.same_item(&w)) {
            list.push(w);
        }
    }
    list
}

/// 잠자는 연결을 건 채 조회할 때 붙이는 표시
pub const LINE_HEADER: &str = "X-Ieum-Line";

/// HTTP 클라이언트 (리디렉션 미허용, 쿼리·본문 없음)
pub struct Client {
    agent: ureq::Agent,
    origin: String,
}

impl Client {
    pub fn new(origin: &str) -> Self {
        let agent = ureq::AgentBuilder::new()
            .redirects(0)
            .timeout_connect(Duration::from_secs(15))
            .timeout(Duration::from_secs(45))
            .user_agent(crate::USER_AGENT)
            .build();
        Client {
            agent,
            origin: origin.trim_end_matches('/').to_string(),
        }
    }

    pub fn origin(&self) -> &str {
        &self.origin
    }

    /// 조회 1회. 키는 Authorization 헤더에만 넣는다.
    pub fn fetch(&self, role: Role, ep: Endpoint, key: &str) -> Result<PollResponse, PollError> {
        self.fetch_lined(role, ep, key, false)
    }

    /// 조회 1회. lined: 잠자는 연결이 붙어 있음을 협업실에 알린다(그동안은 30분마다만 확인해도 늦었다고 보지 않는다)
    pub fn fetch_lined(&self, role: Role, ep: Endpoint, key: &str, lined: bool) -> Result<PollResponse, PollError> {
        let url = endpoint_url(&self.origin, role, ep);
        let auth = format!("Bearer {key}");
        let mut req = gate::pass(self.agent.get(&url), &self.origin)
            .set("Authorization", &auth)
            .set("Accept", "application/json");
        if lined {
            req = req.set(LINE_HEADER, "1");
        }
        let result = req.call();
        drop(auth);
        let resp = match result {
            Ok(r) | Err(ureq::Error::Status(_, r)) if gate::blocked(&self.origin, &r) => return Err(PollError::Gate),
            Ok(r) => r,
            Err(ureq::Error::Status(code, r)) => {
                // 꺼 둔 비서: 403 {"role_off":true} → 키 문제가 아니므로 멈추지 않는다.
                if code == 403 && r.into_string().map(|b| role_off_body(&b)).unwrap_or(false) {
                    return Err(PollError::RoleOff);
                }
                return Err(classify_status(code));
            }
            Err(ureq::Error::Transport(t)) => {
                return Err(PollError::Network(t.kind().to_string()))
            }
        };
        let code = resp.status();
        if code != 200 {
            return Err(classify_status(code));
        }
        let body = resp
            .into_string()
            .map_err(|e| PollError::Invalid(format!("본문 읽기 실패: {e}")))?;
        parse_response(role, &body)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(extra: &str) -> String {
        format!(
            r#"{{"role":"dots","checked_at":1734500000000,"poll_after_seconds":3600,"needs_attention":true,"scheduled":true,"ready":1,"mentions":0,"signals":1,"truncated":false,"revision":"abc"{extra}}}"#
        )
    }

    #[test]
    fn parses_full_response() {
        let r = parse_response(Role::Dots, &body(r#","next":{"scope":"job","id":42}"#)).unwrap();
        assert!(r.needs_attention);
        assert_eq!(r.poll_after_seconds, Some(3600));
        assert_eq!(
            r.next,
            Some(NextItem {
                scope: "job".into(),
                id: 42
            })
        );
        assert_eq!(
            decide(&r),
            Work::Item {
                scope: "job".into(),
                id: 42,
                action: None,
                turn: None
            }
        );
        assert!(r.summary().contains("job #42"));
    }

    #[test]
    fn role_mismatch_is_fatal() {
        let e = parse_response(Role::Muse, &body("")).unwrap_err();
        assert!(matches!(e, PollError::RoleMismatch { .. }));
        assert!(e.is_fatal());
    }

    #[test]
    fn invalid_json_and_values() {
        assert!(matches!(
            parse_response(Role::Dots, "not json"),
            Err(PollError::Invalid(_))
        ));
        assert!(matches!(
            parse_response(Role::Dots, r#"{"role":"dots"}"#),
            Err(PollError::Invalid(_))
        ));
        assert!(matches!(
            parse_response(Role::Dots, &body(r#","next":{"scope":"job; rm -rf","id":1}"#)),
            Err(PollError::Invalid(_))
        ));
        assert!(matches!(
            parse_response(Role::Dots, &body(r#","action":"pay""#)),
            Err(PollError::Invalid(_))
        ));
    }

    #[test]
    fn decide_variants() {
        let idle = parse_response(
            Role::Dots,
            r#"{"role":"dots","needs_attention":false,"next":null,"revision":"r"}"#,
        )
        .unwrap();
        assert_eq!(decide(&idle), Work::Idle);

        let guidance = parse_response(
            Role::Dots,
            r#"{"role":"dots","needs_attention":true,"guidance_update":true,"next":null,"revision":"r2"}"#,
        )
        .unwrap();
        assert_eq!(
            decide(&guidance),
            Work::Guidance {
                revision: "r2".into()
            }
        );
        assert_eq!(decide(&guidance).dedupe_key().unwrap(), "guidance:0:r2");

        let assign = parse_response(
            Role::Pickle,
            r#"{"role":"pickle","needs_attention":true,"action":"assign","plans":1,"next":{"scope":"plan","id":9}}"#,
        )
        .unwrap();
        let w = decide(&assign);
        assert_eq!(w.dedupe_key().unwrap(), "plan:9:assign");

        let general = parse_response(Role::Muse, r#"{"role":"muse","needs_attention":true}"#).unwrap();
        assert_eq!(decide(&general), Work::General { action: None });
    }

    #[test]
    fn status_classification() {
        assert!(classify_status(401).is_fatal());
        assert!(classify_status(403).is_fatal());
        assert_eq!(classify_status(302), PollError::Redirect(302));
        assert_eq!(classify_status(503), PollError::Http(503));
        assert!(!classify_status(500).is_fatal());
        assert!(!PollError::RoleOff.is_fatal());
        assert!(role_off_body(r#"{"error":"꺼짐","role_off":true}"#));
        assert!(!role_off_body(r#"{"error":"forbidden"}"#));
        assert!(PollError::RoleOff.to_string().contains("꺼짐"));
        assert!(classify_status(401).to_string().contains(DISCONNECTED_MSG));
    }

    #[test]
    fn url_shape() {
        assert_eq!(
            endpoint_url("https://x.dev/", Role::Duet, Endpoint::Poll),
            "https://x.dev/api/v1/duet/poll"
        );
        assert_eq!(
            endpoint_url("https://x.dev", Role::Dots, Endpoint::Check),
            "https://x.dev/api/v1/dots/check"
        );
    }
}
