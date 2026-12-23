//! `ieum-connect mcp-stdio <역할> --origin <주소>`: stdio MCP ↔ 이음 /bridge 중계.
//!
//! Antigravity CLI(agy)는 원격 MCP 헤더의 `${VAR}`를 풀지 않아(2026-12, agy 1.6.1에서 확인) 키를
//! 설정 파일에 넣어야만 원격 서버를 쓸 수 있다. 대신 stdio 서버로 이 명령을 등록하면, agy가 넘겨준
//! 환경 변수 IEUM_<역할>_MCP_KEY(ieum-connect가 그 역할 실행 때만 넣음)로 /bridge에 붙는다.
//! 키는 파일·명령줄·로그 어디에도 남지 않는다. 키가 없으면(사람이 직접 띄운 agy 등) 연결하지 않는다.
//!
//! 규칙: 표준 입력 한 줄 = JSON-RPC 메시지 하나 → /bridge에 POST.
//! 응답 본문(JSON 또는 SSE의 data 줄)은 한 줄씩 표준 출력으로. 알림(id 없음)·202는 출력 없음.
//! HTTP 오류는 id가 있는 요청에만 JSON-RPC 오류로 돌려준다. 진단은 표준 오류로만.

use crate::config::Role;
use crate::gate;
use crate::mcpreg::bridge_url;
use crate::secrets::mcp_env_var;
use serde_json::{json, Value};
use std::io::{BufRead, Read, Write};
use std::path::PathBuf;
use std::time::Duration;

/// agy 설정에 넣을 중계 프로그램 경로: 같은 폴더의 ieum-connect.exe (트레이가 실행 중이어도 콘솔 프로그램을 씀)
pub fn proxy_exe() -> Result<PathBuf, String> {
    let me = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = if cfg!(windows) { "ieum-connect.exe" } else { "ieum-connect" };
    let sibling = me.with_file_name(name);
    Ok(if sibling.is_file() { sibling } else { me })
}

/// 응답 본문 → 표준 출력에 쓸 메시지들 (JSON 한 덩어리 또는 SSE data 줄)
pub fn messages_from_body(content_type: &str, body: &str) -> Vec<String> {
    let body = body.trim();
    if body.is_empty() {
        return Vec::new();
    }
    if content_type.contains("text/event-stream") {
        let mut out = Vec::new();
        let mut cur = String::new();
        for line in body.lines() {
            if let Some(d) = line.strip_prefix("data:") {
                cur.push_str(d.trim_start());
            } else if line.trim().is_empty() && !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        }
        if !cur.is_empty() {
            out.push(cur);
        }
        return out.into_iter().filter_map(|m| one_line(&m)).collect();
    }
    one_line(body).into_iter().collect()
}

/// JSON을 한 줄로 (JSON이 아니면 버림)
fn one_line(text: &str) -> Option<String> {
    serde_json::from_str::<Value>(text).ok().map(|v| v.to_string())
}

/// id가 있는 요청이 실패했을 때 돌려줄 JSON-RPC 오류
pub fn error_reply(id: &Value, message: &str) -> String {
    json!({"jsonrpc": "2.0", "id": id, "error": {"code": -32000, "message": message}}).to_string()
}

/// HTTP 상태 → 사람이 읽을 사유 (본문의 error 문구가 있으면 함께)
fn http_reason(code: u16, body: &str) -> String {
    let detail = serde_json::from_str::<Value>(body)
        .ok()
        .and_then(|v| v.get("error").and_then(|e| e.as_str().map(String::from)))
        .unwrap_or_default();
    let base = match code {
        401 | 403 => "이음 MCP 키가 거부됨 (협업실에서 PC 연결을 다시 승인하세요)",
        429 => "이음 서버 요청 한도",
        _ => "이음 서버 오류",
    };
    if detail.is_empty() {
        format!("{base} · HTTP {code}")
    } else {
        format!("{base} · HTTP {code} · {detail}")
    }
}

