//! Windows 실행 파일에 이음 아이콘과 프로그램 이름을 넣는다(작업 표시줄·탐색기·작업 관리자에 보임).
//! rc.exe 없이 .res 파일을 직접 쓴다. 그림은 창·트레이와 같은 src/iconart.rs.
#[path = "src/iconart.rs"]
#[allow(dead_code)]
mod iconart;

const NAME: &str = "이음 PC 연결 도구";

fn utf16(s: &str) -> Vec<u8> {
    s.encode_utf16().chain([0]).flat_map(u16::to_le_bytes).collect()
}
fn pad(v: &mut Vec<u8>) {
    v.resize(v.len().next_multiple_of(4), 0);
}
/// .res 항목 하나: 머리말(종류·번호) + 자료
fn resource(out: &mut Vec<u8>, kind: u16, id: u16, data: &[u8]) {
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(32u32.to_le_bytes());
    for x in [0xffff, kind, 0xffff, id] {
        out.extend(x.to_le_bytes());
    }
    out.extend(0u32.to_le_bytes()); // DataVersion
    out.extend(0x1030u16.to_le_bytes()); // MemoryFlags
    out.extend(0x0412u16.to_le_bytes()); // 한국어
    out.extend([0; 8]); // Version, Characteristics
    out.extend(data);
    pad(out);
}
/// 버전 정보 묶음: 길이 · 값 길이 · 글자 여부 · 이름 · 값 · 하위 묶음
fn block(key: &str, value: &[u8], text: bool, children: &[Vec<u8>]) -> Vec<u8> {
    let len = if text { value.len() / 2 } else { value.len() };
    let mut v = vec![0, 0];
    v.extend((len as u16).to_le_bytes());
    v.extend((text as u16).to_le_bytes());
    v.extend(utf16(key));
    pad(&mut v);
    v.extend(value);
    for c in children {
        pad(&mut v);
        v.extend(c);
    }
    let n = (v.len() as u16).to_le_bytes();
    v[..2].copy_from_slice(&n);
    v
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=src/iconart.rs");
    let var = |k: &str| std::env::var(k).unwrap_or_default();
    if var("CARGO_CFG_TARGET_ENV") != "msvc" {
        return;
    }
    let mut res = Vec::new();
    resource(&mut res, 0, 0, &[]); // 32비트 .res 표시
    let sizes = [16u32, 20, 24, 32, 40, 48, 64, 128, 256];
    let mut group = Vec::new();
    for x in [0u16, 1, sizes.len() as u16] {
        group.extend(x.to_le_bytes());
    }
    for (i, &s) in sizes.iter().enumerate() {
        let id = i as u16 + 1;
        let bits = iconart::icon_resource_rgb(s, iconart::BRAND);
        group.extend([s as u8, s as u8, 0, 0]); // 256은 0으로 적는다
        group.extend(1u16.to_le_bytes());
        group.extend(32u16.to_le_bytes());
        group.extend((bits.len() as u32).to_le_bytes());
        group.extend(id.to_le_bytes());
        resource(&mut res, 3, id, &bits); // RT_ICON
    }
    resource(&mut res, 14, 1, &group); // RT_GROUP_ICON

    let version = var("CARGO_PKG_VERSION");
    let n: Vec<u32> = version.split('.').map(|p| p.parse().unwrap_or(0)).collect();
    let (hi, lo) = (n[0] << 16 | n[1], n[2] << 16);
    let fixed: Vec<u8> = [0xfeef04bd, 0x10000, hi, lo, hi, lo, 0x3f, 0, 0x40004, 1, 0, 0, 0].into_iter().flat_map(u32::to_le_bytes).collect();
    let strings: Vec<Vec<u8>> = [("FileDescription", NAME), ("ProductName", NAME), ("FileVersion", &version), ("ProductVersion", &version)]
        .map(|(k, v)| block(k, &utf16(v), true, &[]))
        .into();
    let table = block("StringFileInfo", &[], true, &[block("041204b0", &[], true, &strings)]);
    let lang = block("VarFileInfo", &[], true, &[block("Translation", &[0x12, 0x04, 0xb0, 0x04], false, &[])]);
    resource(&mut res, 16, 1, &block("VS_VERSION_INFO", &fixed, false, &[table, lang])); // RT_VERSION

    let path = std::path::Path::new(&var("OUT_DIR")).join("ieum.res");
    std::fs::write(&path, res).unwrap();
    println!("cargo:rustc-link-arg-bins={}", path.display());
}
