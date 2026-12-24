// GitHub 자동 업데이트(Cloudflare 설치본). 사용자의 비공개 저장소 Actions(downloads/ieum-update.yml)가
// 공식 저장소의 가장 새 태그를 받아 이 파일을 실행한다. 실제 확인·적용은 scripts/update-cloudflare.mjs가 한다.
//   WANT=check|update  IEUM_ORIGIN=https://ieum.내계정.workers.dev  [IEUM_AUTO_MIGRATE=yes]  node scripts/github-update.mjs
// 예약 실행은 데이터 구조가 그대로이거나 새 표만 추가하는 버전을 바꾼다. 이미 있는 표를 건드리면 기다리고(오류 아님), 사람이
// Actions → 이음 자동 업데이트 → Run workflow에서 update를 고르면 바꾼다. 실제 오류만 실패로 끝내 GitHub 메일 알림을 받는다.
import { spawn } from 'node:child_process';
import { appendFileSync, readFileSync, realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const count = (found) => Object.values(found?.migrations || {}).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0);
const where = 'Actions → 이음 자동 업데이트 → Run workflow에서 ‘update’를 고르세요';

// run(step, approvedFrom): update-cloudflare.mjs의 check/apply 결과(JSON)를 돌려준다.
// 버전 뒤 '(으)로'. 끝 숫자를 읽은 소리로 고른다. 예: 1.26.1로(일), 1.26.0으로(영), 1.27.3으로(삼)
export const toVersion = (v) => v + ('036'.includes(String(v).slice(-1)) ? '으로' : '로');

