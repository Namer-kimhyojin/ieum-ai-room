//! 창에서 하는 관리 일: 실행 도구 설치·업데이트·로그인, 역할별 설정, 연결 시험, 키.
//! 화면 자료에는 키 값을 담지 않고 있음·없음만 담는다.

use crate::api::{Client, Endpoint};
use crate::clis::{self, cli_of_command, Cli};
use crate::config::{self, Config, Role};
use crate::install::{self, Ask, InstallResult, Login, ToolEnv, ToolStatus};
use crate::secrets::{check_key_format_kind, normalize_key_input, KeyCheck, KeyKind, SecretStore};
use serde::Serialize;
use crate::gui::model::every_seconds;
use crate::merge::{self, RoleEdit};
use crate::state::{State, StateStore};
use std::path::{Path, PathBuf};

/// Gemini API 키 만드는 곳
pub const GEMINI_KEY_PAGE: &str = "https://aistudio.google.com/apikey";

/// 실행 도구 한 줄 (Node.js 포함)
#[derive(Debug, Clone, Serialize)]
pub struct ToolRow {
    /// node | claude | codex | agy | gemini | grok | muse
    pub id: &'static str,
    pub name: &'static str,
    pub installed: bool,
    pub version: Option<String>,
    pub path: Option<String>,
    /// ok | need | unknown | none(로그인이 없는 도구·미설치)
    pub login: &'static str,
    /// 이 도구로 일하는 비서 이름
    pub used: Vec<&'static str>,
}

pub fn tools_view(st: &ToolStatus, cfg: Option<&Config>) -> Vec<ToolRow> {
    let show = |p: &Path| p.display().to_string();
    let mut out: Vec<ToolRow> = st
        .clis
        .iter()
        .map(|c| ToolRow {
            id: c.cli.name(),
            name: c.cli.product(),
            installed: c.detected.available(),
            version: c.detected.version.clone(),
            path: c.detected.path.as_deref().map(show),
            login: match (c.detected.available(), c.login) {
                (false, _) => "none",
                (_, Login::Yes) => "ok",
                (_, Login::No) => "need",
                _ => "unknown",
            },
            used: cfg
                .map(|cfg| {
                    cfg.roles
                        .iter()
                        .filter(|(_, rc)| rc.enabled && cli_of_command(&rc.command) == Some(c.cli))
                        .map(|(r, _)| r.label())
                        .collect()
                })
                .unwrap_or_default(),
        })
        .collect();
    out.push(ToolRow {
        id: "node",
        name: "Node.js",
        installed: st.npm.is_some(),
        version: st.node.as_ref().and_then(|(_, v)| v.clone()),
        path: st.node.as_ref().map(|(p, _)| show(p)),
        login: "none",
        used: Vec::new(),
    });
    out
}

