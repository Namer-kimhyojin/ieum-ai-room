//! 비서가 만든 그림을 이음의 그림 칸까지 나른다 (콘텐츠의 ‘글과 그림’ 단계).
//!
//! 비서는 그림을 만들 수 있어도 파일을 이음에 올릴 길이 없었다(셸·파일 권한을 주지 않으므로).
//! 이 도구가 실행이 끝난 뒤 방금 만든 그림만 찾아 세로 4:5 JPG로 맞추고, 그 비서의 연결 키로 그 비서의 칸에만 올린다.
//! - Codex: 이번 실행 번호(session id)와 이름이 같은 그림 폴더만 본다
//! - Antigravity: 이번 실행에만 쓰는 이름(ieum_<표>_<결과물 번호>)이 붙은 그림만 본다
//! - 그림 기능이 없는 비서: 마지막 답의 html 카드를 Edge로 찍는다. 스크립트·바깥 주소·내 PC 파일은 열지 못하게 막는다
//!
//! 셸·파일 쓰기 권한은 계속 주지 않는다. 못 찾거나 실패해도 비서의 결과에는 영향이 없고, 기록만 남긴다.

use crate::clis::Cli;
use crate::command::{run_capture, ChildOutcome};
use crate::config::Role;
use crate::gate;
use image::{imageops, DynamicImage, GenericImageView, Rgb, RgbImage};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// 이음이 받는 크기 (세로 4:5)
pub const WIDTH: u32 = 1080;
pub const HEIGHT: u32 = 1350;
/// 한 장의 최대 크기 (협업실은 1MB까지 받는다)
pub const MAX_BYTES: usize = 1_000_000;
/// 읽을 그림 파일의 최대 크기와 한 번에 나를 장수
const MAX_SOURCE: u64 = 40 * 1024 * 1024;
const MAX_CARDS: usize = 10;
pub const UPLOAD_PATH: &str = "/api/v1/files/upload";

/// 이 비서가 지금 낼 그림 칸
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
pub struct Cell {
    /// 결과물 번호
    pub id: u64,
    /// 업무 번호
    pub job: u64,
    /// 몇 번 사진인지
    pub cut: u32,
}

/// 찾은 그림 한 장. cell: 비서가 적은 결과물 번호 (안 적었으면 None)
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Found {
    pub cell: Option<u64>,
    pub from: Source,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    File(PathBuf),
    Html(String),
}

/// 이번 실행만의 표 (영문 소문자·숫자)
pub fn tag() -> String {
    // 같은 비서가 여러 명 함께 시작해도 겹치지 않게 순번을 더한다
    static NTH: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let n = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default();
    let nth = NTH.fetch_add(1, std::sync::atomic::Ordering::Relaxed) % 4096;
    format!("{:x}{nth:x}", (n ^ u128::from(std::process::id())) & 0xff_ffff_ffff)
}

/// 실행 지시문에 붙이는 안내. 큰따옴표를 쓰지 않는다.
pub fn note(cli: Option<Cli>, tag: &str) -> String {
    let how = match cli {
        Some(Cli::Codex) => "그림 생성 기능으로 만들기만 하세요. 여러 번 만들었거나 여러 장이면 마지막 답에 장마다 한 줄 ‘그림 | 결과물 번호 | 몇 번째로 만든 것’을 적으세요.".to_string(),
        Some(Cli::Antigravity) => format!("그림 생성 기능으로 만들되 이름을 ieum_{tag}_결과물번호로 하세요(예: ieum_{tag}_41)."),
        _ => format!(
            "그림 생성 기능이 없어도 못 만든다고 내지 말고, 마지막 답에 장마다 html 코드 블록 하나로 완성된 카드를 적으세요. \
title에 결과물 번호만, 크기 {WIDTH}×{HEIGHT}, 스타일과 그림(svg)은 그 안에 모두, 가장 작은 글자 34px. 스크립트와 바깥 주소는 막혀 있습니다."
        ),
    };
    format!("\n그림을 맡았다면(글을 낸 뒤 이어서 맡은 것 포함): {how} 파일은 이 PC의 이음 도구가 대신 올리니 직접 올리지 마세요.")
}

