//! 대신 실행: PC 연결 도구 하나로 모든 역할을 처리할 수 있게 한다.
//! - 역할마다 실행 도구 순서: 설정한 명령 → (대신 실행 허용 시) 그 역할 AI의 자체 CLI → Claude Code → Codex → Antigravity → Gemini CLI
//!   (유료인 Grok Build·Muse Code는 자기 역할에서만. 다른 역할을 대신하지 않음)
//! - 사용 한도·로그인 필요·지원 종료로 막힌 CLI는 모든 역할이 함께 건너뛴다 (예: Codex 한도 → 닷츠·뮤즈 모두 다른 CLI로)
//! - 자체 CLI가 아닌 도구로 실행하면 '대신 실행'으로 표시하고, 에이전트에게 제출물 첫 줄에 적게 한다
//! - 대신 실행하는 CLI에 이 역할의 MCP 서버가 없으면 실행 직전에 등록한다 (키는 환경 변수 참조만)

use crate::clis::{self, cli_of_command, native_cli, Cli};
use crate::config::{Role, RoleConfig};
use crate::mcpreg::{self, Entry};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// 실행 후보 하나
#[derive(Debug, Clone, PartialEq)]
pub struct Engine {
    /// 알려진 CLI (사용자 정의 명령이면 None)
    pub cli: Option<Cli>,
    pub command: Vec<String>,
    /// 설정한 명령인가 (false면 대신 실행용으로 만든 명령)
    pub primary: bool,
}

impl Engine {
    /// 보류를 함께 쓰는 열쇠: 알려진 CLI는 CLI 이름(모든 역할 공유), 사용자 정의 명령은 역할별
    pub fn key(&self, role: Role) -> String {
        match self.cli {
            Some(c) => c.name().to_string(),
            None => format!("role:{role}"),
        }
    }

    /// 표시 이름: "Claude Code" · 사용자 정의 명령은 실행 파일 이름
    pub fn label(&self) -> String {
        match self.cli {
            Some(c) => c.product().to_string(),
            None => self
                .command
                .first()
                .and_then(|p| Path::new(p).file_stem().and_then(|s| s.to_str()).map(String::from))
                .unwrap_or_else(|| "사용자 명령".into()),
        }
    }

    /// 그 역할 AI의 자체 CLI가 아니면 대신 실행 (피클은 자체 CLI가 없어 늘 대신 실행)
    pub fn substitute(&self, role: Role) -> bool {
        match (native_cli(role), self.cli) {
            (Some(_), Some(c)) => !clis::is_native(role, c),
            (Some(_), None) => !self.primary,
            (None, _) => true,
        }
    }
}

/// 대신 실행 CLI 순서: 그 역할의 자체 CLI 먼저, 그다음 Claude Code → Codex → Gemini CLI
pub fn fallback_order(role: Role) -> Vec<Cli> {
    let mut v: Vec<Cli> = native_cli(role).into_iter().collect();
    // 제미나이: Antigravity CLI 다음은 Gemini CLI(API 키) → 그다음 다른 AI
    if role == Role::Gemini {
        v.push(Cli::Gemini);
    }
    for c in Cli::FALLBACK {
        if !v.contains(&c) {
            v.push(c);
        }
    }
    v
}

/// 실행 후보 목록. `installed(cli)`: 그 CLI가 이 PC에 있는가
pub fn plan(role: Role, rc: &RoleConfig, config_dir: &Path, installed: &dyn Fn(Cli) -> bool) -> Vec<Engine> {
    let primary_cli = cli_of_command(&rc.command);
    let mut out = vec![Engine { cli: primary_cli, command: rc.command.clone(), primary: true }];
    if !rc.fallback {
        return out;
    }
    for c in fallback_order(role) {
        if Some(c) == primary_cli || !installed(c) {
            continue;
        }
        out.push(Engine { cli: Some(c), command: clis::template(c, role, None, config_dir, &[]), primary: false });
    }
    out
}

// ── 모든 역할이 함께 쓰는 CLI 보류 ──

static HOLDS: Mutex<Option<HashMap<String, (Instant, String)>>> = Mutex::new(None);

/// CLI(또는 사용자 명령)를 `secs`초 동안 쓰지 않음
pub fn hold(key: &str, secs: u64, why: &str) {
    if let Ok(mut g) = HOLDS.lock() {
        g.get_or_insert_with(HashMap::new)
            .insert(key.to_string(), (Instant::now() + Duration::from_secs(secs), why.to_string()));
    }
}

