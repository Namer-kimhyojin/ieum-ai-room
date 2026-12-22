//! 트레이 표시 내용(아이콘 색·툴팁·상태 글)과 아이콘 그림. 플랫폼과 무관한 순수 함수라 시험 가능하다.

use crate::config::{Config, Role};
use crate::state::State;

/// 아이콘 상태
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Look {
    /// 정상 대기 (초록)
    Ok,
    /// 작업 처리 중 (파랑)
    Busy,
    /// 오류·중지 (빨강)
    Error,
    /// 일시 중지 (회색)
    Paused,
}

impl Look {
    pub const ALL: [Look; 4] = [Look::Ok, Look::Busy, Look::Error, Look::Paused];

    /// (R, G, B)
    pub fn color(self) -> (u8, u8, u8) {
        match self {
            Look::Ok => (0x1f, 0x9d, 0x6b),
            Look::Busy => (0x25, 0x63, 0xeb),
            Look::Error => (0xdc, 0x26, 0x26),
            Look::Paused => (0x80, 0x80, 0x80),
        }
    }

    pub fn index(self) -> usize {
        match self {
            Look::Ok => 0,
            Look::Busy => 1,
            Look::Error => 2,
            Look::Paused => 3,
        }
    }
}

/// 트레이가 보는 실행 상태
#[derive(Debug, Clone, Default)]
pub struct Snapshot {
    pub paused: bool,
    /// 시작 실패 등 트레이 수준 오류
    pub error: Option<String>,
    /// 실행 중인 역할 (작업자 스레드)
    pub roles: Vec<Role>,
    /// 에이전트 실행 중인 역할
    pub busy: Vec<Role>,
    pub state: State,
    /// 협업실에 올라온 새 PC 도구 버전 (있을 때만)
    pub update: Option<String>,
}

/// "2026-12-18 02:25:01 KST" → "02:25"
pub fn hhmm(t: &str) -> Option<String> {
    let time = t.split_whitespace().nth(1)?;
    let mut it = time.split(':');
    let (h, m) = (it.next()?, it.next()?);
    (h.len() == 2 && m.len() == 2).then(|| format!("{h}:{m}"))
}

/// 가장 최근 조회 시각 (HH:MM)
pub fn latest_poll(snap: &Snapshot) -> Option<String> {
    snap.roles
        .iter()
        .filter_map(|r| snap.state.roles.get(r.as_str()))
        .filter_map(|s| s.last_poll_at.clone())
        .max()
        .and_then(|t| hhmm(&t))
}

/// 중지된 역할과 이유
pub fn stopped_roles(snap: &Snapshot) -> Vec<(Role, String)> {
    snap.roles
        .iter()
        .filter_map(|r| {
            snap.state
                .roles
                .get(r.as_str())
                .and_then(|s| s.stopped.clone())
                .map(|why| (*r, why))
        })
        .collect()
}

/// 아이콘 상태와 툴팁 (툴팁은 127자 이내)
pub fn look_and_tip(snap: &Snapshot) -> (Look, String) {
    let remote_all = snap.state.remote_paused.iter().any(|r| r == "*");
    let (look, tip) = if snap.paused {
        (Look::Paused, "이음 연결 · 일시 중지됨".to_string())
    } else if let Some(e) = &snap.error {
        (Look::Error, format!("이음 연결 · 오류: {e}"))
    } else if remote_all {
        (Look::Paused, "이음 연결 · 협업실에서 일시 중지됨".to_string())
    } else if let Some((r, why)) = stopped_roles(snap).into_iter().next() {
        (Look::Error, format!("이음 연결 · 오류: {}({r}) {why}", r.label()))
    } else if !snap.busy.is_empty() {
        let names: Vec<String> = snap.busy.iter().map(|r| r.label().to_string()).collect();
        (Look::Busy, format!("이음 연결 · 작업 처리 중 ({})", names.join(", ")))
    } else if snap.roles.is_empty() && snap.state.notice.is_none() {
        (Look::Paused, "이음 연결 · 연결한 비서 없음".to_string())
    } else if let Some(n) = snap.state.notice_line() {
        (Look::Ok, format!("이음 연결 · {n}"))
    } else {
        let last = latest_poll(snap).map(|t| format!(" · 최근 확인 {t}")).unwrap_or_default();
        let paused = snap
            .roles
            .iter()
            .filter(|r| snap.state.remote_paused.iter().any(|p| p == r.as_str()))
            .count();
        let paused = if paused > 0 { format!(" · 일시 중지 {paused}개") } else { String::new() };
        (Look::Ok, format!("이음 연결 · {}개 역할{paused}{last}", snap.roles.len()))
    };
    (look, truncate(&tip, 127))
}

