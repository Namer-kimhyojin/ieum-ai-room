//! 이음 아이콘 그리기. 창·트레이와 build.rs(실행 파일에 넣는 아이콘)가 같은 그림을 쓴다. 다른 모듈에 기대지 않는다.

/// 창·작업 표시줄 아이콘 색 (협업실과 같은 이음 보라색)
pub const BRAND: (u8, u8, u8) = (0x4a, 0x49, 0xc9);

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