/// Codex 출력에서 이번 실행 번호
pub fn codex_session(stderr: &str) -> Option<String> {
    let id = stderr.lines().find_map(|l| l.trim().strip_prefix("session id:"))?.trim();
    (id.len() == 36 && id.chars().all(|c| c.is_ascii_hexdigit() || c == '-')).then(|| id.to_string())
}

fn is_picture(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| ["png", "jpg", "jpeg"].contains(&e.to_ascii_lowercase().as_str()))
}

/// 폴더 안에서 since 뒤에 생긴 그림을 만든 순서대로. 바로가기(링크)는 따라가지 않는다.
fn made_in(dir: &Path, since: SystemTime) -> Vec<PathBuf> {
    let mut list: Vec<(SystemTime, PathBuf)> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_file()) && is_picture(&e.path()))
        .filter_map(|e| {
            let m = e.metadata().ok()?;
            let at = m.modified().ok()?;
            (m.len() <= MAX_SOURCE && at >= since).then(|| (at, e.path()))
        })
        .collect();
    list.sort();
    list.into_iter().map(|(_, p)| p).collect()
}

/// 답에 적은 ‘그림 | 결과물 번호 | 몇 번째’ 줄 → (결과물 번호, 0부터 센 순서)
pub fn order_lines(text: &str) -> Vec<(u64, usize)> {
    let digits = |s: &str| s.chars().filter(char::is_ascii_digit).collect::<String>().parse::<u64>().ok();
    text.lines()
        .filter_map(|l| {
            let c: Vec<&str> = l.trim().trim_matches(|c: char| "-*• |‘’`".contains(c)).split('|').map(str::trim).collect();
            (c.len() >= 3 && c[0] == "그림").then(|| Some((digits(c[1])?, digits(c[2])?.checked_sub(1)? as usize)))?
        })
        .collect()
}

pub fn from_codex(home: &Path, out: &ChildOutcome, since: SystemTime) -> Vec<Found> {
    let Some(id) = codex_session(&out.stderr) else { return Vec::new() };
    let files = made_in(&home.join("generated_images").join(id), since);
    let named: Vec<Found> = order_lines(&out.stdout)
        .into_iter()
        .filter_map(|(cell, n)| files.get(n).map(|p| Found { cell: Some(cell), from: Source::File(p.clone()) }))
        .collect();
    if !named.is_empty() {
        return named;
    }
    files.into_iter().map(|p| Found { cell: None, from: Source::File(p) }).collect()
}

pub fn from_antigravity(brain: &Path, tag: &str, since: SystemTime) -> Vec<Found> {
    let head = format!("ieum_{tag}_");
    let mut out = Vec::new();
    for dir in std::fs::read_dir(brain).into_iter().flatten().flatten().filter(|e| e.file_type().is_ok_and(|t| t.is_dir())) {
        for p in made_in(&dir.path(), since) {
            let Some(rest) = p.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_prefix(head.as_str())) else { continue };
            let cell = rest.chars().take_while(char::is_ascii_digit).collect::<String>().parse().ok();
            out.push(Found { cell, from: Source::File(p) });
        }
    }
    out
}

/// 답에 적은 html 코드 블록들. 결과물 번호는 title에서 읽는다.
pub fn from_html(text: &str) -> Vec<Found> {
    let mut out = Vec::new();
    let mut rest = text;
    while let Some(at) = rest.find("```html") {
        rest = &rest[at + 7..];
        let Some(end) = rest.find("```") else { break };
        let html = rest[..end].trim();
        rest = &rest[end + 3..];
        if html.is_empty() {
            continue;
        }
        let low = html.to_ascii_lowercase();
        let cell = low.find("<title>").and_then(|a| {
            let t = &html[a + 7..];
            // 그림의 제목(예: 2026 AI 비서)이 아니라 번호만 적은 것만 번호로 읽는다. 예: 결과물 41, 41번
            t[..t.find('<')?].trim().trim_start_matches("결과물").trim().trim_end_matches('번').parse().ok()
        });
        out.push(Found { cell, from: Source::Html(html.to_string()) });
    }
    out
}

