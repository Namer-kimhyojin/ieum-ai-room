// 이음 협업실을 내 Cloudflare 계정에 만든다. 설치 파일(ieum-install.cmd)이 Node.js와 소스를 준비한 뒤 이 파일을 실행한다.
//   node scripts/install-cloudflare.mjs [--yes]    --yes: 묻지 않고 기본값으로 진행(AI가 대신 실행할 때)
// 로그인 → 주소와 만들 것 확인 → 저장소 → 협업실 → 지문 등록. 중간에 멈춰도 다시 실행하면 이어진다.
// 이미 있는 것은 지우거나 덮어쓰지 않는다. 이미 쓰던 협업실이면 업데이트(update-cloudflare.mjs)로 넘어간다.
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { pathToFileURL } from 'node:url';
import { toVersion } from './github-update.mjs';
import { backNote, onThisPc, turnOff, turnOn, undo } from './pc-update.mjs';
import { update } from './update-cloudflare.mjs';

const WORKER = 'ieum';
const DATABASES = [['ieum', 'REPLACE_WITH_D1_DATABASE_ID', '업무'], ['ieum-files', 'REPLACE_WITH_FILES_DATABASE_ID', '파일']];
const SIGN_UP = 'https://dash.cloudflare.com/sign-up';
// 주소에 넣을 한 단어. 예) haru → https://ieum.haru.workers.dev · 이 낱말들은 설치 스킬(install.py)과 같다
const WORDS = [
  'haru', 'haneul', 'byeol', 'bada', 'namu', 'sol', 'dal', 'bom', 'gaon', 'maru', 'nuri', 'dasom', 'sora', 'garam',
  'noeul', 'baram', 'onda', 'saebom', 'mirae', 'danbi', 'dalbit', 'byeolbit', 'haessal', 'gureum', 'narae', 'areum',
  'hanbit', 'boram', 'onnuri', 'pureum', 'dodam', 'darae', 'miru', 'nabi', 'parang', 'sonamu', 'haedal', 'gaeul',
  'gyeoul', 'yeoreum', 'madang', 'darak', 'sarang', 'modu', 'hamkke', 'dure', 'pumasi', 'sallim', 'iyagi', 'gotgan',
  'chaekbang', 'saebyeok', 'noeulbit', 'kkumteo', 'jari', 'ondal', 'norang', 'dongne', 'maeul',
];
// 섞은 낱말을 먼저, 모두 쓰는 이름이면 숫자 두 자리를 붙인 것을 써 본다
export function shortNames(pick = randomInt) {
  const left = [...WORDS], mixed = [];
  while (left.length) mixed.push(...left.splice(pick(left.length), 1));
  return [...mixed, ...mixed.slice(0, 20).map((x) => x + (10 + pick(90)))];
}
const stop = (ok, text) => { if (!ok) throw Error(text); };
const parsed = (text) => { try { return JSON.parse(text.slice(text.search(/[[{]/))); } catch { return null; } };
export const cleanOrigin = (raw) => {
  try {
    const u = new URL(/^https?:\/\//i.test(raw.trim()) ? raw.trim() : 'https://' + raw.trim());
    return u.hostname.includes('.') && !u.username && !u.port ? 'https://' + u.hostname : null;
  } catch { return null; }
};

// auto: 이 PC의 자동 업데이트(scripts/pc-update.mjs) { on, off, undo, previous, skips, remember }. Windows가 아니면 없다
// api(방법, 주소, 내용) → { ok, code, result } · Cloudflare에 주소 이름을 묻고 등록한다
// sh(명령, 환경) → { code, out, err } · talk: 화면을 그대로 넘겨 실행 · ask(질문) → 답 · open(주소): 브라우저로 열기
export async function install({ version, template, sh, talk, api, ask, open, get, write, readCode, load, save: put, wait, say, now, names = shortNames, prefer, auto = null }) {
  const run = async (cmd, fail, env) => {
    const r = await sh(cmd, env);
    if (r.code !== 0 && /verif(y|ied)[^\n]*e-?mail|e-?mail[^\n]*verif/i.test(r.out + r.err))
      throw Error('Cloudflare가 보낸 확인 메일의 링크를 아직 누르지 않았습니다. 메일을 확인한 뒤 이 파일을 다시 여세요.');
    stop(r.code === 0, fail);
    return r.out;
  };

  say('1/5', 'Cloudflare 로그인을 확인합니다. 처음이면 도구를 받느라 1~2분 걸립니다');
  stop((await sh(['--version'])).code === 0, '설치 도구를 인터넷에서 받지 못했습니다. 인터넷 연결을 확인하고, 회사·학교 PC라면 다른 PC에서 여세요.');
  const who = async () => { const r = await sh(['whoami', '--json']); const w = r.code === 0 ? parsed(r.out) : null; return w?.loggedIn ? w : null; };
  let me = await who();
  if (!me) {
    say('', 'Cloudflare는 협업실이 들어갈 내 공간입니다. 무료이고 카드 등록이 필요 없습니다.');
    const mine = await ask('Cloudflare 계정이 있으면 1, 없으면 2를 누르고 Enter: ');
    if (mine?.trim() === '2') {
      await open(SIGN_UP);
      await ask('열린 화면에서 가입하고, 받은 메일의 확인 링크까지 누른 뒤 여기서 Enter: ');
    }
    for (let i = 0; i < 3 && !me; i++) {
      say('', i ? '로그인이 끝나지 않았습니다. 창을 한 번 더 엽니다.' : '브라우저가 열리면 로그인하고 파란색 Allow(허용) 단추를 누르세요.');
      await talk(['login']);
      me = await who();
    }
    stop(me, 'Cloudflare에 로그인하지 못했습니다. 이 파일을 다시 열어 로그인부터 이어서 하세요.');
  }
  const accounts = me.accounts || [];
  stop(accounts.length, '이 로그인으로 쓸 수 있는 Cloudflare 계정이 없습니다. 다른 계정으로 로그인하세요: npx wrangler logout');
  let account = accounts[0];
  const kept = load();
  if (accounts.length > 1) {
    account = accounts.find((a) => a.id === (prefer || kept?.account));
    if (!account) {
      say('', '계정이 여러 개입니다. 협업실을 만들 계정을 고르세요.');
      accounts.forEach((a, i) => say('', `  ${i + 1}. ${a.name}`));
      while (!account) {
        const n = await ask('번호를 적고 Enter: ');
        stop(n !== null, '계정이 여러 개입니다. 쓸 계정의 번호를 CLOUDFLARE_ACCOUNT_ID에 넣고 다시 실행하세요.');
        account = accounts[Number(n) - 1];
      }
    }
  }
  const env = { CLOUDFLARE_ACCOUNT_ID: account.id };
  const call = (cmd, fail, more) => run(cmd, fail, { ...env, ...more });
  const mine = kept?.account === account.id ? kept : null;
  // 자동 업데이트를 켰는지는 버전을 바꿔 저장해도 그대로 둔다
  const save = (o) => put({ ...o, ...(typeof mine?.auto === 'boolean' ? { auto: mine.auto } : {}) });
  const isYes = (x) => /^(y|yes|예|네|ㅛ)$/i.test((x || '').trim());
  const setAuto = async (on) => {
    try {
      await (on ? auto.on() : auto.off());
      say('', on ? '켰습니다. 이 PC가 켜져 있는 날 하루 한 번 확인하고, 새 버전이 나온 다음 날 바꿉니다. 끄려면 이 파일을 다시 여세요.' : '자동 업데이트를 껐습니다.');
    } catch (e) { say('', '자동 업데이트를 바꾸지 못했습니다. ' + e.message); }
  };
  // 한 번만 묻는다. 물어볼 수 없으면(--yes) 켜지도 기억하지도 않는다
  const offerAuto = async () => {
    if (!auto || typeof load()?.auto === 'boolean') return;
    const answer = await ask('새 버전이 나오면 저절로 바꿀까요? 업무와 파일은 그대로 둡니다. 그렇게 하려면 y를 누르고 Enter: ');
    if (answer === null) return;
    if (isYes(answer)) await setAuto(true);
    else put({ ...load(), auto: false });
  };

  const goBack = async (from) => isYes(await ask(`앞 버전(${from})으로 되돌릴까요? 업무와 파일은 그대로 둡니다.${backNote(from)} 되돌리려면 y를 누르고 Enter: `));

  // 지문·PIN 등록 화면을 연다. 코드는 주소의 # 뒤에만 넣어 서버와 화면 기록에 남기지 않는다
  const register = async (origin) => {
    stop((await talk(['setup-code'], env)) === 0, '설정 코드를 만들지 못했습니다. 다시 열면 이어집니다.');
    await open(origin + '/login?next=%2Froom#code=' + encodeURIComponent(readCode()));
  };
  // 등록한 패스키가 있는가: true·false, 답이 없으면 null
  const passkey = (origin) => get(origin + '/auth/status', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}' })
    .then(async (r) => (r.ok ? (await r.json()).registered : null)).then((x) => (typeof x === 'boolean' ? x : null)).catch(() => null);
  const enroll = async (origin) => {
    await register(origin);
    say('', '열린 화면에서 ‘패스키 등록’을 누르고 지문이나 PIN으로 확인하세요. 끝나면 저절로 넘어갑니다.');
    let registered = false;
    for (let i = 0; i < 200 && !registered; i++) {
      if (i) await wait(3000);
      registered = (await passkey(origin)) === true;
    }
    await offerAuto();
    return { mode: 'installed', origin, registered };
  };

  // 이미 있는 협업실은 새로 만들지 않는다
  const seen = await sh(['deployments', 'list', '--name', WORKER, '--json'], env);
  stop(seen.code === 0 || /does not exist|not found|10007|10090/i.test(seen.out + seen.err), 'Cloudflare에서 답을 받지 못했습니다. 인터넷 연결을 확인하고 다시 여세요.');
  if (seen.code === 0 && !(mine && !mine.done)) {
    say('', '이 계정에 이음 협업실이 이미 있습니다. 새로 만들지 않고 버전만 확인합니다.');
    let origin = mine?.origin || cleanOrigin((await ask('협업실 주소를 붙여 넣고 Enter (예: https://ieum.내계정.workers.dev): ')) || '');
    stop(origin, '협업실 주소를 알아보지 못했습니다. 협업실을 연 브라우저의 주소를 복사해 다시 해 보세요.');
    let made = null;
    const step = (name, approvedFrom) => update({ step: name, origin, version, template, get, wait, now, approvedFrom,
      write: (file, body) => { if (file === 'ieum-update.json') made = JSON.parse(body); write(file, body); },
      sh: (cmd, more) => sh(cmd, { ...env, ...more }) });
    // 기본 설정에 없는 연결(R2, 직접 넣은 값)이 있으면 이 파일로 올릴 때 빠진다
    const asIs = (own) => `이 협업실은 Cloudflare 설정을 직접 바꿔 쓰고 있어(${own.join(', ')}) 이 파일로 바꾸면 그 설정이 빠집니다. 그대로 두었습니다. 설치할 때 쓴 AI에게 “이음을 최신 버전으로 업데이트해 줘”라고 맡기세요.`;
    const found = await step('check').catch((e) => { throw e.custom ? Error(asIs(e.custom)) : e; });
    const keep = () => save({ account: account.id, origin, version: found.to, done: true });
    // 지문 등록 전에 멈췄으면 거기서 이어 간다. 등록한 사람에게는 협업실을 열어 준다
    const enter = async (done) => {
      if ((await passkey(origin)) === false) { say('', '지문 등록만 남았습니다.'); return enroll(origin); }
      const known = typeof load()?.auto === 'boolean';
      await offerAuto();
      // 켜 두었는데 예약이나 실행 파일이 없어진 PC(새 PC로 폴더를 옮김, Node.js 위치가 바뀜)를 위해 다시 만든다. 여러 번 해도 하나만 남는다
      if (auto && known && load()?.auto === true) await auto.on().catch((e) => say('', '자동 업데이트 예약을 확인하지 못했습니다. ' + e.message));
      const was = auto?.previous(), back = was?.to === version ? was : null, on = load()?.auto === true;
      say('', '');
      say('', '  1  로그인할 기기가 하나도 없어요');
      if (back) say('', `  2  앞 버전(${back.from})으로 되돌리기`);
      if (auto && known) say('', `  3  자동 업데이트 ${on ? '끄기' : '켜기'}`);
      const pick = (await ask('협업실을 열려면 그냥 Enter, 다른 일은 번호를 누르고 Enter: '))?.trim();
      if (pick === '1') { await register(origin); return { mode: 'device', origin }; }
      if (pick === '2' && back && await goBack(back.from)) return { mode: 'undone', ...await auto.undo(), origin };
      if (pick === '3' && auto && known) await setAuto(!on);
      await open(origin + '/room');
      return { ...done, origin };
    };
    if (found.mode === 'current') {
      keep();
      say('', '이미 새 버전입니다. 바꿀 것이 없습니다.');
      return enter({ mode: 'current' });
    }
    stop(!found.custom.length, asIs(found.custom));
    say('', `지금 ${found.from} → 새 버전 ${found.to} · 업무, 파일, 연결은 그대로 둡니다.`);
    if (!isYes(await ask('새 버전으로 바꿀까요? 바꾸려면 y를 누르고 Enter: '))) {
      if (auto && load()?.auto === true && isYes(await ask(`자동 업데이트도 끌까요? ${auto.skips(found.to) ? '이 버전은 되돌린 것이라 저절로 바뀌지 않습니다.' : '켜 두면 내일 저절로 바뀝니다.'} 끄려면 y를 누르고 Enter: `))) await setAuto(false);
      // 끄기를 먼저 묻는다. 켜 둔 채 되돌리면 다음 날 더 새 버전으로 바뀌기 때문이다
      const was = auto?.previous();
      if (was?.to === found.from && await goBack(was.from)) return { mode: 'undone', ...await auto.undo(), origin };
      return { mode: 'kept', origin };
    }
    say('', '새 버전으로 바꾸는 중입니다. 2~3분 걸립니다.');
    await step('apply', found.from);
    keep();
    if (auto && made?.previous_version_id) auto.remember({ id: made.previous_version_id, from: made.from, to: made.to });
    say('', `${toVersion(found.to)} 바꿨습니다. 업무와 연결은 그대로입니다.`);
    return enter({ mode: 'updated', to: found.to });
  }

  say('2/5', '내 Cloudflare에 저장소를 만듭니다');
  const listed = async () => {
    const all = parsed(await call(['d1', 'list', '--json'], '저장소 목록을 읽지 못했습니다. 다시 여세요.'));
    stop(Array.isArray(all), '저장소 목록을 읽지 못했습니다. 다시 여세요.');
    return all;
  };
  const before = await listed();
  // 주소 이름은 계정에 하나다. 있으면 그대로 쓰고, 처음이면 짧은 이름 셋을 뽑아 고르게 한다
  const at = `/accounts/${account.id}/workers/subdomain`;
  const has = await api('GET', at);
  let sub = has.ok ? has.result?.subdomain : null;
  const free = async (x) => /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/.test(x) && (await api('GET', `${at}s/${x}`)).code !== 10031;
  if (!mine) {
    say('', '만들 것: ' + DATABASES.map(([name, , what]) => `${what} 저장소(${name})${before.some((d) => d.name === name) ? ' · 이미 있어 그대로 씀' : ''}`).join(', ') + `, 협업실(${WORKER})`);
    if (sub) say('', `협업실 주소: https://${WORKER}.${sub}.workers.dev`);
    if (has.code !== 10007) await ask('계속하려면 Enter, 그만두려면 이 창을 닫으세요: ');
  }
  if (has.code === 10007) {
    const list = names(), some = [];
    for (let i = 0; i < list.length && some.length < 3; i += 10) {
      const part = list.slice(i, i + 10), ok = await Promise.all(part.map(free));
      some.push(...part.filter((_, k) => ok[k]).slice(0, 3 - some.length));
    }
    if (some.length) {
      say('', '협업실 주소를 고르세요. 한 번 정하면 그대로 씁니다.');
      some.forEach((x, i) => say('', `  ${i + 1}. https://${WORKER}.${x}.workers.dev`));
    }
    while (some.length && !sub) {
      const typed = ((await ask('Enter를 누르면 1번으로 만듭니다. 2나 3, 또는 원하는 영어 한 단어를 적어도 됩니다: ')) || '').trim().toLowerCase();
      const want = some[Number(typed || 1) - 1] || typed;
      const made = (await free(want)) ? await api('PUT', at, { subdomain: want }) : { code: 10031 };
      if (made.ok) sub = made.result?.subdomain || want;
      else if (made.code === 10031) {
        say('', `‘${want}’은(는) 쓸 수 없는 이름입니다. 다른 이름을 고르세요.`);
        if (some.includes(want)) some.splice(some.indexOf(want), 1);
      }
      else break;
    }
  }
  save({ account: account.id, version, done: false });
  let toml = template;
  for (const [name] of DATABASES) if (!before.some((d) => d.name === name)) await call(['d1', 'create', name], `저장소 ${name}를 만들지 못했습니다. 다시 열면 이어집니다.`);
  const after = await listed();
  for (const [name, slot] of DATABASES) {
    const found = after.filter((d) => d.name === name);
    stop(found.length === 1 && /^[0-9a-f-]{36}$/.test(found[0].uuid) && toml.includes(slot), `저장소 ${name}를 확인하지 못했습니다. 다시 열면 이어집니다.`);
    toml = toml.replace(slot, found[0].uuid);
  }
  write('wrangler.toml', toml);
  for (const [name] of DATABASES) await call(['d1', 'migrations', 'apply', name, '--remote'], `저장소 ${name}를 준비하다 멈췄습니다. 다시 열면 이어집니다.`, { CI: '1' });

  say('3/5', '협업실을 올립니다. 2~3분 걸립니다');
  // 이름을 알면 주소도 안다. 모를 때만 한 번 올려 보고 주소를 읽는다
  let origin = mine?.origin || (sub ? `https://${WORKER}.${sub}.workers.dev` : null);
  for (let i = 0; !origin; i++) {
    const r = await sh(['deploy'], { ...env, IEUM_ORIGIN: 'first' });
    origin = r.code === 0 && new RegExp(`https://${WORKER}\\.[a-z0-9-]+\\.workers\\.dev`).exec(r.out)?.[0];
    if (origin) break;
    // 처음 쓰는 계정은 workers.dev 주소 이름을 한 번 정해야 한다
    stop(/workers\.dev subdomain|workers\/onboarding/i.test(r.out + r.err) && i < 5, '협업실을 올리지 못했습니다. 다시 열면 이어집니다.');
    say('', i ? '아직 주소가 정해지지 않았습니다.' : 'Cloudflare를 처음 쓰면 주소에 들어갈 이름을 한 번 정합니다.');
    await open(`https://dash.cloudflare.com/${account.id}/workers/onboarding`);
    await ask('열린 화면에서 원하는 영어 이름을 정하고(예: hong), 주소가 보이면 여기서 Enter: ');
  }
  save({ account: account.id, version, origin, done: false });
  await call(['deploy'], '협업실 주소를 넣다가 멈췄습니다. 다시 열면 이어집니다.', { IEUM_ORIGIN: origin });

  say('4/5', '협업실이 열리는지 확인합니다. 새 주소는 몇 분 걸릴 수 있습니다');
  let ready = false;
  for (let i = 0; i < 120 && !ready; i++) {
    if (i) await wait(5000);
    if (i && i % 12 === 0) say('', `아직 준비 중입니다 (${i / 12}분째)`);
    ready = await get(origin + '/.well-known/oauth-authorization-server').then(async (r) => r.ok && (await r.json()).issuer === origin).catch(() => false);
  }
  stop(ready, `협업실은 올라갔지만 아직 열리지 않습니다(${origin}). 10분 뒤 이 파일을 다시 열면 이어집니다.`);

  say('5/5', '내 지문(또는 PIN)을 등록합니다');
  save({ account: account.id, version, origin, done: true });
  return enroll(origin);
}

const mask = (s) => s.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|\b[0-9a-f]{32,}\b/g, '<ID>');
// npx는 Windows에서 셸로만 실행된다. 셸에 넘기는 값은 이 파일에 적힌 명령뿐이다.
const line = (cmd) => (cmd[0] === 'build' ? 'node scripts/build.mjs' : cmd[0] === 'setup-code' ? 'node scripts/setup-code.mjs' : ['npx --yes wrangler@4', ...cmd].join(' '));
const environment = (env) => ({ ...process.env, PYTHONUTF8: '1', WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true', npm_config_yes: 'true', npm_config_update_notifier: 'false', ...env });
function quiet(cmd, env = {}) {
  return new Promise((done) => {
    const p = spawn(line(cmd), { shell: true, env: environment(env), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', () => done({ code: 1, out, err }));
    p.on('close', (code) => {
      if (code && cmd[0] !== 'auth') writeFileSync('ieum-install.log', mask(cmd.join(' ') + '\n' + out + '\n' + err));
      done({ code, out, err });
    });
  });
}
const loud = (cmd, env = {}) => new Promise((done) => {
  // 입력을 주지 않아야 wrangler가 영어로 다른 것(스킬 설치 등)을 묻지 않는다. 로그인은 브라우저에서 한다.
  const p = spawn(line(cmd), { shell: true, env: environment(env), stdio: ['ignore', 'inherit', 'inherit'] });
  p.on('error', () => done(1));
  p.on('close', done);
});
// wrangler가 이 PC에 둔 로그인으로 Cloudflare에 묻는다. 토큰은 메모리에만 두고 화면과 기록에 남기지 않는다.
async function cloudflare(method, path, body) {
  try {
    cloudflare.token ??= parsed((await quiet(['auth', 'token', '--json'])).out)?.token || '';
    if (!cloudflare.token) return { ok: false };
    const r = await (await fetch('https://api.cloudflare.com/client/v4' + path, { method, signal: AbortSignal.timeout(20000),
      headers: { Authorization: 'Bearer ' + cloudflare.token, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })).json();
    return { ok: r.success === true, code: r.errors?.[0]?.code, result: r.result };
  } catch { return { ok: false }; }
}
function browser(url) {
  const [cmd, args] = process.platform === 'win32' ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  return new Promise((done) => {
    const p = spawn(cmd, args, { stdio: 'ignore' });
    p.on('error', () => { console.log('브라우저에서 이 주소를 여세요: ' + url.split('#')[0]); done(); });
    p.on('close', done);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  process.chdir(resolve(import.meta.dirname, '..'));
  const yes = process.argv.includes('--yes');
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  // 이 폴더(…\ieum\1.35.0)의 바로 위에 둔다. 다음 버전의 설치 파일도 같은 협업실을 알아본다.
  const note = resolve('..', 'ieum-room.json'), here = onThisPc(resolve('..'), resolve('scripts/pc-update.mjs'));
  try {
    const keep = 'wrangler.release.toml';
    if (!existsSync(keep)) writeFileSync(keep, readFileSync('wrangler.toml'));
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    console.log(`\n이음 협업실 설치 ${version}\n`);
    const r = await install({
      version, template: readFileSync(keep, 'utf8'), sh: quiet, talk: loud, api: cloudflare, open: browser,
      ask: (q) => (yes ? null : terminal.question('\n   ' + q)), say: (n, text) => console.log(n ? `\n[${n}] ${text}` : '   ' + text),
      get: (u, init) => fetch(u, { ...init, signal: AbortSignal.timeout(20000) }), wait: (ms) => new Promise((r) => setTimeout(r, ms)), prefer: process.env.CLOUDFLARE_ACCOUNT_ID,
      write: (name, body) => writeFileSync(name, body), now: () => new Date().toISOString(),
      readCode: () => /^[A-Z0-9]{4}(-[A-Z0-9]{4}){4}$/m.exec(readFileSync('ieum-setup-code.txt', 'utf8'))[0],
      load: () => { try { return JSON.parse(readFileSync(note, 'utf8')); } catch { return null; } },
      save: (o) => writeFileSync(note, JSON.stringify(o, null, 2) + '\n', { mode: 0o600 }),
      auto: process.platform !== 'win32' ? null : {
        on: () => turnOn(here), off: () => turnOff(here), undo: () => undo(here), previous: () => here.state().previous || null,
        remember: (previous) => here.keep({ ...here.state(), previous }), skips: (v) => !!here.state().skip?.includes(v),
      },
    });
    console.log('\n' + {
      installed: `협업실이 생겼습니다: ${r.origin}/room` + (r.registered ? '' : `\n지문 등록이 아직입니다. 위 주소를 열고 등록하세요. 코드를 물으면 이 파일에 있습니다: ${join(process.cwd(), 'ieum-setup-code.txt')}`),
      updated: '협업실을 열었습니다.',
      current: '협업실을 열었습니다.',
      device: '열린 화면에서 ‘패스키 등록’을 누르세요. 잃어버린 기기를 막으려면 ‘기존 패스키·로그인 모두 끊기’도 켜세요. 업무와 파일은 그대로입니다.',
      kept: '바꾸지 않았습니다. 언제든 이 파일을 다시 열면 됩니다.',
      undone: `${toVersion(r.to || '')} 되돌렸습니다. 되돌린 버전은 저절로 올리지 않습니다.${backNote(r.to || version)}\n${r.origin}/room`,
    }[r.mode] + '\n');
    // 설치 파일(install.txt)이 이어서 이 PC의 AI를 연결하도록 알린다
    if (r.registered && process.env.IEUM_INSTALLER) process.exitCode = 10;
  } catch (e) {
    console.error('\n멈췄습니다: ' + e.message + (existsSync('ieum-install.log') ? `\n자세한 기록: ${join(process.cwd(), 'ieum-install.log')}` : '') + '\n');
    process.exitCode = 1;
  } finally { terminal.close(); }
}
