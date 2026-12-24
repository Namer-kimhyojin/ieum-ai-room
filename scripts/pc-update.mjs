// 이음 협업실 자동 업데이트(내 Windows PC). 설치 파일에서 ‘저절로 바꾸기’를 고른 사람만 켜진다.
//   node scripts/pc-update.mjs on --origin https://ieum.내계정.workers.dev   켜기
//   node scripts/pc-update.mjs off | status | undo                            끄기 · 지금 상태 · 앞 버전으로 되돌리기
// 하루 한 번(작업 스케줄러 ‘ieum-update’) 새 버전이 있는지 보고, 나온 지 하루가 지나면 이 PC의 Cloudflare 로그인으로 바꾼다.
// 예약이 실행하는 것은 내 폴더의 사본(…\ieum\auto-update.mjs)이라 이 파일은 다른 파일 없이 혼자 돌아야 한다.
// 실제로 바꾸는 일은 새로 받은 폴더의 이 파일(apply)이 한다. 토큰과 비밀값은 읽거나 남기지 않는다.
import { spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve, win32 } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';

const TASK = 'ieum-update', WORKER = 'ieum', hour = 3600e3;
const releaseFile = 'https://namer-kimhyojin.github.io/ieum-ai-room/version.json';
const sourceOf = (v) => `https://github.com/Namer-kimhyojin/ieum-ai-room/archive/refs/tags/v${v}.zip`;
const isVersion = (v) => /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v || '');
const newer = (a, b) => { const [x, y] = [a, b].map((v) => v.split('.').map(Number)); const i = [0, 1, 2].find((n) => x[n] !== y[n]); return i !== undefined && x[i] > y[i]; };
const to = (v) => v + ('036'.includes(v.slice(-1)) ? '으로' : '로');
const again = '이음 설치 파일을 다시 열어 주세요.';
// 1.33.0까지는 새 표(ieum_role_key)를 모른다
const knowsKeys = (v) => newer(v, '1.33.0');

// 하루 한 번 하는 일. 바꾸지 않은 까닭은 state.text에 남기고, 사람이 할 일이 있을 때만 알린다.
export async function daily(d) {
  const note = d.load();
  if (!note?.auto || !note.done || !note.origin) return { mode: 'off' };
  const state = { ...d.state() };
  const end = (mode, text, more = {}) => { Object.assign(state, { at: d.now(), mode, text }); d.keep(state); return { mode, text, ...more }; };
  // 같은 일은 한 번만 알린다
  const tell = async (key, text) => { if (state.told !== key) { state.told = key; await d.tell(text); } };
  // 로그인이 다시 된 것을 보면, 다음에 또 끊길 때 새로 알린다
  const signed = () => { state.login = 0; if (state.told === 'login') state.told = null; };
  let live, latest;
  try { live = await d.roomVersion(); latest = await d.latest(); } catch { return end('offline', '인터넷이나 협업실에 연결하지 못했습니다. 내일 다시 봅니다.'); }
  if (!newer(latest, live)) { state.seen = null; signed(); return end('current', `이미 새 버전입니다 (${live}).`); }
  if (state.skip?.includes(latest)) return end('skipped', `되돌린 버전(${latest})은 건너뜁니다. 그다음 버전부터 다시 바꿉니다.`);
  // 나온 지 하루가 지난 버전만 올린다. 문제가 있어 그날 다시 나온 버전은 건너뛰게 된다.
  if (state.seen?.version !== latest) state.seen = { version: latest, at: d.now() };
  if (d.now() - state.seen.at < 20 * hour) return end('tomorrow', `새 버전(${latest})을 찾았습니다. 하루 지켜본 뒤 바꿉니다.`);
  if (state.waiting === latest) return end('waiting', state.text);
  if (!await d.signedIn()) {
    state.login = (state.login || 0) + 1;
    if (state.login > 1) await tell('login', 'Cloudflare 로그인이 끝나 이음 자동 업데이트가 쉬고 있습니다. ' + again);
    return end('login', 'Cloudflare 로그인이 끝났습니다. ' + again);
  }
  signed();
  let r;
  try {
    const dir = await d.download(latest);
    state.made = [...new Set([...(state.made || []), latest])];
    r = await d.applyIn(dir, note);
    if (r.mode === 'updated') {
      // 협업실은 이미 바뀌었다. 파일 정리가 안 되어도(다른 창이 쓰는 중) 바꾼 것으로 적는다
      await d.adopt(dir).catch(() => {});
      while (state.made.length > 2) await d.drop(state.made.shift()).catch(() => {});
    }
  } catch (e) {
    state.fails = (state.fails || 0) + 1;
    if (state.fails > 2) await tell('failed ' + latest, `이음을 ${to(latest)} 바꾸지 못했습니다. 협업실은 그대로입니다. ` + again);
    return end('failed', `바꾸다 멈췄습니다: ${e.message}`);
  }
  state.fails = 0;
  if (r.mode === 'updated') {
    Object.assign(state, { seen: null, previous: r.previous ? { id: r.previous, from: r.from, to: r.to } : null });
    d.save({ ...d.load(), version: r.to });
    await tell('updated ' + r.to, `이음을 ${to(r.to)} 바꿨습니다. 업무와 연결은 그대로입니다.`);
  } else if (r.mode === 'undone') {
    state.skip = [...(state.skip || []), latest].slice(-5);
    await tell('undone ' + latest, `새 버전(${latest})이 제대로 열리지 않아 ${to(r.from)} 되돌렸습니다. 다음 버전이 나오면 다시 바꿉니다.`);
  } else if (r.mode === 'waiting') {
    state.waiting = latest;
    await tell('waiting ' + latest, `새 버전(${latest})은 직접 확인하고 바꿔야 합니다. ` + again);
  }
  return end(r.mode, r.text, { from: r.from, to: r.to });
}

