// 보안 화면(ui/security.js): 연결 한눈에 보기, 모두 끊기 확인·결과, 세션·패스키·기록, 새 연결 배지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source = readFileSync('ui/security.js', 'utf8');
const loadUi = (more = {}) => runInNewContext(
  source +
    '\n({ secConnectionRows, secLockdownMessage, secBadge, secPanelHtml, secLockdownConfirmHtml, secLockdownResultHtml, secLogDetail, secPasskeysHtml, secPasskeyDeletedMessage, secAgo, secUntil, secPasskeyRenameHtml, secPasskeyAddedMessage })',
  { Intl, Date, Math, JSON, Number, Array, Object, Set, String, ...more },
);
const ui = loadUi();
const day = 86400;
const t0 = 1797500000;

test('연결 한눈에 보기 · 역할별 연결 종류·마지막 사용·만료 예정을 모은다', () => {
  const agents = [
    { role: 'pickle', connected: true, last_seen: t0, browser_expires: t0 + 60 * day },
    { role: 'duet', connected: false, mcp_issued: t0, mcp_seen: t0 + 5, mcp_expires: t0 + 60 * day, oauth: { authorized_at: t0, last_tool_call: t0 + 9 } },
    { role: 'muse', connected: false, muse_oauth_work: { authorized_at: t0 }, pair: { until: t0 + 900, ticket: 'x', mark: '123456' } },
    { role: 'dots', connected: false, app: { app: 'Codex', authorized_at: t0, last_tool_call: null, last_refresh: t0 + 1 } },
  ];
  const overview = {
    rest: [{ role: 'dots', revision: 'p', issued_at: t0, last_poll: t0 + 50, expires_at: t0 + 61 * day, app: null }, { role: 'muse', issued_at: null, app: null },
      { role: 'pickle', revision: 'p', issued_at: t0, last_poll: t0 + 70, expires_at: t0 + 60 * day, app: { revision: 'a', issued_at: t0 + 1, last_poll: t0 + 70, last_test: null, expires_at: t0 + 62 * day } }],
    preferred: { duet: { connected: true }, dots: { active: 2 } },
    dots_cloud: { enabled: true, model: '@cf/openai/gpt-oss-20b' },
  };
  const rows = ui.secConnectionRows(agents, overview);
  const kinds = (role) => [...rows.filter((r) => r.role === role).map((r) => r.kind)].sort();
  // 앱에 넣은 키와 PC 연결 도구의 키는 따로 보인다.
  assert.deepEqual(kinds('pickle'), ['browser', 'rest', 'rest_pc']);
  assert.equal(rows.find((r) => r.role === 'pickle' && r.kind === 'rest').expires, t0 + 62 * day);
  assert.deepEqual(kinds('duet'), ['mcp', 'oauth', 'trigger']);
  assert.deepEqual(kinds('muse'), ['muse_work', 'pending']);
  assert.deepEqual(kinds('dots'), ['app', 'cloud', 'events', 'rest_pc']);
  const app = rows.find((r) => r.kind === 'app');
  assert.equal(app.detail, 'Codex');
  assert.equal(app.expires, t0 + 90 * day);
  assert.equal(rows.find((r) => r.role === 'dots' && r.kind === 'rest_pc').last, t0 + 50);
  // 서버 문자열은 이스케이프한다.
  const html = ui.secPanelHtml({ rows: [{ role: 'dots', kind: 'app', detail: '<img src=x>', last: t0, expires: null }], auth: 'passkey', sessions: [], passkeys: [], log: [] });
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img src=x&gt;'));
});