/// 보류 중이면 사유
pub fn held(key: &str) -> Option<String> {
    let mut g = HOLDS.lock().ok()?;
    let map = g.get_or_insert_with(HashMap::new);
    match map.get(key) {
        Some((until, why)) if Instant::now() < *until => Some(why.clone()),
        Some(_) => {
            map.remove(key);
            None
        }
        None => None,
    }
}

/// 보류 풀기 ('지금 확인', 설정 변경)
pub fn release(keys: &[String]) {
    if let Ok(mut g) = HOLDS.lock() {
        if let Some(map) = g.as_mut() {
            for k in keys {
                map.remove(k);
            }
        }
    }
}

/// 후보 중 지금 쓸 첫 실행 도구. 모두 막혔으면 Err(이유 모음)
pub fn pick<'a>(role: Role, engines: &'a [Engine]) -> Result<&'a Engine, String> {
    let mut why = Vec::new();
    for e in engines {
        match held(&e.key(role)) {
            None => return Ok(e),
            Some(w) => why.push(format!("{}: {w}", e.label())),
        }
    }
    Err(why.join(" · "))
}

// ── 대신 실행 직전 MCP 등록 ──

/// 이 Claude Code가 역할 MCP 격리(--strict-mcp-config)를 지원하는가 (처음 한 번 --help로 확인)
fn claude_isolation() -> bool {
    static ISO: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ISO.get_or_init(|| {
        crate::command::resolve_program("claude")
            .and_then(|p| crate::command::run_capture(&p, &["--help".to_string()], Duration::from_secs(30)))
            .map(|(_, o, e)| format!("{o}{e}").contains("--strict-mcp-config"))
            .unwrap_or(false)
    })
}

/// 대신 실행 직전 준비: 그 CLI가 이 역할 MCP 서버를 쓰게 한다. 돌려주는 값 = (실행 명령, 새로 등록했는가)
/// - Claude Code: 설정 폴더의 claude-mcp-<역할>.json만 읽게 격리 (사용자 Claude 설정은 건드리지 않음)
/// - Gemini CLI·Codex: 사용자 설정에 ieum-<역할>/ieum_<역할>이 없으면 등록 (키는 환경 변수 참조만)
pub fn prepare(cli: Cli, role: Role, origin: &str, config_dir: &Path, command: &[String]) -> Result<(Vec<String>, bool), String> {
    if cli == Cli::Claude && claude_isolation() {
        let file = config_dir.join(clis::claude_mcp_file(role));
        let body = clis::claude_mcp_json(role, origin);
        let fresh = std::fs::read_to_string(&file).ok().as_deref() != Some(body.as_str());
        if fresh {
            std::fs::write(&file, &body).map_err(|e| format!("{}: {e}", file.display()))?;
        }
        return Ok((clis::apply_claude_isolation(command, role, Some(&file)), fresh));
    }
    ensure_mcp(cli, role, origin, config_dir).map(|added| (command.to_vec(), added))
}

/// Codex 실행 직전: 다른 역할 끄기 인자를 지금 등록된 이름에 맞춘다.
/// 설정한 뒤 사용자가 연결을 지우면 없는 이름을 끄라는 인자가 남아 Codex가 시작하지 못한다("invalid transport").
/// 등록 목록을 읽지 못하면 명령을 그대로 둔다.
pub fn fit_codex(command: Vec<String>, role: Role, origin: &str) -> Result<Vec<String>, String> {
    let relayed = crate::mcpreg::relayed(origin);
    let switches = command.iter().any(|a| a.starts_with("mcp_servers.ieum_") && a.ends_with(".enabled=false"));
    if clis::cli_of_command(&command) != Some(Cli::Codex) || !(relayed || switches) {
        return Ok(command);
    }
    let list = ["mcp", "list", "--json"].map(String::from);
    let names = crate::command::resolve_program(&command[0])
        .and_then(|p| crate::command::run_capture(&p, &list, Duration::from_secs(30)))
        .ok()
        .and_then(|(_, out, _)| crate::mcpreg::codex_names(&out));
    let Some(names) = names else { return Ok(command) };
    if relayed && !names.contains(&Cli::Codex.mcp_server_name(role)) {
        return Err("Codex에 이음 연결이 없습니다 · '다시 연결'을 누르세요".into());
    }
    Ok(clis::apply_codex_isolation(&command, role, &names))
}