// 새로 받은 폴더에서: 확인 → 바꾸기 → 열리는지 보기 → 안 열리면 앞 버전으로
export async function apply({ version, run, read, record, healthy, current, rollback, wait }) {
  const { autoUpdate } = await import('./github-update.mjs');
  const works = async () => {
    for (let i = 0; i < 8; i++) {
      if (i) await wait(5000);
      if (await healthy().catch(() => false)) return true;
    }
    return false;
  };
  let r, broken = null;
  try { r = await autoUpdate({ want: 'update', scheduled: true, run, read }); } catch (e) { broken = e; }
  const made = record();
  const mine = made?.to === version && made.previous_version_id ? made : null;
  if (!broken && r.mode !== 'updated') return r;
  // 올리기 전에 멈췄으면 사이트는 그대로다
  if (broken && !(mine && (await current()) !== mine.previous_version_id)) throw broken;
  if (await works()) return { mode: 'updated', from: mine?.from || r.from, to: version, previous: mine?.previous_version_id || null, text: r?.text || `${to(version)} 바꿨습니다.` };
  if (!mine) throw broken || Error('바꾼 뒤 협업실이 열리지 않습니다.');
  // 끊겨서 올라간 적이 없으면(지금도 앞 버전이면) 되돌릴 것이 없다. 다음 날 다시 한다
  if (broken && (await current()) === mine.previous_version_id) throw broken;
  await rollback(mine.previous_version_id);
  return { mode: 'undone', from: mine.from, to: version, text: `새 버전(${version})이 열리지 않아 ${to(mine.from)} 되돌렸습니다.` };
}

export async function turnOn({ load, save, adopt, schedule }) {
  await adopt();
  await schedule(true);
  save({ ...load(), auto: true });
}
export async function turnOff({ load, save, schedule }) {
  await schedule(false);
  save({ ...load(), auto: false });
}

