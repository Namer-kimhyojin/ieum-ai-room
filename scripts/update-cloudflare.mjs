// 이미 설치된 이음(Cloudflare)을 이 폴더의 버전으로 바꾼다. 새로 받은 소스 폴더에서 실행한다.
//   node scripts/update-cloudflare.mjs check --origin https://ieum.내계정.workers.dev [--from 예전폴더] [--config 합친설정.toml]
//   node scripts/update-cloudflare.mjs apply --origin … --approved-from 1.20.0
// check는 읽기만 한다. apply는 빌드 → 되돌릴 지점 기록 → 데이터 구조 적용 → 배포 → 버전 확인 순서로 진행한다.
// 업무·토론·파일·연결·비밀값은 그대로 둔다. 데이터베이스 ID는 화면에 내보내지 않는다.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const DATABASES = ['ieum', 'ieum-files'];
const stop = (ok, text) => { if (!ok) throw Error(text); };
const order = (v) => v.split('.').map(Number);
const newer = (a, b) => { const [x, y] = [order(a), order(b)]; const i = [0, 1, 2].find((n) => x[n] !== y[n]); return i !== undefined && x[i] > y[i]; };
const lines = (toml) => toml.replaceAll('\r', '').split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
// 버전마다 달라지는 줄은 직접 바꾼 설정으로 보지 않는다.
const varies = /^(name|database_id|compatibility_date)\s*=/;