/// 중계 실행 (표준 입력이 닫힐 때까지)
pub fn run(role: Role, origin: &str) -> Result<(), String> {
    let key = std::env::var(mcp_env_var(role)).ok().filter(|k| !k.trim().is_empty());
    let url = bridge_url(origin);
    // 키가 다른 주소로 새지 않게 리디렉션은 따라가지 않는다
    let agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout_connect(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .user_agent(concat!("ieum-connect/", env!("CARGO_PKG_VERSION"), " mcp-stdio"))
        .build();
    if key.is_none() {
        eprintln!(
            "ieum-connect mcp-stdio: {} 없음 · 이 중계는 ieum-connect가 {} 역할을 실행할 때만 씁니다",
            mcp_env_var(role),
            role.as_str()
        );
    }
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    let mut session: Option<String> = None;
    for line in stdin.lock().lines() {
        let line = line.map_err(|e| e.to_string())?;
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let id = serde_json::from_str::<Value>(line)
            .ok()
            .and_then(|v| v.get("id").cloned())
            .filter(|v| !v.is_null());
        let replies: Vec<String> = match &key {
            None => id.iter().map(|i| error_reply(i, &format!("{} 없음 · ieum-connect 실행에서만 동작", mcp_env_var(role)))).collect(),
            Some(k) => {
                let mut req = gate::pass(agent.post(&url), origin)
                    .set("Content-Type", "application/json")
                    .set("Accept", "application/json, text/event-stream")
                    .set("Authorization", &format!("Bearer {k}"));
                if let Some(s) = &session {
                    req = req.set("Mcp-Session-Id", s);
                }
                match req.send_string(line) {
                    Ok(r) | Err(ureq::Error::Status(_, r)) if gate::blocked(origin, &r) => {
                        eprintln!("ieum-connect mcp-stdio: {}", gate::BLOCKED_MSG);
                        id.iter().map(|i| error_reply(i, gate::BLOCKED_MSG)).collect()
                    }
                    Ok(r) => {
                        if let Some(s) = r.header("Mcp-Session-Id") {
                            session = Some(s.to_string());
                        }
                        let ct = r.content_type().to_string();
                        let mut body = String::new();
                        let _ = r.into_reader().take(16 << 20).read_to_string(&mut body);
                        messages_from_body(&ct, &body)
                    }
                    Err(ureq::Error::Status(code, r)) => {
                        let body = r.into_string().unwrap_or_default();
                        let why = http_reason(code, &body);
                        eprintln!("ieum-connect mcp-stdio: {why}");
                        id.iter().map(|i| error_reply(i, &why)).collect()
                    }
                    Err(e) => {
                        let why = format!("이음 서버에 연결하지 못함 · {e}");
                        eprintln!("ieum-connect mcp-stdio: {why}");
                        id.iter().map(|i| error_reply(i, &why)).collect()
                    }
                }
            }
        };
        for r in replies {
            writeln!(out, "{r}").map_err(|e| e.to_string())?;
        }
        out.flush().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn json_and_sse_bodies() {
        assert_eq!(messages_from_body("application/json", "{\"jsonrpc\":\"2.0\",\n \"id\":1,\"result\":{}}"), vec!["{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}"]);
        assert!(messages_from_body("application/json", "").is_empty(), "202 · 빈 본문은 출력 없음");
        let sse = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{}}\n\ndata: {\"jsonrpc\":\"2.0\",\"method\":\"x\"}\n\n";
        assert_eq!(messages_from_body("text/event-stream", sse).len(), 2);
        assert!(messages_from_body("text/html", "<html>").is_empty(), "JSON이 아니면 버림");
    }

    #[test]
    fn errors_keep_request_id() {
        let r: Value = serde_json::from_str(&error_reply(&json!(7), "거부")).unwrap();
        assert_eq!(r["id"], 7);
        assert_eq!(r["error"]["message"], "거부");
        assert!(http_reason(401, "{\"error\":\"인증된 MCP 연결이 필요합니다.\"}").contains("HTTP 401 · 인증된"));
    }
}