// 새 표에만 있는 키를 1.33.0이 보는 자리로 옮기고 새 표를 비운다. 비워야 앞 버전에서 ‘모두 끊기’·‘해제’한 키가 다음 업데이트 때 살아나지 않는다.
// 앱과 PC가 같은 비서를 쓰면 자리가 하나뿐이라, 이미 그 자리에 있는 키만 남는다.
export const KEYS_BACK = [
  `INSERT INTO ieum_link(owner,role,mcp_hash,mcp_issued,mcp_seen,mcp_grace) SELECT owner,role,digest,issued_at,seen,grace FROM ieum_role_key WHERE kind='mcp' AND retired_at IS NULL`
  + ' ON CONFLICT(owner,role) DO UPDATE SET mcp_hash=excluded.mcp_hash,mcp_issued=excluded.mcp_issued,mcp_seen=excluded.mcp_seen,mcp_grace=excluded.mcp_grace WHERE ieum_link.mcp_hash IS NULL;',
  'INSERT INTO ieum_rest_poll(owner,role,digest,revision,issued_at,last_test,last_poll,previous_poll,polls,last_ready,grace)'
  + ` SELECT owner,role,digest,revision,issued_at,last_test,last_poll,previous_poll,polls,last_ready,grace FROM ieum_role_key WHERE kind='rest' AND retired_at IS NULL ON CONFLICT(owner,role) DO NOTHING;`,
  'DELETE FROM ieum_role_key;',
].join(' ');
export const backNote = (v) => (knowsKeys(v) ? '' : ' 한 비서를 PC와 앱에 함께 연결했다면 한쪽은 다시 연결해야 할 수 있습니다.');

export async function undo({ state, keep, roomVersion, rollback, keysBack }) {
  const s = state(), was = s.previous;
  if (!was || (await roomVersion()) !== was.to) throw Error('되돌릴 앞 버전이 없습니다.');
  if (!knowsKeys(was.from)) await keysBack();
  // 키를 옮긴 뒤라 되돌리지 못했어도 한쪽 키는 빠졌을 수 있다
  await rollback(was.id).catch((e) => { throw Error(e.message + backNote(was.from)); });
  keep({ ...s, previous: null, seen: null, skip: [...(s.skip || []), was.to].slice(-5) });
  return { from: was.to, to: was.from };
}

const xmlText = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const taskXml = (node, script) => `<?xml version="1.0"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
<RegistrationInfo><Description>이음 협업실에 새 버전이 있는지 하루 한 번 보고 바꿉니다. 끄려면 이음 설치 파일을 다시 여세요.</Description></RegistrationInfo>
<Triggers><CalendarTrigger><StartBoundary>2026-01-01T12:20:00</StartBoundary><RandomDelay>PT1H</RandomDelay><ScheduleByDay><DaysInterval>1</DaysInterval></ScheduleByDay></CalendarTrigger></Triggers>
<Principals><Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal></Principals>
<Settings><MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy><DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries><StopIfGoingOnBatteries>false</StopIfGoingOnBatteries><StartWhenAvailable>true</StartWhenAvailable><RunOnlyIfNetworkAvailable>true</RunOnlyIfNetworkAvailable><ExecutionTimeLimit>PT1H</ExecutionTimeLimit></Settings>
<Actions Context="Author"><Exec><Command>%SystemRoot%\\System32\\conhost.exe</Command>
<Arguments>--headless ${xmlText(`"${node}" "${script}" daily`)}</Arguments></Exec></Actions>
</Task>
`;

// ── 여기부터는 실제 PC에서 쓰는 손발 ──

// 이 Node.js 옆의 npx를 쓰게 한다. PATH와 Path가 함께 있으면 Windows가 엉뚱한 것을 고르므로 하나만 남긴다
export function childEnv(base, more = {}, node = process.execPath) {
  const path = Object.entries(base).find(([k]) => k.toLowerCase() === 'path')?.[1];
  return { ...Object.fromEntries(Object.entries(base).filter(([k]) => k.toLowerCase() !== 'path')), ...more, Path: [win32.dirname(node), path].filter(Boolean).join(';') };
}

