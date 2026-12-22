//! 에이전트 실행 실패 해석. 다시 실행해도 소용없는 실패(사용 한도·로그인·지원 종료)와
//! 같은 실패가 이어지는 경우에는 10분마다 다시 실행하지 않고 보류한다.
//! - 사용 한도: 오류에 적힌 시각까지 (모르면 1시간)
//! - 로그인 필요·지원 종료: 6시간 (그 전에 '지금 확인'·설정 변경이면 바로 다시 시도)
//! - 그 밖의 실패: 연속 2회 30분 · 3회 1시간 · 4회부터 3시간

use crate::clis::Cli;
use crate::timefmt::format_kst;

const KST: i64 = 9 * 3600;
const MAX_HOLD: i64 = 7 * 86_400;
const LOGIN_HOLD: u64 = 6 * 3600;

#[derive(Debug, Clone, PartialEq)]
pub enum Blocker {
    /// 사용 한도 (풀리는 시각 유닉스 초, 모르면 None)
    Quota(Option<i64>),
    /// 로그인 필요·키 거부
    Login,
    /// 이 로그인 방식·버전이 더 이상 지원되지 않음
    Unsupported,
}

impl Blocker {
    /// 협업실에 보내는 이유 낱말
    pub fn code(&self) -> &'static str {
        match self {
            Blocker::Quota(_) => "quota",
            Blocker::Login => "login",
            Blocker::Unsupported => "unsupported",
        }
    }
}

/// 실패 출력(오류+표준 출력) → 다시 해도 소용없는 실패인지
pub fn classify(text: &str, now: i64) -> Option<Blocker> {
    let t = text.to_ascii_lowercase();
    let has = |ps: &[&str]| ps.iter().any(|p| t.contains(p));
    if has(&["no longer supported", "please migrate to"]) {
        return Some(Blocker::Unsupported);
    }
    if has(&[
        "usage limit",
        "weekly limit",
        "hit your limit",
        "limit reached",
        "quota exceeded",
        "exceeded your current quota",
        "resource_exhausted",
        "credit balance is too low",
        "out of credits",
    ]) {
        return Some(Blocker::Quota(retry_at(text, now)));
    }
    if has(&[
        "not logged in",
        "not signed in",
        "run `grok login`",
        "please log in",
        "please login",
        "please run /login",
        "run `codex login`",
        "login required",
        "invalid api key",
        "api key not valid",
        "api_key_invalid",
        "must specify the gemini_api_key",
        "oauth token has expired",
        "oauth session expired",
        "failed to authenticate",
        // Antigravity CLI (agy -p): 저장된 로그인 없음 · OS 자격 증명 저장소 잠김
        "authentication required",
        "secret keyring is locked",
    ]) {
        return Some(Blocker::Login);
    }
    None
}

/// 보류 시간(초)과 안내 문구
pub fn hold_plan(b: &Blocker, cli: Option<Cli>, now: i64) -> (u64, String) {
    match b {
        Blocker::Quota(Some(at)) if *at > now => {
            let secs = (*at - now + 60).min(MAX_HOLD) as u64;
            (secs, format!("사용 한도 · {}까지 실행 보류 (조회는 계속)", short_kst(*at)))
        }
        Blocker::Quota(_) => (3600, "사용 한도 · 1시간 뒤 다시 시도 (조회는 계속)".into()),
        Blocker::Login => (LOGIN_HOLD, "CLI 로그인 필요 · '로그인'을 마친 뒤 '지금 확인'".into()),
        Blocker::Unsupported if cli == Some(Cli::Gemini) => (
            LOGIN_HOLD,
            "Gemini CLI의 구글 개인 로그인 지원 종료 · '로그인'에서 무료 API 키를 등록하세요".into(),
        ),
        Blocker::Unsupported => (LOGIN_HOLD, "CLI 로그인 방식 지원 종료 · '로그인'에서 다시 설정한 뒤 '지금 확인'".into()),
    }
}