/// 어느 그림을 어느 칸에 올릴지. 번호를 적은 것은 그 칸에(같은 칸이면 나중 것), 안 적었으면 이 업무의 칸과 장수가 같을 때 순서대로, 칸이 하나면 마지막 것.
/// 어느 것이 어느 칸인지 알 수 없으면 올리지 않는다.
pub fn assign(found: &[Found], cells: &[Cell], job: u64) -> Vec<(Cell, Source)> {
    let mut out: Vec<(Cell, Source)> = Vec::new();
    for f in found.iter().filter(|f| f.cell.is_some()) {
        if let Some(c) = cells.iter().find(|c| Some(c.id) == f.cell) {
            out.retain(|(x, _)| x.id != c.id);
            out.push((c.clone(), f.from.clone()));
        }
    }
    if out.is_empty() {
        let mut mine: Vec<&Cell> = cells.iter().filter(|c| c.job == job).collect();
        mine.sort_by_key(|c| c.cut);
        let free: Vec<&Found> = found.iter().filter(|f| f.cell.is_none()).collect();
        if let (Some(last), [one]) = (free.last(), mine.as_slice()) {
            out.push(((*one).clone(), last.from.clone()));
        } else if free.len() == mine.len() {
            out.extend(mine.iter().zip(&free).map(|(c, f)| ((*c).clone(), f.from.clone())));
        }
    }
    out.truncate(MAX_CARDS);
    out
}

/// 세로 4:5 JPG로. 비율이 다르면 글자가 잘리지 않게 자르지 않고, 가장자리 색으로 채운다.
pub fn fit(img: &DynamicImage) -> Result<Vec<u8>, String> {
    let (w, h) = img.dimensions();
    if w < 320 || h < 320 {
        return Err(format!("그림이 너무 작음({w}×{h})"));
    }
    // 투명한 곳은 흰색으로
    let mut flat = RgbImage::from_pixel(w, h, Rgb([255, 255, 255]));
    for (x, y, p) in img.to_rgba8().enumerate_pixels() {
        let a = u32::from(p[3]);
        flat.put_pixel(x, y, Rgb([0, 1, 2].map(|i| ((u32::from(p[i]) * a + 255 * (255 - a)) / 255) as u8)));
    }
    let near = (f64::from(w) / f64::from(h) / (f64::from(WIDTH) / f64::from(HEIGHT)) - 1.0).abs() < 0.015;
    let card = if near {
        imageops::resize(&flat, WIDTH, HEIGHT, imageops::FilterType::Lanczos3)
    } else {
        let scale = (f64::from(WIDTH) / f64::from(w)).min(f64::from(HEIGHT) / f64::from(h));
        let (nw, nh) = ((f64::from(w) * scale).round() as u32, (f64::from(h) * scale).round() as u32);
        let small = imageops::resize(&flat, nw.clamp(1, WIDTH), nh.clamp(1, HEIGHT), imageops::FilterType::Lanczos3);
        let mut card = RgbImage::from_pixel(WIDTH, HEIGHT, edge_color(&flat, nw < WIDTH));
        imageops::replace(&mut card, &small, i64::from((WIDTH - small.width()) / 2), i64::from((HEIGHT - small.height()) / 2));
        card
    };
    for quality in [90u8, 82, 74, 64, 52, 40] {
        let mut buf = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut buf, quality)
            .encode_image(&card)
            .map_err(|e| format!("JPG 만들기 실패: {e}"))?;
        if buf.len() <= MAX_BYTES {
            return Ok(buf);
        }
    }
    Err("1MB 아래로 줄이지 못함".into())
}