// 설치 파일(scripts/install-guide.mjs)이 쓰는 폴더: %USERPROFILE%\ieum
export function onThisPc(root = join(homedir(), 'ieum'), self = import.meta.filename) {
  const at = (name) => join(root, name);
  const json = (name) => { try { return JSON.parse(readFileSync(at(name), 'utf8')); } catch { return null; } };
  const put = (name, o) => { mkdirSync(root, { recursive: true }); writeFileSync(at(name), JSON.stringify(o, null, 2) + '\n', { mode: 0o600 }); };
  const load = () => json('ieum-room.json');
  const get = (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(20000) });
  // 계정 번호·데이터베이스 번호는 기록에 남기지 않는다
  const mask = (s) => s.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b[0-9a-f]{32,}\b/g, '<ID>');
  const log = (text) => {
    if (existsSync(at('auto-update.log')) && statSync(at('auto-update.log')).size > 200e3) renameSync(at('auto-update.log'), at('auto-update.old.log'));
    appendFileSync(at('auto-update.log'), `${new Date().toLocaleString('ko-KR')} ${mask(text)}\n`);
  };
  const sh = (line, { cwd = root, env = {}, shell = true, args = [] } = {}) => new Promise((done) => {
    mkdirSync(root, { recursive: true });
    const account = load()?.account;
    const p = spawn(line, args, { shell, cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv(process.env, { PYTHONUTF8: '1', CI: '1',
      WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', npm_config_yes: 'true', npm_config_update_notifier: 'false',
      ...(account ? { CLOUDFLARE_ACCOUNT_ID: account } : {}), ...env }) });
    let out = '', err = '';
    p.stdout.on('data', (x) => { out += x; });
    p.stderr.on('data', (x) => { err += x; });
    p.on('error', (e) => done({ code: 1, out, err: e.message }));
    p.on('close', (code) => done({ code, out, err }));
  });
  const wrangler = (args, cwd) => sh('npx --yes wrangler@4 ' + args, { cwd });
  const powershell = (script, env) => sh('powershell.exe', { shell: false, args: ['-NoProfile', '-NonInteractive', '-Command', script], env });
  const roomVersion = async () => {
    const r = await get(load().origin + '/connect/version', { cache: 'no-store' });
    const v = r.ok ? (await r.json()).room : null;
    if (!isVersion(v)) throw Error('협업실 버전을 읽지 못했습니다.');
    return v;
  };
  const rollback = async (id) => {
    if (!/^[\w-]{1,64}$/.test(id)) throw Error('앞 버전 번호가 이상합니다.');
    const r = await wrangler(`rollback ${id} --name ${WORKER} --yes --message ieum-undo`);
    if (r.code) { log('되돌리기 실패 ' + r.err.slice(-800)); throw Error('앞 버전으로 되돌리지 못했습니다. 잠시 뒤 다시 하세요.'); }
  };
  const keysBack = async () => {
    const r = await wrangler(`d1 execute ${WORKER} --remote --yes --command "${KEYS_BACK}"`);
    if (r.code) { log('연결 키 옮기기 실패 ' + r.err.slice(-800)); throw Error('되돌리기 전에 연결 키를 옮기지 못했습니다. 협업실은 그대로입니다. 잠시 뒤 다시 하세요.'); }
  };
  return {
    load, save: (o) => put('ieum-room.json', o), state: () => json('auto-update.json') || {}, keep: (o) => put('auto-update.json', o), now: () => Date.now(),
    log, sh, wrangler, roomVersion, rollback, keysBack,
    latest: async () => {
      const r = await get(releaseFile, { cache: 'no-store' });
      const v = r.ok ? (await r.json()).version : null;
      if (!isVersion(v)) throw Error('새 버전 정보를 읽지 못했습니다.');
      return v;
    },
    signedIn: async () => { const r = await wrangler('whoami --json'); try { return r.code === 0 && JSON.parse(r.out.slice(r.out.indexOf('{'))).loggedIn === true; } catch { return false; } },
    // 설치 파일과 같은 자리에 같은 방법으로 받는다
    download: async (v) => {
      const dir = at(v), work = at('new-' + v);
      if (existsSync(join(dir, 'scripts', 'pc-update.mjs'))) return dir;
      if (existsSync(dir)) throw Error('같은 이름의 다른 폴더가 있습니다: ' + dir);
      rmSync(work, { recursive: true, force: true });
      mkdirSync(work, { recursive: true });
      try {
        const r = await fetch(sourceOf(v), { signal: AbortSignal.timeout(300e3) });
        if (!r.ok) throw Error('새 버전을 내려받지 못했습니다.');
        await pipeline(Readable.fromWeb(r.body), createWriteStream(join(work, 'source.zip')));
        const t = await sh(join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), { shell: false, args: ['-xf', 'source.zip'], cwd: work });
        const fresh = join(work, 'ieum-ai-room-' + v);
        if (t.code || !existsSync(join(fresh, 'scripts', 'pc-update.mjs')) || JSON.parse(readFileSync(join(fresh, 'package.json'), 'utf8')).version !== v) throw Error('내려받은 파일이 온전하지 않습니다.');
        renameSync(fresh, dir);
      } finally { rmSync(work, { recursive: true, force: true }); }
      return dir;
    },
    applyIn: async (dir, room) => {
      const r = await sh(process.execPath, { shell: false, args: ['scripts/pc-update.mjs', 'apply', '--origin', room.origin], cwd: dir });
      if (r.err.trim()) log(r.err.trim().slice(-2000));
      const answer = r.out.trim().split('\n').at(-1);
      if (r.code) throw Error((/멈췄습니다: (.*)/.exec(r.err)?.[1] || '알 수 없는 까닭').slice(0, 300));
      return JSON.parse(answer);
    },
    adopt: async (dir) => { mkdirSync(root, { recursive: true }); const from = dir ? join(dir, 'scripts', 'pc-update.mjs') : self; if (resolve(from) !== at('auto-update.mjs')) copyFileSync(from, at('auto-update.mjs')); },
    drop: async (v) => { if (isVersion(v)) rmSync(at(v), { recursive: true, force: true }); },
    schedule: async (on) => {
      if (process.platform !== 'win32') throw Error('Windows에서만 됩니다. 맥은 설명서의 ‘GitHub로 자동 업데이트하기’를 쓰세요.');
      const xml = at('auto-update.xml');
      if (on) writeFileSync(xml, taskXml(process.execPath, at('auto-update.mjs')));
      const r = await powershell(`$s=New-Object -ComObject Schedule.Service;$s.Connect();$f=$s.GetFolder('\\');` + (on
        ? `$null=$f.RegisterTask('${TASK}',[IO.File]::ReadAllText($env:IEUM_TASK),6,$null,$null,3)`
        : `if(@($f.GetTasks(1)|Where-Object{$_.Name -eq '${TASK}'}).Count){$f.DeleteTask('${TASK}',0)}`), { IEUM_TASK: xml });
      if (on) rmSync(xml, { force: true });
      if (r.code) throw Error('이 PC에서 예약을 바꾸지 못했습니다. 회사·학교 PC는 막혀 있을 수 있습니다.');
    },
    // Windows 알림(오른쪽 아래). 뜨지 않는 PC도 있으므로 실패해도 넘어간다
    tell: async (text) => {
      log('알림 ' + text);
      await powershell(`Add-Type -AssemblyName System.Windows.Forms,System.Drawing;$n=New-Object System.Windows.Forms.NotifyIcon;$n.Icon=[Drawing.SystemIcons]::Information;$n.Visible=$true;
        $n.ShowBalloonTip(15000,'이음 협업실',$env:IEUM_TEXT,'Info');Start-Sleep -Seconds 16;$n.Dispose()`, { IEUM_TEXT: text });
    },
  };
}

