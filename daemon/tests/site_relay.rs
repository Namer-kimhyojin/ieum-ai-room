//! ChatGPT Sites 협업실의 MCP 등록: AI 도구가 직접 접속하면 문 앞에서 막히므로
//! 모든 실행 도구에 중계(`ieum-connect mcp-stdio <역할>`)를 등록한다. 키는 이름으로만 넘긴다.
use ieum_connect::clis;
use ieum_connect::config::Role;
use ieum_connect::mcpreg::{self, Entry};
use ieum_connect::update;
use serde_json::{json, Value};

const SITE: &str = "https://ieum-personal-0123456789ab.chatgpt.site";
const ROOM: &str = "https://ieum.example.workers.dev";
const REF: &str = "${IEUM_DOTS_MCP_KEY}";

fn exe() -> String {
    ieum_connect::mcpstdio::proxy_exe().unwrap().to_string_lossy().into_owned()
}
fn relay() -> Value {
    json!(["mcp-stdio", "dots", "--origin", SITE])
}

#[test]
fn claude_uses_the_relay() {
    let a = mcpreg::claude_add_args(Role::Dots, SITE);
    let e = exe();
    assert_eq!(a, ["mcp", "add", "--scope", "user", "ieum-dots", "--env", "IEUM_DOTS_MCP_KEY=${IEUM_DOTS_MCP_KEY}", "--", e.as_str(), "mcp-stdio", "dots", "--origin", SITE]);
    let v: Value = serde_json::from_str(&clis::claude_mcp_json(Role::Dots, SITE)).unwrap();
    assert_eq!(v["mcpServers"]["ieum-dots"], json!({"type": "stdio", "command": e, "args": relay(), "env": {"IEUM_DOTS_MCP_KEY": REF}}));
    assert_eq!(mcpreg::classify_claude(&v, Role::Dots, SITE), Entry::EnvRef);
    // 다른 협업실을 가리키는 중계는 건드리지 않음
    assert!(matches!(mcpreg::classify_claude(&v, Role::Dots, "https://ieum-personal-ffffffffffff.chatgpt.site"), Entry::Conflict(u) if u == SITE));
}

#[test]
fn codex_uses_the_relay_and_passes_only_the_key_name() {
    let e = exe();
    assert_eq!(mcpreg::codex_add_args(Role::Dots, SITE), ["mcp", "add", "ieum_dots", "--", e.as_str(), "mcp-stdio", "dots", "--origin", SITE]);
    let list = json!([{"name": "ieum_dots", "transport": {"type": "stdio", "command": e, "args": relay(), "env": null, "env_vars": []}}]).to_string();
    assert_eq!(mcpreg::classify_codex(&list, Role::Dots, SITE), Entry::EnvRef);
    let cmd: Vec<String> = ["codex", "exec", "{prompt}"].map(String::from).to_vec();
    let got = clis::apply_codex_relay_env(&cmd, Role::Dots, SITE);
    assert_eq!(got, ["codex", "exec", "-c", "mcp_servers.ieum_dots.env_vars=[\"IEUM_DOTS_MCP_KEY\"]", "{prompt}"]);
    assert_eq!(clis::apply_codex_relay_env(&got, Role::Dots, SITE), got, "한 번만");
    assert_eq!(clis::apply_codex_relay_env(&cmd, Role::Dots, ROOM), cmd, "다른 협업실은 그대로");
    let other: Vec<String> = ["claude", "-p", "{prompt}"].map(String::from).to_vec();
    assert_eq!(clis::apply_codex_relay_env(&other, Role::Dots, SITE), other);
}

#[test]
fn gemini_grok_and_muse_use_the_relay() {
    let mut g = json!({"theme": "x", "mcpServers": {"ieum-dots": {"url": format!("{SITE}/bridge"), "headers": {"Authorization": format!("Bearer {REF}")}}}});
    assert!(matches!(mcpreg::classify_gemini(&g, Role::Dots, SITE), Entry::Broken(_)), "직접 연결은 문에서 막힘");
    assert!(mcpreg::gemini_upsert(&mut g, Role::Dots, SITE).unwrap());
    assert_eq!(g, json!({"theme": "x", "mcpServers": {"ieum-dots": {"command": exe(), "args": relay(), "env": {"IEUM_DOTS_MCP_KEY": REF}}}}));
    assert!(!mcpreg::gemini_upsert(&mut g, Role::Dots, SITE).unwrap());

    let t = mcpreg::grok_upsert("[ui]\na = 1 # 메모\n", Role::Dots, SITE).unwrap().unwrap();
    assert!(t.starts_with("[ui]\na = 1 # 메모"));
    let v: toml::Value = toml::from_str(&t).unwrap();
    let s = serde_json::to_value(&v["mcp_servers"]["ieum-dots"]).unwrap();
    assert_eq!(s, json!({"command": exe(), "args": relay(), "env": {"IEUM_DOTS_MCP_KEY": REF}}));
    assert_eq!(mcpreg::grok_upsert(&t, Role::Dots, SITE).unwrap(), None);

    let mut m = json!({});
    assert!(mcpreg::muse_upsert(&mut m, Role::Dots, SITE).unwrap());
    assert_eq!(m["mcp_servers"]["ieum-dots"], json!({"transport": "stdio", "command": exe(), "args": relay(), "env": {"IEUM_DOTS_MCP_KEY": REF}, "mode": "optional"}));
    assert!(!mcpreg::muse_upsert(&mut m, Role::Dots, SITE).unwrap());
}

#[test]
fn a_key_written_out_by_gemini_is_put_back_to_a_reference() {
    let mut g = json!({"mcpServers": {"ieum-dots": {"command": "x", "args": relay(), "env": {"IEUM_DOTS_MCP_KEY": "ieum_secret"}}}});
    assert_eq!(mcpreg::scrub_gemini_value(&mut g, &[(Role::Dots, "ieum_secret")]), 1);
    assert_eq!(g["mcpServers"]["ieum-dots"]["env"]["IEUM_DOTS_MCP_KEY"], REF);
    assert_eq!(mcpreg::scrub_gemini_value(&mut g, &[(Role::Dots, "ieum_secret")]), 0);
}

#[test]
fn updates_for_a_site_come_from_the_public_guide() {
    // 사이트에는 실행 파일이 없으므로 설명서 사이트에서 버전과 설치 명령을 받는다
    assert_eq!(update::version_url(SITE), "https://namer-kimhyojin.github.io/ieum-ai-room/connect.json");
    assert_eq!(update::version_url(ROOM), "https://ieum.example.workers.dev/connect/version");
    let (_, a) = update::update_command(SITE).unwrap();
    assert!(a[2].starts_with(&format!("$env:IEUM_ORIGIN='{SITE}'; $env:IEUM_UPDATE='1'; irm 'https://namer-kimhyojin.github.io/ieum-ai-room/connect.txt' | iex")), "{}", a[2]);
}
