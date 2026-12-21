//! 설정 파일(config.toml) 병합 쓰기. 주석·알 수 없는 항목·다른 역할 표는 그대로 두고
//! 마법사가 고른 값(origin, 역할 enabled, command)만 바꾼다. 쓰기 전 config.toml.bak 백업.

use crate::clis::{apply_claude_isolation, apply_codex_isolation};
use crate::config::{Role, DEFAULT_TIMEOUT_SECS, EXAMPLE_CONFIG};
use std::path::{Path, PathBuf};
use toml_edit::{Array, DocumentMut, Item, Table, Value};

/// 역할 하나에 대한 변경 계획
#[derive(Debug, Clone, PartialEq)]
pub struct RolePlan {
    pub role: Role,
    /// Some이면 command를 이 값으로 바꾼다. None이면 기존 command 유지
    pub command: Option<Vec<String>>,
}

fn parse_doc(existing: Option<&str>) -> Result<DocumentMut, String> {
    let base = match existing {
        Some(t) if !t.trim().is_empty() => t,
        _ => EXAMPLE_CONFIG,
    };
    base.parse::<DocumentMut>()
        .map_err(|e| format!("설정 파일 TOML 형식 오류라 병합하지 못했습니다: {e}"))
}

/// [roles.<역할>] 표의 실제 키 (대소문자만 다른 표도 같은 역할)
fn role_key(roles: &Table, role: Role) -> Option<String> {
    roles
        .iter()
        .map(|(k, _)| k.to_string())
        .find(|k| k.eq_ignore_ascii_case(role.as_str()))
}

fn str_array(v: &[String]) -> Value {
    let mut a = Array::new();
    for s in v {
        a.push(s.as_str());
    }
    Value::Array(a)
}

fn read_command(t: &dyn toml_edit::TableLike) -> Option<Vec<String>> {
    let arr = t.get("command")?.as_array()?;
    arr.iter().map(|v| v.as_str().map(str::to_string)).collect()
}

fn roles_table(doc: &mut DocumentMut) -> Result<&mut Table, String> {
    if !doc.contains_key("roles") {
        let mut t = Table::new();
        t.set_implicit(true);
        doc.insert("roles", Item::Table(t));
    }
    doc["roles"]
        .as_table_mut()
        .ok_or_else(|| "설정의 roles가 표 형식이 아닙니다 ([roles.<역할>] 형식만 지원)".to_string())
}

/// 기존 설정 텍스트(없으면 예시 설정)에 origin과 역할 계획을 병합한 텍스트를 만든다.
/// - origin: 바꿈
/// - 계획에 있는 역할: enabled = true, command는 Some일 때만 교체, 다른 값(간격·제한 시간·workdir 등) 유지
/// - 계획에 없는 역할·알 수 없는 항목·주석: 그대로
pub fn merge_config(existing: Option<&str>, origin: &str, plans: &[RolePlan]) -> Result<String, String> {
    let mut doc = parse_doc(existing)?;
    match doc.get_mut("origin").and_then(Item::as_value_mut) {
        Some(v) => {
            let decor = v.decor().clone();
            *v = Value::from(origin);
            *v.decor_mut() = decor;
        }
        None => {
            doc.insert("origin", toml_edit::value(origin));
        }
    }
    let roles = roles_table(&mut doc)?;
    for p in plans {
        let key = match role_key(roles, p.role) {
            Some(k) => k,
            None => {
                let mut t = Table::new();
                t.insert("enabled", toml_edit::value(true));
                if let Some(c) = &p.command {
                    t.insert("command", Item::Value(str_array(c)));
                }
                t.insert("timeout_seconds", toml_edit::value(DEFAULT_TIMEOUT_SECS as i64));
                roles.insert(p.role.as_str(), Item::Table(t));
                continue;
            }
        };
        let t = roles
            .get_mut(&key)
            .and_then(Item::as_table_like_mut)
            .ok_or_else(|| format!("[roles.{key}]가 표 형식이 아닙니다"))?;
        t.insert("enabled", toml_edit::value(true));
        if let Some(c) = &p.command {
            t.insert("command", Item::Value(str_array(c)));
        }
    }
    Ok(doc.to_string())
}