/// 이 CLI에 역할 MCP 서버(ieum-<역할> / ieum_<역할>)가 있게 한다. 새로 등록했으면 Ok(true)
pub fn ensure_mcp(cli: Cli, role: Role, origin: &str, config_dir: &Path) -> Result<bool, String> {
    let run = |args: Vec<String>| -> Result<(bool, String, String), String> {
        let p = crate::command::resolve_program(cli.name())?;
        crate::command::run_capture(&p, &args, Duration::from_secs(60))
    };
    let name = cli.mcp_server_name(role);
    match cli {
        // 권한 파일만 여기서. MCP 서버는 실행 직전 실행 폴더에 등록(worker, clis::agy_workspace_upsert)
        Cli::Antigravity => {
            let file = config_dir.join(clis::agy_settings_file(role));
            let body = clis::agy_settings_json(role);
            if std::fs::read_to_string(&file).ok().as_deref() == Some(body.as_str()) {
                return Ok(false);
            }
            std::fs::create_dir_all(config_dir).map_err(|e| format!("{}: {e}", config_dir.display()))?;
            std::fs::write(&file, &body).map_err(|e| format!("Antigravity 권한 파일: {e}"))?;
            Ok(true)
        }
        Cli::Grok => {
            let path = mcpreg::grok_config_path();
            let text = match std::fs::read_to_string(&path) {
                Ok(t) => t,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
                Err(e) => return Err(format!("{}: {e}", path.display())),
            };
            match mcpreg::grok_upsert(&text, role, origin)? {
                Some(new) => crate::merge::write_with_backup(&path, &new).map(|_| true),
                None => Ok(false),
            }
        }
        Cli::Muse => {
            let path = mcpreg::muse_settings_path();
            // 읽지 못하는 설정은 덮어쓰지 않는다
            let mut v = mcpreg::read_json_file(&path)?;
            if mcpreg::muse_upsert(&mut v, role, origin)? {
                mcpreg::write_json_with_backup(&path, &v)?;
                return Ok(true);
            }
            Ok(false)
        }
        Cli::Gemini => {
            let policy = config_dir.join(clis::gemini_policy_file(role));
            if !policy.is_file() {
                std::fs::write(&policy, clis::gemini_policy_toml(role)).map_err(|e| format!("Gemini 정책 파일: {e}"))?;
            }
            let path = mcpreg::gemini_settings_path();
            let mut v = mcpreg::read_json_file(&path).unwrap_or_else(|_| serde_json::json!({}));
            match mcpreg::classify_gemini(&v, role, origin) {
                Entry::Missing | Entry::Broken(_) => {
                    mcpreg::gemini_upsert(&mut v, role, origin)?;
                    mcpreg::write_json_with_backup(&path, &v)?;
                    Ok(true)
                }
                Entry::Conflict(u) => Err(format!("gemini {name}가 다른 주소({u})를 가리킴")),
                _ => Ok(false),
            }
        }
        Cli::Claude => {
            let v = mcpreg::read_json_file(&mcpreg::claude_json_path()).unwrap_or_else(|_| serde_json::json!({}));
            match mcpreg::classify_claude(&v, role, origin) {
                Entry::Missing => match run(mcpreg::claude_add_args(role, origin))? {
                    (true, _, _) => Ok(true),
                    (false, out, err) => Err(format!("claude {name} 등록 실패: {}", first_line(&format!("{err}\n{out}")))),
                },
                Entry::Broken(m) => Err(format!("claude {name} 등록이 깨짐({m}) → {}", mcpreg::remove_hint(cli, role))),
                Entry::Conflict(u) => Err(format!("claude {name}가 다른 주소({u})를 가리킴")),
                _ => Ok(false),
            }
        }
        Cli::Codex => {
            let (ok, list, err) = run(vec!["mcp".into(), "list".into(), "--json".into()])?;
            if !ok {
                return Err(format!("codex mcp list 실패: {}", first_line(&err)));
            }
            match mcpreg::classify_codex(&list, role, origin) {
                Entry::Missing => match run(mcpreg::codex_add_args(role, origin))? {
                    (true, _, _) => Ok(true),
                    (false, out, err) => Err(format!("codex {name} 등록 실패: {}", first_line(&format!("{err}\n{out}")))),
                },
                Entry::Broken(m) => Err(format!("codex {name} 등록이 깨짐({m}) → {}", mcpreg::remove_hint(cli, role))),
                Entry::Conflict(u) => Err(format!("codex {name}가 다른 주소({u})를 가리킴")),
                _ => Ok(false),
            }
        }
    }
}