/// 같은 역할의 연속 실패 n회 → 보류 시간(초). 1회는 보류 없음(기본 10분 창만)
pub fn streak_hold(n: u32) -> Option<(u64, String)> {
    let mins = match n {
        0 | 1 => return None,
        2 => 30,
        3 => 60,
        _ => 180,
    };
    let when = if mins >= 60 { format!("{}시간", mins / 60) } else { format!("{mins}분") };
    Some((mins * 60, format!("연속 실패 {n}회 · {when} 뒤 다시 시도")))
}

/// "12-22 14:29"
fn short_kst(t: i64) -> String {
    let s = format_kst(t);
    format!("{} {}", &s[5..10], &s[11..16])
}

/// 1970-01-01부터 일수 (Howard Hinnant의 days_from_civil)
fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m as i64 + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d as i64 - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// 오류에 적힌 다시 시도 시각
/// - Codex: "try again at Dec 22nd, 2026 2:29 PM" (이 PC 시각 = KST로 봄)
/// - Claude: "…limit reached|1766381340" (유닉스 초) · "resets 3pm" · "resets 2:30pm"
/// - Gemini: "Please retry in 34.5s"
pub fn retry_at(text: &str, now: i64) -> Option<i64> {
    if let Some(i) = text.find("try again at ") {
        if let Some(t) = parse_codex_time(&text[i + 13..]) {
            return Some(t);
        }
    }
    if let Some(i) = text.find("limit reached|") {
        let n: String = text[i + 14..].chars().take_while(|c| c.is_ascii_digit()).collect();
        if let Ok(v) = n.parse::<i64>() {
            return Some(if v > 10_000_000_000 { v / 1000 } else { v });
        }
    }
    let lower = text.to_ascii_lowercase();
    if let Some(i) = lower.find("resets ") {
        if let Some((h, m)) = parse_clock(&lower[i + 7..]) {
            let day = (now + KST).div_euclid(86_400);
            let mut at = day * 86_400 + h * 3600 + m * 60 - KST;
            if at <= now {
                at += 86_400;
            }
            return Some(at);
        }
    }
    if let Some(i) = lower.find("retry in ") {
        let n: String = lower[i + 9..].chars().take_while(|c| c.is_ascii_digit() || *c == '.').collect();
        if let Ok(s) = n.parse::<f64>() {
            return Some(now + s.ceil() as i64);
        }
    }
    None
}

/// "Dec 22nd, 2026 2:29 PM" → 유닉스 초 (KST)
fn parse_codex_time(s: &str) -> Option<i64> {
    const MON: [&str; 12] = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    let mut it = s.split_whitespace();
    let mon = it.next()?.to_ascii_lowercase();
    let m = MON.iter().position(|p| mon.starts_with(p))? as u32 + 1;
    let d: u32 = it.next()?.trim_end_matches(',').trim_end_matches(|c: char| c.is_ascii_alphabetic()).parse().ok()?;
    let y: i64 = it.next()?.trim_end_matches(',').parse().ok()?;
    let rest: String = it.take(2).collect::<Vec<_>>().join("").to_ascii_lowercase();
    let (h, mi) = parse_clock(&rest)?;
    if !(1..=31).contains(&d) {
        return None;
    }
    Some(days_from_civil(y, m, d) * 86_400 + h * 3600 + mi * 60 - KST)
}

/// "2:29pm" · "3pm" · "14:05" → (시, 분)
fn parse_clock(s: &str) -> Option<(i64, i64)> {
    let s: String = s.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == ':' || *c == ' ').collect();
    let s = s.trim().replace(' ', "");
    let pm = s.contains("pm");
    let am = s.contains("am");
    let num: String = s.chars().take_while(|c| c.is_ascii_digit() || *c == ':').collect();
    if num.is_empty() {
        return None;
    }
    let mut parts = num.split(':');
    let mut h: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next().map(|x| x.parse().unwrap_or(0)).unwrap_or(0);
    if !(am || pm) && !num.contains(':') {
        return None;
    }
    if pm && h < 12 {
        h += 12;
    }
    if am && h == 12 {
        h = 0;
    }
    ((0..24).contains(&h) && (0..60).contains(&m)).then_some((h, m))
}

#[cfg(test)]
mod tests {
    use super::*;