/// 상태 창 설정 탭에서 바꾸는 역할 값
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoleEdit {
    pub role: Role,
    pub enabled: bool,
    /// None이면 협업실 권장 주기
    pub interval_seconds: Option<u64>,
    pub timeout_seconds: u64,
    pub fallback: bool,
}

/// 역할 하나의 사용·주기·제한 시간·대신 실행만 바꾼다 (주석·command·다른 역할은 그대로).
/// 결과를 설정 검증에 통과시킨 뒤에만 돌려준다.
pub fn edit_role(text: &str, e: &RoleEdit) -> Result<String, String> {
    let mut doc = parse_doc(Some(text))?;
    let roles = roles_table(&mut doc)?;
    let none = || format!("{}: 이 PC에 연결한 적이 없습니다 · 먼저 '연결하기'를 누르세요", e.role.label());
    let key = role_key(roles, e.role).ok_or_else(none)?;
    let t = roles.get_mut(&key).and_then(Item::as_table_like_mut).ok_or_else(none)?;
    if e.enabled && read_command(t).is_none_or(|c| c.is_empty()) {
        return Err(none());
    }
    fn set(t: &mut dyn toml_edit::TableLike, k: &str, v: Value) {
        // 값 옆 주석을 지키려고 꾸밈을 옮긴다
        let mut v = v;
        if let Some(old) = t.get(k).and_then(Item::as_value) {
            *v.decor_mut() = old.decor().clone();
        }
        t.insert(k, Item::Value(v));
    }
    set(t, "enabled", e.enabled.into());
    set(t, "timeout_seconds", (e.timeout_seconds as i64).into());
    match e.interval_seconds {
        Some(s) => set(t, "interval_seconds", (s as i64).into()),
        None => {
            t.remove("interval_seconds");
        }
    }
    // 기본값(true)이면 줄을 새로 만들지 않는다
    if !e.fallback || t.contains_key("fallback") {
        set(t, "fallback", e.fallback.into());
    }
    let out = doc.to_string();
    crate::config::parse_config(&out)?;
    Ok(out)
}

/// 설정의 역할별 (enabled, command) 읽기 (검증 없이, 알 수 없는 항목이 있어도)
pub fn read_roles(text: &str) -> Vec<(Role, bool, Option<Vec<String>>)> {
    let Ok(doc) = text.parse::<DocumentMut>() else {
        return Vec::new();
    };
    let Some(roles) = doc.get("roles").and_then(Item::as_table_like) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (k, item) in roles.iter() {
        let (Ok(role), Some(t)) = (Role::parse(k), item.as_table_like()) else {
            continue;
        };
        let enabled = t.get("enabled").and_then(|v| v.as_bool()).unwrap_or(false);
        out.push((role, enabled, read_command(t)));
    }
    out
}

/// 설정의 origin 읽기 (검증 없이)
pub fn read_origin(text: &str) -> Option<String> {
    let doc = text.parse::<DocumentMut>().ok()?;
    doc.get("origin")?.as_str().map(str::to_string)
}

/// 모든 역할의 Codex 명령에서 다른 역할 MCP 끄기 인자를 등록 상태(`registered`)에 맞춘다.
/// 바뀐 것이 없으면 None.
pub fn update_codex_isolation(text: &str, registered: &[String]) -> Result<Option<String>, String> {
    let mut doc = text
        .parse::<DocumentMut>()
        .map_err(|e| format!("설정 파일 TOML 형식 오류: {e}"))?;
    let mut changed = false;
    if let Some(roles) = doc.get_mut("roles").and_then(Item::as_table_like_mut) {
        let keys: Vec<String> = roles.iter().map(|(k, _)| k.to_string()).collect();
        for k in keys {
            let Ok(role) = Role::parse(&k) else { continue };
            let Some(t) = roles.get_mut(&k).and_then(Item::as_table_like_mut) else {
                continue;
            };
            let Some(cmd) = read_command(t) else { continue };
            let new = apply_codex_isolation(&cmd, role, registered);
            if new != cmd {
                t.insert("command", Item::Value(str_array(&new)));
                changed = true;
            }
        }
    }
    Ok(changed.then(|| doc.to_string()))
}