export async function update({ step, origin, version, template, sh, get, write, wait, now, approvedFrom = null, oldConfig = null, config = null }) {
  stop(['check', 'apply'].includes(step), 'check 또는 apply를 고르세요.');
  let url = null;
  try { url = new URL(origin); } catch { /* 아래에서 알린다 */ }
  stop(url?.protocol === 'https:' && url.origin === origin, '협업실 주소는 https://로 시작하고 뒤에 경로가 없어야 합니다. 예: https://ieum.내계정.workers.dev');
  const run = async (cmd, fail, env) => {
    const r = await sh(cmd, env);
    stop(r.code === 0, fail);
    return r.out;
  };
  const parsed = (text, fail) => { try { return JSON.parse(text.slice(text.search(/[[{]/))); } catch { throw Error(fail); } };

  // 1. 설정: 합친 파일이 없으면 이 버전의 기본 설정에 기존 데이터베이스를 연결한다.
  let toml = config, custom = [];
  if (config) {
    stop(!config.includes('REPLACE_WITH_'), '--config 파일의 database_id를 모두 채우세요.');
  } else {
    const listed = parsed(await run(['d1', 'list', '--json'], 'Cloudflare 로그인을 확인하세요: npx wrangler login'), '데이터베이스 목록을 읽지 못했습니다.');
    toml = template;
    for (const [name, slot] of [['ieum', 'REPLACE_WITH_D1_DATABASE_ID'], ['ieum-files', 'REPLACE_WITH_FILES_DATABASE_ID']]) {
      const found = listed.filter((d) => d.name === name);
      stop(found.length > 0, `이 Cloudflare 계정에서 데이터베이스 ${name}을 찾지 못했습니다. 설치할 때 쓴 계정으로 로그인했는지 확인하세요.`);
      stop(found.length === 1, `데이터베이스 ${name}이 여러 개입니다. 맞는 ID를 넣은 설정 파일을 --config로 주세요.`);
      stop(/^[0-9a-f-]{36}$/.test(found[0].uuid) && toml.includes(slot), '기본 설정 파일을 읽지 못했습니다. 소스를 새로 받으세요.');
      toml = toml.replace(slot, found[0].uuid);
    }
    if (oldConfig) {
      const known = new Set(lines(template));
      custom = lines(oldConfig).filter((l) => !known.has(l) && !varies.test(l));
    }
  }
  const worker = /^name\s*=\s*"([^"]+)"/m.exec(toml)?.[1];
  stop(/^[a-z0-9][a-z0-9_-]{0,62}$/i.test(worker || ''), '설정 파일의 Worker 이름(name)을 확인하세요.');
  if (!config) {
    const room = await get(origin + '/room', { redirect: 'manual' });
    stop(url.hostname.startsWith(worker + '.') && url.hostname.endsWith('.workers.dev') && (room.headers.get('location') || '').replace(origin, '').startsWith('/login'),
      '기본 설정과 다른 설치입니다(내 도메인, 다른 Worker 이름 또는 Cloudflare Access 로그인). 예전 wrangler.toml의 설정을 합친 파일을 --config로 주세요.');
  }

  // 2. 지금 버전
  const liveVersion = async () => {
    const r = await get(origin + '/connect/version', { cache: 'no-store' });
    const room = r.ok ? (await r.json().catch(() => ({}))).room : null;
    // 1.21.0까지는 버전 주소에 협업실 버전이 없어 화면 파일에서 읽는다.
    const seen = room || /"version": ?"(\d+\.\d+\.\d+)"/.exec(await (await get(origin + '/app.js', { cache: 'no-store' })).text())?.[1];
    stop(/^\d+\.\d+\.\d+$/.test(seen || ''), '지금 설치된 버전을 읽지 못했습니다. 협업실 주소를 확인하세요.');
    return seen;
  };
  const from = await liveVersion();
  stop(!newer(from, version), `지금 설치된 ${from}이 이 폴더의 ${version}보다 더 새 버전입니다. 가장 새 태그를 다시 받으세요.`);

  // 3. 이 계정의 Worker와 아직 적용하지 않은 데이터 구조. wrangler가 설정 파일을 읽으므로 먼저 쓴다.
  write('wrangler.toml', toml);
  const deployed = parsed(await run(['deployments', 'list', '--name', worker, '--json'], `이 계정에 Worker ${worker}가 없습니다. 설치할 때 쓴 계정인지 확인하세요.`), '배포 기록을 읽지 못했습니다.');
  const pendingOf = async (name) => {
    const out = await run(['d1', 'migrations', 'list', name, '--remote'], `데이터베이스 ${name}의 적용 기록을 읽지 못했습니다.`);
    const names = [...new Set(out.match(/\b\d{4}_[a-z0-9_]+\.sql\b/g) || [])];
    stop(names.length || /No migrations to apply/i.test(out), `데이터베이스 ${name}의 적용 기록을 읽지 못했습니다.`);
    return names;
  };
  const migrations = {};
  for (const name of DATABASES) migrations[name] = await pendingOf(name);
  const waiting = DATABASES.filter((name) => migrations[name].length);
  const current = from === version && !waiting.length;
  const report = { from, to: version, worker, url: origin, migrations, custom };
  if (step === 'check') return { mode: current ? 'current' : 'update-available', ...report };

  // 4. 동의한 내용 그대로일 때만 진행한다.
  stop(approvedFrom, '먼저 check 결과를 보여 주고 동의를 받으세요. 그다음 --approved-from에 지금 버전을 넣으세요.');
  stop(approvedFrom === from, `확인할 때와 버전이 다릅니다(지금 ${from}). 다시 확인하세요.`);
  if (current) return { mode: 'current', ...report };
  stop(!custom.length, '예전 설정에 직접 바꾼 줄이 있습니다. 합친 설정 파일을 --config로 주세요.');
  await run(['build'], '새 버전 빌드에 실패했습니다. 지금 사이트와 데이터는 바뀌지 않았습니다.', { IEUM_ORIGIN: origin });
  const bookmarks = {};
  for (const name of DATABASES)
    bookmarks[name] = parsed(await run(['d1', 'time-travel', 'info', name, '--json'], '되돌릴 지점을 기록하지 못했습니다. 지금 사이트와 데이터는 바뀌지 않았습니다.'), '되돌릴 지점을 읽지 못했습니다.').bookmark;
  stop(DATABASES.every((name) => bookmarks[name]), '되돌릴 지점을 기록하지 못했습니다. 지금 사이트와 데이터는 바뀌지 않았습니다.');
  const latest = [...deployed].sort((a, b) => String(a.created_on || '').localeCompare(String(b.created_on || ''))).at(-1);
  write('ieum-update.json', JSON.stringify({ at: now(), from, to: version, worker,
    previous_version_id: latest?.versions?.[0]?.version_id || null, bookmarks }, null, 2) + '\n');
  const undo = ' 되돌릴 지점은 이 폴더의 ieum-update.json에 있습니다.';
  for (const name of waiting)
    await run(['d1', 'migrations', 'apply', name, '--remote'], `데이터 구조를 적용하다 멈췄습니다(${name}). 사이트는 아직 ${from}입니다.` + undo, { CI: '1' });
  await run(['deploy', '--name', worker], `배포하다 멈췄습니다. 데이터 구조는 이미 적용됐고, 사이트는 ${from}일 수 있습니다. 같은 명령을 다시 실행하면 이어집니다.` + undo, { IEUM_ORIGIN: origin });

  // 5. 실제로 바뀌었는지 확인한다. 전 세계 반영에 잠시 걸릴 수 있다.
  let seen = null;
  for (let i = 0; i < 10 && seen !== version; i++) {
    if (i) await wait(3000);
    seen = await liveVersion();
  }
  stop(seen === version, `배포했지만 사이트가 아직 ${seen}으로 보입니다. 잠시 뒤 check로 다시 확인하세요.` + undo);
  const auth = await get(origin + '/.well-known/oauth-authorization-server');
  stop(auth.ok && (await auth.json()).issuer === origin, '새 버전은 올라갔지만 비서 연결 주소가 협업실 주소와 다릅니다. IEUM_ORIGIN을 확인하세요.' + undo);
  for (const name of DATABASES) stop(!(await pendingOf(name)).length, `적용되지 않은 데이터 구조가 남았습니다(${name}).` + undo);
  return { mode: 'updated', ...report };
}