/// 채울 쪽(양옆 또는 위아래) 가장자리의 평균 색
fn edge_color(img: &RgbImage, sides: bool) -> Rgb<u8> {
    let (w, h) = img.dimensions();
    let mut sum = [0u64; 3];
    let mut n = 0u64;
    let mut add = |x, y| {
        let p = img.get_pixel(x, y);
        (0..3).for_each(|i| sum[i] += u64::from(p[i]));
        n += 1;
    };
    if sides {
        (0..h).for_each(|y| [0, w - 1].into_iter().for_each(|x| add(x, y)));
    } else {
        (0..w).for_each(|x| [0, h - 1].into_iter().for_each(|y| add(x, y)));
    }
    Rgb(sum.map(|s| (s / n.max(1)) as u8))
}

/// 비서가 쓴 html을 안전하게 감싼다. 바깥 주소·내 PC 파일·스크립트는 내용보다 먼저 적은 규칙(CSP)으로 막고(스크립트를 끄는 Edge 설정은 화면 찍기까지 막아 쓰지 않는다), 그런 태그도 빼 둔다.
pub fn safe_html(html: &str) -> String {
    let mut body = String::with_capacity(html.len());
    let mut rest = html;
    while let Some(at) = rest.find('<') {
        body.push_str(&rest[..at]);
        rest = &rest[at..];
        let name: String = rest[1..].trim_start_matches('/').chars().take_while(|c| c.is_ascii_alphanumeric()).collect::<String>().to_ascii_lowercase();
        let bad = ["script", "iframe", "frame", "frameset", "object", "embed", "applet", "base", "link", "meta", "form", "portal", "fencedframe", "video", "audio"].contains(&name.as_str());
        if !bad {
            body.push('<');
            rest = &rest[1..];
            continue;
        }
        // 태그를 뺀 자리에는 빈칸을 넣는다. 앞뒤 글자가 붙어 새 태그가 되지 않게
        body.push(' ');
        rest = rest.find('>').map_or("", |e| &rest[e + 1..]);
        if ["script", "iframe", "object"].contains(&name.as_str()) {
            if let Some(e) = rest.to_ascii_lowercase().find(&format!("</{name}")) {
                rest = &rest[e..];
            }
        }
    }
    body.push_str(rest);
    format!(
        "<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\"><meta http-equiv=\"Content-Security-Policy\" content=\"default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:\">\
<style>html,body{{margin:0;width:{WIDTH}px;min-height:{HEIGHT}px;overflow:hidden}}</style></head>{body}"
    )
}

/// 이 PC의 Microsoft Edge
pub fn edge() -> Option<PathBuf> {
    ["ProgramFiles(x86)", "ProgramFiles"]
        .iter()
        .filter_map(std::env::var_os)
        .map(|d| PathBuf::from(d).join("Microsoft").join("Edge").join("Application").join("msedge.exe"))
        .find(|p| p.is_file())
}

/// html 카드를 그림으로. 내 Edge 설정과 섞이지 않게 임시 폴더를 쓰고, 끝나면 그 폴더만 지운다.
fn shoot(html: &str) -> Result<DynamicImage, String> {
    let edge = edge().ok_or("이 PC에 Microsoft Edge가 없음")?;
    let dir = std::env::temp_dir().join(format!("ieum-picture-{}", tag()));
    std::fs::create_dir(&dir).map_err(|e| format!("임시 폴더: {e}"))?;
    let done = (|| {
        let (page, png) = (dir.join("card.html"), dir.join("card.png"));
        std::fs::write(&page, safe_html(html)).map_err(|e| format!("카드 저장: {e}"))?;
        let args: Vec<String> = vec![
            "--headless=new".into(),
            "--disable-gpu".into(),
            "--hide-scrollbars".into(),
            "--no-first-run".into(),
            "--disable-extensions".into(),
            "--disable-sync".into(),
            "--force-device-scale-factor=1".into(),
            "--host-resolver-rules=MAP * ~NOTFOUND".into(),
            format!("--user-data-dir={}", dir.join("edge").display()),
            format!("--window-size={WIDTH},{HEIGHT}"),
            format!("--screenshot={}", png.display()),
            format!("file:///{}", page.display().to_string().replace('\\', "/").replace(' ', "%20")),
        ];
        run_capture(&edge, &args, Duration::from_secs(60))?;
        image::open(&png).map_err(|e| format!("카드를 그림으로 바꾸지 못함: {e}"))
    })();
    let _ = std::fs::remove_dir_all(&dir);
    done
}