// 새 표와 그 표의 색인만 만들면 true. 다른 명령이 하나라도 있거나 알아보지 못하면 false(기다린다).
export function addsTablesOnly(files) {
  const added = new Set();
  let seen = 0;
  for (const sql of files) {
    // 문자열과 설명 속의 ;나 명령에 속지 않게 먼저 비운다.
    const plain = sql.replace(/'(?:[^']|'')*'|--[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m[0] === "'" ? "''" : ' '));
    for (const line of plain.split(';').map((s) => s.trim()).filter(Boolean)) {
      const table = /^create\s+table\s+(?:if\s+not\s+exists\s+)?[`"]?(\w+)[`"]?\s*\(/i.exec(line);
      const index = /^create\s+(?:unique\s+)?index\s+(?:if\s+not\s+exists\s+)?[`"]?\w+[`"]?\s+on\s+[`"]?(\w+)[`"]?\s*\(/i.exec(line);
      if (table) added.add(table[1].toLowerCase());
      else if (!index || !added.has(index[1].toLowerCase())) return false;
      seen++;
    }
  }
  return seen > 0;
}

// 받은 소스의 데이터 구조 파일. 폴더는 wrangler.toml의 migrations_dir과 같다.
export function migrationText(database, name) {
  const folder = { ieum: 'drizzle', 'ieum-files': 'drizzle-files' }[database];
  if (!folder || !/^\d{4}_[a-z0-9_]+\.sql$/.test(name)) throw Error('알 수 없는 데이터 구조 파일입니다.');
  return readFileSync(new URL(`../${folder}/${name}`, import.meta.url), 'utf8');
}

function safeMigrations(found, read) {
  try {
    return Object.entries(found.migrations).filter(([, names]) => names.length)
      .every(([database, names]) => addsTablesOnly(names.map((name) => read(database, name))));
  } catch { return false; }
}

export async function autoUpdate({ want = 'check', scheduled = false, autoMigrate = false, run, read = migrationText }) {
  if (!['check', 'update'].includes(want)) throw Error('WANT는 check 또는 update입니다.');
  const found = await run('check');
  const n = count(found);
  const base = { from: found.from, to: found.to, migrations: n };
  if (found.mode === 'current') return { ...base, mode: 'current', text: `이미 최신 버전입니다 (${found.from}).` };
  // 직접 더한 연결은 기본 설정으로 올리면 빠진다. 예) 파일을 두는 R2
  if (found.custom?.length)
    return { ...base, mode: 'waiting', text: `새 버전 ${found.to}이 있습니다. 직접 더한 설정(${found.custom.join(', ')})이 빠지지 않도록 바꾸지 않았습니다. 설치할 때 쓴 AI에게 “이음을 최신 버전으로 업데이트해 줘”라고 맡기세요. 업무와 파일은 그대로입니다.` };
  if (want === 'check')
    return { ...base, mode: 'update-available', text: `새 버전 ${found.to}이 있습니다 (지금 ${found.from}). 데이터 구조 변경 ${n}개. 바꾸려면 ${where}.` };
  const safe = n > 0 && safeMigrations(found, read);
  if (scheduled && n && !safe && !autoMigrate)
    return { ...base, mode: 'waiting',
      text: `새 버전 ${found.to}에는 이미 있는 표를 바꾸는 내용이 있어(데이터 구조 변경 ${n}개) 자동으로 바꾸지 않았습니다. 바꾸려면 ${where}. 업무와 파일은 그대로입니다.` };
  const done = await run('apply', found.from);
  return done.mode === 'updated'
    ? { ...base, mode: 'updated', text: `${found.from}에서 ${toVersion(found.to)} 바꿨습니다.${safe ? ' 새 표만 추가했고 기존 자료는 그대로입니다.' : ''}` }
    : { ...base, mode: done.mode, text: `이미 최신 버전입니다 (${done.from || found.from}).` };
}

// Actions 실행 요약. 협업실 주소·데이터베이스 ID는 넣지 않는다.
export function summaryText(out) {
  const name = { current: '최신', 'update-available': '새 버전 있음', waiting: '승인 기다림', updated: '바꿈', failed: '멈춤' }[out.mode] || out.mode;
  return ['## 이음 자동 업데이트', '', out.text, '', '| 항목 | 값 |', '|---|---|', `| 결과 | ${name} |`,
    `| 지금 버전 | ${out.from || '—'} |`, `| 새 버전 | ${out.to || '—'} |`, `| 데이터 구조 변경 | ${out.migrations ?? 0}개 |`, ''].join('\n');
}

export function updateCloudflare(step, origin, approvedFrom) {
  const args = ['scripts/update-cloudflare.mjs', step, '--origin', origin, ...(approvedFrom ? ['--approved-from', approvedFrom] : [])];
  return new Promise((done, fail) => {
    const p = spawn(process.execPath, args, { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (d) => { out += d; });
    p.on('error', fail);
    p.on('close', (code) => {
      if (code) return fail(Error(`update-cloudflare.mjs ${step}이 멈췄습니다. 위 기록을 확인하세요.`));
      try { done(JSON.parse(out.slice(out.indexOf('{')))); } catch { fail(Error('업데이트 결과를 읽지 못했습니다.')); }
    });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const env = process.env;
  const report = (out) => {
    console.log(out.text);
    if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summaryText(out));
  };
  try {
    if (!env.IEUM_ORIGIN) throw Error('저장소 비밀값 IEUM_ORIGIN(협업실 주소)을 넣으세요. 예: https://ieum.내계정.workers.dev');
    for (const name of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'])
      if (env.GITHUB_ACTIONS && !env[name]) throw Error(`저장소 비밀값 ${name}을 넣으세요.`);
    report(await autoUpdate({
      want: env.WANT || 'check',
      scheduled: env.GITHUB_EVENT_NAME === 'schedule',
      autoMigrate: String(env.IEUM_AUTO_MIGRATE || '').toLowerCase() === 'yes',
      run: (step, approvedFrom) => updateCloudflare(step, env.IEUM_ORIGIN.trim(), approvedFrom),
    }));
  } catch (e) {
    report({ mode: 'failed', text: '이음 자동 업데이트를 멈췄습니다: ' + e.message });
    process.exitCode = 1;
  }
}
