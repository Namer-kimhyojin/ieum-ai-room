// 내 PC 자동 업데이트(설치 파일에서 ‘예’를 고른 사람만). 네트워크·wrangler·작업 스케줄러는 대역을 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { accountFrom, apply, backNote, childEnv, daily, onThisPc, taskXml, turnOff, turnOn, undo } from '../scripts/pc-update.mjs';

const origin = 'https://ieum.hong.workers.dev';
const hour = 3600e3;
const windows = { skip: process.platform !== 'win32' };
const folder = (t) => { const dir = mkdtempSync(join(tmpdir(), 'ieum-pc-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };

function pc({ note = { account: 'acc-1', origin, done: true, auto: true }, live = '1.34.0', latest = '1.35.0', signedIn = true, state = {}, result = null, stuck = false } = {}) {
  const f = { note, state, now: Date.parse('2026-12-25T03:20:00Z'), log: [], told: [], live, latest, signedIn,
    result: result || (() => { f.live = f.latest; return { mode: 'updated', from: '1.34.0', to: f.latest, text: '바꿨습니다', previous: 'ver-old' }; }) };
  f.go = () => daily({
    load: () => f.note, save: (n) => { f.note = n; }, state: () => structuredClone(f.state), keep: (s) => { f.state = structuredClone(s); }, now: () => f.now,
    roomVersion: async () => { if (!f.live) throw Error('끊김'); return f.live; },
    latest: async () => { if (!f.latest) throw Error('끊김'); return f.latest; },
    signedIn: async () => f.signedIn,
    download: async (v) => { f.log.push('받기 ' + v); return 'C:/ieum/' + v; },
    applyIn: async (dir, room) => { f.log.push('바꾸기 ' + dir + ' ' + room.origin + ' ' + room.account); return f.result(); },
    adopt: async (dir) => { f.log.push('다음 실행 파일 ' + dir); if (stuck) throw Error('EBUSY'); }, drop: async (v) => { f.log.push('지우기 ' + v); if (stuck) throw Error('EBUSY'); },
    tell: async (text) => { f.told.push(text); },
  });
  f.later = (h) => { f.now += h * hour; return f.go(); };
  return f;
}

test('PC 자동 업데이트 · 켜지 않았으면 아무것도 묻지도 받지도 않는다', async () => {
  for (const note of [null, { account: 'a', origin, done: true }, { account: 'a', origin, done: true, auto: false }, { account: 'a', origin, done: false, auto: true }]) {
    const f = pc({ note });
    assert.equal((await f.go()).mode, 'off');
    assert.deepEqual([f.log, f.told], [[], []]);
  }
});

test('PC 자동 업데이트 · 새 버전을 처음 본 날은 기다리고 다음 날 바꾼다', async () => {
  const f = pc();
  assert.equal((await f.go()).mode, 'tomorrow');
  assert.deepEqual(f.log, []);
  assert.equal((await f.later(3)).mode, 'tomorrow', '같은 날 다시 켜져도 기다린다');
  assert.equal((await f.later(20)).mode, 'updated');
  assert.deepEqual(f.log, ['받기 1.35.0', '바꾸기 C:/ieum/1.35.0 ' + origin + ' acc-1', '다음 실행 파일 C:/ieum/1.35.0']);
  assert.match(f.told[0], /1\.35\.0으로 바꿨습니다/);
  assert.equal(f.note.version, '1.35.0');
  assert.deepEqual(f.state.previous, { id: 'ver-old', from: '1.34.0', to: '1.35.0' });
  assert.equal((await f.later(24)).mode, 'current');
  assert.equal(f.told.length, 1, '바꾼 날에만 알린다');
});

test('PC 자동 업데이트 · 기다리는 사이 더 새 버전이 나오면 그 버전부터 다시 하루를 센다', async () => {
  const f = pc();
  await f.go();
  f.latest = '1.35.1';
  assert.equal((await f.later(24)).mode, 'tomorrow');
  assert.equal((await f.later(24)).to, '1.35.1');
  assert.ok(!f.log.some((x) => x.includes('1.35.0')), '문제가 있어 바로 고친 버전은 건너뛴다');
  // 배포한 쪽이 새 버전을 거둬들이면 그대로 둔다
  const g = pc();
  await g.go();
  g.latest = '1.34.0';
  assert.equal((await g.later(24)).mode, 'current');
  assert.deepEqual(g.log, []);
});

test('PC 자동 업데이트 · 인터넷이 안 되면 조용히 내일 다시 본다', async () => {
  for (const gone of [{ live: null }, { latest: null }]) {
    const f = pc(gone);
    assert.equal((await f.go()).mode, 'offline');
    assert.deepEqual([f.log, f.told], [[], []]);
  }
});

test('PC 자동 업데이트 · Cloudflare 로그인이 끝났으면 이틀째에 한 번만 알리고 바꾸지 않는다', async () => {
  const f = pc({ signedIn: false, state: { seen: { version: '1.35.0', at: 0 } } });
  assert.equal((await f.go()).mode, 'login');
  assert.deepEqual(f.told, [], '하루 실패는 잠깐일 수 있다');
  await f.later(24);
  assert.match(f.told[0], /로그인.*설치 파일을 다시/);
  await f.later(24);
  await f.later(24);
  assert.equal(f.told.length, 1);
  assert.deepEqual(f.log, []);
  // 다시 로그인하면 이어서 바꾼다
  f.signedIn = true;
  assert.equal((await f.later(24)).mode, 'updated');
});

test('PC 자동 업데이트 · 로그인 알림을 받고 직접 바꾼 사람도 다음에 또 끊기면 다시 알린다', async () => {
  const f = pc({ signedIn: false, state: { seen: { version: '1.35.0', at: 0 } } });
  await f.go(); await f.later(24); await f.later(24);
  assert.equal(f.told.length, 1);
  // 알림대로 설치 파일을 열어 로그인하고 직접 바꿨다
  f.live = '1.35.0';
  assert.equal((await f.later(24)).mode, 'current');
  f.latest = '1.36.0';
  assert.equal((await f.later(24)).mode, 'tomorrow');
  assert.equal((await f.later(24)).mode, 'login');
  assert.equal(f.told.length, 1, '첫날은 잠깐일 수 있어 알리지 않는다');
  await f.later(24); await f.later(24);
  assert.equal(f.told.length, 2);
  assert.match(f.told[1], /로그인.*설치 파일을 다시/);
  // 로그인만 다시 했고 그날 바꾸지는 못했어도, 또 끊기면 다시 알린다
  const g = pc({ signedIn: false, state: { seen: { version: '1.35.0', at: 0 } }, result: () => { throw Error('끊김'); } });
  await g.go(); await g.later(24);
  g.signedIn = true;
  assert.equal((await g.later(24)).mode, 'failed');
  g.signedIn = false;
  await g.later(24); await g.later(24);
  assert.equal(g.told.length, 2);
});

test('PC 자동 업데이트 · 사람이 봐야 하는 버전은 바꾸지 않고 한 번만 알린다', async () => {
  const f = pc({ state: { seen: { version: '1.35.0', at: 0 } }, result: () => ({ mode: 'waiting', from: '1.34.0', to: '1.35.0', text: '기다립니다' }) });
  assert.equal((await f.go()).mode, 'waiting');
  await f.later(24);
  assert.equal(f.told.length, 1);
  assert.match(f.told[0], /1\.35\.0.*설치 파일/s);
  assert.equal(f.log.filter((x) => x.startsWith('받기')).length, 1, '같은 버전을 날마다 다시 받지 않는다');
});

test('PC 자동 업데이트 · 열리지 않아 되돌린 버전은 다시 올리지 않고, 그다음 버전부터 이어 간다', async () => {
  const f = pc({ state: { seen: { version: '1.35.0', at: 0 } }, result: () => ({ mode: 'undone', from: '1.34.0', to: '1.35.0', text: '되돌렸습니다' }) });
  assert.equal((await f.go()).mode, 'undone');
  assert.match(f.told[0], /1\.34\.0으로 되돌렸습니다/);
  f.log.length = 0;
  assert.equal((await f.later(24)).mode, 'skipped');
  assert.deepEqual(f.log, []);
  f.latest = '1.35.1';
  f.result = () => ({ mode: 'updated', from: '1.34.0', to: '1.35.1', text: '', previous: 'v' });
  await f.later(24);
  assert.equal((await f.later(24)).mode, 'updated');
});

test('PC 자동 업데이트 · 바꾸다 멈추면 사흘째에 한 번 알린다', async () => {
  const f = pc({ state: { seen: { version: '1.35.0', at: 0 } }, result: () => { throw Error('빌드 실패'); } });
  for (let i = 0; i < 5; i++) assert.equal((await f.later(24)).mode, 'failed');
  assert.equal(f.told.length, 1);
  assert.match(f.told[0], /설치 파일을 다시/);
  assert.match(f.state.text, /빌드 실패/);
});

test('PC 자동 업데이트 · 받아 둔 옛 폴더는 저절로 받은 것만 지우고 두 개는 남긴다', async () => {
  const f = pc({ state: { seen: { version: '1.35.0', at: 0 }, made: ['1.32.0', '1.33.0', '1.34.0'] } });
  await f.go();
  assert.deepEqual(f.log.filter((x) => x.startsWith('지우기')), ['지우기 1.32.0', '지우기 1.33.0']);
  assert.deepEqual(f.state.made, ['1.34.0', '1.35.0']);
});

test('PC 자동 업데이트 · 실행 파일을 바꾸거나 옛 폴더를 지우지 못해도 바꾼 것으로 알리고 되돌릴 버전을 남긴다', async () => {
  const f = pc({ stuck: true, state: { seen: { version: '1.35.0', at: 0 }, made: ['1.32.0', '1.33.0'] } });
  assert.equal((await f.go()).mode, 'updated');
  assert.match(f.told[0], /1\.35\.0으로 바꿨습니다/);
  assert.deepEqual([f.state.previous, f.note.version], [{ id: 'ver-old', from: '1.34.0', to: '1.35.0' }, '1.35.0']);
});

// 새 버전 폴더에서 실제로 바꾸는 쪽
function site({ files = ['CREATE TABLE a(x);'], pending = ['0052_a.sql'], custom = [], broken = 0, fail = null, blind = 0 } = {}) {
  const f = { log: [], live: '1.34.0', worker: 'ver-old' };
  f.go = () => apply({ origin, version: '1.35.0', worker: 'ieum',
    run: async (step) => {
      f.log.push(step);
      if (step === 'check') return { mode: 'update-available', from: '1.34.0', to: '1.35.0', migrations: { ieum: pending }, custom };
      if (fail === 'before') throw Error('배포 전에 멈춤');
      if (fail === 'cut') throw Error('올리다 끊김');
      f.live = '1.35.0'; f.worker = 'ver-new';
      if (fail === 'after') throw Error('배포했지만 이상함');
      return { mode: 'updated', from: '1.34.0', to: '1.35.0' };
    },
    read: () => files[0], record: () => (f.log.includes('apply') && fail !== 'before' ? { from: '1.34.0', to: '1.35.0', previous_version_id: 'ver-old' } : null),
    healthy: async () => f.live === '1.35.0' && broken-- <= 0, current: async () => (blind-- > 0 ? null : f.worker),
    rollback: async (id) => { f.log.push('되돌리기 ' + id); f.live = '1.34.0'; f.worker = id; }, wait: async () => {} });
  return f;
}

test('새 버전 올리기 · 바꾼 뒤 화면·로그인·비서 연결이 열리는지 보고, 안 열리면 앞 버전으로 되돌린다', async () => {
  const ok = site();
  assert.deepEqual(await ok.go(), { mode: 'updated', from: '1.34.0', to: '1.35.0', previous: 'ver-old', text: '1.34.0에서 1.35.0으로 바꿨습니다. 새 표만 추가했고 기존 자료는 그대로입니다.' });
  const slow = site({ broken: 2 });
  assert.equal((await slow.go()).mode, 'updated', '전 세계에 퍼지는 동안 잠깐 안 열리는 것은 기다린다');
  const bad = site({ broken: 99 });
  assert.equal((await bad.go()).mode, 'undone');
  assert.deepEqual(bad.log, ['check', 'apply', '되돌리기 ver-old']);
  // 올린 뒤에 멈췄으면 되돌리고, 올리기 전에 멈췄으면 그대로 둔다
  const after = site({ fail: 'after', broken: 99 });
  assert.equal((await after.go()).mode, 'undone');
  const before = site({ fail: 'before' });
  await assert.rejects(before.go(), /배포 전에 멈춤/);
  assert.ok(!before.log.some((x) => x.startsWith('되돌리기')));
});

test('새 버전 올리기 · 인터넷이 끊겨 올라가지 않았으면 되돌리지 않고 오류로 끝내 다음 날 다시 한다', async () => {
  // 올리지 못했고 그때는 배포 목록도 읽지 못했다. 잠시 뒤 이어지면 앞 버전 그대로다
  const cut = site({ fail: 'cut', broken: 99, blind: 1 });
  await assert.rejects(cut.go(), /올리다 끊김/);
  assert.ok(!cut.log.some((x) => x.startsWith('되돌리기')), cut.log.join());
  // 올라갔는데 안 열리면 목록을 끝까지 읽지 못해도 되돌린다
  for (const blind of [1, 99]) {
    const bad = site({ fail: 'after', broken: 99, blind });
    assert.equal((await bad.go()).mode, 'undone');
    assert.equal(bad.log.at(-1), '되돌리기 ver-old');
  }
});

test('새 버전 올리기 · 있는 표를 바꾸거나 직접 더한 설정이 있으면 기다린다', async () => {
  for (const f of [site({ files: ['ALTER TABLE a ADD b;'] }), site({ custom: ['BUCKET'] })]) {
    assert.equal((await f.go()).mode, 'waiting');
    assert.deepEqual(f.log, ['check']);
  }
});

test('켜고 끄기 · 예약을 만들거나 지운 뒤에만 기록을 바꾼다', async () => {
  const log = [];
  let note = { account: 'acc-1', origin, done: true };
  const deps = { load: () => note, save: (n) => { note = n; }, adopt: async () => log.push('파일'), schedule: async (on) => { log.push(on ? '예약' : '예약 지움'); } };
  await turnOn(deps);
  assert.deepEqual([note.auto, log], [true, ['파일', '예약']]);
  await turnOff(deps);
  assert.deepEqual([note.auto, log.at(-1)], [false, '예약 지움']);
  await assert.rejects(turnOn({ ...deps, schedule: async () => { throw Error('막힘'); } }), /막힘/);
  assert.equal(note.auto, false, '예약을 못 만들었으면 켜졌다고 하지 않는다');
});

test('앞 버전으로 되돌리기 · 바로 앞 버전으로만 돌리고 그 버전은 저절로 올리지 않는다', async () => {
  let state = { previous: { id: 'ver-old', from: '1.34.0', to: '1.35.0' }, seen: { version: '1.35.0', at: 1 } };
  const log = [];
  const deps = { state: () => structuredClone(state), keep: (s) => { state = s; }, roomVersion: async () => '1.35.0', rollback: async (id) => { log.push(id); } };
  assert.deepEqual(await undo(deps), { from: '1.35.0', to: '1.34.0' });
  assert.deepEqual([log, state.skip, state.previous], [['ver-old'], ['1.35.0'], null]);
  await assert.rejects(undo(deps), /되돌릴/);
  state.previous = { id: 'x', from: '1.33.0', to: '1.34.0' };
  await assert.rejects(undo(deps), /되돌릴/, '그 뒤에 다른 버전으로 바뀌었으면 건드리지 않는다');
  assert.equal(log.length, 1);
});

test('앞 버전으로 되돌리기 · 새 표를 모르는 1.33.0으로 갈 때만 키를 먼저 옮기고, 옮기지 못하면 되돌리지 않는다', async () => {
  const go = async (from, keysBack) => {
    const log = [], state = { previous: { id: 'ver-old', from, to: '1.35.0' } };
    const r = await undo({ state: () => state, keep: () => log.push('기록'), roomVersion: async () => '1.35.0', rollback: async () => { log.push('되돌리기'); },
      keysBack: async () => { log.push('키 옮기기'); await keysBack?.(); } }).catch((e) => e.message);
    return [r, log];
  };
  assert.deepEqual((await go('1.33.0'))[1], ['키 옮기기', '되돌리기', '기록']);
  assert.deepEqual((await go('1.34.0'))[1], ['되돌리기', '기록']);
  assert.deepEqual(await go('1.33.0', async () => { throw Error('끊김'); }), ['끊김', ['키 옮기기']]);
  // 키를 옮긴 뒤 되돌리기만 실패했으면, 옮기며 빠진 키가 있을 수 있다고 함께 말한다
  const late = (from) => undo({ state: () => ({ previous: { id: 'v', from, to: '1.35.0' } }), keep: () => {}, roomVersion: async () => '1.35.0', keysBack: async () => {}, rollback: async () => { throw Error('되돌리지 못했습니다.'); } });
  await assert.rejects(late('1.33.0'), /^Error: 되돌리지 못했습니다\..*PC와 앱.*다시 연결/);
  await assert.rejects(late('1.34.0'), /^Error: 되돌리지 못했습니다\.$/);
  assert.match(backNote('1.33.0'), /PC와 앱.*다시 연결/);
  assert.equal(backNote('1.34.0'), '');
});

test('켜기 · 이음 폴더가 아직 없는 PC에서도 도구를 띄우고, 로그인이 없으면 계정이 여러 개라고 하지 않는다', windows, async (t) => {
  const root = join(folder(t), 'ieum');
  assert.deepEqual(await onThisPc(root).sh('echo ok').then((r) => [r.code, r.out.trim()]), [0, 'ok']);
  const who = (accounts, loggedIn = true) => 'note\n' + JSON.stringify({ loggedIn, accounts });
  for (const out of ['', 'boom', '{"loggedIn":false}', who([])]) assert.throws(() => accountFrom(out), /Cloudflare 로그인이 필요합니다.*wrangler login/, out);
  assert.throws(() => accountFrom(who([{ id: 'a' }, { id: 'b' }])), /계정이 여러 개.*CLOUDFLARE_ACCOUNT_ID/);
  assert.equal(accountFrom(who([{ id: 'a' }, { id: 'b' }]), 'b'), 'b');
  assert.equal(accountFrom(who([{ id: 'acc-1' }])), 'acc-1');
  // 로그인은 됐는데 계정 목록을 볼 권한이 없는 토큰이면, 적어 준 번호를 쓴다
  assert.equal(accountFrom(who([]), 'acc-9'), 'acc-9');
  assert.throws(() => accountFrom('{"loggedIn":false}', 'acc-9'), /로그인이 필요합니다/);
});

// 예: 사용자 폴더에 ieum-ai-room으로 받아 설치 → 기록과 auto-update.mjs는 ‘내 사용자 폴더\ieum’이 아니라 그 폴더의 바로 위에 생긴다.
// 진짜 파일을 임시 폴더에서 돌린다. npx는 그 폴더의 대역이 먼저 잡히고, 사용자 폴더·로그인 폴더도 임시 폴더다.
test('다른 폴더에 설치한 협업실 · 예약, 새 버전 올리기, 되돌리기가 모두 설치 파일이 쓴 기록을 본다', windows, (t) => {
  const user = folder(t), room = join(user, 'my room', 'scripts'), origin = 'http://127.0.0.1:9';
  const put = (path, text) => { mkdirSync(join(room, path, '..'), { recursive: true }); writeFileSync(join(room, path), text); };
  for (const path of ['auto-update.mjs', '1.35.0/scripts/pc-update.mjs']) put(path, readFileSync('scripts/pc-update.mjs'));
  put('ieum-room.json', JSON.stringify({ account: 'acc-1', origin, done: true, auto: true }));
  put('npx.cmd', '@echo %CLOUDFLARE_ACCOUNT_ID% %*>>"%~dp0called.txt"\r\n');
  put('1.35.0/package.json', '{"version":"1.35.0"}');
  // 올렸지만 열리지 않는 새 버전
  put('1.35.0/scripts/github-update.mjs', `import { writeFileSync } from 'node:fs';
    const s = setTimeout; globalThis.setTimeout = (f, ms) => s(f, Math.min(ms, 5));
    export const updateCloudflare = null;
    export const autoUpdate = async () => { writeFileSync('ieum-update.json', '{"from":"1.34.0","to":"1.35.0","previous_version_id":"ver-old"}'); return { mode: 'updated', from: '1.34.0', to: '1.35.0', text: '' }; };`);
  const { NoDefaultCurrentDirectoryInExePath: _, ...base } = process.env;
  const run = (path, ...args) => spawnSync(process.execPath, [join(room, path), ...args], { encoding: 'utf8', cwd: user,
    env: { ...base, USERPROFILE: user, HOME: user, APPDATA: user, LOCALAPPDATA: user, npm_config_offline: 'true' } });
  assert.equal(run('auto-update.mjs', 'daily').status, 0);
  assert.match(readFileSync(join(room, 'auto-update.log'), 'utf8'), /offline/, '켜 둔 것을 알아보고 협업실을 확인하러 간다');
  for (const path of ['auto-update.mjs', '1.35.0/scripts/pc-update.mjs']) assert.equal(JSON.parse(run(path, 'status').stdout).auto, true, path);
  const r = run('1.35.0/scripts/pc-update.mjs', 'apply', '--origin', origin);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).mode, 'undone');
  assert.match(readFileSync(join(room, 'called.txt'), 'utf8'), /^acc-1 .*rollback ver-old --name ieum/m, '적어 둔 계정으로 되돌린다');
  assert.ok(!existsSync(join(user, 'ieum')), '엉뚱한 폴더를 만들지 않는다');
});

test('예약 내용 · 관리자 권한 없이 하루 한 번, 꺼져 있던 날은 켜지면 이어서, 창 없이', () => {
  const xml = taskXml('C:\\Users\\홍 길동\\node & more\\node.exe', 'C:\\Users\\홍 길동\\ieum\\auto-update.mjs');
  assert.match(xml, /<DaysInterval>1<\/DaysInterval>/);
  assert.match(xml, /<StartWhenAvailable>true<\/StartWhenAvailable>/);
  assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml, /conhost\.exe<\/Command>\s*<Arguments>--headless &quot;C:\\Users\\홍 길동\\node &amp; more\\node\.exe&quot; &quot;C:\\Users\\홍 길동\\ieum\\auto-update\.mjs&quot; daily</);
  assert.doesNotMatch(xml, /hong\.workers|acc-1/);
});

