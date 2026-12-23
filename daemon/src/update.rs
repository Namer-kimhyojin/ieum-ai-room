//! 새 버전 알림과 한 번에 업데이트.
//! - 협업실의 공개 주소 `/connect/version`에서 배포본 버전만 읽는다 (키·로그인 없음)
//! - 업데이트는 협업실의 `/connect.ps1?update=1`이 하는 것과 같다: 내려받기 → SHA-256 검증 → 교체 → 트레이 다시 켜기
//!   (설정과 승인은 그대로 둔다)
//! - ChatGPT Sites 협업실에는 실행 파일이 없으므로 설명서 사이트(GitHub Pages)에서 같은 일을 한다.
//!   이때는 설명서 사이트에 협업실 주소를 보내지 않는다(주소는 이 PC의 명령 안에서만 쓴다)

use std::time::Duration;

/// 이 프로그램 버전 (예: "0.4.0")
pub const CURRENT: &str = env!("CARGO_PKG_VERSION");

/// 확인 간격: 시작 직후 한 번, 그 뒤 6시간마다
pub const CHECK_EVERY_SECS: u64 = 6 * 60 * 60;

/// "0.4.0" → (0,4,0). 앞의 v·뒤의 꼬리(-beta 등)는 무시
pub fn parse(v: &str) -> Option<(u32, u32, u32)> {
    let v = v.trim().trim_start_matches('v');
    let core = v.split(['-', '+', ' ']).next()?;
    let mut it = core.split('.').map(|p| p.parse::<u32>().ok());
    let t = (it.next()??, it.next()??, it.next()??);
    it.next().is_none().then_some(t)
}

/// latest가 current보다 새 버전인가
pub fn newer(latest: &str, current: &str) -> bool {
    matches!((parse(latest), parse(current)), (Some(a), Some(b)) if a > b)
}

/// 협업실 주소 모양 검사 (http(s)://호스트[:포트], 경로·따옴표 없음)
pub fn valid_origin(origin: &str) -> bool {
    let rest = origin.strip_prefix("https://").or_else(|| origin.strip_prefix("http://"));
    let Some(rest) = rest else { return false };
    let (host, port) = rest.split_once(':').unwrap_or((rest, ""));
    !host.is_empty()
        && host.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && port.chars().all(|c| c.is_ascii_digit())
        && port.len() <= 5
}

/// `/connect/version` 응답에서 버전 꺼내기
pub fn version_from_json(body: &str) -> Option<String> {
    let v: serde_json::Value = serde_json::from_str(body).ok()?;
    let s = v.get("version")?.as_str()?;
    parse(s).map(|_| s.to_string())
}

/// 실행 파일이 없는 협업실(ChatGPT Sites)이 쓰는 공개 설명서 사이트
pub const GUIDE: &str = "https://namer-kimhyojin.github.io/ieum-ai-room";

/// 최신 버전을 묻는 주소
pub fn version_url(origin: &str) -> String {
    if crate::gate::sites(origin) {
        format!("{GUIDE}/connect.json")
    } else {
        format!("{origin}/connect/version")
    }
}

/// 배포본 최신 버전 조회 (없거나 실패하면 None). 네트워크를 쓰므로 별도 스레드에서 부른다.
pub fn fetch_latest(origin: &str) -> Result<Option<String>, String> {
    if !valid_origin(origin) {
        return Err("협업실 주소가 올바르지 않습니다".into());
    }
    let agent = ureq::AgentBuilder::new().timeout(Duration::from_secs(15)).user_agent(crate::USER_AGENT).build();
    let resp = agent.get(&version_url(origin)).call().map_err(|e| format!("버전 확인 실패: {e}"))?;
    let body = resp.into_string().map_err(|e| format!("버전 확인 실패: {e}"))?;
    Ok(version_from_json(&body))
}

/// 업데이트 실행 명령 (PowerShell 창에서 진행 상황을 보이고 몇 초 뒤 닫힘)
pub fn update_command(origin: &str) -> Option<(String, Vec<String>)> {
    if !valid_origin(origin) {
        return None;
    }
    let script = if crate::gate::sites(origin) {
        format!("$env:IEUM_ORIGIN='{origin}'; $env:IEUM_UPDATE='1'; irm '{GUIDE}/connect.txt' | iex; Start-Sleep -Seconds 4")
    } else {
        format!("irm '{origin}/connect.ps1?update=1' | iex; Start-Sleep -Seconds 4")
    };
    Some(("powershell.exe".into(), vec!["-NoProfile".into(), "-Command".into(), script]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_versions() {
        assert!(newer("0.4.0", "0.3.0"));
        assert!(newer("1.0.0", "0.9.9"));
        assert!(newer("0.3.10", "0.3.9"));
        assert!(!newer("0.3.0", "0.3.0"));
        assert!(!newer("0.2.9", "0.3.0"));
        assert!(!newer("이상한값", "0.3.0"));
        assert_eq!(parse("v0.4.1-beta"), Some((0, 4, 1)));
        assert_eq!(parse("0.4"), None);
    }

    #[test]
    fn checks_origin_shape() {
        assert!(valid_origin("https://ieum.example.workers.dev"));
        assert!(valid_origin("http://localhost:8787"));
        for bad in ["ftp://x", "https://", "https://a.b/path", "https://a'b", "https://a b", "https://a:99999x"] {
            assert!(!valid_origin(bad), "{bad}");
        }
    }

    #[test]
    fn reads_version_json() {
        assert_eq!(version_from_json(r#"{"version":"0.4.0","files":{}}"#).as_deref(), Some("0.4.0"));
        assert_eq!(version_from_json(r#"{"version":null,"files":null}"#), None);
        assert_eq!(version_from_json("<html>"), None);
    }

    #[test]
    fn update_command_is_fixed_script() {
        let (prog, args) = update_command("https://ieum.example.workers.dev").unwrap();
        assert_eq!(prog, "powershell.exe");
        assert!(args[2].starts_with("irm 'https://ieum.example.workers.dev/connect.ps1?update=1' | iex"));
        assert!(update_command("https://evil.example/x'; calc").is_none());
    }
}