fn read(from: &Source) -> Result<Vec<u8>, String> {
    let img = match from {
        // 확장자와 내용이 다를 수 있어 내용으로 읽는다
        Source::File(p) => image::ImageReader::open(p)
            .and_then(|r| r.with_guessed_format())
            .map_err(|e| e.to_string())?
            .decode()
            .map_err(|e| format!("그림을 읽지 못함: {e}"))?,
        Source::Html(h) => shoot(h)?,
    };
    fit(&img)
}

fn home(sub: &str) -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(|h| PathBuf::from(h).join(sub))
}

/// 이번 실행이 만든 그림 찾기
fn find(cli: Option<Cli>, out: &ChildOutcome, tag: &str, since: SystemTime) -> Vec<Found> {
    let made = match cli {
        Some(Cli::Codex) => std::env::var_os("CODEX_HOME").map(PathBuf::from).or_else(|| home(".codex")).map(|h| from_codex(&h, out, since)),
        Some(Cli::Antigravity) => home(".gemini").map(|h| from_antigravity(&h.join("antigravity-cli").join("brain"), tag, since)),
        _ => None,
    }
    .unwrap_or_default();
    if made.is_empty() { from_html(&out.stdout) } else { made }
}

/// 이 비서가 지금 낼 그림 칸 (없거나 옛 협업실이면 빈 목록)
pub fn cells(agent: &ureq::Agent, origin: &str, key: &str) -> Result<Vec<Cell>, String> {
    #[derive(serde::Deserialize)]
    struct Body {
        pictures: Vec<Cell>,
    }
    match gate::pass(agent.get(&format!("{origin}{UPLOAD_PATH}")), origin).set("Authorization", &format!("Bearer {key}")).call() {
        Ok(r) if r.status() == 200 => r.into_string().ok().and_then(|t| serde_json::from_str::<Body>(&t).ok()).map(|b| b.pictures).ok_or_else(|| "그림 칸 답을 읽지 못함".into()),
        Ok(r) => Err(format!("그림 칸 확인 실패(HTTP {})", r.status())),
        Err(ureq::Error::Status(405, _)) => Ok(Vec::new()), // 1.57.0까지의 협업실
        Err(ureq::Error::Status(c, _)) => Err(format!("그림 칸 확인 실패(HTTP {c})")),
        Err(ureq::Error::Transport(t)) => Err(format!("그림 칸 확인 실패({})", t.kind())),
    }
}

fn upload(agent: &ureq::Agent, origin: &str, key: &str, cell: &Cell, jpg: &[u8]) -> Result<(), String> {
    let url = format!("{origin}{UPLOAD_PATH}?deliverable={}&name=card-{}.jpg", cell.id, cell.cut);
    match gate::pass(agent.post(&url), origin).set("Authorization", &format!("Bearer {key}")).set("Content-Type", "image/jpeg").send_bytes(jpg) {
        Ok(r) if r.status() == 200 => Ok(()),
        Ok(r) => Err(format!("HTTP {}", r.status())),
        Err(ureq::Error::Status(c, r)) => {
            let why = r.into_string().ok().and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok()).and_then(|v| v["error"].as_str().map(String::from)).unwrap_or_default();
            Err(format!("HTTP {c} {why}").trim().to_string())
        }
        Err(ureq::Error::Transport(t)) => Err(t.kind().to_string()),
    }
}