/// 지정한 역할들의 Claude 명령에 MCP 격리 인자를 맞춘다 (`Some(파일)`=넣기, `None`=이 도구가 넣은 것 빼기).
/// 목록에 없는 역할·Claude가 아닌 명령은 건드리지 않는다. 바뀐 것이 없으면 None.
pub fn update_claude_isolation(text: &str, wanted: &[(Role, Option<PathBuf>)]) -> Result<Option<String>, String> {
    let mut doc = text
        .parse::<DocumentMut>()
        .map_err(|e| format!("설정 파일 TOML 형식 오류: {e}"))?;
    let mut changed = false;
    if let Some(roles) = doc.get_mut("roles").and_then(Item::as_table_like_mut) {
        let keys: Vec<String> = roles.iter().map(|(k, _)| k.to_string()).collect();
        for k in keys {
            let Ok(role) = Role::parse(&k) else { continue };
            let Some((_, file)) = wanted.iter().find(|(r, _)| *r == role) else { continue };
            let Some(t) = roles.get_mut(&k).and_then(Item::as_table_like_mut) else {
                continue;
            };
            let Some(cmd) = read_command(t) else { continue };
            let new = apply_claude_isolation(&cmd, role, file.as_deref());
            if new != cmd {
                t.insert("command", Item::Value(str_array(&new)));
                changed = true;
            }
        }
    }
    Ok(changed.then(|| doc.to_string()))
}

/// 임시 파일에 쓰고 이름 바꾸기
pub fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    if let Some(d) = path.parent() {
        std::fs::create_dir_all(d).map_err(|e| format!("폴더 생성 실패 {}: {e}", d.display()))?;
    }
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(".tmp");
    let tmp = PathBuf::from(tmp);
    std::fs::write(&tmp, text).map_err(|e| format!("쓰기 실패 {}: {e}", tmp.display()))?;
    std::fs::rename(&tmp, path).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        format!("쓰기 실패 {}: {e}", path.display())
    })
}

/// 백업 경로 (<파일>.bak)
pub fn backup_path(path: &Path) -> PathBuf {
    let mut b = path.as_os_str().to_os_string();
    b.push(".bak");
    PathBuf::from(b)
}