fn truncate(s: &str, max_utf16: usize) -> String {
    let mut out = String::new();
    let mut n = 0;
    for c in s.chars() {
        let w = c.len_utf16();
        if n + w > max_utf16 - 1 {
            out.push('…');
            return out;
        }
        n += w;
        out.push(c);
    }
    out
}

/// "상태 보기" 글
pub fn status_text(snap: &Snapshot, cfg: Option<&Config>, config_path: &str, log_path: &str) -> String {
    let mut s = format!("이음 PC 연결 도구 v{}\n", env!("CARGO_PKG_VERSION"));
    if let Some(c) = cfg {
        s.push_str(&format!("서버: {}\n", c.origin));
    }
    let (_, tip) = look_and_tip(snap);
    s.push_str(&format!("상태: {}\n", tip.trim_start_matches("이음 연결 · ")));
    if let Some(n) = snap.state.notice_line() {
        s.push_str(&format!("알림: {n}\n"));
    }
    let roles: Vec<Role> = match cfg {
        Some(c) => c.enabled_roles(),
        None => snap.roles.clone(),
    };
    for r in roles {
        let program = cfg
            .and_then(|c| c.roles.get(&r))
            .and_then(|rc| rc.command.first().cloned())
            .unwrap_or_default();
        s.push_str(&format!("\n[{} {r}] {program}", r.label()));
        if snap.busy.contains(&r) {
            s.push_str(" · 작업 처리 중");
        }
        if snap.state.remote_paused.iter().any(|p| p == "*" || p == r.as_str()) {
            s.push_str(" · 협업실에서 일시 중지 (메뉴 '다시 시작'으로 풀기)");
        }
        s.push('\n');
        if let Some(st) = snap.state.roles.get(r.as_str()) {
            if let Some(t) = &st.last_poll_at {
                s.push_str(&format!(
                    "  최근 확인 {} · {}\n",
                    hhmm(t).unwrap_or_else(|| t.clone()),
                    st.last_poll_result.as_deref().unwrap_or("-")
                ));
            }
            if let Some(t) = &st.last_run_at {
                s.push_str(&format!(
                    "  최근 실행 {} · {} · {}\n",
                    hhmm(t).unwrap_or_else(|| t.clone()),
                    st.last_run_target.as_deref().unwrap_or("-"),
                    st.last_run_result.as_deref().unwrap_or("-")
                ));
            }
            if let Some(why) = &st.stopped {
                s.push_str(&format!("  중지됨: {why}\n"));
            } else if let Some(e) = &st.last_error {
                s.push_str(&format!("  최근 오류: {e}\n"));
            }
        } else {
            s.push_str("  아직 확인 기록 없음\n");
        }
    }
    s.push_str(&format!("\n설정: {config_path}\n로그: {log_path}"));
    s
}

/// 창·작업 표시줄 아이콘 색 (협업실과 같은 이음 보라색)
pub const BRAND: (u8, u8, u8) = (0x4a, 0x49, 0xc9);

/// 상태 색 원 안에 흰 고리 두 개(이음)를 그린 정사각 BGRA 이미지 (위→아래 행 순서)
pub fn render_bgra(size: u32, look: Look) -> Vec<u8> {
    render_bgra_rgb(size, look.color())
}