fn first_line(s: &str) -> String {
    s.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("").chars().take(160).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rc(command: &[&str], fallback: bool) -> RoleConfig {
        RoleConfig {
            enabled: true,
            interval_seconds: None,
            command: command.iter().map(|s| s.to_string()).collect(),
            timeout_seconds: 900,
            stdin_prompt: false,
            workdir: None,
            fallback,
        }
    }

    #[test]
    fn order_starts_with_own_cli() {
        assert_eq!(fallback_order(Role::Dots), vec![Cli::Codex, Cli::Claude, Cli::Antigravity, Cli::Gemini]);
        assert_eq!(fallback_order(Role::Gemini), vec![Cli::Antigravity, Cli::Gemini, Cli::Claude, Cli::Codex]);
        assert_eq!(fallback_order(Role::Grok), vec![Cli::Grok, Cli::Claude, Cli::Codex, Cli::Antigravity, Cli::Gemini]);
        assert_eq!(fallback_order(Role::Pickle), Cli::FALLBACK.to_vec(), "유료 도구는 다른 역할을 대신하지 않음");
    }

    #[test]
    fn plan_adds_installed_others_after_configured() {
        let dir = Path::new("C:/cfg");
        let all = |_: Cli| true;
        let p = plan(Role::Dots, &rc(&["gemini", "-p", "{prompt}"], true), dir, &all);
        let clis: Vec<_> = p.iter().map(|e| e.cli).collect();
        assert_eq!(clis, vec![Some(Cli::Gemini), Some(Cli::Codex), Some(Cli::Claude), Some(Cli::Antigravity)]);
        assert!(p[0].primary && !p[1].primary);
        assert!(p[2].command.contains(&"mcp__ieum-dots".to_string()), "{:?}", p[2].command);
        // 설치된 것만, 대신 실행을 끄면 설정 명령만
        let only_claude = |c: Cli| c == Cli::Claude;
        assert_eq!(plan(Role::Dots, &rc(&["codex", "exec", "{prompt}"], true), dir, &only_claude).len(), 2);
        assert_eq!(plan(Role::Dots, &rc(&["codex", "exec", "{prompt}"], false), dir, &all).len(), 1);
    }

    #[test]
    fn substitute_marks_other_ai() {
        let e = |cli: Option<Cli>, primary| Engine { cli, command: vec!["x".into()], primary };
        assert!(!e(Some(Cli::Claude), true).substitute(Role::Duet));
        assert!(e(Some(Cli::Claude), false).substitute(Role::Dots));
        assert!(e(Some(Cli::Gemini), true).substitute(Role::Dots), "닷츠를 Gemini로 설정해도 대신 실행");
        assert!(e(Some(Cli::Claude), true).substitute(Role::Grok), "Claude가 맡으면 대신 실행");
        assert!(!e(Some(Cli::Grok), true).substitute(Role::Grok) && !e(Some(Cli::Muse), true).substitute(Role::Muse));
        assert!(!e(None, true).substitute(Role::Duet), "사용자 명령은 대신 실행으로 보지 않음");
    }

    #[test]
    fn holds_are_shared_and_pick_skips_them() {
        let engines = vec![
            Engine { cli: Some(Cli::Codex), command: vec![], primary: true },
            Engine { cli: Some(Cli::Claude), command: vec![], primary: false },
        ];
        // 시험끼리 겹치지 않게 Codex·Claude 열쇠는 이 시험만 쓴다
        release(&["codex".into(), "claude".into()]);
        assert_eq!(pick(Role::Muse, &engines).unwrap().cli, Some(Cli::Codex));
        hold("codex", 60, "사용 한도");
        assert_eq!(pick(Role::Dots, &engines).unwrap().cli, Some(Cli::Claude), "다른 역할도 Codex를 건너뜀");
        hold("claude", 60, "로그인 필요");
        let err = pick(Role::Dots, &engines).unwrap_err();
        assert!(err.contains("Codex CLI: 사용 한도") && err.contains("Claude Code: 로그인 필요"), "{err}");
        release(&["codex".into(), "claude".into()]);
        assert!(held("codex").is_none());
    }
}
