//! 외부 크레이트 없이 KST(UTC+9) 시각 문자열 만들기.

use std::time::{SystemTime, UNIX_EPOCH};

const KST_OFFSET_SECS: i64 = 9 * 3600;

/// 1970-01-01 기준 일수 → (연, 월, 일)  (Howard Hinnant의 civil_from_days)
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

/// 유닉스 초 → "YYYY-MM-DD HH:MM:SS KST"
pub fn format_kst(unix_secs: i64) -> String {
    let t = unix_secs + KST_OFFSET_SECS;
    let days = t.div_euclid(86_400);
    let sod = t.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02} {:02}:{:02}:{:02} KST",
        sod / 3600,
        (sod % 3600) / 60,
        sod % 60
    )
}

pub fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

pub fn now_kst() -> String {
    format_kst(unix_now())
}

/// 유닉스 초 → "YYYY-MM-DDTHH:MM:SSZ" (UTC, 서버 보고용)
pub fn format_iso_utc(unix_secs: i64) -> String {
    let days = unix_secs.div_euclid(86_400);
    let sod = unix_secs.rem_euclid(86_400);
    let (y, m, d) = civil_from_days(days);
    format!(
        "{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}Z",
        sod / 3600,
        (sod % 3600) / 60,
        sod % 60
    )
}

pub fn now_iso_utc() -> String {
    format_iso_utc(unix_now())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kst_format() {
        assert_eq!(format_kst(0), "1970-01-01 09:00:00 KST");
        // 2024-02-29 15:00:00 UTC = 2024-03-01 00:00:00 KST
        assert_eq!(format_kst(1_709_218_800), "2024-03-01 00:00:00 KST");
        // 2026-12-18 00:00:00 UTC
        assert_eq!(format_kst(1_797_552_000), "2026-12-18 09:00:00 KST");
        assert_eq!(format_iso_utc(1_797_552_000), "2026-12-18T00:00:00Z");
        assert_eq!(format_iso_utc(1_709_218_800), "2024-02-29T15:00:00Z");
    }
}