    // 2026-12-20 12:00:00 KST
    const NOW: i64 = 1_797_735_600;

    #[test]
    fn now_constant_is_noon_kst() {
        assert_eq!(format_kst(NOW), "2026-12-20 12:00:00 KST");
    }

    #[test]
    fn codex_usage_limit_waits_until_written_time() {
        let e = "ERROR: You’ve hit your usage limit. Visit https://chatgpt.com/settings/usage to purchase more credits or try again at Dec 22nd, 2026 2:29 PM.";
        let b = classify(e, NOW).unwrap();
        let Blocker::Quota(Some(at)) = b else { panic!("{b:?}") };
        assert_eq!(format_kst(at), "2026-12-22 14:29:00 KST");
        let (secs, msg) = hold_plan(&b, Some(Cli::Codex), NOW);
        assert_eq!(secs as i64, at - NOW + 60);
        assert_eq!(msg, "사용 한도 · 12-22 14:29까지 실행 보류 (조회는 계속)");
    }

    #[test]
    fn gemini_personal_login_end_is_unsupported() {
        let e = "An unexpected critical error occurred: This client is no longer supported for Gemini Code Assist for individuals. To continue using Gemini, please migrate to the Antigravity suite";
        let b = classify(e, NOW).unwrap();
        assert_eq!(b, Blocker::Unsupported);
        let (secs, msg) = hold_plan(&b, Some(Cli::Gemini), NOW);
        assert_eq!(secs, 6 * 3600);
        assert!(msg.contains("API 키"), "{msg}");
    }

    #[test]
    fn claude_limits_and_login() {
        let b = classify("Claude AI usage limit reached|1797746400", NOW).unwrap();
        assert_eq!(b, Blocker::Quota(Some(1_797_746_400)));
        let Blocker::Quota(Some(at)) = classify("5-hour limit reached ∙ resets 3pm", NOW).unwrap() else { panic!() };
        assert_eq!(format_kst(at), "2026-12-20 15:00:00 KST");
        let Blocker::Quota(Some(at)) = classify("You've hit your limit · resets 9:30am", NOW).unwrap() else { panic!() };
        assert_eq!(format_kst(at), "2026-12-21 09:30:00 KST", "지난 시각이면 다음 날");
        assert_eq!(classify("Invalid API key · Please run /login", NOW), Some(Blocker::Login));
        assert_eq!(classify("Not logged in", NOW), Some(Blocker::Login));
        assert_eq!(
            classify("Failed to authenticate: OAuth session expired and could not be refreshed", NOW),
            Some(Blocker::Login)
        );
        assert_eq!(classify("Error: authentication required", NOW), Some(Blocker::Login), "agy 로그인 없음");
        assert_eq!(classify("Error: failed to retrieve token: secret keyring is locked", NOW), Some(Blocker::Login));
        assert!(matches!(classify("Gemini Models weekly limit reached", NOW), Some(Blocker::Quota(_))));
    }

    #[test]
    fn gemini_quota_retry_seconds() {
        let b = classify("RESOURCE_EXHAUSTED: Quota exceeded. Please retry in 34.2s.", NOW).unwrap();
        assert_eq!(b, Blocker::Quota(Some(NOW + 35)));
        assert_eq!(hold_plan(&Blocker::Quota(None), None, NOW).0, 3600);
        assert_eq!(hold_plan(&Blocker::Quota(Some(NOW - 5)), None, NOW).0, 3600, "지난 시각이면 1시간");
    }

    #[test]
    fn ordinary_failures_are_not_blockers() {
        assert_eq!(classify("error: MCP tool call failed (HTTP 500)", NOW), None);
        assert_eq!(classify("256-color support not detected", NOW), None);
        assert_eq!(streak_hold(1), None);
        assert_eq!(streak_hold(2).unwrap(), (1800, "연속 실패 2회 · 30분 뒤 다시 시도".into()));
        assert_eq!(streak_hold(3).unwrap().0, 3600);
        assert_eq!(streak_hold(9).unwrap(), (10_800, "연속 실패 9회 · 3시간 뒤 다시 시도".into()));
    }
}