/// 정한 색 원 안에 흰 고리 두 개(이음)를 그린 정사각 BGRA 이미지
pub fn render_bgra_rgb(size: u32, (r, g, b): (u8, u8, u8)) -> Vec<u8> {
    let s = size as f32;
    let ss = 4; // 한 픽셀당 4x4 표본 (가장자리 부드럽게)
    let mut out = vec![0u8; (size * size * 4) as usize];
    let disc_r = s * 0.48;
    let ring_r = s * 0.19;
    let ring_w = (s * 0.08).max(1.6);
    let cy = s / 2.0;
    let c1 = s * 0.385;
    let c2 = s * 0.615;
    for y in 0..size {
        for x in 0..size {
            let (mut cover_disc, mut cover_ring) = (0u32, 0u32);
            for sy in 0..ss {
                for sx in 0..ss {
                    let px = x as f32 + (sx as f32 + 0.5) / ss as f32;
                    let py = y as f32 + (sy as f32 + 0.5) / ss as f32;
                    let d = ((px - s / 2.0).powi(2) + (py - cy).powi(2)).sqrt();
                    if d <= disc_r {
                        cover_disc += 1;
                        let d1 = ((px - c1).powi(2) + (py - cy).powi(2)).sqrt();
                        let d2 = ((px - c2).powi(2) + (py - cy).powi(2)).sqrt();
                        if (d1 - ring_r).abs() <= ring_w / 2.0 || (d2 - ring_r).abs() <= ring_w / 2.0 {
                            cover_ring += 1;
                        }
                    }
                }
            }
            let n = (ss * ss) as f32;
            let a = cover_disc as f32 / n;
            let w = if cover_disc > 0 { cover_ring as f32 / cover_disc as f32 } else { 0.0 };
            let mix = |c: u8| (c as f32 * (1.0 - w) + 255.0 * w).round() as u8;
            let i = ((y * size + x) * 4) as usize;
            // 미리 곱한 알파가 아닌 일반 BGRA
            out[i] = mix(b);
            out[i + 1] = mix(g);
            out[i + 2] = mix(r);
            out[i + 3] = (a * 255.0).round() as u8;
        }
    }
    out
}

/// CreateIconFromResourceEx용 아이콘 자료 (BITMAPINFOHEADER + 32비트 색 + AND 마스크)
pub fn icon_resource(size: u32, look: Look) -> Vec<u8> {
    icon_resource_rgb(size, look.color())
}