test('보안 화면 마크업 · 빨간 모두 끊기 버튼, 세션·패스키 관리, 보안 기록', () => {
  const view = {
    rows: [],
    auth: 'passkey',
    sessions: [
      { id: 'a'.repeat(16), browser: 'Windows · Chrome', country: 'KR', created: t0, last_used: t0, expires: t0 + 14 * day, current: true },
      { id: 'b'.repeat(16), browser: 'iPhone·iPad · Safari', country: 'US', created: t0, last_used: t0, expires: t0 + 14 * day, current: false },
    ],
    passkeys: [{ id: 'pk1', label: '회사 PC', created: t0, last_used: null }],
    log: [{ at: t0, event: 'pair_approve', country: 'US', device: 'Windows · Chrome', detail: { roles: ['dots', 'duet'], mcp: true } }],
  };
  const html = ui.secPanelHtml(view);
  assert.match(html, /class="sec-danger" data-sec="lockdown"[^>]*>.*모든 비서 연결 끊기/);
  // 비서마다 빈 칸을 늘어놓지 않고, 연결이 없는 비서는 한 줄로 모은다.
  assert.match(html, /아직 연결된 비서가 없습니다/);
  assert.match(html, /연결이 없는 비서[\s\S]*?피클[\s\S]*?그록/);
  assert.match(html, /이 기기/);
  // 현재 기기에는 끊기 버튼이 없고, 다른 기기에만 있다.
  assert.equal((html.match(/data-sec="session-revoke"/g) || []).length, 1);
  assert.match(html, new RegExp('data-id="' + 'b'.repeat(16) + '"'));
  assert.match(html, /data-action="owner-logoutall"/);
  // 마지막 패스키는 삭제 버튼이 잠긴다.
  assert.match(html, /data-sec="passkey-delete" data-id="pk1" disabled/);
  assert.match(html, /마지막 패스키 1개는 지울 수 없습니다/);
  assert.match(html, /PC 연결 승인/);
  assert.match(html, /닷츠·듀엣 · 연결 키 포함/);
  assert.match(html, /최근 1건[^<]*90일/);
  // 패스키 로그인이 아니면 세션·패스키 목록 대신 안내
  const sites = ui.secPanelHtml({ ...view, auth: 'sites' });
  assert.ok(!sites.includes('session-revoke'));
  assert.doesNotMatch(sites, /IEUM_AUTH|패스키 로그인에서만|ChatGPT/);
  assert.match(sites, /로그아웃은 로그인한 서비스에서 하세요/);
  // ChatGPT에 만든 협업실은 어디에서 나가는지 이름으로 알려 준다
  const chatgpt = loadUi({ personalSite: true }).secPanelHtml({ ...view, auth: 'sites' });
  assert.match(chatgpt, /이 협업실은 ChatGPT 계정으로 로그인합니다\. 로그아웃은 ChatGPT에서 하세요\./);
});