// 쓸 Cloudflare 계정. 답이 비었거나 로그인이 끊겼으면 계정 목록이 없다
export function accountFrom(out, chosen) {
  let me = {};
  try { me = JSON.parse(out.slice(out.indexOf('{'))); } catch { }
  const accounts = me.accounts || [];
  // 계정 목록을 볼 권한이 없는 토큰은 로그인돼 있어도 목록이 비어 있다. 그때는 적어 준 번호를 쓴다
  if (!accounts.length && !(chosen && me.loggedIn)) throw Error('Cloudflare 로그인이 필요합니다. npx wrangler login을 먼저 실행하세요.');
  if (!chosen && accounts.length > 1) throw Error('Cloudflare 계정이 여러 개입니다. 쓸 계정의 번호를 CLOUDFLARE_ACCOUNT_ID에 넣고 다시 하세요.');
  return chosen || accounts[0].id;
}

// 새로 받은 폴더에서 실제 도구로 바꾸기
async function applyHere(origin) {
  const { updateCloudflare } = await import('./github-update.mjs');
  const pcs = onThisPc(resolve('..')); // 여기는 새 버전 폴더다. 기록은 바로 위에 있다
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const get = (path, init) => fetch(origin + path, { cache: 'no-store', ...init, signal: AbortSignal.timeout(15000) });
  return apply({
    version, run: (step, from) => updateCloudflare(step, origin, from),
    record: () => { try { return JSON.parse(readFileSync('ieum-update.json', 'utf8')); } catch { return null; } },
    healthy: async () => {
      const [v, page, app, auth, login] = await Promise.all([get('/connect/version').then((r) => r.json()), get('/room', { redirect: 'manual' }), get('/app.js'),
        get('/.well-known/oauth-authorization-server').then((r) => r.json()),
        get('/auth/status', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' })]);
      return v.room === version && page.status < 400 && app.status === 200 && auth.issuer === origin && login.status === 200;
    },
    current: async () => {
      const r = await pcs.wrangler(`deployments list --name ${WORKER} --json`, process.cwd());
      if (r.code) return null;
      return JSON.parse(r.out.slice(r.out.indexOf('['))).sort((a, b) => String(a.created_on).localeCompare(String(b.created_on))).at(-1)?.versions?.[0]?.version_id || null;
    },
    rollback: pcs.rollback, wait: (ms) => new Promise((r) => setTimeout(r, ms)),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [step, ...rest] = process.argv.slice(2);
  const given = rest[rest.indexOf('--origin') + 1];
  const own = basename(import.meta.filename) === 'pc-update.mjs'; // 예약이 부르는 사본은 auto-update.mjs다
  // 설치 파일은 기록을 설치 폴더의 바로 위에 둔다. 그 기록이 있으면 그 폴더를, 예약이 부른 사본이면 자기가 놓인 폴더를 본다
  const beside = own ? resolve(import.meta.dirname, '..', '..') : import.meta.dirname;
  const pc = () => (own && !existsSync(join(beside, 'ieum-room.json')) ? onThisPc() : onThisPc(beside));
  try {
    if (step === 'apply') {
      if (own) process.chdir(resolve(import.meta.dirname, '..'));
      console.log(JSON.stringify(await applyHere(new URL(given).origin)));
    } else if (step === 'daily') {
      const d = pc(), r = await daily(d);
      if (r.mode !== 'off') d.log(`${r.mode} ${r.text}`);
    } else if (step === 'on') {
      const d = pc();
      if (rest.includes('--origin')) {
        const w = await d.wrangler('whoami --json');
        d.save({ ...d.load(), account: accountFrom(w.out, process.env.CLOUDFLARE_ACCOUNT_ID), origin: new URL(given).origin, done: true });
      }
      if (!d.load()?.done) throw Error('--origin 뒤에 협업실 주소를 넣으세요. 예: --origin https://ieum.내계정.workers.dev');
      await d.roomVersion();
      await turnOn(d);
      console.log('자동 업데이트를 켰습니다. 이 PC가 켜져 있는 날 하루 한 번 확인합니다.');
    } else if (step === 'off') { await turnOff(pc()); console.log('자동 업데이트를 껐습니다.'); }
    else if (step === 'undo') { const r = await undo(pc()); console.log(`${r.from}에서 ${to(r.to)} 되돌렸습니다. 업무와 파일은 그대로입니다.${backNote(r.to)}`); }
    else if (step === 'status') { const d = pc(), s = d.state(); console.log(JSON.stringify({ auto: !!d.load()?.auto, mode: s.mode || null, text: s.text || null, at: s.at ? new Date(s.at).toISOString() : null, undo: s.previous?.from || null }, null, 2)); }
    else throw Error('on, off, status, undo 가운데 하나를 고르세요.');
  } catch (e) {
    console.error('이음 자동 업데이트를 멈췄습니다: ' + e.message);
    process.exitCode = 1;
  }
}