/// 정한 색으로 만든 아이콘 자료 (창·작업 표시줄)
pub fn icon_resource_rgb(size: u32, rgb: (u8, u8, u8)) -> Vec<u8> {
    let bgra = render_bgra_rgb(size, rgb);
    let mask_row = size.div_ceil(32) * 4;
    let mut v = Vec::with_capacity(40 + bgra.len() + (mask_row * size) as usize);
    let push32 = |v: &mut Vec<u8>, x: u32| v.extend_from_slice(&x.to_le_bytes());
    push32(&mut v, 40); // biSize
    push32(&mut v, size); // biWidth
    push32(&mut v, size * 2); // biHeight (색 + 마스크)
    v.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
    v.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
    for _ in 0..6 {
        push32(&mut v, 0); // biCompression..biClrImportant
    }
    // 색 자료는 아래 행부터
    for y in (0..size).rev() {
        let start = (y * size * 4) as usize;
        v.extend_from_slice(&bgra[start..start + (size * 4) as usize]);
    }
    v.extend(std::iter::repeat_n(0u8, (mask_row * size) as usize));
    v
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::state::RoleState;

    fn snap() -> Snapshot {
        let mut st = State::default();
        st.roles.insert(
            "dots".into(),
            RoleState {
                last_poll_at: Some("2026-12-18 02:25:01 KST".into()),
                ..Default::default()
            },
        );
        st.roles.insert(
            "duet".into(),
            RoleState {
                last_poll_at: Some("2026-12-18 01:10:00 KST".into()),
                ..Default::default()
            },
        );
        Snapshot {
            roles: vec![Role::Dots, Role::Duet, Role::Muse],
            state: st,
            ..Default::default()
        }
    }

    #[test]
    fn brand_icon_uses_app_color() {
        let bgra = render_bgra_rgb(32, BRAND);
        // 가운데 맨 위 가장자리 안쪽은 이음 보라색 원, 모서리는 투명
        let at = |x: u32, y: u32| &bgra[((y * 32 + x) * 4) as usize..((y * 32 + x) * 4 + 4) as usize];
        assert_eq!(at(16, 3), &[BRAND.2, BRAND.1, BRAND.0, 255]);
        assert_eq!(at(0, 0)[3], 0);
        assert_eq!(icon_resource_rgb(32, BRAND).len(), 40 + 32 * 32 * 4 + 4 * 32);
    }

    #[test]
    fn tooltip_states() {
        let s = snap();
        assert_eq!(look_and_tip(&s), (Look::Ok, "이음 연결 · 3개 역할 · 최근 확인 02:25".to_string()));
        let mut b = s.clone();
        b.busy = vec![Role::Dots];
        assert_eq!(look_and_tip(&b), (Look::Busy, "이음 연결 · 작업 처리 중 (닷츠)".to_string()));
        let mut e = s.clone();
        e.state.roles.get_mut("duet").unwrap().stopped = Some("HTTP 401 · 키 확인 필요".into());
        let (look, tip) = look_and_tip(&e);
        assert_eq!(look, Look::Error);
        assert!(tip.contains("듀엣(duet)") && tip.contains("키 확인 필요"), "{tip}");
        let mut p = e.clone();
        p.paused = true;
        assert_eq!(look_and_tip(&p).0, Look::Paused);
        // 협업실 원격 일시 중지·알림
        let mut rp = s.clone();
        rp.state.remote_paused = vec!["*".into()];
        assert_eq!(look_and_tip(&rp), (Look::Paused, "이음 연결 · 협업실에서 일시 중지됨".to_string()));
        rp.state.remote_paused = vec!["dots".into()];
        assert_eq!(look_and_tip(&rp).1, "이음 연결 · 3개 역할 · 일시 중지 1개 · 최근 확인 02:25");
        let mut n = s.clone();
        n.state.notice = Some("협업실에서 연결을 해제했습니다".into());
        n.state.notice_roles = vec!["dots".into()];
        assert_eq!(look_and_tip(&n).1, "이음 연결 · 닷츠 · 협업실에서 연결을 해제했습니다");
        let t = status_text(&n, None, "c", "l");
        assert!(t.contains("알림: 닷츠 · 협업실에서 연결을 해제했습니다"), "{t}");
        let mut long = s.clone();
        long.error = Some("가".repeat(300));
        let (_, tip) = look_and_tip(&long);
        assert!(tip.encode_utf16().count() <= 127, "{}", tip.encode_utf16().count());
        assert!(tip.ends_with('…'));
    }

    #[test]
    fn time_parts() {
        assert_eq!(hhmm("2026-12-18 02:25:01 KST").as_deref(), Some("02:25"));
        assert_eq!(hhmm("bad"), None);
    }

    #[test]
    fn status_text_lists_roles() {
        let t = status_text(&snap(), None, "C:\\c\\config.toml", "C:\\c\\ieum-connect.log");
        assert!(t.contains("[닷츠 dots]"));
        assert!(t.contains("최근 확인 02:25"));
        assert!(t.contains("[뮤즈 muse]") && t.contains("아직 확인 기록 없음"));
        assert!(t.contains("로그: C:\\c\\ieum-connect.log"));
    }

    #[test]
    fn icon_bytes_shape() {
        for size in [16u32, 20, 24, 32] {
            let v = icon_resource(size, Look::Ok);
            let mask = size.div_ceil(32) * 4 * size;
            assert_eq!(v.len() as u32, 40 + size * size * 4 + mask);
            assert_eq!(&v[0..4], &40u32.to_le_bytes());
            assert_eq!(&v[8..12], &(size * 2).to_le_bytes());
        }
        let px = render_bgra(32, Look::Error);
        // 가운데 근처는 불투명, 모서리는 투명
        assert_eq!(px[3], 0, "모서리 투명");
        let c = ((16 * 32 + 16) * 4) as usize;
        assert_eq!(px[c + 3], 255);
        // 상태마다 색이 다름
        assert_ne!(render_bgra(16, Look::Ok), render_bgra(16, Look::Busy));
    }
}