test('끊는 단추 · 휴대폰에서는 옆의 ‘취소’와 같은 44px로 누른다', () => {
  const css = readFileSync('ui/security.css', 'utf8'), phone = css.slice(css.indexOf('@media (max-width: 860px)'));
  assert.match(phone, /^@media \(max-width: 860px\) \{\s*dialog button\.sec-danger \{[^}]*min-height: 44px/);
});

test('보안 화면 구성 · 탭 셋, 보던 탭 유지, 모두 끊기는 탭 밖에 하나', () => {
  const view = { rows: [], auth: 'passkey', sessions: [], passkeys: [], log: [] };
  const html = ui.secPanelHtml(view);
  assert.equal((html.match(/role="tab"/g) || []).length, 3);
  assert.equal((html.match(/role="tabpanel"/g) || []).length, 3);
  assert.equal((html.match(/aria-selected="true"/g) || []).length, 1);
  assert.match(html, /id="sec-pane-links"[^>]*"><section>/);
  assert.deepEqual([...html.matchAll(/data-tab="\w+"[^>]*>([^<]+)/g)].map((m) => m[1]), ['연결된 비서', '내 로그인', '보안 기록']);
  // 어려운 말은 쉬운 말로: 화면 어디에도 옛 이름이 남지 않는다.
  const plain = ui.secPanelHtml({ ...view, rows: ['browser', 'mcp', 'rest', 'app', 'oauth', 'trigger', 'events', 'cloud', 'pending'].map((kind) => ({ role: 'dots', kind })),
    log: ['key_issue', 'rest_key_issue', 'oauth_consent', 'session_revoke', 'lockdown', 'device_command'].map((event) => ({ at: t0, event })) });
  assert.doesNotMatch(plain.replace(/<[^>]+>/g, ' '), /MCP|OAuth|REST|트리거|구독|세션|에이전트|발급/);
  assert.match(plain, /비서 1명이 연결 9개를 쓰고 있습니다/);
  assert.match(html, /id="sec-pane-login"[^>]* hidden>/);
  assert.match(html, /id="sec-pane-log"[^>]* hidden>/);
  // 하나를 끊고 다시 그려도 보던 탭이 열려 있다. 모르는 탭 이름이면 첫 탭.
  assert.match(ui.secPanelHtml(view, 'login'), /data-tab="login"[^>]*aria-selected="true"/);
  assert.match(ui.secPanelHtml(view, 'x'), /data-tab="links"[^>]*aria-selected="true"/);
  // 어느 탭에서도 보이도록 스크롤 영역(sec-body) 뒤에 한 번만 둔다.
  assert.equal((html.match(/data-sec="lockdown"/g) || []).length, 1);
  assert.ok(html.indexOf('sec-danger-zone') > html.indexOf('sec-pane-log'));
});

test('연결 줄 · 상대 시각과 남은 기간, 곧 만료·기록 없음, 하나만 끊는 버튼', () => {
  assert.equal(ui.secAgo(t0 - 20, t0), '방금');
  assert.equal(ui.secAgo(t0 - 8 * 60, t0), '8분 전');
  assert.equal(ui.secAgo(t0 - 23 * 3600, t0), '23시간 전');
  assert.equal(ui.secAgo(t0 - 2 * day, t0), '2일 전');
  assert.match(ui.secAgo(t0 - 40 * day, t0), /\d+\. \d+\. \d{2}:\d{2}/);
  assert.equal(ui.secUntil(t0 - 1, t0).text, '만료됨');
  assert.equal(ui.secUntil(t0 + 800, t0).text, '14분 남음');
  assert.equal(ui.secUntil(t0 + 3 * day, t0).text, '3일 남음');
  assert.equal(ui.secUntil(t0 + 3 * day, t0).soon, true);
  assert.match(ui.secUntil(t0 + 60 * day, t0).text, /^\d+월 \d+일$/);
  assert.equal(ui.secUntil(t0 + 60 * day, t0).soon, false);

  const now = Math.floor(Date.now() / 1000);
  const html = ui.secPanelHtml({
    rows: [
      { role: 'dots', kind: 'app', last: null, idle: true, since: now - 60, expires: now + 90 * day, host: '127.0.0.1:1', detail: 'Codex', off: 'connectoff' },
      { role: 'dots', kind: 'mcp', last: null, expires: now + 2.5 * day, off: 'keyoff' },
      { role: 'dots', kind: 'rest_pc', last: now - 120, expires: now + 60 * day },
    ],
    auth: 'passkey', sessions: [], passkeys: [], log: [],
  });
  assert.match(html, /아직 쓴 적 없음/);
  assert.match(html, /곧 끝나는 연결 1개/);
  assert.match(html, /새 연결/);
  assert.match(html, /돌아갈 곳 127\.0\.0\.1:1/);
  assert.match(html, /기록 없음/);
  assert.match(html, /sec-until soon"[^>]*>.*?2일 남음/);
  assert.match(html, /<b>조회 키<\/b><small>PC 연결 도구<\/small>/);
  // 하나만 끊는 경로가 있는 연결에만 버튼이 있다(조회 키는 없음). 없는 연결은 어떻게 끊는지 알려 준다.
  assert.match(html, /‘끊기’가 없는 연결은[^<]*모든 비서 연결 끊기/);
  assert.equal((html.match(/data-sec="conn-off"/g) || []).length, 2);
  assert.match(html, /aria-label="닷츠 앱 연결\(앱에서 승인\) 끊기"/);
});

test('모두 끊기 · 확인 대화상자와 결과 문구', () => {
  const rows = [
    { role: 'pickle', kind: 'browser' },
    { role: 'dots', kind: 'rest' },
  ];
  const confirm = ui.secLockdownConfirmHtml({ rows, auth: 'passkey' });
  assert.match(confirm, /<b>피클<\/b> 비서 브라우저/);
  assert.match(confirm, /<b>듀엣<\/b> 연결 없음/);
  assert.match(confirm, /PC 연결 도구/);
  // 휴대폰·PC를 잃어버렸을 때 누르는 단추라 다른 기기 로그인도 처음부터 함께 끊는다. 지금 쓰는 기기는 남는다.
  assert.match(confirm, /id="sec-sessions" checked/);
  assert.match(confirm, /지금 쓰는 이 기기는 끊기지 않습니다/);
  assert.match(confirm, /다른 기기 로그인도 끊기/);
  assert.match(confirm, /data-sec="lockdown-run"/);
  assert.match(confirm, /업무·토론·파일·지침은 그대로/);
  assert.ok(!ui.secLockdownConfirmHtml({ rows, auth: 'access' }).includes('sec-sessions'));

  const out = {
    counts: { pickle: 3, duet: 2, muse: 0, dots: 1 },
    roles: { pickle: { browser: 1, mcp: 1, rest: 1 }, duet: { oauth: 1, trigger: 1 }, muse: {}, dots: { cloud: 1 } },
    pc: { approved: 0, waiting: 1 },
    sessions: 2,
    kept: '업무·토론·파일·지침은 그대로입니다.',
    pc_notice: 'PC 연결 도구에서 ‘다시 연결’을 누르세요.',
    pc_command: 'irm https://ieum.example.invalid/connect.ps1 | iex',
  };
  assert.equal(ui.secLockdownMessage(out), '피클 3개·듀엣 2개·닷츠 1개·PC 연결 요청 1개 연결을 끊었습니다.');
  assert.equal(ui.secLockdownMessage({ counts: { pickle: 0 }, pc: { approved: 0, waiting: 0 } }), '끊을 연결이 없었습니다.');
  const result = ui.secLockdownResultHtml(out);
  assert.match(result, /PC 연결 도구에서 ‘다시 연결’을 누르세요/);
  // 설치본마다 주소가 바뀌므로(ChatGPT Sites 설치 스크립트가 예시 주소를 바꿈) 입력값 그대로 비교한다.
  assert.ok(result.includes(out.pc_command));
  assert.ok(!ui.secLockdownResultHtml({ ...out, pc_command: undefined }).includes('connect.ps1'));
  assert.match(result, /다른 기기 로그인<\/b> 2곳 종료/);
  // 로그인을 끊어도 패스키는 남는다. 잃어버린 기기의 패스키는 따로 지워야 한다
  assert.match(result, /기기를 잃어버렸다면[^<]*‘내 로그인’[^<]*패스키도 삭제하세요/);
  assert.doesNotMatch(ui.secLockdownResultHtml({ ...out, sessions: null }), /기기를 잃어버렸다면/);
  assert.match(result, /<b>듀엣<\/b> Claude 연결\(앱에서 승인\) 1, 듀엣 바로 부르기 1/);
});

test('보안 기록 · PC 연결 도구 기록도 한국어 이름과 명령·PC 이름으로 보여 준다', () => {
  const at = t0;
  const log = [
    { at, event: 'device_new', country: 'KR', detail: { host: 'DESKTOP-<1>', roles: ['duet', 'dots'], version: '0.3.0' } },
    { at, event: 'device_command', country: 'KR', detail: { type: 'disconnect', roles: ['dots'], host: 'DESKTOP-1' } },
    { at, event: 'device_command', country: 'KR', detail: { type: 'pause', roles: ['duet'], host: 'DESKTOP-1' } },
    { at, event: 'device_delete', country: 'KR', detail: { host: 'OLD-PC' } },
    { at, event: 'device_revoke', country: null, detail: { roles: ['dots'] } },
    { at, event: 'role_off', country: null, detail: { role: 'grok' } },
    { at, event: 'role_on', country: null, detail: { role: 'dots' } },
  ];
  const html = ui.secPanelHtml({ rows: [], auth: 'passkey', sessions: [], passkeys: [], log });
  for (const name of ['새 PC가 연결됨', 'PC에 보낸 명령', 'PC 목록에서 삭제', 'PC 연결을 풀어 키를 없앰', '비서 켜기', '비서 끄기']) assert.ok(html.includes(name), name);
  assert.doesNotMatch(html, />(device_(new|command|delete|revoke)|role_(on|off))</);
  assert.equal(ui.secLogDetail(log[1].detail), '연결 해제 · 닷츠 · DESKTOP-1 (PC가 밝힌 이름)');
  assert.equal(ui.secLogDetail(log[2].detail), '일시 중지 · 듀엣 · DESKTOP-1 (PC가 밝힌 이름)');
  assert.ok(html.includes('DESKTOP-&lt;1&gt; (PC가 밝힌 이름)'));
});

test('모두 끊기 · 서버(worker/lockdown.js)처럼 PC 목록·대기 명령도 지운다고 안내한다', () => {
  const confirm = ui.secLockdownConfirmHtml({ rows: [], auth: 'passkey' });
  const out = { counts: {}, roles: {}, pc: { approved: 0, waiting: 0 }, devices: 2, device_commands: 1, sessions: null, pc_command: 'irm x | iex' };
  const result = ui.secLockdownResultHtml(out);
  assert.match(confirm, /연결된 PC 목록·기다리던 명령 → PC는 다음 확인 때 멈춤/);
  assert.match(result, /<b>연결된 PC 목록<\/b> 2대 비움 · 기다리던 명령 1건 취소/);
  assert.match(result, /PC는 다음 확인 때 멈춥니다. 연결된 PC 목록과 기다리던 명령도 지웠습니다/);
  assert.doesNotMatch(result, /목록에 남은 PC/);
  assert.equal(ui.secLockdownMessage(out), '연결된 PC 2대 연결을 끊었습니다.');
  const none = ui.secLockdownResultHtml({ ...out, devices: 0, device_commands: 0 });
  assert.doesNotMatch(none, /<b>연결된 PC 목록<\/b>/);
});

test('새 연결 배지 · 최근 새 연결·새 국가를 보여 주고 확인함 이후에는 숨긴다', () => {
  const alerts = {
    connections: [
      { at: t0 - 3600, event: 'oauth_consent', country: 'KR' },
      { at: t0, event: 'pair_approve', country: 'US' },
    ],
    new_countries: ['JP'],
  };
  const badge = ui.secBadge(alerts, null, t0 + 60);
  assert.match(badge.text, /^새 PC를 연결했어요 · (오전|오후) \d{1,2}:\d{2} · 미국 · 그 밖에 2건$/);
  assert.match(ui.secBadge({ connections: [{ at: t0, event: 'key_issue' }] }, null, t0 + 60).text, /^새 연결 키를 만들었어요 · (오전|오후) \d{1,2}:\d{2}$/);
  assert.match(ui.secBadge({ connections: [{ at: t0, event: 'oauth_consent' }] }, null, t0 + 5 * day).text, /^새 앱을 연결했어요 · \d+월 \d+일 (오전|오후) \d{1,2}:\d{2}$/);
  assert.equal(badge.count, 3);
  // '확인함'을 누르면 그때까지의 알림은 숨긴다.
  assert.equal(ui.secBadge(alerts, { at: badge.latest, countries: badge.countries }, t0 + 60), null);
  // 그 뒤 새 국가만 생기면 국가 알림
  const later = ui.secBadge({ connections: alerts.connections, new_countries: ['JP', 'DE'] }, { at: badge.latest, countries: badge.countries }, t0);
  assert.equal(later.text, '새 나라에서 로그인했어요 · 독일');
  assert.equal(ui.secBadge({ connections: [], new_countries: [] }, null, t0), null);
});

test('보안 화면은 빌드된 화면 묶음에 포함되고 공통 api()만 쓴다', () => {
  const bundle = readFileSync('dist/server/index.js', 'utf8');
  assert.ok(bundle.includes('secLockdownConfirmHtml'));
  assert.ok(bundle.includes('.sec-danger-zone'));
  // 서버 호출은 공통 api() 래퍼만(재확인 자동 처리). 직접 fetch 금지.
  assert.ok(!/\bfetch\(/.test(source));
  for (const path of ['connections', 'sessions', 'passkeys', 'securitylog', 'securityalerts', 'sessionrevoke', 'passkeydelete', 'lockdown'])
    assert.ok(source.includes("api('" + path + "'"), path);
  assert.match(source, /data-action="owner-logoutall"/);
});

test('패스키 삭제 · 그 패스키로 로그인한 기기도 끊긴다고 안내하고 결과를 알려 준다', () => {
  const html = ui.secPasskeysHtml({ auth: 'passkey', passkeys: [{ id: 'a', label: 'Windows · Chrome', created: t0 }, { id: 'b', label: 'iPhone·iPad · Safari', created: t0 }] });
  assert.match(html, /그 패스키로 로그인한 기기도 끊깁니다/);
  assert.match(ui.secPasskeyDeletedMessage({ ok: true, sessions: 2 }), /기기 2곳을 끊었습니다/);
  // 끊긴 세션이 없으면(예전 로그인) 세션 목록 확인을 권한다.
  assert.match(ui.secPasskeyDeletedMessage({ ok: true, sessions: 0 }), /로그인한 기기도 확인/);
});

test('새 기기 추가 · 로그인한 채로 설정 코드 없이 휴대폰(QR)이나 이 기기를 추가한다', () => {
  const view = { auth: 'passkey', passkeys: [{ id: 'a', label: 'Windows · Chrome', created: t0 }] };
  const pc = ui.secPasskeysHtml(view, t0, false);
  assert.match(pc, /data-sec="passkey-add" data-phone="1"[^>]*>휴대폰 추가 \(QR\)</);
  assert.match(pc, /data-sec="passkey-add">이 기기 추가</);
  assert.match(pc, /설정 코드 없이/);
  // 휴대폰에서 열면 QR 단추는 숨긴다.
  assert.doesNotMatch(ui.secPasskeysHtml(view, t0, true), /data-phone="1"/);
  assert.doesNotMatch(ui.secPasskeysHtml({ auth: 'access' }, t0, false), /passkey-add/);
  // 서버 호출은 공통 api()로 한다(본인 확인 자동 처리).
  assert.ok(source.includes("api('passkeyadd'"));
});

test('패스키 이름 바꾸기 · 줄마다 단추, 지금 이 기기 표시, 입력칸(30자), 보안 기록 설명', () => {
  const view = { auth: 'passkey', passkeys: [
    { id: 'pk1', label: '이름 없는 패스키', created: t0, last_used: t0, current: true },
    { id: 'pk2', label: '휴대폰 (QR로 등록)', created: t0, last_used: null },
  ] };
  const html = ui.secPasskeysHtml(view, t0, false);
  assert.match(html, /이름 없는 패스키<\/b> <span class="sec-tag">이 기기<\/span>/);
  assert.equal((html.match(/<span class="sec-tag">이 기기<\/span>/g) || []).length, 1);
  assert.match(html, /data-sec="passkey-rename" data-id="pk1"[^>]*aria-label="이름 없는 패스키 이름 바꾸기"[^>]*>이름 바꾸기</);
  assert.match(html, /data-sec="passkey-rename" data-id="pk2"/);
  // 입력칸: 지금 이름이 들어 있고 30자까지, 저장·취소.
  const form = ui.secPasskeyRenameHtml({ id: 'pk2', label: '휴대폰 (QR로 등록)' });
  assert.match(form, /<input[^>]*class="sec-rename-input"[^>]*maxlength="30"[^>]*value="휴대폰 \(QR로 등록\)"/);
  assert.match(form, /aria-label="패스키 이름"/);
  assert.match(form, /placeholder="예: 내 갤럭시"/);
  assert.match(form, /data-sec="passkey-rename-save" data-id="pk2"[^>]*>저장</);
  assert.match(form, /data-sec="passkey-rename-cancel"[^>]*>취소</);
  // '이름 없는 패스키'는 빈칸으로 시작한다. 서버 글자는 이스케이프.
  assert.match(ui.secPasskeyRenameHtml({ id: 'pk1', label: '이름 없는 패스키' }), /value=""/);
  assert.ok(!ui.secPasskeyRenameHtml({ id: 'x', label: '"><img>' }).includes('<img>'));
  // 보안 기록: 이름 변경·추가 경로를 사람 말로.
  const log = ui.secPanelHtml({ rows: [], auth: 'passkey', sessions: [], passkeys: [], log: [
    { at: t0, event: 'passkey_rename', detail: { from: '이름 없는 패스키', to: '회사 PC' } },
    { at: t0, event: 'passkey_add', detail: { device: '휴대폰 (QR로 등록)', via: 'signed_in' } },
  ] });
  assert.match(log, /패스키 이름 변경/);
  assert.match(log, /이름 없는 패스키 → 회사 PC/);
  assert.match(log, /로그인한 기기에서 추가/);
  assert.doesNotMatch(log, /signed_in/);
  // 추가 뒤 안내: 휴대폰은 로그인하는 법과 이름 바꾸기를 알려 준다.
  assert.match(ui.secPasskeyAddedMessage({ label: '휴대폰 (QR로 등록)' }, true, 'https://ieum.example'), /휴대폰에서 https:\/\/ieum\.example\/room[\s\S]*패스키로 로그인[\s\S]*이름 바꾸기/);
  assert.match(ui.secPasskeyAddedMessage({ label: 'Windows · Chrome' }, false, 'https://ieum.example'), /Windows · Chrome 패스키를 추가했습니다/);
  assert.ok(source.includes("api('passkeyrename'"));
});

const push = runInNewContext(readFileSync('ui/push.js', 'utf8') + '\n({ pushDevicesHtml })', { Date, String });
const pauseUi = runInNewContext(readFileSync('ui/pause.js', 'utf8') + '\n({ pauseWhen, pauseUntil, pauseDialogHtml })', { Date, String, Math });
test('일시정지 창 · 재개 시각 세 가지를 실제 시각으로 보여 주고, 멈추는 것·그대로인 것·앱 예약을 알린다', () => {
  // 2026-12-22 14:20(한국 시간)
  const at = Date.UTC(2026, 11, 22, 5, 20) / 1000;
  assert.equal(pauseUi.pauseWhen(pauseUi.pauseUntil.hour(at), at), '오늘 15:20');
  assert.equal(pauseUi.pauseWhen(pauseUi.pauseUntil.morning(at), at), '내일 09:00');
  // 새벽 2시에 누르면 같은 날 아침 9시
  const dawn = Date.UTC(2026, 11, 22, 17, 0) / 1000;
  assert.equal(pauseUi.pauseWhen(pauseUi.pauseUntil.morning(dawn), dawn), '오늘 09:00');
  let html = pauseUi.pauseDialogHtml({ paused: false }, at);
  assert.deepEqual([...html.matchAll(/name="pause-until" value="(\w+)"/g)].map((m) => m[1]), ['manual', 'hour', 'morning']);
  assert.match(html, /value="manual" checked/);
  for (const t of ['오늘 15:20', '내일 09:00', '멈춥니다', '그대로', '하던 일', '예약', 'claude.ai/code/routines']) assert.ok(html.includes(t), t);
  assert.match(html, /data-pause="set"[^>]*>일시정지</);
  // 이미 멈춘 상태: 지금 다시 시작이 먼저, 시각만 바꿀 수도 있다.
  html = pauseUi.pauseDialogHtml({ paused: true, since: at - 60, until: pauseUi.pauseUntil.morning(at) }, at);
  assert.match(html, /value="morning" checked/);
  assert.match(html, /내일 09:00에 다시 시작/);
  assert.match(html, /data-pause="set"[^>]*>시각 바꾸기<[\s\S]*class="primary" data-pause="resume"[^>]*>지금 다시 시작</);
});
const usageUi = runInNewContext(readFileSync('ui/usage.js', 'utf8') + '\n({ usagePanelHtml })', { Date, String, Math, avatar: (r) => '<i data-r="' + r + '"></i>', h: (s) => String(s).replace(/</g, '&lt;') });
test('비서별 사용량 · 손볼 비서를 먼저, 네 칸으로 보여 주고 빈 확인 비율을 함께 적는다', () => {
  const row = (role, level, changes = {}) => ({ role, daily: [1, 2, 0, 0, 0, 0, 1], checks: 4, ready: 1, done: 1, idle: 0.75, waiting: 0, last_check: t0, advice: { level, text: level + ' 안내 <b>' }, ...changes });
  const html = usageUi.usagePanelHtml({ roles: [row('pickle', 'ok'), row('duet', 'quiet', { checks: 0, ready: 0, done: 0, idle: null, last_check: null }), row('muse', 'warn', { waiting: 2 }), row('dots', 'tip')] });
  assert.deepEqual([...html.matchAll(/data-usage-role="(\w+)"/g)].map((m) => m[1]), ['muse', 'dots', 'pickle', 'duet']);
  assert.equal((html.match(/<th scope="col"/g) || []).length, 4);
  assert.match(html, /할 일 없음 75%/);
  assert.match(html, /손볼 비서 2/);
  assert.match(html, /대기 2건/);
  assert.ok(!html.includes('안내 <b>'));
  assert.doesNotMatch(html, /ok 안내/); // 손볼 것이 없으면 안내 줄을 늘리지 않는다.
  assert.match(html, /<details class="fold od-more"[\s\S]*숫자 보는 법/);
});
test('알림 받는 기기 · 이름·등록 시각·끄기를 보여 주고, 휴대폰이 없으면 등록 방법을 알려 준다', () => {
  const old = { id: 'abcdefghijkl', host: 'fcm.googleapis.com', label: 'Windows', roles: ['grok'], created: t0, last_ok: t0 + 60 };
  let html = push.pushDevicesHtml([old], null);
  assert.match(html, /알림 받는 기기 1대/);
  assert.match(html, /Windows PC · Chrome 계열/);
  assert.match(html, /data-push="remove" data-id="abcdefghijkl"/);
  assert.match(html, /휴대폰은 아직 등록되지 않았습니다/);
  // 지금 보고 있는 기기는 표시만 하고, 휴대폰이 있으면 안내를 뺀다.
  const phone = { ...old, id: 'mnopqrstuvwx', label: 'Android · Chrome' };
  html = push.pushDevicesHtml([old, phone], phone);
  assert.match(html, /Android · Chrome<\/b> <span class="sec-tag">이 기기</);
  assert.equal((html.match(/data-push="remove"/g) || []).length, 1);
  assert.doesNotMatch(html, /아직 등록되지 않았습니다/);
  assert.ok(!push.pushDevicesHtml([{ ...old, label: '<img>' }], null).includes('<img>'));
  // 여러 번 거절당해 멈춘 기기는 이유와 푸는 법을 말한다. 다른 기기에서는 시험 단추가 없으니 그 기기에서 하라고 적는다.
  assert.doesNotMatch(html, /알림 멈춤/);
  phone.stopped = true;
  html = push.pushDevicesHtml([{ ...old, stopped: true }, phone], phone);
  assert.match(html, /이 기기<\/span>[^]*?알림 멈춤 · 시험 알림을 눌러 다시 켜세요/);
  assert.match(html, /알림 멈춤 · 그 기기에서 시험 알림을 누르면 다시 켜집니다/);
});
