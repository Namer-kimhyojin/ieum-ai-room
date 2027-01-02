import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { guidanceHash } from './guidance-edition.mjs';
import os from 'node:os';
import path from 'node:path';
import { roomSkills } from './room-skills.mjs';
// wrangler deploy는 이 빌드를 다시 돌린다. 그때 주소가 없으면 OAuth 연결이 모두 404가 되므로 올리기 전에 멈춘다.
// 주소를 아직 모르는 첫 배포만 IEUM_ORIGIN=first로 통과한다. wrangler는 실행 중인 명령을 WRANGLER_COMMAND로 알려 준다.
const originInput = process.env.IEUM_ORIGIN?.trim() || '';
if (!originInput && /^(deploy|versions)\b/.test(process.env.WRANGLER_COMMAND || '')) {
  console.error(`
배포를 멈췄습니다: 협업실 주소(IEUM_ORIGIN)가 없습니다. 사이트는 바뀌지 않았습니다.
주소를 deploy 명령에 함께 넣어 다시 실행하세요. 빌드할 때만 넣으면 배포 때 빠집니다.
  Bash        IEUM_ORIGIN=https://ieum.내계정.workers.dev npx wrangler deploy
  PowerShell  $env:IEUM_ORIGIN="https://ieum.내계정.workers.dev"; npx wrangler deploy
주소를 아직 모르는 첫 배포라면 IEUM_ORIGIN=first 로 한 번만 배포해 주소를 확인하세요.
`);
  process.exit(1);
}
const personal = fs.existsSync('ieum-install.json');
// ChatGPT Sites builds carry .openai/hosting.json. Cloudflare builds use wrangler.toml instead.
const sitesHosting = fs.existsSync('.openai/hosting.json');
const hosting = sitesHosting ? JSON.parse(fs.readFileSync('.openai/hosting.json', 'utf8')) : null;
if (hosting) {
  assert.equal(hosting.d1, 'DB');
  assert.equal(hosting.r2, 'BUCKET');
  assert.ok(hosting.capabilities.includes('mcp'));
} else {
  const wrangler = fs.readFileSync('wrangler.toml', 'utf8');
  assert.match(wrangler, /binding\s*=\s*"DB"/);
  assert.match(wrangler, /binding\s*=\s*"(BUCKET|FILES)"/);
}
if (personal) {
  const config = JSON.parse(fs.readFileSync('ieum-install.json', 'utf8'));
  assert.equal(config.project_id,hosting?.project_id);
  assert.equal(config.kind,'ieum-personal/v1');
  assert.equal(new URL(config.origin).origin,config.origin);
  assert.ok(fs.readFileSync('worker/oauth.js','utf8').includes("'"+config.origin+"'"));
} else {
  regenerate('scripts/package-installer.py');
}
regenerate('scripts/materials.py');
// 받아 온 소스에는 만들어 둔 파일이 이미 들어 있다. 파이썬은 원본을 고친 사람만 필요하므로, 없으면 있는 파일을 그대로 쓴다.
// 공식 Windows 파이썬에는 python3라는 이름이 없고, 파이썬이 없는 PC의 python3는 스토어만 연다.
function python() {
  for (const cmd of [['python3'], ['python'], ['py', '-3']]) {
    const r = spawnSync(cmd[0], [...cmd.slice(1), '-c', 'import sys; sys.exit(sys.version_info < (3, 9))'], { stdio: 'ignore', timeout: 30000, windowsHide: true });
    if (r.status === 0) return cmd;
  }
  return null;
}
function regenerate(script) {
  const cmd = (regenerate.python ??= python() || []);
  if (cmd.length) return execFileSync(cmd[0], [...cmd.slice(1), script], { stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1' } });
  assert.ok(!personal, 'ChatGPT Sites 설치본을 만들려면 파이썬 3.9 이상이 필요합니다.');
  console.log('파이썬이 없어 ' + script + ' 다시 만들기를 건너뜁니다 (들어 있는 파일을 씁니다).');
}
const read = (p) => fs.readFileSync(p, 'utf8');
// 협업실에서 내려받는 스킬에는 내 주소를 채운다. 주소를 모르는 빌드와 downloads/의 공개용 ZIP은 빈칸으로 둔다.
const mySkills = originInput && originInput !== 'first' && !personal ? roomSkills(JSON.parse(read('downloads/room-skills.json')), originInput) : null;
const dir = 'dist/server';
fs.mkdirSync(dir, { recursive: true });
const prompts = JSON.parse(read('ui/prompts.json'));
const guide = JSON.parse(read('shared/guide.json'));
const { version } = JSON.parse(read('package.json'));
const roleSkills = {};
const skillZips = {};
for (const role of ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok']) {
  const name = 'ieum-' + role;
  const source = read('skills/' + name + '/SKILL.md');
  const parts = /^---\nname: ([\w-]+)\ndescription: (".*")\n---\n([\s\S]+)$/.exec(source.replaceAll('\r\n', '\n'));
  assert.ok(parts && parts[1] === name, 'Invalid skill header for ' + name);
  const summary = JSON.parse(parts[2]);
  const instructions = parts[3].trim().replace(/^#{1,6} +/gm, '');
  assert.ok(summary.trim() && summary.length <= 90 && instructions, 'Invalid skill content for ' + name);
  // 지침의 번호와 바뀐 점은 지침 글에 적힌 것을 쓴다. 이음의 판이 올라도 지침이 그대로면 번호가 그대로라, 비서가 다시 읽지 않는다.
  const news = /^이번 지침에서 바뀐 점 · (\d+\.\d+\.\d+)\n\n((?:- .+\n){1,3})\n/m.exec(instructions);
  assert.ok(news, 'Missing guidance edition for ' + name);
  const revision = guidanceHash(source);
  // Authored revision time stays stable across rebuilds and independent installations.
  const meta = /^지침 개정 · (\S+)\n- 업무 · (.+)\n- 토론 · (.+)$/m.exec(instructions);
  assert.ok(meta && Number.isFinite(Date.parse(meta[1])), 'Missing automation scope for ' + name);
  roleSkills[role] = { role, name, version: news[1], revision, changes: news[2].trim().split('\n').map((x) => x.slice(2)), summary, instructions,
    updated_at: Date.parse(meta[1]) / 1000, automation: { job: meta[2], debate: meta[3] } };
  skillZips['/skills/' + name + '.zip'] = (mySkills?.[name] || fs.readFileSync('downloads/' + name + '.zip')).toString('base64');
}
const page = read('ui/index.html').replace(
  '<!-- page-description -->',
  '<meta name="description" content="' +
    guide.description.replaceAll('&', '&amp;').replaceAll('"', '&quot;') +
    '">',
);
// Public, pre-reviewed hosted Claude client metadata, retrieved from
// https://claude.ai/oauth/mcp-oauth-client-metadata . Do not trust arbitrary client URLs.
const claudeDocument = JSON.parse(read('worker/claude-client.json'));
assert.equal(claudeDocument.client_id, 'https://claude.ai/oauth/mcp-oauth-client-metadata');
assert.deepEqual(claudeDocument.redirect_uris, ['https://claude.ai/api/mcp/auth_callback']);
assert.equal(claudeDocument.client_name, 'Claude');
assert.equal(claudeDocument.token_endpoint_auth_method, 'none');
assert(
  claudeDocument.response_types.includes('code') &&
    ['authorization_code', 'refresh_token'].every((k) => claudeDocument.grant_types.includes(k)),
);
// 역량표 단일 출처: 역할 특장·결과물 담당 순위·대체 결과. 서버와 화면이 같은 표를 씁니다.
const capabilities = JSON.parse(read('shared/capabilities.json'));
{
  const roleKeys = ['pickle', 'duet', 'muse', 'dots', 'gemini', 'grok'];
  assert.deepEqual(Object.keys(capabilities.roles), roleKeys, 'capabilities.json roles');
  for (const [kind, k] of Object.entries(capabilities.kinds)) {
    assert.ok(k.label && k.chip && k.fallback && k.quality && Array.isArray(k.rank) && k.formats.length, 'capabilities.json kind ' + kind);
    assert.ok(k.rank.every((r) => roleKeys.includes(r)) && (k.rank.length || roleKeys.includes(k.fallback_role)), 'capabilities.json rank ' + kind);
    assert.ok(k.formats.every((f) => capabilities.upload.formats.includes(f)), 'capabilities.json formats ' + kind);
    for (const role of roleKeys) assert.ok(['●', '◐', '○', '?'].includes(capabilities.roles[role].outputs[kind]?.level), 'capabilities.json ' + role + '.' + kind);
  }
  for (const role of roleKeys) {
    const r = capabilities.roles[role];
    assert.ok(r.name && r.app && r.duty && r.focus && r.strengths.length === 3 && Number.isFinite(Date.parse(r.checked)), 'capabilities.json role ' + role);
  }
}
const classifier = 'const CAPABILITIES = ' + JSON.stringify(capabilities) + ';\n' + read('shared/capabilities.js') + '\n;\n' + ['mece','classify','plan','compose','documents','notice','hangul','presentation','poster','debate'].map(name=>read('shared/'+name+'.js')).join('\n;\n') + '\n';
const js =
  'const PERSONAL_INSTALL = '+JSON.stringify(personal)+';\nconst ACCESS_LOGIN = false;\n'+classifier +
  'const GUIDE = ' +
  // ChatGPT 전용 안내는 Sites 설치본에만 넣는다.
  JSON.stringify(personal ? guide : { ...guide, chatgptSite: undefined }) +
  ';\nconst PROMPTS = ' +
  JSON.stringify(prompts) +
  ';\n' +
  '\n;\n'+read('shared/brief.js')+'\n;\n'+read('shared/vault-note.js')+'\n;\n'+read('shared/course-ways.js')+'\n;\n'+read('shared/field.js')+'\n;\n'+read('shared/vault-shape.js')+'\n;\n'+['debate-files','debate-handoff','debate-report','debate','qr','easy','automation','autonomy','auto-download','live','connection-check','security','push','usage','pause','care','vault','storage','rich','content','guide','help','knowledge','results','notes','course','field','office','scene3d','stage','ask','app','pulse'].map(name=>read('ui/'+name+'.js')).join('\n;\n') + '\n;\n' + read('ui/compose.js') +
  (fs.existsSync('ui/files.js') ? '\n;\n' + read('ui/files.js') : '');
const assets = {
  '/style.css': ['text/css', read('ui/style.css')+'\n'+read('ui/compose.css')+'\n'+read('ui/debate.css')+'\n'+read('ui/debate-files.css')+'\n'+read('ui/debate-report.css')+'\n'+read('ui/debate-sources.css')+'\n'+read('ui/automation.css')+'\n'+read('ui/easy.css')+'\n'+read('ui/guide.css')+'\n'+read('ui/autonomy.css')+'\n'+read('ui/live.css')+'\n'+read('ui/security.css')+'\n'+read('ui/content.css')+'\n'+read('ui/shell.css')+'\n'+read('ui/jobs.css')+'\n'+read('ui/connect.css')+'\n'+read('ui/ops.css')+'\n'+read('ui/help.css')+'\n'+read('ui/home.css')+'\n'+read('ui/office.css')+'\n'+read('ui/course.css')+'\n'+read('ui/field.css')+'\n'+read('ui/stage.css')],
  '/app.js': ['text/javascript', js],
  '/setup.md': ['text/markdown', read('skills/ieum/references/setup.md')],
  '/push-sw.js': ['text/javascript', read('ui/push-sw.js')],
};
for (const url of ['/', '/room', '/guide', '/guide/detail', '/privacy', '/agent', '/demo']) assets[url] = ['text/html', page];
// PC connector (ieum-connect) downloads: Cloudflare serves dist/public as static assets (wrangler.toml [assets]),
// so only /downloads/* files live there and no app route is shadowed. Personal Sites installs ship no
// executables, and Sites (IEUM_AUTH unset) serves no static files: /connect.ps1 then answers with a short
// Korean error script instead of an installer.
const publicDir = 'dist/public';
fs.rmSync(publicDir, { recursive: true, force: true });
fs.mkdirSync(publicDir + '/downloads', { recursive: true });
const connectFiles = {};
let connectVersion = null;
// /connect.ps1 runs `ieum-connect.exe setup --origin <origin>`, so only an exe that has the setup wizard is
// published. An older build (no `setup`) would open a console that shows a clap error and closes at once.
// `setup --help` only prints help; it runs with a throwaway profile so no real config or keyring is touched.
function connectWizard(source) {
  if (process.platform !== 'win32') return false;
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'ieum-connect-check-'));
  try {
    const r = spawnSync(path.resolve(source), ['setup', '--help'], {
      encoding: 'utf8', timeout: 20000, windowsHide: true,
      env: { SystemRoot: process.env.SystemRoot, PATH: process.env.PATH, HOME: home, USERPROFILE: home,
        APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home },
    });
    return r.status === 0 && /--origin/.test(r.stdout || '');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}
if (!personal) {
  for (const name of ['ieum-connect.exe', 'ieum-connect-tray.exe']) {
    const source = 'daemon/target/release/' + name;
    if (!fs.existsSync(source)) continue;
    if (name === 'ieum-connect.exe' && !connectWizard(source)) {
      console.warn('Skipped ' + name + ': no `setup` wizard (rebuild daemon: cargo build --release)');
      continue;
    }
    const bytes = fs.readFileSync(source);
    // Workers static assets accept files up to 25 MiB.
    if (bytes.length > 25 * 1024 * 1024) {
      console.warn('Skipped ' + name + ': larger than 25 MiB');
      continue;
    }
    fs.writeFileSync(publicDir + '/downloads/' + name, bytes);
    connectFiles[name] = createHash('sha256').update(bytes).digest('hex');
    // 배포한 exe가 스스로 밝히는 버전(예: 'ieum-connect 0.4.0'). PC 도구의 업데이트 알림이 이 값과 비교합니다.
    if (name === 'ieum-connect.exe' && process.platform === 'win32') {
      const v = spawnSync(path.resolve(source), ['--version'], { encoding: 'utf8', timeout: 20000, windowsHide: true });
      connectVersion = (v.stdout || '').match(/(\d+\.\d+\.\d+)/)?.[1] || null;
    }
  }
  // The tray is optional; the installer needs the main executable.
  if (!connectFiles['ieum-connect.exe']) for (const name of Object.keys(connectFiles)) {
    fs.rmSync(publicDir + '/downloads/' + name);
    delete connectFiles[name];
  }
  if (connectFiles['ieum-connect.exe'])
    fs.writeFileSync(publicDir + '/downloads/ieum-connect.sha256',
      Object.entries(connectFiles).map(([name, sum]) => sum + '  ' + name + '\n').join(''));
}
const connectReady = !!connectFiles['ieum-connect.exe'];
// 이 PC에 실행 파일이 없으면(개발 환경이 없는 PC, GitHub 자동 업데이트) 협업실이 공식 배포본을 안내한다.
const connectRelease = JSON.parse(read('shared/connect-release.json'));
let result =
  'const connectRelease=' + JSON.stringify(connectRelease) + ';\n' +
  'const connectFiles=' + JSON.stringify(connectReady ? connectFiles : null) + ';\n' +
  'const connectVersion=' + JSON.stringify(connectReady ? connectVersion : null) + ';\n' +
  'const installerZip=' + JSON.stringify(personal ? null : fs.readFileSync('downloads/ieum-install.zip').toString('base64')) + ';\n' +
  'const assets=' +
  JSON.stringify(assets) +
  ';\nconst prompts=' +
  JSON.stringify(prompts) +
  ';\nconst skillZip=' +
  JSON.stringify((mySkills?.ieum || fs.readFileSync('ui/skill.zip')).toString('base64')) +
  ';\nconst roleSkills=' +
  JSON.stringify(roleSkills) +
  ';\nconst skillZips=' +
  JSON.stringify(skillZips) +
  ';\n' +
  classifier +
  read('shared/auto-docs.js')+'\n'+read('shared/report-doc.js')+'\n'+read('worker/index.js') +
  '\n' +
  read('worker/role-keys.js') + '\n' + read('worker/projects.js') + '\n' + read('worker/steps.js') + '\n' +
  read('worker/workflow.js') +
  '\n' +
  read('worker/coordination.js') +
  '\n' +
  read('worker/files.js') +
  '\n' +
  'const chatgptBoardHtml=' + JSON.stringify(read('ui/chatgpt-board.html')) + ';\nconst chatgptSite=' + JSON.stringify(guide.chatgptSite) + ';\n' +
  read('worker/chatgpt.js') +
  '\n' +
  read('worker/extract.js') +
  '\n' +
  read('worker/drive.js') + '\n' + read('worker/social.js') + '\n' + read('worker/social-x.js') + '\n' + read('worker/content.js') + '\n' + read('worker/content-stages.js') + '\n' + read('worker/content-level.js') + '\n' + read('worker/content-flow.js') + '\n' + read('worker/share.js') + '\n' + read('shared/brief.js') + '\n' + read('worker/refine.js') + '\nconst knowledgeRules=' + JSON.stringify(new Function(read('shared/vault-note.js') + ';return knowledgeDirective();')()) + ';\n' + read('shared/course-ways.js') + '\n' + read('shared/field.js') + '\n' + read('worker/course.js') + '\n' + read('worker/field.js') +
  '\n' +
  read('worker/recovery.js')+'\n'+read('worker/storage.js')+'\n'+read('worker/guidance.js')+'\n'+read('worker/live.js')+'\n'+read('worker/thread.js')+'\n'+read('worker/mcp-events.js')+'\nconst NODE_INSTALL='+JSON.stringify(read('shared/node-install.ps1'))+';\n'+read('worker/rest-poll.js')+'\n'+read('worker/automation.js')+'\n'+read('worker/automation-queue.js')+'\n'+read('worker/debate.js')+'\n'+read('worker/debate-files.js')+'\n'+read('worker/debate-delivery.js')+'\n'+read('worker/duet-debate.js')+'\n'+read('worker/bridge.js') +
  '\nconst claudeDocument=' +
  JSON.stringify(claudeDocument) +
  ';\n' +
  read('worker/oauth.js') +
  '\n' +
  read('worker/muse.js')+'\n'+read('worker/metrics.js')+'\n'+read('worker/claude-wake.js')+'\n'+read('worker/autonomy.js')+'\n'+read('worker/access-auth.js')+'\n'+read('worker/d1-bucket.js')+'\n'+read('worker/passkey.js')+'\n'+read('worker/security.js')+'\n'+read('worker/lockdown.js')+'\n'+read('worker/login-page.js')+'\n'+read('worker/connect.js')+'\n'+read('worker/rest-v2.js')+'\n'+read('worker/dots-cloud.js')+'\n'+(personal ? read('worker/line.js').replace('export class IeumLine', 'class IeumLine') : read('worker/line.js'))+'\n'+read('worker/plan.js')+'\n'+read('worker/deliverables.js')+'\n'+read('worker/devices.js')+'\n'+read('worker/runner.js')+'\n'+read('worker/autorun.js')+'\n'+read('worker/role-switch.js')+'\n'+read('worker/pause.js')+'\n'+read('worker/care.js')+'\n'+read('worker/manager.js')+'\n'+read('worker/vault.js')+'\n'+read('worker/knowledge.js')+'\n'+read('worker/maintenance.js')+'\n'+read('worker/release.js')+'\n'+read('worker/push.js')+'\n'+read('worker/usage.js')+
  '\nconst releaseVersion=' + JSON.stringify(version) + ';' +
  '\nconst dbMigrations=' + JSON.stringify(fs.readdirSync('drizzle').filter((n) => /^\d{4}_[a-z0-9_]+\.sql$/.test(n)).sort()) + ';\n';
// Cloudflare builds receive the deployed origin at build time, as install.py does for Sites installs.
const upstream = 'https://ieum.example.invalid';
const origin = originInput === 'first' ? '' : originInput;
if (origin) {
  assert(!personal, 'IEUM_ORIGIN is for Cloudflare builds, not personal Sites installs.');
  const parsed = new URL(origin);
  assert(parsed.protocol === 'https:' && parsed.origin === origin && origin !== upstream, 'IEUM_ORIGIN must be an https origin without a path.');
  result = result.replaceAll(upstream, origin);
  assert(!result.includes(upstream));
  // A Cloudflare room signs its owner in itself: the Sites login headers would be client-controlled.
  // Refuse to build one whose wrangler.toml [vars] leaves IEUM_AUTH empty or set to sites.
  const vars = /^\[vars\]\s*$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(fs.readFileSync('wrangler.toml', 'utf8'))?.[1] || '';
  const auth = /^\s*IEUM_AUTH\s*=\s*"([^"]*)"/m.exec(vars)?.[1];
  assert(['passkey', 'access'].includes(auth),
    'wrangler.toml [vars] IEUM_AUTH must be "passkey" or "access" for a Cloudflare build (found: ' + JSON.stringify(auth ?? null) + ').');
  assert.equal(result.split('const cloudflareBuild = false; // cloudflare-build').length, 2);
  result = result.replace('const cloudflareBuild = false; // cloudflare-build', 'const cloudflareBuild = true; // cloudflare-build');
  // 화면도 로그인 방식을 안다. 예: Access 협업실에는 ‘휴대폰 추가’가 없다.
  assert.equal(result.split('const ACCESS_LOGIN = false').length, 2);
  if (auth === 'access') result = result.replace('const ACCESS_LOGIN = false', 'const ACCESS_LOGIN = true');
  // App access tokens live one hour; apps keep working by refreshing (refresh tokens: at most
  // 90 days, 30 days without use). IEUM_ACCESS_SECONDS overrides the access token lifetime.
  const seconds = Number(process.env.IEUM_ACCESS_SECONDS || 3600);
  assert(Number.isInteger(seconds) && seconds >= 300, 'IEUM_ACCESS_SECONDS must be an integer >= 300.');
  assert.equal(result.split('= 3600; // access-lifetime').length, 3);
  result = result.replaceAll('= 3600; // access-lifetime', '= ' + seconds + '; // access-lifetime');
}
fs.writeFileSync(dir + '/index.js', result);
if (sitesHosting) {
  fs.mkdirSync('dist/.openai', { recursive: true });
  fs.copyFileSync('.openai/hosting.json', 'dist/.openai/hosting.json');
}
fs.cpSync('drizzle', 'dist/drizzle', { recursive: true });
assert(typeof (await import('../dist/server/index.js')).default.fetch === 'function');
console.log('Worker ' + Buffer.byteLength(result) + ' bytes');
console.log(connectReady ? 'PC connector downloads: ' + Object.keys(connectFiles).join(', ') : 'PC connector downloads: GitHub release ' + connectRelease.tag);