test('예약 내용 · Windows 작업 스케줄러가 받아들이는 형식이다(등록하지 않고 검사만)', { skip: process.platform !== 'win32' }, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ieum-task-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'task.xml'), taskXml('C:\\Users\\홍 길동\\node.exe', 'C:\\Users\\홍 길동\\ieum\\auto-update.mjs'));
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
    "$s=New-Object -ComObject Schedule.Service;$s.Connect();$null=$s.GetFolder('\\').RegisterTask('ieum-check-only',[IO.File]::ReadAllText($env:X),1,$null,$null,3);'ok'"],
  { encoding: 'utf8', env: { ...process.env, X: join(dir, 'task.xml') } });
  assert.equal(r.stdout.trim(), 'ok', r.stderr);
});

test('실행 환경 · 이 Node.js가 먼저 나오는 Path 하나만 넘긴다(PATH·Path가 겹치면 Windows가 엉뚱한 것을 고른다)', () => {
  const env = childEnv({ PATH: 'C:\\other', Home: 'x' }, { A: '1' }, 'C:\\node\\node.exe');
  assert.deepEqual(Object.keys(env).filter((k) => /^path$/i.test(k)), ['Path']);
  assert.equal(env.Path, 'C:\\node;C:\\other');
  assert.deepEqual([env.Home, env.A], ['x', '1']);
});

test('혼자 도는 파일 · 다른 파일 없이 Node.js 하나로 읽힌다', () => {
  const text = readFileSync('scripts/pc-update.mjs', 'utf8');
  for (const [, from] of text.matchAll(/^import .* from '([^']+)'/gm)) assert.match(from, /^node:/, from);
});