/// 설정 탭의 비서 한 줄
#[derive(Debug, Clone, Serialize)]
pub struct RoleSetting {
    pub role: &'static str,
    pub label: &'static str,
    /// 이 PC에 연결한 적이 있는가 (실행 명령이 있음)
    pub configured: bool,
    pub enabled: bool,
    pub cli: Option<&'static str>,
    /// 실제로 쓰는 조회 간격(초). 협업실과 같은 값
    pub interval_seconds: u64,
    pub timeout_seconds: u64,
    pub fallback: bool,
    /// 협업실에서 정한 실행 방식 (app | server | pc)
    pub runner: Option<String>,
    /// 조회 키·이음 등록(MCP) 키가 이 PC에 있는가. 확인하지 못하면 None
    pub key: Option<bool>,
    pub mcp: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct SettingsView {
    pub origin: String,
    /// ChatGPT Sites 협업실이면 사이트 출입 열쇠가 있는가. 다른 협업실이면 None
    pub site_key: Option<bool>,
    pub version: &'static str,
    pub config_path: String,
    pub autostart: bool,
    /// 설정 파일을 읽지 못한 이유
    pub error: Option<String>,
    pub roles: Vec<RoleSetting>,
}

pub fn settings_view(config_path: &Path, secrets: &dyn SecretStore, autostart: bool, state: &State) -> SettingsView {
    let (cfg, error) = match config::load_config(config_path) {
        Ok(c) => (Some(c), None),
        Err(_) if !config_path.is_file() => (None, None),
        Err(e) => (None, Some(e)),
    };
    let has = |r: Role, k: KeyKind| secrets.get_kind(r, k).ok().map(|v| v.is_some());
    let origin = cfg.as_ref().map(|c| c.origin.clone()).unwrap_or_else(|| config::DEFAULT_ORIGIN.into());
    SettingsView {
        site_key: crate::gate::gated(&origin).then(|| crate::gate::token(&origin).is_some()),
        origin,
        version: crate::update::CURRENT,
        config_path: config_path.display().to_string(),
        autostart,
        error,
        roles: Role::ALL
            .into_iter()
            .map(|r| {
                let rc = cfg.as_ref().and_then(|c| c.roles.get(&r));
                let st = state.roles.get(r.as_str()).cloned().unwrap_or_default();
                RoleSetting {
                    role: r.as_str(),
                    label: r.label(),
                    configured: rc.is_some_and(|rc| !rc.command.is_empty()),
                    enabled: rc.is_some_and(|rc| rc.enabled),
                    cli: rc.and_then(|rc| cli_of_command(&rc.command)).map(Cli::product),
                    interval_seconds: every_seconds(r, &st, cfg.as_ref()),
                    runner: st.runner,
                    timeout_seconds: rc.map(|rc| rc.timeout_seconds).unwrap_or(config::DEFAULT_TIMEOUT_SECS),
                    fallback: rc.map(|rc| rc.fallback).unwrap_or(true),
                    key: has(r, KeyKind::Rest),
                    mcp: has(r, KeyKind::Mcp),
                }
            })
            .collect(),
    }
}

/// 비서 설정 저장. 조회 간격은 협업실에 저장해 두 화면이 같은 값을 쓰고, 옛 협업실이면 이 PC에만 둔다
pub fn save_role(path: &Path, secrets: &dyn SecretStore, state: &StateStore, mut e: RoleEdit) -> Result<String, String> {
    let text = std::fs::read_to_string(path).map_err(|_| "설정 파일이 없습니다 · 먼저 '연결하기'를 누르세요".to_string())?;
    let cfg = config::load_config(path)?;
    let st = state.snapshot().roles.get(e.role.as_str()).cloned().unwrap_or_default();
    let now = every_seconds(e.role, &st, Some(&cfg));
    // 먼저 PC에 저장할 내용이 맞는지 보고, 그다음 협업실에 저장한다
    merge::edit_role(&text, &e)?;
    let mut note = "";
    if let Some(want) = e.interval_seconds {
        if want != now || st.room_interval.is_some() {
            let shared = match secrets.get(e.role)? {
                Some(key) if want != now => crate::remote::push_interval(&cfg.origin, &key, e.role, want)?,
                Some(_) => true,
                None => false,
            };
            if shared {
                state.update(e.role, |s| s.room_interval = Some(want));
                e.interval_seconds = None;
                note = " · 협업실에도 반영";
            }
        } else {
            // 바꾸지 않았으면 설정 파일의 값도 그대로
            e.interval_seconds = cfg.roles.get(&e.role).and_then(|rc| rc.interval_seconds);
        }
    }
    let out = merge::edit_role(&text, &e)?;
    merge::write_with_backup(path, &out)?;
    Ok(format!("{} 설정을 저장했습니다{note}", e.role.label()))
}

/// 연결 시험 한 번 (작업을 가져가지 않는 /check). (성공, 안내)
pub fn check_role(origin: &str, secrets: &dyn SecretStore, role: Role) -> (bool, String) {
    let key = match secrets.get(role) {
        Ok(Some(k)) => k,
        Ok(None) => return (false, "키 없음 · '다시 설정'에서 협업실 승인을 받으세요".into()),
        Err(e) => return (false, e),
    };
    match Client::new(origin).fetch(role, Endpoint::Check, &key) {
        Ok(r) => (true, if r.needs_attention { "연결 정상 · 처리할 일 있음".into() } else { "연결 정상 · 처리할 일 없음".into() }),
        Err(e) => (false, e.to_string()),
    }
}

/// 키 직접 넣기: 모양을 확인하고 OS 자격 증명 저장소에만 저장
pub fn save_key(secrets: &dyn SecretStore, role: Role, mcp: bool, raw: &str) -> Result<String, String> {
    let kind = if mcp { KeyKind::Mcp } else { KeyKind::Rest };
    let key = normalize_key_input(raw);
    let warn = match check_key_format_kind(&key, kind) {
        KeyCheck::Reject(m) => return Err(format!("{m} · 저장하지 않았습니다")),
        KeyCheck::Warn(m) => format!(" · {m}"),
        KeyCheck::Ok => String::new(),
    };
    secrets.set_kind(role, kind, &key)?;
    Ok(format!("{} {}를 저장했습니다{warn}", role.label(), kind.label()))
}

/// 이 PC에 연결된 역할: 키가 있거나 설정에서 켜진 것
pub fn connected(config_path: &Path, secrets: &dyn SecretStore) -> Vec<Role> {
    let on = config::load_config(config_path).map(|c| c.enabled_roles()).unwrap_or_default();
    let has = |r: Role, k: KeyKind| secrets.get_kind(r, k).ok().flatten().is_some();
    Role::ALL.into_iter().filter(|r| on.contains(r) || has(*r, KeyKind::Rest) || has(*r, KeyKind::Mcp)).collect()
}

/// 이 PC에서 역할 연결 끊기: 키(조회·MCP) 삭제, 설정에서 끔, 협업실에도 알려 조회 키 폐기.
/// 이 PC에서 먼저 끊으므로 협업실에 닿지 않아도 이 PC는 더 일하지 않는다.
/// tell(역할, 조회 키): 협업실에 알리기 (Ok(true)만 반영된 것)
pub fn forget(
    config_path: &Path,
    secrets: &dyn SecretStore,
    state: &StateStore,
    roles: &[Role],
    tell: &dyn Fn(Role, &str) -> Result<bool, String>,
) -> Result<String, String> {
    if roles.is_empty() {
        return Err("이 PC에 연결된 비서가 없습니다".into());
    }
    let keys: Vec<(Role, Option<String>)> = roles.iter().map(|&r| (r, secrets.get(r).ok().flatten())).collect();
    if config_path.is_file() {
        crate::remote::disable_roles_in_config(config_path, roles)?;
    }
    let mut left = None;
    for &r in roles {
        for kind in [KeyKind::Rest, KeyKind::Mcp] {
            if let Err(e) = secrets.clear_kind(r, kind) {
                left = Some(format!("{} {}를 지우지 못했습니다 · {e}", r.label(), kind.label()));
            }
        }
        state.clear_notice_for(r);
        state.update(r, |s| {
            s.stopped = None;
            s.last_error = None;
            s.hold = None;
        });
    }
    let missed: Vec<&str> = keys
        .iter()
        .filter(|(r, k)| k.as_deref().is_some_and(|k| !matches!(tell(*r, k), Ok(true))))
        .map(|(r, _)| r.label())
        .collect();
    if let Some(e) = left {
        return Err(e);
    }
    let names = roles.iter().map(|r| r.label()).collect::<Vec<_>>().join("·");
    Ok(if missed.is_empty() {
        format!("{names} 연결을 끊었습니다 · 협업실에도 반영")
    } else {
        format!("{names} 연결을 이 PC에서 끊었습니다 · 협업실 '보안'에서도 끊어 주세요 ({})", missed.join("·"))
    })
}

/// 실행 도구에 할 일
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolJob {
    Install(Cli),
    Upgrade(Cli),
    Login(Cli),
    Node,
}

impl ToolJob {
    pub fn text(self) -> String {
        match self {
            ToolJob::Install(c) => format!("{} 설치 중… 끝나면 로그인 창이 열립니다", c.product()),
            ToolJob::Upgrade(c) => format!("{} 업데이트 중…", c.product()),
            ToolJob::Login(c) => format!("{} 로그인 중… 열린 로그인 창을 마치면 저절로 이어집니다", c.product()),
            ToolJob::Node => "Node.js 설치 중… Windows 확인 창이 뜨면 허용하세요".into(),
        }
    }
}

/// 실행 도구 일을 처리하고 (새 상태, 결과 안내)를 돌려준다. 설치 출력은 한 줄씩 progress로
pub fn run_tool(job: ToolJob, progress: &dyn Fn(&str)) -> (ToolStatus, Result<String, String>) {
    let mut env: ToolEnv = ToolEnv::from_process();
    env.progress = Some(progress);
    let (mut out, mut input) = (std::io::sink(), std::io::empty());
    let mut ask = Ask { out: &mut out, input: &mut input, yes: true };
    let done = |r: InstallResult, ok: String| match r {
        InstallResult::Failed(m) => Err(m),
        InstallResult::Declined => Err("설치하지 않았습니다".into()),
        _ => Ok(ok),
    };
    let result = match job {
        // 설치가 끝나면 로그인까지 이어서
        ToolJob::Install(c) => done(install::ensure_cli(c, &mut env, &mut ask), String::new()).map(|_| {
            let found = clis::detect_all(&env.path_dirs, &env.pathext).into_iter().find(|(x, _)| *x == c);
            let login = found.map_or(Login::Unknown, |(_, d)| install::finish_login(c, &d, &env, &mut ask, true, true));
            match login {
                Login::Yes => format!("{} 설치·로그인됨", c.product()),
                Login::No => format!("{} 설치됨 · 로그인을 마치지 못했습니다 · '로그인'을 누르세요", c.product()),
                Login::Unknown => format!("{} 설치됨 · 로그인 상태는 확인할 수 없습니다", c.product()),
            }
        }),
        ToolJob::Upgrade(c) => done(install::upgrade_cli(c, &mut env, &mut ask), format!("{} 최신 버전입니다", c.product())),
        ToolJob::Node => install::ensure_node(&mut env, &mut ask).map(|_| "Node.js 설치됨".into()),
        ToolJob::Login(c) => {
            let found = clis::detect_all(&env.path_dirs, &env.pathext).into_iter().find(|(x, d)| *x == c && d.available());
            match found {
                Some((_, d)) => match install::ensure_login(c, &d, &env, &mut ask, true) {
                    Login::Yes => Ok(format!("{} 로그인됨", c.product())),
                    Login::No => Err(format!("{} 로그인을 마치지 못했습니다 · 다시 누르세요", c.product())),
                    Login::Unknown => Ok(format!("{} 로그인 창을 닫았습니다 · 상태는 확인할 수 없습니다", c.product())),
                },
                None => Err(format!("{}가 설치되어 있지 않습니다", c.product())),
            }
        }
    };
    (install::status(&env), result)
}

/// Gemini 설정 폴더 (~/.gemini)
pub fn gemini_dir() -> PathBuf {
    crate::mcpreg::gemini_settings_path().parent().map(Path::to_path_buf).unwrap_or_default()
}

/// 콘솔 마법사의 출력을 한 줄씩 화면으로 넘기는 쓰기 도구
pub struct LineWriter<F: FnMut(&str)> {
    buf: Vec<u8>,
    emit: F,
}

impl<F: FnMut(&str)> LineWriter<F> {
    pub fn new(emit: F) -> Self {
        LineWriter { buf: Vec::new(), emit }
    }
}

impl<F: FnMut(&str)> std::io::Write for LineWriter<F> {
    fn write(&mut self, b: &[u8]) -> std::io::Result<usize> {
        self.buf.extend_from_slice(b);
        while let Some(i) = self.buf.iter().position(|&c| c == b'\n') {
            let line: Vec<u8> = self.buf.drain(..=i).collect();
            let text = super::model::mask_keys(String::from_utf8_lossy(&line).trim_end());
            if !text.trim().is_empty() {
                (self.emit)(&text);
            }
        }
        Ok(b.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::clis::Detected;
    use crate::install::CliState;
    use crate::secrets::MemoryStore;
    use std::io::Write;

    fn config_file(name: &str, text: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("ieum-manage-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let p = d.join("config.toml");
        std::fs::write(&p, text).unwrap();
        p
    }

    const CFG: &str = "origin = \"https://x.dev\"\n[roles.dots]\nenabled = true\ncommand = [\"codex\", \"exec\", \"{prompt}\"]\ninterval_seconds = 300\n";

    #[test]
    fn tools_show_state_and_who_uses_them() {
        let on = Detected { path: Some("C:/npm/codex.cmd".into()), version: Some("1.2.3".into()), ..Default::default() };
        let st = ToolStatus {
            clis: vec![
                CliState { cli: Cli::Codex, detected: on, login: Login::No },
                CliState { cli: Cli::Claude, detected: Detected::default(), login: Login::Unknown },
            ],
            ..Default::default()
        };
        let v = tools_view(&st, Some(&config::parse_config(CFG).unwrap()));
        assert_eq!((v[0].id, v[0].login, v[0].used.clone()), ("codex", "need", vec!["닷츠"]));
        assert_eq!((v[1].installed, v[1].login), (false, "none"));
        assert_eq!((v[2].id, v[2].installed), ("node", false));
    }

    #[test]
    fn settings_never_carry_key_values() {
        let p = config_file("view", CFG);
        let store = MemoryStore::new();
        store.set(Role::Dots, "irp_SECRETSECRETSECRETSECRET").unwrap();
        let v = settings_view(&p, &store, true, &State::default());
        let dots = v.roles.iter().find(|r| r.role == "dots").unwrap();
        assert!(dots.configured && dots.enabled && dots.key == Some(true) && dots.mcp == Some(false));
        assert_eq!((dots.interval_seconds, dots.timeout_seconds), (300, config::DEFAULT_TIMEOUT_SECS));
        assert!(!serde_json::to_string(&v).unwrap().contains("SECRET"));
        assert_eq!(v.roles.len(), 6);
    }

    #[test]
    fn role_settings_keep_the_file_when_interval_is_unchanged() {
        let p = config_file("save", CFG);
        let st = StateStore::load(p.with_file_name("state-save.json"));
        let e = RoleEdit { role: Role::Dots, enabled: true, interval_seconds: Some(300), timeout_seconds: 900, fallback: true };
        // 키가 없어도 다른 설정은 저장되고, 통신하지 않는다
        assert!(!save_role(&p, &MemoryStore::new(), &st, e.clone()).unwrap().contains("협업실"));
        let c = config::load_config(&p).unwrap();
        assert_eq!((c.roles[&Role::Dots].interval_seconds, c.roles[&Role::Dots].timeout_seconds), (Some(300), 900));
        // 협업실 값이 있으면 그 값이 우선
        st.update(Role::Dots, |s| s.room_interval = Some(1800));
        assert_eq!(settings_view(&p, &MemoryStore::new(), true, &st.snapshot()).roles[3].interval_seconds, 1800);
    }

    #[test]
    fn forget_removes_both_keys_and_turns_the_role_off() {
        let p = config_file("forget", CFG);
        let st = StateStore::load(p.with_file_name("state-forget.json"));
        let store = MemoryStore::new();
        store.set(Role::Dots, "a").unwrap();
        store.set_kind(Role::Dots, KeyKind::Mcp, "b").unwrap();
        store.set(Role::Duet, "c").unwrap();
        st.set_notice("협업실에서 연결을 해제했습니다", &[Role::Dots]);
        let told = std::cell::RefCell::new(Vec::new());
        let tell = |r: Role, k: &str| {
            // 협업실에 알릴 때 이 PC에서는 이미 끊겨 있다
            assert!(store.get(r).unwrap().is_none());
            told.borrow_mut().push((r, k.to_string()));
            Ok(true)
        };
        let said = forget(&p, &store, &st, &[Role::Dots], &tell).unwrap();
        assert!(said.contains("닷츠") && said.contains("협업실에도 반영"), "{said}");
        assert_eq!(*told.borrow(), [(Role::Dots, "a".to_string())]);
        assert!(store.get(Role::Dots).unwrap().is_none() && store.get_kind(Role::Dots, KeyKind::Mcp).unwrap().is_none());
        assert!(store.get(Role::Duet).unwrap().is_some(), "다른 비서 키는 그대로");
        assert!(config::load_config(&p).unwrap().enabled_roles().is_empty());
        assert!(st.snapshot().notice.is_none(), "끊은 비서의 지난 알림은 지움");
        assert!(!check_role("https://x.dev", &store, Role::Dots).0, "키가 없으면 요청하지 않음");
    }

    #[test]
    fn forget_all_covers_every_connected_role_even_offline() {
        let p = config_file("forget-all", CFG);
        let st = StateStore::load(p.with_file_name("state-forget-all.json"));
        let store = MemoryStore::new();
        store.set(Role::Duet, "c").unwrap();
        store.set_kind(Role::Grok, KeyKind::Mcp, "d").unwrap();
        // 닷츠: 키 없이 켜져 있음 · 듀엣: 꺼져 있지만 키 있음 · 그록: MCP 키만
        let all = connected(&p, &store);
        assert_eq!(all, [Role::Duet, Role::Dots, Role::Grok]);
        let said = forget(&p, &store, &st, &all, &|_, _| Err("네트워크 오류".into())).unwrap();
        assert!(said.contains("협업실 '보안'에서도 끊어 주세요 (듀엣)"), "조회 키가 있던 비서만 안내: {said}");
        assert!(connected(&p, &store).is_empty());
        assert!(forget(&p, &store, &st, &[], &|_, _| Ok(true)).is_err());
    }

    #[test]
    fn bad_key_is_not_stored() {
        let store = MemoryStore::new();
        assert!(save_key(&store, Role::Dots, false, "  ").is_err());
        assert!(store.get(Role::Dots).unwrap().is_none());
    }

    #[test]
    fn writer_sends_whole_masked_lines() {
        let mut got = Vec::new();
        let mut w = LineWriter::new(|l: &str| got.push(l.to_string()));
        write!(w, "가나").unwrap();
        write!(w, "다\n\n키 irp_{}\n끝", "a".repeat(30)).unwrap();
        drop(w);
        assert_eq!(got, ["가나다", "키 •••"]);
    }
}