/// 실행 하나가 만든 그림을 나른다. 돌려주는 글은 기록에 남길 줄들 (할 일이 없었으면 빈 목록)
pub fn carry(origin: &str, role: Role, job: u64, key: &str, cli: Option<Cli>, out: &ChildOutcome, tag: &str, since: SystemTime) -> Vec<String> {
    if role == Role::Pickle || out.interrupted {
        return Vec::new();
    }
    let found = find(cli, out, tag, since);
    if found.is_empty() {
        return Vec::new();
    }
    // 키가 다른 주소로 새지 않게 리디렉션은 따라가지 않는다
    let agent = crate::agent(90).redirects(0).build();
    let origin = origin.trim_end_matches('/');
    let open = match cells(&agent, origin, key) {
        Ok(c) if c.is_empty() => return Vec::new(),
        Ok(c) => c,
        Err(e) => return vec![format!("그림 {}장을 나르지 못함 · {e}", found.len())],
    };
    // 시간이 다 돼 멈춘 실행의 그림은 덜 그린 것일 수 있다. 칸이 여럿인데 번호가 없으면 올리지 않는다
    let found: Vec<Found> = found.into_iter().filter(|f| f.cell.is_some() || !out.timed_out || open.len() == 1).collect();
    let list = assign(&found, &open, job);
    if list.is_empty() {
        return vec![format!("그림 {}장을 찾았지만 어느 칸인지 알 수 없어 올리지 않음", found.len())];
    }
    list.iter()
        .map(|(cell, from)| match read(from).and_then(|jpg| upload(&agent, origin, key, cell, &jpg).map(|()| jpg.len())) {
            Ok(n) => format!("그림 올림 · 업무 #{} {}번 사진 · {}KB", cell.job, cell.cut, n / 1024),
            Err(e) => format!("그림 올리기 실패 · 업무 #{} {}번 사진 · {e}", cell.job, cell.cut),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SID: &str = "01a2d4ad-12d5-7f92-acae-b57508d2f757";

    fn out(stdout: &str, stderr: &str) -> ChildOutcome {
        ChildOutcome { exit_code: Some(0), success: true, timed_out: false, interrupted: false, elapsed: Duration::ZERO, stdout: stdout.into(), stderr: stderr.into() }
    }
    fn cell(id: u64, job: u64, cut: u32) -> Cell {
        Cell { id, job, cut }
    }
    fn html(cell: Option<u64>, body: &str) -> Found {
        Found { cell, from: Source::Html(body.into()) }
    }
    fn folder(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ieum-pictures-test-{name}-{}", tag()));
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn codex_looks_only_at_this_run() {
        let home = folder("codex");
        let (mine, other) = (home.join("generated_images").join(SID), home.join("generated_images").join("01a2ca54-ef88-7643-bf19-745fa8dd69b7"));
        for d in [&mine, &other] {
            std::fs::create_dir_all(d).unwrap();
            std::fs::write(d.join("exec-1.png"), b"x").unwrap();
        }
        std::fs::write(mine.join("memo.txt"), b"x").unwrap();
        let since = SystemTime::now() - Duration::from_secs(60);
        let found = from_codex(&home, &out("끝", &format!("OpenAI Codex\nsession id: {SID}\n")), since);
        assert_eq!(found, vec![Found { cell: None, from: Source::File(mine.join("exec-1.png")) }]);
        assert!(from_codex(&home, &out("끝", "session id: ../other\n"), since).is_empty());
        assert!(from_codex(&home, &out("끝", &format!("session id: {SID}")), SystemTime::now() + Duration::from_secs(60)).is_empty(), "앞서 만든 그림은 보지 않는다");
        let named = from_codex(&home, &out("그림 | 41 | 1번째", &format!("session id: {SID}")), since);
        assert_eq!(named[0].cell, Some(41));
        std::fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn antigravity_reads_the_number_in_the_name() {
        let brain = folder("agy");
        let d = brain.join("cc26e80e");
        std::fs::create_dir_all(&d).unwrap();
        for n in ["ieum_ab12_41_1798864495896.jpg", "ieum_zz99_41_1.jpg", "private.jpg"] {
            std::fs::write(d.join(n), b"x").unwrap();
        }
        let found = from_antigravity(&brain, "ab12", SystemTime::now() - Duration::from_secs(60));
        assert_eq!(found, vec![Found { cell: Some(41), from: Source::File(d.join("ieum_ab12_41_1798864495896.jpg")) }]);
        std::fs::remove_dir_all(&brain).unwrap();
    }

    #[test]
    fn html_blocks_and_order_lines() {
        assert_eq!(from_html("```html\n<title>2026 AI 비서</title>\n```")[0].cell, None);
        let f = from_html("제출했습니다.\n```html\n<title>결과물 41</title><b>가</b>\n```\n둘째\n```html\n<b>나</b>\n```\n```html\n");
        assert_eq!(f.iter().map(|x| x.cell).collect::<Vec<_>>(), vec![Some(41), None]);
        assert_eq!(order_lines("- 그림 | 41 | 2번째\n그림 | 결과물 번호 | 몇 번째\n그림 | 42 | 0"), vec![(41, 1)]);
    }

    #[test]
    fn assigns_only_when_it_is_sure() {
        let cells = [cell(42, 30, 2), cell(41, 30, 1), cell(50, 9, 1)];
        let ids = |v: Vec<(Cell, Source)>| v.into_iter().map(|(c, s)| (c.id, matches!(s, Source::Html(h) if h == "나"))).collect::<Vec<_>>();
        assert_eq!(ids(assign(&[html(None, "가"), html(None, "나")], &cells, 30)), vec![(41, false), (42, true)], "장수가 같으면 번호 순서대로");
        assert!(assign(&[html(None, "가"), html(None, "나"), html(None, "다")], &cells, 30).is_empty(), "어느 칸인지 모르면 올리지 않는다");
        assert_eq!(ids(assign(&[html(None, "가"), html(None, "나")], &cells, 9)), vec![(50, true)], "칸이 하나면 마지막으로 만든 것");
        assert_eq!(ids(assign(&[html(Some(41), "가"), html(Some(41), "나"), html(Some(99), "다")], &cells, 30)), vec![(41, true)], "내 칸이 아닌 번호는 버린다");
    }

    #[test]
    fn fits_four_to_five_without_cutting() {
        // 864×1152에 왼쪽 끝 빨간 줄: 잘리지 않고 남아야 한다
        let mut img = RgbImage::from_pixel(864, 1152, Rgb([20, 60, 200]));
        (0..1152).for_each(|y| (0..40).for_each(|x| img.put_pixel(x, y, Rgb([220, 20, 20]))));
        let jpg = fit(&DynamicImage::ImageRgb8(img)).unwrap();
        assert!(jpg.len() <= MAX_BYTES);
        let back = image::load_from_memory(&jpg).unwrap();
        assert_eq!(back.dimensions(), (WIDTH, HEIGHT));
        assert!(back.get_pixel(40 + 20, 600)[0] > 180, "가장자리 내용이 남는다");
        assert!(fit(&DynamicImage::new_rgb8(100, 100)).is_err());
    }

    #[test]
    fn html_cannot_reach_out() {
        let s = safe_html("<html><head><script>x()</script><META http-equiv=refresh><link rel=x></head><body><p>가</p><IFRAME src=a></iframe>");
        assert!(s.find("Content-Security-Policy").unwrap() < s.find("<p>가").unwrap());
        for bad in ["<script", "<link", "<IFRAME", "</iframe", "<META"] {
            assert!(!s.contains(bad), "{bad}");
        }
        assert!(s.contains("default-src 'none'") && !s.contains("x()"));
        assert!(!safe_html("<scr<script>ipt>a</script>").to_ascii_lowercase().contains("<script"));
    }

    #[test]
    fn notes_have_no_quotes() {
        for cli in [Some(Cli::Codex), Some(Cli::Antigravity), Some(Cli::Claude), None] {
            let n = note(cli, "ab12");
            assert!(!n.contains('"') && n.chars().count() < 420, "{}", n.chars().count());
        }
    }
}
