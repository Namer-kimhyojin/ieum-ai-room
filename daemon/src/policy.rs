//! 실행 정책: 중복 방지 창, 재시도 간격(지수 백오프), 조회 간격 계산.

use crate::config::MIN_INTERVAL_SECS;
use std::collections::HashMap;
use std::time::{Duration, Instant};

pub const DEDUPE_WINDOW: Duration = Duration::from_secs(10 * 60);
pub const BACKOFF_MIN: Duration = Duration::from_secs(60);
pub const BACKOFF_MAX: Duration = Duration::from_secs(30 * 60);
/// 서버 권장값이 없거나 비정상일 때의 기본 조회 간격
pub const DEFAULT_INTERVAL_SECS: u64 = 300;
/// 서버 권장값 상한
pub const MAX_SERVER_INTERVAL_SECS: u64 = 6 * 3600;
/// 에이전트 실행 직후 다음 조회까지 대기
pub const AFTER_RUN_SECS: u64 = MIN_INTERVAL_SECS;

/// 같은 (scope, id, action)을 창 안에서 다시 실행하지 않는다.
/// 창이 지난 뒤에도 서버가 계속 알리면 다시 실행한다(이전 실행이 실패했을 수 있음).
#[derive(Debug)]
pub struct Dedupe {
    window: Duration,
    seen: HashMap<String, Instant>,
}

impl Dedupe {
    pub fn new(window: Duration) -> Self {
        Dedupe {
            window,
            seen: HashMap::new(),
        }
    }

    /// 실행해도 되면 true를 돌려주고 시각을 기록한다.
    pub fn try_claim(&mut self, key: &str, now: Instant) -> bool {
        let window = self.window;
        self.seen
            .retain(|_, at| now.saturating_duration_since(*at) < window);
        if self.seen.contains_key(key) {
            return false;
        }
        self.seen.insert(key.to_string(), now);
        true
    }

    /// 시각을 새로 기록한다(실행 완료 시점으로 창을 다시 시작).
    pub fn mark(&mut self, key: &str, now: Instant) {
        self.seen.insert(key.to_string(), now);
    }

    /// 기록 지우기 (다른 실행 도구가 바로 이어받을 때)
    pub fn forget(&mut self, key: &str) {
        self.seen.remove(key);
    }

    /// 남은 대기 시간 (기록 없으면 None)
    pub fn remaining(&self, key: &str, now: Instant) -> Option<Duration> {
        self.seen.get(key).and_then(|at| {
            let el = now.saturating_duration_since(*at);
            (el < self.window).then(|| self.window - el)
        })
    }
}

impl Default for Dedupe {
    fn default() -> Self {
        Dedupe::new(DEDUPE_WINDOW)
    }
}

/// 연속 실패 시 60초부터 두 배씩, 최대 30분
#[derive(Debug, Default, Clone)]
pub struct Backoff {
    failures: u32,
}

impl Backoff {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn failures(&self) -> u32 {
        self.failures
    }

    /// 실패를 기록하고 다음 대기 시간을 돌려준다.
    pub fn fail(&mut self) -> Duration {
        self.failures = self.failures.saturating_add(1);
        Self::delay_for(self.failures)
    }

    pub fn reset(&mut self) {
        self.failures = 0;
    }

    pub fn delay_for(failures: u32) -> Duration {
        if failures == 0 {
            return Duration::ZERO;
        }
        let shift = (failures - 1).min(16);
        let secs = BACKOFF_MIN.as_secs().saturating_mul(1u64 << shift);
        Duration::from_secs(secs.min(BACKOFF_MAX.as_secs()))
    }
}

/// 조회 간격: 설정값이 있으면 그 값(최소 60초), 없으면 서버 권장값(60초~6시간, 없으면 300초)
pub fn poll_interval(config: Option<u64>, server: Option<u64>) -> Duration {
    let secs = match config {
        Some(c) => c.max(MIN_INTERVAL_SECS),
        None => server
            .unwrap_or(DEFAULT_INTERVAL_SECS)
            .clamp(MIN_INTERVAL_SECS, MAX_SERVER_INTERVAL_SECS),
    };
    Duration::from_secs(secs)
}