function spawnWrangler(cmd, env = {}) {
  // npx는 Windows에서 셸로만 실행된다. 셸에 넘기는 값은 정해진 명령과 검사한 Worker 이름뿐이다.
  const line = cmd[0] === 'build' ? 'node scripts/build.mjs' : ['npx --yes wrangler', ...cmd].join(' ');
  return new Promise((done) => {
    const p = spawn(line, { shell: true, env: { ...process.env, PYTHONUTF8: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', () => done({ code: 1, out: '' }));
    p.on('close', (code) => {
      // 자세한 원인은 보여 주되 데이터베이스 ID는 가린다.
      if (code) console.error((err || out).trim().split('\n').slice(-12).join('\n').replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '<ID>'));
      done({ code, out });
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [step, ...rest] = process.argv.slice(2);
  const opt = (name) => { const i = rest.indexOf('--' + name); return i < 0 ? null : rest[i + 1]; };
  try {
    // 이 파일은 새로 받은 소스의 기본 설정이어야 한다. 다시 실행할 때를 위해 처음 상태를 따로 둔다.
    const keep = 'wrangler.release.toml';
    if (!existsSync(keep)) writeFileSync(keep, readFileSync('wrangler.toml'));
    const result = await update({
      step, origin: opt('origin'), approvedFrom: opt('approved-from'),
      version: JSON.parse(readFileSync('package.json', 'utf8')).version, template: readFileSync(keep, 'utf8'),
      oldConfig: opt('from') ? readFileSync(join(opt('from'), 'wrangler.toml'), 'utf8') : null,
      config: opt('config') ? readFileSync(opt('config'), 'utf8') : null,
      sh: spawnWrangler, get: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(20000) }),
      write: (name, body) => writeFileSync(name, body), wait: (ms) => new Promise((r) => setTimeout(r, ms)), now: () => new Date().toISOString(),
    });
    console.log(JSON.stringify(result, null, 2));
  } catch (e) {
    console.error('이음 업데이트를 멈췄습니다: ' + e.message);
    process.exitCode = 1;
  }
}