/// 기존 파일이 있고 내용이 바뀌면 <파일>.bak으로 복사한 뒤 쓴다. 내용이 같으면 쓰지 않는다.
/// 돌려주는 값: 백업 경로(만들었을 때)
pub fn write_with_backup(path: &Path, text: &str) -> Result<Option<PathBuf>, String> {
    let old = std::fs::read_to_string(path).ok();
    if old.as_deref() == Some(text) {
        return Ok(None);
    }
    let backup = if old.is_some() {
        let b = backup_path(path);
        std::fs::copy(path, &b).map_err(|e| format!("백업 실패 {}: {e}", b.display()))?;
        Some(b)
    } else {
        None
    };
    write_atomic(path, text)?;
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::parse_config;

    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    const EXISTING: &str = r#"# 내 메모: 지우지 마세요
origin = "https://old.example.dev"  # 예전 주소

[roles.dots]
enabled = false
interval_seconds = 600
command = ["codex", "exec", "--skip-git-repo-check", "{prompt}"]
timeout_seconds = 1234
workdir = 'D:\work\dots'

[roles.duet]
enabled = true
command = ["claude", "-p", "{prompt}", "--allowedTools", "mcp__ieum-duet", "--model", "opus"]

[future_section]
unknown_key = "keep me"
"#;

    #[test]
    fn edit_role_changes_only_that_role() {
        let src = "origin = \"https://x.dev\"\n[roles.dots]\nenabled = true # 쓰는 중\ncommand = [\"codex\", \"exec\", \"{prompt}\"]\ninterval_seconds = 300\n[roles.duet]\nenabled = false\ncommand = []\n";
        let e = RoleEdit { role: Role::Dots, enabled: false, interval_seconds: None, timeout_seconds: 1800, fallback: false };
        let out = edit_role(src, &e).unwrap();
        assert!(out.contains("enabled = false # 쓰는 중") && out.contains("timeout_seconds = 1800") && out.contains("fallback = false"));
        assert!(!out.contains("interval_seconds") && out.contains("[roles.duet]\nenabled = false\ncommand = []"));
        // 검증 실패(60초 미만)·연결한 적 없는 역할은 바꾸지 않음
        assert!(edit_role(src, &RoleEdit { interval_seconds: Some(10), ..e.clone() }).is_err());
        assert!(edit_role(src, &RoleEdit { role: Role::Duet, enabled: true, ..e.clone() }).unwrap_err().contains("연결하기"));
        assert!(edit_role(src, &RoleEdit { role: Role::Muse, ..e }).unwrap_err().contains("연결하기"));
    }

    #[test]
    fn merge_preserves_custom_values_and_unknown_keys() {
        let out = merge_config(
            Some(EXISTING),
            "https://new.example.dev",
            &[
                RolePlan { role: Role::Dots, command: None },
                RolePlan { role: Role::Duet, command: None },
                RolePlan {
                    role: Role::Muse,
                    command: Some(v(&["gemini", "-p", "{prompt}"])),
                },
            ],
        )
        .unwrap();
        assert!(out.contains("# 내 메모: 지우지 마세요"), "{out}");
        assert!(out.contains("[future_section]") && out.contains("unknown_key = \"keep me\""), "{out}");
        assert!(out.contains("origin = \"https://new.example.dev\""), "{out}");
        assert!(!out.contains("old.example.dev"));
        // 알 수 없는 표 때문에 검증은 실패하므로, 그 표를 뺀 뒤 값 확인
        let cut = out.split("[future_section]").next().unwrap().to_string()
            + out.split("unknown_key = \"keep me\"").nth(1).unwrap_or("");
        let c = parse_config(&cut).unwrap();
        let dots = &c.roles[&Role::Dots];
        assert!(dots.enabled);
        assert_eq!(dots.interval_seconds, Some(600));
        assert_eq!(dots.timeout_seconds, 1234);
        assert_eq!(dots.workdir.as_deref(), Some(Path::new(r"D:\work\dots")));
        assert_eq!(dots.command, v(&["codex", "exec", "--skip-git-repo-check", "{prompt}"]));
        // 사용자 지정 --model 인자 유지
        assert!(c.roles[&Role::Duet].command.contains(&"opus".to_string()));
        let muse = &c.roles[&Role::Muse];
        assert!(muse.enabled);
        assert_eq!(muse.command, v(&["gemini", "-p", "{prompt}"]));
        assert_eq!(muse.timeout_seconds, DEFAULT_TIMEOUT_SECS);
        // 계획에 없는 역할은 만들지 않음
        assert!(!c.roles.contains_key(&Role::Pickle));
        // 다시 병합해도 같음 (멱등)
        let again = merge_config(
            Some(&out),
            "https://new.example.dev",
            &[
                RolePlan { role: Role::Dots, command: None },
                RolePlan { role: Role::Duet, command: None },
                RolePlan { role: Role::Muse, command: Some(v(&["gemini", "-p", "{prompt}"])) },
            ],
        )
        .unwrap();
        assert_eq!(again, out);
    }

    #[test]
    fn new_config_starts_from_example() {
        let out = merge_config(
            None,
            "https://site.example.dev",
            &[RolePlan {
                role: Role::Dots,
                command: Some(v(&["codex", "exec", "{prompt}"])),
            }],
        )
        .unwrap();
        let c = parse_config(&out).unwrap();
        assert_eq!(c.origin, "https://site.example.dev");
        assert_eq!(c.enabled_roles(), vec![Role::Dots]);
        assert_eq!(c.roles[&Role::Dots].command, v(&["codex", "exec", "{prompt}"]));
        assert!(out.contains("# ieum-connect 설정 파일"));
    }

    #[test]
    fn case_variant_role_table_is_reused() {
        let out = merge_config(
            Some("[roles.DOTS]\nenabled = false\ncommand = [\"codex\", \"exec\", \"{prompt}\"]\n"),
            "https://a.example.dev",
            &[RolePlan { role: Role::Dots, command: None }],
        )
        .unwrap();
        let c = parse_config(&out).unwrap();
        assert!(c.roles[&Role::Dots].enabled);
        assert!(!out.contains("[roles.dots]"));
    }

    #[test]
    fn isolation_update_only_touches_codex() {
        let text = r#"[roles.dots]
enabled = true
command = ["codex", "exec", "-s", "read-only", "{prompt}"]
[roles.muse]
enabled = true
command = ["codex", "exec", "-c", "mcp_servers.ieum_pickle.enabled=false", "{prompt}"]
[roles.duet]
enabled = true
command = ["claude", "-p", "{prompt}"]
"#;
        let reg = v(&["ieum_dots", "ieum_muse"]);
        let out = update_codex_isolation(text, &reg).unwrap().unwrap();
        let c = parse_config(&out).unwrap();
        assert_eq!(
            c.roles[&Role::Dots].command,
            v(&["codex", "exec", "-s", "read-only", "-c", "mcp_servers.ieum_muse.enabled=false", "{prompt}"])
        );
        assert_eq!(
            c.roles[&Role::Muse].command,
            v(&["codex", "exec", "-c", "mcp_servers.ieum_dots.enabled=false", "{prompt}"])
        );
        assert_eq!(c.roles[&Role::Duet].command, v(&["claude", "-p", "{prompt}"]));
        assert_eq!(update_codex_isolation(&out, &reg).unwrap(), None);
    }

    #[test]
    fn claude_isolation_update_only_listed_roles() {
        let text = "# 메모\norigin = \"https://x.dev\"\n\n[roles.duet]\nenabled = true\ncommand = [\"claude\", \"-p\", \"{prompt}\", \"--allowedTools\", \"mcp__ieum-duet\"]\ntimeout_seconds = 99\n\n[roles.muse]\nenabled = true\ncommand = [\"claude\", \"-p\", \"{prompt}\"]\n";
        let f = PathBuf::from("C:/cfg/claude-mcp-duet.json");
        let out = update_claude_isolation(text, &[(Role::Duet, Some(f.clone()))]).unwrap().unwrap();
        assert!(out.starts_with("# 메모"));
        let roles = read_roles(&out);
        let duet = roles.iter().find(|r| r.0 == Role::Duet).unwrap().2.clone().unwrap();
        assert_eq!(&duet[5..], ["--strict-mcp-config", "--mcp-config", f.to_str().unwrap()]);
        let muse = roles.iter().find(|r| r.0 == Role::Muse).unwrap().2.clone().unwrap();
        assert_eq!(muse, v(&["claude", "-p", "{prompt}"]), "목록에 없는 역할은 그대로");
        assert!(out.contains("timeout_seconds = 99"));
        assert_eq!(update_claude_isolation(&out, &[(Role::Duet, Some(f))]).unwrap(), None);
        let back = update_claude_isolation(&out, &[(Role::Duet, None)]).unwrap().unwrap();
        assert_eq!(read_roles(&back).iter().find(|r| r.0 == Role::Duet).unwrap().2.clone().unwrap().len(), 5);
    }

    #[test]
    fn backup_written_before_change() {
        let d = std::env::temp_dir().join(format!("ieum-connect-merge-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        let p = d.join("config.toml");
        assert_eq!(write_with_backup(&p, "a = 1\n").unwrap(), None);
        assert_eq!(write_with_backup(&p, "a = 1\n").unwrap(), None, "같으면 쓰지 않음");
        let b = write_with_backup(&p, "a = 2\n").unwrap().unwrap();
        assert_eq!(b, d.join("config.toml.bak"));
        assert_eq!(std::fs::read_to_string(&b).unwrap(), "a = 1\n");
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "a = 2\n");
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn readers() {
        assert_eq!(read_origin(EXISTING).as_deref(), Some("https://old.example.dev"));
        let r = read_roles(EXISTING);
        assert_eq!(r.len(), 2);
        assert!(r.iter().any(|(role, en, cmd)| *role == Role::Duet && *en && cmd.as_ref().unwrap()[0] == "claude"));
    }
}