/// 잠자는 연결이 붙어 있을 때의 간격: 협업실이 알려 준 값(line)과 원래 간격 중 긴 쪽.
/// 선이 없거나 협업실이 값을 주지 않으면 원래 간격 그대로다. 예) 원래 10분 + 선 30분 → 30분 · 원래 3시간 → 3시간
pub fn line_interval(base: Duration, line: Option<u64>) -> Duration {
    match line {
        Some(l) if l >= MIN_INTERVAL_SECS => base.max(Duration::from_secs(l.min(MAX_SERVER_INTERVAL_SECS))),
        _ => base,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_stretches_short_intervals_only() {
        let m = |s| Duration::from_secs(s);
        assert_eq!(line_interval(m(600), Some(1800)), m(1800));
        assert_eq!(line_interval(m(10800), Some(1800)), m(10800));
        assert_eq!(line_interval(m(600), None), m(600));
        // 협업실이 이상한 값을 줘도 1분~6시간 안에서만 늘린다
        assert_eq!(line_interval(m(600), Some(999_999)), m(MAX_SERVER_INTERVAL_SECS));
        assert_eq!(line_interval(m(600), Some(0)), m(600));
    }

    #[test]
    fn dedupe_window() {
        let mut d = Dedupe::new(Duration::from_secs(600));
        let t0 = Instant::now();
        assert!(d.try_claim("job:1:", t0));
        assert!(!d.try_claim("job:1:", t0 + Duration::from_secs(1)));
        assert!(!d.try_claim("job:1:", t0 + Duration::from_secs(599)));
        // 다른 키는 독립
        assert!(d.try_claim("job:2:", t0 + Duration::from_secs(10)));
        assert!(d.try_claim("job:1:finalize", t0 + Duration::from_secs(10)));
        assert_eq!(
            d.remaining("job:1:", t0 + Duration::from_secs(100)),
            Some(Duration::from_secs(500))
        );
        // 창이 지나면 다시 실행
        assert!(d.try_claim("job:1:", t0 + Duration::from_secs(600)));
        assert!(!d.try_claim("job:1:", t0 + Duration::from_secs(601)));
    }

    #[test]
    fn window_restarts_at_completion() {
        // 실행이 11분 걸린 경우: 시작 시점 기록만으로는 끝나자마자 다시 실행됨
        let mut d = Dedupe::new(Duration::from_secs(600));
        let start = Instant::now();
        assert!(d.try_claim("job:7:", start));
        let finished = start + Duration::from_secs(660);
        d.mark("job:7:", finished);
        let next_poll = finished + Duration::from_secs(60);
        assert!(d.remaining("job:7:", next_poll).is_some());
        assert!(!d.try_claim("job:7:", next_poll));
        assert!(d.try_claim("job:7:", finished + Duration::from_secs(600)));
    }

    #[test]
    fn backoff_sequence() {
        let mut b = Backoff::new();
        let got: Vec<u64> = (0..8).map(|_| b.fail().as_secs()).collect();
        assert_eq!(got, vec![60, 120, 240, 480, 960, 1800, 1800, 1800]);
        b.reset();
        assert_eq!(b.fail().as_secs(), 60);
        assert_eq!(Backoff::delay_for(u32::MAX).as_secs(), 1800);
        assert_eq!(Backoff::delay_for(0), Duration::ZERO);
    }

    #[test]
    fn interval_rules() {
        assert_eq!(poll_interval(None, Some(3600)).as_secs(), 3600);
        assert_eq!(poll_interval(None, Some(5)).as_secs(), 60);
        assert_eq!(poll_interval(None, None).as_secs(), 300);
        assert_eq!(poll_interval(None, Some(999_999)).as_secs(), 6 * 3600);
        assert_eq!(poll_interval(Some(120), Some(3600)).as_secs(), 120);
        assert_eq!(poll_interval(Some(10), Some(3600)).as_secs(), 60);
    }
}
